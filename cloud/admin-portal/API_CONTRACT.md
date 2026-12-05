# Binder Admin Portal API 契约（W-07 第一阶段）

> 状态：**已实现并验证**（后端全量 API + 安全底座）。
> 适用实现：`cloud/dev-gateway/admin_*.mjs`（与 dev-gateway 同进程）。
> 下一阶段前端（管理端 Web UI）直接以本文档为唯一接口契约。

---

## 0. 范围与非目标

本阶段提供管理端（Admin Portal）**全部后端接口**：

| 模块 | 能力 |
|---|---|
| 运营驾驶舱 | 活跃用户、24h/7d 调用趋势、Token/成本、Provider 成功率与延迟、网关 build/内存/运行时长 |
| 用户与会话 | 用户列表（分页/搜索/状态/套餐）、用户画像、有效会话、BYOK 脱敏列表、近 7 天分模型用量、近期错误、强制下线 |
| 订阅、套餐与配额 | 套餐目录 CRUD、用户级人工 override（档位/配额/封禁/备注/有效期） |
| 模型目录与路由 | `MODEL_CATALOG` 与 `model_policies` 合并视图、运营策略更新、Provider 只读健康探测 |
| 调用日志与 Trace | 流式安全解析 `gateway.log`（含 `.1` 轮转）、多维过滤、坏行容错、单请求阶段瀑布 |
| 用量、成本与风控 | 按日/Provider/Model 聚合（含 cache/reasoning token）、成本估算、告警规则 CRUD、异常触发检测 |
| Telemetry 与反馈 | 桌面端脱敏事件上报、事件汇总、反馈工单 |
| RBAC 与审计 | 当前身份与能力、管理员账号 CRUD、审计日志检索 |

**非目标（本阶段明确不做）：**

- 管理端前端页面、登录页、路由与图表（下一阶段）。
- 计费/支付、真实订阅扣款、发票。
- 修改网关数据面路由（`/invoke/stream`、`/byok/*`、`/v1/*`、`/models`）的行为。
- 让 `plans` / `model_policies` 反向控制数据面（见 §10 边界说明）。

---

## 1. 基础约定

### 1.1 Base URL

与 dev-gateway 同源（默认 `http://127.0.0.1:8787`）：

```
/admin/v1/*       管理端接口（必须管理员令牌）
/telemetry/events 桌面端脱敏上报（公开或携带普通用户会话）
```

### 1.2 鉴权

```
Authorization: Bearer <admin-token>
```

- 管理端令牌与普通用户 `sessions` 表**完全隔离**，互不通用。
- `GW_ADMIN_TOKEN` 为 Bootstrap SuperAdmin（环境变量，进程启动时读取）。
- 其他管理员通过 `POST /admin/v1/admins` 创建；服务端只存 `sha256(token)`，**响应不回显令牌**。
- 管理端只接受 `Authorization` 头，不接受 query / body 令牌。
- 鉴权失败语义：

| 场景 | HTTP | `error` |
|---|---|---|
| 管理端整体未配置（无 `GW_ADMIN_TOKEN` 且无启用管理员） | `503` | `GW_ADMIN_UNCONFIGURED` |
| 缺少令牌 | `401` | `GW_ADMIN_UNAUTHORIZED`（`details.reason=missing_token`） |
| 令牌错误 / 已禁用 | `401` | `GW_ADMIN_UNAUTHORIZED`（`details.reason=invalid_token`） |
| 角色能力不足 | `403` | `GW_ADMIN_FORBIDDEN` |

> 设计取舍：禁用账号与错误令牌统一返回 `401 invalid_token`，避免攻击者用响应差异判断令牌是否存在。
>
> 恢复路径：若 `admin_users` 中已无启用管理员，设置 `GW_ADMIN_TOKEN` 并重启网关即可重新进入
> （Bootstrap 令牌始终可用）；这也是本阶段不提供“自助找回”的原因。

### 1.3 请求/响应格式

- 请求体：JSON object（写操作最大 **1 MiB**；Telemetry 最大 **64 KiB**）。
- 响应：JSON object；统一响应头：
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
- 时间：ISO 8601 UTC 字符串（如 `2026-12-05T11:00:00.000Z`）。
- 分页：`page`（默认 1，≥1）、`page_size`（默认值见各接口，上限 100；Traces/Audit 上限 200）。
- 时间范围参数 `from` / `to`：**闭区间**（`from <= t <= to`）。缺省时：
  - Dashboard：固定最近 24h / 7d，无参数。
  - Usage / Telemetry：`to=now`，`from=to-7d`；最大跨度 366 天。
- 未知管理端路径 → `404 GW_ADMIN_NOT_FOUND`；已知路径但方法不匹配 → `405 GW_ADMIN_METHOD_NOT_ALLOWED`（响应头 `Allow`）。

### 1.4 错误响应模型

```json
{
  "error": "GW_ADMIN_INVALID_REQUEST",
  "message": "field 长度必须是 1..64",
  "details": { "field": "name" }
}
```

`message` 为面向人的简短说明；前端应以 `error`（机器码）分支。`details` 可选。

错误码全集见 §12。

