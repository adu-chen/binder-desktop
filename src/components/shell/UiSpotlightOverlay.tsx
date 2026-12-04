/**
 * PI-AVW-06 · Agent 轻提示与 Spotlight 高亮导览浮层
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）：
 * - 对所有可见 UI 命令展示克制的轻提示条（反"幽灵操控"）；
 * - 对 `data-ui-target` 控件渲染非阻断式高亮导览框与一键关闭入口。
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  dismissUiAgentToast,
  dismissUiSpotlight,
  getUiFeedbackSnapshot,
  subscribeUiFeedback,
} from "../../services/uiCommandRegistry";

export function UiSpotlightOverlay() {
  const { toast, spotlight } = useSyncExternalStore(
    subscribeUiFeedback,
    getUiFeedbackSnapshot,
  );
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!spotlight || typeof document === "undefined") {
      setRect(null);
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
      setRect(el ? el.getBoundingClientRect() : null);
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

  if (!toast && !spotlight) return null;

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
            background: "rgba(194, 74, 42, 0.10)",
            boxShadow: "0 0 0 5px rgba(194, 74, 42, 0.24)",
            pointerEvents: "none",
            zIndex: 9400,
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
              background: "var(--accent, #2563eb)",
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
            <span>{spotlight.label}</span>
            <button
              type="button"
              onClick={dismissUiSpotlight}
              aria-label="关闭导览"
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
