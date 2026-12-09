import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useWorkspaceShell } from "../store/workspaceShell";
import { restoreActiveWorkspace } from "../services/workspaceService";
import { onIpcReauthRequired } from "../services/ipcClient";
import { requestClose } from "../services/closeService";
import { acctStore } from "../store/acctStore";
import { closeStore } from "../store/closeStore";
import { setThemePreference } from "../store/themeStore";
import { CloseConfirmDialog } from "../components/shell/CloseConfirmDialog";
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

/** 统一全选路由（接收 macOS 原生菜单 sys:menu-select-all）：输入控件原生全选 → 活跃文档视图接管 → 其他 contenteditable 兜底。 */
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

  useEffect(() => {
    void restoreActiveWorkspace();
    return onIpcReauthRequired(() => {
      acctStore.markReauthRequired();
    });
  }, []);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let unlisten: (() => void) | null = null;
    let unlistenExitRequested: (() => void) | null = null;
    let unlistenSelectAll: (() => void) | null = null;
    let unlistenThemePreference: (() => void) | null = null;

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
      unlistenThemePreference?.();
    };
  }, []);

  return (
    <>
      {activeWorkspace ? <Workbench /> : <Welcome />}
      <CloseConfirmDialog />
    </>
  );
}
