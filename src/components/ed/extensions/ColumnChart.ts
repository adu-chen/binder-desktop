import { Node, mergeAttributes } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";

type Column = { label: string; value: string };
export type ChartType = "column" | "bar" | "line" | "area" | "pie" | "donut" | "scatter" | "radar";
const VALID_CHART_TYPES = new Set<ChartType>(["column", "bar", "line", "area", "pie", "donut", "scatter", "radar"]);
const CHART_TYPE_LABELS: Record<ChartType, string> = {
  column: "柱状图",
  bar: "条形图",
  line: "折线图",
  area: "面积图",
  pie: "饼图",
  donut: "环形图",
  scatter: "散点图",
  radar: "雷达图",
};
const PIE_PALETTE = ["#156082", "#E97132", "#196B24", "#0F9ED5", "#A02B93", "#4EA72E", "#44546A", "#C04F15"];
const initial: Column[] = [{ label: "一月", value: "10" }, { label: "二月", value: "20" }, { label: "三月", value: "15" }];

function normalizeChartType(raw: unknown): ChartType {
  return typeof raw === "string" && VALID_CHART_TYPES.has(raw as ChartType) ? (raw as ChartType) : "column";
}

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
      chartType: {
        default: "column",
        parseHTML: el => normalizeChartType(el.getAttribute("data-chart-type")),
        renderHTML: attrs => (attrs.chartType && attrs.chartType !== "column" ? { "data-chart-type": normalizeChartType(attrs.chartType) } : {}),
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
      summary.textContent = "编辑图表数据";
      const form = document.createElement("form");
      const metaRow = document.createElement("div");
      metaRow.className = "ed-chart-meta-row";
      const typeSelect = document.createElement("select");
      typeSelect.setAttribute("aria-label", "图表类型");
      for (const [k, label] of Object.entries(CHART_TYPE_LABELS)) {
        const opt = document.createElement("option");
        opt.value = k;
        opt.textContent = label;
        typeSelect.append(opt);
      }
      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.placeholder = "图表标题（可选）";
      titleInput.setAttribute("aria-label", "图表标题");
      metaRow.append(typeSelect, titleInput);
      const fields = document.createElement("div");
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = "添加分类";
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.textContent = "应用";
      form.append(metaRow, fields, add, submit);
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
        const chartType = normalizeChartType(current.attrs.chartType);
        const chartTitle = typeof current.attrs.title === "string" ? current.attrs.title.trim() : "";
        const barColor = typeof current.attrs.barColor === "string" && current.attrs.barColor ? current.attrs.barColor : "#4679a8";
        dom.dataset.chartType = chartType;
        summary.textContent = `编辑${CHART_TYPE_LABELS[chartType]}数据`;
        typeSelect.value = chartType;
        titleInput.value = chartTitle;
        caption.textContent = chartTitle;
        caption.hidden = !chartTitle;
        fields.replaceChildren();
        plot.replaceChildren();
        plot.className = `ed-column-plot ed-chart-${chartType}`;
        for (const row of rows) appendRow(row);

        const values = rows.map(row => Number(row.value));
        const high = Math.max(0, ...values);
        const low = Math.min(0, ...values);
        const scale = Math.max(high, -low) || 1;
        const span = (high / scale - low / scale) || 1;

        if (chartType === "bar") {
          for (const row of rows) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = "ed-hbar-row";
            item.disabled = !editor.isEditable;
            item.setAttribute("aria-label", `编辑${row.label}的数值 ${row.value}`);
            const lbl = document.createElement("span");
            lbl.className = "ed-hbar-label";
            lbl.textContent = row.label;
            const track = document.createElement("span");
            track.className = "ed-hbar-track";
            const fill = document.createElement("i");
            const pct = Math.max(2, Math.min(100, (Math.abs(Number(row.value)) / scale) * 100));
            fill.style.width = `${pct}%`;
            fill.style.background = barColor;
            track.append(fill);
            const val = document.createElement("span");
            val.className = "ed-hbar-val";
            val.textContent = row.value;
            item.append(lbl, track, val);
            plot.append(item);
          }
        } else if (chartType === "line" || chartType === "area" || chartType === "scatter") {
          const W = 420;
          const H = 176;
          const padL = 34;
          const padR = 20;
          const padT = 22;
          const padB = 30;
          const innerW = W - padL - padR;
          const innerH = H - padT - padB;
          const maxV = Math.max(...values, 1);
          const minV = Math.min(...values, 0);
          const range = maxV - minV || 1;
          const pts = rows.map((row, idx) => {
            const x = rows.length === 1 ? padL + innerW / 2 : padL + (idx / (rows.length - 1)) * innerW;
            const y = padT + (1 - (Number(row.value) - minV) / range) * innerH;
            return { x, y, row, color: PIE_PALETTE[idx % PIE_PALETTE.length] };
          });
          const polyPts = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
          const areaPts = `${padL},${padT + innerH} ${polyPts} ${(pts[pts.length - 1]?.x ?? padL).toFixed(1)},${padT + innerH}`;
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
          svg.setAttribute("class", "ed-chart-svg");
          const gridLines = [0, 0.25, 0.5, 0.75, 1]
            .map((t) => {
              const y = (padT + t * innerH).toFixed(1);
              return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1" />`;
            })
            .join("");
          const dots = pts
            .map(
              (p) =>
                `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${chartType === "scatter" ? 6 : 4}" fill="${chartType === "scatter" ? p.color : barColor}" stroke="#fff" stroke-width="1.5" />` +
                `<text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" text-anchor="middle" font-size="10" fill="#334155">${p.row.value}</text>` +
                `<text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10" fill="#64748b">${p.row.label.slice(0, 8)}</text>`,
            )
            .join("");
          const fillOpacity = chartType === "area" ? "0.34" : "0.10";
          const lineAndArea = chartType === "scatter"
            ? `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + innerH}" stroke="#94a3b8" stroke-width="1.2" /><line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="#94a3b8" stroke-width="1.2" />`
            : `<polygon points="${areaPts}" fill="${barColor}" fill-opacity="${fillOpacity}" />` +
              `<polyline fill="none" stroke="${barColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${polyPts}" />`;
          svg.innerHTML = gridLines + lineAndArea + dots;
          plot.append(svg);
        } else if (chartType === "pie" || chartType === "donut") {
          const total = values.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
          const wrap = document.createElement("div");
          wrap.className = "ed-pie-wrap";
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", "0 0 180 180");
          svg.setAttribute("class", "ed-pie-svg");
          let startAngle = -Math.PI / 2;
          const slices: string[] = [];
          const legend = document.createElement("div");
          legend.className = "ed-pie-legend";
          rows.forEach((row, idx) => {
            const val = Math.max(0, Number(row.value));
            const frac = val / total;
            const sweep = frac * Math.PI * 2;
            const endAngle = startAngle + sweep;
            const color = PIE_PALETTE[idx % PIE_PALETTE.length];
            if (frac >= 0.999) {
              slices.push(`<circle cx="90" cy="90" r="72" fill="${color}" />`);
            } else if (frac > 0) {
              const x1 = 90 + 72 * Math.cos(startAngle);
              const y1 = 90 + 72 * Math.sin(startAngle);
              const x2 = 90 + 72 * Math.cos(endAngle);
              const y2 = 90 + 72 * Math.sin(endAngle);
              const largeArc = sweep > Math.PI ? 1 : 0;
              slices.push(
                `<path d="M90,90 L${x1.toFixed(1)},${y1.toFixed(1)} A72,72 0 ${largeArc},1 ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${color}" stroke="#fff" stroke-width="1.5" />`,
              );
            }
            startAngle = endAngle;
            const item = document.createElement("div");
            item.className = "ed-pie-legend-item";
            item.innerHTML = `<i style="background:${color}"></i><span>${row.label}</span><b>${row.value} (${Math.round(frac * 100)}%)</b>`;
            legend.append(item);
          });
          if (chartType === "donut") {
            slices.push(
              `<circle cx="90" cy="90" r="38" fill="#ffffff" />` +
              `<text x="90" y="86" text-anchor="middle" font-size="10" fill="#64748b">合计</text>` +
              `<text x="90" y="102" text-anchor="middle" font-size="13" font-weight="600" fill="#1e293b">${Math.round(total * 100) / 100}</text>`,
            );
          }
          svg.innerHTML = slices.join("");
          wrap.append(svg, legend);
          plot.append(wrap);
        } else if (chartType === "radar") {
          const cx = 130, cy = 105, R = 74;
          const n = Math.max(3, rows.length);
          const maxV = Math.max(...values.map((v) => Math.max(0, v)), 1);
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
          svg.setAttribute("viewBox", "0 0 260 210");
          svg.setAttribute("class", "ed-chart-svg");
          svg.style.maxWidth = "280px";
          const rings = [0.25, 0.5, 0.75, 1]
            .map((ratio) => {
              const pts = Array.from({ length: n }, (_, i) => {
                const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
                return `${(cx + R * ratio * Math.cos(a)).toFixed(1)},${(cy + R * ratio * Math.sin(a)).toFixed(1)}`;
              }).join(" ");
              return `<polygon points="${pts}" fill="none" stroke="#e2e8f0" stroke-width="1" />`;
            })
            .join("");
          const spokes = rows
            .map((row, i) => {
              const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
              const x2 = cx + R * Math.cos(a);
              const y2 = cy + R * Math.sin(a);
              const lx = cx + (R + 16) * Math.cos(a);
              const ly = cy + (R + 14) * Math.sin(a);
              return (
                `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#cbd5e1" stroke-width="1" />` +
                `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="10" fill="#475569">${row.label.slice(0, 6)}</text>`
              );
            })
            .join("");
          const dataPts = rows
            .map((row, i) => {
              const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
              const r = (Math.max(0, Number(row.value)) / maxV) * R;
              return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
            });
          const poly = dataPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
          const dots = dataPts
            .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${barColor}" stroke="#fff" stroke-width="1.2" />`)
            .join("");
          svg.innerHTML = rings + spokes + `<polygon points="${poly}" fill="${barColor}" fill-opacity="0.26" stroke="${barColor}" stroke-width="2" />` + dots;
          plot.append(svg);
        } else {
          for (const row of rows) {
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
        const nextType = normalizeChartType(typeSelect.value);
        const nextTitle = titleInput.value.trim();
        editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(pos, undefined, {
          ...current.attrs,
          columns,
          chartType: nextType,
          title: nextTitle,
        })));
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
            || next.attrs.barColor !== current.attrs.barColor
            || next.attrs.chartType !== current.attrs.chartType;
          current = next;
          if (changed) render();
          return true;
        },
      };
    };
  },
});
