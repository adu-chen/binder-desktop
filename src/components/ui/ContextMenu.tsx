import { useEffect, useMemo, useRef, useState } from "react";
import { resolveSurfaceMenu, type CommandContext, type MenuSurfaceId } from "../../services/commandRegistry";

export interface ContextMenuItem {
  type: "item";
  id: string;
  label: string;
  shortcut?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  submenu?: readonly ContextMenuEntry[];
  onSelect?: () => void;
}

export interface ContextMenuSeparator {
  type: "separator";
  id: string;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

export interface ContextMenuClassNames {
  backdrop?: string;
  menu?: string;
  item?: string;
  itemDanger?: string;
  separator?: string;
}

export interface ContextMenuProps {
  items: readonly ContextMenuEntry[];
  x: number;
  y: number;
  onClose: () => void;
  ariaLabel?: string;
  /** 为 true 时在 mousedown 即触发选择，避免编辑器选区因焦点切换丢失（shell 兼容模式）。 */
  selectOnMouseDown?: boolean;
  classNames?: ContextMenuClassNames;
}

const VIEWPORT_MARGIN = 8;

/**
 * 四边翻转 + 视口钳制：优先贴近锚点展开，溢出右/下边时向相反方向翻转再钳制。
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-102
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=AnchorAndViewportRect | out=ClampedFlippedMenuCoords | does_not=mutate_dom_or_store | consumer=BR-SYS-DATA-017
 */
export function computeMenuPosition(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - menuWidth - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - menuHeight - VIEWPORT_MARGIN);

  let left = anchorX;
  if (menuWidth > 0 && anchorX + menuWidth + VIEWPORT_MARGIN > viewportWidth) {
    left = anchorX - menuWidth;
  }
  let top = anchorY;
  if (menuHeight > 0 && anchorY + menuHeight + VIEWPORT_MARGIN > viewportHeight) {
    top = anchorY - menuHeight;
  }

  return {
    left: Math.min(Math.max(left, VIEWPORT_MARGIN), maxLeft),
    top: Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop),
  };
}

/** UI Phase 2 + SYS-IC-01 · 统一右键菜单原语：
 *  role=menu、方向键/Home/End/→/←/Enter/Space/Esc/Tab、四边翻转、焦点归还、快捷键列、勾选态、一级子菜单。 */
