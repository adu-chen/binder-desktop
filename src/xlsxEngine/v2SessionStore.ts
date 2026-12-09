import { notifyExternalSessionChange } from "../services/edSessionAdapter";
import type { XlsxSessionSnapshot } from "../services/xlsxService";

export interface XlsxCell {
  ref: string;
  row: number;
  col: number;
  value: string;
  formula?: string;
  type?: string;
  styleIndex?: number;
}

export interface XlsxSheet {
  name: string;
  sheetId: string;
  partPath: string;
  cells: Record<string, XlsxCell>;
  maxRow: number;
  maxCol: number;
}

export interface XlsxWorkbook {
  sheets: XlsxSheet[];
}

export interface XlsxV2SessionEntry {
  baseBytes: Uint8Array;
  baseline: number | string | null;
  workbook: XlsxWorkbook;
  /** 按 `${sheet.partPath}::${cellRef}` 索引的单元格覆写（LogicalState 脏态，不落盘）。 */
  cellOverrides: Record<string, string>;
  dirty: boolean;
  revision: number;
  /** Rust 后端权威工作簿会话快照（存在时以 Rust 会话作为唯一真源）。 */
  rustSnapshot?: XlsxSessionSnapshot;
}

const sessions = new Map<string, XlsxV2SessionEntry>();

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-262
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PartPathAndCellRef | out=CellOverrideKey | does_not=own_decision
 */
export function xlsxCellOverrideKey(partPath: string, cellRef: string): string {
  return `${partPath}::${cellRef.toUpperCase()}`;
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-130, BR-ED-DATA-003-DATA-ED-ED-EDIT-130
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-DOC-007
 * boundary: in=relPathBaseXlsxBytesAndBaseline | out=inMemoryBXlsxSessionState | does_not=write_disk_or_mutate_native_xlsx
 */
export function setXlsxV2BaseSession(
  relPath: string,
  baseBytes: Uint8Array,
  baseline: number | string | null,
  workbook: XlsxWorkbook,
): XlsxV2SessionEntry {
  const existing = sessions.get(relPath);
  const entry: XlsxV2SessionEntry = {
    baseBytes,
    baseline,
    workbook,
    cellOverrides: existing?.dirty ? { ...existing.cellOverrides } : {},
    dirty: Boolean(existing?.dirty),
    revision: (existing?.revision ?? 0) + 1,
  };
  sessions.set(relPath, entry);
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-378
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=WorkbookRelPath | out=XlsxV2SessionEntryOrNull | does_not=own_decision
 */
export function getXlsxV2Session(relPath: string): XlsxV2SessionEntry | null {
  return sessions.get(relPath) ?? null;
}

/**
 * 同步 Rust 后端权威工作簿会话快照到前端 `edSessionAdapter` 状态投影（脏态红点、Save All、关闭前确认共享）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-345
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSnapshot | out=XlsxV2SessionEntry | does_not=dirty_disk_content
 */
export function syncXlsxRustSession(
  relPath: string,
  snapshot: XlsxSessionSnapshot,
): XlsxV2SessionEntry {
  const existing = sessions.get(relPath);
  const entry: XlsxV2SessionEntry = {
    baseBytes: existing?.baseBytes ?? new Uint8Array(0),
    baseline: snapshot.diskBaselineSha256,
    workbook: existing?.workbook ?? { sheets: [] },
    cellOverrides: {},
    dirty: snapshot.dirty,
    revision: snapshot.revision,
    rustSnapshot: snapshot,
  };
  sessions.set(relPath, entry);
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-451
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathPartAndCellValue | out=CellOverrideUpdated | effect=memory | does_not=own_db_truth
 */
export function updateXlsxCellOverride(
  relPath: string,
  partPath: string,
  cellRef: string,
  nextRawInput: string,
): XlsxV2SessionEntry | null {
  const entry = sessions.get(relPath);
  if (!entry) return null;
  const key = xlsxCellOverrideKey(partPath, cellRef);
  entry.cellOverrides = { ...entry.cellOverrides, [key]: nextRawInput };
  entry.dirty = true;
  entry.revision += 1;
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-API-ED-ED-EDIT-359
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPathAndSavedBytes | out=CommittedXlsxSession | does_not=own_decision
 */
export function commitXlsxV2SavedBytes(
  relPath: string,
  nextBytes: Uint8Array,
  nextBaseline: number | string,
  nextWorkbook: XlsxWorkbook,
): XlsxV2SessionEntry {
  const existing = sessions.get(relPath);
  const entry: XlsxV2SessionEntry = {
    baseBytes: nextBytes,
    baseline: nextBaseline,
    workbook: nextWorkbook,
    cellOverrides: {},
    dirty: false,
    revision: (existing?.revision ?? 0) + 1,
  };
  sessions.set(relPath, entry);
  notifyExternalSessionChange();
  return entry;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-452
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=RelPath | out=ClearedXlsxSession | effect=memory | does_not=own_db_truth
 */
export function clearXlsxV2Session(relPath: string): void {
  if (sessions.delete(relPath)) {
    notifyExternalSessionChange();
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-453
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=AllXlsxSessionsCleared | effect=memory | does_not=own_db_truth
 */
export function clearAllXlsxV2Sessions(): void {
  if (sessions.size > 0) {
    sessions.clear();
    notifyExternalSessionChange();
  }
}

/** 列出全部处于脏态（dirty=true）的 BXlsx 会话路径（供 edSessionAdapter / saveAll / 脏态守卫复用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-421
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=DirtyXlsxPathList | does_not=own_decision
 */
export function listDirtyXlsxV2Paths(): string[] {
  const out: string[] = [];
  for (const [relPath, entry] of sessions.entries()) {
    if (entry.dirty) out.push(relPath);
  }
  return out;
}

/** 列出全部已缓存的 BXlsx 会话路径（含干净会话，供目录删除等前缀清理使用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-422
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=XlsxSessionPathList | does_not=own_decision
 */
export function listXlsxV2SessionPaths(): string[] {
  return Array.from(sessions.keys());
}

/** 读取单元格当前有效输入文本（优先内存覆写，其次原公式 `=…`，再次单元格值）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-263
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SheetCellAndOverrides | out=EffectiveCellInput | does_not=own_decision
 */
export function getEffectiveCellInput(
  sheet: XlsxSheet,
  cellRef: string,
  cellOverrides: Record<string, string>,
): string {
  const upper = cellRef.toUpperCase();
  const key = xlsxCellOverrideKey(sheet.partPath, upper);
  if (key in cellOverrides) return cellOverrides[key]!;
  const cell = sheet.cells[upper];
  if (!cell) return "";
  if (cell.formula !== undefined) return `=${cell.formula}`;
  return cell.value;
}
