---
文档编号：ACCT-M-T-01
文档状态：A
负责模块：ACCT
文档职责：ACCT 账号会话模块级 L2 技术设计（规则 SSOT）——SM-SYS-01 会话段运行时承接规则、会话令牌安全持有与续期规则；承接 REQ-ACCT-001~004
上游约束：A-ACCT-M-D-01_账号会话功能需求描述.md（REQ-ACCT-001~004）、A-SYS-I-P-03_云接口契约.md（CLOUD-AUTH、SM-SYS-01、BR-SYS-STATE-001、TERM-CLOUD-003、X-FORBID-001）、A-SYS-I-P-02_IPC协议.md（BR-SYS-OBS-002 reauth_required）、A-CORE-C-P-01_APC.md（§4.3/§13）、ADU.md（§3）
直接承接：本文 RULE 为 ACCT 规则 SSOT，代码经 @GOV 映射；规则主链路引用 CLOUD-AUTH（不重复声明 chain_id，遵 A-SYS-I-P-03 承接原则）
使用边界：本文是 ACCT 规则 SSOT；云协议字段/状态机归 A-SYS-I-P-03（承接不重定义）；订阅门禁/网关归 ENT；认证方式归云端 AUTH；不注册新 TERM/CHAIN/CONSTRAINT（§4 说明）；无新状态机（SM-SYS-01 覆盖）
变更要求：会话承接语义变更须与 SYS 复核 SM-SYS-01 一致性；令牌安全规则变更涉 APC §4.3 须先授权
治理成熟度：draft
---

# Binder 账号会话技术设计（ACCT · L2 技术设计）

## §1 文档定位

```
REQ-ACCT-001~004（ACCT L1）→ 本文（SSOT）→ 代码(@GOV)
本文规则 ──主链路引用──→ CLOUD-AUTH（chain_id 归 A-SYS-I-P-03，不重复声明）
本文 ──运行时承接──→ SM-SYS-01 会话段（不重定义状态机内部）
```

## §2 会话段运行时承接（CLOUD-AUTH）

ACCT 承接 SM-SYS-01 的会话段：`Unauthenticated ⇄ Authenticated`（login/loginOk/loginFail/
logout）与任意态 `sessionExpire → Unauthenticated`。门禁段（GateChecking 起）归 ENT 承接。

<!-- RULE
rule_id: BR-ACCT-STATE-001
主链路: CLOUD-AUTH
域: STATE
-->
ACCT 必须按 SM-SYS-01 会话段语义承接运行时：登录成功持有 SessionToken 进入认证态；登出与
sessionExpire 一律清除令牌回未认证态（无残留会话）；统一错误形状中 reauth_required=true 必须
可靠触发重认证流程（不静默吞掉、不自动重试绕过）；未认证/断网不影响本地功能且不反复弹认证
打扰；ACCT 不得修改 SM-SYS-01 的状态/转移定义（一致性以 A-SYS-I-P-03 §6 为准）。

## §3 会话令牌安全持有（CLOUD-AUTH）

<!-- RULE
rule_id: BR-ACCT-DATA-001
主链路: CLOUD-AUTH
域: DATA
-->
SessionToken 必须经系统级安全存储持有（macOS 实现优先 Keychain）：不得明文落盘（含配置文件/
workspace.db/缓存）、不得写入日志或错误上报、不得经 IPC 以外通道暴露；续期按云契约执行，续期
失败转未认证并清除旧令牌；登出/过期后本地无令牌残留。令牌与 provider 密钥严格区分：前者可持有，
后者受 X-FORBID-001 禁止（客户端永不持有）。

### §3.1 客户端 dev / prod 认证边界与令牌归口（PROD-AUTH-CUTOVER-01）

<!-- RULE
rule_id: BR-ACCT-DATA-002
主链路: CLOUD-AUTH
域: DATA
-->
**边界判定**：`prod` = Release 构建，或 Debug 构建但**未显式**设置 `BINDER_DEV_AUTH=1`；`dev` = Debug 构建且显式允许本地开发。测试隔离网关（scoped fixture）视为 dev。

**认证边界**：
- `prod` 严禁调用 `dev@binder.local` 自动登录；`ensure_session_token()` 无有效令牌时直接返回 `ENT_NO_TOKEN`（`reauth_required=true`），由前端触发登录/重认证。
- `dev` 才允许沿用 `dev@binder.local` 便捷登录，避免影响日常本地开发。

**网关地址边界**：
- `prod` 必须使用显式配置的 `BINDER_GW_URL` 生产 HTTPS 地址；缺失、非 HTTPS、或指向 localhost/127.0.0.1/::1 一律返回 `ENT_GW_INSECURE`，禁止静默回退 `http://localhost:8787`。
- `dev` 继续支持 `BINDER_GW_URL`，未配置时回退 `http://localhost:8787`。

**令牌归口**：`acct::token::TokenVault` 是 SessionToken 的唯一持有者（替换 gateway 裸静态）；令牌明文不经 IPC 返回、不写日志/本地明文配置（BR-ACCT-DATA-001）。任何 `/gate/check`、`/invoke/stream`、`/v1/*` 请求遇 401 或 `reauth_required: true`，经 `acct::session::must_clear_token` 判定后立即 `TokenVault::clear()` 并转 `Unauthenticated`，返回 `reauth_required=true`；**彻底移除自动重试/静默重新登录**。

