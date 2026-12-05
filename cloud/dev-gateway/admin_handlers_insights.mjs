// ADMIN-INSIGHTS 模块（W-07 管理端第一阶段）：调用日志与 Trace / 用量成本与风控 /
// Telemetry 与反馈 / RBAC 与审计。
// 只输出脱敏字段：日志阶段详情经 admin_traces 白名单过滤，绝不回显请求/响应正文。

import { randomBytes } from 'node:crypto';
import * as repo from './admin_repo.mjs';
import { ROLES, capabilitiesForRole, hashAdminToken, hasBootstrapToken } from './admin_auth.mjs';
import {
  AdminError,
  isoNow,
  optionalBoolean,
  optionalEnum,
  optionalInteger,
  optionalNumber,
  optionalString,
  parsePagination,
  parseTimeRange,
  requiredString,
  stringParam,
  isoParam,
  validateUserId,
} from './admin_http.mjs';
import { buildPhaseWaterfall, filterSummaries, loadTraceIndex } from './admin_traces.mjs';

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function newId(prefix) {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

// ── 8a. /me ─────────────────────────────────────────────────────────────────

export function getMe(ctx) {
  return {
    status: 200,
    body: {
      actor: {
        id: ctx.actor.id,
        name: ctx.actor.name,
        role: ctx.actor.role,
        source: ctx.actor.source,
      },
      capabilities: ctx.actor.capabilities,
      roles: ROLES.map((role) => ({ role, capabilities: capabilitiesForRole(role) })),
      gateway_build: ctx.options.gatewayBuild,
      server_time: isoNow(ctx.now),
    },
  };
}

// ── 5. 调用日志与 Trace ──────────────────────────────────────────────────────

export async function listTraces(ctx) {
  const { page, pageSize } = parsePagination(ctx.searchParams, { defaultPageSize: 50, maxPageSize: 200 });
  const filters = {
    userId: stringParam(ctx.searchParams, 'user_id', { maxLength: 200 }),
    turnId: stringParam(ctx.searchParams, 'turn_id', { maxLength: 128 }),
    requestId: stringParam(ctx.searchParams, 'request_id', { maxLength: 128 }),
    provider: stringParam(ctx.searchParams, 'provider', { maxLength: 32 }),
    status: stringParam(ctx.searchParams, 'status', { maxLength: 64 }),
    since: isoParam(ctx.searchParams, 'since'),
    until: isoParam(ctx.searchParams, 'until'),
  };
  if (filters.since && filters.until && filters.since >= filters.until) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'since 必须早于 until');
  }
  const { summaries, stats } = await loadTraceIndex(ctx.options.logPaths);
  const filtered = filterSummaries(summaries, filters);
  const offset = (page - 1) * pageSize;
  return {
    status: 200,
    body: {
      items: filtered.slice(offset, offset + pageSize),
      total: filtered.length,
      page,
      page_size: pageSize,
      total_pages: Math.ceil(filtered.length / pageSize),
      filters: {
        user_id: filters.userId || null,
        turn_id: filters.turnId || null,
        request_id: filters.requestId || null,
        provider: filters.provider || null,
        status: filters.status || null,
        since: filters.since,
        until: filters.until,
      },
      log: {
        files: stats.files.length,
        lines: stats.lines,
        parsed: stats.parsed,
        malformed_lines: stats.malformed_lines,
        ignored_lines: stats.ignored_lines,
        partial_tail: stats.partial_tail,
        missing_files: stats.missing_files,
        truncated: stats.truncated,
      },
    },
  };
}

export async function getTraceDetail(ctx) {
  const requestId = requiredString(ctx.params, 'requestId', { min: 1, max: 128 });
  const { summaries, entries, stats } = await loadTraceIndex(ctx.options.logPaths);
  const entry = entries.get(requestId);
  if (!entry) {
    throw new AdminError(404, 'GW_ADMIN_TRACE_NOT_FOUND', '未找到该 requestId 的调用记录', {
      request_id: requestId,
    });
  }
  const trace = summaries.find((item) => item.request_id === requestId) ?? null;
  return {
    status: 200,
    body: {
      trace,
      phases: buildPhaseWaterfall(entry.phases),
      log: {
        malformed_lines: stats.malformed_lines,
        ignored_lines: stats.ignored_lines,
        partial_tail: stats.partial_tail,
        truncated: stats.truncated,
      },
    },
  };
}

