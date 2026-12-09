import type { SlideObjectProjection } from "../../../services/docServicePptx";

export const PX_PER_EMU = 96 / 914400;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-410
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PixelsValue | out=EmuValue | does_not=own_decision
 */
export function pxToEmu(px: number): number {
  return Math.round(px / PX_PER_EMU);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-411
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideObjectRef | out=ObjectKey | does_not=own_decision
 */
export function objectKey(obj: SlideObjectProjection): string {
  return `${obj.refId.slidePart}::${obj.refId.groupPath.join("/")}/${obj.refId.shapeId}`;
}

export interface DragState {
  mode: "move" | "resize";
  obj: SlideObjectProjection;
  startClientX: number;
  startClientY: number;
  dxPx: number;
  dyPx: number;
}

export type PptxRibbonTab =
  | "home"
  | "insert"
  | "design"
  | "transitions"
  | "slideshow"
  | "review"
  | "view";

export type PptxContextTab =
  | "shape_format"
  | "picture_format"
  | "table_design"
  | "chart_design";

export type PptxLeftRailMode = "thumbnails" | "outline";

export type PptxRightDrawerMode = "closed" | "properties" | "layers";
