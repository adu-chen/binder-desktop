import { useId } from 'react';

export interface TrendPoint {
  label: string;
  calls: number;
  tokens: number;
}

interface TrendChartProps {
  points: TrendPoint[];
  ariaLabel: string;
  height?: number;
}

/**
 * 轻量双序列 SVG 趋势图：调用（实线/面积）与 Token（虚线）各自独立缩放。
 * 无第三方图表依赖；每个点带 <title> 便于悬停查看。
 */
export function TrendChart({ points, ariaLabel, height = 190 }: TrendChartProps) {
  const rawId = useId();
  const gradientId = `trend-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  if (points.length === 0) {
    return <div className="chart-empty">暂无趋势数据</div>;
  }

  const width = 760;
  const padding = { top: 16, right: 14, bottom: 30, left: 14 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const maxCalls = Math.max(1, ...points.map((point) => point.calls));
  const maxTokens = Math.max(1, ...points.map((point) => point.tokens));

  const x = (index: number) =>
    points.length === 1
      ? padding.left + innerWidth / 2
      : padding.left + (index / (points.length - 1)) * innerWidth;
  const y = (value: number, max: number) =>
    padding.top + innerHeight - (Math.max(0, value) / max) * innerHeight;

  const linePath = (accessor: (point: TrendPoint) => number, max: number) =>
    points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(2)},${y(accessor(point), max).toFixed(2)}`)
      .join(' ');

  const callsPath = linePath((point) => point.calls, maxCalls);
  const tokensPath = linePath((point) => point.tokens, maxTokens);
  const areaPath = `${callsPath} L${x(points.length - 1).toFixed(2)},${(padding.top + innerHeight).toFixed(2)} L${x(0).toFixed(2)},${(padding.top + innerHeight).toFixed(2)} Z`;

  const step = Math.max(1, Math.ceil((points.length - 1) / 5));
  const labelIndices = new Set<number>();
  for (let index = 0; index < points.length; index += step) labelIndices.add(index);
  labelIndices.add(points.length - 1);

  return (
    <figure className="trend-chart">
      <svg
        className="trend-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio) => (
          <line
            key={ratio}
            x1={padding.left}
            x2={padding.left + innerWidth}
            y1={padding.top + innerHeight * ratio}
            y2={padding.top + innerHeight * ratio}
            className="trend-grid"
          />
        ))}

        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={callsPath} className="trend-line trend-line-calls" />
        <path d={tokensPath} className="trend-line trend-line-tokens" />

        {points.map((point, index) => (
          <g key={`${point.label}-${index}`}>
            <circle cx={x(index)} cy={y(point.calls, maxCalls)} r={2.6} className="trend-dot-calls">
              <title>{`${point.label} · 调用 ${point.calls}`}</title>
            </circle>
            <circle cx={x(index)} cy={y(point.tokens, maxTokens)} r={1.8} className="trend-dot-tokens">
              <title>{`${point.label} · Token ${point.tokens}`}</title>
            </circle>
          </g>
        ))}

        {[...labelIndices].sort((a, b) => a - b).map((index) => (
          <text
            key={`label-${index}`}
            x={x(index)}
            y={height - 8}
            textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}
            className="trend-axis-label"
          >
            {points[index].label}
          </text>
        ))}
      </svg>
      <figcaption className="trend-legend">
        <span className="legend-item">
          <span className="legend-swatch legend-calls" aria-hidden="true" />
          调用（峰值 {maxCalls}）
        </span>
        <span className="legend-item">
          <span className="legend-swatch legend-tokens" aria-hidden="true" />
          Token（峰值 {maxTokens.toLocaleString('zh-CN')}）
        </span>
        <span className="legend-note">两条线独立缩放，仅用于观察趋势</span>
      </figcaption>
    </figure>
  );
}
