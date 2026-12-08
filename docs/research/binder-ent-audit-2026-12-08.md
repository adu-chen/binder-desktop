# Binder ENT 全栈对抗式只读审计报告

- 日期：2026-12-08（America/Mexico_City）
- 分支 / HEAD：`feat/ag-action-engine-v2` / `b1a5e51c`
- 审计范围：`src-tauri/src/ent/{mod,gateway,byok,commands,telemetry,usage}.rs`、`src/services/entService.ts`、`src/components/ag/ModelConfig.tsx`、`src/components/ag/ByokSetupCard.tsx`、`src/components/settings/SettingsPlaceholders.tsx::BillingSettingsView`、`src/store/acctStore.ts`、`src/components/ag/AgentPanel.tsx`、`cloud/dev-gateway/*`、ENT/SYS/云网关设计真源、治理注册表。
- 方法：逐文件精读 + 全仓静态扫描 + 实跑测试 + 契约逐字段对照 + 行号定位。所有结论附 `file:line` 或实跑输出；推断处显式标注。
- 仓库改动：**本审计未修改、创建、删除任何仓库文件，未执行 `git commit`**。报告只写入 `/tmp/ent-audit/`。审计期间工作树存在其他并行组的未提交改动（33 项），ENT 归属路径零改动（见 §10）。

---

## 0. 裁决摘要（一页纸）

### 0.1 总体结论

ENT 的**主门禁链路在真实生产调用路径上是闭环的**：AG 回合在每轮模型调用前经 `check_gate_detailed()` 提交 `/gate/check`，网关在 `/invoke/stream` 入口再次 `checkGate()`，客户端无 provider SDK、无直连 URL、无门禁通过缓存。三条商业化红线未发现“可直接绕过”的实现级违规。

但 ENT **尚不具备生产放行条件**：0 个 P0（按本报告 P0 定义），12 个 P1。最严重的不是“绕过”，而是**拒绝语义在传输层被压扁**：`/invoke/stream` 用 HTTP 429 表达“暂停/无订阅/额度耗尽”，客户端只识别响应体字符串 `quota_exceeded`，其余 429 被当成可重试限流并自动重试，且不触发门禁横幅；用户看不到“为什么被拒”，也看不到一键升级入口。

### 0.2 六大子域 L0–L3 评级

评级口径（本报告自定义，后文同）：

- **L3**：生产级。主链路闭环，错误/并发/安全/降级/契约均有自动化验证，无已知高危缺口。
- **L2**：基本闭环。主链路可用且有测试，存在非阻断缺陷或未覆盖边界。
- **L1**：骨架/部分闭环。有可编译实现或单点验证，但关键语义、闭环或安全要求不成立。
- **L0**：空壳/不可用/仅有注释。

| 子域 | 等级 | 客观依据（摘要） | 主要缺口 |
|---|---|---|---|
| 订阅门禁（Gate） | **L2** | 每轮 AG 调用前 `check_gate_detailed()`；网关二次裁决；48 个 ENT 测试全过；无通过缓存 | 拒绝原因被压扁；429 硬拒被重试；`stream_round*` 无门禁能力令牌；BYOK 上送不走门禁 |
| 流式网关（SSE） | **L2** | 严格 SSE 解析；取消经 `Abortable` 断流；完成/中断/错误三终态；超时/空闲双预算；SSE 非法帧 fail-closed | 非 2xx 响应体原样进 UI；402/403 未分类；`stop_reason` 白名单与上游枚举可能漂移 |
| BYOK | **L1** | 密钥仅经网关；不回显/不落盘/不写日志；上传/列表/删除/探活命令齐全 | `zeroize` 非真实清零且早退路径漏清；门禁检查函数是死代码；无订阅/`byok_allowed` 门控；设置页无连通性测试 |
| 模型目录 | **L2** | 内存缓存 + 本地快照 + 只补缺失合并；回合冷启动预热；四类能力槽位 3/4 被消费 | `/models` 无 Bearer 导致 BYOK-only 用户空目录；空 200 清空内存缓存但保留旧快照；无效条目静默丢弃 |
| 订阅展示 | **L1** | 只读投影、白名单字段、缺字段硬错、不落 localStorage；无假额度 | 无手动刷新；错误文案原始；门户按钮仅在快照成功时出现；门禁横幅不能一键跳门户；URL 硬编码 |
| 遥测 | **L1** | 默认 `false`；白名单字段；失败静默；有 3 个单测 | 发射器零调用方（功能是死的）；脱敏挡不住邮箱/相对路径/复合键；命令对前端开放任意 meta |

**ENT 综合：L1+（门禁/流式 L2，BYOK/订阅展示/遥测 L1）。**

### 0.3 三红线专项裁决

| 约束 | 裁决 | 核心证据 | 说明 |
|---|---|---|---|
| `X-SEQ-001` 先门禁后调用 | **PASS（有条件）** | `ag/core/engine.rs:231`、`ag/turn_runtime.rs:2341`、`ag/assist_runtime.rs:260`、`cloud/dev-gateway/server.mjs:396` | 生产模型调用均先过 Gate；网关再裁决。条件：ENT 的 `stream_round*` 本身不携带门禁证明，依赖调用方纪律；同一轮重试不重新 `/gate/check`，靠网关每次入口重查兜底 |
| `X-FORBID-001` 客户端零密钥/零直连 | **PARTIAL** | 无 provider SDK/URL（扫描 0 命中）；密钥唯一出口 `ent/byok.rs:75` | 无持久化、无回显、无日志；但 `zeroize` 非真清零，`pooled_gateway_client()?` 早退路径漏清，JSON/reqwest 各有一份明文拷贝；“零残留”不成立 |
| `X-FORBID-002` 不缓存通过结论 | **PASS** | `gateway.rs:746-816` 每次请求；前端无 localStorage 订阅/通过缓存；`acctStore.ts:147-188` 只存内存且 reauth 即清 | 未发现本地假通过、缓存 GatePassed 或订阅落盘；模型目录快照只存公开元数据，不参与门禁 |
| `DESKTOP_INLINE_PAYMENT=false` | **PASS** | `ent/usage.rs:31`；前端 `checkout|redeem|payment|invoice` 0 命中；账单页无按钮 | 仅官网门户跳转，无支付/下单/兑换逻辑 |
| Strict Opt-in 遥测 | **PARTIAL** | 默认 `false`（`telemetry.rs:21`）；但脱敏缺口 + 发射器死代码 | 默认关闭成立；“绝不上报邮箱/文档名/路径”尚无代码保证 |

### 0.4 缺陷总账

- **P0：0**（未发现红线级绕过、未授权模型调用、密钥落盘/回显/日志泄漏、支付内置）。
- **P1：12**（拒绝语义、BYOK 零残留/门控、订阅展示、目录降级、遥测合规、ACCT 边界等）。
- **P2：18**（错误码/枚举、超时/重试细节、快照一致性、文案/治理/契约漂移等）。

> 定级口径：P0 = 红线级/未授权调用/密钥泄漏/数据丢失；P1 = 商业化关键路径不可用或存在潜在红线风险；P2 = 健壮性、可维护性、文案与治理债务。按此口径，429 硬拒重试、BYOK 内存残留虽严重，但未达到 P0 的“已发生泄漏/已绕过”事实。

---

## 1. 八大审计问题逐项实证

### Q1. 商业化三红线硬审计

#### 1.1 是否存在绕过 `/gate/check` 直发模型请求的路径？

**静态扫描结果：未发现。**

实跑命令与结果（均为只读）：

```text
$ grep -rnE 'https?://[a-zA-Z0-9.-]*(openai|anthropic|deepseek|googleapis|generativelanguage|api\.|gateway\.ai)' src-tauri/src src --include=*.rs --include=*.ts --include=*.tsx | grep -v 'binder.dev'
（0 行）

$ grep -nE '"(openai|@anthropic-ai|@google/generative-ai|ai|langchain|ollama)' package.json
（0 行）

$ grep -nE 'openai|anthropic|gemini|async-openai' src-tauri/Cargo.toml
（0 行）

$ grep -rn 'stream_round_with_session_and_budget\|stream_round_with_options\|stream_round_with_session(' src-tauri/src --include=*.rs | grep -v 'ent/gateway.rs'
src-tauri/src/ag/turn_core_adapter.rs:153
```

- 生产代码中唯一调用 `stream_round_with_options` 的位置是 `src-tauri/src/ag/turn_core_adapter.rs:153`（`AiGatewayLlmAdapter`，六边形 `LlmPort`）。
- 该调用上游是 `ag/core/engine.rs` 的回合循环：`engine.rs:231` 先 `gate.check_gate(round_index + 1)`，`Passed` 后才进入 LLM 请求；压缩路径同样先门禁（`engine.rs:153-158`）。
- 旧工具循环路径 `turn_runtime.rs:2341` 先 `gate_adapter.check_gate(...)`，再由 `run_provider_round_with_gate` 调 LLM；辅助路径 `assist_runtime.rs:260` 先 `ent::gateway::check_gate()`，`assist_runtime.rs:315` 再 `ensure_gate_passed`。
- 网关侧 `/invoke/stream` 在解析请求体后、选 provider 密钥前再次 `checkGate(...)`：`cloud/dev-gateway/server.mjs:396-407`；不通过直接 401/429，不会进入 `streamProvider`（`server.mjs:479-503`）。
- 前端没有任何 `fetch` 直连网关：`src/` 的 `fetch(` 仅用于资源/渲染路径；所有 ENT 命令经 Tauri `invoke`（`entService.ts:22-33`、`agAssistService.ts:8-16`）。

**残余架构风险（不是已发生的绕过）：**

1. `stream_round_with_options` 的签名没有 `GateOutcome`/GateGrant 参数，门禁是“调用方必须先做”的约定，不是类型系统或运行时守卫。任何人新增调用点都可以直接发流；当前仅一个调用点且已被门禁包裹。
2. `ag/core/engine.rs` 的 `gate` 是 `Option`，默认 `gate: None`（`engine.rs:106`）；生产装配必须显式 `with_gate`。我未找到生产路径传 `None`，但这是可被未来装配错误触发的旁路面。
3. 同一轮内的重试循环在门禁之后不再次调用 `GatePort`；网关每次 `/invoke/stream` 都重查，故服务端仍兜底。若未来网关去掉入口复检，重试将成为门禁缺口。

