import type { AdminRole, Capability } from '../api/types';

export type AdminRoute =
  | 'overview'
  | 'users'
  | 'plans'
  | 'models'
  | 'traces'
  | 'usage'
  | 'telemetry'
  | 'rbac';

export const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: '超级管理员',
  operator: '运营',
  support: '支持',
  auditor: '审计',
};

export const ROLE_DESCRIPTIONS: Record<AdminRole, string> = {
  super_admin: '全部能力：管理员、套餐、用户、模型、日志与审计',
  operator: '可运营用户/模型/告警/反馈；不能管理管理员或修改套餐',
  support: '只读用户/日志/用量，可处理反馈工单',
  auditor: '全模块只读（含管理员名册与审计日志）',
};

export const CAPABILITIES: readonly Capability[] = [
  'dashboard:read',
  'users:read',
  'users:write',
  'plans:read',
  'plans:write',
  'models:read',
  'models:write',
  'providers:probe',
  'traces:read',
  'usage:read',
  'alerts:read',
  'alerts:write',
  'telemetry:read',
  'feedback:read',
  'feedback:write',
  'admins:read',
  'admins:write',
  'audit:read',
];

export interface NavItem {
  route: AdminRoute;
  label: string;
  icon: string;
  /** 任一 capability 命中即可见。 */
  capabilities: Capability[];
  description: string;
  group: '运营' | '治理';
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    route: 'overview',
    label: '运营驾驶舱',
    icon: 'dashboard',
    capabilities: ['dashboard:read'],
    description: '活跃、调用趋势、Token/成本与网关健康',
    group: '运营',
  },
  {
    route: 'users',
    label: '用户与会话',
    icon: 'users',
    capabilities: ['users:read'],
    description: '用户画像、会话、BYOK 脱敏与强制下线',
    group: '运营',
  },
  {
    route: 'plans',
    label: '套餐与配额',
    icon: 'plans',
    capabilities: ['plans:read'],
    description: '套餐目录、用户级 override 与人工处置',
    group: '运营',
  },
  {
    route: 'models',
    label: '模型与路由',
    icon: 'models',
    capabilities: ['models:read'],
    description: '目录合并视图、运营策略与 Provider 探测',
    group: '运营',
  },
  {
    route: 'traces',
    label: '调用流水',
    icon: 'traces',
    capabilities: ['traces:read'],
    description: '日志流水、过滤与阶段耗时瀑布',
    group: '运营',
  },
  {
    route: 'usage',
    label: '用量与风控',
    icon: 'usage',
    capabilities: ['usage:read'],
    description: 'Token/成本细分、告警规则与触发检测',
    group: '运营',
  },
  {
    route: 'telemetry',
    label: 'Telemetry 与反馈',
    icon: 'telemetry',
    capabilities: ['telemetry:read', 'feedback:read'],
    description: '端侧事件聚合与反馈工单流转',
    group: '运营',
  },
  {
    route: 'rbac',
    label: '权限与审计',
    icon: 'shield',
    capabilities: ['admins:read', 'audit:read'],
    description: '管理员名册、角色与全量审计日志',
    group: '治理',
  },
];

export function hasCapability(
  capabilities: readonly string[] | null | undefined,
  capability: Capability,
): boolean {
  return Array.isArray(capabilities) && capabilities.includes(capability);
}

export function hasAnyCapability(
  capabilities: readonly string[] | null | undefined,
  required: readonly Capability[],
): boolean {
  if (!Array.isArray(capabilities) || required.length === 0) return false;
  return required.some((capability) => capabilities.includes(capability));
}

export function canWrite(capabilities: readonly string[] | null | undefined): boolean {
  return Array.isArray(capabilities) && capabilities.some((capability) => capability.endsWith(':write'));
}

export function visibleNavItems(capabilities: readonly string[] | null | undefined): NavItem[] {
  return NAV_ITEMS.filter((item) => hasAnyCapability(capabilities, item.capabilities));
}

export function isRouteAllowed(
  route: AdminRoute,
  capabilities: readonly string[] | null | undefined,
): boolean {
  const item = NAV_ITEMS.find((candidate) => candidate.route === route);
  return Boolean(item && hasAnyCapability(capabilities, item.capabilities));
}

export function firstAllowedRoute(capabilities: readonly string[] | null | undefined): AdminRoute | null {
  return visibleNavItems(capabilities)[0]?.route ?? null;
}

export function navItemFor(route: AdminRoute): NavItem | null {
  return NAV_ITEMS.find((item) => item.route === route) ?? null;
}
