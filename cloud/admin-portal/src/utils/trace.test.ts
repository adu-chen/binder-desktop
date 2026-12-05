import { describe, expect, it } from 'vitest';
import { buildWaterfall, summarizePhases } from './trace';
import type { TracePhase } from '../api/types';

function phase(
  name: string,
  elapsed: number | null,
  delta: number | null,
  detail: Record<string, unknown> = {},
): TracePhase {
  return {
    phase: name,
    ts: '2026-12-05T06:00:26.220Z',
    elapsed_ms: elapsed,
    delta_ms: delta,
    detail,
  };
}

const PHASES: TracePhase[] = [
  phase('request_received', 0, 0),
  phase('gate_passed', 1, 1),
  phase('upstream_request_started', 301, 300),
  phase('invoke_completed', 1701, 1400, { status: 'ok' }),
];

describe('Trace 瀑布耗时计算', () => {
  it('按 elapsed/delta 推导起点与宽度', () => {
    const { bars, totalMs } = buildWaterfall(PHASES);
    expect(totalMs).toBe(1701);
    expect(bars).toHaveLength(4);
    expect(bars[0]).toMatchObject({ phase: 'request_received', startMs: 0, durationMs: 0 });
    expect(bars[1]).toMatchObject({ phase: 'gate_passed', startMs: 0, durationMs: 1 });
    expect(bars[2]).toMatchObject({ phase: 'upstream_request_started', startMs: 1, durationMs: 300 });
    expect(bars[3]).toMatchObject({ phase: 'invoke_completed', startMs: 301, durationMs: 1400 });
    expect(bars[3].startPercent).toBeCloseTo((301 / 1701) * 100, 5);
    expect(bars[3].widthPercent).toBeCloseTo((1400 / 1701) * 100, 5);
  });

  it('缺失/非法 elapsed 的阶段被跳过；delta 缺失按 0 处理', () => {
    const { bars, totalMs } = buildWaterfall([
      phase('unknown', null, null),
      phase('ok_phase', 100, null),
    ]);
    expect(totalMs).toBe(100);
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ phase: 'ok_phase', startMs: 100, durationMs: 0 });
  });

  it('空阶段返回空结果，不产生 NaN/除零', () => {
    expect(buildWaterfall([])).toEqual({ bars: [], totalMs: 0 });
    const zero = buildWaterfall([phase('zero', 0, 0), phase('zero2', 0, 0)]);
    expect(zero.totalMs).toBe(1);
    expect(zero.bars.every((bar) => Number.isFinite(bar.widthPercent))).toBe(true);
  });

  it('summarizePhases 找出最慢阶段与总耗时', () => {
    const summary = summarizePhases(PHASES);
    expect(summary.totalMs).toBe(1701);
    expect(summary.slowestPhase).toBe('invoke_completed');
    expect(summary.slowestMs).toBe(1400);
  });
});
