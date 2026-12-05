/**
 * WEB / M1 · 首屏状态机（纯逻辑，无 DOM、无计时器）
 *
 * 业务态：idle → pending → applying → accepted → saved
 *                      └→ rejected
 * “接受”只到 accepted（已接受·待保存）；save 才把全部 accepted 写为 saved。
 * accepted 可以先 next，未保存项保留在队列里，由 save 一次写入。
 */

import { PROPOSALS } from "../content/proposals";

export type HeroStatus =
  | "idle"
  | "pending"
  | "applying"
  | "accepted"
  | "saved"
  | "rejected";

export interface HeroState {
  index: number;
  statuses: HeroStatus[];
  savedSeq: number;
}

export type HeroEvent =
  | { type: "accept" }
  | { type: "apply_done" }
  | { type: "save" }
  | { type: "reject" }
  | { type: "next" }
  | { type: "reset" };

export interface HeroKeyInput {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  targetIsControl?: boolean;
}

export const APPLY_MS = 240;
export const BASE_SEQ = 127;

export function createInitialState(count = PROPOSALS.length): HeroState {
  return {
    index: 0,
    statuses: Array.from({ length: count }, (_, index) => (index === 0 ? "pending" : "idle")),
    savedSeq: BASE_SEQ,
  };
}

function patchStatus(statuses: HeroStatus[], index: number, status: HeroStatus): HeroStatus[] {
  return statuses.map((current, currentIndex) => (currentIndex === index ? status : current));
}

export function activeStatus(state: HeroState): HeroStatus {
  return state.statuses[state.index] ?? "idle";
}

export function acceptedIndexes(state: HeroState): number[] {
  return state.statuses.flatMap((status, index) => (status === "accepted" ? [index] : []));
}

export function savedCount(state: HeroState): number {
  return state.statuses.filter((status) => status === "saved").length;
}

export function rejectedCount(state: HeroState): number {
  return state.statuses.filter((status) => status === "rejected").length;
}

export function hasNextProposal(state: HeroState): boolean {
  return state.statuses.some((status, index) => index > state.index && status === "idle");
}

export function isFinished(state: HeroState): boolean {
  return state.statuses.every((status) => status === "saved" || status === "rejected");
}

export function canSave(state: HeroState): boolean {
  return acceptedIndexes(state).length > 0;
}

export function reduceHero(state: HeroState, event: HeroEvent): HeroState {
  switch (event.type) {
    case "accept": {
      if (activeStatus(state) !== "pending") return state;
      return { ...state, statuses: patchStatus(state.statuses, state.index, "applying") };
    }
    case "apply_done": {
      if (activeStatus(state) !== "applying") return state;
      return { ...state, statuses: patchStatus(state.statuses, state.index, "accepted") };
    }
    case "reject": {
      if (activeStatus(state) !== "pending") return state;
      return { ...state, statuses: patchStatus(state.statuses, state.index, "rejected") };
    }
    case "save": {
      if (!canSave(state)) return state;
      const statuses = state.statuses.map((status) => (status === "accepted" ? "saved" : status));
      return {
        ...state,
        statuses,
        savedSeq: state.savedSeq + acceptedIndexes(state).length,
      };
    }
    case "next": {
      const current = activeStatus(state);
      if (current !== "accepted" && current !== "saved" && current !== "rejected") return state;
      const nextIndex = state.statuses.findIndex(
        (status, index) => index > state.index && status === "idle",
      );
      if (nextIndex === -1) return state;
      return {
        ...state,
        index: nextIndex,
        statuses: patchStatus(state.statuses, nextIndex, "pending"),
      };
    }
    case "reset": {
      return createInitialState(state.statuses.length);
    }
  }
}

/**
 * 键盘映射。⌘/Ctrl+S 优先于 targetIsControl，因为接受后焦点在保存按钮上；
 * Enter / Backspace 在按钮/链接上交给浏览器原生行为，避免双触发。
 */
export function keyToHeroEvent(input: HeroKeyInput): HeroEvent | null {
  if ((input.metaKey || input.ctrlKey) && input.key.toLowerCase() === "s") {
    return { type: "save" };
  }
  if (input.targetIsControl) return null;
  if (input.key === "Enter") return { type: "accept" };
  if (input.key === "Backspace") return { type: "reject" };
  return null;
}
