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

/** 校验基线文件结构：损坏或被篡改必须 fail-closed，不能退化成「未初始化」。 */
export function validateBaselineDoc(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: false, errors: ['baseline is not an object'] };
  }
  const errors = [];
  if (doc.schema !== 1) errors.push(`unsupported schema: ${JSON.stringify(doc.schema)}`);
  if (typeof doc.total !== 'number' || !Number.isInteger(doc.total) || doc.total < 0) {
    errors.push('total must be a non-negative integer');
  }
  const byModule = doc.by_module;
  if (!byModule || typeof byModule !== 'object' || Array.isArray(byModule)) {
    errors.push('by_module must be an object');
  } else {
    for (const [code, value] of Object.entries(byModule)) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        errors.push(`by_module.${code} must be a non-negative integer`);
      }
    }
    const sum = Object.values(byModule).reduce((acc, value) => acc + value, 0);
    if (typeof doc.total === 'number' && sum !== doc.total) {
      errors.push(`total (${doc.total}) != sum(by_module) (${sum})`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** 构造基线文档（governance:baseline 使用）；total 恒等于各模块之和。 */
export function buildBaselineDoc(byModule, generatedAt = new Date().toISOString()) {
  const normalized = {};
  for (const [code, value] of Object.entries(byModule || {})) normalized[code] = value;
  const total = Object.values(normalized).reduce((acc, value) => acc + value, 0);
  return {
    schema: 1,
    note: 'BLOCK_UNANNOTATED 基线棘轮：按模块记录未标注导出符号数，只降不升；新增模块或超过基线即 audit 失败。降低后请同步下调本文件。',
    generated_at: generatedAt,
    source: 'governance:audit',
    total,
    by_module: normalized,
  };
}

/**
 * 校验声明式豁免表（L1）。语义：ADU §4.3「纯展示组件不要求 @GOV」的落地登记，
 * 与 §5.3.1「标注延期」严格区分——延期是「该标但暂缓」，豁免是「本就不要求」。
 * 精确键 = 文件 + symbol；禁止通配。
 */
export function validateAnnotationExemptions(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: false, errors: ['exemptions is not an object'], entries: [] };
  }
  if (doc.schema !== 1) {
    return { valid: false, errors: [`unsupported schema: ${JSON.stringify(doc.schema)}`], entries: [] };
  }
  if (!Array.isArray(doc.entries)) {
    return { valid: false, errors: ['entries must be an array'], entries: [] };
  }
  const errors = [];
  const seen = new Set();
  doc.entries.forEach((entry, index) => {
    const path = `entries[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${path} must be an object`);
      return;
    }
    for (const field of ['file', 'symbol', 'reason', 'owner']) {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) {
        errors.push(`${path}.${field} must be a non-empty string`);
      }
    }
    if (typeof entry.review_by !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.review_by)) {
      errors.push(`${path}.review_by must be YYYY-MM-DD`);
    }
    if (typeof entry.file === 'string' && typeof entry.symbol === 'string') {
      const key = `${entry.file}::${entry.symbol}`;
      if (seen.has(key)) errors.push(`${path} duplicates ${key}`);
      seen.add(key);
    }
  });
  return { valid: errors.length === 0, errors, entries: doc.entries };
}
