import { useEffect, useMemo, useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import {
  CHART_PALETTES,
  CHART_STYLE_PRESETS,
  CHART_TYPE_LABELS,
  getPaletteDef,
  getStylePresetDef,
  normalizeChartData,
  normalizeChartType,
  renderChartSvg,
  syncColumnsFromMatrix,
  transposeChartData,
  type ChartAttrs,
  type ChartLegendPos,
  type ChartQuickAction,
  type ChartSeries,
} from "./extensions/ColumnChart";

export interface ChartDataModalProps {
  open: boolean;
  attrs: Partial<ChartAttrs> | null;
  onClose: () => void;
  onApply: (patch: Partial<ChartAttrs>) => void;
}

/** 解析 Excel / WPS / CSV 剪贴板文本为 categories + series 矩阵。 */
function parseTabularClipboard(text: string): { categories: string[]; series: ChartSeries[] } | null {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const rows = lines.map((line) => line.split(delim).map((cell) => cell.trim()));
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount < 2) return null;

  // 检测首行是否为表头（第 2 列起存在非数字）
  const firstRowIsHeader = rows[0].slice(1).some((cell) => cell !== "" && !Number.isFinite(Number(cell)));
  const dataRows = firstRowIsHeader ? rows.slice(1) : rows;
  if (!dataRows.length) return null;

  const seriesCount = colCount - 1;
  const seriesNames = Array.from({ length: seriesCount }, (_, i) =>
    firstRowIsHeader && rows[0][i + 1] ? rows[0][i + 1] : `系列 ${i + 1}`,
  );
  const categories = dataRows.map((r, idx) => r[0] || `分类 ${idx + 1}`);
  const series: ChartSeries[] = seriesNames.map((name, sIdx) => ({
    name,
    values: dataRows.map((r) => {
      const n = Number(r[sIdx + 1]);
      return Number.isFinite(n) ? n : 0;
    }),
  }));
  return { categories, series };
}

