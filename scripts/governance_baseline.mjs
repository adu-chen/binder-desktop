#!/usr/bin/env node
// governance:baseline —— 重算 BLOCK_UNANNOTATED 按模块基线。
//
// 用法：
//   npm run governance:baseline                    # 写入基线（默认拒绝上调总量）
//   npm run governance:baseline -- --allow-increase # 显式允许上调（需在提交信息说明原因）
//   npm run governance:baseline -- --check          # 只比对，不写盘；有漂移 exit 1
//
// 基线来源恒为 governance:audit 的实际计算（单一真值），本脚本不重复实现扫描逻辑。

import { execFileSync } from 'child_process';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  buildBaselineDoc,
  compareBlockBaseline,
  validateBaselineDoc,
} from './governance_warning_policy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_REL = '.governance/block-unannotated-baseline.json';
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const allowIncrease = args.includes('--allow-increase');

function readCurrentByModule() {
  let stdout = '';
  try {
    stdout = execFileSync(process.execPath, ['scripts/audit_taskflow_governance.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    stdout = String(error.stdout || '');
    if (!stdout.trim()) throw new Error(`governance:audit produced no JSON: ${error.message}`);
  }
  const report = JSON.parse(stdout);
  const check = (report.checks || []).find((entry) => entry.name === 'BLOCK_UNANNOTATED baseline ratchet');
  if (!check || !check.current_by_module) throw new Error('audit report has no current_by_module');
  return check.current_by_module;
}

const current = readCurrentByModule();
const next = buildBaselineDoc(current);
const baselinePath = join(ROOT, BASELINE_REL);

let existing = null;
if (existsSync(baselinePath)) {
  try {
    existing = JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch (error) {
    console.error(`[baseline] existing baseline unreadable: ${error.message}`);
    existing = null;
  }
}
const existingValid = existing && validateBaselineDoc(existing).valid ? existing : null;

if (checkOnly) {
  if (!existing) {
    console.log(`[baseline] no committed baseline; current total=${next.total}`);
    process.exit(1);
  }
  const same = JSON.stringify([...Object.entries(next.by_module)].sort())
    === JSON.stringify([...Object.entries(existing.by_module || {})].sort());
  if (!same || next.total !== existing.total) {
    console.log(`[baseline] drift: committed total=${existing.total} current=${next.total}; run npm run governance:baseline`);
    process.exit(1);
  }
  console.log(`[baseline] unchanged (total=${next.total}, ${Object.keys(next.by_module).length} modules)`);
  process.exit(0);
}

const view = compareBlockBaseline(current, existingValid);
if (existingValid && typeof view.total_delta === 'number' && view.total_delta > 0 && !allowIncrease) {
  console.error(
    `[baseline] refusal: total would rise ${existingValid.total} -> ${next.total}; `
    + 'pass --allow-increase (and explain why in the commit message) to override',
  );
  process.exit(2);
}

writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
console.log(`[baseline] written ${BASELINE_REL}: total ${existingValid ? existingValid.total : 'none'} -> ${next.total}`);
