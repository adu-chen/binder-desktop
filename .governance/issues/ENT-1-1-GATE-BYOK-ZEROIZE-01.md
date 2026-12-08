# Issue Trace: ENT-1-1-GATE-BYOK-ZEROIZE-01

- **Task ID**: `ENT-1-1-GATE-BYOK-ZEROIZE-01`
- **Owner**: ENT 订阅门控 / BYOK / AI 网关客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「ENT Phase 1 — 单 1」；E1–E3 架构裁决；首轮审计 `docs/research/binder-ent-audit-2026-12-08.md`
- **Upstream**: `SYS-ACCT-0-TLS-REAUTH-01` 已提供 `zeroize = "1.8.2"`、`reqwest/rustls-tls` 与 AG `reauthRequired` 透传；本单不修改 `Cargo.toml`/`Cargo.lock`、ACCT、AG、IPC、AgentPanel、Settings 文件

## 1. 用户可见症状

1. 账号被暂停/无订阅时，AI 调用返回的 429 被当成“限流”自动重试，用户看不到“为什么被拒”，也没有升级入口；真正限流与商业硬拒不可区分。
2. BYOK 密钥上送后仅做手工 best-effort 字节覆写；`pooled_gateway_client()?` 等早退路径不会清零，JSON/reqwest 还存在明文副本；任意 provider 字符串可进入请求路径。
3. BYOK 上传/探活只校验登录态，不校验服务端下发的 `byok_allowed`；无订阅档位仍可配置密钥。
4. `/models` 未携带 Bearer，BYOK-only 账号看不到自己已配置的模型；空 200 会清空内存目录但保留旧快照，`LIVE_SYNCED` 还会阻止后续刷新。
5. `/models/probe` 遇 401 静默返回 `Unknown`，用户看不到登录过期，也不会触发重认证。

## 2. 入口点

- `src-tauri/src/ent/gateway.rs`：`check_gate_detailed` / `stream_round_with_options` / `assist_complete_stream` / `fetch_models` / `probe_model_capabilities` / `map_gateway_http_error`
- `src-tauri/src/ent/byok.rs`：`upload_to_gateway` / `test_connection` / `delete_key`
- `src-tauri/src/ent/commands.rs`：`list_models`
- `cloud/dev-gateway/server.mjs`：`/gate/check`、`/invoke/stream`、`/models`、`/byok/keys`、`/byok/test`
- `cloud/dev-gateway/gate.mjs`：门禁拒绝状态/载荷映射
- `src/services/agAssistService.ts`：`listPresetModels(forceRefresh)`

## 3. 相关规则 / 链路

- `BR-ENT-VERIFY-001`（X-SEQ-001）：每次模型调用前服务端裁决，不得本地假通过。
- `BR-ENT-DATA-001`（X-FORBID-001）：provider 密钥一次性上送、零残留、不落盘/不回显/不写日志。
- `BR-ENT-DATA-002`（X-FORBID-002）：订阅/用量只读，不作门禁决策；`byok_allowed` 为服务端真值。
- `BR-SYS-STATE-002`：流式完成/中断/错误三终态保持。
- 链路：`CLOUD-GATE` → `CLOUD-INVOKE`；`CLOUD-INVOKE` 的 BYOK 旁路只保留服务端代持。

## 4. 生产者 / 消费者块

- 生产者：`BR-ENT-VERIFY-001-GUARD-ENT-CLOUD-GATE-002/003`、`BR-ENT-DATA-001-EFFECT-ENT-CLOUD-INVOKE-001`（迁移后保持既有块编号，不新增规则）。
- 消费者：AG `GatePort`/`LlmPort`（`turn_core_adapter.rs`，本单只读，不改）、`ModelConfig`/`agAssistService`（本单只改 `listPresetModels` 参数）、dev-gateway 路由。
- 新增 `map_gateway_http_error` / `gate_decision_from_gateway_error` 是既有 EFFECT/GUARD 的错误映射实现细节，不独立拥有规则。

## 5. 路径上的空规则块

无新增 `rules: []` 块。BYOK provider 白名单与 `byok_allowed` 预检是 `BR-ENT-DATA-001` / `BR-ENT-DATA-002` 的实现细节。

