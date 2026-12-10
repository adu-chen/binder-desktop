import { useCallback, useEffect, useRef, useState } from "react";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { edStore, hashLogicalContent, useEdStore } from "../../store/edStore";
import { deStore } from "../../store/deStore";
import { saveDocument } from "../../services/edService";
import { exportDoc, printCurrentWindow } from "../../services/prvService";
import {
  bindActiveEditorDocument,
  clearActiveEditorBinding,
  getActiveEditorBinding,
  registerActivePlainTextSource,
  registerActiveSaveHandlerScoped,
} from "../../services/edLocate";
import {
  notifyDiffHostReady,
  registerDiffHostAdapter,
  subscribeDiffHostReady,
} from "../../diffCore/hostRegistry";
import { computeDiffOverlapDescriptor } from "../../diffCore/coordinator";
import { deriveDiffAnchor, type DiffAnchor, type DiffHostAdapter, type LocateOutcome } from "../../diffCore/types";
import { acknowledgePreview } from "../../services/agService";
import { expireOverlappingPendingDiffs } from "../../services/deService";
import { extensionOf, getFormatSpec } from "../../types/fileFormats";
import type { EditorExportFormat } from "./exportTargets";
import { executeCommand, isImeComposing, registerCommands } from "../../services/commandRegistry";
import { SurfaceContextMenu } from "../ui/ContextMenu";

/**
 * @GOV
 * codes:    BR-ED-DATA-013-DATA-ED-ED-EDIT-354
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-013
 * boundary: in=PlainTextSourceString | out=CharacterWordLineMetrics(noLocaleDependence)
 */
/** 纯文本状态栏指标（字符按码点、汉字按字计数、拉丁按词计数）。 */
/** 大文本上限：超过 10 MiB（UTF-16 字符数近似）拒绝进入 CodeMirror，避免 WKWebView 卡死。 */
export const PLAIN_TEXT_MAX_CHARS = 10 * 1024 * 1024;

export function isPlainTextTooLarge(lengthOrText: number | string): boolean {
  const length = typeof lengthOrText === "number" ? lengthOrText : lengthOrText.length;
  return length > PLAIN_TEXT_MAX_CHARS;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-078
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PlainTextContent | out=CharacterWordLineCounts | does_not=own_decision
 */
export function countPlainTextMetrics(text: string): { chars: number; words: number; lines: number } {
  const chars = Array.from(text).length;
  const cjk = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
  const latin = text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, " ").match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  return { chars, words: cjk + latin, lines: text.length === 0 ? 1 : text.split("\n").length };
}

export type PlainTextLineEnding = "\n" | "\r\n" | "\r";

/**
 * @GOV
 * codes:    BR-ED-DATA-013-QUERY-ED-ED-EDIT-351
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-013
 * boundary: in=PlainTextDiskContent | out=DominantLineEnding(crlf|lf|cr, defaultLf)
 */
/** 探测磁盘文本的主换行符（混合换行按多数决；无换行默认 LF）。 */
export function detectLineEnding(text: string): PlainTextLineEnding {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  if (crlf >= cr && crlf >= lf && crlf > 0) return "\r\n";
  if (cr > lf) return "\r";
  return "\n";
}

/**
 * @GOV
 * codes:    BR-ED-DATA-013-QUERY-ED-ED-EDIT-352
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-013
 * boundary: in=DiskTextAndLineEnding | out=EditorTextLfNormalized
 */
/** 磁盘文本 → 编辑器文本（CodeMirror 内部只认 LF）。 */
export function toEditorText(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * @GOV
 * codes:    BR-ED-DATA-013-QUERY-ED-ED-EDIT-353
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-013
 * boundary: in=EditorTextAndLineEnding | out=DiskTextWithOriginalLineEnding
 */
/** 编辑器文本 → 磁盘文本（按原文件主换行符还原，保留 Tab/行尾/BOM）。 */
export function toDiskText(editorText: string, eol: PlainTextLineEnding): string {
  return eol === "\n" ? editorText : editorText.split("\n").join(eol);
}

/** 整篇替换（保留尽量合理的光标位置）；程序化装载/回滚不进入撤销栈，避免 ⌘Z 清空刚打开的文档。 */
function replaceDocumentText(view: EditorView, text: string): void {
  if (view.state.doc.toString() === text) return;
  const anchor = Math.min(view.state.selection.main.anchor, text.length);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor },
    annotations: Transaction.addToHistory.of(false),
  });
}

