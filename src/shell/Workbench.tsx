import { useEffect, useState, type CSSProperties } from "react";
import { useWorkspaceShell } from "../store/workspaceShell";
import { LeftRail, type RailPanelId } from "../components/shell/LeftRail";
import { Splitter } from "../components/shell/Splitter";
import { layoutStore, useLayoutStore } from "../store/layoutStore";
import { AppTitleBar } from "../components/shell/AppTitleBar";
import { FileTree } from "../components/ws/FileTree";
import { TimelinePanel } from "../components/ws/TimelinePanel";
import { MemoryPanel } from "../components/ws/MemoryPanel";
import { PrvPanel } from "../components/prv/PrvPanel";
import { TabStrip } from "../components/shell/TabStrip";
import { useTabsStore } from "../store/tabsStore";
import { Editor } from "../components/ed/Editor";
import { OutlinePanel } from "../components/ed/OutlinePanel";
import { AgentPanel } from "../components/ag/AgentPanel";
import { ModelConfig } from "../components/ag/ModelConfig";
import { startSmListeners, stopSmListeners } from "../services/smListeners";

/**
 * 主工作台（A-SYS-C-T-02 §3/§4 界面分区与全局布局）。有活动 workspace 后的主界面。
 * 布局 CSS Grid（PI-FE-01）：titlebar / work(rail·side·center·chat)；
 * 批量裁决条已移入代理编辑面板输入框上方（PI-AG-UI-01，原全局 diffstrip 移除）。
 * 全局底部状态栏已移除；编辑器自身状态栏保留在编辑区底部。
 * Left Rail（PI-FE-02）已接入；side/center/chat 内容由后续 PI 填充。
 * activePanel 是视图层导航态（本地持有，非 X-FORBID-007 限制的权威业务态）。
 */
/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-002
 * type:     RB
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=ActiveWorkspaceProjectionAndViewNavigationState | out=WorkspaceBoundWorkbenchPanels | delegate=startSmListeners,stopSmListeners | does_not=store_workspace_control_state_locally
 */
export function Workbench() {
  const { activeWorkspace } = useWorkspaceShell();
  const [activePanel, setActivePanel] = useState<RailPanelId>("files");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editorVisible, setEditorVisible] = useState(true);
  const [agentVisible, setAgentVisible] = useState(true);
  // 三栏宽度（可拖动自适应，视图态）：side/chat 像素宽由 CSS 变量驱动，center 取剩余 1fr。
  const { sideW, chatW } = useLayoutStore();
  const { tabs, activeTabId } = useTabsStore();
  const activeTab = tabs.find((t) => t.id === activeTabId);
  // 面板重挂键：workspace 变更即重挂 FileTree/Editor/AgentPanel，载入新项目内容。
  const wsKey = activeWorkspace?.workspaceId ?? "none";
  // 启动状态机广播监听（A-CORE-X-L-04 §5.5 · X-FORBID-007）：后端 SM-* 转移经 IPC 投影到 store。
  useEffect(() => {
    void startSmListeners();
    return () => stopSmListeners();
  }, []);

  const hidePane: CSSProperties = {
    position: "absolute",
    gridArea: "auto",
    inset: "0 auto auto 0",
    visibility: "hidden",
    pointerEvents: "none",
    height: "100%",
  };
  const editorTrack = editorVisible ? "minmax(0, 1fr)" : "0px";
  const agentTrack = agentVisible ? (editorVisible ? "var(--chat-w)" : "minmax(0, 1fr)") : "0px";

  return (
    <div
      className="workbench"
      style={{ "--side-w": `${sideW}px`, "--chat-w": `${chatW}px` } as CSSProperties}
    >
      <AppTitleBar />

      <div className="workbench-pane-toggles">
        <button
          type="button"
          className="app-pane-toggle"
          aria-label="编辑器窗口"
          aria-controls="workbench-editor"
          aria-pressed={editorVisible}
          title={editorVisible ? "隐藏编辑器窗口" : "显示编辑器窗口"}
          onClick={() => setEditorVisible((visible) => !visible)}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="5" width="17" height="14" rx="2" />
            <path d="M9 5v14" />
          </svg>
        </button>
        <button
          type="button"
          className="app-pane-toggle"
          aria-label="Agent 窗口"
          aria-controls="workbench-agent"
          aria-pressed={agentVisible}
          title={agentVisible ? "隐藏 Agent 窗口" : "显示 Agent 窗口"}
          onClick={() => setAgentVisible((visible) => !visible)}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3.5" y="5" width="17" height="14" rx="2" />
            <path d="M15 5v14" />
          </svg>
        </button>
      </div>

      <div className="work" style={{
        position: "relative",
        gridTemplateColumns: `var(--rail-w) var(--side-w) ${editorVisible || agentVisible ? "var(--gutter-w)" : "0px"} ${editorTrack} ${editorVisible && agentVisible ? "var(--gutter-w)" : "0px"} ${agentTrack}`,
      }}>
        <LeftRail active={activePanel} onChange={setActivePanel} onOpenSettings={() => setSettingsOpen(true)} />
        <aside className="side">
          {activePanel === "files" ? (
            // 按 workspaceId 重挂：切换项目即刷新文件树为新项目内容（PI-FE-10）。
            <FileTree key={wsKey} />
          ) : activePanel === "outline" ? (
            <OutlinePanel />
          ) : activePanel === "timeline" ? (
            <TimelinePanel key={wsKey} />
          ) : activePanel === "memory" ? (
            // 记忆库（BR-SYS-DATA-007 / TERM-AST-002）：显式选择条目注入输入区。
            <MemoryPanel key={wsKey} />
          ) : (
            // 其余面板（知识/模板）由后续 PI 填充
            <span className="label">{activePanel}</span>
          )}
        </aside>
        {(editorVisible || agentVisible) && <Splitter
          className="gut-left"
          ariaLabel="调整侧栏宽度"
          onResize={(dx) => layoutStore.setSideW(layoutStore.getSnapshot().sideW + dx)}
          onReset={() => layoutStore.resetSide()}
        />}
        <main id="workbench-editor" className="center" aria-hidden={!editorVisible}
          style={editorVisible ? undefined : {
            ...hidePane, width: "max(1px, calc(100% - var(--rail-w) - var(--side-w) - var(--chat-w) - 2 * var(--gutter-w)))",
          }}>
          <TabStrip />
          {activeTab?.kind === "preview" ? (
            <PrvPanel key={activeTab.path} path={activeTab.path} />
          ) : (
            <Editor key={wsKey} />
          )}
        </main>
        {editorVisible && agentVisible && <Splitter
          className="gut-right"
          ariaLabel="调整代理编辑面板宽度"
          onResize={(dx) => layoutStore.setChatW(layoutStore.getSnapshot().chatW - dx)}
          onReset={() => layoutStore.resetChat()}
        />}
        <aside id="workbench-agent" className="chat" aria-hidden={!agentVisible}
          style={agentVisible ? undefined : { ...hidePane, width: "var(--chat-w)" }}>
          <AgentPanel key={wsKey} />
        </aside>
      </div>

      {settingsOpen && <ModelConfig onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
