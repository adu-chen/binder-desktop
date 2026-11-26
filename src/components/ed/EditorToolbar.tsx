import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { encodeFnPlotAlt } from "./extensions/ResizableImage";
import {
  CONTENT_WIDTH_OPTIONS,
  DEFAULT_CONTENT_WIDTH,
  MARGIN_PRESETS,
  marginPresetFromMm,
  marginPresetToMm,
  paperKindFromPageSetup,
  type ContentWidth,
  type EdViewPrefs,
  type MarginPreset,
  type PaperKind,
  type PaperOrientation,
} from "../../store/edViewPrefsStore";
import type { PageSetupMeta } from "../../services/docService";
import { edStore, type EditFormat, type TabState } from "../../store/edStore";
import { FunctionPlotDialog, type FunctionPlotSpec } from "./FunctionPlotDialog";
import {
  importProjectImageData,
  writeEditMedia,
} from "../../services/docService";
import { triggerActiveSave } from "../../services/edLocate";
import { TbBtn } from "./edToolbarParts";
import { canRunEdCommand, isEdCommandActive, runEdCommand } from "./edCommands";
import { listLocalFonts } from "../../services/fontService";
import { ToolIcon, type ToolIconName } from "./editorToolbarIcons";
import {
  BUILTIN_DOCX_STYLES,
  DOCUMENT_THEMES,
  applyDocumentThemeToEditor,
  applyStyleUpdateToEditor,
  parseHeaderFooterTextToSpecs,
  recordDocxV2HeaderFooterOverride,
  recordDocxV2StyleOverride,
  type BuiltinStyleId,
  type DocumentThemeId,
} from "../../docxEngine/index";

const PAPER_KINDS: PaperKind[] = ["A4", "A3", "A5", "Letter"];
const FONT_SIZES = [9, 10, 10.5, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 36, 42, 48, 72] as const;
const LINE_SPACINGS = ["1", "1.15", "1.5", "2", "2.5", "3"] as const;
const SPACE_PT_OPTIONS = ["0pt", "4pt", "6pt", "8pt", "12pt", "18pt", "24pt"] as const;
const THEME_COLOR_SWATCHES = [
  { label: "墨黑", hex: "#000000" },
  { label: "深海蓝 (标题)", hex: "#0F4761" },
  { label: "商务蓝", hex: "#156082" },
  { label: "正红", hex: "#C00000" },
  { label: "活力橙", hex: "#E97132" },
  { label: "森林绿", hex: "#196B24" },
  { label: "科技青", hex: "#0070C0" },
  { label: "典雅紫", hex: "#7030A0" },
  { label: "中性灰", hex: "#595959" },
] as const;
const HIGHLIGHT_SWATCHES = [
  { label: "荧光黄", hex: "#FEF08A" },
  { label: "薄荷绿", hex: "#BBF7D0" },
  { label: "晴空蓝", hex: "#BAE6FD" },
  { label: "樱花粉", hex: "#FBCFE8" },
  { label: "丁香紫", hex: "#E9D5FF" },
] as const;
const PARAGRAPH_SHADING_SWATCHES = [
  { label: "无底纹", hex: "" },
  { label: "极简灰", hex: "#F8FAFC" },
  { label: "浅云蓝", hex: "#EFF6FF" },
  { label: "暖米黄", hex: "#FEFCE8" },
  { label: "浅竹绿", hex: "#F0FDF4" },
  { label: "浅珊红", hex: "#FEF2F2" },
] as const;
const PAGE_COLOR_PRESETS = [
  { label: "默认纯白", hex: "" },
  { label: "护眼米黄", hex: "#FAF8F5" },
  { label: "羊皮纸暖色", hex: "#FDF6E3" },
  { label: "豆沙护眼绿", hex: "#EBF5EE" },
  { label: "极简浅灰", hex: "#F4F6F8" },
] as const;
const WATERMARK_PRESETS = ["", "机密", "内部资料", "草稿", "样本", "严禁复制"] as const;
const CJK_LATIN_FONT_PAIRINGS = [
  { id: "official", label: "公文：Times + 仿宋", css: "'Times New Roman', 'FangSong', 'STFangsong', serif" },
  { id: "academic", label: "学术：Times + 宋体", css: "'Times New Roman', 'SimSun', 'Songti SC', serif" },
  { id: "business", label: "商务：Arial + 微软雅黑", css: "Arial, 'Microsoft YaHei', 'PingFang SC', sans-serif" },
  { id: "modern", label: "现代：Helvetica + PingFang", css: "Helvetica, 'PingFang SC', 'Noto Sans SC', sans-serif" },
] as const;
const ORDERED_LIST_STYLES = [
  { value: "1", label: "1, 2, 3" },
  { value: "A", label: "A, B, C" },
  { value: "a", label: "a, b, c" },
  { value: "I", label: "I, II, III" },
  { value: "i", label: "i, ii, iii" },
] as const;
const HEADER_FOOTER_TEMPLATES = [
  { id: "official", label: "公文标准（居中页码）", header: "", footer: "- {PAGE} -", align: "center" as const, showPageNumber: true },
  { id: "academic", label: "学术论文（页眉标题+页码）", header: "学术论文草稿", footer: "第 {PAGE} 页", align: "right" as const, showPageNumber: true },
  { id: "business", label: "商务报告（机密+共N页）", header: "内部资料 · 商务报告", footer: "第 {PAGE} 页 / 共 {NUMPAGES} 页", align: "center" as const, showPageNumber: true },
  { id: "clear", label: "清空页眉页脚", header: "", footer: "", align: "left" as const, showPageNumber: false },
] as const;
const SPECIAL_SYMBOLS = [
  "§", "©", "®", "™", "¥", "$", "€", "£", "±", "×", "÷", "≠",
  "≤", "≥", "∞", "√", "∑", "∏", "Δ", "π", "α", "β", "γ", "λ",
  "★", "☆", "✓", "✗", "→", "←", "↑", "↓", "①", "②", "③", "④", "⑤", "⑥",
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
type ExportFormat = "pdf" | "docx" | "html" | "md" | "txt";
type RibbonTab = "start" | "insert" | "page" | "review" | "view";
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
}

/**
 * 字体名 → CSS font-family 值（ED-FONT-LOCAL-LIBRARY-01）。
 * 单词名直写；含空格/特殊字符的多词名（Times New Roman、PingFang SC）加单引号，
 * 避免 `font-family: Times New Roman` 无引号被浏览器按词拆分解析。
 * 纯函数，导出供单测。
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
function RibbonBigButton({ icon, label, title, onClick, active, disabled }: {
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
      <ToolIcon name={icon} size={22} />
      <span>{label}</span>
    </button>
  );
}

/** 中按钮：图标 + 短名称，用于需要避免歧义的动作。 */
function RibbonMedButton({ icon, label, title, onClick, active, disabled }: {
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
      <ToolIcon name={icon} />
      <span>{label}</span>
    </button>
  );
}

/** 功能区无底部组名；只保留竖向分隔和 aria-label。 */
function RibbonGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="ed-rb-group" role="group" aria-label={label}>{children}</div>;
}

