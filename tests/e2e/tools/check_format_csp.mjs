#!/usr/bin/env node
/**
 * Diagnostic (not part of run_e2e/CI): open every corpus format and report
 * CSP violations / runtime errors / unhandled rejections per file.
 *
 * This tool intentionally exits non-zero while a known CSP issue exists; it is
 * a reproducer for the owning module, not a regression gate. Do not add it to
 * run_e2e.mjs until the finding is fixed.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/tools/check_format_csp.mjs
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { generateCorpus } from "../fixtures/generate_corpus.mjs";
import { createAppHarness } from "../helpers/app_harness.mjs";

const FILES = [
  "standard.docx",
  "standard.pptx",
  "standard.xlsx",
  "minimal.pdf",
  "image.png",
  "standard.epub",
  "self-contained.html",
  "mermaid-latex-code.md",
  "large.txt",
];

const HOST_SELECTORS = {
  "standard.docx": '[data-testid="docx-preview"]',
  "standard.pptx": '[data-testid="pptx-preview"]',
  "standard.xlsx": '[data-testid="sheet-readonly-preview"]',
  "minimal.pdf": "iframe.prv-frame",
  "image.png": "img",
  "standard.epub": "body",
  "self-contained.html": "iframe.ed-html-stage-iframe",
  "mermaid-latex-code.md": ".ProseMirror",
  "large.txt": ".cm-content",
};

async function main() {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "binder-e2e-csp-"));
  await generateCorpus(workspace);
  const app = createAppHarness();
  const results = [];

  try {
    await app.start();
    await app.pushDialogPath(workspace);
    await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
    await app.cmd("click", { selector: ".welcome .actions button" });
    await app.waitForSelector('[data-ui-target="file-tree"]', { timeoutMs: 20_000 });

    for (const file of FILES) {
      await app.cmd("clearProbe");
      const opened = await app
        .cmd("click", { selector: `[data-ftn-path="${file}"]` })
        .then((value) => ({ ok: true, value }))
        .catch((error) => ({ ok: false, error: error.message }));
      await sleep(1_200);
      const probe = await app.getProbe();
      const hostSelector = HOST_SELECTORS[file];
      const host = hostSelector ? await app.query(hostSelector) : null;
      results.push({
        file,
        opened,
        host: host ? { selector: hostSelector, count: host.count, visible: host.elements?.[0]?.visible ?? false } : null,
        cspViolations: probe.cspViolations,
        errors: probe.errors,
        rejections: probe.rejections,
      });
      console.log(
        `${file}: host=${host?.count ?? "n/a"} csp=${probe.cspViolations.length} errors=${probe.errors.length} rejections=${probe.rejections.length}`,
      );
      if (probe.cspViolations.length) {
        for (const violation of probe.cspViolations.slice(0, 3)) {
          console.log(
            `  CSP ${violation.violatedDirective} blocked=${violation.blockedURI} source=${violation.sourceFile}:${violation.lineNumber}`,
          );
        }
      }
      await app.cmd("click", { selector: ".tab-close", index: 0 }).catch(() => {});
      await sleep(250);
    }

    const failures = results.filter(
      (result) =>
        !result.opened.ok
        || result.cspViolations.length > 0
        || result.errors.length > 0
        || result.rejections.length > 0
        || !result.host?.count,
    );
    console.log("");
    console.log("--- FORMAT_CSP_JSON_BEGIN ---");
    console.log(JSON.stringify({ ok: failures.length === 0, results, failures: failures.length }, null, 2));
    console.log("--- FORMAT_CSP_JSON_END ---");
    process.exitCode = failures.length === 0 ? 0 : 1;
  } finally {
    try {
      await app.stop();
    } catch {
      /* reported via exit code */
    }
    await fs.rm(workspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[format-csp] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
