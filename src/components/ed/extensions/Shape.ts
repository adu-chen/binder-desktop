import { Node, mergeAttributes } from "@tiptap/core";
import type { DOMOutputSpec } from "@tiptap/pm/model";

/** 形状节点（ED-X-R-07 P1c-3）：只读渲染，编辑能力在后续阶段接入。 */
export const Shape = Node.create({
  name: "shape",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      preset: { default: "rect" },
      anchor: { default: "inline" },
      x: { default: 0 },
      y: { default: 0 },
      width: { default: 160 },
      height: { default: 90 },
      rotation: { default: null },
      fillColor: { default: null },
      strokeColor: { default: null },
      strokeWidthPx: { default: null },
      text: { default: "" },
      shapeId: { default: null },
      flipH: { default: false },
      flipV: { default: false },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="shape"]' }];
  },

  renderHTML({ node }) {
    const width = Number(node.attrs.width) || 160;
    const height = Number(node.attrs.height) || 90;
    const fill = String(node.attrs.fillColor ?? "#E0F2FE");
    const stroke = String(node.attrs.strokeColor ?? "#0369A1");
    const strokeWidth = Number(node.attrs.strokeWidthPx ?? 1);
    const preset = String(node.attrs.preset ?? "rect");
    const rotation = node.attrs.rotation === null || node.attrs.rotation === undefined
      ? null
      : Number(node.attrs.rotation);

    let graphic: DOMOutputSpec;
    if (preset === "ellipse") {
      graphic = ["ellipse", {
        cx: width / 2, cy: height / 2, rx: width / 2, ry: height / 2,
        fill, stroke, "stroke-width": strokeWidth,
      }];
    } else if (preset === "callout") {
      // 标注框：矩形 + 左下角尾巴（比例近似，未解析 adjust 值）。
      const tailW = Math.max(8, width * 0.16);
      const tailH = Math.max(8, height * 0.22);
      const path = [
        `M0,0 H${width} V${height} H0 Z`,
        `M${width * 0.18},${height} L${width * 0.1},${height + tailH} L${width * 0.18 + tailW},${height} Z`,
      ].join(" ");
      graphic = ["path", { d: path, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "arrowCallout") {
      // 向下箭头标注：矩形 + 底部箭头。
      const arrowW = Math.max(16, width * 0.3);
      const headH = Math.max(10, height * 0.18);
      const path = [
        `M0,0 H${width} V${height} H${width / 2 + arrowW / 2}`,
        `V${height + headH} L${width / 2},${height + headH * 1.8}`,
        `L${width / 2 - arrowW / 2},${height + headH} V${height} H0 Z`,
      ].join(" ");
      graphic = ["path", { d: path, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "line" || preset === "arrow") {
      graphic = ["line", {
        x1: 0, y1: height / 2, x2: width, y2: height / 2,
        stroke, "stroke-width": strokeWidth,
        ...(preset === "arrow" ? { "marker-end": "url(#shape-arrow)" } : {}),
      }];
    } else {
      graphic = ["rect", {
        x: 0, y: 0, width, height,
        rx: preset === "roundRect" ? Math.min(12, height / 4) : 0,
        fill, stroke, "stroke-width": strokeWidth,
      }];
    }

    const label = String(node.attrs.text ?? "");
    const textSpec: DOMOutputSpec | null = label
      ? ["text", {
        x: width / 2, y: height / 2,
        "text-anchor": "middle", "dominant-baseline": "middle",
        "font-size": 12, fill: "#0F172A",
      }, label]
      : null;

    return ["div", mergeAttributes({
      "data-type": "shape",
      "data-shape-preset": preset,
      class: "ed-shape-node",
    }), [
      "svg", {
        width, height,
        viewBox: `0 0 ${width} ${height}`,
        style: [
          node.attrs.flipH ? "scale(-1, 1)" : "",
          node.attrs.flipV ? "scale(1, -1)" : "",
          rotation === null ? "" : `rotate(${rotation}deg)`,
        ].filter(Boolean).join(" ") || undefined,
      },
      graphic,
      ...(textSpec ? [textSpec] : []),
    ] as DOMOutputSpec];
  },
});
