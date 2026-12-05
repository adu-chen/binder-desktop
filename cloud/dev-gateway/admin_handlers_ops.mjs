// ADMIN-OPS 模块（W-07 管理端第一阶段）：运营驾驶舱 / 用户与会话 / 套餐与配额 / 模型目录与路由。
// 只返回脱敏运营数据：不含请求/响应正文（REQ-GW-006），不含 BYOK envelope 或任何明文密钥。

import { PROVIDERS, probeByokConnection } from './providers.mjs';
import { MODEL_CATALOG } from './model_catalog.mjs';
import * as repo from './admin_repo.mjs';
import { DEFAULT_DAILY_QUOTA } from './lic.mjs';
import { AdminError, isProviderEnvKeyConfigured, isoNow, optionalBoolean, optionalEnum, optionalIso, optionalInteger, optionalString, parsePagination, providerEnvKey, requiredString, stringParam, validateUserId } from './admin_http.mjs';
import { filterSummaries, loadTraceIndex } from './admin_traces.mjs';

const DAY_MS = 24 * 3600 * 1000;

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function MB(bytes) {
  return round(bytes / (1024 * 1024), 1);
}

function hourKey(iso) {
  return `${iso.slice(0, 13)}:00:00.000Z`;
}

function hourlyBuckets(now, count) {
  const base = new Date(now);
  base.setUTCMinutes(0, 0, 0);
  const buckets = new Map();
  for (let i = count - 1; i >= 0; i--) {
    const key = new Date(base.getTime() - i * 3600 * 1000).toISOString().slice(0, 13) + ':00:00.000Z';
    buckets.set(key, { hour: key, calls: 0, tokens: 0 });
  }
  return buckets;
}

function dailyBuckets(now, count) {
  const today = new Date(now);
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const buckets = new Map();
  for (let i = count - 1; i >= 0; i--) {
    const key = new Date(base - i * DAY_MS).toISOString().slice(0, 10);
    buckets.set(key, { date: key, calls: 0, tokens: 0 });
  }
  return buckets;
}

function emptyTokenSum() {
  return {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    reasoning_tokens: 0,
  };
}

function tokenSumFromRow(row) {
  return {
    prompt_tokens: row?.prompt_tokens ?? 0,
    completion_tokens: row?.completion_tokens ?? 0,
    total_tokens: row?.total_tokens ?? 0,
    cache_read_tokens: row?.cache_read_tokens ?? 0,
    cache_write_tokens: row?.cache_write_tokens ?? 0,
    reasoning_tokens: row?.reasoning_tokens ?? 0,
  };
}

// ── 1. 运营驾驶舱 ────────────────────────────────────────────────────────────

