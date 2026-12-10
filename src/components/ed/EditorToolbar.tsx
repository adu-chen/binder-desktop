import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { encodeFnPlotAlt } from "./extensions/ResizableImage";
import {
  CANVAS_BG_PRESETS,
  CONTENT_WIDTH_OPTIONS,
  DEFAULT_CONTENT_WIDTH,
  MARGIN_PRESETS,
  marginPresetFromMm,
  marginPresetToMm,
  paperKindFromPageSetup,
  setCanvasBg,
  useCanvasBg,
  type ContentWidth,
  type EdViewPrefs,
  type MarginPreset,
  type PaperKind,
  type PaperOrientation,
} from "../../store/edViewPrefsStore";
import { useResolvedTheme } from "../../store/themeStore";
import type { PageSetupMeta, WatermarkStyle } from "../../services/docService";
import { edStore, type EditFormat, type TabState } from "../../store/edStore";
import {
  FunctionPlotDialog,
  buildSvgFromFunctionPlotSpec,
  rasterizeSvgToPngDataUrl,
  type FunctionPlotSpec,
} from "./FunctionPlotDialog";
import { VisualDiagramDialog, type VisualDiagramSpec } from "./VisualDiagramDialog";
import { MusicScoreDialog } from "./MusicScoreDialog";
import { ABC_SCORE_TEMPLATES } from "../../services/edVisualRender";
import {
  CHART_GROUPS,
  EXTRA_SYMBOL_CATEGORIES,
  FUNCTION_PLOT_GROUPS,
  PAGE_NUMBER_PLACEMENT_OPTIONS,
  SHAPE_GROUPS,
  VISUAL_DIAGRAM_GROUPS,
  stripPageNumberTokens,
  type ChartGlyphVariant,
} from "./insertGalleryPresets";
import type { PageNumberRule, PageObjectParagraph } from "../../documentLayout/semantics";
import { encodeVisualAssetAlt } from "./extensions/ResizableImage";
import {
  importProjectImageData,
  writeEditMedia,
} from "../../services/docService";
import { triggerActiveSave } from "../../services/edLocate";
import { formatShortcut } from "../../services/commandRegistry";
import {
  isBrowserOpenablePath,
  listOpenApps,
  type OpenAppCandidate,
  type OpenExternalOptions,
} from "../../services/prvService";
import {
  applyToneToSyllable,
  buildPinyinEntries,
  normalizeNumberedPinyin,
  type PinyinCharEntry,
  type PinyinToneMode,
} from "../../services/pinyinHelper";
import { TbBtn } from "./edToolbarParts";
import { canRunEdCommand, isEdCommandActive, runEdCommand } from "./edCommands";
import { listLocalFonts } from "../../services/fontService";
import { ToolIcon, type ToolIconName } from "./editorToolbarIcons";
import {
  RibbonContextualPanels,
  detectRibbonContext,
  type ContextualRibbonTab,
} from "./RibbonContextualTabs";
import type { NoteConvertAction, NoteDropdownItem, NoteSettings } from "./noteSettings";
import { insertSmartCaption, type CaptionKind } from "./captionHelper";
import { StylesGalleryDock } from "./StylesGalleryDock";
import { ReviewCommentsDock, ReviewDiffDock, ReviewEncryptMenu } from "./ReviewDocks";
import { UnsavedChangesDock } from "./UnsavedChangesDock";
import type { UnsavedChangesController } from "./unsavedChangesModel";
import {
  DOCUMENT_THEMES,
  applyDocumentThemeToEditor,
  composeHeaderFooterParagraphsWithPageNumberRule,
  parseHeaderFooterTextToSpecs,
  recordDocxV2HeaderFooterOverride,
  recordDocxV2NoteOverride,
  recordDocxV2RichHeaderFooterOverride,
  type BuiltinStyleId,
  type DocumentThemeId,
} from "../../docxEngine/index";

const PAPER_SIZE_OPTIONS: ReadonlyArray<{ value: PaperKind; label: string; sublabel: string }> = [
  { value: "A4", label: "A4", sublabel: "210×297mm" },
  { value: "A3", label: "A3", sublabel: "297×420mm" },
  { value: "A5", label: "A5", sublabel: "148×210mm" },
  { value: "B5", label: "B5", sublabel: "182×257mm" },
  { value: "Letter", label: "Letter", sublabel: "216×279mm" },
  { value: "Legal", label: "Legal", sublabel: "216×356mm" },
];
const CHINESE_FONT_SIZES = [
  { label: "初号 (42pt)", pt: 42 },
  { label: "小初 (36pt)", pt: 36 },
  { label: "一号 (26pt)", pt: 26 },
  { label: "小一 (24pt)", pt: 24 },
  { label: "二号 (22pt)", pt: 22 },
  { label: "小二 (18pt)", pt: 18 },
  { label: "三号 (16pt)", pt: 16 },
  { label: "小三 (15pt)", pt: 15 },
  { label: "四号 (14pt)", pt: 14 },
  { label: "小四 (12pt)", pt: 12 },
  { label: "五号 (10.5pt)", pt: 10.5 },
  { label: "小五 (9pt)", pt: 9 },
  { label: "六号 (7.5pt)", pt: 7.5 },
  { label: "小六 (6.5pt)", pt: 6.5 },
  { label: "七号 (5.5pt)", pt: 5.5 },
  { label: "八号 (5pt)", pt: 5 },
] as const;
const FONT_SIZES = [5, 5.5, 6.5, 7.5, 8, 9, 10, 10.5, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 36, 42, 48, 72] as const;
const MODERN_COVER_PRESETS = [
  { id: "minimal", coverStyle: "minimal" as const, accentColor: "#0F172A", label: "极简封面", title: "文档标题", subtitle: "副标题与核心摘要", author: "作者 · Binder" },
  { id: "business", coverStyle: "accent" as const, accentColor: "#156082", label: "商务封面", title: "2026 年度商业分析报告", subtitle: "季度复盘与增长策略", author: "战略分析部" },
  { id: "academic", coverStyle: "academic" as const, accentColor: "#1E3A5F", label: "学术封面", title: "研究论文题目", subtitle: "Abstract / 关键研究结论", author: "研究者 · 实验室" },
  { id: "sidebar", coverStyle: "accent" as const, accentColor: "#0F766E", label: "侧线封面", title: "项目技术方案书", subtitle: "架构设计与演进路线", author: "研发团队" },
  { id: "darkblock", coverStyle: "darkblock" as const, accentColor: "#156082", label: "深色块封面", title: "产品发布白皮书", subtitle: "版本亮点与能力矩阵", author: "产品中心" },
] as const;
const LINE_SPACINGS = ["1", "1.15", "1.5", "2", "2.5", "3"] as const;
const SPACE_PT_OPTIONS = ["0pt", "4pt", "6pt", "8pt", "12pt", "18pt", "24pt"] as const;
// 专业 Office 10 列 × 6 行主题色板（主色 + 5 档明暗渐变）
const OFFICE_THEME_COLORS: ReadonlyArray<string> = [
  // Row 1: 主色
  "#FFFFFF", "#000000", "#E7E6E6", "#44546A", "#156082", "#E97132", "#196B24", "#0F9ED5", "#A02B93", "#4EA72E",
  // Row 2: 浅 80%
  "#F2F2F2", "#7F7F7F", "#D0CECE", "#D6DCE4", "#DAE9F8", "#FBE3D6", "#D9F2D0", "#CAEEFB", "#F2CEEF", "#D9F2D0",
  // Row 3: 浅 60%
  "#D9D9D9", "#595959", "#AEAAAA", "#ADB9CA", "#B5D5F2", "#F7C7AC", "#B4E5A2", "#96DCF8", "#E59EDD", "#B4E5A2",
  // Row 4: 浅 40%
  "#BFBFBF", "#3F3F3F", "#757171", "#8496B0", "#83BBE5", "#F2AA84", "#8ED973", "#61CBF3", "#D86DCD", "#8ED973",
  // Row 5: 深 25%
  "#A6A6A6", "#262626", "#3A3838", "#323F4F", "#0F4761", "#C04F15", "#13501B", "#0B76A0", "#78206E", "#3B7D23",
  // Row 6: 深 50%
  "#808080", "#0D0D0D", "#161616", "#222B35", "#0A3041", "#80350E", "#0C3512", "#074F69", "#50164A", "#275317",
];
const OFFICE_STANDARD_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: "深红", hex: "#C00000" },
  { label: "正红", hex: "#FF0000" },
  { label: "橙色", hex: "#FFC000" },
  { label: "黄色", hex: "#FFFF00" },
  { label: "浅绿", hex: "#92D050" },
  { label: "绿色", hex: "#00B050" },
  { label: "浅蓝", hex: "#00B0F0" },
  { label: "蓝色", hex: "#0070C0" },
  { label: "深蓝", hex: "#002060" },
  { label: "紫色", hex: "#7030A0" },
];
const OFFICE_HIGHLIGHT_SWATCHES: ReadonlyArray<{ label: string; hex: string }> = [
  { label: "荧光黄", hex: "#FEF08A" },
  { label: "亮绿", hex: "#BBF7D0" },
  { label: "青蓝", hex: "#A5F3FC" },
  { label: "品红", hex: "#F5D0FE" },
  { label: "晴空蓝", hex: "#BAE6FD" },
  { label: "珊瑚红", hex: "#FECACA" },
  { label: "深海蓝", hex: "#BFDBFE" },
  { label: "青瓷绿", hex: "#99F6E4" },
  { label: "薄荷绿", hex: "#D9F99D" },
  { label: "丁香紫", hex: "#E9D5FF" },
  { label: "琥珀橙", hex: "#FED7AA" },
  { label: "暖米黄", hex: "#FEF9C3" },
  { label: "樱花粉", hex: "#FBCFE8" },
  { label: "浅灰", hex: "#E2E8F0" },
  { label: "深灰", hex: "#CBD5E1" },
];
const PARAGRAPH_SHADING_SWATCHES = [
  { label: "无底纹", hex: "" },
  { label: "极简灰", hex: "#F8FAFC" },
  { label: "浅云蓝", hex: "#EFF6FF" },
  { label: "暖米黄", hex: "#FEFCE8" },
  { label: "浅竹绿", hex: "#F0FDF4" },
  { label: "浅珊红", hex: "#FEF2F2" },
] as const;
const PAGE_COLOR_PRESETS = [
  { label: "默认纸色", hex: "" },
  { label: "护眼米黄", hex: "#FAF8F5" },
  { label: "羊皮纸暖色", hex: "#FDF6E3" },
  { label: "豆沙护眼绿", hex: "#EBF5EE" },
  { label: "极简浅灰", hex: "#F4F6F8" },
  { label: "淡雅天蓝", hex: "#EFF6FF" },
  { label: "柔和樱粉", hex: "#FDF2F8" },
  { label: "浅薰衣草", hex: "#F5F3FF" },
] as const;
const WATERMARK_PRESETS = ["", "机密", "内部资料", "草稿", "样本", "严禁复制"] as const;
const ORDERED_LIST_STYLES = [
  { value: "1", label: "1, 2, 3" },
  { value: "A", label: "A, B, C" },
  { value: "a", label: "a, b, c" },
  { value: "I", label: "I, II, III" },
  { value: "i", label: "i, ii, iii" },
] as const;
const BULLET_STYLE_OPTIONS = [
  { value: "disc", glyph: "●", label: "实心圆点" },
  { value: "circle", glyph: "○", label: "空心圆点" },
  { value: "square", glyph: "■", label: "实心方块" },
  { value: "diamond", glyph: "◆", label: "菱形符号" },
  { value: "check", glyph: "✓", label: "勾选符号" },
] as const;
const UNDERLINE_STYLE_OPTIONS = [
  { value: "solid", glyph: "—", label: "实线下划线" },
  { value: "double", glyph: "═", label: "双下划线" },
  { value: "dashed", glyph: "╌", label: "虚线下划线" },
  { value: "dotted", glyph: "┈", label: "点线下划线" },
  { value: "wavy", glyph: "〰", label: "波浪下划线" },
] as const;
const LETTER_SPACING_OPTIONS = [
  { value: "-0.04em", glyph: "80%", label: "紧缩 80%" },
  { value: "", glyph: "100%", label: "标准 100%" },
  { value: "0.08em", glyph: "120%", label: "宽松 120%" },
  { value: "0.18em", glyph: "150%", label: "加宽 150%" },
  { value: "0.32em", glyph: "200%", label: "超宽 200%" },
] as const;
const HEADER_FOOTER_TEMPLATES = [
  { id: "official", label: "公文标准（居中页码）", shortLabel: "公文", header: "", footer: "- {PAGE} -", headerAlign: "left" as const, footerAlign: "center" as const, headerBorderRule: false, showPageNumber: true, hasHeader: false, hasFooter: true, hasRule: false },
  { id: "academic", label: "学术论文（页眉标题+分隔线+页码）", shortLabel: "学术", header: "学术论文草稿", footer: "第 {PAGE} 页", headerAlign: "right" as const, footerAlign: "center" as const, headerBorderRule: true, showPageNumber: true, hasHeader: true, hasFooter: true, hasRule: true },
  { id: "business", label: "商务报告（页眉+分隔线+共N页）", shortLabel: "商务", header: "内部资料 · 商务报告", footer: "第 {PAGE} 页 / 共 {NUMPAGES} 页", headerAlign: "left" as const, footerAlign: "center" as const, headerBorderRule: true, showPageNumber: true, hasHeader: true, hasFooter: true, hasRule: true },
  { id: "minimal", label: "极简页码（右对齐页码）", shortLabel: "极简", header: "", footer: "{PAGE}", headerAlign: "left" as const, footerAlign: "right" as const, headerBorderRule: false, showPageNumber: true, hasHeader: false, hasFooter: true, hasRule: false },
  { id: "clear", label: "清空页眉页脚", shortLabel: "清空", header: "", footer: "", headerAlign: "left" as const, footerAlign: "center" as const, headerBorderRule: false, showPageNumber: false, hasHeader: false, hasFooter: false, hasRule: false },
] as const;
const SYMBOL_CATEGORIES = [
  {
    id: "common",
    label: "常用",
    items: [
      "—", "–", "…", "·", "•", "§", "¶", "†", "‡", "©", "®", "™", "℃", "℉", "°", "‰", "‱", "№",
      "±", "×", "÷", "≤", "≥", "≠", "≈", "∞", "√", "µ", "★", "☆", "✓", "✔", "✗", "✘", "☑", "☐",
      "●", "○", "■", "□", "◆", "◇", "▲", "△", "▼", "▽", "♠", "♣", "♥", "♦", "♪", "♫", "☀", "☁",
    ],
  },
  {
    id: "greek",
    label: "希腊字母",
    items: [
      "α", "β", "γ", "δ", "ε", "ζ", "η", "θ", "ι", "κ", "λ", "μ",
      "ν", "ξ", "ο", "π", "ρ", "σ", "τ", "υ", "φ", "χ", "ψ", "ω",
      "Α", "Β", "Γ", "Δ", "Ε", "Ζ", "Η", "Θ", "Ι", "Κ", "Λ", "Μ",
      "Ν", "Ξ", "Ο", "Π", "Ρ", "Σ", "Τ", "Υ", "Φ", "Χ", "Ψ", "Ω",
      "ϑ", "ϕ", "ϖ", "ϱ", "ς", "ϵ",
    ],
  },
  {
    id: "roman",
    label: "罗马序号",
    items: [
      "Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ", "Ⅸ", "Ⅹ", "Ⅺ", "Ⅻ",
      "ⅰ", "ⅱ", "ⅲ", "ⅳ", "ⅴ", "ⅵ", "ⅶ", "ⅷ", "ⅸ", "ⅹ", "ⅺ", "ⅻ",
      "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫",
      "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
      "⑴", "⑵", "⑶", "⑷", "⑸", "⑹", "⑺", "⑻", "⑼", "⑽",
      "㈠", "㈡", "㈢", "㈣", "㈤", "㈥", "㈦", "㈧", "㈨", "㈩",
      "Ⓐ", "Ⓑ", "Ⓒ", "Ⓓ", "Ⓔ", "Ⓕ", "Ⓖ", "Ⓗ", "Ⓘ", "Ⓙ",
    ],
  },
  {
    id: "math",
    label: "数学运算",
    items: [
      "∀", "∃", "∄", "∈", "∉", "∋", "⊂", "⊃", "⊄", "⊆", "⊇", "∪", "∩", "∅", "∖",
      "∑", "∏", "∐", "∫", "∬", "∭", "∮", "∂", "∇", "∆", "∞", "√", "∛", "∜", "∝",
      "∠", "∡", "⊥", "∥", "∦", "≅", "≃", "∼", "≡", "≢", "≈", "≠", "≤", "≥", "≪", "≫",
      "±", "∓", "×", "÷", "⋅", "∘", "⊗", "⊕", "¬", "∧", "∨", "⊤", "⊥", "⊢", "⊨", "∴", "∵",
    ],
  },
  {
    id: "arrows",
    label: "箭头方向",
    items: [
      "←", "→", "↑", "↓", "↔", "↕", "↖", "↗", "↘", "↙",
      "⇐", "⇒", "⇑", "⇓", "⇔", "⇕", "⇖", "⇗", "⇘", "⇙",
      "⟵", "⟶", "⟷", "⟸", "⟹", "⟺", "↦", "↤", "↩", "↪",
      "↺", "↻", "↰", "↱", "↲", "↳", "⇄", "⇅", "⇆", "⇇", "⇉", "⇈", "⇊",
      "➜", "➔", "➤", "➥", "➦", "➧", "➨",
    ],
  },
  {
    id: "units",
    label: "单位货币",
    items: [
      "¥", "$", "€", "£", "₩", "₹", "₽", "₿", "¢", "¤", "฿", "₫",
      "℃", "℉", "K", "Å", "Ω", "℧", "㎜", "㎝", "㎞", "㎡", "㎥",
      "㎎", "㎏", "㎖", "㎗", "㎘", "㎐", "㎑", "㎒", "㎓", "㎔",
      "㎴", "㎵", "㎶", "㎷", "㎸", "㎹", "㎺", "㎻", "㎼", "㎽", "㎾", "㎿",
      "㍱", "㍲", "㍳", "㍴", "㍵", "㍶",
    ],
  },
  {
    id: "box",
    label: "方框图形",
    items: [
      "┌", "┬", "┐", "├", "┼", "┤", "└", "┴", "┘", "─", "│",
      "╔", "╦", "╗", "╠", "╬", "╣", "╚", "╩", "╝", "═", "║",
      "■", "□", "▪", "▫", "▬", "▮", "▯", "◆", "◇", "◈", "●", "○", "◎", "◉",
      "▲", "△", "▶", "▷", "▼", "▽", "◀", "◁", "★", "☆", "✦", "✧", "❖", "✿",
    ],
  },
  ...EXTRA_SYMBOL_CATEGORIES,
] as const;

function ShapeMiniIcon({ preset }: { preset: string }) {
  const s = {
    stroke: "currentColor",
    strokeWidth: 1.45,
    fill: "currentColor",
    fillOpacity: 0.1,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  const l = {
    stroke: "currentColor",
    strokeWidth: 1.6,
    fill: "none",
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg width="20" height="18" viewBox="0 0 24 20" aria-hidden="true" className="ed-rb-shape-svg">
      {preset === "rect" && <rect x="3" y="4" width="18" height="12" {...s} />}
      {preset === "roundRect" && <rect x="3" y="4" width="18" height="12" rx="3.5" {...s} />}
      {preset === "snipRect" && <path d="M6,4 H18 L21,7 V13 L18,16 H6 L3,13 V7 Z" {...s} />}
      {preset === "ellipse" && <ellipse cx="12" cy="10" rx="9" ry="6.5" {...s} />}
      {preset === "ring" && (
        <>
          <circle cx="12" cy="10" r="7" {...s} />
          <circle cx="12" cy="10" r="3.4" fill="var(--bg-surface, #fff)" stroke="currentColor" strokeWidth="1.2" />
        </>
      )}
      {preset === "arc" && <path d="M4,15 A9,9 0 0,1 20,15" {...l} />}
      {(preset === "diamond" || preset === "flowDecision") && <polygon points="12,2.5 21,10 12,17.5 3,10" {...s} />}
      {preset === "triangle" && <polygon points="12,3 21,17 3,17" {...s} />}
      {preset === "rightTriangle" && <polygon points="4,3 20,17 4,17" {...s} />}
      {(preset === "parallelogram" || preset === "flowData") && <polygon points="7,4 21,4 17,16 3,16" {...s} />}
      {preset === "trapezoid" && <polygon points="7,4 17,4 21,16 3,16" {...s} />}
      {preset === "pentagon" && <polygon points="12,2.5 20.5,8.6 17.2,17.5 6.8,17.5 3.5,8.6" {...s} />}
      {preset === "hexagon" && <polygon points="7,3 17,3 21.5,10 17,17 7,17 2.5,10" {...s} />}
      {preset === "octagon" && <polygon points="8,2.5 16,2.5 21,7 21,13 16,17.5 8,17.5 3,13 3,7" {...s} />}
      {preset === "cube" && (
        <path d="M4,7 H16 V17 H4 Z M4,7 L8,3 H20 L16,7 Z M16,7 L20,3 V13 L16,17 Z" {...s} />
      )}
      {preset === "line" && <line x1="3" y1="10" x2="21" y2="10" {...l} />}
      {preset === "dashedLine" && <line x1="3" y1="10" x2="21" y2="10" {...l} strokeDasharray="4 2.5" />}
      {preset === "dottedLine" && <line x1="3" y1="10" x2="21" y2="10" {...l} strokeDasharray="1.5 3" />}
      {preset === "arrow" && <path d="M3,10 H20 M15.5,6 L20,10 L15.5,14" {...l} />}
      {preset === "doubleArrow" && <path d="M4,10 H20 M8,6.5 L4,10 L8,13.5 M16,6.5 L20,10 L16,13.5" {...l} />}
      {preset === "elbowConnector" && <path d="M3,5 H12 V15 H21" {...l} />}
      {preset === "curvedConnector" && <path d="M3,15 C9,3 15,17 21,5" {...l} />}
      {preset === "curvedArrow" && <path d="M4,15 C4,5 16,5 19,12 M15.5,11 L19.2,13.2 L20.5,9" {...l} />}
      {preset === "rightBlockArrow" && <polygon points="3,7 14,7 14,3.5 21,10 14,16.5 14,13 3,13" {...s} />}
      {preset === "leftArrow" && <polygon points="21,7 10,7 10,3.5 3,10 10,16.5 10,13 21,13" {...s} />}
      {preset === "upArrow" && <polygon points="12,2.5 18.5,9.5 14.8,9.5 14.8,17.5 9.2,17.5 9.2,9.5 5.5,9.5" {...s} />}
      {preset === "downArrow" && <polygon points="9.2,2.5 14.8,2.5 14.8,10.5 18.5,10.5 12,17.5 5.5,10.5 9.2,10.5" {...s} />}
      {preset === "leftRightBlockArrow" && <polygon points="3,10 8,4.5 8,7.5 16,7.5 16,4.5 21,10 16,15.5 16,12.5 8,12.5 8,15.5" {...s} />}
      {preset === "chevron" && <polygon points="3,4 16.5,4 21,10 16.5,16 3,16 7.5,10" {...s} />}
      {preset === "flowProcess" && <rect x="3" y="4.5" width="18" height="11" {...s} />}
      {preset === "flowTerminator" && <rect x="3" y="5" width="18" height="10" rx="5" {...s} />}
      {preset === "flowDocument" && <path d="M3,4 H21 V14.5 Q16.5,12 12,14.5 T3,14.5 Z" {...s} />}
      {preset === "flowPreparation" && <polygon points="6.5,4 17.5,4 21,10 17.5,16 6.5,16 3,10" {...s} />}
      {preset === "flowSubprocess" && <path d="M3,4 H21 V16 H3 Z M6.5,4 V16 M17.5,4 V16" {...s} />}
      {preset === "flowManualInput" && <polygon points="3,7 21,3.5 21,16.5 3,16.5" {...s} />}
      {preset === "flowDelay" && <path d="M4,4 H14 A6,6 0 0,1 14,16 H4 Z" {...s} />}
      {preset === "cylinder" && (
        <path d="M5,6 A7,2.8 0 0,1 19,6 V14.5 A7,2.8 0 0,1 5,14.5 Z M5,6 A7,2.8 0 0,0 19,6" {...s} />
      )}
      {preset === "callout" && <path d="M3,3.5 H21 V13.5 H9.5 L6,17.5 L7,13.5 H3 Z" {...s} />}
      {preset === "roundCallout" && <path d="M6,3.5 H18 Q21,3.5 21,6.5 V10.5 Q21,13.5 18,13.5 H10 L6,17.5 L7,13.5 H6 Q3,13.5 3,10.5 V6.5 Q3,3.5 6,3.5 Z" {...s} />}
      {preset === "cloudCallout" && (
        <path d="M6.5,14.5 C3.5,14.5 3,10.5 5.8,9.6 C6.3,6 11,5 13.5,7 C16.5,5.5 20,7.5 19.5,10.5 C21.2,11.5 20.5,14.5 17.5,14.5 Z" {...s} />
      )}
      {preset === "arrowCallout" && <path d="M3,3 H21 V12.5 H14.5 V14.5 L12,17.5 L9.5,14.5 V12.5 H3 Z" {...s} />}
      {preset === "ribbonBanner" && <path d="M3,5.5 L6,10 L3,14.5 H21 L18,10 L21,5.5 Z" {...s} />}
      {preset === "star4" && <polygon points="12,2 14.4,7.6 20,10 14.4,12.4 12,18 9.6,12.4 4,10 9.6,7.6" {...s} />}
      {preset === "star5" && <polygon points="12,2.2 14.5,7.4 20.2,8.1 16,12 17.1,17.6 12,14.8 6.9,17.6 8,12 3.8,8.1 9.5,7.4" {...s} />}
      {preset === "star6" && <polygon points="12,2 14.5,6 19,6 16.8,10 19,14 14.5,14 12,18 9.5,14 5,14 7.2,10 5,6 9.5,6" {...s} />}
      {preset === "star8" && <polygon points="12,2 14,5.5 18,4 16.5,8 20,10 16.5,12 18,16 14,14.5 12,18 10,14.5 6,16 7.5,12 4,10 7.5,8 6,4 10,5.5" {...s} />}
      {preset === "plus" && <polygon points="9.5,3 14.5,3 14.5,7.5 19,7.5 19,12.5 14.5,12.5 14.5,17 9.5,17 9.5,12.5 5,12.5 5,7.5 9.5,7.5" {...s} />}
      {preset === "heart" && <path d="M12,17 C6.5,13 4,9.5 6.5,6.2 C8.3,4 10.8,5 12,7 C13.2,5 15.7,4 17.5,6.2 C20,9.5 17.5,13 12,17 Z" {...s} />}
      {preset === "lightning" && <polygon points="13.5,2.5 6.5,10.8 11.5,10.8 9.8,17.8 17.5,9.2 12.6,9.2" {...s} />}
      {preset === "moon" && <path d="M15.5,3.5 A6.8,6.8 0 1,0 15.5,16.5 A5.2,5.6 0 1,1 15.5,3.5 Z" {...s} />}
      {preset === "braceLeft" && <path d="M15,3 C11.5,3 12,8.5 9,10 C12,11.5 11.5,17 15,17" {...l} />}
      {preset === "braceRight" && <path d="M9,3 C12.5,3 12,8.5 15,10 C12,11.5 12.5,17 9,17" {...l} />}
    </svg>
  );
}

function ChartMiniGlyph({ type }: { type: ChartGlyphVariant }) {
  const s = { stroke: "currentColor", strokeWidth: 1.5, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden="true" className="ed-rb-chart-svg">
      {type === "column" && (
        <>
          <path d="M2 17h20" {...s} />
          <rect x="4" y="9" width="3.5" height="8" rx="0.6" fill="currentColor" opacity="0.55" />
          <rect x="10.2" y="4" width="3.5" height="13" rx="0.6" fill="currentColor" opacity="0.85" />
          <rect x="16.4" y="7" width="3.5" height="10" rx="0.6" fill="currentColor" opacity="0.68" />
        </>
      )}
      {type === "columnStacked" && (
        <>
          <path d="M2 17h20" {...s} />
          <rect x="4.5" y="11" width="3.8" height="6" fill="currentColor" opacity="0.85" />
          <rect x="4.5" y="7" width="3.8" height="4" fill="currentColor" opacity="0.4" />
          <rect x="10.2" y="9" width="3.8" height="8" fill="currentColor" opacity="0.85" />
          <rect x="10.2" y="4" width="3.8" height="5" fill="currentColor" opacity="0.4" />
          <rect x="16" y="10" width="3.8" height="7" fill="currentColor" opacity="0.85" />
          <rect x="16" y="6" width="3.8" height="4" fill="currentColor" opacity="0.4" />
        </>
      )}
      {type === "columnDark" && (
        <>
          <rect x="1.5" y="2" width="21" height="16" rx="2.5" fill="currentColor" opacity="0.88" />
          <rect x="5" y="10" width="3" height="5.5" rx="0.5" fill="#fff" opacity="0.7" />
          <rect x="10.5" y="6" width="3" height="9.5" rx="0.5" fill="#fff" />
          <rect x="16" y="8" width="3" height="7.5" rx="0.5" fill="#fff" opacity="0.82" />
        </>
      )}
      {type === "bar" && (
        <>
          <path d="M3 2v16" {...s} />
          <rect x="4" y="3.5" width="12" height="3" rx="0.6" fill="currentColor" opacity="0.6" />
          <rect x="4" y="8.5" width="17" height="3" rx="0.6" fill="currentColor" opacity="0.88" />
          <rect x="4" y="13.5" width="9" height="3" rx="0.6" fill="currentColor" opacity="0.7" />
        </>
      )}
      {type === "barStacked" && (
        <>
          <path d="M3 2v16" {...s} />
          <rect x="4" y="3.5" width="8" height="3" fill="currentColor" opacity="0.85" />
          <rect x="12" y="3.5" width="6" height="3" fill="currentColor" opacity="0.4" />
          <rect x="4" y="8.5" width="10" height="3" fill="currentColor" opacity="0.85" />
          <rect x="14" y="8.5" width="7" height="3" fill="currentColor" opacity="0.4" />
          <rect x="4" y="13.5" width="6" height="3" fill="currentColor" opacity="0.85" />
          <rect x="10" y="13.5" width="5" height="3" fill="currentColor" opacity="0.4" />
        </>
      )}
      {type === "line" && (
        <>
          <path d="M2 17h20M2 3v14" {...s} opacity="0.45" />
          <path d="M4 13l5-5 4 3 7-7" {...s} />
          <circle cx="9" cy="8" r="1.4" fill="currentColor" />
          <circle cx="13" cy="11" r="1.4" fill="currentColor" />
          <circle cx="20" cy="4" r="1.4" fill="currentColor" />
        </>
      )}
      {type === "lineSmooth" && (
        <>
          <path d="M2 17h20M2 3v14" {...s} opacity="0.45" />
          <path d="M3.5 14 C7 6 11 13 14.5 7 C17 3 19.5 6 21 5" {...s} />
        </>
      )}
      {type === "area" && (
        <>
          <path d="M3 16 L8 9 L13 12 L20 5 L20 16 Z" fill="currentColor" opacity="0.24" />
          <path d="M3 16 L8 9 L13 12 L20 5" {...s} />
          <path d="M2 16.5h20" {...s} opacity="0.5" />
        </>
      )}
      {type === "areaStacked" && (
        <>
          <path d="M3 16 L9 12 L15 13 L21 10 L21 16 Z" fill="currentColor" opacity="0.5" />
          <path d="M3 12 L9 7 L15 9 L21 4 L21 10 L15 13 L9 12 Z" fill="currentColor" opacity="0.22" />
          <path d="M3 12 L9 7 L15 9 L21 4" {...s} />
        </>
      )}
      {type === "combo" && (
        <>
          <path d="M2 17h20" {...s} opacity="0.45" />
          <rect x="4" y="11" width="3.2" height="6" rx="0.5" fill="currentColor" opacity="0.42" />
          <rect x="10.4" y="8" width="3.2" height="9" rx="0.5" fill="currentColor" opacity="0.42" />
          <rect x="16.8" y="10" width="3.2" height="7" rx="0.5" fill="currentColor" opacity="0.42" />
          <path d="M5.5 8 L12 4.5 L18.5 6.5" {...s} />
          <circle cx="5.5" cy="8" r="1.4" fill="currentColor" />
          <circle cx="12" cy="4.5" r="1.4" fill="currentColor" />
          <circle cx="18.5" cy="6.5" r="1.4" fill="currentColor" />
        </>
      )}
      {type === "funnel" && (
        <>
          <polygon points="3,3 21,3 18.5,7 5.5,7" fill="currentColor" opacity="0.85" />
          <polygon points="6,8.2 18,8.2 16,12.2 8,12.2" fill="currentColor" opacity="0.6" />
          <polygon points="8.5,13.4 15.5,13.4 14,17.2 10,17.2" fill="currentColor" opacity="0.38" />
        </>
      )}
      {type === "pie" && (
        <>
          <circle cx="12" cy="10" r="7.5" {...s} opacity="0.75" />
          <path d="M12 10 L12 2.5 A7.5 7.5 0 0 1 19.5 10 Z" fill="currentColor" opacity="0.7" />
          <path d="M12 10 L19.5 10 A7.5 7.5 0 0 1 8 16.3 Z" fill="currentColor" opacity="0.3" />
        </>
      )}
      {type === "donut" && (
        <>
          <circle cx="12" cy="10" r="6" stroke="currentColor" strokeWidth="3.2" fill="none" opacity="0.28" />
          <path d="M12 4 A6 6 0 0 1 18 10" stroke="currentColor" strokeWidth="3.2" fill="none" opacity="0.85" />
          <path d="M18 10 A6 6 0 0 1 9.5 15.5" stroke="currentColor" strokeWidth="3.2" fill="none" opacity="0.55" />
        </>
      )}
      {type === "scatter" && (
        <>
          <path d="M2 17h20M2 3v14" {...s} opacity="0.45" />
          <circle cx="6" cy="13" r="1.6" fill="currentColor" opacity="0.75" />
          <circle cx="10" cy="9" r="1.6" fill="currentColor" opacity="0.85" />
          <circle cx="13" cy="12" r="1.6" fill="currentColor" opacity="0.65" />
          <circle cx="16" cy="6" r="1.6" fill="currentColor" opacity="0.9" />
          <circle cx="19" cy="8" r="1.6" fill="currentColor" opacity="0.75" />
        </>
      )}
      {type === "bubble" && (
        <>
          <path d="M2 17h20M2 3v14" {...s} opacity="0.45" />
          <circle cx="7.5" cy="12" r="2.6" fill="currentColor" opacity="0.35" stroke="currentColor" strokeWidth="1" />
          <circle cx="14" cy="7.5" r="3.4" fill="currentColor" opacity="0.5" stroke="currentColor" strokeWidth="1" />
          <circle cx="18.5" cy="12.5" r="1.9" fill="currentColor" opacity="0.7" />
        </>
      )}
      {type === "radar" && (
        <>
          <polygon points="12,2.5 19.5,7.5 16.5,16.5 7.5,16.5 4.5,7.5" {...s} opacity="0.4" />
          <polygon points="12,5 17,8.8 14.8,14.5 9.2,13.5 7.5,8.5" fill="currentColor" opacity="0.3" stroke="currentColor" strokeWidth="1.2" />
        </>
      )}
    </svg>
  );
}
const CALLOUT_COLOR_PRESETS = [
  { label: "信息蓝", borderColor: "#2563EB", bgColor: "#EFF6FF" },
  { label: "警示琥珀", borderColor: "#D97706", bgColor: "#FFFBEB" },
  { label: "成功绿", borderColor: "#16A34A", bgColor: "#F0FDF4" },
  { label: "危险红", borderColor: "#DC2626", bgColor: "#FEF2F2" },
  { label: "中性灰", borderColor: "#475569", bgColor: "#F8FAFC" },
] as const;
const FORMULA_PRESETS = [
  { label: "圆的面积", latex: "A = \\pi r^2" },
  { label: "二次求根公式", latex: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}" },
  { label: "勾股定理", latex: "a^2 + b^2 = c^2" },
  { label: "余弦定理", latex: "c^2 = a^2 + b^2 - 2ab\\cos C" },
  { label: "质能方程", latex: "E = mc^2" },
  { label: "欧拉恒等式", latex: "e^{i\\pi} + 1 = 0" },
  { label: "求和公式", latex: "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}" },
  { label: "二项式定理", latex: "(x+a)^n = \\sum_{k=0}^{n} \\binom{n}{k} x^k a^{n-k}" },
  { label: "泰勒展开", latex: "e^x = \\sum_{n=0}^{\\infty} \\frac{x^n}{n!}" },
  { label: "三角恒等式", latex: "\\sin^2\\theta + \\cos^2\\theta = 1" },
  { label: "定积分", latex: "\\int_{a}^{b} f(x)\\,dx = F(b) - F(a)" },
  { label: "高斯积分", latex: "\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}" },
  { label: "傅里叶变换", latex: "\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)e^{-2\\pi i x \\xi}\\,dx" },
  { label: "偏导数", latex: "\\frac{\\partial f}{\\partial x} = \\lim_{h \\to 0} \\frac{f(x+h, y) - f(x, y)}{h}" },
  { label: "极限定义", latex: "\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1" },
  { label: "正态分布密度", latex: "f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}" },
  { label: "贝叶斯定理", latex: "P(A|B) = \\frac{P(B|A)P(A)}{P(B)}" },
  { label: "香农信息熵", latex: "H(X) = -\\sum_{i=1}^{n} p(x_i)\\log_2 p(x_i)" },
  { label: "2×2 矩阵", latex: "A = \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
  { label: "行列式", latex: "\\det(A) = ad - bc" },
  { label: "薛定谔方程", latex: "i\\hbar\\frac{\\partial}{\\partial t}\\Psi = \\hat{H}\\Psi" },
  { label: "麦克斯韦方程（高斯定律）", latex: "\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}" },
  { label: "向量点积", latex: "\\mathbf{a} \\cdot \\mathbf{b} = |\\mathbf{a}||\\mathbf{b}|\\cos\\theta" },
  { label: "海伦公式", latex: "S = \\sqrt{p(p-a)(p-b)(p-c)}" },
] as const;

// 常用子集（固定优先项，仅本地可用时展示）：涵盖中英文主流办公字体。
const COMMON_FONT_FAMILIES = [
  "Arial",
  "Helvetica",
  "Georgia",
  "Times New Roman",
  "Courier New",
  "等线",
  "微软雅黑",
  "宋体",
  "黑体",
  "楷体",
  "仿宋",
] as const;
type ExportFormat = "pdf" | "docx" | "html" | "md" | "txt" | "epub";
type RegularRibbonTab = "start" | "insert" | "page" | "references" | "review" | "view";
type RibbonTab = RegularRibbonTab | ContextualRibbonTab;
const CONTEXTUAL_RIBBON_TABS: ReadonlySet<RibbonTab> = new Set<RibbonTab>([
  "table",
  "pictureFormat",
  "functionPlot",
  "visualDiagram",
  "mathFormat",
  "calloutFormat",
  "tocFormat",
  "coverFormat",
  "codeBlockFormat",
  "shapeFormat",
  "chartFormat",
  "headerFooter",
  "pageNumberFormat",
]);
function isContextualRibbonTab(tab: RibbonTab | null): boolean {
  return tab !== null && CONTEXTUAL_RIBBON_TABS.has(tab);
}
type RibbonColorKind = "font" | "highlight";
interface RibbonColorPop { kind: RibbonColorKind; left: number; top: number }

interface FormatBrushSnapshot {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  highlight?: string;
  fontSize?: string;
  fontFamily?: string;
  textAlign?: string;
  lineHeight?: string | null;
  marginTop?: string | null;
  marginBottom?: string | null;
  textIndent?: string | null;
  marginLeft?: string | null;
  backgroundColor?: string | null;
  borderBottom?: string | null;
  locked?: boolean;
}

/**
 * 字体名 → CSS font-family 值（ED-FONT-LOCAL-LIBRARY-01）。
 * 单词名直写；含空格/特殊字符的多词名（Times New Roman、PingFang SC）加单引号，
 * 避免 `font-family: Times New Roman` 无引号被浏览器按词拆分解析。
 * 纯函数，导出供单测。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-261
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FontFamilyName | out=CssFontFamily | does_not=own_decision
 */
export function toCssFontFamily(name: string): string {
  return /^[A-Za-z0-9]+$/.test(name) ? name : `'${name.replace(/'/g, "\\'")}'`;
}

interface TextMatch {
  from: number;
  to: number;
}

function sourceMatches(text: string, query: string): TextMatch[] {
  if (!query) return [];
  const matches: TextMatch[] = [];
  let index = text.indexOf(query);
  while (index !== -1) {
    matches.push({ from: index, to: index + query.length });
    index = text.indexOf(query, index + query.length);
  }
  return matches;
}

function documentMatches(editor: Editor, query: string): TextMatch[] {
  if (!query) return [];
  if (!editor.state?.doc) return [];
  const matches: TextMatch[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return true;
    let index = node.text.indexOf(query);
    while (index !== -1) {
      matches.push({ from: pos + index, to: pos + index + query.length });
      index = node.text.indexOf(query, index + query.length);
    }
    return true;
  });
  return matches;
}

function sourceLineStart(text: string, line: number): number | null {
  if (!Number.isInteger(line) || line < 1) return null;
  let offset = 0;
  for (let index = 1; index < line; index++) {
    const next = text.indexOf("\n", offset);
    if (next === -1) return null;
    offset = next + 1;
  }
  return offset;
}

/** 功能区图标按钮：图标为主，title/aria-label 提供语义；mousedown 不抢编辑器选区。 */
function RibbonIconButton({ icon, title, onClick, active, disabled }: {
  icon: ToolIconName;
  title: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"ed-rb-icon-btn" + (active ? " active" : "")}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} />
    </button>
  );
}