#### 1.2 BYOK 上送后是否真实 `zeroize`？

**结论：不成立（P1-02）。**

- `ent/byok.rs:46-54` 的 `zeroize` 是手工 `unsafe as_bytes_mut()` 覆写 + `String::clear()`；项目 **没有引入 `zeroize` crate**（`grep -n 'zeroize' src-tauri/Cargo.toml src-tauri/Cargo.lock` 无命中）。编译器/分配器不保证清零不可被优化，且 `String::clear()` 保留容量。
- `ent/byok.rs:65-99` 的真实上送路径：
  - `:67-73` `ensure_session_token()` 失败时清零 key（正确）；
  - `:75` 构造 `serde_json::json!({ "provider": provider, "api_key": &key })`，**body 里有一份完整明文拷贝**；
  - `:76` `pooled_gateway_client()?` 若返回 `Err`，函数在 `:82` 清零之前提前返回；此时 `key` 与 `body` 都未清零，直接 drop；
  - `:82` 仅清零 `key`；`:83` `drop(body)` 注释明确写“body 含一份明文拷贝，随作用域 drop（dev best-effort；正式版用安全内存类型最小化拷贝）”——即作者自己承认未清零；
  - `.json(&body)` 还会在 reqwest 内部再序列化一份请求体，随请求释放，未清零。
- `upload_byok(gate, key)`（`byok.rs:27-43`）确实在拒绝/成功路径清零，但它是**死代码**：生产命令 `byok_upload` 调的是 `upload_to_gateway`（`commands.rs:8-13`），全仓只有测试调用 `upload_byok`（`byok.rs:222,232`）。
- `SessionToken` 同样没有 `Drop` 清零；`TokenVault::clear()` 只是 `self.held = None`（`acct/token.rs:73-75`），文档称“无残留”但内存未覆写。属 ACCT 边界（P2-10）。

**日志/Debug 泄漏核查：**

- `SessionToken` 的 `Debug` 显式脱敏：`acct/token.rs:24-28` 输出 `SessionToken(***)`。
- `TokenVault` 派生 `Debug`，内部 `Option<SessionToken>` 仍走脱敏实现（`acct/token.rs:31-34`）。
- `GateCheckBody` 只有 `verdict/reason/reauth_required`，不含 token（`gateway.rs:715-720`）。
- ENT 无 `tracing::` 调用；`eprintln!` 仅在流 HTTP 错误/不可达时打印 URL、status、content-type、响应体前 300 字符（`gateway.rs:1781,1879-1881`）。BYOK 路径没有日志。
- 未发现 BYOK key 或 SessionToken 被写入 `dev_log`/`tracing`/错误消息。`upload_to_gateway` 的错误消息只含 status/URL（`byok.rs:87-97`）。
- `dev_log` 的 `BINDER_MODEL_IO_AUDIT` 在 debug + 显式开关下写明文 prompt/输出，文件 0600（`ag/dev_log.rs:424-429`），属本地显式调试，不是遥测/常开日志；但它是“文档正文落盘”的隐私面，P2-17。

#### 1.3 `ent_subscription_status` / `BillingSettingsView` 是否存在本地缓存、假额度、429→reauth 误判？

- **本地缓存：无。** 后端每次请求 `GET /subscription/status`（`commands.rs:58-104`）；前端 `acctStore` 只在模块内存保存快照（`acctStore.ts:45-55,147-168`），无 `localStorage/sessionStorage/indexedDB`（grep 只在注释中出现）；`markReauthRequired()` 清空订阅（`acctStore.ts:178-188`）。
- **假额度：无。** 缺 `plan/subscription_status/byok_allowed/daily.used/daily.limit/monthly.used/monthly.limit/generated_at` 任一字段即 `ENT_SUBSCRIPTION_BAD_RESPONSE`，不会补 0（`commands.rs:110-157`；测试 `commands.rs:213-225`）。前端无默认配额，`INITIAL.subscription = null`（`acctStore.ts:40`）。
- **429→reauth 误判：未发现。** 后端仅在 401 清 token 并返回 `reauth_required=true`（`commands.rs:78-86`）；429 返回 `ENT_SUBSCRIPTION_HTTP_ERROR`，`retriable=true`、`reauth=false`（`commands.rs:87-94`）。`normalize_gateway_http_error` 也只在 401 置 reauth（`gateway.rs:699-713`）。
- **但存在 429 的另一类误判：** `/invoke/stream` 对“暂停/无订阅”也返回 429（`server.mjs:399`），客户端只把响应体中含 `quota_exceeded` 的 429 映射为 `AG_QUOTA_EXCEEDED`，其余 429 变成 `AG_GW_HTTP_429` 且 `retriable=true`（`gateway.rs:1891-1900`、`:710`），随后被 `is_transient_http_retryable("AG_GW_HTTP_429")` 判为可重试（`ag/core/resilience.rs:25-33`）。这是 P1-01，不是 reauth 误判。

**Q1 结论：** 无直连/绕过；无密钥落盘/回显/日志；无通过缓存；但“零残留”不成立，BYOK 上送不走门禁，429 硬拒语义丢失。

---

### Q2. 5,317 行 `gateway.rs` 架构体检

#### 2.1 真实行数分布（`wc -l` + 边界精读）

`wc -l`：`gateway.rs 5317`；ENT 六文件合计 `6322`（byok 246、commands 226、mod 20、telemetry 425、usage 88）。

| 职责段 | 行范围 | 行数 | 占比 |
|---|---:|---:|---:|
| 状态机 / 错误分类 / 统一错误 | 1–250 | 250 | 4.7% |
| 配置、dev/prod URL、deadline、测试钩子 | 251–440 | 190 | 3.6% |
| 会话/账号投影（静态表） | 441–520 | 80 | 1.5% |
| HTTP 连接池 + 认证/登录/登出/归一化 | 521–713 | 193 | 3.6% |
| 门禁 `/gate/check` | 714–821 | 108 | 2.0% |
| SSE 帧解析/解码 | 822–1071 | 250 | 4.7% |
| Trace / model-io 审计 / build id 前置 | 1072–1403 | 332 | 6.2% |
| 流失败类型 / 包装入口 / purpose/attempt | 1404–1660 | 257 | 4.8% |
| `/invoke/stream` 请求构造与 HTTP 错误映射 | 1661–1910 | 250 | 4.7% |
| 编译期 build id | 1911–1962 | 52 | 1.0% |
| 流消费/终态/证据校验 | 1963–2296 | 334 | 6.3% |
| Assist 流/取消信号 | 2297–2531 | 235 | 4.4% |
| 模型目录/快照/能力探针 | 2532–3021 | 490 | 9.2% |
| Web 研究/生图代理 + Retry-After | 3022–3235 | 214 | 4.0% |
| `mod tests`（单元/固定流） | 3237–4546 | 1310 | 24.6% |
| `mod prod_auth_tests` | 4547–5316 | 770 | 14.5% |

- 生产代码 `1–3235`：**3,235 行（60.8%）**；测试 `3237–5316`：**2,080 行（39.2%）**。
- 最大单段不是门禁，而是**测试**与**模型目录**；门禁仅 108 行（2.0%），认证寄生 ~273 行（5.1%）。
- `usage.rs`、`telemetry.rs` 已独立；`gateway.rs` 仍同时承担传输、认证、门禁、SSE、目录、Web/图像代理、trace、build identity。

#### 2.2 最脆弱耦合点

1. **ACCT ↔ ENT 认证所有权倒置（最严重）。**
   `acct/commands.rs:6,19,43,57` 100% 委托 `ent::gateway::{auth_status,login_with_credentials,logout_session}`；`acct/token.rs`/`acct/session.rs` 只有类型与纯函数，真正的 `TokenVault` 实例、`SESSION_STATE`、`SESSION_ACCOUNT` 全在 `gateway.rs:451-465`。ACCT 模块存在，但认证运行时在 ENT，形成 `acct -> ent` 反向依赖；ENT 又 `use crate::acct::session/token`（`gateway.rs:10-11`），双向耦合。
2. **门禁不是 ENT 流通道的类型不变量。**
   `check_gate_detailed()` 与 `stream_round_with_options()` 是两个独立 public API；无 gate token/grant 传递。当前调用方正确，但“先门禁”只靠 AG 引擎纪律，ENT 边界不能自证。
3. **错误语义压扁为 HTTP 状态 + 字符串。**
   `gateway.rs:1891` 用 `message.contains("quota_exceeded")` 区分额度；`server.mjs:399` 用 429 表达所有非 401 拒绝；`classify_gateway_error` 只认少量 code。任何文案/状态变化都会改变商业行为。
4. **AG 源码被 ENT 编译期 `include_str!` 绑定。**
   `gateway.rs:1918-1936` 把 16 个 `ag/*.rs` 文件内容纳入 build id；AG 任一行改动都会改 ENT build id，ENT/AG 无法独立编译演进。
5. **模型目录/能力缓存是 ENT 的全局状态，但策略归 AG。**
   `MODEL_CATALOG_CACHE`、`CAPABILITY_RESOLUTION_CACHE`、`MODEL_CATALOG_SNAPSHOT_DIR`（`gateway.rs:2550-2556,2744-2746`）由 ENT 持有；`ag/prompt_runtime.rs`/`vision_tools.rs` 读取。目录策略变更会跨组耦合。
6. **测试与生产同文件。**
   2,080 行测试使文件难以按职责审查；`prod_auth_tests` 实际测的是 ACCT 语义，却放在 ENT。

#### 2.3 并发锁竞争与全局状态风险

