import type { Editor, JSONContent } from "@tiptap/core";
import { allocateUniqueParaBlockId } from "../docxEngine/blockAnchors";
import { PAGE_MARK, TOTAL_PAGES_MARK } from "../docxEngine/types";
import {
  clearDocxV2HeaderFooterOverride,
  clearDocxV2StyleOverride,
  deleteDocxV2Comment,
  getDocxV2Comments,
  getDocxV2Notes,
  getDocxV2PageSetupOverride,
  getDocxV2PreviewHashAlias,
  getDocxV2Revision,
  getDocxV2Session,
  recordDocxV2NoteOverride,
  recordDocxV2PageSetupOverride,
  recordDocxV2PreviewHashAlias,
  recordDocxV2RichHeaderFooterOverride,
  recordDocxV2StyleOverride,
  replaceDocxV2MetaOverride,
  updateDocxV2PmDoc,
  upsertDocxV2Comment,
  withDocxV2AtomicRevision,
} from "../docxEngine/v2SessionStore";
import {
  resolveEffectiveFirstPageTitlePg,
  updateSectionSettings,
  type HeaderFooterVariants,
  type PageObjectParagraph,
  type PageObjectRun,
} from "../documentLayout/semantics";
import type { PageSetupMeta, WatermarkStyle } from "../services/docService";
import { emitBinderEvent } from "../services/binderEvents";
import { edStore } from "../store/edStore";
import { defaultPageSetup, edViewPrefsStore } from "../store/edViewPrefsStore";
import { createDefaultSection, headerFooterUri } from "./sideDomains";
import { computeDocContentHash } from "./fingerprint";
import { createUniversalState, executeUdeTransaction, wrapEditorStateAsUniversalState } from "./state";
import type {
  DocxUniversalState,
  HeaderFooterSlotKind,
  UdeCommitResult,
  UdeCommentThread,
  UdeHeaderFooterPart,
  UdeNoteEntry,
  UdeSectionSpec,
  UdeSideState,
  UdeTransactionRequest,
  UdeWatermarkSpec,
} from "./types";

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-136, BR-ED-DATA-001-EFFECT-ED-ED-EDIT-136
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-DATA-001
 * boundary: in=ActiveTiptapEditorOrV2SessionAndUdeTransactionRequest | out=SynchronizedUdeCommitResult | does_not=write_disk_directly
 */

const HF_FIELD_RE = /(\{(?:PAGE|NUMPAGES|DATE)\})/g;

/**
 * 将解析态的页码私有区占位符还原为 UDE 规范域令牌：
 * - `PAGE_MARK` (`\uE001`) → `"{PAGE}"`
 * - `TOTAL_PAGES_MARK` (`\uE000`) → `"{NUMPAGES}"`
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-066
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HeaderFooterFieldTokenText | out=RestoredFieldTokenText | does_not=own_decision
 */
export function restoreHeaderFooterFieldTokens(text: string): string {
  if (!text) return text;
  let out = text;
  if (out.includes(PAGE_MARK)) out = out.split(PAGE_MARK).join("{PAGE}");
  if (out.includes(TOTAL_PAGES_MARK)) out = out.split(TOTAL_PAGES_MARK).join("{NUMPAGES}");
  return out;
}

function extractPlainParagraphTexts(doc: JSONContent): string[] {
  const out: string[] = [];
  for (const child of doc.content ?? []) {
    const collect = (n: JSONContent): string => {
      if (typeof n.text === "string") return n.text;
      if (!Array.isArray(n.content)) return "";
      return n.content.map(collect).join("");
    };
    out.push(collect(child));
  }
  return out;
}

function parseFontSizePt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== "string") return null;
  const ptMatch = /([\d.]+)\s*pt/i.exec(raw);
  if (ptMatch) return Number.parseFloat(ptMatch[1]);
  const pxMatch = /([\d.]+)\s*px/i.exec(raw);
  if (pxMatch) return Number(((Number.parseFloat(pxMatch[1]) * 72) / 96).toFixed(1));
  return null;
}

