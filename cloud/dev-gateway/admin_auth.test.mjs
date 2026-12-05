// W-07 管理端鉴权测试：fail-closed、Bootstrap SuperAdmin、多管理员 RBAC、令牌哈希隔离。
// 测试使用独立临时数据目录（GW_DATA_DIR），不触碰真实 .data/gw.db。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { invokeAdmin } from './admin_testkit.mjs';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'gw-admin-auth-'));
process.env.GW_DATA_DIR = DATA_DIR;
delete process.env.GW_ADMIN_TOKEN;

const { db } = await import('./db.mjs');
const auth = await import('./admin_auth.mjs');
const repo = await import('./admin_repo.mjs');
const { handleAdminRoute } = await import('./admin_routes.mjs');

const BOOTSTRAP = 'bootstrap-token-0123456789abcdef';
const ENV_WITH_BOOTSTRAP = { GW_ADMIN_TOKEN: BOOTSTRAP };
const ENV_WITHOUT_BOOTSTRAP = {};

function bearer(token) {
  return { authorization: `Bearer ${token}` };
}

test.after(() => {
  rmSync(DATA_DIR, { recursive: true, force: true });
});

test.beforeEach(() => {
  db.prepare('DELETE FROM admin_users').run();
});

test('fail-closed：未配置 GW_ADMIN_TOKEN 且无启用管理员 → 503，绝不默认放行', async () => {
  assert.equal(auth.isAdminConfigured(ENV_WITHOUT_BOOTSTRAP), false);

  const decision = auth.authenticateAdmin({ headers: bearer('any-token') }, { env: ENV_WITHOUT_BOOTSTRAP });
  assert.equal(decision.ok, false);
  assert.equal(decision.status, 503);
  assert.equal(decision.error, 'GW_ADMIN_UNCONFIGURED');

  const response = await invokeAdmin(
    handleAdminRoute,
    { env: ENV_WITHOUT_BOOTSTRAP },
    { method: 'GET', url: '/admin/v1/me', headers: bearer('any-token') },
  );
  assert.equal(response.status, 503);
  assert.equal(response.json.error, 'GW_ADMIN_UNCONFIGURED');
  assert.equal(response.headers['cache-control'], 'no-store');
});

test('fail-closed：仅有 disabled 管理员时仍视为未配置 → 503', async () => {
  repo.createAdminUser({
    id: 'adm_disabled_only',
    name: 'Disabled',
    role: 'operator',
    tokenHash: auth.hashAdminToken('disabled-admin-token-0001'),
    status: 'disabled',
  });
  assert.equal(auth.isAdminConfigured(ENV_WITHOUT_BOOTSTRAP), false);

  const response = await invokeAdmin(
    handleAdminRoute,
    { env: ENV_WITHOUT_BOOTSTRAP },
    { method: 'GET', url: '/admin/v1/me', headers: bearer('disabled-admin-token-0001') },
  );
  assert.equal(response.status, 503);
});

test('Bootstrap SuperAdmin：GW_ADMIN_TOKEN 校验通过并具备全部能力', async () => {
  const decision = auth.authenticateAdmin({ headers: bearer(BOOTSTRAP) }, { env: ENV_WITH_BOOTSTRAP });
  assert.equal(decision.ok, true);
  assert.equal(decision.actor.id, 'env:GW_ADMIN_TOKEN');
  assert.equal(decision.actor.role, 'super_admin');
  assert.equal(decision.actor.source, 'bootstrap');
  assert.ok(decision.actor.capabilities.includes('admins:write'));
  assert.ok(decision.actor.capabilities.includes('audit:read'));

  const response = await invokeAdmin(
    handleAdminRoute,
    { env: ENV_WITH_BOOTSTRAP, gatewayBuild: 'test-build' },
    { method: 'GET', url: '/admin/v1/me', headers: bearer(BOOTSTRAP) },
  );
  assert.equal(response.status, 200);
  assert.equal(response.json.actor.role, 'super_admin');
  assert.equal(response.json.roles.length, 4);
  assert.equal(response.json.gateway_build, 'test-build');
});

test('令牌错误/缺失 → 401，且不区分「无效」与「禁用」以免形成令牌有效性旁路', async () => {
  const missing = auth.authenticateAdmin({ headers: {} }, { env: ENV_WITH_BOOTSTRAP });
  assert.equal(missing.status, 401);
  assert.equal(missing.reason, 'missing_token');

  const wrong = auth.authenticateAdmin({ headers: bearer('wrong-token') }, { env: ENV_WITH_BOOTSTRAP });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.reason, 'invalid_token');

  repo.createAdminUser({
    id: 'adm_disabled',
    name: 'Disabled',
    role: 'auditor',
    tokenHash: auth.hashAdminToken('disabled-token-0001'),
    status: 'disabled',
  });
  const disabled = auth.authenticateAdmin({ headers: bearer('disabled-token-0001') }, { env: ENV_WITH_BOOTSTRAP });
  assert.equal(disabled.status, 401);
  assert.equal(disabled.reason, 'invalid_token');
});