| 锁/状态 | 位置 | 持锁行为 | 风险 |
|---|---|---|---|
| `TOKEN_VAULT: Mutex<TokenVault>` | `gateway.rs:451,455-457` | `current_token` 克隆字符串；`hold/clear` 短暂 | 无 await 持锁；但全局单 vault，不能按账号/工作区隔离；锁中毒被 `if let Ok` 静默忽略 |
| `SESSION_STATE: Mutex<SessionState>` | `gateway.rs:453,459-461` | `transition_session` 短暂 | 与 vault 分开加锁，`clear_session_token` 先清 vault 再转 state，二者可能瞬时不一致；中毒静默 |
| `SESSION_ACCOUNT: Mutex<Option<String>>` | `gateway.rs:452,463-465` | 读/写短暂 | 与 state 可能分叉；`auth_status` 以 vault 为准，账号投影可能滞后 |
| `HTTP_CLIENT_POOL: Mutex<HashMap<...>>` | `gateway.rs:524-526,541-575` | 查/插短暂；满 16 清空 | 两次加锁非原子，可能重复建 client；`clear()` 会丢掉全部连接，突发切换 timeout 时连接抖动 |
| `MODEL_CATALOG_CACHE: RwLock<Vec<PresetModel>>` | `gateway.rs:2550,2603-2624` | 读克隆整表；写整表替换 | 读锁内克隆 O(n)，表大时阻塞写；测试隔离只覆盖 cache，不覆盖 `MODEL_CATALOG_LIVE_SYNCED` |
| `CAPABILITY_RESOLUTION_CACHE: RwLock<HashMap>` | `gateway.rs:2744-2752` | 读克隆/写插入 | 无上限，provider×model 组合可无限增长（P2） |
| `MODEL_CATALOG_SNAPSHOT_DIR: Mutex<Option<PathBuf>>` | `gateway.rs:2552-2554` | 每次取克隆 | 全局单目录；测试/多 app 实例共享 |

**结论：** 没有“await 持锁”导致的经典死锁；最脆弱的是**全局单例状态 + 中毒静默 + 认证/会话双锁分叉**，不是锁竞争本身。

#### 2.4 应迁回 ACCT 的函数清单（与 ACCT 组的交界）

| 函数/静态 | 行 | 迁往 | 说明 |
|---|---|---|---|
| `TOKEN_VAULT` / `SESSION_ACCOUNT` / `SESSION_STATE` | 451–465 | `acct::vault` | 单例所有权归 ACCT |
| `transition_session` | 467–471 | `acct::session` | 已委托 SYS，仅移动 |
| `current_token` / `hold_token` | 473–490 | `acct::vault` | token 读取/持有 |
| `mask_account` / `auth_status` | 492–520 | `acct::auth` | 脱敏投影 |
| `ensure_session_token` / `token_required_error` | 587–608 | `acct::auth` | 认证错误码保持 `ENT_NO_TOKEN` |
| `login_with_credentials` | 610–662 | `acct::auth` | 需要注入 HTTP client（见边界契约） |
| `clear_session_token` / `logout_session` | 680–695 | `acct::auth` | 401/登出清 token |
| `normalize_gateway_http_error` 的 401 分支 | 697–713 | 拆两半 | 状态归一留 ENT；401→ACCT 失效通知 |
| `request_failure` 的 Auth 分支 | 664–678 | `acct::auth` | Gate 分支留 ENT |

迁完后 ENT 只保留：URL 校验、HTTP pool、Gate、SSE、目录、Web/图像代理、trace。

#### 2.5 ENT 内部拆分子模块草案

```
src-tauri/src/ent/gateway/
  mod.rs        // 公共 re-export、常量、deadline（~200 行）
  client.rs     // base URL/prod HTTPS 校验、reqwest pool、HTTP 状态归一（~300）
  gate.rs       // InvokeState/Event、GateDecision、check_gate_detailed、verdict 解析（~350）
  sse.rs        // GatewaySseEvent、parse_gateway_sse_frame、GatewaySseDecoder（~300）
  stream.rs     // stream_round*、consume_round_stream、timeout/证据校验（~700）
  assist.rs     // AssistCancelSignal、assist_complete*（~250）
  catalog.rs    // PresetModel、cache、snapshot、probe、ensure_model_catalog_for（~550）
  web.rs        // invoke_web_research / invoke_image_generation（~200）
  trace.rs      // RequestLifecycleTrace、model-io、Retry-After（~400）
  tests/        // 每模块单测；prod_auth_tests -> ACCT（~2080）
```

分阶段（行为不变优先）：

1. **Stage 0**：冻结行为基线（SSE fixture、错误矩阵、auth 测试）；不改逻辑。
2. **Stage 1**：抽 `sse.rs`/`gate.rs`/`catalog.rs`/`web.rs`/`trace.rs`（纯移动 + `pub use` 保持路径）。
3. **Stage 2**：抽 `stream.rs`/`assist.rs`/`client.rs`；`gateway.rs` 只留 facade。
4. **Stage 3**：auth 段迁 ACCT，ENT 改依赖 `SessionPort`；`prod_auth_tests` 迁 ACCT。
5. **Stage 4**：删除 facade；更新 `include_str!`（见风险）与测试引用。

**拆分风险：**

- `runtime_build_id` 的 `include_str!("gateway.rs")`（`gateway.rs:1918`）在拆分后必须改为新模块列表，否则 build id 失真；建议把 build identity 移到 AG 的构建信息模块，避免 ENT 反向 include AG。
- `prod_auth_tests` 770 行依赖 ENT 内部函数；迁 ACCT 需同步错误码/命令名，先出契约。
- `lib.rs` 命令注册（`lib.rs:955-966`）不在本组可改范围；用 re-export 保持命令路径不变。
- 与 ACCT 共享的 `acctStore.ts` 订阅切片/`gateway.rs` 认证段拆分须 SYS 仲裁（见 §9）。

---

### Q3. SSE 流式通道与可靠性（`/invoke/stream`）

> 端点校正：仓库没有 `/ai/stream`。唯一出现是 `gateway.rs:523` 的过时注释与 `docs/research/...`；真实端点是 `/invoke/stream`（`gateway.rs:1678,2486`；`server.mjs:365`）。审计按真实端点进行。

#### 3.1 取消是否立即断流、终态是否可靠收口

- **用户停止**：Composer 停止键 → `cancelActiveTurn()`（`Composer.tsx:1374`）→ `invoke("ag_cancel_turn")`（`agService.ts:2872`）→ 后端 `cancel_active_agent_turn` 把 `cancelled` 置 true 并 `abort_handle.abort()`（`ag/turn_control.rs:968-987`）。
- **模型流**：`turn_core_adapter.rs:153` 的 `stream_fut` 被 `Abortable::new(stream_fut, reg).await` 包裹（`turn_core_adapter.rs:195-201`）。Abort 触发时 future 被 drop，`reqwest::Response::bytes_stream()` 随之 drop，TCP 连接关闭；dev 网关 `res.once('close', onDisconnect)`  abort 上游（`server.mjs:369-379`），不会留下僵尸上游流。
- **辅助流**：`assist_complete_stream` 在发送/读体/逐事件三层 `select(cancel_fut, ...)`（`gateway.rs:2501-2530,2398-2413`），取消返回 `AG_ASSIST_CANCELLED`，未消费的 response 被 drop。
- **终态**：`consume_round_stream` 只返回 `RoundOutcome::{Done,ToolCalls,Failed}`，不自行发 AgentTurn 终态（`gateway.rs:1953` 注释、`:2271-2295`）；终态唯一性由 AG terminal latch 保证。这是正确的分层。
- **EOF/半截**：无 `done` 或无 `tool_calls` 时 `decoder.finish()` 报 `AG_GW_STREAM_INCOMPLETE`（`gateway.rs:1058-1070,2240-2251`）；半截 JSON/未知事件立即失败（`gateway.rs:896-1006`）。测试 `fixed_stream_eof_never_manufactures_completion`（`:3960`）、`malformed_sse_json_fails_before_a_later_completion_can_mask_it`（`:3984`）、`fixed_stream_can_be_cancelled_while_waiting_for_bytes`（`:4124`）均通过。
- **工具参数证明**：`tool_calls` 的 `argument_proofs` 若存在但数量/ID/名称/字节/哈希不一致，整批拒绝且不执行（`gateway.rs:2093-2131`）；不存在证明时接受（兼容旧网关）。这是强证据链。

**未覆盖：** 未找到“工作区切换统一取消所有在途回合”的路径。Agent 会话切换是视图切换，运行中的 turn 继续；若产品要求切换工作区即断流，这是未实现场景（需产品确认，P2-18）。显式停止与身份丢失（`agService.ts:2664-2666`）会取消。

#### 3.2 超时预算

| 预算 | 值 | 位置 | 说明 |
|---|---|---|---|
| 门禁请求总超时 | 15s | `gateway.rs:260` | `/gate/check`、`/models`、订阅等 |
| 流式总时长 | 模型容量 `roundDeadlineSecs`（目录如 180s） | `gateway.rs:265-271,1767` | 覆盖响应头 + 整个流 |
| 流式空闲读 | `streamIdleDeadlineSecs`（目录如 60s） | `gateway.rs:270,1755` | 每次 read 重置；首字节前也受 read timeout |
| Assist 总/空闲 | 45s / 20s | `gateway.rs:261-262,2494-2499` | 独立预算 |
| 遥测上传 | 3s | `telemetry.rs:19,291` | 静默失败 |
| Retry-After 上限 | 30s | `gateway.rs:3172,993` | 与 providers/resilience 对齐 |

**评估：** 总时长 + 空闲读双层预算是正确的；没有单独的“首字节超时”，但空闲读覆盖首字节等待，总超时覆盖 header 阶段。未发现无限等待。

#### 3.3 错误归一化矩阵

