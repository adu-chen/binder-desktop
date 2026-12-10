import {
  ContextMenu as UiContextMenu,
  type ContextMenuEntry,
  type ContextMenuItem,
  type ContextMenuSeparator,
} from "../ui/ContextMenu";

/**
 * Binder 统一上下文菜单（SYS-IC-01 兼容壳层）。
 * 底层完全委托给 `components/ui/ContextMenu`（键盘导航、四边翻转、子菜单、快捷键列、焦点归还），
 * 保留既有 `.ctx-menu*` 样式类名与 mousedown 触发语义，供既有业务面零破坏过渡。
 */

export type ContextMenuItemDef = ContextMenuItem;
export type ContextMenuSeparatorDef = ContextMenuSeparator;
export type ContextMenuDef = ContextMenuEntry;

interface ContextMenuProps {
  items: ContextMenuDef[];
  x: number;
  y: number;
  onClose: () => void;
  ariaLabel?: string;
}

const SHELL_MENU_CLASSES = {
  backdrop: "ctx-menu-backdrop",
  menu: "ctx-menu",
  item: "ctx-menu-item",
  itemDanger: "ctx-menu-del",
  separator: "ctx-menu-sep",
} as const;

export function ContextMenu({ items, x, y, onClose, ariaLabel }: ContextMenuProps) {
  return (
    <UiContextMenu
      items={items}
      x={x}
      y={y}
      onClose={onClose}
      ariaLabel={ariaLabel}
      selectOnMouseDown
      classNames={SHELL_MENU_CLASSES}
    />
  );
}
