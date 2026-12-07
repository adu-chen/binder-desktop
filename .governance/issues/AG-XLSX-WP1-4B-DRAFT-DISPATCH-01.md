# Issue Trace — AG-XLSX-WP1-4B-DRAFT-DISPATCH-01

1. **任务编号**：`AG-XLSX-WP1-4B-DRAFT-DISPATCH-01`（主规划 `WP-1.4b`，承接 `WP-1.3a` 已落地的 `de::xlsx_diff::stage_agent_proposal_tx`）
2. **归属模块**：`AG`（单模块范围锁，零触碰 `DOC`/`ED`/`DE`/`WS`/`PRV`）
3. **触发原因**：
   - `propose_workbook_ops` 此前仍走旧 `create_xlsx_proposal` 悬空试算并在回执 JSON 中塞入完整 `proposal.patches`（大表 10,000 格撑爆上下文）；
   - `turn_tool_dispatch.rs` 的 `propose_workbook_ops` 分支未推入 `diff_events`，且固定 `end_after_diff = true`，导致 `TaskRunDock` / `MessageList` / `diff_proposed` 丢失 XLSX 提案事件，且出现 `=1/0` 等公式错误时无法留在本回合自愈；
   - `action_providers/mod.rs` 中的 `workbook.set_layout` 与 `workbook.set_merge` 此前直调 `commit_layout_update` / `commit_merge_cells` 绕过 `DE` 审阅层。
4. **影响链路**：`AG-TOOL`、`BR-AG-DATA-014`、`BR-AG-STATE-002`
5. **允许修改文件**：
   - `src-tauri/src/ag/xlsx_edit_tools.rs`
   - `src-tauri/src/ag/turn_tool_dispatch.rs`
   - `src-tauri/src/ag/action_providers/mod.rs`
   - `.governance/issues/AG-XLSX-WP1-4B-DRAFT-DISPATCH-01.md`
   - `.governance/scopes/AG-XLSX-WP1-4B-DRAFT-DISPATCH-01.json`
6. **核心设计要点**：
   - `exec_propose_workbook_ops_with_trace` 切入 `de::xlsx_diff::stage_agent_proposal_tx`，回传冻结契约的纯净 `camelCase` `XlsxProposalReceipt`（含 `proposalBatchId`/`diffId`/`relPath`/`draftApplied`/`samples`/`hostDiagnostics`/`needsSelfHeal`，零 `patches` 膨胀）；
   - `turn_tool_dispatch.rs` 的 `propose_workbook_ops` 传入 `ProposalTraceMeta { chat_session_id, turn_id, task_run_id, summary }`，向 `diff_events` 推入 `(proposalBatchId, 1, 1, diffId, relPath)`，按 `!receipt.needs_self_heal` 设置 `end_after_diff`，落库 SQLite `pending_diffs`，并发出 `binder:xlsx-proposals-changed` 与 `binder:xlsx-session-changed` 双事件；
   - `workbook.set_layout` 与 `workbook.set_merge` 改走 `de::xlsx_diff::stage_agent_proposal_tx`（`XlsxJournalOp::LayoutDelta` / `XlsxJournalOp::MergeDelta`），`turn_tool_dispatch.rs` 在 `invoke_action` 返回 `data.receipt` 时同步落库、推入 `diff_events` 并广播会话变更事件。
7. **禁止修改文件**：`DOC`/`ED`/`DE`/`WS`/`PRV` 源码及核心治理控制文档。
8. **验证计划**：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::xlsx_edit_tools ag::turn_tool_dispatch ag::action_providers`（零警告通过）。
