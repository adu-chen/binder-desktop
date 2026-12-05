import type { ReactNode } from 'react';
import type { ApiError } from '../api/client';
import { errorHintFor } from '../api/errors';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';

export function LoadingState({ label = '加载中…' }: { label?: string }) {
  return (
    <div className="state state-loading" role="status">
      <span className="state-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const hint = errorHintFor(error);
  return (
    <div className="state state-error" role="alert">
      <span className="state-icon" aria-hidden="true">
        <Icon name="alert" size={22} />
      </span>
      <div className="state-content">
        <strong>{error.code}</strong>
        <p>{error.message}</p>
        {hint ? <p className="state-hint">{hint}</p> : null}
      </div>
      {onRetry ? (
        <Button size="sm" variant="secondary" icon="refresh" onClick={onRetry}>
          重试
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon = 'info',
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="state state-empty">
      <span className="state-icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <div className="state-content">
        <strong>{title}</strong>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function InlineNotice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`inline-notice inline-${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <span className="inline-icon" aria-hidden="true">
        <Icon name={tone === 'success' ? 'check' : tone === 'info' ? 'info' : 'alert'} size={16} />
      </span>
      <div>
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
