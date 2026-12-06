#!/usr/bin/env node
/**
 * End-to-end offline smoke test for Binder-Eval-32 T1 pipeline:
 * Mock local dev-gateway -> gateway_tee.mjs -> real Rust binder_lib `run_eval_case_from_env`
 * -> score_hard_gates -> score_l2_program -> aggregateReport -> JSON & Markdown report.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUN_EVAL = path.resolve(__dirname, "../run_eval.mjs");
const REPORTS_DIR = path.resolve(__dirname, "../reports");
const REPORT_NAME = "smoke-e2e-verify";

const mockGw = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = req.url || "/";
    if (url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, providers: ["deepseek"] }));
      return;
    }
    if (url === "/auth/login") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ token: "eval-smoke-token", userId: "eval-smoke" }));
      return;
    }
    if (url === "/gate/check") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ verdict: "passed", used: 1, limit: 100 }));
      return;
    }
    if (url === "/invoke/stream") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      });
      res.write('event: chunk\ndata: {"text":"好的，今天先告一段落。"}\n\n');
      res.write(
        'event: done\ndata: {"stop_reason":"stop","usage":{"prompt_tokens":4200,"completion_tokens":12,"cache_read_tokens":2100}}\n\n'
      );
      res.end();
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
});

await new Promise((resolve) => mockGw.listen(0, "127.0.0.1", resolve));
const { port } = mockGw.address();
const mockUrl = `http://127.0.0.1:${port}`;

try {
  const code = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        RUN_EVAL,
        "--cases",
        "E01",
        "--gateway",
        mockUrl,
        "--provider",
        "deepseek",
        "--model",
        "deepseek-chat",
        "--report-name",
        REPORT_NAME,
      ],
      { stdio: "inherit" }
    );
    child.on("error", reject);
    child.on("exit", (c) => resolve(c ?? 1));
  });

  assert.equal(code, 0, `run_eval exited with ${code}`);
  const jsonPath = path.join(REPORTS_DIR, `${REPORT_NAME}.json`);
  const mdPath = path.join(REPORTS_DIR, `${REPORT_NAME}.md`);
  assert.ok(fs.existsSync(jsonPath), "report JSON missing");
  assert.ok(fs.existsSync(mdPath), "report MD missing");

  const report = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  assert.equal(report.evaluatedCases, 1);
  assert.equal(report.hardGateViolationCount, 0);
  assert.equal(report.overallScore, 100);
  assert.equal(report.telemetry.totalModelRounds, 1);
  assert.ok(report.telemetry.avgL1ToolsTokensEst > 500, "should observe real L1 tools schema tokens");
  assert.equal(
    report.telemetry.unresolvedIntentNoiseRate,
    100,
    "baseline should observe current unresolved intent noise in RuntimeControl"
  );
  console.log(
    `[smoke_e2e_mock] PASSED — observed L1 tools est=${report.telemetry.avgL1ToolsTokensEst} tok, ` +
      `packs=${JSON.stringify(report.telemetry.packActivationCounts)}, ` +
      `unresolvedIntentNoise=${report.telemetry.unresolvedIntentNoiseRate}%`
  );

  // Clean up ephemeral smoke reports
  fs.rmSync(jsonPath, { force: true });
  fs.rmSync(mdPath, { force: true });
} finally {
  await new Promise((resolve) => mockGw.close(() => resolve()));
}
