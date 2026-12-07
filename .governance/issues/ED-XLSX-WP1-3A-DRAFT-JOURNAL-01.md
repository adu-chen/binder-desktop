---
文档编号：ED-XLSX-WP1-3A-DRAFT-JOURNAL-01
文档状态：A
负责模块：ED / DE
文档职责：XLSX Phase 1 WP-1.3a：拆分 xlsx_session.rs 巨石、冻结对接 WP-1.4/1.5 的纯净 camelCase DTO 契约、落地可屏蔽统一 journal 与真 logical_state_preview 多提案叠加/精确回滚、compact_appended_styles 孤儿样式回收、ed.xlsx_list_dirty_sessions 与 readOnly 只读兼容入口、以及 SQLite pending_diffs 实体归属列持久化
上游约束：A-SYS-I-P-05_标准XLSX工作簿协议.md、A-ED-M-T-01_编辑器技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/ED-XLSX-WP1-3A-DRAFT-JOURNAL-01.json 与 src-tauri/src/ed/xlsx_session/*、src-tauri/src/de/xlsx_diff.rs
使用边界：严格限定于 ED / DE / DB 迁移与 lib.rs 路由注册，严禁触碰 WP-1.4 / WP-1.5 归属文件（action_meta_tools.rs、action_providers/mod.rs、turn_tool_dispatch.rs、FileTree.tsx、deService.ts、edService.ts、fileFormats.ts、workspace/operation.rs）
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ED-XLSX-WP1-3A-DRAFT-JOURNAL-01

## 1. 用户可见症状
1. 当前 `de/xlsx_diff.rs` 停留在悬空 Pending 队列模型（接受前画布空白），多提案按 ⌘S 保存时接受第 1 张后其余提案被全部置 `Expired` 并静默吞掉丢弃；
2. 拒绝提案无法按可屏蔽事务精确回滚，且提案阶段追加的孤儿样式可能残留在 `styles.xml`；
3. `XlsxDryRunSample` 缺展示态字段、`XlsxProposalReceipt` 瘦身回执缺失、`pending_diffs` 缺少 `chat_session_id`/`turn_id`/`task_run_id` 实体列、`ed.xlsx_list_dirty_sessions` 缺失，阻塞 `WP-1.4` 与 `WP-1.5` 并行集成；
4. `src-tauri/src/ed/xlsx_session.rs` 膨胀至 7,611 行单文件，耦合过高不利迭代。

## 2. 入口点
- `src-tauri/src/ed/xlsx_session/`（拆分原 `src-tauri/src/ed/xlsx_session.rs`）
- `src-tauri/src/ed/routes.rs`（`ed.xlsx_open_session` 增加默认 `false` 的 `readOnly` 参数、新增 `ed.xlsx_list_dirty_sessions`）
- `src-tauri/src/lib.rs`（注册并分发 `ed.xlsx_list_dirty_sessions`）
- `src-tauri/src/de/xlsx_diff.rs`、`src-tauri/src/de/routes.rs`、`src-tauri/src/db/mod.rs`（Migration v27 实体归属列）

## 3. 相关规则
- `BR-ED-DATA-011`、`BR-DE-DATA-004`、`BR-DE-STATE-001`、`BR-SYS-PERSIST-001`

## 4. 相关链路
`ED-XLSX-SESSION` → `DE-DIFF` → `ED-SAVE`

## 5. 生产者块
- `src-tauri/src/ed/xlsx_session/*`、`src-tauri/src/de/xlsx_diff.rs`、`src-tauri/src/db/mod.rs`

## 6. 消费者块
- `src-tauri/src/ed/routes.rs`、`src-tauri/src/de/routes.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`（保持向后兼容）及后续 `WP-1.4` / `WP-1.5`

## 7. 路径上的空规则块
- 无新增未分类 `rules: []` 块。

## 8. boundary 假设
- `xlsx_session/mod.rs` 100% 兼容 re-export 既有公开符号；
- `stage_agent_proposal_tx` 将提案直接写入可屏蔽统一 `journal`（`XlsxTxOrigin::AgentDraft`）并物化进 `overlay`，非重叠多提案（含跨 Sheet）共存，重叠提案先 tombstone 旧提案并标记 `superseded_by_diff:<new_plan_id>`；拒绝单卡仅 tombstone 并 `rebuild_overlay()`，100% 保留后续人工改动；`save_session` 通过 `compact_appended_styles` 过滤孤儿样式；
- `XlsxProposalReceipt` 全字段采用纯净 `camelCase`；`XlsxAdjudicationResult` 含 `affectedCells` 与 `fullReloadNeeded`；
- `persist_xlsx_proposal_to_db` 写入完整载荷与 `pending_diffs` 的 `chat_session_id`/`turn_id`/`task_run_id` 实体列。

## 9. 运行时假设
- 新增 `T-SESSION-01` 端到端单测覆盖真 `logical_state_preview`、多表提案共存、重叠取代、穿插人工编辑后单卡拒绝、孤儿样式零落盘、`accept_all_pending_for_save`、`list_dirty_sessions`、`read_only` 只读会话及 SQLite 实体列持久化与查询。

## 10. 疑似不变量破坏
- 无破坏；既有 `ed::xlsx_session` 22 个单测、`de::xlsx_diff` 单测、`ag::xlsx_edit_tools` 3 个单测及 `db::` 迁移测试均须 100% 通过且 0 编译器警告。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ed::xlsx_session`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib de::xlsx_diff`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::xlsx_edit_tools`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib db::`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ED-XLSX-WP1-3A-DRAFT-JOURNAL-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及 `WP-1.4 / WP-1.5` 归属文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Phase 1 WP-1.3a 拆模块、DTO 冻结、真 logical_state_preview 与实体列持久化） |
