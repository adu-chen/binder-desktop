/**
 * UI Phase 2 · 通用焦点陷阱（Focus Trap）。
 *
 * 只操作 DOM 焦点，不持有业务状态：
 * - Tab / Shift+Tab 在容器内循环；
 * - 打开时落焦到 initialFocus（缺省为第一个可聚焦元素，再退容器本身）；
 * - 关闭时归还到打开前的 previousActiveElement；
 * - 支持嵌套弹窗栈：只有栈顶容器处理 Tab，内层关闭后焦点落回外层。
 */

import { useEffect, type RefObject } from "react";

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "object",
  "embed",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export interface FocusTrapOptions {
  /** 打开时优先落焦的元素；缺省为容器内第一个可聚焦元素。 */
  initialFocus?: HTMLElement | null;
  /** 关闭时是否归还焦点，默认 true。 */
  returnFocus?: boolean;
}

interface TrapEntry {
  container: HTMLElement;
  previous: HTMLElement | null;
  returnFocus: boolean;
}

const trapStack: TrapEntry[] = [];
let keydownBound = false;

function currentTrap(): TrapEntry | null {
  return trapStack.length > 0 ? trapStack[trapStack.length - 1] : null;
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-011-QUERY-SYS-SYS-UI-BRIDGE-021
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-011
 * boundary: in=ContainerElement | out=FocusableElementList | does_not=own_db_truth
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.hidden) return false;
    if (el.closest("[inert]")) return false;
    return true;
  });
}

function focusInside(container: HTMLElement, element?: HTMLElement | null): void {
  const target = element ?? getFocusableElements(container)[0] ?? container;
  // 容器本身必须可聚焦；Dialog 会给 panel 加 tabIndex=-1。
  target.focus();
}

function onDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== "Tab") return;
  const trap = currentTrap();
  if (!trap) return;

  const focusables = getFocusableElements(trap.container);
  if (focusables.length === 0) {
    event.preventDefault();
    trap.container.focus();
    return;
  }

  const active = document.activeElement as HTMLElement | null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!active || !trap.container.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function bindKeydown(): void {
  if (keydownBound) return;
  document.addEventListener("keydown", onDocumentKeyDown, true);
  keydownBound = true;
}

function unbindKeydown(): void {
  if (!keydownBound) return;
  document.removeEventListener("keydown", onDocumentKeyDown, true);
  keydownBound = false;
}

/**
 * 激活一个焦点陷阱，返回释放函数。
 * 同一容器重复激活会先释放上一次，避免 React effect 重入造成重复栈。
 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-011-EFFECT-SYS-SYS-UI-BRIDGE-042
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-011
 * boundary: in=FocusTrapOptions | out=FocusTrapHandle | effect=memory | does_not=own_db_truth
 */
export function createFocusTrap(container: HTMLElement, options: FocusTrapOptions = {}): () => void {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // 重入保护：相同容器已在栈中时，先移除旧条目，避免重复。
  for (let i = trapStack.length - 1; i >= 0; i -= 1) {
    if (trapStack[i].container === container) trapStack.splice(i, 1);
  }
  const entry: TrapEntry = {
    container,
    previous,
    returnFocus: options.returnFocus !== false,
  };
  trapStack.push(entry);
  bindKeydown();

  // effect 运行时 panel 已挂载，同步落焦，避免测试/用户看到一帧“焦点还在背景”。
  if (currentTrap() === entry) focusInside(container, options.initialFocus);

  return () => {
    const index = trapStack.indexOf(entry);
    if (index === -1) return;
    trapStack.splice(index, 1);
    if (trapStack.length === 0) unbindKeydown();

    if (!entry.returnFocus) return;
    const top = currentTrap();
    if (top) {
      // 内层关闭：若原焦点还在外层容器内则还原，否则回到外层第一个可聚焦元素。
      const target = entry.previous && top.container.contains(entry.previous)
        ? entry.previous
        : getFocusableElements(top.container)[0] ?? top.container;
      target.focus();
      return;
    }
    if (entry.previous && entry.previous.isConnected) entry.previous.focus();
  };
}


/**
 * React 便捷 hook：组件已挂载但未使用 ui/Dialog 时，给既有 modal 面板补 Focus Trap。
 * `active` 为 false 时不激活；关闭/卸载时自动归还焦点。
 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-011-RB-SYS-SYS-UI-BRIDGE-021
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-011
 * boundary: in=FocusTrapHookOptions | out=FocusTrapRef | does_not=own_db_truth
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  options: FocusTrapOptions = {},
): void {
  const { initialFocus, returnFocus } = options;
  useEffect(() => {
    if (!active || !ref.current) return;
    return createFocusTrap(ref.current, { initialFocus, returnFocus });
  }, [active, ref, initialFocus, returnFocus]);
}
