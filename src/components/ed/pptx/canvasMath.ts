export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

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

export function rectsIntersect(a: EmuBox, b: EmuBox): boolean {
  return a.x < b.x + b.cx && a.x + a.cx > b.x && a.y < b.y + b.cy && a.y + a.cy > b.y;
}
