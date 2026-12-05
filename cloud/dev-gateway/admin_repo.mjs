// ADMIN-REPO 模块（W-07 管理端第一阶段）：管理端只读聚合与写操作的 SQLite 数据访问层。
//
// 边界：
//   · 只依赖 db.mjs（node:sqlite），零外部依赖；不 import providers / model_catalog，避免数据面耦合。
//   · 绝不读取/返回 byok_keys.envelope、会话令牌明文或任何明文密钥。
//   · 所有写操作由 admin_routes 统一鉴权与审计；本模块只负责事务与字段映射。

import { createHash } from 'node:crypto';
import { db } from './db.mjs';

const DAY_MS = 24 * 3600 * 1000;

const ADMIN_COLUMNS = 'id, name, role, status, created_at, updated_at';

// ── 通用小工具 ────────────────────────────────────────────────────────────────

function toDbBool(value) {
  return value ? 1 : 0;
}

function isoOrNull(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function likeContains(value) {
  return `%${String(value).replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

function dayStartIso(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function rate(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

// ── admins（管理员账号；token_hash 永不返回） ──────────────────────────────────

export function listAdminUsers({ page = 1, pageSize = 20 } = {}) {
  const total = db.prepare('SELECT COUNT(*) AS n FROM admin_users').get().n;
  const items = db
    .prepare(`SELECT ${ADMIN_COLUMNS} FROM admin_users ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?`)
    .all(pageSize, (page - 1) * pageSize)
    .map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.status,
      created_at: isoOrNull(row.created_at),
      updated_at: isoOrNull(row.updated_at),
    }));
  return { items, total };
}

export function getAdminUser(id) {
  const row = db.prepare(`SELECT ${ADMIN_COLUMNS} FROM admin_users WHERE id = ?`).get(id);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    status: row.status,
    created_at: isoOrNull(row.created_at),
    updated_at: isoOrNull(row.updated_at),
  };
}

export function findAdminByTokenHash(tokenHash) {
  return db.prepare('SELECT id FROM admin_users WHERE token_hash = ?').get(tokenHash) ?? null;
}

export function createAdminUser({ id, name, role, tokenHash, status = 'active', now = Date.now() }) {
  db.prepare(
    `INSERT INTO admin_users(id, name, role, token_hash, status, created_at, updated_at)
     VALUES(?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, role, tokenHash, status, now, now);
  return getAdminUser(id);
}

export function updateAdminUser(id, patch, now = Date.now()) {
  const sets = [];
  const params = [];
  if (patch.name !== undefined) {
    sets.push('name = ?');
    params.push(patch.name);
  }
  if (patch.role !== undefined) {
    sets.push('role = ?');
    params.push(patch.role);
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.tokenHash !== undefined) {
    sets.push('token_hash = ?');
    params.push(patch.tokenHash);
  }
  if (!sets.length) return getAdminUser(id);
  sets.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE admin_users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getAdminUser(id);
}

export function countActiveSuperAdmins() {
  return db
    .prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'super_admin' AND status = 'active'")
    .get().n;
}

// ── audit（管理端写操作强制留痕） ─────────────────────────────────────────────

export function insertAuditLog({
  ts = new Date().toISOString(),
  actorId,
  actorRole,
  action,
  targetType = null,
  targetId = null,
  detail = null,
}) {
  const detailJson = detail === null || detail === undefined ? null : JSON.stringify(detail);
  const result = db
    .prepare(
      `INSERT INTO admin_audit_log(ts, actor_id, actor_role, action, target_type, target_id, detail_json)
       VALUES(?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(ts, actorId, actorRole, action, targetType, targetId, detailJson);
  return Number(result.lastInsertRowid);
}

export function listAuditLogs({
  page = 1,
  pageSize = 50,
  actorId = '',
  action = '',
  targetType = '',
  targetId = '',
  from = null,
  to = null,
} = {}) {
  const where = [];
  const params = [];
  if (actorId) {
    where.push('actor_id = ?');
    params.push(actorId);
  }
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  if (targetType) {
    where.push('target_type = ?');
    params.push(targetType);
  }
  if (targetId) {
    where.push('target_id = ?');
    params.push(targetId);
  }
  if (from) {
    where.push('ts >= ?');
    params.push(from);
  }
  if (to) {
    where.push('ts <= ?');
    params.push(to);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM admin_audit_log ${whereSql}`).get(...params).n;
  const rows = db
    .prepare(
      `SELECT id, ts, actor_id, actor_role, action, target_type, target_id, detail_json
       FROM admin_audit_log ${whereSql} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const items = rows.map((row) => {
    let detail = null;
    if (row.detail_json != null) {
      try {
        detail = JSON.parse(row.detail_json);
      } catch {
        detail = { unparsable: true }; // 坏行不炸接口，但显式标注
      }
    }
    return {
      id: row.id,
      ts: row.ts,
      actor_id: row.actor_id,
      actor_role: row.actor_role,
      action: row.action,
      target_type: row.target_type,
      target_id: row.target_id,
      detail,
    };
  });
  return { items, total };
}

// ── user_overrides（与 lic.mjs 联动） ────────────────────────────────────────

export function getUserOverride(userId) {
  if (typeof userId !== 'string' || !userId) return null;
  return db.prepare('SELECT * FROM user_overrides WHERE user_id = ?').get(userId) ?? null;
}

/** 生效中的 override：未过期才返回；过期后等于无 override（回落默认策略）。 */
export function getEffectiveUserOverride(userId, now = Date.now()) {
  const row = getUserOverride(userId);
  if (!row) return null;
  if (row.expires_at && Date.parse(row.expires_at) <= now) return null;
  return row;
}

export function upsertUserOverride({
  userId,
  status = 'active',
  planTier = null,
  dailyQuotaOverride = null,
  imageDailyQuotaOverride = null,
  webDailyQuotaOverride = null,
  expiresAt = null,
  note = null,
  now = Date.now(),
}) {
  db.prepare(
    `INSERT INTO user_overrides(
       user_id, status, plan_tier, daily_quota_override, image_daily_quota_override,
       web_daily_quota_override, expires_at, note, updated_at
     ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       status = excluded.status,
       plan_tier = excluded.plan_tier,
       daily_quota_override = excluded.daily_quota_override,
       image_daily_quota_override = excluded.image_daily_quota_override,
       web_daily_quota_override = excluded.web_daily_quota_override,
       expires_at = excluded.expires_at,
       note = excluded.note,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    status,
    planTier,
    dailyQuotaOverride,
    imageDailyQuotaOverride,
    webDailyQuotaOverride,
    expiresAt,
    note,
    now,
  );
  return getUserOverride(userId);
}

function mapOverride(row) {
  if (!row) return null;
  return {
    user_id: row.user_id,
    status: row.status,
    plan_tier: row.plan_tier,
    daily_quota_override: row.daily_quota_override,
    image_daily_quota_override: row.image_daily_quota_override,
    web_daily_quota_override: row.web_daily_quota_override,
    expires_at: row.expires_at,
    note: row.note,
    updated_at: isoOrNull(row.updated_at),
  };
}

export { mapOverride };

// ── plans ────────────────────────────────────────────────────────────────────

function mapPlan(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    daily_requests: row.daily_requests,
    monthly_tokens: row.monthly_tokens,
    image_daily_quota: row.image_daily_quota,
    web_daily_quota: row.web_daily_quota,
    price_cents: row.price_cents,
    enabled: row.enabled === 1,
    updated_at: isoOrNull(row.updated_at),
  };
}

export function listPlans() {
  return db.prepare('SELECT * FROM plans ORDER BY price_cents ASC, id ASC').all().map(mapPlan);
}

export function getPlan(id) {
  return mapPlan(db.prepare('SELECT * FROM plans WHERE id = ?').get(id));
}

export function createPlan({
  id,
  name,
  dailyRequests,
  monthlyTokens,
  imageDailyQuota,
  webDailyQuota,
  priceCents,
  enabled = true,
  now = Date.now(),
}) {
  db.prepare(
    `INSERT INTO plans(id, name, daily_requests, monthly_tokens, image_daily_quota, web_daily_quota, price_cents, enabled, updated_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    dailyRequests,
    monthlyTokens,
    imageDailyQuota,
    webDailyQuota,
    priceCents,
    toDbBool(enabled),
    now,
  );
  return getPlan(id);
}

export function updatePlan(id, patch, now = Date.now()) {
  const sets = [];
  const params = [];
  const fieldMap = {
    name: 'name',
    dailyRequests: 'daily_requests',
    monthlyTokens: 'monthly_tokens',
    imageDailyQuota: 'image_daily_quota',
    webDailyQuota: 'web_daily_quota',
    priceCents: 'price_cents',
  };
  for (const [key, column] of Object.entries(fieldMap)) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      params.push(patch[key]);
    }
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(toDbBool(patch.enabled));
  }
  if (!sets.length) return getPlan(id);
  sets.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE plans SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getPlan(id);
}

// ── model_policies ───────────────────────────────────────────────────────────

function mapModelPolicy(row) {
  if (!row) return null;
  return {
    model_id: row.model_id,
    provider: row.provider,
    enabled: row.enabled === 1,
    is_default: row.is_default === 1,
    rpm_limit: row.rpm_limit,
    note: row.note,
    updated_at: isoOrNull(row.updated_at),
  };
}

export function listModelPolicies() {
  return db.prepare('SELECT * FROM model_policies ORDER BY provider ASC, model_id ASC').all().map(mapModelPolicy);
}

export function getModelPolicy(modelId) {
  return mapModelPolicy(db.prepare('SELECT * FROM model_policies WHERE model_id = ?').get(modelId));
}

export function upsertModelPolicy({
  modelId,
  provider,
  enabled = true,
  isDefault = false,
  rpmLimit = null,
  note = null,
  now = Date.now(),
}) {
  db.exec('BEGIN');
  try {
    if (isDefault) {
      db.prepare('UPDATE model_policies SET is_default = 0, updated_at = ? WHERE model_id <> ? AND is_default = 1').run(now, modelId);
    }
    db.prepare(
      `INSERT INTO model_policies(model_id, provider, enabled, is_default, rpm_limit, note, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(model_id) DO UPDATE SET
         provider = excluded.provider,
         enabled = excluded.enabled,
         is_default = excluded.is_default,
         rpm_limit = excluded.rpm_limit,
         note = excluded.note,
         updated_at = excluded.updated_at`,
    ).run(modelId, provider, toDbBool(enabled), toDbBool(isDefault), rpmLimit, note, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return getModelPolicy(modelId);
}

// ── users（会话/用量/BYOK 派生画像） ─────────────────────────────────────────

const USERS_CTE = `
  WITH ids AS (
    SELECT user_id AS uid FROM usage WHERE user_id IS NOT NULL AND user_id <> ''
    UNION SELECT user_id FROM sessions WHERE user_id IS NOT NULL AND user_id <> ''
    UNION SELECT user_id FROM byok_keys WHERE user_id IS NOT NULL AND user_id <> ''
    UNION SELECT user_id FROM user_overrides WHERE user_id IS NOT NULL AND user_id <> ''
  ),
  filtered AS (
    SELECT ids.uid AS uid,
           CASE WHEN o.user_id IS NULL THEN 'active' ELSE o.status END AS eff_status,
           COALESCE(o.plan_tier, 'free') AS eff_plan
    FROM ids
    LEFT JOIN user_overrides o
      ON o.user_id = ids.uid AND (o.expires_at IS NULL OR o.expires_at > ?)
  )
`;

export function listUsers({
  page = 1,
  pageSize = 20,
  search = '',
  status = '',
  plan = '',
  fallbackDailyQuota = 5000,
  now = Date.now(),
} = {}) {
  const nowIso = new Date(now).toISOString();
  const filterSql = "(? = '' OR uid LIKE ? ESCAPE '\\') AND (? = '' OR eff_status = ?) AND (? = '' OR eff_plan = ?)";
  const filterParams = [search, search ? likeContains(search) : '', status, status, plan, plan];
  const total = db
    .prepare(`${USERS_CTE} SELECT COUNT(*) AS n FROM filtered WHERE ${filterSql}`)
    .get(nowIso, ...filterParams).n;
  const uids = db
    .prepare(`${USERS_CTE} SELECT uid FROM filtered WHERE ${filterSql} ORDER BY uid ASC LIMIT ? OFFSET ?`)
    .all(nowIso, ...filterParams, pageSize, (page - 1) * pageSize)
    .map((row) => row.uid);
  if (!uids.length) return { items: [], total, page, page_size: pageSize, total_pages: Math.ceil(total / pageSize) };

  const ph = placeholders(uids.length);
  const today = dayStartIso(now);
  const since24h = new Date(now - DAY_MS).toISOString();
  const since7d = new Date(now - 7 * DAY_MS).toISOString();

  const todayRows = db
    .prepare(
      `SELECT user_id, COUNT(*) AS calls, COALESCE(SUM(total_tokens), 0) AS tokens
       FROM usage WHERE user_id IN (${ph}) AND substr(ts, 1, 10) = ? GROUP BY user_id`,
    )
    .all(...uids, today);
  const rows24h = db
    .prepare(`SELECT user_id, COUNT(*) AS calls FROM usage WHERE user_id IN (${ph}) AND ts >= ? GROUP BY user_id`)
    .all(...uids, since24h);
  const rows7d = db
    .prepare(
      `SELECT user_id, COUNT(*) AS calls, COALESCE(SUM(total_tokens), 0) AS tokens, MAX(ts) AS last_used_at
       FROM usage WHERE user_id IN (${ph}) AND ts >= ? GROUP BY user_id`,
    )
    .all(...uids, since7d);
  const sessionRows = db
    .prepare(`SELECT user_id, COUNT(*) AS n FROM sessions WHERE user_id IN (${ph}) AND exp > ? GROUP BY user_id`)
    .all(...uids, now);
  const byokRows = db
    .prepare(`SELECT user_id, COUNT(*) AS n FROM byok_keys WHERE user_id IN (${ph}) GROUP BY user_id`)
    .all(...uids);
  const overrideRows = db.prepare(`SELECT * FROM user_overrides WHERE user_id IN (${ph})`).all(...uids);

  const todayMap = new Map(todayRows.map((row) => [row.user_id, row]));
  const map24h = new Map(rows24h.map((row) => [row.user_id, row]));
  const map7d = new Map(rows7d.map((row) => [row.user_id, row]));
  const sessionMap = new Map(sessionRows.map((row) => [row.user_id, row.n]));
  const byokMap = new Map(byokRows.map((row) => [row.user_id, row.n]));
  const overrideMap = new Map(overrideRows.map((row) => [row.user_id, row]));

  const items = uids.map((uid) => {
    const rawOverride = overrideMap.get(uid) ?? null;
    const effective = rawOverride && (!rawOverride.expires_at || Date.parse(rawOverride.expires_at) > now)
      ? rawOverride
      : null;
    const limit = Number.isSafeInteger(effective?.daily_quota_override)
      ? effective.daily_quota_override
      : fallbackDailyQuota;
    const used = todayMap.get(uid)?.calls ?? 0;
    return {
      user_id: uid,
      status: effective?.status ?? 'active',
      plan_tier: effective?.plan_tier ?? 'free',
      daily_quota_limit: limit,
      daily_quota_used: used,
      daily_quota_remaining: Math.max(0, limit - used),
      calls_today: used,
      tokens_today: todayMap.get(uid)?.tokens ?? 0,
      calls_24h: map24h.get(uid)?.calls ?? 0,
      calls_7d: map7d.get(uid)?.calls ?? 0,
      tokens_7d: map7d.get(uid)?.tokens ?? 0,
      last_used_at: map7d.get(uid)?.last_used_at ?? null,
      active_sessions: sessionMap.get(uid) ?? 0,
      byok_provider_count: byokMap.get(uid) ?? 0,
      override_active: Boolean(effective),
      override_expires_at: effective?.expires_at ?? null,
    };
  });
  return { items, total, page, page_size: pageSize, total_pages: Math.ceil(total / pageSize) };
}

export function userExists(userId) {
  if (typeof userId !== 'string' || !userId) return false;
  const row = db
    .prepare(
      `SELECT (
         EXISTS(SELECT 1 FROM usage WHERE user_id = ?)
         OR EXISTS(SELECT 1 FROM sessions WHERE user_id = ?)
         OR EXISTS(SELECT 1 FROM byok_keys WHERE user_id = ?)
         OR EXISTS(SELECT 1 FROM user_overrides WHERE user_id = ?)
       ) AS found`,
    )
    .get(userId, userId, userId, userId);
  return row?.found === 1;
}

export function getUserUsageSummary(userId, { now = Date.now() } = {}) {
  const today = dayStartIso(now);
  const since7d = new Date(now - 7 * DAY_MS).toISOString();
  const since30d = new Date(now - 30 * DAY_MS).toISOString();
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS total_calls,
         MIN(ts) AS first_seen_at,
         MAX(ts) AS last_seen_at,
         COALESCE(SUM(CASE WHEN substr(ts, 1, 10) = ? THEN 1 ELSE 0 END), 0) AS calls_today,
         COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS calls_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN total_tokens ELSE 0 END), 0) AS tokens_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN prompt_tokens ELSE 0 END), 0) AS prompt_tokens_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN completion_tokens ELSE 0 END), 0) AS completion_tokens_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN cache_read_tokens ELSE 0 END), 0) AS cache_read_tokens_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN reasoning_tokens ELSE 0 END), 0) AS reasoning_tokens_7d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS calls_30d,
         COALESCE(SUM(CASE WHEN ts >= ? THEN total_tokens ELSE 0 END), 0) AS tokens_30d
       FROM usage WHERE user_id = ?`,
    )
    .get(
      today,
      since7d,
      since7d,
      since7d,
      since7d,
      since7d,
      since7d,
      since30d,
      since30d,
      userId,
    );
  return {
    total_calls: row?.total_calls ?? 0,
    calls_today: row?.calls_today ?? 0,
    calls_7d: row?.calls_7d ?? 0,
    calls_30d: row?.calls_30d ?? 0,
    tokens_7d: row?.tokens_7d ?? 0,
    tokens_30d: row?.tokens_30d ?? 0,
    prompt_tokens_7d: row?.prompt_tokens_7d ?? 0,
    completion_tokens_7d: row?.completion_tokens_7d ?? 0,
    cache_read_tokens_7d: row?.cache_read_tokens_7d ?? 0,
    reasoning_tokens_7d: row?.reasoning_tokens_7d ?? 0,
    first_seen_at: row?.first_seen_at ?? null,
    last_seen_at: row?.last_seen_at ?? null,
  };
}

export function getUserUsageByModel(userId, { now = Date.now(), days = 7 } = {}) {
  const since = new Date(now - days * DAY_MS).toISOString();
  return db
    .prepare(
      `SELECT provider, model, COUNT(*) AS calls,
              COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
              COALESCE(SUM(total_tokens), 0) AS total_tokens,
              COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
              COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
              MAX(ts) AS last_used_at
       FROM usage WHERE user_id = ? AND ts >= ?
       GROUP BY provider, model ORDER BY calls DESC, model ASC`,
    )
    .all(userId, since);
}

/** 有效会话只返回不可逆短标识，绝不返回会话令牌本身。 */
export function listUserSessions(userId, { now = Date.now() } = {}) {
  if (typeof userId !== 'string' || !userId) return [];
  return db
    .prepare('SELECT token, exp FROM sessions WHERE user_id = ? AND exp > ? ORDER BY exp ASC')
    .all(userId, now)
    .map((row) => ({
      session_id: `sess_${createHash('sha256').update(row.token).digest('hex').slice(0, 16)}`,
      expires_at: isoOrNull(row.exp),
    }));
}

/** BYOK 只暴露 provider 与更新时间；绝不返回 envelope/明文/preview。 */
export function listUserByokProviders(userId) {
  if (typeof userId !== 'string' || !userId) return [];
  return db
    .prepare('SELECT provider, updated_at FROM byok_keys WHERE user_id = ? ORDER BY provider ASC')
    .all(userId)
    .map((row) => ({ provider: row.provider, updated_at: isoOrNull(row.updated_at) }));
}

export function revokeUserSessions(userId) {
  const result = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(result.changes);
}

// ── dashboard / usage 聚合 ───────────────────────────────────────────────────

export function dashboardUserStats({ now = Date.now() } = {}) {
  const nowIso = new Date(now).toISOString();
  const since24h = new Date(now - DAY_MS).toISOString();
  const since7d = new Date(now - 7 * DAY_MS).toISOString();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM usage WHERE user_id IS NOT NULL AND user_id <> ''
         UNION SELECT user_id FROM sessions WHERE user_id IS NOT NULL AND user_id <> ''
         UNION SELECT user_id FROM byok_keys WHERE user_id IS NOT NULL AND user_id <> ''
         UNION SELECT user_id FROM user_overrides WHERE user_id IS NOT NULL AND user_id <> ''
       )`,
    )
    .get().n;
  const active24h = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM usage WHERE ts >= ?
         UNION SELECT user_id FROM sessions WHERE exp > ? AND user_id IS NOT NULL AND user_id <> ''
       )`,
    )
    .get(since24h, now).n;
  const active7d = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM usage WHERE ts >= ?
         UNION SELECT user_id FROM sessions WHERE exp > ? AND user_id IS NOT NULL AND user_id <> ''
       )`,
    )
    .get(since7d, now).n;
  const restricted = db
    .prepare(
      `SELECT COUNT(*) AS n FROM user_overrides
       WHERE status IN ('suspended', 'banned') AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .get(nowIso).n;
  const new24h = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT user_id FROM usage GROUP BY user_id HAVING MIN(ts) >= ?
       )`,
    )
    .get(since24h).n;
  return { total, active_24h: active24h, active_7d: active7d, restricted, new_24h: new24h };
}

export function dashboardSessionStats({ now = Date.now() } = {}) {
  const active = db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE exp > ?').get(now).n;
  const total = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  return { active, total };
}

const USAGE_SUM_COLUMNS = `
  COUNT(*) AS calls,
  COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
  COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
  COALESCE(SUM(total_tokens), 0) AS total_tokens,
  COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
  COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
  COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens
