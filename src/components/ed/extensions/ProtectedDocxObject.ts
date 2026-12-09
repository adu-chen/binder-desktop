import { Node, mergeAttributes, type Editor, type Range } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { renderChartDisplay } from "../../prv/chartDisplayRender";
import type { ChartDisplay } from "../../../docxEngine/types";
import { setObjectLayoutOffset } from "../../../services/edObjectCommands";

interface ProtectedPresentation {
  update: (presentations: ReadonlyMap<string, string>) => void;
}

declare module "@tiptap/core" {
  interface Storage {
    protectedDocxObject: {
      presentations: ReadonlyMap<string, string>;
      mounted: Set<ProtectedPresentation>;
      savingRevisions: Set<string>;
    };
  }
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-537
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-DOC-DATA-002
 * boundary: in=EditorAndProtectedObjects | out=ProtectedPresentationsSet | effect=memory | does_not=own_db_truth | consumer=BR-DOC-DATA-002
 */
export function setProtectedDocxPresentations(editor: Editor, presentations: ReadonlyMap<string, string>) {
  const storage = editor.storage.protectedDocxObject;
  storage.presentations = presentations;
  storage.mounted.forEach((view) => view.update(presentations));
}

function presentationStyle(properties: string[]) {
  return {
    default: "",
    parseHTML: (el: HTMLElement) => properties.map((property) => {
      const value = el.style.getPropertyValue(property);
      return value && !/[;{}]/.test(value) ? `${property}:${value}` : "";
    }).filter(Boolean).join(";"),
    renderHTML: (attrs: Record<string, string>) => attrs.paperStyle ? { style: attrs.paperStyle } : {},
  };
}

type RevisionDecision = "accept" | "reject";
export const protectedRevisionDecision = "protectedRevisionDecision";

function keepsRevision(kind: string, decision: RevisionDecision) {
  return (decision === "accept") === (kind === "insert");
}

function dataAttribute(name: string) {
  return {
    default: null,
    parseHTML: (el: HTMLElement) => el.getAttribute(name),
  };
}

export const ProtectedDocxRun = Node.create({
  name: "protectedDocxRun",
  inline: true,
  content: "text*",
  marks: "",

  addAttributes() {
    return {
      slot: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-docx-text-slot"),
        renderHTML: (attrs) => attrs.slot === null ? {} : { "data-docx-text-slot": attrs.slot },
      },
      locked: { ...dataAttribute("data-docx-locked-run"), rendered: false },
      revisionId: { ...dataAttribute("data-docx-revision-id"), rendered: false },
      decision: { ...dataAttribute("data-docx-revision-decision"), rendered: false },
      paperStyle: presentationStyle(["color", "background-color", "font-family", "font-size",
        "font-weight", "font-style", "text-decoration", "vertical-align"]),
    };
  },

  parseHTML() {
    return [{ tag: "span[data-docx-text-slot], span[data-docx-locked-run]", preserveWhitespace: "full", priority: 100 }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const { locked, revisionId, decision } = node.attrs;
    if (!locked) return ["span", HTMLAttributes, 0];
    return ["span", {
      ...HTMLAttributes,
      "data-docx-locked-run": locked,
      ...(revisionId === null ? {} : { "data-docx-revision-id": revisionId }),
      ...(decision ? { "data-docx-revision-decision": decision } : {}),
      ...(decision && keepsRevision(locked, decision) ? {} : { contenteditable: "false" }),
      ...(revisionId !== null && !decision ? { tabindex: 0, role: "button", "aria-label": locked === "insert" ? "插入修订" : "删除修订" } : {}),
      ...(decision && !keepsRevision(locked, decision) ? { hidden: "" } : {}),
    }, 0];
  },
});

export const ProtectedDocxLine = Node.create({
  name: "protectedDocxLine",
  content: "protectedDocxRun*",
  marks: "",
  addAttributes() { return { paperStyle: presentationStyle(["text-align"]) }; },
  parseHTML() { return [{ tag: 'p[data-docx-protected-line="1"]', preserveWhitespace: "full", priority: 100 }]; },
  renderHTML({ HTMLAttributes }) { return ["p", { ...HTMLAttributes, "data-docx-protected-line": "1" }, 0]; },
});

/** Keep the original paragraph/run boundaries and immutable revision content. */
/**
 * @GOV
 * codes: BR-ED-DATA-003-GUARD-ED-ED-EDIT-041, BR-DOC-DATA-002-GUARD-ED-ED-EDIT-041
 * type: GUARD
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003, BR-DOC-DATA-002
 * boundary: in=ProtectedDocxObjectBeforeAndAfterAndRevisionTransaction | out=ProtectedSourceTransactionPermission
 */
export function permitsProtectedTextChange(before: PMNode, after: PMNode | null, revisionTransaction: boolean) {
  if (before.type.name !== "protectedDocxObject" || before.attrs.editLayout !== "1"
    || !after || !before.sameMarkup(after) || before.childCount !== after.childCount) return false;
  for (let i = 0; i < before.childCount; i += 1) {
    const line = before.child(i);
    const nextLine = after.child(i);
    if (!line.sameMarkup(nextLine) || line.childCount !== nextLine.childCount) return false;
    for (let j = 0; j < line.childCount; j += 1) {
      const run = line.child(j);
      const nextRun = nextLine.child(j);
      if (run.sameMarkup(nextRun)) {
        const writable = run.attrs.slot !== null
          || (run.attrs.decision && keepsRevision(run.attrs.locked, run.attrs.decision));
        if (!writable && !run.eq(nextRun)) return false;
      } else {
        const { revisionId, locked, decision } = nextRun.attrs;
        if (!revisionTransaction || revisionId === null || !locked
          || (decision !== null && decision !== "accept" && decision !== "reject")
          || (decision && !keepsRevision(locked, decision) && nextRun.content.size !== 0)
          || !run.hasMarkup(nextRun.type, { ...nextRun.attrs, decision: run.attrs.decision }, nextRun.marks)) return false;
      }
    }
  }
  return true;
}

export const ProtectedDocxObject = Node.create({
  name: "protectedDocxObject",
  group: "block",
  content: "protectedDocxLine*",
  selectable: true,
  draggable: false,

  addStorage() {
    return { presentations: new Map<string, string>(), mounted: new Set<ProtectedPresentation>(), savingRevisions: new Set<string>() };
  },

  addAttributes() {
    return {
      fallback: {
        default: "", rendered: false,
        parseHTML: (el) => el.getAttribute("data-docx-text-layout") === "1" ? "" : el.textContent ?? "",
      },
      chartJson: { default: null, rendered: false },
      editLayout: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-docx-text-layout"),
        renderHTML: (attrs) => attrs.editLayout ? { "data-docx-text-layout": attrs.editLayout } : {},
      },
      revisionModel: {
        ...dataAttribute("data-docx-revision-model"),
        renderHTML: (attrs) => attrs.revisionModel ? { "data-docx-revision-model": attrs.revisionModel } : {},
      },
      textDirection: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-text-direction"),
        renderHTML: (attrs) =>
          attrs.textDirection && attrs.textDirection !== "lrTb"
            ? { "data-text-direction": attrs.textDirection }
            : {},
      },
      paperStyle: presentationStyle(["width", "height", "min-height", "background-color", "border-color", "border-width", "border-style", "border-radius"]),
    };
  },

