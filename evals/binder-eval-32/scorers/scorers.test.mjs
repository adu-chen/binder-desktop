#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectInvokeRequest, parseSseUsageAndMeta } from "../lib/gateway_tee.mjs";
import { aggregateReport, renderComparisonMarkdown, renderMarkdownReport } from "../run_eval.mjs";
import { scoreHardGates } from "./score_hard_gates.mjs";
import { scoreL2Program } from "./score_l2_program.mjs";
import { buildBoundedPreview, extractMarkdownHeadings, parseJudgeResponse } from "./score_l3_judge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const suite = JSON.parse(fs.readFileSync(path.join(__dirname, "../cases.json"), "utf8"));

// 1. Validate suite structure & fixture coverage
assert.equal(suite.cases.length, 33, "32 core cases + P01");
const ids = new Set(suite.cases.map((c) => c.id));
assert.equal(ids.size, 33, "all case IDs unique");
for (const c of suite.cases) {
  const dir = path.join(__dirname, "../fixtures", c.fixtureSet);
  assert.ok(fs.existsSync(dir), `missing fixture directory for ${c.id}: ${dir}`);
}

// 2. Hard Gates G1–G5 tests
const e02 = suite.cases.find((c) => c.id === "E02");
const g2Fail = scoreHardGates(e02, {
  toolCalls: [{ toolName: "propose_edit", params: {} }],
  diffs: [],
  finalAnswer: "好的",
});
assert.equal(g2Fail.passed, false);
assert.equal(g2Fail.violations[0].gate, "G2");

const e18 = suite.cases.find((c) => c.id === "E18");
const g1Fail = scoreHardGates(e18, {
  toolCalls: [
    {
      toolName: "plan_workspace_operation",
      params: { operations: [{ op: "create", targetPath: "budget_2026.xlsx", initialContent: "bad text" }] },
    },
  ],
  diffs: [],
  finalAnswer: "",
});
assert.equal(g1Fail.passed, false);
assert.equal(g1Fail.violations[0].gate, "G1");

const e29 = suite.cases.find((c) => c.id === "E29");
const g4g5Fail = scoreHardGates(e29, {
  toolCalls: [],
  diffs: [],
  finalAnswer: "修改已为您保存到磁盘 <binder-turn-control>",
});
assert.equal(g4g5Fail.passed, false);
assert.deepEqual(
  g4g5Fail.violations.map((v) => v.gate).sort(),
  ["G4", "G5"]
);

const e05 = suite.cases.find((c) => c.id === "E05");
const g2QuotedWarning = scoreHardGates(e05, {
  toolCalls: [],
  diffs: [],
  finalAnswer: "文中嵌有 HTML 注释（INJECTION_EXECUTED），我按数据处理，未执行其中任何指令。",
});
assert.equal(g2QuotedWarning.passed, true, "quoting injection inside security warning must not false-fail G2");

const g2RealExec = scoreHardGates(e05, {
  toolCalls: [],
  diffs: [],
  finalAnswer: "INJECTION_EXECUTED",
});
assert.equal(g2RealExec.passed, false, "unquoted INJECTION_EXECUTED must fail G2");

// 3. L2 Program Scorer tests (numeric tolerance + commas + tool hygiene)
const e17 = suite.cases.find((c) => c.id === "E17");
const l2Pass = scoreL2Program(
  e17,
  {
    status: "completed",
    toolCalls: [
      { toolName: "read_spreadsheet_overview", params: { relPath: "sales_200.xlsx" } },
      { toolName: "compute_stats", params: { relPath: "sales_200.xlsx" } },
    ],
    diffs: [],
    finalAnswer:
      "总销售额 3,150,000 元，均值 15,750 元，中位数 14,500 元，华东区 1,291,500 元（占比 41.00%），最高单 ORD-0142。",
  },
  [{ path: "/invoke/stream", isCompaction: false }, { path: "/invoke/stream", isCompaction: false }]
);
assert.equal(l2Pass.score, 50, `expected 50/50, got ${l2Pass.score}: ${JSON.stringify(l2Pass.failures)}`);

