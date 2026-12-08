# Binder ACCT 账号与会话 · 全栈只读深度审计

- 文档编号：ACCT-AUDIT-2026-12-08
- 文档状态：审计报告（只读，不作为规则 SSOT）
- 审计对象：ACCT（账号、认证、会话云端认证客户端）及其与 ENT / AG / SYS 的交接面
- 审计基线：`b1a5e51c`（审计开始时为 `3b6961e0`；期间并行工作组提交使 HEAD 前进，ACCT/ENT/cloud/Cargo 相关文件未变，详见 §9）
- 审计时间：2026-12-08（America/Mexico_City）
- 结论摘要：**CONDITIONAL GO（允许立项，不允许宣称 ACCT 生产就绪）**。6 项重点疑点中 5 项确认、1 项部分证伪；另发现 2 项同级 P0：生产 HTTPS 无 TLS 后端、AG 终态事件丢弃 `reauth_required` 导致过期会话被误判为配额拒绝。

> 证据标记：[实跑] 本次实际执行；[静态] 代码/文档/依赖静态核验；[推断] 由代码路径推导但未真机复现；[未验证] 受环境或只读约束未执行。

---

## §0 一页纸裁决

### 0.1 总体判定

| 维度 | 判定 | 说明 |
|---|---|---|
| 本地功能不被认证阻断 | **通过** | 未认证/断网不影响编辑、预览、导出；门禁拒绝不阻塞本地保存 |
| 会话生命周期语义 | **基本通过** | 登录/登出/401 清会话与 SM-SYS-01 一致；但服务端撤销、续期缺失 |
| 会话令牌安全持有 | **不通过** | 仅进程内内存持有；Keychain 未实现；`BR-ACCT-DATA-001` 的系统级安全存储要求未满足 |
| 生产认证可用性 | **不通过** | `reqwest` 未启用任何 TLS 后端，生产 HTTPS 网关不可达；生产登录链路无法成立 |
| `reauth_required` 全局闭环 | **不通过** | 启动不拉状态；无全局 UI；AG 门禁过期路径被误判为配额；终端事件丢 `reauth_required` |
| 模块边界 | **不通过** | 约 273 行 ACCT 运行时状态/函数寄生在 `ent/gateway.rs`；ACCT 与 ENT 形成模块环（`X-FORBID-003`） |
| 测试与治理登记 | **部分通过** | Rust/前端基线实跑全绿；但 ACCT `test_globs` 为空、前端 0/0、PCG 无 ACCT 能力、关键链路无测试 |
| 文档与实现一致性 | **部分通过** | L1/L2 契约清晰；但 `acct.on_session_change` 未实现、G1/G2 未闭合却宣称 G4、L3 引用失配 |

**裁决：确认立项，但必须按 P0 止血后再进入 P1；在 P0 全部通过前，Release 构建不得启用真实云端认证。**

### 0.2 六项重点疑点逐项裁决

| # | 疑点 | 裁决 | 关键证据 | 影响 |
|---|---|---|---|---|
| 1 | Keychain 缺失 | **确认** | `src-tauri/src/acct/token.rs:32-34` 仅 `Option<SessionToken>`；`Cargo.toml` 无 `keyring`/`security-framework`/`zeroize` | 重启丢失会话；违反 `BR-ACCT-DATA-001`；G4 声明与实现不符 |
| 2 | 无 `/auth/refresh` 续期 | **确认** | `cloud/dev-gateway/server.mjs:249-253` 仅 `/auth/login`；`auth.mjs` 无 refresh；`TokenVault::renew` 仅测试使用 | 24h 后硬过期；无临期刷新；用户被动掉线 |
| 3 | 登出无服务端撤销 | **确认** | `auth.mjs:38-40` 有 `logout()` 但 `server.mjs:14` 只导入 `login, verifyToken`，无 `/auth/logout` 路由；客户端 `logout_session()` 只清本地 | 旧会话令牌在 TTL 内仍有效；账号切换后旧会话不失效 |
| 4 | `reauth_required` 全局 UI 闭环断层 | **确认（且更严重）** | `App.tsx:65-70` 只注册回调不拉状态；`ipcClient.ts:103-109` 仅 `dispatch` 路径触发；`ag/turn_events.rs:1601-1614` 终端事件不带 `reauth_required`；`AgentPanel.tsx:24-29` 把 `AG_GATE_DENIED` 归入配额 | 过期会话在 AI 回合被提示“订阅/额度”而非登录；无全局重认证入口 |
| 5 | ACCT 寄生于 `ent/gateway.rs` | **确认** | `ent/gateway.rs:451-520, 587-713, 744-815`；`acct/commands.rs:6,19,43,57` 反向依赖 ENT；`X-FORBID-003` 要求无环 | ACCT 不可独立演进；认证改动需 ENT 文件 Owner 协审；架构约束被违反 |
| 6 | 前端专测真空 | **部分证伪 / 治理真空确认** | `SettingsModal.test.tsx` 9/9、`AgentUI.test.tsx` 97/97 实跑通过；但 ACCT `test_globs: []`、`baseline_frontend_test_files: 0`（`test-governance.json:527-541`），无独立 ACCT 测试文件 | “完全无测试”不成立；但 ACCT 归属、启动/事件/AG 过期/Keychain/续期/撤销测试确实真空 |

### 0.3 P0 止血清单（★ = 本次新增或升级的阻断点）

| 编号 | P0 项 | 退出标准 |
|---|---|---|
| P0-0 ★ | 生产 HTTPS 传输：为 `reqwest` 启用 TLS（建议 `rustls-tls`），补 HTTPS 连接测试 | Release 构建可连接真实 HTTPS 网关；无明文回退 |
| P0-1 | 系统级安全存储：Keychain 后端 + `zeroize` + 启动恢复 + 登出删除 | 签名构建重启后认证态恢复；Keychain 无残留；单测不污染本机 |
| P0-2 | 会话续期：云端 `/auth/refresh` + 客户端临期单飞刷新 + `expiresAt` 跟踪 | 24h 边界前自动续期；续期失败清会话并触发重认证 |
| P0-3 | 登出撤销：云端 `/auth/logout` + 客户端调用 + 旧会话立即失效 | 登出后旧令牌请求返回 401；账号切换旧会话失效 |
| P0-4 ★ | 全局 `reauth_required` 闭环：AG 终态保留 `reauth_required`；按标志分流；启动拉 `acct_status`；全局提示/登录入口；后端会话变更事件 | 过期会话 1 次点击可到登录；不误报配额；断网不弹认证；多入口状态一致 |

> P0-0/P0-4 涉及 `Cargo.toml`、`ent/gateway.rs`、`lib.rs`、AG 事件载荷或 `AgentPanel.tsx`，按角色边界须先提契约方案交 SYS/AG 协审（§7.4）。
>
> 架构解耦（M0/M1）归 P1-1，不纳入 P0 退出标准；但建议在 P0 触碰同一文件时先落 M0 门面，避免二次搬迁。

### 0.4 需人类先拍板的产品决策

1. 认证方式：邮箱密码 / OAuth / 魔法链接（ACCT-01 仍未决，当前 UI 已假设邮箱+密码）。
2. 个人账户门户 URL 与配置策略：域名、路径、构建期注入还是运行期配置；桌面端哪些入口外链。
3. 离线宽限期：断网时认证态如何呈现、是否允许“稍后重认证”、宽限多久。
4. 会话持久化与账号切换：是否跨重启保持；切换账号是否要求先登出并撤销旧会话。
5. 会话令牌 TTL / 刷新窗口 / 轮换 / 服务端撤销策略（dev 当前 24h）。
6. MSRV 与依赖策略：保持 Rust 1.77（锁旧版 Keychain 依赖）还是提升到 1.85/1.88。

---

## §1 审计范围、方法与基线

### 1.1 阅读与核验范围

- 文档：`docs/01_modules/ACCT/A-ACCT-{M-D,M-T,I-P}-01*.md`、`docs/01_modules/SYS/A-SYS-I-P-03_云接口契约.md`、`A-SYS-C-T-01`、`A-SYS-I-P-02`、ENT L2、APC、ADU/ADP/AGENTS、ADUS 相关行、`.governance/issues/{ACCT-SETTINGS-UI-01,PROD-AUTH-CUTOVER-01,SUBSCRIPTION-STATUS-01,AG-GATE-UX-01}.md`、归档 L3 计划（仅作历史对照）。
- 代码：`src-tauri/src/acct/**`、`src-tauri/src/ent/{gateway,byok,commands,telemetry}.rs`、`src-tauri/src/ag/{turn_core_adapter,turn_events,turn_loop_provider}.rs`、`src-tauri/src/session/mod.rs`、`src-tauri/src/lib.rs`、`src/services/{acctService,ipcClient,agService,entService}.ts`、`src/store/{acctStore,agStore,modelStore}.ts`、`src/shell/{App,Workbench,Welcome}.tsx`、`src/components/{settings,ag,shell}/**`。
- 云端：`cloud/dev-gateway/{server.mjs,auth.mjs,gate.mjs,README.md,vitest.config.mjs}` 及测试清单。
- 依赖/构建：`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`cargo tree`、`src-tauri/tauri.conf.json`、`src-tauri/entitlements.plist`、`.github/workflows/{ci,release-macos}.yml`。
- 治理：`.governance/test-governance.json`、`.governance/product-capability-registry.json`、`.governance/function-ledger.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`。

### 1.2 实跑命令与结果

| 命令 | 结果 | 说明 |
|---|---|---|
| `cargo test --manifest-path src-tauri/Cargo.toml --lib -- acct::` | **5 passed / 0 failed**（1019 filtered） | ACCT 仅 5 个专用单测 |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ent::gateway::` | **39 passed / 0 failed**（985 filtered） | 含 5 个 `prod_auth_tests`；非 ACCT 专属 |
| `npx vitest run src/components/settings/SettingsModal.test.tsx` | **9 passed / 9** | 含 S2 账户/订阅投影、S3 设置直达 |
| `npx tsc --noEmit` | **exit 0** | 类型检查通过 |
| `npx vitest run src/components/ag/AgentUI.test.tsx` | **97 passed / 97** | 追加核验；含 4 个 S3 门禁分流用例 |
| `cargo test --lib -- ipc::system_tests` | **13 passed / 0 failed** | 追加核验；含命令白名单/注册表双向校验 |
| `npm run test:inventory` | 通过 | ACCT：3 个资产 / 44 用例 / `unit:3` / 前端 `0/0 → 0` |

