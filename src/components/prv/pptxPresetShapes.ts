/**
 * OOXML 预设几何形状 (`<a:prstGeom prst="...">`) → 归一化 SVG Path 生成器（0..1000 坐标系）。
 * 供前端 PPTX 只读预览合成器渲染各种常见 PowerPoint 自选图形、箭头、流程图、星形与标注框。
 *
 * 覆盖范围：ECMA-376 ST_ShapeType 的 187 个预设中的绝大部分（见 `OOXML_PRESET_SHAPES` 与
 * `coveredPresetShapeNames()`）。未实现的预设（动作按钮、箭头标注框、左-right ribbon、半框、
 * 角标签等）以及任何未知 prst 仍返回矩形兜底，保证渲染永不空白。
 *
 * 说明：全部路径都绘制在 0..1000 归一化坐标中，由外层 SVG 的
 * `preserveAspectRatio="none"` 拉伸到元素框；圆角 / 箭头头部尺寸乘短边比例
 * (`rxScale` / `ryScale`) 以避免拉伸后失真。复杂形状（云、齿轮、环形箭头、卷轴等）
 * 为几何近似，不追求与 PowerPoint 逐像素一致。
 */

export interface PresetShapePath {
  /** ViewBox 固定为 0 0 1000 1000，外层 SVG 使用 preserveAspectRatio="none" 拉伸至元素框 */
  d: string;
  /** 是否为开放路径（如直线/连接线，不闭合填充） */
  open?: boolean;
}

/** ECMA-376 §ST_ShapeType 的 187 个预设几何名（`a:prstGeom@prst` 的合法取值） */
export const OOXML_PRESET_SHAPES: readonly string[] = [
  "line",
  "lineInv",
  "triangle",
  "rtTriangle",
  "rect",
  "diamond",
  "parallelogram",
  "trapezoid",
  "nonIsoscelesTrapezoid",
  "pentagon",
  "hexagon",
  "heptagon",
  "octagon",
  "decagon",
  "dodecagon",
  "star4",
  "star5",
  "star6",
  "star7",
  "star8",
  "star10",
  "star12",
  "star16",
  "star24",
  "star32",
  "roundRect",
  "round1Rect",
  "round2SameRect",
  "round2DiagRect",
  "snipRoundRect",
  "snip1Rect",
  "snip2SameRect",
  "snip2DiagRect",
  "plaque",
  "ellipse",
  "teardrop",
  "homePlate",
  "chevron",
  "pieWedge",
  "pie",
  "blockArc",
  "donut",
  "noSmoking",
  "rightArrow",
  "leftArrow",
  "upArrow",
  "downArrow",
  "stripedRightArrow",
  "notchedRightArrow",
  "bentUpArrow",
  "leftRightArrow",
  "upDownArrow",
  "leftUpArrow",
  "leftRightUpArrow",
  "quadArrow",
  "leftArrowCallout",
  "rightArrowCallout",
  "upArrowCallout",
  "downArrowCallout",
  "leftRightArrowCallout",
  "upDownArrowCallout",
  "quadArrowCallout",
  "bentArrow",
  "uturnArrow",
  "circularArrow",
  "leftCircularArrow",
  "leftRightCircularArrow",
  "curvedRightArrow",
  "curvedLeftArrow",
  "curvedUpArrow",
  "curvedDownArrow",
  "swooshArrow",
  "cube",
  "can",
  "lightningBolt",
  "heart",
  "sun",
  "moon",
  "smileyFace",
  "irregularSeal1",
  "irregularSeal2",
  "foldedCorner",
  "bevel",
  "frame",
  "halfFrame",
  "corner",
  "diagStripe",
  "chord",
  "arc",
  "leftBracket",
  "rightBracket",
  "leftBrace",
  "rightBrace",
  "bracketPair",
  "bracePair",
  "straightConnector1",
  "bentConnector2",
  "bentConnector3",
  "bentConnector4",
  "bentConnector5",
  "curvedConnector2",
  "curvedConnector3",
  "curvedConnector4",
  "curvedConnector5",
  "callout1",
  "callout2",
  "callout3",
  "accentCallout1",
  "accentCallout2",
  "accentCallout3",
  "borderCallout1",
  "borderCallout2",
  "borderCallout3",
  "accentBorderCallout1",
  "accentBorderCallout2",
  "accentBorderCallout3",
  "wedgeRectCallout",
  "wedgeRoundRectCallout",
  "wedgeEllipseCallout",
  "cloudCallout",
  "cloud",
  "ribbon",
  "ribbon2",
  "ellipseRibbon",
  "ellipseRibbon2",
  "leftRightRibbon",
  "verticalScroll",
  "horizontalScroll",
  "wave",
  "doubleWave",
  "plus",
  "flowChartProcess",
  "flowChartDecision",
  "flowChartInputOutput",
  "flowChartPredefinedProcess",
  "flowChartInternalStorage",
  "flowChartDocument",
  "flowChartMultidocument",
  "flowChartTerminator",
  "flowChartPreparation",
  "flowChartManualInput",
  "flowChartManualOperation",
  "flowChartConnector",
  "flowChartPunchedCard",
  "flowChartPunchedTape",
  "flowChartSummingJunction",
  "flowChartOr",
  "flowChartCollate",
  "flowChartSort",
  "flowChartExtract",
  "flowChartMerge",
  "flowChartOfflineStorage",
  "flowChartOnlineStorage",
  "flowChartMagneticTape",
  "flowChartMagneticDisk",
  "flowChartMagneticDrum",
  "flowChartDisplay",
  "flowChartDelay",
  "flowChartAlternateProcess",
  "flowChartOffpageConnector",
  "actionButtonBlank",
  "actionButtonHome",
  "actionButtonHelp",
  "actionButtonInformation",
  "actionButtonForwardNext",
  "actionButtonBackPrevious",
  "actionButtonEnd",
  "actionButtonBeginning",
  "actionButtonReturn",
  "actionButtonDocument",
  "actionButtonSound",
  "actionButtonMovie",
  "gear6",
  "gear9",
  "funnel",
  "mathPlus",
  "mathMinus",
  "mathMultiply",
  "mathDivide",
  "mathEqual",
  "mathNotEqual",
  "cornerTabs",
  "squareTabs",
  "plaqueTabs",
  "chartX",
  "chartStar",
  "chartPlus",
];

/** 归一化坐标系边长（0..1000） */
const U = 1000;

/** 矩形兜底路径：保留给真正未知 / 未实现的 prst。 */
const RECT_PATH = `M 0 0 L ${U} 0 L ${U} ${U} L 0 ${U} Z`;

interface ShapeContext {
  adjust: Record<string, number>;
  w: number;
  h: number;
  /** 短边 / 宽、短边 / 高：让圆角、箭头头部在非等比拉伸后仍接近视觉正确 */
  rxScale: number;
  ryScale: number;
}

type Builder = (ctx: ShapeContext) => PresetShapePath;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 控制小数位，避免超长 path 膨胀。 */
function n(v: number): number {
  return Math.round(v * 10) / 10;
}

