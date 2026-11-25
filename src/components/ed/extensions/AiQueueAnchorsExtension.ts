/**
 * Anchors for queued AI edits (Wave 2b · EditQueue).
 * Adapted from GenOffice `ai-queue-anchors.ts` (Apache-2.0, see src/components/prv/GENOFFICE-NOTICE).
 *
 * Kept purely as inline ProseMirror decorations (`EditorDecoration`):
 * - `DecorationSet.map()` migrates anchors character-precisely across edits and undo/redo;
 * - Never enters the document model, never marks the doc dirty, never leaks into DOCX;
 * - An anchor whose text is fully deleted collapses (`from >= to`) and drops out cleanly.
 */
import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

interface QueueAnchorMeta {
  add?: { qid: string; from: number; to: number };
  remove?: string[];
  clear?: boolean;
}

export const aiQueueAnchorsKey = new PluginKey<DecorationSet>("aiQueueAnchors");

/** Dispatched when clicking an anchored range in the document; detail = { qid }. */
export const AI_QUEUE_ANCHOR_CLICK = "binder:ai-queue-anchor-click";

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-DECOR-093
 * type: RB
 * chain: ED-DECOR
 * rules: BR-ED-DATA-003
 * term_ref: TERM-ED-002
 * boundary: in=queueAnchorSelectionRangeAndDocTransactions | out=mappedInlineDecorationSet | does_not=mutate_document_model_or_dirty_state
 */
export const AiQueueAnchorsExtension = Extension.create({
  name: "aiQueueAnchors",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: aiQueueAnchorsKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            let set = old.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(aiQueueAnchorsKey) as QueueAnchorMeta | undefined;
            if (!meta) return set;
            if (meta.clear) return DecorationSet.empty;
            if (meta.remove) {
              set = set.remove(
                set.find(undefined, undefined, (spec) =>
                  meta.remove!.includes((spec as { qid?: string }).qid ?? ""),
                ),
              );
            }
            if (meta.add && meta.add.from < meta.add.to) {
              set = set.add(tr.doc, [
                Decoration.inline(
                  meta.add.from,
                  meta.add.to,
                  { class: "ai-queue-anchor" },
                  { qid: meta.add.qid },
                ),
              ]);
            }
            return set;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
          handleClick(view, pos) {
            const hit = aiQueueAnchorsKey.getState(view.state)?.find(pos, pos) ?? [];
            const qid = (hit[0]?.spec as { qid?: string } | undefined)?.qid;
            if (qid && typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent(AI_QUEUE_ANCHOR_CLICK, { detail: { qid } }));
            }
            return false; // never consume caret placement
          },
        },
      }),
    ];
  },
});

function dispatchAnchorMeta(editor: Editor, meta: QueueAnchorMeta): void {
  editor.view.dispatch(
    editor.state.tr.setMeta(aiQueueAnchorsKey, meta).setMeta("addToHistory", false),
  );
}

export function addQueueAnchor(editor: Editor, qid: string, from: number, to: number): void {
  dispatchAnchorMeta(editor, { add: { qid, from, to } });
}

export function removeQueueAnchors(editor: Editor, qids: string[]): void {
  if (qids.length > 0) dispatchAnchorMeta(editor, { remove: qids });
}

export function clearQueueAnchors(editor: Editor): void {
  dispatchAnchorMeta(editor, { clear: true });
}

/** Current document positions of a queued anchor, or null once its text was deleted. */
export function queueAnchorRange(
  state: EditorState,
  qid: string,
): { from: number; to: number } | null {
  const hits =
    aiQueueAnchorsKey
      .getState(state)
      ?.find(undefined, undefined, (spec) => (spec as { qid?: string }).qid === qid) ?? [];
  const deco = hits[0];
  return deco && deco.from < deco.to ? { from: deco.from, to: deco.to } : null;
}
