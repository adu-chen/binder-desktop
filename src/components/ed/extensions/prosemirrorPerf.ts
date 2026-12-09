/**
 * ProseMirror large-document O(N²) elimination patch (Wave 3a).
 * Adapted for Binder's TipTap runtime (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt).
 *
 * Replaces linear scans in `DecorationSet.prototype.forChild` and
 * `Fragment.prototype.findIndex` with O(log N) binary search over cached child
 * end positions, preserving 100% upstream semantics.
 */
import { DecorationSet } from "@tiptap/pm/view";
import type { Decoration } from "@tiptap/pm/view";
import { Fragment } from "@tiptap/pm/model";
import type { Node as PmNode } from "@tiptap/pm/model";

interface SetInternals {
  local: Decoration[];
  children: Array<number | SetInternals>;
  inlineLocals?: Decoration[];
}

type ForChild = (this: DecorationSet, offset: number, node: PmNode) => DecorationSet;

const proto = DecorationSet.prototype as unknown as { forChild: ForChild };
const originalForChild = proto.forChild;
const DecorationSetCtor = DecorationSet as unknown as new (
  local: Decoration[],
  children: Array<number | SetInternals>,
) => DecorationSet;
const isInline = (d: Decoration) => (d as unknown as { inline: boolean }).inline;
const byPos = (a: Decoration, b: Decoration) => a.from - b.from || a.to - b.to;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-397
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorNodeAndIndex | out=ChildNodeOrNull | does_not=own_decision
 */
export function fastForChild(this: DecorationSet, offset: number, node: PmNode): DecorationSet {
  if (this === DecorationSet.empty) return this;
  if (node.isLeaf) return DecorationSet.empty;
  const self = this as unknown as SetInternals;
  const children = self.children;
  let lo = 0;
  let hi = children.length / 3;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((children[mid * 3] as number) < offset) lo = mid + 1;
    else hi = mid;
  }
  const child =
    lo * 3 < children.length && children[lo * 3] === offset
      ? (children[lo * 3 + 2] as unknown as DecorationSet)
      : undefined;
  const inline = self.inlineLocals ?? (self.inlineLocals = self.local.filter(isInline));
  if (inline.length === 0) return child ?? DecorationSet.empty;
  if (child) return originalForChild.call(this, offset, node);
  const start = offset + 1;
  const end = start + node.content.size;
  let local: Decoration[] | undefined;
  for (const dec of inline) {
    if (dec.from < end && dec.to > start) {
      const from = Math.max(start, dec.from) - start;
      const to = Math.min(end, dec.to) - start;
      if (from < to) {
        (local ??= []).push(
          (dec as unknown as { copy: (f: number, t: number) => Decoration }).copy(from, to),
        );
      }
    }
  }
  return local ? new DecorationSetCtor(local.sort(byPos), []) : DecorationSet.empty;
}

interface FragmentInternals {
  content: PmNode[];
  size: number;
  ends?: Float64Array;
}

type FindIndex = (this: Fragment, pos: number) => { index: number; offset: number };
const fragmentProto = Fragment.prototype as unknown as { findIndex: FindIndex };
const originalFindIndex = fragmentProto.findIndex;
const FIND_INDEX_MIN_CHILDREN = 64;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-398
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorFragmentAndPredicate | out=IndexOrMinusOne | does_not=own_decision
 */
export function fastFindIndex(this: Fragment, pos: number): { index: number; offset: number } {
  const self = this as unknown as FragmentInternals;
  const content = self.content;
  if (content.length < FIND_INDEX_MIN_CHILDREN || pos <= 0 || pos >= self.size) {
    return originalFindIndex.call(this, pos);
  }
  let ends = self.ends;
  if (!ends) {
    ends = new Float64Array(content.length);
    let acc = 0;
    for (let i = 0; i < content.length; i += 1) {
      acc += content[i].nodeSize;
      ends[i] = acc;
    }
    self.ends = ends;
  }
  let lo = 0;
  let hi = content.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ends[mid] < pos) lo = mid + 1;
    else hi = mid;
  }
  if (ends[lo] === pos) {
    return { index: lo + 1, offset: pos };
  }
  return { index: lo, offset: lo === 0 ? 0 : ends[lo - 1] };
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-092
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=proseMirrorPrototypes | out=binarySearchInstalledVoid | does_not=alter_prosemirror_semantics
 */
export function installProseMirrorPerf(): void {
  if (proto.forChild !== fastForChild) proto.forChild = fastForChild;
  if (fragmentProto.findIndex !== fastFindIndex) fragmentProto.findIndex = fastFindIndex;
}

/** Test hook: run a callback against the upstream Fragment.findIndex implementation. */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-397
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorCallback | out=CallbackResultWithOriginalFindIndex | effect=memory | does_not=own_pagination_geometry
 */
export function withOriginalFindIndex<T>(fn: () => T): T {
  const prev = fragmentProto.findIndex;
  fragmentProto.findIndex = originalFindIndex;
  try {
    return fn();
  } finally {
    fragmentProto.findIndex = prev;
  }
}

/** Test hook: run a callback against the upstream DecorationSet.forChild implementation. */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-398
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=ProseMirrorCallback | out=CallbackResultWithOriginalForChild | effect=memory | does_not=own_pagination_geometry
 */
export function withOriginalForChild<T>(fn: () => T): T {
  const prev = proto.forChild;
  proto.forChild = originalForChild;
  try {
    return fn();
  } finally {
    proto.forChild = prev;
  }
}
