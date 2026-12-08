# Issue Trace: ENT-1-2-TELEMETRY-BILLING-MODELUI-01

- **Task ID**: `ENT-1-2-TELEMETRY-BILLING-MODELUI-01`
- **Owner**: ENT 订阅门控 / BYOK / AI 网关客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「ENT Phase 1 — 单 2」；E1–E3 架构裁决；首轮审计 `docs/research/binder-ent-audit-2026-12-08.md`
- **Upstream**: `SYS-ACCT-0-TLS-REAUTH-01`；`SYS-ENT-0` 将负责 SettingsModal 挂载与 AgentPanel 门禁横幅直达门户

## 1. 用户可见症状

1. 遥测默认关闭且发射器零调用方；即使开启也没有真实匿名事件。脱敏器只拦截少数绝对路径，邮箱、`/tmp`、相对文档路径和 `prompt_text`/`document_title` 等复合键可原样上报。
2. 订阅页没有手动刷新；查询失败直接显示原始错误串；“升级/管理订阅”只在快照成功时出现，查询失败反而看不到门户入口。
3. ModelConfig 没有刷新目录与 BYOK 连通性测试；“代理构建”能力槽永远不会被消费，17 个控件只有 3 个直接接后端，形成空壳感。
4. 设置页订阅视图仍埋在 `SettingsPlaceholders.tsx`，与 ACCT Phase 1 的剥离工作冲突。

## 2. 入口点

- `src-tauri/src/ent/telemetry.rs`：`sanitize_telemetry_event` / `is_sensitive_key` / `sanitize_scalar_string` / `emit_event_if_opted_in`
- `src-tauri/src/ent/commands.rs`：`ent_telemetry_emit`
- `src/services/entService.ts`：`emitTelemetryEvent`（类型受限）
- `src/components/settings/BillingSettingsView.tsx`：新增独立订阅视图
- `src/components/ag/ModelConfig.tsx`：刷新目录、BYOK 探活、能力槽标注、遥测事件
- 不改 `SettingsPlaceholders.tsx` / `SettingsModal.tsx`；挂载由 SYS-ENT-0 完成

## 3. 相关规则 / 链路

- `BR-AG-OBS-002` / `BR-AG-OBS-003`：Strict Opt-in 默认关闭、确定性白名单脱敏、失败静默。
- `BR-ENT-DATA-002` / `X-FORBID-002`：订阅只读展示，不落 localStorage/IndexedDB，不参与门禁。
- `DESKTOP_INLINE_PAYMENT=false`：只做官网门户跳转，不内嵌支付。
- `BR-AG-DATA-006/007`：模型目录与四类能力偏好；本单只做 UI 闭环与目录刷新，不改规则。

## 4. 生产者 / 消费者块

- 生产者：`BR-AG-OBS-002-GUARD-ENT-CLOUD-GATE-111`、`BR-AG-OBS-002-EFFECT-ENT-CLOUD-GATE-112`、`BR-AG-OBS-003-EFFECT-ENT-CLOUD-GATE-112` 保持既有块。
- 消费者：Settings（SYS 挂载）、ModelConfig（AG 路径）、`entService`（ENT）。
- 新增 `BillingSettingsView` 是 `BR-ENT-DATA-002` 的只读投影实现，不新增规则。

## 5. 路径上的空规则块

无新增 `rules: []` 块。`BillingSettingsView` 的门户解析与错误文案是 `BR-ENT-DATA-002` / `DESKTOP_INLINE_PAYMENT` 的实现细节。

## 6. boundary 假设

- `in=RawTelemetryEvent | out=WhitelistedSanitizedEvent(noEmailNoPathNoDocumentName)`：邮箱、绝对/相对路径、文档扩展名、复合敏感键一律 `[REDACTED_*]` 或丢弃。
- `in=CommandTelemetryPayload | out=AcceptedOrFalse`：仅预注册事件名 + 白名单标量 meta；未知事件/键直接 false，零网络。
- `in=SubscriptionSnapshotOrError | out=BillingProjection(friendlyErrorAlwaysPortal)`：错误不直出原始串，门户入口常驻。
- `in=BillingPortalConfig | out=HttpsOrLocalhostUrl(defaultBilling)`：只允许 `https:` 或 dev `http://localhost`。
- `in=ModelConfigUserAction | out=RefreshOrProbeOrReadonlyHint`：刷新/探活真实后端；`build` 槽明确标注未接入，不伪造生效。

## 7. 运行时假设

- 遥测 Opt-in 默认 `false`；未开启时 `emitTelemetryEvent` 后端 no-op，前端不抛错、不阻塞。
- `BillingSettingsView` 通过 `acctStore` 读登录态，但订阅快照由自身 `entSubscriptionStatus` 拉取，避免复用可能丢失 error code 的 store 字段；不写 localStorage。
- `ModelConfig` 通过 `entSubscriptionStatus` 读取服务端 `byok_allowed`，仅作禁用提示，最终仍由后端/网关门控。
- `list_models(forceRefresh)` 由 SYS 未接线时也可被 ModelConfig 直接调用；后端保持向后兼容。

## 8. 疑似不变量破坏

- 若脱敏器把邮箱当普通字符串，Opt-in 后会泄漏 PII；必须在标量层拦截。
- 若命令仍接受任意 meta，前端可绕过事件白名单外带内容；必须在命令边界拒绝。
- 若 `BillingSettingsView` 直出 `error.message`，会把网关/URL 细节暴露给用户；必须映射 code→中文。
- 若门户按钮只在成功时渲染，断网/失败用户无升级入口；必须常驻。
- 若 `build` 槽继续可交互但无消费点，会误导用户；必须禁用并标注。

## 9. 验证计划

- Rust：`cargo test ... -- ent::telemetry:: ent::commands::` 覆盖邮箱/路径/复合键、未知事件、默认关闭零发包。
- 前端：`npx tsc --noEmit`；`npm run test:governance` 30/30（不新增未登记 `*.test.tsx`；Billing 纯函数由 SYS 在 SYS-ENT-0 登记后补测）。
- 未验证：真实 Opt-in 网络上报、真实门户登录跳转、浏览器视觉回归；只做静态/编译与后端单测。

## Scope Lock

- 允许修改：`.governance/issues/ENT-1-2-TELEMETRY-BILLING-MODELUI-01.md`、`.governance/scopes/ENT-1-2-TELEMETRY-BILLING-MODELUI-01.json`、`src-tauri/src/ent/{telemetry,commands}.rs`、`src/services/entService.ts`、`src/components/settings/BillingSettingsView.tsx`、`src/components/ag/ModelConfig.tsx`。
- 禁止修改：`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/src/acct/**`、`src-tauri/src/ag/**`、`src-tauri/src/ipc/mod.rs`、`src/components/ag/AgentPanel.tsx`、`src/store/acctStore.ts`、`src/shell/Workbench.tsx`、`src/components/ed/**`、`src/components/prv/**`、`src/components/shell/**`、`src/services/uiAgentBridge*.ts`、`src/components/settings/SettingsPlaceholders.tsx`、`src/components/settings/SettingsModal.tsx`、`cloud/dev-gateway/auth.mjs`、全部治理控制文档与 `scripts/test_governance.test.mjs`、`.governance/test-governance.json`。
- 说明：新组件不在本轮挂载；SYS-ENT-0 统一接线并登记 ENT 前端测试基线。
