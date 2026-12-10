import { useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import { buildFunctionPlotSvg } from "../../services/edFunctionPlot";
import { decodeFnPlotSpecFromAlt } from "./extensions/ResizableImage";

export interface FunctionPlotSpec {
  expressions: string;
  xMin: string;
  xMax: string;
  yMin: string;
  yMax: string;
  strokeColor: string;
  strokeWidth: number;
  showGrid: boolean;
  showLegend?: boolean;
  equalAspect?: boolean;
  title: string;
}

export const DEFAULT_FUNCTION_PLOT_SPEC: FunctionPlotSpec = {
  expressions: "x^2 - 4",
  xMin: "-6",
  xMax: "6",
  yMin: "",
  yMax: "",
  strokeColor: "#1D4ED8",
  strokeWidth: 2,
  showGrid: true,
  showLegend: false,
  equalAspect: false,
  title: "",
};

/** 从节点 attrs.fnPlotSpec 或 alt 元数据解析合法函数图像规格；非函数图像返回 null。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-345
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawFunctionPlotText | out=FunctionPlotSpecOrNull | does_not=own_decision
 */
export function parseFunctionPlotSpec(rawSpec: unknown, alt?: unknown): FunctionPlotSpec | null {
  const json =
    typeof rawSpec === "string" && rawSpec.trim()
      ? rawSpec
      : decodeFnPlotSpecFromAlt(typeof alt === "string" ? alt : null);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<FunctionPlotSpec> | null;
    if (!parsed || typeof parsed.expressions !== "string") return null;
    return {
      expressions: parsed.expressions,
      xMin: typeof parsed.xMin === "string" ? parsed.xMin : DEFAULT_FUNCTION_PLOT_SPEC.xMin,
      xMax: typeof parsed.xMax === "string" ? parsed.xMax : DEFAULT_FUNCTION_PLOT_SPEC.xMax,
      yMin: typeof parsed.yMin === "string" ? parsed.yMin : "",
      yMax: typeof parsed.yMax === "string" ? parsed.yMax : "",
      strokeColor: typeof parsed.strokeColor === "string" && parsed.strokeColor ? parsed.strokeColor : "#1D4ED8",
      strokeWidth: Number.isFinite(Number(parsed.strokeWidth)) && Number(parsed.strokeWidth) > 0 ? Number(parsed.strokeWidth) : 2,
      showGrid: parsed.showGrid !== false,
      showLegend: Boolean(parsed.showLegend),
      equalAspect: Boolean(parsed.equalAspect),
      title: typeof parsed.title === "string" ? parsed.title : "",
    };
  } catch {
    return null;
  }
}

/** 按 FunctionPlotSpec 生成 SVG 字符串（供弹窗预览与动态工具栏即时重绘共用）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-346
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FunctionPlotSpec | out=FunctionPlotSvgText | does_not=own_decision
 */
export function buildSvgFromFunctionPlotSpec(spec: FunctionPlotSpec): string {
  const list = spec.expressions.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!list.length) throw new Error("请填写至少一个表达式");
  const parseRange = (value: string) => (value.trim() === "" ? undefined : Number(value));
  return buildFunctionPlotSvg({
    expressions: list,
    xMin: Number(spec.xMin),
    xMax: Number(spec.xMax),
    yMin: parseRange(spec.yMin),
    yMax: parseRange(spec.yMax),
    strokeColor: spec.strokeColor,
    strokeWidth: spec.strokeWidth,
    showGrid: spec.showGrid,
    showLegend: Boolean(spec.showLegend),
    equalAspect: Boolean(spec.equalAspect),
    title: spec.title,
  });
}

/** 将 SVG 字符串光栅化为 2x 高分 PNG Data URL（供 DOCX word/media/ 稳定落盘与渲染，失败回退 null）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-API-ED-ED-EDIT-366
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SvgTextAndOptions | out=PngDataUrl | does_not=own_db_truth
 */
export async function rasterizeSvgToPngDataUrl(
  svg: string,
  width = 480,
  height = 360,
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG image load failed"));
      img.src = dataUri;
    });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    const png = canvas.toDataURL("image/png");
    return png.startsWith("data:image/png;base64,") ? png : null;
  } catch {
    return null;
  }
}

interface FunctionPlotDialogProps {
  open: boolean;
  onClose: () => void;
  /** 返回生成的 SVG 文本、参数规格与高分 PNG Data URL；调用方负责落盘与插入/替换。 */
  onInsert: (svg: string, spec?: FunctionPlotSpec, pngDataUrl?: string | null) => void | Promise<void>;
  /** 传入已有规格时进入“二次编辑函数图像”模式。 */
  initialSpec?: FunctionPlotSpec | null;
}

/** 插入/二次编辑函数图像：表达式 + 范围 + 样式（颜色/线粗/网格/标题）→ 预览 → 高分 PNG 落盘插入（VULN-P0-02）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-364
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=FunctionPlotDialogProps | out=FunctionPlotDialogSurface | does_not=own_db_truth
 */
