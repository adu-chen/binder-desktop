interface TocReference {
  text: string;
  level: number;
  anchor?: string;
  targetBlockId?: string;
}

export interface TocHeading {
  text: string;
  level: number;
  bookmarks: readonly string[];
  blockId?: string;
}

function normalizeTocText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-QUERY-ED-ED-EDIT-038, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-038
 * type: QUERY
 * chain: ED-EDIT, PRV-VIEW
 * rules: BR-ED-DATA-003, BR-PRV-DATA-002
 * boundary: in=tocReferenceAndDocumentHeadings | out=uniqueTocHeadingOrUnresolved | does_not=changeDocument
 */
export function resolveTocHeading<T extends TocHeading>(reference: TocReference, headings: readonly T[]): T | undefined {
  const text = normalizeTocText(reference.text);
  let match: T | undefined;
  for (const heading of headings) {
    const matches = reference.targetBlockId ? reference.targetBlockId === heading.blockId
      : reference.anchor ? heading.bookmarks.includes(reference.anchor)
      : reference.level === heading.level && text !== "" && text === normalizeTocText(heading.text);
    if (!matches) continue;
    if (match) return undefined;
    match = heading;
  }
  return match;
}
