// ADMIN-ROUTES 模块（W-07 管理端第一阶段）：/admin/v1/* 独立路由分发 + /telemetry/events 脱敏上报。
//
// 安全编排（所有 /admin/v1/* 共享）：
//   1. 独立管理员鉴权（admin_auth.mjs，与普通用户 sessions 彻底隔离）；未配置 → 503，绝不放行。
//   2. RBAC：路由声明 capability，actor 角色能力不足 → 403。
//   3. 写操作（POST/PUT/PATCH/DELETE）强制写 admin_audit_log；审计写入失败 → 500（不静默）。
//   4. 响应统一 no-store；错误不回显内部异常文本，避免带出正文/密钥。
//
// server.mjs 只保留一行 `if (await handleAdminRoute(...)) return;`，不改动 /invoke/stream、/byok/*、/v1/*。

import { verifyToken } from './auth.mjs';
import { authenticateAdmin } from './admin_auth.mjs';
import { DATA_DIR } from './db.mjs';
import { defaultLogPaths } from './admin_traces.mjs';
import * as repo from './admin_repo.mjs';
import {
  ADMIN_MAX_BODY_BYTES,
  AdminError,
  TELEMETRY_MAX_BODY_BYTES,
  readJsonBody,
  sendError,
  sendJson,
} from './admin_http.mjs';
import * as ops from './admin_handlers_ops.mjs';
import * as insights from './admin_handlers_insights.mjs';

const MAX_TELEMETRY_EVENTS = 50;
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// ── 路由表 ──────────────────────────────────────────────────────────────────

function compilePath(pattern) {
  const keys = [];
  const source = pattern.replace(/\/:([A-Za-z_]+)/g, (_, key) => {
    keys.push(key);
    return '/([^/]+)';
  });
  return { regex: new RegExp(`^${source}$`), keys };
}

const ROUTE_DEFS = [
  { method: 'GET', path: '/admin/v1/me', capability: null, action: 'me.read', handler: insights.getMe },

  { method: 'GET', path: '/admin/v1/dashboard/overview', capability: 'dashboard:read', action: 'dashboard.read', handler: ops.getDashboardOverview },

  { method: 'GET', path: '/admin/v1/users', capability: 'users:read', action: 'users.list', handler: ops.getUsers },
  { method: 'GET', path: '/admin/v1/users/:userId', capability: 'users:read', action: 'users.read', handler: ops.getUserDetail },
  { method: 'POST', path: '/admin/v1/users/:userId/revoke-sessions', capability: 'users:write', action: 'users.revoke_sessions', handler: ops.revokeUserSessions },
  { method: 'PUT', path: '/admin/v1/users/:userId/override', capability: 'users:write', action: 'users.override_update', handler: ops.updateUserOverride },

  { method: 'GET', path: '/admin/v1/plans', capability: 'plans:read', action: 'plans.list', handler: ops.getPlans },
  { method: 'POST', path: '/admin/v1/plans', capability: 'plans:write', action: 'plans.create', handler: ops.createPlan },
  { method: 'PUT', path: '/admin/v1/plans/:planId', capability: 'plans:write', action: 'plans.update', handler: ops.updatePlan },

  { method: 'GET', path: '/admin/v1/models', capability: 'models:read', action: 'models.list', handler: ops.getModels },
  { method: 'PUT', path: '/admin/v1/models/:modelId/policy', capability: 'models:write', action: 'models.policy_update', handler: ops.updateModelPolicy },
  { method: 'POST', path: '/admin/v1/providers/:provider/health-check', capability: 'providers:probe', action: 'providers.health_check', handler: ops.providerHealthCheck },

  { method: 'GET', path: '/admin/v1/traces', capability: 'traces:read', action: 'traces.list', handler: insights.listTraces },
  { method: 'GET', path: '/admin/v1/traces/:requestId', capability: 'traces:read', action: 'traces.read', handler: insights.getTraceDetail },

  { method: 'GET', path: '/admin/v1/usage/analytics', capability: 'usage:read', action: 'usage.analytics', handler: insights.getUsageAnalytics },

  { method: 'GET', path: '/admin/v1/alerts/rules', capability: 'alerts:read', action: 'alerts.rules_list', handler: insights.listAlertRules },
  { method: 'POST', path: '/admin/v1/alerts/rules', capability: 'alerts:write', action: 'alerts.rule_create', handler: insights.createAlertRule },
  { method: 'PUT', path: '/admin/v1/alerts/rules/:id', capability: 'alerts:write', action: 'alerts.rule_update', handler: insights.updateAlertRule },
  { method: 'GET', path: '/admin/v1/alerts/triggered', capability: 'alerts:read', action: 'alerts.triggered', handler: insights.getTriggeredAlerts },

  { method: 'GET', path: '/admin/v1/telemetry/summary', capability: 'telemetry:read', action: 'telemetry.summary', handler: insights.getTelemetrySummary },

  { method: 'GET', path: '/admin/v1/feedback', capability: 'feedback:read', action: 'feedback.list', handler: insights.listFeedback },
  { method: 'POST', path: '/admin/v1/feedback', capability: 'feedback:write', action: 'feedback.create', handler: insights.createFeedback },
  { method: 'PATCH', path: '/admin/v1/feedback/:id', capability: 'feedback:write', action: 'feedback.update', handler: insights.updateFeedback },

  { method: 'GET', path: '/admin/v1/admins', capability: 'admins:read', action: 'admins.list', handler: insights.listAdmins },
  { method: 'POST', path: '/admin/v1/admins', capability: 'admins:write', action: 'admins.create', handler: insights.createAdmin },
  { method: 'PATCH', path: '/admin/v1/admins/:id', capability: 'admins:write', action: 'admins.update', handler: insights.updateAdmin },

  { method: 'GET', path: '/admin/v1/audit-logs', capability: 'audit:read', action: 'audit.list', handler: insights.listAuditLogs },
];

