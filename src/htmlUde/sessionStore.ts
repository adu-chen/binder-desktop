import { buildHotPatchEnvelope } from "./inspectorRuntime";
import { executeHtmlUdeOperations } from "./ops";
import { buildHtmlParseMap } from "./parseMap";
import type {
  HtmlCanvasInteractionMode,
  HtmlCanvasWidthPreset,
  HtmlHotPatchCommand,
  HtmlIntegrityDiagnosis,
  HtmlParseMap,
  HtmlRuntimeProbeReport,
  HtmlTrustState,
  HtmlUdeCommitResult,
  HtmlUdeTransactionRequest,
  VaultProjection,
} from "./types";
import {
  computeHtmlContentHash,
  foldHtmlVault,
  inspectHtmlSourceIntegrity,
  VAULT_TOKEN_PREFIX,
} from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-164
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010, BR-CORE-STATE-001
 * boundary: in=WorkspaceHtmlPathAndSourceUpdates | out=IsomorphicActiveAndHeadlessHtmlUdeSession | does_not=write_disk_directly
 */

export interface HtmlUdeSession {
  relPath: string;
  source: string;
  docRevision: number;
  /** 预览 iframe 纪元（仅在重建 iframe 时递增，热补丁不递增，防止 postMessage 版本围栏漂移）。 */
  previewEpoch: number;
  contentHash: string;
  parseMap: HtmlParseMap;
  vault: VaultProjection;
  integrity: HtmlIntegrityDiagnosis;
  trustState: HtmlTrustState;
  canvasWidth: HtmlCanvasWidthPreset;
  interactionMode: HtmlCanvasInteractionMode;
  selectedSid: number | null;
  splitSourceOpen: boolean;
  vaultFoldEnabled: boolean;
  lastProbeReport: HtmlRuntimeProbeReport | null;
  lastFrozenPrintHtml: string | null;
}

const sessions = new Map<string, HtmlUdeSession>();
const previewFrames = new Map<string, HTMLIFrameElement>();
const listeners = new Set<() => void>();

export function registerHtmlPreviewFrame(relPath: string, iframe: HTMLIFrameElement | null): void {
  if (!iframe) {
    previewFrames.delete(relPath);
    return;
  }
  previewFrames.set(relPath, iframe);
}

export function dispatchHtmlHotPatch(relPath: string, patch: HtmlHotPatchCommand): boolean {
  const frame = previewFrames.get(relPath);
  const session = sessions.get(relPath);
  if (!frame?.contentWindow || !session) return false;
  try {
    frame.contentWindow.postMessage(buildHotPatchEnvelope(session.previewEpoch, patch), "*");
    return true;
  } catch {
    return false;
  }
}

export function bumpHtmlPreviewEpoch(relPath: string): number {
  const cur = sessions.get(relPath);
  if (!cur) return 1;
  const nextEpoch = cur.previewEpoch + 1;
  sessions.set(relPath, { ...cur, previewEpoch: nextEpoch });
  emitChange();
  return nextEpoch;
}

function emitChange(): void {
  for (const fn of listeners) fn();
}

