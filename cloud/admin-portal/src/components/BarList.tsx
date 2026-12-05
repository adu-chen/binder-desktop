import type { ReactNode } from 'react';

export interface BarItem {
  label: ReactNode;
  value: number;
  hint?: ReactNode;
  tone?: 'brand' | 'success' | 'warning' | 'danger';
}

interface BarListProps {
  items: BarItem[];
  emptyText?: string;
  formatValue?: (value: number) => string;
}

export function BarList({ items, emptyText = '暂无数据', formatValue = (value) => value.toLocaleString('zh-CN') }: BarListProps) {
  if (items.length === 0) return <p className="empty-inline">{emptyText}</p>;
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className="bar-list">
      {items.map((item, index) => (
        <li key={index} className="bar-row">
          <div className="bar-meta">
            <span className="bar-label">{item.label}</span>
            <span className="bar-value">
              {item.hint ? <span className="bar-hint">{item.hint}</span> : null}
              {formatValue(item.value)}
            </span>
          </div>
          <div className="bar-track" aria-hidden="true">
            <div
              className={`bar-fill bar-${item.tone ?? 'brand'}`}
              style={{ width: `${Math.max(1, (item.value / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
