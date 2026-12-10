// 供应商适配 + 归一化流式（PI-GW-DEV-03 从 server.mjs 拆出）。
// openai/deepseek 共享 OpenAI 兼容；anthropic 独立 Messages API（含请求/tools 翻译 + tool_use 解析）。
import { createHash, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { getModelDescriptor } from './model_catalog.mjs';

export const PROVIDERS = {
  openai: { id: 'openai', kind: 'openai', driver: 'openai-chat', url: 'https://api.openai.com/v1/chat/completions' },
  // DeepSeek：官方 Anthropic Messages 端点（api.deepseek.com/anthropic/v1/messages）。
  // 同一把 API Key 双协议可用，但只有 Messages 协议支持 tool_result 原生嵌图、
  // thinking+signature 回放与 cache_read 统计；OpenAI 兼容端点会在思考模式下丢弃图片。
  deepseek: {
    id: 'deepseek',
    kind: 'anthropic',
    driver: 'deepseek-messages',
    url: 'https://api.deepseek.com/anthropic/v1/messages',
    modelsUrl: 'https://api.deepseek.com/models',
  },
  anthropic: { id: 'anthropic', kind: 'anthropic', driver: 'anthropic', url: 'https://api.anthropic.com/v1/messages' },
  gemini: { id: 'gemini', kind: 'gemini', driver: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models' },
};

export function sse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// Error names and machine codes are diagnostic facts; messages and stacks may contain
// request data and must never enter the gateway trace.
function streamFailureFacts(error) {
  const safeName = (value) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(value) ? value : null;
  const safeCode = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : null;
  const safeReason = (value) => typeof value === 'string' && /^[a-z][a-z_]{0,63}$/.test(value) ? value : null;
  return {
    errorName: safeName(error?.name) ?? 'Error',
    errorCode: safeCode(error?.code),
    reasonCode: safeReason(error?.reasonCode),
    causeName: safeName(error?.cause?.name),
    causeCode: safeCode(error?.cause?.code),
  };
}

const UPSTREAM_NETWORK_CAUSE_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

export function classifyUpstreamStreamFailure(error) {
  const facts = streamFailureFacts(error);
  const causeCode = facts.causeCode;
  if (error?.code === 'GW_PROVIDER_PROTOCOL') {
    return {
      code: 'GW_PROVIDER_PROTOCOL',
      message: '上游模型响应格式无效，本次响应不能继续使用。',
      retriable: true,
      causeCode,
      category: 'protocol',
    };
  }
  if (error?.code === 'GW_UPSTREAM_TIMEOUT') {
    return {
      code: 'AG_GW_STREAM_TIMEOUT',
      message: '上游模型响应超时，请稍后重试。',
      retriable: true,
      causeCode,
      category: 'timeout',
    };
  }
  if (causeCode && UPSTREAM_NETWORK_CAUSE_CODES.has(causeCode)) {
    return {
      code: 'GW_UPSTREAM_NETWORK_ERR',
      message: `上游模型网络连接异常（${causeCode}），请检查网络或 DNS 后重试。`,
      retriable: true,
      causeCode,
      category: 'network',
    };
  }
  return {
    code: 'GW_STREAM_ERR',
    message: '上游模型流异常结束，本次响应不完整。',
    retriable: true,
    causeCode,
    category: 'stream',
  };
}

function rejectProviderField(reasonCode) {
  const error = new Error(`Provider response protocol rejected: ${reasonCode}`);
  error.code = 'GW_PROVIDER_PROTOCOL';
  error.reasonCode = reasonCode;
  throw error;
}

// Parse complete SSE events. Only comments/empty events and [DONE] are heartbeats;
const DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS = Number(process.env.GW_UPSTREAM_TTFB_TIMEOUT_MS) || 30_000;
const DEFAULT_UPSTREAM_IDLE_TIMEOUT_MS = Number(process.env.GW_UPSTREAM_IDLE_TIMEOUT_MS) || 45_000;
const MAX_UPSTREAM_ERROR_BYTES = 8_192;

function createUpstreamTimeoutError(phase, timeoutMs) {
  const error = new Error(`Upstream ${phase} timed out after ${timeoutMs}ms`);
  error.code = 'GW_UPSTREAM_TIMEOUT';
  error.phase = phase;
  return error;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

async function readBoundedErrorBody(resp, maxBytes = MAX_UPSTREAM_ERROR_BYTES) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const raw = await resp.text();
    return raw.length > maxBytes ? `${raw.slice(0, maxBytes)}...[truncated]` : raw;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf-8');
  return truncated ? `${text}...[truncated]` : text;
}

export function isUnsupportedModalityError(status, rawBody) {
  if (status !== 400 && status !== 422) return false;
  const lower = String(rawBody || '').toLowerCase();
  return lower.includes('image_url')
    || lower.includes('does not support image')
    || lower.includes('not support image')
    || lower.includes('images are not supported')
    || lower.includes('vision is not supported')
    || lower.includes('does not support vision')
    || lower.includes('not support multimodal')
    || lower.includes('does not support multimodal')
    || lower.includes('unsupported media type')
    || lower.includes('cannot process image')
    || (lower.includes('unknown variant') && lower.includes('image'))
    || (lower.includes('invalid content type') && lower.includes('image'));
}

function classifyUpstreamHttpError(status, rawBody, retryAfterMs) {
  const lower = String(rawBody || '').toLowerCase();
  const looksOverflow = status === 413
    || lower.includes('context_length_exceeded')
    || lower.includes('maximum context length')
    || lower.includes('prompt is too long')
    || lower.includes('too many tokens')
    || lower.includes('token count exceeds')
    || lower.includes('request too large')
    || lower.includes('input is too long');
  const looksQuota = lower.includes('insufficient_quota')
    || lower.includes('quota_exceeded')
    || lower.includes('credit balance is too low')
    || lower.includes('billing');
  const looksOverloaded = status === 529 || lower.includes('overloaded');
  const looksUnsupportedModality = isUnsupportedModalityError(status, rawBody);
  let errorKind = 'upstream_error';
  let code = `HTTP_${status}`;
  let retriable = status >= 500 || status === 429 || status === 529;
  if (looksOverflow) {
    errorKind = 'context_overflow';
    retriable = false;
  } else if (looksUnsupportedModality) {
    errorKind = 'unsupported_modality';
    code = 'AG_GW_UNSUPPORTED_MODALITY';
    retriable = false;
  } else if (status === 429) {
    errorKind = looksQuota ? 'quota_exceeded' : 'rate_limited';
    retriable = !looksQuota;
  } else if (looksOverloaded) {
    errorKind = 'overloaded';
    retriable = true;
  } else if (status === 401) {
    errorKind = 'auth_invalid';
    retriable = false;
  } else if (status === 403) {
    errorKind = looksQuota ? 'quota_exceeded' : 'auth_invalid';
    retriable = false;
  } else if (status === 404) {
    errorKind = 'model_not_found';
    retriable = false;
  } else if (status === 400 || status === 422) {
    errorKind = (lower.includes('content_filter') || lower.includes('safety')) ? 'content_filter' : 'invalid_request';
    retriable = false;
  }
  return {
    code,
    error_kind: errorKind,
    message: rawBody,
    retriable,
    ...(retryAfterMs !== null ? { retry_after_ms: retryAfterMs } : {}),
  };
}

async function emitUpstreamHttpError(resp, res, onStage) {
  const retryAfterMs = parseRetryAfterMs(resp.headers?.get?.('retry-after'));
  const rawBody = await readBoundedErrorBody(resp);
  const normalized = classifyUpstreamHttpError(resp.status, rawBody, retryAfterMs);
  onStage?.('upstream_http_error', { status: resp.status, errorKind: normalized.error_kind, retryAfterMs });
  sse(res, 'error', normalized);
}

// malformed data and callback failures must never silently remove argument deltas.
async function pumpProviderSse(resp, onJson, onStage, { idleTimeoutMs = DEFAULT_UPSTREAM_IDLE_TIMEOUT_MS, signal } = {}) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buf = '';
  let data = [];
  let frameOrdinal = 0;
  let firstByteSeen = false;
  const reject = (reasonCode) => {
    onStage?.('upstream_frame_rejected', { reasonCode, frameOrdinal });
    const error = new Error(`Provider SSE protocol rejected: ${reasonCode}`);
    error.code = 'GW_PROVIDER_PROTOCOL';
    throw error;
  };
  const readWithIdleTimeout = async () => {
    if (signal?.aborted) {
      reader.cancel().catch(() => {});
      throw (signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    let timer;
    let onAbort;
    try {
      const racers = [reader.read()];
      if (Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0) {
        racers.push(new Promise((_, rejectTimeout) => {
          timer = setTimeout(() => {
            rejectTimeout(createUpstreamTimeoutError('stream_idle', idleTimeoutMs));
            reader.cancel().catch(() => {});
          }, idleTimeoutMs);
        }));
      }
      if (signal) {
        racers.push(new Promise((_, rejectAbort) => {
          onAbort = () => {
            rejectAbort(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            reader.cancel().catch(() => {});
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }));
      }
      return await Promise.race(racers);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener?.('abort', onAbort);
    }
  };
  const dispatch = () => {
    if (!data.length) return;
    frameOrdinal++;
    const payload = data.join('\n');
    data = [];
    if (!payload.trim() || payload.trim() === '[DONE]') return;
    let json;
    try { json = JSON.parse(payload); }
    catch { reject('invalid_json_frame'); }
    // Deliberately outside JSON.parse's catch: a processing error is not a ping.
    try { onJson(json); }
    catch (error) {
      onStage?.('upstream_frame_processing_failed', { frameOrdinal, ...streamFailureFacts(error) });
      throw error;
    }
  };
  try { for (;;) {
    let next;
    try { next = await readWithIdleTimeout(); }
    catch (error) {
      onStage?.('upstream_body_read_failed', { frameOrdinal, ...streamFailureFacts(error) });
      throw error;
    }
    const { done, value } = next;
    if (done) {
      try { buf += decoder.decode(); } catch { reject('invalid_utf8'); }
      if (buf.trim() || data.length) reject('incomplete_event');
      break;
    }
    if (!firstByteSeen && value?.length) {
      firstByteSeen = true;
      onStage?.('upstream_first_byte');
    }
    try { buf += decoder.decode(value, { stream: true }); }
    catch { reject('invalid_utf8'); }
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (!line) { dispatch(); continue; }
      if (!line.startsWith('data:')) continue;
      data.push(line.slice(5).replace(/^ /, ''));
    }
  } } finally { reader.releaseLock(); }
}

function toolArgumentsObservation(call, index) {
  return { toolIndex: index, toolCallId: call.id, toolName: call.name,
    argumentsUtf8Bytes: Buffer.byteLength(call.arguments),
    argumentsSha256: createHash('sha256').update(call.arguments).digest('hex') };
}

export const MAX_TOKENS_TIERS = Object.freeze(['compact', 'tool', 'standard', 'extended']);

const DEFAULT_DEEPSEEK_THINKING_MAX_TOKENS = 16_384;
const DEFAULT_DEEPSEEK_THINKING_TIERS = Object.freeze({
  compact: 8_192,
  tool: 8_192,
  standard: 16_384,
  extended: 32_768,
});

function normalizeMaxTokensTier(tier) {
  if (tier == null || tier === '') return null;
  if (typeof tier !== 'string') {
    const error = new Error(`max_tokens_tier must be one of: ${MAX_TOKENS_TIERS.join(', ')}`);
    error.code = 'GW_REQUEST_INVALID';
    throw error;
  }
  const normalized = tier.trim().toLowerCase();
  if (!MAX_TOKENS_TIERS.includes(normalized)) {
    const error = new Error(`max_tokens_tier must be one of: ${MAX_TOKENS_TIERS.join(', ')}`);
    error.code = 'GW_REQUEST_INVALID';
    throw error;
  }
  return normalized;
}

function parsePositiveSafeInt(value) {
  if (value == null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

/**
 * 解析上游实际下发的 max_tokens：
 * - DeepSeek 启用思考模式（thinking.type === 'enabled'）时，按模型目录 thinkingMaxOutputTokens / 分级上限封顶，
 *   避免客户端直接透传 65536 导致单轮 CoT 推理无限膨胀阻塞；
 * - 关闭思考（disableThinking / purpose === 'compaction'）或非思考模型时原样透传客户端请求值。
 */
export function resolveUpstreamMaxTokens({
  provider,
  descriptor,
  requestedMaxTokens,
  thinkingEnabled,
  maxTokensTier,
  envCap,
}) {
  const normalizedTier = normalizeMaxTokensTier(maxTokensTier);
  if (requestedMaxTokens === undefined) {
    return {
      requestedMaxTokens: undefined,
      effectiveMaxTokens: undefined,
      capped: false,
      appliedCap: null,
      appliedTier: normalizedTier,
    };
  }
  if (!thinkingEnabled || provider?.id !== 'deepseek') {
    return {
      requestedMaxTokens,
      effectiveMaxTokens: requestedMaxTokens,
      capped: false,
      appliedCap: null,
      appliedTier: normalizedTier,
    };
  }
  const envLimit = parsePositiveSafeInt(envCap ?? process.env.GW_DEEPSEEK_THINKING_MAX_TOKENS);
  const catalogBaseCap = parsePositiveSafeInt(descriptor?.limits?.thinkingMaxOutputTokens)
    ?? DEFAULT_DEEPSEEK_THINKING_MAX_TOKENS;
  const baseCap = envLimit ?? catalogBaseCap;
  const effectiveTier = normalizedTier ?? 'standard';
  const catalogTierCap = parsePositiveSafeInt(descriptor?.limits?.thinkingMaxOutputTiers?.[effectiveTier]);
  const tierCap = effectiveTier === 'standard'
    ? baseCap
    : (catalogTierCap ?? DEFAULT_DEEPSEEK_THINKING_TIERS[effectiveTier] ?? baseCap);
  const effectiveMaxTokens = Math.min(requestedMaxTokens, tierCap);
  return {
    requestedMaxTokens,
    effectiveMaxTokens,
    capped: effectiveMaxTokens < requestedMaxTokens,
    appliedCap: tierCap,
    appliedTier: effectiveTier,
  };
}

function outputLimit(maxTokens) {
  if (maxTokens == null) return undefined;
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    const error = new Error('max_tokens must be a positive safe integer');
    error.code = 'GW_REQUEST_INVALID';
    throw error;
  }
  return maxTokens;
}

// Only numeric accounting crosses this boundary, never provider text or credentials.
// ── DeepSeek 视觉预算（官方 v41 网格）与能力探针特征图 ─────────────────────
// v41 算法：14px patch 网格，按 3:1 下采样成 42px token cell；小于 544×544 总像素先放大，
// 单图封顶 1024 tokens。纯 JS 只做确定性估算与预算判定，不做重采样（无原生解码依赖）。
const DS_PATCH_SIZE = 14;
const DS_DOWNSAMPLE_RATIO = 3;
const DS_CELL_SIZE = DS_PATCH_SIZE * DS_DOWNSAMPLE_RATIO;
const DS_MAX_IMAGE_TOKENS = 1024;
const DS_MIN_PIXELS = 544 * 544;
const DS_MAX_IMAGE_EDGE = 4096;
// 与 BR-AG-DATA-017 的视觉附件 4 MiB 上限对齐。
const VISION_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
// 非视觉/超预算图片的确定性占位文案：稳定、可复现、可缓存，不含时间戳。
export const VISION_DOWNGRADE_TEXT = '[IMAGE OMITTED — the selected model declares text-only input (vision=unsupported); describe the image in words or switch to a vision-capable model]';

const ceilDiv = (value, divisor) => Math.floor((value + divisor - 1) / divisor);
const intDiv = (value, divisor) => Math.floor(value / divisor);
const dsGridCells = (paddedLength) => ceilDiv(intDiv(paddedLength, DS_PATCH_SIZE), DS_DOWNSAMPLE_RATIO);
const dsGridTokens = (gridHeight, gridWidth) => gridHeight * (gridWidth + 1) + 2;

function dsSolveGrid(height, width, budget) {
  const aspect = height / width;
  const idealGridWidth = Math.sqrt((budget - 2) / aspect + 0.25) - 0.5;
  const idealGridHeight = idealGridWidth * aspect;
  let bestHeight;
  let bestWidth;
  if (idealGridWidth < 1) {
    const solvedGridWidth = 1;
    const solvedGridHeight = intDiv(budget - 2, solvedGridWidth + 1);
    bestWidth = solvedGridWidth * DS_CELL_SIZE;
    bestHeight = solvedGridHeight * DS_CELL_SIZE;
  } else if (idealGridHeight < 1) {
    const solvedGridHeight = 1;
    const solvedGridWidth = intDiv(budget - 2, solvedGridHeight) - 1;
    bestWidth = solvedGridWidth * DS_CELL_SIZE;
    bestHeight = solvedGridHeight * DS_CELL_SIZE;
  } else {
    const solvedGridWidth = Math.trunc(idealGridWidth);
    const solvedGridHeight = Math.trunc(idealGridHeight);
    const scale = Math.min(
      solvedGridWidth * DS_CELL_SIZE / width,
      solvedGridHeight * DS_CELL_SIZE / height,
    );
    bestWidth = Math.trunc(width * scale / DS_PATCH_SIZE) * DS_PATCH_SIZE;
    bestHeight = Math.trunc(height * scale / DS_PATCH_SIZE) * DS_PATCH_SIZE;
  }
  const gridHeight = dsGridCells(bestHeight);
  const gridWidth = dsGridCells(bestWidth);
  return { gridHeight, gridWidth, bestHeight, bestWidth, numTokens: dsGridTokens(gridHeight, gridWidth) };
}

function dsResizeOnce(width, height) {
  let scaledWidth = width;
  let scaledHeight = height;
  const pixels = scaledWidth * scaledHeight;
  if (pixels < DS_MIN_PIXELS && pixels > 0) {
    const scale = Math.sqrt(DS_MIN_PIXELS / pixels);
    scaledWidth = Math.trunc(scaledWidth * scale);
    scaledHeight = Math.trunc(scaledHeight * scale);
  }
  const paddedWidth = ceilDiv(scaledWidth, DS_PATCH_SIZE) * DS_PATCH_SIZE;
  const paddedHeight = ceilDiv(scaledHeight, DS_PATCH_SIZE) * DS_PATCH_SIZE;
  const direct = {
    gridHeight: dsGridCells(paddedHeight),
    gridWidth: dsGridCells(paddedWidth),
    bestHeight: paddedHeight,
    bestWidth: paddedWidth,
    numTokens: dsGridTokens(dsGridCells(paddedHeight), dsGridCells(paddedWidth)),
  };
  return direct.numTokens <= DS_MAX_IMAGE_TOKENS ? direct : dsSolveGrid(scaledHeight, scaledWidth, DS_MAX_IMAGE_TOKENS);
}

function sameGrid(a, b) {
  return a.gridHeight === b.gridHeight
    && a.gridWidth === b.gridWidth
    && a.bestHeight === b.bestHeight
    && a.bestWidth === b.bestWidth
    && a.numTokens === b.numTokens;
}

/** DeepSeek v41 单图视觉 token 估算（不超过 1024；与上游计价口径一致）。 */
export function deepSeekImageTokens(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('deepSeekImageTokens requires positive integer dimensions');
  }
  let result = dsResizeOnce(width, height);
  for (let iteration = 1; iteration < 10; iteration += 1) {
    const next = dsResizeOnce(result.bestWidth, result.bestHeight);
    if (sameGrid(next, result)) return result.numTokens;
    result = next;
  }
  return result.numTokens;
}

/** 从原始图片字节读取宽高（PNG / GIF / JPEG SOF / WebP），无法识别时返回 null。 */
function readImageDimensions(buffer) {
  if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length >= 10 && buffer.toString('ascii', 0, 3) === 'GIF') {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      if (marker === 0xda) break;
      const length = buffer.readUInt16BE(offset + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf
        && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
      offset += 2 + length;
    }
    return null;
  }
  if (buffer.length >= 30 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buffer.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

function parseImageDataUri(url) {
  if (typeof url !== 'string') return null;
  const match = url.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  return { mediaType: match[1].toLowerCase(), data: match[2] };
}

/**
 * 单个图片的 DeepSeek 视觉预算评估：字节（4 MiB）、单边（4096px）与 v41 token 估算。
 * 超限返回 `ok:false` 与确定性原因，由调用方降级为文本占位——绝不静默丢图。
 */
export function assessVisionImage(mediaType, data) {
  const buffer = Buffer.from(data, 'base64');
  const bytes = buffer.length;
  const dimensions = readImageDimensions(buffer);
  if (bytes > VISION_MAX_IMAGE_BYTES) {
    return { ok: false, reason: `${bytes} bytes exceeds the ${VISION_MAX_IMAGE_BYTES} byte image budget`, bytes, dimensions, tokens: null, mediaType };
  }
  if (dimensions && (dimensions.width > DS_MAX_IMAGE_EDGE || dimensions.height > DS_MAX_IMAGE_EDGE)) {
    return { ok: false, reason: `${dimensions.width}x${dimensions.height} exceeds the ${DS_MAX_IMAGE_EDGE}px edge limit`, bytes, dimensions, tokens: null, mediaType };
  }
  const tokens = dimensions ? deepSeekImageTokens(dimensions.width, dimensions.height) : null;
  return { ok: true, reason: null, bytes, dimensions, tokens, mediaType };
}

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(payload));
  return Buffer.concat([length, payload, checksum]);
}

/** 确定性红/蓝双色 PNG（无原生依赖），用于 L2 视觉探针的特征图与单测。 */
function buildProbePng(width, height) {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3);
    const [r, g, b] = y < height / 2 ? [255, 0, 0] : [0, 0, 255];
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// 512×512 特征图：视觉模型会为它计费数百 prompt tokens，静默丢图模型的增量≈0。
const PROBE_VISION_IMAGE_EDGE = 512;
let probeVisionPngBase64 = null;
function probeVisionImage() {
  if (!probeVisionPngBase64) {
    probeVisionPngBase64 = buildProbePng(PROBE_VISION_IMAGE_EDGE, PROBE_VISION_IMAGE_EDGE).toString('base64');
  }
  return probeVisionPngBase64;
}

// 带图请求相对纯文本基线的 prompt token 增量阈值：≥64 判支持，≤16 判静默丢图，其余保持 unknown。
const VISION_PROBE_MIN_SUPPORTED_DELTA = 64;
const VISION_PROBE_MAX_SILENT_DROP_DELTA = 16;

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const trimmed = String(headerVal).trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const ms = Math.round(Number(trimmed) * 1000);
    return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 30_000)) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return Math.max(0, Math.min(delta, 30_000));
  }
  return null;
}

function safeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const rawPrompt = count(usage.prompt_tokens);
  const rawInput = count(usage.input_tokens);
  // Anthropic input_tokens 仅统计最后缓存断点后的未命中部分，总输入 token 须累加 cache_read 与 cache_creation。
  const anthropicTotalInput = rawPrompt === null && rawInput !== null
    ? rawInput
      + (count(usage.cache_read_input_tokens) ?? 0)
      + (count(usage.cache_creation_input_tokens) ?? 0)
    : null;
  return {
    promptTokens: rawPrompt ?? anthropicTotalInput,
    completionTokens: count(usage.completion_tokens ?? usage.output_tokens),
    totalTokens: count(usage.total_tokens),
    // OpenAI 走 completion_tokens_details；DeepSeek Messages 把思考消耗放在 output_tokens_details.thinking_tokens。
    reasoningTokens: count(
      usage.completion_tokens_details?.reasoning_tokens
        ?? usage.output_tokens_details?.thinking_tokens
    ),
    cacheReadTokens: count(
      usage.prompt_cache_hit_tokens
        ?? usage.prompt_tokens_details?.cached_tokens
        ?? usage.cache_read_input_tokens
    ),
    cacheWriteTokens: count(
      usage.prompt_cache_miss_tokens
        ?? usage.cache_creation_input_tokens
    ),
  };
}

