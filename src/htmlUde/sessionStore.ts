import {
  buildFrozenPrintHtml,
  buildHotPatchEnvelope,
  renderHtmlSnapshotToPngDataUrl,
} from "./inspectorRuntime";
import { executeHtmlUdeOperations } from "./ops";
import { buildHtmlParseMap } from "./parseMap";
import type {
  HtmlCanvasInteractionMode,
  HtmlCanvasWidthPreset,
  HtmlHotPatchCommand,
  HtmlIntegrityDiagnosis,
  HtmlJournalEntry,
  HtmlJournalOrigin,
  HtmlJournalReplayResult,
  HtmlParseMap,
  HtmlProbeReportV2,
  HtmlRejectProposalResult,
  HtmlRuntimeProbeReport,
  HtmlTrustState,
  HtmlUdeCommitResult,
  HtmlUdeOp,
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
 * boundary: in=WorkspaceHtmlPathAndSourceUpdates | out=IsomorphicActiveAndHeadlessHtmlUdeSessionWithReplayableJournal | does_not=write_disk_directly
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
  /** ED-HTML-1-3：日志起点（显式保存后压缩为落盘源码）。 */
  originSource: string;
  /** 已完成事务日志（含 user / agent 双来源与 tombstone 屏蔽位）。 */
  journal: HtmlJournalEntry[];
  /** 已应用日志条数（撤销/重做游标）。 */
  journalCursor: number;
}

interface HtmlUdeSessionOptions {
  revision?: number;
  trustState?: HtmlTrustState;
  integrity?: HtmlIntegrityDiagnosis;
  journal?: HtmlJournalEntry[];
  journalCursor?: number;
  originSource?: string;
  resetJournal?: boolean;
}

const sessions = new Map<string, HtmlUdeSession>();
const previewFrames = new Map<string, HTMLIFrameElement>();
interface PendingProbeRequest {
  resolve: (result: HtmlLayoutProbeResponse) => void;
}
const pendingProbeRequests = new Map<string, PendingProbeRequest>();
let probeRequestSequence = 0;
const listeners = new Set<() => void>();
let journalSequence = 0;

