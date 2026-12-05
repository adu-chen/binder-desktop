import { describe, expect, it } from "vitest";
import {
  APPLIED_STATUS,
  INLINE_GENERATE_MS,
  INLINE_RESULTS,
  INLINE_TARGET,
} from "../src/content/inline-demo";
import {
  canApply,
  createInlineState,
  isPopoverOpen,
  reduceInline,
} from "../src/islands/inline-state";

describe("inline assist state machine", () => {
  it("starts idle with the approved target sentence", () => {
    const state = createInlineState();
    expect(state.phase).toBe("idle");
    expect(isPopoverOpen(state)).toBe(false);
    expect(canApply(state)).toBe(false);
    expect(INLINE_TARGET).toBe("然后退回到结构里。");
    expect(INLINE_GENERATE_MS).toBe(400);
  });

  it("select → choose → generated produces a preview and Apply", () => {
    let state = createInlineState();
    state = reduceInline(state, { type: "select" });
    expect(state.phase).toBe("selected");
    expect(isPopoverOpen(state)).toBe(true);

    state = reduceInline(state, { type: "choose", instruction: "tighten" });
    expect(state.phase).toBe("generating");
    expect(state.instruction).toBe("tighten");
    expect(canApply(state)).toBe(false);

    state = reduceInline(state, { type: "generated" });
    expect(state.phase).toBe("preview");
    expect(state.preview).toBe(INLINE_RESULTS.tighten.text);
    expect(canApply(state)).toBe(true);
  });

  it("applies the preview and exposes the 0-card receipt", () => {
    let state = reduceInline(createInlineState(), { type: "select" });
    state = reduceInline(state, { type: "choose", instruction: "polish" });
    state = reduceInline(state, { type: "generated" });
    state = reduceInline(state, { type: "apply" });
    expect(state.phase).toBe("applied");
    expect(state.message).toBe(APPLIED_STATUS);
    expect(state.preview).toBe(INLINE_RESULTS.polish.text);
    expect(canApply(state)).toBe(false);
    expect(isPopoverOpen(state)).toBe(false);
  });

  it("keeps correction as a no-change result without Apply", () => {
    let state = reduceInline(createInlineState(), { type: "select" });
    state = reduceInline(state, { type: "choose", instruction: "correct" });
    state = reduceInline(state, { type: "generated" });
    expect(state.phase).toBe("nochange");
    expect(state.preview).toBe("");
    expect(state.message).toBe("未发现错别字或标点问题。");
    expect(canApply(state)).toBe(false);
    expect(isPopoverOpen(state)).toBe(true);
  });

  it("dismisses an unapplied popover but requires reset after apply", () => {
    let state = reduceInline(createInlineState(), { type: "select" });
    state = reduceInline(state, { type: "dismiss" });
    expect(state.phase).toBe("idle");

    state = reduceInline(createInlineState(), { type: "select" });
    state = reduceInline(state, { type: "choose", instruction: "expand" });
    state = reduceInline(state, { type: "generated" });
    state = reduceInline(state, { type: "apply" });
    expect(reduceInline(state, { type: "dismiss" })).toBe(state);
    expect(reduceInline(state, { type: "reset" }).phase).toBe("idle");
  });

  it("ignores apply and generation out of order", () => {
    const idle = createInlineState();
    expect(reduceInline(idle, { type: "apply" })).toBe(idle);
    expect(reduceInline(idle, { type: "generated" })).toBe(idle);
    expect(reduceInline(idle, { type: "choose", instruction: "polish" })).toBe(idle);
  });

  it("keeps all four canned results complete", () => {
    expect(Object.keys(INLINE_RESULTS)).toEqual(["polish", "tighten", "expand", "correct"]);
    for (const key of ["polish", "tighten", "expand"] as const) {
      expect(INLINE_RESULTS[key].text.length).toBeGreaterThan(0);
      expect(INLINE_RESULTS[key].noChange).toBeFalsy();
    }
    expect(INLINE_RESULTS.correct.noChange).toBe(true);
    expect(INLINE_RESULTS.correct.text).toBe("");
  });
});
