# Issue Trace: ACCT-1-1-KEYCHAIN-LIFECYCLE-01

- **Task ID**: `ACCT-1-1-KEYCHAIN-LIFECYCLE-01`
- **Owner**: ACCT 账号与认证客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「ACCT Phase 1 — 单 1」；A1–A4 架构裁决；首轮审计报告 `docs/research/binder-acct-audit-2026-12-08.md`
- **Upstream**: `SYS-ACCT-0-TLS-REAUTH-01` 已提供 TLS/Keychain/zeroize 依赖与 AG reauth 透传；本单不修改 `ent/gateway.rs`、`Cargo.toml`、`Cargo.lock`

## 1. 用户可见症状

应用重启后必须重新登录（令牌只在内存）；登出后服务端旧会话仍可继续使用；会话 24h 到期没有主动续期，直到下一次 AI 调用才以 401 失败；本机 Keychain 中没有可恢复的会话条目。

## 2. 入口点

- `src-tauri/src/acct/token.rs::TokenVault::{new,store,clear,renew}`
- `src-tauri/src/acct/commands.rs::{acct_status,acct_login,acct_logout}`
- `src-tauri/src/ent/gateway.rs::{login_with_credentials,logout_session,auth_status,ensure_session_token}`（只读消费，不修改）
- `cloud/dev-gateway/server.mjs` 的 `/auth/*` 路由与 `auth.mjs::{login,verifyToken,logout}`

## 3. 相关规则

- `BR-ACCT-DATA-001`：会话令牌必须经系统级安全存储持有；不明文落盘/日志；登出/过期无残留。
- `BR-ACCT-DATA-002`：dev/prod 认证边界；prod 无令牌 `ENT_NO_TOKEN`；401 清库不自动重试。
- `BR-ACCT-STATE-001`：登录/登出/sessionExpire 与 SM-SYS-01 一致；reauth 可靠触发；离线不打扰。
- `X-FORBID-001`：ACCT 不持有 provider 密钥；本单不新增任何 provider 密钥类型。

## 4. 相关链路

`CLOUD-AUTH`（登录 → 持有 → 续期 → 登出/失效回落）；门禁/网关链路只消费令牌，不在本单扩展。

## 5. 生产者块

- `BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-001/002/003` 位于 `src-tauri/src/acct/token.rs`
- `BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004`、`BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005`、`BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007` 位于 `src-tauri/src/acct/commands.rs`
- 新增 `SecretStore` / `AuthClient` / `SessionLifecycle` 为既有 EFFECT 块的下游实现细节，不新增静态规则。

## 6. 消费者块

- `src-tauri/src/ent/gateway.rs::ensure_session_token/current_token/auth_status`（只读消费 TokenVault；本单不改文件）
- `src-tauri/src/acct/commands.rs` 的 IPC 投影
- `src/store/acctStore.ts` / `src/services/acctService.ts`（只投影；本单不新增令牌字段）

## 7. 路径上的空规则块

无新增 `rules: []` 块。`SecretStore`/`AuthClient`/`SessionLifecycle` 是 `BR-ACCT-DATA-001`/`BR-ACCT-STATE-001` 的实现细节，不独立拥有规则。

## 8. boundary 假设

- `in=SessionToken | out=securelyHeldToken(keychainNoPlaintextDiskNoLog)`：Keychain 写入后仍不落 db/fs/log。
- `in=logoutOrExpire | out=clearedVault(noTokenResidue)`：`clear()` 必须同时删 Keychain 条目。
- `in=EmailAndPassword | out=AuthenticatedStatus(tokenHeldInVaultNotReturned)`：IPC 仍不返回令牌明文。
- 存储键按 dev/prod 隔离；测试使用内存实现，不触碰开发者本机 Keychain。

## 9. 运行时假设

