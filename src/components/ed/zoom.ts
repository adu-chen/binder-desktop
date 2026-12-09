/**
 * 编辑预览区缩放（ED 视图态，PI-FE-05）。纯呈现层缩放：只改编辑纸张的视觉比例，不改文档模型、
 * 不落盘、不产生脏态（同分页 BR-ED-DATA-003 呈现层纯化精神）。BDocx 缩放在固定纸张排版后施加；连续文本编辑仍使用本地视图缩放。
 * 纯钳制/步进/格式化逻辑与 DOM 解耦，可单测。
 */

/** 缩放约束：50%–200%，步进 10%，默认 100%。 */
export const ZOOM = { min: 0.5, max: 2, step: 0.1, default: 1 } as const;

/** 钳制到 [min, max] 并规整到 2 位小数（消 FP 漂移）；非有限 → 默认 100%。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-350
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawZoom | out=ClampedZoom | does_not=own_decision
 */
export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return ZOOM.default;
  const r = Math.round(z * 100) / 100;
  return Math.max(ZOOM.min, Math.min(ZOOM.max, r));
}

/** 在当前缩放上步进 delta（放大/缩小），结果钳制。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-351
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ZoomAndDirection | out=SteppedZoom | does_not=own_decision
 */
export function stepZoom(z: number, delta: number): number {
  return clampZoom(z + delta);
}

/** 缩放比例显示文本（如 1.2 → "120%"）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-352
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ZoomValue | out=ZoomLabel | does_not=own_decision
 */
export function formatZoom(z: number): string {
  return `${Math.round(clampZoom(z) * 100)}%`;
}

/**
 * 计算单页 / 多页（双页并排）模式下的自适应缩放比例：
 * - 单页模式：按 1 页宽度适配容器（向下取整至 5% 步进，上限 1.15）；
 * - 多页模式：按 2 页宽度 + 28px 间距适配容器（向下取整，确保双页完整并排不触发横向溢出）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-353
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PageGeometryAndViewport | out=AdaptiveZoom | does_not=own_decision
 */
export function computeAdaptivePageZoom(
  containerWidthPx: number,
  singlePageWidthPx: number,
  mode: "single" | "multi",
): number {
  const safeContainer = Math.max(320, containerWidthPx - 72);
  const safePage = Math.max(320, singlePageWidthPx);
  if (mode === "multi") {
    const twoPageSpan = safePage * 2 + 28;
    const raw = safeContainer / twoPageSpan;
    return Math.max(0.35, Math.min(1.0, Math.floor(raw * 20) / 20));
  }
  const raw = safeContainer / safePage;
  return Math.max(0.5, Math.min(1.15, Math.floor(raw * 20) / 20));
}
