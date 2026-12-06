---
文档编号：AG-WAVE3-FIX-01
文档状态：A
负责模块：AG
文档职责：Wave 3 AG 模块 A1/A2/F3/F4 修复、ProjectReport 退场与 history.rs 持久化补齐 Issue Trace
上游约束：A-AG-M-D-01_代理功能需求描述.md、A-AG-M-T-01_代理技术设计.md、A-AG-I-P-01_代理接口协议.md、A-AG-M-S-01_代理状态机设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-WAVE3-FIX-01.json 与 AG 模块前后端代码/测试
使用边界：仅覆盖 AG 设计文档与 AG 前后端源码/测试，不触碰 SYS/DE/ED/DOC/ENT/GW/WS/CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-WAVE3-FIX-01

## 1. 用户可见症状
1. L2 压缩连续 4 次被 `<reasoning>` 耗尽 `max_tokens=1500` 且零告警无退避；L1 裁剪负收益击穿 42K KV Cache。
2. 建档恢复后误报 `cacheBreakSegment = current_doc`。
3. `TaskRunDock` 计划进度被空路线 `steps: []` 覆盖退化为 `24/24`；末条助手消息页脚缺失 `↑xxxk ↓xxk` Token 用量与持久化字段；按人类裁决彻底移除 `ProjectReport`（「覆盖核对」胶囊）同时保留 `EvidenceLedger`。

## 2. 入口点
- `src-tauri/src/ag/turn_loop_budget.rs`（L2 压缩预算 4096、WARN 与退避熔断）
- `src-tauri/src/ag/compaction.rs`（L1 裁剪缓存正收益门槛）
- `src-tauri/src/ag/prompt_runtime.rs` / `turn_loop_provider.rs`（前缀指纹与尾追加稳定性）
- `src-tauri/src/ag/task.rs` / `history.rs` / `turn_events.rs` / `turn_tool_loop.rs` / `tool_exec.rs`
- `src/components/ag/{MessageFlow,MessageList,TaskRunDock}.tsx`、`src/store/agStore.ts`、`src/services/agService.ts`

## 3. 相关规则
- `BR-AG-STATE-001`、`BR-AG-STATE-002`、`BR-AG-DATA-001`、`BR-AG-PERSIST-001`、`BR-AG-OBS-001`、`BR-AG-UI-001`、`BR-SYS-STATE-008`

## 4. 相关链路
`AG-TURN` → `AG-TOOL`

## 5. 生产者块
- `src-tauri/src/ag/turn_loop_budget.rs`、`compaction.rs`、`prompt_runtime.rs`、`task.rs`、`history.rs`
- 退役代码块 ID 不可复用留痕（ADU §4.2）：`BR-AG-OBS-001-EFFECT-AG-AG-TURN-072`（原 `turn_tool_loop.rs`）、`BR-AG-OBS-001-RB-AG-AG-TURN-050`（原 `MessageList.tsx`）随 `ProjectReport` 退场移除。

## 6. 消费者块
- `src/services/agService.ts`、`src/store/agStore.ts`、`src/components/ag/{MessageFlow,MessageList,TaskRunDock}.tsx`

## 7. 路径上的空规则块
- `src-tauri/src/ag/turn_loop_budget.rs::emit_compaction_l2_failed_warn`（纯观测日志发射函数，按 ADU §5.5 豁免 `@GOV`）
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `PersistedChatMessage`（`src-tauri/src/ag/history.rs`）新增 `usage` / `started_at` / `completed_at` / `internal_continuation` 均为 `#[serde(default, skip_serializing_if = "Option::is_none")]` additive 可选字段，向后兼容旧历史记录反序列化，不改变 DB 表结构。
- `ProjectReport`（`TERM-AG-021`）已于 4 份 AG 设计文档同步登记退场，底层 `EvidenceLedger`（`TERM-AG-023`）作为 `BR-AG-OBS-001` 只读证据真源保持不变。

## 9. 运行时假设
- 压缩退避/熔断仅抑制同一回合内重复无效 L2 压缩，不阻断正常工具执行或回合终态结算。
- 历史库遗留的 `project_report` 事件由 `list_safe_events` 静默忽略，不引发反序列化失败。

## 10. 疑似不变量破坏
- 审计发现 `history.rs::PersistedChatMessage` 遗漏落地；本次按人类裁决补齐 `usage` / `started_at` / `completed_at` / `internal_continuation` 并补持久化往返单测，消除落库静默丢字段风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`
- 前端：`npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts`、`npx tsc --noEmit`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-WAVE3-FIX-01.json` 中 `allowed_files`（28 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 初版（Wave 3 AG+GW 联合记录） |
| 2026-12-06 | v1.1 | 按 ADU §2.2/§2.4/§6.2 重构为标准十一项 Issue Trace，按模块拆分剥离 GW/ENT，纳入 history.rs 补齐与退役代码块 ID 留痕 |
