// W-07 管理端路由集成测试（进程内 HTTP 替身）：
// RBAC 隔离、写操作强制审计、密文/正文零泄露、user_overrides → lic.evaluate、Trace/Telemetry/反馈/管理员。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { invokeAdmin } from './admin_testkit.mjs';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'gw-admin-routes-'));
process.env.GW_DATA_DIR = DATA_DIR;
process.env.GW_ADMIN_TOKEN = 'bootstrap-token-0123456789abcdef';
process.env.GW_DAILY_QUOTA = '5000';

const { db } = await import('./db.mjs');
const repo = await import('./admin_repo.mjs');
const auth = await import('./admin_auth.mjs');
const userAuth = await import('./auth.mjs');
const lic = await import('./lic.mjs');
const byok = await import('./byok.mjs');
const { handleAdminRoute } = await import('./admin_routes.mjs');

const BOOTSTRAP = 'bootstrap-token-0123456789abcdef';
const ENV = { GW_ADMIN_TOKEN: BOOTSTRAP };

function bearer(token = BOOTSTRAP) {
  return { authorization: `Bearer ${token}` };
}

async function call(method, url, { body = null, token = BOOTSTRAP, options = {} } = {}) {
  return invokeAdmin(
    handleAdminRoute,
    { env: ENV, gatewayBuild: 'test-build', ...options },
    { method, url, headers: token ? bearer(token) : {}, body },
  );
}

function countAudit() {
  return db.prepare('SELECT COUNT(*) AS n FROM admin_audit_log').get().n;
}

function auditRowsFor(action) {
  return db.prepare('SELECT * FROM admin_audit_log WHERE action = ? ORDER BY id ASC').all(action);
}