type Point = [number, number];

function pts(points: readonly Point[]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${n(x)} ${n(y)}`).join(" ");
}

function poly(points: readonly Point[]): string {
  return `${pts(points)} Z`;
}

function ellipsePath(): string {
  return `M 500 0 A 500 500 0 1 1 500 1000 A 500 500 0 1 1 500 0 Z`;
}

function circlePath(cx: number, cy: number, r: number, clockwise = true): string {
  const s = clockwise ? 1 : 0;
  return `M ${n(cx + r)} ${n(cy)} A ${n(r)} ${n(r)} 0 1 ${s} ${n(cx - r)} ${n(cy)} A ${n(r)} ${n(r)} 0 1 ${s} ${n(cx + r)} ${n(cy)} Z`;
}

function roundedRectPath(ctx: ShapeContext, adjKey = "adj", fallback = 16667): string {
  const f = clamp(adj(ctx, adjKey, fallback), 0, 0.5);
  const rx = Math.round(f * U * ctx.rxScale);
  const ry = Math.round(f * U * ctx.ryScale);
  return (
    `M ${rx} 0 L ${U - rx} 0 ` +
    `A ${rx} ${ry} 0 0 1 ${U} ${ry} ` +
    `L ${U} ${U - ry} ` +
    `A ${rx} ${ry} 0 0 1 ${U - rx} ${U} ` +
    `L ${rx} ${U} ` +
    `A ${rx} ${ry} 0 0 1 0 ${U - ry} ` +
    `L 0 ${ry} ` +
    `A ${rx} ${ry} 0 0 1 ${rx} 0 Z`
  );
}

function regularPolygonPath(sides: number, startAngleDeg = -90): string {
  const points: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const rad = ((startAngleDeg + (i * 360) / sides) * Math.PI) / 180;
    points.push([500 + 500 * Math.cos(rad), 500 + 500 * Math.sin(rad)]);
  }
  return poly(points);
}

function starPath(points: number, innerRatio = 0.382): string {
  const list: Point[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? 500 : 500 * innerRatio;
    const rad = ((-90 + (i * 360) / total) * Math.PI) / 180;
    list.push([500 + r * Math.cos(rad), 500 + r * Math.sin(rad)]);
  }
  return poly(list);
}

/** <a:avLst> 调整值（1/100000）→ 0..1 比例。 */
function adj(ctx: ShapeContext, key: string, fallback: number): number {
  return clamp((ctx.adjust[key] ?? fallback) / 100000, 0, 1);
}

function polar(cx: number, cy: number, rx: number, ry: number, deg: number): Point {
  const rad = (deg * Math.PI) / 180;
  return [cx + rx * Math.cos(rad), cy + ry * Math.sin(rad)];
}

/** 顺时针（屏幕坐标）圆弧段：起点 a0 到 a1（角度，12 点 = -90）。 */
function arcSegment(cx: number, cy: number, r: number, fromDeg: number, toDeg: number, clockwise: boolean): string {
  const [x0, y0] = polar(cx, cy, r, r, fromDeg);
  const [x1, y1] = polar(cx, cy, r, r, toDeg);
  const sweep = clockwise ? 1 : 0;
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${n(x0)} ${n(y0)} A ${n(r)} ${n(r)} 0 ${large} ${sweep} ${n(x1)} ${n(y1)}`;
}

type PathOp =
  | { op: "M"; x: number; y: number }
  | { op: "L"; x: number; y: number }
  | { op: "C"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: "Z" };

function opsPath(ops: readonly PathOp[], map?: (x: number, y: number) => Point): string {
  const at = (x: number, y: number): string => {
    const [mx, my] = map ? map(x, y) : [x, y];
    return `${n(mx)} ${n(my)}`;
  };
  return ops
    .map((o) => {
      if (o.op === "Z") return "Z";
      if (o.op === "C") {
        return `C ${at(o.x1, o.y1)} ${at(o.x2, o.y2)} ${at(o.x, o.y)}`;
      }
      return `${o.op} ${at(o.x, o.y)}`;
    })
    .join(" ");
}

const mirrorX = (x: number, y: number): Point => [U - x, y];
const rotateCW = (x: number, y: number): Point => [U - y, x];
const rotateCCW = (x: number, y: number): Point => [y, U - x];

/** 加号 / 十字：a = 臂宽的一半。 */
function plusPolygon(a: number): Point[] {
  return [
    [500 - a, 0],
    [500 + a, 0],
    [500 + a, 500 - a],
    [U, 500 - a],
    [U, 500 + a],
    [500 + a, 500 + a],
    [500 + a, U],
    [500 - a, U],
    [500 - a, 500 + a],
    [0, 500 + a],
    [0, 500 - a],
    [500 - a, 500 - a],
  ];
}

// ── 箭头族 ───────────────────────────────────────────────────────────

function rightShaftArrow(ctx: ShapeContext, notch: boolean, stripes: boolean): PresetShapePath {
  const half = clamp(adj(ctx, "adj1", 50000) * 500, 80, 480);
  const headLen = clamp(adj(ctx, "adj2", 50000) * U * ctx.rxScale, 150, 750);
  const hx = U - headLen;
  const top = 500 - half;
  const bot = 500 + half;
  let d =
    `M 0 ${n(top)} L ${n(hx)} ${n(top)} L ${n(hx)} 0 L ${U} 500 L ${n(hx)} ${U} ` +
    `L ${n(hx)} ${n(bot)} L 0 ${n(bot)}`;
  if (notch) {
    d += ` L ${n(Math.min(180, hx * 0.4))} 500 Z`;
  } else {
    d += " Z";
  }
  if (stripes && hx > 320) {
    // 反向绕制的矩形子路径 = 镂空条纹（nonzero 填充规则下的洞）
    for (const x of [hx * 0.18, hx * 0.5]) {
      const x0 = Math.round(x);
      const x1 = x0 + Math.max(36, Math.round(hx * 0.07));
      d += ` M ${x0} ${n(top + 40)} L ${x0} ${n(bot - 40)} L ${x1} ${n(bot - 40)} L ${x1} ${n(top + 40)} Z`;
    }
  }
  return { d };
}

function verticalShaftArrow(ctx: ShapeContext, up: boolean): PresetShapePath {
  const half = clamp(adj(ctx, "adj1", 50000) * 500, 80, 480);
  const headLen = clamp(adj(ctx, "adj2", 50000) * U * ctx.ryScale, 150, 750);
  const left = 500 - half;
  const right = 500 + half;
  if (up) {
    return {
      d:
        `M 500 0 L ${U} ${n(headLen)} L ${n(right)} ${n(headLen)} L ${n(right)} ${U} ` +
        `L ${n(left)} ${U} L ${n(left)} ${n(headLen)} L 0 ${n(headLen)} Z`,
    };
  }
  const hy = U - headLen;
  return {
    d:
      `M ${n(left)} 0 L ${n(right)} 0 L ${n(right)} ${n(hy)} L ${U} ${n(hy)} ` +
      `L 500 ${U} L 0 ${n(hy)} L ${n(left)} ${n(hy)} Z`,
  };
}

