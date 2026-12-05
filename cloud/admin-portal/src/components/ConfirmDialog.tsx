import { useEffect, useId, useState, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { formatError } from '../api/errors';
import { Button } from './Button';
import { Icon } from './Icon';
import { Modal } from './Modal';

type NoteMode = 'none' | 'optional' | 'required';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  noteMode?: NoteMode;
  noteLabel?: string;
  notePlaceholder?: string;
  onCancel: () => void;
  onConfirm: (note: string) => void | Promise<void>;
}

/**
 * 高危操作二次确认（契约要求：封禁/停用、踢下线、模型启停/默认、管理员创建/停用）。
 * 备注可必填/可选；备注会按操作映射到 API 的 note/reason 字段。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认执行',
  tone = 'danger',
  noteMode = 'none',
  noteLabel = '操作备注',
  notePlaceholder = '填写本次操作原因（写入审计/备注）',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noteId = useId();

  useEffect(() => {
    if (!open) return;
    setNote('');
    setError(null);
    setNoteError(null);
    setBusy(false);
  }, [open]);

  const handleConfirm = async () => {
    const trimmed = note.trim();
    if (noteMode === 'required' && !trimmed) {
      setNoteError('该操作必须填写备注/原因');
      return;
    }
    setNoteError(null);
    setError(null);
    setBusy(true);
    try {
      await onConfirm(trimmed);
    } catch (caught) {
      setError(caught instanceof ApiError ? formatError(caught) : '操作失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={title}
      onClose={busy ? () => undefined : onCancel}
      dismissible={!busy}
      size="sm"
      testId="confirm-dialog"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} loading={busy} onClick={handleConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description ? <div className="confirm-description">{description}</div> : null}

      {noteMode !== 'none' ? (
        <div className="field">
          <label htmlFor={noteId}>
            {noteLabel}
            {noteMode === 'required' ? <span className="required-mark"> *</span> : <span className="muted">（可选）</span>}
          </label>
          <textarea
            id={noteId}
            className="input textarea"
            rows={3}
            value={note}
            placeholder={notePlaceholder}
            onChange={(event) => setNote(event.target.value)}
            disabled={busy}
            aria-invalid={noteError ? true : undefined}
          />
          {noteError ? <p className="field-error">{noteError}</p> : null}
        </div>
      ) : null}

      {error ? (
        <div className="inline-error" role="alert">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      ) : null}
    </Modal>
  );
}