## 6. boundary 假设

- `in=SessionToken+BYOKPlaintext | out=ZeroizingRequest(noPlaintextAfterDrop)`：密钥在进入函数时即包 `Zeroizing<String>`，所有早退路径由 `Drop` 清零。
- `in=ServerHttpError(status,body) | out=TypedCommercialError(nonRetryableNoRawBody)`：402/403/401/429 按结构化 `code/reason` 分类，`suspended/no_subscription/byok_not_allowed/quota` 均 `retriable=false`；仅真正限流保留可重试。
- `in=BYOKEntitlementSnapshot | out=AllowOrExplicitDeny`：`byok_allowed=false` 返回 `ENT_BYOK_NOT_ALLOWED`，不发密钥。
- `in=PresetCatalogRequest(forceRefresh,bearer) | out=CatalogOrEmptyKeepsCache`：空 200 不清内存缓存、不写旧快照、重置 `LIVE_SYNCED`。

## 7. 运行时假设

- dev-gateway 以 `GW_BYOK_ALLOWED=0` 时 `/byok/keys`、`/byok/test` 返回 403 `{code:"byok_not_allowed"}`；`/subscription/status` 的 `byok_allowed` 同源。
- `/gate/check` 与 `/invoke/stream` 对商业硬拒使用 402（quota）或 403（suspended/no_subscription/byok_not_allowed），真正限流仍用 429 `{code:"rate_limited",retriable:true}`。
- Rust 客户端对 200 `verdict:denied` 的兼容路径保留；新网关非 2xx 路径优先。

## 8. 疑似不变量破坏

- 若 401 被映射为普通 403，会破坏 reauth；必须保留 `ENT_NO_TOKEN` + `reauth_required=true`。
- 若 `map_gateway_http_error` 把 5xx 当商业硬拒，会阻断可恢复故障；5xx 必须 retriable。
- 若空 200 继续覆盖缓存，旧快照会与内存不一致；必须保留旧缓存并重置刷新锁。
- 若 provider 白名单在 URL 拼接之后才校验，delete 仍可能路径注入；必须先校验。
- 若预检 `byok_allowed` 失败时继续发送密钥，会违背 E1；必须先预检再构造 body。

## 9. 验证计划

- Rust：精确 ENT 过滤器（`ent::byok:: ent::commands:: ent::gateway:: ent::telemetry:: ent::usage::`），覆盖 402/403/429 映射、BYOK 白名单、`byok_allowed=false`、零化包装、Bearer `/models`、probe 401。
- dev-gateway：`npx vitest run --config vitest.config.mjs`，新增 `ent_gate.test.mjs` 覆盖 401/402/403/429、`GW_BYOK_ALLOWED=0`、Bearer `/models`。
- 前端：`npx tsc --noEmit`；`npm run test:governance` 30/30。
- 未验证：真实生产网关 402/403 契约、真实 provider BYOK 密钥、内存取证（只验证类型/路径，不做 dump）。

## Scope Lock

- 允许修改：`.governance/issues/ENT-1-1-GATE-BYOK-ZEROIZE-01.md`、`.governance/scopes/ENT-1-1-GATE-BYOK-ZEROIZE-01.json`、`src-tauri/src/ent/{gateway,byok,commands}.rs`、`cloud/dev-gateway/{server.mjs,gate.mjs,vitest.config.mjs,ent_gate.test.mjs}`、`src/services/agAssistService.ts`。
- 禁止修改：`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/src/acct/**`、`src-tauri/src/ag/**`、`src-tauri/src/ipc/mod.rs`、`src/components/ag/AgentPanel.tsx`、`src/store/acctStore.ts`、`src/shell/Workbench.tsx`、`src/components/ed/**`、`src/components/prv/**`、`src/components/shell/**`、`src/services/uiAgentBridge*.ts`、`src/components/settings/**`、`cloud/dev-gateway/auth.mjs` 与 `/auth/*` 路由、全部治理控制文档与 `scripts/test_governance.test.mjs`、`.governance/test-governance.json`。
- 说明：`server.mjs` 与 ACCT Phase 1 共享；本单只改门禁/BYOK/models 路由，不改 auth 路由，交付时标注交界。
