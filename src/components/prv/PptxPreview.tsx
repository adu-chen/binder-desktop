import { useEffect, useRef, useState } from "react";
import {
  loadPptxPreviewDeck,
  type PptxPreviewDeck,
} from "./pptxEngineBridge";
import { emuToPx, PptxSlideView } from "./pptxSlideRenderer";

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * PPTX 方案 A 只读预览视图：左侧缩略图导航栏 + 右侧自适应缩放单页主画布 + 底部页码控制与演讲者备注抽屉。
 */
export function PptxPreview({
  path,
  zoom = 1,
  customBytesLoader,
  onStatusChange,
}: {
  path: string;
  zoom?: number;
  customBytesLoader?: (relPath: string) => Promise<Uint8Array>;
  onStatusChange?: (status: "loading" | "ready" | "error", errorMsg?: string) => void;
}) {
  const [data, setData] = useState<PptxPreviewDeck | null>(null);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 880, h: 540 });

  useEffect(() => {
    let alive = true;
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
        // Best-effort register embedded fonts into document.fonts
        if (typeof FontFace !== "undefined" && typeof document !== "undefined" && "fonts" in document) {
          for (const ef of parsed.embeddedFonts) {
            try {
              const copy = new Uint8Array(ef.sfnt.byteLength);
              copy.set(ef.sfnt);
              const face = new FontFace(ef.typeface, copy.buffer, {
                weight: ef.style === "bold" || ef.style === "boldItalic" ? "bold" : "normal",
                style: ef.style === "italic" || ef.style === "boldItalic" ? "italic" : "normal",
              });
              void face.load().then((loaded) => {
                document.fonts.add(loaded);
              });
            } catch {
              /* ignore unsupported embedded font subset */
            }
          }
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
    };
  }, [path, customBytesLoader]);

  // Observe main stage container size for auto-fitting the slide canvas at 100% zoom
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 100 && rect.height > 100) {
        setStageBounds({ w: rect.width, h: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [status]);

  // Keep active thumbnail visible in sidebar
  useEffect(() => {
    const btn = thumbRefs.current[active];
    if (btn && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest" });
    }
  }, [active]);

  // Keyboard navigation (Up/Left/PageUp = prev, Down/Right/PageDown = next)
  useEffect(() => {
    if (status !== "ready" || !data || data.deck.slides.length <= 1) return;
    const total = data.deck.slides.length;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        setActive((prev) => Math.min(total - 1, prev + 1));
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setActive((prev) => Math.max(0, prev - 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        setActive(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setActive(total - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [status, data]);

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
  const currentSlide = slides[clampedActive]!;
  const currentNotes = data.notesBySlide[clampedActive] ?? "";

  const logicalW = Math.max(320, emuToPx(size.cx));
  const logicalH = Math.max(180, emuToPx(size.cy));
  const thumbTargetW = 152;
  const thumbScale = thumbTargetW / logicalW;

  const availW = Math.max(280, stageBounds.w - 48);
  const availH = Math.max(200, stageBounds.h - (showNotes && currentNotes ? 140 : 56));
  const fitScale = Math.min(1.15, availW / logicalW, availH / logicalH);
  const mainScale = Math.max(0.2, fitScale * zoom);

  const jumpToSlide = (idx: number) => {
    if (idx >= 0 && idx < slides.length) {
      setActive(idx);
    }
  };

  return (
    <div className="pptxpreview" data-testid="pptx-preview">
      {/* 左侧缩略图导航栏（方案 A） */}
      <aside className="pptxpreview-sidebar" aria-label="幻灯片缩略图导航">
        <div className="pptxpreview-sidebar-header">
          <span>幻灯片</span>
          <span className="pptxpreview-count">{slides.length}</span>
        </div>
        <div className="pptxpreview-thumb-list" role="tablist" aria-orientation="vertical">
          {slides.map((s, idx) => {
            const isSelected = idx === clampedActive;
            return (
              <button
                key={s.path || idx}
                ref={(el) => {
                  thumbRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={`第 ${idx + 1} 页`}
                className={`pptxpreview-thumb-item${isSelected ? " active" : ""}`}
                onClick={() => setActive(idx)}
              >
                <span className="pptxpreview-thumb-index">{idx + 1}</span>
                <div className="pptxpreview-thumb-frame">
                  <PptxSlideView
                    slide={s}
                    size={size}
                    mediaUrls={data.mediaUrls}
                    scale={thumbScale}
                    interactive={false}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* 右侧单页主画布与底部页码/备注栏 */}
      <section className="pptxpreview-main" aria-label="当前幻灯片预览">
        <div ref={stageRef} className="pptxpreview-stage">
          <div className="pptxpreview-slide-card">
            <PptxSlideView
              slide={currentSlide}
              size={size}
              mediaUrls={data.mediaUrls}
              scale={mainScale}
              interactive={true}
              onJumpSlide={jumpToSlide}
            />
          </div>
        </div>

        {showNotes && currentNotes && (
          <div className="pptxpreview-notes" role="region" aria-label="演讲者备注">
            <div className="pptxpreview-notes-title">演讲者备注</div>
            <div className="pptxpreview-notes-body">{currentNotes}</div>
          </div>
        )}

        <footer className="pptxpreview-footer">
          <div className="pptxpreview-nav">
            <button
              type="button"
              className="pptxpreview-nav-btn"
              title="上一张幻灯片"
              disabled={clampedActive <= 0}
              onClick={() => setActive((i) => Math.max(0, i - 1))}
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
              onClick={() => setActive((i) => Math.min(slides.length - 1, i + 1))}
            >
              下一页 ›
            </button>
          </div>

          {currentNotes && (
            <button
              type="button"
              className={`pptxpreview-notes-toggle${showNotes ? " active" : ""}`}
              onClick={() => setShowNotes((v) => !v)}
            >
              {showNotes ? "隐藏备注" : "查看备注"}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
