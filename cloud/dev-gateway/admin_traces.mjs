// ADMIN-TRACES 模块（W-07 管理端第一阶段）：流式/分块安全解析 gateway.log（JSONL）+ 会话瀑布还原。
//
// 安全（REQ-GW-006）：
//   · 日志只含请求身份/阶段/耗时/脱敏计量；本模块对每条阶段记录再做**字段白名单**，
//     即使日志里混入 content / messages / preview 等字段，也绝不通过管理端 API 回显。
//   · 坏行（半行、非 JSON、非对象、缺 requestId/phase）容错跳过并计数，不使整个接口失败。
//   · 支持 .data/gateway.log.1（旧）+ .data/gateway.log（新）按序合并；单行不跨块拆分由 StringDecoder 保证。

import { createReadStream, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { join } from 'node:path';

export const MAX_LOG_BYTES_PER_FILE = 32 * 1024 * 1024;

export function defaultLogPaths(dataDir) {
  // 旧 → 新：合并后按时间自然递增。
  return [join(dataDir, 'gateway.log.1'), join(dataDir, 'gateway.log')];
}

function emptyStats() {
  return {
    files: [],
    lines: 0,
    parsed: 0,
    malformed_lines: 0,
    ignored_lines: 0,
    partial_tail: 0,
    missing_files: 0,
    unreadable_files: 0,
    truncated: false,
  };
}

function acceptRecord(record) {
  return (
    record !== null
    && typeof record === 'object'
    && !Array.isArray(record)
    && typeof record.requestId === 'string'
    && record.requestId.length > 0
    && typeof record.phase === 'string'
    && record.phase.length > 0
  );
}

/**
 * 逐文件流式读取 JSONL；容忍坏行 / 半行 / 缺失文件 / 单文件超限。
 * @returns {{records: object[], stats: object}}
 */
export async function readLogRecords(paths, options = {}) {
  const maxBytesPerFile = Number.isFinite(options.maxBytesPerFile)
    ? options.maxBytesPerFile
    : MAX_LOG_BYTES_PER_FILE;
  const stats = emptyStats();
  const records = [];

  for (const path of paths) {
    const fileStats = { path, bytes: 0, lines: 0, malformed: 0, ignored: 0, partial_tail: 0, truncated: false };
    try {
      const info = statSync(path);
      if (!info.isFile()) {
        stats.missing_files++;
        continue;
      }
      fileStats.bytes = info.size;
    } catch {
      stats.missing_files++;
      continue;
    }

    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let bytesRead = 0;
    let stream = null;
    try {
      stream = createReadStream(path, { highWaterMark: 64 * 1024 });
      for await (const chunk of stream) {
        const remaining = maxBytesPerFile - bytesRead;
        const usable = chunk.length <= remaining ? chunk : chunk.subarray(0, Math.max(0, remaining));
        bytesRead += usable.length;
        if (usable.length > 0) {
          buffer += decoder.write(usable);
          let newlineIndex = buffer.indexOf('\n');
          while (newlineIndex >= 0) {
            const line = buffer.slice(0, newlineIndex);
            buffer = buffer.slice(newlineIndex + 1);
            consumeLine(line, fileStats, records);
            newlineIndex = buffer.indexOf('\n');
          }
        }
        if (usable.length < chunk.length) {
          // 超出单文件读取上限：保留已解析记录，之后的字节不再读取。
          fileStats.truncated = true;
          stats.truncated = true;
          stream.destroy();
          break;
        }
      }
      buffer += decoder.end();
      // 结尾无换行 = 可能是不完整写入：计为半行，不解析（宁缺勿错）。
      if (buffer.trim().length > 0) {
        fileStats.partial_tail++;
        stats.partial_tail++;
      }
    } catch {
      stats.unreadable_files++;
    } finally {
      stream?.destroy?.();
    }

    stats.files.push(fileStats);
    stats.lines += fileStats.lines;
    stats.malformed_lines += fileStats.malformed;
    stats.ignored_lines += fileStats.ignored;
  }

  stats.parsed = records.length;
  return { records, stats };
}

function consumeLine(line, fileStats, records) {
  const trimmed = line.trim();
  if (!trimmed) return;
  fileStats.lines++;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    fileStats.malformed++;
    return;
  }
  if (!acceptRecord(parsed)) {
    fileStats.ignored++;
    return;
  }
  records.push(parsed);
}

