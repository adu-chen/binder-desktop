import { useState } from "react";
import type { XlsxSheetMeta } from "../../../services/xlsxService";
import type { SelectionAggregateStats } from "../../../sheet/model/TileCache";

export interface SheetTabBarProps {
  sheets: readonly XlsxSheetMeta[];
  activeSheetId: string;
  stats: SelectionAggregateStats;
  zoom: number;
  readOnly?: boolean;
  onSelectSheet: (sheetId: string) => void;
  onZoomChange: (nextZoom: number) => void;
  onAddSheet?: () => void;
  onDuplicateSheet?: (sheetId: string, sourceName: string) => void;
  onSetTabColor?: (sheetId: string, color: string | null) => void;
  onRenameSheet?: (sheetId: string, newName: string) => void;
  onDeleteSheet?: (sheetId: string) => void;
}

const TAB_COLOR_SWATCHES = ["#C24A2A", "#D97706", "#2E6F4A", "#1D4ED8", "#6D28D9", "#374151"] as const;

function fmtStatNum(n: number): string {
  return Number.isInteger(n)
    ? n.toLocaleString("zh-CN")
    : n.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
}

/**
 * M1+M4 · 底部工作表标签栏（支持 `+` 新增工作表、双击重命名、右键删除）+ 选区实时汇总快显 + 缩放控制条。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-RB-ED-ED-EDIT-384
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SheetTabBarProps | out=SheetTabBarSurface | does_not=own_db_truth
 */
