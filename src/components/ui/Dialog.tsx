import {
  useEffect,
  useId,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { createFocusTrap } from "./focusTrap";
import { isImeComposing } from "../../services/commandRegistry";

export interface DialogProps {
  open?: boolean;
  onClose: () => void;
  children: ReactNode;
  /** 可见标题；未提供 labelledBy/ariaLabel 时用它生成 aria-labelledby。 */
  title?: ReactNode;
  /** 可见描述；未提供 describedBy 时用它生成 aria-describedby。 */
  description?: ReactNode;
  ariaLabel?: string;
  labelledBy?: string;
  describedBy?: string;
  busy?: boolean;
  closeOnBackdrop?: boolean;
  overlayClassName?: string;
  panelClassName?: string;
  overlayStyle?: CSSProperties;
  panelStyle?: CSSProperties;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocus?: boolean;
  portal?: boolean;
  testId?: string;
}

/**
 * UI Phase 2 · 统一模态对话框。
 * 只负责壳层行为：遮罩、双主题表面、role/aria、focus trap、Esc、焦点归还。
 * 业务内容与既有 class 通过 children / panelClassName / overlayClassName 原样保留。
 */
export function Dialog({
  open = true,
  onClose,
  children,
  title,
  description,
  ariaLabel,
  labelledBy,
  describedBy,
  busy = false,
  closeOnBackdrop = true,
  overlayClassName = "",
  panelClassName = "",
  overlayStyle,
  panelStyle,
  initialFocusRef,
  returnFocus = true,
  portal = false,
  testId,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const titleId = labelledBy ?? (title ? `ui-dialog-title-${autoId}` : undefined);
  const descId = describedBy ?? (description ? `ui-dialog-desc-${autoId}` : undefined);
  const resolvedAriaLabel = ariaLabel ?? (labelledBy || title ? undefined : "对话框");

  useEffect(() => {
    if (!open || !panelRef.current) return;
    return createFocusTrap(panelRef.current, {
      initialFocus: initialFocusRef?.current ?? null,
      returnFocus,
    });
  }, [open, initialFocusRef, returnFocus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event) || event.key !== "Escape" || busy) return;
      // 嵌套弹窗：只有焦点所在的那层响应 Esc，避免同时关闭父子。
      if (!panelRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, busy, onClose]);

  if (!open) return null;

  const overlay = (
    <div
      className={`ui-dialog-overlay${overlayClassName ? ` ${overlayClassName}` : ""}`}
      style={overlayStyle}
      onMouseDown={(event) => {
        if (busy || !closeOnBackdrop) return;
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`ui-dialog${panelClassName ? ` ${panelClassName}` : ""}`}
        style={panelStyle}
        role="dialog"
        aria-modal="true"
        aria-label={resolvedAriaLabel}
        aria-labelledby={labelledBy ?? titleId}
        aria-describedby={describedBy ?? descId}
        aria-busy={busy || undefined}
        tabIndex={-1}
        data-testid={testId}
      >
        {title ? <div className="ui-dialog__title" id={titleId}>{title}</div> : null}
        {description ? <div className="ui-dialog__desc" id={descId}>{description}</div> : null}
        {children}
      </div>
    </div>
  );

  return portal && typeof document !== "undefined" ? createPortal(overlay, document.body) : overlay;
}
