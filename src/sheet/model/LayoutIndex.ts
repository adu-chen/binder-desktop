/**
 * M5 · 电子表格像素布局引擎（LayoutIndex）
 * 维护行高、列宽、隐藏行列、缩放比例与四象限冻结边界，
 * 通过前缀和 + 二分查找提供 O(log N) 像素 ↔ 行列互查，支撑 10 万行 × 16,384 列丝滑滚动。
 */

export const DEFAULT_ROW_HEIGHT = 24;
export const DEFAULT_COL_WIDTH = 92;
export const ROW_HEADER_WIDTH = 46;
export const COL_HEADER_HEIGHT = 24;
export const MIN_COL_WIDTH = 28;
export const MAX_COL_WIDTH = 520;
export const MIN_ROW_HEIGHT = 18;
export const MAX_ROW_HEIGHT = 360;

export interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GridRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-018-RB-ED-ED-EDIT-362
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-018
 * boundary: in=SheetDataModel | out=LayoutIndexInstance | does_not=own_decision
 */
export class LayoutIndex {
  private _rowCount: number;
  private _colCount: number;
  private rowHeights: Float32Array;
  private colWidths: Float32Array;
  private rowPrefix: Float64Array;
  private colPrefix: Float64Array;
  private hiddenRows: Set<number>;
  private hiddenCols: Set<number>;
  private _freezeRows = 0;
  private _freezeCols = 0;
  private _zoom = 1;
  private _showHeaders = true;

