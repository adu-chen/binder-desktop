---
文档编号：SYS-WAVE7-BROKEN-IMG-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 7 SYS 布局审计探针 F3 过滤 ProseMirror 内部光标占位图（.ProseMirror-separator）与装饰性占位图，根治公式/流程图页 broken_image(src="") 误报死循环 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE7-BROKEN-IMG-FIX-01.json 与 `layoutAuditProbe.ts` / `systemRuntime.test.ts`
使用边界：仅覆盖 `src/services/layoutAuditProbe.ts`、`src/services/systemRuntime.test.ts` 与本单 2 个治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE7-BROKEN-IMG-FIX-01

## 1. 用户可见症状
1. 在包含 LaTeX `mathBlock` 公式与 Mermaid 视觉块的复合 `.docx` 文档中，ProseMirror 编辑器内核会在每个原子节点旁自动插入 `<img class="ProseMirror-separator" alt="">` 光标占位符（无 `src`、`complete === true && naturalWidth === 0`）。
2. `layoutAuditProbe.ts` 扫描全部 `<img>` 时未过滤此类编辑器内部占位符，导致第 3 页持续误报 3 条 `broken_image (src="")` 阻断级 `error`，即使重绘 Mermaid 仍无法消除，直接把 `SM-AG-05` 拖入 `CheckBudgetExhausted (2/2)` 并诱发 13 次无效 `docx_inspect`。

## 2. 入口点
- `src/services/layoutAuditProbe.ts::runLayoutAudit`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/layoutAuditProbe.ts`

## 6. 消费者块
- `AG` `ui_audit_layout`（L2 布局体检）与 `SM-AG-05` 视觉自检状态机

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 仅过滤 ProseMirror / 编辑器内部非内容占位 `<img>`（`.ProseMirror-separator`、`.ProseMirror-trailingBreak`、`aria-hidden="true"`、`data-pm-slice`、`.katex` / `.ProseMirror-widget` 后代）；真正的内容图片节点（如 `ResizableImage` 或普通 `<img>`）加载失败（`complete && naturalWidth === 0`）仍严格上报 `broken_image` `error`。

## 9. 运行时假设
- 保持 `X-FORBID-012` 纯只读 DOM 采集，不修改编辑器 DOM 状态。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`
- `npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE7-BROKEN-IMG-FIX-01.json`（4 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单并完成 Wave 7 F3 `ProseMirror-separator` 等非内容占位图过滤与回归断言 |
