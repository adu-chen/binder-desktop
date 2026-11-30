import type { SlideElement } from "../../../pptxEngine";
import type { PptxOp, SlideObjectProjection } from "../../../services/docServicePptx";

/**
 * 智能 Run 级外科文本差异生成器（对齐 ED-X-R-13 红线 3）：
 * 当用户在画布双击编辑多色混排或含 `<a:fld>` 字段的文本框时，
 * 若修改区间完整落入某一个 `<a:r>` run 内部，则自动降级为 `replace_text_run`，
 * 完整保留相邻 run 的字体/颜色/加粗/超链接与 `<a:fld>` 动态字段；
 * 仅当跨 run 修改或增删段落时回退至 `set_text`。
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
