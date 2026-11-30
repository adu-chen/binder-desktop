// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  DEFAULT_NOTE_SETTINGS,
  FootnoteSettingsDialog,
  formatNoteOrdinal,
  noteSpacingForPreset,
} from "./FootnoteSettingsDialog";

describe("FootnoteSettingsDialog & formatting helpers", () => {
  it("formats footnote/endnote ordinals across decimal, circled, roman, and letter styles", () => {
    expect(formatNoteOrdinal(1, "decimal", 1)).toBe("1");
    expect(formatNoteOrdinal(2, "decimal", 5)).toBe("6");
    expect(formatNoteOrdinal(1, "circled", 1)).toBe("①");
    expect(formatNoteOrdinal(3, "circled", 1)).toBe("③");
    expect(formatNoteOrdinal(2, "lowerRoman", 1)).toBe("ii");
    expect(formatNoteOrdinal(4, "upperRoman", 1)).toBe("IV");
    expect(formatNoteOrdinal(2, "lowerLetter", 1)).toBe("b");
    expect(formatNoteOrdinal(1, "upperLetter", 2)).toBe("B");
  });

  it("maps spacing presets to compact/normal/relaxed pixel offsets", () => {
    expect(noteSpacingForPreset("compact")).toEqual({ footnote: 4, endnote: 10 });
    expect(noteSpacingForPreset("normal")).toEqual({ footnote: 8, endnote: 16 });
    expect(noteSpacingForPreset("relaxed")).toEqual({ footnote: 16, endnote: 26 });
  });

  it("toggles footnote/endnote separator lines, updates format/position, and applies", () => {
    const onApply = vi.fn();
    const onConvert = vi.fn();
    const onClose = vi.fn();

    render(
      <FootnoteSettingsDialog
        settings={DEFAULT_NOTE_SETTINGS}
        footnoteCount={2}
        endnoteCount={1}
        onApply={onApply}
        onConvert={onConvert}
        onClose={onClose}
      />,
    );

    const fnSep = screen.getByLabelText("显示脚注分隔线") as HTMLInputElement;
    const enSep = screen.getByLabelText("显示尾注分隔线") as HTMLInputElement;
    expect(fnSep.checked).toBe(true);
    expect(enSep.checked).toBe(true);

    fireEvent.click(fnSep);
    fireEvent.click(enSep);
    fireEvent.change(screen.getByLabelText("脚注编号格式"), { target: { value: "circled" } });
    fireEvent.change(screen.getByLabelText("脚注起始编号"), { target: { value: "3" } });

    fireEvent.click(screen.getByRole("button", { name: "脚注与尾注互换" }));
    expect(onConvert).toHaveBeenCalledWith("swapAll");

    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        showFootnoteSeparator: false,
        showEndnoteSeparator: false,
        footnoteFormat: "circled",
        footnoteStartAt: 3,
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
