import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from './App';
import { AuthProvider } from './auth/AuthProvider';
import { ToastProvider } from './components/ToastProvider';

const NOW = '2026-12-05T11:00:00.000Z';
const TOKENS = {
  prompt_tokens: 0,
  completion_tokens: 0,
  total_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  reasoning_tokens: 0,
};

const ME = {
  actor: { id: 'env:test', name: 'Bootstrap Test', role: 'super_admin', source: 'bootstrap' },
  capabilities: [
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
  ],
  roles: [],
  gateway_build: 'abcdef0123456789',
  server_time: NOW,
};

const DASHBOARD = {
  generated_at: NOW,
  gateway: {
    build_hash: 'abcdef0123456789',
    node_version: 'v23.11.0',
    uptime_seconds: 1,
    memory: { rss_mb: 1, heap_used_mb: 1, heap_total_mb: 1 },
  },
  users: { total: 0, active_24h: 0, active_7d: 0, restricted: 0, new_24h: 0 },
  sessions: { active: 0, total: 0 },
  calls: {
    last_24h: 0,
    last_7d: 0,
    completed_24h: 0,
    errors_24h: 0,
    error_rate_24h: null,
    trend_24h: [{ hour: NOW, calls: 0, tokens: 0 }],
    trend_7d: [{ date: '2026-12-05', calls: 0, tokens: 0 }],
  },
  tokens: { last_24h: TOKENS, last_7d: TOKENS },
  cost: {
    currency: 'USD',
    estimated_24h_usd: 0,
    estimated_7d_usd: 0,
    pricing_version: 'v1',
    pricing_note: 'note',
    by_model_7d: [],
  },
  providers: [],
  log: {
    files: 1,
    malformed_lines: 0,
    ignored_lines: 0,
    partial_tail: 0,
    missing_files: 0,
    truncated: false,
  },
  sources: {},
};

function jsonResponse(data: unknown): Response {
  return { ok: true, status: 200, text: async () => JSON.stringify(data) } as Response;
}

beforeEach(() => {
  window.location.hash = '';
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.location.hash = '';
  sessionStorage.clear();
});

describe('App 登录门禁与会话生命周期', () => {
  it('输入令牌 → /me 校验 → 保存 sessionStorage → 驾驶舱；登出清空令牌', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/v1/me')) return jsonResponse(ME);
      if (url.includes('/health')) {
        return jsonResponse({ ok: true, dev: true, providers: [], gatewayBuild: 'abcdef0123456789' });
      }
      if (url.includes('/admin/v1/dashboard/overview')) return jsonResponse(DASHBOARD);
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ToastProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ToastProvider>,
    );

    expect(await screen.findByRole('heading', { name: '管理员登录' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('管理员令牌'), { target: { value: 'test-admin-token' } });
    fireEvent.click(screen.getByRole('button', { name: '登录管理端' }));

    await waitFor(() => expect(screen.getAllByRole('heading', { name: '运营驾驶舱' }).length).toBeGreaterThan(0));
    expect(await screen.findByText('24h 调用')).toBeInTheDocument();
    expect(sessionStorage.getItem('binder.admin.token')).toBe('test-admin-token');

    fireEvent.click(screen.getByRole('button', { name: '登出' }));
    expect(await screen.findByRole('heading', { name: '管理员登录' })).toBeInTheDocument();
    expect(sessionStorage.getItem('binder.admin.token')).toBeNull();
  });
});