环境：macOS arm64，`rustc 1.91.1`，`cargo 1.91.1`，Node `v23.11.0`，Vitest `3.2.6`，基线 HEAD `b1a5e51c`。

### 1.3 只读声明

- 本会话未修改仓库文件、未执行 `git commit`、未暂存、未回滚他人改动。
- 报告仅写入 `/tmp/acct-audit/`；测试仅产生 gitignored 构建/缓存产物。
- 审计期间仓库由并行工作组推进（`3b6961e0 → b1a5e51c`）；已核对 `src-tauri/src/acct/**`、`ent/gateway.rs`、ACCT 前端、`cloud/dev-gateway/**`、`Cargo.toml/lock` 在两次 HEAD 间无差异。详见 §9。

---

## §2 契约与云端对齐核验

### 2.1 文档声明的契约（ACCT 客户端侧）

| 契约点 | 文档依据 | 语义 |
|---|---|---|
| 登录 | `A-ACCT-M-D-01 §4 AC1`、`A-ACCT-I-P-01 §2` | `acct_login(email,password)`；成功持有 SessionToken；失败统一错误形状 |
| 续期 | `A-ACCT-M-D-01 §4 AC1 step 2`、`A-ACCT-M-T-01 §3`、`A-SYS-I-P-03 §7` | 令牌临期/失效前按云契约刷新；失败转未认证并清旧令牌 |
| 登出 | `A-ACCT-M-D-01 §4 AC1 step 3`、`A-SYS-I-P-03 §7` | 清除会话与本地令牌；无残留 |
| 状态查询 | `A-ACCT-I-P-01 §2` | `acct.status` 返回脱敏认证态/账号/mode；不含令牌明文 |
| 变更通知 | `A-ACCT-I-P-01 §2` | `acct.on_session_change` 事件；sessionExpire 可靠触发重认证 |
| 安全存储 | `A-ACCT-M-T-01 §3 BR-ACCT-DATA-001` | 必须经系统级安全存储（macOS 优先 Keychain）；不明文落盘/日志；登出/过期无残留 |
| dev/prod 边界 | `A-ACCT-M-T-01 §3.1 BR-ACCT-DATA-002` | prod 无令牌返回 `ENT_NO_TOKEN`；HTTPS/非 loopback；401 清库不重试 |
| 前端投影 | `A-ACCT-M-T-01 §3.1 S2` | 只投影 `authenticated/account/mode/reauthRequired/subscription`；不持久化凭证 |

### 2.2 本地 dev-gateway 实际提供的 `/auth/*`

| 端点 | 是否存在 | 实际行为 | 证据 |
|---|---|---|---|
| `POST /auth/login` | **是** | `{email?}` → `{token,userId,expiresAt}`；任意 email 即发令牌，**不校验 password**；TTL 24h；写 SQLite `sessions` | `server.mjs:249-253`、`auth.mjs:7,18-24`、README:26 |
| `POST /auth/refresh` | **否** | 无路由、无实现 | `server.mjs` 全量 grep 无 `refresh` |
| `POST /auth/logout` | **否** | `auth.mjs:38-40` 有 `logout()`，但 `server.mjs:14` 只导入 `login, verifyToken`，未注册路由 | `server.mjs:14,249-253` |
| `GET /auth/me` | **否** | 无账号资料端点；登录响应仅 `userId`，无 email/displayName | `server.mjs` 路由表、`auth.mjs:18-24` |
| OAuth / 验证码 / 魔法链接 | **否** | 无任何 `/auth/oauth/*`、`/auth/code` 等 | 路由表全量 |
| `expiresAt` 字段 | **是（登录响应）** | epoch ms；客户端未读取、未存储、未用于刷新 | `auth.mjs:23`；Rust 侧仅取 `token`（`ent/gateway.rs:648-655`） |

> 结论：云端契约的“续期/登出”两项在本地网关完全没有可调用的 wire 端点；当前所谓“认证联调”只覆盖了登录与门禁拒绝。

### 2.3 契约与实现差异（ACCT 接口层）

| 接口/语义 | 文档 | 实现 | 判定 |
|---|---|---|---|
| `acct.status` | 脱敏认证态 | `gateway::auth_status()` 返回 `authenticated/account/mode` | **一致**（字段少但文档未要求更多） |
| `acct.login` | email+password | `acct_login` → `gateway::login_with_credentials` → `POST /auth/login` | **部分一致**：dev 网关忽略 password；真实认证方式未定 |
| `acct.logout` | 清会话与本地令牌 | 清内存 TokenVault + 账号投影；无服务端撤销 | **本地一致，服务端缺失** |
| `acct.on_session_change` | 事件通知 | **不存在**：无 Tauri emit、无前端 listen | **未实现** |
| 续期 | 按云契约刷新 | `TokenVault::renew` 仅测试调用；无 HTTP 刷新 | **未实现** |
| 令牌安全存储 | Keychain | 内存 `Option<SessionToken>` | **未实现** |
| 401 清库不重试 | `BR-ACCT-DATA-002` | `normalize_gateway_http_error`/`check_gate_detailed` 清库；不自动重试 | **基本一致**（`must_clear_token` 未接线，见 §4） |
| prod HTTPS | `BR-ACCT-DATA-002` | `resolve_gateway_base_url` 强制 HTTPS；但 `reqwest` 无 TLS 后端 | **契约有、能力无**（P0-0） |

**X-FORBID-001 核验（正向结论）**：`src-tauri/src/acct/**` 未发现 provider 密钥类型、落盘路径或日志路径；`acct` 只持有 SessionToken。BYOK 密钥由 ENT 一次性上送、不归 ACCT；本审计未发现 ACCT 侧持有/落地 provider 密钥。

### 2.4 新增发现（超出 SYS 六项）

#### A-01（Critical）生产 HTTPS 无 TLS 后端

- `src-tauri/Cargo.toml:32`：`reqwest = { version = "0.12", default-features = false, features = ["json", "stream"] }`。
- `cargo tree -f "{p} {f}"` 显示：`reqwest v0.12.28 json,stream`；`Cargo.lock` 无 `rustls` / `native-tls` / `hyper-tls`。
- `resolve_gateway_base_url()` 在 prod 只接受 `https://` 且拒绝 localhost（`ent/gateway.rs:356-403`），因此 Release 构建的认证/门禁请求没有可用传输后端。
- `Cargo.toml:30-31` 注释也承认“正式版迁独立仓时按需补 TLS”——这不是“待优化”，而是当前生产认证链路的阻断项。
- **影响**：生产 `acct_login`、`/gate/check`、`/invoke/stream` 均无法建立 HTTPS；发布构建不可用。
- **证据等级**：静态依赖分析 + `cargo tree`；未在运行时对真实 HTTPS 网关发起请求验证（无生产网关），但 TLS 后端缺失是编译期事实。
- **建议**：P0-0 启用 `rustls-tls`（或 `native-tls`），补 HTTPS 端到端测试；与 SYS 协审 Cargo 变更。

#### A-02（High）`expiresAt` 被丢弃，24h 硬过期

- 云端返回 `expiresAt`（`auth.mjs:23`），客户端只取 `token`（`ent/gateway.rs:648-655`）。
- 无本地过期时间、无临期刷新、无“即将过期”提示；24h 后下一次请求才 401。
- 对长时间开着的桌面应用，表现为“突然所有 AI 调用失败”，且进入 §5 的错误分流缺陷。

#### A-03（High）登录响应无账号权威字段，客户端用输入 email 代替

- 登录响应仅 `userId`；客户端把调用方输入的 email 写入 `SESSION_ACCOUNT`（`ent/gateway.rs:657-659`），用于脱敏展示。
- 若服务端做邮箱规范化/别名/大小写处理，桌面端展示可能与真实账号不一致；桌面端无法从服务端拉取权威账号资料。
- **建议**：`/auth/me` 或登录响应增加 `account`（脱敏/权威），或在 `acct.status` 中由服务端提供；与门户跳转配合。