- `ent/gateway.rs` 的 `static TOKEN_VAULT` 首次初始化调用 `TokenVault::new()`；本单让 `new()` 在非测试环境从默认 `SecretStore` 恢复，不改变 gateway 调用点。
- `acct_status` 在 Workbench 启动时被调用；恢复失败/Keychain 不可用不得 panic，只回落未认证。
- `acct_logout` 先 best-effort 调 `/auth/logout`，无论网络结果都清本地。
- dev gateway 的 `/auth/refresh` 轮转旧令牌；`/auth/logout` 删除会话行。

## 10. 疑似不变量破坏

- 若 `TokenVault::new()` 在测试环境误用真实 Keychain，会污染开发者本机；必须用 `cfg!(test)`/显式 memory 模式隔离。
- 若刷新失败（网络）误清令牌，会破坏 A3 离线宽限；只有服务端 401 才清。
- 若 `acct_logout` 先清本地再调服务端，必须仍拿到旧令牌；顺序要保证 best-effort 撤销。
- 若 Keychain 损坏条目直接返回错误而不清理，会每次启动失败；必须安全删除并回落未认证。

## 11. 验证计划

- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct::`，覆盖 MemorySecretStore 往返、Keychain 默认隔离、zeroize Debug、expires_at、损坏载荷清理、离线保留、401 清态、刷新轮转、登出撤销/离线兜底。
- 云端：`npx vitest run --config cloud/dev-gateway/vitest.config.mjs`（或 `npm run test:gateway`），覆盖 `/auth/refresh` 轮转与旧令牌 401、`/auth/logout` 撤销与幂等。
- 前端：`npx tsc --noEmit`；`npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx`（本单只保证不回归）。
- 治理：`npm run test:governance`。
- 未验证：真实签名构建的 Keychain 授权/重启/升级；生产 HTTPS 网关真机；仅以 MemorySecretStore/本地 stub 证明语义。

## Scope Lock

- 允许修改：`.governance/issues/ACCT-1-1-KEYCHAIN-LIFECYCLE-01.md`、`.governance/scopes/ACCT-1-1-KEYCHAIN-LIFECYCLE-01.json`、`src-tauri/src/acct/**`、`cloud/dev-gateway/{auth.mjs,server.mjs,subscription.test.mjs,README.md}`。
- 禁止修改：`src-tauri/src/ent/**`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/src/ipc/mod.rs`、`src-tauri/src/ag/**`、`src/shell/Workbench.tsx`、`src/components/ag/**`、`src/components/settings/**`、`src/store/**`、`src/services/acct*`、全部治理控制文档与测试治理脚本。
- 说明：Phase 1 只建设 ACCT 独立存储/生命周期能力与 dev-gateway 契约；`ent/gateway.rs` 的 273 行寄生解耦留 Phase 2。

---

## Task Runtime Report — ACCT-1-1-KEYCHAIN-LIFECYCLE-01

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: `.governance/issues/ACCT-1-1-KEYCHAIN-LIFECYCLE-01.md`

changed_files:
  - `src-tauri/src/acct/secret_store.rs` # 新增 SecretStore + Keychain/Memory 实现
  - `src-tauri/src/acct/model.rs` # 新增 AuthCredentialKind / AuthProvider / AccountSessionSummary
  - `src-tauri/src/acct/lifecycle.rs` # 新增 AuthClient / SessionLifecycle + 7 个单测
  - `src-tauri/src/acct/token.rs` # Zeroizing、expires_at、Keychain 恢复/清理、损坏兜底 + 5 个单测
  - `src-tauri/src/acct/commands.rs` # 状态摘要恢复、换号前/登出前尽力撤销旧会话、摘要清理
  - `src-tauri/src/acct/mod.rs` # 注册新模块
  - `cloud/dev-gateway/auth.mjs` # refresh 轮转
  - `cloud/dev-gateway/server.mjs` # /auth/refresh + /auth/logout 路由
  - `cloud/dev-gateway/subscription.test.mjs` # +3 个 auth 生命周期契约测试
  - `cloud/dev-gateway/README.md` # 端点文档
  - `.governance/issues/ACCT-1-1-KEYCHAIN-LIFECYCLE-01.md`
  - `.governance/scopes/ACCT-1-1-KEYCHAIN-LIFECYCLE-01.json`

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: SYS-ACCT-0 已提供 rustls/keyring/zeroize 依赖与 AG reauth 透传；本单只消费既有 Cargo 与 IPC 契约，不新增依赖。

mapping_chain:
  status: complete
  evidence: 实现 BR-ACCT-DATA-001（Keychain/zeroize/无残留）、BR-ACCT-DATA-002（dev/prod、401 清态）、BR-ACCT-STATE-001（登录/登出/续期/离线宽限）；主链路 CLOUD-AUTH；未新增 RULE/CHAIN/TERM/CONSTRAINT，故无需 generate。

test_impact:
  changed_files: src-tauri/src/acct/token.rs, src-tauri/src/acct/lifecycle.rs, src-tauri/src/acct/commands.rs, src/services/acctService.ts, src/services/acctPortal.ts, src/store/acctStore.ts, src/components/settings/AccountSettingsView.tsx, src/components/settings/SettingsPlaceholders.tsx, src/components/settings/SettingsModal.tsx, src/components/settings/SettingsModal.test.tsx, cloud/dev-gateway/auth.mjs, cloud/dev-gateway/server.mjs, cloud/dev-gateway/subscription.test.mjs
  direct_modules: ACCT, AG, ENT, GW, SYS
  affected_modules: ACCT, AG, AST, CBT, DE, DOC, ED, ENT, GW, KB, PRV, REF, SYS, TPL, WS
  selection: selector 建议 npm test + cargo test + tsc + governance:audit；本次按派单门禁执行定向 ACCT/ENT/IPC/gateway/auth + SettingsModal/AgentUI，并追加全量基线以区分并行回归（见 validation）

validation:
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct::` # passed 17/17（含换号撤销/生命周期编译）
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ent::gateway::` # passed 44/44（TokenVault 回归）
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ipc::system_tests` # passed 13/13
  - `npx vitest run --config cloud/dev-gateway/vitest.config.mjs subscription.test.mjs` # passed 9/9（含 refresh/logout 契约）
  - `npm run test:gateway` # passed 68/68（含 providers/ent_gate/auth-subscription；本轮最终重跑）
  - `npx tsc --noEmit` # passed（0）
  - `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx` # passed 106/106
  - `npm run test:governance` # passed 30/30，findings: []，warnings: []
  - `npm test` # 1338/1346；8 个失败在并行 ED/PRV/AG 用例，SettingsModal/AgentUI 本体通过
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib` # 1045/1048；3 个失败在并行 AG prompt/turn 用例，ACCT/ENT/IPC 通过

stop_conditions:
  - 无

recovery:
  - 无

unresolved_items:
  - 真实签名构建的 Keychain 授权、跨重启恢复、升级/钥匙串锁定时行为未验证；单测仅用 MemorySecretStore，未触碰开发者真实 Keychain。
  - `/auth/refresh` 的 IPC 全链路主动刷新尚未接线：Phase 1 在 `SessionLifecycle` 中完成并测试；由于 `ent/gateway.rs` 冻结，避免刷新轮转后 gateway 内存令牌滞后，主动刷新接入留 Phase 2 解耦。
  - 生产 HTTPS 真实网关、真实用户库/密码校验未联调；dev-gateway 仍为临时脚手架。
  - 全量 `npm test` / `cargo test --lib` 的剩余失败均为并行 ED/AG 用例，不属于本单；`npm run test:gateway` 已 68/68。
  - `.governance/active_scope.json` 指针未由本组改写（避免与并行 ED Scope 冲突）；两个 ACCT Scope 文件已建立，待 SYS 登记/归档。
  - **外部提交观察**：并行 SYS/治理会话在 2026-12-08 08:38:50 创建 `8fcfb232 feat(acct): OS Keychain lifecycle, session renewal and account portal`，已包含本单主要代码/测试。本会话未执行 `git commit`；当前未提交 delta 仅为本报告、Scope 状态与 `lifecycle.rs` 的 Zeroizing 收尾。请 SYS 确认该提交是否走完审阅流程。
