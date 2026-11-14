import type { Editor, JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import type { DocProjection } from "./docService";
import { getDocProjection } from "./docService";
import { projectionToDocJSON } from "./edProjection";

/**
 * BDocx 结构化投影的影子装载比较（BDOCX-STRUCTURED-EDIT-PROTOCOL-01 S3）。
 *
 * 定位：在真实文档上收集「投影装载」与「HTML 装载」的差异，为切换默认装载路径提供证据。
 * 默认关闭；开启后只在内容装载完成后做一次只读比对，差异只记录，绝不改写文档、不阻塞首帧。
 *
 * 归一规则（差异只应来自投影缺字段，不应来自展示层）：
 * - 图片 `src` 用稳定相对引用比较（`binderMediaSrc ?? src`），因为打开链会把 src 改写成 asset URL；
 * - 忽略会话级 `blockId` 与版面 `layoutSection` / `layoutSectionEnd`（版面分节由 pageSetup 提供）。
 */

export const PROJECTION_SHADOW_STORAGE_KEY = "binder.bdocxProjectionShadow";
/** 应急开关：置 1 时装载强制回退 HTML（投影装载默认开启）。 */
export const PROJECTION_LOAD_DISABLE_KEY = "binder.bdocxProjectionLoadDisable";

export interface ProjectionLoadDiagnostic {
  used: number;
  fallback: number;
  lastReason: string | null;
  /** 最近一次投影装载的块数，以及其中带分节归属的块数（为 0 说明投影没带分节）。 */
  blocks: number;
  sections: number;
}

const loadDiagnostic: ProjectionLoadDiagnostic = {
  used: 0,
  fallback: 0,
  lastReason: null,
  blocks: 0,
  sections: 0,
};

/** 默认开启；只有显式置 1 才停用，便于线上出问题时一键回退。 */
export function isProjectionLoadEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(PROJECTION_LOAD_DISABLE_KEY) !== "1";
  } catch {
    return true;
  }
}

export function recordProjectionLoad(
  ok: boolean,
  reason?: string,
  detail?: { blocks: number; sections: number },
): void {
  if (ok) {
    loadDiagnostic.used += 1;
    if (detail) {
      loadDiagnostic.blocks = detail.blocks;
      loadDiagnostic.sections = detail.sections;
    }
  } else {
    loadDiagnostic.fallback += 1;
    loadDiagnostic.lastReason = reason ?? "unknown";
  }
}

export function projectionLoadSnapshot(): ProjectionLoadDiagnostic {
  return { ...loadDiagnostic };
}

const MAX_REPORTS = 20;
const MAX_DIFFS = 20;
const IGNORED_ATTRS = new Set([
  "blockId",
  "tableId",
  "imageId",
]);

export interface ProjectionShadowReport {
  relPath: string;
  equal: boolean;
  diffs: string[];
  capturedAt: number;
}

const reports: ProjectionShadowReport[] = [];

