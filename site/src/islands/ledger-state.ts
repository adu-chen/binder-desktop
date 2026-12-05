/**
 * WEB / M2 · 第二幕状态轨（纯逻辑）
 *
 * 业务路径：pending → applying → accepted → saved
 * 冲突路径：pending → conflict
 * 接受只到 accepted（已接受 · 未写入）；save 才进 saved。
 * 240ms 是接受往返的最小可感时长，不是模型延迟。
 */

export type LedgerPhase = "pending" | "applying" | "accepted" | "saved" | "conflict";

export interface LedgerState {
  phase: LedgerPhase;
  timeline: number;
}

export type LedgerEvent =
  | { type: "accept" }
  | { type: "apply_done" }
  | { type: "save" }
  | { type: "conflict" }
  | { type: "reset" };

export const LEDGER_APPLY_MS = 240;
export const LEDGER_SEQ = 128;

export function createLedgerState(): LedgerState {
  return { phase: "pending", timeline: LEDGER_SEQ };
}

export function reduceLedger(state: LedgerState, event: LedgerEvent): LedgerState {
  switch (event.type) {
    case "accept":
      return state.phase === "pending" ? { ...state, phase: "applying" } : state;
    case "apply_done":
      return state.phase === "applying" ? { ...state, phase: "accepted" } : state;
    case "save":
      return state.phase === "accepted" ? { ...state, phase: "saved" } : state;
    case "conflict":
      return state.phase === "pending" ? { ...state, phase: "conflict" } : state;
    case "reset":
      return createLedgerState();
  }
}

export function canAccept(state: LedgerState): boolean {
  return state.phase === "pending";
}

export function canSave(state: LedgerState): boolean {
  return state.phase === "accepted";
}

/**
 * 当前应高亮的 8 态条目。applying/conflict 是视觉过渡态；
 * saved 在 8 态里仍归 accepted（已接受），保存效果由收据与时间轴节点表达。
 */
export function ledgerVisualState(state: LedgerState): LedgerPhase {
  return state.phase === "saved" ? "accepted" : state.phase;
}
