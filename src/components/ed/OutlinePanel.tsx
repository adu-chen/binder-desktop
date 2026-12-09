import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { useOutline, type OutlineItem } from "../../store/outlineStore";
import { usePptxNav } from "../../store/pptxNavStore";
import { useDocxPreviewNav } from "../../store/docxPreviewNavStore";
import { useSheetNav } from "../../store/sheetNavStore";
import { edStore, useEdStore } from "../../store/edStore";
import { useTabsStore } from "../../store/tabsStore";
import { getActiveEditor } from "../../services/edLocate";
import { resolveEditorHostKind } from "./editorHostRegistry";
import { paginationKey } from "./extensions/Pagination";
import { SlideThumbnailRail } from "./pptx/SlideThumbnailRail";
import { PageThumbnailCard } from "./PageThumbnailCard";
import { FlowMinimap } from "./FlowMinimap";

/**
 * 统一计算当前活动文档在侧栏中应展示的页签能力（供 Workbench 动态显隐页签与 OutlinePanel 共用）：
 * - DOCX / PPTX（编辑与预览）：缩览 + 大纲
 * - XLSX / CSV / TSV（编辑与预览）：仅缩览（Sheet 缩略图），隐藏大纲
 * - Markdown / HTML（流式文档）：缩览（连续微缩长卷 Minimap）+ 大纲
 * - 纯文本 / 图片 / 音视频 / PDF / 无文档：隐藏缩览与大纲，只保留「项目」
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-266
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ActivePath | out=SidebarCapabilities | does_not=own_decision
 */
export function resolveSidebarCapabilities(activePath: string | null): {
  showPages: boolean;
  showOutline: boolean;
} {
  if (!activePath) return { showPages: false, showOutline: false };
  const lower = activePath.toLowerCase();
  if (lower.endsWith(".docx") || lower.endsWith(".pptx")) {
    return { showPages: true, showOutline: true };
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    return { showPages: true, showOutline: false };
  }
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".html") || lower.endsWith(".htm")) {
    return { showPages: true, showOutline: true };
  }
  return { showPages: false, showOutline: false };
}

export interface PageThumbnailItem {
  pageNumber: number;
  displayNumber: string;
  pos: number;
  endPos: number;
  width: number;
  height: number;
  isLandscape: boolean;
  heading: string;
  snippet: string;
  hasTable: boolean;
  hasImage: boolean;
  hasChart: boolean;
}

const DEFAULT_PAGE_W = 794;
const DEFAULT_PAGE_H = 1123;
const PAGE_REFRESH_DEBOUNCE_MS = 180;

/**
 * 侧栏导航面板（页面 / 大纲）：
 * - 「页面」与「工作区」「大纲」同级并列，展示分页文档的真实页幅/真实页码/当前页高亮，
 *   或 PPTX 的幻灯片缩略图；
 * - 「大纲」展示活动文档标题树（支持嵌套标题精确跳转与当前章节高亮），或 PPTX 大纲。
 */

/** 按 blockId 跳转到块（含嵌套在 blockquote/列表内的标题）；块不存在时静默不动。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-EFFECT-ED-ED-EDIT-457
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=BlockIdAndTargetEditor | out=JumpedBoolean | effect=memory | does_not=own_db_truth
 */
export function jumpToBlock(blockId: string, targetEditor?: Editor | null): boolean {
  const ed = targetEditor ?? getActiveEditor();
  if (!ed) return false;
  let foundPos = -1;
  ed.state.doc.descendants((node, pos) => {
    if (foundPos !== -1) return false;
    if (node.attrs?.blockId === blockId) {
      foundPos = pos;
      return false;
    }
    return true;
  });
  if (foundPos === -1) return false;
  const maxPos = Math.max(1, ed.state.doc.content.size);
  const caretPos = Math.min(foundPos + 1, maxPos);
  ed.chain().focus().setTextSelection(caretPos).scrollIntoView().run();
  return true;
}

