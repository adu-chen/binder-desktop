import { useState, type FormEvent } from 'react';
import { createAdmin, getAdmins, getAuditLogs, updateAdmin } from '../api/endpoints';
import type {
  AdminRole,
  AdminUser,
  AuditLogsQuery,
  CreateAdminInput,
  PageQuery,
  UpdateAdminInput,
} from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '../auth/permissions';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormField } from '../components/FormField';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { Pagination } from '../components/Pagination';
import { Tabs } from '../components/Tabs';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useToast } from '../components/ToastProvider';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatDateTime,
  formatInt,
  formatJson,
  fromDatetimeLocal,
} from '../utils/format';

type RbacTab = 'admins' | 'audit';

const AUDIT_ACTIONS = [
  'plans.create',
  'plans.update',
  'users.revoke_sessions',
  'users.override_update',
  'models.policy_update',
  'providers.health_check',
  'alerts.rule_create',
  'alerts.rule_update',
  'feedback.create',
  'feedback.update',
  'admins.create',
  'admins.update',
];

const ROLE_OPTIONS: AdminRole[] = ['super_admin', 'operator', 'support', 'auditor'];

function generateAdminToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface AdminFormValues {
  name: string;
  role: AdminRole;
  status: 'active' | 'disabled';
  token: string;
}