`;

export function sumUsageBetween({ from, to, userId = '' } = {}) {
  const where = ['ts >= ?', 'ts <= ?'];
  const params = [from, to];
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  return db
    .prepare(`SELECT ${USAGE_SUM_COLUMNS} FROM usage WHERE ${where.join(' AND ')}`)
    .get(...params);
}

export function usageDailyBetween({ from, to, userId = '' } = {}) {
  const where = ['ts >= ?', 'ts <= ?'];
  const params = [from, to];
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  return db
    .prepare(
      `SELECT substr(ts, 1, 10) AS date, ${USAGE_SUM_COLUMNS}
       FROM usage WHERE ${where.join(' AND ')} GROUP BY date ORDER BY date ASC`,
    )
    .all(...params);
}

export function usageByProviderBetween({ from, to, userId = '' } = {}) {
  const where = ['ts >= ?', 'ts <= ?'];
  const params = [from, to];
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  return db
    .prepare(
      `SELECT COALESCE(provider, 'unknown') AS provider, ${USAGE_SUM_COLUMNS}
       FROM usage WHERE ${where.join(' AND ')} GROUP BY provider ORDER BY calls DESC`,
    )
    .all(...params);
}

export function usageByModelBetween({ from, to, userId = '', provider = '' } = {}) {
  const where = ['ts >= ?', 'ts <= ?'];
  const params = [from, to];
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  if (provider) {
    where.push('provider = ?');
    params.push(provider);
  }
  return db
    .prepare(
      `SELECT COALESCE(model, 'unknown') AS model, COALESCE(provider, 'unknown') AS provider, ${USAGE_SUM_COLUMNS}
       FROM usage WHERE ${where.join(' AND ')} GROUP BY model, provider ORDER BY calls DESC`,
    )
    .all(...params);
}

// ── 成本估算（静态价目，明确标注为估算而非账单） ──────────────────────────────

export const PRICING_VERSION = 'dev-estimate-2026-12';
const MODEL_PRICES_USD_PER_MTOK = Object.freeze({
  'deepseek-flash': { input: 0.28, output: 0.42 },
  'deepseek-v4-pro': { input: 0.55, output: 2.19 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'claude-sonnet-4-6': { input: 3.0, output: 15.0 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
});
const DEFAULT_PRICE = { input: 0, output: 0 };

/** 按 model 行估算成本；未知模型按 0 计并回落 priced=false。 */
export function estimateCost(modelRows) {
  const byModel = [];
  let totalUsd = 0;
  for (const row of modelRows) {
    const price = MODEL_PRICES_USD_PER_MTOK[row.model] ?? null;
    const priced = price !== null;
    const applied = price ?? DEFAULT_PRICE;
    const usd =
      (Number(row.prompt_tokens ?? 0) / 1_000_000) * applied.input
      + (Number(row.completion_tokens ?? 0) / 1_000_000) * applied.output;
    const rounded = Math.round(usd * 1_000_000) / 1_000_000;
    totalUsd += rounded;
    byModel.push({
      model: row.model,
      provider: row.provider ?? null,
      prompt_tokens: Number(row.prompt_tokens ?? 0),
      completion_tokens: Number(row.completion_tokens ?? 0),
      estimated_usd: rounded,
      priced,
    });
  }
  return {
    currency: 'USD',
    estimated_usd: Math.round(totalUsd * 1_000_000) / 1_000_000,
    pricing_version: PRICING_VERSION,
    pricing_note: '静态估算价目（USD / 1M tokens），仅用于运营观察，非账单口径；未知模型按 0 计。',
    by_model: byModel,
  };
}

// ── alert_rules ──────────────────────────────────────────────────────────────

function mapAlertRule(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    metric: row.metric,
    threshold: row.threshold,
    window_minutes: row.window_minutes,
    enabled: row.enabled === 1,
    updated_at: isoOrNull(row.updated_at),
  };
}

export function listAlertRules() {
  return db.prepare('SELECT * FROM alert_rules ORDER BY updated_at DESC, id ASC').all().map(mapAlertRule);
}

export function getAlertRule(id) {
  return mapAlertRule(db.prepare('SELECT * FROM alert_rules WHERE id = ?').get(id));
}

export function createAlertRule({ id, name, metric, threshold, windowMinutes, enabled = true, now = Date.now() }) {
  db.prepare(
    `INSERT INTO alert_rules(id, name, metric, threshold, window_minutes, enabled, updated_at)
     VALUES(?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, metric, threshold, windowMinutes, toDbBool(enabled), now);
  return getAlertRule(id);
}

