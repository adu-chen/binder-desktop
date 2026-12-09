import { useEffect, useMemo, useRef, useState } from "react";
import { loadTableData, type TableData } from "../../services/tableData";
import { sheetNavStore, type SheetThumbItem } from "../../store/sheetNavStore";

/**
 * 表格式只读预览（2026-07-03 #1 · PRV-VIEW · BR-PRV-DATA-001 只读硬边界）。
 * csv/tsv/xlsx/xls 渲染为 HTML 表格：保留行列结构与多 sheet（标签切换）、支持选中复制；
 * **无编辑命令面**（无输入控件/无可编辑单元格/无写回调用）。超限截断明示。
 * 保真边界：值投影（不含列宽/颜色/合并单元格样式），全保真查看走导出 PDF。
 *
 * 大表窗口化（ED-CORE-1-PRV-PRINT-TABLE-01）：按滚动视口只挂载可见行窗口 + 上下占位行，
 * 任意大表同时挂载的单元格数 ≤ TABLE_MAX_MOUNTED_CELLS，避免 5000×256 全量 DOM 卡死主线程。
 */
export const TABLE_MAX_MOUNTED_CELLS = 5000;
export const TABLE_MAX_RENDER_COLS = 256;
const TABLE_ROW_HEIGHT = 24;
const TABLE_OVERSCAN_ROWS = 8;
const TABLE_DEFAULT_VIEWPORT = 600;

export interface TableWindowInput {
  rowCount: number;
  colCount: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight?: number;
  overscan?: number;
}

export interface TableWindow {
  start: number;
  end: number;
  topPad: number;
  bottomPad: number;
  mountedCells: number;
  windowed: boolean;
}

/**
 * 纯逻辑窗口计算（供组件与单测共用）：保证 `mountedCells <= TABLE_MAX_MOUNTED_CELLS`。
 * 行高固定估算；上下 spacer 保证总滚动高度与真实行数一致。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-089
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=TableWindowInput | out=TableWindow | does_not=own_decision
 */
