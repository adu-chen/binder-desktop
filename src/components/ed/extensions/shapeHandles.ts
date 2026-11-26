import { DOMSerializer } from "@tiptap/pm/model";
import type { NodeViewRendererProps } from "@tiptap/core";

/** Pointer moves preview locally. Releasing commits one geometry transaction. */
export function shapeNodeView({ editor, node, getPos }: NodeViewRendererProps) {
  const dom = DOMSerializer.fromSchema(editor.schema).serializeNode(node) as HTMLElement;
  const svg = dom.querySelector("svg")!;
  dom.contentEditable = "false";
  const handles = dom.ownerDocument.createElement("span");
  handles.className = "ed-shape-handles";
  const applyBoxSize = (w: number, h: number) => {
    dom.style.width = `${w}px`;
    dom.style.height = `${h}px`;
    handles.style.width = `${w}px`;
    handles.style.height = `${h}px`;
  };
  applyBoxSize(Number(node.attrs.width) || 160, Number(node.attrs.height) || 90);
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
          reset();
          svg.style.transform = initialTransform;
        };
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
    stopEvent: (event: Event) => event.target instanceof Element && handles.contains(event.target),
    ignoreMutation: () => true,
  };
}
