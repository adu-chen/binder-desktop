import { useEffect, useRef, useState } from "react";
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

export type WorkbenchPaneId = "side" | "editor" | "agent";

interface LeftRailProps {
  active: RailPanelId;
  onChange: (id: RailPanelId) => void;
  /** 三栏窗口显隐态与切换回调（至少保留一个可见窗口）。 */
  paneVisibility?: { side: boolean; editor: boolean; agent: boolean };
  onTogglePane?: (pane: WorkbenchPaneId) => void;
  /** 底部设置按钮：打开全局设置（当前承载模型配置，MODEL-CONFIG-01）。 */
  onOpenSettings?: () => void;
}

export function LeftRail({ active, onChange, paneVisibility, onTogglePane, onOpenSettings }: LeftRailProps) {
  const [paneTogglesOpen, setPaneTogglesOpen] = useState(false);
  const paneGroupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!paneTogglesOpen) return;
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && paneGroupRef.current?.contains(target)) return;
      setPaneTogglesOpen(false);
    };
    document.addEventListener("pointerdown", onOutside, true);
    return () => document.removeEventListener("pointerdown", onOutside, true);
  }, [paneTogglesOpen]);

  const visibleCount = paneVisibility
    ? Number(paneVisibility.side) + Number(paneVisibility.editor) + Number(paneVisibility.agent)
    : 3;
  const sideLocked = Boolean(paneVisibility?.side && visibleCount <= 1);
  const editorLocked = Boolean(paneVisibility?.editor && visibleCount <= 1);
  const agentLocked = Boolean(paneVisibility?.agent && visibleCount <= 1);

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
      {RAIL_ITEMS.map((it) => {
        const isWorkspace = it.id === "files";
        const isActive = isWorkspace
          ? active === "files" || active === "pages" || active === "outline"
          : active === it.id;
        if (isWorkspace) {
          return (
            <div
              key={it.id}
              className={`rail-ws-group${isActive ? " is-expanded" : ""}`}
            >
              <button
                className={`rail-btn${isActive ? " active" : ""}`}
                data-ui-target={`nav-${it.id}-btn`}
                onClick={() => onChange(it.id)}
                title={it.label}
                aria-pressed={isActive}
              >
                <span className="rail-btn-glyph">{it.glyph}</span>
                <span className="rail-btn-num">{it.num}</span>
              </button>
              {isActive && (
                <div
                  className="rail-ws-modes"
                  role="group"
                  aria-label="工作台模式"
                >
                  <button
                    type="button"
                    className="rail-ws-mode active"
                    data-ui-target="nav-ws-mode-edit"
                    aria-pressed={true}
                    title="编辑模式（agent-edit-1.0 · 当前激活）"
                    onClick={() => {}}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="rail-ws-mode is-placeholder"
                    data-ui-target="nav-ws-mode-build"
                    aria-pressed={false}
                    aria-disabled="true"
                    title="构建模式（规划中，暂未开放）"
                    onClick={(event) => event.preventDefault()}
                  >
                    构建
                  </button>
                </div>
              )}
            </div>
          );
        }
        return (
          <button
            key={it.id}
            className={`rail-btn${isActive ? " active" : ""}`}
            data-ui-target={`nav-${it.id}-btn`}
            onClick={() => onChange(it.id)}
            title={it.label}
            aria-pressed={isActive}
          >
            <span className="rail-btn-glyph">{it.glyph}</span>
            <span className="rail-btn-num">{it.num}</span>
          </button>
        );
      })}
      <div className="rail-spacer" />
      {paneVisibility && onTogglePane && (
        <div
          ref={paneGroupRef}
          className={`rail-pane-toggles${paneTogglesOpen ? " is-open" : ""}`}
          role="group"
          aria-label="窗口显隐控制"
        >
          {paneTogglesOpen && (
            <div className="rail-pane-items">
              <button
                type="button"
                className="app-pane-toggle rail-pane-btn"
                aria-label="文件树侧栏"
                aria-controls="workbench-side"
                aria-pressed={paneVisibility.side}
                disabled={sideLocked}
                title={sideLocked ? "至少保留一个可见窗口" : paneVisibility.side ? "隐藏文件树侧栏" : "显示文件树侧栏"}
                onClick={() => onTogglePane("side")}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3.5" y="5" width="17" height="14" rx="2" />
                  <path d="M9 5v14" />
                  <path d="M5.5 9h1.5M5.5 12h1.5M5.5 15h1.5" />
                </svg>
              </button>
              <button
                type="button"
                className="app-pane-toggle rail-pane-btn"
                aria-label="编辑器窗口"
                aria-controls="workbench-editor"
                aria-pressed={paneVisibility.editor}
                disabled={editorLocked}
                title={editorLocked ? "至少保留一个可见窗口" : paneVisibility.editor ? "隐藏编辑器窗口" : "显示编辑器窗口"}
                onClick={() => onTogglePane("editor")}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3.5" y="5" width="17" height="14" rx="2" />
                  <path d="M8.5 5v14M15.5 5v14" />
                </svg>
              </button>
              <button
                type="button"
                className="app-pane-toggle rail-pane-btn"
                aria-label="Agent 窗口"
                aria-controls="workbench-agent"
                aria-pressed={paneVisibility.agent}
                disabled={agentLocked}
                title={agentLocked ? "至少保留一个可见窗口" : paneVisibility.agent ? "隐藏 Agent 窗口" : "显示 Agent 窗口"}
                onClick={() => onTogglePane("agent")}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3.5" y="5" width="17" height="14" rx="2" />
                  <path d="M15 5v14" />
                  <path d="M17.5 10h1M17.5 14h1" />
                </svg>
              </button>
            </div>
          )}
          <button
            type="button"
            className={`app-pane-toggle rail-pane-trigger${paneTogglesOpen ? " active" : ""}`}
            aria-label="窗口布局控制"
            aria-expanded={paneTogglesOpen}
            title={paneTogglesOpen ? "收起窗口控制" : "展开窗口显示/隐藏控制"}
            onClick={() => setPaneTogglesOpen((open) => !open)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3.5" y="5" width="17" height="14" rx="2" />
              <path d="M9 5v14M15 5v14" />
            </svg>
          </button>
        </div>
      )}
      {/* 底部图标工具区：时间轴与设置，与上方窗口布局图标统一为线性 SVG。 */}
      <button
        type="button"
        className={"rail-btn rail-settings rail-timeline" + (active === "timeline" ? " active" : "")}
        data-ui-target="nav-timeline-btn"
        title="时间轴"
        aria-label="时间轴"
        aria-pressed={active === "timeline"}
        onClick={() => onChange("timeline")}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 5v14" />
          <circle cx="7" cy="6.5" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="7" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="7" cy="17.5" r="1.6" fill="currentColor" stroke="none" />
          <path d="M11.5 6.5h7M11.5 12h5.5M11.5 17.5h7" />
        </svg>
      </button>
      <button
        type="button"
        className="rail-btn rail-settings"
        data-ui-target="nav-settings-btn"
        title="设置"
        aria-label="设置"
        onClick={onOpenSettings}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
    </nav>
  );
}