// 弯曲箭头底座：朝右（头部在右侧），其它方向用镜像 / 旋转派生
const CURVED_RIGHT_ARROW_OPS: readonly PathOp[] = [
  { op: "M", x: 0, y: 1000 },
  { op: "C", x1: 20, y1: 520, x2: 260, y2: 300, x: 700, y: 300 },
  { op: "L", x: 700, y: 100 },
  { op: "L", x: 1000, y: 300 },
  { op: "L", x: 700, y: 500 },
  { op: "C", x1: 420, y1: 500, x2: 300, y2: 700, x: 300, y: 1000 },
  { op: "Z" },
];

// ── 括号 / 花括号（填充带）────────────────────────────────────────────

const LEFT_BRACE_OPS: readonly PathOp[] = [
  { op: "M", x: 1000, y: 0 },
  { op: "C", x1: 600, y1: 0, x2: 560, y2: 160, x: 560, y: 340 },
  { op: "C", x1: 560, y1: 430, x2: 520, y2: 470, x: 420, y: 500 },
  { op: "C", x1: 520, y1: 530, x2: 560, y2: 570, x: 560, y: 660 },
  { op: "C", x1: 560, y1: 840, x2: 600, y2: 1000, x: 1000, y: 1000 },
  { op: "L", x: 910, y: 1000 },
  { op: "C", x1: 620, y1: 1000, x2: 640, y2: 840, x: 640, y: 660 },
  { op: "C", x1: 640, y1: 570, x2: 600, y2: 530, x: 500, y: 500 },
  { op: "C", x1: 600, y1: 470, x2: 640, y2: 430, x: 640, y: 340 },
  { op: "C", x1: 640, y1: 160, x2: 620, y2: 0, x: 910, y: 0 },
  { op: "Z" },
];

const LEFT_BRACKET_PATH =
  `M ${U} 0 L 250 0 L 250 ${U} L ${U} ${U} L ${U} 850 L 400 850 L 400 150 L ${U} 150 Z`;

// ── 环形箭头 ─────────────────────────────────────────────────────────

function ringArrowPath(direction: "cw" | "ccw", headAtStart: boolean, headAtEnd: boolean): string {
  const cx = 500;
  const cy = 500;
  const ro = 380;
  const ri = 240;
  const start = -90;
  const sweep = 280;
  const end = direction === "ccw" ? start - sweep : start + sweep;
  const [ox0, oy0] = polar(cx, cy, ro, ro, start);
  const [ox1, oy1] = polar(cx, cy, ro, ro, end);
  const [ix1, iy1] = polar(cx, cy, ri, ri, end);
  const [ix0, iy0] = polar(cx, cy, ri, ri, start);
  const outerSweep = direction === "ccw" ? 0 : 1;
  const innerSweep = direction === "ccw" ? 1 : 0;
  let d =
    `M ${n(ox0)} ${n(oy0)} A ${ro} ${ro} 0 1 ${outerSweep} ${n(ox1)} ${n(oy1)} ` +
    `L ${n(ix1)} ${n(iy1)} A ${ri} ${ri} 0 1 ${innerSweep} ${n(ix0)} ${n(iy0)} Z`;

  const head = (angleDeg: number, forward: boolean): string => {
    const rad = (angleDeg * Math.PI) / 180;
    const tangent: Point =
      direction === "cw" ? [-Math.sin(rad), Math.cos(rad)] : [Math.sin(rad), -Math.cos(rad)];
    const dir: Point = forward ? tangent : [-tangent[0], -tangent[1]];
    const radial: Point = [Math.cos(rad), Math.sin(rad)];
    const [px, py] = polar(cx, cy, ro, ro, angleDeg);
    const hw = 120;
    const len = 150;
    const b1: Point = [px + radial[0] * hw, py + radial[1] * hw];
    const b2: Point = [px - radial[0] * hw, py - radial[1] * hw];
    const tip: Point = [px + dir[0] * len, py + dir[1] * len];
    return poly([b1, tip, b2]);
  };

  if (headAtStart) d += ` ${head(start, false)}`;
  if (headAtEnd) d += ` ${head(end, true)}`;
  return d;
}

// ── 常用基础形 ───────────────────────────────────────────────────────

const CLOUD_PATH =
  "M 170 860 C 60 860 0 780 0 680 C 0 580 70 500 170 480 " +
  "C 180 290 330 140 510 140 C 680 140 820 260 850 420 " +
  "C 940 430 1000 500 1000 590 C 1000 720 900 830 780 860 " +
  "C 620 900 330 900 170 860 Z";

function calloutBoxPath(ctx: ShapeContext, kind: "rect" | "round" | "ellipse"): string {
  if (kind === "ellipse") {
    return (
      "M 500 0 A 500 400 0 1 1 500 800 A 500 400 0 1 1 500 0 Z " +
      "M 430 770 L 240 1000 L 320 750 Z"
    );
  }
  if (kind === "round") {
    const rx = Math.round(clamp(adj(ctx, "adj", 16667), 0, 0.5) * U * ctx.rxScale);
    const ry = Math.round(clamp(adj(ctx, "adj", 16667), 0, 0.5) * U * ctx.ryScale);
    return (
      `M ${rx} 0 L ${U - rx} 0 A ${rx} ${ry} 0 0 1 ${U} ${ry} ` +
      `L ${U} ${820 - ry} A ${rx} ${ry} 0 0 1 ${U - rx} 820 ` +
      `L 420 820 L 240 1000 L 280 820 L ${rx} 820 ` +
      `A ${rx} ${ry} 0 0 1 0 ${820 - ry} L 0 ${ry} A ${rx} ${ry} 0 0 1 ${rx} 0 Z`
    );
  }
  return "M 0 0 L 1000 0 L 1000 820 L 420 820 L 240 1000 L 280 820 L 0 820 Z";
}

function sealPath(radii: readonly number[], offsetDeg = 0): string {
  const list: Point[] = radii.map((r, i) => {
    const deg = offsetDeg + (i * 360) / radii.length;
    return polar(500, 500, r * 480, r * 480, deg);
  });
  return poly(list);
}

/** 齿数（gear6 / gear9）：外圈齿顶 + 内圈齿谷的多边形近似。 */
function gearPath(teeth: number): string {
  const list: Point[] = [];
  const step = 360 / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = -90 + i * step;
    list.push(polar(500, 500, 480, 480, a0));
    list.push(polar(500, 500, 480, 480, a0 + step * 0.34));
    list.push(polar(500, 500, 360, 360, a0 + step * 0.44));
    list.push(polar(500, 500, 360, 360, a0 + step * 0.72));
  }
  return poly(list);
}

