import { useCallback, useEffect, useMemo, useState } from "react";
import { edStore, isDirtyTabState, useEdStore } from "../../store/edStore";
import { useTabsStore } from "../../store/tabsStore";
import {
  listTimeline,
  loadDocs,
  previewNode,
  previewNodeDetail,
  restoreNode,
  type TimelineEntryDto,
  type TimelinePreviewDto,
} from "../../services/wsService";
import { openDocument } from "../../services/edService";
import { resolveDecision } from "../../services/agService";
import {
  clearExternalSession,
  findExternalAdapterForPath,
  isExternalSessionDirty,
  notifyExternalSessionChange,
} from "../../services/edSessionAdapter";
import { clearDocxV2Session } from "../../docxEngine/v2SessionStore";
import { activeSession, agStore } from "../../store/agStore";

type TimelineScope = "document" | "workspace";
type TimelineKindFilter = "all" | "document" | "workspace_operation";

function formatDateHeading(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "未知日期";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  const sameYear = d.getFullYear() === now.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return sameYear ? `${mm}月${dd}日` : `${d.getFullYear()}-${mm}-${dd}`;
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatFullTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
}

function formatByteLen(bytes?: number): string | null {
  if (typeof bytes !== "number" || Number.isNaN(bytes)) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function basenameOf(path?: string | null): string {
  if (!path) return "";
  return path.split("/").pop() || path;
}

function resolveDocNodeLabel(node: TimelineEntryDto): string {
  if (node.label && node.label.trim()) return node.label;
  if (node.source_kind === "apply") return "AI 修改落盘";
  if (node.source_kind === "restore") return "还原";
  return "保存";
}

function resolveOpBadge(node: TimelineEntryDto): string {
  if (node.action_label && node.action_label.trim()) return node.action_label;
  return "资源";
}

function isTargetPathDirty(relPath: string | null): boolean {
  if (!relPath) return false;
  const session = edStore.getSnapshot().sessions[relPath];
  if (session && isDirtyTabState(session.tabState)) return true;
  return isExternalSessionDirty(relPath);
}

/**
 * 工作区时间轴面板（A-SYS-C-T-02 §3 时间轴归 WS · DocumentTimeline/TERM-WS-002 · WorkspaceTimeline/TERM-WS-005）。
 * 支持「当前文档 / 工作区」双视角切换、日期分组、底部固定预览抽屉与结构化资源操作详情；
 * 还原前检测未保存脏态并防重复提交，还原后按真实目标路径与格式宿主刷新（历史/还原态以后端为准，X-FORBID-007）。
 */
export function TimelinePanel() {
  const { openPath } = useEdStore();
  const { tabs, activeTabId } = useTabsStore();
  const activeTabPath = useMemo(
    () => tabs.find((t) => t.id === activeTabId)?.path ?? openPath ?? null,
    [tabs, activeTabId, openPath],
  );

  const [scope, setScope] = useState<TimelineScope>(() => (activeTabPath ? "document" : "workspace"));
  const [kindFilter, setKindFilter] = useState<TimelineKindFilter>("all");
  const [nodes, setNodes] = useState<TimelineEntryDto[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<TimelinePreviewDto | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmRestoreNode, setConfirmRestoreNode] = useState<TimelineEntryDto | null>(null);
  const [pendingOpDecision, setPendingOpDecision] = useState<{
    entryId: string;
    requestId: string;
    summary: string;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  // 当前无打开文档时自动回落到工作区视角；重新打开文档时默认回到文档视角。
  useEffect(() => {
    if (!activeTabPath) {
      setScope("workspace");
    }
  }, [activeTabPath]);

  const effectivePath = scope === "document" ? activeTabPath : null;

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const list = await listTimeline(effectivePath, { entryKind: kindFilter });
      setNodes([...list].reverse()); // 最近节点在前
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [effectivePath, kindFilter]);

  useEffect(() => {
    setSelected(null);
    setPreview(null);
    setConfirmRestoreNode(null);
    setPendingOpDecision(null);
    setRestoreError(null);
    setRestoreNotice(null);
    void load();
  }, [load]);

  // 监听文档保存、资源操作与 diff 落盘事件，即时刷新时间轴。
  useEffect(() => {
    const onDocSaved = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (scope === "workspace" || !detail?.path || detail.path === effectivePath) {
        void load();
      }
    };
    const onTimelineChanged = () => {
      void load();
    };
    window.addEventListener("binder:doc-saved", onDocSaved);
    window.addEventListener("binder:timeline-changed", onTimelineChanged);
    window.addEventListener("binder:diff-settled", onTimelineChanged);
    return () => {
      window.removeEventListener("binder:doc-saved", onDocSaved);
      window.removeEventListener("binder:timeline-changed", onTimelineChanged);
      window.removeEventListener("binder:diff-settled", onTimelineChanged);
    };
  }, [load, scope, effectivePath]);

  const selectedNode = useMemo(
    () => nodes.find((candidate) => candidate.entry_id === selected) ?? null,
    [nodes, selected],
  );

  // 当前文档下最新的文档版本序号（用于标注「当前」徽标）。
  const latestDocSeq = useMemo(() => {
    let maxSeq = 0;
    for (const n of nodes) {
      if (n.entry_kind === "document" && n.version_seq > maxSeq) {
        maxSeq = n.version_seq;
      }
    }
    return maxSeq;
  }, [nodes]);

  // 按日期分组（保持已倒序的相对顺序）。
  const groupedNodes = useMemo(() => {
    const groups: Array<{ dateLabel: string; items: TimelineEntryDto[] }> = [];
    for (const node of nodes) {
      const dateLabel = formatDateHeading(node.created_at);
      const last = groups[groups.length - 1];
      if (last && last.dateLabel === dateLabel) {
        last.items.push(node);
      } else {
        groups.push({ dateLabel, items: [node] });
      }
    }
    return groups;
  }, [nodes]);

  const select = async (entryId: string) => {
    if (selected === entryId) {
      setSelected(null);
      setPreview(null);
      setConfirmRestoreNode(null);
      setRestoreError(null);
      setRestoreNotice(null);
      return;
    }
    setSelected(entryId);
    setConfirmRestoreNode(null);
    setRestoreError(null);
    setRestoreNotice(null);
    setPreviewLoading(true);
    try {
      const detail = typeof previewNodeDetail === "function"
        ? await previewNodeDetail(entryId)
        : { content: await previewNode(entryId) };
      setPreview(detail);
    } catch (e) {
      const err = e as { message?: string };
      setPreview({ content: `（预览失败：${err?.message ?? e}）` });
    } finally {
      setPreviewLoading(false);
    }
  };

  const executeRestore = async (node: TimelineEntryDto) => {
    if (restoring) return;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    setConfirmRestoreNode(null);
    try {
      const result = await restoreNode(
        node.entry_id,
        node.entry_kind === "workspace_operation"
          ? activeSession(agStore.getSnapshot()).id
          : undefined,
      );
      if (result.decision_request) {
        const payloadObj = result.decision_request.payload && typeof result.decision_request.payload === "object"
          ? (result.decision_request.payload as Record<string, unknown>)
          : null;
        const summary = typeof payloadObj?.summary === "string" && payloadObj.summary.trim()
          ? payloadObj.summary
          : `恢复 ${node.label || basenameOf(node.target?.rel_path) || "工作区资源"}`;
        agStore.setPendingDecision({
          requestId: result.decision_request.request_id,
          kind: result.decision_request.kind,
          payload: result.decision_request.payload,
        });
        setPendingOpDecision({
          entryId: node.entry_id,
          requestId: result.decision_request.request_id,
          summary,
        });
        return;
      }
      const targetPath = node.target?.rel_path || effectivePath;
      if (targetPath) {
        clearDocxV2Session(targetPath);
        if (findExternalAdapterForPath(targetPath)) {
          clearExternalSession(targetPath);
          notifyExternalSessionChange();
          window.dispatchEvent(new CustomEvent("binder:doc-restored", { detail: { path: targetPath } }));
        } else {
          await openDocument(targetPath);
        }
      }
      setRestoreNotice(
        node.entry_kind === "document"
          ? `已还原至 #${node.version_seq} 并记录新时间轴节点`
          : "已执行还原",
      );
      await load();
    } catch (e) {
      const err = e as { message?: string };
      setRestoreError(`还原失败：${err?.message ?? e}`);
    } finally {
      setRestoring(false);
    }
  };

  const requestRestore = (node: TimelineEntryDto) => {
    if (restoring) return;
    setRestoreError(null);
    setRestoreNotice(null);
    setPendingOpDecision(null);
    if (node.entry_kind === "document") {
      setConfirmRestoreNode(node);
      return;
    }
    void executeRestore(node);
  };

  const resolveOpRestoreDecision = async (outcome: "confirm" | "cancel") => {
    if (!pendingOpDecision || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    const current = pendingOpDecision;
    try {
      const res = await resolveDecision(current.requestId, outcome);
      if (agStore.getSnapshot().pendingDecision?.requestId === current.requestId) {
        agStore.setPendingDecision(null);
      }
      setPendingOpDecision(null);
      if (outcome === "cancel") {
        setRestoreNotice("已取消资源恢复");
        return;
      }
      const receipt = res.workspaceOperationReceipt;
      if (receipt && receipt.final_status !== "completed") {
        setRestoreError(`资源恢复未完全完成（${receipt.final_status}），请核对磁盘与时间轴记录。`);
      } else {
        setRestoreNotice("资源已恢复并记录新的时间轴条目");
      }
      await loadDocs().catch(() => undefined);
      await load();
    } catch (e) {
      const err = e as { message?: string };
      setRestoreError(`恢复执行失败：${err?.message ?? e}`);
    } finally {
      setRestoring(false);
    }
  };

  const confirmTargetDirty = useMemo(
    () => (confirmRestoreNode ? isTargetPathDirty(confirmRestoreNode.target?.rel_path || effectivePath) : false),
    [confirmRestoreNode, effectivePath],
  );

  const headerTitle = scope === "document" && activeTabPath
    ? basenameOf(activeTabPath)
    : "工作区时间轴";

  return (
    <div className="tl-shell">
      <div className="tl-top">
        <div className="filetree-hd tl-hd">
          <div className="tl-hd-title-wrap">
            <span className="label tl-hd-prefix">时间轴</span>
            {scope === "document" && activeTabPath && (
              <span className="tl-hd-doc" title={activeTabPath}>
                {headerTitle}
              </span>
            )}
          </div>
          <button
            type="button"
            className="ghost ftn-refresh"
            onClick={() => void load()}
            title="刷新时间轴"
            aria-label="刷新时间轴"
          >
            ↻
          </button>
        </div>

        <div className="tl-controls">
          <div className="tl-scope-tabs" role="tablist" aria-label="时间轴范围">
            <button
              type="button"
              role="tab"
              aria-selected={scope === "document"}
              disabled={!activeTabPath}
              className={`tl-scope-tab${scope === "document" ? " active" : ""}`}
              onClick={() => setScope("document")}
              title={activeTabPath ? `查看 ${activeTabPath} 的文档时间轴` : "请先打开一个文档"}
            >
              当前文档
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "workspace"}
              className={`tl-scope-tab${scope === "workspace" ? " active" : ""}`}
              onClick={() => setScope("workspace")}
              title="查看整个工作区的资源操作历史（含已删除文件）"
            >
              工作区
            </button>
          </div>
          {scope === "document" && (
            <div className="tl-filter-group" aria-label="条目筛选">
              {(
                [
                  ["all", "全部"],
                  ["document", "版本"],
                  ["workspace_operation", "资源"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`tl-filter-pill${kindFilter === value ? " active" : ""}`}
                  onClick={() => setKindFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="tl-body">
        {status === "loading" && <p className="muted ftn-hint">加载中…</p>}
        {status === "error" && <p className="ftn-error">加载失败</p>}
        {status === "ready" && nodes.length === 0 && (
          <p className="muted ftn-hint">
            {scope === "workspace"
              ? "暂无工作区资源操作记录（新建、重命名、移动或删除文件后产生）"
              : "暂无时间轴记录（保存文档、AI 修改或执行文件操作后产生）"}
          </p>
        )}

        {groupedNodes.map((group) => (
          <div key={group.dateLabel} className="tl-date-group">
            <div className="tl-date-heading">{group.dateLabel}</div>
            <div className="tl-list">
              {group.items.map((n) => {
                const isOp = n.entry_kind === "workspace_operation";
                const isCurrent = !isOp && scope === "document" && n.version_seq === latestDocSeq && latestDocSeq > 0;
                const badgeText = isOp ? resolveOpBadge(n) : `#${n.version_seq}`;
                const mainLabel = isOp ? (n.label || "资源操作") : resolveDocNodeLabel(n);
                const subTarget = isOp && scope === "workspace" && n.target?.rel_path
                  ? n.target.rel_path
                  : null;
                return (
                  <button
                    key={n.entry_id}
                    type="button"
                    className={`tl-node${selected === n.entry_id ? " active" : ""}${isOp ? " is-op" : ""}`}
                    onClick={() => void select(n.entry_id)}
                    title={`${mainLabel} · ${formatFullTime(n.created_at)}`}
                  >
                    <span className={`tl-seq${isOp ? " is-op" : ""}`}>{badgeText}</span>
                    <span className="tl-main">
                      <span className="tl-label-row">
                        <span className="tl-label">{mainLabel}</span>
                        {isCurrent && <span className="tl-current-tag">当前</span>}
                        {isOp && n.status_label && n.status_label !== "已完成" && (
                          <span className="tl-status-tag">{n.status_label}</span>
                        )}
                      </span>
                      {subTarget && <span className="tl-subpath">{subTarget}</span>}
                    </span>
                    <span className="tl-time">{formatShortTime(n.created_at)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {selected && selectedNode && (
        <div className="tl-preview" aria-label="时间轴节点预览">
          <div className="tl-preview-hd">
            <div className="tl-preview-meta">
              <span className="label">
                {selectedNode.entry_kind === "workspace_operation"
                  ? "资源操作详情"
                  : `版本 #${selectedNode.version_seq}`}
              </span>
              <span className="tl-preview-sub">
                {formatShortTime(selectedNode.created_at)}
                {formatByteLen(preview?.byte_len) ? ` · ${formatByteLen(preview?.byte_len)}` : ""}
              </span>
            </div>
            <div className="tl-preview-actions">
              <button
                type="button"
                className="tl-restore"
                disabled={restoring || selectedNode.recoverable === false}
                onClick={() => requestRestore(selectedNode)}
              >
                {restoring
                  ? "还原中…"
                  : selectedNode.entry_kind === "workspace_operation"
                    ? "生成恢复确认"
                    : "还原此版本"}
              </button>
              <button
                type="button"
                className="ghost tl-preview-close"
                aria-label="关闭预览"
                title="关闭预览"
                onClick={() => {
                  setSelected(null);
                  setPreview(null);
                  setConfirmRestoreNode(null);
                }}
              >
                ×
              </button>
            </div>
          </div>

          {confirmRestoreNode?.entry_id === selected && (
            <div className="ftn-confirm" role="alertdialog" aria-label="确认还原历史版本">
              <p className="ftn-confirm-msg">
                还原到版本 #{confirmRestoreNode.version_seq}？当前磁盘内容将被该版本覆盖（会前进式记录一个新的时间轴节点，历史不丢失）。
              </p>
              {confirmTargetDirty && (
                <p className="tl-dirty-warn" role="alert">
                  当前文档有未保存修改，还原将覆盖这些未保存内容。
                </p>
              )}
              <div className="ftn-confirm-actions">
                <button
                  type="button"
                  className="ftn-confirm-danger"
                  disabled={restoring}
                  onClick={() => void executeRestore(confirmRestoreNode)}
                >
                  {confirmTargetDirty ? "覆盖未保存并还原" : "确认还原"}
                </button>
                <button type="button" onClick={() => setConfirmRestoreNode(null)}>
                  取消
                </button>
              </div>
            </div>
          )}

          {pendingOpDecision?.entryId === selected && (
            <div className="ftn-confirm" role="alertdialog" aria-label="确认恢复工作区资源">
              <p className="ftn-confirm-msg">
                {pendingOpDecision.summary}？确认后系统会重新核验路径冲突并恢复资源，同时追加新的时间轴条目。
              </p>
              <div className="ftn-confirm-actions">
                <button
                  type="button"
                  className="ftn-confirm-danger"
                  disabled={restoring}
                  onClick={() => void resolveOpRestoreDecision("confirm")}
                >
                  {restoring ? "恢复中…" : "确认恢复"}
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void resolveOpRestoreDecision("cancel")}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {restoreNotice && (
            <div className="tl-notice is-ok" role="status">
              <span>{restoreNotice}</span>
              <button type="button" className="ghost" aria-label="关闭提示" onClick={() => setRestoreNotice(null)}>
                ×
              </button>
            </div>
          )}

          {restoreError && (
            <div className="ftn-notice is-error" role="alert">
              <span>{restoreError}</span>
              <button type="button" className="ghost" aria-label="关闭提示" onClick={() => setRestoreError(null)}>
                ×
              </button>
            </div>
          )}

          {previewLoading ? (
            <p className="muted ftn-hint">正在读取快照…</p>
          ) : preview?.operation_detail ? (
            <div className="tl-op-card">
              <div className="tl-op-row">
                <span className="tl-op-k">操作</span>
                <span className="tl-op-v">{preview.operation_detail.summary}</span>
              </div>
              <div className="tl-op-row">
                <span className="tl-op-k">状态</span>
                <span className="tl-op-v">
                  {preview.operation_detail.status_label} · {preview.operation_detail.recoverable ? "可恢复" : "不可恢复"}
                </span>
              </div>
              {preview.operation_detail.before_paths.length > 0 && (
                <div className="tl-op-row">
                  <span className="tl-op-k">变更前</span>
                  <span className="tl-op-v tl-op-paths">
                    {preview.operation_detail.before_paths.join("、")}
                  </span>
                </div>
              )}
              {preview.operation_detail.after_paths.length > 0 && (
                <div className="tl-op-row">
                  <span className="tl-op-k">变更后</span>
                  <span className="tl-op-v tl-op-paths">
                    {preview.operation_detail.after_paths.join("、")}
                  </span>
                </div>
              )}
              <div className="tl-op-row">
                <span className="tl-op-k">回执</span>
                <span className="tl-op-v">
                  执行 {preview.operation_detail.receipt_count} 项
                  {preview.operation_detail.compensation_count > 0
                    ? ` · 补偿 ${preview.operation_detail.compensation_count} 项`
                    : ""}
                </span>
              </div>
            </div>
          ) : (
            <pre className="tl-preview-body">{preview?.content ?? ""}</pre>
          )}
        </div>
      )}
    </div>
  );
}
