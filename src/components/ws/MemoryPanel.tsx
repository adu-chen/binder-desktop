import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createMemoryEntry,
  listMemoryEntries,
  revokeMemoryEntry,
  setMemoryEntryEnabled,
  updateMemoryEntry,
  type MemoryEntryDto,
  type MemoryScope,
} from "../../services/astService";
import { emitBinderEvent, onBinderEvent } from "../../services/binderEvents";
import { formatIpcError } from "../../services/ipcClient";
import { makeMemoryReference, requestReferenceInsert } from "../../services/referencePayload";
import { Button, Dialog, Input, Select, Toast, type SelectOption } from "../ui";

const KIND_LABEL: Record<string, string> = {
  preference: "偏好",
  style: "风格",
  fact: "项目事实",
  session_context: "短期上下文",
};

const KIND_OPTIONS: SelectOption[] = [
  { value: "preference", label: "偏好（行文偏好、禁忌词）" },
  { value: "style", label: "风格（人称、句式、用词）" },
  { value: "fact", label: "项目事实（设定、人物、进度）" },
];

const USER_KIND_OPTIONS: SelectOption[] = KIND_OPTIONS.filter(
  (option) => option.value === "preference" || option.value === "style",
);

const SCOPE_OPTIONS: SelectOption[] = [
  { value: "workspace", label: "本项目" },
  { value: "user", label: "所有项目（用户偏好）" },
];

function sourceLabel(entry: MemoryEntryDto): string {
  if (entry.originTurn.startsWith("explicit-action")) return "来自对话";
  if (entry.originTurn.startsWith("manual")) return "手动添加";
  return "来自对话";
}

