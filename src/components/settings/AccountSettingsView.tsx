/**
 * 账户与用户管理独立视图（ACCT-1-2 · A1/A2/A3 · BR-ACCT-STATE-001 / BR-ACCT-DATA-002）。
 *
 * 纯展示组件：只读 acctStore 的后端权威投影，不持有令牌/凭证；门户跳转只经 acctPortal
 * 的协议守卫后交给 openExternalUrl。离线宽限与换号清态由 acctStore 负责。
 */
import { useEffect, useState } from "react";
import type { AcctCredential } from "../../services/acctService";
import { accountPortalUrl } from "../../services/acctPortal";
import { openExternalUrl } from "../../services/prvService";
import { acctStore, useAcctStore } from "../../store/acctStore";
import { SettingCard, SettingRow } from "./SettingsPlaceholders";

function authErrorText(code: string | null, message: string | null): string | null {
  if (!message) return null;
  if (
    code === "ENT_AUTH_UNREACHABLE"
    || code === "ENT_AUTH_TIMEOUT"
    || code === "ENT_SUBSCRIPTION_UNREACHABLE"
  ) {
    return "网络不可达：无法连接认证网关，请检查网络或本地网关是否启动。";
  }
  if (code === "ENT_AUTH_DENIED" || code === "ENT_AUTH_HTTP_ERROR") {
    return "凭证被拒绝：邮箱或密码不正确。";
  }
  if (code === "ENT_NO_TOKEN") {
    return "登录已过期，请重新认证。";
  }
  if (code === "ACCT_CREDENTIAL_UNSUPPORTED") {
    return "当前版本仅支持邮箱密码登录。";
  }
  return message;
}

function expiryText(expiresAt: number | null | undefined): string | null {
  if (!expiresAt) return null;
  const date = new Date(expiresAt * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return `会话有效期至 ${date.toLocaleString("zh-CN", { hour12: false })}`;
}

/** 「账户与用户管理」真实登录态投影（S2 · X-FORBID-007）。 */
/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-006
 * type:     RB
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=AccountSettingsProps | out=AccountSettingsSurface | does_not=own_db_truth
 */
export function AccountSettingsView() {
  const { status, authLoading, authError, authErrorCode, reauthRequired } = useAcctStore();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    void acctStore.refreshAuthStatus();
  }, []);

  const mode = status?.mode ?? "prod";
  const devMode = mode === "dev";
  const authenticated = status?.authenticated === true;
  const displayedError = localError ?? authErrorText(authErrorCode, authError);
  const expires = expiryText(status?.expiresAt);

  const openPortal = (section: "security" | "devices" | "billing") => {
    void openExternalUrl(accountPortalUrl(section));
  };

  const submit = async () => {
    setLocalError(null);
    if (!email.trim()) {
      setLocalError("请输入邮箱。");
      return;
    }
    if (!devMode && !password) {
      setLocalError("请输入密码。");
      return;
    }
    const credential: AcctCredential = {
      kind: "email_password",
      email: email.trim(),
      password: devMode && !password ? "dev" : password,
    };
    const ok = await acctStore.loginWithCredential(credential);
    if (ok) {
      setPassword("");
      setEmail("");
    }
  };

  return (
    <div className="settings-stack">
      <SettingCard
        title="个人资料与认证会话"
        description="认证态由云网关与本地 TokenVault 权威维护，界面只展示脱敏投影。"
        badge={authenticated ? (mode === "dev" ? "开发模式" : "生产模式") : undefined}
      >
        {authenticated ? (
          <>
            {reauthRequired && (
              <p className="settings-auth-error" role="alert">
                当前会话需要重新认证，请退出后重新登录，或前往账户门户检查安全设置。
              </p>
            )}
            <div className="settings-profile-banner">
              <div className="settings-avatar" aria-hidden="true">
                {(status?.account ?? "B").slice(0, 1).toUpperCase()}
              </div>
              <div className="settings-profile-meta">
                <div className="settings-profile-name">
                  <span>{status?.account ?? "已登录账号"}</span>
                  <span className={`settings-pill ${mode === "dev" ? "is-muted" : "is-forest"}`}>
                    {mode === "dev" ? "dev" : "prod"}
                  </span>
                </div>
                <span className="settings-row-hint">
                  会话令牌仅由后端安全持有，不会回传前端或写入本地明文配置。
                </span>
                {expires && <span className="settings-row-hint">{expires}</span>}
              </div>
              <button
                type="button"
                className="settings-btn"
                disabled={authLoading}
                onClick={() => void acctStore.logout()}
              >
                退出登录
              </button>
            </div>
            <SettingRow
              label="登录状态"
              hint="退出后本地写作、预览与导出不受影响"
              control={<span className="settings-pill is-forest">已认证</span>}
            />
            <SettingRow
              label="账户门户"
              hint="个人资料、安全设置、设备会话与注销均在官网门户完成。"
              control={(
                <div className="settings-auth-actions">
                  <button type="button" className="settings-btn" onClick={() => openPortal("security")}>
                    安全设置
                  </button>
                  <button type="button" className="settings-btn" onClick={() => openPortal("devices")}>
                    设备管理
                  </button>
                  <button type="button" className="settings-btn" onClick={() => openPortal("billing")}>
                    账单与订阅
                  </button>
                </div>
              )}
            />
          </>
        ) : (
          <form
            className="settings-auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {reauthRequired && (
              <p className="settings-auth-error" role="alert">
                会话已过期，请重新认证以继续使用云端能力。
              </p>
            )}
            <p className="settings-row-hint">
              {reauthRequired
                ? "输入账号信息完成重新认证；本地编辑不受影响。"
                : "登录后可使用云端预设模型与订阅配额；本地编辑无需登录。"}
            </p>
            <label className="settings-field">
              <span>邮箱</span>
              <input
                className="settings-input"
                type="email"
                autoComplete="username"
                value={email}
                aria-label="登录邮箱"
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="settings-field">
              <span>密码{devMode ? "（开发模式可留空）" : ""}</span>
              <input
                className="settings-input"
                type="password"
                autoComplete="current-password"
                value={password}
                aria-label="登录密码"
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {devMode && (
              <span className="settings-row-hint">
                当前为 dev 边界：网关为本地开发地址，密码留空将使用开发占位凭证。
              </span>
            )}
            {displayedError && (
              <p className="settings-auth-error" role="alert">{displayedError}</p>
            )}
            <div className="settings-auth-actions">
              <button type="submit" className="settings-btn is-primary" disabled={authLoading}>
                {authLoading ? "认证中…" : reauthRequired ? "重新认证" : "登录"}
              </button>
            </div>
          </form>
        )}
      </SettingCard>

      <SettingCard
        title="团队与组织成员管理"
        description="团队版成员邀请、角色权限与审计策略在后续版本开放。"
        badge="后续版本"
      >
        <span className="settings-row-hint">
          团队空间、成员权限与共享策略尚未落地；当前不展示不可用的假操作入口。
        </span>
      </SettingCard>
    </div>
  );
}
