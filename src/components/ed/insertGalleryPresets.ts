import type { FunctionPlotSpec } from "./FunctionPlotDialog";
import type { VisualDiagramSpec } from "./VisualDiagramDialog";

export interface ShapePresetItem {
  preset: string;
  label: string;
  glyph: string;
  isLine?: boolean;
}

export interface ShapePresetGroup {
  id: string;
  label: string;
  items: readonly ShapePresetItem[];
}

/** 38 种精选形状按语义分为 5 个有序分区。 */
export const SHAPE_GROUPS: readonly ShapePresetGroup[] = [
  {
    id: "basic",
    label: "基础几何",
    items: [
      { preset: "rect", label: "矩形", glyph: "▭" },
      { preset: "roundRect", label: "圆角矩形", glyph: "▢" },
      { preset: "ellipse", label: "椭圆", glyph: "○" },
      { preset: "diamond", label: "菱形", glyph: "◇" },
      { preset: "triangle", label: "三角形", glyph: "△" },
      { preset: "rightTriangle", label: "直角三角", glyph: "◿" },
      { preset: "parallelogram", label: "平行四边形", glyph: "▱" },
      { preset: "trapezoid", label: "梯形", glyph: "⏢" },
      { preset: "pentagon", label: "五边形", glyph: "⬠" },
      { preset: "hexagon", label: "六边形", glyph: "⬡" },
      { preset: "octagon", label: "八边形", glyph: "⯃" },
    ],
  },
  {
    id: "lines",
    label: "线条与箭头",
    items: [
      { preset: "line", label: "直线", glyph: "─", isLine: true },
      { preset: "dashedLine", label: "虚线", glyph: "╌", isLine: true },
      { preset: "arrow", label: "单箭头", glyph: "→", isLine: true },
      { preset: "doubleArrow", label: "双箭头", glyph: "↔", isLine: true },
      { preset: "elbowConnector", label: "肘形线", glyph: "┐", isLine: true },
      { preset: "curvedConnector", label: "曲线", glyph: "∿", isLine: true },
      { preset: "rightBlockArrow", label: "右粗箭头", glyph: "⇨" },
      { preset: "leftArrow", label: "左粗箭头", glyph: "⇦" },
      { preset: "upArrow", label: "上粗箭头", glyph: "⇧" },
      { preset: "downArrow", label: "下粗箭头", glyph: "⇩" },
    ],
  },
  {
    id: "flow",
    label: "流程图",
    items: [
      { preset: "flowProcess", label: "过程", glyph: "▯" },
      { preset: "flowDecision", label: "决策", glyph: "◈" },
      { preset: "flowTerminator", label: "起止", glyph: "⬭" },
      { preset: "flowDocument", label: "文档", glyph: "⌷" },
      { preset: "flowData", label: "数据", glyph: "⏥" },
      { preset: "flowPreparation", label: "准备", glyph: "⬢" },
      { preset: "cylinder", label: "数据库", glyph: "⌭" },
    ],
  },
  {
    id: "callout",
    label: "标注框",
    items: [
      { preset: "callout", label: "矩形标注", glyph: "◰" },
      { preset: "roundCallout", label: "圆角标注", glyph: "🗨" },
      { preset: "cloudCallout", label: "云形标注", glyph: "☁" },
    ],
  },
  {
    id: "decor",
    label: "星形与装饰",
    items: [
      { preset: "star5", label: "五角星", glyph: "★" },
      { preset: "star6", label: "六角星", glyph: "✶" },
      { preset: "plus", label: "十字形", glyph: "✚" },
      { preset: "heart", label: "心形", glyph: "♥" },
      { preset: "lightning", label: "闪电", glyph: "⚡" },
      { preset: "braceLeft", label: "左大括号", glyph: "{" },
      { preset: "braceRight", label: "右大括号", glyph: "}" },
    ],
  },
];

export type InsertChartType =
  | "column"
  | "bar"
  | "line"
  | "area"
  | "pie"
  | "donut"
  | "scatter"
  | "bubble"
  | "radar";

export interface ChartPresetItem {
  chartType: InsertChartType;
  label: string;
  desc: string;
}

export interface ChartPresetGroup {
  id: string;
  label: string;
  items: readonly ChartPresetItem[];
}