/** Diff 预览占位文案（与 Editor 的 synthetic after 保持同一判定）。 */
function isSyntheticAfter(after: string): boolean {
  return after === "（样式修改）" || after === "（AI 修改建议，接受后应用到文档）";
}

const PRINT_SURFACE_CLASS = "pte-print-surface";
const languageCompartment = new Compartment();

// W2.3/W3（DIFF-P2-08）：PlainText CodeMirror 行级 GreenReview 装饰扩展，与 deStore 单源同步。
const setGreenReviewLinesEffect = StateEffect.define<number[]>();
const greenReviewLineDeco = Decoration.line({ class: "cm-green-review-line" });
const greenReviewLinesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGreenReviewLinesEffect)) {
        const builder = new RangeSetBuilder<Decoration>();
        const uniqueSorted = Array.from(new Set(effect.value))
          .filter((ln) => Number.isInteger(ln) && ln >= 1 && ln <= tr.state.doc.lines)
          .sort((a, b) => a - b);
        for (const ln of uniqueSorted) {
          const line = tr.state.doc.line(ln);
          builder.add(line.from, line.from, greenReviewLineDeco);
        }
        return builder.finish();
      }
    }
    return tr.docChanged ? decos.map(tr.changes) : decos;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function collectPlainTextGreenReviewLines(relPath: string, totalLines: number): number[] {
  const lines = new Set<number>();
  for (const diff of deStore.getSnapshot().diffs) {
    if (diff.relPath !== relPath) continue;
    if ((diff.state !== "pending" && diff.state !== "applying") || !diff.draftApplied) continue;
    const anchor = deriveDiffAnchor(diff);
    if (anchor.kind === "text_line") {
      const start = Math.max(1, Math.min(anchor.startLine, totalLines));
      const end = Math.max(start, Math.min(anchor.endLine, totalLines));
      for (let ln = start; ln <= end; ln += 1) lines.add(ln);
    } else if (anchor.kind === "document_scope") {
      const cap = Math.min(totalLines, 500);
      for (let ln = 1; ln <= cap; ln += 1) lines.add(ln);
    }
  }
  return Array.from(lines).sort((a, b) => a - b);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-013-QUERY-ED-ED-EDIT-357
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-013
 * boundary: in=RelPath | out=CodeMirrorLanguageExtensionOrNull(lazyModuleLoadNoAutocompleteNoLint)
 */
/** 按扩展名懒加载语法高亮（仅语言包；不引入补全/lint/格式化）。 */
export async function loadPlainTextLanguage(relPath: string): Promise<Extension | null> {
  const ext = extensionOf(relPath);
  switch (ext) {
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "yaml":
    case "yml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "xml":
      return (await import("@codemirror/lang-xml")).xml();
    case "css":
      return (await import("@codemirror/lang-css")).css();
    case "js":
      return (await import("@codemirror/lang-javascript")).javascript();
    case "ts":
      return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
    case "py":
      return (await import("@codemirror/lang-python")).python();
    case "sql":
      return (await import("@codemirror/lang-sql")).sql();
    default:
      return null;
  }
}

/**
 * PlainText 编辑宿主（PLAIN-TEXT-HOST-01）：CodeMirror 6 源码编辑，替代 .txt 的 TipTap 纯文本模式。
 *
 * - 真值仍是 `edStore.sessions[path].content`（X-FORBID-007）；CodeMirror 文档只是同一 LogicalState 的视图，
 *   逐字保存、不做换行/制表符/BOM 归一（数据保真）。
 * - 保存沿用 `saveDocument`（BR-ED-STATE-003 冲突不静默覆盖）：冲突时内联确认后才 override。
 * - Diff 走 `plain_text` 宿主适配器 + `DiffAnchor.text_line` 定位；`replace_document` 草稿预览在基线一致时整篇应用。
 * - 非 UTF-8 文件在打开链被 WS 拒绝，宿主不以空内容兜底、不转码。
 *
 * @GOV
 * codes:    BR-ED-DATA-013-RB-ED-ED-EDIT-348, BR-ED-STATE-003-RB-ED-ED-EDIT-348, BR-DE-DATA-001-RB-ED-ED-EDIT-348
 * type:     RB
 * chain:    ED-EDIT, DE-DIFF
 * rules:    BR-ED-DATA-013, BR-ED-STATE-003, BR-DE-DATA-001
 * boundary: in=PlainTextSessionAndCodeMirrorView | out=CodeMirrorHostWithSaveConflictAndTextLineDiffPreview | does_not=normalizeLineEndingsOrWriteDiskWithoutSave
 */
type PlainExportFormat = Exclude<EditorExportFormat, "pdf">;

function plainExportTargets(path: string): PlainExportFormat[] {
  return (getFormatSpec(path)?.exportTargets ?? []).filter(
    (target): target is PlainExportFormat =>
      target === "docx" || target === "html" || target === "md" || target === "txt" || target === "epub",
  );
}

/** 当前纯文本右键快照；命令只读此对象，不持有业务真值。 */
interface PlainTextMenuTarget {
  canCopy: boolean;
  canCut: boolean;
  canPaste: boolean;
  exportFormats: PlainExportFormat[];
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onFind: () => void;
  onSave: () => void;
  onPrint: () => void;
  onExport: (format: PlainExportFormat) => void;
}

export function PlainTextEditor({ path }: { path: string }) {
  const { loadSeq, jumpLine, openPath: activePath } = useEdStore();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const printRef = useRef<HTMLPreElement>(null);
  const applyingRef = useRef(false);
  const eolRef = useRef<PlainTextLineEnding>("\n");
  const greenLinesKeyRef = useRef<string>("");
  const pathRef = useRef(path);
  pathRef.current = path;

  const syncGreenReviewLines = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    const lines = collectPlainTextGreenReviewLines(pathRef.current, view.state.doc.lines);
    const key = lines.join(",");
    if (key === greenLinesKeyRef.current) return;
    greenLinesKeyRef.current = key;
    view.dispatch({ effects: setGreenReviewLinesEffect.of(lines) });
  }, []);

  const [status, setStatus] = useState({ line: 1, col: 1, chars: 0, words: 0 });
  const [oversized, setOversized] = useState(false);
  const [oversizedPreview, setOversizedPreview] = useState("");
  const oversizedRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const lastFlushedRef = useRef<string | null>(null);
  const metricsRef = useRef({ chars: 0, words: 0 });
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ message: string; resolve: (confirmed: boolean) => void } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: PlainTextMenuTarget } | null>(null);

  const updateStatus = useCallback((recomputeMetrics = false) => {
    const view = viewRef.current;
    if (!view) return;
    const selection = view.state.selection.main;
    const line = view.state.doc.lineAt(selection.head);
    // 指标全量扫描 O(n)：只在装载/落库节流点重算，光标移动不重复扫全文。
    if (recomputeMetrics) metricsRef.current = countPlainTextMetrics(view.state.doc.toString());
    setStatus({
      line: line.number,
      col: selection.head - line.from + 1,
      chars: metricsRef.current.chars,
      words: metricsRef.current.words,
    });
  }, []);

  /** 把视图最新正文落回 edStore（大文档节流；保存/切页/卸载前强制 flush）。 */
  const flushDocToStore = useCallback((refreshStatus = true) => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const view = viewRef.current;
    if (!view) return;
    const diskText = toDiskText(view.state.doc.toString(), eolRef.current);
    lastFlushedRef.current = diskText;
    edStore.updateContent(pathRef.current, diskText);
    if (refreshStatus) updateStatus(true);
  }, [updateStatus]);
  const flushDocRef = useRef(flushDocToStore);
  flushDocRef.current = flushDocToStore;

  const scheduleDocSync = useCallback(() => {
    if (syncTimerRef.current !== null) return;
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      flushDocToStore(true);
    }, 150);
  }, [flushDocToStore]);

  const applyPendingDrafts = useCallback(() => {
    const view = viewRef.current;
    if (!view || oversizedRef.current) return;
    const relPath = pathRef.current;
    const session = edStore.getSnapshot().sessions[relPath];
    if (!session || session.content === null) return;
    for (const diff of deStore.getSnapshot().diffs) {
      if (diff.relPath !== relPath || diff.state !== "pending" || diff.readonly) continue;
      if (diff.draftApplied || diff.draftSaved) continue;
      if (diff.patchKind !== "replace_document" && diff.patchKind !== "replace_block") continue;
      if (diff.patchKind === "replace_document" && (!diff.after || isSyntheticAfter(diff.after))) continue;
      if (diff.patchKind === "replace_block" && isSyntheticAfter(diff.after)) continue;
      const current = view.state.doc.toString();
      const diskBefore = toDiskText(current, eolRef.current);
      if (diff.baseContentHash && hashLogicalContent(diskBefore) !== diff.baseContentHash) {
        deStore.markDraftPreviewFailed(diff.diffId, "ED_DRAFT_BASE_ADVANCED");
        continue;
      }
      let afterEditorText: string;
      if (diff.patchKind === "replace_block") {
        // W2.3（DIFF-P1-01）：支持活跃纯文本/代码文档的 replace_block 块级预览，消除永久 queued 死锁
        const idx = typeof diff.blockIndex === "number" ? diff.blockIndex : -1;
        const lines = current.split("\n");
        if (idx < 0 || idx >= lines.length) {
          deStore.markDraftPreviewFailed(diff.diffId, "ED_DRAFT_ANCHOR_LOST");
          continue;
        }
        lines[idx] = toEditorText(diff.after);
        afterEditorText = lines.join("\n");
      } else {
        afterEditorText = toEditorText(diff.after);
      }
      const diskAfter = toDiskText(afterEditorText, eolRef.current);
      applyingRef.current = true;
      replaceDocumentText(view, afterEditorText);
      applyingRef.current = false;
      lastFlushedRef.current = diskAfter;
      edStore.updateContent(relPath, diskAfter);
      edStore.setTabState(relPath, "dirty");
      deStore.markDraftApplied(diff.diffId, diskBefore, session.tabState, diskAfter);
      const overlap = computeDiffOverlapDescriptor(diff);
      void expireOverlappingPendingDiffs(
        relPath,
        [diff.diffId],
        overlap.targetKeys,
        overlap.isFullDocument,
      );
      if (diff.previewContinuationRequired) void acknowledgePreview(diff.diffId);
      updateStatus(true);
      break;
    }
  }, []);
  const applyPendingDraftsRef = useRef(applyPendingDrafts);
  applyPendingDraftsRef.current = applyPendingDrafts;

  // 创建 CodeMirror 实例（仅一次；切换标签由 Workbench key 重挂）。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "",
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          greenReviewLinesField,
          history(),
          drawSelection(),
          dropCursor(),
          bracketMatching(),
          indentOnInput(),
          languageCompartment.of([]),
          EditorView.lineWrapping,
          search({ top: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !applyingRef.current) {
              // 先立起同步 timer，再 setTabState：否则 store 订阅会在 timer 为空时把旧会话内容回灌视图。
              scheduleDocSync();
              const session = edStore.getSnapshot().sessions[pathRef.current];
              if (session && session.tabState !== "dirty" && session.tabState !== "pending_diff") {
                edStore.setTabState(pathRef.current, "dirty");
              }
            }
            if (update.docChanged || update.selectionSet) updateStatus(false);
          }),
        ],
      }),
    });
    viewRef.current = view;
    updateStatus(true);
    return () => {
      flushDocRef.current(false);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
    };
  }, [updateStatus, scheduleDocSync]);

  // 语法高亮按扩展名懒加载（独立 chunk）；未登记语言保持纯文本。
  useEffect(() => {
    let cancelled = false;
    void loadPlainTextLanguage(path)
      .then((language) => {
        const view = viewRef.current;
        if (!view || cancelled || !language) return;
        view.dispatch({ effects: languageCompartment.reconfigure(language) });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path]);

  // 会话 → 视图装载（loadSeq 变化即重载）。全局活动绑定/保存处理器/宿主就绪在下方按 activePath 注册，
  // 避免 SYS 的 plain_text 保活同时挂载多个实例时，隐藏 Tab 抢占活动保存与定位句柄。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    // 切页/外部重载前先把尚未落库的节流正文写回会话，避免用旧 session 覆盖最新视图。
    if (syncTimerRef.current !== null) flushDocRef.current(false);
    const session = edStore.getSnapshot().sessions[path];
    const diskText = session?.content ?? "";
    lastFlushedRef.current = diskText;
    eolRef.current = detectLineEnding(diskText);
    if (isPlainTextTooLarge(diskText.length)) {
      oversizedRef.current = true;
      setOversized(true);
      setOversizedPreview(diskText.slice(0, 200_000));
      applyingRef.current = true;
      replaceDocumentText(view, "");
      applyingRef.current = false;
      metricsRef.current = countPlainTextMetrics(diskText);
      updateStatus(false);
      return;
    }
    oversizedRef.current = false;
    setOversized(false);
    setOversizedPreview("");
    applyingRef.current = true;
    replaceDocumentText(view, toEditorText(diskText));
    applyingRef.current = false;
    updateStatus(true);
    if (activePath === path && jumpLine && jumpLine > 0) {
      const line = Math.min(Math.max(1, jumpLine), view.state.doc.lines);
      const pos = view.state.doc.line(line).from;
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    }
    applyPendingDraftsRef.current();
    greenLinesKeyRef.current = "";
    syncGreenReviewLines();
  }, [activePath, path, loadSeq, jumpLine, updateStatus, syncGreenReviewLines]);

  // 会话内容被其它链路改写（Diff open_session / 外部重载）时回灌视图；对自身写回幂等。
  useEffect(() => {
    const unsubscribe = edStore.subscribe(() => {
      const view = viewRef.current;
      if (!view) return;
      const session = edStore.getSnapshot().sessions[pathRef.current];
      if (!session || session.content === null) return;
      // 本地节流同步未落库时，忽略仅由 setTabState 触发的同内容通知，避免用旧 session 覆盖视图。
      if (syncTimerRef.current !== null && session.content === lastFlushedRef.current) return;
      const editorText = toEditorText(session.content);
      if (editorText === view.state.doc.toString()) return;
      eolRef.current = detectLineEnding(session.content);
      applyingRef.current = true;
      replaceDocumentText(view, editorText);
      applyingRef.current = false;
      lastFlushedRef.current = session.content;
      updateStatus(true);
    });
    return () => {
      unsubscribe();
    };
  }, [updateStatus]);

  // Diff 卡状态变化 → 应用待预览草稿并同步行级 GreenReview 装饰。
  useEffect(() => {
    const unsubscribe = deStore.subscribe(() => {
      queueMicrotask(() => {
        applyPendingDraftsRef.current();
        syncGreenReviewLines();
      });
    });
    return () => {
      unsubscribe();
    };
  }, [syncGreenReviewLines]);

  // 保存处理器按宿主作用域注册（Editor 的处理器只在 rich_doc 时注册）。
  const saveRef = useRef<(override?: boolean) => Promise<{ ok: boolean; message?: string; conflict?: boolean }>>(
    async () => ({ ok: false, message: "编辑器未就绪" }),
  );
  saveRef.current = async (override = false) => {
    const view = viewRef.current;
    if (!view) return { ok: false, message: "编辑器未就绪" };
    // 保活态下可能存在多个 PlainTextEditor；只有当前活动 path 的实例允许写盘。
    if (edStore.getSnapshot().openPath !== pathRef.current) {
      return { ok: false, message: "非活动编辑会话，已拒绝写盘" };
    }
    if (oversizedRef.current) {
      return { ok: false, message: `文件超过 ${PLAIN_TEXT_MAX_CHARS / (1024 * 1024)} MiB，纯文本宿主已拒绝编辑/写盘；请使用本地打开或外部编辑器。` };
    }
    flushDocToStore(false);
    const outcome = await saveDocument(toDiskText(view.state.doc.toString(), eolRef.current), override);
    if (outcome.ok) {
      setNotice("已保存");
      return outcome;
    }
    if (outcome.conflict && !override) {
      const confirmed = await new Promise<boolean>((resolve) => {
        setConflict({
          message: `${outcome.message ?? "磁盘内容已在打开后变化。"} 确定覆盖磁盘版本并保留当前编辑吗？`,
          resolve: (value) => {
            setConflict(null);
            resolve(value);
          },
        });
      });
      if (confirmed) return saveRef.current(true);
      setNotice("已取消覆盖，编辑仍保留");
      return { ok: false, message: "已取消覆盖" };
    }
    setNotice(`保存失败：${outcome.message ?? "未知错误"}`);
    return outcome;
  };

  // 活动实例注册：全局保存处理器、active 文档绑定、源码读取器、Diff 宿主就绪都只由当前 tab 持有。
  useEffect(() => {
    if (activePath !== path || oversized) return;
    const view = viewRef.current;
    if (!view) return;
    bindActiveEditorDocument({ relPath: path, loadSeq, editFormat: "text", contentFormat: "text" });
    registerActivePlainTextSource(() => toDiskText(view.state.doc.toString(), eolRef.current));
    notifyDiffHostReady("plain_text", path);
    const unregisterSave = registerActiveSaveHandlerScoped(() => saveRef.current());
    return () => {
      flushDocRef.current(false);
      unregisterSave();
      registerActivePlainTextSource(null);
      const binding = getActiveEditorBinding();
      if (binding?.relPath === path) clearActiveEditorBinding();
    };
  }, [activePath, path, loadSeq, oversized]);

  // plain_text Diff 宿主适配器：text_line 定位 + 整篇草稿回滚。仅活动实例注册，避免隐藏实例覆盖。
  useEffect(() => {
    if (activePath !== path || oversized) return;
    const adapter: DiffHostAdapter = {
      hostKind: "plain_text",
      previewMode: "in_place_draft",
      isReady: (relPath: string) => {
        const snap = edStore.getSnapshot();
        return Boolean(!oversizedRef.current && viewRef.current && snap.openPath === relPath && snap.loadSeq > 0);
      },
      onReady: (listener) => subscribeDiffHostReady("plain_text", listener),
      locate: async (relPath: string, anchor: DiffAnchor): Promise<LocateOutcome> => {
        const view = viewRef.current;
        if (!view) return { status: "host_unavailable", reason: "ready_timeout" };
        if (edStore.getSnapshot().openPath !== relPath) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        if (anchor.kind === "document_scope") {
          return { status: "located_document", domain: anchor.domain };
        }
        if (anchor.kind !== "text_line") {
          return { status: "anchor_lost", triedTargets: [] };
        }
        const total = view.state.doc.lines;
        const start = Math.min(Math.max(1, anchor.startLine), total);
        const end = Math.min(Math.max(start, anchor.endLine), total);
        const from = view.state.doc.line(start).from;
        const to = view.state.doc.line(end).to;
        view.dispatch({
          selection: { anchor: from, head: to },
          effects: EditorView.scrollIntoView(from, { y: "center" }),
        });
        view.focus();
        return { status: "located", resolvedTarget: `L${start}-${end}` };
      },
      rollbackDocumentDraft: (relPath: string, baseContent: string) => {
        const view = viewRef.current;
        if (!view || relPath !== pathRef.current) {
          return { ok: false, reason: "HOST_UNAVAILABLE" };
        }
        applyingRef.current = true;
        // DIFF-P3-05：回滚前做 LF 归一化，保持与 detectLineEnding / toDiskText 往返一致
        replaceDocumentText(view, toEditorText(baseContent));
        applyingRef.current = false;
        flushDocRef.current(false);
        updateStatus(true);
        return { ok: true };
      },
      rollbackBlockDraft: (relPath: string, baseContent: string, anchor: DiffAnchor) => {
        const view = viewRef.current;
        if (!view || relPath !== pathRef.current) return { ok: false, reason: "HOST_UNAVAILABLE" };
        if (anchor.kind !== "text_line") return { ok: false, reason: "UNSUPPORTED_ANCHOR" };
        const baseLines = toEditorText(baseContent).split("\n");
        const currentLines = view.state.doc.toString().split("\n");
        const start = Math.min(Math.max(1, anchor.startLine), currentLines.length);
        const end = Math.min(Math.max(start, anchor.endLine), currentLines.length);
        if (start > baseLines.length) return { ok: false, reason: "ANCHOR_LOST" };
        const insert = baseLines.slice(start - 1, Math.min(end, baseLines.length)).join("\n");
        const from = view.state.doc.line(start).from;
        const to = view.state.doc.line(end).to;
        applyingRef.current = true;
        view.dispatch({
          changes: { from, to, insert },
          annotations: Transaction.addToHistory.of(false),
        });
        applyingRef.current = false;
        flushDocRef.current(false);
        updateStatus(true);
        return { ok: true };
      },
    };
    return registerDiffHostAdapter(adapter);
  }, [activePath, path, oversized, updateStatus]);

  const exportTargets = plainExportTargets(path);

  const handleExport = async (format: PlainExportFormat) => {
    const saved = await saveRef.current();
    if (!saved.ok) return;
    try {
      const destination = await exportDoc(path, format);
      setNotice(`已导出：${destination}`);
    } catch (error) {
      setNotice(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handlePrint = async () => {
    const saved = await saveRef.current();
    if (!saved.ok) return;
    const surface = printRef.current;
    if (surface) surface.textContent = viewRef.current?.state.doc.toString() ?? "";
    document.body.classList.add("pte-printing");
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("pte-printing");
    };
    // 打印面板取内容发生在用户确认之后；沿用编辑器的 afterprint + 3s 兜底清理。
    window.addEventListener("afterprint", cleanup, { once: true });
    window.setTimeout(cleanup, 3000);
    try {
      await printCurrentWindow();
    } catch (error) {
      setNotice(`打印失败：${error instanceof Error ? error.message : String(error)}`);
      cleanup();
    }
  };

  const handleExportRef = useRef(handleExport);
  handleExportRef.current = handleExport;
  const handlePrintRef = useRef(handlePrint);
  handlePrintRef.current = handlePrint;

  // SYS-IC-01：仅活动纯文本实例注册 scope=plaintext 命令；保活隐藏实例不覆盖活动实例。
  useEffect(() => {
    if (activePath !== path || oversized) return;
    const whenActive = () => edStore.getSnapshot().activePath === path && !oversizedRef.current;
    const view = () => viewRef.current;
    return registerCommands([
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "plaintext",
        allowInInput: true,
        nativeMenu: true,
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "file", order: 10 }],
        run: () => { void saveRef.current(); },
      },
      {
        id: "doc.print",
        label: "打印",
        category: "file",
        scope: "plaintext",
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "file", order: 50 }],
        run: () => { void handlePrintRef.current(); },
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "plaintext",
        nativeMenu: true,
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 10 }],
        run: () => {
          const current = view();
          if (current) undo(current);
        },
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "plaintext",
        nativeMenu: true,
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 20 }],
        run: () => {
          const current = view();
          if (current) redo(current);
        },
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        scope: "plaintext",
        when: (ctx) => Boolean((ctx.target as PlainTextMenuTarget | null)?.canCut),
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 30 }],
        run: (ctx) => (ctx.target as PlainTextMenuTarget | null)?.onCut(),
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        scope: "plaintext",
        when: (ctx) => Boolean((ctx.target as PlainTextMenuTarget | null)?.canCopy),
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 40 }],
        run: (ctx) => (ctx.target as PlainTextMenuTarget | null)?.onCopy(),
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        scope: "plaintext",
        when: (ctx) => Boolean((ctx.target as PlainTextMenuTarget | null)?.canPaste),
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 50 }],
        run: (ctx) => (ctx.target as PlainTextMenuTarget | null)?.onPaste(),
      },
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "plaintext",
        nativeMenu: true,
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "edit", order: 60 }],
        run: () => {
          const current = view();
          if (!current) return;
          current.dispatch({ selection: { anchor: 0, head: current.state.doc.length } });
          current.focus();
        },
      },
      {
        id: "editor.find",
        label: "查找",
        category: "edit",
        shortcut: "Mod+F",
        scope: "plaintext",
        allowInInput: true,
        when: whenActive,
        contextMenus: [{ surface: "editor.plaintext", group: "find", order: 10 }],
        run: () => {
          const current = view();
          if (current) openSearchPanel(current);
        },
      },
      ...plainExportTargets(path).map((format) => ({
        id: `doc.export_${format}`,
        label: format.toUpperCase(),
        category: "file" as const,
        scope: "plaintext" as const,
        when: (ctx: { target?: unknown }) => Boolean(
          (ctx.target as PlainTextMenuTarget | null)?.exportFormats.includes(format),
        ),
        contextMenus: [{
          surface: "editor.plaintext" as const,
          group: "file",
          order: 20,
          submenu: "导出",
        }],
        run: (ctx: { target?: unknown }) => (ctx.target as PlainTextMenuTarget | null)?.onExport(format),
      })),
    ]);
  }, [activePath, path, oversized]);

  // P0-2：SaveAll 仍在 capture 阶段拦截 ⌘S；活动纯文本实例先执行单文档保存。
  useEffect(() => {
    if (activePath !== path || oversized) return;
    const onCaptureSave = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void executeCommand("doc.save");
    };
    window.addEventListener("keydown", onCaptureSave, true);
    return () => window.removeEventListener("keydown", onCaptureSave, true);
  }, [activePath, path, oversized]);

  useEffect(() => {
    setCtxMenu(null);
  }, [activePath, path]);

  const onPlainContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (activePath !== path || oversized) return;
    const current = viewRef.current;
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    const range = current.state.selection.main;
    const selectionText = range.empty ? "" : current.state.sliceDoc(range.from, range.to);
    setCtxMenu({
      x: event.clientX,
      y: event.clientY,
      target: {
        canCopy: Boolean(selectionText),
        canCut: Boolean(selectionText),
        canPaste: typeof navigator.clipboard?.readText === "function",
        exportFormats: plainExportTargets(path),
        onCopy: () => {
          if (selectionText) void navigator.clipboard?.writeText(selectionText).catch(() => {});
        },
        onCut: () => {
          if (!selectionText) return;
          void navigator.clipboard?.writeText(selectionText).catch(() => {});
          current.dispatch({ changes: { from: range.from, to: range.to, insert: "" } });
          current.focus();
        },
        onPaste: () => {
          void navigator.clipboard?.readText().then((text) => {
            if (!text) return;
            const activeView = viewRef.current;
            if (!activeView) return;
            activeView.dispatch(activeView.state.replaceSelection(text));
            activeView.focus();
          }).catch(() => {});
        },
        onSelectAll: () => {
          current.dispatch({ selection: { anchor: 0, head: current.state.doc.length } });
          current.focus();
        },
        onFind: () => openSearchPanel(current),
        onSave: () => { void saveRef.current(); },
        onPrint: () => { void handlePrintRef.current(); },
        onExport: (format) => { void handleExportRef.current(format); },
      },
    });
  };

  return (
    <div className="pte-host" data-ui-target="plain-text-editor">
      <div className="pte-toolbar">
        <span className="pte-path" title={path}>{path}</span>
        <div className="pte-actions">
          <button type="button" className="pte-action" disabled={oversized} onClick={() => void saveRef.current()}>保存</button>
          {exportTargets.length > 0 && (
            <select
              className="pte-action"
              aria-label="导出格式"
              disabled={oversized}
              defaultValue=""
              onChange={(event) => {
                const value = event.target.value as PlainExportFormat;
                event.target.value = "";
                if (value) void handleExport(value);
              }}
            >
              <option value="" disabled>导出…</option>
              {exportTargets.map((target) => (
                <option key={target} value={target}>{target.toUpperCase()}</option>
              ))}
            </select>
          )}
          <button type="button" className="pte-action" disabled={oversized} onClick={() => void handlePrint()}>打印</button>
        </div>
        {notice && <span className="pte-notice" role="status">{notice}</span>}
      </div>
      {oversized ? (
        <div
          className="pte-oversized"
          role="alert"
          data-testid="plain-text-oversized"
          style={{ padding: "var(--sp-6)", overflow: "auto", minHeight: 0, flex: 1 }}
        >
          <p>
            文件超过 {PLAIN_TEXT_MAX_CHARS / (1024 * 1024)} MiB，纯文本编辑器已拒绝加载以避免 WKWebView 卡死。
            请使用「本地打开」或外部编辑器处理；下方仅展示前 200,000 字符的只读预览。
          </p>
          <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "var(--font-mono)", fontSize: 12 }}>
            {oversizedPreview}
          </pre>
        </div>
      ) : (
        <div className="pte-editor" ref={hostRef} aria-label="纯文本编辑区" onContextMenu={onPlainContextMenu} />
      )}
      <div className="pte-status">
        <span>行 {status.line}，列 {status.col}</span>
        <span>字数 {status.words}</span>
        <span>字符 {status.chars}</span>
        <span title="UTF-8 纯文本：逐字保存，保留原换行符与制表符；非 UTF-8 文件不会被自动转码。.json/.yaml 等代码/配置文件同样在此宿主编辑。">{oversized ? "只读保护" : "纯文本"}</span>
      </div>
      <pre ref={printRef} className={PRINT_SURFACE_CLASS} aria-hidden="true" />
      {ctxMenu && (
        <SurfaceContextMenu
          surface="editor.plaintext"
          context={{ target: ctxMenu.target }}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          ariaLabel="纯文本操作"
        />
      )}
      {conflict && (
        <div className="ed-inline-confirm" role="alertdialog" aria-label="保存冲突确认">
          <span>{conflict.message}</span>
          <div className="ed-inline-confirm-actions">
            <button type="button" className="ed-inline-confirm-danger" onClick={() => conflict.resolve(true)}>
              覆盖保存
            </button>
            <button type="button" onClick={() => conflict.resolve(false)}>
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