/** 从活动编辑器的分页计划中提取每页真实页幅、真实页码、起始/结束位置与结构化摘要。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-425
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ActiveEditorOrNull | out=PageThumbnailList | does_not=own_decision
 */
export function extractPageThumbnails(editor: Editor | null): PageThumbnailItem[] {
  if (!editor?.state?.doc) return [];
  const doc = editor.state.doc;
  const docSize = doc.content.size;
  const maxPos = Math.max(1, docSize);
  const ps = paginationKey.getState(editor.state);
  const breaks = ps?.enabled ? (ps.plan?.breaks ?? []) : [];
  const frames = ps?.enabled ? (ps.plan?.pages ?? []) : [];

  const starts: number[] = [1];
  for (const br of breaks) {
    const pos = Math.max(1, Math.min(maxPos, br.pos));
    starts.push(pos);
  }

  return starts.map((startPos, index) => {
    const pageNumber = index + 1;
    const rawEnd = starts[index + 1] ?? docSize;
    const from = Math.min(startPos, docSize);
    const to = Math.min(Math.max(from, rawEnd), docSize);

    let heading = "";
    let hasTable = false;
    let hasImage = false;
    let hasChart = false;
    if (to > from) {
      doc.nodesBetween(from, to, (node) => {
        const name = node.type.name;
        if (!heading && name === "heading") {
          const t = node.textContent.trim();
          if (t) heading = t.slice(0, 32);
        } else if (name === "table") {
          hasTable = true;
        } else if (name === "image") {
          hasImage = true;
        } else if (name === "columnChart") {
          hasChart = true;
        }
      });
    }

    const raw = doc.textBetween(from, to, " ").replace(/\s+/g, " ").trim();
    let bodyText = raw;
    if (heading && bodyText.startsWith(heading)) {
      bodyText = bodyText.slice(heading.length).trim();
    }
    const snippetSource = bodyText || raw;

    const frame = frames[index];
    const width = frame && frame.width > 0 ? Math.round(frame.width) : DEFAULT_PAGE_W;
    const height = frame && frame.height > 0 ? Math.round(frame.height) : DEFAULT_PAGE_H;
    const displayNumber = frame?.displayNumber?.trim() || String(pageNumber);

    return {
      pageNumber,
      displayNumber,
      pos: startPos,
      endPos: to,
      width,
      height,
      isLandscape: width > height,
      heading,
      snippet: snippetSource ? snippetSource.slice(0, 56) : (hasImage || hasTable || hasChart ? "" : "（空白页）"),
      hasTable,
      hasImage,
      hasChart,
    };
  });
}

/** 浅等比较页面缩略图列表，避免无变更触发重渲染。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-267
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageThumbnailList | out=ThumbnailsEqualBoolean | does_not=own_decision
 */
export function samePageThumbnails(a: PageThumbnailItem[], b: PageThumbnailItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.pageNumber !== y.pageNumber
      || x.displayNumber !== y.displayNumber
      || x.pos !== y.pos
      || x.endPos !== y.endPos
      || x.width !== y.width
      || x.height !== y.height
      || x.heading !== y.heading
      || x.snippet !== y.snippet
      || x.hasTable !== y.hasTable
      || x.hasImage !== y.hasImage
      || x.hasChart !== y.hasChart
    ) {
      return false;
    }
  }
  return true;
}

/** 根据文档选区位置定位当前物理页码（1-based）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-268
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageThumbnailsAndSelectionPos | out=ActivePageNumber | does_not=own_decision
 */
export function findActivePageNumber(pages: PageThumbnailItem[], selectionPos: number): number {
  if (!pages.length) return 1;
  let active = pages[0].pageNumber;
  for (const page of pages) {
    if (selectionPos >= page.pos) {
      active = page.pageNumber;
    } else {
      break;
    }
  }
  return active;
}

/** 根据编辑器当前光标位置定位所属标题 blockId。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-QUERY-ED-ED-EDIT-426
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=EditorAndOutlineItems | out=ActiveHeadingIdOrNull | does_not=own_decision
 */
