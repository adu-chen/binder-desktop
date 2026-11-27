/**
 * PI-AVW-05 · 用户交互锁（反"幽灵操控"与焦点保护）
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）：
 * 在用户正在键入、按下指针或拖拽的活跃窗口期内，保护当前输入焦点不被 Agent UI 命令抢占。
 */

const DEFAULT_GRACE_MS = 600;

let pointerDown = false;
let lastInteractionAt = 0;
let listenersAttached = false;

function onKeyDown(): void {
  lastInteractionAt = Date.now();
}

function onPointerDown(): void {
  pointerDown = true;
  lastInteractionAt = Date.now();
}

function onPointerUp(): void {
  pointerDown = false;
  lastInteractionAt = Date.now();
}

/** 启动全局轻量用户交互监听（幂等）。 */
export function startUserInteractionLock(): void {
  if (listenersAttached || typeof window === "undefined") return;
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerUp, true);
  listenersAttached = true;
}

/** 停止全局用户交互监听并重置状态。 */
export function stopUserInteractionLock(): void {
  if (listenersAttached && typeof window !== "undefined") {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerUp, true);
  }
  listenersAttached = false;
  pointerDown = false;
  lastInteractionAt = 0;
}

/** 显式标记一次用户交互（供单测或自定义拖拽控件调用）。 */
export function markUserInteraction(now: number = Date.now(), isPointerDown?: boolean): void {
  lastInteractionAt = now;
  if (typeof isPointerDown === "boolean") {
    pointerDown = isPointerDown;
  }
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-002-GUARD-SYS-SYS-UI-BRIDGE-009
 * type:     GUARD
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-002
 * term_ref: TERM-SYS-003
 * boundary: in=CurrentTimestampAndGraceWindowMs | out=Boolean(trueWhenUserActivelyTypingOrDragging) | does_not=block_user_input_or_mutate_business_state
 */
export function isUserInteracting(
  now: number = Date.now(),
  graceMs: number = DEFAULT_GRACE_MS,
): boolean {
  if (pointerDown) return true;
  if (lastInteractionAt <= 0) return false;
  return now - lastInteractionAt < graceMs;
}
