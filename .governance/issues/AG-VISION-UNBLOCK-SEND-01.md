---
文档编号：AG-VISION-UNBLOCK-SEND-01
文档状态：A
负责模块：AG / GW
文档职责：移除后端图片禁发门禁、根治模型目录旧快照毒化、解除前端 L4 7 天自学习死锁
上游约束：ADU.md（§3.2 RULE、§4 @GOV、§6 Issue Trace）、ADP.md（§3.1 Scope Lock）、A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-019 / BR-AG-DATA-020）、A-CORE-C-P-01_APC.md
直接承接：src-tauri/src/ag/attachments.rs、src-tauri/src/ent/gateway/catalog.rs、src/services/agService.ts
使用边界：仅覆盖「发送链路」与目录快照真值；不改网关 SSE 协议、不改 Composer/modelStore（EMB 组）、不改 AST/db（AST 组）
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-VISION-UNBLOCK-SEND-01

## 1. 用户可见症状

真机联调「附件带图依然无法发送」，拆解为四重连环根因，任一层都会让用户消息发不出去：

1. **后端硬拦**：`attachments::build_user_attachment_content` 在 `VisionAdmission::None` 时直接
   `Err(AG_MODALITY_UNSUPPORTED)`，用户消息根本到不了模型。
2. **旧快照毒化**：`<app_data_dir>/ent-model-catalog-cache.json` 是 Wave 2 遗留的**裸数组**，
   内含 `deepseek-flash: vision false / unsupported` 且无 `observerBridge`；冷启动回灌后
   观察桥能力位被连坐判定为不可用。
3. **覆盖被挡**：快照回灌走 `merge_model_catalog_if_absent`，同 `(provider, model)` 的陈旧条目
   永远覆盖不了；即使后台刷新拉回新目录，内存里仍可能残留旧结论。
4. **前端 7 天锁死**：`agService` 把 `AG_MODALITY_UNSUPPORTED` 也当作「上游明确拒收」写入
   `runtime_learned`，7 天内把模型（包括预设 `deepseek/deepseek-flash`）永久标为 `unsupported`。

## 2. 入口点

- `src-tauri/src/ag/attachments.rs` → `build_user_attachment_content`（模态闸门与图片装配）
- `src-tauri/src/ent/gateway/catalog.rs` → `persist_model_catalog_snapshot` / `hydrate_model_catalog_from_snapshot` /
  `merge_model_catalog_if_absent` / `fetch_models_with_timeout` / `ensure_model_catalog_for`
- `src/services/agService.ts` → 回合错误事件里的 L4 自学习分支（原 `2248-2259`）
- `src-tauri/src/ag/vision_observer.rs` → `translate_user_content`（观察桥转译，行为不变）

## 3. 相关规则

- `BR-AG-DATA-020`（AG-TURN）：附件装配与 DATA ONLY 多模态内容。
- `BR-AG-DATA-019`（AG-MODEL-CATALOG）：模型能力真值与四层解析；快照/目录不得缓存陈旧结论毒化能力位。
- `X-FORBID-012`：外部/附件内容仅作不可信数据，不得改变系统约束或授予编辑权限。
- `BR-AG-DATA-017`：视觉附件 4 MiB 上限（安全断言保留）。

## 4. 相关链路

`AG-TURN`（用户消息装配/发送）→ `AG-MODEL-CATALOG`（能力位解析与观察桥准入）。

## 5. 生产者块

- `attachments.rs` 的 DATA 块语义变更：由「模态闸门拦截」改为「零像素文本降级放行」；
  仍为同一 @GOV 块（`BR-AG-DATA-020-DATA-AG-AG-TURN-001`），无需新 block ID。
- `catalog.rs` 的持久化/回灌块：新增 `schema_version` 包装与覆盖式 upsert；既有块 ID 不变。

## 6. 消费者块

- `vision_observer::translate_user_content`：仅 `ObserverBridge` 分支调用，行为不变。
- `turn_runtime`：装配后按 `admission.observer()` 转译；`None` 不再被提前拦截。
- 前端 `agService`：仅消费上游真实拒收码。

## 7. 路径上的空规则块

无新增未标注块；不新增文件，不扩大 `BLOCK_UNANNOTATED` 存量。

## 8. boundary 假设

- 附件装配仍为 `fs_read_only`：不写盘、不落密钥；路径穿越/跨会话隔离断言保持不变。
- 降级路径 `does_not=leakImagePixels`：`VisionAdmission::None` 的消息数组内**不得出现 `image_url`**。
- 快照持久化仍只含 `/models` 公开元数据。

## 9. 运行时假设

- 旧版裸数组快照没有 `schema_version`，一律视为过期：忽略、不回灌、不迁移；由
  `ensure_model_catalog_for` 强制走一次实时 `GET /models`（2s 超时）并以 v2 格式覆盖写盘。
- `None` 降级为文本元数据后，模型会如实告知用户无法查看像素内容（不得凭空猜测）。
- 观察桥（`ObserverBridge`）路径不变：像素先装配，发包前替换为 DATA ONLY 报告。

## 10. 疑似不变量破坏

**必须保持**：

- 安全断言 100% 保留：路径穿越、MIME 魔数伪造、4 MiB 超限、跨会话隔离、提示注入隔离。
- `VisionAdmission::None` 零像素；`Native` 正常带图；`ObserverBridge` 正常转译。
- SM-AG-05「纯文本模型禁止进入 `CapturingVisual`」不属于发送链路，本单不改。
- 快照只存公开元数据，不存密钥/门禁裁决。

**已知行为变化（人类裁决）**：无视觉能力的模型不再被客户端/后端拒发；消息照常发出，
由模型自身向用户反馈。

## 11. 验证计划

- `cargo check --manifest-path src-tauri/Cargo.toml --lib`（0 warning）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::attachments ag::vision_observer ag::vision_tools ent::gateway::`
  （覆盖：None 放行零像素、Native 带图、ObserverBridge 转译、旧快照失效并覆盖写盘）
- `npx tsc --noEmit`、`npx vitest run src/services/agRuntime.test.ts`
- `npm run test:governance`
- 不提交，回报 Task Runtime Report 等 SYS 复核。

## 提交切分（SYS 裁决，2026-12-08）

`src/services/agService.ts` 同时承载本单 L2249 修复与 AST 组尚未提交的 L2542 `binder:memory-changed`
事件（依赖 AST 的 `binderEvents.ts`）。为保证每个 commit 独立 `tsc` 通过，**本单提交不含该文件**：
后端与治理留痕先行落盘，前端修复随 AST 组 `binderEvents.ts` 一并提交并留痕。

## 文件范围控制

- 允许修改：见 `.governance/scopes/AG-VISION-UNBLOCK-SEND-01.json`。
- **`forbidden_files` 按人类要求留空**：当前 EMB / AST 组在飞，避免全局一票否决。
- 严禁触碰：`src-tauri/src/lib.rs`、`src-tauri/src/ag/screen_capture.rs`、`src/components/ag/Composer.tsx`、
  `src/store/modelStore.ts`、`src-tauri/src/ast/**`、`src-tauri/src/db/**`、`src/components/ws/MemoryPanel*`、
  `.governance/test-governance.json`、`.governance/active_scope.json`、`ADUS.md`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版：移除禁发门禁（None→文本元数据放行）、快照 v2 版本化与覆盖式回灌、前端仅保留上游真实拒收自学习 |
