import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, buildQuery } from './client';
import { clearToken, saveToken, setUnauthorizedHandler } from '../auth/session';

function mockResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

function lastInit(fetchMock: ReturnType<typeof vi.fn>): RequestInit {
  const call = fetchMock.mock.calls.at(-1) as unknown as [unknown, RequestInit | undefined];
  return call[1] ?? {};
}

describe('apiRequest', () => {
  afterEach(() => {
    clearToken();
    setUnauthorizedHandler(null);
  });

  it('自动附加 Authorization: Bearer 与 JSON Content-Type', async () => {
    saveToken('admin-token-123');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(mockResponse({ ok: true }));

    await apiRequest('/admin/v1/plans', {
      method: 'POST',
      body: { name: 'Pro' },
      fetchImpl: fetchMock,
    });

    const init = lastInit(fetchMock);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer admin-token-123');
    expect(headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ name: 'Pro' }));
    expect(fetchMock.mock.calls[0][0]).toBe('/admin/v1/plans');
  });

  it('显式 token:null（如 /health、登录探测）不携带 Authorization', async () => {
    saveToken('should-not-leak');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(mockResponse({ ok: true }));

    await apiRequest('/health', { token: null, fetchImpl: fetchMock });

    const headers = lastInit(fetchMock).headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('解析契约错误体 { error, message, details } 为 ApiError', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      mockResponse(
        {
          error: 'GW_ADMIN_PLAN_EXISTS',
          message: '套餐已存在',
          details: { plan_id: 'pro' },
        },
        409,
      ),
    );

    await expect(apiRequest('/admin/v1/plans', { fetchImpl: fetchMock })).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'GW_ADMIN_PLAN_EXISTS',
      message: '套餐已存在',
      details: { plan_id: 'pro' },
    });
  });

  it('401 触发全局 unauthorized handler；handleUnauthorized:false 时不触发', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    const unauthorized = mockResponse({ error: 'GW_ADMIN_UNAUTHORIZED', message: 'invalid' }, 401);

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(unauthorized);
    await expect(apiRequest('/admin/v1/me', { fetchImpl: fetchMock })).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);

    const loginFetch = vi.fn<typeof fetch>().mockResolvedValue(unauthorized);
    await expect(
      apiRequest('/admin/v1/me', { token: 'bad', handleUnauthorized: false, fetchImpl: loginFetch }),
    ).rejects.toMatchObject({ code: 'GW_ADMIN_UNAUTHORIZED' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('非 JSON 错误响应回退为 GW_CLIENT_HTTP_<status>', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => '<html>bad gateway</html>',
    } as Response);

    await expect(apiRequest('/admin/v1/me', { fetchImpl: fetchMock })).rejects.toMatchObject({
      code: 'GW_CLIENT_HTTP_502',
      status: 502,
    });
  });

  it('网络失败与超时分别映射为 GW_CLIENT_NETWORK / GW_CLIENT_TIMEOUT', async () => {
    const network = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    await expect(apiRequest('/admin/v1/me', { fetchImpl: network })).rejects.toMatchObject({
      code: 'GW_CLIENT_NETWORK',
      status: 0,
    });

    const timeout = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('aborted', 'AbortError'));
    await expect(apiRequest('/admin/v1/me', { fetchImpl: timeout })).rejects.toMatchObject({
      code: 'GW_CLIENT_TIMEOUT',
      status: 0,
    });
  });
});

describe('buildQuery', () => {
  it('跳过空值并保留契约字段名', () => {
    expect(
      buildQuery({
        page: 2,
        page_size: 50,
        search: '',
        status: undefined,
        plan: null,
        provider: 'deepseek',
      }),
    ).toBe('?page=2&page_size=50&provider=deepseek');
    expect(buildQuery({ search: 'a b&c' })).toBe('?search=a+b%26c');
    expect(buildQuery({})).toBe('');
  });
});