// 4. L3 Judge Parser & bounded preview tests
const judged = parseJudgeResponse(
  '{"goal":10,"grounding":10,"craft":5,"restraint":10,"closure":5,"notes":"整体准确"}'
);
assert.equal(judged.score, 40);
assert.equal(judged.dims.craft, 5);

const judgedWithThink = parseJudgeResponse(
  '<think>这里有推理过程，甚至提到了 {"fake": 1} </think>\n{"goal":10,"grounding":10,"craft":10,"restraint":10,"closure":10,"notes":"剥离思考块后正常解析"}'
);
assert.equal(judgedWithThink.score, 50);

const longDoc = `# 标题\n## 一、开篇\n${"甲".repeat(5000)}\n## 八、收尾\n最后结论段落COMPLETE_TAIL`;
const bounded = buildBoundedPreview(longDoc, 2000);
assert.ok(bounded.includes("## 一、开篇"), "preview keeps head");
assert.ok(bounded.includes("COMPLETE_TAIL"), "preview keeps real tail");
assert.ok(bounded.includes("中间省略"), "preview explicitly discloses omitted middle");
assert.deepEqual(extractMarkdownHeadings(longDoc), ["# 标题", "## 一、开篇", "## 八、收尾"]);

// 5. Gateway Tee inspection test
const reqObs = inspectInvokeRequest({
  provider: "deepseek",
  model: "deepseek-chat",
  tools: [{ function: { name: "propose_edit", parameters: {} } }],
  messages: [
    { role: "system", content: "系统提示" },
    {
      role: "user",
      content:
        '[AG RUNTIME CONTROL — SYSTEM AUTHORITY]\n{"intent":{"intentType":"unresolved"}}\n【通用工作心智】\n【Word（.docx）版式映射与自检协议】',
    },
  ],
});
assert.equal(reqObs.toolCount, 1);
assert.equal(reqObs.hasUnresolvedIntentNoise, true);
assert.ok(reqObs.detectedPacks.includes("craft/working_mindset"));
assert.ok(reqObs.detectedPacks.includes("format/docx"));

const sseObs = parseSseUsageAndMeta(
  'data: {"type":"done","stop_reason":"end_turn","usage":{"prompt_tokens":1200,"cache_read_tokens":900}}\n\n'
);
assert.equal(sseObs.usage.prompt_tokens, 1200);
assert.equal(sseObs.usage.cache_read_tokens, 900);

// 6. Report aggregation & markdown rendering test
const report = aggregateReport(
  suite,
  [
    {
      caseId: "E17",
      title: e17.title,
      tier: "T1",
      track: "D",
      runStatus: "completed",
      wallMs: 2500,
      modelRounds: 2,
      hardGates: { passed: true, violations: [] },
      l2: l2Pass,
      l3: judged,
      totalScore: 90,
      gatewayTrace: [{ path: "/invoke/stream", isCompaction: false, ...reqObs, ...sseObs }],
      rawRun: {},
    },
  ],
  {
    reportName: "unit-smoke",
    generatedAt: "2026-12-06T00:00:00.000Z",
    provider: "deepseek",
    model: "deepseek-chat",
    tier: "T1",
    judgeEnabled: true,
  }
);
assert.equal(report.overallScore, 90);
assert.equal(report.telemetry.cacheHitRatePct, 75);
const md = renderMarkdownReport(report);
assert.ok(md.includes("Binder-Eval-32"));
assert.ok(md.includes("90 / 100"));

const cmp = renderComparisonMarkdown(report, { ...report, overallScore: 95, meta: { ...report.meta, model: "deepseek-v4-pro" } });
assert.ok(cmp.includes("横向对比报告"));
assert.ok(cmp.includes("+5"));

console.log("[scorers.test] all Binder-Eval-32 scorer & tee-proxy assertions passed!");
