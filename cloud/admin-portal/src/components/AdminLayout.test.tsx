import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AdminLayout } from './AdminLayout';
import type { Capability, MeResponse } from '../api/types';

function makeMe(capabilities: Capability[]): MeResponse {
  return {
    actor: { id: 'adm_test', name: 'Test Admin', role: 'auditor', source: 'admin_user' },
    capabilities,
    roles: [],
    gateway_build: 'abcdef0123456789abcdef',
    server_time: '2026-12-05T11:00:00.000Z',
  };
}

const AUDITOR_CAPS: Capability[] = [
  'dashboard:read',
  'users:read',
  'plans:read',
  'models:read',
  'traces:read',
  'usage:read',
  'alerts:read',
  'telemetry:read',
  'feedback:read',
  'admins:read',
  'audit:read',
];

const SUPPORT_CAPS: Capability[] = [
  'dashboard:read',
  'users:read',
  'traces:read',
  'usage:read',
  'telemetry:read',
  'feedback:read',
  'feedback:write',
];

describe('AdminLayout（RBAC 菜单可见性 + 顶栏）', () => {
  it('按 capabilities 渲染导航、角色徽章、健康灯与 build', () => {
    render(
      <AdminLayout
        me={makeMe(AUDITOR_CAPS)}
        route="overview"
        onNavigate={vi.fn()}
        onLogout={vi.fn()}
        health={{ ok: true, dev: true, providers: [], gatewayBuild: 'build-1234567890' }}
        healthError={null}
        healthLoading={false}
      >
        <div>页面内容</div>
      </AdminLayout>,
    );

    for (const label of ['运营驾驶舱', '用户与会话', '套餐与配额', '模型与路由', '调用流水', '用量与风控', 'Telemetry 与反馈', '权限与审计']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByText('网关正常')).toBeInTheDocument();
    expect(screen.getByText('页面内容')).toBeInTheDocument();
    expect(screen.getAllByText('审计').length).toBeGreaterThan(0);
  });

  it('support 不显示套餐/模型/权限与审计菜单，且登出按钮可用', () => {
    const onLogout = vi.fn();
    render(
      <AdminLayout
        me={{ ...makeMe(SUPPORT_CAPS), actor: { ...makeMe(SUPPORT_CAPS).actor, role: 'support' } }}
        route="overview"
        onNavigate={vi.fn()}
        onLogout={onLogout}
        health={null}
        healthError={null}
        healthLoading
      >
        <div />
      </AdminLayout>,
    );

    expect(screen.getByRole('button', { name: '用户与会话' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '套餐与配额' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '模型与路由' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '权限与审计' })).not.toBeInTheDocument();
    expect(screen.getByText('健康检测中')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '登出' }));
    expect(onLogout).toHaveBeenCalled();
  });

  it('导航点击回调目标 route', () => {
    const onNavigate = vi.fn();
    render(
      <AdminLayout
        me={makeMe(AUDITOR_CAPS)}
        route="overview"
        onNavigate={onNavigate}
        onLogout={vi.fn()}
        health={null}
        healthError={null}
        healthLoading={false}
      >
        <div />
      </AdminLayout>,
    );
    fireEvent.click(screen.getByRole('button', { name: '权限与审计' }));
    expect(onNavigate).toHaveBeenCalledWith('rbac');
  });
});
