import { emitBinderEvent } from "./binderEvents";
import { callCommand as callIpcCommand } from "./ipcClient";

/**
 * 标准 XLSX 工作簿前端 IPC 服务（ED-EDIT / DE-DIFF / WS-MANAGE · BR-ED-DATA-011 / BR-WS-DATA-004 / BR-DE-DATA-004）。
 * 所有读写、事务提交、撤销/重做、Diff 提案裁决与原子保存均经统一 `dispatch` 路由到 Rust 后端唯一权威会话。
 */

function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "xlsx");
}

export type XlsxCellValue =
  | { kind: "empty" }
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  | { kind: "bool"; value: boolean }
  | { kind: "error"; value: string };

export type FormulaCacheState = "verified" | "original_cache" | "needs_recalc" | "error";

export interface XlsxStyleDef {
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  textColor?: string;
  bgColor?: string;
  borderTop?: boolean;
  borderRight?: boolean;
  borderBottom?: boolean;
  borderLeft?: boolean;
  borderTopStyle?: string;
  borderRightStyle?: string;
  borderBottomStyle?: string;
  borderLeftStyle?: string;
  borderColor?: string;
  hAlign?: string;
  vAlign?: string;
  wrapText?: boolean;
  indent?: number;
  textRotation?: number;
  numFmtId?: number;
  numFmt?: string;
}

export interface XlsxCell {
  row: number;
  col: number;
  address: string;
  value: XlsxCellValue;
  formula?: string;
  cacheState?: FormulaCacheState;
  styleIndex?: number;
}

export interface XlsxMergeRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
  refA1: string;
}

export interface XlsxConditionalFormatDef {
  sqref: string;
  kind: "data_bar" | "color_scale" | "highlight_gt" | "highlight_lt";
  color?: string;
  lowColor?: string;
  midColor?: string;
  highColor?: string;
  threshold?: number;
  bgColor?: string;
  textColor?: string;
}

export interface XlsxChartDef {
  id: string;
  kind: "bar" | "hbar" | "line" | "area" | "pie" | "doughnut" | "scatter";
  title: string;
  rangeRef: string;
  x: number;
  y: number;
  width: number;
  height: number;
  showLegend?: boolean;
  showDataLabels?: boolean;
  showGridlines?: boolean;
  transpose?: boolean;
  paletteIdx?: number;
  readOnly?: boolean;
  external?: boolean;
  seriesNames?: string[];
}

export interface XlsxPageSetup {
  orientation?: "portrait" | "landscape";
  paperSize?: "A4" | "A3" | "A5" | "B5" | "Letter";
  margin?: "normal" | "narrow" | "wide";
  fitToPage?: "auto" | "fit_width" | "fit_height" | "fit_one";
  printArea?: string;
  /** WP-2.3：`_xlnm.Print_Titles` 归一化区间（如 `1:2`），打印预览据此逐页重复表头行。 */
  printTitles?: string;
}

export interface XlsxSheetMeta {
  sheetId: string;
  name: string;
  partPath: string;
  rowCount: number;
  colCount: number;
  protected: boolean;
  merges: XlsxMergeRange[];
  colWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
  freezeRow?: number;
  freezeCol?: number;
  hiddenRows?: number[];
  hiddenCols?: number[];
  tabColor?: string;
  autoFilterRef?: string;
  dataValidations?: Array<{ sqref: string; options: string[] }>;
  conditionalFormats?: XlsxConditionalFormatDef[];
  charts?: XlsxChartDef[];
  pageSetup?: XlsxPageSetup;
  pivotTables?: XlsxPivotTableMeta[];
}

export interface XlsxPivotTableMeta {
  name: string;
  locationRef: string;
  rowFieldCount?: number;
  colFieldCount?: number;
  valueFields?: string[];
}

export interface XlsxWorkbookOverview {
  date1904: boolean;
  workbookProtected: boolean;
  sheets: XlsxSheetMeta[];
  sha256: string;
  styles?: XlsxStyleDef[];
}

export interface XlsxSessionSnapshot {
  sessionId: string;
  generation: number;
  workspaceId: string;
  artifactId: string;
  relPath: string;
  sourceRelPath?: string;
  readOnly?: boolean;
  revision: number;
  persistedRevision: number;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  pendingProposalIds?: string[];
  recoveredFromWal?: boolean;
  /** 崩溃恢复可观测状态：recovered / discarded_*（缺失表示未发生 WAL 恢复）。 */
  walRecovery?: string | null;
  diskBaselineSha256: string;
  overview: XlsxWorkbookOverview;
}