function AdminFormModal({
  mode,
  admin,
  onClose,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  admin: AdminUser | null;
  onClose: () => void;
  onSubmit: (input: CreateAdminInput | UpdateAdminInput, after: AdminUser | null) => void;
}) {
  const [values, setValues] = useState<AdminFormValues>({
    name: admin?.name ?? '',
    role: admin?.role ?? 'operator',
    status: admin?.status ?? 'active',
    token: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  const setValue = <K extends keyof AdminFormValues>(key: K, value: AdminFormValues[K]) =>
    setValues((previous) => ({ ...previous, [key]: value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!values.name.trim() || values.name.trim().length > 64) {
      setError('姓名必填，最长 64 字符');
      return;
    }
    if (values.token.trim() && (values.token.trim().length < 16 || values.token.trim().length > 256)) {
      setError('令牌长度必须为 16–256 字符');
      return;
    }
    if (mode === 'create' && !values.token.trim()) {
      setError('创建管理员必须提供令牌');
      return;
    }
    if (mode === 'create') {
      onSubmit(
        {
          name: values.name.trim(),
          role: values.role,
          status: values.status,
          token: values.token.trim(),
        },
        null,
      );
    } else {
      const patch: UpdateAdminInput = {
        name: values.name.trim(),
        role: values.role,
        status: values.status,
      };
      if (values.token.trim()) patch.token = values.token.trim();
      onSubmit(patch, admin);
    }
  };

  return (
    <Modal
      open
      title={mode === 'create' ? '新建管理员' : `编辑管理员 · ${admin?.name ?? ''}`}
      description="管理员令牌只由创建者提交并自行保管；服务端仅存 SHA-256 哈希，任何响应都不回显。"
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="admin-form">
            下一步确认
          </Button>
        </>
      }
    >
      <form id="admin-form" className="form-grid" onSubmit={submit} noValidate>
        <FormField label="姓名" htmlFor="admin-name" required>
          <input
            id="admin-name"
            className="input"
            value={values.name}
            maxLength={64}
            onChange={(event) => setValue('name', event.target.value)}
            placeholder="Op One"
            autoFocus
          />
        </FormField>
        <FormField label="角色" htmlFor="admin-role" required hint={ROLE_DESCRIPTIONS[values.role]}>
          <select
            id="admin-role"
            className="input"
            value={values.role}
            onChange={(event) => setValue('role', event.target.value as AdminRole)}
          >
            {ROLE_OPTIONS.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}（{role}）
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="状态" htmlFor="admin-status">
          <select
            id="admin-status"
            className="input"
            value={values.status}
            onChange={(event) => setValue('status', event.target.value as 'active' | 'disabled')}
          >
            <option value="active">启用</option>
            <option value="disabled">停用</option>
          </select>
        </FormField>
        <FormField
          label={mode === 'create' ? '管理员令牌' : '轮换令牌（可选）'}
          htmlFor="admin-token"
          required={mode === 'create'}
          hint={mode === 'create' ? '16–256 字符；服务端不回显' : '留空表示不轮换；轮换后旧令牌立即失效'}
          className="form-span"
        >
          <div className="token-row">
            <div className="input-with-action">
              <input
                id="admin-token"
                className="input mono-input"
                type={showToken ? 'text' : 'password'}
                value={values.token}
                maxLength={256}
                onChange={(event) => setValue('token', event.target.value)}
                placeholder={mode === 'create' ? '至少 16 字符的随机令牌' : '留空则不轮换'}
                autoComplete="off"
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowToken((value) => !value)}
                aria-label={showToken ? '隐藏令牌' : '显示令牌'}
              >
                {showToken ? '隐藏' : '显示'}
              </button>
            </div>
            <Button
              variant="secondary"
              icon="refresh"
              onClick={() => {
                const token = generateAdminToken();
                setValue('token', token);
                setShowToken(true);
              }}
            >
              生成随机令牌
            </Button>
          </div>
        </FormField>
        <div className="form-span">
          <InlineNotice tone="warning" title="令牌保管责任">
            令牌仅由管理员自行保管。服务端只保存 SHA-256 哈希且响应不回显；创建后请通过安全渠道交付，
            不要粘贴到工单、聊天记录或本页备注中。
          </InlineNotice>
        </div>
        {error ? (
          <div className="inline-error form-span" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

interface AuditFilterState {
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  from: string;
  to: string;
}

const EMPTY_AUDIT_FILTERS: AuditFilterState = {
  actorId: '',
  action: '',
  targetType: '',
  targetId: '',
  from: '',
  to: '',
};

type PendingAdminSave =
  | { mode: 'create'; input: CreateAdminInput }
  | { mode: 'edit'; admin: AdminUser; input: UpdateAdminInput };

function pendingTitle(pending: PendingAdminSave): string {
  if (pending.mode === 'create') return '确认创建管理员？';
  const input = pending.input;
  const statusChanged = Boolean(input.status && input.status !== pending.admin.status);
  const roleChanged = Boolean(input.role && input.role !== pending.admin.role);
  if (statusChanged && input.status === 'disabled') return '确认停用管理员？';
  if (statusChanged && input.status === 'active') return '确认启用管理员？';
  if (input.token) return '确认轮换管理员令牌？';
  if (roleChanged) return '确认变更管理员角色？';
  return '确认更新管理员？';
}

function pendingDescription(pending: PendingAdminSave) {
  if (pending.mode === 'create') {
    return (
      <>
        将创建管理员 <strong>{pending.input.name}</strong>（{ROLE_LABELS[pending.input.role]}，
        {pending.input.status === 'disabled' ? '停用' : '启用'}）。令牌由你提交，服务端只存哈希且不回显。
      </>
    );
  }
  const changes: string[] = [];
  if (pending.input.name && pending.input.name !== pending.admin.name) changes.push(`姓名 → ${pending.input.name}`);
  if (pending.input.role && pending.input.role !== pending.admin.role) changes.push(`角色 → ${ROLE_LABELS[pending.input.role]}`);
  if (pending.input.status && pending.input.status !== pending.admin.status) {
    changes.push(`状态 → ${pending.input.status === 'active' ? '启用' : '停用'}`);
  }
  if (pending.input.token) changes.push('轮换令牌（旧令牌立即失效）');
  return (
    <>
      目标管理员：<strong>{pending.admin.name}</strong>（{pending.admin.id}）。变更：{changes.join('；') || '无'}。
    </>
  );
}

export function RbacPage() {
  const { can } = useAuth();
  const toast = useToast();
  const canAdminsRead = can('admins:read');
  const canAdminsWrite = can('admins:write');
  const canAuditRead = can('audit:read');
  const [tab, setTab] = useState<RbacTab>(canAdminsRead ? 'admins' : 'audit');

  const [adminQuery, setAdminQuery] = useState<PageQuery>({ page: 1, page_size: 20 });
  const admins = useAsyncData(() => getAdmins(adminQuery), [adminQuery], {
    enabled: canAdminsRead && tab === 'admins',
  });

  const [adminForm, setAdminForm] = useState<{ mode: 'create' | 'edit'; admin: AdminUser | null } | null>(null);
  const [pending, setPending] = useState<PendingAdminSave | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);

  const [auditFilters, setAuditFilters] = useState<AuditFilterState>(EMPTY_AUDIT_FILTERS);
  const [auditQuery, setAuditQuery] = useState<AuditLogsQuery>({ page: 1, page_size: 50 });
  const audit = useAsyncData(() => getAuditLogs(auditQuery), [auditQuery], {
    enabled: canAuditRead && tab === 'audit',
  });

  const tabs = [
    ...(canAdminsRead ? [{ key: 'admins' as const, label: '管理员名册', count: admins.data?.total }] : []),
    ...(canAuditRead ? [{ key: 'audit' as const, label: '审计日志', count: audit.data?.total }] : []),
  ];

  const requestSave = (input: CreateAdminInput | UpdateAdminInput, admin: AdminUser | null) => {
    setAdminForm(null);
    setPending(
      admin
        ? { mode: 'edit', admin, input: input as UpdateAdminInput }
        : { mode: 'create', input: input as CreateAdminInput },
    );
  };

  const executeSave = async () => {
    if (!pending) return;
    if (pending.mode === 'create') {
      const result = await createAdmin(pending.input);
      setCreateNotice(
        `管理员「${result.admin.name}」已创建。${result.token_notice} 令牌仅由你自行保管，请通过安全渠道交付。`,
      );
      toast.success(`已创建管理员「${result.admin.name}」`);
    } else {
      const result = await updateAdmin(pending.admin.id, pending.input);
      toast.success(`已更新管理员「${result.admin.name}」`);
      if (pending.input.status === 'disabled') {
        toast.info(`管理员「${result.admin.name}」已停用，其令牌立即不可用`);
      }
    }
    setPending(null);
    admins.reload();
  };

  const quickStatus = (admin: AdminUser) => {
    setPending({
      mode: 'edit',
      admin,
      input: { status: admin.status === 'active' ? 'disabled' : 'active' },
    });
  };

  const applyAudit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const from = fromDatetimeLocal(auditFilters.from);
    const to = fromDatetimeLocal(auditFilters.to);
    if (from && to && from >= to) {
      toast.error('起始时间必须早于结束时间');
      return;
    }
    setAuditQuery({
      page: 1,
      page_size: auditQuery.page_size ?? 50,
      actor_id: auditFilters.actorId.trim(),
      action: auditFilters.action,
      target_type: auditFilters.targetType.trim(),
      target_id: auditFilters.targetId.trim(),
      from: from ?? undefined,
      to: to ?? undefined,
    });
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="RBAC & Audit"
        title="权限与审计"
        description="管理员名册（令牌只存哈希、不回显）与全量写操作审计日志；仅 super_admin 可创建/修改管理员。"
        actions={
          tab === 'admins' ? (
            <>
              <Button icon="refresh" variant="secondary" onClick={admins.reload} loading={admins.loading}>
                刷新
              </Button>
              <Button
                variant="primary"
                icon="plus"
                disabled={!canAdminsWrite}
                title={canAdminsWrite ? '新建管理员' : '当前角色无 admins:write 权限'}
                onClick={() => setAdminForm({ mode: 'create', admin: null })}
              >
                新建管理员
              </Button>
            </>
          ) : (
            <Button icon="refresh" variant="secondary" onClick={audit.reload} loading={audit.loading}>
              刷新
            </Button>
          )
        }
      />

      <Tabs tabs={tabs} active={tab} onChange={setTab} ariaLabel="权限与审计分区" />

      {tab === 'admins' ? (
        <>
          {!canAdminsRead ? (
            <InlineNotice tone="warning" title="缺少 admins:read">当前角色无法查看管理员名册。</InlineNotice>
          ) : (
            <>
              {createNotice ? (
                <InlineNotice tone="success" title="管理员已创建">
                  {createNotice}
                  <button type="button" className="link-button" onClick={() => setCreateNotice(null)}>
                    知道了
                  </button>
                </InlineNotice>
              ) : null}

              {admins.error ? <ErrorState error={admins.error} onRetry={admins.reload} /> : null}
              {admins.loading && !admins.data ? <LoadingState label="正在读取管理员名册…" /> : null}

              {admins.data ? (
                <>
                  <div className="table-wrap card-table">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>管理员</th>
                          <th>角色</th>
                          <th>状态</th>
                          <th>创建时间</th>
                          <th>更新时间</th>
                          <th className="align-right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {admins.data.items.map((admin) => (
                          <tr key={admin.id}>
                            <td>
                              <div className="cell-stack">
                                <strong>{admin.name}</strong>
                                <code>{admin.id}</code>
                              </div>
                            </td>
                            <td>
                              <Badge
                                tone={
                                  admin.role === 'super_admin'
                                    ? 'purple'
                                    : admin.role === 'operator'
                                      ? 'brand'
                                      : admin.role === 'support'
                                        ? 'info'
                                        : 'neutral'
                                }
                              >
                                {ROLE_LABELS[admin.role]}
                              </Badge>
                              <div className="muted small">{admin.role}</div>
                            </td>
                            <td>
                              <Badge tone={admin.status === 'active' ? 'success' : 'neutral'} dot>
                                {admin.status === 'active' ? '启用' : '停用'}
                              </Badge>
                            </td>
                            <td>{formatDateTime(admin.created_at)}</td>
                            <td>{formatDateTime(admin.updated_at)}</td>
                            <td className="align-right">
                              <div className="row-actions">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon="edit"
                                  disabled={!canAdminsWrite}
                                  title={canAdminsWrite ? '编辑/轮换令牌' : '当前角色无 admins:write 权限'}
                                  onClick={() => setAdminForm({ mode: 'edit', admin })}
                                >
                                  编辑
                                </Button>
                                <Button
                                  size="sm"
                                  variant={admin.status === 'active' ? 'ghost' : 'primary'}
                                  disabled={!canAdminsWrite}
                                  title={canAdminsWrite ? undefined : '当前角色无 admins:write 权限'}
                                  onClick={() => quickStatus(admin)}
                                >
                                  {admin.status === 'active' ? '停用' : '启用'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={admins.data.page}
                    pageSize={admins.data.page_size}
                    total={admins.data.total}
                    totalPages={admins.data.total_pages}
                    onChange={(page) => setAdminQuery((previous) => ({ ...previous, page }))}
                    disabled={admins.loading}
                  />
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {tab === 'audit' ? (
        <>
          {!canAuditRead ? (
            <InlineNotice tone="warning" title="缺少 audit:read">当前角色无法查看审计日志。</InlineNotice>
          ) : (
            <>
              <form className="filter-bar filter-bar-wrap" onSubmit={applyAudit}>
                <div className="filter-field">
                  <label htmlFor="audit-actor">actor_id</label>
                  <input
                    id="audit-actor"
                    className="input"
                    value={auditFilters.actorId}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, actorId: event.target.value }))}
                    placeholder="env:GW_ADMIN_TOKEN"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="audit-action">action</label>
                  <select
                    id="audit-action"
                    className="input"
                    value={auditFilters.action}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, action: event.target.value }))}
                  >
                    <option value="">全部</option>
                    {AUDIT_ACTIONS.map((action) => (
                      <option key={action} value={action}>
                        {action}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="filter-field">
                  <label htmlFor="audit-target-type">target_type</label>
                  <input
                    id="audit-target-type"
                    className="input"
                    value={auditFilters.targetType}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, targetType: event.target.value }))}
                    placeholder="user / plan / admin…"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="audit-target-id">target_id</label>
                  <input
                    id="audit-target-id"
                    className="input"
                    value={auditFilters.targetId}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, targetId: event.target.value }))}
                    placeholder="u_a@example.com"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="audit-from">from</label>
                  <input
                    id="audit-from"
                    className="input"
                    type="datetime-local"
                    value={auditFilters.from}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, from: event.target.value }))}
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="audit-to">to</label>
                  <input
                    id="audit-to"
                    className="input"
                    type="datetime-local"
                    value={auditFilters.to}
                    onChange={(event) => setAuditFilters((previous) => ({ ...previous, to: event.target.value }))}
                  />
                </div>
                <div className="filter-actions">
                  <Button type="submit" variant="primary" icon="search">
                    查询
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setAuditFilters(EMPTY_AUDIT_FILTERS);
                      setAuditQuery({ page: 1, page_size: 50 });
                    }}
                  >
                    重置
                  </Button>
                </div>
              </form>

              {audit.error ? <ErrorState error={audit.error} onRetry={audit.reload} /> : null}
              {audit.loading && !audit.data ? <LoadingState label="正在读取审计日志…" /> : null}

              {audit.data ? (
                <>
                  <div className="table-meta">
                    <span>
                      共 <strong>{formatInt(audit.data.total)}</strong> 条审计
                    </span>
                    <span className="muted">所有管理端写操作（成功/失败）均强制留痕</span>
                  </div>
                  {audit.data.items.length === 0 ? (
                    <EmptyState title="没有匹配的审计记录" description="调整过滤条件；写操作发生后再查询。" icon="shield" />
                  ) : (
                    <div className="table-wrap card-table">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>操作者</th>
                            <th>Action</th>
                            <th>目标</th>
                            <th>状态</th>
                            <th>Detail</th>
                          </tr>
                        </thead>
                        <tbody>
                          {audit.data.items.map((entry) => {
                            const status =
                              entry.detail && typeof entry.detail.status === 'number' ? entry.detail.status : null;
                            return (
                              <tr key={entry.id}>
                                <td>{formatDateTime(entry.ts)}</td>
                                <td>
                                  <div className="cell-stack">
                                    <strong>{entry.actor_id}</strong>
                                    <span className="muted small">{entry.actor_role}</span>
                                  </div>
                                </td>
                                <td>
                                  <code>{entry.action}</code>
                                </td>
                                <td>
                                  <div className="cell-stack">
                                    <span>{entry.target_type ?? '—'}</span>
                                    <code className="small-code">{entry.target_id ?? '—'}</code>
                                  </div>
                                </td>
                                <td>
                                  {status === null ? (
                                    <span className="muted">—</span>
                                  ) : (
                                    <Badge tone={status < 400 ? 'success' : status < 500 ? 'warning' : 'danger'}>
                                      HTTP {status}
                                    </Badge>
                                  )}
                                </td>
                                <td>
                                  <details className="detail-json">
                                    <summary>展开</summary>
                                    <pre>{formatJson(entry.detail)}</pre>
                                  </details>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <Pagination
                    page={audit.data.page}
                    pageSize={audit.data.page_size}
                    total={audit.data.total}
                    totalPages={audit.data.total_pages}
                    onChange={(page) => setAuditQuery((previous) => ({ ...previous, page }))}
                    disabled={audit.loading}
                  />
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {adminForm ? (
        <AdminFormModal
          key={`${adminForm.mode}-${adminForm.admin?.id ?? 'new'}`}
          mode={adminForm.mode}
          admin={adminForm.admin}
          onClose={() => setAdminForm(null)}
          onSubmit={requestSave}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending ? pendingTitle(pending) : '确认操作'}
        description={pending ? pendingDescription(pending) : null}
        confirmLabel="确认执行"
        tone={
          pending?.mode === 'edit' && pending.input.status === 'disabled' && pending.admin.status !== 'disabled'
            ? 'danger'
            : 'primary'
        }
        noteMode="optional"
        noteLabel="操作备注（仅本次确认，不提交到管理员接口）"
        notePlaceholder="可填写原因；管理员接口无备注字段，服务端审计记录动作与目标"
        onCancel={() => setPending(null)}
        onConfirm={executeSave}
      />

    </div>
  );
}