/** 图标弹出菜单：保留原生 details 可访问语义，外部 pointer/focus 关闭。 */
function RibbonMenu({ icon, title, label, big, children }: {
  icon: ToolIconName;
  title: string;
  label?: string;
  big?: boolean;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeWhenInteractionLeavesMenu = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeWhenInteractionLeavesMenu, true);
    document.addEventListener("focusin", closeWhenInteractionLeavesMenu);
    return () => {
      document.removeEventListener("pointerdown", closeWhenInteractionLeavesMenu, true);
      document.removeEventListener("focusin", closeWhenInteractionLeavesMenu);
    };
  }, []);
  return (
    <details ref={menuRef} className={"ed-rb-menu" + (big ? " big" : "")}>
      <summary
        title={title}
        aria-label={title}
        onMouseDown={(event) => event.preventDefault()}
      >
        <ToolIcon name={icon} size={big ? 22 : 16} />
        {label ? <span>{label}</span> : null}
      </summary>
      <div className="ed-rb-menu-panel" role="group" aria-label={title}>{children}</div>
    </details>
  );
}

/**
 * 编辑器两行工具栏。第一行仅承载编辑器级操作；第二行按格式显示可持久化的文档操作。
 * 图片和表格操作由选中对象附近的临时工具组负责，不形成第三条常驻工具栏。
 */
