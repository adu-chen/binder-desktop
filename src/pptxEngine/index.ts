import JSZip from "jszip";
import {
  openPptxForPreview,
  refreshPptxPreviewIncremental,
  isPptxFile,
  type PptxPreviewDeck,
  type Slide,
  type SlideDeck,
  type SlideElement,
  type SlideSize,
  type EmbeddedFontFace,
} from "../components/prv/pptxEngineBridge";
import type { TextElement } from "../components/prv/pptx-parser/types";
import { pptxTextOverrideKey } from "./v2SessionStore";

export const PPTX_ENGINE_VERSION = "1.0.0";

export {
  openPptxForPreview,
  refreshPptxPreviewIncremental,
  isPptxFile,
  type PptxPreviewDeck,
  type Slide,
  type SlideDeck,
  type SlideElement,
  type SlideSize,
  type EmbeddedFontFace,
  type TextElement,
};

export * from "./v2SessionStore";

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function patchShapeTxBodyXml(shapeXml: string, nextText: string): string {
  const txBodyMatch = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/.exec(shapeXml);
  if (!txBodyMatch) return shapeXml;
  const fullTxBody = txBodyMatch[0];
  const inner = txBodyMatch[1] ?? "";
  const openTagEnd = fullTxBody.indexOf(">") + 1;
  const openTag = fullTxBody.slice(0, openTagEnd);

  const bodyPrMatch = /<a:bodyPr\b[^>]*\/>|<a:bodyPr\b[^>]*>[\s\S]*?<\/a:bodyPr>/.exec(inner);
  const lstStyleMatch = /<a:lstStyle\b[^>]*\/>|<a:lstStyle\b[^>]*>[\s\S]*?<\/a:lstStyle>/.exec(inner);
  const firstParaMatch = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/.exec(inner);
  const firstPPr = firstParaMatch?.[1]
    ? /<a:pPr\b[^>]*\/>|<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>/.exec(firstParaMatch[1])?.[0] ?? ""
    : "";
  const firstRPr = firstParaMatch?.[1]
    ? /<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/.exec(firstParaMatch[1])?.[0] ?? ""
    : "";

  const bodyPr = bodyPrMatch?.[0] ?? "<a:bodyPr/>";
  const lstStyle = lstStyleMatch?.[0] ?? "<a:lstStyle/>";

  const lines = nextText.split(/\r?\n/);
  const parasXml = lines
    .map((line) => {
      if (!line.length) {
        return `<a:p>${firstPPr}<a:endParaRPr lang="zh-CN"/></a:p>`;
      }
      return `<a:p>${firstPPr}<a:r>${firstRPr}<a:t>${escapeXmlText(line)}</a:t></a:r></a:p>`;
    })
    .join("");

  const rebuiltTxBody = `${openTag}${bodyPr}${lstStyle}${parasXml}</p:txBody>`;
  return shapeXml.slice(0, txBodyMatch.index) + rebuiltTxBody + shapeXml.slice(txBodyMatch.index + fullTxBody.length);
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-121
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002
 * term_ref: TERM-DOC-006
 * boundary: in=basePptxBytesDeckAndTextOverrides | out=surgicallyPatchedPptxBytes | does_not=mutate_untouched_zip_entries_or_write_disk
 */
/**
 * 对 BPptx 原包执行文本级外科 OOXML Patch：
 * 仅按元素 `anchor.range` 替换被修改文本框的 `<p:txBody>`，其余元素、主题、母版、媒体与 ZIP 条目原样透传。
 */
export async function patchPptxPackageBytes(
  baseBytes: Uint8Array,
  deck: SlideDeck,
  textOverrides: Record<string, string>,
): Promise<Uint8Array> {
  if (!Object.keys(textOverrides).length) {
    return baseBytes;
  }
  const zip = await JSZip.loadAsync(baseBytes);
  let mutatedAny = false;

  for (const slide of deck.slides) {
    const patches: Array<{ start: number; end: number; replacement: string }> = [];
    for (const el of slide.elements) {
      if (el.type !== "text" && el.type !== "shape") continue;
      const key = pptxTextOverrideKey(slide.path, el.id);
      if (!(key in textOverrides)) continue;
      const [start, end] = el.anchor.range;
      if (start < 0 || end <= start || end > slide.originalXml.length) continue;
      const originalSlice = slide.originalXml.slice(start, end);
      const patchedSlice = patchShapeTxBodyXml(originalSlice, textOverrides[key]!);
      if (patchedSlice !== originalSlice) {
        patches.push({ start, end, replacement: patchedSlice });
      }
    }
    if (!patches.length) continue;
    patches.sort((a, b) => b.start - a.start);
    let nextXml = slide.originalXml;
    for (const patch of patches) {
      nextXml = nextXml.slice(0, patch.start) + patch.replacement + nextXml.slice(patch.end);
    }
    zip.file(slide.path, nextXml);
    mutatedAny = true;
  }

  if (!mutatedAny) {
    return baseBytes;
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
