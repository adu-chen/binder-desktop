import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { openXlsxPackage } from "../../services/docService";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import {
  colIndexToLetters,
  getEffectiveCellInput,
  getXlsxV2Session,
  parseXlsxWorkbook,
  setXlsxV2BaseSession,
  updateXlsxCellOverride,
  type XlsxSheet,
} from "../../xlsxEngine";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";

const MAX_RENDER_ROWS = 200;
const MAX_RENDER_COLS = 50;

const SheetRow = memo(function SheetRow({
  rowNum,
  colLetters,
  sheet,
  cellOverrides,
  activeCellRef,
  onSelectCell,
  onCellChange,
}: {
  rowNum: number;
  colLetters: readonly string[];
  sheet: XlsxSheet;
  cellOverrides: Record<string, string>;
  activeCellRef: string | null;
  onSelectCell: (ref: string) => void;
  onCellChange: (ref: string, value: string) => void;
}) {
  return (
    <tr>
      <th
        scope="row"
        style={{
          padding: "3px 4px",
          background: "var(--surface-2, #f3f4f6)",
          border: "1px solid var(--border, #d1d5db)",
          fontWeight: 500,
          textAlign: "center",
        }}
      >
        {rowNum}
      </th>
      {colLetters.map((colLetter) => {
        const ref = `${colLetter}${rowNum}`;
        const val = getEffectiveCellInput(sheet, ref, cellOverrides);
        const isSelected = ref === activeCellRef;
        return (
          <td
            key={ref}
            style={{
              padding: 0,
              border: isSelected
                ? "2px solid var(--accent, #2563eb)"
                : "1px solid var(--border, #e5e7eb)",
            }}
          >
            {isSelected ? (
              <input
                type="text"
                aria-label={`单元格 ${ref}`}
                value={val}
                onChange={(e) => onCellChange(ref, e.target.value)}
                style={{
                  width: "100%",
                  border: "none",
                  outline: "none",
                  padding: "4px 6px",
                  fontSize: "12px",
                  background: "transparent",
                  boxSizing: "border-box",
                }}
              />
            ) : (
              <div
                role="gridcell"
                tabIndex={0}
                aria-label={`单元格 ${ref}`}
                onClick={() => onSelectCell(ref)}
                onFocus={() => onSelectCell(ref)}
                style={{
                  minHeight: "22px",
                  padding: "4px 6px",
                  fontSize: "12px",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  cursor: "cell",
                }}
              >
                {val}
              </div>
            )}
          </td>
        );
      })}
    </tr>
  );
});

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-133, BR-ED-DATA-003-RB-ED-ED-EDIT-133
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-DOC-007
 * boundary: in=bxlsxDraftRelPath | out=interactiveSpreadsheetGridAndSurgicalSave | does_not=modify_native_xlsx_or_require_tiptap
 */
/**
 * BXlsx 电子表格编辑器宿主（`*.draft.xlsx` · TERM-DOC-007 · ED-BXLSX-FOUNDATION-01）。
 * 采用单活跃 `<input>` + `React.memo` 行渲染，经 `edSessionAdapter.saveExternalSession` 统一单飞写回。
 */
