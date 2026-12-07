---
文档编号：SYS-WAVE5-FIX-01
文档状态：A
负责模块：SYS
文档职责：Wave 5 SYS 模块 F1 baseContentHash 哈希域对齐、F2 WorkspaceSaveAll 失败观测、F4 行内大号 span 行高校准、F5 离屏快照 stylesCss 透传与 F6 离屏生命周期 traceId 补齐 Issue Trace
上游约束：A-SYS-C-T-02_前端交互架构与流程总图.md、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/SYS-WAVE5-FIX-01.json 与 SYS 桥接/探针/离屏宿主/壳层保存观测及回归测试
使用边界：仅覆盖 SYS 归属的 7 个代码/测试文件与本单 2 个治理文件，不触及 AG/DE/ED/DOC/WS 及共享治理基线文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-WAVE5-FIX-01

## 1. 用户可见症状
1. **[F1 · P0]** 跨文档后台编辑已打开的 BDocx 标签页时，`ude_stage` 回传 UDE `doc-v1-*` 哈希作为 `baseContentHash`，与 `edStore.applyOpenSessionDiff` 校验的 LogicalState 短哈希不在同一哈希域，触发 `ED_OPEN_SESSION_BASE_MISMATCH`。
2. **[F2 · P0 OBS]** `WorkspaceSaveAll` 执行 `saveAllOpenDocuments()` 发生部分失败或异常时仅更新 UI 状态，未向 `trace.jsonl` 上报结构化日志，导致保存失败在全链路观测中不可见。
3. **[F4 · P1]** `layoutAuditProbe` 用外层块小字号推导的 `lineHeight`（`20.53px`/`25.5px`）配对内层大号 `<span>` 字号（`37.33px`/`26.67px`），对封面大标题与 H1 误报 4 条 `cramped_line_height` `error`。
4. **[F5 · P1]** `export_headless_render_snapshot` 未在 `pmDoc` 未采样时回退 `initialPmDoc`，且未透传 `v2Session.stylesCss` 给 `OffscreenRendererApp`。
5. **[F6 · P2]** `OffscreenRendererHub::mark_ready` / `mark_closed` 运行于独立 IPC/窗口回调任务（脱离 `ACTIVE_TRACE_CTX`），导致 `offscreen.window_lifecycle` 产生 `traceId: None` 孤儿事件；且 `ready_notify.notified()` 提前返回会跳过冷启动 `phase=ready_complete` 埋点。

## 2. 入口点
- `src/services/uiAgentBridge.ts`（`ude_stage`、`export_headless_render_snapshot`）
- `src/services/layoutAuditProbe.ts::runLayoutAudit`
- `src/components/shell/WorkspaceSaveAll.tsx::runSaveAll`
- `src-tauri/src/ipc/offscreen_renderer.rs::OffscreenRendererHub`
- `src-tauri/src/ipc/ui_bridge.rs::request_window`

## 3. 相关规则
- `BR-SYS-STATE-009`、`BR-SYS-DATA-009`、`BR-SYS-VERIFY-002`、`BR-AG-OBS-002`、`BR-AG-OBS-003`

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`、`ED-EDIT`

## 5. 生产者块
- `src/services/uiAgentBridge.ts`
- `src/services/layoutAuditProbe.ts`
- `src/components/shell/WorkspaceSaveAll.tsx`
- `src-tauri/src/ipc/offscreen_renderer.rs`
- `src-tauri/src/ipc/ui_bridge.rs`

## 6. 消费者块
- `AG` `docx_edit` / `ui_audit_layout` / `ui_capture_visual`、`DE` 后台打开态差异落入、`OffscreenRendererApp`、`dev_log` 观测聚合

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- `ude_stage` 仅调整 `baseContentHash` 为 `edSess?.contentHash ?? liveContentHash ?? null`，`currentContentHash`/`prevContentHash` 保持 UDE 乐观锁语义不变。
- `layoutAuditProbe` 保持纯只读检查（`X-FORBID-012`），`inlineLhPx >= blockLhPx` 仅反映 CSS 行盒真实高度，不弱化真实紧排（`<1.2x`）检测。
- `ui_bridge.rs` 仅调用同属 `ipc` 的 `OffscreenRendererHub::set_active_trace`，零新增跨模块反向依赖（满足 `X-FORBID-003` 棘轮）。

## 9. 运行时假设
- 桌面端交互式 `AgentTurn` 存在主窗口，离屏渲染前必经 `ExportHeadlessRenderSnapshot`（预写入 `active_trace_id`）；冷启动 `spawned`/`ready_complete` 在 `ensure_ready` 内同样受 `ACTIVE_TRACE_CTX` 回填保障。
- 若未来引入纯无主窗口（headless-only）离屏调用，仅 `ag_offscreen_ready` 触发的 `ready_handshake` 需由 `AG` 侧在 `ag/ui_tools.rs:367` `ensure_ready` 前显式调用已暴露的 `hub.set_active_trace(Some(&req.turn_id))`。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- TypeScript：`npx tsc --noEmit`
- 前端 `SYS` 全套：`npx vitest run src/services/systemRuntime.test.ts src/store/systemState.test.ts src/components/shell/ShellComponents.test.tsx`（3/3 文件，95/95 项）
- Rust 全库与集成测试：`cargo test --manifest-path src-tauri/Cargo.toml --lib`（952/952，含 `ipc::` 24/24）、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`（7/7）
- 治理审计：`npm run governance:audit`、`node scripts/test_governance.mjs audit`
- 共享基线收口：`scripts/test_governance.test.mjs` 的 `SYS: 92→95` 基线留待 `CORE/GOV` 随 `ED`/`AG` 拆分提交后统一校准，不在本单越界修改。

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/SYS-WAVE5-FIX-01.json`（9 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止（含 `scripts/test_governance.test.mjs` 与 `AG`/`DE`/`ED`/`DOC`/`WS` 业务文件）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 补建 SYS 模块 Wave 5 独立 Issue Trace，按 DriftZero 审计结论剥离共享 `test_governance.test.mjs` |
