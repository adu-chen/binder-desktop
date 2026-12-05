import type { ReactNode } from 'react';
import type { ApiError } from '../api/client';
import type { HealthResponse, MeResponse } from '../api/types';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, visibleNavItems, type AdminRoute } from '../auth/permissions';
import { shortId } from '../utils/format';
import { Badge, type BadgeTone } from './Badge';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

const ROLE_TONES: Record<string, BadgeTone> = {
  super_admin: 'purple',
  operator: 'brand',
  support: 'info',
  auditor: 'neutral',
};

interface AdminLayoutProps {
  me: MeResponse;
  route: AdminRoute;
  onNavigate: (route: AdminRoute) => void;
  onLogout: () => void;
  health: HealthResponse | null;
  healthError: ApiError | null;
  healthLoading: boolean;
  children: ReactNode;
}

export function AdminLayout({
  me,
  route,
  onNavigate,
  onLogout,
  health,
  healthError,
  healthLoading,
  children,
}: AdminLayoutProps) {
  const items = visibleNavItems(me.capabilities);
  const current = items.find((item) => item.route === route) ?? items[0] ?? null;
  const build = health?.gatewayBuild ?? me.gateway_build;
  const groups: Array<'运营' | '治理'> = ['运营', '治理'];

  const healthState = healthLoading && !health
    ? { tone: 'warning' as const, label: '健康检测中' }
    : health?.ok
      ? { tone: 'success' as const, label: '网关正常' }
      : healthError
        ? { tone: 'danger' as const, label: '网关离线' }
        : { tone: 'neutral' as const, label: '健康未知' };

  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            B
          </div>
          <div>
            <strong>Binder</strong>
            <span>Admin Portal</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="主导航">
          {groups.map((group) => {
            const groupItems = items.filter((item) => item.group === group);
            if (groupItems.length === 0) return null;
            return (
              <div key={group} className="nav-group">
                <p className="nav-group-label">{group}</p>
                {groupItems.map((item) => (
                  <button
                    key={item.route}
                    type="button"
                    className={['nav-item', item.route === route ? 'nav-item-active' : '']
                      .filter(Boolean)
                      .join(' ')}
                    aria-current={item.route === route ? 'page' : undefined}
                    onClick={() => onNavigate(item.route)}
                    title={item.description}
                  >
                    <Icon name={item.icon as IconName} size={17} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-identity">
            <span className="avatar" aria-hidden="true">
              {me.actor.name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong>{me.actor.name}</strong>
              <span title={ROLE_DESCRIPTIONS[me.actor.role]}>{ROLE_LABELS[me.actor.role]}</span>
            </div>
          </div>
          <p className="sidebar-build" title={build ?? '未知 build'}>
            build <code>{shortId(build, 8, 6)}</code>
          </p>
        </div>
      </aside>

      <div className="admin-main">
        <header className="topbar">
          <div className="topbar-title">
            <p className="topbar-kicker">W-07 Admin Portal</p>
            <h1>{current?.label ?? '管理端'}</h1>
          </div>
          <div className="topbar-actions">
            <span className={`health-pill health-${healthState.tone}`} title={healthError?.message ?? 'GET /health'}>
              <span className="health-dot" aria-hidden="true" />
              {healthState.label}
            </span>
            <span className="build-pill" title={build ?? '未知 build'}>
              <Icon name="server" size={14} />
              <code>{shortId(build, 10, 5)}</code>
            </span>
            <Badge tone={ROLE_TONES[me.actor.role] ?? 'neutral'} dot title={ROLE_DESCRIPTIONS[me.actor.role]}>
              {ROLE_LABELS[me.actor.role]}
            </Badge>
            <Button variant="ghost" size="sm" icon="logout" onClick={onLogout}>
              登出
            </Button>
          </div>
        </header>

        <main className="content" id="main-content">
          {children}
        </main>
      </div>
    </div>
  );
}
