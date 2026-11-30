import { useEffect, useRef, useState } from "react";
import type {
  PptxOp,
  PptxReviewCard,
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";
import { ToolIcon, type ToolIconName } from "../editorToolbarIcons";
import { ZOOM, formatZoom } from "../zoom";
import type {
  PptxContextTab,
  PptxLeftRailMode,
  PptxRibbonTab,
  PptxRightDrawerMode,
} from "./types";

const EMU_PER_CM = 360_000;

const MAIN_TABS: Array<{ id: PptxRibbonTab; label: string }> = [
  { id: "home", label: "开始" },
  { id: "insert", label: "插入" },
  { id: "design", label: "设计" },
  { id: "transitions", label: "动效" },
  { id: "slideshow", label: "放映" },
  { id: "review", label: "审阅" },
  { id: "view", label: "视图" },
];

const THEME_PRESETS = [
  { id: "navy", name: "商务深蓝", accent: "#1E3A8A", bg: "#F8FAFC", title: "#0F172A" },
  { id: "emerald", name: "翡翠科技", accent: "#059669", bg: "#F0FDF4", title: "#064E3B" },
  { id: "terracotta", name: "暖陶赤褐", accent: "#B45309", bg: "#FFFBEB", title: "#451A03" },
  { id: "violet", name: "优雅紫韵", accent: "#6D28D9", bg: "#F5F3FF", title: "#2E1065" },
  { id: "slate", name: "极简深空", accent: "#38BDF8", bg: "#0F172A", title: "#F8FAFC" },
  { id: "academic", name: "学术纸白", accent: "#334155", bg: "#FFFFFF", title: "#0F172A" },
];

const COLOR_VARIANTS = [
  { id: "blue", name: "经典商务蓝", hex: "#2563EB" },
  { id: "rust", name: "Binder 暖锈红", hex: "#C24A2A" },
  { id: "teal", name: "青松翡翠绿", hex: "#0F766E" },
  { id: "amber", name: "暖金琥珀", hex: "#D97706" },
  { id: "indigo", name: "深邃靛紫", hex: "#4F46E5" },
  { id: "graphite", name: "石墨深灰", hex: "#334155" },
];

const PALETTE_SWATCHES = [
  // Row 1: 主题商务色
  "#0F172A", "#334155", "#64748B", "#CBD5E1", "#FFFFFF",
  "#1E3A8A", "#2563EB", "#0284C7", "#0F766E", "#059669",
  // Row 2: 强调与暖色系
  "#C24A2A", "#DC2626", "#EA580C", "#D97706", "#CA8A04",
  "#65A30D", "#7C3AED", "#9333EA", "#DB2777", "#FEF3C7",
];

const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 48, 60, 72, 96];

const FONT_FAMILY_PRESETS = [
  { label: "微软雅黑", value: "Microsoft YaHei" },
  { label: "苹方", value: "PingFang SC" },
  { label: "思源黑体", value: "Source Han Sans SC" },
  { label: "宋体", value: "SimSun" },
  { label: "楷体", value: "KaiTi" },
  { label: "Calibri", value: "Calibri" },
  { label: "Arial", value: "Arial" },
  { label: "Roboto", value: "Roboto" },
];

const LINE_SPACING_PRESETS = [
  { label: "1.0 倍", value: 1.0 },
  { label: "1.15 倍", value: 1.15 },
  { label: "1.5 倍", value: 1.5 },
  { label: "2.0 倍", value: 2.0 },
];

const STROKE_WIDTH_PRESETS = [0.5, 1, 1.5, 2.25, 3, 4.5, 6];

type PptxShapePreset =
  | "rect"
  | "roundRect"
  | "ellipse"
  | "triangle"
  | "rtTriangle"
  | "diamond"
  | "pentagon"
  | "hexagon"
  | "star5"
  | "rightArrow"
  | "leftArrow"
  | "upArrow"
  | "downArrow"
  | "leftRightArrow"
  | "line"
  | "flowChartProcess"
  | "flowChartDecision"
  | "flowChartTerminator"
  | "wedgeRoundRectCallout"
  | "cloud"
  | "heart"
  | "plus"
  | "chevron"
  | "homePlate";

const SHAPE_GALLERY_GROUPS: Array<{
  group: string;
  items: Array<{ preset: PptxShapePreset; label: string; fill: string }>;
}> = [
  {
    group: "基础几何",
    items: [
      { preset: "rect", label: "直角矩形", fill: "#2563EB" },
      { preset: "roundRect", label: "圆角矩形", fill: "#0F766E" },
      { preset: "ellipse", label: "椭圆/圆", fill: "#0284C7" },
      { preset: "triangle", label: "等腰三角形", fill: "#4F46E5" },
      { preset: "rtTriangle", label: "直角三角形", fill: "#6366F1" },
      { preset: "diamond", label: "菱形", fill: "#7C3AED" },
      { preset: "pentagon", label: "五边形", fill: "#0D9488" },
      { preset: "hexagon", label: "六边形", fill: "#0891B2" },
    ],
  },
  {
    group: "箭头与线条",
    items: [
      { preset: "rightArrow", label: "右箭头", fill: "#D97706" },
      { preset: "leftArrow", label: "左箭头", fill: "#EA580C" },
      { preset: "upArrow", label: "上箭头", fill: "#059669" },
      { preset: "downArrow", label: "下箭头", fill: "#DC2626" },
      { preset: "leftRightArrow", label: "双向箭头", fill: "#2563EB" },
      { preset: "line", label: "直线", fill: "#475569" },
    ],
  },
  {
    group: "流程图",
    items: [
      { preset: "flowChartProcess", label: "流程步骤", fill: "#1D4ED8" },
      { preset: "flowChartDecision", label: "条件判断", fill: "#B45309" },
      { preset: "flowChartTerminator", label: "起止端", fill: "#0F766E" },
      { preset: "chevron", label: "燕尾流程", fill: "#4338CA" },
      { preset: "homePlate", label: "五边箭牌", fill: "#0369A1" },
    ],
  },
  {
    group: "标注与星形",
    items: [
      { preset: "star5", label: "五角星", fill: "#CA8A04" },
      { preset: "wedgeRoundRectCallout", label: "圆角标注", fill: "#C24A2A" },
      { preset: "cloud", label: "云朵标注", fill: "#0284C7" },
      { preset: "heart", label: "心形", fill: "#DB2777" },
      { preset: "plus", label: "加号", fill: "#16A34A" },
    ],
  },
];

const TRANSITION_EFFECTS: Array<{
  id: "none" | "fade" | "push" | "wipe" | "cut" | "cover";
  label: string;
}> = [
  { id: "none", label: "无切换" },
  { id: "fade", label: "淡入淡出" },
  { id: "push", label: "推入" },
  { id: "wipe", label: "擦除" },
  { id: "cut", label: "切出" },
  { id: "cover", label: "覆盖" },
];

const QUICK_SHAPES: Array<{
  preset: "rect" | "roundRect" | "ellipse" | "rightArrow" | "line";
  label: string;
  fill: string;
}> = [
  { preset: "rect", label: "直角矩形", fill: "#2563EB" },
  { preset: "roundRect", label: "圆角矩形", fill: "#0F766E" },
  { preset: "ellipse", label: "椭圆/圆", fill: "#0284C7" },
  { preset: "rightArrow", label: "右箭头", fill: "#D97706" },
  { preset: "line", label: "直线", fill: "#475569" },
];

export function detectContextTab(obj: SlideObjectProjection | null): PptxContextTab | null {
  if (!obj) return null;
  if (obj.refId.kind === "picture") return "picture_format";
  if (obj.refId.kind === "table") return "table_design";
  if (obj.refId.kind === "chart") return "chart_design";
  if (obj.capabilities.includes("edit_text") || obj.capabilities.includes("move_resize")) {
    return "shape_format";
  }
  return null;
}

const CONTEXT_LABELS: Record<PptxContextTab, string> = {
  shape_format: "形状格式",
  picture_format: "图片格式",
  table_design: "表格",
  chart_design: "图表工具",
};

function RibbonGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ed-rb-group">
      <div className="ed-rb-group-body">{children}</div>
      <div className="ed-rb-group-label">{label}</div>
    </div>
  );
}

/** 复用 DOCX .ed-rb-menu / .ed-rb-menu-panel 毛玻璃色板（零裸露原生 <input type="color">）。 */
function PptxColorPaletteMenu({
  icon,
  title,
  label,
  color,
  disabled,
  clearLabel,
  onSelectColor,
  onClear,
  testId,
}: {
  icon: ToolIconName;
  title: string;
  label?: string;
  color: string;
  disabled?: boolean;
  clearLabel?: string;
  onSelectColor: (hex: string) => void;
  onClear?: () => void;
  testId?: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);

  const handleToggle = () => {
    const el = detailsRef.current;
    if (!el?.open) return;
    const rect = el.getBoundingClientRect();
    setAnchor({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 236)),
      top: rect.bottom + 4,
    });
  };

  const close = () => {
    if (detailsRef.current) detailsRef.current.open = false;
  };

  return (
    <details
      ref={detailsRef}
      className="ed-rb-menu"
      onToggle={handleToggle}
      style={disabled ? { opacity: 0.4, pointerEvents: "none" } : undefined}
    >
      <summary
        title={title}
        aria-label={title}
        data-testid={testId}
        onMouseDown={(e) => e.preventDefault()}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "3px",
          height: "24px",
          padding: label ? "0 6px" : "0 4px",
        }}
      >
        <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: "1px" }}>
          <ToolIcon name={icon} size={14} />
          <span
            style={{
              width: "14px",
              height: "2.5px",
              borderRadius: "1px",
              background: color,
              display: "block",
            }}
          />
        </span>
        {label && <span style={{ fontSize: "11px" }}>{label}</span>}
        <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
      </summary>
      <div
        className="ed-rb-menu-panel"
        style={
          anchor
            ? {
                left: anchor.left,
                top: anchor.top,
                flexDirection: "column",
                alignItems: "stretch",
                width: "216px",
                gap: "6px",
              }
            : { flexDirection: "column", alignItems: "stretch", width: "216px", gap: "6px" }
        }
        role="group"
        aria-label={title}
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(10, 18px)", gap: "3px" }}>
          {PALETTE_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              title={hex}
              aria-label={`${title} ${hex}`}
              onClick={() => {
                onSelectColor(hex);
                close();
              }}
              style={{
                width: "18px",
                height: "18px",
                padding: 0,
                borderRadius: "3px",
                border:
                  hex.toUpperCase() === color.toUpperCase()
                    ? "1.5px solid var(--rust, #C24A2A)"
                    : "0.5px solid var(--rule, #cbd5e1)",
                background: hex,
                cursor: "pointer",
              }}
            />
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
          {clearLabel && onClear ? (
            <button
              type="button"
              className="ed-tb-btn"
              onClick={() => {
                onClear();
                close();
              }}
            >
              {clearLabel}
            </button>
          ) : (
            <span />
          )}
          <label
            className="ed-tb-btn"
            style={{ display: "inline-flex", alignItems: "center", gap: "4px", cursor: "pointer" }}
          >
            <span>自定义</span>
            <input
              type="color"
              aria-label={`${title}自定义取色`}
              defaultValue={color}
              onChange={(e) => {
                onSelectColor(e.target.value);
                close();
              }}
              style={{ width: "14px", height: "14px", padding: 0, border: "none", background: "transparent" }}
            />
          </label>
        </div>
      </div>
    </details>
  );
}

