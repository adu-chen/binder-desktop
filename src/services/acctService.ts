import { invoke } from "@tauri-apps/api/core";

/**
 * ACCT 前端服务（S2 · X-FORBID-007 / BR-ACCT-DATA-001/002）。
 * 只投影后端权威态：不缓存令牌、不持久化凭证；SessionToken 明文从不经 IPC 返回。
 */
export interface AcctStatus {
  authenticated: boolean;
  account: string | null;
  mode: "dev" | "prod";
  /** 可选：后端恢复/续期后带出的 Unix 秒过期时间；不含令牌明文。 */
  expiresAt?: number | null;
}

/** A1 通用凭证种类：当前仅 email_password 端到端可用，OAuth 回调为结构占位。 */
export type AcctCredential =
  | { kind: "email_password"; email: string; password: string }
  | { kind: "oauth_callback"; provider: string; code: string; state?: string };

export interface AcctError {
  code?: string;
  message?: string;
  retriable?: boolean;
  reauth_required?: boolean;
}

/** 读取脱敏登录态（acct_status）。 */
/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-005
 * type:     QUERY
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=NoInput | out=AccountStatus | does_not=own_db_truth
 */
export async function acctStatus(): Promise<AcctStatus> {
  return invoke<AcctStatus>("acct_status");
}

/** 登录（acct_login）：凭证只提交后端，前端不持久化。 */
/**
 * @GOV
 * codes:    BR-ACCT-DATA-001-API-ACCT-CLOUD-AUTH-001
 * type:     API
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-DATA-001
 * boundary: in=CredentialInput | out=LoginResult | does_not=own_db_truth | consumer=BR-ACCT-DATA-001
 */
export async function acctLoginWithCredential(credential: AcctCredential): Promise<AcctStatus> {
  if (credential.kind !== "email_password") {
    const error: AcctError = {
      code: "ACCT_CREDENTIAL_UNSUPPORTED",
      message: "当前版本仅支持邮箱密码登录",
      retriable: false,
      reauth_required: false,
    };
    throw error;
  }
  return invoke<AcctStatus>("acct_login", {
    email: credential.email,
    password: credential.password,
  });
}

/** 兼容入口：邮箱密码包装为通用凭证。 */
/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-002
 * type:     API
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=LoginOptions | out=LoginResult | does_not=own_db_truth | consumer=BR-ACCT-STATE-001
 */
export async function acctLogin(email: string, password: string): Promise<AcctStatus> {
  return acctLoginWithCredential({ kind: "email_password", email, password });
}

/** 登出（acct_logout）：后端清 TokenVault，前端清投影。 */
/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-API-ACCT-CLOUD-AUTH-003
 * type:     API
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=NoInput | out=LogoutResult | does_not=own_db_truth | consumer=BR-ACCT-STATE-001
 */
export async function acctLogout(): Promise<AcctStatus> {
  return invoke<AcctStatus>("acct_logout");
}
