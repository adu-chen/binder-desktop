#!/usr/bin/env node
/**
 * Investigation: XLSX B5 inline editor contrast (FINDING-VIS-XLSX-01).
 *
 * Real chain: open native .xlsx -> create .draft.xlsx -> name box B5 -> F2 ->
 * query the real inline <textarea> computed styles and bbox -> screenshot.
 *
 * Expected PASS: text/background contrast >= 4.5:1 and editor is visible.
 * Current product is expected to fail (black text on dark cell background).
 * This file is NOT part of run_e2e/CI until fixed.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { generateCorpus } from "../fixtures/generate_corpus.mjs";
import { createAppHarness } from "../helpers/app_harness.mjs";

const CHECKS = [];
function check(name, ok, detail) {
  CHECKS.push({ name, ok: Boolean(ok), detail });
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name} ${JSON.stringify(detail ?? null)}`);
}

function parseRgb(input) {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(input ?? "");
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground, background) {
  const fg = parseRgb(foreground);
  const bg = parseRgb(background);
  if (!fg || !bg) return null;
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

let app = null;
let workspaceDir = null;
let failure = null;

async function main() {
  workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-inv-xlsx-contrast-"));
  await generateCorpus(workspaceDir);
  app = createAppHarness();
  try {
    await app.start();
    await app.pushDialogPath(workspaceDir);
    await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
    await app.cmd("click", { selector: ".welcome .actions button" });
    await app.waitForSelector('[data-ftn-path="standard.xlsx"]', { timeoutMs: 20_000 });
    await app.cmd("click", { selector: '[data-ftn-path="standard.xlsx"]' });
    await app.waitForSelector('[data-testid="sheet-readonly-preview"]', { timeoutMs: 20_000 });
    await app.cmd("click", { selector: '[title="创建编辑草稿"]' });
    await app.waitForSelector('[role="grid"]', { timeoutMs: 30_000 });
    await sleep(1_000);

    await app.cmd("insertText", { selector: '[aria-label^="名称框"]', text: "B5", clear: true });
    await app.cmd("key", { selector: '[aria-label^="名称框"]', key: "Enter" });
    await app.cmd("key", { selector: '[role="grid"]', key: "F2" });
    await app.waitForSelector('textarea[aria-label^="编辑单元格"]', { timeoutMs: 5_000 });
    const editor = await app.query('textarea[aria-label^="编辑单元格"]');
    const element = editor.elements?.[0];
    const ratio = contrastRatio(element?.styles?.color, element?.styles?.backgroundColor);
    const shot = path.join("tests/e2e/artifacts/investigations", "xlsx-b5-edit.png");
    await app.screenshot(shot).catch((error) => {
      console.log(`  [WARN] screenshot failed: ${error.message}`);
    });

    check("inline_editor_visible", element?.visible === true, {
      tag: element?.tag,
      ariaLabel: "编辑单元格 B5",
      rect: element?.rect,
    });
    check("inline_editor_has_value", (element?.text ?? "").includes("16"), { text: element?.text });
    check("text_contrast_ge_4_5", ratio !== null && ratio >= 4.5, {
      color: element?.styles?.color,
      backgroundColor: element?.styles?.backgroundColor,
      ratio: ratio === null ? null : Number(ratio.toFixed(2)),
    });
    check("editor_bbox_reasonable", (element?.rect?.width ?? 0) > 20 && (element?.rect?.height ?? 0) > 10, element?.rect);
    if (CHECKS.some((entry) => !entry.ok)) {
      failure = new Error("XLSX inline editor visual oracle failed");
    }
  } catch (error) {
    failure = error;
    console.error(`[xlsx-contrast] ${error?.stack ?? error}`);
  } finally {
    if (app?.running) await app.stop().catch(() => {});
    if (workspaceDir) await fsp.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
  }
  const summary = {
    ok: failure === null && CHECKS.every((entry) => entry.ok),
    finding: "FINDING-VIS-XLSX-01",
    checks: CHECKS,
    error: failure ? String(failure.message ?? failure) : null,
  };
  console.log("--- XLSX_CONTRAST_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- XLSX_CONTRAST_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[xlsx-contrast] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
