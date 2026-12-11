#!/usr/bin/env node
/**
 * E2E-08 — shell surfaces: command palette execution + shortcut help.
 *
 * Flow:
 *   Mod+Shift+P -> palette opens, filters "设置", executes the settings command;
 *   settings modal closes; palette reopens and closes with Esc;
 *   Mod+/ -> shortcut help opens from CommandRegistry, closes with Esc;
 *   probe (CSP/errors/rejections) must stay empty; app/port/temp cleanup.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/shell-palette-shortcuts.e2e.mjs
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

const PALETTE = '[aria-label="命令面板"]';
const PALETTE_SEARCH = '[aria-label="搜索命令"]';
const PALETTE_OPTION = '[role="option"]';
const SHORTCUT_HELP = ".shortcut-help-groups";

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

async function waitForText(app, selector, needle, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(selector);
    const text = last.elements?.[0]?.text ?? "";
    if (last.count > 0 && text.includes(needle)) return { count: last.count, text };
    await sleep(100);
  }
  throw new Error(`${selector} did not include ${needle}: ${JSON.stringify(last)}`);
}

async function waitForCount(app, selector, expected, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(selector);
    if (last.count === expected) return last;
    await sleep(80);
  }
  throw new Error(`${selector} count did not become ${expected}: ${JSON.stringify(last)}`);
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
    console.error(`[shell-surfaces] ${signal} received; cleaning up before exit ${exitCode}...`);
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
    workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-shell-"));
    await check("generate_workspace", async () => {
      const corpus = await generateCorpus(workspaceDir);
      assert.equal(corpus.verification.ok, true, "corpus verification must pass");
      return { workspaceDir, files: corpus.files.length };
    });

    app = createAppHarness();
    await check("app_start_ready", async () => {
      const startup = await app.start();
      return { pid: startup.pid, port: startup.port, readyMs: startup.readyMs };
    });

    await check("open_workspace", async () => {
      await app.pushDialogPath(workspaceDir);
      await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
      await app.cmd("click", { selector: ".welcome .actions button" });
      await app.waitForSelector('[data-ui-target="workbench-root"]', { timeoutMs: 20_000 });
      return { workbench: true };
    });

    await check("palette_open_and_filter", async () => {
      const key = await app.cmd("key", { key: "p", modifiers: ["meta", "shift"], global: true });
      assert.equal(key?.dispatched, true, "Mod+Shift+P dispatch failed");
      await app.waitForSelector(PALETTE, { timeoutMs: 10_000 });
      await app.cmd("insertText", { selector: PALETTE_SEARCH, text: "设置", clear: true });
      const options = await waitForCount(app, PALETTE_OPTION, 1, 10_000);
      assert.ok(
        (options.elements?.[0]?.text ?? "").includes("设置"),
        `palette filter did not find settings: ${options.elements?.[0]?.text}`,
      );
      return { key, option: options.elements[0].text };
    });

    await check("palette_execute_settings", async () => {
      await app.cmd("click", { selector: PALETTE_OPTION, index: 0 });
      await app.waitForSelector(".settings-modal", { timeoutMs: 10_000 });
      const main = await app.query(".settings-main");
      assert.equal(main.count, 1, "settings main content must mount");
      assert.ok((main.elements?.[0]?.text ?? "").length > 0, "settings main content must be non-empty");
      await app.cmd("click", { selector: '[aria-label="关闭设置"]' });
      await waitForCount(app, ".settings-modal", 0, 10_000);
      return { settings: (main.elements[0].text ?? "").slice(0, 40) };
    });

    await check("palette_escape_close", async () => {
      await app.cmd("key", { key: "p", modifiers: ["meta", "shift"], global: true });
      await app.waitForSelector(PALETTE_SEARCH, { timeoutMs: 10_000 });
      const key = await app.cmd("key", { selector: PALETTE_SEARCH, key: "Escape" });
      assert.equal(key?.dispatched, true, "palette Escape dispatch failed");
      await waitForCount(app, PALETTE, 0, 10_000);
      return { closed: true };
    });

    await check("shortcut_help_open_and_close", async () => {
      const key = await app.cmd("key", { key: "/", modifiers: ["meta"], global: true });
      assert.equal(key?.dispatched, true, "Mod+/ dispatch failed");
      await app.waitForSelector(SHORTCUT_HELP, { timeoutMs: 10_000 });
      const help = await waitForText(app, SHORTCUT_HELP, "命令面板", 10_000);
      assert.ok(help.text.includes("保存"), "shortcut help must include save shortcut");
      const dialog = await app.query(".ui-dialog");
      assert.equal(dialog.count, 1, "shortcut help dialog must be unique");
      const close = await app.cmd("key", { selector: ".ui-dialog", key: "Escape" });
      assert.equal(close?.dispatched, true, "shortcut help Escape dispatch failed");
      await waitForCount(app, SHORTCUT_HELP, 0, 10_000);
      return { commandPaletteListed: true, saveListed: true, closed: true };
    });

    await check("probe_empty", async () => {
      const probe = await app.getProbe();
      assert.deepEqual(probe.cspViolations, [], "CSP violations after shell flows");
      assert.deepEqual(probe.errors, [], "runtime errors after shell flows");
      assert.deepEqual(probe.rejections, [], "unhandled rejections after shell flows");
      return { csp: 0, errors: 0, rejections: 0 };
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
      return { stopMs: cleanup.stopMs, childExited: true, portClosed: true, dataDirRemoved: true };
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
    mode: "shell-palette-shortcuts",
    task: "E2E-08",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(50) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_SHELL_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_SHELL_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[shell-surfaces] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