function insertUsage({
  userId,
  provider = 'deepseek',
  model = 'deepseek-flash',
  ts = new Date(Date.now() - 1_500).toISOString(), // 避开查询上界（ts < to）的同毫秒边界
  prompt = 10,
  completion = 5,
  total = 15,
  cacheRead = 3,
  cacheWrite = 1,
  reasoning = 2,
}) {
  db.prepare(
    `INSERT INTO usage(ts, user_id, provider, model, prompt_tokens, completion_tokens, total_tokens,
                       cache_read_tokens, cache_write_tokens, reasoning_tokens)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ts, userId, provider, model, prompt, completion, total, cacheRead, cacheWrite, reasoning);
}

function insertSession(userId, token, expiresInMs = 3600_000) {
  db.prepare('INSERT INTO sessions(token, user_id, exp) VALUES(?, ?, ?)').run(token, userId, Date.now() + expiresInMs);
}

function writeLog(name, records) {
  const path = join(DATA_DIR, name);
  writeFileSync(path, records.map((record) => JSON.stringify(record)).join('\n') + '\n', 'utf8');
  return path;
}

function createAdmin(id, role, token, status = 'active') {
  return repo.createAdminUser({ id, name: role, role, tokenHash: auth.hashAdminToken(token), status });
}

test.after(() => {
  rmSync(DATA_DIR, { recursive: true, force: true });
});

test.beforeEach(() => {
  db.prepare('DELETE FROM admin_users').run();
});

// ── 鉴权 / RBAC ──────────────────────────────────────────────────────────────

test('路由级 fail-closed：未配置管理端 → 所有 /admin/v1/*（含写）返回 503 且不写审计', async () => {
  const before = countAudit();
  for (const [method, url] of [
    ['GET', '/admin/v1/me'],
    ['GET', '/admin/v1/users'],
    ['POST', '/admin/v1/plans'],
  ]) {
    const response = await call(method, url, {
      body: method === 'POST' ? { id: 'x', name: 'X' } : null,
      options: { env: {} },
    });
    assert.equal(response.status, 503, `${method} ${url}`);
    assert.equal(response.json.error, 'GW_ADMIN_UNCONFIGURED');
  }
  assert.equal(countAudit(), before);
});

test('RBAC 隔离：角色能力不足返回 403，且被拒的写操作仍写审计', async () => {
  createAdmin('adm_operator', 'operator', 'operator-token-0123456789');
  createAdmin('adm_support', 'support', 'support-token-0123456789');
  createAdmin('adm_auditor', 'auditor', 'auditor-token-0123456789');

  const deniedAdminCreate = await call('POST', '/admin/v1/admins', {
    token: 'operator-token-0123456789',
    body: { name: 'x', role: 'operator', token: 'created-token-0123456789' },
  });
  assert.equal(deniedAdminCreate.status, 403);
  assert.equal(deniedAdminCreate.json.error, 'GW_ADMIN_FORBIDDEN');
  const deniedAudit = auditRowsFor('admins.create').at(-1);
  assert.equal(deniedAudit.actor_id, 'adm_operator');
  assert.equal(deniedAudit.actor_role, 'operator');
  assert.equal(JSON.parse(deniedAudit.detail_json).status, 403);

  const deniedPlanUpdate = await call('PUT', '/admin/v1/plans/free', {
    token: 'auditor-token-0123456789',
    body: { price_cents: 1 },
  });
  assert.equal(deniedPlanUpdate.status, 403);

  const deniedOverride = await call('PUT', '/admin/v1/users/u_rbac/override', {
    token: 'support-token-0123456789',
    body: { status: 'suspended' },
  });
  assert.equal(deniedOverride.status, 403);

  const operatorOverride = await call('PUT', '/admin/v1/users/u_rbac/override', {
    token: 'operator-token-0123456789',
    body: { status: 'suspended', note: 'rbac' },
  });
  assert.equal(operatorOverride.status, 200);

  const auditorAuditRead = await call('GET', '/admin/v1/audit-logs', { token: 'auditor-token-0123456789' });
  assert.equal(auditorAuditRead.status, 200);

  const supportAuditRead = await call('GET', '/admin/v1/audit-logs', { token: 'support-token-0123456789' });
  assert.equal(supportAuditRead.status, 403);

  const supportUsersRead = await call('GET', '/admin/v1/users', { token: 'support-token-0123456789' });
  assert.equal(supportUsersRead.status, 200);

  const auditorProbe = await call('POST', '/admin/v1/providers/deepseek/health-check', {
    token: 'auditor-token-0123456789',
    body: {},
  });
  assert.equal(auditorProbe.status, 403);
});

// ── 用户画像 / 密文零泄露 ────────────────────────────────────────────────────

test('用户画像与 BYOK 脱敏：绝不返回 envelope / 明文 key / 会话令牌 / key_preview', async () => {
  const userId = 'u_leak_probe';
  insertUsage({ userId });
  insertSession(userId, 'session-token-for-leak-probe');
  byok.setByokKey(userId, 'openai', 'sk-super-secret-key-0001');

  const list = await call('GET', '/admin/v1/users?search=u_leak_probe');
  assert.equal(list.status, 200);
  assert.ok(list.json.items.some((item) => item.user_id === userId));
  assert.ok(!list.raw.includes('sk-super-secret-key-0001'));
  assert.ok(!list.raw.includes('envelope'));

  const detail = await call('GET', `/admin/v1/users/${userId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.byok.count, 1);
  assert.deepEqual(Object.keys(detail.json.byok.providers[0]).sort(), ['provider', 'updated_at']);
  assert.equal(detail.json.byok.providers[0].provider, 'openai');
  assert.equal(detail.json.sessions.active, 1);
  assert.ok(detail.json.sessions.items[0].session_id.startsWith('sess_'));
  assert.deepEqual(Object.keys(detail.json.sessions.items[0]).sort(), ['expires_at', 'session_id']);

  for (const forbidden of [
    'sk-super-secret-key-0001',
    'session-token-for-leak-probe',
    'envelope',
    'wdek',
    'v2-envelope',
    'key_preview',
    'ciphertext',
  ]) {
    assert.ok(!detail.raw.includes(forbidden), `响应不应包含 ${forbidden}`);
  }
});

test('POST /users/:id/revoke-sessions：立即失效并写审计', async () => {
  const userId = 'u_revoke_probe';
  insertUsage({ userId });
  insertSession(userId, 'revoke-token-a');
  insertSession(userId, 'revoke-token-b');
  const before = auditRowsFor('users.revoke_sessions').length;

  const response = await call('POST', `/admin/v1/users/${userId}/revoke-sessions`, { body: { reason: 'test' } });
  assert.equal(response.status, 200);
  assert.equal(response.json.revoked, 2);

  const detail = await call('GET', `/admin/v1/users/${userId}`);
  assert.equal(detail.json.sessions.active, 0);

  const audits = auditRowsFor('users.revoke_sessions');
  assert.equal(audits.length, before + 1);
  assert.equal(audits.at(-1).target_id, userId);
  assert.equal(JSON.parse(audits.at(-1).detail_json).request.revoked, 2);
});