export function findActiveHeadingId(editor: Editor | null, items: OutlineItem[]): string | null {
  if (!editor?.state?.doc || !items.length) return null;
  const selPos = editor.state.selection.from;
  const validIds = new Set(items.map((it) => it.blockId));
  let activeId: string | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (pos > selPos) return false;
    if (node.type.name === "heading") {
      const id = (node.attrs?.blockId as string | null) ?? "";
      if (id && validIds.has(id)) activeId = id;
    }
    return true;
  });
  return activeId ?? items[0]?.blockId ?? null;
}

function jumpToPagePos(pos: number, pageNumber: number): void {
  const ed = getActiveEditor();
  if (!ed) return;
  const clamped = Math.max(1, Math.min(pos, Math.max(1, ed.state.doc.content.size)));
  const root = ed.view?.dom;
  if (root) {
    const target = pageNumber <= 1
      ? root
      : root.querySelectorAll<HTMLElement>(".rm-page-gap")[pageNumber - 2];
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  try {
    ed.chain().focus().setTextSelection(clamped).run();
  } catch {
    // 跨页边界若落在原子块起点，已由 scrollIntoView 完成页面定位
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-004-RB-ED-ED-EDIT-358
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=OutlinePanelProps | out=OutlinePanelSurface | does_not=own_decision
 */
export function OutlinePanel({
  headerTabs,
  view = "outline",
}: {
  headerTabs?: ReactNode;
  view?: "outline" | "pages";
} = {}) {
  const items = useOutline();
  const pptxNav = usePptxNav();
  const docxPreviewNav = useDocxPreviewNav();
  const sheetNav = useSheetNav();
  const { openPath, editFormat } = useEdStore();
  const { tabs, activeTabId } = useTabsStore();
  const [pages, setPages] = useState<PageThumbnailItem[]>([]);
  const [snapshotVersion, setSnapshotVersion] = useState<number>(0);
  const [thumbZoom, setThumbZoom] = useState(1);
  const [pptxOutlineCompact, setPptxOutlineCompact] = useState(false);
  const [maxOutlineLevel, setMaxOutlineLevel] = useState<number>(6);
  const [activePageNumber, setActivePageNumber] = useState<number>(1);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const activeCardRef = useRef<HTMLButtonElement | null>(null);
  const activeHeadingRef = useRef<HTMLButtonElement | null>(null);
  const pagesRef = useRef<PageThumbnailItem[]>([]);
  pagesRef.current = pages;

  // 各格式独立隔离：以当前激活标签宿主为唯一真值，杜绝后台保活的旧编辑器状态串显到新文档。
  const hasTabContext = tabs.length > 0;
  const activeTab = hasTabContext ? (tabs.find((t) => t.id === activeTabId) ?? null) : null;
  // 宿主判定以目标标签自身会话格式为准（不同标签可各自处于不同 editFormat）。
  const activeTabEditFormat = activeTab
    ? edStore.getSnapshot().sessions[activeTab.path]?.editFormat
    : undefined;
  const activeHostKind = activeTab
    ? resolveEditorHostKind(activeTab.kind, activeTabEditFormat, activeTab.path)
    : null;
  const activePath = hasTabContext ? (activeTab?.path ?? null) : openPath;

  const isPptxActive = Boolean(pptxNav) && (!hasTabContext || activeHostKind === "pptx" || pptxNav!.path === activePath);
  const isSheetActive = !isPptxActive && Boolean(sheetNav) && (!hasTabContext || sheetNav!.path === activePath);
  const lowerActivePath = activePath?.toLowerCase() ?? "";
  const isDocxPath = lowerActivePath.endsWith(".docx");
  const isFlowDocPath =
    lowerActivePath.endsWith(".md") ||
    lowerActivePath.endsWith(".markdown") ||
    lowerActivePath.endsWith(".html") ||
    lowerActivePath.endsWith(".htm");
  // 仅可编辑 DOCX 或只读 DOCX 预览且路径与当前前台标签一致时，才消费对应的缩览与大纲，不与其他格式串显。
  const isDocxEditorActive =
    !isPptxActive &&
    !isSheetActive &&
    (!hasTabContext || (activeHostKind === "rich_doc" && activeTab?.path === openPath)) &&
    isDocxPath &&
    editFormat === "html";
  const isDocxPreviewActive =
    !isPptxActive &&
    !isSheetActive &&
    !isDocxEditorActive &&
    Boolean(docxPreviewNav) &&
    (!hasTabContext || docxPreviewNav!.path === activePath);
  const isFlowDocActive =
    !isPptxActive &&
    !isSheetActive &&
    !isDocxEditorActive &&
    !isDocxPreviewActive &&
    isFlowDocPath &&
    (!hasTabContext || activeTab?.path === openPath);
  const supportsDocxPages = isDocxEditorActive || isDocxPreviewActive;
  const supportsDocxOutline = isDocxEditorActive || isDocxPreviewActive || isFlowDocActive;

  // DOCX 编辑态缩览视图：仅在 pagination$ 结算（立即）或 docChanged（180ms 防抖）时重算页面列表；
  // 切离当前 DOCX 或非缩览视图时立即清空旧页面缓存，防止残留上一份文档的缩览图。
  useEffect(() => {
    if (!isDocxEditorActive || view !== "pages") {
      setPages([]);
      setActivePageNumber(1);
      return;
    }
    const ed = getActiveEditor();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollRaf: number | null = null;

    const refreshPages = () => {
      const currentEd = getActiveEditor();
      const next = extractPageThumbnails(currentEd);
      setPages((prev) => (samePageThumbnails(prev, next) ? prev : next));
      setSnapshotVersion((v) => v + 1);
      if (currentEd) {
        const nextActive = findActivePageNumber(next, currentEd.state.selection.from);
        setActivePageNumber((prev) => (prev === nextActive ? prev : nextActive));
      }
    };

    const scheduleRefresh = () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        refreshPages();
      }, PAGE_REFRESH_DEBOUNCE_MS);
    };

    refreshPages();
    if (!ed) return;

    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.getMeta(paginationKey)) {
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer);
          debounceTimer = null;
        }
        refreshPages();
      } else if (transaction.docChanged) {
        scheduleRefresh();
      }
    };

    const onSelectionUpdate = () => {
      const nextActive = findActivePageNumber(pagesRef.current, ed.state.selection.from);
      setActivePageNumber((prev) => (prev === nextActive ? prev : nextActive));
    };

    ed.on("transaction", onTransaction);
    ed.on("selectionUpdate", onSelectionUpdate);

    // 滚动主画布时，按可视区顶部对应的 .rm-page-gap 实时同步当前页高亮
    const paper = ed.view?.dom?.closest(".editor-paper") as HTMLElement | null;
    const onScroll = () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        const root = ed.view?.dom;
        if (!paper || !root) return;
        const paperTop = paper.getBoundingClientRect().top + 48;
        const gaps = root.querySelectorAll<HTMLElement>(".rm-page-gap");
        let visiblePage = 1;
        for (let i = 0; i < gaps.length; i += 1) {
          if (gaps[i].getBoundingClientRect().top <= paperTop) {
            visiblePage = i + 2;
          } else {
            break;
          }
        }
        setActivePageNumber((prev) => (prev === visiblePage ? prev : visiblePage));
      });
    };
    paper?.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
      ed.off("transaction", onTransaction);
      ed.off("selectionUpdate", onSelectionUpdate);
      paper?.removeEventListener("scroll", onScroll);
    };
  }, [supportsDocxPages, view, openPath, activePath]);

  // DOCX 大纲视图：光标移动时轻量高亮所属章节标题
  useEffect(() => {
    if (!supportsDocxOutline || view !== "outline" || !items.length) {
      setActiveHeadingId(null);
      return;
    }
    const ed = getActiveEditor();
    const syncHeading = () => {
      const nextId = findActiveHeadingId(getActiveEditor(), items);
      setActiveHeadingId((prev) => (prev === nextId ? prev : nextId));
    };
    syncHeading();
    if (!ed) return;
    ed.on("selectionUpdate", syncHeading);
    return () => {
      ed.off("selectionUpdate", syncHeading);
    };
  }, [supportsDocxOutline, view, items, openPath, activePath]);

  const displayPages = isDocxPreviewActive && docxPreviewNav ? docxPreviewNav.pages : pages;
  const displayItems = isDocxPreviewActive && docxPreviewNav ? docxPreviewNav.outline : items;
  const displayActivePageNumber = isDocxPreviewActive && docxPreviewNav ? docxPreviewNav.activePageNumber : activePageNumber;
  const displayActiveHeadingId = isDocxPreviewActive && docxPreviewNav ? docxPreviewNav.activeHeadingId : activeHeadingId;
  const displaySnapshotVersion = isDocxPreviewActive && docxPreviewNav ? docxPreviewNav.snapshotVersion : snapshotVersion;

  // 当前页卡片 / 当前标题切换时自动滚入侧栏可视区
  useEffect(() => {
    if (view === "pages") {
      activeCardRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [view, displayActivePageNumber]);

  useEffect(() => {
    if (view === "outline") {
      activeHeadingRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [view, displayActiveHeadingId]);

  const emptyOutlineText = !activePath
    ? "打开文档后显示大纲"
    : !supportsDocxOutline
      ? "当前文档不支持大纲"
      : displayItems.length === 0
        ? "当前文档没有标题"
        : null;

  const emptyPagesText = !activePath
    ? "打开文档后显示缩览"
    : !supportsDocxPages
      ? "当前文档不支持缩览"
      : displayPages.length === 0
        ? "正在分页…"
        : null;

  const pptxMode = headerTabs
    ? (view === "pages" ? "thumbnails" : "outline")
    : pptxNav?.mode ?? "thumbnails";

  return (
    <>
      {/* 与文件树共用侧栏头部结构：工作区/页面/大纲页签由 Workbench 注入，独立使用时回落为静态标题。 */}
      <div className="ftn-top outline-top">
        <div className="filetree-hd">
          {headerTabs ?? <span className="label">{view === "pages" ? "缩览" : "大纲"}</span>}
          <span className="filetree-hd-actions">
            {isPptxActive && pptxNav && (
              <button
                type="button"
                className="ed-rb-icon-btn"
                data-testid="pptx-sidebar-ai-outline"
                aria-label="AI 生成大纲"
                title="AI 生成大纲"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("binder:pptx-open-ai-outline", {
                      detail: { path: pptxNav.path },
                    }),
                  )
                }
                style={{ width: "20px", height: "20px", fontSize: "12px" }}
              >
                ✦
              </button>
            )}
            {isPptxActive && pptxNav && !headerTabs ? (
              <span className="outline-subtabs" role="tablist" aria-label="演示文稿导航视图">
                <button
                  type="button"
                  role="tab"
                  data-testid="pptx-rail-tab-thumbnails"
                  aria-selected={pptxNav.mode === "thumbnails"}
                  className={`outline-subtab${pptxNav.mode === "thumbnails" ? " active" : ""}`}
                  onClick={() => pptxNav.onModeChange("thumbnails")}
                >
                  缩略图
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="pptx-rail-tab-outline"
                  aria-selected={pptxNav.mode === "outline"}
                  className={`outline-subtab${pptxNav.mode === "outline" ? " active" : ""}`}
                  onClick={() => pptxNav.onModeChange("outline")}
                >
                  大纲
                </button>
              </span>
            ) : isPptxActive && pptxNav && pptxMode === "thumbnails" ? (
              <>
                <button
                  type="button"
                  className="ed-rb-icon-btn"
                  data-testid="pptx-thumb-zoom-out"
                  aria-label="缩小缩略图"
                  title="缩小缩略图"
                  disabled={thumbZoom <= 0.7}
                  onClick={() => setThumbZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
                  style={{ width: "20px", height: "20px", fontSize: "12px" }}
                >
                  −
                </button>
                <button
                  type="button"
                  className="ed-rb-icon-btn"
                  data-testid="pptx-thumb-zoom-in"
                  aria-label="放大缩略图"
                  title="放大缩略图"
                  disabled={thumbZoom >= 1.45}
                  onClick={() => setThumbZoom((z) => Math.min(1.45, Number((z + 0.15).toFixed(2))))}
                  style={{ width: "20px", height: "20px", fontSize: "12px" }}
                >
                  +
                </button>
                {pptxNav.onAddSlide && (
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    data-testid="pptx-sidebar-add-slide"
                    aria-label="新建幻灯片"
                    title="在当前页后新建幻灯片"
                    onClick={pptxNav.onAddSlide}
                    style={{ width: "20px", height: "20px", fontSize: "13px", fontWeight: 600 }}
                  >
                    ⊕
                  </button>
                )}
              </>
            ) : isPptxActive && pptxNav && pptxMode === "outline" ? (
              <>
                <button
                  type="button"
                  className={`outline-subtab${pptxOutlineCompact ? " active" : ""}`}
                  data-testid="pptx-outline-compact-toggle"
                  title={pptxOutlineCompact ? "展开每页正文摘要" : "折叠正文，仅看标题层级"}
                  onClick={() => setPptxOutlineCompact((v) => !v)}
                  style={{ fontSize: "10px", padding: "1px 5px" }}
                >
                  {pptxOutlineCompact ? "仅标题" : "含正文"}
                </button>
                {pptxNav.onAddSlide && (
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    aria-label="新建幻灯片"
                    title="在当前页后新建幻灯片"
                    onClick={pptxNav.onAddSlide}
                    style={{ width: "20px", height: "20px", fontSize: "13px", fontWeight: 600 }}
                  >
                    ⊕
                  </button>
                )}
              </>
            ) : isSheetActive && sheetNav && view === "pages" ? (
              <span className="outline-page-count" aria-label={`共 ${sheetNav.sheets.length} 个工作表`}>
                {sheetNav.sheets.length} 表
              </span>
            ) : view === "pages" && supportsDocxPages && displayPages.length > 0 ? (
              <>
                <button
                  type="button"
                  className="ed-rb-icon-btn"
                  aria-label="缩小页面缩略图"
                  title="缩小页面缩略图"
                  disabled={thumbZoom <= 0.75}
                  onClick={() => setThumbZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                  style={{ width: "20px", height: "20px", fontSize: "12px" }}
                >
                  −
                </button>
                <button
                  type="button"
                  className="ed-rb-icon-btn"
                  aria-label="放大页面缩略图"
                  title="放大页面缩略图"
                  disabled={thumbZoom >= 1.3}
                  onClick={() => setThumbZoom((z) => Math.min(1.3, Number((z + 0.15).toFixed(2))))}
                  style={{ width: "20px", height: "20px", fontSize: "12px" }}
                >
                  +
                </button>
                <span className="outline-page-count" aria-label={`共 ${displayPages.length} 页`}>
                  {displayActivePageNumber}/{displayPages.length}
                </span>
              </>
            ) : view === "outline" && supportsDocxOutline && displayItems.length > 0 ? (
              <span className="outline-subtabs" role="group" aria-label="大纲标题层级过滤">
                {(
                  [
                    { lv: 1, label: "H1" },
                    { lv: 2, label: "H2" },
                    { lv: 3, label: "H3" },
                    { lv: 6, label: "全" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.lv}
                    type="button"
                    data-testid={`outline-level-${opt.lv}`}
                    aria-pressed={maxOutlineLevel === opt.lv}
                    className={`outline-subtab${maxOutlineLevel === opt.lv ? " active" : ""}`}
                    title={opt.lv === 6 ? "显示全部层级标题" : `显示至 ${opt.label} 级标题`}
                    onClick={() => setMaxOutlineLevel(opt.lv)}
                  >
                    {opt.label}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
        </div>
      </div>

      {isPptxActive && pptxNav ? (
        <SlideThumbnailRail
          embeddedInSidebar
          outlineCompact={pptxOutlineCompact}
          mode={pptxMode}
          onModeChange={pptxNav.onModeChange}
          slides={pptxNav.slides}
          projSlides={pptxNav.projSlides}
          affectedSlideParts={pptxNav.affectedSlideParts}
          activeIndex={pptxNav.activeIndex}
          slideSize={pptxNav.slideSize}
          mediaUrls={pptxNav.mediaUrls}
          thumbScale={pptxNav.thumbScale * thumbZoom}
          onSelectSlide={pptxNav.onSelectSlide}
          onReorderSlides={pptxNav.onReorderSlides}
        />
      ) : isSheetActive && sheetNav && view === "pages" ? (
        <nav className="outline-sheets" aria-label="工作表缩略图">
          {sheetNav.sheets.map((sheet) => {
            const isActive = sheet.id === sheetNav.activeSheetId;
            return (
              <button
                key={sheet.id}
                type="button"
                className={`outline-sheet-card${isActive ? " active" : ""}`}
                aria-current={isActive ? "page" : undefined}
                onClick={() => sheetNav.onSelectSheet(sheet.id)}
              >
                <div className="outline-sheet-grid" aria-hidden="true">
                  {sheet.previewRows.length > 0 ? (
                    sheet.previewRows.map((row, ri) => (
                      <div key={ri} className={`outline-sheet-row${ri === 0 ? " is-head" : ""}`}>
                        {row.map((cell, ci) => (
                          <span key={ci} className="outline-sheet-cell">{cell}</span>
                        ))}
                      </div>
                    ))
                  ) : (
                    <span className="outline-sheet-empty">空工作表</span>
                  )}
                </div>
                <div className="outline-sheet-meta">
                  <span className="outline-sheet-name" title={sheet.name}>{sheet.name}</span>
                  <span className="outline-sheet-dim">{sheet.rowCount}×{sheet.colCount}</span>
                </div>
              </button>
            );
          })}
        </nav>
      ) : isFlowDocActive && view === "pages" ? (
        <FlowMinimap docKey={activePath} />
      ) : view === "pages" ? (
        emptyPagesText ? (
          <p className="muted outline-empty">{emptyPagesText}</p>
        ) : (
          <nav
            className="outline-pages"
            aria-label="页面缩略图"
            style={thumbZoom !== 1 ? { zoom: thumbZoom } : undefined}
          >
            {displayPages.map((page) => {
              const isActive = page.pageNumber === displayActivePageNumber;
              return (
                <PageThumbnailCard
                  key={page.pageNumber}
                  page={page}
                  isActive={isActive}
                  snapshotVersion={displaySnapshotVersion}
                  previewPaperEl={isDocxPreviewActive ? docxPreviewNav?.paperEl : undefined}
                  cardRef={isActive ? (el) => { activeCardRef.current = el; } : undefined}
                  onSelect={() => {
                    if (isDocxPreviewActive && docxPreviewNav) {
                      docxPreviewNav.onJumpPage(page.pageNumber);
                    } else {
                      setActivePageNumber(page.pageNumber);
                      jumpToPagePos(page.pos, page.pageNumber);
                    }
                  }}
                />
              );
            })}
          </nav>
        )
      ) : emptyOutlineText ? (
        <p className="muted outline-empty">{emptyOutlineText}</p>
      ) : (
        <nav className="outline" aria-label="文档大纲">
          {displayItems
            .filter((it) => it.level <= maxOutlineLevel)
            .map((it) => {
            const isActive = it.blockId === displayActiveHeadingId;
            return (
              <button
                key={it.blockId}
                ref={isActive ? activeHeadingRef : undefined}
                type="button"
                aria-current={isActive ? "location" : undefined}
                className={`outline-item outline-l${Math.min(it.level, 4)}${isActive ? " active" : ""}`}
                title={it.text}
                onClick={() => {
                  if (isDocxPreviewActive && docxPreviewNav) {
                    docxPreviewNav.onJumpHeading(it.blockId);
                  } else {
                    setActiveHeadingId(it.blockId);
                    jumpToBlock(it.blockId);
                  }
                }}
              >
                {it.text || "（无标题文本）"}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
