import { invoke } from "@tauri-apps/api/core";
import type { CSSProperties } from "react";

/**
 * 标准 XLSX 工作簿前端 IPC 服务（ED-EDIT / DE-DIFF / WS-MANAGE · BR-ED-DATA-011 / BR-WS-DATA-004 / BR-DE-DATA-004）。
 * 所有读写、事务提交、撤销/重做、Diff 提案裁决与原子保存均经统一 `dispatch` 路由到 Rust 后端唯一权威会话。
 */

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

let seq = 0;
async function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `xlsx-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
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
  revision: number;
  persistedRevision: number;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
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
  row: number;
  col: number;
  address: string;
  before: string;
  after: string;
}

export type XlsxProposalState = "pending" | "accepted" | "rejected" | "expired";

export interface XlsxProposal {
  planId: string;
  workspaceId: string;
  relPath: string;
  sessionId: string;
  generation: number;
  baseRevision: number;
  summary: string;
  sheetId: string;
  sheetName: string;
  targetRangeA1: string;
  affectedCount: number;
  patches: XlsxCellPatch[];
  samples: XlsxDryRunSample[];
  state: XlsxProposalState;
  expiredReason?: string;
  stage: string;
}

export interface XlsxAdjudicationResult {
  proposal: XlsxProposal;
  idempotentHit: boolean;
  session?: XlsxSessionSnapshot;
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
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("binder:timeline-changed", { detail: { path: res.relPath } }));
  }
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
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("binder:timeline-changed", { detail: { path: res.relPath } }));
  }
  return res;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-301
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=EditableXlsxRelPathAndForceReloadFlag | out=AuthoritativeRustXlsxSessionSnapshot | effect=ipc | does_not=createLocalDuplicateSession
 */
export async function openXlsxSession(
  relPath: string,
  forceReload = false,
): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_open_session", { relPath, forceReload });
}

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

export async function undoXlsxSession(relPath: string): Promise<XlsxMutationResult> {
  return callCommand<XlsxMutationResult>("ed.xlsx_undo", { relPath });
}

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
}): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_set_layout", params);
}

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

export async function addXlsxSheet(relPath: string, sheetName: string): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_add_sheet", { relPath, sheetName });
}

export async function renameXlsxSheet(
  relPath: string,
  sheetId: string,
  newName: string,
): Promise<XlsxSessionSnapshot> {
  return callCommand<XlsxSessionSnapshot>("ed.xlsx_rename_sheet", { relPath, sheetId, newName });
}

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
  const res = await callCommand<{ proposals: XlsxProposal[] }>("de.xlsx_list_proposals", { relPath });
  return res.proposals ?? [];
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

/** 0-based 列索引转 A1 列名（0 -> A, 25 -> Z, 26 -> AA）。 */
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
export function formatA1Address(row: number, col: number): string {
  return `${colIndexToLetters0(col)}${row + 1}`;
}

/** 提取单元格供编辑栏/输入框使用的原始文本（公式带 `=` 前缀）。 */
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

/** 依据 `XlsxStyleDef.numFmt` / `numFmtId` 格式化数值展示。 */
export function formatNumberWithStyle(num: number, style?: XlsxStyleDef): string {
  if (!Number.isFinite(num)) return String(num);
  const fmt = style?.numFmt ?? "";
  const id = style?.numFmtId;
  // 百分比：0% / 0.0% / 0.00% (builtin 9, 10)
  if (id === 9 || /^0%$/.test(fmt)) {
    return `${Math.round(num * 100)}%`;
  }
  if (id === 10 || /0\.0+%/.test(fmt)) {
    const dec = (fmt.match(/0\.(0+)%/)?.[1]?.length) ?? 2;
    return `${(num * 100).toFixed(dec)}%`;
  }
  // 货币符号检测（¥ / ￥ / $ / €）
  const currencyPrefix = fmt.includes("¥") || fmt.includes("￥")
    ? "¥"
    : fmt.includes("$")
      ? "$"
      : fmt.includes("€")
        ? "€"
        : "";
  // 千分位 / 小数位检测（builtin 2=0.00, 3=#,##0, 4=#,##0.00）
  const hasComma = id === 3 || id === 4 || fmt.includes("#,##");
  const decMatch = fmt.match(/\.([0#]+)/);
  const decimals = decMatch ? decMatch[1].length : id === 2 || id === 4 ? 2 : id === 3 ? 0 : undefined;
  if (hasComma || currencyPrefix || decimals !== undefined) {
    const formatted = num.toLocaleString("zh-CN", {
      useGrouping: hasComma,
      minimumFractionDigits: decimals ?? 0,
      maximumFractionDigits: decimals ?? 4,
    });
    return `${currencyPrefix}${formatted}`;
  }
  return String(num);
}

/** 计算单元格在网格中的最终展示文本（公式优先显示 W4 验证值或缓存值）。 */
export function formatCellDisplay(cell: XlsxCell | undefined, style?: XlsxStyleDef): string {
  if (!cell) return "";
  if (cell.formula && cell.cacheState === "needs_recalc" && cell.value.kind === "empty") {
    return `=${cell.formula}`;
  }
  switch (cell.value.kind) {
    case "empty":
      return cell.formula ? `=${cell.formula}` : "";
    case "text":
      return cell.value.value;
    case "number":
      return formatNumberWithStyle(cell.value.value, style);
    case "bool":
      return cell.value.value ? "TRUE" : "FALSE";
    case "error":
      return cell.value.value;
  }
}

/** 将 `XlsxStyleDef` 映射为网格单元格 CSSProperties。 */
export function styleDefToCss(style?: XlsxStyleDef): CSSProperties {
  if (!style) return {};
  const css: CSSProperties = {};
  if (style.fontFamily) css.fontFamily = style.fontFamily;
  if (style.fontSize) css.fontSize = `${Math.max(10, Math.min(28, Math.round(style.fontSize * 1.25)))}px`;
  if (style.bold) css.fontWeight = 600;
  if (style.italic) css.fontStyle = "italic";
  if (style.textColor) css.color = style.textColor;
  if (style.bgColor) css.backgroundColor = style.bgColor;
  if (style.hAlign === "center" || style.hAlign === "right" || style.hAlign === "left") {
    css.textAlign = style.hAlign;
  }
  if (style.vAlign === "top") css.verticalAlign = "top";
  else if (style.vAlign === "bottom") css.verticalAlign = "bottom";
  else if (style.vAlign === "center") css.verticalAlign = "middle";
  if (style.wrapText) {
    css.whiteSpace = "pre-wrap";
    css.wordBreak = "break-word";
  }
  const b = "1px solid #9ca3af";
  if (style.borderTop) css.borderTop = b;
  if (style.borderRight) css.borderRight = b;
  if (style.borderBottom) css.borderBottom = b;
  if (style.borderLeft) css.borderLeft = b;
  return css;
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