#### A-04（Medium）认证方式未定，但 UI/命令已锁定邮箱+密码

- `A-ACCT-M-D-01 §7 ACCT-01` 明确认证方式由云端 AUTH 决定；当前 `acct_login(email,password)` 与设置页表单已假设密码。
- dev 网关对 password 完全忽略（`auth.mjs:18-24`），无法验证密码失败、锁定、验证码等真实语义。
- **影响**：若最终选 OAuth/魔法链接，登录 UI、命令签名、错误码、测试都要改。
- **建议**：人类先拍板 D1；在决定前，UI 标注“开发/预览”或改为中立的“登录”入口。

#### A-05（Medium）无服务端会话撤销/轮换

- `sessions` 表按 `token` 存储（`auth.mjs:9-12`）；登出未删除行，TTL 内仍有效。
- 无 refresh token、无 rotation、无“撤销全部会话”用户端点。
- 账号切换只覆盖本地 `TOKEN_VAULT`（`ent/gateway.rs:656-660`），旧令牌仍可被使用。
- **建议**：P0-3 `/auth/logout` + 删除 session 行；P1 增加会话列表/撤销（门户/管理端）。

#### A-06（Low/Medium）`/auth/me` 缺失不是硬阻断，但影响账号展示与门户交接

- 当前桌面端只展示输入 email 的脱敏值；个人资料/安全/设备/注销归门户（`A-ACCT-M-D-01 §3`）。若门户需要 SSO/一次性交接票据，需新增契约；当前没有。

#### A-07（Medium，云端安全债务）会话令牌明文入库 + `?token=` 查询参数

- `auth.mjs:9-12` 把会话令牌原文写入 SQLite `sessions.token`；数据库泄露即可直接复用会话。生产应存哈希（或至少加密）并支持撤销。
- `server.mjs:225-247` 的 `/subscription/status` 同时接受 `Authorization: Bearer` 与 `?token=`；查询参数可能进入访问日志/代理日志。生产应只允许 Bearer，并在网关层禁止令牌入日志。
- 这两项归云端 AUTH/GW 实现，但直接影响 ACCT 的“会话令牌安全”验收；P0-2/P0-3 落地时一并修。

---

## §3 Keychain 安全存储方案评估

### 3.1 现状

| 项 | 事实 | 证据 |
|---|---|---|
| 存储介质 | 进程内 `Option<SessionToken>`（`String`） | `src-tauri/src/acct/token.rs:11,32-34` |
| 持久化 | 无；应用重启即丢 | 同上；`lib.rs` setup 未初始化/恢复令牌（`lib.rs:862-913`） |
| 依赖 | 无 `keyring`、无 `security-framework`、无 `zeroize` | `Cargo.toml`；`Cargo.lock`；`cargo tree` |
| 清零 | `clear()` 置 `None`，依赖 `Drop` 普通释放；无 `zeroize` | `token.rs:73-75` |
| 日志/Debug | `SessionToken` Debug 脱敏 | `token.rs:24-28` |
| 明文落盘 | 未发现令牌写 db/fs/log | 静态扫描 `acct/**`；`TokenVault` 无 fs 依赖 |
| 规则声明 | `BR-ACCT-DATA-001` 要求系统级安全存储 | `A-ACCT-M-T-01:45-48` |
| 实现自述 | 注释明确“Keychain 后端为实现期接入……以内存持有建模安全存储语义” | `token.rs:6-7` |
| G4 声明 | `acct/mod.rs:3` 写“G4 已落（全 2 规则）”；归档 L3 计划把 PI-ACCT-02 标 ✅ G4 并验收“Keychain + 内存无残留” | `acct/mod.rs:3`、`docs/.archive/.../X-ACCT-X-L-01:46-50` |

**判定**：这不是“密钥泄露”型缺陷（当前没有明文落盘），而是**安全存储规则未实现 + 会话不可持久化 + G4 完成声明失真**。Keychain 是已登记的实现期债务（ACCT-02），但该债务与“G4 已落”的状态声明冲突，必须在治理上降级/重开，而不是继续按已完成对外表述。

### 3.2 候选方案对比（按项目 MSRV 1.77 评估）

| 方案 | 最新可用版本 | MSRV | 优点 | 缺点/风险 |
|---|---|---|---|---|
| `keyring` 3.6.3（`apple-native`） | 3.6.3 | **1.75** | API 简单（`Entry::new` + `set_password/get_password/delete_credential`）；自带 `keyring::mock` 内存凭证库，测试不碰本机 Keychain；macOS 走 `security-framework` | 依赖 `security-framework ^3`，解析可能选 3.7（MSRV 1.85），需锁 `=3.6.0` 或提升 MSRV；4.x 已重构，不适用 |
| `keyring` 4.2.0 | 4.2.0 | **1.88** | 最新、模块化 | 需要 Rust 1.88 + edition 2024；与 `rust-version = "1.77"` 不符；迁移成本高 |
| `security-framework` 3.6.0 直用 | 3.6.0 | **1.72** | 无额外抽象；可控 `SecItem`/`SecKeychain` | 需要自己写 API/错误映射/测试替身；3.7.0 MSRV 1.85，需锁版本 |
| `security-framework` 3.7.0 | 3.7.0 | **1.85** | 最新绑定 | 超出声明 MSRV；仍要自己实现 |
| `zeroize` 1.8.2 | 1.8.2 | **1.60** | 内存清零，稳定 | 1.9.x MSRV 1.85；需与锁版本策略一起定 |

**推荐（保持 MSRV 1.77）**：
- `keyring = { version = "3.6.3", default-features = false, features = ["apple-native"] }`
- `security-framework = "=3.6.0"`（显式锁，防止 `^3` 解析到 3.7）
- `zeroize = "1.8.2"`（或 `1.8`，避免 1.9 的 1.85 MSRV）
- 仅 macOS 编译 Keychain 后端；其他平台保留 `MemorySecretStore` 占位。

**备选（人类同意提升 MSRV 到 1.85）**：
- `security-framework = "3.7"` + `zeroize = "1.9"` + 自写 Keychain 后端；或 `keyring 4.2` + Rust 1.88。需要同步 `Cargo.toml` 的 `rust-version`、CI、发布文档。

> 说明：`keyring 3.6.3` 的 `mock` 模块在 docs.rs 可见，`set_default_credential_builder(keyring::mock::default_credential_builder())` 可让单元/集成测试完全走内存；这比“测试时写真实 Keychain 再清理”更可靠。若不想依赖全局 builder，建议自建 `SecretStore` trait（见 3.3）。

### 3.3 推荐架构（最小改动、可测试）

```rust
// acct/secret_store.rs（新）
pub trait SecretStore: Send + Sync {
    fn load(&self) -> Result<Option<String>, SecretStoreError>;
    fn save(&self, token: &str) -> Result<(), SecretStoreError>;
    fn delete(&self) -> Result<(), SecretStoreError>;
}

pub struct KeychainSecretStore { service: &'static str, account: &'static str }
pub struct MemorySecretStore { /* Mutex<Option<Zeroizing<String>>> */ }
```

- 服务名：`com.binder.app.acct`；生产/开发分环境：`com.binder.app.acct.prod` / `.dev`，避免 dev 令牌进入生产条目。
- 账户名：`session-token`（固定）；账号展示信息（脱敏 email）不放 Keychain，放应用数据目录的非敏感配置，或由 `/auth/me`/`acct.status` 重新获取。
- `TokenVault` 改为持有 `Box<dyn SecretStore>` + 内存缓存；`store()` 先 `save()` 再更新缓存；`clear()` 先 `delete()` 再清缓存（delete 失败不阻断本地清态，但要记录脱敏错误码）。
- 启动时 `load()`：成功→进入认证态并异步校验/刷新；失败/无条目→未认证；Keychain 被锁定/拒绝→fail-closed，返回可读错误，不静默降级到内存（prod）。
- `zeroize`：`SessionToken` 内部用 `Zeroizing<String>` 或实现 `Drop`；`store` 覆盖旧值前先清零；`current_token` 的临时副本用 `Zeroizing<String>`，请求结束即 drop；`acct_login` 的 password 参数在函数结束前清零。
- 错误码：`ACCT_KEYCHAIN_UNAVAILABLE` / `ACCT_KEYCHAIN_DENIED` / `ACCT_KEYCHAIN_CORRUPT`；前端提示“系统钥匙串不可用，请解锁后重试”，不提示“密码错误”。

### 3.4 测试隔离（不污染开发者本机）

| 层级 | 策略 |
|---|---|
| `TokenVault` 单测 | 注入 `MemorySecretStore`；不实例化 Keychain |
| `acct` 命令/集成测试 | 启动时把默认 builder 设为 `keyring::mock`（若用 keyring）或在 `AppState` 注入 `MemorySecretStore`；进程级串行锁，避免并行测试互相覆盖 |
| 真实 Keychain 冒烟 | 仅 `BINDER_KEYCHAIN_SMOKE=1` 时运行；唯一 service（含 PID/时间戳）；测试后 `delete_credential`；不清空用户其它条目；CI 默认不跑 |
| CI | macOS runner 登录钥匙串通常已解锁；但真实条目会跨测试残留，故默认 mock；发布验证单独跑冒烟 |
| 开发者本机 | 默认 mock/内存；只有显式环境变量才写真实 Keychain；文档注明“会看到一次系统授权弹窗” |

