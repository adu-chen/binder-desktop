import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { getFocusableElements } from "./focusTrap";
import { isImeComposing } from "../../services/commandRegistry";

export type PopoverPlacement = "bottom-start" | "bottom-end" | "top-start" | "top-end";

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  children: ReactNode;
  placement?: PopoverPlacement;
  ariaLabel?: string;
  role?: "dialog" | "menu" | "listbox";
  className?: string;
  portal?: boolean;
  returnFocus?: boolean;
}

const VIEWPORT_MARGIN = 8;

/** UI Phase 2 · 锚定浮层：视口钳制 + Esc/外点关闭 + 打开落焦/关闭归还。 */
export function Popover({
  open,
  onClose,
  anchorRef,
  children,
  placement = "bottom-start",
  ariaLabel,
  role = "dialog",
  className = "",
  portal = false,
  returnFocus = true,
}: PopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;
    const a = anchor.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const spaceBelow = window.innerHeight - a.bottom;
    const placeAbove = (placement === "top-start" || placement === "top-end") && a.top > p.height + VIEWPORT_MARGIN
      || spaceBelow < p.height + VIEWPORT_MARGIN && a.top > p.height + VIEWPORT_MARGIN;
    let left = placement === "bottom-end" || placement === "top-end" ? a.right - p.width : a.left;
    let top = placeAbove ? a.top - p.height - 4 : a.bottom + 4;
    left = Math.min(Math.max(left, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerWidth - p.width - VIEWPORT_MARGIN));
    top = Math.min(Math.max(top, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerHeight - p.height - VIEWPORT_MARGIN));
    setPos({ top, left });
  }, [open, anchorRef, placement]);

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) {
      const target = getFocusableElements(panel)[0] ?? panel;
      target.focus();
    }

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      if (returnFocus && previousFocus.current?.isConnected) previousFocus.current.focus();
    };
  }, [open, onClose, anchorRef, returnFocus]);

  if (!open) return null;
  const panel = (
    <div
      ref={panelRef}
      className={`ui-popover${className ? ` ${className}` : ""}`}
      role={role}
      aria-label={ariaLabel}
      tabIndex={-1}
      style={{ top: pos.top, left: pos.left }}
    >
      {children}
    </div>
  );
  return portal && typeof document !== "undefined" ? createPortal(panel, document.body) : panel;
}
