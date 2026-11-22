import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useWorkspaceShell, type WorkspaceRefView } from "../../store/workspaceShell";
import {
  openWorkspace,
  switchWorkspace,
  closeWorkspace,
  loadRecentWorkspaces,
} from "../../services/workspaceService";
import { hasUnsavedOrPendingWork } from "../../services/closeService";

/**
 * workspace 菜单（A-SYS-C-T-02 §3 WS 切换 / §4.1 WB→关闭/切换→C · PI-FE-10）。
 * 切换最近 / 打开其他文件夹 / 返回欢迎页；破坏性操作前脏态守卫（编辑器 dirty 或有 pending diff）。
 * 活动态以后端为准（X-FORBID-007）；服务层负责重置下游 store + 投影。
 * 脏态守卫复用 closeService.hasUnsavedOrPendingWork()（聚合全部已打开文档，非仅激活文档，
 * APP-CLOSE-DIFF-LIFECYCLE-01 修复原仅查 edStore.tabState 的漏检）。
 */

type RemoveMode = "hide" | "purge";

interface WorkspaceMenuProps {
  trigger?: ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  placement?: "titlebar" | "rail";
}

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
  const [removeMode, setRemoveMode] = useState<RemoveMode>("hide");
  const [purgeAck, setPurgeAck] = useState(false);
  const [removePlaceholder, setRemovePlaceholder] = useState<RemoveMode | null>(null);
  const removeTitleId = useId();
  const removeRadioName = useId();

  function openRemoveDialog(ws: WorkspaceRefView) {
    setRemoveTarget(ws);
    setRemoveMode("hide");
    setPurgeAck(false);
    setRemovePlaceholder(null);
  }

  function closeRemoveDialog() {
    setRemoveTarget(null);
    setRemoveMode("hide");
    setPurgeAck(false);
    setRemovePlaceholder(null);
  }

  /**
   * 工作区移除 UI 占位（模块栏 workspace 菜单）。当前只展示交互，不调用后端、不修改 recent / workspace.db / .binder。
   *
   * 接入时（新增 WS 命令后）：
   * - hide：await hideWorkspace(removeTarget.workspaceId)；ws.hide_workspace 写 hidden_at 软隐藏；
   *   open_workspace 命中 root_path 时清 hidden，重新打开文件夹恢复。
   * - purge：二次确认后 await purgeWorkspace(removeTarget.workspaceId)；ws.purge_workspace 在同一事务内
   *   清理该 workspace 的控制态（pending_diffs/timeline/agent 会话/ed 快照/任务等），再删除 .binder；
   *   用户磁盘文档保留；不可恢复；失败需回显且不得偷偷删数据。
   * - 成功后刷新 recent 投影；当前占位态不修改任何列表/数据。
   */
  function confirmRemovePlaceholder() {
    if (removeMode === "purge" && !purgeAck) return;
    setRemovePlaceholder(removeMode);
  }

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

  useEffect(() => {
    if (!removeTarget) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRemoveDialog();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [removeTarget]);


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
                    onClick={() => openRemoveDialog(w)}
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

      {/* TODO(WS-REMOVE-BACKEND): UI 占位，Welcome/WorkspaceMenu 各一份；接入 hide/purge 时抽成共享 WorkspaceRemoveDialog，避免两份 JSX 漂移。 */}
      {removeTarget && (
        <div
          className="wsremove-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeRemoveDialog();
          }}
        >
          <div
            className="wsremove-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={removeTitleId}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="wsremove-title" id={removeTitleId}>移除工作区</div>
            <p className="wsremove-path">{removeTarget.rootPath}</p>

            {removePlaceholder ? (
              <div className="wsremove-placeholder" role="status">
                <strong>占位：移除功能待接入</strong>
                <p>当前只展示交互，不会修改最近列表、workspace.db 或 .binder。</p>
                <p className="muted">
                  已选择：{removePlaceholder === "hide" ? "从最近列表移除" : "删除本地工作区数据"}
                </p>
                <div className="wsremove-actions">
                  <button type="button" onClick={closeRemoveDialog}>关闭</button>
                </div>
              </div>
            ) : (
              <>
                <label className={"wsremove-option" + (removeMode === "hide" ? " selected" : "")}>
                  <input
                    type="radio"
                    name={removeRadioName}
                    checked={removeMode === "hide"}
                    autoFocus
                    onChange={() => {
                      setRemoveMode("hide");
                      setPurgeAck(false);
                    }}
                  />
                  <span className="wsremove-option-text">
                    <span className="wsremove-option-title">从最近列表移除</span>
                    <span className="wsremove-option-desc">
                      保留磁盘文件、.binder 资产和本地历史；下次打开这个文件夹会重新加入。
                    </span>
                  </span>
                </label>

                <label className={"wsremove-option wsremove-option-danger" + (removeMode === "purge" ? " selected" : "")}>
                  <input
                    type="radio"
                    name={removeRadioName}
                    checked={removeMode === "purge"}
                    onChange={() => {
                      setRemoveMode("purge");
                      setPurgeAck(false);
                    }}
                  />
                  <span className="wsremove-option-text">
                    <span className="wsremove-option-title">删除本地工作区数据</span>
                    <span className="wsremove-option-desc">
                      删除 .binder 资产、待裁决修改、时间轴、代理会话/任务等 Binder 本地数据；
                      保留磁盘上的文档文件；不可恢复。
                    </span>
                  </span>
                </label>

                {removeMode === "purge" && (
                  <div className="wsremove-warning">
                    <p>将删除 .binder 资产与 Binder 本地历史/会话/待裁决数据；磁盘文档保留。</p>
                    <label className="wsremove-ack">
                      <input
                        type="checkbox"
                        checked={purgeAck}
                        onChange={(event) => setPurgeAck(event.target.checked)}
                      />
                      我已知晓此操作不可恢复
                    </label>
                  </div>
                )}

                <div className="wsremove-actions">
                  <button type="button" onClick={closeRemoveDialog}>取消</button>
                  <button
                    type="button"
                    className={removeMode === "purge" ? "wsremove-danger" : undefined}
                    disabled={removeMode === "purge" && !purgeAck}
                    onClick={confirmRemovePlaceholder}
                  >
                    {removeMode === "purge" ? "删除本地数据" : "从列表移除"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