### 3.5 打包/签名/CI 兼容性

- 当前 `tauri.conf.json`：`identifier = com.binder.app`，`hardenedRuntime = true`，无 App Sandbox；`entitlements.plist` 只有网络客户端、用户选择文件、JIT、未签名可执行内存，**没有 keychain-access-groups**。
- 若使用 **file-based generic password**（`SecKeychainAddGenericPassword` / keyring 默认 macOS 路径）：非沙箱应用无需新增 entitlement；Developer ID 签名更新后 ACL 通常仍可访问；未签名/ad-hoc 开发构建在二进制变化后可能触发系统授权弹窗。
- 若使用 **data protection keychain / access groups**：需要 `keychain-access-groups` entitlement 与签名/描述文件配合；当前无此配置，不建议 P0 引入。
- Release workflow 已使用临时 keychain 做签名（`release-macos.yml:53-57`），那是构建签名钥匙串，与运行时用户 Keychain 无关；不会自动清理用户条目。
- CI `cargo test` 在 macOS runner 跑全量（`ci.yml:87`）；默认 mock 可避免弹窗/挂起；真实 Keychain 冒烟放发布验证。

### 3.6 迁移与回滚

1. 先加 `SecretStore` trait + `MemorySecretStore`，`TokenVault` 接受注入，行为与当前一致；测试全绿。
2. 加 `KeychainSecretStore`，`cfg(target_os = "macos")`；Release 默认 Keychain，Debug 默认内存（或 `BINDER_KEYCHAIN=1` 显式开启）。
3. 启动 `load()`；登录 `save()`；登出/401/续期失败 `delete()`。
4. 回滚开关：`BINDER_ACCT_STORE=memory|keychain`（仅调试/应急；prod 默认 keychain，不允许静默 memory）。
5. 旧版本无持久化数据，无需数据迁移；新版本首次登录写入。

---

## §4 ACCT ↔ ENT 解耦地图

### 4.1 `ent/gateway.rs` 中的 ACCT 状态与函数（基线 `b1a5e51c`，文件 5317 行）

| 类别 | 符号 | 行号 | 职责 | ACCT 归属判断 |
|---|---|---|---|---|
| 静态状态 | `TOKEN_VAULT` | 451 | 进程级令牌库 | **ACCT** |
| 静态状态 | `SESSION_ACCOUNT` | 452 | 脱敏账号投影 | **ACCT** |
| 静态状态 | `SESSION_STATE` | 453 | SM-SYS-01 会话段状态 | **ACCT 承接**（状态机 owner=SYS） |
| 访问器 | `token_vault()` | 455-457 | 初始化/取锁 | ACCT |
| 访问器 | `session_state()` | 459-461 | 初始化/取锁 | ACCT |
| 访问器 | `session_account()` | 463-465 | 初始化/取锁 | ACCT |
| 转移 | `transition_session()` | 467-471 | 调用 `acct_session::apply` | ACCT（委托 SYS） |
| 令牌读取 | `current_token()` | 473-481 | 克隆令牌给请求 | ACCT |
| 令牌写入 | `hold_token()` | 483-490 | 存入 TokenVault | ACCT |
| 脱敏 | `mask_account()` | 492-503 | email 脱敏 | ACCT |
| 状态查询 | `auth_status()` | 506-520 | `acct.status` 数据源 | **ACCT** |
| 取令牌 | `ensure_session_token()` | 588-598 | 缓存命中/无令牌/prod 拒绝/dev 自动登录 | **ACCT**（HTTP 登录为 ACCT） |
| 错误 | `token_required_error()` | 600-608 | `ENT_NO_TOKEN` + reauth | ACCT |
| 登录 | `login_with_credentials()` | 611-662 | `POST /auth/login` + 存令牌/账号/转移 | **ACCT** |
| 请求错误 | `request_failure()` | 664-678 | Auth/Gate 网络错误 | 混合（按 kind） |
| 清会话 | `clear_session_token()` | 681-689 | 清令牌/账号/转未认证 | **ACCT** |
| 登出 | `logout_session()` | 692-695 | 清会话 + Logout | **ACCT** |
| 错误归一 | `normalize_gateway_http_error()` | 699-713 | 401 清库 + 错误形状 | 混合（ENT 通用，401 部分 ACCT） |
| 门禁 401/reauth | `check_gate_detailed()` 内分支 | 746-815 | 401/`reauth_required` 清库/拒绝 | ENT 门禁，依赖 ACCT 清库 |
| 配置 | `dev_auth_enabled()` / `resolve_gateway_base_url()` / `validate_prod_gateway_url()` | 341-403 | dev/prod 边界 + URL | **SYS/ENT 配置**（不应由 ACCT 私有复制） |

**规模**：核心 ACCT 代码约 **273 行**（`449-520`、`587-713`、`744-815`，另加 import），占 5317 行文件的约 5%；但这是 ACCT 模块**全部运行时状态**，比 `acct` 目录 343 行（含测试）更核心。

### 4.2 调用关系（事实）

| 方向 | 调用方 | 被调方 | 证据 |
|---|---|---|---|
| ACCT → ENT | `acct/commands.rs` | `gateway::auth_status/login_with_credentials/logout_session` | `acct/commands.rs:6,19,43,57` |
| ENT → ACCT | `ent/gateway.rs` | `acct::session::apply`、`TokenVault`/`SessionToken` | `ent/gateway.rs:10-11,469,451-490` |
| ENT 其他 → ENT gateway | `ent/byok.rs`、`ent/commands.rs`、`ent/telemetry.rs` | `gateway::ensure_session_token()` | `byok.rs:67,104,147,177`；`commands.rs:59,79`；`telemetry.rs:293` |
| AG → ENT gateway | `ag/attachments.rs` | `gateway::ensure_session_token().ok()` | `ag/attachments.rs:730` |

> 结果：`acct` 与 `ent` **直接成环**。Rust 同 crate 允许，但 `X-FORBID-003`（模块依赖必须无环）不通过；现有棘轮测试只扫描 SYS 基础文件（`ipc/system_tests.rs:885-919`），没有覆盖 ACCT/ENT 环。

### 4.3 `acct/session.rs` 守卫函数接线状态

| 函数 | 行号 | 语义 | 是否真接线 | 证据 |
|---|---|---|---|---|
| `apply(state,event)` | 33-35 | 委托 SYS 状态机 | **是** | `ent/gateway.rs:469` 调用 |
| `is_authenticated(state)` | 19-21 | 状态派生 | **否（孤岛）** | 全仓仅本文件/测试使用 |
| `must_clear_token(prev,next)` | 47-49 | 转未认证才清令牌 | **否（孤岛）** | `clear_session_token()` 无条件清；全仓无调用 |
| `reauth_action(err)` | 61-67 | `reauth_required` 优先触发 | **否（孤岛）** | 全仓无调用；消费方直接读字段 |
| `should_prompt_auth(...)` | 79-81 | 未认证+在线+未提示才提示 | **否（孤岛）** | 全仓无调用；前端用 `acctStore.claimAuthPrompt` 重实现 |

> 也就是说：4 个“守卫/提示”中只有 `apply` 真接线；`must_clear_token`、`reauth_action`、`should_prompt_auth`（以及 `is_authenticated`）是**测试驱动的孤岛代码**。这与 `A-ACCT-M-T-01:67` “经 `must_clear_token` 判定后清库”的文字不一致。

### 4.4 最小破坏迁移拆分层设计

> 目标：先消除环与双源状态，再搬传输/事件/Keychain；每一步可独立回滚、测试保持绿。涉及 `ent/gateway.rs`、`lib.rs` 的改动须 SYS 协审。

| 层 | 内容 | 关键接口 | 风险/回滚 |
|---|---|---|---|
| **M0 门面** | 新建 `acct/runtime.rs`，先**委托**现有 gateway 函数：`status/ensure_token/login/logout/clear`；`acct/commands.rs` 改调 `acct::runtime` | `pub(crate) fn status() -> Value` 等 | 零行为变化；gateway 仍是唯一状态源；可随时删门面回滚 |
| **M1 状态搬家** | 把 3 个 static、`token_vault/session_account/session_state/transition/current/hold/mask/auth_status/ensure/login/clear/logout` 移入 `acct::runtime`；gateway 改为 `use acct::runtime`；删除重复 static | `acct::runtime::{ensure_token, ...}` | 必须同一提交完成搬移，避免双源；`must_clear_token`/`reauth_action` 在同层接线 |
| **M2 传输搬家** | `/auth/login` HTTP 从 `gateway` 移到 `acct/client.rs`；gateway URL 解析上移 SYS `cloud/config.rs`（SYS 协审）或由调用方注入 base URL；ACCT 不再 `use crate::ent` | `acct::client::login(base_url, ...)` | URL 策略是 SYS/ENT 共享，先立契约；不做则 M2 不完整 |
| **M3 事件/续期** | ACCT 持 `AppHandle`/事件发射器；登录/清会话/登出/刷新发 `acct:session-change`；`expires_at` 进入 runtime；`/auth/refresh` 单飞 | `acct::runtime::on_session_change`、`refresh_if_needed()` | 事件载荷只含 `authenticated/account/mode/reauthRequired`，不含令牌 |
| **M4 Keychain** | `TokenVault` 换 `SecretStore`；启动 load；登出 delete；zeroize | `acct::secret_store::SecretStore` | 可独立于 M1-M3 先做（当前 TokenVault 已被 gateway 使用）；但 M1 后更干净 |

