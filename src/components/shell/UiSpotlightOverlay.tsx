/**
 * PI-AVW-06 · Agent 轻提示与 Spotlight 高亮导览浮层
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）：
 * - 对所有可见 UI 命令展示克制的轻提示条（反"幽灵操控"）；
 * - 对 `data-ui-target` 控件渲染非阻断式高亮导览框与一键关闭入口。
 *
 * EMB-2-1（P2-1 / P2-2）工业化升级：
 * 1. 四边镂空暗化遮罩（`box-shadow` 大扩散实现真正的「只亮目标、其余压暗」），仍 `pointer-events: none`；
 * 2. `Esc` 关闭 + 兜底自动消失（防止导览长期驻留遮挡）；
 * 3. 模态遮挡感知：目标被 `[role="dialog"]` / `.modal` 覆盖时给出降级提示，不与弹窗抢层级；
 * 4. 多步导览：显示「第 N/M 步」序号。
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  dismissUiAgentToast,
  dismissUiSpotlight,
  getUiFeedbackSnapshot,
  subscribeUiFeedback,
} from "../../services/uiCommandRegistry";

interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 目标矩形是否被任一模态矩形遮挡（以目标中心点是否落入模态为准）。 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-027
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=ElementRectAndModalRects | out=OccludedBoolean | does_not=own_decision
 */
export function isRectOccludedByModal(
  target: RectLike,
  modals: readonly RectLike[],
): boolean {
  if (modals.length === 0) return false;
  const cx = (target.left + target.right) / 2;
  const cy = (target.top + target.bottom) / 2;
  return modals.some((m) => cx >= m.left && cx <= m.right && cy >= m.top && cy <= m.bottom);
}

const MODAL_SELECTOR = '[role="dialog"], .modal, [data-modal-open="true"]';
const SPOTLIGHT_MAX_IDLE_MS = 15_000;

const MASK_SHADOW = "0 0 0 9999px rgba(15, 23, 42, 0.38)";

/**
 * @GOV
 * codes:    BR-SYS-DATA-013-RB-SYS-SYS-UI-BRIDGE-010
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-013
 * boundary: in=SpotlightOverlayProps | out=SpotlightOverlaySurface | does_not=own_db_truth
 */
export function UiSpotlightOverlay() {
  const { toast, spotlight } = useSyncExternalStore(
    subscribeUiFeedback,
    getUiFeedbackSnapshot,
  );
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [occluded, setOccluded] = useState(false);

  useEffect(() => {
    if (!spotlight || typeof document === "undefined") {
      setRect(null);
      setOccluded(false);
      return;
    }
    const update = () => {
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(spotlight.targetId)
          : spotlight.targetId.replace(/"/g, '\\"');
      const el =
        document.querySelector(`[data-ui-target="${escaped}"]`) ??
        document.querySelector(`[data-block-id="${escaped}"]`);
      if (!el) {
        setRect(null);
        setOccluded(false);
        return;
      }
      const next = el.getBoundingClientRect();
      setRect(next);
      const modalRects = Array.from(document.querySelectorAll(MODAL_SELECTOR))
        .map((node) => node.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      setOccluded(isRectOccludedByModal(next, modalRects));
    };
    update();
    // 平滑滚屏期间（约 700ms）通过 rAF 连续追踪目标块坐标，确保固定浮层框紧贴正文块不偏移
    let rafId = 0;
    const startedAt = performance.now();
    const trackDuringScroll = () => {
      update();
      if (performance.now() - startedAt < 700) {
        rafId = window.requestAnimationFrame(trackDuringScroll);
      }
    };
    rafId = window.requestAnimationFrame(trackDuringScroll);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [spotlight]);

  // Esc 关闭：用户随时可退出导览，不阻断键盘操作。
  useEffect(() => {
    if (!spotlight || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        dismissUiSpotlight();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [spotlight]);

  // 兜底自动消失：即使调用方未指定 autoDismissMs，导览也不得长期驻留。
  useEffect(() => {
    if (!spotlight) return;
    const timer = window.setTimeout(() => dismissUiSpotlight(), SPOTLIGHT_MAX_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [spotlight]);

  if (!toast && !spotlight) return null;

  const stepText =
    spotlight?.stepIndex && spotlight?.stepTotal
      ? `第 ${spotlight.stepIndex}/${spotlight.stepTotal} 步`
      : "";
  const hintText = occluded ? "目标被弹窗遮挡，请先关闭弹窗" : spotlight?.hint ?? "";

  return (
    <>
      {toast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="ui-agent-toast"
          style={{
            position: "fixed",
            top: 44,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 9500,
            background: "var(--bg-elevated, #1e2430)",
            color: "var(--fg-primary, #f4f6fa)",
            border: "1px solid var(--border-subtle, rgba(255,255,255,0.14))",
            borderRadius: 999,
            padding: "6px 14px",
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            gap: 8,
            boxShadow: "0 6px 20px rgba(0,0,0,0.2)",
          }}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={dismissUiAgentToast}
            aria-label="关闭提示"
            style={{
              border: "none",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              opacity: 0.7,
              fontSize: 12,
              padding: 0,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {spotlight && rect && (
        <div
          data-testid="ui-agent-spotlight"
          className="ui-spotlight-frame"
          style={{
            position: "fixed",
            left: rect.left - 4,
            top: rect.top - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            borderRadius: 8,
            border: "2.5px solid var(--accent, #2563eb)",
            // 四边镂空暗化：外扩阴影只压暗目标之外区域，`pointerEvents: none` 不阻断用户点击。
            boxShadow: occluded ? "none" : MASK_SHADOW,
            pointerEvents: "none",
            zIndex: occluded ? 9300 : 9400,
          }}
        >
          <div
            style={{
              position: "absolute",
              ...(typeof window !== "undefined" && rect.bottom + 42 > window.innerHeight
                ? { bottom: "calc(100% + 6px)" }
                : { top: "calc(100% + 6px)" }),
              left: 0,
              pointerEvents: "auto",
              background: occluded ? "var(--warning, #b45309)" : "var(--accent, #2563eb)",
              color: "#ffffff",
              borderRadius: 6,
              padding: "4px 10px",
              fontSize: 12,
              whiteSpace: "nowrap",
              display: "flex",
              alignItems: "center",
              gap: 8,
              boxShadow: "0 4px 12px rgba(0,0,0,0.2)",
            }}
          >
            {stepText && <span data-testid="ui-agent-spotlight-step">{stepText}</span>}
            <span>{spotlight.label}</span>
            {hintText && (
              <span data-testid="ui-agent-spotlight-hint" style={{ opacity: 0.85 }}>
                {hintText}
              </span>
            )}
            <button
              type="button"
              onClick={dismissUiSpotlight}
              aria-label="关闭导览（Esc）"
              style={{
                border: "none",
                background: "transparent",
                color: "#ffffff",
                cursor: "pointer",
                fontSize: 12,
                padding: 0,
              }}
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </>
  );
}
