import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from './api/client';
import { getHealth } from './api/endpoints';
import type { HealthResponse, MeResponse } from './api/types';
import { useAuth } from './auth/AuthProvider';
import { firstAllowedRoute, isRouteAllowed } from './auth/permissions';
import { AdminLayout } from './components/AdminLayout';
import { SplashScreen } from './components/SplashScreen';
import { EmptyState } from './components/States';
import { useHashRoute } from './hooks/useHashRoute';
import { LoginPage } from './pages/LoginPage';
import { ModelsPage } from './pages/ModelsPage';
import { OverviewPage } from './pages/OverviewPage';
import { PlansPage } from './pages/PlansPage';
import { RbacPage } from './pages/RbacPage';
import { TelemetryPage } from './pages/TelemetryPage';
import { TracesPage } from './pages/TracesPage';
import { UsagePage } from './pages/UsagePage';
import { UsersPage } from './pages/UsersPage';

function useGatewayHealth(): {
  health: HealthResponse | null;
  healthError: ApiError | null;
  loading: boolean;
} {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const next = await getHealth();
        if (!alive) return;
        setHealth(next);
        setHealthError(null);
      } catch (caught) {
        if (!alive) return;
        setHealthError(caught instanceof ApiError ? caught : new ApiError(0, 'GW_CLIENT_UNKNOWN', '健康检查失败'));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  return { health, healthError, loading };
}

function AdminApp({ me, onLogout }: { me: MeResponse; onLogout: () => void }) {
  const { route, navigate } = useHashRoute();
  const { health, healthError, loading } = useGatewayHealth();
  const allowed = isRouteAllowed(route, me.capabilities);
  const fallback = firstAllowedRoute(me.capabilities);
  const effectiveRoute = allowed ? route : fallback;

  useEffect(() => {
    if (!allowed && fallback && fallback !== route) navigate(fallback);
  }, [allowed, fallback, route, navigate]);

  let page: ReactNode = null;
  switch (effectiveRoute) {
    case 'overview':
      page = <OverviewPage />;
      break;
    case 'users':
      page = <UsersPage />;
      break;
    case 'plans':
      page = <PlansPage />;
      break;
    case 'models':
      page = <ModelsPage />;
      break;
    case 'traces':
      page = <TracesPage />;
      break;
    case 'usage':
      page = <UsagePage />;
      break;
    case 'telemetry':
      page = <TelemetryPage />;
      break;
    case 'rbac':
      page = <RbacPage />;
      break;
    default:
      page = (
        <div className="page">
          <EmptyState
            title="当前角色没有可访问模块"
            description="请联系 SuperAdmin 调整 admin_users.role 或 capabilities。"
            icon="lock"
          />
        </div>
      );
  }

  return (
    <AdminLayout
      me={me}
      route={effectiveRoute ?? route}
      onNavigate={navigate}
      onLogout={onLogout}
      health={health}
      healthError={healthError}
      healthLoading={loading}
    >
      {page}
    </AdminLayout>
  );
}

export function App() {
  const { status, me, notice, login, logout, dismissNotice } = useAuth();

  if (status === 'loading') {
    return <SplashScreen />;
  }
  if (status === 'anonymous' || !me) {
    return <LoginPage onLogin={login} notice={notice} onDismissNotice={dismissNotice} />;
  }
  return <AdminApp me={me} onLogout={() => logout()} />;
}
