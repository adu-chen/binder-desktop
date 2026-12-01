#!/usr/bin/env node
/**
 * G5 DOCX 排版几何自动化回归校验脚本（P2-5 资产沉淀）。
 *
 * 运行方式：
 *   node scripts/verify_docx_layout_geometry.mjs
 *
 * 覆盖核心不变量：
 * 1. 竖排多页净流高守恒（Σ(lineLenPx + marginBottomPx) === lineLenPx，零跨页漂移）；
 * 2. 混合块（p/ul/ol/blockquote/table）两两零横向重叠；
 * 3. 超长单段列宽切分（planVerticalParagraphColumnBreaks）与单块超宽 dx >= 0 钳制；
 * 4. 单页/多页自适应缩放无横向溢出（2 * pageW * zoom + 28 + 72 <= containerW）；
 * 5. OOXML `<w:sectPr>` 写入/回读与 ECMA-376 子元素法定顺序校验。
 */
import { execSync } from "node:child_process";

const SUITES = [
  "src/components/ed/extensions/verticalTextLayout.test.ts",
  "src/components/ed/textDirectionPagination.test.ts",
  "src/components/ed/docEncryption.test.ts",
  "src/components/ed/extensions/PaginationSuite.test.ts",
];

console.log("[G5-DOCX-GEOMETRY] Running vertical/pagination/OOXML geometry regression suites...");
execSync(`npx vitest run ${SUITES.join(" ")}`, { stdio: "inherit" });
console.log("[G5-DOCX-GEOMETRY] All DOCX layout geometry invariants PASSED.");
