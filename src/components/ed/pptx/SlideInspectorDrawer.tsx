import { useState } from "react";
import type {
  PptxOp,
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";
import { objectKey, type PptxRightDrawerMode } from "./types";

function TableCellQuickEditor({
  obj,
  onCommit,
}: {
  obj: SlideObjectProjection;
  onCommit: (op: PptxOp) => void;
}) {
  const [row, setRow] = useState(0);
  const [col, setCol] = useState(0);
  const [text, setText] = useState("");
  const [mergeRows, setMergeRows] = useState(2);
  const [mergeCols, setMergeCols] = useState(1);
  return (
    <div
      data-testid={`pptx-table-editor-${obj.refId.shapeId}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px",
        border: "0.5px solid var(--rule, #d1d5db)",
        borderRadius: "5px",
        background: "var(--bg-card, #ffffff)",
        fontSize: "12px",
      }}
    >
      <div style={{ fontWeight: 600 }}>表格：{obj.name || obj.refId.shapeId}</div>
      <div style={{ display: "flex", gap: "6px" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          行
          <input
            aria-label="表格行索引"
            type="number"
            min={0}
            value={row}
            onChange={(e) => setRow(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: "48px", padding: "2px 4px" }}
          />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          列
          <input
            aria-label="表格列索引"
            type="number"
            min={0}
            value={col}
            onChange={(e) => setCol(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: "48px", padding: "2px 4px" }}
          />
        </label>
      </div>
      <input
        aria-label="单元格文本"
        type="text"
        placeholder="输入新单元格内容"
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{ width: "100%", padding: "4px 6px", fontSize: "12px" }}
      />
      <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
        <button
          type="button"
          className="ed-tb-btn"
          onClick={() =>
            onCommit({
              kind: "set_table_cell",
              target: obj.refId,
              row,
              col,
              newText: text,
            })
          }
        >
          更新单元格
        </button>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid={`pptx-table-add-row-${obj.refId.shapeId}`}
          onClick={() =>
            onCommit({
              kind: "add_table_row",
              target: obj.refId,
              insertAfterRow: row,
              cells: [text],
            })
          }
        >
          + 行
        </button>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid={`pptx-table-del-row-${obj.refId.shapeId}`}
          onClick={() =>
            onCommit({
              kind: "delete_table_row",
              target: obj.refId,
              row,
            })
          }
        >
          删行
        </button>
      </div>
      <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px" }}>
          底纹
          <input
            type="color"
            aria-label="单元格底纹"
            data-testid={`pptx-inspector-cell-fill-${obj.refId.shapeId}`}
            defaultValue="#FFFFFF"
            onChange={(e) =>
              onCommit({
                kind: "set_table_cell_style",
                target: obj.refId,
                row,
                col,
                fillHex: e.target.value,
              })
            }
            style={{ width: "26px", height: "22px", padding: 0, border: "none", background: "transparent" }}
          />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px" }}>
          边框
          <input
            type="color"
            aria-label="单元格边框色"
            data-testid={`pptx-inspector-cell-border-${obj.refId.shapeId}`}
            defaultValue="#CBD5E1"
            onChange={(e) =>
              onCommit({
                kind: "set_table_cell_style",
                target: obj.refId,
                row,
                col,
                borderHex: e.target.value,
                borderWidthPt: 1,
              })
            }
            style={{ width: "26px", height: "22px", padding: 0, border: "none", background: "transparent" }}
          />
        </label>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid={`pptx-inspector-no-border-${obj.refId.shapeId}`}
          onClick={() =>
            onCommit({
              kind: "set_table_cell_style",
              target: obj.refId,
              row,
              col,
              borderHex: "#FFFFFF",
              borderWidthPt: 1,
            })
          }
        >
          无边框
        </button>
      </div>
      <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap", fontSize: "11px" }}>
        <input
          aria-label="合并行数"
          data-testid={`pptx-inspector-merge-rows-${obj.refId.shapeId}`}
          type="number"
          min={1}
          max={20}
          value={mergeRows}
          onChange={(e) => setMergeRows(Math.max(1, Number(e.target.value) || 1))}
          style={{ width: "42px", padding: "2px 4px" }}
        />
        <span>×</span>
        <input
          aria-label="合并列数"
          data-testid={`pptx-inspector-merge-cols-${obj.refId.shapeId}`}
          type="number"
          min={1}
          max={20}
          value={mergeCols}
          onChange={(e) => setMergeCols(Math.max(1, Number(e.target.value) || 1))}
          style={{ width: "42px", padding: "2px 4px" }}
        />
        <button
          type="button"
          className="ed-tb-btn"
          data-testid={`pptx-inspector-merge-${obj.refId.shapeId}`}
          onClick={() =>
            onCommit({
              kind: "merge_table_cells",
              target: obj.refId,
              row,
              col,
              rows: mergeRows,
              cols: mergeCols,
            })
          }
        >
          合并
        </button>
        <button
          type="button"
          className="ed-tb-btn"
          data-testid={`pptx-inspector-split-${obj.refId.shapeId}`}
          onClick={() =>
            onCommit({
              kind: "split_table_cells",
              target: obj.refId,
              row,
              col,
            })
          }
        >
          拆分
        </button>
      </div>
    </div>
  );
}

function ChartPointQuickEditor({
  obj,
  onCommit,
}: {
  obj: SlideObjectProjection;
  onCommit: (op: PptxOp) => void;
}) {
  const [seriesIndex, setSeriesIndex] = useState(0);
  const [pointIndex, setPointIndex] = useState(0);
  const [expectedValue, setExpectedValue] = useState("0");
  const [newValue, setNewValue] = useState("0");
  return (
    <div
      data-testid={`pptx-chart-editor-${obj.refId.shapeId}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px",
        border: "0.5px solid var(--rule, #d1d5db)",
        borderRadius: "5px",
        background: "var(--bg-card, #ffffff)",
        fontSize: "12px",
      }}
    >
      <div style={{ fontWeight: 600 }}>图表（XML+Excel 双写）：{obj.name || obj.refId.shapeId}</div>
      <div style={{ display: "flex", gap: "6px" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          系列
          <input
            aria-label="图表系列索引"
            type="number"
            min={0}
            value={seriesIndex}
            onChange={(e) => setSeriesIndex(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: "44px", padding: "2px 4px" }}
          />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          点
          <input
            aria-label="图表数据点索引"
            type="number"
            min={0}
            value={pointIndex}
            onChange={(e) => setPointIndex(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: "44px", padding: "2px 4px" }}
          />
        </label>
      </div>
      <div style={{ display: "flex", gap: "6px" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: "2px", width: "50%", fontSize: "11px" }}>
          原值
          <input
            aria-label="图表原值"
            type="number"
            step="any"
            placeholder="原值"
            value={expectedValue}
            onChange={(e) => setExpectedValue(e.target.value)}
            style={{ width: "100%", padding: "4px 6px", fontSize: "12px", boxSizing: "border-box" }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: "2px", width: "50%", fontSize: "11px" }}>
          新值
          <input
            aria-label="图表新值"
            type="number"
            step="any"
            placeholder="新值"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            style={{ width: "100%", padding: "4px 6px", fontSize: "12px", boxSizing: "border-box" }}
          />
        </label>
      </div>
      <button
        type="button"
        className="ed-tb-btn"
        onClick={() => {
          const expNum = Number(expectedValue);
          const nextNum = Number(newValue);
          if (!Number.isFinite(expNum) || !Number.isFinite(nextNum)) return;
          onCommit({
            kind: "set_chart_point",
            target: obj.refId,
            seriesIndex,
            pointIndex,
            expectedValue: expNum,
            newValue: nextNum,
          });
        }}
      >
        更新图表数据
      </button>
    </div>
  );
}

function kindBadge(kind: string): string {
  switch (kind) {
    case "title":
      return "H";
    case "textbox":
    case "text":
      return "T";
    case "picture":
      return "图";
    case "table":
      return "表";
    case "chart":
      return "图";
    case "shape":
      return "形";
    default:
      return "锁";
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-390
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=SlideInspectorDrawerProps | out=SlideInspectorDrawerSurface | does_not=own_db_truth
 */
export function SlideInspectorDrawer({
  mode,
  onModeChange,
  activeProjSlide,
  selectedKey,
  onSelectKey,
  onCommitOps,
}: {
  mode: PptxRightDrawerMode;
  onModeChange: (mode: PptxRightDrawerMode) => void;
  activeProjSlide: SlideProjection | null;
  selectedKey: string | null;
  onSelectKey: (key: string | null) => void;
  onCommitOps: (ops: PptxOp[]) => void;
}) {
  if (mode === "closed") return null;

  const objects = activeProjSlide?.objects ?? [];

  return (
    <aside
      aria-label="幻灯片文本编辑区"
      data-testid="pptx-right-drawer"
      style={{
        width: "284px",
        borderLeft: "0.5px solid var(--rule, #e5e7eb)",
        background: "var(--bg-subtle, #f8f6f2)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "6px 10px",
          borderBottom: "0.5px solid var(--rule-faint, #ebe7e0)",
          gap: "6px",
        }}
      >
        <div className="ed-rb-seg">
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-drawer-tab-properties"
            aria-pressed={mode === "properties"}
            onClick={() => onModeChange("properties")}
            style={{ fontSize: "11px", padding: "2px 8px" }}
          >
            属性与内容
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-drawer-tab-layers"
            aria-pressed={mode === "layers"}
            onClick={() => onModeChange("layers")}
            style={{ fontSize: "11px", padding: "2px 8px" }}
          >
            图层 ({objects.length})
          </button>
        </div>
        <button
          type="button"
          className="ed-tb-btn"
          aria-label="关闭右侧面板"
          onClick={() => onModeChange("closed")}
          style={{ fontSize: "11px", padding: "2px 6px" }}
        >
          ✕
        </button>
      </div>

      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "10px",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        {mode === "layers" ? (
          [...objects].reverse().map((obj) => {
            const key = objectKey(obj);
            const isSelected = key === selectedKey;
            return (
              <div
                key={key}
                data-testid={`pptx-layer-item-${obj.refId.shapeId}`}
                onClick={() => onSelectKey(key)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  padding: "6px 8px",
                  borderRadius: "5px",
                  border: isSelected
                    ? "1.5px solid var(--rust, #b45309)"
                    : "0.5px solid var(--rule, #e5e7eb)",
                  background: "var(--bg-card, #ffffff)",
                  cursor: "pointer",
                  fontSize: "12px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                  <span
                    style={{
                      width: "20px",
                      height: "20px",
                      borderRadius: "4px",
                      background: "var(--bg-overlay, #f1ede6)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "10px",
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {kindBadge(obj.refId.kind)}
                  </span>
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {obj.name || `${obj.refId.kind} #${obj.refId.shapeId}`}
                  </span>
                </div>
                <div style={{ display: "flex", gap: "2px", flexShrink: 0 }}>
                  {obj.capabilities.includes("z_order") && (
                    <>
                      <button
                        type="button"
                        className="ed-tb-btn"
                        title="上移一层"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitOps([{ kind: "reorder_object", target: obj.refId, action: "forward" }]);
                        }}
                        style={{ fontSize: "10px", padding: "1px 4px" }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="ed-tb-btn"
                        title="下移一层"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitOps([{ kind: "reorder_object", target: obj.refId, action: "backward" }]);
                        }}
                        style={{ fontSize: "10px", padding: "1px 4px" }}
                      >
                        ↓
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <>
            {objects
              .filter((o) => o.capabilities.includes("edit_text"))
              .map((obj, idx) => {
                const key = objectKey(obj);
                const label = obj.name || `文本框 ${idx + 1}`;
                return (
                  <div
                    key={key}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                      fontSize: "12px",
                      padding: "8px",
                      borderRadius: "5px",
                      background: "var(--bg-card, #ffffff)",
                      border:
                        selectedKey === key
                          ? "1.5px solid var(--rust, #b45309)"
                          : "0.5px solid var(--rule, #e5e7eb)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                      <span style={{ fontWeight: 600 }}>{label}</span>
                      <select
                        aria-label={`${label} 文字方向`}
                        value={
                          obj.textDirection === "eaVert" ||
                          obj.textDirection === "vert" ||
                          obj.textDirection === "vert270"
                            ? obj.textDirection
                            : "horz"
                        }
                        onFocus={() => onSelectKey(key)}
                        onChange={(e) => {
                          const nextDir = e.target.value;
                          if (
                            nextDir !== "horz" &&
                            nextDir !== "eaVert" &&
                            nextDir !== "vert" &&
                            nextDir !== "vert270"
                          ) {
                            return;
                          }
                          const wasVertical = Boolean(obj.textDirection && obj.textDirection !== "horz");
                          const willBeVertical = nextDir !== "horz";
                          const ops: PptxOp[] = [
                            { kind: "set_text_style", target: obj.refId, textDirection: nextDir },
                          ];
                          if (wasVertical !== willBeVertical && obj.capabilities.includes("move_resize")) {
                            ops.push({
                              kind: "set_geometry",
                              target: obj.refId,
                              x: obj.x,
                              y: obj.y,
                              cx: Math.max(365_760, obj.cy),
                              cy: Math.max(365_760, obj.cx),
                              rot: obj.rot,
                            });
                          }
                          onCommitOps(ops);
                        }}
                        style={{
                          fontSize: "11px",
                          padding: "1px 4px",
                          borderRadius: "4px",
                          border: "0.5px solid var(--rule, #d1d5db)",
                          background: "var(--bg-card, #ffffff)",
                        }}
                      >
                        <option value="horz">横排</option>
                        <option value="eaVert">竖排（中文）</option>
                        <option value="vert">旋转 90°</option>
                        <option value="vert270">旋转 270°</option>
                      </select>
                    </div>
                    <textarea
                      aria-label={`编辑 ${label}`}
                      rows={Math.max(2, Math.min(8, (obj.text ?? "").split("\n").length + 1))}
                      defaultValue={obj.text ?? ""}
                      // 只在对象变化时重建输入框；外部 revision 变化不得打断正在输入的文字。
                      key={key}
                      onFocus={() => onSelectKey(key)}
                      onBlur={(e) => {
                        if (e.target.value !== (obj.text ?? "")) {
                          onCommitOps([
                            {
                              kind: "set_text",
                              target: obj.refId,
                              expectedText: obj.text ?? undefined,
                              newText: e.target.value,
                            },
                          ]);
                        }
                      }}
                      style={{
                        width: "100%",
                        resize: "vertical",
                        padding: "6px 8px",
                        fontFamily: "inherit",
                        fontSize: "12px",
                        borderRadius: "4px",
                        border: "0.5px solid var(--rule, #d1d5db)",
                      }}
                    />
                  </div>
                );
              })}

            {objects
              .filter((o) => o.capabilities.includes("edit_table_cell"))
              .map((obj) => (
                <TableCellQuickEditor
                  key={objectKey(obj)}
                  obj={obj}
                  onCommit={(op) => onCommitOps([op])}
                />
              ))}

            {objects
              .filter((o) => o.capabilities.includes("edit_chart_data"))
              .map((obj) => (
                <ChartPointQuickEditor
                  key={objectKey(obj)}
                  obj={obj}
                  onCommit={(op) => onCommitOps([op])}
                />
              ))}

            {objects
              .filter((o) => o.capabilities.length === 0)
              .map((obj) => (
                <div
                  key={objectKey(obj)}
                  style={{
                    padding: "6px 8px",
                    fontSize: "11px",
                    color: "var(--ink-4, #64748b)",
                    background: "var(--bg-card, #ffffff)",
                    borderRadius: "4px",
                    border: "1px dashed var(--rule, #cbd5e1)",
                  }}
                >
                  受保护对象（原样透传）：{obj.name || obj.refId.kind}
                </div>
              ))}
          </>
        )}
      </div>
    </aside>
  );
}