function pendingArguments(toolAcc) {
  return Object.values(toolAcc).map((call, index) => {
    let jsonValid = false;
    try { JSON.parse(call.arguments); jsonValid = true; }
    catch { jsonValid = false; /* The emitted false is the diagnostic; never log parser text. */ }
    return { toolIndex: index, toolName: call.name || null,
      argumentsUtf8Bytes: Buffer.byteLength(call.arguments),
      argumentsSha256: createHash('sha256').update(call.arguments).digest('hex'), jsonValid };
  });
}


// One connect-level retry: a transient TCP/proxy connect failure must not surface as a
// failed model turn. Retries happen before any response byte is forwarded.
async function fetchUpstream(url, init, { signal, onStage, ttfbTimeoutMs = DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS }) {
  for (let attempt = 1; ; attempt += 1) {
    const attemptController = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => attemptController.abort(signal.reason);
    if (signal?.aborted) {
      attemptController.abort(signal.reason);
    } else {
      signal?.addEventListener?.('abort', onCallerAbort, { once: true });
    }
    let timer;
    if (Number.isFinite(ttfbTimeoutMs) && ttfbTimeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        attemptController.abort();
      }, ttfbTimeoutMs);
    }
    try {
      const resp = await fetch(url, { ...init, signal: attemptController.signal });
      clearTimeout(timer);
      // 保留 onCallerAbort 绑定（once: true）直至流结束，确保 TTFB 之后客户端断连仍能立即中止上游 fetch 连接。
      return resp;
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onCallerAbort);
      if (timedOut && !signal?.aborted) {
        onStage?.('upstream_ttfb_timeout', { attempt, ttfbTimeoutMs });
        throw createUpstreamTimeoutError('ttfb', ttfbTimeoutMs);
      }
      const code = error?.cause?.code ?? null;
      const retriable = error?.name === 'TypeError'
        && (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ECONNRESET' || code === null);
      if (signal?.aborted || attempt >= 2 || !retriable) throw error;
      onStage?.('upstream_connect_retry', { attempt, causeCode: code });
      await sleepAbortable(300, signal);
    }
  }
}

