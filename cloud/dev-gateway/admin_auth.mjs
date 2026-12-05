// ADMIN-AUTH 模块（W-07 管理端第一阶段）：独立管理员鉴权 + RBAC，与普通用户 sessions 表彻底隔离。
//
// 红线：
//   · Fail-closed：未配置 GW_ADMIN_TOKEN 且 admin_users 无启用账号 → /admin/v1/* 一律 503（绝不默认放行）。
//   · 令牌校验必须走 crypto.timingSafeEqual（先 SHA-256 归一化为定长摘要再比较，避免长度旁路）。
//   · Bootstrap SuperAdmin 只来自环境变量 GW_ADMIN_TOKEN；多管理员令牌只存 SHA-256 哈希（admin_users.token_hash）。
//   · 本模块绝不回显/记录明文令牌，也不读取普通用户会话表。

import { createHash, timingSafeEqual } from 'node:crypto';
import { db } from './db.mjs';

export const ROLES = Object.freeze(['super_admin', 'operator', 'support', 'auditor']);

/** 能力（capability）清单：路由声明所需能力，RBAC 在此矩阵裁决。 */
export const CAPABILITIES = Object.freeze([
  'dashboard:read',
  'users:read',
  'users:write',
  'plans:read',
  'plans:write',
  'models:read',
  'models:write',
  'providers:probe',
  'traces:read',
  'usage:read',
  'alerts:read',
  'alerts:write',
  'telemetry:read',
  'feedback:read',
  'feedback:write',
  'admins:read',
  'admins:write',
  'audit:read',
]);

// 最小权限：operator 可运营（用户/模型/告警/反馈），不能改套餐价格或管理员；
// support 只做用户支持（看画像/日志/用量、处理反馈），不能改配额或封禁；
// auditor 只读（含审计日志与管理员名册），任何写操作一律 403。
const ROLE_CAPABILITIES = Object.freeze({
  super_admin: CAPABILITIES,
  operator: Object.freeze([
    'dashboard:read',
    'users:read',
    'users:write',
    'plans:read',
    'models:read',
    'models:write',
    'providers:probe',
    'traces:read',
    'usage:read',
    'alerts:read',
    'alerts:write',
    'telemetry:read',
    'feedback:read',
    'feedback:write',
    'audit:read',
  ]),
  support: Object.freeze([
    'dashboard:read',
    'users:read',
    'traces:read',
    'usage:read',
    'telemetry:read',
    'feedback:read',
    'feedback:write',
  ]),
  auditor: Object.freeze([
    'dashboard:read',
    'users:read',
    'plans:read',
    'models:read',
    'traces:read',
    'usage:read',
    'alerts:read',
    'telemetry:read',
    'feedback:read',
    'admins:read',
    'audit:read',
  ]),
});

export const BOOTSTRAP_ACTOR_ID = 'env:GW_ADMIN_TOKEN';

const selectAdminRows = db.prepare(
  'SELECT id, name, role, status, token_hash FROM admin_users ORDER BY id',
);
const countActiveAdmins = db.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE status = 'active'");

/** 令牌 → SHA-256 hex（admin_users 只落这个哈希；库内无明文令牌）。 */
export function hashAdminToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

/**
 * 定长摘要 + timingSafeEqual 比较：长度不同不会抛错，也不会提前返回可观测的时序差异。
 * 主要用于 Bootstrap 令牌与「已哈希存储」令牌的比对。
 */
export function constantTimeTokenEqual(left, right) {
  const a = digest(left);
  const b = digest(right);
  // 两者均为 32B，timingSafeEqual 不会因长度抛错。
  return timingSafeEqual(a, b);
}

/** 明文令牌 vs 库内 sha256 hex；格式异常的哈希只做等价耗时比较后返回 false。 */
function tokenMatchesStoredHash(token, storedHash) {
  const actual = digest(token);
  let expected = null;
  try {
    expected = Buffer.from(String(storedHash), 'hex');
  } catch {
    expected = null;
  }
  if (!expected || expected.length !== actual.length) {
    timingSafeEqual(actual, actual);
    return false;
  }
  return timingSafeEqual(actual, expected);
}

function bootstrapToken(env) {
  const raw = env?.GW_ADMIN_TOKEN;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

/** 管理端是否已配置：Bootstrap 令牌存在，或 DB 内存在启用中的管理员。 */
export function isAdminConfigured(env = process.env) {
  if (bootstrapToken(env)) return true;
  return countActiveAdmins.get().n > 0;
}

/** 是否配置了 Bootstrap SuperAdmin 令牌（用于避免「最后一个 super_admin 被停用」的锁定判断）。 */
export function hasBootstrapToken(env = process.env) {
  return bootstrapToken(env) !== null;
}

/** 角色 → 能力数组（未知角色返回空数组，天然 fail-closed）。 */
export function capabilitiesForRole(role) {
  return ROLE_CAPABILITIES[role] ? [...ROLE_CAPABILITIES[role]] : [];
}

/** 角色是否具备某能力。 */
export function roleHasCapability(role, capability) {
  return Array.isArray(ROLE_CAPABILITIES[role]) && ROLE_CAPABILITIES[role].includes(capability);
}

/** 从 Authorization: Bearer <token> 提取令牌（管理端不接受 body/query 令牌）。 */
export function extractAdminToken(req) {
  const auth = req?.headers?.authorization;
  if (typeof auth !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function buildActor({ id, name, role, source }) {
  return { id, name, role, source, capabilities: capabilitiesForRole(role) };
}

/**
 * 管理员鉴权。
 * @returns {{ok:true, actor:object}
 *   | {ok:false, status:number, error:string, reason:string, message:string}}
 *
 * 503 表示管理端整体未配置（fail-closed）；401 覆盖缺失/错误/禁用令牌（不区分，避免令牌有效性旁路）。
 */
export function authenticateAdmin(req, options = {}) {
  const env = options.env ?? process.env;
  if (!isAdminConfigured(env)) {
    return {
      ok: false,
      status: 503,
      error: 'GW_ADMIN_UNCONFIGURED',
      reason: 'admin_not_configured',
      message: '管理端未配置：请设置 GW_ADMIN_TOKEN 或先创建启用的管理员账号',
    };
  }

  const token = extractAdminToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'GW_ADMIN_UNAUTHORIZED',
      reason: 'missing_token',
      message: '缺少 Bearer 管理员令牌',
    };
  }

  const envToken = bootstrapToken(env);
  if (envToken && constantTimeTokenEqual(token, envToken)) {
    return {
      ok: true,
      actor: buildActor({
        id: BOOTSTRAP_ACTOR_ID,
        name: 'Bootstrap SuperAdmin',
        role: 'super_admin',
        source: 'bootstrap',
      }),
    };
  }

  // 全量遍历（不命中即继续）以免通过返回时序判断某行令牌是否匹配。
  let matched = null;
  for (const row of selectAdminRows.all()) {
    if (row.status !== 'active') continue;
    if (tokenMatchesStoredHash(token, row.token_hash)) matched = row;
  }
  if (!matched) {
    return {
      ok: false,
      status: 401,
      error: 'GW_ADMIN_UNAUTHORIZED',
      reason: 'invalid_token',
      message: '管理员令牌无效',
    };
  }
  return {
    ok: true,
    actor: buildActor({
      id: matched.id,
      name: matched.name,
      role: matched.role,
      source: 'admin_user',
    }),
  };
}
