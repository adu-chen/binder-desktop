#!/usr/bin/env node
// 安全插入 @GOV 块：定位符号声明 → 插到符号紧上方（跳过文档注释）→ 立即校验相邻性，
// 校验失败自动回滚。默认 dry-run，加 --write 才落盘。
// 用法：node scripts/gov_annotate.mjs --file src/a.ts --symbol Foo --type UTIL \
//   --chain ED-EDIT --rules "[]" --codes UTIL-ED-ED-EDIT-001 \
//   --boundary "in=A | out=B | does_not=own_decision" [--write]
import fs from 'fs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = opt('file');
const symbol = opt('symbol');
const type = opt('type');
const chain = opt('chain');
const rules = opt('rules') ?? '[]';
const codes = opt('codes');
const boundary = opt('boundary');
const write = args.includes('--write');

const fail = (message) => { console.error(`✖ ${message}`); process.exit(2); };
for (const [key, value] of Object.entries({ file, symbol, type, chain, codes, boundary })) {
  if (!value) fail(`缺少参数 --${key}`);
}
if (!fs.existsSync(file)) fail(`文件不存在：${file}`);
if (!/^UTIL$|^DATA$|^GUARD$|^EFFECT$|^RB$|^API$|^IO$|^QUERY$/.test(type)) fail(`非法 type：${type}`);
if (type === 'UTIL' && rules !== '[]') fail('UTIL 块的 rules 必须为 []');
if (type !== 'UTIL' && rules === '[]') fail('非 UTIL 块必须绑定规则');

const lines = fs.readFileSync(file, 'utf8').split('\n');
const declRe = new RegExp(`^\\s*export\\s+(?:async\\s+)?(?:function|const|class)\\s+${symbol}\\b`);
const declIndex = lines.findIndex((line) => declRe.test(line));
if (declIndex < 0) fail(`未找到导出声明：${symbol}`);

// 已有块（同一 codes）不得重复
if (lines.some((line) => line.includes('@GOV') && lines.slice(declIndex, declIndex + 8).join('\n').includes(codes))) {
  fail(`该位置附近已存在 codes=${codes} 的块`);
}

// 已被相邻块覆盖则拒绝：从声明向上收集紧邻的注释块，只有该块含 @GOV 才算已标注
let cursor = declIndex - 1;
const commentLines = [];
while (cursor >= 0) {
  const text = lines[cursor].trim();
  if (!text) { cursor--; continue; }
  if (/^(\/\/|\*|\/\*)/.test(text) || text.endsWith('*/')) { commentLines.unshift(text); cursor--; continue; }
  break;
}
if (commentLines.some((line) => line.includes('@GOV'))) fail(`${symbol} 已有相邻 @GOV 块`);

const block = [
  '/**',
  ' * @GOV',
  ` * codes:    ${codes}`,
  ` * type:     ${type}`,
  ` * chain:    ${chain}`,
  ` * rules:    ${rules}`,
  ` * boundary: ${boundary}`,
  ' */',
];

if (!write) {
  console.log(`[dry-run] 将插入到 ${file}:${declIndex + 1}（${symbol} 之前）`);
  console.log(block.join('\n'));
  process.exit(0);
}

const original = lines.slice();
const backup = `${file}.gov-annotate.bak`;
fs.writeFileSync(backup, original.join('\n'));
lines.splice(declIndex, 0, ...block);
fs.writeFileSync(file, lines.join('\n'));

// 立即校验：符号上方 1..5 行内必须出现本块结束标记
const verify = fs.readFileSync(file, 'utf8').split('\n');
const newDecl = verify.findIndex((line) => declRe.test(line));
const ok = newDecl > 0 && (() => {
  for (let d = 1; d <= 5 && newDecl - d >= 0; d++) if (verify[newDecl - d].includes('*/')) return true;
  return false;
})();
if (!ok) {
  fs.writeFileSync(file, original.join('\n'));
  fs.unlinkSync(backup);
  fail('插入后相邻性校验失败，已回滚');
}
fs.unlinkSync(backup);
console.log(`✔ 已插入 ${file}:${newDecl + 1 - block.length}（${symbol}，相邻校验通过）`);