export const CHART_GROUPS: readonly ChartPresetGroup[] = [
  {
    id: "compare",
    label: "对比类",
    items: [
      { chartType: "column", label: "柱状图", desc: "分类数值纵向对比" },
      { chartType: "bar", label: "条形图", desc: "长标签横向排行对比" },
    ],
  },
  {
    id: "trend",
    label: "趋势类",
    items: [
      { chartType: "line", label: "折线图", desc: "时间序列走势变化" },
      { chartType: "area", label: "面积图", desc: "趋势与累计量感展示" },
    ],
  },
  {
    id: "share",
    label: "占比类",
    items: [
      { chartType: "pie", label: "饼图", desc: "各部分占比结构" },
      { chartType: "donut", label: "环形图", desc: "现代占比与中心摘要" },
    ],
  },
  {
    id: "multi",
    label: "分布与多维",
    items: [
      { chartType: "scatter", label: "散点图", desc: "双变量相关性分布" },
      { chartType: "bubble", label: "气泡图", desc: "三维度权重对比" },
      { chartType: "radar", label: "雷达图", desc: "多指标能力画像" },
    ],
  },
];

export interface FunctionPlotPreset {
  id: string;
  label: string;
  formula: string;
  spec: FunctionPlotSpec;
}

export interface FunctionPlotPresetGroup {
  id: string;
  label: string;
  items: readonly FunctionPlotPreset[];
}

