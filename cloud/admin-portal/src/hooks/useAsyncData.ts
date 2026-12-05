import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: ApiError | null;
  reload: () => void;
  setData: (updater: T | null | ((previous: T | null) => T | null)) => void;
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(0, 'GW_CLIENT_UNKNOWN', error instanceof Error ? error.message : '未知前端错误');
}

/**
 * 轻量数据加载 hook：自动取消过期响应、提供 reload。
 * loader 每次渲染更新到 ref，但仅在 deps/tick 变化时重新请求。
 */
export function useAsyncData<T>(
  loader: () => Promise<T>,
  deps: readonly unknown[] = [],
  options: { enabled?: boolean } = {},
): AsyncState<T> {
  const enabled = options.enabled ?? true;
  const [data, setDataState] = useState<T | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<ApiError | null>(null);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    loaderRef
      .current()
      .then((value) => {
        if (!alive) return;
        setDataState(value);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (!alive) return;
        setError(toApiError(caught));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tick, ...deps]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const setData = useCallback(
    (updater: T | null | ((previous: T | null) => T | null)) => {
      setDataState((previous) =>
        typeof updater === 'function' ? (updater as (prev: T | null) => T | null)(previous) : updater,
      );
    },
    [],
  );

  return { data, loading, error, reload, setData };
}
