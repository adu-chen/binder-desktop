import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * BYOK：把 provider 密钥一次性上送 dev 网关代持（PI-BYOK-DEV-01）。
 * 客户端不持久化、不回显——密钥经后端 ent::byok 送网关后即清零（X-FORBID-001）。
 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-API-AG-AG-TURN-017
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=ProviderAndSecret | out=StoredByokKey | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function uploadByok(provider: string, key: string): Promise<void> {
  await invoke("byok_upload", { provider, key });
}

/** dev GW `/models` 预设模型条目（TERM-AG-010，桌面端仅消费；可选携带 V2 声明式能力/容量元数据）。 */
export interface PresetModelDto {
  provider: string;
  model: string;
  label: string;
  source: string;
  driver?: string;
  limits?: Record<string, unknown>;
  capabilities?: Record<string, unknown>;
}

/** 拉取预设模型清单（AG-MODEL-CATALOG / TERM-AG-010）：经后端 ent::gateway fetch_preset_models。 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-QUERY-AG-AG-TURN-081
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=NoInput | out=PresetModelList | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function listPresetModels(forceRefresh = false): Promise<PresetModelDto[]> {
  const models = await invoke<PresetModelDto[]>("list_models", { forceRefresh });
  return Array.isArray(models) ? models : [];
}

/** dev GW 已配置 BYOK provider（脱敏 key_preview，不回显明文）。 */
export interface ByokProviderStatus {
  provider: string;
  key_preview: string;
}

/** 查询已配置 BYOK provider 状态（AG-MODEL-CATALOG / PI-GW-02）。 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-QUERY-AG-AG-TURN-082
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=NoInput | out=ByokProviderList | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function byokListProviders(): Promise<ByokProviderStatus[]> {
  const providers = await invoke<ByokProviderStatus[]>("byok_list_providers");
  return Array.isArray(providers) ? providers : [];
}

/** 删除指定 provider 的 BYOK 密钥（立即生效）。 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-API-AG-AG-TURN-018
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=ProviderId | out=DeletedByokKey | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function byokDeleteKey(provider: string): Promise<void> {
  await invoke("byok_delete_key", { provider });
}

/** AE-FOLLOWUP-02 · 脱敏 BYOK 真实连通性探活结果（不含明文密钥）。 */
export interface ByokConnectionTestResult {
  reachable: boolean;
  provider: string;
  model?: string | null;
  latencyMs?: number;
  errorCode?: string | null;
  message?: string;
}

/** AE-FOLLOWUP-02 · 测试当前用户已配置 BYOK provider 的真实上游连通性（零密钥参数）。 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-API-AG-AG-TURN-019
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=ProviderAndCredential | out=ConnectionTestResult | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function byokTestConnection(
  provider: string,
  model?: string,
): Promise<ByokConnectionTestResult> {
  return invoke<ByokConnectionTestResult>("byok_test_connection", {
    provider,
    model: model?.trim() || null,
  });
}

/** 辅助请求（⌘K 内联改写 / ⌘J 续写补全）。 */
export interface AssistReq {
  requestId: string;
  kind: "inline" | "autocomplete";
  docPath: string;
  loadSeq: number;
  blockId: string;
  start: number;
  end: number;
  instruction?: string; // inline：改写指令
  selection?: string; // inline：选区原文
  prefix?: string; // autocomplete：光标前文本
  before?: string; // 触发锚点前文指纹
  after?: string; // 触发锚点后文指纹
  baseText?: string; // inline refine：上一轮候选
  /** 调用模型（provider/model 标识符，不含密钥；调用点按能力偏好解析传入，BR-AG-DATA-007）。缺省由后端按 provider 默认模型。 */
  provider?: string;
  model?: string;
  /** 可选流式增量回调（inline 模式由后端 Channel 实时推送 chunk）。 */
  onChunk?: (chunk: string) => void;
}

export interface AssistResponse {
  requestId: string;
  candidate: string | null;
  candidates: string[];
  failureReason: string | null;
}

/**
 * 经 `ag_request_assist`（独立命令；后端门禁前置 + 网关单次产出 + SM-AG-03 驱动/广播，A-AG-I-P-01）取候选。
 * 前端在 SM-AG-03 节流后调用；门禁不可用/失败/空产出 → 空候选 + failureReason（静默不提供，不打断编辑，SM-AG-03）。
 */
/**
 * @GOV
 * codes:    BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-002
 * type:     EFFECT
 * chain:    AG-ASSIST
 * rules:    BR-AG-STATE-003
 * term_ref: TERM-AG-003, TERM-AG-004
 * boundary: in=AssistReq | consumer=BR-AG-STATE-003
 *           | out=AssistResponse(candidatesOrInternalFailureReasonPreserved)
 *           | delegate=ag_request_assist
 *           | does_not=swallow_invoke_error_as_reasonless_empty_state
 */
export async function requestAssist(req: AssistReq): Promise<AssistResponse> {
  let unlistenChunk: UnlistenFn | null = null;
  try {
    if (req.onChunk && req.kind === "inline") {
      try {
        unlistenChunk = await listen<{ requestId?: string; chunk?: string }>("ag-assist-chunk", (event) => {
          const payload = event.payload;
          if (payload?.requestId === req.requestId && typeof payload.chunk === "string" && payload.chunk.length > 0) {
            req.onChunk?.(payload.chunk);
          }
        });
      } catch {
        // 非 Tauri 测试环境无事件总线时降级为终态一次性返回
      }
    }
    const r = await invoke<{
      request_id?: string;
      candidate?: string | null;
      candidates?: string[];
      failure_reason?: string | null;
    }>("ag_request_assist", {
      assistId: req.requestId,
      kind: req.kind,
      docPath: req.docPath,
      loadSeq: req.loadSeq,
      blockId: req.blockId,
      start: req.start,
      end: req.end,
      instruction: req.instruction,
      selection: req.selection,
      prefix: req.prefix,
      before: req.before,
      after: req.after,
      baseText: req.baseText,
      provider: req.provider,
      model: req.model,
    });
    return {
      requestId: r.request_id ?? req.requestId,
      candidate: r.candidate ?? null,
      candidates: Array.isArray(r.candidates) ? r.candidates.filter((item) => typeof item === "string") : [],
      failureReason: typeof r.failure_reason === "string" ? r.failure_reason : null,
    };
  } catch {
    return {
      requestId: req.requestId,
      candidate: null,
      candidates: [],
      failureReason: "invoke_error",
    };
  } finally {
    unlistenChunk?.();
  }
}

export type AssistFinishEvent = "accept" | "dismiss" | "anchor_lost";

/**
 * 回写 SM-AG-03 终态。该命令只广播辅助回合生命周期，不修改编辑器内容。
 */
/**
 * @GOV
 * codes:    BR-AG-DATA-011-EFFECT-AG-AG-TURN-128
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-011
 * boundary: in=AssistSessionId | out=FinishedAssist | effect=memory | does_not=own_db_truth | consumer=BR-AG-DATA-011
 */
export async function finishAssist(requestId: string, event: AssistFinishEvent): Promise<void> {
  try {
    await invoke("ag_finish_assist", { assistId: requestId, event });
  } catch {
    // 终态回写失败不得打断编辑；状态机观测缺口由治理/日志追踪。
  }
}
