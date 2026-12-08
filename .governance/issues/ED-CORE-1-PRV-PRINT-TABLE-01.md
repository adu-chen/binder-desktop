---
文档编号：ED-CORE-1-PRV-PRINT-TABLE-01
文档状态：A
负责模块：PRV / ED
文档职责：Issue Trace —— 清零 PRV 打印假闭环，压住大表 DOM 爆炸，修 CSV BOM，补嵌入组件消息源校验与纯文本回归
上游约束：ADU.md §6、ADP.md §3.1、A-PRV-M-D-01、A-PRV-M-T-01、A-ED-M-T-01
直接承接：docs/research/binder-ed-core-audit-2026-12-08.md P0-1 / §4
使用边界：不改 EPUB 导出-only 范围；不新增统一预览搜索/PDF 翻页；不改 SYS 在飞文件与 HTML/DOCX/PPTX/XLSX 专组实现
变更要求：只改 Scope allowed_files；新增断言并入既有 it，保持 PRV 40 / ED 677 用例基线
---

# Issue Trace — ED-CORE-1-PRV-PRINT-TABLE-01

## 1. 用户可见症状

- 预览态点「打印」或「存储为 PDF」无响应（WKWebView 下 `window.print()` 不生效），按钮是假闭环。
- 打开大表格（最坏 5000 行 × 256 列）时一次性挂载上百万单元格，主线程卡死/内存尖峰。
- 带 UTF-8 BOM 的 CSV/TSV 首格出现不可见 `\uFEFF`。
- PlainText 宿主新增保活后，IME 组合态、EOL、行级定位与撤销栈缺少回归证据。
- 实施中实证：保活同时挂载多个 PlainTextEditor 时，全局保存处理器 / active 文档绑定 / Diff 宿主适配器会被隐藏实例覆盖，存在「隐藏 Tab 正文写进活动文档」风险；且程序化装载事务进入撤销栈，⌘Z 会清空刚打开的文本。

## 2. 入口点

- `src/components/prv/PrvPanel.tsx::handlePrint`（约 240-244）与 `PrvToolbar.onPrint`。
- `src/components/prv/TablePreview.tsx::TablePreview` 行渲染（约 98-105）。
- `src/services/tableData.ts::parseCsv` / `loadTableData`。
- `src/components/prv/EmbeddedComponentPreview.tsx`（消息通道现状核实）。
- `src/components/ed/PlainTextEditor.tsx`（回归断言）。

## 3. 相关规则

- `BR-PRV-DATA-001`：预览只读硬边界（打印/导出不得原地改写源文件）。
- `BR-PRV-DATA-002`：预览/转换/导出失败态与原子落盘，不静默成功。
- `BR-ED-DATA-013`：纯文本逐字保存、EOL/Tab 保真、行级定位。
- `X-FORBID-004`：工作区路径守界（只读引用，不改）。
- 未发现 RULE_MISSING。

## 4. 相关链路

`PRV-VIEW`、`ED-EDIT`（纯文本宿主同一链路）。

## 5. 生产者块

- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003` 位于 `src/components/prv/PrvPanel.tsx`。
- `BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004` / `BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004` 位于 `src/components/prv/PrvToolbar.tsx`。
- `BR-ED-DATA-013-*` 位于 `src/components/ed/PlainTextEditor.tsx`。
- `prv.print` 路由位于 `src-tauri/src/prv/routes.rs`（不改）。

## 6. 消费者块

- `PrvPanel` 工具栏/预览体（消费打印与表格窗口）。
- `TablePreview` / `tableData`（消费 CSV/TSV 行集）。
- `PlainTextEditor`（消费 EOL/选中/撤销）。
- `EditorCore.test.tsx`、`PrvToolbar.test.tsx`、`prvRuntime.test.ts`（回归证据）。

## 7. 路径上的空规则块

- `TablePreview` / `tableData` 目前无 `@GOV` 块（纯展示/纯解析，按 ADU §4.3 不强制标注）；本次不新增规则块，避免制造游离治理面。
- `EmbeddedComponentPreview` 无 `@GOV`（纯展示组件）。
- 无 `rules: []` 块变更；无需新增 triage。

## 8. boundary 假设

- PrvPanel GUARD 块 `in=previewablePath | out=readOnlyRender(...)`：打印仍为只读输出，不写源文件 → 成立。
- PrvToolbar RB 块 `out=ReadOnlyPreviewToolbar(...) | does_not=exposeInPlaceEditOrMutateSource`：打印改走 `prv.print`，仍无原地编辑 → 成立。
- PlainText 块 `does_not=normalizeLineEndingsOrWriteDiskWithoutSave`：回归断言只验证既有行为 → 成立。

## 9. 运行时假设

- `printCurrentWindow()` 在 Tauri 下调用 `prv.print`，纯浏览器/测试环境回退 `window.print()`（`prvService.ts:124-133`）。
- `PrvPanel` 测试通过 `vi.spyOn(prvService, ...)` 可观察到命名导入调用（既有 PDF/图片测试已采用同一模式）。
- TablePreview 窗口化只改变渲染切片，不改变 `TableData` 数据与只读语义。

## 10. 疑似不变量破坏

- 若把打印改成 `printCurrentWindow()` 后仍保留 `window.print()` 直调，则回归不彻底 → 本单彻底移除直调。
- 若窗口化把行号/滚动定位算错，会截断数据或跳动 → 以纯函数窗口计算 + 上/下 spacer 保证总高度与行号一致，并加断言。
- CSV BOM 只在文件头剥离一次，不能误删正文中的 U+FEFF → 仅 `startsWith("\uFEFF")` 时剥离首字符。

## 11. 验证计划

- 实跑：`npx tsc --noEmit`；`npx vitest run src/components/prv/PrvToolbar.test.tsx src/services/prvRuntime.test.ts src/components/ed/EditorCore.test.tsx`；`npm run test:governance`；`npm run governance:audit`（记录指针缺口）。
- 断言：四模式点击打印调用 `printCurrentWindow` 且不调用 `window.print`；大表任意滚动位置挂载单元格 ≤5000；CSV BOM 首格无 `\uFEFF`；PlainText 撤销/EOL/行级 locate/组合态生命周期；A/B 双实例保活仅活动实例持有保存/绑定/Diff 句柄。
- 实现补充（本单范围内）：PlainTextEditor 全局注册改为按 `activePath` 作用域；程序化 `replaceDocumentText` 标注 `addToHistory=false`；保存入口校验 `openPath === path`。
- 不改 triage（无 `rules: []` 变更）。

## 文件范围结论

允许修改：`src/components/prv/PrvPanel.tsx`、`PrvToolbar.tsx`、`TablePreview.tsx`、`EmbeddedComponentPreview.tsx`、`src/services/tableData.ts`、`src/components/ed/PlainTextEditor.tsx`、`src/components/prv/PrvToolbar.test.tsx`、`src/services/prvRuntime.test.ts`、`src/components/ed/EditorCore.test.tsx`、本 Issue 与本 Scope JSON。

禁止：SYS 在飞文件、EMB 在飞文件、四垂直专组文件、治理受控文件与 `.governance/active_scope.json`。
