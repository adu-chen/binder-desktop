import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateDenialPayload } from './gate.mjs';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const children = [];
const dataDirs = [];

async function startGateway(env) {
  const dataDir = mkdtempSync(join(tmpdir(), 'binder-ent-gate-'));
  const port = 9100 + Math.floor(Math.random() * 700);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd,
    env: {
      ...process.env,
      GW_PORT: String(port),
      GW_DATA_DIR: dataDir,
      GW_DEEPSEEK_KEY: '',
      GW_OPENAI_KEY: '',
      GW_ANTHROPIC_KEY: '',
      GW_GEMINI_KEY: '',
      ...env,
    },
    stdio: 'ignore',
  });
  children.push(child);
  dataDirs.push(dataDir);
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return base;
    } catch {
      // 服务尚未监听
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('dev-gateway 未在超时内启动');
}

async function login(base) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `ent-${Date.now()}-${Math.random()}@test.local` }),
  });
  expect(res.status).toBe(200);
  return (await res.json()).token;
}

let normalBase;
let quotaBase;

beforeAll(async () => {
  normalBase = await startGateway({ GW_DAILY_QUOTA: '10', GW_BYOK_ALLOWED: '1' });
  quotaBase = await startGateway({ GW_DAILY_QUOTA: '0', GW_BYOK_ALLOWED: '0' });
}, 30_000);

afterAll(() => {
  for (const child of children) child?.kill('SIGTERM');
  for (const dataDir of dataDirs) rmSync(dataDir, { recursive: true, force: true });
});

describe('/gate/check 结构化拒绝（P1-01）', () => {
  it('缺少令牌返回 401 + reauth_required，且不可重试', async () => {
    const res = await fetch(`${normalBase}/gate/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      code: 'unauthorized',
      reason: 'invalid_or_expired_token',
      reauth_required: true,
      retriable: false,
    });
  });

  it('有效令牌返回 200 passed', async () => {
    const token = await login(normalBase);
    const res = await fetch(`${normalBase}/gate/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).verdict).toBe('passed');
  });

  it('额度耗尽返回 402 quota_exceeded，而不是可重试 429', async () => {
    const token = await login(quotaBase);
    const res = await fetch(`${quotaBase}/gate/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({
      code: 'quota_exceeded',
      reason: 'quota_exceeded',
      retriable: false,
    });
  });

  it('真正限流仍为 429 + retriable', () => {
    const denial = gateDenialPayload({ verdict: 'denied', reason: 'rate_limited' });
    expect(denial.status).toBe(429);
    expect(denial.body).toMatchObject({ code: 'rate_limited', retriable: true });
  });
});

describe('/invoke/stream 商业化硬拒（P1-01）', () => {
  it('额度耗尽在进入 provider 前返回 402，且不是 SSE', async () => {
    const token = await login(quotaBase);
    const res = await fetch(`${quotaBase}/invoke/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Binder-Turn-Id': 'ent-gate-quota',
        'X-Binder-Round-Index': '1',
      },
      body: JSON.stringify({ provider: 'deepseek', model: 'deepseek-flash', messages: [] }),
    });
    expect(res.status).toBe(402);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toMatchObject({
      code: 'quota_exceeded',
      reason: 'quota_exceeded',
      retriable: false,
    });
  });

  it('无效令牌仍是 401 reauth，不会被误判为商业硬拒', async () => {
    const res = await fetch(`${normalBase}/invoke/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'deepseek', model: 'deepseek-flash', messages: [] }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ reauth_required: true, retriable: false });
  });
});

describe('BYOK byok_allowed 服务端门控（E1）', () => {
  it('关闭 BYOK 时上传返回 403 byok_not_allowed，且不落密钥', async () => {
    const token = await login(quotaBase);
    const denied = await fetch(`${quotaBase}/byok/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ provider: 'deepseek', api_key: 'sk-should-not-store' }),
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: 'byok_not_allowed', retriable: false });

    const list = await fetch(`${quotaBase}/byok/providers`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(list.status).toBe(200);
    expect((await list.json()).providers).toEqual([]);
  });

  it('关闭 BYOK 时探活返回 403 byok_not_allowed', async () => {
    const token = await login(quotaBase);
    const res = await fetch(`${quotaBase}/byok/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ provider: 'deepseek' }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'byok_not_allowed' });
  });

  it('/models 携带 Bearer 时可见当前用户 BYOK provider，匿名不可见', async () => {
    const token = await login(normalBase);
    const stored = await fetch(`${normalBase}/byok/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ provider: 'deepseek', api_key: 'sk-ent-models-bearer' }),
    });
    expect(stored.status).toBe(200);

    const authed = await fetch(`${normalBase}/models`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(authed.status).toBe(200);
    const authedModels = (await authed.json()).models;
    expect(authedModels.some((model) => model.provider === 'deepseek')).toBe(true);

    const anonymous = await fetch(`${normalBase}/models`);
    expect(anonymous.status).toBe(200);
    expect((await anonymous.json()).models).toEqual([]);
  });
});
