import { invoke } from "@tauri-apps/api/core";

/**
 * ACCT 前端服务（S2 · X-FORBID-007 / BR-ACCT-DATA-001/002）。
 * 只投影后端权威态：不缓存令牌、不持久化凭证；SessionToken 明文从不经 IPC 返回。
 */
export interface AcctStatus {
  authenticated: boolean;
  account: string | null;
  mode: "dev" | "prod";
}

export interface AcctError {
  code?: string;
  message?: string;
  retriable?: boolean;
  reauth_required?: boolean;
}

/** 读取脱敏登录态（acct_status）。 */
export async function acctStatus(): Promise<AcctStatus> {
  return invoke<AcctStatus>("acct_status");
}

/** 登录（acct_login）：凭证只提交后端，前端不持久化。 */
export async function acctLogin(email: string, password: string): Promise<AcctStatus> {
  return invoke<AcctStatus>("acct_login", { email, password });
}

/** 登出（acct_logout）：后端清 TokenVault，前端清投影。 */
export async function acctLogout(): Promise<AcctStatus> {
  return invoke<AcctStatus>("acct_logout");
}
