import { formatPageNumber } from "../../documentLayout/semantics";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-DATA-ED-ED-EDIT-316
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=NoteNumberFormatPositionAndOrdinal | out=FormattedNoteLabelAndValidatedSettings | does_not=mutate_ooxml_bytes_directly
 */
export type NoteNumberFormat =
  | "decimal"
  | "circled"
  | "lowerRoman"
  | "upperRoman"
  | "lowerLetter"
  | "upperLetter";

export type FootnotePosition = "pageBottom" | "beneathText";
export type EndnotePosition = "documentEnd" | "pageBottom" | "sectionEnd";
export type NoteSpacingPreset = "compact" | "normal" | "relaxed";
export type NoteConvertAction = "footnotesToEndnotes" | "endnotesToFootnotes" | "swapAll";

export interface NoteSettings {
  footnotePosition: FootnotePosition;
  endnotePosition: EndnotePosition;
  footnoteFormat: NoteNumberFormat;
  endnoteFormat: NoteNumberFormat;
  footnoteStartAt: number;
  endnoteStartAt: number;
  showFootnoteSeparator: boolean;
  showEndnoteSeparator: boolean;
  spacingPreset: NoteSpacingPreset;
}

export interface NoteDropdownItem {
  kind: "footnote" | "endnote";
  id: string;
  label: string;
  text: string;
}

export const DEFAULT_NOTE_SETTINGS: NoteSettings = {
  footnotePosition: "pageBottom",
  endnotePosition: "documentEnd",
  footnoteFormat: "decimal",
  endnoteFormat: "lowerRoman",
  footnoteStartAt: 1,
  endnoteStartAt: 1,
  showFootnoteSeparator: true,
  showEndnoteSeparator: true,
  spacingPreset: "normal",
};

export const NOTE_NUMBER_FORMAT_OPTIONS: Array<{ value: NoteNumberFormat; label: string }> = [
  { value: "decimal", label: "1, 2, 3, …" },
  { value: "circled", label: "①, ②, ③, …" },
  { value: "lowerRoman", label: "i, ii, iii, …" },
  { value: "upperRoman", label: "I, II, III, …" },
  { value: "lowerLetter", label: "a, b, c, …" },
  { value: "upperLetter", label: "A, B, C, …" },
];

const CIRCLED_NUMS = [
  "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩",
  "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
];

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-368
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoteOrdinalValue | out=NoteOrdinalLabel | does_not=own_decision
 */
export function formatNoteOrdinal(
  index1Based: number,
  fmt: NoteNumberFormat,
  startAt = 1,
): string {
  const n = Math.max(1, Math.floor(startAt) + Math.max(1, Math.floor(index1Based)) - 1);
  if (fmt === "decimal") return String(n);
  if (fmt === "circled") return CIRCLED_NUMS[n - 1] ?? `(${n})`;
  return formatPageNumber(n, fmt);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-369
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoteSpacingPreset | out=NoteSpacingValue | does_not=own_decision
 */
export function noteSpacingForPreset(preset: NoteSpacingPreset): { footnote: number; endnote: number } {
  if (preset === "compact") return { footnote: 4, endnote: 10 };
  if (preset === "relaxed") return { footnote: 16, endnote: 26 };
  return { footnote: 8, endnote: 16 };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-370
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoteItemsAndQuery | out=FilteredNoteItems | does_not=own_decision
 */
export function filterNoteDropdownItems(
  items: readonly NoteDropdownItem[],
  kindFilter: "all" | "footnote" | "endnote",
  query: string,
): NoteDropdownItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!q) return true;
    return (
      item.text.toLowerCase().includes(q)
      || item.label.toLowerCase().includes(q)
      || item.id.toLowerCase().includes(q)
    );
  });
}
