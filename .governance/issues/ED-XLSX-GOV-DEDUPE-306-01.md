# Issue Trace: ED-XLSX-GOV-DEDUPE-306-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE_MINOR · governance_phase: IMPLEMENTATION · 基线：`4d9bcf91`

## 1. 用户可见症状（治理层）
1. `layout_structure.rs` 同文件两个 @GOV 块都声明
   `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306`：
   - `:14` 挂在 `pub fn commit_style_patch`（单范围参数变体）；
   - `:55` 挂在 `pub fn commit_style_patches`（多区段、单事务、单 revision、单 journal 的真实实现）。
2. audit 报 `CODE_BLOCK_ID_DUPLICATE`（同一 ID 两个 owner），治理追溯出现多主责假象。

## 2. 入口点
- `src-tauri/src/ed/xlsx_session/layout_structure.rs`（`commit_style_patch` / `commit_style_patches`）

## 3. 相关规则
`BR-ED-DATA-011`（会话单事务/撤销日志）。按 ADU §4.5「薄包装函数」情况二：
`commit_style_patch` 只是 `commit_style_patches` 的参数变体/语法糖，不是独立 CHAIN 入口，
不需要独立 @GOV，由被委托块覆盖。

## 4. 相关链路
`ED-EDIT`（仅注释变更，不改变链路实现）。

## 5. 生产者块
保留 `:55` 的 `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306`（`commit_style_patches`，真实实现）。

## 6. 消费者块
`commit_style_patch` 的调用方（routes/前端）继续由该块覆盖；函数签名与行为不变。

## 7. 路径上的空规则块
删除薄包装块的 @GOV 后不留 `rules: []` 空块；无新增 triage 记录。

## 8. boundary 假设
- 删除块不改变 `commit_style_patch` 的输入/输出：仍转发为单元素 `Vec<XlsxStyleRangePatch>`
  给 `commit_style_patches`，由后者完成预算、样式解析、单事务与撤销日志。
- 保留块 boundary 仍准确描述多区段实现。

## 9. 运行时假设
纯注释删除，无编译/行为变化；并发 PPTX 任务的告警与本单无关。

## 10. 疑似不变量破坏
- 不改变函数签名、调用方与事务语义。
- 不删除真实实现的 @GOV；仅移除重复的薄包装标注。
- 不修改 ADUS（由生成器刷新）。

## 11. 任务目标与范围
1. 删除 `commit_style_patch` 上方的 @GOV 块（ADU §4.5 情况二，方案 A）。
2. 保留 `commit_style_patches` 的 `-306` 块作为唯一 owner。
3. 复跑审计，确认 `CODE_BLOCK_ID_DUPLICATE` 消除。

## 12. 允许修改与禁止触碰边界
允许：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/ed/xlsx_session/layout_structure.rs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/**`、其他 Rust 源文件。

## 13. 验证计划
- `cargo test --lib`（纯注释，确认无回归）
- `npm run governance:audit`（`-306` 重复消除）
- `npm run test:governance`（30/30）
- `npm run test:plan -- --files <changed_files>`
