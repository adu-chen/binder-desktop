/**
 * Binder DOCX Universal Document Engine (UDE) — 独立核心引擎入口。
 *
 * - Stage 1：规范指纹、文档内容哈希、零 DOM 统一 ProseMirror Schema 与 Headless EditorState 工厂。
 * - Stage 2：DocxUniversalState、CharIndexMap、4 种确定性字符定位器、6 大高精度字符级算子、
 *            复合事务协调器（apply / stage / dry_run / inverseSnapshot）与 GUI/Headless 薄适配层。
 */
export {
  stableJson,
  fnv1a32Hex,
  computeCanonicalBlockFingerprint,
  computeDocContentHash,
} from "./fingerprint";

export {
  createUniversalDocxSchema,
  parsePmDocFromJson,
  createHeadlessEditorState,
} from "./schema";

export {
  INLINE_ATOM_SENTINEL,
  type UdeErrorCode,
  type UdeCandidateMatch,
  type UdeDiagnosticError,
  type InlineAtomEntry,
  type InlineRunInfo,
  type CharIndexMap,
  type SpanSelector,
  type InsertPosition,
  type SpanFormatPatch,
  type InlineRunSpec,
  type InlineAtomInsertSpec,
  type ParagraphStylePatch,
  type BlockInsertSpec,
  type UdeVisualKind,
  type UdeFunctionPlotInputSpec,
  type BlockConvertTarget,
  type TableCellStylePatch,
  type TableFormatPatch,
  type UdeSpanOperation,
  type UdeBlockAndObjectOperation,
  type UdeBodyOperation,
  type OoxmlTextDirection,
  type UdeSectionSpec,
  type HeaderFooterSlotKind,
  type UdeHeaderFooterPart,
  type UdeStyleDefinition,
  type UdeThemeState,
  type UdeNumberingLevelSpec,
  type UdeNumberingDefinition,
  type UdeNoteEntry,
  type UdeNoteConfig,
  type UdeBookmarkEntry,
  type UdeCommentReply,
  type UdeCommentThread,
  type UdeRevisionEntry,
  type UdeWatermarkSpec,
  type UdeDocumentMeta,
  type UdeMediaAssetEntry,
  type UdeSideState,
  type UdeSideDomainOperation,
  type UdeInverseSnapshot,
  type UdeOperation,
  type UdeCommitMode,
  type UdeTransactionRequest,
  type UdeDiffHighlight,
  type DocxUniversalState,
  type UdeCommitResult,
} from "./types";

export {
  buildCharIndexMap,
  resolveSpanSelector,
  resolveInsertPosition,
  type ResolvedSpanResult,
  type ResolvedInsertResult,
} from "./charIndexMap";

export {
  findBlockById,
  applyFormatPatchToMarks,
  planAndApplySpanOperations,
  type LocatedBlock,
  type PlanAndApplyResult,
} from "./spanOps";

export {
  createUniversalState,
  wrapEditorStateAsUniversalState,
  executeUdeTransaction,
  rollbackUdeTransaction,
  type CreateUniversalStateOptions,
} from "./state";

export {
  createUniversalStateFromEditor,
  runUdeTransactionOnEditor,
  createUniversalStateFromV2Session,
  runUdeTransactionOnV2Session,
} from "./adapters";

export {
  INHERITED_PARAGRAPH_ATTR_KEYS,
  extractInheritedParagraphAttrs,
  extractDominantRunMarks,
  applyParagraphStylePatch,
  resolveEffectiveBlockStyle,
  type StyleRegistryCascadeEntry,
  type ResolvedBlockStyleView,
} from "./styleCascade";

export {
  collectUsedIds,
  buildBlockNodeFromSpec,
  applySingleBlockOrObjectOperation,
  normalizeFunctionPlotInput,
  UDE_IMPLEMENTED_BLOCK_NODE_TYPES,
  UDE_IMPLEMENTED_VISUAL_KINDS,
  type NormalizedFunctionPlotSpec,
  type UsedIdsPool,
  type SingleOpApplyResult,
} from "./blockAndObjectOps";

export {
  UDE_IMPLEMENTED_ALL_OPS,
  registerDynamicUdeDomainSpec,
  collectUdeCatalogManifest,
  listDeclaredCatalogOps,
  getDeclaredBlockNodeTypes,
  getDeclaredVisualKinds,
  verifyCatalogMatchesImplementation,
  syncUdeOpCatalogNow,
  type UdeCatalogOpEntry,
  type UdeCatalogDomainEntry,
  type UdeCatalogManifest,
} from "./catalogRegistry";

export {
  cloneSideState,
  createDefaultSection,
  createDefaultSideState,
  headerFooterUri,
  applySingleSideDomainOperation,
  type BodyBatchRunner,
  type SideDomainApplyResult,
} from "./sideDomains";

export {
  buildDocumentOutline,
  queryBlocks,
  querySpans,
  queryTableCells,
  type BlockQueryFilter,
  type BlockQueryHit,
  type OutlineHeadingNode,
  type SpanQueryFilter,
  type SpanQueryHit,
  type TableCellQueryFilter,
  type TableCellQueryHit,
} from "./queryEngine";

export {
  projectLayoutGeometryFeedback,
  projectDocumentOverview,
  projectBlocksWithDeltaStyle,
  type LayoutBlockMetric,
  type LayoutGeometryMetrics,
  type LayoutGeometryFeedback,
  type DeltaBlockProjection,
  type DocumentOverviewProjection,
  type ProjectBlocksOptions,
} from "./projector";

export {
  lintDocxUniversalState,
  type UdeLintRuleId,
  type UdeLintSeverity,
  type UdeLintIssue,
  type UdeLintReport,
} from "./linter";