function miniPmDocToRichParagraphs(doc: JSONContent): {
  paragraphs: PageObjectParagraph[];
  plainText: string;
  hasPageNumber: boolean;
} {
  const paragraphs: PageObjectParagraph[] = [];
  const plainLines: string[] = [];
  let hasPageNumber = false;

  for (const child of doc.content ?? []) {
    const align = typeof child.attrs?.textAlign === "string" ? child.attrs.textAlign : null;
    const runs: PageObjectRun[] = [];
    const lineParts: string[] = [];

    for (const inline of child.content ?? []) {
      if (typeof inline.text !== "string") continue;
      lineParts.push(inline.text);
      const marks = Array.isArray(inline.marks) ? inline.marks : [];
      let bold = false;
      let italic = false;
      let underline = false;
      let fontFamily: string | null = null;
      let fontSizePt: number | null = null;
      let colorHex: string | null = null;

      for (const m of marks) {
        if (m.type === "bold") bold = true;
        else if (m.type === "italic") italic = true;
        else if (m.type === "underline") underline = true;
        else if (m.type === "textStyle" && m.attrs) {
          if (typeof m.attrs.fontFamily === "string") fontFamily = m.attrs.fontFamily;
          if (m.attrs.fontSize !== undefined) fontSizePt = parseFontSizePt(m.attrs.fontSize);
          if (typeof m.attrs.color === "string") colorHex = m.attrs.color.replace(/^#/, "");
        }
      }

      const segs = inline.text.split(HF_FIELD_RE).filter((s) => s.length > 0);
      for (const seg of segs) {
        if (seg === "{PAGE}" || seg === "{NUMPAGES}" || seg === "{DATE}") {
          const field = seg === "{PAGE}" ? "page" : seg === "{NUMPAGES}" ? "totalPages" : "date";
          if (field === "page") hasPageNumber = true;
          runs.push({
            text: "",
            field,
            bold,
            italic,
            ...(underline ? { underline: true } : {}),
            ...(fontFamily ? { fontFamily } : {}),
            ...(fontSizePt ? { fontSizePt } : {}),
            ...(colorHex ? { colorHex } : {}),
          });
        } else {
          runs.push({
            text: seg,
            bold,
            italic,
            ...(underline ? { underline: true } : {}),
            ...(fontFamily ? { fontFamily } : {}),
            ...(fontSizePt ? { fontSizePt } : {}),
            ...(colorHex ? { colorHex } : {}),
          });
        }
      }
    }

    paragraphs.push({
      ...(align ? { align } : {}),
      runs: runs.length ? runs : [{ text: "", bold: false, italic: false }],
    });
    plainLines.push(lineParts.join(""));
  }

  return {
    paragraphs: paragraphs.length ? paragraphs : [{ runs: [{ text: "", bold: false, italic: false }] }],
    plainText: plainLines.join("\n"),
    hasPageNumber,
  };
}

function resolveHeaderFooterPartPath(kind: "header" | "footer", sectionIndex: number, slot: HeaderFooterSlotKind): string {
  if (slot === "first") return kind === "header" ? "word/headerFirst.xml" : "word/footerFirst.xml";
  if (slot === "even") return kind === "header" ? "word/headerEven.xml" : "word/footerEven.xml";
  return kind === "header" ? `word/header${sectionIndex + 1}.xml` : `word/footer${sectionIndex + 1}.xml`;
}

function twipsToMm(twips: number): number {
  // 保留 2 位小数确保 Word 默认 1.25in（1800 twips = 31.75mm）经 twipsToMm -> mmToTwips 零舍入漂移
  return Number(((twips / 1440) * 25.4).toFixed(2));
}

function mmToTwips(mm: number): number {
  return Math.round((mm / 25.4) * 1440);
}

function mapWatermarkSize(fontSizePt?: number): WatermarkStyle["size"] {
  if (!fontSizePt || !Number.isFinite(fontSizePt)) return "md";
  if (fontSizePt <= 38) return "sm";
  if (fontSizePt >= 60) return "lg";
  return "md";
}

function buildMiniPmFromPageText(text: string, prefix: string): JSONContent {
  const restored = restoreHeaderFooterFieldTokens(text);
  const lines = restored.replace(/\r\n/g, "\n").split("\n");
  const used = new Set<string>();
  return {
    type: "doc",
    content: lines.map((line, i) => ({
      type: "paragraph",
      attrs: { blockId: allocateUniqueParaBlockId(`${prefix}_p_${i}`, used) },
      ...(line ? { content: [{ type: "text", text: line }] } : {}),
    })),
  };
}

function buildMiniPmFromRichParagraphs(
  paragraphs: readonly PageObjectParagraph[],
  prefix: string,
): JSONContent {
  const used = new Set<string>();
  const list = paragraphs.length ? paragraphs : [{ runs: [{ text: "", bold: false, italic: false }] }];
  return {
    type: "doc",
    content: list.map((para, idx) => {
      const blockId = allocateUniqueParaBlockId(`${prefix}_p_${idx}`, used);
      const attrs: Record<string, unknown> = {
        blockId,
        ...(para.align ? { textAlign: para.align } : {}),
      };
      const mergedInline: Array<{ type: "text"; text: string; marks?: Array<{ type: string; attrs?: Record<string, unknown> }> }> = [];
      let prevMarksKey = "";

      for (const run of para.runs ?? []) {
        const text = run.tab
          ? "\t"
          : run.field === "page"
            ? "{PAGE}"
            : run.field === "totalPages"
              ? "{NUMPAGES}"
              : run.field === "date"
                ? "{DATE}"
                : restoreHeaderFooterFieldTokens(run.text ?? "");
        if (!text) continue;

        const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
        if (run.bold === true) marks.push({ type: "bold" });
        if (run.italic === true) marks.push({ type: "italic" });
        if (run.underline === true) marks.push({ type: "underline" });
        const tsAttrs: Record<string, unknown> = {};
        if (typeof run.colorHex === "string" && run.colorHex.trim()) {
          const trimmed = run.colorHex.trim();
          tsAttrs.color = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
        }
        if (typeof run.fontSizePt === "number" && Number.isFinite(run.fontSizePt) && run.fontSizePt > 0) {
          tsAttrs.fontSize = `${run.fontSizePt}pt`;
        }
        if (typeof run.fontFamily === "string" && run.fontFamily.trim()) {
          tsAttrs.fontFamily = run.fontFamily.trim();
        }
        if (Object.keys(tsAttrs).length > 0) marks.push({ type: "textStyle", attrs: tsAttrs });

        const marksKey = marks.length > 0 ? JSON.stringify(marks) : "";
        const prev = mergedInline[mergedInline.length - 1];
        if (prev && prevMarksKey === marksKey) {
          prev.text += text;
        } else {
          mergedInline.push({ type: "text", text, ...(marks.length > 0 ? { marks } : {}) });
          prevMarksKey = marksKey;
        }
      }

      return {
        type: "paragraph",
        attrs,
        ...(mergedInline.length > 0 ? { content: mergedInline } : {}),
      };
    }),
  };
}

const UDE_PAPER_TWIPS: Record<string, [number, number]> = {
  A4: [11906, 16838],
  A3: [16838, 23811],
  A5: [8391, 11906],
  B5: [10318, 14570],
  Letter: [12240, 15840],
  Legal: [12240, 20160],
};

/** 从 PM JSON 或 ProseMirror 文档节点中水合已有书签（tocBookmarks 与 ooxmlOriginalXml 中的 w:bookmarkStart），修复 FULL-STRESS-08。 */
function hydrateBookmarksFromDoc(docLike: unknown): Record<string, { name: string; blockId: string; startOffset: number; endOffset: number }> {
  const out: Record<string, { name: string; blockId: string; startOffset: number; endOffset: number }> = {};
  if (!docLike || typeof docLike !== "object") return out;
  const json = "toJSON" in docLike && typeof (docLike as { toJSON?: unknown }).toJSON === "function"
    ? (docLike as { toJSON: () => JSONContent }).toJSON()
    : (docLike as JSONContent);
  const walk = (node: JSONContent | undefined) => {
    if (!node || typeof node !== "object") return;
    const attrs = (node.attrs ?? {}) as Record<string, unknown>;
    const blockId = typeof attrs.blockId === "string" ? attrs.blockId : "";
    if (Array.isArray(attrs.tocBookmarks)) {
      for (const bm of attrs.tocBookmarks) {
        if (typeof bm === "string" && bm && bm !== "_GoBack" && !(bm in out)) {
          out[bm] = { name: bm, blockId, startOffset: 0, endOffset: 0 };
        }
      }
    }
    if (typeof attrs.ooxmlOriginalXml === "string" && attrs.ooxmlOriginalXml.includes("bookmarkStart")) {
      const re = /<w:bookmarkStart\b[^>]*\bw:name="([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(attrs.ooxmlOriginalXml)) !== null) {
        const name = m[1];
        if (name && name !== "_GoBack" && !(name in out)) {
          out[name] = { name, blockId, startOffset: 0, endOffset: 0 };
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };
  walk(json);
  return out;
}

/** 从 `v2SessionStore` + `edStore.pageSetup` + `edViewPrefsStore` 水合真实非内容域（供 `docx_inspect` 观测与 Reject 无损回滚）。 */
function buildHydratedSideState(relPath: string, docLike?: unknown): Partial<UdeSideState> {
  const commentsMap: Record<string, UdeCommentThread> = {};
  for (const item of getDocxV2Comments(relPath)) {
    commentsMap[item.id] = {
      ...item,
      replies: Array.isArray(item.replies) ? item.replies.map((r) => ({ ...r })) : [],
    };
  }

  // H-1: 从 v2SessionStore 完整水合脚注与尾注，避免 Linter 误报 DANGLING_NOTE_REF 及拒绝误删原有脚注
  const v2Notes = getDocxV2Notes(relPath);
  const footnotesMap: Record<string, UdeNoteEntry> = {};
  for (const [id, text] of Object.entries(v2Notes.footnotes)) {
    footnotesMap[id] = {
      id,
      kind: "footnote",
      doc: buildMiniPmFromPageText(text, `footnote_${id}`),
    };
  }
  const endnotesMap: Record<string, UdeNoteEntry> = {};
  for (const [id, text] of Object.entries(v2Notes.endnotes)) {
    endnotesMap[id] = {
      id,
      kind: "endnote",
      doc: buildMiniPmFromPageText(text, `endnote_${id}`),
    };
  }

  const edSess = edStore.getSnapshot().sessions[relPath];
  const ps = edSess?.pageSetup ?? getDocxV2PageSetupOverride(relPath) ?? null;
  const prefs = edViewPrefsStore.getPrefs(relPath);

  const sec0: UdeSectionSpec = createDefaultSection(0);
  if (ps) {
    if (
      ps.paperSize === "A4"
      || ps.paperSize === "A3"
      || ps.paperSize === "A5"
      || ps.paperSize === "B5"
      || ps.paperSize === "Letter"
      || ps.paperSize === "Legal"
    ) {
      sec0.paperSize = ps.paperSize;
    }
    if (ps.orientation === "landscape" || ps.orientation === "portrait") {
      sec0.orientation = ps.orientation;
    }
    const baseDims = UDE_PAPER_TWIPS[sec0.paperSize] ?? UDE_PAPER_TWIPS.A4;
    sec0.widthTwips = sec0.orientation === "landscape" ? baseDims[1] : baseDims[0];
    sec0.heightTwips = sec0.orientation === "landscape" ? baseDims[0] : baseDims[1];
    if (Number.isFinite(ps.marginTopMm)) sec0.marginsTwips.top = mmToTwips(ps.marginTopMm);
    if (Number.isFinite(ps.marginRightMm)) sec0.marginsTwips.right = mmToTwips(ps.marginRightMm);
    if (Number.isFinite(ps.marginBottomMm)) sec0.marginsTwips.bottom = mmToTwips(ps.marginBottomMm);
    if (Number.isFinite(ps.marginLeftMm)) sec0.marginsTwips.left = mmToTwips(ps.marginLeftMm);
    if (Number.isFinite(ps.columns) && ps.columns >= 1) sec0.columns = Math.round(ps.columns);
    if (typeof ps.titlePage === "boolean") sec0.differentFirstPage = ps.titlePage;
    if (typeof ps.evenAndOddHeaders === "boolean") sec0.differentOddEven = ps.evenAndOddHeaders;
    if (typeof ps.pageNumberStart === "number") sec0.pageNumberStart = ps.pageNumberStart;
    if (ps.pageNumberFormat) sec0.pageNumberFormat = ps.pageNumberFormat as UdeSectionSpec["pageNumberFormat"];
  }
  // F2 协同（Wave 2 / W-1 收敛）：复用 documentLayout/semantics 单一真值判定，
  // 区分「显式设置（含显式关闭 false）」与「默认未设置（独立封面页默认 true）」。
  const layoutSec0 = ps?.layout?.sections?.[0];
  const explicitTitlePage: boolean | undefined = layoutSec0
    ? (layoutSec0.titlePageExplicit ? layoutSec0.titlePage : (layoutSec0.titlePage ? true : undefined))
    : (typeof ps?.titlePage === "boolean" ? ps.titlePage : undefined);
  sec0.differentFirstPage = resolveEffectiveFirstPageTitlePg(docLike, explicitTitlePage);
  if (prefs.textDirection) {
    sec0.textDirection = prefs.textDirection as UdeSectionSpec["textDirection"];
  }
  if (prefs.pageBorder && prefs.pageBorder.style !== "none") {
    sec0.pageBorders = {
      style: prefs.pageBorder.style,
      color: prefs.pageBorder.color,
      sizeEighthPt: Math.max(4, Math.round((prefs.pageBorder.widthPx || 1) * 6)),
      ...(prefs.pageBorder.sides ? { sides: prefs.pageBorder.sides } : {}),
    };
  }
  if (prefs.lineNumbers && prefs.lineNumbers !== "none") {
    sec0.lineNumbers = {
      countBy: 1,
      start: 1,
      restart: prefs.lineNumbers === "continuous" ? "continuous" : "newPage",
    };
  }

  const v2Session = getDocxV2Session(relPath);
  const headersFooters: Record<string, UdeHeaderFooterPart> = {};
  const slots: HeaderFooterSlotKind[] = ["default", "first", "even"];
  const hydrateHeaderFooterSlot = (kind: "header" | "footer", slot: HeaderFooterSlotKind) => {
    const uri = headerFooterUri(kind, 0, slot);
    const prefix = uri.replace(/:/g, "_");
    const partPath = resolveHeaderFooterPartPath(kind, 0, slot);
    const override = v2Session?.headerFooterOverrides?.[partPath];
    if (override) {
      const hasRich = Array.isArray(override.richParagraphs) && override.richParagraphs.length > 0;
      const hasPlain = Array.isArray(override.paragraphs) && override.paragraphs.length > 0;
      if (hasRich || hasPlain) {
        headersFooters[uri] = {
          uri,
          kind,
          sectionIndex: 0,
          slot,
          linkToPrevious: false,
          borderRule: override.borderRule ?? null,
          doc: hasRich
            ? buildMiniPmFromRichParagraphs(override.richParagraphs!, prefix)
            : buildMiniPmFromPageText(override.paragraphs.join("\n"), prefix),
        };
      }
      return;
    }

    const layoutPart = kind === "header" ? layoutSec0?.headers?.[slot] : layoutSec0?.footers?.[slot];
    if (Array.isArray(layoutPart?.paragraphs) && layoutPart.paragraphs.length > 0) {
      headersFooters[uri] = {
        uri,
        kind,
        sectionIndex: 0,
        slot,
        linkToPrevious: false,
        borderRule: layoutPart.borderRule ? (kind === "header" ? "bottom" : "top") : null,
        doc: buildMiniPmFromRichParagraphs(layoutPart.paragraphs, prefix),
      };
      return;
    }

    const rawText = layoutPart?.text
      ?? (slot === "default" ? (kind === "header" ? (ps?.headerText ?? "") : (ps?.footerText ?? "")) : "");
    const restoredText = restoreHeaderFooterFieldTokens(rawText);
    if (restoredText) {
      headersFooters[uri] = {
        uri,
        kind,
        sectionIndex: 0,
        slot,
        linkToPrevious: false,
        borderRule: layoutPart?.borderRule ? (kind === "header" ? "bottom" : "top") : null,
        doc: buildMiniPmFromPageText(restoredText, prefix),
      };
    }
  };
  for (const slot of slots) {
    hydrateHeaderFooterSlot("header", slot);
    hydrateHeaderFooterSlot("footer", slot);
  }

  const watermarks: Record<number, UdeWatermarkSpec> = {};
  const hydratedWmText = ps?.watermark?.trim() || layoutSec0?.headers?.default?.watermark?.trim() || "";
  const hydratedWmStyle = ps?.watermarkStyle ?? layoutSec0?.headers?.default?.watermarkStyle ?? null;
  if (hydratedWmText) {
    watermarks[0] = {
      sectionIndex: 0,
      text: hydratedWmText,
      color: hydratedWmStyle?.color ?? undefined,
      opacity: hydratedWmStyle?.opacity ?? undefined,
      rotationDeg: hydratedWmStyle?.rotation ?? undefined,
    };
  }

  const hydratedStyles: UdeSideState["styles"] = {};
  if (v2Session?.styleOverrides) {
    for (const [styleId, patch] of Object.entries(v2Session.styleOverrides)) {
      hydratedStyles[styleId] = {
        styleId,
        name: styleId,
        kind: "paragraph",
        run: {
          ...(patch.fontFamily !== undefined ? { fontFamily: patch.fontFamily } : {}),
          ...(patch.fontSizePt !== undefined ? { fontSize: `${patch.fontSizePt}pt` } : {}),
          ...(patch.colorHex !== undefined ? { color: patch.colorHex } : {}),
          ...(patch.bold !== undefined ? { bold: patch.bold } : {}),
          ...(patch.italic !== undefined ? { italic: patch.italic } : {}),
        },
        paragraph: {
          ...(patch.lineHeight !== undefined ? { lineHeight: patch.lineHeight } : {}),
          ...(patch.spaceBeforePt !== undefined ? { spaceBefore: `${patch.spaceBeforePt}pt` } : {}),
          ...(patch.spaceAfterPt !== undefined ? { spaceAfter: `${patch.spaceAfterPt}pt` } : {}),
        },
      };
    }
  }
  const hydratedMeta: UdeSideState["meta"] = v2Session?.metaOverrides
    ? {
        ...(v2Session.metaOverrides.title !== undefined ? { title: v2Session.metaOverrides.title } : {}),
        ...(v2Session.metaOverrides.author !== undefined ? { author: v2Session.metaOverrides.author } : {}),
        ...(v2Session.metaOverrides.subject !== undefined ? { subject: v2Session.metaOverrides.subject } : {}),
        ...(v2Session.metaOverrides.description !== undefined ? { description: v2Session.metaOverrides.description } : {}),
        ...(Array.isArray(v2Session.metaOverrides.keywords) ? { keywords: [...v2Session.metaOverrides.keywords] } : {}),
        custom: {},
      }
    : { custom: {} };

  return {
    sections: [sec0],
    headersFooters,
    styles: hydratedStyles,
    meta: hydratedMeta,
    notes: {
      footnotes: footnotesMap,
      endnotes: endnotesMap,
      footnoteConfig: { numberFormat: "decimal", position: "pageBottom", restartRule: "continuous", startNumber: 1 },
      endnoteConfig: { numberFormat: "lowerRoman", position: "docEnd", restartRule: "continuous", startNumber: 1 },
      bookmarks: hydrateBookmarksFromDoc(docLike ?? v2Session?.pmDoc),
    },
    watermarks,
    review: { comments: commentsMap, revisions: {} },
  };
}

/**
 * 将 UDE 事务变更的非内容域（D1 分节版式 / D2 页眉页脚 / D3 样式表 / D5 脚注尾注 / D6 批注 / D7 水印）
 * 双向同步写入 `v2SessionStore`（直通 DOCX 2.0 磁盘写回）与 `edStore` / `edViewPrefsStore` / 前端事件总线（实时刷新活跃画布与侧栏）。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-503
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=V2SessionAndSideDomains | out=SyncedV2Session | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function syncSideDomainsToV2Session(
  relPath: string,
  nextSide: UdeSideState,
  affectedDomains: readonly string[],
): void {
  const touched = new Set(affectedDomains);
  let notesTouched = false;
  let commentsTouched = false;

  // S2：同一事务内多个分节/页眉/页脚/水印域合并为单次 edStore.setPageSetup 写入，避免 sessionVersion 连续虚增
  const edSessSnapshot = edStore.getSnapshot().sessions[relPath];
  const existingPageSetup = edSessSnapshot?.pageSetup ?? getDocxV2PageSetupOverride(relPath);
  const baseSec0 = nextSide.sections[0];
  const initialPageSetup: PageSetupMeta = existingPageSetup ?? {
    ...defaultPageSetup(),
    ...(baseSec0
      ? {
          paperSize: baseSec0.paperSize,
          orientation: baseSec0.orientation,
          marginTopMm: twipsToMm(baseSec0.marginsTwips.top),
          marginRightMm: twipsToMm(baseSec0.marginsTwips.right),
          marginBottomMm: twipsToMm(baseSec0.marginsTwips.bottom),
          marginLeftMm: twipsToMm(baseSec0.marginsTwips.left),
          columns: baseSec0.columns,
          titlePage: baseSec0.differentFirstPage,
          evenAndOddHeaders: baseSec0.differentOddEven,
        }
      : {}),
  };
  let workingPageSetup: PageSetupMeta = initialPageSetup;
  let pageSetupTouched = false;

  const queuePageSetupPatch = (
    sectionIndex: number,
    patch: Partial<PageSetupMeta>,
    variant: keyof HeaderFooterVariants = "default",
  ): void => {
    const sectionId = workingPageSetup.layout?.sections?.[sectionIndex]?.id ?? workingPageSetup.layout?.sections?.[0]?.id;
    workingPageSetup = updateSectionSettings(workingPageSetup, sectionId, patch, { variant, scope: "section" });
    pageSetupTouched = true;
  };

  for (const dom of touched) {
    if (dom.startsWith("section:")) {
      const idx = Number.parseInt(dom.slice("section:".length), 10) || 0;
      const sec = nextSide.sections[idx];
      if (!sec) continue;
      const patch: Partial<PageSetupMeta> = {
        paperSize: sec.paperSize,
        orientation: sec.orientation,
        marginTopMm: twipsToMm(sec.marginsTwips.top),
        marginRightMm: twipsToMm(sec.marginsTwips.right),
        marginBottomMm: twipsToMm(sec.marginsTwips.bottom),
        marginLeftMm: twipsToMm(sec.marginsTwips.left),
        columns: sec.columns,
        titlePage: sec.differentFirstPage,
        evenAndOddHeaders: sec.differentOddEven,
        pageNumberFormat: sec.pageNumberFormat ?? undefined,
        pageNumberStart: sec.pageNumberStart,
      };
      queuePageSetupPatch(idx, patch);
      const rawPb = sec.pageBorders;
      const pbStyleRaw = typeof rawPb?.style === "string" ? rawPb.style : "solid";
      const pbColorRaw = typeof rawPb?.color === "string" && rawPb.color.trim() ? rawPb.color.trim() : "#475569";
      const pbSizeRaw = typeof rawPb?.sizeEighthPt === "number" && Number.isFinite(rawPb.sizeEighthPt) ? rawPb.sizeEighthPt : 12;
      edViewPrefsStore.patchPrefs(relPath, {
        textDirection: sec.textDirection,
        ...(rawPb !== undefined
          ? {
              pageBorder: rawPb
                ? {
                    style: (
                      pbStyleRaw === "double"
                      || pbStyleRaw === "dashed"
                      || pbStyleRaw === "dotted"
                      || pbStyleRaw === "shadow"
                      || pbStyleRaw === "none"
                        ? pbStyleRaw
                        : "solid"
                    ),
                    color: pbColorRaw.startsWith("#") ? pbColorRaw : `#${pbColorRaw}`,
                    widthPx: Math.max(1, Math.min(6, Math.round(pbSizeRaw / 6))),
                  }
                : { style: "none" as const, color: "#334155", widthPx: 1 },
            }
          : {}),
        ...(sec.lineNumbers !== undefined
          ? {
              lineNumbers: sec.lineNumbers
                ? (sec.lineNumbers.restart === "continuous" ? "continuous" as const : "perPage" as const)
                : "none" as const,
            }
          : {}),
      });
    } else if (dom.startsWith("style:")) {
      const styleId = dom.slice("style:".length);
      const def = nextSide.styles[styleId];
      if (!def) {
        clearDocxV2StyleOverride(relPath, styleId);
        continue;
      }
      // FULL-STRESS-03: 兼容 definition 扁平传参（如 { fontFamily, colorHex, bold }）与嵌套 { run, paragraph } 两种形态
      const rawDef = def as unknown as Record<string, unknown>;
      const runSrc = (def.run && typeof def.run === "object" ? def.run : rawDef) as Record<string, unknown>;
      const paraSrc = (def.paragraph && typeof def.paragraph === "object" ? def.paragraph : rawDef) as Record<string, unknown>;
      const colorHex = typeof runSrc.colorHex === "string"
        ? runSrc.colorHex
        : (typeof runSrc.color === "string" ? runSrc.color : undefined);
      const fontSizePt = typeof runSrc.fontSizePt === "number"
        ? runSrc.fontSizePt
        : (runSrc.fontSize !== undefined ? (parseFontSizePt(runSrc.fontSize) ?? undefined) : undefined);
      const spaceBeforePt = typeof paraSrc.spaceBeforePt === "number"
        ? paraSrc.spaceBeforePt
        : (paraSrc.spaceBefore !== undefined ? (parseFontSizePt(paraSrc.spaceBefore) ?? undefined) : undefined);
      const spaceAfterPt = typeof paraSrc.spaceAfterPt === "number"
        ? paraSrc.spaceAfterPt
        : (paraSrc.spaceAfter !== undefined ? (parseFontSizePt(paraSrc.spaceAfter) ?? undefined) : undefined);
      const rawAlign = typeof paraSrc.align === "string"
        ? paraSrc.align
        : (typeof paraSrc.textAlign === "string" ? paraSrc.textAlign : undefined);
      const validAlign = rawAlign === "left" || rawAlign === "center" || rawAlign === "right" || rawAlign === "justify"
        ? rawAlign
        : undefined;
      recordDocxV2StyleOverride(relPath, styleId, {
        ...(typeof runSrc.fontFamily === "string" ? { fontFamily: runSrc.fontFamily } : {}),
        ...(fontSizePt !== undefined ? { fontSizePt } : {}),
        ...(colorHex ? { colorHex } : {}),
        ...(typeof runSrc.bold === "boolean" ? { bold: runSrc.bold } : {}),
        ...(typeof runSrc.italic === "boolean" ? { italic: runSrc.italic } : {}),
        ...(typeof paraSrc.lineHeight === "number" ? { lineHeight: paraSrc.lineHeight } : {}),
        ...(spaceBeforePt !== undefined ? { spaceBeforePt } : {}),
        ...(spaceAfterPt !== undefined ? { spaceAfterPt } : {}),
        ...(validAlign ? { align: validAlign } : {}),
      });
    } else if (dom.startsWith("header:") || dom.startsWith("footer:")) {
      const [rawKind, rawSecIdx, rawSlot] = dom.split(":");
      const kind = rawKind === "footer" ? "footer" : "header";
      const sectionIndex = Number.parseInt(rawSecIdx ?? "0", 10) || 0;
      const slot: HeaderFooterSlotKind = rawSlot === "first" || rawSlot === "even" ? rawSlot : "default";
      const partPath = resolveHeaderFooterPartPath(kind, sectionIndex, slot);
      const part = nextSide.headersFooters[dom];

      if (!part) {
        clearDocxV2HeaderFooterOverride(relPath, partPath);
        if (kind === "header") {
          queuePageSetupPatch(sectionIndex, {
            headerText: "",
            headerParagraphs: null,
            headerBorderRule: false,
            showHeaderPageNumber: false,
          }, slot);
        } else {
          queuePageSetupPatch(sectionIndex, {
            footerText: "",
            footerParagraphs: null,
            footerBorderRule: false,
            showPageNumber: false,
          }, slot);
        }
        continue;
      }

      const rich = miniPmDocToRichParagraphs(part.doc);
      const borderRule = part.borderRule === "bottom" || part.borderRule === "top"
        ? part.borderRule
        : undefined;
      recordDocxV2RichHeaderFooterOverride(
        relPath,
        partPath,
        kind,
        rich.paragraphs,
        borderRule,
      );
      if (kind === "header") {
        queuePageSetupPatch(sectionIndex, {
          headerText: rich.plainText,
          headerParagraphs: rich.paragraphs,
          headerBorderRule: Boolean(borderRule),
          showHeaderPageNumber: rich.hasPageNumber,
        }, slot);
      } else {
        queuePageSetupPatch(sectionIndex, {
          footerText: rich.plainText,
          footerParagraphs: rich.paragraphs,
          footerBorderRule: Boolean(borderRule),
          showPageNumber: rich.hasPageNumber,
        }, slot);
      }
    } else if (dom.startsWith("watermark:")) {
      const sectionIndex = Number.parseInt(dom.slice("watermark:".length), 10) || 0;
      const wm = nextSide.watermarks[sectionIndex];
      if (!wm || !wm.text.trim()) {
        queuePageSetupPatch(sectionIndex, { watermark: "", watermarkStyle: null });
      } else {
        queuePageSetupPatch(sectionIndex, {
          watermark: wm.text,
          watermarkStyle: {
            color: wm.color ?? "#94A3B8",
            opacity: wm.opacity ?? 0.22,
            rotation: wm.rotationDeg ?? (wm.diagonal === false ? 0 : -45),
            size: mapWatermarkSize(wm.fontSizePt),
            fontFamily: wm.fontFamily ?? null,
          },
        });
      }
    } else if (dom.startsWith("footnote:") || dom.startsWith("endnote:")) {
      const kind = dom.startsWith("footnote:") ? "footnote" : "endnote";
      const noteId = dom.slice(kind.length + 1);
      const entry = kind === "footnote" ? nextSide.notes.footnotes[noteId] : nextSide.notes.endnotes[noteId];
      if (entry) {
        recordDocxV2NoteOverride(relPath, kind, {
          upsert: [{ id: noteId, text: extractPlainParagraphTexts(entry.doc).join("\n") }],
        });
      } else {
        recordDocxV2NoteOverride(relPath, kind, { deleteIds: [noteId] });
      }
      notesTouched = true;
    } else if (dom === "notes_config:footnote" || dom === "notes_config:endnote") {
      const prevSettings = edViewPrefsStore.getPrefs(relPath).noteSettings;
      const fnCfg = nextSide.notes.footnoteConfig;
      const enCfg = nextSide.notes.endnoteConfig;
      const normalizeNoteFmt = (
        raw: string | undefined,
        fallback: import("../components/ed/noteSettings").NoteNumberFormat,
      ): import("../components/ed/noteSettings").NoteNumberFormat => {
        if (
          raw === "decimal"
          || raw === "circled"
          || raw === "lowerRoman"
          || raw === "upperRoman"
          || raw === "lowerLetter"
          || raw === "upperLetter"
        ) {
          return raw;
        }
        return fallback;
      };
      edViewPrefsStore.patchPrefs(relPath, {
        noteSettings: {
          footnotePosition: fnCfg.position === "beneathText" ? "beneathText" : (prevSettings?.footnotePosition ?? "pageBottom"),
          endnotePosition: enCfg.position === "sectEnd" ? "sectionEnd" : (prevSettings?.endnotePosition ?? "documentEnd"),
          footnoteFormat: normalizeNoteFmt(fnCfg.numberFormat, prevSettings?.footnoteFormat ?? "decimal"),
          endnoteFormat: normalizeNoteFmt(enCfg.numberFormat, prevSettings?.endnoteFormat ?? "lowerRoman"),
          footnoteStartAt: fnCfg.startNumber ?? prevSettings?.footnoteStartAt ?? 1,
          endnoteStartAt: enCfg.startNumber ?? prevSettings?.endnoteStartAt ?? 1,
          showFootnoteSeparator: prevSettings?.showFootnoteSeparator ?? true,
          showEndnoteSeparator: prevSettings?.showEndnoteSeparator ?? true,
          spacingPreset: prevSettings?.spacingPreset ?? "normal",
        },
      });
      notesTouched = true;
    } else if (dom.startsWith("comment:")) {
      const commentId = dom.slice("comment:".length);
      const thread = nextSide.review.comments[commentId];
      if (thread) {
        upsertDocxV2Comment(relPath, {
          id: thread.id,
          author: thread.author,
          text: thread.text,
          quote: thread.quote,
          blockId: thread.blockId,
          resolved: thread.resolved,
          createdAt: thread.createdAt,
          replies: thread.replies.map((r) => ({ ...r })),
        });
      } else {
        deleteDocxV2Comment(relPath, commentId);
      }
      commentsTouched = true;
    } else if (dom === "meta:core") {
      // FULL-STRESS-07: 同步 D8 文档核心属性（dc:title / dc:creator / dc:subject / dc:description / cp:keywords）至 v2SessionStore；
      // 使用整对象替换确保 Reject 回滚时可彻底撤销已写入的覆写属性。
      const m = nextSide.meta;
      replaceDocxV2MetaOverride(relPath, {
        ...(m.title !== undefined ? { title: m.title } : {}),
        ...(m.author !== undefined ? { author: m.author } : {}),
        ...(m.subject !== undefined ? { subject: m.subject } : {}),
        ...(m.description !== undefined ? { description: m.description } : {}),
        ...(Array.isArray(m.keywords) ? { keywords: [...m.keywords] } : {}),
      });
    }
  }

  if (pageSetupTouched && JSON.stringify(workingPageSetup) !== JSON.stringify(initialPageSetup)) {
    recordDocxV2PageSetupOverride(relPath, workingPageSetup);
    if (edSessSnapshot) {
      edStore.setPageSetup(relPath, workingPageSetup, true);
    }
  }

  if (notesTouched) {
    emitBinderEvent("binder:notes-updated");
  }
  if (commentsTouched) {
    emitBinderEvent("binder:comments-updated", { path: relPath });
  }
}

/** Active GUI 适配器：将活跃 TipTap `Editor` 包装为 `DocxUniversalState`（含 D1/D2/D6/D7 非内容域水合）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-455
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=ActiveEditor | out=UniversalEditorState | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function createUniversalStateFromEditor(
  editor: Editor,
  docRevision = 1,
  relPath?: string,
): DocxUniversalState {
  const sideState = relPath ? buildHydratedSideState(relPath, editor.state.doc) : undefined;
  const state = wrapEditorStateAsUniversalState(editor.state, docRevision, sideState);
  const alias = relPath ? getDocxV2PreviewHashAlias(relPath) : null;
  if (alias && alias.revision === docRevision && alias.liveHash === state.contentHash) {
    return { ...state, equivalentContentHashes: [alias.stagedHash] };
  }
  return state;
}

/**
 * Active GUI 适配器：在活跃 TipTap 编辑器上执行 UDE 事务。
 * - `dry_run` / `stage`：仅返回预览结果，不改动编辑器视图；
 * - `apply`：通过单次 `editor.view.dispatch` 原子替换文档，产生 1 步可完整撤销的历史记录。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-504
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=ActiveEditorAndUdeTransaction | out=UdeTransactionResult | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function runUdeTransactionOnEditor(
  editor: Editor,
  request: UdeTransactionRequest,
  docRevision = 1,
  relPath?: string,
): UdeCommitResult {
  const universalState = createUniversalStateFromEditor(editor, docRevision, relPath);
  const result = executeUdeTransaction(universalState, request);
  if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
    // G-6: 仅当正文 ProseMirror 文档发生实际变更时派发整文档替换；纯非内容域（页眉/页脚/水印/分节）操作避免无谓重置选区与双增 docRevision
    if (!result.nextState.editorState.doc.eq(editor.state.doc)) {
      const prevDoc = editor.state.doc;
      const tr = editor.state.tr
        .replaceWith(
          0,
          editor.state.doc.content.size,
          result.nextState.editorState.doc.content,
        )
        .setMeta("allowProtectedMutation", true);
      editor.view.dispatch(tr);
      if (editor.state.doc.eq(prevDoc)) {
        return {
          ok: false,
          error: {
            code: "INVALID_OPERATION",
            message: "编辑器事务被插件拦截，未能写入活跃画布",
            reason: "editor_dispatch_rejected",
          },
        };
      }
      // ED-MATH-HASH-FIX-01（F2）：记录活跃编辑器插件补全默认节点/属性后的 liveHash 与 stagedHash 等价映射，
      // 消除同一 docRevision 无外部修改时的假 UDE_STALE_DOCUMENT。
      if (relPath) {
        const liveHash = computeDocContentHash(editor.state.doc, result.nextState.sideState as unknown as Record<string, unknown>);
        if (liveHash !== result.contentHash) {
          recordDocxV2PreviewHashAlias(relPath, result.nextRevision, result.contentHash, liveHash);
        }
      }
    }
  }
  return result;
}

/** Headless 运行时适配器：从 `v2SessionStore` 构建零 DOM 的 `DocxUniversalState`（含非内容域水合）。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-456
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=V2Session | out=UniversalSessionState | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function createUniversalStateFromV2Session(relPath: string): DocxUniversalState | null {
  const session = getDocxV2Session(relPath);
  if (!session?.pmDoc) return null;
  const docRevision = getDocxV2Revision(relPath);
  const state = createUniversalState(session.pmDoc, {
    docRevision,
    sideState: buildHydratedSideState(relPath, session.pmDoc),
  });
  const alias = getDocxV2PreviewHashAlias(relPath);
  if (alias && alias.revision === docRevision && alias.liveHash === state.contentHash) {
    return { ...state, equivalentContentHashes: [alias.stagedHash] };
  }
  return state;
}

/**
 * Headless 运行时适配器：在未打开 UI 的 `v2SessionStore` 会话上执行与 GUI 100% 同构的 UDE 事务。
 * - `apply` 成功时自动同步写回 `updateDocxV2PmDoc` 以及 D1–D7 非内容域覆写，直通 DOCX 2.0 磁盘保存与画布刷新。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-505
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=V2SessionAndUdeTransaction | out=UdeTransactionResult | effect=memory | does_not=own_db_truth | consumer=BR-CORE-STATE-001
 */
export function runUdeTransactionOnV2Session(
  relPath: string,
  request: UdeTransactionRequest,
): UdeCommitResult {
  const universalState = createUniversalStateFromV2Session(relPath);
  if (!universalState) {
    return {
      ok: false,
      error: {
        code: "BLOCK_NOT_FOUND",
        targetId: relPath,
        message: `未找到路径 "${relPath}" 的 DOCX 2.0 内存会话`,
        reason: "v2_session_not_loaded",
      },
    };
  }
  const result = executeUdeTransaction(universalState, request);
  if (result.ok && result.commitMode === "apply" && request.operations.length > 0) {
    withDocxV2AtomicRevision(relPath, () => {
      updateDocxV2PmDoc(relPath, result.nextState.editorState.doc.toJSON() as JSONContent);
      if (result.affectedDomains.length > 0) {
        syncSideDomainsToV2Session(relPath, result.nextState.sideState, result.affectedDomains);
      }
    });
  }
  return result;
}
