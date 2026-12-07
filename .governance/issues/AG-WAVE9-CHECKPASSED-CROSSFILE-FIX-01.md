# Issue Trace: AG-WAVE9-CHECKPASSED-CROSSFILE-FIX-01

1. **问题摘要**：
   - **A1 [P1]**：`turn_loop_batch.rs:2042-2073` 在 `error_count == 0 && warning_count == 0` 走 `SM-AG-05 CheckPassed` 时未注入 `self_check_status` / `self_check_note`，导致模型缺少“版式体检已全绿放行、请直接收尾”的明确收敛信号，容易重复调用 `docx_inspect` 空转。
   - **B2 [P1]**：
     1. `turn_loop_batch.rs:1317-1321` 在任意 `end_after_diff_proposal && exec.success` 后一律无条件触发 `PROPOSAL_RECORDED_EARLY_STOP`，导致跨文件写批次（如 `propose_workbook_ops(.xlsx)` 后接 `docx_edit(.docx)`）被误跳过；
     2. `append_skipped_tool_receipts`（L1845-1872）跳过工具调用时未向 `dev_log` / `trace.jsonl` 发射 `tool_call_skipped` 事件，形成可观测黑洞。
   - **B3 [P1]**：`turn_loop_batch.rs:1564-1597` 在 `post_propose_edit` 回填 `next_base` 时包含了 `propose_workbook_ops`，且对 `propose_edit` / `docx_edit` / `html_edit` 回填前未校验编辑目标路径与 `active_snapshot.rel_path` 匹配，导致活动 DOCX 文档的 `contentHash` 串台写入 XLSX 或其他文档提案回执。
   - **A2 [P2]**：编辑规范提示未强调命中 `[WORKSPACE MEMORY & STYLE PREFERENCES]` 中的具体字号、色号、表格线偏好时须在首轮建档样式参数中显式落参。
2. **所属模块**：AG（`src-tauri/src/ag/turn_loop_batch.rs`、`src-tauri/src/ag/prompts.rs`）。
3. **涉及规则与链路**：`AG-TOOL` / `AG-TURN` / `BR-AG-STATE-002` / `BR-AG-STATE-006` / `BR-AG-OBS-002`。
4. **修复方案**：
   - **A1**：`apply_layout_audit_self_check_verdict` 在 `error_count == 0 && warning_count == 0` 走 `CheckPassed` 时同样注入 `self_check_status: "passed"`、`self_check_error_count: 0`、`self_check_warning_count: 0` 与明确收敛提示 `self_check_note`，并更新场景 4 单测断言。
   - **B2**：新增 `normalize_tool_target_rel_path`、`extract_tool_target_rel_path`、`should_early_stop_after_proposal`：仅当 `remaining_calls` 为空，或存在指向同一规范化目标文件（或无法识别目标路径）的写工具时才触发 `PROPOSAL_RECORDED_EARLY_STOP`；对跨文件写调用允许串行继续执行。在 `append_skipped_tool_receipts` 跳过调用时同步经 `ag::dev_log::emit` 记录 `tool_call_skipped`（含 `toolCallId`、`toolName`、`reason`）。补跨文件/同文件/未知路径单测。
   - **B3**：从 `post_propose_edit` 刷新与 `next_base` 回填分支移除 `propose_workbook_ops`；抽取 `should_backfill_next_base_from_active_snapshot`，要求编辑工具为 `propose_edit`/`docx_edit`/`html_edit` 且编辑目标路径与 `active_snapshot.rel_path` 规范化匹配时才回填 `next_base`，并补单测。
   - **A2**：在 `prompts.rs::DOCUMENT_EDIT_INSTRUCTIONS` 轻度补充命中 `[WORKSPACE MEMORY & STYLE PREFERENCES]` 的具体字号/色号/表格线偏好时须在首轮建档样式参数中显式落参的要求。
5. **边界与不变量**：
   - 保持 `SM-AG-02` 状态机合法转移（跨文件续跑走 `TlEv::NextToolCall`，同文件/尾批提案走 `TlEv::ProposalRecorded`）。
   - 仅触碰 `src-tauri/src/ag/turn_loop_batch.rs` 与 `src-tauri/src/ag/prompts.rs` 及本单治理文件。
6. **验证计划**：
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 ag::turn_loop_batch ag::prompts ag::prompt_runtime`
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 ag::`
   - `cargo check --manifest-path src-tauri/Cargo.toml`
   - `npm run test:plan -- --files src-tauri/src/ag/turn_loop_batch.rs src-tauri/src/ag/prompts.rs`
   - `npm run governance:audit`
7. **未验证项（显式声明）**：G5 真实桌面应用端到端验证（0 error/0 warning 全绿放行后直接收尾、`propose_workbook_ops` + `docx_edit` 跨文件批连续执行、`trace.jsonl` 记录 `tool_call_skipped`、XLSX 回执不串台 DOCX `contentHash`、工作区样式记忆首轮显式落参）待重启桌面端实测。
8. **确认状态**：用户派单 `AG-WAVE9-CHECKPASSED-CROSSFILE-FIX-01` 已明确授权实现。