export function subscribeHtmlUdeSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function upsertHtmlUdeSession(
  relPath: string,
  source: string,
  options?: {
    revision?: number;
    trustState?: HtmlTrustState;
    integrity?: HtmlIntegrityDiagnosis;
  },
): HtmlUdeSession {
  const existing = sessions.get(relPath) ?? null;
  if (
    existing &&
    existing.source === source &&
    options?.revision === undefined &&
    options?.trustState === undefined &&
    options?.integrity === undefined
  ) {
    return existing;
  }
  const docRevision =
    options?.revision ?? (existing ? existing.docRevision + 1 : 1);
  const parseMap = buildHtmlParseMap(source, docRevision, existing?.parseMap ?? null);
  const vault = foldHtmlVault(source);
  const localIntegrity = inspectHtmlSourceIntegrity(source);
  const mergedIntegrity: HtmlIntegrityDiagnosis = options?.integrity
    ? {
        ok: options.integrity.ok && localIntegrity.ok,
        truncated: options.integrity.truncated || localIntegrity.truncated,
        digestMismatch: options.integrity.digestMismatch,
        diskSha256: options.integrity.diskSha256,
      }
    : localIntegrity;

  const nextSelected =
    existing?.selectedSid && parseMap.bySid.has(existing.selectedSid)
      ? existing.selectedSid
      : null;

  const next: HtmlUdeSession = {
    relPath,
    source,
    docRevision,
    previewEpoch: existing?.previewEpoch ?? 1,
    contentHash: computeHtmlContentHash(source),
    parseMap,
    vault,
    integrity: mergedIntegrity,
    trustState: options?.trustState ?? existing?.trustState ?? "untrusted",
    canvasWidth: existing?.canvasWidth ?? 840,
    interactionMode: existing?.interactionMode ?? "inspect",
    selectedSid: nextSelected,
    splitSourceOpen: existing?.splitSourceOpen ?? false,
    vaultFoldEnabled: existing?.vaultFoldEnabled ?? true,
    lastProbeReport: existing?.lastProbeReport ?? null,
    lastFrozenPrintHtml: existing?.lastFrozenPrintHtml ?? null,
  };
  sessions.set(relPath, next);
  emitChange();
  return next;
}

export function getHtmlUdeSession(relPath: string | null | undefined): HtmlUdeSession | null {
  if (!relPath) return null;
  return sessions.get(relPath) ?? null;
}

export function patchHtmlUdeViewState(
  relPath: string,
  patch: Partial<
    Pick<
      HtmlUdeSession,
      | "canvasWidth"
      | "interactionMode"
      | "selectedSid"
      | "splitSourceOpen"
      | "vaultFoldEnabled"
      | "trustState"
      | "integrity"
      | "lastProbeReport"
      | "lastFrozenPrintHtml"
    >
  >,
): HtmlUdeSession | null {
  const cur = sessions.get(relPath);
  if (!cur) return null;
  const next: HtmlUdeSession = { ...cur, ...patch };
  sessions.set(relPath, next);
  emitChange();
  return next;
}

export function runHtmlUdeSessionTransaction(
  relPath: string,
  request: HtmlUdeTransactionRequest,
): HtmlUdeCommitResult {
  const cur = sessions.get(relPath);
  if (!cur) {
    return {
      ok: false,
      nextSource: "",
      appliedPatches: [],
      nextRevision: 0,
      nextContentHash: "",
      errors: [{ index: -1, code: "INVALID_OPERATION", message: `HTML-UDE 会话尚未建立: ${relPath}` }],
    };
  }
  const result = executeHtmlUdeOperations(cur.source, cur.parseMap, cur.docRevision, request);
  if (result.ok && !request.dryRun && result.nextSource !== cur.source) {
    upsertHtmlUdeSession(relPath, result.nextSource, { revision: result.nextRevision });
  }
  return result;
}

/**
 * 保存前出站守卫：确保剥离任何临时检视属性，且绝无未展开的 `binder-vault://` 句柄残留。
 */
export function serializeHtmlUdeForDisk(source: string): string {
  if (source.includes(VAULT_TOKEN_PREFIX)) {
    throw new Error("UNRESOLVED_VAULT_TOKEN: 检测到未展开的 Vault 句柄，已拒绝写入磁盘");
  }
  return source.replace(/\sdata-binder-sid="[^"]*"/gi, "");
}

export function clearHtmlUdeSession(relPath: string): void {
  previewFrames.delete(relPath);
  if (sessions.delete(relPath)) {
    emitChange();
  }
}

export function clearAllHtmlUdeSessions(): void {
  previewFrames.clear();
  if (sessions.size > 0) {
    sessions.clear();
    emitChange();
  }
}