/** 大按钮：占两行高，图标 + 名称；用于格式刷、插入对象等主操作。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-365
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonButtonProps | out=RibbonBigButtonSurface | does_not=own_db_truth
 */
export function RibbonBigButton({ icon, label, title, onClick, active, disabled }: {
  icon: ToolIconName;
  label: string;
  title: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"ed-rb-big" + (active ? " active" : "")}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}

/** 中按钮：图标 + 短名称，用于需要避免歧义的动作。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-366
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonButtonProps | out=RibbonMedButtonSurface | does_not=own_db_truth
 */
export function RibbonMedButton({ icon, label, title, onClick, active, disabled }: {
  icon: ToolIconName;
  label: string;
  title: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"ed-rb-med" + (active ? " active" : "")}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <ToolIcon name={icon} size={14} />
      <span>{label}</span>
    </button>
  );
}

/** 统一功能区分组：带底部极细分组名，与动态上下文分组保持一致。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-367
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonGroupProps | out=RibbonGroupSurface | does_not=own_db_truth
 */
export function RibbonGroup({ label, ariaLabel, children }: { label: string; ariaLabel?: string; children: ReactNode }) {
  return (
    <div className="ed-rb-group" role="group" aria-label={ariaLabel ?? label}>
      <div className="ed-rb-group-body">{children}</div>
      <div className="ed-rb-group-label">{label}</div>
    </div>
  );
}

/** 图标弹出菜单：保留原生 details 可访问语义，展开时紧锁触发按钮正下方，外部 pointer/focus 关闭。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-368
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonMenuProps | out=RibbonMenuSurface | does_not=own_db_truth
 */
export function RibbonMenu({ icon, title, label, big, hideCaret, onOpenChange, children }: {
  icon: ToolIconName;
  title: string;
  label?: string;
  big?: boolean;
  hideCaret?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const lastWheelInsideAtRef = useRef(0);
  const [anchorPos, setAnchorPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const closeWhenInteractionLeavesMenu = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      menu.open = false;
    };
    const markWheelInsideMenu = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) {
        lastWheelInsideAtRef.current = Date.now();
      }
    };
    const closeOnExternalScroll = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      // 防止在下拉面板内滚动到达顶/底部时，滚轮/触控板惯性链式传导至文档容器导致下拉菜单被误关闭。
      if (Date.now() - lastWheelInsideAtRef.current < 450) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeWhenInteractionLeavesMenu, true);
    document.addEventListener("focusin", closeWhenInteractionLeavesMenu);
    document.addEventListener("wheel", markWheelInsideMenu, { capture: true, passive: true });
    document.addEventListener("touchmove", markWheelInsideMenu, { capture: true, passive: true });
    window.addEventListener("scroll", closeOnExternalScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeWhenInteractionLeavesMenu, true);
      document.removeEventListener("focusin", closeWhenInteractionLeavesMenu);
      document.removeEventListener("wheel", markWheelInsideMenu, true);
      document.removeEventListener("touchmove", markWheelInsideMenu, true);
      window.removeEventListener("scroll", closeOnExternalScroll, true);
    };
  }, []);
  const syncAnchor = () => {
    const menu = menuRef.current;
    const sum = summaryRef.current;
    onOpenChange?.(Boolean(menu?.open));
    if (!menu?.open || !sum || typeof window === "undefined") {
      setAnchorPos(null);
      return;
    }
    const rect = sum.getBoundingClientRect();
    const panelEl = menu.querySelector<HTMLElement>(".ed-rb-menu-panel");
    const panelW = panelEl ? Math.max(panelEl.offsetWidth || 0, 180) : 220;
    const toolbarRect = menu.closest(".ed-toolbar")?.getBoundingClientRect();
    const minLeft = toolbarRect ? Math.max(8, toolbarRect.left + 4) : 8;
    const maxRight = toolbarRect ? Math.min(window.innerWidth - 8, toolbarRect.right - 4) : window.innerWidth - 12;
    setAnchorPos({
      left: Math.max(minLeft, Math.min(rect.left, maxRight - panelW)),
      top: rect.bottom + 4,
    });
  };
  return (
    <details ref={menuRef} className={"ed-rb-menu" + (big ? " big" : "")} onToggle={syncAnchor}>
      <summary
        ref={summaryRef}
        title={title}
        aria-label={title}
        onMouseDown={(event) => event.preventDefault()}
      >
        <ToolIcon name={icon} size={big ? 20 : 15} />
        {label ? (
          <span>{label}{!hideCaret && <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>}</span>
        ) : (
          !hideCaret && <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
        )}
      </summary>
      <div
        className={"ed-rb-menu-panel" + (anchorPos ? " ed-rb-anchored" : "")}
        style={anchorPos ? { left: anchorPos.left, top: anchorPos.top } : undefined}
        role="group"
        aria-label={title}
      >
        {children}
      </div>
    </details>
  );
}

/** 分裂下拉箭头菜单：紧锁触发按钮正下方，避免被横向滚动容器裁切，外部点击自动关闭。 */
function RibbonSplitCaret({ title, ariaLabel, summaryText = "▾", summaryClassName, summaryStyle, children }: {
  title: string;
  ariaLabel?: string;
  summaryText?: string;
  summaryClassName?: string;
  summaryStyle?: React.CSSProperties;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [anchorPos, setAnchorPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const closeWhenOutside = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeWhenOutside, true);
    document.addEventListener("focusin", closeWhenOutside);
    return () => {
      document.removeEventListener("pointerdown", closeWhenOutside, true);
      document.removeEventListener("focusin", closeWhenOutside);
    };
  }, []);
  const syncAnchor = () => {
    const menu = menuRef.current;
    const sum = summaryRef.current;
    if (!menu?.open || !sum || typeof window === "undefined") {
      setAnchorPos(null);
      return;
    }
    const anchorEl = sum.closest(".ed-rb-split") ?? sum;
    const rect = anchorEl.getBoundingClientRect();
    setAnchorPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 220)),
      top: rect.bottom + 4,
    });
  };
  return (
    <details ref={menuRef} className="ed-rb-menu ed-rb-split-caret" onToggle={syncAnchor}>
      <summary
        ref={summaryRef}
        className={summaryClassName}
        style={summaryStyle}
        title={title}
        aria-label={ariaLabel ?? title}
        onMouseDown={(event) => event.preventDefault()}
      >
        {summaryText}
      </summary>
      <div
        className={"ed-rb-menu-panel" + (anchorPos ? " ed-rb-anchored" : "")}
        style={anchorPos ? { left: anchorPos.left, top: anchorPos.top } : undefined}
        role="group"
        aria-label={ariaLabel ?? title}
      >
        {children}
      </div>
    </details>
  );
}

export interface RibbonDropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  swatch?: string;
  disabled?: boolean;
}

/** 统一 macOS 毛玻璃细线框下拉组件：紧锁按钮正下方，兼容隐藏 select 测试查询。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-369
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=RibbonDropdownProps | out=RibbonDropdownSurface | does_not=own_db_truth
 */
