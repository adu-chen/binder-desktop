import { useMemo, useState } from "react";
import { buildFunctionPlotSvg } from "../../services/edFunctionPlot";

interface FunctionPlotDialogProps {
  open: boolean;
  onClose: () => void;
  /** 返回生成的 SVG 文本；调用方负责落盘与插入。 */
  onInsert: (svg: string) => void | Promise<void>;
}

/** 插入函数图像：表达式 + 范围 → 预览 → 插入（ED-X-R-06 #11）。 */
export function FunctionPlotDialog({ open, onClose, onInsert }: FunctionPlotDialogProps) {
  const [expressions, setExpressions] = useState("x^2 - 4");
  const [xMin, setXMin] = useState("-6");
  const [xMax, setXMax] = useState("6");
  const [yMin, setYMin] = useState("");
  const [yMax, setYMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => {
    const list = expressions.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!list.length) return { error: "请填写至少一个表达式" };
    const parseRange = (value: string) => (value.trim() === "" ? undefined : Number(value));
    try {
      const svg = buildFunctionPlotSvg({
        expressions: list,
        xMin: Number(xMin),
        xMax: Number(xMax),
        yMin: parseRange(yMin),
        yMax: parseRange(yMax),
      });
      return { svg };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : String(cause) };
    }
  }, [expressions, xMin, xMax, yMin, yMax]);

  if (!open) return null;

  const submit = async () => {
    if (!preview.svg) return;
    setBusy(true);
    setError(null);
    try {
      await onInsert(preview.svg);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ed-fnplot-overlay" role="dialog" aria-modal="true" aria-label="插入函数图像" onClick={onClose}>
      <div className="ed-fnplot-dialog" onClick={(event) => event.stopPropagation()}>
        <header>
          <strong>插入函数图像</strong>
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
            {busy ? "插入中…" : "插入"}
          </button>
        </footer>
      </div>
    </div>
  );
}
