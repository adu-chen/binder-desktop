import type { Editor, JSONContent } from "@tiptap/core";
import { getDocxV2Revision, getDocxV2Session, updateDocxV2PmDoc } from "../docxEngine/v2SessionStore";
import { createUniversalState, executeUdeTransaction, wrapEditorStateAsUniversalState } from "./state";
import type { DocxUniversalState, UdeCommitResult, UdeTransactionRequest } from "./types";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=ActiveTiptapEditorOrV2SessionAndUdeTransactionRequest | out=SynchronizedUdeCommitResult | does_not=write_disk_directly
 */

/** Active GUI 适配器：将活跃 TipTap `Editor` 包装为 `DocxUniversalState`。 */
export function createUniversalStateFromEditor(
  editor: Editor,
  docRevision = 1,
): DocxUniversalState {
  return wrapEditorStateAsUniversalState(editor.state, docRevision);
}

/**
 * Active GUI 适配器：在活跃 TipTap 编辑器上执行 UDE 事务。
 * - `dry_run` / `stage`：仅返回预览结果，不改动编辑器视图；
 * - `apply`：通过单次 `editor.view.dispatch` 原子替换文档，产生 1 步可完整撤销的历史记录。
 */
export function runUdeTransactionOnEditor(
  editor: Editor,
  request: UdeTransactionRequest,
  docRevision = 1,
): UdeCommitResult {
  const universalState = createUniversalStateFromEditor(editor, docRevision);
  const result = executeUdeTransaction(universalState, request);
  if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
    const tr = editor.state.tr.replaceWith(
      0,
      editor.state.doc.content.size,
      result.nextState.editorState.doc.content,
    );
    editor.view.dispatch(tr);
  }
  return result;
}

/** Headless 运行时适配器：从 `v2SessionStore` 构建零 DOM 的 `DocxUniversalState`。 */
export function createUniversalStateFromV2Session(relPath: string): DocxUniversalState | null {
  const session = getDocxV2Session(relPath);
  if (!session?.pmDoc) return null;
  return createUniversalState(session.pmDoc, {
    docRevision: getDocxV2Revision(relPath),
  });
}

/**
 * Headless 运行时适配器：在未打开 UI 的 `v2SessionStore` 会话上执行与 GUI 100% 同构的 UDE 事务。
 * - `apply` 成功时自动同步写回 `updateDocxV2PmDoc` 并推进 `docRevision`。
 */
export function runUdeTransactionOnV2Session(
  relPath: string,
  request: UdeTransactionRequest,
): UdeCommitResult {
  const universalState = createUniversalStateFromV2Session(relPath);
  if (!universalState) {
    return {
      ok: false,
      error: {
        code: "BLOCK_NOT_FOUND",
        targetId: relPath,
        message: `未找到路径 "${relPath}" 的 DOCX 2.0 内存会话`,
        reason: "v2_session_not_loaded",
      },
    };
  }
  const result = executeUdeTransaction(universalState, request);
  if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
    updateDocxV2PmDoc(relPath, result.nextState.editorState.doc.toJSON() as JSONContent);
  }
  return result;
}
