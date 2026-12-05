import { describe, expect, it } from "vitest";
import { ESSAY, PROPOSALS } from "../src/content/proposals";
import {
  APPLY_MS,
  BASE_SEQ,
  acceptedIndexes,
  createInitialState,
  hasNextProposal,
  isFinished,
  keyToHeroEvent,
  reduceHero,
  rejectedCount,
  savedCount,
  type HeroState,
} from "../src/islands/state";

function acceptAndSettle(state: HeroState): HeroState {
  return reduceHero(reduceHero(state, { type: "accept" }), { type: "apply_done" });
}

describe("hero state machine", () => {
  it("uses the approved 240ms accept window", () => {
    expect(APPLY_MS).toBe(240);
  });

  it("starts at proposal 1 pending with no saved timeline", () => {
    const state = createInitialState();
    expect(state.index).toBe(0);
    expect(state.statuses).toEqual(["pending", "idle", "idle"]);
    expect(state.savedSeq).toBe(BASE_SEQ);
    expect(isFinished(state)).toBe(false);
  });

  it("moves accept → applying → accepted and ignores duplicate accepts", () => {
    const initial = createInitialState();
    const applying = reduceHero(initial, { type: "accept" });
    expect(applying.statuses[0]).toBe("applying");

    const duplicate = reduceHero(applying, { type: "accept" });
    expect(duplicate).toBe(applying);

    const accepted = reduceHero(applying, { type: "apply_done" });
    expect(accepted.statuses[0]).toBe("accepted");
    expect(accepted.savedSeq).toBe(BASE_SEQ);
    expect(acceptedIndexes(accepted)).toEqual([0]);
  });

  it("saves accepted proposals and advances the timeline", () => {
    const accepted = acceptAndSettle(createInitialState());
    const saved = reduceHero(accepted, { type: "save" });
    expect(saved.statuses[0]).toBe("saved");
    expect(saved.savedSeq).toBe(BASE_SEQ + 1);
    expect(savedCount(saved)).toBe(1);
    expect(acceptedIndexes(saved)).toEqual([]);
  });

  it("keeps an accepted proposal unsaved when moving to the next card", () => {
    const accepted = acceptAndSettle(createInitialState());
    const next = reduceHero(accepted, { type: "next" });
    expect(next.index).toBe(1);
    expect(next.statuses).toEqual(["accepted", "pending", "idle"]);
    expect(acceptedIndexes(next)).toEqual([0]);
    expect(hasNextProposal(next)).toBe(true);
  });

  it("saves a queued accepted proposal while the current card stays pending", () => {
    const accepted = acceptAndSettle(createInitialState());
    const next = reduceHero(accepted, { type: "next" });
    const saved = reduceHero(next, { type: "save" });
    expect(saved.statuses).toEqual(["saved", "pending", "idle"]);
    expect(saved.savedSeq).toBe(BASE_SEQ + 1);
    expect(saved.index).toBe(1);
  });

  it("treats reject as terminal and still allows next", () => {
    const rejected = reduceHero(createInitialState(), { type: "reject" });
    expect(rejected.statuses[0]).toBe("rejected");
    expect(reduceHero(rejected, { type: "accept" })).toBe(rejected);
    expect(reduceHero(rejected, { type: "save" })).toBe(rejected);
    const next = reduceHero(rejected, { type: "next" });
    expect(next.index).toBe(1);
    expect(next.statuses).toEqual(["rejected", "pending", "idle"]);
  });

  it("finishes only after all proposals are saved or rejected", () => {
    let state = createInitialState();
    for (let index = 0; index < PROPOSALS.length; index += 1) {
      state = acceptAndSettle(state);
      state = reduceHero(state, { type: "save" });
      state = reduceHero(state, { type: "next" });
    }
    expect(isFinished(state)).toBe(true);
    expect(savedCount(state)).toBe(3);
    expect(state.savedSeq).toBe(BASE_SEQ + 3);
    expect(reduceHero(state, { type: "next" })).toBe(state);
  });

  it("resets to the initial demo state", () => {
    let state = createInitialState();
    state = acceptAndSettle(state);
    state = reduceHero(state, { type: "reject" });
    const reset = reduceHero(state, { type: "reset" });
    expect(reset).toEqual(createInitialState());
  });
});

describe("hero keyboard mapping", () => {
  it("maps Enter, Backspace and ⌘/Ctrl+S inside the card", () => {
    expect(keyToHeroEvent({ key: "Enter" })).toEqual({ type: "accept" });
    expect(keyToHeroEvent({ key: "Backspace" })).toEqual({ type: "reject" });
    expect(keyToHeroEvent({ key: "s", metaKey: true })).toEqual({ type: "save" });
    expect(keyToHeroEvent({ key: "S", ctrlKey: true })).toEqual({ type: "save" });
  });

  it("does not double-trigger Enter/Backspace on buttons, but keeps ⌘S", () => {
    expect(keyToHeroEvent({ key: "Enter", targetIsControl: true })).toBeNull();
    expect(keyToHeroEvent({ key: "Backspace", targetIsControl: true })).toBeNull();
    expect(keyToHeroEvent({ key: "s", metaKey: true, targetIsControl: true })).toEqual({
      type: "save",
    });
  });

  it("ignores unrelated keys", () => {
    expect(keyToHeroEvent({ key: "Escape" })).toBeNull();
    expect(keyToHeroEvent({ key: "s" })).toBeNull();
    expect(keyToHeroEvent({ key: "ArrowRight" })).toBeNull();
  });
});

describe("hero content integrity", () => {
  it("keeps six essay blocks and three proposals in the approved order", () => {
    expect(ESSAY).toHaveLength(6);
    expect(PROPOSALS).toHaveLength(3);
    expect(PROPOSALS.map((proposal) => proposal.anchor)).toEqual(["p2", "p3", "p1"]);
    expect(PROPOSALS.map((proposal) => proposal.order)).toEqual([1, 2, 3]);
  });

  it("reconstructs before/after from every diff segment list", () => {
    for (const proposal of PROPOSALS) {
      const before = proposal.segments
        .filter((segment) => segment.kind !== "ins")
        .map((segment) => segment.text)
        .join("");
      const after = proposal.segments
        .filter((segment) => segment.kind !== "del")
        .map((segment) => segment.text)
        .join("");
      expect(before).toBe(proposal.before);
      expect(after).toBe(proposal.after);
      expect(proposal.before).not.toBe(proposal.after);

      const block = ESSAY.find((entry) => entry.id === proposal.anchor);
      expect(block?.text).toBe(proposal.before);
    }
  });

  it("counts rejected proposals separately from saved ones", () => {
    let state = createInitialState();
    state = reduceHero(state, { type: "reject" });
    state = reduceHero(state, { type: "next" });
    state = acceptAndSettle(state);
    state = reduceHero(state, { type: "save" });
    expect(rejectedCount(state)).toBe(1);
    expect(savedCount(state)).toBe(1);
  });
});
