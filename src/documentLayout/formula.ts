import katex from "katex";

/** Render the same formula markup for measured preview and editable paper. */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-048
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LatexSourceAndDisplayMode | out=KatexHtmlOrNull | does_not=own_decision
 */
export function renderKatexHtml(latex: string, displayMode: boolean): string | null {
  const trimmed = latex.trim();
  if (!trimmed) return null;
  try {
    return katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      output: "htmlAndMathml",
      trust: false,
    });
  } catch {
    return null;
  }
}
