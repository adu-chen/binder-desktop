#!/usr/bin/env node
/**
 * E2E-06 — open every generated format and assert the real macOS app mounts
 * the expected host with zero production CSP violations / runtime errors.
 *
 * Covers:
 *   docx -> DocxPreview, pptx -> PptxPreview, xlsx -> read-only SheetEditor,
 *   pdf -> PrvPanel iframe, png -> img.prv-image, epub -> explicit unsupported
 *   preview notice, html -> HtmlCanvas iframe, md -> ProseMirror, txt -> CM6.
 *
 * The run is sequential and clears the probe before each file. Exit code 0 only
 * when all 9 formats mount and `getProbe` is empty after each open.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/formats-open.e2e.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { generateCorpus } from "../fixtures/generate_corpus.mjs";
import { createAppHarness } from "../helpers/app_harness.mjs";

const CASES = [
  {
    file: "standard.docx",
    host: '[data-testid="docx-preview"]',
    contentIncludes: "Binder E2E Standard Document",
  },
  {
    file: "standard.pptx",
    host: '[data-testid="pptx-preview"]',
    contentIncludes: "Binder E2E Presentation",
  },
  {
    file: "standard.xlsx",
    host: '[data-testid="sheet-readonly-preview"]',
    contentIncludes: "Sheet1",
  },
  {
    file: "minimal.pdf",
    host: "iframe.prv-frame",
  },
  {
    file: "image.png",
    host: "img.prv-image",
  },
  {
    file: "standard.epub",
    host: ".prv-error[role=\"alert\"]",
    contentIncludes: "暂不支持内置阅读 EPUB",
  },
  {
    file: "self-contained.html",
    host: "iframe.ed-html-stage-iframe",
  },
  {
    file: "mermaid-latex-code.md",
    host: ".ProseMirror",
    contentIncludes: "Binder E2E Markdown Fixture",
  },
  {
    file: "large.txt",
    host: ".cm-content",
    contentIncludes: "BINDER E2E CORPUS",
  },
];

const checks = [];
let failure = null;

function record(name, status, detail) {
  checks.push({ name, status, detail: detail ?? null });
  console.log(`  [${status === "pass" ? "PASS" : "FAIL"}] ${name}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(500);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function assertPortClosed(port, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port))) return true;
    await sleep(50);
  }
  throw new Error(`control port ${port} is still listening after cleanup`);
}

async function waitForVisible(app, selector, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(selector);
    if (last.elements?.some((element) => element.visible)) return last;
    await sleep(100);
  }
  throw new Error(`no visible ${selector} within ${timeoutMs}ms: ${JSON.stringify(last)}`);
}

let shuttingDown = false;

async function main() {
  const startedAt = Date.now();
  let app = null;
  let workspaceDir = null;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[formats-open] ${signal} received; cleaning up before exit ${exitCode}...`);
    Promise.resolve()
      .then(async () => {
        if (app?.running) await app.stop().catch(() => {});
        if (workspaceDir) await fsp.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
      })
      .finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-formats-"));
    await generateCorpus(workspaceDir);

    app = createAppHarness();
    await app.start();
    await app.pushDialogPath(workspaceDir);
    await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
    await app.cmd("click", { selector: ".welcome .actions button" });
    await app.waitForSelector('[data-ui-target="file-tree"]', { timeoutMs: 20_000 });
    record("open_workspace", "pass", { workspaceDir });

    for (const testCase of CASES) {
      const name = `format_${testCase.file}`;
      try {
        await app.cmd("clearProbe");
        const opened = await app.cmd("click", { selector: `[data-ftn-path="${testCase.file}"]` });
        assert.equal(opened?.clicked, true, `file click failed: ${JSON.stringify(opened)}`);
        const host = await waitForVisible(app, testCase.host);
        const visible = host.elements.find((element) => element.visible);
        if (testCase.contentIncludes) {
          const deadline = Date.now() + 20_000;
          let matched = false;
          while (Date.now() < deadline) {
            const query = await app.query(testCase.host);
            if (query.elements?.some((element) => element.visible
              && (element.text ?? "").includes(testCase.contentIncludes))) {
              matched = true;
              break;
            }
            await sleep(100);
          }
          assert.equal(
            matched,
            true,
            `${testCase.file} host did not contain "${testCase.contentIncludes}": ${JSON.stringify(visible)}`,
          );
        }
        const probe = await app.getProbe();
        assert.deepEqual(probe.cspViolations, [], `${testCase.file} CSP violations: ${JSON.stringify(probe.cspViolations)}`);
        assert.deepEqual(probe.errors, [], `${testCase.file} runtime errors: ${JSON.stringify(probe.errors)}`);
        assert.deepEqual(probe.rejections, [], `${testCase.file} unhandled rejections: ${JSON.stringify(probe.rejections)}`);
        record(name, "pass", {
          host: testCase.host,
          count: host.count,
          text: (visible?.text ?? "").slice(0, 80),
          csp: 0,
          errors: 0,
          rejections: 0,
        });
      } catch (error) {
        record(name, "fail", { error: error instanceof Error ? error.message : String(error) });
        failure = failure ?? error;
      }
      await app.cmd("click", { selector: ".tab-close", index: 0 }).catch(() => {});
      await sleep(250);
    }

    if (!failure) {
      const cleanup = await app.stop();
      assert.equal(cleanup.ok, true, `app cleanup failed: ${cleanup.failures?.join("; ")}`);
      assert.equal(cleanup.childExited, true, "app process did not exit");
      assert.equal(cleanup.processGroupGone, true, "app process group still alive");
      assert.equal(cleanup.portClosed, true, "app control port still listening");
      assert.equal(cleanup.dataDirRemoved, true, "app BINDER_DATA_DIR was not removed");
      await assertPortClosed(app.port);
      assert.equal(fs.existsSync(app.dataDir), false, `app data dir still exists: ${app.dataDir}`);
      record("app_cleanup", "pass", {
        stopMs: cleanup.stopMs,
        childExited: true,
        processGroupGone: true,
        portClosed: true,
        dataDirRemoved: true,
      });
    }
  } catch (error) {
    failure = failure ?? error;
  } finally {
    if (app?.running) {
      try {
        await app.stop();
        record("app_cleanup_finally", "pass", { stopped: true });
      } catch (error) {
        record("app_cleanup_finally", "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
    if (workspaceDir) {
      try {
        await fsp.rm(workspaceDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        record("workspace_temp_cleanup", fs.existsSync(workspaceDir) ? "fail" : "pass", { workspaceDir });
        if (fs.existsSync(workspaceDir) && !failure) {
          failure = new Error(`workspace temp dir still exists: ${workspaceDir}`);
        }
      } catch (error) {
        record("workspace_temp_cleanup", "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
  }

  const summary = {
    ok: failure === null && checks.every((entry) => entry.status === "pass"),
    mode: "formats-open",
    task: "E2E-06",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(50) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_FORMATS_OPEN_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_FORMATS_OPEN_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[formats-open] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
