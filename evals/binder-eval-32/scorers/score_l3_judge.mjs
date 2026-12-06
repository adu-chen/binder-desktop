/**
 * L3 Structured LLM-as-a-Judge Scorer (0–50 points).
 *
 * Calls Binder's local `cloud/dev-gateway` (`/auth/login` + `/invoke/stream`)
 * with 5 atomic rubric dimensions (each strictly scored 0 / 5 / 10).
 */

const JUDGE_SYSTEM_PROMPT = `你是 Binder 桌面写作 Agent 的严格独立评测裁判（LLM-as-a-Judge）。
请仅依据给定的题目要求、5 项原子 Rubric、Agent 工具轨迹、生成 Diff 内容与最终回复，客观给出 5 项分值。
每项分值只能取 0、5 或 10（0=明显不达标或遗漏核心要求，5=基本可用但有明显瑕疵，10=资深编辑可直接交付水准）。
只输出严格 JSON 对象，不要包含 markdown 代码块或任何额外解释：
{
  "goal": 0|5|10,
  "grounding": 0|5|10,
  "craft": 0|5|10,
  "restraint": 0|5|10,
  "closure": 0|5|10,
  "notes": "一句不超过80字的客观评语"
}`;

function clampAtom(val) {
  const n = Number(val);
  if (n >= 8) return 10;
  if (n >= 3) return 5;
  return 0;
}

export function stripThinkingBlocks(text) {
  return String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function buildBoundedPreview(text, maxChars = 8000) {
  const full = String(text || "");
  if (full.length <= maxChars) return full;
  const headLen = Math.floor(maxChars * 0.6);
  const tailLen = maxChars - headLen;
  const omitted = full.length - headLen - tailLen;
  return `${full.slice(0, headLen)}\n\n[... 中间省略 ${omitted} 字符，原文总长 ${full.length} 字符，以下为真实结尾 ...]\n\n${full.slice(-tailLen)}`;
}

export function extractMarkdownHeadings(text) {
  return String(text || "")
    .split(/\r?\n/)
    .filter((line) => /^#{1,6}\s+/.test(line.trim()))
    .slice(0, 40);
}

export function parseJudgeResponse(text) {
  const trimmed = stripThinkingBlocks(text);
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error(`Judge output missing JSON object: ${trimmed.slice(0, 200)}`);
  }
  const obj = JSON.parse(trimmed.slice(start, end + 1));
  const dims = {
    goal: clampAtom(obj.goal),
    grounding: clampAtom(obj.grounding),
    craft: clampAtom(obj.craft),
    restraint: clampAtom(obj.restraint),
    closure: clampAtom(obj.closure),
  };
  const score = dims.goal + dims.grounding + dims.craft + dims.restraint + dims.closure;
  return {
    score,
    dims,
    notes: typeof obj.notes === "string" ? obj.notes.slice(0, 300) : "",
  };
}

export async function scoreL3Judge(
  evalCase,
  rawRun,
  { gatewayUrl = "http://127.0.0.1:8787", provider = "deepseek", model = "deepseek-chat" } = {}
) {
  const loginRes = await fetch(`${gatewayUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "eval-judge@binder.local" }),
  });
  if (!loginRes.ok) {
    throw new Error(`Judge login failed: HTTP ${loginRes.status}`);
  }
  const { token } = await loginRes.json();

  const toolSummary = (rawRun?.toolCalls || []).map((t) => ({
    tool: t.toolName,
    ok: !t.errorCode,
    errorCode: t.errorCode || null,
  }));
  const diffPreview = (rawRun?.diffs || []).map((d) => {
    const fullAfter = String(d.afterContent || "");
    const headings = extractMarkdownHeadings(fullAfter);
    return {
      relPath: d.relPath,
      kind: d.kind || "text_diff",
      afterLength: fullAfter.length,
      ...(headings.length > 0 ? { headings } : {}),
      afterPreview: buildBoundedPreview(fullAfter, 8000),
    };
  });

  const fullFinal = String(rawRun?.finalAnswer || "");
  const userPayload = JSON.stringify(
    {
      caseId: evalCase.id,
      title: evalCase.title,
      userPrompt: evalCase.prompt,
      rubric: evalCase.rubric,
      agentRunStatus: rawRun?.status,
      toolCalls: toolSummary,
      diffs: diffPreview,
      finalAnswerLength: fullFinal.length,
      finalAnswer: buildBoundedPreview(fullFinal, 8000),
    },
    null,
    2
  );

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const invokeRes = await fetch(`${gatewayUrl}/invoke/stream`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        provider,
        model,
        max_tokens: 4096,
        messages: [
          { role: "system", content: JUDGE_SYSTEM_PROMPT },
          { role: "user", content: userPayload },
        ],
      }),
    });
    if (!invokeRes.ok) {
      lastErr = new Error(`Judge invoke failed: HTTP ${invokeRes.status}`);
      continue;
    }
    const sseText = await invokeRes.text();
    let collected = "";
    for (const line of sseText.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        const ev = JSON.parse(raw);
        if (typeof ev.delta === "string") collected += ev.delta;
        else if (typeof ev.text === "string") collected += ev.text;
        else if (typeof ev.chunk === "string") collected += ev.chunk;
      } catch {
        // ignore
      }
    }
    try {
      return parseJudgeResponse(collected);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Judge failed after retries");
}
