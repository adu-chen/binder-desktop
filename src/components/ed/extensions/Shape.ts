import { Node, mergeAttributes } from "@tiptap/core";
import { shapeNodeView } from "./shapeHandles";
import type { DOMOutputSpec } from "@tiptap/pm/model";

export type ShapeStrokeDash = "solid" | "dashed" | "dotted";
export type ShapeAlign = "left" | "center" | "right";

export interface ShapeStylePreset {
  id: string;
  label: string;
  shortLabel: string;
  fillColor: string;
  strokeColor: string;
  strokeWidthPx: number;
  textColor: string;
  shadow: boolean;
}

export const SHAPE_STYLE_PRESETS: readonly ShapeStylePreset[] = [
  { id: "sky", label: "浅蓝默认", shortLabel: "浅蓝", fillColor: "#E0F2FE", strokeColor: "#0369A1", strokeWidthPx: 1.5, textColor: "#0F172A", shadow: false },
  { id: "navy", label: "深蓝强调", shortLabel: "深蓝", fillColor: "#156082", strokeColor: "#0E445D", strokeWidthPx: 1.5, textColor: "#FFFFFF", shadow: false },
  { id: "outline", label: "极简线框", shortLabel: "线框", fillColor: "none", strokeColor: "#334155", strokeWidthPx: 1.5, textColor: "#0F172A", shadow: false },
  { id: "emerald", label: "翠绿标注", shortLabel: "翠绿", fillColor: "#DCFCE7", strokeColor: "#15803D", strokeWidthPx: 1.5, textColor: "#14532D", shadow: false },
  { id: "amber", label: "暖橙高亮", shortLabel: "暖橙", fillColor: "#FEF3C7", strokeColor: "#D97706", strokeWidthPx: 1.5, textColor: "#78350F", shadow: false },
  { id: "violet", label: "紫韵卡片", shortLabel: "紫韵", fillColor: "#EDE9FE", strokeColor: "#7C3AED", strokeWidthPx: 1.5, textColor: "#4C1D95", shadow: true },
];