function nextEntryId(): string {
  journalSequence += 1;
  return `hje-${Date.now().toString(36)}-${journalSequence}`;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-426
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndIframe | out=PreviewFrameRegistered | effect=memory | does_not=own_db_truth
 */
export function registerHtmlPreviewFrame(relPath: string, iframe: HTMLIFrameElement | null): void {
  if (!iframe) {
    previewFrames.delete(relPath);
    return;
  }
  previewFrames.set(relPath, iframe);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-427
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndHotPatch | out=HotPatchDispatched | effect=memory | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-428
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPath | out=PreviewEpochNumber | effect=memory | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-429
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionListener | out=SubscriptionDisposer | effect=memory | does_not=own_db_truth
 */
export function subscribeHtmlUdeSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-430
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentSourceAndOptions | out=UpsertedSession | effect=memory | does_not=own_db_truth
 */
export function upsertHtmlUdeSession(
  relPath: string,
  source: string,
  options?: HtmlUdeSessionOptions,
): HtmlUdeSession {
  const existing = sessions.get(relPath) ?? null;
  if (
    existing &&
    existing.source === source &&
    options?.revision === undefined &&
    options?.trustState === undefined &&
    options?.integrity === undefined &&
    options?.journal === undefined &&
    options?.resetJournal === undefined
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

  const resetJournal = options?.resetJournal === true;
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
    originSource: resetJournal
      ? source
      : (options?.originSource ?? existing?.originSource ?? source),
    journal: resetJournal ? [] : (options?.journal ?? existing?.journal ?? []),
    journalCursor: resetJournal
      ? 0
      : (options?.journalCursor ?? existing?.journalCursor ?? 0),
  };
  sessions.set(relPath, next);
  emitChange();
  return next;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-412
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=HtmlUdeSessionOrNull | does_not=own_decision
 */
export function getHtmlUdeSession(relPath: string | null | undefined): HtmlUdeSession | null {
  if (!relPath) return null;
  return sessions.get(relPath) ?? null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-431
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPathAndViewPatch | out=PatchedViewState | effect=memory | does_not=own_db_truth
 */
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

function makeJournalEntry(
  beforeSource: string,
  afterSource: string,
  options: { origin: HtmlJournalOrigin; diffId?: string; ops?: HtmlUdeOp[] },
): HtmlJournalEntry {
  const ops = options.ops && options.ops.length > 0 ? options.ops.slice() : undefined;
  return {
    entryId: nextEntryId(),
    origin: options.origin,
    ...(options.diffId ? { diffId: options.diffId } : {}),
    kind: ops ? "ops" : "source",
    ...(ops ? { ops } : {}),
    beforeSource,
    afterSource,
    tombstoned: false,
    timestamp: Date.now(),
  };
}

function withEntry(
  session: HtmlUdeSession,
  entry: HtmlJournalEntry,
): { journal: HtmlJournalEntry[]; journalCursor: number } {
  const journal = session.journal.slice(0, session.journalCursor);
  journal.push(entry);
  return { journal, journalCursor: journal.length };
}

/**
 * 提交一条完整源码变更（源码视图/整文档替换）并写入日志。
 * `ops` 存在时记录为可重放条目，否则记录为整篇编辑屏障。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-432
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentSourceAndOrigin | out=JournalEntryAppended | effect=memory | does_not=own_db_truth
 */
export function appendHtmlJournalEntry(
  relPath: string,
  nextSource: string,
  options: { origin: HtmlJournalOrigin; diffId?: string; ops?: HtmlUdeOp[]; beforeSource?: string },
): HtmlUdeSession | null {
  const cur = sessions.get(relPath);
  if (!cur) return null;
  if (nextSource === cur.source) return cur;
  const entry = makeJournalEntry(options.beforeSource ?? cur.source, nextSource, options);
  const { journal, journalCursor } = withEntry(cur, entry);
  return upsertHtmlUdeSession(relPath, nextSource, { journal, journalCursor });
}

/**
 * 从 `originSource` 确定性重放 `entries[0, cursor)`；`tombstoned` 条目被跳过。
 * 重放冲突（sid 失效/源码屏障漂移）显式返回，不静默覆盖。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-183
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=OriginSourceAndJournalEntries | out=ReplayedSource | does_not=own_decision
 */
export function replayHtmlJournal(
  originSource: string,
  entries: readonly HtmlJournalEntry[],
  cursor: number,
): HtmlJournalReplayResult {
  let current = originSource;
  let map = buildHtmlParseMap(current, 1);
  let revision = 1;
  let applied = 0;
  let tombstoned = 0;
  const limit = Math.max(0, Math.min(cursor, entries.length));
  for (let index = 0; index < limit; index += 1) {
    const entry = entries[index]!;
    if (entry.tombstoned) {
      tombstoned += 1;
      continue;
    }
    if (entry.kind === "ops" && entry.ops && entry.ops.length > 0) {
      const result = executeHtmlUdeOperations(current, map, revision, {
        operations: entry.ops,
        validateStructure: false,
        validateEnvelope: false,
      });
      if (!result.ok) {
        return {
          ok: false,
          source: current,
          appliedEntries: applied,
          tombstonedEntries: tombstoned,
          conflict: {
            entryId: entry.entryId,
            reason: result.errors[0]?.code ?? "REPLAY_OPERATION_FAILED",
          },
        };
      }
      current = result.nextSource;
      revision = result.nextRevision;
      map = buildHtmlParseMap(current, revision);
      applied += 1;
      continue;
    }
    if (current === entry.afterSource) {
      applied += 1;
      continue;
    }
    if (current === entry.beforeSource) {
      current = entry.afterSource;
      revision += 1;
      map = buildHtmlParseMap(current, revision);
      applied += 1;
      continue;
    }
    return {
      ok: false,
      source: current,
      appliedEntries: applied,
      tombstonedEntries: tombstoned,
      conflict: { entryId: entry.entryId, reason: "SOURCE_BARRIER_DRIFT" },
    };
  }
  return { ok: true, source: current, appliedEntries: applied, tombstonedEntries: tombstoned };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-413
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=UndoAvailableBoolean | does_not=own_decision
 */
export function canUndoHtmlUdeSession(relPath: string): boolean {
  const cur = sessions.get(relPath);
  return Boolean(cur && cur.journalCursor > 0);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-414
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=RedoAvailableBoolean | does_not=own_decision
 */
export function canRedoHtmlUdeSession(relPath: string): boolean {
  const cur = sessions.get(relPath);
  return Boolean(cur && cur.journalCursor < cur.journal.length);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-433
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=UndoResult | effect=memory | does_not=own_db_truth
 */
export function undoHtmlUdeSession(relPath: string): { ok: boolean; source?: string; reason?: string } {
  const cur = sessions.get(relPath);
  if (!cur || cur.journalCursor <= 0) return { ok: false, reason: "NOTHING_TO_UNDO" };
  const cursor = cur.journalCursor - 1;
  const replay = replayHtmlJournal(cur.originSource, cur.journal, cursor);
  if (!replay.ok) return { ok: false, reason: replay.conflict?.reason ?? "REPLAY_CONFLICT" };
  upsertHtmlUdeSession(relPath, replay.source, {
    revision: cur.docRevision + 1,
    journal: cur.journal,
    journalCursor: cursor,
  });
  return { ok: true, source: replay.source };
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-434
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=RedoResult | effect=memory | does_not=own_db_truth
 */
export function redoHtmlUdeSession(relPath: string): { ok: boolean; source?: string; reason?: string } {
  const cur = sessions.get(relPath);
  if (!cur || cur.journalCursor >= cur.journal.length) return { ok: false, reason: "NOTHING_TO_REDO" };
  const cursor = cur.journalCursor + 1;
  const replay = replayHtmlJournal(cur.originSource, cur.journal, cursor);
  if (!replay.ok) return { ok: false, reason: replay.conflict?.reason ?? "REPLAY_CONFLICT" };
  upsertHtmlUdeSession(relPath, replay.source, {
    revision: cur.docRevision + 1,
    journal: cur.journal,
    journalCursor: cursor,
  });
  return { ok: true, source: replay.source };
}

/**
 * 精准拒绝单张 AI 提案：把该 `diffId` 的日志条目标记 tombstone 后从 `originSource` 重放，
 * 保留所有未屏蔽的人工/其它 AI 条目；无法安全重放时返回冲突并提示调用方整篇回退。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-435
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPathAndDiffId | out=RejectProposalResult | effect=memory | does_not=own_db_truth
 */
export function rejectHtmlUdeProposal(relPath: string, diffId: string): HtmlRejectProposalResult {
  const cur = sessions.get(relPath);
  if (!cur) return { ok: false, preservedUserOps: 0 };
  const journal = cur.journal.map((entry) =>
    entry.diffId === diffId ? { ...entry, tombstoned: true } : entry,
  );
  const preservedUserOps = journal
    .slice(0, cur.journalCursor)
    .filter((entry) => !entry.tombstoned && entry.origin === "user").length;
  const replay = replayHtmlJournal(cur.originSource, journal, cur.journalCursor);
  if (!replay.ok) {
    return {
      ok: false,
      preservedUserOps,
      fallbackFullRollback: true,
      ...(replay.conflict ? { conflict: replay.conflict } : {}),
    };
  }
  upsertHtmlUdeSession(relPath, replay.source, {
    revision: cur.docRevision + 1,
    journal,
    journalCursor: cur.journalCursor,
  });
  return { ok: true, nextSource: replay.source, preservedUserOps };
}

/** 接受单张 AI 提案：封存其日志条目（此后不可再被 reject）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-436
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPathAndDiffId | out=AcceptProposalResult | effect=memory | does_not=own_db_truth
 */
export function acceptHtmlUdeProposal(
  relPath: string,
  diffId: string,
): { ok: boolean; acceptedEntries: number } {
  const cur = sessions.get(relPath);
  if (!cur) return { ok: false, acceptedEntries: 0 };
  let acceptedEntries = 0;
  const journal = cur.journal.map((entry) => {
    if (entry.diffId !== diffId || entry.accepted) return entry;
    acceptedEntries += 1;
    return { ...entry, accepted: true, tombstoned: false };
  });
  if (acceptedEntries > 0) {
    upsertHtmlUdeSession(relPath, cur.source, { journal, journalCursor: cur.journalCursor });
  }
  return { ok: acceptedEntries > 0, acceptedEntries };
}

/** 显式保存后压缩日志：以落盘源码为新起点，清空历史。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-437
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPathAndSavedSource | out=CompactedSession | effect=memory | does_not=own_db_truth
 */
export function compactHtmlUdeSessionOnSave(
  relPath: string,
  savedSource: string,
): HtmlUdeSession | null {
  const cur = sessions.get(relPath);
  if (!cur) return null;
  return upsertHtmlUdeSession(relPath, savedSource, {
    revision: cur.docRevision + 1,
    resetJournal: true,
  });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-438
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndTransactionRequest | out=TransactionResult | effect=memory | does_not=own_db_truth
 */
export function runHtmlUdeSessionTransaction(
  relPath: string,
  request: HtmlUdeTransactionRequest,
  journal?: { origin: HtmlJournalOrigin; diffId?: string },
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
  const beforeSource = cur.source;
  const result = executeHtmlUdeOperations(cur.source, cur.parseMap, cur.docRevision, request);
  if (result.ok && !request.dryRun && result.nextSource !== cur.source) {
    const entry = makeJournalEntry(beforeSource, result.nextSource, {
      origin: journal?.origin ?? "user",
      ...(journal?.diffId ? { diffId: journal.diffId } : {}),
      ops: request.operations,
    });
    const { journal: nextJournal, journalCursor } = withEntry(cur, entry);
    upsertHtmlUdeSession(relPath, result.nextSource, {
      revision: result.nextRevision,
      journal: nextJournal,
      journalCursor,
    });
  }
  return result;
}

/**
 * 保存前出站守卫：确保剥离任何临时检视属性，且绝无未展开的 `binder-vault://` 句柄残留。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-184
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceText | out=SerializedDiskSource | does_not=own_decision
 */
export function serializeHtmlUdeForDisk(source: string): string {
  if (source.includes(VAULT_TOKEN_PREFIX)) {
    throw new Error("UNRESOLVED_VAULT_TOKEN: 检测到未展开的 Vault 句柄，已拒绝写入磁盘");
  }
  return source.replace(/\sdata-binder-sid="[^"]*"/gi, "");
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-439
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=ClearedSession | effect=memory | does_not=own_db_truth
 */
export function clearHtmlUdeSession(relPath: string): void {
  previewFrames.delete(relPath);
  if (sessions.delete(relPath)) {
    emitChange();
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-440
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=AllSessionsCleared | effect=memory | does_not=own_db_truth
 */
export function clearAllHtmlUdeSessions(): void {
  previewFrames.clear();
  if (sessions.size > 0) {
    sessions.clear();
    emitChange();
  }
}

export interface HtmlLayoutProbeResponse {
  ok: boolean;
  report?: HtmlProbeReportV2;
  stale?: boolean;
  error?: string;
}

export interface HtmlVisualCaptureResponse {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

function probeRequestKey(relPath: string, requestId: string): string {
  return `${relPath}::${requestId}`;
}

/**
 * ED-HTML-3-1：向当前保活/可见画布 iframe 触发一次 `run_probe` 并等待真实 `HtmlProbeReportV2`。
 * 超时后回退最近一次「同内容指纹」的运行态报告（`stale: true`）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-352
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndTimeout | out=LayoutProbeResult | does_not=own_decision
 */
export function requestActiveHtmlLayoutProbe(
  relPath: string,
  timeoutMs = 1500,
): Promise<HtmlLayoutProbeResponse> {
  const session = sessions.get(relPath);
  if (!session) return Promise.resolve({ ok: false, error: "HTML_SESSION_UNAVAILABLE" });
  const frame = previewFrames.get(relPath);
  const target = frame?.contentWindow;
  if (!target) return Promise.resolve({ ok: false, error: "HOST_UNAVAILABLE" });
  probeRequestSequence += 1;
  const requestId = `probe-${Date.now().toString(36)}-${probeRequestSequence}`;
  const key = probeRequestKey(relPath, requestId);
  return new Promise<HtmlLayoutProbeResponse>((resolve) => {
    const timer = setTimeout(() => {
      pendingProbeRequests.delete(key);
      const latest = sessions.get(relPath);
      const cached = latest?.lastProbeReport as HtmlProbeReportV2 | null;
      if (cached && cached.mode === "runtime" && cached.sourceHash === latest?.contentHash) {
        resolve({ ok: true, report: cached, stale: true });
      } else {
        resolve({ ok: false, error: "PROBE_TIMEOUT" });
      }
    }, Math.max(200, timeoutMs));
    pendingProbeRequests.set(key, {
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result);
      },
    });
    try {
      target.postMessage(
        buildHotPatchEnvelope(session.previewEpoch, { kind: "run_probe", requestId }),
        "*",
      );
    } catch (error) {
      pendingProbeRequests.delete(key);
      clearTimeout(timer);
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
}

/** 由画布消息监听器回填探针响应（requestId 精确匹配，避免跨请求串线）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-353
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndReport | out=ResolvedProbeResult | does_not=own_decision
 */
export function resolveHtmlProbeRequest(
  relPath: string,
  requestId: string | undefined,
  report: HtmlProbeReportV2,
): boolean {
  if (!requestId) return false;
  const pending = pendingProbeRequests.get(probeRequestKey(relPath, requestId));
  if (!pending) return false;
  pendingProbeRequests.delete(probeRequestKey(relPath, requestId));
  pending.resolve({ ok: true, report });
  return true;
}

/**
 * ED-HTML-3-1：冻结视口截图 → PNG dataURL。只在画布已挂载（保活/可见）时可用，
 * 输出真实页面像素而非 cross-origin iframe 白框。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-354
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=DocumentRelPathAndCaptureOptions | out=VisualCaptureResult | does_not=own_decision
 */
export async function requestActiveHtmlVisualCapture(
  relPath: string,
  options?: { maxWidth?: number; maxHeight?: number },
): Promise<HtmlVisualCaptureResponse> {
  const session = sessions.get(relPath);
  if (!session) return { ok: false, error: "HTML_SESSION_UNAVAILABLE" };
  if (!previewFrames.get(relPath)) return { ok: false, error: "HOST_UNAVAILABLE" };
  const frozen = buildFrozenPrintHtml(session.source, {
    canvasWidth: session.canvasWidth,
    title: relPath,
  });
  const rendered = await renderHtmlSnapshotToPngDataUrl(frozen, options);
  return rendered;
}
