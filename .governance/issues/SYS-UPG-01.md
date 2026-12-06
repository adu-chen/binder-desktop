# Issue Trace — SYS-UPG-01（SYS 底座高 ROI 收口升级：Phase A + T3 精选）

1. **问题 / 任务陈述**：对 `SYS` 系统底座进行高 ROI 收口升级，消除前端 14 处重复 `dispatch` 信封包装与 `reauth_required` 缺失全局拦截，修复 `MemoryPanel.tsx` 的 `X-SEQ-002` UI 越层直调，新增 TS/Rust 静态架构守卫测试（含 `build_registry ↔ dispatch` 双向一致、直调 `#[tauri::command]` 显式白名单、`X-SEQ-002` 与 `X-FORBID-003` 棘轮），修正 `binderEvents.ts` 归属，并同步 `A-SYS-I-P-02` / `A-SYS-C-T-01` 协议真值。
2. **所属模块与链路**：主责 `SYS`（协作触及 `AST`/`WS`/`DOC`/`PRV`/`ED` 干净 Service 替换）；主链路 `IPC-CALL`、`SYS-UI-BRIDGE`、`SYS-ACTION-BUS`。
3. **关联规则与约束**：`BR-SYS-DATA-003`、`BR-SYS-OBS-002`、`BR-SYS-STATE-002`、`BR-SYS-STATE-009`、`BR-SYS-VERIFY-003`、`X-SEQ-002`、`X-FORBID-003`。
4. **现状根因**：
   - 前端缺少唯一 `ipcClient.ts`，14 处各自封装导致错误形状与 `reauth_required` 漂移；
   - `MemoryPanel.tsx` 在组件内直调 `invoke("dispatch")` 破坏分层边界；
   - `build_registry()` 与 `dispatch()` 双写及直调 `#[tauri::command]` 缺乏自动化防漂移守卫；
   - `A-SYS-I-P-02` 中 `SYS-UI-BRIDGE` 仍标 `planned`、直调命令清单与 `SY-02` 选型滞后于代码实现。
5. **非目标（明确不做）**：不碰当前工作树内并行开发中的脏文件（`edService.ts` / `deService.ts` / `closeService.ts` / `agContextCollector.ts` / `uiAgentBridge.ts` 等留待 Phase B）；不强行把 28 个直调命令塞入 `dispatch`；不重写 `db/mod.rs`；不为纯展示 UI 补形式化 `@GOV`。
6. **变更范围**：见 `.governance/scopes/SYS-UPG-01.json`。
7. **验证计划**：`npm run governance:generate`、`npm run test:governance`、`npx tsc --noEmit`、Vitest 相关与全量前端测试、`cargo test --manifest-path src-tauri/Cargo.toml`、`npm run governance:audit`。