// ── 阶段详情白名单（纵深防御：绝不透传任意日志字段） ──────────────────────────

const SAFE_STRING_KEYS = new Set([
  'provider',
  'model',
  'keySource',
  'status',
  'stopReason',
  'errorName',
  'errorCode',
  'reasonCode',
  'causeCode',
  'causeName',
  'errorKind',
  'reason',
  'toolName',
  'toolCallId',
  'textSha256',
  'argumentsSha256',
  'turnId',
  'modelCallRound',
  'userId',
  'purpose',
  'evalCaseId',
]);

const SAFE_NUMBER_KEYS = new Set([
  'status', // upstream_http_error 等阶段以数字记录上游状态码
  'messageCount',
  'toolCount',
  'requestedMaxTokens',
  'contentChunkCount',
  'textUtf8Bytes',
  'upstreamStatus',
  'frameOrdinal',
  'attempt',
  'retryAfterMs',
  'ttfbTimeoutMs',
  'upstreamProgressCount',
  'contentDeltaCount',
  'reasoningDeltaCount',
  'toolArgumentDeltaCount',
  'toolIndex',
  'argumentsUtf8Bytes',
  'firstReasoningMs',
  'lastReasoningMs',
  'firstContentMs',
  'lastContentMs',
  'firstToolArgumentMs',
  'lastToolArgumentMs',
]);

const SAFE_BOOLEAN_KEYS = new Set([
  'completionObserved',
  'streamComplete',
  'jsonValid',
  'retriable',
]);

const USAGE_KEYS = [
  ['promptTokens', 'prompt_tokens'],
  ['completionTokens', 'completion_tokens'],
  ['totalTokens', 'total_tokens'],
  ['cacheReadTokens', 'cache_read_tokens'],
  ['cacheWriteTokens', 'cache_write_tokens'],
  ['reasoningTokens', 'reasoning_tokens'],
];

function sanitizeUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const out = {};
  let hasValue = false;
  for (const [source, target] of USAGE_KEYS) {
    const value = usage[source];
    if (Number.isSafeInteger(value) && value >= 0) {
      out[target] = value;
      hasValue = true;
    }
  }
  return hasValue ? out : null;
}

function sanitizePendingArguments(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const item of list.slice(0, 16)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = {};
    if (Number.isSafeInteger(item.toolIndex)) entry.tool_index = item.toolIndex;
    if (typeof item.toolName === 'string') entry.tool_name = item.toolName.slice(0, 128);
    if (Number.isSafeInteger(item.argumentsUtf8Bytes)) entry.arguments_utf8_bytes = item.argumentsUtf8Bytes;
    if (typeof item.argumentsSha256 === 'string' && /^[0-9a-f]{8,128}$/i.test(item.argumentsSha256)) {
      entry.arguments_sha256 = item.argumentsSha256;
    }
    if (typeof item.jsonValid === 'boolean') entry.json_valid = item.jsonValid;
    if (Object.keys(entry).length) out.push(entry);
  }
  return out.length ? out : null;
}

const DROPPED_CONTENT_KEYS = new Set([
  'content',
  'text',
  'prompt',
  'messages',
  'response',
  'body',
  'api_key',
  'apiKey',
  'authorization',
  'token',
  'envelope',
  'preview',
  'partialArgumentPreviews',
]);