export function updateAlertRule(id, patch, now = Date.now()) {
  const sets = [];
  const params = [];
  const fieldMap = {
    name: 'name',
    metric: 'metric',
    threshold: 'threshold',
    windowMinutes: 'window_minutes',
  };
  for (const [key, column] of Object.entries(fieldMap)) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      params.push(patch[key]);
    }
  }
  if (patch.enabled !== undefined) {
    sets.push('enabled = ?');
    params.push(toDbBool(patch.enabled));
  }
  if (!sets.length) return getAlertRule(id);
  sets.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE alert_rules SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getAlertRule(id);
}

// ── telemetry_events ─────────────────────────────────────────────────────────

export function insertTelemetryEvents(rows) {
  if (!rows.length) return 0;
  const stmt = db.prepare(
    `INSERT INTO telemetry_events(id, ts, user_id, app_version, platform, event_type, duration_ms, error_code, meta_json)
     VALUES(NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  db.exec('BEGIN');
  try {
    for (const row of rows) {
      stmt.run(
        row.ts,
        row.userId ?? null,
        row.appVersion ?? null,
        row.platform ?? null,
        row.eventType,
        row.durationMs ?? null,
        row.errorCode ?? null,
        row.meta ? JSON.stringify(row.meta) : null,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return rows.length;
}

function telemetryWhere({ from, to, eventType = '', platform = '', appVersion = '', userId = '' } = {}) {
  const where = ['ts >= ?', 'ts <= ?'];
  const params = [from, to];
  if (eventType) {
    where.push('event_type = ?');
    params.push(eventType);
  }
  if (platform) {
    where.push('platform = ?');
    params.push(platform);
  }
  if (appVersion) {
    where.push('app_version = ?');
    params.push(appVersion);
  }
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  return { sql: where.join(' AND '), params };
}

export function summarizeTelemetry({ from, to, eventType = '', platform = '', appVersion = '', userId = '' } = {}) {
  const filter = telemetryWhere({ from, to, eventType, platform, appVersion, userId });
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS events,
              COALESCE(SUM(CASE WHEN error_code IS NOT NULL AND error_code <> '' THEN 1 ELSE 0 END), 0) AS error_events,
              CAST(AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms END) AS INTEGER) AS avg_duration_ms
       FROM telemetry_events WHERE ${filter.sql}`,
    )
    .get(...filter.params);
  const byEventType = db
    .prepare(
      `SELECT event_type, COUNT(*) AS events,
              COALESCE(SUM(CASE WHEN error_code IS NOT NULL AND error_code <> '' THEN 1 ELSE 0 END), 0) AS error_events
       FROM telemetry_events WHERE ${filter.sql} GROUP BY event_type ORDER BY events DESC`,
    )
    .all(...filter.params);
  const byPlatform = db
    .prepare(
      `SELECT COALESCE(platform, 'unknown') AS platform, COUNT(*) AS events
       FROM telemetry_events WHERE ${filter.sql} GROUP BY platform ORDER BY events DESC`,
    )
    .all(...filter.params);
  const byAppVersion = db
    .prepare(
      `SELECT COALESCE(app_version, 'unknown') AS app_version, COUNT(*) AS events
       FROM telemetry_events WHERE ${filter.sql} GROUP BY app_version ORDER BY events DESC`,
    )
    .all(...filter.params);
  const recentErrors = db
    .prepare(
      `SELECT ts, user_id, event_type, app_version, platform, duration_ms, error_code
       FROM telemetry_events WHERE ${filter.sql} AND error_code IS NOT NULL AND error_code <> ''
       ORDER BY ts DESC LIMIT 20`,
    )
    .all(...filter.params);
  return {
    totals: {
      events: totals?.events ?? 0,
      error_events: totals?.error_events ?? 0,
      error_rate: rate(totals?.error_events ?? 0, totals?.events ?? 0),
      avg_duration_ms: totals?.avg_duration_ms ?? null,
    },
    by_event_type: byEventType,
    by_platform: byPlatform,
    by_app_version: byAppVersion,
    recent_errors: recentErrors,
  };
}

