import { useId, useState } from "react";
import type { WorkspaceRefView } from "../../store/workspaceShell";
import { Dialog } from "../ui/Dialog";
import { removeWorkspace } from "../../services/workspaceService";

type RemoveMode = "hide" | "purge";

/**
 * 工作区移除确认（Welcome / WorkspaceMenu 共用）。
 *
 * - hide：从最近列表软移除，保留 .binder、workspace.db 历史与磁盘文件；再次打开同目录会回到列表。
 * - purge：删除该 workspace 的全部 workspace_id 维度数据与 `<root>/.binder`，保留磁盘文档文件；
 *   需勾选二次确认，不可恢复。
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const radioName = useId();

  const confirmRemove = async () => {
    if (mode === "purge" && !purgeAck) return;
    setBusy(true);
    setError(null);
    try {
      await removeWorkspace(workspace.workspaceId, mode);
      onClose();
    } catch (e) {
      setError((e as { message?: string })?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      labelledBy={titleId}
      overlayClassName="wsremove-overlay"
      panelClassName="wsremove-dialog"
    >
      <div className="wsremove-title" id={titleId}>移除工作区</div>
      <p className="wsremove-path">{workspace.rootPath}</p>

      <label className={"wsremove-option" + (mode === "hide" ? " selected" : "")}>
        <input
          type="radio"
          name={radioName}
          checked={mode === "hide"}
          autoFocus
          disabled={busy}
          onChange={() => {
            setMode("hide");
            setPurgeAck(false);
            setError(null);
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
          disabled={busy}
          onChange={() => {
            setMode("purge");
            setPurgeAck(false);
            setError(null);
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
              disabled={busy}
              onChange={(event) => setPurgeAck(event.target.checked)}
            />
            我已知晓此操作不可恢复
          </label>
        </div>
      )}

      {error && (
        <p className="wsremove-error" role="alert">
          移除失败：{error}
        </p>
      )}

      <div className="wsremove-actions">
        <button type="button" onClick={onClose} disabled={busy}>取消</button>
        <button
          type="button"
          className={mode === "purge" ? "wsremove-danger" : undefined}
          disabled={busy || (mode === "purge" && !purgeAck)}
          onClick={() => void confirmRemove()}
        >
          {busy ? "处理中…" : mode === "purge" ? "删除本地数据" : "从列表移除"}
        </button>
      </div>
    </Dialog>
  );
}
