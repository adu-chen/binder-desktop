import { useCallback, useEffect, useState } from 'react';
import { NAV_ITEMS, type AdminRoute } from '../auth/permissions';

const DEFAULT_ROUTE: AdminRoute = 'overview';

export function parseHashRoute(hash: string): AdminRoute {
  const raw = hash.replace(/^#\/?/, '').split('?')[0];
  const found = NAV_ITEMS.find((item) => item.route === raw);
  return found ? found.route : DEFAULT_ROUTE;
}

export function useHashRoute(): {
  route: AdminRoute;
  navigate: (route: AdminRoute) => void;
} {
  const [route, setRoute] = useState<AdminRoute>(() => parseHashRoute(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHashRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: AdminRoute) => {
    const target = `#/${next}`;
    if (window.location.hash !== target) {
      window.location.hash = target;
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
