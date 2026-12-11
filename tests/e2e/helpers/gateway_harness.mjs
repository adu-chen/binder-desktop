#!/usr/bin/env node
/**
 * QA-E2E-PREP-01 — reusable E2E orchestrator for `cloud/dev-gateway`.
 *
 * Zero external dependencies: Node builtins + global fetch only.
 *
 * What it does
 * ------------
 *  - allocates a free 127.0.0.1 port, then spawns the REAL gateway
 *    (`cloud/dev-gateway/server.mjs`) as a detached process group;
 *  - gives every run an isolated SQLite data directory (`GW_DATA_DIR` via
 *    `fs.mkdtemp(os.tmpdir() + "/binder-e2e-gw-")`) and a random admin token;
 *  - never loads `cloud/dev-gateway/.env` (node is spawned directly, no
 *    `--env-file`), so local secrets are never a dependency;
 *  - polls `GET /health` until `{ ok: true }`, recording `readyMs`;
 *  - captures bounded stdout/stderr (last ~200 lines / 32 KiB) and exposes
 *    `harness.logs()`;
 *  - seeds accounts, revokes sessions, injects 401/402/403 gate outcomes through
 *    the public HTTP API (including the admin override route);
 *  - tears everything down through the process group (SIGTERM -> SIGKILL),
 *    verifies child exit, port closure and process-group disappearance, and
 *    removes the temp data dir (unless `keepDataDir: true`).
 *
 * Public API
 * ----------
 *   export class GatewayHarness
 *   export function createGatewayHarness(options)
 *   export function getFreePort()
 *   export async function runSelfCheck(options)
 *
 * `createGatewayHarness` options
 * ------------------------------
 *   repoRoot          absolute repo root (default: three levels above this file)
 *   port              first port to try (default: OS-assigned free port)
 *   startupTimeoutMs  readiness deadline (default 20000)
 *   stopTimeoutMs     SIGTERM grace before SIGKILL (default 3000)
 *   killTimeoutMs     wait after SIGKILL (default 2000)
 *   portCloseTimeoutMs wait for the port to close during stop (default 5000)
 *   maxStartAttempts  attempts on EADDRINUSE / occupied port (default 3)
 *   env               explicit child-env overrides; applied last and win
 *   keepDataDir       keep the temp data dir (default false)
 *   dataDir           explicit data dir (created if missing, never deleted)
 *   dailyQuota        GW_DAILY_QUOTA value (default 100)
 *   adminToken        64-hex admin token (default: random per run)
 *   masterKey         64-hex GW_MASTER_KEY (default: random per run)
 *   requestTimeoutMs  default per-request timeout (default 5000)
 *   logMaxLines       per-stream captured line cap (default 200)
 *   logMaxBytes       per-stream captured byte cap (default 32768)
 *   suppressGatewayFileLog
 *                     keep the gateway's module-relative JSONL log out of
 *                     `cloud/dev-gateway/.data` (default true; see note below)
 *
 * Isolation note (important)
 * --------------------------
 * `cloud/dev-gateway/server.mjs` writes its `[GW-INVOKE]` JSONL log to
 * `cloud/dev-gateway/.data/gateway.log` — a path relative to the MODULE, not to
 * `GW_DATA_DIR`. The harness therefore sets `GW_LOG_MAX_BYTES=1` by default:
 * the gateway's own "no single record may exceed the cap" guard then skips
 * every append, so no `gateway.log` is written. Caveat: on a clean checkout
 * `server.mjs` still runs `mkdirSync("./.data/")` before that size guard, so an
 * empty (gitignored) `cloud/dev-gateway/.data/` directory may be created; the
 * harness cannot prevent that without changing `cloud/**` (out of scope).
 * Stdout/stderr capture is the harness log source. Pass
 * `suppressGatewayFileLog: false` (or `env: { GW_LOG_MAX_BYTES: "..." }`) if a
 * test really needs the file log and accepts writes under
 * `cloud/dev-gateway/.data/`.
 *
 * Unauthorized-token semantics
 * ----------------------------
 *  - `injectUnauthorized()` returns a fixed, syntactically impossible session
 *    token (gateway session tokens are 48 lowercase hex chars). Passing it to
 *    `checkGate()` always yields HTTP 401.
 *  - Missing-token case: call `checkGate()` with no argument (or `undefined`);
 *    the request body is `{}` and the gateway returns HTTP 401.
 *  - Revoked-token case: `await injectRevokedToken()` seeds an account, logs it
 *    out through `POST /auth/logout`, and returns the revoked token, which
 *    yields HTTP 401.
 *
 * CLI
 * ---
 *   node tests/e2e/helpers/gateway_harness.mjs --self-check
 *     [--keep-data-dir] [--repo-root=<path>] [--port=<n>]
 *     [--startup-timeout-ms=<n>] [--daily-quota=<n>]
 *
 * Importing this module installs no process-level signal handlers; only the
 * CLI self-check installs SIGINT/SIGTERM handlers (stop() -> exit 130/143).
 *
 * Exit codes for --self-check: 0 all checks pass, 1 any check failed,
 * 2 usage error, 130 SIGINT, 143 SIGTERM.
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const SERVER_RELATIVE_PATH = path.join("cloud", "dev-gateway", "server.mjs");
const HOST = "127.0.0.1";

const DEFAULT_STARTUP_TIMEOUT_MS = 20_000;
const DEFAULT_STOP_TIMEOUT_MS = 3_000;
const DEFAULT_KILL_TIMEOUT_MS = 2_000;
const DEFAULT_PORT_CLOSE_TIMEOUT_MS = 5_000;
const DEFAULT_START_ATTEMPTS = 3;
const DEFAULT_DAILY_QUOTA = 100;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_LOG_MAX_LINES = 200;
const DEFAULT_LOG_MAX_BYTES = 32 * 1024;

/** Fixed token that can never match a real session (real tokens are 48 hex chars). */
const INVALID_TOKEN = `e2e-invalid-token-${"z".repeat(48)}`;

const SQLITE_WARNING_RE = /SQLite is an experimental feature/i;
const TRACE_WARNINGS_HINT_RE = /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)$/;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function messageOf(error) {
  if (!error) return "unknown error";
  return error instanceof Error ? error.message : String(error);
}

function round(value) {
  return Number.isFinite(value) ? Math.round(value) : value;
}

function preview(value, maxLength = 500) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const safe = text ?? String(value);
  return safe.length > maxLength ? `${safe.slice(0, maxLength)}…` : safe;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function positiveInt(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new TypeError(`${label} must be a positive integer, got ${preview(value)}`);
  }
  return number;
}

function nonNegativeInt(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new TypeError(`${label} must be a non-negative integer, got ${preview(value)}`);
  }
  return number;
}

function normalizePort(value) {
  if (value === undefined || value === null || value === 0) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new TypeError(`port must be an integer in 1..65535, got ${preview(value)}`);
  }
  return number;
}

