import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { TrendChart } from '../components/TrendChart';
import { ErrorState, InlineNotice, LoadingState } from '../components/States';
import { CopyButton } from '../components/CopyButton';
import { getDashboardOverview } from '../api/endpoints';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatBytesAsMb,
  formatClock,
  formatCompact,
  formatDateTime,
  formatInt,
  formatPercent,
  formatUptime,
  formatUsd,
} from '../utils/format';

function hourLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function OverviewPage() {
  const { data, loading, error, reload } = useAsyncData(getDashboardOverview);

  return (
    <div className="page">
      <PageHeader
        eyebrow="Operations"
        title="运营驾驶舱"
        description="活跃、调用趋势、Token 与成本、Provider 运行质量与网关运行时状态。数据来源已在卡片内标注。"
        actions={
          <Button icon="refresh" onClick={reload} loading={loading} variant="secondary">
            刷新
          </Button>
        }
      />

      {error ? <ErrorState error={error} onRetry={reload} /> : null}
      {loading && !data ? <LoadingState label="正在读取驾驶舱数据…" /> : null}

      {data ? (
        <>
          <div className="stat-grid">
            <StatCard
              label="24h 调用"
              value={formatInt(data.calls.last_24h)}
              hint={`近 7 天 ${formatInt(data.calls.last_7d)} 次`}
              icon="traces"
              tone="brand"
            />
            <StatCard
              label="24h 错误率"
              value={formatPercent(data.calls.error_rate_24h)}
              hint={`${formatInt(data.calls.errors_24h)} / ${formatInt(data.calls.completed_24h)} 已终态`}
              icon="alert"
              tone={data.calls.errors_24h > 0 ? 'danger' : 'success'}
            />
            <StatCard
              label="24h Token"
              value={formatCompact(data.tokens.last_24h.total_tokens)}
              hint={`cache_read ${formatCompact(data.tokens.last_24h.cache_read_tokens)} · reasoning ${formatCompact(
                data.tokens.last_24h.reasoning_tokens,
              )}`}
              icon="usage"
              tone="default"
            />
            <StatCard
              label="活跃用户"
              value={formatInt(data.users.active_24h)}
              hint={`总数 ${formatInt(data.users.total)} · 7 天 ${formatInt(data.users.active_7d)}`}
              icon="users"
              tone="success"
            />
            <StatCard
              label="估算成本（7d）"
              value={formatUsd(data.cost.estimated_7d_usd)}
              hint={`24h ${formatUsd(data.cost.estimated_24h_usd)} · 非账单口径`}
              icon="plans"
              tone="warning"
            />
            <StatCard
              label="活跃会话"
              value={formatInt(data.sessions.active)}
              hint={`总会话 ${formatInt(data.sessions.total)} · 受限用户 ${formatInt(data.users.restricted)}`}
              icon="lock"
              tone="default"
            />
          </div>

          <div className="grid-2">
            <Card
              title="24 小时调用趋势"
              description="按小时桶；调用来自 gateway.log（含 BYOK/请求自带密钥调用）"
              actions={<Badge tone="info">{formatInt(data.calls.last_24h)} 次</Badge>}
            >
              <TrendChart
                ariaLabel="最近 24 小时调用与 Token 趋势"
                points={data.calls.trend_24h.map((point) => ({
                  label: hourLabel(point.hour),
                  calls: point.calls,
                  tokens: point.tokens,
                }))}
              />
            </Card>
            <Card
              title="7 天调用趋势"
              description="按 UTC 日桶；Token 为日志内 invoke_completed 观测值"
              actions={<Badge tone="info">{formatInt(data.calls.last_7d)} 次</Badge>}
            >
              <TrendChart
                ariaLabel="最近 7 天调用与 Token 趋势"
                points={data.calls.trend_7d.map((point) => ({
                  label: point.date.slice(5),
                  calls: point.calls,
                  tokens: point.tokens,
                }))}
              />
            </Card>
          </div>

          <div className="grid-2">
            <Card
              title="Provider 运行质量（24h）"
              description="成功率/平均耗时来自 gateway.log；env key 只展示就绪布尔值"
            >
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>调用</th>
                      <th>成功率</th>
                      <th>平均耗时</th>
                      <th>Env Key</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.providers.map((provider) => (
                      <tr key={provider.provider}>
                        <td>
                          <strong>{provider.provider}</strong>
                        </td>
                        <td>{formatInt(provider.calls_24h)}</td>
                        <td>
                          {provider.success_rate === null ? (
                            <span className="muted">无样本</span>
                          ) : (
                            <Badge tone={provider.success_rate >= 0.99 ? 'success' : provider.success_rate >= 0.95 ? 'warning' : 'danger'}>
                              {formatPercent(provider.success_rate)}
                            </Badge>
                          )}
                        </td>
                        <td>{provider.avg_latency_ms === null ? '—' : `${formatInt(provider.avg_latency_ms)} ms`}</td>
                        <td>
                          <Badge tone={provider.env_key_configured ? 'success' : 'neutral'} dot>
                            {provider.env_key_configured ? '已配置' : '未配置'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card
              title="网关运行时"
              description={`生成于 ${formatDateTime(data.generated_at)}`}
              actions={<Badge tone="success" dot>在线</Badge>}
            >
              <dl className="kv-grid">
                <div>
                  <dt>Build Hash</dt>
                  <dd className="inline-code">
                    <code title={data.gateway.build_hash ?? undefined}>
                      {data.gateway.build_hash ? `${data.gateway.build_hash.slice(0, 16)}…` : '—'}
                    </code>
                    {data.gateway.build_hash ? <CopyButton value={data.gateway.build_hash} /> : null}
                  </dd>
                </div>
                <div>
                  <dt>Node</dt>
                  <dd>{data.gateway.node_version}</dd>
                </div>
                <div>
                  <dt>运行时长</dt>
                  <dd>{formatUptime(data.gateway.uptime_seconds)}</dd>
                </div>
                <div>
                  <dt>内存 RSS / Heap</dt>
                  <dd>
                    {formatBytesAsMb(data.gateway.memory.rss_mb)} / {formatBytesAsMb(data.gateway.memory.heap_used_mb)}
                  </dd>
                </div>
              </dl>

              <div className="subsection">
                <div className="subsection-title">
                  <span>日志解析健康</span>
                  <Badge tone={data.log.malformed_lines > 0 || data.log.truncated ? 'warning' : 'success'}>
                    {data.log.malformed_lines > 0 || data.log.truncated ? '需关注' : '健康'}
                  </Badge>
                </div>
                <div className="chip-row">
                  <span className="chip">文件 {data.log.files}</span>
                  <span className="chip">坏行 {data.log.malformed_lines}</span>
                  <span className="chip">忽略 {data.log.ignored_lines}</span>
                  <span className="chip">半行 {data.log.partial_tail}</span>
                  <span className="chip">缺失 {data.log.missing_files}</span>
                  <span className="chip">{data.log.truncated ? '已截断' : '未截断'}</span>
                </div>
              </div>

              {data.log.truncated || data.log.malformed_lines > 0 ? (
                <InlineNotice tone="warning" title="日志存在异常行或截断">
                  看板仅统计可解析记录；请前往「调用流水」查看 malformed_lines / truncated 明细。
                </InlineNotice>
              ) : null}
            </Card>
          </div>

          <div className="grid-2">
            <Card title="Token 明细（近 7 天）" description="来源：usage 表（仅平台密钥计量；BYOK 透传按既有网关行为不计入）">
              <div className="token-grid">
                {[
                  ['Prompt', data.tokens.last_7d.prompt_tokens],
                  ['Completion', data.tokens.last_7d.completion_tokens],
                  ['Cache Read', data.tokens.last_7d.cache_read_tokens],
                  ['Cache Write', data.tokens.last_7d.cache_write_tokens],
                  ['Reasoning', data.tokens.last_7d.reasoning_tokens],
                  ['Total', data.tokens.last_7d.total_tokens],
                ].map(([label, value]) => (
                  <div key={String(label)} className="token-cell">
                    <span>{label}</span>
                    <strong>{formatInt(Number(value))}</strong>
                  </div>
                ))}
              </div>
              <div className="cost-callout">
                <div>
                  <span>估算成本</span>
                  <strong>{formatUsd(data.cost.estimated_7d_usd)}</strong>
                </div>
                <Badge tone="warning">非账单口径</Badge>
              </div>
              <p className="muted small">{data.cost.pricing_note}</p>
              <p className="muted small">价目版本：{data.cost.pricing_version}</p>
            </Card>

            <Card title="成本明细（近 7 天，按模型）" description="静态估算价目 × usage token">
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>模型</th>
                      <th>Provider</th>
                      <th>Prompt</th>
                      <th>Completion</th>
                      <th>估算</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.cost.by_model_7d.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="muted">
                          暂无用量数据
                        </td>
                      </tr>
                    ) : (
                      data.cost.by_model_7d.map((row) => (
                        <tr key={`${row.provider}/${row.model}`}>
                          <td>
                            <code>{row.model}</code>
                            {!row.priced ? <Badge tone="neutral">未定价</Badge> : null}
                          </td>
                          <td>{row.provider}</td>
                          <td>{formatCompact(row.prompt_tokens)}</td>
                          <td>{formatCompact(row.completion_tokens)}</td>
                          <td>{formatUsd(row.estimated_usd)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <Card title="数据来源说明" description="混合来源会直接影响指标口径，请以下方标注为准。">
            <dl className="kv-list">
              {Object.entries(data.sources).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p className="muted small">当前生成时间：{formatClock(data.generated_at)}</p>
          </Card>
        </>
      ) : null}
    </div>
  );
}
