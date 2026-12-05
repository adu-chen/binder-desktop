import { describe, expect, it } from "vitest";
import {
  LEDGER_APPLY_MS,
  LEDGER_SEQ,
  canAccept,
  canSave,
  createLedgerState,
  ledgerVisualState,
  reduceLedger,
} from "../src/islands/ledger-state";

describe("ledger state machine", () => {
  it("starts pending at timeline #128", () => {
    const state = createLedgerState();
    expect(state.phase).toBe("pending");
    expect(state.timeline).toBe(LEDGER_SEQ);
    expect(ledgerVisualState(state)).toBe("pending");
    expect(canAccept(state)).toBe(true);
    expect(canSave(state)).toBe(false);
  });

  it("walks accept → applying → accepted → saved", () => {
    let state = createLedgerState();
    state = reduceLedger(state, { type: "accept" });
    expect(state.phase).toBe("applying");
    expect(ledgerVisualState(state)).toBe("applying");

    state = reduceLedger(state, { type: "apply_done" });
    expect(state.phase).toBe("accepted");
    expect(canSave(state)).toBe(true);

    state = reduceLedger(state, { type: "save" });
    expect(state.phase).toBe("saved");
    expect(ledgerVisualState(state)).toBe("accepted");
  });

  it("ignores accept/save transitions from the wrong phase", () => {
    const pending = createLedgerState();
    expect(reduceLedger(pending, { type: "save" })).toBe(pending);
    expect(reduceLedger(pending, { type: "apply_done" })).toBe(pending);

    const accepted = reduceLedger(
      reduceLedger(pending, { type: "accept" }),
      { type: "apply_done" },
    );
    expect(reduceLedger(accepted, { type: "accept" })).toBe(accepted);
    expect(reduceLedger(accepted, { type: "conflict" })).toBe(accepted);
  });

  it("takes the conflict path without accepting or saving", () => {
    let state = createLedgerState();
    state = reduceLedger(state, { type: "conflict" });
    expect(state.phase).toBe("conflict");
    expect(ledgerVisualState(state)).toBe("conflict");
    expect(canAccept(state)).toBe(false);
    expect(canSave(state)).toBe(false);
    expect(reduceLedger(state, { type: "accept" })).toBe(state);
    expect(reduceLedger(state, { type: "save" })).toBe(state);
  });

  it("resets to pending from every phase", () => {
    const phases = [
      createLedgerState(),
      reduceLedger(createLedgerState(), { type: "accept" }),
      reduceLedger(reduceLedger(createLedgerState(), { type: "accept" }), { type: "apply_done" }),
      reduceLedger(
        reduceLedger(reduceLedger(createLedgerState(), { type: "accept" }), { type: "apply_done" }),
        { type: "save" },
      ),
      reduceLedger(createLedgerState(), { type: "conflict" }),
    ];
    for (const state of phases) {
      const reset = reduceLedger(state, { type: "reset" });
      expect(reset).toEqual(createLedgerState());
    }
  });

  it("uses the approved 240ms accept window", () => {
    expect(LEDGER_APPLY_MS).toBe(240);
  });
});