test('多管理员令牌：四种角色各自鉴权，库内只存 SHA-256 哈希', () => {
  const tokens = {
    operator: 'operator-token-0123456789',
    support: 'support-token-0123456789',
    auditor: 'auditor-token-0123456789',
  };
  for (const [role, token] of Object.entries(tokens)) {
    repo.createAdminUser({
      id: `adm_${role}`,
      name: role,
      role,
      tokenHash: auth.hashAdminToken(token),
    });
  }

  for (const [role, token] of Object.entries(tokens)) {
    const decision = auth.authenticateAdmin({ headers: bearer(token) }, { env: ENV_WITHOUT_BOOTSTRAP });
    assert.equal(decision.ok, true);
    assert.equal(decision.actor.role, role);
    assert.equal(decision.actor.source, 'admin_user');
  }

  const row = db.prepare('SELECT token_hash FROM admin_users WHERE id = ?').get('adm_operator');
  assert.notEqual(row.token_hash, tokens.operator);
  assert.equal(row.token_hash, auth.hashAdminToken(tokens.operator));
  assert.equal(row.token_hash.length, 64);

  const unknown = auth.authenticateAdmin({ headers: bearer('unknown-token-0123456789') }, { env: ENV_WITHOUT_BOOTSTRAP });
  assert.equal(unknown.status, 401);
});

test('未配置 Bootstrap 但存在启用管理员时，admin_users 令牌即可通过（仍非默认放行）', async () => {
  repo.createAdminUser({
    id: 'adm_operator',
    name: 'Operator',
    role: 'operator',
    tokenHash: auth.hashAdminToken('operator-token-abcdefgh'),
  });
  assert.equal(auth.isAdminConfigured(ENV_WITHOUT_BOOTSTRAP), true);

  const missing = await invokeAdmin(
    handleAdminRoute,
    { env: ENV_WITHOUT_BOOTSTRAP },
    { method: 'GET', url: '/admin/v1/me', headers: {} },
  );
  assert.equal(missing.status, 401);

  const ok = await invokeAdmin(
    handleAdminRoute,
    { env: ENV_WITHOUT_BOOTSTRAP },
    { method: 'GET', url: '/admin/v1/me', headers: bearer('operator-token-abcdefgh') },
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.json.actor.role, 'operator');
  assert.equal(ok.json.actor.source, 'admin_user');
});

test('RBAC 能力矩阵：operator 不能管管理员/套餐价格，support 不能改配额，auditor 全部只读', () => {
  const operator = auth.capabilitiesForRole('operator');
  assert.ok(operator.includes('users:write'));
  assert.ok(operator.includes('models:write'));
  assert.ok(operator.includes('alerts:write'));
  assert.ok(!operator.includes('admins:write'));
  assert.ok(!operator.includes('plans:write'));
  assert.ok(!operator.includes('admins:read'));

  const support = auth.capabilitiesForRole('support');
  assert.ok(support.includes('feedback:write'));
  assert.ok(!support.includes('users:write'));
  assert.ok(!support.includes('audit:read'));
  assert.ok(support.includes('traces:read'));

  const auditor = auth.capabilitiesForRole('auditor');
  assert.ok(auditor.length > 0);
  assert.ok(auditor.every((capability) => capability.endsWith(':read')));
  assert.ok(auditor.includes('admins:read'));
  assert.ok(auditor.includes('audit:read'));

  assert.deepEqual(auth.capabilitiesForRole('unknown_role'), []);
  assert.equal(auth.roleHasCapability('unknown_role', 'users:read'), false);
});

test('实现约束：令牌比较必须使用 crypto.timingSafeEqual（定长摘要，长度不同不抛错）', () => {
  const source = readFileSync(new URL('./admin_auth.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes('timingSafeEqual'));

  assert.equal(auth.constantTimeTokenEqual('same-token', 'same-token'), true);
  assert.equal(auth.constantTimeTokenEqual('same-token', 'same-tokeN'), false);
  assert.equal(auth.constantTimeTokenEqual('short', 'a-much-much-longer-token'), false);
});

test('管理员鉴权不接受 query/body 令牌：只认 Authorization: Bearer', () => {
  assert.equal(auth.extractAdminToken({ headers: {}, url: '/admin/v1/me?token=abc' }), null);
  assert.equal(auth.extractAdminToken({ headers: { authorization: 'Basic abc' } }), null);
  assert.equal(auth.extractAdminToken({ headers: { authorization: 'Bearer   ' } }), null);
  assert.equal(auth.extractAdminToken({ headers: { authorization: 'Bearer real-token' } }), 'real-token');
});
