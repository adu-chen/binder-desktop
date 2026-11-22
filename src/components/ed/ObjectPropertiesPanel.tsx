import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { updateObjectAttrs } from "../../services/edObjectCommands";

interface ObjectPropertiesPanelProps {
  editor: Editor | null;
  pos: number | null;
  onClose: () => void;
}

const KIND_LABEL: Record<string, string> = {
  table: "表格",
  image: "图片",
  shape: "形状",
  coverPage: "封面",
  tocBlock: "目录",
  protectedDocxObject: "受保护对象",
};

/** 对象属性面板（#6d）：表格/封面/目录只读；图片可改宽高与替代文本。 */
export function ObjectPropertiesPanel({ editor, pos, onClose }: ObjectPropertiesPanelProps) {
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [paint, setPaint] = useState<Record<string, string>>({});
  const [rotation, setRotation] = useState("");
  const [alt, setAlt] = useState("");

  const node = editor && pos !== null ? editor.state.doc.nodeAt(pos) : null;
  useEffect(() => {
    if (!node || !["image", "shape"].includes(node.type.name)) return;
    setPaint({});
    setRotation(String(node.attrs.rotation ?? 0));
    setWidth(String(node.attrs.width ?? ""));
    setHeight(String(node.attrs.height ?? ""));
    setAlt(String(node.attrs.alt ?? ""));
  }, [node, pos]);

  if (!editor || pos === null || !node) return null;
  const kind = KIND_LABEL[node.type.name] ?? node.type.name;
  const rows: Array<[string, string]> = [];
  if (node.type.name === "shape") rows.push(["锚定", node.attrs.anchor === "inline" ? "行内" : "浮动（只读）"]);
  if (node.type.name === "table") {
    let rowCount = 0;
    let colCount = 0;
    node.forEach((row) => {
      rowCount += 1;
      let cells = 0;
      row.forEach((cell) => {
        cells += Number(cell.attrs.colspan ?? 1);
      });
      colCount = Math.max(colCount, cells);
    });
    rows.push(["行数", String(rowCount)], ["列数", String(colCount)]);
  }

  if (node.type.name === "coverPage") {
    rows.push(["归属", node.attrs.owned ? "Binder 生成" : "Office 导入"]);
  }
  if (node.type.name === "tocBlock") {
    rows.push(["条目标题", String(node.attrs.tocTitle ?? "目录")]);
  }

  return (
    <aside className="ed-object-props" role="dialog" aria-label="对象属性">
      <header>
        <strong>{kind}属性</strong>
        <button type="button" onClick={onClose} aria-label="关闭">×</button>
      </header>
      {node.type.name === "shape" && node.attrs.anchor === "inline" && (
        <form onSubmit={event => {
          event.preventDefault();
          if (editor.state.doc.nodeAt(pos) !== node) return;
          const tr = editor.state.tr;
          if (updateObjectAttrs(tr, pos, { width: Number(width), height: Number(height), rotation: Number(rotation), ...paint })) editor.view.dispatch(tr);
          onClose();
        }}>
          <label>宽度(px)<input required type="number" min="1" max="10000" step="any" value={width} onChange={e => setWidth(e.target.value)} /></label>
          <label>高度(px)<input required type="number" min="1" max="10000" step="any" value={height} onChange={e => setHeight(e.target.value)} /></label>
          <label>旋转角度<input required type="number" min="0" max="359.99" step="any" value={rotation} onChange={e => setRotation(e.target.value)} /></label>
          {([["fillColor", "填充"], ["strokeColor", "描边"]] as const).map(([key, label]) => (
            <label key={key}>{label}<input type="color" value={`#${String(paint[key] ?? node.attrs[key] ?? (key === "fillColor" ? "E0F2FE" : "0369A1")).replace(/^#/, "")}`}
              onChange={e => setPaint({ ...paint, [key]: e.target.value.slice(1).toUpperCase() })} /></label>
          ))}
          <button type="submit">应用</button>
        </form>
      )}
      {node.type.name === "image" && (
        <div className="ed-object-props-form">
          <label>宽度(px)<input value={width} onChange={(event) => setWidth(event.target.value)} /></label>
          <label>高度(px)<input value={height} onChange={(event) => setHeight(event.target.value)} /></label>
          <label>替代文本<input value={alt} onChange={(event) => setAlt(event.target.value)} /></label>
          <button
            type="button"
            onClick={() => {
              const tr = editor.state.tr;
              const ok = updateObjectAttrs(tr, pos, {
                width: width.trim() || null,
                height: height.trim() || null,
                alt: alt.trim() || null,
              });
              if (ok) editor.view.dispatch(tr);
            }}
          >
            应用
          </button>
        </div>
      )}
      <dl>
        {rows.length === 0 && !["shape", "image"].includes(node.type.name) && <dt>说明</dt>}
        {rows.length === 0 && !["shape", "image"].includes(node.type.name) && <dd>该对象暂无可编辑属性</dd>}
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
