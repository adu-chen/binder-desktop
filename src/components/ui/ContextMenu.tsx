import { useEffect, useMemo, useRef, useState } from "react";

export interface ContextMenuItem {
  type: "item";
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuSeparator {
  type: "separator";
  id: string;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

export interface ContextMenuProps {
  items: readonly ContextMenuEntry[];
  x: number;
  y: number;
  onClose: () => void;
  ariaLabel?: string;
}

const VIEWPORT_MARGIN = 8;

/** UI Phase 2 · 统一菜单：role=menu、方向键/Home/End/Enter/Space/Esc、视口钳制、焦点归还。 */
export function ContextMenu({ items, x, y, onClose, ariaLabel = "上下文菜单" }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [cursor, setCursor] = useState(0);

  const enabled = useMemo(
    () => items.map((item, index) => (item.type === "item" && !item.disabled ? index : -1)).filter((index) => index >= 0),
    [items],
  );

  const focusItem = (index: number) => {
    menuRef.current?.querySelector<HTMLElement>(`[data-ui-menu-index="${index}"]`)?.focus();
  };

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    setPos({
      left: Math.min(Math.max(x, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerWidth - rect.width - VIEWPORT_MARGIN)),
      top: Math.min(Math.max(y, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerHeight - rect.height - VIEWPORT_MARGIN)),
    });
    menu.focus();
    return () => {
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
    };
    // x/y 变化视为重新打开；只在打开时钳制一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y]);

  const select = (index: number) => {
    const item = items[index];
    if (item?.type !== "item" || item.disabled) return;
    onClose();
    item.onSelect();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      onClose();
      return;
    }
    if (enabled.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (cursor + 1) % enabled.length;
      setCursor(next);
      focusItem(next);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = (cursor - 1 + enabled.length) % enabled.length;
      setCursor(prev);
      focusItem(prev);
    } else if (event.key === "Home") {
      event.preventDefault();
      setCursor(0);
      focusItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setCursor(enabled.length - 1);
      focusItem(enabled.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(enabled[cursor]);
    }
  };

  return (
    <>
      <div className="ui-menu-backdrop" onClick={onClose} onContextMenu={(event) => { event.preventDefault(); onClose(); }} />
      <div
        ref={menuRef}
        className="ui-menu"
        role="menu"
        aria-label={ariaLabel}
        tabIndex={-1}
        style={{ left: pos.left, top: pos.top }}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {items.map((item) => {
          if (item.type === "separator") {
            return <div key={item.id} className="ui-menu__separator" role="separator" />;
          }
          const navIndex = enabled.indexOf(items.indexOf(item));
          return (
            <button
              key={item.id}
              type="button"
              className={`ui-menu__item${item.danger ? " is-danger" : ""}`}
              role="menuitem"
              disabled={item.disabled}
              aria-disabled={item.disabled || undefined}
              data-ui-menu-index={item.disabled ? undefined : navIndex}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(items.indexOf(item))}
              onFocus={() => { if (!item.disabled) setCursor(navIndex); }}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </>
  );
}