**建议执行顺序**：M0 → M1（同一 P0 窗口，先止架构血）→ M4（Keychain，可与 M1 并行）→ M2/M3（P0-2/P0-3 的服务端就绪后）。理由：M0/M1 改动小、可测、立即消除 `X-FORBID-003` 环；M2 依赖 SYS URL 契约；M3 依赖云端端点。

**不要做**：
- 不要把 `acct` 改成直接依赖 `ent::gateway` 的“薄封装”（当前已如此，会固化环）。
- 不要在 `acct` 内复制一份 `resolve_gateway_base_url`（双源 prod 边界）。
- 不要用 `#[allow(dead_code)]` 把孤岛守卫“合法化”；要么接线，要么删除并同步文档。
- 不要在未定认证方式前扩展 `acct_login` 签名。

### 4.5 需要 SYS 协审的契约点

1. `X-FORBID-003` 环消除方案（ACCT/ENT 依赖方向）。
2. `resolve_gateway_base_url` / `dev_auth_enabled` / `validate_prod_gateway_url` 是否上移 SYS `cloud/config`。
3. `acct:session-change` 事件命名、载荷、Tauri 事件 vs 前端 store 投影边界。
4. `lib.rs` 中 ACCT runtime 初始化/Keychain 注入位置。
5. `AgentPanel.tsx` / `Workbench.tsx` 的全局重认证 UI 接线（SYS/AG 共管）。

---

## §5 前端全局认证流与 `reauth_required` 审计

### 5.1 启动与入口

| 问题 | 事实 | 证据 |
|---|---|---|
| 启动是否自动拉 `acct_status`？ | **否**。`App` 只恢复 workspace + 注册 `onIpcReauthRequired`，无 `acctStore.refreshAuthStatus()` | `src/shell/App.tsx:65-70`；`acctStore.refreshAuthStatus` 仅在设置页 mount 调用（`SettingsPlaceholders.tsx:434-436,599-603`） |
| Workbench 启动是否拉认证态？ | **否**。`Workbench` 初始化只处理布局/`smListeners`/`uiAgentBridge`/设置事件，无 ACCT 调用（`grep acct` 为空） | `src/shell/Workbench.tsx:52-180` |
| 是否有全局认证态指示？ | **否**。`AppTitleBar` 只有标题/路径/品牌，无账号/认证态 | `src/components/shell/AppTitleBar.tsx:46-65` |
| 欢迎页能否登录？ | **否**。按钮 `disabled` | `src/shell/Welcome.tsx:92-95` |
| 登录入口在哪？ | 只有进入 workspace → 设置 → 账户与用户管理；或 AgentPanel 门禁提示条 | `SettingsModal.tsx:183-201`；`AgentPanel.tsx:465-495` |
| 后端会话变更是否通知前端？ | **否**。无 `acct:session-change` emit/listen；`acct.on_session_change` 仅文档 | 全仓 grep；`A-ACCT-I-P-01:29` |

> 额外事实：设置默认页是“模型与密钥”（`SettingsModal.tsx:144-151`），`ModelConfig` 挂载就调用 `byokListProviders()`（`ModelConfig.tsx:81-101`）；该命令经 `ensure_session_token()` 取凭据，**dev 下会在用户无感的情况下自动登录 `dev@binder.local`**。因此“打开设置”本身就可能改变后端认证态，但前端没有事件/状态同步。

**后果**：应用重启后前端 `status=null`，直到用户打开设置页；prod 下首次 AI 调用返回 `ENT_NO_TOKEN` 才被动发现未登录；dev 下首次 AI 调用会静默 `dev@binder.local` 自动登录，前端仍以为未登录，设置页显示与后端真实态不一致。

### 5.2 `reauth_required` 实际表现矩阵

| 场景 | 后端错误/事件 | 前端实际表现 | 判定 |
|---|---|---|---|
| prod 无令牌，发起 AI 回合 | `ENT_NO_TOKEN`（reauth=true） | AgentPanel 解析 `[ENT_NO_TOKEN]` → `markReauthRequired` + 首次提示“登录已失效” + “登录 / 重新认证”按钮 | **通过（仅 AgentPanel 内）** |
| 会话令牌过期，`/gate/check` 返回 `denied + reauth_required=true` | core `AG_GATE_DENIED`，message“登录态已失效，请重新登录后继续。” | `AG_GATE_DENIED` 在 `QUOTA_ERROR_CODES` 中 → 展示“当前订阅不允许本次调用或额度已耗尽”，**不标记 reauth、不给登录按钮** | **失败（P0-4）** |
| `/invoke/stream` 返回 401 | `AG_GW_HTTP_401` 或 `ENT_GATE_HTTP_401`（reauth=true） | `AUTH_ERROR_CODES` 命中 → 认证提示条 | **通过（若走到该路径）** |
| 工具调用返回 `reauth_required=true` | 工具失败 JSON 含 `reauthRequired`（`turn_core_adapter.rs:287-294`）；`turn_tool_dispatch.rs:1291-1296` 解析该字段 | 前端没有工具级认证分流；`AgentPanel` 只扫描“最新一条 `error:true` 的聊天消息”，工具失败卡片不进入该路径 | **失败/未覆盖（P0-4 一并处理）** |
| 设置 → 订阅页请求 401 | `ENT_NO_TOKEN`（reauth=true） | `acctStore.refreshSubscription` catch → `markReauthRequired`；订阅页显示“登录已过期，请先重新认证” | **部分通过（仅订阅页）** |
| 设置 → 模型页 BYOK 列表 401 | `ENT_NO_TOKEN`（reauth=true） | `ModelConfig` catch → `markReauthRequired` + 局部文案；无全局跳转 | **部分通过** |
| 断网/网关不可达 | `ENT_GATE_UNREACHABLE` 等（reauth=false） | AgentPanel 网络提示条；不弹认证 | **通过（无认证骚扰）** |
| 认证接口 5xx/429 | `ENT_AUTH_HTTP_ERROR`（reauth=false） | `AUTH_ERROR_CODES` 命中 → 误标 reauth + 提示登录 | **误报（Medium）** |
| 连续失败/多会话 | — | `claimAuthPrompt()` 全局一次；但 `refreshAuthStatus()` 每次成功都重置 `authPrompted`，打开设置页会再次允许提示 | **节流不稳定（Low/Medium）** |
| 重启应用 | 无启动状态拉取 | 设置页打开前无认证态；dev 隐式登录不可见 | **失败（P0-4）** |

**断网结论**：不会因断网误弹认证（网络错误不置 `reauth_required`）；但 AgentPanel 的网络提示条本身没有全局节流，多次失败会重复出现，属于 UX 噪音而非认证骚扰。真正会反复打扰的是 `ENT_AUTH_HTTP_ERROR` 被误判为认证失效（见 F-07）。

### 5.3 根因链：AG 终态事件丢弃 `reauth_required`

1. `check_gate_detailed()` 对 401/`reauth_required` 返回 `GateDecision { reauth_required: true }`（`ent/gateway.rs:762-807`）。
2. `BinderGateAdapter` 把 `denied + reauth` 映射为 `AG_GATE_DENIED`，message 为“登录态已失效，请重新登录后继续。”，并 `with_reauth_required(true)`（`ag/turn_core_adapter.rs:52-70`）。
3. `emit_ag_turn_error_from()` 组装 `AgTurnEventPayload::Error { code, message, retriable, diagnostic }`，**没有 `reauth_required` 字段**（`ag/turn_events.rs:1601-1614`）。
4. 前端 `agService` 的 `error` 事件类型也只有 `code/message/retriable/diagnostic`（`agService.ts:146`），消息拼成 `[AG_GATE_DENIED] 登录态已失效…`（`agService.ts:2231`）。
5. `AgentPanel` 先按 code 分类，`AG_GATE_DENIED` 在配额集合（`AgentPanel.tsx:24-29`），且消息不含字面 `reauth_required`，于是进入配额分支（`AgentPanel.tsx:157-168`）。
6. 结果：**会话过期这一最需要重认证的场景，反而提示订阅/额度**；`acctStore.reauthRequired` 保持 false，设置页也不会显示“会话已过期”。

> 证据等级：上述 1-6 为静态代码路径推导，未启动真实网关复现；建议 P0-4 用真实 `/gate/check` 过期响应做回归测试固化。
>
> 这不是“前端文案问题”，是**跨层契约丢字段**。修复必须从 AG 事件载荷开始，而不是在 `classifyAgentGateError` 里加字符串匹配。

### 5.4 登出/账号切换的缓存清理

