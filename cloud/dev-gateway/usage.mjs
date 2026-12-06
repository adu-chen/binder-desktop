// 用量计量（PI-GW-DEV-04/06，REQ-GW-003）：每次调用记**脱敏元数据**——绝不含正文（prompt/输出/工具内容），
// 守 REQ-GW-006 内容不留存。入 SQLite usage 表（db.mjs）供 LIC 额度判定；替原 .data/usage.jsonl。

import { db } from './db.mjs';

const insUsage = db.prepare(
  `INSERT INTO usage(
     ts, user_id, provider, model,
     prompt_tokens, completion_tokens, total_tokens,
     cache_read_tokens, cache_write_tokens, reasoning_tokens
   ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const cntToday = db.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND substr(ts, 1, 10) = ?");
const cntMonth = db.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND substr(ts, 1, 7) = ?");

function intOrNull(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** 记一条用量：仅脱敏元数据与 token 计数（无正文，REQ-GW-006）。 */
export function recordUsage({ userId, provider, model, usage = null }) {
  insUsage.run(
    new Date().toISOString(),
    userId ?? 'unknown',
    provider ?? null,
    model ?? null,
    intOrNull(usage?.promptTokens),
    intOrNull(usage?.completionTokens),
    intOrNull(usage?.totalTokens),
    intOrNull(usage?.cacheReadTokens),
    intOrNull(usage?.cacheWriteTokens),
    intOrNull(usage?.reasoningTokens),
  );
}

/** 当日某用户调用计数（供 LIC 额度判定，PI-GW-DEV-05）。 */
export function countToday(userId) {
  const today = new Date().toISOString().slice(0, 10);
  return cntToday.get(userId, today).n;
}

/** 本月某用户调用计数（订阅状态只读快照）。 */
export function countThisMonth(userId) {
  const month = new Date().toISOString().slice(0, 7);
  return cntMonth.get(userId, month).n;
}
