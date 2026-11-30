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
  { id: "transitions", label: "切换" },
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
  table_design: "表格设计",
  chart_design: "图表设计",
};

function RibbonGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ed-rb-group">
      <div className="ed-rb-group-body">{children}</div>
      <div className="ed-rb-group-label">{label}</div>
    </div>
  );
}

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
        background: "var(--bg-subtle, #f8f6f2)",
        borderBottom: "0.5px solid var(--rule, #e5e7eb)",
        flexShrink: 0,
      }}
    >
      {/* Row 1: Quick Access + Main Tabs + Contextual Tab + View/Play Controls */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 10px",
          height: "32px",
          borderBottom: "0.5px solid var(--rule-faint, #ebe7e0)",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
          <span className="prv-readonly-badge" title="BPptx 可编辑草稿，原始 .pptx 不受影响">
            BPPTX
          </span>
          <span
            style={{
              fontSize: "12px",
              fontWeight: 600,
              maxWidth: "150px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "var(--ink, #1e293b)",
            }}
            title={fileName}
          >
            {fileName}
          </span>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-save-btn"
            disabled={!isDirty || saving}
            onClick={onSave}
            title="保存 BPptx 草稿 (⌘S)"
            style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
          >
            <ToolIcon name="save" size={14} />
            {saving ? "保存中…" : isDirty ? "保存 *" : "已保存"}
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-undo-btn"
            disabled={undoDepth === 0}
            onClick={onUndo}
            title="撤销 (⌘Z)"
            style={{ display: "inline-flex", alignItems: "center", gap: "3px" }}
          >
            <ToolIcon name="undo" size={14} />
            撤销
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-redo-btn"
            disabled={redoDepth === 0}
            onClick={onRedo}
            title="重做 (⇧⌘Z)"
            style={{ display: "inline-flex", alignItems: "center", gap: "3px" }}
          >
            <ToolIcon name="redo" size={14} />
            重做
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
              onClick={() => onSelectTab(t.id)}
            >
              {t.label}
              {t.id === "review" && pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ""}
            </button>
          ))}
          {contextTab && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === contextTab}
              data-testid={`pptx-ribbon-tab-${contextTab}`}
              className={`ed-rb-tab${activeTab === contextTab ? " active" : ""}`}
              onClick={() => onSelectTab(contextTab)}
              style={{
                color: "var(--rust, #b45309)",
                fontWeight: 600,
              }}
            >
              ✦ {CONTEXT_LABELS[contextTab]}
            </button>
          )}
        </div>

        <div className="ed-rb-top-right" style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-slideshow-btn"
            disabled={slideCount === 0}
            onClick={() => onStartSlideshow(false)}
            title="从当前页全屏放映"
          >
            ▶ 放映
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-toggle-notes-btn"
            aria-pressed={notesOpen}
            onClick={onToggleNotes}
            title="展开或收起演讲者备注抽屉"
          >
            备注
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-toggle-layers-btn"
            aria-pressed={rightDrawerMode === "layers"}
            onClick={() =>
              onRightDrawerModeChange(rightDrawerMode === "layers" ? "closed" : "layers")
            }
            title="图层 / 选择窗格"
          >
            图层
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-toggle-inspector-btn"
            aria-pressed={rightDrawerMode === "properties"}
            onClick={() =>
              onRightDrawerModeChange(rightDrawerMode === "properties" ? "closed" : "properties")
            }
            title="展开或收起右侧属性检查器"
          >
            属性
          </button>
        </div>
      </div>

      {/* Row 2: Crafted Card-Group Ribbon Panel */}
      <div
        className="ed-rb-scroll"
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: "8px",
          padding: "6px 10px 4px",
          overflowX: "auto",
          minHeight: "62px",
        }}
      >
        {activeTab === "home" && (
          <>
            <RibbonGroup label="幻灯片">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-add-slide-btn"
                  onClick={() =>
                    onCommitOps([
                      { kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart },
                    ])
                  }
                >
                  + 新建页
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-dup-slide-btn"
                  disabled={!activeProjSlide}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([{ kind: "duplicate_slide", slidePart: activeProjSlide.slidePart }])
                  }
                >
                  复制页
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-move-slide-up-btn"
                  disabled={!activeProjSlide || slideIndex <= 0}
                  onClick={() => onMoveSlide(-1)}
                >
                  上移
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-move-slide-down-btn"
                  disabled={!activeProjSlide || slideIndex >= slideCount - 1}
                  onClick={() => onMoveSlide(1)}
                >
                  下移
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-del-slide-btn"
                  disabled={!activeProjSlide || slideCount <= 1}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([{ kind: "delete_slide", slidePart: activeProjSlide.slidePart }])
                  }
                >
                  删页
                </button>
              </div>
            </RibbonGroup>

            <RibbonGroup label="字体">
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
                  style={{ fontSize: "12px", padding: "2px 4px" }}
                >
                  {[12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60].map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}pt
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-style-bold-btn"
                  disabled={!selectedObj?.capabilities.includes("edit_text")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, bold: true }])
                  }
                >
                  <strong>B</strong>
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-style-italic-btn"
                  disabled={!selectedObj?.capabilities.includes("edit_text")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, italic: true }])
                  }
                >
                  <em>I</em>
                </button>
                <input
                  aria-label="文字颜色"
                  data-testid="pptx-style-color-input"
                  type="color"
                  defaultValue="#1e293b"
                  disabled={!selectedObj?.capabilities.includes("edit_text")}
                  onChange={(e) =>
                    selectedObj &&
                    onCommitOps([
                      { kind: "set_text_style", target: selectedObj.refId, colorHex: e.target.value },
                    ])
                  }
                  style={{ width: "26px", height: "24px", padding: 0, border: "none", cursor: "pointer" }}
                />
              </div>
            </RibbonGroup>

            <RibbonGroup label="段落">
              <div className="ed-rb-seg">
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-style-align-left-btn"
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
                  className="ed-tb-btn"
                  data-testid="pptx-style-align-ctr-btn"
                  title="居中对齐"
                  disabled={!selectedObj?.capabilities.includes("edit_text")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "ctr" }])
                  }
                >
                  <ToolIcon name="alignCenter" size={14} />
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-style-align-right-btn"
                  title="右对齐"
                  disabled={!selectedObj?.capabilities.includes("edit_text")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "r" }])
                  }
                >
                  <ToolIcon name="alignRight" size={14} />
                </button>
              </div>
            </RibbonGroup>

            <RibbonGroup label="绘图与排列">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                <button
                  type="button"
                  className="ed-tb-btn"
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
                  + 文本框
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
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
                  + 矩形
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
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
                  + 椭圆
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-zorder-front-btn"
                  disabled={!selectedObj?.capabilities.includes("z_order")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "reorder_object", target: selectedObj.refId, action: "front" }])
                  }
                >
                  置顶
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-zorder-back-btn"
                  disabled={!selectedObj?.capabilities.includes("z_order")}
                  onClick={() =>
                    selectedObj &&
                    onCommitOps([{ kind: "reorder_object", target: selectedObj.refId, action: "back" }])
                  }
                >
                  置底
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-delete-obj-btn"
                  disabled={!selectedObj}
                  onClick={() => {
                    if (!selectedObj) return;
                    onClearSelection();
                    onCommitOps([{ kind: "delete_object", target: selectedObj.refId }]);
                  }}
                >
                  删除
                </button>
              </div>
            </RibbonGroup>
          </>
        )}

        {activeTab === "insert" && (
          <>
            <RibbonGroup label="文本">
              <button
                type="button"
                className="ed-tb-btn"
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
                style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <ToolIcon name="textBox" size={15} />
                横排文本框
              </button>
            </RibbonGroup>

            <RibbonGroup label="表格与图片">
              <div className="ed-rb-row" style={{ gap: "6px", position: "relative" }}>
                <div style={{ position: "relative" }}>
                  <button
                    type="button"
                    className="ed-tb-btn"
                    data-testid="pptx-insert-table-trigger"
                    disabled={!activeProjSlide}
                    onClick={() => setTablePickerOpen((v) => !v)}
                    style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
                  >
                    <ToolIcon name="table" size={15} />
                    插入表格 ▾
                  </button>
                  {tablePickerOpen && activeProjSlide && (
                    <div
                      data-testid="pptx-insert-table-popover"
                      style={{
                        position: "fixed",
                        zIndex: 60,
                        marginTop: "4px",
                        padding: "8px",
                        background: "var(--bg-card, #ffffff)",
                        border: "1px solid var(--rule, #cbd5e1)",
                        borderRadius: "6px",
                        boxShadow: "0 8px 20px rgba(15, 23, 42, 0.16)",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--ink-2, #475569)", marginBottom: "6px" }}>
                        {hoverGrid.r} 行 × {hoverGrid.c} 列表格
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
                                border: active ? "1px solid #2563eb" : "1px solid #cbd5e1",
                                background: active ? "rgba(37, 99, 235, 0.22)" : "#ffffff",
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
                  className="ed-tb-btn"
                  data-testid="pptx-insert-image-btn"
                  disabled={!activeProjSlide}
                  onClick={() => imageInputRef.current?.click()}
                  style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
                >
                  <ToolIcon name="image" size={15} />
                  插入本地图片
                </button>
              </div>
            </RibbonGroup>

            <RibbonGroup label="基础形状库">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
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
                    className="ed-tb-btn"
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
                    {s.label}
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
                    className="ed-tb-btn"
                    data-testid={`pptx-theme-preset-${theme.id}`}
                    onClick={() =>
                      onCommitOps([
                        { kind: "set_theme_accent_color", slot: "accent1", colorHex: theme.accent },
                        {
                          kind: "apply_deck_uniform_style",
                          titleColorHex: theme.title,
                          backgroundHex: theme.bg,
                        },
                      ])
                    }
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "3px 8px",
                    }}
                  >
                    <span
                      style={{
                        width: "10px",
                        height: "10px",
                        borderRadius: "50%",
                        background: theme.accent,
                        display: "inline-block",
                      }}
                    />
                    {theme.name}
                  </button>
                ))}
              </div>
            </RibbonGroup>
            <RibbonGroup label="当前页背景">
              <div className="ed-rb-row" style={{ gap: "6px" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "12px" }}>
                  纯色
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
                    style={{ width: "26px", height: "22px", padding: 0, border: "none", cursor: "pointer" }}
                  />
                </label>
                <button
                  type="button"
                  className="ed-tb-btn"
                  disabled={!activeProjSlide}
                  onClick={() =>
                    activeProjSlide &&
                    onCommitOps([
                      { kind: "set_slide_background", slidePart: activeProjSlide.slidePart },
                    ])
                  }
                >
                  清除背景
                </button>
              </div>
            </RibbonGroup>
          </>
        )}

        {activeTab === "transitions" && (
          <>
            <RibbonGroup label="切换到此幻灯片">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                {TRANSITION_EFFECTS.map((eff) => (
                  <button
                    key={eff.id}
                    type="button"
                    className="ed-tb-btn"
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
                    {eff.label}
                  </button>
                ))}
              </div>
            </RibbonGroup>
            <RibbonGroup label="批量应用">
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onCommitOps([{ kind: "apply_deck_uniform_style", transitionEffect: "fade" }])
                }
              >
                全稿淡入淡出
              </button>
            </RibbonGroup>
          </>
        )}

        {activeTab === "slideshow" && (
          <RibbonGroup label="开始放映">
            <div className="ed-rb-row" style={{ gap: "6px" }}>
              <button
                type="button"
                className="ed-tb-btn"
                disabled={slideCount === 0}
                onClick={() => onStartSlideshow(true)}
              >
                从头开始
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                disabled={slideCount === 0}
                onClick={() => onStartSlideshow(false)}
              >
                从当前页开始
              </button>
            </div>
          </RibbonGroup>
        )}

        {activeTab === "review" && (
          <RibbonGroup label="审阅与备注">
            <div className="ed-rb-row" style={{ gap: "6px" }}>
              <span style={{ fontSize: "12px", color: "var(--ink-2, #475569)" }}>
                待裁决 AI 卡片：{pendingReviewCount}
              </span>
              <button type="button" className="ed-tb-btn" onClick={onToggleNotes}>
                {notesOpen ? "收起备注抽屉" : "展开备注抽屉"}
              </button>
            </div>
          </RibbonGroup>
        )}

        {activeTab === "view" && (
          <>
            <RibbonGroup label="演示文稿视图">
              <div className="ed-rb-seg">
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-view-thumbnails-btn"
                  aria-pressed={leftRailMode === "thumbnails"}
                  onClick={() => onLeftRailModeChange("thumbnails")}
                >
                  缩略图
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-view-outline-btn"
                  aria-pressed={leftRailMode === "outline"}
                  onClick={() => onLeftRailModeChange("outline")}
                >
                  大纲视图
                </button>
              </div>
            </RibbonGroup>
            <RibbonGroup label="显示缩放">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                <button
                  type="button"
                  className="ed-tb-btn"
                  disabled={zoom <= ZOOM.min}
                  onClick={() => onZoomChange(zoom - ZOOM.step)}
                >
                  −
                </button>
                <span className="ed-rb-zoom-readout" onClick={() => onZoomChange(ZOOM.default)}>
                  {formatZoom(zoom)}
                </span>
                <button
                  type="button"
                  className="ed-tb-btn"
                  disabled={zoom >= ZOOM.max}
                  onClick={() => onZoomChange(zoom + ZOOM.step)}
                >
                  +
                </button>
              </div>
            </RibbonGroup>
          </>
        )}

        {activeTab === "shape_format" && selectedObj && (
          <>
            <RibbonGroup label="形状填充与轮廓">
              <div className="ed-rb-row" style={{ gap: "6px" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "12px" }}>
                  <ToolIcon name="fillColor" size={14} />
                  填充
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
                    style={{ width: "24px", height: "22px", padding: 0, border: "none", cursor: "pointer" }}
                  />
                </label>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-shape-nofill-btn"
                  onClick={() =>
                    onCommitOps([
                      { kind: "set_shape_style", target: selectedObj.refId, noFill: true },
                    ])
                  }
                >
                  无填充
                </button>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "12px" }}>
                  <ToolIcon name="strokeColor" size={14} />
                  轮廓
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
                    style={{ width: "24px", height: "22px", padding: 0, border: "none", cursor: "pointer" }}
                  />
                </label>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-shape-nostroke-btn"
                  onClick={() =>
                    onCommitOps([
                      { kind: "set_shape_style", target: selectedObj.refId, strokeHex: "none" },
                    ])
                  }
                >
                  无轮廓
                </button>
              </div>
            </RibbonGroup>
            <RibbonGroup label="文本样式">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                <button
                  type="button"
                  className="ed-tb-btn"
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
                  className="ed-tb-btn"
                  aria-label="斜体"
                  title="斜体"
                  onClick={() =>
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, italic: true }])
                  }
                >
                  <ToolIcon name="italic" size={14} />
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  aria-label="居中对齐"
                  title="居中对齐"
                  onClick={() =>
                    onCommitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "ctr" }])
                  }
                >
                  <ToolIcon name="alignCenter" size={14} />
                </button>
              </div>
            </RibbonGroup>
            <RibbonGroup label="排列">
              <div className="ed-rb-row" style={{ gap: "4px" }}>
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() =>
                    onCommitOps([{ kind: "reorder_object", target: selectedObj.refId, action: "front" }])
                  }
                >
                  置于顶层
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  onClick={() =>
                    onCommitOps([{ kind: "reorder_object", target: selectedObj.refId, action: "back" }])
                  }
                >
                  置于底层
                </button>
              </div>
            </RibbonGroup>
          </>
        )}

        {activeTab === "picture_format" && selectedObj && (
          <RibbonGroup label="图片裁剪">
            <div className="ed-rb-row" style={{ gap: "4px" }}>
              <button
                type="button"
                className="ed-tb-btn"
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
                裁剪 10%
              </button>
              <button
                type="button"
                className="ed-tb-btn"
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
                重置裁剪
              </button>
            </div>
          </RibbonGroup>
        )}

        {activeTab === "table_design" && selectedObj && (
          <RibbonGroup label="表格行操作">
            <div className="ed-rb-row" style={{ gap: "4px" }}>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  onCommitOps([
                    { kind: "add_table_row", target: selectedObj.refId, cells: [""] },
                  ])
                }
              >
                + 末尾插行
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() => onRightDrawerModeChange("properties")}
              >
                编辑单元格
              </button>
            </div>
          </RibbonGroup>
        )}

        {activeTab === "chart_design" && selectedObj && (
          <RibbonGroup label="图表数据">
            <button
              type="button"
              className="ed-tb-btn"
              data-testid="pptx-open-chart-modal-btn"
              onClick={() =>
                onOpenChartDataModal ? onOpenChartDataModal() : onRightDrawerModeChange("properties")
              }
              style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
            >
              <ToolIcon name="chart" size={14} />
              编辑 XML+Excel 数据
            </button>
          </RibbonGroup>
        )}
      </div>
    </div>
  );
}