export interface XlsxRangeReadResult {
  sheetId: string;
  sheetName: string;
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  totalRows: number;
  totalCols: number;
  truncated: boolean;
  cells: XlsxCell[];
}

export type XlsxCellPatch =
  | { sheetId: string; row: number; col: number; op: "set_value"; value: XlsxCellValue }
  | { sheetId: string; row: number; col: number; op: "set_formula"; formula: string }
  | { sheetId: string; row: number; col: number; op: "set_style"; styleIndex: number }
  | { sheetId: string; row: number; col: number; op: "clear" };

export interface XlsxAffectedCell {
  sheetId: string;
  row: number;
  col: number;
  address: string;
  value: XlsxCellValue;
  formula?: string;
  cacheState?: FormulaCacheState;
  styleIndex?: number;
}

export interface XlsxMutationResult {
  session: XlsxSessionSnapshot;
  idempotentHit: boolean;
  affectedCells: XlsxAffectedCell[];
}

export interface XlsxSessionSaveResult {
  session: XlsxSessionSnapshot;
  saved: {
    sha256: string;
    baseline: number;
    alreadyCommitted: boolean;
  };
  report?: {
    patchedCells: number;
    invalidatedFormulaCaches: number;
    touchedParts: string[];
    newSha256: string;
  };
}

export interface XlsxCreateResult {
  relPath: string;
  sourceRelPath?: string;
  artifactId: string;
  kind: string;
  baselineSha256: string;
}

export interface XlsxDryRunSample {
  sheetId: string;
  sheetName?: string;
  row: number;
  col: number;
  address: string;
  beforeValue?: XlsxCellValue;
  beforeFormula?: string;
  afterValue?: XlsxCellValue;
  afterFormula?: string;
  afterCacheState?: FormulaCacheState;
  beforeDisplay?: string;
  afterDisplay?: string;
  /** 旧版兼容字段（WP-1.3a 起后端权威提供 `beforeDisplay`/`afterDisplay` 与类型化 `beforeValue`/`afterValue`）。 */
  before?: string;
  after?: string;
}

/** 将 `XlsxDryRunSample` 的 before/after 统一渲染为人类可读文本，杜绝 `(空) → (空)` 失真。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-405
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=XlsxDryRunResult | out=DryRunSideText | does_not=own_decision
 */
export function formatXlsxDryRunSide(
  sample: XlsxDryRunSample,
  side: "before" | "after",
): string {
  const display = side === "before" ? sample.beforeDisplay : sample.afterDisplay;
  if (typeof display === "string" && display.trim() !== "") return display;
  const formula = side === "before" ? sample.beforeFormula : sample.afterFormula;
  const val = side === "before" ? sample.beforeValue : sample.afterValue;
  if (typeof formula === "string" && formula.trim() !== "") {
    const f = formula.trim().startsWith("=") ? formula.trim() : `=${formula.trim()}`;
    if (val && val.kind !== "empty") {
      const vStr = val.kind === "bool" ? (val.value ? "TRUE" : "FALSE") : String(val.value);
      return `${f} (${vStr})`;
    }
    return f;
  }
  if (val) {
    if (val.kind === "empty") return "（空）";
    if (val.kind === "bool") return val.value ? "TRUE" : "FALSE";
    return String(val.value);
  }
  const legacy = side === "before" ? sample.before : sample.after;
  if (typeof legacy === "string" && legacy.trim() !== "") return legacy;
  return "（空）";
}

export type XlsxProposalState = "pending" | "accepted" | "rejected" | "expired";

export interface XlsxProposalLayoutView {
  colWidths?: Record<string, number> | null;
  rowHeights?: Record<string, number> | null;
  freezeRow?: number | null;
  freezeCol?: number | null;
  hiddenRows?: number[] | null;
  hiddenCols?: number[] | null;
  tabColor?: string | null;
  autoFilterRef?: string | null;
  dataValidations?: unknown[] | null;
  conditionalFormats?: unknown[] | null;
  charts?: unknown[] | null;
  pageSetup?: unknown | null;
}

export interface XlsxProposalOpView {
  opKind?: string;
  sheetId?: string;
  patches?: XlsxCellPatch[];
  beforeMerges?: unknown[] | null;
  afterMerges?: unknown[] | null;
  before?: XlsxProposalLayoutView | null;
  after?: XlsxProposalLayoutView | null;
  summary?: string;
}