// OpenAI 兼容（OpenAI + DeepSeek）：Bearer + chat/completions 流式 + tool_calls 累积。
async function streamOpenAiCompat(provider, { model, messages, apiKey, tools, maxTokens, maxTokensTier, promptCacheKey, sessionId, purpose, disableThinking }, res, { signal, onStage, ttfbTimeoutMs, idleTimeoutMs, partialArgumentAudit = false }) {
  const isDeepSeekProvider = provider.id === 'deepseek';
  const normalizedMessages = messages.map((m) => {
    if (!m || typeof m !== 'object') return m;
    const { _reasoning_state: rs, ...rest } = m;
    if (rest.role === 'assistant' && Array.isArray(rest.tool_calls)) {
      if (rs?.driver === 'deepseek' && typeof rs.reasoning_content === 'string') {
        return { ...rest, reasoning_content: rs.reasoning_content };
      }
      if (isDeepSeekProvider && rest.reasoning_content === undefined) {
        return { ...rest, reasoning_content: '' };
      }
    }
    return rs !== undefined ? rest : m;
  });
  const descriptor = getModelDescriptor(provider.id, model);
  const supportsIncludeUsage = descriptor?.capabilities?.supportsStreamIncludeUsage ?? (provider.kind === 'openai');
  const reqBody = {
    model,
    messages: normalizedMessages,
    stream: true,
    ...(supportsIncludeUsage ? { stream_options: { include_usage: true } } : {}),
  };
  // 思考模式按模型能力开启（DeepSeek 混合模型默认开启，这里显式下发，避免端点默认值漂移）；
  // 内部压缩（purpose="compaction"）或显式 disableThinking 时必须显式关闭思考，避免 reasoning_content 耗尽输出预算。
  // 思考正文不进入事件流与前端展示，只以 reasoning_state 供工具续轮回放。
  const suppressThinking = disableThinking === true || purpose === 'compaction';
  const thinkingEnabled = Boolean(
    provider.id === 'deepseek' && descriptor && descriptor.capabilities?.reasoning !== 'none' && !suppressThinking,
  );
  if (provider.id === 'deepseek' && descriptor && descriptor.capabilities?.reasoning !== 'none') {
    reqBody.thinking = { type: suppressThinking ? 'disabled' : 'enabled' };
  }
  // Flash 保留略低 temperature 以稳定工具编辑；思考模式下供应商会忽略该参数（不报错）。
  if (provider.id === 'deepseek' && model === 'deepseek-flash') {
    reqBody.temperature = 0.4;
  } else {
    // 仅对 OpenAI 官方或显式声明 promptCache === 'openai_key' 的模型下发 prompt_cache_key，
    // 避免向 Qwen/GLM/Ollama/vLLM 等严格 OpenAI-compat 端点发送未知字段导致 HTTP 400。
    const supportsOpenAiCacheKey = descriptor?.capabilities?.promptCache === 'openai_key'
      || provider.id === 'openai'
      || (!provider.id && provider.kind === 'openai');
    if (supportsOpenAiCacheKey) {
      const rawCacheKey = typeof promptCacheKey === 'string' && promptCacheKey.trim()
        ? promptCacheKey.trim()
        : (typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null);
      if (rawCacheKey) {
        reqBody.prompt_cache_key = rawCacheKey.length <= 64
          ? rawCacheKey
          : createHash('sha256').update(rawCacheKey).digest('hex').slice(0, 48);
      }
    }
  }
  const effectiveIdleTimeoutMs = idleTimeoutMs
    ?? (descriptor?.limits?.streamIdleDeadlineSecs ? descriptor.limits.streamIdleDeadlineSecs * 1000 : undefined);
  const clientRequestedMaxTokens = outputLimit(maxTokens);
  const maxTokensPolicy = resolveUpstreamMaxTokens({
    provider,
    descriptor,
    requestedMaxTokens: clientRequestedMaxTokens,
    thinkingEnabled,
    maxTokensTier,
  });
  const requestedMaxTokens = maxTokensPolicy.effectiveMaxTokens;
  if (requestedMaxTokens !== undefined) {
    const usesMaxCompletionTokens = descriptor?.limits?.maxTokensParam === 'max_completion_tokens'
      || /^(?:o1|o3|o4|gpt-5)(?:[-.]|$)/i.test(String(model || ''));
    if (usesMaxCompletionTokens) {
      reqBody.max_completion_tokens = requestedMaxTokens;
    } else {
      reqBody.max_tokens = requestedMaxTokens;
    }
  }
  if (Array.isArray(tools) && tools.length) reqBody.tools = tools;
  onStage?.('upstream_request_configured', {
    requestedMaxTokens: requestedMaxTokens ?? null,
    ...(maxTokensPolicy.capped ? {
      clientRequestedMaxTokens: maxTokensPolicy.requestedMaxTokens,
      thinkingMaxTokensCap: maxTokensPolicy.appliedCap,
      maxTokensCapped: true,
    } : {}),
    ...(thinkingEnabled && maxTokensPolicy.appliedTier ? { maxTokensTier: maxTokensPolicy.appliedTier } : {}),
    ...(suppressThinking ? { thinkingDisabled: true } : {}),
  });
  const resp = await fetchUpstream(provider.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(reqBody),
    signal,
  }, { signal, onStage, ttfbTimeoutMs });
  onStage?.('upstream_headers', { status: resp.status });
  if (!resp.ok) {
    await emitUpstreamHttpError(resp, res, onStage);
    return;
  }
  const toolAcc = {};
  const startedAt = performance.now();
  const deltaActivity = {
    reasoningDeltaCount: 0,
    contentDeltaCount: 0,
    toolArgumentDeltaCount: 0,
    firstReasoningMs: null,
    lastReasoningMs: null,
    firstContentMs: null,
    lastContentMs: null,
    firstToolArgumentMs: null,
    lastToolArgumentMs: null,
  };
  let lastProgressAt = 0;
  const contentHash = createHash('sha256');
  let contentBytes = 0;
  let streamComplete = false;
  let completionSeen = false;
  let finishReason = null;
  let usage = null;
  let reasoningContentBuf = '';
  const toolIndexById = new Map();
  let nextSyntheticToolIndex = 0;
  try {
    await pumpProviderSse(resp, (json) => {
      // OpenAI can send usage in a final choices:[] frame; DeepSeek attaches it to finish.
      if (json.usage) usage = safeUsage(json.usage);
      const choice = json.choices?.[0];
      if (!choice) return;
      const elapsedMs = Math.round(performance.now() - startedAt);
      // Reasoning text is neither user-facing content nor a completion signal. A throttled,
      // content-free event keeps the client informed while the provider is actively working.
      if (choice.delta?.reasoning_content) {
        if (typeof choice.delta.reasoning_content === 'string') {
          reasoningContentBuf += choice.delta.reasoning_content;
        }
        deltaActivity.reasoningDeltaCount++;
        deltaActivity.firstReasoningMs ??= elapsedMs;
        deltaActivity.lastReasoningMs = elapsedMs;
        if (lastProgressAt === 0 || elapsedMs - lastProgressAt >= 5000) {
          lastProgressAt = elapsedMs || 1;
          sse(res, 'progress', { phase: 'reasoning' });
          onStage?.('upstream_reasoning_progress', {
            reasoningDeltaCount: deltaActivity.reasoningDeltaCount,
          });
        }
      }
      if (choice.delta?.content != null && typeof choice.delta.content !== 'string') {
        rejectProviderField('invalid_content_delta');
      }
      if (choice.delta?.content) {
        contentHash.update(choice.delta.content);
        contentBytes += Buffer.byteLength(choice.delta.content);
        deltaActivity.contentDeltaCount++;
        deltaActivity.firstContentMs ??= elapsedMs;
        deltaActivity.lastContentMs = elapsedMs;
        sse(res, 'chunk', { text: choice.delta.content });
      }
      const tcs = choice.delta?.tool_calls;
      if (Array.isArray(tcs)) {
        for (const tc of tcs) {
          if (!tc || typeof tc !== 'object' || (tc.function?.arguments != null && typeof tc.function.arguments !== 'string')) {
            rejectProviderField('invalid_tool_delta');
          }
          let i;
          if (typeof tc.index === 'number') {
            i = tc.index;
          } else if (tc.id && toolIndexById.has(tc.id)) {
            i = toolIndexById.get(tc.id);
          } else if (tc.id) {
            i = nextSyntheticToolIndex++;
            toolIndexById.set(tc.id, i);
          } else {
            i = 0;
          }
          toolAcc[i] = toolAcc[i] || { id: '', name: '', arguments: '' };
          if (tc.id) {
            toolAcc[i].id = tc.id;
            toolIndexById.set(tc.id, i);
          }
          if (tc.function?.name) toolAcc[i].name = tc.function.name;
          if (tc.function?.arguments) {
            toolAcc[i].arguments += tc.function.arguments;
            deltaActivity.toolArgumentDeltaCount++;
            deltaActivity.firstToolArgumentMs ??= elapsedMs;
            deltaActivity.lastToolArgumentMs = elapsedMs;
            // Large JSON arguments can stream without content or reasoning.
            // This heartbeat is content-free and never makes arguments executable.
            if (lastProgressAt === 0 || elapsedMs - lastProgressAt >= 5000) {
              lastProgressAt = elapsedMs || 1;
              sse(res, 'progress', { phase: 'tool_arguments' });
              onStage?.('upstream_tool_argument_progress', {
                toolArgumentDeltaCount: deltaActivity.toolArgumentDeltaCount,
              });
            }
          }
        }
      }
      const finish = choice.finish_reason;
      if (finish) { completionSeen = true; finishReason = finish; }
    }, onStage, { idleTimeoutMs: effectiveIdleTimeoutMs, signal });
    streamComplete = completionSeen;
    // Wait for the trailing usage frame and validate EOF before releasing a complete call.
    if (finishReason === 'tool_calls') {
      const normalizedCalls = Object.values(toolAcc).map((call) => ({
        ...call,
        arguments: call.arguments && call.arguments.trim() ? call.arguments : '{}',
      }));
      normalizedCalls.forEach((call, index) => onStage?.('upstream_tool_arguments_complete', toolArgumentsObservation(call, index)));
      const reasoningState = isDeepSeekProvider && reasoningContentBuf
        ? { driver: 'deepseek', reasoning_content: reasoningContentBuf }
        : null;
      sse(res, 'tool_calls', {
        tool_calls: normalizedCalls,
        argument_proofs: normalizedCalls.map(toolArgumentsObservation),
        ...(usage ? { usage } : {}),
        ...(reasoningState ? { reasoning_state: reasoningState } : {}),
      });
    } else if (finishReason) {
      const proof = { textUtf8Bytes: contentBytes, textSha256: contentHash.copy().digest('hex'), contentDeltaCount: deltaActivity.contentDeltaCount };
      // 长度截断时附带待定工具有界预览（≤400 字符/条，≤8 条），仅供客户端显式 model-io 审计；
      // 常开 trace 只接收工具名/字节数/摘要，不接收参数正文。
      const truncated = partialArgumentAudit && (finishReason === 'length' || finishReason === 'max_tokens');
      const previews = truncated
        ? Object.values(toolAcc).slice(0, 8).map((call, index) => ({
            toolIndex: index,
            toolName: call.name || null,
            preview: String(call.arguments || '').slice(0, 400),
          }))
        : undefined;
      const accounting = { requestedMaxTokens: requestedMaxTokens ?? null, usage,
        pendingToolArguments: pendingArguments(toolAcc),
        ...(previews && previews.length ? { pendingToolArgumentPreviews: previews } : {}) };
      // 常开 stage 日志只保留计数/摘要，参数预览只走显式 SSE done 帧。
      const { pendingToolArgumentPreviews: _auditPreviews, ...stageSafeAccounting } = accounting;
      onStage?.('upstream_completion_observed', { stopReason: finishReason, ...proof, ...stageSafeAccounting });
      sse(res, 'done', { stop_reason: finishReason, text_proof: proof, completion_observation: accounting });
    }
  } finally {
    onStage?.('upstream_delta_summary', deltaActivity);
    onStage?.('upstream_capacity_summary', { requestedMaxTokens: requestedMaxTokens ?? null, usage,
      pendingToolArguments: pendingArguments(toolAcc) });
    onStage?.('upstream_text_fingerprint', { textUtf8Bytes: contentBytes, textSha256: contentHash.digest('hex'), streamComplete });
  }
}

// OpenAI 格式 messages → Anthropic（system 分块打 ephemeral 断点；tool_calls→tool_use；role:tool→user tool_result）。
function withEphemeralCacheControl(block) {
  return { ...block, cache_control: { type: 'ephemeral' } };
}

function attachCacheControlToMessage(msg) {
  if (!msg) return msg;
  if (typeof msg.content === 'string') {
    if (!msg.content) return msg;
    return { ...msg, content: [{ type: 'text', text: msg.content, cache_control: { type: 'ephemeral' } }] };
  }
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    const blocks = msg.content.slice();
    blocks[blocks.length - 1] = withEphemeralCacheControl(blocks[blocks.length - 1]);
    return { ...msg, content: blocks };
  }
  return msg;
}

function toAnthropicBlocks(content) {
  if (Array.isArray(content)) return content.slice();
  if (typeof content === 'string' && content.length > 0) return [{ type: 'text', text: content }];
  return [];
}

function pushAnthropicMessage(out, role, content) {
  const prev = out[out.length - 1];
  if (prev && prev.role === role) {
    const merged = [...toAnthropicBlocks(prev.content), ...toAnthropicBlocks(content)];
    prev.content = merged.length > 0 ? merged : '';
    return;
  }
  out.push({ role, content });
}

