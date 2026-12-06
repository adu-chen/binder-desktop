/**
 * Transparent HTTP/SSE tee-proxy for Binder-Eval-32.
 *
 * Sits between Binder's Rust runtime (`with_test_gateway`) and the real local
 * `cloud/dev-gateway` (default http://127.0.0.1:8787). Forwards every request
 * and streaming SSE response untouched while capturing exact Prompt Pack
 * observations, L1 tool schemas, token/cache usage, and latency per round.
 */
import http from "node:http";
import { URL } from "node:url";

const PACK_SIGNATURES = [
  ["craft/working_mindset", "【通用工作心智】"],
  ["craft/common", "【写作工艺与防 AI 腔基线】"],
  ["craft/editorial_design", "【文档审美与排版心智】"],
  ["craft/visual_workbench", "视觉感知与工作台具身协同纪律"],
  ["craft/action_directory", "【Binder 宿主能力速查"],
  ["format/docx", "【Word（.docx）版式映射与自检协议】"],
  ["format/html", "【HTML 语义建档工艺心智】"],
  ["format/markdown", "【Markdown（.md）排版工艺心智】"],
  ["format/xlsx", "【Excel（.xlsx）处理与建表工艺】"],
  ["format/pptx", "【演示文稿（.pptx）策划与编排工艺】"],
  ["edit/micro", "micro_edit"],
  ["directive/micro_selection", "当前已锁定精确选区"],
  ["edit/polish", "local_polish"],
  ["edit/structural", "【文档结构重排策略"],
  ["edit/continuation", "long_continuation"],
  ["directive/chunk_budget", "单次输出预算约"],
  ["directive/readonly", "当前会话处于【只读模式"],
  ["directive/autonomous", "当前会话处于【自主模式"],
  ["skill/directory", "【按需专业规范目录（load_skill）】"],
  ["skill/loaded", "[SKILL LOADED"],
  ["compaction/pinned", "[PINNED RUNTIME STATE"],
  ["memory/workspace_bundle", "[WORKSPACE MEMORY & STYLE PREFERENCES"],
];

export function estimateCjkTokens(text) {
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 4) + Math.ceil(nonAscii / 2);
}

export function inspectInvokeRequest(bodyObj) {
  const messages = Array.isArray(bodyObj?.messages) ? bodyObj.messages : [];
  const tools = Array.isArray(bodyObj?.tools) ? bodyObj.tools : [];
  const toolNames = tools
    .map((t) => t?.function?.name || t?.name)
    .filter((n) => typeof n === "string");
  const toolsJson = JSON.stringify(tools);
  const systemText =
    typeof messages[0]?.content === "string"
      ? messages[0].content
      : JSON.stringify(messages[0]?.content ?? "");
  const isCompaction =
    tools.length === 0 && systemText.includes("文档写作 Agent 的上下文压缩器");

  const combinedText = messages
    .map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? "")))
    .join("\n");

  const detectedPacks = [];
  for (const [id, marker] of PACK_SIGNATURES) {
    if (combinedText.includes(marker)) detectedPacks.push(id);
  }

  const runtimeControlMsg = messages.find(
    (m) => typeof m?.content === "string" && m.content.includes("[AG RUNTIME CONTROL")
  );
  const rcText = typeof runtimeControlMsg?.content === "string" ? runtimeControlMsg.content : "";
  const hasUnresolvedIntentNoise =
    rcText.includes('"intentType":"unresolved"') || rcText.includes('"goal":"当前回合任务"');

  return {
    provider: bodyObj?.provider ?? null,
    model: bodyObj?.model ?? null,
    maxTokens: bodyObj?.max_tokens ?? null,
    messageCount: messages.length,
    isCompaction,
    toolCount: toolNames.length,
    toolNames,
    l0SystemTokensEst: estimateCjkTokens(systemText),
    l1ToolsTokensEst: estimateCjkTokens(toolsJson),
    totalMessagesChars: combinedText.length,
    detectedPacks,
    hasUnresolvedIntentNoise,
  };
}

