---
文档编号：SYS-WAVE6-BRIDGE-DIAG-01
文档状态：A
负责模块：SYS
文档职责：Wave 6 清源审计 W-2 闭合——`uiAgentBridge.ts` `ude_stage` 失败分支透传 `staged.diagnostics`（`INVALID_COLWIDTH`）Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/SYS-WAVE6-BRIDGE-DIAG-01.json 与 `uiAgentBridge.ts` / `systemRuntime.test.ts`
使用边界：仅覆盖 `src/services/uiAgentBridge.ts`、`src/services/systemRuntime.test.ts` 与本单 2 个治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE6-BRIDGE-DIAG-01

## 1. 用户可见症状
1. 清源审计 [W-2]：`ED` 在 `blockAndObjectOps.ts` / `state.ts` 为非法 `colwidth` 构造了 `{ ok: false, error, diagnostics: [diag] }`（携带 `code: "INVALID_COLWIDTH"`、`rejectedFields: ["colwidth"]`、`suggestion`），但 `uiAgentBridge.ts` 的 `if (!staged.ok)` 分支仅回传 `payload: { diagnostic: staged.error }`，未透传 `staged.diagnostics`，导致结构化修复建议在桥接层丢失。

## 2. 入口点
- `src/services/uiAgentBridge.ts::executeUiBridgeRequest`（`op === "ude_stage"` 失败分支）

## 3. 相关规则
- `BR-SYS-STATE-009`、`BR-SYS-DATA-009`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/uiAgentBridge.ts`

## 6. 消费者块
- `src-tauri/src/ag/docx_ude_tools.rs`（`!resp.ok` 时序列化 `resp.payload` 作为错误详情回传 Agent）

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 仅在 `staged.diagnostics` 非空时于 `payload` 附加 `diagnostics`，保留既有 `diagnostic: staged.error` 字段与错误码 `UDE_${staged.error.code}` 完全向后兼容。

## 9. 运行时假设
- `docx_ude_tools.rs:703-709` 序列化完整 `resp.payload`，透传 `diagnostics` 后 Agent 可直接消费 `rejectedFields` 与 `suggestion`。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`
- `npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/SYS-WAVE6-BRIDGE-DIAG-01.json`（4 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 闭合 W-2：`uiAgentBridge.ts` 失败态透传 `staged.diagnostics` 并补回归断言 |
