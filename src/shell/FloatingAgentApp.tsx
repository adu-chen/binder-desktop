import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { setThemePreference } from "../store/themeStore";
import { AgentPanel } from "../components/ag/AgentPanel";
import { getFloatingSessionId, startAgentFloatClient } from "../services/agentFloatBridge";
import { initReferenceDragBridge } from "../services/referenceDrag";

function isSelectableInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || "text").toLowerCase();
    return !["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].includes(type);
  }
  return false;
}

function dispatchFloatingSelectAll(): void {
  const active = document.activeElement;
  if (isSelectableInput(active)) {
    active.select();
    return;
  }
  const ceRoot = active instanceof HTMLElement ? active.closest<HTMLElement>("[contenteditable='true']") : null;
  if (ceRoot) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(ceRoot);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

/**
 * 独立 OS 级悬浮 Agent 会话窗口根组件（Scheme B）。
 * 挂载单会话 AgentPanel（windowMode="floating"），与主窗口通过 agentFloatBridge 实时同步状态、
 * 代理执行 Diff/Turn/决策操作，并承接跨窗口拖拽引用、主题切换与窗口级 Cmd+A 全选。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-023
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=FloatingAppProps | out=FloatingAgentAppSurface | does_not=own_db_truth
 */
export function FloatingAgentApp() {
  const sessionId = getFloatingSessionId();

  useEffect(() => {
    const stopFloatClient = startAgentFloatClient(sessionId);
    const stopDragBridge = initReferenceDragBridge();

    let unlistenSelectAll: (() => void) | null = null;
    let unlistenTheme: (() => void) | null = null;

    void listen("sys:menu-select-all", () => {
      dispatchFloatingSelectAll();
    })
      .then((fn) => {
        unlistenSelectAll = fn;
      })
      .catch(() => {});

    void listen<string>("sys:theme-preference", (event) => {
      const preference = event.payload;
      if (preference === "system" || preference === "light" || preference === "dark") {
        setThemePreference(preference);
      }
    })
      .then((fn) => {
        unlistenTheme = fn;
      })
      .catch(() => {});

    return () => {
      stopFloatClient();
      stopDragBridge();
      unlistenSelectAll?.();
      unlistenTheme?.();
    };
  }, [sessionId]);

  return (
    <div className="floating-agent-shell" data-ui-target="floating-agent-shell">
      <AgentPanel sessionId={sessionId} windowMode="floating" />
    </div>
  );
}
