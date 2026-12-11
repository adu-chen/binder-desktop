#!/usr/bin/env node
/**
 * QA-E2E-SMOKE-01 — macOS application harness for Binder E2E smoke tests.
 *
 * Responsibilities
 * ----------------
 *  - allocate a free 127.0.0.1 port for the in-app E2E control bridge;
 *  - create an isolated temporary `BINDER_DATA_DIR` for workspace.db/doc-runtime;
 *  - launch the real macOS app built with the `e2e-harness` cargo feature,
 *    forcing `BINDER_ACCT_STORE=memory`, `BINDER_E2E_CONTROL_PORT` and
 *    `BINDER_E2E_CONTROL_TOKEN`;
 *  - poll `GET /health` with `x-e2e-token` until `{ ok: true, ready: true }`;
 *  - expose `cmd(op, args)` -> `POST /cmd` (token-authenticated) and return the
 *    command result;
 *  - on `stop()` (and on process exit) SIGTERM/SIGKILL the whole process group,
 *    verify the port is closed and the process group is gone, then remove the
 *    temporary data directory.
 *
 * Binary resolution
 * -----------------
 *  1. `options.appBin` or `BINDER_E2E_APP_BIN` (highest priority);
 *  2. a prebuilt `src-tauri/target/release/bundle/macos/Binder.app` /
 *     `src-tauri/target/release/binder` that contains the E2E bridge marker;
 *  3. when `autoBuild` is enabled (default), run the Appendix B workaround:
 *
 *       VITE_E2E_HARNESS=1 \
 *       CARGO_PROFILE_RELEASE_STRIP=none \
 *       CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=none \
 *       CARGO_INCREMENTAL=0 \
 *       npx tauri build --bundles app --no-sign --ci --features e2e-harness
 *
 * `VITE_E2E_HARNESS=1` is required so the frontend installs `e2eProbe` and
 * calls `e2e_bridge_ready`; the cargo feature alone only compiles the Rust side.
 * The build can take minutes and is skipped when `BINDER_E2E_APP_BIN` is set.
 *
 * CLI
 * ---
 *   node tests/e2e/helpers/app_harness.mjs --self-check
 *     [--app-bin=<path>] [--repo-root=<path>] [--keep-data-dir]
 *     [--startup-timeout-ms=<n>]
 *
 * Exit codes: 0 pass, 1 failure, 2 usage error, 130 SIGINT, 143 SIGTERM.
 * Importing this module installs no process-level signal handlers.
 */

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const HOST = "127.0.0.1";

const DEFAULT_STARTUP_TIMEOUT_MS = 60_000;
const DEFAULT_STOP_TIMEOUT_MS = 3_000;
const DEFAULT_KILL_TIMEOUT_MS = 2_000;
const DEFAULT_PORT_CLOSE_TIMEOUT_MS = 5_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_BUILD_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_LOG_MAX_LINES = 300;
const DEFAULT_LOG_MAX_BYTES = 64 * 1024;
const DEFAULT_BUILD_ATTEMPTS = 1;

const APP_CANDIDATES = [
  "src-tauri/target/release/bundle/macos/Binder.app/Contents/MacOS/binder",
  "src-tauri/target/release/binder",
  "src-tauri/target/debug/bundle/macos/Binder.app/Contents/MacOS/binder",
  "src-tauri/target/debug/binder",
];

const BRIDGE_MARKER = "BINDER_E2E_CONTROL_PORT";
const PROBE_MARKER = "__BINDER_E2E_PROBE__";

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

function preview(value, maxLength = 800) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const safe = text ?? String(value);
  return safe.length > maxLength ? `${safe.slice(0, maxLength)}…` : safe;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function positiveInt(value, fallback, name) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return number;
}

function nonNegativeInt(value, fallback, name) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  return number;
}

function normalizePort(value) {
  if (value === undefined || value === null || value === 0) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new TypeError("port must be an integer in 1..65535");
  }
  return number;
}

function randomToken() {
  return randomBytes(32).toString("hex");
}

function isExecutableFile(file) {
  try {
    return fs.statSync(file).isFile() && (fs.statSync(file).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function binaryContains(file, needle) {
  try {
    return fs.readFileSync(file).includes(Buffer.from(needle, "utf8"));
  } catch {
    return false;
  }
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: HOST, port });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForPortClosed(port, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started <= timeoutMs) {
    if (!(await isPortOpen(port))) return { closed: true, ms: round(Date.now() - started) };
    await sleep(50);
  }
  return { closed: false, ms: round(Date.now() - started) };
}

function waitForExit(child, timeoutMs) {
  if (!child) return Promise.resolve(true);
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    child.once("exit", () => finish(true));
    sleep(timeoutMs).then(() => finish(false));
  });
}

