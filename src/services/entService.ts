import { invoke } from "@tauri-apps/api/core";

/**
 * ENT 订阅只读投影（S1b/S2 · BR-ENT-DATA-002 / X-FORBID-002）。
 * 仅展示服务端快照：不缓存、不落盘、不参与任何门禁放行。
 */
export interface QuotaPair {
  used: number;
  limit: number;
}

export interface SubscriptionSnapshot {
  plan: string;
  subscription_status: string;
  byok_allowed: boolean;
  daily: QuotaPair;
  monthly: QuotaPair;
  generated_at: string;
}

/** 拉取服务端只读订阅/配额快照（ent_subscription_status）。 */
/**
 * @GOV
 * codes:    BR-ENT-DATA-002-QUERY-ENT-CLOUD-GATE-006
 * type:     QUERY
 * chain:    CLOUD-GATE
 * rules:    BR-ENT-DATA-002
 * boundary: in=NoInput | out=SubscriptionStatus | does_not=own_db_truth
 */
export async function entSubscriptionStatus(): Promise<SubscriptionSnapshot> {
  return invoke<SubscriptionSnapshot>("ent_subscription_status");
}

/** 读取遥测隐私开关（Strict Opt-in，ent_telemetry_get_opt_in）。 */
/**
 * @GOV
 * codes:    BR-ENT-DATA-003-QUERY-ENT-CLOUD-INVOKE-007
 * type:     QUERY
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-003
 * boundary: in=NoInput | out=TelemetryOptInBoolean | does_not=own_db_truth
 */
export async function entTelemetryGetOptIn(): Promise<boolean> {
  return invoke<boolean>("ent_telemetry_get_opt_in");
}

/** 更新遥测隐私开关（ent_telemetry_set_opt_in）。 */
/**
 * @GOV
 * codes:    BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-116
 * type:     EFFECT
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-003
 * boundary: in=OptInBoolean | out=TelemetryOptInSet | effect=memory | does_not=own_db_truth
 */
export async function entTelemetrySetOptIn(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("ent_telemetry_set_opt_in", { enabled });
}

/** 仅允许预注册的匿名事件；类型层限制调用方，后端再做白名单校验。 */
export type TelemetryEventName =
  | "app_launch"
  | "ag_turn_finished"
  | "billing_viewed"
  | "billing_refreshed"
  | "model_config_opened";

/** 后端白名单标量键；不接受文档名、路径、邮箱或任意自由对象。 */
export interface TelemetryMeta {
  rounds?: number;
  tool_call_count?: number;
  provider?: string;
  route?: "billing" | "model_config";
  has_error?: boolean;
}

/**
 * 最小闭环遥测：默认 Opt-in 关闭时后端直接 no-op；任何失败都静默返回 false，
 * 绝不抛错、不阻塞 UI（BR-AG-OBS-002 / BR-AG-OBS-003）。
 */
/**
 * @GOV
 * codes:    BR-ENT-DATA-003-EFFECT-ENT-CLOUD-INVOKE-117
 * type:     EFFECT
 * chain:    CLOUD-INVOKE
 * rules:    BR-ENT-DATA-003
 * boundary: in=TelemetryEvent | out=TelemetryEmitted | effect=memory | does_not=own_db_truth
 */
export async function emitTelemetryEvent(
  event: TelemetryEventName,
  options: { durationMs?: number; errorCode?: string; meta?: TelemetryMeta } = {},
): Promise<boolean> {
  try {
    return await invoke<boolean>("ent_telemetry_emit", {
      eventType: event,
      durationMs: options.durationMs ?? null,
      errorCode: options.errorCode ?? null,
      meta: options.meta ?? null,
    });
  } catch {
    return false;
  }
}
