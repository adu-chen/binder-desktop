/**
 * WEB / M3 · 发布清单的纯格式化模型
 *
 * 同时被浏览器 release.ts 与构建期 vite transformIndexHtml 使用，
 * 保证“有 JS / 无 JS”看到同一套字段与同一个发布判定。
 */

export type ReleaseField =
  | "version"
  | "platform"
  | "build"
  | "size"
  | "sha256"
  | "notarized"
  | "license";

export interface ReleaseManifest {
  version: string;
  channel: string;
  platform: string;
  build: string;
  url: string;
  size: number | null;
  sha256: string;
  notarized: boolean | null;
  publishedAt: string | null;
}

export interface ReleaseRow {
  field: ReleaseField;
  label: string;
  value: string;
}

export interface ReleaseView {
  published: boolean;
  href: string;
  ctaLabel: string;
  note: string;
  fields: Record<ReleaseField, string>;
  rows: ReleaseRow[];
}

const FIELD_LABELS: Record<ReleaseField, string> = {
  version: "VERSION",
  platform: "PLATFORM",
  build: "BUILD",
  size: "SIZE",
  sha256: "SHA256",
  notarized: "NOTARIZED",
  license: "LICENSE",
};

const DEFAULT_RELEASE: ReleaseManifest = {
  version: "0.1.0",
  channel: "preview",
  platform: "macOS 12+ · Apple Silicon",
  build: "",
  url: "",
  size: null,
  sha256: "",
  notarized: null,
  publishedAt: null,
};

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

/** 只接受 https、根路径或相对路径；拒绝 javascript:/http:/协议相对 URL。 */
export function safeDownloadHref(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("//")) return "";
  if (trimmed.startsWith("https://") || trimmed.startsWith("/") || trimmed.startsWith("./")) {
    return trimmed;
  }
  return "";
}

export function parseRelease(raw: unknown): ReleaseManifest {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_RELEASE };
  const record = raw as Record<string, unknown>;
  const sizeValue = record.size;
  const size = typeof sizeValue === "number" && Number.isFinite(sizeValue) && sizeValue > 0
    ? sizeValue
    : null;
  const notarized = typeof record.notarized === "boolean" ? record.notarized : null;
  return {
    version: stringValue(record.version, DEFAULT_RELEASE.version) || DEFAULT_RELEASE.version,
    channel: stringValue(record.channel, DEFAULT_RELEASE.channel),
    platform: stringValue(record.platform, DEFAULT_RELEASE.platform) || DEFAULT_RELEASE.platform,
    build: stringValue(record.build),
    url: stringValue(record.url),
    size,
    sha256: stringValue(record.sha256),
    notarized,
    publishedAt: stringValue(record.publishedAt) || null,
  };
}

export function formatSize(size: number | null): string {
  if (size === null || !Number.isFinite(size) || size <= 0) return "—";
  if (size >= 1024 * 1024 * 1024) return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function notarizedLabel(notarized: boolean | null): string {
  if (notarized === true) return "已公证";
  if (notarized === false) return "未公证 · 见发布说明";
  return "—";
}

export function versionLabel(release: ReleaseManifest): string {
  const parts = [release.version, release.channel].filter(Boolean);
  return parts.length > 0 ? parts.join(" / ") : "—";
}

export function buildLabel(release: ReleaseManifest): string {
  return release.build || release.publishedAt || "—";
}

export function isPublished(release: ReleaseManifest): boolean {
  return Boolean(safeDownloadHref(release.url))
    && release.size !== null
    && release.size > 0
    && /^[a-f0-9]{64}$/i.test(release.sha256)
    && release.notarized !== null;
}

export function releaseView(raw: unknown): ReleaseView {
  const release = parseRelease(raw);
  const published = isPublished(release);
  const fields: Record<ReleaseField, string> = {
    version: versionLabel(release),
    platform: release.platform,
    build: published ? buildLabel(release) : "—",
    size: published ? formatSize(release.size) : "—",
    sha256: published ? release.sha256 : "—",
    notarized: published ? notarizedLabel(release.notarized) : "—",
    license: "Proprietary",
  };
  const rows = (Object.keys(FIELD_LABELS) as ReleaseField[]).map((field) => ({
    field,
    label: FIELD_LABELS[field],
    value: fields[field],
  }));
  return {
    published,
    href: published ? safeDownloadHref(release.url) : "",
    ctaLabel: published ? `下载 ${release.version} .dmg` : "预览版尚未发布",
    note: published
      ? (release.notarized ? "已公证；下载后可直接打开。" : "未公证；首次打开需右键 → 打开。")
      : "发布清单与 DMG 将在构建出包后更新；没有真实数字之前，这里留空。",
    fields,
    rows,
  };
}