export const FUNCTION_PLOT_GROUPS: readonly FunctionPlotPresetGroup[] = [
  {
    id: "algebra",
    label: "初等与代数函数",
    items: [
      {
        id: "parabola",
        label: "二次抛物线",
        formula: "y = x² - 2x",
        spec: {
          title: "二次函数抛物线",
          expressions: "x^2 - 2*x",
          xMin: "-4",
          xMax: "6",
          yMin: "-3",
          yMax: "8",
          strokeColor: "#1D4ED8",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "cubic",
        label: "三次拐点曲线",
        formula: "y = x³ - 3x",
        spec: {
          title: "三次函数图像",
          expressions: "x^3 - 3*x",
          xMin: "-3",
          xMax: "3",
          yMin: "-5",
          yMax: "5",
          strokeColor: "#0F766E",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "exp-log",
        label: "指数与对数对比",
        formula: "e^x & ln(x)",
        spec: {
          title: "指数与对数函数",
          expressions: "exp(x)\nlog(x)",
          xMin: "-3",
          xMax: "5",
          yMin: "-3",
          yMax: "8",
          strokeColor: "#2563EB",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
    ],
  },
  {
    id: "trig-stat",
    label: "三角与概率分布",
    items: [
      {
        id: "sin-cos",
        label: "正余弦双曲线",
        formula: "sin(x), cos(x)",
        spec: {
          title: "正弦与余弦曲线",
          expressions: "sin(x)\ncos(x)",
          xMin: "-6.5",
          xMax: "6.5",
          yMin: "-1.8",
          yMax: "1.8",
          strokeColor: "#1D4ED8",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "gaussian",
        label: "正态分布（高斯）",
        formula: "e^(-x²/2) / √(2π)",
        spec: {
          title: "标准正态分布密度函数",
          expressions: "exp(-x^2 / 2) / sqrt(2 * pi)",
          xMin: "-4",
          xMax: "4",
          yMin: "-0.1",
          yMax: "0.55",
          strokeColor: "#B45309",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "damped",
        label: "阻尼衰减振荡",
        formula: "e^(-0.3x)·sin(3x)",
        spec: {
          title: "阻尼振荡波形",
          expressions: "exp(-0.3*x) * sin(3*x)",
          xMin: "0",
          xMax: "10",
          yMin: "-1.2",
          yMax: "1.2",
          strokeColor: "#7C3AED",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
    ],
  },
];

export interface VisualDiagramPreset {
  id: string;
  label: string;
  desc: string;
  spec: VisualDiagramSpec;
}

export interface VisualDiagramPresetGroup {
  id: string;
  label: string;
  items: readonly VisualDiagramPreset[];
}

export const VISUAL_DIAGRAM_GROUPS: readonly VisualDiagramPresetGroup[] = [
  {
    id: "mermaid",
    label: "Mermaid 专业图示",
    items: [
      {
        id: "flowchart",
        label: "审批流程图",
        desc: "分支判断与节点流转",
        spec: {
          kind: "mermaid",
          alt: "业务审批流程图",
          spec: `flowchart LR
  A[提交申请] --> B{金额是否 > 5万?}
  B -->|是| C[总监复核]
  B -->|否| D[部门审批]
  C --> E[财务打款]
  D --> E`,
        },
      },
      {
        id: "sequence",
        label: "接口时序图",
        desc: "客户端 / 网关 / 数据库交互",
        spec: {
          kind: "mermaid",
          alt: "服务调用时序图",
          spec: `sequenceDiagram
  participant C as 客户端
  participant G as API网关
  participant S as 业务服务
  C->>G: POST /v1/orders
  G->>S: 鉴权并转发请求
  S-->>G: 返回订单结果
  G-->>C: 200 OK`,
        },
      },
      {
        id: "architecture",
        label: "分层架构图",
        desc: "表现层 / 服务层 / 数据层",
        spec: {
          kind: "mermaid",
          alt: "系统分层架构图",
          spec: `flowchart TB
  subgraph 接入层
    UI[桌面端 / Web UI]
  end
  subgraph 服务层
    API[核心业务网关]
    ENG[文档渲染引擎]
  end
  subgraph 存储层
    DB[(SQLite / 对象存储)]
  end
  UI --> API --> ENG --> DB`,
        },
      },
      {
        id: "mindmap",
        label: "思维导图",
        desc: "项目目标与模块拆解",
        spec: {
          kind: "mermaid",
          alt: "项目规划思维导图",
          spec: `mindmap
  root((Q4 核心目标))
    产品体验
      编辑器保真
      导航与检索
    工程质量
      自动化压测
      零数据丢失`,
        },
      },
      {
        id: "state",
        label: "状态流转图",
        desc: "生命周期与终态迁移",
        spec: {
          kind: "mermaid",
          alt: "任务状态流转图",
          spec: `stateDiagram-v2
  [*] --> 草稿
  草稿 --> 审阅中: 提交审核
  审阅中 --> 已发布: 审核通过
  审阅中 --> 草稿: 退回修改
  已发布 --> [*]`,
        },
      },
    ],
  },
  {
    id: "svg",
    label: "自定义矢量 SVG",
    items: [
      {
        id: "svg-cards",
        label: "三栏流程卡片 (SVG)",
        desc: "纯矢量可自由编辑 SVG 源码",
        spec: {
          kind: "svg",
          alt: "三阶段推进示意图",
          spec: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 140" width="540" height="140">
  <rect x="12" y="24" width="148" height="92" rx="10" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.5"/>
  <text x="86" y="64" text-anchor="middle" font-size="14" font-weight="600" fill="#1E3A8A">1. 需求梳理</text>
  <text x="86" y="88" text-anchor="middle" font-size="11" fill="#475569">目标定义与范围锁定</text>
  <path d="M168 70 L192 70" stroke="#64748B" stroke-width="2"/>
  <rect x="196" y="24" width="148" height="92" rx="10" fill="#F0FDF4" stroke="#16A34A" stroke-width="1.5"/>
  <text x="270" y="64" text-anchor="middle" font-size="14" font-weight="600" fill="#14532D">2. 方案实现</text>
  <text x="270" y="88" text-anchor="middle" font-size="11" fill="#475569">核心开发与单测护航</text>
  <path d="M352 70 L376 70" stroke="#64748B" stroke-width="2"/>
  <rect x="380" y="24" width="148" height="92" rx="10" fill="#FFFBEB" stroke="#D97706" stroke-width="1.5"/>
  <text x="454" y="64" text-anchor="middle" font-size="14" font-weight="600" fill="#78350F">3. 压测发布</text>
  <text x="454" y="88" text-anchor="middle" font-size="11" fill="#475569">全链路验收与交付</text>
</svg>`,
        },
      },
    ],
  },
];

/** 扩充符号分组：补充中文排版/法律、勾选状态、上下标与分数 3 组高频符号。 */
export const EXTRA_SYMBOL_CATEGORIES = [
  {
    id: "punctuation",
    label: "法律标点",
    items: [
      "§", "¶", "※", "№", "©", "®", "™", "℗", "†", "‡", "•", "·",
      "「", "」", "『", "』", "【", "】", "《", "》", "〈", "〉", "〔", "〕",
      "〖", "〗", "〝", "〞", "—", "–", "…", "～", "｜", "／", "＼", "〄",
    ],
  },
  {
    id: "status",
    label: "勾选标记",
    items: [
      "✓", "✔", "✗", "✘", "☑", "☐", "☒", "★", "☆", "✪", "✭", "✦",
      "●", "○", "◎", "◉", "■", "□", "◆", "◇", "▲", "△", "▼", "▽",
      "▶", "▷", "◀", "◁", "♠", "♣", "♥", "♦", "⚠", "ℹ", "✓", "★",
    ].filter((v, i, arr) => arr.indexOf(v) === i),
  },
  {
    id: "fractions",
    label: "上下标分数",
    items: [
      "⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹", "⁺", "⁻", "⁼", "⁽", "⁾", "ⁿ",
      "₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉", "₊", "₋", "₌", "₍", "₎",
      "½", "⅓", "⅔", "¼", "¾", "⅕", "⅖", "⅗", "⅘", "⅙", "⅚", "⅛", "⅜", "⅝", "⅞", "‰", "‱",
    ],
  },
] as const;

export interface PageNumberPreset {
  id: string;
  group: "footer" | "header";
  label: string;
  preview: string;
  text: string;
  align: "left" | "center" | "right";
}

/** 常用页码样式预设（只改页码所在端，绝不误清空另一端已写好的页眉/页脚）。 */
export const PAGE_NUMBER_PRESETS: readonly PageNumberPreset[] = [
  { id: "footer-center-plain", group: "footer", label: "底端居中 · 纯数字", preview: "1", text: "{PAGE}", align: "center" },
  { id: "footer-center-dash", group: "footer", label: "底端居中 · 公文短横", preview: "- 1 -", text: "- {PAGE} -", align: "center" },
  { id: "footer-center-cn", group: "footer", label: "底端居中 · 第 X 页", preview: "第 1 页", text: "第 {PAGE} 页", align: "center" },
  { id: "footer-center-of", group: "footer", label: "底端居中 · 第 X 页 / 共 Y 页", preview: "第 1 页 / 共 3 页", text: "第 {PAGE} 页 / 共 {NUMPAGES} 页", align: "center" },
  { id: "footer-right-slash", group: "footer", label: "底端右侧 · X / Y", preview: "1 / 3", text: "{PAGE} / {NUMPAGES}", align: "right" },
  { id: "footer-left-plain", group: "footer", label: "底端左侧 · 纯数字", preview: "1", text: "{PAGE}", align: "left" },
  { id: "header-right-plain", group: "header", label: "顶端右侧 · 纯数字", preview: "1", text: "{PAGE}", align: "right" },
  { id: "header-center-dash", group: "header", label: "顶端居中 · 公文短横", preview: "- 1 -", text: "- {PAGE} -", align: "center" },
];

export const PAGE_NUMBER_FORMAT_OPTIONS = [
  { value: "decimal", label: "1, 2, 3" },
  { value: "upperRoman", label: "I, II, III" },
  { value: "lowerRoman", label: "i, ii, iii" },
  { value: "upperLetter", label: "A, B, C" },
  { value: "lowerLetter", label: "a, b, c" },
] as const;

/** 剥离文本中的页码占位模板（供关闭/移除页码时使用，保留用户自定义文字）。 */
export function stripPageNumberTokens(raw: string): string {
  return raw
    .replace(/第\s*\{PAGE\}\s*页\s*[/／]\s*共\s*\{NUMPAGES\}\s*页/g, "")
    .replace(/第\s*\{PAGE\}\s*页/g, "")
    .replace(/-\s*\{PAGE\}\s*-/g, "")
    .replace(/\{PAGE\}\s*[/／]\s*\{NUMPAGES\}/g, "")
    .replace(/\{PAGE\}/g, "")
    .replace(/\{NUMPAGES\}/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
