import { getToken, notifyUnauthorized } from '../auth/session';
import type { ApiErrorPayload } from './types';

export type FetchImpl = typeof fetch;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** undefined = 使用当前会话令牌；null = 显式匿名（如登录前探测）。 */
  token?: string | null;
  timeoutMs?: number;
  handleUnauthorized?: boolean;
  fetchImpl?: FetchImpl;
}

/** 契约错误码 + 网络/超时本地码。 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

function isErrorPayload(value: unknown): value is ApiErrorPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.error === 'string' && typeof candidate.message === 'string';
}

function fallbackMessage(status: number): string {
  return `请求失败（HTTP ${status}）`;
}

/**
 * 统一 API 请求：
 * - 自动附加 Authorization: Bearer <token>（除非显式 token:null）。
 * - 非 2xx 解析 { error, message, details } 为 ApiError（契约 §1.4）。
 * - 401 触发全局 unauthorized handler（登录探测可关闭）。
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    timeoutMs = 15_000,
    handleUnauthorized = true,
  } = options;
  const token = options.token === undefined ? getToken() : options.token;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new ApiError(0, 'GW_CLIENT_NETWORK', '当前环境不支持 fetch，无法连接网关');
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    throw new ApiError(
      0,
      aborted ? 'GW_CLIENT_TIMEOUT' : 'GW_CLIENT_NETWORK',
      aborted
        ? '请求超时：网关未在预期时间内响应，请检查 dev-gateway 是否在线'
        : '无法连接网关（请确认 dev-gateway 运行在 127.0.0.1:8787，且 Vite 代理已启动）',
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (isErrorPayload(payload)) {
      const error = new ApiError(response.status, payload.error, payload.message, payload.details);
      if (response.status === 401 && handleUnauthorized) notifyUnauthorized();
      throw error;
    }
    if (response.status === 401 && handleUnauthorized) notifyUnauthorized();
    throw new ApiError(
      response.status,
      `GW_CLIENT_HTTP_${response.status}`,
      fallbackMessage(response.status),
    );
  }

  return payload as T;
}

/** 构造查询串：跳过 undefined/null/空字符串，保持契约字段名。 */
export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}
