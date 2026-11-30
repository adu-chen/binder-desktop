import { BinderMark } from "../brand/BinderMark";
import { WorkspaceMenu } from "./WorkspaceMenu";

/**
 * Left Rail（44px）· A-SYS-C-T-02 §3 界面分区（PI-FE-02）。
 * 4 大模块导航 + 顶部 Logo workspace 菜单 + 底部时间轴/设置工具区。
 * 大纲不是一级模块：它是工作区侧栏内的子视图，由 FileTree/OutlinePanel 头部的
 * 「工作区 / 大纲」页签切换；因此 RAIL_ITEMS 不包含 outline。
 *
 * 激活面板（activePanel）是**视图层导航态**，由上层 Workbench 本地持有——
 * 不属 X-FORBID-007 限制的"权威业务状态"（导航选择不是后端可漂移的业务态），故不投影后端。
 * 各面板的业务内容（文件树/记忆/知识等）才经各自 Store 投影后端（后续 PI）。
 */

/** 侧栏面板；pages / outline 是工作区内的同级子视图，不占模块栏。 */
export type RailPanelId = "files" | "pages" | "outline" | "memory" | "knowledge" | "templates" | "timeline";

interface RailItem {
  id: RailPanelId;
  glyph: string;
  num: string;
  label: string;
}

const RAIL_ITEMS: RailItem[] = [
  { id: "files", glyph: "WS", num: "I·A", label: "工作区" },
  { id: "memory", glyph: "ME", num: "I·B", label: "记忆库" },
  { id: "knowledge", glyph: "KN", num: "I·C", label: "知识库" },
  { id: "templates", glyph: "TM", num: "I·D", label: "模板库" },
];

interface LeftRailProps {
  active: RailPanelId;
  onChange: (id: RailPanelId) => void;
  /** 底部设置按钮：打开全局设置（当前承载模型配置，MODEL-CONFIG-01）。 */
  onOpenSettings?: () => void;
}

export function LeftRail({ active, onChange, onOpenSettings }: LeftRailProps) {
  return (
    <nav className="rail" aria-label="模块导航" data-ui-target="nav-rail" data-tauri-drag-region>
      <div className="rail-logo">
        <WorkspaceMenu
          placement="rail"
          trigger={<BinderMark size={28} variant="accented" />}
          triggerClassName="rail-logo-trigger"
          triggerTitle="workspace 菜单"
        />
      </div>
      {RAIL_ITEMS.map((it) => (
        <button
          key={it.id}
          className={`rail-btn${active === it.id ? " active" : ""}`}
          data-ui-target={`nav-${it.id}-btn`}
          onClick={() => onChange(it.id)}
          title={it.label}
          aria-pressed={active === it.id}
        >
          <span className="rail-btn-glyph">{it.glyph}</span>
          <span className="rail-btn-num">{it.num}</span>
        </button>
      ))}
      <div className="rail-spacer" />
      {/* 时间轴与设置同属底部工具区；外显样式对齐设置按钮，点击仍切换到时间轴面板。 */}
      <button
        className={"rail-btn rail-settings rail-timeline" + (active === "timeline" ? " active" : "")}
        data-ui-target="nav-timeline-btn"
        title="时间轴"
        aria-pressed={active === "timeline"}
        onClick={() => onChange("timeline")}
      >
        <span className="rail-btn-glyph">·</span>
        <span className="rail-btn-num">TL</span>
      </button>
      <button
        className="rail-btn rail-settings"
        data-ui-target="nav-settings-btn"
        title="设置"
        onClick={onOpenSettings}
      >
        <span className="rail-btn-glyph">·</span>
        <span className="rail-btn-num">SET</span>
      </button>
    </nav>
  );
}
