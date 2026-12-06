// 订阅状态只读快照（S1b / BR-ENT-DATA-002）：复用 LIC 判定与 usage 真实计数。
// 仅服务端权威数据；不写库、不缓存、不参与门禁放行（X-FORBID-002）。

import { DEFAULT_DAILY_QUOTA, evaluate } from './lic.mjs';
import { countThisMonth, countToday } from './usage.mjs';

export const DEFAULT_MONTHLY_QUOTA = Number(process.env.GW_MONTHLY_QUOTA ?? 100000);

/** 生成某用户的只读订阅/配额快照（不返回任何凭据）。 */
export function subscriptionSnapshot(userId) {
  const decision = evaluate(userId);
  const dailyLimit =
    Number.isSafeInteger(decision.limit) && decision.limit >= 0
      ? decision.limit
      : DEFAULT_DAILY_QUOTA;
  const status =
    decision.reason === 'no_subscription'
      ? 'none'
      : decision.reason === 'user_suspended' || decision.reason === 'user_banned'
        ? 'suspended'
        : 'active';
  return {
    plan: process.env.GW_PLAN ?? 'free',
    subscription_status: status,
    byok_allowed: process.env.GW_BYOK_ALLOWED !== '0',
    daily: { used: countToday(userId), limit: dailyLimit },
    monthly: { used: countThisMonth(userId), limit: DEFAULT_MONTHLY_QUOTA },
    generated_at: new Date().toISOString(),
  };
}
