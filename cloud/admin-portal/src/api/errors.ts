import type { ApiError } from './client';

/** 机器错误码 → 面向管理员的中文处置提示（只展示 code/message，不展示内部异常）。 */
const CODE_HINTS: Record<string, string> = {
  GW_ADMIN_UNCONFIGURED:
    '管理端尚未配置。请在 dev-gateway 启动前设置 GW_ADMIN_TOKEN（建议 ≥32 字节随机串）并重启，或联系 SuperAdmin 创建启用的管理员账号。',
  GW_ADMIN_UNAUTHORIZED:
    '管理员令牌缺失、无效或已被停用。请确认令牌完整且未过期；连续失败请联系 SuperAdmin 重新签发。',
  GW_ADMIN_FORBIDDEN: '当前角色没有该操作所需的 capability。该操作已被服务端拒绝并写入审计。',
  GW_ADMIN_INVALID_REQUEST: '请求参数未通过服务端校验，请检查表单中的必填项、范围与格式。',
  GW_ADMIN_INVALID_JSON: '请求体不是合法 JSON，请刷新页面后重试。',
  GW_ADMIN_PAYLOAD_TOO_LARGE: '请求体超过服务端上限（管理端 1 MiB / Telemetry 64 KiB）。',
  GW_ADMIN_AUDIT_FAILED:
    '审计写入失败，服务端拒绝返回成功。业务写入可能已提交，请刷新并核对审计日志后再决定是否重试。',
  GW_ADMIN_INTERNAL: '管理端内部错误（服务端不回显异常细节），请稍后重试或查看网关日志。',
  GW_ADMIN_USER_NOT_FOUND: '用户不存在：该 userId 在 usage / sessions / byok_keys / user_overrides 中均无记录。',
  GW_ADMIN_PLAN_EXISTS: '套餐 ID 已存在，请换一个 ID。',
  GW_ADMIN_PLAN_NOT_FOUND: '套餐不存在，可能已被其他管理员删除。',
  GW_ADMIN_PLAN_UNKNOWN: 'plan_tier 不是已登记套餐，请先创建套餐或从下拉列表选择。',
  GW_ADMIN_MODEL_NOT_FOUND: '模型不在 MODEL_CATALOG 中且没有既有策略，无法创建策略。',
  GW_ADMIN_PROVIDER_NOT_FOUND: '未知 Provider。',
  GW_ADMIN_TRACE_NOT_FOUND: '未找到该 requestId 的调用记录（可能日志已轮转或被清理）。',
  GW_ADMIN_ALERT_RULE_NOT_FOUND: '告警规则不存在，可能已被其他管理员删除。',
  GW_ADMIN_FEEDBACK_NOT_FOUND: '反馈工单不存在。',
  GW_ADMIN_ADMIN_NOT_FOUND: '管理员不存在。',
  GW_ADMIN_ADMIN_TOKEN_CONFLICT: '该令牌已被其他管理员使用，请生成新的随机令牌。',
  GW_ADMIN_LAST_SUPER_ADMIN:
    '不能停用/降级唯一启用的 super_admin。请先创建另一名启用的 super_admin，或配置 GW_ADMIN_TOKEN。',
  GW_CLIENT_NETWORK: '无法连接网关：请确认 dev-gateway 已启动（127.0.0.1:8787）且 Vite 代理配置正确。',
  GW_CLIENT_TIMEOUT: '网关响应超时，请检查 dev-gateway 是否在线或稍后重试。',
};

export function errorHint(code: string): string | null {
  return CODE_HINTS[code] ?? null;
}

export function errorHintFor(error: ApiError): string | null {
  return errorHint(error.code);
}

/** 写操作/表单错误展示用：`GW_ADMIN_XXX · message`。 */
export function formatError(error: ApiError): string {
  return `${error.code} · ${error.message}`;
}

export interface LoginErrorView {
  code: string;
  title: string;
  message: string;
  hint: string;
}

/** 登录页对 503 / 401 给出明确中文引导（契约 §1.2）。 */
export function loginErrorView(error: ApiError): LoginErrorView {
  if (error.code === 'GW_ADMIN_UNCONFIGURED') {
    return {
      code: error.code,
      title: '管理端未配置（503）',
      message: '服务端未找到 GW_ADMIN_TOKEN，且 admin_users 中没有启用的管理员账号。',
      hint:
        '处置：在启动 dev-gateway 前设置环境变量 GW_ADMIN_TOKEN（例如执行 '
        + '`GW_ADMIN_TOKEN=<随机令牌> node server.mjs`），重启网关后再登录；'
        + '或联系 SuperAdmin 创建启用的管理员账号。',
    };
  }
  if (error.code === 'GW_ADMIN_UNAUTHORIZED') {
    return {
      code: error.code,
      title: '令牌无效或已失效（401）',
      message: '管理员令牌缺失、错误或对应账号已被停用。',
      hint:
        '处置：确认令牌完整（不含空白与引号）并重新输入；若近期轮换过令牌，请使用新令牌；'
        + '仍失败请联系 SuperAdmin 重新签发或检查 admin_users.status。',
    };
  }
  if (error.isNetworkError) {
    return {
      code: error.code,
      title: '无法连接 dev-gateway',
      message: error.message,
      hint: '处置：在 cloud/dev-gateway 下执行 `GW_ADMIN_TOKEN=<令牌> node server.mjs`，确认 8787 端口可访问。',
    };
  }
  return {
    code: error.code,
    title: '登录失败',
    message: error.message,
    hint: errorHint(error.code) ?? '请检查网关状态与登录信息后重试。',
  };
}
