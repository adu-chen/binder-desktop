# Issue Trace: SYS-ACCT-0-TLS-REAUTH-01

- **Task ID**: `SYS-ACCT-0-TLS-REAUTH-01`
- **Owner**: SYS 系统契约组
- **Task Type**: `CODE_CHANGE`
- **Decision Basis**: 用户已锁定 A1–A4（2026-12-08 ACCT 全栈审计后裁决）
- **Audit Report**: `docs/research/binder-acct-audit-2026-12-08.md`

## 1. 问题描述与根因

1. **生产 HTTPS TLS 缺失**：`src-tauri/Cargo.toml` 中 `reqwest = { version = "0.12", default-features = false, features = ["json", "stream"] }` 未启用任何 TLS 后端，生产环境无法访问 HTTPS 网关/认证端点；同时 ACCT Phase 1 落实 Keychain 与内存零化需前置引入 `keyring = "3.6.3"` (`apple-native`)、`security-framework = "=3.6.0"`（macOS 锁版本保持 MSRV 1.77）及 `zeroize = "1.8.2"`。
2. **AG 终态事件丢弃 `reauth_required` 导致过期会话误报配额不足**：
   - `src-tauri/src/ipc/mod.rs` 的 `AgTurnEventPayload::Error` 缺少 `reauth_required: bool`；
   - `src-tauri/src/ag/turn_events.rs` 在构造 `AgTurnEventPayload::Error` 时丢弃了 `IpcError.reauth_required`；
   - 当会话过期触发 `AG_GATE_DENIED` + `reauth_required: true` 时，`AgentPanel.tsx` 仅按错误码将其归入 `quota`（提示“订阅/额度不足”）而非 `auth`（引导重新认证）。
3. **应用启动未主动拉取登录态**：`Workbench.tsx` 挂载时未触发 `acctStore.refreshAuthStatus()`，用户重启应用后除非打开设置或触发报错，否则无法感知持久化会话状态。

## 2. 变更范围

- `docs/research/binder-acct-audit-2026-12-08.md`（只读审计归档）
- `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock`
- `src-tauri/src/ipc/mod.rs`
- `src-tauri/src/ag/turn_events.rs`
- `src/store/agStore.ts`
- `src/services/agService.ts`
- `src/components/ag/AgentPanel.tsx`
- `src/components/ag/AgentUI.test.tsx`
- `src/shell/Workbench.tsx`

## 3. 验证计划

- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ipc:: ag::turn_events acct::`
- `npx tsc --noEmit`
- `npx vitest run src/components/ag/AgentUI.test.tsx src/components/shell/ShellComponents.test.tsx src/services/agRuntime.test.ts`
- `npm run test:governance`
