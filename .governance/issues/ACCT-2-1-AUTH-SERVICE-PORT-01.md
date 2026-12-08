# Issue Trace: ACCT-2-1-AUTH-SERVICE-PORT-01

- **Task ID**: `ACCT-2-1-AUTH-SERVICE-PORT-01`
- **Owner**: ACCT 账号与认证客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 用户派单「ACCT Phase 2 Wave 2A」；SYS 仲裁契约要求建立 `crate::acct ← crate::ent ← crate::ag` 单向 DAG；Phase 1 基线 `1b5958df`，ENT Phase 1 `980e4aaf` 已合入。

## 1. 用户可见症状

ACCT 与 ENT 仍互相引用（`acct/commands.rs -> crate::ent::gateway`），不满足 `X-FORBID-003` 无环约束；ACCT 自身没有进程级认证服务，`ensure_session_token` 仍由 ENT 持有，且 Phase 1 的 `SessionLifecycle` 临期刷新尚未接入实际取令牌路径；生产无令牌/刷新 401 的 reauth 行为需要统一。

## 2. 入口点

- `src-tauri/src/acct/commands.rs::{acct_status,acct_login,acct_logout}`
- `src-tauri/src/acct/auth_service.rs`（新增，供 ENT Wave 2B 消费）
- `src-tauri/src/acct/endpoint.rs`（新增，dev/prod 与网关地址边界）
- 现有 `src-tauri/src/ent/gateway.rs::{auth_status,ensure_session_token,login_with_credentials,clear_session_token,logout_session,token_required_error,resolve_gateway_base_url}`（**只读参照，本单不修改**）

## 3. 相关规则

- `BR-ACCT-STATE-001`：登录/登出/sessionExpire 与 SM-SYS-01 一致；reauth 可靠触发；离线不打扰。
- `BR-ACCT-DATA-001`：会话令牌安全持有；不明文落盘/日志；登出/过期无残留。
- `BR-ACCT-DATA-002`：dev/prod 认证边界；prod 无令牌 `ENT_NO_TOKEN`；401 清库不自动重试。
- `X-FORBID-001`：ACCT 不持有 provider 密钥。
- `X-FORBID-003`：模块依赖无环；本单硬验收 `grep -rn "crate::ent" src-tauri/src/acct/` 为 0。

## 4. 相关链路

`CLOUD-AUTH`（登录 → 持有 → 临期续期 → 401/登出回落）；门禁/网关链路只消费令牌，不在本单改写。

## 5. 生产者块

- `BR-ACCT-STATE-001-QUERY-ACCT-CLOUD-AUTH-004`（`acct/commands.rs`）
- `BR-ACCT-STATE-001-RB-ACCT-CLOUD-AUTH-005`、`BR-ACCT-DATA-002-RB-ACCT-CLOUD-AUTH-005`（`acct/commands.rs`）
- `BR-ACCT-STATE-001-EFFECT-ACCT-CLOUD-AUTH-007`、`BR-ACCT-DATA-001-EFFECT-ACCT-CLOUD-AUTH-007`（`acct/commands.rs`）
- 新增 `AuthService` 对 `BR-ACCT-DATA-001`/`BR-ACCT-STATE-001` 的实现，沿用既有规则归属，不新增 RULE。

## 6. 消费者块

- ENT Wave 2B 的 `gateway.rs`（将改为 `crate::acct::auth_service`，本单只提供接口）
- `src-tauri/src/acct/commands.rs` 的 IPC 投影
- `src-tauri/src/ag/**` 经 ENT 间接消费（本单不改）

## 7. 路径上的空规则块

无新增 `rules: []` 块。`endpoint.rs` 为纯环境/URL 边界；`auth_service.rs` 是既有 `BR-ACCT-DATA-001`/`BR-ACCT-STATE-001` 的实现，不独立拥有规则。

## 8. boundary 假设

- `ensure_session_token` 返回会话令牌明文给 ENT 进程内消费，不经 IPC/日志。
- 临期刷新成功回写 `TokenVault` + Keychain；网络/协议瞬时失败保留旧令牌；服务端 401 清内存 + Keychain 并返回 `reauth_required: true`。
- dev 无令牌保留 `dev@binder.local` 便捷登录；prod 无令牌直接 `ENT_NO_TOKEN`。
- `endpoint` 与 `ent/gateway.rs` 生产安全边界逐字一致：prod 强制 `https://`，拒绝 localhost/loopback；dev 仅 `debug_assertions` + `BINDER_DEV_AUTH=1`（或 scoped test fixture）。

## 9. 运行时假设

- `AuthService` 为进程级 `OnceLock` 单真值；内存态由 `Mutex` 保护，刷新由 `tokio::sync::Mutex` 单飞。
- `TokenVault` 默认从 Keychain 恢复；测试通过注入 MemorySecretStore，绝不触碰真实 Keychain。
- `SessionLifecycle` 以临时共享 store 的 TokenVault 执行刷新，成功后回写单真值；刷新期间用 gate 串行化 login/refresh。
- `commands.rs` 不再依赖 `crate::ent`；`acct_logout` 的远程撤销只经 `acct::endpoint` + `AuthClient`。

## 10. 疑似不变量破坏

- 若 `endpoint` 与 ENT 的 dev/prod 判定漂移，会造成 prod 回落 localhost 或 dev 登录泄漏；必须逐字对齐并单测。
- 若刷新网络失败误清 Keychain，破坏 A3 离线宽限；只在 `ReauthRequired` 清态。
- 若 `AuthService` 与 ENT 旧 gateway 暂时双真值，Wave 2B 完成前可能出现登录后 ENT 仍无令牌；这是已知过渡态，需在报告中声明。
- 若测试用默认 Keychain，会污染开发者本机；必须注入 MemorySecretStore。

