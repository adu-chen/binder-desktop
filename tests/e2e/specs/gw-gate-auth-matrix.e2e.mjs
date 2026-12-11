#!/usr/bin/env node
/**
 * E2E-02 — cloud/dev-gateway gate state matrix (401 / 402 / 403 / 200).
 *
 * Drives the real dev-gateway through its public HTTP + admin override APIs:
 *   - seeded account                         -> 200
 *   - missing / invalid / revoked token      -> 401
 *   - daily_quota_override = 0               -> 402 quota_exceeded
 *   - user status suspended / banned         -> 403 suspended
 *   - clearing each override                 -> 200 again
 *
 * Then stops the gateway and asserts process group, port and GW_DATA_DIR cleanup.
 *
 * Run:
 *   node tests/e2e/specs/gw-gate-auth-matrix.e2e.mjs
 *
 * Exit code: 0 all checks pass, 1 any failure.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { createGatewayHarness } from "../helpers/gateway_harness.mjs";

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
  throw new Error(`gateway port ${port} is still listening after cleanup`);
}

async function expectGate(gateway, token, expectedStatus, expectedReason = null) {
  const response = await gateway.checkGate(token);
  assert.equal(
    response.status,
    expectedStatus,
    `expected gate HTTP ${expectedStatus}, got ${response.status}: ${JSON.stringify(response.body)}`,
  );
  if (expectedReason !== null) {
    assert.equal(
      response.body?.reason,
      expectedReason,
      `expected reason ${expectedReason}, got ${response.body?.reason}`,
    );
  }
  return { status: response.status, reason: response.body?.reason ?? null };
}

let shuttingDown = false;

async function main() {
  const startedAt = Date.now();
  let gateway = null;

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[auth-matrix] ${signal} received; cleaning up before exit ${exitCode}...`);
    Promise.resolve()
      .then(async () => {
        if (gateway) await gateway.stop().catch(() => {});
      })
      .finally(() => process.exit(exitCode));
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    gateway = createGatewayHarness();
    let account = null;

    await check("gateway_start_health", async () => {
      const startup = await gateway.start();
      const health = await gateway.health();
      assert.equal(health.status, 200, `GET /health expected 200, got ${health.status}`);
      assert.equal(health.body?.ok, true, "GET /health body.ok must be true");
      return { pid: startup.pid, port: startup.port, readyMs: startup.readyMs };
    });

    await check("seed_account_gate_200", async () => {
      account = await gateway.seedAccount("gate-auth-matrix@example.test");
      return { userId: account.userId, ...(await expectGate(gateway, account.token, 200)) };
    });

    await check("missing_token_401", async () => expectGate(gateway, undefined, 401));

    await check("invalid_token_401", async () =>
      expectGate(gateway, gateway.injectUnauthorized(), 401, "invalid_or_expired_token"));

    await check("revoked_token_401", async () => {
      const revoked = await gateway.injectRevokedToken("gate-auth-revoked@example.test");
      return expectGate(gateway, revoked, 401, "invalid_or_expired_token");
    });

    await check("quota_exceeded_402", async () => {
      const body = await gateway.injectQuotaExceeded(account.userId);
      assert.equal(body?.override?.daily_quota_override, 0, "daily_quota_override must be 0");
      return { limit: body.override.daily_quota_override, ...(await expectGate(gateway, account.token, 402, "quota_exceeded")) };
    });

    await check("quota_cleared_200", async () => {
      const body = await gateway.clearQuotaExceeded(account.userId);
      assert.equal(body?.override?.daily_quota_override, null, "daily_quota_override must be null");
      return expectGate(gateway, account.token, 200);
    });

    await check("suspended_403", async () => {
      const body = await gateway.injectSuspended(account.userId);
      assert.equal(body?.override?.status, "suspended", "override status must be suspended");
      return expectGate(gateway, account.token, 403, "suspended");
    });

    await check("suspended_cleared_200", async () => {
      const body = await gateway.clearSuspended(account.userId);
      assert.equal(body?.override?.status, "active", "override status must be active");
      return expectGate(gateway, account.token, 200);
    });

    await check("banned_403", async () => {
      const body = await gateway.injectBanned(account.userId);
      assert.equal(body?.override?.status, "banned", "override status must be banned");
      const response = await gateway.checkGate(account.token);
      assert.equal(
        response.status,
        403,
        `expected 403 for banned user, got ${response.status}: ${JSON.stringify(response.body)}`,
      );
      // The gateway is converging on a distinct "banned" reason (GW-GATE-BAN-REASON-01);
      // accept "suspended" during the transition so this matrix is not coupled to that rollout.
      assert.ok(
        ["banned", "suspended"].includes(response.body?.reason),
        `expected reason banned or suspended, got ${response.body?.reason}`,
      );
      return { status: response.status, reason: response.body.reason };
    });

    await check("banned_cleared_200", async () => {
      await gateway.clearSuspended(account.userId);
      return expectGate(gateway, account.token, 200);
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
    if (gateway?.running) {
      try {
        await gateway.stop();
        record("gateway_cleanup_finally", "pass", { stopped: true });
      } catch (error) {
        record("gateway_cleanup_finally", "fail", { error: error instanceof Error ? error.message : String(error) });
        if (!failure) failure = error;
      }
    }
  }

  const summary = {
    ok: failure === null && checks.every((entry) => entry.status === "pass"),
    mode: "gate-auth-matrix",
    task: "E2E-02",
    node: process.version,
    platform: process.platform,
    totalMs: Date.now() - startedAt,
    checks,
    error: failure ? (failure instanceof Error ? failure.message : String(failure)) : null,
  };
  console.log("");
  console.log(`RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.totalMs} ms)`);
  console.log("--- E2E_AUTH_MATRIX_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_AUTH_MATRIX_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`[auth-matrix] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
