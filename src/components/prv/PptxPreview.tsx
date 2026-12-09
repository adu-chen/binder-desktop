import { useEffect, useMemo, useRef, useState } from "react";
import { retainEmbeddedFonts } from "../../documentLayout/embeddedFonts";
import { ZOOM, stepZoom, formatZoom } from "../ed/zoom";
import { useViewportCenterZoom } from "../ed/useViewportCenterZoom";
import { pptxNavStore } from "../../store/pptxNavStore";
import type { Slide, SlideElement } from "./pptx-parser/types";
import type { SlideProjection } from "../../services/docServicePptx";
import {
  loadPptxPreviewDeck,
  type PptxPreviewDeck,
} from "./pptxEngineBridge";
import { emuToPx, PptxSlideView } from "./pptxSlideRenderer";
import { SlideshowOverlay, buildSlideshowPlaylist, parseSlideAnimations, parseSlideHidden, parseSlideTransition } from "../ed/pptx/SlideshowOverlay";

export interface PptxPreviewToolbarState {
  currentPage: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
  hasNotes: boolean;
  showNotes: boolean;
  onToggleNotes: () => void;
  onPlaySlideshow: () => void;
}

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * PPTX 只读预览视图（无侧边栏平铺滚动模式）：
 * - 彻底移除左侧侧边栏，全宽居中流式卡片平铺
 * - 纵向自然滚动浏览（自上而下顺畅滑览）
 * - 页面元信息（页号标记、当前可见页联动指示）
 * - 浮动/固定底部导航（上一页/下一页平滑滚动、演讲者备注就地展开）
 */
function extractElementTexts(elements: SlideElement[], out: string[]): void {
  for (const el of elements) {
    if ((el.type === "text" || el.type === "shape") && el.text?.paragraphs?.length) {
      const joined = el.text.paragraphs
        .map((p) => (p.runs ?? []).map((r) => ("text" in r ? r.text : "")).join(""))
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" ");
      if (joined) out.push(joined);
    } else if (el.type === "group" && el.children?.length) {
      extractElementTexts(el.children, out);
    }
  }
}

