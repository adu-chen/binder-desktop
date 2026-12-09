import type { PptxOp, SlideObjectRef, TableCellRect } from "../../../services/docServicePptx";

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Multi-select alignment target (bounding box for a multi-selection, slide rect for one object). */
export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";

export interface EmuBox {
  x: number;
  y: number;
  cx: number;
  cy: number;
}

export interface SmartGuide {
  axis: "x" | "y";
  posEmu: number;
  startEmu: number;
  endEmu: number;
}

const MIN_EXTENT_EMU = 180000;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-201
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxAndResizeDelta | out=ResizedEmuBox | does_not=own_decision
 */
export function computeResizedRect(
  orig: EmuBox,
  handle: ResizeHandle,
  dxEmu: number,
  dyEmu: number,
  keepAspect = false,
): EmuBox {
  let { x, y, cx, cy } = orig;
  const right = orig.x + orig.cx;
  const bottom = orig.y + orig.cy;

  if (handle.includes("e")) {
    cx = Math.max(MIN_EXTENT_EMU, orig.cx + dxEmu);
  }
  if (handle.includes("s")) {
    cy = Math.max(MIN_EXTENT_EMU, orig.cy + dyEmu);
  }
  if (handle.includes("w")) {
    const nextX = Math.min(right - MIN_EXTENT_EMU, Math.max(0, orig.x + dxEmu));
    cx = right - nextX;
    x = nextX;
  }
  if (handle.includes("n")) {
    const nextY = Math.min(bottom - MIN_EXTENT_EMU, Math.max(0, orig.y + dyEmu));
    cy = bottom - nextY;
    y = nextY;
  }

  if (keepAspect && orig.cx > 0 && orig.cy > 0 && handle.length === 2) {
    const ratio = orig.cx / orig.cy;
    if (Math.abs(dxEmu) >= Math.abs(dyEmu)) {
      const nextCy = Math.max(MIN_EXTENT_EMU, Math.round(cx / ratio));
      if (handle.includes("n")) {
        y = Math.max(0, bottom - nextCy);
      }
      cy = nextCy;
    } else {
      const nextCx = Math.max(MIN_EXTENT_EMU, Math.round(cy * ratio));
      if (handle.includes("w")) {
        x = Math.max(0, right - nextCx);
      }
      cx = nextCx;
    }
  }

  return { x, y, cx, cy };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-202
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MovingEmuBoxAndSiblingBoxes | out=SnappedEmuBox | does_not=own_decision
 */
export function computeSmartSnap(
  moving: EmuBox,
  others: EmuBox[],
  slideSize: { cx: number; cy: number },
  thresholdEmu = 76200, // ~8px at 96dpi
): { snappedX: number; snappedY: number; guides: SmartGuide[] } {
  const xTargets: Array<{ pos: number; minY: number; maxY: number }> = [
    { pos: Math.round(slideSize.cx / 2), minY: 0, maxY: slideSize.cy },
    { pos: 0, minY: 0, maxY: slideSize.cy },
    { pos: slideSize.cx, minY: 0, maxY: slideSize.cy },
  ];
  const yTargets: Array<{ pos: number; minX: number; maxX: number }> = [
    { pos: Math.round(slideSize.cy / 2), minX: 0, maxX: slideSize.cx },
    { pos: 0, minX: 0, maxX: slideSize.cx },
    { pos: slideSize.cy, minX: 0, maxX: slideSize.cx },
  ];

  for (const o of others) {
    const oxMid = o.x + Math.round(o.cx / 2);
    const oyMid = o.y + Math.round(o.cy / 2);
    xTargets.push(
      { pos: o.x, minY: Math.min(o.y, moving.y), maxY: Math.max(o.y + o.cy, moving.y + moving.cy) },
      { pos: oxMid, minY: Math.min(o.y, moving.y), maxY: Math.max(o.y + o.cy, moving.y + moving.cy) },
      { pos: o.x + o.cx, minY: Math.min(o.y, moving.y), maxY: Math.max(o.y + o.cy, moving.y + moving.cy) },
    );
    yTargets.push(
      { pos: o.y, minX: Math.min(o.x, moving.x), maxX: Math.max(o.x + o.cx, moving.x + moving.cx) },
      { pos: oyMid, minX: Math.min(o.x, moving.x), maxX: Math.max(o.x + o.cx, moving.x + moving.cx) },
      { pos: o.y + o.cy, minX: Math.min(o.x, moving.x), maxX: Math.max(o.x + o.cx, moving.x + moving.cx) },
    );
  }

  let bestDx = thresholdEmu + 1;
  let snappedX = moving.x;
  let xGuide: SmartGuide | null = null;
  const movingXEdges = [
    { edge: moving.x, offset: 0 },
    { edge: moving.x + Math.round(moving.cx / 2), offset: Math.round(moving.cx / 2) },
    { edge: moving.x + moving.cx, offset: moving.cx },
  ];
  for (const t of xTargets) {
    for (const m of movingXEdges) {
      const diff = Math.abs(t.pos - m.edge);
      if (diff <= thresholdEmu && diff < bestDx) {
        bestDx = diff;
        snappedX = Math.max(0, t.pos - m.offset);
        xGuide = { axis: "x", posEmu: t.pos, startEmu: t.minY, endEmu: t.maxY };
      }
    }
  }

  let bestDy = thresholdEmu + 1;
  let snappedY = moving.y;
  let yGuide: SmartGuide | null = null;
  const movingYEdges = [
    { edge: moving.y, offset: 0 },
    { edge: moving.y + Math.round(moving.cy / 2), offset: Math.round(moving.cy / 2) },
    { edge: moving.y + moving.cy, offset: moving.cy },
  ];
  for (const t of yTargets) {
    for (const m of movingYEdges) {
      const diff = Math.abs(t.pos - m.edge);
      if (diff <= thresholdEmu && diff < bestDy) {
        bestDy = diff;
        snappedY = Math.max(0, t.pos - m.offset);
        yGuide = { axis: "y", posEmu: t.pos, startEmu: t.minX, endEmu: t.maxX };
      }
    }
  }

  const guides: SmartGuide[] = [];
  if (xGuide) guides.push(xGuide);
  if (yGuide) guides.push(yGuide);
  return { snappedX, snappedY, guides };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-203
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CenterAndClientPoint | out=Rotation60000ths | does_not=own_decision
 */
export function computeRotation60000ths(
  centerX: number,
  centerY: number,
  clientX: number,
  clientY: number,
  snap15Deg = false,
): number {
  const rad = Math.atan2(clientY - centerY, clientX - centerX);
  let deg = (rad * 180) / Math.PI + 90;
  if (deg < 0) deg += 360;
  if (snap15Deg) {
    deg = Math.round(deg / 15) * 15;
  }
  deg = ((deg % 360) + 360) % 360;
  return Math.round(deg * 60000);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-204
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxAndEmuBox | out=IntersectBoolean | does_not=own_decision
 */
export function rectsIntersect(a: EmuBox, b: EmuBox): boolean {
  return a.x < b.x + b.cx && a.x + a.cx > b.x && a.y < b.y + b.cy && a.y + a.cy > b.y;
}

/** Bounding box of a multi-selection, in slide EMU. Returns a zero box for an empty list. */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-205
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxList | out=BoundingEmuBox | does_not=own_decision
 */
export function boundingBox(boxes: EmuBox[]): EmuBox {
  if (boxes.length === 0) return { x: 0, y: 0, cx: 0, cy: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.cx);
    maxY = Math.max(maxY, box.y + box.cy);
  }
  return { x: minX, y: minY, cx: Math.max(0, maxX - minX), cy: Math.max(0, maxY - minY) };
}

/**
 * Align each box to `container` (the multi-selection bounding box, or the slide rect when only
 * one object is selected) without changing its size. Pure math on slide EMU.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-206
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxesAndAlignMode | out=AlignedEmuBoxes | does_not=own_decision
 */
export function alignBoxes(boxes: EmuBox[], mode: AlignMode, container: EmuBox): EmuBox[] {
  return boxes.map((box) => {
    switch (mode) {
      case "left":
        return { ...box, x: container.x };
      case "center":
        return { ...box, x: container.x + Math.round((container.cx - box.cx) / 2) };
      case "right":
        return { ...box, x: container.x + container.cx - box.cx };
      case "top":
        return { ...box, y: container.y };
      case "middle":
        return { ...box, y: container.y + Math.round((container.cy - box.cy) / 2) };
      case "bottom":
        return { ...box, y: container.y + container.cy - box.cy };
    }
  });
}

/**
 * Equal-gap distribution: the first/last boxes stay put and the inner boxes are placed so the
 * empty gaps between neighbours are identical (PowerPoint's "distribute" semantics, not equal
 * centre spacing). Requires ≥3 boxes; fewer are returned unchanged.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-207
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxesAndAxis | out=DistributedEmuBoxes | does_not=own_decision
 */
export function distributeBoxes(boxes: EmuBox[], axis: DistributeAxis): EmuBox[] {
  const next = boxes.map((box) => ({ ...box }));
  if (next.length < 3) return next;
  const startKey = axis === "horizontal" ? "x" : "y";
  const sizeKey = axis === "horizontal" ? "cx" : "cy";
  const order = next
    .map((box, index) => ({ box, index }))
    .sort((a, b) => a.box[startKey] - b.box[startKey] || a.index - b.index);
  const first = order[0]!.box;
  const last = order[order.length - 1]!.box;
  const span = last[startKey] + last[sizeKey] - first[startKey];
  const occupied = next.reduce((sum, box) => sum + box[sizeKey], 0);
  const gap = Math.round((span - occupied) / (next.length - 1));
  let cursor = first[startKey];
  for (const entry of order) {
    const box = next[entry.index]!;
    if (axis === "horizontal") box.x = cursor;
    else box.y = cursor;
    cursor += box[sizeKey] + gap;
  }
  // Keep the last box exactly where it started; integer gap rounding may otherwise shift it
  // by a fraction of an EMU.
  const lastBox = next[order[order.length - 1]!.index]!;
  if (axis === "horizontal") lastBox.x = first.x + span - last.cx;
  else lastBox.y = first.y + span - last.cy;
  return next;
}

type SetGeometryOp = Extract<PptxOp, { kind: "set_geometry" }>;

/**
 * Build the `set_geometry` batch for a multi-selection. The whole array is handed to
 * `doc.pptx_apply_ops` once, so one undo step covers the entire align/distribute action.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-208
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideObjectsAndRotation | out=GeometryBatchOps | does_not=own_decision
 */
export function buildGeometryBatchOps(
  objects: Array<{ refId: SlideObjectRef; rot: number }>,
  boxes: EmuBox[],
): SetGeometryOp[] {
  return objects.flatMap((obj, index) => {
    const box = boxes[index];
    if (!box) return [];
    return [
      {
        kind: "set_geometry" as const,
        target: obj.refId,
        x: Math.round(box.x),
        y: Math.round(box.y),
        cx: Math.round(box.cx),
        cy: Math.round(box.cy),
        rot: obj.rot,
      },
    ];
  });
}

/**
 * Paste geometry plan for the in-memory multi-object clipboard: every entry is shifted by the
 * same cascade offset (offsetEmu × cascade) and clamped inside the slide. Sizes are preserved.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-209
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuBoxesAndSlideSize | out=ClipboardPastePlan | does_not=own_decision
 */
export function planClipboardPaste(
  entries: EmuBox[],
  slideSize: { cx: number; cy: number },
  opts: { offsetEmu?: number; cascade?: number } = {},
): EmuBox[] {
  const offset = (opts.offsetEmu ?? 254000) * Math.max(1, Math.round(opts.cascade ?? 1));
  return entries.map((box) => ({
    x: Math.max(0, Math.min(box.x + offset, Math.max(0, slideSize.cx - box.cx))),
    y: Math.max(0, Math.min(box.y + offset, Math.max(0, slideSize.cy - box.cy))),
    cx: box.cx,
    cy: box.cy,
  }));
}

/**
 * Hit-test a canvas point (slide EMU) against projected table cell rects. `tableCells` only
 * contains origin cells; merged continuations are skipped and origin rects already carry the
 * full span, so a merged cell hits as one span rect.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-210
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TableCellRectsAndPoint | out=TableCellHitOrNull | does_not=own_decision
 */
export function hitTestTableCell(
  cells: readonly TableCellRect[] | null | undefined,
  xEmu: number,
  yEmu: number,
): TableCellRect | null {
  if (!cells) return null;
  for (const cell of cells) {
    if (
      xEmu >= cell.x &&
      xEmu <= cell.x + cell.cx &&
      yEmu >= cell.y &&
      yEmu <= cell.y + cell.cy
    ) {
      return cell;
    }
  }
  return null;
}
