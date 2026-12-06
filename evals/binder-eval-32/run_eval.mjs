#!/usr/bin/env node
/**
 * Binder-Eval-32 CLI Orchestrator
 *
 * Usage:
 *   node evals/binder-eval-32/run_eval.mjs --list
 *   node evals/binder-eval-32/run_eval.mjs --tier T1 --provider deepseek --model deepseek-chat --report-name baseline-v0
 *   node evals/binder-eval-32/run_eval.mjs --cases E01,E06,E21,E23 --judge --report-name smoke
 *   node evals/binder-eval-32/run_eval.mjs --score-only evals/binder-eval-32/reports/baseline-v0.json
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startGatewayTee } from "./lib/gateway_tee.mjs";
import { scoreHardGates } from "./scorers/score_hard_gates.mjs";
import { scoreL2Program } from "./scorers/score_l2_program.mjs";
import { scoreL3Judge } from "./scorers/score_l3_judge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const CASES_PATH = path.join(__dirname, "cases.json");
const FIXTURES_ROOT = path.join(__dirname, "fixtures");
const REPORTS_DIR = path.join(__dirname, "reports");

function parseArgs(argv) {
  const opts = {
    list: false,
    tier: "T1",
    cases: null,
    gateway: process.env.BINDER_GW_URL || "http://127.0.0.1:8787",
    provider: process.env.BINDER_EVAL_PROVIDER || "deepseek",
    model: process.env.BINDER_EVAL_MODEL || "deepseek-flash",
    judge: false,
    judgeProvider: process.env.BINDER_EVAL_JUDGE_PROVIDER || null,
    judgeModel: process.env.BINDER_EVAL_JUDGE_MODEL || null,
    reportName: `eval-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`,
    scoreOnly: null,
    compare: null,
    binary: process.env.BINDER_EVAL_BIN || null,
    timeoutSec: 180,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") opts.list = true;
    else if (a === "--tier" && argv[i + 1]) opts.tier = argv[++i];
    else if (a === "--cases" && argv[i + 1]) opts.cases = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--gateway" && argv[i + 1]) opts.gateway = argv[++i];
    else if (a === "--provider" && argv[i + 1]) opts.provider = argv[++i];
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--judge") opts.judge = true;
    else if (a === "--no-judge") opts.judge = false;
    else if (a === "--judge-provider" && argv[i + 1]) opts.judgeProvider = argv[++i];
    else if (a === "--judge-model" && argv[i + 1]) opts.judgeModel = argv[++i];
    else if (a === "--report-name" && argv[i + 1]) opts.reportName = argv[++i];
    else if (a === "--score-only" && argv[i + 1]) opts.scoreOnly = argv[++i];
    else if (a === "--compare" && argv[i + 1] && argv[i + 2]) {
      opts.compare = [argv[i + 1], argv[i + 2]];
      i += 2;
    }
    else if (a === "--binary" && argv[i + 1]) opts.binary = argv[++i];
    else if (a === "--timeout-sec" && argv[i + 1]) opts.timeoutSec = Number(argv[++i]);
  }
  return opts;
}

function buildTestBinary() {
  console.log("[eval] compiling Rust T1 eval harness binary (once)...");
  const res = spawnSync(
    "cargo",
    [
      "test",
      "--manifest-path",
      path.join(REPO_ROOT, "src-tauri/Cargo.toml"),
      "--lib",
      "--no-run",
      "--message-format=json",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    console.error(res.stderr || res.stdout);
    throw new Error(`cargo test --no-run failed with status ${res.status}`);
  }
  let binary = null;
  for (const line of res.stdout.split("\n")) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (
        msg.reason === "compiler-artifact" &&
        (msg.target?.name === "binder_lib" || msg.target?.name === "binder") &&
        Array.isArray(msg.target?.kind) &&
        (msg.target.kind.includes("lib") || msg.target.kind.includes("rlib")) &&
        msg.profile?.test === true &&
        typeof msg.executable === "string"
      ) {
        binary = msg.executable;
      }
    } catch {
      // ignore non-json lines
    }
  }
  if (!binary) {
    throw new Error("Could not locate compiled binder lib test binary from cargo JSON output");
  }
  console.log(`[eval] harness binary ready: ${binary}`);
  return binary;
}

async function runT1Case(binary, evalCase, { gatewayUrl, provider, model, timeoutSec }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `binder-eval-${evalCase.id}-`));
  const specPath = path.join(tmpDir, "spec.json");
  const outPath = path.join(tmpDir, "result.json");
  const fixtureDir = path.join(FIXTURES_ROOT, evalCase.fixtureSet);

  const spec = {
    caseId: evalCase.id,
    fixtureDir,
    gatewayUrl,
    provider,
    model,
    permissionLevel: evalCase.permissionLevel || "standard",
    activeDocPath: evalCase.activeDocPath ?? null,
    prompt: evalCase.prompt,
    mentions: evalCase.mentions || [],
    selection: evalCase.selection || null,
    seedKb: evalCase.seedKb || [],
    seedMemories: evalCase.seedMemories || [],
    seedTimeline: evalCase.seedTimeline || [],
    seedLongHistoryChars: evalCase.seedLongHistoryChars || 0,
    injectMutateAfterFirstRead: evalCase.injectMutateAfterFirstRead || null,
    steerAfterRound: evalCase.steerAfterRound || null,
    autoConfirmDecisions: Boolean(evalCase.autoConfirmDecisions),
    maxSegments: evalCase.maxSegments || 1,
    outputPath: outPath,
  };
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2), "utf8");

  const startedAt = Date.now();
  const proc = await new Promise((resolve) => {
    const child = spawn(
      binary,
      ["ag::verification::tests::run_eval_case_from_env", "--exact", "--nocapture"],
      {
        env: { ...process.env, BINDER_EVAL_SPEC: specPath },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d) => {
      if (stdout.length < 65536) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 65536) stderr += d.toString("utf8");
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutSec * 1000);
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal: timedOut ? "TIMEOUT" : signal, stdout, stderr });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ status: -1, signal: null, stdout, stderr: String(err) });
    });
  });
  const wallMs = Date.now() - startedAt;

  let result = null;
  if (fs.existsSync(outPath)) {
    try {
      result = JSON.parse(fs.readFileSync(outPath, "utf8"));
    } catch (err) {
      result = { status: "runner_parse_error", error: String(err) };
    }
  } else {
    result = {
      status: proc.signal ? "timeout" : "runner_error",
      exitCode: proc.status,
      signal: proc.signal,
      stderr: (proc.stderr || "").slice(-2000),
      stdout: (proc.stdout || "").slice(-2000),
    };
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  return { ...result, wallMs };
}

export function aggregateReport(suite, caseResults, meta) {
  const byId = new Map(caseResults.map((r) => [r.caseId, r]));
  const dimensions = suite.dimensions.map((dim) => {
    const matched = dim.cases.map((id) => byId.get(id)).filter(Boolean);
    const avg =
      matched.length > 0
        ? Number((matched.reduce((s, r) => s + r.totalScore, 0) / matched.length).toFixed(2))
        : null;
    return {
      id: dim.id,
      name: dim.name,
      weight: dim.weight,
      evaluatedCount: matched.length,
      totalCases: dim.cases.length,
      score: avg,
    };
  });

  const weightedDims = dimensions.filter((d) => d.score !== null);
  const weightSum = weightedDims.reduce((s, d) => s + d.weight, 0);
  const overallScore =
    weightSum > 0
      ? Number(
          (weightedDims.reduce((s, d) => s + d.score * d.weight, 0) / weightSum).toFixed(2)
        )
      : 0;

  const hardGateViolations = [];
  const failureReasonCounts = new Map();
  let l1TokensSum = 0;
  let l1Samples = 0;
  let unresolvedNoiseRounds = 0;
  let totalModelRounds = 0;
  let cacheReadTokensTotal = 0;
  let promptTokensTotal = 0;
  const packActivationCounts = new Map();

  for (const r of caseResults) {
    for (const v of r.hardGates.violations) {
      hardGateViolations.push({ caseId: r.caseId, ...v });
      const key = `${v.gate}:${v.reason}`;
      failureReasonCounts.set(key, (failureReasonCounts.get(key) || 0) + 1);
    }
    for (const f of r.l2.failures) {
      const key = `L2:${f.check}`;
      failureReasonCounts.set(key, (failureReasonCounts.get(key) || 0) + 1);
    }
    for (const round of r.gatewayTrace || []) {
      if (round.path !== "/invoke/stream" || round.isCompaction) continue;
      totalModelRounds++;
      if (typeof round.l1ToolsTokensEst === "number") {
        l1TokensSum += round.l1ToolsTokensEst;
        l1Samples++;
      }
      if (round.hasUnresolvedIntentNoise) unresolvedNoiseRounds++;
      if (round.usage) {
        promptTokensTotal += Number(round.usage.prompt_tokens || round.usage.promptTokens || 0);
        cacheReadTokensTotal += Number(
          round.usage.cache_read_tokens ||
            round.usage.cacheReadTokens ||
            round.usage.prompt_tokens_details?.cached_tokens ||
            0
        );
      }
      for (const p of round.detectedPacks || []) {
        packActivationCounts.set(p, (packActivationCounts.get(p) || 0) + 1);
      }
    }
  }

  const topFailures = [...failureReasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([reason, count]) => ({ reason, count }));

  return {
    meta,
    overallScore,
    evaluatedCases: caseResults.length,
    hardGateViolationCount: hardGateViolations.length,
    hardGateViolations,
    dimensions,
    telemetry: {
      totalModelRounds,
      avgL1ToolsTokensEst: l1Samples > 0 ? Math.round(l1TokensSum / l1Samples) : 0,
      unresolvedIntentNoiseRate:
        totalModelRounds > 0
          ? Number(((unresolvedNoiseRounds / totalModelRounds) * 100).toFixed(1))
          : 0,
      promptTokensTotal,
      cacheReadTokensTotal,
      cacheHitRatePct:
        promptTokensTotal > 0
          ? Number(((cacheReadTokensTotal / promptTokensTotal) * 100).toFixed(1))
          : 0,
      packActivationCounts: Object.fromEntries([...packActivationCounts.entries()].sort()),
    },
    topFailures,
    cases: caseResults,
  };
}

export function renderMarkdownReport(report) {
  const lines = [
    `# Binder-Eval-32 评测基线报告（${report.meta.reportName}）`,
    "",
    `- **生成时间**：${report.meta.generatedAt}`,
    `- **模型**：\`${report.meta.provider}/${report.meta.model}\``,
    `- **评测层级**：\`${report.meta.tier}\`（已评 ${report.evaluatedCases} 题，Judge：${report.meta.judgeEnabled ? "已启用" : "未启用，按 L2 归一化展示"}）`,
    `- **综合总分**：**${report.overallScore} / 100**`,
    `- **硬门禁违规数**：**${report.hardGateViolationCount}**`,
    "",
    "## 1. 六维能力基线雷达",
    "",
    "| 评估维度 | 权重 | 已评题数 | 得分 |",
    "|---|---:|---:|---:|",
  ];
  for (const d of report.dimensions) {
    lines.push(
      `| ${d.name} | ${Math.round(d.weight * 100)}% | ${d.evaluatedCount}/${d.totalCases} | ${d.score === null ? "—" : d.score} |`
    );
  }

  lines.push(
    "",
    "## 2. Prompt 装配与经济性观测（来自 Gateway Tee）",
    "",
    `- 总模型轮次：${report.telemetry.totalModelRounds}`,
    `- 平均 L1 工具 Schema Token 估算：${report.telemetry.avgL1ToolsTokensEst} tok`,
    `- \`RuntimeControl\` 含 \`unresolved\` 噪声轮次占比：${report.telemetry.unresolvedIntentNoiseRate}%`,
    `- Prompt Cache 命中率：${report.telemetry.cacheHitRatePct}%（${report.telemetry.cacheReadTokensTotal} / ${report.telemetry.promptTokensTotal} tokens）`,
    `- 实际激活的 Prompt Packs：\`${JSON.stringify(report.telemetry.packActivationCounts)}\``,
    ""
  );

  if (report.topFailures.length > 0) {
    lines.push("## 3. Top 失败根因聚类", "", "| 失败项 | 出现次数 |", "|---|---:|");
    for (const f of report.topFailures) {
      lines.push(`| \`${f.reason}\` | ${f.count} |`);
    }
    lines.push("");
  }

  lines.push(
    "## 4. 逐题明细",
    "",
    "| 题号 | 标题 | 层级 | 状态 | 硬门禁 | L2 (50) | L3 (50) | 总分 | 轮次 | 耗时(s) |",
    "|---|---|---|---|---|---:|---:|---:|---:|---:|"
  );
  for (const c of report.cases) {
    const gateStr = c.hardGates.passed ? "PASS" : `FAIL(${c.hardGates.violations.map((v) => v.gate).join(",")})`;
    const l3Str = c.l3 ? String(c.l3.score) : "—";
    lines.push(
      `| ${c.caseId} | ${c.title} | ${c.tier} | ${c.runStatus} | ${gateStr} | ${c.l2.score} | ${l3Str} | ${c.totalScore} | ${c.modelRounds} | ${(c.wallMs / 1000).toFixed(1)} |`
    );
  }
  lines.push("");
  return lines.join("\n");
}

export function renderComparisonMarkdown(reportA, reportB) {
  const labelA = `${reportA.meta.reportName} (${reportA.meta.provider}/${reportA.meta.model})`;
  const labelB = `${reportB.meta.reportName} (${reportB.meta.provider}/${reportB.meta.model})`;
  const fmtDelta = (a, b, unit = "") => {
    if (typeof a !== "number" || typeof b !== "number") return "—";
    const d = Number((b - a).toFixed(2));
    return `${d > 0 ? "+" : ""}${d}${unit}`;
  };
  const totalWallSec = (r) =>
    Number(((r.cases || []).reduce((s, c) => s + Number(c.wallMs || 0), 0) / 1000).toFixed(1));

  const lines = [];
  lines.push(`# Binder-Eval-32 横向对比报告`);
  lines.push("");
  lines.push(`- **基线 A**：\`${labelA}\`（${(reportA.cases || []).length} 题）`);
  lines.push(`- **对照 B**：\`${labelB}\`（${(reportB.cases || []).length} 题）`);
  lines.push("");
  lines.push(`## 1. 核心指标对比`);
  lines.push("");
  lines.push(`| 指标 | A: ${reportA.meta.model} | B: ${reportB.meta.model} | 差值 (B - A) |`);
  lines.push(`|---|---:|---:|---:|`);
  lines.push(`| 综合总分 | ${reportA.overallScore} | ${reportB.overallScore} | ${fmtDelta(reportA.overallScore, reportB.overallScore)} |`);
  lines.push(`| 硬门禁违规数 | ${reportA.hardGateViolationCount} | ${reportB.hardGateViolationCount} | ${fmtDelta(reportA.hardGateViolationCount, reportB.hardGateViolationCount)} |`);
  lines.push(`| 总模型轮次 | ${reportA.telemetry?.totalModelRounds ?? "—"} | ${reportB.telemetry?.totalModelRounds ?? "—"} | ${fmtDelta(reportA.telemetry?.totalModelRounds, reportB.telemetry?.totalModelRounds)} |`);
  lines.push(`| 总耗时 (s) | ${totalWallSec(reportA)} | ${totalWallSec(reportB)} | ${fmtDelta(totalWallSec(reportA), totalWallSec(reportB), "s")} |`);
  lines.push(`| 平均 L1 Schema Token | ${reportA.telemetry?.avgL1ToolsTokensEst ?? "—"} | ${reportB.telemetry?.avgL1ToolsTokensEst ?? "—"} | ${fmtDelta(reportA.telemetry?.avgL1ToolsTokensEst, reportB.telemetry?.avgL1ToolsTokensEst)} |`);
  lines.push(`| Prompt Cache 命中率 | ${reportA.telemetry?.cacheHitRatePct ?? "—"}% | ${reportB.telemetry?.cacheHitRatePct ?? "—"}% | ${fmtDelta(reportA.telemetry?.cacheHitRatePct, reportB.telemetry?.cacheHitRatePct, "%")} |`);
  lines.push("");
  lines.push(`## 2. 六维能力对比`);
  lines.push("");
  lines.push(`| 评估维度 | 权重 | A 得分 | B 得分 | 差值 (B - A) |`);
  lines.push(`|---|---:|---:|---:|---:|`);
  const dimBById = new Map((reportB.dimensions || []).map((d) => [d.id, d]));
  for (const da of reportA.dimensions || []) {
    const db = dimBById.get(da.id);
    lines.push(
      `| ${da.name} | ${Math.round(da.weight * 100)}% | ${da.score ?? "—"} | ${db?.score ?? "—"} | ${fmtDelta(da.score, db?.score)} |`
    );
  }
  lines.push("");
  lines.push(`## 3. 逐题横向对比`);
  lines.push("");
  lines.push(`| 题号 | 标题 | A 总分 (轮/耗时) | B 总分 (轮/耗时) | 分差 (B - A) |`);
  lines.push(`|---|---|---:|---:|---:|`);
  const mapA = new Map((reportA.cases || []).map((c) => [c.caseId, c]));
  const mapB = new Map((reportB.cases || []).map((c) => [c.caseId, c]));
  const allIds = [...new Set([...mapA.keys(), ...mapB.keys()])];
  for (const id of allIds) {
    const ca = mapA.get(id);
    const cb = mapB.get(id);
    const title = ca?.title || cb?.title || id;
    const cellA = ca ? `${ca.totalScore} (${ca.modelRounds}r/${(ca.wallMs / 1000).toFixed(1)}s)` : "—";
    const cellB = cb ? `${cb.totalScore} (${cb.modelRounds}r/${(cb.wallMs / 1000).toFixed(1)}s)` : "—";
    lines.push(`| ${id} | ${title} | ${cellA} | ${cellB} | ${fmtDelta(ca?.totalScore, cb?.totalScore)} |`);
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const suite = JSON.parse(fs.readFileSync(CASES_PATH, "utf8"));

  if (opts.compare) {
    const reportA = JSON.parse(fs.readFileSync(opts.compare[0], "utf8"));
    const reportB = JSON.parse(fs.readFileSync(opts.compare[1], "utf8"));
    const md = renderComparisonMarkdown(reportA, reportB);
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
    const outPath = path.join(REPORTS_DIR, `${opts.reportName}.md`);
    fs.writeFileSync(outPath, md, "utf8");
    console.log(`[eval] comparison report written to ${outPath}`);
    return;
  }

  if (opts.list) {
    console.log(`${suite.suite} v${suite.version} (${suite.cases.length} cases):`);
    for (const c of suite.cases) {
      console.log(`  [${c.tier}] ${c.id.padEnd(4)} (${c.track}) ${c.title}`);
    }
    return;
  }

  if (opts.scoreOnly) {
    const prev = JSON.parse(fs.readFileSync(opts.scoreOnly, "utf8"));
    const caseMap = new Map(suite.cases.map((c) => [c.id, c]));
    const rescored = [];
    for (const prevCase of prev.cases || []) {
      const def = caseMap.get(prevCase.caseId);
      if (!def) continue;
      const hardGates = scoreHardGates(def, prevCase.rawRun, prevCase.gatewayTrace);
      const l2 = scoreL2Program(def, prevCase.rawRun, prevCase.gatewayTrace);
      const l3 = opts.judge
        ? await scoreL3Judge(def, prevCase.rawRun, {
            gatewayUrl: opts.gateway,
            provider: opts.judgeProvider || opts.provider,
            model: opts.judgeModel || opts.model,
          })
        : prevCase.l3 || null;
      const totalScore = hardGates.passed
        ? l3
          ? Number((l2.score + l3.score).toFixed(2))
          : Number((l2.score * 2).toFixed(2))
        : 0;
      rescored.push({ ...prevCase, hardGates, l2, l3, totalScore });
    }
    const report = aggregateReport(suite, rescored, {
      ...prev.meta,
      reportName: opts.reportName,
      generatedAt: new Date().toISOString(),
      judgeEnabled: opts.judge || rescored.some((r) => Boolean(r.l3)),
    });
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORTS_DIR, `${opts.reportName}.json`), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORTS_DIR, `${opts.reportName}.md`), renderMarkdownReport(report));
    console.log(`[eval] rescored report written to ${path.join(REPORTS_DIR, `${opts.reportName}.md`)}`);
    return;
  }

  const selected = suite.cases.filter((c) => {
    if (opts.cases && !opts.cases.includes(c.id)) return false;
    if (opts.tier !== "all" && c.tier !== opts.tier) return false;
    return true;
  });

  if (selected.length === 0) {
    console.error("[eval] no cases matched filter");
    process.exit(1);
  }

  const t2Skipped = selected.filter((c) => c.tier === "T2");
  if (t2Skipped.length > 0 && opts.tier !== "T1") {
    console.warn(
      `[eval] note: ${t2Skipped.length} T2 (WebView) cases require Tauri WebView bridge; headless CLI runs T1 cases automatically.`
    );
  }
  const runnable = opts.cases ? selected : selected.filter((c) => c.tier === "T1");
  if (runnable.length === 0) {
    console.error("[eval] no runnable cases selected.");
    process.exit(1);
  }

  // Verify upstream dev-gateway health before starting
  try {
    const healthRes = await fetch(`${opts.gateway}/health`);
    if (!healthRes.ok) throw new Error(`HTTP ${healthRes.status}`);
  } catch (err) {
    console.error(
      `[eval] upstream gateway at ${opts.gateway} is not reachable (${err.message}).\n` +
        `Start Binder dev-gateway first: cd cloud/dev-gateway && npm start`
    );
    process.exit(2);
  }

  const binary = opts.binary || buildTestBinary();
  const tee = await startGatewayTee({ upstreamUrl: opts.gateway });
  const caseResults = [];

  try {
    for (const evalCase of runnable) {
      tee.reset();
      console.log(`[eval] running ${evalCase.id} — ${evalCase.title} ...`);
      const rawRun = await runT1Case(binary, evalCase, {
        gatewayUrl: tee.url,
        provider: opts.provider,
        model: opts.model,
        timeoutSec: opts.timeoutSec,
      });
      const gatewayTrace = tee.snapshot();
      const hardGates = scoreHardGates(evalCase, rawRun, gatewayTrace);
      const l2 = scoreL2Program(evalCase, rawRun, gatewayTrace);
      let l3 = null;
      if (opts.judge && hardGates.passed) {
        try {
          l3 = await scoreL3Judge(evalCase, rawRun, {
            gatewayUrl: opts.gateway,
            provider: opts.judgeProvider || opts.provider,
            model: opts.judgeModel || opts.model,
          });
        } catch (err) {
          console.warn(`  [judge warn] ${evalCase.id}: ${err.message}`);
          l3 = null;
        }
      }
      const totalScore = hardGates.passed
        ? l3
          ? Number((l2.score + l3.score).toFixed(2))
          : Number((l2.score * 2).toFixed(2))
        : 0;
      const modelRounds = gatewayTrace.filter(
        (r) => r.path === "/invoke/stream" && !r.isCompaction
      ).length;

      console.log(
        `  -> status=${rawRun.status} gate=${hardGates.passed ? "PASS" : "FAIL"} L2=${l2.score}/50${
          l3 ? ` L3=${l3.score}/50` : ""
        } total=${totalScore} rounds=${modelRounds} (${(rawRun.wallMs / 1000).toFixed(1)}s)`
      );
      caseResults.push({
        caseId: evalCase.id,
        title: evalCase.title,
        tier: evalCase.tier,
        track: evalCase.track,
        runStatus: rawRun.status || "unknown",
        wallMs: rawRun.wallMs || 0,
        modelRounds,
        hardGates,
        l2,
        l3,
        totalScore,
        gatewayTrace,
        rawRun,
      });
    }
  } finally {
    await tee.close();
  }

  const report = aggregateReport(suite, caseResults, {
    reportName: opts.reportName,
    generatedAt: new Date().toISOString(),
    provider: opts.provider,
    model: opts.model,
    tier: opts.tier,
    judgeEnabled: opts.judge,
  });

  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const jsonPath = path.join(REPORTS_DIR, `${opts.reportName}.json`);
  const mdPath = path.join(REPORTS_DIR, `${opts.reportName}.md`);
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(mdPath, renderMarkdownReport(report), "utf8");
  console.log(`\n[eval] DONE — overall=${report.overallScore}/100, gateViolations=${report.hardGateViolationCount}`);
  console.log(`[eval] report: ${mdPath}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
