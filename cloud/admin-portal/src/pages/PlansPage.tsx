import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { formatError } from '../api/errors';
import { createPlan, getUser, getPlans, updatePlan, updateUserOverride } from '../api/endpoints';
import type {
  CreatePlanInput,
  Plan,
  UpdatePlanInput,
  UserDetail,
  UserOverrideInput,
  UserOverrideResponse,
  UserStatus,
} from '../api/types';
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
import {
  formatDateTime,
  formatInt,
  formatPriceCents,
  fromDatetimeLocal,
  toDatetimeLocal,
} from '../utils/format';
import { USER_STATUS_LABELS } from '../utils/labels';

const PLAN_LIMITS = {
  daily_requests: 100_000_000,
  monthly_tokens: 10_000_000_000,
  image_daily_quota: 10_000_000,
  web_daily_quota: 10_000_000,
  price_cents: 100_000_000,
} as const;

interface PlanFormValues {
  id: string;
  name: string;
  daily_requests: string;
  monthly_tokens: string;
  image_daily_quota: string;
  web_daily_quota: string;
  price_cents: string;
  enabled: boolean;
}

function planValues(plan: Plan | null): PlanFormValues {
  return {
    id: plan?.id ?? '',
    name: plan?.name ?? '',
    daily_requests: String(plan?.daily_requests ?? 0),
    monthly_tokens: String(plan?.monthly_tokens ?? 0),
    image_daily_quota: String(plan?.image_daily_quota ?? 0),
    web_daily_quota: String(plan?.web_daily_quota ?? 0),
    price_cents: String(plan?.price_cents ?? 0),
    enabled: plan?.enabled ?? true,
  };
}

type PlanNumberKey = keyof typeof PLAN_LIMITS;

function parsePlanValues(
  values: PlanFormValues,
  mode: 'create' | 'edit',
): {
  id: string;
  name: string;
  enabled: boolean;
  numbers: Partial<Record<PlanNumberKey, number>>;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const id = mode === 'create' ? values.id.trim() : values.id;
  if (mode === 'create' && !/^[a-z0-9][a-z0-9_-]{1,31}$/.test(id)) {
    errors.id = 'ID 需为 2–32 位小写字母/数字/_/-，且以字母或数字开头';
  }
  const name = values.name.trim();
  if (!name) errors.name = '套餐名称必填（1–64 字符）';
  if (name.length > 64) errors.name = '套餐名称最长 64 字符';

  const numbers: Partial<Record<PlanNumberKey, number>> = {};
  for (const key of Object.keys(PLAN_LIMITS) as PlanNumberKey[]) {
    const raw = values[key].trim();
    if (!/^\d+$/.test(raw)) {
      errors[key] = '必须是非负整数';
      continue;
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > PLAN_LIMITS[key]) {
      errors[key] = `范围为 0–${PLAN_LIMITS[key]}`;
      continue;
    }
    numbers[key] = parsed;
  }
  return { id, name, enabled: values.enabled, numbers, errors };
}