  constructor(opts: {
    rowCount: number;
    colCount: number;
    colWidths?: Record<string, number>;
    rowHeights?: Record<string, number>;
    hiddenRows?: Iterable<number>;
    hiddenCols?: Iterable<number>;
    freezeRows?: number;
    freezeCols?: number;
    zoom?: number;
  }) {
    this._rowCount = Math.max(100, opts.rowCount);
    this._colCount = Math.max(26, opts.colCount);
    this.hiddenRows = new Set(opts.hiddenRows ?? []);
    this.hiddenCols = new Set(opts.hiddenCols ?? []);
    this._freezeRows = Math.max(0, Math.min(this._rowCount - 1, opts.freezeRows ?? 0));
    this._freezeCols = Math.max(0, Math.min(this._colCount - 1, opts.freezeCols ?? 0));
    this._zoom = Math.max(0.25, Math.min(4.0, opts.zoom ?? 1));

    this.rowHeights = new Float32Array(this._rowCount);
    this.colWidths = new Float32Array(this._colCount);
    this.rowPrefix = new Float64Array(this._rowCount + 1);
    this.colPrefix = new Float64Array(this._colCount + 1);

    for (let r = 0; r < this._rowCount; r += 1) {
      const raw = opts.rowHeights?.[String(r)];
      const h = raw ? Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, raw)) : DEFAULT_ROW_HEIGHT;
      this.rowHeights[r] = h;
    }
    for (let c = 0; c < this._colCount; c += 1) {
      const raw = opts.colWidths?.[String(c)];
      const w = raw ? Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, raw)) : DEFAULT_COL_WIDTH;
      this.colWidths[c] = w;
    }
    this.rebuildRowPrefix(0);
    this.rebuildColPrefix(0);
  }

  get rowCount(): number {
    return this._rowCount;
  }

  get colCount(): number {
    return this._colCount;
  }

  /**
   * 动态扩容：当需要的行/列数达到当前容量时，按 +100 行 / +20 列平滑扩展。
   * 保留既有行高、列宽、隐藏行列、冻结边界与缩放；返回是否实际扩容。
   */
  ensureCapacity(minRows: number, minCols: number): boolean {
    const requiredRows = Math.max(0, Math.floor(minRows));
    const requiredCols = Math.max(0, Math.floor(minCols));
    const nextRows =
      requiredRows >= this._rowCount
        ? Math.max(this._rowCount + 100, requiredRows + 100)
        : this._rowCount;
    const nextCols =
      requiredCols >= this._colCount
        ? Math.max(this._colCount + 20, requiredCols + 20)
        : this._colCount;
    if (nextRows === this._rowCount && nextCols === this._colCount) return false;

    const nextRowHeights = new Float32Array(nextRows);
    nextRowHeights.fill(DEFAULT_ROW_HEIGHT);
    nextRowHeights.set(this.rowHeights);
    const nextColWidths = new Float32Array(nextCols);
    nextColWidths.fill(DEFAULT_COL_WIDTH);
    nextColWidths.set(this.colWidths);

    this._rowCount = nextRows;
    this._colCount = nextCols;
    this.rowHeights = nextRowHeights;
    this.colWidths = nextColWidths;
    this.rowPrefix = new Float64Array(nextRows + 1);
    this.colPrefix = new Float64Array(nextCols + 1);
    this.rebuildRowPrefix(0);
    this.rebuildColPrefix(0);
    return true;
  }

  get zoom(): number {
    return this._zoom;
  }

  setZoom(nextZoom: number): void {
    const clamped = Math.max(0.25, Math.min(4.0, Number(nextZoom.toFixed(2))));
    if (clamped === this._zoom) return;
    this._zoom = clamped;
    this.rebuildRowPrefix(0);
    this.rebuildColPrefix(0);
  }

  get freezeRows(): number {
    return this._freezeRows;
  }

  get freezeCols(): number {
    return this._freezeCols;
  }

  setFreezePanes(rows: number, cols: number): void {
    this._freezeRows = Math.max(0, Math.min(this.rowCount - 1, rows));
    this._freezeCols = Math.max(0, Math.min(this.colCount - 1, cols));
  }

  setShowHeaders(show: boolean): void {
    this._showHeaders = show;
  }

  get headerWidth(): number {
    return this._showHeaders ? Math.round(ROW_HEADER_WIDTH * this._zoom) : 0;
  }

  get headerHeight(): number {
    return this._showHeaders ? Math.round(COL_HEADER_HEIGHT * this._zoom) : 0;
  }

  get freezeHeight(): number {
    return this.rowTop(this._freezeRows);
  }

  get freezeWidth(): number {
    return this.colLeft(this._freezeCols);
  }

  get totalHeight(): number {
    return this.rowPrefix[this.rowCount]!;
  }

  get totalWidth(): number {
    return this.colPrefix[this.colCount]!;
  }

  isRowHidden(row: number): boolean {
    return this.hiddenRows.has(row);
  }

  isColHidden(col: number): boolean {
    return this.hiddenCols.has(col);
  }

  setHiddenRows(rows: Iterable<number>): void {
    this.hiddenRows = new Set(rows);
    this.rebuildRowPrefix(0);
  }

  setHiddenCols(cols: Iterable<number>): void {
    this.hiddenCols = new Set(cols);
    this.rebuildColPrefix(0);
  }

  getHiddenRows(): number[] {
    return Array.from(this.hiddenRows).sort((a, b) => a - b);
  }

  getHiddenCols(): number[] {
    return Array.from(this.hiddenCols).sort((a, b) => a - b);
  }

  getRowHeight(row: number): number {
    if (row < 0 || row >= this.rowCount || this.hiddenRows.has(row)) return 0;
    return Math.round(this.rowHeights[row]! * this._zoom);
  }

  getColWidth(col: number): number {
    if (col < 0 || col >= this.colCount || this.hiddenCols.has(col)) return 0;
    return Math.round(this.colWidths[col]! * this._zoom);
  }

  getRawColWidth(col: number): number {
    if (col < 0 || col >= this.colCount) return DEFAULT_COL_WIDTH;
    return this.colWidths[col]!;
  }

  getRawRowHeight(row: number): number {
    if (row < 0 || row >= this.rowCount) return DEFAULT_ROW_HEIGHT;
    return this.rowHeights[row]!;
  }

  setColWidth(col: number, unscaledPx: number): void {
    if (col < 0 || col >= this.colCount) return;
    this.colWidths[col] = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(unscaledPx)));
    this.rebuildColPrefix(col);
  }

  setRowHeight(row: number, unscaledPx: number): void {
    if (row < 0 || row >= this.rowCount) return;
    this.rowHeights[row] = Math.max(MIN_ROW_HEIGHT, Math.min(MAX_ROW_HEIGHT, Math.round(unscaledPx)));
    this.rebuildRowPrefix(row);
  }

  rowTop(row: number): number {
    if (row <= 0) return 0;
    if (row >= this.rowCount) return this.rowPrefix[this.rowCount]!;
    return this.rowPrefix[row]!;
  }

  colLeft(col: number): number {
    if (col <= 0) return 0;
    if (col >= this.colCount) return this.colPrefix[this.colCount]!;
    return this.colPrefix[col]!;
  }

  /** O(log N) 根据网格内容区 Y 坐标（不含列头）反查行号。 */
  rowAtY(y: number): number {
    if (y <= 0) return 0;
    if (y >= this.totalHeight) return this.rowCount - 1;
    let lo = 0;
    let hi = this.rowCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.rowPrefix[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** O(log N) 根据网格内容区 X 坐标（不含行头）反查列号。 */
  colAtX(x: number): number {
    if (x <= 0) return 0;
    if (x >= this.totalWidth) return this.colCount - 1;
    let lo = 0;
    let hi = this.colCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.colPrefix[mid]! <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** 返回主滚动区内可见行区间（含前后 overscan）。 */
  visibleRowRange(scrollTop: number, viewportHeight: number, overscan = 3): [number, number] {
    const start = Math.max(this._freezeRows, this.rowAtY(scrollTop + this.freezeHeight) - overscan);
    const end = Math.min(
      this.rowCount - 1,
      this.rowAtY(scrollTop + viewportHeight) + overscan,
    );
    return [start, Math.max(start, end)];
  }

  /** 返回主滚动区内可见列区间（含前后 overscan）。 */
  visibleColRange(scrollLeft: number, viewportWidth: number, overscan = 2): [number, number] {
    const start = Math.max(this._freezeCols, this.colAtX(scrollLeft + this.freezeWidth) - overscan);
    const end = Math.min(
      this.colCount - 1,
      this.colAtX(scrollLeft + viewportWidth) + overscan,
    );
    return [start, Math.max(start, end)];
  }

  /** 计算单元格在视口 Canvas 上的精确屏幕矩形（已自动处理冻结象限与滚动偏移）。 */
  cellScreenRect(row: number, col: number, scrollLeft: number, scrollTop: number): CellRect {
    const x =
      col < this._freezeCols
        ? this.headerWidth + this.colLeft(col)
        : this.headerWidth + this.colLeft(col) - scrollLeft;
    const y =
      row < this._freezeRows
        ? this.headerHeight + this.rowTop(row)
        : this.headerHeight + this.rowTop(row) - scrollTop;
    return {
      x,
      y,
      width: this.getColWidth(col),
      height: this.getRowHeight(row),
    };
  }

  /** 计算矩形区域在当前视口 Canvas 上的屏幕矩形。 */
  rangeScreenRect(range: GridRange, scrollLeft: number, scrollTop: number): CellRect {
    const tl = this.cellScreenRect(range.startRow, range.startCol, scrollLeft, scrollTop);
    const br = this.cellScreenRect(range.endRow, range.endCol, scrollLeft, scrollTop);
    return {
      x: tl.x,
      y: tl.y,
      width: Math.max(0, br.x + br.width - tl.x),
      height: Math.max(0, br.y + br.height - tl.y),
    };
  }

  /** 屏幕坐标 (sx, sy) 命中列头缩放手柄检测（±5px 容差），返回列号或 null。 */
  hitColResizeHandle(sx: number, sy: number, scrollLeft: number): number | null {
    if (sy < 0 || sy > this.headerHeight || sx < this.headerWidth) return null;
    const contentX = sx - this.headerWidth;
    // 先检查冻结列
    if (contentX <= this.freezeWidth + 5) {
      for (let c = 0; c < this._freezeCols; c += 1) {
        const right = this.colLeft(c + 1);
        if (Math.abs(contentX - right) <= 5) return c;
      }
    }
    const worldX = contentX + scrollLeft;
    const approx = this.colAtX(worldX);
    for (const c of [approx - 1, approx, approx + 1]) {
      if (c >= this._freezeCols && c < this.colCount) {
        if (Math.abs(worldX - this.colLeft(c + 1)) <= 5) return c;
      }
    }
    return null;
  }

  /** 屏幕坐标 (sx, sy) 命中行头缩放手柄检测（±4px 容差），返回行号或 null。 */
  hitRowResizeHandle(sx: number, sy: number, scrollTop: number): number | null {
    if (sx < 0 || sx > this.headerWidth || sy < this.headerHeight) return null;
    const contentY = sy - this.headerHeight;
    if (contentY <= this.freezeHeight + 4) {
      for (let r = 0; r < this._freezeRows; r += 1) {
        const bottom = this.rowTop(r + 1);
        if (Math.abs(contentY - bottom) <= 4) return r;
      }
    }
    const worldY = contentY + scrollTop;
    const approx = this.rowAtY(worldY);
    for (const r of [approx - 1, approx, approx + 1]) {
      if (r >= this._freezeRows && r < this.rowCount) {
        if (Math.abs(worldY - this.rowTop(r + 1)) <= 4) return r;
      }
    }
    return null;
  }

  /** 屏幕坐标 (sx, sy) 反查命中的单元格坐标（已处理四象限冻结）。 */
  hitCell(sx: number, sy: number, scrollLeft: number, scrollTop: number): { row: number; col: number } | null {
    if (sx < this.headerWidth || sy < this.headerHeight) return null;
    const relX = sx - this.headerWidth;
    const relY = sy - this.headerHeight;
    const col = relX < this.freezeWidth ? this.colAtX(relX) : this.colAtX(relX + scrollLeft);
    const row = relY < this.freezeHeight ? this.rowAtY(relY) : this.rowAtY(relY + scrollTop);
    return {
      row: Math.max(0, Math.min(this.rowCount - 1, row)),
      col: Math.max(0, Math.min(this.colCount - 1, col)),
    };
  }

  private rebuildRowPrefix(fromRow: number): void {
    let acc = this.rowPrefix[fromRow] ?? 0;
    for (let r = fromRow; r < this.rowCount; r += 1) {
      this.rowPrefix[r] = acc;
      acc += this.getRowHeight(r);
    }
    this.rowPrefix[this.rowCount] = acc;
  }

  private rebuildColPrefix(fromCol: number): void {
    let acc = this.colPrefix[fromCol] ?? 0;
    for (let c = fromCol; c < this.colCount; c += 1) {
      this.colPrefix[c] = acc;
      acc += this.getColWidth(c);
    }
    this.colPrefix[this.colCount] = acc;
  }
}