export async function getDashboardOverview(ctx) {
  const now = ctx.now;
  const nowIso = isoNow(now);
  const since24h = new Date(now - DAY_MS).toISOString();
  const since7d = new Date(now - 7 * DAY_MS).toISOString();

  const { summaries, stats } = await loadTraceIndex(ctx.options.logPaths);
  const in24h = summaries.filter((item) => item.started_at && item.started_at >= since24h);
  const in7d = summaries.filter((item) => item.started_at && item.started_at >= since7d);

  const trend24h = hourlyBuckets(now, 24);
  for (const item of in24h) {
    const bucket = trend24h.get(hourKey(item.started_at));
    if (!bucket) continue;
    bucket.calls += 1;
    bucket.tokens += item.usage?.total_tokens ?? 0;
  }
  const trend7d = dailyBuckets(now, 7);
  for (const item of in7d) {
    const bucket = trend7d.get(String(item.started_at).slice(0, 10));
    if (!bucket) continue;
    bucket.calls += 1;
    bucket.tokens += item.usage?.total_tokens ?? 0;
  }

  const completed24h = in24h.filter((item) => item.status !== 'in_progress');
  const errors24h = completed24h.filter((item) => item.is_error);

  const providers = new Map();
  for (const name of Object.keys(PROVIDERS)) {
    providers.set(name, {
      provider: name,
      calls_24h: 0,
      errors_24h: 0,
      completed_24h: 0,
      latency_sum: 0,
      latency_samples: 0,
    });
  }
  for (const item of in24h) {
    const name = item.provider ?? 'unknown';
    if (!providers.has(name)) {
      providers.set(name, {
        provider: name,
        calls_24h: 0,
        errors_24h: 0,
        completed_24h: 0,
        latency_sum: 0,
        latency_samples: 0,
      });
    }
    const bucket = providers.get(name);
    bucket.calls_24h += 1;
    if (item.status === 'in_progress') continue;
    bucket.completed_24h += 1;
    if (item.is_error) bucket.errors_24h += 1;
    if (Number.isFinite(item.elapsed_ms)) {
      bucket.latency_sum += item.elapsed_ms;
      bucket.latency_samples += 1;
    }
  }

  const usage24 = repo.sumUsageBetween({ from: since24h, to: nowIso });
  const usage7d = repo.sumUsageBetween({ from: since7d, to: nowIso });
  const cost24 = repo.estimateCost(repo.usageByModelBetween({ from: since24h, to: nowIso }));
  const cost7d = repo.estimateCost(repo.usageByModelBetween({ from: since7d, to: nowIso }));
  const memory = process.memoryUsage();

  return {
    status: 200,
    body: {
      generated_at: nowIso,
      gateway: {
        build_hash: ctx.options.gatewayBuild,
        node_version: process.version,
        uptime_seconds: Math.round(process.uptime()),
        memory: {
          rss_mb: MB(memory.rss),
          heap_used_mb: MB(memory.heapUsed),
          heap_total_mb: MB(memory.heapTotal),
        },
      },
      users: repo.dashboardUserStats({ now }),
      sessions: repo.dashboardSessionStats({ now }),
      calls: {
        last_24h: in24h.length,
        last_7d: in7d.length,
        completed_24h: completed24h.length,
        errors_24h: errors24h.length,
        error_rate_24h: completed24h.length ? round(errors24h.length / completed24h.length) : null,
        trend_24h: [...trend24h.values()],
        trend_7d: [...trend7d.values()],
      },
      tokens: {
        last_24h: tokenSumFromRow(usage24) ?? emptyTokenSum(),
        last_7d: tokenSumFromRow(usage7d) ?? emptyTokenSum(),
      },
      cost: {
        currency: 'USD',
        estimated_24h_usd: cost24.estimated_usd,
        estimated_7d_usd: cost7d.estimated_usd,
        pricing_version: cost7d.pricing_version,
        pricing_note: cost7d.pricing_note,
        by_model_7d: cost7d.by_model,
      },
      providers: [...providers.values()].map((bucket) => ({
        provider: bucket.provider,
        calls_24h: bucket.calls_24h,
        errors_24h: bucket.errors_24h,
        success_rate: bucket.completed_24h
          ? round((bucket.completed_24h - bucket.errors_24h) / bucket.completed_24h)
          : null,
        avg_latency_ms: bucket.latency_samples
          ? Math.round(bucket.latency_sum / bucket.latency_samples)
          : null,
        env_key_configured: isProviderEnvKeyConfigured(bucket.provider, ctx.options.env),
      })),
      log: {
        files: stats.files.length,
        malformed_lines: stats.malformed_lines,
        ignored_lines: stats.ignored_lines,
        partial_tail: stats.partial_tail,
        missing_files: stats.missing_files,
        truncated: stats.truncated,
      },
      sources: {
        calls_and_latency: 'gateway.log（含 BYOK/请求自带密钥调用）',
        tokens_and_cost: 'usage 表（仅平台密钥计量；BYOK 透传不计入）+ 静态估算价目',
        users: 'usage / sessions / byok_keys / user_overrides 派生',
      },
    },
  };
}

// ── 2. 用户与会话 ────────────────────────────────────────────────────────────

const USER_STATUSES = ['active', 'suspended', 'banned'];

export async function getUsers(ctx) {
  const { page, pageSize } = parsePagination(ctx.searchParams);
  const search = stringParam(ctx.searchParams, 'search', { maxLength: 200 });
  const status = stringParam(ctx.searchParams, 'status', { maxLength: 32 });
  if (status && !USER_STATUSES.includes(status)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `status 必须是 ${USER_STATUSES.join('|')}`, {
      field: 'status',
    });
  }
  const plan = stringParam(ctx.searchParams, 'plan', { maxLength: 32 });
  return {
    status: 200,
    body: repo.listUsers({
      page,
      pageSize,
      search,
      status,
      plan,
      fallbackDailyQuota: DEFAULT_DAILY_QUOTA,
      now: ctx.now,
    }),
  };
}

