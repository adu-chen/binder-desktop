import type { XlsxAffectedCell, XlsxCell, XlsxMergeRange } from "../../services/xlsxService";
import type { GridRange } from "./LayoutIndex";

/**
 * M5 · 稀疏工作表单元格缓存、合并区空间索引与选区聚合快显（TileCache）
 */

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-275
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RowAndColumnIndex | out=CellKey | does_not=own_decision
 */
export function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export interface SelectionAggregateStats {
  count: number;
  numericCount: number;
  sum: number;
  average: number | null;
  min: number | null;
  max: number | null;
}

/**
 * 跨表 affectedCells 分发：按 `sheetId` 分组应用到已加载的内存模型。
 * 未建立模型的表不缓存任何值，切表时由权威会话重新读取，避免写入过期快照。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-018-EFFECT-ED-ED-EDIT-493
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-018
 * boundary: in=ModelMapAndAffectedCells | out=ModelsUpdated | effect=memory | does_not=own_db_truth
 */
export function applyAffectedAcrossModels(
  models: ReadonlyMap<string, SheetDataModel>,
  affected: readonly XlsxAffectedCell[],
): void {
  if (affected.length === 0) return;
  const bySheet = new Map<string, XlsxAffectedCell[]>();
  for (const cell of affected) {
    const list = bySheet.get(cell.sheetId);
    if (list) list.push(cell);
    else bySheet.set(cell.sheetId, [cell]);
  }
  for (const [sheetId, cells] of bySheet) {
    models.get(sheetId)?.applyAffected(cells);
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-018-RB-ED-ED-EDIT-361
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-018
 * boundary: in=SheetDataInput | out=SheetDataModelInstance | does_not=own_decision
 */
export class SheetDataModel {
  readonly sheetId: string;
  private cells = new Map<string, XlsxCell>();
  private merges: XlsxMergeRange[];
  private mergeByCell = new Map<string, XlsxMergeRange>();
  private mergeByAnchor = new Map<string, XlsxMergeRange>();
  private loadedTiles = new Set<string>();

  constructor(sheetId: string, merges: readonly XlsxMergeRange[] = []) {
    this.sheetId = sheetId;
    this.merges = [...merges];
    this.rebuildMergeIndex();
  }

  private rebuildMergeIndex(): void {
    this.mergeByCell.clear();
    this.mergeByAnchor.clear();
    for (const m of this.merges) {
      this.mergeByAnchor.set(cellKey(m.startRow, m.startCol), m);
      for (let r = m.startRow; r <= m.endRow; r += 1) {
        for (let c = m.startCol; c <= m.endCol; c += 1) {
          this.mergeByCell.set(cellKey(r, c), m);
        }
      }
    }
  }

  getCell(row: number, col: number): XlsxCell | undefined {
    return this.cells.get(cellKey(row, col));
  }

  get cellCount(): number {
    return this.cells.size;
  }

  getAllMerges(): readonly XlsxMergeRange[] {
    return this.merges;
  }

  setMerges(nextMerges: readonly XlsxMergeRange[]): void {
    this.merges = [...nextMerges];
    this.rebuildMergeIndex();
  }

  getMergeAnchor(row: number, col: number): XlsxMergeRange | undefined {
    return this.mergeByAnchor.get(cellKey(row, col));
  }

  getMergeContaining(row: number, col: number): XlsxMergeRange | undefined {
    return this.mergeByCell.get(cellKey(row, col));
  }

  isMergeCoveredNonAnchor(row: number, col: number): boolean {
    const m = this.mergeByCell.get(cellKey(row, col));
    if (!m) return false;
    return m.startRow !== row || m.startCol !== col;
  }

  /** 将坐标归一化到合并区左上角锚格（点击合并区任意子格即选中该锚格）。 */
  resolveAnchor(row: number, col: number): { row: number; col: number } {
    const m = this.mergeByCell.get(cellKey(row, col));
    return m ? { row: m.startRow, col: m.startCol } : { row, col };
  }

  /** 将矩形选区自动扩张至完整包裹所触及的合并区域（Excel 标准选区行为）。 */
  expandRangeForMerges(range: GridRange): GridRange {
    let { startRow, startCol, endRow, endCol } = range;
    let changed = true;
    let guard = 0;
    while (changed && guard < 12) {
      changed = false;
      guard += 1;
      for (const m of this.merges) {
        const overlaps =
          m.startRow <= endRow &&
          m.endRow >= startRow &&
          m.startCol <= endCol &&
          m.endCol >= startCol;
        if (overlaps) {
          if (m.startRow < startRow) {
            startRow = m.startRow;
            changed = true;
          }
          if (m.startCol < startCol) {
            startCol = m.startCol;
            changed = true;
          }
          if (m.endRow > endRow) {
            endRow = m.endRow;
            changed = true;
          }
          if (m.endCol > endCol) {
            endCol = m.endCol;
            changed = true;
          }
        }
      }
    }
    return { startRow, startCol, endRow, endCol };
  }

  mergeRangeResult(cells: readonly XlsxCell[]): void {
    for (const c of cells) {
      if (c.value.kind === "empty" && !c.formula && c.styleIndex === undefined) {
        this.cells.delete(cellKey(c.row, c.col));
      } else {
        this.cells.set(cellKey(c.row, c.col), c);
      }
    }
  }

  applyAffected(affected: readonly XlsxAffectedCell[]): void {
    for (const ac of affected) {
      if (ac.sheetId !== this.sheetId) continue;
      const k = cellKey(ac.row, ac.col);
      if (ac.value.kind === "empty" && !ac.formula && ac.styleIndex === undefined) {
        this.cells.delete(k);
      } else {
        this.cells.set(k, {
          row: ac.row,
          col: ac.col,
          address: ac.address,
          value: ac.value,
          formula: ac.formula,
          cacheState: ac.cacheState,
          styleIndex: ac.styleIndex,
        });
      }
    }
  }

  markTileLoaded(tileRow: number, tileCol: number): void {
    this.loadedTiles.add(`${tileRow}:${tileCol}`);
  }

  isTileLoaded(tileRow: number, tileCol: number): boolean {
    return this.loadedTiles.has(`${tileRow}:${tileCol}`);
  }

  /**
   * 使指定矩形范围覆盖的 tile 失效（后端结构性变更 / 排序后重读）。
   * 同时丢弃范围内的缓存单元格与 tile 标记，下一次 `ensureTilesLoaded` 会重新向会话取数。
   */
  invalidateRange(range: GridRange, tileRows: number, tileCols: number): void {
    const startRow = Math.max(0, range.startRow);
    const startCol = Math.max(0, range.startCol);
    const endRow = Math.max(startRow, range.endRow);
    const endCol = Math.max(startCol, range.endCol);
    if (tileRows > 0 && tileCols > 0) {
      const tr0 = Math.floor(startRow / tileRows);
      const tr1 = Math.floor(endRow / tileRows);
      const tc0 = Math.floor(startCol / tileCols);
      const tc1 = Math.floor(endCol / tileCols);
      for (let tr = tr0; tr <= tr1; tr += 1) {
        for (let tc = tc0; tc <= tc1; tc += 1) {
          this.loadedTiles.delete(`${tr}:${tc}`);
        }
      }
    }
    for (let r = startRow; r <= endRow; r += 1) {
      for (let c = startCol; c <= endCol; c += 1) {
        this.cells.delete(cellKey(r, c));
      }
    }
  }

  clear(): void {
    this.cells.clear();
    this.loadedTiles.clear();
  }

  /** 实时计算选区聚合指标（供底部状态栏显示：计数 / 求和 / 平均 / 最大 / 最小）。 */
  computeSelectionStats(ranges: readonly GridRange[]): SelectionAggregateStats {
    let count = 0;
    let numericCount = 0;
    let sum = 0;
    let min: number | null = null;
    let max: number | null = null;
    const visited = new Set<string>();
    const MAX_SCAN = 20000;

    for (const r of ranges) {
      const rows = Math.min(r.endRow, r.startRow + 2000);
      const cols = Math.min(r.endCol, r.startCol + 200);
      for (let row = r.startRow; row <= rows; row += 1) {
        for (let col = r.startCol; col <= cols; col += 1) {
          if (visited.size >= MAX_SCAN) break;
          const k = cellKey(row, col);
          if (visited.has(k)) continue;
          visited.add(k);
          const cell = this.cells.get(k);
          if (!cell || cell.value.kind === "empty") continue;
          count += 1;
          if (cell.value.kind === "number" && Number.isFinite(cell.value.value)) {
            const v = cell.value.value;
            numericCount += 1;
            sum += v;
            min = min === null ? v : Math.min(min, v);
            max = max === null ? v : Math.max(max, v);
          }
        }
      }
    }

    return {
      count,
      numericCount,
      sum,
      average: numericCount > 0 ? sum / numericCount : null,
      min,
      max,
    };
  }
}
