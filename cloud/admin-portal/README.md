# Binder Admin Portal（W-07 第二阶段）

Binder 管理端前端工程：**React 19 + TypeScript + Vite**，独立于仓库根前端与 `cloud/dev-gateway`。
所有接口路径、字段名、分页结构、RBAC capability 与 `GW_ADMIN_*` 错误码严格对齐
[`API_CONTRACT.md`](./API_CONTRACT.md)。

## 运行

```bash
cd cloud/admin-portal
npm install
npm run dev          # http://127.0.0.1:5174
```

开发端口固定 **5174**（`strictPort`）。Vite 代理把以下路径转发到 `http://127.0.0.1:8787`
（若 8787 被占用，可临时用 `GW_PROXY_TARGET=http://127.0.0.1:<port>` 覆盖，仅限开发/验证）：

| 前端路径 | 网关路径 |
|---|---|
| `/admin/*` | `/admin/v1/*`（管理端 API） |
| `/telemetry/*` | `/telemetry/events` |
| `/health` | `/health` |

先启动网关并配置管理端令牌（Bootstrap SuperAdmin）：

```bash
cd cloud/dev-gateway
GW_ADMIN_TOKEN=<至少 32 字节随机串> node server.mjs
```

登录页输入该令牌；前端会调用 `GET /admin/v1/me` 校验身份、角色与 capabilities。

## 安全与交互约束

- 管理员令牌只保存在**当前标签页 `sessionStorage`**（刷新可恢复）＋内存；显式登出立即清除。
  不使用 localStorage、cookie 或 URL 参数。
- 任意 API 返回 `401 GW_ADMIN_UNAUTHORIZED` → 清除令牌并回到登录页。
- `503 GW_ADMIN_UNCONFIGURED` / `401` 在登录页给出中文处置引导（检查 `GW_ADMIN_TOKEN`、联系 SuperAdmin）。
- 菜单可见性与写操作按钮由 `/me` 的 capabilities 驱动；服务端仍做最终裁决。
- 高危写操作（封禁/停用用户、强制下线、模型启停/默认、管理员创建/停用/轮换）均需二次确认；
  支持必填/可选操作备注（按接口映射到 `note` / `reason`）。
- 前端**不展示** BYOK envelope、明文 Key、会话令牌、环境密钥或请求/响应正文；Trace 只渲染后端白名单字段。
- 成本数据为静态估算，界面显式标注“非账单口径”。

## 页面模块

| 路由（hash） | 模块 | capability |
|---|---|---|
| `#/overview` | 运营驾驶舱：KPI、24h/7d SVG 趋势、Provider、运行时/日志健康 | `dashboard:read` |
| `#/users` | 用户列表/画像抽屉、脱敏会话、BYOK 标签、近 7 天用量、踢下线 | `users:read`（写需 `users:write`） |
| `#/plans` | 套餐 CRUD、用户级 override（含 `user_exists:false` 风险高亮） | `plans:read`（写需 `plans:write` / `users:write`） |
| `#/models` | 模型目录合并、启停/默认/RPM/备注、Provider 连通性探测 | `models:read`（写需 `models:write`、探测需 `providers:probe`） |
| `#/traces` | 调用流水过滤、日志坏行健康提示、阶段瀑布与白名单 detail | `traces:read` |
| `#/usage` | Token/成本细分（cache/reasoning）、告警规则 CRUD、触发检测 | `usage:read` / `alerts:read` / `alerts:write` |
| `#/telemetry` | 端侧事件聚合、反馈工单新建与流转 | `telemetry:read` / `feedback:read` / `feedback:write` |
| `#/rbac` | 管理员名册、新增/轮换/启停、审计日志检索与 detail | `admins:read` / `admins:write` / `audit:read` |

## 脚本

```bash
npm run dev        # Vite 开发服务器（5174）
npm run build      # tsc --noEmit && vite build
npm run preview    # 预览 dist（5174）
npm test           # Vitest（jsdom）
npm run test:watch
```

## 测试

- `src/api/client.test.ts`：Authorization 头、JSON 请求、契约错误码、401 全局登出、网络/超时映射、query 构造。
- `src/auth/permissions.test.ts`：RBAC capability 判定、菜单可见性、路由守卫。
- `src/utils/trace.test.ts`：阶段瀑布 `start/duration/percent` 推导、空/缺失数据处理。
- `src/pages/LoginPage.test.tsx`：503/401 中文引导、空令牌、提示关闭。
- `src/components/ConfirmDialog.test.tsx`：必填/可选备注、API 错误码回显。
- `src/components/AdminLayout.test.tsx`：按 capabilities 隐藏菜单、角色徽章/健康灯/登出。
- `src/components/TrendChart.test.tsx`：SVG 双序列渲染与空态。
- `src/pages/pages.smoke.test.tsx`：8 大模块页面挂载冒烟（mock fetch）、auditor 写按钮禁用。
- `src/App.test.tsx`：完整登录门禁链路（/me 校验 → sessionStorage → 驾驶舱 → 登出清空）。

当前共 **9 个测试文件 / 40 个用例**。

## 目录

```
cloud/admin-portal/
  API_CONTRACT.md          # 第一阶段冻结的后端契约（唯一数据源）
  index.html
  vite.config.ts           # dev 5174 + /admin /telemetry /health 代理
  src/
    api/                   # client / endpoints / 契约类型 / 错误码引导
    auth/                  # sessionStorage 会话、AuthProvider、RBAC
    components/            # 布局、弹窗、确认、表格、图表、Toast
    hooks/                 # useAsyncData / useHashRoute
    pages/                 # 8 大模块 + 登录页
    utils/                 # 格式化、Trace 瀑布、标签
    styles.css
```

> 本工程不修改仓库根 `package.json` / `vite.config.ts` / `src/` / `src-tauri/` / `scripts/` / `.governance/`，
> 也不修改已验收的 `cloud/dev-gateway/`。