export function FunctionPlotDialog({ open, onClose, onInsert, initialSpec }: FunctionPlotDialogProps) {
  const [expressions, setExpressions] = useState(DEFAULT_FUNCTION_PLOT_SPEC.expressions);
  const [xMin, setXMin] = useState(DEFAULT_FUNCTION_PLOT_SPEC.xMin);
  const [xMax, setXMax] = useState(DEFAULT_FUNCTION_PLOT_SPEC.xMax);
  const [yMin, setYMin] = useState(DEFAULT_FUNCTION_PLOT_SPEC.yMin);
  const [yMax, setYMax] = useState(DEFAULT_FUNCTION_PLOT_SPEC.yMax);
  const [strokeColor, setStrokeColor] = useState(DEFAULT_FUNCTION_PLOT_SPEC.strokeColor);
  const [strokeWidth, setStrokeWidth] = useState(DEFAULT_FUNCTION_PLOT_SPEC.strokeWidth);
  const [showGrid, setShowGrid] = useState(DEFAULT_FUNCTION_PLOT_SPEC.showGrid);
  const [showLegend, setShowLegend] = useState(Boolean(DEFAULT_FUNCTION_PLOT_SPEC.showLegend));
  const [equalAspect, setEqualAspect] = useState(Boolean(DEFAULT_FUNCTION_PLOT_SPEC.equalAspect));
  const [title, setTitle] = useState(DEFAULT_FUNCTION_PLOT_SPEC.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open);

  useEffect(() => {
    if (!open) return;
    const src = initialSpec ?? DEFAULT_FUNCTION_PLOT_SPEC;
    setExpressions(src.expressions);
    setXMin(src.xMin);
    setXMax(src.xMax);
    setYMin(src.yMin);
    setYMax(src.yMax);
    setStrokeColor(src.strokeColor || "#1D4ED8");
    setStrokeWidth(src.strokeWidth || 2);
    setShowGrid(src.showGrid !== false);
    setShowLegend(Boolean(src.showLegend));
    setEqualAspect(Boolean(src.equalAspect));
    setTitle(src.title ?? "");
    setError(null);
  }, [open, initialSpec]);

  const preview = useMemo<{ svg?: string; error?: string }>(() => {
    if (!open) return {};
    try {
      const svg = buildSvgFromFunctionPlotSpec({
        expressions,
        xMin,
        xMax,
        yMin,
        yMax,
        strokeColor,
        strokeWidth,
        showGrid,
        showLegend,
        equalAspect,
        title,
      });
      return { svg };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : String(cause) };
    }
  }, [open, expressions, xMin, xMax, yMin, yMax, strokeColor, strokeWidth, showGrid, showLegend, equalAspect, title]);

  if (!open) return null;

  const submit = async () => {
    if (!preview.svg) return;
    setBusy(true);
    setError(null);
    const spec: FunctionPlotSpec = {
      expressions,
      xMin,
      xMax,
      yMin,
      yMax,
      strokeColor,
      strokeWidth,
      showGrid,
      showLegend,
      equalAspect,
      title,
    };
    try {
      const pngDataUrl = await rasterizeSvgToPngDataUrl(preview.svg, 480, 360);
      await onInsert(preview.svg, spec, pngDataUrl);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ed-fnplot-overlay" role="dialog" aria-modal="true" aria-label={initialSpec ? "编辑函数图像" : "插入函数图像"} onClick={onClose}>
      <div className="ed-fnplot-dialog" ref={panelRef} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header>
          <strong>{initialSpec ? "编辑函数图像" : "插入函数图像"}</strong>
          <button type="button" onClick={onClose} aria-label="关闭">×</button>
        </header>
        <label>
          表达式（每行一条，变量 x）
          <textarea value={expressions} onChange={(event) => setExpressions(event.target.value)} rows={3} />
        </label>
        <div className="ed-fnplot-ranges">
          <label>x 最小<input value={xMin} onChange={(event) => setXMin(event.target.value)} /></label>
          <label>x 最大<input value={xMax} onChange={(event) => setXMax(event.target.value)} /></label>
          <label>y 最小<input value={yMin} onChange={(event) => setYMin(event.target.value)} placeholder="自动" /></label>
          <label>y 最大<input value={yMax} onChange={(event) => setYMax(event.target.value)} placeholder="自动" /></label>
        </div>
        <div className="ed-fnplot-ranges" aria-label="函数图像样式">
          <label>
            图像标题
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="可选标题…" />
          </label>
          <label>
            曲线颜色
            <input type="color" aria-label="曲线颜色" value={strokeColor} onChange={(event) => setStrokeColor(event.target.value)} />
          </label>
          <label>
            线条粗细 (px)
            <input
              type="number"
              aria-label="线条粗细"
              min={1}
              max={5}
              step={0.5}
              value={strokeWidth}
              onChange={(event) => setStrokeWidth(Math.max(1, Math.min(5, Number(event.target.value) || 2)))}
            />
          </label>
          <label className="ed-hf-inline-toggle">
            <input
              type="checkbox"
              aria-label="显示网格线"
              checked={showGrid}
              onChange={(event) => setShowGrid(event.target.checked)}
            />
            <span>显示网格线</span>
          </label>
          <label className="ed-hf-inline-toggle">
            <input
              type="checkbox"
              aria-label="显示图例"
              checked={showLegend}
              onChange={(event) => setShowLegend(event.target.checked)}
            />
            <span>显示图例</span>
          </label>
          <label className="ed-hf-inline-toggle">
            <input
              type="checkbox"
              aria-label="等比例坐标轴"
              checked={equalAspect}
              onChange={(event) => setEqualAspect(event.target.checked)}
            />
            <span>等比例坐标轴</span>
          </label>
        </div>
        <div className="ed-fnplot-preview">
          {preview.error ? (
            <p className="ed-fnplot-error">{preview.error}</p>
          ) : (
            <img
              alt="函数图像预览"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg ?? "")}`}
            />
          )}
        </div>
        {error && <p className="ed-fnplot-error">{error}</p>}
        <footer>
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" disabled={Boolean(preview.error) || busy} onClick={() => void submit()}>
            {busy ? "处理中…" : (initialSpec ? "更新图像" : "插入")}
          </button>
        </footer>
      </div>
    </div>
  );
}