/** 单条日志记录 → 脱敏阶段详情（白名单外字段一律丢弃）。 */
export function sanitizePhaseDetail(record) {
  const detail = {};
  if (!record || typeof record !== 'object') return detail;
  for (const [key, value] of Object.entries(record)) {
    if (DROPPED_CONTENT_KEYS.has(key)) continue;
    if (key === 'usage') {
      const usage = sanitizeUsage(value);
      if (usage) detail.usage = usage;
      continue;
    }
    if (key === 'pendingToolArguments') {
      const pending = sanitizePendingArguments(value);
      if (pending) detail.pending_tool_arguments = pending;
      continue;
    }
    if (SAFE_STRING_KEYS.has(key) && typeof value === 'string') {
      if (value.length <= 256) detail[key] = value;
      continue;
    }
    if (SAFE_NUMBER_KEYS.has(key) && typeof value === 'number' && Number.isFinite(value)) {
      detail[key] = value;
      continue;
    }
    if (SAFE_BOOLEAN_KEYS.has(key) && typeof value === 'boolean') {
      detail[key] = value;
      continue;
    }
  }
  return detail;
}

// ── 请求聚合 ────────────────────────────────────────────────────────────────

function normalizeUsage(usage) {
  return sanitizeUsage(usage);
}

function summarizeEntry(entry) {
  const phases = entry.phases;
  const first = phases[0];
  const last = phases[phases.length - 1];
  let provider = null;
  let model = null;
  let userId = null;
  let turnId = null;
  let modelCallRound = null;
  let attempt = null;
  let purpose = null;
  let evalCaseId = null;
  let keySource = null;
  let messageCount = null;
  let toolCount = null;
  let requestedMaxTokens = null;
  let completed = null;
  let capacity = null;

  for (const phase of phases) {
    if (turnId === null && typeof phase.turnId === 'string') turnId = phase.turnId;
    if (modelCallRound === null && typeof phase.modelCallRound === 'string') modelCallRound = phase.modelCallRound;
    if (attempt === null && Number.isSafeInteger(phase.attempt)) attempt = phase.attempt;
    if (purpose === null && typeof phase.purpose === 'string') purpose = phase.purpose;
    if (evalCaseId === null && typeof phase.evalCaseId === 'string') evalCaseId = phase.evalCaseId;
    if (userId === null && typeof phase.userId === 'string') userId = phase.userId;
    if (phase.phase === 'upstream_request_started') {
      if (typeof phase.provider === 'string') provider = phase.provider;
      if (typeof phase.model === 'string') model = phase.model;
    }
    if (phase.phase === 'api_key_resolved') {
      if (typeof phase.keySource === 'string') keySource = phase.keySource;
    }
    if (phase.phase === 'request_accepted') {
      if (typeof phase.keySource === 'string') keySource = phase.keySource;
      if (Number.isSafeInteger(phase.messageCount)) messageCount = phase.messageCount;
      if (Number.isSafeInteger(phase.toolCount)) toolCount = phase.toolCount;
      if (Number.isSafeInteger(phase.requestedMaxTokens)) requestedMaxTokens = phase.requestedMaxTokens;
    }
    if (phase.phase === 'upstream_capacity_summary') capacity = phase;
    if (phase.phase === 'invoke_completed') completed = phase;
  }

  const status = typeof completed?.status === 'string' ? completed.status : 'in_progress';
  const usage = normalizeUsage(completed?.usage) ?? normalizeUsage(capacity?.usage);
  const observedElapsed = Number.isFinite(completed?.elapsedMs)
    ? completed.elapsedMs
    : Number.isFinite(last?.elapsedMs)
      ? last.elapsedMs
      : null;

  return {
    request_id: entry.requestId,
    turn_id: turnId,
    model_call_round: modelCallRound,
    attempt,
    purpose,
    eval_case_id: evalCaseId,
    user_id: userId,
    provider,
    model,
    status,
    is_error: status !== 'ok' && status !== 'in_progress',
    started_at: typeof first?.ts === 'string' ? first.ts : null,
    finished_at: typeof completed?.ts === 'string' ? completed.ts : null,
    elapsed_ms: observedElapsed,
    phase_count: phases.length,
    key_source: keySource,
    message_count: messageCount,
    tool_count: toolCount,
    requested_max_tokens: requestedMaxTokens ?? (Number.isSafeInteger(capacity?.requestedMaxTokens) ? capacity.requestedMaxTokens : null),
    usage,
    completion_observed: typeof completed?.completionObserved === 'boolean' ? completed.completionObserved : null,
    stop_reason: typeof completed?.stopReason === 'string' ? completed.stopReason : null,
    content_chunk_count: Number.isSafeInteger(completed?.contentChunkCount) ? completed.contentChunkCount : null,
    text_utf8_bytes: Number.isSafeInteger(completed?.textUtf8Bytes) ? completed.textUtf8Bytes : null,
    text_sha256: typeof completed?.textSha256 === 'string' ? completed.textSha256 : null,
    error_code: typeof completed?.errorCode === 'string' ? completed.errorCode : null,
    upstream_status: Number.isFinite(completed?.upstreamStatus) ? completed.upstreamStatus : null,
    reason_code: typeof completed?.reasonCode === 'string' ? completed.reasonCode : null,
  };
}