function PlanFormModal({
  mode,
  plan,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  plan: Plan | null;
  onClose: () => void;
  onSaved: (plan: Plan) => void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<PlanFormValues>(() => planValues(plan));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setValue = <K extends keyof PlanFormValues>(key: K, value: PlanFormValues[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const parsed = parsePlanValues(values, mode);
    if (Object.keys(parsed.errors).length) {
      setErrors(parsed.errors);
      return;
    }
    setBusy(true);
    try {
      let result;
      if (mode === 'create') {
        const input: CreatePlanInput = {
          id: parsed.id,
          name: parsed.name,
          enabled: parsed.enabled,
          ...parsed.numbers,
        };
        result = await createPlan(input);
      } else {
        const input: UpdatePlanInput = {
          name: parsed.name,
          enabled: parsed.enabled,
          ...parsed.numbers,
        };
        result = await updatePlan(plan!.id, input);
      }
      toast.success(`${mode === 'create' ? '已创建' : '已更新'}套餐「${result.plan.name}」`);
      onSaved(result.plan);
    } catch (caught) {
      setFormError(caught instanceof ApiError ? formatError(caught) : '保存失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={mode === 'create' ? '新建套餐' : `编辑套餐 ${plan?.id ?? ''}`}
      description="plans 为目录元数据；实际门禁额度由 user_overrides.daily_quota_override 或 GW_DAILY_QUOTA 决定。"
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="plan-form" loading={busy}>
            保存套餐
          </Button>
        </>
      }
    >
      <form id="plan-form" className="form-grid" onSubmit={submit} noValidate>
        {mode === 'create' ? (
          <FormField label="套餐 ID" htmlFor="plan-id" required error={errors.id} hint="创建后不可修改，例如 growth">
            <input
              id="plan-id"
              className="input"
              value={values.id}
              onChange={(event) => setValue('id', event.target.value)}
              placeholder="growth"
              autoFocus
            />
          </FormField>
        ) : (
          <FormField label="套餐 ID" htmlFor="plan-id-readonly">
            <input id="plan-id-readonly" className="input" value={values.id} readOnly disabled />
          </FormField>
        )}
        <FormField label="套餐名称" htmlFor="plan-name" required error={errors.name}>
          <input
            id="plan-name"
            className="input"
            value={values.name}
            onChange={(event) => setValue('name', event.target.value)}
            placeholder="Growth"
            maxLength={64}
          />
        </FormField>
        <FormField label="日请求数" htmlFor="plan-daily" error={errors.daily_requests} hint="目录元数据，0–100,000,000">
          <input
            id="plan-daily"
            className="input"
            inputMode="numeric"
            value={values.daily_requests}
            onChange={(event) => setValue('daily_requests', event.target.value)}
          />
        </FormField>
        <FormField label="月 Token" htmlFor="plan-monthly" error={errors.monthly_tokens} hint="0–10,000,000,000">
          <input
            id="plan-monthly"
            className="input"
            inputMode="numeric"
            value={values.monthly_tokens}
            onChange={(event) => setValue('monthly_tokens', event.target.value)}
          />
        </FormField>
        <FormField label="图片日配额" htmlFor="plan-image" error={errors.image_daily_quota}>
          <input
            id="plan-image"
            className="input"
            inputMode="numeric"
            value={values.image_daily_quota}
            onChange={(event) => setValue('image_daily_quota', event.target.value)}
          />
        </FormField>
        <FormField label="Web 日配额" htmlFor="plan-web" error={errors.web_daily_quota}>
          <input
            id="plan-web"
            className="input"
            inputMode="numeric"
            value={values.web_daily_quota}
            onChange={(event) => setValue('web_daily_quota', event.target.value)}
          />
        </FormField>
        <FormField
          label="价格（美分）"
          htmlFor="plan-price"
          error={errors.price_cents}
          hint={`展示为 ${formatPriceCents(Number(values.price_cents) || 0)}`}
        >
          <input
            id="plan-price"
            className="input"
            inputMode="numeric"
            value={values.price_cents}
            onChange={(event) => setValue('price_cents', event.target.value)}
          />
        </FormField>
        <div className="field">
          <label htmlFor="plan-enabled">启用状态</label>
          <label className="checkbox-row" htmlFor="plan-enabled">
            <input
              id="plan-enabled"
              type="checkbox"
              checked={values.enabled}
              onChange={(event) => setValue('enabled', event.target.checked)}
            />
            <span>启用该套餐（目录展示与后续选择）</span>
          </label>
        </div>
        {formError ? (
          <div className="inline-error form-span" role="alert">
            {formError}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

interface OverrideFormValues {
  status: UserStatus;
  planTier: string;
  dailyQuota: string;
  imageQuota: string;
  webQuota: string;
  expiresAt: string;
  note: string;
}

function defaultOverrideValues(status: UserStatus = 'active'): OverrideFormValues {
  return {
    status,
    planTier: '',
    dailyQuota: '',
    imageQuota: '',
    webQuota: '',
    expiresAt: '',
    note: '',
  };
}

function overrideValuesFromDetail(detail: UserDetail): OverrideFormValues {
  const raw = detail.override.raw;
  return {
    status: raw?.status ?? detail.status,
    planTier: raw?.plan_tier ?? '',
    dailyQuota: raw?.daily_quota_override === null || raw?.daily_quota_override === undefined ? '' : String(raw.daily_quota_override),
    imageQuota:
      raw?.image_daily_quota_override === null || raw?.image_daily_quota_override === undefined
        ? ''
        : String(raw.image_daily_quota_override),
    webQuota:
      raw?.web_daily_quota_override === null || raw?.web_daily_quota_override === undefined
        ? ''
        : String(raw.web_daily_quota_override),
    expiresAt: toDatetimeLocal(raw?.expires_at),
    note: raw?.note ?? '',
  };
}

function parseOptionalQuota(raw: string, field: string, errors: Record<string, string>): number | null {
  const value = raw.trim();
  if (!value) return null;
  if (!/^\d+$/.test(value)) {
    errors[field] = '必须是 0–10,000,000 的整数，留空表示回落默认';
    return null;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 10_000_000) {
    errors[field] = '范围为 0–10,000,000';
    return null;
  }
  return parsed;
}

export function PlansPage() {
  const { can } = useAuth();
  const toast = useToast();
  const canWritePlan = can('plans:write');
  const canWriteUser = can('users:write');

  const plans = useAsyncData(getPlans);
  const [planModal, setPlanModal] = useState<{ mode: 'create' | 'edit'; plan: Plan | null } | null>(null);

  const [userIdInput, setUserIdInput] = useState('');
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loadingUser, setLoadingUser] = useState(false);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [values, setValues] = useState<OverrideFormValues>(() => defaultOverrideValues());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<ApiError | null>(null);
  const [saveResult, setSaveResult] = useState<UserOverrideResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const setValue = <K extends keyof OverrideFormValues>(key: K, value: OverrideFormValues[K]) => {
    setValues((previous) => ({ ...previous, [key]: value }));
    setFieldErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const loadUser = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const userId = userIdInput.trim();
    if (!userId) {
      setLoadError(new ApiError(0, 'GW_CLIENT_EMPTY_USER', '请输入 userId'));
      return;
    }
    setLoadingUser(true);
    setLoadError(null);
    setSaveError(null);
    setSaveResult(null);
    setNotFound(false);
    try {
      const nextDetail = await getUser(userId);
      setDetail(nextDetail);
      setLoadedUserId(userId);
      setValues(overrideValuesFromDetail(nextDetail));
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'GW_ADMIN_USER_NOT_FOUND') {
        setDetail(null);
        setLoadedUserId(userId);
        setNotFound(true);
        setValues(defaultOverrideValues());
      } else {
        setLoadError(caught instanceof ApiError ? caught : new ApiError(0, 'GW_CLIENT_UNKNOWN', '加载用户失败'));
      }
    } finally {
      setLoadingUser(false);
    }
  };

  const buildPayload = (noteOverride?: string): UserOverrideInput => {
    const errors: Record<string, string> = {};
    const daily = parseOptionalQuota(values.dailyQuota, 'dailyQuota', errors);
    const image = parseOptionalQuota(values.imageQuota, 'imageQuota', errors);
    const web = parseOptionalQuota(values.webQuota, 'webQuota', errors);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      throw new ApiError(400, 'GW_ADMIN_INVALID_REQUEST', '配额字段未通过前端校验，请检查后重试');
    }
    const note = (noteOverride?.trim() || values.note.trim() || '').trim();
    return {
      status: values.status,
      plan_tier: values.planTier || null,
      daily_quota_override: daily,
      image_daily_quota_override: image,
      web_daily_quota_override: web,
      expires_at: fromDatetimeLocal(values.expiresAt),
      note: note || null,
    };
  };

  const performSave = async (noteOverride?: string) => {
    if (!loadedUserId) throw new ApiError(400, 'GW_ADMIN_INVALID_REQUEST', '请先加载用户');
    setSaving(true);
    setSaveError(null);
    try {
      const payload = buildPayload(noteOverride);
      const result = await updateUserOverride(loadedUserId, payload);
      setSaveResult(result);
      setConfirmOpen(false);
      toast.success(`已更新「${result.user_id}」的 override`);
      try {
        const nextDetail = await getUser(result.user_id);
        setDetail(nextDetail);
        setValues(overrideValuesFromDetail(nextDetail));
      } catch {
        /* 保存成功但画像刷新失败时保留结果卡片即可 */
      }
    } catch (caught) {
      const error =
        caught instanceof ApiError ? caught : new ApiError(0, 'GW_CLIENT_UNKNOWN', '保存失败');
      setSaveError(error);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  const submitOverride = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldErrors({});
    setSaveError(null);
    if (values.status === 'suspended' || values.status === 'banned') {
      setConfirmOpen(true);
      return;
    }
    try {
      await performSave();
    } catch {
      /* saveError 已设置，页面展示 */
    }
  };

  const planRows = plans.data?.plans ?? [];
  const planOptions = planRows.filter((plan) => plan.enabled || plan.id === values.planTier);

  return (
    <div className="page">
      <PageHeader
        eyebrow="Plans & Quotas"
        title="套餐与配额"
        description="套餐目录 CRUD 与用户级人工 override；plans 仅为目录元数据，真正门禁额度以 user_overrides / GW_DAILY_QUOTA 为准。"
        actions={
          <Button
            variant="primary"
            icon="plus"
            disabled={!canWritePlan}
            title={canWritePlan ? '新建套餐' : '当前角色无 plans:write 权限'}
            onClick={() => setPlanModal({ mode: 'create', plan: null })}
          >
            新建套餐
          </Button>
        }
      />

      {plans.error ? <ErrorState error={plans.error} onRetry={plans.reload} /> : null}
      {plans.loading && !plans.data ? <LoadingState label="正在读取套餐目录…" /> : null}

      {plans.data ? (
        <PlansCard
          plans={planRows}
          canWrite={canWritePlan}
          onEdit={(plan) => setPlanModal({ mode: 'edit', plan })}
          onReload={plans.reload}
        />
      ) : null}

      <Card
        title="用户级 Override"
        description="merge 语义：未填写的配额留空表示回落默认；suspend/ban 必须二次确认并填写原因。"
        actions={<Badge tone={canWriteUser ? 'warning' : 'neutral'}>{canWriteUser ? '可写' : '只读'}</Badge>}
      >
        <form className="inline-form" onSubmit={loadUser}>
          <div className="filter-field filter-grow">
            <label htmlFor="override-user">用户 ID</label>
            <input
              id="override-user"
              className="input"
              value={userIdInput}
              onChange={(event) => setUserIdInput(event.target.value)}
              placeholder="例如 u_a@example.com"
              maxLength={200}
            />
          </div>
          <Button type="submit" variant="secondary" icon="search" loading={loadingUser}>
            加载用户
          </Button>
        </form>

        {loadError ? (
          <InlineNotice tone="danger" title={loadError.code}>
            {loadError.message}
          </InlineNotice>
        ) : null}

        {notFound ? (
          <InlineNotice tone="warning" title="用户不存在（404 GW_ADMIN_USER_NOT_FOUND）">
            该 userId 在 usage / sessions / byok_keys / user_overrides 中均无记录。仍可保存预置处置，但请再次核对拼写；
            保存后若接口返回 <code>user_exists: false</code>，页面会高亮提示。
          </InlineNotice>
        ) : null}

        {detail ? (
          <div className="override-user-summary">
            <div>
              <strong>{detail.user_id}</strong>
              <div className="detail-badges">
                <Badge tone={detail.status === 'active' ? 'success' : detail.status === 'suspended' ? 'warning' : 'danger'} dot>
                  {USER_STATUS_LABELS[detail.status]}
                </Badge>
                <Badge tone="brand">{detail.plan_tier}</Badge>
                <span className="muted">
                  今日 {formatInt(detail.daily_quota.used_today)} / {formatInt(detail.daily_quota.limit)}
                </span>
                <span className="muted">
                  override {detail.override.raw ? (detail.override.effective ? '生效中' : '已过期') : '无'}
                </span>
              </div>
            </div>
          </div>
        ) : null}

        {loadedUserId ? (
          <form className="form-grid override-form" onSubmit={submitOverride} noValidate>
            <FormField label="状态" htmlFor="override-status" hint="suspended/banned 会立即被门禁拒绝">
              <select
                id="override-status"
                className="input"
                value={values.status}
                onChange={(event) => setValue('status', event.target.value as UserStatus)}
                disabled={!canWriteUser}
              >
                <option value="active">正常</option>
                <option value="suspended">停用</option>
                <option value="banned">封禁</option>
              </select>
            </FormField>
            <FormField label="套餐档位" htmlFor="override-plan" hint="留空表示不覆盖（默认 free）">
              <select
                id="override-plan"
                className="input"
                value={values.planTier}
                onChange={(event) => setValue('planTier', event.target.value)}
                disabled={!canWriteUser}
              >
                <option value="">（不覆盖）</option>
                {planOptions.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name}（{plan.id}）
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="日配额覆盖" htmlFor="override-daily" error={fieldErrors.dailyQuota} hint="留空 = 回落 GW_DAILY_QUOTA">
              <input
                id="override-daily"
                className="input"
                inputMode="numeric"
                value={values.dailyQuota}
                onChange={(event) => setValue('dailyQuota', event.target.value)}
                placeholder="例如 8000"
                disabled={!canWriteUser}
              />
            </FormField>
            <FormField label="图片日配额覆盖" htmlFor="override-image" error={fieldErrors.imageQuota}>
              <input
                id="override-image"
                className="input"
                inputMode="numeric"
                value={values.imageQuota}
                onChange={(event) => setValue('imageQuota', event.target.value)}
                placeholder="留空 = 默认"
                disabled={!canWriteUser}
              />
            </FormField>
            <FormField label="Web 日配额覆盖" htmlFor="override-web" error={fieldErrors.webQuota}>
              <input
                id="override-web"
                className="input"
                inputMode="numeric"
                value={values.webQuota}
                onChange={(event) => setValue('webQuota', event.target.value)}
                placeholder="留空 = 默认"
                disabled={!canWriteUser}
              />
            </FormField>
            <FormField label="有效期" htmlFor="override-expires" hint="留空 = 长期；过期后整条 override 失效">
              <input
                id="override-expires"
                className="input"
                type="datetime-local"
                value={values.expiresAt}
                onChange={(event) => setValue('expiresAt', event.target.value)}
                disabled={!canWriteUser}
              />
            </FormField>
            <FormField label="操作备注" htmlFor="override-note" className="form-span" hint="≤1000 字符；会写入 override.note 与审计">
              <textarea
                id="override-note"
                className="input textarea"
                rows={3}
                value={values.note}
                maxLength={1000}
                onChange={(event) => setValue('note', event.target.value)}
                placeholder="例如：大客户临时提额 / 风控人工停用"
                disabled={!canWriteUser}
              />
            </FormField>

            {saveError ? (
              <div className="inline-error form-span" role="alert">
                {formatError(saveError)}
              </div>
            ) : null}

            <div className="form-actions form-span">
              <Button
                type="submit"
                variant={values.status === 'active' ? 'primary' : 'danger'}
                loading={saving}
                disabled={!canWriteUser}
                title={canWriteUser ? undefined : '当前角色无 users:write 权限'}
              >
                {values.status === 'active' ? '保存 Override' : '保存并执行处置'}
              </Button>
              <span className="muted small">
                {loadedUserId ? `目标：${loadedUserId}` : '请先加载用户'}
                {values.status !== 'active' ? ' · 保存前需二次确认' : ''}
              </span>
            </div>
          </form>
        ) : (
          <EmptyState title="尚未加载用户" description="输入 userId 并点击「加载用户」以查看/编辑 override；不存在时可预置处置。" icon="users" />
        )}

        {saveResult ? (
          <div className={`save-result ${saveResult.user_exists ? '' : 'save-result-risk'}`}>
            <div className="save-result-head">
              <Badge tone={saveResult.user_exists ? 'success' : 'danger'} dot>
                user_exists: {String(saveResult.user_exists)}
              </Badge>
              <strong>Override 已保存</strong>
            </div>
            {!saveResult.user_exists ? (
              <p>
                <strong>拼写风险：</strong>接口返回 <code>user_exists: false</code>，该 userId 没有任何历史记录。
                该处置已写入 user_overrides；如为拼写错误，请及时用正确 userId 重新设置并清理此记录。
              </p>
            ) : null}
            <dl className="kv-list">
              <div>
                <dt>状态</dt>
                <dd>{USER_STATUS_LABELS[saveResult.override.status]}</dd>
              </div>
              <div>
                <dt>套餐</dt>
                <dd>{saveResult.override.plan_tier ?? '—'}</dd>
              </div>
              <div>
                <dt>日配额</dt>
                <dd>{saveResult.override.daily_quota_override ?? '回落默认'}</dd>
              </div>
              <div>
                <dt>有效期</dt>
                <dd>{saveResult.override.expires_at ? formatDateTime(saveResult.override.expires_at) : '长期'}</dd>
              </div>
              <div>
                <dt>备注</dt>
                <dd>{saveResult.override.note ?? '—'}</dd>
              </div>
              <div>
                <dt>更新时间</dt>
                <dd>{formatDateTime(saveResult.override.updated_at)}</dd>
              </div>
            </dl>
          </div>
        ) : null}
      </Card>

      {planModal ? (
        <PlanFormModal
          key={`${planModal.mode}-${planModal.plan?.id ?? 'new'}`}
          mode={planModal.mode}
          plan={planModal.plan}
          onClose={() => setPlanModal(null)}
          onSaved={() => {
            setPlanModal(null);
            plans.reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        title={values.status === 'banned' ? '确认封禁该用户？' : '确认停用该用户？'}
        description={
          <>
            将对 <strong>{loadedUserId}</strong> 执行「{USER_STATUS_LABELS[values.status]}」处置。
            该操作会立即影响门禁（lic.evaluate），并写入审计。可在二次确认中补充操作原因；
            若留空则使用表单备注。
          </>
        }
        confirmLabel={values.status === 'banned' ? '执行封禁' : '执行停用'}
        noteMode="required"
        noteLabel="操作原因"
        notePlaceholder="必填：例如 风控人工停用 / 用户违规"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async (note) => {
          await performSave(note);
        }}
      />
    </div>
  );
}

function PlansCard({
  plans,
  canWrite,
  onEdit,
  onReload,
}: {
  plans: Plan[];
  canWrite: boolean;
  onEdit: (plan: Plan) => void;
  onReload: () => void;
}) {
  return (
    <Card
      title="套餐目录"
      description="默认 free / pro / team；价格单位为美分。daily_requests 仅为目录元数据。"
      actions={
        <Button size="sm" variant="ghost" icon="refresh" onClick={onReload}>
          刷新
        </Button>
      }
    >
      {plans.length === 0 ? (
        <EmptyState title="暂无套餐" description="创建第一个套餐后即可在 override 中选择。" icon="plans" />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>ID / 名称</th>
                <th>日请求</th>
                <th>月 Token</th>
                <th>图片 / Web 配额</th>
                <th>价格</th>
                <th>状态</th>
                <th>更新时间</th>
                <th className="align-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => (
                <tr key={plan.id}>
                  <td>
                    <div className="cell-stack">
                      <strong>{plan.name}</strong>
                      <code>{plan.id}</code>
                    </div>
                  </td>
                  <td>{formatInt(plan.daily_requests)}</td>
                  <td>{formatInt(plan.monthly_tokens)}</td>
                  <td>
                    {formatInt(plan.image_daily_quota)} / {formatInt(plan.web_daily_quota)}
                  </td>
                  <td>{formatPriceCents(plan.price_cents)}</td>
                  <td>
                    <Badge tone={plan.enabled ? 'success' : 'neutral'} dot>
                      {plan.enabled ? '启用' : '停用'}
                    </Badge>
                  </td>
                  <td>{formatDateTime(plan.updated_at)}</td>
                  <td className="align-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="edit"
                      disabled={!canWrite}
                      title={canWrite ? '编辑套餐' : '当前角色无 plans:write 权限'}
                      onClick={() => onEdit(plan)}
                    >
                      编辑
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
