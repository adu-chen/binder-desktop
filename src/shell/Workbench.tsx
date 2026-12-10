import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { workspaceShell, useWorkspaceShell } from "../store/workspaceShell";
import { LeftRail, type RailPanelId } from "../components/shell/LeftRail";
import { Splitter } from "../components/shell/Splitter";
import { layoutStore, useLayoutStore } from "../store/layoutStore";
import { AppTitleBar } from "../components/shell/AppTitleBar";
import { FileTree } from "../components/ws/FileTree";
import { TimelinePanel } from "../components/ws/TimelinePanel";
import { MemoryPanel } from "../components/ws/MemoryPanel";
import { PrvPanel } from "../components/prv/PrvPanel";
import { TabStrip } from "../components/shell/TabStrip";
import { tabsStore, useTabsStore } from "../store/tabsStore";
import { acctStore } from "../store/acctStore";
import { edStore, isDirtyTabState } from "../store/edStore";
import { pptxNavStore } from "../store/pptxNavStore";
import { Editor } from "../components/ed/Editor";
import { PlainTextEditor } from "../components/ed/PlainTextEditor";
import { HtmlCanvasEditor } from "../components/ed/HtmlCanvasEditor";
import { PptxEditor } from "../components/ed/PptxEditor";
import { SheetEditor } from "../components/ed/SheetEditor";
import { resolveEditorHostKind } from "../components/ed/editorHostRegistry";
import { isExternalSessionDirty } from "../services/edSessionAdapter";
import { OutlinePanel, resolveSidebarCapabilities } from "../components/ed/OutlinePanel";
import { AgentPanel } from "../components/ag/AgentPanel";
import { AgentSessionsPanel } from "../components/ag/AgentSessionsPanel";
import { SettingsModal } from "../components/settings/SettingsModal";
import { startSmListeners, stopSmListeners } from "../services/smListeners";
import { startUiAgentBridge, stopUiAgentBridge } from "../services/uiAgentBridge";
import { registerUiCommandHandler, triggerUiSpotlight } from "../services/uiCommandRegistry";
import { registerCommands, scheduleNativeMenuSync } from "../services/commandRegistry";
import { saveAllOpenDocuments } from "../services/edService";
import { onBinderEvent } from "../services/binderEvents";
import { startUserInteractionLock, stopUserInteractionLock } from "../services/uiInteractionLock";
import { registerWorkbenchSnapshotProvider } from "../services/uiSnapshot";
import { UiSpotlightOverlay } from "../components/shell/UiSpotlightOverlay";
import { WorkspaceSaveAll } from "../components/shell/WorkspaceSaveAll";
import { useAgStoreSelector } from "../store/agStore";
import { startAgentFloatHost } from "../services/agentFloatBridge";
import { initReferenceDragBridge } from "../services/referenceDrag";

