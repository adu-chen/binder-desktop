import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

interface CopyButtonProps {
  value: string;
  label?: string;
  title?: string;
}

export function CopyButton({ value, label = '复制', title }: CopyButtonProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 1800);
  };

  return (
    <button
      type="button"
      className="copy-button"
      onClick={copy}
      title={title ?? '复制到剪贴板'}
      aria-label={title ?? '复制到剪贴板'}
    >
      <Icon name="copy" size={13} />
      <span>{state === 'copied' ? '已复制' : state === 'failed' ? '复制失败' : label}</span>
    </button>
  );
}
