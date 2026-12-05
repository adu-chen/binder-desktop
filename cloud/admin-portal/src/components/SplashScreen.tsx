import { Icon } from './Icon';

export function SplashScreen({ label = '正在校验管理端会话…' }: { label?: string }) {
  return (
    <div className="splash">
      <div className="splash-brand">
        <div className="brand-mark brand-mark-lg" aria-hidden="true">
          B
        </div>
        <span>Binder Admin Portal</span>
      </div>
      <div className="splash-loader" role="status">
        <span className="state-spinner" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <p className="splash-hint">
        <Icon name="lock" size={14} /> 正在通过 /admin/v1/me 校验 sessionStorage 中的管理员令牌
      </p>
    </div>
  );
}
