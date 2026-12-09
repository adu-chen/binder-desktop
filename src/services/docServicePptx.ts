import { callCommand as callIpcCommand } from "./ipcClient";

/**
 * PPTX 编辑会话前端服务（SYS-I-P-06 §4 · 路线 A 纯 Rust DOC 增量引擎）。
 * 所有编辑操作经 Rust `doc.pptx_*` 统一执行器原子应用，前端仅持有投影与渲染视图。
 */

function callPptxCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "pptx");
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

/** Cell rectangle in slide EMU for canvas table direct editing. */
export interface TableCellRect {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
}

/** Layout entry exposed on the open-session payload. */
export interface PptxLayoutRef {
  layoutPart: string;
  layoutName: string;
  masterPart: string;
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
  /** Editable cell rects for table objects (empty/absent for other kinds). */
  tableCells?: TableCellRect[];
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
  /** 只读会话（原件直接预览 / 非 BPptx 草稿）不允许写入。 */
  readOnly?: boolean;
  /** 当前仍挂在该会话上的代理提案 id，供 Save All / 关闭守卫复用。 */
  pendingProposalIds?: string[];
  baseSha256: string;
  undoDepth: number;
  redoDepth: number;
  affectedSlideParts: string[];
  projection: DeckProjection;
  /** Master/layout catalog for the layout-switch UI. */
  layouts?: PptxLayoutRef[];
}

/**
 * `doc.pptx_list_dirty_sessions` 的冻结 DTO。
 * 后端直接从会话表读取权威脏态，不依赖对应编辑器 Tab 是否挂载。
 */
export interface PptxDirtySession {
  sessionId: string;
  relPath: string;
  workspaceId: string;
  readOnly: boolean;
  dirty: boolean;
  revision: number;
  savedRevision: number;
  pendingProposalIds: string[];
}