| 上游情况 | 客户端处理 | code | retriable | reauth | 评估 |
|---|---|---|---|---|---|
| HTTP 401（网关会话） | 清 token，转未认证（`gateway.rs:1863-1865`） | `AG_GW_HTTP_401` | true | true | 正确 |
| HTTP 402（余额/订阅） | 无专门分支（`gateway.rs:84-124` 无 402） | `AG_GW_HTTP_402` | false | false | **P2：分类 Unknown** |
| HTTP 403（暂停/禁止） | 无专门分支；`check_gate` 的 403 转 Denied（`gateway.rs:767-777`） | `AG_GW_HTTP_403` | false | false | 流路径分类缺失（P2） |
| HTTP 429 + 体含 `quota_exceeded` | 特判额度（`gateway.rs:1891-1897`） | `AG_QUOTA_EXCEEDED` | false | false | 正确 |
| HTTP 429 + 其它（暂停/无订阅） | 普通 429（`gateway.rs:1898-1900`） | `AG_GW_HTTP_429` | true | false | **P1-01：被当限流重试** |
| HTTP 5xx | `normalize_gateway_http_error` | `AG_GW_HTTP_5xx` | true | false | 正确 |
| 网络不可达 | `AG_GW_UNREACHABLE` | `AG_GW_UNREACHABLE` | true | false | 正确；但 `is_retryable_failure` 不含该 code，不自动重试（符合断网失败关闭） |
| 超时 | `AG_GW_TIMEOUT` / `AG_GW_STREAM_TIMEOUT` | 同上 | true | false | 正确 |
| SSE `error` + `error_kind=quota_exceeded` | 映射额度（`gateway.rs:985-989`） | `AG_QUOTA_EXCEEDED` | false | false | 正确 |
| SSE `error` + provider 401 | 原始 `HTTP_401`；**不清 token** | `HTTP_401` | false | false | 正确（不应因 provider key 失效清用户会话）；但 `classify_gateway_error` 会误判 AuthExpired（当前无外部消费者，P2） |
| 内容过滤 | `AG_CONTENT_FILTERED` | 否 | 否 | 正确 |
| 长度截断 | `AG_GW_STREAM_INCOMPLETE` | true | false | 正确（不伪造完成） |

#### 3.4 流式缺陷

- **P1-01**：429 硬拒重试（见 Q1/Q5）。
- **P1-04**：非 2xx 响应体原样作为 `IpcError.message`（`gateway.rs:1866-1890`），用户会看到 `{"error":"gate_denied",...}`；响应体的 `reauth_required`、`used`、`limit` 被忽略，`reauth` 只按状态 401 推断（`:1863-1865`）。
- **P2-05**：`done.stop_reason` 白名单仅 7 个值（`gateway.rs:954-959`），网关对 OpenAI/DeepSeek 原样转发 `finish_reason`（`providers.mjs:716-717,754`）；出现 `insufficient_system_resource` 等值会让成功流在最后一帧失败。`tool_calls` 已单独走 tool_calls 事件，不在此列。
- **P2-06**：SSE 解析只接受 `event:`/`data:` 且各一次，拒绝 `: keep-alive`、`id:`、`retry:` 与多行 data（`gateway.rs:871-1006`）。当前 dev 网关不发这些，但在反向代理/未来网关下会脆断。
- **P2-07**：非 2xx 的 `Retry-After` header 解析（`gateway.rs:1848-1861`）只用于 observation；`classify_gateway_error(&err, None)` 未传该值（`:1901`）。SSE `retry_after_ms` 路径是有效的。
- **P2-08**：`assist_complete_stream` 的非 2xx 不特判 `quota_exceeded`（`gateway.rs:2520-2527`），额度耗尽在辅助路径显示为普通 429。

---

### Q4. 模型目录与四类能力路由（`list_models` + `ModelConfig.tsx`）

#### 4.1 `list_models` 与快照降级

- `commands.rs:17-25`：`list_models` 先 `set_model_catalog_snapshot_dir(app_data_dir)`，再 `fetch_models()`。
- `fetch_models_with_timeout`（`gateway.rs:2907-2960`）：
  - `GET /models` 成功 → 解析 `models[]` → **整表替换**内存缓存（`:2950-2952`）→ 非空才持久化快照（`:2956-2958`；`persist_model_catalog_snapshot` 空表直接 return，`:2653-2655`）。
  - 失败 → 返回 `AG_GW_UNREACHABLE`/`AG_GW_HTTP`/`AG_GW_BAD_RESPONSE`，**不 hydrate 快照**。
  - 无 Bearer（`:2911-2915`），而网关 `GET /models` 用可选 session 过滤 BYOK（`server.mjs:353-362`）→ BYOK-only 用户会拿到 `[]`。
  - 无效条目被 `filter_map(...ok())` 静默丢弃（`gateway.rs:2946-2949`），契约漂移不会报错。
- `ensure_model_catalog_for`（`gateway.rs:2974-3021`）才做快照 hydrate：先查内存 → 再 hydrate 本地快照（只补缺失）→ 缺失才 2s 拉 `/models`；若 hydrate 命中则后台异步刷新。回合启动在 `ag/turn_runtime.rs:1398-1414` 设置目录并调用它。
- **降级结论：**
  - 回合运行时的目录降级是清晰的：快照只补公开元数据，不含订阅/门禁结论，不伪造权限。
  - 设置页 `list_models` 失败时**不走快照**，前端 catch 后保留 `modelStore` 本地清单并提示“使用本地可用预设清单（dev GW 未连接）”（`ModelConfig.tsx:55-78`）。用户能看到降级，但看到的不是后端快照。
  - **空 200 的副作用**：`models: []` 会把内存缓存清空，但快照文件因空表不写而保留旧值；若随后 `MODEL_CATALOG_LIVE_SYNCED` 已被置 true，`ensure_model_catalog_for`  hydrate 旧快照后会因 `swap(true)` 返回 true 而**不再后台刷新**（`gateway.rs:2994-3012`），旧目录可能长期滞留。P1-08/P2-09。

#### 4.2 `ModelConfig.tsx` 控件闭环率

文件 18,712 bytes / 457 行。控件类型清点：

| # | 控件 | 位置 | 绑定 | 闭环 |
|---|---|---|---|---|
| 1 | 预设模型切换 | `ModelConfig.tsx:175-201` | `modelStore.select` | 本地闭环（下次 `ag_start_turn` 生效，`agService.ts:1881`） |
| 2 | 视觉覆盖下拉 | `:203-215` | `setVisionOverride` | 本地闭环（`resolveVisionSupport`） |
| 3 | “检测视觉” | `:216-235` | `ag_probe_model_capabilities` | **后端闭环** |
| 4 | 删除模型 | `:237-245` | `removeModel`（≤1 禁用） | 本地闭环 |
| 5 | 添加 provider | `:335-349` | 本地 state | 本地 |
| 6 | 添加模型 ID | `:350-358` | 本地 state | 本地 |
| 7 | 添加显示名 | `:359-364` | 本地 state | 本地 |
| 8 | “添加” | `:365-367` | `modelStore.addModel` | 本地闭环（写入 localStorage，`modelStore.ts:278-302`） |
| 9 | BYOK provider | `:385-391` | 本地 state | 本地 |
| 10 | BYOK 密钥输入 | `:392-398` | 本地 state；成功后清空 `:124` | 本地 |
| 11 | “保存密钥” | `:399-401` | `byok_upload`（`agAssistService.ts:8-10`） | **后端闭环** |
| 12 | BYOK 删除 | `:414-416` | `byok_delete_key`（`agAssistService.ts:43`） | **后端闭环** |
| 13–16 | 四类能力槽位 | `:257-281`，`CAPABILITY_ITEMS :26-31` | `setCapabilityPref` | 3/4 闭环（见 4.3） |
| 17 | 关闭 × | `:449-451` | `onClose` | UI |

统计：

- 控件类型 **17**；直接后端命令 **3**（视觉探针、BYOK 保存、BYOK 删除）≈ **18%**；本地状态/偏好 **13**；纯 UI **1**。
- 题目点名的 9 项：预设切换、4 个能力槽、BYOK 输入、保存、删除、探活、刷新。
  - 存在 **7/9**；**缺失 2 项**：`byok_test_connection` 与刷新。
  - 真正端到端生效 **6/9**：预设、3 个有效能力槽、BYOK 保存、删除（`build` 槽失效）。
  - 点击即发后端命令 **2/9**（保存、删除）；其余是本地偏好，在下一次请求生效。
- `window.prompt/alert/confirm`：`src/` 内 **0 个可执行调用**；AG/ModelConfig/Billing 路径无残留；ED 的命中全是“替代 window.prompt”的注释/测试（`SheetEditor.tsx:461,2084,4970`、`SheetPromptDialog.tsx:5`）。

#### 4.3 四类能力槽位的真实路由

| 能力 | 消费位置 | 状态 |
|---|---|---|
| `autocomplete` | `src/components/ed/Editor.tsx:2201` | 有效 |
| `inlineAssist` | `Editor.tsx:3803`、`SheetEditor.tsx:3378` | 有效 |
| `agentEdit` | `agService.ts:1881`；`Composer.tsx:319-320` 显示 | 有效 |
| `build` | **无消费点**；`Composer.tsx:595` 把 build 强制切回 edit | **死槽（P1-09）** |

`resolveFor` 对显式槽位缺失会抛 `AG_MODEL_UNAVAILABLE`，不会静默回退（`modelStore.ts:375-383`），这是正确设计；但 `build` 槽永远不会被 resolve。

#### 4.4 其他 ModelConfig 事实

- 无订阅/`byok_allowed` 判断：文件只 import `acctStore` 用于 `markReauthRequired`（`:1,92`）；BYOK 区域无条件渲染（`:385-401`），唯一 disabled 是空 key（`:399`）。**无“无订阅禁用 BYOK”提示**。
- 无 `byok_test_connection`：设置页只能保存密钥，不能验证；探活只在聊天内嵌 `ByokSetupCard`（`ByokSetupCard.tsx:92-94,148`）可触发，需 `ToolCallCard.tsx:107` 渲染。
- 无刷新：同步只在挂载（`:81-101`）、保存后（`:131`）、删除后（`:147`）；没有刷新按钮。
- 预设同步失败 catch 统一成“dev GW 未连接”（`:76-78`），会掩盖 401/额度/解析错误。
- 删除 BYOK 无确认（`:414-416`），立即删；`removeByok` 无二次确认。
- 模型目录/偏好持久化在 `localStorage`（`modelStore.ts:278-302`），属模型偏好，不是订阅快照/门禁通过，不违反 X-FORBID-002；但会保留已不可用的 BYOK 模型标识。

---

### Q5. 订阅/配额 UI 与门禁拒绝引导

