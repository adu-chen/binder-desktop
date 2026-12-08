# Binder dev-gateway（临时本地 AI 网关）

> ⚠️ **临时 dev 脚手架，非生产。** 人类 2026-06-26 明确授权临时偏离云 APC「云代码开发启动迁出独立
> 仓库」约定（见 `.governance/issues/PI-GW-DEV-01.md` EXEMPTION-GW-DEV-01）。正式 AI 网关仍按
> `docs/02_cloud/A-GW-M-D-01` 在**独立云仓库**用 TypeScript 实现，并把 KEK/DB 换成**托管 KMS + 托管数据库**、
> 补真实订阅门禁/内容不留存审计。

让 Binder 客户端连上本地网关、用你自己的 provider key 跑通**真实流式 AI**，替换桩回复。
零依赖（仅 Node ≥18 内置 http + 全局 fetch；持久化用 Node 内置 `node:sqlite`，需 Node ≥ 22.5）。

## 运行

```bash
cd cloud/dev-gateway
node server.mjs          # 或 npm start
# [dev-gateway] http://127.0.0.1:8787 build=... — providers: openai, deepseek, anthropic, gemini
```

默认仅绑定回环地址 `127.0.0.1` 防局域网暴露；监听地址与端口可改：`GW_HOST=127.0.0.1 GW_PORT=9000 node server.mjs`。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET  | `/health` | `{ ok, providers }` |
| POST | `/auth/login` | `{email?}` → `{token,userId,expiresAt}`（dev 会话令牌，TTL 24h，**持久化**重启不丢） |
| POST | `/auth/refresh` | Bearer 当前令牌 → 轮转 `{token,userId,expiresAt}`；旧令牌立即失效；失效/撤销 → 401 + `reauth_required` |
| POST | `/auth/logout` | Bearer 当前令牌 → 204；服务端删除会话行；幂等（令牌不存在也 204） |
| POST | `/gate/check` | `{token}` → `{verdict,reason,reauth_required,used,limit}`（真门禁：验令牌 + 订阅 + 额度。配额 env `GW_DAILY_QUOTA`，默认 50；令牌问题→401、超额→429） |
| POST | `/byok/keys` | 多租户 BYOK 代持（强制 Bearer 令牌校验，不受日额度阻断）：`{provider,api_key}` 按 `(user_id, provider)` **信封加密入库**（SQLite，磁盘无明文），回 `{ok,provider}`（不回显密钥） |
| GET  | `/byok/providers` | 当前用户已配置 BYOK provider 列表（强制 Bearer 鉴权，脱敏 `key_preview`，不回显明文；MODEL-CONFIG-01 / PI-GW-02） |
| DELETE | `/byok/keys/:provider` | 删除当前用户指定 provider 的 BYOK 密钥，**立即生效**（MODEL-CONFIG-01 / PI-GW-02） |
| GET  | `/models` | 统一声明式模型目录（`model_catalog.mjs` SSOT）：`{models:[{provider,model,label,source,driver,limits,capabilities}]}`（TERM-AG-010） |
| POST | `/invoke/stream` | 归一化 SSE V2：`chunk` / `progress` / `tool_calls`（含 `argument_proofs`、`usage` 与三家不透明 `reasoning_state`）/ `done` / `error`（含语义 `error_kind`） |
| POST | `/v1/web/search` | 受控公开网络检索代理（强制门禁 + DNS 固定 SSRF 守卫） |
| POST | `/v1/web/fetch` | 受控公开网页抓取代理（强制门禁 + DNS 固定防重绑定 SSRF 守卫 + 跨源重定向阻断） |
| POST | `/telemetry/events` | 桌面端脱敏 telemetry 上报（公开或带用户会话；**拒收正文/密钥**，单次 ≤50 条、≤64 KiB） |
| * | `/admin/v1/*` | 管理端全量 API（**独立管理员鉴权 + RBAC + 全量写审计**，fail-closed；见 [`../admin-portal/API_CONTRACT.md`](../admin-portal/API_CONTRACT.md)） |

`/invoke/stream` 请求体：

