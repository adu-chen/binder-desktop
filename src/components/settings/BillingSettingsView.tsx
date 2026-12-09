import { useCallback, useEffect, useState } from "react";
import {
  emitTelemetryEvent,
  entSubscriptionStatus,
  type SubscriptionSnapshot,
} from "../../services/entService";
import { accountPortalUrl } from "../../services/acctPortal";
import { openExternalUrl } from "../../services/prvService";
import { acctStore, useAcctStore } from "../../store/acctStore";

/**
 * 订阅/配额只读视图（BR-ENT-DATA-002 / X-FORBID-002）。
 *
 * 约束：仅展示服务端快照；不写 localStorage/IndexedDB；不参与门禁；不内嵌支付。
 * 本文件是 ENT 独立组件，挂载由 SYS-ENT-0 统一接线，避免与 SettingsPlaceholders 拆分冲突。
 */

/** 官网账单中心默认地址；购买/账单/发票均在官网完成。 */
export const BILLING_PORTAL_URL = "https://binder.dev/account/billing";

export interface BillingPortalOptions {
  /** 是否允许 http://localhost / 127.0.0.1（仅 dev）。 */
  dev?: boolean;
}

/**
 * 解析可配置门户地址：默认 https；只允许 `https:` 或 dev 本地 `http://localhost`。
 * 非法/危险地址（凭据、非 https、非本地 http）回退默认值，不抛错。
 */
/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-001
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=ConfiguredBillingUrl | out=BillingPortalUrl | does_not=own_decision
 */
export function resolveBillingPortalUrl(
  raw: string | undefined,
  options: BillingPortalOptions = {},
): string {
  if (!raw || !raw.trim()) return BILLING_PORTAL_URL;
  try {
    const url = new URL(raw.trim());
    if (url.username || url.password) return BILLING_PORTAL_URL;
    if (url.protocol === "https:") return url.toString();
    const localHttp =
      url.protocol === "http:"
      && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if (localHttp && options.dev === true) return url.toString();
    return BILLING_PORTAL_URL;
  } catch {
    return BILLING_PORTAL_URL;
  }
}

/** 运行时读取 Vite 环境变量；不把环境变量直接拼进用户可见错误。 */
/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-002
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=NoInput | out=BillingPortalUrlOrUndefined | does_not=own_decision
 */
export function configuredBillingPortalUrl(): string {
  const env = import.meta.env as unknown as Record<string, string | boolean | undefined>;
  const raw = typeof env.VITE_BILLING_PORTAL_URL === "string"
    ? env.VITE_BILLING_PORTAL_URL
    : undefined;
  if (raw) {
    return resolveBillingPortalUrl(raw, { dev: Boolean(import.meta.env.DEV) });
  }
  // 复用 ACCT A2 的 portal base URL 解析（dev/staging/prod 可注入），默认 /account/billing。
  return accountPortalUrl("billing");
}

/** 错误码 → 友好中文；绝不直出后端原始 message。 */
/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-003
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=BillingErrorValue | out=BillingErrorText | does_not=own_decision
 */
export function billingErrorText(code: string | null | undefined): string {
  switch (code) {
    case "ENT_NO_TOKEN":
      return "登录已过期，请重新登录后查看订阅。";
    case "ENT_SUBSCRIPTION_UNREACHABLE":
    case "ENT_AUTH_UNREACHABLE":
    case "ENT_AUTH_TIMEOUT":
      return "网络不可达：暂时无法连接订阅服务，请检查网络或本地网关。";
    case "ENT_SUBSCRIPTION_HTTP_ERROR":
      return "订阅服务暂时不可用，请稍后点击“刷新订阅状态”重试。";
    case "ENT_SUBSCRIPTION_BAD_RESPONSE":
      return "订阅数据不完整，暂时无法展示；请稍后刷新或联系支持。";
    case "ENT_BYOK_NOT_ALLOWED":
      return "当前订阅档位未开放 BYOK。";
    default:
      return "订阅状态暂时不可用，请稍后点击“刷新订阅状态”重试。";
  }
}

/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-004
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=SubscriptionStatus | out=BillingStatusLabel | does_not=own_decision
 */
export function billingStatusLabel(status: string): string {
  if (status === "active") return "有效";
  if (status === "none") return "未订阅";
  if (status === "suspended") return "已暂停";
  return status;
}

/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-005
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=QuotaState | out=BillingQuotaText | does_not=own_decision
 */
export function billingQuotaText(quota: { used: number; limit: number }): string {
  return `${quota.used} / ${quota.limit} 次`;
}

/**
 * @GOV
 * codes:    UTIL-ENT-CLOUD-INVOKE-006
 * type:     UTIL
 * chain:    CLOUD-INVOKE
 * rules:    []
 * boundary: in=QuotaState | out=BillingQuotaPercent | does_not=own_decision
 */
export function billingQuotaPercent(quota: { used: number; limit: number }): number {
  if (!Number.isFinite(quota.limit) || quota.limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((quota.used / quota.limit) * 100)));
}

export interface BillingSettingsViewProps {
  /** 未登录时跳转账户页；由 SYS-ENT-0 挂载时传入。 */
  onNavigateToAccount?: () => void;
}

/** 「订阅与配额」只读快照：手动刷新、精准错误、门户入口常驻。 */
/**
 * @GOV
 * codes:    BR-ENT-DATA-002-RB-ENT-CLOUD-GATE-005
 * type:     RB
 * chain:    CLOUD-GATE
 * rules:    BR-ENT-DATA-002
 * boundary: in=BillingSettingsProps | out=BillingSettingsSurface | does_not=own_db_truth
 */
