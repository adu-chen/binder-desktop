import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { loginErrorView, type LoginErrorView } from '../api/errors';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { InlineNotice } from '../components/States';

interface LoginPageProps {
  onLogin: (token: string) => Promise<void>;
  notice?: string | null;
  onDismissNotice?: () => void;
}

export function LoginPage({ onLogin, notice, onDismissNotice }: LoginPageProps) {
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorView, setErrorView] = useState<LoginErrorView | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorView(null);
    if (!token.trim()) {
      setErrorView(loginErrorView(new ApiError(0, 'GW_CLIENT_EMPTY_TOKEN', '请输入管理员令牌')));
      return;
    }
    setSubmitting(true);
    try {
      await onLogin(token);
    } catch (caught) {
      const error =
        caught instanceof ApiError
          ? caught
          : new ApiError(0, 'GW_CLIENT_UNKNOWN', '登录失败，请稍后重试');
      setErrorView(loginErrorView(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <aside className="login-brand">
        <div className="brand-mark brand-mark-lg" aria-hidden="true">
          B
        </div>
        <p className="login-kicker">Binder · W-07</p>
        <h1>Admin Portal</h1>
        <p className="login-brand-desc">
          面向运营与治理团队的 Binder 云端管理端：驾驶舱、用户配额、模型策略、Trace 排查与审计闭环。
        </p>
        <ul className="login-features">
          <li>
            <Icon name="dashboard" size={16} /> 运营驾驶舱与实时趋势
          </li>
          <li>
            <Icon name="users" size={16} /> 用户会话与人工处置
          </li>
          <li>
            <Icon name="traces" size={16} /> 调用流水与阶段瀑布
          </li>
          <li>
            <Icon name="shield" size={16} /> RBAC、全量写操作审计
          </li>
        </ul>
        <div className="login-security">
          <Icon name="lock" size={15} />
          <span>
            令牌仅保存在当前标签页 sessionStorage；服务端只存 SHA-256 哈希，任何接口不回显密钥或请求正文。
          </span>
        </div>
      </aside>

      <main className="login-main">
        <div className="login-card">
          <header className="login-card-header">
            <div>
              <p className="page-eyebrow">Admin Portal</p>
              <h2>管理员登录</h2>
            </div>
            <Badge tone="neutral">dev</Badge>
          </header>
          <p className="login-subtitle">
            输入由 SuperAdmin 签发的管理员令牌。提交后前端会调用 <code>GET /admin/v1/me</code>{' '}
            校验身份、角色与 capability，校验通过才建立会话。
          </p>

          {notice ? (
            <InlineNotice tone="info" title="提示">
              {notice}
              {onDismissNotice ? (
                <button type="button" className="link-button" onClick={onDismissNotice}>
                  知道了
                </button>
              ) : null}
            </InlineNotice>
          ) : null}

          {errorView ? (
            <div className="login-error" role="alert" data-testid="login-error">
              <div className="login-error-title">
                <Icon name="alert" size={18} />
                <strong>{errorView.title}</strong>
                <code>{errorView.code}</code>
              </div>
              <p>{errorView.message}</p>
              <p className="login-error-hint">{errorView.hint}</p>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="login-form" data-testid="login-form">
            <div className="field">
              <label htmlFor="admin-token">管理员令牌</label>
              <div className="input-with-action">
                <input
                  id="admin-token"
                  name="token"
                  className="input"
                  type={showToken ? 'text' : 'password'}
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  placeholder="Bearer token（由 SuperAdmin 提供）"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  disabled={submitting}
                  aria-describedby="admin-token-hint"
                />
                <button
                  type="button"
                  className="input-action"
                  onClick={() => setShowToken((value) => !value)}
                  aria-label={showToken ? '隐藏令牌' : '显示令牌'}
                  title={showToken ? '隐藏令牌' : '显示令牌'}
                >
                  <Icon name={showToken ? 'eyeOff' : 'eye'} size={17} />
                </button>
              </div>
              <p id="admin-token-hint" className="field-hint">
                令牌只用于 <code>Authorization: Bearer</code> 请求头；不会写入 URL、localStorage 或 cookie。
              </p>
            </div>

            <Button type="submit" variant="primary" loading={submitting} className="login-submit">
              {submitting ? '正在校验令牌…' : '登录管理端'}
            </Button>
          </form>

          <div className="login-troubleshoot">
            <h3>本地开发提示</h3>
            <p>
              在 <code>cloud/dev-gateway</code> 启动网关前设置 <code>GW_ADMIN_TOKEN</code>：
            </p>
            <pre>
              <code>{'GW_ADMIN_TOKEN=<随机令牌> node server.mjs'}</code>
            </pre>
            <p>
              若返回 <code>503 GW_ADMIN_UNCONFIGURED</code>，说明网关未配置管理端；若返回{' '}
              <code>401 GW_ADMIN_UNAUTHORIZED</code>，请核对令牌是否完整、是否已被停用或轮换。
            </p>
          </div>
        </div>
        <footer className="login-footer">
          <span>Binder Admin Portal · W-07 Phase 2</span>
          <span>Vite dev server :5174 → gateway :8787</span>
        </footer>
      </main>
    </div>
  );
}
