---
文档编号：AG-A1-A2-A3-FIX-01
文档状态：A
负责模块：AG
文档职责：修复 A1（propose_decision 真实执行铁律防幻觉）、A2（主回合单轮输出/思考预算按场景收敛至 16384/8192 + 思考收敛纪律）与 A3（显式视觉体检且 vision=true 必调 L3 截图、二进制 .docx 禁调 read_doc、docx_inspect schema 注明 query_spans 合法过滤字段）
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-AG-M-T-01_代理技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-A1-A2-A3-FIX-01.json 与 AG 源码、提示词、Schema 及单测
使用边界：严格限定于 AG 管辖文件，不触碰 SYS / ED / DE / WS / DOC / ENT / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-A1-A2-A3-FIX-01

## 1. 用户可见症状
1. **[A1 事实幻觉]** 模型在发起“回退列宽改动” `propose_decision` 后，恢复轮 0 工具调用便宣称“列宽改动已从预览中撤销”。
2. **[A2 思考失控]** 主回合下发 `requestedMaxTokens: 65536` 且无思考收敛纪律，异常死锁轮单轮消耗 14K–17K reasoning tokens（171s–205s）。
3. **[A3 视觉漏检 & 误调工具]** 显式要求视觉体检且 `vision=true` 时漏调 `ui_capture_visual`；对二进制 `.docx` 误调 `read_doc`；调用 `docx_inspect(mode="query_spans")` 因缺少 `filter` 合法字段说明反复盲试。

## 2. 入口点
- `src-tauri/src/ag/prompts.rs`、`src-tauri/resources/prompts/l0_system.md`
- `src-tauri/src/ag/prompt_runtime.rs`、`src-tauri/src/ag/turn_loop_provider.rs`
- `src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/docx_ude_tools.rs`
- `src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`

## 3. 相关规则
- `BR-AG-DATA-002`、`BR-AG-DATA-005`、`BR-AG-DATA-018`、`BR-AG-STATE-006`、`BR-AG-VERIFY-001`

## 4. 相关链路
`AG-TURN` → `AG-TOOL`

## 5. 生产者块
- `src-tauri/src/ag/prompt_runtime.rs`、`turn_loop_provider.rs`、`docx_ude_tools.rs`、`tool_registry.rs`、`prompts.rs`

## 6. 消费者块
- `src-tauri/resources/prompts/l0_system.md`、`format/docx.md`、`src-tauri/resources/skills/sop/editorial-docx.md`

## 7. 路径上的空规则块
- 新增输出预算计算函数归既有 `BR-AG-DATA-005` 覆盖，不引入未分类 `rules: []` 块。

## 8. boundary 假设
- `model_capacity().output_tokens` 保持模型真实上限口径不变（不破坏既有容量策略单测与上游拒绝向下学习）；单轮请求预算由 `select_round_output_budget` 按轮次角色收敛（工具/复检轮 `<= 16384`，决策后总结/收尾/冻结工具轮 `<= 8192`）。
- `query_spans` 合法 `filter` 字段严格同源于 `src/docxUde/queryEngine.ts` `SpanQueryFilter`（`quote` / `regex` / `flags` / `captureGroup` / `blockIds` / `includeSideDomains` / `limit`）。

## 9. 运行时假设
- `l0_system.md` 严格 `<= 500` tokens；`format/docx.md` 严格 `<= 400` tokens；`editorial-docx.md` 严格 `<= frontmatter max_tokens <= 1500` tokens。

## 10. 疑似不变量破坏
- 无破坏；保持 L0/L1 KV-Cache 前缀不变性（`guardrail_2`）、三态真值与上游预算拒绝向下学习语义不变。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ag:: -- --test-threads=1`
- `cargo check --manifest-path src-tauri/Cargo.toml`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-A1-A2-A3-FIX-01.json`。
- 禁止修改的文件：所有 SYS / ED / DE / WS / DOC / ENT / CORE 管辖文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（AG A1 / A2 / A3 根因修复 Issue Trace） |
| 2026-12-07 | v1.1 | P1 收敛：清理 RoundOutputBudgetSignals 死字段 is_audit_or_recheck，并与 GW standard 档对齐声明 16,384 双层封顶（W-3） |
