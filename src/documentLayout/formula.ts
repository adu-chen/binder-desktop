import katex from "katex";

/** Render the same formula markup for measured preview and editable paper. */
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
