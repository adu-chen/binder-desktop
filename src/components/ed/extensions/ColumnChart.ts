import { Node, mergeAttributes } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";

type Column = { label: string; value: string };
const initial: Column[] = [{ label: "一月", value: "10" }, { label: "二月", value: "20" }, { label: "三月", value: "15" }];

function readColumns(el: HTMLElement): Column[] | null {
  try {
    const rows: unknown = JSON.parse(el.getAttribute("data-columns") ?? "null");
    return Array.isArray(rows) && rows.length > 0 && rows.length <= 100 && rows.every(row =>
      typeof row?.label === "string" && typeof row.value === "string" && row.value.trim() && Number.isFinite(Number(row.value))
    ) ? rows : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export const ColumnChart = Node.create({
  name: "columnChart",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      columns: {
        default: initial,
        parseHTML: el => readColumns(el),
        renderHTML: attrs => ({ "data-columns": JSON.stringify(attrs.columns) }),
      },
      title: {
        default: "",
        parseHTML: el => el.getAttribute("data-chart-title") ?? "",
        renderHTML: attrs => (attrs.title ? { "data-chart-title": String(attrs.title) } : {}),
      },
      barColor: {
        default: "#4679a8",
        parseHTML: el => el.getAttribute("data-bar-color") ?? "#4679a8",
        renderHTML: attrs => (attrs.barColor ? { "data-bar-color": String(attrs.barColor) } : {}),
      },
    };
  },
  parseHTML() { return [{ tag: 'div[data-type="columnChart"]', getAttrs: el => readColumns(el) ? {} : false }]; },
  renderHTML({ HTMLAttributes }) { return ["div", mergeAttributes({ "data-type": "columnChart" }, HTMLAttributes)]; },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("figure");
      dom.className = "ed-column-chart";
      dom.contentEditable = "false";
      const caption = document.createElement("figcaption");
      caption.className = "ed-column-title";
      const plot = document.createElement("div");
      plot.className = "ed-column-plot";
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "编辑柱状图数据";
      const form = document.createElement("form");
      const fields = document.createElement("div");
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = "添加分类";
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.textContent = "应用";
      form.append(fields, add, submit);
      details.append(summary, form);
      dom.append(caption, plot, details);
      let current = node;
      function appendRow(column: Column) {
        const line = document.createElement("div");
        const label = document.createElement("input");
        label.required = true;
        label.maxLength = 120;
        label.value = column.label;
        label.setAttribute("aria-label", "分类名称");
        const value = document.createElement("input");
        value.type = "number";
        value.step = "any";
        value.required = true;
        value.value = column.value;
        value.setAttribute("aria-label", "数值");
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "删除分类";
        remove.onclick = () => { if (fields.childElementCount > 1) line.remove(); };
        line.append(label, value, remove);
        fields.append(line);
      }
      function render() {
        const rows: Column[] = current.attrs.columns;
        const chartTitle = typeof current.attrs.title === "string" ? current.attrs.title.trim() : "";
        const barColor = typeof current.attrs.barColor === "string" && current.attrs.barColor ? current.attrs.barColor : "#4679a8";
        caption.textContent = chartTitle;
        caption.hidden = !chartTitle;
        fields.replaceChildren();
        plot.replaceChildren();
        const values = rows.map(row => Number(row.value));
        const high = Math.max(0, ...values);
        const low = Math.min(0, ...values);
        const scale = Math.max(high, -low) || 1;
        const span = (high / scale - low / scale) || 1;
        for (const row of rows) {
          appendRow(row);
          const item = document.createElement("button");
          item.type = "button";
          item.disabled = !editor.isEditable;
          item.setAttribute("aria-label", `编辑${row.label}的数值 ${row.value}`);
          const bar = document.createElement("i");
          const v = Number(row.value);
          bar.style.bottom = ((Math.min(v, 0) / scale - low / scale) / span * 100) + "%";
          bar.style.height = (Math.abs(v / scale) / span * 100) + "%";
          bar.style.background = barColor;
          const label = document.createElement("span");
          label.textContent = row.label + " · " + row.value;
          item.append(bar, label);
          plot.append(item);
        }
        details.hidden = !editor.isEditable;
      }
      plot.onclick = event => {
        if (!editor.isEditable) return;
        const category = event.target instanceof Element ? event.target.closest("button") : null;
        const index = category ? Array.from(plot.children).indexOf(category) : 0;
        const row = fields.children[index] ?? fields.firstElementChild;
        details.open = true;
        const value = row?.querySelector<HTMLInputElement>('input[type="number"]');
        value?.focus();
        value?.select();
      };
      add.onclick = () => { if (fields.childElementCount < 100) appendRow({ label: "", value: "0" }); };
      form.onsubmit = event => {
        event.preventDefault();
        const pos = getPos();
        if (!editor.isEditable || typeof pos !== "number") return;
        const columns = Array.from(fields.children, line => {
          const [label, value] = line.querySelectorAll("input");
          return { label: label.value.trim(), value: value.value };
        });
        if (columns.some(row => !row.label || !Number.isFinite(Number(row.value)))) return;
        editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, columns })));
        editor.view.dispatch(closeHistory(editor.state.tr));
        details.open = false;
      };
      render();
      return { dom, stopEvent: event => dom.contains(event.target as HTMLElement), ignoreMutation: () => true,
        update(next) {
          if (next.type !== current.type) return false;
          const changed =
            JSON.stringify(next.attrs.columns) !== JSON.stringify(current.attrs.columns)
            || next.attrs.title !== current.attrs.title
            || next.attrs.barColor !== current.attrs.barColor;
          current = next;
          if (changed) render();
          return true;
        },
      };
    };
  },
});