function normalizeTimeout(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new TypeError(`timeout must be a positive number, got ${preview(value)}`);
  }
  return Math.min(Math.max(Math.trunc(number), 1), 2_147_483_647);
}

function hasHeader(headers, name) {
  const wanted = String(name).toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted);
}

function randomHex64() {
  return randomBytes(32).toString("hex");
}

function defaultSelfCheckEmail(prefix) {
  return `${prefix}-${Date.now()}-${randomBytes(4).toString("hex")}@example.test`;
}

// ---------------------------------------------------------------------------
// Port + process helpers
// ---------------------------------------------------------------------------

/**
 * Allocate a free port by binding a throwaway server to 127.0.0.1:0, reading
 * the assigned port, then closing the listener. There is an unavoidable
 * close->spawn race; callers must handle EADDRINUSE by allocating a new port.
 */
export function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : null;
      server.close((error) => {
        if (error) reject(error);
        else if (!port) reject(new Error("getFreePort(): server.address() returned no port"));
        else resolve(port);
      });
    });
  });
}

/** True when something accepts TCP connections on 127.0.0.1:port. */
function isPortOpen(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

/** Poll until nothing listens on port, or the timeout elapses. */
async function waitForPortClosed(port, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started <= timeoutMs) {
    if (!(await isPortOpen(port))) {
      return { closed: true, ms: round(Date.now() - started) };
    }
    await sleep(100);
  }
  return { closed: false, ms: round(Date.now() - started) };
}

/** Resolve true once the child has exited (or its spawn failed), false on timeout. */
function waitForExit(child, timeoutMs) {
  if (!child) return Promise.resolve(true);
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("exit", onDone);
      child.removeListener("close", onDone);
      child.removeListener("error", onDone);
      resolve(exited);
    };
    const onDone = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onDone);
    child.once("close", onDone);
    // A failed spawn may emit only "error" and never "exit".
    child.once("error", onDone);
  });
}

/**
 * Wait (briefly) for the child's stdio pipes to close after the process exits,
 * so a final stderr chunk (e.g. the EADDRINUSE stack) is not truncated.
 */
function waitForChildClose(child, timeoutMs = 250) {
  if (!child || child.__harnessClosed) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (closed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener("close", onClose);
      resolve(closed);
    };
    const onClose = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("close", onClose);
  });
}