test('user_overrides 联动 lic.evaluate：封禁/停用立即拒绝，日配额覆盖默认 GW_DAILY_QUOTA', async () => {
  const userId = 'u_override_link';
  insertUsage({ userId });

  let response = await call('PUT', `/admin/v1/users/${userId}/override`, { body: { status: 'suspended' } });
  assert.equal(response.status, 200);
  assert.deepEqual(lic.evaluate(userId), { verdict: 'denied', reason: 'user_suspended' });

  response = await call('PUT', `/admin/v1/users/${userId}/override`, { body: { status: 'banned' } });
  assert.equal(response.status, 200);
  assert.deepEqual(lic.evaluate(userId), { verdict: 'denied', reason: 'user_banned' });

  response = await call('PUT', `/admin/v1/users/${userId}/override`, {
    body: { status: 'active', daily_quota_override: 0, note: 'hard stop' },
  });
  assert.equal(response.status, 200);
  assert.equal(lic.evaluate(userId).reason, 'quota_exceeded');
  assert.equal(lic.evaluate(userId).limit, 0);

  response = await call('PUT', `/admin/v1/users/${userId}/override`, {
    body: { daily_quota_override: 7 },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(lic.evaluate(userId), { verdict: 'passed', used: 1, limit: 7 });

  response = await call('PUT', `/admin/v1/users/${userId}/override`, {
    body: { status: 'suspended', expires_at: '2020-01-01T00:00:00.000Z' },
  });
  assert.equal(response.status, 200);
  assert.equal(lic.evaluate(userId).verdict, 'passed', '过期 override 应失效并回落默认');

  const unknownPlan = await call('PUT', `/admin/v1/users/${userId}/override`, {
    body: { plan_tier: 'not-a-plan' },
  });
  assert.equal(unknownPlan.status, 400);
  assert.equal(unknownPlan.json.error, 'GW_ADMIN_PLAN_UNKNOWN');

  const audits = auditRowsFor('users.override_update').filter((row) => row.target_id === userId);
  assert.ok(audits.length >= 5);
  assert.ok(audits.every((row) => row.actor_id === 'env:GW_ADMIN_TOKEN'));
});

// ── 套餐 / 模型 / Provider ───────────────────────────────────────────────────

test('套餐：默认 free/pro/team；创建/更新校验与审计；重复返回 409', async () => {
  const list = await call('GET', '/admin/v1/plans');
  assert.equal(list.status, 200);
  const ids = list.json.plans.map((plan) => plan.id);
  for (const id of ['free', 'pro', 'team']) assert.ok(ids.includes(id));
  assert.ok(list.json.plans.find((plan) => plan.id === 'free').enabled);

  const created = await call('POST', '/admin/v1/plans', {
    body: {
      id: 'growth',
      name: 'Growth',
      daily_requests: 500,
      monthly_tokens: 2_000_000,
      image_daily_quota: 10,
      web_daily_quota: 50,
      price_cents: 990,
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.plan.id, 'growth');
  assert.equal(auditRowsFor('plans.create').at(-1).target_id, 'growth');

  const duplicate = await call('POST', '/admin/v1/plans', {
    body: { id: 'growth', name: 'Growth 2' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.json.error, 'GW_ADMIN_PLAN_EXISTS');

  const updated = await call('PUT', '/admin/v1/plans/growth', {
    body: { name: 'Growth Plus', price_cents: 1290, enabled: false },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.plan.name, 'Growth Plus');
  assert.equal(updated.json.plan.enabled, false);
  assert.equal(auditRowsFor('plans.update').at(-1).target_id, 'growth');

  const invalid = await call('PUT', '/admin/v1/plans/growth', { body: { daily_requests: -1 } });
  assert.equal(invalid.status, 400);

  const missing = await call('PUT', '/admin/v1/plans/nope', { body: { name: 'x' } });
  assert.equal(missing.status, 404);
});

test('模型目录：MODEL_CATALOG + model_policies 合并，策略更新互斥默认并写审计', async () => {
  repo.upsertModelPolicy({ modelId: 'custom-model-1', provider: 'openai', note: 'policy only' });

  const list = await call('GET', '/admin/v1/models');
  assert.equal(list.status, 200);
  const flash = list.json.models.find((model) => model.model_id === 'deepseek-flash');
  assert.equal(flash.provider, 'deepseek');
  assert.equal(flash.enabled, true);
  assert.equal(flash.env_key_configured, false);
  assert.ok(list.json.models.some((model) => model.model_id === 'custom-model-1' && model.source === 'policy_only'));
  assert.ok(!list.raw.includes('GW_DEEPSEEK_KEY'));

  const updated = await call('PUT', '/admin/v1/models/deepseek-flash/policy', {
    body: { enabled: false, is_default: true, rpm_limit: 60, note: 'maintenance' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.model.enabled, false);
  assert.equal(updated.json.model.is_default, true);
  assert.equal(updated.json.model.rpm_limit, 60);
  assert.equal(auditRowsFor('models.policy_update').at(-1).target_id, 'deepseek-flash');

  const defaults = repo.listModelPolicies().filter((policy) => policy.is_default);
  assert.equal(defaults.length, 1);
  assert.equal(defaults[0].model_id, 'deepseek-flash');

  const unknown = await call('PUT', '/admin/v1/models/not-a-model/policy', { body: { enabled: false } });
  assert.equal(unknown.status, 404);
});

test('Provider 健康探测：复用环境密钥只读探测，响应/审计均不回显密钥', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init.headers });
    return new Response(JSON.stringify({ choices: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const env = { ...ENV, GW_DEEPSEEK_KEY: 'sk-gateway-env-secret-123' };

  const response = await call('POST', '/admin/v1/providers/deepseek/health-check', {
    body: {},
    options: { env, fetchImpl },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.reachable, true);
  assert.equal(response.json.env_key_configured, true);
  assert.ok(response.json.latency_ms >= 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers.Authorization, 'Bearer sk-gateway-env-secret-123');

  assert.ok(!response.raw.includes('sk-gateway-env-secret-123'));
  const audit = auditRowsFor('providers.health_check').at(-1);
  assert.ok(!audit.detail_json.includes('sk-gateway-env-secret-123'));

  const noKey = await call('POST', '/admin/v1/providers/openai/health-check', {
    body: {},
    options: { env: ENV, fetchImpl },
  });
  assert.equal(noKey.status, 200);
  assert.equal(noKey.json.reachable, false);
  assert.equal(noKey.json.error_code, 'KEY_NOT_CONFIGURED');
  assert.equal(noKey.json.env_key_configured, false);

  const unknown = await call('POST', '/admin/v1/providers/unknown/health-check', { body: {} });
  assert.equal(unknown.status, 404);
});

// ── 驾驶舱 / 用量 / Trace ───────────────────────────────────────────────────

test('驾驶舱：日志趋势 + Provider 成功率/延迟 + usage token/成本 + build hash', async () => {
  const userId = 'u_dashboard_probe';
  insertUsage({ userId, total: 120, prompt: 100, completion: 20, cacheRead: 40, reasoning: 5 });

  const now = new Date();
  const logPath = writeLog('dashboard.log', [
    {
      ts: new Date(now.getTime() - 60_000).toISOString(),
      requestId: 'dash-r1',
      phase: 'request_received',
      elapsedMs: 0,
      turnId: 't-dash',
    },
    {
      ts: new Date(now.getTime() - 60_000).toISOString(),
      requestId: 'dash-r1',
      phase: 'gate_passed',
      elapsedMs: 1,
      userId,
    },
    {
      ts: new Date(now.getTime() - 59_000).toISOString(),
      requestId: 'dash-r1',
      phase: 'upstream_request_started',
      elapsedMs: 5,
      provider: 'deepseek',
      model: 'deepseek-flash',
    },
    {
      ts: new Date(now.getTime() - 58_000).toISOString(),
      requestId: 'dash-r1',
      phase: 'invoke_completed',
      elapsedMs: 250,
      status: 'ok',
      usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
    },
    {
      ts: new Date(now.getTime() - 30_000).toISOString(),
      requestId: 'dash-r2',
      phase: 'request_received',
      elapsedMs: 0,
    },
    {
      ts: new Date(now.getTime() - 30_000).toISOString(),
      requestId: 'dash-r2',
      phase: 'gate_passed',
      elapsedMs: 1,
      userId: 'u_dashboard_other',
    },
    {
      ts: new Date(now.getTime() - 29_000).toISOString(),
      requestId: 'dash-r2',
      phase: 'upstream_request_started',
      elapsedMs: 4,
      provider: 'openai',
      model: 'gpt-4o-mini',
    },
    {
      ts: new Date(now.getTime() - 28_000).toISOString(),
      requestId: 'dash-r2',
      phase: 'invoke_completed',
      elapsedMs: 900,
      status: 'upstream_http_error',
      upstreamStatus: 500,
    },
  ]);

  const response = await call('GET', '/admin/v1/dashboard/overview', {
    options: { logPaths: [logPath] },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.gateway.build_hash, 'test-build');
  assert.equal(response.json.calls.last_24h, 2);
  assert.equal(response.json.calls.errors_24h, 1);
  assert.equal(response.json.calls.trend_24h.length, 24);
  assert.equal(response.json.calls.trend_7d.length, 7);
  assert.ok(response.json.users.total >= 1);
  assert.ok(response.json.tokens.last_24h.total_tokens >= 120);
  assert.equal(typeof response.json.cost.estimated_24h_usd, 'number');

  const deepseek = response.json.providers.find((item) => item.provider === 'deepseek');
  assert.equal(deepseek.calls_24h, 1);
  assert.equal(deepseek.success_rate, 1);
  assert.equal(deepseek.avg_latency_ms, 250);
  const openai = response.json.providers.find((item) => item.provider === 'openai');
  assert.equal(openai.success_rate, 0);

  for (const forbidden of ['SECRET', 'envelope', 'sk-']) {
    assert.ok(!response.raw.includes(forbidden));
  }
});

test('用量分析：按日/Provider/Model 聚合 cache_read 与 reasoning token，成本为静态估算', async () => {
  const userId = 'u_analytics_probe';
  insertUsage({ userId, provider: 'deepseek', model: 'deepseek-flash', total: 30, prompt: 20, completion: 10, cacheRead: 8, reasoning: 4 });
  insertUsage({ userId, provider: 'openai', model: 'gpt-4o-mini', total: 50, prompt: 40, completion: 10, cacheRead: 2, reasoning: 0 });

  const response = await call('GET', `/admin/v1/usage/analytics?user_id=${userId}`);
  assert.equal(response.status, 200);
  assert.equal(response.json.totals.calls, 2);
  assert.equal(response.json.totals.total_tokens, 80);
  assert.equal(response.json.totals.cache_read_tokens, 10);
  assert.equal(response.json.totals.reasoning_tokens, 4);
  assert.ok(response.json.daily.length >= 1);
  assert.equal(response.json.by_model.length, 2);
  assert.ok(response.json.by_model.every((row) => typeof row.estimated_usd === 'number'));
  assert.ok(response.json.by_provider.some((row) => row.provider === 'deepseek'));
  assert.equal(response.json.cost.currency, 'USD');
  assert.equal(typeof response.json.cost.pricing_version, 'string');

  const badRange = await call('GET', '/admin/v1/usage/analytics?from=2026-01-02T00:00:00.000Z&to=2026-01-01T00:00:00.000Z');
  assert.equal(badRange.status, 400);
});

test('Trace：坏行容错、userId 过滤、单请求瀑布不含正文，未知 requestId 返回 404', async () => {
  const now = new Date().toISOString();
  const logPath = writeLog('trace-route.log', [
    { ts: now, requestId: 'trace-r1', phase: 'request_received', elapsedMs: 0, turnId: 'turn-trace' },
    { ts: now, requestId: 'trace-r1', phase: 'gate_passed', elapsedMs: 2, userId: 'u_trace_probe' },
    {
      ts: now,
      requestId: 'trace-r1',
      phase: 'invoke_completed',
      elapsedMs: 120,
      status: 'ok',
      usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
      content: 'SECRET_BODY',
      preview: 'SECRET_BODY',
    },
  ]);
  // 追加一条坏行：解析器必须容错而不是让接口 500。
  writeFileSync(logPath, `${JSON.stringify({ requestId: 'trace-bad', phase: 'x' })}\n{broken\n`, { flag: 'a' });

  const list = await call('GET', '/admin/v1/traces?user_id=u_trace_probe', {
    options: { logPaths: [logPath] },
  });
  assert.equal(list.status, 200);
  assert.equal(list.json.total, 1);
  assert.equal(list.json.items[0].request_id, 'trace-r1');
  assert.equal(list.json.log.malformed_lines, 1);
  assert.ok(!list.raw.includes('SECRET_BODY'));

  const detail = await call('GET', '/admin/v1/traces/trace-r1', {
    options: { logPaths: [logPath] },
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.trace.status, 'ok');
  assert.equal(detail.json.phases.length, 3);
  assert.equal(detail.json.phases[2].delta_ms, 118);
  assert.ok(!detail.raw.includes('SECRET_BODY'));

  const missing = await call('GET', '/admin/v1/traces/does-not-exist', {
    options: { logPaths: [logPath] },
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error, 'GW_ADMIN_TRACE_NOT_FOUND');
});

// ── Telemetry / 反馈 ────────────────────────────────────────────────────────

test('Telemetry：公开上报剔除敏感 meta，会话令牌归属 user_id，非法令牌 401', async () => {
  const anonymous = await call('POST', '/telemetry/events', {
    token: null,
    body: {
      events: [
        {
          event_type: 'app.start',
          app_version: '1.0.0',
          platform: 'macos',
          duration_ms: 42,
          error_code: 'E_START',
          meta: { api_key: 'SECRET', prompt: 'SECRET', message_count: 3, ok: true },
        },
      ],
    },
  });
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.json.accepted, 1);
  assert.equal(anonymous.json.dropped_fields, 2);
  assert.equal(anonymous.json.user_id, null);
  assert.ok(!anonymous.raw.includes('SECRET'));

  const stored = db.prepare('SELECT meta_json FROM telemetry_events ORDER BY id DESC LIMIT 1').get();
  assert.ok(!stored.meta_json.includes('SECRET'));
  assert.ok(stored.meta_json.includes('message_count'));

  const session = userAuth.login('telemetry@example.com');
  const withSession = await call('POST', '/telemetry/events', {
    token: session.token,
    body: { events: [{ event_type: 'app.heartbeat', duration_ms: 10 }] },
  });
  assert.equal(withSession.status, 200);
  assert.equal(withSession.json.user_id, session.userId);

  const invalid = await call('POST', '/telemetry/events', {
    token: 'not-a-session-token',
    body: { event_type: 'app.start' },
  });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.json.error, 'GW_TELEMETRY_UNAUTHORIZED');

  const malformedAuth = await invokeAdmin(
    handleAdminRoute,
    { env: ENV, gatewayBuild: 'test-build' },
    { method: 'POST', url: '/telemetry/events', headers: { authorization: 'Basic abc' }, body: { event_type: 'app.start' } },
  );
  assert.equal(malformedAuth.status, 401, '非 Bearer 的 Authorization 不得静默降级为匿名');

  const protoProbe = await call('POST', '/telemetry/events', {
    token: null,
    body: '{"events":[{"event_type":"app.proto","meta":{"__proto__":"x","safe":1}}]}',
  });
  assert.equal(protoProbe.status, 200);
  assert.equal(protoProbe.json.dropped_fields, 1);
  assert.ok(!Object.prototype.hasOwnProperty.call(Object.prototype, 'safe'));

  const rejected = await call('POST', '/telemetry/events', {
    token: null,
    body: { events: [{ meta: { a: 1 } }] },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.json.error, 'GW_TELEMETRY_INVALID_EVENT');

  const summary = await call('GET', '/admin/v1/telemetry/summary');
  assert.equal(summary.status, 200);
  assert.ok(summary.json.totals.events >= 2);
  assert.ok(summary.json.by_event_type.some((row) => row.event_type === 'app.start'));
});

test('反馈工单：创建/更新/筛选全链路写审计', async () => {
  const created = await call('POST', '/admin/v1/feedback', {
    body: { category: 'bug', title: '导出失败', user_id: 'u_feedback_probe', note: '复现步骤' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.ticket.status, 'open');
  const id = created.json.ticket.id;
  assert.equal(auditRowsFor('feedback.create').at(-1).target_id, id);

  const updated = await call('PATCH', `/admin/v1/feedback/${id}`, {
    body: { status: 'in_progress', assignee: 'operator-a' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.ticket.status, 'in_progress');
  assert.equal(updated.json.ticket.assignee, 'operator-a');
  assert.equal(auditRowsFor('feedback.update').at(-1).target_id, id);

  const list = await call('GET', '/admin/v1/feedback?status=in_progress');
  assert.equal(list.status, 200);
  assert.ok(list.json.items.some((ticket) => ticket.id === id));

  const badStatus = await call('PATCH', `/admin/v1/feedback/${id}`, { body: { status: 'nope' } });
  assert.equal(badStatus.status, 400);

  const missing = await call('PATCH', '/admin/v1/feedback/fb_missing', { body: { status: 'closed' } });
  assert.equal(missing.status, 404);
});

// ── 管理员 / 审计 ───────────────────────────────────────────────────────────

test('管理员：仅 super_admin 可写；列表不回显 token_hash；最后一名 super_admin 不可降级', async () => {
  const created = await call('POST', '/admin/v1/admins', {
    body: { name: 'Op One', role: 'operator', token: 'created-operator-token-0001' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.admin.role, 'operator');
  assert.ok(!created.raw.includes('created-operator-token-0001'));
  assert.ok(!created.raw.includes('token_hash'));
  const adminId = created.json.admin.id;

  const list = await call('GET', '/admin/v1/admins');
  assert.equal(list.status, 200);
  assert.equal(list.json.page, 1);
  assert.equal(list.json.page_size, 20);
  assert.equal(list.json.total_pages, Math.ceil(list.json.total / 20));
  assert.ok(!list.raw.includes('token_hash'));

  const rotated = await call('PATCH', `/admin/v1/admins/${adminId}`, {
    body: { token: 'rotated-operator-token-0002', name: 'Op One Renamed' },
  });
  assert.equal(rotated.status, 200);
  assert.equal(rotated.json.admin.name, 'Op One Renamed');
  assert.equal(auditRowsFor('admins.update').at(-1).target_id, adminId);

  const newTokenOk = await call('GET', '/admin/v1/me', { token: 'rotated-operator-token-0002' });
  assert.equal(newTokenOk.status, 200);
  const oldTokenRejected = await call('GET', '/admin/v1/me', { token: 'created-operator-token-0001' });
  assert.equal(oldTokenRejected.status, 401);

  // 仅 DB 管理员（无 Bootstrap）时，不能把唯一 super_admin 降级/停用。
  const dbSuperToken = 'db-super-admin-token-0003';
  repo.createAdminUser({
    id: 'adm_db_super',
    name: 'DB Super',
    role: 'super_admin',
    tokenHash: auth.hashAdminToken(dbSuperToken),
  });
  const demote = await invokeAdmin(
    handleAdminRoute,
    { env: {}, gatewayBuild: 'test-build' },
    {
      method: 'PATCH',
      url: '/admin/v1/admins/adm_db_super',
      headers: bearer(dbSuperToken),
      body: { role: 'operator' },
    },
  );
  assert.equal(demote.status, 409);
  assert.equal(demote.json.error, 'GW_ADMIN_LAST_SUPER_ADMIN');

  const rename = await invokeAdmin(
    handleAdminRoute,
    { env: {}, gatewayBuild: 'test-build' },
    {
      method: 'PATCH',
      url: '/admin/v1/admins/adm_db_super',
      headers: bearer(dbSuperToken),
      body: { name: 'DB Super Renamed' },
    },
  );
  assert.equal(rename.status, 200);
});

test('审计写入失败 → 500 GW_ADMIN_AUDIT_FAILED（不静默返回成功、不回显内部异常）', async () => {
  db.exec("CREATE TRIGGER audit_block BEFORE INSERT ON admin_audit_log BEGIN SELECT RAISE(ABORT, 'audit blocked'); END;");
  try {
    const response = await call('POST', '/admin/v1/plans', { body: { id: 'audit-blocked', name: 'Blocked' } });
    assert.equal(response.status, 500);
    assert.equal(response.json.error, 'GW_ADMIN_AUDIT_FAILED');
    assert.ok(!response.raw.includes('audit blocked'));
  } finally {
    db.exec('DROP TRIGGER IF EXISTS audit_block');
  }
});

test('审计必写：所有管理端写操作（成功或失败）都落 admin_audit_log', async () => {
  const userId = 'u_audit_probe';
  insertSession(userId, 'audit-session-token');
  createAdmin('adm_for_audit', 'operator', 'audit-operator-token-001');

  const before = countAudit();
  const steps = [
    ['POST', '/admin/v1/plans', { id: 'audit-plan', name: 'Audit', daily_requests: 1 }],
    ['PUT', '/admin/v1/plans/audit-plan', { name: 'Audit 2' }],
    ['PUT', `/admin/v1/users/${userId}/override`, { status: 'active', note: 'audit' }],
    ['POST', `/admin/v1/users/${userId}/revoke-sessions`, { reason: 'audit' }],
    ['PUT', '/admin/v1/models/deepseek-flash/policy', { note: 'audit' }],
    ['POST', '/admin/v1/providers/deepseek/health-check', {}],
    ['POST', '/admin/v1/alerts/rules', { name: 'audit-rule', metric: 'error_rate', threshold: 0.1, window_minutes: 30 }],
    ['POST', '/admin/v1/feedback', { category: 'other', title: 'audit' }],
    ['POST', '/admin/v1/admins', { name: 'Audit Admin', role: 'operator', token: 'audit-created-token-0009' }],
  ];
  for (const [method, url, body] of steps) {
    const response = await call(method, url, { body });
    assert.ok(response.status < 500, `${method} ${url} -> ${response.status}`);
  }

  // 失败写操作也应留痕（非法套餐 ID 触发 400）。
  const failed = await call('POST', '/admin/v1/plans', { body: { id: 'BAD ID', name: 'x' } });
  assert.equal(failed.status, 400);

  const after = countAudit();
  assert.equal(after - before, steps.length + 1, '每个写请求必须恰好写一条审计');

  const rows = db.prepare('SELECT action, actor_id, actor_role, detail_json FROM admin_audit_log ORDER BY id DESC LIMIT ?')
    .all(steps.length + 1);
  assert.ok(rows.every((row) => row.actor_id === 'env:GW_ADMIN_TOKEN'));
  assert.ok(rows.every((row) => row.actor_role === 'super_admin'));
  assert.ok(rows.some((row) => JSON.parse(row.detail_json).status === 400));

  const alerts = await call('GET', '/admin/v1/alerts/triggered');
  assert.equal(alerts.status, 200);
  assert.equal(typeof alerts.json.triggered_count, 'number');

  const filtered = await call('GET', '/admin/v1/audit-logs?action=plans.create');
  assert.equal(filtered.status, 200);
  assert.ok(filtered.json.items.length >= 1);
  assert.ok(filtered.json.items.every((row) => row.action === 'plans.create'));

  const byTarget = await call('GET', `/admin/v1/audit-logs?target_type=user&target_id=${userId}`);
  assert.equal(byTarget.status, 200);
  assert.ok(byTarget.json.items.length >= 2);
});

// ── 路由边界 ────────────────────────────────────────────────────────────────

test('路由边界：非管理端路径放行、未知管理端路径 404、错误方法 405、/admin/v1 404', async () => {
  const passthrough = await call('GET', '/health');
  assert.equal(passthrough.handled, false);
  assert.equal(passthrough.status, null);

  const unknown = await call('GET', '/admin/v1/nope');
  assert.equal(unknown.handled, true);
  assert.equal(unknown.status, 404);

  const wrongMethod = await call('DELETE', '/admin/v1/plans');
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.json.error, 'GW_ADMIN_METHOD_NOT_ALLOWED');

  const root = await call('GET', '/admin/v1');
  assert.equal(root.status, 404);

  const invalidPagination = await call('GET', '/admin/v1/users?page=0');
  assert.equal(invalidPagination.status, 400);
});
