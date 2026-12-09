import { memo, useState } from "react";
import type { Slide, SlideSize } from "../../../pptxEngine";
import type { SlideProjection } from "../../../services/docServicePptx";
import { PptxSlideView } from "../../prv/pptxSlideRenderer";
import type { PptxLeftRailMode } from "./types";

const PptxThumbItem = memo(function PptxThumbItem({
  slide,
  idx,
  isActive,
  isDragOver,
  hasAiDiff,
  slideSize,
  mediaUrls,
  thumbScale,
  canDrag = true,
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  slide: Slide;
  idx: number;
  isActive: boolean;
  isDragOver: boolean;
  hasAiDiff: boolean;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  canDrag?: boolean;
  onSelect: (idx: number) => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  return (
      <button
        type="button"
        draggable={canDrag}
        aria-pressed={isActive}
        data-testid={`pptx-thumb-${idx}`}
        onClick={() => onSelect(idx)}
        onDragStart={canDrag ? onDragStart : undefined}
        onDragOver={canDrag ? onDragOver : undefined}
        onDrop={canDrag ? onDrop : undefined}
        onDragEnd={canDrag ? onDragEnd : undefined}
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "4px",
        padding: "5px",
        border: isActive
          ? "2px solid var(--rust, #b45309)"
          : isDragOver
            ? "2px dashed var(--accent, #2563eb)"
            : hasAiDiff
              ? "1.5px solid #2563eb"
              : "1px solid var(--rule, #d1d5db)",
        borderRadius: "5px",
        background: isActive ? "var(--bg-card, #ffffff)" : "transparent",
        cursor: canDrag ? "grab" : "pointer",
        boxShadow: isActive ? "0 2px 6px rgba(14, 12, 10, 0.08)" : "none",
      }}
    >
      {hasAiDiff && (
        <span
          data-testid={`pptx-thumb-ai-${idx}`}
          style={{
            position: "absolute",
            top: "4px",
            right: "4px",
            fontSize: "9px",
            fontWeight: 700,
            padding: "1px 4px",
            borderRadius: "999px",
            background: "#2563eb",
            color: "#ffffff",
            zIndex: 2,
          }}
        >
          ✦ AI
        </span>
      )}
      <PptxSlideView
        slide={slide}
        size={slideSize}
        mediaUrls={mediaUrls}
        scale={thumbScale}
        interactive={false}
      />
      <span style={{ fontSize: "11px", color: "var(--ink-2, #475569)" }}>第 {idx + 1} 页</span>
    </button>
  );
});

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-388
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SlideThumbnailRailProps | out=SlideThumbnailRailSurface | does_not=own_db_truth
 */
export function SlideThumbnailRail({
  mode,
  onModeChange,
  slides,
  projSlides,
  affectedSlideParts,
  activeIndex,
  slideSize,
  mediaUrls,
  thumbScale,
  onSelectSlide,
  onReorderSlides,
  embeddedInSidebar = false,
  outlineCompact = false,
}: {
  mode: PptxLeftRailMode;
  onModeChange: (mode: PptxLeftRailMode) => void;
  slides: Slide[];
  projSlides: SlideProjection[];
  affectedSlideParts?: string[];
  activeIndex: number;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  onSelectSlide: (idx: number) => void;
  onReorderSlides?: (fromIdx: number, toIdx: number) => void;
  embeddedInSidebar?: boolean;
  outlineCompact?: boolean;
}) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  return (
    <aside
      aria-label="幻灯片缩略图"
      data-testid="pptx-left-rail"
      style={
        embeddedInSidebar
          ? {
              flex: 1,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              background: "transparent",
            }
          : {
              width: mode === "outline" ? "210px" : "172px",
              borderRight: "0.5px solid var(--rule, #e5e7eb)",
              background: "var(--bg-subtle, #f8f6f2)",
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
              minHeight: 0,
            }
      }
    >
      {!embeddedInSidebar && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 8px",
            borderBottom: "0.5px solid var(--rule-faint, #ebe7e0)",
            gap: "4px",
          }}
        >
          <div className="ed-rb-seg" style={{ width: "100%" }}>
            <button
              type="button"
              className="ed-tb-btn"
              data-testid="pptx-rail-tab-thumbnails"
              aria-pressed={mode === "thumbnails"}
              onClick={() => onModeChange("thumbnails")}
              style={{ flex: 1, fontSize: "11px", padding: "2px 4px" }}
            >
              缩略图
            </button>
            <button
              type="button"
              className="ed-tb-btn"
              data-testid="pptx-rail-tab-outline"
              aria-pressed={mode === "outline"}
              onClick={() => onModeChange("outline")}
              style={{ flex: 1, fontSize: "11px", padding: "2px 4px" }}
            >
              大纲
            </button>
          </div>
        </div>
      )}

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "10px 8px",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        {mode === "thumbnails"
          ? slides.map((thumbSlide, idx) => (
              <PptxThumbItem
                key={thumbSlide.path}
                slide={thumbSlide}
                idx={idx}
                isActive={idx === activeIndex}
                isDragOver={dragOver === idx && dragFrom !== idx}
                hasAiDiff={Boolean(
                  affectedSlideParts?.includes(projSlides[idx]?.slidePart ?? thumbSlide.path),
                )}
                slideSize={slideSize}
                mediaUrls={mediaUrls}
                thumbScale={thumbScale}
                canDrag={Boolean(onReorderSlides)}
                onSelect={onSelectSlide}
                onDragStart={() => setDragFrom(idx)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(idx);
                }}
                onDrop={() => {
                  if (dragFrom !== null && dragFrom !== idx && onReorderSlides) {
                    onReorderSlides(dragFrom, idx);
                  }
                  setDragFrom(null);
                  setDragOver(null);
                }}
                onDragEnd={() => {
                  setDragFrom(null);
                  setDragOver(null);
                }}
              />
            ))
          : slides.map((s, idx) => {
              const proj = projSlides[idx];
              const title = proj?.title?.trim() || `第 ${idx + 1} 页`;
              const snippets = (proj?.objects ?? [])
                .filter((o) => o.text && o.text.trim() && o.text.trim() !== title)
                .map((o) => o.text!.trim())
                .slice(0, 2);
              const isActive = idx === activeIndex;
              return (
                <button
                  key={s.path}
                  type="button"
                  data-testid={`pptx-outline-item-${idx}`}
                  onClick={() => onSelectSlide(idx)}
                  style={{
                    textAlign: "left",
                    padding: "8px",
                    borderRadius: "5px",
                    border: isActive
                      ? "1.5px solid var(--rust, #b45309)"
                      : "0.5px solid var(--rule, #e5e7eb)",
                    background: isActive ? "var(--bg-card, #ffffff)" : "transparent",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: "3px",
                  }}
                >
                  <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--ink, #1e293b)" }}>
                    {idx + 1}. {title}
                  </div>
                  {!outlineCompact && snippets.map((line, i) => (
                    <div
                      key={i}
                      style={{
                        fontSize: "11px",
                        color: "var(--ink-4, #64748b)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      • {line}
                    </div>
                  ))}
                </button>
              );
            })}
      </div>
    </aside>
  );
}