export async function getUserDetail(ctx) {
  const userId = validateUserId(ctx.params.userId);
  if (!repo.userExists(userId)) {
    throw new AdminError(404, 'GW_ADMIN_USER_NOT_FOUND', '用户不存在', { user_id: userId });
  }
  const now = ctx.now;
  const rawOverride = repo.getUserOverride(userId);
  const effectiveOverride = repo.getEffectiveUserOverride(userId, now);
  const usage = repo.getUserUsageSummary(userId, { now });
  const sessions = repo.listUserSessions(userId, { now });
  const byok = repo.listUserByokProviders(userId);
  const byModel = repo.getUserUsageByModel(userId, { now, days: 7 });
  const dailyLimit = Number.isSafeInteger(effectiveOverride?.daily_quota_override)
    ? effectiveOverride.daily_quota_override
    : DEFAULT_DAILY_QUOTA;

  const since7d = new Date(now - 7 * DAY_MS).toISOString();
  const { summaries } = await loadTraceIndex(ctx.options.logPaths);
  const recentErrors = filterSummaries(summaries, { userId, since: since7d, status: 'error' })
    .slice(0, 20)
    .map((item) => ({
      request_id: item.request_id,
      turn_id: item.turn_id,
      provider: item.provider,
      model: item.model,
      status: item.status,
      started_at: item.started_at,
      elapsed_ms: item.elapsed_ms,
      error_code: item.error_code,
      upstream_status: item.upstream_status,
      reason_code: item.reason_code,
    }));

  return {
    status: 200,
    body: {
      user_id: userId,
      status: effectiveOverride?.status ?? 'active',
      plan_tier: effectiveOverride?.plan_tier ?? 'free',
      daily_quota: {
        limit: dailyLimit,
        used_today: usage.calls_today,
        remaining: Math.max(0, dailyLimit - usage.calls_today),
      },
      usage,
      by_model_last_7d: byModel,
      sessions: { active: sessions.length, items: sessions },
      byok: { count: byok.length, providers: byok },
      override: {
        effective: Boolean(effectiveOverride),
        raw: repo.mapOverride(rawOverride),
        effective_status: effectiveOverride?.status ?? null,
      },
      recent_errors: recentErrors,
    },
  };
}

export async function revokeUserSessions(ctx) {
  const userId = validateUserId(ctx.params.userId);
  if (!repo.userExists(userId)) {
    throw new AdminError(404, 'GW_ADMIN_USER_NOT_FOUND', '用户不存在', { user_id: userId });
  }
  const reason = optionalString(ctx.body, 'reason', { maxLength: 200 }) ?? null;
  const revoked = repo.revokeUserSessions(userId);
  return {
    status: 200,
    body: { ok: true, user_id: userId, revoked },
    audit: {
      action: 'users.revoke_sessions',
      target_type: 'user',
      target_id: userId,
      detail: { revoked, reason },
    },
  };
}

// ── 3. 订阅、套餐与配额 ──────────────────────────────────────────────────────

const PLAN_NUMBER_FIELDS = [
  ['daily_requests', 'dailyRequests', { min: 0, max: 100_000_000 }],
  ['monthly_tokens', 'monthlyTokens', { min: 0, max: 10_000_000_000 }],
  ['image_daily_quota', 'imageDailyQuota', { min: 0, max: 10_000_000 }],
  ['web_daily_quota', 'webDailyQuota', { min: 0, max: 10_000_000 }],
  ['price_cents', 'priceCents', { min: 0, max: 100_000_000 }],
];

function readPlanPayload(body, { partial }) {
  const payload = {};
  const name = partial ? optionalString(body, 'name', { min: 1, max: 64 }) : requiredString(body, 'name', { max: 64 });
  if (name !== undefined) payload.name = name;
  for (const [field, target, limits] of PLAN_NUMBER_FIELDS) {
    const value = optionalInteger(body, field, { min: limits.min, max: limits.max });
    if (value !== undefined) payload[target] = value;
  }
  const enabled = optionalBoolean(body, 'enabled');
  if (enabled !== undefined) payload.enabled = enabled;
  return payload;
}

export function getPlans() {
  return { status: 200, body: { plans: repo.listPlans() } };
}

export function createPlan(ctx) {
  const id = requiredString(ctx.body, 'id', { min: 2, max: 32, pattern: /^[a-z0-9][a-z0-9_-]*$/ });
  if (repo.getPlan(id)) {
    throw new AdminError(409, 'GW_ADMIN_PLAN_EXISTS', '套餐已存在', { plan_id: id });
  }
  const payload = readPlanPayload(ctx.body, { partial: false });
  const plan = repo.createPlan({
    id,
    name: payload.name,
    dailyRequests: payload.dailyRequests ?? 0,
    monthlyTokens: payload.monthlyTokens ?? 0,
    imageDailyQuota: payload.imageDailyQuota ?? 0,
    webDailyQuota: payload.webDailyQuota ?? 0,
    priceCents: payload.priceCents ?? 0,
    enabled: payload.enabled ?? true,
    now: ctx.now,
  });
  return {
    status: 201,
    body: { plan },
    audit: { action: 'plans.create', target_type: 'plan', target_id: id, detail: { plan } },
  };
}

