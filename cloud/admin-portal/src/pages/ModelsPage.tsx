import { useMemo, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { formatError } from '../api/errors';
import { getModels, probeProviderHealth, updateModelPolicy } from '../api/endpoints';
import type { ModelItem, ProviderHealthResponse } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormField } from '../components/FormField';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/States';
import { useToast } from '../components/ToastProvider';
import { useAsyncData } from '../hooks/useAsyncData';
import { formatDateTime, formatInt } from '../utils/format';

type PolicyAction = 'enable' | 'disable' | 'default';

function PolicyFormModal({
  model,
  onClose,
  onSaved,
}: {
  model: ModelItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [rpm, setRpm] = useState(model.rpm_limit === null ? '' : String(model.rpm_limit));
  const [note, setNote] = useState(model.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    let rpmLimit: number | null = null;
    if (rpm.trim()) {
      if (!/^\d+$/.test(rpm.trim())) {
        setError('RPM 限制必须是 1–1,000,000 的整数，留空表示不限制');
        return;
      }
      const parsed = Number(rpm.trim());
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
        setError('RPM 限制范围为 1–1,000,000');
        return;
      }
      rpmLimit = parsed;
    }
    if (note.length > 500) {
      setError('备注最长 500 字符');
      return;
    }
    setBusy(true);
    try {
      await updateModelPolicy(model.model_id, { rpm_limit: rpmLimit, note: note.trim() || null });
      toast.success(`已更新模型策略「${model.model_id}」`);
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
      title={`编辑模型策略 · ${model.model_id}`}
      description="model_policies 是运营控制面元数据；不会改变 /models 与 /invoke/stream 的数据面行为。"
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="model-policy-form" loading={busy}>
            保存策略
          </Button>
        </>
      }
    >
      <form id="model-policy-form" className="stack-form" onSubmit={submit} noValidate>
        <FormField label="RPM 限制" htmlFor="policy-rpm" hint="1–1,000,000；留空表示不限制（NULL）">
          <input
            id="policy-rpm"
            className="input"
            inputMode="numeric"
            value={rpm}
            onChange={(event) => setRpm(event.target.value)}
            placeholder="例如 60"
          />
        </FormField>
        <FormField label="运营备注" htmlFor="policy-note" hint="≤500 字符">
          <textarea
            id="policy-note"
            className="input textarea"
            rows={3}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            placeholder="例如：维护窗口 / 临时降级"
          />
        </FormField>
        {error ? (
          <div className="inline-error" role="alert">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function ModelsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const models = useAsyncData(getModels);
  const canWrite = can('models:write');
  const canProbe = can('providers:probe');

  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [editing, setEditing] = useState<ModelItem | null>(null);
  const [confirm, setConfirm] = useState<{ model: ModelItem; action: PolicyAction } | null>(null);
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  const [health, setHealth] = useState<Record<string, ProviderHealthResponse>>({});
  const [healthErrors, setHealthErrors] = useState<Record<string, string>>({});

  const allModels = models.data?.models ?? [];
  const providers = useMemo(() => {
    const map = new Map<string, { provider: string; envKey: boolean; count: number; enabled: number }>();
    for (const model of allModels) {
      const current = map.get(model.provider) ?? { provider: model.provider, envKey: false, count: 0, enabled: 0 };
      current.count += 1;
      if (model.env_key_configured) current.envKey = true;
      if (model.enabled) current.enabled += 1;
      map.set(model.provider, current);
    }
    return [...map.values()].sort((left, right) => left.provider.localeCompare(right.provider));
  }, [allModels]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return allModels.filter((model) => {
      if (providerFilter && model.provider !== providerFilter) return false;
      if (!keyword) return true;
      return (
        model.model_id.toLowerCase().includes(keyword)
        || model.provider.toLowerCase().includes(keyword)
        || (model.label ?? '').toLowerCase().includes(keyword)
      );
    });
  }, [allModels, providerFilter, search]);

  const runProbe = async (provider: string) => {
    setProbing((previous) => ({ ...previous, [provider]: true }));
    setHealthErrors((previous) => {
      const next = { ...previous };
      delete next[provider];
      return next;
    });
    try {
      const result = await probeProviderHealth(provider);
      setHealth((previous) => ({ ...previous, [provider]: result }));
      if (result.reachable) {
        toast.success(`${provider} 连通性正常（${result.latency_ms ?? 0} ms）`);
      } else {
        toast.error(`${provider} 探测失败：${result.error_code ?? 'UNKNOWN'}`);
      }
    } catch (caught) {
      const message = caught instanceof ApiError ? formatError(caught) : 'Provider 探测失败';
      setHealthErrors((previous) => ({ ...previous, [provider]: message }));
      toast.error(message);
    } finally {
      setProbing((previous) => ({ ...previous, [provider]: false }));
    }
  };

  const performPolicy = async (note: string) => {
    if (!confirm) return;
    const patch =
      confirm.action === 'default'
        ? { is_default: true, ...(note ? { note } : {}) }
        : { enabled: confirm.action === 'enable', ...(note ? { note } : {}) };
    await updateModelPolicy(confirm.model.model_id, patch);
    toast.success(
      confirm.action === 'default'
        ? `已将 ${confirm.model.model_id} 设为默认（控制面）`
        : `已${confirm.action === 'enable' ? '启用' : '停用'} ${confirm.model.model_id}（控制面）`,
    );
    setConfirm(null);
    models.reload();
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Model Catalog"
        title="模型与路由"
        description="MODEL_CATALOG 与 model_policies 合并视图；运营策略与 Provider 只读连通性探测，不回显任何密钥。"
        actions={
          <Button icon="refresh" variant="secondary" onClick={models.reload} loading={models.loading}>
            刷新
          </Button>
        }
      />

      {models.error ? <ErrorState error={models.error} onRetry={models.reload} /> : null}
      {models.loading && !models.data ? <LoadingState label="正在读取模型目录…" /> : null}

      {models.data ? (
        <>
          <InlineNotice tone="info" title="控制面边界">
            {models.data.note}
            <span className="muted small">（生成于 {formatDateTime(models.data.generated_at)}）</span>
          </InlineNotice>

          <Card title="Provider 连通性探测" description="复用网关环境密钥发起只读 1-token 探测；只展示可达性、延迟与错误码。">
            <div className="provider-grid">
              {providers.map((provider) => {
                const result = health[provider.provider];
                const error = healthErrors[provider.provider];
                return (
                  <article key={provider.provider} className="provider-card">
                    <div className="provider-head">
                      <div>
                        <strong>{provider.provider}</strong>
                        <span className="muted small">
                          {provider.enabled}/{provider.count} 模型启用
                        </span>
                      </div>
                      <Badge tone={provider.envKey ? 'success' : 'neutral'} dot>
                        env key {provider.envKey ? '就绪' : '未配置'}
                      </Badge>
                    </div>
                    <div className="provider-body">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="play"
                        loading={Boolean(probing[provider.provider])}
                        disabled={!canProbe}
                        title={canProbe ? '发起只读连通性探测' : '当前角色无 providers:probe 权限'}
                        onClick={() => runProbe(provider.provider)}
                      >
                        连通性探测
                      </Button>
                      {result ? (
                        <div className="probe-result">
                          <Badge tone={result.reachable ? 'success' : 'danger'} dot>
                            {result.reachable ? '可达' : '不可达'}
                          </Badge>
                          <span>{result.latency_ms === null ? '—' : `${formatInt(result.latency_ms)} ms`}</span>
                          {result.error_code ? <code>{result.error_code}</code> : null}
                          {result.model ? <span className="muted small">{result.model}</span> : null}
                        </div>
                      ) : null}
                      {result?.message ? <p className="muted small">{result.message}</p> : null}
                      {error ? <p className="field-error">{error}</p> : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </Card>

          <Card
            title="模型目录与策略"
            description="启停 / 默认 / RPM / 备注；is_default=true 会自动清除其他模型的默认标记。"
            actions={<Badge tone="brand">{filtered.length} / {allModels.length}</Badge>}
          >
            <div className="filter-bar filter-bar-tight">
              <div className="filter-field filter-grow">
                <label htmlFor="model-search">搜索</label>
                <input
                  id="model-search"
                  className="input"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="模型 / Provider / 标签"
                />
              </div>
              <div className="filter-field">
                <label htmlFor="model-provider">Provider</label>
                <select
                  id="model-provider"
                  className="input"
                  value={providerFilter}
                  onChange={(event) => setProviderFilter(event.target.value)}
                >
                  <option value="">全部</option>
                  {providers.map((provider) => (
                    <option key={provider.provider} value={provider.provider}>
                      {provider.provider}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filtered.length === 0 ? (
              <EmptyState title="没有匹配的模型" description="调整搜索词或 Provider 筛选。" icon="models" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>模型</th>
                      <th>Provider</th>
                      <th>来源 / Driver</th>
                      <th>启用</th>
                      <th>默认</th>
                      <th>RPM</th>
                      <th>Env Key</th>
                      <th>备注</th>
                      <th>策略更新</th>
                      <th className="align-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((model) => (
                      <tr key={model.model_id}>
                        <td>
                          <div className="cell-stack">
                            <strong>{model.label ?? model.model_id}</strong>
                            <code>{model.model_id}</code>
                            {model.limits ? (
                              <span className="muted small">
                                ctx {formatInt(model.limits.contextWindow)} · max out {formatInt(model.limits.maxOutputTokens)} ·{' '}
                                {model.limits.maxTokensParam}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td>{model.provider}</td>
                        <td>
                          <div className="cell-stack">
                            <Badge tone={model.source === 'preset' ? 'brand' : 'purple'}>{model.source}</Badge>
                            <span className="muted small">{model.driver ?? '—'}</span>
                          </div>
                        </td>
                        <td>
                          <Badge tone={model.enabled ? 'success' : 'neutral'} dot>
                            {model.enabled ? '启用' : '停用'}
                          </Badge>
                        </td>
                        <td>
                          {model.is_default ? <Badge tone="warning">默认</Badge> : <span className="muted">—</span>}
                        </td>
                        <td>{model.rpm_limit === null ? '不限' : formatInt(model.rpm_limit)}</td>
                        <td>
                          <Badge tone={model.env_key_configured ? 'success' : 'neutral'} dot>
                            {model.env_key_configured ? '就绪' : '未配置'}
                          </Badge>
                        </td>
                        <td className="cell-wrap">{model.note ?? '—'}</td>
                        <td>{formatDateTime(model.policy_updated_at)}</td>
                        <td className="align-right">
                          <div className="row-actions">
                            <Button
                              size="sm"
                              variant="secondary"
                              icon="edit"
                              disabled={!canWrite}
                              title={canWrite ? '编辑 RPM / 备注' : '当前角色无 models:write 权限'}
                              onClick={() => setEditing(model)}
                            >
                              编辑
                            </Button>
                            <Button
                              size="sm"
                              variant={model.enabled ? 'ghost' : 'primary'}
                              disabled={!canWrite}
                              title={canWrite ? undefined : '当前角色无 models:write 权限'}
                              onClick={() => setConfirm({ model, action: model.enabled ? 'disable' : 'enable' })}
                            >
                              {model.enabled ? '停用' : '启用'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!canWrite || model.is_default}
                              title={
                                !canWrite
                                  ? '当前角色无 models:write 权限'
                                  : model.is_default
                                    ? '已经是默认模型'
                                    : '设为默认（互斥）'
                              }
                              onClick={() => setConfirm({ model, action: 'default' })}
                            >
                              设为默认
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}

      {editing ? (
        <PolicyFormModal
          key={editing.model_id}
          model={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            models.reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm?.action === 'default'
            ? '确认设为默认模型？'
            : confirm?.action === 'enable'
              ? '确认启用该模型？'
              : '确认停用该模型？'
        }
        description={
          confirm ? (
            <>
              目标：<strong>{confirm.model.model_id}</strong>（{confirm.model.provider}）。
              这是运营控制面操作，不会即时改变数据面路由；但仍会写入审计。可填写可选备注，随策略一并保存。
            </>
          ) : null
        }
        confirmLabel={confirm?.action === 'default' ? '设为默认' : confirm?.action === 'enable' ? '启用' : '停用'}
        tone={confirm?.action === 'disable' ? 'danger' : 'primary'}
        noteMode="optional"
        noteLabel="策略备注"
        onCancel={() => setConfirm(null)}
        onConfirm={performPolicy}
      />
    </div>
  );
}
