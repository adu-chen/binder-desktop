import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { activeTableSnapshot, moveActiveTable } from "../../services/edTableOps";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";

function findActiveTablePos(editor: Editor): number | null {
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    return selection.from;
  }
  const $from = selection.$from;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "table") {
      return $from.before(depth);
    }
  }
  return null;
}

function tableElementFromNode(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement;
  const table = element?.closest("table") ?? element?.querySelector("table") ?? null;
  return table instanceof HTMLElement ? table : null;
}

function activeTableElement(editor: Editor): HTMLElement | null {
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.type.name === "table") {
    return tableElementFromNode(editor.view.nodeDOM(selection.from));
  }
  // 真实 TableView 可能用 .tableWrapper 包裹 table；优先从当前选区 DOM 反查，避免依赖
  // nodeDOM(tablePos) 在不同 TipTap/ProseMirror NodeView 下返回 wrapper、table 或 null 的差异。
  const selectionDom = editor.view.domAtPos(selection.from).node;
  const selectedTable = selectionDom === editor.view.dom ? null : tableElementFromNode(selectionDom);
  if (selectedTable) return selectedTable;

  const tablePos = findActiveTablePos(editor);
  if (tablePos === null) return null;
  return tableElementFromNode(editor.view.nodeDOM(tablePos));
}

function tableWrapperFromTable(table: HTMLElement | null): HTMLElement | null {
  const wrapper = table?.closest(".tableWrapper");
  return wrapper instanceof HTMLElement ? wrapper : null;
}

interface MoveControlView {
  anchor: HTMLElement;
  table: HTMLElement;
  moveDirections: Array<"up" | "down">;
  tableId: string | null;
  capabilities: NonNullable<ReturnType<typeof activeTableSnapshot>>["capabilities"];
  headerRow: boolean;
}

function syncTableBoundsVars(anchor: HTMLElement, table: HTMLElement): void {
  const w = table.offsetWidth;
  const h = table.offsetHeight;
  if (w > 0 && h > 0) {
    const left = table.offsetLeft;
    const top = table.offsetTop;
    anchor.style.setProperty("--ed-table-left", `${left}px`);
    anchor.style.setProperty("--ed-table-top", `${top}px`);
    anchor.style.setProperty("--ed-table-right", `${left + w}px`);
    anchor.style.setProperty("--ed-table-bottom", `${top + h}px`);
  } else {
    anchor.style.removeProperty("--ed-table-left");
    anchor.style.removeProperty("--ed-table-top");
    anchor.style.removeProperty("--ed-table-right");
    anchor.style.removeProperty("--ed-table-bottom");
  }
}

/**
 * @GOV
 * codes:    BR-ED-DATA-007-RB-ED-ED-EDIT-019
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-007
 * term_ref: TERM-ED-007
 * boundary: in=ActiveTableSelectionAndTableViewWrapper | out=WrapperAnchoredTemporaryTableControls(structureOrCellShadingOrDocumentFlowMoveOrDeleteViaControlledEditorCommand) | does_not=calculate_cross_container_coordinates_or_enable_drag
 */