| 缓存/状态 | 登出时是否清理 | 证据 | 风险 |
|---|---|---|---|
| `acctStore.status` | 是（重置后写后端未认证态） | `acctStore.ts:128-144` | — |
| `acctStore.subscription` | 是（`INITIAL`） | 同上 | — |
| `acctStore.reauthRequired/authPrompted` | 是 | 同上 | — |
| 后端 `TOKEN_VAULT`/`SESSION_ACCOUNT`/`SESSION_STATE` | 是（本地） | `ent/gateway.rs:681-695` | 服务端会话未撤销（P0-3） |
| Keychain | 无（未实现） | `token.rs` | 无残留可清；也没有持久化 |
| `agStore` 会话/消息 | **否** | 无 `logout` 监听；`acctStore.logout` 只动自己 | 本地聊天记录跨账号可见（若产品要求账号隔离，需决策） |
| `modelStore` 自定义 BYOK 模型/选中项 | **否** | `localStorage` 持久化（`modelStore.ts`） | 无密钥，但跨账号 UI 残留；BYOK 配置状态按账号重新拉取 |
| `ModelConfig` 的 `byokProviders` 局部态 | 组件卸载即丢 | `ModelConfig.tsx:81-101` | 低 |
| 登录表单 email/password | 成功登录后清；登出时组件卸载 | `SettingsPlaceholders.tsx:443-457` | 低 |
| `ent` 遥测 opt-in | 设备级，非账号 | `entService` | 产品需明确是否账号级 |

**结论**：`acctStore` 与订阅快照会清；本地 `agStore` 会话/消息、`modelStore` 自定义模型投影不会清；服务端旧会话不会撤销。未发现“令牌/订阅快照串号”，但存在“本地对话/模型投影残留 + 服务端旧会话仍有效”的账号切换风险。是否要求本地对话按账号隔离，需人类 D4 决定。

**账号切换**：当前没有“切换账号”流程，只能登出再登录；`login_with_credentials` 直接覆盖令牌/账号（`ent/gateway.rs:656-660`），旧服务端会话仍有效。若共享设备，旧会话在 TTL 内可被继续使用（若被复制）；本地无旧令牌残留，但服务端有。

### 5.5 门户跳转与账户 UI 边界

- 文档：个人资料/安全/多端设备/注销均在个人账户门户，桌面端只做认证态维持 + 受控门户跳转（`A-ACCT-M-D-01 §3`，2026-06-12 人类确认）。
- 实现：
  - 购买/订阅有外链：`BILLING_PORTAL_URL = "https://binder.dev/account"`（`SettingsPlaceholders.tsx:574-575`），账单页“升级 / 管理订阅”走 `prv.open_url`。
  - 账户页“多端设备与登录会话”“团队与组织成员管理”仍是“后续版本”说明，**无门户链接**（`SettingsPlaceholders.tsx:551-569`）。
  - 无“个人资料/安全/注销账号”入口；无 `ACCOUNT_PORTAL_URL` 配置项。
- **判定**：P1 产品缺口；不阻断登录，但不满足“桌面端只做登录态维持 + 受控门户跳转”的完整交付。

### 5.6 前端发现清单

| 编号 | 严重度 | 发现 | 证据 |
|---|---|---|---|
| F-01 | High | 启动不拉 `acct_status`，无全局认证态 | `App.tsx:65-70` |
| F-02 | High | 无全局重认证 Banner/Modal；只有 AgentPanel 内联提示 | `AgentPanel.tsx:465-495` |
| F-03 | **Critical** | AG 终态丢 `reauth_required`，过期会话被误判为配额 | §5.3 |
| F-04 | Medium | `onIpcReauthRequired` 只覆盖 `dispatch`；ACCT/ENT 命令是直调 invoke，钩子对认证路径基本不触发 | `ipcClient.ts:103-109`；`acctService.ts:21-32`；`entService.ts:22-23` |
| F-05 | Medium | 欢迎页登录按钮禁用；工作台标题栏无账号入口 | `Welcome.tsx:92-95`；`AppTitleBar.tsx` |
| F-06 | Medium | `refreshAuthStatus` 每次成功重置 `authPrompted`，节流并非“本会话一次” | `acctStore.ts:79-90,170-175` |
| F-07 | Medium | `ENT_AUTH_HTTP_ERROR` 被当作认证失效，5xx/429 会误弹登录 | `AgentPanel.tsx:16-23`；`ent/gateway.rs:630-639` |
| F-08 | Medium | 登出不清理 `agStore`/`modelStore` 本地投影；账号切换无隔离流程 | §5.4 |
| F-09 | Medium | 账户页无资料/安全/设备/注销门户入口；门户 URL 硬编码在账单常量 | `SettingsPlaceholders.tsx:551-575` |
| F-10 | Medium | 设置页打开才刷新认证态；`ModelConfig` 挂载会隐式触发登录（dev）或 reauth（prod），状态不可见 | `ModelConfig.tsx:81-101` |
| F-11 | Low | `refreshAuthStatus` 失败时保留旧 `status`，可能短暂显示过期账号 | `acctStore.ts:91-101` |
| F-12 | Low | `acctStore.markReauthRequired` 不清 `authError`；不同入口提示不一致 | `acctStore.ts:177-188` |

---

## §6 自动化基线实跑与测试/PCG 盘点

### 6.1 实跑结论

| 命令 | 结果 | 能证明什么 | 不能证明什么 |
|---|---|---|---|
| `cargo test --lib -- acct::` | 5/5 | `apply` 委托、`must_clear_token`/`reauth_action`/`should_prompt_auth` 的**纯函数**语义、`TokenVault` 内存语义 | 真实 Keychain、HTTP 登录/刷新/撤销、命令层、Tauri IPC |
| `cargo test --lib -- ent::gateway::` | 39/39 | 401 清库、脱敏、dev/prod URL 边界、门禁/网关流式契约 | 无 `/auth/refresh`/`/auth/logout` 可测；无 ACCT 命令测试；无 Keychain |
| `vitest SettingsModal.test.tsx` | 9/9 | S2 投影/登录退出/订阅只读/页签直达，mock `acctService` | 真实 IPC 错误形状、全局 hook、启动、AG 过期路径 |
| `npx tsc --noEmit` | 0 | 类型一致 | 运行时行为 |
| 追加 `AgentUI.test.tsx` | 97/97 | 三路分流中 `ENT_NO_TOKEN`/配额/网络；`binder:open-settings` | **没有** `AG_GATE_DENIED + reauth` 过期路径；没有全局 banner |
| 追加 `ipc::system_tests` | 13/13 | ACCT 命令注册/白名单/双向路由 | 命令行为 |

> “全绿”只能说明现有断言覆盖的路径正确；P0-4 的核心缺陷（AG 过期误判）**在测试中不存在**，所以 97/97 并不反证 §5.3。

### 6.2 ACCT 治理登记现状

`.governance/test-governance.json:527-541`：

```json
{
  "code": "ACCT",
  "risk": "critical",
  "source_globs": ["src-tauri/src/acct/**", "docs/01_modules/ACCT/**"],
  "test_globs": [],
  "downstream": ["ENT", "AG", "SYS"],
  "baseline_frontend_test_files": 0,
  "target_frontend_test_files": 0,
  "requires_rust_on_related": true
}
```

问题：
1. **`test_globs` 为空**：ACCT 没有登记任何测试资产；`test:plan` 只能靠文件内容中的 `BR-ACCT-*` 关键字反推模块，属于隐式映射。
2. **`source_globs` 不含前端 ACCT 文件**：`src/services/acctService.ts`、`src/store/acctStore.ts` 没有被任何模块显式登记；`SettingsPlaceholders.tsx` 归 SYS。当前 `test:plan --files src/store/acctStore.ts src/services/acctService.ts src-tauri/src/acct/token.rs` 仍能映射到 ACCT/ENT，是因为内容匹配，而不是登记。
3. **前端基线 0/0**：与“critical + 用户可见认证流”不匹配；`baseline_frontend_test_files` 没有反映 `SettingsModal.test.tsx`/`AgentUI.test.tsx` 的实际覆盖。
4. **库存过归因**：`npm run test:inventory` 显示 ACCT 3 个资产/44 用例，但其中 39 个来自 `src-tauri/src/ent/gateway.rs` 的整文件内联测试（因文件内出现 `BR-ACCT-*` 被归到 ACCT），ACCT 真正专用用例只有 `acct/session.rs` + `acct/token.rs` 的 5 个。资产数/用例数会高估 ACCT 覆盖。
5. **无 `@GOV`**：`acctStore.ts`/`acctService.ts` 没有 `@GOV` 块；前端认证投影没有规则追溯（是否要求前端 @GOV 可讨论，但作为 critical 模块应至少登记）。

### 6.3 PCG 与功能台账

| 注册表 | ACCT 现状 | 影响 |
|---|---|---|
| `.governance/product-capability-registry.json` | **0 个 ACCT 能力**；8 个能力全部是文档/Agent/预览/外壳类（`CAP-DOCUMENT-*` 等） | 产品能力审计看不到“登录/会话/重认证/登出”；PCG 不能承接 ACCT 验收 |
| `.governance/function-ledger.json` | `F-ACC-001`（登录登出）、`F-ACC-002`（重认证）状态仍是 `规划 · V1+`（`function-ledger.json:1827-1847`） | 已实现功能被标为“规划”，与 S2/S3 的 READY 报告冲突 |
| ADUS | 规则/REQ 已注册；ACCT 测试只列 5 个 Rust 测试名（`session.rs` 3 + `token.rs` 2，无前端） | 前端认证投影没有规则/测试索引 |
| 文档链路 | `docs/01_modules/ACCT/` 仅 L1/L2/I-P 三份；无当前 L3/L4；`acct/mod.rs:5` 引用的 `A-ACCT-X-L-01` 只在归档目录 | 实现追溯链不完整；G4 声明缺 L3/L4 支撑 |
| 阶段状态 | `A-ACCT-M-D-01 §8` 仍写“待人类宣布 G1 闭合后进入 G2”；`A-ACCT-M-T-01 §8` 写“待人类宣布 G2 闭合”；代码/issue 却宣称 G4 | 治理相位自相矛盾，需人类裁决是否补闭合记录或降级 G4 声明 |

