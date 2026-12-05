import { useState, type FormEvent } from 'react';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Drawer } from '../components/Drawer';
import { Icon } from '../components/Icon';
import { PageHeader } from '../components/PageHeader';
import { Pagination } from '../components/Pagination';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useToast } from '../components/ToastProvider';
import { getUser, getUsers, revokeUserSessions } from '../api/endpoints';
import type { UserDetail, UserStatus, UsersQuery } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useAsyncData } from '../hooks/useAsyncData';
import {
  formatCompact,
  formatDateTime,
  formatInt,
  ratio,
} from '../utils/format';
import { USER_STATUS_LABELS, USER_STATUS_TONES } from '../utils/labels';

const PAGE_SIZE = 20;

export function UsersPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [plan, setPlan] = useState('');
  const [query, setQuery] = useState<UsersQuery>({ page: 1, page_size: PAGE_SIZE });
  const [selected, setSelected] = useState<string | null>(null);
  const [detailTick, setDetailTick] = useState(0);
  const [kickOpen, setKickOpen] = useState(false);

  const list = useAsyncData(() => getUsers(query), [query]);
  const detail = useAsyncData<UserDetail | null>(
    () => (selected ? getUser(selected) : Promise.resolve(null)),
    [selected, detailTick],
    { enabled: Boolean(selected) },
  );

  const canWrite = can('users:write');

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setQuery({
      page: 1,
      page_size: query.page_size ?? PAGE_SIZE,
      search: search.trim(),
      status,
      plan: plan.trim(),
    });
  };

  const resetFilters = () => {
    setSearch('');
    setStatus('');
    setPlan('');
    setQuery({ page: 1, page_size: PAGE_SIZE });
  };

  const openDetail = (userId: string) => {
    setSelected(userId);
    setKickOpen(false);
  };

  const closeDrawer = () => {
    setSelected(null);
    setKickOpen(false);
  };

  const handleKick = async (note: string) => {
    if (!selected) return;
    const result = await revokeUserSessions(selected, note);
    toast.success(`已强制下线「${selected}」，删除 ${result.revoked} 个会话`);
    setKickOpen(false);
    setDetailTick((value) => value + 1);
    list.reload();
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Users & Sessions"
        title="用户与会话"
        description="按生效 override 展示状态/套餐/配额；用户画像、脱敏会话、BYOK provider 标签与近期错误。"
        actions={
          <Button icon="refresh" variant="secondary" onClick={list.reload} loading={list.loading}>
            刷新
          </Button>
        }
      />

      <form className="filter-bar" onSubmit={applyFilters}>
        <div className="filter-field filter-grow">
          <label htmlFor="user-search">搜索 userId</label>
          <div className="input-with-icon">
            <Icon name="search" size={16} />
            <input
              id="user-search"
              className="input"
              value={search}
              maxLength={200}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="模糊匹配，例如 u_a@example.com"
            />
          </div>
        </div>
        <div className="filter-field">
          <label htmlFor="user-status">状态</label>
          <select
            id="user-status"
            className="input"
            value={status}
            onChange={(event) => setStatus(event.target.value as UserStatus | '')}
          >
            <option value="">全部</option>
            <option value="active">正常</option>
            <option value="suspended">停用</option>
            <option value="banned">封禁</option>
          </select>
        </div>
        <div className="filter-field">
          <label htmlFor="user-plan">套餐</label>
          <input
            id="user-plan"
            className="input"
            value={plan}
            maxLength={32}
            onChange={(event) => setPlan(event.target.value)}
            placeholder="free / pro / team"
          />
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

      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <LoadingState label="正在读取用户列表…" /> : null}

      {list.data ? (
        <>
          <div className="table-meta">
            <span>
              共 <strong>{formatInt(list.data.total)}</strong> 个用户
              {query.search ? ` · 搜索「${query.search}」` : ''}
            </span>
            <span className="muted">数据来源：usage ∪ sessions ∪ byok_keys ∪ user_overrides</span>
          </div>

          {list.data.items.length === 0 ? (
            <EmptyState title="没有匹配的用户" description="尝试调整搜索条件或状态/套餐筛选。" icon="users" />
          ) : (
            <div className="table-wrap card-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>状态</th>
                    <th>套餐</th>
                    <th>今日配额</th>
                    <th>24h / 7d 调用</th>
                    <th>7d Token</th>
                    <th>会话</th>
                    <th>BYOK</th>
                    <th>最近活跃</th>
                    <th className="align-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((user) => {
                    const pct = Math.round(ratio(user.daily_quota_used, user.daily_quota_limit) * 100);
                    return (
                      <tr
                        key={user.user_id}
                        className="clickable-row"
                        tabIndex={0}
                        onClick={() => openDetail(user.user_id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            openDetail(user.user_id);
                          }
                        }}
                      >
                        <td>
                          <div className="cell-stack">
                            <strong>{user.user_id}</strong>
                            {user.override_active ? <Badge tone="warning">override 生效</Badge> : null}
                          </div>
                        </td>
                        <td>
                          <Badge tone={USER_STATUS_TONES[user.status]} dot>
                            {USER_STATUS_LABELS[user.status]}
                          </Badge>
                        </td>
                        <td>
                          <Badge tone="brand">{user.plan_tier}</Badge>
                        </td>
                        <td>
                          <div className="quota-cell">
                            <span>
                              {formatInt(user.daily_quota_used)} / {formatInt(user.daily_quota_limit)}
                            </span>
                            <div className="progress progress-sm">
                              <div
                                className={`progress-fill ${pct >= 90 ? 'progress-danger' : pct >= 70 ? 'progress-warning' : ''}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td>
                          {formatInt(user.calls_24h)} / {formatInt(user.calls_7d)}
                        </td>
                        <td>{formatCompact(user.tokens_7d)}</td>
                        <td>{formatInt(user.active_sessions)}</td>
                        <td>{formatInt(user.byok_provider_count)}</td>
                        <td>{formatDateTime(user.last_used_at)}</td>
                        <td className="align-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={(event) => {
                              event.stopPropagation();
                              openDetail(user.user_id);
                            }}
                          >
                            详情
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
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
        open={Boolean(selected)}
        title={selected ?? '用户详情'}
        subtitle="画像 / 会话 / BYOK / 近 7 天用量 / 近期错误"
        onClose={closeDrawer}
        footer={
          <>
            <Button variant="secondary" onClick={closeDrawer}>
              关闭
            </Button>
            <Button
              variant="danger"
              icon="ban"
              disabled={!canWrite}
              title={canWrite ? '强制删除该用户全部会话' : '当前角色无 users:write 权限'}
              onClick={() => setKickOpen(true)}
            >
              强制下线
            </Button>
          </>
        }
      >
        {detail.loading && !detail.data ? <LoadingState label="正在读取用户画像…" /> : null}
        {detail.error ? <ErrorState error={detail.error} onRetry={detail.reload} /> : null}
        {detail.data ? (
          <div className="detail-stack">
            <div className="detail-badges">
              <Badge tone={USER_STATUS_TONES[detail.data.status]} dot>
                {USER_STATUS_LABELS[detail.data.status]}
              </Badge>
              <Badge tone="brand">{detail.data.plan_tier}</Badge>
              <Badge tone={detail.data.override.effective ? 'warning' : 'neutral'}>
                override {detail.data.override.effective ? '生效中' : '未生效'}
              </Badge>
            </div>

            <div className="detail-grid">
              <div className="detail-cell">
                <span>今日配额</span>
                <strong>
                  {formatInt(detail.data.daily_quota.used_today)} / {formatInt(detail.data.daily_quota.limit)}
                </strong>
                <div className="progress">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.round(
                        ratio(detail.data.daily_quota.used_today, detail.data.daily_quota.limit) * 100,
                      )}%`,
                    }}
                  />
                </div>
              </div>
              <div className="detail-cell">
                <span>累计调用 / 30d</span>
                <strong>{formatInt(detail.data.usage.total_calls)}</strong>
                <small>{formatInt(detail.data.usage.calls_30d)} 次近 30 天</small>
              </div>
              <div className="detail-cell">
                <span>7d Token</span>
                <strong>{formatCompact(detail.data.usage.tokens_7d)}</strong>
                <small>
                  cache_read {formatCompact(detail.data.usage.cache_read_tokens_7d)} · reasoning{' '}
                  {formatCompact(detail.data.usage.reasoning_tokens_7d)}
                </small>
              </div>
              <div className="detail-cell">
                <span>有效会话</span>
                <strong>{formatInt(detail.data.sessions.active)}</strong>
                <small>BYOK provider {formatInt(detail.data.byok.count)}</small>
              </div>
              <div className="detail-cell">
                <span>首次出现</span>
                <strong className="small-strong">{formatDateTime(detail.data.usage.first_seen_at)}</strong>
              </div>
              <div className="detail-cell">
                <span>最近活跃</span>
                <strong className="small-strong">{formatDateTime(detail.data.usage.last_seen_at)}</strong>
              </div>
            </div>

            <section className="detail-section">
              <h3>有效会话（脱敏 ID）</h3>
              <p className="muted small">仅展示不可逆短标识与过期时间；接口不会返回会话令牌。</p>
              {detail.data.sessions.items.length === 0 ? (
                <p className="empty-inline">无有效会话</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table data-table-compact">
                    <thead>
                      <tr>
                        <th>Session ID</th>
                        <th>过期时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.data.sessions.items.map((session) => (
                        <tr key={session.session_id}>
                          <td>
                            <code>{session.session_id}</code>
                          </td>
                          <td>{formatDateTime(session.expires_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="detail-section">
              <h3>BYOK 已绑定 Provider</h3>
              <p className="muted small">仅 provider 名称与更新时间；不含 envelope、明文或 preview。</p>
              {detail.data.byok.providers.length === 0 ? (
                <p className="empty-inline">未绑定 BYOK provider</p>
              ) : (
                <div className="chip-row">
                  {detail.data.byok.providers.map((provider) => (
                    <span key={provider.provider} className="chip chip-provider">
                      <strong>{provider.provider}</strong>
                      <span className="muted">{formatDateTime(provider.updated_at)}</span>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className="detail-section">
              <h3>近 7 天分模型用量</h3>
              {detail.data.by_model_last_7d.length === 0 ? (
                <p className="empty-inline">无用量</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table data-table-compact">
                    <thead>
                      <tr>
                        <th>Provider / 模型</th>
                        <th>调用</th>
                        <th>Prompt</th>
                        <th>Completion</th>
                        <th>Cache Read</th>
                        <th>Reasoning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.data.by_model_last_7d.map((row) => (
                        <tr key={`${row.provider}/${row.model}`}>
                          <td>
                            <strong>{row.provider ?? 'unknown'}</strong> / <code>{row.model ?? 'unknown'}</code>
                          </td>
                          <td>{formatInt(row.calls)}</td>
                          <td>{formatInt(row.prompt_tokens)}</td>
                          <td>{formatInt(row.completion_tokens)}</td>
                          <td>{formatInt(row.cache_read_tokens)}</td>
                          <td>{formatInt(row.reasoning_tokens)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="detail-section">
              <h3>近期错误（最近 7 天）</h3>
              {detail.data.recent_errors.length === 0 ? (
                <p className="empty-inline">无错误记录</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table data-table-compact">
                    <thead>
                      <tr>
                        <th>Request ID</th>
                        <th>Provider / 模型</th>
                        <th>状态</th>
                        <th>错误码</th>
                        <th>耗时</th>
                        <th>开始时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.data.recent_errors.map((error) => (
                        <tr key={error.request_id}>
                          <td>
                            <code title={error.request_id}>{error.request_id.slice(0, 12)}…</code>
                          </td>
                          <td>
                            {error.provider ?? '—'} / {error.model ?? '—'}
                          </td>
                          <td>
                            <Badge tone="danger">{error.status}</Badge>
                          </td>
                          <td>{error.error_code ?? error.reason_code ?? '—'}</td>
                          <td>{error.elapsed_ms === null ? '—' : `${formatInt(error.elapsed_ms)} ms`}</td>
                          <td>{formatDateTime(error.started_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="detail-section">
              <h3>人工 Override</h3>
              {detail.data.override.raw ? (
                <>
                  <dl className="kv-list">
                    <div>
                      <dt>状态</dt>
                      <dd>{USER_STATUS_LABELS[detail.data.override.raw.status]}</dd>
                    </div>
                    <div>
                      <dt>套餐</dt>
                      <dd>{detail.data.override.raw.plan_tier ?? '—'}</dd>
                    </div>
                    <div>
                      <dt>日配额</dt>
                      <dd>{detail.data.override.raw.daily_quota_override ?? '回落默认'}</dd>
                    </div>
                    <div>
                      <dt>图片 / Web 配额</dt>
                      <dd>
                        {detail.data.override.raw.image_daily_quota_override ?? '—'} /{' '}
                        {detail.data.override.raw.web_daily_quota_override ?? '—'}
                      </dd>
                    </div>
                    <div>
                      <dt>有效期</dt>
                      <dd>{detail.data.override.raw.expires_at ? formatDateTime(detail.data.override.raw.expires_at) : '长期'}</dd>
                    </div>
                    <div>
                      <dt>备注</dt>
                      <dd>{detail.data.override.raw.note ?? '—'}</dd>
                    </div>
                  </dl>
                  {!detail.data.override.effective ? (
                    <InlineNotice tone="warning" title="该 override 已过期或未生效">
                      过期 override 会在门禁判定中回落默认策略；可在「套餐与配额」页重新设置有效期。
                    </InlineNotice>
                  ) : null}
                </>
              ) : (
                <p className="empty-inline">无 override，使用默认策略（GW_DAILY_QUOTA）。</p>
              )}
              <p className="muted small">调整入口：「套餐与配额 → 用户级 Override」。</p>
            </section>
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={kickOpen}
        title="确认强制下线？"
        description={
          <>
            将删除用户 <strong>{selected}</strong> 的全部会话（含已过期残留），用户需要重新登录。
            会话令牌本身不会出现在前端或响应中。
          </>
        }
        confirmLabel="强制下线"
        noteMode="required"
        noteLabel="操作原因"
        notePlaceholder="例如：账号疑似泄露 / 用户要求强制退出"
        onCancel={() => setKickOpen(false)}
        onConfirm={handleKick}
      />
    </div>
  );
}
