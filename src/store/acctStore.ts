import { useSyncExternalStore } from "react";
import {
  acctLogin,
  acctLogout,
  acctStatus,
  type AcctCredential,
  type AcctError,
  type AcctStatus,
} from "../services/acctService";
import {
  entSubscriptionStatus,
  type SubscriptionSnapshot,
} from "../services/entService";

/**
 * ACCT/ENT 前端投影 store（X-FORBID-007 / BR-ENT-DATA-002）。
 * - 只投影后端权威态，不持有登录真值、不缓存令牌、不持久化凭证；
 * - 订阅快照仅展示，不写 localStorage/IndexedDB，不参与门禁放行；
 * - reauth_required 立即清订阅快照并标记需重认证，绝不本地假保留。
 */
export interface AcctState {
  status: AcctStatus | null;
  authLoading: boolean;
  authError: string | null;
  authErrorCode: string | null;
  reauthRequired: boolean;
  /** 本会话是否已主动提示过认证（登录成功/显式重置后清零，用于 should_prompt_auth 节流）。 */
  authPrompted: boolean;
  subscription: SubscriptionSnapshot | null;
  subscriptionLoading: boolean;
  subscriptionError: string | null;
}

const OFFLINE_ERROR_CODES = new Set([
  "ENT_GATE_UNREACHABLE",
  "ENT_GATE_TIMEOUT",
  "ENT_AUTH_UNREACHABLE",
  "ENT_AUTH_TIMEOUT",
  "AG_GW_UNREACHABLE",
  "AG_GW_TIMEOUT",
  "AG_GATE_OFFLINE",
]);

const INITIAL: AcctState = {
  status: null,
  authLoading: false,
  authError: null,
  authErrorCode: null,
  reauthRequired: false,
  authPrompted: false,
  subscription: null,
  subscriptionLoading: false,
  subscriptionError: null,
};

let state: AcctState = { ...INITIAL };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<AcctState>) {
  state = { ...state, ...patch };
  emit();
}

function errorCode(error: unknown): string | null {
  return (error as AcctError)?.code ?? null;
}

function errorMessage(error: unknown): string {
  return (error as AcctError)?.message ?? String(error);
}

function isReauth(error: unknown): boolean {
  return (error as AcctError)?.reauth_required === true;
}

function isOffline(error: unknown): boolean {
  const code = (error as AcctError)?.code;
  return typeof code === "string" && OFFLINE_ERROR_CODES.has(code);
}

export const acctStore = {
  getSnapshot: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** 读取后端脱敏登录态；未登录只清订阅，不伪造账号。 */
  async refreshAuthStatus(): Promise<AcctStatus | null> {
    setState({ authLoading: true, authError: null, authErrorCode: null });
    try {
      const status = await acctStatus();
      const accountChanged = state.status?.account !== status.account;
      setState({
        status,
        authLoading: false,
        // 保留 reauth 横幅直到成功登录；未认证状态查询不应把“需要重新认证”洗掉。
        reauthRequired: status.authenticated ? false : state.reauthRequired,
        subscription:
          status.authenticated && !accountChanged ? state.subscription : null,
      });
      return status;
    } catch (error) {
      if (isReauth(error)) {
        this.markReauthRequired();
      }
      // A3 离线宽限：保留既有 status / reauthRequired，不伪造注销，不触发重认证。
      if (isOffline(error)) {
        setState({
          authLoading: false,
          authError: errorMessage(error),
          authErrorCode: errorCode(error),
        });
        return null;
      }
      setState({
        authLoading: false,
        authError: errorMessage(error),
        authErrorCode: errorCode(error),
      });
      return null;
    }
  },

  /** A1 扩展入口：当前 email_password 走既有登录；OAuth 占位明确报 unsupported。 */
  async loginWithCredential(credential: AcctCredential): Promise<boolean> {
    if (credential.kind !== "email_password") {
      setState({
        authLoading: false,
        authError: "当前版本仅支持邮箱密码登录",
        authErrorCode: "ACCT_CREDENTIAL_UNSUPPORTED",
      });
      return false;
    }
    return this.login(credential.email, credential.password);
  },

  /** 登录成功后只更新权威投影；令牌由后端 TokenVault 持有。 */
  async login(email: string, password: string): Promise<boolean> {
    setState({ authLoading: true, authError: null, authErrorCode: null });
    try {
      const status = await acctLogin(email, password);
      setState({
        status,
        authLoading: false,
        reauthRequired: false,
        authPrompted: false,
        subscription: null,
        subscriptionError: null,
      });
      return true;
    } catch (error) {
      setState({
        authLoading: false,
        authError: errorMessage(error),
        authErrorCode: errorCode(error),
      });
      return false;
    }
  },

  /** 显式登出：清空前端投影与订阅快照（后端同时清 TokenVault）。 */
  async logout(): Promise<void> {
    setState({ authLoading: true, authError: null, authErrorCode: null });
    try {
      const status = await acctLogout();
      setState({
        ...INITIAL,
        status,
      });
    } catch (error) {
      setState({
        authLoading: false,
        authError: errorMessage(error),
        authErrorCode: errorCode(error),
      });
    }
  },

  /** 订阅快照只读拉取；未登录直接清空，不请求。 */
  async refreshSubscription(): Promise<SubscriptionSnapshot | null> {
    if (!state.status?.authenticated) {
      setState({ subscription: null, subscriptionError: null, subscriptionLoading: false });
      return null;
    }
    setState({ subscriptionLoading: true, subscriptionError: null });
    try {
      const subscription = await entSubscriptionStatus();
      setState({ subscription, subscriptionLoading: false });
      return subscription;
    } catch (error) {
      if (isReauth(error)) {
        this.markReauthRequired();
        return null;
      }
      setState({
        subscriptionLoading: false,
        subscriptionError: errorMessage(error),
      });
      return null;
    }
  },

  /** should_prompt_auth 节流：本会话首次认证提示返回 true，后续不重复打扰。 */
  claimAuthPrompt(): boolean {
    if (state.authPrompted) return false;
    setState({ authPrompted: true });
    return true;
  },

  /** 会话过期：清订阅、标记重认证，账号投影不保留假登录态。 */
  markReauthRequired(): void {
    setState({
      status: state.status
        ? { ...state.status, authenticated: false, account: null }
        : null,
      reauthRequired: true,
      subscription: null,
      subscriptionError: null,
      subscriptionLoading: false,
    });
  },

  resetForTest(): void {
    state = { ...INITIAL };
    emit();
  },
};

/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-007
 * type:     RB
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=NoInput | out=AcctStoreProjection | does_not=own_db_truth
 */
export function useAcctStore(): AcctState {
  return useSyncExternalStore(acctStore.subscribe, acctStore.getSnapshot, acctStore.getSnapshot);
}