// ── 6a. 用量与成本分析 ───────────────────────────────────────────────────────

function logProviderStats(items) {
  const map = new Map();
  for (const item of items) {
    const provider = item.provider ?? 'unknown';
    let bucket = map.get(provider);
    if (!bucket) {
      bucket = { provider, completed: 0, errors: 0, latency_sum: 0, latency_samples: 0 };
      map.set(provider, bucket);
    }
    if (item.status === 'in_progress') continue;
    bucket.completed += 1;
    if (item.is_error) bucket.errors += 1;
    if (Number.isFinite(item.elapsed_ms)) {
      bucket.latency_sum += item.elapsed_ms;
      bucket.latency_samples += 1;
    }
  }
  return map;
}

export async function getUsageAnalytics(ctx) {
  const range = parseTimeRange(ctx.searchParams, { now: ctx.now, defaultDays: 7 });
  const userId = stringParam(ctx.searchParams, 'user_id', { maxLength: 200 });
  const provider = stringParam(ctx.searchParams, 'provider', { maxLength: 32 });

  const totals = repo.sumUsageBetween({ ...range, userId });
  const daily = repo.usageDailyBetween({ ...range, userId });
  const providerTokens = repo.usageByProviderBetween({ ...range, userId })
    .filter((row) => !provider || row.provider === provider);
  const byModel = repo.usageByModelBetween({ ...range, userId, provider });
  const cost = repo.estimateCost(byModel);
  const costByModel = new Map(cost.by_model.map((item) => [`${item.provider}/${item.model}`, item.estimated_usd]));

  const { summaries, stats } = await loadTraceIndex(ctx.options.logPaths);
  const logItems = filterSummaries(summaries, {
    userId,
    provider,
    since: range.from,
    until: range.to,
  });
  const logProviders = logProviderStats(logItems);
  const completed = logItems.filter((item) => item.status !== 'in_progress');

  const providerNames = new Set([
    ...providerTokens.map((row) => row.provider),
    ...logProviders.keys(),
  ]);
  const byProvider = [...providerNames].sort().map((name) => {
    const tokens = providerTokens.find((row) => row.provider === name);
    const log = logProviders.get(name);
    return {
      provider: name,
      calls: tokens?.calls ?? 0,
      prompt_tokens: tokens?.prompt_tokens ?? 0,
      completion_tokens: tokens?.completion_tokens ?? 0,
      total_tokens: tokens?.total_tokens ?? 0,
      cache_read_tokens: tokens?.cache_read_tokens ?? 0,
      cache_write_tokens: tokens?.cache_write_tokens ?? 0,
      reasoning_tokens: tokens?.reasoning_tokens ?? 0,
      gateway_calls: log ? log.completed + log.errors : 0,
      gateway_errors: log?.errors ?? 0,
      success_rate: log && log.completed ? round((log.completed - log.errors) / log.completed) : null,
      avg_latency_ms: log && log.latency_samples ? Math.round(log.latency_sum / log.latency_samples) : null,
    };
  });

  return {
    status: 200,
    body: {
      range,
      filters: { user_id: userId || null, provider: provider || null },
      totals: {
        calls: totals?.calls ?? 0,
        prompt_tokens: totals?.prompt_tokens ?? 0,
        completion_tokens: totals?.completion_tokens ?? 0,
        total_tokens: totals?.total_tokens ?? 0,
        cache_read_tokens: totals?.cache_read_tokens ?? 0,
        cache_write_tokens: totals?.cache_write_tokens ?? 0,
        reasoning_tokens: totals?.reasoning_tokens ?? 0,
        gateway_calls: logItems.length,
        gateway_errors: logItems.filter((item) => item.is_error).length,
      },
      daily,
      by_provider: byProvider,
      by_model: byModel.map((row) => ({
        ...row,
        estimated_usd: costByModel.get(`${row.provider}/${row.model}`) ?? 0,
      })),
      cost: {
        currency: cost.currency,
        estimated_usd: cost.estimated_usd,
        pricing_version: cost.pricing_version,
        pricing_note: cost.pricing_note,
      },
      log: {
        malformed_lines: stats.malformed_lines,
        ignored_lines: stats.ignored_lines,
        partial_tail: stats.partial_tail,
        truncated: stats.truncated,
      },
      sources: {
        tokens: 'usage 表（平台密钥计量）',
        gateway_calls_and_latency: 'gateway.log',
        cost: '静态估算价目 × usage token',
      },
    },
  };
}

