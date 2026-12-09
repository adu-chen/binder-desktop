/**
 * PI-AVW-05 · 用户交互锁（反"幽灵操控"与焦点保护）
 *
 * 承接 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）：
 * 在用户正在键入、按下指针或拖拽的活跃窗口期内，保护当前输入焦点不被 Agent UI 命令抢占。
 *
 * EMB-1-1（P0-2）加固：
 * 1. **防锁死**：窗口失焦（`blur`）、文档隐藏（`visibilitychange`）与指针连续持有超时
 *    （`POINTER_HOLD_MAX_MS`）三处兜底复位，杜绝拖拽出窗 / Cmd+Tab / 系统弹窗打断后
 *    永久 `deferred_by_user_lock`。
 * 2. **输入感知补全**：中文 IME 组合期（`compositionstart/end`）、`input`/`beforeinput`
 *    与 HTML iframe / Canvas 外部心跳（`touchExternalUserInteraction`）。
 */

import { devTrace } from "./feDevLog";

const DEFAULT_GRACE_MS = 600;
/** 指针按下后允许的最长连续持有时间；超出视为丢失 `pointerup`，强制复位。 */
const POINTER_HOLD_MAX_MS = 15_000;

let pointerDown = false;
let pointerDownAt = 0;
let composing = false;
let lastInteractionAt = 0;
let listenersAttached = false;

function nowMs(): number {
  return Date.now();
}

function noteInteraction(at: number = nowMs()): void {
  lastInteractionAt = at;
}

function settlePointer(reason: string): void {
  if (!pointerDown) return;
  pointerDown = false;
  pointerDownAt = 0;
  devTrace("SYS-UI-BRIDGE", "WARN", "ui_interaction_lock.pointer_released", `pointer reset: ${reason}`);
}

/**
 * 窗口失焦 / 文档隐藏：用户已不在本窗口内交互，连同宽限窗口一起清零，
 * 保证「立即解锁」语义，而不是继续吃 600ms 宽限。
 */
function settleAllTransient(reason: string): void {
  settlePointer(reason);
  composing = false;
  lastInteractionAt = 0;
}

function onKeyDown(): void {
  noteInteraction();
}

function onPointerDown(): void {
  pointerDown = true;
  pointerDownAt = nowMs();
  noteInteraction();
}

function onPointerUp(): void {
  settlePointer("pointerup_or_cancel");
  noteInteraction();
}

function onCompositionStart(): void {
  composing = true;
  noteInteraction();
}

function onCompositionEnd(): void {
  composing = false;
  noteInteraction();
}

function onInput(): void {
  noteInteraction();
}

function onWindowBlur(): void {
  settleAllTransient("window_blur");
}

function onVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    settleAllTransient("document_hidden");
  }
}

/** 启动全局轻量用户交互监听（幂等）。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-034
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-010
 * boundary: in=LockReason | out=InteractionLockHandle | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-010
 */
export function startUserInteractionLock(): void {
  if (listenersAttached || typeof window === "undefined") return;
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerUp, true);
  window.addEventListener("compositionstart", onCompositionStart, true);
  window.addEventListener("compositionend", onCompositionEnd, true);
  window.addEventListener("input", onInput, true);
  window.addEventListener("beforeinput", onInput, true);
  window.addEventListener("blur", onWindowBlur);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  listenersAttached = true;
}

/** 停止全局用户交互监听并重置状态。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-035
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-010
 * boundary: in=LockHandle | out=InteractionLockReleased | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-010
 */
export function stopUserInteractionLock(): void {
  if (listenersAttached && typeof window !== "undefined") {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerUp, true);
    window.removeEventListener("compositionstart", onCompositionStart, true);
    window.removeEventListener("compositionend", onCompositionEnd, true);
    window.removeEventListener("input", onInput, true);
    window.removeEventListener("beforeinput", onInput, true);
    window.removeEventListener("blur", onWindowBlur);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  }
  listenersAttached = false;
  pointerDown = false;
  pointerDownAt = 0;
  composing = false;
  lastInteractionAt = 0;
}

/** 显式标记一次用户交互（供单测或自定义拖拽控件调用）。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-036
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-010
 * boundary: in=NoInput | out=UserInteractionMarked | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-010
 */
export function markUserInteraction(at: number = nowMs(), isPointerDown?: boolean): void {
  lastInteractionAt = at;
  if (typeof isPointerDown === "boolean") {
    pointerDown = isPointerDown;
    pointerDownAt = isPointerDown ? at : 0;
  }
}

/**
 * 外部宿主（HTML 编辑 iframe / XLSX / PPTX Canvas）上报一次真实用户交互心跳。
 * iframe 内事件不会冒泡到父 window，必须由此接口补盲区。
 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-037
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-010
 * boundary: in=ExternalInteractionSource | out=ExternalInteractionTouched | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-010
 */
export function touchExternalUserInteraction(source: string = "external_host"): void {
  noteInteraction();
  devTrace("SYS-UI-BRIDGE", "DEBUG", "ui_interaction_lock.external_beat", `source=${source}`);
}

/** 仅供单测：把锁恢复到初始态。 */
/**
 * @GOV
 * codes:    BR-SYS-STATE-010-EFFECT-SYS-SYS-UI-BRIDGE-038
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-010
 * boundary: in=NoInput | out=InteractionLockReset | effect=memory | does_not=own_db_truth | consumer=BR-SYS-STATE-010
 */
export function resetUserInteractionLockForTest(): void {
  pointerDown = false;
  pointerDownAt = 0;
  composing = false;
  lastInteractionAt = 0;
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-002-GUARD-SYS-SYS-UI-BRIDGE-009
 * type:     GUARD
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-002
 * term_ref: TERM-SYS-003
 * boundary: in=CurrentTimestampAndGraceWindowMs | out=Boolean(trueWhenUserActivelyTypingDraggingComposingOrExternalHostBeat) | does_not=block_user_input_or_mutate_business_state
 */
export function isUserInteracting(
  at: number = nowMs(),
  graceMs: number = DEFAULT_GRACE_MS,
): boolean {
  if (pointerDown) {
    // 防锁死硬保障：丢失 pointerup 时按最大持有时间强制复位。
    if (pointerDownAt > 0 && at - pointerDownAt > POINTER_HOLD_MAX_MS) {
      settlePointer("pointer_hold_timeout");
    } else {
      return true;
    }
  }
  if (composing) return true;
  if (lastInteractionAt <= 0) return false;
  return at - lastInteractionAt < graceMs;
}