#### 5.1 `GateDenied` 到前端的真实路径

1. 门禁 `/gate/check` 返回 `{verdict:"denied", reason, reauth_required?}`（`gate.mjs:8-18`）。
2. `check_gate_detailed` 把 `verdict` 映射为 `ServerVerdict`（`gateway.rs:722-734`），`submit_for_verdict` 只允许服务端 `Passed`（`:222-249`）。
3. `BinderGateAdapter` 把 `Deny` 压成 `AG_GATE_DENIED` 或 `AG_QUOTA_EXCEEDED`（`turn_core_adapter.rs:47-71`）：
   - `reason ∈ {quota_exceeded, rate_limited}` → `AG_QUOTA_EXCEEDED`；
   - 其他（含 `user_suspended`、`no_subscription`、`forbidden`、`invalid_or_expired_token`）→ `AG_GATE_DENIED`，消息固定为“门禁被服务端拒绝（订阅/权限/当日额度）”。
4. 前端 `classifyAgentGateError` 只从消息开头 `[CODE]` 提取 code（`AgentPanel.tsx:39-45`）：
   - auth 集合 `:16-23`；quota 集合 `:24-29`；network 集合 `:30-36`；
   - 其它一律 `kind:"other"` → `setGateNotice(null)`（`:157-168`），**不显示横幅**。
5. quota 横幅文案：“当前订阅不允许本次调用或额度已耗尽（code）”，按钮“查看订阅与配额”“配置 BYOK”（`AgentPanel.tsx:477-489`）。

**问题：**

- **无法一眼看懂原因**：`suspended` / `no_subscription` / `byok_allowed=false` / `quota_exceeded` 在 `AG_GATE_DENIED` 这一层已不可区分；后端固定文案把四种情况并列。
- **不是一键门户**：quota 横幅只打开设置页的 billing/models tab（`emitBinderEvent`），用户还要在 billing 内再点“升级 / 管理订阅”（`SettingsPlaceholders.tsx:642-648`）。`AgentPanel` 没有 import `BILLING_PORTAL_URL`，全仓只有 SettingsPlaceholders 定义/使用（`:575,645`）。
- **BYOK 不允许无表示**：`ENT_BYOK_GATE_DENIED` 不在前端任何集合中（`AgentPanel.tsx:16-36`），落到 `other` 无横幅。
- **429 路径无门禁横幅**：gate 拒绝经 `/invoke/stream` 返回 429 时，错误 code 是 `AG_GW_HTTP_429`，不在 quota/auth/network 集合 → 无横幅；还会被自动重试。
- 横幅只针对**当前 active session 的最新错误**（`AgentPanel.tsx:142-169`）；切 tab 后其他会话的门禁拒绝不可见（P2）。

#### 5.2 `BillingSettingsView` 现状

- 仍在 `SettingsPlaceholders.tsx:574-696`（`BillingSettingsView` 定义 `:594`；helpers `:577-591`），未独立成文件。
- 挂载时 `refreshAuthStatus` → 若已认证 `refreshSubscription`（`:599-604`）；**无手动刷新按钮**，重试只能关闭/重开设置。
- 成功态展示 plan/status/byok 可用性/日/月配额/进度条/`generated_at`/“升级 / 管理订阅”（`:630-686`）。
- 失败态直接渲染 `subscriptionError` 原文（`:627`），没有 code→中文映射；`authErrorText` 仅覆盖 account 视图（`:413-425,441`）。
- **门户按钮只在 `subscription` 成功时渲染**（`:642-648` 位于成功分支）；查询失败/未订阅时用户看不到升级入口。
- 未订阅/暂停只显示 badge 文案（`statusLabel :586-591`），没有针对 `suspended` 的说明或下一步动作。
- 只读性正确：无 localStorage/IndexedDB；无支付/兑换；`DESKTOP_INLINE_PAYMENT=false`（`usage.rs:31`）；账单/兑换卡片是纯文案“后续版本”（`:689-693`）。
- `BILLING_PORTAL_URL = "https://binder.dev/account"` 硬编码（`:575`），不支持 `VITE_*`/运行时配置；测试还断言字面量（`SettingsModal.test.tsx:156`）。
- 导航项描述“账单历史与兑换码”、`live: true`（`SettingsModal.tsx:49-54`），但正文是“后续版本/不提供占位入口”（`:689-693`），文案不一致（P2）。

**Q5 结论：** 订阅展示的“只读/不假额度”做对了；但“拒绝可解释 + 一键门户 + 可刷新”不成立，是商业化转化与客服成本的关键缺口（P1-05）。

---

### Q6. 遥测合规与失败静默（`telemetry.rs`，425 行）

#### 6.1 默认与持久化

- 默认严格关闭：`static OPT_IN_STATE: AtomicBool = AtomicBool::new(false)`（`:21`）；`load_opt_in_from_disk` 缺失/解析失败返回 `false`（`:55-62`）；测试 `default_opt_in_is_false_and_blocks_network_upload`（`:350-360`）通过。
- `ensure_loaded` 用 `OnceLock` 只加载一次（`:64-76`）；测试模式且无 env 时强制 false（`:66-69`）。
- 持久化：`$HOME/.binder/telemetry_opt_in.json`（或 `USERPROFILE`），可用 `BINDER_TELEMETRY_CONFIG_PATH` 覆盖（`:42-53`）；写入 JSON `{opt_in: bool}`（`:85-98`）。
- 位置评估：只含布尔值，不是密钥；但不在 `app_data_dir`，与 macOS 沙盒/多版本隔离不一致；`fs::write` 无显式 0600（布尔值风险低）。`config_file_path()` 为 None 时 `set_opt_in` 直接改内存并返回 Ok（`:87-98`），存在“UI 显示已开启但未持久化”的边界（P2）。

#### 6.2 载荷白名单与脱敏缺口

- 字段白名单：`event_type/app_version/platform/duration_ms/error_code/meta`（`:24-35`）；`meta` 只收对象，最多 32 键、字符串 256 字符、时长上限 24h（`:16-19,217-241`）。
- 敏感键：精确匹配 `prompt/content/messages/text/response/body/payload/preview/html/markdown/token/sessiontoken/session_token/apikey/api_key/authorization/password/secret/cookie/private_key/privatekey/query/selection`，再加包含 `secret/token/apikey/api_key/password/auth`（`:127-160`）。
- 标量清洗只把以 `/Users/`、`/home/`、`C:\`、`D:\` 开头的字符串替换为 `[REDACTED_HOST_PATH]`（`:162-177`）。
- **缺口（P1-06）：**
  - **邮箱明文**：`alice@example.com` 不以路径开头，原样上传；
  - **相对路径/文档名**：`Q4-plan.docx`、`notes/secret.md` 原样；
  - **其它绝对路径**：`/tmp/...`、`/var/...`、`/private/...`、`file://...`、`E:\...` 原样；
  - **复合键绕过**：`prompt_text`、`document_title`、`file_name`、`user_email`、`workspace_path` 不命中精确列表，也不含 `secret/token/apikey/api_key/password/auth`，会被接受；
  - `is_sensitive_key` 对 `"author"` 等含 `auth` 的良性键过度拦截（误杀，不影响安全）。
- **暴露面**：`ent_telemetry_emit` 是注册的 Tauri 命令（`lib.rs:964`），前端可传任意 `meta`（`commands.rs:174-187`）。一旦用户开启 Opt-in，任何前端代码（含 XSS/被污染的渲染进程）都能用 `document_title`/`email` 之类的键外带内容。当前**没有调用方**，所以是潜在而非已发生泄漏。

#### 6.3 失败静默与非阻塞

- `emit_event_if_opted_in` 未开启直接 `false`（`:270-272`）；非法事件/无 base URL/无 client 全部 `false`（`:273-278,282-288`）；发送失败只返回 `false`（`:298-301`），不 panic、不抛错、不改业务状态。
- `send_events_to_url` 有 3s 超时（`:291`）；`ensure_session_token` 在 dev 可能触发自动登录（`:293-297`），会增加延迟，但仍有 3s 上限。
- 非阻塞评估：它是 `async fn`，没有 `tokio::spawn`；调用方 `ent_telemetry_emit` 会 await 到完成。当前无人调用；若未来把它接进主链路并 await，最坏增加 3s+认证延迟。按“绝不拖慢主链路”要求，应改为 fire-and-forget/队列（P2-11）。

#### 6.4 发射器是死代码

- `ent_telemetry_emit` 注册（`lib.rs:964`），实现 `commands.rs:174-187`，底层 `telemetry.rs:264-302`。
- 前端 `src/` 中 `entTelemetryEmit`/`ent_telemetry_emit` **0 命中**；`entService.ts` 只导出 get/set opt-in（`:26-33`），没有 emit。
- Rust 内除测试外**0 调用**（`grep -rn 'emit_event_if_opted_in' src-tauri/src` 只有定义与测试）。
- 结论：遥测端到端功能未接线；网关 `/telemetry/events` 已实现（`admin_routes.mjs:295-315`），但只有测试数据。**P1-07。**

**Q6 结论：** 默认关闭与失败静默做对了；白名单不够“白”，且功能是死的。当前不构成已发生的红线泄漏，但不满足“绝不夹带文档名/路径/邮箱”的保证。

---

### Q7. 与 `cloud/dev-gateway` 契约一致性

#### 7.1 端点矩阵（客户端 → 网关）