```json
{
  "provider": "deepseek",            // openai | deepseek | anthropic | gemini
  "model": "deepseek-chat",
  "messages": [{ "role": "user", "content": "你好" }],
  "api_key": "sk-...",               // BYOK；省略则依次回落当前用户 BYOK 代持 > 平台 env GW_<PROVIDER>_KEY
  "max_tokens": 8192
}
```

## 管理端（W-07 第一阶段）

管理端 API 挂在同一 dev 网关进程的 `/admin/v1/*`，与普通用户 `sessions` **彻底隔离**：

- **鉴权**：`Authorization: Bearer <admin token>`；`GW_ADMIN_TOKEN` 为 Bootstrap SuperAdmin，
  其余管理员令牌经 `POST /admin/v1/admins` 创建（库内只存 SHA-256 哈希，响应不回显令牌）。
- **Fail-closed**：未配置 `GW_ADMIN_TOKEN` 且 `admin_users` 无启用账号 → 所有 `/admin/v1/*` 返回 `503`
  `GW_ADMIN_UNCONFIGURED`；令牌缺失/错误/禁用一律 `401`，能力不足 `403`。
- **RBAC**：`super_admin` / `operator` / `support` / `auditor` 四种角色，按 capability 裁决（见契约文档矩阵）。
- **全量审计**：所有管理端写操作（POST/PUT/PATCH/DELETE，成功或失败）写 `admin_audit_log`；
  审计写入失败返回 `500 GW_ADMIN_AUDIT_FAILED`，不静默放行。
- **隐私**：管理端接口绝不返回请求/响应正文（REQ-GW-006）、`byok_keys.envelope`、明文 API Key
  或环境变量密钥值；BYOK 只暴露 `provider` 与 `updated_at`，env key 只暴露布尔就绪态。
- **联动**：`PUT /admin/v1/users/:userId/override` 写入的 `user_overrides` 立即被 `lic.evaluate` 采用
  （`suspended`/`banned` 拒绝；`daily_quota_override` 覆盖默认 `GW_DAILY_QUOTA`；`expires_at` 过期自动失效）。

模块：运营驾驶舱、用户与会话、套餐与配额、模型目录与策略、调用日志 Trace、用量成本与告警、
Telemetry 与反馈、RBAC 与审计。完整请求/响应结构与错误码见
[`cloud/admin-portal/API_CONTRACT.md`](../admin-portal/API_CONTRACT.md)。

数据库新增表（`db.mjs` 幂等建表）：`admin_users` / `admin_audit_log` / `user_overrides` /
`plans`（默认 free/pro/team）/ `model_policies` / `alert_rules` / `telemetry_events` / `feedback_tickets`。

> 测试隔离：`GW_DATA_DIR` 可把 SQLite 数据目录指向临时目录（默认仍是 `.data/`）；仅供测试/本地隔离，生产不要设置。

## 密钥与计费边界

- **BYOK**：按 `(user_id, provider)` 多租户信封加密入库，重启不丢；BYOK / 请求自带密钥透传**不扣减**平台 `GW_DAILY_QUOTA`。
- **平台**：环境变量 `GW_OPENAI_KEY` / `GW_DEEPSEEK_KEY` / `GW_ANTHROPIC_KEY` / `GW_GEMINI_KEY`（仅内存用，不落盘；仅平台密钥调用计入日额度与 `usage` 真实 token 落库）。
  - **设一次长期生效**：`cp .env.example .env` 填入 key，之后 `npm start` 会经 `--env-file-if-exists=.env` 自动加载（`.env` 已 gitignore，缺文件也不报错；或仍可 `GW_DEEPSEEK_KEY=… node server.mjs` 临时传）。

平台/请求 key **不落盘、不写日志**；BYOK 落库前信封加密，**磁盘无明文**。`.env`、`.data/` 均已 gitignore——不要把 key 或 DB 提交进仓库。

## 持久化与加密（PI-GW-DEV-06）