/**
 * 主工作台（A-SYS-C-T-02 §3/§4 界面分区与全局布局）。有活动 workspace 后的主界面。
 * 布局 CSS Grid（PI-FE-01）：titlebar / work(rail·side·center·chat)；
 * 批量裁决条已移入代理编辑面板输入框上方（PI-AG-UI-01，原全局 diffstrip 移除）。
 * 全局底部状态栏已移除；编辑器自身状态栏保留在编辑区底部。
 * Left Rail（PI-FE-02）已接入；side/center/chat 内容由后续 PI 填充。
 * 大纲不是一级模块：它作为工作区侧栏内的子视图，由「工作区 / 大纲」页签切换；
 * 两个页签下模块栏的 WS 项都保持激活。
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
  const { activeWorkspace, notice } = useWorkspaceShell();
  const [activePanel, setActivePanel] = useState<RailPanelId>("files");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<import("../components/settings/SettingsModal").SettingsTabId>("models");
  const [sideVisible, setSideVisible] = useState(true);
  const [editorVisible, setEditorVisible] = useState(true);
  const [agentVisible, setAgentVisible] = useState(true);
  const [dockPreviewActive, setDockPreviewActive] = useState(false);
  const [selectedTreeItem, setSelectedTreeItem] = useState<{ relPath: string; isDir: boolean } | null>(null);
  const dockedSessionId = useAgStoreSelector((s) => s.dockedSessionId);
  const prevDockedSessionIdRef = useRef<string | null>(dockedSessionId);
  // 三栏宽度（可拖动自适应，视图态）：side/chat 像素宽由 CSS 变量驱动，center 取剩余 1fr。
  const { sideW, chatW } = useLayoutStore();
  const { tabs, activeTabId } = useTabsStore();
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const prevTabsRef = useRef({
    count: tabs.length,
    activeId: activeTabId,
  });

  // 无编辑器标签时复用现有 editorVisible 隐藏编辑区；打开或激活文档时自动显示。
  // 关闭非最后一个标签、或在有标签时手动隐藏，不因 tab 数变化强制改变用户选择。
  useLayoutEffect(() => {
    const prev = prevTabsRef.current;
    if (tabs.length === 0) {
      setEditorVisible(false);
      // 防止关闭最后一个标签后三栏全部隐藏：至少恢复显示文件树侧栏
      if (!sideVisible && !agentVisible) {
        setSideVisible(true);
      }
    } else if (prev.count === 0 || activeTabId !== prev.activeId) {
      setEditorVisible(true);
      const nextActiveTab = tabs.find((t) => t.id === activeTabId);
      const nextEditFormat = nextActiveTab
        ? edStore.getSnapshot().sessions[nextActiveTab.path]?.editFormat
        : undefined;
      if (nextActiveTab && resolveEditorHostKind(nextActiveTab.kind, nextEditFormat, nextActiveTab.path) === "pptx") {
        // 打开/切入 PPTX 演示文稿时，左侧栏自动切换至「缩略图」页签，为主画布释放视口。
        setActivePanel("pages");
      }
    }
    prevTabsRef.current = {
      count: tabs.length,
      activeId: activeTabId,
    };
  }, [tabs, activeTabId]);

  useEffect(() => {
    return pptxNavStore.onFocusSidebar(() => {
      const snap = pptxNavStore.getSnapshot();
      setActivePanel(snap?.mode === "outline" ? "outline" : "pages");
    });
  }, []);

  // AgentPanel/其他面板直达设置页签（binder:open-settings）。
  useEffect(() => {
    return onBinderEvent("binder:open-settings", (detail) => {
      setSettingsTab(detail.tab);
      setSettingsOpen(true);
    });
  }, []);

  // 停靠会话拖出悬浮后自动收起右侧停靠槽；吸附回停靠或从列表新开停靠会话时自动展开。
  useEffect(() => {
    const prev = prevDockedSessionIdRef.current;
    if (prev && !dockedSessionId) {
      setAgentVisible(false);
      if (!sideVisible && !editorVisible) {
        setSideVisible(true);
      }
    } else if (!prev && dockedSessionId) {
      setAgentVisible(true);
    }
    prevDockedSessionIdRef.current = dockedSessionId;
  }, [dockedSessionId]);
  // 面板重挂键：workspace 变更即重挂 FileTree/Editor/AgentPanel，载入新项目内容。
  const wsKey = activeWorkspace?.workspaceId ?? "none";
  // 启动状态机广播监听（A-CORE-X-L-04 §5.5 · X-FORBID-007）与前端 UI 代理桥接（SYS-UI-BRIDGE）。
  const shellSnapshotRef = useRef({
    activePanel,
    sideVisible,
    editorVisible,
    agentVisible,
    activeModal: settingsOpen ? "model_config" : null as string | null,
  });
  shellSnapshotRef.current = {
    activePanel,
    sideVisible,
    editorVisible,
    agentVisible,
    activeModal: settingsOpen ? "model_config" : null,
  };

  // SYS-IC-01：注册工作台级交互命令（零占位，全部绑定现有真实功能）。
  useEffect(() => {
    const unregisterWorkbenchCommands = registerCommands([
      {
        id: "app.settings",
        label: "设置",
        category: "file",
        shortcut: "Mod+,",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        run: () => {
          setSettingsTab("models");
          setSettingsOpen(true);
        },
      },
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        disabled: () => tabsStore.getSnapshot().tabs.length === 0,
        run: () => {
          void saveAllOpenDocuments();
        },
      },
      {
        id: "doc.save_all",
        label: "全部保存",
        category: "file",
        shortcut: "Mod+Shift+S",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        disabled: () => tabsStore.getSnapshot().tabs.length === 0,
        run: () => {
          void saveAllOpenDocuments();
        },
      },
      {
        id: "tab.close",
        label: "关闭标签页",
        category: "file",
        shortcut: "Mod+W",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        disabled: () => tabsStore.getSnapshot().tabs.length === 0,
        run: () => {
          const snap = tabsStore.getSnapshot();
          if (snap.activeTabId) {
            tabsStore.close(snap.activeTabId);
          }
        },
      },
      {
        id: "view.toggle_sidebar",
        label: "显示/隐藏侧栏",
        category: "view",
        shortcut: "Mod+Alt+B",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        checked: () => shellSnapshotRef.current.sideVisible,
        run: () => {
          setSideVisible((prev) => {
            if (prev && !shellSnapshotRef.current.editorVisible && !shellSnapshotRef.current.agentVisible) {
              return true;
            }
            return !prev;
          });
        },
      },
      {
        id: "view.toggle_agent",
        label: "显示/隐藏 Agent 面板",
        category: "view",
        shortcut: "Mod+\\",
        scope: "workbench",
        allowInInput: true,
        nativeMenu: true,
        checked: () => shellSnapshotRef.current.agentVisible,
        run: () => {
          setAgentVisible((prev) => {
            if (prev && !shellSnapshotRef.current.sideVisible && !shellSnapshotRef.current.editorVisible) {
              return true;
            }
            return !prev;
          });
        },
      },
      {
        id: "view.panel.files",
        label: "切换到工作区文件树",
        category: "navigation",
        scope: "workbench",
        run: () => {
          setActivePanel("files");
          setSideVisible(true);
        },
      },
      {
        id: "view.panel.agent",
        label: "切换到 Agent 会话列表",
        category: "navigation",
        scope: "workbench",
        run: () => {
          setActivePanel("agent");
          setSideVisible(true);
        },
      },
      {
        id: "view.panel.memory",
        label: "切换到记忆库",
        category: "navigation",
        scope: "workbench",
        run: () => {
          setActivePanel("memory");
          setSideVisible(true);
        },
      },
      {
        id: "view.panel.timeline",
        label: "切换到时间线",
        category: "navigation",
        scope: "workbench",
        run: () => {
          setActivePanel("timeline");
          setSideVisible(true);
        },
      },
    ]);
    return () => {
      unregisterWorkbenchCommands();
      scheduleNativeMenuSync(() => [
        { id: "app.settings", enabled: false },
        { id: "doc.save", enabled: false },
        { id: "doc.save_all", enabled: false },
        { id: "tab.close", enabled: false },
        { id: "view.toggle_sidebar", enabled: false, checked: false },
        { id: "view.toggle_agent", enabled: false, checked: false },
      ]);
    };
  }, []);

  // 同步工作台原生菜单项的动态启停与勾选状态。
  useEffect(() => {
    const hasOpenTabs = tabs.length > 0;
    scheduleNativeMenuSync(() => [
      { id: "app.settings", enabled: true },
      { id: "doc.save", enabled: hasOpenTabs },
      { id: "doc.save_all", enabled: hasOpenTabs },
      { id: "tab.close", enabled: hasOpenTabs },
      { id: "view.toggle_sidebar", enabled: true, checked: sideVisible },
      { id: "view.toggle_agent", enabled: true, checked: agentVisible },
    ]);
  }, [tabs.length, sideVisible, agentVisible, activeWorkspace?.workspaceId]);
  useEffect(() => {
    registerWorkbenchSnapshotProvider(() => shellSnapshotRef.current);
    registerUiCommandHandler("ui.panel.switch", (params) => {
      const raw = typeof params.panel === "string" ? params.panel.trim() : "files";
      const aliasMap: Record<string, RailPanelId> = {
        ws: "files",
        files: "files",
        ag: "agent",
        agent: "agent",
        pages: "pages",
        outline: "outline",
        ast: "memory",
        memory: "memory",
        kb: "knowledge",
        knowledge: "knowledge",
        eff: "efficiency",
        efficiency: "efficiency",
        tpl: "efficiency",
        templates: "efficiency",
        ext: "extensions",
        extensions: "extensions",
        timeline: "timeline",
      };
      const resolved = aliasMap[raw];
      if (!resolved) {
        const err = new Error(`不支持的侧栏面板：${raw}`) as Error & { code?: string };
        err.code = "UI_COMMAND_INVALID_PARAMS";
        throw err;
      }
      setActivePanel(resolved);
      return { activePanel: resolved };
    });
    const unlistenSidePanel = onBinderEvent("binder:side-panel-tab", (detail) => {
      if (detail?.tab === "files" || detail?.tab === "pages" || detail?.tab === "outline") {
        setActivePanel(detail.tab);
      }
    });
    registerUiCommandHandler("ui.layout.toggleEditor", (params) => {
      const next =
        typeof params.visible === "boolean"
          ? params.visible
          : !shellSnapshotRef.current.editorVisible;
      setEditorVisible(next);
      return { editorVisible: next };
    });
    registerUiCommandHandler("ui.modal.open", (params) => {
      const modal = typeof params.modal === "string" ? params.modal : "";
      if (modal === "model_config") {
        setSettingsTab("models");
        setSettingsOpen(true);
        return { modal, opened: true };
      }
      if (modal === "timeline") {
        setActivePanel("timeline" as RailPanelId);
        return { modal, opened: true };
      }
      if (modal === "print" && typeof window !== "undefined" && typeof window.print === "function") {
        window.print();
        return { modal, opened: true };
      }
      const err = new Error(`当前界面无独立弹窗入口：${modal}，请使用 ui_highlight_target 引导用户操作工具栏`) as Error & { code?: string };
      err.code = "UI_MODAL_UNAVAILABLE";
      throw err;
    });
    registerUiCommandHandler("ui.editor.scrollTo", async (params) => {
      if (typeof document === "undefined") {
        throw new Error("当前运行环境无可用 DOM 视口");
      }
      const requestedPath = typeof params.path === "string" ? params.path.trim() : "";
      if (requestedPath) {
        const snap = tabsStore.getSnapshot();
        const activeTab = snap.tabs.find((t) => t.id === snap.activeTabId);
        if (!activeTab || activeTab.path !== requestedPath) {
          const existing = snap.tabs.find((t) => t.path === requestedPath);
          if (existing) tabsStore.activate(existing.id);
          else tabsStore.openDoc(requestedPath);
          await new Promise((resolve) => setTimeout(resolve, 90));
        }
      }
      const blockId = typeof params.blockId === "string" ? params.blockId.trim() : "";
      const heading = typeof params.heading === "string" ? params.heading.trim() : "";
      const pageIndex = typeof params.pageIndex === "number" ? params.pageIndex : null;
      const highlight = params.highlight !== false;
      let target: Element | null = null;
      if (blockId) {
        const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(blockId)
          : blockId.replace(/"/g, '\\"');
        target = document.querySelector(`[data-block-id="${escaped}"]`);
      } else if (heading) {
        const lowerHeading = heading.toLowerCase();
        const headings = Array.from(document.querySelectorAll(".ed-canvas h1, .ed-canvas h2, .ed-canvas h3, .ed-canvas h4, .ed-canvas h5, .ed-canvas h6, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6"));
        target = headings.find((el) => (el.textContent || "").trim().toLowerCase().includes(lowerHeading)) ?? null;
      } else if (pageIndex !== null && pageIndex >= 1) {
        const pages = document.querySelectorAll("[data-page-index], .doc-page, .docx-page, .pptx-slide-canvas");
        target = pages[pageIndex - 1] ?? null;
      }
      if (!target) {
        const err = new Error("未在当前视口找到目标定位元素") as Error & { code?: string };
        err.code = "UI_SCROLL_TARGET_NOT_FOUND";
        throw err;
      }
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      if (highlight && target instanceof HTMLElement) {
        const spotlightId =
          blockId || target.getAttribute("data-block-id")?.trim() || "";
        if (spotlightId) {
          // 改用独立 fixed 视口浮层（UiSpotlightOverlay）渲染高亮呼吸框，彻底避免 ProseMirror 重渲染剥离 class 或 overflow:hidden 裁剪
          triggerUiSpotlight(spotlightId, "已定位到目标位置", 5000);
        } else {
          target.classList.remove("ed-block-locate-pulse");
          void target.offsetWidth;
          target.classList.add("ed-block-locate-pulse");
          window.setTimeout(() => {
            target?.classList.remove("ed-block-locate-pulse");
          }, 3200);
        }
      }
      return {
        scrolled: true,
        highlighted: Boolean(highlight && target instanceof HTMLElement),
        blockId: blockId || null,
        heading: heading || null,
        pageIndex,
        path: requestedPath || edStore.getSnapshot().activePath || null,
      };
    });
    registerUiCommandHandler("ui.view.switchMode", (params) => {
      const mode = typeof params.mode === "string" ? params.mode : "";
      const activePath = edStore.getSnapshot().activePath;
      if (!activePath) {
        const err = new Error("当前无活动文档，无法切换视图模式") as Error & { code?: string };
        err.code = "UI_NO_ACTIVE_DOC";
        throw err;
      }
      if (mode === "source") {
        edStore.setSourceView(activePath, true);
        return { path: activePath, mode: "source" };
      }
      if (mode === "edit" || mode === "wysiwyg") {
        edStore.setSourceView(activePath, false);
        return { path: activePath, mode: "edit" };
      }
      const err = new Error(`不支持的视图模式切换：${mode}`) as Error & { code?: string };
      err.code = "UI_COMMAND_INVALID_PARAMS";
      throw err;
    });
    startUserInteractionLock();
    void startSmListeners();
    void startUiAgentBridge();
    const stopFloatHost = startAgentFloatHost({
      onRedocked: () => setAgentVisible(true),
      onDockPreview: (active) => setDockPreviewActive(active),
      onEnsureDockedVisible: () => setAgentVisible(true),
    });
    const stopRefDragBridge = initReferenceDragBridge();
    // SYS-ACCT-0-TLS-REAUTH-01：工作台启动即向后端拉取脱敏登录态投影，离线/本地编辑不受阻断。
    void acctStore.refreshAuthStatus();
    return () => {
      unlistenSidePanel();
      registerUiCommandHandler("ui.panel.switch", null);
      registerUiCommandHandler("ui.layout.toggleEditor", null);
      registerUiCommandHandler("ui.modal.open", null);
      registerUiCommandHandler("ui.editor.scrollTo", null);
      registerUiCommandHandler("ui.view.switchMode", null);
      registerWorkbenchSnapshotProvider(null);
      stopRefDragBridge();
      stopFloatHost();
      stopUserInteractionLock();
      stopUiAgentBridge();
      stopSmListeners();
    };
  }, []);

  const hidePane: CSSProperties = {
    position: "absolute",
    gridArea: "auto",
    inset: "0 auto auto 0",
    visibility: "hidden",
    pointerEvents: "none",
    height: "100%",
  };
  // 主应用三栏显隐互斥兜底（独立悬浮窗不计入主应用三栏）：剩余最后一个可见窗口时隐藏其「隐藏窗口」按钮且不可触发。
  const visiblePaneCount = Number(sideVisible) + Number(editorVisible) + Number(agentVisible);
  const hideSidePane = sideVisible && visiblePaneCount > 1
    ? () => setSideVisible(false)
    : undefined;
  const hideEditorPane = editorVisible && visiblePaneCount > 1
    ? () => setEditorVisible(false)
    : undefined;
  const hideAgentPane = agentVisible && visiblePaneCount > 1
    ? () => setAgentVisible(false)
    : undefined;

  const handleRailPanelChange = (id: RailPanelId) => {
    setActivePanel(id);
    if (!sideVisible) setSideVisible(true);
  };

  const sideTrack = sideVisible
    ? (editorVisible && agentVisible ? "minmax(150px, var(--side-w))" : "var(--side-w)")
    : "0px";
  const editorTrack = editorVisible
    ? (agentVisible ? "minmax(min(320px, 50%), 1fr)" : "minmax(0, 1fr)")
    : "0px";
  const agentTrack = agentVisible
    ? (editorVisible ? "minmax(200px, var(--chat-w))" : "minmax(0, 1fr)")
    : "0px";
  // 编辑器与 Agent 同时隐藏时，侧栏独占剩余宽度；不再留下无内容轨道。
  const sideOnly = sideVisible && !editorVisible && !agentVisible;
  const agentOnly = !sideVisible && !editorVisible && agentVisible;
  const activeTabPath = tabs.find((t) => t.id === activeTabId)?.path ?? null;
  const { showPages: showSidePagesTab, showOutline: showSideOutlineTab } = resolveSidebarCapabilities(activeTabPath);

  useEffect(() => {
    if (activeTabPath) {
      setSelectedTreeItem({ relPath: activeTabPath, isDir: false });
    } else {
      setSelectedTreeItem((prev) => (prev?.isDir ? prev : null));
    }
  }, [activeTabPath]);

  const workspaceRootPath = (activeWorkspace?.rootPath ?? "").replace(/[\\/]+$/, "");
  const titlebarPathInfo = (() => {
    if (!sideVisible) return { label: undefined, fullPath: undefined };
    const rel = selectedTreeItem?.relPath?.replace(/^[\\/]+/, "") ?? "";
    if (rel) {
      const baseName = rel.split(/[\\/]/).filter(Boolean).pop() ?? rel;
      const fullPath = workspaceRootPath ? `${workspaceRootPath}/${rel}` : rel;
      return { label: `···/${baseName}`, fullPath };
    }
    if (workspaceRootPath) {
      const rootName = workspaceRootPath.split(/[\\/]/).filter(Boolean).pop() ?? workspaceRootPath;
      return { label: `···/${rootName}`, fullPath: workspaceRootPath };
    }
    return { label: undefined, fullPath: undefined };
  })();

  useEffect(() => {
    if (activePanel === "pages" && !showSidePagesTab) {
      setActivePanel("files");
    } else if (activePanel === "outline" && !showSideOutlineTab) {
      setActivePanel("files");
    }
  }, [activePanel, showSidePagesTab, showSideOutlineTab]);

  // 侧栏视图页签：项目（文件树）、缩览（缩略图/分页/Sheet/Minimap）、大纲（标题树）按当前文档能力动态显隐。
  // 页签只改视图投影，不改变大纲 store / 跳转逻辑，也不产生后端状态。
  const sidePanelTabs = (
    <div className="side-tabs" role="group" aria-label="工作区视图">
      <button
        type="button"
        data-ui-target="side-tab-files"
        className={"side-tab" + (activePanel === "files" ? " active" : "")}
        aria-pressed={activePanel === "files"}
        onClick={() => setActivePanel("files")}
      >
        项目
      </button>
      {showSidePagesTab && (
        <button
          type="button"
          data-ui-target="side-tab-pages"
          className={"side-tab" + (activePanel === "pages" ? " active" : "")}
          aria-pressed={activePanel === "pages"}
          onClick={() => setActivePanel("pages")}
        >
          缩览
        </button>
      )}
      {showSideOutlineTab && (
        <button
          type="button"
          data-ui-target="side-tab-outline"
          className={"side-tab" + (activePanel === "outline" ? " active" : "")}
          aria-pressed={activePanel === "outline"}
          onClick={() => setActivePanel("outline")}
        >
          大纲
        </button>
      )}
    </div>
  );

  return (
    <div
      data-ui-target="workbench-root"
      className={
        "workbench" +
        (sideOnly ? " is-side-only" : "") +
        (!sideVisible ? " is-side-hidden" : "") +
        (agentOnly ? " is-agent-only" : "")
      }
      style={{ "--side-w": `${sideW}px`, "--chat-w": `${chatW}px` } as CSSProperties}
    >
      <AppTitleBar
        brand={sideVisible && !titlebarPathInfo.label}
        pathLabel={titlebarPathInfo.label}
        copyPath={titlebarPathInfo.fullPath}
        onHideSidePane={hideSidePane}
      />

      <div className="work" style={{
        position: "relative",
        gridTemplateColumns: sideOnly
          ? "var(--rail-w) minmax(0, 1fr) 0px 0px 0px 0px"
          : `var(--rail-w) ${sideTrack} ${sideVisible && (editorVisible || agentVisible) ? "var(--gutter-w)" : "0px"} ${editorTrack} ${editorVisible && agentVisible ? "var(--gutter-w)" : "0px"} ${agentTrack}`,
      }}>
        <LeftRail
          active={activePanel === "outline" || activePanel === "pages" ? "files" : activePanel}
          onChange={handleRailPanelChange}
          onOpenSettings={() => { setSettingsTab("models"); setSettingsOpen(true); }}
        />
        <aside
          id="workbench-side"
          aria-hidden={!sideVisible}
          className={
            "side" +
            (activePanel === "files"
              ? " side-files"
              : activePanel === "agent"
                ? " side-agent"
                : activePanel === "timeline"
                  ? " side-timeline"
                  : "")
          }
          style={sideVisible ? undefined : { ...hidePane, width: "var(--side-w)" }}
        >
          {activePanel === "files" ? (
            // 按 workspaceId 重挂：切换项目即刷新文件树为新项目内容（PI-FE-10）。
            <FileTree
              key={wsKey}
              headerTabs={sidePanelTabs}
              onSelectPath={setSelectedTreeItem}
            />
          ) : activePanel === "agent" ? (
            <AgentSessionsPanel
              key={wsKey}
              onSessionActivated={() => {
                if (!agentVisible) setAgentVisible(true);
              }}
            />
          ) : activePanel === "pages" ? (
            <OutlinePanel headerTabs={sidePanelTabs} view="pages" />
          ) : activePanel === "outline" ? (
            <OutlinePanel headerTabs={sidePanelTabs} view="outline" />
          ) : activePanel === "timeline" ? (
            <TimelinePanel key={wsKey} />
          ) : activePanel === "memory" ? (
            // 记忆库（BR-SYS-DATA-007 / TERM-AST-002）：显式选择条目注入输入区。
            <MemoryPanel key={wsKey} />
          ) : activePanel === "knowledge" || activePanel === "efficiency" || activePanel === "extensions" ? (
            // 未启用模块的空态：不暴露内部 panel id / 脚手架占位。
            <div className="side-empty">
              <span className="side-empty-mark label">
                {activePanel === "knowledge" ? "KN" : activePanel === "efficiency" ? "EF" : "EX"}
              </span>
              <h2>
                {activePanel === "knowledge" ? "知识库" : activePanel === "efficiency" ? "效率库" : "拓展"}
              </h2>
              <p>
                {activePanel === "knowledge"
                  ? "知识条目尚未启用。当前版本可在工作区的文件树中管理资料与引用。"
                  : activePanel === "efficiency"
                    ? "模板与工作流尚未启用。当前可从工作区新建空白文档开始写作。"
                    : "拓展能力尚未启用。后续将支持在此安装与管理工作台插件及扩展工具。"}
              </p>
            </div>
          ) : null}
        </aside>
        {sideVisible && (editorVisible || agentVisible) && <Splitter
          className="gut-left"
          ariaLabel="调整侧栏宽度"
          onResize={(dx) => layoutStore.setSideW(layoutStore.getSnapshot().sideW + dx)}
          onReset={() => layoutStore.resetSide()}
        />}
        <main id="workbench-editor" data-ui-target="editor-pane" className="center" aria-hidden={!editorVisible}
          style={editorVisible ? undefined : {
            ...hidePane, width: "max(1px, calc(100% - var(--rail-w) - var(--side-w) - var(--chat-w) - 2 * var(--gutter-w)))",
          }}>
          <TabStrip onHidePane={hideEditorPane} />
          {(() => {
            // 会话 editFormat 为优先真值，扩展名仅在无会话时回退（BR-SYS-DATA-012 / HOST-ROUTING-01）。
            const activeEditFormat = activeTab
              ? edStore.getSnapshot().sessions[activeTab.path]?.editFormat
              : undefined;
            const hostKind = resolveEditorHostKind(activeTab?.kind, activeEditFormat, activeTab?.path);
            const isPreviewActive = hostKind === "preview" && Boolean(activeTab);
            const isPptxActive = hostKind === "pptx" && Boolean(activeTab);
            const isSheetActive = hostKind === "sheet" && Boolean(activeTab);
            const isHtmlCanvasActive = hostKind === "html_canvas" && Boolean(activeTab);
            const isPlainTextActive = hostKind === "plain_text" && Boolean(activeTab);
            const hideRichEditor = isPreviewActive || isPptxActive || isSheetActive || isHtmlCanvasActive || isPlainTextActive;
            const openSheetTabs = tabs.filter((tab) => {
              const tabEditFormat = edStore.getSnapshot().sessions[tab.path]?.editFormat;
              return resolveEditorHostKind(tab.kind, tabEditFormat, tab.path) === "sheet";
            });
            const openPptxTabs = tabs.filter((tab) => {
              const tabEditFormat = edStore.getSnapshot().sessions[tab.path]?.editFormat;
              return resolveEditorHostKind(tab.kind, tabEditFormat, tab.path) === "pptx";
            });
            // PPT-1.4a：PPTX 标签页切页保活（优先保留活动标签 + 所有脏标签，其余按最近打开 LRU=3 裁剪，消除切页卸载丢编辑 P0-1）
            const keptPptxTabs = (() => {
              if (openPptxTabs.length <= 3) return openPptxTabs;
              const pinned = new Set<string>();
              if (isPptxActive && activeTab) pinned.add(activeTab.path);
              for (const t of openPptxTabs) {
                if (isExternalSessionDirty(t.path)) pinned.add(t.path);
              }
              const recent = openPptxTabs
                .filter((t) => !pinned.has(t.path))
                .slice(-Math.max(0, 3 - pinned.size));
              const allowed = new Set([...pinned, ...recent.map((t) => t.path)]);
              return openPptxTabs.filter((t) => allowed.has(t.path));
            })();
            const openHtmlTabs = tabs.filter((tab) => {
              const tabEditFormat = edStore.getSnapshot().sessions[tab.path]?.editFormat;
              return resolveEditorHostKind(tab.kind, tabEditFormat, tab.path) === "html_canvas";
            });
            // SYS-HTML-1-1（D2 / P0-2）：HTML 画布标签切页保活（活动 + 脏会话优先，其余 LRU=3，保住撤销栈/视图模式/iframe 运行态）
            const keptHtmlTabs = (() => {
              if (openHtmlTabs.length <= 3) return openHtmlTabs;
              const pinned = new Set<string>();
              if (isHtmlCanvasActive && activeTab) pinned.add(activeTab.path);
              const edSessions = edStore.getSnapshot().sessions;
              for (const t of openHtmlTabs) {
                const st = edSessions[t.path]?.tabState;
                if (st && isDirtyTabState(st)) pinned.add(t.path);
              }
              const recent = openHtmlTabs
                .filter((t) => !pinned.has(t.path))
                .slice(-Math.max(0, 3 - pinned.size));
              const allowed = new Set([...pinned, ...recent.map((t) => t.path)]);
              return openHtmlTabs.filter((t) => allowed.has(t.path));
            })();
            const openPlainTextTabs = tabs.filter((tab) => {
              const tabEditFormat = edStore.getSnapshot().sessions[tab.path]?.editFormat;
              return resolveEditorHostKind(tab.kind, tabEditFormat, tab.path) === "plain_text";
            });
            // SYS-ED-CORE-1（P1）：纯文本/代码标签页切页保活（活动 + 脏会话优先，其余 LRU=3），
            // 兑现 editorHostRegistry.keepAliveOnPreview=true，保住 CodeMirror 撤销栈与滚动位。
            const keptPlainTextTabs = (() => {
              if (openPlainTextTabs.length <= 3) return openPlainTextTabs;
              const pinned = new Set<string>();
              if (isPlainTextActive && activeTab) pinned.add(activeTab.path);
              const edSessions = edStore.getSnapshot().sessions;
              for (const t of openPlainTextTabs) {
                const st = edSessions[t.path]?.tabState;
                if (st && isDirtyTabState(st)) pinned.add(t.path);
              }
              const recent = openPlainTextTabs
                .filter((t) => !pinned.has(t.path))
                .slice(-Math.max(0, 3 - pinned.size));
              const allowed = new Set([...pinned, ...recent.map((t) => t.path)]);
              return openPlainTextTabs.filter((t) => allowed.has(t.path));
            })();
            return (
              <>
                {isPreviewActive && activeTab && (
                  <PrvPanel key={activeTab.path} path={activeTab.path} />
                )}
                {keptPptxTabs.map((pptxTab) => {
                  const isCurrentPptx = isPptxActive && activeTab?.path === pptxTab.path;
                  return (
                    <div
                      key={pptxTab.path}
                      data-pptx-keepalive={pptxTab.path}
                      style={isCurrentPptx ? { display: "contents" } : { display: "none" }}
                      aria-hidden={!isCurrentPptx || undefined}
                    >
                      <PptxEditor path={pptxTab.path} />
                    </div>
                  );
                })}
                {/* WP-2.1：已打开的 XLSX 表格标签切页保活（与富文本 Editor 一致，隐藏态保留 Canvas/Tile/滚动位） */}
                {openSheetTabs.map((sheetTab) => {
                  const isCurrentSheet = isSheetActive && activeTab?.path === sheetTab.path;
                  return (
                    <div
                      key={sheetTab.path}
                      data-sheet-keepalive={sheetTab.path}
                      style={isCurrentSheet ? { display: "contents" } : { display: "none" }}
                      aria-hidden={!isCurrentSheet || undefined}
                    >
                      <SheetEditor path={sheetTab.path} visible={editorVisible && isCurrentSheet} />
                    </div>
                  );
                })}
                {keptHtmlTabs.map((htmlTab) => {
                  const isCurrentHtml = isHtmlCanvasActive && activeTab?.path === htmlTab.path;
                  return (
                    <div
                      key={htmlTab.path}
                      data-html-keepalive={htmlTab.path}
                      style={isCurrentHtml ? { display: "contents" } : { display: "none" }}
                      aria-hidden={!isCurrentHtml || undefined}
                    >
                      <HtmlCanvasEditor path={htmlTab.path} />
                    </div>
                  );
                })}
                {keptPlainTextTabs.map((ptTab) => {
                  const isCurrentPlainText = isPlainTextActive && activeTab?.path === ptTab.path;
                  return (
                    <div
                      key={ptTab.path}
                      data-plain-text-keepalive={ptTab.path}
                      style={isCurrentPlainText ? { display: "contents" } : { display: "none" }}
                      aria-hidden={!isCurrentPlainText || undefined}
                    >
                      <PlainTextEditor path={ptTab.path} />
                    </div>
                  );
                })}
                <div
                  style={hideRichEditor ? { display: "none" } : { display: "contents" }}
                  aria-hidden={hideRichEditor || undefined}
                >
                  <Editor key={wsKey} visible={editorVisible && !hideRichEditor} />
                </div>
              </>
            );
          })()}
        </main>
        {editorVisible && agentVisible && <Splitter
          className="gut-right"
          ariaLabel="调整代理编辑面板宽度"
          onResize={(dx) => layoutStore.setChatW(layoutStore.getSnapshot().chatW - dx)}
          onReset={() => layoutStore.resetChat()}
        />}
        <aside id="workbench-agent" data-ui-target="workbench-agent" className="chat" aria-hidden={!agentVisible}
          style={agentVisible ? undefined : { ...hidePane, width: "var(--chat-w)" }}>
          <AgentPanel
            key={wsKey}
            onHidePane={hideAgentPane}
            onOpenSessionsPanel={() => {
              setActivePanel("agent");
              setSideVisible(true);
            }}
          />
        </aside>
      </div>

      <WorkspaceSaveAll />
      {notice && (
        <div className="workspace-save-all failed" role="alert">
          <div className="workspace-save-all-head">
            <span>{notice}</span>
            <button
              type="button"
              aria-label="关闭工作区提示"
              onClick={() => workspaceShell.setNotice(null)}
            >
              ×
            </button>
          </div>
        </div>
      )}
      {dockPreviewActive && (
        <div className="ag-dock-preview-overlay" aria-hidden="true">
          <div className="ag-dock-preview-pill">松开以停靠至右侧</div>
        </div>
      )}
      {settingsOpen && <SettingsModal initialTab={settingsTab} onClose={() => setSettingsOpen(false)} />}
      <UiSpotlightOverlay />
    </div>
  );
}