function formatDate(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-007-API-AST-AST-MEMORY-955, BR-AST-DATA-003-API-AST-AST-MEMORY-955, BR-AST-DATA-004-API-AST-AST-MEMORY-955
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-SYS-DATA-007, BR-AST-DATA-003, BR-AST-DATA-004
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=ActiveWorkspace | out=MemoryManagementUi(projectAndUserSections,crudToggleSearch) | does_not=autoWriteOrLeakProjectFactsIntoUserScope
 */
/**
 * 记忆库面板（AST-MEM-UI-01 / AST-MEM-USER-01）：
 * - 本项目：workspace 隔离，可新建/编辑/启停/删除/显式引用；
 * - 所有项目：本机全局用户级偏好，仅 preference/style；
 * - 启用中的条目由 AG 每回合自动带入（用户级 ≤100 tok + 项目级 ≤150 tok，总 ≤250 tok）；
 * - 删除 = revoke 终态，不可恢复；已删除可展开查看。
 */
export function MemoryPanel() {
  const [entries, setEntries] = useState<MemoryEntryDto[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [query, setQuery] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<MemoryEntryDto | null>(null);
  const [deleting, setDeleting] = useState<MemoryEntryDto | null>(null);
  const [injected, setInjected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" | "info" } | null>(null);
  const [form, setForm] = useState<{ scope: MemoryScope; kind: string; content: string }>({
    scope: "workspace",
    kind: "preference",
    content: "",
  });

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      setEntries((await listMemoryEntries()) ?? []);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
    return onBinderEvent("binder:memory-changed", () => {
      void load();
    });
  }, [load]);

  const activeCount = entries.filter((entry) => entry.status === "active").length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (!showDeleted && entry.status !== "active") return false;
      if (!needle) return true;
      return (
        entry.content.toLowerCase().includes(needle) ||
        (KIND_LABEL[entry.memoryKind] ?? entry.memoryKind).toLowerCase().includes(needle)
      );
    });
  }, [entries, query, showDeleted]);

  const userEntries = filtered.filter((entry) => entry.scope === "user");
  const projectEntries = filtered.filter((entry) => entry.scope === "workspace");

  const notifyChanged = () => emitBinderEvent("binder:memory-changed");

  const openCreate = (scope: MemoryScope) => {
    setEditing(null);
    setCreating(true);
    setFormError(null);
    setForm({ scope, kind: "preference", content: "" });
  };

  const openEdit = (entry: MemoryEntryDto) => {
    setCreating(false);
    setEditing(entry);
    setFormError(null);
    setForm({ scope: entry.scope, kind: entry.memoryKind, content: entry.content });
  };

  const closeForm = () => {
    if (busy) return;
    setCreating(false);
    setEditing(null);
    setFormError(null);
  };

  const submitForm = async () => {
    const content = form.content.trim();
    if (!content) {
      setFormError("请输入记忆内容。");
      return;
    }
    if (content.length > 400) {
      setFormError("记忆内容最多 400 字。");
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      if (editing) {
        await updateMemoryEntry(editing.entryId, content);
        setToast({ message: "记忆已更新", tone: "success" });
      } else {
        const result = await createMemoryEntry({ scope: form.scope, kind: form.kind, content });
        setToast({
          message: result.deduped ? "已存在相同记忆，未重复添加" : "已添加记忆",
          tone: "success",
        });
      }
      setCreating(false);
      setEditing(null);
      notifyChanged();
    } catch (error) {
      setFormError(formatIpcError(error));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (entry: MemoryEntryDto) => {
    try {
      await setMemoryEntryEnabled(entry.entryId, !entry.enabled);
      setEntries((prev) =>
        prev.map((item) =>
          item.entryId === entry.entryId ? { ...item, enabled: !item.enabled } : item,
        ),
      );
      notifyChanged();
      setToast({ message: entry.enabled ? "已停用，不再自动带入" : "已启用，下回合计入", tone: "info" });
    } catch (error) {
      setToast({ message: formatIpcError(error), tone: "error" });
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await revokeMemoryEntry(deleting.entryId);
      setDeleting(null);
      notifyChanged();
      setToast({ message: "已删除；撤销为终态，不可恢复", tone: "success" });
    } catch (error) {
      setToast({ message: formatIpcError(error), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const inject = (entry: MemoryEntryDto) => {
    // MemorySelectionRef：显式引用是自动注入的补充；data-only 快照，不写回 AST。
    requestReferenceInsert(makeMemoryReference(entry.entryId, entry.memoryKind, entry.content));
    setInjected(entry.entryId);
  };

  const renderList = (list: MemoryEntryDto[], scope: MemoryScope) => {
    if (list.length === 0) {
      return (
        <p className="muted ftn-hint">
          {scope === "user"
            ? "暂无用户级偏好。换项目也想保留的写作习惯放这里。"
            : "暂无项目记忆。Agent 在你明确说“记住”时会写入，也可以手动新建。"}
        </p>
      );
    }
    return (
      <ul className="tl-list memory-list" aria-label={scope === "user" ? "用户级写作偏好" : "本项目记忆"}>
        {list.map((entry) => (
          <li
            key={entry.entryId}
            className={`tl-node memory-item${entry.status === "revoked" ? " is-revoked" : ""}`}
          >
            <span className="memory-kind">{KIND_LABEL[entry.memoryKind] ?? entry.memoryKind}</span>
            <span className="memory-content">{entry.content}</span>
            <span className="memory-meta">
              {sourceLabel(entry)}
              {formatDate(entry.createdAt) ? ` · ${formatDate(entry.createdAt)}` : ""}
              {entry.status === "revoked" ? " · 已删除" : entry.enabled ? "" : " · 已停用"}
            </span>
            <span className="memory-actions">
              {entry.status === "active" ? (
                <>
                  <Button
                    size="sm"
                    variant={entry.enabled ? "ghost" : "secondary"}
                    aria-pressed={entry.enabled}
                    onClick={() => void toggle(entry)}
                  >
                    {entry.enabled ? "停用" : "启用"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(entry)}>
                    编辑
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(entry)}>
                    删除
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => inject(entry)}>
                    {injected === entry.entryId ? "已引用 ✓" : "引用"}
                  </Button>
                </>
              ) : (
                <span className="memory-revoked">不可恢复</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <>
      <div className="filetree-hd memory-hd">
        <span className="label">记忆库</span>
        <span className="memory-count" aria-label={`${activeCount} 条启用中记忆`}>
          {activeCount}
        </span>
        <button className="ghost ftn-refresh" onClick={() => void load()} title="刷新">
          ↻
        </button>
        <Button size="sm" variant="primary" onClick={() => openCreate("workspace")}>
          新建
        </Button>
      </div>
      <p className="muted ftn-hint memory-hint">
        启用中的条目会在每回合自动带入：用户级 ≤100 tok，本项目 ≤150 tok，总计 ≤250 tok；可逐条停用。
      </p>
      <Input
        aria-label="搜索记忆"
        placeholder="按内容或类型搜索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <label className="memory-filter">
        <input
          type="checkbox"
          checked={showDeleted}
          onChange={(event) => setShowDeleted(event.target.checked)}
        />
        显示已删除
      </label>

      {status === "error" ? <p className="ftn-error">加载失败</p> : null}
      {status === "loading" && entries.length === 0 ? (
        <p className="muted ftn-hint">加载中…</p>
      ) : null}

      {status !== "error" ? (
        <>
          <section className="memory-section" aria-labelledby="memory-user-title">
            <div className="memory-section-head">
              <h3 className="memory-section-title" id="memory-user-title">
                所有项目（用户偏好）
              </h3>
              <Button size="sm" variant="ghost" onClick={() => openCreate("user")}>
                新建
              </Button>
            </div>
            <p className="muted ftn-hint">仅偏好/风格；换项目仍生效，请勿写入项目私密信息。</p>
            {renderList(userEntries, "user")}
          </section>

          <section className="memory-section" aria-labelledby="memory-project-title">
            <div className="memory-section-head">
              <h3 className="memory-section-title" id="memory-project-title">
                本项目
              </h3>
              <Button size="sm" variant="ghost" onClick={() => openCreate("workspace")}>
                新建
              </Button>
            </div>
            <p className="muted ftn-hint">仅当前工作区可见；删除/撤销后不可恢复。</p>
            {renderList(projectEntries, "workspace")}
          </section>
        </>
      ) : null}

      <Dialog
        open={creating || editing !== null}
        onClose={closeForm}
        title={editing ? "编辑记忆" : "新建记忆"}
        description={
          form.scope === "user"
            ? "用户级偏好对所有项目生效，只允许偏好/风格；请勿写入项目私密事实。"
            : "项目记忆只在当前工作区生效。"
        }
        portal
        busy={busy}
        testId="memory-editor-dialog"
      >
        <div className="memory-form">
          <Select
            label="作用域"
            value={form.scope}
            options={SCOPE_OPTIONS}
            disabled={editing !== null || busy}
            onChange={(event) => {
              const scope = event.target.value as MemoryScope;
              setForm((prev) => ({
                ...prev,
                scope,
                kind:
                  scope === "user" && !["preference", "style"].includes(prev.kind)
                    ? "preference"
                    : prev.kind,
              }));
            }}
          />
          <Select
            label="类型"
            value={form.kind}
            options={form.scope === "user" ? USER_KIND_OPTIONS : KIND_OPTIONS}
            disabled={editing !== null || busy}
            onChange={(event) => setForm((prev) => ({ ...prev, kind: event.target.value }))}
          />
          <label className="ui-field__label" htmlFor="memory-content-input">
            内容
          </label>
          <textarea
            id="memory-content-input"
            className="ui-input memory-textarea"
            value={form.content}
            rows={4}
            maxLength={400}
            disabled={busy}
            aria-describedby={formError ? "memory-content-error" : "memory-content-hint"}
            onChange={(event) => setForm((prev) => ({ ...prev, content: event.target.value }))}
          />
          <span className="ui-field__hint" id="memory-content-hint">
            一句话级偏好/约定，最多 400 字；不要粘贴整篇资料或密钥。
          </span>
          {formError ? (
            <span className="ui-field__error" id="memory-content-error" role="alert">
              {formError}
            </span>
          ) : null}
          <div className="memory-form__actions">
            <Button variant="ghost" onClick={closeForm} disabled={busy}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void submitForm()} loading={busy}>
              保存
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
        title="删除这条记忆？"
        description="删除后立即停止自动注入，且不可恢复（撤销为终态）。"
        portal
        busy={busy}
        testId="memory-delete-dialog"
      >
        <div className="memory-form">
          <p className="memory-delete-copy">{deleting?.content}</p>
          <div className="memory-form__actions">
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void remove()} loading={busy}>
              删除
            </Button>
          </div>
        </div>
      </Dialog>

      <Toast
        open={toast !== null}
        message={toast?.message ?? ""}
        tone={toast?.tone}
        duration={2400}
        onDismiss={() => setToast(null)}
      />
    </>
  );
}
