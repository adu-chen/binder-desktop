import type { Slide, SlideSize } from "../../../pptxEngine";
import { PptxSlideView } from "../../prv/pptxSlideRenderer";

export function SlideshowOverlay({
  slide,
  slideSize,
  mediaUrls,
  logicalWidth,
  slideIndex,
  slideCount,
  onPrev,
  onNext,
  onExit,
}: {
  slide: Slide;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  logicalWidth: number;
  slideIndex: number;
  slideCount: number;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="全屏放映模式"
      data-testid="pptx-slideshow-overlay"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "#0f172a",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "16px",
        padding: "24px",
      }}
    >
      <PptxSlideView
        slide={slide}
        size={slideSize}
        mediaUrls={mediaUrls}
        scale={Math.max(0.5, Math.min(1.5, 960 / logicalWidth))}
        interactive={false}
      />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          color: "#f8fafc",
          fontSize: "13px",
        }}
      >
        <button
          type="button"
          className="ed-tb-btn"
          disabled={slideIndex <= 0}
          onClick={onPrev}
        >
          上一页
        </button>
        <span>
          第 {slideIndex + 1} / {slideCount} 页
        </span>
        <button
          type="button"
          className="ed-tb-btn"
          disabled={slideIndex >= slideCount - 1}
          onClick={onNext}
        >
          下一页
        </button>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid="pptx-slideshow-exit-btn"
          onClick={onExit}
        >
          退出放映 (Esc)
        </button>
      </div>
    </div>
  );
}
