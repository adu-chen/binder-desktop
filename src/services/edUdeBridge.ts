import type { JSONContent } from "@tiptap/core";
import {
  createUniversalStateFromEditor,
  createUniversalStateFromV2Session,
  lintDocxUniversalState,
  projectBlocksWithDeltaStyle,
  projectDocumentOverview,
  projectLayoutGeometryFeedback,
  queryBlocks,
  querySpans,
  queryTableCells,
  runUdeTransactionOnEditor,
  runUdeTransactionOnV2Session,
  type BlockQueryFilter,
  type BlockQueryHit,
  type DeltaBlockProjection,
  type DocumentOverviewProjection,
  type DocxUniversalState,
  type LayoutGeometryMetrics,
  type ProjectBlocksOptions,
  type SpanQueryFilter,
  type SpanQueryHit,
  type TableCellQueryFilter,
  type TableCellQueryHit,
  type UdeCommitResult,
  type UdeLintReport,
  type UdeTransactionRequest,
} from "../docxUde";
import { getDocxV2Revision, updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import { syncSideDomainsToV2Session } from "../docxUde/adapters";
import { getActiveEditor, getActiveEditorBinding } from "./edLocate";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-146, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-146
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=DocRelPathAndUdeQueryOrTransactionRequest | out=ActiveOrHeadlessSynchronizedUdeResult | does_not=write_disk_directly
 */

function resolveActiveEditorForPath(relPath: string) {
  const editor = getActiveEditor();
  const binding = getActiveEditorBinding();
  if (editor && !editor.isDestroyed && binding?.relPath === relPath) {
    return editor;
  }
  return null;
}

/**
 * 编辑器端统一 UDE 状态入口：
 * - 若 `relPath` 为当前活跃编辑器标签，直接包装实时 TipTap `EditorState`；
 * - 否则自动回落到零 DOM 的 `v2SessionStore` 无头会话，保证活跃态与无头态 100% 同构。
 */
export function getEditorUdeState(relPath: string): DocxUniversalState | null {
  const active = resolveActiveEditorForPath(relPath);
  if (active) {
    return createUniversalStateFromEditor(active, getDocxV2Revision(relPath) || 1, relPath);
  }
  return createUniversalStateFromV2Session(relPath);
}

/**
 * 编辑器端统一 UDE 事务执行入口：
 * - 活跃文档：在 TipTap `EditorView` 上单事务原子提交（1 步可撤销），并同步更新 `v2SessionStore`；
 * - 无头/后台文档：直接在 `v2SessionStore` 上零 DOM 原子提交并同步非内容域覆写。
 */
export function executeEditorUdeTransaction(
  relPath: string,
  request: UdeTransactionRequest,
): UdeCommitResult {
  const active = resolveActiveEditorForPath(relPath);
  if (active) {
    const rev = getDocxV2Revision(relPath) || 1;
    const result = runUdeTransactionOnEditor(active, request, rev, relPath);
    if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
      updateDocxV2PmDoc(relPath, result.nextState.editorState.doc.toJSON() as JSONContent);
      if (result.affectedDomains.length > 0) {
        syncSideDomainsToV2Session(relPath, result.nextState.sideState, result.affectedDomains);
      }
    }
    return result;
  }
  return runUdeTransactionOnV2Session(relPath, request);
}

export function queryEditorDocxBlocks(relPath: string, filter?: BlockQueryFilter): BlockQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? queryBlocks(state, filter) : [];
}

export function queryEditorDocxSpans(relPath: string, filter: SpanQueryFilter): SpanQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? querySpans(state, filter) : [];
}

export function queryEditorDocxTableCells(relPath: string, filter: TableCellQueryFilter): TableCellQueryHit[] {
  const state = getEditorUdeState(relPath);
  return state ? queryTableCells(state, filter) : [];
}

export function projectEditorDocxOverview(
  relPath: string,
  layoutMetrics?: LayoutGeometryMetrics,
): DocumentOverviewProjection | null {
  const state = getEditorUdeState(relPath);
  return state ? projectDocumentOverview(state, layoutMetrics) : null;
}

export function projectEditorDocxBlocks(
  relPath: string,
  options?: ProjectBlocksOptions,
): DeltaBlockProjection[] {
  const state = getEditorUdeState(relPath);
  return state ? projectBlocksWithDeltaStyle(state, options) : [];
}

/** 编辑器端统一 DOCX 2.0 15 规则 Linter 入口（支持可选的分页几何反馈联动）。 */
export function lintEditorDocx(
  relPath: string,
  layoutMetrics?: LayoutGeometryMetrics,
): UdeLintReport | null {
  const state = getEditorUdeState(relPath);
  if (!state) return null;
  const feedback = layoutMetrics ? projectLayoutGeometryFeedback(state, layoutMetrics) : undefined;
  return lintDocxUniversalState(state, feedback);
}
