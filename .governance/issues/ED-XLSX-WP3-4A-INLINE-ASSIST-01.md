# Issue Trace: ED-XLSX-WP3-4A-INLINE-ASSIST-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`3f9d9ab4`

## 1. 用户可见症状
1. 表格里按 ⌘K 只会把选区「引用至 AI」到右侧对话框，不能就地让 AI 改数据/公式，
   与文本编辑器的 ⌘K 局部修改体验不一致（WP-3.4「三层 AI 交互」缺口）。
2. 选中含公式的区域后没有「解释公式」入口，用户只能自己读公式或切到对话里问。
3. AI 返回的表格文本没有落地解析：markdown 表格/代码围栏/TSV 混在一起时无法直接粘贴回选区。

## 2. 入口点
- `src/components/ed/SheetEditor.tsx`（⌘K、选区序列化、受控事务提交）
- `src/components/ed/sheet/hooks/useSheetKeyboard.ts`（快捷键路由）
- `src/components/ed/sheet/overlays/GridContextMenu.tsx`（引用至 AI 的快捷键提示）
- 新增 `src/components/ed/sheet/overlays/SheetInlineAssistPopover.tsx`（局部 AI 弹窗）
- 新增 `src/sheet/interaction/AssistTableParse.ts`（结果解析纯函数）
- 复用既有 `ag_request_assist`（AG-ASSIST，不改后端）

## 3. 相关规则
`BR-AG-STATE-003`（AG-ASSIST 局部修改）、`BR-ED-DATA-011`（会话受控事务）。
无 RULE_MISSING。

## 4. 相关链路
`AG-ASSIST`（in-line 生成）→ `ED-EDIT`（应用到选区左上角，走 `commitPatches` 手工事务，不产 DiffCard）。

## 5. 生产者块
- 既有 `BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-002`（`requestAssist`，复用）
- 前端解析纯函数 `parseAssistTableText` / `stripAssistCodeFence`

## 6. 消费者块
- `SheetInlineAssistPopover`（快捷指令 / 生成 / 解释 / 应用）
- `SheetEditor`（⌘K 打开、选区 TSV、请求与提交）

## 7. 路径上的空规则块
前端呈现与纯解析层，不新增 Rust @GOV 块；解析函数以 `// covers: BR-AG-STATE-003` 测试覆盖。

## 8. boundary 假设
- 请求复用 `ag_request_assist`：`kind="inline"`、`selection` 为选区 TSV、`blockId` 传 sheetId；
  后端已忽略 block/start/end，无协议扩展。
- 解释模式只渲染文字，不提供应用按钮；编辑模式把结果按选区左上角粘贴（受控手工事务）。
- 不产 DiffCard：与 Chat Diff 严格区分（沿用 AG-ASSIST 语义）。

## 9. 运行时假设
- ⌘K 在非编辑态、非只读时打开；⌘⇧K 保留「引用至 AI」（右键菜单提示同步）。
- 模型参数经 `modelStore.resolveFor("inlineAssist")` 解析；解析失败在弹窗内提示，不静默。
- 应用结果受 `buildMatrixPastePatches` 语义约束（数字/布尔/公式按既有规则归一）。

## 10. 疑似不变量破坏
- 不破坏既有引用入口：右键「引用至 AI」与 ⌘⇧K 仍走同一 `handleCiteToAgent`。
- 不改变后端 assist 协议与门禁；失败仍静默返回候选为空并由弹窗提示。
- 不新增写路径：应用仍经 `commitPatches`（会话事务 + 撤销栈）。

## 11. 任务目标与范围（WP-3.4a）
1. 新增表格局部 AI 弹窗：快捷指令（润色/清洗/改公式/解释公式）、流式预览、错误提示。
2. `AssistTableParse`：去围栏、Markdown 表格/TSV/单列解析、行列上限。
3. SheetEditor 接线：⌘K 打开、选区 TSV、请求 assist、应用结果；⌘⇧K 保留引用。
4. 测试：解析纯函数 3 例 + 交互层解释模式只读/编辑模式应用 1 例。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/hooks/useSheetKeyboard.ts`、
`src/components/ed/sheet/overlays/GridContextMenu.tsx`、
`src/components/ed/sheet/overlays/SheetInlineAssistPopover.tsx`、
`src/sheet/interaction/AssistTableParse.ts`、`src/sheet/sheetCore.test.ts`、
`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、新增前端测试文件（预算 30 个已满）。

## 13. 验证计划
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `npx tsc --noEmit`
- `npm run test:governance`（ED 计数 644→648）与 `npm run governance:audit`
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
