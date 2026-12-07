---
文档编号：SYS-CLEANUP-01
文档状态：A
负责模块：SYS
文档职责：清理已退场 .project-report 僵尸样式与补足 .msglist 底部避让留白 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/SYS-CLEANUP-01.json、src/styles.css、src/services/systemRuntime.test.ts
使用边界：仅覆盖 `src/styles.css` 与 `src/services/systemRuntime.test.ts`，不涉及业务逻辑变更
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-CLEANUP-01

## 1. 用户可见症状
Wave 3 退场 `ProjectReportCard` 后 `styles.css` 仍残留 `.project-report*` 僵尸样式；`.msglist` 底部留白不足时 `.chat-jump-bottom` 可能遮挡末条消息末行/页脚。

## 2. 入口点
- `src/styles.css`（`.msglist` / 移除 `.project-report*`）
- `src/services/systemRuntime.test.ts`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE`

## 5. 生产者块
- `src/styles.css`（纯样式表，无 `@GOV` 块）

## 6. 消费者块
- 聊天消息流容器 `.msglist` 与回到底部按钮 `.chat-jump-bottom`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 纯 CSS 清理与底部留白调整，不改变任何前端状态或业务逻辑。

## 9. 运行时假设
- `ProjectReportCard.tsx` 已于 Wave 3 移除，删除 `.project-report*` 无任何活引用。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- 前端：`npx vitest run src/services/systemRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：`src/styles.css`、`src/services/systemRuntime.test.ts`、`.governance/issues/SYS-CLEANUP-01.md`、`.governance/scopes/archive/SYS-CLEANUP-01.json`。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建立 SYS-CLEANUP-01 Issue Trace |
