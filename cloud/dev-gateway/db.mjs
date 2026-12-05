// 持久化存储（PI-GW-DEV-06，云端真实化⑤）：SQLite（node:sqlite DatabaseSync）替原 .data/ JSON 文件。
// 零依赖——node:sqlite 为 Node 内置（实验特性，dev 可用）。一个连接全模块共享；建表幂等。
// 安全：库内**只存密文信封**（byok_keys.envelope），主密钥(KEK)在库外（kms.mjs，gw.master.key/env）。
// 正式版：迁独立云仓 + 托管 DB（Postgres 等）+ 迁移脚本。.data/ 已 gitignore（gw.db/-wal/-shm 不入仓）。

import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

// GW_DATA_DIR 仅用于测试/本地隔离（默认仍是模块旁 .data/），生产行为不变。
export const DATA_DIR = process.env.GW_DATA_DIR
  ? resolve(process.env.GW_DATA_DIR)
  : join(dirname(fileURLToPath(import.meta.url)), '.data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

// node:sqlite 是实验特性，构造时发 ExperimentalWarning——dev 脚手架仅静音这一条，其余告警照常。
const origEmitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...rest) => {
  const msg = typeof warning === 'string' ? warning : warning?.message;
  if (typeof msg === 'string' && msg.includes('SQLite is an experimental')) return;
  return origEmitWarning(warning, ...rest);
};

const { DatabaseSync } = await import('node:sqlite');
process.emitWarning = origEmitWarning; // 还原，不长期改变默认告警行为