export function parseSseUsageAndMeta(rawSseText) {
  let usage = null;
  let stopReason = null;
  let errorCode = null;
  const toolCallNames = [];
  const toolCalls = [];
  const lines = rawSseText.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload);
      if (parsed.usage && typeof parsed.usage === "object") {
        usage = parsed.usage;
      } else if (
        typeof parsed.promptTokens === "number" ||
        typeof parsed.prompt_tokens === "number"
      ) {
        usage = parsed;
      }
      if (typeof parsed.stop_reason === "string") stopReason = parsed.stop_reason;
      if (typeof parsed.stopReason === "string") stopReason = parsed.stopReason;
      if (typeof parsed.code === "string" && parsed.type === "error") errorCode = parsed.code;
      const list = Array.isArray(parsed.tool_calls)
        ? parsed.tool_calls
        : Array.isArray(parsed.calls)
          ? parsed.calls
          : [];
      for (const tc of list) {
        if (typeof tc?.name === "string") {
          toolCallNames.push(tc.name);
          toolCalls.push({
            id: tc.id || null,
            toolName: tc.name,
            argumentsRaw:
              typeof tc.arguments === "string"
                ? tc.arguments
                : JSON.stringify(tc.arguments ?? {}),
          });
        }
      }
    } catch {
      // Ignore partial or non-JSON SSE lines
    }
  }
  return { usage, stopReason, errorCode, toolCallNames, toolCalls };
}

export async function startGatewayTee({ upstreamUrl = "http://127.0.0.1:8787" } = {}) {
  const upstream = new URL(upstreamUrl);
  const records = [];
  let roundCounter = 0;

  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    const reqChunks = [];
    req.on("data", (chunk) => reqChunks.push(chunk));
    req.on("end", () => {
      const reqBuf = Buffer.concat(reqChunks);
      const reqPath = req.url || "/";
      let parsedBody = null;
      if (reqPath.startsWith("/invoke/stream") && reqBuf.length > 0) {
        try {
          parsedBody = JSON.parse(reqBuf.toString("utf8"));
        } catch {
          parsedBody = null;
        }
      }

      const headers = { ...req.headers, host: upstream.host };
      const proxyReq = http.request(
        {
          protocol: upstream.protocol,
          hostname: upstream.hostname,
          port: upstream.port || (upstream.protocol === "https:" ? 443 : 80),
          method: req.method,
          path: reqPath,
          headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          const resChunks = [];
          proxyRes.on("data", (chunk) => {
            resChunks.push(chunk);
            res.write(chunk);
          });
          proxyRes.on("end", () => {
            res.end();
            const latencyMs = Date.now() - startedAt;
            if (reqPath.startsWith("/invoke/stream")) {
              const idx = roundCounter++;
              const reqInfo = inspectInvokeRequest(parsedBody);
              const sseMeta = parseSseUsageAndMeta(Buffer.concat(resChunks).toString("utf8"));
              records.push({
                roundIndex: idx,
                path: reqPath,
                statusCode: proxyRes.statusCode || 0,
                latencyMs,
                ...reqInfo,
                ...sseMeta,
              });
            } else {
              records.push({
                path: reqPath,
                method: req.method,
                statusCode: proxyRes.statusCode || 0,
                latencyMs,
              });
            }
          });
        }
      );

      proxyReq.on("error", (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "application/json" });
        }
        res.end(
          JSON.stringify({
            code: "EVAL_TEE_UPSTREAM_UNREACHABLE",
            message: `Upstream gateway unreachable (${upstreamUrl}): ${err.message}`,
          })
        );
      });

      if (reqBuf.length > 0) proxyReq.write(reqBuf);
      proxyReq.end();
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const url = `http://127.0.0.1:${addr.port}`;

  return {
    url,
    reset() {
      records.length = 0;
      roundCounter = 0;
    },
    snapshot() {
      return records.map((r) => ({ ...r }));
    },
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
