# Issue Trace: ENT-2-1-DECOUPLE-SPLIT-GATEWAY-01

- **Task ID**: `ENT-2-1-DECOUPLE-SPLIT-GATEWAY-01`
- **Owner**: ENT 订阅门控 / BYOK / AI 网关客户端组
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 Wave 2B 派单；ACCT Wave 2A `d37da171`（`auth_service` / `endpoint`）；首轮审计拆分蓝图
- **Upstream**: `ACCT-2-1` 已提供 `crate::acct::auth_service`（`SessionPort` + 进程级 `AuthService`）与 `crate::acct::endpoint`；本单不修改 `acct/**`、`ag/**`、`src/**`、`Cargo.*`

## 1. 用户可见症状 / 工程问题

1. `ent/gateway.rs` 5,602 行，认证状态（`TOKEN_VAULT`/`SESSION_*`/登录/登出）寄生在 ENT，形成 `acct -> ent -> acct` 循环依赖（X-FORBID-003 风险）。
2. `resolve_gateway_base_url` / `dev_auth_enabled` / `shared_session_cache_enabled` 在 ENT 重复实现，与 ACCT 端点边界漂移。
3. 单文件混合 client、gate、SSE、stream、assist、catalog、web、trace 与 2,000 行测试，无法按职责评审/并行演进。
4. `runtime_build_id` 依赖 `include_str!("gateway.rs")` 与 `../ag/*`，拆目录后路径会失效。

## 2. 入口点

- `src-tauri/src/ent/gateway.rs`（旧单体，拆分后删除）
- `src-tauri/src/ent/gateway/{mod,client,gate,sse,stream,assist,catalog,web,trace,tests,prod_auth_tests}.rs`
- `src-tauri/src/ent/{byok,commands,telemetry}.rs`（仅改为消费 ACCT 端口）
- `crate::acct::auth_service` / `crate::acct::endpoint`（只读消费）

## 3. 相关规则 / 链路

- `BR-ENT-STATE-001` / `BR-SYS-STATE-002`：流式三终态与取消。
- `BR-ENT-VERIFY-001`（X-SEQ-001）：`/gate/check` 服务端裁决，无本地假通过。
- `BR-ENT-DATA-001`（X-FORBID-001）：BYOK 零残留、不直连 provider。
- `BR-ENT-DATA-002`（X-FORBID-002）：订阅只读、`byok_allowed` 服务端真值。
- `BR-AG-DATA-019` / `BR-AG-DATA-015` / `BR-AG-OBS-002/003`：目录、Web 代理、遥测。
- 目标依赖 DAG：`crate::acct ← crate::ent ← crate::ag`。

## 4. 生产者 / 消费者块

- 生产者：原 `gateway.rs` 14 个 `@GOV` 块原样迁入 `gate/stream/sse/catalog/web` 对应模块。
- 消费者：`ag/vision_observer.rs`、`ag/web_research.rs`、`ag/verification.rs`、`ent/byok.rs`、`ent/commands.rs`、`ent/telemetry.rs`、`lib.rs` 命令注册。
- 新增 `client.rs`/`trace.rs` 等仅承接既有块，不新增规则。

## 5. 路径上的空规则块

无新增 `rules: []` 块；拆分是物理移动，规则/边界语义不变。

## 6. boundary 假设

- `in=SessionToken | out=AuthorizedGatewayRequest`：全部经 `acct::auth_service`；ENT 不再持有令牌静态。
- `in=GatewayByteStream | out=RoundOutcome/SSE events`：SSE/stream 行为与签名不变。
- `in=PresetCatalogRequest | out=Catalog`：Bearer/refresh/空 200 语义不变。
- `in=BuildIdentity | out=sha256`：`include_str!` 改为新模块列表 + `../../ag/*`。

## 7. 运行时假设

- `acct::auth_service::ensure_session_token` 在 test scoped gateway 下仍可自动登录；`with_test_gateway` 等测试能力由 `acct::endpoint` 提供。
- 向后兼容 re-export 保留 `ensure_session_token` / `clear_session_token` / `auth_status` / `login_with_credentials` / `logout_session` / `token_required_error` / `resolve_gateway_base_url` / `dev_auth_enabled`。
- `prod_auth_tests` 中纯 ACCT 重复测试删除，保留网关/请求头/401 联动/目录/流式测试。

## 8. 疑似不变量破坏

- 若拆模块后 `@GOV` 块丢失或重复，治理 audit 失败。
- 若 `include_str!` 路径未同步为 `../../ag/*`，编译失败或 build id 漂移。
- 若 ACCT 端口切换改变 401/reauth 行为，AG gate 终态回归。
- 若 re-export 缺失，`ag/attachments.rs` 等外部调用方编译失败。

## 9. 验证计划

1. `grep -rn "crate::ent" src-tauri/src/acct/` → 0。
2. `cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct:: ent::byok:: ent::commands:: ent::gateway:: ent::telemetry:: ent::usage::` → 全过、0 warning。
3. `cargo check --manifest-path src-tauri/Cargo.toml --lib`。
4. `npm run test:governance` → 35/35、findings []。
5. `npm run governance:audit` → ENT 0 `OWNER_MISSING` / 0 `CODE_BLOCK_ID_DUPLICATE`。
6. 未验证：真实网关联调、并发压力、内存取证（与拆分无直接关系）。

## Scope Lock

- 允许修改：`.governance/issues/ENT-2-1-DECOUPLE-SPLIT-GATEWAY-01.md`、`.governance/scopes/ENT-2-1-DECOUPLE-SPLIT-GATEWAY-01.json`、`src-tauri/src/ent/**`。
- 禁止修改：`src-tauri/src/acct/**`、`src-tauri/src/ag/**`、`src/**`、`Cargo.toml`、`Cargo.lock`、`docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/active_scope.json`。
- 说明：本单不 commit；等 SYS 复核。
