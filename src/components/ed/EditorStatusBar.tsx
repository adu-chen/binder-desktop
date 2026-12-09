import { useEffect, useReducer, useState } from "react";
import type { Editor } from "@tiptap/react";
import type { EditFormat, TabState } from "../../store/edStore";
import { formatZoom } from "./zoom";

const STATE_TEXT: Record<TabState, string> = {
  normal: "就绪",
  dirty: "未保存",
  saving: "保存中…",
  saved: "已保存",
  pending_diff: "待裁决修改",
};

const FORMAT_TEXT: Record<EditFormat, string> = {
  html: "DOCX",
  html_file: "HTML",
  markdown: "MD",
  text: "TXT",
};

/**
 * 去 TipTap 耦合的状态栏指标抽象（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）。
 * 供未来 BPptx（页码/对象数）、BXlsx（工作表/选区单元格）及纯文本宿主直接复用 EditorStatusBar。
 */
export interface StatusMetrics {
  primaryLabel: string;
  primaryTitle?: string;
  charCount: number;
  /** 可选：计数标签文案（默认「字数」，BXlsx 传入「单元格」）。 */
  countLabel?: string;
  /** 可选：宿主已有独立缩放控件（如 SheetTabBar）时隐藏状态栏重复缩放条。 */
  hideZoom?: boolean;
  selectedCount?: number;
  lineCount?: number;
  cursorLabel?: string;
  formatLabel?: string;
  readonlyHint?: string;
}

/**
 * 编辑器状态栏（ED-TOOLBAR-RIBBON-01）。
 * 只投影现有真实数据：保存态、分页、字数/光标、格式、解析/样式提示、缩放。
 */
/**
 * @GOV
 * codes:    BR-ED-STATE-001-RB-ED-ED-EDIT-385
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=EditorStatusBarProps | out=EditorStatusBarSurface | does_not=own_db_truth
 */