// ── 6b. 告警规则与触发检测 ──────────────────────────────────────────────────

const ALERT_METRICS = ['error_rate', 'avg_latency_ms', 'request_count', 'token_usage'];

function assertAlertThreshold(metric, threshold) {
  if (metric === 'error_rate' && (threshold < 0 || threshold > 1)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'error_rate 阈值必须在 0..1', {
      field: 'threshold',
    });
  }
  if (metric !== 'error_rate' && (threshold < 0 || threshold > 1_000_000_000_000)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'threshold 超出允许范围', {
      field: 'threshold',
    });
  }
}

function readAlertPayload(body, { partial }) {
  const payload = {};
  const name = partial ? optionalString(body, 'name', { min: 1, max: 64 }) : requiredString(body, 'name', { max: 64 });
  if (name !== undefined) payload.name = name;
  const metric = optionalEnum(body, 'metric', ALERT_METRICS);
  if (metric !== undefined) payload.metric = metric;
  const threshold = optionalNumber(body, 'threshold', { min: 0, max: 1_000_000_000_000 });
  if (threshold !== undefined) payload.threshold = threshold;
  const windowMinutes = optionalInteger(body, 'window_minutes', { min: 1, max: 10_080 });
  if (windowMinutes !== undefined) payload.windowMinutes = windowMinutes;
  const enabled = optionalBoolean(body, 'enabled');
  if (enabled !== undefined) payload.enabled = enabled;
  if (!partial) {
    if (payload.metric === undefined) {
      throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `缺少 metric（${ALERT_METRICS.join('|')}）`, {
        field: 'metric',
      });
    }
    if (payload.threshold === undefined) {
      throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '缺少 threshold', { field: 'threshold' });
    }
    if (payload.windowMinutes === undefined) {
      throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '缺少 window_minutes', { field: 'window_minutes' });
    }
  }
  return payload;
}

export function listAlertRules() {
  return { status: 200, body: { rules: repo.listAlertRules() } };
}

export function createAlertRule(ctx) {
  const payload = readAlertPayload(ctx.body, { partial: false });
  assertAlertThreshold(payload.metric, payload.threshold);
  const id = newId('alr');
  const rule = repo.createAlertRule({
    id,
    name: payload.name,
    metric: payload.metric,
    threshold: payload.threshold,
    windowMinutes: payload.windowMinutes,
    enabled: payload.enabled ?? true,
    now: ctx.now,
  });
  return {
    status: 201,
    body: { rule },
    audit: { action: 'alerts.rule_create', target_type: 'alert_rule', target_id: id, detail: { rule } },
  };
}

export function updateAlertRule(ctx) {
  const id = requiredString(ctx.params, 'id', { min: 1, max: 64 });
  const existing = repo.getAlertRule(id);
  if (!existing) {
    throw new AdminError(404, 'GW_ADMIN_ALERT_RULE_NOT_FOUND', '告警规则不存在', { rule_id: id });
  }
  const payload = readAlertPayload(ctx.body, { partial: true });
  if (!Object.keys(payload).length) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '至少提供一个可修改字段');
  }
  assertAlertThreshold(payload.metric ?? existing.metric, payload.threshold ?? existing.threshold);
  const rule = repo.updateAlertRule(id, payload, ctx.now);
  return {
    status: 200,
    body: { rule },
    audit: { action: 'alerts.rule_update', target_type: 'alert_rule', target_id: id, detail: { changes: payload } },
  };
}