export interface XlsxProposal {
  planId: string;
  workspaceId: string;
  relPath: string;
  sessionId: string;
  generation: number;
  baseRevision: number;
  draftTxId?: string;
  resultingRevision?: number;
  chatSessionId?: string;
  turnId?: string;
  taskRunId?: string;
  summary: string;
  sheetId: string;
  sheetName: string;
  targetRangeA1: string;
  touchedSheets?: string[];
  affectedCount: number;
  patches: XlsxCellPatch[];
  /** WP-3.3：草稿事务的 journal 算子（结构/布局/对象类提案的可读摘要来源）。 */
  ops?: XlsxProposalOpView[];
  samples: XlsxDryRunSample[];
  state: XlsxProposalState;
  draftApplied?: boolean;
  hasStructuralOrLayout?: boolean;
  expiredReason?: string;
  stage: string;
}

export interface XlsxAdjudicationResult {
  proposal: XlsxProposal;
  idempotentHit: boolean;
  session?: XlsxSessionSnapshot;
  affectedCells?: XlsxAffectedCell[];
  fullReloadNeeded?: boolean;
}

/**
 * @GOV
 * codes:    BR-WS-DATA-004-API-WS-WS-SAVE-301
 * type:     API
 * chain:    WS-SAVE
 * rules:    BR-WS-DATA-004
 * boundary: in=NewXlsxRelPathAndOptionalSheetName | out=RegisteredEditableXlsxCreateResult | effect=ipc | does_not=overwriteExistingFile
 */
export async function createBlankXlsx(relPath: string, sheetName?: string): Promise<XlsxCreateResult> {
  const res = await callCommand<XlsxCreateResult>("ws.create_xlsx", {
    relPath,
    ...(sheetName ? { sheetName } : {}),
  });
  emitBinderEvent("binder:timeline-changed", { path: res.relPath });
  return res;
}

/**
 * @GOV
 * codes:    BR-WS-DATA-004-API-WS-WS-SAVE-302
 * type:     API
 * chain:    WS-SAVE
 * rules:    BR-WS-DATA-004
 * boundary: in=SourceXlsxRelPathAndOptionalTargetRelPath | out=RegisteredEditableXlsxCopyResult | effect=ipc | does_not=modifyReadOnlyOriginal
 */
export async function createXlsxCopy(
  sourceRelPath: string,
  targetRelPath?: string,
): Promise<XlsxCreateResult> {
  const res = await callCommand<XlsxCreateResult>("ws.create_xlsx_copy", {
    sourceRelPath,
    ...(targetRelPath ? { targetRelPath } : {}),
  });
  emitBinderEvent("binder:timeline-changed", { path: res.relPath });
  return res;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-301
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathForceReloadAndDiscardUnsavedFlags | out=AuthoritativeRustXlsxSessionSnapshot | effect=ipc | does_not=createLocalDuplicateSessionOrDropDirtySessionWithoutExplicitDiscard
 */
export async function openXlsxSession(
  relPath: string,
  forceReload = false,
  discardUnsaved = false,
  readOnly = false,
): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_open_session", {
    relPath,
    forceReload,
    discardUnsaved,
    ...(readOnly ? { readOnly: true } : {}),
  });
}

/** 列出当前工作区所有未保存或含待审草稿的工作簿权威会话（含无头会话），供 Save All 与关闭守卫兜底。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-385
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkbookSessionStore | out=DirtyXlsxSessionList | does_not=own_decision
 */
export async function listDirtyXlsxSessions(): Promise<XlsxSessionSnapshot[]> {
  const res = await callCommand<{ sessions?: XlsxSessionSnapshot[] }>("ed.xlsx_list_dirty_sessions", {});
  return Array.isArray(res?.sessions) ? res.sessions : [];
}

export interface XlsxSortKey {
  /** 相对排序范围起始列的 0-based 列偏移。 */
  colOffset: number;
  ascending: boolean;
}

export interface XlsxSortRangeClause {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-323
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathSheetIdSortRangeKeysAndHeaderFlag | out=AuthoritativeXlsxMutationResultFromSessionSort | effect=ipc | does_not=sortFromFrontendTileSnapshotOrWriteDisk
 */
/** 在 Rust 权威会话内排序（数据源 = 磁盘基线 + 未保存增量，与前端 tile 加载无关）。 */
export async function sortXlsxRange(params: {
  relPath: string;
  sheetId: string;
  range: XlsxSortRangeClause;
  keys: XlsxSortKey[];
  hasHeader: boolean;
}): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_sort_range", params);
}