- **存储**：SQLite（Node 内置 `node:sqlite`），库文件 `.data/gw.db`（+`-wal`/`-shm`）。
  表：`sessions`（会话令牌）、`byok_keys`（**信封密文**）、`usage`（脱敏用量元数据，无正文）。替原 `.data/*.json`。
- **信封加密（正式 GW-02）**：每条 BYOK 密文用一把**独立随机 DEK**（AES-256-GCM）加密；DEK 被主密钥 **KEK** 包裹后随密文存。
  - **KEK 与密文分离**：KEK 在库外——`env GW_MASTER_KEY`（优先，32B hex/base64）或本地 `.data/gw.master.key`（dev 懒生成，0600）；密文在 `gw.db`。泄露其一不足以解密。
  - **KMS 同形**：`kms.mjs` 的 `LocalKms` 与真实云 KMS 实现同一 `generateDataKey` / `unwrapDataKey` 接口，正式仓 `GW_KMS_PROVIDER=aws|gcp` 换 provider 即可，KEK 永不离开 KMS。
- 配置：`GW_MASTER_KEY`（KEK）、`GW_KMS_PROVIDER`（默认 `local`）、`GW_ADMIN_TOKEN`（管理端 Bootstrap SuperAdmin，建议 ≥32 字节随机串）。

## 日志（dev 回查）

- `[GW-INVOKE]` 阶段日志**同时写 stdout 和 `.data/gateway.log`**（JSONL，0600；单文件 + 一份 `gateway.log.1` 轮转，
  默认 8 MiB，`GW_LOG_MAX_BYTES` 可调）。
- 每请求最后一条是 `invoke_completed`：`status`（`ok` / `upstream_http_error` / `upstream_protocol_error` /
  `upstream_stream_error` / `upstream_error` / `upstream_cancelled` / `client_disconnected` / `incomplete_stream`）、
  `stopReason`、`usage`、`completionObserved`、`textSha256`/`textUtf8Bytes`、`contentChunkCount`。
- 记录只含请求身份（`requestId`/`turnId`/轮次）、阶段、耗时和脱敏计量；**不含正文、令牌或密钥**（REQ-GW-006）。
- `GW-INVOKE` 的 `turnId` 取自客户端 `X-Binder-Turn-Id` 请求头，可用于和客户端回合日志按 `turnId` 对齐。

## 自验（需你自己的 key）

```bash
curl -s localhost:8787/health
curl -s -XPOST localhost:8787/gate/check

curl -N -XPOST localhost:8787/invoke/stream \
  -H 'Content-Type: application/json' \
  -d '{"provider":"deepseek","model":"deepseek-chat","messages":[{"role":"user","content":"用一句话介绍你自己"}],"api_key":"sk-你的key"}'
```

应看到 `event: chunk` 流式文本，末尾 `event: done`。

## 供应商适配（Adapter V2 `DRIVER_REGISTRY` SPI）

- `openai` / `deepseek`（`openai-chat` / `openai-compat`）：OpenAI 兼容流式；`o1/o3/o4/gpt-5` 自动使用 `max_completion_tokens`；仅 OpenAI 官方或声明 `promptCache: 'openai_key'` 的模型下发 `prompt_cache_key`；`deepseek-reasoner` 采集并无损回放 `reasoning_content`。
- `anthropic`（`anthropic`）：Messages API（`x-api-key` + `anthropic-version`）、3 处 `ephemeral` KV-Cache 断点、多模态 `image` 转换、流中 `overloaded_error` → `HTTP_529`、以及 `thinking` + `signature` 不透明回放。
- `gemini`（`gemini`）：GenerateContent SSE API（`x-goog-api-key`）、递归 Schema 清洗（含 `format` 白名单与嵌套空对象占位）、多模态 `inlineData`、`thoughtSignature` 不透明回放与 `MAX_TOKENS`/`SAFETY` 截断门控。

## 客户端接入状态

客户端 `ag_start_turn` / `ent::gateway` 已全量接入本网关真实 HTTP SSE（含 `MODEL_CATALOG` 缓存同步、SHA-256 载荷证明、流中取消与 `check_gate_detailed` 门禁）。