export function updatePlan(ctx) {
  const planId = requiredString(ctx.params, 'planId', { min: 1, max: 32 });
  if (!repo.getPlan(planId)) {
    throw new AdminError(404, 'GW_ADMIN_PLAN_NOT_FOUND', '套餐不存在', { plan_id: planId });
  }
  const payload = readPlanPayload(ctx.body, { partial: true });
  if (!Object.keys(payload).length) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '至少提供一个可修改字段');
  }
  const plan = repo.updatePlan(planId, payload, ctx.now);
  return {
    status: 200,
    body: { plan },
    audit: { action: 'plans.update', target_type: 'plan', target_id: planId, detail: { changes: payload } },
  };
}

const OVERRIDE_FIELDS = [
  'status',
  'plan_tier',
  'daily_quota_override',
  'image_daily_quota_override',
  'web_daily_quota_override',
  'expires_at',
  'note',
];

export function updateUserOverride(ctx) {
  const userId = validateUserId(ctx.params.userId);
  const body = ctx.body ?? {};
  if (!OVERRIDE_FIELDS.some((field) => field in body)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', `至少提供一个字段：${OVERRIDE_FIELDS.join(', ')}`);
  }
  const existing = repo.getUserOverride(userId);
  const userExisted = repo.userExists(userId);
  const status = optionalEnum(body, 'status', USER_STATUSES) ?? existing?.status ?? 'active';
  let planTier = optionalString(body, 'plan_tier', { maxLength: 32, nullable: true });
  if (planTier === undefined) planTier = existing?.plan_tier ?? null;
  if (planTier !== null && !repo.getPlan(planTier)) {
    throw new AdminError(400, 'GW_ADMIN_PLAN_UNKNOWN', 'plan_tier 不是已登记套餐', { plan_tier: planTier });
  }
  const dailyQuota = optionalInteger(body, 'daily_quota_override', {
    min: 0,
    max: 10_000_000,
    nullable: true,
  });
  const imageQuota = optionalInteger(body, 'image_daily_quota_override', {
    min: 0,
    max: 10_000_000,
    nullable: true,
  });
  const webQuota = optionalInteger(body, 'web_daily_quota_override', {
    min: 0,
    max: 10_000_000,
    nullable: true,
  });
  const expiresAt = optionalIso(body, 'expires_at', { nullable: true });
  const note = optionalString(body, 'note', { maxLength: 1000, nullable: true });

  const row = repo.upsertUserOverride({
    userId,
    status,
    planTier,
    dailyQuotaOverride: dailyQuota === undefined ? existing?.daily_quota_override ?? null : dailyQuota,
    imageDailyQuotaOverride: imageQuota === undefined
      ? existing?.image_daily_quota_override ?? null
      : imageQuota,
    webDailyQuotaOverride: webQuota === undefined ? existing?.web_daily_quota_override ?? null : webQuota,
    expiresAt: expiresAt === undefined ? existing?.expires_at ?? null : expiresAt,
    note: note === undefined ? existing?.note ?? null : note,
    now: ctx.now,
  });
  const override = repo.mapOverride(row);
  return {
    status: 200,
    body: { user_id: userId, user_exists: userExisted, override },
    audit: {
      action: 'users.override_update',
      target_type: 'user',
      target_id: userId,
      detail: {
        changes: Object.fromEntries(OVERRIDE_FIELDS.filter((field) => field in body).map((field) => [field, body[field]])),
        effective: {
          status: override.status,
          plan_tier: override.plan_tier,
          daily_quota_override: override.daily_quota_override,
          expires_at: override.expires_at,
        },
      },
    },
  };
}

// ── 4. 模型目录与路由 ────────────────────────────────────────────────────────

function mergeModelView(entry, policy, env) {
  const provider = entry?.provider ?? policy?.provider ?? null;
  return {
    model_id: entry?.model ?? policy?.model_id ?? null,
    provider,
    label: entry?.label ?? null,
    source: entry?.source ?? 'policy_only',
    driver: entry?.driver ?? null,
    enabled: policy ? policy.enabled : true,
    is_default: policy ? policy.is_default : false,
    rpm_limit: policy ? policy.rpm_limit : null,
    note: policy ? policy.note : null,
    policy_updated_at: policy ? policy.updated_at : null,
    env_key_configured: isProviderEnvKeyConfigured(provider, env),
    limits: entry?.limits ?? null,
    capabilities: entry?.capabilities ?? null,
  };
}

