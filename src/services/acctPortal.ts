/**
 * ACCT 外部账户门户 URL 解析（A2 · BR-ACCT-STATE-001）。
 *
 * 桌面端只做受控跳转：base URL 由 `VITE_BINDER_PORTAL_BASE_URL` 注入，默认
 * `https://binder.dev/account`；只允许 https，或本地开发的 http://localhost /
 * http://127.0.0.1。非法值回落默认，绝不把 javascript:/data:/file: 传给外链打开器。
 */

export const DEFAULT_ACCOUNT_PORTAL_BASE_URL = "https://binder.dev/account";

export type AccountPortalSection = "security" | "devices" | "billing";

function isLocalDevHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/** 规范化并校验 Portal Base URL；非法输入返回生产默认值。 */
/**
 * @GOV
 * codes:    UTIL-ACCT-CLOUD-AUTH-001
 * type:     UTIL
 * chain:    CLOUD-AUTH
 * rules:    []
 * boundary: in=RawPortalUrl | out=NormalizedPortalBaseUrl | does_not=own_decision
 */
export function normalizePortalBaseUrl(raw: string | null | undefined): string {
  const candidate = (raw ?? "").trim();
  if (!candidate) return DEFAULT_ACCOUNT_PORTAL_BASE_URL;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return DEFAULT_ACCOUNT_PORTAL_BASE_URL;
  }
  if (url.username || url.password) return DEFAULT_ACCOUNT_PORTAL_BASE_URL;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalDevHost(url.hostname))) {
    return DEFAULT_ACCOUNT_PORTAL_BASE_URL;
  }
  url.search = "";
  url.hash = "";
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

/** 当前构建/运行环境的 Portal Base URL（非敏感配置）。 */
/**
 * @GOV
 * codes:    UTIL-ACCT-CLOUD-AUTH-002
 * type:     UTIL
 * chain:    CLOUD-AUTH
 * rules:    []
 * boundary: in=NoInput | out=AccountPortalBaseUrl | does_not=own_decision
 */
export function accountPortalBaseUrl(): string {
  return normalizePortalBaseUrl(import.meta.env.VITE_BINDER_PORTAL_BASE_URL);
}

/** 解析门户子路径；只接受固定的安全 section。 */
/**
 * @GOV
 * codes:    UTIL-ACCT-CLOUD-AUTH-003
 * type:     UTIL
 * chain:    CLOUD-AUTH
 * rules:    []
 * boundary: in=PortalPath | out=AccountPortalUrl | does_not=own_decision
 */
export function accountPortalUrl(section: AccountPortalSection): string {
  return `${accountPortalBaseUrl()}/${section}`;
}
