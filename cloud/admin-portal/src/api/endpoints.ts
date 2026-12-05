// 管理端端点封装：路径/查询参数/请求体严格按 API_CONTRACT.md。
import { apiRequest, buildQuery, type FetchImpl } from './client';
import type {
  AdminResponse,
  AdminsResponse,
  AdminUser,
  AlertRuleInput,
  AlertRuleResponse,
  AlertRulesResponse,
  AuditLogsQuery,
  AuditLogsResponse,
  CreateAdminInput,
  CreateAdminResponse,
  CreateFeedbackInput,
  CreatePlanInput,
  DashboardOverview,
  FeedbackListResponse,
  FeedbackQuery,
  FeedbackResponse,
  HealthResponse,
  MeResponse,
  ModelPolicyInput,
  ModelPolicyResponse,
  ModelsResponse,
  PageQuery,
  Plan,
  PlansResponse,
  ProviderHealthResponse,
  TelemetryQuery,
  TelemetrySummaryResponse,
  TracesQuery,
  TracesResponse,
  TraceDetailResponse,
  TriggeredAlertsResponse,
  UpdateAdminInput,
  UpdateFeedbackInput,
  UpdatePlanInput,
  UsageAnalyticsResponse,
  UsageQuery,
  UserDetail,
  UserOverrideInput,
  UserOverrideResponse,
  UsersQuery,
  UsersResponse,
  RevokeSessionsResponse,
} from './types';

/** 登录页显式令牌校验；401 不触发全局登出（因为尚未建立会话）。 */
export function verifyAdminToken(token: string, fetchImpl?: FetchImpl): Promise<MeResponse> {
  return apiRequest<MeResponse>('/admin/v1/me', {
    token,
    handleUnauthorized: false,
    timeoutMs: 12_000,
    fetchImpl,
  });
}

/** 已登录会话刷新/启动恢复。 */
export function getMe(fetchImpl?: FetchImpl): Promise<MeResponse> {
  return apiRequest<MeResponse>('/admin/v1/me', { fetchImpl });
}

export function getHealth(fetchImpl?: FetchImpl): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/health', {
    token: null,
    handleUnauthorized: false,
    timeoutMs: 6_000,
    fetchImpl,
  });
}

export function getDashboardOverview(): Promise<DashboardOverview> {
  return apiRequest<DashboardOverview>('/admin/v1/dashboard/overview');
}

export function getUsers(query: UsersQuery = {}): Promise<UsersResponse> {
  return apiRequest<UsersResponse>(`/admin/v1/users${buildQuery({ ...query })}`);
}

export function getUser(userId: string): Promise<UserDetail> {
  return apiRequest<UserDetail>(`/admin/v1/users/${encodeURIComponent(userId)}`);
}

export function revokeUserSessions(userId: string, reason?: string): Promise<RevokeSessionsResponse> {
  return apiRequest<RevokeSessionsResponse>(
    `/admin/v1/users/${encodeURIComponent(userId)}/revoke-sessions`,
    { method: 'POST', body: reason ? { reason } : {} },
  );
}

export function updateUserOverride(
  userId: string,
  input: UserOverrideInput,
): Promise<UserOverrideResponse> {
  return apiRequest<UserOverrideResponse>(
    `/admin/v1/users/${encodeURIComponent(userId)}/override`,
    { method: 'PUT', body: input },
  );
}

export function getPlans(): Promise<PlansResponse> {
  return apiRequest<PlansResponse>('/admin/v1/plans');
}

export function createPlan(input: CreatePlanInput): Promise<{ plan: Plan }> {
  return apiRequest<{ plan: Plan }>('/admin/v1/plans', { method: 'POST', body: input });
}

export function updatePlan(planId: string, input: UpdatePlanInput): Promise<{ plan: Plan }> {
  return apiRequest<{ plan: Plan }>(`/admin/v1/plans/${encodeURIComponent(planId)}`, {
    method: 'PUT',
    body: input,
  });
}