/** 记录 → { summaries（按开始时间倒序）, entries（requestId → 原始阶段数组） }。 */
export function buildTraceIndex(records) {
  const entries = new Map();
  for (const record of records) {
    const id = record.requestId;
    let entry = entries.get(id);
    if (!entry) {
      entry = { requestId: id, phases: [] };
      entries.set(id, entry);
    }
    entry.phases.push(record);
  }
  const summaries = [];
  for (const entry of entries.values()) summaries.push(summarizeEntry(entry));
  summaries.sort((a, b) => {
    const left = a.started_at ?? '';
    const right = b.started_at ?? '';
    if (left === right) return a.request_id < b.request_id ? 1 : a.request_id > b.request_id ? -1 : 0;
    return left < right ? 1 : -1;
  });
  return { summaries, entries };
}

/** 过滤（userId / turnId / requestId / provider / status / since / until）。status=error 表示所有非 ok。 */
export function filterSummaries(summaries, filters = {}) {
  const { userId = '', turnId = '', requestId = '', provider = '', status = '', since = null, until = null } = filters;
  return summaries.filter((item) => {
    if (userId && item.user_id !== userId) return false;
    if (turnId && item.turn_id !== turnId) return false;
    if (requestId && item.request_id !== requestId) return false;
    if (provider && item.provider !== provider) return false;
    if (status) {
      if (status === 'error') {
        if (!item.is_error) return false;
      } else if (status === 'in_progress') {
        if (item.status !== 'in_progress') return false;
      } else if (item.status !== status) {
        return false;
      }
    }
    if (since && (!item.started_at || item.started_at < since)) return false;
    if (until && (!item.started_at || item.started_at > until)) return false;
    return true;
  });
}

/** 单请求阶段瀑布：elapsed_ms 为距请求开始的绝对耗时，delta_ms 为与上一阶段的差值。 */
export function buildPhaseWaterfall(phases) {
  let previousElapsed = 0;
  return phases.map((phase) => {
    const elapsed = Number.isFinite(phase.elapsedMs) ? phase.elapsedMs : null;
    const delta = elapsed !== null ? Math.max(0, elapsed - previousElapsed) : null;
    if (elapsed !== null) previousElapsed = elapsed;
    const collectedAt = typeof phase.ts === 'string' ? phase.ts : null;
    return {
      phase: typeof phase.phase === 'string' ? phase.phase : null,
      ts: collectedAt,
      elapsed_ms: elapsed,
      delta_ms: delta,
      detail: sanitizePhaseDetail(phase),
    };
  });
}

/** 一次加载 + 建索引（供管理端各 handler 复用，避免重复读盘）。 */
export async function loadTraceIndex(paths, options = {}) {
  const { records, stats } = await readLogRecords(paths, options);
  const { summaries, entries } = buildTraceIndex(records);
  return { summaries, entries, stats };
}
