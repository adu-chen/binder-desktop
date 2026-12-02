import { useEffect, useMemo, useRef, useState } from "react";
import { ToolIcon } from "./editorToolbarIcons";
import type { UnsavedChangesController } from "./unsavedChangesModel";

/**
 * 审阅标签页「未保存改动」统一工具坞（DOCX/MD/HTML、PPTX、XLSX 三端共用）：
 * - 大图标开关：一键开启/关闭仅新增部分的绿增高亮；
 * - 大图标下拉「改动清单 ▾」：统计摘要 + 关键词检索 + 改动列表（点击定位聚焦 + 单条还原）；
 * - 右侧双行：上一处 / 下一处 + 还原此项（需有明确聚焦项，可 ⌘Z 撤销）/ 保存。
 */
export function UnsavedChangesDock({ controller }: { controller: UnsavedChangesController }) {
  const [query, setQuery] = useState("");
  const [anchorPos, setAnchorPos] = useState<{ left: number; top: number } | null>(null);
  const menuRef = useRef<HTMLDetailsElement | null>(null);
  const summaryRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onDocPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target as Node | null;
      if (target && !menu.contains(target)) {
        menu.open = false;
      }
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    return () => document.removeEventListener("pointerdown", onDocPointerDown, true);
  }, []);

  const syncAnchor = () => {
    const menu = menuRef.current;
    const sum = summaryRef.current;
    if (!menu?.open || !sum || typeof window === "undefined") {
      setAnchorPos(null);
      return;
    }
    const rect = sum.getBoundingClientRect();
    const panelW = 310;
    const minLeft = 8;
    const maxRight = window.innerWidth - 12;
    setAnchorPos({
      left: Math.max(minLeft, Math.min(rect.left, maxRight - panelW)),
      top: rect.bottom + 4,
    });
  };

  const {
    hasChanges,
    highlightEnabled,
    onToggleHighlight,
    items,
    focusedId,
    summaryText,
    onFocusItem,
    onStep,
    onRevertItem,
    onSave,
  } = controller;

  const focusedIdx = focusedId ? items.findIndex((it) => it.id === focusedId) : -1;
  const focusedItem = focusedIdx >= 0 ? items[focusedIdx] : null;
  const canRevertFocused = Boolean(focusedItem && focusedItem.revertable);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.locationLabel.toLowerCase().includes(q) ||
        it.addedText.toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <div className="ed-rb-group" role="group" aria-label="未保存改动">
      <div className="ed-rb-group-body">
        <div className="ed-rb-row">
          <button
            type="button"
            className={`ed-rb-big${highlightEnabled && hasChanges ? " active" : ""}`}
            data-testid="review-unsaved-toggle-btn"
            aria-pressed={highlightEnabled && hasChanges}
            disabled={!hasChanges}
            title={
              !hasChanges
                ? "当前文档无未保存改动"
                : highlightEnabled
                  ? `关闭未保存改动绿增高亮（${summaryText}）`
                  : `高亮显示当前文档所有未保存新增内容（${summaryText}）`
            }
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleHighlight}
          >
            <ToolIcon name="check" size={20} />
            <span>{hasChanges ? `改动 (${items.length})` : "未保存改动"}</span>
          </button>

          <details ref={menuRef} className="ed-rb-menu big" onToggle={syncAnchor}>
            <summary
              ref={summaryRef}
              title={hasChanges ? `查看未保存改动清单与统计（${summaryText}）` : "当前无未保存改动"}
              aria-label="改动清单"
              onMouseDown={(e) => e.preventDefault()}
            >
              <ToolIcon name="stats" size={20} />
              <span>
                改动清单
                <span className="ed-rb-menu-caret" aria-hidden="true">▾</span>
              </span>
            </summary>
            <div
              className={`ed-rb-menu-panel ed-unsaved-pop${anchorPos ? " ed-rb-anchored" : ""}`}
              style={anchorPos ? { left: anchorPos.left, top: anchorPos.top } : undefined}
              role="dialog"
              aria-label="未保存改动清单"
            >
              <div className="ed-unsaved-pop-hd">
                <span className="ed-unsaved-pop-summary">{hasChanges ? summaryText : "当前文档已保存，无未保存改动"}</span>
              </div>
              {hasChanges && (
                <>
                  <div className="ed-unsaved-search">
                    <input
                      type="text"
                      className="ed-rb-input"
                      style={{ width: "100%" }}
                      placeholder="检索改动位置或新增内容…"
                      aria-label="检索未保存改动"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="ed-unsaved-list" role="list">
                    {filteredItems.length === 0 ? (
                      <div className="ed-unsaved-empty">未匹配到包含「{query}」的改动</div>
                    ) : (
                      filteredItems.map((it) => {
                        const isFocused = it.id === focusedId;
                        return (
                          <div
                            key={it.id}
                            role="listitem"
                            className={`ed-unsaved-item${isFocused ? " is-focused" : ""}`}
                          >
                            <button
                              type="button"
                              className="ed-unsaved-item-main"
                              onClick={() => {
                                onFocusItem(it.id);
                                if (menuRef.current) menuRef.current.open = false;
                              }}
                            >
                              <span className="ed-unsaved-item-loc">{it.locationLabel}</span>
                              <span className="ed-unsaved-item-txt" title={it.addedText}>
                                {it.addedText || "（属性/结构改动）"}
                              </span>
                            </button>
                            {it.revertable && (
                              <button
                                type="button"
                                className="ed-unsaved-item-revert"
                                title="还原此项到上次保存状态（可 ⌘Z 撤销）"
                                aria-label={`还原 ${it.locationLabel}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRevertItem(it.id);
                                }}
                              >
                                还原
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </details>

          <div className="ed-rb-stack">
            <div className="ed-rb-row">
              <button
                type="button"
                className="ed-rb-med"
                data-testid="review-unsaved-prev-btn"
                disabled={!hasChanges || items.length === 0}
                title={focusedIdx >= 0 ? `上一处改动（当前 ${focusedIdx + 1}/${items.length}）` : "定位到上一处未保存改动"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onStep(-1)}
              >
                <ToolIcon name="pagePrev" size={14} />
                <span>上一处</span>
              </button>
              <button
                type="button"
                className="ed-rb-med"
                data-testid="review-unsaved-next-btn"
                disabled={!hasChanges || items.length === 0}
                title={focusedIdx >= 0 ? `下一处改动（当前 ${focusedIdx + 1}/${items.length}）` : "定位到下一处未保存改动"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onStep(1)}
              >
                <ToolIcon name="pageNext" size={14} />
                <span>下一处</span>
              </button>
            </div>
            <div className="ed-rb-row">
              <button
                type="button"
                className="ed-rb-med"
                data-testid="review-unsaved-revert-btn"
                disabled={!canRevertFocused}
                title={
                  canRevertFocused
                    ? `还原当前聚焦改动（${focusedItem?.locationLabel}，支持 ⌘Z 撤销）`
                    : "请先通过上一处/下一处或改动清单聚焦一处改动"
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onRevertItem()}
              >
                <ToolIcon name="undo" size={14} />
                <span>还原此项</span>
              </button>
              {onSave && (
                <button
                  type="button"
                  className="ed-rb-med"
                  data-testid="review-unsaved-save-btn"
                  disabled={!hasChanges}
                  title="保存全部改动 (⌘S)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onSave}
                >
                  <ToolIcon name="save" size={14} />
                  <span>保存</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <span className="ed-rb-group-label">未保存改动</span>
    </div>
  );
}
