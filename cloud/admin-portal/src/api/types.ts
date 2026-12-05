// W-07 Admin Portal API 类型：与 cloud/admin-portal/API_CONTRACT.md 一一对应。
// 所有字段名保持契约原文（snake_case），禁止重命名/臆造。

export type AdminRole = 'super_admin' | 'operator' | 'support' | 'auditor';

export type Capability =
  | 'dashboard:read'
  | 'users:read'
  | 'users:write'
  | 'plans:read'
  | 'plans:write'
  | 'models:read'
  | 'models:write'
  | 'providers:probe'
  | 'traces:read'
  | 'usage:read'
  | 'alerts:read'
  | 'alerts:write'
  | 'telemetry:read'
  | 'feedback:read'
  | 'feedback:write'
  | 'admins:read'
  | 'admins:write'
  | 'audit:read';

export interface MeResponse {
  actor: {
    id: string;
    name: string;
    role: AdminRole;
    source: 'bootstrap' | 'admin_user';
  };
  capabilities: Capability[];
  roles: Array<{ role: AdminRole; capabilities: Capability[] }>;
  gateway_build: string | null;
  server_time: string;
}

export interface ApiErrorPayload {
  error: string;
  message: string;
  details?: unknown;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface LogHealth {
  files: number;
  malformed_lines: number;
  ignored_lines: number;
  partial_tail: number;
  missing_files: number;
  truncated: boolean;
}

export interface TraceLogHealth extends LogHealth {
  lines: number;
  parsed: number;
}

export interface TokenTotals {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
}

export interface TrendHourPoint {
  hour: string;
  calls: number;
  tokens: number;
}

export interface TrendDayPoint {
  date: string;
  calls: number;
  tokens: number;
}

export interface CostModel {
  model: string;
  provider: string;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_usd: number;
  priced: boolean;
}

export interface CostSummary {
  currency: string;
  estimated_24h_usd: number;
  estimated_7d_usd: number;
  pricing_version: string;
  pricing_note: string;
  by_model_7d: CostModel[];
}

export interface ProviderStat {
  provider: string;
  calls_24h: number;
  errors_24h: number;
  success_rate: number | null;
  avg_latency_ms: number | null;
  env_key_configured: boolean;
}

export interface DashboardOverview {
  generated_at: string;
  gateway: {
    build_hash: string | null;
    node_version: string;
    uptime_seconds: number;
    memory: { rss_mb: number; heap_used_mb: number; heap_total_mb: number };
  };
  users: { total: number; active_24h: number; active_7d: number; restricted: number; new_24h: number };
  sessions: { active: number; total: number };
  calls: {
    last_24h: number;
    last_7d: number;
    completed_24h: number;
    errors_24h: number;
    error_rate_24h: number | null;
    trend_24h: TrendHourPoint[];
    trend_7d: TrendDayPoint[];
  };
  tokens: { last_24h: TokenTotals; last_7d: TokenTotals };
  cost: CostSummary;
  providers: ProviderStat[];
  log: LogHealth;
  sources: Record<string, string>;
}

export type UserStatus = 'active' | 'suspended' | 'banned';

export interface UserListItem {
  user_id: string;
  status: UserStatus;
  plan_tier: string;
  daily_quota_limit: number;
  daily_quota_used: number;
  daily_quota_remaining: number;
  calls_today: number;
  tokens_today: number;
  calls_24h: number;
  calls_7d: number;
  tokens_7d: number;
  last_used_at: string | null;
  active_sessions: number;
  byok_provider_count: number;
  override_active: boolean;
  override_expires_at: string | null;
}

export type UsersResponse = Paginated<UserListItem>;

export interface UserUsageSummary {
  total_calls: number;
  calls_today: number;
  calls_7d: number;
  calls_30d: number;
  tokens_7d: number;
  tokens_30d: number;
  prompt_tokens_7d: number;
  completion_tokens_7d: number;
  cache_read_tokens_7d: number;
  reasoning_tokens_7d: number;
  first_seen_at: string | null;
  last_seen_at: string | null;
}

export interface UserModelUsage {
  provider: string | null;
  model: string | null;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cache_read_tokens: number;
  reasoning_tokens: number;
  last_used_at: string | null;
}

export interface UserSessionItem {
  session_id: string;
  expires_at: string | null;
}

export interface UserByokProvider {
  provider: string;
  updated_at: string | null;
}

export interface UserOverride {
  user_id: string;
  status: UserStatus;
  plan_tier: string | null;
  daily_quota_override: number | null;
  image_daily_quota_override: number | null;
  web_daily_quota_override: number | null;
  expires_at: string | null;
  note: string | null;
  updated_at: string | null;
}

export interface UserRecentError {
  request_id: string;
  turn_id: string | null;
  provider: string | null;
  model: string | null;
  status: string;
  started_at: string | null;
  elapsed_ms: number | null;
  error_code: string | null;
  upstream_status: number | null;
  reason_code: string | null;
}

export interface UserDetail {
  user_id: string;
  status: UserStatus;
  plan_tier: string;
  daily_quota: { limit: number; used_today: number; remaining: number };
  usage: UserUsageSummary;
  by_model_last_7d: UserModelUsage[];
  sessions: { active: number; items: UserSessionItem[] };
  byok: { count: number; providers: UserByokProvider[] };
  override: { effective: boolean; effective_status: UserStatus | null; raw: UserOverride | null };
  recent_errors: UserRecentError[];
}

export interface RevokeSessionsResponse {
  ok: boolean;
  user_id: string;
  revoked: number;
}

export interface UserOverrideInput {
  status?: UserStatus;
  plan_tier?: string | null;
  daily_quota_override?: number | null;
  image_daily_quota_override?: number | null;
  web_daily_quota_override?: number | null;
  expires_at?: string | null;
  note?: string | null;
}

export interface UserOverrideResponse {
  user_id: string;
  user_exists: boolean;
  override: UserOverride;
}

export interface Plan {
  id: string;
  name: string;
  daily_requests: number;
  monthly_tokens: number;
  image_daily_quota: number;
  web_daily_quota: number;
  price_cents: number;
  enabled: boolean;
  updated_at: string | null;
}

export interface PlansResponse {
  plans: Plan[];
}

export interface CreatePlanInput {
  id: string;
  name: string;
  daily_requests?: number;
  monthly_tokens?: number;
  image_daily_quota?: number;
  web_daily_quota?: number;
  price_cents?: number;
  enabled?: boolean;
}

export type UpdatePlanInput = Partial<Omit<CreatePlanInput, 'id'>>;

export interface ModelLimits {
  contextWindow: number;
  maxOutputTokens: number;
  maxTokensParam: string;
  roundDeadlineSecs: number;
  streamIdleDeadlineSecs: number;
}

export interface ModelCapabilities {
  tools: boolean;
  parallelTools: boolean;
  vision: boolean;
  visionSupport: string;
  pdf: boolean;
  promptCache: string;
  reasoning: string;
  requiresReasoningReplay: boolean;
  supportsStreamIncludeUsage: boolean;
}

export interface ModelItem {
  model_id: string;
  provider: string;
  label: string | null;
  source: 'preset' | 'policy_only' | string;
  driver: string | null;
  enabled: boolean;
  is_default: boolean;
  rpm_limit: number | null;
  note: string | null;
  policy_updated_at: string | null;
  env_key_configured: boolean;
  limits: ModelLimits | null;
  capabilities: ModelCapabilities | null;
}

export interface ModelsResponse {
  models: ModelItem[];
  generated_at: string;
  note: string;
}

export interface ModelPolicyInput {
  enabled?: boolean;
  is_default?: boolean;
  rpm_limit?: number | null;
  note?: string | null;
}

export interface ModelPolicyResponse {
  model: ModelItem;
}

export interface ProviderHealthResponse {
  provider: string;
  reachable: boolean;
  model: string | null;
  latency_ms: number | null;
  error_code: string | null;
  message?: string | null;
  env_key_configured: boolean;
  checked_at: string;
}

export interface TraceUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  reasoning_tokens?: number;
}

