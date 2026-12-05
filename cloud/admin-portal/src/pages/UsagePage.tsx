import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { formatError } from '../api/errors';
import {
  createAlertRule,
  getAlertRules,
  getTriggeredAlerts,
  getUsageAnalytics,
  updateAlertRule,
} from '../api/endpoints';
import type { AlertMetric, AlertRule, UsageQuery } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FormField } from '../components/FormField';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { Tabs } from '../components/Tabs';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useToast } from '../components/ToastProvider';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatCompact,
  formatDateTime,
  formatInt,
  formatPercent,
  formatUsd,
  fromDatetimeLocal,
  isoDaysAgo,
  toDatetimeLocal,
} from '../utils/format';
import { ALERT_METRIC_LABELS, formatAlertThreshold, formatMetricValue } from '../utils/labels';

type UsageTab = 'usage' | 'alerts' | 'triggered';

const METRICS: AlertMetric[] = ['error_rate', 'avg_latency_ms', 'request_count', 'token_usage'];

function quickRange(days: number): { from: string; to: string; isoFrom: string; isoTo: string } {
  const now = new Date();
  const from = isoDaysAgo(days);
  return {
    from: toDatetimeLocal(from),
    to: toDatetimeLocal(now.toISOString()),
    isoFrom: from,
    isoTo: now.toISOString(),
  };
}

interface AlertFormValues {
  name: string;
  metric: AlertMetric;
  threshold: string;
  window: string;
  enabled: boolean;
}

