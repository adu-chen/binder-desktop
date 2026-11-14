/**
 * 装载性能对照工具（仅诊断，不改变任何业务行为）。
 *
 * 用法（控制台）：
 *   await __bdocxBench("路径/文档.draft.docx")            // 默认 3 轮
 *   await __bdocxBench("路径/文档.draft.docx", { rounds: 5 })
 *
 * 测量口径与 `edTiming` 一致：load.content（打开→内容进编辑器）、
 * load.pagination（内容→分页稳定）、load.total（打开→分页稳定）。
 */
import { mark as markTiming, resetTiming, timingSnapshot } from "./edTiming";
import { openDocument } from "./edService";
import { isProjectionLoadEnabled, isProjectionShadowEnabled } from "./edProjectionShadow";

export interface BenchRound {
  content: number;
  pagination: number;
  total: number;
}

export interface BenchResult {
  relPath: string;
  mode: "projection" | "html";
  /** 影子比较是否开启；开启时每轮会额外解析整篇 HTML 并做全树 diff，数值不可直接对比。 */
  shadow: boolean;
  rounds: BenchRound[];
  median: BenchRound | null;
}

const SETTLED_TIMEOUT_MS = 20000;

function readDeltas(): BenchRound | null {
  const { deltas, marks } = timingSnapshot();
  if (marks["load:begin"] === undefined || marks["pagination:settled"] === undefined) return null;
  return {
    content: deltas["load.content"] ?? 0,
    pagination: deltas["load.pagination"] ?? 0,
    total: deltas["load.total"] ?? 0,
  };
}

async function waitForSettled(): Promise<BenchRound | null> {
  const started = Date.now();
  while (Date.now() - started < SETTLED_TIMEOUT_MS) {
    const round = readDeltas();
    if (round) return round;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 对同一文档重复"打开一次"并记录装载耗时。 */
export async function runLoadBench(
  relPath: string,
  options: { rounds?: number } = {},
): Promise<BenchResult> {
  const rounds = Math.max(1, Math.min(10, options.rounds ?? 3));
  const results: BenchRound[] = [];
  for (let index = 0; index < rounds; index += 1) {
    resetTiming();
    markTiming("bench:round");
    await openDocument(relPath);
    const round = await waitForSettled();
    if (round) results.push(round);
  }
  const medianRound: BenchRound | null = results.length
    ? {
        content: median(results.map((item) => item.content)),
        pagination: median(results.map((item) => item.pagination)),
        total: median(results.map((item) => item.total)),
      }
    : null;
  const result: BenchResult = {
    relPath,
    mode: isProjectionLoadEnabled() ? "projection" : "html",
    shadow: isProjectionShadowEnabled(),
    rounds: results,
    median: medianRound,
  };
  if (result.shadow) {
    console.warn(
      "[bdocx-bench] 影子比较开启中：每轮装载后还会跑整篇 HTML 解析与全树 diff，"
        + "本次数值仅作参考；对照测量请先移除 binder.bdocxProjectionShadow 并重载页面。",
    );
  }
  console.log(`[bdocx-bench] ${result.mode} ${relPath}`, result);
  console.table(results.map((item, index) => ({ round: index + 1, ...item })));
  return result;
}

try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxBench = runLoadBench;
} catch {
  // 受限宿主忽略。
}