| 端点 | 客户端 | 网关 | 结论 |
|---|---|---|---|
| `POST /auth/login` | `gateway.rs:615-619` `{email,password?}` | `server.mjs:249-253` → `auth.mjs:18-24` | 形状匹配；**网关不校验 password**（P1-11） |
| `GET /subscription/status` | `commands.rs:60-68` Bearer | `server.mjs:229-246` | ✅ 字段完全匹配 |
| `POST /gate/check` | `gateway.rs:747-758` `{token}` | `server.mjs:256-260` 读 `body.token` | ✅ 匹配；文档写 `session_token`，已漂移 |
| `POST /invoke/stream` | `gateway.rs:1678,2486`，token 在 body | `server.mjs:365-538`，Bearer 或 body.token | ✅ 形状匹配；429 语义缺陷 |
| `POST /byok/keys` | `byok.rs:66-81` `{provider,api_key}` + Bearer | `server.mjs:263-273` | ✅ 形状匹配；**仅 session，不校验订阅/byok_allowed** |
| `GET /byok/providers` | `byok.rs:103-137` | `server.mjs:276-280` `{providers}` | ✅ |
| `POST /byok/test` | `byok.rs:176-181` `{provider,model?}` | `server.mjs:283-306` | ✅ |
| `DELETE /byok/keys/:provider` | `byok.rs:143-150` | `server.mjs:339-350` | ✅ 路径匹配；网关不校验 provider 合法值，总返回 `{ok:true}`（P2） |
| `GET /models` | `gateway.rs:2911-2915` **无 Bearer** | `server.mjs:353-362` 可选 session 过滤 BYOK | ⚠️ BYOK-only 用户空目录 |
| `POST /models/probe` | `gateway.rs:2823-2833` 可选 Bearer | `server.mjs:309-336` 强制 session | ⚠️ 401 时客户端静默 `Unknown`（P1-12） |
| `POST /telemetry/events` | `telemetry.rs:279-302` `{events}` | `admin_routes.mjs:295-315` | ✅ 字段匹配；**无调用方** |
| `POST /v1/web/search|fetch` | `gateway.rs:3054` token 在 body | `server.mjs:541-589` | ✅ |
| `POST /v1/images/generate` | `gateway.rs:3166` | `server.mjs:592-724` | ✅ `image_base64` 匹配消费方 |
| `/usage/*` | **0 调用** | **未暴露** | 两端都无；用量只经 subscription 快照 |
| `/auth/token/refresh`、`/auth/logout` | **0 调用** | **未暴露**（`auth.mjs:38-40` 的 logout 不可达） | 文档要求，两端都未实现（P2） |

#### 7.2 字段/枚举逐项

- `subscription/status`：`plan`、`subscription_status`（`active|none|suspended`）、`byok_allowed`、`daily{used,limit}`、`monthly{used,limit}`、`generated_at` 两端完全一致（`subscription.mjs:22-29` ↔ `commands.rs:123-157` ↔ `entService.ts:12-19`）。客户端白名单投影不透明字段（测试 `commands.rs:195-210`）。
- `gate/check`：请求 `{token}`；响应 `{verdict,reason?,reauth_required?,used?,limit?}`。客户端只解析 `verdict/reason/reauth_required`，忽略 `used/limit`（`gateway.rs:715-734`）。`verdict` 仅 `passed|denied`，未知值 fail-closed。
- `invoke/stream` 请求：`provider/model/messages/tools/token/max_tokens/max_tokens_tier/purpose/disable_thinking/session_id/partial_argument_audit` 全部对齐（`gateway.rs:1728-1743` ↔ `server.mjs:388-502`）；headers `X-Binder-*` 对齐。
- `invoke/stream` 响应：`chunk{text}`、`progress{phase}`、`tool_calls{tool_calls,argument_proofs,usage?,reasoning_state?}`、`done{stop_reason,text_proof,completion_observation}`、`error{code,message,retriable,retry_after_ms?,causeCode?,error_kind?}` 全部对齐（`gateway.rs:900-1006` ↔ `providers.mjs:674-754`）。
- `models`：`PresetModel` 的 `provider/model/label/source/driver?/limits?/capabilities?` 与 `MODEL_CATALOG` 对齐（`gateway.rs:2534-2546` ↔ `model_catalog.mjs:4-37`）。
- 枚举：`subscription_status` 三值前端都覆盖（`SettingsPlaceholders.tsx:586-591`）；`daily/monthly` 客户端不是枚举，是 `{used,limit}`；`byok_allowed` 布尔；`gate verdict` 二值；`max_tokens_tier` 网关四值、客户端只发 `compact|standard`（`gateway.rs:1560-1568` ↔ `providers.mjs:330`）。
- BYOK 结果：`reachable/provider/model/latencyMs/errorCode/message` 对齐（`server.mjs:295-302` ↔ `agAssistService.ts:47-54`）。

#### 7.3 主要漂移（按影响排序）

| ID | 严重度 | 漂移 | 两端证据 | 影响 |
|---|---|---|---|---|
| D1 | **P1** | 门禁拒绝用 429 表达；客户端把非 quota 的 429 当可重试限流 | `server.mjs:396-407`；`gateway.rs:101,1891-1900`；`resilience.rs:25-33` | 暂停/无订阅被重试，无门禁横幅 |
| D2 | **P1** | `/invoke/stream` 非 2xx 体不解析，原样进 UI；body 的 reauth/used/limit 被忽略 | `gateway.rs:1866-1900`；`server.mjs:400-406` | 用户看到原始 JSON；无法精准引导 |
| D3 | **P1** | BYOK 上传只校验 session，不校验订阅/`byok_allowed`；客户端门禁版 `upload_byok` 是死代码 | `server.mjs:263-273`；`byok.rs:27-43,65-99`；`commands.rs:8-13` | 无订阅仍可配置密钥；REQ-ENT-003 的“BYOK 仍须有效订阅”只在调用时兜底 |
| D4 | P2 | `done.stop_reason` 白名单与 provider 原始枚举可能漂移 | `gateway.rs:954-959`；`providers.mjs:716-717,754` | 某些成功流最后一帧被判非法 |
| D5 | P2 | `/models` 无 Bearer，但网关按 session 过滤 BYOK；空 200 清缓存 | `gateway.rs:2911-2958`；`server.mjs:353-362` | BYOK-only 空目录/旧快照滞留 |
| D6 | P2 | 目录字段双向不匹配：客户端读 `reasoningDominantPercent/suggestedChunkChars`，网关不发；网关发多个无人读的 capabilities | `ag/prompt_runtime.rs:229-246`；`model_catalog.mjs:11-36` | 推理比例/分块退化常量；死字段 |
| D7 | P2 | `max_tokens_tier` 四档只发两档 | `gateway.rs:1560-1568`；`providers.mjs:330` | `tool/extended` 档不可达 |
| D8 | P2 | 登录网关不校验密码，任意 email 发 token | `server.mjs:249-253`；`auth.mjs:18-24` | 开发网关可接受任意凭据；生产认证未实现 |
| D9 | P2 | 402/403 未分类 | `gateway.rs:84-124`；`providers.mjs:187,202-204` | 余额/暂停类错误落 Unknown |
| D10 | P2 | `Retry-After` 非 2xx header 解析是死代码；SSE ms 字段才有效 | `gateway.rs:1848-1861,990-993`；`providers.mjs:225-229` | 不造成错误，只是冗余 |
| D11 | P2 | `subscription_status:'none'` 在 dev 不可达；`banned` 归并为 `suspended` | `lic.mjs:24-25`；`subscription.mjs:16-21` | “未订阅”UX 无法联调 |
| D12 | P2 | `usage` 只记平台 key 调用，BYOK 不计数/无 BYOK 标记 | `server.mjs:529-532`；`usage.mjs:6-12` | 用量展示不含 BYOK，文档 REQ-GW-003 未实现 |
| D13 | P2 | 文档 `session_token` vs 两端 `token`；文档 unified StreamEvent（`turn_id`/`tool_request`/`tool_result`/`diff_proposed`）两端都未实现；`{provider,key}` vs `{provider,api_key}` | `A-GW-M-D-01:188-212,220-264`；`server.mjs` 实际路由 | 契约文档不可作为 wire SSOT |
| D14 | P2 | `byok_delete` 网关不校验 provider，总 `{ok:true}`；客户端当成功 | `server.mjs:339-350`；`byok.rs:161-168` | 拼错 provider 静默无操作 |
| D15 | P2 | 三处默认模型名不一致（catalog vs probe vs FE） | `model_catalog.mjs:102,127`；`providers.mjs:1432-1433`；`ByokSetupCard.tsx:12-17` | 探活模型可能无目录描述符/不存在 |
| D16 | P2 | `GW_DAILY_QUOTA=abc` 产生 NaN → JSON `null`；客户端缺字段硬错；网关配额永不触发 | `lic.mjs:10,33`；`subscription.mjs:12-15`；`commands.rs:110-120` | 配置错误导致订阅页报错/配额失效 |
| D17 | P2 | `/auth/token/refresh`、`/auth/logout` 两端未实现 | `A-GW-M-D-01:263-264`；`auth.mjs:38-40` | 无续期/服务端登出 |

**Q7 结论：** 订阅/BYOK/遥测/Web/生图/模型目录的字段名总体一致；结构性断裂集中在 `/invoke/stream` 的拒绝语义（D1/D2）和 BYOK 的订阅门控（D3）。文档层 wire contract 已明显落后于实现（D13）。

---

### Q8. 全量自动化测试实跑 + 治理/PCG 基线

#### 8.1 测试命令与结果

