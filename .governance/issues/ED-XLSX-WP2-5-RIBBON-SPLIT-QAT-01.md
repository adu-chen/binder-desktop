# Issue Trace: ED-XLSX-WP2-5-RIBBON-SPLIT-QAT-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`2325defc`

## 1. 用户可见症状
1. Ribbon 仍多出「审阅」常驻页签（共 7 常驻），违反已锁定裁决「6 常驻 + 3 动态」，
   且 `A-ED-X-R-16` 蓝图文档内部 `:19` 与 `:45` 自相矛盾未收敛。
2. 顶栏 QAT 没有可见的撤销/重做按钮，用户只能靠键盘快捷键；`canUndo/canRedo/onUndo/onRedo`
   等 10 个 props 在组件内被 `void` 静默丢弃（死 props），既误导调用方又让 QAT 缺口无法发现。
3. 「图表工具 → 改标题」仍调用 `window.prompt()`（`SheetRibbon.tsx:2801`），在 macOS WKWebView
   中不弹窗、直接返回 `null`，用户永远改不了图表标题——这是全仓最后 1 处 `window.prompt`。
4. `⌘P`（打印）、`⌘⇧V`（仅粘贴值）、`⌘K`（AI 交互入口）三个 Excel 高频快捷键在表格编辑态无响应，
   只有 Ribbon 里的鼠标按钮可用。
5. 网格右键菜单没有「引用至 AI」，该能力被埋在「审阅」动态页签里，入口深且即将随页签移除。
6. `SheetRibbon.tsx` 已是 3029 行巨石（103 props、10 个 `void` 死 props），继续堆功能会边改边烂。

## 2. 入口点
- `src/components/ed/sheet/SheetRibbon.tsx::SheetRibbon`（标签定义 `REGULAR_TABS` / 各 `activeTab ===` JSX 块）
- `src/components/ed/sheet/SheetRibbon.tsx:2801`（`window.prompt` 图表标题）
- `src/components/ed/sheet/hooks/useSheetKeyboard.ts` 全局 keydown（⌘ 快捷键分发）
- `src/components/ed/sheet/overlays/GridContextMenu.tsx`（网格右键菜单）
- `src/components/ed/SheetEditor.tsx`（Ribbon 调用方 / `promptSpec` 内联弹层 / `handleCiteToAgent`）

## 3. 相关规则
`BR-ED-DATA-011`（选区与命令语义）、`BR-ED-DATA-004`（记录级可见命令）、`BR-DOC-DATA-004`（保真展示）。
无 RULE_MISSING；本次只做界面结构拆分、死 props 清理与既有命令接线，不新增业务规则。

## 4. 相关链路
`ED-EDIT`（工具栏命令 → 会话事务 / 视图态）。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-342` 位于 `src/components/ed/sheet/hooks/useSheetDataActions.ts`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-343` 位于 `src/components/ed/sheet/hooks/useSheetViewport.ts`
- `SheetRibbon.tsx` 为工具栏命令分发入口（既有 @GOV 覆盖由上述 Hook 承接）

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（Ribbon props / QAT / 快捷键 / 内联弹层 / 右键菜单）
- `src/components/ed/sheet/overlays/GridContextMenu.tsx`（右键「引用至 AI」）
- `src/components/ed/UnsavedChangesDock.tsx`（未保存改动导航，迁入状态栏上方轻量悬浮条）

## 7. 路径上的空规则块
新增 `src/components/ed/sheet/ribbon/*` 为纯展示页签组件与 Context（`rules: []` UTIL），
不新增 `@GOV` ID；命令执行仍由既有 Hook 承接。

## 8. boundary 假设（lifecycle_assumption / document_snapshot）
- 拆分只移动 JSX 宿主，不改变命令语义：所有写操作仍经 `SheetEditor` 的既有回调 →
  `commitPatches` / `persistSheetLayout`，`lifecycle_assumption=session_draft` 成立。
- 图表标题改由 `SheetEditor` 的内联弹层（`SheetPromptDialog`）收集后调用既有
  `onUpdateSelectedChart({ title })`，不新增写路径。