function sunPath(): string {
  const parts: string[] = [circlePath(500, 500, 240)];
  for (let i = 0; i < 12; i++) {
    const angle = i * 30 - 90;
    const tip = polar(500, 500, 480, 480, angle);
    const b1 = polar(500, 500, 235, 235, angle - 9);
    const b2 = polar(500, 500, 235, 235, angle + 9);
    parts.push(poly([b1, tip, b2]));
  }
  return parts.join(" ");
}

const LIGHTNING_BOLT_PATH = poly([
  [847, 0],
  [444, 504],
  [714, 504],
  [558, 1000],
  [1000, 421],
  [722, 421],
]);

const PLANE_IRREGULAR_SEAL_1 = sealPath([1, 0.55, 0.92, 0.5, 0.85, 0.6, 1, 0.5, 0.9, 0.55, 0.8, 0.62]);
const PLANE_IRREGULAR_SEAL_2 = sealPath([0.92, 0.6, 1, 0.52, 0.84, 0.62, 0.95, 0.5, 1, 0.58, 0.86, 0.66], 15);

// ── 构建器注册表 ─────────────────────────────────────────────────────

const BUILDERS: Record<string, Builder> = {
  // 基础几何
  rect: () => ({ d: RECT_PATH }),
  roundRect: (c) => ({ d: roundedRectPath(c) }),
  ellipse: () => ({ d: ellipsePath() }),
  triangle: (c) => {
    const apex = clamp(adj(c, "adj", 50000) * U, 0, U);
    return { d: `M ${n(apex)} 0 L ${U} ${U} L 0 ${U} Z` };
  },
  rtTriangle: () => ({ d: `M 0 0 L ${U} ${U} L 0 ${U} Z` }),
  diamond: () => ({ d: `M 500 0 L ${U} 500 L 500 ${U} L 0 500 Z` }),
  parallelogram: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 500);
    return { d: `M ${n(off)} 0 L ${U} 0 L ${n(U - off)} ${U} L 0 ${U} Z` };
  },
  trapezoid: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 480);
    return { d: `M ${n(off)} 0 L ${n(U - off)} 0 L ${U} ${U} L 0 ${U} Z` };
  },
  nonIsoscelesTrapezoid: (c) => {
    const left = clamp(adj(c, "adj1", 25000) * U * c.rxScale, 0, 480);
    const right = clamp(adj(c, "adj2", 25000) * U * c.rxScale, 0, 480);
    return { d: `M ${n(left)} 0 L ${n(U - right)} 0 L ${U} ${U} L 0 ${U} Z` };
  },
  pentagon: () => ({ d: regularPolygonPath(5) }),
  hexagon: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 480);
    return {
      d: `M ${n(off)} 0 L ${n(U - off)} 0 L ${U} 500 L ${n(U - off)} ${U} L ${n(off)} ${U} L 0 500 Z`,
    };
  },
  heptagon: () => ({ d: regularPolygonPath(7) }),
  octagon: (c) => {
    const off = clamp(adj(c, "adj", 29289) * U, 0, 480);
    return {
      d:
        `M ${n(off)} 0 L ${n(U - off)} 0 L ${U} ${n(off)} L ${U} ${n(U - off)} ` +
        `L ${n(U - off)} ${U} L ${n(off)} ${U} L 0 ${n(U - off)} L 0 ${n(off)} Z`,
    };
  },
  decagon: () => ({ d: regularPolygonPath(10) }),
  dodecagon: () => ({ d: regularPolygonPath(12) }),
  plaque: (c) => ({ d: roundedRectPath(c, "adj", 16667) }),

  // 星形 / 爆炸形
  star4: () => ({ d: starPath(4, 0.35) }),
  star5: () => ({ d: starPath(5, 0.382) }),
  star6: () => ({ d: starPath(6, 0.5) }),
  star7: () => ({ d: starPath(7, 0.55) }),
  star8: () => ({ d: starPath(8, 0.42) }),
  star10: () => ({ d: starPath(10, 0.45) }),
  star12: () => ({ d: starPath(12, 0.48) }),
  star16: () => ({ d: starPath(16, 0.5) }),
  star24: () => ({ d: starPath(24, 0.58) }),
  star32: () => ({ d: starPath(32, 0.6) }),
  irregularSeal1: () => ({ d: PLANE_IRREGULAR_SEAL_1 }),
  irregularSeal2: () => ({ d: PLANE_IRREGULAR_SEAL_2 }),

  // 圆角 / 剪角矩形
  round1Rect: (c) => {
    const rx = clamp(adj(c, "adj", 16667), 0, 0.5) * U * c.rxScale;
    const ry = clamp(adj(c, "adj", 16667), 0, 0.5) * U * c.ryScale;
    return {
      d:
        `M 0 0 L ${n(U - rx)} 0 A ${n(rx)} ${n(ry)} 0 0 1 ${U} ${n(ry)} ` +
        `L ${U} ${U} L 0 ${U} Z`,
    };
  },
  round2SameRect: (c) => {
    const rx = clamp(adj(c, "adj1", 16667), 0, 0.5) * U * c.rxScale;
    const ry = clamp(adj(c, "adj1", 16667), 0, 0.5) * U * c.ryScale;
    return {
      d:
        `M ${n(rx)} 0 L ${n(U - rx)} 0 A ${n(rx)} ${n(ry)} 0 0 1 ${U} ${n(ry)} ` +
        `L ${U} ${U} L 0 ${U} L 0 ${n(ry)} A ${n(rx)} ${n(ry)} 0 0 1 ${n(rx)} 0 Z`,
    };
  },
  round2DiagRect: (c) => {
    const rx = clamp(adj(c, "adj1", 16667), 0, 0.5) * U * c.rxScale;
    const ry = clamp(adj(c, "adj1", 16667), 0, 0.5) * U * c.ryScale;
    return {
      d:
        `M ${n(rx)} 0 L ${U} 0 L ${U} ${n(U - ry)} ` +
        `A ${n(rx)} ${n(ry)} 0 0 1 ${n(U - rx)} ${U} ` +
        `L 0 ${U} L 0 ${n(ry)} A ${n(rx)} ${n(ry)} 0 0 1 ${n(rx)} 0 Z`,
    };
  },
  snipRoundRect: (c) => {
    const s = clamp(adj(c, "adj1", 16667), 0, 0.48) * U * c.rxScale;
    const rx = clamp(adj(c, "adj2", 16667), 0, 0.48) * U * c.rxScale;
    const ry = clamp(adj(c, "adj2", 16667), 0, 0.48) * U * c.ryScale;
    return {
      d:
        `M 0 0 L ${n(U - rx)} 0 A ${n(rx)} ${n(ry)} 0 0 1 ${U} ${n(ry)} ` +
        `L ${U} ${U} L 0 ${U} L 0 ${n(s)} Z`,
    };
  },
  snip1Rect: (c) => {
    const s = clamp(adj(c, "adj", 16667), 0, 0.5) * U;
    return { d: `M 0 0 L ${n(U - s)} 0 L ${U} ${n(s)} L ${U} ${U} L 0 ${U} Z` };
  },
  snip2SameRect: (c) => {
    const s = clamp(adj(c, "adj1", 16667), 0, 0.48) * U;
    return { d: `M ${n(s)} 0 L ${n(U - s)} 0 L ${U} ${n(s)} L ${U} ${U} L 0 ${U} L 0 ${n(s)} Z` };
  },
  snip2DiagRect: (c) => {
    const s = clamp(adj(c, "adj1", 16667), 0, 0.48) * U;
    return {
      d: `M ${n(s)} 0 L ${U} 0 L ${U} ${n(U - s)} L ${n(U - s)} ${U} L 0 ${U} L 0 ${n(s)} Z`,
    };
  },

  // 特殊基础形
  teardrop: () => ({
    d:
      "M 1000 0 Q 700 120 450 100 A 450 450 0 1 0 900 550 Q 780 380 1000 0 Z",
  }),
  heart: () => ({
    d:
      "M 500 880 C 200 680 0 460 0 260 C 0 100 130 0 280 0 " +
      "C 390 0 460 60 500 150 C 540 60 610 0 720 0 " +
      "C 870 0 1000 100 1000 260 C 1000 460 800 680 500 880 Z",
  }),
  smileyFace: () => ({
    d:
      `${circlePath(500, 500, 500)} ` +
      `${circlePath(330, 380, 62, false)} ${circlePath(670, 380, 62, false)} ` +
      "M 250 640 Q 500 900 750 640 Q 500 800 250 640 Z",
  }),
  sun: () => ({ d: sunPath() }),
  moon: () => ({
    d: "M 500 0 A 500 500 0 0 0 500 1000 A 350 500 0 0 1 500 0 Z",
  }),
  cloud: () => ({ d: CLOUD_PATH }),
  lightningBolt: () => ({ d: LIGHTNING_BOLT_PATH }),
  foldedCorner: () => ({
    d: `M 0 0 L 750 0 L ${U} 250 L ${U} ${U} L 0 ${U} Z M 750 0 L 750 250 L ${U} 250`,
  }),
  cube: () => ({
    d:
      `M 0 250 L 250 0 L ${U} 0 L ${U} 750 L 750 ${U} L 0 ${U} Z ` +
      `M 0 250 L 750 250 L 750 ${U} M 750 250 L ${U} 0`,
  }),
  can: () => ({
    d:
      `M 0 150 A 500 150 0 0 1 ${U} 150 L ${U} 850 A 500 150 0 0 1 0 850 Z ` +
      `M 0 150 A 500 150 0 0 1 ${U} 150 A 500 150 0 0 1 0 150 Z`,
  }),
  bevel: () => ({
    d:
      `${RECT_PATH} M 180 180 L 180 820 L 820 820 L 820 180 Z ` +
      `M 0 0 L 180 180 M ${U} 0 L 820 180 M ${U} ${U} L 820 820 M 0 ${U} L 180 820`,
  }),
  frame: () => ({
    d: `${RECT_PATH} M 160 160 L 160 840 L 840 840 L 840 160 Z`,
  }),
  corner: () => ({ d: `M 0 0 L ${U} 0 L ${U} 250 L 250 250 L 250 ${U} L 0 ${U} Z` }),
  diagStripe: () => ({ d: `M 0 ${U} L ${U} 0 L ${U} 250 L 250 ${U} Z` }),
  noSmoking: () => ({
    d:
      `${ellipsePath()} ` +
      `M 500 40 A 460 460 0 1 1 500 960 A 460 460 0 1 1 500 40 Z ` +
      "M 81 841 L 841 81 L 919 159 L 159 919 Z",
  }),

  // 弧形 / 扇形
  arc: () => ({ d: arcSegment(500, 500, 470, -90, 0, true), open: true }),
  chord: () => ({ d: "M 30 500 A 470 470 0 0 1 970 500 Z" }),
  pie: () => ({ d: "M 500 500 L 500 30 A 470 470 0 0 1 970 500 Z" }),
  pieWedge: () => ({ d: "M 500 500 L 30 500 A 470 470 0 0 1 970 500 Z" }),
  blockArc: () => ({
    d:
      "M 30 500 A 470 470 0 0 1 970 500 L 700 500 A 200 200 0 0 0 300 500 Z",
  }),
  donut: (c) => {
    const hole = clamp(500 - adj(c, "adj", 25000) * 500, 80, 450);
    return {
      d:
        `${ellipsePath()} ` +
        `M 500 ${n(500 - hole)} A ${n(hole)} ${n(hole)} 0 1 0 500 ${n(500 + hole)} ` +
        `A ${n(hole)} ${n(hole)} 0 1 0 500 ${n(500 - hole)} Z`,
    };
  },

  // 箭头
  rightArrow: (c) => rightShaftArrow(c, false, false),
  leftArrow: (c) => {
    const half = clamp(adj(c, "adj1", 50000) * 500, 80, 480);
    const headLen = clamp(adj(c, "adj2", 50000) * U * c.rxScale, 150, 750);
    return {
      d:
        `M 0 500 L ${n(headLen)} 0 L ${n(headLen)} ${n(500 - half)} L ${U} ${n(500 - half)} ` +
        `L ${U} ${n(500 + half)} L ${n(headLen)} ${n(500 + half)} L ${n(headLen)} ${U} Z`,
    };
  },
  upArrow: (c) => verticalShaftArrow(c, true),
  downArrow: (c) => verticalShaftArrow(c, false),
  stripedRightArrow: (c) => rightShaftArrow(c, false, true),
  notchedRightArrow: (c) => rightShaftArrow(c, true, false),
  homePlate: (c) => {
    const tip = clamp(adj(c, "adj", 50000) * U * c.rxScale, 100, 500);
    return { d: `M 0 0 L ${n(U - tip)} 0 L ${U} 500 L ${n(U - tip)} ${U} L 0 ${U} Z` };
  },
  chevron: (c) => {
    const tip = clamp(adj(c, "adj", 50000) * U * c.rxScale, 100, 480);
    return {
      d: `M 0 0 L ${n(U - tip)} 0 L ${U} 500 L ${n(U - tip)} ${U} L 0 ${U} L ${n(tip)} 500 Z`,
    };
  },
  leftRightArrow: (c) => {
    const half = clamp(adj(c, "adj1", 50000) * 500, 80, 480);
    const headLen = clamp(adj(c, "adj2", 40000) * U * c.rxScale, 120, 400);
    const top = 500 - half;
    const bot = 500 + half;
    return {
      d:
        `M 0 500 L ${n(headLen)} 0 L ${n(headLen)} ${n(top)} L ${n(U - headLen)} ${n(top)} ` +
        `L ${n(U - headLen)} 0 L ${U} 500 L ${n(U - headLen)} ${U} ` +
        `L ${n(U - headLen)} ${n(bot)} L ${n(headLen)} ${n(bot)} L ${n(headLen)} ${U} Z`,
    };
  },
  upDownArrow: () => {
    const half = 140;
    const headLen = 220;
    const left = 500 - half;
    const right = 500 + half;
    return {
      d:
        `M 500 0 L ${n(U - half * 2)} ${n(headLen)} L ${n(right)} ${n(headLen)} ` +
        `L ${n(right)} ${n(U - headLen)} L ${n(U - half * 2)} ${n(U - headLen)} L 500 ${U} ` +
        `L ${n(half * 2)} ${n(U - headLen)} L ${n(left)} ${n(U - headLen)} ` +
        `L ${n(left)} ${n(headLen)} L ${n(half * 2)} ${n(headLen)} Z`,
    };
  },
  quadArrow: () => {
    const s = 110;
    const h = 260;
    const l = 220;
    return {
      d: poly([
        [500, 0],
        [500 + h, l],
        [500 + s, l],
        [500 + s, 500 - s],
        [U - l, 500 - s],
        [U - l, 500 - h],
        [U, 500],
        [U - l, 500 + h],
        [U - l, 500 + s],
        [500 + s, 500 + s],
        [500 + s, U - l],
        [500 + h, U - l],
        [500, U],
        [500 - h, U - l],
        [500 - s, U - l],
        [500 - s, 500 + s],
        [l, 500 + s],
        [l, 500 + h],
        [0, 500],
        [l, 500 - h],
        [l, 500 - s],
        [500 - s, 500 - s],
        [500 - s, l],
        [500 - h, l],
      ]),
    };
  },
  leftRightUpArrow: () => {
    const s = 110;
    const h = 260;
    const l = 220;
    return {
      d: poly([
        [500, 0],
        [500 + h, l],
        [500 + s, l],
        [500 + s, 500 - s],
        [U - l, 500 - s],
        [U - l, 500 - h],
        [U, 500],
        [U - l, 500 + h],
        [U - l, 500 + s],
        [500 + s, 500 + s],
        [500 + s, U],
        [500 - s, U],
        [500 - s, 500 + s],
        [l, 500 + s],
        [l, 500 + h],
        [0, 500],
        [l, 500 - h],
        [l, 500 - s],
        [500 - s, 500 - s],
        [500 - s, l],
        [500 - h, l],
      ]),
    };
  },
  leftUpArrow: () => {
    const s = 110;
    const h = 260;
    const l = 220;
    return {
      d: poly([
        [500, 0],
        [500 + h, l],
        [500 + s, l],
        [500 + s, 500 + s],
        [l, 500 + s],
        [l, 500 + h],
        [0, 500],
        [l, 500 - h],
        [l, 500 - s],
        [500 - s, 500 - s],
        [500 - s, l],
        [500 - h, l],
      ]),
    };
  },
  bentUpArrow: () => ({
    d: poly([
      [0, 800],
      [700, 800],
      [700, 260],
      [850, 0],
      [U, 260],
      [U, U],
      [0, U],
    ]),
  }),
  bentArrow: () => ({
    d: poly([
      [0, 250],
      [300, 0],
      [300, 140],
      [780, 140],
      [780, U],
      [U, U],
      [U, 360],
      [300, 360],
      [300, 500],
    ]),
  }),
  uturnArrow: () => ({
    d:
      `M 0 ${U} L 0 300 A 500 300 0 0 1 ${U} 300 L ${U} 760 L 900 ${U} ` +
      `L 800 760 L 800 300 A 300 300 0 0 0 200 300 L 200 ${U} Z`,
  }),
  circularArrow: () => ({ d: ringArrowPath("cw", false, true) }),
  leftCircularArrow: () => ({ d: ringArrowPath("ccw", false, true) }),
  leftRightCircularArrow: () => ({ d: ringArrowPath("cw", true, true) }),
  curvedRightArrow: () => ({ d: opsPath(CURVED_RIGHT_ARROW_OPS) }),
  curvedLeftArrow: () => ({ d: opsPath(CURVED_RIGHT_ARROW_OPS, mirrorX) }),
  curvedUpArrow: () => ({ d: opsPath(CURVED_RIGHT_ARROW_OPS, rotateCCW) }),
  curvedDownArrow: () => ({ d: opsPath(CURVED_RIGHT_ARROW_OPS, rotateCW) }),
  swooshArrow: () => ({
    d:
      "M 0 900 C 400 900 700 700 700 300 L 550 300 L 800 0 L 1000 260 L 850 260 " +
      "C 850 750 500 1000 0 1000 Z",
  }),

  // 丝带 / 卷轴 / 波浪
  ribbon: () => ({
    d: "M 0 0 C 300 200 700 200 1000 0 L 1000 800 C 700 1000 300 1000 0 800 Z",
  }),
  ribbon2: () => ({
    d: "M 0 200 C 300 400 700 400 1000 200 L 1000 1000 C 700 800 300 800 0 1000 Z",
  }),
  ellipseRibbon: () => ({
    d:
      "M 500 0 C 800 0 1000 220 1000 500 C 1000 780 800 1000 500 1000 " +
      "C 200 1000 0 780 0 500 C 0 220 200 0 500 0 Z " +
      "M 500 240 C 380 240 300 360 300 500 C 300 640 380 760 500 760 " +
      "C 620 760 700 640 700 500 C 700 360 620 240 500 240 Z",
  }),
  ellipseRibbon2: () => ({
    d:
      "M 500 0 C 800 0 1000 220 1000 500 C 1000 780 800 1000 500 1000 " +
      "C 200 1000 0 780 0 500 C 0 220 200 0 500 0 Z " +
      "M 500 300 C 400 300 330 400 330 520 C 330 640 400 730 500 730 " +
      "C 600 730 670 640 670 520 C 670 400 600 300 500 300 Z",
  }),
  verticalScroll: () => ({
    d:
      "M 100 0 C 0 0 0 200 100 200 L 100 800 C 0 800 0 1000 100 1000 " +
      "L 900 1000 C 1000 1000 1000 800 900 800 L 900 200 C 1000 200 1000 0 900 0 Z",
  }),
  horizontalScroll: () => ({
    d:
      "M 0 100 C 0 0 200 0 200 100 L 800 100 C 800 0 1000 0 1000 100 " +
      "L 1000 900 C 1000 1000 800 1000 800 900 L 200 900 C 200 1000 0 1000 0 900 Z",
  }),
  wave: () => ({
    d: "M 0 250 C 250 0 750 500 1000 250 L 1000 750 C 750 1000 250 500 0 750 Z",
  }),
  doubleWave: () => ({
    d:
      "M 0 200 C 170 0 330 400 500 200 C 670 0 830 400 1000 200 " +
      "L 1000 800 C 830 1000 670 600 500 800 C 330 1000 170 600 0 800 Z",
  }),

  // 括号 / 花括号
  leftBrace: () => ({ d: opsPath(LEFT_BRACE_OPS) }),
  rightBrace: () => ({ d: opsPath(LEFT_BRACE_OPS, mirrorX) }),
  bracePair: () => ({ d: `${opsPath(LEFT_BRACE_OPS)} ${opsPath(LEFT_BRACE_OPS, mirrorX)}` }),
  leftBracket: () => ({ d: LEFT_BRACKET_PATH }),
  rightBracket: () => ({
    d:
      `M 0 0 L 750 0 L 750 ${U} L 0 ${U} L 0 850 L 600 850 L 600 150 L 0 150 Z`,
  }),
  bracketPair: () => ({
    d:
      `M ${U} 0 L 250 0 L 250 ${U} L ${U} ${U} L ${U} 850 L 400 850 L 400 150 L ${U} 150 Z ` +
      `M 0 0 L 750 0 L 750 ${U} L 0 ${U} L 0 850 L 600 850 L 600 150 L 0 150 Z`,
  }),

  // 连接线 / 直线
  line: () => ({ d: `M 0 0 L ${U} ${U}`, open: true }),
  lineInv: () => ({ d: `M 0 ${U} L ${U} 0`, open: true }),
  straightConnector1: () => ({ d: `M 0 0 L ${U} ${U}`, open: true }),
  bentConnector2: () => ({ d: `M 0 0 L ${U} 0 L ${U} ${U}`, open: true }),
  bentConnector3: () => ({ d: `M 0 0 L 500 0 L 500 ${U} L ${U} ${U}`, open: true }),
  bentConnector4: () => ({ d: `M 0 0 L 500 0 L 500 500 L ${U} 500 L ${U} ${U}`, open: true }),
  bentConnector5: () => ({
    d: `M 0 0 L 333 0 L 333 500 L 666 500 L 666 ${U} L ${U} ${U}`,
    open: true,
  }),
  curvedConnector2: () => ({ d: `M 0 0 Q ${U} 0 ${U} ${U}`, open: true }),
  curvedConnector3: () => ({ d: `M 0 0 C 500 0 500 ${U} ${U} ${U}`, open: true }),
  curvedConnector4: () => ({
    d: `M 0 0 C 400 0 300 400 500 500 C 700 600 600 ${U} ${U} ${U}`,
    open: true,
  }),
  curvedConnector5: () => ({
    d: `M 0 0 C 350 0 300 300 400 450 C 500 600 650 600 700 750 C 730 850 850 ${U} ${U} ${U}`,
    open: true,
  }),

  // 标注框
  wedgeRectCallout: () => ({ d: calloutBoxPath({ adjust: {}, w: 0, h: 0, rxScale: 1, ryScale: 1 }, "rect") }),
  wedgeRoundRectCallout: (c) => ({ d: calloutBoxPath(c, "round") }),
  wedgeEllipseCallout: () => ({ d: calloutBoxPath({ adjust: {}, w: 0, h: 0, rxScale: 1, ryScale: 1 }, "ellipse") }),
  cloudCallout: () => ({ d: `${CLOUD_PATH} M 260 800 L 40 1000 L 380 840 Z` }),
  callout1: () => ({
    d: `${RECT_PATH} M 250 800 L 80 ${U}`,
  }),
  callout2: () => ({
    d: `${RECT_PATH} M 500 800 L 250 ${U}`,
  }),
  callout3: () => ({
    d: `${RECT_PATH} M 750 800 L 920 ${U}`,
  }),
  accentCallout1: () => ({
    d: "M 0 0 L 1000 0 L 1000 820 L 420 820 L 140 1000 L 280 820 L 0 820 Z",
  }),
  accentCallout2: () => ({
    d: "M 0 0 L 1000 0 L 1000 820 L 620 820 L 500 1000 L 380 820 L 0 820 Z",
  }),
  accentCallout3: () => ({
    d: "M 0 0 L 1000 0 L 1000 820 L 860 820 L 900 1000 L 720 820 L 0 820 Z",
  }),
  borderCallout1: () => ({ d: `${RECT_PATH} M 250 800 L 80 ${U}` }),
  borderCallout2: () => ({ d: `${RECT_PATH} M 500 800 L 250 ${U}` }),
  borderCallout3: () => ({ d: `${RECT_PATH} M 750 800 L 920 ${U}` }),
  accentBorderCallout1: () => ({ d: `${RECT_PATH} M 250 800 L 80 ${U}` }),
  accentBorderCallout2: () => ({ d: `${RECT_PATH} M 500 800 L 250 ${U}` }),
  accentBorderCallout3: () => ({ d: `${RECT_PATH} M 750 800 L 920 ${U}` }),

  // 流程图
  flowChartProcess: () => ({ d: RECT_PATH }),
  flowChartAlternateProcess: (c) => ({ d: roundedRectPath(c) }),
  flowChartDecision: () => ({ d: `M 500 0 L ${U} 500 L 500 ${U} L 0 500 Z` }),
  flowChartTerminator: (c) => {
    const rx = Math.round(500 * c.rxScale);
    return {
      d:
        `M ${rx} 0 L ${n(U - rx)} 0 A ${rx} 500 0 0 1 ${n(U - rx)} ${U} ` +
        `L ${rx} ${U} A ${rx} 500 0 0 1 ${rx} 0 Z`,
    };
  },
  flowChartInputOutput: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 500);
    return { d: `M ${n(off)} 0 L ${U} 0 L ${n(U - off)} ${U} L 0 ${U} Z` };
  },
  flowChartPredefinedProcess: () => ({
    d: `${RECT_PATH} M 150 0 L 150 ${U} M 850 0 L 850 ${U}`,
  }),
  flowChartInternalStorage: () => ({
    d: `${RECT_PATH} M 150 0 L 150 ${U} M 0 150 L ${U} 150`,
  }),
  flowChartDocument: () => ({
    d: "M 0 0 L 1000 0 L 1000 850 Q 750 1000 500 850 T 0 850 Z",
  }),
  flowChartMultidocument: () => ({
    d:
      "M 120 120 L 1000 120 L 1000 880 Q 750 1000 500 880 T 120 880 Z " +
      "M 0 0 L 880 0 L 880 120 M 0 0 L 0 760",
  }),
  flowChartManualInput: () => ({
    d: `M 0 250 L ${U} 0 L ${U} ${U} L 0 ${U} Z`,
  }),
  flowChartManualOperation: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 480);
    return { d: `M 0 0 L ${U} 0 L ${n(U - off)} ${U} L ${n(off)} ${U} Z` };
  },
  flowChartPreparation: (c) => {
    const off = clamp(adj(c, "adj", 25000) * U * c.rxScale, 0, 480);
    return {
      d: `M ${n(off)} 0 L ${n(U - off)} 0 L ${U} 500 L ${n(U - off)} ${U} L ${n(off)} ${U} L 0 500 Z`,
    };
  },
  flowChartConnector: () => ({ d: ellipsePath() }),
  flowChartOffpageConnector: () => ({
    d: `M 0 0 L ${U} 0 L ${U} 800 L 500 ${U} L 0 800 Z`,
  }),
  flowChartCard: () => ({
    d: `M 200 0 L ${U} 0 L ${U} ${U} L 0 ${U} L 0 200 Z`,
  }),
  flowChartPunchedCard: () => ({
    d: `M 0 0 L 800 0 L ${U} 200 L ${U} ${U} L 0 ${U} Z`,
  }),
  flowChartPunchedTape: () => ({
    d: `M 0 100 Q 250 0 500 100 T ${U} 100 L ${U} 900 Q 750 ${U} 500 900 T 0 900 Z`,
  }),
  flowChartSummingJunction: () => ({
    d: `${ellipsePath()} M 147 147 L 853 853 M 853 147 L 147 853`,
  }),
  flowChartOr: () => ({
    d: `${ellipsePath()} M 0 500 L ${U} 500 M 500 0 L 500 ${U}`,
  }),
  flowChartCollate: () => ({
    d: `M 0 0 L 500 500 L 0 ${U} Z M ${U} 0 L 500 500 L ${U} ${U} Z`,
  }),
  flowChartSort: () => ({
    d: `M 500 0 L ${U} 500 L 500 ${U} L 0 500 Z M 500 0 L 500 ${U}`,
  }),
  flowChartExtract: (c) => {
    const apex = clamp(adj(c, "adj", 50000) * U, 0, U);
    return { d: `M ${n(apex)} 0 L ${U} ${U} L 0 ${U} Z` };
  },
  flowChartMerge: () => ({ d: `M 0 0 L ${U} 0 L 500 ${U} Z` }),
  flowChartOnlineStorage: () => ({
    d: `M 250 0 L ${U} 0 C 780 300 780 700 ${U} ${U} L 250 ${U} C 20 700 20 300 250 0 Z`,
  }),
  flowChartDelay: () => ({
    d: `M 0 0 L 500 0 A 500 500 0 0 1 500 ${U} L 0 ${U} Z`,
  }),
  flowChartMagneticTape: () => ({
    d: `M 0 200 A 500 200 0 0 1 ${U} 200 L ${U} 800 A 500 200 0 0 1 0 800 Z`,
  }),
  flowChartMagneticDisk: () => ({
    d: `M 150 0 A 150 500 0 0 0 150 ${U} L 850 ${U} A 150 500 0 0 0 850 0 Z`,
  }),
  flowChartMagneticDrum: () => ({
    d: `M 0 150 A 500 150 0 0 1 ${U} 150 L ${U} 850 A 500 150 0 0 1 0 850 Z`,
  }),
  flowChartDisplay: () => ({
    d: `M 200 0 L 800 0 L ${U} 500 L 800 ${U} L 200 ${U} L 0 500 Z`,
  }),
  flowChartOfflineStorage: () => ({
    d: `${RECT_PATH} M 150 0 L 150 ${U} M 0 150 L ${U} 150`,
  }),

  // 齿轮 / 其它
  gear6: () => ({ d: gearPath(6) }),
  gear9: () => ({ d: gearPath(9) }),
  funnel: () => ({
    d: `M 0 0 L ${U} 0 L 620 500 L 620 ${U} L 380 ${U} L 380 500 Z`,
  }),
  plus: (c) => {
    const a = clamp(adj(c, "adj", 25000) * U, 100, 450);
    return { d: poly(plusPolygon(a)) };
  },
  mathPlus: (c) => {
    const a = clamp(adj(c, "adj", 25000) * U, 100, 450);
    return { d: poly(plusPolygon(a)) };
  },
  mathMinus: () => ({
    d: `M 0 380 L ${U} 380 L ${U} 620 L 0 620 Z`,
  }),
  mathMultiply: () => ({ d: starPath(4, 0.18) }),
  mathDivide: () => ({
    d:
      `M 0 440 L ${U} 440 L ${U} 560 L 0 560 Z ` +
      `${circlePath(500, 220, 115)} ${circlePath(500, 780, 115)}`,
  }),
  mathEqual: () => ({
    d: `M 0 300 L ${U} 300 L ${U} 420 L 0 420 Z M 0 580 L ${U} 580 L ${U} 700 L 0 700 Z`,
  }),
  mathNotEqual: () => ({
    d:
      `M 0 300 L ${U} 300 L ${U} 420 L 0 420 Z M 0 580 L ${U} 580 L ${U} 700 L 0 700 Z ` +
      `M 320 ${U} L 220 ${U} L 680 0 L 780 0 Z`,
  }),
  chartPlus: () => ({ d: poly(plusPolygon(250)) }),
  chartStar: () => ({ d: starPath(5, 0.382) }),
  chartX: () => ({ d: starPath(4, 0.3) }),

  // 非 ST_ShapeType 的常用别名 / 旧名（不计入 187 覆盖率）
  flowChartData: (c) => BUILDERS.flowChartInputOutput!(c),
  plaq: (c) => ({ d: roundedRectPath(c, "adj", 16667) }),
  rightTriangle: () => ({ d: `M 0 0 L ${U} ${U} L 0 ${U} Z` }),
  doubleChevron: () => ({
    d:
      "M 0 0 L 400 0 L 600 500 L 400 1000 L 0 1000 L 200 500 Z " +
      "M 500 0 L 900 0 L 1000 500 L 900 1000 L 500 1000 L 700 500 Z",
  }),
  seal4: () => ({ d: starPath(4, 0.72) }),
  seal8: () => ({ d: starPath(8, 0.72) }),
  seal16: () => ({ d: starPath(16, 0.74) }),
  seal24: () => ({ d: starPath(24, 0.76) }),
  seal32: () => ({ d: starPath(32, 0.78) }),
};