function isProcessGroupAlive(pid) {
  if (!pid || process.platform === "win32") return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

function stopProcessTree(child, signal = "SIGTERM") {
  if (!child || child.exitCode !== null || child.signalCode !== null) return false;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
    return true;
  } catch {
    try {
      child.kill(signal);
      return true;
    } catch {
      return false;
    }
  }
}

async function killProcessTree(child, timeoutMs, killTimeoutMs) {
  const report = { termSent: false, killSent: false, termWaitMs: null, killWaitMs: null };
  if (!child || child.exitCode !== null || child.signalCode !== null) return report;
  const termStarted = Date.now();
  report.termSent = stopProcessTree(child, "SIGTERM");
  const exited = await waitForExit(child, timeoutMs);
  report.termWaitMs = round(Date.now() - termStarted);
  if (!exited) {
    const killStarted = Date.now();
    report.killSent = stopProcessTree(child, "SIGKILL");
    await waitForExit(child, killTimeoutMs);
    report.killWaitMs = round(Date.now() - killStarted);
  }
  return report;
}

class BoundedLog {
  constructor({ maxLines, maxBytes }) {
    this.maxLines = maxLines;
    this.maxBytes = maxBytes;
    this.lines = [];
    this.buffer = "";
    this.decoder = new StringDecoder("utf8");
    this.bytes = 0;
  }

  push(chunk) {
    this.buffer += this.decoder.write(chunk);
    this.bytes += chunk.length;
    this._extract();
    this._trim();
  }

  flush() {
    this.buffer += this.decoder.end();
    this._extract();
  }

  _extract() {
    const parts = this.buffer.split("\n");
    this.buffer = parts.pop() ?? "";
    for (const line of parts) this.lines.push(line);
  }

  _trim() {
    if (this.lines.length > this.maxLines) {
      this.lines.splice(0, this.lines.length - this.maxLines);
    }
    while (this.bytes > this.maxBytes && this.lines.length > 1) {
      const removed = this.lines.shift();
      this.bytes -= Buffer.byteLength(`${removed}\n`, "utf8");
    }
  }

  text() {
    const lines = this.buffer ? [...this.lines, this.buffer] : this.lines;
    return lines.join("\n");
  }
}

// ---------------------------------------------------------------------------
// Bundle metadata (version) — used by the cold-start smoke slice
// ---------------------------------------------------------------------------

