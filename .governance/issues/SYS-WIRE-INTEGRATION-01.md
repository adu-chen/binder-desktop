# Issue Trace: SYS-WIRE-INTEGRATION-01

- **Task ID**: `SYS-WIRE-INTEGRATION-01`
- **Owner**: SYS 系统契约组
- **Task Type**: `CODE_CHANGE`
- **Confirmation**: 2026-12-08 人类指令「收尾」直接授权实施

## 1. 集成收尾清单

1. **EMB Phase 2 离屏工作区切换清理接线**（`src-tauri/src/lib.rs:561`）：在 `ws.open_workspace | ws.switch_workspace | ws.close_workspace` 边界，紧邻 `cancel_all_bridge_calls` 调用 `offscreen_hub.invalidate_for_workspace_switch(&app, "workspace_changed")`。
2. **ENT Phase 1 商业化拒绝原因透传（P1-04）与门禁横幅直达门户（P1-05）**：
   - `src-tauri/src/ag/turn_core_adapter.rs`：`map_gate_denial` 区分 `quota_exceeded`、`rate_limited`、`suspended`、`no_subscription`、`byok_not_allowed`，不再压扁为单一泛化文案，并补 Rust 单元测试。
   - `src/components/ag/AgentPanel.tsx`：`QUOTA_ERROR_CODES` 纳入 `ENT_SUBSCRIPTION_SUSPENDED` / `ENT_NO_SUBSCRIPTION` / `ENT_BYOK_NOT_ALLOWED`，门禁横幅补齐「前往官网账单中心」一键外链（复用 `accountPortalUrl("billing")`）。
3. **设置中心挂载独立 `BillingSettingsView`**：
   - `src/components/settings/SettingsModal.tsx` 从 `./BillingSettingsView` 引入 ENT Phase 1 新建的只读订阅视图（含手动刷新、脱敏友好报错、常驻官网账单中心入口），同步更新 `SettingsModal.test.tsx`。
4. **遗留清理与治理合规**：
   - `src/services/agRuntime.test.ts`：`docServiceMock` 补齐 `isPptxEditable`，恢复 120/120 全绿；
   - `.governance/scopes/SYS-ACCT-0-TLS-REAUTH-01.json`：补录 2026-12-08 A1–A4 人类确认依据并将状态收口为 `READY` / `CONFIRMED`。

## 2. 验证计划

- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::turn_core_adapter ipc::offscreen_renderer acct:: ent::byok:: ent::gateway::`
- `npx tsc --noEmit`
- `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts`
- `npm run check:colors && npm run test:governance`