### 1.5 分页响应模型

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "page_size": 20,
  "total_pages": 0
}
```

部分接口附加 `filters`。`feedback` 直接返回同结构；`admins` 同结构；`traces` 另有 `log` 统计。

---

## 2. 角色与能力矩阵（RBAC）

四种角色：`super_admin` / `operator` / `support` / `auditor`。

| capability | super_admin | operator | support | auditor |
|---|:---:|:---:|:---:|:---:|
| `dashboard:read` | ✓ | ✓ | ✓ | ✓ |
| `users:read` | ✓ | ✓ | ✓ | ✓ |
| `users:write` | ✓ | ✓ | — | — |
| `plans:read` | ✓ | ✓ | — | ✓ |
| `plans:write` | ✓ | — | — | — |
| `models:read` | ✓ | ✓ | — | ✓ |
| `models:write` | ✓ | ✓ | — | — |
| `providers:probe` | ✓ | ✓ | — | — |
| `traces:read` | ✓ | ✓ | ✓ | ✓ |
| `usage:read` | ✓ | ✓ | ✓ | ✓ |
| `alerts:read` | ✓ | ✓ | — | ✓ |
| `alerts:write` | ✓ | ✓ | — | — |
| `telemetry:read` | ✓ | ✓ | ✓ | ✓ |
| `feedback:read` | ✓ | ✓ | ✓ | ✓ |
| `feedback:write` | ✓ | ✓ | ✓ | — |
| `admins:read` | ✓ | — | — | ✓ |
| `admins:write` | ✓ | — | — | — |
| `audit:read` | ✓ | ✓ | — | ✓ |

规则：

- `auditor` 只读：所有 capability 均以 `:read` 结尾，任何 POST/PUT/PATCH 均 `403`。
- 管理端写路由只有 `super_admin` / `operator`（`feedback` 额外允许 `support`）。
- 前端可直接消费 `GET /admin/v1/me` 的 `capabilities` 做按钮级隐藏；服务端仍做强制裁决。

---

## 3. 审计（所有写操作强制）

所有 `/admin/v1/*` 写操作（`POST` / `PUT` / `PATCH` / `DELETE`）在鉴权通过后**必须**写一条
`admin_audit_log`，包括：

- 成功操作；
- 参数校验失败（`400`）；
- 权限不足（`403`，含 `required_capability`）；
- 业务不存在（`404`）；
- 服务端错误（`500`）。

审计写入失败 → 响应 `500 GW_ADMIN_AUDIT_FAILED`（不静默放行）。

> 失败语义说明：写操作与审计写入不是同一事务。若业务写入已提交但审计写入失败，响应仍为 `500`
> 且不回显内部异常；调用方应重试并核对 `GET /admin/v1/audit-logs`。这是 dev 阶段的有意取舍
> （SQLite 单连接 + 保持实现简单），下一阶段可改为同一事务。

审计记录结构：

```json
{
  "id": 42,
  "ts": "2026-12-05T11:00:00.000Z",
  "actor_id": "env:GW_ADMIN_TOKEN",
  "actor_role": "super_admin",
  "action": "users.override_update",
  "target_type": "user",
  "target_id": "u_a@example.com",
  "detail": {
    "method": "PUT",
    "path": "/admin/v1/users/u_a@example.com/override",
    "status": 200,
    "request": { "changes": { "status": "suspended" } }
  }
}
```

`action` 取值：

```
plans.create | plans.update
users.revoke_sessions | users.override_update
models.policy_update
providers.health_check
alerts.rule_create | alerts.rule_update
feedback.create | feedback.update
admins.create | admins.update
```

> `GET` 只读接口不写审计。未通过管理员鉴权的请求（401/503）无 actor，不写审计。

---

## 4. 端点总览

| # | 方法 | 路径 | 能力 | 审计 |
|---|---|---|---|---|
| 1 | GET | `/admin/v1/me` | 登录即可 | — |
| 2 | GET | `/admin/v1/dashboard/overview` | `dashboard:read` | — |
| 3 | GET | `/admin/v1/users` | `users:read` | — |
| 4 | GET | `/admin/v1/users/:userId` | `users:read` | — |
| 5 | POST | `/admin/v1/users/:userId/revoke-sessions` | `users:write` | ✓ |
| 6 | GET | `/admin/v1/plans` | `plans:read` | — |
| 7 | POST | `/admin/v1/plans` | `plans:write` | ✓ |
| 8 | PUT | `/admin/v1/plans/:planId` | `plans:write` | ✓ |
| 9 | PUT | `/admin/v1/users/:userId/override` | `users:write` | ✓ |
| 10 | GET | `/admin/v1/models` | `models:read` | — |
| 11 | PUT | `/admin/v1/models/:modelId/policy` | `models:write` | ✓ |
| 12 | POST | `/admin/v1/providers/:provider/health-check` | `providers:probe` | ✓ |
| 13 | GET | `/admin/v1/traces` | `traces:read` | — |
| 14 | GET | `/admin/v1/traces/:requestId` | `traces:read` | — |
| 15 | GET | `/admin/v1/usage/analytics` | `usage:read` | — |
| 16 | GET | `/admin/v1/alerts/rules` | `alerts:read` | — |
| 17 | POST | `/admin/v1/alerts/rules` | `alerts:write` | ✓ |
| 18 | PUT | `/admin/v1/alerts/rules/:id` | `alerts:write` | ✓ |
| 19 | GET | `/admin/v1/alerts/triggered` | `alerts:read` | — |
| 20 | GET | `/admin/v1/telemetry/summary` | `telemetry:read` | — |
| 21 | GET | `/admin/v1/feedback` | `feedback:read` | — |
| 22 | POST | `/admin/v1/feedback` | `feedback:write` | ✓ |
| 23 | PATCH | `/admin/v1/feedback/:id` | `feedback:write` | ✓ |
| 24 | GET | `/admin/v1/admins` | `admins:read` | — |
| 25 | POST | `/admin/v1/admins` | `admins:write` | ✓ |
| 26 | PATCH | `/admin/v1/admins/:id` | `admins:write` | ✓ |
| 27 | GET | `/admin/v1/audit-logs` | `audit:read` | — |
| 28 | POST | `/telemetry/events` | 公开 / 用户会话 | — |

---

## 5. 端点详细契约

### 5.1 `GET /admin/v1/me`

返回当前管理员身份、能力与角色目录（前端权限初始化）。

```json
{
  "actor": { "id": "env:GW_ADMIN_TOKEN", "name": "Bootstrap SuperAdmin", "role": "super_admin", "source": "bootstrap" },
  "capabilities": ["dashboard:read", "users:read", "users:write", "..."],
  "roles": [
    { "role": "super_admin", "capabilities": ["..."] },
    { "role": "operator", "capabilities": ["..."] },
    { "role": "support", "capabilities": ["..."] },
    { "role": "auditor", "capabilities": ["..."] }
  ],
  "gateway_build": "c7cd892b…",
  "server_time": "2026-12-05T11:00:00.000Z"
}
```

`source`：`bootstrap`（环境变量）| `admin_user`（`admin_users` 表）。

---

### 5.2 `GET /admin/v1/dashboard/overview`

无参数。数据来源混合（响应内 `sources` 已标注）：

- **calls / provider 成功率 / 延迟 / 趋势**：`gateway.log`（含 BYOK 与请求自带密钥调用）。
- **tokens / cost**：`usage` 表（仅平台密钥计量；BYOK 透传按既有网关行为不计入）+ 静态估算价目。
- **users / sessions**：`usage` / `sessions` / `byok_keys` / `user_overrides` 派生。

```json
{
  "generated_at": "2026-12-05T11:00:00.000Z",
  "gateway": {
    "build_hash": "c7cd892b…",
    "node_version": "v23.11.0",
    "uptime_seconds": 120,
    "memory": { "rss_mb": 88.4, "heap_used_mb": 12.1, "heap_total_mb": 20.5 }
  },
  "users": { "total": 12, "active_24h": 3, "active_7d": 8, "restricted": 1, "new_24h": 1 },
  "sessions": { "active": 4, "total": 9 },
  "calls": {
    "last_24h": 42,
    "last_7d": 210,
    "completed_24h": 40,
    "errors_24h": 2,
    "error_rate_24h": 0.05,
    "trend_24h": [{ "hour": "2026-12-04T11:00:00.000Z", "calls": 1, "tokens": 120 }],
    "trend_7d": [{ "date": "2026-11-29", "calls": 20, "tokens": 4000 }]
  },
  "tokens": {
    "last_24h": {
      "prompt_tokens": 1000, "completion_tokens": 200, "total_tokens": 1200,
      "cache_read_tokens": 300, "cache_write_tokens": 50, "reasoning_tokens": 80
    },
    "last_7d": { "prompt_tokens": 6000, "completion_tokens": 1200, "total_tokens": 7200, "cache_read_tokens": 1800, "cache_write_tokens": 300, "reasoning_tokens": 400 }
  },
  "cost": {
    "currency": "USD",
    "estimated_24h_usd": 0.0031,
    "estimated_7d_usd": 0.0182,
    "pricing_version": "dev-estimate-2026-12",
    "pricing_note": "静态估算价目（USD / 1M tokens），仅用于运营观察，非账单口径；未知模型按 0 计。",
    "by_model_7d": [
      { "model": "deepseek-flash", "provider": "deepseek", "prompt_tokens": 6000, "completion_tokens": 1200, "estimated_usd": 0.0022, "priced": true }
    ]
  },
  "providers": [
    {
      "provider": "deepseek", "calls_24h": 30, "errors_24h": 1, "success_rate": 0.9667,
      "avg_latency_ms": 1840, "env_key_configured": true
    }
  ],
  "log": { "files": 2, "malformed_lines": 0, "ignored_lines": 3, "partial_tail": 0, "missing_files": 0, "truncated": false },
  "sources": {
    "calls_and_latency": "gateway.log（含 BYOK/请求自带密钥调用）",
    "tokens_and_cost": "usage 表（仅平台密钥计量；BYOK 透传不计入）+ 静态估算价目",
    "users": "usage / sessions / byok_keys / user_overrides 派生"
  }
}
```

字段说明：

- `success_rate` / `avg_latency_ms`：仅统计已终态请求（排除 `in_progress`）；无样本时 `null`。
- `trend_24h`：24 个小时桶（含当前小时），空桶补 0；`trend_7d`：7 个 UTC 日桶。
- `error_rate_24h`：已终态请求中非 `ok` 占比；无样本 `null`。
- `restricted`：`user_overrides` 中生效的 `suspended`/`banned` 用户数。
- `new_24h`：首次 `usage` 记录出现在 24h 内的用户数（以计量数据为准）。

---

### 5.3 `GET /admin/v1/users`

查询参数：

| 参数 | 类型 | 说明 |
|---|---|---|
| `page` | int | 默认 1 |
| `page_size` | int | 默认 20，1..100 |
| `search` | string | `user_id` 模糊匹配（`LIKE`，`%`/`_`/`\` 已转义），≤200 |
| `status` | enum | `active` / `suspended` / `banned`；按生效 override 过滤 |
| `plan` | string | 套餐 ID；按生效 override 的 `plan_tier` 过滤（默认 `free`） |

```json
{
  "items": [
    {
      "user_id": "u_a@example.com",
      "status": "active",
      "plan_tier": "free",
      "daily_quota_limit": 5000,
      "daily_quota_used": 12,
      "daily_quota_remaining": 4988,
      "calls_today": 12,
      "tokens_today": 3400,
      "calls_24h": 12,
      "calls_7d": 80,
      "tokens_7d": 22000,
      "last_used_at": "2026-12-05T10:59:00.000Z",
      "active_sessions": 1,
      "byok_provider_count": 2,
      "override_active": false,
      "override_expires_at": null
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 20,
  "total_pages": 1
}
```

用户集合来自 `usage` ∪ `sessions` ∪ `byok_keys` ∪ `user_overrides`（无独立 users 表）。
`status`/`plan_tier`/`daily_quota_limit` 采用**生效 override**：`expires_at <= now` 视为无 override。

---

### 5.4 `GET /admin/v1/users/:userId`

`userId` 为路径参数（需 URL 编码）。用户不存在（四张来源表均无记录）→ `404 GW_ADMIN_USER_NOT_FOUND`。

```json
{
  "user_id": "u_a@example.com",
  "status": "active",
  "plan_tier": "free",
  "daily_quota": { "limit": 5000, "used_today": 12, "remaining": 4988 },
  "usage": {
    "total_calls": 210,
    "calls_today": 12,
    "calls_7d": 80,
    "calls_30d": 190,
    "tokens_7d": 22000,
    "tokens_30d": 61000,
    "prompt_tokens_7d": 18000,
    "completion_tokens_7d": 2500,
    "cache_read_tokens_7d": 4000,
    "reasoning_tokens_7d": 900,
    "first_seen_at": "2026-11-01T00:00:00.000Z",
    "last_seen_at": "2026-12-05T10:59:00.000Z"
  },
  "by_model_last_7d": [
    {
      "provider": "deepseek", "model": "deepseek-flash", "calls": 80,
      "prompt_tokens": 18000, "completion_tokens": 2500, "total_tokens": 22000,
      "cache_read_tokens": 4000, "reasoning_tokens": 900,
      "last_used_at": "2026-12-05T10:59:00.000Z"
    }
  ],
  "sessions": {
    "active": 1,
    "items": [{ "session_id": "sess_3f2a…", "expires_at": "2026-12-06T10:00:00.000Z" }]
  },
  "byok": {
    "count": 1,
    "providers": [{ "provider": "openai", "updated_at": "2026-12-01T00:00:00.000Z" }]
  },
  "override": {
    "effective": true,
    "effective_status": "active",
    "raw": {
      "user_id": "u_a@example.com", "status": "active", "plan_tier": "free",
      "daily_quota_override": 8000, "image_daily_quota_override": null,
      "web_daily_quota_override": null, "expires_at": null,
      "note": "大客户临时提额", "updated_at": "2026-12-04T00:00:00.000Z"
    }
  },
  "recent_errors": [
    {
      "request_id": "2e77ccd0-…", "turn_id": "t-1796…", "provider": "deepseek",
      "model": "deepseek-flash", "status": "upstream_http_error",
      "started_at": "2026-12-05T10:00:00.000Z", "elapsed_ms": 900,
      "error_code": "GW_UPSTREAM", "upstream_status": 500, "reason_code": null
    }
  ]
}
```

安全字段：

- `sessions.items[].session_id` 为 `sha256(token)` 前 16 hex 的**不可逆短标识**，不是会话令牌。
- `byok.providers[]` 只有 `provider` + `updated_at`；**无 envelope、无明文、无 preview**。
- `recent_errors` 为最近 7 天该用户的非 `ok` 请求，只含机器码与耗时，绝不含请求/响应正文。
- `override.raw` 在无 override 时为 `null`；过期 override 仍在 `raw` 中可见，但 `effective=false`。

---

### 5.5 `POST /admin/v1/users/:userId/revoke-sessions`

请求体（可选）：

```json
{ "reason": "账号疑似泄露" }
```

响应：

```json
{ "ok": true, "user_id": "u_a@example.com", "revoked": 2 }
```

`revoked` 为该用户被删除的会话数（含已过期残留）。用户不存在 → `404 GW_ADMIN_USER_NOT_FOUND`。

---

### 5.6 `GET /admin/v1/plans`

```json
{
  "plans": [
    {
      "id": "free", "name": "Free", "daily_requests": 5000, "monthly_tokens": 1000000,
      "image_daily_quota": 5, "web_daily_quota": 100, "price_cents": 0,
      "enabled": true, "updated_at": "2026-12-01T00:00:00.000Z"
    },
    { "id": "pro", "name": "Pro", "daily_requests": 20000, "monthly_tokens": 50000000, "image_daily_quota": 100, "web_daily_quota": 1000, "price_cents": 1900, "enabled": true, "updated_at": "…" },
    { "id": "team", "name": "Team", "daily_requests": 100000, "monthly_tokens": 300000000, "image_daily_quota": 500, "web_daily_quota": 5000, "price_cents": 9900, "enabled": true, "updated_at": "…" }
  ]
}
```

> `plans.daily_requests` 为**目录元数据**；网关实际日额度 = `user_overrides.daily_quota_override ?? GW_DAILY_QUOTA`（见 §10）。

---

### 5.7 `POST /admin/v1/plans`

请求体：

| 字段 | 必填 | 约束 |
|---|---|---|
| `id` | ✓ | `^[a-z0-9][a-z0-9_-]{1,31}$` |
| `name` | ✓ | 1..64 |
| `daily_requests` | — | 0..100000000，默认 0 |
| `monthly_tokens` | — | 0..10000000000，默认 0 |
| `image_daily_quota` | — | 0..10000000，默认 0 |
| `web_daily_quota` | — | 0..10000000，默认 0 |
| `price_cents` | — | 0..100000000，默认 0 |
| `enabled` | — | bool，默认 `true` |

响应 `201`：

```json
{ "plan": { "id": "growth", "name": "Growth", "daily_requests": 500, "monthly_tokens": 2000000, "image_daily_quota": 10, "web_daily_quota": 50, "price_cents": 990, "enabled": true, "updated_at": "…" } }
```

错误：`409 GW_ADMIN_PLAN_EXISTS`；`400 GW_ADMIN_INVALID_REQUEST`。

---

### 5.8 `PUT /admin/v1/plans/:planId`

请求体为上述字段的**任意子集**（至少一个）：

```json
{ "name": "Growth Plus", "price_cents": 1290, "enabled": false }
```

响应 `200` `{ "plan": { … } }`。不存在 → `404 GW_ADMIN_PLAN_NOT_FOUND`。

---

### 5.9 `PUT /admin/v1/users/:userId/override`

人工处置用户（**merge 语义**：未提供的字段保留现状；`null` 表示清空可空字段）。

请求体（至少一个字段）：

| 字段 | 类型 | 约束 |
|---|---|---|
| `status` | enum | `active` / `suspended` / `banned` |
| `plan_tier` | string\|null | 必须是已登记套餐 ID（`plans.id`） |
| `daily_quota_override` | int\|null | 0..10000000；`null` 回落 `GW_DAILY_QUOTA` |
| `image_daily_quota_override` | int\|null | 0..10000000 |
| `web_daily_quota_override` | int\|null | 0..10000000 |
| `expires_at` | ISO\|null | 过期后整条 override 自动失效 |
| `note` | string\|null | ≤1000 |

```json
{
  "status": "suspended",
  "daily_quota_override": 0,
  "expires_at": "2026-12-31T00:00:00.000Z",
  "note": "风控人工停用"
}
```

响应 `200`：

```json
{
  "user_id": "u_a@example.com",
  "user_exists": true,
  "override": {
    "user_id": "u_a@example.com", "status": "suspended", "plan_tier": null,
    "daily_quota_override": 0, "image_daily_quota_override": null,
    "web_daily_quota_override": null, "expires_at": "2026-12-31T00:00:00.000Z",
    "note": "风控人工停用", "updated_at": "2026-12-05T11:00:00.000Z"
  }
}
```

- `user_exists=false` 表示该 `userId` 此前无任何 usage/session/byok/override 记录（允许预先处置，但前端应提示拼写风险）。
- 生效规则由 `lic.evaluate` 强制执行：
  - `suspended` → 门禁 `denied` / `reason=user_suspended`；
  - `banned` → `denied` / `reason=user_banned`；
  - `daily_quota_override` 覆盖 `GW_DAILY_QUOTA`；
  - `expires_at` 过期 → 视为无 override。

错误：`400 GW_ADMIN_PLAN_UNKNOWN`；`400 GW_ADMIN_INVALID_REQUEST`。

---

### 5.10 `GET /admin/v1/models`

合并 `MODEL_CATALOG`（代码内 SSOT）与 `model_policies`（运营状态），并仅返回 env key 是否就绪。

```json
{
  "models": [
    {
      "model_id": "deepseek-flash",
      "provider": "deepseek",
      "label": "DeepSeek Flash",
      "source": "preset",
      "driver": "openai-chat",
      "enabled": true,
      "is_default": false,
      "rpm_limit": null,
      "note": null,
      "policy_updated_at": null,
      "env_key_configured": true,
      "limits": { "contextWindow": 147000, "maxOutputTokens": 16384, "maxTokensParam": "max_tokens", "roundDeadlineSecs": 180, "streamIdleDeadlineSecs": 60 },
      "capabilities": { "tools": true, "parallelTools": true, "vision": true, "visionSupport": "supported", "pdf": false, "promptCache": "auto_prefix", "reasoning": "deepseek_cot", "requiresReasoningReplay": true, "supportsStreamIncludeUsage": true }
    }
  ],
  "generated_at": "2026-12-05T11:00:00.000Z",
  "note": "model_policies 为运营控制面元数据（启停/默认/RPM/备注）；网关数据面仍由 MODEL_CATALOG + env/BYOK 就绪态决定。"
}
```

- `source`：`preset`（来自 `MODEL_CATALOG`）| `policy_only`（仅 DB 有策略行，如自定义模型）。
- 无策略行时 `enabled=true` / `is_default=false` / `rpm_limit=null`。
- `env_key_configured` 仅表示 `GW_<PROVIDER>_KEY` 是否非空，**绝不返回值**。

---

### 5.11 `PUT /admin/v1/models/:modelId/policy`

请求体（至少一个字段）：

| 字段 | 类型 | 约束 |
|---|---|---|
| `enabled` | bool | 运营启停（控制面） |
| `is_default` | bool | 设为 `true` 时自动清除其他模型的默认标记（互斥） |
| `rpm_limit` | int\|null | 1..1000000；`null` 表示不限制 |
| `note` | string\|null | ≤500 |

响应 `200`：

```json
{ "model": { "model_id": "deepseek-flash", "provider": "deepseek", "enabled": false, "is_default": true, "rpm_limit": 60, "note": "maintenance", "policy_updated_at": "…", "…": "…" } }
```

`modelId` 必须是 `MODEL_CATALOG` 中的模型，或已存在策略行；否则 `404 GW_ADMIN_MODEL_NOT_FOUND`。

---

### 5.12 `POST /admin/v1/providers/:provider/health-check`

使用网关环境密钥发起**只读 1-token 探测**（复用 `probeByokConnection`），绝不回显密钥。

请求体（可选）：

```json
{ "model": "deepseek-flash" }
```

响应 `200`（无 key 时）：

```json
{
  "provider": "deepseek", "reachable": false, "model": null,
  "latency_ms": 0, "error_code": "KEY_NOT_CONFIGURED",
  "env_key_configured": false, "checked_at": "2026-12-05T11:00:00.000Z"
}
```

响应 `200`（有 key 时）：

```json
{
  "provider": "deepseek", "reachable": true, "model": "deepseek-flash",
  "latency_ms": 312, "error_code": null, "message": "连通性验证通过",
  "env_key_configured": true, "checked_at": "2026-12-05T11:00:00.000Z"
}
```

`error_code` 可能值（来自探测器）：`KEY_NOT_CONFIGURED` / `INVALID_API_KEY` / `QUOTA_EXCEEDED` /
`MODEL_OR_REQUEST_REJECTED` / `UPSTREAM_HTTP_ERROR` / `NETWORK_TIMEOUT` / `NETWORK_UNREACHABLE`。

未知 provider → `404 GW_ADMIN_PROVIDER_NOT_FOUND`。探测超时约 12s。

---

### 5.13 `GET /admin/v1/traces`

查询参数：

| 参数 | 说明 |
|---|---|
| `user_id` | 精确匹配（来自 `gate_passed`/`request_accepted` 阶段） |
| `turn_id` | 精确匹配（客户端 `X-Binder-Turn-Id`） |
| `request_id` | 精确匹配 |
| `provider` | 精确匹配（来自 `upstream_request_started`） |
| `status` | 终态字符串：`ok` / `upstream_http_error` / `upstream_protocol_error` / `upstream_stream_error` / `upstream_error` / `upstream_cancelled` / `client_disconnected` / `incomplete_stream`；特殊过滤值 `error`（任意非 `ok` 且非 `in_progress`）与 `in_progress`（无 `invoke_completed`） |
| `since` / `until` | ISO，按请求开始时间过滤（闭区间） |
| `page` / `page_size` | 默认 50，上限 200 |

```json
{
  "items": [
    {
      "request_id": "2e77ccd0-…",
      "turn_id": "t-1796450425956-1",
      "model_call_round": "1",
      "user_id": "u_a@example.com",
      "provider": "deepseek",
      "model": "deepseek-flash",
      "status": "ok",
      "is_error": false,
      "started_at": "2026-12-05T06:00:26.220Z",
      "finished_at": "2026-12-05T06:00:27.921Z",
      "elapsed_ms": 1701,
      "phase_count": 12,
      "key_source": "env",
      "message_count": 2,
      "tool_count": 1,
      "requested_max_tokens": 65536,
      "usage": { "prompt_tokens": 18022, "completion_tokens": 68, "total_tokens": 18090, "cache_read_tokens": 17920, "cache_write_tokens": 102, "reasoning_tokens": 52 },
      "completion_observed": true,
      "stop_reason": "stop",
      "content_chunk_count": 15,
      "text_utf8_bytes": 75,
      "text_sha256": "268f6e…",
      "error_code": null,
      "upstream_status": null,
      "reason_code": null
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 50,
  "total_pages": 1,
  "filters": { "user_id": "u_a@example.com", "turn_id": null, "request_id": null, "provider": null, "status": null, "since": null, "until": null },
  "log": {
    "files": 2, "lines": 1200, "parsed": 1180, "malformed_lines": 2,
    "ignored_lines": 18, "partial_tail": 1, "missing_files": 0, "truncated": false
  }
}
```

日志解析语义：

- 按 `.data/gateway.log.1`（旧）→ `.data/gateway.log`（新）合并；
- 分块解码（UTF-8 安全）、逐行 JSON 解析；
- `malformed_lines`：非法 JSON / 非对象；
- `ignored_lines`：合法 JSON 但不是可归属请求的阶段记录（如 `gateway_started`、缺 `requestId`/`phase`）；
- `partial_tail`：文件末尾无换行的半行（不解析，不视为坏行）；
- `truncated`：单文件超过 32 MiB 读取上限（保留已解析记录）；
- 文件缺失不报错，计 `missing_files`。

---

### 5.14 `GET /admin/v1/traces/:requestId`

返回单请求完整阶段瀑布：

```json
{
  "trace": { "request_id": "2e77ccd0-…", "status": "ok", "elapsed_ms": 1701, "…": "…" },
  "phases": [
    {
      "phase": "request_received",
      "ts": "2026-12-05T06:00:26.220Z",
      "elapsed_ms": 0,
      "delta_ms": 0,
      "detail": {}
    },
    {
      "phase": "gate_passed",
      "ts": "2026-12-05T06:00:26.221Z",
      "elapsed_ms": 1,
      "delta_ms": 1,
      "detail": { "userId": "u_a@example.com" }
    },
    {
      "phase": "invoke_completed",
      "ts": "2026-12-05T06:00:27.921Z",
      "elapsed_ms": 1701,
      "delta_ms": 1400,
      "detail": { "status": "ok", "stopReason": "stop", "completionObserved": true, "usage": { "prompt_tokens": 18022, "completion_tokens": 68, "total_tokens": 18090, "cache_read_tokens": 17920, "cache_write_tokens": 102, "reasoning_tokens": 52 } }
    }
  ],
  "log": { "malformed_lines": 2, "ignored_lines": 18, "partial_tail": 1, "truncated": false }
}
```

- `elapsed_ms`：日志内距请求开始的绝对耗时；`delta_ms`：与上一阶段的差值（≥0）。
- `detail` 为**字段白名单**：只允许身份/阶段/耗时/脱敏计量字段；
  `content` / `text` / `messages` / `prompt` / `preview` / `api_key` / `envelope` 等一律丢弃。
  即使日志中混入正文（例如显式 `partial_argument_audit` 产生的工具参数预览），管理端也不会回显。
- 未找到 → `404 GW_ADMIN_TRACE_NOT_FOUND`。

---

### 5.15 `GET /admin/v1/usage/analytics`

查询参数：`from`、`to`、`user_id`、`provider`。

```json
{
  "range": { "from": "2026-11-28T11:00:00.000Z", "to": "2026-12-05T11:00:00.000Z" },
  "filters": { "user_id": null, "provider": null },
  "totals": {
    "calls": 210, "prompt_tokens": 6000, "completion_tokens": 1200, "total_tokens": 7200,
    "cache_read_tokens": 1800, "cache_write_tokens": 300, "reasoning_tokens": 400,
    "gateway_calls": 205, "gateway_errors": 3
  },
  "daily": [
    { "date": "2026-12-05", "calls": 12, "prompt_tokens": 500, "completion_tokens": 100, "total_tokens": 600, "cache_read_tokens": 120, "cache_write_tokens": 20, "reasoning_tokens": 30 }
  ],
  "by_provider": [
    {
      "provider": "deepseek", "calls": 180, "prompt_tokens": 5000, "completion_tokens": 1000,
      "total_tokens": 6000, "cache_read_tokens": 1500, "cache_write_tokens": 250,
      "reasoning_tokens": 350, "gateway_calls": 178, "gateway_errors": 2,
      "success_rate": 0.9888, "avg_latency_ms": 1820
    }
  ],
  "by_model": [
    {
      "model": "deepseek-flash", "provider": "deepseek", "calls": 180,
      "prompt_tokens": 5000, "completion_tokens": 1000, "total_tokens": 6000,
      "cache_read_tokens": 1500, "cache_write_tokens": 250, "reasoning_tokens": 350,
      "estimated_usd": 0.0021
    }
  ],
  "cost": {
    "currency": "USD", "estimated_usd": 0.0182,
    "pricing_version": "dev-estimate-2026-12",
    "pricing_note": "静态估算价目（USD / 1M tokens），仅用于运营观察，非账单口径；未知模型按 0 计。"
  },
  "log": { "malformed_lines": 0, "ignored_lines": 3, "partial_tail": 0, "truncated": false },
  "sources": {
    "tokens": "usage 表（平台密钥计量）",
    "gateway_calls_and_latency": "gateway.log",
    "cost": "静态估算价目 × usage token"
  }
}
```

- `totals`/`daily`/`by_model` 的 token 细分包含 `cache_read_tokens`、`reasoning_tokens`。
- `by_provider` 合并两类来源：usage（token/calls）与日志（`gateway_calls`/成功率/延迟）。
- `estimated_usd` 为静态价目估算，**不是账单**；未知模型按 0 计（`by_model` 无 `priced` 字段，成本为 0）。

---

### 5.16 `GET /admin/v1/alerts/rules`

```json
{
  "rules": [
    { "id": "alr_018bb181f87e8194", "name": "错误率过高", "metric": "error_rate", "threshold": 0.2, "window_minutes": 60, "enabled": true, "updated_at": "2026-12-05T11:00:00.000Z" }
  ]
}
```

指标枚举：`error_rate`（0..1）、`avg_latency_ms`（≥0）、`request_count`（≥0）、`token_usage`（≥0）。

---

### 5.17 `POST /admin/v1/alerts/rules`

```json
{ "name": "错误率过高", "metric": "error_rate", "threshold": 0.2, "window_minutes": 60, "enabled": true }
```

| 字段 | 必填 | 约束 |
|---|---|---|
| `name` | ✓ | 1..64 |
| `metric` | ✓ | 上述枚举 |
| `threshold` | ✓ | `error_rate` 限制 0..1，其余 0..1e12 |
| `window_minutes` | ✓ | 1..10080 |
| `enabled` | — | bool，默认 true |

响应 `201` `{ "rule": { … } }`。

---

### 5.18 `PUT /admin/v1/alerts/rules/:id`

任意字段子集（至少一个）。响应 `200` `{ "rule": { … } }`；不存在 → `404 GW_ADMIN_ALERT_RULE_NOT_FOUND`。

---

### 5.19 `GET /admin/v1/alerts/triggered`

对每条启用规则，用真实数据计算窗口指标（`observed`），`observed > threshold` 判定触发。

```json
{
  "generated_at": "2026-12-05T11:00:00.000Z",
  "evaluated_count": 2,
  "triggered_count": 1,
  "results": [
    {
      "rule_id": "alr_…", "name": "错误率过高", "metric": "error_rate",
      "threshold": 0.2, "window_minutes": 60, "observed": 0.25,
      "triggered": true, "sample_size": 40, "source": "gateway.log",
      "evaluated_at": "2026-12-05T11:00:00.000Z"
    },
    {
      "rule_id": "alr_…", "name": "Token 用量", "metric": "token_usage",
      "threshold": 100000, "window_minutes": 1440, "observed": 7200,
      "triggered": false, "sample_size": 210, "source": "usage",
      "evaluated_at": "2026-12-05T11:00:00.000Z"
    }
  ],
  "note": "阈值判定为 observed > threshold；error_rate/延迟/请求数来自 gateway.log，token_usage 来自 usage 表。"
}
```

- `error_rate`：窗口内终态请求中非 `ok` 占比；
- `avg_latency_ms`：窗口内终态请求 `elapsed_ms` 均值；
- `request_count`：窗口内日志请求数；
- `token_usage`：窗口内 `usage.total_tokens` 之和；
- `sample_size`：参与计算的样本数（便于判断数据是否稀疏）。

---

### 5.20 `GET /admin/v1/telemetry/summary`

查询参数：`from`、`to`、`event_type`、`platform`、`app_version`、`user_id`。

```json
{
  "range": { "from": "2026-11-28T11:00:00.000Z", "to": "2026-12-05T11:00:00.000Z" },
  "filters": { "event_type": "", "platform": "", "app_version": "", "user_id": "" },
  "totals": { "events": 120, "error_events": 3, "error_rate": 0.025, "avg_duration_ms": 46 },
  "by_event_type": [{ "event_type": "app.start", "events": 40, "error_events": 0 }],
  "by_platform": [{ "platform": "macos", "events": 100 }],
  "by_app_version": [{ "app_version": "1.0.0", "events": 118 }],
  "recent_errors": [
    { "ts": "2026-12-05T10:00:00.000Z", "user_id": "u_a@example.com", "event_type": "app.crash", "app_version": "1.0.0", "platform": "macos", "duration_ms": 1000, "error_code": "E_CRASH" }
  ]
}
```

---

### 5.21 `GET /admin/v1/feedback`

查询参数：`page`、`page_size`（默认 20，上限 100）、`status`（`open` / `in_progress` / `resolved` / `closed`）、`category`、`user_id`。

```json
{
  "items": [
    {
      "id": "fb_55aefd6315a2babf",
      "ts": "2026-12-05T11:00:00.000Z",
      "user_id": "u_a@example.com",
      "category": "bug",
      "title": "导出失败",
      "status": "open",
      "assignee": null,
      "note": "复现步骤…",
      "updated_at": "2026-12-05T11:00:00.000Z"
    }
  ],
  "total": 1, "page": 1, "page_size": 20, "total_pages": 1
}
```

---

### 5.22 `POST /admin/v1/feedback`

```json
{ "category": "bug", "title": "导出失败", "user_id": "u_a@example.com", "note": "复现步骤…", "assignee": "operator-a", "status": "open" }
```

约束：`category` 1..64（必填）、`title` 1..200（必填）、`note` ≤4000、`assignee` ≤64、`user_id` ≤200、
`status` 枚举（默认 `open`）。响应 `201` `{ "ticket": { … } }`。

---

### 5.23 `PATCH /admin/v1/feedback/:id`

任意子集：`status` / `assignee` / `note` / `category` / `title`（至少一个）。
响应 `200` `{ "ticket": { … } }`；不存在 → `404 GW_ADMIN_FEEDBACK_NOT_FOUND`。

---

### 5.24 `GET /admin/v1/admins`

```json
{
  "items": [
    { "id": "adm_1ab2…", "name": "Op One", "role": "operator", "status": "active", "created_at": "2026-12-01T00:00:00.000Z", "updated_at": "2026-12-01T00:00:00.000Z" }
  ],
  "total": 1, "page": 1, "page_size": 20, "total_pages": 1
}
```

`token_hash` 与明文令牌**永不返回**。

---

### 5.25 `POST /admin/v1/admins`

仅 `super_admin`。请求体：

| 字段 | 必填 | 约束 |
|---|---|---|
| `name` | ✓ | 1..64 |
| `role` | ✓ | `super_admin` / `operator` / `support` / `auditor` |
| `token` | ✓ | 16..256；服务端只存 SHA-256 |
| `status` | — | `active`（默认）/ `disabled` |

响应 `201`：

```json
{
  "admin": { "id": "adm_1ab2…", "name": "Op One", "role": "operator", "status": "active", "created_at": "…", "updated_at": "…" },
  "token_notice": "令牌仅在本次请求中提交，服务端只保存 SHA-256 哈希，响应不会回显令牌。"
}
```

- 令牌由调用方生成并保管；响应**不含** `token`。
- 令牌哈希冲突 → `409 GW_ADMIN_ADMIN_TOKEN_CONFLICT`。

---

### 5.26 `PATCH /admin/v1/admins/:id`

任意子集：`name` / `role` / `status` / `token`（至少一个；`token` 表示轮换）。

- 轮换后旧令牌立即失效。
- 防锁死：若目标是唯一启用中的 `super_admin`，且未配置 Bootstrap 令牌，
  将其降级/停用 → `409 GW_ADMIN_LAST_SUPER_ADMIN`。
- 不存在 → `404 GW_ADMIN_ADMIN_NOT_FOUND`。

---

### 5.27 `GET /admin/v1/audit-logs`

查询参数：`actor_id`、`action`、`target_type`、`target_id`、`from`、`to`、`page`、`page_size`（默认 50，上限 200）。

```json
{
  "items": [
    {
      "id": 42,
      "ts": "2026-12-05T11:00:00.000Z",
      "actor_id": "env:GW_ADMIN_TOKEN",
      "actor_role": "super_admin",
      "action": "users.override_update",
      "target_type": "user",
      "target_id": "u_a@example.com",
      "detail": { "method": "PUT", "path": "/admin/v1/users/u_a@example.com/override", "status": 200, "request": { "changes": { "status": "suspended" } } }
    }
  ],
  "total": 1, "page": 1, "page_size": 50, "total_pages": 1,
  "filters": { "actor_id": null, "action": null, "target_type": null, "target_id": null, "from": null, "to": null }
}
```

`detail` 为审计写入时记录的 JSON；`detail_json` 损坏时返回 `{ "unparsable": true }`（不使接口 500）。

---

### 5.28 `POST /telemetry/events`

**公开**端点（可匿名），也可携带普通用户会话（`Authorization: Bearer <session token>`）以绑定 `user_id`。

```json
{
  "events": [
    {
      "event_type": "app.start",
      "app_version": "1.0.0",
      "platform": "macos",
      "duration_ms": 42,
      "error_code": "E_START",
      "meta": { "message_count": 3, "ok": true }
    }
  ]
}
```

也接受单事件对象（不带 `events` 包裹）。

| 字段 | 约束 |
|---|---|
| `events` | 数组，1..50；与单事件二选一 |
| `event_type` | 必填，`^[A-Za-z][A-Za-z0-9_.:-]{0,63}$` |
| `app_version` / `platform` | ≤64，控制字符会被移除 |
| `duration_ms` | 0..86400000 的整数，非法则置 `null` |
| `error_code` | `^[A-Z][A-Z0-9_]{0,63}$`，非法则置 `null` |
| `meta` | 扁平对象，最多 32 键；仅接受字符串（≤256）/有限数值/布尔；敏感键直接丢弃并计入 `dropped_fields` |

敏感 `meta` 键（丢弃）：`prompt` / `content` / `messages` / `text` / `response` / `body` / `payload`、
包含 `api_key`/`apikey`/`authorization`/`password`/`secret`/`envelope` 的键、
以 `_text`/`_content`/`_body`/`_html`/`_markdown`/`_prompt`/`_message` 结尾的键。
**服务端时间戳**为记录时间（忽略客户端 `ts`，防篡改/补报）。

响应 `200`：

```json
{ "ok": true, "accepted": 1, "rejected": 0, "dropped_fields": 2, "user_id": null, "ts": "2026-12-05T11:00:00.000Z" }
```

- 只要携带 `Authorization` 头，就必须是有效 `Bearer` 会话令牌；缺失/格式错误/过期一律 `401 GW_TELEMETRY_UNAUTHORIZED`（不会静默降级为匿名）。
- 全部事件无效（无可接受事件）→ `400 GW_TELEMETRY_INVALID_EVENT`。
- 事件数超限 → `413 GW_TELEMETRY_TOO_MANY_EVENTS`。
- 请求体超限 → `413 GW_TELEMETRY_PAYLOAD_TOO_LARGE`。
- 坏 JSON → `400 GW_TELEMETRY_INVALID_JSON`。

---

## 6. 隐私与安全红线（强制）

1. **REQ-GW-006**：任何管理端接口**绝不返回请求/响应正文**。Trace 只回显白名单字段；
   日志阶段若含 `content`/`messages`/`preview` 等字段，管理端一律丢弃。
2. **BYOK**：只返回 `provider` + `updated_at`（可选总数）。**绝不返回** `byok_keys.envelope`、
   信封密文、DEK、明文 Key、`key_preview`。
3. **环境密钥**：只返回 `env_key_configured` 布尔值。**绝不返回** `GW_*_KEY` 的值。
4. **会话令牌**：只返回 `sess_<sha256 前 16 hex>` 与过期时间。**绝不返回** `sessions.token`。
5. **管理员令牌**：创建时由调用方提交，响应不回显；库内仅存 SHA-256 哈希；审计 detail 不记录令牌
   （轮换记为 `"[rotated]"`）。
6. **Telemetry**：拒收正文/密钥类 meta；服务端生成时间戳。
7. **鉴权隔离**：管理端令牌与用户会话完全独立；`/admin/v1/*` 不经过用户门禁/额度。
8. **CORS**：沿用网关策略（`tauri://localhost`、`https://tauri.localhost`、`localhost`/`127.0.0.1`）；
   新增 `PUT, PATCH` 方法允许。
9. **接入方式**：`server.mjs` 仅在 404 前增加一行管理端分发；`/invoke/stream`、`/byok/*`、`/v1/*` 未改动。

---

## 7. 数据模型（SQLite，`db.mjs` 幂等建表）

时间约定：`*_at` 为 INTEGER 毫秒时间戳；`ts` 为 ISO 字符串；响应中统一转为 ISO。

### `admin_users`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT PK | `adm_<hex>` |
| `name` | TEXT | 显示名 |
| `role` | TEXT | `super_admin` / `operator` / `support` / `auditor`（CHECK） |
| `token_hash` | TEXT UNIQUE | `sha256(token)` hex |
| `status` | TEXT | `active` / `disabled`（CHECK） |
| `created_at` / `updated_at` | INTEGER | 毫秒 |

### `admin_audit_log`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `ts` | TEXT | ISO |
| `actor_id` / `actor_role` | TEXT | 操作者 |
| `action` | TEXT | 见 §3 |
| `target_type` / `target_id` | TEXT | 目标 |
| `detail_json` | TEXT | 操作元数据（无正文/密钥） |

### `user_overrides`

| 列 | 类型 | 说明 |
|---|---|---|
| `user_id` | TEXT PK | |
| `status` | TEXT | `active` / `suspended` / `banned`（CHECK） |
| `plan_tier` | TEXT | 套餐 ID |
| `daily_quota_override` | INTEGER | NULL = 回落 `GW_DAILY_QUOTA` |
| `image_daily_quota_override` | INTEGER | |
| `web_daily_quota_override` | INTEGER | |
| `expires_at` | TEXT | ISO；过期整条失效 |
| `note` | TEXT | |
| `updated_at` | INTEGER | 毫秒 |

### `plans`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT PK | `free` / `pro` / `team` + 自定义 |
| `name` | TEXT | |
| `daily_requests` / `monthly_tokens` | INTEGER | 目录元数据 |
| `image_daily_quota` / `web_daily_quota` | INTEGER | |
| `price_cents` | INTEGER | |
| `enabled` | INTEGER 0/1 | |
| `updated_at` | INTEGER | 毫秒 |

### `model_policies`

| 列 | 类型 | 说明 |
|---|---|---|
| `model_id` | TEXT PK | 与 `MODEL_CATALOG[].model` 对齐 |
| `provider` | TEXT | |
| `enabled` / `is_default` | INTEGER 0/1 | |
| `rpm_limit` | INTEGER | NULL = 不限制 |
| `note` | TEXT | |
| `updated_at` | INTEGER | 毫秒 |

### `alert_rules`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT PK | `alr_<hex>` |
| `name` | TEXT | |
| `metric` | TEXT | CHECK 四枚举 |
| `threshold` | REAL | |
| `window_minutes` | INTEGER | |
| `enabled` | INTEGER 0/1 | |
| `updated_at` | INTEGER | 毫秒 |

### `telemetry_events`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | INTEGER PK AUTOINCREMENT | |
| `ts` | TEXT | 服务端 ISO 时间 |
| `user_id` | TEXT | 来自会话；匿名 NULL |
| `app_version` / `platform` | TEXT | |
| `event_type` | TEXT | |
| `duration_ms` | INTEGER | |
| `error_code` | TEXT | |
| `meta_json` | TEXT | 脱敏后的扁平 meta |

### `feedback_tickets`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | TEXT PK | `fb_<hex>` |
| `ts` | TEXT | ISO |
| `user_id` | TEXT | 可空 |
| `category` / `title` | TEXT | |
| `status` | TEXT | `open` / `in_progress` / `resolved` / `closed`（CHECK） |
| `assignee` / `note` | TEXT | |
| `updated_at` | INTEGER | 毫秒 |

---

## 8. 配置

| 环境变量 | 说明 |
|---|---|
| `GW_ADMIN_TOKEN` | Bootstrap SuperAdmin 令牌；**未设置时根据 `admin_users` 判断是否已配置**；都没有则 `/admin/v1/*` 全部 503 |
| `GW_DAILY_QUOTA` | 默认单用户日额度（默认 5000）；被 `user_overrides.daily_quota_override` 覆盖 |
| `GW_<PROVIDER>_KEY` | 平台密钥（`GW_OPENAI_KEY` 等）；管理端只返回是否就绪 |
| `GW_DATA_DIR` | **测试隔离专用**：SQLite 数据目录（默认 `cloud/dev-gateway/.data/`） |
| `GW_LOG_MAX_BYTES` | `gateway.log` 单文件轮转上限（默认 8 MiB） |

令牌建议：

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

---

## 9. 数据面 vs 控制面边界（重要）

| 对象 | 本阶段行为 |
|---|---|
| `user_overrides` | **已接入数据面**：`gate.mjs` → `lic.evaluate` 立即采用（封禁/停用/日配额覆盖/过期失效）。 |
| `plans` | **仅目录元数据**：不改变 `lic.evaluate` 的额度计算（额度只能通过 `daily_quota_override` 或 `GW_DAILY_QUOTA` 调整）。 |
| `model_policies` | **仅运营控制面**：`/admin/v1/models` 合并展示；不改变 `/models` 与 `/invoke/stream` 的模型可用性（为避免侵入数据面）。 |
| `alert_rules` | 只做检测展示，不主动通知/阻断。 |
| `telemetry_events` / `feedback_tickets` | 只存储与查询。 |

> 下一阶段若要让 `plans` / `model_policies` 影响数据面，应单独走设计评审并明确侵入范围；本阶段遵守“零侵入主链路”。

---

## 10. 错误码总表

| HTTP | `error` | 场景 |
|---|---|---|
| 503 | `GW_ADMIN_UNCONFIGURED` | 管理端未配置（fail-closed） |
| 401 | `GW_ADMIN_UNAUTHORIZED` | 缺失 / 无效 / 禁用的管理员令牌 |
| 403 | `GW_ADMIN_FORBIDDEN` | RBAC 能力不足 |
| 400 | `GW_ADMIN_INVALID_REQUEST` | 参数缺失/越界/枚举非法/空更新 |
| 400 | `GW_ADMIN_INVALID_JSON` | 请求体不是合法 JSON 对象 |
| 400 | `GW_ADMIN_INVALID_PATH` | 路径参数百分号编码非法 |
| 413 | `GW_ADMIN_PAYLOAD_TOO_LARGE` | 管理端请求体 > 1 MiB |
| 404 | `GW_ADMIN_NOT_FOUND` | 未知管理端路径 |
| 405 | `GW_ADMIN_METHOD_NOT_ALLOWED` | 已知路径方法不允许（带 `Allow`） |
| 500 | `GW_ADMIN_INTERNAL` | 未预期内部错误（不回显异常文本） |
| 500 | `GW_ADMIN_AUDIT_FAILED` | 审计写入失败（拒绝返回成功） |
| 404 | `GW_ADMIN_USER_NOT_FOUND` | 用户不存在 |
| 409 | `GW_ADMIN_PLAN_EXISTS` | 套餐 ID 已存在 |
| 404 | `GW_ADMIN_PLAN_NOT_FOUND` | 套餐不存在 |
| 400 | `GW_ADMIN_PLAN_UNKNOWN` | `plan_tier` 不是已登记套餐 |
| 404 | `GW_ADMIN_MODEL_NOT_FOUND` | 模型不在目录且无策略 |
| 404 | `GW_ADMIN_PROVIDER_NOT_FOUND` | 未知 Provider |
| 404 | `GW_ADMIN_TRACE_NOT_FOUND` | requestId 无日志记录 |
| 404 | `GW_ADMIN_ALERT_RULE_NOT_FOUND` | 告警规则不存在 |
| 404 | `GW_ADMIN_FEEDBACK_NOT_FOUND` | 反馈工单不存在 |
| 404 | `GW_ADMIN_ADMIN_NOT_FOUND` | 管理员不存在 |
| 409 | `GW_ADMIN_ADMIN_TOKEN_CONFLICT` | 令牌哈希已被其他管理员使用 |
| 409 | `GW_ADMIN_LAST_SUPER_ADMIN` | 不能停用/降级唯一 `super_admin` |
| 401 | `GW_TELEMETRY_UNAUTHORIZED` | Telemetry 携带的会话令牌无效 |
| 400 | `GW_TELEMETRY_INVALID_JSON` | Telemetry 请求体非法 JSON |
| 400 | `GW_TELEMETRY_INVALID_EVENT` | 无可接受的脱敏事件 |
| 413 | `GW_TELEMETRY_TOO_MANY_EVENTS` | 单次 > 50 条事件 |
| 413 | `GW_TELEMETRY_PAYLOAD_TOO_LARGE` | Telemetry 请求体 > 64 KiB |

---

## 11. 验收与测试

```bash
node --check cloud/dev-gateway/server.mjs
node --test cloud/dev-gateway/admin_*.test.mjs
node --test cloud/dev-gateway/web_research.test.mjs   # 确认未破坏既有测试
```

测试覆盖（`cloud/dev-gateway/admin_*.test.mjs`）：

- fail-closed：未配置 / 仅 disabled 管理员 → 503；不默认放行。
- Bootstrap SuperAdmin + `admin_users` 多管理员鉴权；令牌只存 SHA-256；`timingSafeEqual` 约束。
- RBAC：四种角色能力矩阵、403 隔离、被拒写操作仍写审计、最后一名超管防锁死。
- 密文/正文零泄露：BYOK envelope/明文、会话令牌、env key、日志 `content`/`messages`/`preview`。
- `user_overrides` → `lic.evaluate`：`suspended`/`banned`/`daily_quota_override`/`expires_at`。
- 日志坏行、半行、截断、轮转合并、过滤、阶段瀑布 delta。
- 审计必写：12 类写操作成功/失败均落 `admin_audit_log`；审计写入被阻断时返回 `500 GW_ADMIN_AUDIT_FAILED` 且不回显内部异常。
- Telemetry 脱敏与归属、反馈 CRUD、管理员 CRUD、路由边界（404/405/非管理端放行）。

---

## 12. 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-12-05 | v1.0 | W-07 第一阶段后端全量 API 与安全底座：8 大模块 28 个端点、8 张表、RBAC/审计/fail-closed、日志 Trace、Telemetry 脱敏；同步冻结前端消费契约 |
