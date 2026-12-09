/**
 * SYS 统一前端 IPC 客户端（A-SYS-I-P-02 §3/§4 · BR-SYS-DATA-003 / BR-SYS-OBS-002 / X-SEQ-002）。
 *
 * 所有经 `dispatch` 信封触达 Rust 后端的 Service 统一复用本模块，消除散落重复包装：
 * - 统一构造 `{ command, correlation_id, params }` 请求信封；
 * - 统一强制 `IpcError(code, message, retriable, reauth_required)` 四字段错误形状；
 * - 当后端返回 `reauth_required === true` 时触发全局只读通知钩子（由壳层接入 `acctStore`，本模块零反向依赖业务 store）。
 */

import { invoke } from "@tauri-apps/api/core";

export interface IpcError {
  code: string;
  message: string;
  retriable: boolean;
  reauth_required: boolean;
}

export interface CommandRequest {
  command: string;
  correlation_id: string;
  params: Record<string, unknown>;
}

export interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: IpcError;
}

export type IpcReauthListener = (error: IpcError, command: string) => void;

const reauthListeners = new Set<IpcReauthListener>();
let correlationSeq = 0;

/** 订阅任意 `dispatch` 命令返回的 `reauth_required: true` 信号（幂等可退订）。 */
/**
 * @GOV
 * codes:    BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-008
 * type:     EFFECT
 * chain:    CLOUD-AUTH
 * rules:    BR-ACCT-STATE-001
 * boundary: in=ReauthListener | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth | consumer=BR-ACCT-STATE-001
 */
export function onIpcReauthRequired(listener: IpcReauthListener): () => void {
  reauthListeners.add(listener);
  return () => {
    reauthListeners.delete(listener);
  };
}

function notifyReauthRequired(error: IpcError, command: string): void {
  for (const listener of reauthListeners) {
    try {
      listener(error, command);
    } catch {
      // 通知钩子异常不得掩盖原始 IPC 错误。
    }
  }
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-006
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=UnknownErrorValue | out=IpcErrorBoolean | does_not=own_decision
 */
export function isIpcError(error: unknown): error is IpcError {
  if (!error || typeof error !== "object") return false;
  const candidate = error as Partial<IpcError>;
  return typeof candidate.code === "string" && typeof candidate.message === "string";
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-007
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=UnknownErrorValue | out=ReauthRequiredBoolean | does_not=own_decision
 */
export function isReauthRequiredError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      (error as { reauth_required?: unknown }).reauth_required === true,
  );
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-008
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=IpcErrorValue | out=FormattedIpcErrorText | does_not=own_decision
 */
export function formatIpcError(error: unknown): string {
  if (isIpcError(error)) {
    return `[${error.code}] ${error.message}`;
  }
  return String(error);
}

function normalizeIpcError(raw: Partial<IpcError>, command: string): IpcError {
  return {
    code: typeof raw.code === "string" && raw.code.trim() ? raw.code : "IPC_UNKNOWN_ERROR",
    message: typeof raw.message === "string" ? raw.message : `${command} 调用失败`,
    retriable: raw.retriable === true,
    reauth_required: raw.reauth_required === true,
  };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-003-API-SYS-IPC-CALL-006, BR-SYS-OBS-002-API-SYS-IPC-CALL-006
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003, BR-SYS-OBS-002
 * boundary: in=RegisteredCommandNameParamsAndCorrelationPrefix | out=TypedCommandResultOrNormalizedIpcErrorWithReauthHook | does_not=bypass_dispatch_envelope_or_mutate_domain_stores
 */
export async function callCommand<T>(
  command: string,
  params: Record<string, unknown> = {},
  prefix = "ipc",
): Promise<T> {
  correlationSeq += 1;
  const request: CommandRequest = {
    command,
    correlation_id: `${prefix}-${Date.now()}-${correlationSeq}`,
    params,
  };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response?.error) {
    const normalized = normalizeIpcError(response.error, command);
    if (normalized.reauth_required) {
      notifyReauthRequired(normalized, command);
    }
    throw normalized;
  }
  if (!response || response.result === undefined) {
    throw {
      code: "IPC_EMPTY_RESULT",
      message: `${command} 无返回`,
      retriable: false,
      reauth_required: false,
    } satisfies IpcError;
  }
  return response.result;
}
