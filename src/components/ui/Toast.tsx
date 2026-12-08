import { useEffect, type ReactNode } from "react";

export type ToastTone = "info" | "success" | "warn" | "error";

export interface ToastProps {
  open: boolean;
  message: ReactNode;
  tone?: ToastTone;
  onDismiss?: () => void;
  /** 毫秒；未提供或 <=0 时不自动消失。 */
  duration?: number;
  action?: ReactNode;
  className?: string;
}

/** UI Phase 2 · 轻提示：语义 token 着色，role=status/alert + aria-live。 */
export function Toast({
  open,
  message,
  tone = "info",
  onDismiss,
  duration = 0,
  action,
  className = "",
}: ToastProps) {
  useEffect(() => {
    if (!open || !onDismiss || !Number.isFinite(duration) || duration <= 0) return;
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [open, onDismiss, duration]);

  if (!open) return null;
  const assertive = tone === "error";
  return (
    <div
      className={`ui-toast ui-toast--${tone}${className ? ` ${className}` : ""}`}
      role={assertive ? "alert" : "status"}
      aria-live={assertive ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <span className="ui-toast__message">{message}</span>
      {action ? <span className="ui-toast__action">{action}</span> : null}
      {onDismiss ? (
        <button type="button" className="ui-toast__close" aria-label="关闭提示" onClick={onDismiss}>×</button>
      ) : null}
    </div>
  );
}
