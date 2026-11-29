import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { guardSetOptionsDuringComposition } from "./editorComposeGuard";

type KeyDownHandler = (view: unknown, event: KeyboardEvent) => boolean;

function fakeEditor(handlers: KeyDownHandler[] = []) {
  const applied: Array<Record<string, unknown>> = [];
  const editor = {
    isDestroyed: false,
    view: {
      composing: false,
      someProp(propName: string, f?: (prop: unknown) => unknown) {
        if (propName !== "handleKeyDown" || !f) return undefined;
        for (const h of handlers) {
          const res = f(h);
          if (res) return res;
        }
        return false;
      },
    },
    setOptions(options: Record<string, unknown> = {}) {
      applied.push(options);
    },
  };
  return { editor: editor as unknown as Editor, raw: editor, applied };
}

describe("guardSetOptionsDuringComposition", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("passes options through immediately when not composing", () => {
    const { editor, applied } = fakeEditor();
    guardSetOptionsDuringComposition(editor);
    editor.setOptions({ editable: true });
    expect(applied).toEqual([{ editable: true }]);
  });

  it("defers while composing even past 10s and applies merged options once after composition ends", () => {
    const { editor, raw, applied } = fakeEditor();
    guardSetOptionsDuringComposition(editor);
    raw.view.composing = true;
    editor.setOptions({ editable: true, autofocus: false });
    editor.setOptions({ injectCSS: false });
    vi.advanceTimersByTime(12_000);
    expect(applied).toEqual([]);
    raw.view.composing = false;
    vi.advanceTimersByTime(100);
    expect(applied).toEqual([{ editable: true, autofocus: false, injectCSS: false }]);
  });

  it("drops deferred options when the editor is destroyed and is idempotent", () => {
    const { editor, raw, applied } = fakeEditor();
    guardSetOptionsDuringComposition(editor);
    guardSetOptionsDuringComposition(editor);
    raw.view.composing = true;
    editor.setOptions({ injectCSS: false });
    raw.isDestroyed = true;
    vi.advanceTimersByTime(100);
    expect(applied).toEqual([]);
  });

  it("blocks synthetic Enter handleKeyDown during composition so readDOMChange deletes preedit text instead of splitting block", () => {
    const keymap = vi.fn(() => true);
    const { editor, raw } = fakeEditor([keymap]);
    guardSetOptionsDuringComposition(editor);

    raw.view.composing = true;
    const syntheticEnter = { key: "Enter", keyCode: 13, isTrusted: false } as KeyboardEvent;
    const result = raw.view.someProp("handleKeyDown", (fn) =>
      (fn as KeyDownHandler)(raw.view, syntheticEnter),
    );
    expect(result).toBe(false);
    expect(keymap).not.toHaveBeenCalled();

    const syntheticBackspace = { key: "Backspace", keyCode: 8, isTrusted: false } as KeyboardEvent;
    const bsResult = raw.view.someProp("handleKeyDown", (fn) =>
      (fn as KeyDownHandler)(raw.view, syntheticBackspace),
    );
    expect(bsResult).toBe(false);
    expect(keymap).not.toHaveBeenCalled();

    // Real trusted Enter during composition is not blocked
    const trustedEnter = { key: "Enter", keyCode: 13, isTrusted: true } as KeyboardEvent;
    const trustedResult = raw.view.someProp("handleKeyDown", (fn) =>
      (fn as KeyDownHandler)(raw.view, trustedEnter),
    );
    expect(trustedResult).toBe(true);
    expect(keymap).toHaveBeenCalledTimes(1);

    // Synthetic Enter outside composition is not blocked
    raw.view.composing = false;
    const outsideResult = raw.view.someProp("handleKeyDown", (fn) =>
      (fn as KeyDownHandler)(raw.view, syntheticEnter),
    );
    expect(outsideResult).toBe(true);
    expect(keymap).toHaveBeenCalledTimes(2);
  });
});
