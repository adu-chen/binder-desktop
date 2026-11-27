import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { moveTableRowTo, currentRowIndex } from "../../services/edTableCommands";
import { activeTableSnapshot, moveActiveTable } from "../../services/edTableOps";
import { normalizeTableCellShading } from "./extensions/TableCellShading";
import { ContextMenu, type ContextMenuDef } from "../shell/ContextMenu";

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
  moveDirections: Array<"up" | "down">;
  tableId: string | null;
  capabilities: NonNullable<ReturnType<typeof activeTableSnapshot>>["capabilities"];
  headerRow: boolean;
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
  const drag = useRef<{ doc: Editor["state"]["doc"]; row: number; table: HTMLTableElement; pointer: number } | null>(null);
  const tableDrag = useRef<{ startY: number; pointer: number; moved: boolean } | null>(null);
  const tableScale = useRef<{
    startX: number;
    startWidth: number;
    pointer: number;
    tableEl: HTMLTableElement;
    colWidths: number[];
    tablePos: number;
  } | null>(null);
  const [scalePreviewPx, setScalePreviewPx] = useState<number | null>(null);
  const [view, setView] = useState<MoveControlView | null>(null);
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
    setView(anchor
      ? {
          anchor,
          moveDirections: snapshot?.moveDirections ?? [],
          tableId: snapshot?.tableId ?? null,
          capabilities: snapshot?.capabilities ?? [],
          headerRow: snapshot?.headerRow ?? false,
        }
      : null);
  }, [editor, enabled]);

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
    moveActiveTable(direction);
    requestAnimationFrame(update);
  };
  const remove = () => {
    const removed = editor?.chain().focus().deleteTable().run() ?? false;
    if (removed) setView(null);
    else requestAnimationFrame(update);
  };
  // 表格右键（CTX-MENU-01）：仅提供「删除表格」（行/列/合并/底纹等已有浮动控件）。
  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({ x: event.clientX, y: event.clientY });
  };
  const ctxMenuItems: ContextMenuDef[] | null = ctxMenu
    ? [{ type: "item", id: "delete", label: "删除表格", danger: true, onSelect: remove }]
    : null;
  const supports = (capability: MoveControlView["capabilities"][number]) => view.capabilities.includes(capability);
  const safeEditor = editor as Partial<Editor> | null;
  const tableCan = safeEditor?.can?.() as { mergeCells?: () => boolean; splitCell?: () => boolean } | undefined;
  const activeCellShading = normalizeTableCellShading(
    safeEditor?.getAttributes?.(safeEditor.isActive?.("tableHeader") ? "tableHeader" : "tableCell").backgroundColor,
  );

  const selectWholeTable = () => {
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
        onLostPointerCapture={() => { tableDrag.current = null; }}
        onPointerUp={(event) => {
          const state = tableDrag.current;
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
          setScalePreviewPx(Math.round(nextW));
        }}
        onLostPointerCapture={() => {
          if (tableScale.current) tableScale.current.tableEl.style.removeProperty("width");
          tableScale.current = null;
          setScalePreviewPx(null);
        }}
        onPointerUp={(event) => {
          const st = tableScale.current;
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
      <span className="ed-context-label">表格</span>
      <button
        type="button"
        aria-label="选中整个表格"
        title="选中整个表格（可复制、剪切、删除）"
        onClick={() => {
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
        }}
      >
        整表
      </button>
      <button
        type="button"
        title="按住上下拖动整张表格在文档中的位置"
        aria-label="拖动整张表格"
        style={{ touchAction: "none", cursor: "grab" }}
        disabled={!editor?.isEditable || view.moveDirections.length === 0}
        onPointerDown={event => {
          if (!editor || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          tableDrag.current = { startY: event.clientY, pointer: event.pointerId, moved: false };
        }}
        onPointerMove={event => {
          const state = tableDrag.current;
          if (!state || state.pointer !== event.pointerId) return;
          const deltaY = event.clientY - state.startY;
          if (Math.abs(deltaY) < 28) return;
          const direction = deltaY < 0 ? "up" : "down";
          const result = moveActiveTable(direction);
          if (result.ok) {
            state.startY = event.clientY;
            requestAnimationFrame(update);
          }
        }}
        onLostPointerCapture={() => { tableDrag.current = null; }}
        onPointerUp={event => {
          if (tableDrag.current?.pointer === event.pointerId) tableDrag.current = null;
        }}
      >
        拖表
      </button>
      <button
        type="button"
        title="将当前行拖到同表的目标行"
        aria-label="拖动当前行"
        style={{ touchAction: "none", cursor: "grab" }}
        disabled={!editor?.isEditable || !supports("insert_row")}
        onPointerDown={event => {
          const table = view.anchor.querySelector("table");
          if (!editor || !table || event.button !== 0) return;
          const row = currentRowIndex(editor.state.tr);
          if (row === null) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { doc: editor.state.doc, row, table, pointer: event.pointerId };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerUp={event => {
          const start = drag.current;
          drag.current = null;
          if (!editor || !start || start.pointer !== event.pointerId || start.doc !== editor.state.doc || currentRowIndex(editor.state.tr) !== start.row) return;
          const target = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest("tr");
          if (!target || target.closest("table") !== start.table) return;
          const tr = editor.state.tr;
          if (moveTableRowTo(tr, target.rowIndex)) editor.view.dispatch(tr);
        }}
      >拖行</button>
      <button
        type="button"
        aria-label="上方插行"
        title="上方插行"
        disabled={!supports("insert_row")}
        onClick={() => editor?.chain().focus().addRowBefore().run()}
      >
        +行
      </button>
      <button
        type="button"
        aria-label="右侧插列"
        title="右侧插列"
        disabled={!supports("insert_column")}
        onClick={() => editor?.chain().focus().addColumnAfter().run()}
      >
        +列
      </button>
      <button
        type="button"
        aria-label="删除当前行"
        title="删除当前行"
        disabled={!supports("delete_row")}
        onClick={() => editor?.chain().focus().deleteRow().run()}
      >
        −行
      </button>
      <button
        type="button"
        aria-label="删除当前列"
        title="删除当前列"
        disabled={!supports("delete_column")}
        onClick={() => editor?.chain().focus().deleteColumn().run()}
      >
        −列
      </button>
      <button
        type="button"
        aria-label="切换表头行"
        title={view.headerRow ? "取消表头行" : "设为表头行"}
        disabled={!supports("set_header_row")}
        onClick={() => editor?.chain().focus().toggleHeaderRow().run()}
      >
        表头
      </button>
      <button
        type="button"
        aria-label="合并选中单元格"
        title="合并矩形选区内的单元格"
        disabled={!supports("merge_cells") || !(tableCan?.mergeCells?.() ?? false)}
        onClick={() => editor?.chain().focus().mergeCells().run()}
      >
        合并
      </button>
      <button
        type="button"
        aria-label="拆分当前单元格"
        title="拆分当前合并单元格"
        disabled={!supports("split_cell") || !(tableCan?.splitCell?.() ?? false)}
        onClick={() => editor?.chain().focus().splitCell().run()}
      >
        拆分
      </button>
      <label className="ed-context-color" title="设置所选单元格底纹">
        <span>底纹</span>
        <input
          type="color"
          aria-label="单元格底纹颜色"
          value={activeCellShading ?? "#FFF2CC"}
          disabled={!supports("set_cell_background")}
          onChange={(event) => editor?.chain().focus().setCellAttribute("backgroundColor", event.target.value.toUpperCase()).run()}
        />
      </label>
      {onProperties && (
        <button
          type="button"
          aria-label="表格属性与边框列宽"
          title="打开表格属性（边框预设与逐列列宽）"
          onClick={() => {
            if (!editor?.state) return;
            const tablePos = findActiveTablePos(editor);
            if (tablePos !== null) onProperties(tablePos);
          }}
        >
          属性
        </button>
      )}
      <button
        type="button"
        aria-label="表格上移一块"
        title="表格上移一块"
        disabled={!view.moveDirections.includes("up")}
        onClick={() => move("up")}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label="表格下移一块"
        title="表格下移一块"
        disabled={!view.moveDirections.includes("down")}
        onClick={() => move("down")}
      >
        ↓
      </button>
      <button
        type="button"
        className="ed-table-delete"
        aria-label="删除表格"
        title="删除表格"
        onClick={remove}
      >
        ×
      </button>
      {ctxMenu && ctxMenuItems && (
        <ContextMenu items={ctxMenuItems} x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)} />
      )}
    </div>
    </>,
    view.anchor,
  );
}
