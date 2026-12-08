// CLOUD-GATE 模块（PI-GW-DEV-03/05）：真门禁——验令牌 + 订阅/额度 → 裁决。
// X-SEQ-001 门禁前置 / X-FORBID-002 服务端裁决：客户端不自决、不本地假通过；无/过期令牌、超额一律 denied。

import { verifyToken } from './auth.mjs';
import { evaluate } from './lic.mjs';

/** 裁决：{ verdict:'passed'|'denied', userId?, reason?, reauth_required?, used?, limit? }。 */
export function checkGate(token) {
  const session = verifyToken(token);
  if (!session) {
    return { verdict: 'denied', reason: 'invalid_or_expired_token', reauth_required: true };
  }
  const lic = evaluate(session.userId);
  if (lic.verdict !== 'passed') {
    return { verdict: 'denied', reason: lic.reason, used: lic.used, limit: lic.limit };
  }
  return { verdict: 'passed', userId: session.userId, used: lic.used, limit: lic.limit };
}

/**
 * 门禁拒绝的 HTTP 语义（ENT-1-1 / P1-01）：
 * - 401 仅令牌失效（reauth）；
 * - 402 额度耗尽；403 暂停/无订阅/BYOK 未开放（商业硬拒，不可重试）；
 * - 429 仅真正限流，保留 retriable。
 * 返回 { status, body }，供 /gate/check 与 /invoke/stream 共用。
 */
export function gateDenialPayload(verdict) {
  const rawReason = typeof verdict?.reason === 'string' ? verdict.reason : 'gate_denied';
  const reason = rawReason === 'user_banned' ? 'suspended' : rawReason === 'user_suspended' ? 'suspended' : rawReason;
  const base = {
    error: 'gate_denied',
    reason,
    retriable: false,
    reauth_required: false,
    ...(Number.isSafeInteger(verdict?.used) ? { used: verdict.used } : {}),
    ...(Number.isSafeInteger(verdict?.limit) ? { limit: verdict.limit } : {}),
  };
  if (verdict?.reauth_required) {
    return {
      status: 401,
      body: { ...base, code: 'unauthorized', reason: 'invalid_or_expired_token', reauth_required: true },
    };
  }
  if (reason === 'quota_exceeded' || reason === 'insufficient_quota' || reason === 'daily_quota_exceeded') {
    return { status: 402, body: { ...base, code: 'quota_exceeded', reason: 'quota_exceeded' } };
  }
  if (reason === 'no_subscription') {
    return { status: 403, body: { ...base, code: 'no_subscription', reason: 'no_subscription' } };
  }
  if (reason === 'suspended') {
    return { status: 403, body: { ...base, code: 'suspended', reason: 'suspended' } };
  }
  if (reason === 'byok_not_allowed') {
    return { status: 403, body: { ...base, code: 'byok_not_allowed', reason: 'byok_not_allowed' } };
  }
  if (reason === 'rate_limited' || reason === 'rate_limit') {
    return {
      status: 429,
      body: { ...base, error: 'rate_limited', code: 'rate_limited', reason: 'rate_limited', retriable: true },
    };
  }
  return { status: 403, body: { ...base, code: 'gate_denied' } };
}
