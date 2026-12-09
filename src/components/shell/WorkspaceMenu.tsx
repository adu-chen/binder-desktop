import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useWorkspaceShell, type WorkspaceRefView } from "../../store/workspaceShell";
import {
  openWorkspace,
  switchWorkspace,
  closeWorkspace,
  loadRecentWorkspaces,
} from "../../services/workspaceService";
import { hasUnsavedOrPendingWork } from "../../services/closeService";
import { WorkspaceRemoveDialog } from "../ws/WorkspaceRemoveDialog";

/**
 * workspace 菜单（A-SYS-C-T-02 §3 WS 切换 / §4.1 WB→关闭/切换→C · PI-FE-10）。
 * 切换最近 / 打开其他文件夹 / 返回欢迎页；破坏性操作前脏态守卫（编辑器 dirty 或有 pending diff）。
 * 活动态以后端为准（X-FORBID-007）；服务层负责重置下游 store + 投影。
 * 脏态守卫复用 closeService.hasUnsavedOrPendingWork()（聚合全部已打开文档，非仅激活文档，
 * APP-CLOSE-DIFF-LIFECYCLE-01 修复原仅查 edStore.tabState 的漏检）。
 */

interface WorkspaceMenuProps {
  trigger?: ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  placement?: "titlebar" | "rail";
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-025
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=WorkspaceMenuProps | out=WorkspaceMenuSurface | does_not=own_db_truth
 */
export function WorkspaceMenu({
  trigger,
  triggerClassName = "",
  triggerTitle = "workspace 菜单",
  placement = "titlebar",
}: WorkspaceMenuProps) {
  const { activeWorkspace, recent, recentStatus } = useWorkspaceShell();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | (() => void)>(null);
  const [removeTarget, setRemoveTarget] = useState<WorkspaceRefView | null>(null);

  // 点击菜单之外任意区域 / Esc 关闭；菜单内点击（含确认子态）保持不关闭。
  useEffect(() => {
    if (!open) return;
    const onOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      setOpen(false);
      setConfirm(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (removeTarget) return; // 移除对话框自行处理 Esc，避免同时关闭菜单
      setOpen(false);
      setConfirm(null);
    };
    document.addEventListener("mousedown", onOutsideMouseDown);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onOutsideMouseDown);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open, removeTarget]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    setConfirm(null);
    if (next) void loadRecentWorkspaces();
  };

  // 破坏性操作经守卫：有未保存改动则先确认，否则直接执行。
  const guarded = (action: () => void) => {
    if (hasUnsavedOrPendingWork()) {
      setConfirm(() => action);
    } else {
      action();
      setOpen(false);
    }
  };

  const doSwitch = (id: string) => guarded(() => void switchWorkspace(id));
  const doOpen = () => guarded(() => void openWorkspace());
  const doClose = () => guarded(() => void closeWorkspace());

  const others = recent.filter((w) => w.workspaceId !== activeWorkspace?.workspaceId);
  const triggerContent = trigger ?? (
    <>
      <span className="wsmenu-path">{activeWorkspace?.rootPath ?? "—"}</span>
      <span className="wsmenu-caret">▾</span>
    </>
  );

  return (
    <div ref={rootRef} className={`wsmenu wsmenu-${placement}`}>
      <button
        type="button"
        className={`wsmenu-trigger ${triggerClassName}`.trim()}
        onClick={toggle}
        title={triggerTitle}
        aria-label={triggerTitle}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {triggerContent}
      </button>

      {open && (
        <div className="wsmenu-pop" role="menu">
          {confirm ? (
            <div className="wsmenu-confirm">
              <div>有未保存改动或待裁决修改，仍要继续？</div>
              <div className="wsmenu-confirm-actions">
                <button
                  onClick={() => {
                    const fn = confirm;
                    setConfirm(null);
                    setOpen(false);
                    fn();
                  }}
                >
                  继续（放弃改动）
                </button>
                <button className="ghost" onClick={() => setConfirm(null)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="wsmenu-section label">切换最近</div>
              {recentStatus === "loading" && <div className="wsmenu-item muted">加载中…</div>}
              {recentStatus === "ready" && others.length === 0 && (
                <div className="wsmenu-item muted">无其他历史 workspace</div>
              )}
              {others.map((w) => (
                <div key={w.workspaceId} className="wsmenu-recent-row">
                  <button
                    className="wsmenu-item wsmenu-recent-open"
                    onClick={() => doSwitch(w.workspaceId)}
                  >
                    {w.rootPath}
                  </button>
                  <button
                    type="button"
                    className="wsmenu-remove"
                    title="从最近列表移除"
                    aria-label={`从最近列表移除 ${w.rootPath}`}
                    onClick={() => setRemoveTarget(w)}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div className="wsmenu-divider" />
              <button className="wsmenu-item" onClick={doOpen}>
                打开其他文件夹…
              </button>
              <button className="wsmenu-item wsmenu-close" onClick={doClose}>
                返回欢迎页（关闭 workspace）
              </button>
            </>
          )}
        </div>
      )}

      {removeTarget && (
        <WorkspaceRemoveDialog key={removeTarget.workspaceId} workspace={removeTarget} onClose={() => setRemoveTarget(null)} />
      )}
    </div>
  );
}
