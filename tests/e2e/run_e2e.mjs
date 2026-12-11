#!/usr/bin/env node
/**
 * E2E-02 — sequential runner for `tests/e2e/specs/*.e2e.mjs`.
 *
 * Each spec is a standalone Node process with its own app/gateway harness and
 * cleanup. The runner adds:
 *   - deterministic spec discovery/order;
 *   - per-spec timeout with process-group SIGTERM/SIGKILL;
 *   - aggregate JSON artifacts (`tests/e2e/artifacts/latest.json` + timestamped copy);
 *   - non-zero exit if any spec fails.
 *
 * Zero external dependencies.
 *
 * Usage:
 *   node tests/e2e/run_e2e.mjs
 *   node tests/e2e/run_e2e.mjs --only=cold,auth --repeat=2
 *   node tests/e2e/run_e2e.mjs --json=/tmp/e2e.json
 *   node tests/e2e/run_e2e.mjs --list
 *
 * Options:
 *   --only=<substring[,substring]>   run only specs whose filename matches
 *   --repeat=<n>                     repeat the whole selection n times (default 1)
 *   --timeout-ms=<n>                 per-spec timeout (default 300000)
 *   --json=<path>                    explicit aggregate JSON path (default artifacts/)
 *   --list                           list discovered specs and exit
 *   --keep-going                     keep running after failures (default: true; flag is a no-op)
 *   --help, -h                       show help
 *
 * Exit codes: 0 all pass, 1 any failure, 2 usage error, 130 SIGINT, 143 SIGTERM.
 */

import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const SPEC_DIR = path.join(HERE, "specs");
const ARTIFACT_DIR = path.join(HERE, "artifacts");
const DEFAULT_TIMEOUT_MS = 5 * 60_000;
const MAX_OUTPUT_BYTES = 200_000;

function parseArgs(argv) {
  const options = {
    only: [],
    repeat: 1,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    json: null,
    list: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === "--list") options.list = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--keep-going") {
      // All failures are collected by default; kept for CLI compatibility.
    } else if (arg.startsWith("--only=")) {
      options.only.push(
        ...arg
          .slice("--only=".length)
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      );
    } else if (arg.startsWith("--repeat=")) {
      const value = Number(arg.slice("--repeat=".length));
      if (!Number.isInteger(value) || value < 1) throw new Error("--repeat must be a positive integer");
      options.repeat = value;
    } else if (arg.startsWith("--timeout-ms=")) {
      const value = Number(arg.slice("--timeout-ms=".length));
      if (!Number.isInteger(value) || value < 1000) throw new Error("--timeout-ms must be an integer >= 1000");
      options.timeoutMs = value;
    } else if (arg.startsWith("--json=")) {
      options.json = arg.slice("--json=".length);
      if (!options.json) throw new Error("--json requires a path");
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

async function discoverSpecs(only) {
  const entries = await fsp.readdir(SPEC_DIR, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".e2e.mjs"))
    .map((entry) => entry.name)
    .sort();
  const selected = only.length ? files.filter((name) => only.some((needle) => name.includes(needle))) : files;
  return selected.map((name) => path.join(SPEC_DIR, name));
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

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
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

async function killSpec(child, graceMs = 3_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  stopProcessTree(child, "SIGTERM");
  if (await waitForExit(child, graceMs)) return;
  stopProcessTree(child, "SIGKILL");
  await waitForExit(child, 2_000);
}

let currentChild = null;

async function runSpec(specPath, options) {
  const file = path.basename(specPath);
  const relative = path.relative(REPO_ROOT, specPath);
  const started = Date.now();
  let output = "";
  let timedOut = false;

  console.log(`\n=== ${relative} ===`);
  const child = spawn(process.execPath, [specPath], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });
  currentChild = child;

  const append = (chunk) => {
    const text = chunk.toString();
    output += text;
    if (output.length > MAX_OUTPUT_BYTES) output = output.slice(-MAX_OUTPUT_BYTES);
    process.stdout.write(text);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);

  let timeout = null;
  let killTimer = null;
  const armTimeout = () => {
    timeout = setTimeout(() => {
      timedOut = true;
      console.error(`[e2e-runner] ${relative} timed out after ${options.timeoutMs}ms; sending SIGTERM...`);
      stopProcessTree(child, "SIGTERM");
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          console.error(`[e2e-runner] ${relative} did not exit after timeout; sending SIGKILL...`);
          stopProcessTree(child, "SIGKILL");
        }
      }, 15_000);
      killTimer.unref?.();
    }, options.timeoutMs);
    timeout.unref?.();
  };
  armTimeout();

  const exit = await new Promise((resolve) => {
    child.once("error", (error) => resolve({ code: null, signal: null, error }));
    child.once("exit", (code, signal) => resolve({ code, signal, error: null }));
  });
  if (timeout) clearTimeout(timeout);
  if (killTimer) clearTimeout(killTimer);
  currentChild = null;
  const durationMs = Date.now() - started;

  let childExited = child.exitCode !== null || child.signalCode !== null;
  if (!childExited) {
    await killSpec(child);
    childExited = child.exitCode !== null || child.signalCode !== null;
  }

  const passed = !timedOut && exit.error === null && exit.code === 0 && childExited;
  console.log(
    `--- ${relative}: ${passed ? "PASS" : "FAIL"} (${durationMs}ms, exit=${exit.code ?? "null"}, signal=${exit.signal ?? "null"})`,
  );
  return {
    file,
    relative,
    status: passed ? "passed" : "failed",
    exitCode: exit.code,
    signal: exit.signal,
    timedOut,
    childExited,
    durationMs,
    error: exit.error ? exit.error.message : null,
    outputTail: output.split("\n").slice(-80).join("\n"),
  };
}

