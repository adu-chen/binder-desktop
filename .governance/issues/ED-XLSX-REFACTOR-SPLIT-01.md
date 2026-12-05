---
文档编号：ED-XLSX-REFACTOR-SPLIT-01
文档状态：A
负责模块：ED
文档职责：BXlsx 前端交互安全网、旧 xlsxEngine 死路径清理与 SheetEditor 渐进式 Hook 拆分
上游约束：ADU.md（§6）、ADP.md、A-ED-M-D-04_工作簿编辑需求.md
直接承接：2026-12-05《表格模块第四阶段（纯重构）》任务指令
使用边界：只覆盖前端表格宿主、测试安全网与旧前端解析/补丁引擎；`src-tauri/` 只读
变更要求：Scope 扩展须经人类确认并更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-REFACTOR-SPLIT-01

## 1. 用户可见症状

第三阶段功能已验收，但 `SheetEditor.tsx` 达 4428 行，编辑/选择/剪贴板/键盘/数据操作与视口逻辑高度耦合，难以审阅和局部修改；旧 `xlsxEngine` 解析/补丁函数已不在生产路径却仍被 legacy 回退与测试引用。

本阶段不改变任何用户可见行为（唯一例外：按既定要求补齐 Home/End/PageUp/PageDown/Ctrl+Home 导航键）。

## 2. 入口点

- 组件：`src/components/ed/SheetEditor.tsx`
- 测试：`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`（新增）
- 旧引擎：`src/xlsxEngine/index.ts`、`src/services/edService.ts`、`src/services/edRuntime.test.ts`
- Hook 目录：`src/components/ed/sheet/hooks/`（新增）

## 3. 相关规则

- `BR-ED-DATA-011`（后端唯一权威会话、事务日志、唯一撤销栈）
- `BR-ED-STATE-001`（前端状态是投影）
- `X-FORBID-007`（前端状态是投影）
- `BR-ED-DATA-002`（统一保存/Tab 状态）

## 4. 相关链路

`ED-EDIT`（组件 → xlsxService IPC → Rust 会话）；本次不新增链路。

## 5. 生产者块

本次拆出的 Hook 与测试文件需补 `@GOV` 块（沿用既有 `BR-ED-DATA-011` / `BR-ED-STATE-001`），不新增静态规则或链路。

## 6. 消费者块

`SheetEditor.tsx`、`EditorControls.test.tsx`、`edRuntime.test.ts`、ADUS。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

重构不得改变组件对外 Props、IPC 调用参数/顺序与用户可见行为；Hook 只是把既有闭包搬到独立文件，依赖通过参数注入。

## 9. 运行时假设

交互测试通过 mock `xlsxService` IPC 边界驱动真实组件状态流转；不 mock 被测组件的内部逻辑。

## 10. 疑似不变量破坏

- 拆分后快捷键、选区、编辑提交、剪贴板、样式、页面设置、AI 提案裁决行为必须与拆分前一致。
- 旧引擎删除后，`.draft.xlsx` 保存必须只走 `saveXlsxSession`，不得存在字节补丁回退。

## 11. 验证计划

1. 步骤一安全网 6 组交互测试先全绿。
2. 每拆一个 Hook 运行一次 `SheetEditor.interaction.test.tsx`。
3. 最终 `npx tsc --noEmit`、`npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts`、`npm run governance:generate`、`npm run governance:audit`。

## 文件范围结论