function buildPreviewSlideProjections(slides: Slide[], notesBySlide: string[]): SlideProjection[] {
  return slides.map((slide, idx) => {
    const texts: string[] = [];
    extractElementTexts(slide.elements ?? [], texts);
    const title = texts[0]?.slice(0, 64) || `第 ${idx + 1} 页`;
    return {
      slideIndex: idx,
      slidePart: slide.path,
      title,
      notesText: notesBySlide[idx] ?? "",
      // 预览没有 Rust SlideProjection：直接从幻灯片 XML 还原隐藏页与切页过渡，
      // 让只读放映与编辑器放映共享同一套过滤 / 过渡语义。
      hidden: parseSlideHidden(slide.originalXml),
      transition: parseSlideTransition(slide.originalXml),
      objects: texts.map((text, objIdx) => ({
        refId: { slidePart: slide.path, shapeId: `prv-${idx}-${objIdx}`, groupPath: [], kind: "text" },
        name: `text-${objIdx}`,
        x: 0,
        y: 0,
        cx: 0,
        cy: 0,
        rot: 0,
        text,
        capabilities: [],
        objectHash: "",
      })),
    };
  });
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-002-RB-PRV-PRV-VIEW-099
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=PptxPreviewProps | out=PptxPreviewSurface | does_not=own_decision
 */
export function PptxPreview({
  path,
  zoom = 1,
  reloadKey = 0,
  customBytesLoader,
  onZoomChange,
  onStatusChange,
  onToolbarSync,
}: {
  path: string;
  zoom?: number;
  reloadKey?: number;
  customBytesLoader?: (relPath: string) => Promise<Uint8Array>;
  onZoomChange?: (zoom: number) => void;
  onStatusChange?: (status: "loading" | "ready" | "error", errorMsg?: string) => void;
  onToolbarSync?: (state: PptxPreviewToolbarState | null) => void;
}) {
  const [data, setData] = useState<PptxPreviewDeck | null>(null);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportBounds, setViewportBounds] = useState<{ w: number; h: number }>({ w: 960, h: 600 });

  const effectiveLogicalW = data ? Math.max(320, emuToPx(data.deck.size.cx)) : 960;
  const effectiveAvailW = Math.max(280, viewportBounds.w - 64);
  const effectiveBaseScale = Math.min(1.0, Math.max(0.3, effectiveAvailW / effectiveLogicalW));
  const effectiveMainScale = Math.max(0.2, effectiveBaseScale * zoom);

  useViewportCenterZoom({
    scrollRef: viewportRef,
    scale: effectiveMainScale,
    policy: "horizontal-recenter",
    enabled: status === "ready" && Boolean(data && data.deck.slides.length > 0),
    resetKey: path,
  });

  useEffect(() => {
    let alive = true;
    let releaseFonts: (() => void) | null = null;
    setStatus("loading");
    setErrMsg("");
    setActive(0);
    setData(null);
    onStatusChange?.("loading");
    const startedAt = Date.now();
    console.info(
      `[prv-pptx] ${JSON.stringify({ event: "load_start", path, renderer: "frontend-pptx-engine" })}`,
    );

    loadPptxPreviewDeck(path, customBytesLoader)
      .then((parsed) => {
        if (!alive) return;
        // Best-effort register embedded fonts with scoped lease cleanup so unmount never leaks into document.fonts
        if (typeof FontFace !== "undefined" && typeof document !== "undefined" && "fonts" in document && parsed.embeddedFonts.length > 0) {
          const loadPromises: Promise<FontFace | null>[] = [];
          for (const ef of parsed.embeddedFonts) {
            try {
              const copy = new Uint8Array(ef.sfnt.byteLength);
              copy.set(ef.sfnt);
              const face = new FontFace(ef.typeface, copy.buffer, {
                weight: ef.style === "bold" || ef.style === "boldItalic" ? "bold" : "normal",
                style: ef.style === "italic" || ef.style === "boldItalic" ? "italic" : "normal",
              });
              loadPromises.push(face.load().catch(() => null));
            } catch {
              /* ignore unsupported embedded font subset */
            }
          }
          void Promise.all(loadPromises).then((loadedFaces) => {
            if (!alive) return;
            const valid = loadedFaces.filter((f): f is FontFace => f !== null);
            if (valid.length > 0) {
              releaseFonts = retainEmbeddedFonts(valid);
            }
          });
        }
        console.info(
          `[prv-pptx] ${JSON.stringify({
            event: "load_ready",
            path,
            slides: parsed.deck.slides.length,
            size_emu: parsed.deck.size,
            media_assets: Object.keys(parsed.mediaUrls).length,
            notes_with_text: parsed.notesBySlide.filter((n) => n.trim().length > 0).length,
            embedded_fonts: parsed.embeddedFonts.length,
            elapsed_ms: Date.now() - startedAt,
          })}`,
        );
        setData(parsed);
        setStatus("ready");
        onStatusChange?.("ready");
      })
      .catch((e: { message?: string }) => {
        if (!alive) return;
        const msg = e?.message ?? "演示文稿解析失败";
        console.error(
          `[prv-pptx] ${JSON.stringify({
            event: "load_error",
            path,
            error: msg,
            elapsed_ms: Date.now() - startedAt,
          })}`,
        );
        setErrMsg(msg);
        setStatus("error");
        onStatusChange?.("error", msg);
      });

    return () => {
      alive = false;
      releaseFonts?.();
      releaseFonts = null;
    };
  }, [path, reloadKey, customBytesLoader]);

  // Observe viewport container width for responsive fit
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 100 && rect.height > 100) {
        setViewportBounds({ w: rect.width, h: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [status]);

  // Scroll position sensing: update active slide indicator based on visible slides
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || status !== "ready" || !data) return;

    const onScroll = () => {
      const vRect = el.getBoundingClientRect();
      const targetY = vRect.top + vRect.height * 0.35;
      let closestIdx = 0;
      let minDiff = Infinity;

      slideRefs.current.forEach((slideEl, idx) => {
        if (!slideEl) return;
        const rect = slideEl.getBoundingClientRect();
        const diff = Math.abs(rect.top - targetY);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = idx;
        }
      });

      setActive(closestIdx);
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [status, data]);

  const jumpToSlide = (idx: number) => {
    if (!data) return;
    const total = data.deck.slides.length;
    if (idx >= 0 && idx < total) {
      setActive(idx);
      const target = slideRefs.current[idx];
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  };

  // Keyboard navigation (Up/PageUp = prev, Down/PageDown = next)
  useEffect(() => {
    if (status !== "ready" || !data || data.deck.slides.length <= 1) return;
    const total = data.deck.slides.length;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        jumpToSlide(Math.min(total - 1, active + 1));
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        jumpToSlide(Math.max(0, active - 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        jumpToSlide(0);
      } else if (e.key === "End") {
        e.preventDefault();
        jumpToSlide(total - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [status, data, active]);

  const jumpToSlideRef = useRef(jumpToSlide);
  jumpToSlideRef.current = jumpToSlide;
  const toolbarSyncRef = useRef(onToolbarSync);
  toolbarSyncRef.current = onToolbarSync;
  const totalSlides = data?.deck.slides.length ?? 0;
  const hasAnyNotesState = Boolean(data?.notesBySlide.some((n) => n && n.trim().length > 0));

  useEffect(() => {
    const sync = toolbarSyncRef.current;
    if (!sync) return;
    if (status !== "ready" || !data || totalSlides === 0) {
      sync(null);
      return;
    }
    const clamped = Math.min(active, totalSlides - 1);
    sync({
      currentPage: clamped + 1,
      totalPages: totalSlides,
      onPrev: () => jumpToSlideRef.current(Math.max(0, clamped - 1)),
      onNext: () => jumpToSlideRef.current(Math.min(totalSlides - 1, clamped + 1)),
      hasNotes: hasAnyNotesState,
      showNotes,
      onToggleNotes: () => setShowNotes((v) => !v),
      onPlaySlideshow: () => setSlideshowOpen(true),
    });
  }, [status, data, active, totalSlides, hasAnyNotesState, showNotes]);

  const previewProjSlides = useMemo(() => {
    if (!data) return [];
    return buildPreviewSlideProjections(data.deck.slides, data.notesBySlide);
  }, [data]);

  // 放映动画计划与（隐藏页过滤后的）播放列表逐项对齐；XML 可直接来自预览 deck。
  const previewAnimationPlans = useMemo(() => {
    if (!data) return [];
    return buildSlideshowPlaylist(data.deck.slides, previewProjSlides).map((entry) =>
      parseSlideAnimations(entry.slide.originalXml),
    );
  }, [data, previewProjSlides]);

  useEffect(() => {
    if (status !== "ready" || !data || totalSlides === 0) {
      pptxNavStore.clear(path);
      return;
    }
    const clamped = Math.min(active, totalSlides - 1);
    const thumbScale = Math.max(0.1, 132 / effectiveLogicalW);
    pptxNavStore.set({
      path,
      mode: "thumbnails",
      slides: data.deck.slides,
      projSlides: previewProjSlides,
      affectedSlideParts: [],
      activeIndex: clamped,
      slideSize: data.deck.size,
      mediaUrls: data.mediaUrls,
      thumbScale,
      onSelectSlide: (i) => jumpToSlideRef.current(i),
      onModeChange: () => {},
      readOnly: true,
    });
  }, [status, data, path, active, totalSlides, effectiveLogicalW, previewProjSlides]);

  useEffect(() => () => {
    pptxNavStore.clear(path);
  }, [path]);

  useEffect(() => () => {
    toolbarSyncRef.current?.(null);
  }, []);

  if (status === "loading") {
    return <p className="muted pptxpreview-hint">解析演示文稿中…</p>;
  }
  if (status === "error" || !data) {
    return <p className="prv-error pptxpreview-hint">预览失败：{errMsg}</p>;
  }

  const { slides, size } = data.deck;
  if (slides.length === 0) {
    return <p className="muted pptxpreview-hint">（空白演示文稿，无幻灯片）</p>;
  }

  const clampedActive = Math.min(active, slides.length - 1);
  const logicalW = Math.max(320, emuToPx(size.cx));
  const availW = Math.max(280, viewportBounds.w - 64);
  const baseScale = Math.min(1.0, Math.max(0.3, availW / logicalW));
  const mainScale = Math.max(0.2, baseScale * zoom);
  const hasAnyNotes = data.notesBySlide.some((n) => n && n.trim().length > 0);

  return (
    <div className="pptxpreview" data-testid="pptx-preview">
      {/* 平铺连续纵向滚动视口（无侧边栏） */}
      <div
        ref={viewportRef}
        className="pptxpreview-viewport"
        tabIndex={0}
        aria-label="幻灯片预览滚动区域"
      >
        <div className="pptxpreview-deck" data-pptx-stage-hosting="preview">
          {slides.map((s, idx) => (
            <div
              key={s.path || idx}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              data-slide-index={idx}
              data-slide-part={s.path}
              className={`pptxpreview-slide-wrapper${idx === clampedActive ? " current-slide" : ""}`}
            >
              <div className="pptxpreview-slide-meta">
                <span className="pptxpreview-slide-number">第 {idx + 1} 页</span>
              </div>
              <div className="pptxpreview-slide-card">
                <PptxSlideView
                  slide={s}
                  size={size}
                  mediaUrls={data.mediaUrls}
                  scale={mainScale}
                  interactive={true}
                  onJumpSlide={jumpToSlide}
                  slideIndex={idx}
                />
              </div>
              {showNotes && data.notesBySlide[idx] && (
                <div className="pptxpreview-slide-notes" role="region" aria-label={`第 ${idx + 1} 页备注`}>
                  <div className="pptxpreview-notes-title">演讲者备注</div>
                  <div className="pptxpreview-notes-body">{data.notesBySlide[idx]}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 底部浮动/常驻页码导航与备注切换栏 */}
      <footer className="pptxpreview-footer" role="toolbar" aria-label="幻灯片导航与备注">
        <div className="pptxpreview-nav">
          <button
            type="button"
            className="pptxpreview-nav-btn"
            title="上一张幻灯片"
            disabled={clampedActive <= 0}
            onClick={() => jumpToSlide(Math.max(0, clampedActive - 1))}
          >
            ‹ 上一页
          </button>
          <span className="pptxpreview-page-indicator" role="status">
            第 {clampedActive + 1} / {slides.length} 页
          </span>
          <button
            type="button"
            className="pptxpreview-nav-btn"
            title="下一张幻灯片"
            disabled={clampedActive >= slides.length - 1}
            onClick={() => jumpToSlide(Math.min(slides.length - 1, clampedActive + 1))}
          >
            下一页 ›
          </button>
        </div>

        <div className="docx-bottom-actions">
          {hasAnyNotes && (
            <button
              type="button"
              className={`pptxpreview-notes-toggle${showNotes ? " active" : ""}`}
              onClick={() => setShowNotes((v) => !v)}
            >
              {showNotes ? "隐藏备注" : "查看备注"}
            </button>
          )}
          {onZoomChange && (
            <div className="docx-zoom-group" role="group" aria-label="缩放控制">
              <button
                type="button"
                className="pptx-nav-btn docx-icon-btn"
                disabled={zoom <= ZOOM.min}
                onClick={() => onZoomChange(stepZoom(zoom, -ZOOM.step))}
                title="缩小"
                aria-label="缩小"
              >
                −
              </button>
              <button
                type="button"
                className="pptx-nav-btn docx-zoom-readout"
                onClick={() => onZoomChange(ZOOM.default)}
                title={`当前比例 ${formatZoom(zoom)}，点击重置为 100%`}
              >
                {formatZoom(zoom)}
              </button>
              <button
                type="button"
                className="pptx-nav-btn docx-icon-btn"
                disabled={zoom >= ZOOM.max}
                onClick={() => onZoomChange(stepZoom(zoom, ZOOM.step))}
                title="放大"
                aria-label="放大"
              >
                +
              </button>
            </div>
          )}
        </div>
      </footer>
      {slideshowOpen && (
        <SlideshowOverlay
          slides={slides}
          projSlides={previewProjSlides}
          slideSize={size}
          mediaUrls={data.mediaUrls}
          logicalWidth={logicalW}
          slideIndex={clampedActive}
          initialPresenterMode={false}
          animationPlans={previewAnimationPlans}
          onPrev={() => jumpToSlide(Math.max(0, clampedActive - 1))}
          onNext={() => jumpToSlide(Math.min(slides.length - 1, clampedActive + 1))}
          onExit={() => setSlideshowOpen(false)}
        />
      )}
    </div>
  );
}
