import { useState, type FormEvent } from 'react';
import { getTrace, getTraces } from '../api/endpoints';
import type { TraceDetailResponse, TracesQuery } from '../api/types';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { CopyButton } from '../components/CopyButton';
import { Drawer } from '../components/Drawer';
import { PageHeader } from '../components/PageHeader';
import { Pagination } from '../components/Pagination';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatCompact,
  formatDateTime,
  formatDurationMs,
  formatInt,
  formatJson,
  fromDatetimeLocal,
  shortId,
} from '../utils/format';
import { summarizePhases, buildWaterfall } from '../utils/trace';
import { traceStatusLabel, traceStatusTone } from '../utils/labels';

const STATUS_OPTIONS = [
  '',
  'error',
  'in_progress',
  'ok',
  'upstream_http_error',
  'upstream_protocol_error',
  'upstream_stream_error',
  'upstream_error',
  'upstream_cancelled',
  'client_disconnected',
  'incomplete_stream',
];

interface FilterState {
  userId: string;
  turnId: string;
  requestId: string;
  provider: string;
  status: string;
  since: string;
  until: string;
}

const EMPTY_FILTERS: FilterState = {
  userId: '',
  turnId: '',
  requestId: '',
  provider: '',
  status: '',
  since: '',
  until: '',
};