export function TableMoveControls({
  editor,
  enabled = true,
  onProperties,
}: {
  editor: Editor | null;
  enabled?: boolean;
  onProperties?: (pos: number) => void;
}) {
  const tableDrag = useRef<{ startY: number; pointer: number; moved: boolean } | null>(null);
  const tableScale = useRef<{
    startX: number;
    startWidth: number;
    pointer: number;
    tableEl: HTMLTableElement;
    colWidths: number[];
    tablePos: number;
  } | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);
  const [scalePreviewPx, setScalePreviewPx] = useState<number | null>(null);
  const [view, setView] = useState<MoveControlView | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // 表格右键（CTX-MENU-01）：删除表格快捷入口（stopPropagation 避免冒泡到编辑器右键）。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);

  const update = useCallback(() => {
    if (!enabled || !editor || editor.isDestroyed) {
      setView(null);
      return;
    }
    const snapshot = activeTableSnapshot(editor);
    const table = activeTableElement(editor);
    const anchor = tableWrapperFromTable(table);
    if (anchor && table) syncTableBoundsVars(anchor, table);
    setView(anchor && table
      ? {
          anchor,
          table,
          moveDirections: snapshot?.moveDirections ?? [],
          tableId: snapshot?.tableId ?? null,
          capabilities: snapshot?.capabilities ?? [],
          headerRow: snapshot?.headerRow ?? false,
        }
      : null);
  }, [editor, enabled]);

  useEffect(() => {
    if (!view) return;
    const { anchor, table } = view;
    syncTableBoundsVars(anchor, table);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncTableBoundsVars(anchor, table));
    ro.observe(table);
    ro.observe(anchor);
    return () => ro.disconnect();
  }, [view]);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (controlsRef.current && e.target instanceof Node && controlsRef.current.contains(e.target)) return;
      setMoreOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [moreOpen]);

  useEffect(() => {
    if (!editor || !enabled) {
      setView(null);
      return;
    }
    let frame = 0;
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    update();
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    // WebKit 中再次点击原单元格不一定产生 selectionUpdate；DOM 事件确保控件仍能被唤起。
    editor.view.dom.addEventListener("pointerup", schedule);
    editor.view.dom.addEventListener("keyup", schedule);
    editor.view.dom.addEventListener("focusin", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
      editor.view.dom.removeEventListener("pointerup", schedule);
      editor.view.dom.removeEventListener("keyup", schedule);
      editor.view.dom.removeEventListener("focusin", schedule);
    };
  }, [editor, enabled, update]);

  if (!view) return null;

  const move = (direction: "up" | "down") => {
    setMoreOpen(false);
    moveActiveTable(direction);
    requestAnimationFrame(update);
  };
  const remove = () => {
    setMoreOpen(false);
    const removed = editor?.chain().focus().deleteTable().run() ?? false;
    if (removed) setView(null);
    else requestAnimationFrame(update);
  };
  // 表格右键（CTX-MENU-01）：仅提供「删除表格」。
  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({ x: event.clientX, y: event.clientY });
  };
  const ctxMenuItems: ContextMenuEntry[] | null = ctxMenu
    ? [{ type: "item", id: "delete", label: "删除表格", danger: true, onSelect: remove }]
    : null;
  const supports = (capability: MoveControlView["capabilities"][number]) => view.capabilities.includes(capability);
  const safeEditor = editor as Partial<Editor> | null;
  const tableCan = safeEditor?.can?.() as { mergeCells?: () => boolean; splitCell?: () => boolean } | undefined;

  const selectWholeTable = () => {
    setMoreOpen(false);
    if (!editor) return;
    const tablePos = findActiveTablePos(editor);
    if (tablePos === null) return;
    const tableNode = editor.state.doc.nodeAt(tablePos);
    if (!tableNode || tableNode.type.name !== "table") return;
    const map = TableMap.get(tableNode);
    if (map.map.length === 0) return;
    const firstCellPos = tablePos + 1 + map.map[0];
    const lastCellPos = tablePos + 1 + map.map[map.map.length - 1];
    const sel = CellSelection.create(editor.state.doc, firstCellPos, lastCellPos);
    editor.view.dispatch(editor.state.tr.setSelection(sel));
    editor.view.focus();
    requestAnimationFrame(update);
  };

  const commitTableScale = (tablePos: number, baseColWidths: number[], ratio: number) => {
    if (!editor || editor.isDestroyed) return;
    const tableNode = editor.state.doc.nodeAt(tablePos);
    if (!tableNode || tableNode.type.name !== "table") return;
    const map = TableMap.get(tableNode);
    const scaled = baseColWidths.map((w) => Math.max(36, Math.round(w * ratio)));
    const tr = editor.state.tr;
    const seen = new Set<number>();
    for (let i = 0; i < map.map.length; i += 1) {
      const offset = map.map[i];
      if (seen.has(offset)) continue;
      seen.add(offset);
      const cellPos = tablePos + 1 + offset;
      const cell = editor.state.doc.nodeAt(cellPos);
      if (!cell) continue;
      const col = i % map.width;
      const colspan = Number(cell.attrs.colspan ?? 1);
      const nextWidths = Array.from({ length: colspan }, (_, k) => scaled[col + k] ?? 80);
      tr.setNodeMarkup(cellPos, undefined, { ...cell.attrs, colwidth: nextWidths });
    }
    if (tr.docChanged) editor.view.dispatch(tr);
  };

  return createPortal(
    <>
      <button
        type="button"
        className="ed-table-corner-handle"
        aria-label="全选或拖动表格"
        title="单击选中整表；按住上下拖动整张表格"
        style={{ touchAction: "none" }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(event) => {
          if (!editor || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          tableDrag.current = { startY: event.clientY, pointer: event.pointerId, moved: false };
          document.body.classList.add("ed-obj-dragging");
        }}
        onPointerMove={(event) => {
          const state = tableDrag.current;
          if (!state || state.pointer !== event.pointerId) return;
          const deltaY = event.clientY - state.startY;
          if (Math.abs(deltaY) < 26) return;
          const direction = deltaY < 0 ? "up" : "down";
          const result = moveActiveTable(direction);
          if (result.ok) {
            state.startY = event.clientY;
            state.moved = true;
            requestAnimationFrame(update);
          }
        }}
        onLostPointerCapture={() => {
          tableDrag.current = null;
          document.body.classList.remove("ed-obj-dragging");
        }}
        onPointerUp={(event) => {
          const state = tableDrag.current;
          document.body.classList.remove("ed-obj-dragging");
          if (state?.pointer === event.pointerId) {
            tableDrag.current = null;
            if (!state.moved) selectWholeTable();
          }
        }}
      >
        ✛
      </button>
      <button
        type="button"
        className="ed-table-resize-handle"
        aria-label="等比缩放整个表格"
        title="按住拖拽等比放大或缩小整张表格"
        style={{ touchAction: "none" }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(event) => {
          const tableEl = view.anchor.querySelector("table");
          if (!editor || !tableEl || event.button !== 0 || !editor.isEditable) return;
          const tablePos = findActiveTablePos(editor);
          if (tablePos === null) return;
          const tableNode = editor.state.doc.nodeAt(tablePos);
          if (!tableNode || tableNode.type.name !== "table") return;
          const map = TableMap.get(tableNode);
          if (map.width <= 0) return;
          const rect = tableEl.getBoundingClientRect();
          if (rect.width <= 0) return;
          const colEls = Array.from(tableEl.querySelectorAll("colgroup col"));
          const fallbackW = Math.max(48, Math.round(rect.width / map.width));
          const colWidths = Array.from({ length: map.width }, (_, idx) => {
            const w = Number.parseFloat((colEls[idx] as HTMLElement | undefined)?.style.width ?? "");
            return Number.isFinite(w) && w >= 36 ? w : fallbackW;
          });
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          document.body.classList.add("ed-obj-dragging");
          tableScale.current = {
            startX: event.clientX,
            startWidth: rect.width,
            pointer: event.pointerId,
            tableEl,
            colWidths,
            tablePos,
          };
          setScalePreviewPx(Math.round(rect.width));
        }}
        onPointerMove={(event) => {
          const st = tableScale.current;
          if (!st || st.pointer !== event.pointerId) return;
          const nextW = Math.max(160, Math.min(960, st.startWidth + (event.clientX - st.startX)));
          st.tableEl.style.width = `${Math.round(nextW)}px`;
          syncTableBoundsVars(view.anchor, st.tableEl);
          setScalePreviewPx(Math.round(nextW));
        }}
        onLostPointerCapture={() => {
          if (tableScale.current) tableScale.current.tableEl.style.removeProperty("width");
          tableScale.current = null;
          setScalePreviewPx(null);
          document.body.classList.remove("ed-obj-dragging");
        }}
        onPointerUp={(event) => {
          const st = tableScale.current;
          document.body.classList.remove("ed-obj-dragging");
          if (!st || st.pointer !== event.pointerId) return;
          tableScale.current = null;
          const nextW = Math.max(160, Math.min(960, st.startWidth + (event.clientX - st.startX)));
          st.tableEl.style.removeProperty("width");
          setScalePreviewPx(null);
          const ratio = nextW / st.startWidth;
          if (Math.abs(ratio - 1) > 0.02) {
            commitTableScale(st.tablePos, st.colWidths, ratio);
          }
        }}
      >
        ⤡
      </button>
      {scalePreviewPx !== null && (
        <span className="ed-table-scale-badge" role="status">{scalePreviewPx}px</span>
      )}
      <div
        ref={controlsRef}
        className="ed-table-move-controls"
        role="group"
        aria-label="表格位置移动"
        data-table-id={view.tableId ?? undefined}
        onContextMenu={onContextMenu}
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="上方插行"
          title="上方插入行"
          disabled={!supports("insert_row")}
          onClick={() => editor?.chain().focus().addRowBefore().run()}
        >
          +行
        </button>
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="右侧插列"
          title="右侧插入列"
          disabled={!supports("insert_column")}
          onClick={() => editor?.chain().focus().addColumnAfter().run()}
        >
          +列
        </button>
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="合并选中单元格"
          title="合并矩形选区内的单元格"
          disabled={!supports("merge_cells") || !(tableCan?.mergeCells?.() ?? false)}
          onClick={() => editor?.chain().focus().mergeCells().run()}
        >
          合并
        </button>
        <button
          type="button"
          className="ed-obj-btn ed-obj-btn-text"
          aria-label="拆分当前单元格"
          title="拆分当前合并单元格"
          disabled={!supports("split_cell") || !(tableCan?.splitCell?.() ?? false)}
          onClick={() => editor?.chain().focus().splitCell().run()}
        >
          拆分
        </button>
        <span className="ed-obj-sep" aria-hidden="true" />
        <button
          type="button"
          className={`ed-obj-btn ed-obj-more-trigger${moreOpen ? " is-active" : ""}`}
          aria-label="更多表格操作"
          title="更多表格操作（选整表、删除行列、上下移、属性、删表）"
          aria-expanded={moreOpen}
          aria-haspopup="menu"
          onClick={() => setMoreOpen((v) => !v)}
        >
          ⋯
        </button>
        {moreOpen && (
          <div className="ed-obj-popover" role="menu" aria-label="更多表格操作">
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="选中整个表格"
              onClick={selectWholeTable}
            >
              <span>选中整表</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="删除当前行"
              disabled={!supports("delete_row")}
              onClick={() => {
                setMoreOpen(false);
                editor?.chain().focus().deleteRow().run();
              }}
            >
              <span>删除当前行</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="删除当前列"
              disabled={!supports("delete_column")}
              onClick={() => {
                setMoreOpen(false);
                editor?.chain().focus().deleteColumn().run();
              }}
            >
              <span>删除当前列</span>
            </button>
            <span className="ed-obj-menu-divider" aria-hidden="true" />
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="表格上移一块"
              disabled={!view.moveDirections.includes("up")}
              onClick={() => move("up")}
            >
              <span>上移</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item"
              aria-label="表格下移一块"
              disabled={!view.moveDirections.includes("down")}
              onClick={() => move("down")}
            >
              <span>下移</span>
            </button>
            {onProperties && (
              <button
                type="button"
                role="menuitem"
                className="ed-obj-menu-item"
                aria-label="表格属性与边框列宽"
                onClick={() => {
                  setMoreOpen(false);
                  if (!editor?.state) return;
                  const tablePos = findActiveTablePos(editor);
                  if (tablePos !== null) onProperties(tablePos);
                }}
              >
                <span>对象属性</span>
              </button>
            )}
            <span className="ed-obj-menu-divider" aria-hidden="true" />
            <button
              type="button"
              role="menuitem"
              className="ed-obj-menu-item is-danger"
              aria-label="删除表格"
              onClick={remove}
            >
              <span>删除表格</span>
            </button>
          </div>
        )}
        {ctxMenu && ctxMenuItems && (
          <ContextMenu items={ctxMenuItems} x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)} />
        )}
      </div>
    </>,
    view.anchor,
  );
}