/** 影子开关默认关闭；只在显式开启时请求投影与做比对。 */
export function isProjectionShadowEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(PROJECTION_SHADOW_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function listProjectionShadowReports(): readonly ProjectionShadowReport[] {
  return reports;
}

function pushReport(report: ProjectionShadowReport): void {
  reports.push(report);
  if (reports.length > MAX_REPORTS) reports.shift();
}

/**
 * 装载已走投影时使用：拿「HTML 解析出的参考 JSON」与当前编辑器文档比对，
 * 让影子比较在切换后仍然有效（否则会自己跟自己比）。
 */
export function runLoadedSnapshotShadow(
  editor: Pick<Editor, "schema" | "getJSON">,
  relPath: string,
  referenceJSON: JSONContent,
): ProjectionShadowReport | null {
  if (!isProjectionShadowEnabled()) return null;
  let reference: JSONContent;
  try {
    reference = editor.schema.nodeFromJSON(referenceJSON as never).toJSON() as JSONContent;
  } catch (error) {
    reference = referenceJSON;
  }
  const diffs: string[] = [];
  try {
    diffNode(normalizeBlock(editor.getJSON() as Json), normalizeBlock(reference as Json), "$", diffs);
  } catch (error) {
    diffs.push(`$: shadow-failed (${error instanceof Error ? error.message : String(error)})`);
  }
  const report: ProjectionShadowReport = {
    relPath,
    equal: diffs.length === 0,
    diffs: diffs.slice(0, MAX_DIFFS),
    capturedAt: Date.now(),
  };
  pushReport(report);
  if (!report.equal) {
    console.warn(
      `[bdocx-projection-shadow] ${relPath} 投影装载与 HTML 解析存在差异（${diffs.length} 处）`,
      report.diffs,
    );
  }
  return report;
}

export function clearProjectionShadowReports(): void {
  reports.length = 0;
}

export interface ProjectionShadowSummary {
  /** 参与比对的文档数（同一文档多次打开只取最后一次）。 */
  documents: number;
  equal: number;
  different: number;
  totalDiffs: number;
  entries: Array<{ relPath: string; equal: boolean; diffs: string[] }>;
}

/** 按文档去重并汇总，供采集时一次性取回；不改变内部报告顺序。 */
export function summarizeProjectionShadowReports(): ProjectionShadowSummary {
  const latest = new Map<string, ProjectionShadowReport>();
  for (const report of reports) latest.set(report.relPath, report);
  const entries = [...latest.values()].map((report) => ({
    relPath: report.relPath,
    equal: report.equal,
    diffs: report.diffs,
  }));
  const different = entries.filter((entry) => !entry.equal).length;
  return {
    documents: entries.length,
    equal: entries.length - different,
    different,
    totalDiffs: entries.reduce((sum, entry) => sum + entry.diffs.length, 0),
    entries,
  };
}

/** 投影装载与现行编辑器文档的差异路径列表；空数组表示等价。 */
export function compareProjectionLoad(
  schema: Schema,
  liveJSON: JSONContent,
  projection: DocProjection,
): string[] {
  let expected: JSONContent;
  try {
    expected = schema.nodeFromJSON(projectionToDocJSON(projection) as never).toJSON() as JSONContent;
  } catch (error) {
    return [`$: adapter-invalid (${error instanceof Error ? error.message : String(error)})`];
  }
  const diffs: string[] = [];
  diffNode(normalizeBlock(liveJSON), normalizeBlock(expected), "$", diffs);
  return diffs;
}

/**
 * 在活动编辑器上跑一次影子比较。返回 null 表示未开启或没有投影；任何异常都收敛成差异记录，
 * 不向装载链路抛出。
 */
export function runProjectionShadowCompare(
  editor: Pick<Editor, "schema" | "getJSON">,
  relPath: string,
): ProjectionShadowReport | null {
  if (!isProjectionShadowEnabled()) return null;
  const projection = getDocProjection(relPath);
  if (!projection) return null;
  let diffs: string[];
  try {
    diffs = compareProjectionLoad(editor.schema, editor.getJSON() as JSONContent, projection);
  } catch (error) {
    diffs = [`$: shadow-failed (${error instanceof Error ? error.message : String(error)})`];
  }
  const report: ProjectionShadowReport = {
    relPath,
    equal: diffs.length === 0,
    diffs: diffs.slice(0, MAX_DIFFS),
    capturedAt: Date.now(),
  };
  pushReport(report);
  // 采集用：把最近报告挂到全局，便于在开发者工具里一次性复制，而不是逐条翻告警。
  if (!report.equal) {
    console.warn(
      `[bdocx-projection-shadow] ${relPath} 投影装载与 HTML 装载存在差异（${diffs.length} 处）`,
      report.diffs,
    );
  }
  return report;
}

type Json = JSONContent & { content?: Json[] };

/** 浏览器 CSSOM 会把 `#CBD5E1` 归一成 `rgb(203, 213, 225)`；比较前统一回十六进制。 */
function normalizeColorTokens(value: string): string {
  return value.replace(
    /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)/gi,
    (_match, r: string, g: string, b: string) => {
      const hex = (channel: string) => Number(channel).toString(16).padStart(2, "0").toUpperCase();
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    },
  );
}

function normalizeBlock(node: Json): Json {
  const attrs = node.attrs ? { ...node.attrs } : undefined;
  if (attrs) {
    for (const key of IGNORED_ATTRS) delete attrs[key];
    for (const [key, value] of Object.entries(attrs)) {
      if (typeof value !== "string") continue;
      if (value.includes("rgb")) attrs[key] = normalizeColorTokens(value);
      // CSSOM 会把 "1.00" 归一成 "1"；行高按数值比较。
      if (key === "lineHeight" && /^\d+(?:\.\d+)?$/.test(value)) {
        attrs[key] = String(Number(value));
      }
    }
  }
  let normalizedAttrs = attrs;
  if (node.type === "image" && attrs) {
    normalizedAttrs = {
      src: (attrs.binderMediaSrc as string | null) ?? (attrs.src as string | null) ?? null,
      alt: attrs.alt ?? null,
      width: attrs.width ?? null,
      height: attrs.height ?? null,
    };
  }
  return {
    ...node,
    ...(normalizedAttrs ? { attrs: normalizedAttrs } : {}),
    // 颜色只差大小写不算差异：编辑器按 HTML 原文保留，投影按 IR 归一，两者语义相同。
    ...(node.marks ? { marks: node.marks.map(normalizeMark) } : {}),
    ...(node.content ? { content: node.content.map(normalizeBlock) } : {}),
  };
}

