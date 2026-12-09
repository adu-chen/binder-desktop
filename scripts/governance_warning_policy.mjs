// 治理告警策略（L0/L2）：TERM_ORPHAN 判定门槛 + BLOCK_UNANNOTATED 基线棘轮。
//
// 背景（2026-12-09 方案）：
// - ADU §3.2 明确 `term_ref` 可选、历史代码与未标注块不纳入统计，TERM_ORPHAN
//   「仅当项目已全量完成 @GOV 标注时此 warning 有意义」。故全量标注完成前只做聚合挂起，
//   不逐条告警（这是执行规范，不是关检查）。
// - BLOCK_UNANNOTATED 是存量债：一次性清空不现实，改为按模块基线棘轮——只降不升，
//   新增即红，使存量从「未知增长」变成「已知只降」。

/** 全量 @GOV 标注完成前，TERM_ORPHAN 不做逐条判定（ADU §3.2）。 */
export function shouldEvaluateTermOrphans(unannotatedCount) {
  return Number(unannotatedCount) === 0;
}

/**
 * 按模块统计未标注符号。
 * @param {{file:string}[]} blocks
 * @param {(file:string)=>string} resolveModule 文件 → 模块编码（解析不到返回 'UNMAPPED'）
 */
export function countUnannotatedByModule(blocks, resolveModule) {
  const byModule = {};
  for (const block of Array.isArray(blocks) ? blocks : []) {
    const code = (resolveModule && resolveModule(block.file)) || 'UNMAPPED';
    byModule[code] = (byModule[code] || 0) + 1;
  }
  const total = Object.values(byModule).reduce((sum, value) => sum + value, 0);
  return { byModule, total };
}

/**
 * 与基线比较。基线不存在时返回 initialized=false（首次初始化，不判红）。
 * 回归信号：任一模块高于基线 / 出现基线中不存在且有计数的模块 / 总量高于基线。
 */
export function compareBlockBaseline(currentByModule, baseline) {
  const current = currentByModule && typeof currentByModule === 'object' ? currentByModule : {};
  const total = Object.values(current).reduce((sum, value) => sum + value, 0);
  const base = baseline && baseline.by_module && typeof baseline.by_module === 'object' ? baseline.by_module : null;
  if (!base) {
    return { initialized: false, total, total_delta: null, total_regression: false, regressions: [], new_modules: [] };
  }
  const regressions = [];
  const new_modules = [];
  for (const [code, count] of Object.entries(current)) {
    if (!(code in base)) {
      if (count > 0) new_modules.push({ module: code, current: count });
      continue;
    }
    if (count > base[code]) {
      regressions.push({ module: code, baseline: base[code], current: count, delta: count - base[code] });
    }
  }
  const baseTotal = typeof baseline.total === 'number' ? baseline.total : null;
  const totalDelta = baseTotal === null ? null : total - baseTotal;
  return {
    initialized: true,
    total,
    total_delta: totalDelta,
    total_regression: baseTotal !== null && total > baseTotal,
    regressions,
    new_modules,
  };
}
