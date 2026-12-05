// 展示格式化工具：所有输入允许 null/undefined，统一回退为「—」，避免页面出现 NaN/Invalid Date。

const DASH = '—';

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function formatInt(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(value);
}

export function formatCompact(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  return new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatPercent(rate: number | null | undefined, digits = 2): string {
  if (!isFiniteNumber(rate)) return DASH;
  return `${(rate * 100).toFixed(digits)}%`;
}

export function formatUsd(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  if (value === 0) return '$0';
  if (Math.abs(value) >= 1) return `$${value.toFixed(2)}`;
  if (Math.abs(value) >= 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(6)}`;
}

export function formatPriceCents(cents: number | null | undefined): string {
  if (!isFiniteNumber(cents)) return DASH;
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatMs(ms: number | null | undefined): string {
  if (!isFiniteNumber(ms)) return DASH;
  return `${Math.round(ms)} ms`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (!isFiniteNumber(ms)) return DASH;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (!isFiniteNumber(seconds)) return DASH;
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分 ${total % 60} 秒`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

/** ISO → <input type="datetime-local"> 的本地值（YYYY-MM-DDTHH:mm）。 */
export function toDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** <input type="datetime-local"> 的本地值 → ISO；空值返回 null。 */
export function fromDatetimeLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function isoDaysAgo(days: number, now = Date.now()): string {
  return new Date(now - days * 24 * 3600 * 1000).toISOString();
}

export function shortId(value: string | null | undefined, head = 10, tail = 4): string {
  if (!value) return DASH;
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function truncate(value: string | null | undefined, max = 80): string {
  if (!value) return DASH;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatBytesAsMb(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return DASH;
  return `${value.toFixed(1)} MB`;
}

export function ratio(used: number | null | undefined, limit: number | null | undefined): number {
  if (!isFiniteNumber(used) || !isFiniteNumber(limit) || limit <= 0) return 0;
  return Math.min(1, Math.max(0, used / limit));
}