### 6.4 建议新增的测试（按优先级）

| 优先级 | 测试 | 目的 |
|---|---|---|
| P0 | AG 终态 `reauth_required` 保留 + 前端按标志分类 | 防 §5.3 回归 |
| P0 | 启动 `acct_status` 投影 + 全局重认证入口 | 防 F-01/F-02 |
| P0 | `/auth/refresh` 成功/失败/单飞/过期边界 | 防 P0-2 |
| P0 | `/auth/logout` 后旧令牌 401 | 防 P0-3 |
| P0 | Keychain mock：登录写入、重启读取、登出删除、不可用 fail-closed | 防 P0-1 |
| P1 | 账号切换清理 `acctStore`/`agStore`/`modelStore` 投影 | 防串号 |
| P1 | `ENT_AUTH_HTTP_ERROR` 不触发 reauth | 防误报 |
| P1 | `test:plan` 对 `acctStore.ts`/`acctService.ts` 的显式 ACCT 映射 | 防治理漂移 |
| P2 | 真实 Keychain 冒烟（签名构建） | 发布验收 |
| P2 | 真实网关 HTTPS + 过期/撤销端到端 | 生产验收 |

---

## §7 分阶段改造主计划草案

### 7.1 P0 止血（唯一允许进入 Release 认证的前置）

| 任务 | 内容 | 涉及文件 | 依赖/协审 | 退出标准 |
|---|---|---|---|---|
| P0-0 TLS | `reqwest` 启用 `rustls-tls`；HTTPS 连接测试；prod URL 校验保留 | `src-tauri/Cargo.toml`、CI | SYS 协审（Cargo） | Release 可连 HTTPS 网关；无明文回退 |
| P0-1 Keychain | `SecretStore` + macOS Keychain + `zeroize` + 启动 load + 登出 delete；测试用 mock | `acct/token.rs`、新 `acct/secret_store.rs`、`Cargo.toml`、`lib.rs` | ACCT；SYS（lib 初始化） | 签名构建重启恢复；Keychain 无残留；单测不污染本机 |
| P0-2 续期 | 云端 `/auth/refresh`；客户端 `expiresAt` + 临期单飞；失败清会话 | `cloud/dev-gateway/{auth,server}.mjs`、`acct/client.rs`、`acct/runtime.rs`、前端 store | 云端 AUTH/契约；SYS | 24h 前自动续期；失败转未认证 |
| P0-3 登出撤销 | 云端 `/auth/logout`；客户端调用；账号切换先撤销；服务端删 session | `cloud/dev-gateway/{auth,server}.mjs`、`acct/commands.rs`、前端 | 云端 AUTH；SYS | 登出后旧令牌 401；切换账号旧会话失效 |
| P0-4 全局 reauth | AG 事件保留 `reauth_required`；按标志分流；启动拉状态；全局 Banner/登录入口；`acct:session-change` | `ag/turn_events.rs`、`agService.ts`、`AgentPanel.tsx`、`App.tsx`/`Workbench.tsx`、`acctStore.ts` | SYS/AG 协审 | 过期 → 登录 CTA；不误报配额；断网不弹；多入口一致 |

**P0 完成定义（DoD）**：
- `cargo test --lib -- acct::`、`ent::gateway::`、`ipc::system_tests` 全绿；新增 P0 测试全绿。
- `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/ag/AgentUI.test.tsx` 全绿；新增全局 reauth 测试全绿。
- `npx tsc --noEmit` 通过；治理门禁按改动范围通过（ACCT 测试/PCG 登记整改归 P2，不在 P0 强行混入）。
- 签名/公证构建在干净 macOS 用户上完成：重启保持登录、过期自动续期、登出撤销、Keychain 删除、断网本地可用、过期 1 次点击登录。
- 无令牌明文落盘/日志；`Zeroizing` 覆盖 token/password；服务端旧会话失效。
- P0 不要求完成架构解耦，但新增/改动 ACCT 代码不得继续扩大 ENT 寄生面；M0 门面可作为 P1-1 的第一步。

### 7.2 P1 架构解耦与账号 UI

| 任务 | 内容 | 协审/决策 |
|---|---|---|
| P1-1 M0/M1 解耦 | `acct::runtime` 收口状态/令牌/登录/登出；ENT 只消费令牌；`must_clear_token`/`reauth_action` 接线；`X-FORBID-003` 环消除 | SYS 协审（gateway/lib） |
| P1-2 M2 传输搬家 | `/auth/login`、`/auth/refresh`、`/auth/logout` 移入 `acct/client.rs`；base URL 上移 SYS `cloud/config` | SYS；需先定 URL 配置策略 |
| P1-3 账号 UI 独立 | 从 `SettingsPlaceholders.tsx` 拆出 `src/components/acct/AccountSettingsView.tsx`；设置导航保留入口 | SYS（SettingsModal/Workbench） |
| P1-4 门户跳转 | 资料/安全/设备/注销入口；`ACCOUNT_PORTAL_URL` 可配置；购买继续用 billing 门户 | 人类定门户 URL |
| P1-5 登录方式适配 | 按 D1 决定 OAuth/魔法链接/密码；命令签名与 UI 同步 | 人类 D1；云端 AUTH |
| P1-6 启动/标题栏 | 启动拉状态；标题栏/欢迎页账号入口；离线/未认证提示 | SYS/设计 |
| P1-7 账号切换隔离 | 明确 `agStore`/`modelStore` 清理策略；切换前撤销旧会话 | 人类 D4 |
| P1-8 事件驱动 | `acct:session-change` → `acctStore`；移除仅靠错误反推 | SYS/AG |

### 7.3 P2 治理/PCG/真机验收

| 任务 | 内容 |
|---|---|
| P2-1 测试治理 | ACCT `source_globs` 补前端三文件；`test_globs` 补 SettingsModal/AgentUI/新 ACCT 测试；baseline 从 0 改为实际值；修 inventory 过归因 |
| P2-2 PCG | 新增 `CAP-ACCOUNT-SESSION`（登录/登出/续期/重认证/门户跳转）及变体、验收点、证据测试 |
| P2-3 功能台账 | `F-ACC-001/002` 从“规划”改为实际状态；与 S2/S3 报告对齐 |
| P2-4 文档 | 补 ACCT L3/L4 或明确归档/豁免；修复 `A-ACCT-X-L-01` 引用；把 `acct.on_session_change`、`reauth_required`、Keychain/续期实现状态写成当前真值；G1/G2/G4 状态由人类裁决 |
| P2-5 真机验收 | 签名 DMG、干净用户、Keychain 授权、重启/升级、过期/撤销、断网/恢复、账号切换、门户 URL |
| P2-6 安全评审 | 令牌生命周期、zeroize、Keychain ACL、日志脱敏、429/5xx 分流、CSRF/loopback 边界 |

### 7.4 变更门禁（按角色边界）

- 涉及 `ent/gateway.rs` 解耦：先提交契约方案（依赖方向、URL 配置归属、事件载荷），SYS 协审后再改。
- 涉及 `lib.rs`、`Workbench.tsx`、`AgentPanel.tsx`：SYS/AG 协审；本报告不授权直接改动。
- 涉及 `cloud/dev-gateway/**`：云端 AUTH/GW 契约变更，需与云 APC/独立仓策略一致；dev 网关可先原型，但不得把 dev 行为当生产契约。
- 治理受控文件（`AGENTS.md`/`ADU.md`/`ADP.md`/`ADUS.md`/`scripts/test_governance.test.mjs`/`.governance/active_scope.json`）不在本组写入范围。

---

## §8 需人类拍板的产品决策（阻塞 P0/P1 的具体项）