## 9. 运行时假设（caller_context / runtime_guard）
- `caller_context=SheetEditor`：Ribbon 仅在 `!readOnly` 挂载，只读预览不出现任何新快捷键入口。
- `runtime_guard=readOnly/editing`：`⌘P/⌘⇧V/⌘K` 只在可写态且非编辑态生效；编辑态不抢占输入。
- 页签拆分后「动态页签自动切入/退回」边沿触发逻辑保持在 shell，不得因组件卸载丢状态。

## 10. 疑似不变量破坏
- 不破坏「6 常驻 + 3 动态」：删除 `review` 常驻页签，未保存改动导航迁出为悬浮条，
  `⌘F` 查找入口保留在「开始」页签。
- 不破坏「只读预览零写入」：所有新增快捷键/右键项都受 `readOnly` 守卫。
- 不弱化既有断言：交互测试中的工具栏操作（加粗、页面设置、图表等）按可访问名保持不变。
- `window.prompt` 清零：全仓 `grep window.prompt` 在 `src/` 必须为 0。

## 11. 任务目标与范围（WP-2.5 第一批）
1. **Ribbon 拆分**：`SheetRibbon.tsx` 拆为 shell + `ribbon/types.ts`、`ribbon/SheetRibbonContext.tsx`
   与 9 个页签组件（`HomeTab` / `InsertTab` / `PageLayoutTab` / `FormulasTab` / `DataTab` / `ViewTab`
   6 常驻 + `ChartFormatTab` / `TableDesignTab` / `AiDiffTab` 3 动态），删除「审阅」页签。
2. **死 props 清理**：移除 `fileName`/`relPath`/`revision`/`onNotice`/`selectionAddress`/`onCiteToAgent`
   6 个死 props；`canUndo`/`canRedo`/`onUndo`/`onRedo` 恢复为顶栏 QAT 可见撤销/重做按钮。
3. **未保存改动导航迁出**：`UnsavedChangesDock` 渲染为状态栏上方轻量悬浮条（仅有改动时显示）。
4. **右键「引用至 AI」**：`GridContextMenu` 新增菜单项，接 `SheetEditor.handleCiteToAgent`。
5. **快捷键**：`⌘P` 打印预览、`⌘⇧V` 仅粘贴值、`⌘K` 引用选区至 AI（三层 AI 交互既有入口；
   网关版 InlineAssistPopover 属 WP-3.4，不在本单）。
6. **清最后 1 处 `window.prompt`**：图表改标题改走 `SheetPromptDialog` 内联弹层。
7. **只读边界**：所有新增交互受 `readOnly` 守卫，不引入写入或脏态。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/components/ed/sheet/SheetRibbon.tsx`、`src/components/ed/sheet/ribbon/**`（9 个页签 + types + context）、
`src/components/ed/sheet/overlays/GridContextMenu.tsx`、`src/components/ed/SheetEditor.tsx`、
`src/components/ed/sheet/hooks/useSheetKeyboard.ts`、`src/components/ed/UnsavedChangesDock.tsx`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/**`、`A-ED-X-R-16` 设计文档（文档内 `:19/:45`
矛盾已在本次裁决中按 6 常驻执行，文档修订属 WP-3.5 收口范围）。

## 13. 验证计划
- `npx tsc --noEmit`（0 error）
- `npx vitest run src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx src/sheet/sheetCore.test.ts`
  - 6 常驻 + 3 动态页签存在、无「审阅」页签
  - QAT 撤销/重做按钮可见并按 `canUndo/canRedo` 禁用
  - `⌘P` / `⌘⇧V` / `⌘K` 分别触发打印预览 / 仅粘贴值 / 引用至 AI
  - 图表改标题不再调用 `window.prompt`，改由内联弹层提交
  - 右键菜单「引用至 AI」可点击
- `npm run test:governance`（ED 计数同步后 30/30）
- `npm run governance:audit`（与基线失败集合比对，不新增 finding）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
- 全仓 `grep -rn "window.prompt" src/` = 0
