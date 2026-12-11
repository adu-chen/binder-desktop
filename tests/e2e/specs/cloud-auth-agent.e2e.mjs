#!/usr/bin/env node
/**
 * E2E-04 Slice C — local dev-gateway auth + quota gate + Agent message + telemetry.
 *
 * Runs the real E2E-enabled macOS app against the real local `cloud/dev-gateway`:
 *   1. app boots with `BINDER_GW_URL=<gateway>` (e2e-harness build only) and the
 *      dev account auto-logs in through `/auth/login`; verify the gateway user
 *      detail has an active session and the app shows the dev/authenticated UI;
 *   2. toggle the Strict Opt-in telemetry checkbox via the real label; verify
 *      the UI + isolated preference file flip on and off;
 *   3. inject `daily_quota_override=0`, send an Agent message and assert the
 *      non-retriable 402 quota error is surfaced (no silent success);
 *   4. exercise the 401 state at the gateway boundary with a revoked token.
 *
 * Run:
 *   BINDER_E2E_APP_BIN=src-tauri/target/release/bundle/macos/Binder.app \
 *     node tests/e2e/specs/cloud-auth-agent.e2e.mjs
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

const DEV_EMAIL = "dev@binder.local";
const DEV_USER_ID = `u_${DEV_EMAIL}`;
const TELEMETRY_LABEL = 'label:has(input[aria-label="匿名诊断遥测（Strict Opt-in）"])';
const TELEMETRY_INPUT = '[aria-label="匿名诊断遥测（Strict Opt-in）"]';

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
  throw new Error(`port ${port} is still listening after cleanup`);
}

async function waitFor(app, predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await predicate();
    if (last?.ok) return last;
    await sleep(100);
  }
  throw new Error(`${label} timed out after ${timeoutMs}ms: ${JSON.stringify(last)}`);
}

async function waitForChecked(app, expected, timeoutMs = 10_000) {
  return waitFor(
    app,
    async () => {
      const query = await app.query(TELEMETRY_INPUT);
      return { ok: query.elements?.[0]?.checked === expected, query };
    },
    timeoutMs,
    `telemetry checked=${expected}`,
  );
}

async function waitForText(app, selector, needle, timeoutMs = 15_000) {
  return waitFor(
    app,
    async () => {
      const query = await app.query(selector);
      const text = query.elements?.[0]?.text ?? "";
      return { ok: query.count > 0 && text.includes(needle), query, text };
    },
    timeoutMs,
    `${selector} includes ${needle}`,
  );
}

async function readTelemetryPref(file, expected, timeoutMs = 5_000) {
  return waitFor(
    null,
    async () => {
      try {
        const parsed = JSON.parse(await fsp.readFile(file, "utf8"));
        return { ok: parsed.opt_in === expected, parsed };
      } catch {
        return { ok: false };
      }
    },
    timeoutMs,
    `telemetry pref opt_in=${expected}`,
  );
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
    console.error(`[cloud-auth-agent] ${signal} received; cleaning up before exit ${exitCode}...`);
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
    workspaceDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-cloud-"));
    await check("generate_workspace", async () => {
      const corpus = await generateCorpus(workspaceDir);
      assert.equal(corpus.verification.ok, true, "corpus verification must pass");
      return { workspaceDir, files: corpus.files.length };
    });

    await check("gateway_start_health", async () => {
      gateway = createGatewayHarness();
      const startup = await gateway.start();
      const health = await gateway.health();
      assert.equal(health.status, 200, "gateway /health must be 200");
      assert.equal(health.body?.ok, true, "gateway /health body.ok must be true");
      return { pid: startup.pid, port: startup.port, readyMs: startup.readyMs };
    });

    const telemetryFile = path.join(workspaceDir, "telemetry_opt_in.json");
    await check("app_start_with_local_gateway", async () => {
      app = createAppHarness({
        env: {
          BINDER_GW_URL: gateway.url,
          BINDER_TELEMETRY_CONFIG_PATH: telemetryFile,
        },
      });
      const startup = await app.start();
      return {
        pid: startup.pid,
        port: startup.port,
        readyMs: startup.readyMs,
        gatewayUrl: gateway.url,
        telemetryFile,
      };
    });

    await check("open_workspace", async () => {
      await app.pushDialogPath(workspaceDir);
      await app.waitForSelector(".welcome .actions button", { timeoutMs: 15_000 });
      await app.cmd("click", { selector: ".welcome .actions button" });
      await app.waitForSelector('[data-ui-target="workbench-root"]', { timeoutMs: 20_000 });
      await app.waitForSelector('[data-ui-target="file-tree"]', { timeoutMs: 20_000 });
      return { workbench: true };
    });

    await check("app_shows_dev_authenticated", async () => {
      await app.cmd("click", { selector: '[data-ui-target="nav-settings-btn"]' });
      await app.waitForSelector(".settings-modal", { timeoutMs: 10_000 });
      await app.cmd("insertText", { selector: '[aria-label="搜索设置项"]', text: "账户", clear: true });
      await sleep(300);
      await app.cmd("click", { selector: ".settings-nav-item", index: 0 });
      await app.waitForSelector('[aria-label="登录邮箱"]', { timeoutMs: 1_000 }).catch(() => null);
      const main = await waitForText(app, ".settings-main", "已认证", 10_000);
      assert.ok(main.text.includes("开发模式"), "account page must show dev mode");
      const profile = await app.query(".settings-profile-name");
      assert.ok(profile.count >= 1, "authenticated profile name must render");
      assert.ok(
        (profile.elements?.[0]?.text ?? "").includes("binder.local"),
        `profile must show dev account: ${profile.elements?.[0]?.text}`,
      );
      return { mode: "dev", status: "已认证", profile: profile.elements[0].text };
    });

    await check("dev_login_via_gateway", async () => {
      const detail = await waitFor(
        app,
        async () => {
          const response = await gateway.request(
            "GET",
            `/admin/v1/users/${encodeURIComponent(DEV_USER_ID)}`,
            { token: gateway.adminToken },
          );
          const sessions = response.body?.sessions?.active ?? 0;
          return { ok: response.status === 200 && sessions >= 1, status: response.status, sessions };
        },
        15_000,
        "gateway dev session",
      );
      assert.ok(detail.sessions >= 1, "gateway must have an active dev session");
      return { userId: DEV_USER_ID, sessions: detail.sessions };
    });

    await check("telemetry_strict_opt_in_toggle", async () => {
      await app.cmd("insertText", { selector: '[aria-label="搜索设置项"]', text: "遥测", clear: true });
      await sleep(300);
      await app.cmd("click", { selector: ".settings-nav-item", index: 0 });
      await app.waitForSelector(TELEMETRY_INPUT, { timeoutMs: 10_000 });
      const before = await app.query(TELEMETRY_INPUT);
      assert.equal(before.elements?.[0]?.checked, false, "telemetry must default to off");

      await app.cmd("click", { selector: TELEMETRY_LABEL });
      await waitForChecked(app, true);
      await waitForText(app, ".settings-pill", "已开启", 10_000);
      const on = await readTelemetryPref(telemetryFile, true);
      assert.equal(on.parsed.opt_in, true, "telemetry preference file must persist true");

      await app.cmd("click", { selector: TELEMETRY_LABEL });
      await waitForChecked(app, false);
      await waitForText(app, ".settings-pill", "默认关闭", 10_000);
      const off = await readTelemetryPref(telemetryFile, false);
      assert.equal(off.parsed.opt_in, false, "telemetry preference file must persist false");
      return { defaultOff: true, toggledOn: true, persistedOff: true };
    });

    await check("cloud_402_agent_error", async () => {
      await app.cmd("click", { selector: '[aria-label="关闭设置"]' });
      await sleep(300);
      await app.cmd("click", { selector: '[data-ui-target="nav-agent-btn"]' });
      await sleep(500);
      const empty = await app.query(".agent-empty-primary");
      if (empty.count > 0) await app.cmd("click", { selector: ".agent-empty-primary" });
      await app.waitForSelector(".composer-editor .ProseMirror", { timeoutMs: 15_000 });
      const override = await gateway.injectQuotaExceeded(DEV_USER_ID);
      assert.equal(override?.override?.daily_quota_override, 0, "quota override must be 0");
      const marker = "E2E-04 quota blocked message";
      await app.cmd("insertText", { selector: ".composer-editor .ProseMirror", text: marker });
      await app.cmd("click", { selector: '[aria-label="发送"]' });
      const user = await waitForText(app, ".msg-user", marker, 15_000);
      const error = await waitForText(app, ".msg-error", "额度", 20_000);
      assert.ok(error.text.includes("已用尽") || error.text.includes("额度"), `unexpected quota error: ${error.text}`);
      await gateway.clearQuotaExceeded(DEV_USER_ID);
      return { user: user.text, error: error.text };
    });

    await check("gateway_401_revoked_token", async () => {
      const revoked = await gateway.injectRevokedToken("e2e-04-401@example.test");
      const gate = await gateway.checkGate(revoked);
      assert.equal(gate.status, 401, `revoked token must yield 401, got ${gate.status}`);
      assert.equal(gate.body?.reauth_required, true, "401 must request reauth");
      const revokedSessions = await gateway.revokeUserSessions(DEV_USER_ID);
      assert.ok(revokedSessions.revoked >= 1, "dev user session must be revoked");
      return { status: gate.status, reauthRequired: true, revoked: revokedSessions.revoked };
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
      assert.equal(fs.existsSync(telemetryFile), true, "telemetry pref should remain in temp workspace until cleanup");
      return { stopMs: cleanup.stopMs, portClosed: true, dataDirRemoved: true };
    });

    await check("gateway_cleanup", async () => {
      const port = gateway.port;
      const dataDir = gateway.dataDir;
      const cleanup = await gateway.stop();
      assert.equal(cleanup.ok, true, `gateway cleanup failed: ${cleanup.failures?.join("; ")}`);
      assert.equal(cleanup.childExited, true, "gateway process did not exit");
      assert.equal(cleanup.processGroupGone, true, "gateway process group still alive");
      assert.equal(cleanup.portClosed, true, "gateway port still listening");
      assert.equal(cleanup.dataDirRemoved, true, "GW_DATA_DIR was not removed");
      await assertPortClosed(port);
      assert.equal(fs.existsSync(dataDir), false, `GW_DATA_DIR still exists: ${dataDir}`);
      return { stopMs: cleanup.stopMs, portClosed: true, dataDirRemoved: true };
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
    if (gateway?.running) {
      try {
        await gateway.stop();
        record("gateway_cleanup_finally", "pass", { stopped: true });
      } catch (error) {
        record("gateway_cleanup_finally", "fail", { error: error instanceof Error ? error.message : String(error) });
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
    mode: "cloud-auth-agent",
    task: "E2E-04",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
    appLogsTail: app ? app.logsTail(50) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_CLOUD_AUTH_AGENT_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_CLOUD_AUTH_AGENT_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[cloud-auth-agent] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
