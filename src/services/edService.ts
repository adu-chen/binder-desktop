import type { JSONContent } from "@tiptap/core";
import { assertLayout, updateSectionSettings } from "../documentLayout/semantics";
import { invoke } from "@tauri-apps/api/core";
import { emitBinderEvent } from "./binderEvents";
import { callCommand as callIpcCommand } from "./ipcClient";
import { loadDocs, readDoc, saveDoc } from "./wsService";
import {
  isDocxEditable,
  isNativeDocxPreview,
  isPptxEditable,
  isXlsxEditable,
  openOoxmlPackage,
  prepareDocxSnapshotHtml,
  restoreDocxEditMedia,
  saveOoxmlPackage,
  type PageSetupMeta,
} from "./docService";
import { nativeDocxDraftPath } from "./edDraft";
import { getFormatSpec } from "../types/fileFormats";
import { wsStore } from "../store/wsStore";
import {
  commitDocxV2SavedBytes,
  docxModelToPmJson,
  extractPageSetupFromParsedDoc,
  getDocxV2Session,
  parseDocx,
  buildDocxStylesCss,
  patchDocxFromPmJson,
  peekDocxV2PatchOptions,
  readSections,
  setDocxV2BaseSession,
} from "../docxEngine/index";
import { clearDocxV2Session, updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import {
  acceptHtmlUdeProposal,
  clearHtmlUdeSession,
  compactHtmlUdeSessionOnSave,
  serializeHtmlUdeForDisk,
  upsertHtmlUdeSession,
} from "../htmlUde";
import { edViewPrefsStore } from "../store/edViewPrefsStore";
import { normalizeTextDirection } from "../components/ed/extensions/verticalTextLayout";
import { clearExternalSession, clearExternalSessionsUnder } from "./edSessionAdapter";
import {
  clearPptxV2Session,
  commitPptxV2SavedBytes,
  getPptxV2Session,
  listDirtyPptxV2Paths,
  listPptxV2SessionPaths,
  openPptxForPreview,
  setPptxV2BaseSession,
} from "../pptxEngine";
import {
  closePptxSession,
  getPptxRenderBytes,
  openPptxSession,
  savePptxSession,
} from "./docServicePptx";
import {
  clearXlsxV2Session,
  getXlsxV2Session,
  listDirtyXlsxV2Paths,
  listXlsxV2SessionPaths,
  syncXlsxRustSession,
} from "../xlsxEngine";
import {
  closeXlsxSession,
  listDirtyXlsxSessions,
  openXlsxSession,
  saveXlsxSession,
} from "./xlsxService";
import { extractHeadlessBlockSnapshots } from "./edHeadlessPm";
import { captureWorkspaceScope } from "./agWorkspaceRuntime";
import { mark as markTiming } from "./edTiming";
import {
  findExternalAdapterForPath,
  findHeadlessAdapterForPath,
  getSessionAdapter,
  listExternalDirtyPaths,
  registerSessionAdapter,
  saveExternalSession,
} from "./edSessionAdapter";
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
  emitBinderEvent("binder:doc-saved", { path });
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
  if (pendingDrafts.length === 0) return;
  const session = edStore.getSnapshot().sessions[relPath];
  const v2PmDoc = getDocxV2Session(relPath)?.pmDoc;
  const currentPmJsonStr = v2PmDoc ? JSON.stringify(v2PmDoc) : null;
  const currentSessionHtml = typeof session?.content === "string" ? session.content : null;
  const isCurrentPmJson = tryParsePmDocJson(currentLogicalContent) !== null;
  const matchesCurrentLogical = (afterContent: string | undefined): boolean => {
    if (afterContent === undefined) return true;
    if (afterContent === currentLogicalContent) return true;
    // Wave 4 F2（DOCX 2.0 双向对齐）：
    // 1) 无头升格为活跃标签后，draftAfterContent 为 PM JSON 而保存入口传入 HTML → 用实时 PM JSON 对齐；
    // 2) 活跃标签预览 ude_batch 后，draftAfterContent 为 HTML 而 Cmd+S 保存入口传入 PM JSON →
    //    在 v2Session.pmDoc 未偏离本次保存 PM JSON 的前提下，用实时 session.content（HTML）对齐；
    // 人工手工改写正文会同步更新 session.content 与 pmDoc，不会误判 intact。
    if (!isCurrentPmJson && currentPmJsonStr !== null && afterContent === currentPmJsonStr) return true;
    if (
      isCurrentPmJson
      && currentSessionHtml !== null
      && afterContent === currentSessionHtml
      && (currentPmJsonStr === null || currentPmJsonStr === currentLogicalContent)
    ) {
      return true;
    }
    return false;
  };
  // DIFF-P1-02：同文档多张已应用草稿（含 ude_batch / block_ops / replace_block / style_ops / table_ops）
  // 顺序叠加且均未裁决时，若最后一张已应用卡仍与当前 LogicalState 一致，说明整条串联预览链未被人工后置修改篡改，
  // 不应误把前序卡标为 ED_DRAFT_BASE_ADVANCED；若用户已手工修改正文导致最新卡不匹配，则逐卡按自身基准判定失效。
  const latestApplied = pendingDrafts[pendingDrafts.length - 1];
  const stackedChainIntact = pendingDrafts.length > 1
    && Boolean(latestApplied && matchesCurrentLogical(latestApplied.draftAfterContent));
  for (const diff of pendingDrafts) {
    const intact = stackedChainIntact
      ? true
      : matchesCurrentLogical(diff.draftAfterContent);
    if (!intact) {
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
    await callCommand<{ accepted: boolean }>("de.accept_draft_diff", {
      diffId: diff.diffId,
      // DIFF-P1-02：补齐当前 LogicalState 基线，修复 CreateDocumentBundle 初始卡直接按 Cmd+S 保存报 WS_CREATE_BUNDLE_LOGICAL_BASE_REQUIRED
      ...(session
        ? {
            logicalSessionVersion: session.sessionVersion,
            logicalContentHash: session.contentHash,
          }
        : {}),
    });
    if (session?.editFormat === "html_file") {
      acceptHtmlUdeProposal(relPath, diff.diffId);
    }
    // 状态广播通常会同步到达；此处在 command 成功后补投影，避免保存返回前卡片仍显示 pending。
    deStore.applyBackendState(diff.diffId, "Accepted", true);
  }
}

/** 是否 .html/.htm 独立文件（PI-ED-13 / REQ-ED-008：原编辑器内的正文和隔离交互块，保存完整 HTML 原文）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-179
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentRelPath | out=HtmlFileBoolean | does_not=own_decision
 */
export function isHtmlFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "html" || ext === "htm";
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-180
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentRelPath | out=MarkdownFileBoolean | does_not=own_decision
 */
export function isMarkdownFile(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(".md") || relPath.toLowerCase().endsWith(".markdown");
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-347
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=OpenDocSnapshot | out=SessionSnapshotPersisted | does_not=own_decision
 */
export async function persistSessionSnapshot(snapshot: OpenDocSnapshot): Promise<void> {
  const session = edStore.getSnapshot().sessions[snapshot.relPath];
  const isPmJson = snapshot.editFormat === "html" && tryParsePmDocJson(snapshot.content) !== null;
  const normalized = snapshot.editFormat === "html"
    ? {
        ...snapshot,
        baseline: snapshot.baseline ?? session?.baseline ?? null,
        content: isPmJson
          ? snapshot.content
          : prepareDocxSnapshotHtml(
              snapshot.content,
              snapshot.baseline ?? session?.baseline ?? null,
            ),
      }
    : snapshot;
  await callCommand("ed.persist_session_snapshot", { snapshot: normalized });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-348
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=SessionSnapshotDeleted | does_not=own_decision
 */
export async function deleteSessionSnapshot(relPath: string): Promise<void> {
  await callCommand("ed.delete_session_snapshot", { relPath });
}

/** WorkspaceOperation 确认前的同步屏障：把所有内存 LogicalState 快照先落入控制库，
 * 避免编辑器防抖窗口让后端把刚编辑的 dirty 目标误判为 clean。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-349
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=SnapshotsFlushed | does_not=own_decision
 */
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
function tryParsePmDocJson(raw: string | null | undefined): JSONContent | null {
  if (!raw) return null;
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as { type?: unknown } | null;
    if (parsed && typeof parsed === "object" && parsed.type === "doc") {
      return parsed as JSONContent;
    }
  } catch {
    // 非 JSON 字符串（例如历史 HTML 快照），忽略
  }
  return null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-405
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=OpenDocSnapshotList | does_not=own_decision
 */
export async function restoreSessionSnapshots(): Promise<OpenDocSnapshot[]> {
  const res = await callCommand<{ snapshots: OpenDocSnapshot[] }>("ed.list_session_snapshots", {});
  const restored = await Promise.all(res.snapshots.map(async (snapshot): Promise<OpenDocSnapshot | null> => {
    if (snapshot.editFormat === "html_file" && !snapshot.dirty) {
      try {
        const { content, baseline } = await readDoc(snapshot.relPath);
        return { ...snapshot, content, baseline, contentFormat: "text" as const, contentHash: hashLogicalContent(content) };
      } catch (error) {
        const errCode = (error as { code?: string })?.code ?? "";
        const errMsg = (error as { message?: string })?.message ?? String(error ?? "");
        if (errCode === "WS_NOT_FOUND" || errCode === "DOC_NOT_FOUND" || /ENOENT|No such file|不存在/i.test(errMsg)) {
          console.warn("HTML 干净快照对应磁盘文件已不存在，跳过幽灵标签页恢复", snapshot.relPath);
          void deleteSessionSnapshot(snapshot.relPath).catch(() => {});
          return null;
        }
        console.warn("HTML 文件恢复时无法读取磁盘，保留已有快照", snapshot.relPath, error);
        return snapshot;
      }
    }
    if (snapshot.editFormat !== "html" || snapshot.layoutRecoveryError) return snapshot;
    if (!snapshot.dirty) {
      try {
        const pkg = await openOoxmlPackage(snapshot.relPath);
        const parsed = await parseDocx(pkg.bytes);
        const { doc } = docxModelToPmJson(parsed);
        const restoredNotes = {
          footnotes: Object.fromEntries((parsed.footnotes ?? []).map((n) => [n.id, n.text])),
          endnotes: Object.fromEntries((parsed.endnotes ?? []).map((n) => [n.id, n.text])),
        };
        setDocxV2BaseSession(
          snapshot.relPath,
          pkg.bytes,
          doc,
          parsedCommentsToV2Items(parsed.comments, doc),
          buildDocxStylesCss(parsed.styles, readSections(parsed)),
          restoredNotes,
        );
        const pmContent = JSON.stringify(doc);
        return {
          ...snapshot,
          content: pmContent,
          baseline: pkg.baseline,
          pageSetup: pkg.pageSetup,
          contentFormat: "html" as const,
          sessionVersion: 1,
          contentHash: hashLogicalContent(pmContent),
        };
      } catch (error) {
        const errCode = (error as { code?: string })?.code ?? "";
        const errMsg = (error as { message?: string })?.message ?? String(error ?? "");
        if (errCode === "WS_NOT_FOUND" || errCode === "DOC_NOT_FOUND" || /ENOENT|No such file|不存在/i.test(errMsg)) {
          console.warn("BDocx v2 干净快照对应磁盘文件已不存在，跳过幽灵标签页恢复", snapshot.relPath);
          void deleteSessionSnapshot(snapshot.relPath).catch(() => {});
          return null;
        }
        console.warn("BDocx v2 恢复时无法读取磁盘，保留已有快照", snapshot.relPath, error);
      }
    }
    const persistedBaseline = snapshot.baseline ?? null;
    if (snapshot.dirty && persistedBaseline === null) {
      console.error(
        `docx session snapshot lacks baseline ${snapshot.relPath}; media restore and save remain blocked until reload`,
      );
      return { ...snapshot, baseline: null, layoutRecoveryError:"旧文档快照缺少文件基线，正文已保留；请先解决恢复冲突" };
    }
    const dirtyPmDoc = tryParsePmDocJson(snapshot.content);
    if (dirtyPmDoc) {
      try {
        const pkg = await openOoxmlPackage(snapshot.relPath);
        let stylesCss: string | undefined;
        let restoredComments: import("../docxEngine/v2SessionStore").DocxV2CommentItem[] | undefined;
        let restoredNotes: { footnotes: Record<string, string>; endnotes: Record<string, string> } | undefined;
        try {
          const parsed = await parseDocx(pkg.bytes);
          stylesCss = buildDocxStylesCss(parsed.styles, readSections(parsed));
          restoredComments = parsedCommentsToV2Items(parsed.comments, dirtyPmDoc);
          restoredNotes = {
            footnotes: Object.fromEntries((parsed.footnotes ?? []).map((n) => [n.id, n.text])),
            endnotes: Object.fromEntries((parsed.endnotes ?? []).map((n) => [n.id, n.text])),
          };
        } catch {
          // 样式表/批注解析失败不阻断脏草稿正文恢复
        }
        setDocxV2BaseSession(
          snapshot.relPath,
          pkg.bytes,
          dirtyPmDoc,
          restoredComments,
          stylesCss,
          restoredNotes,
        );
      } catch {
        // 磁盘不可读时保留脏 PM JSON 快照，后续保存由冲突/错误守卫处理
      }
      return { ...snapshot, baseline: persistedBaseline };
    }
    try {
      if (snapshot.pageSetup?.layout) assertLayout(snapshot.pageSetup.layout);
      const content = snapshot.content;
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
  return restored.filter((item): item is OpenDocSnapshot => item !== null);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-350
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=PersistedTabList | out=OpenTabsPersisted | does_not=own_decision
 */
export async function persistOpenTabs(tabs: PersistedOpenDocTab[]): Promise<void> {
  await callCommand("ed.persist_open_tabs", { tabs });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-406
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=PersistedTabList | does_not=own_decision
 */
export async function restoreOpenTabs(): Promise<PersistedOpenDocTab[]> {
  const res = await callCommand<{ tabs: PersistedOpenDocTab[] }>("ed.list_open_tabs", {});
  return res.tabs;
}

function collectCommentAnchorsFromPmDoc(
  pmDoc: import("@tiptap/core").JSONContent | null | undefined,
): Map<string, { quote: string; blockId: string | null }> {
  const map = new Map<string, { quote: string; blockId: string | null }>();
  if (!pmDoc) return map;
  const walk = (node: import("@tiptap/core").JSONContent, activeBlockId: string | null) => {
    const ownBlockId = typeof node.attrs?.blockId === "string" && node.attrs.blockId.trim()
      ? node.attrs.blockId
      : activeBlockId;
    if (node.type === "text" && typeof node.text === "string" && Array.isArray(node.marks)) {
      for (const mark of node.marks) {
        if (mark?.type !== "highlight") continue;
        const rawIds = typeof mark.attrs?.commentIds === "string" ? mark.attrs.commentIds : "";
        if (!rawIds) continue;
        for (const id of rawIds.split(",").map((s) => s.trim()).filter(Boolean)) {
          const prev = map.get(id);
          if (prev) {
            if (prev.quote.length < 120) {
              prev.quote = (prev.quote + node.text).slice(0, 120);
            }
            if (!prev.blockId && ownBlockId) prev.blockId = ownBlockId;
          } else {
            map.set(id, { quote: node.text.slice(0, 120), blockId: ownBlockId });
          }
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, ownBlockId);
      }
    }
  };
  walk(pmDoc, null);
  return map;
}

function parsedCommentsToV2Items(
  comments: ReadonlyArray<{ id: string; author?: string; text: string; date?: string; done?: boolean; parentId?: string }> | undefined,
  pmDoc?: import("@tiptap/core").JSONContent | null,
): import("../docxEngine/v2SessionStore").DocxV2CommentItem[] | undefined {
  if (!comments?.length) return undefined;
  const anchors = collectCommentAnchorsFromPmDoc(pmDoc);
  const roots: import("../docxEngine/v2SessionStore").DocxV2CommentItem[] = [];
  const byId = new Map<string, import("../docxEngine/v2SessionStore").DocxV2CommentItem>();
  const pendingReplies: Array<{
    parentId: string;
    reply: import("../docxEngine/v2SessionStore").DocxV2CommentReply;
  }> = [];

  for (const c of comments) {
    const createdAt = c.date ? c.date.slice(0, 16).replace("T", " ") : "";
    const author = c.author?.trim() || "审阅者";
    if (c.parentId) {
      pendingReplies.push({
        parentId: c.parentId,
        reply: { id: c.id, author, text: c.text, createdAt },
      });
      continue;
    }
    const anchor = anchors.get(c.id);
    const item: import("../docxEngine/v2SessionStore").DocxV2CommentItem = {
      id: c.id,
      author,
      text: c.text,
      quote: anchor?.quote.trim() ?? "",
      blockId: anchor?.blockId ?? null,
      resolved: Boolean(c.done),
      createdAt,
      replies: [],
    };
    roots.push(item);
    byId.set(c.id, item);
  }

  for (const { parentId, reply } of pendingReplies) {
    const parent = byId.get(parentId);
    if (parent) {
      parent.replies = [...(parent.replies ?? []), reply];
    } else {
      roots.push({
        id: reply.id,
        author: reply.author,
        text: reply.text,
        quote: "",
        blockId: null,
        resolved: false,
        createdAt: reply.createdAt,
        replies: [],
      });
    }
  }
  return roots;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-181
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentContentAndFormat | out=PersistedSnapshot | does_not=own_decision
 */
export function makePersistedSnapshot(
  relPath: string,
  content: string,
  editFormat: EditFormat,
  dirty: boolean,
  sessionVersion?: number,
  contentFormat?: ContentFormat,
): OpenDocSnapshot {
  const session = edStore.getSnapshot().sessions[relPath];
  const v2PmDoc = editFormat === "html" ? getDocxV2Session(relPath)?.pmDoc : null;
  const persistedContent = editFormat === "html"
    ? (v2PmDoc
        ? JSON.stringify(v2PmDoc)
        : tryParsePmDocJson(content)
          ? content
          : prepareDocxSnapshotHtml(content, session?.baseline ?? null))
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
/// Markdown/BDocx/html_file 统一编辑模型守则（BR-ED-DATA-002/006）。
/** 打开文档：BDocx 经 DOCX 2.0 零 HTML 链路（doc.open_ooxml_package → parseDocx → docxModelToPmJson），
 *  独立 .html/.htm（html_file）与其余文本经 ws.read_doc → 载入编辑器；jumpLine 时载入后跳转到该行。 */
export async function openDocument(relPath: string, jumpLine: number | null = null): Promise<void> {
  // BR-CORE-STATE-003（无头 LogicalState 升级）：目标已存在无头逻辑态时，
  // 直接零二次解析升级为 UI Tab 会话，保留未保存修改与全部 pending diff，绝不重读磁盘覆盖。
  const existingHeadless = edStore.getSnapshot().sessions[relPath];
  if (existingHeadless?.isHeadless && existingHeadless.content !== null) {
    edStore.promoteHeadlessToUiTab(relPath, jumpLine);
    // 无头 Markdown 以 contentFormat=text 持有原文，升级为 UI Tab 时就地转 WYSIWYG HTML 并保留脏态
    if (existingHeadless.editFormat === "markdown" && existingHeadless.contentFormat === "text") {
      const parsed = parseMarkdownForEditing(existingHeadless.content);
      if (parsed.ok) {
        const wasDirty = isDirtyTabState(existingHeadless.tabState);
        edStore.setContentFormat(relPath, parsed.contentFormat);
        edStore.updateContent(relPath, parsed.html);
        if (wasDirty) edStore.setTabState(relPath, existingHeadless.tabState);
      } else {
        edStore.setSourceView(relPath, true);
      }
    }
    const promoted = edStore.getSnapshot().sessions[relPath];
    if (promoted && promoted.content !== null) {
      await persistSessionSnapshot({
        ...makePersistedSnapshot(
          relPath,
          promoted.content,
          promoted.editFormat,
          isDirtyTabState(promoted.tabState),
          promoted.sessionVersion,
          promoted.contentFormat,
        ),
        source: "active_editor_session",
        sessionMode: "ui_tab",
      });
    }
    return;
  }
  const requestId = beginOpenRequest(relPath);
  const hadSession = Boolean(edStore.getSnapshot().sessions[relPath]);
  if (!hadSession) edStore.openDoc(relPath);
  try {
    if (isDocxEditable(relPath)) {
      markTiming("open:begin");
      const pkg = await openOoxmlPackage(relPath);
      if (pkg.baseline === null) throw new Error("DOC_BASELINE_REQUIRED");
      const parsed = await parseDocx(pkg.bytes);
      const { doc } = docxModelToPmJson(parsed);
      const sections = readSections(parsed);
      const firstSect = sections[0];
      if (firstSect) {
        const patch: Parameters<typeof edViewPrefsStore.patchPrefs>[1] = {};
        if (firstSect.settings.textDirection) {
          patch.textDirection = normalizeTextDirection(firstSect.settings.textDirection);
        }
        if (firstSect.settings.pageBorder && firstSect.settings.pageBorderProps) {
          const bp = firstSect.settings.pageBorderProps;
          const sides = bp.sides ?? {};
          const firstSide = sides.top ?? sides.bottom ?? sides.left ?? sides.right;
          const rawVal = firstSide?.val ?? "single";
          const style = rawVal === "double" ? "double" : rawVal === "dashed" ? "dashed" : rawVal === "dotted" ? "dotted" : "solid";
          patch.pageBorder = {
            style,
            color: bp.color ? `#${bp.color.replace(/^#/, "")}` : "#334155",
            widthPx: Math.max(1, Math.min(6, Math.round((bp.widthPt || 1) * 1.33))),
            sides: {
              top: Boolean(sides.top),
              bottom: Boolean(sides.bottom),
              left: Boolean(sides.left),
              right: Boolean(sides.right),
            },
          };
        }
        const lnRestart = /<w:lnNumType\b[^>]*\bw:restart="([^"]+)"/.exec(firstSect.sectPrXml)?.[1];
        if (lnRestart === "continuous") patch.lineNumbers = "continuous";
        else if (lnRestart === "newPage") patch.lineNumbers = "perPage";
        if (Object.keys(patch).length > 0) {
          edViewPrefsStore.patchPrefs(relPath, patch);
        }
      }
      const parsedNotes = {
        footnotes: Object.fromEntries((parsed.footnotes ?? []).map((n) => [n.id, n.text])),
        endnotes: Object.fromEntries((parsed.endnotes ?? []).map((n) => [n.id, n.text])),
      };
      setDocxV2BaseSession(
        relPath,
        pkg.bytes,
        doc,
        parsedCommentsToV2Items(parsed.comments, doc),
        buildDocxStylesCss(parsed.styles, sections),
        parsedNotes,
      );
      markTiming("open:end");
      const pmContent = JSON.stringify(doc);
      const resolvedPageSetup = pkg.pageSetup ?? extractPageSetupFromParsedDoc(parsed);
      if (
        !applyOpenResult(
          relPath,
          requestId,
          pmContent,
          pkg.baseline,
          jumpLine,
          "html",
          "html",
          [],
          resolvedPageSetup,
        )
      ) {
        return;
      }
      const sess = edStore.getSnapshot().sessions[relPath];
      if (sess) {
        await persistSessionSnapshot(makePersistedSnapshot(relPath, pmContent, "html", false, sess.sessionVersion, "html"));
      }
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
    if (editFormat === "html_file") {
      upsertHtmlUdeSession(relPath, logicalContent, { revision: 1 });
    }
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
  const submittedSessionContent = session.content;
  const submittedSessionVersion = session.sessionVersion;
  try {
    const normalizedContent =
      session.editFormat === "html_file" ? serializeHtmlUdeForDisk(content) : content;
    await acceptAppliedPendingDiffsForSave(path, normalizedContent);
    const newBaseline = await saveTextWithBaseline(path, normalizedContent, session.baseline, override);
    edStore.setBaseline(path, newBaseline);
    const latest = edStore.getSnapshot().sessions[path];
    const changedDuringSave =
      latest?.content != null &&
      (
        latest.sessionVersion !== submittedSessionVersion ||
        (
          latest.content !== submittedSessionContent &&
          latest.content !== content &&
          latest.content !== normalizedContent
        )
      ) &&
      latest.content !== normalizedContent;
    if (latest?.content != null && changedDuringSave) {
      // SYS-ED-CORE-1（P0-3）：文本/HTML 保存期间用户继续输入时，严禁用旧提交快照覆写 LogicalState 或误标 saved。
      edStore.setTabState(path, "dirty");
      await persistSessionSnapshot(
        makePersistedSnapshot(
          path,
          latest.content,
          session.editFormat,
          true,
          latest.sessionVersion,
          latest.contentFormat,
        ),
      );
      emitDocSaved(path);
      return { ok: false, message: "已保存上一版本，编辑期间新增的修改仍待保存。" };
    }
    edStore.updateContent(path, normalizedContent);
    if (session.editFormat === "html_file") {
      if (!compactHtmlUdeSessionOnSave(path, normalizedContent)) {
        upsertHtmlUdeSession(path, normalizedContent);
      }
    }
    const sess = edStore.getSnapshot().sessions[path];
    if (sess) {
      await persistSessionSnapshot(makePersistedSnapshot(path, normalizedContent, sess.editFormat, false, sess.sessionVersion));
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
  const submittedSessionContent = session.content;
  const submittedSessionVersion = session.sessionVersion;
  try {
    await acceptAppliedPendingDiffsForSave(path, logicalContent);
    const newBaseline = await saveTextWithBaseline(path, markdown, session.baseline, override);
    edStore.setMarkdownSource(path, markdown);
    edStore.setBaseline(path, newBaseline);
    const latest = edStore.getSnapshot().sessions[path];
    const changedDuringSave =
      latest?.content != null &&
      (
        latest.sessionVersion !== submittedSessionVersion ||
        (latest.content !== submittedSessionContent && latest.content !== logicalContent)
      ) &&
      latest.content !== logicalContent;
    if (latest?.content != null && changedDuringSave) {
      // SYS-ED-CORE-1（P0-3）：Markdown 保存期间用户继续输入时保留最新 LogicalState 与 dirty，严禁旧快照回退覆盖。
      edStore.setTabState(path, "dirty");
      await persistSessionSnapshot(
        makePersistedSnapshot(
          path,
          latest.content,
          "markdown",
          true,
          latest.sessionVersion,
          latest.contentFormat,
        ),
      );
      emitDocSaved(path);
      return { ok: false, message: "已保存上一版本，编辑期间新增的修改仍待保存。" };
    }
    edStore.updateContent(path, logicalContent);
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


const activeDocxSaves = new Set<string>();

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-044, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-044
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=EditorPmDocAndBDocxSessionBaseline | out=SaveOutcomeAndRebasedSession | effect=IPC | delegate=doc.save_ooxml_package | does_not=mark_newer_session_content_saved
 */
/**
 * 保存 BDocx 文档（⌘S，DOCX 2.0 唯一主链）：PM JSON → patchDocxFromPmJson → doc.save_ooxml_package。
 */
export async function saveDocxDocument(
  html: string,
  override = false,
  onRebase?: (blocks: ReadonlyMap<string, string>) => string | undefined,
  writeHtml = html,
  pmJson?: JSONContent,
): Promise<SaveOutcome> {
  const path = edStore.getSnapshot().openPath;
  if (!path) return { ok: false, message: "无打开的文档" };
  return saveDocxSession(path, html, { override, onRebase, writeHtml, pmJson });
}

interface DocxSessionSaveOptions {
  override?: boolean;
  onRebase?: (blocks: ReadonlyMap<string, string>) => string | undefined;
  writeHtml?: string;
  pmJson?: JSONContent;
}

/** 按路径保存 BDocx 会话（DOCX 2.0 零 HTML 唯一写回链，无 DOCX 1.0 回退）。 */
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
  if (submitted.tabState !== "pending_diff") edStore.setTabState(path, "saving");
  try {
    await acceptAppliedPendingDiffsForSave(path, html);
    const effectivePmJson = options.pmJson
      ?? getDocxV2Session(path)?.pmDoc
      ?? getDocxV2Session(path)?.initialPmDoc
      ?? tryParsePmDocJson(html);
    const v2Sess = getDocxV2Session(path);
    if (!effectivePmJson || !v2Sess?.baseBytes || (baseline === null && !path.toLowerCase().endsWith(".draft.docx"))) {
      if (edStore.getSnapshot().sessions[path]?.instance === submitted.instance) {
        edStore.setTabState(path, "dirty");
      }
      return { ok: false, message: "BDocx 2.0 原生会话未就绪（缺少基础字节或文档模型），请重新打开文档后再保存" };
    }
    const basePatchOpts = peekDocxV2PatchOptions(path);
    const viewPrefs = edViewPrefsStore.getPrefs(path);
    const effectivePageSetup = pageSetup ?? v2Sess.pageSetupOverride ?? null;
    const layoutSec0 = effectivePageSetup?.layout?.sections?.[0];
    const layoutHdr0 = layoutSec0?.headers?.default;
    const effectiveWatermark = effectivePageSetup?.watermark ?? layoutHdr0?.watermark ?? undefined;
    const effectiveWatermarkStyle = effectivePageSetup?.watermarkStyle ?? layoutHdr0?.watermarkStyle ?? undefined;
    // F-22: 即使经历会话快照恢复/页面重载导致内存 v2SessionStore.headerFooterOverrides 清空，
    // 仍从 pageSetup.layout.sections[0] 的富页眉/页脚段落补齐 headerFooterOverrides，避免落盘丢页眉/页脚。
    const mergedHfOverrides: NonNullable<NonNullable<typeof basePatchOpts>["headerFooterOverrides"]> = {
      ...(basePatchOpts?.headerFooterOverrides ?? {}),
    };
    if (layoutSec0) {
      const slotPartMap: Array<["default" | "first" | "even", string, string]> = [
        ["default", "word/header1.xml", "word/footer1.xml"],
        ["first", "word/headerFirst.xml", "word/footerFirst.xml"],
        ["even", "word/headerEven.xml", "word/footerEven.xml"],
      ];
      for (const [slot, defaultHdrPart, defaultFtrPart] of slotPartMap) {
        const hdr = layoutSec0.headers?.[slot];
        const hdrPart = hdr?.part?.trim() ? hdr.part.trim() : defaultHdrPart;
        if (hdr?.paragraphs?.length && !(hdrPart in mergedHfOverrides)) {
          mergedHfOverrides[hdrPart] = {
            kind: "header",
            paragraphs: [],
            richParagraphs: hdr.paragraphs,
            borderRule: hdr.borderRule ? "bottom" : undefined,
            // M-1 / F-D03: 仅在基准包尚无该部件时做快照兜底，绝不在二次保存时覆盖已落盘的富样式页眉
            fallbackOnlyIfPartMissing: true,
          };
        }
        const ftr = layoutSec0.footers?.[slot];
        const ftrPart = ftr?.part?.trim() ? ftr.part.trim() : defaultFtrPart;
        if (ftr?.paragraphs?.length && !(ftrPart in mergedHfOverrides)) {
          mergedHfOverrides[ftrPart] = {
            kind: "footer",
            paragraphs: [],
            richParagraphs: ftr.paragraphs,
            borderRule: ftr.borderRule ? "top" : undefined,
            fallbackOnlyIfPartMissing: true,
          };
        }
      }
    }
    const mergedPageSetup = {
      ...(effectivePageSetup ?? {}),
      ...(effectiveWatermark !== undefined ? { watermark: effectiveWatermark } : {}),
      ...(effectiveWatermarkStyle !== undefined ? { watermarkStyle: effectiveWatermarkStyle } : {}),
      ...(viewPrefs.textDirection ? { textDirection: normalizeTextDirection(viewPrefs.textDirection) } : {}),
      ...(viewPrefs.pageBorder ? { pageBorder: viewPrefs.pageBorder } : {}),
      ...(viewPrefs.lineNumbers ? { lineNumbers: viewPrefs.lineNumbers } : {}),
      ...(viewPrefs.noteSettings ? { noteSettings: viewPrefs.noteSettings } : {}),
    };
    const hasMergedPageSetup = Object.keys(mergedPageSetup).length > 0;
    const hasMergedHf = Object.keys(mergedHfOverrides).length > 0;
    const patchOpts = (hasMergedPageSetup || hasMergedHf)
      ? {
          ...(basePatchOpts ?? {}),
          ...(hasMergedHf ? { headerFooterOverrides: mergedHfOverrides } : {}),
          ...(hasMergedPageSetup ? { pageSetup: mergedPageSetup } : {}),
        }
      : basePatchOpts;
    const patched = await patchDocxFromPmJson(v2Sess.baseBytes, effectivePmJson, patchOpts);
    const ooxmlSaved = await saveOoxmlPackage(path, patched.bytes, baseline, override);
    const preCommitCurrent = edStore.getSnapshot().sessions[path];
    const hasConcurrentEdit =
      preCommitCurrent?.instance === submitted.instance &&
      preCommitCurrent.sessionVersion !== submitted.sessionVersion;
    commitDocxV2SavedBytes(path, patched.bytes, { preserveOverrides: hasConcurrentEdit });
    if (baseline === null || override) void loadDocs().catch(() => {});
    const current = edStore.getSnapshot().sessions[path];
    if (current?.instance !== submitted.instance) return { ok: true };
    const unchanged = current.sessionVersion === submitted.sessionVersion;
    const savedContent = JSON.stringify(effectivePmJson);
    if (unchanged) {
      updateDocxV2PmDoc(path, effectivePmJson, { silent: true });
      edStore.updateContent(path, savedContent);
    }
    edStore.setBaseline(path, ooxmlSaved.baseline);
    if (current.tabState !== "pending_diff") {
      edStore.setTabState(path, unchanged ? "saved" : "dirty");
    }
    const sess = edStore.getSnapshot().sessions[path];
    if (sess) {
      await persistSessionSnapshot(makePersistedSnapshot(path, sess.content ?? savedContent, sess.editFormat, !unchanged, sess.sessionVersion));
    }
    deStore.markDraftSaved(path);
    emitDocSaved(path);
    return { ok: true };
  } catch (e) {
    const err = e as IpcLikeError;
    console.error("[saveDocxSession] save failed:", path, err);
    if (edStore.getSnapshot().sessions[path]?.instance === submitted.instance) {
      edStore.setTabState(path, "dirty");
    }
    return {
      ok: false,
      message: err.message ?? String(e),
      conflict: isSaveConflict(err) || err.code === "WS_EXISTS",
    };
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
  const candidates: Array<{ relPath: string; isActive: boolean; isExternal?: boolean }> = [];
  for (const tab of tabs) {
    if (tab.kind !== "doc") continue;
    const externalAdapter = findExternalAdapterForPath(tab.path);
    if (externalAdapter) {
      if (externalAdapter.isDirty?.(tab.path)) {
        candidates.push({ relPath: tab.path, isActive: false, isExternal: true });
      }
      continue;
    }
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
  // 将无 UI Tab 的无头脏会话（isHeadless=true）与外部独立宿主（BPptx / BXlsx）脏会话一并纳入“保存全部”
  const tabPaths = new Set(candidates.map((c) => c.relPath));
  for (const [relPath, session] of Object.entries(edStore.getSnapshot().sessions)) {
    if (tabPaths.has(relPath) || !session.isHeadless) continue;
    if (session.content === null || session.converting || session.tabState === "saving") continue;
    if (!isDirtyTabState(session.tabState)) continue;
    candidates.push({ relPath, isActive: false });
    tabPaths.add(relPath);
  }
  // WP-1.5b：当工作区存在 .xlsx 文档、已载入工作簿会话或工作簿提案时，向 Rust 权威会话表拉取无头/后台脏会话，
  // 防止未打开 UI 标签页的待保存工作簿被 Save All 遗漏；纯文本空工作区保持零冗余 IPC。
  const mayHaveDirtyXlsx =
    listXlsxV2SessionPaths().length > 0 ||
    wsStore.getSnapshot().docs.some((d) => !d.isDir && /\.xlsx$/i.test(d.relPath)) ||
    deStore.getSnapshot().diffs.some(
      (d) => d.hostKind === "sheet" || d.patchKind === "xlsx_ops" || /\.xlsx$/i.test(d.relPath ?? ""),
    );
  if (mayHaveDirtyXlsx) {
    try {
      const backendDirtyXlsx = await listDirtyXlsxSessions();
      for (const snap of backendDirtyXlsx) {
        if (snap?.relPath && snap.dirty && !snap.readOnly) {
          syncXlsxRustSession(snap.relPath, snap);
        }
      }
    } catch {
      // 非工作簿或测试 mock 未注册该命令时安全忽略，保持既有已载入外部会话保存
    }
  }
  // PPT-1.1 合龙：当工作区存在 .pptx 文档、已载入演示文稿会话或 PPTX 提案时，拉取 Rust 权威脏会话表兜底 Save All
  const mayHaveDirtyPptx =
    listPptxV2SessionPaths().length > 0 ||
    wsStore.getSnapshot().docs.some((d) => !d.isDir && /\.pptx$/i.test(d.relPath)) ||
    deStore.getSnapshot().diffs.some(
      (d) => d.hostKind === "pptx" || d.patchKind === "pptx_operation" || /\.pptx$/i.test(d.relPath ?? ""),
    );
  if (mayHaveDirtyPptx) {
    try {
      const res = await callIpcCommand<{
        sessions?: Array<{
          sessionId: string;
          relPath: string;
          dirty?: boolean;
          readOnly?: boolean;
        }>;
      }>("doc.pptx_list_dirty_sessions", {}, "doc");
      for (const snap of res?.sessions ?? []) {
        if (!snap?.relPath || !snap.sessionId || !snap.dirty || snap.readOnly) continue;
        const existing = getPptxV2Session(snap.relPath);
        if (existing) {
          existing.rustSessionId = snap.sessionId;
          existing.dirty = true;
        } else {
          const { bytes } = await getPptxRenderBytes(snap.sessionId);
          const deck = await openPptxForPreview(bytes);
          const entry = setPptxV2BaseSession(snap.relPath, bytes, "", deck);
          entry.rustSessionId = snap.sessionId;
          entry.dirty = true;
        }
      }
    } catch {
      // 非演示文稿或测试 mock 未注册该命令时安全忽略
    }
  }
  for (const extPath of listExternalDirtyPaths()) {
    if (tabPaths.has(extPath)) continue;
    candidates.push({ relPath: extPath, isActive: false, isExternal: true });
    tabPaths.add(extPath);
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
    if (candidate.isExternal) {
      const adapter = findExternalAdapterForPath(candidate.relPath);
      if (!adapter?.isDirty?.(candidate.relPath)) {
        continue;
      }
      try {
        const outcome = await saveExternalSession(candidate.relPath);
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
      continue;
    }
    const session = edStore.getSnapshot().sessions[candidate.relPath];
    if (!session || session.content === null || session.tabState === "saving" || !isDirtyTabState(session.tabState)) {
      continue;
    }
    try {
      const outcome = candidate.isActive
        ? await saveActiveCandidate(candidate.relPath)
        : session.isHeadless
          ? await saveHeadlessSession(candidate.relPath)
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
  const adapter = getSessionAdapter(session.editFormat);
  if (!adapter) return { ok: false, message: "不支持的编辑格式" };
  return adapter.saveInBackground(relPath, session);
}

// 注册现役 4 格式的统一 SessionAdapter（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）；
// 后续 BPptx / BXlsx 接入时直接经 registerSessionAdapter 挂载，无需改动主保存调度。
registerSessionAdapter({
  format: "text",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  // 纯文本族统一由 plain_text 宿主承载（BR-SYS-DATA-012 表项），无头会话不再只认 .txt。
  matchesHeadlessPath: (relPath) => getFormatSpec(relPath)?.host === "plain_text",
  saveInBackground: (relPath, session) => saveTextSession(relPath, session.content!),
});

registerSessionAdapter({
  format: "html_file",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  matchesHeadlessPath: (relPath) => isHtmlFile(relPath),
  saveInBackground: (relPath, session) => {
    if (session.contentFormat !== "text") {
      return Promise.resolve({
        ok: false,
        message: "旧版 HTML 草稿只含富文本片段，请先保留草稿并从磁盘重新打开。",
      });
    }
    return saveTextSession(relPath, session.content!);
  },
});

registerSessionAdapter({
  format: "markdown",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  matchesHeadlessPath: (relPath) => isMarkdownFile(relPath),
  saveInBackground: (relPath, session) => {
    if (session.sourceView && session.contentFormat !== "text") {
      return Promise.resolve({
        ok: false,
        message: "该 Markdown 文档正在源码视图，需切换到该标签保存",
      });
    }
    if (session.contentFormat === "text") {
      return saveMarkdownSession(relPath, session.content!, session.content!, "text");
    }
    const serialized = serializeMarkdownFromHtml(session.content!, session.markdownSource ?? "");
    if (!serialized.ok) return Promise.resolve({ ok: false, message: serialized.message });
    return saveMarkdownSession(relPath, serialized.markdown, session.content!, "html");
  },
});

registerSessionAdapter({
  format: "html",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  matchesHeadlessPath: (relPath) =>
    isDocxEditable(relPath)
    || (isNativeDocxPreview(relPath)
      && wsStore.getSnapshot().docs.some((d) => !d.isDir && d.relPath === relPath)),
  saveInBackground: (relPath, session) => {
    const v2Sess = getDocxV2Session(relPath);
    const pmJson = v2Sess?.pmDoc ?? v2Sess?.initialPmDoc ?? tryParsePmDocJson(session.content!);
    return saveDocxSession(relPath, session.content!, pmJson ? { pmJson } : undefined);
  },
});

registerSessionAdapter({
  format: "bpptx",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  isExternalHost: true,
  matchesHeadlessPath: (relPath) => isPptxEditable(relPath),
  isDirty: (relPath) => Boolean(getPptxV2Session(relPath)?.dirty),
  listDirtyPaths: () => listDirtyPptxV2Paths(),
  listSessionPaths: () => listPptxV2SessionPaths(),
  clearSession: (relPath) => {
    const current = getPptxV2Session(relPath);
    if (current?.rustSessionId) {
      void closePptxSession(current.rustSessionId).catch(() => {});
    }
    clearPptxV2Session(relPath);
  },
  saveInBackground: async () => ({ ok: false, message: "BPptx 使用外部宿主保存通路" }),
  saveExternalInBackground: async (relPath) => {
    const current = getPptxV2Session(relPath);
    if (!current) return { ok: false, message: "BPptx 会话未载入" };
    try {
      if (!current.rustSessionId) {
        return { ok: false, message: "BPptx Rust 会话未就绪，禁止绕过后端硬校验写回" };
      }
      const saved = await savePptxSession(current.rustSessionId, false);
      const { bytes } = await getPptxRenderBytes(current.rustSessionId);
      const nextDeck = await openPptxForPreview(bytes);
      commitPptxV2SavedBytes(relPath, bytes, saved.newBaseSha256, nextDeck);
      const updated = getPptxV2Session(relPath);
      if (updated) updated.rustSessionId = current.rustSessionId;
      emitBinderEvent("binder:doc-saved", { path: relPath });
      return { ok: true };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return {
        ok: false,
        message: err?.message ?? String(e),
        conflict: err?.code === "WS_SAVE_CONFLICT" || err?.code === "WS_EXISTS",
      };
    }
  },
});

registerSessionAdapter({
  format: "bxlsx",
  diffStrategy: "logical_state_preview",
  supportsHeadless: true,
  isExternalHost: true,
  matchesHeadlessPath: (relPath) => isXlsxEditable(relPath),
  isDirty: (relPath) => Boolean(getXlsxV2Session(relPath)?.dirty),
  listDirtyPaths: () => listDirtyXlsxV2Paths(),
  listSessionPaths: () => listXlsxV2SessionPaths(),
  clearSession: (relPath) => {
    const current = getXlsxV2Session(relPath);
    if (current?.rustSnapshot) {
      void closeXlsxSession(relPath).catch(() => {});
    }
    clearXlsxV2Session(relPath);
  },
  saveInBackground: async () => ({ ok: false, message: "BXlsx 使用外部宿主保存通路" }),
  saveExternalInBackground: async (relPath) => {
    const current = getXlsxV2Session(relPath);
    if (!current) return { ok: false, message: "BXlsx 会话未载入" };
    // P2-2：旧前端字节补丁回退已删除；BXlsx 保存只允许走权威 Rust 会话。
    if (!current.rustSnapshot) {
      return { ok: false, message: "BXlsx 权威 Rust 会话未就绪，禁止绕过会话写回" };
    }
    try {
      const res = await saveXlsxSession(relPath, false);
      syncXlsxRustSession(relPath, res.session);
      // D2（A-SYS-I-P-05 保存即接受）：后端已将有效 pending BXlsx 提案接受并落盘，前端同步 deStore 终态与已保存标记。
      for (const d of deStore.getSnapshot().diffs) {
        if (d.relPath === relPath && (d.hostKind === "sheet" || d.patchKind === "xlsx_ops") && d.state === "pending") {
          deStore.applyBackendState(d.diffId, "Accepted", true);
        }
      }
      deStore.markDraftSaved(relPath);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("binder:doc-saved", { detail: { path: relPath } }));
        window.dispatchEvent(new CustomEvent("binder:timeline-changed", { detail: { path: relPath } }));
        window.dispatchEvent(new CustomEvent("binder:xlsx-proposals-changed", { detail: { path: relPath } }));
      }
      return { ok: true };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return {
        ok: false,
        message: err?.message ?? String(e),
        conflict: err?.code === "WS_SAVE_CONFLICT" || err?.code === "WS_EXISTS",
      };
    }
  },
});

const inFlightHeadlessLoads = new Map<string, Promise<OpenDocSnapshot | null>>();

/** 判断路径是否属于可建立无头 LogicalState 的常规可编辑格式（统一经 SessionAdapter 注册表判定）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-182
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentRelPath | out=HeadlessEditableBoolean | does_not=own_decision
 */
export function isHeadlessEditablePath(relPath: string): boolean {
  return Boolean(findHeadlessAdapterForPath(relPath));
}

/** 为未打开的可编辑文档按需建立无头 LogicalState（Headless LogicalSession）。
 *  带单飞去重与工作区切换守卫：
 *  - 原生 .docx（is_bdocx=false）走方案 B：若磁盘已有同目录 *.draft.docx 则复用，否则仅在内存中读取原件字节
 *    建立 *.draft.docx 的无头逻辑态（baseline=null，不写磁盘，用户保存时才原子落盘创建实体草稿）；
 *  - BDocx 走同一 DOCX 2.0 零 HTML 链路并缓存 v2SessionStore；
 *  - MD/TXT/HTML 以 contentFormat=text 承载无损文本逻辑态（打开 UI Tab 时再按需升为 WYSIWYG）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-310, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-310
 * type:     EFFECT
 * chain:    ED-EDIT, DE-DIFF
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-003
 * boundary: in=UnopenedEditableDocRelPath | out=HeadlessLogicalStateSnapshot(noUiTabCreated) | does_not=activate_tab_or_write_disk
 */
export function ensureHeadlessSession(relPath: string): Promise<OpenDocSnapshot | null> {
  // 原生 .docx：映射到同目录 *.draft.docx；若磁盘已存在该草稿则复用既有草稿，否则在内存派生未落盘无头草稿
  const nativeSourcePath = isNativeDocxPreview(relPath) ? relPath : null;
  const targetPath = nativeSourcePath ? nativeDocxDraftPath(nativeSourcePath) : relPath;
  if (nativeSourcePath && wsStore.getSnapshot().docs.some((d) => !d.isDir && d.relPath === targetPath)) {
    return ensureHeadlessSession(targetPath);
  }
  const existing = edStore.getSnapshot().sessions[targetPath];
  if (existing && existing.content !== null) {
    const snaps = edStore.getOpenSnapshots("active_editor_session", targetPath);
    const snap = snaps[0] ?? null;
    if (snap && existing.isHeadless && existing.editFormat === "html") {
      const pmDoc = getDocxV2Session(targetPath)?.pmDoc ?? tryParsePmDocJson(existing.content);
      if (pmDoc) return Promise.resolve({ ...snap, blockSnapshots: extractHeadlessBlockSnapshots(pmDoc) });
    }
    return Promise.resolve(snap);
  }
  const inflight = inFlightHeadlessLoads.get(targetPath);
  if (inflight) return inflight;
  const scope = captureWorkspaceScope();
  const task = (async (): Promise<OpenDocSnapshot | null> => {
    if (isXlsxEditable(targetPath)) {
      const snap = await openXlsxSession(targetPath, false, false);
      if (!scope.isCurrent()) return null;
      syncXlsxRustSession(targetPath, snap);
      return null;
    }
    if (isPptxEditable(targetPath)) {
      const existingPptx = getPptxV2Session(targetPath);
      if (existingPptx?.rustSessionId) return null;
      const snap = await openPptxSession(targetPath);
      if (!scope.isCurrent()) return null;
      const { bytes } = await getPptxRenderBytes(snap.sessionId);
      if (!scope.isCurrent()) return null;
      const deck = await openPptxForPreview(bytes);
      if (!scope.isCurrent()) return null;
      const entry = setPptxV2BaseSession(targetPath, bytes, snap.baseSha256, deck);
      entry.rustSessionId = snap.sessionId;
      return null;
    }
    if (nativeSourcePath || isDocxEditable(targetPath)) {
      const pkg = nativeSourcePath
        ? await openOoxmlPackage(nativeSourcePath, { draftFromNative: true })
        : await openOoxmlPackage(targetPath);
      if (!scope.isCurrent()) return null;
      const parsed = await parseDocx(pkg.bytes);
      if (!scope.isCurrent()) return null;
      const { doc } = docxModelToPmJson(parsed);
      const headlessNotes = {
        footnotes: Object.fromEntries((parsed.footnotes ?? []).map((n) => [n.id, n.text])),
        endnotes: Object.fromEntries((parsed.endnotes ?? []).map((n) => [n.id, n.text])),
      };
      setDocxV2BaseSession(
        targetPath,
        pkg.bytes,
        doc,
        parsedCommentsToV2Items(parsed.comments, doc),
        buildDocxStylesCss(parsed.styles, readSections(parsed)),
        headlessNotes,
      );
      const pmContent = JSON.stringify(doc);
      edStore.loadHeadlessDoc(targetPath, pmContent, pkg.baseline, "html", "html", {
        pageSetup: pkg.pageSetup,
      });
      const sess = edStore.getSnapshot().sessions[targetPath];
      if (!sess) return null;
      const snapshot: OpenDocSnapshot = {
        ...makePersistedSnapshot(targetPath, pmContent, "html", false, sess.sessionVersion, "html"),
        baseline: pkg.baseline,
        source: "headless_editor_session",
        sessionMode: "headless",
        pageSetup: pkg.pageSetup,
        blockSnapshots: extractHeadlessBlockSnapshots(doc),
      };
      await persistSessionSnapshot(snapshot);
      return snapshot;
    }
    const { content, baseline } = await readDoc(targetPath);
    if (!scope.isCurrent()) return null;
    const editFormat: EditFormat = isHtmlFile(targetPath)
      ? "html_file"
      : isMarkdownFile(targetPath)
        ? "markdown"
        : "text";
    // 无头文本/Markdown/HTML 均以 contentFormat=text 持有原文，确保 replace_block/replace_document 往返无损；
    // 打开为 UI Tab 时由 openDocument 就地升为 WYSIWYG HTML。
    edStore.loadHeadlessDoc(targetPath, content, baseline, editFormat, "text", {
      ...(editFormat === "markdown" ? { markdownSource: content } : {}),
    });
    if (editFormat === "html_file") {
      upsertHtmlUdeSession(targetPath, content, { revision: 1 });
    }
    const sess = edStore.getSnapshot().sessions[targetPath];
    if (!sess) return null;
    const snapshot: OpenDocSnapshot = {
      ...makePersistedSnapshot(targetPath, content, editFormat, false, sess.sessionVersion, "text"),
      baseline,
      source: "headless_editor_session",
      sessionMode: "headless",
    };
    await persistSessionSnapshot(snapshot);
    return snapshot;
  })().finally(() => {
    inFlightHeadlessLoads.delete(targetPath);
  });
  inFlightHeadlessLoads.set(targetPath, task);
  return task;
}

/** 当无头会话已干净（无脏态）且该路径无待裁决 pending diff 时，回收内存会话与 v2SessionStore 字节缓存。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-411
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=ReclaimedBoolean | effect=memory | does_not=own_conflict_policy
 */
export function reclaimHeadlessSessionIfClean(relPath: string): boolean {
  const sess = edStore.getSnapshot().sessions[relPath];
  if (!sess?.isHeadless) return false;
  if (isDirtyTabState(sess.tabState)) return false;
  const hasPending = deStore.getSnapshot().diffs.some(
    (d) => d.relPath === relPath && d.state === "pending",
  );
  if (hasPending) return false;
  edStore.discardSession(relPath);
  clearDocxV2Session(relPath);
  clearHtmlUdeSession(relPath);
  return true;
}

/** 后台直接保存无头脏会话（供关闭流程 SM-SYS-02 与文件树/DiffCard 后台保存复用，不要求激活 UI Tab）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-351
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPath | out=SaveOutcome | does_not=own_decision
 */
export async function saveHeadlessSession(relPath: string): Promise<SaveOutcome> {
  const outcome = await saveSessionInBackground(relPath);
  if (outcome.ok) {
    const sess = edStore.getSnapshot().sessions[relPath];
    if (sess?.isHeadless && sess.tabState !== "pending_diff") {
      edStore.setTabState(relPath, "saved");
    }
    reclaimHeadlessSessionIfClean(relPath);
  }
  return outcome;
}

/** 显式放弃单篇文档的全部未保存修改：关闭打开标签、清内存会话与 OOXML/外部缓存，并同步删除 SQLite 脏快照行。
 *  用于保存失败/损坏文档的逃生通道，解除 WS_DELETE_DIRTY_TARGET / WS_RENAME_DIRTY_TARGET 与 Agent 删除阻断。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-412
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=SessionDiscarded | effect=memory | does_not=own_conflict_policy
 */
export async function discardDocumentSession(relPath: string): Promise<void> {
  for (const tab of tabsStore.getSnapshot().tabs) {
    if (tab.kind === "doc" && tab.path === relPath) {
      tabsStore.close(tab.id, { force: true });
    }
  }
  edStore.discardSession(relPath);
  clearDocxV2Session(relPath);
  clearPptxV2Session(relPath);
  clearXlsxV2Session(relPath);
  clearHtmlUdeSession(relPath);
  clearExternalSession(relPath);
  try {
    await deleteSessionSnapshot(relPath);
  } catch (e) {
    console.error(`discardDocumentSession delete snapshot failed ${relPath}`, e);
  }
}

/** 显式放弃某目录下全部文档的未保存修改（用于文件树确认删除含脏会话目录前清理数据库脏快照）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-413
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DirectoryPath | out=SessionsDiscarded | effect=memory | does_not=own_conflict_policy
 */
export async function discardDocumentSessionsUnder(dirPath: string): Promise<void> {
  const prefix = `${dirPath}/`;
  const targets = new Set<string>();
  for (const relPath of Object.keys(edStore.getSnapshot().sessions)) {
    if (relPath === dirPath || relPath.startsWith(prefix)) targets.add(relPath);
  }
  for (const relPath of listExternalDirtyPaths()) {
    if (relPath === dirPath || relPath.startsWith(prefix)) targets.add(relPath);
  }
  for (const relPath of targets) {
    await discardDocumentSession(relPath);
  }
  clearExternalSessionsUnder(dirPath);
}

/** 重载：重新从磁盘载入。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-414
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=NoInput | out=ReloadedDocumentState | effect=memory | does_not=own_conflict_policy
 */
export async function reloadDocument(): Promise<void> {
  const { openPath } = edStore.getSnapshot();
  if (openPath) await openDocument(openPath);
}