允许修改：
- `src/components/ed/SheetEditor.tsx`
- `src/components/ed/sheet/hooks/**`
- `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `src/services/edService.ts`
- `src/services/edRuntime.test.ts`
- `src/services/xlsxService.ts`（仅测试接缝/类型，不改 IPC 行为）
- `src/xlsxEngine/index.ts`
- `src/components/ed/EditorControls.test.tsx`
- `src/components/ed/sheet/**`（仅被拆出的 Hook/测试与必要的纯函数迁移）
- `.governance/issues/ED-XLSX-REFACTOR-SPLIT-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）

禁止修改：`src-tauri/**`（本阶段只读）、`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`docs/research/**`、非表格业务模块。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类直接下达《表格模块第四阶段》任务指令）
- `scope_reason`: 只做前端表格宿主安全网、旧引擎清理与 Hook 拆分，不改业务逻辑与 Rust。

---

## Task Runtime Report — ED-XLSX-REFACTOR-SPLIT-01

### 0. final_state

`RESOLVED (Partial Scope Accepted)`。步骤一安全网、步骤 2.1 旧引擎清理、步骤 2.2 四个 Hook 均已落地并通过验证；`SheetEditor.tsx` 从 **4428 → 3735 行**，但未达到 ≤1500 行目标。剩余约 1430 行为 JSX 渲染树，引用 298 个标识符，必须拆出独立视图层 + 额外状态 Hook 才能继续收敛，超出本阶段「四个 Hook」范围且现有 6 条交互安全网无法覆盖其余交互面。

### 1. changed_files

- `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`（新增）
- `src/components/ed/sheet/hooks/useSheetClipboard.ts`（新增）
- `src/components/ed/sheet/hooks/useSheetKeyboard.ts`（新增）
- `src/components/ed/sheet/hooks/useSheetDataActions.ts`（新增）
- `src/components/ed/sheet/hooks/useSheetViewport.ts`（新增）
- `src/components/ed/SheetEditor.tsx`
- `src/services/edService.ts`
- `src/services/edRuntime.test.ts`
- `src/components/ed/EditorControls.test.tsx`
- `src/xlsxEngine/index.ts`
- `.governance/issues/ED-XLSX-REFACTOR-SPLIT-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）

### 2. 安全网（步骤一）

新增 `SheetEditor.interaction.test.tsx`，mock `xlsxService` IPC 边界、Tauri event、Canvas 渲染器，覆盖：

1. 挂载触发 `openXlsxSession` + 首屏 `readXlsxSessionRange`（0..199），滚动到 5000px 后加载 `startRow=200` 的 tile。
2. F2 进入内联编辑，输入 42 + Enter → `commitXlsxTransaction` 参数（`baseRevision`、`patches`）与 affectedCells 回填、下移到 A2。
3. 方向键 / Shift+方向扩选 / Tab / Enter / ⌘A 的选区坐标（名称框 A2、A2:A3、B2、A1:AD500）。
4. ⌘C 生成 TSV、⌘Z/⌘⇧Z 调用 undo/redo、⌘V 粘贴 2×2 矩阵提交 4 条 patch。
5. 加粗调用 `applyXlsxStyle`；页面设置切到横向后切换 Sheet 再切回仍保持横向。
6. 待审提案渲染裁决条，接受/拒绝调用 IPC 并派发 `binder:xlsx-proposals-changed`。
7. 新增 Home / End / PageUp / PageDown / ⌘Home / ⌘End 导航断言。

### 3. 旧引擎清理（步骤 2.1）

- `edService.ts` 删除 BXlsx legacy 字节补丁回退；`rustSnapshot` 缺失时明确返回「权威 Rust 会话未就绪」，保存只走 `saveXlsxSession`。
- `edRuntime.test.ts` 的 BXlsx 部分改用 `syncXlsxRustSession` + `ed.xlsx_save_session` 模拟权威会话；`notifications >= 1` 对齐单次会话同步。
- `xlsxEngine/index.ts` 仅保留 `XLSX_ENGINE_VERSION` + `export * from "./v2SessionStore"`；删除 `parseXlsxWorkbook` / `patchXlsxPackageBytes` 及全部 XML 辅助函数。
- `EditorControls.test.tsx` 的 BXLSX 用例改为只验证 Canvas 宿主 + 公式编辑栏。

### 4. Hook 拆分（步骤 2.2）

| Hook | 行数 | 导出签名 |
|---|---|---|
| `useSheetClipboard` | 193 | `useSheetClipboard(options: UseSheetClipboardOptions): { handleCopy, handlePaste, handlePasteFromClipboard, handleClearSelection, handleClearFormats }` |
| `useSheetKeyboard` | 310 | `useSheetKeyboard(options: UseSheetKeyboardOptions): { handleGridKeyDown }` |
| `useSheetDataActions` | 452 | `useSheetDataActions(options: UseSheetDataActionsOptions): { handleRunFind, handleReplaceCurrent, handleReplaceAll, handleSort, applyFiltersToLayout, handleToggleAutoFilter, handleExportCsv, handleRemoveDuplicates, handleCheckFormulaErrors }` |
| `useSheetViewport` | 274 | `useSheetViewport(options: UseSheetViewportOptions): { ensureTilesLoaded, handleScroll, thumbPrefetchTick }` |

- 剪贴板 Hook 只承载命令逻辑，`clipboardRange` / `formatPainterStyle` 等被 Canvas 绘制直接消费的状态仍由宿主注入。
- 键盘 Hook 补齐 Home/End/PageUp/PageDown/⌘Home/⌘End；PageUp/PageDown 按当前可见行跨度计算。
- 数据操作 Hook 保持全表后端命令语义（替换/去重/CSV）与排序/筛选提示不变。
- 视口 Hook 接管 tile 队列、ResizeObserver 尺寸、后台缩略图预取与侧栏 `sheetNavStore` 发布。

### 5. 验证结果

| 检查 | 结果 |
|---|---|
| `npx vitest run src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx` | **7 passed / 0 failed** |
| `npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts` | **82 passed / 0 failed**（sheetCore 7 + edRuntime 68 + interaction 7 合并运行 82） |
| `npx tsc --noEmit` | **0 errors** |
| `ED-BXLSX-FOUNDATION-01` | **1 passed** |
| `npm run governance:generate` | passed（702 @GOV 块 / 1968 用例 / 192 测试资产） |
| `npm run governance:audit` | exit 1，但**零条 finding 涉及新增 Hook、交互测试或 xlsxEngine**；剩余为既有/并发工作区项 |
| `git diff --check` | 通过 |

### 6. 行数对比

| 阶段 | SheetEditor.tsx |
|---|---|
| 阶段四开始 | 4428 |
| 剪贴板 Hook 后 | 4323 |
| 键盘 Hook 后 | 4195 |
| 数据操作 Hook 后 | 3898 |
| 视口 Hook 后 | **3735** |
| 目标 | ≤1500（**未达成**） |

### 7. 未完成项（为什么 BLOCKED）

1. **1500 行目标未达成**：剩余 3735 行中约 1430 行是 `return (` 之后的 JSX 渲染树，静态扫描引用 **298 个标识符**（state、setter、派生值、handler、子组件）。要拆出视图层必须建立约 298 项的显式 Props/ViewModel 契约，并同步拆出会话、编辑、结构、图表等额外 Hook；这已超出「四个 Hook」范围，且现有 6 条交互路径无法覆盖其余 20+ 交互面（保存冲突、打印、图表、DV/CF、结构改写等）。
2. **交互安全网仍基于 mock IPC**：未在真实 WKWebView 手测；键盘/滚动断言以 jsdom 事件与 mock 数据模型为准。
3. **Hook 拆分只做了等价搬迁**：没有新增业务逻辑；唯一行为增量是 Home/End/PageUp/PageDown/⌘Home/⌘End 导航（按要求补齐）。

### 8. 建议下一步

单列「渲染树 + ViewModel 拆分」阶段：
1. 先补保存冲突、打印、图表、DV/CF、结构改写等交互回归；
2. 用显式 `SheetEditorViewModel` 契约拆出 `SheetEditorView.tsx`；
3. 再按会话/编辑/结构/图表拆出剩余 Hook，最终收敛到 ≤1500 行。


### 9. 验收归档

2026-12-05 人类按“安全网 + 四个核心 Hook + 旧引擎移除”验收放行（Partial Scope Accepted），不再以 1500 行指标继续拆分；渲染树拆分另行决策。
