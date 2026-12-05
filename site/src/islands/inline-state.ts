/**
 * WEB / M2 · 第三幕局部修改状态机（纯逻辑）
 *
 * idle → selected → generating → preview → applied
 *                         └→ nochange（纠错：不提供 Apply）
 * applied 只能 reset；dismiss 只关闭未应用的弹窗。
 */

import {
  APPLIED_STATUS,
  INLINE_RESULTS,
  type InlineInstruction,
} from "../content/inline-demo";

export type InlinePhase = "idle" | "selected" | "generating" | "preview" | "nochange" | "applied";

export interface InlineState {
  phase: InlinePhase;
  instruction: InlineInstruction | null;
  preview: string;
  message: string;
}

export type InlineEvent =
  | { type: "select" }
  | { type: "choose"; instruction: InlineInstruction }
  | { type: "generated" }
  | { type: "apply" }
  | { type: "dismiss" }
  | { type: "reset" };

export function createInlineState(): InlineState {
  return { phase: "idle", instruction: null, preview: "", message: "" };
}

export function reduceInline(state: InlineState, event: InlineEvent): InlineState {
  switch (event.type) {
    case "select":
      if (state.phase === "applied") return state;
      return { phase: "selected", instruction: null, preview: "", message: "" };
    case "choose": {
      if (state.phase === "applied") return state;
      if (state.phase !== "selected" && state.phase !== "preview" && state.phase !== "nochange" && state.phase !== "generating") {
        return state;
      }
      return { phase: "generating", instruction: event.instruction, preview: "", message: "" };
    }
    case "generated": {
      if (state.phase !== "generating" || !state.instruction) return state;
      const result = INLINE_RESULTS[state.instruction];
      if (result.noChange) {
        return {
          phase: "nochange",
          instruction: state.instruction,
          preview: "",
          message: result.message ?? "",
        };
      }
      return {
        phase: "preview",
        instruction: state.instruction,
        preview: result.text,
        message: "",
      };
    }
    case "apply": {
      if (state.phase !== "preview" || !state.preview) return state;
      return {
        phase: "applied",
        instruction: state.instruction,
        preview: state.preview,
        message: APPLIED_STATUS,
      };
    }
    case "dismiss":
      if (state.phase === "applied") return state;
      return createInlineState();
    case "reset":
      return createInlineState();
  }
}

export function canApply(state: InlineState): boolean {
  return state.phase === "preview" && state.preview.length > 0;
}

export function isPopoverOpen(state: InlineState): boolean {
  return state.phase === "selected" || state.phase === "generating" || state.phase === "preview" || state.phase === "nochange";
}