const ROUTES = ROUTE_DEFS.map((definition) => ({ ...definition, ...compilePath(definition.path) }));

// ── 选项 ────────────────────────────────────────────────────────────────────

function resolveOptions(raw = {}) {
  return {
    env: raw.env ?? process.env,
    fetchImpl: typeof raw.fetchImpl === 'function' ? raw.fetchImpl : fetch,
    gatewayBuild: raw.gatewayBuild ?? null,
    logPaths: Array.isArray(raw.logPaths) ? raw.logPaths : defaultLogPaths(DATA_DIR),
    now: typeof raw.now === 'function' ? raw.now : () => Date.now(),
  };
}

function defaultTargetId(params) {
  return params.id ?? params.userId ?? params.planId ?? params.modelId ?? params.requestId ?? params.provider ?? null;
}

function writeAudit(actor, { action, targetType = null, targetId = null, detail = null }) {
  try {
    repo.insertAuditLog({
      ts: new Date().toISOString(),
      actorId: actor.id,
      actorRole: actor.role,
      action,
      targetType,
      targetId,
      detail,
    });
    return true;
  } catch (error) {
    // 只记录错误类别：审计/detail 内容可能含敏感字段，绝不写进日志。
    console.error(`[GW-ADMIN] audit_write_failed kind=${error?.code || error?.name || 'unknown'}`);
    return false;
  }
}

function auditRejectedWrite(actor, route, req, pathname, status, code, extra = {}) {
  writeAudit(actor, {
    action: route.action,
    targetType: null,
    targetId: null,
    detail: { method: req.method, path: pathname, status, error: code, ...extra },
  });
}

// ── Telemetry 上报（公开或携带用户会话；只收脱敏元数据） ─────────────────────

const EVENT_TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

function isSensitiveMetaKey(key) {
  const lower = key.toLowerCase();
  if (['prompt', 'content', 'messages', 'text', 'response', 'body', 'payload'].includes(lower)) return true;
  if (lower === '__proto__' || lower === 'constructor' || lower === 'prototype') return true;
  if (
    lower.includes('api_key')
    || lower.includes('apikey')
    || lower.includes('authorization')
    || lower.includes('password')
    || lower.includes('secret')
    || lower.includes('envelope')
  ) {
    return true;
  }
  return /(_text|_content|_body|_html|_markdown|_prompt|_message)$/.test(lower);
}

function sanitizeMeta(raw) {
  if (raw === undefined || raw === null) return { meta: null, dropped: 0 };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { meta: null, dropped: 1 };
  const meta = {};
  let dropped = 0;
  const entries = Object.entries(raw);
  for (const [key, value] of entries.slice(0, 32)) {
    if (typeof key !== 'string' || !key || key.length > 64 || isSensitiveMetaKey(key)) {
      dropped++;
      continue;
    }
    if (typeof value === 'string') {
      meta[key] = value.slice(0, 256).replace(/[\u0000-\u001f\u007f]/g, ' ');
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      meta[key] = value;
    } else if (typeof value === 'boolean') {
      meta[key] = value;
    } else {
      dropped++;
    }
  }
  dropped += Math.max(0, entries.length - 32);
  return { meta: Object.keys(meta).length ? meta : null, dropped };
}

function cleanLabel(value) {
  return typeof value === 'string'
    ? value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 64) || null
    : null;
}