| 命令 | 退出码 | 结果 |
|---|---:|---|
| `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ent::` | **0** | 61 passed / 0 failed / 963 filtered。**注意：61 含 13 个 `doc::pptx_agent` 假阳性**，因为过滤器 `ent::` 是子串，命中了 `agent::` |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ent::byok:: ent::commands:: ent::gateway:: ent::telemetry:: ent::usage::` | **0** | **48 passed / 0 failed / 977 filtered**（ENT 真实可执行测试数） |
| `npx vitest run src/components/settings/SettingsModal.test.tsx` | **0** | **9 passed / 0 failed**（1 file；3.99s） |
| `npx tsc --noEmit` | **0** | 无输出、无类型错误 |
| `cd cloud/dev-gateway && npx vitest run --config vitest.config.mjs` | **0** | **49 passed / 0 failed**（subscription 6 + providers 43） |
| `node --test cloud/dev-gateway/web_research.test.mjs` | **0** | **4 passed / 0 failed** |
| `npm run test:inventory` | **0** | ENT：**8 assets / 89 tests / unit:8 / frontend 0/0** |
| `npm run test:governance` | **1** | **29 passed / 1 failed**（失败项：inventory 的 owner/audit；见 8.3） |
| `npm run governance:audit` | **1** | status failed（worktree ownership + 1 个 unowned test source；见 8.3）；`product_capability` 子检查 **passed** |

#### 8.2 89 例的口径澄清

`test-governance.json` 的 ENT 条目：

```json
{
  "code": "ENT",
  "risk": "critical",
  "source_globs": ["src-tauri/src/ent/**", "docs/01_modules/ENT/**"],
  "test_globs": [],
  "downstream": ["AG", "SYS"],
  "baseline_frontend_test_files": 0,
  "target_frontend_test_files": 0,
  "requires_rust_on_related": true
}
```

`npm run test:inventory` 的 `8 assets / 89 tests` 不是“ENT 8 个文件的 89 个测试”。实际构成（用 `buildTestInventory()` 只读导出核对）：

| 资产 | owner | test_count | 说明 |
|---|---|---:|---|
| `src-tauri/src/ent/gateway.rs` | ENT | 39 | 含 `mod tests` + `prod_auth_tests` |
| `src-tauri/src/ent/byok.rs` | ENT | 3 | |
| `src-tauri/src/ent/commands.rs` | ENT | 2 | 订阅投影 |
| `src-tauri/src/ent/telemetry.rs` | ENT | 1 | 只数 `#[test]`，未数 2 个 `#[tokio::test]` |
| `src-tauri/src/ent/usage.rs` | ENT | 1 | |
| `src-tauri/src/ag/core/engine.rs` | AG | 3 | covers ENT 规则 |
| `src-tauri/src/ag/turn_loop_budget.rs` | AG | 3 | covers ENT 规则 |
| `src-tauri/src/ag/turn_runtime.rs` | AG | 37 | covers ENT 规则 |
| **合计** | | **89** | 其中 ENT-owned 5 资产 46 个（实际可执行 48，含 2 个 tokio） |

- **frontend_owned = 0** 属实：`ModelConfig.tsx`/`entService.ts`/`acctStore.ts` 不在 ENT `test_globs`，ENT 无前端测试资产；唯一覆盖订阅页的是 SYS 的 `SettingsModal.test.tsx`。
- `cargo test -- ent::` 的 61 是过滤器假阳性；精确模块 48 才是 ENT 结果。**报告以后者为准。**
- 89 的偏差来自：3 个 AG 资产覆盖 ENT 规则、`#[tokio::test]` 未计入、cover-case 注释多于测试函数。

#### 8.3 治理/PCG 基线

- `test-governance.json`：ENT `risk: critical`，`test_globs: []`，前端预算 `0/0`，`requires_rust_on_related: true`。这意味着 ENT 前端（ModelConfig/entService/acctStore）**没有 ENT-owned 测试资产**；治理只认 AG/SYS 的间接覆盖。
- `product-capability-registry.json`：
  - 8 个 capability、34 个 variant；
  - **没有任何 `CAP-ENT-*`**；ENT 的门禁/订阅/BYOK/遥测商业能力未登记为独立能力；
  - 唯一相关：`CAP-AGENT-MODEL-CONFIG` / `VAR-AG-MODEL-CONFIG`（“模型配置体系（来源分层+能力偏好+预设清单+BYOK管理）”），`automation: partial`、`system_validation: pending`、`release: not_ready`。
  - 结论：ENT 商业化关键路径在 PCG 中基本不可见（治理缺口，见 Q8）。
- `npm run test:governance` 失败项：`scripts/test_governance.test.mjs:242` 的“真实测试 inventory 全部具备 owner、layer 且治理 audit 通过”断言，因 `src/services/uiUdeBridgeHandlers.ts` 未被登记 owner（`TEST_SOURCE_OWNER_MISSING`）。
- `governance:audit` 失败项：
  - `worktree diff ownership`：31 个 changed files，active scope 为 `ED-PPTX-PPT2-4-EXPORT-SLIDESHOW-01`，unowned 包含 `scripts/clean_artifacts.mjs`、`src/services/layoutAuditProbe.ts` 等；**全部是并行 ED/PRV/EMB/AG 组改动，不是 ENT**。
  - `test governance registry and inventory`：1 个 unowned test source（同上 `uiUdeBridgeHandlers.ts`）。
  - `product_capability`：**passed**（8 capabilities / 34 variants / 0 findings）。
- 因此：**ENT 本地测试绿；全局治理基线红，但红因是并行组未提交工作树，不能归因 ENT。** 不能对外宣称“治理全绿”。

---

## 2. 缺陷登记（P0 / P1 / P2）

### P0（0 项）

未发现满足以下任一的缺陷：未授权模型调用、门禁绕过、provider 密钥落盘/回显/日志泄漏、支付/下单内置、订阅结论本地假通过。**P0 = 0。**

### P1（12 项，商业化放行前必须清）

| ID | 缺陷 | 证据 | 影响 | Owner |
|---|---|---|---|---|
| P1-01 | 门禁硬拒经 `/invoke/stream` 返回 429，客户端当可重试限流；`suspended/no_subscription` 被重试且无门禁横幅 | `server.mjs:395-407`；`gateway.rs:1891-1900,101,710`；`resilience.rs:25-33`；`AgentPanel.tsx:16-45` | 暂停用户反复重试；无“为什么被拒”；无升级引导 | ENT + GW |
| P1-02 | BYOK `zeroize` 非真实清零；`pooled_gateway_client()?` 早退漏清；JSON/reqwest 明文拷贝；无 `zeroize` crate | `byok.rs:46-54,65-99`（尤其 `:75-83`）；Cargo 无 zeroize | 密钥在堆内存残留，违背“零残留” | ENT |
| P1-03 | BYOK 上传/探活只校验 session，不校验订阅/`byok_allowed`；门禁版 `upload_byok` 是死代码 | `commands.rs:8-13`；`byok.rs:27-43,65-99,172-211`；`server.mjs:263-306` | 无订阅仍可配置密钥；“BYOK 不豁免门禁”只对调用生效 | ENT + GW |
| P1-04 | Gate 拒绝原因被压扁为 `AG_GATE_DENIED` 固定文案；`suspended`/`no_subscription`/`byok_allowed=false`/`quota` 不可区分 | `turn_core_adapter.rs:47-71`；`turn.rs:170-180`；`AgentPanel.tsx:479` | 用户与客服无法判断原因 | ENT + AG |
| P1-05 | 订阅页无手动刷新；错误原文直出；门户按钮只在快照成功时出现；门禁横幅不能一键跳 `BILLING_PORTAL_URL` | `SettingsPlaceholders.tsx:599-629,642-648`；`AgentPanel.tsx:477-489` | 查询失败即死路；升级转化差 | ENT/FE |
| P1-06 | 遥测脱敏挡不住邮箱、相对路径、`/tmp` 等绝对路径、复合键（`prompt_text`/`document_title` 等）；命令对前端开放任意 meta | `telemetry.rs:127-177,217-241`；`commands.rs:174-187`；`lib.rs:964` | Opt-in 后存在红线级外带面 | ENT |
| P1-07 | 遥测发射器零调用方；`ent_telemetry_emit` 无人调用，端到端功能是死的 | `telemetry.rs:264`；`commands.rs:174`；`src/` grep 0 命中 | 功能未交付；无法验证合规 | ENT/FE |
| P1-08 | `/models` 无 Bearer，BYOK-only 用户空目录；空 200 清内存缓存但保留旧快照；`LIVE_SYNCED` 阻止后续刷新 | `gateway.rs:2911-2958,2994-3012`；`server.mjs:353-362` | 目录错误/陈旧；BYOK 用户看不到模型 | ENT + GW |
| P1-09 | ModelConfig 无 `byok_test_connection`、无刷新；`build` 能力槽无消费点；17 控件仅 3 个直接后端闭环 | `ModelConfig.tsx:1-457`；`Composer.tsx:595`；`Editor.tsx:2201,3803`；`agService.ts:1881` | “代理构建”配置无效；设置页保存未验证密钥 | ENT/FE |
| P1-10 | ACCT 认证运行时寄生在 ENT：ACCT 命令 100% 委托 `ent::gateway`；TokenVault/SESSION_* 全在 ENT；ACCT 只有类型 | `acct/commands.rs:6,19,43,57`；`gateway.rs:451-465,587-695` | 分层倒置、循环依赖、无法独立演进；Keychain 未实现 | ENT + ACCT + SYS |
| P1-11 | dev 网关登录不校验密码，任意 email 发 token；无 refresh/logout 路由 | `auth.mjs:18-24`；`server.mjs:249-253`；`A-GW-M-D-01:263-264` | 生产认证未实现；客户端 `ENT_AUTH_DENIED` 分支不可测 | GW/CLOUD |
| P1-12 | `probe_model_capabilities` 遇 401 静默返回 `Unknown`，不清 token/不提示重认证 | `gateway.rs:2842-2853`；`ag/attachments.rs:730` | 视觉能力探测无效且掩盖登录过期 | ENT |

### P2（18 项，择要）