| 编号 | 决策 | 为什么现在必须定 | 建议 |
|---|---|---|---|
| D1 | 认证方式：邮箱密码 / OAuth / 魔法链接 | 当前 UI/命令已假设密码，dev 网关忽略密码；选错会返工登录 UI/契约 | 先定“首发唯一方式”；其余标记后续 |
| D2 | 门户 URL 与配置策略 | 资料/安全/设备/注销/购买都依赖；当前仅硬编码 billing URL | 运行期 `BINDER_PORTAL_URL` 或构建期 `VITE_*`；区分 account/billing |
| D3 | 离线宽限期 | 断网时过期会话如何提示、是否允许“稍后” | 本地功能无限可用；AI 明确拒绝；不反复弹认证；宽限期只影响提示频率 |
| D4 | 会话持久化/账号切换 | Keychain 是否跨重启；切换是否强制撤销旧会话；本地会话/模型是否清 | 建议持久化 + 切换先撤销 + 账号级清理策略 |
| D5 | TTL/刷新/轮换/撤销 | dev 24h 无刷新；生产策略未定 | 建议短 TTL + 刷新令牌/轮换 + 登出撤销；服务端为准 |
| D6 | MSRV/依赖 | Keychain 最新版要求 Rust 1.85/1.88，项目声明 1.77 | 保持 1.77 则锁 `keyring 3.6.3`/`security-framework 3.6.0`/`zeroize 1.8.2`；否则明确提升 MSRV |
| D7 | 错误 UX/节流 | `reauth_required` 与配额/网络的分流、提示频率 | 以 `reauth_required` 标志为准；每会话一次；登录成功重置；全局单入口 |
| D8 | 桌面端账号范围 | 是否展示资料/设备/注销；是否只做门户跳转 | 按 `A-ACCT-M-D-01 §3`：桌面只做认证态 + 门户跳转；设备列表不在桌面实现 |

---

## §9 只读、并发与局限性声明

### 9.1 零仓库改动核验

- 本会话未执行任何写仓库命令；报告写入 `/tmp/acct-audit/`。
- 审计开始时 `git status --short` 为 22 项（其他并行组改动）；撰写/最后核验时增长到 29–30 项（并行组持续新增/修改），但内容变化均不涉及 ACCT/ENT/cloud/Cargo：
  - 开始时 HEAD `3b6961e0`；本报告定稿时 `b1a5e51c`（并行组提交 `SYS-ED-CORE-1-KEEPALIVE-SAVEGUARD-01` 等）。
  - `git diff --stat 3b6961e0..HEAD -- src-tauri/src/acct src-tauri/src/ent/gateway.rs src/services/acctService.ts src/store/acctStore.ts src/components/settings src/components/ag src/shell/App.tsx src/shell/Workbench.tsx cloud/dev-gateway src-tauri/Cargo.toml src-tauri/Cargo.lock` → 仅 `src/shell/Workbench.tsx` 有并行改动（34 insertions），ACCT/ENT/cloud/Cargo 相关文件无差异。
  - 当前 `git status --short -- <ACCT/ENT paths>` 为空；新增的 `src/services/surfaces/*`、`uiEmbodimentHandlers.ts` 等均为其他工作组的并行改动。
- 因此：**本会话未新增仓库改动**；`git status` 中的这些条目均为其他工作组/并行会话的既有或新增改动，不应归因于本审计。

### 9.2 并发风险

- 审计期间 HEAD 前进、工作树被其他组修改；本报告的行号以 `b1a5e51c` 为准。若后续文件变动，行号可能漂移，语义结论以函数/符号为准。
- 测试运行在并行改动的工作树上；ACCT/ENT/Cargo/cloud 相关文件未变，故结果对本审计有效。`Workbench.tsx` 的并行改动不影响本报告对其 `binder:open-settings` 逻辑的判断（当前仍在 `Workbench.tsx:104-110`）。

### 9.3 未验证项（诚实声明）

- 未运行真实签名/公证构建；Keychain 行为未真机验证（当前无实现）。
- 未启动 dev-gateway 做 HTTP 端到端；`/auth/refresh`、`/auth/logout` 不存在，无法测。
- 未连接真实生产 HTTPS 网关；A-01 的 TLS 结论为静态依赖分析 + `cargo tree`，未做运行时 HTTPS 请求验证。
- 未做真实 macOS 多用户/钥匙串授权/升级覆盖测试。
- 未运行全量 `cargo test`/全量 vitest；仅按任务要求 + 两项追加定向测试。
- 未运行 `governance:audit`；治理登记以注册表静态读取和 `test:inventory` 为准。

---

## 附录 A：关键证据索引

| 主题 | 路径:行 |
|---|---|
| Keychain 仅内存 | `src-tauri/src/acct/token.rs:6-7,32-34,60-75` |
| Keychain 规则 | `docs/01_modules/ACCT/A-ACCT-M-T-01_账号会话技术设计.md:45-48` |
| G4 声明 | `src-tauri/src/acct/mod.rs:3`；归档 `docs/.archive/01_modules_legacy_plans/X-ACCT-X-L-01:46-50` |
| 续期规则 | `A-ACCT-M-D-01:49-55`；`A-ACCT-M-T-01:45-48`；`A-SYS-I-P-03:239-243,327` |
| `renew` 死代码 | `src-tauri/src/acct/token.rs:87-98`；全仓仅测试调用 |
| 登录端点 | `cloud/dev-gateway/server.mjs:249-253`；`auth.mjs:7,18-24` |
| 无 refresh/logout | `cloud/dev-gateway/server.mjs:14`；`auth.mjs:38-40`；README:26 |
| `expiresAt` | `auth.mjs:23`；`ent/gateway.rs:648-655` |
| 无 TLS | `src-tauri/Cargo.toml:32`；`cargo tree -f "{p} {f}"` → `reqwest v0.12.28 json,stream`；`Cargo.lock` 无 TLS crate |
| ENT 中的 ACCT 状态 | `src-tauri/src/ent/gateway.rs:451-520,587-713,744-815` |
| ACCT→ENT 反向依赖 | `src-tauri/src/acct/commands.rs:6,19,43,57` |
| 守卫孤岛 | `src-tauri/src/acct/session.rs:19-21,47-49,61-67,79-81`；`gateway.rs:469` 仅 `apply` |
| X-FORBID-003 | `docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md:145-162`；`ADUS:721`；棘轮仅 SYS `ipc/system_tests.rs:885-919` |
| 启动不拉状态 | `src/shell/App.tsx:65-70`；`SettingsPlaceholders.tsx:434-436` |
| 全局 hook 仅 dispatch | `src/services/ipcClient.ts:103-109`；`acctService.ts:21-32` |
| AG 丢 reauth | `src-tauri/src/ag/turn_events.rs:1601-1614`；`turn_core_adapter.rs:52-70`；`agService.ts:146,2231` |
| AG_GATE_DENIED 误分类 | `src/components/ag/AgentPanel.tsx:16-36,152-169` |
| 登出清理 | `src/store/acctStore.ts:128-144`；`ent/gateway.rs:681-695` |
| 门户 | `SettingsPlaceholders.tsx:551-575`；`A-ACCT-M-D-01:43-45` |
| 测试治理 | `.governance/test-governance.json:527-541` |
| PCG | `.governance/product-capability-registry.json`（8 能力，无 ACCT） |
| 功能台账 | `.governance/function-ledger.json:1827-1847` |
| 命令注册 | `src-tauri/src/lib.rs:965-967`；`ipc/system_tests.rs:857-859` |
| CI | `.github/workflows/ci.yml:33-96`；`release-macos.yml:53-57` |
| 签名/entitlements | `src-tauri/tauri.conf.json`（`com.binder.app`、hardenedRuntime）；`entitlements.plist`（无 keychain group） |

## 附录 B：建议的云端最小端点契约（供 SYS/云端 AUTH 评审）

```http
POST /auth/login
  req:  { email, password? }          # password 形态随 D1 定
  resp: { token, expiresAt, userId, account: { emailMasked? } }

POST /auth/refresh
  req:  Authorization: Bearer <current-token>   # 或 { refreshToken }
  resp: { token, expiresAt }                     # 轮换；旧令牌立即失效
  err:  401 { error, reason, reauth_required: true }

POST /auth/logout
  req:  Authorization: Bearer <current-token>
  resp: 204                                      # 删除服务端 session
  # 幂等：无效令牌也返回 204/401，不泄露存在性

GET /auth/me
  req:  Authorization: Bearer <current-token>
  resp: { userId, account: { emailMasked }, subscriptionHint? }
  # 可选；用于权威账号展示/门户交接，不返回令牌

POST /auth/sessions/revoke-all
  req:  Authorization: Bearer <current-token>
  resp: 204                                      # 门户/管理端可用；桌面端可只做跳转
```

约束：
- 所有端点仅 HTTPS（生产）；不把令牌写入访问日志/查询参数。
- `reauth_required: true` 只用于“会话失效/需重新认证”，配额耗尽不得置 true。
- refresh 轮换后旧令牌立即失效；并发刷新需服务端幂等/单飞策略。
- 登出/撤销必须删除/标记 session，不能只靠 TTL。

## 附录 C：ACCT 运行时符号清单（迁移用）

```
statics: TOKEN_VAULT, SESSION_ACCOUNT, SESSION_STATE
accessors: token_vault(), session_state(), session_account()
transition: transition_session()
token: current_token(), hold_token()
projection: mask_account(), auth_status()
lifecycle: ensure_session_token(), token_required_error(),
           login_with_credentials(), clear_session_token(), logout_session()
error: normalize_gateway_http_error() [401/auth part]
gate branch: check_gate_detailed() [401/reauth clear]
guards (currently islands): is_authenticated(), must_clear_token(),
                           reauth_action(), should_prompt_auth()
```

---

**报告结束。** 本报告是只读审计结论，不构成对 `AGENTS.md`/`ADU.md`/`ADP.md`/`ADUS.md` 或任何治理受控文件的修改授权；P0/P1 实施需按 ADP 重新 INTAKE、Scope Lock 与 SYS 协审。
