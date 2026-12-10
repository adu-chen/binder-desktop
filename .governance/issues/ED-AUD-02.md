---
文档编号：ED-AUD-02
文档状态：A
负责模块：ED
文档职责：Issue Trace —— 消除全量并行下 EditorControls/OutlinePanel 重型编辑器用例的 5s 超时抖动
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01
直接承接：2026-12-09 人类派单 ED-AUD-02
使用边界：只改两个测试文件的单用例 timeout；不删减/弱化断言；不改全局 Vitest 超时；不改业务源码
变更要求：仅改 Scope allowed_files；测试与基线计数不变
---

# Issue Trace — ED-AUD-02

## 1. 用户可见症状

`npm test` 全量并行时，`EditorControls.test.tsx:1994` 与 `OutlinePanel.test.ts:18` 两条重型编辑器用例在 CPU 竞争下超过 Vitest 默认 5,000ms，偶发超时，导致全量前端门禁不稳定。

## 2. 入口点

- `src/components/ed/EditorControls.test.tsx::EditorToolbar 暴露中西文混排字体…`（`CoreEditor`/TipTap `buildEditorExtensions()` 全量挂载 + 工具栏交互）。
- `src/components/ed/OutlinePanel.test.ts::extracts real page dimensions…`（`CoreEditor` 全量挂载 + 分页缩略图/大纲计算）。

## 3. 相关规则

- `BR-ED-DATA-001`（blockId 稳定；测试验证既有逻辑，不修改规则）
- `BR-ED-DATA-003`（分页纯呈现；测试验证既有逻辑）
- 无 RULE_MISSING；不新增/修改任何规则。

## 4. 相关链路

`ED-EDIT`（仅测试验证链路，不改变链路）。

## 5. 生产者块

- 被验证的 `BlockIdExtension` / `Pagination` / `EditorToolbar` 业务块均在源码中，本单不修改。

## 6. 消费者块

- 两个测试文件本身；无业务消费者。

## 7. 路径上的空规则块

- 无新增 `rules: []` 块；仅测试文件。

## 8. boundary 假设

- 测试不承载业务 boundary；添加 timeout 不改变被测代码的 `in/out/effect` → 成立。

## 9. 运行时假设

- Vitest 默认 5,000ms 在并行 worker 高负载下不足；单用例 timeout 只放宽该用例的等待上限，不放宽断言。
- 不改 `vite.config.ts` 全局 `testTimeout`，避免掩盖其他真实慢用例。

## 10. 疑似不变量破坏

- 若 reduction 复用渲染导致状态串扰 → 本单不做渲染复用，仅加 timeout。
- 若修改测试断言 → 禁止；本单只加第三参数。
- 若全局超时被改 → 禁止；本单不改配置。

## 11. 验证计划

- `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/OutlinePanel.test.ts` 全绿。
- `npm test && npm test` 连续 2 次 0 失败、0 超时。
- `npm run test:governance` 通过且用例计数不变。
- 不修改业务源码、全局测试配置或其他测试。
