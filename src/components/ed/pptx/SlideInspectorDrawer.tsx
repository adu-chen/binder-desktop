import { useState } from "react";
import type {
  PptxOp,
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";
import { objectKey } from "./types";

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
  return (
    <div
      data-testid={`pptx-table-editor-${obj.refId.shapeId}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px",
        border: "1px solid var(--border, #d1d5db)",
        borderRadius: "4px",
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
        border: "1px solid var(--border, #d1d5db)",
        borderRadius: "4px",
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
        <input
          aria-label="图表原值"
          type="number"
          step="any"
          placeholder="原值"
          value={expectedValue}
          onChange={(e) => setExpectedValue(e.target.value)}
          style={{ width: "50%", padding: "4px 6px", fontSize: "12px" }}
        />
        <input
          aria-label="图表新值"
          type="number"
          step="any"
          placeholder="新值"
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          style={{ width: "50%", padding: "4px 6px", fontSize: "12px" }}
        />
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

export function SlideInspectorDrawer({
  activeProjSlide,
  revision,
  selectedKey,
  onSelectKey,
  onCommitOps,
}: {
  activeProjSlide: SlideProjection | null;
  revision: number;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  onCommitOps: (ops: PptxOp[]) => void;
}) {
  return (
    <aside
      aria-label="幻灯片文本编辑区"
      style={{
        width: "280px",
        borderLeft: "1px solid var(--border, #e5e7eb)",
        overflowY: "auto",
        padding: "12px",
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        flexShrink: 0,
      }}
    >
      <div style={{ fontSize: "12px", fontWeight: 600 }}>
        当前页对象（{activeProjSlide?.objects.length ?? 0}）
      </div>
      {(activeProjSlide?.objects ?? [])
        .filter((o) => o.capabilities.includes("edit_text"))
        .map((obj, idx) => {
          const key = objectKey(obj);
          const label = obj.name || `文本框 ${idx + 1}`;
          return (
            <label
              key={key}
              style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}
            >
              <span>{label}</span>
              <textarea
                aria-label={`编辑 ${label}`}
                rows={Math.max(2, Math.min(8, (obj.text ?? "").split("\n").length + 1))}
                defaultValue={obj.text ?? ""}
                key={`${key}-${revision}`}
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
                  border:
                    selectedKey === key
                      ? "1px solid var(--accent, #2563eb)"
                      : "1px solid var(--border, #d1d5db)",
                }}
              />
            </label>
          );
        })}

      {(activeProjSlide?.objects ?? [])
        .filter((o) => o.capabilities.includes("edit_table_cell"))
        .map((obj) => (
          <TableCellQuickEditor
            key={objectKey(obj)}
            obj={obj}
            onCommit={(op) => onCommitOps([op])}
          />
        ))}

      {(activeProjSlide?.objects ?? [])
        .filter((o) => o.capabilities.includes("edit_chart_data"))
        .map((obj) => (
          <ChartPointQuickEditor
            key={objectKey(obj)}
            obj={obj}
            onCommit={(op) => onCommitOps([op])}
          />
        ))}

      {(activeProjSlide?.objects ?? [])
        .filter((o) => o.capabilities.length === 0)
        .map((obj) => (
          <div
            key={objectKey(obj)}
            style={{
              padding: "6px 8px",
              fontSize: "11px",
              color: "var(--muted, #64748b)",
              background: "var(--surface-2, #f8fafc)",
              borderRadius: "4px",
              border: "1px dashed var(--border, #cbd5e1)",
            }}
          >
            受保护对象（原样透传）：{obj.name || obj.refId.kind}
          </div>
        ))}

      {activeProjSlide && (
        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            fontSize: "12px",
            marginTop: "8px",
            paddingTop: "8px",
            borderTop: "1px solid var(--border, #e5e7eb)",
          }}
        >
          <span style={{ fontWeight: 600 }}>演讲者备注</span>
          <textarea
            aria-label="演讲者备注"
            data-testid="pptx-notes-input"
            rows={3}
            placeholder="输入本页演讲者备注…"
            defaultValue={activeProjSlide.notesText ?? ""}
            key={`notes-${activeProjSlide.slidePart}-${revision}`}
            onBlur={(e) => {
              if (e.target.value !== (activeProjSlide.notesText ?? "")) {
                onCommitOps([
                  {
                    kind: "set_slide_notes",
                    slidePart: activeProjSlide.slidePart,
                    text: e.target.value,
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
              border: "1px solid var(--border, #d1d5db)",
            }}
          />
        </label>
      )}
    </aside>
  );
}
