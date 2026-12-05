import { describe, expect, it } from 'vitest';
import {
  firstAllowedRoute,
  hasAnyCapability,
  hasCapability,
  isRouteAllowed,
  navItemFor,
  visibleNavItems,
} from './permissions';
import type { Capability } from '../api/types';

const AUDITOR: Capability[] = [
  'dashboard:read',
  'users:read',
  'plans:read',
  'models:read',
  'traces:read',
  'usage:read',
  'alerts:read',
  'telemetry:read',
  'feedback:read',
  'admins:read',
  'audit:read',
];

const SUPPORT: Capability[] = [
  'dashboard:read',
  'users:read',
  'traces:read',
  'usage:read',
  'telemetry:read',
  'feedback:read',
  'feedback:write',
];

const OPERATOR: Capability[] = [
  'dashboard:read',
  'users:read',
  'users:write',
  'plans:read',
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
  'audit:read',
];

describe('RBAC 权限工具', () => {
  it('hasCapability / hasAnyCapability 对空能力安全返回 false', () => {
    expect(hasCapability(AUDITOR, 'users:read')).toBe(true);
    expect(hasCapability(AUDITOR, 'users:write')).toBe(false);
    expect(hasCapability(null, 'users:read')).toBe(false);
    expect(hasAnyCapability(AUDITOR, ['audit:read', 'admins:write'])).toBe(true);
    expect(hasAnyCapability(SUPPORT, ['audit:read', 'admins:read'])).toBe(false);
    expect(hasAnyCapability(OPERATOR, [])).toBe(false);
  });

  it('support 仅能看到支持相关模块（无套餐/模型/权限与审计）', () => {
    const routes = visibleNavItems(SUPPORT).map((item) => item.route);
    expect(routes).toEqual(['overview', 'users', 'traces', 'usage', 'telemetry']);
    expect(isRouteAllowed('plans', SUPPORT)).toBe(false);
    expect(isRouteAllowed('models', SUPPORT)).toBe(false);
    expect(isRouteAllowed('rbac', SUPPORT)).toBe(false);
  });

  it('operator 可通过 audit:read 看到「权限与审计」，但看不到管理员写能力', () => {
    expect(isRouteAllowed('rbac', OPERATOR)).toBe(true);
    expect(hasCapability(OPERATOR, 'admins:read')).toBe(false);
    expect(hasCapability(OPERATOR, 'plans:write')).toBe(false);
    expect(hasCapability(OPERATOR, 'users:write')).toBe(true);
  });

  it('auditor 全模块只读可见（含管理员与审计）', () => {
    const routes = visibleNavItems(AUDITOR).map((item) => item.route);
    expect(routes).toEqual([
      'overview',
      'users',
      'plans',
      'models',
      'traces',
      'usage',
      'telemetry',
      'rbac',
    ]);
    expect(AUDITOR.some((capability) => capability.endsWith(':write'))).toBe(false);
  });

  it('firstAllowedRoute 按导航顺序回退；未知路由不可访问', () => {
    expect(firstAllowedRoute(SUPPORT)).toBe('overview');
    expect(firstAllowedRoute([])).toBeNull();
    expect(firstAllowedRoute(null)).toBeNull();
    expect(isRouteAllowed('rbac', SUPPORT)).toBe(false);
    expect(navItemFor('rbac')?.capabilities).toEqual(['admins:read', 'audit:read']);
  });
});
