/**
 * 轻量计时：记录装载/分页/保存的关键时刻，供"迁移前后流畅度"对照。
 * 只在内存里保留最近一轮的毫秒时间戳，`window.__bdocxTiming()` 输出派生耗时。
 */
const marks = new Map<string, number>();

export function mark(name: string): void {
  marks.set(name, performance.now());
}

export function resetTiming(): void {
  marks.clear();
}

export interface TimingSnapshot {
  marks: Record<string, number>;
  deltas: Record<string, number>;
}

/** 派生出常用耗时（毫秒，保留 1 位小数）：装载内容、分页稳定、保存。 */
export function timingSnapshot(): TimingSnapshot {
  const raw: Record<string, number> = {};
  for (const [name, at] of marks) raw[name] = Math.round(at * 10) / 10;
  const delta = (from: string, to: string): number | null => {
    const start = marks.get(from);
    const end = marks.get(to);
    return start === undefined || end === undefined ? null : Math.round((end - start) * 10) / 10;
  };
  const deltas: Record<string, number> = {};
  const pairs: Array<[string, string, string]> = [
    ["load:begin", "load:content", "load.content"],
    ["load:content", "pagination:settled", "load.pagination"],
    ["load:begin", "pagination:settled", "load.total"],
    ["save:begin", "save:end", "save.total"],
    ["shadow:begin", "shadow:end", "shadow.total"],
    ["load:parse:begin", "load:parse:end", "load.parse"],
    ["load:set:begin", "load:set:end", "load.setContent"],
    ["load:annotate:begin", "load:annotate:end", "load.annotate"],
    ["plugin:blockid:begin", "plugin:blockid:end", "plugin.blockid"],
    ["plugin:imageid:begin", "plugin:imageid:end", "plugin.imageid"],
    ["plugin:tableid:begin", "plugin:tableid:end", "plugin.tableid"],
  ];
  for (const [from, to, label] of pairs) {
    const value = delta(from, to);
    if (value !== null) deltas[label] = value;
  }
  return { marks: raw, deltas };
}

try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxTiming = timingSnapshot;
  scope.__bdocxTimingReset = resetTiming;
} catch {
  // 受限宿主忽略。
}
