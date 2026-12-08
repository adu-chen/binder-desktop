#!/usr/bin/env node
/**
 * 深色主题 + 设计 token 静态门禁。
 *
 * 规则：
 *   1. src/styles.css（及拆分后的 src/styles/**\/*.css）中
 *      `background(-color): #fff|#ffffff|white` 视为违规；
 *      半透明白 `rgba(255,255,255,α)` 且 α ≥ 0.5 同样视为违规。
 *   2. src/**\/*.tsx 内联样式中的同类写法视为违规；`@media print` 块豁免。
 *   3. 文档内容/样式缩略图等“必须保持浅色”的卡片通过白名单豁免。
 *   4. @media print 内的浅色兜底豁免（打印永远浅色）。
 *   5. 扫描 src/**\/*.{ts,tsx,css} 的 `var(--x)` 引用：
 *      未在 CSS 中定义的变量（运行时 JS 注入白名单除外）报违规。
 *   6. CSS 中禁止再出现旧 Tailwind orange-700 `#c2410c`（U1：统一到 --accent）。
 *
 * 说明：本门禁只做静态可判定项；对比度/真机截图仍由 site:check 与人工走查承担。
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
const LEGACY_RUST = /#c2410c\b/i;

const RUNTIME_VAR_PATTERNS = [
  /^--rm-/, // Pagination / 页面几何运行时写入
  /^--ed-/, // 编辑器缩放/纸张/表格/选区几何运行时写入
  /^--prv-/, // 预览缩放运行时写入
  /^--pptx-/, // 演示动画/过渡时长运行时写入
  /^--binder-canvas-/, // HTML 画布运行时写入
  /^--binder-html-/, // HTML 画布运行时写入
  /^--swatch$/, // 截屏标注器调色板：ScreenCaptureAnnotatorDialog 以 inline style 写入
];

function alphaOf(value) {
  const m = value.match(/rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*(0?\.\d+|[01](?:\.\d+)?)\s*\)/i);
  return m ? Number(m[1]) : 1;
}

/** 把 @media print { ... } 内容替换为等长空白（保留换行/行号）。 */
function maskPrintBlocks(source) {
  let out = source;
  let i = 0;
  while ((i = out.indexOf("@media print", i)) !== -1) {
    const brace = out.indexOf("{", i);
    if (brace === -1) break;
    let depth = 1;
    let j = brace + 1;
    while (j < out.length && depth > 0) {
      if (out[j] === "{") depth += 1;
      else if (out[j] === "}") depth -= 1;
      j += 1;
    }
    const masked = out.slice(i, j).replace(/[^\n]/g, " ");
    out = out.slice(0, i) + masked + out.slice(j);
    i = j;
  }
  return out;
}

function checkCss(file) {
  const css = maskPrintBlocks(readFileSync(file, "utf8"));
  const violations = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(css))) {
    const selector = m[1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
    const body = m[2];
    if (ALLOW_SELECTOR.some((re) => re.test(selector))) continue;
    for (const line of body.split("\n")) {
      if (SOLID_WHITE.test(line) || (TRANS_WHITE.test(line) && alphaOf(line) >= 0.5)) {
        violations.push({ file, selector, line: line.trim(), kind: "opaque-white" });
      }
    }
  }
  for (const line of css.split("\n")) {
    if (LEGACY_RUST.test(line)) {
      violations.push({ file, selector: "(legacy-rust)", line: line.trim(), kind: "legacy-rust" });
    }
  }
  return violations;
}

function walk(dir, out, predicate) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out, predicate);
    else if (predicate(full)) out.push(full);
  }
}