**命令面**：`acct.status`（脱敏登录态/账号/dev-prod）、`acct.login`、`acct.logout`；`acct.logout` 同时清令牌与账号投影。`ent.subscription_status` 在服务端 `/subscription/status` 就位前标记 `blocked`（S1b），不得返回伪造套餐/用量。

**前端投影（S2）**：`acctStore` 只投影 `acct_status` / `ent_subscription_status` 权威态（`authenticated`/脱敏 `account`/`mode`/`reauthRequired`/`subscription`），不持久化令牌或凭证；`reauth_required` 立即清空订阅快照并标记重认证。设置中心「账户与用户管理」「订阅与配额」为真实界面，订阅数据只读展示、外链门户购买（`DESKTOP_INLINE_PAYMENT=false`）。

**门禁交互投影（S3）**：AgentPanel 对错误做三路分流——`ENT_NO_TOKEN`/`ENT_AUTH_DENIED`/`reauth_required` → `acctStore.markReauthRequired()` + 直达账户重认证；`ENT_GATE_DENIED`/`AG_QUOTA_EXCEEDED`（非 reauth）→ 保留登录态 + 直达订阅/BYOK；网络不可达仅提示重试。`should_prompt_auth` 由 `acctStore.claimAuthPrompt()` 做本会话节流（登录成功重置），断网/连续失败不重复弹认证；设置中心支持 `binder:open-settings` 指定页签直达。

## §4 不新增注册项说明

- **CHAIN**：引用 CLOUD-AUTH（A-SYS-I-P-03 注册，主责 SYS），按其「运行时承接不重复声明」原则。
- **TERM**：SessionToken 已由 SYS 注册（TERM-CLOUD-003）；ACCT 无新增核心业务概念。
- **CONSTRAINT**：X-FORBID-001/X-FORBID-002 已覆盖密钥与绕过边界，无新增。
- **STATE_MACHINE**：SM-SYS-01 已覆盖（owner=SYS，总图 active），ACCT 仅承接会话段运行时，
  不建新机（APC §6：同一状态机不重复定义）。

## §5 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-ACCT-001
target_type: RULE
target_id: BR-ACCT-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ACCT-002
target_type: RULE
target_id: BR-ACCT-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ACCT-003
target_type: RULE
target_id: BR-ACCT-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ACCT-004
target_type: RULE
target_id: BR-ACCT-STATE-001
status: mapped
-->

<!-- REQ_MAP
req_id: REQ-ACCT-001
target_type: RULE
target_id: BR-ACCT-DATA-002
status: mapped
-->

## §6 测试与验收

- **会话段一致**（BR-ACCT-STATE-001）：登录/登出/过期转移与 SM-SYS-01 一致（转移测试矩阵复用
  A-SYS-I-P-03 §10 会话段）；reauth_required 可靠触发重认证；断网本地功能完整、无认证骚扰。
- **令牌安全**（BR-ACCT-DATA-001）：静态扫描无明文令牌落盘/日志路径；登出/过期后 Keychain 与
  内存无残留（运行核验）；续期失败正确降级未认证。
- 量化（登录/续期延迟）延 G5。

## §7 技术债务与盲区（诚实声明）

- 认证方式与多设备策略归云端 AUTH/LIC（ACCT-01/03），客户端契约保持中立，云端 APC 立项后联合。
- Keychain 具体 API 与续期时机（提前量/重试退避）延实现期。
- 登录 UI 形态（内嵌/系统浏览器跳转）随认证方式确定，延云端决策后。

## §8 后续动作

1. 注册（generate）：BR-ACCT-STATE-001 / BR-ACCT-DATA-001、REQ_MAP 进 ADUS。
2. 待人类宣布 ACCT G2 闭合；云端 AUTH APC 立项时联合解除 ACCT-01/03。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-12 | v1.0 | 初版（ACCT G2，greenfield）：SM-SYS-01 会话段运行时承接规则（BR-ACCT-STATE-001：reauth_required 可靠触发、过期清令牌、不改状态机定义）、令牌安全持有规则（BR-ACCT-DATA-001：Keychain 优先、无明文落盘/日志、与 provider 密钥严格区分）；主链路引用 CLOUD-AUTH 不重复声明；零新增 CHAIN/TERM/CONSTRAINT/状态机（§4 说明）；REQ_MAP（REQ-ACCT-001~004） |
| 2026-12-05 | v1.6 | PROD-AUTH-CUTOVER-01（S1a）：新增 §3.1 dev/prod 认证边界与 TokenVault 归口、`BR-ACCT-DATA-002`；prod 无令牌 `ENT_NO_TOKEN`、HTTPS/非 localhost 强校验、401 清库不重试；`ent.subscription_status` 标记 blocked。 |
| 2026-12-05 | v1.7 | S2：补充前端 `acctStore` 只读投影与设置中心账户/订阅真实界面契约（不持久化凭证、reauth 清快照、外链门户）。 |
| 2026-12-05 | v1.8 | S3：补 AgentPanel 三路门禁分流、should_prompt_auth 节流与 `binder:open-settings` 页签直达投影契约。 |
