import { useEffect, useState } from "react";
import type { Slide, SlideSize } from "../../../pptxEngine";
import type { SlideProjection } from "../../../services/docServicePptx";
import { PptxSlideView } from "../../prv/pptxSlideRenderer";

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const DARK_BTN_STYLE: React.CSSProperties = {
  background: "rgba(255, 255, 255, 0.14)",
  color: "#f8fafc",
  border: "1px solid rgba(255, 255, 255, 0.28)",
  borderRadius: "6px",
  padding: "4px 10px",
  fontSize: "12px",
  fontWeight: 500,
  cursor: "pointer",
};

const DARK_BTN_ACTIVE_STYLE: React.CSSProperties = {
  ...DARK_BTN_STYLE,
  background: "#2563eb",
  borderColor: "#60a5fa",
  color: "#ffffff",
};

const DARK_BTN_DISABLED_STYLE: React.CSSProperties = {
  ...DARK_BTN_STYLE,
  opacity: 0.4,
  cursor: "not-allowed",
};

export function SlideshowOverlay({
  slides,
  projSlides,
  slideSize,
  mediaUrls,
  logicalWidth,
  slideIndex,
  initialPresenterMode = false,
  onPrev,
  onNext,
  onExit,
}: {
  slides: Slide[];
  projSlides: SlideProjection[];
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  logicalWidth: number;
  slideIndex: number;
  initialPresenterMode?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onExit: () => void;
}) {
  // The overlay owns its own presentation cursor so exiting a show does not move the editor
  // (S6). The initial value still follows the host's current slide, and controlled hosts may
  // keep their own index in sync through the optional onPrev/onNext callbacks.
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, Math.min(slideIndex, Math.max(0, slides.length - 1))),
  );
  useEffect(() => {
    setCurrentIndex(Math.max(0, Math.min(slideIndex, Math.max(0, slides.length - 1))));
  }, [slideIndex, slides.length]);

  const goPrev = () => {
    setCurrentIndex((idx) => Math.max(0, idx - 1));
    onPrev?.();
  };
  const goNext = () => {
    setCurrentIndex((idx) => Math.min(Math.max(0, slides.length - 1), idx + 1));
    onNext?.();
  };

  useEffect(() => {
    const onSlideKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onExit();
      } else if (ev.key === "ArrowRight" || ev.key === " " || ev.key === "PageDown") {
        ev.preventDefault();
        setCurrentIndex((idx) => Math.min(Math.max(0, slides.length - 1), idx + 1));
        onNext?.();
      } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
        ev.preventDefault();
        setCurrentIndex((idx) => Math.max(0, idx - 1));
        onPrev?.();
      }
    };
    window.addEventListener("keydown", onSlideKey);
    return () => window.removeEventListener("keydown", onSlideKey);
  }, [slides.length, onExit, onPrev, onNext]);

  const [presenterMode, setPresenterMode] = useState(initialPresenterMode);
  const [laserOn, setLaserOn] = useState(false);
  const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerPaused, setTimerPaused] = useState(false);
  const [notesFontSize, setNotesFontSize] = useState(14);

  const slide = slides[currentIndex] ?? slides[0];
  const nextSlide = slides[currentIndex + 1] ?? null;
  const currentNotes = projSlides[currentIndex]?.notesText?.trim() || "本页无演讲者备注";

  useEffect(() => {
    if (timerPaused) return;
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerPaused]);

  if (!slide) return null;

  const mainScale = presenterMode
    ? Math.max(0.4, Math.min(1.1, 720 / logicalWidth))
    : Math.max(0.5, Math.min(1.5, 960 / logicalWidth));
  const nextScale = Math.max(0.15, Math.min(0.4, 240 / logicalWidth));

  return (
    <div
      role="dialog"
      aria-label="全屏放映模式"
      data-testid="pptx-slideshow-overlay"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "#0b1120",
        display: "flex",
        flexDirection: "column",
        padding: "16px 24px",
        gap: "12px",
        color: "#f8fafc",
      }}
    >
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "24px",
          minHeight: 0,
        }}
      >
        {/* Main Slide Stage with Smooth Transition & Laser Pointer */}
        <div
          key={slide.path}
          onMouseMove={(e) => {
            if (!laserOn) return;
            const r = e.currentTarget.getBoundingClientRect();
            setLaserPos({ x: e.clientX - r.left, y: e.clientY - r.top });
          }}
          onMouseLeave={() => setLaserPos(null)}
          style={{
            position: "relative",
            cursor: laserOn ? "none" : "default",
            boxShadow: "0 16px 48px rgba(0, 0, 0, 0.55)",
            transition: "opacity 220ms ease, transform 220ms ease",
          }}
        >
          <PptxSlideView
            slide={slide}
            size={slideSize}
            mediaUrls={mediaUrls}
            scale={mainScale}
            interactive={false}
          />
          {laserOn && laserPos && (
            <div
              data-testid="pptx-laser-dot"
              style={{
                position: "absolute",
                left: laserPos.x - 6,
                top: laserPos.y - 6,
                width: 12,
                height: 12,
                borderRadius: "50%",
                background: "#ef4444",
                boxShadow: "0 0 12px 4px rgba(239, 68, 68, 0.85)",
                pointerEvents: "none",
              }}
            />
          )}
        </div>

        {/* Presenter View Right Sidebar */}
        {presenterMode && (
          <aside
            data-testid="pptx-presenter-panel"
            style={{
              width: "300px",
              height: "100%",
              maxHeight: "560px",
              background: "#1e293b",
              borderRadius: "8px",
              border: "1px solid #334155",
              padding: "14px",
              display: "flex",
              flexDirection: "column",
              gap: "12px",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: "12px", color: "#94a3b8" }}>演讲计时</span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span
                  data-testid="pptx-presenter-timer"
                  style={{ fontFamily: "monospace", fontSize: "16px", fontWeight: 700 }}
                >
                  {formatElapsed(elapsedSec)}
                </span>
                <button
                  type="button"
                  style={DARK_BTN_STYLE}
                  onClick={() => setTimerPaused((p) => !p)}
                >
                  {timerPaused ? "继续" : "暂停"}
                </button>
                <button
                  type="button"
                  style={DARK_BTN_STYLE}
                  onClick={() => setElapsedSec(0)}
                >
                  重置
                </button>
              </div>
            </div>

            <div>
              <div style={{ fontSize: "11px", color: "#94a3b8", marginBottom: "6px" }}>
                下一张幻灯片
              </div>
              {nextSlide ? (
                <div style={{ border: "1px solid #475569", display: "inline-block" }}>
                  <PptxSlideView
                    slide={nextSlide}
                    size={slideSize}
                    mediaUrls={mediaUrls}
                    scale={nextScale}
                    interactive={false}
                  />
                </div>
              ) : (
                <div style={{ fontSize: "12px", color: "#64748b", padding: "12px 0" }}>
                  已是最后一页
                </div>
              )}
            </div>

            <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: "6px",
                }}
              >
                <span style={{ fontSize: "11px", color: "#94a3b8" }}>演讲者备注</span>
                <div style={{ display: "flex", gap: "4px" }}>
                  <button
                    type="button"
                    style={DARK_BTN_STYLE}
                    onClick={() => setNotesFontSize((s) => Math.max(12, s - 2))}
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    style={DARK_BTN_STYLE}
                    onClick={() => setNotesFontSize((s) => Math.min(24, s + 2))}
                  >
                    A+
                  </button>
                </div>
              </div>
              <div
                data-testid="pptx-presenter-notes"
                style={{
                  flex: 1,
                  overflowY: "auto",
                  fontSize: `${notesFontSize}px`,
                  lineHeight: 1.55,
                  color: "#e2e8f0",
                  whiteSpace: "pre-wrap",
                  background: "#0f172a",
                  borderRadius: "6px",
                  padding: "10px",
                }}
              >
                {currentNotes}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Presenter Control Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "10px",
          fontSize: "13px",
        }}
      >
        <button
          type="button"
          disabled={currentIndex <= 0}
          style={currentIndex <= 0 ? DARK_BTN_DISABLED_STYLE : DARK_BTN_STYLE}
          onClick={goPrev}
        >
          上一页
        </button>
        <span style={{ color: "#e2e8f0", fontWeight: 500 }}>
          第 {currentIndex + 1} / {slides.length} 页
        </span>
        <button
          type="button"
          disabled={currentIndex >= slides.length - 1}
          style={currentIndex >= slides.length - 1 ? DARK_BTN_DISABLED_STYLE : DARK_BTN_STYLE}
          onClick={goNext}
        >
          下一页
        </button>
        <button
          type="button"
          data-testid="pptx-presenter-toggle"
          aria-pressed={presenterMode}
          style={presenterMode ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => setPresenterMode((v) => !v)}
        >
          {presenterMode ? "退出演讲者视图" : "演讲者视图"}
        </button>
        <button
          type="button"
          data-testid="pptx-laser-toggle"
          aria-pressed={laserOn}
          style={laserOn ? DARK_BTN_ACTIVE_STYLE : DARK_BTN_STYLE}
          onClick={() => setLaserOn((v) => !v)}
        >
          {laserOn ? "关闭激光笔" : "激光笔"}
        </button>
        <button
          type="button"
          data-testid="pptx-slideshow-exit-btn"
          style={DARK_BTN_STYLE}
          onClick={onExit}
        >
          退出放映 (Esc)
        </button>
      </div>
    </div>
  );
}