export function EditorToolbar({
  editor,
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
  tabState = "normal",
  sourceView,
  onToggleSourceView,
  htmlPreview,
  sourceText,
  onSourceTextChange,
  onJumpToLine,
  contentWidth = DEFAULT_CONTENT_WIDTH,
  onContentWidthChange,
  exportTargets = [],
  onExport,
  onOpenNotesPanel,
  onOpenQualityCheck,
  onOpenCommentsPanel,
  focusMode = false,
  onToggleFocusMode,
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
  htmlPreview?: { running: boolean; toggleRunning: () => void; reload: () => void };
  sourceText?: string;
  onSourceTextChange?: (text: string) => void;
  onJumpToLine?: (line: number) => void;
  contentWidth?: ContentWidth;
  onContentWidthChange?: (width: ContentWidth) => void;
  exportTargets?: ExportFormat[];
  onExport?: (format: ExportFormat) => Promise<{ ok: boolean; message?: string }>;
  onOpenNotesPanel?: () => void;
  onOpenQualityCheck?: () => void;
  onOpenCommentsPanel?: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
}) {
  const [, tick] = useReducer((count: number) => count + 1, 0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveMessage, setSaveMessage] = useState("");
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
  const [textToolsOpen, setTextToolsOpen] = useState(false);
  const [colorPop, setColorPop] = useState<RibbonColorPop | null>(null);
  const [printNotice, setPrintNotice] = useState(false);
  const printNoticeTimer = useRef<number | null>(null);
  const [formulaLatex, setFormulaLatex] = useState("E = mc^2");
  const [formulaDisplay, setFormulaDisplay] = useState<"inline" | "block">("inline");
  const [showWorkspaceImagePicker, setShowWorkspaceImagePicker] = useState(false);
  const [linkDraft, setLinkDraft] = useState<{ open: boolean; value: string; error?: string }>({ open: false, value: "" });
  const [imageUrlDraft, setImageUrlDraft] = useState<{ open: boolean; value: string; error?: string }>({ open: false, value: "" });
  const [showFunctionPlot, setShowFunctionPlot] = useState(false);
  const [activeThemeId, setActiveThemeId] = useState<string>("");
  const toolbarRef = useRef<HTMLDivElement>(null);
  const ribbonScrollRef = useRef<HTMLDivElement>(null);
  const localImageInputRef = useRef<HTMLInputElement>(null);
  const scrollRibbon = (delta: number) => {
    const el = ribbonScrollRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") el.scrollBy({ left: delta, behavior: "smooth" });
    else el.scrollLeft += delta;
  };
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

  // 格式刷一次性自动应用：当用户激活格式刷并完成下次选区变化时，将捕获的内联与当前块级（段落/标题）格式应用到目标选区。
  useEffect(() => {
    if (!editor || !formatBrush) return;
    const onSelectionUpdate = () => {
      const targetBlockType = editor.isActive("heading") ? "heading" : "paragraph";
      let c = editor.chain().focus().unsetAllMarks();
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
      setFormatBrush(null);
    };
    editor.on("selectionUpdate", onSelectionUpdate);
    return () => {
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
    if (printNoticeTimer.current !== null) window.clearTimeout(printNoticeTimer.current);
  }, []);

  // 功能区只展开一个；图钉固定后不因外部点击/Esc 收起。颜色盘不抢编辑选区。
  useEffect(() => {
    if (!activeRibbon) return;
    const closeWhenInteractionLeavesRibbon = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".ed-rb")) return;
      setColorPop(null);
      if (!ribbonPinned) setActiveRibbon(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setColorPop(null);
      if (!ribbonPinned) setActiveRibbon(null);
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

  if (!editor) return null;
  const chain = () => editor.chain().focus();
  const openRibbon = (tab: RibbonTab) => {
    setColorPop(null);
    setActiveRibbon((current) => (current === tab ? (ribbonPinned ? current : null) : tab));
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
  const isMarkdown = editFormat === "markdown";
  const isPlainText = editFormat === "text";
  const sourceFormat = isMarkdown ? "Markdown" : editFormat === "html_file" ? "HTML" : null;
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
  const primaryFontToken = (rawFontFamily.split(",")[0] ?? "")
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .replace(/\\(['"])/g, "$1")
    .trim();
  const currentFontFamily =
    fontOptions.find((o) => o.name === primaryFontToken || o.name.toLowerCase() === primaryFontToken.toLowerCase())?.name ??
    primaryFontToken;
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

  const transformSelectionCase = (mode: "upper" | "lower" | "title") => {
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const selected = editor.state.doc.textBetween(from, to, "\n");
    if (!selected) return;
    const next =
      mode === "upper"
        ? selected.toUpperCase()
        : mode === "lower"
          ? selected.toLowerCase()
          : selected.replace(/\b\w/g, (ch) => ch.toUpperCase());
    editor.view.dispatch(editor.state.tr.insertText(next, from, to));
    editor.commands.focus();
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

  const insertAutoCaption = (kind: "figure" | "table") => {
    const prefix = kind === "figure" ? "图" : "表";
    const pattern = new RegExp(`^${prefix}\\s*(\\d+)`);
    let maxNum = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === "paragraph" || node.type.name === "heading") {
        const m = node.textContent.trim().match(pattern);
        if (m) {
          const n = Number.parseInt(m[1], 10);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      }
      return true;
    });
    const nextNum = maxNum + 1;
    chain()
      .insertContent({
        type: "paragraph",
        attrs: { textAlign: "center" },
        content: [
          {
            type: "text",
            marks: [{ type: "textStyle", attrs: { fontSize: "10.5pt", color: "#475569" } }],
            text: `${prefix} ${nextNum}：在此输入${kind === "figure" ? "图片" : "表格"}说明`,
          },
        ],
      })
      .run();
  };

  const applyOrderedListStyle = (listType: string) => {
    if (!listType) return;
    if (!editor.isActive("orderedList")) {
      chain().toggleOrderedList().updateAttributes("orderedList", { type: listType }).run();
    } else {
      chain().updateAttributes("orderedList", { type: listType }).run();
    }
  };

  const applyHeaderFooterTemplate = (templateId: string) => {
    const tpl = HEADER_FOOTER_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    if (onUpdatePageSetup) {
      onUpdatePageSetup({
        headerText: tpl.header || null,
        footerText: tpl.footer || null,
        showPageNumber: tpl.showPageNumber,
      });
    } else {
      onUpdateViewPrefs?.({
        headerText: tpl.header,
        footerText: tpl.footer,
        showPageNumbers: tpl.showPageNumber,
      });
    }
    const activePath = edStore.getSnapshot().openPath;
    if (activePath) {
      recordDocxV2HeaderFooterOverride(
        activePath,
        "word/header1.xml",
        "header",
        parseHeaderFooterTextToSpecs(tpl.header, tpl.align),
      );
      recordDocxV2HeaderFooterOverride(
        activePath,
        "word/footer1.xml",
        "footer",
        parseHeaderFooterTextToSpecs(tpl.footer, tpl.align),
      );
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
        if (name === "callout" || name === "table" || name === "blockquote") {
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

  // Binder 新建浮动文本框：先以无 docxIndex 的受保护文本布局进入编辑器，
  // 保存时由 native_docx 生成 VML textbox；重开后沿用可编辑受保护文本布局。
  const insertFloatingTextBox = () => {
    insertTopLevelBlock({
      type: "protectedDocxObject",
      attrs: {
        docxProtected: "1",
        docxProtectedKind: "textbox",
        binderAuthored: "1",
        editLayout: "1",
        fallback: "",
        paperStyle: "width:240pt; min-height:96pt",
      },
      content: [
        {
          type: "protectedDocxLine",
          content: [
            {
              type: "protectedDocxRun",
              attrs: { slot: 0 },
              content: [{ type: "text", text: "请输入文本框内容" }],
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

  const openLinkPopover = () => {
    if (linkDraft.open) {
      setLinkDraft({ open: false, value: "" });
      return;
    }
    const previous = (editor.getAttributes("link").href as string | undefined) ?? "";
    setImageUrlDraft({ open: false, value: "" });
    setLinkDraft({ open: true, value: previous });
  };
  const submitLinkDraft = () => {
    const trimmed = linkDraft.value.trim();
    if (!trimmed) {
      chain().extendMarkRange("link").unsetLink().run();
      setLinkDraft({ open: false, value: "" });
      return;
    }
    if (/^\s*(javascript|vbscript|data):/i.test(trimmed)) {
      setLinkDraft({ ...linkDraft, error: "不支持 javascript:/data:/vbscript: 协议链接" });
      return;
    }
    chain().extendMarkRange("link").setLink({ href: trimmed }).run();
    setLinkDraft({ open: false, value: "" });
  };
  const openImagePopover = () => {
    if (localImageDropOnly) return;
    if (imageUrlDraft.open) {
      setImageUrlDraft({ open: false, value: "" });
      return;
    }
    setLinkDraft({ open: false, value: "" });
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
  const jumpToLocation = () => {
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
      onJumpToLine?.(line);
    }
    setJumpMessage("");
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

  const findMenu = (
    <RibbonMenu icon="find" title="查找和替换">
      <label className="ed-rb-field ed-rb-field-wide">
        <span>查找</span>
        <input aria-label="查找内容" value={findQuery} onChange={(event) => setFindQuery(event.target.value)} />
      </label>
      <label className="ed-rb-field ed-rb-field-wide">
        <span>替换</span>
        <input aria-label="替换内容" value={replaceText} onChange={(event) => setReplaceText(event.target.value)} />
      </label>
      <TbBtn title="查找下一处" onClick={findNext}>下一处</TbBtn>
      <TbBtn title="替换当前匹配" onClick={replaceCurrent}>替换</TbBtn>
      <TbBtn title="替换全部匹配" onClick={replaceAll}>全部替换</TbBtn>
      {(findMessage || findQuery) && (
        <span className="ed-rb-menu-state" role="status">{findMessage || `${queryMatches.length} 处匹配`}</span>
      )}
    </RibbonMenu>
  );

  const jumpMenu = (
    <RibbonMenu icon="jump" title={isSourceView || isPlainText ? "跳转行号" : "跳转段落"}>
      <label className="ed-rb-field">
        <span>{isSourceView || isPlainText ? "行号" : "段落"}</span>
        <input
          aria-label={isSourceView || isPlainText ? "跳转行号输入" : "跳转段落输入"}
          type="number"
          min="1"
          value={jumpValue}
          onChange={(event) => setJumpValue(event.target.value)}
        />
      </label>
      <TbBtn
        title={isSourceView || isPlainText ? "跳转到行号" : "跳转到段落"}
        onClick={jumpToLocation}
      >
        跳转
      </TbBtn>
      {jumpMessage && <span className="ed-rb-menu-state" role="status">{jumpMessage}</span>}
    </RibbonMenu>
  );

  const statsMenu = (
    <RibbonMenu icon="stats" title="文档字数统计">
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

  const pageNavMenu = pageInfo.total > 0 ? (
    <RibbonMenu icon="paper" title="分页导航">
      <TbBtn title="上一页" disabled={pageInfo.current <= 1} onClick={() => goToPage(pageInfo.current - 1)}>上一页</TbBtn>
      <label className="ed-rb-field">
        <span>页码</span>
        <select
          aria-label="选择页码"
          value={pageInfo.current}
          onChange={(event) => goToPage(Number(event.target.value))}
        >
          {Array.from({ length: pageInfo.total }, (_, index) => (
            <option key={index + 1} value={index + 1}>第 {index + 1} 页</option>
          ))}
        </select>
      </label>
      <TbBtn title="下一页" disabled={pageInfo.current >= pageInfo.total} onClick={() => goToPage(pageInfo.current + 1)}>下一页</TbBtn>
    </RibbonMenu>
  ) : null;

  const exportMenu = exportTargets.length > 0 && onExport ? (
    <RibbonMenu icon="export" title="导出文档">
      {exportTargets.map((format) => (
        <TbBtn
          key={format}
          title={format === "pdf" ? "输出 PDF（系统打印）" : `导出为 ${format.toUpperCase()}`}
          disabled={exportState === "exporting"}
          onClick={() => { void exportCurrent(format); }}
        >
          {format === "pdf" ? "输出 PDF" : `导出 ${format.toUpperCase()}`}
        </TbBtn>
      ))}
      {exportMessage && <span className={`ed-rb-menu-state ${exportState}`} role="status">{exportMessage}</span>}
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

  const ribbonTabs: Array<{ id: RibbonTab; label: string }> = [
    { id: "start", label: "开始" },
    { id: "insert", label: "插入" },
    ...(effectivePaper !== undefined ? [{ id: "page" as const, label: "页面" }] : []),
    { id: "review", label: "审阅" },
    { id: "view", label: "视图" },
  ];
  const showTextRibbon = isPlainText || isSourceView;
  return (
    <div ref={toolbarRef} className="ed-toolbar ed-rb" role="toolbar" aria-label="编辑工具栏">
      <div className="ed-rb-top">
        <div className="ed-rb-quick" aria-label="编辑器工具">
          <RibbonIconButton
            icon="save"
            title="保存当前文档"
            disabled={saveState === "saving"}
            onClick={() => { void saveCurrent(); }}
          />
          {exportMenu}
          <RibbonIconButton
            icon="print"
            title="打印（占位）"
            onClick={() => {
              if (printNoticeTimer.current !== null) window.clearTimeout(printNoticeTimer.current);
              setPrintNotice(true);
              printNoticeTimer.current = window.setTimeout(() => {
                setPrintNotice(false);
                printNoticeTimer.current = null;
              }, 2200);
            }}
          />
          {saveState !== "idle" && (
            <span className={"ed-rb-save-state " + saveState} role="status">
              {saveState === "saved" ? "已保存" : saveState === "error" ? `保存失败：${saveMessage}` : "正在保存"}
            </span>
          )}
          {printNotice && <span className="ed-rb-print-state" role="status">打印占位：待接入打印流程</span>}
        </div>

        {!showTextRibbon ? (
          <div className="ed-rb-tabs" role="tablist" aria-label="功能区分类">
            {ribbonTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeRibbon === tab.id}
                className={"ed-rb-tab" + (activeRibbon === tab.id ? " active" : "")}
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
          <span className="ed-rb-hint">⌘S 保存全部 · ESC 关闭</span>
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
              <button
                type="button"
                className="ed-rb-scroll-btn"
                title="向左滚动工具栏"
                aria-label="向左滚动工具栏"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => scrollRibbon(-240)}
              >
                ‹
              </button>
              <div ref={ribbonScrollRef} className="ed-rb-scroll">
                {activeRibbon === "start" && (
                  <>
                    <RibbonGroup label="格式">
                      <div className="ed-rb-row">
                        {!isMarkdown && (
                          <RibbonBigButton
                            icon="painter"
                            label="格式刷"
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

                    <RibbonGroup label="文字格式">
                      <div className="ed-rb-stack">
                        {!isMarkdown && (
                          <div className="ed-rb-row">
                            <label className="ed-rb-field">
                              <span>字体</span>
                              <select
                                aria-label="字体"
                                value={currentFontFamily}
                                onChange={(event) => {
                                  if (event.target.value) chain().setFontFamily(toCssFontFamily(event.target.value)).run();
                                  else chain().unsetFontFamily().run();
                                }}
                              >
                                <option value="">默认</option>
                                {fontOptions.map((option) => (
                                  <option key={option.name} value={option.name}>{option.name}</option>
                                ))}
                              </select>
                            </label>
                            <label className="ed-rb-field">
                              <span>字号</span>
                              <select aria-label="字号" value={currentSize} onChange={(event) => setFontSize(event.target.value)}>
                                <option value="">默认</option>
                                {FONT_SIZES.map((size) => <option key={size} value={size}>{size} pt</option>)}
                              </select>
                            </label>
                            <RibbonIconButton icon="fontUp" title="增大字号" onClick={() => stepFontSize(1)} />
                            <RibbonIconButton icon="fontDown" title="减小字号" onClick={() => stepFontSize(-1)} />
                            <select
                              aria-label="中西文混排字体"
                              title="套用中西文独立字体映射栈"
                              value=""
                              onChange={(event) => {
                                const pair = CJK_LATIN_FONT_PAIRINGS.find((p) => p.id === event.target.value);
                                if (pair) chain().setFontFamily(pair.css).run();
                              }}
                            >
                              <option value="">中西文混排…</option>
                              {CJK_LATIN_FONT_PAIRINGS.map((p) => (
                                <option key={p.id} value={p.id}>{p.label}</option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="ed-rb-row">
                          <RibbonIconButton icon="bold" title="加粗 ⌘B" active={isEdCommandActive(editor, "bold")} onClick={() => runEdCommand(editor, "bold")} />
                          <RibbonIconButton icon="italic" title="斜体 ⌘I" active={isEdCommandActive(editor, "italic")} onClick={() => runEdCommand(editor, "italic")} />
                          {!isMarkdown && (
                            <RibbonIconButton icon="underline" title="下划线 ⌘U" active={isEdCommandActive(editor, "underline")} onClick={() => runEdCommand(editor, "underline")} />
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
                            <>
                              <RibbonIconButton icon="case" title="转换为全大写" onClick={() => transformSelectionCase("upper")} />
                              <RibbonIconButton icon="case" title="转换为全小写" onClick={() => transformSelectionCase("lower")} />
                              <RibbonIconButton icon="case" title="首字母大写" onClick={() => transformSelectionCase("title")} />
                            </>
                          )}
                          <RibbonIconButton icon="code" title="行内代码" active={isEdCommandActive(editor, "code")} onClick={() => runEdCommand(editor, "code")} />
                          <RibbonIconButton icon="clear" title="清除文字格式（保留段落结构）" onClick={() => runEdCommand(editor, "clearFormatting")} />
                        </div>
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="段落工具">
                      <div className="ed-rb-stack">
                        <div className="ed-rb-row">
                          {!isMarkdown && (
                            <>
                              <RibbonIconButton icon="alignLeft" title="左对齐" active={isEdCommandActive(editor, "alignLeft")} onClick={() => runEdCommand(editor, "alignLeft")} />
                              <RibbonIconButton icon="alignCenter" title="居中" active={isEdCommandActive(editor, "alignCenter")} onClick={() => runEdCommand(editor, "alignCenter")} />
                              <RibbonIconButton icon="alignRight" title="右对齐" active={isEdCommandActive(editor, "alignRight")} onClick={() => runEdCommand(editor, "alignRight")} />
                              <RibbonIconButton icon="alignJustify" title="两端对齐" active={isEdCommandActive(editor, "alignJustify")} onClick={() => runEdCommand(editor, "alignJustify")} />
                            </>
                          )}
                          <RibbonIconButton icon="bullets" title="无序列表" active={isEdCommandActive(editor, "bulletList")} onClick={() => runEdCommand(editor, "bulletList")} />
                          <RibbonIconButton icon="numbering" title="有序列表" active={isEdCommandActive(editor, "orderedList")} onClick={() => runEdCommand(editor, "orderedList")} />
                          {!isMarkdown && (
                            <select
                              aria-label="编号样式"
                              title="有序列表编号样式（1/A/a/I/i）"
                              value={(editor.getAttributes("orderedList").type as string | undefined) ?? ""}
                              onChange={(event) => applyOrderedListStyle(event.target.value)}
                            >
                              <option value="">编号</option>
                              {ORDERED_LIST_STYLES.map((st) => (
                                <option key={st.value} value={st.value}>{st.label}</option>
                              ))}
                            </select>
                          )}
                          {isMarkdown && (
                            <RibbonIconButton icon="bullets" title="任务列表" active={isEdCommandActive(editor, "taskList")} onClick={() => runEdCommand(editor, "taskList")} />
                          )}
                          <RibbonIconButton icon="listMoveLeft" title="降低列表层级" disabled={!canRunEdCommand(editor, "liftListItem")} onClick={() => runEdCommand(editor, "liftListItem")} />
                          <RibbonIconButton icon="listMoveRight" title="提高列表层级" disabled={!canRunEdCommand(editor, "sinkListItem")} onClick={() => runEdCommand(editor, "sinkListItem")} />
                        </div>
                        <div className="ed-rb-row">
                          {!isMarkdown && (
                            <>
                              <label className="ed-rb-field">
                                <span>行距</span>
                                <select
                                  aria-label="行距"
                                  value={currentLineHeight}
                                  onChange={(event) => updateCurrentBlockFormatting({ lineHeight: event.target.value || null })}
                                >
                                  <option value="">默认</option>
                                  {LINE_SPACINGS.map((ls) => <option key={ls} value={ls}>{ls} 倍</option>)}
                                </select>
                              </label>
                              <RibbonMenu icon="spacing" title="段落间距 / 边框">
                                <label className="ed-rb-field ed-rb-field-wide">
                                  <span>段前</span>
                                  <select
                                    aria-label="段前间距"
                                    value={currentSpaceBefore}
                                    onChange={(event) => updateCurrentBlockFormatting({ marginTop: event.target.value || null })}
                                  >
                                    <option value="">默认</option>
                                    {SPACE_PT_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
                                  </select>
                                </label>
                                <label className="ed-rb-field ed-rb-field-wide">
                                  <span>段后</span>
                                  <select
                                    aria-label="段后间距"
                                    value={currentSpaceAfter}
                                    onChange={(event) => updateCurrentBlockFormatting({ marginBottom: event.target.value || null })}
                                  >
                                    <option value="">默认</option>
                                    {SPACE_PT_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
                                  </select>
                                </label>
                                <label className="ed-rb-field ed-rb-field-wide">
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
                                </label>
                                <TbBtn
                                  title="段落底边框"
                                  active={Boolean(currentParaBorder)}
                                  onClick={() => updateCurrentBlockFormatting({
                                    borderBottom: currentParaBorder ? null : "1px solid #94A3B8",
                                  })}
                                >
                                  段落底边框
                                </TbBtn>
                                <TbBtn
                                  title="与下段同页（防止标题与正文分页分离）"
                                  active={currentKeepNext}
                                  onClick={() => updateCurrentBlockFormatting({
                                    keepNext: currentKeepNext ? null : true,
                                  })}
                                >
                                  与下段同页
                                </TbBtn>
                                <TbBtn
                                  title="段中不分页（保持整段在同一页）"
                                  active={currentKeepLines}
                                  onClick={() => updateCurrentBlockFormatting({
                                    keepLines: currentKeepLines ? null : true,
                                  })}
                                >
                                  段中不分页
                                </TbBtn>
                                <TbBtn
                                  title="段前分页（本段强制从新页开始）"
                                  active={currentPageBreakBefore}
                                  onClick={() => updateCurrentBlockFormatting({
                                    pageBreakBefore: currentPageBreakBefore ? null : "before",
                                  })}
                                >
                                  段前分页
                                </TbBtn>
                              </RibbonMenu>
                              <RibbonIconButton
                                icon="indent"
                                title="首行缩进 2字符"
                                active={currentTextIndent === "2em" || currentTextIndent === "24pt"}
                                onClick={() => updateCurrentBlockFormatting({
                                  textIndent: currentTextIndent === "2em" || currentTextIndent === "24pt" ? null : "2em",
                                })}
                              />
                              <RibbonIconButton icon="outdent" title="减少段落缩进" onClick={() => adjustParagraphIndent(-21)} />
                              <RibbonIconButton icon="indent" title="增加段落缩进" onClick={() => adjustParagraphIndent(21)} />
                            </>
                          )}
                          <RibbonIconButton icon="quote" title="引用" active={isEdCommandActive(editor, "blockquote")} onClick={() => runEdCommand(editor, "blockquote")} />
                          <RibbonIconButton icon="codeBlock" title="代码块" active={isEdCommandActive(editor, "codeBlock")} onClick={() => runEdCommand(editor, "codeBlock")} />
                          <RibbonIconButton icon="clear" title="插入分隔线" onClick={() => runEdCommand(editor, "insertHorizontalRule")} />
                        </div>
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="样式">
                      <div className="ed-rb-row">
                        <label className="ed-rb-field">
                          <select aria-label="块类型" value={currentBlockValue} onChange={(event) => applyBlockStylePreset(event.target.value)}>
                            <option value="p">正文</option>
                            {!isMarkdown && (
                              <>
                                <option value="title">文档标题 (Title)</option>
                                <option value="subtitle">副标题 (Subtitle)</option>
                              </>
                            )}
                            {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={"h" + level}>标题 {level}</option>)}
                          </select>
                        </label>
                        {!isMarkdown && (
                          <>
                            <button type="button" className={"ed-rb-style" + (currentBlockValue === "p" ? " active" : "")} title="样式：正文" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("p")}>正文</button>
                            <button type="button" className={"ed-rb-style" + (currentBlockValue === "title" ? " active" : "")} title="样式：文档标题 (28pt 居中)" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("title")}>文档标题</button>
                            <button type="button" className={"ed-rb-style" + (currentBlockValue === "h1" ? " active" : "")} title="样式：标题 1" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("h1")}>标题 1</button>
                            <button type="button" className={"ed-rb-style" + (currentBlockValue === "h2" ? " active" : "")} title="样式：标题 2" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("h2")}>标题 2</button>
                            <button type="button" className={"ed-rb-style" + (currentBlockValue === "h3" ? " active" : "")} title="样式：标题 3" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("h3")}>标题 3</button>
                            <button type="button" className="ed-rb-style" title="样式：高亮提示框" onMouseDown={(e) => e.preventDefault()} onClick={() => applyBlockStylePreset("callout")}>提示框</button>
                            <button
                              type="button"
                              className="ed-rb-style"
                              title="按标准样式定义同步更新全文同类型段落，并写入 word/styles.xml"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                if (!editor) return;
                                const styleMap: Record<string, BuiltinStyleId> = {
                                  p: "Normal",
                                  title: "Title",
                                  subtitle: "Subtitle",
                                  h1: "Heading1",
                                  h2: "Heading2",
                                  h3: "Heading3",
                                  h4: "Heading4",
                                };
                                const styleId: BuiltinStyleId = styleMap[currentBlockValue] ?? "Normal";
                                const def = BUILTIN_DOCX_STYLES[styleId];
                                applyStyleUpdateToEditor(editor, styleId, def);
                                const activePath = edStore.getSnapshot().openPath;
                                if (activePath) recordDocxV2StyleOverride(activePath, styleId, def);
                              }}
                            >
                              同步全文样式
                            </button>
                            <label className="ed-rb-field">
                              <span>主题</span>
                              <select
                                aria-label="文档主题"
                                value={activeThemeId}
                                onChange={(event) => applyThemePreset(event.target.value)}
                              >
                                <option value="">选择主题…</option>
                                {Object.values(DOCUMENT_THEMES).map((theme) => (
                                  <option key={theme.id} value={theme.id} title={theme.description}>
                                    {theme.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </>
                        )}
                      </div>
                    </RibbonGroup>
                  </>
                )}

                {activeRibbon === "insert" && (
                  <>
                    <RibbonGroup label="插入内容">
                      <div className="ed-rb-row">
                        <RibbonBigButton
                          icon="link"
                          label={localImageDropOnly ? "超链接" : "链接"}
                          title={localImageDropOnly ? "超链接" : "链接"}
                          active={editor.isActive("link") || linkDraft.open}
                          onClick={openLinkPopover}
                        />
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
                        <RibbonMenu icon="image" title="插入图片" label="图片" big>
                          <TbBtn
                            title="插入函数图像（生成 SVG 图片）"
                            active={showFunctionPlot}
                            onClick={() => setShowFunctionPlot(true)}
                          >
                            函数图像
                          </TbBtn>
                          {localImageDropOnly ? (
                            <TbBtn title="请将本地 PNG/JPEG 图片拖入文档" disabled onClick={() => undefined}>
                              请将本地 PNG/JPEG 图片拖入文档
                            </TbBtn>
                          ) : (
                            <TbBtn title="插入网络图片" active={imageUrlDraft.open} onClick={openImagePopover}>插入网络图片</TbBtn>
                          )}
                          {onInsertWorkspaceImage && (
                            <TbBtn
                              title="从工作区选择图片"
                              active={showWorkspaceImagePicker}
                              onClick={() => setShowWorkspaceImagePicker((open) => !open)}
                            >
                              工作区图片
                            </TbBtn>
                          )}
                          {localImageDropOnly && onPickLocalImageFile && (
                            <>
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
                              <TbBtn title="选择本地 PNG/JPEG 图片导入" onClick={() => localImageInputRef.current?.click()}>
                                导入本地图
                              </TbBtn>
                            </>
                          )}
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
                                    onClick={() => {
                                      onInsertWorkspaceImage(imgPath);
                                      setShowWorkspaceImagePicker(false);
                                    }}
                                  >
                                    {imgPath}
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </RibbonMenu>
                        <RibbonMenu icon="table" title="插入表格" label="表格" big>
                          <TbBtn title="插入表格（3×3）" onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>3×3 表</TbBtn>
                          {!isMarkdown && (
                            <>
                              <TbBtn title="插入 2×2 表格" onClick={() => chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}>2×2 表</TbBtn>
                              <TbBtn title="插入 4×4 表格" onClick={() => chain().insertTable({ rows: 4, cols: 4, withHeaderRow: true }).run()}>4×4 表</TbBtn>
                              <TbBtn title="插入 5×4 表格" onClick={() => chain().insertTable({ rows: 5, cols: 4, withHeaderRow: true }).run()}>5×4 表</TbBtn>
                            </>
                          )}
                        </RibbonMenu>
                        {editFormat === "html" && (
                          <>
                            <RibbonBigButton icon="pageBreak" label="分页符" title="插入分页符" onClick={insertPageBreak} />
                            <RibbonBigButton icon="paper" label="空白页" title="插入空白页（前后各插分页符）" onClick={insertBlankPage} />
                            <RibbonBigButton icon="clear" label="分隔线" title="插入水平分隔线" onClick={() => runEdCommand(editor, "insertHorizontalRule")} />
                            <RibbonBigButton icon="cover" label="封面" title={hasCoverPage ? "文档已含封面页" : "插入封面"} disabled={hasCoverPage} onClick={insertCoverPage} />
                            <RibbonBigButton icon="callout" label="提示框" title="插入边框底纹框" onClick={insertCalloutBox} />
                            <RibbonBigButton icon="table" label="柱状图" title="插入柱状图" onClick={() => insertTopLevelBlock({ type: "columnChart" })} />
                            <RibbonMenu icon="callout" title="插入形状" label="形状" big>
                              {Object.entries({ rect: "矩形", roundRect: "圆角矩形", ellipse: "椭圆", line: "直线", arrow: "箭头" }).map(([preset, label]) => (
                                <TbBtn key={preset} title={`插入${label}`} onClick={() => insertTopLevelBlock({
                                  type: "shape", attrs: { preset, width: 160, height: ["line", "arrow"].includes(preset) ? 16 : 90 },
                                })}>{label}</TbBtn>
                              ))}
                            </RibbonMenu>
                            <RibbonBigButton icon="textBox" label="文本框" title="插入浮动文本框" onClick={insertFloatingTextBox} />
                            <RibbonBigButton icon="toc" label="目录" title="插入目录" onClick={insertTableOfContents} />
                            <RibbonMenu icon="callout" title="插入自动编号题注" label="题注" big>
                              <TbBtn title="插入图题注（自动递增编号）" onClick={() => insertAutoCaption("figure")}>图题注 (图 N)</TbBtn>
                              <TbBtn title="插入表题注（自动递增编号）" onClick={() => insertAutoCaption("table")}>表题注 (表 N)</TbBtn>
                            </RibbonMenu>
                          </>
                        )}
                        {!isMarkdown && (
                          <>
                            <RibbonBigButton icon="date" label="日期" title="插入当前日期" onClick={() => chain().insertContent(new Date().toISOString().slice(0, 10)).run()} />
                            {onOpenNotesPanel && (
                              <RibbonBigButton icon="callout" label="脚注/尾注" title="打开脚注与尾注编辑面板" onClick={onOpenNotesPanel} />
                            )}
                          </>
                        )}
                      </div>
                      {linkDraft.open && (
                        <form
                          className="ed-rb-inline-form ed-rb-inline-form-wide"
                          onSubmit={(event) => {
                            event.preventDefault();
                            submitLinkDraft();
                          }}
                        >
                          <input
                            autoFocus
                            type="text"
                            aria-label="链接 URL 输入"
                            placeholder="https://example.com（留空移除）"
                            value={linkDraft.value}
                            onChange={(event) => setLinkDraft({ open: true, value: event.target.value })}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                setLinkDraft({ open: false, value: "" });
                              }
                            }}
                          />
                          <button type="submit">确定</button>
                          <button type="button" onClick={() => setLinkDraft({ open: false, value: "" })}>取消</button>
                          {linkDraft.error && <span className="ed-rb-menu-state error" role="alert">{linkDraft.error}</span>}
                        </form>
                      )}
                    </RibbonGroup>

                    {!isMarkdown && (
                      <RibbonGroup label="公式 / 符号">
                        <div className="ed-rb-stack">
                          <div className="ed-rb-row">
                            <input
                              aria-label="LaTeX 公式输入"
                              className="ed-rb-input"
                              placeholder="E = mc^2"
                              value={formulaLatex}
                              onChange={(event) => setFormulaLatex(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  insertMathFormula();
                                }
                              }}
                            />
                            <select
                              aria-label="公式显示方式"
                              className="ed-rb-select"
                              value={formulaDisplay}
                              onChange={(event) => setFormulaDisplay(event.target.value === "block" ? "block" : "inline")}
                            >
                              <option value="inline">行内</option>
                              <option value="block">独立块</option>
                            </select>
                            <TbBtn title="插入数学公式" onClick={insertMathFormula}>插入公式</TbBtn>
                          </div>
                          <div className="ed-rb-symbol-row" role="group" aria-label="特殊符号">
                            {SPECIAL_SYMBOLS.slice(0, 16).map((sym) => (
                              <button
                                key={sym}
                                type="button"
                                className="ed-rb-symbol"
                                title={`插入符号 ${sym}`}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => chain().insertContent(sym).run()}
                              >
                                {sym}
                              </button>
                            ))}
                          </div>
                        </div>
                      </RibbonGroup>
                    )}
                  </>
                )}

                {activeRibbon === "page" && effectivePaper !== undefined && (
                  <>
                    <RibbonGroup label="页面设置（写入文档）">
                      <div className="ed-rb-stack">
                        <div className="ed-rb-row">
                          <label className="ed-rb-field">
                            <span>纸张</span>
                            <select
                              aria-label="纸张"
                              value={effectivePaper}
                              onChange={(event) => {
                                const next = event.target.value as PaperKind;
                                if (onUpdatePageSetup) onUpdatePageSetup({ paperSize: next });
                                else onPaperChange?.(next);
                              }}
                            >
                              {PAPER_KINDS.map((kind) => <option key={kind} value={kind}>{kind}</option>)}
                            </select>
                          </label>
                          <TbBtn
                            title={effectiveOrientation === "landscape" ? "切换为竖向视图" : "切换为横向视图"}
                            active={effectiveOrientation === "landscape"}
                            onClick={() => {
                              const next: PaperOrientation = effectiveOrientation === "landscape" ? "portrait" : "landscape";
                              if (onUpdatePageSetup) onUpdatePageSetup({ orientation: next });
                              else onOrientationChange?.(next);
                            }}
                          >
                            {effectiveOrientation === "landscape" ? "横向" : "竖向"}
                          </TbBtn>
                          <label className="ed-rb-field">
                            <span>页边距</span>
                            <select
                              aria-label="页边距"
                              value={effectiveMarginPreset}
                              onChange={(event) => {
                                const preset = event.target.value as MarginPreset;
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
                          </label>
                          <label className="ed-rb-field">
                            <span>分栏</span>
                            <select
                              aria-label="分栏"
                              value={effectiveColumns}
                              onChange={(event) => {
                                const cols = Math.max(1, Math.min(4, Number(event.target.value) || 1)) as 1 | 2 | 3 | 4;
                                if (onUpdatePageSetup) onUpdatePageSetup({ columns: cols });
                                else onUpdateViewPrefs?.({ columns: cols });
                              }}
                            >
                              <option value={1}>一栏</option>
                              <option value={2}>两栏</option>
                              <option value={3}>三栏</option>
                              <option value={4}>四栏</option>
                            </select>
                          </label>
                        </div>
                        <div className="ed-rb-row">
                          <label className="ed-rb-field">
                            <span>背景</span>
                            <select
                              aria-label="页面背景"
                              value={effectivePageColor}
                              onChange={(event) => {
                                if (onUpdatePageSetup) onUpdatePageSetup({ pageColor: event.target.value || null });
                                else onUpdateViewPrefs?.({ pageColor: event.target.value });
                              }}
                            >
                              {PAGE_COLOR_PRESETS.map((p) => <option key={p.label} value={p.hex}>{p.label}</option>)}
                            </select>
                          </label>
                          <label className="ed-rb-field">
                            <span>水印</span>
                            <select
                              aria-label="页面水印"
                              value={effectiveWatermark}
                              onChange={(event) => {
                                if (onUpdatePageSetup) onUpdatePageSetup({ watermark: event.target.value || null });
                                else onUpdateViewPrefs?.({ watermarkText: event.target.value });
                              }}
                            >
                              {WATERMARK_PRESETS.map((wm) => <option key={wm || "none"} value={wm}>{wm || "无水印"}</option>)}
                            </select>
                          </label>
                          <label className="ed-rb-field">
                            <span>主题</span>
                            <select
                              aria-label="页面文档主题"
                              value={activeThemeId}
                              onChange={(event) => applyThemePreset(event.target.value)}
                            >
                              <option value="">默认</option>
                              {Object.values(DOCUMENT_THEMES).map((theme) => (
                                <option key={theme.id} value={theme.id} title={theme.description}>
                                  {theme.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="页眉页脚">
                      <div className="ed-rb-stack">
                        <div className="ed-rb-row">
                          <label className="ed-rb-field">
                            <span>页眉</span>
                            <input
                              aria-label="页眉文本"
                              className="ed-rb-input"
                              disabled={pageObjectTarget?.headerTextEditable === false}
                              placeholder="输入页眉…"
                              value={effectiveHeaderText}
                              onChange={(event) => {
                                if (onUpdatePageSetup) onUpdatePageSetup({ headerText: event.target.value || null });
                                else onUpdateViewPrefs?.({ headerText: event.target.value });
                              }}
                            />
                          </label>
                          <label className="ed-rb-field">
                            <span>页脚</span>
                            <input
                              aria-label="页脚文本"
                              className="ed-rb-input"
                              disabled={pageObjectTarget?.footerTextEditable === false}
                              placeholder="输入页脚…"
                              value={effectiveFooterText}
                              onChange={(event) => {
                                if (onUpdatePageSetup) onUpdatePageSetup({ footerText: event.target.value || null });
                                else onUpdateViewPrefs?.({ footerText: event.target.value });
                              }}
                            />
                          </label>
                          <label className="ed-rb-field">
                            <span>模板</span>
                            <select
                              aria-label="页眉页脚模板"
                              value=""
                              onChange={(event) => applyHeaderFooterTemplate(event.target.value)}
                            >
                              <option value="">选择模板…</option>
                              {HEADER_FOOTER_TEMPLATES.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {pageObjectTarget && (
                          <div className="ed-rb-row">
                            <label className="ed-rb-field">
                              <span>第 {pageObjectTarget.section} 节</span>
                              <select
                                aria-label="页眉页脚变体"
                                value={pageObjectTarget.variant}
                                onChange={(event) => onPageObjectVariantChange?.(event.target.value as "default" | "first" | "even")}
                              >
                                <option value="default">默认页</option>
                                <option value="first">首页</option>
                                <option value="even">偶数页</option>
                              </select>
                            </label>
                            <label className="ed-rb-field">
                              <span>范围</span>
                              <select
                                aria-label="页眉页脚编辑范围"
                                value={pageObjectTarget.scope}
                                onChange={(event) => onPageObjectScopeChange?.(event.target.value as "section" | "shared")}
                              >
                                <option value="section">仅此节</option>
                                <option value="shared">所有链接节</option>
                              </select>
                            </label>
                            <TbBtn title="首页不同" active={pageSetup?.titlePage} onClick={() => onUpdatePageSetup?.({ titlePage: !pageSetup?.titlePage })}>首页不同</TbBtn>
                            <TbBtn title="奇偶页不同" active={pageSetup?.evenAndOddHeaders} onClick={() => onUpdatePageSetup?.({ evenAndOddHeaders: !pageSetup?.evenAndOddHeaders })}>奇偶页不同</TbBtn>
                          </div>
                        )}
                      </div>
                    </RibbonGroup>

                    <RibbonGroup label="页码">
                      <div className="ed-rb-stack">
                        {(onUpdatePageSetup || pageSetup) && (
                          <div className="ed-rb-row">
                            <label className="ed-rb-field">
                              <span>起始</span>
                              <input
                                aria-label="起始页码"
                                className="ed-rb-input ed-rb-input-xs"
                                type="number"
                                min={0}
                                max={4294967295}
                                placeholder="续前节"
                                value={pageSetup?.pageNumberStart ?? ""}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  const parsed = Number(value);
                                  if (!value || (Number.isInteger(parsed) && parsed >= 0 && parsed <= 4294967295)) {
                                    onUpdatePageSetup?.({ pageNumberStart: value ? parsed : null });
                                  }
                                }}
                              />
                            </label>
                            <label className="ed-rb-field">
                              <span>格式</span>
                              <select
                                aria-label="页码编号格式"
                                value={pageSetup?.pageNumberFormat ?? "decimal"}
                                onChange={(event) => onUpdatePageSetup?.({ pageNumberFormat: event.target.value })}
                              >
                                <option value="decimal">1, 2, 3</option>
                                <option value="upperRoman">I, II, III</option>
                                <option value="lowerRoman">i, ii, iii</option>
                                <option value="upperLetter">A, B, C</option>
                                <option value="lowerLetter">a, b, c</option>
                              </select>
                            </label>
                          </div>
                        )}
                        <div className="ed-rb-row">
                          {pageObjectTarget && (
                            <TbBtn
                              title="页眉页码"
                              disabled={!pageObjectTarget.headerPageEditable}
                              active={pageSetup?.showHeaderPageNumber}
                              onClick={() => onUpdatePageSetup?.({ showHeaderPageNumber: !pageSetup?.showHeaderPageNumber })}
                            >
                              页眉页码
                            </TbBtn>
                          )}
                          <TbBtn
                            title="显示页码"
                            disabled={pageObjectTarget?.footerPageEditable === false}
                            active={effectiveShowPageNumbers}
                            onClick={() => {
                              const next = !effectiveShowPageNumbers;
                              if (onUpdatePageSetup) onUpdatePageSetup({ showPageNumber: next });
                              else onUpdateViewPrefs?.({ showPageNumbers: next });
                            }}
                          >
                            {pageObjectTarget ? "页脚页码" : "页码"}
                          </TbBtn>
                          {pageObjectTarget && (!pageObjectTarget.headerTextEditable || !pageObjectTarget.footerTextEditable ||
                            !pageObjectTarget.headerPageEditable || !pageObjectTarget.footerPageEditable) && (
                            <span className="ed-rb-note">部分内容含复杂格式，Binder 会保留原内容。</span>
                          )}
                        </div>
                      </div>
                    </RibbonGroup>
                  </>
                )}

                {activeRibbon === "review" && (
                  <>
                    <RibbonGroup label="审阅状态">
                      <div className="ed-rb-stack">
                        <span className={"ed-rb-review-state" + (tabState === "pending_diff" ? " pending" : "")}>
                          待裁决修改：{tabState === "pending_diff" ? "有" : "无"}
                        </span>
                        <span className="ed-rb-note">裁决在右侧代理面板处理；此处只做定位与统计。</span>
                      </div>
                    </RibbonGroup>
                    <RibbonGroup label="审阅 / 导航">
                      {reviewMenus}
                      {onOpenQualityCheck && (
                        <TbBtn title="运行文档 8 项结构与排版质检" onClick={onOpenQualityCheck}>
                          文档质检
                        </TbBtn>
                      )}
                      {onOpenCommentsPanel && (
                        <TbBtn title="打开文档批注侧边面板" onClick={onOpenCommentsPanel}>
                          批注
                        </TbBtn>
                      )}
                    </RibbonGroup>
                  </>
                )}

                {activeRibbon === "view" && (
                  <>
                    {onUpdateViewPrefs && (
                      <RibbonGroup label="视图辅助（仅本地）">
                        <div className="ed-rb-row">
                          <RibbonMedButton icon="ruler" label="标尺" title="显示水平标尺" active={Boolean(viewPrefs?.showRuler)} onClick={() => onUpdateViewPrefs({ showRuler: !viewPrefs?.showRuler })} />
                          <RibbonMedButton icon="grid" label="网格线" title="显示文档网格线" active={Boolean(viewPrefs?.showGridlines)} onClick={() => onUpdateViewPrefs({ showGridlines: !viewPrefs?.showGridlines })} />
                          <RibbonMedButton icon="marks" label="标记" title="显示段落标记 ¶" active={Boolean(viewPrefs?.showFormattingMarks)} onClick={() => onUpdateViewPrefs({ showFormattingMarks: !viewPrefs?.showFormattingMarks })} />
                          <RibbonMedButton icon="moon" label="深色纸张" title="深色纸张模式" active={Boolean(viewPrefs?.darkPage)} onClick={() => onUpdateViewPrefs({ darkPage: !viewPrefs?.darkPage })} />
                        </div>
                      </RibbonGroup>
                    )}
                    {contentWidthControls}
                    {htmlPreview && <RibbonGroup label="HTML 预览">
                      <div className="ed-rb-row">
                        <TbBtn title={htmlPreview.running ? "停止预览" : "恢复预览"} onClick={htmlPreview.toggleRunning}>
                          {htmlPreview.running ? "停止预览" : "恢复预览"}
                        </TbBtn>
                        <TbBtn title="重新加载 HTML 预览" onClick={htmlPreview.reload}>重新加载</TbBtn>
                      </div>
                    </RibbonGroup>}
                    <RibbonGroup label="画布">
                      <div className="ed-rb-row">
                        {onFitWidth && <TbBtn title="适应页面宽度" onClick={onFitWidth}>适应宽度</TbBtn>}
                        {onToggleFocusMode && (
                          <TbBtn
                            title={focusMode ? "退出专注模式 (Esc)" : "进入专注写作模式（隐藏干扰面板）"}
                            active={focusMode}
                            onClick={onToggleFocusMode}
                          >
                            {focusMode ? "退出专注" : "专注模式"}
                          </TbBtn>
                        )}
                        {sourceFormat && onToggleSourceView && (
                          <TbBtn title={`切换到 ${sourceFormat} 源码视图`} active={sourceView} onClick={onToggleSourceView}>
                            {sourceView ? "富文本" : "源码"}
                          </TbBtn>
                        )}
                        {pageNavMenu}
                      </div>
                    </RibbonGroup>
                  </>
                )}
              </div>
              <button
                type="button"
                className="ed-rb-scroll-btn ed-rb-scroll-btn-next"
                title="向右滚动工具栏"
                aria-label="向右滚动工具栏"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => scrollRibbon(240)}
              >
                ›
              </button>
              <button
                type="button"
                className={"ed-rb-pin" + (ribbonPinned ? " active" : "")}
                title={ribbonPinned ? "取消固定工具栏" : "固定工具栏"}
                aria-label={ribbonPinned ? "取消固定工具栏" : "固定工具栏"}
                aria-pressed={ribbonPinned}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setRibbonPinned((value) => !value)}
              >
                <ToolIcon name="pin" />
              </button>
            </>
          )}
        </div>
      )}

      {colorPop && (
        <div
          className="ed-rb-color-pop"
          style={{ left: colorPop.left, top: colorPop.top }}
          role="group"
          aria-label={colorPop.kind === "font" ? "字体颜色" : "突出显示 / 背景色"}
        >
          <div className="ed-rb-color-title">{colorPop.kind === "font" ? "字体颜色" : "突出显示 / 背景色"}</div>
          <div className="ed-rb-color-grid">
            {(colorPop.kind === "font" ? THEME_COLOR_SWATCHES : HIGHLIGHT_SWATCHES).map((swatch) => (
              <button
                key={swatch.hex}
                type="button"
                className="ed-rb-color-swatch"
                title={swatch.label}
                aria-label={swatch.label}
                style={{ backgroundColor: swatch.hex }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => (colorPop.kind === "font" ? applyTextColor(swatch.hex) : applyHighlight(swatch.hex))}
              />
            ))}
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
            {colorPop.kind === "highlight" && (
              <button
                type="button"
                className="ed-rb-color-swatch ed-rb-color-none"
                title="无填充"
                aria-label="无填充"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyHighlight(null)}
              >
                无
              </button>
            )}
          </div>
          <div className="ed-rb-color-note">应用到选中文字；不改变段落结构。</div>
        </div>
      )}
      {/* 函数图像对话框必须脱离 RibbonMenu 的 details/panel，否则 fixed 浮层会被菜单面板裁切/限宽。 */}
      <FunctionPlotDialog
        open={showFunctionPlot}
        onClose={() => setShowFunctionPlot(false)}
        onInsert={insertFunctionPlot}
      />
    </div>
  );
}
