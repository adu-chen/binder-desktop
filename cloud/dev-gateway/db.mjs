// 持久化存储（PI-GW-DEV-06，云端真实化⑤）：SQLite（node:sqlite DatabaseSync）替原 .data/ JSON 文件。
// 零依赖——node:sqlite 为 Node 内置（实验特性，dev 可用）。一个连接全模块共享；建表幂等。
// 安全：库内**只存密文信封**（byok_keys.envelope），主密钥(KEK)在库外（kms.mjs，gw.master.key/env）。
// 正式版：迁独立云仓 + 托管 DB（Postgres 等）+ 迁移脚本。.data/ 已 gitignore（gw.db/-wal/-shm 不入仓）。

import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '.data');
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
