import { invoke } from "@tauri-apps/api/core";

/**
 * PPTX 编辑会话前端服务（SYS-I-P-06 §4 · 路线 A 纯 Rust DOC 增量引擎）。
 * 所有编辑操作经 Rust `doc.pptx_*` 统一执行器原子应用，前端仅持有投影与渲染视图。
 */

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

let seq = 0;
async function callPptxCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `pptx-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
}

export interface SlideObjectRef {
  slidePart: string;
  shapeId: string;
  creationId?: string;
  groupPath: string[];
  kind: string;
}

export type PptxTextDirection = "horz" | "eaVert" | "vert" | "vert270";

export interface TableStyleFlags {
  firstRow: boolean;
  bandRow: boolean;
}

export interface SlideObjectProjection {
  refId: SlideObjectRef;
  name: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  rot: number;
  text: string | null;
  textDirection?: PptxTextDirection | "wordArtVert" | null;
  /** 只读回显：未显式设置或继承时为 undefined */
  fontSizePt?: number | null;
  fontFamily?: string | null;
  colorHex?: string | null;
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strikethrough?: boolean | null;
  align?: "l" | "ctr" | "r" | "just" | null;
  fillHex?: string | null;
  strokeHex?: string | null;
  strokeWidthPt?: number | null;
  tableFlags?: TableStyleFlags | null;
  capabilities: string[];
  objectHash: string;
}

export interface SlideProjection {
  slideIndex: number;
  slidePart: string;
  title: string;
  notesText: string;
  hidden?: boolean;
  transition?: string | null;
  transitionSpeed?: "slow" | "med" | "fast" | null;
  backgroundHex?: string | null;
  objects: SlideObjectProjection[];
}

export interface DeckProjection {
  slideWidthEmu: number;
  slideHeightEmu: number;
  slides: SlideProjection[];
}

export interface PptxSessionSnapshot {
  sessionId: string;
  workspaceId: string;
  relPath: string;
  revision: number;
  savedRevision: number;
  dirty: boolean;
  baseSha256: string;
  undoDepth: number;
  redoDepth: number;
  affectedSlideParts: string[];
  projection: DeckProjection;
}

export type PptxOp =
  | { kind: "set_text"; target: SlideObjectRef; expectedText?: string; newText: string }
  | {
      kind: "replace_text_run";
      target: SlideObjectRef;
      paragraphIndex: number;
      runIndex: number;
      expectedText?: string;
      newText: string;
    }
  | {
      kind: "set_text_style";
      target: SlideObjectRef;
      fontSizePt?: number;
      fontFamily?: string;
      colorHex?: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
      align?: "l" | "ctr" | "r" | "just";
      bullet?: "none" | "bullet" | "number";
      lineSpacing?: number;
      verticalAlign?: "t" | "ctr" | "b";
      textDirection?: PptxTextDirection;
    }
  | {
      kind: "insert_picture";
      slidePart: string;
      sourceRelPath?: string;
      imageBase64?: string;
      mediaExt?: string;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | { kind: "set_geometry"; target: SlideObjectRef; x: number; y: number; cx: number; cy: number; rot?: number }
  | {
      kind: "insert_textbox";
      slidePart: string;
      x: number;
      y: number;
      cx: number;
      cy: number;
      text: string;
      textDirection?: PptxTextDirection;
    }
  | {
      kind: "insert_shape";
      slidePart: string;
      preset:
        | "rect"
        | "roundRect"
        | "ellipse"
        | "triangle"
        | "rtTriangle"
        | "diamond"
        | "pentagon"
        | "hexagon"
        | "star5"
        | "rightArrow"
        | "leftArrow"
        | "upArrow"
        | "downArrow"
        | "leftRightArrow"
        | "line"
        | "flowChartProcess"
        | "flowChartDecision"
        | "flowChartTerminator"
        | "wedgeRoundRectCallout"
        | "cloud"
        | "heart"
        | "plus"
        | "chevron"
        | "homePlate";
      x: number;
      y: number;
      cx: number;
      cy: number;
      text?: string;
      fillHex?: string;
      strokeHex?: string;
    }
  | {
      kind: "insert_table";
      slidePart: string;
      rows: number;
      cols: number;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | {
      kind: "set_shape_style";
      target: SlideObjectRef;
      fillHex?: string;
      noFill?: boolean;
      strokeHex?: string;
      strokeWidthPt?: number;
    }
  | { kind: "delete_object"; target: SlideObjectRef }
  | { kind: "set_table_cell"; target: SlideObjectRef; row: number; col: number; expectedText?: string; newText: string }
  | {
      kind: "set_chart_point";
      target: SlideObjectRef;
      seriesIndex: number;
      pointIndex: number;
      expectedValue: number;
      newValue: number;
    }
  | { kind: "add_slide"; insertAfterSlidePart?: string }
  | { kind: "duplicate_slide"; slidePart: string }
  | { kind: "delete_slide"; slidePart: string }
  | { kind: "reorder_slides"; orderedSlideParts: string[] }
  | { kind: "set_slide_notes"; slidePart: string; text: string }
  | {
      kind: "set_picture_crop";
      target: SlideObjectRef;
      leftPct: number;
      topPct: number;
      rightPct: number;
      bottomPct: number;
    }
  | { kind: "reorder_object"; target: SlideObjectRef; action: "front" | "back" | "forward" | "backward" }
  | {
      kind: "import_slide";
      sourceRelPath: string;
      sourceSlideIndex: number;
      insertAfterSlidePart?: string;
    }
  | {
      kind: "add_table_row";
      target: SlideObjectRef;
      insertAfterRow?: number;
      cells: string[];
    }
  | {
      kind: "delete_table_row";
      target: SlideObjectRef;
      row: number;
    }
  | {
      kind: "set_slide_background";
      slidePart: string;
      colorHex?: string;
    }
  | {
      kind: "set_theme_accent_color";
      slot: string;
      colorHex: string;
    }
  | {
      kind: "set_slide_transition";
      slidePart: string;
      effect: "none" | "fade" | "push" | "wipe" | "cut" | "cover";
      speed?: "slow" | "med" | "fast";
    }
  | {
      kind: "generate_outline_slides";
      slides: Array<{ title: string; bullets?: string[]; backgroundHex?: string }>;
      insertAfterSlidePart?: string;
    }
  | {
      kind: "apply_deck_uniform_style";
      titleFontSizePt?: number;
      bodyFontSizePt?: number;
      titleColorHex?: string;
      bodyColorHex?: string;
      backgroundHex?: string;
      transitionEffect?: "none" | "fade" | "push" | "wipe" | "cut" | "cover";
    }
  | {
      kind: "set_slide_size";
      widthEmu: number;
      heightEmu: number;
    }
  | {
      kind: "add_table_col";
      target: SlideObjectRef;
      widthEmu?: number;
    }
  | {
      kind: "delete_table_col";
      target: SlideObjectRef;
      col: number;
    }
  | {
      kind: "set_table_style_flags";
      target: SlideObjectRef;
      firstRow?: boolean;
      bandRow?: boolean;
    }
  | {
      kind: "replace_picture";
      target: SlideObjectRef;
      imageBase64: string;
      mediaExt?: string;
    }
  | {
      kind: "set_slide_hidden";
      slidePart: string;
      hidden: boolean;
    }
  | {
      kind: "set_object_animation";
      target: SlideObjectRef;
      effect: "none" | "appear" | "fade" | "fly" | "zoom";
    }
  | {
      kind: "group_objects";
      slidePart: string;
      targets: SlideObjectRef[];
    }
  | { kind: "ungroup_objects"; target: SlideObjectRef }
  | {
      kind: "insert_chart";
      slidePart: string;
      chartKind: "bar" | "line" | "pie";
      categories: string[];
      series: Array<{ name: string; values: number[] }>;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | {
      kind: "merge_table_cells";
      target: SlideObjectRef;
      row: number;
      col: number;
      rows: number;
      cols: number;
    }
  | { kind: "split_table_cells"; target: SlideObjectRef; row: number; col: number }
  | {
      kind: "set_table_cell_style";
      target: SlideObjectRef;
      row: number;
      col: number;
      fillHex?: string;
      borderHex?: string;
      borderWidthPt?: number;
    };

export interface PptxSaveResult {
  sessionId: string;
  savedRevision: number;
  newBaseSha256: string;
  dirty: boolean;
}

export function isEditablePptxPath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(".draft.pptx");
}

export async function createPptxDraft(
  relPath: string,
  overwrite = false,
): Promise<{ relPath: string; alreadyExisted: boolean }> {
  return callPptxCommand<{ relPath: string; alreadyExisted: boolean }>("doc.pptx_create_draft", {
    relPath,
    overwrite,
  });
}

export async function openPptxSession(relPath: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_open_session", { relPath });
}

export async function createBlankPptx(relPath: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_create_blank", { relPath });
}

export async function applyPptxOps(
  sessionId: string,
  expectedRevision: number,
  ops: PptxOp[],
): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_apply_ops", {
    sessionId,
    expectedRevision,
    ops,
  });
}

export async function undoPptx(sessionId: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_undo", { sessionId });
}

export async function redoPptx(sessionId: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_redo", { sessionId });
}

export async function getPptxRenderBytes(sessionId: string): Promise<{ revision: number; bytes: Uint8Array }> {
  const res = await callPptxCommand<{ sessionId: string; revision: number; bytesBase64: string }>(
    "doc.pptx_get_render_bytes",
    { sessionId },
  );
  const bin = atob(res.bytesBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return { revision: res.revision, bytes };
}

export async function getPptxSlideParts(
  sessionId: string,
  slideParts: string[],
): Promise<{ revision: number; mediaCount: number; parts: Record<string, string> }> {
  return callPptxCommand<{
    sessionId: string;
    revision: number;
    mediaCount: number;
    parts: Record<string, string>;
  }>("doc.pptx_get_slide_parts", { sessionId, slideParts });
}

export async function savePptxSession(
  sessionId: string,
  overrideConflict = false,
): Promise<PptxSaveResult> {
  return callPptxCommand<PptxSaveResult>("doc.pptx_save_session", {
    sessionId,
    overrideConflict,
  });
}

export async function closePptxSession(sessionId: string): Promise<void> {
  await callPptxCommand("doc.pptx_close_session", { sessionId });
}

export async function agentReadPptx(
  relPath: string,
  opts?: { slidePart?: string; slideIndex?: number },
): Promise<Record<string, unknown>> {
  return callPptxCommand("doc.pptx_agent_read", { relPath, ...opts });
}

export async function agentSubmitPptxBatch(
  relPath: string,
  turnId: string,
  requestKey: string,
  ops: PptxOp[],
): Promise<{
  idempotentReplay: boolean;
  turnId: string;
  relPath: string;
  batchSeq: number;
  revision: number;
  affectedSlideParts: string[];
}> {
  return callPptxCommand("doc.pptx_agent_submit_batch", {
    relPath,
    turnId,
    requestKey,
    ops,
  });
}

export async function agentFinalizePptxTurn(
  relPath: string,
  turnId: string,
  reason: "completed" | "cancelled" | "interrupted" = "completed",
): Promise<{ cardCreated: boolean; diffId?: string; summary?: Record<string, unknown> }> {
  return callPptxCommand("doc.pptx_agent_finalize_turn", { relPath, turnId, reason });
}

export async function agentResolvePptxCard(
  diffId: string,
  decision: "accept" | "reject",
): Promise<{ diffId: string; state: string; effectStatus?: string; mode: string }> {
  return callPptxCommand("doc.pptx_agent_resolve_card", { diffId, decision });
}

export async function agentReproposePptxCard(
  sourceDiffId: string,
  turnId?: string,
): Promise<{ idempotentReplay: boolean; sourceDiffId: string; diffId: string; relPath: string }> {
  return callPptxCommand("doc.pptx_agent_repropose", { sourceDiffId, turnId });
}

export interface PptxReviewCard {
  diffId: string;
  sourceDiffId?: string | null;
  successorDiffId?: string | null;
  turnId: string;
  status: "pending" | "expired";
  summary: {
    batchCount?: number;
    opCount?: number;
    affectedSlideParts?: string[];
    affectedObjectKeys?: string[];
    reason?: string;
  };
}

export async function agentListPptxCards(relPath: string): Promise<PptxReviewCard[]> {
  const res = await callPptxCommand<{ cards: PptxReviewCard[] }>("doc.pptx_agent_list_cards", {
    relPath,
  });
  return res.cards ?? [];
}

export async function agentPromotePptxOnOpen(
  sessionId: string,
  relPath: string,
): Promise<{ promoted: boolean; idempotentReplay?: boolean; diffId?: string; revision?: number }> {
  return callPptxCommand("doc.pptx_agent_promote_on_open", { sessionId, relPath });
}
