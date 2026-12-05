import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';
import { ApiError } from '../api/client';

describe('ConfirmDialog（高危操作二次确认）', () => {
  it('必填备注为空时阻止提交并提示', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmDialog
        open
        title="确认停用用户？"
        noteMode="required"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(await screen.findByText('该操作必须填写备注/原因')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('填写备注后以备注调用 onConfirm', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmDialog
        open
        title="确认强制下线？"
        noteMode="required"
        noteLabel="操作原因"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.change(screen.getByLabelText(/操作原因/), { target: { value: '账号疑似泄露' } });
    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('账号疑似泄露'));
  });

  it('可选备注允许空值提交', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmDialog
        open
        title="确认设为默认模型？"
        noteMode="optional"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(''));
  });

  it('onConfirm 抛错时在弹窗内展示机器错误码，且不关闭', async () => {
    const onConfirm = vi.fn().mockRejectedValue(
      new ApiError(500, 'GW_ADMIN_AUDIT_FAILED', '审计写入失败，操作结果不可信'),
    );
    render(
      <ConfirmDialog open title="确认操作" onCancel={vi.fn()} onConfirm={onConfirm} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(await screen.findByText(/GW_ADMIN_AUDIT_FAILED/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
