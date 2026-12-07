# Issue Trace: ED-XLSX-WP2-5B-RIBBON-COMMANDS-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`a771acf3`

## 1. 用户可见症状
1. **暖纸斑马纹**：对筛选数据区应用时按行 `void handleApplyStyle(...)` 并发发出成百上千个
   `ed.xlsx_apply_style`，全部携带同一 `baseRevision`，绝大多数被后端判为版本冲突；偶发成功的行
   也互相覆盖，效果不可预期且不可一步撤销。
2. **粗外侧框线**：把 `medium` 四面边框施加到选区内**每一格**，内部格线也变粗，视觉上是一整块
   粗网格而不是「仅外圈粗框」。
3. **插入汇总行**：按钮直接复用 `onInsertTotalRow={handleAutoSum}`，点击结果是「自动求和」，
   不会跳到末行、不会插行、也不会写 `=SUBTOTAL(9,…)`。
4. **导出筛选 CSV**：导出走后端 `exportXlsxCsv` 全表导出，过滤掉的隐藏行被一起导出，
   用户拿到的不是当前筛选结果。
5. **空动态托盘**：从「视图 → 动态工具栏」调出图表/筛选/AI 页签但当前无对应对象时，
   托盘展开成 80px 空白，没有任何解释。
6. **格式刷**：只复制 15 个字段中的 8 类，漏掉四边线型、线色、缩进、文字旋转 7 个字段；
   不支持多选区平铺、双击锁定连刷与 `Esc` 取消。
7. 上述批量样式缺陷的根因是后端只提供单矩形样式命令；多区段只能重复调用，
   既非单事务也无法原子撤销。

## 2. 入口点
- `src/components/ed/SheetEditor.tsx::onApplyZebraStripes` / `onInsertTotalRow` / `onExportCsv` /
  `onToggleFormatPainter` / `onRibbonOverlayHeightChange`
- `src/components/ed/sheet/ribbon/{HomeTab,TableDesignTab}.tsx`（框线/斑马纹/汇总行按钮）
- `src/components/ed/sheet/hooks/{useSheetPointerMachine,useSheetKeyboard}.ts`（格式刷应用与 Esc）
- `src/services/xlsxService.ts::applyXlsxStyle`（单矩形 IPC）
- `src-tauri/src/ed/xlsx_session/layout_structure.rs::commit_style_patch`

## 3. 相关规则
`BR-ED-DATA-011`（选区/样式命令与单事务语义）、`BR-ED-DATA-004`（筛选与可见记录语义）。
无 RULE_MISSING；批量样式是既有 `ED-EDIT` 链路内的一次性扩展，不新增业务规则 ID。

## 4. 相关链路
`ED-EDIT`（样式/结构命令 → 会话事务 → 一步撤销）。

## 5. 生产者块
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306` 位于 `src-tauri/src/ed/xlsx_session/layout_structure.rs`
  （`commit_style_patch` 单矩形样式事务，本单扩展为多区段）
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-342` 位于 `src/components/ed/sheet/hooks/useSheetDataActions.ts`

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（斑马纹/外框线/汇总行/筛选 CSV/格式刷命令）
- `src/components/ed/sheet/ribbon/*`（按钮接线）
- `src/services/xlsxService.ts`（`applyXlsxStyleBatch` DTO）

## 7. 路径上的空规则块
`SheetDataOps.ts` 新增的 CSV/汇总行纯函数按 UTIL（`rules: []`）处理；Rust 新命令沿用
`BR-ED-DATA-011` 的 EFFECT 块并补 `@GOV` 标注，不新增 RULE ID。

## 8. boundary 假设（lifecycle_assumption / document_snapshot）
- 批量样式在**同一会话事务**内推进一次 `revision`、写一条 journal，`⌘Z` 一步撤销；
  `lifecycle_assumption=session_draft`，不写盘、不清撤销栈。
- 筛选 CSV 与汇总行读取 `document_snapshot=session` 的权威值（含未保存修改与计算值），
  不依赖前端 TileCache 加载状态。

## 9. 运行时假设（caller_context / runtime_guard）
- `caller_context=SheetEditor`：所有命令在 `!readOnly && !protectedSheet` 下可用；
  批量样式总量上限（单区段 5000 格 / 单事务 100000 格）由后端硬校验。
- `runtime_guard=readOnly/editing`：格式刷 Esc 取消只在非编辑态生效；
  双击锁定后连续应用不重复弹提示。

## 10. 疑似不变量破坏
- 不破坏「一步撤销」：斑马纹/外框线/格式刷多格共用同一个 `requestId` 与事务。
- 不破坏「原件只读」：批量命令复用 `read_only` / `protected` 拒绝分支。
- 不破坏「筛选语义」：CSV 导出仅排除筛选隐藏行，不改变可见行的计算值。
- 汇总行插入不改动数据区公式引用的相对位置（只在其下方插入/写入）。

## 11. 任务目标与范围（WP-2.5 第二批）
1. **后端多区段样式命令**：新增 `ed.xlsx_apply_style_batch` + `commit_style_patches`
   （单会话锁、单 revision、单 journal、单 requestId），单矩形命令改为其薄包装。
2. **斑马纹单事务**：奇数行区段一次性提交，禁止并发调用；超出上限时提示截断行数。
3. **粗外侧框线**：四个外边段各应用 `medium`，内部格线不受影响。
4. **插入汇总行**：探测数据末行 → 必要时下插一行 → 写标签与 `=SUBTOTAL(9,…)` → 选中并滚动到汇总行。
5. **导出筛选 CSV**：按 400 行分块读权威会话、按当前筛选条件排除隐藏行、输出格式化计算值。
6. **空动态托盘**：无上下文对象时渲染说明卡，消除 80px 空白。
7. **格式刷补全**：补四边线型/线色/缩进/文字旋转 7 个字段；多选区同事务平铺；
   双击锁定连刷；`Esc` 取消。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src-tauri/src/doc/xlsx_styles.rs`、`src-tauri/src/ed/xlsx_session/layout_structure.rs`、
`src-tauri/src/ed/xlsx_session/tests.rs`、`src-tauri/src/ed/routes.rs`、`src-tauri/src/lib.rs`、
`src/services/xlsxService.ts`、`src/components/ed/SheetEditor.tsx`、
`src/components/ed/sheet/hooks/{useSheetPointerMachine,useSheetKeyboard}.ts`、
`src/components/ed/sheet/SheetRibbon.tsx`、`src/components/ed/sheet/ribbon/{types,HomeTab}.tsx`、
`src/sheet/interaction/SheetDataOps.ts`、`src/sheet/sheetCore.test.ts`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/sheet/renderer/**`、`A-ED-X-R-16` 设计文档。

## 13. 验证计划
- `npx tsc --noEmit`（0 error）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（基线 985/985，0 warning；新增批量样式单测）
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - 纯函数：CSV 过滤/转义、SUBTOTAL 公式与标签构建、外框线区段、格式刷 7 字段补丁
  - 交互：斑马纹单次 batch 调用、外框线 4 段、汇总行写 SUBTOTAL、筛选 CSV 排除隐藏行、
    空动态托盘文案、格式刷双击锁定 + Esc 取消
- `npm run test:governance`（ED 计数同步后 30/30）
- `npm run governance:audit`（与基线失败集合比对，不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
