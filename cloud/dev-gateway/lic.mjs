// LIC 模块（PI-GW-DEV-03/05 + W-07）：订阅 + 额度判定（CLOUD-GATE 第二关）。
// dev：订阅恒有效；额度 = 当日调用数 vs 有效日配额。
// W-07 联动：管理端 user_overrides（未过期）生效——suspended/banned 直接拒绝；
// daily_quota_override 覆盖默认 GW_DAILY_QUOTA（NULL 时回落默认）。
// 正式版：真实订阅状态/档位/计费 + 额度窗口/重置 + 入 DB，迁独立仓。

import { countToday } from './usage.mjs';
import { getEffectiveUserOverride } from './admin_repo.mjs';

export const DEFAULT_DAILY_QUOTA = Number(process.env.GW_DAILY_QUOTA ?? 5000);

/** 订阅 + 额度裁决：{ verdict:'passed'|'denied', reason?, used?, limit? }。 */
export function evaluate(userId) {
  // 管理端人工处置优先于默认策略：封禁/停用立即生效（fail-closed）。
  const override = getEffectiveUserOverride(userId);
  if (override?.status === 'suspended') {
    return { verdict: 'denied', reason: 'user_suspended' };
  }
  if (override?.status === 'banned') {
    return { verdict: 'denied', reason: 'user_banned' };
  }

  // 订阅（dev：free 档恒有效；正式版查真实订阅态）。
  const subscribed = true;
  if (!subscribed) return { verdict: 'denied', reason: 'no_subscription' };

  // 额度（当日用量 vs 配额）；人工配额覆盖默认配额。
  const limit =
    Number.isSafeInteger(override?.daily_quota_override) && override.daily_quota_override >= 0
      ? override.daily_quota_override
      : DEFAULT_DAILY_QUOTA;
  const used = countToday(userId);
  if (used >= limit) {
    return { verdict: 'denied', reason: 'quota_exceeded', used, limit };
  }
  return { verdict: 'passed', used, limit };
}
