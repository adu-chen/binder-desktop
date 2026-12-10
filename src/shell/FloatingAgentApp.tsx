import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setThemePreference } from "../store/themeStore";
import { AgentPanel } from "../components/ag/AgentPanel";
import { ContextMenu as UiContextMenu } from "../components/ui/ContextMenu";
import { getFloatingSessionId, startAgentFloatClient } from "../services/agentFloatBridge";
import { initReferenceDragBridge } from "../services/referenceDrag";
import {
  executeCommand,
  formatShortcut,
  installGlobalContextMenuGuard,
  installGlobalKeybindingDispatcher,
  registerCommands,
} from "../services/commandRegistry";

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

function dispatchFloatingEditFallback(action: "undo" | "redo" | "cut" | "copy" | "paste"): void {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return;
  try {
    document.execCommand(action);
  } catch {
    // ignore unsupported environment
  }
}

/**
 * 独立 OS 级悬浮 Agent 会话窗口根组件（Scheme B）。
 * 挂载单会话 AgentPanel（windowMode="floating"），与主窗口通过 agentFloatBridge 实时同步状态、
 * 代理执行 Diff/Turn/决策操作，并承接跨窗口拖拽引用、主题切换与窗口级编辑命令。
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
  const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number; text: string } | null>(null);

  useEffect(() => {
    const isDev = Boolean(import.meta.env?.DEV);
    const stopFloatClient = startAgentFloatClient(sessionId);
    const stopDragBridge = initReferenceDragBridge();
    const stopContextMenuGuard = installGlobalContextMenuGuard({
      isDev,
      onReadOnlySelectionContextMenu: (detail) => setSelectionMenu(detail),
    });
    const stopKeybindingDispatcher = installGlobalKeybindingDispatcher({ isDev });
    const unregisterFloatCommands = registerCommands([
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "global",
        run: () => dispatchFloatingSelectAll(),
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "global",
        run: () => dispatchFloatingEditFallback("undo"),
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "global",
        run: () => dispatchFloatingEditFallback("redo"),
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        shortcut: "Mod+X",
        scope: "global",
        run: () => dispatchFloatingEditFallback("cut"),
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        shortcut: "Mod+C",
        scope: "global",
        run: () => dispatchFloatingEditFallback("copy"),
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        shortcut: "Mod+V",
        scope: "global",
        run: () => dispatchFloatingEditFallback("paste"),
      },
      {
        id: "tab.close",
        label: "关闭悬浮窗",
        category: "window",
        shortcut: "Mod+W",
        scope: "global",
        allowInInput: true,
        run: () => {
          void getCurrentWindow().close();
        },
      },
      {
        id: "window.close",
        label: "关闭窗口",
        category: "window",
        shortcut: "Mod+Shift+W",
        scope: "global",
        allowInInput: true,
        run: () => {
          void getCurrentWindow().close();
        },
      },
    ]);

    let unlistenSelectAll: (() => void) | null = null;
    let unlistenTheme: (() => void) | null = null;
    let unlistenMenuCommand: (() => void) | null = null;

    void listen("sys:menu-select-all", () => {
      dispatchFloatingSelectAll();
    })
      .then((fn) => {
        unlistenSelectAll = fn;
      })
      .catch(() => {});

    void listen<string | { commandId?: string }>("sys:menu-command", (event) => {
      const payload = event.payload;
      const commandId =
        typeof payload === "string"
          ? payload
          : typeof payload?.commandId === "string"
            ? payload.commandId
            : "";
      if (commandId) {
        void executeCommand(commandId);
      }
    })
      .then((fn) => {
        unlistenMenuCommand = fn;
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
      unregisterFloatCommands();
      stopKeybindingDispatcher();
      stopContextMenuGuard();
      stopFloatClient();
      stopDragBridge();
      unlistenSelectAll?.();
      unlistenMenuCommand?.();
      unlistenTheme?.();
    };
  }, [sessionId]);

  return (
    <div className="floating-agent-shell" data-ui-target="floating-agent-shell">
      <AgentPanel sessionId={sessionId} windowMode="floating" />
      {selectionMenu && (
        <UiContextMenu
          ariaLabel="选区菜单"
          x={selectionMenu.x}
          y={selectionMenu.y}
          onClose={() => setSelectionMenu(null)}
          items={[
            {
              type: "item",
              id: "readonly.copy",
              label: "复制",
              shortcut: formatShortcut("Mod+C"),
              onSelect: () => {
                void navigator.clipboard?.writeText(selectionMenu.text);
              },
            },
          ]}
        />
      )}
    </div>
  );
}
