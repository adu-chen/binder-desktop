import { Node, mergeAttributes } from "@tiptap/core";
import { shapeNodeView } from "./shapeHandles";
import type { DOMOutputSpec } from "@tiptap/pm/model";

/** 形状节点（ED-X-R-07 P1c-3）：行内几何编辑及结构化保存。 */
export const Shape = Node.create({
  name: "shape",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addNodeView() { return shapeNodeView; },

  addAttributes() {
    return {
      preset: { rendered: false, default: "rect" },
      anchor: { rendered: false, default: "inline" },
      x: { rendered: false, default: 0 },
      y: { rendered: false, default: 0 },
      width: { rendered: false, default: 160 },
      height: { rendered: false, default: 90 },
      rotation: { rendered: false, default: null },
      fillColor: { rendered: false, default: null },
      strokeColor: { rendered: false, default: null },
      strokeWidthPx: { rendered: false, default: null },
      text: { rendered: false, default: "" },
      shapeId: { rendered: false, default: null },
      flipH: { rendered: false, default: false },
      flipV: { rendered: false, default: false },
    };
  },

  parseHTML() {
    return [{
      tag: 'div[data-type="shape"]',
      getAttrs: dom => {
        const el = dom as HTMLElement;
        const attr = (key: string) => el.getAttribute(`data-shape-${key}`);
        const number = (key: string, fallback: number) => attr(key) === null ? fallback : Number(attr(key));
        return {
          preset: attr("preset") ?? "rect", anchor: attr("anchor") ?? "inline",
          x: number("x", 0), y: number("y", 0),
          width: number("width", 160), height: number("height", 90),
          rotation: attr("rotation") === null ? null : number("rotation", 0) / 60000,
          strokeWidthPx: attr("stroke-width-emu") === null ? null : number("stroke-width-emu", 0) / 9525,
          fillColor: attr("fill"), strokeColor: attr("stroke"), shapeId: attr("id"),
          text: el.textContent ?? "", flipH: attr("flip-h") === "1", flipV: attr("flip-v") === "1",
        };
      },
    }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const width = Number(node.attrs.width) || 160;
    const height = Number(node.attrs.height) || 90;
    const fill = `#${String(node.attrs.fillColor ?? "E0F2FE").replace(/^#/, "")}`;
    const stroke = `#${String(node.attrs.strokeColor ?? "0369A1").replace(/^#/, "")}`;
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
    } else if (preset === "diamond" || preset === "flowDecision") {
      const d = `M${width / 2},0 L${width},${height / 2} L${width / 2},${height} L0,${height / 2} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "triangle") {
      const d = `M${width / 2},0 L${width},${height} L0,${height} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "rightTriangle") {
      const d = `M0,0 L${width},${height} L0,${height} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "parallelogram" || preset === "flowData") {
      const slant = Math.min(24, width * 0.18);
      const d = `M${slant},0 H${width} L${width - slant},${height} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "trapezoid") {
      const inset = Math.min(24, width * 0.16);
      const d = `M${inset},0 H${width - inset} L${width},${height} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "flowTerminator") {
      graphic = ["rect", {
        x: 0, y: 0, width, height,
        rx: height / 2, ry: height / 2,
        fill, stroke, "stroke-width": strokeWidth,
      }];
    } else if (preset === "flowDocument") {
      const wave = Math.min(16, height * 0.18);
      const d = `M0,0 H${width} V${height - wave} Q${width * 0.75},${height - wave * 2} ${width * 0.5},${height - wave} T0,${height - wave} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "flowPreparation") {
      const inset = Math.min(22, width * 0.16);
      const d = `M${inset},0 H${width - inset} L${width},${height / 2} L${width - inset},${height} H${inset} L0,${height / 2} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "callout" || preset === "roundCallout") {
      const tailW = Math.max(8, width * 0.16);
      const tailH = Math.max(8, height * 0.22);
      const path = [
        `M0,0 H${width} V${height} H0 Z`,
        `M${width * 0.18},${height} L${width * 0.1},${height + tailH} L${width * 0.18 + tailW},${height} Z`,
      ].join(" ");
      graphic = ["path", { d: path, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "cloudCallout") {
      const d = `M${width * 0.2},${height * 0.75} C${width * 0.02},${height * 0.72} ${width * 0.02},${height * 0.32} ${width * 0.22},${height * 0.28} C${width * 0.28},${height * 0.05} ${width * 0.62},${height * 0.05} ${width * 0.72},${height * 0.24} C${width * 0.96},${height * 0.24} ${width * 0.98},${height * 0.68} ${width * 0.78},${height * 0.74} C${width * 0.7},${height * 0.92} ${width * 0.32},${height * 0.92} ${width * 0.2},${height * 0.75} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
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
    } else if (preset === "line") {
      graphic = ["line", {
        x1: 0, y1: height / 2, x2: width, y2: height / 2,
        stroke, "stroke-width": strokeWidth,
      }];
    } else if (preset === "dashedLine") {
      graphic = ["line", {
        x1: 0, y1: height / 2, x2: width, y2: height / 2,
        stroke, "stroke-width": Math.max(1.5, strokeWidth),
        "stroke-dasharray": "6 4",
      }];
    } else if (preset === "arrow") {
      const ah = Math.min(10, height * 0.25);
      const d = `M0,${height / 2} H${width} M${width - ah},${height / 2 - ah * 0.6} L${width},${height / 2} L${width - ah},${height / 2 + ah * 0.6}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(1.5, strokeWidth) }];
    } else if (preset === "leftArrow") {
      const shaftH = height * 0.36;
      const headW = Math.min(width * 0.36, 44);
      const d = `M0,${height / 2} L${headW},0 V${(height - shaftH) / 2} H${width} V${(height + shaftH) / 2} H${headW} V${height} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "rightBlockArrow") {
      const shaftH = height * 0.36;
      const headW = Math.min(width * 0.36, 44);
      const d = `M0,${(height - shaftH) / 2} H${width - headW} V0 L${width},${height / 2} L${width - headW},${height} V${(height + shaftH) / 2} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "upArrow") {
      const shaftW = width * 0.36;
      const headH = Math.min(height * 0.4, 38);
      const d = `M${width / 2},0 L${width},${headH} H${(width + shaftW) / 2} V${height} H${(width - shaftW) / 2} V${headH} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "downArrow") {
      const shaftW = width * 0.36;
      const headH = Math.min(height * 0.4, 38);
      const d = `M${(width - shaftW) / 2},0 H${(width + shaftW) / 2} V${height - headH} H${width} L${width / 2},${height} L0,${height - headH} H${(width - shaftW) / 2} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "doubleArrow") {
      const ah = Math.min(10, height * 0.25);
      const d = `M0,${height / 2} H${width} M${ah},${height / 2 - ah * 0.6} L0,${height / 2} L${ah},${height / 2 + ah * 0.6} M${width - ah},${height / 2 - ah * 0.6} L${width},${height / 2} L${width - ah},${height / 2 + ah * 0.6}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(1.5, strokeWidth) }];
    } else if (preset === "elbowConnector") {
      const d = `M0,${height * 0.25} H${width / 2} V${height * 0.75} H${width}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(1.5, strokeWidth) }];
    } else if (preset === "curvedConnector") {
      const d = `M0,${height * 0.75} C${width * 0.35},${height * 0.1} ${width * 0.65},${height * 0.9} ${width},${height * 0.25}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(1.5, strokeWidth) }];
    } else if (preset === "pentagon" || preset === "hexagon" || preset === "octagon") {
      const sides = preset === "pentagon" ? 5 : preset === "hexagon" ? 6 : 8;
      const rx = width / 2;
      const ry = height / 2;
      const pts = Array.from({ length: sides }, (_, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
        return `${(rx + rx * Math.cos(a)).toFixed(1)},${(ry + ry * Math.sin(a)).toFixed(1)}`;
      }).join(" ");
      graphic = ["polygon", { points: pts, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "star5" || preset === "star6") {
      const spikes = preset === "star5" ? 5 : 6;
      const rx = width / 2;
      const ry = height / 2;
      const pts = Array.from({ length: spikes * 2 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / spikes;
        const rScale = i % 2 === 0 ? 1 : 0.44;
        return `${(rx + rx * rScale * Math.cos(a)).toFixed(1)},${(ry + ry * rScale * Math.sin(a)).toFixed(1)}`;
      }).join(" ");
      graphic = ["polygon", { points: pts, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "plus") {
      const x1 = width * 0.34, x2 = width * 0.66, y1 = height * 0.32, y2 = height * 0.68;
      const d = `M${x1},0 H${x2} V${y1} H${width} V${y2} H${x2} V${height} H${x1} V${y2} H0 V${y1} H${x1} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "heart") {
      const d = `M${width / 2},${height * 0.92} C${width * 0.12},${height * 0.66} 0,${height * 0.34} ${width * 0.24},${height * 0.14} C${width * 0.38},${height * 0.02} ${width * 0.5},${height * 0.16} ${width / 2},${height * 0.28} C${width * 0.5},${height * 0.16} ${width * 0.62},${height * 0.02} ${width * 0.76},${height * 0.14} C${width},${height * 0.34} ${width * 0.88},${height * 0.66} ${width / 2},${height * 0.92} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "lightning") {
      const d = `M${width * 0.56},0 L${width * 0.14},${height * 0.54} H${width * 0.46} L${width * 0.36},${height} L${width * 0.86},${height * 0.42} H${width * 0.52} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "cylinder") {
      const ry = Math.min(14, height * 0.16);
      const d = `M0,${ry} A${width / 2},${ry} 0 0,1 ${width},${ry} V${height - ry} A${width / 2},${ry} 0 0,1 0,${height - ry} Z M0,${ry} A${width / 2},${ry} 0 0,0 ${width},${ry}`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "braceLeft") {
      const d = `M${width * 0.75},2 C${width * 0.42},2 ${width * 0.48},${height * 0.46} ${width * 0.22},${height / 2} C${width * 0.48},${height * 0.54} ${width * 0.42},${height - 2} ${width * 0.75},${height - 2}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(2, strokeWidth) }];
    } else if (preset === "braceRight") {
      const d = `M${width * 0.25},2 C${width * 0.58},2 ${width * 0.52},${height * 0.46} ${width * 0.78},${height / 2} C${width * 0.52},${height * 0.54} ${width * 0.58},${height - 2} ${width * 0.25},${height - 2}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(2, strokeWidth) }];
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

    return ["div", mergeAttributes(HTMLAttributes, {
      "data-type": "shape",
      "data-shape-preset": preset,
      "data-shape-anchor": node.attrs.anchor, "data-shape-x": node.attrs.x, "data-shape-y": node.attrs.y,
      "data-shape-width": width, "data-shape-height": height,
      "data-shape-rotation": rotation === null ? null : Math.round(rotation * 60000),
      "data-shape-id": node.attrs.shapeId, "data-shape-fill": node.attrs.fillColor,
      "data-shape-stroke": node.attrs.strokeColor,
      "data-shape-stroke-width-emu": node.attrs.strokeWidthPx == null ? null : Math.round(node.attrs.strokeWidthPx * 9525),
      "data-shape-flip-h": node.attrs.flipH ? "1" : null, "data-shape-flip-v": node.attrs.flipV ? "1" : null,
      class: "ed-shape-node",
    }), [
      "http://www.w3.org/2000/svg svg", {
        width, height,
        viewBox: `0 0 ${width} ${height}`,
        style: `transform: ${[
          node.attrs.flipH ? "scale(-1, 1)" : "",
          node.attrs.flipV ? "scale(1, -1)" : "",
          rotation === null ? "" : `rotate(${rotation}deg)`,
        ].filter(Boolean).join(" ") || "none"}`,
      },
      graphic,
      ...(preset === "arrow" ? [["polygon", { points: `${width},${height / 2} ${width - 9},${height / 2 - 4} ${width - 9},${height / 2 + 4}`, fill: stroke }]] : []),
      ...(textSpec ? [textSpec] : []),
    ] as DOMOutputSpec];
  },
});
