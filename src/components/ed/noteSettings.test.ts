import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTE_SETTINGS,
  filterNoteDropdownItems,
  formatNoteOrdinal,
  noteSpacingForPreset,
  type NoteDropdownItem,
} from "./noteSettings";

describe("noteSettings helpers (References dock)", () => {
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

  it("maps spacing presets and preserves separator line & position defaults", () => {
    expect(DEFAULT_NOTE_SETTINGS.footnotePosition).toBe("pageBottom");
    expect(DEFAULT_NOTE_SETTINGS.endnotePosition).toBe("documentEnd");
    expect(DEFAULT_NOTE_SETTINGS.showFootnoteSeparator).toBe(true);
    expect(DEFAULT_NOTE_SETTINGS.showEndnoteSeparator).toBe(true);
    expect(noteSpacingForPreset("compact")).toEqual({ footnote: 4, endnote: 10 });
    expect(noteSpacingForPreset("normal")).toEqual({ footnote: 8, endnote: 16 });
    expect(noteSpacingForPreset("relaxed")).toEqual({ footnote: 16, endnote: 26 });
  });

  it("filters note dropdown items by kind and keyword for jumping to body anchor", () => {
    const items: NoteDropdownItem[] = [
      { kind: "footnote", id: "1", label: "1", text: "参见第一章定义" },
      { kind: "footnote", id: "2", label: "2", text: "数据来源统计局" },
      { kind: "endnote", id: "1", label: "i", text: "参考文献补充说明" },
    ];
    expect(filterNoteDropdownItems(items, "all", "")).toHaveLength(3);
    expect(filterNoteDropdownItems(items, "footnote", "")).toHaveLength(2);
    expect(filterNoteDropdownItems(items, "endnote", "")).toHaveLength(1);
    expect(filterNoteDropdownItems(items, "all", "统计局")).toEqual([items[1]]);
    expect(filterNoteDropdownItems(items, "endnote", "i")).toEqual([items[2]]);
  });
});
