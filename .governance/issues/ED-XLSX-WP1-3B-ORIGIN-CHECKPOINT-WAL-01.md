# Issue Trace: ED-XLSX-WP1-3B-ORIGIN-CHECKPOINT-WAL-01

## 1. 任务目标与范围
执行《Binder XLSX 全栈架构、业务逻辑与功能升级总体方案 v1.1》Phase 1 `WP-1.3b`：
1. **不可变 `SessionOrigin` + 指纹脏态判定（`persisted_fingerprint`）**：打开会话时冻结 `SessionOrigin`（`BaseBytesRef::InMemory` ≤ 20 MB / `BaseBytesRef::TempFile` > 20 MB、`origin_overview`、`origin_style_count`、`origin_merges`、`origin_layouts`），`save_session()` 永不覆写 `origin`；引入按 `!tombstoned` `journal[..undo_cursor]` 计算的确定性 64 位 `persisted_fingerprint`，实现跨 `⌘S` 保存边界按 `⌘Z` 回到 `undo_cursor = 0`（含单元格/样式/合并/布局/结构变更）正确标脏且二次 `⌘S` 精确还原磁盘字节。
2. **布局与结构变更统一入 `journal`（彻底消除 `direct_layout_overrides`、`ses.journal.clear()` 与结构改写前强刷落盘）**：
   - `commit_layout_update` 改为写入 `XlsxJournalOp::LayoutDelta` 事务并支持完整撤销/重做；
   - `mutate_sheet_structure`（`add_sheet` / `rename_sheet` / `delete_sheet` / `duplicate_sheet` / `mutate_grid_structure`）改为纯内存/临时文件物化 + 写入 `XlsxJournalOp::StructureCheckpoint`，未显式 `save_session()` 前**零写入目标 `.xlsx`**，不清空 `journal`，支持完整跨结构/跨保存撤销与重做；
   - 全量替换会话内过时磁盘读回退（`commit_transaction` / `step_history` / `stage_draft_transaction` / `tombstone_draft_transaction` / `commit_style_patch` / `read_range_with_session` / `recalc`），统一读取当前活跃基线（`SessionOrigin` 或最近活跃 `StructureCheckpoint`）。
3. **Append-Only NDJSON WAL 崩溃恢复（`ed/xlsx_session/wal.rs`）**：
   - 在 `<ws_root>/.binder/sessions/xlsx/<artifact_id>.wal.ndjson` 追加记录 `SessionOpened` / `TxAppended` / `StylesSynced` / `TxOriginUpdated` / `TxTombstoned` / `CursorMoved`（只读会话永不写 WAL）；
   - `open_or_get_session`（`read_only == false && !discard_unsaved`）在磁盘基线 SHA-256 匹配时自动重放 WAL 并置 `recovered_from_wal = true`；
   - `save_session()` 成功或 `discard_unsaved = true` 时清理 WAL 及关联检查点文件。
4. **端到端回归测试矩阵（`T-SESSION-01` Part 2/3）**：覆盖跨保存全链路撤销还原、纯内存 `StructureCheckpoint` 不提前写盘且可撤销重做、WAL 崩溃恢复与保存后清空验证。

## 2. 涉及模块与静态规则
- 模块：`ED`（`src-tauri/src/ed/xlsx_session/*`）、`DE`（`src-tauri/src/de/xlsx_diff.rs` 同步 `XlsxJournalOp::StructureCheckpoint` 冲突指纹匹配）
- 规则：`BR-ED-DATA-011`、`BR-DOC-DATA-004`
- 链路：`ED-EDIT`

## 3. 允许修改与禁止触碰边界
- 允许范围：
  - `src-tauri/src/ed/xlsx_session/mod.rs`
  - `src-tauri/src/ed/xlsx_session/types.rs`
  - `src-tauri/src/ed/xlsx_session/session_core.rs`
  - `src-tauri/src/ed/xlsx_session/tx_journal.rs`
  - `src-tauri/src/ed/xlsx_session/layout_structure.rs`
  - `src-tauri/src/ed/xlsx_session/data_ops.rs`
  - `src-tauri/src/ed/xlsx_session/recalc.rs`
  - `src-tauri/src/ed/xlsx_session/wal.rs`（新增）
  - `src-tauri/src/ed/xlsx_session/tests.rs`
  - `src-tauri/src/de/xlsx_diff.rs`
  - `src-tauri/src/ag/action_providers/mod.rs`（人类确认方案 1 放开：将 `workbook.mutate_grid` / `workbook.manage_sheet` 返回的 `persisted` 与对应单测断言对齐到 `WP-1.3b` 内存 `StructureCheckpoint` 语义）
- 禁止范围：不可变治理控制文档（`ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / `governance.config.json` / `APC` / `ADUS`）及系统架构组 `WP-1.4 / WP-1.5` 归属文件。

## 4. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（全量 Rust 库测试，零编译警告）
- `npm run test:governance`
- `npm run governance:audit`
