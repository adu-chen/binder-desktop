import { invoke } from "@tauri-apps/api/core";
import { edStore, type ContentFormat, type EditFormat, type OpenDocSnapshot } from "../store/edStore";
import { deStore, type DiffCardState, type DiffEffectStatus } from "../store/deStore";
import {
  collectAffectedTargetsForAwareness,
  collectCreatedBlockIdsForAwareness,
  deriveDiffAnchor,
  projectSupersededDiffLinks,
  summarizeDiffPairForAgent,
} from "../diffCore";
import { tabsStore } from "../store/tabsStore";
import { workspaceShell } from "../store/workspaceShell";
import { listActiveTables } from "./edTableOps";
import { projectDocumentImages } from "./edImageOps";
import { getActiveDocumentContent, getActiveEditor, getActiveEditorBinding } from "./edLocate";
import { getEditorUdeState } from "./edUdeBridge";
import { extractHeadlessBlockSnapshots } from "./edHeadlessPm";
import { getDocxV2Session } from "../docxEngine/v2SessionStore";
import type { JSONContent } from "@tiptap/core";
import { projectAgentEditableBlocks } from "./edBlockOps";
import type { ReferencePayload } from "./referencePayload";
import { devTrace } from "./feDevLog";

export type LegacyBlockRef = { relPath: string; blockId: string; text: string; start?: number; end?: number };

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-015
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=LegacyBlockRefGroups | out=MergedBlockRefList | does_not=own_decision
 */