export const db = new DatabaseSync(join(DATA_DIR, 'gw.db'));
db.exec('PRAGMA journal_mode = WAL;');
// 多进程（测试并行 / 本地服务）短写竞争时等待而非立刻 SQLITE_BUSY。
db.exec('PRAGMA busy_timeout = 5000;');
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token   TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    exp     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS byok_keys (
    user_id    TEXT NOT NULL,
    provider   TEXT NOT NULL,
    envelope   TEXT NOT NULL,   -- 信封密文（kms.mjs 加密）；绝不存明文
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, provider)
  );
  CREATE TABLE IF NOT EXISTS usage (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    ts                TEXT NOT NULL,
    user_id           TEXT NOT NULL,
    provider          TEXT,
    model             TEXT,     -- 脱敏元数据；绝不含正文（REQ-GW-006）
    prompt_tokens     INTEGER,
    completion_tokens INTEGER,
    total_tokens      INTEGER,
    cache_read_tokens INTEGER,
    cache_write_tokens INTEGER,
    reasoning_tokens  INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_usage_user_ts ON usage(user_id, ts);
`);

// 兼容旧 dev DB 迁移：若旧 byok_keys 缺 user_id 列，重建为多租户复合主键表（旧全局行不跨租户复用）。
const byokCols = db.prepare('PRAGMA table_info(byok_keys)').all().map((c) => c.name);
if (!byokCols.includes('user_id')) {
  db.exec(`
    DROP TABLE byok_keys;
    CREATE TABLE byok_keys (
      user_id    TEXT NOT NULL,
      provider   TEXT NOT NULL,
      envelope   TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, provider)
    );
  `);
}

// 兼容旧 dev DB 迁移：为旧 usage 表补齐 token 计量列。
const usageCols = new Set(db.prepare('PRAGMA table_info(usage)').all().map((c) => c.name));
for (const col of [
  'prompt_tokens',
  'completion_tokens',
  'total_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'reasoning_tokens',
]) {
  if (!usageCols.has(col)) {
    db.exec(`ALTER TABLE usage ADD COLUMN ${col} INTEGER;`);
  }
}

// ── W-07 Admin Portal（第一阶段）：管理端表结构与默认套餐，全部幂等。 ─────────────
// 安全边界：admin_users 只存令牌 SHA-256 哈希；审计只存操作元数据；任何表都不存正文/明文密钥。
// 时间列约定：*_at 为 INTEGER 毫秒时间戳（与 byok_keys.updated_at 一致）；ts 为 ISO 字符串（与 usage/gateway 日志一致）。
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_users (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    role       TEXT NOT NULL CHECK (role IN ('super_admin', 'operator', 'support', 'auditor')),
    token_hash TEXT NOT NULL,           -- sha256(token) hex；绝不存明文令牌
    status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_token_hash ON admin_users(token_hash);

  CREATE TABLE IF NOT EXISTS admin_audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    actor_role  TEXT NOT NULL,
    action      TEXT NOT NULL,
    target_type TEXT,
    target_id   TEXT,
    detail_json TEXT                    -- 仅操作元数据；绝不含令牌/密钥/请求正文
  );
  CREATE INDEX IF NOT EXISTS idx_admin_audit_ts ON admin_audit_log(ts);
  CREATE INDEX IF NOT EXISTS idx_admin_audit_actor ON admin_audit_log(actor_id);
  CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit_log(action);

  CREATE TABLE IF NOT EXISTS user_overrides (
    user_id                   TEXT PRIMARY KEY,
    status                    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned')),
    plan_tier                 TEXT,
    daily_quota_override      INTEGER,  -- NULL = 回落 GW_DAILY_QUOTA
    image_daily_quota_override INTEGER,
    web_daily_quota_override  INTEGER,
    expires_at                TEXT,     -- ISO；过期后整条 override 失效（回落默认）
    note                      TEXT,
    updated_at                INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plans (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    daily_requests  INTEGER NOT NULL DEFAULT 0,
    monthly_tokens  INTEGER NOT NULL DEFAULT 0,
    image_daily_quota INTEGER NOT NULL DEFAULT 0,
    web_daily_quota INTEGER NOT NULL DEFAULT 0,
    price_cents     INTEGER NOT NULL DEFAULT 0,
    enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at      INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_policies (
    model_id   TEXT PRIMARY KEY,
    provider   TEXT NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    rpm_limit  INTEGER,
    note       TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS alert_rules (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    metric         TEXT NOT NULL CHECK (metric IN ('error_rate', 'avg_latency_ms', 'request_count', 'token_usage')),
    threshold      REAL NOT NULL,
    window_minutes INTEGER NOT NULL,
    enabled        INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at     INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS telemetry_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    user_id     TEXT,
    app_version TEXT,
    platform    TEXT,
    event_type  TEXT NOT NULL,
    duration_ms INTEGER,
    error_code  TEXT,
    meta_json   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_telemetry_ts ON telemetry_events(ts);
  CREATE INDEX IF NOT EXISTS idx_telemetry_event_type ON telemetry_events(event_type);

  CREATE TABLE IF NOT EXISTS feedback_tickets (
    id         TEXT PRIMARY KEY,
    ts         TEXT NOT NULL,
    user_id    TEXT,
    category   TEXT NOT NULL,
    title      TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open'
               CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    assignee   TEXT,
    note       TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_feedback_ts ON feedback_tickets(ts);
  CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_tickets(status);

  CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(ts);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

// 默认三档套餐（仅首次插入；后续由管理端 PUT /admin/v1/plans/:planId 维护）。
// daily_requests 为目录元数据：实际门禁额度 = user_overrides.daily_quota_override ?? GW_DAILY_QUOTA。
const seedPlan = db.prepare(
  `INSERT OR IGNORE INTO plans(
     id, name, daily_requests, monthly_tokens, image_daily_quota, web_daily_quota, price_cents, enabled, updated_at
   ) VALUES(?, ?, ?, ?, ?, ?, ?, 1, ?)`,
);
const seededAt = Date.now();
for (const plan of [
  ['free', 'Free', 5000, 1_000_000, 5, 100, 0],
  ['pro', 'Pro', 20_000, 50_000_000, 100, 1_000, 1_900],
  ['team', 'Team', 100_000, 300_000_000, 500, 5_000, 9_900],
]) {
  seedPlan.run(...plan, seededAt);
}
