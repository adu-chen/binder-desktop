export * from './types'
export { deobfuscateOdttf, isSfnt, parseFontTable, readEmbeddedFonts } from './font-table'
export { decodeEntities } from './parse-xml-text'
export { parseDocx, styleRunFormat, type ParseExtras } from './parse'
export {
  DOCX_STYLE_RENDER_POLICY,
  formatParaBorderCss,
  normalizeOoxmlHex,
  resolveDirectParaBorderSide,
  resolveEffectiveParaBorderSide,
  resolveEffectiveParaShading,
  resolveStyleDisplayCssDecls,
  resolveTableDisplayWidthCss,
  type ParaBorderSide,
  type StyleDisplayCssProjection,
} from './styleCascadeResolver'
export {
  BINDER_ANCHORS_PART_PATH,
  W14_NAMESPACE,
  allocateUniqueNonParaBlockId,
  allocateUniqueParaBlockId,
  blockIdToParaIdHex,
  buildBinderAnchorsXml,
  computeBlockAnchorFingerprint,
  createAnchorResolver,
  ensureParaIdOnParagraphXml,
  extractParaBlockIdFromXml,
  parseBinderAnchorsXml,
  type BinderAnchorEntry,
} from './blockAnchors'
export { loadDocxZip } from './zip-load'
export { parseRels, resolveMainDocumentPath } from './parse-package'
export {
  parseChartPartXml,
  lumHex,
  CHART_WORKBOOK_REL_TYPE,
  type ChartPatch,
  type ChartSeriesPatch,
} from './chart'
export {
  latexToOmml,
  mathParagraphXml,
  mathTokensOf,
  ommlFragmentsOf,
  ommlToLatex,
  ommlToMathML,
} from './math'
export { scanBody, type BodyElement, type BodyScan } from './scan'
export {
  DEFAULT_SECTION,
  applySectionSettings,
  applyPageNumType,
  applySectionStartType,
  extractPageSetupFromParsedDoc,
  readPageColor,
  readSections,
  readSectionSettings,
  sectionSettingsFromXml,
} from './section'
export { nextNoteId, parseNotesXml, type NoteKind } from './notes'
export { readWatermarkText } from './watermark'
export {
  INK_NAME_PREFIX,
  anchoredInkRunXml,
  findInkRuns,
  injectInkRunsIntoParagraph,
  stripInkRuns,
} from './ink'
export { bibliographyLine, citationText, parseSourcesXml } from './sources'
export { readThemeColors, readThemeFonts } from './theme'
export { decodeSymbolChar, decodeSymbolText, isSymbolFont, toSymbolPua } from './symbol-fonts'
export {
  bulletMarkerScale,
  computeListMarkerInfos,
  computeListMarkers,
  customEnumItems,
  formatNumber,
  markerTabAdvance,
  type ListItemRef,
  type ListMarkerInfo,
} from './list-markers'

export {
  docxModelToPmJson,
  type DocxToPmOptions,
  type DocxToPmResult,
  type ParsedDocxForPm,
} from './docxToPmJson'
export const DOCX_ENGINE_VERSION = '2.0.0'
export {
  patchDocxFromPmJson,
  type PatchDocxOptions,
  type PatchDocxResult,
  type PatchDocxStats,
} from './pmToDocxPatch'
export {
  DOCUMENT_THEMES,
  applyDocumentThemeToEditor,
  type DocumentThemeId,
  type DocumentThemePreset,
} from './documentThemes'
export {
  BUILTIN_DOCX_STYLES,
  applyStyleUpdateToEditor,
  buildDocxStylesCss,
  patchStylesXml,
  type BuiltinStyleId,
  type DocxStylePatch,
  type StyleDefinition,
} from './styleRegistry'
export {
  parseHeaderFooterTextToSpecs,
  composeHeaderFooterParagraphsWithPageNumberRule,
  patchHeaderFooterXml,
  patchHeaderFooterXmlFromRichParagraphs,
  type HeaderFooterAlign,
  type HeaderFooterFieldKind,
  type HeaderFooterParagraphSpec,
  type HeaderFooterPartKind,
} from './headerFooterPatch'
export {
  clearAllDocxV2Sessions,
  clearDocxV2Session,
  commitDocxV2SavedBytes,
  deleteDocxV2Comment,
  getDocxV2Comments,
  getDocxV2Session,
  peekDocxV2PatchOptions,
  recordDocxV2HeaderFooterOverride,
  recordDocxV2RichHeaderFooterOverride,
  recordDocxV2NoteOverride,
  recordDocxV2StyleOverride,
  setDocxV2BaseSession,
  subscribeDocxV2Comments,
  upsertDocxV2Comment,
  type DocxV2CommentItem,
  type DocxV2CommentReply,
  type DocxV2SessionEntry,
} from './v2SessionStore'
export {
  buildCommentsXml,
  COMMENTS_CONTENT_TYPE,
  COMMENTS_PART_PATH,
  COMMENTS_REL_TYPE,
  ensureCommentsPackageEntries,
} from './commentsPatch'
export {
  buildEmptyNotesXml,
  deleteNoteInXml,
  ensureContentTypeOverride,
  ensureRelationship,
  upsertNoteInXml,
  type NotePartOverrides,
  type NotePatchEntry,
} from './notesPatch'

import type { Block, SectionInfo } from './types'

export interface DocxModelSummary {
  totalBlocks: number
  paragraphs: number
  tables: number
  images: number
  sections: number
  protectedOrSpecial: number
}

/**
 * @GOV
 * codes: BR-PRV-DATA-001-QUERY-ED-ED-EDIT-102, BR-PRV-DATA-002-QUERY-ED-ED-EDIT-102, BR-ED-DATA-003-QUERY-ED-ED-EDIT-102
 * type: QUERY
 * chain: ED-EDIT
 * rules: BR-PRV-DATA-001, BR-PRV-DATA-002, BR-ED-DATA-003
 * boundary: in=parsedDocxBlocksAndSections | out=docxModelSummaryMetrics | does_not=mutate_docx_model_or_touch_disk
 */
export function summarizeDocxModel(parsed: {
  blocks?: readonly Block[]
  sections?: readonly SectionInfo[]
}): DocxModelSummary {
  const blocks = parsed.blocks ?? []
  let paragraphs = 0
  let tables = 0
  let images = 0
  let protectedOrSpecial = 0
  for (const b of blocks) {
    if (b.type === 'paragraph') paragraphs += 1
    else if (b.type === 'table') tables += 1
    else if (b.type === 'image') images += 1
    else protectedOrSpecial += 1
  }
  return {
    totalBlocks: blocks.length,
    paragraphs,
    tables,
    images,
    sections: parsed.sections?.length ?? 1,
    protectedOrSpecial,
  }
}
