import type { SlideElement } from "../../../pptxEngine";
import type { PptxOp, SlideObjectProjection } from "../../../services/docServicePptx";

/** Inclusive/exclusive character range in an object's plain text (`\n` joins paragraphs). */
export interface TextSelectionRange {
  start: number;
  end: number;
}

/** One editable `<a:r>` run mapped to its character span in the object's plain text. */
export interface RichRunSpan {
  paragraphIndex: number;
  runIndex: number;
  start: number;
  end: number;
  text: string;
}

/** Character-formatting patch accepted by `set_run_text_style`. */
export interface RunTextStylePatch {
  fontSizePt?: number;
  fontFamily?: string;
  colorHex?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
}

const WORD_STOP_CHARS = /[\s，。；：、！？,.;:!?（）()【】\[\]「」『』"'“”‘’<>《》—–…]/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && !WORD_STOP_CHARS.test(ch);
}

/**
 * Map the canvas text model (`<a:p>` / `<a:r>`, including `<a:fld>` fields and paragraph
 * marks) onto character offsets of `obj.text`. Only real XML `<a:r>` runs receive
 * `runIndex`; field / paragraph-mark runs still advance the character cursor but are not
 * addressable by `set_run_text_style` (the backend indexes `a:r` only).
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-288
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideElementAndPlainText | out=RichRunSpanList | does_not=own_decision
 */
export function buildRichRunSpans(
  displayEl: SlideElement | null,
  plainText: string,
): RichRunSpan[] {
  const textBody =
    displayEl && (displayEl.type === "text" || displayEl.type === "shape")
      ? displayEl.text
      : undefined;
  if (!textBody || textBody.paragraphs.length === 0) return [];

  const spans: RichRunSpan[] = [];
  let cursor = 0;
  textBody.paragraphs.forEach((para, paragraphIndex) => {
    let runIndex = 0;
    for (const run of para.runs) {
      const isXmlRun = !run.field && !run.paraMark;
      if (isXmlRun) {
        if (run.text.length > 0) {
          spans.push({
            paragraphIndex,
            runIndex,
            start: cursor,
            end: cursor + run.text.length,
            text: run.text,
          });
        }
        runIndex += 1;
      }
      cursor += run.text.length;
    }
    if (paragraphIndex < textBody.paragraphs.length - 1) cursor += 1; // "\n"
  });
  // Guard against a preview model that diverges from the projection text: spans past the
  // projected plain text would address characters the backend does not see.
  if (cursor > plainText.length) {
    return spans
      .map((span) => ({ ...span, end: Math.min(span.end, plainText.length) }))
      .filter((span) => span.start < span.end);
  }
  return spans;
}

/**
 * Collapsed-caret word range. Whitespace and common CJK/ASCII punctuation delimit words;
 * when the caret sits on a delimiter the following word is selected instead.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-289
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PlainTextAndCaret | out=TextSelectionRange | does_not=own_decision
 */
export function resolveWordRange(text: string, caret: number): TextSelectionRange {
  const pos = Math.max(0, Math.min(caret, text.length));
  if (!isWordChar(text[pos]) && !isWordChar(text[pos - 1])) {
    let next = pos;
    while (next < text.length && !isWordChar(text[next])) next += 1;
    if (next >= text.length) return { start: pos, end: pos };
    return expandWord(text, next);
  }
  return expandWord(text, isWordChar(text[pos]) ? pos : pos - 1);
}

function expandWord(text: string, anchor: number): TextSelectionRange {
  let start = anchor;
  while (start > 0 && isWordChar(text[start - 1])) start -= 1;
  let end = anchor;
  while (end < text.length && isWordChar(text[end])) end += 1;
  return { start, end };
}

/** Runs overlapping a character selection (trimmed, sorted by document order). */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-290
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RichRunSpansAndSelection | out=RunRange | does_not=own_decision
 */
export function resolveRunRangeForSelection(
  spans: RichRunSpan[],
  selection: TextSelectionRange,
): RichRunSpan[] {
  const start = Math.min(selection.start, selection.end);
  const end = Math.max(selection.start, selection.end);
  if (start === end) {
    const at = spans.find((span) => start >= span.start && start < span.end);
    return at ? [at] : [];
  }
  return spans.filter((span) => span.end > start && span.start < end);
}

