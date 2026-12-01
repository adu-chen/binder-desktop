import type { Editor, JSONContent } from "@tiptap/core";
import {
  deleteDocxV2Comment,
  getDocxV2Comments,
  getDocxV2Revision,
  getDocxV2Session,
  recordDocxV2HeaderFooterOverride,
  recordDocxV2NoteOverride,
  recordDocxV2StyleOverride,
  updateDocxV2PmDoc,
  upsertDocxV2Comment,
} from "../docxEngine/v2SessionStore";
import { createUniversalState, executeUdeTransaction, wrapEditorStateAsUniversalState } from "./state";
import type {
  DocxUniversalState,
  UdeCommitResult,
  UdeCommentThread,
  UdeSideState,
  UdeTransactionRequest,
} from "./types";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=ActiveTiptapEditorOrV2SessionAndUdeTransactionRequest | out=SynchronizedUdeCommitResult | does_not=write_disk_directly
 */

function extractPlainParagraphTexts(doc: JSONContent): string[] {
  const out: string[] = [];
  for (const child of doc.content ?? []) {
    const collect = (n: JSONContent): string => {
      if (typeof n.text === "string") return n.text;
      if (!Array.isArray(n.content)) return "";
      return n.content.map(collect).join("");
    };
    out.push(collect(child));
  }
  return out;
}

/** 将 UDE 事务变更的非内容域（样式表/页眉页脚/脚注尾注/批注）同步写入 `v2SessionStore`，直通 DOCX 2.0 落盘写回。 */
export function syncSideDomainsToV2Session(
  relPath: string,
  nextSide: UdeSideState,
  affectedDomains: readonly string[],
): void {
  const touched = new Set(affectedDomains);

  for (const dom of touched) {
    if (dom.startsWith("style:")) {
      const styleId = dom.slice("style:".length);
      const def = nextSide.styles[styleId];
      if (!def) continue;
      recordDocxV2StyleOverride(relPath, styleId, {
        ...(typeof def.run?.fontFamily === "string" ? { fontFamily: def.run.fontFamily } : {}),
        ...(typeof def.run?.fontSizePt === "number" ? { fontSizePt: def.run.fontSizePt } : {}),
        ...(typeof def.run?.colorHex === "string" ? { colorHex: def.run.colorHex } : {}),
        ...(typeof def.run?.bold === "boolean" ? { bold: def.run.bold } : {}),
        ...(typeof def.run?.italic === "boolean" ? { italic: def.run.italic } : {}),
        ...(typeof def.paragraph?.lineHeight === "number" ? { lineHeight: def.paragraph.lineHeight } : {}),
        ...(typeof def.paragraph?.spaceBeforePt === "number" ? { spaceBeforePt: def.paragraph.spaceBeforePt } : {}),
        ...(typeof def.paragraph?.spaceAfterPt === "number" ? { spaceAfterPt: def.paragraph.spaceAfterPt } : {}),
      });
    } else if (dom.startsWith("header:") || dom.startsWith("footer:")) {
      const part = nextSide.headersFooters[dom];
      if (!part) continue;
      const partPath = part.kind === "header"
        ? `word/header${part.sectionIndex + 1}.xml`
        : `word/footer${part.sectionIndex + 1}.xml`;
      const texts = extractPlainParagraphTexts(part.doc);
      recordDocxV2HeaderFooterOverride(
        relPath,
        partPath,
        part.kind,
        texts.map((text) => ({ text })),
      );
    } else if (dom.startsWith("footnote:") || dom.startsWith("endnote:")) {
      const kind = dom.startsWith("footnote:") ? "footnote" : "endnote";
      const noteId = dom.slice(kind.length + 1);
      const entry = kind === "footnote" ? nextSide.notes.footnotes[noteId] : nextSide.notes.endnotes[noteId];
      if (entry) {
        recordDocxV2NoteOverride(relPath, kind, {
          upsert: [{ id: noteId, text: extractPlainParagraphTexts(entry.doc).join("\n") }],
        });
      } else {
        recordDocxV2NoteOverride(relPath, kind, { deleteIds: [noteId] });
      }
    } else if (dom.startsWith("comment:")) {
      const commentId = dom.slice("comment:".length);
      const thread = nextSide.review.comments[commentId];
      if (thread) {
        upsertDocxV2Comment(relPath, {
          id: thread.id,
          author: thread.author,
          text: thread.text,
          quote: thread.quote,
          blockId: thread.blockId,
          resolved: thread.resolved,
          createdAt: thread.createdAt,
        });
      } else {
        deleteDocxV2Comment(relPath, commentId);
      }
    }
  }
}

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

/** Headless 运行时适配器：从 `v2SessionStore` 构建零 DOM 的 `DocxUniversalState`（含已有批注水合）。 */
export function createUniversalStateFromV2Session(relPath: string): DocxUniversalState | null {
  const session = getDocxV2Session(relPath);
  if (!session?.pmDoc) return null;
  const commentsMap: Record<string, UdeCommentThread> = {};
  for (const item of getDocxV2Comments(relPath)) {
    commentsMap[item.id] = { ...item, replies: [] };
  }
  return createUniversalState(session.pmDoc, {
    docRevision: getDocxV2Revision(relPath),
    sideState: {
      review: { comments: commentsMap, revisions: {} },
    },
  });
}

/**
 * Headless 运行时适配器：在未打开 UI 的 `v2SessionStore` 会话上执行与 GUI 100% 同构的 UDE 事务。
 * - `apply` 成功时自动同步写回 `updateDocxV2PmDoc` 以及样式表/页眉页脚/注脚/批注覆写，直通 DOCX 2.0 磁盘保存。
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
    if (result.affectedDomains.length > 0) {
      syncSideDomainsToV2Session(relPath, result.nextState.sideState, result.affectedDomains);
    }
  }
  return result;
}