export function TracesPage() {
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [query, setQuery] = useState<TracesQuery>({ page: 1, page_size: 50 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [groupByTurn, setGroupByTurn] = useState(false);
  const list = useAsyncData(() => getTraces(query), [query]);
  const detail = useAsyncData<TraceDetailResponse | null>(
    () => (selectedId ? getTrace(selectedId) : Promise.resolve(null)),
    [selectedId],
    { enabled: Boolean(selectedId) },
  );

  const setFilter = (key: keyof FilterState, value: string) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSelectedId(null);
    setQuery({
      page: 1,
      page_size: query.page_size ?? 50,
      user_id: filters.userId.trim(),
      turn_id: filters.turnId.trim(),
      request_id: filters.requestId.trim(),
      provider: filters.provider.trim(),
      status: filters.status,
      since: fromDatetimeLocal(filters.since) ?? undefined,
      until: fromDatetimeLocal(filters.until) ?? undefined,
    });
  };

  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setSelectedId(null);
    setQuery({ page: 1, page_size: 50 });
  };

  const log = list.data?.log;
  const logWarn = Boolean(log && (log.malformed_lines > 0 || log.partial_tail > 0 || log.truncated));
  const detailTrace = detail.data?.trace ?? null;
  const waterfall = detail.data ? buildWaterfall(detail.data.phases) : null;
  const phaseSummary = detail.data ? summarizePhases(detail.data.phases) : null;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Traces & Errors"
        title="调用流水"
        description="gateway.log（含 .1 轮转）多维过滤、坏行容错与单请求阶段瀑布；只展示白名单字段，绝不回显正文。"
        actions={
          <Button icon="refresh" variant="secondary" onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
        }
      />

      <form className="filter-bar filter-bar-wrap" onSubmit={applyFilters}>
        <div className="filter-field">
          <label htmlFor="trace-user">userId</label>
          <input
            id="trace-user"
            className="input"
            value={filters.userId}
            onChange={(event) => setFilter('userId', event.target.value)}
            placeholder="精确匹配"
          />
        </div>
        <div className="filter-field">
          <label htmlFor="trace-turn">turnId</label>
          <input
            id="trace-turn"
            className="input"
            value={filters.turnId}
            onChange={(event) => setFilter('turnId', event.target.value)}
            placeholder="X-Binder-Turn-Id"
          />
        </div>
        <div className="filter-field">
          <label htmlFor="trace-request">requestId</label>
          <input
            id="trace-request"
            className="input"
            value={filters.requestId}
            onChange={(event) => setFilter('requestId', event.target.value)}
            placeholder="精确匹配"
          />
        </div>
        <div className="filter-field">
          <label htmlFor="trace-provider">Provider</label>
          <input
            id="trace-provider"
            className="input"
            value={filters.provider}
            onChange={(event) => setFilter('provider', event.target.value)}
            placeholder="deepseek / openai…"
          />
        </div>
        <div className="filter-field">
          <label htmlFor="trace-status">状态</label>
          <select
            id="trace-status"
            className="input"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value)}
          >
            {STATUS_OPTIONS.map((status) => (
              <option key={status || 'all'} value={status}>
                {status === '' ? '全部' : traceStatusLabel(status)}
              </option>
            ))}
          </select>
        </div>
        <div className="filter-field">
          <label htmlFor="trace-since">since</label>
          <input
            id="trace-since"
            className="input"
            type="datetime-local"
            value={filters.since}
            onChange={(event) => setFilter('since', event.target.value)}
          />
        </div>
        <div className="filter-field">
          <label htmlFor="trace-until">until</label>
          <input
            id="trace-until"
            className="input"
            type="datetime-local"
            value={filters.until}
            onChange={(event) => setFilter('until', event.target.value)}
          />
        </div>
        <div className="filter-field filter-page-size">
          <label htmlFor="trace-page-size">每页</label>
          <select
            id="trace-page-size"
            className="input"
            value={query.page_size ?? 50}
            onChange={(event) =>
              setQuery((previous) => ({ ...previous, page: 1, page_size: Number(event.target.value) }))
            }
          >
            <option value={20}>20</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={200}>200</option>
          </select>
        </div>
        <div className="filter-actions">
          <Button type="submit" variant="primary" icon="search">
            查询
          </Button>
          <Button variant="ghost" onClick={resetFilters}>
            重置
          </Button>
        </div>
      </form>

      {log ? (
        <div className={`log-health ${logWarn ? 'log-health-warn' : ''}`}>
          <div className="log-health-main">
            <Badge tone={logWarn ? 'warning' : 'success'} dot>
              日志{logWarn ? '需关注' : '健康'}
            </Badge>
            <span className="chip">文件 {log.files}</span>
            <span className="chip">行 {log.lines}</span>
            <span className="chip">解析 {log.parsed}</span>
            <span className="chip">坏行 {log.malformed_lines}</span>
            <span className="chip">忽略 {log.ignored_lines}</span>
            <span className="chip">半行 {log.partial_tail}</span>
            <span className="chip">缺失 {log.missing_files}</span>
            <span className="chip">{log.truncated ? '已截断' : '未截断'}</span>
          </div>
          {logWarn ? (
            <p className="muted small">
              坏行/半行/截断会导致看板统计不完整；解析器已容错跳过，不会使接口 500。
            </p>
          ) : null}
        </div>
      ) : null}

      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <LoadingState label="正在解析 gateway.log…" /> : null}

      {list.data ? (
        <>
          <div className="table-meta">
            <span>
              共 <strong>{formatInt(list.data.total)}</strong> 条请求
            </span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button
                size="sm"
                variant={groupByTurn ? 'primary' : 'secondary'}
                onClick={() => setGroupByTurn((prev) => !prev)}
              >
                {groupByTurn ? '按 turnId 折叠聚合（已开启）' : '按 turnId 折叠聚合'}
              </Button>
              <span className="muted">点击行查看阶段瀑布</span>
            </div>
          </div>

          {list.data.items.length === 0 ? (
            <EmptyState title="没有匹配的调用记录" description="调整过滤条件，或确认网关已产生带 [GW-INVOKE] 的调用日志。" icon="traces" />
          ) : groupByTurn ? (
            <div className="table-wrap card-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Turn ID</th>
                    <th>用户</th>
                    <th>模型步数</th>
                    <th>总耗时</th>
                    <th>错误数</th>
                    <th>Provider / 模型</th>
                    <th className="align-right">关联请求</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(
                    list.data.items
                      .reduce((map, trace) => {
                        const key = trace.turn_id || trace.request_id;
                        const bucket = map.get(key) ?? [];
                        bucket.push(trace);
                        map.set(key, bucket);
                        return map;
                      }, new Map<string, typeof list.data.items>())
                      .entries(),
                  ).map(([turnKey, items]) => {
                    const totalMs = items.reduce((sum, item) => sum + (item.elapsed_ms ?? 0), 0);
                    const errorCount = items.filter((item) => item.is_error).length;
                    const first = items[0];
                    return (
                      <tr key={turnKey}>
                        <td>
                          <code title={turnKey}>{shortId(turnKey, 10, 4)}</code>
                        </td>
                        <td>{first.user_id ?? <span className="muted">匿名</span>}</td>
                        <td>
                          <Badge tone={errorCount > 0 ? 'warning' : 'success'}>
                            {items.length} 次调用
                          </Badge>
                        </td>
                        <td>{formatDurationMs(totalMs)}</td>
                        <td>{errorCount}</td>
                        <td>
                          <div className="cell-stack">
                            <span>{first.provider ?? '—'}</span>
                            <span className="muted small">{first.model ?? '—'}</span>
                          </div>
                        </td>
                        <td className="align-right">
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                            {items.map((child, idx) => (
                              <Button
                                key={child.request_id}
                                size="sm"
                                variant={child.is_error ? 'danger' : 'secondary'}
                                onClick={() => setSelectedId(child.request_id)}
                              >
                                {child.model_call_round ? `r${child.model_call_round}` : `#${idx + 1}`}
                              </Button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="table-wrap card-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>开始时间</th>
                    <th>Request ID</th>
                    <th>用户</th>
                    <th>Provider / 模型</th>
                    <th>状态</th>
                    <th>耗时</th>
                    <th>阶段</th>
                    <th>Key</th>
                    <th>错误码</th>
                    <th className="align-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((trace) => (
                    <tr
                      key={trace.request_id}
                      className="clickable-row"
                      tabIndex={0}
                      onClick={() => setSelectedId(trace.request_id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedId(trace.request_id);
                        }
                      }}
                    >
                      <td>{formatDateTime(trace.started_at)}</td>
                      <td>
                        <code title={trace.request_id}>{shortId(trace.request_id, 8, 4)}</code>
                      </td>
                      <td>{trace.user_id ?? <span className="muted">匿名</span>}</td>
                      <td>
                        <div className="cell-stack">
                          <span>{trace.provider ?? '—'}</span>
                          <span className="muted small">{trace.model ?? '—'}</span>
                        </div>
                      </td>
                      <td>
                        <Badge tone={traceStatusTone(trace.status)} dot>
                          {traceStatusLabel(trace.status)}
                        </Badge>
                      </td>
                      <td>{formatDurationMs(trace.elapsed_ms)}</td>
                      <td>{trace.phase_count}</td>
                      <td>{trace.key_source ?? '—'}</td>
                      <td>{trace.error_code ?? trace.reason_code ?? '—'}</td>
                      <td className="align-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="chevronRight"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedId(trace.request_id);
                          }}
                        >
                          瀑布
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            page={list.data.page}
            pageSize={list.data.page_size}
            total={list.data.total}
            totalPages={list.data.total_pages}
            onChange={(page) => setQuery((previous) => ({ ...previous, page }))}
            disabled={list.loading}
          />
        </>
      ) : null}

      <Drawer
        open={Boolean(selectedId)}
        title="请求阶段瀑布"
        subtitle={selectedId ? <code>{selectedId}</code> : undefined}
        onClose={() => setSelectedId(null)}
        footer={
          <Button variant="secondary" onClick={() => setSelectedId(null)}>
            关闭
          </Button>
        }
      >
        {detail.loading && !detail.data ? <LoadingState label="正在读取请求阶段…" /> : null}
        {detail.error ? <ErrorState error={detail.error} onRetry={detail.reload} /> : null}

        {detail.data && detailTrace ? (
          <div className="detail-stack">
            <div className="detail-badges">
              <Badge tone={traceStatusTone(detailTrace.status)} dot>
                {traceStatusLabel(detailTrace.status)}
              </Badge>
              {detailTrace.is_error ? <Badge tone="danger">错误请求</Badge> : null}
              {detailTrace.key_source ? <Badge tone="neutral">key: {detailTrace.key_source}</Badge> : null}
            </div>

            <div className="detail-grid">
              <div className="detail-cell">
                <span>Provider / 模型</span>
                <strong className="small-strong">
                  {detailTrace.provider ?? '—'} / {detailTrace.model ?? '—'}
                </strong>
              </div>
              <div className="detail-cell">
                <span>用户 / Turn</span>
                <strong className="small-strong">{detailTrace.user_id ?? '匿名'}</strong>
                <small>{detailTrace.turn_id ?? '—'}</small>
              </div>
              <div className="detail-cell">
                <span>总耗时</span>
                <strong>{formatDurationMs(detailTrace.elapsed_ms)}</strong>
                <small>阶段 {detailTrace.phase_count} 个</small>
              </div>
              <div className="detail-cell">
                <span>Token</span>
                <strong>{formatCompact(detailTrace.usage?.total_tokens ?? 0)}</strong>
                <small>
                  prompt {formatInt(detailTrace.usage?.prompt_tokens ?? 0)} · completion{' '}
                  {formatInt(detailTrace.usage?.completion_tokens ?? 0)}
                </small>
              </div>
              <div className="detail-cell">
                <span>完成信号</span>
                <strong className="small-strong">
                  {detailTrace.completion_observed === null ? '—' : detailTrace.completion_observed ? '已观测' : '未观测'}
                </strong>
                <small>stop_reason {detailTrace.stop_reason ?? '—'}</small>
              </div>
              <div className="detail-cell">
                <span>错误</span>
                <strong className="small-strong">{detailTrace.error_code ?? '—'}</strong>
                <small>
                  upstream {detailTrace.upstream_status ?? '—'} · reason {detailTrace.reason_code ?? '—'}
                </small>
              </div>
            </div>

            <div className="trace-meta-row">
              <span className="muted small">
                开始 {formatDateTime(detailTrace.started_at)} · 结束 {formatDateTime(detailTrace.finished_at)}
              </span>
              <CopyButton value={detailTrace.request_id} label="复制 requestId" />
            </div>

            {phaseSummary && phaseSummary.totalMs > 0 ? (
              <section className="detail-section">
                <h3>耗时瀑布</h3>
                <p className="muted small">
                  总计 {formatDurationMs(phaseSummary.totalMs)}；最慢阶段{' '}
                  <code>{phaseSummary.slowestPhase ?? '—'}</code>（{formatDurationMs(phaseSummary.slowestMs)}）。
                  elapsed 为绝对耗时，delta 为相对上一阶段。
                </p>
                <div className="waterfall" role="img" aria-label="阶段耗时瀑布">
                  {waterfall?.bars.map((bar, index) => (
                    <div className="waterfall-row" key={`${bar.phase}-${index}`}>
                      <span className="waterfall-label" title={bar.phase}>
                        {bar.phase}
                      </span>
                      <div className="waterfall-track">
                        <div
                          className="waterfall-bar"
                          style={{
                            marginLeft: `${bar.startPercent}%`,
                            width: `${Math.max(bar.widthPercent, 0.35)}%`,
                          }}
                          title={`${bar.phase}: start ${formatDurationMs(bar.startMs)}, duration ${formatDurationMs(
                            bar.durationMs,
                          )}`}
                        />
                      </div>
                      <span className="waterfall-time">{formatDurationMs(bar.durationMs)}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="detail-section">
              <h3>阶段明细（白名单字段）</h3>
              {detail.data.phases.length === 0 ? (
                <p className="empty-inline">日志中没有可展示的阶段记录。</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table data-table-compact">
                    <thead>
                      <tr>
                        <th>阶段</th>
                        <th>时间</th>
                        <th>elapsed</th>
                        <th>delta</th>
                        <th>detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.data.phases.map((phase, index) => (
                        <tr key={`${phase.phase}-${index}`}>
                          <td>
                            <code>{phase.phase ?? '—'}</code>
                          </td>
                          <td>{formatDateTime(phase.ts)}</td>
                          <td>{formatDurationMs(phase.elapsed_ms)}</td>
                          <td>{formatDurationMs(phase.delta_ms)}</td>
                          <td>
                            <details className="detail-json">
                              <summary>展开</summary>
                              <pre>{formatJson(phase.detail)}</pre>
                            </details>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <InlineNotice tone="info" title="隐私边界">
              阶段详情只包含身份/阶段/耗时/脱敏计量字段；content、messages、preview、api_key 等字段已在服务端丢弃。
            </InlineNotice>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