export async function getTriggeredAlerts(ctx) {
  const rules = repo.listAlertRules().filter((rule) => rule.enabled);
  const now = ctx.now;
  const nowIso = isoNow(now);
  const { summaries } = await loadTraceIndex(ctx.options.logPaths);
  const results = [];
  for (const rule of rules) {
    const windowStart = new Date(now - rule.window_minutes * 60_000).toISOString();
    let observed = 0;
    let sampleSize = 0;
    let source = 'gateway.log';
    if (rule.metric === 'token_usage') {
      const sum = repo.sumUsageBetween({ from: windowStart, to: nowIso });
      observed = sum?.total_tokens ?? 0;
      sampleSize = sum?.calls ?? 0;
      source = 'usage';
    } else {
      const items = summaries.filter((item) => item.started_at && item.started_at >= windowStart);
      if (rule.metric === 'request_count') {
        observed = items.length;
        sampleSize = items.length;
      } else {
        const finished = items.filter((item) => item.status !== 'in_progress');
        if (rule.metric === 'error_rate') {
          observed = finished.length ? finished.filter((item) => item.is_error).length / finished.length : 0;
          sampleSize = finished.length;
        } else {
          const latencies = finished.map((item) => item.elapsed_ms).filter((value) => Number.isFinite(value));
          observed = latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : 0;
          sampleSize = latencies.length;
        }
      }
    }
    observed = rule.metric === 'error_rate' ? round(observed) : Math.round(observed);
    results.push({
      rule_id: rule.id,
      name: rule.name,
      metric: rule.metric,
      threshold: rule.threshold,
      window_minutes: rule.window_minutes,
      observed,
      triggered: observed > rule.threshold,
      sample_size: sampleSize,
      source,
      evaluated_at: nowIso,
    });
  }
  results.sort((left, right) => Number(right.triggered) - Number(left.triggered) || right.observed - left.observed);
  return {
    status: 200,
    body: {
      generated_at: nowIso,
      evaluated_count: results.length,
      triggered_count: results.filter((item) => item.triggered).length,
      results,
      note: '阈值判定为 observed > threshold；error_rate/延迟/请求数来自 gateway.log，token_usage 来自 usage 表。',
    },
  };
}

// ── 7. Telemetry 汇总 ───────────────────────────────────────────────────────

export function getTelemetrySummary(ctx) {
  const range = parseTimeRange(ctx.searchParams, { now: ctx.now, defaultDays: 7 });
  const filters = {
    event_type: stringParam(ctx.searchParams, 'event_type', { maxLength: 64 }),
    platform: stringParam(ctx.searchParams, 'platform', { maxLength: 64 }),
    app_version: stringParam(ctx.searchParams, 'app_version', { maxLength: 64 }),
    user_id: stringParam(ctx.searchParams, 'user_id', { maxLength: 200 }),
  };
  const summary = repo.summarizeTelemetry({
    ...range,
    eventType: filters.event_type,
    platform: filters.platform,
    appVersion: filters.app_version,
    userId: filters.user_id,
  });
  return { status: 200, body: { range, filters, ...summary } };
}

// ── 7b. 反馈工单 ────────────────────────────────────────────────────────────

const FEEDBACK_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];

export function listFeedback(ctx) {
  const { page, pageSize } = parsePagination(ctx.searchParams, { defaultPageSize: 20, maxPageSize: 100 });
  const status = stringParam(ctx.searchParams, 'status', { maxLength: 32 });
  if (status && !FEEDBACK_STATUSES.includes(status)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `status 必须是 ${FEEDBACK_STATUSES.join('|')}`, {
      field: 'status',
    });
  }
  const category = stringParam(ctx.searchParams, 'category', { maxLength: 64 });
  const rawUserId = stringParam(ctx.searchParams, 'user_id', { maxLength: 200 });
  const userId = rawUserId ? validateUserId(rawUserId) : '';
  return {
    status: 200,
    body: repo.listFeedback({ page, pageSize, status, category, userId }),
  };
}

