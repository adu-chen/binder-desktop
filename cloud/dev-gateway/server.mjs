// 临时本地 dev AI 网关（PI-GW-DEV-01/02/03/06）。模块化单体：providers / auth / gate / lic / byok / db(sqlite) / kms(信封)。
//
// ⚠️ 人类授权临时偏离云 APC「云代码开发启动迁出独立仓库」约定（EXEMPTION-GW-DEV-01 扩展，云端真实化在仓迭代）。
// 正式版迁独立仓库、改 TypeScript、托管 DB + 托管 KMS（KEK 不出 KMS）+ 真实订阅门禁 + 内容不留存审计。
// 安全：BYOK 信封加密入库（kms.mjs，KEK 与密文分离）；平台/请求 key 仅内存用、不落盘、不写日志（REQ-GW-006）。

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAX_TOKENS_TIERS, PROVIDERS, classifyUpstreamStreamFailure, sse, streamProvider, probeByokConnection, probeModelCapabilities } from './providers.mjs';
import { MODEL_CATALOG } from './model_catalog.mjs';
import { login, logout, refresh, verifyToken } from './auth.mjs';
import { checkGate, gateDenialPayload } from './gate.mjs';
import { subscriptionSnapshot } from './subscription.mjs';
import { setByokKey, getByokKey, listByokProviders, deleteByokKey } from './byok.mjs';
import { recordUsage } from './usage.mjs';
import { fetchPublicWebPage, searchPublicWeb, WebResearchError } from './web_research.mjs';
import { handleAdminRoute } from './admin_routes.mjs';

const PORT = Number(process.env.GW_PORT) || 8787;
const HOST = process.env.GW_HOST || '127.0.0.1';
// Frozen at process start: editing files without restarting cannot claim a new build.
const GATEWAY_BUILD = createHash('sha256')
  .update(readFileSync(new URL('./server.mjs', import.meta.url)))
  .update(readFileSync(new URL('./providers.mjs', import.meta.url))).digest('hex');

// [GW-INVOKE] 阶段日志落盘（dev 回查用）：单文件 + 单份轮转；只写身份/阶段/耗时/脱敏计量，
// 不写请求正文、响应正文、令牌或密钥（REQ-GW-006）。写失败只报告错误类别，不影响请求。
const LOG_FILE = new URL('./.data/gateway.log', import.meta.url);
const LOG_BACKUP_FILE = new URL('./.data/gateway.log.1', import.meta.url);
const LOG_MAX_BYTES = Number(process.env.GW_LOG_MAX_BYTES) || 8 * 1024 * 1024;

