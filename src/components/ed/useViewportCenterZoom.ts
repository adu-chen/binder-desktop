import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export type ZoomRecenterPolicy = "horizontal-recenter" | "both-recenter";

export interface UseViewportCenterZoomOptions {
  /** 可滚动视口容器 ref */
  scrollRef: RefObject<HTMLElement | null>;
  /** 当前实际缩放比例（zoom 或 mainScale，须 > 0） */
  scale: number;
  /**
   * 归中策略：
   * - "horizontal-recenter"：DOCX / PPTX 预览等纵向流式文档，X 轴缩小时温和归中，Y 轴严格锁定视口中心锚点。
   * - "both-recenter"：PPTX 编辑等单页居中画布，X/Y 双向缩小时均温和向中心靠拢。
   */
  policy: ZoomRecenterPolicy;
  /** 顶部覆盖式 Ribbon 留白高度（px），用于扣除不参与缩放的顶部固定占位 */
  topInset?: number;
  /** 缩小时向自然中心靠拢的每步阻尼系数（默认 0.25，放大时恒为 0 锁定当前视口焦点） */
  zoomOutRecenterFactor?: number;
  /** 是否启用（如加载中或源码模式可暂闭） */
  enabled?: boolean;
  /** 文档切换标识（如当前文档 path）；变化时重置缩放基线，避免切文档被误判为缩放 */
  resetKey?: string | number | null;
  /** 滚动位置被同步更新后的回调（供外部同步 scrollMemo 等缓存） */
  onScrollAdjusted?: (scrollLeft: number, scrollTop: number) => void;
}

interface ViewportMetrics {
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;
  scrollHeight: number;
  clientWidth: number;
  clientHeight: number;
}

function readMetrics(el: HTMLElement): ViewportMetrics {
  return {
    scrollLeft: el.scrollLeft,
    scrollTop: el.scrollTop,
    scrollWidth: el.scrollWidth,
    scrollHeight: el.scrollHeight,
    clientWidth: el.clientWidth,
    clientHeight: el.clientHeight,
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * 统一视口中心缩放锚定 Hook：
 * 1. 缩放前记录视口正中心相对于内容坐标系的位置；
 * 2. 缩放提交后的同一帧（useLayoutEffect）按比例映射新位置并写入 scrollLeft / scrollTop，
 *    消除 `transform-origin: top left` 导致的左上角基点漂移；
 * 3. 缩小时（scale 变小）按阻尼系数温和向画布自然中轴靠拢；放大时严格锁定当前视口中心焦点。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-408
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=NoInput | out=ViewportCenterZoomHandle | does_not=own_db_truth
 */
export function useViewportCenterZoom({
  scrollRef,
  scale,
  policy,
  topInset = 0,
  zoomOutRecenterFactor = 0.25,
  enabled = true,
  resetKey,
  onScrollAdjusted,
}: UseViewportCenterZoomOptions): void {
  const prevScaleRef = useRef<number>(scale);
  const prevResetKeyRef = useRef<string | number | null | undefined>(resetKey);
  const metricsRef = useRef<ViewportMetrics | null>(null);
  const onScrollAdjustedRef = useRef(onScrollAdjusted);
  onScrollAdjustedRef.current = onScrollAdjusted;

  // 持续捕获缩放前的真实滚动与容器尺寸（避免缩小时浏览器提前 clamp scrollLeft/scrollTop 造成基线失真）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !enabled) return;
    const capture = () => {
      metricsRef.current = readMetrics(el);
    };
    capture();
    el.addEventListener("scroll", capture, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(capture) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", capture);
      ro?.disconnect();
    };
  }, [scrollRef, enabled]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      prevScaleRef.current = scale;
      metricsRef.current = el ? readMetrics(el) : null;
      return;
    }

    const prevScale = prevScaleRef.current;
    prevScaleRef.current = scale;

    if (!el || !enabled) return;
    if (!Number.isFinite(prevScale) || !Number.isFinite(scale) || prevScale <= 0 || scale <= 0) {
      metricsRef.current = readMetrics(el);
      return;
    }
    if (Math.abs(scale - prevScale) < 1e-4) {
      metricsRef.current = readMetrics(el);
      return;
    }

    const prev = metricsRef.current ?? readMetrics(el);
    const ratio = scale / prevScale;
    const isZoomOut = scale < prevScale;
    const recenter = isZoomOut ? clamp(zoomOutRecenterFactor, 0, 1) : 0;

    const vw = el.clientWidth || prev.clientWidth;
    const vh = el.clientHeight || prev.clientHeight;
    const nextScrollW = el.scrollWidth;
    const nextScrollH = el.scrollHeight;
    const maxLeft = Math.max(0, nextScrollW - vw);
    const maxTop = Math.max(0, nextScrollH - vh);

    // X 轴：基于内容水平中轴对称映射；缩小时温和向中轴靠拢，放大时严格锁定当前视口中心
    const prevCenterX = prev.scrollWidth / 2;
    const prevViewCenterX = prev.scrollLeft + prev.clientWidth / 2;
    const dx0 = prevViewCenterX - prevCenterX;
    const dx1 = dx0 * ratio * (1 - recenter);
    const nextLeft = clamp(nextScrollW / 2 + dx1 - vw / 2, 0, maxLeft);

    // Y 轴：流式文档严格锁定视口中心锚点；单页居中画布在缩小时双向温和归中
    let nextTop: number;
    if (policy === "both-recenter") {
      const prevContentH = Math.max(1, prev.scrollHeight - topInset);
      const nextContentH = Math.max(1, nextScrollH - topInset);
      const prevCenterY = topInset + prevContentH / 2;
      const prevViewCenterY = prev.scrollTop + prev.clientHeight / 2;
      const dy0 = prevViewCenterY - prevCenterY;
      const dy1 = dy0 * ratio * (1 - recenter);
      const nextCenterY = topInset + nextContentH / 2;
      nextTop = clamp(nextCenterY + dy1 - vh / 2, 0, maxTop);
    } else {
      const style = typeof window !== "undefined" ? window.getComputedStyle(el) : null;
      const padTop = style ? Number.parseFloat(style.paddingTop || "0") || 0 : 0;
      const originY = padTop + topInset;
      const y0 = prev.scrollTop + prev.clientHeight / 2 - originY;
      const y1 = y0 * ratio;
      nextTop = clamp(originY + y1 - vh / 2, 0, maxTop);
    }

    el.scrollLeft = nextLeft;
    el.scrollTop = nextTop;
    metricsRef.current = readMetrics(el);
    onScrollAdjustedRef.current?.(el.scrollLeft, el.scrollTop);
  }, [scrollRef, scale, policy, topInset, zoomOutRecenterFactor, enabled, resetKey]);
}