/** `process.kill(-pid, 0)` throws ESRCH once the whole process group is gone. */
function isProcessGroupAlive(pid) {
  if (!pid || process.platform === "win32") return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

// ---------------------------------------------------------------------------
// Bounded, noise-filtered output capture
// ---------------------------------------------------------------------------

function filterLogNoise(lines) {
  const out = [];
  let skipTraceHint = false;
  for (const line of lines) {
    if (SQLITE_WARNING_RE.test(line)) {
      skipTraceHint = true;
      continue;
    }
    if (skipTraceHint && TRACE_WARNINGS_HINT_RE.test(line.trim())) {
      skipTraceHint = false;
      continue;
    }
    skipTraceHint = false;
    out.push(line);
  }
  return out;
}

/** Keeps at most `maxLines` complete lines and ~`maxBytes` of UTF-8 output. */
class BoundedLog {
  constructor({ maxLines = DEFAULT_LOG_MAX_LINES, maxBytes = DEFAULT_LOG_MAX_BYTES } = {}) {
    this.maxLines = maxLines;
    this.maxBytes = maxBytes;
    this.lines = [];
    this.partial = "";
    this.bytes = 0;
    this.closed = false;
    this.decoder = new StringDecoder("utf8");
  }

  push(chunk) {
    if (this.closed) return;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    this.append(this.decoder.write(buffer));
  }

  append(text) {
    if (!text) return;
    const combined = this.partial + text;
    const parts = combined.split("\n");
    this.partial = parts.pop() ?? "";
    for (const line of parts) this.pushLine(line);
    this.trim();
  }

  pushLine(line) {
    this.lines.push(line);
    this.bytes += Buffer.byteLength(line, "utf8") + 1;
  }

  trim() {
    const partialBytes = Buffer.byteLength(this.partial, "utf8");
    while (
      this.lines.length > 0
      && (this.lines.length > this.maxLines || this.bytes + partialBytes > this.maxBytes)
    ) {
      const removed = this.lines.shift();
      this.bytes -= Buffer.byteLength(removed, "utf8") + 1;
    }
    if (this.bytes < 0) this.bytes = 0;
  }

  flush() {
    if (this.closed) return;
    const rest = this.decoder.end();
    if (rest) this.append(rest);
    this.closed = true;
  }

  allLines() {
    return [...this.lines, ...(this.partial ? [this.partial] : [])];
  }

  text({ raw = false } = {}) {
    const lines = raw ? this.allLines() : filterLogNoise(this.allLines());
    return lines.join("\n").trimEnd();
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/**
 * Lifecycle wrapper around one real `cloud/dev-gateway/server.mjs` process.
 * One instance drives at most one gateway process; no restart after stop().
 */
export class GatewayHarness {
  constructor(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("GatewayHarness options must be an object");
    }
    this.options = {
      repoRoot: path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT),
      port: normalizePort(options.port),
      startupTimeoutMs: positiveInt(options.startupTimeoutMs, DEFAULT_STARTUP_TIMEOUT_MS, "startupTimeoutMs"),
      stopTimeoutMs: positiveInt(options.stopTimeoutMs, DEFAULT_STOP_TIMEOUT_MS, "stopTimeoutMs"),
      killTimeoutMs: positiveInt(options.killTimeoutMs, DEFAULT_KILL_TIMEOUT_MS, "killTimeoutMs"),
      portCloseTimeoutMs: positiveInt(
        options.portCloseTimeoutMs,
        DEFAULT_PORT_CLOSE_TIMEOUT_MS,
        "portCloseTimeoutMs",
      ),
      maxStartAttempts: positiveInt(options.maxStartAttempts, DEFAULT_START_ATTEMPTS, "maxStartAttempts"),
      env: options.env && typeof options.env === "object" && !Array.isArray(options.env)
        ? { ...options.env }
        : {},
      keepDataDir: options.keepDataDir === true,
      dataDir: options.dataDir ? path.resolve(String(options.dataDir)) : null,
      dailyQuota: nonNegativeInt(options.dailyQuota, DEFAULT_DAILY_QUOTA, "dailyQuota"),
      adminToken: options.adminToken === undefined ? randomHex64() : String(options.adminToken),
      masterKey: options.masterKey === undefined ? randomHex64() : String(options.masterKey),
      requestTimeoutMs: positiveInt(options.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, "requestTimeoutMs"),
      logMaxLines: positiveInt(options.logMaxLines, DEFAULT_LOG_MAX_LINES, "logMaxLines"),
      logMaxBytes: positiveInt(options.logMaxBytes, DEFAULT_LOG_MAX_BYTES, "logMaxBytes"),
      suppressGatewayFileLog: options.suppressGatewayFileLog !== false,
    };

    this.repoRoot = this.options.repoRoot;
    this.port = this.options.port;
    this.pid = null;
    this.dataDir = this.options.dataDir;
    this.adminToken = this.options.adminToken;
    this.readyMs = null;
    this.lastCleanup = null;

    this._masterKey = this.options.masterKey;
    this._ownsDataDir = this.options.dataDir === null;
    this._child = null;
    this._startCalled = false;
    this._ready = false;
    this._everSpawned = false;
    this._exit = null;
    this._spawnError = null;
    this._stopTask = null;
    this._aborted = false;
    this._startAttempts = [];
    this._stdout = this._newLog();
    this._stderr = this._newLog();
  }

  get url() {
    return this.port ? `http://${HOST}:${this.port}` : null;
  }

  get running() {
    return Boolean(this._child) && this._child.exitCode === null && this._child.signalCode === null;
  }

  _newLog() {
    return new BoundedLog({ maxLines: this.options.logMaxLines, maxBytes: this.options.logMaxBytes });
  }

  _resetLogs() {
    this._stdout = this._newLog();
    this._stderr = this._newLog();
  }

  _flushLogs() {
    this._stdout.flush();
    this._stderr.flush();
  }

  /**
   * Bounded capture from the child's stdout/stderr (last ~200 lines / 32 KiB
   * per stream). Node's experimental-SQLite warning noise is filtered by
   * default; pass `{ raw: true }` to keep it.
   *
   * @param {{ stream?: "all"|"stdout"|"stderr", raw?: boolean }} [options]
   * @returns {string}
   */
  logs({ stream = "all", raw = false } = {}) {
    const stdout = this._stdout.text({ raw });
    const stderr = this._stderr.text({ raw });
    if (stream === "stdout") return stdout;
    if (stream === "stderr") return stderr;
    const sections = [];
    if (stdout) sections.push(`[stdout]\n${stdout}`);
    if (stderr) sections.push(`[stderr]\n${stderr}`);
    return sections.join("\n");
  }

  /** Last `maxLines` captured lines (both streams), for failure messages. */
  logsTail(maxLines = 80) {
    const combined = this.logs({ raw: false });
    if (!combined) return "";
    return combined.split("\n").slice(-maxLines).join("\n");
  }

  async _prepareDataDir() {
    if (this.options.dataDir) {
      this.dataDir = this.options.dataDir;
      await fsp.mkdir(this.dataDir, { recursive: true });
      return;
    }
    this.dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-gw-"));
  }

  _buildEnv() {
    const env = {};
    // Never inherit a caller's GW_* configuration keys: every gateway knob is
    // explicit below. This also keeps cloud/dev-gateway/.env out of play
    // (node is spawned directly, with no --env-file). Non-GW provider variables
    // (e.g. OPENAI_API_KEY) may pass through but the gateway never reads them.
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith("GW_")) continue;
      if (value !== undefined) env[key] = value;
    }
    env.GW_HOST = HOST;
    env.GW_PORT = String(this.port);
    env.GW_DATA_DIR = this.dataDir;
    env.GW_ADMIN_TOKEN = this.adminToken;
    env.GW_MASTER_KEY = this._masterKey;
    env.GW_DAILY_QUOTA = String(this.options.dailyQuota);
    env.NO_COLOR = "1";
    if (this.options.suppressGatewayFileLog) {
      // server.mjs skips any record larger than GW_LOG_MAX_BYTES before it
      // appends, so a 1-byte cap prevents writes to its module-relative
      // `cloud/dev-gateway/.data/gateway.log`. See the header note.
      env.GW_LOG_MAX_BYTES = "1";
    }
    for (const [key, value] of Object.entries(this.options.env)) {
      if (value !== undefined) env[key] = String(value);
    }
    return env;
  }

  _wireChild(child) {
    child.stdout?.on("data", (chunk) => this._stdout.push(chunk));
    child.stderr?.on("data", (chunk) => this._stderr.push(chunk));
    child.once("error", (error) => {
      if (this._child === child) this._spawnError = error;
    });
    child.once("exit", (code, signal) => {
      if (this._child !== child) return;
      this._exit = { code, signal, at: Date.now() };
    });
    child.once("close", () => {
      child.__harnessClosed = true;
      if (this._child === child) this._flushLogs();
    });
  }

  _startupFailure(summary, port) {
    const exit = this._exit;
    const tail = this.logsTail(80);
    const lines = [summary];
    lines.push(`port=${port} pid=${this.pid ?? "n/a"}`);
    if (this._spawnError) lines.push(`spawn error: ${messageOf(this._spawnError)}`);
    if (exit) lines.push(`child exit: code=${exit.code} signal=${exit.signal}`);
    lines.push("--- gateway stdout/stderr (tail) ---");
    lines.push(tail || "(no output captured)");
    const error = new Error(lines.join("\n"));
    error.name = "GatewayStartupError";
    error.port = port;
    error.pid = this.pid;
    error.exit = exit;
    error.logsTail = tail;
    error.logs = this.logs();
    return error;
  }

  async _waitForReady(port, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastRequestError = null;
    while (Date.now() < deadline) {
      if (this._spawnError) throw this._startupFailure("gateway process failed to spawn", port);
      if (this._exit) throw this._startupFailure("gateway process exited before becoming ready", port);

      const remaining = Math.max(50, deadline - Date.now());
      let response = null;
      try {
        response = await this.health({ timeoutMs: Math.min(1_000, remaining) });
      } catch (error) {
        lastRequestError = error;
      }
      if (response?.status === 200 && response.body?.ok === true) {
        // A foreign listener could theoretically race us onto the port. Give
        // the child one event-loop tick to report EADDRINUSE, then accept.
        await sleep(25);
        if (this._exit) throw this._startupFailure("gateway process exited during readiness", port);
        return response;
      }
      await sleep(Math.min(100, Math.max(10, deadline - Date.now())));
    }
    const error = this._startupFailure(
      `timed out after ${timeoutMs}ms waiting for GET /health to return { ok: true }`,
      port,
    );
    error.lastRequestError = messageOf(lastRequestError);
    throw error;
  }

  async _pickPort(attempt) {
    if (attempt === 1 && this.options.port) return this.options.port;
    return getFreePort();
  }

  _resetForRetry() {
    this._child = null;
    this._exit = null;
    this._spawnError = null;
    this._ready = false;
    this.readyMs = null;
    this._resetLogs();
  }

  _enrichStartError(error, { attempt, port, tail, eaddrInUse, termination }) {
    const parts = [
      `Gateway failed to start on ${HOST}:${port} (attempt ${attempt}/${this.options.maxStartAttempts})`,
      `reason: ${messageOf(error)}`,
    ];
    if (this._spawnError) parts.push(`spawn error: ${messageOf(this._spawnError)}`);
    if (this._exit) parts.push(`child exit: code=${this._exit.code} signal=${this._exit.signal}`);
    if (eaddrInUse) parts.push("detected EADDRINUSE / address already in use");
    if (termination && termination.processGroupGone === false) {
      parts.push("process group is still alive after cleanup");
    }
    parts.push(`pid=${this.pid ?? "n/a"} port=${port}`);
    parts.push("--- gateway stdout/stderr (tail) ---");
    parts.push(tail || "(no output captured)");
    const enriched = new Error(parts.join("\n"));
    enriched.name = "GatewayStartupError";
    enriched.cause = error;
    enriched.port = port;
    enriched.pid = this.pid;
    enriched.exit = this._exit;
    enriched.logsTail = tail;
    enriched.eaddrInUse = eaddrInUse;
    enriched.attempt = attempt;
    enriched.cleanupHint = termination ?? null;
    return enriched;
  }

  _signalGroup(signal, report, errorKey) {
    const child = this._child;
    if (!child || !child.pid) return false;
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
      return true;
    } catch (error) {
      if (error?.code === "ESRCH") return false; // already gone
      report[errorKey] = `${error?.code ?? error?.name ?? "Error"}: ${messageOf(error)}`;
      try {
        child.kill(signal);
        return true;
      } catch (fallbackError) {
        report[errorKey] += `; fallback child.kill failed: ${fallbackError?.code ?? messageOf(fallbackError)}`;
        return false;
      }
    }
  }

  /**
   * SIGTERM the process group, wait up to stopTimeoutMs, SIGKILL the group and
   * wait up to killTimeoutMs. Then verify the child exited, wait for the port
   * to close, and check that `kill(-pid, 0)` reports ESRCH. Does not remove the
   * data dir. Never throws for a residual process; the report says so.
   */
  async _terminateProcess() {
    const report = {
      started: this._everSpawned,
      pid: this.pid,
      port: this.port,
      childExited: null,
      exitCode: null,
      signal: null,
      termSignalSent: false,
      termSignalError: null,
      killSignalSent: false,
      killSignalError: null,
      termWaitMs: null,
      killWaitMs: null,
      portClosed: null,
      portCloseMs: null,
      portCheckPerformed: false,
      portCheckRequired: Boolean(this._ready),
      processGroupGone: null,
      residualGroup: null,
    };

    if (!this._child && !this._everSpawned) {
      this._flushLogs();
      return report;
    }

    const child = this._child;
    const childNeverSpawned = Boolean(child) && !child.pid && Boolean(this._spawnError);

    if (childNeverSpawned) {
      // spawn() failed (e.g. ENOENT); no OS process exists to reap.
      report.childExited = true;
    } else if (child) {
      const alive = child.exitCode === null && child.signalCode === null;
      if (alive) {
        const termStarted = Date.now();
        report.termSignalSent = this._signalGroup("SIGTERM", report, "termSignalError");
        const exited = await waitForExit(child, this.options.stopTimeoutMs);
        report.termWaitMs = round(Date.now() - termStarted);
        if (!exited) {
          const killStarted = Date.now();
          report.killSignalSent = this._signalGroup("SIGKILL", report, "killSignalError");
          await waitForExit(child, this.options.killTimeoutMs);
          report.killWaitMs = round(Date.now() - killStarted);
        }
      }
      report.childExited = child.exitCode !== null || child.signalCode !== null;
      report.exitCode = child.exitCode;
      report.signal = child.signalCode;
    } else {
      // Previous retry attempt was already reaped.
      report.childExited = true;
    }

    if (child) await waitForChildClose(child);
    this._flushLogs();

    if (this.port) {
      report.portCheckPerformed = true;
      const portStarted = Date.now();
      if (this._ready) {
        const result = await waitForPortClosed(this.port, this.options.portCloseTimeoutMs);
        report.portClosed = result.closed;
        report.portCloseMs = result.ms;
      } else {
        // Startup failed before readiness: the port may be owned by the
        // pre-existing process that caused EADDRINUSE, so never wait the full
        // close timeout (and never treat it as ours to free).
        report.portClosed = !(await isPortOpen(this.port));
        report.portCloseMs = round(Date.now() - portStarted);
      }
    }

    if (this.pid) {
      const groupAlive = isProcessGroupAlive(this.pid);
      report.processGroupGone = !groupAlive;
      if (groupAlive) {
        report.residualGroup = {
          pid: this.pid,
          note: `process.kill(-${this.pid}, 0) still succeeds after SIGTERM/SIGKILL`,
        };
      }
    } else {
      report.processGroupGone = true;
    }

    return report;
  }

  _cleanupDataDir(report) {
    if (!this.dataDir) {
      report.dataDir = null;
      report.dataDirRemoved = null;
      report.dataDirKept = null;
      report.dataDirExists = null;
      return;
    }
    report.dataDir = this.dataDir;
    if (this.options.keepDataDir) {
      report.dataDirKept = true;
      report.dataDirRemoved = false;
      report.dataDirExists = fs.existsSync(this.dataDir);
      return;
    }
    if (!this._ownsDataDir) {
      // Caller supplied the directory: create/use it, but never delete it.
      report.dataDirKept = true;
      report.dataDirPreserved = true;
      report.dataDirRemoved = false;
      report.dataDirExists = fs.existsSync(this.dataDir);
      return;
    }
    // Removal is attempted below (async) before this helper returns a report.
  }

  async _doStop() {
    const started = Date.now();
    const wasReady = this._ready;
    const termination = await this._terminateProcess();
    const report = {
      ...termination,
      ready: wasReady,
      keepDataDir: this.options.keepDataDir,
      dataDir: this.dataDir,
      dataDirRemoved: null,
      dataDirKept: null,
      dataDirExists: null,
      dataDirRemoveError: null,
      stopMs: null,
      failures: [],
      ok: false,
    };

    this._cleanupDataDir(report);
    if (
      this.dataDir
      && this._ownsDataDir
      && !this.options.keepDataDir
      && report.dataDirRemoveError === null
    ) {
      try {
        await fsp.rm(this.dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch (error) {
        report.dataDirRemoveError = `${error?.code ?? error?.name ?? "Error"}: ${messageOf(error)}`;
      }
      report.dataDirExists = fs.existsSync(this.dataDir);
      report.dataDirRemoved = !report.dataDirExists;
      report.dataDirKept = false;
    }

    report.stopMs = round(Date.now() - started);

    if (this._everSpawned) {
      if (report.childExited !== true) report.failures.push("child process did not exit");
      if (report.processGroupGone !== true) report.failures.push("process group still alive after SIGKILL");
      if (wasReady && report.portClosed !== true) report.failures.push(`port ${report.port} is still listening`);
    }
    if (
      this.dataDir
      && this._ownsDataDir
      && !this.options.keepDataDir
      && report.dataDirRemoved !== true
    ) {
      report.failures.push("temporary GW_DATA_DIR was not removed");
    }
    report.ok = report.failures.length === 0;

    this._ready = false;
    this.lastCleanup = report;
    return report;
  }

  /**
   * Idempotent cleanup. Sends SIGTERM to the process group, waits, SIGKILLs if
   * needed, verifies child exit / port closure / process-group disappearance,
   * and removes the temp data dir (unless `keepDataDir`). If any assertion
   * fails, throws an Error named `GatewayCleanupError` with `.cleanup` set.
   *
   * @returns {Promise<object>} cleanup report
   */
  stop() {
    this._aborted = true;
    if (this._stopTask) return this._stopTask;
    this._stopTask = this._doStop().then((report) => {
      if (!report.ok) {
        const error = new Error(`Gateway cleanup failed: ${report.failures.join("; ")}`);
        error.name = "GatewayCleanupError";
        error.cleanup = report;
        throw error;
      }
      return report;
    });
    return this._stopTask;
  }

  /**
   * Spawn the gateway, retrying with a fresh free port when the current port
   * is occupied or the child exits with EADDRINUSE (max `maxStartAttempts`).
   * On failure the thrown error carries exit code/signal and the log tail.
   *
   * @returns {Promise<{pid:number, port:number, url:string, readyMs:number, dataDir:string, startupAttempts:object[]}>}
   */
  async start() {
    if (this._startCalled) throw new Error("GatewayHarness.start() may only be called once");
    if (this._stopTask) throw new Error("Cannot start a GatewayHarness after stop()");
    this._startCalled = true;

    try {
      const serverPath = path.join(this.repoRoot, SERVER_RELATIVE_PATH);
      if (!fs.existsSync(serverPath)) {
        throw new Error(`Gateway entrypoint not found: ${serverPath}`);
      }
      await this._prepareDataDir();

      let lastError = null;
      for (let attempt = 1; attempt <= this.options.maxStartAttempts; attempt += 1) {
        if (this._aborted) throw new Error("GatewayHarness start aborted by stop()");
        const port = await this._pickPort(attempt);
        if (this._aborted) throw new Error("GatewayHarness start aborted by stop()");
        this.port = port;

        if (await isPortOpen(port)) {
          lastError = new Error(
            `Port ${HOST}:${port} is already in use; refusing to spawn on an occupied port.`,
          );
          this._startAttempts.push({
            attempt,
            port,
            outcome: "port_in_use",
            detail: "pre-existing listener; no process was spawned or killed",
          });
          continue;
        }

        this._resetLogs();
        this._exit = null;
        this._spawnError = null;
        this._ready = false;
        const attemptStarted = Date.now();
        const child = spawn(process.execPath, [serverPath], {
          cwd: this.repoRoot,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: this._buildEnv(),
        });
        this._child = child;
        this.pid = child.pid ?? null;
        this._everSpawned = true;
        this._wireChild(child);

        try {
          await this._waitForReady(port, this.options.startupTimeoutMs);
          this._ready = true;
          this.readyMs = round(Date.now() - attemptStarted);
          this._startAttempts.push({
            attempt,
            port,
            outcome: "ready",
            pid: this.pid,
            readyMs: this.readyMs,
          });
          return {
            pid: this.pid,
            port: this.port,
            url: this.url,
            readyMs: this.readyMs,
            dataDir: this.dataDir,
            startupAttempts: this._startAttempts.map((entry) => ({ ...entry })),
          };
        } catch (error) {
          const termination = await this._terminateProcess();
          const rawLogs = this.logs({ raw: true });
          const tail = this.logsTail(80);
          const eaddrInUse = /EADDRINUSE|address already in use/i.test(
            `${rawLogs}\n${messageOf(error)}`,
          );
          const enriched = this._enrichStartError(error, {
            attempt,
            port,
            tail,
            eaddrInUse,
            termination,
          });
          this._startAttempts.push({
            attempt,
            port,
            outcome: "failed",
            error: messageOf(error),
            exit: this._exit,
            eaddrInUse,
            processGroupGone: termination.processGroupGone,
            logsTail: tail,
          });
          lastError = enriched;
          if (
            eaddrInUse
            && attempt < this.options.maxStartAttempts
            && termination.processGroupGone !== false
          ) {
            this._resetForRetry();
            continue;
          }
          break;
        }
      }

      const failure = lastError
        ?? new Error(`Could not start the gateway after ${this.options.maxStartAttempts} attempt(s)`);
      failure.attempts = this._startAttempts.map((entry) => ({ ...entry }));
      failure.logs = this.logs();
      if (!failure.cleanupHint) failure.cleanupHint = null;
      throw failure;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      if (!failure.cleanup) {
        try {
          failure.cleanup = await this.stop();
        } catch (cleanupError) {
          failure.cleanup = cleanupError?.cleanup ?? this.lastCleanup ?? null;
        }
      }
      throw failure;
    }
  }

  _assertReady() {
    if (!this._ready) {
      throw new Error("GatewayHarness is not ready; call `await harness.start()` first");
    }
  }

  /**
   * Generic localhost HTTP helper.
   *
   * @param {string} method
   * @param {string} pathOrUrl
   * @param {{token?:string, body?:any, headers?:Record<string,string>, timeoutMs?:number}} [options]
   * @returns {Promise<{status:number, headers:Record<string,string>, body:any, raw:string}>}
   */
  async request(method, pathOrUrl, options = {}) {
    if (typeof method !== "string" || !method) throw new TypeError("request(): method is required");
    if (typeof pathOrUrl !== "string" || !pathOrUrl) {
      throw new TypeError("request(): path is required");
    }
    const { token, body, headers = {}, timeoutMs } = options;
    const absolute = /^https?:\/\//i.test(pathOrUrl);
    if (!absolute && !this.url) {
      throw new Error("request(): harness has no port yet; call `await harness.start()` first");
    }
    const url = absolute ? pathOrUrl : `${this.url}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

    const requestHeaders = { ...headers };
    let payload;
    if (body !== undefined) {
      payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
      if (!hasHeader(requestHeaders, "content-type")) {
        requestHeaders["Content-Type"] = "application/json";
      }
    }
    if (token !== undefined && token !== null && !hasHeader(requestHeaders, "authorization")) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }

    const effectiveTimeout = normalizeTimeout(timeoutMs, this.options.requestTimeoutMs);
    let response;
    try {
      response = await fetch(url, {
        method: method.toUpperCase(),
        headers: requestHeaders,
        body: payload,
        signal: AbortSignal.timeout(effectiveTimeout),
      });
    } catch (error) {
      const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
      const wrapped = new Error(
        `${method.toUpperCase()} ${url} failed: ${timedOut ? `timed out after ${effectiveTimeout}ms` : messageOf(error)}`,
      );
      wrapped.cause = error;
      throw wrapped;
    }

    const raw = await response.text();
    const responseHeaders = Object.fromEntries(response.headers.entries());
    const contentType = responseHeaders["content-type"] ?? "";
    let parsed = raw;
    if (/application\/json/i.test(contentType)) {
      if (!raw.trim()) {
        parsed = null;
      } else {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
      }
    }
    return { status: response.status, headers: responseHeaders, body: parsed, raw };
  }

  /** GET /health. */
  async health({ timeoutMs } = {}) {
    return this.request("GET", "/health", { timeoutMs });
  }

  /**
   * Gate verdict helper.
   * Omitting `token` exercises the missing-token case and returns HTTP 401.
   */
  async checkGate(token) {
    this._assertReady();
    const body = token ? { token } : {};
    const response = await this.request("POST", "/gate/check", { body });
    return { status: response.status, body: response.body };
  }

  /** POST /auth/login and return `{ email, userId, token, expiresAt }`. */
  async seedAccount(email) {
    this._assertReady();
    if (typeof email !== "string" || !email.trim()) {
      throw new TypeError("seedAccount(email): email must be a non-empty string");
    }
    const normalizedEmail = email.trim();
    const response = await this.request("POST", "/auth/login", { body: { email: normalizedEmail } });
    if (response.status !== 200) {
      throw new Error(
        `seedAccount(${normalizedEmail}) failed: HTTP ${response.status} ${preview(response.raw)}`,
      );
    }
    const { token, userId, expiresAt } = response.body ?? {};
    if (typeof token !== "string" || !token || typeof userId !== "string" || !userId) {
      throw new Error(`seedAccount(${normalizedEmail}) returned an unexpected body: ${preview(response.body)}`);
    }
    return { email: normalizedEmail, userId, token, expiresAt };
  }

  /** Seed several accounts sequentially; returns the same array shape. */
  async seedAccounts(emails) {
    if (!Array.isArray(emails)) throw new TypeError("seedAccounts(emails): emails must be an array");
    const accounts = [];
    for (const email of emails) {
      accounts.push(await this.seedAccount(email));
    }
    return accounts;
  }

  /** POST /auth/logout; asserts HTTP 204. */
  async revokeSession(token) {
    this._assertReady();
    if (typeof token !== "string" || !token) {
      throw new TypeError("revokeSession(token): token must be a non-empty string");
    }
    const response = await this.request("POST", "/auth/logout", { token });
    if (response.status !== 204) {
      throw new Error(`revokeSession() failed: expected HTTP 204, got ${response.status} ${preview(response.raw)}`);
    }
    return { status: response.status };
  }

  /**
   * Fixed token that is guaranteed to yield HTTP 401 from POST /gate/check.
   * Use with `checkGate(token)`; for the missing-token case call
   * `checkGate()` with no argument.
   */
  injectUnauthorized() {
    return INVALID_TOKEN;
  }

  /** Seed an account, revoke its session, and return the (now invalid) token. */
  async injectRevokedToken(email = defaultSelfCheckEmail("e2e-revoked")) {
    const account = await this.seedAccount(email);
    await this.revokeSession(account.token);
    return account.token;
  }

  async _setDailyQuotaOverride(userId, value) {
    this._assertReady();
    if (typeof userId !== "string" || !userId.trim()) {
      throw new TypeError("userId must be a non-empty string");
    }
    const response = await this.request(
      "PUT",
      `/admin/v1/users/${encodeURIComponent(userId.trim())}/override`,
      { token: this.adminToken, body: { daily_quota_override: value } },
    );
    if (response.status !== 200) {
      throw new Error(
        `PUT /admin/v1/users/${userId}/override failed: HTTP ${response.status} ${preview(response.raw)}`,
      );
    }
    return response.body;
  }

  /**
   * Force `daily_quota_override = 0` through the admin API. The user's token
   * then yields HTTP 402 with `reason: "quota_exceeded"` from /gate/check.
   */
  async injectQuotaExceeded(userId) {
    return this._setDailyQuotaOverride(userId, 0);
  }

  /** Restore the default quota (`daily_quota_override: null`); /gate/check returns 200 again. */
  async clearQuotaExceeded(userId) {
    return this._setDailyQuotaOverride(userId, null);
  }

  async _setUserStatusOverride(userId, status) {
    this._assertReady();
    if (typeof userId !== "string" || !userId.trim()) {
      throw new TypeError("userId must be a non-empty string");
    }
    const response = await this.request(
      "PUT",
      `/admin/v1/users/${encodeURIComponent(userId.trim())}/override`,
      { token: this.adminToken, body: { status } },
    );
    if (response.status !== 200) {
      throw new Error(
        `PUT /admin/v1/users/${userId}/override status=${status} failed: HTTP ${response.status} ${preview(response.raw)}`,
      );
    }
    return response.body;
  }

  /**
   * Force `status = suspended` through the admin API. The user's token then
   * yields HTTP 403 with `reason: "suspended"` from /gate/check (not 401/402).
   */
  async injectSuspended(userId) {
    return this._setUserStatusOverride(userId, "suspended");
  }

  async injectBanned(userId) {
    return this._setUserStatusOverride(userId, "banned");
  }

  /** Restore `status = active`; /gate/check returns 200 again (quota override is independent). */
  async clearSuspended(userId) {
    return this._setUserStatusOverride(userId, "active");
  }

  /**
   * Revoke all sessions for a user through the admin API. The next gated app
   * call with the old token yields 401 (unless a dev build auto-logs in again).
   */
  async revokeUserSessions(userId, reason = "e2e") {
    this._assertReady();
    if (typeof userId !== "string" || !userId.trim()) {
      throw new TypeError("userId must be a non-empty string");
    }
    const response = await this.request(
      "POST",
      `/admin/v1/users/${encodeURIComponent(userId.trim())}/revoke-sessions`,
      { token: this.adminToken, body: { reason } },
    );
    if (response.status !== 200) {
      throw new Error(
        `POST /admin/v1/users/${userId}/revoke-sessions failed: HTTP ${response.status} ${preview(response.raw)}`,
      );
    }
    return response.body;
  }
}

/** Convenience factory; see the module header for the full option surface. */
export function createGatewayHarness(options = {}) {
  return new GatewayHarness(options);
}

// ---------------------------------------------------------------------------
// Self-check
// ---------------------------------------------------------------------------

function summarizeCleanup(report) {
  if (!report) return null;
  return {
    started: report.started,
    pid: report.pid,
    port: report.port,
    ready: report.ready,
    childExited: report.childExited,
    exitCode: report.exitCode,
    signal: report.signal,
    termSignalSent: report.termSignalSent,
    killSignalSent: report.killSignalSent,
    termWaitMs: report.termWaitMs,
    killWaitMs: report.killWaitMs,
    processGroupGone: report.processGroupGone,
    residualGroup: report.residualGroup,
    portClosed: report.portClosed,
    portCloseMs: report.portCloseMs,
    dataDir: report.dataDir,
    dataDirRemoved: report.dataDirRemoved,
    dataDirKept: report.dataDirKept,
    dataDirExists: report.dataDirExists,
    dataDirRemoveError: report.dataDirRemoveError,
    stopMs: report.stopMs,
    failures: report.failures,
  };
}

function printSelfCheckSummary(summary) {
  console.log("");
  console.log("Gateway harness self-check (QA-E2E-PREP-01)");
  console.log(
    `  node=${summary.node} platform=${summary.platform} port=${summary.port ?? "n/a"} pid=${summary.pid ?? "n/a"}`,
  );
  for (const check of summary.checks) {
    const detail = check.detail === null || check.detail === undefined ? "" : ` ${preview(check.detail, 300)}`;
    console.log(`  [${check.status.toUpperCase()}] ${check.name}${detail}`);
  }
  if (summary.cleanup) {
    const cleanup = summary.cleanup;
    console.log(
      `  cleanup: exit=${cleanup.childExited} groupGone=${cleanup.processGroupGone} `
      + `portClosed=${cleanup.portClosed} dataDirRemoved=${cleanup.dataDirRemoved} stopMs=${cleanup.stopMs}`,
    );
  }
  console.log(`  RESULT: ${summary.ok ? "PASS" : "FAIL"} (${summary.timing.totalMs} ms)`);
  console.log("--- GATEWAY_HARNESS_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- GATEWAY_HARNESS_JSON_END ---");
}

/**
 * CLI self-check flow. Always stops the gateway (and removes the temp data dir
 * unless `keepDataDir`) before printing `{ ok, checks, cleanup }`; returns the
 * summary object and never calls process.exit().
 *
 * @param {object} [options] same options as createGatewayHarness, plus
 *   `harness` to drive a pre-constructed instance (used by the CLI so signal
 *   handlers can call stop()).
 * @returns {Promise<{ok:boolean, checks:object[], cleanup:object|null}>}
 */
export async function runSelfCheck(options = {}) {
  const harness = options.harness ?? createGatewayHarness(options);
  if (!(harness instanceof GatewayHarness)) {
    throw new TypeError("runSelfCheck(): options.harness must be a GatewayHarness instance");
  }

  const checks = [];
  const wallStarted = Date.now();
  let failed = false;
  let cleanup = null;
  let cleanupError = null;
  let account = null;
  let startupDetail = null;

  const record = (name, ok, detail = null) => {
    checks.push({ name, status: ok ? "pass" : "fail", detail });
    if (!ok) failed = true;
  };
  const skipped = (name, reason) => record(name, false, { skipped: true, reason });
  const run = async (name, fn) => {
    try {
      const detail = await fn();
      record(name, true, detail ?? null);
      return { ok: true, detail };
    } catch (error) {
      record(name, false, { error: messageOf(error) });
      return { ok: false, error };
    }
  };

  try {
    const startup = await run("startup", async () => {
      const info = await harness.start();
      startupDetail = info;
      return {
        pid: info.pid,
        port: info.port,
        url: info.url,
        readyMs: info.readyMs,
        dataDir: info.dataDir,
        attempts: info.startupAttempts?.length ?? 1,
        startupAttempts: info.startupAttempts,
      };
    });

    if (startup.ok) {
      await run("health_ok", async () => {
        const response = await harness.health();
        assert(response.status === 200, `expected GET /health 200, got ${response.status}: ${preview(response.raw)}`);
        assert(response.body?.ok === true, `expected /health body.ok === true, got ${preview(response.body)}`);
        return {
          status: response.status,
          ok: response.body.ok,
          gatewayBuild: typeof response.body.gatewayBuild === "string"
            ? response.body.gatewayBuild.slice(0, 12)
            : null,
        };
      });

      await run("seed_account", async () => {
        account = await harness.seedAccount(defaultSelfCheckEmail("e2e-selfcheck"));
        return { email: account.email, userId: account.userId, expiresAt: account.expiresAt };
      });

      if (account) {
        await run("seeded_account_gate_200", async () => {
          const response = await harness.checkGate(account.token);
          assert(
            response.status === 200,
            `expected /gate/check 200 for seeded account, got ${response.status}: ${preview(response.body)}`,
          );
          assert(
            response.body?.verdict === "passed",
            `expected gate verdict "passed", got ${preview(response.body)}`,
          );
          return {
            status: response.status,
            verdict: response.body.verdict,
            used: response.body.used,
            limit: response.body.limit,
          };
        });
      } else {
        skipped("seeded_account_gate_200", "account seeding failed");
      }

      await run("unauthorized_missing_token_401", async () => {
        const response = await harness.checkGate();
        assert(
          response.status === 401,
          `expected 401 for missing token, got ${response.status}: ${preview(response.body)}`,
        );
        return {
          status: response.status,
          reason: response.body?.reason,
          reauth_required: response.body?.reauth_required,
        };
      });

      await run("unauthorized_invalid_token_401", async () => {
        const token = harness.injectUnauthorized();
        const response = await harness.checkGate(token);
        assert(
          response.status === 401,
          `expected 401 for invalid token, got ${response.status}: ${preview(response.body)}`,
        );
        return {
          status: response.status,
          reason: response.body?.reason,
          tokenLength: token.length,
        };
      });

      await run("unauthorized_revoked_token_401", async () => {
        const token = await harness.injectRevokedToken(defaultSelfCheckEmail("e2e-revoked-selfcheck"));
        const response = await harness.checkGate(token);
        assert(
          response.status === 401,
          `expected 401 for revoked token, got ${response.status}: ${preview(response.body)}`,
        );
        return { status: response.status, reason: response.body?.reason };
      });

      if (account) {
        await run("quota_override_applied_200", async () => {
          const body = await harness.injectQuotaExceeded(account.userId);
          assert(
            body?.override?.daily_quota_override === 0,
            `expected daily_quota_override 0, got ${preview(body)}`,
          );
          return {
            status: 200,
            userId: body.user_id,
            daily_quota_override: body.override.daily_quota_override,
          };
        });

        await run("quota_exceeded_402", async () => {
          const response = await harness.checkGate(account.token);
          assert(
            response.status === 402,
            `expected 402 after quota override, got ${response.status}: ${preview(response.body)}`,
          );
          assert(
            response.body?.reason === "quota_exceeded",
            `expected reason "quota_exceeded", got ${preview(response.body)}`,
          );
          return {
            status: response.status,
            reason: response.body.reason,
            used: response.body.used,
            limit: response.body.limit,
          };
        });

        await run("quota_override_cleared_200", async () => {
          const body = await harness.clearQuotaExceeded(account.userId);
          assert(
            body?.override?.daily_quota_override === null,
            `expected daily_quota_override null, got ${preview(body)}`,
          );
          return { status: 200, daily_quota_override: body.override.daily_quota_override };
        });

        await run("gate_restored_200", async () => {
          const response = await harness.checkGate(account.token);
          assert(
            response.status === 200,
            `expected 200 after clearing quota override, got ${response.status}: ${preview(response.body)}`,
          );
          assert(
            response.body?.verdict === "passed",
            `expected gate verdict "passed", got ${preview(response.body)}`,
          );
          return { status: response.status, verdict: response.body.verdict };
        });

        await run("suspended_403", async () => {
          const body = await harness.injectSuspended(account.userId);
          assert(
            body?.override?.status === "suspended",
            `expected status suspended, got ${preview(body)}`,
          );
          const response = await harness.checkGate(account.token);
          assert(
            response.status === 403,
            `expected 403 for suspended user, got ${response.status}: ${preview(response.body)}`,
          );
          assert(
            response.body?.reason === "suspended",
            `expected reason "suspended", got ${preview(response.body)}`,
          );
          return { status: response.status, reason: response.body.reason };
        });

        await run("suspended_cleared_200", async () => {
          const body = await harness.clearSuspended(account.userId);
          assert(
            body?.override?.status === "active",
            `expected status active, got ${preview(body)}`,
          );
          const response = await harness.checkGate(account.token);
          assert(
            response.status === 200,
            `expected 200 after clearing suspension, got ${response.status}: ${preview(response.body)}`,
          );
          return { status: response.status, verdict: response.body.verdict };
        });
      } else {
        for (const name of [
          "quota_override_applied_200",
          "quota_exceeded_402",
          "quota_override_cleared_200",
          "gate_restored_200",
          "suspended_403",
          "suspended_cleared_200",
        ]) {
          skipped(name, "account seeding failed");
        }
      }
    }
  } catch (error) {
    record("unexpected_error", false, { error: messageOf(error) });
  } finally {
    try {
      cleanup = await harness.stop();
      record("cleanup", cleanup.ok === true, summarizeCleanup(cleanup));
    } catch (error) {
      cleanup = error?.cleanup ?? harness.lastCleanup ?? null;
      cleanupError = error;
      record("cleanup", false, cleanup ? summarizeCleanup(cleanup) : { error: messageOf(error) });
    }
  }

  if (cleanup?.started) {
    record("cleanup_child_exited", cleanup.childExited === true, {
      exitCode: cleanup.exitCode,
      signal: cleanup.signal,
      termWaitMs: cleanup.termWaitMs,
      killWaitMs: cleanup.killWaitMs,
    });
    record("cleanup_process_group_gone", cleanup.processGroupGone === true, {
      pid: cleanup.pid,
      residualGroup: cleanup.residualGroup,
    });
    record("cleanup_port_closed", cleanup.portClosed === true, {
      port: cleanup.port,
      portClosed: cleanup.portClosed,
      portCloseMs: cleanup.portCloseMs,
      required: cleanup.portCheckRequired,
    });
    record("cleanup_data_dir_removed", cleanup.dataDirRemoved === true || cleanup.dataDirKept === true, {
      dataDir: cleanup.dataDir,
      dataDirRemoved: cleanup.dataDirRemoved,
      dataDirKept: cleanup.dataDirKept,
      dataDirExists: cleanup.dataDirExists,
    });
  } else {
    const ok = cleanup?.ok === true;
    record("cleanup_child_exited", ok, { started: false, detail: "no gateway process was spawned" });
    record("cleanup_process_group_gone", ok, { started: false });
    record("cleanup_port_closed", ok, { started: false });
    record("cleanup_data_dir_removed", ok, { started: false });
  }

  const summary = {
    ok: !failed && checks.every((check) => check.status === "pass"),
    mode: "self-check",
    task: "QA-E2E-PREP-01",
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    pid: harness.pid ?? null,
    port: harness.port ?? null,
    dataDir: harness.dataDir ?? null,
    readyMs: harness.readyMs ?? null,
    startup: startupDetail,
    checks,
    cleanup,
    timing: {
      readyMs: harness.readyMs ?? null,
      stopMs: cleanup?.stopMs ?? null,
      totalMs: Date.now() - wallStarted,
    },
    logsTail: failed ? harness.logsTail(60) : null,
  };
  if (cleanupError) summary.cleanupError = messageOf(cleanupError);

  printSelfCheckSummary(summary);
  return summary;
}

// ---------------------------------------------------------------------------
// CLI (--self-check only; no module-level signal handlers)
// ---------------------------------------------------------------------------

function printUsage() {
  console.log("Usage:");
  console.log("  node tests/e2e/helpers/gateway_harness.mjs --self-check [options]");
  console.log("");
  console.log("Options:");
  console.log("  --keep-data-dir                 keep the temp GW_DATA_DIR for inspection");
  console.log("  --repo-root=<path>              repository root (default: auto)");
  console.log("  --port=<n>                      first port to try (default: free port)");
  console.log("  --startup-timeout-ms=<n>        readiness timeout (default: 20000)");
  console.log("  --daily-quota=<n>               GW_DAILY_QUOTA (default: 100)");
  console.log("");
  console.log("Exit codes: 0 pass, 1 check failure, 2 usage error, 130 SIGINT, 143 SIGTERM.");
}

function parseCliNumber(arg, name) {
  const value = Number(arg.slice(arg.indexOf("=") + 1));
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number: ${arg}`);
  return value;
}

function parseCliArgs(argv) {
  const options = {};
  let selfCheck = false;
  let help = false;
  for (const arg of argv) {
    if (arg === "--self-check") selfCheck = true;
    else if (arg === "--keep-data-dir") options.keepDataDir = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg.startsWith("--repo-root=")) options.repoRoot = arg.slice("--repo-root=".length);
    else if (arg.startsWith("--port=")) options.port = parseCliNumber(arg, "--port");
    else if (arg.startsWith("--startup-timeout-ms=")) {
      options.startupTimeoutMs = parseCliNumber(arg, "--startup-timeout-ms");
    } else if (arg.startsWith("--daily-quota=")) {
      options.dailyQuota = parseCliNumber(arg, "--daily-quota");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { selfCheck, help, options };
}

async function main() {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[harness] ${messageOf(error)}`);
    printUsage();
    process.exitCode = 2;
    return;
  }
  if (parsed.help) {
    printUsage();
    return;
  }
  if (!parsed.selfCheck) {
    console.error("[harness] --self-check is required in CLI mode");
    printUsage();
    process.exitCode = 2;
    return;
  }

  const harness = createGatewayHarness(parsed.options);
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const exitCode = signal === "SIGINT" ? 130 : 143;
    console.error(`[harness] ${signal} received; stopping gateway before exit ${exitCode}...`);
    harness.stop().then(
      () => process.exit(exitCode),
      () => process.exit(exitCode),
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  const summary = await runSelfCheck({ ...parsed.options, harness });
  process.exitCode = summary.ok ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[harness] fatal: ${error?.stack ?? error}`);
    process.exitCode = 1;
  });
}
