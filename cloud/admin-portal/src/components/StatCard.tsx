import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: IconName;
  tone?: 'default' | 'brand' | 'success' | 'warning' | 'danger';
  testId?: string;
}

export function StatCard({ label, value, hint, icon, tone = 'default', testId }: StatCardProps) {
  return (
    <article className={`stat-card stat-${tone}`} data-testid={testId}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {icon ? (
          <span className="stat-icon" aria-hidden="true">
            <Icon name={icon} size={18} />
          </span>
        ) : null}
      </div>
      <div className="stat-value">{value}</div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </article>
  );
}
