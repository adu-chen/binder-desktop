import { DOMSerializer } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import type { NodeViewRendererProps } from "@tiptap/core";
import { setObjectLayoutOffset } from "../../../services/edObjectCommands";

/** Pointer moves preview locally. Releasing commits one geometry transaction. Double-click edits shape text inline. */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-RB-ED-ED-EDIT-400
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=ShapeNodeViewProps | out=ShapeNodeViewSurface | does_not=own_db_truth
 */
export function shapeNodeView({ editor, node, getPos }: NodeViewRendererProps) {
  const dom = DOMSerializer.fromSchema(editor.schema).serializeNode(node) as HTMLElement;
  const svg = dom.querySelector("svg")!;
  dom.contentEditable = "false";
  const handles = dom.ownerDocument.createElement("span");
  handles.className = "ed-shape-handles";
  let inlineInput: HTMLInputElement | null = null;

  const openInlineTextEditor = () => {
    if (!editor.isEditable || inlineInput) return;
    const input = dom.ownerDocument.createElement("input");
    input.type = "text";
    input.className = "ed-shape-inline-input";
    input.setAttribute("aria-label", "编辑形状文字");
    input.value = String(node.attrs.text ?? "");
    inlineInput = input;

    let finished = false;
    const close = (commit: boolean) => {
      if (finished) return;
      finished = true;
      const nextText = input.value;
      input.remove();
      inlineInput = null;
      if (!commit) return;
      const pos = getPos();
      if (typeof pos !== "number") return;
      const fresh = editor.state.doc.nodeAt(pos);
      if (!fresh || fresh.type.name !== "shape") return;
      if (nextText !== String(fresh.attrs.text ?? "")) {
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...fresh.attrs, text: nextText });
        try {
          tr.setSelection(NodeSelection.create(tr.doc, pos));
        } catch {
          // 忽略选区恢复异常
        }
        editor.view.dispatch(tr);
      }
    };

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        close(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      }
    });
    input.addEventListener("pointerdown", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("blur", () => close(true));

    dom.append(input);
    input.focus();
    input.select();
  };

  dom.addEventListener("dblclick", (event) => {
    if (event.target instanceof Element && handles.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    openInlineTextEditor();
  });
  const applyBoxSize = (w: number, h: number) => {
    dom.style.width = `${w}px`;
    dom.style.height = `${h}px`;
    handles.style.width = `${w}px`;
    handles.style.height = `${h}px`;
  };
  applyBoxSize(Number(node.attrs.width) || 160, Number(node.attrs.height) || 90);
  const initWrap = typeof node.attrs.ooxmlWrap === "string" ? node.attrs.ooxmlWrap.trim() : "";
  if (initWrap === "front" || initWrap === "behind") {
    const ox = typeof node.attrs.layoutOffsetX === "number" ? node.attrs.layoutOffsetX : 0;
    const oy = typeof node.attrs.layoutOffsetY === "number" ? node.attrs.layoutOffsetY : 0;
    dom.style.setProperty("--ed-offset-x", `${ox}px`);
    dom.style.setProperty("--ed-offset-y", `${oy}px`);
  }
  svg.addEventListener("pointerdown", (down) => {
    const wm = node.attrs.ooxmlWrap;
    if (down.button !== 0 || !editor.isEditable || (wm !== "front" && wm !== "behind")) return;
    const startX = down.clientX;
    const startY = down.clientY;
    const baseX = typeof node.attrs.layoutOffsetX === "number" ? node.attrs.layoutOffsetX : 0;
    const baseY = typeof node.attrs.layoutOffsetY === "number" ? node.attrs.layoutOffsetY : 0;
    let nextX = baseX;
    let nextY = baseY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) {
        moved = true;
        dom.ownerDocument.body.classList.add("ed-obj-dragging");
      }
      nextX = Math.max(-400, Math.min(680, Math.round(baseX + dx)));
      nextY = Math.max(-600, Math.min(800, Math.round(baseY + dy)));
      dom.style.setProperty("--ed-offset-x", `${nextX}px`);
      dom.style.setProperty("--ed-offset-y", `${nextY}px`);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      dom.ownerDocument.body.classList.remove("ed-obj-dragging");
      if (!moved) return;
      const pos = getPos();
      if (typeof pos !== "number") return;
      const tr = editor.state.tr;
      if (setObjectLayoutOffset(tr, pos, nextX, nextY)) {
        try {
          tr.setSelection(NodeSelection.create(tr.doc, pos));
        } catch {
          // ignore
        }
        editor.view.dispatch(tr);
      }
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
  });
  const reset = () => {
    const w = Number(node.attrs.width) || 160;
    const h = Number(node.attrs.height) || 90;
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    applyBoxSize(w, h);
  };
  if (node.attrs.anchor === "inline") {
    for (const edge of ["nw", "n", "ne", "e", "se", "s", "sw", "w", "rotate"]) {
      const grip = dom.ownerDocument.createElement("button");
      grip.type = "button";
      grip.tabIndex = -1;
      grip.dataset.edge = edge;
      grip.title = edge === "rotate" ? "旋转形状" : "调整形状尺寸";
      grip.setAttribute("aria-label", grip.title);
      grip.onpointerdown = down => {
        if (down.button !== 0 || !editor.isEditable) return;
        down.preventDefault();
        down.stopPropagation();
        const box = dom.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const startX = down.clientX, startY = down.clientY;
        const initialTransform = svg.style.transform;
        const angle = (x: number, y: number) => Math.atan2(y - box.top - box.height / 2, x - box.left - box.width / 2) * 180 / Math.PI;
        let patch: Record<string, number> = {};
        const preview = (event: PointerEvent) => {
          if (event.pointerId !== down.pointerId) return;
          if (edge === "rotate") {
            patch.rotation = ((Number(node.attrs.rotation ?? 0) + angle(event.clientX, event.clientY) - angle(startX, startY)) % 360 + 360) % 360;
            svg.style.transform = `rotate(${patch.rotation}deg) scale(${node.attrs.flipH ? -1 : 1}, ${node.attrs.flipV ? -1 : 1})`;
          } else {
            const resize = (size: number, delta: number, span: number) =>
              Math.max(1, Math.min(10000, Math.round(size * (1 + delta / span))));
            if (/[ew]/.test(edge)) {
              const dx = (event.clientX - startX) * (edge.includes("w") ? -1 : 1);
              patch.width = resize(node.attrs.width, dx, box.width);
            }
            if (/[ns]/.test(edge)) {
              const dy = (event.clientY - startY) * (edge.includes("n") ? -1 : 1);
              patch.height = resize(node.attrs.height, dy, box.height);
            }
            for (const [key, value] of Object.entries(patch)) svg.setAttribute(key, String(value));
            applyBoxSize(
              patch.width ?? (Number(node.attrs.width) || 160),
              patch.height ?? (Number(node.attrs.height) || 90),
            );
          }
        };
        const cancel = () => {
          grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null;
          dom.ownerDocument.body.classList.remove("ed-obj-dragging");
          reset();
          svg.style.transform = initialTransform;
        };
        dom.ownerDocument.body.classList.add("ed-obj-dragging");
        grip.setPointerCapture(down.pointerId);
        grip.onpointermove = preview;
        grip.onlostpointercapture = cancel;
        grip.onpointerup = up => {
          if (up.pointerId !== down.pointerId) return;
          preview(up);
          cancel();
          const pos = getPos();
          if (typeof pos !== "number" || editor.state.doc.nodeAt(pos) !== node) return;
          if (Object.entries(patch).some(([k,v]) => v !== Number(node.attrs[k] ?? 0))) {
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch }));
          }
        };
      };
      handles.append(grip);
    }
    dom.append(handles);
  }
  return {
    dom,
    selectNode: () => dom.classList.add("ProseMirror-selectednode"),
    deselectNode: () => dom.classList.remove("ProseMirror-selectednode"),
    stopEvent: (event: Event) =>
      (event.target instanceof Element && handles.contains(event.target))
      || (inlineInput !== null && event.target instanceof Node && inlineInput.contains(event.target)),
    ignoreMutation: () => true,
  };
}