function normalizeTelemetryEvent(raw, { now, userId }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { row: null, dropped: 0 };
  const eventType = typeof raw.event_type === 'string' ? raw.event_type.trim() : '';
  if (!EVENT_TYPE_PATTERN.test(eventType)) return { row: null, dropped: 0 };
  const durationMs = Number.isSafeInteger(raw.duration_ms) && raw.duration_ms >= 0 && raw.duration_ms <= 86_400_000
    ? raw.duration_ms
    : null;
  const errorCode = typeof raw.error_code === 'string' && ERROR_CODE_PATTERN.test(raw.error_code)
    ? raw.error_code
    : null;
  const { meta, dropped } = sanitizeMeta(raw.meta);
  return {
    row: {
      ts: new Date(now).toISOString(),
      userId,
      appVersion: cleanLabel(raw.app_version),
      platform: cleanLabel(raw.platform),
      eventType,
      durationMs,
      errorCode,
      meta,
    },
    dropped,
  };
}

function bearerFromHeader(req) {
  const header = req?.headers?.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() || null : null;
}

async function handleTelemetryIngest(req, res, options) {
  if (req.method !== 'POST') {
    sendError(res, 405, 'GW_ADMIN_METHOD_NOT_ALLOWED', '仅支持 POST', { allowed: ['POST'] });
    return;
  }
  let userId = null;
  const authHeader = req?.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.trim()) {
    // 携带了 Authorization 就必须是有效会话：格式错误与过期令牌同样 401，不静默降级为匿名。
    const token = bearerFromHeader(req);
    const session = token ? verifyToken(token) : null;
    if (!session) {
      sendError(res, 401, 'GW_TELEMETRY_UNAUTHORIZED', '会话令牌无效或已过期');
      return;
    }
    userId = session.userId;
  }

  let body;
  try {
    body = await readJsonBody(req, {
      maxBytes: TELEMETRY_MAX_BODY_BYTES,
      emptyCode: 'GW_TELEMETRY_INVALID_JSON',
      tooLargeCode: 'GW_TELEMETRY_PAYLOAD_TOO_LARGE',
    });
  } catch (error) {
    if (error instanceof AdminError) {
      sendError(res, error.status, error.code, error.message, error.details);
      return;
    }
    throw error;
  }

  const events = Array.isArray(body.events) ? body.events : [body];
  if (events.length === 0) {
    sendError(res, 400, 'GW_TELEMETRY_INVALID_EVENT', 'events 不能为空');
    return;
  }
  if (events.length > MAX_TELEMETRY_EVENTS) {
    sendError(res, 413, 'GW_TELEMETRY_TOO_MANY_EVENTS', `单次最多 ${MAX_TELEMETRY_EVENTS} 条事件`);
    return;
  }

  const now = options.now();
  const rows = [];
  let rejected = 0;
  let dropped = 0;
  for (const raw of events) {
    const normalized = normalizeTelemetryEvent(raw, { now, userId });
    if (!normalized.row) {
      rejected++;
      continue;
    }
    dropped += normalized.dropped;
    rows.push(normalized.row);
  }

  if (!rows.length) {
    sendError(res, 400, 'GW_TELEMETRY_INVALID_EVENT', '没有可接受的脱敏事件（缺少合法 event_type）', {
      rejected,
      dropped_fields: dropped,
    });
    return;
  }

  repo.insertTelemetryEvents(rows);
  sendJson(res, 200, {
    ok: true,
    accepted: rows.length,
    rejected,
    dropped_fields: dropped,
    user_id: userId,
    ts: new Date(now).toISOString(),
  });
}

// ── 分发 ────────────────────────────────────────────────────────────────────