function checkTsx(files) {
  const violations = [];
  for (const file of files) {
    const rel = relative(ROOT, file).split("\\").join("/");
    if (ALLOW_FILE.has(rel)) continue;
    const lines = maskPrintBlocks(readFileSync(file, "utf8")).split("\n");
    lines.forEach((line, idx) => {
      const value = line.trim();
      if (!/background(?:Color)?\s*:/.test(value)) return;
      if (SOLID_WHITE.test(value) || (TRANS_WHITE.test(value) && alphaOf(value) >= 0.5)) {
        violations.push({ file: rel, selector: "(inline)", line: `${idx + 1}: ${value}`, kind: "opaque-white" });
      }
    });
  }
  return violations;
}

function isRuntimeVar(name) {
  return RUNTIME_VAR_PATTERNS.some((re) => re.test(name));
}

function checkCssCustomProperties(sourceFiles) {
  const cssFiles = sourceFiles.filter((file) => file.endsWith(".css"));
  const defined = new Set();
  const references = new Map(); // name -> Set(relative file)
  const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "");

  for (const file of cssFiles) {
    const css = stripComments(maskPrintBlocks(readFileSync(file, "utf8")));
    for (const match of css.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)) {
      defined.add(match[1]);
    }
  }
  for (const file of sourceFiles) {
    const rel = relative(ROOT, file).split("\\").join("/");
    const text = stripComments(readFileSync(file, "utf8"));
    for (const match of text.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
      const name = match[1];
      if (!references.has(name)) references.set(name, new Set());
      references.get(name).add(rel);
    }
  }

  const missing = [];
  for (const [name, files] of [...references.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (defined.has(name) || isRuntimeVar(name)) continue;
    missing.push({ name, files: [...files].sort() });
  }
  return { missing, defined: defined.size, referenced: references.size };
}

const tsxFiles = [];
walk(join(ROOT, "src"), tsxFiles, (file) => file.endsWith(".tsx") && !file.includes(".test."));

const sourceFiles = [];
walk(join(ROOT, "src"), sourceFiles, (file) =>
  file.endsWith(".css") || file.endsWith(".ts") || file.endsWith(".tsx"),
);

const cssFiles = sourceFiles.filter((file) => file.endsWith(".css"));
const violations = [
  ...violationsFromCss(cssFiles),
  ...checkTsx(tsxFiles),
];
const tokenCheck = checkCssCustomProperties(sourceFiles);

function violationsFromCss(files) {
  const all = [];
  for (const file of files) all.push(...checkCss(file));
  return all;
}

let failed = false;

if (tokenCheck.missing.length > 0) {
  failed = true;
  console.error(`[audit_ui_colors] ${tokenCheck.missing.length} missing CSS custom propert${tokenCheck.missing.length === 1 ? "y" : "ies"}:`);
  for (const item of tokenCheck.missing) {
    console.error(`  ${item.name} :: ${item.files.slice(0, 3).join(", ")}${item.files.length > 3 ? ", …" : ""}`);
  }
  console.error("  若属于运行时 JS 注入，请加入 scripts/audit_ui_colors.mjs 的 RUNTIME_VAR_PATTERNS 并说明理由。");
}

if (violations.length > 0) {
  failed = true;
  console.error(`[audit_ui_colors] ${violations.length} style violation(s):`);
  for (const v of violations) {
    console.error(`  ${v.file} :: ${v.selector} :: ${v.line}`);
  }
  if (violations.some((v) => v.kind === "opaque-white")) {
    console.error("\n若该处属于“必须保持浅色”的文档内容/样式缩略图，请加入 ALLOW_SELECTOR / ALLOW_FILE 白名单并说明理由。");
  }
  if (violations.some((v) => v.kind === "legacy-rust")) {
    console.error("\nU1：UI 外壳色请使用 var(--accent) / var(--accent-text)，不要再写 Tailwind orange-700 #c2410c。");
  }
}

if (failed) process.exit(1);

console.log(
  `[audit_ui_colors] passed: no opaque white UI panels, no legacy #c2410c; ` +
  `CSS custom properties ${tokenCheck.referenced} referenced / ${tokenCheck.defined} defined, 0 missing ` +
  `(${tsxFiles.length} tsx, ${cssFiles.length} css scanned)`,
);