/** 复用 DOCX 风格毛玻璃字号下拉组合框（兼顾手输/测试 change 与预设点选，淘汰原生 <select>）。 */
function PptxFontSizeCombo({
  valuePt,
  disabled,
  onCommitPt,
}: {
  valuePt: number;
  disabled?: boolean;
  onCommitPt: (pt: number) => void;
}) {
  const [draft, setDraft] = useState(String(valuePt));
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    setDraft(String(valuePt));
  }, [valuePt]);

  const handleToggle = () => {
    const el = detailsRef.current;
    if (!el?.open) return;
    const rect = el.getBoundingClientRect();
    setAnchor({ left: Math.max(8, rect.left - 34), top: rect.bottom + 4 });
  };

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        height: "24px",
        borderRadius: "4px",
        border: "0.5px solid var(--rule, #d1d5db)",
        background: "var(--bg-card, #ffffff)",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <input
        type="text"
        inputMode="numeric"
        aria-label="字号"
        data-testid="pptx-style-fontsize-select"
        value={draft}
        disabled={disabled}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          const pt = Number(raw);
          if (Number.isFinite(pt) && pt >= 6 && pt <= 200) {
            onCommitPt(pt);
          }
        }}
        style={{
          width: "36px",
          height: "22px",
          border: "none",
          outline: "none",
          background: "transparent",
          textAlign: "center",
          fontSize: "11.5px",
          color: "var(--ink, #1e293b)",
          padding: "0 2px",
        }}
      />
      <details ref={detailsRef} className="ed-rb-menu" onToggle={handleToggle}>
        <summary
          title="选择预设字号"
          aria-label="选择预设字号"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            height: "22px",
            width: "18px",
            padding: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: disabled ? "none" : "auto",
          }}
        >
          <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
        </summary>
        <div
          className="ed-rb-menu-panel"
          style={
            anchor
              ? { left: anchor.left, top: anchor.top, width: "136px", gap: "2px" }
              : { width: "136px", gap: "2px" }
          }
          role="listbox"
          aria-label="字号列表"
        >
          {FONT_SIZE_PRESETS.map((pt) => (
            <button
              key={pt}
              type="button"
              className={`ed-tb-btn${pt === valuePt ? " active" : ""}`}
              style={{ minWidth: "38px", justifyContent: "center" }}
              onClick={() => {
                setDraft(String(pt));
                onCommitPt(pt);
                if (detailsRef.current) detailsRef.current.open = false;
              }}
            >
              {pt}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}

/**
 * BPptx 专业功能区（对齐 A-ED-X-R-14 · 方案 C 卡片分组精工 Ribbon）：
 * - 32px 极简顶栏 Chrome（对齐 DOCX .ed-rb-top：保存/导出/打印/本地打开 + 7 常驻 & 4 暖锈红动态上下文标签 + 右侧放映/备注/图层/属性/折叠图钉）
 * - 84px 暖纸托盘（--bg-page）+ 独立纯白分组卡片（.ed-rb-group）+ 毛玻璃下拉与色板
 */
export function PptxRibbon({
  fileName,
  activeTab,
  onSelectTab,
  contextTab,
  isDirty,
  saving,
  undoDepth,
  redoDepth,
  slideIndex,
  slideCount,
  activeProjSlide,
  slideSize = { cx: 12_192_000, cy: 6_858_000 },
  selectedObj,
  zoom,
  leftRailMode,
  rightDrawerMode,
  notesOpen,
  showRulers = false,
  showGrid = false,
  defaultPresenterMode = false,
  pendingReviewCount,
  onSave,
  onUndo,
  onRedo,
  onCommitOps,
  onMoveSlide,
  onClearSelection,
  onStartSlideshow,
  onToggleDefaultPresenterMode,
  onResolveActiveCard,
  onZoomChange,
  onLeftRailModeChange,
  onRightDrawerModeChange,
  onToggleNotes,
  onToggleRulers,
  onToggleGrid,
  onOpenFindReplace,
  onOpenChartDataModal,
  onPrint,
  onOpenExternal,
}: {
  fileName: string;
  activeTab: PptxRibbonTab | PptxContextTab;
  onSelectTab: (tab: PptxRibbonTab | PptxContextTab) => void;
  contextTab: PptxContextTab | null;
  isDirty: boolean;
  saving: boolean;
  undoDepth: number;
  redoDepth: number;
  slideIndex: number;
  slideCount: number;
  activeProjSlide: SlideProjection | null;
  slideSize?: { cx: number; cy: number };
  selectedObj: SlideObjectProjection | null;
  zoom: number;
  leftRailMode: PptxLeftRailMode;
  rightDrawerMode: PptxRightDrawerMode;
  notesOpen: boolean;
  showRulers?: boolean;
  showGrid?: boolean;
  defaultPresenterMode?: boolean;
  pendingReviewCount: number;
  reviewCards?: PptxReviewCard[];
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCommitOps: (ops: PptxOp[]) => void;
  onMoveSlide: (delta: -1 | 1) => void;
  onClearSelection: () => void;
  onStartSlideshow: (fromStart: boolean) => void;
  onToggleDefaultPresenterMode?: () => void;
  onResolveActiveCard?: (decision: "accept" | "reject") => void;
  onZoomChange: (next: number) => void;
  onLeftRailModeChange: (mode: PptxLeftRailMode) => void;
  onRightDrawerModeChange: (mode: PptxRightDrawerMode) => void;
  onToggleNotes: () => void;
  onToggleRulers?: () => void;
  onToggleGrid?: () => void;
  onOpenFindReplace?: () => void;
  onOpenChartDataModal?: () => void;
  onPrint?: () => void;
  onOpenExternal?: () => Promise<{ ok: boolean; message?: string }>;
}) {
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [hoverGrid, setHoverGrid] = useState<{ r: number; c: number }>({ r: 3, c: 4 });
  const [ribbonCollapsed, setRibbonCollapsed] = useState(false);
  const [localOpenState, setLocalOpenState] = useState<"idle" | "opening" | "done" | "error">("idle");
  const [localOpenMessage, setLocalOpenMessage] = useState("");
  const [currentFontFamily, setCurrentFontFamily] = useState("微软雅黑");
  const [currentFontSizePt, setCurrentFontSizePt] = useState(18);
  const [currentTextColor, setCurrentTextColor] = useState("#1E293B");
  const [currentBgColor, setCurrentBgColor] = useState("#FFFFFF");
  const [currentShapeFill, setCurrentShapeFill] = useState("#2563EB");
  const [currentShapeStroke, setCurrentShapeStroke] = useState("#1E40AF");
  const [currentStrokeWidthPt, setCurrentStrokeWidthPt] = useState(1.5);
  const [selectedTransition, setSelectedTransition] = useState<
    "none" | "fade" | "push" | "wipe" | "cut" | "cover"
  >("fade");
  const [transitionSpeed, setTransitionSpeed] = useState<"slow" | "med" | "fast">("med");

  const exportMenuRef = useRef<HTMLDetailsElement | null>(null);
  const fontFamilyMenuRef = useRef<HTMLDetailsElement | null>(null);
  const lineSpacingMenuRef = useRef<HTMLDetailsElement | null>(null);
  const vAlignMenuRef = useRef<HTMLDetailsElement | null>(null);
  const shapeGalleryMenuRef = useRef<HTMLDetailsElement | null>(null);
  const slideSizeMenuRef = useRef<HTMLDetailsElement | null>(null);
  const variantMenuRef = useRef<HTMLDetailsElement | null>(null);
  const speedMenuRef = useRef<HTMLDetailsElement | null>(null);
  const strokeWidthMenuRef = useRef<HTMLDetailsElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const [slideHiddenState, setSlideHiddenState] = useState(false);
  const [tableFirstRow, setTableFirstRow] = useState(true);
  const [tableBandRow, setTableBandRow] = useState(true);

  // 保留 undo/redo 签名兼容（快捷键 ⌘Z / ⇧⌘Z 由 PptxEditor 处理）
  void undoDepth;
  void redoDepth;
  void onUndo;
  void onRedo;

  const handleOpenExternal = async () => {
    if (!onOpenExternal || localOpenState === "opening") return;
    setLocalOpenState("opening");
    setLocalOpenMessage("");
    const res = await onOpenExternal();
    setLocalOpenState(res.ok ? "done" : "error");
    setLocalOpenMessage(res.message ?? (res.ok ? "已在本地打开" : "本地打开失败"));
    window.setTimeout(() => {
      setLocalOpenState("idle");
      setLocalOpenMessage("");
    }, 3200);
  };

  const handleLocalImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeProjSlide) return;
    const ext = file.name.split(".").pop()?.toLowerCase() || "png";
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      onCommitOps([
        {
          kind: "insert_picture",
          slidePart: activeProjSlide.slidePart,
          imageBase64: dataUrl,
          mediaExt: ext,
          x: 1_500_000,
          y: 1_400_000,
          cx: 4_572_000,
          cy: 3_048_000,
        },
      ]);
    };
    reader.readAsDataURL(file);
  };

  const stepFontSize = (delta: number) => {
    if (!selectedObj?.capabilities.includes("edit_text")) return;
    const next = Math.max(8, Math.min(144, currentFontSizePt + delta));
    setCurrentFontSizePt(next);
    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, fontSizePt: next }]);
  };

  const centerObject = (axis: "h" | "v") => {
    if (!selectedObj) return;
    const x = axis === "h" ? Math.round((slideSize.cx - selectedObj.cx) / 2) : selectedObj.x;
    const y = axis === "v" ? Math.round((slideSize.cy - selectedObj.cy) / 2) : selectedObj.y;
    onCommitOps([
      {
        kind: "set_geometry",
        target: selectedObj.refId,
        x,
        y,
        cx: selectedObj.cx,
        cy: selectedObj.cy,
        rot: selectedObj.rot,
      },
    ]);
  };

  const rotateObject90 = () => {
    if (!selectedObj) return;
    const nextRot = ((selectedObj.rot ?? 0) + 90 * 60_000) % (360 * 60_000);
    onCommitOps([
      {
        kind: "set_geometry",
        target: selectedObj.refId,
        x: selectedObj.x,
        y: selectedObj.y,
        cx: selectedObj.cx,
        cy: selectedObj.cy,
        rot: nextRot,
      },
    ]);
  };

  const commitGeometryCm = (field: "cx" | "cy" | "rotDeg", raw: string) => {
    if (!selectedObj) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    if (field === "cx" && val > 0.2) {
      onCommitOps([
        {
          kind: "set_geometry",
          target: selectedObj.refId,
          x: selectedObj.x,
          y: selectedObj.y,
          cx: Math.round(val * EMU_PER_CM),
          cy: selectedObj.cy,
          rot: selectedObj.rot,
        },
      ]);
    } else if (field === "cy" && val > 0.2) {
      onCommitOps([
        {
          kind: "set_geometry",
          target: selectedObj.refId,
          x: selectedObj.x,
          y: selectedObj.y,
          cx: selectedObj.cx,
          cy: Math.round(val * EMU_PER_CM),
          rot: selectedObj.rot,
        },
      ]);
    } else if (field === "rotDeg") {
      onCommitOps([
        {
          kind: "set_geometry",
          target: selectedObj.refId,
          x: selectedObj.x,
          y: selectedObj.y,
          cx: selectedObj.cx,
          cy: selectedObj.cy,
          rot: Math.round((((val % 360) + 360) % 360) * 60_000),
        },
      ]);
    }
  };

  const objWidthCm = selectedObj ? (selectedObj.cx / EMU_PER_CM).toFixed(1) : "0.0";
  const objHeightCm = selectedObj ? (selectedObj.cy / EMU_PER_CM).toFixed(1) : "0.0";
  const objRotDeg = selectedObj ? Math.round((selectedObj.rot ?? 0) / 60_000) : 0;

  return (
    <div
      className="ed-toolbar ed-rb pptx-ribbon"
      role="toolbar"
      aria-label="演示文稿专业功能区"
      data-testid="pptx-ribbon"
    >
      {/* Row 1: 32px Minimal Top Chrome (exact visual parity with DOCX EditorToolbar .ed-rb-top) */}
      <div className="ed-rb-top">
        <div className="ed-rb-quick" aria-label="演示文稿工具" style={{ overflow: "visible" }}>
          <button
            type="button"
            className="ed-rb-icon-btn"
            data-testid="pptx-save-btn"
            disabled={saving}
            onClick={onSave}
            aria-label="保存 BPptx 草稿 (⌘S)"
            title="保存 BPptx 草稿 (⌘S)"
          >
            <ToolIcon name="save" size={15} />
          </button>

          <details ref={exportMenuRef} className="ed-rb-menu">
            <summary
              data-testid="pptx-export-btn"
              title="导出演示文稿"
              aria-label="导出演示文稿"
              onMouseDown={(event) => event.preventDefault()}
            >
              <ToolIcon name="export" size={15} />
              <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
            </summary>
            <div className="ed-rb-menu-panel" role="group" aria-label="导出演示文稿">
              <button
                type="button"
                className="ed-tb-btn"
                title="输出 PDF（系统打印）"
                onClick={() => {
                  if (exportMenuRef.current) exportMenuRef.current.open = false;
                  onPrint?.();
                }}
              >
                输出 PDF
              </button>
              {onOpenExternal && (
                <button
                  type="button"
                  className="ed-tb-btn"
                  title="在本地演示工具中打开"
                  onClick={() => {
                    if (exportMenuRef.current) exportMenuRef.current.open = false;
                    void handleOpenExternal();
                  }}
                >
                  本地应用打开
                </button>
              )}
            </div>
          </details>

          <button
            type="button"
            className="ed-rb-icon-btn"
            data-testid="pptx-print-btn"
            onClick={() => onPrint?.()}
            aria-label="打印 / 输出 PDF"
            title="打印 / 输出 PDF (⌘P)"
          >
            <ToolIcon name="print" size={15} />
          </button>

          {onOpenExternal && (
            <button
              type="button"
              className="ed-rb-icon-btn"
              data-testid="pptx-open-external-btn"
              disabled={localOpenState === "opening"}
              onClick={() => void handleOpenExternal()}
              aria-label="本地打开"
              title="本地打开（PowerPoint / WPS / Keynote）"
            >
              <ToolIcon name="openExternal" size={15} />
            </button>
          )}

          {saving ? (
            <span className="ed-rb-save-state" role="status">
              正在保存
            </span>
          ) : isDirty ? (
            <span className="ed-rb-save-state" role="status" title={fileName}>
              未保存
            </span>
          ) : null}

          {localOpenMessage && (
            <span
              className={`ed-rb-save-state ${localOpenState === "error" ? "error" : "saved"}`}
              role="status"
            >
              {localOpenMessage}
            </span>
          )}
        </div>

        <div className="ed-rb-tabs" role="tablist" aria-label="演示文稿功能区标签">
          {MAIN_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              data-testid={`pptx-ribbon-tab-${t.id}`}
              className={`ed-rb-tab${activeTab === t.id ? " active" : ""}`}
              onClick={() => {
                onSelectTab(t.id);
                if (ribbonCollapsed) setRibbonCollapsed(false);
              }}
            >
              {t.label}
              {t.id === "review" && pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ""}
            </button>
          ))}
          {contextTab && (
            <button
              key={contextTab}
              type="button"
              role="tab"
              aria-selected={activeTab === contextTab}
              data-testid={`pptx-ribbon-tab-${contextTab}`}
              className={`ed-rb-tab contextual${activeTab === contextTab ? " active" : ""}`}
              onClick={() => {
                onSelectTab(contextTab);
                if (ribbonCollapsed) setRibbonCollapsed(false);
              }}
            >
              ✦ {CONTEXT_LABELS[contextTab]}
            </button>
          )}
        </div>

        <div className="ed-rb-top-right" style={{ gap: "3px", flexShrink: 0 }}>
          <button
            type="button"
            className="ed-rb-med"
            data-testid="pptx-slideshow-btn"
            disabled={slideCount === 0}
            onClick={() => onStartSlideshow(false)}
            title="从当前页全屏放映"
          >
            <ToolIcon name="play" size={13} />
            <span>放映</span>
          </button>
          <span className="ed-rb-quick-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ed-rb-icon-btn${notesOpen ? " active" : ""}`}
            data-testid="pptx-toggle-notes-btn"
            aria-pressed={notesOpen}
            aria-label="演讲者备注抽屉"
            title="展开或收起演讲者备注抽屉"
            onClick={onToggleNotes}
          >
            <ToolIcon name="notes" size={15} />
          </button>
          <button
            type="button"
            className={`ed-rb-icon-btn${rightDrawerMode === "layers" ? " active" : ""}`}
            data-testid="pptx-toggle-layers-btn"
            aria-pressed={rightDrawerMode === "layers"}
            aria-label="图层与选择窗格"
            title="图层 / 选择窗格"
            onClick={() =>
              onRightDrawerModeChange(rightDrawerMode === "layers" ? "closed" : "layers")
            }
          >
            <ToolIcon name="layers" size={15} />
          </button>
          <button
            type="button"
            className={`ed-rb-icon-btn${rightDrawerMode === "properties" ? " active" : ""}`}
            data-testid="pptx-toggle-inspector-btn"
            aria-pressed={rightDrawerMode === "properties"}
            aria-label="右侧属性检查器"
            title="展开或收起右侧属性检查器"
            onClick={() =>
              onRightDrawerModeChange(rightDrawerMode === "properties" ? "closed" : "properties")
            }
          >
            <ToolIcon name="stats" size={15} />
          </button>
          <button
            type="button"
            className={`ed-rb-icon-btn${!ribbonCollapsed ? " active" : ""}`}
            data-testid="pptx-ribbon-pin-btn"
            aria-pressed={!ribbonCollapsed}
            aria-label={ribbonCollapsed ? "展开功能区" : "折叠功能区"}
            title={ribbonCollapsed ? "展开功能区" : "折叠功能区"}
            onClick={() => setRibbonCollapsed((v) => !v)}
          >
            <ToolIcon name="pin" size={14} />
          </button>
        </div>
      </div>

      {/* Row 2: 84px Warm-Paper Tray + White Card Groups (Scheme C, exact DOCX parity) */}
      {!ribbonCollapsed && (
        <div className="ed-rb-scroll" style={{ background: "var(--bg-page)" }}>
          {activeTab === "home" && (
            <>
              <RibbonGroup label="幻灯片">
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-add-slide-btn"
                  title="在当前页后新建空白幻灯片"
                  onClick={() =>
                    onCommitOps([
                      { kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart },
                    ])
                  }
                >
                  <ToolIcon name="slideNew" size={20} />
                  <span>新建页</span>
                </button>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-dup-slide-btn"
                    disabled={!activeProjSlide}
                    onClick={() =>
                      activeProjSlide &&
                      onCommitOps([
                        { kind: "duplicate_slide", slidePart: activeProjSlide.slidePart },
                      ])
                    }
                  >
                    <ToolIcon name="slideDuplicate" size={14} />
                    <span>复制页</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-del-slide-btn"
                    disabled={!activeProjSlide || slideCount <= 1}
                    onClick={() =>
                      activeProjSlide &&
                      onCommitOps([{ kind: "delete_slide", slidePart: activeProjSlide.slidePart }])
                    }
                  >
                    <ToolIcon name="trash" size={14} />
                    <span>删页</span>
                  </button>
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    data-testid="pptx-move-slide-up-btn"
                    aria-label="上移当前页"
                    title="上移当前页"
                    disabled={!activeProjSlide || slideIndex <= 0}
                    onClick={() => onMoveSlide(-1)}
                  >
                    <ToolIcon name="pagePrev" size={14} />
                  </button>
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    data-testid="pptx-move-slide-down-btn"
                    aria-label="下移当前页"
                    title="下移当前页"
                    disabled={!activeProjSlide || slideIndex >= slideCount - 1}
                    onClick={() => onMoveSlide(1)}
                  >
                    <ToolIcon name="pageNext" size={14} />
                  </button>
                </div>
              </RibbonGroup>

              <RibbonGroup label="字体">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row" style={{ gap: "3px" }}>
                    <details
                      ref={fontFamilyMenuRef}
                      className="ed-rb-menu"
                      style={
                        !selectedObj?.capabilities.includes("edit_text")
                          ? { opacity: 0.45, pointerEvents: "none" }
                          : undefined
                      }
                    >
                      <summary
                        title="字体"
                        aria-label="字体"
                        data-testid="pptx-font-family-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        style={{
                          height: "24px",
                          minWidth: "74px",
                          padding: "0 6px",
                          borderRadius: "4px",
                          border: "0.5px solid var(--rule, #d1d5db)",
                          background: "var(--bg-card, #ffffff)",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "4px",
                          fontSize: "11px",
                        }}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {currentFontFamily}
                        </span>
                        <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                      </summary>
                      <div
                        className="ed-rb-menu-panel"
                        style={{ flexDirection: "column", alignItems: "stretch", width: "148px" }}
                      >
                        {FONT_FAMILY_PRESETS.map((f) => (
                          <button
                            key={f.value}
                            type="button"
                            className={`ed-tb-btn${currentFontFamily === f.label ? " active" : ""}`}
                            style={{ justifyContent: "flex-start", fontFamily: f.value }}
                            onClick={() => {
                              setCurrentFontFamily(f.label);
                              if (selectedObj) {
                                onCommitOps([
                                  {
                                    kind: "set_text_style",
                                    target: selectedObj.refId,
                                    fontFamily: f.value,
                                  },
                                ]);
                              }
                              if (fontFamilyMenuRef.current) fontFamilyMenuRef.current.open = false;
                            }}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </details>
                    <PptxFontSizeCombo
                      valuePt={currentFontSizePt}
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onCommitPt={(pt) => {
                        setCurrentFontSizePt(pt);
                        if (selectedObj) {
                          onCommitOps([
                            { kind: "set_text_style", target: selectedObj.refId, fontSizePt: pt },
                          ]);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-fontsize-inc-btn"
                      aria-label="增大字号"
                      title="增大字号 (+2pt)"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() => stepFontSize(2)}
                    >
                      <ToolIcon name="fontUp" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-fontsize-dec-btn"
                      aria-label="减小字号"
                      title="减小字号 (-2pt)"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() => stepFontSize(-2)}
                    >
                      <ToolIcon name="fontDown" size={15} />
                    </button>
                  </div>
                  <div className="ed-rb-row" style={{ gap: "2px" }}>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-bold-btn"
                      aria-label="加粗"
                      title="加粗 (⌘B)"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, bold: true }])
                      }
                    >
                      <ToolIcon name="bold" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-italic-btn"
                      aria-label="斜体"
                      title="斜体 (⌘I)"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, italic: true },
                        ])
                      }
                    >
                      <ToolIcon name="italic" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-underline-btn"
                      aria-label="下划线"
                      title="下划线 (⌘U)"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, underline: true },
                        ])
                      }
                    >
                      <ToolIcon name="underline" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-strike-btn"
                      aria-label="删除线"
                      title="删除线"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, strikethrough: true },
                        ])
                      }
                    >
                      <ToolIcon name="strike" size={15} />
                    </button>
                    <PptxColorPaletteMenu
                      icon="fontColor"
                      title="文字颜色"
                      color={currentTextColor}
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      testId="pptx-style-color-input"
                      onSelectColor={(hex) => {
                        setCurrentTextColor(hex);
                        if (selectedObj) {
                          onCommitOps([
                            { kind: "set_text_style", target: selectedObj.refId, colorHex: hex },
                          ]);
                        }
                      }}
                    />
                  </div>
                </div>
              </RibbonGroup>

              <RibbonGroup label="段落">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row" style={{ gap: "2px" }}>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-bullet-btn"
                      aria-label="项目符号"
                      title="项目符号"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, bullet: "bullet" },
                        ])
                      }
                    >
                      <ToolIcon name="bullets" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-number-btn"
                      aria-label="编号列表"
                      title="编号列表"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, bullet: "number" },
                        ])
                      }
                    >
                      <ToolIcon name="numbering" size={15} />
                    </button>
                    <details
                      ref={lineSpacingMenuRef}
                      className="ed-rb-menu"
                      style={
                        !selectedObj?.capabilities.includes("edit_text")
                          ? { opacity: 0.4, pointerEvents: "none" }
                          : undefined
                      }
                    >
                      <summary
                        title="行距"
                        aria-label="行距"
                        onMouseDown={(e) => e.preventDefault()}
                        style={{ display: "inline-flex", alignItems: "center", gap: "2px", height: "24px", padding: "0 4px" }}
                      >
                        <ToolIcon name="lineSpacing" size={14} />
                        <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                      </summary>
                      <div
                        className="ed-rb-menu-panel"
                        style={{ flexDirection: "column", alignItems: "stretch", width: "92px" }}
                      >
                        {LINE_SPACING_PRESETS.map((ls) => (
                          <button
                            key={ls.value}
                            type="button"
                            className="ed-tb-btn"
                            onClick={() => {
                              if (selectedObj) {
                                onCommitOps([
                                  {
                                    kind: "set_text_style",
                                    target: selectedObj.refId,
                                    lineSpacing: ls.value,
                                  },
                                ]);
                              }
                              if (lineSpacingMenuRef.current) lineSpacingMenuRef.current.open = false;
                            }}
                          >
                            {ls.label}
                          </button>
                        ))}
                      </div>
                    </details>
                    <details
                      ref={vAlignMenuRef}
                      className="ed-rb-menu"
                      style={
                        !selectedObj?.capabilities.includes("edit_text")
                          ? { opacity: 0.4, pointerEvents: "none" }
                          : undefined
                      }
                    >
                      <summary
                        title="垂直对齐"
                        aria-label="垂直对齐"
                        onMouseDown={(e) => e.preventDefault()}
                        style={{ display: "inline-flex", alignItems: "center", gap: "2px", height: "24px", padding: "0 4px" }}
                      >
                        <ToolIcon name="vAlignMiddle" size={14} />
                        <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                      </summary>
                      <div
                        className="ed-rb-menu-panel"
                        style={{ flexDirection: "column", alignItems: "stretch", width: "96px" }}
                      >
                        {(
                          [
                            { id: "t", label: "顶端对齐" },
                            { id: "ctr", label: "垂直居中" },
                            { id: "b", label: "底端对齐" },
                          ] as const
                        ).map((va) => (
                          <button
                            key={va.id}
                            type="button"
                            className="ed-tb-btn"
                            onClick={() => {
                              if (selectedObj) {
                                onCommitOps([
                                  {
                                    kind: "set_text_style",
                                    target: selectedObj.refId,
                                    verticalAlign: va.id,
                                  },
                                ]);
                              }
                              if (vAlignMenuRef.current) vAlignMenuRef.current.open = false;
                            }}
                          >
                            {va.label}
                          </button>
                        ))}
                      </div>
                    </details>
                  </div>
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-align-left-btn"
                      aria-label="左对齐"
                      title="左对齐"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "l" }])
                      }
                    >
                      <ToolIcon name="alignLeft" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-align-ctr-btn"
                      aria-label="居中对齐"
                      title="居中对齐"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, align: "ctr" },
                        ])
                      }
                    >
                      <ToolIcon name="alignCenter" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid="pptx-style-align-right-btn"
                      aria-label="右对齐"
                      title="右对齐"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "r" }])
                      }
                    >
                      <ToolIcon name="alignRight" size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      aria-label="两端对齐"
                      title="两端对齐"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, align: "just" },
                        ])
                      }
                    >
                      <ToolIcon name="alignJustify" size={15} />
                    </button>
                  </div>
                </div>
              </RibbonGroup>

              <RibbonGroup label="绘图与排列">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, auto)",
                    gap: "2px",
                  }}
                >
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    data-testid="pptx-add-textbox-btn"
                    aria-label="插入文本框"
                    title="插入文本框"
                    disabled={!activeProjSlide}
                    onClick={() =>
                      activeProjSlide &&
                      onCommitOps([
                        {
                          kind: "insert_textbox",
                          slidePart: activeProjSlide.slidePart,
                          x: 914400,
                          y: 914400,
                          cx: 3657600,
                          cy: 731520,
                          text: "新建文本框",
                        },
                      ])
                    }
                  >
                    <ToolIcon name="textBox" size={15} />
                  </button>
                  {QUICK_SHAPES.map((s) => (
                    <button
                      key={s.preset}
                      type="button"
                      className="ed-rb-icon-btn"
                      data-testid={
                        s.preset === "roundRect"
                          ? "pptx-add-rect-btn"
                          : s.preset === "ellipse"
                            ? "pptx-add-ellipse-btn"
                            : `pptx-quick-shape-${s.preset}`
                      }
                      aria-label={`插入${s.label}`}
                      title={`插入${s.label}`}
                      disabled={!activeProjSlide}
                      onClick={() =>
                        activeProjSlide &&
                        onCommitOps([
                          {
                            kind: "insert_shape",
                            slidePart: activeProjSlide.slidePart,
                            preset: s.preset,
                            x: 1828800,
                            y: 1828800,
                            cx: 2286000,
                            cy: s.preset === "line" ? 120000 : 1143000,
                            text: s.preset === "line" ? undefined : s.label,
                            fillHex: s.fill,
                          },
                        ])
                      }
                    >
                      <span
                        style={{
                          width: s.preset === "line" ? "13px" : "11px",
                          height: s.preset === "line" ? "2px" : "11px",
                          borderRadius:
                            s.preset === "ellipse"
                              ? "50%"
                              : s.preset === "roundRect"
                                ? "3px"
                                : "1px",
                          border: s.preset === "line" ? "none" : "1.5px solid currentColor",
                          background: s.preset === "line" ? "currentColor" : "transparent",
                          display: "inline-block",
                        }}
                      />
                    </button>
                  ))}
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-zorder-front-btn"
                    disabled={!selectedObj?.capabilities.includes("z_order")}
                    onClick={() =>
                      selectedObj &&
                      onCommitOps([
                        { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                      ])
                    }
                  >
                    <ToolIcon name="bringFront" size={14} />
                    <span>置顶</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-zorder-back-btn"
                    disabled={!selectedObj?.capabilities.includes("z_order")}
                    onClick={() =>
                      selectedObj &&
                      onCommitOps([
                        { kind: "reorder_object", target: selectedObj.refId, action: "back" },
                      ])
                    }
                  >
                    <ToolIcon name="sendBack" size={14} />
                    <span>置底</span>
                  </button>
                </div>
                <div className="ed-rb-stack">
                  <PptxColorPaletteMenu
                    icon="fillColor"
                    title="快速形状填充"
                    label="填充"
                    color={currentShapeFill}
                    disabled={!selectedObj}
                    clearLabel="无填充"
                    onSelectColor={(hex) => {
                      setCurrentShapeFill(hex);
                      if (selectedObj) {
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, fillHex: hex },
                        ]);
                      }
                    }}
                    onClear={() =>
                      selectedObj &&
                      onCommitOps([
                        { kind: "set_shape_style", target: selectedObj.refId, noFill: true },
                      ])
                    }
                  />
                  <PptxColorPaletteMenu
                    icon="strokeColor"
                    title="快速形状轮廓"
                    label="轮廓"
                    color={currentShapeStroke}
                    disabled={!selectedObj}
                    clearLabel="无轮廓"
                    onSelectColor={(hex) => {
                      setCurrentShapeStroke(hex);
                      if (selectedObj) {
                        onCommitOps([
                          {
                            kind: "set_shape_style",
                            target: selectedObj.refId,
                            strokeHex: hex,
                            strokeWidthPt: currentStrokeWidthPt,
                          },
                        ]);
                      }
                    }}
                    onClear={() =>
                      selectedObj &&
                      onCommitOps([
                        { kind: "set_shape_style", target: selectedObj.refId, strokeHex: "none" },
                      ])
                    }
                  />
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    disabled={!selectedObj?.capabilities.includes("move_resize")}
                    title="相对幻灯片水平居中"
                    onClick={() => centerObject("h")}
                  >
                    <ToolIcon name="alignDistributed" size={14} />
                    <span>居中</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-delete-obj-btn"
                    disabled={!selectedObj}
                    onClick={() => {
                      if (!selectedObj) return;
                      onClearSelection();
                      onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                    }}
                  >
                    <ToolIcon name="trash" size={14} />
                    <span>删除</span>
                  </button>
                </div>
              </RibbonGroup>

              <RibbonGroup label="编辑">
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-find-replace-btn"
                  title="跨页查找与精准替换 (⌘F)"
                  onClick={() => onOpenFindReplace?.()}
                >
                  <ToolIcon name="find" size={18} />
                  <span>查找替换</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "insert" && (
            <>
              <RibbonGroup label="幻灯片">
                <button
                  type="button"
                  className="ed-rb-big"
                  title="在当前页后新建空白幻灯片"
                  onClick={() =>
                    onCommitOps([
                      { kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart },
                    ])
                  }
                >
                  <ToolIcon name="slideNew" size={20} />
                  <span>新建页</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-big"
                  disabled={!activeProjSlide}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([
                      { kind: "duplicate_slide", slidePart: activeProjSlide.slidePart },
                    ])
                  }
                >
                  <ToolIcon name="slideDuplicate" size={20} />
                  <span>复制当前页</span>
                </button>
              </RibbonGroup>

              <RibbonGroup label="表格与图片">
                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    className="ed-rb-big"
                    data-testid="pptx-insert-table-trigger"
                    disabled={!activeProjSlide}
                    onClick={() => setTablePickerOpen((v) => !v)}
                  >
                    <ToolIcon name="table" size={20} />
                    <span>表格 ▾</span>
                  </button>
                  {tablePickerOpen && activeProjSlide && (
                    <div
                      className="ed-rb-table-grid-wrap"
                      data-testid="pptx-insert-table-popover"
                      style={{
                        position: "fixed",
                        zIndex: 90,
                        marginTop: "6px",
                        padding: "10px",
                        background: "rgba(255, 255, 255, 0.96)",
                        backdropFilter: "blur(14px)",
                        border: "0.5px solid var(--rule, #cbd5e1)",
                        borderRadius: "8px",
                        boxShadow: "0 10px 28px rgba(15, 23, 42, 0.16)",
                      }}
                    >
                      <div className="ed-rb-table-grid-title" style={{ marginBottom: "6px" }}>
                        插入 {hoverGrid.r} 行 × {hoverGrid.c} 列表格
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(6, 18px)",
                          gap: "3px",
                        }}
                      >
                        {Array.from({ length: 36 }, (_, idx) => {
                          const r = Math.floor(idx / 6) + 1;
                          const c = (idx % 6) + 1;
                          const active = r <= hoverGrid.r && c <= hoverGrid.c;
                          return (
                            <button
                              key={`${r}-${c}`}
                              type="button"
                              aria-label={`插入 ${r} 行 ${c} 列表格`}
                              data-testid={`pptx-table-grid-${r}x${c}`}
                              onMouseEnter={() => setHoverGrid({ r, c })}
                              onClick={() => {
                                setTablePickerOpen(false);
                                onCommitOps([
                                  {
                                    kind: "insert_table",
                                    slidePart: activeProjSlide.slidePart,
                                    rows: r,
                                    cols: c,
                                    x: 914_400,
                                    y: 1_500_000,
                                    cx: 7_315_200,
                                    cy: Math.min(4_000_000, r * 520_000),
                                  },
                                ]);
                              }}
                              style={{
                                width: "18px",
                                height: "18px",
                                padding: 0,
                                borderRadius: "2px",
                                border: active
                                  ? "1px solid var(--rust, #b45309)"
                                  : "1px solid var(--rule, #cbd5e1)",
                                background: active
                                  ? "var(--rust-bg, rgba(180, 83, 9, 0.16))"
                                  : "#ffffff",
                                cursor: "pointer",
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  data-testid="pptx-insert-image-input"
                  onChange={handleLocalImageSelect}
                  style={{ display: "none" }}
                />
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-insert-image-btn"
                  disabled={!activeProjSlide}
                  onClick={() => imageInputRef.current?.click()}
                >
                  <ToolIcon name="image" size={20} />
                  <span>本地图片</span>
                </button>
              </RibbonGroup>

              <RibbonGroup label="插图与形状">
                <details
                  ref={shapeGalleryMenuRef}
                  className="ed-rb-menu"
                  style={!activeProjSlide ? { opacity: 0.45, pointerEvents: "none" } : undefined}
                >
                  <summary
                    className="ed-rb-big"
                    data-testid="pptx-shape-gallery-btn"
                    title="24 种 OOXML 原生矢量形状画廊"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <ToolIcon name="shapes" size={20} />
                    <span>形状 ▾</span>
                  </summary>
                  <div
                    className="ed-rb-menu-panel"
                    style={{
                      flexDirection: "column",
                      alignItems: "stretch",
                      width: "340px",
                      maxHeight: "320px",
                      overflowY: "auto",
                      gap: "8px",
                    }}
                  >
                    {SHAPE_GALLERY_GROUPS.map((grp) => (
                      <div key={grp.group}>
                        <div style={{ fontSize: "10px", color: "var(--ink-4)", marginBottom: "4px" }}>
                          {grp.group}
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "4px" }}>
                          {grp.items.map((s) => (
                            <button
                              key={s.preset}
                              type="button"
                              className="ed-tb-btn"
                              data-testid={`pptx-gallery-shape-${s.preset}`}
                              style={{ justifyContent: "flex-start", gap: "5px" }}
                              onClick={() => {
                                if (activeProjSlide) {
                                  onCommitOps([
                                    {
                                      kind: "insert_shape",
                                      slidePart: activeProjSlide.slidePart,
                                      preset: s.preset,
                                      x: 1828800,
                                      y: 1828800,
                                      cx: 2286000,
                                      cy: s.preset === "line" ? 120000 : 1143000,
                                      text: s.preset === "line" ? undefined : s.label,
                                      fillHex: s.fill,
                                    },
                                  ]);
                                }
                                if (shapeGalleryMenuRef.current) shapeGalleryMenuRef.current.open = false;
                              }}
                            >
                              <span
                                style={{
                                  width: "8px",
                                  height: "8px",
                                  borderRadius: s.preset === "ellipse" ? "50%" : "2px",
                                  background: s.fill,
                                  flexShrink: 0,
                                }}
                              />
                              <span>{s.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              </RibbonGroup>

              <RibbonGroup label="文本">
                <button
                  type="button"
                  className="ed-rb-big"
                  disabled={!activeProjSlide}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([
                      {
                        kind: "insert_textbox",
                        slidePart: activeProjSlide.slidePart,
                        x: 914400,
                        y: 914400,
                        cx: 4572000,
                        cy: 914400,
                        text: "点击输入文本",
                      },
                    ])
                  }
                >
                  <ToolIcon name="textBox" size={20} />
                  <span>文本框</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "design" && (
            <>
              <RibbonGroup label="精选主题画廊">
                <div className="ed-rb-row" style={{ gap: "6px" }}>
                  {THEME_PRESETS.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      data-testid={`pptx-theme-preset-${theme.id}`}
                      onClick={() =>
                        onCommitOps([
                          {
                            kind: "set_theme_accent_color",
                            slot: "accent1",
                            colorHex: theme.accent,
                          },
                          {
                            kind: "apply_deck_uniform_style",
                            titleColorHex: theme.title,
                            backgroundHex: theme.bg,
                          },
                        ])
                      }
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: "3px",
                        padding: "3px 5px",
                        borderRadius: "4px",
                        border: "0.5px solid var(--rule, #d1d5db)",
                        background: "var(--bg-card, #ffffff)",
                        cursor: "pointer",
                      }}
                    >
                      <span
                        style={{
                          width: "48px",
                          height: "28px",
                          borderRadius: "3px",
                          background: theme.bg,
                          border: "0.5px solid rgba(15, 23, 42, 0.12)",
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "space-between",
                          padding: "4px",
                          boxSizing: "border-box",
                        }}
                      >
                        <span
                          style={{
                            width: "26px",
                            height: "4px",
                            borderRadius: "1px",
                            background: theme.title,
                          }}
                        />
                        <span
                          style={{
                            width: "100%",
                            height: "5px",
                            borderRadius: "1px",
                            background: theme.accent,
                          }}
                        />
                      </span>
                      <span style={{ fontSize: "10px", color: "var(--ink-2, #475569)" }}>
                        {theme.name}
                      </span>
                    </button>
                  ))}
                </div>
              </RibbonGroup>

              <RibbonGroup label="变体">
                <details ref={variantMenuRef} className="ed-rb-menu">
                  <summary
                    className="ed-rb-med"
                    title="切换主题配色方案 (accent1)"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <ToolIcon name="fillColor" size={14} />
                    <span>配色方案</span>
                    <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                  </summary>
                  <div
                    className="ed-rb-menu-panel"
                    style={{ flexDirection: "column", alignItems: "stretch", width: "160px" }}
                  >
                    {COLOR_VARIANTS.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        className="ed-tb-btn"
                        style={{ justifyContent: "flex-start", gap: "6px" }}
                        onClick={() => {
                          onCommitOps([
                            { kind: "set_theme_accent_color", slot: "accent1", colorHex: v.hex },
                          ]);
                          if (variantMenuRef.current) variantMenuRef.current.open = false;
                        }}
                      >
                        <span
                          style={{
                            width: "12px",
                            height: "12px",
                            borderRadius: "3px",
                            background: v.hex,
                            display: "inline-block",
                          }}
                        />
                        <span>{v.name}</span>
                      </button>
                    ))}
                  </div>
                </details>
              </RibbonGroup>

              <RibbonGroup label="自定义">
                <details ref={slideSizeMenuRef} className="ed-rb-menu">
                  <summary
                    className="ed-rb-big"
                    data-testid="pptx-slide-size-btn"
                    title="幻灯片画布尺寸"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <ToolIcon name="paper" size={18} />
                    <span>画布尺寸</span>
                  </summary>
                  <div
                    className="ed-rb-menu-panel"
                    style={{ flexDirection: "column", alignItems: "stretch", width: "148px" }}
                  >
                    <button
                      type="button"
                      className={`ed-tb-btn${slideSize.cx > 10_000_000 ? " active" : ""}`}
                      onClick={() => {
                        onCommitOps([
                          { kind: "set_slide_size", widthEmu: 12_192_000, heightEmu: 6_858_000 },
                        ]);
                        if (slideSizeMenuRef.current) slideSizeMenuRef.current.open = false;
                      }}
                    >
                      宽屏 (16:9)
                    </button>
                    <button
                      type="button"
                      className={`ed-tb-btn${slideSize.cx <= 10_000_000 ? " active" : ""}`}
                      onClick={() => {
                        onCommitOps([
                          { kind: "set_slide_size", widthEmu: 9_144_000, heightEmu: 6_858_000 },
                        ]);
                        if (slideSizeMenuRef.current) slideSizeMenuRef.current.open = false;
                      }}
                    >
                      标准 (4:3)
                    </button>
                  </div>
                </details>
                <div className="ed-rb-stack">
                  <PptxColorPaletteMenu
                    icon="pageColor"
                    title="设置当前页背景色"
                    label="纯色背景"
                    color={currentBgColor}
                    disabled={!activeProjSlide}
                    clearLabel="清除背景"
                    testId="pptx-bg-color-input"
                    onSelectColor={(hex) => {
                      setCurrentBgColor(hex);
                      if (activeProjSlide) {
                        onCommitOps([
                          {
                            kind: "set_slide_background",
                            slidePart: activeProjSlide.slidePart,
                            colorHex: hex,
                          },
                        ]);
                      }
                    }}
                    onClear={() =>
                      activeProjSlide &&
                      onCommitOps([
                        { kind: "set_slide_background", slidePart: activeProjSlide.slidePart },
                      ])
                    }
                  />
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-bg-apply-all-btn"
                    disabled={!activeProjSlide}
                    title="将当前背景色应用到全部幻灯片"
                    onClick={() =>
                      onCommitOps([
                        { kind: "apply_deck_uniform_style", backgroundHex: currentBgColor },
                      ])
                    }
                  >
                    <ToolIcon name="pageColor" size={14} />
                    <span>应用于全部</span>
                  </button>
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "transitions" && (
            <>
              <RibbonGroup label="页面切换">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, auto)",
                    gap: "3px 4px",
                  }}
                >
                  {TRANSITION_EFFECTS.map((eff) => (
                    <button
                      key={eff.id}
                      type="button"
                      className={`ed-rb-med${selectedTransition === eff.id ? " active" : ""}`}
                      data-testid={`pptx-transition-card-${eff.id}`}
                      disabled={!activeProjSlide}
                      onClick={() => {
                        setSelectedTransition(eff.id);
                        if (activeProjSlide) {
                          onCommitOps([
                            {
                              kind: "set_slide_transition",
                              slidePart: activeProjSlide.slidePart,
                              effect: eff.id,
                              speed: transitionSpeed,
                            },
                          ]);
                        }
                      }}
                    >
                      <ToolIcon name="transition" size={13} />
                      <span>{eff.label}</span>
                    </button>
                  ))}
                </div>
              </RibbonGroup>
              <RibbonGroup label="切换选项">
                <div className="ed-rb-stack">
                  <details ref={speedMenuRef} className="ed-rb-menu">
                    <summary
                      className="ed-rb-med"
                      title="页面切换速度"
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      <span>
                        速度：{transitionSpeed === "slow" ? "慢" : transitionSpeed === "fast" ? "快" : "中"}
                      </span>
                      <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                    </summary>
                    <div
                      className="ed-rb-menu-panel"
                      style={{ flexDirection: "column", alignItems: "stretch", width: "100px" }}
                    >
                      {(
                        [
                          { id: "slow", label: "慢" },
                          { id: "med", label: "中" },
                          { id: "fast", label: "快" },
                        ] as const
                      ).map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          className={`ed-tb-btn${transitionSpeed === sp.id ? " active" : ""}`}
                          onClick={() => {
                            setTransitionSpeed(sp.id);
                            if (activeProjSlide) {
                              onCommitOps([
                                {
                                  kind: "set_slide_transition",
                                  slidePart: activeProjSlide.slidePart,
                                  effect: selectedTransition,
                                  speed: sp.id,
                                },
                              ]);
                            }
                            if (speedMenuRef.current) speedMenuRef.current.open = false;
                          }}
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>
                  </details>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-transition-apply-all-btn"
                    title="将当前选中的页面切换应用至全部幻灯片"
                    onClick={() =>
                      onCommitOps([
                        { kind: "apply_deck_uniform_style", transitionEffect: selectedTransition },
                      ])
                    }
                  >
                    <ToolIcon name="transition" size={14} />
                    <span>应用于全部</span>
                  </button>
                </div>
              </RibbonGroup>
              <RibbonGroup label="对象动画">
                <div className="ed-rb-row" style={{ gap: "4px" }}>
                  {(
                    [
                      { id: "appear", label: "出现" },
                      { id: "fade", label: "淡入" },
                      { id: "fly", label: "飞入" },
                      { id: "zoom", label: "缩放" },
                      { id: "none", label: "无动画" },
                    ] as const
                  ).map((anim) => (
                    <button
                      key={anim.id}
                      type="button"
                      className="ed-rb-med"
                      data-testid={`pptx-obj-anim-${anim.id}`}
                      disabled={!selectedObj}
                      title={selectedObj ? `为选中对象设置「${anim.label}」入场动画` : "请先选中画布上的对象"}
                      onClick={() =>
                        selectedObj &&
                        onCommitOps([
                          {
                            kind: "set_object_animation",
                            target: selectedObj.refId,
                            effect: anim.id,
                          },
                        ])
                      }
                    >
                      <ToolIcon name="sparkle" size={13} />
                      <span>{anim.label}</span>
                    </button>
                  ))}
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "slideshow" && (
            <>
              <RibbonGroup label="开始放映">
                <button
                  type="button"
                  className="ed-rb-big"
                  disabled={slideCount === 0}
                  onClick={() => onStartSlideshow(true)}
                >
                  <ToolIcon name="play" size={20} />
                  <span>从头开始</span>
                </button>
                <button
                  type="button"
                  className="ed-rb-big"
                  disabled={slideCount === 0}
                  onClick={() => onStartSlideshow(false)}
                >
                  <ToolIcon name="presenter" size={20} />
                  <span>当前页放映</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="演说设置">
                <button
                  type="button"
                  className={`ed-rb-big${defaultPresenterMode ? " active" : ""}`}
                  data-testid="pptx-default-presenter-toggle"
                  aria-pressed={defaultPresenterMode}
                  title="放映时默认进入带下一页预览、演讲者备注与计时器的演讲者视图"
                  onClick={() => onToggleDefaultPresenterMode?.()}
                >
                  <ToolIcon name="presenter" size={18} />
                  <span>默认演讲者</span>
                </button>
                <button
                  type="button"
                  className={`ed-rb-big${slideHiddenState ? " active" : ""}`}
                  data-testid="pptx-hide-slide-btn"
                  aria-pressed={slideHiddenState}
                  disabled={!activeProjSlide}
                  title="放映时跳过/隐藏当前幻灯片 (p:sld show=0)"
                  onClick={() => {
                    if (!activeProjSlide) return;
                    const next = !slideHiddenState;
                    setSlideHiddenState(next);
                    onCommitOps([
                      { kind: "set_slide_hidden", slidePart: activeProjSlide.slidePart, hidden: next },
                    ]);
                  }}
                >
                  <ToolIcon name="close" size={18} />
                  <span>{slideHiddenState ? "取消隐藏" : "隐藏此页"}</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "review" && (
            <>
              <RibbonGroup label="Binder AI 审阅">
                <div
                  className="ed-rb-big"
                  style={{ cursor: "default", minWidth: "74px" }}
                  title="当前待裁决的 AgentEdit 变更卡片数"
                >
                  <ToolIcon name="sparkle" size={18} />
                  <span>待裁决 ({pendingReviewCount})</span>
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-ribbon-accept-card-btn"
                    disabled={pendingReviewCount === 0 || !onResolveActiveCard}
                    onClick={() => onResolveActiveCard?.("accept")}
                  >
                    <ToolIcon name="sparkle" size={13} />
                    <span>接受本轮</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-ribbon-reject-card-btn"
                    disabled={pendingReviewCount === 0 || !onResolveActiveCard}
                    onClick={() => onResolveActiveCard?.("reject")}
                  >
                    <ToolIcon name="trash" size={13} />
                    <span>拒绝回滚</span>
                  </button>
                </div>
              </RibbonGroup>
              <RibbonGroup label="演讲者备注">
                <button
                  type="button"
                  className={`ed-rb-big${notesOpen ? " active" : ""}`}
                  onClick={onToggleNotes}
                >
                  <ToolIcon name="notes" size={20} />
                  <span>{notesOpen ? "收起备注" : "展开备注"}</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "view" && (
            <>
              <RibbonGroup label="演示文稿视图">
                <button
                  type="button"
                  className={`ed-rb-big${leftRailMode === "thumbnails" ? " active" : ""}`}
                  data-testid="pptx-view-thumbnails-btn"
                  aria-pressed={leftRailMode === "thumbnails"}
                  onClick={() => onLeftRailModeChange("thumbnails")}
                >
                  <ToolIcon name="pageView" size={20} />
                  <span>普通视图</span>
                </button>
                <button
                  type="button"
                  className={`ed-rb-big${leftRailMode === "outline" ? " active" : ""}`}
                  data-testid="pptx-view-outline-btn"
                  aria-pressed={leftRailMode === "outline"}
                  onClick={() => onLeftRailModeChange("outline")}
                >
                  <ToolIcon name="outline" size={20} />
                  <span>大纲视图</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="显示">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className={`ed-rb-med${showRulers ? " active" : ""}`}
                      data-testid="pptx-toggle-rulers-btn"
                      aria-pressed={showRulers}
                      onClick={() => onToggleRulers?.()}
                    >
                      <ToolIcon name="ruler" size={14} />
                      <span>标尺</span>
                    </button>
                    <button
                      type="button"
                      className={`ed-rb-med${showGrid ? " active" : ""}`}
                      data-testid="pptx-toggle-grid-btn"
                      aria-pressed={showGrid}
                      onClick={() => onToggleGrid?.()}
                    >
                      <ToolIcon name="grid" size={14} />
                      <span>网格线</span>
                    </button>
                  </div>
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className={`ed-rb-med${rightDrawerMode === "layers" ? " active" : ""}`}
                      aria-pressed={rightDrawerMode === "layers"}
                      onClick={() =>
                        onRightDrawerModeChange(rightDrawerMode === "layers" ? "closed" : "layers")
                      }
                    >
                      <ToolIcon name="layers" size={14} />
                      <span>选择窗格</span>
                    </button>
                    <button
                      type="button"
                      className={`ed-rb-med${notesOpen ? " active" : ""}`}
                      aria-pressed={notesOpen}
                      onClick={onToggleNotes}
                    >
                      <ToolIcon name="notes" size={14} />
                      <span>备注</span>
                    </button>
                  </div>
                </div>
              </RibbonGroup>
              <RibbonGroup label="缩放">
                <div className="ed-rb-seg">
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    aria-label="缩小画布"
                    title="缩小画布"
                    disabled={zoom <= ZOOM.min}
                    onClick={() => onZoomChange(zoom - ZOOM.step)}
                  >
                    <ToolIcon name="zoomOut" size={14} />
                  </button>
                  <span
                    className="ed-rb-zoom-readout"
                    onClick={() => onZoomChange(ZOOM.default)}
                    title="重置为 100%"
                    style={{
                      padding: "0 6px",
                      fontSize: "11px",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                    }}
                  >
                    {formatZoom(zoom)}
                  </span>
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    aria-label="放大画布"
                    title="放大画布"
                    disabled={zoom >= ZOOM.max}
                    onClick={() => onZoomChange(zoom + ZOOM.step)}
                  >
                    <ToolIcon name="zoomIn" size={14} />
                  </button>
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    onClick={() => onZoomChange(0.85)}
                    title="适应画布窗口"
                  >
                    <ToolIcon name="fit" size={14} />
                    <span>适应窗口</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    onClick={() => onZoomChange(ZOOM.default)}
                    title="重置 100% 显示"
                  >
                    <ToolIcon name="zoomActual" size={14} />
                    <span>100%</span>
                  </button>
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "shape_format" && selectedObj && (
            <>
              <RibbonGroup label="形状样式">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row" style={{ gap: "4px" }}>
                    <PptxColorPaletteMenu
                      icon="fillColor"
                      title="形状填充色"
                      label="填充"
                      color={currentShapeFill}
                      clearLabel="无填充"
                      testId="pptx-shape-fill-input"
                      onSelectColor={(hex) => {
                        setCurrentShapeFill(hex);
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, fillHex: hex },
                        ]);
                      }}
                      onClear={() =>
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, noFill: true },
                        ])
                      }
                    />
                    <button
                      type="button"
                      className="ed-rb-med"
                      data-testid="pptx-shape-nofill-btn"
                      onClick={() =>
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, noFill: true },
                        ])
                      }
                    >
                      <span>无填充</span>
                    </button>
                  </div>
                  <div className="ed-rb-row" style={{ gap: "4px" }}>
                    <PptxColorPaletteMenu
                      icon="strokeColor"
                      title="形状轮廓色"
                      label="轮廓"
                      color={currentShapeStroke}
                      clearLabel="无轮廓"
                      testId="pptx-shape-stroke-input"
                      onSelectColor={(hex) => {
                        setCurrentShapeStroke(hex);
                        onCommitOps([
                          {
                            kind: "set_shape_style",
                            target: selectedObj.refId,
                            strokeHex: hex,
                            strokeWidthPt: currentStrokeWidthPt,
                          },
                        ]);
                      }}
                      onClear={() =>
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, strokeHex: "none" },
                        ])
                      }
                    />
                    <details ref={strokeWidthMenuRef} className="ed-rb-menu">
                      <summary
                        className="ed-rb-med"
                        title="轮廓粗细"
                        data-testid="pptx-shape-stroke-width-btn"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <span>{currentStrokeWidthPt}pt</span>
                        <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
                      </summary>
                      <div
                        className="ed-rb-menu-panel"
                        style={{ flexDirection: "column", alignItems: "stretch", width: "92px" }}
                      >
                        {STROKE_WIDTH_PRESETS.map((w) => (
                          <button
                            key={w}
                            type="button"
                            className={`ed-tb-btn${currentStrokeWidthPt === w ? " active" : ""}`}
                            onClick={() => {
                              setCurrentStrokeWidthPt(w);
                              onCommitOps([
                                {
                                  kind: "set_shape_style",
                                  target: selectedObj.refId,
                                  strokeHex: currentShapeStroke,
                                  strokeWidthPt: w,
                                },
                              ]);
                              if (strokeWidthMenuRef.current) strokeWidthMenuRef.current.open = false;
                            }}
                          >
                            {w} pt
                          </button>
                        ))}
                      </div>
                    </details>
                    <button
                      type="button"
                      className="ed-rb-med"
                      data-testid="pptx-shape-nostroke-btn"
                      onClick={() =>
                        onCommitOps([
                          { kind: "set_shape_style", target: selectedObj.refId, strokeHex: "none" },
                        ])
                      }
                    >
                      <span>无轮廓</span>
                    </button>
                  </div>
                </div>
              </RibbonGroup>
              <RibbonGroup label="文本样式">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      aria-label="加粗"
                      title="加粗"
                      onClick={() =>
                        onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, bold: true }])
                      }
                    >
                      <ToolIcon name="bold" size={14} />
                    </button>
                    <button
                      type="button"
                      className="ed-rb-icon-btn"
                      aria-label="斜体"
                      title="斜体"
                      onClick={() =>
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, italic: true },
                        ])
                      }
                    >
                      <ToolIcon name="italic" size={14} />
                    </button>
                    <PptxColorPaletteMenu
                      icon="fontColor"
                      title="文字颜色"
                      color={currentTextColor}
                      onSelectColor={(hex) => {
                        setCurrentTextColor(hex);
                        onCommitOps([
                          { kind: "set_text_style", target: selectedObj.refId, colorHex: hex },
                        ]);
                      }}
                    />
                  </div>
                  <div className="ed-rb-row">
                    {(
                      [
                        { align: "l", icon: "alignLeft", title: "左对齐" },
                        { align: "ctr", icon: "alignCenter", title: "居中对齐" },
                        { align: "r", icon: "alignRight", title: "右对齐" },
                        { align: "just", icon: "alignJustify", title: "两端对齐" },
                      ] as const
                    ).map((a) => (
                      <button
                        key={a.align}
                        type="button"
                        className="ed-rb-icon-btn"
                        aria-label={a.title}
                        title={a.title}
                        onClick={() =>
                          onCommitOps([
                            { kind: "set_text_style", target: selectedObj.refId, align: a.align },
                          ])
                        }
                      >
                        <ToolIcon name={a.icon} size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              </RibbonGroup>
              <RibbonGroup label="排列与变换">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                        ])
                      }
                    >
                      <ToolIcon name="bringFront" size={13} />
                      <span>置顶</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "forward" },
                        ])
                      }
                    >
                      <span>上移</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() => centerObject("h")}
                    >
                      <span>水平居中</span>
                    </button>
                  </div>
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "back" },
                        ])
                      }
                    >
                      <ToolIcon name="sendBack" size={13} />
                      <span>置底</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "backward" },
                        ])
                      }
                    >
                      <span>下移</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={rotateObject90}
                    >
                      <span>旋转 90°</span>
                    </button>
                  </div>
                </div>
              </RibbonGroup>
              <RibbonGroup label="大小">
                <div className="ed-rb-stack" style={{ gap: "3px" }}>
                  <label className="ed-rb-row" style={{ fontSize: "10.5px", color: "var(--ink-3)" }}>
                    <span>宽</span>
                    <input
                      key={`w-${selectedObj.refId.shapeId}-${selectedObj.cx}`}
                      type="number"
                      step="0.2"
                      aria-label="宽度(cm)"
                      defaultValue={objWidthCm}
                      onBlur={(e) => commitGeometryCm("cx", e.target.value)}
                      style={{
                        width: "48px",
                        height: "20px",
                        fontSize: "11px",
                        border: "0.5px solid var(--rule)",
                        borderRadius: "3px",
                        padding: "0 4px",
                      }}
                    />
                    <span>cm</span>
                  </label>
                  <label className="ed-rb-row" style={{ fontSize: "10.5px", color: "var(--ink-3)" }}>
                    <span>高</span>
                    <input
                      key={`h-${selectedObj.refId.shapeId}-${selectedObj.cy}`}
                      type="number"
                      step="0.2"
                      aria-label="高度(cm)"
                      defaultValue={objHeightCm}
                      onBlur={(e) => commitGeometryCm("cy", e.target.value)}
                      style={{
                        width: "48px",
                        height: "20px",
                        fontSize: "11px",
                        border: "0.5px solid var(--rule)",
                        borderRadius: "3px",
                        padding: "0 4px",
                      }}
                    />
                    <span>cm</span>
                    <span style={{ marginLeft: "4px" }}>角</span>
                    <input
                      key={`r-${selectedObj.refId.shapeId}-${objRotDeg}`}
                      type="number"
                      step="15"
                      aria-label="旋转角度"
                      defaultValue={objRotDeg}
                      onBlur={(e) => commitGeometryCm("rotDeg", e.target.value)}
                      style={{
                        width: "40px",
                        height: "20px",
                        fontSize: "11px",
                        border: "0.5px solid var(--rule)",
                        borderRadius: "3px",
                        padding: "0 4px",
                      }}
                    />
                    <span>°</span>
                  </label>
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "picture_format" && selectedObj && (
            <>
              <RibbonGroup label="调整">
                <input
                  ref={replaceImageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  data-testid="pptx-replace-image-input"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file || !selectedObj) return;
                    const ext = file.name.split(".").pop()?.toLowerCase() || "png";
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = typeof reader.result === "string" ? reader.result : "";
                      if (!dataUrl) return;
                      onCommitOps([
                        {
                          kind: "replace_picture",
                          target: selectedObj.refId,
                          imageBase64: dataUrl,
                          mediaExt: ext,
                        },
                      ]);
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-replace-image-btn"
                  title="选择本地新图片替换当前图片（保持原位尺寸与裁剪）"
                  onClick={() => replaceImageInputRef.current?.click()}
                >
                  <ToolIcon name="replaceImage" size={20} />
                  <span>替换图片</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="裁剪">
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-crop-10-btn"
                  onClick={() =>
                    onCommitOps([
                      {
                        kind: "set_picture_crop",
                        target: selectedObj.refId,
                        leftPct: 10,
                        topPct: 10,
                        rightPct: 10,
                        bottomPct: 10,
                      },
                    ])
                  }
                >
                  <ToolIcon name="crop" size={20} />
                  <span>裁剪 10%</span>
                </button>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    onClick={() =>
                      onCommitOps([
                        {
                          kind: "set_picture_crop",
                          target: selectedObj.refId,
                          leftPct: 0,
                          topPct: 12,
                          rightPct: 0,
                          bottomPct: 12,
                        },
                      ])
                    }
                  >
                    <span>16:9 宽屏裁</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    onClick={() =>
                      onCommitOps([
                        {
                          kind: "set_picture_crop",
                          target: selectedObj.refId,
                          leftPct: 15,
                          topPct: 0,
                          rightPct: 15,
                          bottomPct: 0,
                        },
                      ])
                    }
                  >
                    <span>1:1 居中裁</span>
                  </button>
                </div>
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-crop-reset-btn"
                  onClick={() =>
                    onCommitOps([
                      {
                        kind: "set_picture_crop",
                        target: selectedObj.refId,
                        leftPct: 0,
                        topPct: 0,
                        rightPct: 0,
                        bottomPct: 0,
                      },
                    ])
                  }
                >
                  <ToolIcon name="resetSize" size={20} />
                  <span>重置裁剪</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="排列与大小">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                        ])
                      }
                    >
                      <ToolIcon name="bringFront" size={13} />
                      <span>置顶</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "back" },
                        ])
                      }
                    >
                      <ToolIcon name="sendBack" size={13} />
                      <span>置底</span>
                    </button>
                  </div>
                  <div className="ed-rb-row">
                    <button type="button" className="ed-rb-med" onClick={rotateObject90}>
                      <span>旋转 90°</span>
                    </button>
                    <button type="button" className="ed-rb-med" onClick={() => centerObject("h")}>
                      <span>水平居中</span>
                    </button>
                  </div>
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "table_design" && selectedObj && (
            <>
              <RibbonGroup label="表格样式选项">
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className={`ed-rb-med${tableFirstRow ? " active" : ""}`}
                    data-testid="pptx-table-first-row-btn"
                    aria-pressed={tableFirstRow}
                    onClick={() => {
                      const next = !tableFirstRow;
                      setTableFirstRow(next);
                      onCommitOps([
                        { kind: "set_table_style_flags", target: selectedObj.refId, firstRow: next },
                      ]);
                    }}
                  >
                    <ToolIcon name="tableHeaderRow" size={14} />
                    <span>标题行</span>
                  </button>
                  <button
                    type="button"
                    className={`ed-rb-med${tableBandRow ? " active" : ""}`}
                    data-testid="pptx-table-band-row-btn"
                    aria-pressed={tableBandRow}
                    onClick={() => {
                      const next = !tableBandRow;
                      setTableBandRow(next);
                      onCommitOps([
                        { kind: "set_table_style_flags", target: selectedObj.refId, bandRow: next },
                      ]);
                    }}
                  >
                    <ToolIcon name="tableBandedRows" size={14} />
                    <span>镶边行</span>
                  </button>
                </div>
              </RibbonGroup>
              <RibbonGroup label="行和列">
                <button
                  type="button"
                  className="ed-rb-big"
                  onClick={() =>
                    onCommitOps([
                      { kind: "add_table_row", target: selectedObj.refId, cells: [""] },
                    ])
                  }
                >
                  <ToolIcon name="rowBelow" size={20} />
                  <span>末尾插行</span>
                </button>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-table-add-col-btn"
                    onClick={() =>
                      onCommitOps([{ kind: "add_table_col", target: selectedObj.refId }])
                    }
                  >
                    <ToolIcon name="colRight" size={13} />
                    <span>末尾插列</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-table-del-col-btn"
                    title="删除表格首列"
                    onClick={() =>
                      onCommitOps([{ kind: "delete_table_col", target: selectedObj.refId, col: 0 }])
                    }
                  >
                    <ToolIcon name="delCol" size={13} />
                    <span>删除首列</span>
                  </button>
                </div>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-table-del-row-btn"
                    title="删除表格首行"
                    onClick={() =>
                      onCommitOps([
                        {
                          kind: "delete_table_row",
                          target: selectedObj.refId,
                          row: 0,
                        },
                      ])
                    }
                  >
                    <ToolIcon name="delRow" size={13} />
                    <span>删除首行</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-table-del-btn"
                    onClick={() => {
                      onClearSelection();
                      onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                    }}
                  >
                    <ToolIcon name="trash" size={13} />
                    <span>删除表格</span>
                  </button>
                </div>
              </RibbonGroup>
              <RibbonGroup label="编辑">
                <button
                  type="button"
                  className="ed-rb-big"
                  onClick={() => onRightDrawerModeChange("properties")}
                >
                  <ToolIcon name="table" size={20} />
                  <span>编辑单元格</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "chart_design" && selectedObj && (
            <>
              <RibbonGroup label="图表数据">
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-open-chart-modal-btn"
                  onClick={() =>
                    onOpenChartDataModal
                      ? onOpenChartDataModal()
                      : onRightDrawerModeChange("properties")
                  }
                >
                  <ToolIcon name="chart" size={20} />
                  <span>编辑数据</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="排列与大小">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row">
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                        ])
                      }
                    >
                      <ToolIcon name="bringFront" size={13} />
                      <span>置顶</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() =>
                        onCommitOps([
                          { kind: "reorder_object", target: selectedObj.refId, action: "back" },
                        ])
                      }
                    >
                      <ToolIcon name="sendBack" size={13} />
                      <span>置底</span>
                    </button>
                  </div>
                  <div className="ed-rb-row">
                    <button type="button" className="ed-rb-med" onClick={() => centerObject("h")}>
                      <span>水平居中</span>
                    </button>
                    <button
                      type="button"
                      className="ed-rb-med"
                      onClick={() => {
                        onClearSelection();
                        onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                      }}
                    >
                      <ToolIcon name="trash" size={13} />
                      <span>删除</span>
                    </button>
                  </div>
                </div>
              </RibbonGroup>
            </>
          )}
        </div>
      )}
    </div>
  );
}
