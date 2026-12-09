import { useCallback, useEffect, useRef, useState } from "react";
import { saveAllOpenDocuments, type SaveAllResult } from "../../services/edService";
import { devTrace } from "../../services/feDevLog";

/**
 * 工作区级保存全部（REQ-ED-019 / ED-SAVE-ALL-01）。
 * ⌘S/Ctrl+S 在 Workbench 焦点范围内捕获：保存所有已打开且有未保存修改的文档标签；
 * 不切换 activeTab/activePath/loadSeq，不改变编辑器焦点。工具栏/状态栏保存按钮仍只保存活动文档。
 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-004-RB-SYS-APP-CLOSE-012
 * type:     RB
 * chain:    APP-CLOSE
 * rules:    BR-SYS-STATE-004
 * boundary: in=WorkspaceSaveAllProps | out=WorkspaceSaveAllSurface | does_not=own_db_truth
 */
export function WorkspaceSaveAll() {
  const [phase, setPhase] = useState<"idle" | "saving" | "done">("idle");
  const [result, setResult] = useState<SaveAllResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const runSaveAll = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    clearHideTimer();
    setError(null);
    setResult(null);
    setPhase("saving");
    try {
      const outcome = await saveAllOpenDocuments();
      setResult(outcome);
      if (outcome.saved.length === 0 && outcome.failed.length === 0) {
        setPhase("idle");
        return;
      }
      setPhase("done");
      if (outcome.failed.length === 0) {
        hideTimerRef.current = window.setTimeout(() => setPhase("idle"), 3600);
      } else {
        devTrace(
          "ED_SAVE",
          "WARN",
          "save_all.failed",
          `saved=${outcome.saved.length} failed=${outcome.failed.length}`,
          {
            status: "partial_failure",
            meta: {
              savedCount: outcome.saved.length,
              failedCount: outcome.failed.length,
              failedPaths: outcome.failed.map((item) => item.relPath),
              failedReasons: outcome.failed.map((item) => item.message),
            },
          },
        );
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      devTrace("ED_SAVE", "ERROR", "save_all.failed", `exception=${reason}`, {
        status: "error",
        meta: { reason },
      });
      setError(reason);
      setPhase("done");
    } finally {
      busyRef.current = false;
    }
  }, [clearHideTimer]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.code !== "KeyS" && event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopPropagation();
      void runSaveAll();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      clearHideTimer();
    };
  }, [runSaveAll, clearHideTimer]);

  if (phase === "idle") return null;
  const failed = result?.failed ?? [];
  const savedCount = result?.saved.length ?? 0;
  const summary = phase === "saving"
    ? "正在保存全部文档…"
    : error
      ? `保存全部失败：${error}`
      : failed.length === 0
        ? `已保存 ${savedCount} 个文档`
        : `已保存 ${savedCount} 个，${failed.length} 个失败`;

  return (
    <div
      className={`workspace-save-all${phase === "done" && (failed.length > 0 || error) ? " failed" : ""}`}
      role="status"
      aria-live="polite"
      data-phase={phase}
    >
      <div className="workspace-save-all-head">
        <span>{summary}</span>
        <button
          type="button"
          aria-label="关闭保存提示"
          onClick={() => {
            clearHideTimer();
            setPhase("idle");
          }}
        >
          ×
        </button>
      </div>
      {failed.length > 0 && (
        <details className="workspace-save-all-details">
          <summary>查看失败文档</summary>
          <ul>
            {failed.map((failure) => (
              <li key={failure.relPath}>
                <span className="workspace-save-all-path">{failure.relPath}</span>
                <span>{failure.message}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