function AlertRuleModal({
  rule,
  onClose,
  onSaved,
}: {
  rule: AlertRule | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<AlertFormValues>({
    name: rule?.name ?? '',
    metric: rule?.metric ?? 'error_rate',
    threshold: rule ? String(rule.threshold) : '0.2',
    window: rule ? String(rule.window_minutes) : '60',
    enabled: rule?.enabled ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setValue = <K extends keyof AlertFormValues>(key: K, value: AlertFormValues[K]) =>
    setValues((previous) => ({ ...previous, [key]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!values.name.trim() || values.name.trim().length > 64) {
      setError('规则名称必填，最长 64 字符');
      return;
    }
    if (!/^\d+(\.\d+)?$/.test(values.threshold.trim())) {
      setError('阈值必须是数值');
      return;
    }
    const threshold = Number(values.threshold);
    if (values.metric === 'error_rate' && (threshold < 0 || threshold > 1)) {
      setError('错误率阈值必须在 0–1 之间（0.2 = 20%）');
      return;
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
      setError('阈值必须是非负数值');
      return;
    }
    if (!/^\d+$/.test(values.window.trim())) {
      setError('窗口必须是整数分钟');
      return;
    }
    const windowMinutes = Number(values.window);
    if (!Number.isSafeInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 10_080) {
      setError('窗口范围为 1–10,080 分钟（7 天）');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: values.name.trim(),
        metric: values.metric,
        threshold,
        window_minutes: windowMinutes,
        enabled: values.enabled,
      };
      if (rule) {
        await updateAlertRule(rule.id, payload);
        toast.success(`已更新告警规则「${payload.name}」`);
      } else {
        await createAlertRule(payload);
        toast.success(`已创建告警规则「${payload.name}」`);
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
      title={rule ? `编辑告警规则 · ${rule.name}` : '新建告警规则'}
      description="阈值判定为 observed > threshold；规则只做检测展示，不主动通知或阻断。"
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="alert-form" loading={busy}>
            保存规则
          </Button>
        </>
      }
    >
      <form id="alert-form" className="stack-form" onSubmit={submit} noValidate>
        <FormField label="规则名称" htmlFor="alert-name" required>
          <input
            id="alert-name"
            className="input"
            value={values.name}
            maxLength={64}
            onChange={(event) => setValue('name', event.target.value)}
            placeholder="例如：错误率过高"
          />
        </FormField>
        <FormField label="指标" htmlFor="alert-metric">
          <select
            id="alert-metric"
            className="input"
            value={values.metric}
            onChange={(event) => setValue('metric', event.target.value as AlertMetric)}
          >
            {METRICS.map((metric) => (
              <option key={metric} value={metric}>
                {ALERT_METRIC_LABELS[metric]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="阈值"
          htmlFor="alert-threshold"
          required
          hint={values.metric === 'error_rate' ? '0–1，0.2 表示 20%' : '非负数值'}
        >
          <input
            id="alert-threshold"
            className="input"
            inputMode="decimal"
            value={values.threshold}
            onChange={(event) => setValue('threshold', event.target.value)}
          />
        </FormField>
        <FormField label="观察窗口（分钟）" htmlFor="alert-window" required hint="1–10,080（7 天）">
          <input
            id="alert-window"
            className="input"
            inputMode="numeric"
            value={values.window}
            onChange={(event) => setValue('window', event.target.value)}
          />
        </FormField>
        <div className="field">
          <label htmlFor="alert-enabled">启用</label>
          <label className="checkbox-row" htmlFor="alert-enabled">
            <input
              id="alert-enabled"
              type="checkbox"
              checked={values.enabled}
              onChange={(event) => setValue('enabled', event.target.checked)}
            />
            <span>启用后参与「触发检测」</span>
          </label>
        </div>
        {error ? (
          <div className="inline-error" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function UsagePage() {
  const { can } = useAuth();
  const toast = useToast();
  const canAlertsRead = can('alerts:read');
  const canAlertsWrite = can('alerts:write');

  const initial = quickRange(7);
  const [tab, setTab] = useState<UsageTab>('usage');
  const [fromInput, setFromInput] = useState(initial.from);
  const [toInput, setToInput] = useState(initial.to);
  const [userId, setUserId] = useState('');
  const [provider, setProvider] = useState('');
  const [query, setQuery] = useState<UsageQuery>({
    from: initial.isoFrom,
    to: initial.isoTo,
  });
  const [rulesTick, setRulesTick] = useState(0);
  const [triggeredTick, setTriggeredTick] = useState(0);
  const [ruleModal, setRuleModal] = useState<{ rule: AlertRule | null } | null>(null);

  const usage = useAsyncData(() => getUsageAnalytics(query), [query], { enabled: tab === 'usage' });
  const rules = useAsyncData(getAlertRules, [rulesTick], {
    enabled: canAlertsRead && (tab === 'alerts' || tab === 'triggered'),
  });
  const triggered = useAsyncData(getTriggeredAlerts, [triggeredTick], {
    enabled: canAlertsRead && tab === 'triggered',
  });

  const tabs = [
    { key: 'usage' as const, label: '用量与成本' },
    ...(canAlertsRead
      ? [
          { key: 'alerts' as const, label: '告警规则', count: rules.data?.rules.length },
          { key: 'triggered' as const, label: '触发检测', count: triggered.data?.triggered_count },
        ]
      : []),
  ];

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const from = fromDatetimeLocal(fromInput);
    const to = fromDatetimeLocal(toInput);
    if (from && to && from >= to) {
      toast.error('起始时间必须早于结束时间');
      return;
    }
    setQuery({ from: from ?? undefined, to: to ?? undefined, user_id: userId.trim(), provider: provider.trim() });
  };

  const applyQuickRange = (days: number) => {
    const range = quickRange(days);
    setFromInput(range.from);
    setToInput(range.to);
    setQuery({ from: range.isoFrom, to: range.isoTo, user_id: userId.trim(), provider: provider.trim() });
  };

  const toggleRule = async (rule: AlertRule) => {
    try {
      await updateAlertRule(rule.id, { enabled: !rule.enabled });
      toast.success(`已${rule.enabled ? '停用' : '启用'}规则「${rule.name}」`);
      setRulesTick((value) => value + 1);
    } catch (caught) {
      toast.error(caught instanceof ApiError ? formatError(caught) : '更新失败');
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Usage, Cost & Alerts"
        title="用量与风控"
        description="按日 / Provider / Model 细分 Token 与静态估算成本（非账单口径），以及告警规则与真实触发检测。"
        actions={
          tab === 'triggered' ? (
            <Button icon="refresh" variant="secondary" onClick={triggered.reload} loading={triggered.loading}>
              重新检测
            </Button>
          ) : tab === 'alerts' ? (
            <Button icon="refresh" variant="secondary" onClick={rules.reload} loading={rules.loading}>
              刷新
            </Button>
          ) : (
            <Button icon="refresh" variant="secondary" onClick={usage.reload} loading={usage.loading}>
              刷新
            </Button>
          )
        }
      />

      <Tabs tabs={tabs} active={tab} onChange={setTab} ariaLabel="用量与风控分区" />

      {tab === 'usage' ? (
        <>
          <form className="filter-bar filter-bar-wrap" onSubmit={applyFilters}>
            <div className="filter-field">
              <label htmlFor="usage-from">from</label>
              <input
                id="usage-from"
                className="input"
                type="datetime-local"
                value={fromInput}
                onChange={(event) => setFromInput(event.target.value)}
              />
            </div>
            <div className="filter-field">
              <label htmlFor="usage-to">to</label>
              <input
                id="usage-to"
                className="input"
                type="datetime-local"
                value={toInput}
                onChange={(event) => setToInput(event.target.value)}
              />
            </div>
            <div className="filter-field">
              <label htmlFor="usage-user">userId（可选）</label>
              <input
                id="usage-user"
                className="input"
                value={userId}
                onChange={(event) => setUserId(event.target.value)}
                placeholder="精确匹配"
              />
            </div>
            <div className="filter-field">
              <label htmlFor="usage-provider">Provider（可选）</label>
              <input
                id="usage-provider"
                className="input"
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
                placeholder="deepseek / openai…"
              />
            </div>
            <div className="filter-actions">
              <Button type="submit" variant="primary" icon="search">
                应用
              </Button>
              <Button variant="ghost" onClick={() => applyQuickRange(7)}>
                近 7 天
              </Button>
              <Button variant="ghost" onClick={() => applyQuickRange(30)}>
                近 30 天
              </Button>
            </div>
          </form>

          {usage.error ? <ErrorState error={usage.error} onRetry={usage.reload} /> : null}
          {usage.loading && !usage.data ? <LoadingState label="正在聚合用量…" /> : null}

          {usage.data ? (
            <>
              <p className="range-note">
                统计区间：{formatDateTime(usage.data.range.from)} → {formatDateTime(usage.data.range.to)}（闭区间）
                {usage.data.filters.user_id ? ` · 用户 ${usage.data.filters.user_id}` : ''}
                {usage.data.filters.provider ? ` · Provider ${usage.data.filters.provider}` : ''}
              </p>

              <div className="stat-grid">
                <StatCard label="调用（usage）" value={formatInt(usage.data.totals.calls)} hint={`日志观测 ${formatInt(usage.data.totals.gateway_calls)}`} icon="traces" tone="brand" />
                <StatCard
                  label="Total Token"
                  value={formatCompact(usage.data.totals.total_tokens)}
                  hint={`prompt ${formatCompact(usage.data.totals.prompt_tokens)} · completion ${formatCompact(
                    usage.data.totals.completion_tokens,
                  )}`}
                  icon="usage"
                />
                <StatCard
                  label="Cache Read"
                  value={formatCompact(usage.data.totals.cache_read_tokens)}
                  hint={`cache write ${formatCompact(usage.data.totals.cache_write_tokens)}`}
                  icon="models"
                />
                <StatCard label="Reasoning" value={formatCompact(usage.data.totals.reasoning_tokens)} icon="info" />
                <StatCard
                  label="估算成本"
                  value={formatUsd(usage.data.cost.estimated_usd)}
                  hint={`${usage.data.cost.currency} · ${usage.data.cost.pricing_version}`}
                  icon="plans"
                  tone="warning"
                />
                <StatCard
                  label="日志错误"
                  value={formatInt(usage.data.totals.gateway_errors)}
                  hint={`日志调用 ${formatInt(usage.data.totals.gateway_calls)}`}
                  icon="alert"
                  tone={usage.data.totals.gateway_errors > 0 ? 'danger' : 'success'}
                />
              </div>

              <InlineNotice tone="warning" title="成本口径">
                {usage.data.cost.pricing_note} 价目版本：{usage.data.cost.pricing_version}。
              </InlineNotice>

              <Card title="按日细分" description="usage 表（平台密钥计量；BYOK 透传不计入）">
                {usage.data.daily.length === 0 ? (
                  <EmptyState title="区间内暂无用量" description="调整时间范围或确认平台密钥调用已产生 usage 记录。" icon="usage" />
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>日期</th>
                          <th>调用</th>
                          <th>Prompt</th>
                          <th>Completion</th>
                          <th>Cache Read</th>
                          <th>Cache Write</th>
                          <th>Reasoning</th>
                          <th>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {usage.data.daily.map((day) => (
                          <tr key={day.date}>
                            <td>
                              <strong>{day.date}</strong>
                            </td>
                            <td>{formatInt(day.calls)}</td>
                            <td>{formatInt(day.prompt_tokens)}</td>
                            <td>{formatInt(day.completion_tokens)}</td>
                            <td>{formatInt(day.cache_read_tokens)}</td>
                            <td>{formatInt(day.cache_write_tokens)}</td>
                            <td>{formatInt(day.reasoning_tokens)}</td>
                            <td>{formatInt(day.total_tokens)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <div className="grid-2">
                <Card title="按 Provider" description="token 来自 usage；成功率/延迟来自 gateway.log">
                  {usage.data.by_provider.length === 0 ? (
                    <p className="empty-inline">暂无数据</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table data-table-compact">
                        <thead>
                          <tr>
                            <th>Provider</th>
                            <th>调用</th>
                            <th>Total</th>
                            <th>Cache Read</th>
                            <th>成功率</th>
                            <th>延迟</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usage.data.by_provider.map((row) => (
                            <tr key={row.provider}>
                              <td>
                                <strong>{row.provider}</strong>
                              </td>
                              <td>{formatInt(row.calls)}</td>
                              <td>{formatInt(row.total_tokens)}</td>
                              <td>{formatInt(row.cache_read_tokens)}</td>
                              <td>{row.success_rate === null ? '—' : formatPercent(row.success_rate)}</td>
                              <td>{row.avg_latency_ms === null ? '—' : `${formatInt(row.avg_latency_ms)} ms`}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
                <Card title="按模型" description="estimated_usd 为静态估算，非账单">
                  {usage.data.by_model.length === 0 ? (
                    <p className="empty-inline">暂无数据</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table data-table-compact">
                        <thead>
                          <tr>
                            <th>模型</th>
                            <th>调用</th>
                            <th>Total</th>
                            <th>Reasoning</th>
                            <th>估算</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usage.data.by_model.map((row) => (
                            <tr key={`${row.provider}/${row.model}`}>
                              <td>
                                <code>{row.model}</code>
                                <span className="muted small">{row.provider}</span>
                              </td>
                              <td>{formatInt(row.calls)}</td>
                              <td>{formatInt(row.total_tokens)}</td>
                              <td>{formatInt(row.reasoning_tokens)}</td>
                              <td>{formatUsd(row.estimated_usd)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </div>

              <Card title="来源说明">
                <dl className="kv-list">
                  {Object.entries(usage.data.sources).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </>
          ) : null}
        </>
      ) : null}

      {tab === 'alerts' ? (
        <>
          {!canAlertsRead ? (
            <InlineNotice tone="warning" title="缺少 alerts:read">当前角色无法查看告警规则。</InlineNotice>
          ) : (
            <>
              <div className="section-actions">
                <Button
                  variant="primary"
                  icon="plus"
                  disabled={!canAlertsWrite}
                  title={canAlertsWrite ? '新建告警规则' : '当前角色无 alerts:write 权限'}
                  onClick={() => setRuleModal({ rule: null })}
                >
                  新建规则
                </Button>
              </div>
              {rules.error ? <ErrorState error={rules.error} onRetry={rules.reload} /> : null}
              {rules.loading && !rules.data ? <LoadingState label="正在读取告警规则…" /> : null}
              {rules.data ? (
                rules.data.rules.length === 0 ? (
                  <EmptyState title="暂无告警规则" description="创建规则后可在「触发检测」中基于真实数据评估。" icon="alert" />
                ) : (
                  <div className="table-wrap card-table">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>规则</th>
                          <th>指标</th>
                          <th>阈值</th>
                          <th>窗口</th>
                          <th>状态</th>
                          <th>更新时间</th>
                          <th className="align-right">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rules.data.rules.map((rule) => (
                          <tr key={rule.id}>
                            <td>
                              <div className="cell-stack">
                                <strong>{rule.name}</strong>
                                <code>{rule.id}</code>
                              </div>
                            </td>
                            <td>{ALERT_METRIC_LABELS[rule.metric]}</td>
                            <td>{formatAlertThreshold(rule.metric, rule.threshold)}</td>
                            <td>{formatInt(rule.window_minutes)} 分钟</td>
                            <td>
                              <Badge tone={rule.enabled ? 'success' : 'neutral'} dot>
                                {rule.enabled ? '启用' : '停用'}
                              </Badge>
                            </td>
                            <td>{formatDateTime(rule.updated_at)}</td>
                            <td className="align-right">
                              <div className="row-actions">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon="edit"
                                  disabled={!canAlertsWrite}
                                  title={canAlertsWrite ? '编辑规则' : '当前角色无 alerts:write 权限'}
                                  onClick={() => setRuleModal({ rule })}
                                >
                                  编辑
                                </Button>
                                <Button
                                  size="sm"
                                  variant={rule.enabled ? 'ghost' : 'primary'}
                                  disabled={!canAlertsWrite}
                                  title={canAlertsWrite ? undefined : '当前角色无 alerts:write 权限'}
                                  onClick={() => toggleRule(rule)}
                                >
                                  {rule.enabled ? '停用' : '启用'}
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
            </>
          )}
        </>
      ) : null}

      {tab === 'triggered' ? (
        <>
          {!canAlertsRead ? (
            <InlineNotice tone="warning" title="缺少 alerts:read">当前角色无法查看触发检测。</InlineNotice>
          ) : (
            <>
              {triggered.error ? <ErrorState error={triggered.error} onRetry={triggered.reload} /> : null}
              {triggered.loading && !triggered.data ? <LoadingState label="正在基于真实数据检测…" /> : null}
              {triggered.data ? (
                <>
                  <div className="trigger-summary">
                    <div>
                      <span>检测规则</span>
                      <strong>{formatInt(triggered.data.evaluated_count)}</strong>
                    </div>
                    <div>
                      <span>触发</span>
                      <strong className={triggered.data.triggered_count > 0 ? 'text-danger' : ''}>
                        {formatInt(triggered.data.triggered_count)}
                      </strong>
                    </div>
                    <div>
                      <span>生成时间</span>
                      <strong className="small-strong">{formatDateTime(triggered.data.generated_at)}</strong>
                    </div>
                  </div>

                  {triggered.data.triggered_count > 0 ? (
                    <InlineNotice tone="danger" title={`${triggered.data.triggered_count} 条规则已触发`}>
                      请结合样本量（sample_size）判断是否因流量稀疏导致误报；本阶段只做检测展示，不主动阻断。
                    </InlineNotice>
                  ) : (
                    <InlineNotice tone="success" title="当前没有规则触发">
                      所有启用规则的 observed 均未超过阈值。
                    </InlineNotice>
                  )}

                  <Card title="检测结果" description={triggered.data.note}>
                    {triggered.data.results.length === 0 ? (
                      <EmptyState title="没有启用中的规则" description="先在「告警规则」中创建并启用规则。" icon="alert" />
                    ) : (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>规则</th>
                              <th>指标</th>
                              <th>observed</th>
                              <th>阈值</th>
                              <th>触发</th>
                              <th>样本</th>
                              <th>来源</th>
                              <th>评估时间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {triggered.data.results.map((result) => (
                              <tr key={result.rule_id} className={result.triggered ? 'row-danger' : undefined}>
                                <td>
                                  <div className="cell-stack">
                                    <strong>{result.name}</strong>
                                    <code>{result.rule_id}</code>
                                  </div>
                                </td>
                                <td>{ALERT_METRIC_LABELS[result.metric]}</td>
                                <td>{formatMetricValue(result.metric, result.observed)}</td>
                                <td>{formatAlertThreshold(result.metric, result.threshold)}</td>
                                <td>
                                  <Badge tone={result.triggered ? 'danger' : 'success'} dot>
                                    {result.triggered ? '已触发' : '正常'}
                                  </Badge>
                                </td>
                                <td>{formatInt(result.sample_size)}</td>
                                <td>
                                  <code>{result.source}</code>
                                </td>
                                <td>{formatDateTime(result.evaluated_at)}</td>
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

      {ruleModal ? (
        <AlertRuleModal
          key={ruleModal.rule?.id ?? 'new'}
          rule={ruleModal.rule}
          onClose={() => setRuleModal(null)}
          onSaved={() => {
            setRuleModal(null);
            setRulesTick((value) => value + 1);
            setTriggeredTick((value) => value + 1);
          }}
        />
      ) : null}
    </div>
  );
}
