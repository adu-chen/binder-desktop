/**
 * Single-paragraph fast repagination check (Wave 3a).
 * Adapted for Binder's TipTap schema (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt).
 *
 * A keystroke inside one paragraph/heading that leaves the block's rendered height
 * unchanged (within 0.5px tolerance) cannot move any page boundary, so the
 * whole-document DOM measure/slice pass can be safely skipped.
 */
import type { Transaction } from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceStep } from "@tiptap/pm/transform";
import type { PageBreakPlan } from "../../../documentLayout/editorAdapter";

/** Top-level Binder TipTap block types whose own height determines page footprint. */
const FAST_BLOCK_TYPES = new Set(["paragraph", "heading"]);

/** DOM descendants whose geometry/pagination effect exceeds the block's own box height. */
const GEOMETRY_SELECTOR =
  'img, table, tr, [data-type="math-inline"], [data-type="math-block"], [data-type="page-break"], .rm-page-break, .rm-inline-page-break';

export interface MeasuredBlockSnapshot {
  height: number;
  empty: boolean;
}

function textOnly(content: { forEach(f: (node: { isText: boolean }) => void): void }): boolean {
  let ok = true;
  content.forEach((node) => {
    if (!node.isText) ok = false;
  });
  return ok;
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-041
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=proseMirrorTransaction | out=singleTopLevelInlineEditIndexOrNull | does_not=mutate_proseMirror_document
 */
/**
 * Top-level index of the sole paragraph/heading whose inline text a transaction edited,
 * or null when the change is structural (block insert/remove, split, attr change,
 * non-text inline nodes, or multi-block edit).
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-376
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorTransaction | out=SingleInlineEditIndexOrNull | does_not=own_decision
 */
export function singleInlineEditIndex(tr: Transaction): number | null {
  if (!tr.docChanged || tr.steps.length === 0) return null;
  if (tr.before.childCount !== tr.doc.childCount) return null;
  let index = -1;
  for (let i = 0; i < tr.steps.length; i += 1) {
    const step = tr.steps[i];
    const doc = tr.docs[i];
    let from: number;
    let to: number;
    if (step instanceof ReplaceStep) {
      if (step.slice.openStart !== 0 || step.slice.openEnd !== 0) return null;
      if (!textOnly(step.slice.content)) return null;
      from = step.from;
      to = step.to;
    } else if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
      from = step.from;
      to = step.to;
    } else {
      return null;
    }
    if (from > to || to > doc.content.size) return null;
    const $from = doc.resolve(from);
    const $to = doc.resolve(to);
    if ($from.depth < 1 || $to.depth < 1) return null;
    const top = $from.index(0);
    if ($to.index(0) !== top) return null;
    if (step instanceof ReplaceStep && !textOnly(doc.slice(from, to).content)) return null;
    if (index !== -1 && index !== top) return null;
    index = top;
  }
  if (index < 0) return null;
  return FAST_BLOCK_TYPES.has(tr.doc.child(index).type.name) ? index : null;
}

/**
 * Whether a single-block inline edit preserves the existing page break plan
 * so full-document measurement/slicing can be skipped.
 */
export function canSkipSingleBlockRepagination(
  el: HTMLElement | null,
  blockStartPos: number,
  blockEndPos: number,
  prev: MeasuredBlockSnapshot | undefined,
  plan: PageBreakPlan,
  zoomFactor = 1,
): boolean {
  if (!el || !prev || prev.height <= 0) return false;
  if (!Number.isFinite(zoomFactor) || zoomFactor <= 0) return false;
  // 若该块内部存在段内分页缝或偏移放置，必须走完整重排
  if (
    plan.breaks.some(
      (b) => b.kind === "paragraph-line" && b.pos > blockStartPos && b.pos < blockEndPos,
    )
  ) {
    return false;
  }
  if (
    plan.placements?.some(
      (p) => p.from < blockEndPos && p.to > blockStartPos,
    )
  ) {
    return false;
  }
  if (el.querySelector(GEOMETRY_SELECTOR)) return false;
  const empty = (el.textContent ?? "").trim().length === 0;
  if (empty !== prev.empty) return false;
  const measured = el.getBoundingClientRect().height / zoomFactor;
  if (!Number.isFinite(measured) || measured <= 0) return false;
  return Math.abs(measured - prev.height) <= 0.5;
}
