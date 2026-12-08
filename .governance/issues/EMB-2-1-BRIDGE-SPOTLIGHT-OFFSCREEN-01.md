---
文档编号：EMB-2-1-BRIDGE-SPOTLIGHT-OFFSCREEN-01
文档状态：A
负责模块：SYS
文档职责：具身能力 Phase 2 收官单——桥接解耦、Surface 契约统一收编、Spotlight 工业化、离屏工作区切换清理与命令竞态防护
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、A-AG-X-L-05（PI-AVW-01/06）、A-SYS-I-P-02 §5.2（BR-SYS-STATE-009）、A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）
直接承接：src/services/uiAgentBridge.ts、src/services/surfaceRenderContract.ts、src/services/surfaces/*、src/components/shell/UiSpotlightOverlay.tsx、src-tauri/src/ipc/offscreen_renderer.rs
使用边界：不改 ui_bridge.rs / visual_self_check.rs；不动通用 ED 组与治理受控文件
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：EMB-2-1-BRIDGE-SPOTLIGHT-OFFSCREEN-01

## 1. 用户可见症状
1. `uiAgentBridge.ts` 1,248 行混装具身桥接与 DOCX/HTML UDE，跨域耦合，任何一侧变更都要连坐回归。
2. HTML / XLSX 绕开 `SurfaceRenderContract` 各自特判，契约表名不副实。
3. Spotlight 仅为固定描边框：无暗化遮罩、无 Esc、无遮挡感知、无多步序号，且零测试。
4. 工作区切换后离屏辅助窗口不主动销毁；同回合「切面板 + 展开目录」会因处理器未挂载直接失败。

## 2. 入口点
`uiAgentBridge.ts::executeUiBridgeRequest`、`surfaces/index.ts::ensureBuiltinSurfaceContracts`、
`UiSpotlightOverlay`、`offscreen_renderer.rs::OffscreenRendererHub`、`uiCommandRegistry.ts::executeUiCommand`。

## 3. 相关规则
`BR-SYS-VERIFY-002`、`BR-SYS-STATE-009`、`BR-SYS-DATA-009`、`X-FORBID-012`。

## 4. 相关链路
`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`。

## 5. 生产者块
`[BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007, BR-SYS-STATE-009-API-SYS-SYS-UI-BRIDGE-007]` `src/services/uiAgentBridge.ts`（拆为薄分发，boundary 语义不变）。

## 6. 消费者块
`src-tauri/src/ag/ui_tools.rs`、`src/shell/Workbench.tsx`（仅消费，未改动）。

## 7. 路径上的空规则块
新增 `uiAgentBridgeEmbodiment.ts` / `uiAgentBridgeUde.ts` 为纯委托块，由 `uiAgentBridge.ts` 既有 API @GOV 覆盖，不新增标注块。

## 8. boundary 假设
- 桥接 `does_not=execute_unregistered_or_disk_mutating_command` 不变：拆分后仍统一走白名单与授权闸口。
- Spotlight 仍 `pointer-events: none`，不阻断用户点击目标。

## 9. 运行时假设
- 拆分模块以 `import type` 反向引用桥接类型，运行时无循环依赖。
- 离屏清理以纯状态方法 `invalidate_state` 暴露，便于无 `AppHandle` 的单测验证。

## 10. 疑似不变量破坏
- 对外导出 100% 向后兼容（`executeUiBridgeRequest` / `start/stopUiAgentBridge` / 两个 expand 函数 / 全部类型）。
- `uiBridge` 的 call_id 一次性通道与 turn 校验未改动。

## 11. 验证计划
`npx tsc --noEmit`、`npx vitest run systemRuntime + ShellComponents`、
`cargo test --lib -- ipc::offscreen_renderer ag::ui_tools ag::visual_self_check`、`npm run test:governance`。

## 文件范围控制
见 `.governance/scopes/EMB-2-1-BRIDGE-SPOTLIGHT-OFFSCREEN-01.json`。

## 变更记录
| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（Phase 2 收官单：P1-1/P1-2/P2-1/P2-2/P2-4/P2-5） |
