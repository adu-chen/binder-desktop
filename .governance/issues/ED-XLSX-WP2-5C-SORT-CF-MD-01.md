# Issue Trace: ED-XLSX-WP2-5C-SORT-CF-MD-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`c22450a2`

## 1. 用户可见症状
1. **排序**：Ribbon 只有「升序/降序」两个单键按钮，无法按「第二键、第三键」排序；
   后端 `ed.xlsx_sort_range` 已支持 `keys[]`，前端没有多列入口。
2. **条件格式**：只能「应用预设 / 清除本表全部」，看不到已有的规则清单，也无法：
   单条删除、只清当前选区的规则、修改阈值（>0 / <0）或配色；误加一条规则只能清空全表。
3. **复制为 Markdown**：对有筛选的表格复制时把筛选隐藏行一起复制，且输出的是单元格原始文本
   （公式原文/未格式化数值），不是用户看到的值。

## 2. 入口点
- `src/components/ed/sheet/ribbon/DataTab.tsx`（排序按钮组）
- `src/components/ed/sheet/ribbon/HomeTab.tsx`（条件格式菜单）
- `src/components/ed/sheet/hooks/useSheetDataActions.ts::handleSort`
- `src/components/ed/SheetEditor.tsx::onAddConditionalFormat / onClearConditionalFormats / handleCopyMarkdown`

## 3. 相关规则
`BR-ED-DATA-011`（选区命令与会话事务）、`BR-ED-DATA-004`（筛选可见性与展示值）。
无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（排序/条件格式/剪贴板命令）。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-342` 位于 `src/components/ed/sheet/hooks/useSheetDataActions.ts`
- `BR-ED-DATA-011-API-ED-ED-EDIT-334/335` 位于 `src/services/xlsxService.ts`（`sortXlsxRange` 已支持多键）

## 6. 消费者块
- `src/components/ed/sheet/overlays/SortDialog.tsx`（新增多列排序弹窗）
- `src/components/ed/sheet/overlays/ConditionalFormatManager.tsx`（新增规则管理弹窗）
- `src/components/ed/SheetEditor.tsx`（命令编排与持久化）

## 7. 路径上的空规则块
新增两个弹窗组件为纯展示 + 受控回调（`rules: []` UTIL）；`SheetDataOps` 新增 Markdown 序列化为 UTIL。

## 8. boundary 假设
- 排序仍由 Rust 权威会话执行（`ed.xlsx_sort_range`，多键 `keys[]`），前端只收集键位与表头勾选，
  不改写数据、不直写盘；`lifecycle_assumption=session_draft` 成立。
- 条件格式沿用既有 `conditionalFormats` 布局 DTO 持久化（`ed.xlsx_set_layout`），
  管理弹窗只增删改本地规则并一次性提交，不引入新写路径。
- Markdown 复制只读当前选区文本，不触发任何会话写入。

## 9. 运行时假设
- `caller_context=SheetEditor`：排序弹窗在打开时解析一次排序目标（`resolveSortTarget`），
  套用时复用同一 `range/hasHeader`，避免选区在两帧间变化导致错排。
- `runtime_guard=readOnly`：Ribbon 与弹窗仅在 `!readOnly` 挂载；Markdown 复制属只读操作。

## 10. 疑似不变量破坏
- 不破坏「排序保留表头」：`hasHeader` 仍由 `resolveSortTarget` 推断并允许弹窗内覆盖。
- 不破坏「条件格式不误删他表规则」：保存时只替换当前工作表规则，其他表规则原样保留。
- 不破坏「筛选语义」：Markdown 仅排除筛选隐藏行，可见行的展示值不变。
- 已知边界：`highlight_gt/lt` 的 bg/text 颜色目前未写入 OOXML `<dxfs>`（DOC 层缺口，
  见 unresolved_items），本单只做会话内可视化与阈值持久化，不伪装已落盘。

## 11. 任务目标与范围（WP-2.5 第三批）
1. **多列排序弹窗**：`SortDialog` 支持多排序键（列 + 升/降序 + 增删）、表头勾选；
   套用时一次性调用 `sortXlsxRange(keys[], hasHeader)`，并复用既有会话同步/瓦片重载。
2. **条件格式管理**：`ConditionalFormatManager` 列出当前表规则（类型/区域/参数），
   支持单条删除、只清选区规则、清全表、编辑阈值与配色后一次性保存。
3. **复制为 Markdown**：排除筛选隐藏行，输出格式化计算值（`formatCellForCanvas`），
   转义 `|` 与换行，保持表头分隔行。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/components/ed/sheet/overlays/SortDialog.tsx`、`src/components/ed/sheet/overlays/ConditionalFormatManager.tsx`、
`src/components/ed/sheet/ribbon/{types,HomeTab,DataTab}.tsx`、`src/components/ed/sheet/SheetRibbon.tsx`、
`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/hooks/useSheetDataActions.ts`、
`src/sheet/interaction/SheetDataOps.ts`、`src/sheet/sheetCore.test.ts`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/**`。

## 13. 验证计划
- `npx tsc --noEmit`（0 error）
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - 纯函数：Markdown 序列化（转义/隐藏行/计算值）、多键排序键位映射
  - 交互：多列排序弹窗调用 `sortXlsxRange` 双键 + 表头勾选；条件格式管理保存/删除/清选区；
    Markdown 复制排除筛选隐藏行
- `npm run test:governance`（ED 计数同步后 30/30）
- `npm run governance:audit`（与基线失败集合比对，不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