export function getModels(ctx) {
  const policies = new Map(repo.listModelPolicies().map((policy) => [policy.model_id, policy]));
  const models = MODEL_CATALOG.map((entry) =>
    mergeModelView(entry, policies.get(entry.model) ?? null, ctx.options.env),
  );
  const catalogIds = new Set(MODEL_CATALOG.map((entry) => entry.model));
  for (const policy of policies.values()) {
    if (!catalogIds.has(policy.model_id)) models.push(mergeModelView(null, policy, ctx.options.env));
  }
  return {
    status: 200,
    body: {
      models,
      generated_at: isoNow(ctx.now),
      note: 'model_policies 为运营控制面元数据（启停/默认/RPM/备注）；网关数据面仍由 MODEL_CATALOG + env/BYOK 就绪态决定。',
    },
  };
}

export function updateModelPolicy(ctx) {
  const modelId = requiredString(ctx.params, 'modelId', { min: 1, max: 128 });
  const entry = MODEL_CATALOG.find((item) => item.model === modelId) ?? null;
  const existing = repo.getModelPolicy(modelId);
  if (!entry && !existing) {
    throw new AdminError(404, 'GW_ADMIN_MODEL_NOT_FOUND', '模型不在 MODEL_CATALOG 且无既有策略', {
      model_id: modelId,
    });
  }
  const enabled = optionalBoolean(ctx.body, 'enabled');
  const isDefault = optionalBoolean(ctx.body, 'is_default');
  const rpmLimit = optionalInteger(ctx.body, 'rpm_limit', { min: 1, max: 1_000_000, nullable: true });
  const note = optionalString(ctx.body, 'note', { maxLength: 500, nullable: true });
  if ([enabled, isDefault, rpmLimit, note].every((value) => value === undefined)) {
    throw new AdminError(400, 'GW_ADMIN_INVALID_REQUEST', '至少提供一个字段：enabled / is_default / rpm_limit / note');
  }
  const policy = repo.upsertModelPolicy({
    modelId,
    provider: entry?.provider ?? existing.provider,
    enabled: enabled ?? existing?.enabled ?? true,
    isDefault: isDefault ?? existing?.is_default ?? false,
    rpmLimit: rpmLimit === undefined ? existing?.rpm_limit ?? null : rpmLimit,
    note: note === undefined ? existing?.note ?? null : note,
    now: ctx.now,
  });
  return {
    status: 200,
    body: { model: mergeModelView(entry, policy, ctx.options.env) },
    audit: {
      action: 'models.policy_update',
      target_type: 'model',
      target_id: modelId,
      detail: {
        provider: policy.provider,
        enabled: policy.enabled,
        is_default: policy.is_default,
        rpm_limit: policy.rpm_limit,
        note: policy.note,
      },
    },
  };
}

export async function providerHealthCheck(ctx) {
  const provider = requiredString(ctx.params, 'provider', { min: 1, max: 32 });
  if (!PROVIDERS[provider]) {
    throw new AdminError(404, 'GW_ADMIN_PROVIDER_NOT_FOUND', '未知 Provider', { provider });
  }
  const model = optionalString(ctx.body, 'model', { maxLength: 128 }) ?? undefined;
  const checkedAt = isoNow(ctx.now);
  const key = providerEnvKey(provider, ctx.options.env);
  if (!key) {
    return {
      status: 200,
      body: {
        provider,
        reachable: false,
        model: model ?? null,
        latency_ms: 0,
        error_code: 'KEY_NOT_CONFIGURED',
        env_key_configured: false,
        checked_at: checkedAt,
      },
      audit: {
        action: 'providers.health_check',
        target_type: 'provider',
        target_id: provider,
        detail: { reachable: false, error_code: 'KEY_NOT_CONFIGURED', env_key_configured: false },
      },
    };
  }
  const result = await probeByokConnection(provider, key, model, ctx.options.fetchImpl);
  return {
    status: 200,
    body: {
      provider,
      reachable: Boolean(result?.reachable),
      model: result?.model ?? model ?? null,
      latency_ms: Number.isFinite(result?.latencyMs) ? result.latencyMs : null,
      error_code: result?.errorCode ?? null,
      message: result?.message ?? null,
      env_key_configured: true,
      checked_at: checkedAt,
    },
    audit: {
      action: 'providers.health_check',
      target_type: 'provider',
      target_id: provider,
      detail: {
        reachable: Boolean(result?.reachable),
        latency_ms: Number.isFinite(result?.latencyMs) ? result.latencyMs : null,
        error_code: result?.errorCode ?? null,
        env_key_configured: true,
      },
    },
  };
}
