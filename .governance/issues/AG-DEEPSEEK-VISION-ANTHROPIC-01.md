---
文档编号：AG-DEEPSEEK-VISION-ANTHROPIC-01
文档状态：A
负责模块：AG / GW
文档职责：解锁 DeepSeek Flash 原生视觉、根治 L2 视觉探针假阳性，并将 DeepSeek 驱动迁移至 Anthropic Messages 协议
上游约束：ADU.md（§3.2 RULE / §6 Issue Trace）、ADP.md（§3.1 Scope Lock）、A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-019）、A-CORE-C-P-01_APC.md
直接承接：cloud/dev-gateway/model_catalog.mjs、cloud/dev-gateway/providers.mjs、cloud/dev-gateway/providers.test.mjs
使用边界：仅覆盖网关侧模型目录与 DeepSeek 驱动协议；不改 Rust 线协议、不改 server.mjs 路由、不改 ACCT/ENT 在飞文件
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-DEEPSEEK-VISION-ANTHROPIC-01

## 1. 用户可见症状

三处，且互相掩盖：

1. `deepseek-flash`（`DeepSeek-V4.1-Flash`）上游 `input_modalities` 含 `image`，用同一把 API Key 走
   `/v1/chat/completions`（`image_url`）与 `/anthropic/v1/messages`（`image`）都能准确读图；
   但网关在 Wave 2 排查时把 **flash 与 pro 一起**写成 `vision: false / visionSupport: 'unsupported'`
   （`model_catalog.mjs:28-30`、`:65-67`），导致 `read_image`、`ui_capture_visual`（L3 版式截图核验）
   与用户附图在 flash 上一律被降级为「模型看不见图」。
2. `deepseek-v4-pro` 是纯文本模型，但**上游收到图片返回 HTTP 200 并静默丢弃**，模型随后靠猜测作答——
   不报错、不降级，是最危险的失败形态。
3. L2 视觉探针 `probeModelCapabilities` 发 1×1 透明 PNG 并只看 HTTP 200 就判 `supported`
   （`providers.mjs:1522-1533`）。实测 `deepseek-v4-pro` 收 1×1 PNG 同样返回 200，
   该探针把「静默丢图」判成「支持视觉」，假阳性会污染 `visionSupport` 缓存与 Rust 端门禁。

## 2. 入口点

- `cloud/dev-gateway/model_catalog.mjs` → `MODEL_CATALOG`（`deepseek-flash` / `deepseek-v4-pro` 的 `driver`、`capabilities.vision`、`visionSupport`）
- `cloud/dev-gateway/providers.mjs` → `PROVIDERS.deepseek`（端点、driver、kind）
- `cloud/dev-gateway/providers.mjs` → `streamAnthropic` / `toAnthropicMessages`（Messages 协议翻译）
- `cloud/dev-gateway/providers.mjs` → `probeModelCapabilities`（L2 主动探针）
- `cloud/dev-gateway/providers.mjs` → `DRIVER_REGISTRY` / `resolveProviderDriver`（驱动分派）

## 3. 相关规则

- `BR-AG-DATA-019`（AG-MODEL-CATALOG）：L2 视觉能力探针的真实性与目录真值，主链路 `AG-MODEL-CATALOG`。
- `BR-AG-DATA-017`（AG-VISUAL-WORKBENCH）：`ui_capture_visual` 视觉附件管道与 4 MiB 附件上限，本单沿用其字节预算口径。
- `BR-SYS-DATA-009`：能力真源一致性——探针结论必须是客观证据，不得由 HTTP 200 推断。

## 4. 相关链路

`AG-MODEL-CATALOG`（目录下发与能力真值）→ `AG-TURN` / `AG-TOOL`（工具续轮携带图片、视觉观察回注）。

## 5. 生产者块

- `cloud/dev-gateway/**` 不在 `src-tauri/src/ag/` 受治理目录内，本单不新增 @GOV 块，triage 存量不变。
- 能力真值的生产者由「1×1 PNG 探针的 HTTP 状态」改为两级：
  1. 上游 `GET /models` 的 `input_modalities`（目录真值，实测可用）；
  2. 无法取得目录时的带特征图 vs 纯文本基线 `prompt_tokens` 增量（客观证据）。

## 6. 消费者块

- `cloud/dev-gateway/server.mjs`：`GET /models`（目录下发）、`POST /models/probe`（L2 探针）、`POST /invoke/stream`（驱动分派）。
- `src-tauri/src/ent/gateway.rs::record_runtime_vision_support`（消费 `vision` / `source`）。
- `src-tauri/src/ag/vision_tools.rs::resolve_vision_support`（L2 探针 > L3 目录 > Unknown）。

## 7. 路径上的空规则块

`cloud/dev-gateway/**` 无 @GOV 标注，属既有 `BLOCK_UNANNOTATED` 存量；本单不扩大该存量，
也不通过新增标注制造「治理已覆盖」的假象。

## 8. boundary 假设

