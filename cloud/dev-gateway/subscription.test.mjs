import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
let child;
let base;
let dataDir;

async function waitForHealth() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // 服务尚未监听
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('dev-gateway 未在超时内启动');
}

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'binder-subscription-'));
  const port = 8900 + Math.floor(Math.random() * 90);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server.mjs'], {
    cwd,
    env: {
      ...process.env,
      GW_PORT: String(port),
      GW_DATA_DIR: dataDir,
      GW_DAILY_QUOTA: '10',
      GW_MONTHLY_QUOTA: '500',
    },
    stdio: 'ignore',
  });
  await waitForHealth();
}, 30_000);

afterAll(() => {
  child?.kill('SIGTERM');
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

async function login() {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'sub@test.local' }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).token;
}

describe('GET /subscription/status 只读契约（S1b）', () => {
  it('缺少令牌返回 401 + reauth_required', async () => {
    const res = await fetch(`${base}/subscription/status`);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toMatchObject({ error: 'unauthorized', reauth_required: true, reason: 'missing_token' });
  });

  it('无效令牌返回 401，不泄露快照', async () => {
    const res = await fetch(`${base}/subscription/status`, {
      headers: { Authorization: 'Bearer not-a-real-token' },
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.reason).toBe('token_expired_or_invalid');
    expect(body.plan).toBeUndefined();
  });

  it('有效令牌返回只读套餐/用量快照（Bearer）', async () => {
    const token = await login();
    const res = await fetch(`${base}/subscription/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({
      plan: 'free',
      subscription_status: 'active',
      byok_allowed: true,
      daily: { used: 0, limit: 10 },
      monthly: { used: 0, limit: 500 },
    });
    expect(typeof body.generated_at).toBe('string');
    expect(JSON.stringify(body)).not.toContain(token);
  });

  it('支持 ?token= 查询参数（同一只读快照）', async () => {
    const token = await login();
    const res = await fetch(`${base}/subscription/status?token=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    expect((await res.json()).plan).toBe('free');
  });
});

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('POST /invoke/stream X-Binder-Request-Id 响应头契约（C5 / F6）', () => {
  it('门禁拒绝（401）与参数校验失败（400）分支均携带 X-Binder-Request-Id 与暴露头', async () => {
    const denied = await fetch(`${base}/invoke/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Binder-Turn-Id': 'turn-reqid-401',
        'X-Binder-Round-Index': '1',
      },
      body: JSON.stringify({ provider: 'deepseek', model: 'deepseek-v4-pro', messages: [] }),
    });
    expect(denied.status).toBe(401);
    expect(denied.headers.get('x-binder-request-id')).toMatch(UUID_V4_RE);
    expect(denied.headers.get('x-binder-gateway-build')).toMatch(/^[0-9a-f]{64}$/);
    expect(denied.headers.get('access-control-expose-headers')).toContain('X-Binder-Request-Id');

    const badProvider = await fetch(`${base}/invoke/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'nonexistent', model: 'm', messages: [] }),
    });
    expect(badProvider.status).toBe(400);
    expect(badProvider.headers.get('x-binder-request-id')).toMatch(UUID_V4_RE);
  });

  it('已认证但缺失上游密钥（503）与请求形态非法（400）分支均携带唯一 X-Binder-Request-Id', async () => {
    const token = await login();
    const missingKey = await fetch(`${base}/invoke/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Binder-Turn-Id': 'turn-reqid-503',
        'X-Binder-Round-Index': '2',
      },
      body: JSON.stringify({ provider: 'anthropic', model: 'claude-sonnet-4-6', messages: [] }),
    });
    expect(missingKey.status).toBe(503);
    const reqId503 = missingKey.headers.get('x-binder-request-id');
    expect(reqId503).toMatch(UUID_V4_RE);

    const invalidShape = await fetch(`${base}/invoke/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        provider: 'deepseek',
        api_key: 'sk-test-shape-only',
        model: 'deepseek-v4-pro',
        messages: 'not-an-array',
      }),
    });
    expect(invalidShape.status).toBe(400);
    const reqId400 = invalidShape.headers.get('x-binder-request-id');
    expect(reqId400).toMatch(UUID_V4_RE);
    expect(reqId400).not.toBe(reqId503);
  });
});