export function createFeedback(ctx) {
  const category = requiredString(ctx.body, 'category', { maxLength: 64 });
  const title = requiredString(ctx.body, 'title', { maxLength: 200 });
  const note = optionalString(ctx.body, 'note', { maxLength: 4000, nullable: true }) ?? null;
  const assignee = optionalString(ctx.body, 'assignee', { maxLength: 64, nullable: true }) ?? null;
  const status = optionalEnum(ctx.body, 'status', FEEDBACK_STATUSES) ?? 'open';
  const rawUserId = optionalString(ctx.body, 'user_id', { maxLength: 200, nullable: true }) ?? null;
  const userId = rawUserId ? validateUserId(rawUserId) : null;
  const id = newId('fb');
  const ticket = repo.createFeedback({
    id,
    ts: isoNow(ctx.now),
    userId,
    category,
    title,
    status,
    assignee,
    note,
    now: ctx.now,
  });
  return {
    status: 201,
    body: { ticket },
    audit: { action: 'feedback.create', target_type: 'feedback', target_id: id, detail: { ticket } },
  };
}

export function updateFeedback(ctx) {
  const id = requiredString(ctx.params, 'id', { min: 1, max: 64 });
  if (!repo.getFeedback(id)) {
    throw new AdminError(404, 'GW_ADMIN_FEEDBACK_NOT_FOUND', '反馈工单不存在', { feedback_id: id });
  }
  const patch = {};
  const status = optionalEnum(ctx.body, 'status', FEEDBACK_STATUSES);
  if (status !== undefined) patch.status = status;
  const assignee = optionalString(ctx.body, 'assignee', { maxLength: 64, nullable: true });
  if (assignee !== undefined) patch.assignee = assignee;
  const note = optionalString(ctx.body, 'note', { maxLength: 4000, nullable: true });
  if (note !== undefined) patch.note = note;
  const category = optionalString(ctx.body, 'category', { maxLength: 64 });
  if (category !== undefined) patch.category = category;
  const title = optionalString(ctx.body, 'title', { maxLength: 200 });
  if (title !== undefined) patch.title = title;
  if (!Object.keys(patch).length) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '至少提供一个可修改字段');
  }
  const ticket = repo.updateFeedback(id, patch, ctx.now);
  return {
    status: 200,
    body: { ticket },
    audit: { action: 'feedback.update', target_type: 'feedback', target_id: id, detail: { changes: patch } },
  };
}

// ── 8b. 管理员账号（仅 super_admin 可写） ────────────────────────────────────

export function listAdmins(ctx) {
  const { page, pageSize } = parsePagination(ctx.searchParams);
  const result = repo.listAdminUsers({ page, pageSize });
  return {
    status: 200,
    body: {
      ...result,
      page,
      page_size: pageSize,
      total_pages: Math.ceil(result.total / pageSize),
    },
  };
}

const ADMIN_STATUSES = ['active', 'disabled'];

function readAdminToken(body) {
  const token = requiredString(body, 'token', { min: 16, max: 256 });
  return token;
}

export function createAdmin(ctx) {
  const name = requiredString(ctx.body, 'name', { maxLength: 64 });
  const role = requiredString(ctx.body, 'role', { maxLength: 32 });
  if (!ROLES.includes(role)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `role 必须是 ${ROLES.join('|')}`, { field: 'role' });
  }
  const status = optionalEnum(ctx.body, 'status', ADMIN_STATUSES) ?? 'active';
  const token = readAdminToken(ctx.body);
  const tokenHash = hashAdminToken(token);
  if (repo.findAdminByTokenHash(tokenHash)) {
    throw new AdminError(409, 'GW_ADMIN_ADMIN_TOKEN_CONFLICT', '该令牌已被其他管理员使用');
  }
  const id = newId('adm');
  const admin = repo.createAdminUser({ id, name, role, tokenHash, status, now: ctx.now });
  return {
    status: 201,
    body: { admin, token_notice: '令牌仅在本次请求中提交，服务端只保存 SHA-256 哈希，响应不会回显令牌。' },
    audit: { action: 'admins.create', target_type: 'admin', target_id: id, detail: { name, role, status } },
  };
}

