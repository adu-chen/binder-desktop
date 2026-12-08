---
文档编号：ED-CORE-0-MOUNT-SEED-GUARD-01
文档状态：A
负责模块：ED
文档职责：Issue Trace —— 根治 Editor 首次挂载/重挂载时的 SEED 覆写与「打开即脏」，并让 BlockId 系统回填不触发编辑写回
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、A-ED-M-S-01
直接承接：docs/research/binder-ed-core-audit-2026-12-08.md P0-2 / §3.1
使用边界：仅修 mount 期状态写回与 BlockId 系统事务；不改 DOCX/PPTX/HTML 业务实现，不改 SYS 在飞文件
变更要求：只改 Scope allowed_files；新增断言并入既有 it，保持 ED 677 用例基线
---

# Issue Trace — ED-CORE-0-MOUNT-SEED-GUARD-01

## 1. 用户可见症状

带已载入会话首次挂载或重挂载（`key={wsKey}`、HMR、hydration 顺序变化）时，编辑器可能把 `SEED_CONTENT`（“开始写作…”）写回会话并误标 `dirty`；Markdown 源码视图刚打开就被判脏。本轮审计探针已实证会话内容被 SEED 覆盖，`EditorCore.test.tsx` 两个既有用例持续红。

## 2. 入口点

- `src/components/ed/Editor.tsx::Editor` 的 `useEditor.onUpdate`（约 2249-2262）与未保存高亮 effect（约 2540-2550）。
- `src/components/ed/extensions/BlockIdExtension.ts::appendTransaction`（约 389）。
- `src/components/ed/extensions/UnsavedChangesDecorationExtension.ts::applyUnsavedHighlights`（约 38）。

## 3. 相关规则

- `BR-ED-STATE-001`：脏态投影守则（打开 saved、真实编辑才 dirty）。
- `BR-ED-DATA-001`：内容块稳定 `blockId`，跨编辑稳定、缺失补齐、重复去重。
- `BR-ED-DATA-003`：分页/装饰为纯呈现层，不得产生脏态。
- 未发现 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`（宿主装载 → 脏态投影 → 保存）。

## 5. 生产者块

- `BR-ED-DATA-001-DATA-ED-ED-EDIT-001` 位于 `src/components/ed/extensions/BlockIdExtension.ts`。
- `BR-ED-STATE-001-RB-ED-ED-EDIT-002` 位于 `src/store/edStore.ts`。
- `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-005` 位于 `src/components/ed/extensions/Pagination.ts`（只读关联，不改）。

## 6. 消费者块

- `Editor.tsx` 未保存高亮 effect / `onUpdate` 写回（消费会话脏态与 BlockId）。
- `edStore.getOpenSnapshots` / Tab 脏点 / 关闭前保存（消费 `tabState`）。
- Markdown `saveMarkdownDocument` 与后台 Save All 分支（消费 LogicalState 与 `markdownSource`）。
- `diffCore` 块级定位（消费 `blockId`）。

## 7. 路径上的空规则块

- `UnsavedChangesDecorationExtension` 无 `@GOV`（纯装饰扩展，不承载业务规则）；本次仅调整调用时机，不新增规则块。
- 无 `rules: []` 块进入本次修改路径；无需新增 triage。

## 8. boundary 假设

- BlockId 块声明 `in=editorBlockNode | out=stableBlockIdAndDocxIndexAttrs(...)`：补齐系统事务仍只改 `blockId`/复制副本的受保护属性，不改变正文语义 → 成立。
- 分页块声明 `noModelChangeNoDirty`：本次不触碰分页逻辑 → 成立。
- 会话脏态边界 `dirtyOnEditSavedOnPersistExternalOnConflict`：系统回填不再被当作编辑 → 修复后成立。

## 9. 运行时假设

- `Editor` 在 Workbench 中常驻挂载，`loadDoc` 通过 `loadSeq` 驱动装载；本次只增加「装载完成前不 dispatch 高亮」与「纯 meta 事务不触发 BlockId 回填」，不改变常规打开时序。
- `appendTransaction` 的入参 `transactions` 可用于判断本次 dispatch 是否真正改文档 → 成立（ProseMirror 标准契约）。

## 10. 疑似不变量破坏

- 若修复只依赖 `edSystemAnnotation` meta，而 TipTap `onUpdate` 只读取原始 transaction 的 meta，则系统回填仍可能触发写回 → 本单在 `onUpdate` 同时检查 `appendedTransactions` 是否全部为系统事务，并保留 effect 装载闸门。
- 不采用「所有无 docChanged 事务一律跳过 BlockId 回填」：既有契约（空白事务触发首次 blockId 补齐）被 OutlinePanel / 公式工具栏等测试依赖，粗暴早退会造成真实回归。
- 必须保持 `blockId` 在真实编辑/加载时仍被补齐，否则 Diff 锚点退化 → 保留 `docChanged` 路径的补齐逻辑。

## 11. 验证计划

- 实跑：`npx tsc --noEmit`；`npx vitest run src/components/ed/EditorCore.test.tsx`；`npm run test:governance`；`npm run governance:audit`（记录并行 Scope 指针缺口）。
- 保留既有 `#4`/`#5` 断言并追加「干净会话首次挂载不覆写、不误脏」「脏会话重挂载内容不丢、仍为 dirty」断言（并入既有 `it`，不新增用例数）。
- 链路日志：`markTiming("plugin:blockid:*")` 不回归；手工检查 `edStore` 会话内容与 `tabState`。
- 不修改 triage（无 `rules: []` 变更）。

## 文件范围结论

允许修改：`src/components/ed/Editor.tsx`、`src/components/ed/extensions/BlockIdExtension.ts`、`src/components/ed/extensions/UnsavedChangesDecorationExtension.ts`（仅在必须时）、`src/components/ed/EditorCore.test.tsx`、本 Issue 与本 Scope JSON。

禁止：SYS 在飞文件（`Workbench.tsx`/`edService.ts`/`edRuntime.test.ts`）、EMB 在飞文件、四垂直专组文件、治理受控文件与 `.governance/active_scope.json`。
