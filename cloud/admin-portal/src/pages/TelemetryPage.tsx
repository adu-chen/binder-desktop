import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { formatError } from '../api/errors';
import {
  createFeedback,
  getFeedback,
  getTelemetrySummary,
  updateFeedback,
} from '../api/endpoints';
import type { FeedbackQuery, FeedbackStatus, FeedbackTicket, TelemetryQuery } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Badge } from '../components/Badge';
import { BarList } from '../components/BarList';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { Pagination } from '../components/Pagination';
import { StatCard } from '../components/StatCard';
import { Tabs } from '../components/Tabs';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useToast } from '../components/ToastProvider';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatDateTime,
  formatInt,
  formatPercent,
  fromDatetimeLocal,
  isoDaysAgo,
  toDatetimeLocal,
} from '../utils/format';
import { FEEDBACK_STATUS_LABELS, FEEDBACK_STATUS_TONES } from '../utils/labels';

type TelemetryTab = 'telemetry' | 'feedback';

const FEEDBACK_STATUSES: FeedbackStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

interface FeedbackFormValues {
  category: string;
  title: string;
  userId: string;
  assignee: string;
  note: string;
  status: FeedbackStatus;
}

function FeedbackFormModal({
  ticket,
  onClose,
  onSaved,
}: {
  ticket: FeedbackTicket | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const editing = Boolean(ticket);
  const [values, setValues] = useState<FeedbackFormValues>({
    category: ticket?.category ?? 'bug',
    title: ticket?.title ?? '',
    userId: ticket?.user_id ?? '',
    assignee: ticket?.assignee ?? '',
    note: ticket?.note ?? '',
    status: ticket?.status ?? 'open',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setValue = <K extends keyof FeedbackFormValues>(key: K, value: FeedbackFormValues[K]) =>
    setValues((previous) => ({ ...previous, [key]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!editing) {
      if (!values.category.trim() || values.category.trim().length > 64) {
        setError('分类必填，最长 64 字符');
        return;
      }
      if (!values.title.trim() || values.title.trim().length > 200) {
        setError('标题必填，最长 200 字符');
        return;
      }
    }
    if (values.note.length > 4000) {
      setError('备注最长 4000 字符');
      return;
    }
    if (values.assignee.length > 64) {
      setError('指派对象最长 64 字符');
      return;
    }
    setBusy(true);
    try {
      if (editing && ticket) {
        await updateFeedback(ticket.id, {
          status: values.status,
          assignee: values.assignee.trim() || null,
          note: values.note.trim() || null,
        });
        toast.success(`已更新工单 ${ticket.id}`);
      } else {
        await createFeedback({
          category: values.category.trim(),
          title: values.title.trim(),
          user_id: values.userId.trim() || undefined,
          assignee: values.assignee.trim() || undefined,
          note: values.note.trim() || undefined,
          status: values.status,
        });
        toast.success('已创建反馈工单');
      }
      onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? formatError(caught) : '保存失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={editing ? `流转工单 · ${ticket?.id}` : '新建反馈工单'}
      description={
        editing
          ? '可更新状态、指派与备注；工单详情与操作会写入审计。'
          : '工单由管理员录入，不会自动采集用户请求正文。'
      }
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="feedback-form" loading={busy}>
            {editing ? '保存流转' : '创建工单'}
          </Button>
        </>
      }
    >
      <form id="feedback-form" className="form-grid" onSubmit={submit} noValidate>
        {!editing ? (
          <>
            <FormField label="分类" htmlFor="feedback-category" required hint="例如 bug / feature / billing">
              <input
                id="feedback-category"
                className="input"
                value={values.category}
                maxLength={64}
                onChange={(event) => setValue('category', event.target.value)}
                placeholder="bug"
              />
            </FormField>
            <FormField label="标题" htmlFor="feedback-title" required>
              <input
                id="feedback-title"
                className="input"
                value={values.title}
                maxLength={200}
                onChange={(event) => setValue('title', event.target.value)}
                placeholder="例如：导出 PDF 失败"
              />
            </FormField>
            <FormField label="用户 ID（可选）" htmlFor="feedback-user" hint="关联用户画像；留空表示非特定用户">
              <input
                id="feedback-user"
                className="input"
                value={values.userId}
                maxLength={200}
                onChange={(event) => setValue('userId', event.target.value)}
                placeholder="u_a@example.com"
              />
            </FormField>
          </>
        ) : (
          <div className="form-span ticket-meta">
            <Badge tone={FEEDBACK_STATUS_TONES[ticket!.status]} dot>
              {FEEDBACK_STATUS_LABELS[ticket!.status]}
            </Badge>
            <span className="muted">
              创建于 {formatDateTime(ticket!.ts)} · 用户 {ticket!.user_id ?? '—'}
            </span>
          </div>
        )}
        <FormField label="状态" htmlFor="feedback-status">
          <select
            id="feedback-status"
            className="input"
            value={values.status}
            onChange={(event) => setValue('status', event.target.value as FeedbackStatus)}
          >
            {FEEDBACK_STATUSES.map((status) => (
              <option key={status} value={status}>
                {FEEDBACK_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="指派对象" htmlFor="feedback-assignee" hint="≤64 字符，可留空">
          <input
            id="feedback-assignee"
            className="input"
            value={values.assignee}
            maxLength={64}
            onChange={(event) => setValue('assignee', event.target.value)}
            placeholder="operator-a"
          />
        </FormField>
        <FormField label="备注" htmlFor="feedback-note" className="form-span" hint="≤4000 字符">
          <textarea
            id="feedback-note"
            className="input textarea"
            rows={4}
            maxLength={4000}
            value={values.note}
            onChange={(event) => setValue('note', event.target.value)}
            placeholder="复现步骤 / 处理结论"
          />
        </FormField>
        {error ? (
          <div className="inline-error form-span" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function TelemetryPage() {
  const { can } = useAuth();
  const toast = useToast();
  const canTelemetry = can('telemetry:read');
  const canFeedback = can('feedback:read');
  const canWriteFeedback = can('feedback:write');

  const initialRange = {
    from: toDatetimeLocal(isoDaysAgo(7)),
    to: toDatetimeLocal(new Date().toISOString()),
    isoFrom: isoDaysAgo(7),
    isoTo: new Date().toISOString(),
  };

  const [tab, setTab] = useState<TelemetryTab>(canTelemetry ? 'telemetry' : 'feedback');
  const [fromInput, setFromInput] = useState(initialRange.from);
  const [toInput, setToInput] = useState(initialRange.to);
  const [eventType, setEventType] = useState('');
  const [platform, setPlatform] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [telemetryUser, setTelemetryUser] = useState('');
  const [telemetryQuery, setTelemetryQuery] = useState<TelemetryQuery>({
    from: initialRange.isoFrom,
    to: initialRange.isoTo,
  });

  const [feedbackStatus, setFeedbackStatus] = useState<FeedbackStatus | ''>('');
  const [feedbackCategory, setFeedbackCategory] = useState('');
  const [feedbackUser, setFeedbackUser] = useState('');
  const [feedbackQuery, setFeedbackQuery] = useState<FeedbackQuery>({ page: 1, page_size: 20 });
  const [feedbackModal, setFeedbackModal] = useState<{ ticket: FeedbackTicket | null } | null>(null);

  const telemetry = useAsyncData(() => getTelemetrySummary(telemetryQuery), [telemetryQuery], {
    enabled: canTelemetry && tab === 'telemetry',
  });
  const feedback = useAsyncData(() => getFeedback(feedbackQuery), [feedbackQuery], {
    enabled: canFeedback && tab === 'feedback',
  });

  const tabs = [
    ...(canTelemetry ? [{ key: 'telemetry' as const, label: '端侧事件' }] : []),
    ...(canFeedback
      ? [{ key: 'feedback' as const, label: '反馈工单', count: feedback.data?.total }]
      : []),
  ];

  const applyTelemetry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const from = fromDatetimeLocal(fromInput);
    const to = fromDatetimeLocal(toInput);
    if (from && to && from >= to) {
      toast.error('起始时间必须早于结束时间');
      return;
    }
    setTelemetryQuery({
      from: from ?? undefined,
      to: to ?? undefined,
      event_type: eventType.trim(),
      platform: platform.trim(),
      app_version: appVersion.trim(),
      user_id: telemetryUser.trim(),
    });
  };

  const applyFeedback = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedbackQuery({
      page: 1,
      page_size: 20,
      status: feedbackStatus,
      category: feedbackCategory.trim(),
      user_id: feedbackUser.trim(),
    });
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Telemetry & Feedback"
        title="Telemetry 与反馈"
        description="端侧脱敏事件聚合（按类型 / 平台 / 版本 / 近期错误）与反馈工单流转；不展示任何请求正文。"
        actions={
          tab === 'telemetry' ? (
            <Button icon="refresh" variant="secondary" onClick={telemetry.reload} loading={telemetry.loading}>
              刷新
            </Button>
          ) : (
            <Button
              variant="primary"
              icon="plus"
              disabled={!canWriteFeedback}
              title={canWriteFeedback ? '新建反馈工单' : '当前角色无 feedback:write 权限'}
              onClick={() => setFeedbackModal({ ticket: null })}
            >
              新建工单
            </Button>
          )
        }
      />

      <Tabs tabs={tabs} active={tab} onChange={setTab} ariaLabel="Telemetry 与反馈分区" />

      {tab === 'telemetry' ? (
        <>
          {!canTelemetry ? (
            <InlineNotice tone="warning" title="缺少 telemetry:read">当前角色无法查看端侧事件。</InlineNotice>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                <span className="muted small">Agent 专项快捷筛选：</span>
                {(['', 'ag.turn.completed', 'ag.diag.summary', 'ag.compaction.done', 'ag.visual.check'] as const).map(
                  (preset) => (
                    <Button
                      key={preset || 'all'}
                      size="sm"
                      variant={eventType === preset ? 'primary' : 'secondary'}
                      onClick={() => {
                        setEventType(preset);
                        setTelemetryQuery((prev) => ({ ...prev, event_type: preset || undefined }));
                      }}
                    >
                      {preset || '全部事件'}
                    </Button>
                  ),
                )}
              </div>
              <form className="filter-bar filter-bar-wrap" onSubmit={applyTelemetry}>
                <div className="filter-field">
                  <label htmlFor="telemetry-from">from</label>
                  <input
                    id="telemetry-from"
                    className="input"
                    type="datetime-local"
                    value={fromInput}
                    onChange={(event) => setFromInput(event.target.value)}
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="telemetry-to">to</label>
                  <input
                    id="telemetry-to"
                    className="input"
                    type="datetime-local"
                    value={toInput}
                    onChange={(event) => setToInput(event.target.value)}
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="telemetry-event">event_type</label>
                  <input
                    id="telemetry-event"
                    className="input"
                    value={eventType}
                    onChange={(event) => setEventType(event.target.value)}
                    placeholder="app.start"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="telemetry-platform">platform</label>
                  <input
                    id="telemetry-platform"
                    className="input"
                    value={platform}
                    onChange={(event) => setPlatform(event.target.value)}
                    placeholder="macos"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="telemetry-version">app_version</label>
                  <input
                    id="telemetry-version"
                    className="input"
                    value={appVersion}
                    onChange={(event) => setAppVersion(event.target.value)}
                    placeholder="1.0.0"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="telemetry-user">userId（可选）</label>
                  <input
                    id="telemetry-user"
                    className="input"
                    value={telemetryUser}
                    onChange={(event) => setTelemetryUser(event.target.value)}
                  />
                </div>
                <div className="filter-actions">
                  <Button type="submit" variant="primary" icon="search">
                    应用
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFromInput(initialRange.from);
                      setToInput(initialRange.to);
                      setEventType('');
                      setPlatform('');
                      setAppVersion('');
                      setTelemetryUser('');
                      setTelemetryQuery({ from: initialRange.isoFrom, to: initialRange.isoTo });
                    }}
                  >
                    重置
                  </Button>
                </div>
              </form>

              {telemetry.error ? <ErrorState error={telemetry.error} onRetry={telemetry.reload} /> : null}
              {telemetry.loading && !telemetry.data ? <LoadingState label="正在聚合端侧事件…" /> : null}

              {telemetry.data ? (
                <>
                  <div className="stat-grid stat-grid-4">
                    <StatCard label="事件总数" value={formatInt(telemetry.data.totals.events)} icon="telemetry" tone="brand" />
                    <StatCard
                      label="错误事件"
                      value={formatInt(telemetry.data.totals.error_events)}
                      hint={`错误率 ${formatPercent(telemetry.data.totals.error_rate)}`}
                      icon="alert"
                      tone={telemetry.data.totals.error_events > 0 ? 'danger' : 'success'}
                    />
                    <StatCard
                      label="平均时长"
                      value={telemetry.data.totals.avg_duration_ms === null ? '—' : `${formatInt(telemetry.data.totals.avg_duration_ms)} ms`}
                      icon="clock"
                    />
                    <StatCard
                      label="统计区间"
                      value={`${formatDateTime(telemetry.data.range.from).slice(0, 10)} → ${formatDateTime(telemetry.data.range.to).slice(0, 10)}`}
                      hint="服务端时间戳（忽略客户端 ts）"
                      icon="clock"
                    />
                  </div>

                  <div className="grid-3">
                    <Card title="按事件类型" description="括号内为错误事件数">
                      <BarList
                        items={telemetry.data.by_event_type.map((row) => ({
                          label: row.event_type,
                          value: row.events,
                          hint: row.error_events > 0 ? `错误 ${row.error_events} · ` : undefined,
                          tone: row.error_events > 0 ? 'danger' : 'brand',
                        }))}
                        emptyText="暂无事件"
                      />
                    </Card>
                    <Card title="按平台">
                      <BarList
                        items={telemetry.data.by_platform.map((row) => ({
                          label: row.platform,
                          value: row.events,
                        }))}
                        emptyText="暂无平台数据"
                      />
                    </Card>
                    <Card title="按应用版本">
                      <BarList
                        items={telemetry.data.by_app_version.map((row) => ({
                          label: row.app_version,
                          value: row.events,
                        }))}
                        emptyText="暂无版本数据"
                      />
                    </Card>
                  </div>

                  <Card title="近期错误" description="最近 20 条带 error_code 的事件（不含正文）">
                    {telemetry.data.recent_errors.length === 0 ? (
                      <EmptyState title="近期没有错误事件" icon="check" />
                    ) : (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>时间</th>
                              <th>用户</th>
                              <th>事件</th>
                              <th>版本 / 平台</th>
                              <th>错误码</th>
                              <th>时长</th>
                            </tr>
                          </thead>
                          <tbody>
                            {telemetry.data.recent_errors.map((row, index) => (
                              <tr key={`${row.ts}-${index}`}>
                                <td>{formatDateTime(row.ts)}</td>
                                <td>{row.user_id ?? <span className="muted">匿名</span>}</td>
                                <td>
                                  <code>{row.event_type}</code>
                                </td>
                                <td>
                                  {row.app_version ?? '—'} / {row.platform ?? '—'}
                                </td>
                                <td>
                                  <Badge tone="danger">{row.error_code ?? '—'}</Badge>
                                </td>
                                <td>{row.duration_ms === null ? '—' : `${formatInt(row.duration_ms)} ms`}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {tab === 'feedback' ? (
        <>
          {!canFeedback ? (
            <InlineNotice tone="warning" title="缺少 feedback:read">当前角色无法查看反馈工单。</InlineNotice>
          ) : (
            <>
              <form className="filter-bar" onSubmit={applyFeedback}>
                <div className="filter-field">
                  <label htmlFor="feedback-filter-status">状态</label>
                  <select
                    id="feedback-filter-status"
                    className="input"
                    value={feedbackStatus}
                    onChange={(event) => setFeedbackStatus(event.target.value as FeedbackStatus | '')}
                  >
                    <option value="">全部</option>
                    {FEEDBACK_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {FEEDBACK_STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="filter-field">
                  <label htmlFor="feedback-filter-category">分类</label>
                  <input
                    id="feedback-filter-category"
                    className="input"
                    value={feedbackCategory}
                    onChange={(event) => setFeedbackCategory(event.target.value)}
                    placeholder="bug"
                  />
                </div>
                <div className="filter-field filter-grow">
                  <label htmlFor="feedback-filter-user">用户 ID</label>
                  <input
                    id="feedback-filter-user"
                    className="input"
                    value={feedbackUser}
                    onChange={(event) => setFeedbackUser(event.target.value)}
                    placeholder="u_a@example.com"
                  />
                </div>
                <div className="filter-actions">
                  <Button type="submit" variant="primary" icon="search">
                    查询
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFeedbackStatus('');
                      setFeedbackCategory('');
                      setFeedbackUser('');
                      setFeedbackQuery({ page: 1, page_size: 20 });
                    }}
                  >
                    重置
                  </Button>
                </div>
              </form>

              {feedback.error ? <ErrorState error={feedback.error} onRetry={feedback.reload} /> : null}
              {feedback.loading && !feedback.data ? <LoadingState label="正在读取反馈工单…" /> : null}

              {feedback.data ? (
                <>
                  {feedback.data.items.length === 0 ? (
                    <EmptyState title="暂无反馈工单" description="可由管理员录入反馈并跟踪状态。" icon="telemetry" />
                  ) : (
                    <div className="table-wrap card-table">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>工单</th>
                            <th>分类</th>
                            <th>用户</th>
                            <th>状态</th>
                            <th>指派</th>
                            <th>创建时间</th>
                            <th>更新时间</th>
                            <th className="align-right">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {feedback.data.items.map((ticket) => (
                            <tr key={ticket.id}>
                              <td>
                                <div className="cell-stack">
                                  <strong>{ticket.title}</strong>
                                  <code>{ticket.id}</code>
                                </div>
                              </td>
                              <td>
                                <Badge tone="brand">{ticket.category}</Badge>
                              </td>
                              <td>{ticket.user_id ?? <span className="muted">—</span>}</td>
                              <td>
                                <Badge tone={FEEDBACK_STATUS_TONES[ticket.status]} dot>
                                  {FEEDBACK_STATUS_LABELS[ticket.status]}
                                </Badge>
                              </td>
                              <td>{ticket.assignee ?? '—'}</td>
                              <td>{formatDateTime(ticket.ts)}</td>
                              <td>{formatDateTime(ticket.updated_at)}</td>
                              <td className="align-right">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon="edit"
                                  disabled={!canWriteFeedback}
                                  title={canWriteFeedback ? '流转工单' : '当前角色无 feedback:write 权限'}
                                  onClick={() => setFeedbackModal({ ticket })}
                                >
                                  流转
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <Pagination
                    page={feedback.data.page}
                    pageSize={feedback.data.page_size}
                    total={feedback.data.total}
                    totalPages={feedback.data.total_pages}
                    onChange={(page) => setFeedbackQuery((previous) => ({ ...previous, page }))}
                    disabled={feedback.loading}
                  />
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {feedbackModal ? (
        <FeedbackFormModal
          key={feedbackModal.ticket?.id ?? 'new'}
          ticket={feedbackModal.ticket}
          onClose={() => setFeedbackModal(null)}
          onSaved={() => {
            setFeedbackModal(null);
            feedback.reload();
          }}
        />
      ) : null}
    </div>
  );
}
