import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { tabsStore, usePendingCloseTabId, useTabsStore, type OpenTab } from "../../store/tabsStore";
import { isDirtyTabState, useEdStore } from "../../store/edStore";
import { discardDocumentSession } from "../../services/edService";
import { useDeStore } from "../../store/deStore";
import { startReferenceDrag } from "../../services/referenceDrag";
import { isNativeDraftablePreview, nativeDraftPath, openNativeDraft } from "../../services/edDraft";
import {
  getExternalSessionVersion,
  isExternalSessionDirty,
  isExternalSessionSaving,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import { wsStore } from "../../store/wsStore";
import { makeDocReference } from "../../services/referencePayload";
import { formatShortcut, registerCommands } from "../../services/commandRegistry";
import { ContextMenu, type ContextMenuDef } from "./ContextMenu";
import { PaneHideButton } from "./PaneHideButton";

/**
 * center 标签栏（A-SYS-C-T-02 §3 单窗多 tab · 参考稿 §4 · PI-FE-26 · PI-ED-07）。
 * 文档(ED) + 预览(PRV) 同列共存；点切换、× 关闭。文档标签投影真实脏态/pending/external（X-FORBID-007）。
 * PI-ED-07：#5 指针拖动排序（tabsStore.reorder）；#12 滚动条隐藏 + 纵轮转横滚 + 激活标签自动滚入视区。
 */

const base = (p: string) => p.split("/").pop() ?? p;

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-024
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=TabStripProps | out=TabStripSurface | does_not=own_db_truth
 */
export function TabStrip({ onHidePane }: { onHidePane?: () => void } = {}) {
  const { tabs, activeTabId } = useTabsStore();
  const pendingCloseTabId = usePendingCloseTabId();
  const { sessions } = useEdStore();
  const { diffs } = useDeStore();
  useSyncExternalStore(subscribeExternalSessions, getExternalSessionVersion);
  const stripRef = useRef<HTMLDivElement>(null);
  // 拖动排序态（视图瞬态）：拖动中的标签 id + 当前悬停目标（其前插入；null=末尾）。
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  const pointerDown = useRef<{ id: string; x: number } | null>(null);
  // 标签右键（CTX-MENU-01）：关闭标签（视图层导航态，X-FORBID-007 允许）。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);
  const [ctxNotice, setCtxNotice] = useState<string | null>(null);
  // Roving tabIndex：方向键只移动焦点，Enter/Space 才激活，避免“焦点一动就切文档”。
  const [focusTabId, setFocusTabId] = useState<string | null>(null);

  // #12 纵向滚轮 → 横向滚动（passive:false 以 preventDefault 阻止页面滚动）。
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // 已是横向手势则原生处理
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // #12 激活标签滚入视区。
  useEffect(() => {
    if (!activeTabId) return;
    stripRef.current
      ?.querySelector(`[data-tab-id="${CSS.escape(activeTabId)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId]);

  // SYS-IC-03：注册 Mod+1..9 数字切标签（Mod+9 切至最后一个标签）。
  useEffect(() => {
    const defs = Array.from({ length: 9 }, (_, index) => {
      const digit = index + 1;
      return {
        id: `tab.switch.${digit}`,
        label: digit === 9 ? "切换到最后一个标签" : `切换到第 ${digit} 个标签`,
        category: "navigation" as const,
        shortcut: `Mod+${digit}`,
        scope: "workbench" as const,
        when: () => tabsStore.getSnapshot().tabs.length > 0,
        run: () => {
          const currentTabs = tabsStore.getSnapshot().tabs;
          if (currentTabs.length === 0) return;
          const target = digit === 9 ? currentTabs[currentTabs.length - 1] : currentTabs[index];
          if (target) {
            tabsStore.activate(target.id);
          }
        },
      };
    });
    return registerCommands(defs);
  }, []);

  // 无标签时仍保留 34px 灰色条：三栏顶部对齐，并承载窗口拖拽区（data-tauri-drag-region）。

  // 各文档标签按其会话独立投影有效态（互斥：external > pending_diff > 保存态），投影 edStore/deStore/外部宿主适配器。
  const marker = (tab: OpenTab) => {
    if (tab.kind !== "doc") return null;
    if (isExternalSessionSaving(tab.path)) return <span className="tab-spinner" aria-label="保存中" />;
    if (isExternalSessionDirty(tab.path)) return <span className="tab-dot" aria-label="未保存" />;
    const sess = sessions[tab.path];
    if (!sess) return null;
    const pending = diffs.filter((d) => d.state === "pending" && d.relPath === tab.path).length;
    const st = pending > 0 ? "pending_diff" : sess.tabState;
    if (st === "dirty") return <span className="tab-dot" aria-label="未保存" />;
    if (st === "saving") return <span className="tab-spinner" aria-label="保存中" />;
    if (st === "pending_diff" && pending > 0) return <span className="tab-badge">{pending}</span>;
    return null;
  };

  // #5 指针拖动排序：按下记录起点，横移超阈值进入拖动；悬停某标签中线前/后决定插入点；抬起提交 reorder。
  const DRAG_THRESHOLD = 6;
  const onPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    pointerDown.current = { id, x: e.clientX };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const pd = pointerDown.current;
    if (!pd) return;
    if (dragId === null && Math.abs(e.clientX - pd.x) < DRAG_THRESHOLD) return;
    if (dragId === null) {
      setDragId(pd.id);
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    // 命中测试：找到指针下的标签，按其中线决定插入其前或其后（后=下一标签前/末尾）。
    const strip = stripRef.current;
    if (!strip) return;
    const els = Array.from(strip.querySelectorAll<HTMLElement>("[data-tab-id]"));
    let target: string | null = null; // null = 末尾
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) {
        target = el.dataset.tabId ?? null;
        break;
      }
    }
    setDropBefore(target);
  };
  const endDrag = () => {
    if (dragId !== null && dropBefore !== undefined && dropBefore !== dragId) {
      tabsStore.reorder(dragId, dropBefore);
    }
    pointerDown.current = null;
    setDragId(null);
    setDropBefore(undefined);
  };

  const isTabDirty = (target: OpenTab): boolean => {
    if (target.kind !== "doc") return false;
    return Boolean(
      (sessions[target.path] && isDirtyTabState(sessions[target.path].tabState))
      || isExternalSessionDirty(target.path),
    );
  };

  // 标签右键（CTX-MENU-01 / SYS-IC-03）：补齐关闭其他/右侧/全部已保存标签与快捷键列。
  const onContextMenu = (event: React.MouseEvent, id: string) => {
    event.preventDefault();
    setCtxMenu({ x: event.clientX, y: event.clientY, tabId: id });
  };
  const ctxMenuItems: ContextMenuDef[] | null = ctxMenu
    ? (() => {
        const tabIndex = tabs.findIndex((t) => t.id === ctxMenu.tabId);
        const tab = tabIndex >= 0 ? tabs[tabIndex] : undefined;
        const otherTabs = tabs.filter((t) => t.id !== ctxMenu.tabId);
        const rightTabs = tabIndex >= 0 ? tabs.slice(tabIndex + 1) : [];
        const cleanTabs = tabs.filter((t) => !isTabDirty(t));
        const items: ContextMenuDef[] = [
          {
            type: "item",
            id: "close",
            label: "关闭标签",
            shortcut: formatShortcut("Mod+W"),
            onSelect: () => tabsStore.close(ctxMenu.tabId),
          },
          {
            type: "item",
            id: "close-others",
            label: "关闭其他标签",
            disabled: otherTabs.length === 0,
            onSelect: () => {
              for (const other of otherTabs) {
                tabsStore.close(other.id);
              }
            },
          },
          {
            type: "item",
            id: "close-right",
            label: "关闭右侧标签",
            disabled: rightTabs.length === 0,
            onSelect: () => {
              for (const right of rightTabs) {
                tabsStore.close(right.id);
              }
            },
          },
          {
            type: "item",
            id: "close-clean",
            label: "关闭全部已保存标签",
            disabled: cleanTabs.length === 0,
            onSelect: () => {
              for (const clean of cleanTabs) {
                tabsStore.close(clean.id);
              }
            },
          },
        ];
        if (tab && isTabDirty(tab)) {
          const targetPath = tab.path;
          items.push(
            { type: "separator", id: "sep-discard-dirty" },
            {
              type: "item",
              id: "discard-dirty",
              label: "放弃未保存修改",
              danger: true,
              onSelect: () => void discardDocumentSession(targetPath),
            },
          );
        }
        if (tab?.kind === "preview" && isNativeDraftablePreview(tab.path)) {
          const draftPath = nativeDraftPath(tab.path);
          const hasDraft = wsStore.getSnapshot().docs.some((doc) => !doc.isDir && doc.relPath === draftPath);
          items.push(
            { type: "separator", id: "sep-edit-draft" },
            {
              type: "item",
              id: "edit-draft",
              label: hasDraft ? "打开编辑草稿" : "创建编辑草稿",
              onSelect: () => {
                setCtxNotice(null);
                void openNativeDraft(tab.path).catch((error: unknown) => {
                  const err = error as { code?: string; message?: string };
                  setCtxNotice(`打开编辑草稿失败：${err?.message ?? String(error)}`);
                });
              },
            },
          );
        }
        return items;
      })()
    : null;

  const pendingCloseTab = pendingCloseTabId
    ? tabs.find((t) => t.id === pendingCloseTabId) ?? null
    : null;

  return (
    <div className="tabstrip-wrap" data-ui-target="editor-tabs" data-tauri-drag-region>
      <div className="tabstrip-row" data-tauri-drag-region>
        <div className="tabstrip" role="tablist" aria-label="文档标签" ref={stripRef} data-tauri-drag-region>
        {tabs.map((tab, tabIndex) => {
          const rovingId = focusTabId && tabs.some((t) => t.id === focusTabId) ? focusTabId : activeTabId;
          const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
            const moveFocus = (next: OpenTab) => {
              event.preventDefault();
              setFocusTabId(next.id);
              stripRef.current
                ?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(next.id)}"] .tab-main`)
                ?.focus();
            };
            if (event.key === "ArrowLeft" && tabs.length > 0) {
              moveFocus(tabs[(tabIndex - 1 + tabs.length) % tabs.length]);
            } else if (event.key === "ArrowRight" && tabs.length > 0) {
              moveFocus(tabs[(tabIndex + 1) % tabs.length]);
            } else if (event.key === "Home" && tabs.length > 0) {
              moveFocus(tabs[0]);
            } else if (event.key === "End" && tabs.length > 0) {
              moveFocus(tabs[tabs.length - 1]);
            } else if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              if (dragId === null) tabsStore.activate(tab.id);
            } else if (event.key === "Delete") {
              event.preventDefault();
              tabsStore.close(tab.id);
            }
          };
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="presentation"
              className={`tab${tab.id === activeTabId ? " active" : ""}${tab.id === dragId ? " dragging" : ""}${
                dropBefore === tab.id && dragId !== null ? " drop-before" : ""
              }`}
              draggable
              onDragStart={(e) => startReferenceDrag(e.dataTransfer, makeDocReference(tab.path))}
              onContextMenu={(e) => onContextMenu(e, tab.id)}
              onPointerDown={(e) => onPointerDown(e, tab.id)}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div
                className="tab-main"
                role="tab"
                aria-selected={tab.id === activeTabId}
                tabIndex={tab.id === rovingId ? 0 : -1}
                title={tab.path}
                onFocus={() => setFocusTabId(tab.id)}
                onKeyDown={onTabKeyDown}
                onClick={() => dragId === null && tabsStore.activate(tab.id)}
              >
                <span className="tab-glyph">{
                  tab.kind === "preview"
                    ? "◳"
                    : /\.docx$/i.test(tab.path)
                      ? "DOC"
                      : /\.pptx$/i.test(tab.path)
                        ? "PPT"
                        : /\.xlsx$/i.test(tab.path)
                          ? "XLS"
                          : /\.html?$/i.test(tab.path)
                            ? "<>"
                            : /\.txt$/i.test(tab.path)
                              ? "TXT"
                              : "M↓"
                }</span>
                <span className="tab-name">{base(tab.path)}</span>
                {marker(tab)}
              </div>
              <button
                type="button"
                className="tab-close"
                aria-label={`关闭 ${base(tab.path)}`}
                title="关闭"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  tabsStore.close(tab.id);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
        {/* 末尾落点指示（拖到最右） */}
        {dragId !== null && dropBefore === null && <span className="tab-drop-end" aria-hidden="true" />}
        {ctxMenu && ctxMenuItems && (
          <ContextMenu items={ctxMenuItems} x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)} />
        )}
        </div>
        {onHidePane && (
          <div className="tabstrip-ops">
            <PaneHideButton pane="editor" label="隐藏编辑器窗口" onClick={onHidePane} />
          </div>
        )}
      </div>
      {ctxNotice && (
        <div className="tabstrip-notice" role="alert">
          <span>{ctxNotice}</span>
          <button type="button" aria-label="关闭编辑草稿提示" onClick={() => setCtxNotice(null)}>×</button>
        </div>
      )}
      {pendingCloseTab && (
        <div className="tabstrip-confirm" role="alertdialog" aria-label="关闭未保存标签确认">
          <span className="tabstrip-confirm-text">
            “{pendingCloseTab.path}”有未保存修改，关闭将丢失这些修改。
          </span>
          <div className="tabstrip-confirm-actions">
            <button
              type="button"
              className="tabstrip-confirm-danger"
              onClick={() => tabsStore.confirmPendingClose()}
            >
              放弃修改并关闭
            </button>
            <button
              type="button"
              onClick={() => tabsStore.cancelPendingClose()}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
