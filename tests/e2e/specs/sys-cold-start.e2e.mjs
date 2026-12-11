#!/usr/bin/env node
/**
 * E2E-02 slice A — cold start + production CSP/version/welcome smoke.
 *
 * Runs against the real E2E-enabled macOS `.app` (production CSP + real WKWebView):
 *   1. launch and wait for the in-app control bridge `{ ok: true, ready: true }`;
 *   2. assert the bundle version (CFBundleShortVersionString, default 0.1.0);
 *   3. assert the welcome shell / open-workspace actions / empty recent state;
 *   4. assert `getProbe` has zero CSP violations, runtime errors and unhandled rejections;
 *   5. stop and assert process group, control port and BINDER_DATA_DIR cleanup.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/sys-cold-start.e2e.mjs
 *
 * Env:
 *   BINDER_E2E_APP_BIN            optional prebuilt E2E app
 *   BINDER_E2E_EXPECTED_VERSION   expected CFBundleShortVersionString (default 0.1.0)
 *
 * Exit code: 0 all checks pass, 1 any failure.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { createAppHarness } from "../helpers/app_harness.mjs";

const WELCOME_SELECTOR = ".welcome-shell";
const OPEN_ACTION_SELECTOR = ".welcome .actions button";
const RECENT_EMPTY_SELECTOR = ".welcome .recent-hint";
const EXPECTED_VERSION = process.env.BINDER_E2E_EXPECTED_VERSION ?? "0.1.0";
const MAX_COLD_START_MS = 30_000;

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

async function waitForRecentEmpty(app, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const query = await app.query(RECENT_EMPTY_SELECTOR);
    last = query;
    if (query.count > 0) {
      const text = query.elements?.[0]?.text ?? "";
      if (text.includes("还没有打开过 workspace")) return { count: query.count, text };
    }
    await sleep(100);
  }
  throw new Error(`recent empty hint did not appear within ${timeoutMs}ms: ${JSON.stringify(last)}`);
}

let shuttingDown = false;

async function main() {
  const startedAt = Date.now();
  let app = null;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[cold-start] ${signal} received; cleaning up before exit ${exitCode}...`);
    Promise.resolve()
      .then(async () => {
        if (app?.running) await app.stop().catch(() => {});
      })
      .finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    app = createAppHarness();
    await check("app_cold_start_ready", async () => {
      const startup = await app.start();
      assert.equal(typeof startup.pid, "number", "app pid must be a number");
      assert.ok(startup.port > 0, "control port must be allocated");
      assert.ok(startup.readyMs >= 0, "readyMs must be recorded");
      assert.ok(
        startup.readyMs < MAX_COLD_START_MS,
        `cold start to control bridge ready exceeded ${MAX_COLD_START_MS}ms: ${startup.readyMs}ms`,
      );
      return {
        pid: startup.pid,
        port: startup.port,
        readyMs: startup.readyMs,
        appBin: startup.appBin,
        appBinSource: startup.appBinSource,
        bundleVersion: startup.bundleVersion,
        bundleBuildVersion: startup.bundleBuildVersion,
      };
    });

    await check("bundle_version", async () => {
      assert.equal(
        app.bundleVersion,
        EXPECTED_VERSION,
        `expected CFBundleShortVersionString ${EXPECTED_VERSION}, got ${app.bundleVersion}`,
      );
      assert.equal(app.bundleIdentifier, "com.binder.app", `unexpected bundle identifier: ${app.bundleIdentifier}`);
      return {
        version: app.bundleVersion,
        buildVersion: app.bundleBuildVersion,
        identifier: app.bundleIdentifier,
        bundlePath: app.bundlePath,
      };
    });

    await check("ping", async () => {
      const pong = await app.ping();
      assert.equal(pong?.pong, true, "ping result.pong must be true");
      assert.equal(pong?.url, "tauri://localhost", `expected tauri://localhost, got ${pong?.url}`);
      return { pong: true, url: pong.url, title: pong.title };
    });

    await check("welcome_shell_ready", async () => {
      const welcome = await app.waitForSelector(WELCOME_SELECTOR, { timeoutMs: 15_000 });
      const actions = await app.waitForSelector(OPEN_ACTION_SELECTOR, { timeoutMs: 15_000 });
      const query = await app.query(OPEN_ACTION_SELECTOR);
      assert.ok(query.count >= 1, "welcome open-workspace action must exist");
      return { welcome: welcome.tag, action: actions.tag, actionCount: query.count };
    });

    await check("welcome_recent_empty", async () => {
      const empty = await waitForRecentEmpty(app, 15_000);
      const errors = await app.query(".welcome .recent-error");
      assert.equal(errors.count, 0, "welcome recent list must not be in error state");
      return { hint: empty.text, recentErrorCount: errors.count };
    });

    await check("getProbe_empty", async () => {
      const probe = await app.getProbe();
      assert.deepEqual(probe.cspViolations, [], "CSP violations must be empty");
      assert.deepEqual(probe.errors, [], "runtime errors must be empty");
      assert.deepEqual(probe.rejections, [], "unhandled rejections must be empty");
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
    if (app?.running) {
      try {
        await app.stop();
        record("app_cleanup_finally", "pass", { stopped: true });
      } catch (error) {
        record("app_cleanup_finally", "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
  }

  const summary = {
    ok: failure === null && checks.every((entry) => entry.status === "pass"),
    mode: "cold-start",
    task: "E2E-02",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(40) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_COLD_START_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_COLD_START_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[cold-start] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