function toAnthropicMessages(messages, options = {}) {
  const { vision, visionBudget = false } = options;
  const stats = { imageCount: 0, downgradedCount: 0, estimatedVisionTokens: 0, imageBytes: 0 };
  // OpenAI 形状的 image_url → Anthropic 原生 image 块。
  // - 目录声明无视觉（vision === false）：发包前降级为确定性文本占位，绝不交上游静默丢弃；
  // - DeepSeek：先做字节/尺寸/v41 token 预算，超限同样显式降级而不是静默丢图；
  // - 无法解析的引用：DeepSeek 显式占位，其它驱动维持既有「跳过」语义。
  const toImageBlock = (part) => {
    stats.imageCount += 1;
    const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
    const parsed = parseImageDataUri(url);
    if (!parsed) {
      if (!visionBudget) return null;
      stats.downgradedCount += 1;
      return { type: 'text', text: '[IMAGE OMITTED — unsupported image reference]' };
    }
    if (vision === false) {
      stats.downgradedCount += 1;
      return { type: 'text', text: VISION_DOWNGRADE_TEXT };
    }
    if (visionBudget) {
      const verdict = assessVisionImage(parsed.mediaType, parsed.data);
      stats.imageBytes += verdict.bytes;
      if (!verdict.ok) {
        stats.downgradedCount += 1;
        return { type: 'text', text: `[IMAGE OMITTED — ${verdict.reason}]` };
      }
      stats.estimatedVisionTokens += verdict.tokens ?? 0;
    }
    return {
      type: 'image',
      source: { type: 'base64', media_type: parsed.mediaType, data: parsed.data },
    };
  };
  const toBlocks = (parts) => {
    const blocks = [];
    for (const part of parts) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        blocks.push({ type: 'text', text: part.text });
      } else if (part?.type === 'image_url') {
        const block = toImageBlock(part);
        if (block) blocks.push(block);
      }
    }
    return blocks;
  };
  const systemParts = [];
  const out = [];
  for (const m of messages) {
    if (m.role === 'system') {
      const text = typeof m.content === 'string' ? m.content : '';
      if (!text) continue;
      // 仅将首段静态 system（出现在任何非 system 消息之前）提升至顶层 body.system；
      // 位于 session_history 之后的动态 system 层（RuntimeControl/CurrentDocument/Reference 等）
      // 留在原位转为 user 文本块，防止击穿 Anthropic KV-Cache 前缀并保持近因顺序。
      if (out.length === 0) {
        systemParts.push(text);
      } else {
        pushAnthropicMessage(out, 'user', text);
      }
    } else if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      const content = [];
      // Claude 4.x / DeepSeek 思考多轮回放：必须在 text/tool_use 之前原样回传带签名的 thinking 块。
      if (m._reasoning_state?.driver === 'anthropic' && Array.isArray(m._reasoning_state.thinking_blocks)) {
        for (const tb of m._reasoning_state.thinking_blocks) {
          if (tb?.type === 'thinking' && typeof tb.thinking === 'string') {
            content.push({
              type: 'thinking',
              thinking: tb.thinking,
              ...(typeof tb.signature === 'string' && tb.signature ? { signature: tb.signature } : {}),
            });
          } else if (tb?.type === 'redacted_thinking' && typeof tb.data === 'string') {
            content.push({ type: 'redacted_thinking', data: tb.data });
          }
        }
      }
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const tc of m.tool_calls) {
        let input = {};
        try { input = JSON.parse(tc.function?.arguments || '{}'); } catch { input = {}; }
        content.push({ type: 'tool_use', id: tc.id, name: tc.function?.name, input });
      }
      pushAnthropicMessage(out, 'assistant', content);
    } else if (m.role === 'tool') {
      // tool_result 原生内嵌图片：Binder 的 tool 消息 content 可能是 OpenAI 形状的块数组。
      const content = Array.isArray(m.content) ? toBlocks(m.content) : (m.content ?? '');
      pushAnthropicMessage(out, 'user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content }]);
    } else if (Array.isArray(m.content)) {
      const blocks = toBlocks(m.content);
      pushAnthropicMessage(out, m.role, blocks.length ? blocks : '');
    } else {
      pushAnthropicMessage(out, m.role, m.content ?? '');
    }
  }

  // Anthropic Messages API 要求首条消息必须为 role === 'user'（历史奇数裁剪可能以 assistant 开头）。
  if (out.length > 0 && out[0].role === 'assistant') {
    out.unshift({ role: 'user', content: '[DATA-ONLY session_history continued]' });
  }

  // M2 KV-Cache 断点 1：首条静态 system 独立成块并标记 ephemeral，后续易变 system 合并到第二块，
  // 防止中后段运行时控制信息变化击穿首段静态提示词缓存。
  let system;
  if (systemParts.length === 1) {
    system = [{ type: 'text', text: systemParts[0], cache_control: { type: 'ephemeral' } }];
  } else if (systemParts.length > 1) {
    system = [
      { type: 'text', text: systemParts[0], cache_control: { type: 'ephemeral' } },
      { type: 'text', text: systemParts.slice(1).join('\n\n') },
    ];
  }

  // M2 KV-Cache 断点 2：多轮/多步历史在倒数第二条消息打 ephemeral 断点，复用到前一轮完整上下文。
  if (out.length >= 2) {
    out[out.length - 2] = attachCacheControlToMessage(out[out.length - 2]);
  }

  return { system, messages: out, vision: stats };
}

function toAnthropicTools(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined;
  const converted = tools.map((t) => ({
    name: t.function?.name,
    description: t.function?.description,
    input_schema: t.function?.parameters ?? { type: 'object', properties: {} },
  }));
  // M2 KV-Cache 断点 3：在工具表最后一项打 ephemeral 断点，缓存整套工具 Schema 定义。
  converted[converted.length - 1] = withEphemeralCacheControl(converted[converted.length - 1]);
  return converted;
}

// Anthropic Messages API（Claude 与 DeepSeek 共用）：请求/tools 翻译 + tool_use 流式解析。
// DeepSeek 额外下发 thinking 开关、按思考分级封顶 max_tokens，并在发包前做视觉预算降级。
async function streamMessagesApi(provider, { model, messages, apiKey, maxTokens, maxTokensTier, tools, purpose, disableThinking }, res, { signal, onStage, ttfbTimeoutMs, idleTimeoutMs }, deepseek) {
  const descriptor = getModelDescriptor(provider.id, model);
  const effectiveIdleTimeoutMs = idleTimeoutMs
    ?? (descriptor?.limits?.streamIdleDeadlineSecs ? descriptor.limits.streamIdleDeadlineSecs * 1000 : undefined);
  const suppressThinking = disableThinking === true || purpose === 'compaction';
  const declaresThinking = descriptor ? descriptor.capabilities?.reasoning !== 'none' : false;
  const thinkingEnabled = deepseek === true && declaresThinking && !suppressThinking;
  const requestedMaxTokens = outputLimit(maxTokens);
  const maxTokensPolicy = deepseek
    ? resolveUpstreamMaxTokens({ provider, descriptor, requestedMaxTokens, thinkingEnabled, maxTokensTier })
    : null;
  const bodyMaxTokens = (maxTokensPolicy ? maxTokensPolicy.effectiveMaxTokens : requestedMaxTokens) ?? 4096;
  const vision = descriptor?.capabilities ? descriptor.capabilities.vision !== false : undefined;
  const { system, messages: amsgs, vision: visionStats } = toAnthropicMessages(messages, {
    vision,
    visionBudget: deepseek === true,
  });
  const body = { model, messages: amsgs, stream: true, max_tokens: bodyMaxTokens };
  if (deepseek) {
    // 目录内模型显式下发开关；目录外模型（BYOK 自定义名）仅在需要抑制思考时下发，
    // 其余交给上游默认值，避免改变未知模型的既有行为。
    if (descriptor) body.thinking = { type: thinkingEnabled ? 'enabled' : 'disabled' };
    else if (suppressThinking) body.thinking = { type: 'disabled' };
    // Flash 保留略低 temperature 以稳定工具编辑；思考模式下供应商忽略该参数（实测不报错）。
    if (model === 'deepseek-flash') body.temperature = 0.4;
  }
  onStage?.('upstream_request_configured', {
    requestedMaxTokens: bodyMaxTokens,
    ...(maxTokensPolicy?.capped ? {
      clientRequestedMaxTokens: maxTokensPolicy.requestedMaxTokens,
      thinkingMaxTokensCap: maxTokensPolicy.appliedCap,
      maxTokensCapped: true,
    } : {}),
    ...(thinkingEnabled && maxTokensPolicy?.appliedTier ? { maxTokensTier: maxTokensPolicy.appliedTier } : {}),
    ...(body.thinking?.type === 'disabled' ? { thinkingDisabled: true } : {}),
  });
  if (visionStats.imageCount > 0) {
    onStage?.('upstream_vision_budget', {
      imageCount: visionStats.imageCount,
      downgradedCount: visionStats.downgradedCount,
      estimatedVisionTokens: visionStats.estimatedVisionTokens,
      imageBytes: visionStats.imageBytes,
      visionEnabled: vision !== false,
    });
  }
  if (system) body.system = system;
  const atools = toAnthropicTools(tools);
  if (atools) body.tools = atools;

  const resp = await fetchUpstream(provider.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    signal,
  }, { signal, onStage, ttfbTimeoutMs });
  onStage?.('upstream_headers', { status: resp.status });
  if (!resp.ok) {
    await emitUpstreamHttpError(resp, res, onStage);
    return;
  }
  const toolAcc = {};
  const thinkingAcc = {};
  const startedAt = performance.now();
  let lastProgressAt = -5000;
  let upstreamProgressCount = 0;
  const contentHash = createHash('sha256');
  let contentBytes = 0;
  let contentDeltaCount = 0;
  let streamComplete = false;
  let completionSeen = false;
  let finishReason = null;
  let rawUsage = {};
  let midStreamError = null;
  const emitUpstreamProgress = () => {
    const elapsedMs = Math.round(performance.now() - startedAt);
    if (elapsedMs - lastProgressAt < 5000) return;
    lastProgressAt = elapsedMs;
    upstreamProgressCount++;
    sse(res, 'progress', { phase: 'upstream' });
    onStage?.('upstream_keepalive_progress', { upstreamProgressCount });
  };
  try { await pumpProviderSse(resp, (json) => {
    if (json.message?.usage) rawUsage = { ...rawUsage, ...json.message.usage };
    if (json.usage) rawUsage = { ...rawUsage, ...json.usage };
    if (json.type === 'error') {
      const errType = String(json.error?.type || 'provider_error');
      const errMsg = typeof json.error?.message === 'string'
        ? json.error.message.slice(0, 2048)
        : 'Anthropic stream error';
      const overloaded = errType === 'overloaded_error';
      const rateLimited = errType === 'rate_limit_error';
      const retriable = overloaded || rateLimited || errType === 'api_error';
      const errorKind = overloaded ? 'overloaded' : rateLimited ? 'rate_limited' : 'upstream_error';
      const code = overloaded ? 'HTTP_529' : rateLimited ? 'HTTP_429' : 'GW_PROVIDER_ERROR';
      midStreamError = { code, error_kind: errorKind, message: errMsg, retriable };
      onStage?.('upstream_stream_error', { errorType: errType, errorKind, retriable });
    } else if (json.type === 'ping') {
      emitUpstreamProgress();
    } else if (json.type === 'content_block_start' && json.content_block?.type === 'tool_use') {
      toolAcc[json.index] = { id: json.content_block.id, name: json.content_block.name, arguments: '' };
      emitUpstreamProgress();
    } else if (json.type === 'content_block_start' && json.content_block?.type === 'thinking') {
      thinkingAcc[json.index] = {
        type: 'thinking',
        thinking: typeof json.content_block.thinking === 'string' ? json.content_block.thinking : '',
        signature: typeof json.content_block.signature === 'string' ? json.content_block.signature : '',
      };
      emitUpstreamProgress();
    } else if (json.type === 'content_block_start' && json.content_block?.type === 'redacted_thinking') {
      thinkingAcc[json.index] = {
        type: 'redacted_thinking',
        data: typeof json.content_block.data === 'string' ? json.content_block.data : '',
      };
      emitUpstreamProgress();
    } else if (json.type === 'content_block_delta') {
      if (json.delta?.type === 'text_delta') {
        contentHash.update(json.delta.text);
        contentBytes += Buffer.byteLength(json.delta.text);
        contentDeltaCount++;
        sse(res, 'chunk', { text: json.delta.text });
      }
      else if (json.delta?.type === 'input_json_delta' && toolAcc[json.index]) {
        toolAcc[json.index].arguments += json.delta.partial_json || '';
        emitUpstreamProgress();
      } else if (json.delta?.type === 'thinking_delta') {
        if (thinkingAcc[json.index]?.type === 'thinking' && typeof json.delta.thinking === 'string') {
          thinkingAcc[json.index].thinking += json.delta.thinking;
        }
        // Neither hidden thinking nor signatures are user-facing response content.
        emitUpstreamProgress();
      } else if (json.delta?.type === 'signature_delta') {
        if (thinkingAcc[json.index]?.type === 'thinking' && typeof json.delta.signature === 'string') {
          thinkingAcc[json.index].signature += json.delta.signature;
        }
        emitUpstreamProgress();
      }
    } else if (json.type === 'message_delta' && json.delta?.stop_reason) {
      completionSeen = true;
      finishReason = json.delta.stop_reason;
    }
  }, onStage, { idleTimeoutMs: effectiveIdleTimeoutMs, signal });
    if (midStreamError) {
      sse(res, 'error', midStreamError);
      return;
    }
    streamComplete = completionSeen;
    if (finishReason === 'tool_use') {
      const normalizedCalls = Object.values(toolAcc).map((call) => ({
        ...call,
        // Anthropic 无参 tool_use 不发 input_json_delta，空串须归一为合法 JSON 对象 "{}"。
        arguments: call.arguments && call.arguments.trim() ? call.arguments : '{}',
      }));
      normalizedCalls.forEach((call, index) => onStage?.('upstream_tool_arguments_complete', toolArgumentsObservation(call, index)));
      const normalizedUsage = safeUsage(rawUsage);
      const thinkingBlocks = Object.keys(thinkingAcc)
        .map(Number)
        .sort((a, b) => a - b)
        .map((idx) => thinkingAcc[idx])
        .filter((b) => (b.type === 'thinking' && (b.thinking || b.signature)) || (b.type === 'redacted_thinking' && b.data));
      const reasoningState = thinkingBlocks.length
        ? { driver: 'anthropic', thinking_blocks: thinkingBlocks }
        : null;
      sse(res, 'tool_calls', {
        tool_calls: normalizedCalls,
        argument_proofs: normalizedCalls.map(toolArgumentsObservation),
        ...(normalizedUsage ? { usage: normalizedUsage } : {}),
        ...(reasoningState ? { reasoning_state: reasoningState } : {}),
      });
    } else if (finishReason) {
      const normalizedStop = finishReason === 'refusal'
        ? 'content_filter'
        : finishReason === 'pause_turn'
          ? 'stop'
          : finishReason;
      const proof = { textUtf8Bytes: contentBytes, textSha256: contentHash.copy().digest('hex'), contentDeltaCount };
      const accounting = { requestedMaxTokens: body.max_tokens, usage: safeUsage(rawUsage), pendingToolArguments: pendingArguments(toolAcc) };
      onStage?.('upstream_completion_observed', { stopReason: normalizedStop, ...proof, ...accounting });
      sse(res, 'done', { stop_reason: normalizedStop, text_proof: proof, completion_observation: accounting });
    }
  } finally {
    onStage?.('upstream_capacity_summary', { requestedMaxTokens: body.max_tokens,
      usage: safeUsage(rawUsage), pendingToolArguments: pendingArguments(toolAcc) });
    onStage?.('upstream_text_fingerprint', { textUtf8Bytes: contentBytes, textSha256: contentHash.digest('hex'), streamComplete });
  }
}