## 11. 验证计划

- `grep -rn "crate::ent" src-tauri/src/acct/` → 0。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct::` → 全通过、0 warning。
- `npm run test:governance` → 30/30、findings []。
- `npm run governance:audit` → 0 error、BR-ACCT-* owner 完整。
- 新增 endpoint 单测（prod HTTPS/loopback、dev 显式标志）与 auth_service 单测（临期轮转、401 清态、断网保留、登出无残留、dev 自动登录）。
- 未验证：真实签名 Keychain、真实生产 HTTPS 网关、ENT Wave 2B 切换后的跨模块集成（由 SYS 后续补跑）。

## Scope Lock

- 允许修改：`.governance/issues/ACCT-2-1-AUTH-SERVICE-PORT-01.md`、`.governance/scopes/ACCT-2-1-AUTH-SERVICE-PORT-01.json`、`src-tauri/src/acct/**`。
- 禁止修改：`src-tauri/src/ent/**`、`src-tauri/src/ag/**`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src/components/**`、`src/services/**`、`src/store/**`、`.governance/active_scope.json` 及全部治理控制文档。
- 说明：Wave 2A 只提供 ACCT 侧 `SessionPort`/`AuthService`/`endpoint` 并切换 `acct/commands.rs`；ENT 的 273 行拆分由 Wave 2B 执行。

---

## Task Runtime Report — ACCT-2-1-AUTH-SERVICE-PORT-01

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: `.governance/issues/ACCT-2-1-AUTH-SERVICE-PORT-01.md`

changed_files:
  - `src-tauri/src/acct/endpoint.rs` # 新增：dev/prod 边界、prod HTTPS 强校验、scoped test gateway（零 ENT 依赖）
  - `src-tauri/src/acct/auth_service.rs` # 新增：SessionPort trait、进程级 AuthService、主动临期刷新、401/离线分流 + 11 个单测
  - `src-tauri/src/acct/commands.rs` # 改：acct_status/login/logout 全部切到 auth_service/endpoint；移除 crate::ent 引用
  - `src-tauri/src/acct/mod.rs` # 改：注册 endpoint/auth_service
  - `.governance/issues/ACCT-2-1-AUTH-SERVICE-PORT-01.md`
  - `.governance/scopes/ACCT-2-1-AUTH-SERVICE-PORT-01.json`

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: ACCT Phase 1 `1b5958df` 与 ENT Phase 1 `980e4aaf` 已合入；SYS 已仲裁单向 DAG；Wave 2A 只改 ACCT 内部并提供 SessionPort，不触碰 ENT。

mapping_chain:
  status: complete
  evidence: 承接 BR-ACCT-STATE-001（登录/登出/reauth）、BR-ACCT-DATA-001（Keychain/zeroize/无残留）、BR-ACCT-DATA-002（prod/dev/401）；主链路 CLOUD-AUTH；未新增 RULE/CHAIN/TERM/CONSTRAINT；既有 @GOV 块保留。

test_impact:
  changed_files: src-tauri/src/acct/endpoint.rs, src-tauri/src/acct/auth_service.rs, src-tauri/src/acct/commands.rs, src-tauri/src/acct/mod.rs
  direct_modules: ACCT
  affected_modules: ACCT, AG, ENT, SYS
  selection: selector 建议 Rust 全量 + ACCT/AG/ENT/SYS 前端 + governance:audit；本单无 UI/cloud 改动，执行 ACCT 定向测试 + ENT/IPC 回归 + 治理审计

validation:
  - `grep -rn "crate::ent" src-tauri/src/acct/` # 0 命中（命令 exit 1；仅注释中的 ENT 文字已去除）
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct::` # passed 28/28，0 warning
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ent::gateway::` # passed 44/44（回归）
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ipc::system_tests` # passed 13/13（命令注册回归）
  - `npm run test:governance` # passed 35/35，findings: []，warnings: []（当前仓库用例数已由并行 GOV 改动从 30 增至 35；按实际输出交付）
  - `npm run governance:audit` # exit 0，governance_findings: []，scope_lock_findings: []；仅 WORKTREE_CHANGE_UNSCOPED / TERM_ORPHAN warning，无 error；ACCT code block owner/ADUS 引用通过
  - `npm run test:plan -- --files ...` # status passed；direct ACCT；affected ACCT/AG/ENT/SYS
  - 未运行：`npm test` / `cargo test --lib` 全量；本单改动仅 ACCT Rust，已用 ACCT/ENT/IPC 定向回归覆盖；全量仍受并行 AG/ENT 在飞影响

stop_conditions:
  - 无

recovery:
  - 无

unresolved_items:
  - **过渡双真值窗口**：ENT Wave 2B 尚未改 `gateway.rs`，ACCT 命令已走新 `AuthService`，ENT 旧 gateway 仍持有自己的 TokenVault；Wave 2B 完成前，acct_login 后的 ENT AI 调用可能仍看不到新令牌。SYS 已确认 Wave 2B 紧随本单。
  - 真实签名构建的 Keychain 授权/重启、真实生产 HTTPS 网关、ENT Wave 2B 跨模块集成未在本单真机验证。
  - 主动刷新测试使用 scoped localhost stub；真实 `/auth/refresh` 服务端轮转/撤销的跨进程行为由 SYS 的跨模块集成补跑。
  - `.governance/active_scope.json` 未改写（用户明确禁止 + 并行 Scope 冲突）；本 Scope 文件已 READY，待 SYS 登记/归档。
  - `npm run test:governance` 当前为 35/35 而非派单写的 30/30：并行 GOV 组已扩充治理自测；本单未修改测试治理脚本。