/** marks 差异需要可诊断，但完整 JSON 在控制台会被截断；这里压成 `type(attrs)` 的短签名。 */
function markSignature(marks: Json["marks"]): string {
  if (!marks?.length) return "∅";
  return marks
    .map((mark) => {
      const attrs = Object.entries(mark.attrs ?? {})
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
        .join(",");
      return attrs ? `${mark.type}(${attrs})` : mark.type;
    })
    .join("+");
}

/** 顶层子树按类型计数，只输出有差异的类型，便于定位"少的 2 个是什么"。 */
function typeHistogramDiff(left: Json[], right: Json[]): string {
  const histogram = (nodes: Json[]) => {
    const counts = new Map<string, number>();
    for (const node of nodes) counts.set(String(node.type), (counts.get(String(node.type)) ?? 0) + 1);
    return counts;
  };
  const leftCounts = histogram(left);
  const rightCounts = histogram(right);
  const types = new Set([...leftCounts.keys(), ...rightCounts.keys()]);
  const parts = [...types]
    .filter((type) => (leftCounts.get(type) ?? 0) !== (rightCounts.get(type) ?? 0))
    .map((type) => `${type} ${leftCounts.get(type) ?? 0}≠${rightCounts.get(type) ?? 0}`);
  return parts.length ? `（${parts.join("，")}）` : "";
}

function normalizeMark(mark: { type: string; attrs?: Record<string, unknown> }): {
  type: string;
  attrs?: Record<string, unknown>;
} {
  if (!mark.attrs) return mark;
  const attrs = { ...mark.attrs };
  if (typeof attrs.color === "string") {
    const normalized = normalizeColorTokens(attrs.color);
    attrs.color = /^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized.toUpperCase() : normalized;
  }
  return { ...mark, attrs };
}

function diffNode(left: Json, right: Json, path: string, diffs: string[]): void {
  if (diffs.length >= MAX_DIFFS) return;
  if (left.type !== right.type) {
    diffs.push(`${path}: type ${left.type} ≠ ${right.type}`);
    return;
  }
  const leftText = left.text ?? "";
  const rightText = right.text ?? "";
  if (leftText !== rightText) {
    let offset = 0;
    while (offset < leftText.length && offset < rightText.length && leftText[offset] === rightText[offset]) {
      offset += 1;
    }
    // 代码块/长段落整段打印会被控制台截断，这里只给出长度与首个差异窗口。
    diffs.push(
      `${path}: text 长度 ${leftText.length}≠${rightText.length}，首个差异 @${offset}: `
        + `${JSON.stringify(leftText.slice(offset, offset + 24))} ≠ ${JSON.stringify(rightText.slice(offset, offset + 24))}`,
    );
  }
  const leftMarks = JSON.stringify(left.marks ?? []);
  const rightMarks = JSON.stringify(right.marks ?? []);
  if (leftMarks !== rightMarks) {
    diffs.push(`${path}: marks ${markSignature(left.marks)} ≠ ${markSignature(right.marks)}`);
  }

  const leftAttrs = left.attrs ?? {};
  const rightAttrs = right.attrs ?? {};
  for (const key of new Set([...Object.keys(leftAttrs), ...Object.keys(rightAttrs)])) {
    const a = JSON.stringify(leftAttrs[key] ?? null);
    const b = JSON.stringify(rightAttrs[key] ?? null);
    if (a !== b) diffs.push(`${path}(${left.type}).${key}: ${a} ≠ ${b}`);
    if (diffs.length >= MAX_DIFFS) return;
  }

  const leftContent = left.content ?? [];
  const rightContent = right.content ?? [];
  if (leftContent.length !== rightContent.length) {
    // 只给总数无法定位，附上顶层类型直方图差异（paragraph 180≠178 这类）。
    diffs.push(
      `${path}: 子节点数 ${leftContent.length} ≠ ${rightContent.length}${typeHistogramDiff(leftContent, rightContent)}`,
    );
    return;
  }
  for (let index = 0; index < leftContent.length; index += 1) {
    diffNode(leftContent[index], rightContent[index], `${path}.content[${index}]`, diffs);
    if (diffs.length >= MAX_DIFFS) return;
  }
}

// 采集入口：模块加载时即挂载。挂在"记录报告"处会导致没触发过比对时函数不存在，
// 采集者无法先确认工具是否可用。
try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxProjectionShadow = reports;
  scope.__bdocxProjectionShadowSummary = summarizeProjectionShadowReports;
  scope.__bdocxProjectionLoad = projectionLoadSnapshot;
} catch {
  // 只读/受限宿主环境忽略，不影响比较本身。
}
