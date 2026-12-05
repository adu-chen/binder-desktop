import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { AuthProvider } from '../auth/AuthProvider';
import { CAPABILITIES } from '../auth/permissions';
import { ToastProvider } from '../components/ToastProvider';
import type { Capability, MeResponse } from '../api/types';
import { OverviewPage } from './OverviewPage';
import { UsersPage } from './UsersPage';
import { PlansPage } from './PlansPage';
import { ModelsPage } from './ModelsPage';
import { TracesPage } from './TracesPage';
import { UsagePage } from './UsagePage';
import { TelemetryPage } from './TelemetryPage';
import { RbacPage } from './RbacPage';

const NOW = '2026-12-05T11:00:00.000Z';
const TOKENS = {
  prompt_tokens: 0,
  completion_tokens: 0,
  total_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  reasoning_tokens: 0,
};

const RESPONSES: Array<[string, unknown]> = [
  [
    '/admin/v1/dashboard/overview',
    {
      generated_at: NOW,
      gateway: {
        build_hash: 'abcdef0123456789',
        node_version: 'v23.11.0',
        uptime_seconds: 10,
        memory: { rss_mb: 80, heap_used_mb: 10, heap_total_mb: 20 },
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
      providers: [
        {
          provider: 'deepseek',
          calls_24h: 0,
          errors_24h: 0,
          success_rate: null,
          avg_latency_ms: null,
          env_key_configured: false,
        },
      ],
      log: {
        files: 1,
        malformed_lines: 0,
        ignored_lines: 0,
        partial_tail: 0,
        missing_files: 0,
        truncated: false,
      },
      sources: {},
    },
  ],
  ['/admin/v1/users', { items: [], total: 0, page: 1, page_size: 20, total_pages: 0 }],
  ['/admin/v1/plans', { plans: [] }],
  ['/admin/v1/models', { models: [], generated_at: NOW, note: 'policy' }],
  [
    '/admin/v1/traces',
    {
      items: [],
      total: 0,
      page: 1,
      page_size: 50,
      total_pages: 0,
      filters: {
        user_id: null,
        turn_id: null,
        request_id: null,
        provider: null,
        status: null,
        since: null,
        until: null,
      },
      log: {
        files: 1,
        lines: 0,
        parsed: 0,
        malformed_lines: 0,
        ignored_lines: 0,
        partial_tail: 0,
        missing_files: 0,
        truncated: false,
      },
    },
  ],
  [
    '/admin/v1/usage/analytics',
    {
      range: { from: NOW, to: NOW },
      filters: { user_id: null, provider: null },
      totals: { ...TOKENS, calls: 0, gateway_calls: 0, gateway_errors: 0 },
      daily: [],
      by_provider: [],
      by_model: [],
      cost: { currency: 'USD', estimated_usd: 0, pricing_version: 'v1', pricing_note: 'note' },
      log: { malformed_lines: 0, ignored_lines: 0, partial_tail: 0, truncated: false },
      sources: {},
    },
  ],
  [
    '/admin/v1/telemetry/summary',
    {
      range: { from: NOW, to: NOW },
      filters: { event_type: '', platform: '', app_version: '', user_id: '' },
      totals: { events: 0, error_events: 0, error_rate: null, avg_duration_ms: null },
      by_event_type: [],
      by_platform: [],
      by_app_version: [],
      recent_errors: [],
    },
  ],
  ['/admin/v1/admins', { items: [], total: 0, page: 1, page_size: 20, total_pages: 0 }],
];

function jsonResponse(data: unknown): Response {
  return { ok: true, status: 200, text: async () => JSON.stringify(data) } as Response;
}

function installFetchMock(): void {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [suffix, payload] of RESPONSES) {
      if (url.includes(suffix)) return jsonResponse(payload);
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
}

function makeMe(capabilities: Capability[]): MeResponse {
  return {
    actor: { id: 'env:test', name: 'Test Admin', role: 'super_admin', source: 'bootstrap' },
    capabilities,
    roles: [],
    gateway_build: 'abcdef0123456789',
    server_time: NOW,
  };
}

function renderPage(page: ReactElement, capabilities: Capability[] = [...CAPABILITIES]): void {
  render(
    <ToastProvider>
      <AuthProvider initialMe={makeMe(capabilities)}>{page}</AuthProvider>
    </ToastProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('8 大模块页面挂载冒烟（mock fetch，不做业务 mock）', () => {
  it('OverviewPage 渲染 KPI', async () => {
    installFetchMock();
    renderPage(<OverviewPage />);
    expect(await screen.findByText('24h 调用')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '运营驾驶舱' })).toBeInTheDocument();
  });

  it('UsersPage 空列表与筛选区', async () => {
    installFetchMock();
    renderPage(<UsersPage />);
    expect(await screen.findByText('没有匹配的用户')).toBeInTheDocument();
    expect(screen.getByLabelText('搜索 userId')).toBeInTheDocument();
  });

  it('PlansPage 空套餐与 override 表单', async () => {
    installFetchMock();
    renderPage(<PlansPage />);
    expect(await screen.findByText('暂无套餐')).toBeInTheDocument();
    expect(screen.getByText('用户级 Override')).toBeInTheDocument();
  });

  it('PlansPage 对 auditor 禁用写按钮', async () => {
    installFetchMock();
    const auditorCaps: Capability[] = ['plans:read', 'users:read', 'audit:read'];
    renderPage(<PlansPage />, auditorCaps);
    expect(await screen.findByText('暂无套餐')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建套餐' })).toBeDisabled();
  });

  it('ModelsPage 渲染 Provider 探测区与空目录', async () => {
    installFetchMock();
    renderPage(<ModelsPage />);
    expect(await screen.findByText('Provider 连通性探测')).toBeInTheDocument();
    expect(screen.getByText('没有匹配的模型')).toBeInTheDocument();
  });

  it('TracesPage 渲染日志健康与空流水', async () => {
    installFetchMock();
    renderPage(<TracesPage />);
    expect(await screen.findByText('没有匹配的调用记录')).toBeInTheDocument();
    expect(screen.getByText('日志健康')).toBeInTheDocument();
  });

  it('UsagePage 渲染用量与成本区块', async () => {
    installFetchMock();
    renderPage(<UsagePage />);
    expect(await screen.findByText('按日细分')).toBeInTheDocument();
    expect(screen.getByText('成本口径')).toBeInTheDocument();
  });

  it('TelemetryPage 渲染端侧事件聚合', async () => {
    installFetchMock();
    renderPage(<TelemetryPage />);
    expect(await screen.findByText('按事件类型')).toBeInTheDocument();
    expect(screen.getByText('近期错误')).toBeInTheDocument();
  });

  it('RbacPage 渲染管理员名册与审计标签', async () => {
    installFetchMock();
    renderPage(<RbacPage />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /审计日志/ })).toBeInTheDocument();
  });
});
