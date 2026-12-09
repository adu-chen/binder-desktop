#!/usr/bin/env node
// 治理扫描（只读）：以 governance:audit 的 block_unannotated 为唯一口径，
// 对每条未标注符号判定「是否可通过移动/补注块修复」。
// 用法：node scripts/gov_scan.mjs [--json]
import fs from 'fs';
import { execFileSync } from 'child_process';

const ROOT = process.cwd();
const cache = new Map();
const readLines = (file) => {
  if (!cache.has(file)) cache.set(file, fs.readFileSync(`${ROOT}/${file}`, 'utf8').split('\n'));
  return cache.get(file);
};

function runAudit() {
  try {
    const out = execFileSync('node', ['scripts/audit_taskflow_governance.mjs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(out);
  } catch (error) {
    const out = String(error.stdout ?? '');
    return JSON.parse(out);
  }
}

const EXPORT_RE = /^\s*export\s+(?:async\s+)?(?:function|const|class|interface|type)\s+([A-Za-z0-9_]+)/;

function classifyItem(item) {
  const lines = readLines(item.file);
  const index = item.line - 1;
  let block = null;
  for (let d = 1; d <= 60 && index - d >= 0; d++) {
    if (lines[index - d].includes('@GOV')) { block = { end: index - d }; break; }
  }
  if (!block) return { ...item, status: 'unannotated_no_block' };
  const distance = index - block.end;
  if (distance <= 5) return { ...item, status: 'annotated_but_flagged', distance };
  const other = lines.slice(block.end + 1, index).some((l) => EXPORT_RE.test(l));
  if (other) return { ...item, status: 'block_above_other_decl', distance };
  const between = lines.slice(block.end + 1, index);
  const onlyComments = between.every((l) => !l.trim() || /^\s*(\/\/|\*|\/\*|\*\/|@)/.test(l));
  return { ...item, status: onlyComments ? 'fixable_move_block_after_comment' : 'candidate_manual_review', distance };
}

const audit = runAudit();
const items = audit.block_unannotated.map(classifyItem);
const byStatus = {};
for (const item of items) byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
const report = {
  unannotated_total: items.length,
  by_status: byStatus,
  fixable: items.filter((i) => i.status.startsWith('fixable') || i.status === 'annotated_but_flagged'),
  no_block: items.filter((i) => i.status === 'unannotated_no_block').length,
  block_above_other: items.filter((i) => i.status === 'block_above_other_decl').length,
  manual: items.filter((i) => i.status === 'candidate_manual_review'),
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 1));
} else {
  console.log(`未标注总数 ${report.unannotated_total}`);
  console.log(JSON.stringify(report.by_status, null, 1));
  if (report.fixable.length) {
    console.log(`\n可通过移动/补注块修复 ${report.fixable.length}：`);
    for (const i of report.fixable) console.log(`  ${i.file}:${i.line} ${i.symbol}  d=${i.distance}`);
  }
  if (report.manual.length) {
    console.log(`\n需人工判断 ${report.manual.length}：`);
    for (const i of report.manual.slice(0, 10)) console.log(`  ${i.file}:${i.line} ${i.symbol}  d=${i.distance}`);
  }
}
