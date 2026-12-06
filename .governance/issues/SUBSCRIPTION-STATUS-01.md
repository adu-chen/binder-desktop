---
文档编号：SUBSCRIPTION-STATUS-01
文档状态：A
负责模块：ENT（订阅门控）+ GW（dev-gateway 只读端点）
文档职责：S1b——服务端 GET /subscription/status 只读快照 + 客户端 ent.subscription_status；解除 A-ENT-I-P-01 blocked
上游约束：ADU.md、ADP.md、A-ENT-M-T-01（§3.1/§4）、A-ENT-I-P-01（§4）、BR-ENT-DATA-002、X-FORBID-002
直接承接：2026-12-05 人类《S1b：服务端只读订阅状态端点 + 客户端 ent.subscription_status》指令
使用边界：不改 src/ 前端、不碰并行未提交的 ag/action_providers；快照仅展示不缓存、不参与门禁
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — SUBSCRIPTION-STATUS-01

## 1. 用户可见症状

S1a 后客户端可登录并持有令牌，但设置中心“订阅与配额”没有任何真实数据源：服务端无只读订阅/用量端点，`ent.subscription_status` 只能 blocked。

## 2. 入口点

`cloud/dev-gateway/server.mjs`（`GET /subscription/status`）、`cloud/dev-gateway/subscription.mjs`、`src-tauri/src/ent/commands.rs`（`ent_subscription_status`）、`src-tauri/src/lib.rs`。

## 3. 相关规则

`BR-ENT-DATA-002`（只读展示、不缓存、不参与门禁）、`X-FORBID-002`（不缓存放行结论）、`BR-ACCT-STATE-001`/`BR-ACCT-DATA-001`（401 清库）。

## 4. 相关链路

`CLOUD-GATE`、`CLOUD-AUTH`；不新增链路。

## 5. 生产者块

`subscriptionSnapshot`（服务端）、`ent_subscription_status` + `project_subscription_snapshot`（客户端）。

## 6. 消费者块

后续 S2 `acctStore`/设置中心订阅页；当前仅命令面。

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- 服务端复用 `lic.evaluate` + `usage.countToday/countThisMonth`；Bearer 或 `?token=` 会话令牌；无效/缺失 401 + `reauth_required`。
- 客户端白名单投影 `plan/subscription_status/byok_allowed/daily/monthly/generated_at`，未知字段不透出、不落盘。
- 401 → 清 TokenVault + 转 Unauthenticated + `ENT_NO_TOKEN`，不自动重试。

## 9. 运行时假设

- dev-gateway 由 `GW_PORT`/`GW_DATA_DIR` 隔离；`GW_DAILY_QUOTA`/`GW_MONTHLY_QUOTA` 决定额度快照。
- Tauri 命令实现名 `ent_subscription_status`。

## 10. 疑似不变量破坏

- 端点必须只读，不得写 usage/sessions；不得返回令牌明文。
- 客户端不得把快照写入缓存/本地配置，也不得用于放行模型调用。

## 11. 验证计划

`npm run test:gateway`（200/401/查询令牌/无泄漏）；Rust `ent::` 与 `acct` 单测（投影白名单、缺字段拒绝、401 清库、prod 无令牌）；`governance:generate` + `audit` 0 findings。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类 S1b 指令）
- 允许：`cloud/dev-gateway/server.mjs`、`subscription.mjs`（新增）、`usage.mjs`、`vitest.config.mjs`、`subscription.test.mjs`（新增）、`src-tauri/src/ent/commands.rs`、`src-tauri/src/lib.rs`、`docs/01_modules/ENT/**`、`.governance/issues/SUBSCRIPTION-STATUS-01.md`、`.governance/active_scope.json`、ADUS（生成）
- 禁止：`src/**`、`src-tauri/src/ag/**`、`cloud/dev-gateway/admin_*`、治理控制文档

---

## Task Runtime Report — SUBSCRIPTION-STATUS-01（S1b）

### 0. final_state

`READY`（S1b 范围内）。`GET /subscription/status` 与 `ent_subscription_status` 已联通；A-ENT-I-P-01 的 blocked 已解除；审计 0 findings。

### 1. changed_files

- `cloud/dev-gateway/subscription.mjs`（新增）：`subscriptionSnapshot(userId)`，复用 `lic.evaluate` + usage 计数，只读。
- `cloud/dev-gateway/usage.mjs`：新增 `countThisMonth`。
- `cloud/dev-gateway/server.mjs`：新增 `GET /subscription/status`（Bearer 或 `?token=`；缺失/无效 401 + `reauth_required`；`Cache-Control: no-store`）。
- `cloud/dev-gateway/subscription.test.mjs`（新增）+ `vitest.config.mjs`：200/401/查询令牌/无令牌泄漏契约测试。
- `src-tauri/src/ent/commands.rs`：新增 `ent_subscription_status` + 白名单投影 `project_subscription_snapshot` + 2 个单测。
- `src-tauri/src/lib.rs`：注册 Tauri command。
- `docs/01_modules/ENT/A-ENT-I-P-01_订阅门控接口协议.md`：解除 blocked，明确字段/鉴权/错误。
- `docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md`：§3.1 更新为真实端点，保留只读/不缓存/不参与门禁约束。
- `.governance/issues/SUBSCRIPTION-STATUS-01.md`、`.governance/active_scope.json`、ADUS（生成）。

### 2. validation

- `npm run test:gateway` # passed：44/44（subscription 4 + providers 40）
- `cargo test --lib "ent::"` # passed：46/46
- `cargo test --lib "acct"` # passed：5/5
- `cargo check --manifest-path src-tauri/Cargo.toml` # passed
- `governance:generate` # passed（750 @GOV / 139 规则 / 264 REQ_MAP / 203 测试资产 / 2016 用例）
- `governance:audit` # passed（0 findings / 0 failed checks）

### 3. 诚实声明

- 本轮只改 `cloud/dev-gateway`（dev 网关）与 Rust 客户端，不改 `src/` 前端；S2 才能看到界面。
- 生产网关需按同一契约实现 `/subscription/status`（本轮 Scope 外）。
- 月额度 `GW_MONTHLY_QUOTA` 默认 100000，日额度沿用 `GW_DAILY_QUOTA`/管理员覆盖；快照不含任何令牌/密钥。
- `?token=` 查询参数按任务要求支持；生产网关应要求 HTTPS 并避免将令牌写入访问日志。
- 未跑全量前端/Rust 回归（改动限于上述路径，定向与治理门禁已过）。

### 4. unresolved_items

- 生产网关 `/subscription/status` 契约尚未落地。
- 前端设置中心“订阅与配额”界面与 acctStore 投影留 S2。
- `?token=` 查询参数在生产日志中的脱敏要求需在网关侧另行落实。