export function computeTableWindow(input: TableWindowInput): TableWindow {
  const totalRows = Math.max(0, Math.floor(input.rowCount));
  const cols = Math.min(TABLE_MAX_RENDER_COLS, Math.max(0, Math.floor(input.colCount)));
  const cellCols = cols + 1; // 行号列
  const rowHeight = Math.max(1, input.rowHeight ?? TABLE_ROW_HEIGHT);
  const overscan = Math.max(0, Math.floor(input.overscan ?? TABLE_OVERSCAN_ROWS));
  if (totalRows === 0) {
    return { start: 0, end: 0, topPad: 0, bottomPad: 0, mountedCells: 0, windowed: false };
  }
  if (totalRows * cellCols <= TABLE_MAX_MOUNTED_CELLS) {
    return {
      start: 0,
      end: totalRows,
      topPad: 0,
      bottomPad: 0,
      mountedCells: totalRows * cellCols,
      windowed: false,
    };
  }
  // 窗口渲染会额外挂载上/下各一个 spacer 单元格；预算里预留，保证 DOM 单元格总数 ≤ 上限。
  const spacerCells = 2;
  const maxRowsByCells = Math.max(1, Math.floor((TABLE_MAX_MOUNTED_CELLS - spacerCells) / cellCols));
  const viewportRows = Math.max(1, Math.ceil(Math.max(1, input.viewportHeight) / rowHeight));
  const windowRows = Math.min(
    totalRows,
    maxRowsByCells,
    Math.max(1, viewportRows + overscan * 2),
  );
  const maxStart = Math.max(0, totalRows - windowRows);
  const start = Math.min(maxStart, Math.max(0, Math.floor(Math.max(0, input.scrollTop) / rowHeight)));
  const end = Math.min(totalRows, start + windowRows);
  return {
    start,
    end,
    topPad: start * rowHeight,
    bottomPad: (totalRows - end) * rowHeight,
    mountedCells: (end - start) * cellCols + spacerCells,
    windowed: true,
  };
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-098
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001
 * boundary: in=TablePreviewProps | out=TablePreviewSurface | does_not=own_decision
 */
export function TablePreview({ path }: { path: string }) {
  const [data, setData] = useState<TableData | null>(null);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(TABLE_DEFAULT_VIEWPORT);
  const [rowHeight, setRowHeight] = useState(TABLE_ROW_HEIGHT);
  const measuredRowHeightRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    setStatus("loading");
    setActive(0);
    loadTableData(path)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setStatus("ready");
      })
      .catch((e: { message?: string }) => {
        if (!alive) return;
        setErrMsg(e?.message ?? "表格解析失败");
        setStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [path]);

  useEffect(() => {
    if (status !== "ready" || !data || data.sheets.length === 0) {
      sheetNavStore.clear(path);
      return;
    }
    const items: SheetThumbItem[] = data.sheets.map((s, idx) => {
      const maxCols = s.rows.reduce((m, r) => Math.max(m, r.length), 0);
      const previewCols = Math.min(5, Math.max(1, maxCols));
      const previewRows = s.rows.slice(0, 7).map((row) =>
        Array.from({ length: previewCols }, (_, ci) => String(row[ci] ?? "").slice(0, 14)),
      );
      return {
        id: String(idx),
        name: s.name || `Sheet ${idx + 1}`,
        rowCount: s.rows.length,
        colCount: maxCols,
        previewRows,
      };
    });
    const clampedIdx = Math.min(active, data.sheets.length - 1);
    sheetNavStore.set({
      path,
      sheets: items,
      activeSheetId: String(clampedIdx),
      onSelectSheet: (id) => {
        const idx = Number(id);
        if (Number.isFinite(idx) && idx >= 0 && idx < data.sheets.length) setActive(idx);
      },
    });
  }, [status, data, path, active]);

  useEffect(() => () => {
    sheetNavStore.clear(path);
  }, [path]);

  useEffect(() => {
    // 切换文件/工作表时回到顶部，避免旧滚动位置套用到新表。
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [path, data, active]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [status, data]);

  useEffect(() => () => {
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
  }, []);

  useEffect(() => {
    // 只测一次真实行高：CSS 字号/padding 变化时窗口与 spacer 才能对齐，避免滚动到窗口边界出现空档。
    if (measuredRowHeightRef.current > 0) return;
    const row = scrollRef.current?.querySelector<HTMLElement>("tbody tr[data-table-row]");
    const height = row?.getBoundingClientRect().height || row?.offsetHeight || 0;
    if (height > 0) {
      measuredRowHeightRef.current = height;
      setRowHeight(height);
    }
  }, [status, data, active]);

  const sheet = data?.sheets[Math.min(active, Math.max(0, (data?.sheets.length ?? 1) - 1))];
  const totalCols = useMemo(
    () => (sheet?.rows ?? []).reduce(
      (m, row) => Math.max(m, Math.min(row.length, TABLE_MAX_RENDER_COLS)),
      0,
    ),
    [sheet],
  );
  if (status === "loading") return <p className="muted tablepreview-hint">解析表格中…</p>;
  if (status === "error" || !data || !sheet) return <p className="muted tablepreview-hint">✗ {errMsg}</p>;

  const tableWindow = computeTableWindow({
    rowCount: sheet.rows.length,
    colCount: totalCols,
    scrollTop,
    viewportHeight,
    rowHeight,
  });
  const visibleRows = sheet.rows.slice(tableWindow.start, tableWindow.end);
  const colSpan = Math.max(1, totalCols + 1);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(el.scrollTop);
    });
  };

  return (
    <div className="tablepreview">
      {data.sheets.length > 1 && (
        <div className="tablepreview-tabs" role="tablist">
          {data.sheets.map((s, i) => (
            <button
              key={s.name}
              role="tab"
              aria-selected={i === active}
              className={`tablepreview-tab${i === active ? " active" : ""}`}
              onClick={() => setActive(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="tablepreview-scroll" ref={scrollRef} onScroll={onScroll}>
        <table className="tablepreview-table">
          <tbody>
            {tableWindow.topPad > 0 && (
              <tr aria-hidden="true" data-table-spacer="top">
                <td colSpan={colSpan} style={{ height: tableWindow.topPad, padding: 0, border: 0 }} />
              </tr>
            )}
            {visibleRows.map((row, ri) => {
              const rowNumber = tableWindow.start + ri + 1;
              return (
                <tr key={rowNumber} data-table-row>
                  <th className="tablepreview-rownum">{rowNumber}</th>
                  {Array.from({ length: totalCols }, (_, ci) => (
                    <td key={ci}>{row[ci] ?? ""}</td>
                  ))}
                </tr>
              );
            })}
            {tableWindow.bottomPad > 0 && (
              <tr aria-hidden="true" data-table-spacer="bottom">
                <td colSpan={colSpan} style={{ height: tableWindow.bottomPad, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
        {sheet.rows.length === 0 && <p className="muted tablepreview-hint">（空表）</p>}
      </div>
      {(tableWindow.windowed || data.truncated) && (
        <div className="tablepreview-truncated" data-testid="tablepreview-window-hint">
          {data.truncated ? "表格过大，仅显示前 5000 行 / 256 列。" : ""}
          {tableWindow.windowed
            ? `当前按视口窗口渲染，同时挂载 ${tableWindow.mountedCells} 个单元格（上限 ${TABLE_MAX_MOUNTED_CELLS}）。`
            : ""}
        </div>
      )}
    </div>
  );
}
