# Issue Trace: DOC-XLSX-GOV-DEDUPE-303-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE_MINOR · governance_phase: IMPLEMENTATION · 基线：`04cc2da8`

## 1. 用户可见症状（治理层）
1. `QUERY-DOC-DOC-CONVERT-303` 同时挂在两处：
   - `src-tauri/src/doc/native_xlsx/reader.rs:576`（实际挂在 `struct XlsxSheetRowIndex` 上方，
     boundary 描述的是范围读取 `XlsxBytesSheetIdAndBoundedRect → TypedXlsxRangeReadResult…`）；
   - `src-tauri/src/doc/xlsx_styles.rs:144`（`parse_theme_palette`，boundary 描述主题调色板 12 槽）。
2. 真正的范围读取函数 `reader.rs::read_range_from_bytes` 没有 @GOV，治理追溯断裂；
   audit `CODE_BLOCK_ID_DUPLICATE` 报同一 ID 两个 owner。
3. 主题解析被挂在 `BR-DOC-DATA-004`（范围读取保真/写回基线）下，但规则原文未声明主题/样式解析。

## 2. 入口点
- `src-tauri/src/doc/native_xlsx/reader.rs`（`read_range_from_bytes` / `XlsxSheetRowIndex`）
- `src-tauri/src/doc/xlsx_styles.rs`（`parse_theme_palette`）
- `docs/01_modules/DOC/DOC_triage.md`（规则缺口登记）

## 3. 相关规则
`BR-DOC-DATA-004`（范围读取保真与写回基线，`A-DOC-M-T-01` §标准 XLSX 工作簿）。
本单确认：主题调色板解析**不在**该规则明文约束面，按 ADU §5.2 登记 `RULE_MISSING` 规则缺口。

## 4. 相关链路
`DOC-CONVERT`（只读查询块），不改变运行时行为。

## 5. 生产者块
- 移动后的 `BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303`（`read_range_from_bytes`）
- 新的 `UTIL-DOC-DOC-CONVERT-334`（`parse_theme_palette`，`rules: []`）

## 6. 消费者块
- `reader.rs::inspect_workbook_bytes` 等调用方；`docs/01_modules/DOC/DOC_triage.md` 规则缺口记录。

## 7. 路径上的空规则块
`parse_theme_palette` → `UTIL-DOC-DOC-CONVERT-334`（`rules: []`），triage 分类 `RULE_MISSING`，
需人类裁决是否新增主题/样式解析规则或扩展 `BR-DOC-DATA-004` 声明范围。

## 8. boundary 假设
- `-303` boundary 与 `read_range_from_bytes` 实现一致：0-based 矩形、sheetId、类型化结果、
  不丢前导零、不修改工作簿。
- 主题解析 boundary 改为 `out=DrawingMlThemePalette12SlotsOrNone`（解析失败返回 None，
  不静默补槽），`does_not=own_decision`。

## 9. 运行时假设
纯注释/治理文件变更，无运行时行为变化；`cargo check` 不受影响（并发 PPTX 告警非本单引入）。

## 10. 疑似不变量破坏
- 不改变 `read_range_from_bytes` / `parse_theme_palette` 行为与签名。
- 不删除既有 boundary 语义；`-303` 仅换挂载点。
- 不新增规则 ID；规则缺口按 triage 正式登记，不硬挂 `BR-DOC-DATA-004`。

## 11. 任务目标与范围
1. 将 `-303` 块从 `struct XlsxSheetRowIndex` 上方移动到 `read_range_from_bytes` 上方。
2. `parse_theme_palette` 顺延为 `-334`；因无规则归属，按 ADU 使用 `UTIL-DOC-DOC-CONVERT-334`
   （无规则块不允许 `QUERY-` 无规则前缀；数字后缀按指示保持 334）。
3. `DOC_triage.md` 登记 `RULE_MISSING` 规则缺口。
4. 复跑审计，确认本对撞号消除；记录其余存量发现。

## 12. 允许修改与禁止触碰边界
允许：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/doc/native_xlsx/reader.rs`、`src-tauri/src/doc/xlsx_styles.rs`、
`docs/01_modules/DOC/DOC_triage.md`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/**`、其他 Rust 源文件。

## 13. 验证计划
- `cargo test --lib`（纯注释变更，确认无编译/测试回归）
- `npm run governance:audit`（`-303` 重复消除；记录剩余 `EFFECT-ED-ED-EDIT-306` 存量重复）
- `npm run test:governance`（30/30）
- `npm run test:plan -- --files <changed_files>`
