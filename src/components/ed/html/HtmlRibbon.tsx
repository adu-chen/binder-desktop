import { useEffect, useState } from "react";
import {
  HTML_MICRO_COMPONENTS,
  HTML_THEME_PRESETS,
  type HtmlCanvasInteractionMode,
  type HtmlCanvasWidthPreset,
  type HtmlElementEntry,
  type HtmlMicroComponentId,
  type HtmlProbeReportV2,
  type HtmlRuntimeProbeReport,
  type HtmlThemePresetId,
  type HtmlTrustState,
} from "../../../htmlUde";
import { RibbonBigButton, RibbonGroup } from "../EditorToolbar";
import { TbBtn } from "../edToolbarParts";
import { ToolIcon } from "../editorToolbarIcons";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-171, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-171
 * type:     EFFECT
 * chain:    ED-EDIT, PRV-VIEW
 * rules:    BR-ED-DATA-010, BR-PRV-DATA-004
 * boundary: in=HtmlCanvasRibbonStateAndCallbacks | out=BinderNativeCardGroupRibbonToolbarWithElementContextTab | does_not=mutate_disk_or_mount_docx_tiptap
 */

export type HtmlViewLayout = "canvas" | "split" | "source";
export type HtmlRibbonTabId = "home" | "insert" | "design" | "view" | "security" | "element";

const MAIN_TABS: ReadonlyArray<{ id: Exclude<HtmlRibbonTabId, "element">; label: string }> = [
  { id: "home", label: "开始" },
  { id: "insert", label: "插入" },
  { id: "design", label: "设计" },
  { id: "view", label: "视图" },
  { id: "security", label: "安全" },
];

const WIDTH_PRESETS: ReadonlyArray<{ value: HtmlCanvasWidthPreset; label: string }> = [
  { value: 840, label: "标准 840" },
  { value: 1120, label: "宽幅 1120" },
  { value: 1280, label: "演示 1280" },
  { value: "a4", label: "A4 纸张" },
  { value: "full", label: "自适应" },
];

/** ED-HTML-2-2：Ribbon 命令面（宿主实现，全部走事务日志，可撤销）。 */
export interface HtmlRibbonCommands {
  openFind: () => void;
  openReplace: () => void;
  toggleItalic: () => void;
  toggleUnderline: () => void;
  toggleStrike: () => void;
  wrapInlineCode: () => void;
  convertList: (kind: "ul" | "ol") => void;
  insertLink: () => void;
  insertImage: () => void;
  replaceImage: () => void;
  tableAction: (action: "addRow" | "delRow" | "addCol" | "delCol") => void;
  exportSelfContained: () => void;
  exportPdf: () => void;
  exportPng: () => void;
  setZoom: (zoom: number) => void;
  fitWidth: () => void;
}

const ELEMENT_FONT_SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "28px", "36px"] as const;

const ELEMENT_COLOR_SWATCHES: ReadonlyArray<{ label: string; hex: string }> = [
  { label: "墨黑", hex: "#0f172a" },
  { label: "石板灰", hex: "#475569" },
  { label: "暖锈红", hex: "#b45309" },
  { label: "商务蓝", hex: "#2563eb" },
  { label: "翡翠绿", hex: "#0f766e" },
  { label: "朱砂红", hex: "#dc2626" },
  { label: "靛紫", hex: "#6d28d9" },
  { label: "纯白", hex: "#ffffff" },
];