export function findBundlePath(executable) {
  let current = path.resolve(String(executable));
  for (;;) {
    if (current.endsWith(".app")) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function readBundleMetadata(executable) {
  const bundlePath = findBundlePath(executable);
  if (!bundlePath) {
    return { bundlePath: null, version: null, buildVersion: null, identifier: null };
  }
  const plistPath = path.join(bundlePath, "Contents", "Info.plist");
  try {
    const text = fs.readFileSync(plistPath, "utf8");
    const read = (key) => {
      const match = text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
      return match ? match[1] : null;
    };
    return {
      bundlePath,
      version: read("CFBundleShortVersionString"),
      buildVersion: read("CFBundleVersion"),
      identifier: read("CFBundleIdentifier"),
    };
  } catch {
    return { bundlePath, version: null, buildVersion: null, identifier: null };
  }
}

// ---------------------------------------------------------------------------
// Binary resolution / optional build
// ---------------------------------------------------------------------------

function normalizeAppExecutable(input, repoRoot) {
  const resolved = path.resolve(repoRoot, input);
  let stats;
  try {
    stats = fs.statSync(resolved);
  } catch {
    throw new Error(`app binary does not exist: ${resolved}`);
  }
  if (stats.isDirectory()) {
    if (resolved.endsWith(".app")) {
      const executable = path.join(resolved, "Contents", "MacOS", "binder");
      if (isExecutableFile(executable)) return executable;
      throw new Error(`.app bundle lacks Contents/MacOS/binder: ${resolved}`);
    }
    throw new Error(`app path is a directory, expected an executable or .app bundle: ${resolved}`);
  }
  if (!isExecutableFile(resolved)) {
    throw new Error(`app binary is not executable: ${resolved}`);
  }
  return resolved;
}

function scanAppCandidates(repoRoot) {
  const found = [];
  for (const relative of APP_CANDIDATES) {
    const full = path.join(repoRoot, relative);
    if (!isExecutableFile(full)) continue;
    found.push({
      path: full,
      relative,
      hasBridge: binaryContains(full, BRIDGE_MARKER),
      hasProbeHint: binaryContains(full, PROBE_MARKER),
    });
  }
  return found;
}

function resolveTauriCommand(repoRoot) {
  const local = path.join(repoRoot, "node_modules", ".bin", "tauri");
  if (isExecutableFile(local)) {
    return { command: local, args: ["build"], shell: false, display: local };
  }
  return { command: process.platform === "win32" ? "npx.cmd" : "npx", args: ["tauri", "build"], shell: false, display: "npx tauri build" };
}

export async function buildE2eApp(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const timeoutMs = positiveInt(options.buildTimeoutMs, DEFAULT_BUILD_TIMEOUT_MS, "buildTimeoutMs");
  const { command, args, display } = resolveTauriCommand(repoRoot);
  const fullArgs = [
    ...args,
    "--bundles",
    "app",
    "--no-sign",
    "--ci",
    "--features",
    "e2e-harness",
  ];
  const env = {
    ...process.env,
    VITE_E2E_HARNESS: "1",
    CARGO_PROFILE_RELEASE_STRIP: "none",
    CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP: "none",
    CARGO_INCREMENTAL: "0",
    NO_COLOR: "1",
    ...(options.buildEnv ?? {}),
  };
  console.error(`[app-harness] building E2E app: ${display} ${fullArgs.slice(args.length).join(" ")}`);
  const child = spawn(command, fullArgs, {
    cwd: repoRoot,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
  let output = "";
  child.stdout?.on("data", (chunk) => {
    output += chunk.toString();
    if (output.length > 200_000) output = output.slice(-200_000);
  });
  child.stderr?.on("data", (chunk) => {
    output += chunk.toString();
    if (output.length > 200_000) output = output.slice(-200_000);
  });
  const started = Date.now();
  const exitCode = await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopProcessTree(child, "SIGKILL");
      reject(new Error(`E2E app build timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
  const durationMs = round(Date.now() - started);
  if (exitCode.code !== 0) {
    const tail = output.trim().split("\n").slice(-80).join("\n");
    throw new Error(
      `E2E app build failed (code=${exitCode.code} signal=${exitCode.signal}, ${durationMs}ms)\n${tail}`,
    );
  }
  const candidates = scanAppCandidates(repoRoot).filter(
    (candidate) => candidate.hasBridge && candidate.relative.startsWith("src-tauri/target/release/"),
  );
  if (candidates.length === 0) {
    throw new Error(
      "E2E app build finished but no executable containing BINDER_E2E_CONTROL_PORT was found; " +
        "check that the build used --features e2e-harness and VITE_E2E_HARNESS=1",
    );
  }
  const preferred = candidates[0];
  console.error(`[app-harness] build ready: ${preferred.path} (${durationMs}ms)`);
  return {
    executable: preferred.path,
    source: "build",
    candidates,
    durationMs,
    buildCommand: `${display} ${fullArgs.slice(args.length).join(" ")}`,
  };
}

export async function resolveAppExecutable(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const explicit = options.appBin ?? process.env.BINDER_E2E_APP_BIN;
  if (explicit) {
    const executable = normalizeAppExecutable(String(explicit), repoRoot);
    return {
      executable,
      source: options.appBin ? "options.appBin" : "BINDER_E2E_APP_BIN",
      hasBridge: binaryContains(executable, BRIDGE_MARKER),
      hasProbeHint: binaryContains(executable, PROBE_MARKER),
    };
  }
  const candidates = scanAppCandidates(repoRoot);
  const releaseCandidates = candidates.filter((candidate) => candidate.relative.startsWith("src-tauri/target/release/"));
  const buildCandidate = releaseCandidates.find((candidate) => candidate.hasBridge);
  if (buildCandidate) {
    return {
      executable: buildCandidate.path,
      source: "prebuilt",
      candidates,
      hasBridge: true,
      hasProbeHint: buildCandidate.hasProbeHint,
    };
  }
  if (options.autoBuild === false) {
    const detail = releaseCandidates.length
      ? releaseCandidates.map((candidate) => `${candidate.relative} (no ${BRIDGE_MARKER})`).join(", ")
      : "no release app candidates found";
    throw new Error(
      `no E2E-enabled release app binary found (${detail}); set BINDER_E2E_APP_BIN or allow autoBuild ` +
        "(debug binaries need a Vite dev server and are not selected automatically)",
    );
  }
  const built = await buildE2eApp({ repoRoot, buildTimeoutMs: options.buildTimeoutMs, buildEnv: options.buildEnv });
  return { ...built, hasBridge: true };
}

// ---------------------------------------------------------------------------
// AppHarness
// ---------------------------------------------------------------------------

export class AppHarness {
  constructor(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("AppHarness options must be an object");
    }
    this.options = {
      repoRoot: path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT),
      appBin: options.appBin ?? null,
      autoBuild: options.autoBuild !== false,
      buildTimeoutMs: positiveInt(options.buildTimeoutMs, DEFAULT_BUILD_TIMEOUT_MS, "buildTimeoutMs"),
      buildEnv: options.buildEnv ?? {},
      port: normalizePort(options.port),
      startupTimeoutMs: positiveInt(options.startupTimeoutMs, DEFAULT_STARTUP_TIMEOUT_MS, "startupTimeoutMs"),
      stopTimeoutMs: positiveInt(options.stopTimeoutMs, DEFAULT_STOP_TIMEOUT_MS, "stopTimeoutMs"),
      killTimeoutMs: positiveInt(options.killTimeoutMs, DEFAULT_KILL_TIMEOUT_MS, "killTimeoutMs"),
      portCloseTimeoutMs: positiveInt(options.portCloseTimeoutMs, DEFAULT_PORT_CLOSE_TIMEOUT_MS, "portCloseTimeoutMs"),
      requestTimeoutMs: positiveInt(options.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, "requestTimeoutMs"),
      maxStartAttempts: positiveInt(options.maxStartAttempts, 3, "maxStartAttempts"),
      env: options.env && typeof options.env === "object" && !Array.isArray(options.env)
        ? { ...options.env }
        : {},
      keepDataDir: options.keepDataDir === true,
      dataDir: options.dataDir ? path.resolve(String(options.dataDir)) : null,
      token: options.token === undefined ? randomToken() : String(options.token),
      logMaxLines: positiveInt(options.logMaxLines, DEFAULT_LOG_MAX_LINES, "logMaxLines"),
      logMaxBytes: positiveInt(options.logMaxBytes, DEFAULT_LOG_MAX_BYTES, "logMaxBytes"),
    };

    this.repoRoot = this.options.repoRoot;
    this.port = this.options.port;
    this.pid = null;
    this.dataDir = this.options.dataDir;
    this.token = this.options.token;
    this.appBin = null;
    this.appBinSource = null;
    this.appBinHasBridge = null;
    this.bundlePath = null;
    this.bundleVersion = null;
    this.bundleBuildVersion = null;
    this.bundleIdentifier = null;
    this.readyMs = null;
    this.lastCleanup = null;
    this.buildInfo = null;

    this._ownsDataDir = this.options.dataDir === null;
    this._child = null;
    this._startCalled = false;
    this._ready = false;
    this._everSpawned = false;
    this._exit = null;
    this._spawnError = null;
    this._stopTask = null;
    this._startAttempts = [];
    this._exitGuard = null;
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

  logs({ stream = "all" } = {}) {
    const stdout = this._stdout.text();
    const stderr = this._stderr.text();
    if (stream === "stdout") return stdout;
    if (stream === "stderr") return stderr;
    const sections = [];
    if (stdout) sections.push(`[stdout]\n${stdout}`);
    if (stderr) sections.push(`[stderr]\n${stderr}`);
    return sections.join("\n");
  }

  logsTail(maxLines = 100) {
    const combined = this.logs();
    if (!combined) return "";
    return combined.split("\n").slice(-maxLines).join("\n");
  }

  async _prepareDataDir() {
    if (this.options.dataDir) {
      this.dataDir = this.options.dataDir;
      await fsp.mkdir(this.dataDir, { recursive: true });
      return;
    }
    this.dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-e2e-app-"));
  }

  _buildEnv() {
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith("BINDER_")) continue;
      if (value !== undefined) env[key] = value;
    }
    env.BINDER_DATA_DIR = this.dataDir;
    env.BINDER_ACCT_STORE = "memory";
    env.BINDER_E2E_CONTROL_PORT = String(this.port);
    env.BINDER_E2E_CONTROL_TOKEN = this.token;
    env.NO_COLOR = "1";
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

  _installExitGuard() {
    if (this._exitGuard) return;
    this._exitGuard = () => {
      try {
        if (this.pid) {
          if (process.platform === "win32") this._child?.kill("SIGKILL");
          else process.kill(-this.pid, "SIGKILL");
        }
      } catch {
        /* already gone */
      }
      if (this._ownsDataDir && this.dataDir && !this.options.keepDataDir) {
        try {
          fs.rmSync(this.dataDir, { recursive: true, force: true });
        } catch {
          /* best effort during process exit */
        }
      }
    };
    process.once("exit", this._exitGuard);
  }

  _removeExitGuard() {
    if (!this._exitGuard) return;
    process.removeListener("exit", this._exitGuard);
    this._exitGuard = null;
  }

  _startupFailure(summary, port) {
    const exit = this._exit;
    const tail = this.logsTail(100);
    const lines = [summary, `port=${port} pid=${this.pid ?? "n/a"} app=${this.appBin ?? "n/a"}`];
    if (this._spawnError) lines.push(`spawn error: ${messageOf(this._spawnError)}`);
    if (exit) lines.push(`child exit: code=${exit.code} signal=${exit.signal}`);
    if (this.appBinHasBridge === false) {
      lines.push(`warning: binary does not contain ${BRIDGE_MARKER}; rebuild with --features e2e-harness`);
    }
    lines.push(`hint: the frontend must be built with VITE_E2E_HARNESS=1 so e2eProbe calls e2e_bridge_ready`);
    lines.push("--- app stdout/stderr (tail) ---");
    lines.push(tail || "(no output captured)");
    const error = new Error(lines.join("\n"));
    error.name = "AppStartupError";
    error.port = port;
    error.pid = this.pid;
    error.exit = exit;
    error.logsTail = tail;
    error.logs = this.logs();
    return error;
  }

  async _waitForReady(port, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastStatus = null;
    let lastError = null;
    while (Date.now() < deadline) {
      if (this._spawnError) throw this._startupFailure("app process failed to spawn", port);
      if (this._exit) throw this._startupFailure("app process exited before becoming ready", port);
      try {
        const response = await this.health({ timeoutMs: Math.min(1_500, Math.max(250, deadline - Date.now())) });
        lastStatus = { status: response.status, body: response.body };
        if (response.status === 200 && response.body?.ok === true && response.body?.ready === true) {
          return response;
        }
      } catch (error) {
        lastError = error;
      }
      await sleep(100);
    }
    const error = this._startupFailure(
      `timed out after ${timeoutMs}ms waiting for GET /health { ok: true, ready: true }`,
      port,
    );
    error.lastStatus = lastStatus;
    error.lastRequestError = messageOf(lastError);
    throw error;
  }

  async start() {
    if (this._startCalled) throw new Error("AppHarness.start() may only be called once");
    if (this._stopTask) throw new Error("Cannot start an AppHarness after stop()");
    this._startCalled = true;

    try {
      const resolved = await resolveAppExecutable({
        repoRoot: this.repoRoot,
        appBin: this.options.appBin,
        autoBuild: this.options.autoBuild,
        buildTimeoutMs: this.options.buildTimeoutMs,
        buildEnv: this.options.buildEnv,
      });
      this.appBin = resolved.executable;
      this.appBinSource = resolved.source;
      this.appBinHasBridge = resolved.hasBridge ?? binaryContains(this.appBin, BRIDGE_MARKER);
      const bundle = readBundleMetadata(this.appBin);
      this.bundlePath = bundle.bundlePath;
      this.bundleVersion = bundle.version;
      this.bundleBuildVersion = bundle.buildVersion;
      this.bundleIdentifier = bundle.identifier;
      if (resolved.source === "build") this.buildInfo = resolved;

      await this._prepareDataDir();
      let lastError = null;
      for (let attempt = 1; attempt <= this.options.maxStartAttempts; attempt += 1) {
        const port = attempt === 1 && this.options.port ? this.options.port : await getFreePort();
        this.port = port;
        if (await isPortOpen(port)) {
          lastError = new Error(`port ${HOST}:${port} is already in use; refusing to spawn on it`);
          this._startAttempts.push({ attempt, port, outcome: "port_in_use" });
          continue;
        }
        this._resetLogs();
        this._exit = null;
        this._spawnError = null;
        this._ready = false;
        const attemptStarted = Date.now();
        const child = spawn(this.appBin, [], {
          cwd: this.repoRoot,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: this._buildEnv(),
        });
        this._child = child;
        this.pid = child.pid ?? null;
        this._everSpawned = true;
        this._wireChild(child);
        this._installExitGuard();
        try {
          await this._waitForReady(port, this.options.startupTimeoutMs);
          this._ready = true;
          this.readyMs = round(Date.now() - attemptStarted);
          this._startAttempts.push({ attempt, port, outcome: "ready", pid: this.pid, readyMs: this.readyMs });
          return {
            pid: this.pid,
            port: this.port,
            url: this.url,
            readyMs: this.readyMs,
            dataDir: this.dataDir,
            appBin: this.appBin,
            appBinSource: this.appBinSource,
            bundlePath: this.bundlePath,
            bundleVersion: this.bundleVersion,
            bundleBuildVersion: this.bundleBuildVersion,
            bundleIdentifier: this.bundleIdentifier,
            startupAttempts: this._startAttempts.map((entry) => ({ ...entry })),
          };
        } catch (error) {
          const termination = await this._terminateProcess();
          const rawLogs = this.logs();
          const occupied = /EADDRINUSE|address already in use/i.test(`${rawLogs}\n${messageOf(error)}`);
          this._startAttempts.push({
            attempt,
            port,
            outcome: "failed",
            error: messageOf(error),
            exit: this._exit,
            occupied,
            processGroupGone: termination.processGroupGone,
            logsTail: this.logsTail(80),
          });
          lastError = error;
          if (occupied && attempt < this.options.maxStartAttempts && termination.processGroupGone !== false) {
            this._child = null;
            this._exit = null;
            this._spawnError = null;
            this._ready = false;
            continue;
          }
          break;
        }
      }
      const failure = lastError ?? new Error("could not start the app");
      failure.attempts = this._startAttempts.map((entry) => ({ ...entry }));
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
    if (!this._ready) throw new Error("AppHarness is not ready; call `await app.start()` first");
  }

  async request(method, pathOrUrl, options = {}) {
    if (typeof method !== "string" || !method) throw new TypeError("request(): method is required");
    if (typeof pathOrUrl !== "string" || !pathOrUrl) throw new TypeError("request(): path is required");
    const absolute = /^https?:\/\//i.test(pathOrUrl);
    if (!absolute && !this.url) {
      throw new Error("request(): harness has no port yet; call `await app.start()` first");
    }
    const url = absolute ? pathOrUrl : `${this.url}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
    const headers = { ...(options.headers ?? {}) };
    headers["x-e2e-token"] = this.token;
    let body;
    if (options.body !== undefined) {
      body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      if (!Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
        headers["Content-Type"] = "application/json";
      }
    }
    const timeoutMs = positiveInt(options.timeoutMs, this.options.requestTimeoutMs, "timeoutMs");
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const wrapped = new Error(`${method} ${url} failed: ${messageOf(error)}`);
      wrapped.cause = error;
      throw wrapped;
    }
    const raw = await response.text();
    let parsed = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = raw;
    }
    const responseHeaders = Object.fromEntries(response.headers.entries());
    return { status: response.status, headers: responseHeaders, body: parsed, raw };
  }

  async health({ timeoutMs } = {}) {
    return this.request("GET", "/health", { timeoutMs });
  }

  /**
   * Run one control command: POST /cmd with `{ op, args, timeoutMs }`.
   * Returns the command `result` payload; throws on HTTP error or `ok: false`.
   */
  async cmd(op, args = {}, options = {}) {
    this._assertReady();
    if (typeof op !== "string" || !op) throw new TypeError("cmd(op, args): op must be a non-empty string");
    if (args === null || typeof args !== "object" || Array.isArray(args)) {
      throw new TypeError("cmd(op, args): args must be an object");
    }
    const commandTimeoutMs = positiveInt(options.timeoutMs, 15_000, "timeoutMs");
    const response = await this.request("POST", "/cmd", {
      body: { op, args, timeoutMs: commandTimeoutMs },
      timeoutMs: commandTimeoutMs + 5_000,
    });
    if (response.status !== 200) {
      const detail = response.body?.error?.message ?? response.body?.error?.code ?? response.raw;
      const error = new Error(`E2E cmd ${op} failed: HTTP ${response.status} ${preview(detail)}`);
      error.name = "AppCommandError";
      error.status = response.status;
      error.op = op;
      error.response = response.body;
      throw error;
    }
    if (response.body?.ok !== true) {
      const code = response.body?.error?.code ?? "E2E_COMMAND_FAILED";
      const message = response.body?.error?.message ?? response.raw;
      const error = new Error(`E2E cmd ${op} failed: ${code}: ${preview(message)}`);
      error.name = "AppCommandError";
      error.code = code;
      error.op = op;
      error.response = response.body;
      throw error;
    }
    return response.body.result;
  }

  ping() {
    return this.cmd("ping");
  }

  getProbe() {
    return this.cmd("getProbe");
  }

  pushDialogPath(targetPath) {
    if (typeof targetPath !== "string" || !targetPath.trim()) {
      throw new TypeError("pushDialogPath(path): path must be a non-empty string");
    }
    return this.cmd("pushDialogPath", { path: targetPath });
  }

  waitForSelector(selector, options = {}) {
    if (typeof selector !== "string" || !selector) {
      throw new TypeError("waitForSelector(selector): selector must be a non-empty string");
    }
    return this.cmd(
      "waitForSelector",
      {
        selector,
        timeoutMs: options.timeoutMs ?? 10_000,
        ...(options.visible === undefined ? {} : { visible: options.visible }),
      },
      { timeoutMs: (options.timeoutMs ?? 10_000) + 5_000 },
    );
  }

  query(selector) {
    if (typeof selector !== "string" || !selector) {
      throw new TypeError("query(selector): selector must be a non-empty string");
    }
    return this.cmd("query", { selector });
  }

  dblclick(selector, options = {}) {
    if (typeof selector !== "string" || !selector) {
      throw new TypeError("dblclick(selector): selector must be a non-empty string");
    }
    return this.cmd("dblclick", {
      selector,
      ...(options.index === undefined ? {} : { index: options.index }),
      ...(options.includeHidden === undefined ? {} : { includeHidden: options.includeHidden }),
    });
  }

  clickAt(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError("clickAt(x, y): coordinates must be finite numbers");
    }
    return this.cmd("clickAt", { x, y });
  }

  selection() {
    return this.cmd("selection");
  }

  windowInfo() {
    return this.cmd("windowInfo");
  }

  frameInfo(options = {}) {
    return this.cmd("frameInfo", {
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
    });
  }

  frameSelection(options = {}) {
    return this.cmd("frameSelection", {
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
    });
  }

  frameClickAt(x, y, options = {}) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError("frameClickAt(x, y): coordinates must be finite numbers");
    }
    return this.cmd("frameClickAt", {
      x,
      y,
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
    });
  }

  frameInsertText(text, options = {}) {
    if (typeof text !== "string" || !text) {
      throw new TypeError("frameInsertText(text): text must be a non-empty string");
    }
    return this.cmd("frameInsertText", {
      text,
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
      ...(options.selector ? { selector: options.selector } : {}),
    });
  }

  frameCommand(command, options = {}) {
    if (typeof command !== "string" || !command) {
      throw new TypeError("frameCommand(command): command must be a non-empty string");
    }
    return this.cmd("frameCommand", {
      command,
      ...(options.value === undefined ? {} : { value: options.value }),
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
    });
  }

  frameKey(key, options = {}) {
    if (typeof key !== "string" || !key) {
      throw new TypeError("frameKey(key): key must be a non-empty string");
    }
    return this.cmd("frameKey", {
      key,
      ...(options.frameSelector ? { frameSelector: options.frameSelector } : {}),
      ...(options.selector ? { selector: options.selector } : {}),
      ...(options.modifiers ? { modifiers: options.modifiers } : {}),
      ...(options.global === undefined ? {} : { global: options.global }),
    });
  }

  async screenshot(filePath) {
    if (typeof filePath !== "string" || !filePath) {
      throw new TypeError("screenshot(filePath): filePath must be a non-empty string");
    }
    const info = await this.windowInfo();
    let windowId = null;
    try {
      const swift = [
        "import CoreGraphics",
        "let list=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as! [[String:Any]]",
        "for w in list { if let owner=w[kCGWindowOwnerName as String] as? String, owner.lowercased() == \"binder\", let number=w[kCGWindowNumber as String] as? Int { print(number); break } }",
      ].join("; ");
      const { stdout } = await execFileAsync("swift", ["-e", swift], { timeout: 20_000 });
      const parsed = Number.parseInt(String(stdout).trim().split(/\s+/)[0] ?? "", 10);
      if (Number.isFinite(parsed) && parsed > 0) windowId = parsed;
    } catch {
      // Fall through to full-screen activation below.
    }
    if (windowId) {
      await execFileAsync("screencapture", ["-x", "-l", String(windowId), filePath], { timeout: 15_000 });
      return { path: filePath, window: info, windowId, clipped: true, activated: false };
    }
    await execFileAsync(
      "osascript",
      ["-e", 'tell application id "com.binder.app" to activate'],
      { timeout: 5_000 },
    ).catch(() => {});
    await sleep(250);
    await execFileAsync("screencapture", ["-x", filePath], { timeout: 15_000 });
    return { path: filePath, window: info, clipped: false, activated: true };
  }

  async _terminateProcess() {
    const report = {
      started: this._everSpawned,
      pid: this.pid,
      port: this.port,
      childExited: null,
      exitCode: null,
      signal: null,
      termSignalSent: false,
      killSignalSent: false,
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
    if (child && !child.pid) {
      // spawn() failed before creating an OS process (e.g. ENOENT).
      report.childExited = true;
    } else if (child) {
      if (child.exitCode === null && child.signalCode === null) {
        const termStarted = Date.now();
        report.termSignalSent = stopProcessTree(child, "SIGTERM");
        const exited = await waitForExit(child, this.options.stopTimeoutMs);
        report.termWaitMs = round(Date.now() - termStarted);
        if (!exited) {
          const killStarted = Date.now();
          report.killSignalSent = stopProcessTree(child, "SIGKILL");
          await waitForExit(child, this.options.killTimeoutMs);
          report.killWaitMs = round(Date.now() - killStarted);
        }
      }
      report.childExited = child.exitCode !== null || child.signalCode !== null;
      report.exitCode = child.exitCode;
      report.signal = child.signalCode;
      await new Promise((resolve) => {
        if (child.__harnessClosed) {
          resolve();
          return;
        }
        child.once("close", resolve);
        sleep(1_000).then(resolve);
      });
    } else {
      report.childExited = true;
    }
    this._flushLogs();
    if (this.port) {
      report.portCheckPerformed = true;
      const started = Date.now();
      if (this._ready) {
        const result = await waitForPortClosed(this.port, this.options.portCloseTimeoutMs);
        report.portClosed = result.closed;
        report.portCloseMs = result.ms;
      } else {
        report.portClosed = !(await isPortOpen(this.port));
        report.portCloseMs = round(Date.now() - started);
      }
    }
    if (this.pid) {
      const groupAlive = isProcessGroupAlive(this.pid);
      report.processGroupGone = !groupAlive;
      if (groupAlive) report.residualGroup = { pid: this.pid };
    } else {
      report.processGroupGone = true;
    }
    return report;
  }

  async _doStop() {
    const started = Date.now();
    const wasReady = this._ready;
    this._removeExitGuard();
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
    if (this.dataDir) {
      if (this.options.keepDataDir) {
        report.dataDirKept = true;
        report.dataDirRemoved = false;
        report.dataDirExists = fs.existsSync(this.dataDir);
      } else if (!this._ownsDataDir) {
        report.dataDirKept = true;
        report.dataDirPreserved = true;
        report.dataDirRemoved = false;
        report.dataDirExists = fs.existsSync(this.dataDir);
      } else {
        try {
          await fsp.rm(this.dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        } catch (error) {
          report.dataDirRemoveError = `${error?.code ?? error?.name ?? "Error"}: ${messageOf(error)}`;
        }
        report.dataDirExists = fs.existsSync(this.dataDir);
        report.dataDirRemoved = !report.dataDirExists;
        report.dataDirKept = false;
      }
    }
    report.stopMs = round(Date.now() - started);
    if (this._everSpawned) {
      if (report.childExited !== true) report.failures.push("app process did not exit");
      if (report.processGroupGone !== true) report.failures.push("app process group still alive");
      if (wasReady && report.portClosed !== true) report.failures.push(`control port ${report.port} still listening`);
    }
    if (this.dataDir && this._ownsDataDir && !this.options.keepDataDir && report.dataDirRemoved !== true) {
      report.failures.push("temporary BINDER_DATA_DIR was not removed");
    }
    report.ok = report.failures.length === 0;
    this._ready = false;
    this.lastCleanup = report;
    return report;
  }

  stop() {
    if (this._stopTask) return this._stopTask;
    this._stopTask = this._doStop().then((report) => {
      if (!report.ok) {
        const error = new Error(`App cleanup failed: ${report.failures.join("; ")}`);
        error.name = "AppCleanupError";
        error.cleanup = report;
        throw error;
      }
      return report;
    });
    return this._stopTask;
  }
}

export function createAppHarness(options = {}) {
  return new AppHarness(options);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function printUsage() {
  console.log("Usage:");
  console.log("  node tests/e2e/helpers/app_harness.mjs --self-check [options]");
  console.log("");
  console.log("Options:");
  console.log("  --app-bin=<path>              app executable or .app bundle (default: BINDER_E2E_APP_BIN / auto-build)");
  console.log("  --repo-root=<path>            repository root (default: auto)");
  console.log("  --keep-data-dir               keep the temporary BINDER_DATA_DIR");
  console.log("  --startup-timeout-ms=<n>      readiness timeout (default: 60000)");
  console.log("");
  console.log("Exit codes: 0 pass, 1 failure, 2 usage error, 130 SIGINT, 143 SIGTERM.");
}

function parseCliArgs(argv) {
  const options = {};
  let selfCheck = false;
  let help = false;
  for (const arg of argv) {
    if (arg === "--self-check") selfCheck = true;
    else if (arg === "--keep-data-dir") options.keepDataDir = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg.startsWith("--app-bin=")) options.appBin = arg.slice("--app-bin=".length);
    else if (arg.startsWith("--repo-root=")) options.repoRoot = arg.slice("--repo-root=".length);
    else if (arg.startsWith("--startup-timeout-ms=")) options.startupTimeoutMs = Number(arg.slice(arg.indexOf("=") + 1));
    else throw new Error(`unknown argument: ${arg}`);
  }
  return { selfCheck, help, options };
}

async function main() {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[app-harness] ${messageOf(error)}`);
    printUsage();
    process.exitCode = 2;
    return;
  }
  if (parsed.help) {
    printUsage();
    return;
  }
  if (!parsed.selfCheck) {
    console.error("[app-harness] --self-check is required in CLI mode");
    printUsage();
    process.exitCode = 2;
    return;
  }
  const app = createAppHarness(parsed.options);
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const code = signal === "SIGINT" ? 130 : 143;
    app.stop().then(
      () => process.exit(code),
      () => process.exit(code),
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  let summary;
  try {
    const startup = await app.start();
    const pong = await app.ping();
    const probe = await app.getProbe();
    const cleanup = await app.stop();
    summary = {
      ok: true,
      mode: "app-self-check",
      task: "QA-E2E-SMOKE-01",
      node: process.version,
      platform: process.platform,
      startup,
      ping: pong,
      probe,
      cleanup,
    };
  } catch (error) {
    try {
      await app.stop();
    } catch {
      /* reported below */
    }
    summary = {
      ok: false,
      mode: "app-self-check",
      task: "QA-E2E-SMOKE-01",
      error: messageOf(error),
      logsTail: app.logsTail(80),
      cleanup: app.lastCleanup ?? null,
    };
  }
  console.log("--- APP_HARNESS_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- APP_HARNESS_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[app-harness] fatal: ${error?.stack ?? error}`);
    process.exitCode = 1;
  });
}
