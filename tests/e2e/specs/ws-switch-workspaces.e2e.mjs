#!/usr/bin/env node
/**
 * E2E-07 — switch between two workspace roots through the real workspace menu.
 *
 * Flow:
 *   open workspace A -> assert A-only marker
 *   open menu -> "打开其他文件夹…" -> B (via E2E dialog queue) -> assert B-only marker
 *   open menu -> recent A row -> assert A-only marker again
 *   assert no CSP/runtime errors, then stop app and clean temp dirs.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/ws-switch-workspaces.e2e.mjs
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

async function waitForMarker(app, file, expected, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await app.query(`[data-ftn-path="${file}"]`);
    if ((last.count > 0) === expected) return last;
    await sleep(100);
  }
  throw new Error(`file ${file} presence did not become ${expected}: ${JSON.stringify(last)}`);
}

async function openWorkspaceMenu(app) {
  await app.cmd("click", { selector: ".wsmenu-trigger", index: 0 });
  await app.waitForSelector(".wsmenu-pop", { timeoutMs: 10_000 });
}

async function openWorkspace(app, rootPath) {
  await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
  await app.pushDialogPath(rootPath);
  await app.cmd("click", { selector: ".welcome .actions button" });
  await app.waitForSelector('[data-ui-target="workbench-root"]', { timeoutMs: 25_000 });
  await app.waitForSelector('[data-ui-target="file-tree"]', { timeoutMs: 25_000 });
}

let shuttingDown = false;

async function main() {
  const startedAt = Date.now();
  let app = null;
  let workspaceA = null;
  let workspaceB = null;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[ws-switch] ${signal} received; cleaning up before exit ${exitCode}...`);
    Promise.resolve()
      .then(async () => {
        if (app?.running) await app.stop().catch(() => {});
        if (workspaceA) await fsp.rm(workspaceA, { recursive: true, force: true }).catch(() => {});
        if (workspaceB) await fsp.rm(workspaceB, { recursive: true, force: true }).catch(() => {});
      })
      .finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    workspaceA = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-switch-a-"));
    workspaceB = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-switch-b-"));
    await check("generate_workspaces", async () => {
      const a = await generateCorpus(workspaceA);
      const b = await generateCorpus(workspaceB);
      assert.equal(a.verification.ok, true, "workspace A corpus must verify");
      assert.equal(b.verification.ok, true, "workspace B corpus must verify");
      await fsp.writeFile(path.join(workspaceA, "a-only.md"), "# A only\n", "utf8");
      await fsp.writeFile(path.join(workspaceB, "b-only.md"), "# B only\n", "utf8");
      return { workspaceA, workspaceB };
    });

    app = createAppHarness();
    await check("app_start_ready", async () => {
      const startup = await app.start();
      return { pid: startup.pid, port: startup.port, readyMs: startup.readyMs };
    });

    await check("open_workspace_a", async () => {
      await openWorkspace(app, workspaceA);
      await waitForMarker(app, "a-only.md", true);
      await waitForMarker(app, "b-only.md", false);
      return { root: workspaceA, marker: "a-only.md" };
    });

    await check("switch_to_workspace_b", async () => {
      await openWorkspaceMenu(app);
      await app.pushDialogPath(workspaceB);
      const clicked = await app.cmd("click", {
        selector: "button.wsmenu-item:not(.wsmenu-recent-open):not(.wsmenu-close)",
        index: 0,
      });
      assert.equal(clicked?.clicked, true, "open-other-folder click failed");
      await waitForMarker(app, "b-only.md", true, 25_000);
      await waitForMarker(app, "a-only.md", false);
      const openMenu = await app.query(".wsmenu-pop");
      assert.equal(openMenu.count, 0, "workspace menu should close after open");
      return { from: workspaceA, to: workspaceB, marker: "b-only.md" };
    });

    await check("switch_back_to_workspace_a", async () => {
      await openWorkspaceMenu(app);
      const recent = await app.query(".wsmenu-recent-open");
      assert.equal(recent.count, 1, `expected one recent workspace, got ${recent.count}`);
      const clicked = await app.cmd("click", { selector: ".wsmenu-recent-open", index: 0 });
      assert.equal(clicked?.clicked, true, "recent workspace click failed");
      await waitForMarker(app, "a-only.md", true, 25_000);
      await waitForMarker(app, "b-only.md", false);
      return { from: workspaceB, to: workspaceA, marker: "a-only.md" };
    });

    await check("no_probe_errors_after_switches", async () => {
      const probe = await app.getProbe();
      assert.deepEqual(probe.cspViolations, [], "CSP violations after workspace switches");
      assert.deepEqual(probe.errors, [], "runtime errors after workspace switches");
      assert.deepEqual(probe.rejections, [], "unhandled rejections after workspace switches");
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
    for (const [label, dir] of [["workspace_a_temp_cleanup", workspaceA], ["workspace_b_temp_cleanup", workspaceB]]) {
      if (!dir) continue;
      try {
        await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        record(label, fs.existsSync(dir) ? "fail" : "pass", { dir });
        if (fs.existsSync(dir) && !failure) failure = new Error(`${dir} still exists`);
      } catch (error) {
        record(label, "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
  }

  const summary = {
    ok: failure === null && checks.every((entry) => entry.status === "pass"),
    mode: "ws-switch-workspaces",
    task: "E2E-07",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(50) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_WS_SWITCH_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_WS_SWITCH_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[ws-switch] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
