import { useEffect, useId, useState } from "react";
import { useWorkspaceShell, type WorkspaceRefView } from "../store/workspaceShell";
import {
  openWorkspace,
  loadRecentWorkspaces,
  switchWorkspace,
} from "../services/workspaceService";
import { AppTitleBar } from "../components/shell/AppTitleBar";
import { BinderWordmark } from "../components/brand/BinderWordmark";

type RemoveMode = "hide" | "purge";

/**
 * 欢迎页（A-SYS-C-T-02 §4.1）。无活动 workspace 时的入口：
 * 打开/新建 workspace · 最近列表（ws.list_workspaces）· 登录入口（可选，AI 功能才需）。
 * 最近列表三态：loading / ready（含空态）/ error（统一错误形状 BR-SYS-OBS-002）。
 * 本地编辑离线可用（REQ-CORE-009），登录非进入工作台的前置。
 */
/**
 * @GOV
 * codes:    BR-WS-PERSIST-002-RB-WS-DATA-MIGRATE-001
 * type:     RB
 * chain:    DATA-MIGRATE
 * rules:    BR-WS-PERSIST-002
 * boundary: in=RegisteredWorkspaceListAndOpenSwitchIntent | out=WorkspaceEntryActions | delegate=openWorkspace,switchWorkspace,loadRecentWorkspaces | does_not=mutate_workspace_control_state_directly
 */
export function Welcome() {
  const { recent, recentStatus, recentError, notice } = useWorkspaceShell();

  const [removeTarget, setRemoveTarget] = useState<WorkspaceRefView | null>(null);
  const [removeMode, setRemoveMode] = useState<RemoveMode>("hide");
  const [purgeAck, setPurgeAck] = useState(false);
  const [removePlaceholder, setRemovePlaceholder] = useState<RemoveMode | null>(null);
  const removeTitleId = useId();
  const removeRadioName = useId();

  useEffect(() => {
    void loadRecentWorkspaces();
  }, []);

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
   * 工作区移除 UI 占位（欢迎页）。当前只展示交互，不调用后端、不修改 recent / workspace.db / .binder。
   *
   * 接入时（新增 WS 命令后）：
   * - hide：await hideWorkspace(removeTarget.workspaceId)；ws.hide_workspace 写 hidden_at 软隐藏；
   *   成功后 await loadRecentWorkspaces() 刷新列表；open_workspace 命中 root_path 时清 hidden。
   * - purge：二次确认后 await purgeWorkspace(removeTarget.workspaceId)；ws.purge_workspace 在同一事务内
   *   清理该 workspace 的控制态（pending_diffs/timeline/agent 会话/ed 快照/任务等），再删除 .binder；
   *   用户磁盘文档保留；不可恢复；失败需回显且不得偷偷删数据。
   * - purge 的 `.binder` 建议先原子改名为 `.binder.purge-<ts>`，DB 成功后再删，失败可恢复。
   */
  function confirmRemovePlaceholder() {
    if (removeMode === "purge" && !purgeAck) return;
    // 占位：仅进入结果态；真实 hide/purge 逻辑待后端命令接入。
    setRemovePlaceholder(removeMode);
  }

  useEffect(() => {
    if (!removeTarget) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRemoveDialog();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [removeTarget]);

  return (
    <div className="welcome-shell">
      <AppTitleBar title="Binder" />
      <main className="welcome">
        <BinderWordmark size={44} />
        <p className="muted">本地优先的 AI 原生写作工作台</p>

        {notice && <p className="welcome-notice">{notice}</p>}

        <div className="actions">
          <button onClick={() => void openWorkspace()}>打开 / 新建 workspace</button>
          <button className="ghost" disabled>
            登录（AI 功能）
          </button>
        </div>

        <section className="recent">
          <div className="label">最近的 workspace</div>
          {recentStatus === "loading" && <p className="muted recent-hint">加载中…</p>}
          {recentStatus === "error" && (
            <p className="recent-error">
              加载失败：{recentError}
              <button className="ghost recent-retry" onClick={() => void loadRecentWorkspaces()}>
                重试
              </button>
            </p>
          )}
          {recentStatus === "ready" && recent.length === 0 && (
            <p className="muted recent-hint">还没有打开过 workspace</p>
          )}
          {recentStatus === "ready" && recent.length > 0 && (
            <ul className="recent-list">
              {recent.map((ws) => (
                <li key={ws.workspaceId} className="recent-row">
                  <button className="recent-item" onClick={() => void switchWorkspace(ws.workspaceId)}>
                    {ws.rootPath}
                  </button>
                  <button
                    type="button"
                    className="recent-remove"
                    title="从最近列表移除"
                    aria-label={`从最近列表移除 ${ws.rootPath}`}
                    onClick={() => openRemoveDialog(ws)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

      </main>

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
