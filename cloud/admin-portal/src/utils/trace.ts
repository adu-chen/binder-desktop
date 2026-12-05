import type { TracePhase } from '../api/types';

export interface WaterfallBar {
  phase: string;
  elapsedMs: number;
  startMs: number;
  durationMs: number;
  startPercent: number;
  widthPercent: number;
}

export interface WaterfallData {
  bars: WaterfallBar[];
  totalMs: number;
}

/**
 * 阶段瀑布计算（与契约 §5.14 对齐）：
 * - elapsed_ms：距请求开始的绝对耗时；
 * - delta_ms：相对上一阶段的耗时；
 * - 条起点 = elapsed - delta，宽度 = delta。
 * 没有任何耗时数据时返回空 bars / totalMs=0。
 */
export function buildWaterfall(phases: readonly TracePhase[]): WaterfallData {
  const rows = phases.filter(
    (phase): phase is TracePhase & { elapsed_ms: number } =>
      typeof phase.elapsed_ms === 'number' && Number.isFinite(phase.elapsed_ms),
  );
  if (rows.length === 0) return { bars: [], totalMs: 0 };

  const totalMs = Math.max(1, ...rows.map((phase) => phase.elapsed_ms));
  const bars = rows.map((phase) => {
    const elapsedMs = Math.max(0, phase.elapsed_ms);
    const deltaMs =
      typeof phase.delta_ms === 'number' && Number.isFinite(phase.delta_ms)
        ? Math.max(0, phase.delta_ms)
        : 0;
    const startMs = Math.max(0, elapsedMs - deltaMs);
    return {
      phase: phase.phase ?? 'unknown',
      elapsedMs,
      startMs,
      durationMs: deltaMs,
      startPercent: (startMs / totalMs) * 100,
      widthPercent: (deltaMs / totalMs) * 100,
    };
  });

  return { bars, totalMs };
}

/** 阶段耗时的关键节点摘要（用于列表/详情头部）。 */
export function summarizePhases(phases: readonly TracePhase[]): {
  totalMs: number;
  slowestPhase: string | null;
  slowestMs: number;
} {
  const { bars, totalMs } = buildWaterfall(phases);
  let slowestPhase: string | null = null;
  let slowestMs = 0;
  for (const bar of bars) {
    if (bar.durationMs > slowestMs) {
      slowestMs = bar.durationMs;
      slowestPhase = bar.phase;
    }
  }
  return { totalMs, slowestPhase, slowestMs };
}
