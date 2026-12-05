import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ApiError } from '../api/client';
import { getMe, verifyAdminToken } from '../api/endpoints';
import type { Capability, MeResponse } from '../api/types';
import {
  clearToken,
  loadToken,
  saveToken,
  setUnauthorizedHandler,
} from './session';
import { hasCapability } from './permissions';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

interface AuthContextValue {
  status: AuthStatus;
  me: MeResponse | null;
  notice: string | null;
  login: (token: string) => Promise<void>;
  logout: (notice?: string) => void;
  dismissNotice: () => void;
  can: (capability: Capability) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialMe,
}: {
  children: ReactNode;
  /** 测试/嵌入场景预置已认证身份；生产由 /me 校验恢复。 */
  initialMe?: MeResponse;
}) {
  const [status, setStatus] = useState<AuthStatus>(initialMe ? 'authenticated' : 'loading');
  const [me, setMe] = useState<MeResponse | null>(initialMe ?? null);
  const [notice, setNotice] = useState<string | null>(null);

  // 启动恢复：sessionStorage 中的令牌必须先经 /me 校验，成功后才算已登录。
  useEffect(() => {
    if (initialMe) return undefined;
    let alive = true;
    const stored = loadToken();
    if (!stored) {
      setStatus('anonymous');
      return () => {
        alive = false;
      };
    }
    getMe()
      .then((nextMe) => {
        if (!alive) return;
        setMe(nextMe);
        setStatus('authenticated');
      })
      .catch((error: unknown) => {
        if (!alive) return;
        clearToken();
        setMe(null);
        setStatus('anonymous');
        if (error instanceof ApiError) {
          setNotice(
            error.code === 'GW_ADMIN_UNAUTHORIZED'
              ? '已保存的会话已失效（401），请重新输入管理员令牌。'
              : `会话恢复失败：${error.message}`,
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [initialMe]);

  // 任意 API 401 → 全局登出（登录页探测本身已关闭该行为）。
  useEffect(
    () =>
      setUnauthorizedHandler(() => {
        clearToken();
        setMe(null);
        setStatus('anonymous');
        setNotice('登录会话已失效（401），令牌已清除，请重新输入。');
      }),
    [],
  );

  const login = useCallback(async (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new ApiError(0, 'GW_CLIENT_EMPTY_TOKEN', '请输入管理员令牌');
    }
    const nextMe = await verifyAdminToken(trimmed);
    saveToken(trimmed);
    setMe(nextMe);
    setStatus('authenticated');
    setNotice(null);
  }, []);

  const logout = useCallback((message?: string) => {
    clearToken();
    setMe(null);
    setStatus('anonymous');
    setNotice(message ?? '已安全登出，管理员令牌已从当前标签页清除。');
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  const can = useCallback(
    (capability: Capability) => hasCapability(me?.capabilities, capability),
    [me],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ status, me, notice, login, logout, dismissNotice, can }),
    [status, me, notice, login, logout, dismissNotice, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