export interface TraceItem {
  request_id: string;
  turn_id: string | null;
  model_call_round: string | null;
  user_id: string | null;
  provider: string | null;
  model: string | null;
  status: string;
  is_error: boolean;
  started_at: string | null;
  finished_at: string | null;
  elapsed_ms: number | null;
  phase_count: number;
  key_source: string | null;
  message_count: number | null;
  tool_count: number | null;
  requested_max_tokens: number | null;
  usage: TraceUsage | null;
  completion_observed: boolean | null;
  stop_reason: string | null;
  content_chunk_count: number | null;
  text_utf8_bytes: number | null;
  text_sha256: string | null;
  error_code: string | null;
  upstream_status: number | null;
  reason_code: string | null;
}

export interface TraceFilters {
  user_id: string | null;
  turn_id: string | null;
  request_id: string | null;
  provider: string | null;
  status: string | null;
  since: string | null;
  until: string | null;
}

export interface TracesResponse extends Paginated<TraceItem> {
  filters: TraceFilters;
  log: TraceLogHealth;
}

export interface TracePhase {
  phase: string | null;
  ts: string | null;
  elapsed_ms: number | null;
  delta_ms: number | null;
  detail: Record<string, unknown>;
}

export interface TraceDetailResponse {
  trace: TraceItem | null;
  phases: TracePhase[];
  log: {
    malformed_lines: number;
    ignored_lines: number;
    partial_tail: number;
    truncated: boolean;
  };
}

export interface UsageTotals extends TokenTotals {
  calls: number;
  gateway_calls: number;
  gateway_errors: number;
}

export interface DailyUsage extends TokenTotals {
  date: string;
  calls: number;
}

export interface ProviderUsage extends TokenTotals {
  provider: string;
  calls: number;
  gateway_calls: number;
  gateway_errors: number;
  success_rate: number | null;
  avg_latency_ms: number | null;
}

export interface ModelUsage extends TokenTotals {
  model: string;
  provider: string;
  calls: number;
  estimated_usd: number;
}

