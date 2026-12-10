import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useWorkspaceShell } from "../store/workspaceShell";
import { restoreActiveWorkspace } from "../services/workspaceService";
import { onIpcReauthRequired } from "../services/ipcClient";
import { requestClose } from "../services/closeService";
import { acctStore } from "../store/acctStore";
import { closeStore } from "../store/closeStore";
import { getThemePreference, setThemePreference, useThemePreference } from "../store/themeStore";
import {
  executeCommand,
  formatShortcut,
  installGlobalContextMenuGuard,
  installGlobalKeybindingDispatcher,
  registerCommands,
  scheduleNativeMenuSync,
} from "../services/commandRegistry";
import { ContextMenu as UiContextMenu } from "../components/ui/ContextMenu";
import { CloseConfirmDialog } from "../components/shell/CloseConfirmDialog";
import { CommandPalette } from "../components/shell/CommandPalette";
import { ShortcutHelpDialog } from "../components/shell/ShortcutHelpDialog";
import { Welcome } from "./Welcome";
import { Workbench } from "./Workbench";

/**
 * 应用外壳（承接 A-SYS-C-T-02 §3/§4.1 / REQ-SYS-006 / PI-SYS-05）。
 * 欢迎页 ↔ 主工作台两阶段，依「活动 workspace 是否存在」切换。
 * 启动时投影后端活动态（ws.active_workspace 恢复）；X-FORBID-007：切换是活动态投影，非前端独立权威态。
 */
/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-RB-SYS-DATA-MIGRATE-001
 * type:     RB
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=PersistedActiveWorkspaceProjection | out=WelcomeOrWorkspaceWorkbenchShell | delegate=restoreActiveWorkspace,requestClose | does_not=hold_independent_workspace_authority
 */
function isSelectableInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || "text").toLowerCase();
    return !["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].includes(type);
  }
  return false;
}

