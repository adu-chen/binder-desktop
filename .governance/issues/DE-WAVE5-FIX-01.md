---
文档编号：DE-WAVE5-FIX-01
文档状态：A
负责模块：DE
文档职责：Wave 5 收口派单（DE 侧 · P2 / F6-OBS）：修复脱离 proposal_batches 的 pending_diffs 在 de.adjudicated 时残留 traceId=None 的可观测性缺口
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-DE-M-T-01_差分编辑技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/archive/DE-WAVE5-FIX-01.json 与 DE 源码及单测
使用边界：严格限定于 DE 管辖文件，严禁触碰 AG / SYS / ED / WS / DOC / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DE-WAVE5-FIX-01

## 1. 用户可见症状
1. **[P2 / F6-OBS]** 脱离 `proposal_batches` 的 `pending_diffs`（如 `create_document_bundles` 初始建档 Diff 或仅落 `agent_turn_events` 的 Diff）在 `de.accept_applied_draft` / `de.accept_diff` / `de.reject_diff` 发射 `de.adjudicated` 时残留 `traceId=None`。

## 2. 入口点
- `src-tauri/src/de/routes.rs`（`resolve_diff_trace_context`、`resolve_adjudicate_trace_context`、`route_accept_applied_draft`、`route_accept_diff`、`route_reject_diff`）

## 3. 相关规则
- `BR-DE-STATE-001`、`BR-AG-OBS-003`

## 4. 相关链路
`DE-DIFF` → `AG-OBS`

## 5. 生产者块
- `src-tauri/src/de/routes.rs`

## 6. 消费者块
- 裁决事件轨迹消费者与 `src-tauri/src/de/routes.rs` 单元测试

## 7. 路径上的空规则块
- 新增私有辅助函数归既有 `BR-DE-STATE-001` 覆盖，不引入未分类 `rules: []` 块。

## 8. boundary 假设
- `resolve_diff_trace_context` 按 `proposal_batches` → `create_document_bundles JOIN workspace_operation_plans` → `pptx_review_ops` → `diff_payloads` → `agent_turn_events(diff_proposed)` 顺序回查，并由 `resolve_adjudicate_trace_context` 兜底读取可选请求参数 `turnId`/`traceId`；无来源时仍诚实返回 `None`。

## 9. 运行时假设
- SQLite 关联表查询失败时优雅回退下一来源，不阻断 `de.accept_*` / `de.reject_diff` 主流程。

## 10. 疑似不变量破坏
- 无破坏；保持 `SM-DE-01` 三终态不可逆语义不变。

## 11. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib de:: -- --test-threads=1`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/DE-WAVE5-FIX-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及非 DE 模块文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（从 AG-DE-WAVE5-FIX-01 按模块拆分出 DE 侧独立 Issue Trace） |