export function RibbonDropdown({
  icon,
  title,
  ariaLabel,
  value,
  displayLabel,
  width,
  options,
  onChange,
  compatSelect = true,
}: {
  icon?: ToolIconName;
  title: string;
  ariaLabel: string;
  value: string;
  displayLabel?: string;
  width?: number;
  options: ReadonlyArray<RibbonDropdownOption>;
  onChange: (value: string) => void;
  compatSelect?: boolean;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const [anchorPos, setAnchorPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const closeWhenOutside = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeWhenOutside, true);
    document.addEventListener("focusin", closeWhenOutside);
    return () => {
      document.removeEventListener("pointerdown", closeWhenOutside, true);
      document.removeEventListener("focusin", closeWhenOutside);
    };
  }, []);
  const syncAnchor = () => {
    const menu = menuRef.current;
    const sum = summaryRef.current;
    if (!menu?.open || !sum || typeof window === "undefined") {
      setAnchorPos(null);
      return;
    }
    const rect = sum.getBoundingClientRect();
    setAnchorPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 230)),
      top: rect.bottom + 4,
    });
  };
  const activeOpt = options.find((opt) => opt.value === value);
  const shownText = displayLabel ?? activeOpt?.label ?? value;
  return (
    <span className="ed-rb-dropdown-wrap">
      {compatSelect && (
        <select
          className="ed-rb-hidden-input"
          aria-label={ariaLabel}
          value={value}
          tabIndex={-1}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((opt) => (
            <option key={opt.value || "__empty__"} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
      )}
      <details ref={menuRef} className="ed-rb-menu ed-rb-split-caret" onToggle={syncAnchor}>
        <summary
          ref={summaryRef}
          className="ed-rb-combo-trigger"
          style={width ? { width } : undefined}
          title={title}
          aria-label={compatSelect ? undefined : ariaLabel}
          onMouseDown={(event) => event.preventDefault()}
        >
          {icon && <ToolIcon name={icon} size={14} />}
          {activeOpt?.swatch !== undefined && (
            <span
              className="ed-rb-dd-swatch"
              style={{ backgroundColor: activeOpt.swatch || "#FFFFFF" }}
              aria-hidden="true"
            />
          )}
          <span className="ed-rb-combo-text">{shownText}</span>
          <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
        </summary>
        <div
          className={"ed-rb-menu-panel" + (anchorPos ? " ed-rb-anchored" : "")}
          style={anchorPos ? { left: anchorPos.left, top: anchorPos.top } : undefined}
          role="menu"
          aria-label={`${title}选项`}
        >
          <div className="ed-rb-menu-list ed-rb-menu-scroll">
            {options.filter((opt) => !(opt.disabled && opt.value === "")).map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value || "__empty__"}
                  type="button"
                  className={"ed-rb-menu-item" + (isSelected ? " active" : "")}
                  title={opt.sublabel ? `${opt.label} (${opt.sublabel})` : opt.label}
                  disabled={opt.disabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChange(opt.value);
                    if (menuRef.current) menuRef.current.open = false;
                  }}
                >
                  {opt.swatch !== undefined ? (
                    <span
                      className="ed-rb-dd-swatch"
                      style={{ backgroundColor: opt.swatch || "#FFFFFF" }}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="ed-rb-menu-glyph">{isSelected ? "✓" : ""}</span>
                  )}
                  <span className="ed-rb-dd-label">{opt.label}</span>
                  {opt.sublabel && <span className="ed-rb-dd-sub">{opt.sublabel}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </details>
    </span>
  );
}

/**
 * 编辑器两行工具栏。第一行仅承载编辑器级操作；第二行按格式显示可持久化的文档操作。
 * 图片和表格操作由选中对象附近的临时工具组负责，不形成第三条常驻工具栏。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-RB-ED-ED-EDIT-359
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=EditorToolbarProps | out=EditorToolbarSurface | does_not=own_decision
 */
export function EditorToolbar({
  editor,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitWidth,
  paper,
  orientation,
  onPaperChange,
  onOrientationChange,
  pageSetup,
  onUpdatePageSetup,
  pageObjectTarget,
  onPageObjectVariantChange,
  onPageObjectScopeChange,
  viewPrefs,
  onUpdateViewPrefs,
  localImageDropOnly = false,
  workspaceImages = [],
  onInsertWorkspaceImage,
  workspaceComponents,
  onInsertWorkspaceComponent,
  onPickLocalImageFile,
  editFormat = "html",
  tabState: _tabState = "normal",
  sourceView,
  onToggleSourceView,
  sourceText,
  onSourceTextChange,
  onJumpToLine,
  contentWidth = DEFAULT_CONTENT_WIDTH,
  onContentWidthChange,
  exportTargets = [],
  onExport,
  docPath = null,
  onOpenExternal,
  onCut,
  onCopy,
  onPaste,
  onPastePlain,
  unsavedChanges,
  onInsertNote,
  onNavigateNote,
  onShowNotesArea,
  noteSettings,
  onUpdateNoteSettings,
  onConvertNotes,
  noteItems,
  onJumpToNoteAnchor,
  onOpenCommentsPanel,
  onNewComment,
  onNavigateComment,
  onDeleteCurrentComment,
  commentsPanelOpen = false,
  onLockEncryptedDoc,
  onSetPageLayoutMode,
  focusMode = false,
  onToggleFocusMode,
  headerFooterActive = false,
  onToggleHeaderFooter,
  headerFooterTarget,
  onChangeHeaderFooterTarget,
  hfEditor = null,
  hfSelectionTick = 0,
  pageNumberActive = false,
  onTogglePageNumberMode,
  onEditFnPlot,
  onUpdateFnPlot,
  onEditVisualDiagram,
  onUpdateVisualDiagram,
  onRibbonOverlayHeightChange,
}: {
  editor: Editor | null;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onFitWidth?: () => void;
  paper?: PaperKind;
  orientation?: PaperOrientation;
  onPaperChange?: (paper: PaperKind) => void;
  onOrientationChange?: (orientation: PaperOrientation) => void;
  pageSetup?: PageSetupMeta | null;
  onUpdatePageSetup?: (patch: Partial<PageSetupMeta>) => void;
  pageObjectTarget?: {
    section: number;
    variant: "default" | "first" | "even";
    scope: "section" | "shared";
    headerTextEditable: boolean;
    footerTextEditable: boolean;
    headerPageEditable: boolean;
    footerPageEditable: boolean;
  };
  onPageObjectVariantChange?: (variant: "default" | "first" | "even") => void;
  onPageObjectScopeChange?: (scope: "section" | "shared") => void;
  viewPrefs?: EdViewPrefs;
  onUpdateViewPrefs?: (patch: Partial<EdViewPrefs>) => void;
  localImageDropOnly?: boolean;
  workspaceImages?: string[];
  onInsertWorkspaceImage?: (relPath: string) => void;
  workspaceComponents?: string[];
  onInsertWorkspaceComponent?: (path: string) => void;
  onPickLocalImageFile?: (file: File) => void;
  editFormat?: EditFormat;
  tabState?: TabState;
  sourceView?: boolean;
  onToggleSourceView?: () => void;
  sourceText?: string;
  onSourceTextChange?: (text: string) => void;
  onJumpToLine?: (line: number) => void;
  contentWidth?: ContentWidth;
  onContentWidthChange?: (width: ContentWidth) => void;
  exportTargets?: ExportFormat[];
  onExport?: (format: ExportFormat) => Promise<{ ok: boolean; message?: string }>;
  docPath?: string | null;
  onOpenExternal?: (options?: OpenExternalOptions) => Promise<{ ok: boolean; message?: string }>;
  onCut?: () => void;
  onCopy?: () => void;
  onPaste?: () => void;
  onPastePlain?: () => void;
  unsavedChanges?: UnsavedChangesController;
  onInsertNote?: (kind: "footnote" | "endnote") => void;
  onNavigateNote?: (kind: "footnote" | "endnote", dir: "next" | "prev") => void;
  onShowNotesArea?: () => void;
  noteSettings?: NoteSettings;
  onUpdateNoteSettings?: (next: NoteSettings) => void;
  onConvertNotes?: (action: NoteConvertAction) => void;
  noteItems?: NoteDropdownItem[];
  onJumpToNoteAnchor?: (kind: "footnote" | "endnote", id: string) => void;
  onOpenCommentsPanel?: () => void;
  onNewComment?: () => void;
  onNavigateComment?: (dir: "prev" | "next") => void;
  onDeleteCurrentComment?: () => void;
  commentsPanelOpen?: boolean;
  onLockEncryptedDoc?: () => void;
  onSetPageLayoutMode?: (mode: "single" | "multi") => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  headerFooterActive?: boolean;
  onToggleHeaderFooter?: (open: boolean) => void;
  headerFooterTarget?: "header" | "footer";
  onChangeHeaderFooterTarget?: (target: "header" | "footer") => void;
  hfEditor?: Editor | null;
  hfSelectionTick?: number;
  pageNumberActive?: boolean;
  onTogglePageNumberMode?: (open: boolean) => void;
  onEditFnPlot?: (pos: number, spec: FunctionPlotSpec) => void;
  onUpdateFnPlot?: (pos: number, spec: FunctionPlotSpec) => void | Promise<void>;
  onEditVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void;
  onUpdateVisualDiagram?: (pos: number, spec: VisualDiagramSpec) => void | Promise<void>;
  onRibbonOverlayHeightChange?: (height: number) => void;
}) {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const [localOpenState, setLocalOpenState] = useState<"idle" | "opening" | "done" | "error">("idle");
  const [localOpenMessage, setLocalOpenMessage] = useState("");
  const [findQuery, setFindQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findMessage, setFindMessage] = useState("");
  const [jumpValue, setJumpValue] = useState("1");
  const [jumpMessage, setJumpMessage] = useState("");
  const [pageInfo, setPageInfo] = useState({ current: 1, total: 0 });
  const [exportState, setExportState] = useState<"idle" | "exporting" | "success" | "error">("idle");
  const [exportMessage, setExportMessage] = useState("");
  const [formatBrush, setFormatBrush] = useState<FormatBrushSnapshot | null>(null);
  const [activeRibbon, setActiveRibbon] = useState<RibbonTab | null>(null);
  const [ribbonPinned, setRibbonPinned] = useState(false);
  const canvasBg = useCanvasBg();
  const resolvedTheme = useResolvedTheme();
  const canvasFallback = resolvedTheme === "dark" ? "#141614" : "#EDEEE7";
  const canvasBgLabel = CANVAS_BG_PRESETS.find((p) => p.hex.toUpperCase() === canvasBg.toUpperCase())?.label ?? canvasBg;
  const [textToolsOpen, setTextToolsOpen] = useState(false);
  const [colorPop, setColorPop] = useState<RibbonColorPop | null>(null);
  const [formulaLatex, setFormulaLatex] = useState("E = mc^2");
  const [formulaDisplay, setFormulaDisplay] = useState<"inline" | "block">("inline");
  const [showWorkspaceImagePicker, setShowWorkspaceImagePicker] = useState(false);
  const [linkDraft, setLinkDraft] = useState<{
    open: boolean;
    value: string;
    text: string;
    initialText: string;
    from: number;
    to: number;
    error?: string;
  }>({ open: false, value: "", text: "", initialText: "", from: 0, to: 0 });
  const [symbolCategory, setSymbolCategory] = useState<(typeof SYMBOL_CATEGORIES)[number]["id"]>("common");
  const [customWatermark, setCustomWatermark] = useState("");
  const [customPageColor, setCustomPageColor] = useState("#FFFDF7");
  const [imageUrlDraft, setImageUrlDraft] = useState<{ open: boolean; value: string; error?: string }>({ open: false, value: "" });
  const [tableGridHover, setTableGridHover] = useState<{ r: number; c: number } | null>(null);
  const [showFunctionPlot, setShowFunctionPlot] = useState(false);
  const [showVisualDiagram, setShowVisualDiagram] = useState(false);
  const [visualDiagramInitialSpec, setVisualDiagramInitialSpec] = useState<VisualDiagramSpec | null>(null);
  const [showMusicScore, setShowMusicScore] = useState(false);
  const [musicScoreInitialSpec, setMusicScoreInitialSpec] = useState<VisualDiagramSpec | null>(null);
  const [activeThemeId, setActiveThemeId] = useState<string>("");
  const [pinyinEntries, setPinyinEntries] = useState<PinyinCharEntry[]>([]);
  const [pinyinToneMode, setPinyinToneMode] = useState<PinyinToneMode>("symbol");
  const [activePinyinIdx, setActivePinyinIdx] = useState<number | null>(null);
  const [customStylePreview, setCustomStylePreview] = useState<
    Partial<Record<BuiltinStyleId, { color?: string; bold?: boolean; italic?: boolean; fontFamily?: string }>>
  >({});
  const toolbarRef = useRef<HTMLDivElement>(null);
  const ribbonScrollRef = useRef<HTMLDivElement>(null);
  const localImageInputRef = useRef<HTMLInputElement>(null);

  // 将覆盖式 Ribbon 的实际高度报告给 Editor，用于滚动补偿/顶部可滚出留白。
  useEffect(() => {
    const root = toolbarRef.current;
    if (!root) return;
    let observed: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const report = () => {
      const ribbon = root.querySelector<HTMLElement>(".ed-rb-ribbon:not([hidden])");
      onRibbonOverlayHeightChange?.(ribbon ? ribbon.getBoundingClientRect().height : 0);
      if (ribbon !== observed) {
        resizeObserver?.disconnect();
        observed = ribbon;
        if (ribbon) resizeObserver?.observe(ribbon);
      }
    };
    if (typeof ResizeObserver !== "undefined") resizeObserver = new ResizeObserver(report);
    const mutationObserver = typeof MutationObserver !== "undefined"
      ? new MutationObserver(report)
      : null;
    mutationObserver?.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "class", "style"],
    });
    report();
    window.addEventListener("resize", report);
    return () => {
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [onRibbonOverlayHeightChange]);

  // 本地字体库（ED-FONT-LOCAL-LIBRARY-01）：懒加载 + 可用性过滤；失败回退常用子集，不阻塞编辑。
  const [localFamilies, setLocalFamilies] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    listLocalFonts()
      .then((families) => {
        if (alive) setLocalFamilies(families);
      })
      .catch(() => {
        // 枚举失败：保持 null（回退常用子集），下次打开重试。
        if (alive) setLocalFamilies([]);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!editor) return;
    const refresh = () => {
      setSaveState("idle");
      tick();
    };
    editor.on("transaction", refresh);
    return () => {
      editor.off("transaction", refresh);
    };
  }, [editor]);

  // 格式刷应用：
  // - 鼠标按下拖选过程中（pointerDownRef=true）暂缓触发，待 pointerup 拖选完成后将字符+段落样式一次性刷到目标选区；
  // - 若仅单击光标（选区为空），自动刷到光标所在整段/标题文本，避免只改 storedMarks 却未改动任何文字；
  // - 编程选区（如单测 setTextSelection）在 pointerDownRef=false 时立即触发；
  // - 支持双击格式刷锁定连续涂刷，按 Esc 或再点格式刷退出。
  useEffect(() => {
    if (!editor || !formatBrush) return;
    let pointerDown = false;
    let pendingApply = false;
    let applying = false;

    const applyBrushNow = () => {
      if (applying) return;
      applying = true;
      try {
        const targetBlockType = editor.isActive("heading") ? "heading" : "paragraph";
        const sel = editor.state.selection;
        let c = editor.chain().focus();
        // 单击空选区时自动扩选到当前段落/标题全文，确保字符样式真实落到文字上
        if (sel.empty && sel.$from.parent.isTextblock && sel.$from.parent.content.size > 0) {
          c = c.setTextSelection({ from: sel.$from.start(), to: sel.$from.end() });
        }
        c = c.unsetAllMarks();
        if (formatBrush.bold) c = c.setBold();
        if (formatBrush.italic) c = c.setItalic();
        if (formatBrush.underline) c = c.setUnderline();
        if (formatBrush.strike) c = c.setStrike();
        if (formatBrush.color) c = c.setColor(formatBrush.color);
        if (formatBrush.highlight) c = c.setHighlight({ color: formatBrush.highlight });
        if (formatBrush.fontSize) c = c.setFontSize(formatBrush.fontSize);
        if (formatBrush.fontFamily) c = c.setFontFamily(formatBrush.fontFamily);
        if (formatBrush.textAlign) c = c.setTextAlign(formatBrush.textAlign);
        c.updateAttributes(targetBlockType, {
          lineHeight: formatBrush.lineHeight ?? null,
          marginTop: formatBrush.marginTop ?? null,
          marginBottom: formatBrush.marginBottom ?? null,
          textIndent: formatBrush.textIndent ?? null,
          marginLeft: formatBrush.marginLeft ?? null,
          backgroundColor: formatBrush.backgroundColor ?? null,
          borderBottom: formatBrush.borderBottom ?? null,
        }).run();
        if (!formatBrush.locked) setFormatBrush(null);
      } finally {
        applying = false;
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".ed-rb")) return;
      pointerDown = true;
      pendingApply = true;
    };
    const onPointerUp = () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (pendingApply) {
        pendingApply = false;
        applyBrushNow();
      }
    };
    const onSelectionUpdate = () => {
      if (applying) return;
      if (pointerDown) {
        pendingApply = true;
        return;
      }
      applyBrushNow();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFormatBrush(null);
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("keydown", onKeyDown);
    editor.on("selectionUpdate", onSelectionUpdate);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("keydown", onKeyDown);
      editor.off("selectionUpdate", onSelectionUpdate);
    };
  }, [editor, formatBrush]);

  useEffect(() => {
    if (!editor) return;
    const root = editor.view?.dom as HTMLElement | undefined;
    if (!root) return;
    let frame = 0;
    const syncPageInfo = () => {
      if (!root.classList.contains("rm-paginated")) {
        setPageInfo({ current: 1, total: 0 });
        return;
      }
      const gaps = Array.from(root.querySelectorAll<HTMLElement>(".rm-page-gap"));
      let current = 1;
      try {
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        for (let index = 0; index < gaps.length; index++) {
          if (caret.top >= gaps[index].getBoundingClientRect().top) current = index + 2;
        }
      } catch {
        // 页码导航可降级为首个页面，不能影响编辑器本身。
      }
      setPageInfo({ current: Math.min(current, gaps.length + 1), total: gaps.length + 1 });
    };
    const scheduleSync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncPageInfo);
    };
    const observer = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(scheduleSync);
    editor.on("transaction", scheduleSync);
    observer?.observe(root, { childList: true, subtree: true });
    scheduleSync();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", scheduleSync);
      observer?.disconnect();
    };
  }, [editor]);

  useEffect(() => () => {
  }, []);

  // 功能区只展开一个；图钉固定后不因外部点击/Esc 收起。颜色盘不抢编辑选区。
  useEffect(() => {
    if (!activeRibbon) return;
    const closeWhenInteractionLeavesRibbon = (event: PointerEvent) => {
      const target = event.target;
      const targetEl = target instanceof Element
        ? target
        : target instanceof Node
          ? target.parentElement
          : null;
      if (targetEl?.closest(".ed-rb")) return;
      setColorPop(null);
      if (activeRibbon === "headerFooter") {
        if (targetEl?.closest(".ed-hf-rich-host, [data-hf-kind]")) return;
        setHeaderFooterMode(false);
        onToggleHeaderFooter?.(false);
        setActiveRibbon(null);
        return;
      }
      if (activeRibbon === "pageNumberFormat") {
        if (targetEl?.closest("[data-auto-page-num]")) return;
        setPageNumberMode(false);
        onTogglePageNumberMode?.(false);
        setActiveRibbon(null);
        return;
      }
      // 动态对象工具跟随元素选中态，失选由上下文 effect 自动关闭。
      if (!ribbonPinned && !isContextualRibbonTab(activeRibbon)) setActiveRibbon(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setColorPop(null);
      if (activeRibbon === "headerFooter") {
        setHeaderFooterMode(false);
        onToggleHeaderFooter?.(false);
        setActiveRibbon(null);
        return;
      }
      if (activeRibbon === "pageNumberFormat") {
        setPageNumberMode(false);
        onTogglePageNumberMode?.(false);
        setActiveRibbon(null);
        return;
      }
      if (!ribbonPinned && !isContextualRibbonTab(activeRibbon)) setActiveRibbon(null);
    };
    document.addEventListener("pointerdown", closeWhenInteractionLeavesRibbon, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeWhenInteractionLeavesRibbon, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [activeRibbon, ribbonPinned]);

  // 颜色盘与功能区分离：点功能区其他按钮也关闭颜色盘，避免浮层滞留。
  useEffect(() => {
    if (!colorPop) return;
    const closeWhenInteractionLeavesPalette = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".ed-rb-color-pop")) return;
      setColorPop(null);
    };
    document.addEventListener("pointerdown", closeWhenInteractionLeavesPalette, true);
    return () => document.removeEventListener("pointerdown", closeWhenInteractionLeavesPalette, true);
  }, [colorPop]);

  const [headerFooterMode, setHeaderFooterMode] = useState(false);
  const [pageNumberMode, setPageNumberMode] = useState(false);
  const [readOnlyLocked, setReadOnlyLocked] = useState(false);
  const lastRegularTabRef = useRef<RegularRibbonTab | null>(null);
  const prevCtxRef = useRef({
    inTable: false,
    inImage: false,
    inFnPlot: false,
    inVisual: false,
    inMath: false,
    inCallout: false,
    inToc: false,
    inCover: false,
    inCodeBlock: false,
    inShape: false,
    inChart: false,
  });

  useEffect(() => {
    if (headerFooterActive && !headerFooterMode) {
      setHeaderFooterMode(true);
      setPageNumberMode(false);
      setActiveRibbon("headerFooter");
    } else if (!headerFooterActive && headerFooterMode && onToggleHeaderFooter) {
      setHeaderFooterMode(false);
      if (activeRibbon === "headerFooter") {
        setActiveRibbon(lastRegularTabRef.current);
      }
    }
  }, [headerFooterActive]);

  useEffect(() => {
    if (pageNumberActive && !pageNumberMode) {
      setPageNumberMode(true);
      setHeaderFooterMode(false);
      setActiveRibbon("pageNumberFormat");
    } else if (!pageNumberActive && pageNumberMode && onTogglePageNumberMode) {
      setPageNumberMode(false);
      if (activeRibbon === "pageNumberFormat") {
        setActiveRibbon(lastRegularTabRef.current);
      }
    }
  }, [pageNumberActive]);

  // 切换任意 Ribbon 标签（含动态上下文标签）时归零横向滚动，避免残留上一标签的滚动偏移导致首屏左侧核心分组被裁切
  useEffect(() => {
    if (ribbonScrollRef.current) {
      ribbonScrollRef.current.scrollLeft = 0;
    }
  }, [activeRibbon]);

  const toggleReadOnlyProtection = () => {
    if (!editor || editor.isDestroyed) return;
    const next = !readOnlyLocked;
    setReadOnlyLocked(next);
    try {
      editor.setEditable(!next);
    } catch {
      // mock editors in unit tests may not implement setEditable
    }
  };

  const enterHeaderFooterMode = () => {
    setPageNumberMode(false);
    onTogglePageNumberMode?.(false);
    setHeaderFooterMode(true);
    setActiveRibbon("headerFooter");
    onToggleHeaderFooter?.(true);
  };

  const enterPageNumberMode = () => {
    setHeaderFooterMode(false);
    onToggleHeaderFooter?.(false);
    setPageNumberMode(true);
    setActiveRibbon("pageNumberFormat");
    onTogglePageNumberMode?.(true);
  };

  const ribbonContext = detectRibbonContext(editor, editFormat);
  const inImageCtx = ribbonContext.imagePos !== null;
  const inFnPlotCtx = ribbonContext.fnPlotPos !== null;
  const inVisualCtx = ribbonContext.visualPos !== null;
  const inMathCtx = ribbonContext.mathPos !== null;
  const inCalloutCtx = ribbonContext.calloutPos !== null;
  const inTocCtx = ribbonContext.tocPos !== null;
  const inCoverCtx = ribbonContext.coverPos !== null;
  const inCodeBlockCtx = ribbonContext.codeBlockPos !== null;
  const inShapeCtx = ribbonContext.shapePos !== null || ribbonContext.textboxPos !== null;
  const inChartCtx = ribbonContext.chartPos !== null;

  useEffect(() => {
    const prev = prevCtxRef.current;
    prevCtxRef.current = {
      inTable: ribbonContext.inTable,
      inImage: inImageCtx,
      inFnPlot: inFnPlotCtx,
      inVisual: inVisualCtx,
      inMath: inMathCtx,
      inCallout: inCalloutCtx,
      inToc: inTocCtx,
      inCover: inCoverCtx,
      inCodeBlock: inCodeBlockCtx,
      inShape: inShapeCtx,
      inChart: inChartCtx,
    };
    if (inFnPlotCtx && !prev.inFnPlot) {
      setActiveRibbon("functionPlot");
      return;
    }
    if (inVisualCtx && !prev.inVisual) {
      setActiveRibbon("visualDiagram");
      return;
    }
    if (inImageCtx && !prev.inImage) {
      setActiveRibbon("pictureFormat");
      return;
    }
    if (inMathCtx && !prev.inMath) {
      setActiveRibbon("mathFormat");
      return;
    }
    if (inTocCtx && !prev.inToc) {
      setActiveRibbon("tocFormat");
      return;
    }
    if (inShapeCtx && !prev.inShape) {
      setActiveRibbon("shapeFormat");
      return;
    }
    if (inChartCtx && !prev.inChart) {
      setActiveRibbon("chartFormat");
      return;
    }
    if (ribbonContext.inTable && !prev.inTable) {
      setActiveRibbon("table");
      return;
    }
    if (inCalloutCtx && !prev.inCallout) {
      setActiveRibbon("calloutFormat");
      return;
    }
    if (inCoverCtx && !prev.inCover) {
      setActiveRibbon("coverFormat");
      return;
    }
    if (inCodeBlockCtx && !prev.inCodeBlock) {
      setActiveRibbon("codeBlockFormat");
      return;
    }
    if (!inFnPlotCtx && prev.inFnPlot) {
      setActiveRibbon((cur) => (cur === "functionPlot" ? (headerFooterMode ? "headerFooter" : lastRegularTabRef.current) : cur));
    }
    if (!inVisualCtx && prev.inVisual) {
      setActiveRibbon((cur) => (cur === "visualDiagram" ? (headerFooterMode ? "headerFooter" : lastRegularTabRef.current) : cur));
    }
    if (!inImageCtx && prev.inImage) {
      setActiveRibbon((cur) => (cur === "pictureFormat" ? (headerFooterMode ? "headerFooter" : lastRegularTabRef.current) : cur));
    }
    if (!inMathCtx && prev.inMath) {
      setActiveRibbon((cur) => (cur === "mathFormat" ? lastRegularTabRef.current : cur));
    }
    if (!inTocCtx && prev.inToc) {
      setActiveRibbon((cur) => (cur === "tocFormat" ? lastRegularTabRef.current : cur));
    }
    if (!inShapeCtx && prev.inShape) {
      setActiveRibbon((cur) => (cur === "shapeFormat" ? lastRegularTabRef.current : cur));
    }
    if (!inChartCtx && prev.inChart) {
      setActiveRibbon((cur) => (cur === "chartFormat" ? lastRegularTabRef.current : cur));
    }
    if (!ribbonContext.inTable && prev.inTable) {
      setActiveRibbon((cur) => (cur === "table" ? lastRegularTabRef.current : cur));
    }
    if (!inCalloutCtx && prev.inCallout) {
      setActiveRibbon((cur) => (cur === "calloutFormat" ? lastRegularTabRef.current : cur));
    }
    if (!inCoverCtx && prev.inCover) {
      setActiveRibbon((cur) => (cur === "coverFormat" ? lastRegularTabRef.current : cur));
    }
    if (!inCodeBlockCtx && prev.inCodeBlock) {
      setActiveRibbon((cur) => (cur === "codeBlockFormat" ? lastRegularTabRef.current : cur));
    }
  }, [ribbonContext.inTable, inImageCtx, inFnPlotCtx, inVisualCtx, inMathCtx, inCalloutCtx, inTocCtx, inCoverCtx, inCodeBlockCtx, inShapeCtx, inChartCtx, headerFooterMode]);

  if (!editor) return null;
  const chain = () => editor.chain().focus();
  const isRegularTab = (tab: RibbonTab): tab is RegularRibbonTab =>
    tab === "start" || tab === "insert" || tab === "page" || tab === "references" || tab === "review" || tab === "view";
  const openRibbon = (tab: RibbonTab) => {
    setColorPop(null);
    if (isRegularTab(tab)) lastRegularTabRef.current = tab;
    setActiveRibbon((current) => {
      // 上下文标签由元素选中态持有；再次点击同一上下文标签不收起，直到元素失选。
      if (current === tab && isContextualRibbonTab(tab)) return current;
      return current === tab ? (ribbonPinned ? current : null) : tab;
    });
  };
  const openColorPop = (kind: RibbonColorKind, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    setColorPop({
      kind,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 214)),
      top: rect.bottom + 4,
    });
  };
  const applyTextColor = (color: string) => {
    chain().setColor(color).run();
    setColorPop(null);
  };
  const applyHighlight = (color: string | null) => {
    if (color) chain().setHighlight({ color }).run();
    else chain().unsetHighlight().run();
    setColorPop(null);
  };
  const isDocx = editFormat === "html";
  const isMarkdown = editFormat === "markdown";
  const isPlainText = editFormat === "text";
  const sourceFormat = isMarkdown ? "Markdown" : null;
  const isSourceView = Boolean(sourceFormat && sourceView);

  // 字体下拉列表（ED-FONT-LOCAL-LIBRARY-01）：常用子集置顶（仅可用展示）+ 本地可用字体追加。
  const checkFontAvailable = (family: string): boolean => {
    try {
      return typeof document !== "undefined" && document.fonts?.check(`16px ${toCssFontFamily(family)}`);
    } catch {
      return true;
    }
  };
  const fontOptions: Array<{ name: string; common: boolean }> = [];
  const seen = new Set<string>();
  for (const common of COMMON_FONT_FAMILIES) {
    if (checkFontAvailable(common)) {
      fontOptions.push({ name: common, common: true });
      seen.add(common);
    }
  }
  for (const family of localFamilies ?? []) {
    if (seen.has(family)) continue;
    if (checkFontAvailable(family)) {
      fontOptions.push({ name: family, common: false });
      seen.add(family);
    }
  }
  fontOptions.sort((a, b) => Number(b.common) - Number(a.common) || a.name.localeCompare(b.name));
  const queryMatches = isSourceView
    ? sourceMatches(sourceText ?? "", findQuery)
    : documentMatches(editor, findQuery);
  const rawSize = (editor.getAttributes("textStyle").fontSize as string | undefined) ?? "";
  const currentSize = rawSize ? String(parseFloat(rawSize)) : "";
  const currentTextColor = (editor.getAttributes("textStyle").color as string | undefined) ?? "#000000";
  const currentHighlightColor = (editor.getAttributes("highlight").color as string | undefined) ?? "#FEF08A";
  const rawFontFamily = (editor.getAttributes("textStyle").fontFamily as string | undefined) ?? "";
  const computedCursorFont = (() => {
    if (rawFontFamily || !editor.view || !editor.state?.selection) return "";
    try {
      const domAt = editor.view.domAtPos(editor.state.selection.from);
      const el = domAt.node instanceof Element ? domAt.node : domAt.node.parentElement;
      if (!el || typeof window === "undefined") return "";
      const fam = window.getComputedStyle(el).fontFamily || "";
      return fam;
    } catch {
      return "";
    }
  })();
  const effectiveRawFont = rawFontFamily || computedCursorFont;
  const primaryFontToken = (effectiveRawFont.split(",")[0] ?? "")
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .replace(/\\(['"])/g, "$1")
    .trim();
  const matchedFontOption = fontOptions.find(
    (o) => o.name === primaryFontToken || o.name.toLowerCase() === primaryFontToken.toLowerCase(),
  );
  const currentFontFamily = matchedFontOption?.name ?? primaryFontToken;
  const currentLetterSpacing = (editor.getAttributes("textStyle").letterSpacing as string | undefined) ?? "";
  const currentUnderlineStyle = (editor.getAttributes("underline").decorationStyle as string | undefined) ?? "solid";
  const currentBulletStyle = (editor.getAttributes("bulletList").bulletStyle as string | undefined) ?? "disc";
  const activeHeading = [1, 2, 3, 4, 5, 6].find((level) => editor.isActive("heading", { level }));
  const paraAttrs = editor.getAttributes(activeHeading ? "heading" : "paragraph") as Record<string, unknown>;
  const activeStyleRole = (paraAttrs?.docxStyleRole as string | undefined) ?? "";
  const currentLineHeight = (paraAttrs?.lineHeight as string | undefined) ?? "";
  const currentSpaceBefore = (paraAttrs?.marginTop as string | undefined) ?? "";
  const currentSpaceAfter = (paraAttrs?.marginBottom as string | undefined) ?? "";
  const currentTextIndent = (paraAttrs?.textIndent as string | undefined) ?? "";
  const currentParaShading = (paraAttrs?.backgroundColor as string | undefined) ?? "";
  const currentParaBorder = (paraAttrs?.borderBottom as string | undefined) ?? "";
  const currentKeepNext = Boolean(paraAttrs?.keepNext);
  const currentKeepLines = Boolean(paraAttrs?.keepLines);
  const currentPageBreakBefore = Boolean(paraAttrs?.pageBreakBefore);

  const applyThemePreset = (themeId: string) => {
    setActiveThemeId(themeId);
    if (!themeId) return;
    applyDocumentThemeToEditor(
      editor,
      themeId as DocumentThemeId,
      edStore.getSnapshot().openPath,
    );
  };

  const currentBlockValue = activeHeading
    ? "h" + activeHeading
    : activeStyleRole === "title"
      ? "title"
      : activeStyleRole === "subtitle"
        ? "subtitle"
        : "p";

  const applyBlockStylePreset = (value: string) => {
    if (value === "p") {
      chain()
        .setParagraph()
        .updateAttributes("paragraph", {
          docxStyleId: null,
          docxStyleRole: null,
          styleColor: null,
          styleFontSize: null,
          styleFontFamily: null,
        })
        .run();
      return;
    }
    if (value === "title") {
      chain()
        .setParagraph()
        .setTextAlign("center")
        .updateAttributes("paragraph", {
          docxStyleId: "Title",
          docxStyleRole: "title",
          styleColor: null,
          styleFontSize: "28pt",
          styleFontFamily: null,
        })
        .run();
      return;
    }
    if (value === "subtitle") {
      chain()
        .setParagraph()
        .setTextAlign("center")
        .updateAttributes("paragraph", {
          docxStyleId: "Subtitle",
          docxStyleRole: "subtitle",
          styleColor: "#595959",
          styleFontSize: "15pt",
          styleFontFamily: null,
        })
        .run();
      return;
    }
    if (value === "pCompact") {
      chain()
        .setParagraph()
        .updateAttributes("paragraph", {
          docxStyleId: null,
          docxStyleRole: null,
          lineHeight: "1.15",
          spaceBeforePt: 0,
          spaceAfterPt: 0,
        })
        .run();
      return;
    }
    if (value === "code") {
      chain().toggleCodeBlock().run();
      return;
    }
    if (value === "quote") {
      chain().toggleBlockquote().run();
      return;
    }
    if (value === "callout") {
      const ch = chain() as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>;
      if (typeof ch.toggleWrap === "function") {
        (ch.toggleWrap("callout", { borderColor: "#2563EB", bgColor: "#EFF6FF" }) as { run: () => void }).run();
      } else {
        chain().insertContent({
          type: "callout",
          attrs: { borderColor: "#2563EB", bgColor: "#EFF6FF" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "重点提示：在此输入边框底纹框内容…" }] }],
        }).run();
      }
      return;
    }
    if (value.startsWith("h")) {
      const level = Number(value.slice(1));
      const turningOff = editor.isActive("heading", { level });
      const targetType = turningOff ? "paragraph" : "heading";
      const nextChain = chain().toggleHeading({ level: level as never }) as unknown as {
        updateAttributes?: (type: string, attrs: Record<string, unknown>) => { run: () => void };
        run: () => void;
      };
      if (typeof nextChain.updateAttributes === "function") {
        nextChain.updateAttributes(targetType, {
          docxStyleId: null,
          docxStyleRole: null,
          styleColor: null,
          styleFontSize: null,
          styleFontFamily: null,
        }).run();
      } else {
        nextChain.run();
      }
    }
  };

  const setFontSize = (value: string) => {
    if (!value) chain().unsetFontSize().run();
    else chain().setFontSize(value + "pt").run();
  };

  const stepFontSize = (delta: 1 | -1) => {
    const numeric = currentSize ? parseFloat(currentSize) : 12;
    const idx = FONT_SIZES.findIndex((s) => s >= numeric);
    const baseIdx = idx === -1 ? FONT_SIZES.length - 1 : idx;
    const nextIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, baseIdx + delta));
    setFontSize(String(FONT_SIZES[nextIdx]));
  };

  const updateCurrentBlockFormatting = (patch: Record<string, unknown>) => {
    const targetType = activeHeading ? "heading" : "paragraph";
    chain().updateAttributes(targetType, patch).run();
  };

  const adjustParagraphIndent = (deltaPt: number) => {
    const rawLeft = (paraAttrs?.marginLeft as string | undefined) ?? "0pt";
    const curPt = parseFloat(rawLeft) || 0;
    const nextPt = Math.max(0, Math.min(240, curPt + deltaPt));
    updateCurrentBlockFormatting({ marginLeft: nextPt > 0 ? `${nextPt}pt` : null });
  };

  const toggleFormatBrush = () => {
    if (formatBrush) {
      setFormatBrush(null);
      return;
    }
    const ts = editor.getAttributes("textStyle") as Record<string, string | undefined>;
    const hl = editor.getAttributes("highlight") as Record<string, string | undefined>;
    const align = ["left", "center", "right", "justify"].find((a) => editor.isActive({ textAlign: a }));
    setFormatBrush({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      strike: editor.isActive("strike"),
      color: ts.color,
      highlight: hl.color,
      fontSize: ts.fontSize,
      fontFamily: ts.fontFamily,
      textAlign: align,
      lineHeight: (paraAttrs?.lineHeight as string | null) ?? null,
      marginTop: (paraAttrs?.marginTop as string | null) ?? null,
      marginBottom: (paraAttrs?.marginBottom as string | null) ?? null,
      textIndent: (paraAttrs?.textIndent as string | null) ?? null,
      marginLeft: (paraAttrs?.marginLeft as string | null) ?? null,
      backgroundColor: (paraAttrs?.backgroundColor as string | null) ?? null,
      borderBottom: (paraAttrs?.borderBottom as string | null) ?? null,
    });
  };

  const transformSelectionCase = (
    mode: "sentence" | "upper" | "lower" | "title" | "toggle" | "halfWidth" | "fullWidth",
  ) => {
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const selected = editor.state.doc.textBetween(from, to, "\n");
    if (!selected) return;
    let next = selected;
    if (mode === "upper") {
      next = selected.toUpperCase();
    } else if (mode === "lower") {
      next = selected.toLowerCase();
    } else if (mode === "title") {
      next = selected.replace(/\b\w/g, (ch) => ch.toUpperCase());
    } else if (mode === "sentence") {
      next = selected.toLowerCase().replace(/(^\s*|[.!?。！？]\s+)([a-z])/g, (_, pre, ch) => `${pre}${ch.toUpperCase()}`);
    } else if (mode === "toggle") {
      next = Array.from(selected).map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join("");
    } else if (mode === "halfWidth") {
      next = selected.replace(/\u3000/g, " ").replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    } else if (mode === "fullWidth") {
      next = selected.replace(/ /g, "\u3000").replace(/[\u0021-\u007E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xFEE0));
    }
    editor.view.dispatch(editor.state.tr.insertText(next, from, to));
    editor.commands.focus();
  };

  const applyCircledChar = () => {
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      editor.chain().focus().insertContent("①").run();
      return;
    }
    const text = editor.state.doc.textBetween(from, to, "").trim();
    if (!text) return;
    const num = Number(text);
    let out = "";
    if (/^\d+$/.test(text) && num >= 1 && num <= 20) {
      out = String.fromCodePoint(0x2460 + num - 1);
    } else if (text.length === 1 && text >= "A" && text <= "Z") {
      out = String.fromCodePoint(0x24B6 + (text.charCodeAt(0) - 65));
    } else if (text.length === 1 && text >= "a" && text <= "z") {
      out = String.fromCodePoint(0x24D0 + (text.charCodeAt(0) - 97));
    } else {
      // 中文或任意单字：使用组合圆圈 U+20DD 形成真实带圈文字
      out = Array.from(text).map((ch) => `${ch}\u20DD`).join("");
    }
    editor.view.dispatch(editor.state.tr.insertText(out, from, to));
    editor.commands.focus();
  };

  const readSelectedBaseTextForPinyin = (): string => {
    const { from, to, empty } = editor.state.selection;
    if (empty) return "";
    return editor.state.doc
      .textBetween(from, to, "", (leaf) =>
        leaf.type.name === "ruby" ? String(leaf.attrs?.base ?? "") : "",
      )
      .trim();
  };

  const preparePinyinDraft = (mode: PinyinToneMode = pinyinToneMode) => {
    const base = readSelectedBaseTextForPinyin();
    const entries = buildPinyinEntries(base, mode);
    setPinyinEntries(entries);
    const firstHan = entries.findIndex((e) => e.isHan);
    setActivePinyinIdx(firstHan >= 0 ? firstHan : null);
  };

  const applyPinyinEntries = () => {
    const { from, to, empty } = editor.state.selection;
    const entries = pinyinEntries.length > 0 ? pinyinEntries : buildPinyinEntries(readSelectedBaseTextForPinyin(), pinyinToneMode);
    if (entries.length === 0) return;
    const hasRubyNode = Boolean(editor.schema?.nodes?.ruby);
    const activeMarks = (editor.state.storedMarks ?? editor.state.selection.$from.marks()).map((m) => ({
      type: m.type.name,
      ...(Object.keys(m.attrs ?? {}).length > 0 ? { attrs: m.attrs } : {}),
    }));
    if (hasRubyNode) {
      const nodes = entries.map((entry) => {
        const reading = normalizeNumberedPinyin(entry.reading).trim();
        if (entry.isHan && reading) {
          return {
            type: "ruby",
            attrs: { base: entry.char, reading },
            ...(activeMarks.length ? { marks: activeMarks } : {}),
          };
        }
        return {
          type: "text",
          text: entry.char,
          ...(activeMarks.length ? { marks: activeMarks } : {}),
        };
      });
      if (empty) {
        editor.chain().focus().insertContent(nodes).run();
      } else {
        editor.chain().focus().insertContentAt({ from, to }, nodes).run();
      }
    } else {
      const plain = entries
        .map((e) => (e.isHan && e.reading.trim() ? `${e.char}(${normalizeNumberedPinyin(e.reading).trim()})` : e.char))
        .join("");
      if (empty) editor.chain().focus().insertContent(plain).run();
      else editor.view.dispatch(editor.state.tr.insertText(plain, from, to));
    }
  };

  const clearPinyinInSelection = () => {
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const plain = readSelectedBaseTextForPinyin();
    if (!plain) return;
    const activeMarks = (editor.state.storedMarks ?? editor.state.selection.$from.marks()).map((m) => ({
      type: m.type.name,
      ...(Object.keys(m.attrs ?? {}).length > 0 ? { attrs: m.attrs } : {}),
    }));
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, {
        type: "text",
        text: plain,
        ...(activeMarks.length ? { marks: activeMarks } : {}),
      })
      .run();
    setPinyinEntries([]);
  };

  const applyEmphasisMarkOption = (style: "dot" | "circle", position: "under" | "over") => {
    const c = chain() as unknown as {
      toggleEmphasisMark?: (attrs: { style: "dot" | "circle"; position: "under" | "over" }) => { run: () => boolean };
    };
    c.toggleEmphasisMark?.({ style, position }).run();
  };

  const clearEmphasisMarkOption = () => {
    const c = chain() as unknown as { unsetEmphasisMark?: () => { run: () => boolean } };
    c.unsetEmphasisMark?.().run();
  };

  const applyBulletListStyle = (bulletStyle: string) => {
    if (!editor.isActive("bulletList")) {
      chain().toggleBulletList().updateAttributes("bulletList", { bulletStyle }).run();
    } else {
      chain().updateAttributes("bulletList", { bulletStyle }).run();
    }
  };

  const applyUnderlineStyle = (decorationStyle: string) => {
    chain().setMark("underline", { decorationStyle }).run();
  };

  const applyLetterSpacing = (letterSpacing: string) => {
    if (!letterSpacing) {
      chain().setMark("textStyle", { letterSpacing: null }).removeEmptyTextStyle().run();
    } else {
      chain().setMark("textStyle", { letterSpacing }).run();
    }
  };

  const hasCoverPage = (() => {
    let found = false;
    editor.state?.doc?.descendants?.((node) => {
      if (node.type?.name === "coverPage") {
        found = true;
        return false;
      }
      return true;
    });
    return found;
  })();

  const insertCoverPage = () => {
    runEdCommand(editor, "insertCoverPage");
  };

  const insertPageBreak = () => {
    runEdCommand(editor, "insertPageBreak");
  };

  const insertBlankPage = () => {
    chain()
      .insertContent([
        { type: "horizontalRule", attrs: { dataPageBreak: "1" } },
        { type: "paragraph" },
        { type: "horizontalRule", attrs: { dataPageBreak: "1" } },
      ])
      .run();
  };

  const insertAutoCaption = (kind: CaptionKind, includeChapter = false) => {
    insertSmartCaption(editor, kind, { includeChapter });
  };

  const applyOrderedListStyle = (listType: string) => {
    if (!listType) return;
    if (!editor.isActive("orderedList")) {
      chain().toggleOrderedList().updateAttributes("orderedList", { type: listType }).run();
    } else {
      chain().updateAttributes("orderedList", { type: listType }).run();
    }
  };

  const syncHeaderFooterOoxmlOverride = (
    kind: "header" | "footer",
    text: string,
    opts?: {
      align?: "left" | "center" | "right";
      bold?: boolean;
      italic?: boolean;
      colorHex?: string | null;
      borderRule?: boolean;
    },
  ) => {
    const activePath = edStore.getSnapshot().openPath;
    if (!activePath) return;
    const isHeader = kind === "header";
    const align = opts?.align ?? (isHeader ? (pageSetup?.headerAlign ?? "left") : (pageSetup?.footerAlign ?? "center"));
    const bold = opts?.bold ?? (isHeader ? Boolean(pageSetup?.headerBold) : Boolean(pageSetup?.footerBold));
    const italic = opts?.italic ?? (isHeader ? Boolean(pageSetup?.headerItalic) : Boolean(pageSetup?.footerItalic));
    const colorHex = opts?.colorHex !== undefined ? opts.colorHex : (isHeader ? pageSetup?.headerColorHex : pageSetup?.footerColorHex);
    const hasRule = opts?.borderRule ?? (isHeader ? Boolean(pageSetup?.headerBorderRule) : Boolean(pageSetup?.footerBorderRule));
    const variant = pageObjectTarget?.variant ?? "default";
    const partPath = isHeader
      ? variant === "first"
        ? "word/headerFirst.xml"
        : variant === "even"
          ? "word/headerEven.xml"
          : "word/header1.xml"
      : variant === "first"
        ? "word/footerFirst.xml"
        : variant === "even"
          ? "word/footerEven.xml"
          : "word/footer1.xml";
    recordDocxV2HeaderFooterOverride(
      activePath,
      partPath,
      kind,
      parseHeaderFooterTextToSpecs(text, align, {
        bold,
        italic,
        colorHex,
        borderRule: hasRule ? (isHeader ? "bottom" : "top") : undefined,
      }),
    );
  };

  const applyHeaderFooterTemplate = (templateId: string) => {
    const tpl = HEADER_FOOTER_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    if (onUpdatePageSetup) {
      onUpdatePageSetup({
        headerText: tpl.header || null,
        footerText: tpl.footer || null,
        headerAlign: tpl.headerAlign,
        footerAlign: tpl.footerAlign,
        headerBorderRule: tpl.headerBorderRule,
        footerBorderRule: false,
        showPageNumber: tpl.showPageNumber,
      });
    } else {
      onUpdateViewPrefs?.({
        headerText: tpl.header,
        footerText: tpl.footer,
        showPageNumbers: tpl.showPageNumber,
      });
    }
    syncHeaderFooterOoxmlOverride("header", tpl.header, {
      align: tpl.headerAlign,
      borderRule: tpl.headerBorderRule,
    });
    syncHeaderFooterOoxmlOverride("footer", tpl.footer, {
      align: tpl.footerAlign,
      borderRule: false,
    });
  };

  const activePageNumberRule: PageNumberRule = pageSetup?.pageNumberRule ?? {
    enabled: false,
    placement: "none",
    template: "{PAGE}",
    skipFirstPage: Boolean(pageSetup?.titlePage),
  };

  /** 将独立页码规则层与现有页眉/页脚正文合成多变体 OOXML（default/even/first），绝不覆盖正文。 */
  const syncPageNumberRuleOoxml = (rule: PageNumberRule | null) => {
    const activePath = edStore.getSnapshot().openPath;
    if (!activePath) return;
    const sec = pageSetup?.layout?.sections[0];
    const baseParagraphsOf = (kind: "header" | "footer"): PageObjectParagraph[] => {
      const part = kind === "header" ? sec?.headers.default : sec?.footers.default;
      if (part?.paragraphs && part.paragraphs.length > 0) return part.paragraphs;
      const txt = stripPageNumberTokens(kind === "header" ? effectiveHeaderText : effectiveFooterText);
      if (!txt) return [];
      const align = kind === "header" ? (pageSetup?.headerAlign ?? "left") : (pageSetup?.footerAlign ?? "center");
      return txt.split("\n").map((line) => ({
        align,
        runs: [{ text: line, bold: false, italic: false }],
      }));
    };
    const isMirrored = Boolean(
      rule?.enabled
      && (rule.placement === "footer-outside"
        || rule.placement === "footer-inside"
        || rule.placement === "header-outside"
        || rule.placement === "header-inside"),
    );
    const zone: "header" | "footer" = rule?.placement.startsWith("header-") ? "header" : "footer";
    const baseParas = baseParagraphsOf(zone);
    const borderRule = zone === "header"
      ? (pageSetup?.headerBorderRule ? "bottom" : undefined)
      : (pageSetup?.footerBorderRule ? "top" : undefined);

    recordDocxV2RichHeaderFooterOverride(
      activePath,
      zone === "header" ? "word/header1.xml" : "word/footer1.xml",
      zone,
      composeHeaderFooterParagraphsWithPageNumberRule(baseParas, rule, "default", zone),
      borderRule,
    );
    if (isMirrored) {
      recordDocxV2RichHeaderFooterOverride(
        activePath,
        zone === "header" ? "word/headerEven.xml" : "word/footerEven.xml",
        zone,
        composeHeaderFooterParagraphsWithPageNumberRule(baseParas, rule, "even", zone),
        borderRule,
      );
    }
    if (rule?.enabled && rule.skipFirstPage) {
      recordDocxV2RichHeaderFooterOverride(
        activePath,
        zone === "header" ? "word/headerFirst.xml" : "word/footerFirst.xml",
        zone,
        composeHeaderFooterParagraphsWithPageNumberRule(baseParas, rule, "first", zone),
        borderRule,
      );
    }
  };

  /** 更新独立声明式页码规则（支持奇偶页自动镜像、独立底行、跳过首页与独立字体颜色，绝不破坏页眉/页脚正文）。 */
  const updatePageNumberRule = (patch: Partial<PageNumberRule>) => {
    const nextRule: PageNumberRule = {
      ...activePageNumberRule,
      ...patch,
      style: patch.style !== undefined
        ? { ...(activePageNumberRule.style ?? {}), ...patch.style }
        : activePageNumberRule.style,
    };
    if (nextRule.placement !== "none" && patch.enabled === undefined) {
      nextRule.enabled = true;
    }
    const isMirrored = Boolean(
      nextRule.enabled
      && (nextRule.placement === "footer-outside"
        || nextRule.placement === "footer-inside"
        || nextRule.placement === "header-outside"
        || nextRule.placement === "header-inside"),
    );
    // 清理旧模型遗留的内联 {PAGE} 冲突，防止双页码重复显示，同时保留用户写好的页眉/页脚正文
    const cleanedFooter = stripPageNumberTokens(effectiveFooterText);
    const cleanedHeader = stripPageNumberTokens(effectiveHeaderText);
    if (onUpdatePageSetup) {
      onUpdatePageSetup({
        pageNumberRule: nextRule,
        evenAndOddHeaders: isMirrored,
        ...(nextRule.skipFirstPage ? { titlePage: true } : {}),
        ...(cleanedFooter !== effectiveFooterText ? { footerText: cleanedFooter || null } : {}),
        ...(cleanedHeader !== effectiveHeaderText ? { headerText: cleanedHeader || null } : {}),
        showPageNumber: false,
        showHeaderPageNumber: false,
      });
    }
    syncPageNumberRuleOoxml(nextRule);
  };

  /** 关闭全部页码（只关闭页码规则层并清理旧占位符，完整保留页眉/页脚正文）。 */
  const removeAllPageNumbers = () => {
    const disabledRule: PageNumberRule = {
      ...activePageNumberRule,
      enabled: false,
      placement: "none",
    };
    const cleanedFooter = stripPageNumberTokens(effectiveFooterText);
    const cleanedHeader = stripPageNumberTokens(effectiveHeaderText);
    if (onUpdatePageSetup) {
      onUpdatePageSetup({
        pageNumberRule: disabledRule,
        showPageNumber: false,
        showHeaderPageNumber: false,
        footerText: cleanedFooter || null,
        headerText: cleanedHeader || null,
      });
    } else {
      onUpdateViewPrefs?.({ showPageNumbers: false, footerText: cleanedFooter, headerText: cleanedHeader });
    }
    syncPageNumberRuleOoxml(disabledRule);
    syncHeaderFooterOoxmlOverride("footer", cleanedFooter);
    syncHeaderFooterOoxmlOverride("header", cleanedHeader);
  };

  /** 统一开关页脚页码（开启确保含 {PAGE} 并落盘，关闭剥离页码占位并落盘）。 */
  const toggleFooterPageNumberSafe = () => {
    const next = !effectiveShowPageNumbers;
    const nextText = next
      ? (effectiveFooterText.includes("{PAGE}")
        ? effectiveFooterText
        : effectiveFooterText.trim()
          ? `${effectiveFooterText.trim()} {PAGE}`
          : "{PAGE}")
      : stripPageNumberTokens(effectiveFooterText);
    if (onUpdatePageSetup) {
      onUpdatePageSetup({ showPageNumber: next, footerText: nextText || null });
    } else {
      onUpdateViewPrefs?.({ showPageNumbers: next, footerText: nextText });
    }
    syncHeaderFooterOoxmlOverride("footer", nextText);
  };

  /** 统一开关页眉页码（开启确保含 {PAGE} 并落盘，关闭剥离页码占位并落盘）。 */
  const toggleHeaderPageNumberSafe = () => {
    const next = !pageSetup?.showHeaderPageNumber;
    const nextText = next
      ? (effectiveHeaderText.includes("{PAGE}")
        ? effectiveHeaderText
        : effectiveHeaderText.trim()
          ? `${effectiveHeaderText.trim()} {PAGE}`
          : "{PAGE}")
      : stripPageNumberTokens(effectiveHeaderText);
    onUpdatePageSetup?.({ showHeaderPageNumber: next, headerText: nextText || null });
    syncHeaderFooterOoxmlOverride("header", nextText);
  };

  /** 一键生成并插入预设函数图像。 */
  const insertFunctionPlotPreset = async (spec: FunctionPlotSpec) => {
    try {
      const svg = buildSvgFromFunctionPlotSpec(spec);
      const pngDataUrl = await rasterizeSvgToPngDataUrl(svg, 480, 360);
      await insertFunctionPlot(svg, spec, pngDataUrl);
    } catch {
      setShowFunctionPlot(true);
    }
  };

  const insertCalloutBox = () => {
    runEdCommand(editor, "insertCallout");
  };

  /** 顶层块插入守卫（VULN-P1-02 / VULN-P1-05 / BUG-OBJ-03）：若选区为节点选中（图表/形状/图片等）则插在其后不覆写；若光标位于 callout/table/blockquote 容器内，自动跳出至容器后插入并滚入视口。 */
  const insertTopLevelBlock = (content: Record<string, unknown>) => {
    const selection = editor.state?.selection;
    const $from = selection?.$from;
    let exitPos: number | null = selection instanceof NodeSelection ? selection.to : null;
    if ($from) {
      for (let depth = $from.depth; depth >= 1; depth -= 1) {
        const name = $from.node(depth).type.name;
        if (name === "callout" || name === "table" || name === "blockquote" || name === "coverPage") {
          exitPos = $from.after(depth);
        }
      }
    }
    const base = exitPos !== null ? chain().insertContentAt(exitPos, content) : chain().insertContent(content);
    const maybeScroll = base as unknown as { scrollIntoView?: () => { run: () => void }; run: () => void };
    if (typeof maybeScroll.scrollIntoView === "function") {
      maybeScroll.scrollIntoView().run();
    } else {
      maybeScroll.run();
    }
  };

  // Binder 新建浮动文本框（支持横排与多角度竖排）：先以无 docxIndex 的受保护文本布局进入编辑器，
  // 保存时由 native_docx 生成 VML textbox（含对应 layout-flow）；重开后沿用可编辑受保护文本布局。
  const insertFloatingTextBox = (textDirection: "lrTb" | "tbRl" | "tbRlV" | "btLr" = "lrTb") => {
    const isVertical = textDirection !== "lrTb";
    insertTopLevelBlock({
      type: "protectedDocxObject",
      attrs: {
        docxProtected: "1",
        docxProtectedKind: "textbox",
        binderAuthored: "1",
        editLayout: "1",
        fallback: "",
        paperStyle: isVertical
          ? "width:96pt; height:240pt; min-height:240pt"
          : "width:240pt; min-height:96pt",
        ...(isVertical ? { textDirection } : {}),
      },
      content: [
        {
          type: "protectedDocxLine",
          content: [
            {
              type: "protectedDocxRun",
              attrs: { slot: 0 },
              content: [{ type: "text", text: isVertical ? "竖排文本框内容" : "请输入文本框内容" }],
            },
          ],
        },
      ],
    });
  };

  const insertTableOfContents = () => runEdCommand(editor, "insertToc");

  const insertMathFormula = () => {
    const latex = formulaLatex.trim() || "E = mc^2";
    chain()
      .insertContent({
        type: "math",
        attrs: {
          latex,
          display: formulaDisplay,
        },
      })
      .run();
  };

  const effectivePaper: PaperKind | undefined = pageSetup
    ? paperKindFromPageSetup(pageSetup.paperSize)
    : paper;
  const effectiveOrientation: PaperOrientation | undefined = pageSetup
    ? (pageSetup.orientation === "landscape" ? "landscape" : "portrait")
    : orientation;
  const effectiveMarginPreset: MarginPreset = pageSetup
    ? marginPresetFromMm(pageSetup)
    : (viewPrefs?.marginPreset ?? "normal");
  const effectiveColumns: 1 | 2 | 3 | 4 = pageSetup
    ? (Math.max(1, Math.min(4, Math.round(pageSetup.columns || 1))) as 1 | 2 | 3 | 4)
    : (viewPrefs?.columns ?? 1);
  const effectivePageColor = pageSetup ? (pageSetup.pageColor ?? "") : (viewPrefs?.pageColor ?? "");
  const effectiveWatermark = pageSetup ? (pageSetup.watermark ?? "") : (viewPrefs?.watermarkText ?? "");
  const effectiveWatermarkStyle: WatermarkStyle = pageSetup?.watermarkStyle ?? {};
  const updateWatermarkStyle = (patch: Partial<WatermarkStyle>) => {
    if (!onUpdatePageSetup) return;
    onUpdatePageSetup({
      ...(effectiveWatermark ? {} : { watermark: "草稿" }),
      watermarkStyle: { ...effectiveWatermarkStyle, ...patch },
    });
  };
  const effectiveHeaderText = pageSetup ? (pageSetup.headerText ?? "") : (viewPrefs?.headerText ?? "");
  const effectiveFooterText = pageSetup ? (pageSetup.footerText ?? "") : (viewPrefs?.footerText ?? "");
  const effectiveShowPageNumbers = pageSetup ? Boolean(pageSetup.showPageNumber) : Boolean(viewPrefs?.showPageNumbers);

  // 实时字数/段落/表格统计（仅在查看统计面板或状态显示时轻量计算）
  const docStats = (() => {
    const text = isSourceView ? (sourceText ?? "") : (editor.state?.doc?.textContent ?? "");
    const charsWithSpaces = text.length;
    const charsNoSpaces = text.replace(/\s+/g, "").length;
    const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
    const cjkCount = cjkMatches ? cjkMatches.length : 0;
    const latinWords = text
      .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    let paragraphs = 0;
    let tables = 0;
    editor.state?.doc?.descendants((node) => {
      if (node.type?.name === "paragraph" || node.type?.name === "heading") paragraphs += 1;
      else if (node.type?.name === "table") tables += 1;
      return true;
    });
    return {
      totalWords: cjkCount + latinWords,
      charsWithSpaces,
      charsNoSpaces,
      cjkCount,
      latinWords,
      paragraphs,
      tables,
    };
  })();

  const closeLinkDraft = () =>
    setLinkDraft({ open: false, value: "", text: "", initialText: "", from: 0, to: 0 });
  const openLinkPopover = () => {
    if (linkDraft.open) {
      closeLinkDraft();
      return;
    }
    const previous = (editor.getAttributes("link").href as string | undefined) ?? "";
    const sel = editor.state?.selection;
    const from = sel?.from ?? 0;
    const to = sel?.to ?? 0;
    const selectedText = from < to && editor.state?.doc
      ? editor.state.doc.textBetween(from, to, " ").trim()
      : "";
    setImageUrlDraft({ open: false, value: "" });
    setLinkDraft({
      open: true,
      value: previous,
      text: selectedText,
      initialText: selectedText,
      from,
      to,
    });
  };
  const submitLinkDraft = () => {
    const trimmed = linkDraft.value.trim();
    if (!trimmed) {
      if (linkDraft.from < linkDraft.to && linkDraft.to <= (editor.state?.doc?.content.size ?? 0)) {
        chain().setTextSelection({ from: linkDraft.from, to: linkDraft.to }).extendMarkRange("link").unsetLink().run();
      } else {
        chain().extendMarkRange("link").unsetLink().run();
      }
      closeLinkDraft();
      return;
    }
    if (/^\s*(javascript|vbscript|data):/i.test(trimmed)) {
      setLinkDraft({ ...linkDraft, error: "不支持 javascript:/data:/vbscript: 协议链接" });
      return;
    }
    const normalizedHref = /^(https?:|mailto:|tel:|#|\/)/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const docSize = editor.state?.doc?.content.size ?? 0;
    const validRange = linkDraft.from > 0 && linkDraft.to <= docSize && linkDraft.from <= linkDraft.to;
    const displayText = linkDraft.text.trim() || normalizedHref;
    const hasSelectedText = validRange && linkDraft.from < linkDraft.to;
    if (hasSelectedText && (!linkDraft.text.trim() || linkDraft.text.trim() === linkDraft.initialText)) {
      chain()
        .setTextSelection({ from: linkDraft.from, to: linkDraft.to })
        .extendMarkRange("link")
        .setLink({ href: normalizedHref })
        .run();
    } else if (validRange) {
      chain()
        .setTextSelection({ from: linkDraft.from, to: linkDraft.to })
        .insertContent({
          type: "text",
          text: displayText,
          marks: [{ type: "link", attrs: { href: normalizedHref } }],
        })
        .run();
    } else {
      // 兼容精简 mock editor（单测）
      chain().extendMarkRange("link").setLink({ href: normalizedHref }).run();
    }
    closeLinkDraft();
  };
  const openImagePopover = () => {
    if (localImageDropOnly) return;
    if (imageUrlDraft.open) {
      setImageUrlDraft({ open: false, value: "" });
      return;
    }
    closeLinkDraft();
    setImageUrlDraft({ open: true, value: "" });
  };
  const submitImageUrlDraft = () => {
    const trimmed = imageUrlDraft.value.trim();
    if (!trimmed) {
      setImageUrlDraft({ open: false, value: "" });
      return;
    }
    if (/^\s*(javascript|vbscript):/i.test(trimmed)) {
      setImageUrlDraft({ ...imageUrlDraft, error: "不支持该图片 URL 协议" });
      return;
    }
    chain().setImage({ src: trimmed }).run();
    setImageUrlDraft({ open: false, value: "" });
  };
  const insertFunctionPlot = async (
    svg: string,
    spec?: FunctionPlotSpec,
    pngDataUrl?: string | null,
  ) => {
    const snapshot = edStore.getSnapshot();
    if (!snapshot.openPath) throw new Error("没有打开的文档");
    const specJson = spec ? JSON.stringify(spec) : null;
    const alt = encodeFnPlotAlt(spec?.title, specJson);
    // VULN-P0-02：DOCX 模式优先走高分 PNG 受控媒体导入 + asset:// 投影，彻底消除 [?] 裂图与 DOC_LAYOUT_IMAGE_FAILED
    if (editFormat === "html" && pngDataUrl) {
      const imported = await importProjectImageData(
        snapshot.openPath,
        `function-plot-${Date.now()}.png`,
        pngDataUrl,
        snapshot.baseline,
      );
      insertTopLevelBlock({
        type: "paragraph",
        attrs: { textAlign: "center" },
        content: [
          {
            type: "image",
            attrs: {
              src: imported.displaySrc || pngDataUrl,
              binderMediaSrc: imported.mediaRef,
              alt,
              width: "480",
              fnPlotSpec: specJson,
            },
          },
        ],
      });
      return;
    }
    const bytes = new TextEncoder().encode(svg);
    const { src } = await writeEditMedia(
      snapshot.openPath,
      `function-plot-${Date.now()}.svg`,
      bytes,
      snapshot.baseline,
    );
    const fallbackSrc = src.startsWith("data:") || src.startsWith("http") || src.startsWith("asset:")
      ? src
      : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    chain()
      .insertContent({
        type: "image",
        attrs: { src: fallbackSrc, alt, width: "480", fnPlotSpec: specJson },
      })
      .scrollIntoView()
      .run();
  };
  const saveCurrent = async () => {
    if (saveState === "saving") return;
    setSaveState("saving");
    setSaveMessage("");
    try {
      const outcome = await triggerActiveSave();
      setSaveState(outcome.ok ? "saved" : "error");
      if (!outcome.ok) setSaveMessage(outcome.message ?? "保存失败，编辑内容仍保留");
    } catch (error) {
      setSaveState("error");
      setSaveMessage((error as { message?: string })?.message ?? "保存失败，编辑内容仍保留");
    }
  };
  const sourceTextarea = () => toolbarRef.current?.closest(".editor-host")?.querySelector<HTMLTextAreaElement>(".editor-source-view") ?? null;
  const selectSourceMatch = (match: TextMatch) => {
    const textarea = sourceTextarea();
    textarea?.focus();
    textarea?.setSelectionRange(match.from, match.to);
  };
  const selectDocumentMatch = (match: TextMatch) => {
    editor.chain().focus().setTextSelection(match).scrollIntoView().run();
  };
  const findNext = () => {
    if (!findQuery) {
      setFindMessage("请输入查找内容");
      return;
    }
    if (!queryMatches.length) {
      setFindMessage("未找到匹配内容");
      return;
    }
    const selectionEnd = isSourceView
      ? (sourceTextarea()?.selectionEnd ?? -1)
      : editor.state.selection.to;
    const match = queryMatches.find((item) => item.from >= selectionEnd) ?? queryMatches[0];
    if (isSourceView) selectSourceMatch(match);
    else selectDocumentMatch(match);
    setFindMessage(`${queryMatches.length} 处匹配`);
  };
  const replaceCurrent = () => {
    if (!findQuery) {
      setFindMessage("请输入查找内容");
      return;
    }
    if (!queryMatches.length) {
      setFindMessage("未找到匹配内容");
      return;
    }
    if (isSourceView) {
      const text = sourceText ?? "";
      const selection = sourceTextarea();
      const selected = selection ? text.slice(selection.selectionStart, selection.selectionEnd) : "";
      const match = selected === findQuery
        ? { from: selection!.selectionStart, to: selection!.selectionEnd }
        : (queryMatches.find((item) => item.from >= (selection?.selectionEnd ?? -1)) ?? queryMatches[0]);
      onSourceTextChange?.(text.slice(0, match.from) + replaceText + text.slice(match.to));
      setFindMessage("已替换 1 处");
      return;
    }
    const selected = editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "\n");
    const match = selected === findQuery
      ? { from: editor.state.selection.from, to: editor.state.selection.to }
      : (queryMatches.find((item) => item.from >= editor.state.selection.to) ?? queryMatches[0]);
    editor.view.dispatch(editor.state.tr.insertText(replaceText, match.from, match.to));
    editor.commands.focus();
    setFindMessage("已替换 1 处");
  };
  const replaceAll = () => {
    if (!findQuery) {
      setFindMessage("请输入查找内容");
      return;
    }
    if (!queryMatches.length) {
      setFindMessage("未找到匹配内容");
      return;
    }
    if (isSourceView) {
      const text = sourceText ?? "";
      onSourceTextChange?.(text.split(findQuery).join(replaceText));
    } else {
      let transaction = editor.state.tr;
      for (const match of [...queryMatches].reverse()) {
        transaction = transaction.insertText(replaceText, match.from, match.to);
      }
      editor.view.dispatch(transaction);
      editor.commands.focus();
    }
    setFindMessage(`已替换 ${queryMatches.length} 处`);
  };
  const jumpToLocation = (closeEl?: HTMLElement | null) => {
    const line = Number(jumpValue);
    if (!Number.isInteger(line) || line < 1) {
      setJumpMessage("请输入大于 0 的编号");
      return;
    }
    if (isSourceView) {
      const offset = sourceLineStart(sourceText ?? "", line);
      if (offset === null) {
        setJumpMessage("该行不存在");
        return;
      }
      selectSourceMatch({ from: offset, to: offset });
    } else {
      if (docStats.paragraphs > 0 && line > docStats.paragraphs) {
        setJumpMessage(`共 ${docStats.paragraphs} 段，请输入 1–${docStats.paragraphs}`);
        return;
      }
      onJumpToLine?.(line);
    }
    setJumpMessage("");
    closeEl?.closest("details")?.removeAttribute("open");
  };
  const goToPage = (page: number) => {
    const root = editor.view?.dom as HTMLElement | undefined;
    if (!root || page < 1 || page > pageInfo.total) return;
    const target = page === 1
      ? root
      : root.querySelectorAll<HTMLElement>(".rm-page-gap")[page - 2];
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
    setPageInfo((current) => ({ ...current, current: page }));
  };
  const exportCurrent = async (format: ExportFormat) => {
    if (!onExport || exportState === "exporting") return;
    setExportState("exporting");
    setExportMessage("正在保存并导出…");
    const outcome = await onExport(format);
    setExportState(outcome.ok ? "success" : "error");
    setExportMessage(outcome.message ?? (outcome.ok ? "导出完成" : "导出失败"));
  };
  const [openApps, setOpenApps] = useState<OpenAppCandidate[]>([]);
  const [browserOpenSupported, setBrowserOpenSupported] = useState(() => isBrowserOpenablePath(docPath));
  const [openAppsLoaded, setOpenAppsLoaded] = useState(false);

  useEffect(() => {
    setOpenApps([]);
    setOpenAppsLoaded(false);
    setBrowserOpenSupported(isBrowserOpenablePath(docPath));
  }, [docPath]);

  const loadOpenApps = async () => {
    if (!docPath || openAppsLoaded) return;
    setOpenAppsLoaded(true);
    try {
      const res = await listOpenApps(docPath);
      setOpenApps(res.apps ?? []);
      setBrowserOpenSupported(Boolean(res.browserSupported));
    } catch {
      setOpenApps([]);
      setBrowserOpenSupported(isBrowserOpenablePath(docPath));
    }
  };

  const copyDocPath = async () => {
    if (!docPath) return;
    try {
      await navigator.clipboard?.writeText(docPath);
      setLocalOpenState("done");
      setLocalOpenMessage("已复制文件路径");
    } catch {
      setLocalOpenState("error");
      setLocalOpenMessage("复制路径失败");
    }
  };

  const openExternalCurrent = async (options?: OpenExternalOptions) => {
    if (!onOpenExternal || localOpenState === "opening") return;
    setLocalOpenState("opening");
    setLocalOpenMessage("");
    try {
      const outcome = await onOpenExternal(options);
      setLocalOpenState(outcome.ok ? "done" : "error");
      setLocalOpenMessage(outcome.message ?? "");
    } catch (error) {
      setLocalOpenState("error");
      setLocalOpenMessage(error instanceof Error ? error.message : "本地打开失败");
    }
  };

  const isReviewBig = activeRibbon === "review" && !isPlainText && !isSourceView;
  const findMenu = (
    <RibbonMenu icon="find" title="查找和替换" label={isReviewBig ? "查找替换" : undefined} big={isReviewBig}>
      <div className="ed-rb-para-pop">
        <div className="ed-rb-para-grid">
          <span>查找</span>
          <input aria-label="查找内容" className="ed-rb-input" value={findQuery} onChange={(event) => setFindQuery(event.target.value)} />
          <span>替换</span>
          <input aria-label="替换内容" className="ed-rb-input" value={replaceText} onChange={(event) => setReplaceText(event.target.value)} />
        </div>
        <div className="ed-rb-row" style={{ marginTop: 8 }}>
          <TbBtn title="查找下一处" onClick={findNext}>下一处</TbBtn>
          <TbBtn title="替换当前匹配" onClick={replaceCurrent}>替换</TbBtn>
          <TbBtn title="替换全部匹配" onClick={replaceAll}>全部替换</TbBtn>
        </div>
        {(findMessage || findQuery) && (
          <span className="ed-rb-menu-state" role="status">{findMessage || `${queryMatches.length} 处匹配`}</span>
        )}
      </div>
    </RibbonMenu>
  );

  const jumpMenu = (
    <RibbonMenu
      icon="jump"
      title={isSourceView || isPlainText ? "跳转行号" : "跳转段落"}
      label={isReviewBig ? "定位跳转" : undefined}
      big={isReviewBig}
    >
      <div className="ed-rb-para-pop">
        <div className="ed-rb-row">
          <label className="ed-rb-field">
            <span>{isSourceView || isPlainText ? "行号" : `段落 (1–${Math.max(1, docStats.paragraphs)})`}</span>
            <input
              aria-label={isSourceView || isPlainText ? "跳转行号输入" : "跳转段落输入"}
              className="ed-rb-input ed-rb-input-xs"
              type="number"
              min="1"
              max={isSourceView || isPlainText ? undefined : Math.max(1, docStats.paragraphs)}
              value={jumpValue}
              onChange={(event) => setJumpValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  jumpToLocation(event.currentTarget);
                }
              }}
            />
          </label>
          <button
            type="button"
            className="ed-tb-btn"
            title={isSourceView || isPlainText ? "跳转到行号" : "跳转到段落"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => jumpToLocation(e.currentTarget)}
          >
            跳转
          </button>
        </div>
        {jumpMessage && <span className="ed-rb-menu-state" role="status">{jumpMessage}</span>}
      </div>
    </RibbonMenu>
  );

  const statsMenu = (
    <RibbonMenu icon="stats" title="文档字数统计" label={isReviewBig ? "字数统计" : undefined} big={isReviewBig}>
      <div className="ed-rb-stats-grid">
        <span>总字数：<b>{docStats.totalWords}</b></span>
        <span>字符（不计空格）：<b>{docStats.charsNoSpaces}</b></span>
        <span>字符（含空格）：<b>{docStats.charsWithSpaces}</b></span>
        <span>中文字符：<b>{docStats.cjkCount}</b></span>
        <span>西文词数：<b>{docStats.latinWords}</b></span>
        <span>段落 / 表格：<b>{docStats.paragraphs} / {docStats.tables}</b></span>
      </div>
    </RibbonMenu>
  );

  const pageNavControls = pageInfo.total > 0 ? (
    <div className="ed-rb-seg" role="group" aria-label="分页导航">
      <button
        type="button"
        className="ed-rb-icon-btn"
        title="上一页"
        aria-label="上一页"
        disabled={pageInfo.current <= 1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => goToPage(pageInfo.current - 1)}
      >
        ‹
      </button>
      <select
        className="ed-rb-seg-select"
        aria-label="选择页码"
        title="选择页码"
        value={pageInfo.current}
        onChange={(event) => goToPage(Number(event.target.value))}
      >
        {Array.from({ length: pageInfo.total }, (_, index) => (
          <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>
        ))}
      </select>
      <button
        type="button"
        className="ed-rb-icon-btn"
        title="下一页"
        aria-label="下一页"
        disabled={pageInfo.current >= pageInfo.total}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => goToPage(pageInfo.current + 1)}
      >
        ›
      </button>
    </div>
  ) : null;

  const pageNavMenu = pageNavControls ? (
    <RibbonMenu icon="paper" title="分页导航" label={isReviewBig ? "分页导航" : undefined} big={isReviewBig}>
      {pageNavControls}
    </RibbonMenu>
  ) : null;

  const exportMenu = exportTargets.length > 0 && onExport ? (
    <RibbonMenu icon="export" title="导出文档">
      <div className="ed-rb-menu-col" style={{ minWidth: 132 }}>
        {exportTargets.map((format) => (
          <button
            key={format}
            type="button"
            className="ed-rb-menu-item"
            title={format === "pdf" ? "输出 PDF（系统打印预览）" : `导出为 ${format.toUpperCase()}`}
            disabled={exportState === "exporting"}
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              void exportCurrent(format);
            }}
          >
            {format === "pdf" ? "输出 PDF" : `导出 ${format.toUpperCase()}`}
          </button>
        ))}
        {exportMessage && <span className={`ed-rb-menu-state ${exportState}`} role="status">{exportMessage}</span>}
      </div>
    </RibbonMenu>
  ) : null;

  const contentWidthControls = onContentWidthChange ? (
    <RibbonGroup label="内容宽度">
      <div className="ed-rb-row">
        {CONTENT_WIDTH_OPTIONS.map((option) => (
          <TbBtn
            key={String(option.value)}
            title={option.title}
            active={contentWidth === option.value}
            onClick={() => onContentWidthChange(option.value)}
          >
            {option.label}
          </TbBtn>
        ))}
      </div>
    </RibbonGroup>
  ) : null;

  const reviewMenus = (
    <>
      {findMenu}
      {jumpMenu}
      {statsMenu}
      {pageNavMenu}
    </>
  );

  const toggleRibbonPin = () => {
    if (ribbonPinned) {
      setRibbonPinned(false);
      setActiveRibbon(null);
    } else {
      setRibbonPinned(true);
      setActiveRibbon((cur) => cur ?? lastRegularTabRef.current ?? "start");
    }
  };
  const dynamicRibbonItems: Array<{ id: RibbonTab; label: string }> = [
    { id: "table", label: "表格工具" },
    { id: "pictureFormat", label: "图片格式" },
    { id: "shapeFormat", label: "形状格式" },
    { id: "chartFormat", label: "图表工具" },
    { id: "mathFormat", label: "公式工具" },
    { id: "functionPlot", label: "函数图像" },
    { id: "visualDiagram", label: "图示工具" },
    { id: "calloutFormat", label: "提示框" },
    { id: "tocFormat", label: "目录工具" },
    { id: "coverFormat", label: "封面页" },
    { id: "codeBlockFormat", label: "代码块" },
    { id: "headerFooter", label: "页眉页脚" },
    { id: "pageNumberFormat", label: "页码格式" },
  ];
  const openDynamicRibbon = (tab: RibbonTab) => {
    setColorPop(null);
    if (tab === "headerFooter") {
      enterHeaderFooterMode();
      return;
    }
    if (tab === "pageNumberFormat") {
      enterPageNumberMode();
      return;
    }
    setActiveRibbon(tab);
  };
  const ribbonTabs: Array<{ id: RibbonTab; label: string; contextual?: boolean }> = [
    { id: "start", label: "开始" },
    { id: "insert", label: "插入" },
    ...(effectivePaper !== undefined ? [{ id: "page" as const, label: "页面" }] : []),
    ...(effectivePaper !== undefined ? [{ id: "references" as const, label: "引用" }] : []),
    { id: "review", label: "审阅" },
    { id: "view", label: "视图" },
    ...(ribbonContext.inTable || activeRibbon === "table"
      ? [{ id: "table" as const, label: "表格工具", contextual: true }]
      : []),
    ...(inImageCtx || activeRibbon === "pictureFormat" ? [{ id: "pictureFormat" as const, label: "图片格式", contextual: true }] : []),
    ...(inFnPlotCtx || activeRibbon === "functionPlot" ? [{ id: "functionPlot" as const, label: "函数图像", contextual: true }] : []),
    ...(inVisualCtx || activeRibbon === "visualDiagram" ? [{ id: "visualDiagram" as const, label: "图示工具", contextual: true }] : []),
    ...(inMathCtx || activeRibbon === "mathFormat" ? [{ id: "mathFormat" as const, label: "公式工具", contextual: true }] : []),
    ...(inCalloutCtx || activeRibbon === "calloutFormat" ? [{ id: "calloutFormat" as const, label: "提示框", contextual: true }] : []),
    ...(inTocCtx || activeRibbon === "tocFormat" ? [{ id: "tocFormat" as const, label: "目录工具", contextual: true }] : []),
    ...(inCoverCtx || activeRibbon === "coverFormat" ? [{ id: "coverFormat" as const, label: "封面页", contextual: true }] : []),
    ...(inCodeBlockCtx || activeRibbon === "codeBlockFormat" ? [{ id: "codeBlockFormat" as const, label: "代码块", contextual: true }] : []),
    ...(inShapeCtx || activeRibbon === "shapeFormat" ? [{ id: "shapeFormat" as const, label: "形状格式", contextual: true }] : []),
    ...(inChartCtx || activeRibbon === "chartFormat" ? [{ id: "chartFormat" as const, label: "图表工具", contextual: true }] : []),
    ...(headerFooterMode || activeRibbon === "headerFooter" ? [{ id: "headerFooter" as const, label: "页眉页脚", contextual: true }] : []),
    ...(pageNumberMode || activeRibbon === "pageNumberFormat" ? [{ id: "pageNumberFormat" as const, label: "页码格式", contextual: true }] : []),
  ];
  const showTextRibbon = isPlainText || isSourceView;
  return (
    <div ref={toolbarRef} data-ui-target="editor-toolbar" className="ed-toolbar ed-rb" role="toolbar" aria-label="编辑工具栏">
      <div className="ed-rb-top">
        <div className="ed-rb-quick" aria-label="编辑器工具">
          <RibbonIconButton
            icon="save"
            title="保存当前文档"
            disabled={saveState === "saving"}
            onClick={() => { void saveCurrent(); }}
          />
          {exportMenu}
          {onExport && exportTargets?.includes("pdf") && (
            <RibbonIconButton
              icon="print"
              title="打印 / 输出 PDF"
              onClick={() => { void onExport("pdf"); }}
            />
          )}
          {onOpenExternal && (
            <RibbonIconButton
              icon="openExternal"
              title="本地打开"
              disabled={localOpenState === "opening"}
              onClick={() => { void openExternalCurrent(); }}
            />
          )}
          {saveState !== "idle" && (
            <span className={"ed-rb-save-state " + saveState} role="status">
              {saveState === "saved" ? "已保存" : saveState === "error" ? `保存失败：${saveMessage}` : "正在保存"}
            </span>
          )}
          {localOpenMessage && (
            <span
              className={"ed-rb-save-state " + (localOpenState === "error" ? "error" : "saved")}
              role="status"
            >
              {localOpenMessage}
            </span>
          )}
        </div>

        {!showTextRibbon ? (
          <div className="ed-rb-tabs" role="tablist" aria-label="功能区分类">
            {ribbonTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeRibbon === tab.id}
                className={
                  "ed-rb-tab" +
                  (activeRibbon === tab.id ? " active" : "") +
                  (tab.contextual ? " contextual" : "")
                }
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => openRibbon(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="ed-rb-mode-note" role="status">
            {isSourceView ? `${sourceFormat} 源码模式` : "纯文本模式"}
          </span>
        )}

        <div className="ed-rb-top-right">
          {isSourceView && onToggleSourceView && (
            <button
              type="button"
              className="ed-rb-mode-switch"
              onClick={onToggleSourceView}
              title="切换到富文本视图"
            >
              富文本
            </button>
          )}
          {showTextRibbon && (
            <button
              type="button"
              className="ed-rb-tools-toggle"
              aria-expanded={textToolsOpen}
              onClick={() => setTextToolsOpen((open) => !open)}
              title={textToolsOpen ? "隐藏审阅工具" : "显示审阅工具"}
            >
              工具
            </button>
          )}
          {!showTextRibbon && (
            <div className="ed-rb-top-quick" role="group" aria-label="快捷视图控制">
              {onToggleFocusMode && (
                <button
                  type="button"
                  className={"ed-rb-top-qbtn" + (focusMode ? " active" : "")}
                  title={focusMode ? "退出专注模式" : "专注模式"}
                  aria-label="专注模式"
                  aria-pressed={Boolean(focusMode)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onToggleFocusMode}
                >
                  <ToolIcon name="focus" size={14} />
                </button>
              )}
              {onFitWidth && (
                <button
                  type="button"
                  className="ed-rb-top-qbtn"
                  title="适应页面宽度"
                  aria-label="适应宽度"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onFitWidth}
                >
                  <ToolIcon name="fit" size={14} />
                </button>
              )}
              <button
                type="button"
                className={"ed-rb-top-qbtn" + (Math.round(zoom * 100) === 100 ? " active" : "")}
                title="一键调整至 100% 比例"
                aria-label="100% 比例"
                aria-pressed={Math.round(zoom * 100) === 100}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onZoomReset}
              >
                <ToolIcon name="zoomActual" size={14} />
              </button>
            </div>
          )}
          {!showTextRibbon && (
            <button
              type="button"
              className={"ed-rb-pin" + (ribbonPinned ? " active" : "")}
              title={ribbonPinned ? "取消固定并收起工具栏" : "固定工具栏"}
              aria-label={ribbonPinned ? "取消固定工具栏" : "固定工具栏"}
              aria-pressed={ribbonPinned}
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleRibbonPin}
            >
              <ToolIcon name="pin" size={13} />
            </button>
          )}
        </div>
      </div>

      {showTextRibbon ? (
        textToolsOpen ? (
          <div className="ed-rb-ribbon" aria-label="文档工具">
            <div className="ed-rb-scroll">
              {contentWidthControls}
              <RibbonGroup label="审阅 / 导航">{reviewMenus}</RibbonGroup>
            </div>
          </div>
        ) : null
      ) : (
        <div className="ed-rb-ribbon" aria-label="文档工具" hidden={!activeRibbon}>
          {activeRibbon && (
            <>
              <div ref={ribbonScrollRef} className="ed-rb-scroll">
                {activeRibbon === "start" && (
                  <>
                    <RibbonGroup label="文档与历史">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="save"
                          label="保存"
                          title={`保存当前文档 (${formatShortcut("Mod+S")})`}
                          disabled={saveState === "saving"}
                          onClick={() => { void saveCurrent(); }}
                        />
                        <div className="ed-rb-stack">
                          {onExport && exportTargets.some((f) => f !== "pdf") ? (
                            <RibbonMenu icon="export" label="转换" title="转换并导出为其他格式">
                              <div className="ed-rb-menu-list" role="menu" aria-label="转换格式">
                                {exportTargets.filter((f) => f !== "pdf").map((format) => (
                                  <button
                                    key={format}
                                    type="button"
                                    className="ed-rb-menu-item"
                                    disabled={exportState === "exporting"}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                      void exportCurrent(format);
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph"><ToolIcon name="export" size={14} /></span>
                                    <span>转换为 {format.toUpperCase()}</span>
                                  </button>
                                ))}
                                {exportMessage && (
                                  <span className={`ed-rb-menu-state ${exportState}`} role="status">{exportMessage}</span>
                                )}
                              </div>
                            </RibbonMenu>
                          ) : null}
                          {onExport && exportTargets.includes("pdf") && (
                            <RibbonMedButton
                              icon="print"
                              label="打印"
                              title="打印 / 输出 PDF"
                              onClick={() => { void onExport("pdf"); }}
                            />
                          )}
                        </div>
                        {!isPlainText && !isSourceView && (
                          <div className="ed-rb-stack">
                            <RibbonMedButton
                              icon="undo"
                              label="撤销"
                              title={`撤销 (${formatShortcut("Mod+Z")})`}
                              disabled={!editor || !canRunEdCommand(editor, "undo")}
                              onClick={() => runEdCommand(editor, "undo")}
                            />
                            <RibbonMedButton
                              icon="redo"
                              label="重做"
                              title={`重做 (${formatShortcut("Mod+Shift+Z")})`}
                              disabled={!editor || !canRunEdCommand(editor, "redo")}
                              onClick={() => runEdCommand(editor, "redo")}
                            />
                          </div>
                        )}
                      </div>
                    </RibbonGroup>

                    {onPaste && !isSourceView && !isPlainText && (
                      <RibbonGroup label="剪贴板">
                        <div className="ed-rb-row">
                          <RibbonMenu icon="paste" label="粘贴" title={`粘贴 (${formatShortcut("Mod+V")})，下拉选择粘贴方式`} big>
                            <div className="ed-rb-menu-list" role="menu" aria-label="粘贴方式">
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                  onPaste();
                                }}
                              >
                                <span className="ed-rb-menu-glyph"><ToolIcon name="paste" size={14} /></span>
                                <span>粘贴（保留格式）</span>
                              </button>
                              {onPastePlain && (
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                    onPastePlain();
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph"><ToolIcon name="clear" size={14} /></span>
                                  <span>粘贴为纯文本</span>
                                </button>
                              )}
                            </div>
                          </RibbonMenu>
                          <div className="ed-rb-stack">
                            <RibbonMedButton icon="copy" label="复制" title={`复制 (${formatShortcut("Mod+C")})`} onClick={() => onCopy?.()} />
                            <RibbonMedButton icon="cut" label="剪切" title={`剪切 (${formatShortcut("Mod+X")})`} onClick={() => onCut?.()} />
                          </div>
                        </div>
                      </RibbonGroup>
                    )}

                    <RibbonGroup label="快捷格式">
                      <div className="ed-rb-stack-compact">
                        {isDocx && (
                          <RibbonIconButton
                            icon="painter"
                            title="格式刷"
                            active={Boolean(formatBrush)}
                            onClick={toggleFormatBrush}
                          />
                        )}
                        <RibbonIconButton
                          icon="clear"
                          title="清除文字格式（保留段落结构）"
                          onClick={() => runEdCommand(editor, "clearFormatting")}
                        />
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="字体" ariaLabel="文字格式">
                      <div className="ed-rb-row" style={{ gap: 4 }}>
                        <div className="ed-rb-stack">
                          {isDocx && (
                            <div className="ed-rb-row">
                              <RibbonSplitCaret
                                title="字体选择"
                                ariaLabel="字体选择"
                                summaryText={`${currentFontFamily || "默认字体"} ▾`}
                                summaryClassName="ed-rb-combo-trigger"
                                summaryStyle={{ width: 106 }}
                              >
                                <div className="ed-rb-menu-list ed-rb-menu-scroll" role="menu" aria-label="字体列表">
                                  <button
                                    type="button"
                                    className={"ed-rb-menu-item" + (!currentFontFamily ? " active" : "")}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      chain().unsetFontFamily().run();
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph">{!currentFontFamily ? "✓" : ""}</span>
                                    <span>默认字体</span>
                                  </button>
                                  {fontOptions.map((option) => (
                                    <button
                                      key={option.name}
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentFontFamily === option.name ? " active" : "")}
                                      style={{ fontFamily: toCssFontFamily(option.name) }}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        chain().setFontFamily(toCssFontFamily(option.name)).run();
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentFontFamily === option.name ? "✓" : ""}</span>
                                      <span>{option.name}</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonSplitCaret>
                              <select
                                className="ed-rb-hidden-input"
                                aria-label="字体"
                                value={currentFontFamily}
                                onChange={(event) => {
                                  if (event.target.value) chain().setFontFamily(toCssFontFamily(event.target.value)).run();
                                  else chain().unsetFontFamily().run();
                                }}
                              >
                                <option value="">默认字体</option>
                                {currentFontFamily && !matchedFontOption && (
                                  <option value={currentFontFamily}>{currentFontFamily}</option>
                                )}
                                {fontOptions.map((option) => (
                                  <option key={option.name} value={option.name}>{option.name}</option>
                                ))}
                              </select>
                              <RibbonSplitCaret
                                title="字号选择"
                                ariaLabel="字号选择"
                                summaryText={`${
                                  currentSize
                                    ? (CHINESE_FONT_SIZES.find((c) => String(c.pt) === currentSize)?.label ?? `${currentSize} pt`)
                                    : "默认字号"
                                } ▾`}
                                summaryClassName="ed-rb-combo-trigger"
                                summaryStyle={{ width: 92 }}
                              >
                                <div className="ed-rb-menu-list ed-rb-menu-scroll" role="menu" aria-label="字号列表">
                                  <button
                                    type="button"
                                    className={"ed-rb-menu-item" + (!currentSize ? " active" : "")}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      setFontSize("");
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph">{!currentSize ? "✓" : ""}</span>
                                    <span>默认字号</span>
                                  </button>
                                  <div className="ed-rb-menu-section-label">中文字号</div>
                                  {CHINESE_FONT_SIZES.map((cs) => (
                                    <button
                                      key={cs.label}
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentSize === String(cs.pt) ? " active" : "")}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        setFontSize(String(cs.pt));
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentSize === String(cs.pt) ? "✓" : ""}</span>
                                      <span>{cs.label}</span>
                                    </button>
                                  ))}
                                  <div className="ed-rb-menu-section-label">数字字号</div>
                                  {FONT_SIZES.map((size) => (
                                    <button
                                      key={size}
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentSize === String(size) ? " active" : "")}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        setFontSize(String(size));
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentSize === String(size) ? "✓" : ""}</span>
                                      <span>{size} pt</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonSplitCaret>
                              <select
                                className="ed-rb-hidden-input"
                                aria-label="字号"
                                value={currentSize}
                                onChange={(event) => setFontSize(event.target.value)}
                              >
                                <option value="">默认字号</option>
                                {FONT_SIZES.map((size) => <option key={size} value={size}>{size} pt</option>)}
                              </select>
                              <RibbonIconButton icon="fontUp" title="增大字号" onClick={() => stepFontSize(1)} />
                              <RibbonIconButton icon="fontDown" title="减小字号" onClick={() => stepFontSize(-1)} />
                              <RibbonMenu icon="spacing" title="字符间距（字距）">
                                <div className="ed-rb-menu-list" role="menu" aria-label="字距选项">
                                  {LETTER_SPACING_OPTIONS.map((opt) => (
                                    <button
                                      key={opt.label}
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentLetterSpacing === opt.value ? " active" : "")}
                                      title={opt.label}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        applyLetterSpacing(opt.value);
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{opt.glyph}</span>
                                      <span>{opt.label}</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonMenu>
                              <RibbonSplitCaret
                                title="自动拼音指南（支持词组多音字、声调模式与一键清除）"
                                summaryText="ĀH"
                                summaryClassName="ed-rb-icon-btn"
                                summaryStyle={{ width: 26, height: 26, fontSize: 11, fontWeight: 600 }}
                              >
                                <div
                                  className="ed-rb-pinyin-pop"
                                  onMouseEnter={() => {
                                    if (pinyinEntries.length === 0) preparePinyinDraft();
                                  }}
                                >
                                  <div className="ed-rb-pinyin-head">
                                    <span>拼音指南</span>
                                    <div className="ed-rb-pinyin-modes" role="group" aria-label="声调显示模式">
                                      {(
                                        [
                                          { id: "symbol", label: "带声调" },
                                          { id: "none", label: "无声调" },
                                          { id: "toneOnly", label: "仅声调" },
                                        ] as const
                                      ).map((m) => (
                                        <button
                                          key={m.id}
                                          type="button"
                                          className={`ed-rb-pagenum-fmt-chip${pinyinToneMode === m.id ? " is-active" : ""}`}
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={() => {
                                            setPinyinToneMode(m.id);
                                            preparePinyinDraft(m.id);
                                          }}
                                        >
                                          {m.label}
                                        </button>
                                      ))}
                                    </div>
                                    <button
                                      type="button"
                                      className="ed-rb-pagenum-fmt-chip"
                                      title="重新读取当前选中文字并自动生成拼音"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => preparePinyinDraft()}
                                    >
                                      识别选区
                                    </button>
                                  </div>
                                  {pinyinEntries.length === 0 ? (
                                    <div className="ed-rb-pinyin-empty">
                                      请先在正文中选中汉字，再点击「识别选区」自动生成拼音（支持多音字校对与 pin1 自动标调）。
                                    </div>
                                  ) : (
                                    <>
                                      <div className="ed-rb-pinyin-grid">
                                        {pinyinEntries.map((entry, idx) =>
                                          entry.isHan ? (
                                            <div
                                              key={`${entry.char}-${idx}`}
                                              className={`ed-rb-pinyin-cell${activePinyinIdx === idx ? " is-active" : ""}`}
                                              onClick={() => setActivePinyinIdx(idx)}
                                            >
                                              <input
                                                type="text"
                                                className="ed-rb-pinyin-cell-input"
                                                aria-label={`${entry.char} 的拼音`}
                                                value={entry.reading}
                                                onFocus={() => setActivePinyinIdx(idx)}
                                                onChange={(e) => {
                                                  const nextVal = normalizeNumberedPinyin(e.target.value);
                                                  setPinyinEntries((prev) =>
                                                    prev.map((item, i) => (i === idx ? { ...item, reading: nextVal } : item)),
                                                  );
                                                }}
                                              />
                                              <span className="ed-rb-pinyin-cell-char">{entry.char}</span>
                                              {entry.candidates.length > 1 && (
                                                <div className="ed-rb-pinyin-cands">
                                                  {entry.candidates.slice(0, 4).map((cand) => (
                                                    <button
                                                      key={cand}
                                                      type="button"
                                                      className={`ed-rb-pinyin-cand${entry.reading === cand ? " is-active" : ""}`}
                                                      onMouseDown={(e) => e.preventDefault()}
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        setPinyinEntries((prev) =>
                                                          prev.map((item, i) => (i === idx ? { ...item, reading: cand } : item)),
                                                        );
                                                      }}
                                                    >
                                                      {cand}
                                                    </button>
                                                  ))}
                                                </div>
                                              )}
                                            </div>
                                          ) : (
                                            <div key={`${entry.char}-${idx}`} className="ed-rb-pinyin-cell is-punct">
                                              <span className="ed-rb-pinyin-cell-char">{entry.char}</span>
                                            </div>
                                          ),
                                        )}
                                      </div>
                                      {activePinyinIdx !== null && pinyinEntries[activePinyinIdx]?.isHan && (
                                        <div className="ed-rb-pinyin-tonebar">
                                          <span className="ed-rb-pinyin-tonebar-label">
                                            调「{pinyinEntries[activePinyinIdx].char}」声调：
                                          </span>
                                          {(
                                            [
                                              { tone: 1, label: "1声 ˉ" },
                                              { tone: 2, label: "2声 ˊ" },
                                              { tone: 3, label: "3声 ˇ" },
                                              { tone: 4, label: "4声 ˋ" },
                                              { tone: 0, label: "轻声" },
                                            ] as const
                                          ).map((t) => (
                                            <button
                                              key={t.tone}
                                              type="button"
                                              className="ed-rb-pagenum-fmt-chip"
                                              onMouseDown={(e) => e.preventDefault()}
                                              onClick={() => {
                                                const targetIdx = activePinyinIdx;
                                                setPinyinEntries((prev) =>
                                                  prev.map((item, i) =>
                                                    i === targetIdx
                                                      ? { ...item, reading: applyToneToSyllable(item.reading, t.tone) }
                                                      : item,
                                                  ),
                                                );
                                              }}
                                            >
                                              {t.label}
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </>
                                  )}
                                  <div className="ed-rb-gallery-footer ed-rb-gallery-footer-split">
                                    <button
                                      type="button"
                                      className="ed-rb-gallery-action"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        clearPinyinInSelection();
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      清除注音
                                    </button>
                                    <button
                                      type="button"
                                      className="ed-rb-pill primary"
                                      title="将拼音写入选中文字"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        applyPinyinEntries();
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      应用注音
                                    </button>
                                  </div>
                                </div>
                              </RibbonSplitCaret>
                              <RibbonSplitCaret
                                title="着重号 / 重标（独立支持下着重号、上着重号与空心圈）"
                                summaryText="Ạ"
                                summaryClassName={"ed-rb-icon-btn" + (editor.isActive("emphasisMark") ? " active" : "")}
                                summaryStyle={{ width: 26, height: 26, fontSize: 12, fontWeight: 700 }}
                              >
                                <div className="ed-rb-menu-list" role="menu" aria-label="着重号（上下重标）选项">
                                  {(
                                    [
                                      { style: "dot", position: "under", glyph: "字̣", label: "下着重号（中文圆点）" },
                                      { style: "dot", position: "over", glyph: "字̇", label: "上着重号（顶部圆点）" },
                                      { style: "circle", position: "under", glyph: "字̥", label: "下重标（空心圆圈）" },
                                      { style: "circle", position: "over", glyph: "字̊", label: "上重标（顶部空心圈）" },
                                    ] as const
                                  ).map((opt) => {
                                    const cur = editor.getAttributes("emphasisMark") as { style?: string; position?: string };
                                    const active =
                                      editor.isActive("emphasisMark")
                                      && (cur.style ?? "dot") === opt.style
                                      && (cur.position ?? "under") === opt.position;
                                    return (
                                      <button
                                        key={`${opt.style}-${opt.position}`}
                                        type="button"
                                        className={"ed-rb-menu-item" + (active ? " active" : "")}
                                        title={opt.label}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          applyEmphasisMarkOption(opt.style, opt.position);
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">{opt.glyph}</span>
                                        <span>{opt.label}</span>
                                      </button>
                                    );
                                  })}
                                  <button
                                    type="button"
                                    className="ed-rb-menu-item"
                                    title="清除选中文字的着重号"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      clearEmphasisMarkOption();
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph">✕</span>
                                    <span>清除重标</span>
                                  </button>
                                </div>
                              </RibbonSplitCaret>
                            </div>
                          )}
                          <div className="ed-rb-row">
                            <RibbonIconButton icon="bold" title="加粗 ⌘B" active={isEdCommandActive(editor, "bold")} onClick={() => runEdCommand(editor, "bold")} />
                            <RibbonIconButton icon="italic" title="斜体 ⌘I" active={isEdCommandActive(editor, "italic")} onClick={() => runEdCommand(editor, "italic")} />
                            {!isMarkdown && (
                              <span className="ed-rb-split">
                                <RibbonIconButton icon="underline" title="下划线 ⌘U" active={isEdCommandActive(editor, "underline")} onClick={() => runEdCommand(editor, "underline")} />
                                <RibbonSplitCaret title="下划线样式">
                                  <div className="ed-rb-menu-list" role="menu" aria-label="下划线样式选项">
                                    {UNDERLINE_STYLE_OPTIONS.map((opt) => (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        className={"ed-rb-menu-item" + (isEdCommandActive(editor, "underline") && currentUnderlineStyle === opt.value ? " active" : "")}
                                        title={opt.label}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          applyUnderlineStyle(opt.value);
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">{opt.glyph}</span>
                                        <span>{opt.label}</span>
                                      </button>
                                    ))}
                                  </div>
                                </RibbonSplitCaret>
                              </span>
                            )}
                            <RibbonIconButton icon="strike" title="删除线" active={isEdCommandActive(editor, "strike")} onClick={() => runEdCommand(editor, "strike")} />
                            {!isMarkdown && (
                              <>
                                <RibbonIconButton icon="superscript" title="上标" active={isEdCommandActive(editor, "superscript")} onClick={() => runEdCommand(editor, "superscript")} />
                                <RibbonIconButton icon="subscript" title="下标" active={isEdCommandActive(editor, "subscript")} onClick={() => runEdCommand(editor, "subscript")} />
                                <button
                                  type="button"
                                  className="ed-rb-color"
                                  title="字体颜色"
                                  aria-label="字体颜色"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={(event) => openColorPop("font", event.currentTarget)}
                                >
                                  <ToolIcon name="fontColor" />
                                  <i style={{ backgroundColor: currentTextColor }} />
                                </button>
                                <input
                                  className="ed-rb-hidden-input"
                                  type="color"
                                  aria-label="文字颜色"
                                  value={currentTextColor}
                                  onChange={(event) => applyTextColor(event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="ed-rb-color"
                                  title="突出显示 / 背景色"
                                  aria-label="突出显示 / 背景色"
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={(event) => openColorPop("highlight", event.currentTarget)}
                                >
                                  <ToolIcon name="highlight" />
                                  <i style={{ backgroundColor: currentHighlightColor }} />
                                </button>
                                <input
                                  className="ed-rb-hidden-input"
                                  type="color"
                                  aria-label="文字背景"
                                  value={currentHighlightColor}
                                  onChange={(event) => chain().toggleHighlight({ color: event.target.value }).run()}
                                />
                              </>
                            )}
                            {!isMarkdown && (
                              <RibbonMenu icon="case" title="更改大小写">
                                <div className="ed-rb-menu-list" role="menu" aria-label="更改大小写选项">
                                  <button type="button" className="ed-rb-menu-item" title="句首字母大写" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("sentence")}>
                                    <span className="ed-rb-menu-glyph">Aa</span><span>句首字母大写</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="转换为全小写" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("lower")}>
                                    <span className="ed-rb-menu-glyph">aa</span><span>全小写 (abc)</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="转换为全大写" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("upper")}>
                                    <span className="ed-rb-menu-glyph">AA</span><span>全大写 (ABC)</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="首字母大写" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("title")}>
                                    <span className="ed-rb-menu-glyph">Ab</span><span>词首字母大写 (Abc)</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="切换大小写" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("toggle")}>
                                    <span className="ed-rb-menu-glyph">aB</span><span>切换大小写 (aBC)</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="全角转半角" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("halfWidth")}>
                                    <span className="ed-rb-menu-glyph">半</span><span>转为半角</span>
                                  </button>
                                  <button type="button" className="ed-rb-menu-item" title="半角转全角" onMouseDown={(e) => e.preventDefault()} onClick={() => transformSelectionCase("fullWidth")}>
                                    <span className="ed-rb-menu-glyph">全</span><span>转为全角</span>
                                  </button>
                                </div>
                              </RibbonMenu>
                            )}
                            <RibbonIconButton icon="code" title="行内代码" active={isEdCommandActive(editor, "code")} onClick={() => runEdCommand(editor, "code")} />
                            {!isMarkdown && (
                              <button
                                type="button"
                                className="ed-rb-icon-btn"
                                style={{ fontSize: 13 }}
                                title="圈绕文字（带圈字符）"
                                aria-label="圈绕文字"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={applyCircledChar}
                              >
                                Ⓐ
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="段落">
                      <div className="ed-rb-stack">
                        <div className="ed-rb-row">
                          {!isMarkdown && (
                            <div className="ed-rb-seg" role="group" aria-label="段落对齐">
                              <RibbonIconButton
                                icon="alignLeft"
                                title="左对齐"
                                active={isEdCommandActive(editor, "alignLeft") && paraAttrs?.textAlignLast !== "justify"}
                                onClick={() => { updateCurrentBlockFormatting({ textAlignLast: null }); runEdCommand(editor, "alignLeft"); }}
                              />
                              <RibbonIconButton
                                icon="alignCenter"
                                title="居中"
                                active={isEdCommandActive(editor, "alignCenter") && paraAttrs?.textAlignLast !== "justify"}
                                onClick={() => { updateCurrentBlockFormatting({ textAlignLast: null }); runEdCommand(editor, "alignCenter"); }}
                              />
                              <RibbonIconButton
                                icon="alignRight"
                                title="右对齐"
                                active={isEdCommandActive(editor, "alignRight") && paraAttrs?.textAlignLast !== "justify"}
                                onClick={() => { updateCurrentBlockFormatting({ textAlignLast: null }); runEdCommand(editor, "alignRight"); }}
                              />
                              <RibbonIconButton
                                icon="alignJustify"
                                title="两端对齐"
                                active={isEdCommandActive(editor, "alignJustify") && paraAttrs?.textAlignLast !== "justify"}
                                onClick={() => { updateCurrentBlockFormatting({ textAlignLast: null }); runEdCommand(editor, "alignJustify"); }}
                              />
                              <RibbonIconButton
                                icon="alignDistributed"
                                title="分散对齐"
                                active={paraAttrs?.textAlignLast === "justify"}
                                onClick={() => {
                                  const next = paraAttrs?.textAlignLast === "justify" ? null : "justify";
                                  if (next) runEdCommand(editor, "alignJustify");
                                  updateCurrentBlockFormatting({ textAlignLast: next });
                                }}
                              />
                            </div>
                          )}
                          <span className="ed-rb-split">
                            <RibbonIconButton icon="bullets" title="无序列表" active={isEdCommandActive(editor, "bulletList")} onClick={() => runEdCommand(editor, "bulletList")} />
                            {!isMarkdown && (
                              <RibbonSplitCaret title="项目符号样式">
                                <div className="ed-rb-menu-list" role="menu" aria-label="项目符号选项">
                                  {BULLET_STYLE_OPTIONS.map((opt) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      className={"ed-rb-menu-item" + (isEdCommandActive(editor, "bulletList") && currentBulletStyle === opt.value ? " active" : "")}
                                      title={opt.label}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        applyBulletListStyle(opt.value);
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{opt.glyph}</span>
                                      <span>{opt.label}</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonSplitCaret>
                            )}
                          </span>
                          <span className="ed-rb-split">
                            <RibbonIconButton icon="numbering" title="有序列表" active={isEdCommandActive(editor, "orderedList")} onClick={() => runEdCommand(editor, "orderedList")} />
                            {!isMarkdown && (
                              <RibbonSplitCaret title="有序列表编号样式" ariaLabel="编号样式">
                                <div className="ed-rb-menu-list" role="menu" aria-label="编号样式选项">
                                  {ORDERED_LIST_STYLES.map((st) => (
                                    <button
                                      key={st.value}
                                      type="button"
                                      className={"ed-rb-menu-item" + (isEdCommandActive(editor, "orderedList") && editor.getAttributes("orderedList").type === st.value ? " active" : "")}
                                      title={`编号样式 ${st.label}`}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        applyOrderedListStyle(st.value);
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{st.value}.</span>
                                      <span>{st.label}</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonSplitCaret>
                            )}
                          </span>
                          {isMarkdown && (
                            <RibbonIconButton icon="bullets" title="任务列表" active={isEdCommandActive(editor, "taskList")} onClick={() => runEdCommand(editor, "taskList")} />
                          )}
                          <RibbonIconButton icon="listMoveLeft" title="降低列表层级" disabled={!canRunEdCommand(editor, "liftListItem")} onClick={() => runEdCommand(editor, "liftListItem")} />
                          <RibbonIconButton icon="listMoveRight" title="提高列表层级" disabled={!canRunEdCommand(editor, "sinkListItem")} onClick={() => runEdCommand(editor, "sinkListItem")} />
                        </div>
                        <div className="ed-rb-row">
                          {!isMarkdown && (
                            <>
                              <RibbonMenu icon="lineSpacing" title="行距" label={currentLineHeight ? `${currentLineHeight}倍` : undefined} hideCaret>
                                <div className="ed-rb-menu-list" role="menu" aria-label="行距">
                                  <button
                                    type="button"
                                    className={"ed-rb-menu-item" + (!currentLineHeight ? " active" : "")}
                                    title="默认行距"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      updateCurrentBlockFormatting({ lineHeight: null });
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph">{!currentLineHeight ? "✓" : ""}</span>
                                    <span>默认行距</span>
                                  </button>
                                  {LINE_SPACINGS.map((ls) => (
                                    <button
                                      key={ls}
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentLineHeight === ls ? " active" : "")}
                                      title={`行距 ${ls} 倍`}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        updateCurrentBlockFormatting({ lineHeight: ls });
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentLineHeight === ls ? "✓" : ""}</span>
                                      <span>{ls} 倍行距</span>
                                    </button>
                                  ))}
                                </div>
                              </RibbonMenu>
                              <RibbonMenu icon="spacing" title="段落间距 / 边框">
                                <div className="ed-rb-para-pop">
                                  <div className="ed-rb-para-grid">
                                    <span>段前距</span>
                                    <select
                                      aria-label="段前间距"
                                      value={currentSpaceBefore}
                                      onChange={(event) => updateCurrentBlockFormatting({ marginTop: event.target.value || null })}
                                    >
                                      <option value="">默认</option>
                                      {SPACE_PT_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
                                    </select>
                                    <span>段后距</span>
                                    <select
                                      aria-label="段后间距"
                                      value={currentSpaceAfter}
                                      onChange={(event) => updateCurrentBlockFormatting({ marginBottom: event.target.value || null })}
                                    >
                                      <option value="">默认</option>
                                      {SPACE_PT_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
                                    </select>
                                    <span>段落底纹</span>
                                    <select
                                      aria-label="段落底纹"
                                      value={currentParaShading}
                                      onChange={(event) => updateCurrentBlockFormatting({ backgroundColor: event.target.value || null })}
                                    >
                                      {PARAGRAPH_SHADING_SWATCHES.map((s) => (
                                        <option key={s.label} value={s.hex}>{s.label}</option>
                                      ))}
                                    </select>
                                    <span>段落边框</span>
                                    <select
                                      aria-label="段落边框方向"
                                      value={
                                        !currentParaBorder
                                          ? "none"
                                          : currentParaBorder.startsWith("top:")
                                            ? "top"
                                            : currentParaBorder.startsWith("left:")
                                              ? "left"
                                              : currentParaBorder.startsWith("right:")
                                                ? "right"
                                                : currentParaBorder.startsWith("all:")
                                                  ? "all"
                                                  : "bottom"
                                      }
                                      onChange={(event) => {
                                        const v = event.target.value;
                                        const line = "1px solid #94A3B8";
                                        if (v === "none") updateCurrentBlockFormatting({ borderBottom: null });
                                        else if (v === "bottom") updateCurrentBlockFormatting({ borderBottom: line });
                                        else if (v === "top") updateCurrentBlockFormatting({ borderBottom: `top:${line}` });
                                        else if (v === "left") updateCurrentBlockFormatting({ borderBottom: `left:${line}` });
                                        else if (v === "right") updateCurrentBlockFormatting({ borderBottom: `right:${line}` });
                                        else if (v === "all") updateCurrentBlockFormatting({ borderBottom: `all:${line}` });
                                      }}
                                    >
                                      <option value="none">无框线</option>
                                      <option value="bottom">下框线</option>
                                      <option value="top">上框线</option>
                                      <option value="left">左框线</option>
                                      <option value="right">右框线</option>
                                      <option value="all">所有框线</option>
                                    </select>
                                  </div>
                                  <div className="ed-rb-para-divider" />
                                  <div className="ed-rb-menu-list" role="menu" aria-label="段落分页控制">
                                    <button
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentKeepNext ? " active" : "")}
                                      title="与下段同页（防止标题与正文分页分离）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => updateCurrentBlockFormatting({ keepNext: currentKeepNext ? null : true })}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentKeepNext ? "✓" : "¶"}</span>
                                      <span>与下段同页</span>
                                    </button>
                                    <button
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentKeepLines ? " active" : "")}
                                      title="段中不分页（保持整段在同一页）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => updateCurrentBlockFormatting({ keepLines: currentKeepLines ? null : true })}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentKeepLines ? "✓" : "≡"}</span>
                                      <span>段中不分页</span>
                                    </button>
                                    <button
                                      type="button"
                                      className={"ed-rb-menu-item" + (currentPageBreakBefore ? " active" : "")}
                                      title="段前分页（本段强制从新页开始）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => updateCurrentBlockFormatting({ pageBreakBefore: currentPageBreakBefore ? null : "before" })}
                                    >
                                      <span className="ed-rb-menu-glyph">{currentPageBreakBefore ? "✓" : "↵"}</span>
                                      <span>段前分页</span>
                                    </button>
                                  </div>
                                </div>
                              </RibbonMenu>
                              <span className="ed-rb-split">
                                <RibbonIconButton
                                  icon="firstIndent"
                                  title="首行缩进 2字符"
                                  active={currentTextIndent === "2em" || currentTextIndent === "24pt"}
                                  onClick={() => updateCurrentBlockFormatting({
                                    textIndent: currentTextIndent === "2em" || currentTextIndent === "24pt" ? null : "2em",
                                  })}
                                />
                                <RibbonSplitCaret title="段首缩进与悬挂缩进设置">
                                  <div className="ed-rb-para-pop ed-rb-indent-pop" role="menu" aria-label="段首缩进选项">
                                    <div className="ed-rb-menu-hd">段首缩进预设</div>
                                    <div className="ed-rb-menu-list">
                                      <button
                                        type="button"
                                        className={"ed-rb-menu-item" + (!currentTextIndent ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          updateCurrentBlockFormatting({ textIndent: null, marginLeft: null, marginRight: null });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">≡</span>
                                        <span>无缩进（顶格）</span>
                                      </button>
                                      <button
                                        type="button"
                                        className={"ed-rb-menu-item" + (currentTextIndent === "2em" || currentTextIndent === "24pt" ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          updateCurrentBlockFormatting({ textIndent: "2em" });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">⇥</span>
                                        <span>首行缩进 2 字符（正文标准）</span>
                                      </button>
                                      <button
                                        type="button"
                                        className={"ed-rb-menu-item" + (currentTextIndent === "4em" ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          updateCurrentBlockFormatting({ textIndent: "4em" });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">⇥</span>
                                        <span>首行缩进 4 字符</span>
                                      </button>
                                      <button
                                        type="button"
                                        className={"ed-rb-menu-item" + (currentTextIndent === "-2em" ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          updateCurrentBlockFormatting({ marginLeft: "2em", textIndent: "-2em" });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">⇤</span>
                                        <span>悬挂缩进 2 字符（文献标准）</span>
                                      </button>
                                      <button
                                        type="button"
                                        className={"ed-rb-menu-item" + (currentTextIndent === "-4em" ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          updateCurrentBlockFormatting({ marginLeft: "4em", textIndent: "-4em" });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-menu-glyph">⇤</span>
                                        <span>悬挂缩进 4 字符</span>
                                      </button>
                                    </div>
                                    <div className="ed-rb-menu-sep" />
                                    <div className="ed-rb-menu-hd">自定义缩进量（字符）</div>
                                    <div className="ed-rb-indent-row">
                                      <select
                                        className="ed-hf-rich-select"
                                        aria-label="段首缩进模式"
                                        value={
                                          currentTextIndent.startsWith("-")
                                            ? "hanging"
                                            : currentTextIndent
                                              ? "firstLine"
                                              : "none"
                                        }
                                        onChange={(e) => {
                                          const mode = e.target.value;
                                          const absVal = Math.max(0.5, Math.abs(Number.parseFloat(currentTextIndent) || 2));
                                          if (mode === "none") {
                                            updateCurrentBlockFormatting({ textIndent: null });
                                          } else if (mode === "firstLine") {
                                            updateCurrentBlockFormatting({ textIndent: `${absVal}em` });
                                          } else {
                                            updateCurrentBlockFormatting({ marginLeft: `${absVal}em`, textIndent: `-${absVal}em` });
                                          }
                                        }}
                                      >
                                        <option value="none">无特殊缩进</option>
                                        <option value="firstLine">首行缩进</option>
                                        <option value="hanging">悬挂缩进</option>
                                      </select>
                                      <input
                                        type="number"
                                        aria-label="段首缩进字符数"
                                        className="ed-rb-input ed-rb-input-xs"
                                        style={{ width: 56 }}
                                        min={0}
                                        max={10}
                                        step={0.5}
                                        value={currentTextIndent ? Math.abs(Number.parseFloat(currentTextIndent) || 0) : 0}
                                        onChange={(e) => {
                                          const n = Number(e.target.value);
                                          if (!Number.isFinite(n) || n < 0 || n > 10) return;
                                          if (n === 0) {
                                            updateCurrentBlockFormatting({ textIndent: null });
                                          } else if (currentTextIndent.startsWith("-")) {
                                            updateCurrentBlockFormatting({ marginLeft: `${n}em`, textIndent: `-${n}em` });
                                          } else {
                                            updateCurrentBlockFormatting({ textIndent: `${n}em` });
                                          }
                                        }}
                                      />
                                      <span style={{ fontSize: 11, color: "var(--ink-4)" }}>字符</span>
                                    </div>
                                  </div>
                                </RibbonSplitCaret>
                              </span>
                              <RibbonIconButton icon="outdent" title="减少段落缩进" onClick={() => adjustParagraphIndent(-21)} />
                              <RibbonIconButton icon="indent" title="增加段落缩进" onClick={() => adjustParagraphIndent(21)} />
                              {onUpdateViewPrefs && (
                                <RibbonIconButton
                                  icon="marks"
                                  title="显示 / 隐藏分段符与软换行符 ¶"
                                  active={Boolean(viewPrefs?.showFormattingMarks)}
                                  onClick={() => onUpdateViewPrefs({ showFormattingMarks: !viewPrefs?.showFormattingMarks })}
                                />
                              )}
                            </>
                          )}
                          <RibbonIconButton icon="quote" title="引用" active={isEdCommandActive(editor, "blockquote")} onClick={() => runEdCommand(editor, "blockquote")} />
                          <RibbonIconButton icon="codeBlock" title="代码块" active={isEdCommandActive(editor, "codeBlock")} onClick={() => runEdCommand(editor, "codeBlock")} />
                          <RibbonIconButton icon="hrLine" title="插入分隔线" onClick={() => runEdCommand(editor, "insertHorizontalRule")} />
                        </div>
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="样式">
                      <div className="ed-rb-row">
                        {!isDocx && (
                          <label className="ed-rb-field">
                            <select aria-label="块类型" value={currentBlockValue} onChange={(event) => applyBlockStylePreset(event.target.value)}>
                              <option value="p">正文</option>
                              {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={"h" + level}>标题 {level}</option>)}
                            </select>
                          </label>
                        )}
                        {isDocx && (
                          <StylesGalleryDock
                            editor={editor}
                            currentBlockValue={currentBlockValue}
                            customStylePreview={customStylePreview}
                            setCustomStylePreview={setCustomStylePreview}
                            activeThemeId={activeThemeId}
                            onApplyBlockStylePreset={applyBlockStylePreset}
                            onApplyThemePreset={applyThemePreset}
                            onClearFormatting={() => {
                              chain().unsetAllMarks().setParagraph().run();
                            }}
                          />
                        )}
                      </div>
                    </RibbonGroup>
                  </>
                )}

                {activeRibbon === "insert" && (
                  <>
                    {editFormat === "html" && (
                      <RibbonGroup label="页面">
                        <div className="ed-rb-stack">
                          <div className="ed-rb-row">
                            <RibbonMenu icon="cover" title="封面与现代预设" label="封面">
                              <div className="ed-rb-menu-list" role="menu" aria-label="封面预设">
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title={hasCoverPage ? "文档已含封面页" : "插入封面"}
                                  disabled={hasCoverPage}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertCoverPage();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph" aria-hidden="true">📄</span>
                                  <span>默认封面</span>
                                </button>
                                {MODERN_COVER_PRESETS.map((cp, idx) => (
                                  <button
                                    key={cp.id}
                                    type="button"
                                    className="ed-rb-menu-item"
                                    title={`插入${cp.label}`}
                                    disabled={hasCoverPage}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      editor.chain().focus().insertCoverPage({
                                        coverStyle: cp.coverStyle,
                                        accentColor: cp.accentColor,
                                        title: cp.title,
                                        subtitle: cp.subtitle,
                                        author: cp.author,
                                      }).run();
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph" aria-hidden="true">{["▬", "❖", "🎓", "▎", "■"][idx] ?? "▣"}</span>
                                    <span>{cp.label}</span>
                                  </button>
                                ))}
                                {hasCoverPage && (
                                  <button
                                    type="button"
                                    className="ed-rb-menu-item danger"
                                    title="删除当前封面页"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      let coverRange: { from: number; to: number } | null = null;
                                      editor.state.doc.descendants((node, pos) => {
                                        if (!coverRange && node.type.name === "coverPage") {
                                          coverRange = { from: pos, to: pos + node.nodeSize };
                                          return false;
                                        }
                                        return true;
                                      });
                                      if (coverRange) {
                                        const range = coverRange as { from: number; to: number };
                                        editor.view.dispatch(
                                          editor.state.tr
                                            .delete(range.from, range.to)
                                            .setMeta("allowProtectedMutation", true),
                                        );
                                      }
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph" aria-hidden="true">✕</span>
                                    <span>删除当前封面</span>
                                  </button>
                                )}
                              </div>
                            </RibbonMenu>
                            <RibbonMedButton icon="blankPage" label="空白页" title="插入空白页（前后各插分页符）" onClick={insertBlankPage} />
                          </div>
                          <div className="ed-rb-row">
                            <RibbonMedButton icon="pageBreak" label="分页符" title="插入分页符" onClick={insertPageBreak} />
                            <RibbonMedButton icon="hrLine" label="分隔线" title="插入水平分隔线" onClick={() => runEdCommand(editor, "insertHorizontalRule")} />
                          </div>
                        </div>
                      </RibbonGroup>
                    )}

                    <RibbonGroup label="表格与插图">
                      <div className="ed-rb-row">
                        <RibbonMenu icon="table" title="插入表格" label="表格" big>
                          <div
                            className="ed-rb-table-grid-wrap"
                            onMouseLeave={() => setTableGridHover(null)}
                          >
                            <div className="ed-rb-table-grid-title">
                              {tableGridHover ? `插入 ${tableGridHover.r}×${tableGridHover.c} 表格` : "选择表格尺寸"}
                            </div>
                            <div className="ed-rb-table-grid" role="grid" aria-label="表格尺寸网格">
                              {Array.from({ length: 8 }, (_, rIdx) =>
                                Array.from({ length: 10 }, (_, cIdx) => {
                                  const r = rIdx + 1;
                                  const c = cIdx + 1;
                                  const active = Boolean(tableGridHover && r <= tableGridHover.r && c <= tableGridHover.c);
                                  return (
                                    <button
                                      key={`${r}-${c}`}
                                      type="button"
                                      className={"ed-rb-table-grid-cell" + (active ? " active" : "")}
                                      aria-label={`插入 ${r} 行 ${c} 列表格`}
                                      onMouseEnter={() => setTableGridHover({ r, c })}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        chain().insertTable({ rows: r, cols: c, withHeaderRow: true }).run();
                                        setTableGridHover(null);
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    />
                                  );
                                }),
                              )}
                            </div>
                            <div style={{ display: "flex", gap: 4, justifyContent: "center", marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--rule)", width: "100%" }}>
                              <TbBtn title="插入表格（3×3）" onClick={() => { chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); }}>3×3</TbBtn>
                              {!isMarkdown && (
                                <>
                                  <TbBtn title="插入 2×2 表格" onClick={() => { chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run(); }}>2×2</TbBtn>
                                  <TbBtn title="插入 4×4 表格" onClick={() => { chain().insertTable({ rows: 4, cols: 4, withHeaderRow: true }).run(); }}>4×4</TbBtn>
                                  <TbBtn title="插入 5×4 表格" onClick={() => { chain().insertTable({ rows: 5, cols: 4, withHeaderRow: true }).run(); }}>5×4</TbBtn>
                                </>
                              )}
                            </div>
                          </div>
                        </RibbonMenu>
                        <RibbonMenu icon="image" title="插入图片" label="图片" big>
                          <div className="ed-rb-menu-list" role="menu" aria-label="插入图片方式">
                            {localImageDropOnly && onPickLocalImageFile && (
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                title="选择本地 PNG/JPEG 图片导入"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  localImageInputRef.current?.click();
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                }}
                              >
                                <span className="ed-rb-menu-glyph">📁</span>
                                <span>导入本地图</span>
                              </button>
                            )}
                            {onInsertWorkspaceImage && (
                              <button
                                type="button"
                                className={"ed-rb-menu-item" + (showWorkspaceImagePicker ? " active" : "")}
                                title="从工作区选择图片"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => setShowWorkspaceImagePicker((open) => !open)}
                              >
                                <span className="ed-rb-menu-glyph" aria-hidden="true">🗂</span>
                                <span>工作区图片</span>
                              </button>
                            )}
                            {localImageDropOnly ? (
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                title="请将本地 PNG/JPEG 图片拖入文档"
                                disabled
                              >
                                <span className="ed-rb-menu-glyph" aria-hidden="true">↘</span>
                                <span>请将本地 PNG/JPEG 图片拖入文档</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={"ed-rb-menu-item" + (imageUrlDraft.open ? " active" : "")}
                                title="插入网络图片"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={openImagePopover}
                              >
                                <span className="ed-rb-menu-glyph" aria-hidden="true">🌐</span>
                                <span>插入网络图片</span>
                              </button>
                            )}
                          </div>
                          {!localImageDropOnly && imageUrlDraft.open && (
                            <form
                              className="ed-rb-inline-form"
                              onSubmit={(event) => {
                                event.preventDefault();
                                submitImageUrlDraft();
                              }}
                            >
                              <input
                                autoFocus
                                type="text"
                                aria-label="图片 URL 输入"
                                placeholder="https://example.com/image.png"
                                value={imageUrlDraft.value}
                                onChange={(event) => setImageUrlDraft({ open: true, value: event.target.value })}
                                onKeyDown={(event) => {
                                  if (event.key === "Escape") {
                                    event.preventDefault();
                                    setImageUrlDraft({ open: false, value: "" });
                                  }
                                }}
                              />
                              <button type="submit">插入</button>
                              <button type="button" onClick={() => setImageUrlDraft({ open: false, value: "" })}>取消</button>
                              {imageUrlDraft.error && <span className="ed-rb-menu-state error" role="alert">{imageUrlDraft.error}</span>}
                            </form>
                          )}
                          {showWorkspaceImagePicker && onInsertWorkspaceImage && (
                            <div className="ed-rb-image-picker" role="group" aria-label="工作区图片列表">
                              {workspaceImages.length === 0 ? (
                                <span className="ed-rb-menu-state">工作区暂无 PNG/JPEG 图片</span>
                              ) : (
                                workspaceImages.slice(0, 12).map((imgPath) => (
                                  <button
                                    key={imgPath}
                                    type="button"
                                    className="ed-rb-image-item"
                                    title={`插入 ${imgPath}`}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={(e) => {
                                      onInsertWorkspaceImage(imgPath);
                                      setShowWorkspaceImagePicker(false);
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    {imgPath}
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </RibbonMenu>
                        {editFormat === "html" && (
                          <>
                            <RibbonMenu icon="shapes" title="插入形状（54 种分类预设）" label="形状" big>
                              <div className="ed-rb-gallery-panel ed-rb-shape-gallery" role="menu" aria-label="精选形状分类">
                                {SHAPE_GROUPS.map((group) => (
                                  <div key={group.id} className="ed-rb-gallery-section">
                                    <div className="ed-rb-gallery-hd">{group.label}</div>
                                    <div className="ed-rb-shape-icon-grid" role="group" aria-label={group.label}>
                                      {group.items.map((s) => (
                                        <button
                                          key={s.preset}
                                          type="button"
                                          className="ed-rb-shape-icon-btn"
                                          title={s.label}
                                          aria-label={`插入${s.label}`}
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={(e) => {
                                            insertTopLevelBlock({
                                              type: "shape",
                                              attrs: { preset: s.preset, width: 160, height: s.isLine ? 24 : 90 },
                                            });
                                            e.currentTarget.closest("details")?.removeAttribute("open");
                                          }}
                                        >
                                          <ShapeMiniIcon preset={s.preset} />
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </RibbonMenu>
                            <div className="ed-rb-stack">
                              <RibbonMenu icon="chart" label="图表" title="插入图表（5 类 16 种预设，含横向条形、堆叠、组合与漏斗图）">
                                <div className="ed-rb-gallery-panel ed-rb-chart-gallery" role="menu" aria-label="图表类型">
                                  {CHART_GROUPS.map((group) => (
                                    <div key={group.id} className="ed-rb-gallery-section">
                                      <div className="ed-rb-gallery-hd">{group.label}</div>
                                      <div className="ed-rb-chart-grid">
                                        {group.items.map((item) => (
                                          <button
                                            key={item.id}
                                            type="button"
                                            className="ed-rb-chart-card"
                                            title={`插入${item.label}：${item.desc}`}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={(e) => {
                                              insertTopLevelBlock({
                                                type: "columnChart",
                                                attrs: item.attrs,
                                              });
                                              e.currentTarget.closest("details")?.removeAttribute("open");
                                            }}
                                          >
                                            <ChartMiniGlyph type={item.glyph} />
                                            <span className="ed-rb-chart-card-label">{item.label}</span>
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </RibbonMenu>
                              <div className="ed-rb-row">
                                <RibbonMenu icon="fnPlot" label="函数图" title="插入数学函数图像（常用预设或自定义）">
                                  <div className="ed-rb-gallery-panel ed-rb-preset-gallery" role="menu" aria-label="函数图预设">
                                    {FUNCTION_PLOT_GROUPS.map((group) => (
                                      <div key={group.id} className="ed-rb-gallery-section">
                                        <div className="ed-rb-gallery-hd">{group.label}</div>
                                        <div className="ed-rb-preset-list">
                                          {group.items.map((preset) => (
                                            <button
                                              key={preset.id}
                                              type="button"
                                              className="ed-rb-preset-row"
                                              title={`一键插入：${preset.label}（${preset.formula}）`}
                                              onMouseDown={(e) => e.preventDefault()}
                                              onClick={(e) => {
                                                e.currentTarget.closest("details")?.removeAttribute("open");
                                                void insertFunctionPlotPreset(preset.spec);
                                              }}
                                            >
                                              <span className="ed-rb-preset-title">{preset.label}</span>
                                              <span className="ed-rb-preset-sub">{preset.formula}</span>
                                            </button>
                                          ))}
                                        </div>
                                      </div>
                                    ))}
                                    <div className="ed-rb-gallery-footer">
                                      <button
                                        type="button"
                                        className="ed-rb-gallery-action"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                          setShowFunctionPlot(true);
                                        }}
                                      >
                                        自定义函数编辑器…
                                      </button>
                                    </div>
                                  </div>
                                </RibbonMenu>
                              </div>
                            </div>
                            <div className="ed-rb-stack">
                              <RibbonMenu icon="codeBlock" label="图示" title="插入 Mermaid 流程图 / 时序图 / 架构图 / 思维导图或 SVG 图示">
                                  <div className="ed-rb-gallery-panel ed-rb-preset-gallery" role="menu" aria-label="图示模板">
                                    {VISUAL_DIAGRAM_GROUPS.map((group) => (
                                      <div key={group.id} className="ed-rb-gallery-section">
                                        <div className="ed-rb-gallery-hd">{group.label}</div>
                                        <div className="ed-rb-preset-list">
                                          {group.items.map((preset) => (
                                            <button
                                              key={preset.id}
                                              type="button"
                                              className="ed-rb-preset-row"
                                              title={`${preset.label}：${preset.desc}`}
                                              onMouseDown={(e) => e.preventDefault()}
                                              onClick={(e) => {
                                                e.currentTarget.closest("details")?.removeAttribute("open");
                                                setVisualDiagramInitialSpec(preset.spec);
                                                setShowVisualDiagram(true);
                                              }}
                                            >
                                              <span className="ed-rb-preset-title">{preset.label}</span>
                                              <span className="ed-rb-preset-sub">{preset.desc}</span>
                                            </button>
                                          ))}
                                        </div>
                                      </div>
                                    ))}
                                    <div className="ed-rb-gallery-footer">
                                      <button
                                        type="button"
                                        className="ed-rb-gallery-action"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                          setVisualDiagramInitialSpec(null);
                                          setShowVisualDiagram(true);
                                        }}
                                      >
                                        自定义 Mermaid / SVG 编辑器…
                                      </button>
                                    </div>
                                  </div>
                                </RibbonMenu>
                                <RibbonMenu icon="symbol" label="乐谱" title="插入五线谱乐谱（支持 ABC 乐谱编辑、和弦、歌词、移调与试听）">
                                  <div className="ed-rb-gallery-panel ed-rb-preset-gallery" role="menu" aria-label="五线谱乐谱模板">
                                    <div className="ed-rb-gallery-section">
                                      <div className="ed-rb-gallery-hd">经典乐谱模板</div>
                                      <div className="ed-rb-preset-list">
                                        {ABC_SCORE_TEMPLATES.map((tpl) => (
                                          <button
                                            key={tpl.id}
                                            type="button"
                                            className="ed-rb-preset-row"
                                            title={`${tpl.label}：${tpl.desc}`}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={(e) => {
                                              e.currentTarget.closest("details")?.removeAttribute("open");
                                              setMusicScoreInitialSpec({ kind: "abc", spec: tpl.spec, alt: tpl.alt });
                                              setShowMusicScore(true);
                                            }}
                                          >
                                            <span className="ed-rb-preset-title">{tpl.label}</span>
                                            <span className="ed-rb-preset-sub">{tpl.desc}</span>
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                    <div className="ed-rb-gallery-footer">
                                      <button
                                        type="button"
                                        className="ed-rb-gallery-action"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                          setMusicScoreInitialSpec(null);
                                          setShowMusicScore(true);
                                        }}
                                      >
                                        打开五线谱编辑器…
                                      </button>
                                    </div>
                                  </div>
                                </RibbonMenu>
                            </div>
                          </>
                        )}
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="块与链接">
                      <div className="ed-rb-row">
                        {editFormat === "html" && (
                          <>
                            <RibbonMenu icon="callout" title="插入提示框（5 色预设）" label="提示框" big>
                              <div className="ed-rb-menu-list" role="menu" aria-label="提示框颜色预设">
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入边框底纹框"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertCalloutBox();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-dd-swatch" style={{ backgroundColor: "#2563EB" }} aria-hidden="true" />
                                  <span>默认提示框</span>
                                </button>
                                {CALLOUT_COLOR_PRESETS.map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    className="ed-rb-menu-item"
                                    title={`插入${preset.label}提示框`}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      insertTopLevelBlock({
                                        type: "callout",
                                        attrs: { borderColor: preset.borderColor, bgColor: preset.bgColor },
                                        content: [{ type: "paragraph", content: [{ type: "text", text: "提示框内容" }] }],
                                      });
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-dd-swatch" style={{ backgroundColor: preset.borderColor }} aria-hidden="true" />
                                    <span>{preset.label}</span>
                                  </button>
                                ))}
                              </div>
                            </RibbonMenu>
                            <RibbonMenu icon="textBox" label="文本框" title="插入文本框（横排 / 竖排）" big>
                              <div className="ed-rb-menu-list" role="menu" aria-label="文本框方向">
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入浮动文本框"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertFloatingTextBox("lrTb");
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span>横向文本框</span>
                                </button>
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入竖排文本框"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertFloatingTextBox("tbRl");
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span>竖排文本框（中文）</span>
                                </button>
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入旋转 90° 文本框"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertFloatingTextBox("tbRlV");
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span>竖排文本框（旋转 90°）</span>
                                </button>
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入旋转 270° 文本框"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    insertFloatingTextBox("btLr");
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span>竖排文本框（旋转 270°）</span>
                                </button>
                              </div>
                            </RibbonMenu>
                          </>
                        )}
                        <div className="ed-rb-stack">
                          <RibbonMedButton
                            icon="link"
                            label={localImageDropOnly ? "超链接" : "链接"}
                            title={localImageDropOnly ? "超链接" : "链接"}
                            active={editor.isActive("link") || linkDraft.open}
                            onClick={openLinkPopover}
                          />
                          {!isMarkdown && (
                            <RibbonMenu icon="date" label="日期/域" title="插入日期、时间或文件名字段">
                              <div className="ed-rb-menu-list" role="menu" aria-label="日期与字段">
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入当前日期"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    chain().insertContent(new Date().toISOString().slice(0, 10)).run();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph" aria-hidden="true">📅</span>
                                  <span>当前日期 ({new Date().toISOString().slice(0, 10)})</span>
                                </button>
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入当前时间"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    const now = new Date();
                                    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
                                    chain().insertContent(hhmm).run();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph" aria-hidden="true">🕒</span>
                                  <span>当前时间</span>
                                </button>
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title="插入当前文档文件名"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    const openPath = edStore.getSnapshot().openPath ?? "";
                                    const baseName = openPath.split(/[\\/]/).pop() || "未命名文档.docx";
                                    chain().insertContent(baseName).run();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph" aria-hidden="true">📄</span>
                                  <span>文件名</span>
                                </button>
                              </div>
                            </RibbonMenu>
                          )}
                        </div>
                        {workspaceComponents && onInsertWorkspaceComponent && (
                          <select aria-label="插入 HTML 组件" value=""
                            disabled={workspaceComponents.length === 0}
                            onChange={event => onInsertWorkspaceComponent(event.target.value)}>
                            <option value="" disabled>
                              {workspaceComponents.length ? "插入 HTML 组件" : "工作区没有 HTML 组件"}
                            </option>
                            {workspaceComponents.map(path => <option key={path} value={path}>{path}</option>)}
                          </select>
                        )}
                      </div>
                    </RibbonGroup>

                    {isDocx && (
                      <RibbonGroup label="结构与页眉">
                        <div className="ed-rb-row">
                          {isDocx && (
                            <>
                              <RibbonBigButton
                                icon="headerFooter"
                                label="页眉页脚"
                                title="进入页眉和页脚编辑模式（打开页眉和页脚动态工具栏）"
                                active={headerFooterMode}
                                onClick={enterHeaderFooterMode}
                              />
                              <RibbonMenu icon="pageNumber" label="页码" title="快速插入独立页码（插入后自动激活顶部「页码格式」动态工具栏）" big>
                                <div className="ed-rb-gallery-panel ed-rb-pagenum-gallery" role="menu" aria-label="快速插入页码">
                                  <div className="ed-rb-gallery-section">
                                    <div className="ed-rb-gallery-hd">页面底端（页脚自动分栏）</div>
                                    <div className="ed-rb-pagenum-placement-grid">
                                      {PAGE_NUMBER_PLACEMENT_OPTIONS.filter((o) => o.group === "footer").map((opt) => {
                                        const isCurrent = activePageNumberRule.enabled && activePageNumberRule.placement === opt.value;
                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            className={`ed-rb-pagenum-card${isCurrent ? " is-active" : ""}`}
                                            title={`插入${opt.label}页码（${opt.hint}）`}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={(e) => {
                                              updatePageNumberRule({ enabled: true, placement: opt.value });
                                              enterPageNumberMode();
                                              e.currentTarget.closest("details")?.removeAttribute("open");
                                            }}
                                          >
                                            <span className="ed-rb-pagenum-card-title">{opt.label}</span>
                                            <span className="ed-rb-pagenum-label">{opt.hint}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  <div className="ed-rb-gallery-section">
                                    <div className="ed-rb-gallery-hd">页面顶端（页眉）</div>
                                    <div className="ed-rb-pagenum-placement-grid">
                                      {PAGE_NUMBER_PLACEMENT_OPTIONS.filter((o) => o.group === "header").map((opt) => {
                                        const isCurrent = activePageNumberRule.enabled && activePageNumberRule.placement === opt.value;
                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            className={`ed-rb-pagenum-card${isCurrent ? " is-active" : ""}`}
                                            title={`插入${opt.label}页码（${opt.hint}）`}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={(e) => {
                                              updatePageNumberRule({ enabled: true, placement: opt.value });
                                              enterPageNumberMode();
                                              e.currentTarget.closest("details")?.removeAttribute("open");
                                            }}
                                          >
                                            <span className="ed-rb-pagenum-card-title">{opt.label}</span>
                                            <span className="ed-rb-pagenum-label">{opt.hint}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  <div className="ed-rb-gallery-footer ed-rb-gallery-footer-split">
                                    <button
                                      type="button"
                                      className="ed-rb-gallery-action"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                        enterPageNumberMode();
                                      }}
                                    >
                                      编辑页码格式…
                                    </button>
                                    <button
                                      type="button"
                                      className="ed-rb-gallery-action is-danger"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        removeAllPageNumbers();
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      移除页码
                                    </button>
                                  </div>
                                </div>
                              </RibbonMenu>
                            </>
                          )}
                          <div className="ed-rb-stack">
                            {isDocx && (
                              <>
                                <RibbonMedButton icon="toc" label="目录" title="插入目录" onClick={insertTableOfContents} />
                                <RibbonMenu icon="caption" title="插入自动编号题注" label="题注">
                                  <div className="ed-rb-menu-list ed-pgnum-dock-menu" role="menu" aria-label="题注类型">
                                    <button
                                      type="button"
                                      className="ed-rb-menu-item"
                                      title="插入图题注（自动放到选中图片/图表下方并重排编号）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        insertAutoCaption("figure");
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span><span className="ed-rb-menu-glyph">图</span> 图题注 (图 N)</span>
                                      <span className="ed-pgnum-menu-hint">对象下方</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="ed-rb-menu-item"
                                      title="插入表题注（自动放到所在表格上方并重排编号）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        insertAutoCaption("table");
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span><span className="ed-rb-menu-glyph">表</span> 表题注 (表 N)</span>
                                      <span className="ed-pgnum-menu-hint">表格上方</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="ed-rb-menu-item"
                                      title="插入公式题注（自动按文档顺序编号）"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        insertAutoCaption("equation");
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span><span className="ed-rb-menu-glyph">式</span> 公式题注 (公式 N)</span>
                                      <span className="ed-pgnum-menu-hint">公式下方</span>
                                    </button>
                                    <div className="ed-rb-menu-divider" />
                                    <button
                                      type="button"
                                      className="ed-rb-menu-item"
                                      title="插入英文图题注 (Figure N)"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        insertAutoCaption("figureEn");
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span><span className="ed-rb-menu-glyph">F</span> Figure N</span>
                                      <span className="ed-pgnum-menu-hint">英文图题注</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="ed-rb-menu-item"
                                      title="插入英文表题注 (Table N)"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        insertAutoCaption("tableEn");
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span><span className="ed-rb-menu-glyph">T</span> Table N</span>
                                      <span className="ed-pgnum-menu-hint">英文表题注</span>
                                    </button>
                                  </div>
                                </RibbonMenu>
                              </>
                            )}
                          </div>
                        </div>
                      </RibbonGroup>
                    )}

                    {isDocx && (
                      <RibbonGroup label="公式与符号">
                        <RibbonMenu icon="formula" title="插入数学公式（自定义 LaTeX 或常用公式预设）" label="公式" big>
                          <div className="ed-rb-wm-pop" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 230 }}>
                            <div className="ed-rb-row" style={{ gap: 4 }}>
                              <input
                                aria-label="LaTeX 公式输入"
                                className="ed-rb-input"
                                style={{ flex: "1 1 auto", minWidth: 140 }}
                                placeholder="E = mc^2"
                                value={formulaLatex}
                                onChange={(event) => setFormulaLatex(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    event.preventDefault();
                                    insertMathFormula();
                                    event.currentTarget.closest("details")?.removeAttribute("open");
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="ed-tb-btn"
                                title="插入数学公式"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  insertMathFormula();
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                }}
                              >
                                插入
                              </button>
                            </div>
                            <div className="ed-rb-para-divider" />
                            <div className="ed-rb-menu-list" role="menu" aria-label="常用公式预设">
                              {FORMULA_PRESETS.map((fp) => (
                                <button
                                  key={fp.latex}
                                  type="button"
                                  className="ed-rb-menu-item"
                                  title={`插入公式：${fp.label} (${fp.latex})`}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    setFormulaLatex(fp.latex);
                                    editor.chain().focus().insertContent({
                                      type: "math",
                                      attrs: { latex: fp.latex, display: formulaDisplay },
                                    }).run();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-dd-label">{fp.label}</span>
                                  <span className="ed-rb-dd-sub">{fp.latex}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </RibbonMenu>
                        <span className="ed-rb-dropdown-wrap">
                          <select
                            className="ed-rb-hidden-input"
                            aria-label="公式显示方式"
                            value={formulaDisplay}
                            tabIndex={-1}
                            onChange={(e) => setFormulaDisplay(e.target.value === "block" ? "block" : "inline")}
                          >
                            <option value="inline">行内</option>
                            <option value="block">独立块</option>
                          </select>
                          <RibbonBigButton
                            icon={formulaDisplay === "block" ? "alignCenter" : "code"}
                            label={formulaDisplay === "block" ? "独立块" : "行内"}
                            title={formulaDisplay === "block" ? "当前为独立块公式，点击切换为行内公式" : "当前为行内公式，点击切换为独立块公式"}
                            active={formulaDisplay === "block"}
                            onClick={() => setFormulaDisplay((v) => (v === "block" ? "inline" : "block"))}
                          />
                        </span>
                        <RibbonMenu icon="symbol" title="符号库（常用 / 希腊字母 / 罗马数字 / 数学箭头）" label="符号" big>
                          <div className="ed-rb-symbol-pop">
                            <div className="ed-rb-symbol-tabs" role="tablist" aria-label="符号分类">
                              {SYMBOL_CATEGORIES.map((cat) => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={symbolCategory === cat.id}
                                  className={"ed-rb-symbol-tab" + (symbolCategory === cat.id ? " active" : "")}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => setSymbolCategory(cat.id)}
                                >
                                  {cat.label}
                                </button>
                              ))}
                            </div>
                            <div className="ed-rb-symbol-grid" role="group" aria-label="符号列表">
                              {(SYMBOL_CATEGORIES.find((c) => c.id === symbolCategory) ?? SYMBOL_CATEGORIES[0]).items.map((sym) => (
                                <button
                                  key={sym}
                                  type="button"
                                  className="ed-rb-symbol"
                                  title={`插入符号 ${sym}`}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onClick={(e) => {
                                    chain().insertContent(sym).run();
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  {sym}
                                </button>
                              ))}
                            </div>
                          </div>
                        </RibbonMenu>
                      </RibbonGroup>
                    )}
                    {isDocx && onOpenCommentsPanel && (
                      <RibbonGroup label="批注">
                        <RibbonBigButton
                          icon="commentNew"
                          label="插入批注"
                          title="针对当前选区或段落插入批注 (⌥⌘M)"
                          onClick={onNewComment ?? onOpenCommentsPanel}
                        />
                      </RibbonGroup>
                    )}
                  </>
                )}

                {activeRibbon === "page" && effectivePaper !== undefined && (
                  <>
                    <RibbonGroup label="页面设置" ariaLabel="页面设置（写入文档）">
                      <span className="ed-rb-dropdown-wrap">
                        <select
                          className="ed-rb-hidden-input"
                          aria-label="纸张"
                          value={effectivePaper}
                          tabIndex={-1}
                          onChange={(e) => {
                            const kind = e.target.value as PaperKind;
                            if (onUpdatePageSetup) onUpdatePageSetup({ paperSize: kind });
                            else onPaperChange?.(kind);
                          }}
                        >
                          {PAPER_SIZE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                        <RibbonMenu icon="paper" title={`纸张大小（当前：${effectivePaper}）`} label={effectivePaper} big>
                          <div className="ed-rb-menu-list" role="menu" aria-label="纸张大小">
                            {PAPER_SIZE_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                className={"ed-rb-menu-item" + (effectivePaper === opt.value ? " active" : "")}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  const kind = opt.value as PaperKind;
                                  if (onUpdatePageSetup) onUpdatePageSetup({ paperSize: kind });
                                  else onPaperChange?.(kind);
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                }}
                              >
                                <span className="ed-rb-menu-glyph">{effectivePaper === opt.value ? "✓" : ""}</span>
                                <span>{opt.label}</span>
                              </button>
                            ))}
                          </div>
                        </RibbonMenu>
                      </span>
                      <RibbonBigButton
                        icon={effectiveOrientation === "landscape" ? "landscape" : "portrait"}
                        label={effectiveOrientation === "landscape" ? "横向" : "竖向"}
                        title={effectiveOrientation === "landscape" ? "切换为竖向视图" : "切换为横向视图"}
                        active={effectiveOrientation === "landscape"}
                        onClick={() => {
                          const next: PaperOrientation = effectiveOrientation === "landscape" ? "portrait" : "landscape";
                          if (onUpdatePageSetup) onUpdatePageSetup({ orientation: next });
                          else onOrientationChange?.(next);
                        }}
                      />
                      <span className="ed-rb-dropdown-wrap">
                        <select
                          className="ed-rb-hidden-input"
                          aria-label="页边距"
                          value={effectiveMarginPreset}
                          tabIndex={-1}
                          onChange={(e) => {
                            const preset = e.target.value as MarginPreset;
                            if (onUpdatePageSetup) {
                              const mm = marginPresetToMm(preset);
                              onUpdatePageSetup({
                                marginTopMm: mm.top,
                                marginRightMm: mm.right,
                                marginBottomMm: mm.bottom,
                                marginLeftMm: mm.left,
                              });
                            } else onUpdateViewPrefs?.({ marginPreset: preset });
                          }}
                        >
                          {(Object.keys(MARGIN_PRESETS) as MarginPreset[]).map((preset) => (
                            <option key={preset} value={preset}>{MARGIN_PRESETS[preset].label}</option>
                          ))}
                        </select>
                        <RibbonMenu icon="margins" title={`页边距（当前：${MARGIN_PRESETS[effectiveMarginPreset]?.label ?? "常规"}）`} label="页边距" big>
                          <div className="ed-rb-menu-list" role="menu" aria-label="页边距预设">
                            {(Object.keys(MARGIN_PRESETS) as MarginPreset[]).map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className={"ed-rb-menu-item" + (effectiveMarginPreset === preset ? " active" : "")}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  if (onUpdatePageSetup) {
                                    const mm = marginPresetToMm(preset);
                                    onUpdatePageSetup({
                                      marginTopMm: mm.top,
                                      marginRightMm: mm.right,
                                      marginBottomMm: mm.bottom,
                                      marginLeftMm: mm.left,
                                    });
                                  } else onUpdateViewPrefs?.({ marginPreset: preset });
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                }}
                              >
                                <span className="ed-rb-menu-glyph">{effectiveMarginPreset === preset ? "✓" : ""}</span>
                                <span>{MARGIN_PRESETS[preset].label}</span>
                              </button>
                            ))}
                          </div>
                        </RibbonMenu>
                      </span>
                      <span className="ed-rb-dropdown-wrap">
                        <select
                          className="ed-rb-hidden-input"
                          aria-label="分栏"
                          value={String(effectiveColumns)}
                          tabIndex={-1}
                          onChange={(e) => {
                            const cols = Math.max(1, Math.min(4, Number(e.target.value) || 1)) as 1 | 2 | 3 | 4;
                            if (onUpdatePageSetup) onUpdatePageSetup({ columns: cols });
                            else onUpdateViewPrefs?.({ columns: cols });
                          }}
                        >
                          <option value="1">一栏</option>
                          <option value="2">两栏</option>
                          <option value="3">三栏</option>
                          <option value="4">四栏</option>
                        </select>
                        <RibbonMenu icon="columns" title={`分栏（当前：${effectiveColumns} 栏）`} label="分栏" big>
                          <div className="ed-rb-menu-list" role="menu" aria-label="分栏数量">
                            {([
                              { value: 1, label: "一栏" },
                              { value: 2, label: "两栏" },
                              { value: 3, label: "三栏" },
                              { value: 4, label: "四栏" },
                            ] as const).map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                className={"ed-rb-menu-item" + (effectiveColumns === opt.value ? " active" : "")}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  if (onUpdatePageSetup) onUpdatePageSetup({ columns: opt.value });
                                  else onUpdateViewPrefs?.({ columns: opt.value });
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                }}
                              >
                                <span className="ed-rb-menu-glyph">{effectiveColumns === opt.value ? "✓" : ""}</span>
                                <span>{opt.label}</span>
                              </button>
                            ))}
                          </div>
                        </RibbonMenu>
                      </span>
                      <span className="ed-rb-dropdown-wrap">
                            <select
                              className="ed-rb-hidden-input"
                              aria-label="页面背景"
                              value={effectivePageColor}
                              tabIndex={-1}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (onUpdatePageSetup) onUpdatePageSetup({ pageColor: val || null });
                                else onUpdateViewPrefs?.({ pageColor: val });
                              }}
                            >
                              {PAGE_COLOR_PRESETS.map((p) => (
                                <option key={p.hex || "default"} value={p.hex}>{p.label}</option>
                              ))}
                              {effectivePageColor && !PAGE_COLOR_PRESETS.some((p) => p.hex.toLowerCase() === effectivePageColor.toLowerCase()) && (
                                <option value={effectivePageColor}>{effectivePageColor}</option>
                              )}
                            </select>
                            <RibbonMenu
                              icon="pageColor"
                              title={`页面背景颜色（当前：${PAGE_COLOR_PRESETS.find((p) => p.hex.toLowerCase() === effectivePageColor.toLowerCase())?.label ?? (effectivePageColor || "默认纸色")}）`}
                              label="页面颜色"
                              big
                            >
                              <div className="ed-rb-wm-pop" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 218 }}>
                                <div className="ed-rb-menu-list" role="menu" aria-label="页面背景预设">
                                  {PAGE_COLOR_PRESETS.map((p) => {
                                    const active = p.hex.toLowerCase() === effectivePageColor.toLowerCase();
                                    return (
                                      <button
                                        key={p.hex || "default"}
                                        type="button"
                                        className={"ed-rb-menu-item" + (active ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          if (onUpdatePageSetup) onUpdatePageSetup({ pageColor: p.hex || null });
                                          else onUpdateViewPrefs?.({ pageColor: p.hex });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span className="ed-rb-dd-swatch" style={{ backgroundColor: p.hex || "#FFFFFF" }} aria-hidden="true" />
                                        <span>{p.label}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="ed-rb-para-divider" />
                                <form
                                  className="ed-rb-wm-custom"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const hex = customPageColor.trim();
                                    if (!/^#[0-9a-fA-F]{3,8}$/.test(hex)) return;
                                    if (onUpdatePageSetup) onUpdatePageSetup({ pageColor: hex });
                                    else onUpdateViewPrefs?.({ pageColor: hex });
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <input
                                    type="color"
                                    aria-label="自定义页面颜色选择器"
                                    className="ed-rb-color-pick-mini"
                                    value={/^#[0-9a-fA-F]{6}$/.test(customPageColor) ? customPageColor : "#FFFDF7"}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setCustomPageColor(val);
                                      if (onUpdatePageSetup) onUpdatePageSetup({ pageColor: val });
                                      else onUpdateViewPrefs?.({ pageColor: val });
                                    }}
                                  />
                                  <input
                                    type="text"
                                    className="ed-rb-input"
                                    aria-label="自定义页面背景色值"
                                    placeholder="#FAF8F5"
                                    value={customPageColor}
                                    onChange={(e) => setCustomPageColor(e.target.value)}
                                  />
                                  <button type="submit" className="ed-tb-btn">
                                    应用
                                  </button>
                                </form>
                              </div>
                            </RibbonMenu>
                          </span>
                          <span className="ed-rb-dropdown-wrap">
                            <select
                              className="ed-rb-hidden-input"
                              aria-label="页面水印"
                              value={effectiveWatermark}
                              tabIndex={-1}
                              onChange={(event) => {
                                const val = event.target.value;
                                if (onUpdatePageSetup) onUpdatePageSetup({ watermark: val || null });
                                else onUpdateViewPrefs?.({ watermarkText: val });
                              }}
                            >
                              {WATERMARK_PRESETS.map((wm) => (
                                <option key={wm || "none"} value={wm}>{wm || "无水印"}</option>
                              ))}
                              {effectiveWatermark && !(WATERMARK_PRESETS as ReadonlyArray<string>).includes(effectiveWatermark) && (
                                <option value={effectiveWatermark}>{effectiveWatermark}</option>
                              )}
                            </select>
                            <RibbonMenu
                              icon="watermark"
                              title={`页面水印（当前：${effectiveWatermark || "无水印"}）`}
                              label="水印"
                              big
                            >
                              <div className="ed-rb-wm-pop" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 210 }}>
                                <div className="ed-rb-menu-list" role="menu" aria-label="页面水印预设">
                                  {WATERMARK_PRESETS.map((wm) => (
                                    <button
                                      key={wm || "none"}
                                      type="button"
                                      className={"ed-rb-menu-item" + (effectiveWatermark === wm ? " active" : "")}
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={(e) => {
                                        if (onUpdatePageSetup) onUpdatePageSetup({ watermark: wm || null });
                                        else onUpdateViewPrefs?.({ watermarkText: wm });
                                        e.currentTarget.closest("details")?.removeAttribute("open");
                                      }}
                                    >
                                      <span className="ed-rb-menu-glyph">{effectiveWatermark === wm ? "✓" : ""}</span>
                                      <span>{wm || "无水印"}</span>
                                    </button>
                                  ))}
                                </div>
                                <div className="ed-rb-para-divider" />
                                <form
                                  className="ed-rb-wm-custom"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const next = customWatermark.trim();
                                    if (!next) return;
                                    if (onUpdatePageSetup) onUpdatePageSetup({ watermark: next });
                                    else onUpdateViewPrefs?.({ watermarkText: next });
                                    setCustomWatermark("");
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <input
                                    type="text"
                                    className="ed-rb-input"
                                    aria-label="自定义水印文字"
                                    placeholder="输入自定义水印…"
                                    value={customWatermark}
                                    onChange={(e) => setCustomWatermark(e.target.value)}
                                  />
                                  <button type="submit" className="ed-tb-btn" disabled={!customWatermark.trim()}>
                                    应用
                                  </button>
                                </form>
                                {onUpdatePageSetup && (
                                  <>
                                    <div className="ed-rb-para-divider" />
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }} aria-label="水印样式设置">
                                      <div className="ed-rb-row" style={{ justifyContent: "space-between", gap: 4 }}>
                                        <span style={{ fontSize: 11, opacity: 0.75 }}>排布</span>
                                        <div className="ed-rb-row" style={{ gap: 4 }}>
                                          <TbBtn
                                            title="斜向水印 (-45°)"
                                            active={(effectiveWatermarkStyle.rotation ?? -45) !== 0}
                                            onClick={() => updateWatermarkStyle({ rotation: -45 })}
                                          >
                                            斜向
                                          </TbBtn>
                                          <TbBtn
                                            title="水平水印 (0°)"
                                            active={effectiveWatermarkStyle.rotation === 0}
                                            onClick={() => updateWatermarkStyle({ rotation: 0 })}
                                          >
                                            水平
                                          </TbBtn>
                                        </div>
                                      </div>
                                      <div className="ed-rb-row" style={{ justifyContent: "space-between", gap: 4 }}>
                                        <span style={{ fontSize: 11, opacity: 0.75 }}>大小</span>
                                        <div className="ed-rb-row" style={{ gap: 4 }}>
                                          {([
                                            { id: "sm", label: "小" },
                                            { id: "md", label: "中" },
                                            { id: "lg", label: "大" },
                                          ] as const).map((opt) => (
                                            <TbBtn
                                              key={opt.id}
                                              title={`水印字号：${opt.label}`}
                                              active={(effectiveWatermarkStyle.size ?? "md") === opt.id}
                                              onClick={() => updateWatermarkStyle({ size: opt.id })}
                                            >
                                              {opt.label}
                                            </TbBtn>
                                          ))}
                                        </div>
                                      </div>
                                      <div className="ed-rb-row" style={{ justifyContent: "space-between", gap: 4 }}>
                                        <span style={{ fontSize: 11, opacity: 0.75 }}>深浅</span>
                                        <div className="ed-rb-row" style={{ gap: 4 }}>
                                          {([
                                            { val: 0.2, label: "淡" },
                                            { val: 0.38, label: "适中" },
                                            { val: 0.55, label: "深" },
                                          ] as const).map((opt) => (
                                            <TbBtn
                                              key={opt.val}
                                              title={`水印透明度 ${Math.round(opt.val * 100)}%`}
                                              active={Math.abs((effectiveWatermarkStyle.opacity ?? 0.38) - opt.val) < 0.05}
                                              onClick={() => updateWatermarkStyle({ opacity: opt.val })}
                                            >
                                              {opt.label}
                                            </TbBtn>
                                          ))}
                                        </div>
                                      </div>
                                      <div className="ed-rb-row" style={{ justifyContent: "space-between", gap: 4 }}>
                                        <span style={{ fontSize: 11, opacity: 0.75 }}>颜色</span>
                                        <div className="ed-rb-row" style={{ gap: 4, alignItems: "center" }}>
                                          {["#CBD5E1", "#94A3B8", "#FCA5A5", "#93C5FD", "#FCD34D"].map((hex) => (
                                            <button
                                              key={hex}
                                              type="button"
                                              title={`水印颜色 ${hex}`}
                                              aria-label={`水印颜色 ${hex}`}
                                              onMouseDown={(e) => e.preventDefault()}
                                              onClick={() => updateWatermarkStyle({ color: hex })}
                                              style={{
                                                width: 16,
                                                height: 16,
                                                borderRadius: "50%",
                                                background: hex,
                                                border: (effectiveWatermarkStyle.color ?? "#CBD5E1").toUpperCase() === hex
                                                  ? "2px solid var(--blue, #2563eb)"
                                                  : "1px solid rgba(0,0,0,0.2)",
                                                cursor: "pointer",
                                                padding: 0,
                                              }}
                                            />
                                          ))}
                                          <input
                                            type="color"
                                            aria-label="自定义水印颜色"
                                            value={effectiveWatermarkStyle.color || "#CBD5E1"}
                                            onChange={(e) => updateWatermarkStyle({ color: e.target.value.toUpperCase() })}
                                            style={{ width: 20, height: 18, padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  </>
                                )}
                              </div>
                            </RibbonMenu>
                          </span>
                          <span className="ed-rb-dropdown-wrap">
                            <select
                              className="ed-rb-hidden-input"
                              aria-label="页面文档主题"
                              value={activeThemeId}
                              tabIndex={-1}
                              onChange={(e) => applyThemePreset(e.target.value)}
                            >
                              <option value="">默认主题</option>
                              {Object.values(DOCUMENT_THEMES).map((theme) => (
                                <option key={theme.id} value={theme.id}>{theme.label}</option>
                              ))}
                            </select>
                            <RibbonMenu icon="theme" title="页面文档主题" label="主题" big>
                              <div className="ed-rb-menu-list" role="menu" aria-label="页面文档主题">
                                {[
                                  { value: "", label: "默认主题" },
                                  ...Object.values(DOCUMENT_THEMES).map((theme) => ({
                                    value: theme.id,
                                    label: theme.label,
                                  })),
                                ].map((opt) => (
                                  <button
                                    key={opt.value || "default"}
                                    type="button"
                                    className={"ed-rb-menu-item" + (activeThemeId === opt.value ? " active" : "")}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      applyThemePreset(opt.value);
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph">{activeThemeId === opt.value ? "✓" : ""}</span>
                                    <span>{opt.label}</span>
                                  </button>
                                ))}
                              </div>
                            </RibbonMenu>
                          </span>
                          {onUpdateViewPrefs && (
                            <>
                              <RibbonMenu
                                icon="alignLeft"
                                label="文字方向"
                                title="设置页面文字排布方向（水平 / 垂直竖排）"
                                big
                              >
                                <div className="ed-rb-menu-list ed-pgnum-dock-menu" role="menu" aria-label="文字方向">
                                  {(
                                    [
                                      { value: "lrTb", label: "水平", hint: "常规横排" },
                                      { value: "tbRl", label: "垂直", hint: "中文直立 · 右→左" },
                                      { value: "tbRlV", label: "旋转 90°", hint: "全部顺时针旋转" },
                                      { value: "btLr", label: "旋转 270°", hint: "全部逆时针旋转" },
                                    ] as const
                                  ).map((opt) => {
                                    const rawDir = viewPrefs?.textDirection;
                                    const curDir =
                                      rawDir === "tbRl" || rawDir === "vertical-rl"
                                        ? "tbRl"
                                        : rawDir === "tbRlV"
                                          ? "tbRlV"
                                          : rawDir === "btLr" || rawDir === "vertical-lr"
                                            ? "btLr"
                                            : "lrTb";
                                    const active = curDir === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        className={"ed-rb-menu-item" + (active ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          onUpdateViewPrefs({ textDirection: opt.value });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span>{active ? "✓ " : ""}{opt.label}</span>
                                        <span className="ed-pgnum-menu-hint">{opt.hint}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </RibbonMenu>
                              <RibbonMenu
                                icon="border"
                                label="页面边框"
                                title="设置页面边框预设、四边独立开关、线型、线宽与颜色"
                                big
                              >
                                {(() => {
                                  const cur = viewPrefs?.pageBorder ?? {
                                    style: "none" as const,
                                    color: "#334155",
                                    widthPx: 1,
                                    sides: { top: true, bottom: true, left: true, right: true },
                                  };
                                  const curSides = cur.sides ?? { top: true, bottom: true, left: true, right: true };
                                  const setBorder = (patch: Partial<typeof cur>) => {
                                    onUpdateViewPrefs({
                                      pageBorder: {
                                        ...cur,
                                        sides: curSides,
                                        ...patch,
                                      },
                                    });
                                  };
                                  const toggleSide = (side: "top" | "bottom" | "left" | "right") => {
                                    const nextSides = { ...curSides, [side]: !curSides[side] };
                                    const anyOn = nextSides.top || nextSides.bottom || nextSides.left || nextSides.right;
                                    setBorder({
                                      style: anyOn ? (cur.style === "none" ? "solid" : cur.style) : "none",
                                      sides: nextSides,
                                    });
                                  };
                                  return (
                                    <div className="ed-note-dock-menu ed-note-settings-menu" onClick={(e) => e.stopPropagation()}>
                                      <div className="ed-note-dock-sec-title">快捷边框预设</div>
                                      <div className="ed-border-preset-grid">
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style === "none" ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "none" })}
                                        >
                                          无边框
                                        </button>
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style === "solid" && curSides.top && curSides.bottom && curSides.left && curSides.right ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "solid", widthPx: 1, sides: { top: true, bottom: true, left: true, right: true } })}
                                        >
                                          四周边框
                                        </button>
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style !== "none" && curSides.top && curSides.bottom && !curSides.left && !curSides.right && cur.style !== "double" ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "solid", widthPx: 2, sides: { top: true, bottom: true, left: false, right: false } })}
                                        >
                                          仅上下
                                        </button>
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style !== "none" && !curSides.top && !curSides.bottom && curSides.left && curSides.right ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "solid", widthPx: 2, sides: { top: false, bottom: false, left: true, right: true } })}
                                        >
                                          仅左右
                                        </button>
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style === "double" && curSides.top && curSides.bottom && !curSides.left && !curSides.right ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "double", widthPx: 3, color: "#B91C1C", sides: { top: true, bottom: true, left: false, right: false } })}
                                        >
                                          上下双红线
                                        </button>
                                        <button
                                          type="button"
                                          className={"ed-note-filter-tab" + (cur.style === "shadow" ? " is-active" : "")}
                                          onClick={() => setBorder({ style: "shadow", widthPx: 1, sides: { top: true, bottom: true, left: true, right: true } })}
                                        >
                                          阴影方框
                                        </button>
                                      </div>

                                      <div className="ed-note-dock-row">
                                        <span>独立边</span>
                                        <div className="ed-note-filter-tabs" style={{ flex: 1 }}>
                                          {(
                                            [
                                              ["top", "上"],
                                              ["bottom", "下"],
                                              ["left", "左"],
                                              ["right", "右"],
                                            ] as const
                                          ).map(([side, label]) => (
                                            <button
                                              key={side}
                                              type="button"
                                              className={"ed-note-filter-tab" + (cur.style !== "none" && curSides[side] ? " is-active" : "")}
                                              onClick={() => toggleSide(side)}
                                            >
                                              {label}
                                            </button>
                                          ))}
                                        </div>
                                      </div>

                                      <div className="ed-note-dock-row">
                                        <span>线型与色</span>
                                        <div className="ed-note-dock-inline">
                                          <select
                                            aria-label="页面边框线型"
                                            value={cur.style === "none" ? "solid" : cur.style}
                                            onChange={(e) => setBorder({ style: e.target.value as typeof cur.style })}
                                          >
                                            <option value="solid">实线</option>
                                            <option value="double">双线</option>
                                            <option value="dashed">虚线</option>
                                            <option value="dotted">点线</option>
                                            <option value="shadow">阴影</option>
                                          </select>
                                          <select
                                            aria-label="页面边框线宽"
                                            value={cur.widthPx}
                                            onChange={(e) => setBorder({ style: cur.style === "none" ? "solid" : cur.style, widthPx: Number(e.target.value) || 1 })}
                                          >
                                            <option value={1}>1px</option>
                                            <option value={2}>2px</option>
                                            <option value={3}>3px</option>
                                            <option value={4}>4px</option>
                                          </select>
                                          <input
                                            type="color"
                                            aria-label="页面边框颜色"
                                            className="ed-rb-color-pick-mini"
                                            value={cur.color}
                                            onChange={(e) => setBorder({ style: cur.style === "none" ? "solid" : cur.style, color: e.target.value.toUpperCase() })}
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </RibbonMenu>
                              <RibbonMenu
                                icon="numbering"
                                label="行号"
                                title="在页面左侧显示或隐藏行号"
                                big
                              >
                                <div className="ed-rb-menu-list ed-pgnum-dock-menu" role="menu" aria-label="行号模式">
                                  {(
                                    [
                                      { value: "none", label: "无", hint: "隐藏行号" },
                                      { value: "continuous", label: "连续", hint: "全文顺序编号" },
                                      { value: "perPage", label: "每页重编", hint: "按页重新起算" },
                                    ] as const
                                  ).map((opt) => {
                                    const active = (viewPrefs?.lineNumbers ?? "none") === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        className={"ed-rb-menu-item" + (active ? " active" : "")}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                          onUpdateViewPrefs({ lineNumbers: opt.value });
                                          e.currentTarget.closest("details")?.removeAttribute("open");
                                        }}
                                      >
                                        <span>{active ? "✓ " : ""}{opt.label}</span>
                                        <span className="ed-pgnum-menu-hint">{opt.hint}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </RibbonMenu>
                            </>
                          )}
                    </RibbonGroup>

                    <RibbonGroup label="分页与章节">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="blankPage"
                          label="空白页"
                          title="在当前位置插入空白页"
                          onClick={insertBlankPage}
                        />
                        <RibbonBigButton
                          icon="toc"
                          label="目录"
                          title="插入或更新文档目录"
                          onClick={insertTableOfContents}
                        />
                        <RibbonMenu icon="pageBreak" label="分页" title="插入分页符、分栏符或分节符" big>
                          <div className="ed-rb-menu-list ed-pgnum-dock-menu" role="menu" aria-label="分隔符类型">
                            <button
                              type="button"
                              className="ed-rb-menu-item"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                insertPageBreak();
                                e.currentTarget.closest("details")?.removeAttribute("open");
                              }}
                            >
                              <span>分页符</span>
                              <span className="ed-pgnum-menu-hint">强制换页</span>
                            </button>
                            <button
                              type="button"
                              className="ed-rb-menu-item"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                chain().insertContent({ type: "horizontalRule", attrs: { "data-column-break": "true" } }).run();
                                e.currentTarget.closest("details")?.removeAttribute("open");
                              }}
                            >
                              <span>分栏符</span>
                              <span className="ed-pgnum-menu-hint">跳至下一栏</span>
                            </button>
                            <div className="ed-rb-menu-divider" />
                            <button
                              type="button"
                              className="ed-rb-menu-item"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                insertPageBreak();
                                e.currentTarget.closest("details")?.removeAttribute("open");
                              }}
                            >
                              <span>下一页分节符</span>
                              <span className="ed-pgnum-menu-hint">新节并换页</span>
                            </button>
                            <button
                              type="button"
                              className="ed-rb-menu-item"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                chain().insertContent({ type: "paragraph" }).run();
                                e.currentTarget.closest("details")?.removeAttribute("open");
                              }}
                            >
                              <span>连续分节符</span>
                              <span className="ed-pgnum-menu-hint">同页起新节</span>
                            </button>
                          </div>
                        </RibbonMenu>
                        <RibbonBigButton
                          icon="jump"
                          label="章节导航"
                          title="打开左侧章节大纲导航面板"
                          onClick={() => {
                            window.dispatchEvent(new CustomEvent("binder:side-panel-tab", { detail: { tab: "outline" } }));
                          }}
                        />
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="页眉与页码">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="headerFooter"
                          label="页眉页脚"
                          title="进入页眉页脚富文本编辑模式"
                          active={headerFooterMode}
                          onClick={enterHeaderFooterMode}
                        />
                        <RibbonBigButton
                          icon="pageNumber"
                          label="页码"
                          title="打开独立「页码格式」动态工具栏（位置、奇偶镜像、样式、编号与独立字体）"
                          active={pageNumberMode || activePageNumberRule.enabled}
                          onClick={() => {
                            if (!activePageNumberRule.enabled) {
                              updatePageNumberRule({ enabled: true, placement: "footer-center" });
                            }
                            enterPageNumberMode();
                          }}
                        />
                      </div>
                    </RibbonGroup>
                  </>
                )}

                {activeRibbon === "review" && (
                  <>
                    <RibbonGroup label="统计">
                      <div className="ed-rb-row">
                        {statsMenu}
                      </div>
                    </RibbonGroup>
                    {onOpenCommentsPanel && (
                      <ReviewCommentsDock
                        editor={editor}
                        onOpenCommentsPanel={onOpenCommentsPanel}
                        onNewComment={onNewComment}
                        commentsPanelOpen={commentsPanelOpen}
                        onNavigateComment={onNavigateComment}
                        onDeleteCurrentComment={onDeleteCurrentComment}
                      />
                    )}
                    <RibbonGroup label="查找与导航">
                      <div className="ed-rb-row">
                        {findMenu}
                        {jumpMenu}
                        {pageNavMenu}
                      </div>
                    </RibbonGroup>
                    <ReviewDiffDock />
                    {unsavedChanges && <UnsavedChangesDock controller={unsavedChanges} />}
                    <RibbonGroup label="保护">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon={readOnlyLocked ? "lock" : "unlock"}
                          label={readOnlyLocked ? "已锁只读" : "保护文档"}
                          title={readOnlyLocked ? "点击解除只读锁定，恢复编辑" : "锁定文档为只读，防止误修改"}
                          active={readOnlyLocked}
                          onClick={toggleReadOnlyProtection}
                        />
                        {onUpdateViewPrefs && (
                          <ReviewEncryptMenu
                            passwordHash={viewPrefs?.docPasswordHash}
                            onSetPasswordHash={(hash) => onUpdateViewPrefs({ docPasswordHash: hash })}
                            onLockNow={onLockEncryptedDoc}
                          />
                        )}
                      </div>
                    </RibbonGroup>
                    {onOpenExternal && (
                      <RibbonGroup label="外部打开">
                        <div className="ed-rb-row">
                          <RibbonBigButton
                            icon="openExternal"
                            label="本地打开"
                            title="使用本机推荐应用打开当前文档"
                            disabled={localOpenState === "opening"}
                            onClick={() => { void openExternalCurrent({ target: "auto" }); }}
                          />
                          <RibbonMenu
                            icon="layers"
                            label="打开方式"
                            title="选择外部打开方式（默认应用 / 浏览器 / 其他本机工具 / 访达定位）"
                            big
                            onOpenChange={(open) => { if (open) void loadOpenApps(); }}
                          >
                            <div className="ed-rb-menu-list" role="menu" aria-label="外部打开方式">
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                disabled={localOpenState === "opening"}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                  void openExternalCurrent({ target: "default" });
                                }}
                              >
                                <span className="ed-rb-menu-glyph"><ToolIcon name="openExternal" size={14} /></span>
                                <span>默认应用打开</span>
                              </button>
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                disabled={!browserOpenSupported || localOpenState === "opening"}
                                title={browserOpenSupported ? "使用系统默认浏览器打开" : "仅支持 HTML / PDF / 图片等浏览器可渲染格式"}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                  void openExternalCurrent({ target: "browser" });
                                }}
                              >
                                <span className="ed-rb-menu-glyph"><ToolIcon name="link" size={14} /></span>
                                <span>在浏览器中打开{!browserOpenSupported ? "（不支持）" : ""}</span>
                              </button>
                              <div className="ed-rb-menu-sep" role="separator" />
                              <div className="ed-rb-menu-section-label">本机已安装应用</div>
                              {openApps.length > 0 ? (
                                openApps.map((app) => (
                                  <button
                                    key={app.id}
                                    type="button"
                                    className="ed-rb-menu-item"
                                    disabled={localOpenState === "opening"}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      e.currentTarget.closest("details")?.removeAttribute("open");
                                      void openExternalCurrent({ target: "app", appName: app.id });
                                    }}
                                  >
                                    <span className="ed-rb-menu-glyph"><ToolIcon name="layers" size={14} /></span>
                                    <span>用 {app.label} 打开</span>
                                  </button>
                                ))
                              ) : (
                                <span className="ed-rb-menu-state">
                                  {openAppsLoaded ? "未检测到其他匹配应用" : "正在探测本机应用…"}
                                </span>
                              )}
                              <div className="ed-rb-menu-sep" role="separator" />
                              <button
                                type="button"
                                className="ed-rb-menu-item"
                                disabled={localOpenState === "opening"}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.currentTarget.closest("details")?.removeAttribute("open");
                                  void openExternalCurrent({ target: "reveal" });
                                }}
                              >
                                <span className="ed-rb-menu-glyph"><ToolIcon name="folder" size={14} /></span>
                                <span>在访达中显示</span>
                              </button>
                              {docPath && (
                                <button
                                  type="button"
                                  className="ed-rb-menu-item"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                    void copyDocPath();
                                  }}
                                >
                                  <span className="ed-rb-menu-glyph"><ToolIcon name="copy" size={14} /></span>
                                  <span>复制文件路径</span>
                                </button>
                              )}
                              {localOpenMessage && (
                                <span
                                  className={`ed-rb-menu-state${localOpenState === "error" ? " error" : localOpenState === "done" ? " success" : ""}`}
                                  role="status"
                                >
                                  {localOpenMessage}
                                </span>
                              )}
                            </div>
                          </RibbonMenu>
                        </div>
                      </RibbonGroup>
                    )}
                  </>
                )}

                {activeRibbon === "view" && (
                  <>
                    <RibbonGroup label="视图模式">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="pageView"
                          label="页面视图"
                          title="标准页面排版视图"
                          active={!focusMode && !readOnlyLocked && !sourceView}
                          onClick={() => {
                            if (readOnlyLocked) toggleReadOnlyProtection();
                            if (focusMode && onToggleFocusMode) onToggleFocusMode();
                            if (sourceView && onToggleSourceView) onToggleSourceView();
                          }}
                        />
                        {onToggleFocusMode && (
                          <RibbonBigButton
                            icon="focus"
                            label={focusMode ? "退出专注" : "专注模式"}
                            title={focusMode ? "退出专注模式 (Esc)" : "进入专注写作模式（隐藏干扰面板）"}
                            active={focusMode}
                            onClick={onToggleFocusMode}
                          />
                        )}
                        <RibbonBigButton
                          icon="read"
                          label={readOnlyLocked ? "退出阅读" : "阅读视图"}
                          title={readOnlyLocked ? "退出阅读模式并恢复编辑" : "进入只读阅读模式"}
                          active={readOnlyLocked}
                          onClick={toggleReadOnlyProtection}
                        />
                        {sourceFormat && onToggleSourceView && (
                          <RibbonBigButton
                            icon="source"
                            label={sourceView ? "富文本" : "源码"}
                            title={`切换到 ${sourceFormat} 源码视图`}
                            active={sourceView}
                            onClick={onToggleSourceView}
                          />
                        )}
                      </div>
                    </RibbonGroup>
                    <RibbonGroup label="导航窗格">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="evenPages"
                          label="缩览"
                          title="切换到左侧页面缩略图面板"
                          onClick={() => {
                            window.dispatchEvent(new CustomEvent("binder:side-panel-tab", { detail: { tab: "pages" } }));
                          }}
                        />
                        <RibbonBigButton
                          icon="toc"
                          label="大纲"
                          title="切换到左侧文档大纲面板"
                          onClick={() => {
                            window.dispatchEvent(new CustomEvent("binder:side-panel-tab", { detail: { tab: "outline" } }));
                          }}
                        />
                      </div>
                    </RibbonGroup>
                    {onUpdateViewPrefs && (
                      <RibbonGroup label="显示辅助" ariaLabel="视图辅助（仅本地）">
                        <div className="ed-rb-stack">
                          <div className="ed-rb-row">
                            <RibbonMedButton icon="ruler" label="标尺" title="显示水平标尺" active={Boolean(viewPrefs?.showRuler)} onClick={() => onUpdateViewPrefs({ showRuler: !viewPrefs?.showRuler })} />
                            <RibbonMedButton icon="grid" label="网格线" title="显示文档网格线" active={Boolean(viewPrefs?.showGridlines)} onClick={() => onUpdateViewPrefs({ showGridlines: !viewPrefs?.showGridlines })} />
                          </div>
                          <div className="ed-rb-row">
                            <RibbonMedButton icon="marks" label="标记" title="显示段落标记 ¶" active={Boolean(viewPrefs?.showFormattingMarks)} onClick={() => onUpdateViewPrefs({ showFormattingMarks: !viewPrefs?.showFormattingMarks })} />
                          </div>
                        </div>
                      </RibbonGroup>
                    )}
                    <RibbonGroup label="画布背景" ariaLabel="画布背景色（全局视图偏好）">
                      <RibbonMenu
                        icon="fillColor"
                        label="画布背景"
                        title={`修改编辑器与预览画布背景色（当前：${canvasBgLabel}，全局共享）`}
                        big
                      >
                        <div className="ed-rb-wm-pop" style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 196 }}>
                          <div className="ed-rb-menu-list" role="menu" aria-label="画布背景预设">
                            {CANVAS_BG_PRESETS.map((p) => {
                              const active = p.hex.toUpperCase() === canvasBg.toUpperCase();
                              return (
                                <button
                                  key={p.hex}
                                  type="button"
                                  className={"ed-rb-menu-item" + (active ? " active" : "")}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={(e) => {
                                    setCanvasBg(p.hex);
                                    e.currentTarget.closest("details")?.removeAttribute("open");
                                  }}
                                >
                                  <span className="ed-rb-dd-swatch" style={{ background: p.hex || "linear-gradient(135deg,#EDEEE7 0 50%,#141614 50% 100%)" }} />
                                  <span className="ed-rb-dd-label">{p.label}</span>
                                  <span className="ed-rb-dd-sub">{p.hex || "浅/深自动"}</span>
                                </button>
                              );
                            })}
                          </div>
                          <label className="ed-rb-row" style={{ gap: 6, padding: "2px 4px", fontSize: 11, color: "var(--ink-3)" }}>
                            <span>自定义</span>
                            <input
                              type="color"
                              className="ed-rb-color-input"
                              aria-label="自定义画布背景色"
                              value={canvasBg || canvasFallback}
                              onChange={(e) => setCanvasBg(e.target.value)}
                            />
                            <span style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>{canvasBg || "跟随主题"}</span>
                          </label>
                        </div>
                      </RibbonMenu>
                    </RibbonGroup>
                    <RibbonGroup label="工具栏">
                      <RibbonBigButton
                        icon="pin"
                        label={ribbonPinned ? "取消固定" : "固定工具栏"}
                        title={ribbonPinned ? "取消固定并收起工具栏" : "固定展开工具栏"}
                        active={ribbonPinned}
                        onClick={toggleRibbonPin}
                      />
                      <RibbonMenu icon="layers" label="动态工具栏" title="调出对象与上下文动态工具栏" big>
                        <div className="ed-rb-menu-list ed-rb-menu-scroll" role="menu" aria-label="动态工具栏列表">
                          {dynamicRibbonItems.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className={"ed-rb-menu-item" + (activeRibbon === item.id ? " active" : "")}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                openDynamicRibbon(item.id);
                                e.currentTarget.closest("details")?.removeAttribute("open");
                              }}
                            >
                              <span className="ed-rb-menu-glyph">{activeRibbon === item.id ? "✓" : ""}</span>
                              <span>{item.label}</span>
                            </button>
                          ))}
                        </div>
                      </RibbonMenu>
                    </RibbonGroup>
                    <RibbonGroup label="缩放">
                      <div className="ed-rb-stack">
                        <div className="ed-rb-row">
                          <div className="ed-rb-seg" role="group" aria-label="缩放控制">
                            <RibbonIconButton icon="zoomOut" title="缩小视图" onClick={onZoomOut} />
                            <button
                              type="button"
                              className="ed-rb-zoom-readout"
                              title="重置缩放为 100%"
                              aria-label="重置缩放为 100%"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={onZoomReset}
                            >
                              {Math.round(zoom * 100)}%
                            </button>
                            <RibbonIconButton icon="zoomIn" title="放大视图" onClick={onZoomIn} />
                          </div>
                          {pageNavControls}
                        </div>
                        <div className="ed-rb-row">
                          <RibbonIconButton
                            icon="zoomActual"
                            title="一键调整页面比例至 100%"
                            active={Math.round(zoom * 100) === 100}
                            onClick={onZoomReset}
                          />
                          {onFitWidth && <RibbonIconButton icon="fit" title="适应页面宽度" onClick={onFitWidth} />}
                          {isDocx && (onSetPageLayoutMode || onUpdateViewPrefs) && (
                            <>
                              <RibbonMedButton
                                icon="pageView"
                                label="单页"
                                title="单页居中显示并适配比例"
                                active={(viewPrefs?.pageLayoutMode ?? "single") === "single"}
                                onClick={() => {
                                  if (onSetPageLayoutMode) onSetPageLayoutMode("single");
                                  else onUpdateViewPrefs?.({ pageLayoutMode: "single" });
                                }}
                              />
                              <RibbonMedButton
                                icon="evenPages"
                                label="多页"
                                title={viewPrefs?.pageLayoutMode === "multi" ? "再次点击退出多页视图，返回单页" : "双页并排显示并自动适配缩放比例"}
                                active={viewPrefs?.pageLayoutMode === "multi"}
                                onClick={() => {
                                  const next = viewPrefs?.pageLayoutMode === "multi" ? "single" : "multi";
                                  if (onSetPageLayoutMode) onSetPageLayoutMode(next);
                                  else onUpdateViewPrefs?.({ pageLayoutMode: next });
                                }}
                              />
                            </>
                          )}
                        </div>
                      </div>
                    </RibbonGroup>
                    {contentWidthControls}
                    {onUpdateViewPrefs && (
                      <RibbonGroup label="外观">
                        <RibbonBigButton
                          icon="moon"
                          label="深色模式"
                          title="切换深色纸张护眼模式"
                          active={Boolean(viewPrefs?.darkPage)}
                          onClick={() => onUpdateViewPrefs({ darkPage: !viewPrefs?.darkPage })}
                        />
                      </RibbonGroup>
                    )}
                  </>
                )}
                {(activeRibbon === "references" ||
                  activeRibbon === "table" ||
                  activeRibbon === "pictureFormat" ||
                  activeRibbon === "functionPlot" ||
                  activeRibbon === "visualDiagram" ||
                  activeRibbon === "mathFormat" ||
                  activeRibbon === "calloutFormat" ||
                  activeRibbon === "tocFormat" ||
                  activeRibbon === "coverFormat" ||
                  activeRibbon === "codeBlockFormat" ||
                  activeRibbon === "shapeFormat" ||
                  activeRibbon === "chartFormat" ||
                  activeRibbon === "headerFooter" ||
                  activeRibbon === "pageNumberFormat") && (
                  <RibbonContextualPanels
                    activeRibbon={activeRibbon}
                    editor={editor}
                    context={ribbonContext}
                    onEditChartData={(pos) => {
                      window.dispatchEvent(
                        new CustomEvent("binder:chart-quick-action", {
                          detail: {
                            pos,
                            action: "data",
                            rect: { left: 200, top: 140, right: 200, bottom: 140, width: 0, height: 0 },
                          },
                        }),
                      );
                    }}
                    onInsertToc={insertTableOfContents}
                    onInsertCaption={insertAutoCaption}
                    onInsertNote={(kind) => {
                      if (onInsertNote) {
                        onInsertNote(kind);
                        return;
                      }
                      const activePath = edStore.getSnapshot().openPath;
                      let maxId = 0;
                      editor.state.doc.descendants((node) => {
                        if (node.type.name === "noteRef" && node.attrs?.kind === kind) {
                          const n = Number.parseInt(String(node.attrs.id ?? ""), 10);
                          if (Number.isFinite(n)) maxId = Math.max(maxId, n);
                        }
                        return true;
                      });
                      const nextId = String(maxId + 1);
                      if (editor.schema.nodes.noteRef) {
                        const romanList = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
                        const displayLabel = kind === "endnote" ? (romanList[maxId] ?? nextId) : nextId;
                        editor.chain().focus().insertContent({
                          type: "noteRef",
                          attrs: { kind, id: nextId, label: displayLabel },
                        }).run();
                        if (activePath) {
                          recordDocxV2NoteOverride(activePath, kind, {
                            upsert: [{ id: nextId, text: kind === "footnote" ? `脚注 ${nextId}` : `尾注 ${displayLabel}` }],
                          });
                        }
                        window.dispatchEvent(new CustomEvent("binder:notes-updated"));
                      } else {
                        const romanList = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
                        const marker = kind === "footnote" ? `[${nextId}]` : `[${romanList[maxId] ?? nextId}]`;
                        editor.chain().focus().insertContent({
                          type: "text",
                          text: marker,
                          marks: [{ type: "superscript" }],
                        }).run();
                      }
                    }}
                    onNavigateNote={onNavigateNote}
                    onShowNotesArea={onShowNotesArea}
                    noteSettings={noteSettings}
                    onUpdateNoteSettings={onUpdateNoteSettings}
                    onConvertNotes={onConvertNotes}
                    noteItems={noteItems}
                    onJumpToNoteAnchor={onJumpToNoteAnchor}
                    onInsertLink={openLinkPopover}
                    onReplaceImage={() => {
                      localImageInputRef.current?.click();
                    }}
                    onEditFnPlot={(pos, spec) => {
                      if (onEditFnPlot) {
                        onEditFnPlot(pos, spec);
                      } else {
                        setShowFunctionPlot(true);
                      }
                    }}
                    onUpdateFnPlot={onUpdateFnPlot}
                    onEditVisualDiagram={(pos, spec) => {
                      if (onEditVisualDiagram) {
                        onEditVisualDiagram(pos, spec);
                      } else {
                        setShowVisualDiagram(true);
                      }
                    }}
                    onUpdateVisualDiagram={onUpdateVisualDiagram}
                    onApplyTablePreset={(preset) => {
                      const sel = editor.state.selection;
                      const $from = sel.$from;
                      for (let d = $from.depth; d > 0; d -= 1) {
                        if ($from.node(d).type.name === "table") {
                          const tablePos = $from.before(d);
                          const tableNode = editor.state.doc.nodeAt(tablePos);
                          if (tableNode) {
                            editor.view.dispatch(
                              editor.state.tr.setNodeMarkup(tablePos, undefined, {
                                ...tableNode.attrs,
                                borderStyle: preset === "three-line" ? "horizontal" : preset,
                                ooxmlBorders: null,
                              }),
                            );
                          }
                          break;
                        }
                      }
                    }}
                    activeHfTarget={headerFooterTarget}
                    onChangeHfTarget={onChangeHeaderFooterTarget}
                    headerText={effectiveHeaderText}
                    footerText={effectiveFooterText}
                    onChangeHeaderText={(val) => {
                      if (onUpdatePageSetup) onUpdatePageSetup({ headerText: val || null });
                      else onUpdateViewPrefs?.({ headerText: val });
                      syncHeaderFooterOoxmlOverride("header", val);
                    }}
                    onChangeFooterText={(val) => {
                      if (onUpdatePageSetup) onUpdatePageSetup({ footerText: val || null });
                      else onUpdateViewPrefs?.({ footerText: val });
                      syncHeaderFooterOoxmlOverride("footer", val);
                    }}
                    headerFooterTemplates={HEADER_FOOTER_TEMPLATES}
                    onApplyHeaderFooterTemplate={applyHeaderFooterTemplate}
                    headerAlign={pageSetup?.headerAlign ?? "left"}
                    footerAlign={pageSetup?.footerAlign ?? "center"}
                    onChangeHeaderAlign={onUpdatePageSetup ? (align) => {
                      onUpdatePageSetup({ headerAlign: align });
                      syncHeaderFooterOoxmlOverride("header", effectiveHeaderText, { align });
                    } : undefined}
                    onChangeFooterAlign={onUpdatePageSetup ? (align) => {
                      onUpdatePageSetup({ footerAlign: align });
                      syncHeaderFooterOoxmlOverride("footer", effectiveFooterText, { align });
                    } : undefined}
                    headerBold={Boolean(pageSetup?.headerBold)}
                    footerBold={Boolean(pageSetup?.footerBold)}
                    onToggleHeaderBold={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.headerBold;
                      onUpdatePageSetup({ headerBold: next });
                      syncHeaderFooterOoxmlOverride("header", effectiveHeaderText, { bold: next });
                    } : undefined}
                    onToggleFooterBold={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.footerBold;
                      onUpdatePageSetup({ footerBold: next });
                      syncHeaderFooterOoxmlOverride("footer", effectiveFooterText, { bold: next });
                    } : undefined}
                    headerItalic={Boolean(pageSetup?.headerItalic)}
                    footerItalic={Boolean(pageSetup?.footerItalic)}
                    onToggleHeaderItalic={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.headerItalic;
                      onUpdatePageSetup({ headerItalic: next });
                      syncHeaderFooterOoxmlOverride("header", effectiveHeaderText, { italic: next });
                    } : undefined}
                    onToggleFooterItalic={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.footerItalic;
                      onUpdatePageSetup({ footerItalic: next });
                      syncHeaderFooterOoxmlOverride("footer", effectiveFooterText, { italic: next });
                    } : undefined}
                    headerColorHex={pageSetup?.headerColorHex ?? null}
                    footerColorHex={pageSetup?.footerColorHex ?? null}
                    onChangeHeaderColorHex={onUpdatePageSetup ? (colorHex) => {
                      onUpdatePageSetup({ headerColorHex: colorHex });
                      syncHeaderFooterOoxmlOverride("header", effectiveHeaderText, { colorHex });
                    } : undefined}
                    onChangeFooterColorHex={onUpdatePageSetup ? (colorHex) => {
                      onUpdatePageSetup({ footerColorHex: colorHex });
                      syncHeaderFooterOoxmlOverride("footer", effectiveFooterText, { colorHex });
                    } : undefined}
                    headerBorderRule={Boolean(pageSetup?.headerBorderRule)}
                    footerBorderRule={Boolean(pageSetup?.footerBorderRule)}
                    onToggleHeaderBorderRule={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.headerBorderRule;
                      onUpdatePageSetup({ headerBorderRule: next });
                      syncHeaderFooterOoxmlOverride("header", effectiveHeaderText, { borderRule: next });
                    } : undefined}
                    onToggleFooterBorderRule={onUpdatePageSetup ? () => {
                      const next = !pageSetup?.footerBorderRule;
                      onUpdatePageSetup({ footerBorderRule: next });
                      syncHeaderFooterOoxmlOverride("footer", effectiveFooterText, { borderRule: next });
                    } : undefined}
                    headerDistanceMm={pageSetup?.headerDistanceMm ?? 12.7}
                    footerDistanceMm={pageSetup?.footerDistanceMm ?? 12.7}
                    onChangeHeaderDistanceMm={onUpdatePageSetup ? (mm) => onUpdatePageSetup({ headerDistanceMm: mm }) : undefined}
                    onChangeFooterDistanceMm={onUpdatePageSetup ? (mm) => onUpdatePageSetup({ footerDistanceMm: mm }) : undefined}
                    pageObjectVariant={pageObjectTarget?.variant ?? "default"}
                    onChangePageObjectVariant={onPageObjectVariantChange}
                    pageObjectScope={pageObjectTarget?.scope ?? "shared"}
                    onChangePageObjectScope={onPageObjectScopeChange}
                    titlePage={Boolean(pageSetup?.titlePage)}
                    evenAndOddHeaders={Boolean(pageSetup?.evenAndOddHeaders)}
                    onToggleTitlePage={onUpdatePageSetup ? () => onUpdatePageSetup({ titlePage: !pageSetup?.titlePage }) : undefined}
                    onToggleEvenAndOddHeaders={onUpdatePageSetup ? () => onUpdatePageSetup({ evenAndOddHeaders: !pageSetup?.evenAndOddHeaders }) : undefined}
                    showHeaderPageNumber={Boolean(pageSetup?.showHeaderPageNumber)}
                    showFooterPageNumber={effectiveShowPageNumbers}
                    onToggleHeaderPageNumber={onUpdatePageSetup ? toggleHeaderPageNumberSafe : undefined}
                    onToggleFooterPageNumber={toggleFooterPageNumberSafe}
                    pageNumberFormat={pageSetup?.pageNumberFormat ?? "decimal"}
                    onChangePageNumberFormat={onUpdatePageSetup ? (fmt) => onUpdatePageSetup({ pageNumberFormat: fmt }) : undefined}
                    pageNumberStart={pageSetup?.pageNumberStart ?? null}
                    onChangePageNumberStart={onUpdatePageSetup ? (start) => onUpdatePageSetup({ pageNumberStart: start }) : undefined}
                    onCloseHeaderFooter={() => {
                      setHeaderFooterMode(false);
                      onToggleHeaderFooter?.(false);
                      setActiveRibbon(lastRegularTabRef.current);
                    }}
                    hfEditor={hfEditor}
                    hfSelectionTick={hfSelectionTick}
                    pageNumberRule={activePageNumberRule}
                    onUpdatePageNumberRule={updatePageNumberRule}
                    onRemovePageNumberRule={removeAllPageNumbers}
                    onClosePageNumberFormat={() => {
                      setPageNumberMode(false);
                      onTogglePageNumberMode?.(false);
                      setActiveRibbon(lastRegularTabRef.current);
                    }}
                  />
                )}
              </div>
            </>
          )}
        </div>
      )}

      {colorPop && (
        <div
          className="ed-rb-color-pop"
          style={{ left: Math.max(8, Math.min(colorPop.left, window.innerWidth - 268)), top: colorPop.top }}
          role="group"
          aria-label={colorPop.kind === "font" ? "字体颜色" : "突出显示 / 背景色"}
        >
          {colorPop.kind === "font" ? (
            <>
              <button
                type="button"
                className="ed-rb-color-auto"
                title="自动颜色（默认黑色）"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyTextColor("#000000")}
              >
                <span className="ed-rb-color-auto-chip" style={{ backgroundColor: "#000000" }} />
                <span>自动</span>
              </button>
              <div className="ed-rb-color-section">主题颜色</div>
              <div className="ed-rb-color-theme-grid">
                {OFFICE_THEME_COLORS.map((hex, idx) => (
                  <button
                    key={`${hex}-${idx}`}
                    type="button"
                    className="ed-rb-color-swatch"
                    title={hex}
                    aria-label={`颜色 ${hex}`}
                    style={{ backgroundColor: hex }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyTextColor(hex)}
                  />
                ))}
              </div>
              <div className="ed-rb-color-section">标准颜色</div>
              <div className="ed-rb-color-std-grid">
                {OFFICE_STANDARD_COLORS.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className="ed-rb-color-swatch"
                    title={swatch.label}
                    aria-label={swatch.label}
                    style={{ backgroundColor: swatch.hex }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyTextColor(swatch.hex)}
                  />
                ))}
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                className="ed-rb-color-auto"
                title="无颜色（清除突出显示）"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyHighlight(null)}
              >
                <span className="ed-rb-color-auto-chip" style={{ background: "repeating-linear-gradient(-45deg,var(--bg-card),var(--bg-card) 3px,var(--rule) 3px,var(--rule) 4px)" }} />
                <span>无颜色</span>
              </button>
              <div className="ed-rb-color-section">突出显示颜色</div>
              <div className="ed-rb-color-hl-grid">
                {OFFICE_HIGHLIGHT_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className="ed-rb-color-swatch"
                    title={swatch.label}
                    aria-label={swatch.label}
                    style={{ backgroundColor: swatch.hex }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyHighlight(swatch.hex)}
                  />
                ))}
              </div>
            </>
          )}
          <label className="ed-rb-color-custom-row">
            <span>其他颜色…</span>
            <input
              type="color"
              className="ed-rb-color-input"
              title="自定义颜色"
              aria-label="自定义颜色"
              value={colorPop.kind === "font" ? currentTextColor : currentHighlightColor}
              onChange={(event) =>
                colorPop.kind === "font"
                  ? applyTextColor(event.target.value)
                  : applyHighlight(event.target.value)
              }
            />
          </label>
        </div>
      )}
      {linkDraft.open && (
        <form
          className="ed-rb-inline-form ed-rb-link-float"
          onSubmit={(event) => {
            event.preventDefault();
            submitLinkDraft();
          }}
        >
          <span className="ed-rb-link-float-title">显示文字</span>
          <input
            type="text"
            className="ed-rb-link-text-input"
            aria-label="链接显示文字"
            placeholder="可选（默认用网址）"
            value={linkDraft.text}
            onChange={(event) => setLinkDraft({ ...linkDraft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeLinkDraft();
              }
            }}
          />
          <span className="ed-rb-link-float-title">URL</span>
          <input
            autoFocus
            type="text"
            aria-label="链接 URL 输入"
            placeholder="https://example.com（留空移除）"
            value={linkDraft.value}
            onChange={(event) => setLinkDraft({ ...linkDraft, value: event.target.value, error: undefined })}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeLinkDraft();
              }
            }}
          />
          <button type="submit">确定</button>
          <button type="button" onClick={closeLinkDraft}>取消</button>
          {linkDraft.error && <span className="ed-rb-menu-state error" role="alert">{linkDraft.error}</span>}
        </form>
      )}
      {onPickLocalImageFile && (
        <input
          ref={localImageInputRef}
          type="file"
          accept="image/png,image/jpeg"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onPickLocalImageFile(file);
            event.target.value = "";
          }}
        />
      )}
      {/* 函数图像对话框必须脱离 RibbonMenu 的 details/panel，否则 fixed 浮层会被菜单面板裁切/限宽。 */}
      <FunctionPlotDialog
        open={showFunctionPlot}
        onClose={() => setShowFunctionPlot(false)}
        onInsert={insertFunctionPlot}
      />
      <VisualDiagramDialog
        open={showVisualDiagram}
        initialSpec={visualDiagramInitialSpec ?? undefined}
        onClose={() => {
          setShowVisualDiagram(false);
          setVisualDiagramInitialSpec(null);
        }}
        onSubmit={async ({ kind, spec, alt, dataUrl, width }) => {
          const encodedAlt = encodeVisualAssetAlt(alt, { kind, spec });
          const snap = edStore.getSnapshot();
          let nextSrc = dataUrl;
          let nextMediaSrc: string | null = null;
          if (editFormat === "html" && snap.openPath && dataUrl.startsWith("data:image/png;base64,")) {
            try {
              const imported = await importProjectImageData(
                snap.openPath,
                `visual-${kind}-${Date.now()}.png`,
                dataUrl,
                snap.baseline,
              );
              nextMediaSrc = imported.mediaRef;
              nextSrc = imported.displaySrc || dataUrl;
            } catch {
              // 回退 dataUrl
            }
          }
          insertTopLevelBlock({
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: nextSrc,
                  ...(nextMediaSrc ? { binderMediaSrc: nextMediaSrc } : {}),
                  alt: encodedAlt,
                  width: String(width || 520),
                  visualKind: kind,
                  visualSpec: spec,
                },
              },
            ],
          });
        }}
      />
      <MusicScoreDialog
        open={showMusicScore}
        initialSpec={musicScoreInitialSpec}
        onClose={() => {
          setShowMusicScore(false);
          setMusicScoreInitialSpec(null);
        }}
        onSubmit={async ({ kind, spec, alt, dataUrl, width }) => {
          const encodedAlt = encodeVisualAssetAlt(alt, { kind, spec });
          const snap = edStore.getSnapshot();
          let nextSrc = dataUrl;
          let nextMediaSrc: string | null = null;
          if (editFormat === "html" && snap.openPath && dataUrl.startsWith("data:image/png;base64,")) {
            try {
              const imported = await importProjectImageData(
                snap.openPath,
                `score-${Date.now()}.png`,
                dataUrl,
                snap.baseline,
              );
              nextMediaSrc = imported.mediaRef;
              nextSrc = imported.displaySrc || dataUrl;
            } catch {
              // 回退 dataUrl
            }
          }
          insertTopLevelBlock({
            type: "paragraph",
            content: [
              {
                type: "image",
                attrs: {
                  src: nextSrc,
                  ...(nextMediaSrc ? { binderMediaSrc: nextMediaSrc } : {}),
                  alt: encodedAlt,
                  width: String(width || 580),
                  visualKind: kind,
                  visualSpec: spec,
                },
              },
            ],
          });
        }}
      />
    </div>
  );
}
