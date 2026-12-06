---
文档编号：PROD-AUTH-CUTOVER-01
文档状态：A
负责模块：ACCT（会话/令牌）+ ENT（网关客户端）
文档职责：S1a——dev/prod 认证边界、TokenVault 归口、401 清库不重试、acct.status/login/logout
上游约束：ADU.md、ADP.md、A-ACCT-M-T-01（§3.1）、A-ACCT-I-P-01、A-ENT-M-T-01（§3.1）、A-ENT-I-P-01
直接承接：2026-12-05 人类《客户端生产网关与真实登录切轨 · S1a》指令
使用边界：不改 cloud/dev-gateway、不改 src/ 前端；ent.subscription_status 仅文档标记 blocked（S1b）
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — PROD-AUTH-CUTOVER-01

## 1. 用户可见症状

生产构建在无令牌时仍会自动 `dev@binder.local` 登录；网关地址缺失时静默回落 localhost；令牌放在裸静态变量且 401 后自动重试，生产边界不可信。

## 2. 入口点

`src-tauri/src/ent/gateway.rs`（`gw_base_url` / `ensure_session_token` / `clear_session_token` / 401 分支）、`src-tauri/src/acct/{token,session}.rs`、`src-tauri/src/lib.rs`。

## 3. 相关规则

`BR-ACCT-STATE-001`、`BR-ACCT-DATA-001`、新增 `BR-ACCT-DATA-002`、`BR-ENT-DATA-002`、`BR-SYS-OBS-001`。

## 4. 相关链路

`CLOUD-AUTH`、`CLOUD-GATE`、`CLOUD-INVOKE`；不新增链路。

## 5. 生产者块

`acct::token::TokenVault`、`acct::session::must_clear_token`、gateway 边界/清库函数、acct 命令。

## 6. 消费者块

gateway 全部请求路径、`acct.status/login/logout`、后续 S2 `acctStore`。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- prod = Release 或 Debug 未设置 `BINDER_DEV_AUTH=1`；dev = Debug + 显式开关（测试 scoped 网关视为 dev）。
- prod 必须显式 `BINDER_GW_URL` HTTPS 且非 localhost；缺失/非法 `ENT_GW_INSECURE`。
- prod 无令牌 → `ENT_NO_TOKEN` + `reauth_required=true`；dev 才允许 dev@ 登录。
- 401/reauth_required → 清 TokenVault + Unauthenticated，不自动重试。

## 9. 运行时假设

- TokenVault 进程级持有；令牌不进 IPC/日志/明文配置。
- `acct.login` 向 `/auth/login` 提交 email/password；`acct.logout` 清令牌与账号投影。

## 10. 疑似不变量破坏

- 移除自动重试后，原依赖“401 自动恢复”的测试需改为断言 reauth_required。
- `gw_base_url` 改为可失败校验后，所有调用点必须传播错误，不得回落 localhost。

## 11. 验证计划

Rust 单测：dev/prod 判定、prod URL 拒绝 http/localhost、无令牌错误形状、401 清库无残留、登出无残留、dev 开关兼容；`cargo test --lib ent` / `acct`；`governance:generate` + `audit` 0 findings。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类 S1a 指令；同日《补齐未登记项与计划表状态同步》确认把 `src-tauri/src/ent/byok.rs` 补入允许范围）
- 允许：`src-tauri/src/ent/gateway.rs`、`src-tauri/src/ent/byok.rs`、`src-tauri/src/acct/{token.rs,session.rs,commands.rs,mod.rs}`、`src-tauri/src/lib.rs`、四份 ACCT/ENT 文档、`.governance/issues/PROD-AUTH-CUTOVER-01.md`、`.governance/active_scope.json`、ADUS（生成）
- 禁止：`cloud/dev-gateway/**`、`src/**`、`src-tauri/src/ag/**`、`doc/**`、治理控制文档

---