export async function handleAdminRoute(req, res, rawOptions = {}) {
  const rawUrl = typeof req?.url === 'string' ? req.url : '';
  // 快速前缀判定：不命中的主链路请求立即放行到 server.mjs 既有 404 逻辑。
  if (!rawUrl.startsWith('/admin/v1') && !rawUrl.startsWith('/telemetry/events')) return false;

  const options = resolveOptions(rawOptions);
  let url;
  try {
    url = new URL(rawUrl, 'http://localhost');
  } catch {
    sendError(res, 400, 'GW_ADMIN_INVALID_REQUEST', '非法请求 URL');
    return true;
  }
  const pathname = url.pathname;

  if (pathname === '/telemetry/events') {
    try {
      await handleTelemetryIngest(req, res, options);
    } catch {
      console.error('[GW-ADMIN] telemetry_ingest_failed');
      sendError(res, 500, 'GW_ADMIN_INTERNAL', 'Telemetry 接收失败');
    }
    return true;
  }
  if (!pathname.startsWith('/admin/v1/') && pathname !== '/admin/v1') return false;

  let auth;
  try {
    auth = authenticateAdmin(req, { env: options.env });
  } catch {
    // 鉴权数据层异常也必须 fail-closed，不能把异常抛给 http server 造成进程级未捕获拒绝。
    console.error('[GW-ADMIN] auth_backend_failed');
    sendError(res, 500, 'GW_ADMIN_INTERNAL', '管理端鉴权后端不可用');
    return true;
  }
  if (!auth.ok) {
    sendError(res, auth.status, auth.error, auth.message, { reason: auth.reason });
    return true;
  }
  const actor = auth.actor;
  const method = String(req.method || 'GET').toUpperCase();
  const isWrite = WRITE_METHODS.has(method);

  try {
    if (pathname === '/admin/v1') {
      sendError(res, 404, 'GW_ADMIN_NOT_FOUND', '未找到管理端接口', { path: pathname });
      return true;
    }

    const pathMatches = ROUTES.filter((route) => route.regex.test(pathname));
    const route = pathMatches.find((candidate) => candidate.method === method);
    if (!route) {
      if (pathMatches.length) {
        const allowed = [...new Set(pathMatches.map((candidate) => candidate.method))];
        res.setHeader?.('Allow', allowed.join(', '));
        sendError(res, 405, 'GW_ADMIN_METHOD_NOT_ALLOWED', '方法不允许', { allowed });
      } else {
        sendError(res, 404, 'GW_ADMIN_NOT_FOUND', '未找到管理端接口', { path: pathname });
      }
      return true;
    }

    const match = route.regex.exec(pathname);
    const params = {};
    route.keys.forEach((key, index) => {
      try {
        params[key] = decodeURIComponent(match[index + 1]);
      } catch {
        throw new AdminError(400, 'GW_ADMIN_INVALID_PATH', '路径参数编码非法');
      }
    });

    if (route.capability && !actor.capabilities.includes(route.capability)) {
      if (isWrite) {
        auditRejectedWrite(actor, route, req, pathname, 403, 'GW_ADMIN_FORBIDDEN', {
          required_capability: route.capability,
          target_id: defaultTargetId(params),
        });
      }
      sendError(res, 403, 'GW_ADMIN_FORBIDDEN', '当前角色无此操作权限', {
        required_capability: route.capability,
        actor_role: actor.role,
      });
      return true;
    }

    let body = {};
    if (isWrite) {
      try {
        body = await readJsonBody(req, { maxBytes: ADMIN_MAX_BODY_BYTES });
      } catch (error) {
        if (!(error instanceof AdminError)) throw error;
        auditRejectedWrite(actor, route, req, pathname, error.status, error.code, {
          target_id: defaultTargetId(params),
        });
        sendError(res, error.status, error.code, error.message, error.details);
        return true;
      }
    }

    const ctx = {
      req,
      res,
      actor,
      params,
      url,
      searchParams: url.searchParams,
      body,
      options,
      now: options.now(),
    };

    let result;
    try {
      result = await route.handler(ctx);
    } catch (error) {
      if (error instanceof AdminError) {
        if (isWrite) {
          auditRejectedWrite(actor, route, req, pathname, error.status, error.code, {
            target_id: defaultTargetId(params),
            details: error.details ?? null,
          });
        }
        sendError(res, error.status, error.code, error.message, error.details);
        return true;
      }
      console.error(`[GW-ADMIN] handler_failed action=${route.action} kind=${error?.name || 'Error'}`);
      if (isWrite) {
        auditRejectedWrite(actor, route, req, pathname, 500, 'GW_ADMIN_INTERNAL', {
          target_id: defaultTargetId(params),
        });
      }
      sendError(res, 500, 'GW_ADMIN_INTERNAL', '管理端内部错误');
      return true;
    }

    const status = Number.isSafeInteger(result?.status) ? result.status : 200;
    if (isWrite) {
      const audit = result?.audit ?? {};
      const ok = writeAudit(actor, {
        action: audit.action ?? route.action,
        targetType: audit.target_type ?? null,
        targetId: audit.target_id ?? defaultTargetId(params),
        detail: {
          method,
          path: pathname,
          status,
          request: audit.detail ?? null,
        },
      });
      if (!ok) {
        sendError(res, 500, 'GW_ADMIN_AUDIT_FAILED', '审计写入失败，操作结果不可信');
        return true;
      }
    }

    sendJson(res, status, result?.body ?? {});
    return true;
  } catch (error) {
    if (error instanceof AdminError) {
      sendError(res, error.status, error.code, error.message, error.details);
      return true;
    }
    console.error(`[GW_ADMIN] dispatch_failed kind=${error?.name || 'Error'}`);
    sendError(res, 500, 'GW_ADMIN_INTERNAL', '管理端内部错误');
    return true;
  }
}

/** 供测试/诊断：已注册路由（不含 handler）。 */
export function listAdminRoutes() {
  return ROUTES.map((route) => ({
    method: route.method,
    path: route.path,
    capability: route.capability,
    action: route.action,
  }));
}