export function ContextMenu({
  items,
  x,
  y,
  onClose,
  ariaLabel = "上下文菜单",
  selectOnMouseDown = false,
  classNames,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const didSelectRef = useRef(false);
  const [pos, setPos] = useState({ left: x, top: y });
  const [cursor, setCursor] = useState(0);
  const [openSubmenuIndex, setOpenSubmenuIndex] = useState<number | null>(null);
  const [subCursor, setSubCursor] = useState(0);
  const [subPos, setSubPos] = useState({ left: x + 160, top: y });

  const backdropCls = classNames?.backdrop ?? "ui-menu-backdrop";
  const menuCls = classNames?.menu ?? "ui-menu";
  const itemCls = classNames?.item ?? "ui-menu__item";
  const itemDangerCls = classNames?.itemDanger ?? "is-danger";
  const separatorCls = classNames?.separator ?? "ui-menu__separator";

  const enabled = useMemo(
    () =>
      items
        .map((item, index) => (item.type === "item" && !item.disabled ? index : -1))
        .filter((index) => index >= 0),
    [items],
  );

  const hasAnyChecked = useMemo(
    () => items.some((item) => item.type === "item" && typeof item.checked === "boolean"),
    [items],
  );

  const openSubmenuEntry = useMemo(() => {
    if (openSubmenuIndex === null) return null;
    const item = items[openSubmenuIndex];
    if (item?.type === "item" && item.submenu && item.submenu.length > 0 && !item.disabled) {
      return item;
    }
    return null;
  }, [items, openSubmenuIndex]);

  const subEnabled = useMemo(() => {
    if (!openSubmenuEntry?.submenu) return [];
    return openSubmenuEntry.submenu
      .map((entry, idx) => (entry.type === "item" && !entry.disabled ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [openSubmenuEntry]);

  const focusItem = (navIndex: number) => {
    menuRef.current?.querySelector<HTMLElement>(`[data-ui-menu-index="${navIndex}"]`)?.focus();
  };

  const focusSubItem = (navIndex: number) => {
    subMenuRef.current?.querySelector<HTMLElement>(`[data-ui-submenu-index="${navIndex}"]`)?.focus();
  };

  useEffect(() => {
    didSelectRef.current = false;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    setPos(
      computeMenuPosition(x, y, rect.width, rect.height, window.innerWidth, window.innerHeight),
    );
    setOpenSubmenuIndex(null);
    menu.focus();
    return () => {
      // 若用户通过选择菜单项触发了动作（如打开内联重命名输入框/弹窗），不抢回焦点，避免触发新输入框 onBlur。
      if (didSelectRef.current) return;
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
    };
    // x/y 变化视为重新打开；只在打开时定位一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y]);

  // 视口尺寸变化或页面/外层容器滚动时自动收起，避免浮层悬空漂移；菜单内部自身滚动不误关。
  useEffect(() => {
    const handleResize = () => onClose();
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node) {
        if (menuRef.current?.contains(target) || subMenuRef.current?.contains(target)) {
          return;
        }
      }
      onClose();
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  useEffect(() => {
    if (openSubmenuIndex === null || !openSubmenuEntry) return;
    const parentMenu = menuRef.current;
    const subMenu = subMenuRef.current;
    if (!parentMenu) return;
    const parentRect = parentMenu.getBoundingClientRect();
    const triggerEl = parentMenu.querySelector<HTMLElement>(`[data-ui-item-raw-index="${openSubmenuIndex}"]`);
    const triggerRect = triggerEl?.getBoundingClientRect() ?? parentRect;
    const subRect = subMenu?.getBoundingClientRect();
    const subW = subRect?.width || 160;
    const subH = subRect?.height || 120;

    let left = parentRect.right - 2;
    if (left + subW + VIEWPORT_MARGIN > window.innerWidth) {
      left = Math.max(VIEWPORT_MARGIN, parentRect.left - subW + 2);
    }
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - subH - VIEWPORT_MARGIN);
    const top = Math.min(Math.max(triggerRect.top - 4, VIEWPORT_MARGIN), maxTop);
    setSubPos({ left, top });
  }, [openSubmenuIndex, openSubmenuEntry]);

  const openSubmenuAt = (rawIndex: number, focusFirst: boolean) => {
    const item = items[rawIndex];
    if (item?.type !== "item" || item.disabled || !item.submenu || item.submenu.length === 0) {
      return;
    }
    setOpenSubmenuIndex(rawIndex);
    setSubCursor(0);
    if (focusFirst) {
      queueMicrotask(() => {
        focusSubItem(0);
      });
    }
  };

  const select = (rawIndex: number) => {
    const item = items[rawIndex];
    if (item?.type !== "item" || item.disabled) return;
    if (item.submenu && item.submenu.length > 0) {
      openSubmenuAt(rawIndex, true);
      return;
    }
    didSelectRef.current = true;
    onClose();
    item.onSelect?.();
  };

  const selectSub = (rawSubIndex: number) => {
    const subItems = openSubmenuEntry?.submenu;
    const item = subItems?.[rawSubIndex];
    if (item?.type !== "item" || item.disabled) return;
    didSelectRef.current = true;
    onClose();
    item.onSelect?.();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose();
      return;
    }
    if (enabled.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (cursor + 1) % enabled.length;
      setCursor(next);
      setOpenSubmenuIndex(null);
      focusItem(next);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = (cursor - 1 + enabled.length) % enabled.length;
      setCursor(prev);
      setOpenSubmenuIndex(null);
      focusItem(prev);
    } else if (event.key === "Home") {
      event.preventDefault();
      setCursor(0);
      setOpenSubmenuIndex(null);
      focusItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = enabled.length - 1;
      setCursor(last);
      setOpenSubmenuIndex(null);
      focusItem(last);
    } else if (event.key === "ArrowRight") {
      const rawIdx = enabled[cursor];
      const item = rawIdx !== undefined ? items[rawIdx] : undefined;
      if (item?.type === "item" && item.submenu && item.submenu.length > 0) {
        event.preventDefault();
        openSubmenuAt(rawIdx, true);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (enabled[cursor] !== undefined) {
        select(enabled[cursor]);
      }
    }
  };

  const onSubKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      const parentNavIdx = openSubmenuIndex !== null ? enabled.indexOf(openSubmenuIndex) : -1;
      setOpenSubmenuIndex(null);
      if (parentNavIdx >= 0) {
        focusItem(parentNavIdx);
      } else {
        menuRef.current?.focus();
      }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      onClose();
      return;
    }
    if (subEnabled.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (subCursor + 1) % subEnabled.length;
      setSubCursor(next);
      focusSubItem(next);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = (subCursor - 1 + subEnabled.length) % subEnabled.length;
      setSubCursor(prev);
      focusSubItem(prev);
    } else if (event.key === "Home") {
      event.preventDefault();
      setSubCursor(0);
      focusSubItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = subEnabled.length - 1;
      setSubCursor(last);
      focusSubItem(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (subEnabled[subCursor] !== undefined) {
        selectSub(subEnabled[subCursor]);
      }
    }
  };

  return (
    <>
      <div
        className={backdropCls}
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          const clientX = event.clientX;
          const clientY = event.clientY;
          const backdropEl = event.currentTarget;
          const prevPointerEvents = backdropEl.style.pointerEvents;
          backdropEl.style.pointerEvents = "none";
          const underlying =
            typeof document.elementFromPoint === "function"
              ? document.elementFromPoint(clientX, clientY)
              : null;
          backdropEl.style.pointerEvents = prevPointerEvents;
          onClose();
          if (
            underlying &&
            underlying !== backdropEl &&
            !menuRef.current?.contains(underlying) &&
            !subMenuRef.current?.contains(underlying)
          ) {
            queueMicrotask(() => {
              if (underlying.isConnected) {
                underlying.dispatchEvent(
                  new MouseEvent("contextmenu", {
                    bubbles: true,
                    cancelable: true,
                    clientX,
                    clientY,
                    button: 2,
                  }),
                );
              }
            });
          }
        }}
      />
      <div
        ref={menuRef}
        className={menuCls}
        role="menu"
        aria-label={ariaLabel}
        tabIndex={-1}
        style={{ left: pos.left, top: pos.top }}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {items.map((item, rawIndex) => {
          if (item.type === "separator") {
            return <div key={item.id} className={separatorCls} role="separator" />;
          }
          const navIndex = enabled.indexOf(rawIndex);
          const hasSubmenu = Boolean(item.submenu && item.submenu.length > 0);
          const isSubOpen = openSubmenuIndex === rawIndex;
          const role = typeof item.checked === "boolean" ? "menuitemcheckbox" : "menuitem";
          const hasRichLayout =
            hasAnyChecked || Boolean(item.shortcut) || hasSubmenu;

          return (
            <button
              key={item.id}
              type="button"
              className={`${itemCls}${item.danger ? ` ${itemDangerCls}` : ""}${hasRichLayout ? " has-meta" : ""}${isSubOpen ? " is-submenu-open" : ""}`}
              role={role}
              aria-checked={typeof item.checked === "boolean" ? item.checked : undefined}
              aria-haspopup={hasSubmenu ? "menu" : undefined}
              aria-expanded={hasSubmenu ? isSubOpen : undefined}
              disabled={item.disabled}
              aria-disabled={item.disabled || undefined}
              data-ui-menu-index={item.disabled ? undefined : navIndex}
              data-ui-item-raw-index={rawIndex}
              onMouseEnter={() => {
                if (!item.disabled && hasSubmenu) {
                  openSubmenuAt(rawIndex, false);
                } else {
                  setOpenSubmenuIndex(null);
                }
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                if (selectOnMouseDown && !item.disabled) {
                  select(rawIndex);
                }
              }}
              onClick={() => {
                if (!selectOnMouseDown) {
                  select(rawIndex);
                }
              }}
              onFocus={() => {
                if (!item.disabled) setCursor(navIndex);
              }}
            >
              {hasRichLayout ? (
                <>
                  {hasAnyChecked && (
                    <span className="ui-menu__check" aria-hidden="true">
                      {item.checked ? "✓" : ""}
                    </span>
                  )}
                  <span className="ui-menu__label">{item.label}</span>
                  {item.shortcut && !hasSubmenu && (
                    <span className="ui-menu__shortcut" aria-hidden="true">
                      {item.shortcut}
                    </span>
                  )}
                  {hasSubmenu && (
                    <span className="ui-menu__arrow" aria-hidden="true">
                      ▸
                    </span>
                  )}
                </>
              ) : (
                item.label
              )}
            </button>
          );
        })}
      </div>

      {openSubmenuEntry?.submenu && (
        <div
          ref={subMenuRef}
          className={`${menuCls} ui-menu--submenu`}
          role="menu"
          aria-label={openSubmenuEntry.label}
          tabIndex={-1}
          style={{ left: subPos.left, top: subPos.top }}
          onKeyDown={onSubKeyDown}
          onContextMenu={(event) => event.preventDefault()}
        >
          {openSubmenuEntry.submenu.map((subItem, subRawIndex) => {
            if (subItem.type === "separator") {
              return <div key={subItem.id} className={separatorCls} role="separator" />;
            }
            const subNavIdx = subEnabled.indexOf(subRawIndex);
            const subRole = typeof subItem.checked === "boolean" ? "menuitemcheckbox" : "menuitem";
            return (
              <button
                key={subItem.id}
                type="button"
                className={`${itemCls}${subItem.danger ? ` ${itemDangerCls}` : ""} has-meta`}
                role={subRole}
                aria-checked={typeof subItem.checked === "boolean" ? subItem.checked : undefined}
                disabled={subItem.disabled}
                aria-disabled={subItem.disabled || undefined}
                data-ui-submenu-index={subItem.disabled ? undefined : subNavIdx}
                onMouseDown={(event) => {
                  event.preventDefault();
                  if (selectOnMouseDown && !subItem.disabled) {
                    selectSub(subRawIndex);
                  }
                }}
                onClick={() => {
                  if (!selectOnMouseDown) {
                    selectSub(subRawIndex);
                  }
                }}
                onFocus={() => {
                  if (!subItem.disabled) setSubCursor(subNavIdx);
                }}
              >
                <span className="ui-menu__label">{subItem.label}</span>
                {subItem.shortcut && (
                  <span className="ui-menu__shortcut" aria-hidden="true">
                    {subItem.shortcut}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

export interface SurfaceContextMenuProps {
  surface: MenuSurfaceId;
  context?: CommandContext;
  x: number;
  y: number;
  onClose: () => void;
  ariaLabel?: string;
  selectOnMouseDown?: boolean;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-103
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=SurfaceContextMenuProps | out=ResolvedContextMenuViewOrNull | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
/** 自动汇聚某业务面在 CommandRegistry 上声明的所有右键命令；空菜单时不渲染。 */
export function SurfaceContextMenu({
  surface,
  context,
  x,
  y,
  onClose,
  ariaLabel,
  selectOnMouseDown = true,
}: SurfaceContextMenuProps) {
  const items = useMemo(() => resolveSurfaceMenu(surface, context), [surface, context]);
  if (items.length === 0) return null;
  return (
    <ContextMenu
      items={items}
      x={x}
      y={y}
      onClose={onClose}
      ariaLabel={ariaLabel}
      selectOnMouseDown={selectOnMouseDown}
    />
  );
}
