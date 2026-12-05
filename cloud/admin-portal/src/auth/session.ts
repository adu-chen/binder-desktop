// 管理端令牌会话：只存内存 + 当前标签页 sessionStorage；显式登出/401 立即清除。
// 安全约定：不写 localStorage、不写 cookie、不拼接到 URL。

const TOKEN_KEY = 'binder.admin.token';

let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function loadToken(): string | null {
  if (memoryToken !== null) return memoryToken;
  try {
    memoryToken = storage()?.getItem(TOKEN_KEY) ?? null;
  } catch {
    memoryToken = null;
  }
  return memoryToken;
}

export function getToken(): string | null {
  return memoryToken ?? loadToken();
}

export function saveToken(token: string): void {
  memoryToken = token;
  try {
    storage()?.setItem(TOKEN_KEY, token);
  } catch {
    /* sessionStorage 不可用时仅保留内存令牌 */
  }
}

export function clearToken(): void {
  memoryToken = null;
  try {
    storage()?.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/** 401 时由 API client 触发；AuthProvider 注册后执行登出 + 提示。 */
export function setUnauthorizedHandler(handler: (() => void) | null): () => void {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

export function notifyUnauthorized(): void {
  unauthorizedHandler?.();
}