async function streamAnthropic(provider, args, res, options) {
  return streamMessagesApi(provider, args, res, options, false);
}

// DeepSeek 官方 Messages 端点：与 Anthropic 共用协议栈，额外承担 thinking 开关与视觉预算。
async function streamDeepSeekMessages(provider, args, res, options) {
  return streamMessagesApi(provider, args, res, options, true);
}

function mergeSanitizedSchemas(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.type === 'string' && b.type === 'string' && Array.isArray(a.enum) && Array.isArray(b.enum)) {
    const mergedEnum = [...new Set([...a.enum, ...b.enum])];
    return { ...a, enum: mergedEnum };
  }
  if (a.type === 'object' && b.type === 'object') {
    const properties = { ...(a.properties ?? {}) };
    for (const [k, v] of Object.entries(b.properties ?? {})) {
      properties[k] = k in properties ? mergeSanitizedSchemas(properties[k], v) : v;
    }
    const out = { type: 'object' };
    if (a.description || b.description) out.description = a.description || b.description;
    if (Object.keys(properties).length > 0) out.properties = properties;
    return out;
  }
  if (a.type === 'array' && b.type === 'array') {
    return {
      type: 'array',
      ...(a.description || b.description ? { description: a.description || b.description } : {}),
      items: mergeSanitizedSchemas(a.items, b.items) ?? { type: 'string' },
    };
  }
  return a;
}

// Gemini v1beta Schema proto 不接受 additionalProperties / oneOf / anyOf / $schema / default / $defs 等 OpenAI JSON Schema 字段，
// 且要求 ARRAY 必带 items、OBJECT 不可带空 properties: {}；必须递归清洗，否则启用工具的 Gemini 2.5 Pro 回合会直接返回 HTTP 400。
export function sanitizeGeminiSchema(schema, isRoot = false) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'string' };
  }
  const union = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (union && union.length > 0) {
    const nonNull = union.filter((branch) => branch && typeof branch === 'object' && branch.type !== 'null');
    if (nonNull.length === 1) {
      const merged = { ...schema, ...nonNull[0] };
      delete merged.oneOf;
      delete merged.anyOf;
      return sanitizeGeminiSchema(merged);
    }
    const sanitizedBranches = nonNull.map((branch) => sanitizeGeminiSchema(branch));
    const allObjects = sanitizedBranches.length > 0 && sanitizedBranches.every((b) => b.type === 'object');
    if (allObjects) {
      let merged = sanitizedBranches[0];
      for (let i = 1; i < sanitizedBranches.length; i++) {
        merged = mergeSanitizedSchemas(merged, sanitizedBranches[i]);
      }
      if (typeof schema.description === 'string' && schema.description) merged.description = schema.description;
      return merged;
    }
    const allArrays = sanitizedBranches.length > 0 && sanitizedBranches.every((b) => b.type === 'array');
    if (allArrays) {
      let merged = sanitizedBranches[0];
      for (let i = 1; i < sanitizedBranches.length; i++) {
        merged = mergeSanitizedSchemas(merged, sanitizedBranches[i]);
      }
      if (typeof schema.description === 'string' && schema.description) merged.description = schema.description;
      return merged;
    }
    const fallback = sanitizedBranches[0] ?? { type: 'string' };
    if (typeof schema.description === 'string' && schema.description && !fallback.description) {
      return { ...fallback, description: schema.description };
    }
    return fallback;
  }
  const out = {};
  if (typeof schema.type === 'string') {
    out.type = schema.type;
  } else if (Array.isArray(schema.type)) {
    const nonNullType = schema.type.find((t) => typeof t === 'string' && t !== 'null');
    if (nonNullType) out.type = nonNullType;
  }
  if (typeof schema.description === 'string' && schema.description) {
    out.description = schema.description;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    const stringValues = schema.enum.filter((v) => typeof v === 'string');
    if (stringValues.length > 0) {
      out.enum = stringValues;
      if (!out.type) out.type = 'string';
    } else if (!out.type && schema.enum.every((v) => typeof v === 'number')) {
      out.type = schema.enum.every((v) => Number.isInteger(v)) ? 'integer' : 'number';
    }
  }
  if (typeof schema.format === 'string' && schema.format) {
    // Gemini v1beta 仅接受白名单 format；其余 JSON Schema format（如 uri/email）透传会触发 HTTP 400。
    const allowedFormats = new Set(['enum', 'date-time', 'float', 'double', 'int32', 'int64']);
    if (allowedFormats.has(schema.format)) {
      out.format = schema.format;
    }
  }
  if (schema.items && typeof schema.items === 'object') {
    out.items = sanitizeGeminiSchema(schema.items);
    if (!out.type) out.type = 'array';
  }
  if (schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)) {
    const props = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      props[k] = sanitizeGeminiSchema(v);
    }
    if (Object.keys(props).length > 0) {
      out.properties = props;
      if (Array.isArray(schema.required)) {
        const req = schema.required.filter((r) => typeof r === 'string' && r in props);
        if (req.length > 0) out.required = req;
      }
    }
    if (!out.type) out.type = 'object';
  }
  if (out.type === 'array' && !out.items) {
    out.items = { type: 'string' };
  }
  if (!isRoot && out.type === 'object' && (!out.properties || Object.keys(out.properties).length === 0)) {
    // Gemini v1beta 拒绝嵌套无 properties 的 OBJECT 节点；补一个非必填占位键以允许自由键值对象通过校验。
    out.properties = { _key: { type: 'string', description: 'Optional freeform attribute' } };
  }
  if (!out.type) {
    out.type = 'string';
  }
  return out;
}

function normalizeGeminiFinishReason(finishReason) {
  switch (finishReason) {
    case 'MAX_TOKENS':
      return 'length';
    case 'STOP':
    case 'MALFORMED_FUNCTION_CALL':
    case 'FINISH_REASON_UNSPECIFIED':
    case 'OTHER':
      return 'stop';
    case 'SAFETY':
    case 'RECITATION':
    case 'PROHIBITED_CONTENT':
    case 'BLOCKLIST':
    case 'SPII':
    case 'IMAGE_SAFETY':
      return 'content_filter';
    default:
      return 'stop';
  }
}

