import { useId, useState } from "react";
import type { WorkspaceRefView } from "../../store/workspaceShell";
import { Dialog } from "../ui/Dialog";

type RemoveMode = "hide" | "purge";

/**
 * UI Phase 2 · 工作区移除确认（Welcome / WorkspaceMenu 共用）。
 *
 * 当前仍是 UI 占位：不调用后端、不修改 recent / workspace.db / .binder。
 * 接入 hide/purge 时只需替换 confirmPlaceholder 内部实现，双入口自动同步。
 */
/**
 * @GOV
 * codes:    BR-WS-STATE-010-RB-WS-WS-FS-032
 * type:     RB
 * chain:    WS-FS
 * rules:    BR-WS-STATE-010
 * boundary: in=WorkspaceRemoveDialogProps | out=WorkspaceRemoveDialogSurface | does_not=own_db_truth
 */
export function WorkspaceRemoveDialog({
  workspace,
  onClose,
}: {
  workspace: WorkspaceRefView;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<RemoveMode>("hide");
  const [purgeAck, setPurgeAck] = useState(false);
  const [placeholder, setPlaceholder] = useState<RemoveMode | null>(null);
  const titleId = useId();
  const radioName = useId();

  const confirmPlaceholder = () => {
    if (mode === "purge" && !purgeAck) return;
    setPlaceholder(mode);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      labelledBy={titleId}
      overlayClassName="wsremove-overlay"
      panelClassName="wsremove-dialog"
    >
      <div className="wsremove-title" id={titleId}>移除工作区</div>
      <p className="wsremove-path">{workspace.rootPath}</p>

      {placeholder ? (
        <div className="wsremove-placeholder" role="status">
          <strong>占位：移除功能待接入</strong>
          <p>当前只展示交互，不会修改最近列表、workspace.db 或 .binder。</p>
          <p className="muted">
            已选择：{placeholder === "hide" ? "从最近列表移除" : "删除本地工作区数据"}
          </p>
          <div className="wsremove-actions">
            <button type="button" onClick={onClose}>关闭</button>
          </div>
        </div>
      ) : (
        <>
          <label className={"wsremove-option" + (mode === "hide" ? " selected" : "")}>
            <input
              type="radio"
              name={radioName}
              checked={mode === "hide"}
              autoFocus
              onChange={() => {
                setMode("hide");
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

          <label className={"wsremove-option wsremove-option-danger" + (mode === "purge" ? " selected" : "")}>
            <input
              type="radio"
              name={radioName}
              checked={mode === "purge"}
              onChange={() => {
                setMode("purge");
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

          {mode === "purge" && (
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
            <button type="button" onClick={onClose}>取消</button>
            <button
              type="button"
              className={mode === "purge" ? "wsremove-danger" : undefined}
              disabled={mode === "purge" && !purgeAck}
              onClick={confirmPlaceholder}
            >
              {mode === "purge" ? "删除本地数据" : "从列表移除"}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
