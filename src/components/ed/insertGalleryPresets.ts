import type { FunctionPlotSpec } from "./FunctionPlotDialog";
import type { VisualDiagramSpec } from "./VisualDiagramDialog";
import type { ChartAttrs, ChartType } from "./extensions/ColumnChart";
import type { PageNumberPlacement } from "../../documentLayout/semantics";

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

/** 54 种精选矢量形状按语义分为 5 个有序分区（下拉面板纯图标网格呈现，悬停显示名称）。 */
export const SHAPE_GROUPS: readonly ShapePresetGroup[] = [
  {
    id: "basic",
    label: "基础几何",
    items: [
      { preset: "rect", label: "矩形", glyph: "▭" },
      { preset: "roundRect", label: "圆角矩形", glyph: "▢" },
      { preset: "snipRect", label: "切角矩形", glyph: "⬡" },
      { preset: "ellipse", label: "椭圆 / 圆形", glyph: "○" },
      { preset: "ring", label: "圆环", glyph: "◎" },
      { preset: "arc", label: "弧线", glyph: "⌒", isLine: true },
      { preset: "diamond", label: "菱形", glyph: "◇" },
      { preset: "triangle", label: "等腰三角形", glyph: "△" },
      { preset: "rightTriangle", label: "直角三角形", glyph: "◿" },
      { preset: "parallelogram", label: "平行四边形", glyph: "▱" },
      { preset: "trapezoid", label: "梯形", glyph: "⏢" },
      { preset: "pentagon", label: "五边形", glyph: "⬠" },
      { preset: "hexagon", label: "六边形", glyph: "⬡" },
      { preset: "octagon", label: "八边形", glyph: "⯃" },
      { preset: "cube", label: "立方体", glyph: " Cubes" },
    ],
  },
  {
    id: "lines",
    label: "线条与箭头",
    items: [
      { preset: "line", label: "直线", glyph: "─", isLine: true },
      { preset: "dashedLine", label: "虚线", glyph: "╌", isLine: true },
      { preset: "dottedLine", label: "点线", glyph: "┈", isLine: true },
      { preset: "arrow", label: "单向箭头线", glyph: "→", isLine: true },
      { preset: "doubleArrow", label: "双向箭头线", glyph: "↔", isLine: true },
      { preset: "elbowConnector", label: "肘形连接线", glyph: "┐", isLine: true },
      { preset: "curvedConnector", label: "曲线连接线", glyph: "∿", isLine: true },
      { preset: "curvedArrow", label: "弯曲箭头", glyph: "↷", isLine: true },
      { preset: "rightBlockArrow", label: "右粗箭头", glyph: "⇨" },
      { preset: "leftArrow", label: "左粗箭头", glyph: "⇦" },
      { preset: "upArrow", label: "上粗箭头", glyph: "⇧" },
      { preset: "downArrow", label: "下粗箭头", glyph: "⇩" },
      { preset: "leftRightBlockArrow", label: "双向粗箭头", glyph: "⇔" },
      { preset: "chevron", label: "燕尾箭头", glyph: "❯" },
    ],
  },
  {
    id: "flow",
    label: "流程图",
    items: [
      { preset: "flowProcess", label: "流程：过程", glyph: "▯" },
      { preset: "flowDecision", label: "流程：决策判断", glyph: "◈" },
      { preset: "flowTerminator", label: "流程：开始 / 结束", glyph: "⬭" },
      { preset: "flowDocument", label: "流程：文档", glyph: "⌷" },
      { preset: "flowData", label: "流程：数据输入输出", glyph: "⏥" },
      { preset: "flowPreparation", label: "流程：准备", glyph: "⬢" },
      { preset: "flowSubprocess", label: "流程：子流程", glyph: "⊞" },
      { preset: "flowManualInput", label: "流程：手动输入", glyph: "⏢" },
      { preset: "flowDelay", label: "流程：延迟", glyph: "◗" },
      { preset: "cylinder", label: "数据库圆柱", glyph: "⌭" },
    ],
  },
  {
    id: "callout",
    label: "标注与横幅",
    items: [
      { preset: "callout", label: "矩形标注", glyph: "◰" },
      { preset: "roundCallout", label: "圆角标注", glyph: "🗨" },
      { preset: "cloudCallout", label: "云形标注", glyph: "☁" },
      { preset: "arrowCallout", label: "底部箭头标注", glyph: "⮟" },
      { preset: "ribbonBanner", label: "横幅丝带", glyph: "🎀" },
    ],
  },
  {
    id: "decor",
    label: "星形与装饰",
    items: [
      { preset: "star4", label: "四角星", glyph: "✦" },
      { preset: "star5", label: "五角星", glyph: "★" },
      { preset: "star6", label: "六角星", glyph: "✶" },
      { preset: "star8", label: "八角星", glyph: "✴" },
      { preset: "plus", label: "十字形", glyph: "✚" },
      { preset: "heart", label: "心形", glyph: "♥" },
      { preset: "lightning", label: "闪电", glyph: "⚡" },
      { preset: "moon", label: "弯月", glyph: "☾" },
      { preset: "braceLeft", label: "左大括号", glyph: "{" },
      { preset: "braceRight", label: "右大括号", glyph: "}" },
    ],
  },
];