export function SheetEditor({ path }: { path: string }) {
  const sessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  const session = useMemo(() => {
    void sessionVersion;
    return getXlsxV2Session(path);
  }, [path, sessionVersion]);

  const [loading, setLoading] = useState<boolean>(() => !getXlsxV2Session(path));
  const [savedOnce, setSavedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [activeCellRef, setActiveCellRef] = useState("A1");
  const [reloadToken, setReloadToken] = useState(0);

  const saving = isExternalSessionSaving(path);

  useEffect(() => {
    const onDocRestored = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path === path) {
        setReloadToken((n) => n + 1);
      }
    };
    window.addEventListener("binder:doc-restored", onDocRestored);
    return () => window.removeEventListener("binder:doc-restored", onDocRestored);
  }, [path]);

  useEffect(() => {
    let alive = true;
    const cached = getXlsxV2Session(path);
    if (cached) {
      setLoading(false);
      setErrorMsg(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    openXlsxPackage(path)
      .then(async ({ bytes, baseline }) => {
        const workbook = await parseXlsxWorkbook(bytes);
        if (!alive) return;
        setXlsxV2BaseSession(path, bytes, baseline, workbook);
        setActiveSheetIdx(0);
        setActiveCellRef("A1");
        setLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [path, reloadToken]);

  const sheets = session?.workbook.sheets ?? [];
  const safeSheetIdx = Math.min(activeSheetIdx, Math.max(0, sheets.length - 1));
  const activeSheet = sheets[safeSheetIdx] ?? null;

  const rowCount = activeSheet ? Math.min(activeSheet.maxRow, MAX_RENDER_ROWS) : 0;
  const colCount = activeSheet ? Math.min(activeSheet.maxCol, MAX_RENDER_COLS) : 0;
  const colLetters = useMemo(
    () => Array.from({ length: colCount }, (_, idx) => colIndexToLetters(idx + 1)),
    [colCount],
  );

  const activeCellInput = useMemo(() => {
    if (!activeSheet || !session) return "";
    return getEffectiveCellInput(activeSheet, activeCellRef, session.cellOverrides);
  }, [activeSheet, activeCellRef, session, session?.revision]);

  const totalChars = useMemo(() => {
    if (!activeSheet || !session) return 0;
    let count = 0;
    const visited = new Set<string>();
    for (const ref of Object.keys(activeSheet.cells)) {
      visited.add(ref);
      count += getEffectiveCellInput(activeSheet, ref, session.cellOverrides).length;
    }
    const prefix = `${activeSheet.partPath}::`;
    for (const [k, val] of Object.entries(session.cellOverrides)) {
      if (!k.startsWith(prefix)) continue;
      const ref = k.slice(prefix.length);
      if (!visited.has(ref)) count += val.length;
    }
    return count;
  }, [activeSheet, session, session?.revision]);

  const handleCellChange = useCallback(
    (cellRef: string, value: string) => {
      if (!activeSheet) return;
      updateXlsxCellOverride(path, activeSheet.partPath, cellRef, value);
    },
    [path, activeSheet],
  );

  const handleSave = useCallback(async () => {
    if (!getXlsxV2Session(path) || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    const outcome = await saveExternalSession(path);
    if (outcome.ok) {
      setSavedOnce(true);
    } else {
      setErrorMsg(outcome.message);
    }
  }, [path]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        if (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const statusMetrics: StatusMetrics = {
    primaryLabel: activeSheet ? activeSheet.name : "空白工作簿",
    primaryTitle: "当前工作表",
    charCount: totalChars,
    cursorLabel: activeCellRef,
    formatLabel: "BXLSX",
  };

  const tabState = saving
    ? "saving"
    : session?.dirty
      ? "dirty"
      : savedOnce
        ? "saved"
        : "normal";

  const fileName = path.split("/").pop() ?? path;

  return (
    <div
      className="ed-host sheet-editor"
      data-testid="sheet-editor"
      style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
    >
      <div className="ed-toolbar" role="toolbar" aria-label="电子表格编辑工具栏">
        <div className="ed-tb-row" style={{ gap: "8px", alignItems: "center", width: "100%" }}>
          <span className="prv-readonly-badge" title="BXlsx 可编辑草稿，原始 .xlsx 不受影响">
            BXLSX
          </span>
          <span
            style={{
              fontSize: "12px",
              fontWeight: 500,
              maxWidth: "180px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {fileName}
          </span>
          <span
            style={{
              fontSize: "12px",
              fontFamily: "monospace",
              padding: "2px 6px",
              borderRadius: "4px",
              border: "1px solid var(--border, #d1d5db)",
              minWidth: "42px",
              textAlign: "center",
            }}
            title="当前选区单元格"
          >
            {activeCellRef}
          </span>
          <input
            type="text"
            aria-label="公式栏"
            placeholder="输入数值、文本或 =公式"
            value={activeCellInput}
            disabled={!activeSheet}
            onChange={(e) => handleCellChange(activeCellRef, e.target.value)}
            style={{
              flex: 1,
              minWidth: "120px",
              padding: "3px 8px",
              fontSize: "12px",
              fontFamily: "monospace",
              borderRadius: "4px",
              border: "1px solid var(--border, #d1d5db)",
            }}
          />
          <button
            type="button"
            className="ed-tb-btn"
            disabled={!session?.dirty || saving}
            onClick={() => void handleSave()}
            title="保存 BXlsx 草稿 (⌘S)"
          >
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="prv-error" role="alert" style={{ margin: "8px 12px" }}>
          {errorMsg}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "8px" }}>
        {loading ? (
          <div style={{ padding: "24px" }} className="muted">
            正在加载 BXlsx 工作簿…
          </div>
        ) : !session || !activeSheet ? (
          <div style={{ padding: "24px" }} className="muted">
            当前工作簿无可显示工作表。
          </div>
        ) : (
          <table
            aria-label={`工作表 ${activeSheet.name}`}
            style={{
              borderCollapse: "collapse",
              fontSize: "12px",
              tableLayout: "fixed",
              width: "max-content",
            }}
          >
            <thead>
              <tr>
                <th
                  style={{
                    width: "40px",
                    background: "var(--surface-2, #f3f4f6)",
                    border: "1px solid var(--border, #d1d5db)",
                  }}
                />
                {colLetters.map((colLetter) => (
                  <th
                    key={colLetter}
                    style={{
                      width: "110px",
                      padding: "4px",
                      background: "var(--surface-2, #f3f4f6)",
                      border: "1px solid var(--border, #d1d5db)",
                      fontWeight: 600,
                      textAlign: "center",
                    }}
                  >
                    {colLetter}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rowCount }, (_, rIdx) => {
                const rowNum = rIdx + 1;
                const rowActiveRef = activeCellRef.endsWith(String(rowNum)) &&
                  activeCellRef.replace(/^[A-Z]+/, "") === String(rowNum)
                  ? activeCellRef
                  : null;
                return (
                  <SheetRow
                    key={rowNum}
                    rowNum={rowNum}
                    colLetters={colLetters}
                    sheet={activeSheet}
                    cellOverrides={session.cellOverrides}
                    activeCellRef={rowActiveRef}
                    onSelectCell={setActiveCellRef}
                    onCellChange={handleCellChange}
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {sheets.length > 0 && (
        <div
          role="tablist"
          aria-label="工作表标签"
          style={{
            display: "flex",
            gap: "4px",
            padding: "4px 10px",
            borderTop: "1px solid var(--border, #e5e7eb)",
            background: "var(--surface-2, #f9fafb)",
            overflowX: "auto",
          }}
        >
          {sheets.map((s, idx) => (
            <button
              key={s.partPath}
              type="button"
              role="tab"
              aria-selected={idx === safeSheetIdx}
              onClick={() => {
                setActiveSheetIdx(idx);
                setActiveCellRef("A1");
              }}
              style={{
                padding: "3px 10px",
                fontSize: "12px",
                borderRadius: "4px",
                border: idx === safeSheetIdx ? "1px solid var(--accent, #2563eb)" : "1px solid transparent",
                background: idx === safeSheetIdx ? "#ffffff" : "transparent",
                fontWeight: idx === safeSheetIdx ? 600 : 400,
                cursor: "pointer",
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <EditorStatusBar
        editor={null}
        metrics={statusMetrics}
        tabState={tabState}
        converting={loading}
        onSave={() => void handleSave()}
      />
    </div>
  );
}