/** `doc.pptx_open_session` 的显式重载 / 丢弃 / 只读开关（camelCase 对齐后端 DTO）。 */
export interface OpenPptxSessionOptions {
  forceReload?: boolean;
  discardUnsaved?: boolean;
  readOnly?: boolean;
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
      /**
       * Run-level character formatting (PPT-2.3 canvas rich text).
       *
       * `paragraphIndex` / `runIndex` are 0-based indices into `a:p` / `a:r`.
       * Only the targeted run's `a:rPr` is rebuilt; sibling runs and `<a:fld>`
       * fields stay byte-identical. The projection only echoes the first-run
       * style, so the caller derives the run structure from the canvas text
       * model (`getPptxSlideParts` / preview deck) — see `textEditMath.ts`.
       */
      kind: "set_run_text_style";
      target: SlideObjectRef;
      paragraphIndex: number;
      runIndex: number;
      fontSizePt?: number;
      fontFamily?: string;
      colorHex?: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      strikethrough?: boolean;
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
  | { kind: "add_slide_with_layout"; layoutPart: string; insertAfterSlidePart?: string }
  | { kind: "set_slide_layout"; slidePart: string; layoutPart: string }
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

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-EDIT-535
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocumentPath | out=EditablePptxPathBoolean | does_not=own_decision
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-010
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxRelPath | out=OpenedPptxSession | does_not=own_db_truth
 */
export async function openPptxSession(
  relPath: string,
  opts?: OpenPptxSessionOptions,
): Promise<PptxSessionSnapshot> {
  const params: Record<string, unknown> = { relPath };
  // 只透传显式声明的开关：省略字段保持后端默认（false）语义，避免把 undefined 序列化成 null。
  if (opts?.forceReload !== undefined) params.forceReload = opts.forceReload;
  if (opts?.discardUnsaved !== undefined) params.discardUnsaved = opts.discardUnsaved;
  if (opts?.readOnly !== undefined) params.readOnly = opts.readOnly;
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_open_session", params);
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-013
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxCreateOptions | out=BlankPptxSession | does_not=own_db_truth
 */
export async function createBlankPptx(relPath: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_create_blank", { relPath });
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-340
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionAndOps | out=AppliedPptxSessionSnapshot | effect=memory | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-341
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=UndonePptxSessionSnapshot | effect=memory | does_not=own_db_truth
 */
export async function undoPptx(sessionId: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_undo", { sessionId });
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-EFFECT-DOC-DOC-CONVERT-342
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=RedonePptxSessionSnapshot | effect=memory | does_not=own_db_truth
 */
export async function redoPptx(sessionId: string): Promise<PptxSessionSnapshot> {
  return callPptxCommand<PptxSessionSnapshot>("doc.pptx_redo", { sessionId });
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-335
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=PptxRenderBytes | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-336
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=PptxSlidePartList | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-012
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=SavedPptxSession | does_not=own_db_truth
 */
export async function savePptxSession(
  sessionId: string,
  overrideConflict = false,
): Promise<PptxSaveResult> {
  return callPptxCommand<PptxSaveResult>("doc.pptx_save_session", {
    sessionId,
    overrideConflict,
  });
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-EDIT-011
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionId | out=ClosedPptxSession | does_not=own_db_truth
 */
export async function closePptxSession(sessionId: string): Promise<void> {
  await callPptxCommand("doc.pptx_close_session", { sessionId });
}

/**
 * 权威脏会话表：即使对应编辑器 Tab 未挂载，Save All / 关闭守卫也能从 Rust 会话层
 * 取到未保存的 BPptx 会话（PPT-1.1 合龙）。
 */
/**
 * @GOV
 * codes:    BR-DOC-STATE-001-QUERY-DOC-DOC-EDIT-337
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=NoInput | out=DirtyPptxSessionList | does_not=own_db_truth
 */
export async function listDirtyPptxSessions(): Promise<PptxDirtySession[]> {
  const res = await callPptxCommand<{ sessions: PptxDirtySession[] }>(
    "doc.pptx_list_dirty_sessions",
    {},
  );
  return Array.isArray(res?.sessions) ? res.sessions : [];
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-338
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxRelPathAndReadOptions | out=PptxAgentReadResult | does_not=own_db_truth
 */
export async function agentReadPptx(
  relPath: string,
  opts?: { slidePart?: string; slideIndex?: number },
): Promise<Record<string, unknown>> {
  return callPptxCommand("doc.pptx_agent_read", { relPath, ...opts });
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-CONVERT-014
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxTurnAndBatchRequest | out=PptxBatchSubmitResult | does_not=own_db_truth
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-CONVERT-015
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxTurnAndReason | out=FinalizedPptxTurn | does_not=own_db_truth
 */
export async function agentFinalizePptxTurn(
  relPath: string,
  turnId: string,
  reason: "completed" | "cancelled" | "interrupted" = "completed",
): Promise<{ cardCreated: boolean; diffId?: string; summary?: Record<string, unknown> }> {
  return callPptxCommand("doc.pptx_agent_finalize_turn", { relPath, turnId, reason });
}

/** `doc.pptx_agent_resolve_card` 的裁决结果（冻结 DTO）。 */
export interface PptxCardResolution {
  diffId: string;
  state: string;
  effectStatus?: string;
  mode: string;
  /** 活动会话裁决后的最新快照；后台裁决路径可能不返回。 */
  session?: PptxSessionSnapshot;
  /** 本次裁决实际回滚 / 应用触及的幻灯片部件；空数组代表无需页面级刷新。 */
  affectedSlideParts?: string[];
  /** true 表示前端无法按页补丁，必须整包重建编辑器缓存。 */
  fullReloadNeeded?: boolean;
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DOC-DOC-CONVERT-345
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffIdAndDecision | out=ResolvedPptxCard | effect=memory | does_not=own_db_truth | consumer=BR-DE-DATA-001
 */
export async function agentResolvePptxCard(
  diffId: string,
  decision: "accept" | "reject",
): Promise<PptxCardResolution> {
  return callPptxCommand<PptxCardResolution>("doc.pptx_agent_resolve_card", { diffId, decision });
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DOC-DOC-CONVERT-019
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DE-DATA-001
 * boundary: in=SourceDiffIdAndTurnId | out=ReproposedPptxCard | does_not=own_db_truth | consumer=BR-DE-DATA-001
 */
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

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-QUERY-DOC-DOC-CONVERT-339
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxRelPath | out=PptxReviewCardList | does_not=own_db_truth
 */
export async function agentListPptxCards(relPath: string): Promise<PptxReviewCard[]> {
  const res = await callPptxCommand<{ cards: PptxReviewCard[] }>("doc.pptx_agent_list_cards", {
    relPath,
  });
  return res.cards ?? [];
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-API-DOC-DOC-CONVERT-016
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=PptxSessionAndRelPath | out=PromotedPptxSession | does_not=own_db_truth
 */
export async function agentPromotePptxOnOpen(
  sessionId: string,
  relPath: string,
): Promise<{ promoted: boolean; idempotentReplay?: boolean; diffId?: string; revision?: number }> {
  return callPptxCommand("doc.pptx_agent_promote_on_open", { sessionId, relPath });
}