function timestampSlug(date) {
  return date.toISOString().replace(/[:.]/g, "-");
}

async function writeArtifacts(summary, explicitJson) {
  await fsp.mkdir(ARTIFACT_DIR, { recursive: true });
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  const written = [];
  if (explicitJson) {
    const target = path.resolve(REPO_ROOT, explicitJson);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, text, "utf8");
    written.push(target);
  } else {
    const timestamped = path.join(ARTIFACT_DIR, `e2e-${timestampSlug(new Date(summary.startedAt))}.json`);
    const latest = path.join(ARTIFACT_DIR, "latest.json");
    await fsp.writeFile(timestamped, text, "utf8");
    await fsp.writeFile(latest, text, "utf8");
    written.push(timestamped, latest);
  }
  return written;
}

function printUsage() {
  console.log("Usage: node tests/e2e/run_e2e.mjs [options]");
  console.log("");
  console.log("Options:");
  console.log("  --only=<substring[,substring]>  run matching specs only");
  console.log("  --repeat=<n>                    repeat selection n times (default 1)");
  console.log("  --timeout-ms=<n>                per-spec timeout (default 300000)");
  console.log("  --json=<path>                   explicit aggregate JSON path");
  console.log("  --list                          list discovered specs");
  console.log("  --help, -h                      show help");
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[e2e-runner] ${error.message}`);
    printUsage();
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    printUsage();
    return;
  }

  const specs = await discoverSpecs(options.only);
  if (specs.length === 0) {
    console.error("[e2e-runner] no specs matched");
    process.exitCode = 1;
    return;
  }
  if (options.list) {
    for (const spec of specs) console.log(path.relative(REPO_ROOT, spec));
    return;
  }

  const startedAt = new Date().toISOString();
  const results = [];
  for (let iteration = 1; iteration <= options.repeat; iteration += 1) {
    for (const spec of specs) {
      console.log(`\n[e2e-runner] iteration ${iteration}/${options.repeat}`);
      results.push({ iteration, ...(await runSpec(spec, options)) });
    }
  }

  const summary = {
    ok: results.every((result) => result.status === "passed"),
    mode: "run-e2e",
    task: "E2E-02",
    node: process.version,
    platform: process.platform,
    startedAt,
    finishedAt: new Date().toISOString(),
    appBin: process.env.BINDER_E2E_APP_BIN ?? null,
    specs: results,
    totals: {
      discovered: specs.length,
      iterations: options.repeat,
      runs: results.length,
      passed: results.filter((result) => result.status === "passed").length,
      failed: results.filter((result) => result.status !== "passed").length,
      durationMs: results.reduce((sum, result) => sum + result.durationMs, 0),
    },
  };

  const written = await writeArtifacts(summary, options.json);
  console.log("");
  console.log("=== E2E summary ===");
  for (const result of results) {
    console.log(
      `  ${result.status === "passed" ? "PASS" : "FAIL"}  ${result.relative}  ${result.durationMs}ms` +
        (result.timedOut ? "  TIMEOUT" : ""),
    );
  }
  console.log(
    `  total: ${summary.totals.passed}/${summary.totals.runs} passed, ${summary.totals.durationMs}ms; artifacts: ${written.join(", ")}`,
  );
  console.log("--- E2E_RUNNER_JSON_BEGIN ---");
  console.log(JSON.stringify(summary, null, 2));
  console.log("--- E2E_RUNNER_JSON_END ---");
  process.exitCode = summary.ok ? 0 : 1;

}

function abortRunner(signal, exitCode) {
  console.error(`[e2e-runner] ${signal}; stopping current spec...`);
  const child = currentChild;
  if (!child) {
    process.exit(exitCode);
    return;
  }
  stopProcessTree(child, "SIGTERM");
  const force = setTimeout(() => {
    stopProcessTree(child, "SIGKILL");
    process.exit(exitCode);
  }, 15_000);
  force.unref?.();
  child.once("exit", () => {
    clearTimeout(force);
    process.exit(exitCode);
  });
}
process.once("SIGINT", () => abortRunner("SIGINT", 130));
process.once("SIGTERM", () => abortRunner("SIGTERM", 143));

main().catch((error) => {
  console.error(`[e2e-runner] fatal: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