## Task Runtime Report — PROD-AUTH-CUTOVER-01（S1a）

### 0. final_state

`READY`（S1a 范围内）。dev/prod 认证边界、TokenVault 归口、401 清库不重试、`acct.status/login/logout` 已落地；`ent.subscription_status` 按裁决仅文档标记 blocked（S1b）。

### 1. changed_files

- `src-tauri/src/ent/gateway.rs`：`dev_auth_allowed/dev_auth_enabled`、`resolve_gateway_base_url` + `validate_prod_gateway_url`、TokenVault/会话态/账号投影、`login_with_credentials`、`clear_session_token`/`logout_session`、`auth_status`；移除 `static SESSION_TOKEN` 与 401 自动重试；全部请求路径改走可失败 URL 解析。
- `src-tauri/src/ent/byok.rs`：4 处 URL 改用 `resolve_gateway_base_url()?`。
- `src-tauri/src/acct/token.rs`：新增只读 `peek()`（不复制明文到 IPC/日志）。
- `src-tauri/src/acct/commands.rs`（新增）：`acct_status` / `acct_login` / `acct_logout`。
- `src-tauri/src/acct/mod.rs`、`src-tauri/src/lib.rs`：模块导出与 Tauri handler 注册。
- 四份设计文档：ACCT-M-T §3.1 + `BR-ACCT-DATA-002`、ACCT-I-P 命令面、ENT-M-T §3.1、ENT-I-P 命名/blocked。
- `.governance/issues/PROD-AUTH-CUTOVER-01.md`、`.governance/active_scope.json`、ADUS（生成）。

### 2. validation

- `cargo check --manifest-path src-tauri/Cargo.toml` # passed（主工作区）
- `governance:generate` # passed（749 @GOV / 139 规则 / 264 REQ_MAP / 201 测试资产 / 2010 用例）
- `governance:audit` # passed（0 findings / 0 failed checks）
- Rust 单测（在 HEAD 干净 worktree + S1a 文件副本中执行，因主工作区 test 构建被并行 AG 改动破坏）：
  - `prod_auth_tests` 5/5（prod URL 拒 http/localhost、dev 边界、401 清库、登出无残留、脱敏）
  - `ent::gateway` 33/33
  - `acct` 5/5
  - `ent::byok` 3/3
- 未跑前端（本轮不改 `src/`）；未跑全量 Rust（见 §3）。

### 3. 阻断与诚实声明

- 主工作区 `cargo test` 当前无法编译：并行未提交的 `src-tauri/src/ag/action_providers/mod.rs` 调用不存在的 `ActionRegistryHub::invoke_s1_for_test`（`action_engine/registry.rs` 未修改）。该问题不在 S1a Scope，未修。
- 为跑通 S1a 单测，用 `git worktree add /tmp/binder-s1a HEAD` + 复制 S1a 文件/`map` 模块/`resources/geo`/`Cargo.toml` 后执行；测试通过后已删除 worktree。
- 过程中发现 **HEAD `32a9e8c2` 不能独立构建**：其 `lib.rs` 引用了未提交的 `src-tauri/src/map` 模块（上批提交把 lib.rs 一并纳入，但 map 源码未提交）。需后续把 map 相关未提交文件纳入提交，或修正该提交；不属于 S1a 范围。
- `gw_base_url()` 仅保留为 `#[cfg(test)]` 测试夹具；生产/请求路径统一 `resolve_gateway_base_url()`。
- `acct.status/login/logout` 的 Tauri 实现名为 `acct_status`/`acct_login`/`acct_logout`（Tauri 命令标识符不允许点号），文档已标注。

### 4. unresolved_items

- `ent.subscription_status`：blocked，待 S1b 服务端 `/subscription/status`。
- 主工作区 Rust test 构建被并行 AG 改动阻断；HEAD 提交缺少 `map` 模块导致不可独立构建。
- 全量 Rust/前端回归未在本轮执行。
