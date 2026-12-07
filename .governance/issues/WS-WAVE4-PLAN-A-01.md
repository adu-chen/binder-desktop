---
文档编号：WS-WAVE4-PLAN-A-01
文档状态：A
负责模块：WS
文档职责：方案 A 放开空白文档创建（.txt/.md/.html/.htm/.docx）及跨 WS/AG/ENT 清源收口（W-2/W-4/W-5）Issue Trace
上游约束：A-WS-M-T-01_工作台技术设计.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/WS-WAVE4-PLAN-A-01.json、src-tauri/src/workspace/routes.rs、src-tauri/src/workspace/operation.rs、src-tauri/src/ag/tool_registry.rs、src-tauri/src/ag/turn_events.rs、src-tauri/src/ag/turn_loop_budget.rs、src-tauri/src/ent/gateway.rs
使用边界：WS 放宽 createEmpty:true 白名单与空 HTML 壳初始化；统一 WS/AG 空文档后缀单源判定（W-4）；AG 审计白名单补齐 docxCatalogDedupResetCount 与真断言替换（W-2）；ENT 模型目录快照临时文件去竞态（W-5）
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：WS-WAVE4-PLAN-A-01

## 1. 用户可见症状
1. `plan_workspace_operation(createEmpty: true)` 此前仅放行 `.txt`，无法空建 `.md` / `.html` / `.htm` / `.docx`；且 WS 与 AG 各持一份 `is_supported_empty_doc_path` 副本存在漂移风险（W-4）。
2. `context_compacted` 事件新增的 `docxCatalogDedupResetCount` 未进入 `turn_events::audit_metadata_level` 标量白名单，导致审计日志投影被静默裁切，且原单测使用 `include_str!` 字符串匹配未测真实投影行为（W-2）。
3. `ent::gateway::persist_model_catalog_snapshot` 使用固定 `json.tmp.<pid>` 临时路径，同进程并发写盘存在覆盖/重命名竞态（W-5）。

## 2. 入口点
- `src-tauri/src/workspace/routes.rs`（`is_supported_empty_doc_path`、`route_plan_workspace_operation`）
- `src-tauri/src/workspace/operation.rs`（`empty_document_bytes`、`execute_item`）
- `src-tauri/src/ag/tool_registry.rs`（复用 `crate::workspace::routes::is_supported_empty_doc_path`）
- `src-tauri/src/ag/turn_events.rs`（`audit_metadata_level` 白名单）
- `src-tauri/src/ag/turn_loop_budget.rs`（真实 `audit_metadata_level` 单测）
- `src-tauri/src/ent/gateway.rs`（`persist_model_catalog_snapshot` 唯一临时后缀）

## 3. 相关规则
- `BR-WS-STATE-003`、`BR-WS-DATA-003`、`BR-WS-OBS-002`
- `BR-AG-DATA-002`、`BR-AG-OBS-002`、`BR-AG-OBS-003`
- `X-FORBID-001`、`X-FORBID-002`

## 4. 相关链路
`WS-OPERATION`、`AG-TURN`、`AG-TOOL`、`ENT-GATEWAY`

## 5. 生产者块
- `src-tauri/src/workspace/routes.rs::is_supported_empty_doc_path`
- `src-tauri/src/workspace/operation.rs::empty_document_bytes`
- `src-tauri/src/ag/turn_events.rs::audit_metadata_level`
- `src-tauri/src/ent/gateway.rs::persist_model_catalog_snapshot`

## 6. 消费者块
- `src-tauri/src/ag/tool_registry.rs`（`createEmpty` 参数前置校验）
- `src-tauri/src/ag/turn_loop_budget.rs`（L2 压缩事件审计投影单测）

## 7. 路径上的空规则块
- 无新增空规则块。

## 8. boundary 假设
- `CreateDocumentBundle`（携带 `initialContent`）时的磁盘基线保持不变，仅 `plan.initial_content_ref.is_none()` 时为 `.html`/`.htm` 写入标准空壳。
- 错误码保持 `WS_EMPTY_TXT_CREATE_INVALID` 不变，避免破坏既有错误映射。
- `persist_model_catalog_snapshot` 仍只写公开 `/models` 元数据，不涉密钥或门禁裁决。

## 9. 运行时假设
- 同进程多线程并发写模型目录快照时，原子递增序号确保临时文件路径互不冲突。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib workspace::`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::turn_events`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::turn_loop_budget`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::tool_registry`
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/WS-WAVE4-PLAN-A-01.json` 中 `allowed_files`。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 补建 WS 方案 A 空建与清源第 3 轮（W-2/W-4/W-5）Issue Trace |