export function mergeLegacyBlockRefs(...groups: LegacyBlockRef[][]): LegacyBlockRef[] {
  const seen = new Set<string>();
  return groups.flat().filter((reference) => {
    const key = JSON.stringify(reference);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const AGENT_CONTEXT_FACTS_VERSION = "agent-context-facts-v1" as const;

export interface AgentContextDocumentFact {
  relPath: string;
  source: OpenDocSnapshot["source"];
  editFormat: OpenDocSnapshot["editFormat"];
  contentFormat: OpenDocSnapshot["contentFormat"];
  dirty: boolean;
  baseline: string | null;
  sessionVersion: number;
  contentHash: string;
}

export interface AgentContextFacts {
  version: typeof AGENT_CONTEXT_FACTS_VERSION;
  workspaceId: string;
  turnId: string;
  activeDoc: AgentContextDocumentFact | null;
  openDocs: AgentContextDocumentFact[];
  selections: { relPath: string; blockId: string; start?: number; end?: number }[];
  proposalFacts: {
    diffId: string;
    sessionId: string;
    relPath: string;
    state: DiffCardState;
    effectStatus?: DiffEffectStatus;
    saved: boolean;
  }[];
}

function isBDocxSnapshot(snapshot: Pick<OpenDocSnapshot, "relPath" | "editFormat" | "contentFormat">): boolean {
  const lower = snapshot.relPath.toLowerCase();
  return lower.endsWith(".docx")
    && (snapshot.editFormat === "html" || snapshot.contentFormat === "html");
}

/**
 * @GOV
 * codes:    BR-AG-DATA-008-QUERY-AG-AG-TURN-069
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008
 * boundary: in=OpenDocSnapshot | out=OpenDocSnapshotWithDocxUdeVersionTruth | error_flow=caught_by=applyDocxUdeVersionTruth | consumer=BR-AG-DATA-008
 */
/**
 * F5（契约一版本真值唯一）：BDocx 活动/无头快照统一采用 DocxUde 的单一真值
 * `docRevision` + `doc-v1-*` hash，消除 `[RUNTIME CONTEXT UPDATE]` 与 `docx_inspect`/`docx_edit` 双轨哈希冲突。
 */
export function applyDocxUdeVersionTruth<T extends OpenDocSnapshot>(snapshot: T): T {
  if (!isBDocxSnapshot(snapshot)) return snapshot;
  try {
    const udeState = getEditorUdeState(snapshot.relPath);
    if (
      udeState
      && typeof udeState.docRevision === "number"
      && typeof udeState.contentHash === "string"
      && udeState.contentHash.startsWith("doc-v1-")
    ) {
      return {
        ...snapshot,
        sessionVersion: udeState.docRevision,
        contentHash: udeState.contentHash,
      };
    }
  } catch (err) {
    // 非浏览器/未挂载编辑器测试环境下安全回落既有快照口径（ADU §5.5 禁止静默 catch）
    console.debug("[AG-AG-TURN] applyDocxUdeVersionTruth fallback:", err instanceof Error ? err.message : String(err));
  }
  return snapshot;
}

function attachHeadlessStructuredSnapshots(snapshots: AgentOpenDocSnapshot[]): AgentOpenDocSnapshot[] {
  return snapshots.map((snap) => {
    if (snap.source !== "headless_editor_session" || snap.editFormat !== "html" || snap.blockSnapshots?.length) {
      return snap;
    }
    let pmDoc: JSONContent | null = getDocxV2Session(snap.relPath)?.pmDoc ?? null;
    if (!pmDoc) {
      try {
        const parsed = JSON.parse(snap.content) as JSONContent;
        if (parsed && typeof parsed === "object" && parsed.type === "doc") pmDoc = parsed;
      } catch {
        pmDoc = null;
      }
    }
    return pmDoc ? { ...snap, blockSnapshots: extractHeadlessBlockSnapshots(pmDoc) } : snap;
  });
}

/**
 * @GOV
 * codes:    BR-AG-DATA-008-DATA-AG-AG-TURN-041, BR-ED-DATA-008-DATA-AG-AG-TURN-041, BR-SYS-DATA-008-DATA-AG-AG-TURN-041
 * type:     DATA
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008, BR-ED-DATA-008, BR-SYS-DATA-008
 * term_ref: TERM-AG-020
 * boundary: in=ActiveWorkspaceOpenDocSnapshotsExplicitSelectionRefsAndProposalProjection | out=AgentContextFactsV1(noDocumentBodyNoAuthorization) | consumer=BR-AG-DATA-008,BR-SYS-DATA-008,BR-ED-DATA-008| does_not=copyDocumentBodyOrExpandCapabilityGrantOrExplicitEditTargetSet
 */
export function buildAgentContextFacts(
  turnId: string,
  sessionId: string,
  openDocs: OpenDocSnapshot[],
  references: ReferencePayload[],
  blockRefs: LegacyBlockRef[] = [],
): AgentContextFacts {
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (!workspaceId) throw new Error("AG_CONTEXT_FACTS_WORKSPACE_REQUIRED");
  const projectDocument = (rawSnapshot: OpenDocSnapshot): AgentContextDocumentFact => {
    const snapshot = applyDocxUdeVersionTruth(rawSnapshot);
    return {
      relPath: snapshot.relPath,
      source: snapshot.source,
      editFormat: snapshot.editFormat,
      contentFormat: snapshot.contentFormat,
      dirty: snapshot.dirty,
      baseline: snapshot.baseline == null ? null : String(snapshot.baseline),
      sessionVersion: snapshot.sessionVersion,
      contentHash: snapshot.contentHash,
    };
  };
  const projectedOpenDocs = openDocs.map(projectDocument);
  const activeDoc = projectedOpenDocs.find((doc) =>
    doc.source === "active_editor" || doc.source === "active_editor_session"
  ) ?? null;
  const referenceSelections = references.flatMap((reference) => reference.kind === "selection"
    ? [{
        relPath: reference.relPath,
        blockId: reference.blockId,
        ...(reference.start !== undefined ? { start: reference.start } : {}),
        ...(reference.end !== undefined ? { end: reference.end } : {}),
      }]
    : []);
  const selections = mergeLegacyBlockRefs(referenceSelections.map((selection) => ({
    ...selection,
    text: "",
  })), blockRefs).map(({ text: _text, ...selection }) => selection);
  const proposalFacts = deStore.getSnapshot().diffs.flatMap((diff) =>
    diff.relPath && diff.sessionId === sessionId
      ? [{
          diffId: diff.diffId,
          sessionId,
          relPath: diff.relPath,
          state: diff.state,
          ...(diff.effectStatus ? { effectStatus: diff.effectStatus } : {}),
          saved: diff.draftSaved === true || diff.effectStatus === "saved",
        }]
      : []
  );
  return {
    version: AGENT_CONTEXT_FACTS_VERSION,
    workspaceId,
    turnId,
    activeDoc,
    openDocs: projectedOpenDocs,
    selections,
    proposalFacts,
  };
}

/** 文档块（供块级 @mention 选择非当前文档的块，PI-AG-09G）。 */
export interface DocBlock {
  block_id: string | null;
  block_index: number;
  block_type?: string | null;
  text: string;
  /** 样式投影（PI-ED-11 · A-AG-I-P-01 §4.1）：mark 段（range 在块内纯文本平面，与字符锚同基准）。
   *  text 块为空数组；schema 单一来源 A-ED-M-T-01 §5.1。 */
  marks?: { type: string; range: [number, number]; attrs?: Record<string, unknown> }[];
  /** 块级呈现属性投影（textAlign 等）。 */
  block_attrs?: Record<string, unknown>;
}

let dseq = 0;
const ACTIVE_SNAPSHOT_WAIT_MS = 800;
const ACTIVE_SNAPSHOT_POLL_MS = 25;

/** 经统一 dispatch 信封调命令（非流式），PI-AG-09G。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-012-API-AG-AG-TURN-020
 * type:     API
 * chain:    AG-TURN
 * rules:    BR-SYS-DATA-012
 * boundary: in=CommandNameAndParams | out=CommandResult | does_not=own_db_truth | consumer=BR-SYS-DATA-012
 */
export async function dispatchCall<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `agd-${Date.now()}-${(dseq += 1)}`, params };
  const resp = await invoke<{ result?: T; error?: { code: string; message: string } }>("dispatch", { request });
  if (resp.error) throw resp.error;
  if (resp.result === undefined) throw { code: "IPC_EMPTY", message: `${command} 无返回` };
  return resp.result;
}

/** 列指定文档的块（ag.list_blocks），供块级引用选择。 */
/**
 * @GOV
 * codes:    BR-AG-DATA-008-QUERY-AG-AG-TURN-072
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008
 * boundary: in=DocumentRelPath | out=DocBlockList | does_not=own_db_truth | consumer=BR-AG-DATA-008
 */
export async function listDocBlocks(relPath: string): Promise<DocBlock[]> {
  const openDocSnapshots = await collectOpenDocSnapshotsReady();
  const r = await dispatchCall<{ blocks: DocBlock[] }>("ag.list_blocks", { relPath, openDocSnapshots });
  return r.blocks;
}

function snapshotError(code: string, message: string) {
  return { code, message, retriable: true };
}

function isActiveSessionLoading(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return code === "AG_ACTIVE_SESSION_LOADING";
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-016
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=Milliseconds | out=DelayElapsed | does_not=own_decision
 */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-017
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=EditorBindingAndTarget | out=BindingMatchBoolean | does_not=own_decision
 */
export function bindingMatches(
  binding: ReturnType<typeof getActiveEditorBinding>,
  relPath: string | null,
  loadSeq: number,
  editFormat: EditFormat,
  contentFormat: ContentFormat,
): boolean {
  return Boolean(
    relPath &&
    binding &&
    binding.relPath === relPath &&
    binding.loadSeq === loadSeq &&
    binding.editFormat === editFormat &&
    (binding.contentFormat ?? "text") === contentFormat,
  );
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-115
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=OptionalEditorStoreSnapshot | out=FlushedEditorState | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function flushBoundActiveEditor(ed = edStore.getSnapshot()): void {
  const binding = getActiveEditorBinding();
  if (!binding || bindingMatches(binding, ed.openPath, ed.loadSeq, ed.editFormat, ed.contentFormat)) return;
  const boundContent = getActiveDocumentContent(binding.editFormat, binding.contentFormat);
  if (boundContent !== null) edStore.updateContent(binding.relPath, boundContent);
}

export interface ActiveDocTarget {
  relPath: string | null;
  loadSeq: number;
  editFormat: EditFormat;
  contentFormat: ContentFormat;
}

export interface AgentContextFactsV2 {
  version: "agent-context-facts-v2";
  workspaceId: string;
  sessionId: string;
  turnId: string;
  contextRevision: number;
  activeTarget: { relPath: string; loadSeq: number } | null;
  openResources: {
    relPath: string;
    availability: "not_requested" | "loading" | "ready" | "unavailable";
    reasonCode: string | null;
    snapshot: Omit<AgentContextDocumentFact, "relPath"> | null;
  }[];
  selections: (AgentContextFacts["selections"][number] & { blockIds?: string[]; validation: "unverified" | "valid" | "stale"; contextRevision: number })[];
  proposalFacts: AgentContextFacts["proposalFacts"];
  pendingPreviews: {
    diffId: string;
    relPath: string;
    baseVersion: number;
    baseContentHash: string;
    createdBlockIds: string[];
    state: "previewed" | "accepted" | "saved";
    taskRunId?: string;
    affectedTargets?: string[];
    locationLabel?: string;
    beforeSummary?: string;
    afterSummary?: string;
  }[];
  /** M3-WP3.2 加法事实：本会话最近 3 条已裁决 DiffCard 的精简品味回流摘要。 */
  adjudicationFeedback?: AgentDiffFeedbackFactV2[];
}

export interface AgentDiffFeedbackFactV2 {
  diffId: string;
  relPath: string;
  decision: "accepted" | "rejected";
  locationLabel?: string;
  beforeSummary?: string;
  afterSummary?: string;
}

export interface AgentContextRequest {
  requestId: string;
  workspaceId: string;
  sessionId: string;
  turnId: string;
  contextRevision: number;
  paths: string[];
  allDocuments: boolean;
}

/**
 * 预览三态事实：previewed 只来自宿主已确认的草稿应用（draftApplied / draftPreviewState=applied），
 * 不从“卡片存在”推断；queued/failed 与只读历史卡不输出。
 * 统一委托 DiffCore.awareness 提取全格式 createdBlockIds / affectedTargets / 短摘要。
 */
function pendingPreviewFacts(
  sessionId: string,
  resources: AgentContextFactsV2["openResources"],
): AgentContextFactsV2["pendingPreviews"] {
  const availabilityByPath = new Map(resources.map((resource) => [resource.relPath, resource.availability]));
  return deStore.getSnapshot().diffs.flatMap((diff) => {
    if (!diff.relPath || diff.readonly === true || diff.sessionId !== sessionId) return [];
    const availability = availabilityByPath.get(diff.relPath);
    if (!availability || availability === "loading" || availability === "unavailable") return [];
    const baseVersion = diff.baseSessionVersion;
    const baseContentHash = diff.baseContentHash;
    if (typeof baseVersion !== "number" || !baseContentHash) return [];
    const anchor = deriveDiffAnchor(diff);
    const createdBlockIds = collectCreatedBlockIdsForAwareness(diff).slice(0, 32);
    const affectedTargets = collectAffectedTargetsForAwareness(diff, anchor).slice(0, 32);
    const locationLabel = diff.locationLabel?.trim() || "";
    const { beforeSummary, afterSummary } = summarizeDiffPairForAgent(diff);
    const applied = diff.draftApplied === true || diff.draftPreviewState === "applied";
    const state: "previewed" | "accepted" | "saved" | null = diff.draftSaved === true || diff.effectStatus === "saved"
      ? "saved"
      : diff.state === "accepted"
        ? "accepted"
        : diff.state === "pending" && applied ? "previewed" : null;
    if (!state) return [];
    return [{
      diffId: diff.diffId,
      relPath: diff.relPath,
      baseVersion,
      baseContentHash,
      createdBlockIds,
      state,
      ...(diff.taskRunId ? { taskRunId: diff.taskRunId } : {}),
      ...(affectedTargets.length > 0 ? { affectedTargets } : {}),
      ...(locationLabel ? { locationLabel } : {}),
      ...(beforeSummary ? { beforeSummary } : {}),
      ...(afterSummary ? { afterSummary } : {}),
    }];
  }).slice(0, 20);
}

/**
 * M3-WP3.2：汇总本会话最近 3 条已裁决（accepted / rejected）DiffCard 的精简品味回流摘要，
 * 仅传递短文本摘要，不复制文档正文、不跨会话泄漏。
 */
/**
 * @GOV
 * codes:    BR-AG-DATA-008-QUERY-AG-AG-TURN-073
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008
 * boundary: in=SessionId | out=AdjudicationFeedbackFacts | does_not=own_db_truth | consumer=BR-AG-DATA-008
 */
export function collectAdjudicationFeedbackFacts(sessionId: string): AgentDiffFeedbackFactV2[] {
  const adjudicated = deStore.getSnapshot().diffs.filter(
    (diff) =>
      Boolean(diff.relPath) &&
      diff.readonly !== true &&
      diff.sessionId === sessionId &&
      (diff.state === "accepted" || diff.state === "rejected"),
  );
  return adjudicated.slice(-3).map((diff) => {
    const locationLabel = diff.locationLabel?.trim() || "";
    const { beforeSummary, afterSummary } = summarizeDiffPairForAgent(diff);
    return {
      diffId: diff.diffId,
      relPath: diff.relPath!,
      decision: diff.state as "accepted" | "rejected",
      ...(locationLabel ? { locationLabel } : {}),
      ...(beforeSummary ? { beforeSummary } : {}),
      ...(afterSummary ? { afterSummary } : {}),
    };
  });
}

/**
 * @GOV
 * codes:    BR-AG-DATA-008-DATA-AG-AG-TURN-054, BR-SYS-DATA-008-DATA-AG-AG-TURN-054
 * type:     DATA
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-AG-DATA-008, BR-SYS-DATA-008
 * term_ref: TERM-AG-020
 * boundary: in=FrozenAgentTurnTargetCurrentHostResourcesAndRequestedPaths | out=AgentContextFactsV2AndRequestedLogicalStateSnapshots | does_not=waitForUnrelatedEditorOrReadDiskOrChangeFrozenTarget | consumer=BR-AG-DATA-008,BR-SYS-DATA-008
 */
export function collectAgentContextV2(
  turnId: string, sessionId: string, target: ActiveDocTarget, revision: number,
  references: ReferencePayload[], blockRefs: LegacyBlockRef[],
  previous?: AgentContextFactsV2, requested: string[] = [], allDocuments = false,
): { facts: AgentContextFactsV2; snapshots: AgentOpenDocSnapshot[] } {
  const startedAt = Date.now();
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId;
  if (!workspaceId || (previous && previous.workspaceId !== workspaceId)) throw snapshotError("AG_CONTEXT_FACTS_IDENTITY_MISMATCH", "工作区已切换，请重新提交");
  const initial = edStore.getSnapshot();
  // ED keeps closed sessions as caches. Only tabs, the live active path, and active headless LogicalState prove a live resource.
  const headlessPaths = Object.entries(initial.sessions)
    .filter(([, s]) => Boolean(s.isHeadless && s.content !== null))
    .map(([p]) => p);
  const openPaths = new Set([
    ...tabsStore.getSnapshot().tabs.filter((t) => t.kind === "doc").map((t) => t.path),
    ...headlessPaths,
    ...(initial.openPath ? [initial.openPath] : []),
  ]);
  if (!previous && target.relPath) openPaths.add(target.relPath);
  const allPaths = new Set([...openPaths, ...(previous?.openResources.map((r) => r.relPath) ?? [])]);
  const wanted = new Set(allDocuments ? [...openPaths] : requested);
  const pendingBinding = getActiveEditorBinding();
  if (pendingBinding && wanted.has(pendingBinding.relPath)) flushBoundActiveEditor(initial);
  const snapshots: AgentOpenDocSnapshot[] = [];
  const resources: AgentContextFactsV2["openResources"] = [];
  for (const relPath of allPaths) {
    let snapshot: AgentOpenDocSnapshot | undefined;
    let reasonCode: string | null = null;
    let availability: AgentContextFactsV2["openResources"][number]["availability"] = "not_requested";
    if (!openPaths.has(relPath)) {
      availability = "unavailable"; reasonCode = "AG_CONTEXT_RESOURCE_CLOSED";
    } else if (wanted.has(relPath)) {
      const ed = edStore.getSnapshot();
      const session = ed.sessions[relPath];
      if (relPath === target.relPath && relPath === ed.openPath && ed.loadSeq !== target.loadSeq) {
        availability = "unavailable"; reasonCode = "AG_CONTEXT_TARGET_STALE";
      } else if (!session || session.content === null || session.converting) {
        availability = "loading"; reasonCode = "AG_ACTIVE_SESSION_LOADING";
      } else if (relPath === ed.openPath) {
        const binding = getActiveEditorBinding();
        if (bindingMatches(binding, relPath, ed.loadSeq, session.editFormat, session.contentFormat)) {
          const content = getActiveDocumentContent(session.editFormat, session.contentFormat);
          if (content !== null) {
            edStore.updateContent(relPath, content);
            snapshot = attachActiveStructuredSnapshots(edStore.getOpenSnapshots("active_editor", relPath), relPath)[0];
          } else { availability = "unavailable"; reasonCode = "AG_ACTIVE_SNAPSHOT_REQUIRED"; }
        } else if (session.contentFormat === "html") {
          availability = "loading"; reasonCode = "AG_ACTIVE_SESSION_LOADING";
        } else {
          snapshot = edStore.getOpenSnapshots("active_editor_session", relPath)[0];
        }
      } else {
        snapshot = attachHeadlessStructuredSnapshots(
          edStore.getOpenSnapshots("active_editor_session", relPath),
        )[0];
      }
      if (snapshot) {
        snapshot = applyDocxUdeVersionTruth(snapshot);
        availability = "ready";
      }
    }
    if (snapshot) snapshots.push(snapshot);
    resources.push({ relPath, availability, reasonCode, snapshot: snapshot ? {
      source: snapshot.source, editFormat: snapshot.editFormat, contentFormat: snapshot.contentFormat,
      dirty: snapshot.dirty, baseline: snapshot.baseline == null ? null : String(snapshot.baseline),
      sessionVersion: snapshot.sessionVersion, contentHash: snapshot.contentHash,
    } : null });
  }
  const projection = buildAgentContextFacts(turnId, sessionId, [], references, blockRefs);
  const facts: AgentContextFactsV2 = {
    version: "agent-context-facts-v2", workspaceId, sessionId, turnId, contextRevision: revision,
    activeTarget: target.relPath ? { relPath: target.relPath, loadSeq: target.loadSeq } : null,
    openResources: resources,
    selections: projection.selections.map((s) => {
      const snapshot = snapshots.find((d) => d.relPath === s.relPath);
      const ref = references.find((r) => r.kind === "selection" && r.relPath === s.relPath && r.blockId === s.blockId);
      const originalText = ref?.kind === "selection" ? ref.text : blockRefs.find((r) => r.relPath === s.relPath && r.blockId === s.blockId)?.text;
      const blockIds = ref?.kind === "selection" ? ref.blockIds : undefined;
      const validation = validateSelectionFact(
        snapshot,
        s,
        originalText,
        blockIds,
        ref?.kind === "selection" ? ref.endOffset : undefined,
      );
      return {
        ...s,
        ...(blockIds && blockIds.length > 1 ? { blockIds } : {}),
        validation,
        contextRevision: revision,
      };
    }),
    proposalFacts: projection.proposalFacts,
    pendingPreviews: pendingPreviewFacts(sessionId, resources),
    ...(() => {
      const feedback = collectAdjudicationFeedbackFacts(sessionId);
      return feedback.length > 0 ? { adjudicationFeedback: feedback } : {};
    })(),
  };
  const supersededCount = projectSupersededDiffLinks().length;
  devTrace("AG_KNOWLEDGE", "DEBUG", "context.fe_collected", `collected openDocs=${resources.length} ready=${snapshots.length}`, {
    traceId: turnId,
    sessionId,
    durationMs: Math.max(0, Date.now() - startedAt),
    status: "ok",
    meta: {
      openDocsCount: resources.length,
      readySnapshotsCount: snapshots.length,
      hasActiveSelection: facts.selections.length > 0,
      selectionsCount: facts.selections.length,
      pendingPreviewsCount: facts.pendingPreviews.length,
      supersededCount,
      contextRevision: revision,
      allDocuments,
    },
  });
  return { snapshots, facts };
}

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-018
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=SelectionSnapshotAndTarget | out=SelectionFactValidation | does_not=own_decision
 */
export function validateSelectionFact(
  snapshot: AgentOpenDocSnapshot | undefined,
  selection: { blockId: string; start?: number; end?: number },
  originalText: string | undefined,
  blockIds?: string[],
  endOffset?: number,
): "unverified" | "valid" | "stale" {
  if (!snapshot) return "unverified";
  if (originalText === undefined) return "stale";
  if (blockIds && blockIds.length > 1) {
    const parts: string[] = [];
    for (let i = 0; i < blockIds.length; i++) {
      const b = snapshot.blockSnapshots?.find((item) => item.blockId === blockIds[i]);
      if (!b) return "stale";
      if (i === 0) {
        const s0 = selection.start ?? 0;
        if (s0 < 0 || s0 > b.text.length) return "stale";
        parts.push(b.text.slice(s0));
      } else if (i === blockIds.length - 1) {
        const eLast = endOffset ?? b.text.length;
        if (eLast < 0 || eLast > b.text.length) return "stale";
        parts.push(b.text.slice(0, eLast));
      } else {
        parts.push(b.text);
      }
    }
    const joined = parts.join("\n").trim();
    return joined === originalText ? "valid" : "stale";
  }
  const block = snapshot.blockSnapshots?.find((b) => b.blockId === selection.blockId);
  if (!block) return "stale";
  const { start, end } = selection;
  if (start === undefined || end === undefined || (start === 0 && end === 0)) {
    return originalText === block.text || originalText.startsWith(`${block.text}\n`)
      ? "valid"
      : "stale";
  }
  if (start < 0 || end <= start || end > block.text.length) return "stale";
  const selectedText = block.text.slice(start, end);
  if (originalText === selectedText) return "valid";
  // 跨块选区在 edLocate.resolveSelectionAnchor 中锚定首块 [start..block.text.length]，
  // 而 originalText 保存完整选区文本（以首块切片 + 换行起始）。
  if (
    end === block.text.length &&
    selectedText.length > 0 &&
    (originalText.startsWith(`${selectedText}\n`) ||
      (start === 0 && originalText.startsWith(`${selectedText.trimStart()}\n`)))
  ) {
    return "valid";
  }
  return "stale";
}

export type AgentOpenDocSnapshot = OpenDocSnapshot & {
  tableSnapshots?: ReturnType<typeof listActiveTables>;
  imageSnapshots?: ReturnType<typeof projectDocumentImages>;
};

function attachActiveStructuredSnapshots(snapshots: OpenDocSnapshot[], activePath: string | null): AgentOpenDocSnapshot[] {
  const tables = listActiveTables();
  const images = projectDocumentImages(getActiveEditor());
  const blocks = projectAgentEditableBlocks(getActiveEditor());
  return snapshots.map((rawSnapshot) => {
    const snapshot = applyDocxUdeVersionTruth(rawSnapshot);
    return snapshot.relPath === activePath && snapshot.source === "active_editor" && snapshot.contentFormat === "html"
      ? {
          ...snapshot,
          blockSnapshots: blocks,
          tableSnapshots: tables,
          imageSnapshots: images,
        }
      : snapshot;
  });
}

/**
 * @GOV
 * codes:    BR-AG-DATA-001-EFFECT-AG-AG-TURN-005
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-001
 * term_ref: TERM-DOC-003, TERM-ED-008
 * boundary: in=CurrentOpenDocumentLogicalStateAndEditorBinding | out=AgentOpenDocSnapshotList(withSameVersionBlockTableImageSnapshots) | effect=memory | delegate=projectAgentEditableBlocks,projectTables,projectDocumentImages | caller_context=agentTurnSnapshotAssembly | does_not=fall_back_to_DiskState_or_reparse_HTML_for_open_document | consumer=BR-AG-DATA-001
 */
export function collectOpenDocSnapshots(target?: ActiveDocTarget): AgentOpenDocSnapshot[] {
  const ed = edStore.getSnapshot();
  const activeTarget = target ?? {
    relPath: ed.openPath,
    loadSeq: ed.loadSeq,
    editFormat: ed.editFormat,
    contentFormat: ed.contentFormat,
  };
  if (!activeTarget.relPath) {
    return attachHeadlessStructuredSnapshots(edStore.getOpenSnapshots("active_editor_session"))
      .map(applyDocxUdeVersionTruth);
  }

  flushBoundActiveEditor(ed);

  let latest = edStore.getSnapshot();
  const binding = getActiveEditorBinding();
  if (bindingMatches(binding, activeTarget.relPath, activeTarget.loadSeq, activeTarget.editFormat, activeTarget.contentFormat)) {
    const activeContent = getActiveDocumentContent(activeTarget.editFormat, activeTarget.contentFormat);
    if (activeContent === null) {
      throw snapshotError("AG_ACTIVE_SNAPSHOT_REQUIRED", "当前打开文档无法序列化，已阻断代理回合");
    }
    edStore.updateContent(activeTarget.relPath, activeContent);
    return attachHeadlessStructuredSnapshots(attachActiveStructuredSnapshots(edStore.getOpenSnapshots(), activeTarget.relPath));
  }

  latest = edStore.getSnapshot();
  const activeSession = latest.sessions[activeTarget.relPath];
  if (!activeSession || activeSession.content === null) {
    throw snapshotError("AG_ACTIVE_SESSION_LOADING", "当前文档 LogicalState 正在载入，请稍候");
  }
  if (activeTarget.contentFormat === "html") {
    throw snapshotError(
      "AG_ACTIVE_SESSION_LOADING",
      "当前富文档正在建立 ProseMirror 结构化快照，请稍候",
    );
  }

  // 切换/启动恢复期间，目标文档的 LogicalState 可能已经在 EditSession 中就绪，
  // 但 TipTap 显示绑定尚未完成。AG 读取逻辑态，不以显示态渲染完成作为前提。
  return edStore.getOpenSnapshots("active_editor_session").map(applyDocxUdeVersionTruth);
}

/**
 * @GOV
 * codes:    BR-AG-DATA-008-QUERY-AG-AG-TURN-074
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-DATA-008
 * boundary: in=OptionalActiveDocTarget | out=OpenDocSnapshotList | does_not=own_db_truth | consumer=BR-AG-DATA-008
 */
export async function collectOpenDocSnapshotsReady(target?: ActiveDocTarget): Promise<OpenDocSnapshot[]> {
  const startedAt = Date.now();
  for (;;) {
    try {
      return collectOpenDocSnapshots(target);
    } catch (e) {
      if (!isActiveSessionLoading(e) || Date.now() - startedAt >= ACTIVE_SNAPSHOT_WAIT_MS) throw e;
      await delay(ACTIVE_SNAPSHOT_POLL_MS);
    }
  }
}