/**
 * Build `set_run_text_style` ops for the textarea selection (or the current word when the
 * caret is collapsed). Granularity is the whole run: a partially selected run receives the
 * style for its entire text, which keeps the backend contract simple and byte-safe.
 *
 * Fallback: if the preview text model has no run structure, the task contract allows treating
 * the object text as one run and emitting `paragraphIndex: 0 / runIndex: 0`.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-291
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideObjectProjectionAndStyle | out=RunStyleOpList | does_not=own_decision
 */
export function buildRunStyleOps(
  obj: SlideObjectProjection,
  displayEl: SlideElement | null,
  selection: TextSelectionRange | null,
  patch: RunTextStylePatch,
): PptxOp[] {
  const fullText = obj.text ?? "";
  const spans = buildRichRunSpans(displayEl, fullText);
  let effective: TextSelectionRange = selection
    ? { start: Math.min(selection.start, selection.end), end: Math.max(selection.start, selection.end) }
    : { start: 0, end: fullText.length };
  if (effective.start === effective.end) {
    effective = resolveWordRange(fullText, effective.start);
  }
  const hits = resolveRunRangeForSelection(spans, effective);
  if (hits.length === 0) {
    // A known run model with no overlap (e.g. the caret sits on a paragraph separator) is a
    // no-op; only a missing run model falls back to the single-run contract.
    if (spans.length > 0 || fullText.length === 0) return [];
    return [
      {
        kind: "set_run_text_style",
        target: obj.refId,
        paragraphIndex: 0,
        runIndex: 0,
        ...patch,
      },
    ];
  }
  return hits.map((span) => ({
    kind: "set_run_text_style" as const,
    target: obj.refId,
    paragraphIndex: span.paragraphIndex,
    runIndex: span.runIndex,
    ...patch,
  }));
}

/**
 * Plain text of one parsed table cell. Mirrors the backend `set_table_cell` expected-text
 * extraction, which concatenates every `<a:t>` in the cell (paragraphs/runs, no separators).
 * Returns null when the object is not a table or the cell index is out of range.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-292
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideElementAndCell | out=TableCellText | does_not=own_decision
 */
export function readTableCellText(
  displayEl: SlideElement | null,
  row: number,
  col: number,
): string | null {
  if (!displayEl || displayEl.type !== "table") return null;
  const cell = displayEl.rows[row]?.[col];
  if (!cell) return null;
  if (!cell.text) return "";
  return cell.text.paragraphs
    .flatMap((para) => para.runs.map((run) => run.text))
    .join("");
}

const PAINTER_SHAPE_KINDS = new Set(["shape", "textbox", "title"]);

/**
 * Format painter payload: capture fill/stroke from the source and apply it to the target via
 * `set_shape_style`, then copy the text style via `set_text_style`. Inherited (`null`/absent)
 * source attributes are intentionally skipped so the target keeps its inherited values.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-293
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SourceAndTargetProjection | out=FormatPainterOpList | does_not=own_decision
 */
export function buildFormatPainterOps(
  source: SlideObjectProjection,
  target: SlideObjectProjection,
): PptxOp[] {
  const ops: PptxOp[] = [];
  if (PAINTER_SHAPE_KINDS.has(target.refId.kind)) {
    const shape: Extract<PptxOp, { kind: "set_shape_style" }> = {
      kind: "set_shape_style",
      target: target.refId,
    };
    if (source.fillHex) shape.fillHex = source.fillHex;
    if (source.strokeHex) shape.strokeHex = source.strokeHex;
    if (source.strokeWidthPt != null) shape.strokeWidthPt = source.strokeWidthPt;
    if (shape.fillHex || shape.strokeHex || shape.strokeWidthPt != null) ops.push(shape);
  }
  if (target.capabilities.includes("edit_text")) {
    const text: Extract<PptxOp, { kind: "set_text_style" }> = {
      kind: "set_text_style",
      target: target.refId,
    };
    if (source.fontSizePt != null) text.fontSizePt = source.fontSizePt;
    if (source.fontFamily) text.fontFamily = source.fontFamily;
    if (source.colorHex) text.colorHex = source.colorHex;
    if (source.bold != null) text.bold = source.bold;
    if (source.italic != null) text.italic = source.italic;
    if (source.underline != null) text.underline = source.underline;
    if (source.strikethrough != null) text.strikethrough = source.strikethrough;
    if (
      text.fontSizePt != null ||
      text.fontFamily ||
      text.colorHex ||
      text.bold != null ||
      text.italic != null ||
      text.underline != null ||
      text.strikethrough != null
    ) {
      ops.push(text);
    }
  }
  return ops;
}