const BUILDER_BY_LOWER: Map<string, string> = new Map(
  Object.keys(BUILDERS).map((k) => [k.toLowerCase(), k]),
);

/** 覆盖率只统计 ECMA-376 的 187 个规范名，别名不计入。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-075
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=NoInput | out=PresetShapeNameList | does_not=own_decision
 */
export function coveredPresetShapeNames(): string[] {
  return OOXML_PRESET_SHAPES.filter((name) => name in BUILDERS);
}

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-076
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=NoInput | out=CoveredShapeCount | does_not=own_decision
 */
export function coveredPresetShapeCount(): number {
  return coveredPresetShapeNames().length;
}

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-077
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PresetShapeName | out=CoveredBoolean | does_not=own_decision
 */
export function isPresetShapeCovered(preset: string | undefined): boolean {
  if (!preset) return false;
  return isKnownPreset(preset);
}

function isKnownPreset(preset: string): boolean {
  return preset in BUILDERS || BUILDER_BY_LOWER.has(preset.toLowerCase());
}

/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-078
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PresetShapeAndAdjust | out=SvgPathData | does_not=own_decision
 */
export function buildPresetShapePath(
  preset: string | undefined,
  adjust?: Record<string, number>,
  widthPx = 100,
  heightPx = 100,
): PresetShapePath {
  const prst = (preset ?? "rect").trim();
  const builder = BUILDERS[prst] ?? BUILDERS[BUILDER_BY_LOWER.get(prst.toLowerCase()) ?? ""];
  if (!builder) return { d: RECT_PATH };

  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);
  const shortSide = Math.max(1, Math.min(w, h));
  return builder({
    adjust: adjust ?? {},
    w,
    h,
    rxScale: shortSide / w,
    ryScale: shortSide / h,
  });
}
