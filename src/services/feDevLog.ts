import { invoke } from "@tauri-apps/api/core";

export type FeDevLogLevel = "TRACE" | "DEBUG" | "INFO" | "WARN" | "ERROR";
export type FeDevLogSource = "FE" | "OFFSCREEN";

export interface FeDevLogEntry {
  source?: FeDevLogSource;
  layer: string;
  level: FeDevLogLevel;
  traceId?: string;
  sessionId?: string;
  roundIndex?: number;
  event: string;
  summary: string;
  meta?: Record<string, unknown>;
  feTsMs?: number;
  spanId?: string;
  parentSpanId?: string;
  durationMs?: number;
  status?: string;
  errorCode?: string;
}

export interface FeDevLogOptions {
  source?: FeDevLogSource;
  traceId?: string;
  sessionId?: string;
  roundIndex?: number;
  meta?: Record<string, unknown>;
  spanId?: string;
  parentSpanId?: string;
  durationMs?: number;
  status?: string;
  errorCode?: string;
}

const SENSITIVE_META_KEYS = new Set([
  "prompt",
  "content",
  "messages",
  "text",
  "response",
  "body",
  "html",
  "markdown",
  "authorization",
  "apikey",
  "api_key",
  "token",
  "sessiontoken",
  "session_token",
  "secret",
  "password",
  "cookie",
  "privatekey",
  "private_key",
]);

const SENSITIVE_KEY_SUBSTRINGS = ["secret", "token", "apikey", "api_key", "password", "auth"];

function isSensitiveFeMetaKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SENSITIVE_META_KEYS.has(lower)) return true;
  return SENSITIVE_KEY_SUBSTRINGS.some((s) => lower.includes(s));
}

function redactHostAbsPath(raw: string): string {
  if (raw.startsWith("/Users/") || raw.startsWith("/home/") || raw.startsWith("C:\\") || raw.startsWith("D:\\")) {
    return "[REDACTED_HOST_PATH]";
  }
  return raw.length > 256 ? `${raw.slice(0, 253)}...` : raw;
}

/**
 * @GOV
 * codes:    BR-AG-OBS-002-GUARD-AG-AG-TURN-107
 * type:     GUARD
 * chain:    AG-TURN, AG-VISUAL-WORKBENCH
 * rules:    BR-AG-OBS-002
 * term_ref: TERM-AG-001
 * boundary: in=FrontendTraceMetaRecord | out=SanitizedScalarMetaRecord（剔除正文/凭据键并截断宿主机绝对路径） | does_not=mutateBusinessStateOrEmitRawDocumentContent
 */
export function sanitizeFeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, val] of Object.entries(meta)) {
    if (count >= 32) break;
    if (isSensitiveFeMetaKey(key)) continue;
    if (val === null || typeof val === "boolean" || typeof val === "number") {
      out[key] = val;
      count += 1;
    } else if (typeof val === "string") {
      out[key] = redactHostAbsPath(val);
      count += 1;
    } else if (Array.isArray(val)) {
      const safeItems = val
        .slice(0, 16)
        .filter((item) => typeof item === "string" || typeof item === "number" || typeof item === "boolean")
        .map((item) => (typeof item === "string" ? redactHostAbsPath(item) : item));
      out[key] = safeItems;
      count += 1;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const devLogQueue: FeDevLogEntry[] = [];
let devLogFlushTimer: ReturnType<typeof setTimeout> | null = null;
let pagehideHooked = false;

function ensurePagehideFlushHook(): void {
  if (pagehideHooked || typeof window === "undefined") return;
  pagehideHooked = true;
  window.addEventListener("pagehide", () => {
    flushDevLogQueue();
  });
}

/**
 * @GOV
 * codes:    BR-AG-OBS-003-EFFECT-AG-AG-TURN-108
 * type:     EFFECT
 * chain:    AG-TURN, AG-VISUAL-WORKBENCH
 * rules:    BR-AG-OBS-003
 * term_ref: TERM-AG-001
 * boundary: in=QueuedFrontendDevLogEntries | out=BestEffortAsyncIpcBatchToAgDevLogIngest | effect=IPC-ag_dev_log_ingest | does_not=throwOnIpcErrorOrBlockUiInteraction
 */
export function flushDevLogQueue(): void {
  if (devLogFlushTimer) {
    clearTimeout(devLogFlushTimer);
    devLogFlushTimer = null;
  }
  if (devLogQueue.length === 0) return;
  const batch = devLogQueue.splice(0, devLogQueue.length);
  void invoke("ag_dev_log_ingest", { entries: batch }).catch(() => undefined);
}

/**
 * @GOV
 * codes:    BR-AG-OBS-003-EFFECT-AG-AG-TURN-110
 * type:     EFFECT
 * chain:    AG-TURN, AG-VISUAL-WORKBENCH
 * rules:    BR-AG-OBS-003
 * term_ref: TERM-AG-001
 * boundary: in=WorkspaceResetOrTestTeardownSignal | out=ClearedFrontendDevLogQueueAndTimer | effect=memory | does_not=emitIpcOrThrow
 */
export function resetDevLogQueue(): void {
  if (devLogFlushTimer !== null) {
    clearTimeout(devLogFlushTimer);
    devLogFlushTimer = null;
  }
  devLogQueue.length = 0;
}

/**
 * @GOV
 * codes:    BR-AG-OBS-002-EFFECT-AG-AG-TURN-109, BR-AG-OBS-003-EFFECT-AG-AG-TURN-109
 * type:     EFFECT
 * chain:    AG-TURN, AG-VISUAL-WORKBENCH
 * rules:    BR-AG-OBS-002, BR-AG-OBS-003
 * term_ref: TERM-AG-001
 * boundary: in=FrontendOrOffscreenTraceEventAndOptions | out=QueuedSanitizedFeDevLogEntry（仅 DEV + Tauri 运行时入队，生产构建静默空操作） | effect=memory | does_not=emitInProductionOrLeakSecretsOrBlockCaller
 */
export function devTrace(
  layer: string,
  level: FeDevLogLevel,
  event: string,
  summary: string,
  opts?: FeDevLogOptions,
): void {
  if (!import.meta.env.DEV) return;
  const hasTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!hasTauri) return;
  ensurePagehideFlushHook();
  devLogQueue.push({
    source: opts?.source ?? "FE",
    layer,
    level,
    event,
    summary: redactHostAbsPath(summary),
    traceId: opts?.traceId,
    sessionId: opts?.sessionId,
    roundIndex: opts?.roundIndex,
    meta: sanitizeFeMeta(opts?.meta),
    feTsMs: Date.now(),
    spanId: opts?.spanId,
    parentSpanId: opts?.parentSpanId,
    durationMs: opts?.durationMs,
    status: opts?.status,
    errorCode: opts?.errorCode,
  });
  if (!devLogFlushTimer) {
    devLogFlushTimer = setTimeout(flushDevLogQueue, 25);
  }
}