- 网关只做协议翻译与能力真值，不写盘、不持久化用户图片、不记录密钥与正文。
- 新增路径 `does_not=write_disk_or_log_image_bytes_or_key`；错误与 stage 日志只保留计数、字节数、token 数。

## 9. 运行时假设

实测（2026-12-08，标准 API Key，只读冒烟）：

- `GET https://api.deepseek.com/models`（Bearer）返回 `input_modalities`：flash `["text","image"]`、pro `["text"]`。
- `POST https://api.deepseek.com/anthropic/v1/messages`（`x-api-key` + `anthropic-version`）接受
  `thinking: { type: "enabled"|"disabled" }`（`output_config` 可选），返回 `thinking` 块**带 `signature`**，
  并回传 `cache_read_input_tokens` / `output_tokens_details.thinking_tokens`。
- **思考模式下，assistant 的 `tool_use` 轮必须回传其 `thinking` 块（含 signature），否则 400
  「`content[].thinking` ... must be passed back」**；纯文本 assistant 轮无需回传。
- `tool_result` 的 `content` 数组可原生内嵌 `{ type: "image" }` 块——实测带 thinking 回放时 200 且模型准确读图。
- 同一张 128×128 PNG：flash 纯文本 41 → 带图 225（增量 184，与 v41 网格估算一致）；pro 纯文本 94 → 带图 99（增量 5，静默丢图）。

## 10. 疑似不变量破坏

**重点保护区**：

- Binder 后端 SSE 线协议（`progress` / `chunk` / `tool_calls` / `usage` / `done` / `error`）字节级不变，Rust 侧零改动。
- `tool_calls` 帧的 `argument_proofs`、`reasoning_state`、`usage` 字段语义不变。
- OpenAI / Anthropic / Gemini 三个既有驱动的行为不变；本单只新增 `deepseek-messages` 分支。
- 非视觉模型必须在**发包前**降级为确定性文本占位，绝不把图片交给上游静默丢弃。
- 图片降级/预算判定必须是确定性文案（可复现、可缓存），不得写入时间戳或随机值。

## 11. 验证计划

- 自动化：`cd cloud/dev-gateway && npx vitest run providers.test.mjs`（新增用例见 §工作单验收门禁）。
- 真机只读冒烟（若 `GW_DEEPSEEK_KEY` 可用，严禁打印密钥）：
  `deepseek-flash` 走新驱动 + `thinking: enabled` + `tool_result` 嵌图 → 看图准确 + `thinking_tokens > 0` + `cache_read_input_tokens > 0`。
- 治理：`npm run governance:audit`（确认本单文件被 Scope 覆盖，未扩大 triage 存量）。
- 不执行 `git commit`：回报完整 Task Runtime Report，等 SYS 复核后放行。

## 执行记录（2026-12-08 实跑，未提交）

**自动化**：`cd cloud/dev-gateway && npx vitest run providers.test.mjs` → **50 passed / 50**（改动前 43 例，新增并改写 7 例）。

**真机只读冒烟**（`GW_DEEPSEEK_KEY`，全程未打印密钥）：

| 检查 | 结果 |
|---|---|
| 请求端点 | `https://api.deepseek.com/anthropic/v1/messages` |
| `thinking.type` | `enabled` |
| `tool_result` 内嵌 image 块 | true（且请求体中无 `image_url`） |
| 看图准确 | 是（"Top: bright red / Bottom: bright blue"，128×128 上下双色图） |
| `reasoningTokens`（thinking_tokens） | 11 > 0 |
| `cacheReadTokens`（cache_read_input_tokens） | 256 > 0 |
| 视觉预算 stage | `{ imageCount: 1, downgradedCount: 0, estimatedVisionTokens: 184, imageBytes: 419 }`（184 与 v41 网格估算一致） |
| 目录探针 live | flash → `supported`（source=catalog）；v4-pro → `unsupported`（source=catalog，未产生带图计费） |
| BYOK 连通性探活 | `reachable: true`，120 ms（`max_tokens: 1` 在 Messages 端点可用） |

**治理**：`npm run governance:audit` → **passed**（本单文件由并行 Scope 覆盖）。

**影响计划但未执行的项**：`npm run test:plan` 因 GW 模块登记保守，额外选出 AG/ENT/GW/SYS 前端套件与全量 `cargo test`；
本单改动全在 `cloud/dev-gateway/*.mjs`（无 Rust / TS 源码变化），且工作树内有 7 个并行 Scope 在飞，
故按人类工作单的验收门禁只实跑网关用例，其余交由 SYS 复核时决定是否补跑。

## 文件范围控制

- 允许修改：见 `.governance/scopes/AG-DEEPSEEK-VISION-ANTHROPIC-01.json`。
- 严禁触碰：`cloud/dev-gateway/server.mjs`、`auth.mjs`、`gate.mjs`、`subscription.test.mjs`、
  `ent_gate.test.mjs`、`vitest.config.mjs`、`src-tauri/**`、`src/**`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版：方案 A（目录真值 + 探针去假阳性）+ 方案 C 一期（DeepSeek Messages 驱动、tool_result 嵌图、预缩图预算） |