export interface HtmlRibbonProps {
  dirty: boolean;
  saveStatus: string | null;
  printStatus: string | null;
  canUndo: boolean;
  canRedo: boolean;
  interactionMode: HtmlCanvasInteractionMode;
  canvasWidth: HtmlCanvasWidthPreset;
  viewLayout: HtmlViewLayout;
  vaultFoldEnabled: boolean;
  vaultCount: number;
  hasScriptTag: boolean;
  trustState: HtmlTrustState;
  trustBusy: boolean;
  trustError: string | null;
  integrityTruncated: boolean;
  integrityDigestMismatch: boolean;
  probeReport: HtmlRuntimeProbeReport | null;
  selectedElement: HtmlElementEntry | null;
  selectedRawInner: string;
  canMovePrev: boolean;
  canMoveNext: boolean;
  inspectorError: string | null;
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSetInteractionMode: (mode: HtmlCanvasInteractionMode) => void;
  onSetCanvasWidth: (width: HtmlCanvasWidthPreset) => void;
  onSetViewLayout: (layout: HtmlViewLayout) => void;
  onToggleVaultFold: (enabled: boolean) => void;
  onInsertComponent: (id: HtmlMicroComponentId) => void;
  onApplyTheme: (id: HtmlThemePresetId) => void;
  onReloadPreview: () => void;
  onToggleTrust: () => void;
  onRunProbe: () => void;
  onOpenPresent: () => void;
  onFrozenPrint: () => void;
  onCommitElementText: (text: string) => void;
  onCommitElementStyle: (styles: Record<string, string | null>) => void;
  onMoveElementPrev: () => void;
  onMoveElementNext: () => void;
  onRemoveElement: () => void;
  onClearSelection: () => void;
  commands: HtmlRibbonCommands;
  zoom: number;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-RB-ED-ED-EDIT-381
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlRibbonProps | out=HtmlRibbonSurface | does_not=own_db_truth
 */
export function HtmlRibbon(props: HtmlRibbonProps) {
  const [ribbonPinned, setRibbonPinned] = useState(true);
  const [activeTab, setActiveTab] = useState<HtmlRibbonTabId>("home");
  const [draftText, setDraftText] = useState(props.selectedRawInner);
  const [fontSize, setFontSize] = useState("");
  const [textColor, setTextColor] = useState("");
  const probeV2 = props.probeReport as
    | (HtmlRuntimeProbeReport & Partial<Pick<HtmlProbeReportV2, "brokenAssets" | "overlapPairs" | "emptyStateDetected">>)
    | null;
  const brokenAssetCount = probeV2?.brokenAssets?.length ?? 0;
  const overlapCount = probeV2?.overlapPairs?.length ?? 0;

  useEffect(() => {
    setDraftText(props.selectedRawInner);
    setFontSize("");
    setTextColor("");
  }, [props.selectedElement?.sid, props.selectedRawInner]);

  // 选中画布元素时自动激活上下文页签「元素格式」；取消选中时自动退回「开始」
  useEffect(() => {
    if (props.selectedElement) {
      setActiveTab("element");
    } else if (activeTab === "element") {
      setActiveTab("home");
    }
  }, [props.selectedElement?.sid]);

  const integrityWarn = props.integrityTruncated || props.integrityDigestMismatch;
  const visibleTabs: Array<{ id: HtmlRibbonTabId; label: string; contextual?: boolean }> = [
    ...MAIN_TABS,
    ...(props.selectedElement ? [{ id: "element" as const, label: "元素格式", contextual: true }] : []),
  ];

  const ribbonExpanded = ribbonPinned || activeTab === "element";

  return (
    <div
      className={"ed-toolbar ed-rb" + (ribbonPinned ? " is-pinned" : "")}
      role="toolbar"
      aria-label="HTML 功能区工具栏"
    >
      {/* 顶栏 32px：与左侧文件树头严格对齐；快速访问栏不含撤销/重做 */}
      <div className="ed-rb-top">
        <div className="ed-rb-quick" role="group" aria-label="快速访问">
          <button
            type="button"
            className={"ed-rb-icon-btn" + (props.dirty ? " active" : "")}
            title="保存当前 HTML 文档 (⌘S)"
            aria-label="保存当前 HTML 文档 (⌘S)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={props.onSave}
          >
            <ToolIcon name="save" />
          </button>
          <button
            type="button"
            className="ed-rb-icon-btn"
            title="定格打印"
            aria-label="定格打印"
            onMouseDown={(e) => e.preventDefault()}
            onClick={props.onFrozenPrint}
          >
            <ToolIcon name="print" />
          </button>
          {props.saveStatus && (
            <span className="ed-rb-save-state saved" role="status">
              {props.saveStatus}
            </span>
          )}
          {props.printStatus && (
            <span className="ed-rb-save-state saved" role="status">
              {props.printStatus}
            </span>
          )}
        </div>

        <div className="ed-rb-tabs" role="tablist" aria-label="HTML 功能区分类">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={
                "ed-rb-tab" +
                (activeTab === tab.id ? " active" : "") +
                (tab.contextual ? " contextual" : "")
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setActiveTab(tab.id);
                if (!ribbonPinned) setRibbonPinned(true);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="ed-rb-top-right">
          {integrityWarn && (
            <span className="ed-html-rb-badge is-warn" role="alert">
              {props.integrityTruncated ? "文件截断 · 静态态" : "摘要失配 · 静态态"}
            </span>
          )}
          {props.hasScriptTag && !integrityWarn && (
            <span
              className={`ed-html-rb-badge is-${props.trustState}`}
              title={
                props.trustState === "trusted"
                  ? "已授信，在无外网隔离沙箱中运行脚本"
                  : "外部或未授信 HTML 默认禁脚本静态运行"
              }
            >
              {props.trustState === "trusted" ? "隔离沙箱运行中" : "静态零脚本安全态"}
            </span>
          )}

          <div className="ed-rb-top-quick" role="group" aria-label="视图切换">
            {(
              [
                ["canvas", "画布"],
                ["split", "分屏源码"],
                ["source", "纯源码"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={"ed-html-top-mode" + (props.viewLayout === mode ? " active" : "")}
                aria-pressed={props.viewLayout === mode}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => props.onSetViewLayout(mode)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={"ed-rb-pin" + (ribbonPinned ? " active" : "")}
            title={ribbonPinned ? "收起功能区" : "固定功能区"}
            aria-label={ribbonPinned ? "收起功能区" : "固定功能区"}
            aria-pressed={ribbonPinned}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setRibbonPinned((v) => !v)}
          >
            <ToolIcon name="pin" size={13} />
          </button>
        </div>
      </div>

      {/* 功能区卡片分组区：100% 复用 Binder .ed-rb-ribbon / .ed-rb-group */}
      {ribbonExpanded && (
        <div className="ed-rb-ribbon" aria-label="HTML 文档工具">
          <div className="ed-rb-scroll">
            {activeTab === "home" && (
              <>
                <RibbonGroup label="交互模式">
                  <div className="ed-rb-row">
                    <TbBtn
                      title="编辑画布"
                      active={props.interactionMode === "inspect"}
                      onClick={() => props.onSetInteractionMode("inspect")}
                    >
                      编辑画布
                    </TbBtn>
                    <TbBtn
                      title="交互浏览"
                      active={props.interactionMode === "browse"}
                      onClick={() => props.onSetInteractionMode("browse")}
                    >
                      交互浏览
                    </TbBtn>
                  </div>
                  <div className="ed-rb-row">
                    <TbBtn title="撤销" disabled={!props.canUndo} onClick={props.onUndo}>
                      撤销
                    </TbBtn>
                    <TbBtn title="重做" disabled={!props.canRedo} onClick={props.onRedo}>
                      重做
                    </TbBtn>
                  </div>
                </RibbonGroup>

                <RibbonGroup label="画布幅面">
                  <div className="ed-rb-row">
                    {WIDTH_PRESETS.slice(0, 2).map((p) => (
                      <TbBtn
                        key={String(p.value)}
                        title={p.label}
                        active={props.canvasWidth === p.value}
                        onClick={() => props.onSetCanvasWidth(p.value)}
                      >
                        {p.label}
                      </TbBtn>
                    ))}
                  </div>
                  <div className="ed-rb-row">
                    {WIDTH_PRESETS.slice(2).map((p) => (
                      <TbBtn
                        key={String(p.value)}
                        title={p.label}
                        active={props.canvasWidth === p.value}
                        onClick={() => props.onSetCanvasWidth(p.value)}
                      >
                        {p.label}
                      </TbBtn>
                    ))}
                  </div>
                </RibbonGroup>

                <RibbonGroup label="演播与输出">
                  <div className="ed-rb-row">
                    <RibbonBigButton
                      icon="play"
                      label="演播模式"
                      title="进入章节演播模式"
                      onClick={props.onOpenPresent}
                    />
                    <RibbonBigButton
                      icon="print"
                      label="定格打印"
                      title="生成定宽动画定格打印快照"
                      onClick={props.onFrozenPrint}
                    />
                  </div>
                </RibbonGroup>

                {props.hasScriptTag && !integrityWarn && (
                  <RibbonGroup label="脚本安全">
                    <div className="ed-rb-row">
                      <RibbonBigButton
                        icon={props.trustState === "trusted" ? "unlock" : "lock"}
                        label={props.trustState === "trusted" ? "切回静态" : "信任运行"}
                        title={
                          props.trustState === "trusted"
                            ? "切回静态安全态"
                            : "信任并运行沙箱脚本"
                        }
                        disabled={props.trustBusy}
                        active={props.trustState === "trusted"}
                        onClick={props.onToggleTrust}
                      />
                    </div>
                  </RibbonGroup>
                )}
              </>
            )}

            {activeTab === "insert" && (
              <>
                <RibbonGroup label="数据与指标">
                  <div className="ed-rb-row">
                    {HTML_MICRO_COMPONENTS.slice(0, 2).map((comp) => (
                      <RibbonBigButton
                        key={comp.id}
                        icon={comp.id === "kpi_strip" ? "chart" : "table"}
                        label={comp.label}
                        title={`插入 ${comp.label}：${comp.description}`}
                        onClick={() => props.onInsertComponent(comp.id)}
                      />
                    ))}
                  </div>
                </RibbonGroup>
                <RibbonGroup label="内容与演播结构">
                  <div className="ed-rb-row">
                    {HTML_MICRO_COMPONENTS.slice(2).map((comp) => (
                      <RibbonBigButton
                        key={comp.id}
                        icon={comp.id === "callout_summary" ? "callout" : "slideNew"}
                        label={comp.label}
                        title={`插入 ${comp.label}：${comp.description}`}
                        onClick={() => props.onInsertComponent(comp.id)}
                      />
                    ))}
                  </div>
                </RibbonGroup>
                <RibbonGroup label="媒体与表格">
                  <div className="ed-rb-row">
                    <TbBtn title="插入图片" onClick={props.commands.insertImage}>
                      插入图片
                    </TbBtn>
                    <TbBtn title="替换图片" onClick={props.commands.replaceImage}>
                      替换图片
                    </TbBtn>
                  </div>
                  <div className="ed-rb-row">
                    <TbBtn title="表格加行" onClick={() => props.commands.tableAction("addRow")}>
                      加行
                    </TbBtn>
                    <TbBtn title="表格减行" onClick={() => props.commands.tableAction("delRow")}>
                      减行
                    </TbBtn>
                    <TbBtn title="表格加列" onClick={() => props.commands.tableAction("addCol")}>
                      加列
                    </TbBtn>
                    <TbBtn title="表格减列" onClick={() => props.commands.tableAction("delCol")}>
                      减列
                    </TbBtn>
                  </div>
                </RibbonGroup>
              </>
            )}

            {activeTab === "design" && (
              <>
                <RibbonGroup label="单文件主题风格">
                  <div className="ed-rb-row">
                    {HTML_THEME_PRESETS.map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        className="ed-html-theme-card"
                        title={`应用主题：${theme.label}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => props.onApplyTheme(theme.id)}
                      >
                        <span
                          className="ed-html-theme-swatch"
                          style={{
                            background: theme.tokens["--bg"],
                            borderColor: theme.tokens["--border"],
                          }}
                        >
                          <i style={{ background: theme.tokens["--accent"] }} />
                        </span>
                        <span>{theme.label}</span>
                      </button>
                    ))}
                  </div>
                </RibbonGroup>
                <RibbonGroup label="画布幅面">
                  <div className="ed-rb-row">
                    {WIDTH_PRESETS.map((p) => (
                      <TbBtn
                        key={String(p.value)}
                        title={p.label}
                        active={props.canvasWidth === p.value}
                        onClick={() => props.onSetCanvasWidth(p.value)}
                      >
                        {p.label}
                      </TbBtn>
                    ))}
                  </div>
                </RibbonGroup>
              </>
            )}

            {activeTab === "view" && (
              <>
                <RibbonGroup label="显示模式">
                  <div className="ed-rb-row">
                    <RibbonBigButton
                      icon="pageView"
                      label="画布"
                      title="仅显示画布"
                      active={props.viewLayout === "canvas"}
                      onClick={() => props.onSetViewLayout("canvas")}
                    />
                    <RibbonBigButton
                      icon="columns"
                      label="分屏源码"
                      title="画布与 CodeMirror 6 分屏"
                      active={props.viewLayout === "split"}
                      onClick={() => props.onSetViewLayout("split")}
                    />
                    <RibbonBigButton
                      icon="source"
                      label="纯源码"
                      title="全屏 CodeMirror 6 源码视图"
                      active={props.viewLayout === "source"}
                      onClick={() => props.onSetViewLayout("source")}
                    />
                  </div>
                </RibbonGroup>
                <RibbonGroup label="缩放与版式">
                  <div className="ed-rb-row">
                    <TbBtn
                      title="缩小画布"
                      onClick={() => props.commands.setZoom(Math.max(0.5, props.zoom - 0.1))}
                    >
                      缩小
                    </TbBtn>
                    <TbBtn title="重置缩放" onClick={() => props.commands.setZoom(1)}>
                      {`${Math.round(props.zoom * 100)}%`}
                    </TbBtn>
                    <TbBtn
                      title="放大画布"
                      onClick={() => props.commands.setZoom(Math.min(2, props.zoom + 0.1))}
                    >
                      放大
                    </TbBtn>
                    <TbBtn title="适应宽度" onClick={props.commands.fitWidth}>
                      适应宽度
                    </TbBtn>
                  </div>
                </RibbonGroup>
                <RibbonGroup label="预览与演播">
                  <div className="ed-rb-row">
                    <TbBtn title="重载预览" onClick={props.onReloadPreview}>
                      重载预览
                    </TbBtn>
                    <TbBtn title="演播模式" onClick={props.onOpenPresent}>
                      演播模式
                    </TbBtn>
                  </div>
                  <div className="ed-rb-row">
                    <TbBtn
                      title="Vault 大资产折叠"
                      active={props.vaultFoldEnabled}
                      onClick={() => props.onToggleVaultFold(!props.vaultFoldEnabled)}
                    >
                      {`Vault 折叠 (${props.vaultCount})`}
                    </TbBtn>
                  </div>
                </RibbonGroup>
              </>
            )}

            {activeTab === "security" && (
              <>
                <RibbonGroup label="零信任沙箱">
                  <div className="ed-rb-row">
                    {props.hasScriptTag && !integrityWarn ? (
                      <RibbonBigButton
                        icon={props.trustState === "trusted" ? "unlock" : "lock"}
                        label={props.trustState === "trusted" ? "切回静态安全态" : "信任并运行沙箱脚本"}
                        title={
                          props.trustState === "trusted"
                            ? "切回静态安全态"
                            : "信任并运行沙箱脚本"
                        }
                        disabled={props.trustBusy}
                        active={props.trustState === "trusted"}
                        onClick={props.onToggleTrust}
                      />
                    ) : (
                      <span className="ed-html-rb-note">
                        {integrityWarn
                          ? "检测到截断或摘要失配，已强制锁定静态安全态"
                          : "当前文档不含可执行脚本，安全运行中"}
                      </span>
                    )}
                  </div>
                  {props.trustError && (
                    <span className="ed-html-integrity-alert" role="alert">
                      {props.trustError}
                    </span>
                  )}
                </RibbonGroup>

                <RibbonGroup label="运行态体检">
                  <div className="ed-rb-row">
                    <RibbonBigButton
                      icon="check"
                      label="运行态体检"
                      title="真实运行态体检：脚本异常 / 断图 / 横向溢出 / 块重叠 / 空态"
                      onClick={props.onRunProbe}
                    />
                    {props.probeReport && (
                      <span
                        className={`ed-html-rb-badge ${props.probeReport.ok ? "is-trusted" : "is-warn"}`}
                        role="status"
                      >
                        {props.probeReport.ok
                          ? `体检通过 (${props.probeReport.mode === "runtime" ? "运行态" : "静态"} · ${props.probeReport.elementCount} 节点)`
                          : `体检发现 ${props.probeReport.errors.length} 错误 / ${props.probeReport.overflowSids.length} 溢出 / ${brokenAssetCount} 断图 / ${overlapCount} 重叠`}
                      </span>
                    )}
                  </div>
                </RibbonGroup>
              </>
            )}

            {activeTab === "element" && props.selectedElement && (
              <>
                <RibbonGroup label="当前选中元素">
                  <div className="ed-rb-row">
                    <span className="ed-html-inspector-tag">
                      &lt;{props.selectedElement.tag}&gt;
                      {props.selectedElement.idAttr ? `#${props.selectedElement.idAttr}` : ""} · sid #
                      {props.selectedElement.sid} · L{props.selectedElement.line}
                    </span>
                    <TbBtn title="取消选中" onClick={props.onClearSelection}>
                      取消选中
                    </TbBtn>
                  </div>
                </RibbonGroup>

                <RibbonGroup label="文本直编">
                  <div className="ed-rb-row">
                    <input
                      type="text"
                      className="ed-html-inspector-input"
                      aria-label="节点直编文本"
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          props.onCommitElementText(draftText);
                        }
                      }}
                    />
                    <TbBtn title="应用文本" active onClick={() => props.onCommitElementText(draftText)}>
                      应用文本
                    </TbBtn>
                  </div>
                </RibbonGroup>

                <RibbonGroup label="样式微调">
                  <div className="ed-rb-row">
                    <select
                      className="ed-html-size-select"
                      aria-label="字号预设"
                      value={fontSize}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFontSize(val);
                        if (val) props.onCommitElementStyle({ "font-size": val });
                      }}
                    >
                      <option value="">字号</option>
                      {ELEMENT_FONT_SIZES.map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                    <TbBtn
                      title="加粗"
                      onClick={() => props.onCommitElementStyle({ "font-weight": "700" })}
                    >
                      <strong>B</strong>
                    </TbBtn>
                    <TbBtn
                      title="左对齐"
                      onClick={() => props.onCommitElementStyle({ "text-align": "left" })}
                    >
                      左
                    </TbBtn>
                    <TbBtn
                      title="居中对齐"
                      onClick={() => props.onCommitElementStyle({ "text-align": "center" })}
                    >
                      中
                    </TbBtn>
                    <TbBtn
                      title="右对齐"
                      onClick={() => props.onCommitElementStyle({ "text-align": "right" })}
                    >
                      右
                    </TbBtn>
                  </div>
                  <div className="ed-rb-row" role="group" aria-label="字色快捷色板">
                    {ELEMENT_COLOR_SWATCHES.map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        className={"ed-html-color-swatch" + (textColor === sw.hex ? " active" : "")}
                        style={{ backgroundColor: sw.hex }}
                        title={`字色：${sw.label} (${sw.hex})`}
                        aria-label={`字色 ${sw.label}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setTextColor(sw.hex);
                          props.onCommitElementStyle({ color: sw.hex });
                        }}
                      />
                    ))}
                  </div>
                </RibbonGroup>

                <RibbonGroup label="行内格式">
                  <div className="ed-rb-row">
                    <TbBtn title="斜体" onClick={props.commands.toggleItalic}>
                      <em>I</em>
                    </TbBtn>
                    <TbBtn title="下划线" onClick={props.commands.toggleUnderline}>
                      <u>U</u>
                    </TbBtn>
                    <TbBtn title="删除线" onClick={props.commands.toggleStrike}>
                      <s>S</s>
                    </TbBtn>
                    <TbBtn title="行内代码" onClick={props.commands.wrapInlineCode}>
                      {"</>"}
                    </TbBtn>
                    <TbBtn title="无序列表" onClick={() => props.commands.convertList("ul")}>
                      无序列表
                    </TbBtn>
                    <TbBtn title="有序列表" onClick={() => props.commands.convertList("ol")}>
                      有序列表
                    </TbBtn>
                    <TbBtn title="插入链接" onClick={props.commands.insertLink}>
                      链接
                    </TbBtn>
                  </div>
                </RibbonGroup>

                <RibbonGroup label="结构排列">
                  <div className="ed-rb-row">
                    <TbBtn title="上移" disabled={!props.canMovePrev} onClick={props.onMoveElementPrev}>
                      上移
                    </TbBtn>
                    <TbBtn title="下移" disabled={!props.canMoveNext} onClick={props.onMoveElementNext}>
                      下移
                    </TbBtn>
                    <TbBtn title="删除节点" onClick={props.onRemoveElement}>
                      删除节点
                    </TbBtn>
                  </div>
                  {props.inspectorError && (
                    <span className="ed-html-integrity-alert" role="alert">
                      {props.inspectorError}
                    </span>
                  )}
                </RibbonGroup>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
