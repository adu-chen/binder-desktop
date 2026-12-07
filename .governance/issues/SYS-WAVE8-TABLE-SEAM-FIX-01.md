---
文档编号：SYS-WAVE8-TABLE-SEAM-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 8 SYS 跨页容器（表格 `ed-table-page-seam` 与 Callout 等块级 `.rm-page-gap`）96px 分页缝假溢出根治（F1/B1-a）与主窗切离屏预期交接日志降级（F4-c/B6）Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE8-TABLE-SEAM-FIX-01.json 与 `layoutAuditProbe.ts`、`ui_bridge.rs`、`systemRuntime.test.ts`
使用边界：仅覆盖上述 3 个 SYS 代码/测试文件与本单 2 个治理文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE8-TABLE-SEAM-FIX-01

## 1. 用户可见症状
1. **[F1 / B1-a · P0]** 跨页表格（如 5 列精排特征表）在 `PaginationExtension` 注入 `<tr class="ed-table-page-seam">` 通栏分页缝（向右侧出血页边距 96px），以及跨页 Callout（如 `.ed-callout` `b_x_22BD7353`）等块级容器内注入 `.rm-page-gap`（`margin: 0 calc(-1 * var(--rm-page-margin-right)) ...`，同样右出血 96px）后，容器 `scrollWidth` 恒等于 `clientWidth + 96`（`602→698`、`560→656`、`470→566`），导致 `ui_audit_layout` 持续报 `horizontal_overflow (96px, error)` 直至 `SM-AG-05` 预算耗尽。
2. **[F4-c · P2]** 当前激活标签为 `.xlsx` 而审计 `.docx` 时，主窗口返回 `UI_AUDIT_TARGET_NOT_ACTIVE` 并自动交接离屏渲染属预期降级路径，`ui_bridge.rs` 将其记为 `WARN` 造成日志噪音。

## 2. 入口点
- `src/services/layoutAuditProbe.ts::runLayoutAudit`
- `src-tauri/src/ipc/ui_bridge.rs::request_window`

## 3. 相关规则
- `BR-SYS-DATA-009`、`BR-SYS-STATE-009`、`BR-SYS-VERIFY-002`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`

## 5. 生产者块
- `src/services/layoutAuditProbe.ts`、`src-tauri/src/ipc/ui_bridge.rs`

## 6. 消费者块
- `AG` `ui_audit_layout` / `ui_capture_visual`、`SM-AG-05`、`dev_log` 观测汇总

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `layoutAuditProbe` 保持纯只读 DOM 采集（`X-FORBID-012`）；跨页表真实数据行超宽（`>8px`）与跨页 Callout/块级容器真实子内容超宽（`>0px`）仍严格报错，仅排除 `tr.ed-table-page-seam` / `.rm-page-gap` 装饰性出血条及其内部克隆表头。
- `ui_bridge.rs` 仅对 `UI_AUDIT_TARGET_NOT_ACTIVE` / `UI_CAPTURE_TARGET_NOT_ACTIVE` 降为 `INFO`，其余真实失败仍保持 `WARN`。

## 9. 运行时假设
- 跨页表中各真实数据行 `<tr>` 与装饰行 `<tr class="ed-table-page-seam">` 为兄弟节点，跨页 Callout/块级容器内真实内容节点与 `.rm-page-gap` 为兄弟节点，真实内容节点的 `scrollWidth` 不受分页缝出血条污染。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib ipc::`
- `npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE8-TABLE-SEAM-FIX-01.json`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单并完成 Wave 8 F1 跨页表格分页缝 96px 假溢出修复与 F4-c 预期离屏交接日志降级 |