export function SheetTabBar({
  sheets,
  activeSheetId,
  stats,
  zoom,
  readOnly = false,
  onSelectSheet,
  onZoomChange,
  onAddSheet,
  onDuplicateSheet,
  onSetTabColor,
  onRenameSheet,
  onDeleteSheet,
}: SheetTabBarProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [tabMenu, setTabMenu] = useState<{ sheetId: string; name: string; x: number; y: number } | null>(null);

  const commitRename = () => {
    if (!renamingId) return;
    const trimmed = renameDraft.trim();
    const sid = renamingId;
    setRenamingId(null);
    if (trimmed && !readOnly) onRenameSheet?.(sid, trimmed);
  };

  return (
    <div
      className="sheet-tab-bar"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "0 10px",
        height: "28px",
        background: "var(--bg-elevated, #F8F5EC)",
        borderTop: "1px solid var(--rule, rgba(14,12,10,0.10))",
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      {/* 左侧工作表标签列表 */}
      <div
        role="tablist"
        aria-label="工作表切换栏"
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: "2px",
          height: "100%",
          overflowX: "auto",
          minWidth: 0,
        }}
      >
        {!readOnly && onAddSheet && (
          <button
            type="button"
            title="新增空白工作表"
            onClick={onAddSheet}
            style={{
              width: "24px",
              border: "none",
              background: "transparent",
              color: "var(--ink-2, #221F1A)",
              fontSize: "15px",
              fontWeight: 500,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            +
          </button>
        )}
        {sheets.map((s) => {
          const isActive = s.sheetId === activeSheetId;
          const isRenaming = renamingId === s.sheetId;
          if (isRenaming) {
            return (
              <input
                key={s.sheetId}
                type="text"
                autoFocus
                aria-label="重命名工作表"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  else if (e.key === "Escape") setRenamingId(null);
                }}
                style={{
                  width: "96px",
                  height: "22px",
                  alignSelf: "center",
                  padding: "0 6px",
                  fontSize: "12px",
                  border: "1px solid var(--rust, #C24A2A)",
                  borderRadius: "2px",
                  background: "var(--bg-card, #FFFFFF)",
                  outline: "none",
                }}
              />
            );
          }
          return (
            <button
              key={s.sheetId}
              type="button"
              role="tab"
              aria-selected={isActive}
              title={readOnly ? s.name : "双击重命名，右键管理工作表"}
              onClick={() => onSelectSheet(s.sheetId)}
              onDoubleClick={
                readOnly
                  ? undefined
                  : () => {
                      setRenamingId(s.sheetId);
                      setRenameDraft(s.name);
                    }
              }
              onContextMenu={
                readOnly
                  ? undefined
                  : (e) => {
                      e.preventDefault();
                      setTabMenu({ sheetId: s.sheetId, name: s.name, x: e.clientX, y: e.clientY });
                    }
              }
              style={{
                fontSize: "12px",
                padding: "0 12px",
                border: "none",
                borderLeft: "1px solid var(--rule-faint, rgba(14,12,10,0.06))",
                borderRight: "1px solid var(--rule-faint, rgba(14,12,10,0.06))",
                borderBottom: s.tabColor
                  ? `3px solid ${s.tabColor}`
                  : isActive
                    ? "2px solid var(--rust, #C24A2A)"
                    : "2px solid transparent",
                background: isActive ? "var(--bg-card, #FFFFFF)" : "transparent",
                color: isActive ? "var(--ink, #0E0C0A)" : "var(--ink-3, rgba(14,12,10,0.70))",
                fontWeight: isActive ? 600 : 400,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {s.name}
              {s.protected ? " 🔒" : ""}
            </button>
          );
        })}
      </div>

      {/* 工作表标签右键菜单 */}
      {!readOnly && tabMenu && (
        <div
          role="menu"
          onMouseLeave={() => setTabMenu(null)}
          style={{
            position: "fixed",
            left: `${tabMenu.x}px`,
            top: `${Math.max(8, tabMenu.y - 68)}px`,
            zIndex: 70,
            minWidth: "128px",
            padding: "4px 0",
            background: "var(--bg-card, #FFFFFF)",
            border: "1px solid var(--rule-strong, rgba(14,12,10,0.22))",
            borderRadius: "3px",
            boxShadow: "0 8px 24px rgba(14, 12, 10, 0.14)",
          }}
        >
          <button
            type="button"
            onClick={() => {
              setRenamingId(tabMenu.sheetId);
              setRenameDraft(tabMenu.name);
              setTabMenu(null);
            }}
            style={{
              display: "block",
              width: "100%",
              padding: "5px 12px",
              border: "none",
              background: "transparent",
              textAlign: "left",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            重命名工作表
          </button>
          {onDuplicateSheet && (
            <button
              type="button"
              onClick={() => {
                const { sheetId, name } = tabMenu;
                setTabMenu(null);
                onDuplicateSheet(sheetId, name);
              }}
              style={{
                display: "block",
                width: "100%",
                padding: "5px 12px",
                border: "none",
                background: "transparent",
                textAlign: "left",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              复制工作表
            </button>
          )}
          {onSetTabColor && (
            <div style={{ padding: "5px 12px", borderTop: "1px solid var(--rule)" }}>
              <div style={{ fontSize: "10px", color: "var(--ink-3)", marginBottom: "4px" }}>标签颜色</div>
              <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
                {TAB_COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => {
                      const sid = tabMenu.sheetId;
                      setTabMenu(null);
                      onSetTabColor(sid, hex);
                    }}
                    style={{
                      width: "14px",
                      height: "14px",
                      borderRadius: "2px",
                      border: "1px solid var(--rule-strong)",
                      background: hex,
                      cursor: "pointer",
                    }}
                  />
                ))}
                <button
                  type="button"
                  title="清除标签色"
                  onClick={() => {
                    const sid = tabMenu.sheetId;
                    setTabMenu(null);
                    onSetTabColor(sid, null);
                  }}
                  style={{
                    fontSize: "10px",
                    border: "1px solid var(--rule-strong)",
                    background: "transparent",
                    cursor: "pointer",
                    padding: "0 3px",
                  }}
                >
                  无
                </button>
              </div>
            </div>
          )}
          {sheets.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const sid = tabMenu.sheetId;
                setTabMenu(null);
                onDeleteSheet?.(sid);
              }}
              style={{
                display: "block",
                width: "100%",
                padding: "5px 12px",
                border: "none",
                background: "transparent",
                color: "var(--rust, #C24A2A)",
                textAlign: "left",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              删除工作表
            </button>
          )}
        </div>
      )}

      {/* 右侧：选区聚合快显 + 视图缩放 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          fontSize: "11px",
          color: "var(--ink-3, rgba(14,12,10,0.70))",
          flexShrink: 0,
        }}
      >
        {stats.count > 0 && (
          <div
            data-testid="sheet-selection-stats"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "10px",
              fontFamily: "var(--font-mono)",
            }}
          >
            <span>计数: {stats.count}</span>
            {stats.numericCount > 0 && (
              <>
                <span>求和: {fmtStatNum(stats.sum)}</span>
                {stats.average !== null && <span>平均: {fmtStatNum(stats.average)}</span>}
                {stats.min !== null && <span>最小: {fmtStatNum(stats.min)}</span>}
                {stats.max !== null && <span>最大: {fmtStatNum(stats.max)}</span>}
              </>
            )}
          </div>
        )}

        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <button
            type="button"
            title="缩小"
            disabled={zoom <= 0.25}
            onClick={() => onZoomChange(zoom - 0.1)}
            style={{
              border: "none",
              background: "transparent",
              color: "var(--ink-3)",
              cursor: zoom <= 0.25 ? "default" : "pointer",
              padding: "0 4px",
              fontSize: "13px",
            }}
          >
            −
          </button>
          <button
            type="button"
            title="重置缩放到 100%"
            onClick={() => onZoomChange(1)}
            style={{
              border: "none",
              background: "transparent",
              color: "var(--ink-2)",
              fontFamily: "var(--font-mono)",
              fontSize: "11px",
              cursor: "pointer",
              minWidth: "38px",
              textAlign: "center",
            }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            title="放大"
            disabled={zoom >= 4.0}
            onClick={() => onZoomChange(zoom + 0.1)}
            style={{
              border: "none",
              background: "transparent",
              color: "var(--ink-3)",
              cursor: zoom >= 4.0 ? "default" : "pointer",
              padding: "0 4px",
              fontSize: "13px",
            }}
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