function appendGatewayLog(record) {
  try {
    mkdirSync(new URL('./.data/', import.meta.url), { recursive: true });
    const line = `${JSON.stringify(record)}\n`;
    const bytes = Buffer.byteLength(line);
    // 单条超过上限时不写：否则每次写入都会触发轮转，反而丢掉整份历史。
    if (bytes > LOG_MAX_BYTES) return;
    try {
      if (statSync(LOG_FILE).size + bytes > LOG_MAX_BYTES) renameSync(LOG_FILE, LOG_BACKUP_FILE);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    appendFileSync(LOG_FILE, line, { mode: 0o600 });
  } catch (error) {
    console.error(`[GW-LOG] write_failed kind=${error?.code || 'unknown'}`);
  }
}

// 预设模型清单（TERM-AG-010）：由 model_catalog.mjs 单一真相源声明，经 GET /models 下发至桌面端。
const PRESET_MODELS = MODEL_CATALOG;

const MAX_JSON_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB 请求体上限，防止本地 OOM

function isAllowedCorsOrigin(origin) {
  if (typeof origin !== 'string' || !origin) return false;
  return (
    origin === 'tauri://localhost'
    || origin === 'https://tauri.localhost'
    || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
}

function extractBearerToken(req, body) {
  const auth = req.headers?.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }
  return typeof body?.token === 'string' && body.token.trim() ? body.token.trim() : null;
}

async function readJson(req) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > MAX_JSON_BODY_BYTES) {
      const err = new Error('request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(c);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** 统一 JSON 请求体读取与 413/400 响应（结构不变量：所有 POST 路由共享同一体量上限与错误码）。 */
async function readJsonOrReply(req, res, { invalidCode, tooLargeCode, onRejected } = {}) {
  try {
    return await readJson(req);
  } catch (err) {
    const tooLarge = err?.statusCode === 413;
    onRejected?.(tooLarge ? 'payload_too_large' : 'invalid_json');
    if (res.writableEnded || res.destroyed) return null;
    const status = tooLarge ? 413 : 400;
    const payload = { error: tooLarge ? 'payload too large' : 'invalid json' };
    if (tooLarge && tooLargeCode) payload.code = tooLargeCode;
    if (!tooLarge && invalidCode) payload.code = invalidCode;
    json(res, status, payload);
    return null;
  }
}

/** BYOK 档位真值：与 /subscription/status 的 byok_allowed 同源，不允许客户端自行推断。 */
function byokAllowed() {
  return process.env.GW_BYOK_ALLOWED !== '0';
}

function rejectByokNotAllowed(res) {
  return json(res, 403, {
    error: 'byok_not_allowed',
    code: 'byok_not_allowed',
    reason: 'byok_not_allowed',
    retriable: false,
    reauth_required: false,
  });
}

/** BYOK 管理路由纯身份鉴权：仅校验登录会话令牌，不受日额度耗尽（quota_exceeded）阻断。 */
function requireAuthorizedSession(req, res, body) {
  const token = extractBearerToken(req, body);
  const session = verifyToken(token);
  if (!session) {
    json(res, 401, {
      error: 'unauthorized',
      reason: token ? 'token_expired_or_invalid' : 'missing_token',
      reauth_required: true,
    });
    return null;
  }
  return session;
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function traceHeader(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : null;
}

function invokeTrace(req) {
  const requestId = randomUUID();
  const turnId = traceHeader(req.headers['x-binder-turn-id']);
  const modelCallRound = traceHeader(req.headers['x-binder-round-index']);
  const rawAttempt = traceHeader(req.headers['x-binder-attempt']);
  const parsedAttempt = rawAttempt && /^\d{1,3}$/.test(rawAttempt) ? Number(rawAttempt) : null;
  const attempt = Number.isSafeInteger(parsedAttempt) && parsedAttempt >= 1 ? parsedAttempt : null;
  const purpose = traceHeader(req.headers['x-binder-purpose']);
  const evalCaseId = traceHeader(req.headers['x-binder-eval-case']);
  const startedAt = performance.now();
  const summary = {
    stopReason: null,
    usage: null,
    contentChunkCount: null,
    textUtf8Bytes: null,
    textSha256: null,
    completionObserved: false,
  };
  // 适配器在 HTTP 非 2xx 时不抛错而是直接回 error 事件，因此“上游失败”必须从阶段信号判定，
  // 否则终态摘要会把 401/5xx 误记成 ok。
  let failure = null;
  let finished = false;
  const emit = (phase, details = {}) => {
    if (phase === 'upstream_completion_observed' || phase === 'upstream_tool_arguments_complete') {
      summary.completionObserved = true;
    }
    if (phase === 'upstream_completion_observed') {
      summary.stopReason = details.stopReason ?? summary.stopReason;
      summary.contentChunkCount = details.contentDeltaCount ?? summary.contentChunkCount;
      summary.textUtf8Bytes = details.textUtf8Bytes ?? summary.textUtf8Bytes;
      summary.textSha256 = details.textSha256 ?? summary.textSha256;
    } else if (phase === 'upstream_capacity_summary') {
      summary.usage = details.usage ?? summary.usage;
    } else if (phase === 'upstream_http_error') {
      failure = { status: 'upstream_http_error', upstreamStatus: details.status ?? null };
    } else if (phase === 'upstream_frame_rejected') {
      failure = { status: 'upstream_protocol_error', reasonCode: details.reasonCode ?? null };
    } else if (
      phase === 'upstream_frame_processing_failed'
      || phase === 'upstream_body_read_failed'
      || phase === 'upstream_stream_error'
    ) {
      failure = { status: 'upstream_stream_error' };
    }
    // 仅记录关联身份、阶段、耗时与脱敏计量；不记录请求正文、响应正文、令牌或密钥。
    const record = {
      ts: new Date().toISOString(),
      requestId,
      turnId,
      modelCallRound,
      ...(attempt !== null ? { attempt } : {}),
      ...(purpose ? { purpose } : {}),
      ...(evalCaseId ? { evalCaseId } : {}),
      phase,
      elapsedMs: Math.round(performance.now() - startedAt),
      ...details,
    };
    appendGatewayLog(record);
    console.info(`[GW-INVOKE] ${JSON.stringify(record)}`);
  };
  emit.requestId = requestId;
  // 每个被接受的流式请求只落一条终态摘要：成功带上游 stopReason/完成证明/用量，
  // 上游失败、协议坏帧、未观测到完成信号与取消各有独立状态，便于按 turnId 回查。
  emit.finish = (status, details = {}) => {
    if (finished) return;
    finished = true;
    const resolved = status !== 'ok'
      ? status
      : failure?.status ?? (summary.completionObserved ? 'ok' : 'incomplete_stream');
    emit('invoke_completed', { ...(failure ?? {}), status: resolved, ...summary, ...details });
  };
  return emit;
}

const server = createServer(async (req, res) => {
  const origin = req.headers?.origin;
  if (isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Binder-Turn-Id, X-Binder-Round-Index, X-Binder-Attempt, X-Binder-Purpose, X-Binder-Eval-Case',
  );
  res.setHeader('Access-Control-Expose-Headers', 'X-Binder-Request-Id, X-Binder-Gateway-Build');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    return json(res, 200, { ok: true, dev: true, providers: Object.keys(PROVIDERS), gatewayBuild: GATEWAY_BUILD });
  }

  // 订阅状态只读快照（S1b）：Bearer 或 ?token= 会话令牌；未认证 401。
  if (req.method === 'GET') {
    const parsed = new URL(req.url, 'http://localhost');
    if (parsed.pathname !== '/subscription/status') {
      // 继续匹配后续路由
    } else {
    const token = extractBearerToken(req, null) ?? parsed.searchParams.get('token');
    const session = verifyToken(token);
    if (!session) {
      return json(res, 401, {
        error: 'unauthorized',
        reason: token ? 'token_expired_or_invalid' : 'missing_token',
        reauth_required: true,
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, subscriptionSnapshot(session.userId));
    }
  }

  // AUTH：登录签发会话令牌（dev 最小）。
  if (req.method === 'POST' && req.url === '/auth/login') {
    const body = await readJsonOrReply(req, res);
    if (!body) return;
    return json(res, 200, login(body.email));
  }

  // AUTH：轮转续期（Bearer；旧令牌立即失效；失效/撤销 → 401 + reauth_required）。
  if (req.method === 'POST' && req.url === '/auth/refresh') {
    const token = extractBearerToken(req, null);
    const session = refresh(token);
    if (!session) {
      return json(res, 401, {
        error: 'unauthorized',
        reason: 'token_expired_or_invalid',
        reauth_required: true,
      });
    }
    return json(res, 200, session);
  }

  // AUTH：服务端撤销当前会话令牌；幂等，无论令牌是否存在都返回 204。
  if (req.method === 'POST' && req.url === '/auth/logout') {
    logout(extractBearerToken(req, null));
    res.writeHead(204);
    res.end();
    return;
  }

  // CLOUD-GATE：真门禁裁决（验令牌 + 订阅；替桩恒过，X-FORBID-002 服务端裁决）。
  if (req.method === 'POST' && req.url === '/gate/check') {
    const body = await readJsonOrReply(req, res);
    if (!body) return;
    const verdict = checkGate(body.token);
    if (verdict.verdict === 'passed') {
      return json(res, 200, verdict);
    }
    const denial = gateDenialPayload(verdict);
    return json(res, denial.status, denial.body);
  }

  // BYOK 代持（不回显密钥；强制会话令牌鉴权并按 user_id 隔离，防本地浏览器 CSRF 与跨租户越权）。
  if (req.method === 'POST' && req.url === '/byok/keys') {
    const body = await readJsonOrReply(req, res);
    if (!body) return;
    const session = requireAuthorizedSession(req, res, body);
    if (!session) return;
    if (!byokAllowed()) return rejectByokNotAllowed(res);
    if (!PROVIDERS[body.provider] || !body.api_key) {
      return json(res, 400, { error: `require { provider(${Object.keys(PROVIDERS).join('|')}), api_key }` });
    }
    setByokKey(session.userId, body.provider, body.api_key);
    return json(res, 200, { ok: true, provider: body.provider });
  }

  // BYOK 已配置 provider 列表（脱敏 preview，PI-GW-02；强制会话令牌鉴权并按 user_id 隔离）。
  if (req.method === 'GET' && req.url === '/byok/providers') {
    const session = requireAuthorizedSession(req, res);
    if (!session) return;
    return json(res, 200, { providers: listByokProviders(session.userId) });
  }

  // BYOK 真实连通性探活（使用已托管密文密钥发起 1-token 探测，绝不回显明文；AE-FOLLOWUP-02）。
  if (req.method === 'POST' && req.url === '/byok/test') {
    const body = await readJsonOrReply(req, res);
    if (!body) return;
    const session = requireAuthorizedSession(req, res, body);
    if (!session) return;
    if (!byokAllowed()) return rejectByokNotAllowed(res);
    const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    if (!provider || !PROVIDERS[provider]) {
      return json(res, 400, { error: `require { provider(${Object.keys(PROVIDERS).join('|')}) }` });
    }
    const apiKey = getByokKey(session.userId, provider);
    if (!apiKey) {
      return json(res, 200, {
        reachable: false,
        provider,
        model: model || null,
        latencyMs: 0,
        errorCode: 'KEY_NOT_CONFIGURED',
        message: `尚未配置 ${provider} 的密钥`,
      });
    }
    const result = await probeByokConnection(provider, apiKey, model || undefined);
    return json(res, 200, result);
  }

  // BR-AG-DATA-019 · L2 1x1 PNG 视觉能力探针（使用已托管 BYOK 或网关预设密钥，绝不回显明文密钥）。
  if (req.method === 'POST' && req.url === '/models/probe') {
    const body = await readJsonOrReply(req, res);
    if (!body) return;
    const session = requireAuthorizedSession(req, res, body);
    if (!session) return;
    const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    if (!provider || !PROVIDERS[provider]) {
      return json(res, 400, { error: `require { provider(${Object.keys(PROVIDERS).join('|')}) }` });
    }
    const envKey = process.env[`GW_${provider.toUpperCase()}_KEY`];
    const apiKey = getByokKey(session.userId, provider)
      || (typeof envKey === 'string' && envKey.trim().length > 0 ? envKey.trim() : null);
    if (!apiKey) {
      return json(res, 200, {
        provider,
        model: model || null,
        vision: 'unknown',
        source: 'active_probe',
        verifiedAt: new Date().toISOString(),
        ttlSecs: 300,
        latencyMs: 0,
        message: `尚未配置 ${provider} 的可用密钥，无法探测视觉能力`,
      });
    }
    const result = await probeModelCapabilities(provider, apiKey, model || undefined);
    return json(res, 200, result);
  }

  // BYOK 删除指定 provider 密钥，立即生效（强制会话令牌鉴权并按 user_id 隔离）。
  if (req.method === 'DELETE' && req.url.startsWith('/byok/keys/')) {
    const session = requireAuthorizedSession(req, res);
    if (!session) return;
    let provider;
    try {
      provider = decodeURIComponent(req.url.slice('/byok/keys/'.length));
    } catch {
      return json(res, 400, { error: 'invalid provider path encoding' });
    }
    deleteByokKey(session.userId, provider);
    return json(res, 200, { ok: true, provider });
  }

  // 预设模型清单（TERM-AG-010，桌面端仅消费；仅下发网关已配置密钥或当前会话已配 BYOK 的可用预设模型）。
  if (req.method === 'GET' && req.url === '/models') {
    const token = extractBearerToken(req, null);
    const session = token ? verifyToken(token) : null;
    const activePresets = PRESET_MODELS.filter((entry) => {
      const envKey = process.env[`GW_${String(entry.provider || '').toUpperCase()}_KEY`];
      if (typeof envKey === 'string' && envKey.trim().length > 0) return true;
      if (byokAllowed() && session?.userId && getByokKey(session.userId, entry.provider)) return true;
      return false;
    });
    return json(res, 200, { models: activePresets });
  }

  if (req.method === 'POST' && req.url === '/invoke/stream') {
    const trace = invokeTrace(req);
    res.setHeader('X-Binder-Request-Id', trace.requestId);
    res.setHeader('X-Binder-Gateway-Build', GATEWAY_BUILD);
    const abortController = new AbortController();
    let disconnected = false;
    const onDisconnect = () => {
      if (res.writableEnded || disconnected) return;
      disconnected = true;
      trace('client_disconnected');
      abortController.abort();
    };
    res.once('close', onDisconnect);
    res.once('finish', () => trace('response_finished'));
    req.once('aborted', onDisconnect);
    trace('request_received');
    const body = await readJsonOrReply(req, res, {
      onRejected: (reason) => {
        if (!abortController.signal.aborted) trace('request_rejected', { reason });
      },
    });
    if (!body || abortController.signal.aborted) return;
    trace('request_body_parsed');
    const name = body.provider || 'openai';
    const provider = PROVIDERS[name];
    if (!provider) {
      trace('request_rejected', { reason: 'unknown_provider' });
      return json(res, 400, { error: `unknown provider: ${name}`, providers: Object.keys(PROVIDERS) });
    }

    // 门禁前置（X-SEQ-001）：必经裁决。令牌问题→401（客户端重登录）；额度/订阅→429（不重登录，PI-GW-DEV-05）。
    const verdict = checkGate(extractBearerToken(req, body));
    if (verdict.verdict !== 'passed') {
      trace('request_rejected', { reason: 'gate_denied' });
      const denial = gateDenialPayload(verdict);
      return json(res, denial.status, denial.body);
    }
    // 门禁通过的可关联身份（不含令牌/正文），用于把网关日志与用量行对齐。
    trace('gate_passed', { userId: verdict.userId });

    // 密钥优先级：请求体 api_key > BYOK 代持（按 userId 隔离）> 平台 env。不落盘、不记录；日志只记来源类别。
    const requestKey = body.api_key || null;
    const byokKey = requestKey ? null : getByokKey(verdict.userId, name);
    const envKey = requestKey || byokKey ? null : process.env[`GW_${name.toUpperCase()}_KEY`];
    const apiKey = requestKey || byokKey || envKey;
    const keySource = requestKey ? 'request' : byokKey ? 'byok' : envKey ? 'env' : 'missing';
    trace('api_key_resolved', { keySource });
    if (!apiKey) {
      trace('request_rejected', { reason: 'missing_api_key' });
      // 返回 503 而非 401：缺失上游模型密钥不是登录会话过期，客户端不得误清有效会话令牌。
      return json(res, 503, {
        code: 'GW_PROVIDER_KEY_MISSING',
        error: `no api key for ${name}（BYOK 或 env GW_${name.toUpperCase()}_KEY）`,
      });
    }
    if (!body.model || !Array.isArray(body.messages)) {
      trace('request_rejected', { reason: 'invalid_request_shape' });
      return json(res, 400, { error: 'require { model, messages[] }' });
    }
    if (body.max_tokens != null && (!Number.isSafeInteger(body.max_tokens) || body.max_tokens < 1)) {
      trace('request_rejected', { reason: 'invalid_output_limit' });
      return json(res, 400, { error: 'max_tokens must be a positive safe integer' });
    }
    const rawMaxTokensTier = body.max_tokens_tier
      ?? body.maxTokensTier
      ?? req.headers['x-binder-max-tokens-tier']
      ?? null;
    let maxTokensTier = null;
    if (rawMaxTokensTier != null && rawMaxTokensTier !== '') {
      if (typeof rawMaxTokensTier !== 'string' || !MAX_TOKENS_TIERS.includes(rawMaxTokensTier.trim().toLowerCase())) {
        trace('request_rejected', { reason: 'invalid_max_tokens_tier' });
        return json(res, 400, { error: `max_tokens_tier must be one of: ${MAX_TOKENS_TIERS.join(', ')}` });
      }
      maxTokensTier = rawMaxTokensTier.trim().toLowerCase();
    }
    const purpose = traceHeader(req.headers['x-binder-purpose'])
      || (typeof body.purpose === 'string' ? traceHeader(body.purpose) : null);
    const disableThinking = body.disable_thinking === true
      || body.disableThinking === true
      || purpose === 'compaction';
    // 请求形态：只记计数与上限，不记消息或工具原文。
    trace('request_accepted', {
      userId: verdict.userId,
      keySource,
      messageCount: body.messages.length,
      toolCount: Array.isArray(body.tools) ? body.tools.length : 0,
      requestedMaxTokens: body.max_tokens ?? null,
      ...(maxTokensTier ? { maxTokensTier } : {}),
      ...(disableThinking ? { disableThinking: true } : {}),
    });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Binder-Gateway-Build': GATEWAY_BUILD,
      'X-Binder-Request-Id': trace.requestId,
    });
    res.flushHeaders();
    trace('response_headers_sent');
    let outcome = 'ok';
    let observedUsage = null;
    const onStageWithUsage = (phase, detail) => {
      if (detail?.usage && typeof detail.usage === 'object') {
        observedUsage = detail.usage;
      }
      trace(phase, detail);
    };
    try {
      trace('upstream_request_started', { provider: name, model: traceHeader(body.model) });
      const sessionId = typeof body.session_id === 'string'
        ? body.session_id
        : (typeof body.sessionId === 'string' ? body.sessionId : undefined);
      const promptCacheKey = typeof body.prompt_cache_key === 'string'
        ? body.prompt_cache_key
        : (typeof body.promptCacheKey === 'string' ? body.promptCacheKey : undefined);
      await streamProvider(
        provider,
        {
          model: body.model,
          messages: body.messages,
          apiKey,
          maxTokens: body.max_tokens,
          maxTokensTier,
          tools: body.tools,
          sessionId,
          promptCacheKey,
          purpose,
          disableThinking,
        },
        res,
        { signal: abortController.signal, onStage: onStageWithUsage, partialArgumentAudit: body.partial_argument_audit === true },
      );
      trace('upstream_stream_finished');
    } catch (e) {
      if (abortController.signal.aborted) {
        outcome = disconnected ? 'client_disconnected' : 'upstream_cancelled';
        trace('upstream_cancelled');
      } else {
        outcome = 'upstream_error';
        // The provider adapter records the read/processing boundary. Keep only
        // machine-safe codes here; arbitrary error messages may contain content.
        const safeCode = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : null;
        const classified = classifyUpstreamStreamFailure(e);
        trace('upstream_failed', {
          errorName: traceHeader(e?.name) || 'Error',
          errorCode: safeCode(e?.code),
          causeCode: classified.causeCode,
          category: classified.category,
        });
        sse(res, 'error', {
          code: classified.code,
          message: classified.message,
          retriable: classified.retriable,
          ...(classified.causeCode ? { causeCode: classified.causeCode } : {}),
        });
      }
    } finally {
      // BYOK / 请求自带密钥透传不扣减平台日额度（ent::byok 契约）；仅平台密钥调用计入 usage。
      if (keySource === 'env') {
        recordUsage({ userId: verdict.userId, provider: name, model: body.model, usage: observedUsage });
      }
    }
    if (!res.destroyed && !res.writableEnded) res.end();
    // 终态摘要放在响应收尾之后，作为该请求在日志里的最后一条记录。
    trace.finish(outcome);
    return;
  }

  // 受控网络研究代理（REQ-AG-010 / BR-AG-DATA-015）：复走订阅门禁，仅转发查询或公开 URL。
  if (req.method === 'POST' && (req.url === '/v1/web/search' || req.url === '/v1/web/fetch')) {
    const body = await readJsonOrReply(req, res, {
      invalidCode: 'AG_WEB_INVALID_JSON',
      tooLargeCode: 'AG_WEB_PAYLOAD_TOO_LARGE',
    });
    if (!body) return;
    const verdict = checkGate(extractBearerToken(req, body));
    if (verdict.verdict !== 'passed') {
      const code = verdict.reauth_required ? 401 : 429;
      return json(res, code, {
        error: 'gate_denied',
        reason: verdict.reason,
        reauth_required: !!verdict.reauth_required,
      });
    }
    const abortController = new AbortController();
    const onWebDisconnect = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.once('aborted', onWebDisconnect);
    res.once('close', onWebDisconnect);
    try {
      const payload =
        req.url === '/v1/web/search'
          ? await searchPublicWeb(body.query, {
              maxResults: body.max_results,
              recencyDays: body.recency_days,
              signal: abortController.signal,
            })
          : await fetchPublicWebPage(body.url, {
              maxChars: body.max_chars,
              signal: abortController.signal,
            });
      return json(res, 200, payload);
    } catch (err) {
      if (err instanceof WebResearchError) {
        return json(res, err.statusCode, {
          code: err.code,
          error: err.message,
          retriable: err.retriable,
        });
      }
      return json(res, 502, {
        code: 'AG_WEB_GATEWAY_ERROR',
        error: err?.message || 'web research gateway error',
        retriable: true,
      });
    }
  }

  // 受控 AI 生图代理（asset.generate_image）：复走订阅门禁与 BYOK/平台密钥隔离，返回 Base64 图像字节。
  if (req.method === 'POST' && req.url === '/v1/images/generate') {
    const body = await readJsonOrReply(req, res, {
      invalidCode: 'AG_IMAGE_INVALID_JSON',
      tooLargeCode: 'AG_IMAGE_PAYLOAD_TOO_LARGE',
    });
    if (!body) return;
    const token = extractBearerToken(req, body);
    const verdict = checkGate(token);
    if (verdict.verdict !== 'passed') {
      const code = verdict.reauth_required ? 401 : 429;
      return json(res, code, {
        error: 'gate_denied',
        reason: verdict.reason,
        reauth_required: !!verdict.reauth_required,
      });
    }
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 1200) {
      return json(res, 400, {
        code: 'AG_IMAGE_PROMPT_INVALID',
        error: 'prompt 必须为 1..1200 字符',
        retriable: false,
      });
    }
    const user = verifyToken(token);
    const userId = user?.sub || verdict.user_id || '';
    const openaiKey = getByokKey(userId, 'openai') || process.env.GW_OPENAI_KEY || '';
    const geminiKey = getByokKey(userId, 'gemini') || process.env.GW_GEMINI_KEY || '';
    const aspectRatio = typeof body.aspect_ratio === 'string' ? body.aspect_ratio : '16:9';
    const size =
      typeof body.size === 'string'
        ? body.size
        : aspectRatio === '1:1'
          ? '1024x1024'
          : aspectRatio === '3:4'
            ? '1024x1536'
            : '1536x1024';

    const abortController = new AbortController();
    const onDisconnect = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.once('aborted', onDisconnect);
    res.once('close', onDisconnect);

    try {
      if (openaiKey) {
        const model = process.env.GW_OPENAI_IMAGE_MODEL || 'gpt-image-1';
        const up = await fetch('https://api.openai.com/v1/images/generations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({ model, prompt, n: 1, size }),
          signal: abortController.signal,
        });
        const data = await up.json().catch(() => ({}));
        if (!up.ok) {
          return json(res, up.status >= 500 ? 502 : up.status, {
            code: 'AG_IMAGE_UPSTREAM_ERROR',
            error: data?.error?.message || `OpenAI 生图失败 (${up.status})`,
            retriable: up.status === 429 || up.status >= 500,
          });
        }
        const first = data?.data?.[0];
        if (!first?.b64_json) {
          return json(res, 502, {
            code: 'AG_IMAGE_EMPTY_RESPONSE',
            error: 'OpenAI 未返回 b64_json 图像数据',
            retriable: true,
          });
        }
        return json(res, 200, {
          ok: true,
          provider: 'openai',
          model,
          mime_type: 'image/png',
          image_base64: first.b64_json,
          revised_prompt: first.revised_prompt || null,
        });
      }
      if (geminiKey) {
        const model = process.env.GW_GEMINI_IMAGE_MODEL || 'imagen-3.0-generate-002';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predict?key=${encodeURIComponent(geminiKey)}`;
        const up = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: { sampleCount: 1, aspectRatio },
          }),
          signal: abortController.signal,
        });
        const data = await up.json().catch(() => ({}));
        if (!up.ok) {
          return json(res, up.status >= 500 ? 502 : up.status, {
            code: 'AG_IMAGE_UPSTREAM_ERROR',
            error: data?.error?.message || `Gemini 生图失败 (${up.status})`,
            retriable: up.status === 429 || up.status >= 500,
          });
        }
        const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
        if (!b64) {
          return json(res, 502, {
            code: 'AG_IMAGE_EMPTY_RESPONSE',
            error: 'Gemini 未返回 bytesBase64Encoded 图像数据',
            retriable: true,
          });
        }
        return json(res, 200, {
          ok: true,
          provider: 'gemini',
          model,
          mime_type: 'image/png',
          image_base64: b64,
          revised_prompt: null,
        });
      }
      return json(res, 422, {
        code: 'AG_IMAGE_GEN_NOT_CONFIGURED',
        error:
          '当前网关或 BYOK 尚未配置支持生图的 OpenAI / Gemini 密钥；可在设置中配置后重试，或优先使用离线内置视觉渲染器（geoMap/mermaid/functionPlot/abc）',
        retriable: false,
      });
    } catch (err) {
      return json(res, 502, {
        code: 'AG_IMAGE_GATEWAY_ERROR',
        error: err?.message || 'image generation gateway error',
        retriable: true,
      });
    }
  }

  // W-07 Admin Portal：独立管理员鉴权（fail-closed），/admin/v1/* 与 /telemetry/events 统一入口。
  if (await handleAdminRoute(req, res, { gatewayBuild: GATEWAY_BUILD })) return;

  json(res, 404, { error: 'not found' });
});

server.listen(PORT, HOST, () => {
  const started = {
    ts: new Date().toISOString(),
    phase: 'gateway_started',
    host: HOST,
    port: PORT,
    build: GATEWAY_BUILD,
    providers: Object.keys(PROVIDERS),
    logFile: fileURLToPath(LOG_FILE),
    logMaxBytes: LOG_MAX_BYTES,
  };
  appendGatewayLog(started);
  console.log(
    `[dev-gateway] http://${HOST}:${PORT} build=${GATEWAY_BUILD} — providers: ${Object.keys(PROVIDERS).join(', ')} | 模块: providers/auth/gate/lic/byok/db(sqlite)/kms(信封)`,
  );
  console.log(`[dev-gateway] trace_log=${started.logFile} max_bytes=${LOG_MAX_BYTES}`);
});
