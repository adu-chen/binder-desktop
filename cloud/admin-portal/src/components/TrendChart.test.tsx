import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TrendChart } from './TrendChart';

describe('TrendChart', () => {
  it('渲染双序列 SVG 与峰值图例', () => {
    render(
      <TrendChart
        ariaLabel="最近 24 小时趋势"
        points={[
          { label: '10:00', calls: 1, tokens: 120 },
          { label: '11:00', calls: 3, tokens: 900 },
          { label: '12:00', calls: 2, tokens: 400 },
        ]}
      />,
    );

    expect(screen.getByRole('img', { name: '最近 24 小时趋势' })).toBeInTheDocument();
    expect(screen.getByText(/调用（峰值 3）/)).toBeInTheDocument();
    expect(screen.getByText(/Token（峰值 900）/)).toBeInTheDocument();
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByText('12:00')).toBeInTheDocument();
  });

  it('空数据展示空态', () => {
    render(<TrendChart ariaLabel="空趋势" points={[]} />);
    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();
  });
});
