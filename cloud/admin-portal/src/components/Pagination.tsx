import { Button } from './Button';

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onChange: (page: number) => void;
  disabled?: boolean;
}

export function Pagination({ page, pageSize, total, totalPages, onChange, disabled }: PaginationProps) {
  const safeTotalPages = Math.max(1, totalPages || 1);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="pagination">
      <span className="pagination-summary">
        第 {from}–{to} 条 · 共 {total} 条 · 每页 {pageSize}
      </span>
      <div className="pagination-controls">
        <Button
          size="sm"
          variant="secondary"
          icon="chevronLeft"
          disabled={disabled || page <= 1}
          onClick={() => onChange(page - 1)}
          aria-label="上一页"
        />
        <span className="pagination-page">
          {page} / {safeTotalPages}
        </span>
        <Button
          size="sm"
          variant="secondary"
          icon="chevronRight"
          disabled={disabled || page >= safeTotalPages}
          onClick={() => onChange(page + 1)}
          aria-label="下一页"
        />
      </div>
    </div>
  );
}
