import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LoginPage } from './LoginPage';
import { ApiError } from '../api/client';

describe('LoginPage', () => {
  it('提交时调用 onLogin(token)，成功后不显示错误', async () => {
    const onLogin = vi.fn().mockResolvedValue(undefined);
    render(<LoginPage onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText('管理员令牌'), { target: { value: ' token-abc ' } });
    fireEvent.click(screen.getByRole('button', { name: '登录管理端' }));

    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(' token-abc '));
    expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();
  });

  it('503 GW_ADMIN_UNCONFIGURED 显示明确中文引导（检查 GW_ADMIN_TOKEN / 联系 SuperAdmin）', async () => {
    const onLogin = vi.fn().mockRejectedValue(
      new ApiError(503, 'GW_ADMIN_UNCONFIGURED', '管理端未配置'),
    );
    render(<LoginPage onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText('管理员令牌'), { target: { value: 'token' } });
    fireEvent.click(screen.getByRole('button', { name: '登录管理端' }));

    const error = await screen.findByTestId('login-error');
    expect(error).toHaveTextContent('管理端未配置（503）');
    expect(error).toHaveTextContent('GW_ADMIN_TOKEN');
    expect(error).toHaveTextContent('SuperAdmin');
  });

  it('401 GW_ADMIN_UNAUTHORIZED 提示核对令牌 / 轮换 / 停用状态', async () => {
    const onLogin = vi.fn().mockRejectedValue(
      new ApiError(401, 'GW_ADMIN_UNAUTHORIZED', '管理员令牌无效'),
    );
    render(<LoginPage onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText('管理员令牌'), { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: '登录管理端' }));

    const error = await screen.findByTestId('login-error');
    expect(error).toHaveTextContent('令牌无效或已失效（401）');
    expect(error).toHaveTextContent('SuperAdmin');
  });

  it('空令牌不发起请求', async () => {
    const onLogin = vi.fn();
    render(<LoginPage onLogin={onLogin} />);

    fireEvent.click(screen.getByRole('button', { name: '登录管理端' }));
    expect(onLogin).not.toHaveBeenCalled();
    expect(await screen.findByTestId('login-error')).toHaveTextContent('请输入管理员令牌');
  });

  it('显示会话提示并支持关闭', async () => {
    const onDismiss = vi.fn();
    render(<LoginPage onLogin={vi.fn()} notice="登录会话已失效" onDismissNotice={onDismiss} />);
    expect(screen.getByText('登录会话已失效')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