function selectAllWithinElement(el: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** 统一全选路由（接收 macOS 原生菜单 sys:menu-select-all / sys:menu-command）：输入控件原生全选 → 活跃文档视图接管 → 其他 contenteditable 兜底。 */
function dispatchUnifiedSelectAll(): void {
  const active = document.activeElement;
  if (isSelectableInput(active)) {
    active.select();
    return;
  }
  const event = new CustomEvent("binder:select-all", { cancelable: true });
  window.dispatchEvent(event);
  if (event.defaultPrevented) return;
  const ceRoot = active instanceof HTMLElement ? active.closest<HTMLElement>("[contenteditable='true']") : null;
  if (ceRoot) {
    selectAllWithinElement(ceRoot);
  }
}

/** 原生编辑命令兜底（当无更高优先级的画布/编辑器接管时，对当前焦点输入控件执行浏览器原生编辑动作）。 */
function dispatchNativeEditFallback(action: "undo" | "redo" | "cut" | "copy" | "paste"): void {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return;
  try {
    document.execCommand(action);
  } catch {
    // 非受支持环境静默忽略
  }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-022
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=NoInput | out=WorkbenchAppSurface | does_not=own_db_truth
 */
export function App() {
  const { activeWorkspace } = useWorkspaceShell();
  const themePreference = useThemePreference();
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number; text: string } | null>(null);

  useEffect(() => {
    void restoreActiveWorkspace();
    return onIpcReauthRequired(() => {
      acctStore.markReauthRequired();
    });
  }, []);

  // SYS-IC-01 / SYS-IC-05：安装全局右键兜底（屏蔽 WKWebView Reload/Inspect 泄漏，只读文本选区提供轻量复制菜单）与统一快捷键分发器。
  useEffect(() => {
    const isDev = Boolean(import.meta.env?.DEV);
    const stopContextMenuGuard = installGlobalContextMenuGuard({
      isDev,
      onReadOnlySelectionContextMenu: (detail) => setSelectionMenu(detail),
    });
    const stopKeybindingDispatcher = installGlobalKeybindingDispatcher({ isDev });
    const unregisterGlobalCommands = registerCommands([
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchUnifiedSelectAll(),
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchNativeEditFallback("undo"),
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchNativeEditFallback("redo"),
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        shortcut: "Mod+X",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchNativeEditFallback("cut"),
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        shortcut: "Mod+C",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchNativeEditFallback("copy"),
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        shortcut: "Mod+V",
        scope: "global",
        nativeMenu: true,
        run: () => dispatchNativeEditFallback("paste"),
      },
      {
        id: "view.theme.system",
        label: "跟随系统外观",
        category: "view",
        scope: "global",
        nativeMenu: true,
        checked: () => getThemePreference() === "system",
        run: () => setThemePreference("system"),
      },
      {
        id: "view.theme.light",
        label: "浅色外观",
        category: "view",
        scope: "global",
        nativeMenu: true,
        checked: () => getThemePreference() === "light",
        run: () => setThemePreference("light"),
      },
      {
        id: "view.theme.dark",
        label: "深色外观",
        category: "view",
        scope: "global",
        nativeMenu: true,
        checked: () => getThemePreference() === "dark",
        run: () => setThemePreference("dark"),
      },
      {
        id: "window.close",
        label: "关闭窗口",
        category: "window",
        shortcut: "Mod+Shift+W",
        scope: "global",
        allowInInput: true,
        nativeMenu: true,
        run: () => {
          void requestClose();
        },
      },
      {
        id: "view.command_palette",
        label: "命令面板",
        category: "view",
        shortcut: "Mod+Shift+P",
        scope: "global",
        allowInInput: true,
        nativeMenu: true,
        run: () => setCommandPaletteOpen((prev) => !prev),
      },
      {
        id: "help.shortcuts",
        label: "快捷键速查",
        category: "help",
        shortcut: "Mod+/",
        scope: "global",
        allowInInput: true,
        nativeMenu: true,
        run: () => setShortcutHelpOpen((prev) => !prev),
      },
    ]);

    return () => {
      unregisterGlobalCommands();
      stopKeybindingDispatcher();
      stopContextMenuGuard();
    };
  }, []);

  // 同步外观勾选态至 macOS 原生菜单栏。
  useEffect(() => {
    scheduleNativeMenuSync(() => [
      { id: "view.theme.system", enabled: true, checked: themePreference === "system" },
      { id: "view.theme.light", enabled: true, checked: themePreference === "light" },
      { id: "view.theme.dark", enabled: true, checked: themePreference === "dark" },
    ]);
  }, [themePreference]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let unlisten: (() => void) | null = null;
    let unlistenExitRequested: (() => void) | null = null;
    let unlistenSelectAll: (() => void) | null = null;
    let unlistenThemePreference: (() => void) | null = null;
    let unlistenMenuCommand: (() => void) | null = null;

    /**
     * @GOV
     * codes:    BR-SYS-STATE-004-GUARD-SYS-APP-CLOSE-003
     * type:     GUARD
     * chain:    APP-CLOSE
     * rules:    BR-SYS-STATE-004
     * boundary: in=windowCloseRequest | out=closeOrchestrationEntered(pendingDiffAndDirtyMustReachZeroBeforeRealClose) | does_not=bypass_close_confirm_dialog_when_residue_exists
     */
    // 统一关闭入口（APP-CLOSE-DIFF-LIFECYCLE-01）：窗口关闭按钮走 CloseRequested；Cmd+Q/Dock
    // 退出/系统关机由 Rust 的 RunEvent::ExitRequested 显式广播 sys:exit-requested。两者均只调用
    // requestClose()，不让 Rust 直接 close 窗口而绕开 WebView 监听器。
    // closeService.requestClose() 清点 pending/dirty；为零直接放行（内部会再次调用 appWindow.close()，
    // 此时 closeStore.phase 已是 "closing"，下方判断据此放行而不再拦截，避免死循环）；否则呈现
    // CloseConfirmDialog 由用户决策。
    void appWindow
      .onCloseRequested((event) => {
        if (closeStore.getSnapshot().phase === "closing") {
          return; // 关闭流程内部触发的再次关闭：放行，不拦截
        }
        event.preventDefault();
        void requestClose();
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch((e) => {
        console.error(`window close hook failed ${String(e)}`);
      });

    void listen("sys:exit-requested", () => {
      void requestClose();
    })
      .then((fn) => {
        unlistenExitRequested = fn;
      })
      .catch((e) => {
        console.error(`application exit hook failed ${String(e)}`);
      });

    void listen("sys:menu-select-all", () => {
      dispatchUnifiedSelectAll();
    })
      .then((fn) => {
        unlistenSelectAll = fn;
      })
      .catch((e) => {
        console.error(`menu select-all hook failed ${String(e)}`);
      });

    // 原生菜单统一命令桥（SYS-IC-02）：接收 sys:menu-command 并路由至 CommandRegistry。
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
      .catch((e) => {
        console.error(`menu command bridge hook failed ${String(e)}`);
      });

    // 原生 View → 外观 菜单：系统菜单只广播偏好，主题解析仍由 themeStore 统一负责。
    void listen<string>("sys:theme-preference", (event) => {
      const preference = event.payload;
      if (preference === "system" || preference === "light" || preference === "dark") {
        setThemePreference(preference);
      }
    })
      .then((fn) => {
        unlistenThemePreference = fn;
      })
      .catch((e) => {
        console.error(`theme preference hook failed ${String(e)}`);
      });

    return () => {
      unlisten?.();
      unlistenExitRequested?.();
      unlistenSelectAll?.();
      unlistenMenuCommand?.();
      unlistenThemePreference?.();
    };
  }, []);

  return (
    <>
      {activeWorkspace ? <Workbench /> : <Welcome />}
      <CloseConfirmDialog />
      <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} />
      <ShortcutHelpDialog open={shortcutHelpOpen} onClose={() => setShortcutHelpOpen(false)} />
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
    </>
  );
}