// ── feedback_tickets ─────────────────────────────────────────────────────────

function mapFeedback(row) {
  if (!row) return null;
  return {
    id: row.id,
    ts: row.ts,
    user_id: row.user_id,
    category: row.category,
    title: row.title,
    status: row.status,
    assignee: row.assignee,
    note: row.note,
    updated_at: isoOrNull(row.updated_at),
  };
}

export function listFeedback({ page = 1, pageSize = 20, status = '', category = '', userId = '' } = {}) {
  const where = [];
  const params = [];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM feedback_tickets ${whereSql}`).get(...params).n;
  const items = db
    .prepare(
      `SELECT * FROM feedback_tickets ${whereSql} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, pageSize, (page - 1) * pageSize)
    .map(mapFeedback);
  return { items, total, page, page_size: pageSize, total_pages: Math.ceil(total / pageSize) };
}

export function getFeedback(id) {
  return mapFeedback(db.prepare('SELECT * FROM feedback_tickets WHERE id = ?').get(id));
}

export function createFeedback({ id, ts, userId = null, category, title, status = 'open', assignee = null, note = null, now = Date.now() }) {
  db.prepare(
    `INSERT INTO feedback_tickets(id, ts, user_id, category, title, status, assignee, note, updated_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, ts, userId, category, title, status, assignee, note, now);
  return getFeedback(id);
}

export function updateFeedback(id, patch, now = Date.now()) {
  const sets = [];
  const params = [];
  const fieldMap = {
    status: 'status',
    assignee: 'assignee',
    note: 'note',
    category: 'category',
    title: 'title',
  };
  for (const [key, column] of Object.entries(fieldMap)) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      params.push(patch[key]);
    }
  }
  if (!sets.length) return getFeedback(id);
  sets.push('updated_at = ?');
  params.push(now, id);
  db.prepare(`UPDATE feedback_tickets SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  return getFeedback(id);
}