export function EditorStatusBar({
  editor,
  metrics,
  tabState,
  converting,
  styleNotices = [],
  zoom = 1,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onZoomChange,
  editFormat = "html",
  sourceView = false,
  sourceText,
  onSave,
}: {
  editor: Editor | null;
  /** 可选：非 TipTap 宿主（如 BPptx / BXlsx / PlainText）直接注入的指标；存在时不要求 editor 非空。 */
  metrics?: StatusMetrics | null;
  tabState: TabState;
  converting: boolean;
  /** DOCX 转换报告的风险告知；无告知时不增加状态栏噪声。 */
  styleNotices?: string[];
  zoom?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomReset?: () => void;
  onZoomChange?: (value: number) => void;
  editFormat?: EditFormat;
  sourceView?: boolean;
  /** 源码模式下由宿主传入源码原文，避免读取隐藏 TipTap 状态导致字数/行数失真。 */
  sourceText?: string;
  onSave?: () => void;
}) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const [pageInfo, setPageInfo] = useState({ current: 1, total: 0 });

  useEffect(() => {
    if (!editor) return;
    const cb = () => tick();
    editor.on("transaction", cb);
    return () => {
      editor.off("transaction", cb);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const root = (editor as unknown as { view?: { dom?: HTMLElement } }).view?.dom;
    if (!root) return;
    let frame = 0;
    const syncPageInfo = () => {
      if (!root.classList.contains("rm-paginated")) {
        setPageInfo({ current: 1, total: 0 });
        return;
      }
      const gaps = Array.from(root.querySelectorAll<HTMLElement>(".rm-page-gap"));
      let current = 1;
      try {
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        for (let index = 0; index < gaps.length; index++) {
          if (caret.top >= gaps[index].getBoundingClientRect().top) current = index + 2;
        }
      } catch {
        // 页码可降级为第一页，不能影响编辑器本身。
      }
      setPageInfo({ current: Math.min(current, gaps.length + 1), total: gaps.length + 1 });
    };
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncPageInfo);
    };
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(scheduleSync);
    editor.on("transaction", scheduleSync);
    observer?.observe(root, { childList: true, subtree: true });
    scheduleSync();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", scheduleSync);
      observer?.disconnect();
    };
  }, [editor]);

  if (!editor && !metrics) {
    return (
      <div className="ed-statusbar ed-rb-statusbar" role="status">
        <button
          type="button"
          className="ed-rb-status-save empty"
          title="未打开文档"
          aria-label="文档状态"
          disabled
        >
          <span className="ed-rb-status-dot" aria-hidden="true" />
          未打开文档
        </button>
        <span className="ed-rb-status-spacer" aria-hidden="true" />
      </div>
    );
  }

  const chars = editor
    ? (editor.storage as { characterCount?: { characters: () => number; words: () => number } }).characterCount
    : undefined;
  const useSourceMetrics = !metrics && sourceView && typeof sourceText === "string";
  const charCount = metrics
    ? metrics.charCount
    : useSourceMetrics
      ? sourceText.length
      : (chars?.characters() ?? editor!.state.doc.textContent.length);
  const { from, to, head } = editor ? editor.state.selection : { from: 0, to: 0, head: 0 };
  const selectedCount = metrics
    ? (metrics.selectedCount ?? 0)
    : useSourceMetrics || from === to
      ? 0
      : editor!.state.doc.textBetween(from, to, "\n").replace(/\s/g, "").length;
  const fullText = metrics
    ? ""
    : useSourceMetrics
      ? sourceText
      : editor!.state.doc.textBetween(0, editor!.state.doc.content.size, "\n");
  const lineCount = metrics
    ? (metrics.lineCount ?? 1)
    : fullText === "" ? 1 : fullText.split("\n").length;
  const beforeCursor = metrics || useSourceMetrics ? "" : editor!.state.doc.textBetween(0, head, "\n");
  const cursorLine = metrics || useSourceMetrics ? 1 : (beforeCursor.match(/\n/g)?.length ?? 0) + 1;
  const cursorCol = metrics || useSourceMetrics ? 1 : beforeCursor.length - (beforeCursor.lastIndexOf("\n") + 1) + 1;
  const showPage = editFormat === "html";
  const pageLabel = pageInfo.total > 0
    ? `第 ${pageInfo.current}/${pageInfo.total} 页`
    : "第 1/1 页";
  const primaryTitle = metrics?.primaryTitle ?? (showPage ? "分页" : "行数");
  const primaryLabel = metrics?.primaryLabel ?? (showPage ? pageLabel : `行 ${lineCount}`);
  const countLabel = metrics?.countLabel ?? "字数";
  const hideZoom = Boolean(metrics?.hideZoom);
  const cursorLabel = metrics?.cursorLabel ?? `${cursorLine}:${cursorCol}`;
  const formatLabel = metrics?.formatLabel ?? (sourceView ? `${FORMAT_TEXT[editFormat]} · 源码` : FORMAT_TEXT[editFormat]);
  const statusSummary = converting ? "解析中" : STATE_TEXT[tabState];

  return (
    <div className="ed-statusbar ed-rb-statusbar" role="status">
      <button
        type="button"
        className={"ed-rb-status-save " + tabState}
        title="保存状态（点击保存当前文档）"
        aria-label="保存状态"
        onClick={onSave}
        disabled={!onSave || tabState === "saving"}
      >
        <span className="ed-rb-status-dot" aria-hidden="true" />
        {STATE_TEXT[tabState]}
      </button>
      <span className="ed-rb-status-sep" aria-hidden="true" />
      <span className="ed-rb-status-item ed-rb-status-page" title={primaryTitle}>
        {primaryLabel}
      </span>
      <span className="ed-rb-status-item ed-rb-status-words" title={countLabel}>
        {countLabel} {selectedCount > 0 ? `${selectedCount}/${charCount}` : charCount}
      </span>
      <span className="ed-rb-status-item ed-rb-status-cursor" title="光标位置">{cursorLabel}</span>
      <span className="ed-rb-status-item ed-rb-status-format" title="文档格式">{formatLabel}</span>
      {metrics?.readonlyHint && (
        <span
          className="ed-rb-status-item ed-rb-status-readonly"
          title="只读保护区"
          style={{ color: "var(--gold, #B58A2E)", fontWeight: 600 }}
        >
          {metrics.readonlyHint}
        </span>
      )}
      <span className="ed-rb-status-spacer" aria-hidden="true" />
      {converting && <span className="ed-rb-status-item ed-rb-status-wait" title="正在解析文档">正在解析文档…</span>}
      {styleNotices.length > 0 && (
        <span
          className="ed-rb-status-item ed-rb-status-notice"
          title={styleNotices.join("\n")}
          aria-label={`样式提示：${styleNotices.join("；")}`}
        >
          样式提示：{styleNotices.length}
        </span>
      )}
      <span className="ed-rb-status-item ed-rb-status-message">{statusSummary}</span>
      {!hideZoom && (
        <div className="ed-rb-status-zoom" aria-label="缩放">
          <button type="button" title="缩小" aria-label="缩小" onClick={onZoomOut} disabled={!onZoomOut}>−</button>
          <input
            type="range"
            aria-label="缩放比例"
            min={50}
            max={200}
            step={5}
            value={Math.round(zoom * 100)}
            disabled={!onZoomChange}
            onChange={(event) => onZoomChange?.(Number(event.target.value) / 100)}
          />
          <button
            type="button"
            className="ed-rb-status-zoom-value"
            title="重置缩放（100%）"
            aria-label={`当前缩放 ${formatZoom(zoom)}，点击重置为 100%`}
            onClick={onZoomReset}
            disabled={!onZoomReset}
          >
            {formatZoom(zoom)}
          </button>
          <button type="button" title="放大" aria-label="放大" onClick={onZoomIn} disabled={!onZoomIn}>+</button>
        </div>
      )}
      <details className="ed-rb-status-more">
        <summary title="更多状态" aria-label="更多状态">···</summary>
        <div className="ed-rb-status-pop">
          <span>行数 <b>{lineCount}</b></span>
          <span>字符（含空格）<b>{charCount}</b></span>
          <span>格式 <b>{formatLabel}</b></span>
          {styleNotices.length > 0 && <span>样式提示 <b>{styleNotices.length}</b></span>}
        </div>
      </details>
    </div>
  );
}
