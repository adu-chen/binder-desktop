#!/usr/bin/env node
/**
 * 深色主题回归门禁：禁止 UI chrome 新增“不透明白底 / 半透明白面板”。
 *
 * 规则：
 *   1. src/styles.css 中 `background(-color): #fff|#ffffff|white` 视为违规；
 *      半透明白 `rgba(255,255,255,α)` 且 α ≥ 0.5 同样视为违规。
 *   2. src/**\/*.tsx 内联样式中的同类写法视为违规。
 *   3. 文档内容/样式缩略图等“必须保持浅色”的卡片通过白名单豁免。
 *   4. @media print 内的浅色兜底豁免（打印永远浅色）。
 *
 * 说明：本门禁只拦截“面板底色”这一类最易回潮的写法；徽标反白文字、
 * 纸张 ink、文档预设色不在检查范围内。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const ALLOW_SELECTOR = [
  /\.editor-paper\.ed-dark-page/,
  /\.ed-chart-frame/,
  /\.pptxpreview-slide-card/, // 幻灯片缩略图：内容是白底幻灯片
  /\.ed-chart-style-card/,
  /\.ed-table-style-card/,
  /\.ed-hf-template-card/,
  /\.ed-hf-template-mini/,
  /\.ed-shape-style-card/,
  /\.ed-img-style-card/,
  /\.ed-chart-modal-preview-box/,
  /\.ed-music-preview-box/,
  /\.outline-sheet-grid/,
  /\.ed-rb-table-grid-cell/,
  /\.settings-switch-knob/,
  /\.ed-html-present-frame/,
  /\.ed-html-stage-frame/,
  /\.ed-html-stage-iframe/,
  /\.ed-toc\.ed-toc-style-modern/,
];

const ALLOW_FILE = new Set([
  "src/components/ed/pptx/SlideCanvasStage.tsx",
  "src/components/prv/pptxSlideRenderer.tsx",
]);

const SOLID_WHITE = /background(?:-color)?\s*:\s*(#fff\b|#ffffff\b|white\b)/i;
const TRANS_WHITE = /background(?:-color)?\s*:\s*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*(0?\.\d+|[01](?:\.\d+)?)\s*\)/i;

function alphaOf(value) {
  const m = value.match(/rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*(0?\.\d+|[01](?:\.\d+)?)\s*\)/i);
  return m ? Number(m[1]) : 1;
}

function stripPrintBlocks(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf("@media print", i);
    if (at === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    const brace = css.indexOf("{", at);
    if (brace === -1) break;
    let depth = 1;
    let j = brace + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth += 1;
      else if (css[j] === "}") depth -= 1;
      j += 1;
    }
    i = j;
  }
  return out;
}

function checkCss(file) {
  const css = stripPrintBlocks(readFileSync(file, "utf8"));
  const violations = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(css))) {
    const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
    const body = m[2];
    if (ALLOW_SELECTOR.some((re) => re.test(selector))) continue;
    for (const line of body.split("\n")) {
      if (SOLID_WHITE.test(line) || (TRANS_WHITE.test(line) && alphaOf(line) >= 0.5)) {
        violations.push({ file, selector, line: line.trim() });
      }
    }
  }
  return violations;
}

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx") && !full.includes(".test.")) out.push(full);
  }
}

function checkTsx(files) {
  const violations = [];
  for (const file of files) {
    const rel = relative(ROOT, file).split("\\").join("/");
    if (ALLOW_FILE.has(rel)) continue;
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      const value = line.trim();
      if (!/background(?:Color)?\s*:/.test(value)) return;
      if (SOLID_WHITE.test(value) || (TRANS_WHITE.test(value) && alphaOf(value) >= 0.5)) {
        violations.push({ file: rel, selector: "(inline)", line: `${idx + 1}: ${value}` });
      }
    });
  }
  return violations;
}

const tsxFiles = [];
walk(join(ROOT, "src"), tsxFiles);
const violations = [...checkCss(join(ROOT, "src/styles.css")), ...checkTsx(tsxFiles)];

if (violations.length === 0) {
  console.log(`[audit_ui_colors] passed: no opaque white UI panels outside allowlist (${tsxFiles.length} tsx files scanned)`);
  process.exit(0);
}

console.error(`[audit_ui_colors] ${violations.length} violation(s):`);
for (const v of violations) {
  console.error(`  ${v.file} :: ${v.selector} :: ${v.line}`);
}
console.error("\n若该处属于“必须保持浅色”的文档内容/样式缩略图，请加入 ALLOW_SELECTOR / ALLOW_FILE 白名单并说明理由。");
process.exit(1);
