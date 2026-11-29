import { memo } from "react";
import type { Slide, SlideSize } from "../../../pptxEngine";
import { PptxSlideView } from "../../prv/pptxSlideRenderer";

const PptxThumbItem = memo(function PptxThumbItem({
  slide,
  idx,
  isActive,
  slideSize,
  mediaUrls,
  thumbScale,
  onSelect,
}: {
  slide: Slide;
  idx: number;
  isActive: boolean;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  onSelect: (idx: number) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={() => onSelect(idx)}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "4px",
        padding: "4px",
        border: isActive ? "2px solid var(--accent, #2563eb)" : "1px solid var(--border, #d1d5db)",
        borderRadius: "4px",
        background: "transparent",
        cursor: "pointer",
      }}
    >
      <PptxSlideView
        slide={slide}
        size={slideSize}
        mediaUrls={mediaUrls}
        scale={thumbScale}
        interactive={false}
      />
      <span style={{ fontSize: "11px" }}>第 {idx + 1} 页</span>
    </button>
  );
});

export function SlideThumbnailRail({
  slides,
  activeIndex,
  slideSize,
  mediaUrls,
  thumbScale,
  onSelectSlide,
}: {
  slides: Slide[];
  activeIndex: number;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  onSelectSlide: (idx: number) => void;
}) {
  return (
    <aside
      aria-label="幻灯片缩略图"
      style={{
        width: "164px",
        borderRight: "1px solid var(--border, #e5e7eb)",
        overflowY: "auto",
        padding: "10px",
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        flexShrink: 0,
      }}
    >
      {slides.map((thumbSlide, idx) => (
        <PptxThumbItem
          key={thumbSlide.path}
          slide={thumbSlide}
          idx={idx}
          isActive={idx === activeIndex}
          slideSize={slideSize}
          mediaUrls={mediaUrls}
          thumbScale={thumbScale}
          onSelect={onSelectSlide}
        />
      ))}
    </aside>
  );
}