/**
 * 智能 Run 级外科文本差异生成器（对齐 ED-X-R-13 红线 3）：
 * 当用户在画布双击编辑多色混排或含 `<a:fld>` 字段的文本框时，
 * 若修改区间完整落入某一个 `<a:r>` run 内部，则自动降级为 `replace_text_run`，
 * 完整保留相邻 run 的字体/颜色/加粗/超链接与 `<a:fld>` 动态字段；
 * 仅当跨 run 修改或增删段落时回退至 `set_text`。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-294
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideObjectAndTextSelection | out=SurgicalTextOpList | does_not=own_decision
 */
export function buildSurgicalTextOps(
  obj: SlideObjectProjection,
  displayEl: SlideElement | null,
  newText: string,
): PptxOp[] {
  const oldPlain = obj.text ?? "";
  if (newText === oldPlain) return [];

  const textBody =
    displayEl && (displayEl.type === "text" || displayEl.type === "shape")
      ? displayEl.text
      : undefined;

  if (textBody && textBody.paragraphs.length > 0) {
    const newLines = newText.split("\n");
    if (newLines.length === textBody.paragraphs.length) {
      const changedParas: number[] = [];
      for (let pIdx = 0; pIdx < textBody.paragraphs.length; pIdx += 1) {
        const para = textBody.paragraphs[pIdx]!;
        const oldLine = para.runs.map((r) => r.text).join("");
        if (oldLine !== newLines[pIdx]) {
          changedParas.push(pIdx);
        }
      }

      if (changedParas.length === 1) {
        const pIdx = changedParas[0]!;
        const para = textBody.paragraphs[pIdx]!;
        // Only needed when paragraph has multiple runs or contains fields
        const hasMultiOrField =
          para.runs.length > 1 || para.runs.some((r) => Boolean(r.field));
        if (hasMultiOrField) {
          const oldLine = para.runs.map((r) => r.text).join("");
          const newLine = newLines[pIdx]!;

          let prefix = 0;
          const minLen = Math.min(oldLine.length, newLine.length);
          while (prefix < minLen && oldLine[prefix] === newLine[prefix]) {
            prefix += 1;
          }
          let suffix = 0;
          while (
            suffix < minLen - prefix &&
            oldLine[oldLine.length - 1 - suffix] === newLine[newLine.length - 1 - suffix]
          ) {
            suffix += 1;
          }

          const editStart = prefix;
          const editEnd = oldLine.length - suffix;

          let cursor = 0;
          let xmlRunIndex = 0;
          for (const run of para.runs) {
            const runStart = cursor;
            const runEnd = cursor + run.text.length;
            cursor = runEnd;

            const isXmlRun = !run.field && !run.paraMark;
            if (isXmlRun) {
              if (editStart >= runStart && editEnd <= runEnd) {
                const localStart = editStart - runStart;
                const localEnd = editEnd - runStart;
                const inserted = newLine.slice(prefix, newLine.length - suffix);
                const nextRunText =
                  run.text.slice(0, localStart) + inserted + run.text.slice(localEnd);
                return [
                  {
                    kind: "replace_text_run",
                    target: obj.refId,
                    paragraphIndex: pIdx,
                    runIndex: xmlRunIndex,
                    expectedText: run.text,
                    newText: nextRunText,
                  },
                ];
              }
              xmlRunIndex += 1;
            }
          }
        }
      }
    }
  }

  return [
    {
      kind: "set_text",
      target: obj.refId,
      expectedText: obj.text ?? undefined,
      newText,
    },
  ];
}