export function BillingSettingsView({ onNavigateToAccount }: BillingSettingsViewProps) {
  const { status, authLoading, authErrorCode, reauthRequired } = useAcctStore();
  const [snapshot, setSnapshot] = useState<SubscriptionSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authenticated = status?.authenticated === true;
  const portalUrl = configuredBillingPortalUrl();

  const loadSubscription = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await entSubscriptionStatus();
      setSnapshot(next);
    } catch (raw) {
      const failure = raw as { code?: string; reauth_required?: boolean };
      if (failure?.reauth_required) {
        acctStore.markReauthRequired();
        setSnapshot(null);
      }
      setError(billingErrorText(failure?.code));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void emitTelemetryEvent("billing_viewed", { meta: { route: "billing" } });
    void (async () => {
      const current = await acctStore.refreshAuthStatus();
      if (!cancelled && current?.authenticated) {
        await loadSubscription();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadSubscription]);

  const refresh = async () => {
    const startedAt = Date.now();
    setError(null);
    const current = await acctStore.refreshAuthStatus();
    if (current?.authenticated) {
      await loadSubscription();
    } else {
      setSnapshot(null);
      setError(billingErrorText("ENT_NO_TOKEN"));
    }
    void emitTelemetryEvent("billing_refreshed", {
      durationMs: Math.max(0, Date.now() - startedAt),
      meta: { route: "billing" },
    });
  };

  return (
    <div className="settings-stack">
      <section className="settings-card">
        <div className="settings-card-hd">
          <div className="settings-card-titles">
            <h3 className="settings-card-title">当前订阅方案</h3>
            <p className="settings-card-desc">
              订阅与配额由云端网关统一核验；本页只读展示，不缓存、不参与本地门禁。
            </p>
          </div>
          <div className="settings-row-ctrl">
            {snapshot && (
              <span className="settings-pill">{billingStatusLabel(snapshot.subscription_status)}</span>
            )}
            <button
              type="button"
              className="settings-btn"
              onClick={() => void refresh()}
              disabled={loading || authLoading}
            >
              {loading ? "刷新中…" : "刷新订阅状态"}
            </button>
          </div>
        </div>
        <div className="settings-card-body">
          {authLoading && !authenticated ? (
            <p className="settings-row-hint">读取登录态…</p>
          ) : !authenticated ? (
            <div className="settings-auth-gate">
              <p className="settings-row-hint" role="status">
                {reauthRequired || authErrorCode === "ENT_NO_TOKEN"
                  ? "登录已过期，请先重新认证后查看订阅。"
                  : "登录后可查看当前套餐与真实用量。"}
              </p>
              {onNavigateToAccount && (
                <button
                  type="button"
                  className="settings-btn is-primary"
                  onClick={onNavigateToAccount}
                >
                  前往账户登录
                </button>
              )}
            </div>
          ) : loading ? (
            <p className="settings-row-hint" role="status">读取订阅快照…</p>
          ) : error ? (
            <p className="settings-auth-error" role="alert">{error}</p>
          ) : !snapshot ? (
            <p className="settings-row-hint">暂无订阅快照，请点击“刷新订阅状态”重试。</p>
          ) : (
            <>
              <div className="settings-plan-box">
                <div>
                  <div className="settings-plan-name">
                    Binder {snapshot.plan.toUpperCase()}
                    <span className="settings-pill is-muted">
                      {billingStatusLabel(snapshot.subscription_status)}
                    </span>
                  </div>
                  <div className="settings-row-hint">
                    套餐与用量由服务端唯一提供；BYOK：
                    {snapshot.byok_allowed ? "可用" : "不可用（当前档位未开放）"}
                  </div>
                </div>
              </div>
              <div className="settings-quota">
                <div className="settings-quota-hd">
                  <span>当日调用</span>
                  <span className="settings-mono">{billingQuotaText(snapshot.daily)}</span>
                </div>
                <div
                  className="settings-quota-bar"
                  role="progressbar"
                  aria-label="当日额度使用"
                  aria-valuemin={0}
                  aria-valuemax={snapshot.daily.limit}
                  aria-valuenow={snapshot.daily.used}
                >
                  <div
                    className="settings-quota-fill"
                    style={{ width: `${billingQuotaPercent(snapshot.daily)}%` }}
                  />
                </div>
              </div>
              <div className="settings-quota">
                <div className="settings-quota-hd">
                  <span>本月调用</span>
                  <span className="settings-mono">{billingQuotaText(snapshot.monthly)}</span>
                </div>
                <div
                  className="settings-quota-bar"
                  role="progressbar"
                  aria-label="本月额度使用"
                  aria-valuemin={0}
                  aria-valuemax={snapshot.monthly.limit}
                  aria-valuenow={snapshot.monthly.used}
                >
                  <div
                    className="settings-quota-fill"
                    style={{ width: `${billingQuotaPercent(snapshot.monthly)}%` }}
                  />
                </div>
              </div>
              <span className="settings-row-hint">
                快照生成于 {snapshot.generated_at}；购买、账单与发票在官网门户完成，桌面端不内嵌支付。
              </span>
            </>
          )}

          <div className="settings-billing-portal">
            <button
              type="button"
              className="settings-btn is-primary"
              onClick={() => void openExternalUrl(portalUrl)}
            >
              前往官网账单中心
            </button>
            <span className="settings-row-hint">
              购买、升级、账单与发票均在官网完成；桌面端不内置支付。
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