export type InsertChartType = ChartType;

export type ChartGlyphVariant =
  | "column"
  | "columnStacked"
  | "bar"
  | "barStacked"
  | "line"
  | "lineSmooth"
  | "area"
  | "areaStacked"
  | "combo"
  | "funnel"
  | "pie"
  | "donut"
  | "scatter"
  | "bubble"
  | "radar"
  | "columnDark";

export interface ChartPresetItem {
  id: string;
  chartType: InsertChartType;
  glyph: ChartGlyphVariant;
  label: string;
  desc: string;
  attrs: Partial<ChartAttrs>;
}

export interface ChartPresetGroup {
  id: string;
  label: string;
  items: readonly ChartPresetItem[];
}

/** 16 种图表预设按 5 大分析场景有序分组，覆盖纵向/横向、堆叠、平滑、组合、漏斗与深色主题。 */
export const CHART_GROUPS: readonly ChartPresetGroup[] = [
  {
    id: "compare",
    label: "柱状与横向条形",
    items: [
      {
        id: "column-clustered",
        chartType: "column",
        glyph: "column",
        label: "簇状柱状图",
        desc: "多系列分类纵向对比",
        attrs: {
          chartType: "column",
          title: "季度营收对比",
          categories: ["Q1", "Q2", "Q3", "Q4"],
          series: [
            { name: "线上渠道", values: [120, 158, 184, 215] },
            { name: "线下渠道", values: [96, 112, 128, 146] },
          ],
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
      {
        id: "column-stacked",
        chartType: "column",
        glyph: "columnStacked",
        label: "堆叠柱状图",
        desc: "总量与分项构成对比",
        attrs: {
          chartType: "column",
          stacked: true,
          title: "各季度成本构成",
          categories: ["Q1", "Q2", "Q3", "Q4"],
          series: [
            { name: "研发", values: [68, 74, 82, 90] },
            { name: "市场", values: [42, 50, 56, 62] },
            { name: "运维", values: [24, 26, 28, 30] },
          ],
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
      {
        id: "bar-horizontal",
        chartType: "bar",
        glyph: "bar",
        label: "横向条形图",
        desc: "横排长标签排行对比",
        attrs: {
          chartType: "bar",
          title: "区域业绩排行",
          categories: ["华东区", "华南区", "华北区", "西南区", "海外区"],
          series: [{ name: "销售额 (万)", values: [342, 286, 245, 198, 164] }],
          paletteId: "academic",
          showDataLabels: true,
        },
      },
      {
        id: "bar-horizontal-stacked",
        chartType: "bar",
        glyph: "barStacked",
        label: "横向堆叠条形",
        desc: "横排多维度累计构成",
        attrs: {
          chartType: "bar",
          stacked: true,
          title: "部门项目进度分布",
          categories: ["产品部", "研发部", "设计部", "测试部"],
          series: [
            { name: "已完成", values: [18, 26, 14, 20] },
            { name: "进行中", values: [6, 10, 5, 7] },
            { name: "待启动", values: [3, 4, 2, 3] },
          ],
          paletteId: "forest",
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
    ],
  },
  {
    id: "trend",
    label: "折线与面积趋势",
    items: [
      {
        id: "line-multi",
        chartType: "line",
        glyph: "line",
        label: "多系列折线图",
        desc: "时间序列走势变化",
        attrs: {
          chartType: "line",
          title: "月度活跃用户趋势",
          categories: ["1月", "2月", "3月", "4月", "5月", "6月"],
          series: [
            { name: "2026年", values: [82, 95, 118, 134, 152, 176] },
            { name: "2025年", values: [64, 70, 86, 94, 108, 122] },
          ],
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
      {
        id: "line-smooth",
        chartType: "line",
        glyph: "lineSmooth",
        label: "平滑曲线图",
        desc: "柔和拟合连续波动",
        attrs: {
          chartType: "line",
          smooth: true,
          title: "响应耗时趋势 (ms)",
          categories: ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"],
          series: [
            { name: "P95", values: [42, 36, 58, 76, 68, 54] },
            { name: "P50", values: [18, 16, 26, 34, 30, 24] },
          ],
          paletteId: "academic",
          legendPos: "bottom",
        },
      },
      {
        id: "area-smooth",
        chartType: "area",
        glyph: "area",
        label: "平滑面积图",
        desc: "趋势与累计量感展示",
        attrs: {
          chartType: "area",
          smooth: true,
          title: "累计文档创建量",
          categories: ["W1", "W2", "W3", "W4", "W5", "W6"],
          series: [{ name: "文档数", values: [120, 185, 240, 310, 420, 530] }],
          paletteId: "forest",
          showDataLabels: true,
        },
      },
      {
        id: "area-stacked",
        chartType: "area",
        glyph: "areaStacked",
        label: "堆叠面积图",
        desc: "多层来源随时间演变",
        attrs: {
          chartType: "area",
          stacked: true,
          smooth: true,
          title: "流量来源趋势",
          categories: ["1月", "2月", "3月", "4月", "5月"],
          series: [
            { name: "自然搜索", values: [40, 48, 56, 65, 74] },
            { name: "社区口碑", values: [22, 28, 36, 44, 52] },
            { name: "广告投放", values: [18, 20, 22, 24, 26] },
          ],
          paletteId: "pastel",
          legendPos: "bottom",
        },
      },
    ],
  },
  {
    id: "advanced",
    label: "组合与转化分析",
    items: [
      {
        id: "combo-col-line",
        chartType: "combo",
        glyph: "combo",
        label: "柱线组合图",
        desc: "柱状规模 + 折线目标走势",
        attrs: {
          chartType: "combo",
          smooth: true,
          title: "销售额与目标达成走势",
          categories: ["Q1", "Q2", "Q3", "Q4"],
          series: [
            { name: "实际营收", values: [140, 178, 205, 248] },
            { name: "目标基准", values: [130, 165, 195, 230] },
          ],
          paletteId: "office",
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
      {
        id: "funnel-conversion",
        chartType: "funnel",
        glyph: "funnel",
        label: "转化漏斗图",
        desc: "全链路阶段留存与转化率",
        attrs: {
          chartType: "funnel",
          title: "用户注册转化漏斗",
          categories: ["曝光访问", "点击详情", "创建账号", "激活使用", "付费订阅"],
          series: [{ name: "人数", values: [10000, 6200, 3400, 1850, 720] }],
          paletteId: "academic",
          legendPos: "none",
          showDataLabels: true,
        },
      },
    ],
  },
  {
    id: "share",
    label: "占比结构",
    items: [
      {
        id: "pie-classic",
        chartType: "pie",
        glyph: "pie",
        label: "经典饼图",
        desc: "各部分占比结构一目了然",
        attrs: {
          chartType: "pie",
          title: "市场份额占比",
          categories: ["核心产品", "增值服务", "企业定制", "生态合作"],
          series: [{ name: "占比", values: [46, 26, 18, 10] }],
          legendPos: "right",
          showDataLabels: true,
        },
      },
      {
        id: "donut-modern",
        chartType: "donut",
        glyph: "donut",
        label: "现代环形图",
        desc: "中心汇总指标 + 占比环",
        attrs: {
          chartType: "donut",
          title: "年度预算分配 (万)",
          categories: ["研发投入", "市场增长", "基础设施", "运营支持"],
          series: [{ name: "预算", values: [420, 260, 180, 140] }],
          paletteId: "vivid",
          legendPos: "right",
          showDataLabels: true,
        },
      },
    ],
  },
  {
    id: "multi",
    label: "分布、多维与大屏",
    items: [
      {
        id: "scatter-corr",
        chartType: "scatter",
        glyph: "scatter",
        label: "双变量散点图",
        desc: "样本离散与相关性分布",
        attrs: {
          chartType: "scatter",
          title: "投入与产出相关性",
          categories: ["组A", "组B", "组C", "组D", "组E", "组F"],
          series: [
            { name: "实验组", values: [42, 68, 84, 76, 95, 112] },
            { name: "对照组", values: [30, 44, 52, 48, 60, 66] },
          ],
          legendPos: "bottom",
        },
      },
      {
        id: "bubble-weight",
        chartType: "bubble",
        glyph: "bubble",
        label: "三维度气泡图",
        desc: "位置与气泡面积表达权重",
        attrs: {
          chartType: "bubble",
          title: "产品矩阵价值分布",
          categories: ["A线", "B线", "C线", "D线", "E线"],
          series: [{ name: "综合权重", values: [35, 88, 62, 110, 48] }],
          paletteId: "vivid",
          showDataLabels: true,
        },
      },
      {
        id: "radar-profile",
        chartType: "radar",
        glyph: "radar",
        label: "多维雷达图",
        desc: "多指标能力画像对比",
        attrs: {
          chartType: "radar",
          title: "版本能力五维评估",
          categories: ["性能", "保真度", "易用性", "扩展性", "稳定性"],
          series: [
            { name: "当前版本", values: [90, 94, 88, 86, 92] },
            { name: "上一版本", values: [72, 76, 70, 68, 78] },
          ],
          paletteId: "office",
          legendPos: "bottom",
        },
      },
      {
        id: "column-dark-board",
        chartType: "column",
        glyph: "columnDark",
        label: "深色大屏柱图",
        desc: "暗黑高对比演示风格",
        attrs: {
          chartType: "column",
          stylePreset: "dark",
          paletteId: "vivid",
          title: "核心指标大屏对比",
          categories: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          series: [
            { name: "吞吐量", values: [86, 104, 98, 126, 142] },
            { name: "峰值", values: [110, 128, 120, 150, 168] },
          ],
          legendPos: "bottom",
          showDataLabels: true,
        },
      },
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

/** 12 个数学函数图像预设，按 4 个学科分类，支持一键直插与二次编辑。 */
export const FUNCTION_PLOT_GROUPS: readonly FunctionPlotPresetGroup[] = [
  {
    id: "algebra",
    label: "代数与多项式",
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
        id: "reciprocal",
        label: "反比例双曲线",
        formula: "y = 1 / x",
        spec: {
          title: "反比例函数图像",
          expressions: "1 / x",
          xMin: "-6",
          xMax: "6",
          yMin: "-5",
          yMax: "5",
          strokeColor: "#DC2626",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
    ],
  },
  {
    id: "exp-ml",
    label: "指数、对数与激活函数",
    items: [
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
      {
        id: "sigmoid",
        label: "Sigmoid 逻辑斯蒂",
        formula: "1 / (1 + e^(-x))",
        spec: {
          title: "Sigmoid 激活函数",
          expressions: "1 / (1 + exp(-x))",
          xMin: "-6",
          xMax: "6",
          yMin: "-0.2",
          yMax: "1.2",
          strokeColor: "#7C3AED",
          strokeWidth: 2.2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "tanh",
        label: "双曲正切 Tanh",
        formula: "tanh(x)",
        spec: {
          title: "双曲正切函数 tanh(x)",
          expressions: "tanh(x)",
          xMin: "-5",
          xMax: "5",
          yMin: "-1.4",
          yMax: "1.4",
          strokeColor: "#059669",
          strokeWidth: 2.2,
          showGrid: true,
          showLegend: true,
        },
      },
    ],
  },
  {
    id: "trig-wave",
    label: "三角与信号波动",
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
      {
        id: "beat-wave",
        label: "拍频合成波",
        formula: "sin(5x) + sin(5.8x)",
        spec: {
          title: "双频合成拍频波形",
          expressions: "sin(5*x) + sin(5.8*x)",
          xMin: "0",
          xMax: "16",
          yMin: "-2.4",
          yMax: "2.4",
          strokeColor: "#0284C7",
          strokeWidth: 1.8,
          showGrid: true,
          showLegend: true,
        },
      },
    ],
  },
  {
    id: "prob-calc",
    label: "概率分布与微积分",
    items: [
      {
        id: "gaussian",
        label: "标准正态分布",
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
        id: "laplace",
        label: "拉普拉斯分布",
        formula: "0.5·e^(-|x|)",
        spec: {
          title: "拉普拉斯双指数分布",
          expressions: "0.5 * exp(-abs(x))",
          xMin: "-5",
          xMax: "5",
          yMin: "-0.1",
          yMax: "0.65",
          strokeColor: "#EA580C",
          strokeWidth: 2,
          showGrid: true,
          showLegend: true,
        },
      },
      {
        id: "taylor-sin",
        label: "泰勒多项式逼近",
        formula: "sin(x) vs x - x³/6",
        spec: {
          title: "正弦函数三阶泰勒逼近",
          expressions: "sin(x)\nx - x^3 / 6",
          xMin: "-3.5",
          xMax: "3.5",
          yMin: "-2",
          yMax: "2",
          strokeColor: "#2563EB",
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

/** 14 套图示模板按 3 组有序编排，完整示范 Mermaid 全图种与 SVG 商务信息图能力。 */
export const VISUAL_DIAGRAM_GROUPS: readonly VisualDiagramPresetGroup[] = [
  {
    id: "mermaid-eng",
    label: "Mermaid 流程与工程",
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
        id: "architecture",
        label: "系统分层架构图",
        desc: "接入层 / 服务层 / 存储层",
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
        id: "sequence",
        label: "接口调用时序图",
        desc: "多角色异步交互与返回",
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
      {
        id: "er",
        label: "数据库 ER 关系图",
        desc: "实体字段与一对多关联",
        spec: {
          kind: "mermaid",
          alt: "数据库实体关系图",
          spec: `erDiagram
  USER ||--o{ DOCUMENT : owns
  DOCUMENT ||--|{ REVISION : has
  USER {
    string id PK
    string name
  }
  DOCUMENT {
    string id PK
    string title
  }
  REVISION {
    int version PK
    string updatedAt
  }`,
        },
      },
      {
        id: "class",
        label: "面向对象类图",
        desc: "继承、接口与方法签名",
        spec: {
          kind: "mermaid",
          alt: "文档引擎类图",
          spec: `classDiagram
  class DocumentEngine {
    +open(path)
    +save(patch)
  }
  class DocxEngine {
    +patchXml()
  }
  class PptxEngine {
    +renderSlide()
  }
  DocumentEngine <|-- DocxEngine
  DocumentEngine <|-- PptxEngine`,
        },
      },
    ],
  },
  {
    id: "mermaid-plan",
    label: "Mermaid 规划与产品",
    items: [
      {
        id: "mindmap",
        label: "主题思维导图",
        desc: "目标拆解与层级发散",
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
        id: "gantt",
        label: "项目排期甘特图",
        desc: "阶段任务、依赖与周期",
        spec: {
          kind: "mermaid",
          alt: "项目排期甘特图",
          spec: `gantt
  title 版本迭代排期
  dateFormat YYYY-MM-DD
  section 方案设计
  需求评审 :a1, 2026-04-01, 4d
  架构定稿 :after a1, 4d
  section 研发验收
  核心实现 :2026-04-09, 10d
  压测发布 :2026-04-19, 5d`,
        },
      },
      {
        id: "quadrant",
        label: "优先级四象限图",
        desc: "价值 vs 复杂度决策矩阵",
        spec: {
          kind: "mermaid",
          alt: "需求优先级四象限图",
          spec: `quadrantChart
  title 需求价值与投入评估
  x-axis 低投入 --> 高投入
  y-axis 低价值 --> 高价值
  quadrant-1 战略攻坚
  quadrant-2 优先速赢
  quadrant-3 暂缓观察
  quadrant-4 谨慎评估
  页码持久化: [0.28, 0.86]
  图表拓展: [0.42, 0.78]
  实时协同: [0.82, 0.88]
  皮肤市场: [0.72, 0.30]`,
        },
      },
      {
        id: "timeline",
        label: "里程碑时间线",
        desc: "按时间轴展示关键节点",
        spec: {
          kind: "mermaid",
          alt: "产品演进时间线",
          spec: `timeline
  title 产品演进里程碑
  Q1 : 引擎底座上线 : 原生预览保真
  Q2 : 富对象编辑器 : 图表与形状体系
  Q3 : 智能辅助写作 : 全链路自动化压测
  Q4 : 企业版发布 : 多格式协同交付`,
        },
      },
    ],
  },
  {
    id: "svg",
    label: "SVG 商务信息图",
    items: [
      {
        id: "svg-cards",
        label: "三阶段流程卡片",
        desc: "横向递进步骤卡片",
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
      {
        id: "svg-swot",
        label: "四象限 SWOT 矩阵",
        desc: "优势 / 劣势 / 机会 / 威胁",
        spec: {
          kind: "svg",
          alt: "SWOT 四象限分析矩阵",
          spec: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 260" width="520" height="260">
  <rect x="14" y="14" width="238" height="110" rx="10" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.5"/>
  <text x="32" y="42" font-size="14" font-weight="700" fill="#1D4ED8">S · 优势 (Strengths)</text>
  <text x="32" y="68" font-size="11.5" fill="#334155">• 原生 DOCX 双向保真引擎</text>
  <text x="32" y="90" font-size="11.5" fill="#334155">• 本地离线高速响应体验</text>
  <rect x="268" y="14" width="238" height="110" rx="10" fill="#FEF2F2" stroke="#EF4444" stroke-width="1.5"/>
  <text x="286" y="42" font-size="14" font-weight="700" fill="#B91C1C">W · 劣势 (Weaknesses)</text>
  <text x="286" y="68" font-size="11.5" fill="#334155">• 复杂宏与冷门插件兼容待补齐</text>
  <text x="286" y="90" font-size="11.5" fill="#334155">• 模板生态仍在快速建设期</text>
  <rect x="14" y="136" width="238" height="110" rx="10" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
  <text x="32" y="164" font-size="14" font-weight="700" fill="#047857">O · 机会 (Opportunities)</text>
  <text x="32" y="190" font-size="11.5" fill="#334155">• AI 深度协同文档生产趋势</text>
  <text x="32" y="212" font-size="11.5" fill="#334155">• 政企本地化隐私安全刚需</text>
  <rect x="268" y="136" width="238" height="110" rx="10" fill="#FFFBEB" stroke="#F59E0B" stroke-width="1.5"/>
  <text x="286" y="164" font-size="14" font-weight="700" fill="#B45309">T · 威胁 (Threats)</text>
  <text x="286" y="190" font-size="11.5" fill="#334155">• 传统云办公巨头生态绑定</text>
  <text x="286" y="212" font-size="11.5" fill="#334155">• 多端格式演进标准持续变化</text>
</svg>`,
        },
      },
      {
        id: "svg-pyramid",
        label: "三层金字塔模型",
        desc: "战略 / 战术 / 执行层级",
        spec: {
          kind: "svg",
          alt: "三层金字塔架构模型",
          spec: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 240" width="480" height="240">
  <polygon points="240,18 308,82 172,82" fill="#2563EB"/>
  <text x="240" y="64" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">愿景与战略</text>
  <polygon points="164,90 316,90 368,154 112,154" fill="#0EA5E9"/>
  <text x="240" y="128" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">核心能力与产品矩阵</text>
  <polygon points="104,162 376,162 430,224 50,224" fill="#14B8A6"/>
  <text x="240" y="199" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">工程底座 · 数据安全 · 质量体系</text>
</svg>`,
        },
      },
      {
        id: "svg-cycle",
        label: "增长闭环飞轮",
        desc: "四节点循环迭代模型",
        spec: {
          kind: "svg",
          alt: "核心增长闭环飞轮",
          spec: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 220" width="460" height="220">
  <circle cx="230" cy="110" r="68" fill="none" stroke="#CBD5E1" stroke-width="3" stroke-dasharray="6 4"/>
  <rect x="165" y="14" width="130" height="40" rx="20" fill="#EFF6FF" stroke="#2563EB" stroke-width="1.6"/>
  <text x="230" y="39" text-anchor="middle" font-size="13" font-weight="600" fill="#1E3A8A">1. 洞察需求</text>
  <rect x="314" y="90" width="130" height="40" rx="20" fill="#ECFDF5" stroke="#059669" stroke-width="1.6"/>
  <text x="379" y="115" text-anchor="middle" font-size="13" font-weight="600" fill="#065F46">2. 快速构建</text>
  <rect x="165" y="166" width="130" height="40" rx="20" fill="#FFFBEB" stroke="#D97706" stroke-width="1.6"/>
  <text x="230" y="191" text-anchor="middle" font-size="13" font-weight="600" fill="#92400E">3. 数据验证</text>
  <rect x="16" y="90" width="130" height="40" rx="20" fill="#F5F3FF" stroke="#7C3AED" stroke-width="1.6"/>
  <text x="81" y="115" text-anchor="middle" font-size="13" font-weight="600" fill="#5B21B6">4. 持续迭代</text>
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
  {
    id: "music-pinyin",
    label: "音乐与声调",
    items: [
      "♩", "♪", "♫", "♬", "♭", "♮", "♯", "𝄞", "𝄢", "𝄡", "𝄻", "𝄼", "𝄽", "𝄾", "𝄆", "𝄇", "𝄐",
      "ˉ", "ˊ", "ˇ", "ˋ",
      "ā", "á", "ǎ", "à", "ō", "ó", "ǒ", "ò", "ē", "é", "ě", "è",
      "ī", "í", "ǐ", "ì", "ū", "ú", "ǔ", "ù", "ǖ", "ǘ", "ǚ", "ǜ",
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

export interface PageNumberPlacementOption {
  value: PageNumberPlacement;
  group: "footer" | "header";
  label: string;
  hint: string;
}

/** 声明式页码位置选项（与页眉/页脚富文本正文解耦，支持奇偶页外侧/内侧自动镜像与独立底行）。 */
export const PAGE_NUMBER_PLACEMENT_OPTIONS: readonly PageNumberPlacementOption[] = [
  { value: "footer-left", group: "footer", label: "底端居左", hint: "左" },
  { value: "footer-center", group: "footer", label: "底端居中", hint: "中" },
  { value: "footer-right", group: "footer", label: "底端居右", hint: "右" },
  { value: "footer-outside", group: "footer", label: "奇偶页外侧", hint: "奇右 · 偶左" },
  { value: "footer-inside", group: "footer", label: "奇偶页内侧", hint: "奇左 · 偶右" },
  { value: "footer-below-center", group: "footer", label: "独立底行", hint: "正文下方居中" },
  { value: "header-left", group: "header", label: "顶端居左", hint: "左" },
  { value: "header-center", group: "header", label: "顶端居中", hint: "中" },
  { value: "header-right", group: "header", label: "顶端居右", hint: "右" },
  { value: "header-outside", group: "header", label: "顶端奇偶外侧", hint: "奇右 · 偶左" },
];

export const PAGE_NUMBER_TEMPLATE_OPTIONS = [
  { value: "{PAGE}", label: "1" },
  { value: "- {PAGE} -", label: "- 1 -" },
  { value: "第 {PAGE} 页", label: "第 1 页" },
  { value: "第 {PAGE} 页 / 共 {NUMPAGES} 页", label: "第 1 页 / 共 3 页" },
  { value: "{PAGE} / {NUMPAGES}", label: "1 / 3" },
] as const;

export const PAGE_NUMBER_FONT_OPTIONS = [
  { value: "", label: "跟随正文" },
  { value: "SimSun, 宋体, serif", label: "宋体" },
  { value: "SimHei, 黑体, sans-serif", label: "黑体" },
  { value: "Microsoft YaHei, 微软雅黑, sans-serif", label: "微软雅黑" },
  { value: "Arial, Helvetica, sans-serif", label: "Arial" },
  { value: "Times New Roman, serif", label: "Times New Roman" },
  { value: "Georgia, serif", label: "Georgia" },
] as const;

export const PAGE_NUMBER_SIZE_OPTIONS = [8, 9, 10, 10.5, 11, 12, 14] as const;

export const PAGE_NUMBER_FORMAT_OPTIONS = [
  { value: "decimal", label: "1, 2, 3" },
  { value: "upperRoman", label: "I, II, III" },
  { value: "lowerRoman", label: "i, ii, iii" },
  { value: "upperLetter", label: "A, B, C" },
  { value: "lowerLetter", label: "a, b, c" },
] as const;

/** 剥离文本中的页码占位模板（供关闭/移除页码时使用，保留用户自定义文字）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-422
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=InsertPresetText | out=TokenStrippedText | does_not=own_decision
 */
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