function toGeminiPayload(messages, tools, maxTokens) {
  const systemParts = [];
  const contents = [];
  const toolNameByCallId = new Map();
  const pushContent = (role, parts) => {
    if (!parts.length) return;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };
  for (const m of messages) {
    if (m.role === 'system') {
      const text = typeof m.content === 'string' ? m.content : '';
      if (!text) continue;
      if (contents.length === 0) systemParts.push({ text });
      else pushContent('user', [{ text }]);
    } else if (m.role === 'assistant') {
      const parts = [];
      if (typeof m.content === 'string' && m.content) parts.push({ text: m.content });
      if (Array.isArray(m.tool_calls)) {
        const sigMap = m._reasoning_state?.driver === 'gemini' && m._reasoning_state.thought_signatures
          ? m._reasoning_state.thought_signatures
          : null;
        for (const tc of m.tool_calls) {
          const name = tc.function?.name || 'unknown_tool';
          if (tc.id) toolNameByCallId.set(tc.id, name);
          let args = {};
          try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { args = {}; }
          const thoughtSignature = sigMap && tc.id && typeof sigMap[tc.id] === 'string'
            ? sigMap[tc.id]
            : undefined;
          parts.push({
            functionCall: { name, args },
            ...(thoughtSignature ? { thoughtSignature } : {}),
          });
        }
      }
      pushContent('model', parts);
    } else if (m.role === 'tool') {
      const name = toolNameByCallId.get(m.tool_call_id) || 'tool_result';
      pushContent('user', [{ functionResponse: { name, response: { content: m.content ?? '' } } }]);
    } else if (Array.isArray(m.content)) {
      const parts = [];
      for (const part of m.content) {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
          parts.push({ text: part.text });
        } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
          const match = part.image_url.url.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
          if (match) {
            parts.push({ inlineData: { mimeType: match[1].toLowerCase(), data: match[2] } });
          }
        }
      }
      pushContent('user', parts);
    } else {
      const text = typeof m.content === 'string' ? m.content : '';
      if (text) pushContent('user', [{ text }]);
    }
  }
  // Gemini GenerateContent 要求首条对话消息必须为 role === 'user'（奇数历史裁剪可能以 model 开头）。
  if (contents.length > 0 && contents[0].role === 'model') {
    contents.unshift({ role: 'user', parts: [{ text: '[DATA-ONLY session_history continued]' }] });
  }
  const body = { contents };
  if (systemParts.length) body.systemInstruction = { parts: systemParts };
  if (Array.isArray(tools) && tools.length) {
    body.tools = [{
      functionDeclarations: tools.map((t) => {
        const sanitized = sanitizeGeminiSchema(t.function?.parameters ?? { type: 'object' }, true);
        const hasProps = sanitized.type === 'object' && sanitized.properties && Object.keys(sanitized.properties).length > 0;
        return {
          name: t.function?.name,
          description: t.function?.description ?? '',
          // Gemini v1beta 拒绝无参工具传空 properties: {}，零参工具直接省略 parameters。
          ...(hasProps ? { parameters: sanitized } : {}),
        };
      }),
    }];
  }
  const requestedMaxTokens = outputLimit(maxTokens);
  if (requestedMaxTokens !== undefined) {
    body.generationConfig = { maxOutputTokens: requestedMaxTokens };
  }
  return { body, requestedMaxTokens };
}

function safeGeminiUsage(usageMetadata) {
  if (!usageMetadata || typeof usageMetadata !== 'object') return null;
  const count = (v) => Number.isSafeInteger(v) && v >= 0 ? v : null;
  return {
    promptTokens: count(usageMetadata.promptTokenCount),
    completionTokens: count(usageMetadata.candidatesTokenCount),
    totalTokens: count(usageMetadata.totalTokenCount),
    reasoningTokens: count(usageMetadata.thoughtsTokenCount),
    cacheReadTokens: count(usageMetadata.cachedContentTokenCount),
    cacheWriteTokens: null,
  };
}

// Gemini GenerateContent SSE API：请求/tools/inlineData 翻译 + functionCall 流式解析。
async function streamGemini(provider, { model, messages, apiKey, maxTokens, tools }, res, { signal, onStage, ttfbTimeoutMs, idleTimeoutMs }) {
  const descriptor = getModelDescriptor(provider.id, model);
  const effectiveIdleTimeoutMs = idleTimeoutMs
    ?? (descriptor?.limits?.streamIdleDeadlineSecs ? descriptor.limits.streamIdleDeadlineSecs * 1000 : undefined);
  const { body, requestedMaxTokens } = toGeminiPayload(messages, tools, maxTokens);
  const endpoint = provider.url.includes(':streamGenerateContent') || provider.url.includes('example.invalid')
    ? provider.url
    : `${provider.url.replace(/\/$/, '')}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  onStage?.('upstream_request_configured', { requestedMaxTokens: requestedMaxTokens ?? null });
  const resp = await fetchUpstream(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal,
  }, { signal, onStage, ttfbTimeoutMs });
  onStage?.('upstream_headers', { status: resp.status });
  if (!resp.ok) {
    await emitUpstreamHttpError(resp, res, onStage);
    return;
  }
  const toolCalls = [];
  const thoughtSignatures = {};
  const startedAt = performance.now();
  let lastReasoningProgressAt = -5000;
  const contentHash = createHash('sha256');
  let contentBytes = 0;
  let contentDeltaCount = 0;
  let finishReason = null;
  let usage = null;
  let streamComplete = false;
  try {
    await pumpProviderSse(resp, (json) => {
      if (json.usageMetadata) usage = safeGeminiUsage(json.usageMetadata);
      const candidate = json.candidates?.[0];
      if (!candidate) return;
      const parts = candidate.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (part.thought === true) {
            // Gemini 2.5 Pro 内部思考片段绝不泄漏到用户可见正文，按 5s 节流发射内容无关进度心跳。
            const elapsedMs = Math.round(performance.now() - startedAt);
            if (elapsedMs - lastReasoningProgressAt >= 5000) {
              lastReasoningProgressAt = elapsedMs;
              sse(res, 'progress', { phase: 'reasoning' });
            }
          } else if (typeof part.text === 'string' && part.text) {
            contentHash.update(part.text);
            contentBytes += Buffer.byteLength(part.text);
            contentDeltaCount++;
            sse(res, 'chunk', { text: part.text });
          } else if (part.functionCall && typeof part.functionCall.name === 'string') {
            // 使用跨轮唯一 UUID 后缀，避免多轮工具循环第 2 轮重复 gemini-call-1 触发 AG_MODEL_TOOL_ID_INVALID。
            const callId = `gemini-call-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
            toolCalls.push({
              id: callId,
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            });
            if (typeof part.thoughtSignature === 'string' && part.thoughtSignature) {
              thoughtSignatures[callId] = part.thoughtSignature;
            }
          }
        }
      }
      if (candidate.finishReason) {
        finishReason = candidate.finishReason;
        streamComplete = true;
      }
    }, onStage, { idleTimeoutMs: effectiveIdleTimeoutMs, signal });
    // 仅在显式合法完成终态下释放 tool_calls，避免无 finishReason 截断 EOF 或 MAX_TOKENS/SAFETY 放行残缺调用。
    const canReleaseTools = toolCalls.length > 0
      && (finishReason === 'STOP' || finishReason === 'FINISH_REASON_UNSPECIFIED');
    if (canReleaseTools) {
      toolCalls.forEach((call, index) => onStage?.('upstream_tool_arguments_complete', toolArgumentsObservation(call, index)));
      const reasoningState = Object.keys(thoughtSignatures).length > 0
        ? { driver: 'gemini', thought_signatures: thoughtSignatures }
        : null;
      sse(res, 'tool_calls', {
        tool_calls: toolCalls,
        argument_proofs: toolCalls.map(toolArgumentsObservation),
        ...(usage ? { usage } : {}),
        ...(reasoningState ? { reasoning_state: reasoningState } : {}),
      });
    } else if (finishReason) {
      const normalizedStop = normalizeGeminiFinishReason(finishReason);
      const proof = { textUtf8Bytes: contentBytes, textSha256: contentHash.copy().digest('hex'), contentDeltaCount };
      const accounting = { requestedMaxTokens: requestedMaxTokens ?? null, usage, pendingToolArguments: [] };
      onStage?.('upstream_completion_observed', { stopReason: normalizedStop, ...proof, ...accounting });
      sse(res, 'done', { stop_reason: normalizedStop, text_proof: proof, completion_observation: accounting });
    }
  } finally {
    onStage?.('upstream_capacity_summary', { requestedMaxTokens: requestedMaxTokens ?? null, usage, pendingToolArguments: [] });
    onStage?.('upstream_text_fingerprint', { textUtf8Bytes: contentBytes, textSha256: contentHash.digest('hex'), streamComplete });
  }
}

/** Adapter V2 可插拔 Provider 驱动注册表（SPI）：按 driver 名称分派，支持增量注册新协议驱动。 */
export const DRIVER_REGISTRY = new Map([
  ['openai-chat', { stream: streamOpenAiCompat }],
  ['openai-compat', { stream: streamOpenAiCompat }],
  ['anthropic', { stream: streamAnthropic }],
  ['deepseek-messages', { stream: streamDeepSeekMessages }],
  ['gemini', { stream: streamGemini }],
]);

export function registerProviderDriver(driverName, adapter) {
  if (typeof driverName !== 'string' || !driverName.trim() || typeof adapter?.stream !== 'function') {
    throw new Error('registerProviderDriver requires (driverName, { stream })');
  }
  DRIVER_REGISTRY.set(driverName.trim(), adapter);
}

function resolveProviderDriver(provider, model) {
  const descriptor = getModelDescriptor(provider?.id, model);
  const driverName = provider?.driver
    ?? descriptor?.driver
    ?? (provider?.kind === 'anthropic' ? 'anthropic' : provider?.kind === 'gemini' ? 'gemini' : 'openai-chat');
  const driver = DRIVER_REGISTRY.get(driverName);
  if (!driver) {
    const err = new Error(`Unsupported provider driver: ${driverName}`);
    err.code = 'GW_DRIVER_UNSUPPORTED';
    throw err;
  }
  return driver;
}

/** 按可插拔驱动注册表路由到对应适配器，输出归一化 SSE。 */
export async function streamProvider(provider, args, res, options = {}) {
  const driver = resolveProviderDriver(provider, args?.model);
  await driver.stream(provider, args, res, options);
}

const DEFAULT_BYOK_PROBE_MODELS = {
  deepseek: 'deepseek-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-2.0-flash',
};

const PROBE_CAPABILITY_TTL_SECS = 7 * 24 * 3600;

/**
 * BR-AG-DATA-019 · L2 视觉能力探针（两级真值，绝不凭 HTTP 200 判 supported）：
 * 1) 上游目录真值：`GET /models` 的 `input_modalities`（DeepSeek 实测可用）；
 * 2) 主动探针：同一问题分别发「纯文本基线」与「带 512×512 特征图」两次请求，
 *    比较 prompt token 增量——视觉模型会为特征图计费数百 token，
 *    「静默丢图」的纯文本模型增量≈0（实测 deepseek-v4-pro 仅 +5）。
 * 明确拒绝图片/多模态（400/422）→ unsupported；鉴权/限流/超时/网络/5xx → unknown。
 */
