import type { Editor } from "@tiptap/core";

interface ObjectPropertiesPanelProps {
  editor: Editor | null;
  pos: number | null;
  onClose: () => void;
}

const KIND_LABEL: Record<string, string> = {
  table: "表格",
  image: "图片",
  coverPage: "封面",
  tocBlock: "目录",
  protectedDocxObject: "受保护对象",
};

/** 对象属性面板（#6d 骨架）：展示对象类型与只读属性，编辑能力后续接入。 */
export function ObjectPropertiesPanel({ editor, pos, onClose }: ObjectPropertiesPanelProps) {
  if (!editor || pos === null) return null;
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return null;
  const kind = KIND_LABEL[node.type.name] ?? node.type.name;
  const rows: Array<[string, string]> = [];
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
  if (node.type.name === "image") {
    rows.push(["宽度", String(node.attrs.width ?? "自动")], ["高度", String(node.attrs.height ?? "自动")]);
    rows.push(["替代文本", String(node.attrs.alt ?? "")]);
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
      <dl>
        {rows.length === 0 && <dt>说明</dt>}
        {rows.length === 0 && <dd>该对象暂无可编辑属性</dd>}
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
      <p className="ed-object-props-note">属性编辑将在后续版本接入；当前仅展示。</p>
    </aside>
  );
}