export function getModels(): Promise<ModelsResponse> {
  return apiRequest<ModelsResponse>('/admin/v1/models');
}

export function updateModelPolicy(modelId: string, input: ModelPolicyInput): Promise<ModelPolicyResponse> {
  return apiRequest<ModelPolicyResponse>(
    `/admin/v1/models/${encodeURIComponent(modelId)}/policy`,
    { method: 'PUT', body: input },
  );
}

export function probeProviderHealth(
  provider: string,
  model?: string,
): Promise<ProviderHealthResponse> {
  return apiRequest<ProviderHealthResponse>(
    `/admin/v1/providers/${encodeURIComponent(provider)}/health-check`,
    {
      method: 'POST',
      body: model ? { model } : {},
      // 契约：探测超时约 12s；前端留出余量。
      timeoutMs: 25_000,
    },
  );
}

export function getTraces(query: TracesQuery = {}): Promise<TracesResponse> {
  return apiRequest<TracesResponse>(`/admin/v1/traces${buildQuery({ ...query })}`);
}

export function getTrace(requestId: string): Promise<TraceDetailResponse> {
  return apiRequest<TraceDetailResponse>(`/admin/v1/traces/${encodeURIComponent(requestId)}`);
}

export function getUsageAnalytics(query: UsageQuery = {}): Promise<UsageAnalyticsResponse> {
  return apiRequest<UsageAnalyticsResponse>(`/admin/v1/usage/analytics${buildQuery({ ...query })}`);
}

export function getAlertRules(): Promise<AlertRulesResponse> {
  return apiRequest<AlertRulesResponse>('/admin/v1/alerts/rules');
}

export function createAlertRule(input: AlertRuleInput): Promise<AlertRuleResponse> {
  return apiRequest<AlertRuleResponse>('/admin/v1/alerts/rules', { method: 'POST', body: input });
}

export function updateAlertRule(id: string, input: AlertRuleInput): Promise<AlertRuleResponse> {
  return apiRequest<AlertRuleResponse>(`/admin/v1/alerts/rules/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
  });
}

export function getTriggeredAlerts(): Promise<TriggeredAlertsResponse> {
  return apiRequest<TriggeredAlertsResponse>('/admin/v1/alerts/triggered');
}

export function getTelemetrySummary(query: TelemetryQuery = {}): Promise<TelemetrySummaryResponse> {
  return apiRequest<TelemetrySummaryResponse>(`/admin/v1/telemetry/summary${buildQuery({ ...query })}`);
}

export function getFeedback(query: FeedbackQuery = {}): Promise<FeedbackListResponse> {
  return apiRequest<FeedbackListResponse>(`/admin/v1/feedback${buildQuery({ ...query })}`);
}

export function createFeedback(input: CreateFeedbackInput): Promise<FeedbackResponse> {
  return apiRequest<FeedbackResponse>('/admin/v1/feedback', { method: 'POST', body: input });
}

export function updateFeedback(id: string, input: UpdateFeedbackInput): Promise<FeedbackResponse> {
  return apiRequest<FeedbackResponse>(`/admin/v1/feedback/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function getAdmins(query: PageQuery = {}): Promise<AdminsResponse> {
  return apiRequest<AdminsResponse>(`/admin/v1/admins${buildQuery({ ...query })}`);
}

export function createAdmin(input: CreateAdminInput): Promise<CreateAdminResponse> {
  return apiRequest<CreateAdminResponse>('/admin/v1/admins', { method: 'POST', body: input });
}

export function updateAdmin(id: string, input: UpdateAdminInput): Promise<AdminResponse> {
  return apiRequest<AdminResponse>(`/admin/v1/admins/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: input,
  });
}

export function getAuditLogs(query: AuditLogsQuery = {}): Promise<AuditLogsResponse> {
  return apiRequest<AuditLogsResponse>(`/admin/v1/audit-logs${buildQuery({ ...query })}`);
}

/** 契约类型再导出，便于页面消费。 */
export type { AdminUser };