export function ChartDataModal({ open, attrs, onClose, onApply }: ChartDataModalProps) {
  const [categories, setCategories] = useState<string[]>([]);
  const [series, setSeries] = useState<ChartSeries[]>([]);
  const [title, setTitle] = useState("");
  const [xAxisTitle, setXAxisTitle] = useState("");
  const [yAxisTitle, setYAxisTitle] = useState("");
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open && Boolean(attrs));

  useEffect(() => {
    if (!open || !attrs) return;
    const norm = normalizeChartData(attrs);
    setCategories(norm.categories);
    setSeries(norm.series.map((s) => ({ ...s, values: [...s.values] })));
    setTitle(typeof attrs.title === "string" ? attrs.title : "");
    setXAxisTitle(typeof attrs.xAxisTitle === "string" ? attrs.xAxisTitle : "");
    setYAxisTitle(typeof attrs.yAxisTitle === "string" ? attrs.yAxisTitle : "");
    setPasteNotice(null);
  }, [open, attrs]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const previewSvg = useMemo(() => {
    if (!open || !attrs) return "";
    return renderChartSvg({
      ...attrs,
      categories,
      series,
      columns: syncColumnsFromMatrix(categories, series),
      title,
      xAxisTitle,
      yAxisTitle,
      width: 520,
      height: 210,
    });
  }, [open, attrs, categories, series, title, xAxisTitle, yAxisTitle]);

  if (!open || !attrs) return null;

  const chartType = normalizeChartType(attrs.chartType);
  const paletteColors = getPaletteDef(attrs.paletteId).colors;

  const handleAddRow = () => {
    if (categories.length >= 60) return;
    setCategories((prev) => [...prev, `分类 ${prev.length + 1}`]);
    setSeries((prev) => prev.map((s) => ({ ...s, values: [...s.values, 0] })));
  };

  const handleRemoveRow = (rIdx: number) => {
    if (categories.length <= 1) return;
    setCategories((prev) => prev.filter((_, i) => i !== rIdx));
    setSeries((prev) => prev.map((s) => ({ ...s, values: s.values.filter((_, i) => i !== rIdx) })));
  };

  const handleAddSeries = () => {
    if (series.length >= 12) return;
    setSeries((prev) => [
      ...prev,
      {
        name: `系列 ${prev.length + 1}`,
        values: categories.map((_, i) => Math.max(5, Math.round(((prev[0]?.values[i] ?? 10) * 0.8) + 4))),
      },
    ]);
  };

  const handleRemoveSeries = (sIdx: number) => {
    if (series.length <= 1) return;
    setSeries((prev) => prev.filter((_, i) => i !== sIdx));
  };

  const handleTranspose = () => {
    const next = transposeChartData(categories, series);
    setCategories(next.categories);
    setSeries(next.series);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text || (!text.includes("\t") && !text.includes("\n"))) return;
    const parsed = parseTabularClipboard(text);
    if (!parsed) return;
    e.preventDefault();
    setCategories(parsed.categories);
    setSeries(parsed.series);
    setPasteNotice(`已从剪贴板导入 ${parsed.categories.length} 行 × ${parsed.series.length} 系列`);
  };

  const handleApply = () => {
    const cleanCats = categories.map((c, idx) => c.trim() || `分类 ${idx + 1}`);
    const cleanSeries = series.map((s, idx) => ({
      name: s.name.trim() || `系列 ${idx + 1}`,
      color: s.color || undefined,
      values: cleanCats.map((_, cIdx) => {
        const v = Number(s.values[cIdx]);
        return Number.isFinite(v) ? v : 0;
      }),
    }));
    onApply({
      categories: cleanCats,
      series: cleanSeries,
      columns: syncColumnsFromMatrix(cleanCats, cleanSeries),
      title: title.trim(),
      xAxisTitle: xAxisTitle.trim(),
      yAxisTitle: yAxisTitle.trim(),
    });
    onClose();
  };

  return (
    <div
      className="ed-chart-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="编辑图表数据"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ed-chart-modal" ref={panelRef} tabIndex={-1}>
        <header className="ed-chart-modal-head">
          <div className="ed-chart-modal-title-row">
            <strong>编辑图表数据</strong>
            <span className="ed-chart-modal-badge">{CHART_TYPE_LABELS[chartType]}</span>
          </div>
          <button type="button" className="ed-chart-modal-close" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </header>

        <div className="ed-chart-modal-meta">
          <label>
            <span>图表标题</span>
            <input
              type="text"
              value={title}
              placeholder="例如：2026 季度营收趋势"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            <span>X 轴标题</span>
            <input
              type="text"
              value={xAxisTitle}
              placeholder="可选"
              onChange={(e) => setXAxisTitle(e.target.value)}
            />
          </label>
          <label>
            <span>Y 轴标题</span>
            <input
              type="text"
              value={yAxisTitle}
              placeholder="可选（如：万元）"
              onChange={(e) => setYAxisTitle(e.target.value)}
            />
          </label>
        </div>

        <div className="ed-chart-modal-bar">
          <button type="button" onClick={handleAddRow}>+ 添加行</button>
          <button type="button" onClick={handleAddSeries}>+ 添加系列</button>
          <button type="button" onClick={handleTranspose}>⇄ 切换行/列</button>
          <span className="ed-chart-modal-hint">
            {pasteNotice ?? "提示：支持直接 ⌘V 粘贴 Excel / WPS / CSV 表格"}
          </span>
        </div>

        <div className="ed-chart-grid-wrap" onPaste={handlePaste}>
          <table className="ed-chart-grid">
            <thead>
              <tr>
                <th className="ed-chart-grid-corner">分类 \ 系列</th>
                {series.map((s, sIdx) => {
                  const swatch = s.color || paletteColors[sIdx % paletteColors.length];
                  return (
                    <th key={sIdx}>
                      <div className="ed-chart-series-head">
                        <input
                          type="color"
                          className="ed-chart-series-color"
                          title="自定义该系列颜色"
                          value={swatch}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSeries((prev) =>
                              prev.map((item, i) => (i === sIdx ? { ...item, color: val } : item)),
                            );
                          }}
                        />
                        <input
                          type="text"
                          value={s.name}
                          aria-label={`系列 ${sIdx + 1} 名称`}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSeries((prev) =>
                              prev.map((item, i) => (i === sIdx ? { ...item, name: val } : item)),
                            );
                          }}
                        />
                        {series.length > 1 && (
                          <button
                            type="button"
                            className="ed-chart-grid-del"
                            title="删除该系列"
                            onClick={() => handleRemoveSeries(sIdx)}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </th>
                  );
                })}
                <th className="ed-chart-grid-act" />
              </tr>
            </thead>
            <tbody>
              {categories.map((cat, rIdx) => (
                <tr key={rIdx}>
                  <td>
                    <input
                      type="text"
                      value={cat}
                      aria-label={`第 ${rIdx + 1} 行分类名称`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCategories((prev) => prev.map((c, i) => (i === rIdx ? val : c)));
                      }}
                    />
                  </td>
                  {series.map((s, sIdx) => (
                    <td key={sIdx}>
                      <input
                        type="number"
                        step="any"
                        value={Number.isFinite(s.values[rIdx]) ? s.values[rIdx] : 0}
                        aria-label={`${cat} - ${s.name}`}
                        onChange={(e) => {
                          const num = e.target.value === "" ? 0 : Number(e.target.value);
                          setSeries((prev) =>
                            prev.map((item, i) =>
                              i === sIdx
                                ? {
                                    ...item,
                                    values: item.values.map((v, j) => (j === rIdx ? (Number.isFinite(num) ? num : 0) : v)),
                                  }
                                : item,
                            ),
                          );
                        }}
                      />
                    </td>
                  ))}
                  <td className="ed-chart-grid-act">
                    {categories.length > 1 && (
                      <button
                        type="button"
                        className="ed-chart-grid-del"
                        title="删除该行"
                        onClick={() => handleRemoveRow(rIdx)}
                      >
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ed-chart-modal-preview">
          <div className="ed-chart-modal-preview-label">实时预览</div>
          <div
            className="ed-chart-modal-preview-box"
            style={{
              background: getStylePresetDef(attrs.stylePreset).dark
                ? getStylePresetDef(attrs.stylePreset).bgColor
                : undefined,
            }}
            dangerouslySetInnerHTML={{ __html: previewSvg }}
          />
        </div>

        <footer className="ed-chart-modal-foot">
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" className="is-primary" onClick={handleApply}>应用到图表</button>
        </footer>
      </div>
    </div>
  );
}

export interface ChartQuickPopoverProps {
  action: Exclude<ChartQuickAction, "data"> | null;
  rect: { left: number; top: number; right: number; bottom: number } | null;
  attrs: Partial<ChartAttrs> | null;
  onPatch: (patch: Partial<ChartAttrs>) => void;
  onClose: () => void;
}

/** 选中图表右上角 ➕ 元素 / 🎨 样式 浮层（对齐 WPS 快捷编辑面板）。 */
export function ChartQuickPopover({ action, rect, attrs, onPatch, onClose }: ChartQuickPopoverProps) {
  useEffect(() => {
    if (!action) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".ed-chart-quick-pop, .ed-chart-quick-bar")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [action, onClose]);

  if (!action || !rect || !attrs) return null;

  const left = Math.min(window.innerWidth - 268, Math.max(12, rect.right + 8));
  const top = Math.min(window.innerHeight - 320, Math.max(56, rect.top));

  const legendPos: ChartLegendPos =
    attrs.legendPos === "top" || attrs.legendPos === "bottom" || attrs.legendPos === "right" || attrs.legendPos === "none"
      ? attrs.legendPos
      : "bottom";

  return (
    <div
      className="ed-chart-quick-pop"
      style={{ left: `${left}px`, top: `${top}px` }}
      role="dialog"
      aria-label={action === "elements" ? "图表元素" : "图表样式与配色"}
    >
      <div className="ed-chart-quick-pop-head">
        <strong>{action === "elements" ? "图表元素" : "样式与配色"}</strong>
        <button type="button" onClick={onClose} aria-label="关闭">×</button>
      </div>
      {action === "elements" ? (
        <div className="ed-chart-quick-pop-body">
          <label className="ed-chart-check">
            <input
              type="checkbox"
              checked={Boolean(attrs.title)}
              onChange={(e) => onPatch({ title: e.target.checked ? "图表标题" : "" })}
            />
            <span>图表标题</span>
          </label>
          <label className="ed-chart-check">
            <input
              type="checkbox"
              checked={attrs.showDataLabels ?? true}
              onChange={(e) => onPatch({ showDataLabels: e.target.checked })}
            />
            <span>数据标签</span>
          </label>
          <label className="ed-chart-check">
            <input
              type="checkbox"
              checked={attrs.showGridlines ?? true}
              onChange={(e) => onPatch({ showGridlines: e.target.checked })}
            />
            <span>网格线</span>
          </label>
          <div className="ed-chart-quick-sep" />
          <div className="ed-chart-quick-sub">图例位置</div>
          <div className="ed-chart-quick-seg">
            {(
              [
                { id: "top", label: "上方" },
                { id: "bottom", label: "下方" },
                { id: "right", label: "右侧" },
                { id: "none", label: "隐藏" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={legendPos === opt.id ? "is-active" : ""}
                onClick={() => onPatch({ legendPos: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="ed-chart-quick-pop-body">
          <div className="ed-chart-quick-sub">视觉风格</div>
          <div className="ed-chart-quick-styles">
            {CHART_STYLE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`ed-chart-quick-style-btn${(attrs.stylePreset ?? "classic") === p.id ? " is-active" : ""}${p.dark ? " is-dark" : ""}`}
                onClick={() =>
                  onPatch({
                    stylePreset: p.id,
                    rounded: p.rounded,
                    shadow: p.shadow,
                    showGridlines: p.showGridlines,
                    bgColor: "",
                    borderColor: "",
                  })
                }
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="ed-chart-quick-sep" />
          <div className="ed-chart-quick-sub">配色方案</div>
          <div className="ed-chart-quick-palettes">
            {CHART_PALETTES.map((pal) => (
              <button
                key={pal.id}
                type="button"
                className={`ed-chart-palette-row${(attrs.paletteId ?? "office") === pal.id ? " is-active" : ""}`}
                onClick={() => onPatch({ paletteId: pal.id, barColor: pal.colors[0] })}
              >
                <span className="ed-chart-palette-dots">
                  {pal.colors.slice(0, 5).map((c) => (
                    <i key={c} style={{ background: c }} />
                  ))}
                </span>
                <span>{pal.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