  parseHTML() {
    return [
      { tag: '[data-docx-protected="1"][data-docx-index][data-docx-text-layout="1"]', priority: 80 },
      // Binder 新建文本框首次保存前没有 docx-index；仍应作为可编辑文本布局在标签切换/重载后存活。
      { tag: '[data-docx-protected="1"][data-docx-text-layout="1"][data-docx-protected-kind="textbox"]', priority: 80 },
      { tag: '[data-docx-protected="1"][data-docx-index]', priority: 70, getContent: () => Fragment.empty },
    ];
  },

  renderText({ node, range, pos }: { node: PMNode; range?: Range; pos: number }) {
    if (node.attrs.editLayout !== "1") return String(node.attrs.fallback);
    const from = range ? Math.max(0, range.from - pos - 1) : 0;
    const to = range ? Math.min(node.content.size, range.to - pos - 1) : node.content.size;
    return node.textBetween(from, to, "\n");
  },

  renderHTML({ node, HTMLAttributes }) {
    return node.attrs.editLayout === "1"
      ? ["div", HTMLAttributes, 0]
      : ["p", mergeAttributes(HTMLAttributes), node.attrs.fallback];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      let currentHtml: string | undefined;
      let currentChartJson: string | undefined;
      const editable = node.attrs.editLayout === "1";
      const storage = editor.storage.protectedDocxObject;
      const dom = document.createElement("div");
      dom.className = "ed-protected-object";
      dom.dataset.docxProtected = "1";
      if (editable) dom.classList.add("ed-protected-object-editable");
      else dom.contentEditable = "false";
      const body = document.createElement("div");
      body.className = "ed-protected-object-body";
      const select = (event: MouseEvent) => {
        const position = getPos();
        if (!editor.isEditable || typeof position !== "number") return;
        event.preventDefault();
        editor.view.focus();
        editor.commands.setNodeSelection(position);
      };
      const textbox = node.attrs.docxProtectedKind === "textbox";
      let panel: HTMLDivElement | null = null;
      const closePanel = () => { panel?.remove(); panel = null; };
      const revisionTrigger = (target: EventTarget | null) => target instanceof Element
        ? target.closest<HTMLElement>("[data-docx-revision-id]:not([data-docx-revision-decision])") : null;
      const chooseRevision = (id: string, decision: RevisionDecision) => {
        const position = getPos();
        if (!editor.isEditable || typeof position !== "number" || storage.savingRevisions.has(current.attrs.blockId)) return;
        current.descendants((run, offset) => {
          if (run.attrs.revisionId !== id || !run.attrs.locked || run.attrs.decision) return;
          const replacement = run.type.create({ ...run.attrs, decision }, keepsRevision(run.attrs.locked, decision) ? run.content : null);
          const start = position + 1 + offset;
          const tr = closeHistory(editor.state.tr.replaceWith(start, start + run.nodeSize, replacement));
          editor.view.dispatch(tr.setMeta(protectedRevisionDecision, true));
          editor.view.dispatch(closeHistory(editor.state.tr));
          return false;
        });
      };
      const openPanel = (trigger: HTMLElement) => {
        const id = trigger.dataset.docxRevisionId;
        if (!id || !editor.isEditable || storage.savingRevisions.has(current.attrs.blockId)) return;
        closePanel();
        const controls = document.createElement("div");
        controls.className = "ed-docx-revision-actions";
        controls.contentEditable = "false";
        controls.setAttribute("role", "group");
        controls.setAttribute("aria-label", trigger.getAttribute("aria-label") ?? "修订");
        for (const [decision, label] of [["accept", "接受修订"], ["reject", "拒绝修订"]] as const) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.addEventListener("mousedown", (event) => event.preventDefault());
          button.addEventListener("click", () => {
            chooseRevision(id, decision);
            closePanel();
            editor.view.focus();
          });
          controls.append(button);
        }
        controls.addEventListener("keydown", (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          closePanel();
          trigger.focus();
        });
        controls.addEventListener("focusout", (event) => {
          if (!(event.relatedTarget instanceof globalThis.Node) || !controls.contains(event.relatedTarget)) closePanel();
        });
        panel = controls;
        dom.append(controls);
        controls.querySelector("button")?.focus();
      };
      body.addEventListener("click", (event) => {
        if (!editable) select(event);
        const trigger = revisionTrigger(event.target);
        if (trigger) openPanel(trigger);
        else if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
      });
      body.addEventListener("keydown", (event) => {
        const trigger = revisionTrigger(event.target);
        if (!trigger || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        openPanel(trigger);
      });
      dom.append(body);
      if (editable && textbox) {
        const outline = document.createElement("div");
        outline.className = "ed-textbox-outline";
        outline.contentEditable = "false";
        for (const edge of ["top", "right", "bottom", "left"]) {
          const target = document.createElement("button");
          target.type = "button";
          target.className = `ed-textbox-edge ed-textbox-edge-${edge}`;
          target.setAttribute("aria-label", "选中文本框");
          if (edge !== "top") target.tabIndex = -1;
          target.addEventListener("mousedown", (event) => event.preventDefault());
          target.addEventListener("click", select);
          target.addEventListener("pointerdown", (down) => {
            const wm = current.attrs.ooxmlWrap;
            if (down.button !== 0 || !editor.isEditable || (wm !== "front" && wm !== "behind")) return;
            const startX = down.clientX;
            const startY = down.clientY;
            const baseX = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
            const baseY = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
            let nextX = baseX;
            let nextY = baseY;
            let moved = false;
            const onMove = (ev: PointerEvent) => {
              const dx = ev.clientX - startX;
              const dy = ev.clientY - startY;
              if (!moved && Math.hypot(dx, dy) < 3) return;
              if (!moved) {
                moved = true;
                document.body.classList.add("ed-obj-dragging");
              }
              nextX = Math.max(-400, Math.min(680, Math.round(baseX + dx)));
              nextY = Math.max(-600, Math.min(800, Math.round(baseY + dy)));
              dom.style.setProperty("--ed-offset-x", `${nextX}px`);
              dom.style.setProperty("--ed-offset-y", `${nextY}px`);
            };
            const onUp = () => {
              window.removeEventListener("pointermove", onMove, true);
              window.removeEventListener("pointerup", onUp, true);
              document.body.classList.remove("ed-obj-dragging");
              if (!moved) return;
              const pos = getPos();
              if (typeof pos !== "number") return;
              const tr = editor.state.tr;
              if (setObjectLayoutOffset(tr, pos, nextX, nextY)) {
                editor.view.dispatch(tr);
              }
            };
            window.addEventListener("pointermove", onMove, true);
            window.addEventListener("pointerup", onUp, true);
          });
          outline.append(target);
        }
        // 8 向拖拽调宽高手柄（ED-X-R-08 Phase 1：补齐文本框自由缩放能力）
        for (const gripEdge of ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const) {
          const grip = document.createElement("button");
          grip.type = "button";
          grip.tabIndex = -1;
          grip.className = `ed-textbox-grip ed-textbox-grip-${gripEdge}`;
          grip.dataset.edge = gripEdge;
          grip.setAttribute("aria-label", "调整文本框尺寸");
          grip.title = "拖拽调整文本框尺寸";
          grip.addEventListener("pointerdown", (down) => {
            if (down.button !== 0 || !editor.isEditable) return;
            down.preventDefault();
            down.stopPropagation();
            const box = body.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const startX = down.clientX;
            const startY = down.clientY;
            const startW = Math.round(box.width);
            const startH = Math.round(box.height);
            let nextW = startW;
            let nextH = startH;
            const applyPreview = (ev: PointerEvent) => {
              if (ev.pointerId !== down.pointerId) return;
              const vertical = current.attrs.textDirection === "tbRl"
                || current.attrs.textDirection === "tbRlV"
                || current.attrs.textDirection === "btLr";
              if (/[ew]/.test(gripEdge)) {
                const dx = (ev.clientX - startX) * (gripEdge.includes("w") ? -1 : 1);
                nextW = Math.max(48, Math.min(800, Math.round(startW + dx)));
                if (vertical) {
                  body.style.minWidth = `${nextW}px`;
                } else {
                  body.style.width = `${nextW}px`;
                }
              }
              if (/[ns]/.test(gripEdge)) {
                const dy = (ev.clientY - startY) * (gripEdge.includes("n") ? -1 : 1);
                nextH = Math.max(40, Math.min(800, Math.round(startH + dy)));
                body.style.minHeight = `${nextH}px`;
                if (vertical) {
                  body.style.height = `${nextH}px`;
                }
              }
            };
            const cleanup = () => {
              grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null;
              document.body.classList.remove("ed-obj-dragging");
              sizeBadge.hidden = true;
            };
            document.body.classList.add("ed-obj-dragging");
            sizeBadge.textContent = `${nextW} × ${nextH} px`;
            sizeBadge.hidden = false;
            grip.setPointerCapture(down.pointerId);
            grip.onpointermove = (ev) => {
              applyPreview(ev);
              sizeBadge.textContent = `${nextW} × ${nextH} px`;
            };
            grip.onlostpointercapture = () => {
              cleanup();
              view.update(storage.presentations);
            };
            grip.onpointerup = (up) => {
              if (up.pointerId !== down.pointerId) return;
              applyPreview(up);
              cleanup();
              const pos = getPos();
              if (typeof pos !== "number") return;
              const fresh = editor.state.doc.nodeAt(pos);
              if (!fresh || fresh.type.name !== "protectedDocxObject") return;
              const vertical = fresh.attrs.textDirection === "tbRl"
                || fresh.attrs.textDirection === "tbRlV"
                || fresh.attrs.textDirection === "btLr";
              const decls = String(fresh.attrs.paperStyle ?? "")
                .split(";")
                .map((s) => s.trim())
                .filter(Boolean)
                .filter((d) => {
                  const k = d.split(":")[0]?.trim().toLowerCase();
                  return k !== "width" && k !== "height" && k !== "min-height";
                });
              decls.push(`width:${nextW}px`, `min-height:${nextH}px`);
              if (vertical) decls.push(`height:${nextH}px`);
              editor.view.dispatch(
                editor.state.tr
                  .setMeta("allowProtectedMutation", true)
                  .setNodeMarkup(pos, undefined, { ...fresh.attrs, paperStyle: decls.join("; ") }),
              );
            };
          });
          outline.append(grip);
        }
        const sizeBadge = document.createElement("span");
        sizeBadge.className = "ed-obj-size-badge";
        sizeBadge.hidden = true;
        const frame = document.createElement("div");
        frame.className = "ed-textbox-frame";
        frame.append(body, outline, sizeBadge);
        dom.append(frame);
      }
      const syncEditing = () => {
        if (!editable || !textbox || editor.isDestroyed) return;
        const pos = getPos();
        if (typeof pos !== "number") return;
        const sel = editor.state.selection;
        const inside = !(sel.from === pos && sel.to === pos + current.nodeSize)
          && sel.from > pos
          && sel.to < pos + current.nodeSize;
        dom.classList.toggle("ed-protected-object-editing", inside);
      };
      if (editable && textbox) {
        editor.on("selectionUpdate", syncEditing);
        syncEditing();
      }
      const view = {
        update(presentations: ReadonlyMap<string, string>) {
          dom.dataset.docxProtectedKind = current.attrs.docxProtectedKind ?? "";
          const textDir = typeof current.attrs.textDirection === "string" ? current.attrs.textDirection.trim() : "";
          const isVertical = textDir === "tbRl" || textDir === "tbRlV" || textDir === "btLr";
          if (isVertical) dom.dataset.textDirection = textDir;
          else delete dom.dataset.textDirection;
          const wrapMode = typeof current.attrs.ooxmlWrap === "string" ? current.attrs.ooxmlWrap.trim() : "";
          if (wrapMode) dom.dataset.ooxmlWrap = wrapMode;
          else delete dom.dataset.ooxmlWrap;
          if (wrapMode === "front" || wrapMode === "behind") {
            const ox = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
            const oy = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
            dom.style.setProperty("--ed-offset-x", `${ox}px`);
            dom.style.setProperty("--ed-offset-y", `${oy}px`);
          } else {
            dom.style.removeProperty("--ed-offset-x");
            dom.style.removeProperty("--ed-offset-y");
          }
          if (editable) {
            body.style.cssText = current.attrs.paperStyle;
            if (textbox && isVertical) {
              // 竖排文本框：显式 height 决定每列折行长度，min-width 保留最小宽度并允许列增多时平滑扩展
              const resolvedHeight = body.style.height || body.style.minHeight || "240pt";
              const resolvedWidth = body.style.width || "96pt";
              body.style.height = resolvedHeight;
              body.style.minWidth = resolvedWidth;
              body.style.width = "auto";
            }
            return;
          }
          dom.setAttribute("aria-label", "原生对象，可整块选中");
          if (typeof current.attrs.chartJson === "string" && current.attrs.chartJson) {
            if (current.attrs.chartJson !== currentChartJson) {
              currentChartJson = current.attrs.chartJson;
              try {
                const chart = JSON.parse(currentChartJson) as ChartDisplay;
                body.innerHTML = renderToStaticMarkup(createElement("div", null, renderChartDisplay(chart, "#1f2328")));
                dom.classList.add("ed-protected-object-rendered", "ed-protected-chart");
                return;
              } catch { currentChartJson = undefined; }
            } else return;
          }
          currentChartJson = undefined;
          dom.classList.remove("ed-protected-chart");
          const html = presentations.get(String(current.attrs.blockId));
          dom.classList.toggle("ed-protected-object-rendered", Boolean(html));
          if (html && html !== currentHtml) body.innerHTML = html;
          if (!html && body.textContent !== current.attrs.fallback) body.textContent = current.attrs.fallback;
          currentHtml = html;
        },
      };
      if (!editable) storage.mounted.add(view);
      view.update(storage.presentations);
      return {
        dom,
        ...(editable ? { contentDOM: body } : {}),
        update(next) {
          if (next.type !== node.type || (next.attrs.editLayout === "1") !== editable) return false;
          const presentationChanged = !current.sameMarkup(next);
          current = next;
          if (presentationChanged) view.update(storage.presentations);
          return true;
        },
        selectNode: () => {
          dom.classList.remove("ed-protected-object-editing");
          dom.classList.add("ed-protected-object-selected");
        },
        deselectNode: () => {
          dom.classList.remove("ed-protected-object-selected");
          syncEditing();
        },
        ignoreMutation: (mutation) => !editable || (mutation.type !== "selection"
          && (mutation.target === body ? mutation.type === "attributes" : !body.contains(mutation.target))),
        stopEvent: (event) => event.target instanceof Element && Boolean(event.target.closest(".ed-textbox-outline, .ed-docx-revision-actions, [data-docx-revision-id]:not([data-docx-revision-decision]), a")),
        destroy: () => {
          if (editable && textbox) editor.off("selectionUpdate", syncEditing);
          closePanel();
          storage.mounted.delete(view);
        },
      };
    };
  },
});