export interface UsageAnalyticsResponse {
  range: { from: string; to: string };
  filters: { user_id: string | null; provider: string | null };
  totals: UsageTotals;
  daily: DailyUsage[];
  by_provider: ProviderUsage[];
  by_model: ModelUsage[];
  cost: {
    currency: string;
    estimated_usd: number;
    pricing_version: string;
    pricing_note: string;
  };
  log: {
    malformed_lines: number;
    ignored_lines: number;
    partial_tail: number;
    truncated: boolean;
  };
  sources: Record<string, string>;
}

export type AlertMetric = 'error_rate' | 'avg_latency_ms' | 'request_count' | 'token_usage';

export interface AlertRule {
  id: string;
  name: string;
  metric: AlertMetric;
  threshold: number;
  window_minutes: number;
  enabled: boolean;
  updated_at: string | null;
}

export interface AlertRulesResponse {
  rules: AlertRule[];
}

export interface AlertRuleInput {
  name?: string;
  metric?: AlertMetric;
  threshold?: number;
  window_minutes?: number;
  enabled?: boolean;
}

export interface AlertRuleResponse {
  rule: AlertRule;
}

export interface TriggeredAlert {
  rule_id: string;
  name: string;
  metric: AlertMetric;
  threshold: number;
  window_minutes: number;
  observed: number;
  triggered: boolean;
  sample_size: number;
  source: string;
  evaluated_at: string;
}

export interface TriggeredAlertsResponse {
  generated_at: string;
  evaluated_count: number;
  triggered_count: number;
  results: TriggeredAlert[];
  note: string;
}

export interface TelemetrySummaryResponse {
  range: { from: string; to: string };
  filters: { event_type: string; platform: string; app_version: string; user_id: string };
  totals: {
    events: number;
    error_events: number;
    error_rate: number | null;
    avg_duration_ms: number | null;
  };
  by_event_type: Array<{ event_type: string; events: number; error_events: number }>;
  by_platform: Array<{ platform: string; events: number }>;
  by_app_version: Array<{ app_version: string; events: number }>;
  recent_errors: Array<{
    ts: string;
    user_id: string | null;
    event_type: string;
    app_version: string | null;
    platform: string | null;
    duration_ms: number | null;
    error_code: string | null;
  }>;
}

export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export interface FeedbackTicket {
  id: string;
  ts: string;
  user_id: string | null;
  category: string;
  title: string;
  status: FeedbackStatus;
  assignee: string | null;
  note: string | null;
  updated_at: string | null;
}

export type FeedbackListResponse = Paginated<FeedbackTicket>;

export interface CreateFeedbackInput {
  category: string;
  title: string;
  user_id?: string;
  note?: string;
  assignee?: string;
  status?: FeedbackStatus;
}

export interface UpdateFeedbackInput {
  status?: FeedbackStatus;
  assignee?: string | null;
  note?: string | null;
  category?: string;
  title?: string;
}

export interface FeedbackResponse {
  ticket: FeedbackTicket;
}

export interface AdminUser {
  id: string;
  name: string;
  role: AdminRole;
  status: 'active' | 'disabled';
  created_at: string | null;
  updated_at: string | null;
}

export type AdminsResponse = Paginated<AdminUser>;

export interface CreateAdminInput {
  name: string;
  role: AdminRole;
  token: string;
  status?: 'active' | 'disabled';
}

export interface CreateAdminResponse {
  admin: AdminUser;
  token_notice: string;
}

export interface UpdateAdminInput {
  name?: string;
  role?: AdminRole;
  status?: 'active' | 'disabled';
  token?: string;
}

export interface AdminResponse {
  admin: AdminUser;
}

export interface AuditLogEntry {
  id: number;
  ts: string;
  actor_id: string;
  actor_role: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown> | null;
}

export interface AuditLogsResponse extends Paginated<AuditLogEntry> {
  filters: {
    actor_id: string | null;
    action: string | null;
    target_type: string | null;
    target_id: string | null;
    from: string | null;
    to: string | null;
  };
}

export interface HealthResponse {
  ok: boolean;
  dev: boolean;
  providers: string[];
  gatewayBuild: string;
}

export interface UsersQuery {
  page?: number;
  page_size?: number;
  search?: string;
  status?: UserStatus | '';
  plan?: string;
}

export interface TracesQuery {
  page?: number;
  page_size?: number;
  user_id?: string;
  turn_id?: string;
  request_id?: string;
  provider?: string;
  status?: string;
  since?: string;
  until?: string;
}

export interface UsageQuery {
  from?: string;
  to?: string;
  user_id?: string;
  provider?: string;
}

export interface TelemetryQuery {
  from?: string;
  to?: string;
  event_type?: string;
  platform?: string;
  app_version?: string;
  user_id?: string;
}

export interface FeedbackQuery {
  page?: number;
  page_size?: number;
  status?: FeedbackStatus | '';
  category?: string;
  user_id?: string;
}

export interface AuditLogsQuery {
  page?: number;
  page_size?: number;
  actor_id?: string;
  action?: string;
  target_type?: string;
  target_id?: string;
  from?: string;
  to?: string;
}

export interface PageQuery {
  page?: number;
  page_size?: number;
}
