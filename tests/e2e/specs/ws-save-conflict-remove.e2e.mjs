#!/usr/bin/env node
/**
 * E2E-03 Slice B — workspace edit -> external rewrite -> WS_SAVE_CONFLICT -> remove.
 *
 * Covers the real macOS app + real Rust IPC/SQLite:
 *   - open the generated corpus workspace;
 *   - edit `.md` (ProseMirror) and `.txt` (CodeMirror 6), rewrite the file
 *     externally, save, assert the conflict dialog and "覆盖保存" writes the
 *     in-app content (external bytes are not silently kept);
 *   - edit `.html` through the split source view, rewrite externally, assert
 *     the HTML save surface reports the conflict message (HTML currently has
 *     no overwrite action; it must not silently overwrite).
 *   - close the workspace (discarding the remaining HTML draft), soft-hide it
 *     from the recent list, reopen, then purge local workspace data and verify
 *     `.binder` is removed while user documents remain.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/ws-save-conflict-remove.e2e.mjs
 *
 * Exit code: 0 all checks pass, 1 any failure.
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

const MD_FILE = "mermaid-latex-code.md";
const TXT_FILE = "small.txt";
const HTML_FILE = "self-contained.html";
const CONFLICT_DIALOG = '[role="alertdialog"][aria-label="保存冲突确认"]';
const HTML_CONFLICT_TEXT = "磁盘内容已在打开后变化";

const checks = [];
let failure = null;

function record(name, status, detail) {
  checks.push({ name, status, detail: detail ?? null });
  console.log(`  [${status === "pass" ? "PASS" : "FAIL"}] ${name}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    record(name, "pass", detail);
    return detail;
  } catch (error) {
    record(name, "fail", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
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

async function waitForCount(app, selector, expected, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(selector);
    if (last.count === expected) return last;
    await sleep(80);
  }
  throw new Error(`selector ${selector} did not reach count ${expected}: ${JSON.stringify(last)}`);
}

async function waitForText(app, selector, needle, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(selector);
    const text = last.elements?.[0]?.text ?? "";
    if (last.count > 0 && text.includes(needle)) return { count: last.count, text };
    await sleep(80);
  }
  throw new Error(`selector ${selector} did not include ${needle}: ${JSON.stringify(last)}`);
}

async function openWorkspace(app, workspaceDir) {
  await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
  await app.pushDialogPath(workspaceDir);
  await app.cmd("click", { selector: ".welcome .actions button" });
  await app.waitForSelector('[data-ui-target="workbench-root"]', { timeoutMs: 20_000 });
  await app.waitForSelector('[data-ui-target="file-tree"]', { timeoutMs: 20_000 });
}

async function openFile(app, file) {
  await app.cmd("click", { selector: `[data-ftn-path="${file}"]` });
}

async function closeWorkspace(app, { discardDirty = false } = {}) {
  await app.cmd("click", { selector: ".wsmenu-trigger", index: 0 });
  await app.waitForSelector(".wsmenu-close", { timeoutMs: 10_000 });
  await app.cmd("click", { selector: ".wsmenu-close" });
  if (discardDirty) {
    const confirm = await app.query(".wsmenu-confirm-actions button");
    if (confirm.count > 0) {
      await app.cmd("click", { selector: ".wsmenu-confirm-actions button", index: 0 });
    }
  }
  await app.waitForSelector(".welcome-shell", { timeoutMs: 20_000 });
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
    console.error(`[ws-save-conflict] ${signal} received; cleaning up before exit ${exitCode}...`);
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
    workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-ws-conflict-"));
    await check("generate_workspace", async () => {
      const corpus = await generateCorpus(workspaceDir);
      assert.equal(corpus.verification.ok, true, "corpus verification must pass");
      await fsp.writeFile(path.join(workspaceDir, TXT_FILE), "alpha line\nbeta line\n", "utf8");
      return { workspaceDir, corpusFiles: corpus.files.length };
    });

    app = createAppHarness();
    await check("app_start_ready", async () => {
      const startup = await app.start();
      return { pid: startup.pid, port: startup.port, readyMs: startup.readyMs, version: startup.bundleVersion };
    });

    await check("open_corpus_workspace", async () => {
      await openWorkspace(app, workspaceDir);
      const rows = await app.query("[data-ftn-path]");
      assert.equal(rows.count, 10, `expected 10 workspace files (9 corpus + small.txt), got ${rows.count}`);
      return { rows: rows.count };
    });

    await check("md_edit_external_conflict_override", async () => {
      await openFile(app, MD_FILE);
      await app.waitForSelector(".ProseMirror", { timeoutMs: 20_000 });
      const marker = "E2E-EDIT-MD";
      const inserted = await app.cmd("insertText", { selector: ".ProseMirror", text: marker });
      assert.equal(inserted?.inserted, true, `insertText failed: ${JSON.stringify(inserted)}`);
      assert.notEqual(inserted.method, "contenteditable-fallback", "editor must accept native insertion");
      await fsp.appendFile(path.join(workspaceDir, MD_FILE), "\nEXTERNAL-MD\n");
      await app.cmd("click", { selector: ".ed-rb-status-save" });
      const dialog = await app.waitForSelector(CONFLICT_DIALOG, { timeoutMs: 15_000 });
      assert.equal(dialog.found, true, "markdown save conflict dialog must appear");
      await app.cmd("click", { selector: `${CONFLICT_DIALOG} button`, index: 0 });
      await waitForCount(app, CONFLICT_DIALOG, 0, 15_000);
      const disk = await fsp.readFile(path.join(workspaceDir, MD_FILE), "utf8");
      assert.ok(disk.includes(marker), "in-app markdown edit must be saved after override");
      assert.equal(disk.includes("EXTERNAL-MD"), false, "external markdown bytes must not silently win");
      return { method: inserted.method, conflict: true, override: true };
    });

    await check("txt_edit_external_conflict_override", async () => {
      await openFile(app, TXT_FILE);
      await app.waitForSelector(".cm-content", { timeoutMs: 20_000 });
      const marker = "E2E-EDIT-TXT";
      const inserted = await app.cmd("insertText", { selector: ".cm-content", text: marker });
      assert.equal(inserted?.inserted, true, `insertText failed: ${JSON.stringify(inserted)}`);
      assert.notEqual(inserted.method, "contenteditable-fallback", "CodeMirror must accept native insertion");
      await fsp.appendFile(path.join(workspaceDir, TXT_FILE), "\nEXTERNAL-TXT\n");
      await app.cmd("click", { selector: ".pte-action", index: 0 });
      await app.waitForSelector(CONFLICT_DIALOG, { timeoutMs: 15_000 });
      await app.cmd("click", { selector: `${CONFLICT_DIALOG} button`, index: 0 });
      await waitForCount(app, CONFLICT_DIALOG, 0, 15_000);
      const disk = await fsp.readFile(path.join(workspaceDir, TXT_FILE), "utf8");
      assert.ok(disk.includes(marker), "in-app txt edit must be saved after override");
      assert.equal(disk.includes("EXTERNAL-TXT"), false, "external txt bytes must not silently win");
      return { method: inserted.method, conflict: true, override: true };
    });

    await check("html_edit_external_conflict_detected", async () => {
      await openFile(app, HTML_FILE);
      await app.cmd("click", { selector: ".ed-html-top-mode", index: 1 });
      await app.waitForSelector(".cm-content", { timeoutMs: 20_000 });
      const marker = "E2E-EDIT-HTML";
      const inserted = await app.cmd("insertText", { selector: ".cm-content", text: marker });
      assert.equal(inserted?.inserted, true, `insertText failed: ${JSON.stringify(inserted)}`);
      await fsp.appendFile(path.join(workspaceDir, HTML_FILE), "\nEXTERNAL-HTML\n");
      await app.cmd("click", { selector: '[aria-label="保存当前 HTML 文档 (⌘S)"]' });
      const status = await waitForText(app, ".ed-rb-save-state", HTML_CONFLICT_TEXT, 15_000);
      const disk = await fsp.readFile(path.join(workspaceDir, HTML_FILE), "utf8");
      assert.equal(disk.includes("EXTERNAL-HTML"), true, "HTML save must not silently overwrite the external file");
      return { method: inserted.method, status: status.text, overrideAvailable: false };
    });

    await check("seed_workspace_metadata", async () => {
      const binderDir = path.join(workspaceDir, ".binder");
      await fsp.mkdir(binderDir, { recursive: true });
      await fsp.writeFile(path.join(binderDir, "e2e-sentinel.txt"), "kept-by-hide\n", "utf8");
      return { binderDir };
    });

    await check("close_workspace_discard_html_draft", async () => {
      await closeWorkspace(app, { discardDirty: true });
      await app.waitForSelector(".welcome .recent-list", { timeoutMs: 15_000 });
      return { welcome: true };
    });

    let binderPath = null;
    await check("soft_hide_workspace", async () => {
      binderPath = path.join(workspaceDir, ".binder");
      assert.equal(fs.existsSync(path.join(binderPath, "e2e-sentinel.txt")), true, "seeded .binder sentinel must exist");
      await app.cmd("click", { selector: ".recent-remove" });
      await app.waitForSelector(".wsremove-dialog", { timeoutMs: 15_000 });
      await app.cmd("click", { selector: ".wsremove-actions button", index: 1 });
      await waitForCount(app, ".wsremove-dialog", 0, 15_000);
      const recent = await app.query(".recent-list");
      assert.equal(recent.count, 0, "recent workspace list must be empty after soft hide");
      assert.equal(fs.existsSync(path.join(binderPath, "e2e-sentinel.txt")), true, "soft hide must keep .binder and disk files");
      assert.equal(fs.existsSync(path.join(workspaceDir, MD_FILE)), true, "soft hide must keep user documents");
      return { recentRows: 0, binderKept: true };
    });

    await check("reopen_workspace_after_hide", async () => {
      await openWorkspace(app, workspaceDir);
      await closeWorkspace(app, { discardDirty: true });
      await app.waitForSelector(".welcome .recent-list", { timeoutMs: 15_000 });
      return { reopened: true };
    });

    await check("purge_workspace_local_data", async () => {
      await app.cmd("click", { selector: ".recent-remove" });
      await app.waitForSelector(".wsremove-dialog", { timeoutMs: 15_000 });
      await app.cmd("click", { selector: ".wsremove-option-danger input" });
      await app.cmd("click", { selector: ".wsremove-ack input" });
      await app.cmd("click", { selector: ".wsremove-actions button", index: 1 });
      await waitForCount(app, ".wsremove-dialog", 0, 20_000);
      assert.equal(fs.existsSync(binderPath), false, "purge must remove <root>/.binder");
      assert.equal(fs.existsSync(path.join(workspaceDir, MD_FILE)), true, "purge must keep user documents");
      assert.equal(fs.existsSync(path.join(workspaceDir, TXT_FILE)), true, "purge must keep user documents");
      return { binderRemoved: true, documentsKept: true };
    });

    await check("app_cleanup", async () => {
      const port = app.port;
      const dataDir = app.dataDir;
      const cleanup = await app.stop();
      assert.equal(cleanup.ok, true, `app cleanup failed: ${cleanup.failures?.join("; ")}`);
      assert.equal(cleanup.childExited, true, "app process did not exit");
      assert.equal(cleanup.processGroupGone, true, "app process group still alive");
      assert.equal(cleanup.portClosed, true, "app control port still listening");
      assert.equal(cleanup.dataDirRemoved, true, "app BINDER_DATA_DIR was not removed");
      await assertPortClosed(port);
      assert.equal(fs.existsSync(dataDir), false, `app data dir still exists: ${dataDir}`);
      return {
        stopMs: cleanup.stopMs,
        childExited: true,
        processGroupGone: true,
        portClosed: true,
        dataDirRemoved: true,
      };
    });
  } catch (error) {
    failure = error;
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
    mode: "ws-save-conflict-remove",
    task: "E2E-03",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(50) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_WS_SAVE_CONFLICT_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_WS_SAVE_CONFLICT_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[ws-save-conflict] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