export function updateAdmin(ctx) {
  const id = requiredString(ctx.params, 'id', { min: 1, max: 64 });
  const existing = repo.getAdminUser(id);
  if (!existing) {
    throw new AdminError(404, 'GW_ADMIN_ADMIN_NOT_FOUND', '管理员不存在', { admin_id: id });
  }
  const patch = {};
  const name = optionalString(ctx.body, 'name', { maxLength: 64 });
  if (name !== undefined) patch.name = name;
  const role = optionalString(ctx.body, 'role', { maxLength: 32 });
  if (role !== undefined) {
    if (!ROLES.includes(role)) {
      throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `role 必须是 ${ROLES.join('|')}`, { field: 'role' });
    }
    patch.role = role;
  }
  const status = optionalEnum(ctx.body, 'status', ADMIN_STATUSES);
  if (status !== undefined) patch.status = status;
  if ('token' in ctx.body) {
    const tokenHash = hashAdminToken(readAdminToken(ctx.body));
    const owner = repo.findAdminByTokenHash(tokenHash);
    if (owner && owner.id !== id) {
      throw new AdminError(409, 'GW_ADMIN_ADMIN_TOKEN_CONFLICT', '该令牌已被其他管理员使用');
    }
    patch.tokenHash = tokenHash;
  }
  if (!Object.keys(patch).length) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '至少提供一个可修改字段');
  }
  const nextRole = patch.role ?? existing.role;
  const nextStatus = patch.status ?? existing.status;
  if (
    existing.role === 'super_admin'
    && existing.status === 'active'
    && !(nextRole === 'super_admin' && nextStatus === 'active')
    && repo.countActiveSuperAdmins() <= 1
    && !hasBootstrapToken(ctx.options.env)
  ) {
    throw new AdminError(409, 'GW_ADMIN_LAST_SUPER_ADMIN', '不能停用/降级唯一的 super_admin');
  }
  const admin = repo.updateAdminUser(id, patch, ctx.now);
  return {
    status: 200,
    body: { admin },
    audit: {
      action: 'admins.update',
      target_type: 'admin',
      target_id: id,
      detail: {
        changes: Object.fromEntries(Object.keys(patch).map((key) => [key, key === 'tokenHash' ? '[rotated]' : patch[key]])),
      },
    },
  };
}

// ── 8c. 审计日志 ────────────────────────────────────────────────────────────

export function listAuditLogs(ctx) {
  const { page, pageSize } = parsePagination(ctx.searchParams, { defaultPageSize: 50, maxPageSize: 200 });
  const filters = {
    actorId: stringParam(ctx.searchParams, 'actor_id', { maxLength: 128 }),
    action: stringParam(ctx.searchParams, 'action', { maxLength: 128 }),
    targetType: stringParam(ctx.searchParams, 'target_type', { maxLength: 64 }),
    targetId: stringParam(ctx.searchParams, 'target_id', { maxLength: 128 }),
    from: isoParam(ctx.searchParams, 'from'),
    to: isoParam(ctx.searchParams, 'to'),
  };
  if (filters.from && filters.to && filters.from >= filters.to) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'from 必须早于 to');
  }
  const result = repo.listAuditLogs({ page, pageSize, ...filters });
  return {
    status: 200,
    body: {
      ...result,
      page,
      page_size: pageSize,
      total_pages: Math.ceil(result.total / pageSize),
      filters: {
        actor_id: filters.actorId || null,
        action: filters.action || null,
        target_type: filters.targetType || null,
        target_id: filters.targetId || null,
        from: filters.from,
        to: filters.to,
      },
    },
  };
}
