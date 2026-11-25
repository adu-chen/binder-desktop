import type { JSONContent } from "@tiptap/core";
import { htmlWithSavedSourceAnchors } from "../documentLayout/semantics";
import { assertLayout, updateSectionSettings } from "../documentLayout/semantics";
import { invoke } from "@tauri-apps/api/core";
import { readDoc, saveDoc } from "./wsService";
import { mediaSrc } from "./prvService";
import {
  applyBlockChanges,
  clearDocProjection,
  getDocProjection,
  isDocxEditable,
  openDocxForEdit,
  prepareDocxSnapshotHtml,
  restoreDocxEditMedia,
  restoreMediaSrc,
  saveDocxFromEdit,
  saveOoxmlPackage,
  type PageSetupMeta,
} from "./docService";
import {
  commitDocxV2SavedBytes,
  docxModelToPmJson,
  getDocxV2Session,
  isDocxV2LoaderEnabled,
  parseDocx,
  patchDocxFromPmJson,
  peekDocxV2PatchOptions,
  setDocxV2BaseSession,
} from "../docxEngine/index";
import { isProjectionLoadEnabled, isProjectionShadowEnabled } from "./edProjectionShadow";
import { mark as markTiming } from "./edTiming";
import {
  captureStructuredSnapshot,
  clearStructuredSnapshot,
  isStructuredSaveEnabled,
  recordStructuredSave,
  setStructuredSnapshot,
} from "./edStructuredSnapshot";
import type { WireBlockChange } from "./edBlockModel";
import {
  edStore,
  hashLogicalContent,
  isDirtyTabState,
  type ContentFormat,
  type EditFormat,
  type OpenDocSnapshot,
} from "../store/edStore";
import type { PersistedOpenDocTab } from "../store/tabsStore";
import { deStore } from "../store/deStore";
import { parseMarkdownForEditing, serializeMarkdownFromHtml } from "../components/ed/markdown/markdownCodec";
import { tabsStore } from "../store/tabsStore";
import { closeStore } from "../store/closeStore";
import { workspaceShell } from "../store/workspaceShell";
import { getActiveEditorBinding, triggerActiveSave } from "./edLocate";

/**
 * ED 编排 Service（X-SEQ-002）：打开/保存真实文档。
 */

interface IpcLikeError {
  code?: string;
  message?: string;
}

function logDocumentOpenFailure(relPath: string, requestId: number, error: unknown): void {
  const ipcError = error as IpcLikeError;
  console.error("[ed-document-open]", {
    event: "document_open_failed",
    rel_path: relPath,
    request_id: requestId,
    error_code: ipcError?.code ?? "UNKNOWN",
    error_message: ipcError?.message ?? String(error),
    error,
  });
}

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

const SAVE_CONFLICT_CODES = new Set(["WS_SAVE_CONFLICT", "save_conflict"]);
let seq = 0;
let openRequestSeq = 0;
const latestOpenRequestByPath = new Map<string, number>();

/** 保存成功广播（时间轴面板监听刷新；detail.path 供匹配当前文档）。 */
function emitDocSaved(path: string): void {
  window.dispatchEvent(new CustomEvent("binder:doc-saved", { detail: { path } }));
}

