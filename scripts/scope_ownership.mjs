// Scope 归属计算（ADP §3.1 工作树 Diff 归属门禁）。
//
// 口径：单 Scope 内 forbid 优先；跨 Scope 间 owned 优先。
//   effectivelyOwned(S, f) = allowed(S, f) && !forbidden(S, f)
//   owned(f)     = ∃S: effectivelyOwned(S, f)
//   unowned(f)   = !owned(f)
//   forbidden(f) = unowned(f) && ∃S: forbidden(S, f)
//
// 即：同一 Scope 既 allow 又 forbid 时以 forbid 为准（显式排除）；
// 但被任一 Scope 有效认领的文件，不再被兄弟 Scope 的 forbidden 判红。
// 修复 DEBT-GOV-014（承接单 GOV-AUDIT-FORBIDDEN-01）。

import { matchesAnyPattern } from './scope_registry.mjs';

/**
 * 治理审计报告落盘目录：允许独立审计任务落盘而不被任一活跃/并行开发 Scope 误判为
 * WORKTREE_CHANGE_UNOWNED 或 WORKTREE_CHANGE_FORBIDDEN（SYS-AG-AUD-P0）。
 */
export const WORKTREE_OWNERSHIP_EXEMPT_PATTERNS = ['.governance/audits/**'];

/** 判断改动文件是否属于工作树归属豁免路径。 */
export function isWorktreeOwnershipExempt(file) {
  return matchesAnyPattern(file, WORKTREE_OWNERSHIP_EXEMPT_PATTERNS);
}

/** 某 Scope 是否有效拥有该文件（自身 forbidden 优先于自身 allowed）。 */
export function effectivelyOwned(scope, file) {
  if (!scope) return false;
  return matchesAnyPattern(file, scope.allowed_files) && !matchesAnyPattern(file, scope.forbidden_files);
}

/**
 * 计算一组改动文件的归属。
 * @param {string[]} changed 相对项目根的改动文件路径
 * @param {object[]} scopes 参与判定的 Scope（活跃态 = [active, ...parallel]；空闲态 = parallel）
 * @returns {{owned: string[], unowned: string[], forbidden: string[], exempt: string[]}}
 */
export function computeOwnership(changed, scopes = []) {
  const list = (Array.isArray(scopes) ? scopes : []).filter(Boolean);
  const owned = [];
  const unowned = [];
  const exempt = [];
  for (const file of Array.isArray(changed) ? changed : []) {
    if (isWorktreeOwnershipExempt(file)) {
      exempt.push(file);
    } else if (list.some((scope) => effectivelyOwned(scope, file))) {
      owned.push(file);
    } else {
      unowned.push(file);
    }
  }
  const forbidden = unowned.filter((file) => list.some((scope) => matchesAnyPattern(file, scope.forbidden_files)));
  return { owned, unowned, forbidden, exempt };
}
