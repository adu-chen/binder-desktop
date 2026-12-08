# Issue Trace: ED-XLSX-WP3-4C-XLSX-PROMPT-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`16785d47`

## 1. 用户可见症状
1. `format/xlsx.md` 格式心智包仍是 Phase 2 口径：主推 `propose_workbook_ops`，只覆盖
   `set_value`/`apply_style_range`，列宽/合并仍指向 `workbook.set_layout/set_merge`，
   与 Phase 3 的 `xlsx_op_catalog` / `xlsx_inspect` / `xlsx_edit` / `xlsx_lint` 完全脱节。
2. AI 在表格任务里因此容易：重复提交待审提案、重读空白底稿、用旧工具名、不知道
   merge/layout/chart/cf/dv/page/data 已可一次提交、把 sheet.* 塞进批次。
3. 缺少与 `format/docx.md` 对齐的「读检 → 写入 → 自检 → 待审态」红线纪律。

## 2. 入口点
- `src-tauri/resources/prompts/format/xlsx.md`（格式心智包，`include_str!` 嵌入）
- `src-tauri/src/ag/prompts.rs`（`CRAFT_MINDSET_XLSX` + 内容回归测试）
- `src-tauri/src/ag/prompt_packs.rs`（`PACK_FORMAT_XLSX.max_tokens`）

## 3. 相关规则
`BR-AG-DATA-014`（XLSX 只读目录/观测）、`BR-AG-DATA-017`（可编辑 XLSX 代理提案）。
无 RULE_MISSING。

## 4. 相关链路
`AG-TOOL`（工具选择/参数纪律）与 `AG-ASSIST` 的格式心智提示，不涉及运行时写链路。

## 5. 生产者块
- `CRAFT_MINDSET_XLSX`（include_str 资源）
- `PACK_FORMAT_XLSX`（格式 Pack 元数据）

## 6. 消费者块
- `prompt_packs::ALL_REGISTERED_PACKS` / `capability_instructions`（XLSX 目标格式激活）
- `prompt_runtime` 既有断言（标题短语）

## 7. 路径上的空规则块
提示词文本不新增 @GOV 块；内容回归由 `prompts.rs` 新增测试锁定关键算子与红线。

## 8. boundary 假设
- 心智包只描述工具选择与纪律，不承诺未实现能力：`sheet.*` 明确走
  `workbook.manage_sheet`，`layout.auto_fit` 明确属前端，未 ready 算子要求先查目录。
- 预算红线：Pack 内容按 `estimate_cjk_tokens`（ASCII/4 + 非 ASCII/2）估算 ≤ 420；
  改写后 374 tok，不触碰 L0/单 Pack 硬红线。

## 9. 运行时假设
- `format/xlsx.md` 经 `include_str!` 编译进二进制；开发期可用 `BINDER_PROMPT_DIR` 热覆盖。
- 目标格式为 XLSX 时激活该 Pack；`max_tokens` 仅作预算声明，实际内容以估算为准。

## 10. 疑似不变量破坏
- 不改变工具实现与协议；仅改提示词文本与 Pack 预算元数据。
- 不删除既有红线（只读原件、禁止伪造、确定性计算、待审态不重复提交）。
- 保留 `prompt_runtime` 既有标题短语断言，避免格式激活回归。

## 11. 任务目标与范围（WP-3.4c）
1. 重写 `xlsx.md`：建档/只读边界、读检三原语、`xlsx_edit` 全算子、设计规范、
   待审态与自检红线，对标 `docx.md` 的密度与可执行性。
2. `PACK_FORMAT_XLSX.max_tokens` 300→420（内容估算 374）。
3. 新增回归测试锁定 Phase 3 算子名与红线关键词。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/resources/prompts/format/xlsx.md`、`src-tauri/src/ag/prompt_packs.rs`、
`src-tauri/src/ag/prompts.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、其他格式心智包、`src/**`。

## 13. 验证计划
- `cargo test --lib`（新增 1 例内容回归；Pack 预算护栏必须通过）
- `npx tsc --noEmit`（确认未触前端）
- `npm run test:governance` 与 `npm run governance:audit`
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