function catalogHeaders(provider, apiKey) {
  if (provider.kind === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
  if (provider.kind === 'gemini') return { 'x-goog-api-key': apiKey };
  return { Authorization: `Bearer ${apiKey}` };
}

async function readCatalogVision(provider, apiKey, model, fetchImpl) {
  if (!provider.modelsUrl) return null;
  try {
    const resp = await fetchImpl(provider.modelsUrl, { method: 'GET', headers: catalogHeaders(provider, apiKey) });
    if (!resp.ok) return null;
    const payload = await resp.json();
    const entries = Array.isArray(payload?.data) ? payload.data
      : Array.isArray(payload?.models) ? payload.models : [];
    const entry = entries.find((item) => item && item.id === model);
    const modalities = entry?.input_modalities;
    if (!Array.isArray(modalities)) return null;
    return { vision: modalities.includes('image') ? 'supported' : 'unsupported', modalities };
  } catch {
    return null;
  }
}

function visionProbeRequest(provider, apiKey, model, withImage) {
  const headers = { 'Content-Type': 'application/json', ...catalogHeaders(provider, apiKey) };
  const imageBase64 = withImage ? probeVisionImage() : null;
  if (provider.kind === 'anthropic') {
    return {
      url: provider.url,
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 1,
        // DeepSeek 默认开启思考：探针关闭思考，让增量只反映图片本身。
        ...(provider.id === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'ok' },
            ...(withImage ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageBase64 } }] : []),
          ],
        }],
      }),
    };
  }
  if (provider.kind === 'gemini') {
    return {
      url: `${provider.url}/${encodeURIComponent(model)}:generateContent`,
      headers,
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { text: 'ok' },
            ...(withImage ? [{ inlineData: { mimeType: 'image/png', data: imageBase64 } }] : []),
          ],
        }],
        generationConfig: { maxOutputTokens: 1 },
      }),
    };
  }
  return {
    url: provider.url,
    headers,
    body: JSON.stringify({
      model,
      max_tokens: 1,
      stream: false,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'ok' },
          ...(withImage ? [{ type: 'image_url', image_url: { url: `data:image/png;base64,${imageBase64}` } }] : []),
        ],
      }],
    }),
  };
}

function probePromptTokens(payload) {
  const usage = payload?.usage ?? payload?.usageMetadata;
  if (!usage || typeof usage !== 'object') return null;
  if (Number.isSafeInteger(usage.prompt_tokens)) return usage.prompt_tokens;
  if (Number.isSafeInteger(usage.input_tokens)) {
    return usage.input_tokens
      + (Number.isSafeInteger(usage.cache_read_input_tokens) ? usage.cache_read_input_tokens : 0)
      + (Number.isSafeInteger(usage.cache_creation_input_tokens) ? usage.cache_creation_input_tokens : 0);
  }
  if (Number.isSafeInteger(usage.promptTokenCount)) return usage.promptTokenCount;
  return null;
}

export async function probeModelCapabilities(providerName, apiKey, requestedModel, fetchImpl = fetch) {
  const provider = PROVIDERS[providerName];
  const model = (typeof requestedModel === 'string' && requestedModel.trim())
    ? requestedModel.trim()
    : (DEFAULT_BYOK_PROBE_MODELS[providerName] || 'deepseek-flash');
  const verifiedAt = new Date().toISOString();
  if (!provider) {
    return {
      provider: providerName,
      model,
      vision: 'unknown',
      source: 'active_probe',
      verifiedAt,
      ttlSecs: PROBE_CAPABILITY_TTL_SECS,
      latencyMs: 0,
      message: `不支持的服务商：${providerName}`,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const startedAt = Date.now();
  const latency = () => Math.max(1, Date.now() - startedAt);
  const verdict = (vision, source, message, ttlSecs) => ({
    provider: provider.id,
    model,
    vision,
    source,
    verifiedAt,
    ttlSecs,
    latencyMs: latency(),
    message,
  });
  try {
    // 1) 目录真值优先：上游声明的 input_modalities 是权威事实。
    const catalog = await readCatalogVision(provider, apiKey, model, fetchImpl);
    if (catalog) {
      return verdict(
        catalog.vision,
        'catalog',
        catalog.vision === 'supported'
          ? `上游目录声明 input_modalities 含 image（${catalog.modalities.join('/')}）`
          : `上游目录声明该模型仅支持 ${catalog.modalities.join('/')}，不含 image`,
        PROBE_CAPABILITY_TTL_SECS,
      );
    }
    // 2) 主动探针：带图请求相对纯文本基线的 prompt token 增量。
    const call = async (withImage) => {
      const request = visionProbeRequest(provider, apiKey, model, withImage);
      const resp = await fetchImpl(request.url, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
      });
      if (!resp.ok) {
        const rawBody = await readBoundedErrorBody(resp);
        return {
          ok: false,
          status: resp.status,
          modalityRejected: isUnsupportedModalityError(resp.status, rawBody),
          tokens: null,
        };
      }
      let payload = null;
      try { payload = await resp.json(); } catch { payload = null; }
      return { ok: true, status: resp.status, modalityRejected: false, tokens: probePromptTokens(payload) };
    };
    const baseline = await call(false);
    if (!baseline.ok) {
      return verdict('unknown', 'active_probe', `纯文本基线请求失败（HTTP ${baseline.status}），保持 unknown`, 300);
    }
    const withImage = await call(true);
    if (!withImage.ok) {
      return withImage.modalityRejected
        ? verdict('unsupported', 'active_probe', `模型明确拒绝图片输入（HTTP ${withImage.status}）`, PROBE_CAPABILITY_TTL_SECS)
        : verdict('unknown', 'active_probe', `带图请求失败（HTTP ${withImage.status}），保持 unknown`, 300);
    }
    if (baseline.tokens === null || withImage.tokens === null) {
      return verdict('unknown', 'active_probe', '上游未返回用量，无法区分「支持视觉」与「静默丢图」', 300);
    }
    const delta = withImage.tokens - baseline.tokens;
    if (delta >= VISION_PROBE_MIN_SUPPORTED_DELTA) {
      return verdict('supported', 'active_probe', `带图请求 prompt tokens +${delta}，视觉能力实测通过`, PROBE_CAPABILITY_TTL_SECS);
    }
    if (delta <= VISION_PROBE_MAX_SILENT_DROP_DELTA) {
      return verdict('unsupported', 'active_probe', `带图请求 prompt tokens 仅 +${delta}，判定为静默丢弃图片`, PROBE_CAPABILITY_TTL_SECS);
    }
    return verdict('unknown', 'active_probe', `带图请求 prompt tokens +${delta}，处于灰区，保持 unknown`, 300);
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return verdict('unknown', 'active_probe', isTimeout ? '视觉能力探测超时，保持 unknown' : '网络异常，无法探测视觉能力', 300);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * AE-FOLLOWUP-02 · 脱敏真实连通性探活：使用网关已代持的 BYOK 密钥向目标服务商发起极轻量 1-token 鉴权探测。
 * 绝不回显密钥，绝不将原始密钥写入错误文本或日志；失败返回明确脱敏 errorCode。
 */
export async function probeByokConnection(providerName, apiKey, requestedModel, fetchImpl = fetch) {
  const provider = PROVIDERS[providerName];
  if (!provider) {
    return {
      reachable: false,
      provider: providerName,
      model: requestedModel || null,
      latencyMs: 0,
      errorCode: 'UNSUPPORTED_PROVIDER',
      message: `不支持的服务商：${providerName}`,
    };
  }
  const model = (typeof requestedModel === 'string' && requestedModel.trim())
    ? requestedModel.trim()
    : (DEFAULT_BYOK_PROBE_MODELS[provider.id] || 'deepseek-chat');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  const startedAt = Date.now();
  try {
    let url = provider.url;
    let headers = { 'Content-Type': 'application/json' };
    let body;
    if (provider.kind === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01';
      if (provider.id === 'deepseek') {
        // DeepSeek Messages 端点支持 Authorization: Bearer（与 x-api-key 等价）；
        // 管理端健康探测要求复用环境密钥时以 Bearer 发起只读探测。
        headers.Authorization = `Bearer ${apiKey}`;
      } else {
        headers['x-api-key'] = apiKey;
      }
      body = JSON.stringify({
        model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'hi' }],
      });
    } else if (provider.kind === 'gemini') {
      url = `${provider.url}/${encodeURIComponent(model)}:generateContent`;
      headers['x-goog-api-key'] = apiKey;
      body = JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: { maxOutputTokens: 1 },
      });
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
      body = JSON.stringify({
        model,
        max_tokens: 1,
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      });
    }

    const resp = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (resp.ok) {
      return {
        reachable: true,
        provider: provider.id,
        model,
        latencyMs,
        errorCode: null,
        message: '连通性验证通过',
      };
    }
    const status = resp.status;
    if (status === 401 || status === 403) {
      return {
        reachable: false,
        provider: provider.id,
        model,
        latencyMs,
        errorCode: 'INVALID_API_KEY',
        message: '密钥无效、已过期，或与当前选择的服务商不匹配',
      };
    }
    if (status === 402 || status === 429) {
      return {
        reachable: false,
        provider: provider.id,
        model,
        latencyMs,
        errorCode: 'QUOTA_EXCEEDED',
        message: '账号额度不足或触发服务商限流',
      };
    }
    if (status === 404 || status === 400) {
      return {
        reachable: false,
        provider: provider.id,
        model,
        latencyMs,
        errorCode: 'MODEL_OR_REQUEST_REJECTED',
        message: `模型「${model}」不可用或请求被服务商拒绝（HTTP ${status}）`,
      };
    }
    return {
      reachable: false,
      provider: provider.id,
      model,
      latencyMs,
      errorCode: 'UPSTREAM_HTTP_ERROR',
      message: `上游服务商返回异常状态（HTTP ${status}）`,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const isTimeout = err?.name === 'AbortError';
    return {
      reachable: false,
      provider: provider.id,
      model,
      latencyMs,
      errorCode: isTimeout ? 'NETWORK_TIMEOUT' : 'NETWORK_UNREACHABLE',
      message: isTimeout ? '连接上游服务商超时，请检查网络或代理设置' : '无法连接到上游服务商，请检查网络环境',
    };
  } finally {
    clearTimeout(timer);
  }
}