1. **402/403 未分类**（`gateway.rs:84-124`）；5xx 重试策略依赖 `is_transient_http_retryable`，402 落 Unknown。
2. **`done.stop_reason` 白名单**（`gateway.rs:954-959`）与 provider 原始枚举漂移；`insufficient_system_resource` 等会让成功流失败。
3. **SSE 解析过严**：拒绝 `id:`/`retry:`/`: keep-alive`/多行 data（`gateway.rs:871-1006`）。
4. **非 2xx `Retry-After` header 解析是死代码**，`classify_gateway_error(&err,None)` 未使用（`gateway.rs:1848-1861,1901`）。
5. **`classify_gateway_error` 对 provider 401 会判 AuthExpired**（`gateway.rs:85-86`），当前无外部消费者，属潜在误清会话风险。
6. **模型目录空/陈旧**：空 200 清缓存、快照不写、`LIVE_SYNCED` 阻止刷新（`gateway.rs:2950-2958,2994-3012`）。
7. **目录字段双向漂移**：客户端读 `reasoningDominantPercent/suggestedChunkChars`，网关不发；网关发多个无人读 capabilities（`prompt_runtime.rs:229-246` ↔ `model_catalog.mjs:11-36`）。
8. **`max_tokens_tier` 只发 compact/standard**，网关四档（`gateway.rs:1560-1568` ↔ `providers.mjs:330`）。
9. **BYOK provider 未校验**：删除路径直接拼 URL（`byok.rs:143-146`）；网关 DELETE 不校验值且总 `{ok:true}`（`server.mjs:339-350`）。
10. **`SessionToken`/`TokenVault` 无 Drop 清零**；`clear()` 仅置 None（`acct/token.rs:73-75`）。
11. **遥测持久化在 `$HOME/.binder` 而非 app_data_dir**；`set_opt_in` 无路径时只改内存（`telemetry.rs:42-53,85-98`）；上传是 await 不是 fire-and-forget（`telemetry.rs:282-302`）。
12. **PCG 未登记 ENT 商业能力**：8 capabilities / 34 variants 中无 `CAP-ENT-*`；门禁/订阅/BYOK/遥测未成为独立能力（见 Q8）。
13. **`usage` 不记 BYOK**、无 `/usage` 端点、无 BYOK 标记（`server.mjs:529-532`；`usage.mjs:6-12`）。
14. **`BILLING_PORTAL_URL` 硬编码**（`SettingsPlaceholders.tsx:575`）；`BillingSettingsView` 仍在 `SettingsPlaceholders.tsx:594-696`；导航 `live:true` 与“后续版本”文案矛盾（`SettingsModal.tsx:49-54`）。
15. **`AgentPanel` 门禁横幅只看 active session 最新错误**（`AgentPanel.tsx:142-169`）；切 tab 后不可见。
16. **`model_io` 明文审计**在 debug+显式 env 下写 prompt/输出（`gateway.rs:1246-1324`；`dev_log.rs:424-429`），0600 但仍是本机明文隐私面。
17. **文档/端点漂移**：`/ai/stream` 仅存于注释（`gateway.rs:523`）；文档 `session_token`/`{provider,key}`/unified StreamEvent 与实现不一致；`/auth/token/refresh` 缺失。
18. **工作区切换统一取消未实现**（未找到路径；需产品确认）。

---

## 3. `gateway.rs` 拆分与 ACCT 边界契约草案

### 3.1 目标形态

见 §2.5 目录。原则：

1. **行为不变**：先纯移动 + `pub use`，不做逻辑修正；修正另开任务。
2. **单向依赖**：`ent -> acct`（仅 `SessionPort` trait），`acct -> ent` 归零；`ag -> ent` 保持。
3. **错误码/命令名不变**：`ENT_NO_TOKEN`、`ENT_GATE_*`、`byok_upload` 等保持，前端无需改。
4. **测试随模块走**：`prod_auth_tests` 迁 ACCT；SSE/目录/门禁测试留 ENT。
5. **build identity 去 ENT 化**：`include_str!` 列表移到 AG 构建信息模块，避免 ENT 反向绑定 AG 源码。

### 3.2 ACCT ↔ ENT 契约（建议由 SYS 仲裁）

```rust
// acct 侧提供，ENT 只依赖 trait，不接触静态 vault
pub trait SessionPort: Send + Sync {
    fn status(&self) -> AuthStatus;                    // 脱敏
    fn peek_token(&self) -> Option<SessionToken>;      // 仅供上送服务端裁决
    async fn ensure_token(&self) -> Result<SessionToken, IpcError>;
    fn on_unauthorized(&self);                         // 401：清 vault + 转未认证
    async fn login(&self, email: &str, password: &str) -> Result<AuthStatus, IpcError>;
    fn logout(&self);
}
```

- `ent/gate.rs`、`ent/stream.rs`、`ent/commands.rs` 接收 `&dyn SessionPort`；不再 `use crate::acct::token::TokenVault` 的实例。
- `acct/commands.rs` 自己持有 `AuthService`，命令 `acct_status/login/logout` 不再委托 `ent::gateway`。
- 401 语义：ENT 的 `normalize_gateway_http_error` 调 `session.on_unauthorized()`；`ENT_NO_TOKEN` 仍由 ACCT 产出。
- 订阅快照 `ent_subscription_status` 只依赖 `SessionPort::ensure_token`，不读 vault。
- BYOK 全链路依赖同一 `SessionPort`，但**额外**需要订阅校验（P1-03 修复时在 ENT 侧先 `check_gate`/`subscription` 判定，或网关 `/byok/keys` 增加 `checkGate`）。
- 与 `acctStore.ts` 的边界：前端订阅切片继续只读；`acctStore` 不缓存 token；`BillingSettingsView` 只消费 `entSubscriptionStatus`。
- SYS 仲裁点：`lib.rs` 命令注册（本组禁改）、`acctStore.ts` 共享、`gateway.rs` 认证段拆分、错误码契约。

### 3.3 迁移顺序（建议）

1. **冻结基线**：保留当前 48 ENT + 9 SettingsModal + 49 dev-gateway 结果。
2. **ACCT 内部先落 `AuthService`/`SessionPort`**，ENT 暂不切；新增测试。
3. **ENT 注入 trait**：`gate.rs`/`stream.rs`/`commands.rs` 改为 trait 调用；保留薄适配器兼容旧路径。
4. **迁 `prod_auth_tests` 到 ACCT**；ENT 删除 auth 静态与函数。
5. **拆除 `acct -> ent` 反向依赖**；`acct/commands.rs` 只依赖 `AuthService`。
6. **再拆 `gateway.rs`**（或与 3 并行，但 auth 段先走）。

**验收门槛：** `cargo test --lib -- ent::...` 与 ACCT 测试全绿；`acct_status/login/logout` 命令行为不变；401/429/reauth 集成测试通过；`git diff` 只含移动/重命名，无行为改动。

---

## 4. 未验证 / 验证边界（诚实声明）

1. **未启动 dev gateway 做真实端到端联调**：本审计只跑单测/静态；429 门禁拒绝、BYOK 上传、订阅查询的线上行为来自代码路径推导，未用真实 HTTP 观测。
2. **未做内存取证**：BYOK “未清零”是代码级结论，未用分配器/内存 dump 验证残留字节。
3. **未做并发压力测试**：锁竞争/连接池抖动是静态评估，未跑高并发。
4. **未做 UI 浏览器实测**：ModelConfig/Billing 的视觉/交互只读了代码 + SettingsModal 单测；未在 Tauri WebView 点击验证。
5. **工作区切换取消**：未找到统一取消路径，未做运行时验证；需产品确认预期。
6. **生产 HTTPS 网关**：只跑了 `validate_prod_gateway_url` 单测；未连真实 prod/staging。
7. **遥测端到端**：发射器无调用方，未产生真实事件；网关 ingest 只有测试数据。
8. **ACCT Keychain**：`acct/token.rs` 自述“Keychain 后端为实现期接入”，当前是内存建模；未验证系统 Keychain。

---

## 5. 零仓库改动证据

审计结束时（2026-12-08 07:59 America/Mexico_City）：

```text
$ git status --porcelain -- src-tauri/src/ent src/components/ag/ModelConfig.tsx \
    src/services/entService.ts src/store/acctStore.ts \
    src/components/settings/SettingsPlaceholders.tsx
（空）

$ git diff --stat -- src-tauri/src/ent src/components/ag/ModelConfig.tsx \
    src/services/entService.ts src/store/acctStore.ts \
    src/components/settings/SettingsPlaceholders.tsx
（空）
```

- 本审计只创建 `/tmp/ent-audit/ent-fullstack-audit-2026-12-08.md` 与 `/tmp/ent-audit/governance-audit.json`，均在仓库外。
- 工作树整体有 33 项并行组改动（ED/PRV/EMB/AG/SYS），审计开始前已存在并在审计期间变化；**ENT 路径零改动**。未执行 `git commit`、`git add`、`git checkout`、`git stash`。

---

## 6. 附：关键命令输出摘录

```text
$ wc -l src-tauri/src/ent/*.rs
  246 byok.rs
  226 commands.rs
 5317 gateway.rs
   20 mod.rs
  425 telemetry.rs
   88 usage.rs

$ cargo test ... --lib -- ent::byok:: ent::commands:: ent::gateway:: ent::telemetry:: ent::usage::
test result: ok. 48 passed; 0 failed; 0 ignored; 0 measured; 977 filtered out

$ npx vitest run src/components/settings/SettingsModal.test.tsx
Test Files  1 passed (1)
Tests       9 passed (9)

$ cd cloud/dev-gateway && npx vitest run --config vitest.config.mjs
Test Files  2 passed (2)
Tests       49 passed (49)

$ npm run test:inventory
| ENT | critical | 8 | 89 | unit:8 | 0/0 → 0 |

$ npm run test:governance
Test Files  1 failed (1)
Tests       1 failed | 29 passed (30)

$ npm run governance:audit
status: failed
- worktree diff ownership: 31 changed files, unowned [...], forbidden [...]
- test governance registry and inventory: TEST_SOURCE_OWNER_MISSING
  file: src/services/uiUdeBridgeHandlers.ts
- product_capability: passed (8 capabilities / 34 variants)
```

---

## 7. 最终裁决

1. **三红线**：X-SEQ-001 **PASS（有条件）**；X-FORBID-001 **PARTIAL**；X-FORBID-002 **PASS**。无 P0 绕过。
2. **主链路**：门禁/流式主路径真实闭环，48 个 ENT Rust 测试全过，9 个 SettingsModal 测试、49 个 dev-gateway 测试、4 个 web_research 测试全过，`tsc` 干净。
3. **商业化 UX**：拒绝原因不可解释、429 硬拒重试、无刷新/无门户直跳、BYOK 无订阅门控与零残留不成立——**放行前必须清 P1-01/03/04/05/09**。
4. **治理**：ENT 前端 0 资产、PCG 无 ENT 能力登记；全局 governance audit 因并行组未提交工作树为红，非 ENT 归因。
5. **建议下一轮**：先做 P1-01（拒绝语义）、P1-03（BYOK 订阅门控）、P1-02（密钥清零）三项；再做 `gateway.rs` 拆分 + ACCT 边界（需 SYS 仲裁），最后补 ENT 前端测试与 PCG 能力登记。**本轮不写代码。**
