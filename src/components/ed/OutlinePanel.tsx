import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { useOutline, type OutlineItem } from "../../store/outlineStore";
import { usePptxNav } from "../../store/pptxNavStore";
import { useEdStore } from "../../store/edStore";
import { getActiveEditor } from "../../services/edLocate";
import { paginationKey } from "./extensions/Pagination";
import { SlideThumbnailRail } from "./pptx/SlideThumbnailRail";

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

export function OutlinePanel({
  headerTabs,
  view = "outline",
}: {
  headerTabs?: ReactNode;
  view?: "outline" | "pages";
} = {}) {
  const items = useOutline();
  const pptxNav = usePptxNav();
  const { openPath, editFormat } = useEdStore();
  const [pages, setPages] = useState<PageThumbnailItem[]>([]);
  const [thumbZoom, setThumbZoom] = useState(1);
  const [pptxOutlineCompact, setPptxOutlineCompact] = useState(false);
  const [maxOutlineLevel, setMaxOutlineLevel] = useState<number>(6);
  const [activePageNumber, setActivePageNumber] = useState<number>(1);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const activeCardRef = useRef<HTMLButtonElement | null>(null);
  const activeHeadingRef = useRef<HTMLButtonElement | null>(null);
  const pagesRef = useRef<PageThumbnailItem[]>([]);
  pagesRef.current = pages;

  const isPptxActive = Boolean(pptxNav);
  const supportsPages = !isPptxActive && Boolean(openPath) && editFormat === "html";

  // 页面视图：仅在 pagination$ 结算（立即）或 docChanged（180ms 防抖）时重算页面列表；
  // 纯选区移动与滚动只轻量更新 activePageNumber，不触发全量 textBetween。
  useEffect(() => {
    if (!supportsPages || view !== "pages") return;
    const ed = getActiveEditor();
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollRaf: number | null = null;

    const refreshPages = () => {
      const currentEd = getActiveEditor();
      const next = extractPageThumbnails(currentEd);
      setPages((prev) => (samePageThumbnails(prev, next) ? prev : next));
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
  }, [supportsPages, view, openPath]);

  // 大纲视图：光标移动时轻量高亮所属章节标题
  useEffect(() => {
    if (isPptxActive || view !== "outline" || !items.length) {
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
  }, [isPptxActive, view, items, openPath]);

  // 当前页卡片 / 当前标题切换时自动滚入侧栏可视区
  useEffect(() => {
    if (view === "pages") {
      activeCardRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [view, activePageNumber]);

  useEffect(() => {
    if (view === "outline") {
      activeHeadingRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [view, activeHeadingId]);

  const emptyOutlineText = !openPath
    ? "打开文档后显示大纲"
    : items.length === 0
      ? "当前文档没有标题"
      : null;

  const emptyPagesText = !openPath
    ? "打开文档后显示页面"
    : !supportsPages
      ? "当前文档不支持分页缩略图"
      : pages.length === 0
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
          {headerTabs ?? <span className="label">{view === "pages" ? "页面" : "大纲"}</span>}
          <span className="filetree-hd-actions">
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
            ) : view === "pages" && supportsPages && pages.length > 0 ? (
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
                <span className="outline-page-count" aria-label={`共 ${pages.length} 页`}>
                  {activePageNumber}/{pages.length}
                </span>
              </>
            ) : view === "outline" && !isPptxActive && items.length > 0 ? (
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
      ) : view === "pages" ? (
        emptyPagesText ? (
          <p className="muted outline-empty">{emptyPagesText}</p>
        ) : (
          <nav
            className="outline-pages"
            aria-label="页面缩略图"
            style={thumbZoom !== 1 ? { zoom: thumbZoom } : undefined}
          >
            {pages.map((page) => {
              const isActive = page.pageNumber === activePageNumber;
              const pageLabel =
                page.displayNumber !== String(page.pageNumber)
                  ? `第 ${page.displayNumber} 页 · P${page.pageNumber}`
                  : `第 ${page.displayNumber} 页`;
              return (
                <button
                  key={page.pageNumber}
                  ref={isActive ? activeCardRef : undefined}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  className={`outline-page-card${isActive ? " active" : ""}${page.isLandscape ? " is-landscape" : ""}`}
                  title={`跳转到${pageLabel}${page.isLandscape ? "（横向）" : ""}`}
                  onClick={() => {
                    setActivePageNumber(page.pageNumber);
                    jumpToPagePos(page.pos, page.pageNumber);
                  }}
                >
                  <span
                    className="outline-page-sheet"
                    style={{ aspectRatio: `${page.width} / ${page.height}` }}
                  >
                    {page.heading && (
                      <span className="outline-page-heading">{page.heading}</span>
                    )}
                    {page.snippet && (
                      <span className="outline-page-snippet">{page.snippet}</span>
                    )}
                    {(page.hasTable || page.hasImage || page.hasChart) && (
                      <span className="outline-page-badges">
                        {page.hasTable && <span className="outline-page-badge">表</span>}
                        {page.hasImage && <span className="outline-page-badge">图</span>}
                        {page.hasChart && <span className="outline-page-badge">图表</span>}
                      </span>
                    )}
                  </span>
                  <span className="outline-page-meta">
                    <span className="outline-page-num">{pageLabel}</span>
                    {page.isLandscape && <span className="outline-page-orient">横向</span>}
                  </span>
                </button>
              );
            })}
          </nav>
        )
      ) : emptyOutlineText ? (
        <p className="muted outline-empty">{emptyOutlineText}</p>
      ) : (
        <nav className="outline" aria-label="文档大纲">
          {items
            .filter((it) => it.level <= maxOutlineLevel)
            .map((it) => {
            const isActive = it.blockId === activeHeadingId;
            return (
              <button
                key={it.blockId}
                ref={isActive ? activeHeadingRef : undefined}
                type="button"
                aria-current={isActive ? "location" : undefined}
                className={`outline-item outline-l${Math.min(it.level, 4)}${isActive ? " active" : ""}`}
                title={it.text}
                onClick={() => {
                  setActiveHeadingId(it.blockId);
                  jumpToBlock(it.blockId);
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
