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
export async function entSubscriptionStatus(): Promise<SubscriptionSnapshot> {
  return invoke<SubscriptionSnapshot>("ent_subscription_status");
}

/** 读取遥测隐私开关（Strict Opt-in，ent_telemetry_get_opt_in）。 */
export async function entTelemetryGetOptIn(): Promise<boolean> {
  return invoke<boolean>("ent_telemetry_get_opt_in");
}

/** 更新遥测隐私开关（ent_telemetry_set_opt_in）。 */
export async function entTelemetrySetOptIn(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("ent_telemetry_set_opt_in", { enabled });
}
