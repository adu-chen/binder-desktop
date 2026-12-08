/**
 * EMB-SCREEN-CAPTURE-02 · 截屏轻量图片标注器
 *
 * 基于统一 `Dialog`（自动具备 Focus Trap / Esc 关闭 / 焦点归还），在 `<canvas>` 上做
 * 矩形框 / 箭头 / 自由画笔 / 直线 + 5 色 + 3 线宽 + 撤销 + 清空。
 *
 * 高分屏：画布按图片**自然像素**（naturalWidth × naturalHeight）建立，CSS 自适应缩放显示，
 * 指针坐标按 `canvas.width / rect.width` 精确换算，导出即原图分辨率，Retina 不发糊。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "../ui/Dialog";

export type AnnotateTool = "rect" | "arrow" | "pen" | "line";

export const ANNOTATE_COLORS = [
  { id: "red", value: "#e5484d", label: "红" },
  { id: "yellow", value: "#f5d90a", label: "黄" },
  { id: "blue", value: "#3b82f6", label: "蓝" },
  { id: "green", value: "#22c55e", label: "绿" },
  { id: "white", value: "#ffffff", label: "白" },
] as const;

export const ANNOTATE_WIDTHS = [
  { id: "thin", value: 5, label: "细" },
  { id: "medium", value: 10, label: "中" },
  { id: "thick", value: 18, label: "粗" },
] as const;

interface Point {
  x: number;
  y: number;
}

interface Annotation {
  tool: AnnotateTool;
  color: string;
  /** 基准线宽（按画布宽度等比放大，保证 Retina 下观感一致）。 */
  width: number;
  from: Point;
  to: Point;
  points: Point[];
}

export interface ScreenCaptureAnnotatorDialogProps {
  open: boolean;
  /** 原图 data URI / asset URL。 */
  imageSrc: string;
  displayName: string;
  /** 跳过 / Esc：直接使用原图。 */
  onSkip: () => void;
  /** 完成标注：回传合成后的 PNG 文件。 */
  onConfirm: (file: File) => void | Promise<void>;
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  lineWidth: number,
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = Math.max(lineWidth * 3, 12);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - head * Math.cos(angle - Math.PI / 7),
    to.y - head * Math.sin(angle - Math.PI / 7),
  );
  ctx.lineTo(
    to.x - head * Math.cos(angle + Math.PI / 7),
    to.y - head * Math.sin(angle + Math.PI / 7),
  );
  ctx.closePath();
  ctx.fill();
}

function paintAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: Annotation,
  unit: number,
): void {
  const lineWidth = Math.max(1, annotation.width * unit);
  ctx.strokeStyle = annotation.color;
  ctx.fillStyle = annotation.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (annotation.tool === "rect") {
    const x = Math.min(annotation.from.x, annotation.to.x);
    const y = Math.min(annotation.from.y, annotation.to.y);
    const w = Math.abs(annotation.to.x - annotation.from.x);
    const h = Math.abs(annotation.to.y - annotation.from.y);
    ctx.strokeRect(x, y, w, h);
    return;
  }
  if (annotation.tool === "line" || annotation.tool === "arrow") {
    ctx.beginPath();
    ctx.moveTo(annotation.from.x, annotation.from.y);
    ctx.lineTo(annotation.to.x, annotation.to.y);
    ctx.stroke();
    if (annotation.tool === "arrow") {
      drawArrowHead(ctx, annotation.from, annotation.to, lineWidth);
    }
    return;
  }
  // pen
  const pts = annotation.points;
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

export function ScreenCaptureAnnotatorDialog({
  open,
  imageSrc,
  displayName,
  onSkip,
  onConfirm,
}: ScreenCaptureAnnotatorDialogProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef<Annotation | null>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [tool, setTool] = useState<AnnotateTool>("rect");
  const [color, setColor] = useState<string>(ANNOTATE_COLORS[0].value);
  const [width, setWidth] = useState<number>(ANNOTATE_WIDTHS[1].value);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const unit = Math.max(1, canvas.width / 1200);
    for (const annotation of annotations) paintAnnotation(ctx, annotation, unit);
    if (drawingRef.current) paintAnnotation(ctx, drawingRef.current, unit);
  }, [annotations]);

  // 载入原图并按自然像素建立画布（Retina 原图不缩放）。
  useEffect(() => {
    if (!open || !imageSrc) return;
    setReady(false);
    setAnnotations([]);
    drawingRef.current = null;
    const image = new Image();
    image.onload = () => {
      imageRef.current = image;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = Math.max(1, image.naturalWidth || image.width || 1);
        canvas.height = Math.max(1, image.naturalHeight || image.height || 1);
      }
      setReady(true);
    };
    image.onerror = () => setReady(false);
    image.src = imageSrc;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [open, imageSrc]);

  useEffect(() => {
    if (ready) redraw();
  }, [ready, redraw]);

  const toCanvasPoint = useCallback((event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * scaleY)),
    };
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    const point = toCanvasPoint(event);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drawingRef.current = {
      tool,
      color,
      width,
      from: point,
      to: point,
      points: [point],
    };
    redraw();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drawingRef.current;
    if (!current) return;
    const point = toCanvasPoint(event);
    current.to = point;
    if (current.tool === "pen") current.points.push(point);
    redraw();
  };

  const finishStroke = () => {
    const current = drawingRef.current;
    drawingRef.current = null;
    if (!current) return;
    const moved =
      current.tool === "pen"
        ? current.points.length > 1
        : current.from.x !== current.to.x || current.from.y !== current.to.y;
    if (moved) setAnnotations((prev) => [...prev, current]);
    else redraw();
  };

  const undo = () => setAnnotations((prev) => prev.slice(0, -1));
  const clearAll = () => setAnnotations([]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const confirm = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setBusy(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((result) => resolve(result), "image/png"),
      );
      if (!blob) return;
      const base = displayName.replace(/\.[^.]+$/, "") || "截屏";
      await onConfirm(new File([blob], `${base}-标注.png`, { type: "image/png" }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onSkip}
      title="标注截屏"
      description="框选重点、画箭头或圈出问题，确认后替换为标注版图片。"
      testId="screen-capture-annotator"
      busy={busy}
      panelClassName="annotator-panel"
    >
      <div className="annotator">
        <div className="annotator-toolbar" role="toolbar" aria-label="标注工具">
          <div className="annotator-group">
            {(
              [
                { id: "rect", label: "矩形" },
                { id: "arrow", label: "箭头" },
                { id: "pen", label: "画笔" },
                { id: "line", label: "直线" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`annotator-tool${tool === item.id ? " is-active" : ""}`}
                aria-pressed={tool === item.id}
                onClick={() => setTool(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="annotator-group" role="group" aria-label="标注颜色">
            {ANNOTATE_COLORS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`annotator-swatch${color === item.value ? " is-active" : ""}`}
                style={{ ["--swatch" as string]: item.value }}
                aria-label={`${item.label}色`}
                aria-pressed={color === item.value}
                onClick={() => setColor(item.value)}
              />
            ))}
          </div>
          <div className="annotator-group" role="group" aria-label="线宽">
            {ANNOTATE_WIDTHS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`annotator-tool${width === item.value ? " is-active" : ""}`}
                aria-pressed={width === item.value}
                onClick={() => setWidth(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="annotator-group">
            <button
              type="button"
              className="annotator-tool"
              onClick={undo}
              disabled={annotations.length === 0}
              aria-label="撤销"
            >
              撤销
            </button>
            <button
              type="button"
              className="annotator-tool"
              onClick={clearAll}
              disabled={annotations.length === 0}
              aria-label="清空标注"
            >
              清空
            </button>
          </div>
        </div>

        <div className="annotator-stage">
          <canvas
            ref={canvasRef}
            className="annotator-canvas"
            data-testid="annotator-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
          />
        </div>

        <div className="annotator-actions">
          <button type="button" className="ghost" onClick={onSkip}>
            跳过 / 使用原图
          </button>
          <button type="button" className="primary" onClick={() => void confirm()} disabled={busy}>
            完成标注
          </button>
        </div>
      </div>
    </Dialog>
  );
}
