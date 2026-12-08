---
文档编号：EMB-1-1-SENSE-LOCK-FIX-01
文档状态：A
负责模块：SYS
文档职责：具身能力 Phase 1 第一单——消灭 XLSX/PRV 的 L2 假绿、根治人机锁锁死与交互盲区、将 L1 态势感知升级为 UiSnapshotV2
上游约束：ADU.md（§4.4 codes、§6 Issue Trace）、ADP.md（§3.1 Scope Lock）、A-AG-X-L-05（PI-AVW-02/05）、A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）、A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）
直接承接：src/services/layoutAuditProbe.ts、src/services/uiInteractionLock.ts、src/services/uiSnapshot.ts、src/services/systemRuntime.test.ts
使用边界：不触碰 src-tauri/src/ipc/ui_bridge.rs 与 src-tauri/src/ag/visual_self_check.rs（已确认 L3 稳态）；不拆分 uiAgentBridge（留 Phase 2）
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：EMB-1-1-SENSE-LOCK-FIX-01

## 1. 用户可见症状

1. Agent 对 `.xlsx` 调 `ui_audit_layout` 时收到 `scannedBlockCount:0 / totalIssues:0 / degradedReasons:[]`，
   与 DOCX 同构的「体检通过」报告；实际 Canvas 渲染面一个块都没扫到 —— **假绿并主动误导模型**。
2. 用户在编辑器内拖拽后把指针拖出窗口 / Cmd+Tab，`pointerup` 丢失，`pointerDown` 永不复位，
   此后所有 Agent UI 操控**永久** `deferred_by_user_lock`。
3. Agent 调 `ui_get_snapshot` 拿不到标签格式、脏态、待裁决 Diff 数与各格式上下文，无法一次建立工作台态势。

## 2. 入口点

- `src/services/layoutAuditProbe.ts::runLayoutAudit`
- `src/services/uiInteractionLock.ts::isUserInteracting`
- `src/services/uiSnapshot.ts::collectUiSnapshot`

## 3. 相关规则

`BR-SYS-DATA-009`（共享结构真源）、`BR-SYS-VERIFY-002`（视觉/操控客观性）、`X-FORBID-012`（视图命令不得写盘）。

## 4. 相关链路

`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`。

## 5. 生产者块

- `[BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-005]` `src/services/uiSnapshot.ts`（本次升级为 V2）
- `[BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-006]` `src/services/layoutAuditProbe.ts`（本次新增格式降级）
- `[BR-SYS-VERIFY-002-GUARD-SYS-SYS-UI-BRIDGE-009]` `src/services/uiInteractionLock.ts`（本次加固）

## 6. 消费者块

- `src/services/uiAgentBridge.ts`（`get_snapshot` / `audit_layout` / `exec_command` 分发）
- `src-tauri/src/ag/ui_tools.rs`（5 个具身工具）

## 7. 路径上的空规则块

无新增 `rules: []` 块；三处既有 @GOV 块的 `boundary` 语义仅扩展（`out=` 增加 V2 字段与降级标记），未改变承载实体。

## 8. boundary 假设

- `does_not=mutate_store_or_persist_business_state`（快照）成立：仅读取 store 与只读会话投影。
- `does_not=mutate_dom_or_document_state`（体检）成立：新增分支为纯判定后提前返回。
- `does_not=block_user_input_or_mutate_business_state`（锁）成立：仅维护内存标志位。

## 9. 运行时假设

- 快照全部走纯内存同步读取，**不发 IPC、零阻塞**。
- 人机锁监听必须挂 `window`；iframe 内部事件不冒泡，故新增 `touchExternalUserInteraction` 由宿主主动上报。
- `runLayoutAudit` 为同步 API，新增分支不得引入异步。

## 10. 疑似不变量破坏

- 重点保护区：DOCX / PPTX / HTML 的既有 L2 行为必须零回归。为此 `PREVIEW_SHELL_ONLY` 仅在
  `root` 命中 `.prv-panel` **且** `format` 不属于 `{docx,pptx,html,markdown,txt}` 时生效，
  避免把 `.prv-panel` 内的原生 DOCX 预览误判为外壳。
- `degradedReasons` 为既有字段，新增 token 不改变类型与消费方式。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts`（新增断言并入既有 `it` 块，SYS 用例数保持 102）
- `npm run test:governance`（必须 30/30）
- 回归重点：XLSX 降级、PRV 外壳标记、DOCX 在 shell 内不被短路、锁失焦/隐藏/超时/IME/外部心跳、V2 快照字段。

## 文件范围控制

- 允许修改：见 `.governance/scopes/EMB-1-1-SENSE-LOCK-FIX-01.json`。
- 禁止修改：`src-tauri/src/ipc/ui_bridge.rs`、`src-tauri/src/ag/visual_self_check.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`、
  `src/components/ed/**`、`src/components/prv/**`、`src/services/prvService.ts`、`src-tauri/src/prv/**`、`src-tauri/src/ed/**`、
  以及全部治理受控文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（Phase 1 单 1：P0-1/P0-2/P0-3/P1-7） |