async function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `ed-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
}

function isSaveConflict(e: IpcLikeError): boolean {
  return Boolean(e.code && SAVE_CONFLICT_CODES.has(e.code));
}

// 旧文本快照没有原始 baseline，不能把当前磁盘静默认作加载基准。
// 首次保存仍走创建保护；仅在用户明确确认覆盖后读取当前基准，并保留读写间的冲突守卫。
async function saveTextWithBaseline(
  path: string, content: string, baseline: number | string | null, override: boolean,
): Promise<number | string> {
  if (baseline === null && override && edStore.getSnapshot().sessions[path]?.requiresBaselineConfirmation) {
    const disk = await readDoc(path);
    return saveDoc(path, content, disk.baseline, false);
  }
  return saveDoc(path, content, baseline, override);
}

function textSaveFailure(error: IpcLikeError, baseline: number | string | null, path: string): SaveOutcome {
  if (baseline === null && error.code === "WS_EXISTS" && edStore.getSnapshot().sessions[path]?.requiresBaselineConfirmation) {
    return {
      ok: false,
      message: "当前草稿缺少原始保存基准，磁盘已有同名文件。覆盖需要明确确认，未保存内容仍保留。",
      conflict: true,
    };
  }
  return { ok: false, message: error.message ?? String(error), conflict: isSaveConflict(error) };
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT, WS-SAVE
 * rules:    BR-CORE-STATE-001, BR-CORE-STATE-003
 * boundary: in=SaveRequestForLogicalStateWithAppliedPendingDiff | out=AcceptedDiffLifecycleAwaitingDiskWrite
 */
/**
 * 保存有效预览即接受：只有当前 LogicalState 仍等于该 pending Diff 的 after 基准时，保存才表达接受。
 *
 * 必须先调用后端 `de.accept_draft_diff`，使持久化控制态成为 accepted + awaiting_save；随后真实保存成功时，
 * `ws.save_doc` / `doc.save_from_edit` 已有回调负责将 effect_status 翻转为 saved。保存失败时不回退
 * accepted——用户的接受意图已明确，但效果仍停留 awaiting_save，等待下一次保存。
 */
async function acceptAppliedPendingDiffsForSave(relPath: string, currentLogicalContent: string): Promise<void> {
  const pendingDrafts = deStore
    .getSnapshot()
    .diffs
    .filter((diff) => diff.relPath === relPath && diff.draftApplied && diff.state === "pending");
  for (const diff of pendingDrafts) {
    // 已有后续手动/代理编辑时，当前待保存内容不再是该 diff 预览刚落入 LogicalState 的 after 基准。
    // 保存仍可继续写入当前内容，但旧卡必须先失效，不能被保存误裁决为 Accepted。
    if (diff.draftAfterContent !== undefined && diff.draftAfterContent !== currentLogicalContent) {
      await callCommand("de.expire_diff", {
        diffId: diff.diffId,
        reason: "ED_DRAFT_BASE_ADVANCED",
      });
      deStore.expireLocal(diff.diffId, {
        expiredReason: "document_revision_advanced",
        errorCode: "ED_DRAFT_BASE_ADVANCED",
      });
      continue;
    }
    await callCommand<{ accepted: boolean }>("de.accept_draft_diff", { diffId: diff.diffId });
    // 状态广播通常会同步到达；此处在 command 成功后补投影，避免保存返回前卡片仍显示 pending。
    deStore.applyBackendState(diff.diffId, "Accepted", true);
  }
}

/** 是否 .html/.htm 独立文件（PI-ED-13 / REQ-ED-008：原编辑器内的正文和隔离交互块，保存完整 HTML 原文）。 */
export function isHtmlFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "html" || ext === "htm";
}

export function isMarkdownFile(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(".md") || relPath.toLowerCase().endsWith(".markdown");
}

export async function persistSessionSnapshot(snapshot: OpenDocSnapshot): Promise<void> {
  const session = edStore.getSnapshot().sessions[snapshot.relPath];
  const normalized = snapshot.editFormat === "html"
    ? {
        ...snapshot,
        baseline: snapshot.baseline ?? session?.baseline ?? null,
        content: prepareDocxSnapshotHtml(
          snapshot.content,
          snapshot.baseline ?? session?.baseline ?? null,
        ),
      }
    : snapshot;
  await callCommand("ed.persist_session_snapshot", { snapshot: normalized });
}

/** WorkspaceOperation 确认前的同步屏障：把所有内存 LogicalState 快照先落入控制库，
 * 避免编辑器防抖窗口让后端把刚编辑的 dirty 目标误判为 clean。 */
export async function flushOpenEditorSessionSnapshots(): Promise<void> {
  const snapshots = edStore.getOpenSnapshots("active_editor_session");
  await Promise.all(snapshots.map((snapshot) => persistSessionSnapshot(
    makePersistedSnapshot(
      snapshot.relPath,
      snapshot.content,
      snapshot.editFormat,
      snapshot.dirty,
      snapshot.sessionVersion,
      snapshot.contentFormat,
    ),
  )));
}

/** Recover source-backed editing markup in older session snapshots. */
async function restoreLegacySourceMarkup(snapshot: OpenDocSnapshot, baseline: number | string | null): Promise<string> {
  if (!snapshot.content.includes("data-docx-index")
    || !/cover-page|data-docx-protected-kind/.test(snapshot.content)) return snapshot.content;
  const draft = document.createElement("template");
  draft.innerHTML = snapshot.content;
  const covers = Array.from(draft.content.querySelectorAll(
    '[data-type="cover-page"][data-docx-index]:not([data-cover-page-break])',
  ));
  const protectedObjects = Array.from(draft.content.querySelectorAll(
    ':is([data-docx-protected-kind="textbox"], [data-docx-protected-kind="revision"], [data-docx-protected-kind="comment"])'
      + '[data-docx-protected="1"][data-docx-index]:not([data-docx-text-layout])',
  ));
  const oldRevisions = Array.from(draft.content.querySelectorAll(
    '[data-docx-protected-kind="revision"][data-docx-text-layout="1"]:not([data-docx-revision-model])',
  ));
  if (!covers.length && !protectedObjects.length && !oldRevisions.length) return snapshot.content;
  if (baseline === null) {
    if (covers.length) throw new Error("旧封面快照缺少来源基线，请重新打开文档");
    return snapshot.content;
  }
  const original = await openDocxForEdit(snapshot.relPath);
  if (String(original.baseline) !== String(baseline)) {
    if (covers.length) throw new Error("旧封面快照与磁盘文档的来源基线已不同，请先处理恢复冲突");
    return snapshot.content;
  }
  const source = document.createElement("template");
  source.innerHTML = original.html;
  function sourceIndexFor(node: Element) {
    const blockId = node.getAttribute("data-block-id");
    const rebased = blockId ? snapshot.pageSetup?.layout?.sourceAnchors?.[blockId] : undefined;
    return rebased === undefined ? node.getAttribute("data-docx-index") : String(rebased);
  }

  const sourceCovers = Array.from(source.content.querySelectorAll('[data-type="cover-page"][data-cover-page-break]'));
  for (const cover of covers) {
    const sourceIndex = sourceIndexFor(cover);
    const matches = sourceCovers.filter((candidate) => candidate.getAttribute("data-docx-index") === sourceIndex);
    if (matches.length !== 1) throw new Error("无法定位旧快照的原始封面，请先处理恢复冲突");
    const sourceCover = matches[0];
    for (const name of ["title", "subtitle", "author", "date"]) {
      const draftText = cover.getAttribute(`data-${name}`) ?? cover.getAttribute(`data-cover-${name}`);
      const sourceText = sourceCover.getAttribute(`data-${name}`);
      const writable = sourceCover.querySelector(`[data-cover-field="${name}"][data-cover-editable="1"]`);
      if (draftText !== null && draftText !== sourceText && !writable) {
        throw new Error("旧封面快照修改了无法安全写回的字段，请先处理恢复冲突");
      }
    }
    cover.setAttribute("data-cover-page-break", sourceCover.getAttribute("data-cover-page-break")!);
    cover.replaceChildren(...Array.from(sourceCover.children, (row) => row.cloneNode(true)));
  }
  const sourceObjects = Array.from(source.content.querySelectorAll(
    '[data-docx-protected="1"][data-docx-index][data-docx-text-layout]',
  ));
  for (const object of protectedObjects) {
    const sourceIndex = sourceIndexFor(object);
    const kind = object.getAttribute("data-docx-protected-kind");
    const matches = sourceObjects.filter((candidate) => candidate.getAttribute("data-docx-index") === sourceIndex
      && candidate.getAttribute("data-docx-protected-kind") === kind);
    if (matches.length !== 1) continue;
    const upgraded = matches[0].cloneNode(true) as Element;
    for (const attribute of ["data-block-id", "data-docx-index", "data-layout-section"]) {
      const value = object.getAttribute(attribute);
      if (value !== null) upgraded.setAttribute(attribute, value);
    }
    object.replaceWith(upgraded);
  }
  for (const object of oldRevisions) {
    const index = sourceIndexFor(object);
    const matches = sourceObjects.filter((candidate) => candidate.getAttribute("data-docx-index") === index
      && candidate.getAttribute("data-docx-revision-model") === "1");
    if (matches.length !== 1) continue;
    const originalRuns = Array.from(matches[0].querySelectorAll("[data-docx-locked-run]"));
    const savedRuns = Array.from(object.querySelectorAll("[data-docx-locked-run]"));
    if (originalRuns.length !== savedRuns.length || originalRuns.some((run, i) =>
      run.getAttribute("data-docx-locked-run") !== savedRuns[i].getAttribute("data-docx-locked-run")
      || run.textContent !== savedRuns[i].textContent)) continue;
    originalRuns.forEach((run, i) => savedRuns[i].replaceWith(run.cloneNode(true)));
    object.setAttribute("data-docx-revision-model", "1");
  }
  return draft.innerHTML;
}

export async function restoreSessionSnapshots(): Promise<OpenDocSnapshot[]> {
  const res = await callCommand<{ snapshots: OpenDocSnapshot[] }>("ed.list_session_snapshots", {});
  return Promise.all(res.snapshots.map(async (snapshot) => {
    if (snapshot.editFormat === "html_file" && !snapshot.dirty) {
      try {
        const { content, baseline } = await readDoc(snapshot.relPath);
        return { ...snapshot, content, baseline, contentFormat: "text" as const, contentHash: hashLogicalContent(content) };
      } catch (error) {
        console.warn("HTML 文件恢复时无法读取磁盘，保留已有快照", snapshot.relPath, error);
        return snapshot;
      }
    }
    if (snapshot.editFormat !== "html" || snapshot.layoutRecoveryError) return snapshot;
    if (!snapshot.dirty) {
      try {
        const opened = await openDocxForEdit(snapshot.relPath, {
          projection: isProjectionLoadEnabled() || isProjectionShadowEnabled(),
        });
        const projection = getDocProjection(snapshot.relPath);
        if (projection) {
          setStructuredSnapshot(snapshot.relPath, captureStructuredSnapshot(projection.blocks));
        } else {
          clearStructuredSnapshot(snapshot.relPath);
        }
        return {
          ...snapshot,
          content: opened.html,
          baseline: opened.baseline,
          pageSetup: opened.pageSetup,
          contentFormat: "html" as const,
          sessionVersion: 1,
          contentHash: hashLogicalContent(opened.html),
        };
      } catch (error) {
        console.warn("BDocx 恢复时无法读取磁盘，保留已有快照", snapshot.relPath, error);
      }
    }
    const persistedBaseline = snapshot.baseline ?? null;
    if (snapshot.dirty && persistedBaseline === null) {
      console.error(
        `docx session snapshot lacks baseline ${snapshot.relPath}; media restore and save remain blocked until reload`,
      );
      return { ...snapshot, baseline: null, layoutRecoveryError:"旧文档快照缺少文件基线，正文已保留；请先解决恢复冲突" };
    }
    try {
      if (snapshot.pageSetup?.layout) assertLayout(snapshot.pageSetup.layout);
      const content = await restoreLegacySourceMarkup(snapshot, persistedBaseline);
      const snapshotLayout = snapshot.pageSetup?.layout;
      const needsColumnMetadata = snapshotLayout?.sections.some(s =>
        s.settings.columns > 1 && s.columnWidths === undefined);
      if (snapshotLayout && !needsColumnMetadata && !/<img\b/i.test(content)) {
        return { ...snapshot, content, baseline: persistedBaseline };
      }
      const restored = await restoreDocxEditMedia(
        snapshot.relPath,
        content,
        persistedBaseline,
      );
      let pageSetup = snapshot.pageSetup;
      if(!pageSetup?.layout && restored.pageSetup?.layout) {
        if(pageSetup && restored.pageSetup.layout.sections.length>1) throw new Error("DOC_LAYOUT_MIGRATION_CONFLICT: 旧快照为多分节文档，不能自动套用文档级设置。正文已保留，请核对页面设置。");
        pageSetup = pageSetup ? updateSectionSettings(restored.pageSetup, undefined, pageSetup) : restored.pageSetup;
      }
      if (pageSetup?.layout && needsColumnMetadata) {
        const source = restored.pageSetup?.layout;
        if (!source || source.sections.length !== pageSetup.layout.sections.length
          || pageSetup.layout.sections.some((section, i) => section.id !== source.sections[i].id
            || section.startIndex !== source.sections[i].startIndex || section.endIndex !== source.sections[i].endIndex)) {
          throw new Error("DOC_LAYOUT_MIGRATION_CONFLICT: 无法确认旧快照的分栏来源，正文已保留");
        }
        pageSetup = { ...pageSetup, layout: { ...pageSetup.layout, sections: pageSetup.layout.sections.map((section, i) => {
          if (section.columnWidths !== undefined) return section;
          const original = source.sections[i];
          return { ...section, columnWidths: section.settings.columns === original.settings.columns
            ? original.columnWidths ?? null : null };
        }) } };
      }
      if(!pageSetup?.layout) throw new Error("DOC_LAYOUT_MIGRATION_CONFLICT: 文件基线变化，无法安全恢复页面结构；正文快照已保留。");
      return { ...snapshot, content: restored.html, baseline: restored.baseline, pageSetup };
    } catch (error) {
      // 草稿正文仍须恢复；图片媒体错误保持为明确日志，baseline 继续保留，使后续保存不能绕过冲突。
      console.error(`docx edit media restore failed ${snapshot.relPath}: ${String(error)}`);
      return { ...snapshot, baseline: persistedBaseline, layoutRecoveryError: String(error) };
    }
  }));
}

export async function persistOpenTabs(tabs: PersistedOpenDocTab[]): Promise<void> {
  await callCommand("ed.persist_open_tabs", { tabs });
}

export async function restoreOpenTabs(): Promise<PersistedOpenDocTab[]> {
  const res = await callCommand<{ tabs: PersistedOpenDocTab[] }>("ed.list_open_tabs", {});
  return res.tabs;
}

export function makePersistedSnapshot(
  relPath: string,
  content: string,
  editFormat: EditFormat,
  dirty: boolean,
  sessionVersion?: number,
  contentFormat?: ContentFormat,
): OpenDocSnapshot {
  const session = edStore.getSnapshot().sessions[relPath];
  const persistedContent = editFormat === "html"
    ? prepareDocxSnapshotHtml(content, session?.baseline ?? null)
    : content;
  return {
    relPath,
    content: persistedContent,
    baseline: session?.baseline ?? null,
    editFormat,
    contentFormat: contentFormat ?? session?.contentFormat ?? (editFormat === "html" || editFormat === "html_file" ? "html" : "text"),
    source: "open_editor_session",
    dirty,
    sessionVersion: sessionVersion ?? edStore.getSnapshot().sessions[relPath]?.sessionVersion ?? 1,
    contentHash: session?.contentHash ?? hashLogicalContent(content),
    capturedAt: Date.now(),
    ...(session?.pageSetup !== undefined ? { pageSetup: session.pageSetup } : {}),
  };
}

function beginOpenRequest(relPath: string): number {
  const requestId = ++openRequestSeq;
  latestOpenRequestByPath.set(relPath, requestId);
  return requestId;
}

function isLatestOpenRequest(relPath: string, requestId: number): boolean {
  return latestOpenRequestByPath.get(relPath) === requestId;
}

function finishOpenRequest(relPath: string, requestId: number): void {
  if (isLatestOpenRequest(relPath, requestId)) latestOpenRequestByPath.delete(relPath);
}

/**
 * 只提交当前路径的最新打开结果。用户在读取期间切换标签时，结果仍可补齐该会话，
 * 但不会改写活动编辑器或触发一次迟到的 setContent。
 */
function applyOpenResult(
  relPath: string,
  requestId: number,
  content: string,
  baseline: number | string,
  jumpLine: number | null,
  editFormat: EditFormat,
  contentFormat?: ContentFormat,
  styleNotices?: string[],
  pageSetup?: PageSetupMeta | null,
): boolean {
  if (!isLatestOpenRequest(relPath, requestId)) return false;
  const activate = edStore.getSnapshot().activePath === relPath;
  edStore.loadDoc(relPath, content, baseline, jumpLine, editFormat, contentFormat, {
    activate,
    styleNotices,
    pageSetup,
  });
  return true;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-002, BR-ED-DATA-006
 * boundary: in=workspaceDocumentPath | out=editSessionLogicalState(editFormatAndContentFormatExplicit)
 */
/** DOCX 2.0 后台加载原始 .docx 字节基线（仅在真实 Tauri 运行态执行，离线/单测静默跳过，零破坏回退 HTML 路径）。 */
async function prefetchDocxV2BaseSession(relPath: string): Promise<void> {
  if (!isDocxV2LoaderEnabled() || typeof fetch !== "function") return;
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  try {
    const src = await mediaSrc(relPath);
    if (!src) return;
    const res = await fetch(src);
    if (!res.ok) return;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return;
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    setDocxV2BaseSession(relPath, bytes, doc);
  } catch {
    // 非 Tauri 环境或测试桩未提供二进制流时安全跳过
  }
}

/// Markdown/BDocx/html 统一编辑模型守则（BR-ED-DATA-002/006）。
/** 打开文档：docx 经 DOC 编辑链（doc.open_for_edit → HTML），其余经 ws.read_doc（文本）→ 载入编辑器
 *  （内容 + 加载基线）；jumpLine 时载入后跳转到该行。 */
export async function openDocument(relPath: string, jumpLine: number | null = null): Promise<void> {
  const requestId = beginOpenRequest(relPath);
  const hadSession = Boolean(edStore.getSnapshot().sessions[relPath]);
  if (!hadSession) edStore.openDoc(relPath);
  try {
    if (isDocxEditable(relPath)) {
      markTiming("open:begin");
      const { html, baseline, styleReport, pageSetup } = await openDocxForEdit(relPath, {
        projection: isProjectionLoadEnabled() || isProjectionShadowEnabled(),
      });
      markTiming("open:end");
      // S10-1：并行保存结构化快照（只读留底，不改会话真值与保存路径）。
      const projection = getDocProjection(relPath);
      if (projection) {
        setStructuredSnapshot(relPath, captureStructuredSnapshot(projection.blocks));
      } else {
        clearStructuredSnapshot(relPath);
      }
      if (
        !applyOpenResult(
          relPath,
          requestId,
          html,
          baseline,
          jumpLine,
          "html",
          "html",
          styleReport.notices,
          pageSetup,
        )
      ) {
        return;
      }
      const sess = edStore.getSnapshot().sessions[relPath];
      if (sess) {
        await persistSessionSnapshot(makePersistedSnapshot(relPath, html, "html", false, sess.sessionVersion, "html"));
      }
      void prefetchDocxV2BaseSession(relPath);
      return;
    }
    const { content, baseline } = await readDoc(relPath);
    let logicalContent = content;
    let editFormat: EditFormat = isHtmlFile(relPath) ? "html_file" : "text";
    let contentFormat: ContentFormat = "text";
    let markdownSourceProtected = false;
    if (isMarkdownFile(relPath)) {
      editFormat = "markdown";
      const parsed = parseMarkdownForEditing(content);
      logicalContent = parsed.ok ? parsed.html : parsed.source;
      contentFormat = parsed.contentFormat;
      markdownSourceProtected = !parsed.ok;
    }
    if (!applyOpenResult(relPath, requestId, logicalContent, baseline, jumpLine, editFormat, contentFormat)) return;
    if (editFormat === "markdown") {
      edStore.setMarkdownSource(relPath, content);
      // 含当前富文本模型无法承载的结构：直接进入源码视图，避免把 Markdown 语法
      // 当作普通段落显示成“代码符号与正文混合”的伪富文本。
      if (markdownSourceProtected) edStore.setSourceView(relPath, true);
    }
    const sess = edStore.getSnapshot().sessions[relPath];
    if (sess) {
      await persistSessionSnapshot(makePersistedSnapshot(relPath, logicalContent, editFormat, false, sess.sessionVersion, contentFormat));
    }
  } catch (e) {
    const err = e as IpcLikeError;
    // 保留原始 IPC 对象，避免 WebKit 把它折叠成无上下文的 “[object Object]”。
    logDocumentOpenFailure(relPath, requestId, e);
    // 审计修复（2026-07-24）：hadSession 为 true 时不关闭会话，保留脏态内容；
    // 仅在新建会话失败时清理空占位会话。
    if (!hadSession && isLatestOpenRequest(relPath, requestId)) edStore.discardOpenPlaceholder(relPath);
    // 传播错误供调用方展示错误提示（之前只 console.error，用户无感知）
    throw err;
  } finally {
    finishOpenRequest(relPath, requestId);
  }
}

/** 保存结果。 */
export type SaveOutcome = { ok: true } | { ok: false; message: string; conflict?: boolean };

/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013, BR-ED-DATA-010-EFFECT-ED-ED-EDIT-013
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003, BR-ED-DATA-010
 * boundary: in=DocumentSourceAndWorkspaceBaseline | out=SaveOutcome(conflictDirtyNoSilentOverwrite)
 */
/// 保存冲突守则（BR-ED-STATE-003）：WS 报保存冲突时保持当前编辑为 dirty，返回 conflict 信号给 UI；
/// 只有用户显式确认覆盖时才以 override=true 重试，不静默覆盖磁盘、不静默重载丢弃本地编辑。
/** 保存当前文档（⌘S）：ws.save_doc。失败回脏态。 */
export async function saveDocument(content: string, override = false): Promise<SaveOutcome> {
  const path = edStore.getSnapshot().openPath;
  if (!path) return { ok: false, message: "无打开的文档" };
  return saveTextSession(path, content, override);
}

/** 按路径保存文本会话（活动保存与工作区保存全部共用同一写盘语义）。 */
async function saveTextSession(path: string, content: string, override = false): Promise<SaveOutcome> {
  const session = edStore.getSnapshot().sessions[path];
  if (!session) return { ok: false, message: "编辑会话已关闭" };
  if (session.editFormat === "html_file" && session.contentFormat !== "text") {
    return { ok: false, message: "旧版 HTML 草稿只含富文本片段，请先保留草稿并从磁盘重新打开。" };
  }
  const hasAppliedPendingDiff = deStore
    .getSnapshot()
    .diffs
    .some((diff) => diff.relPath === path && diff.state === "pending" && diff.draftApplied);
  if (session.editFormat === "html_file" && session.tabState === "pending_diff" && !hasAppliedPendingDiff) {
    return { ok: false, message: "此 HTML 文档有待处理的旧修改建议，请先处理建议。" };
  }
  try {
    await acceptAppliedPendingDiffsForSave(path, content);
    const newBaseline = await saveTextWithBaseline(path, content, session.baseline, override);
    edStore.setBaseline(path, newBaseline);
    const latest = edStore.getSnapshot().sessions[path];
    if (session.editFormat === "html_file" && latest?.content != null && latest.content !== content) {
      edStore.setTabState(path, "dirty");
      await persistSessionSnapshot(makePersistedSnapshot(path, latest.content, session.editFormat, true, latest.sessionVersion, "text"));
      emitDocSaved(path);
      return { ok: false, message: "已保存上一版本，编辑期间新增的修改仍待保存。" };
    }
    edStore.updateContent(path, content);
    const sess = edStore.getSnapshot().sessions[path];
    if (sess) {
      await persistSessionSnapshot(makePersistedSnapshot(path, content, sess.editFormat, false, sess.sessionVersion));
    }
    deStore.markDraftSaved(path);
    emitDocSaved(path);
    markTiming("save:end");
    return { ok: true };
  } catch (e) {
    const err = e as IpcLikeError;
    edStore.setTabState(path, "dirty");
    return textSaveFailure(err, session.baseline, path);
  }
}

/**
 * @GOV
 * codes:    BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-016, BR-ED-DATA-006-GUARD-ED-ED-EDIT-016
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-ED-VERIFY-001, BR-ED-DATA-006
 * boundary: in=validatedMarkdownDiskCandidateAndLogicalState | out=WorkspaceSaveAndPersistedLogicalSnapshot(noFormatConflation)
 */
/// Markdown 写盘只接收已经过 Codec 能力/语义校验的 DiskState 候选；保存成功后 session 仍持有
/// LogicalState（HTML 或源码保护 text），不得把 Markdown 源码误写回 HTML LogicalState 槽位。
export async function saveMarkdownDocument(
  markdown: string,
  logicalContent: string,
  contentFormat: ContentFormat,
  override = false,
): Promise<SaveOutcome> {
  const path = edStore.getSnapshot().openPath;
  if (!path) return { ok: false, message: "无打开的文档" };
  return saveMarkdownSession(path, markdown, logicalContent, contentFormat, override);
}

/** 按路径保存 Markdown 会话（活动保存与工作区保存全部共用同一 Codec 结果）。 */
async function saveMarkdownSession(
  path: string,
  markdown: string,
  logicalContent: string,
  contentFormat: ContentFormat,
  override = false,
): Promise<SaveOutcome> {
  const session = edStore.getSnapshot().sessions[path];
  if (!session) return { ok: false, message: "编辑会话已关闭" };
  try {
    await acceptAppliedPendingDiffsForSave(path, logicalContent);
    const newBaseline = await saveTextWithBaseline(path, markdown, session.baseline, override);
    edStore.updateContent(path, logicalContent);
    edStore.setMarkdownSource(path, markdown);
    edStore.setBaseline(path, newBaseline);
    const sess = edStore.getSnapshot().sessions[path];
    if (sess) {
      await persistSessionSnapshot(
        makePersistedSnapshot(path, logicalContent, "markdown", false, sess.sessionVersion, contentFormat),
      );
    }
    deStore.markDraftSaved(path);
    emitDocSaved(path);
    return { ok: true };
  } catch (e) {
    const err = e as IpcLikeError;
    edStore.setTabState(path, "dirty");
    return textSaveFailure(err, session.baseline, path);
  }
}

function applySavedRevisionBlocks(
  html: string,
  blocks: Record<string, string>,
  submittedHtml: string,
): { content: string; markup: ReadonlyMap<string, string> } {
  const documentTemplate = document.createElement("template");
  documentTemplate.innerHTML = html;
  const submitted = document.createElement("template");
  submitted.innerHTML = submittedHtml;
  const submittedById = new Map(Array.from(submitted.content.children)
    .map((block) => [block.getAttribute("data-block-id"), block.outerHTML]));
  const markup = new Map<string, string>();
  for (const current of Array.from(documentTemplate.content.children)) {
    const id = current.getAttribute("data-block-id");
    if (!id || !Object.prototype.hasOwnProperty.call(blocks, id)) continue;
    if (current.outerHTML !== submittedById.get(id)) {
      throw new Error("修订已写盘，但会话中的目标段落发生变化。请重新打开文档。");
    }
    const canonical = document.createElement("template");
    canonical.innerHTML = blocks[id];
    const replacement = canonical.content.firstElementChild;
    if (!replacement || canonical.content.children.length !== 1) {
      throw new Error("修订已写盘，但无法同步保存后的段落。请重新打开文档。");
    }
    replacement.setAttribute("data-block-id", id);
    markup.set(id, replacement.outerHTML);
    current.replaceWith(replacement);
  }
  if (markup.size !== Object.keys(blocks).length) {
    throw new Error("修订已写盘，但会话中的目标段落发生变化。请重新打开文档。");
  }
  return { content: documentTemplate.innerHTML, markup };
}

const activeDocxSaves = new Set<string>();

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=EditorHtmlAndBDocxSessionBaseline | out=SaveOutcomeAndRebasedSession | effect=IPC | delegate=doc.save_from_edit | does_not=mark_newer_session_content_saved
 */
/**
 * 保存 docx 文档（⌘S，编辑链）：编辑 HTML → doc.save_from_edit。
 */
export async function saveDocxDocument(
  html: string,
  override = false,
  onRebase?: (blocks: ReadonlyMap<string, string>) => string | undefined,
  writeHtml = html,
  changes?: WireBlockChange[],
  pmJson?: JSONContent,
): Promise<SaveOutcome> {
  const path = edStore.getSnapshot().openPath;
  if (!path) return { ok: false, message: "无打开的文档" };
  return saveDocxSession(path, html, { override, onRebase, writeHtml, changes, pmJson });
}

interface DocxSessionSaveOptions {
  override?: boolean;
  onRebase?: (blocks: ReadonlyMap<string, string>) => string | undefined;
  writeHtml?: string;
  changes?: WireBlockChange[];
  pmJson?: JSONContent;
}

/** 按路径保存 BDocx 会话；后台路径不提供编辑器 rebase 回调，直接回写会话内容。 */
async function saveDocxSession(
  path: string,
  html: string,
  options: DocxSessionSaveOptions = {},
): Promise<SaveOutcome> {
  const submitted = edStore.getSnapshot().sessions[path];
  if (!submitted) return { ok: false, message: "编辑会话已关闭" };
  if (submitted.layoutRecoveryError) return { ok: false, message: submitted.layoutRecoveryError };
  if (activeDocxSaves.has(path)) return { ok: false, message: "正在保存此文档" };
  activeDocxSaves.add(path);
  markTiming("save:begin");
  const baseline = submitted.baseline;
  const pageSetup = submitted.pageSetup ?? null;
  const override = options.override ?? false;
  const writeHtml = options.writeHtml ?? html;
  const changes = options.changes;
  if (submitted.tabState !== "pending_diff") edStore.setTabState(path, "saving");
  try {
    await acceptAppliedPendingDiffsForSave(path, html);
    // S10-4b：开关开启且有块级变更时走结构化写回；原生拒绝/异常一律回退整篇 HTML。
    type DocxSaveResult = Awaited<ReturnType<typeof saveDocxFromEdit>>;
    let saved: (Partial<DocxSaveResult> & { baseline: number | string }) | null = null;
    if (changes?.length && isStructuredSaveEnabled()) {
      try {
        saved = changes.some(change => change.op !== "update")
          ? await applyBlockChanges(path, { changes }, baseline, override, writeHtml)
          : await applyBlockChanges(path, { changes }, baseline, override);
        recordStructuredSave(true);
      } catch (error) {
        recordStructuredSave(false, error instanceof Error ? error.message : String(error));
        console.warn("[bdocx-structured-save] 结构化写回失败，回退 HTML 保存：", error);
        saved = null;
      }
    }
    // DOCX 2.0 热路径：开关启用、具备原始字节基线与 ProseMirror JSON 时，直接走零 HTML 外科写回
    if (!saved && isDocxV2LoaderEnabled() && options.pmJson && baseline !== null) {
      const v2Sess = getDocxV2Session(path);
      if (v2Sess?.baseBytes) {
        try {
          const patchOpts = peekDocxV2PatchOptions(path);
          const patched = await patchDocxFromPmJson(v2Sess.baseBytes, options.pmJson, patchOpts);
          const ooxmlSaved = await saveOoxmlPackage(path, patched.bytes, baseline, override);
          commitDocxV2SavedBytes(path, patched.bytes);
          saved = { baseline: ooxmlSaved.baseline };
        } catch (error) {
          const ipcErr = error as IpcLikeError;
          if (isSaveConflict(ipcErr)) throw error;
          console.warn("[bdocx-v2-save] OOXML 外科写回失败，回退 HTML 保存：", error);
          saved = null;
        }
      }
    }
    if (!saved) {
      const restored = restoreMediaSrc(htmlWithSavedSourceAnchors(writeHtml, pageSetup?.layout));
      saved = await saveDocxFromEdit(path, restored, baseline, override, pageSetup);
    }
    const current = edStore.getSnapshot().sessions[path];
    if (current?.instance !== submitted.instance) return { ok: true };
    const unchanged = current.sessionVersion === submitted.sessionVersion;
    const revisionBlocks = saved.revisionBlocks ?? null;
    if (revisionBlocks && Object.keys(revisionBlocks).length) {
      const rebased = applySavedRevisionBlocks(unchanged ? html : current.content ?? html, revisionBlocks, html);
      edStore.updateContent(path, options.onRebase?.(rebased.markup) ?? rebased.content);
    } else if (unchanged) {
      edStore.updateContent(path, html);
    }
    if (saved.pageSetup?.layout) {
      const canonical = saved.pageSetup;
      canonical.layout = { ...canonical.layout!, sourceAnchors: saved.sourceAnchors };
      const next = unchanged
        ? canonical
        : current.pageSetup?.layout
          ? {
              ...current.pageSetup,
              layout: {
                ...current.pageSetup.layout,
                sourceAnchors: saved.sourceAnchors,
                sections: current.pageSetup.layout.sections.map((section, i) => ({
                  ...section,
                  startIndex: canonical.layout!.sections[i].startIndex,
                  endIndex: canonical.layout!.sections[i].endIndex,
                })),
              },
            }
          : canonical;
      edStore.setPageSetup(path, next, false);
    }
    edStore.setBaseline(path, saved.baseline);
    clearDocProjection(path);
    if (!options.onRebase) clearStructuredSnapshot(path);
    if (current.tabState !== "pending_diff") {
      edStore.setTabState(path, unchanged ? "saved" : "dirty");
    }
    const sess = edStore.getSnapshot().sessions[path];
    if (sess) {
      await persistSessionSnapshot(makePersistedSnapshot(path, sess.content ?? html, sess.editFormat, !unchanged, sess.sessionVersion));
    }
    deStore.markDraftSaved(path);
    emitDocSaved(path);
    return { ok: true };
  } catch (e) {
    const err = e as IpcLikeError;
    if (edStore.getSnapshot().sessions[path]?.instance === submitted.instance) {
      edStore.setTabState(path, "dirty");
    }
    return { ok: false, message: err.message ?? String(e), conflict: isSaveConflict(err) };
  } finally {
    activeDocxSaves.delete(path);
  }
}

export interface SaveAllFailure {
  relPath: string;
  message: string;
  conflict?: boolean;
}

export interface SaveAllSkipped {
  relPath: string;
  reason: string;
}

export interface SaveAllResult {
  saved: string[];
  failed: SaveAllFailure[];
  skipped: SaveAllSkipped[];
}

let saveAllInFlight: Promise<SaveAllResult> | null = null;

/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-045, BR-ED-DATA-008-EFFECT-ED-ED-EDIT-045
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003, BR-ED-DATA-008
 * boundary: in=OpenDirtyDocumentSessions | out=SaveAllResult(perDocumentSaveOutcomes) | does_not=switchActiveDocument
 */
/// 工作区级保存全部：活动文档走既有编辑器保存链（含冲突裁决），非活动文档按 editFormat 从会话
/// LogicalState 走按路径保存；逐篇 best-effort，不切换 activeTab/activePath/loadSeq，不静默覆盖冲突。
export function saveAllOpenDocuments(): Promise<SaveAllResult> {
  if (saveAllInFlight) return saveAllInFlight;
  const task = performSaveAll().finally(() => {
    saveAllInFlight = null;
  });
  saveAllInFlight = task;
  return task;
}

async function performSaveAll(): Promise<SaveAllResult> {
  const result: SaveAllResult = { saved: [], failed: [], skipped: [] };
  if (closeStore.getSnapshot().phase !== "idle") {
    result.skipped.push({ relPath: "", reason: "应用正在关闭" });
    return result;
  }
  const workspaceId = workspaceShell.getSnapshot().activeWorkspace?.workspaceId ?? null;
  if (!workspaceId) return result;

  const { tabs, activeTabId } = tabsStore.getSnapshot();
  const activeTab = tabs.find((tab) => tab.id === activeTabId && tab.kind === "doc") ?? null;
  const candidates: Array<{ relPath: string; isActive: boolean }> = [];
  for (const tab of tabs) {
    if (tab.kind !== "doc") continue;
    const session = edStore.getSnapshot().sessions[tab.path];
    if (!session || session.content === null) {
      result.skipped.push({ relPath: tab.path, reason: "会话未载入" });
      continue;
    }
    if (session.converting) {
      result.skipped.push({ relPath: tab.path, reason: "文档正在转换" });
      continue;
    }
    if (session.tabState === "saving") {
      result.skipped.push({ relPath: tab.path, reason: "文档正在保存" });
      continue;
    }
    if (!isDirtyTabState(session.tabState)) continue;
    candidates.push({ relPath: tab.path, isActive: activeTab?.path === tab.path });
  }

  const ordered = [
    ...candidates.filter((candidate) => candidate.isActive),
    ...candidates.filter((candidate) => !candidate.isActive),
  ];
  for (const candidate of ordered) {
    if (workspaceShell.getSnapshot().activeWorkspace?.workspaceId !== workspaceId) {
      result.skipped.push({ relPath: candidate.relPath, reason: "工作区已切换" });
      break;
    }
    if (closeStore.getSnapshot().phase !== "idle") {
      result.skipped.push({ relPath: candidate.relPath, reason: "应用正在关闭" });
      break;
    }
    const session = edStore.getSnapshot().sessions[candidate.relPath];
    if (!session || session.content === null || session.tabState === "saving" || !isDirtyTabState(session.tabState)) {
      continue;
    }
    try {
      const outcome = candidate.isActive
        ? await saveActiveCandidate(candidate.relPath)
        : await saveSessionInBackground(candidate.relPath);
      if (outcome.ok) {
        result.saved.push(candidate.relPath);
      } else {
        result.failed.push({
          relPath: candidate.relPath,
          message: outcome.message,
          ...(outcome.conflict ? { conflict: true } : {}),
        });
      }
    } catch (error) {
      result.failed.push({
        relPath: candidate.relPath,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

async function saveActiveCandidate(relPath: string): Promise<SaveOutcome> {
  if (getActiveEditorBinding()?.relPath === relPath) {
    const outcome = await triggerActiveSave();
    if (outcome.ok) return { ok: true };
    return { ok: false, message: outcome.message ?? "保存失败，编辑内容仍保留", conflict: outcome.conflict };
  }
  // 活动标签是文档但编辑器尚未绑定（加载/重载中）：不得拿旧会话内容冒充当前编辑内容写盘。
  return { ok: false, message: "编辑器未就绪" };
}

async function saveSessionInBackground(relPath: string): Promise<SaveOutcome> {
  const session = edStore.getSnapshot().sessions[relPath];
  if (!session || session.content === null) return { ok: false, message: "会话未载入" };
  if (session.layoutRecoveryError) return { ok: false, message: session.layoutRecoveryError };
  switch (session.editFormat) {
    case "text":
      return saveTextSession(relPath, session.content);
    case "html_file":
      if (session.contentFormat !== "text") {
        return { ok: false, message: "旧版 HTML 草稿只含富文本片段，请先保留草稿并从磁盘重新打开。" };
      }
      return saveTextSession(relPath, session.content);
    case "markdown": {
      if (session.sourceView && session.contentFormat !== "text") {
        return { ok: false, message: "该 Markdown 文档正在源码视图，需切换到该标签保存" };
      }
      if (session.contentFormat === "text") {
        return saveMarkdownSession(relPath, session.content, session.content, "text");
      }
      const serialized = serializeMarkdownFromHtml(session.content, session.markdownSource ?? "");
      if (!serialized.ok) return { ok: false, message: serialized.message };
      return saveMarkdownSession(relPath, serialized.markdown, session.content, "html");
    }
    case "html":
      return saveDocxSession(relPath, session.content);
    default:
      return { ok: false, message: "不支持的编辑格式" };
  }
}

/** 重载：重新从磁盘载入。 */
export async function reloadDocument(): Promise<void> {
  const { openPath } = edStore.getSnapshot();
  if (openPath) await openDocument(openPath);
}
