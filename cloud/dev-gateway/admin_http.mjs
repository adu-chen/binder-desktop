// ADMIN-HTTP 模块（W-07 管理端第一阶段）：管理端共享的 HTTP/校验/密钥就绪态工具。
// 只做协议与参数层，不含业务规则；错误统一为 { error, message, details? } 且不回显内部异常文本。

export const ADMIN_MAX_BODY_BYTES = 1 * 1024 * 1024;
export const TELEMETRY_MAX_BODY_BYTES = 64 * 1024;

export class AdminError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'AdminError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function sendJson(res, status, body) {
  if (!res || res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

export function sendError(res, status, code, message, details = undefined) {
  const body = { error: code, message };
  if (details !== undefined) body.details = details;
  sendJson(res, status, body);
}

/** 读取 JSON 请求体；空体 → {}；超限 413；坏 JSON 400。 */
export async function readJsonBody(req, {
  maxBytes = ADMIN_MAX_BODY_BYTES,
  emptyCode = 'GW_ADMIN_INVALID_JSON',
  tooLargeCode = 'GW_ADMIN_PAYLOAD_TOO_LARGE',
} = {}) {
  const chunks = [];
  let total = 0;
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') {
    throw new AdminError(400, emptyCode, '请求体不可读');
  }
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new AdminError(413, tooLargeCode, `请求体超过 ${maxBytes} 字节上限`);
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AdminError(400, emptyCode, '请求体不是合法 JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '请求体必须是 JSON 对象');
  }
  return parsed;
}

export function parsePagination(searchParams, { defaultPageSize = 20, maxPageSize = 100 } = {}) {
  const rawPage = searchParams.get('page');
  const rawSize = searchParams.get('page_size');
  const page = rawPage === null || rawPage === '' ? 1 : Number(rawPage);
  const pageSize = rawSize === null || rawSize === '' ? defaultPageSize : Number(rawSize);
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'page 必须是 ≥1 的整数', { field: 'page' });
  }
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `page_size 必须是 1..${maxPageSize} 的整数`, {
      field: 'page_size',
    });
  }
  return { page, pageSize };
}

export function stringParam(searchParams, name, { maxLength = 200 } = {}) {
  const value = searchParams.get(name);
  if (value === null) return '';
  if (value.length > maxLength) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${name} 长度超过 ${maxLength}`, { field: name });
  }
  return value.trim();
}

export function isoParam(searchParams, name) {
  const raw = stringParam(searchParams, name, { maxLength: 64 });
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${name} 必须是 ISO 时间`, { field: name });
  }
  return new Date(ms).toISOString();
}

/** 时间窗口：默认最近 N 天，最大跨度 366 天；from < to。 */
export function parseTimeRange(searchParams, { now = Date.now(), defaultDays = 7, maxDays = 366 } = {}) {
  const to = isoParam(searchParams, 'to') ?? new Date(now).toISOString();
  const from = isoParam(searchParams, 'from') ?? new Date(Date.parse(to) - defaultDays * 24 * 3600 * 1000).toISOString();
  const span = Date.parse(to) - Date.parse(from);
  if (!(span > 0)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'from 必须早于 to', { field: 'from' });
  }
  if (span > maxDays * 24 * 3600 * 1000) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `时间跨度不能超过 ${maxDays} 天`, { field: 'from' });
  }
  return { from, to };
}

// ── 字段校验（缺失与 null 区分；undefined 视为未提供） ──────────────────────────

export function optionalString(body, field, { min = 0, max = 200, nullable = false, pattern = null } = {}) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (value === null) {
    if (nullable) return null;
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 不能为 null`, { field });
  }
  if (typeof value !== 'string') {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是字符串`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 长度必须是 ${min}..${max}`, { field });
  }
  if (pattern && !pattern.test(trimmed)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 格式不合法`, { field });
  }
  return trimmed;
}

export function requiredString(body, field, options = {}) {
  const value = optionalString(body, field, { min: 1, ...options });
  if (value === undefined || value === null || value === '') {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `缺少 ${field}`, { field });
  }
  return value;
}

export function optionalInteger(body, field, { min = 0, max = Number.MAX_SAFE_INTEGER, nullable = false } = {}) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (value === null) {
    if (nullable) return null;
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 不能为 null`, { field });
  }
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是 ${min}..${max} 的整数`, { field });
  }
  return value;
}

export function optionalNumber(body, field, { min = -Number.MAX_VALUE, max = Number.MAX_VALUE } = {}) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是 ${min}..${max} 的数值`, { field });
  }
  return value;
}

export function optionalBoolean(body, field) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (typeof value !== 'boolean') {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是布尔值`, { field });
  }
  return value;
}

export function optionalEnum(body, field, allowed, { nullable = false } = {}) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (value === null) {
    if (nullable) return null;
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 不能为 null`, { field });
  }
  if (!allowed.includes(value)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是 ${allowed.join('|')}`, { field });
  }
  return value;
}

export function optionalIso(body, field, { nullable = false } = {}) {
  if (!(field in body)) return undefined;
  const value = body[field];
  if (value === null) {
    if (nullable) return null;
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 不能为 null`, { field });
  }
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `${field} 必须是 ISO 时间`, { field });
  }
  return new Date(Date.parse(value)).toISOString();
}

/** 用户标识：沿用网关 `u_<email>` / `u_dev` 形态，限制长度与控制字符。 */
export function validateUserId(value) {
  if (typeof value !== 'string') {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'userId 必须是字符串', { field: 'userId' });
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', 'userId 不合法', { field: 'userId' });
  }
  return trimmed;
}

// ── Provider 环境密钥就绪态（只返回布尔/字符，绝不回显值） ─────────────────────

export function providerEnvKey(provider, env = process.env) {
  const raw = env?.[`GW_${String(provider).toUpperCase()}_KEY`];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

export function isProviderEnvKeyConfigured(provider, env = process.env) {
  return providerEnvKey(provider, env) !== null;
}

export function isoNow(now = Date.now()) {
  return new Date(now).toISOString();
}