export const SHAPE_PRESET_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "rect", label: "矩形" },
  { value: "roundRect", label: "圆角矩形" },
  { value: "ellipse", label: "椭圆" },
  { value: "diamond", label: "菱形" },
  { value: "triangle", label: "三角形" },
  { value: "rightTriangle", label: "直角三角形" },
  { value: "parallelogram", label: "平行四边形" },
  { value: "trapezoid", label: "梯形" },
  { value: "pentagon", label: "五边形" },
  { value: "hexagon", label: "六边形" },
  { value: "star5", label: "五角星" },
  { value: "rightBlockArrow", label: "右粗箭头" },
  { value: "leftArrow", label: "左粗箭头" },
  { value: "upArrow", label: "上粗箭头" },
  { value: "downArrow", label: "下粗箭头" },
  { value: "arrow", label: "单向箭头线" },
  { value: "doubleArrow", label: "双向箭头线" },
  { value: "line", label: "直线" },
  { value: "dashedLine", label: "虚线" },
  { value: "callout", label: "标注框" },
  { value: "cloudCallout", label: "云朵标注" },
  { value: "flowTerminator", label: "流程起止" },
  { value: "flowDocument", label: "流程文档" },
  { value: "cylinder", label: "数据库圆柱" },
];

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
      strokeDash: { rendered: false, default: "solid" },
      shadow: { rendered: false, default: false },
      align: { rendered: false, default: "left" },
      text: { rendered: false, default: "" },
      textColor: { rendered: false, default: null },
      textSizePx: { rendered: false, default: 12 },
      textBold: { rendered: false, default: false },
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
        const dashRaw = attr("stroke-dash");
        const alignRaw = attr("align");
        return {
          preset: attr("preset") ?? "rect", anchor: attr("anchor") ?? "inline",
          x: number("x", 0), y: number("y", 0),
          width: number("width", 160), height: number("height", 90),
          rotation: attr("rotation") === null ? null : number("rotation", 0) / 60000,
          strokeWidthPx: attr("stroke-width-emu") === null ? null : number("stroke-width-emu", 0) / 9525,
          strokeDash: dashRaw === "dashed" || dashRaw === "dotted" ? dashRaw : "solid",
          shadow: attr("shadow") === "1",
          align: alignRaw === "center" || alignRaw === "right" ? alignRaw : "left",
          fillColor: attr("fill"), strokeColor: attr("stroke"), shapeId: attr("id"),
          text: attr("text") ?? el.textContent ?? "",
          textColor: attr("text-color"),
          textSizePx: attr("text-size") === null ? 12 : number("text-size", 12),
          textBold: attr("text-bold") === "1",
          flipH: attr("flip-h") === "1", flipV: attr("flip-v") === "1",
        };
      },
    }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const width = Number(node.attrs.width) || 160;
    const height = Number(node.attrs.height) || 90;
    const rawFill = node.attrs.fillColor;
    const fill = rawFill === "none" ? "none" : `#${String(rawFill ?? "E0F2FE").replace(/^#/, "")}`;
    const rawStrokeW = node.attrs.strokeWidthPx;
    const strokeWidth = rawStrokeW === null || rawStrokeW === undefined ? 1 : Math.max(0, Number(rawStrokeW));
    const stroke = strokeWidth === 0 ? "none" : `#${String(node.attrs.strokeColor ?? "0369A1").replace(/^#/, "")}`;
    const strokeDash: ShapeStrokeDash =
      node.attrs.strokeDash === "dashed" || node.attrs.strokeDash === "dotted" ? node.attrs.strokeDash : "solid";
    const dashArray = strokeDash === "dashed" ? "6 4" : strokeDash === "dotted" ? "2 3" : undefined;
    const shadow = Boolean(node.attrs.shadow);
    const align: ShapeAlign =
      node.attrs.align === "center" || node.attrs.align === "right" ? node.attrs.align : "left";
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
    } else if (preset === "star4" || preset === "star5" || preset === "star6" || preset === "star8") {
      const spikes = preset === "star4" ? 4 : preset === "star5" ? 5 : preset === "star6" ? 6 : 8;
      const rx = width / 2;
      const ry = height / 2;
      const pts = Array.from({ length: spikes * 2 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / spikes;
        const rScale = i % 2 === 0 ? 1 : preset === "star4" ? 0.36 : 0.44;
        return `${(rx + rx * rScale * Math.cos(a)).toFixed(1)},${(ry + ry * rScale * Math.sin(a)).toFixed(1)}`;
      }).join(" ");
      graphic = ["polygon", { points: pts, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "snipRect") {
      const c = Math.min(18, width * 0.16, height * 0.24);
      const d = `M${c},0 H${width - c} L${width},${c} V${height - c} L${width - c},${height} H${c} L0,${height - c} V${c} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "ring") {
      const cx = width / 2, cy = height / 2;
      const rx = width / 2, ry = height / 2;
      const irx = rx * 0.56, iry = ry * 0.56;
      const d =
        `M${cx},${cy - ry} A${rx},${ry} 0 1,0 ${cx},${cy + ry} A${rx},${ry} 0 1,0 ${cx},${cy - ry} Z ` +
        `M${cx},${cy - iry} A${irx},${iry} 0 1,1 ${cx},${cy + iry} A${irx},${iry} 0 1,1 ${cx},${cy - iry} Z`;
      graphic = ["path", { d, fill, "fill-rule": "evenodd", stroke, "stroke-width": strokeWidth }];
    } else if (preset === "arc") {
      const d = `M${width * 0.1},${height * 0.85} A${width * 0.45},${height * 0.72} 0 0,1 ${width * 0.9},${height * 0.85}`;
      graphic = ["path", { d, fill: "none", stroke, "stroke-width": Math.max(2, strokeWidth), "stroke-linecap": "round" }];
    } else if (preset === "cube") {
      const dx = Math.min(22, width * 0.18), dy = Math.min(18, height * 0.22);
      const d =
        `M0,${dy} H${width - dx} V${height} H0 Z ` +
        `M0,${dy} L${dx},0 H${width} L${width - dx},${dy} Z ` +
        `M${width - dx},${dy} L${width},0 V${height - dy} L${width - dx},${height} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "dottedLine") {
      graphic = ["line", {
        x1: 0, y1: height / 2, x2: width, y2: height / 2,
        stroke, "stroke-width": Math.max(1.8, strokeWidth),
        "stroke-dasharray": "2 4",
      }];
    } else if (preset === "leftRightBlockArrow") {
      const shaftH = height * 0.36;
      const headW = Math.min(width * 0.26, 36);
      const y1 = (height - shaftH) / 2;
      const y2 = (height + shaftH) / 2;
      const d = `M0,${height / 2} L${headW},0 V${y1} H${width - headW} V0 L${width},${height / 2} L${width - headW},${height} V${y2} H${headW} V${height} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "chevron") {
      const tip = Math.min(26, width * 0.22);
      const d = `M0,0 H${width - tip} L${width},${height / 2} L${width - tip},${height} H0 L${tip},${height / 2} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "curvedArrow") {
      const d = `M${width * 0.08},${height * 0.8} C${width * 0.08},${height * 0.15} ${width * 0.72},${height * 0.15} ${width * 0.84},${height * 0.62}`;
      const ah = `M${width * 0.72},${height * 0.56} L${width * 0.86},${height * 0.72} L${width * 0.94},${height * 0.48}`;
      graphic = ["path", { d: `${d} ${ah}`, fill: "none", stroke, "stroke-width": Math.max(2, strokeWidth), "stroke-linecap": "round", "stroke-linejoin": "round" }];
    } else if (preset === "flowSubprocess") {
      const inset = Math.min(18, width * 0.12);
      const d = `M0,0 H${width} V${height} H0 Z M${inset},0 V${height} M${width - inset},0 V${height}`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "flowManualInput") {
      const drop = Math.min(20, height * 0.26);
      const d = `M0,${drop} L${width},0 V${height} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "flowDelay") {
      const r = height / 2;
      const bodyW = Math.max(width - r, width * 0.55);
      const d = `M0,0 H${bodyW} A${width - bodyW},${r} 0 0,1 ${bodyW},${height} H0 Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "ribbonBanner") {
      const fold = Math.min(20, width * 0.14);
      const notch = Math.min(14, height * 0.2);
      const d = `M0,${notch} L${fold},${height / 2} L0,${height - notch} H${width} L${width - fold},${height / 2} L${width},${notch} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
    } else if (preset === "moon") {
      const d = `M${width * 0.68},${height * 0.06} A${width * 0.44},${height * 0.44} 0 1,0 ${width * 0.68},${height * 0.94} A${width * 0.32},${height * 0.38} 0 1,1 ${width * 0.68},${height * 0.06} Z`;
      graphic = ["path", { d, fill, stroke, "stroke-width": strokeWidth }];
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

    if (dashArray && Array.isArray(graphic) && typeof graphic[1] === "object" && graphic[1] !== null && !("stroke-dasharray" in graphic[1])) {
      graphic = [graphic[0], { ...(graphic[1] as Record<string, unknown>), "stroke-dasharray": dashArray }, ...graphic.slice(2)] as DOMOutputSpec;
    }

    const label = String(node.attrs.text ?? "");
    const textColor = `#${String(node.attrs.textColor ?? "0F172A").replace(/^#/, "")}`;
    const textSizePx = Math.max(8, Math.min(48, Number(node.attrs.textSizePx ?? 12) || 12));
    const textBold = Boolean(node.attrs.textBold);
    const lines = label ? label.split("\n") : [];
    const lineHeight = textSizePx * 1.3;
    const startY = height / 2 - ((lines.length - 1) * lineHeight) / 2;
    const textSpec: DOMOutputSpec | null = lines.length > 0
      ? [
        "text",
        {
          x: width / 2,
          y: startY,
          "text-anchor": "middle",
          "dominant-baseline": "middle",
          "font-size": textSizePx,
          "font-weight": textBold ? "700" : "400",
          fill: textColor,
        },
        ...(lines.length === 1
          ? [lines[0]]
          : lines.map((ln, idx): DOMOutputSpec => [
            "tspan",
            { x: width / 2, dy: idx === 0 ? 0 : lineHeight },
            ln || " ",
          ])),
      ]
      : null;

    const svgStyleParts: string[] = [];
    const transformStr = [
      node.attrs.flipH ? "scale(-1, 1)" : "",
      node.attrs.flipV ? "scale(1, -1)" : "",
      rotation === null ? "" : `rotate(${rotation}deg)`,
    ].filter(Boolean).join(" ") || "none";
    svgStyleParts.push(`transform: ${transformStr}`);
    if (shadow) svgStyleParts.push("filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.22))");

    return ["div", mergeAttributes(HTMLAttributes, {
      "data-type": "shape",
      "data-shape-preset": preset,
      "data-shape-anchor": node.attrs.anchor, "data-shape-x": node.attrs.x, "data-shape-y": node.attrs.y,
      "data-shape-width": width, "data-shape-height": height,
      "data-shape-rotation": rotation === null ? null : Math.round(rotation * 60000),
      "data-shape-id": node.attrs.shapeId, "data-shape-fill": node.attrs.fillColor,
      "data-shape-stroke": node.attrs.strokeColor,
      "data-shape-stroke-width-emu": node.attrs.strokeWidthPx == null ? null : Math.round(node.attrs.strokeWidthPx * 9525),
      "data-shape-stroke-dash": strokeDash !== "solid" ? strokeDash : null,
      "data-shape-shadow": shadow ? "1" : null,
      "data-shape-align": align !== "left" ? align : null,
      "data-shape-text": label || null,
      "data-shape-text-color": node.attrs.textColor || null,
      "data-shape-text-size": textSizePx !== 12 ? String(textSizePx) : null,
      "data-shape-text-bold": textBold ? "1" : null,
      "data-shape-flip-h": node.attrs.flipH ? "1" : null, "data-shape-flip-v": node.attrs.flipV ? "1" : null,
      class: "ed-shape-node",
    }), [
      "http://www.w3.org/2000/svg svg", {
        width, height,
        viewBox: `0 0 ${width} ${height}`,
        style: svgStyleParts.join("; "),
      },
      graphic,
      ...(preset === "arrow" ? [["polygon", { points: `${width},${height / 2} ${width - 9},${height / 2 - 4} ${width - 9},${height / 2 + 4}`, fill: stroke }]] : []),
      ...(textSpec ? [textSpec] : []),
    ] as DOMOutputSpec];
  },
});
