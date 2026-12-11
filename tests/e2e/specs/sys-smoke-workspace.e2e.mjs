#!/usr/bin/env node
/**
 * QA-E2E-SMOKE-01 — macOS WKWebView workspace smoke test.
 *
 * Links the two harnesses:
 *   - `gateway_harness.mjs` starts the real cloud/dev-gateway on an isolated
 *     port/data dir and proves a seeded account passes `/gate/check`;
 *   - `app_harness.mjs` launches the real Binder macOS app built with the
 *     `e2e-harness` feature, isolated `BINDER_DATA_DIR`, memory account store
 *     and the in-app localhost control bridge.
 *
 * Then, through the app control bridge:
 *   ping -> getProbe (CSP/errors/rejections empty) -> pushDialogPath(corpus dir)
 *   -> click the welcome "打开 / 新建 workspace" button -> waitForSelector for
 *   the workbench, file tree and `standard.docx` -> getProbe again.
 *
 * Finally it stops both harnesses and asserts: app process exited, process
 * group gone, control port closed, app temp data dir removed, workspace temp
 * dir removed, gateway process/port/data dir cleaned.
 *
 * Run:
 *   node tests/e2e/specs/sys-smoke-workspace.e2e.mjs
 *
 * If `BINDER_E2E_APP_BIN` is not set, app_harness auto-builds the E2E app via
 * the Appendix B command (can take minutes). Set it to a prebuilt E2E-enabled
 * `.app`/executable to skip the build.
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
import { createGatewayHarness } from "../helpers/gateway_harness.mjs";
import { createAppHarness } from "../helpers/app_harness.mjs";

const EXPECTED_CORPUS_FILE = "standard.docx";
const WORKBENCH_SELECTOR = '[data-ui-target="workbench-root"]';
const FILE_TREE_SELECTOR = '[data-ui-target="file-tree"]';
const WELCOME_OPEN_SELECTOR = ".welcome .actions button";
const CORPUS_FILE_SELECTOR = `[data-ftn-path="${EXPECTED_CORPUS_FILE}"]`;

const checks = [];
let failure = null;

function record(name, status, detail) {
  checks.push({ name, status, detail: detail ?? null });
  const icon = status === "pass" ? "PASS" : "FAIL";
  console.log(`  [${icon}] ${name}${detail ? ` ${JSON.stringify(detail)}` : ""}`);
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
  throw new Error(`port ${port} is still listening after cleanup`);
}

let shuttingDown = false;

async function main() {
  const startedAt = Date.now();
  let gateway = null;
  let app = null;
  let workspaceDir = null;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[smoke] ${signal} received; cleaning up before exit ${exitCode}...`);
    Promise.resolve()
      .then(async () => {
        if (app?.running) await app.stop().catch(() => {});
        if (gateway) await gateway.stop().catch(() => {});
        if (workspaceDir) await fsp.rm(workspaceDir, { recursive: true, force: true }).catch(() => {});
      })
      .finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-workspace-"));
    await check("generate_corpus_workspace", async () => {
      const corpus = await generateCorpus(workspaceDir);
      assert.equal(corpus.files.length, 9, "expected 9 corpus files");
      assert.equal(corpus.verification.ok, true, "corpus verification must pass");
      const docx = path.join(workspaceDir, EXPECTED_CORPUS_FILE);
      assert.ok(fs.existsSync(docx), `${EXPECTED_CORPUS_FILE} not found`);
      return { workspaceDir, files: corpus.files.length, docxBytes: fs.statSync(docx).size };
    });

    gateway = createGatewayHarness();
    await check("gateway_start_health", async () => {
      const startup = await gateway.start();
      const health = await gateway.health();
      assert.equal(health.status, 200, `gateway /health expected 200, got ${health.status}`);
      assert.equal(health.body?.ok, true, "gateway /health body.ok must be true");
      return { port: startup.port, pid: startup.pid, readyMs: startup.readyMs };
    });

    await check("gateway_seeded_account_gate_200", async () => {
      const account = await gateway.seedAccount("sys-smoke-workspace@example.test");
      const gate = await gateway.checkGate(account.token);
      assert.equal(gate.status, 200, `gate /check expected 200, got ${gate.status}`);
      assert.equal(gate.body?.verdict, "passed", "gate verdict must be passed");
      return { userId: account.userId, status: gate.status, verdict: gate.body.verdict };
    });

    app = createAppHarness();
    await check("app_start_ready", async () => {
      const startup = await app.start();
      assert.equal(typeof startup.pid, "number", "app pid must be a number");
      assert.ok(startup.port > 0, "control port must be allocated");
      return {
        pid: startup.pid,
        port: startup.port,
        readyMs: startup.readyMs,
        appBin: startup.appBin,
        appBinSource: startup.appBinSource,
      };
    });

    await check("ping", async () => {
      const pong = await app.ping();
      assert.equal(pong?.pong, true, "ping result.pong must be true");
      assert.ok(typeof pong.url === "string" && pong.url.length > 0, "ping result.url must be non-empty");
      return { pong: true, url: pong.url, title: pong.title };
    });

    await check("getProbe_initial_empty", async () => {
      const probe = await app.getProbe();
      assert.deepEqual(probe.cspViolations, [], "initial CSP violations must be empty");
      assert.deepEqual(probe.errors, [], "initial runtime errors must be empty");
      assert.deepEqual(probe.rejections, [], "initial unhandled rejections must be empty");
      return { cspViolations: 0, errors: 0, rejections: 0 };
    });

    await check("pushDialogPath_workspace", async () => {
      const pushed = await app.pushDialogPath(workspaceDir);
      assert.ok(pushed.queueLength >= 1, "dialog queue length must be >= 1");
      return { path: workspaceDir, queueLength: pushed.queueLength };
    });

    await check("open_workspace_click", async () => {
      await app.waitForSelector(WELCOME_OPEN_SELECTOR, { timeoutMs: 20_000 });
      const clicked = await app.cmd("click", { selector: WELCOME_OPEN_SELECTOR });
      assert.equal(clicked?.clicked, true, "welcome open button click must succeed");
      return { selector: WELCOME_OPEN_SELECTOR, text: clicked.text };
    });

    await check("workbench_dom_ready", async () => {
      const workbench = await app.waitForSelector(WORKBENCH_SELECTOR, { timeoutMs: 30_000 });
      const tree = await app.waitForSelector(FILE_TREE_SELECTOR, { timeoutMs: 30_000 });
      const docx = await app.waitForSelector(CORPUS_FILE_SELECTOR, { timeoutMs: 30_000 });
      const rootQuery = await app.query(WORKBENCH_SELECTOR);
      assert.equal(rootQuery.count, 1, "workbench root must be unique");
      const fileQuery = await app.query(CORPUS_FILE_SELECTOR);
      assert.equal(fileQuery.count, 1, `${EXPECTED_CORPUS_FILE} must appear once in the file tree`);
      return {
        workbench: workbench.tag,
        fileTree: tree.tag,
        docx: docx.tag,
        workbenchCount: rootQuery.count,
        docxCount: fileQuery.count,
      };
    });

    await check("getProbe_after_open_empty", async () => {
      const probe = await app.getProbe();
      assert.deepEqual(probe.cspViolations, [], "CSP violations after workspace open must be empty");
      assert.deepEqual(probe.errors, [], "runtime errors after workspace open must be empty");
      assert.deepEqual(probe.rejections, [], "unhandled rejections after workspace open must be empty");
      return { cspViolations: 0, errors: 0, rejections: 0 };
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
        childExited: cleanup.childExited,
        processGroupGone: cleanup.processGroupGone,
        portClosed: cleanup.portClosed,
        dataDirRemoved: cleanup.dataDirRemoved,
      };
    });
  } catch (error) {
    failure = error;
  } finally {
    if (app && app.running) {
      try {
        await app.stop();
        record("app_cleanup_finally", "pass", { stopped: true });
      } catch (error) {
        record("app_cleanup_finally", "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
    if (gateway) {
      try {
        const cleanup = await gateway.stop();
        record("gateway_cleanup", cleanup.ok === true ? "pass" : "fail", {
          childExited: cleanup.childExited,
          processGroupGone: cleanup.processGroupGone,
          portClosed: cleanup.portClosed,
          dataDirRemoved: cleanup.dataDirRemoved,
        });
        if (cleanup.ok !== true && !failure) {
          failure = new Error(`gateway cleanup failed: ${cleanup.failures?.join("; ")}`);
        }
      } catch (error) {
        record("gateway_cleanup", "fail", { error: error instanceof Error ? error.message : String(error) });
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
    mode: "smoke",
    task: "QA-E2E-SMOKE-01",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(40) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_SMOKE_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_SMOKE_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[smoke] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
