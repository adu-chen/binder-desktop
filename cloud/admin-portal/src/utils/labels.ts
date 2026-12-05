import type { AlertMetric, FeedbackStatus, TraceItem, UserStatus } from '../api/types';
import { formatMs, formatPercent, formatUsd } from './format';

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  active: '正常',
  suspended: '停用',
  banned: '封禁',
};

export const USER_STATUS_TONES: Record<UserStatus, 'success' | 'warning' | 'danger'> = {
  active: 'success',
  suspended: 'warning',
  banned: 'danger',
};

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
};

export const FEEDBACK_STATUS_TONES: Record<FeedbackStatus, 'danger' | 'warning' | 'success' | 'neutral'> = {
  open: 'danger',
  in_progress: 'warning',
  resolved: 'success',
  closed: 'neutral',
};

export const ALERT_METRIC_LABELS: Record<AlertMetric, string> = {
  error_rate: '错误率',
  avg_latency_ms: '平均延迟',
  request_count: '请求数',
  token_usage: 'Token 用量',
};

export const TRACE_STATUS_LABELS: Record<string, string> = {
  ok: '成功',
  in_progress: '进行中',
  upstream_http_error: '上游 HTTP 错误',
  upstream_protocol_error: '协议错误',
  upstream_stream_error: '流错误',
  upstream_error: '上游错误',
  upstream_cancelled: '已取消',
  client_disconnected: '客户端断开',
  incomplete_stream: '流不完整',
};

export function traceStatusLabel(status: string): string {
  return TRACE_STATUS_LABELS[status] ?? status;
}

export function traceStatusTone(status: string): 'success' | 'danger' | 'warning' | 'neutral' {
  if (status === 'ok') return 'success';
  if (status === 'in_progress') return 'warning';
  return 'danger';
}

export function traceTitle(item: TraceItem): string {
  return `${item.provider ?? 'unknown'} / ${item.model ?? 'unknown'}`;
}

export function formatMetricValue(metric: AlertMetric, value: number | null | undefined): string {
  if (metric === 'error_rate') return formatPercent(value);
  if (metric === 'avg_latency_ms') return formatMs(value);
  if (metric === 'token_usage') return new Intl.NumberFormat('zh-CN').format(value ?? 0);
  return new Intl.NumberFormat('zh-CN').format(value ?? 0);
}

export function formatAlertThreshold(metric: AlertMetric, threshold: number): string {
  if (metric === 'error_rate') return formatPercent(threshold);
  if (metric === 'avg_latency_ms') return formatMs(threshold);
  return new Intl.NumberFormat('zh-CN').format(threshold);
}

export function formatCostUsd(value: number | null | undefined): string {
  return formatUsd(value);
}
