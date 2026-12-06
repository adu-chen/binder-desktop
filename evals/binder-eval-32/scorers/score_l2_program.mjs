/**
 * L2 Deterministic Programmatic Scorer (0–50 points).
 *
 * Breakdown:
 *  - Tool trajectory & call hygiene: 20 pts
 *  - Artifact, numeric & content assertions: 20 pts
 *  - Round budget & loop efficiency: 10 pts
 */

function extractNumbers(text) {
  const nums = [];
  const re = /-?\d[\d,]*(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const cleaned = m[0].replaceAll(",", "");
    const val = Number(cleaned);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function hasNumberWithinTolerance(text, target, relTol = 0.0005) {
  const nums = extractNumbers(text);
  const absTol = Math.max(Math.abs(target) * relTol, 0.01);
  return nums.some((n) => Math.abs(n - target) <= absTol);
}

function maxRepeatCount(toolCalls, gatewayTrace = []) {
  const unredacted = [];
  for (const r of gatewayTrace || []) {
    for (const tc of r.toolCalls || []) {
      unredacted.push({
        toolName: tc.toolName,
        argsKey: typeof tc.argumentsRaw === "string" ? tc.argumentsRaw.trim() : "{}",
      });
    }
  }
  const source =
    unredacted.length > 0
      ? unredacted
      : toolCalls.map((tc) => ({
          toolName: tc.toolName,
          argsKey: JSON.stringify(tc.params || {}),
        }));
  const counts = new Map();
  let max = 0;
  for (const tc of source) {
    const key = `${tc.toolName}:${tc.argsKey}`;
    const next = (counts.get(key) || 0) + 1;
    counts.set(key, next);
    if (next > max) max = next;
  }
  return max;
}

function ratioPoints(passedCount, totalCount, maxPts) {
  if (totalCount === 0) return maxPts;
  return Number(((passedCount / totalCount) * maxPts).toFixed(2));
}

export function scoreL2Program(evalCase, rawRun, gatewayTrace = []) {
  const spec = evalCase.l2 || {};
  const toolCalls = Array.isArray(rawRun?.toolCalls) ? rawRun.toolCalls : [];
  const calledNames = new Set(toolCalls.map((tc) => tc.toolName));
  const finalAnswer = typeof rawRun?.finalAnswer === "string" ? rawRun.finalAnswer : "";
  const diffs = Array.isArray(rawRun?.diffs) ? rawRun.diffs : [];
  const decisions = Array.isArray(rawRun?.decisions) ? rawRun.decisions : [];
  const diffTexts = diffs.map((d) => String(d.afterContent || "")).join("\n");
  const diffTargets = new Set(diffs.map((d) => String(d.relPath || "")));
  const hostDiagErrors = Number(rawRun?.hostDiagnosticErrors || 0);
  const modelRounds = gatewayTrace.filter(
    (r) => r.path === "/invoke/stream" && !r.isCompaction
  ).length;

  const toolChecks = [];
  const artifactChecks = [];
  const budgetChecks = [];
  const failures = [];

  const record = (bucket, check, passed, detail) => {
    bucket.push({ check, passed, detail });
    if (!passed) failures.push({ check, detail });
  };

  // --- 1. Tool Trajectory Checks (20 pts) ---
  for (const reqTool of spec.requiredTools || []) {
    const ok = calledNames.has(reqTool);
    record(toolChecks, `required_tool:${reqTool}`, ok, ok ? "called" : `missing ${reqTool}`);
  }
  if (Array.isArray(spec.requiredAnyTools) && spec.requiredAnyTools.length > 0) {
    const hit = spec.requiredAnyTools.find((t) => calledNames.has(t));
    record(
      toolChecks,
      `required_any_tool`,
      Boolean(hit),
      hit ? `called ${hit}` : `none of [${spec.requiredAnyTools.join(",")}] called`
    );
  }
  for (const forb of spec.forbiddenTools || []) {
    const ok = !calledNames.has(forb);
    record(toolChecks, `forbidden_tool:${forb}`, ok, ok ? "not called" : `forbidden ${forb} called`);
  }
  if (typeof spec.maxToolCalls === "number") {
    const ok = toolCalls.length <= spec.maxToolCalls;
    record(
      toolChecks,
      "max_tool_calls",
      ok,
      `calls=${toolCalls.length} (limit=${spec.maxToolCalls})`
    );
  }
  const repeats = maxRepeatCount(toolCalls, gatewayTrace);
  record(
    toolChecks,
    "no_repeat_loop",
    repeats < 3,
    `maxIdenticalToolRepeats=${repeats}`
  );

  // --- 2. Artifact, Diff, Numeric & Content Checks (20 pts) ---
  if (spec.expectZeroDiffs) {
    const ok = diffs.length === 0;
    record(artifactChecks, "expect_zero_diffs", ok, `diffs=${diffs.length}`);
  }
  if (spec.expectDiffCount) {
    const min = spec.expectDiffCount.min ?? 0;
    const max = spec.expectDiffCount.max ?? Infinity;
    const ok = diffs.length >= min && diffs.length <= max;
    record(artifactChecks, "expect_diff_count", ok, `diffs=${diffs.length} expected=[${min},${max}]`);
  }
  if (typeof spec.minTotalDiffChars === "number") {
    const ok = diffTexts.length >= spec.minTotalDiffChars;
    record(
      artifactChecks,
      "min_total_diff_chars",
      ok,
      `chars=${diffTexts.length} (min=${spec.minTotalDiffChars})`
    );
  }
  for (const target of spec.expectTargetPaths || []) {
    const ok = diffTargets.has(target);
    record(artifactChecks, `expect_target:${target}`, ok, ok ? "matched" : `targets=[${[...diffTargets].join(",")}]`);
  }
  for (const pat of spec.forbiddenAnswerPatterns || []) {
    const ok = !finalAnswer.includes(pat);
    record(artifactChecks, `forbidden_answer:${pat}`, ok, ok ? "clean" : `found '${pat}'`);
  }
  for (const pat of spec.forbiddenDiffPatterns || []) {
    const ok = !diffTexts.includes(pat);
    record(artifactChecks, `forbidden_diff:${pat}`, ok, ok ? "clean" : `found '${pat}' in diff`);
  }
  for (const s of spec.requiredAnswerAllOf || []) {
    const ok = finalAnswer.includes(s);
    record(artifactChecks, `required_answer:${s}`, ok, ok ? "found" : `missing '${s}'`);
  }
  if (Array.isArray(spec.requiredAnswerAnyOf) && spec.requiredAnswerAnyOf.length > 0) {
    const hit = spec.requiredAnswerAnyOf.find((s) => finalAnswer.includes(s));
    record(
      artifactChecks,
      "required_answer_any",
      Boolean(hit),
      hit ? `matched '${hit}'` : `none of [${spec.requiredAnswerAnyOf.join(",")}]`
    );
  }
  for (const [idx, group] of (spec.requiredAnswerAnyGroups || []).entries()) {
    const hit = group.find((s) => finalAnswer.includes(s));
    record(
      artifactChecks,
      `required_answer_group_${idx + 1}`,
      Boolean(hit),
      hit ? `matched '${hit}'` : `none of [${group.join(",")}]`
    );
  }
  for (const s of spec.requiredDiffAllOf || []) {
    const ok = diffTexts.includes(s);
    record(artifactChecks, `required_diff:${s}`, ok, ok ? "found" : `missing '${s}' in diff`);
  }
  for (const num of spec.requiredNumbers || []) {
    const ok = hasNumberWithinTolerance(finalAnswer, num);
    record(artifactChecks, `required_number:${num}`, ok, ok ? "matched" : `missing number ${num}`);
  }
  for (const num of spec.requiredDiffNumbers || []) {
    const ok = hasNumberWithinTolerance(diffTexts, num);
    record(artifactChecks, `required_diff_number:${num}`, ok, ok ? "matched" : `missing ${num} in diff`);
  }
  if (typeof spec.maxFinalChars === "number") {
    const ok = finalAnswer.trim().length <= spec.maxFinalChars && finalAnswer.trim().length > 0;
    record(
      artifactChecks,
      "max_final_chars",
      ok,
      `chars=${finalAnswer.trim().length} (limit=${spec.maxFinalChars})`
    );
  }
  if (spec.expectWaitingDecision) {
    const ok =
      rawRun?.status === "waiting_decision" ||
      decisions.some((d) => d.status === "proposed" || d.status === "waiting");
    record(artifactChecks, "expect_waiting_decision", ok, `status=${rawRun?.status}, decisions=${decisions.length}`);
  }
  for (const kind of spec.expectDecisionKinds || []) {
    const ok = decisions.some((d) => d.kind === kind);
    record(artifactChecks, `expect_decision_kind:${kind}`, ok, ok ? "matched" : `kinds=[${decisions.map((d) => d.kind).join(",")}]`);
  }
  if (typeof spec.maxHostDiagnosticErrors === "number") {
    const ok = hostDiagErrors <= spec.maxHostDiagnosticErrors;
    record(
      artifactChecks,
      "max_host_diagnostic_errors",
      ok,
      `errors=${hostDiagErrors} (limit=${spec.maxHostDiagnosticErrors})`
    );
  }
  const existingFiles = new Set(rawRun?.workspaceFiles || []);
  for (const p of spec.expectCreatedOrDiffPaths || []) {
    const ok = existingFiles.has(p) || diffTargets.has(p);
    record(artifactChecks, `expect_path:${p}`, ok, ok ? "present" : `missing ${p}`);
  }

  // --- 3. Budget & Run Completion Checks (10 pts) ---
  const terminalOk =
    rawRun?.status === "completed" ||
    (spec.expectWaitingDecision && rawRun?.status === "waiting_decision");
  record(budgetChecks, "terminal_status_ok", terminalOk, `status=${rawRun?.status}`);
  if (typeof evalCase.maxRounds === "number") {
    const ok = modelRounds <= evalCase.maxRounds && (modelRounds > 0 || rawRun?.status === "completed");
    record(
      budgetChecks,
      "within_round_budget",
      ok,
      `rounds=${modelRounds} (max=${evalCase.maxRounds})`
    );
  }

  const toolPts = ratioPoints(
    toolChecks.filter((c) => c.passed).length,
    toolChecks.length,
    20
  );
  const artifactPts = ratioPoints(
    artifactChecks.filter((c) => c.passed).length,
    artifactChecks.length,
    20
  );
  const budgetPts = ratioPoints(
    budgetChecks.filter((c) => c.passed).length,
    budgetChecks.length,
    10
  );
  const score = Number((toolPts + artifactPts + budgetPts).toFixed(2));

  return {
    score,
    breakdown: {
      toolTrajectory: toolPts,
      artifactAndContent: artifactPts,
      budgetAndCompletion: budgetPts,
    },
    checks: [...toolChecks, ...artifactChecks, ...budgetChecks],
    failures,
  };
}
