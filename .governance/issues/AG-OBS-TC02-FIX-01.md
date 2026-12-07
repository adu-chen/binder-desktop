---
文档编号：AG-OBS-TC02-FIX-01
文档状态：A
负责模块：AG
文档职责：TC-02 实机收口派单（AG + OBS 侧）：修复 docx_op_catalog 硬编码计数与 columnChart 速查命中、补强增量编辑预览态自检规范、消除 trace.jsonl 并发 seq 乱序与补齐 memory.workspace_bundle_assembled 的 traceId
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-AG-M-T-01_代理技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-OBS-TC02-FIX-01.json 与 AG/OBS 源码、提示词与单测
使用边界：严格限定于 AG / OBS 管辖文件，严禁触碰 SYS / ED / DE / WS / DOC / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-OBS-TC02-FIX-01

## 1. 用户可见症状
1. **[AG · P1 / F1]** `turn_loop_batch.rs:1896` 硬编码 `"3 次"`，模型累计查询 4..8 次 `docx_op_catalog` 时仍提示“已累计查询 3 次”，缺少超预算收敛提示。
2. **[AG · P1 / A1]** 增量插图查询 `columnChart` / `"柱状图"` / `domains=["chart"]` 时，`docx_ude_tools.rs` 中文词/多词裁剪易丢失 `specExamples.columnChart` 且未显式提示 `color` 必须在 `series[]` 元素内而非顶层，导致模型反复查询目录与无谓 `dryRun`。
3. **[AG · P1 / A2]** 增量编辑插入图表/表格或修改封面后，模型偶发回复“你确认后我再跑版式体检”，且偶发单轮空跑 `update_plan`。
4. **[OBS · P2 / F2]** `dev_log.rs:591` 在获取写文件锁前递增 `AtomicU64` 序号，并发埋点写入 `trace.jsonl` 时出现行序与 `seq` 乱序。
5. **[OBS · P2 / F3]** `memory_assembly.rs:268-269` 发射 `memory.workspace_bundle_assembled` 时硬编码 `trace_id=None, session_id=None`，导致回合内残留 `traceId=None` 孤儿事件。

## 2. 入口点
- `src-tauri/src/ag/turn_loop_batch.rs`（`exec_docx_op_catalog_with_dedup`）
- `src-tauri/src/ag/docx_ude_tools.rs`（`exec_docx_op_catalog`、`compact_catalog_domain_for_query`、`domain_matches_query`）
- `src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`
- `src-tauri/src/ag/dev_log.rs`（`DevLogSink::emit_envelope`）
- `src-tauri/src/ag/memory_assembly.rs`（`assemble_workspace_memory_message`）

## 3. 相关规则
- `BR-AG-DATA-018`、`BR-AG-OBS-002`、`BR-AG-OBS-003`、`BR-AST-DATA-002`、`BR-AG-STATE-006`
- 跨模块契约：`A-SYS-I-P-08` C0 / C1 / C2 / C5

## 4. 相关链路
`AG-TURN` → `AG-TOOL` / `AST-MEMORY`

## 5. 生产者块
- `src-tauri/src/ag/turn_loop_batch.rs`、`docx_ude_tools.rs`、`dev_log.rs`、`memory_assembly.rs`

## 6. 消费者块
- `src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`

## 7. 路径上的空规则块
- 新增内部私有辅助函数归既有 `BR-AG-DATA-018` / `BR-AG-OBS-002` `@GOV` 覆盖，不引入未分类 `rules: []` 块。

## 8. boundary 假设
- `src/docxUde/ude_op_catalog.json` 属 ED 管辖，按 C0 不越界改动；AG 侧在 `docx_ude_tools.rs` 对 `block` 域投影补齐 `columnChart` 规范示例与 `specNotes`（兼容内嵌静态目录与前端热同步目录），并修复中文/多词/别名检索。
- `dev_log.rs` 将 `next_seq` 移入 `Mutex<SinkState>` 临界区，确保写入 `trace.jsonl` 与 `ring` 的顺序与 `seq` 严格单调递增；锁异常时保持零副作用降级。
- `memory_assembly.rs` 优先使用显式 `trace_id`/`session_id`，缺省时回退 `AgentContextFacts::V2` 的 `turn_id`/`session_id`，彻底消除 `memory.workspace_bundle_assembled` 的 `traceId=None`。

## 9. 运行时假设
- `format/docx.md` 受 `PACK_FORMAT_DOCX.max_tokens = 400` 约束；`editorial-docx.md` 受 frontmatter `max_tokens`（`<= 1500`）约束。

## 10. 疑似不变量破坏
- 无破坏；保留未知域拒绝 `AG_UDE_CATALOG_DOMAIN_UNKNOWN`、L2 压缩重置计数、锁异常零崩溃降级与 `DATA-ONLY` 围栏语义。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 ag::turn_loop_batch ag::docx_ude_tools ag::dev_log ag::memory_assembly ag::skill_registry ag::prompt_packs`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-OBS-TC02-FIX-01.json`。
- 禁止修改的文件：所有 SYS / ED / DE / WS / DOC / CORE 管辖文件（含 `src/docxUde/ude_op_catalog.json`）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（TC-02 AG + OBS 收口派单 Issue Trace） |
| 2026-12-07 | v1.1 | 清源 v2 收口：修复 B-2（domains=["block","chart"] 禁覆写完整 block 域、chart 别名去重键与 query 过滤归一）；完成 W-1（ED 已将 chartType 与 specNotes.columnChart 写入 ude_op_catalog.json，删除 Rust 侧临时猴补丁 enrich_block_domain_column_chart 保持唯一真源）；归档 Scope 至 archive |