export interface XlsxDuplicateRemovalResult {
  mutation: XlsxMutationResult;
  removed: number;
  kept: number;
  hasHeader: boolean;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-335
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathSheetIdRangeAndHeaderFlag | out=XlsxDuplicateRemovalResultWithShiftedRows | effect=ipc | does_not=limitToLoadedViewport
 */
/** 全表去重：删除重复行并上移后续行，单事务可撤销。 */
export async function removeDuplicatesXlsxSession(params: {
  relPath: string;
  sheetId: string;
  range: XlsxSortRangeClause;
  hasHeader: boolean;
}): Promise<XlsxDuplicateRemovalResult> {
  return callCommand<XlsxDuplicateRemovalResult>("ed.xlsx_remove_duplicates", params);
}

export interface XlsxCsvExportResult {
  csv: string;
  rows: number;
  cols: number;
  truncated: boolean;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-333
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathSheetIdQueryAndReplacement | out=AuthoritativeXlsxMutationResultFromFullSheetReplace | effect=ipc | does_not=limitToLoadedViewport
 */
/** 全表大小写不敏感替换（权威会话范围，单事务可撤销）。 */
export async function replaceAllXlsxSession(params: {
  relPath: string;
  sheetId: string;
  query: string;
  replacement: string;
}): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_replace_all", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-334
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathAndSheetId | out=FullSheetCsvExportResult | effect=ipc | does_not=limitToLoadedViewportOrMutateSession
 */
/** 导出整张工作表为 CSV（权威会话范围）。 */
export async function exportXlsxCsv(relPath: string, sheetId: string): Promise<XlsxCsvExportResult> {
  return callCommand<XlsxCsvExportResult>("ed.xlsx_export_csv", { relPath, sheetId });
}

export interface XlsxRecalculateResult {
  session: XlsxSessionSnapshot;
  scannedSheets: number;
  verifiedFormulas: number;
  unsupportedFormulas: number;
  errorFormulas: number;
  truncated: boolean;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-324
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPath | out=XlsxRecalculateResultWithPreservedJournalOverlayAndDirtyState | effect=ipc | does_not=dropUnsavedEditsOrReloadFromDisk
 */
/** 内存级重算：保留未保存增量、撤销栈与脏态，仅重新执行公式求值并报告规模。 */
export async function recalculateXlsxSession(relPath: string): Promise<XlsxRecalculateResult> {
  return callCommand<XlsxRecalculateResult>("ed.xlsx_recalculate_session", { relPath });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-386
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndRangeQuery | out=XlsxSessionRangeData | does_not=own_decision
 */
export async function readXlsxSessionRange(params: {
  relPath: string;
  sheetId: string;
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  maxCells?: number;
}): Promise<{ revision: number; range: XlsxRangeReadResult }> {
  return callCommand<{ revision: number; range: XlsxRangeReadResult }>("ed.xlsx_read_range", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-302
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=XlsxTransactionRequestIdBaseRevisionAndPatches | out=AuthoritativeXlsxMutationResult | effect=ipc | does_not=mutateDiskBeforeExplicitSave
 */
export async function commitXlsxTransaction(params: {
  relPath: string;
  requestId: string;
  baseRevision: number;
  patches: XlsxCellPatch[];
}): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_commit_tx", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-336
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkbookRelPath | out=XlsxMutationResult | does_not=own_workbook_truth
 */
export async function undoXlsxSession(relPath: string): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_undo", { relPath });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-337
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkbookRelPath | out=XlsxMutationResult | does_not=own_workbook_truth
 */
export async function redoXlsxSession(relPath: string): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_redo", { relPath });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-303
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathAndOverrideFlag | out=AtomicXlsxSessionSaveResult | effect=ipc | does_not=overwriteExternalConflictWithoutOverride
 */
export async function saveXlsxSession(
  relPath: string,
  override = false,
): Promise<XlsxSessionSaveResult> {
  return callCommand<XlsxSessionSaveResult>("ed.xlsx_save_session", { relPath, override });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-338
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkbookRelPath | out=SessionClosedResult | does_not=own_workbook_truth
 */
export async function closeXlsxSession(relPath: string): Promise<{ closed: boolean }> {
  return callCommand<{ closed: boolean }>("ed.xlsx_close_session", { relPath });
}

export interface XlsxStylePatch {
  fontFamily?: string | null;
  fontSize?: number | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  textColor?: string | null;
  bgColor?: string | null;
  borderTop?: boolean;
  borderRight?: boolean;
  borderBottom?: boolean;
  borderLeft?: boolean;
  borderTopStyle?: string | null;
  borderRightStyle?: string | null;
  borderBottomStyle?: string | null;
  borderLeftStyle?: string | null;
  borderColor?: string | null;
  hAlign?: string | null;
  vAlign?: string | null;
  wrapText?: boolean;
  indent?: number | null;
  textRotation?: number | null;
  numFmtId?: number | null;
  numFmt?: string | null;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-304
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRangeAndStylePatch | out=AuthoritativeXlsxMutationResultWithUpdatedStyles | effect=ipc | does_not=writeDiskBeforeExplicitSave
 */
export async function applyXlsxStyle(params: {
  relPath: string;
  requestId: string;
  baseRevision: number;
  sheetId: string;
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  patch: XlsxStylePatch;
}): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_apply_style", params);
}

/**
 * WP-2.5B · 多区段样式补丁：斑马纹 / 仅外圈粗框线 / 格式刷多格平铺在同一会话事务内提交
 * （单 revision、单 journal，`⌘Z` 一步撤销）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-339
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndStyleBatch | out=XlsxMutationResult | does_not=own_workbook_truth
 */
export async function applyXlsxStyleBatch(params: {
  relPath: string;
  requestId: string;
  baseRevision: number;
  sheetId: string;
  ranges: Array<{
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
    patch: XlsxStylePatch;
  }>;
}): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_apply_style_batch", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-305
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRangeAndMergeFlag | out=UpdatedXlsxSessionSnapshotWithMerges | effect=ipc | does_not=writeDiskBeforeExplicitSave
 */
export async function setXlsxMerge(params: {
  relPath: string;
  baseRevision: number;
  sheetId: string;
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  merge: boolean;
}): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_set_merge", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-308
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxSheetLayoutOverrides | out=XlsxSessionSnapshotWithPersistedLayoutState | effect=ipc | does_not=writeDiskBeforeExplicitSave
 */
export async function setXlsxLayout(params: {
  relPath: string;
  sheetId: string;
  colWidths?: Record<string, number>;
  rowHeights?: Record<string, number>;
  freezeRow?: number;
  freezeCol?: number;
  hiddenRows?: number[];
  hiddenCols?: number[];
  tabColor?: string | null;
  autoFilterRef?: string | null;
  dataValidations?: Array<{ sqref: string; options: string[] }>;
  conditionalFormats?: XlsxConditionalFormatDef[];
  charts?: XlsxChartDef[];
  pageSetup?: XlsxPageSetup;
}): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_set_layout", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-340
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathSheetIdAndName | out=XlsxSessionSnapshot | does_not=own_workbook_truth
 */
export async function duplicateXlsxSheet(
  relPath: string,
  sheetId: string,
  newName: string,
): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_duplicate_sheet", { relPath, sheetId, newName });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-309
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRowOrColInsertDeleteDelta | out=XlsxSessionSnapshotWithShiftedCellsAndFormulas | effect=ipc | does_not=modifyReadOnlyOriginal
 */
export async function mutateXlsxGrid(params: {
  relPath: string;
  sheetId: string;
  axis: "row" | "col";
  atIndex: number;
  delta: number;
}): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_mutate_grid", params);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-341
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSheetName | out=XlsxSessionSnapshot | does_not=own_workbook_truth
 */
export async function addXlsxSheet(relPath: string, sheetName: string): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_add_sheet", { relPath, sheetName });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-342
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathSheetIdAndName | out=XlsxSessionSnapshot | does_not=own_workbook_truth
 */
export async function renameXlsxSheet(
  relPath: string,
  sheetId: string,
  newName: string,
): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_rename_sheet", { relPath, sheetId, newName });
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-343
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSheetId | out=XlsxSessionSnapshot | does_not=own_workbook_truth
 */
export async function deleteXlsxSheet(relPath: string, sheetId: string): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_delete_sheet", { relPath, sheetId });
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-API-DE-DE-DIFF-301
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=EditableXlsxRelPath | out=WorkbookPendingAndResolvedProposals | effect=ipc | does_not=mutateSessionOrDisk
 */
export async function listXlsxProposals(relPath: string): Promise<XlsxProposal[]> {
  const res = await callCommand<{ proposals?: XlsxProposal[] } | XlsxProposal[]>("de.xlsx_list_proposals", { relPath });
  if (Array.isArray(res)) return res;
  return res?.proposals ?? [];
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-API-DE-DE-DIFF-302
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=WorkbookProposalPlanId | out=AcceptedProposalAndUpdatedSessionSnapshot | effect=ipc | does_not=autoWriteDisk
 */
export async function acceptXlsxProposal(planId: string): Promise<XlsxAdjudicationResult> {
  return callCommand<XlsxAdjudicationResult>("de.xlsx_accept_proposal", { planId });
}

export async function rejectXlsxProposal(planId: string): Promise<XlsxAdjudicationResult> {
  return callCommand<XlsxAdjudicationResult>("de.xlsx_reject_proposal", { planId });
}

/**
 * @GOV
 * codes:    BR-DE-DATA-004-API-DE-DE-DIFF-304
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=WorkspaceScopeOnly | out=PendingXlsxProposalCountByRelPath | effect=ipc | does_not=mutateProposalOrSession
 */
/** 全工作区待裁决工作簿提案计数（`relPath -> count`），供侧边栏徽标。 */
export async function listXlsxProposalCounts(): Promise<Record<string, number>> {
  const res = await callCommand<{ counts: Record<string, number> }>(
    "de.xlsx_pending_proposal_counts",
    {},
  );
  return res.counts ?? {};
}

/** 0-based 列索引转 A1 列名（0 -> A, 25 -> Z, 26 -> AA）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-087
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ZeroBasedColumnIndex | out=ColumnLetters | does_not=own_decision
 */
export function colIndexToLetters0(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 0-based (row, col) 转 A1 地址。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-088
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RowAndColumnIndices | out=A1AddressText | does_not=own_decision
 */
export function formatA1Address(row: number, col: number): string {
  return `${colIndexToLetters0(col)}${row + 1}`;
}

/** 提取单元格供编辑栏/输入框使用的原始文本（公式带 `=` 前缀）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-094
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=XlsxCellData | out=CellEditText | does_not=own_decision
 */
export function cellToEditText(cell: XlsxCell | undefined): string {
  if (!cell) return "";
  if (cell.formula !== undefined && cell.formula !== "") {
    return cell.formula.startsWith("=") ? cell.formula : `=${cell.formula}`;
  }
  switch (cell.value.kind) {
    case "empty":
      return "";
    case "text":
      return cell.value.value;
    case "number":
      return String(cell.value.value);
    case "bool":
      return cell.value.value ? "TRUE" : "FALSE";
    case "error":
      return cell.value.value;
  }
}

/**
 * 将用户或粘贴的原始输入文本归一化为类型化 `XlsxCellPatch`：
 * - 空串 -> `clear`
 * - `=...` -> `set_formula`
 * - 前导零数字串（如 `"00123"`）或单引号前缀 -> 保持 `text`（防止前导零丢失）
 * - `TRUE`/`FALSE` -> `bool`
 * - 合法有限数字 -> `number`
 * - 其他 -> `text`
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-406
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawXlsxInput | out=XlsxStylePatch | does_not=own_decision
 */
export function normalizeRawInputToPatch(
  sheetId: string,
  row: number,
  col: number,
  raw: string,
): XlsxCellPatch {
  if (raw === "") {
    return { sheetId, row, col, op: "clear" };
  }
  if (raw.startsWith("=") && raw.length > 1) {
    return { sheetId, row, col, op: "set_formula", formula: raw };
  }
  if (raw.startsWith("'")) {
    return { sheetId, row, col, op: "set_value", value: { kind: "text", value: raw.slice(1) } };
  }
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE") {
    return { sheetId, row, col, op: "set_value", value: { kind: "bool", value: upper === "TRUE" } };
  }
  // 保留前导零文本（如 "00123"、"01"），不转为数字
  const hasLeadingZeroInt = /^-?0\d+$/.test(trimmed);
  if (!hasLeadingZeroInt && /^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) {
      return { sheetId, row, col, op: "set_value", value: { kind: "number", value: n } };
    }
  }
  return { sheetId, row, col, op: "set_value", value: { kind: "text", value: raw } };
}
