import { useRef, useState } from "react";
import type {
  PptxOp,
  PptxReviewCard,
  SlideObjectProjection,
  SlideProjection,
} from "../../../services/docServicePptx";
import { ToolIcon } from "../editorToolbarIcons";
import { ZOOM, formatZoom } from "../zoom";
import type {
  PptxContextTab,
  PptxLeftRailMode,
  PptxRibbonTab,
  PptxRightDrawerMode,
} from "./types";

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

/**
 * BPptx 专业功能区（对齐 A-ED-X-R-14 · 方案 C 卡片分组精工 Ribbon）：
 * - 32px 极简顶栏 Chrome（BPPTX 安全徽标 + 文件名 + 保存/撤重 + 7 常驻 & 4 暖锈红动态上下文标签 + 右侧放映/备注/图层/属性/折叠图钉）
 * - 84px 暖纸托盘（--bg-page）+ 独立纯白分组卡片（.ed-rb-group）+ 三档图标控件（.ed-rb-big / .ed-rb-med / .ed-rb-icon-btn / .ed-rb-seg）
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
  selectedObj,
  zoom,
  leftRailMode,
  rightDrawerMode,
  notesOpen,
  pendingReviewCount,
  onSave,
  onUndo,
  onRedo,
  onCommitOps,
  onMoveSlide,
  onClearSelection,
  onStartSlideshow,
  onZoomChange,
  onLeftRailModeChange,
  onRightDrawerModeChange,
  onToggleNotes,
  onOpenChartDataModal,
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
  selectedObj: SlideObjectProjection | null;
  zoom: number;
  leftRailMode: PptxLeftRailMode;
  rightDrawerMode: PptxRightDrawerMode;
  notesOpen: boolean;
  pendingReviewCount: number;
  reviewCards?: PptxReviewCard[];
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCommitOps: (ops: PptxOp[]) => void;
  onMoveSlide: (delta: -1 | 1) => void;
  onClearSelection: () => void;
  onStartSlideshow: (fromStart: boolean) => void;
  onZoomChange: (next: number) => void;
  onLeftRailModeChange: (mode: PptxLeftRailMode) => void;
  onRightDrawerModeChange: (mode: PptxRightDrawerMode) => void;
  onToggleNotes: () => void;
  onOpenChartDataModal?: () => void;
}) {
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [hoverGrid, setHoverGrid] = useState<{ r: number; c: number }>({ r: 3, c: 4 });
  const [ribbonCollapsed, setRibbonCollapsed] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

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

  return (
    <div
      className="ed-toolbar pptx-ribbon"
      role="toolbar"
      aria-label="演示文稿专业功能区"
      data-testid="pptx-ribbon"
      style={{
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-card, #ffffff)",
        borderBottom: "0.5px solid var(--rule, #e5e7eb)",
        flexShrink: 0,
      }}
    >
      {/* Row 1: 32px Minimal Top Chrome (aligned with ED-X-R-08 / ED-X-R-14) */}
      <div
        className="ed-rb-top"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 10px",
          height: "32px",
          borderBottom: ribbonCollapsed ? "none" : "0.5px solid var(--rule-faint, #ebe7e0)",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          <span className="prv-readonly-badge" title="BPptx 可编辑草稿，原始 .pptx 不受影响">
            BPPTX
          </span>
          <span
            style={{
              fontSize: "12px",
              fontWeight: 600,
              maxWidth: "180px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "var(--ink, #1e293b)",
              marginRight: "4px",
            }}
            title={fileName}
          >
            {fileName}
          </span>
          <span className="ed-rb-quick-sep" aria-hidden="true" />
          <button
            type="button"
            className={`ed-rb-icon-btn${isDirty ? " active" : ""}`}
            data-testid="pptx-save-btn"
            disabled={!isDirty || saving}
            onClick={onSave}
            aria-label="保存 BPptx 草稿 (⌘S)"
            title="保存 BPptx 草稿 (⌘S)"
          >
            <ToolIcon name="save" size={15} />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            data-testid="pptx-undo-btn"
            disabled={undoDepth === 0}
            onClick={onUndo}
            aria-label="撤销 (⌘Z)"
            title="撤销 (⌘Z)"
          >
            <ToolIcon name="undo" size={15} />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            data-testid="pptx-redo-btn"
            disabled={redoDepth === 0}
            onClick={onRedo}
            aria-label="重做 (⇧⌘Z)"
            title="重做 (⇧⌘Z)"
          >
            <ToolIcon name="redo" size={15} />
          </button>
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

      {/* Row 2: 84px Warm-Paper Tray + White Card Groups (Scheme C) */}
      {!ribbonCollapsed && (
        <div
          className="ed-rb-scroll"
          style={{
            background: "var(--bg-page, #f5f2ec)",
            minHeight: "82px",
          }}
        >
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
                  <div className="ed-rb-row" style={{ gap: "4px" }}>
                    <select
                      aria-label="字号"
                      data-testid="pptx-style-fontsize-select"
                      defaultValue="18"
                      disabled={!selectedObj?.capabilities.includes("edit_text")}
                      onChange={(e) => {
                        if (!selectedObj) return;
                        const pt = Number(e.target.value);
                        if (Number.isFinite(pt) && pt > 0) {
                          onCommitOps([
                            { kind: "set_text_style", target: selectedObj.refId, fontSizePt: pt },
                          ]);
                        }
                      }}
                      style={{
                        height: "24px",
                        fontSize: "12px",
                        padding: "0 6px",
                        borderRadius: "4px",
                        border: "0.5px solid var(--rule, #d1d5db)",
                        background: "var(--bg-card, #ffffff)",
                        color: "var(--ink, #1e293b)",
                      }}
                    >
                      {[12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60].map((pt) => (
                        <option key={pt} value={pt}>
                          {pt}pt
                        </option>
                      ))}
                    </select>
                    <label
                      title="文字颜色"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "2px",
                        height: "24px",
                        padding: "0 4px",
                        borderRadius: "4px",
                        border: "0.5px solid var(--rule-faint, #e5e7eb)",
                        cursor: "pointer",
                      }}
                    >
                      <ToolIcon name="fontColor" size={14} />
                      <input
                        aria-label="文字颜色"
                        data-testid="pptx-style-color-input"
                        type="color"
                        defaultValue="#1e293b"
                        disabled={!selectedObj?.capabilities.includes("edit_text")}
                        onChange={(e) =>
                          selectedObj &&
                          onCommitOps([
                            {
                              kind: "set_text_style",
                              target: selectedObj.refId,
                              colorHex: e.target.value,
                            },
                          ])
                        }
                        style={{
                          width: "16px",
                          height: "16px",
                          padding: 0,
                          border: "none",
                          background: "transparent",
                          cursor: "pointer",
                        }}
                      />
                    </label>
                  </div>
                  <div className="ed-rb-seg">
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
                      <ToolIcon name="bold" size={14} />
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
                      <ToolIcon name="italic" size={14} />
                    </button>
                  </div>
                </div>
              </RibbonGroup>

              <RibbonGroup label="段落">
                <div className="ed-rb-seg">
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
                    <ToolIcon name="alignLeft" size={14} />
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
                    <ToolIcon name="alignCenter" size={14} />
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
                    <ToolIcon name="alignRight" size={14} />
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
                    <ToolIcon name="alignJustify" size={14} />
                  </button>
                </div>
              </RibbonGroup>

              <RibbonGroup label="绘图与排列">
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-add-textbox-btn"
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
                  <ToolIcon name="textBox" size={20} />
                  <span>文本框</span>
                </button>
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-add-rect-btn"
                    disabled={!activeProjSlide}
                    onClick={() =>
                      activeProjSlide &&
                      onCommitOps([
                        {
                          kind: "insert_shape",
                          slidePart: activeProjSlide.slidePart,
                          preset: "roundRect",
                          x: 1828800,
                          y: 1828800,
                          cx: 2286000,
                          cy: 1143000,
                          text: "形状",
                          fillHex: "#2563EB",
                        },
                      ])
                    }
                  >
                    <ToolIcon name="shapes" size={14} />
                    <span>圆角矩形</span>
                  </button>
                  <button
                    type="button"
                    className="ed-rb-med"
                    data-testid="pptx-add-ellipse-btn"
                    disabled={!activeProjSlide}
                    onClick={() =>
                      activeProjSlide &&
                      onCommitOps([
                        {
                          kind: "insert_shape",
                          slidePart: activeProjSlide.slidePart,
                          preset: "ellipse",
                          x: 2286000,
                          y: 2000000,
                          cx: 1828800,
                          cy: 1828800,
                          text: "圆形",
                          fillHex: "#0EA5E9",
                        },
                      ])
                    }
                  >
                    <ToolIcon name="shapes" size={14} />
                    <span>椭圆/圆</span>
                  </button>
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
                <button
                  type="button"
                  className="ed-rb-big"
                  data-testid="pptx-delete-obj-btn"
                  disabled={!selectedObj}
                  onClick={() => {
                    if (!selectedObj) return;
                    onClearSelection();
                    onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                  }}
                >
                  <ToolIcon name="trash" size={18} />
                  <span>删除</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "insert" && (
            <>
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

              <RibbonGroup label="基础形状库">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, auto)",
                    gap: "3px 4px",
                  }}
                >
                  {(
                    [
                      { preset: "rect", label: "直角矩形", fill: "#2563EB" },
                      { preset: "roundRect", label: "圆角矩形", fill: "#0F766E" },
                      { preset: "ellipse", label: "椭圆/圆", fill: "#0284C7" },
                      { preset: "rightArrow", label: "右箭头", fill: "#D97706" },
                      { preset: "line", label: "直线", fill: "#475569" },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.preset}
                      type="button"
                      className="ed-rb-med"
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

              <RibbonGroup label="当前页背景">
                <label
                  className="ed-rb-big"
                  style={{ cursor: activeProjSlide ? "pointer" : "default" }}
                >
                  <ToolIcon name="pageColor" size={18} />
                  <input
                    aria-label="幻灯片背景色"
                    data-testid="pptx-bg-color-input"
                    type="color"
                    defaultValue="#ffffff"
                    disabled={!activeProjSlide}
                    onChange={(e) =>
                      activeProjSlide &&
                      onCommitOps([
                        {
                          kind: "set_slide_background",
                          slidePart: activeProjSlide.slidePart,
                          colorHex: e.target.value,
                        },
                      ])
                    }
                    style={{
                      width: "22px",
                      height: "14px",
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                    }}
                  />
                  <span>纯色背景</span>
                </label>
                <button
                  type="button"
                  className="ed-rb-big"
                  disabled={!activeProjSlide}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([
                      { kind: "set_slide_background", slidePart: activeProjSlide.slidePart },
                    ])
                  }
                >
                  <ToolIcon name="clear" size={18} />
                  <span>清除背景</span>
                </button>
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
                      className="ed-rb-med"
                      data-testid={`pptx-transition-card-${eff.id}`}
                      disabled={!activeProjSlide}
                      onClick={() =>
                        activeProjSlide &&
                        onCommitOps([
                          {
                            kind: "set_slide_transition",
                            slidePart: activeProjSlide.slidePart,
                            effect: eff.id,
                            speed: "med",
                          },
                        ])
                      }
                    >
                      <ToolIcon name="transition" size={13} />
                      <span>{eff.label}</span>
                    </button>
                  ))}
                </div>
              </RibbonGroup>
              <RibbonGroup label="批量应用">
                <button
                  type="button"
                  className="ed-rb-big"
                  onClick={() =>
                    onCommitOps([{ kind: "apply_deck_uniform_style", transitionEffect: "fade" }])
                  }
                >
                  <ToolIcon name="transition" size={20} />
                  <span>全稿淡出</span>
                </button>
              </RibbonGroup>
              <RibbonGroup label="对象动画 (V2)">
                <div className="ed-rb-row" style={{ gap: "4px", opacity: 0.55 }}>
                  {(["出现", "淡入", "飞入"] as const).map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      className="ed-rb-med"
                      disabled
                      title="对象时间线动画将在 V2 阶段启用"
                    >
                      <ToolIcon name="sparkle" size={13} />
                      <span>{lbl}</span>
                    </button>
                  ))}
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "slideshow" && (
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
          )}

          {activeTab === "review" && (
            <>
              <RibbonGroup label="Binder AI 审阅">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "0 6px",
                    fontSize: "12px",
                    color: "var(--ink-2, #475569)",
                  }}
                >
                  <ToolIcon name="sparkle" size={18} />
                  <span>
                    待裁决 AI 卡片：<strong>{pendingReviewCount}</strong>
                  </span>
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
                  <span>缩略图</span>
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
              <RibbonGroup label="显示缩放">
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
                <button
                  type="button"
                  className="ed-rb-big"
                  onClick={() => onZoomChange(ZOOM.default)}
                >
                  <ToolIcon name="zoomActual" size={18} />
                  <span>100%</span>
                </button>
              </RibbonGroup>
            </>
          )}

          {activeTab === "shape_format" && selectedObj && (
            <>
              <RibbonGroup label="形状填充与轮廓">
                <div className="ed-rb-stack">
                  <div className="ed-rb-row" style={{ gap: "4px" }}>
                    <label
                      className="ed-rb-med"
                      style={{ cursor: "pointer" }}
                      title="形状填充色"
                    >
                      <ToolIcon name="fillColor" size={14} />
                      <span>填充</span>
                      <input
                        aria-label="形状填充色"
                        data-testid="pptx-shape-fill-input"
                        type="color"
                        defaultValue="#2563eb"
                        onChange={(e) =>
                          onCommitOps([
                            {
                              kind: "set_shape_style",
                              target: selectedObj.refId,
                              fillHex: e.target.value,
                            },
                          ])
                        }
                        style={{
                          width: "16px",
                          height: "16px",
                          padding: 0,
                          border: "none",
                          background: "transparent",
                          cursor: "pointer",
                        }}
                      />
                    </label>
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
                    <label
                      className="ed-rb-med"
                      style={{ cursor: "pointer" }}
                      title="形状轮廓色"
                    >
                      <ToolIcon name="strokeColor" size={14} />
                      <span>轮廓</span>
                      <input
                        aria-label="形状轮廓色"
                        data-testid="pptx-shape-stroke-input"
                        type="color"
                        defaultValue="#1e40af"
                        onChange={(e) =>
                          onCommitOps([
                            {
                              kind: "set_shape_style",
                              target: selectedObj.refId,
                              strokeHex: e.target.value,
                              strokeWidthPt: 1.5,
                            },
                          ])
                        }
                        style={{
                          width: "16px",
                          height: "16px",
                          padding: 0,
                          border: "none",
                          background: "transparent",
                          cursor: "pointer",
                        }}
                      />
                    </label>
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
                <div className="ed-rb-seg">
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
                  <button
                    type="button"
                    className="ed-rb-icon-btn"
                    aria-label="居中对齐"
                    title="居中对齐"
                    onClick={() =>
                      onCommitOps([
                        { kind: "set_text_style", target: selectedObj.refId, align: "ctr" },
                      ])
                    }
                  >
                    <ToolIcon name="alignCenter" size={14} />
                  </button>
                </div>
              </RibbonGroup>
              <RibbonGroup label="排列">
                <div className="ed-rb-stack">
                  <button
                    type="button"
                    className="ed-rb-med"
                    onClick={() =>
                      onCommitOps([
                        { kind: "reorder_object", target: selectedObj.refId, action: "front" },
                      ])
                    }
                  >
                    <ToolIcon name="bringFront" size={14} />
                    <span>置于顶层</span>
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
                    <ToolIcon name="sendBack" size={14} />
                    <span>置于底层</span>
                  </button>
                </div>
              </RibbonGroup>
            </>
          )}

          {activeTab === "picture_format" && selectedObj && (
            <RibbonGroup label="图片裁剪">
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
          )}

          {activeTab === "table_design" && selectedObj && (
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
              <button
                type="button"
                className="ed-rb-big"
                onClick={() => onRightDrawerModeChange("properties")}
              >
                <ToolIcon name="table" size={20} />
                <span>编辑单元格</span>
              </button>
            </RibbonGroup>
          )}

          {activeTab === "chart_design" && selectedObj && (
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
          )}
        </div>
      )}
    </div>
  );
}
