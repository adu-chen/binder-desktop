import { awaitTocPagination } from "./extensions/TocBlock";
import { guardSetOptionsDuringComposition } from "./editorComposeGuard";
import { setProtectedDocxPresentations } from "./extensions/ProtectedDocxObject";
import { loadDocxForPreview } from "../prv/docxEngineBridge";
import { renderProtectedDocxObject } from "../prv/DocxPreview";
import { projectPageSetup, updateSectionSettings } from "../../documentLayout/semantics";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
} from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { history } from "@tiptap/pm/history";
import { generateJSON, getHTMLFromFragment, type Editor as TiptapEditor } from "@tiptap/core";
import { buildEditorExtensions } from "./extensions";
import { enqueueSelectionEdit } from "../../services/edEditQueue";
import { executeEditorUdeTransaction } from "../../services/edUdeBridge";
import { componentReferenceFromPaths, EMBEDDED_COMPONENT_TYPE } from "./extensions/EmbeddedComponent";
import { applyAssistAdoption } from "./assistAdoption";
import {
  isPaginationSettledTransaction,
  paginationFailure,
  PAGINATION_VIEWPORT_CORRECTION_EVENT,
} from "./extensions/Pagination";
import {
  computeClientViewportRect,
  shouldArmPointerActivatedInputScroll,
  shouldSuppressPaginatedSelectionScroll,
  shouldSuppressPointerActivatedInputScroll,
  type ViewportRect,
} from "./extensions/paginationViewportAnchor";
import { isContainerBlock } from "./extensions/BlockIdExtension";
import { encodeFnPlotAlt, encodeVisualAssetAlt } from "./extensions/ResizableImage";
import { useViewportCenterZoom } from "./useViewportCenterZoom";
import {
  applyUnsavedHighlights,
  collectSavedBlockBaseline,
  computeDocUnsavedChanges,
  type DocUnsavedChangeEntry,
} from "./extensions/UnsavedChangesDecorationExtension";
import type { UnsavedChangesController } from "./unsavedChangesModel";
import { triggerActiveSave } from "../../services/edLocate";
import { MATH_CLIPBOARD_MIME, mathClipboardText } from "./extensions/MathNode";
import { applyGreenReview } from "./extensions/DiffDecorationExtension";
import {
  clearPersistedSelection,
  handleSelectionDragDrop,
  lockDragSelection,
  persistSelectionOnBlur,
  unlockDragSelection,
} from "./extensions/SelectionPersistExtension";
import {
  edStore,
  useEdStore,
  type ContentFormat,
  type EditFormat,
  type EditSession,
  type TabState,
} from "../../store/edStore";
import { isRichDocSession } from "./editorHostRegistry";
import { deStore, resolveProposalBatchCohort, useDeStore, type DiffView } from "../../store/deStore";
import { assistStore, type AssistTarget } from "../../store/assistStore";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";
import {
  makePersistedSnapshot,
  persistSessionSnapshot,
  saveDocument,
  saveDocxDocument,
  saveMarkdownDocument,
} from "../../services/edService";
import {
  importProjectImage,
  importProjectImageData,
  type PageSetupMeta,
} from "../../services/docService";
import { useWsStore } from "../../store/wsStore";
import { loadDocs } from "../../services/wsService";
import { exportDoc, openExternal, printCurrentWindow } from "../../services/prvService";
import { renderVisualAssetToDataUrl } from "../../services/edVisualRender";
import {
  serializeMarkdownDocument,
  parseMarkdownForEditing,
  detectMarkdownLineEnding,
  hasMarkdownTrailingNewline,
} from "./markdown/markdownCodec";
import { MarkdownSourceView } from "./markdown/MarkdownSourceView";
import {
  registerEditor,
  bindActiveEditorDocument,
  clearActiveEditorBinding,
  getActiveEditorBinding,
  getSelectionRef,
  getCursorRef,
  getActiveBlockSnapshotById,
  locateBlock,
  applyEditOps,
  getActiveBlockSnapshotByIndex,
  isActiveEditorBoundTo,
  DOC_REF_MIME,
  readDocRefData,
  writeSelectionRefData,
  registerActiveSaveHandlerScoped,
} from "../../services/edLocate";
import {
  notifyDiffHostReady,
  registerDiffHostAdapter,
} from "../../diffCore";
import {
  buildRichDocGreenReviewMap,
  collectDiffInsertedBlockIds,
  createRichDocDiffAdapter,
} from "./richDocDiffAdapter";
import { makeSelectionReference } from "../../services/referencePayload";
import { executeCommand, isEditableElement, isImeComposing, registerCommands } from "../../services/commandRegistry";
import { startReferenceDrag } from "../../services/referenceDrag";

// REF-REFERENCE-REPAIR-01 F1.3：dragstart 时暂存的原选区引用，供 document 冒泡阶段（PM 内置
// dragstart 执行 clearData() 之后）回写到 DataTransfer，规避自定义 MIME 被清除。
let dragStartSelectionRef: ReturnType<typeof getSelectionRef> = null;
import { applyStyleOps } from "../../services/edStyleOps";
import { annotateLayoutSections } from "../../services/edLayoutSections";
import { ObjectFloatingToolbar } from "./ObjectFloatingToolbar";
import { ObjectPropertiesPanel } from "./ObjectPropertiesPanel";
import { cycleTabStopAlign } from "./HorizontalRuler";
import { HorizontalRulerBar, VerticalRuler } from "./RulerChrome";
import type { TabStop } from "../../docxEngine/types";
import { openExternalUrl } from "../../services/prvService";
import { HeaderFooterRichEditor, type HeaderFooterKind } from "./HeaderFooterRichEditor";
import type { Editor as TipTapEditor } from "@tiptap/core";
import {
  DEFAULT_NOTE_SETTINGS,
  formatNoteOrdinal,
  noteSpacingForPreset,
  type NoteConvertAction,
  type NoteDropdownItem,
  type NoteSettings,
} from "./noteSettings";
import { jumpToCaptionRefKey } from "./captionHelper";
import { DocLockOverlay } from "./DocLockOverlay";
import { MultiPageSpreadView, type MultiPageSnapshot } from "./MultiPageSpreadView";
import { computeAdaptivePageZoom } from "./zoom";
import { emitBinderEvent, onBinderEvent } from "../../services/binderEvents";
import { normalizeTextDirection } from "./extensions/verticalTextLayout";
import {
  CommentsPanel,
  jumpToCommentInEditor,
  removeCommentAnchorFromEditor,
  sortCommentsByDocumentOrder,
} from "./CommentsPanel";
import {
  buildSvgFromFunctionPlotSpec,
  FunctionPlotDialog,
  rasterizeSvgToPngDataUrl,
  type FunctionPlotSpec,
} from "./FunctionPlotDialog";
import { VisualDiagramDialog, type VisualDiagramSpec } from "./VisualDiagramDialog";
import { MusicScoreDialog } from "./MusicScoreDialog";
import { ChartDataModal, ChartQuickPopover } from "./ChartDataModal";
import {
  CHART_QUICK_ACTION_EVENT,
  type ChartAttrs,
  type ChartQuickActionDetail,
} from "./extensions/ColumnChart";
import {
  composeHeaderFooterParagraphsWithPageNumberRule,
  getDocxV2Session,
  loadDocxZip,
  parseNotesXml,
  peekDocxV2PatchOptions,
  recordDocxV2NoteOverride,
  recordDocxV2RichHeaderFooterOverride,
  type NoteInfo,
  type NoteKind,
} from "../../docxEngine/index";
import { NOTE_PART_PATH } from "../../docxEngine/notes";
import {
  deleteDocxV2Comment,
  getDocxV2Comments,
  getDocxV2StylesCss,
  updateDocxV2PmDoc,
  upsertDocxV2Comment,
} from "../../docxEngine/v2SessionStore";
import { preparePrintInternalLinks } from "./printLinks";
import { PasteOptionsChip } from "./PasteOptionsChip";
import {
  beginForeignPaste,
  caretParaFormat,
  caretStyleMark,
  consumeForeignPaste,
  mergeFormattingFragment,
  sanitizeSliceForFormat,
  stashPastePayload,
  takeTextReroute,
} from "./pasteOptions";
import { findEnclosingObject } from "./extensions/ObjectSelection";
import { contextActionsFor, objectKindOf } from "../../services/edObjectActions";
import { deleteObject, duplicateObject, moveObject } from "../../services/edObjectCommands";
import { moveTableRow } from "../../services/edTableCommands";
import { applyTableOperations } from "../../services/edTableOps";
import {
  applyImageOperations,
  type ImageOperationApplyResult,
} from "../../services/edImageOps";
import { applyStructuredBlockOperations } from "../../services/edBlockOps";
import {
  expireDiff,
  expireOverlappingPendingDiffs,
  extractDiffTargetBlockIds,
  persistImageDiffSnapshots,
  promotePendingDiffOnOpen,
} from "../../services/deService";
import { outlineStore, extractOutline } from "../../store/outlineStore";
import { modelStore } from "../../store/modelStore";
import {
  acknowledgePreview,
  compensateCreateDocumentPreviewFailure,
  finishAssist,
  requestAssist,
  type AssistFinishEvent,
} from "../../services/agService";
import { InlineAssistPopover } from "../ag/InlineAssistPopover";
import { AutocompleteOverlay } from "../ag/AutocompleteOverlay";
import { EditorToolbar } from "./EditorToolbar";
import { exportTargetsForPath } from "./exportTargets";
import { EditorStatusBar } from "./EditorStatusBar";
import { TableMoveControls } from "./TableMoveControls";
import { ImageMoveControls } from "./ImageMoveControls";
import { ZOOM, stepZoom } from "./zoom";
import {
  DEFAULT_CONTENT_WIDTH,
  defaultPageSetup,
  edViewPrefsStore,
  getPageGeometry,
  pageSetupToGeometry,
  useEdViewPrefs,
} from "../../store/edViewPrefsStore";
import {
  ASSIST_FLOATING_SIZE,
  computeAssistPlacement,
  intersectAssistRects,
  toAssistRect,
  unionAssistRects,
  type AssistOverlayKind,
  type AssistRect,
} from "./assistPlacement";

/**
 * ED 编辑器宿主（A-SYS-C-T-02 §3 编辑区 · PI-FE-05/07/08）。
 * TipTap 3 运行时 + blockId 扩展 + GreenReview 装饰层；编辑触发脏态（edStore，BR-ED-STATE-001 投影）。
 * GreenReview 与右侧 DiffCard 同源（deStore）→ 双向同步（X-INTER-001）。
 * ⌘K InlineAssist / ⌘J Autocomplete 辅助入口（AG-ASSIST / BR-AG-STATE-003）：均经 ED 受控接口编辑，不产 DiffCard。
 */
const SEED_CONTENT = "开始写作…";

interface PointerActivatedInputScrollGuard {
  documentAtLastDecision: PMNode;
  scrollTopAtPointer: number;
  activationPoint: { x: number; y: number };
  activationRenderedRect: ViewportRect | null;
}

interface PointerActivationEventSnapshot {
  button: number;
  clickCount: number;
  clientX: number;
  clientY: number;
}

const pointerActivatedInputScrollGuards = new WeakMap<EditorView, PointerActivatedInputScrollGuard>();
const pendingPointerActivatedInputScrollFrames = new WeakMap<EditorView, number>();

function dropPointerActivatedInputScrollGuard(view: EditorView): void {
  pointerActivatedInputScrollGuards.delete(view);
}

function clearPointerActivatedInputScrollGuard(view: EditorView): void {
  const pendingFrame = pendingPointerActivatedInputScrollFrames.get(view);
  if (pendingFrame !== undefined) {
    cancelAnimationFrame(pendingFrame);
    pendingPointerActivatedInputScrollFrames.delete(view);
  }
  dropPointerActivatedInputScrollGuard(view);
}

/**
 * 跳转到目标行/段落（搜索命中跳行 / 审阅定位跳转）：
 * 收集文档全部真实文本块（段落/标题，跳过非文本原子节点并穿透封面/表格/列表容器），
 * 定位光标至第 line 段首部并平滑滚动至视口中央。
 */
function jumpToLine(editor: NonNullable<ReturnType<typeof useEditor>>, line: number) {
  const doc = editor.state.doc;
  const textblockPositions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      textblockPositions.push(pos + 1);
      return false;
    }
    return true;
  });
  let targetPos = 1;
  if (textblockPositions.length > 0) {
    const idx = Math.min(Math.max(line - 1, 0), textblockPositions.length - 1);
    targetPos = textblockPositions[idx];
  } else {
    const idx = Math.min(Math.max(line - 1, 0), Math.max(doc.childCount - 1, 0));
    let pos = 1;
    for (let j = 0; j < idx; j++) pos += doc.child(j).nodeSize;
    targetPos = Math.min(pos, doc.content.size);
  }
  editor.chain().focus().setTextSelection(targetPos).scrollIntoView().run();
  try {
    const domInfo = editor.view.domAtPos(targetPos);
    const el = domInfo.node instanceof Element ? domInfo.node : domInfo.node.parentElement;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  } catch {
    // 兼容 jsdom / 虚拟环境无 scrollIntoView 实现
  }
}



/** 纯文本或源码保护 Markdown → ProseMirror doc（每行一段落，原文可编辑）。 */
function textToDoc(text: string) {
  const lines = text.split("\n");
  return {
    type: "doc",
    content: lines.map((line) =>
      line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" },
    ),
  };
}

/** BDocx 只有当前 loadSeq 的 setContent 与首轮分页均完成后才可揭示。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-185
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=LoadedContentAndLoadSeq | out=ContentReadyBoolean | does_not=own_decision
 */
export function isEditorContentReady(
  loadedContent: string | null,
  loadSeq: number,
  settledLoadSeq: number,
): boolean {
  return loadedContent !== null && loadSeq > 0 && settledLoadSeq === loadSeq;
}

function viewportRectFromDOMRect(rect: DOMRect): ViewportRect | null {
  if (
    !Number.isFinite(rect.left)
    || !Number.isFinite(rect.right)
    || !Number.isFinite(rect.top)
    || !Number.isFinite(rect.bottom)
    || (rect.width <= 0 && rect.height <= 0)
  ) {
    return null;
  }
  return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
}

function renderedCaretRect(view: EditorView): ViewportRect | null {
  const selection = view.root instanceof Document
    ? view.root.getSelection()
    : view.root.ownerDocument.getSelection();
  const focusNode = selection?.focusNode;
  if (selection?.isCollapsed && selection.rangeCount && focusNode && view.dom.contains(focusNode)) {
    try {
      const range = selection.getRangeAt(0);
      const rect = viewportRectFromDOMRect(range.getBoundingClientRect());
      if (rect) return rect;
      const lineRect = range.getClientRects().item(0);
      if (lineRect) {
        const fallback = viewportRectFromDOMRect(lineRect);
        if (fallback) return fallback;
      }
    } catch {
      // WebKit 在 selection/decorations 同步窗口内可能暂时不给出可读 Range；继续按 PM position 降级。
    }
  }
  try {
    const range = view.dom.ownerDocument.createRange();
    const point = view.domAtPos(view.state.selection.head);
    range.setStart(point.node, point.offset);
    range.collapse(true);
    const rect = viewportRectFromDOMRect(range.getBoundingClientRect())
      ?? (() => {
        const lineRect = range.getClientRects().item(0);
        return lineRect ? viewportRectFromDOMRect(lineRect) : null;
      })();
    range.detach();
    return rect;
  } catch {
    return null;
  }
}

function positionCaretRect(view: EditorView): ViewportRect | null {
  try {
    const rect = view.coordsAtPos(view.state.selection.head, 1);
    if (
      !Number.isFinite(rect.left)
      || !Number.isFinite(rect.right)
      || !Number.isFinite(rect.top)
      || !Number.isFinite(rect.bottom)
    ) {
      return null;
    }
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  } catch {
    return null;
  }
}

function currentCaretRect(view: EditorView): ViewportRect | null {
  return renderedCaretRect(view) ?? positionCaretRect(view);
}

function clientViewportRectFor(paper: HTMLElement): ViewportRect | null {
  const paperBorderRect = paper.getBoundingClientRect();
  return computeClientViewportRect({
    borderRect: {
      left: paperBorderRect.left,
      right: paperBorderRect.right,
      top: paperBorderRect.top,
      bottom: paperBorderRect.bottom,
      width: paperBorderRect.width,
      height: paperBorderRect.height,
    },
    offsetWidth: paper.offsetWidth,
    offsetHeight: paper.offsetHeight,
    clientLeft: paper.clientLeft,
    clientTop: paper.clientTop,
    clientWidth: paper.clientWidth,
    clientHeight: paper.clientHeight,
  });
}

/**
 * Range rect 已包含 zoom 的引擎不再换算；WKWebView 若返回未缩放 rect，则按 computed zoom
 * 把相对位移映射回屏幕像素。只用于相对差，不改变绝对坐标。
 */
function renderedCaretDeltaScale(editorDOM: HTMLElement): number {
  if (editorDOM.closest(".ed-docx-scaled-stage")) return 1;
  const cssZoom = parseFloat(window.getComputedStyle(editorDOM).zoom);
  const safeZoom = Number.isFinite(cssZoom) && cssZoom > 0 ? cssZoom : 1;
  const rectWidth = editorDOM.getBoundingClientRect().width;
  const layoutWidth = editorDOM.offsetWidth;
  const rectScale = Number.isFinite(rectWidth) && rectWidth > 0 && layoutWidth > 0
    ? rectWidth / layoutWidth
    : 1;
  const scale = safeZoom / rectScale;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

function armPointerActivatedInputScrollGuard(
  view: EditorView,
  event: PointerActivationEventSnapshot,
): void {
  const editorDOM = view.dom as HTMLElement;
  const paper = editorDOM.closest(".editor-paper") as HTMLElement | null;
  const viewportRect = paper ? clientViewportRectFor(paper) : null;
  const collapsedTextSelection = view.state.selection instanceof TextSelection && view.state.selection.empty;
  if (
    view.isDestroyed
    || !paper
    || !shouldArmPointerActivatedInputScroll({
      button: event.button,
      clickCount: event.clickCount,
      paginated: editorDOM.classList.contains("rm-paginated"),
      loading: paper.getAttribute("aria-busy") === "true",
      collapsedTextSelection,
      activationPoint: { x: event.clientX, y: event.clientY },
      viewportRect,
    })
  ) {
    dropPointerActivatedInputScrollGuard(view);
    return;
  }
  pointerActivatedInputScrollGuards.set(view, {
    documentAtLastDecision: view.state.doc,
    scrollTopAtPointer: paper.scrollTop,
    activationPoint: { x: event.clientX, y: event.clientY },
    activationRenderedRect: currentCaretRect(view),
  });
}

/**
 * ProseMirror 在 document/root 的 mouseup 监听中完成最终选区；编辑器 DOM 的自定义 mouseup
 * 会更早执行。延后一帧可同时等待原生 selectionchange 与 ProseMirror 选区同步，避免双击/拖选
 * 用旧的折叠光标误建激活周期。
 */
function schedulePointerActivatedInputScrollGuard(view: EditorView, event: MouseEvent): void {
  clearPointerActivatedInputScrollGuard(view);
  const snapshot: PointerActivationEventSnapshot = {
    button: event.button,
    clickCount: event.detail,
    clientX: event.clientX,
    clientY: event.clientY,
  };
  const frame = requestAnimationFrame(() => {
    if (pendingPointerActivatedInputScrollFrames.get(view) !== frame) return;
    pendingPointerActivatedInputScrollFrames.delete(view);
    armPointerActivatedInputScrollGuard(view, snapshot);
  });
  pendingPointerActivatedInputScrollFrames.set(view, frame);
}

function rebasePointerActivatedInputScrollGuard(view: EditorView, event: Event): void {
  const guard = pointerActivatedInputScrollGuards.get(view);
  if (!guard) return;
  const correctedScrollTop = (event as CustomEvent<{ scrollTop?: unknown }>).detail?.scrollTop;
  if (typeof correctedScrollTop === "number" && Number.isFinite(correctedScrollTop)) {
    guard.scrollTopAtPointer = correctedScrollTop;
  }
}

function pointerActivatedInputScrollDecision(
  view: EditorView,
  paper: HTMLElement,
  editorDOM: HTMLElement,
  viewportRect: ViewportRect,
): boolean | null {
  const guard = pointerActivatedInputScrollGuards.get(view);
  if (!guard) return null;
  const documentChanged = view.state.doc !== guard.documentAtLastDecision;
  if (!documentChanged) {
    dropPointerActivatedInputScrollGuard(view);
    return false;
  }
  const currentRenderedRect = currentCaretRect(view);
  const activationRenderedRect = guard.activationRenderedRect ?? currentRenderedRect;
  if (!activationRenderedRect || !currentRenderedRect) {
    dropPointerActivatedInputScrollGuard(view);
    return false;
  }
  const suppress = shouldSuppressPointerActivatedInputScroll({
    documentChangedSinceLastDecision: true,
    scrollTopAtPointer: guard.scrollTopAtPointer,
    currentScrollTop: paper.scrollTop,
    activationPoint: guard.activationPoint,
    activationRenderedRect,
    currentRenderedRect,
    renderedDeltaScale: renderedCaretDeltaScale(editorDOM),
    viewportRect,
  });
  if (!suppress) {
    dropPointerActivatedInputScrollGuard(view);
    return false;
  }
  guard.documentAtLastDecision = view.state.doc;
  guard.activationRenderedRect = activationRenderedRect;
  return true;
}

/**
 * 分页编辑器只接管“光标已经完整可见”的冗余 scrollIntoView。真实越界、显式导航、IME、
 * 非文本选区与不可测量状态全部交还 ProseMirror，保留其原生滚动和更新期视口保持。
 */
function handlePaginatedScrollToSelection(view: EditorView): boolean {
  const editorDOM = view.dom as HTMLElement;
  const paper = editorDOM.closest(".editor-paper") as HTMLElement | null;
  const selection = view.state.selection;
  const paginated = editorDOM.classList.contains("rm-paginated");
  const loading = paper?.getAttribute("aria-busy") === "true";
  const collapsedTextSelection = selection instanceof TextSelection && selection.empty;
  if (!paper || !paginated || loading || !collapsedTextSelection) return false;
  const viewportRect = clientViewportRectFor(paper);
  if (!viewportRect) return false;
  // 指针激活周期以真实点击点 + Range 相对位移判断；不按第几个字符硬编码。
  const pointerDecision = pointerActivatedInputScrollDecision(view, paper, editorDOM, viewportRect);
  if (pointerDecision !== null) return pointerDecision;
  if (view.composing) return false;
  return shouldSuppressPaginatedSelectionScroll({
    paginated,
    loading,
    composing: view.composing,
    collapsedTextSelection,
    renderedRect: renderedCaretRect(view),
    viewportRect,
  });
}

const historyKey = history().spec.key!;
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-441
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorInstance | out=EditorHistoryReset | effect=memory | does_not=own_db_truth
 */
export function resetEditorHistory(editor: TiptapEditor) {
  const state = editor.state;
  const plugin = historyKey.get(state);
  if (!plugin) return;
  const withoutHistory = state.reconfigure({ plugins: state.plugins.filter((item) => item !== plugin) });
  editor.view.updateState(withoutHistory.reconfigure({ plugins: state.plugins }));
}

/** 序列化编辑器当前内容为 LogicalState：HTML 与结构化 Markdown 使用 HTML，纯文本/源码保护使用文本。 */
function serialize(
  editor: NonNullable<ReturnType<typeof useEditor>>,
  fmt: EditFormat,
  contentFormat: ContentFormat,
  _path?: string | null,
): string {
  if (fmt === "html" || (fmt === "markdown" && contentFormat === "html")) {
    return editor.getHTML();
  }
  return editor.getText({ blockSeparator: "\n" });
}

/**
 * 将单条待裁决 ImageOperation 应用到当前编辑器，并建立可拒绝恢复的 Diff 快照。
 *
 * 该函数是 Editor pending-diff effect 的可测试边界：只编排既有受控操作、deStore 和快照持久化，
 * 不引入第二套图片编辑实现。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-442
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=EditorAndPendingImageDiff | out=PendingImageDiffApplied | effect=memory | does_not=own_db_truth
 */
export function applyPendingImageDiffToEditor(
  editor: TiptapEditor,
  diff: DiffView,
  session: EditSession | undefined,
  baseContent: string,
  baseTabState: TabState,
  serializeAfter: () => string,
  persistSnapshots: typeof persistImageDiffSnapshots = persistImageDiffSnapshots,
  basePmDoc?: Record<string, unknown>,
): ImageOperationApplyResult | null {
  const payload = diff.imageOpsPayload;
  if (!payload) return null;
  if (
    !session
    || session.sessionVersion !== payload.base.sessionVersion
    || session.contentHash !== payload.base.contentHash
  ) {
    deStore.markDraftPreviewFailed(diff.diffId, "ED_IMAGE_SNAPSHOT_STALE");
    return null;
  }
  const capturedBasePmDoc = basePmDoc ?? (
    session.editFormat === "html" && typeof editor.getJSON === "function"
      ? (editor.getJSON() as Record<string, unknown>)
      : undefined
  );
  const applied = applyImageOperations(editor, payload);
  if (!applied) {
    deStore.markDraftPreviewFailed(diff.diffId, "ED_IMAGE_OPERATION_FAILED");
    return null;
  }
  deStore.setImageSnapshots(diff.diffId, applied.before, applied.after, applied.affectedBlockIds);
  deStore.markDraftApplied(
    diff.diffId,
    baseContent,
    baseTabState,
    serializeAfter(),
    capturedBasePmDoc,
  );
  void persistSnapshots(
    diff.diffId,
    applied.before,
    applied.after,
    applied.affectedBlockIds,
  ).catch((error) => {
    console.error("[de-diff] 图片审阅快照持久化失败", error);
    deStore.setLocalView(diff.diffId, "error", {
      errorCode: "DE_IMAGE_SNAPSHOT_PERSIST_FAILED",
    });
  });
  return applied;
}

export interface ImageDropAnchor {
  anchorBlockId: string;
  position: "before" | "after";
}

export type ImageDropTransferKind = "project_image" | "local_files";

type ImageIngressSource =
  | { kind: "path"; sourcePath: string }
  | { kind: "data"; sourceName: string; sourceDataUrl: string };

/** 图片选区必须保留 ProseMirror 原生富剪贴板，不能降级成 SelectionRef 的叶子占位字符。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-186
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocAndRange | out=ContainsImageBoolean | does_not=own_decision
 */
export function selectionContainsImage(doc: PMNode, from: number, to: number): boolean {
  let contains = false;
  doc.nodesBetween(from, to, (node) => {
    if (node.type.name === "image") {
      contains = true;
      return false;
    }
    return !contains;
  });
  return contains;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-482
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=EditorViewAndClipboardEvent | out=CopiedSelectionHandled | effect=memory | does_not=own_db_truth
 */
export function copyEditorSelection(view: EditorView, event: ClipboardEvent): boolean {
  const { selection } = view.state;
  const clipboard = event.clipboardData;
  if (!clipboard || selection.empty || selectionContainsImage(view.state.doc, selection.from, selection.to)) return false;
  const ref = getSelectionRef();

  const slice = selection.content();
  let hasComponent = false;
  slice.content.descendants((node) => {
    if (node.type.name === EMBEDDED_COMPONENT_TYPE) hasComponent = true;
    return !hasComponent;
  });
  if (hasComponent) return false;
  let hasMath = false;
  let hasProtectedBlock = false;
  slice.content.descendants((node) => {
    if (node.type.name === "math") hasMath = true;
    if (node.attrs.docxProtected === "1") hasProtectedBlock = true;
  });
  const copyRichSlice = !hasProtectedBlock;
  if (!ref && !(hasMath && copyRichSlice)) return false;
  if (ref) writeSelectionRefData(clipboard, { ...ref, path: edStore.getSnapshot().openPath ?? "" });
  if (copyRichSlice) {
    // Copied blocks are new content in the destination, including when pasted into another DOCX.
    const copyContent = (content: Fragment): Fragment => {
      const nodes: PMNode[] = [];
      content.forEach((node) => {
        if (node.isText) {
          nodes.push(node);
          return;
        }
        const attrs = { ...node.attrs };
        for (const key of ["blockId", "docxIndex", "layoutSection", "layoutSectionEnd"]) {
          if (key in attrs) attrs[key] = null;
        }
        nodes.push(node.type.create(attrs, copyContent(node.content), node.marks));
      });
      return Fragment.fromArray(nodes);
    };
    const { dom } = view.serializeForClipboard(new Slice(copyContent(slice.content), slice.openStart, slice.openEnd));
    clipboard.setData("text/html", dom.innerHTML);
    const plain = slice.content
      .textBetween(0, slice.content.size, "\n\n", (node) => {
        if (node.type.name === "hardBreak") return "\n";
        if (node.type.name === "math") {
          return mathClipboardText(String(node.attrs.latex ?? ""), node.attrs.display);
        }
        return "";
      })
      .replace(/\uFFFC/g, "");
    clipboard.setData("text/plain", plain);
  }
  event.preventDefault();
  return true;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-483
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=EditorViewAndClipboardData | out=PastedFormulaHandled | effect=memory | does_not=own_db_truth
 */
export function pasteFormulaClipboard(view: EditorView, clipboard: Pick<DataTransfer, "getData">): boolean {
  if (clipboard.getData("text/html") || view.state.selection.$from.parent.type.spec.code) return false;
  const math = view.state.schema.nodes.math;
  if (!math) return false;
  const mimeLatex = clipboard.getData(MATH_CLIPBOARD_MIME).trim();
  const wrapped = clipboard.getData("text/plain").trim().match(/^\\\(([\s\S]+)\\\)$|^\\\[([\s\S]+)\\\]$/);
  const latex = mimeLatex || (wrapped?.[1] ?? wrapped?.[2])?.trim();
  if (!latex || (!mimeLatex && /\\[()[\]]/.test(latex))) return false;
  const display = !mimeLatex && wrapped?.[2] ? "block" : "inline";
  view.dispatch(view.state.tr.replaceSelectionWith(math.create({ latex, display }), false)
    .scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
  return true;
}

async function readEditorClipboard(): Promise<DataTransfer> {
  const transfer = new DataTransfer();
  const clipboard = navigator.clipboard;
  if (!clipboard) return transfer;
  if (typeof clipboard.read === "function") {
    try {
      const types = ["text/html", MATH_CLIPBOARD_MIME, "text/plain"];
      const item = (await clipboard.read()).find((entry) => types.some((type) => entry.types.includes(type)));
      if (item) {
        for (const type of types) {
          if (item.types.includes(type)) transfer.setData(type, await (await item.getType(type)).text());
        }
      }
      if (transfer.types.length) return transfer;
    } catch {
      // Some hosts allow text reads even when the rich clipboard API is unavailable.
      if (transfer.types.length) return transfer;
    }
  }
  const text = await clipboard.readText();
  if (text) transfer.setData("text/plain", text);
  return transfer;
}

/** 剪贴板只接收可由 DOC magic 再校验的 PNG/JPEG File；其他图片格式不进入受控导入链。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-187
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClipboardDataTransfer | out=ImageFileList | does_not=own_decision
 */
export function clipboardImageFiles(dataTransfer: DataTransfer): File[] {
  const files = Array.from(dataTransfer.files ?? []);
  if (!files.length && dataTransfer.items) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files.filter((file) => (
    file.type === "image/png"
    || file.type === "image/jpeg"
    || /\.(png|jpe?g)$/i.test(file.name)
  ));
}

/**
 * DOM 拖放是 WKWebView 的单一人工图片入口：Binder 文件树使用稳定 DocRef，
 * Finder 使用 Files。普通富文本/文档内图片拖动返回 null，继续交给 ProseMirror。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-188
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClipboardDataTransfer | out=ImageDropKindOrNull | does_not=own_decision
 */
export function imageDropTransferKind(dataTransfer: DataTransfer): ImageDropTransferKind | null {
  const types = Array.from(dataTransfer.types ?? []);
  if (types.includes(DOC_REF_MIME)) return "project_image";
  if (
    types.some((type) => type.toLowerCase() === "files")
    || (dataTransfer.files?.length ?? 0) > 0
    || Array.from(dataTransfer.items ?? []).some((item) => item.kind === "file")
  ) {
    return "local_files";
  }
  return null;
}

function dataTransferFileCount(dataTransfer: DataTransfer): number {
  if (dataTransfer.files?.length) return dataTransfer.files.length;
  return Array.from(dataTransfer.items ?? []).filter((item) => item.kind === "file").length;
}

/** Binder 自身复制的图片 HTML 携稳定媒体身份，可交还 ProseMirror 原生粘贴并复用同一媒体资源。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-189
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClipboardHtmlText | out=ManagedImageHtmlBoolean | does_not=own_decision
 */
export function isManagedImageClipboardHtml(html: string): boolean {
  return /<img\b[^>]*\bdata-binder-media-src\s*=/i.test(html);
}

/** 某些截图/浏览器只把图片像素放在 HTML data URL 中；仅纯图片且全为 PNG/JPEG 时才接管。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-190
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClipboardHtmlText | out=ImageDataSourceList | does_not=own_decision
 */
export function clipboardImageDataSourcesFromHtml(
  html: string,
): Array<{ sourceName: string; sourceDataUrl: string }> {
  if (!html || typeof DOMParser === "undefined") return [];
  const parsed = new DOMParser().parseFromString(html, "text/html");
  if (parsed.body.textContent?.trim()) return [];
  const images = Array.from(parsed.body.querySelectorAll("img"));
  if (!images.length) return [];
  const sources = images.map((image, index) => {
    const sourceDataUrl = image.getAttribute("src") ?? "";
    const match = sourceDataUrl.match(/^data:(image\/(?:png|jpeg));base64,/i);
    if (!match) return null;
    const extension = match[1].toLowerCase() === "image/jpeg" ? "jpg" : "png";
    return { sourceName: `clipboard-${index + 1}.${extension}`, sourceDataUrl };
  });
  return sources.every((source) => source !== null)
    ? sources as Array<{ sourceName: string; sourceDataUrl: string }>
    : [];
}

function clipboardImageMediaType(file: File): "image/png" | "image/jpeg" {
  if (file.type === "image/jpeg") return "image/jpeg";
  if (file.type === "image/png") return "image/png";
  return /\.jpe?g$/i.test(file.name) ? "image/jpeg" : "image/png";
}

function clipboardImageName(file: File, index: number): string {
  const extension = clipboardImageMediaType(file) === "image/jpeg" ? "jpg" : "png";
  const stem = file.name.replace(/\.[^.]+$/, "").trim() || `clipboard-${index + 1}`;
  return `${stem}.${extension}`;
}

function fileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("本地图片读取结果无效"))
    );
    reader.onerror = () => reject(reader.error ?? new Error("读取本地图片失败"));
    reader.readAsDataURL(file);
  });
}

/** 将 WebView 拖放点映射到一个稳定顶层 Block 锚；绝对坐标只参与本次交互，不进入文档模型。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-QUERY-ED-ED-EDIT-415
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=EditorAndClientPoint | out=ImageDropAnchorOrNull | does_not=own_decision
 */
export function imageDropAnchorAtClientPoint(
  editor: TiptapEditor,
  clientX: number,
  clientY: number,
): ImageDropAnchor | null {
  const hit = editor.view.posAtCoords({ left: clientX, top: clientY });
  let hitBlock: { node: PMNode; offset: number } | null = null;
  const candidates: Array<{
    blockId: string;
    rect: DOMRect;
  }> = [];
  editor.state.doc.forEach((node, offset) => {
    const blockId = node.attrs?.blockId;
    if (typeof blockId !== "string" || !blockId.trim()) return;
    const dom = editor.view.nodeDOM(offset);
    if (dom instanceof Element) {
      candidates.push({ blockId, rect: dom.getBoundingClientRect() });
    }
    if (
      hit
      && !hitBlock
      && hit.pos >= offset
      && hit.pos <= offset + node.nodeSize
    ) {
      hitBlock = { node, offset };
    }
  });
  const block = hitBlock as { node: PMNode; offset: number } | null;
  const hitBlockId = block?.node.attrs?.blockId;
  if (block && typeof hitBlockId === "string" && hitBlockId.trim()) {
    const dom = editor.view.nodeDOM(block.offset);
    const rect = dom instanceof Element ? dom.getBoundingClientRect() : null;
    return {
      anchorBlockId: hitBlockId,
      position: rect && clientY < rect.top + rect.height / 2 ? "before" : "after",
    };
  }
  if (!candidates.length) return null;
  const nearest = candidates.reduce((best, candidate) => {
    const distance = clientY < candidate.rect.top
      ? candidate.rect.top - clientY
      : clientY > candidate.rect.bottom
        ? clientY - candidate.rect.bottom
        : 0;
    const bestDistance = clientY < best.rect.top
      ? best.rect.top - clientY
      : clientY > best.rect.bottom
        ? clientY - best.rect.bottom
        : 0;
    return distance < bestDistance ? candidate : best;
  });
  return {
    anchorBlockId: nearest.blockId,
    position: clientY < nearest.rect.top + nearest.rect.height / 2 ? "before" : "after",
  };
}

/** 剪贴板/工具栏图片插入没有落点坐标时，优先按当前光标所在顶层 Block 之后插入，若落在 CoverPage/TocBlock 等无 blockId 节点则降级到前驱或首个带 blockId 的顶层块。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-004-QUERY-ED-ED-EDIT-416
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-004
 * boundary: in=EditorInstance | out=ImageDropAnchorOrNull | does_not=own_decision
 */
export function imagePasteAnchorAtSelection(editor: TiptapEditor): ImageDropAnchor | null {
  const selectionPos = editor.state.selection.head;
  let anchorBlockId: string | null = null;
  let firstBlockId: string | null = null;
  let precedingBlockId: string | null = null;
  editor.state.doc.forEach((node, offset) => {
    const blockId = node.attrs?.blockId;
    if (typeof blockId !== "string" || !blockId.trim()) return;
    if (!firstBlockId) firstBlockId = blockId;
    if (offset + node.nodeSize <= selectionPos) precedingBlockId = blockId;
    if (!anchorBlockId && selectionPos >= offset && selectionPos <= offset + node.nodeSize) {
      anchorBlockId = blockId;
    }
  });
  const resolved = anchorBlockId ?? precedingBlockId ?? firstBlockId;
  return resolved ? { anchorBlockId: resolved, position: "after" } : null;
}

const sessionSnapshotPersistTimers = new Map<string, ReturnType<typeof globalThis.setTimeout>>();

function isDirtySessionState(tabState: string): boolean {
  return tabState === "dirty" || tabState === "pending_diff" || tabState === "saving";
}

function persistEditorSessionSnapshot(path: string): void {
  const sess = edStore.getSnapshot().sessions[path];
  if (!sess || sess.content === null) return;
  void persistSessionSnapshot(
    makePersistedSnapshot(
      path,
      sess.content,
      sess.editFormat,
      isDirtySessionState(sess.tabState),
      sess.sessionVersion,
      sess.contentFormat,
    ),
  ).catch((e) => {
    console.error(`ed session snapshot persist failed ${String(e)}`);
  });
}

function scheduleEditorSessionSnapshotPersist(path: string): void {
  const existing = sessionSnapshotPersistTimers.get(path);
  if (existing) globalThis.clearTimeout(existing);
  const timer = globalThis.setTimeout(() => {
    sessionSnapshotPersistTimers.delete(path);
    persistEditorSessionSnapshot(path);
  }, 500);
  sessionSnapshotPersistTimers.set(path, timer);
}

function currentBlockIds(editor: NonNullable<ReturnType<typeof useEditor>>): string[] {
  const ids: string[] = [];
  editor.state.doc.descendants((node) => {
    const blockId = node.attrs?.blockId;
    if (typeof blockId === "string" && blockId.trim()) ids.push(blockId);
  });
  return ids;
}

function isSyntheticAfter(after: string): boolean {
  return after === "（样式修改）" || after === "（AI 修改建议，接受后应用到文档）";
}

/** 每标签滚动位置内存镜像；权威视图值同时写入 edViewPrefsStore。 */
const scrollMemo = new Map<string, number>();
const ASSIST_ANCHOR_CONTEXT_CHARS = 80;

function selectedSectionId(editor:TiptapEditor, ps:PageSetupMeta|null):string|undefined {
  let id=ps?.layout?.sections[0]?.id;
  editor.state.doc.nodesBetween(0,editor.state.selection.from,(node,pos)=>{if(node.attrs.layoutSectionEnd==="1"&&pos+node.nodeSize<=editor.state.selection.from){const section=ps?.layout?.sections.findIndex(s=>s.id===node.attrs.layoutSection)??-1;if(section>=0)id=ps?.layout?.sections[section+1]?.id??id;}});
  return id;
}

/**
 * @GOV
 * codes:    BR-CORE-STATE-001-RB-ED-ED-EDIT-356, BR-ED-STATE-003-RB-ED-ED-EDIT-356
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001, BR-ED-STATE-003
 * boundary: in=EditorHostProps | out=EditorSurface | does_not=own_decision
 */
export function Editor({ visible = true }: { visible?: boolean } = {}) {
  const { openPath, tabState, loadSeq, baseline, editFormat, contentFormat, converting, styleNotices, sourceView, markdownSource, pageSetup } = useEdStore();
  const { diffs } = useDeStore(); // GreenReview 同步用（标签状态投影已移至 center TabStrip）
  const { docs: wsDocs } = useWsStore();
  const hostRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const zoomHostRef = useRef<HTMLDivElement>(null);
  const zoomStageRef = useRef<HTMLDivElement>(null);
  const [ribbonOverlayHeight, setRibbonOverlayHeight] = useState(0);
  const ribbonOverlayHeightRef = useRef(0);
  const prevRibbonOverlayHeightRef = useRef(0);
  const paperScrollTopRef = useRef(0);
  const overlayAnchorScrollTopRef = useRef(0);
  const [settledLoadSeq, setSettledLoadSeq] = useState(0);
  const [activeSectionId,setActiveSectionId]=useState<string|undefined>();
  const [pageVariant, setPageVariant] = useState<"default" | "first" | "even">("default");
  const [pageObjectScope, setPageObjectScope] = useState<"section" | "shared">("section");
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [hfEdit, setHfEdit] = useState<{ kind: HeaderFooterKind; pageNumber?: number } | null>(null);
  const [hfBoxStyle, setHfBoxStyle] = useState<{ left: number; top: number; width: number; minHeight: number } | null>(null);
  const [hfEditorInstance, setHfEditorInstance] = useState<TipTapEditor | null>(null);
  const [hfSelectionTick, setHfSelectionTick] = useState(0);
  const [pageNumberSelected, setPageNumberSelected] = useState(false);
  const [liveNotes, setLiveNotes] = useState<{ footnote: NoteInfo[]; endnote: NoteInfo[] }>({ footnote: [], endnote: [] });
  const [inlineNoteEdit, setInlineNoteEdit] = useState<{ kind: NoteKind; id: string; draft: string } | null>(null);
  const [noteSettings, setNoteSettings] = useState<NoteSettings>(DEFAULT_NOTE_SETTINGS);
  const [liveNoteBoxes, setLiveNoteBoxes] = useState<
    Array<{
      key: string;
      kind: NoteKind;
      left: number;
      anchorY: number;
      anchorEdge: "bottom" | "top";
      width: number;
      items: Array<{ id: string; label: string; text: string }>;
    }>
  >([]);
  const [commentsPanelOpen, setCommentsPanelOpen] = useState(false);
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [composeCommentTick, setComposeCommentTick] = useState(0);
  const [commentsOverlay, setCommentsOverlay] = useState(false);
  const paperWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const [docLocked, setDocLocked] = useState(false);

  const openCommentComposer = useCallback(() => {
    setCommentsPanelOpen(true);
    setComposeCommentTick((t) => t + 1);
  }, []);

  useEffect(() => {
    setFocusedCommentId(null);
  }, [openPath, editFormat]);

  useEffect(() => {
    const host = paperWorkspaceRef.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    const updateOverlay = () => {
      const w = host.clientWidth;
      if (w > 0) setCommentsOverlay(w < 920);
    };
    updateOverlay();
    const ro = new ResizeObserver(updateOverlay);
    ro.observe(host);
    return () => ro.disconnect();
  }, [openPath, editFormat]);

  useEffect(() => {
    if (editFormat !== "html") return;
    const onCommentShortcut = (event: KeyboardEvent) => {
      if (!event.altKey || !(event.metaKey || event.ctrlKey) || event.shiftKey) return;
      if (event.key.toLowerCase() !== "m") return;
      const active = editorInstanceRef.current;
      if (!active || sourceView) return;
      const target = event.target as HTMLElement | null;
      if (!active.isFocused && !target?.closest?.(".ed-paper-workspace, .ed-comments-sidebar")) return;
      event.preventDefault();
      event.stopPropagation();
      openCommentComposer();
    };
    window.addEventListener("keydown", onCommentShortcut, true);
    return () => window.removeEventListener("keydown", onCommentShortcut, true);
  }, [editFormat, sourceView, openCommentComposer]);
  const [multiPageData, setMultiPageData] = useState<MultiPageSnapshot | null>(null);
  useEffect(() => {
    if (!openPath) {
      setDocLocked(false);
      return;
    }
    const savedHash = edViewPrefsStore.getPrefs(openPath)?.docPasswordHash;
    setDocLocked(Boolean(savedHash));
  }, [openPath]);
  const renderedVisualsRef = useRef<Map<string, { dataUrl: string; height: number } | { error: string }>>(new Map());
  const pendingVisualRenderKeysRef = useRef<Set<string>>(new Set());
  const [visualRenderTick, setVisualRenderTick] = useState(0);
  const [editingFnPlot, setEditingFnPlot] = useState<{ pos: number; spec: FunctionPlotSpec } | null>(null);
  const [editingVisual, setEditingVisual] = useState<{ pos: number; spec: VisualDiagramSpec } | null>(null);
  const [editingChartDataPos, setEditingChartDataPos] = useState<number | null>(null);
  const [chartQuickPop, setChartQuickPop] = useState<{
    pos: number;
    action: "elements" | "style";
    rect: ChartQuickActionDetail["rect"];
  } | null>(null);

  const handleRibbonOverlayHeightChange = useCallback((height: number) => {
    const next = Math.max(0, Math.round(height * 100) / 100);
    if (Math.abs(ribbonOverlayHeightRef.current - next) < 0.5) return;
    // 在 React 提交前记录当前可视滚动位置；关闭 Ribbon 时 spacer 移除可能先触发
    // 浏览器 scrollTop clamp，此处锚点不受该事件影响。
    if (paperRef.current) overlayAnchorScrollTopRef.current = paperRef.current.scrollTop;
    setRibbonOverlayHeight(next);
  }, []);

  // Ribbon 以覆盖层出现，不参与页面布局；为保持正文视觉位置不变，同步补偿滚动位置。
  // 顶部额外留出 overlay 高度，保证工具栏盖住的页首仍可向上滚出来。
  useLayoutEffect(() => {
    const prev = prevRibbonOverlayHeightRef.current;
    const next = ribbonOverlayHeight;
    if (Math.abs(prev - next) < 0.5) return;
    const paper = paperRef.current;
    if (paper && next !== prev) {
      const target = Math.max(0, overlayAnchorScrollTopRef.current + (next - prev));
      ribbonOverlayHeightRef.current = next;
      paper.scrollTop = target;
      paperScrollTopRef.current = paper.scrollTop;
      overlayAnchorScrollTopRef.current = paper.scrollTop;
    } else {
      ribbonOverlayHeightRef.current = next;
    }
    prevRibbonOverlayHeightRef.current = next;
  }, [ribbonOverlayHeight]);

  useEffect(() => {
    const onChartAction = (e: Event) => {
      const detail = (e as CustomEvent<ChartQuickActionDetail>).detail;
      if (!detail || typeof detail.pos !== "number") return;
      if (detail.action === "data") {
        setChartQuickPop(null);
        setEditingChartDataPos(detail.pos);
      } else {
        const popAction = detail.action;
        setChartQuickPop((cur) =>
          cur && cur.pos === detail.pos && cur.action === popAction
            ? null
            : { pos: detail.pos, action: popAction, rect: detail.rect },
        );
      }
    };
    window.addEventListener(CHART_QUICK_ACTION_EVENT, onChartAction);
    return () => window.removeEventListener(CHART_QUICK_ACTION_EVENT, onChartAction);
  }, []);
  const [focusMode, setFocusMode] = useState(false);
  const [nextTabType, setNextTabType] = useState<TabStop["val"]>("left");
  const [activeLinkPop, setActiveLinkPop] = useState<{ href: string; left: number; top: number } | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  const navigateHyperlink = (rawHref: string) => {
    const href = rawHref.trim();
    if (!href) return;
    if (href.startsWith("#caption:")) {
      const refKey = decodeURIComponent(href.slice("#caption:".length)).trim();
      if (refKey && editorInstanceRef.current) {
        jumpToCaptionRefKey(editorInstanceRef.current, refKey);
      }
      return;
    }
    if (href.startsWith("#")) {
      const targetKey = decodeURIComponent(href.slice(1)).trim();
      const root = paperRef.current?.querySelector<HTMLElement>(".ProseMirror");
      if (!root || !targetKey) return;
      const byId = root.querySelector<HTMLElement>(`[id="${CSS.escape(targetKey)}"], [data-bookmark="${CSS.escape(targetKey)}"]`);
      if (byId) {
        byId.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
      const headings = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
      const match = headings.find((el) => (el.textContent ?? "").trim() === targetKey);
      match?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const url = /^(https?:\/\/|mailto:)/i.test(href) ? href : `https://${href}`;
    void openExternalUrl(url);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "u") return;
      const active = editorInstanceRef.current;
      if (!active || !active.isFocused) return;
      if (editFormat === "html") {
        event.preventDefault();
        active.chain().focus().toggleUnderline().run();
      } else if (editFormat === "markdown" || editFormat === "text") {
        // Markdown / 纯文本不支持下划线标记；拦截 TipTap 内置 Mod-u 避免写入不可保存模型。
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editFormat]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("ed-focus-mode", focusMode);
    if (!focusMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.documentElement.classList.remove("ed-focus-mode");
    };
  }, [focusMode]);
  const [imageDropError, setImageDropError] = useState<string | null>(null);
  const [conflictConfirm, setConflictConfirm] = useState<{
    message: string;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const conflictResolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [localOpenConfirm, setLocalOpenConfirm] = useState<{
    message: string;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const localOpenResolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const [imageDropActive, setImageDropActive] = useState(false);
  const [sourceViewText, setSourceViewText] = useState<string>("");
  const sourceViewTextRef = useRef<string>("");
  const [sourceError, setSourceError] = useState<string | null>(null);
  // 编辑器右键菜单（CTX-MENU-01）：选区态决定菜单项集（有选区→剪切/复制/局部修改；无选区→粘贴/辅助续写）。
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    hasSelection: boolean;
    objectPos?: number;
    commentId?: string | null;
  } | null>(null);
  const [propsPanel, setPropsPanel] = useState<number | null>(null);
  const editorInstanceRef = useRef<TiptapEditor | null>(null);
  const imageIngressRef = useRef<(
    sources: ImageIngressSource[],
    anchor: ImageDropAnchor,
  ) => Promise<void>>(async () => undefined);
  const pendingPaginationLoadSeqRef = useRef(0);
  const pendingViewRestoreRef = useRef<{
    path: string;
    loadSeq: number;
    restoreScroll: boolean;
    jumpLine: number | null;
  } | null>(null);
  const completedViewRestoreRef = useRef<string | null>(null);
  const scrollSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 上一活动文档路径（切换标签前据此把当前编辑内容序列化回写其会话 → 不丢草稿）。
  const lastPathRef = useRef<string | null>(null);
  // 视图偏好（PI-ED-06/07：纸张 + 缩放，per-doc localStorage；不落盘文档）。
  const viewPrefs = useEdViewPrefs();
  const paperPrefs = openPath ? (viewPrefs[openPath] ?? edViewPrefsStore.getPrefs(openPath)) : null;
  // 缩放（#10 per-doc 持久）：从视图偏好读；无文档回默认。
  const zoom = paperPrefs?.zoom ?? ZOOM.default;
  const contentWidth = paperPrefs?.contentWidth ?? DEFAULT_CONTENT_WIDTH;
  const setZoom = (z: number) => {
    if (openPath) edViewPrefsStore.setZoom(openPath, z);
  };

  useEffect(() => {
    const stage = zoomStageRef.current;
    if (!hfEdit || editFormat !== "html" || !stage) {
      setHfBoxStyle(null);
      return;
    }
    const clearMarks = () => {
      stage.querySelectorAll<HTMLElement>("[data-hf-inline-editing]").forEach((el) => {
        el.removeAttribute("data-hf-inline-editing");
      });
    };
    const syncBox = () => {
      clearMarks();
      const strips = Array.from(stage.querySelectorAll<HTMLElement>(`[data-hf-kind="${hfEdit.kind}"]`));
      const matched =
        (hfEdit.pageNumber !== undefined
          ? strips.find((el) => Number.parseInt(el.dataset.hfPage ?? "", 10) === hfEdit.pageNumber)
          : undefined) ?? strips[0];
      if (!matched) {
        setHfBoxStyle(null);
        return;
      }
      matched.setAttribute("data-hf-inline-editing", "1");
      const stageRect = stage.getBoundingClientRect();
      const stripRect = matched.getBoundingClientRect();
      const scale = Math.max(0.25, zoom || 1);
      setHfBoxStyle({
        left: Math.round((stripRect.left - stageRect.left) / scale),
        top: Math.round((stripRect.top - stageRect.top) / scale),
        width: Math.max(200, Math.round(stripRect.width / scale)),
        minHeight: Math.max(28, Math.round(stripRect.height / scale)),
      });
    };
    const raf = window.requestAnimationFrame(syncBox);
    window.addEventListener("resize", syncBox);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncBox);
      clearMarks();
    };
  }, [hfEdit, editFormat, zoom, pageSetup?.headerDistanceMm, pageSetup?.footerDistanceMm]);

  // 实时加载并合并当前 DOCX 文档的脚注/尾注内容（含未保存的新增与修改），供页面底部/文末所见即所得渲染。
  useEffect(() => {
    if (!openPath || editFormat !== "html") {
      setLiveNotes({ footnote: [], endnote: [] });
      return;
    }
    let cancelled = false;
    const mergeOv = (base: NoteInfo[], kind: NoteKind): NoteInfo[] => {
      const ov = peekDocxV2PatchOptions(openPath)?.noteOverrides?.[kind];
      if (!ov) return base;
      const map = new Map<string, NoteInfo>(base.map((n) => [n.id, { ...n }]));
      for (const id of ov.deleteIds ?? []) map.delete(id);
      for (const entry of ov.upsert ?? []) {
        if (entry.id?.trim()) map.set(entry.id.trim(), { id: entry.id.trim(), text: entry.text });
      }
      return Array.from(map.values()).sort((a, b) => Number(a.id) - Number(b.id));
    };
    const refreshNotes = async () => {
      const sess = getDocxV2Session(openPath);
      if (!sess?.baseBytes) {
        if (!cancelled) {
          setLiveNotes({
            footnote: mergeOv([], "footnote"),
            endnote: mergeOv([], "endnote"),
          });
        }
        return;
      }
      try {
        const zip = await loadDocxZip(sess.baseBytes);
        const fnFile = zip.file(NOTE_PART_PATH.footnote);
        const enFile = zip.file(NOTE_PART_PATH.endnote);
        const fnBase = fnFile ? parseNotesXml(await fnFile.async("string"), "footnote") : [];
        const enBase = enFile ? parseNotesXml(await enFile.async("string"), "endnote") : [];
        if (cancelled) return;
        setLiveNotes({
          footnote: mergeOv(fnBase, "footnote"),
          endnote: mergeOv(enBase, "endnote"),
        });
      } catch {
        if (!cancelled) {
          setLiveNotes({
            footnote: mergeOv([], "footnote"),
            endnote: mergeOv([], "endnote"),
          });
        }
      }
    };
    void refreshNotes();
    const unlistenNotes = onBinderEvent("binder:notes-updated", () => void refreshNotes());
    return () => {
      cancelled = true;
      unlistenNotes();
    };
  }, [openPath, editFormat, loadSeq]);

  // 将已引用脚注按所在页定位到页底（或文字下方），并将全部尾注默认紧贴文档最后一段正文下方（支持轻量间距微调）。
  useEffect(() => {
    const stage = zoomStageRef.current;
    if (!stage || editFormat !== "html" || (liveNotes.footnote.length === 0 && liveNotes.endnote.length === 0)) {
      setLiveNoteBoxes([]);
      return;
    }
    const findLastContentBottom = (stageRect: DOMRect, scale: number): number | null => {
      const pm = stage.querySelector<HTMLElement>(".ProseMirror");
      if (!pm) return null;
      const children = Array.from(pm.children) as HTMLElement[];
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const el = children[i];
        if (
          el.classList.contains("ProseMirror-widget")
          || el.classList.contains("rm-page-gap")
          || el.classList.contains("rm-page-backdrop")
          || el.classList.contains("rm-last-footer-anchor")
        ) {
          continue;
        }
        const r = el.getBoundingClientRect();
        if (r.height > 0) {
          return Math.round((r.bottom - stageRect.top) / scale);
        }
      }
      return null;
    };
    const compute = () => {
      const stageRect = stage.getBoundingClientRect();
      const scale = Math.max(0.25, zoom || 1);
      const footers = Array.from(stage.querySelectorAll<HTMLElement>(".rm-page-footer")).map((el, idx) => {
        const r = el.getBoundingClientRect();
        return {
          pageIdx: idx,
          left: Math.round((r.left - stageRect.left) / scale),
          top: Math.round((r.top - stageRect.top) / scale),
          width: Math.max(200, Math.round(r.width / scale)),
        };
      });
      if (footers.length === 0) {
        setLiveNoteBoxes([]);
        return;
      }
      const lastContentBottom = findLastContentBottom(stageRect, scale);
      const spacing = noteSpacingForPreset(noteSettings.spacingPreset);
      const fnTextMap = new Map(liveNotes.footnote.map((n) => [n.id, n.text]));
      const byPage = new Map<number, Array<{ id: string; label: string; text: string }>>();
      const anchors = Array.from(stage.querySelectorAll<HTMLElement>('[data-ooxml-note-ref="footnote"]'));
      const seenFn = new Set<string>();
      let fnSeq = 0;
      for (const a of anchors) {
        const id = a.getAttribute("data-ooxml-note-id") ?? "";
        if (!id || seenFn.has(id)) continue;
        seenFn.add(id);
        fnSeq += 1;
        const aTop = Math.round((a.getBoundingClientRect().top - stageRect.top) / scale);
        const targetFooter = footers.find((f) => f.top >= aTop) ?? footers[footers.length - 1];
        const list = byPage.get(targetFooter.pageIdx) ?? [];
        const label = formatNoteOrdinal(fnSeq, noteSettings.footnoteFormat, noteSettings.footnoteStartAt);
        list.push({ id, label, text: fnTextMap.get(id) ?? `脚注 ${label}` });
        byPage.set(targetFooter.pageIdx, list);
      }
      const boxes: Array<{
        key: string;
        kind: NoteKind;
        left: number;
        anchorY: number;
        anchorEdge: "bottom" | "top";
        width: number;
        items: Array<{ id: string; label: string; text: string }>;
      }> = [];
      const lastPageIdx = footers.length - 1;
      for (const [pageIdx, items] of byPage.entries()) {
        const f = footers[pageIdx];
        if (!f || items.length === 0) continue;
        const placeBeneathText =
          noteSettings.footnotePosition === "beneathText"
          && pageIdx === lastPageIdx
          && lastContentBottom !== null
          && lastContentBottom + spacing.footnote + items.length * 24 < f.top - 8;
        boxes.push({
          key: `fn-page-${pageIdx}`,
          kind: "footnote",
          left: f.left,
          anchorY: placeBeneathText
            ? lastContentBottom! + spacing.footnote
            : f.top - spacing.footnote,
          anchorEdge: placeBeneathText ? "top" : "bottom",
          width: f.width,
          items,
        });
      }
      const enAnchors = Array.from(stage.querySelectorAll<HTMLElement>('[data-ooxml-note-ref="endnote"]'));
      const enTextMap = new Map(liveNotes.endnote.map((n) => [n.id, n.text]));
      const enIds = Array.from(
        new Set([
          ...enAnchors.map((a) => a.getAttribute("data-ooxml-note-id") ?? "").filter(Boolean),
          ...liveNotes.endnote.map((n) => n.id),
        ]),
      ).sort((a, b) => Number(a) - Number(b));
      if (enIds.length > 0) {
        let targetPageIdx = lastPageIdx;
        if (noteSettings.endnotePosition === "sectionEnd" && enAnchors.length > 0) {
          let maxRefPage = 0;
          for (const a of enAnchors) {
            const aTop = Math.round((a.getBoundingClientRect().top - stageRect.top) / scale);
            const f = footers.find((ft) => ft.top >= aTop) ?? footers[lastPageIdx];
            if (f.pageIdx > maxRefPage) maxRefPage = f.pageIdx;
          }
          targetPageIdx = maxRefPage;
        }
        const targetFooter = footers[targetPageIdx] ?? footers[lastPageIdx];
        const targetPageFnCount = byPage.get(targetPageIdx)?.length ?? 0;
        const estEndnoteH = enIds.length * 22 + 26;
        const fnOffset = targetPageFnCount > 0 ? targetPageFnCount * 22 + 24 : 0;
        // 尾注位置：
        // - pageBottom：固定沉在末页底端（脚注上方）
        // - sectionEnd：落在最后一个尾注引用所在节末页（若为末页且有空间则跟在正文后，否则贴该页底端）
        // - documentEnd（默认）：紧跟文章最后一段正文下方；若最后一页正文已满则安全落在页底脚注上方
        const canSitAfterContent =
          noteSettings.endnotePosition !== "pageBottom"
          && targetPageIdx === lastPageIdx
          && lastContentBottom !== null
          && lastContentBottom + spacing.endnote + estEndnoteH < targetFooter.top - (targetPageFnCount > 0 ? fnOffset : 8);
        boxes.push({
          key: "en-doc-end",
          kind: "endnote",
          left: targetFooter.left,
          anchorY: canSitAfterContent
            ? lastContentBottom! + spacing.endnote
            : targetFooter.top - spacing.endnote - fnOffset,
          anchorEdge: canSitAfterContent ? "top" : "bottom",
          width: targetFooter.width,
          items: enIds.map((id, idx) => {
            const label = formatNoteOrdinal(idx + 1, noteSettings.endnoteFormat, noteSettings.endnoteStartAt);
            return { id, label, text: enTextMap.get(id) ?? `尾注 ${label}` };
          }),
        });
      }
      setLiveNoteBoxes(boxes);
    };
    let rafId = window.requestAnimationFrame(compute);
    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(compute);
    };
    window.addEventListener("resize", schedule);
    const ed = editorInstanceRef.current;
    ed?.on("update", schedule);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", schedule);
      ed?.off("update", schedule);
    };
  }, [liveNotes, editFormat, zoom, loadSeq, noteSettings]);

  const focusInlineNoteOnPage = useCallback((kind: NoteKind, id: string, initialText?: string) => {
    const existing = liveNotes[kind].find((n) => n.id === id);
    const draft = initialText !== undefined ? initialText : (existing?.text ?? "");
    setInlineNoteEdit({ kind, id, draft });
    window.requestAnimationFrame(() => {
      const target = zoomStageRef.current?.querySelector<HTMLElement>(`.ed-live-note-box.is-${kind}`);
      target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, [liveNotes]);

  const handleInsertNote = useCallback((kind: NoteKind) => {
    const ed = editorInstanceRef.current;
    if (!ed) return;
    let maxId = 0;
    let existingCount = 0;
    ed.state.doc.descendants((node) => {
      if (node.type.name === "noteRef" && node.attrs?.kind === kind) {
        existingCount += 1;
        const n = Number.parseInt(String(node.attrs.id ?? ""), 10);
        if (Number.isFinite(n)) maxId = Math.max(maxId, n);
      }
      return true;
    });
    const nextId = String(maxId + 1);
    const fmt = kind === "footnote" ? noteSettings.footnoteFormat : noteSettings.endnoteFormat;
    const startAt = kind === "footnote" ? noteSettings.footnoteStartAt : noteSettings.endnoteStartAt;
    const displayLabel = formatNoteOrdinal(existingCount + 1, fmt, startAt);
    if (ed.schema.nodes.noteRef) {
      ed.chain().focus().insertContent({
        type: "noteRef",
        attrs: { kind, id: nextId, label: displayLabel },
      }).run();
      const defaultText = kind === "footnote" ? `脚注 ${displayLabel}` : `尾注 ${displayLabel}`;
      if (openPath) {
        recordDocxV2NoteOverride(openPath, kind, {
          upsert: [{ id: nextId, text: defaultText }],
        });
        edStore.setTabState(openPath, "dirty");
      }
      setLiveNotes((prev) => ({
        ...prev,
        [kind]: [...prev[kind].filter((n) => n.id !== nextId), { id: nextId, text: defaultText }],
      }));
      emitBinderEvent("binder:notes-updated");
      setInlineNoteEdit({ kind, id: nextId, draft: defaultText });
      window.requestAnimationFrame(() => {
        const target = zoomStageRef.current?.querySelector<HTMLElement>(`.ed-live-note-box.is-${kind}`);
        target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }, [noteSettings, openPath]);

  const handleNavigateNote = useCallback((kind: NoteKind, dir: "next" | "prev") => {
    const ed = editorInstanceRef.current;
    if (!ed) return;
    const hits: Array<{ pos: number; id: string }> = [];
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "noteRef" && node.attrs?.kind === kind) {
        hits.push({ pos, id: String(node.attrs.id ?? "") });
      }
      return true;
    });
    if (hits.length === 0) return;
    const curPos = ed.state.selection.from;
    let target = hits[0];
    if (dir === "next") {
      target = hits.find((h) => h.pos > curPos) ?? hits[0];
    } else {
      const prevHits = hits.filter((h) => h.pos < curPos);
      target = prevHits.length > 0 ? prevHits[prevHits.length - 1] : hits[hits.length - 1];
    }
    try {
      const tr = ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, target.pos)).scrollIntoView();
      ed.view.dispatch(tr);
      ed.view.focus();
    } catch {
      ed.chain().focus().setTextSelection(target.pos).run();
    }
    const anchorEl = zoomStageRef.current?.querySelector<HTMLElement>(
      `[data-ooxml-note-ref="${kind}"][data-ooxml-note-id="${target.id}"]`,
    );
    anchorEl?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  const handleShowNotesArea = useCallback(() => {
    if (inlineNoteEdit) {
      setInlineNoteEdit(null);
      editorInstanceRef.current?.commands.focus();
      return;
    }
    const firstFn = liveNoteBoxes.find((b) => b.kind === "footnote")?.items[0];
    const firstEn = liveNoteBoxes.find((b) => b.kind === "endnote")?.items[0];
    if (firstFn) {
      focusInlineNoteOnPage("footnote", firstFn.id, firstFn.text);
      return;
    }
    if (firstEn) {
      focusInlineNoteOnPage("endnote", firstEn.id, firstEn.text);
      return;
    }
  }, [inlineNoteEdit, liveNoteBoxes, focusInlineNoteOnPage]);

  const handleJumpToNoteAnchor = useCallback((kind: NoteKind, id: string) => {
    const ed = editorInstanceRef.current;
    if (!ed) return;
    let targetPos: number | null = null;
    ed.state.doc.descendants((node, pos) => {
      if (targetPos !== null) return false;
      if (node.type.name === "noteRef" && node.attrs?.kind === kind && String(node.attrs?.id ?? "") === id) {
        targetPos = pos;
        return false;
      }
      return true;
    });
    setInlineNoteEdit(null);
    if (targetPos !== null) {
      try {
        const tr = ed.state.tr.setSelection(NodeSelection.create(ed.state.doc, targetPos)).scrollIntoView();
        ed.view.dispatch(tr);
        ed.view.focus();
      } catch {
        ed.chain().focus().setTextSelection(targetPos).run();
      }
    }
    const anchorEl = zoomStageRef.current?.querySelector<HTMLElement>(
      `[data-ooxml-note-ref="${kind}"][data-ooxml-note-id="${id}"]`,
    );
    anchorEl?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  const handleApplyNoteSettings = useCallback((next: NoteSettings) => {
    setNoteSettings(next);
    if (openPath) {
      edViewPrefsStore.patchPrefs(openPath, { noteSettings: next });
      edStore.setTabState(openPath, "dirty");
    }
    const ed = editorInstanceRef.current;
    if (!ed) return;
    const updates: Array<{ pos: number; attrs: Record<string, unknown> }> = [];
    let fnSeq = 0;
    let enSeq = 0;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === "noteRef") {
        const k: NoteKind = node.attrs?.kind === "endnote" ? "endnote" : "footnote";
        const seq = k === "footnote" ? ++fnSeq : ++enSeq;
        const fmt = k === "footnote" ? next.footnoteFormat : next.endnoteFormat;
        const startAt = k === "footnote" ? next.footnoteStartAt : next.endnoteStartAt;
        const newLabel = formatNoteOrdinal(seq, fmt, startAt);
        if (node.attrs.label !== newLabel) {
          updates.push({ pos, attrs: { ...node.attrs, label: newLabel } });
        }
      }
      return true;
    });
    if (updates.length > 0) {
      const tr = ed.state.tr;
      for (const u of updates) {
        tr.setNodeMarkup(u.pos, undefined, u.attrs);
      }
      ed.view.dispatch(tr);
    }
  }, []);

  const handleConvertNotes = useCallback((action: NoteConvertAction) => {
    const ed = editorInstanceRef.current;
    if (!ed) return;
    const fnTextMap = new Map(liveNotes.footnote.map((n) => [n.id, n.text]));
    const enTextMap = new Map(liveNotes.endnote.map((n) => [n.id, n.text]));

    const nextFnList: NoteInfo[] = [];
    const nextEnList: NoteInfo[] = [];
    const oldFnIds = liveNotes.footnote.map((n) => n.id);
    const oldEnIds = liveNotes.endnote.map((n) => n.id);

    const tr = ed.state.tr;
    let fnSeq = 0;
    let enSeq = 0;
    let changed = false;

    ed.state.doc.descendants((node, pos) => {
      if (node.type.name !== "noteRef") return true;
      const oldKind: NoteKind = node.attrs?.kind === "endnote" ? "endnote" : "footnote";
      const oldId = String(node.attrs?.id ?? "");
      const oldText = oldKind === "footnote"
        ? (fnTextMap.get(oldId) ?? `脚注 ${oldId}`)
        : (enTextMap.get(oldId) ?? `尾注 ${oldId}`);

      let newKind: NoteKind = oldKind;
      if (action === "footnotesToEndnotes" && oldKind === "footnote") newKind = "endnote";
      else if (action === "endnotesToFootnotes" && oldKind === "endnote") newKind = "footnote";
      else if (action === "swapAll") newKind = oldKind === "footnote" ? "endnote" : "footnote";

      const seq = newKind === "footnote" ? ++fnSeq : ++enSeq;
      const newId = String(seq);
      const fmt = newKind === "footnote" ? noteSettings.footnoteFormat : noteSettings.endnoteFormat;
      const startAt = newKind === "footnote" ? noteSettings.footnoteStartAt : noteSettings.endnoteStartAt;
      const newLabel = formatNoteOrdinal(seq, fmt, startAt);

      if (newKind === "footnote") nextFnList.push({ id: newId, text: oldText });
      else nextEnList.push({ id: newId, text: oldText });

      tr.setNodeMarkup(pos, undefined, { ...node.attrs, kind: newKind, id: newId, label: newLabel });
      changed = true;
      return true;
    });

    if (changed) {
      ed.view.dispatch(tr);
      setLiveNotes({ footnote: nextFnList, endnote: nextEnList });
      if (openPath) {
        recordDocxV2NoteOverride(openPath, "footnote", {
          deleteIds: oldFnIds,
          upsert: nextFnList,
        });
        recordDocxV2NoteOverride(openPath, "endnote", {
          deleteIds: oldEnIds,
          upsert: nextEnList,
        });
        edStore.setTabState(openPath, "dirty");
      }
      setInlineNoteEdit(null);
      emitBinderEvent("binder:notes-updated");
    }
  }, [liveNotes, noteSettings, openPath]);

  useEffect(() => {
    if (editFormat !== "html" || paperPrefs?.pageLayoutMode !== "multi") {
      setMultiPageData(null);
      return;
    }
    const capture = () => {
      const stage = zoomStageRef.current;
      if (!stage) return;
      const sanitizedHtml = stage.innerHTML.replace(/\scontenteditable="true"/gi, "");
      const backdrops = Array.from(stage.querySelectorAll<HTMLElement>(".rm-page-backdrop"));
      if (backdrops.length === 0) {
        const pm = stage.querySelector<HTMLElement>(".ProseMirror");
        const w = pm?.offsetWidth || 794;
        const h = Math.max(pm?.offsetHeight || 1123, 600);
        setMultiPageData({
          html: sanitizedHtml,
          pages: [{ index: 0, top: 0, height: h, width: w }],
        });
        return;
      }
      const pages = backdrops.map((el, idx) => ({
        index: idx,
        top: el.offsetTop,
        height: el.offsetHeight || 1123,
        width: el.offsetWidth || 794,
      }));
      setMultiPageData({ html: sanitizedHtml, pages });
    };
    const raf = window.requestAnimationFrame(capture);
    const settleTimer = window.setTimeout(() => {
      window.requestAnimationFrame(capture);
    }, 140);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
    };
  }, [editFormat, openPath, paperPrefs?.pageLayoutMode, loadSeq, pageSetup, paperPrefs?.pageBorder, paperPrefs?.textDirection, paperPrefs?.lineNumbers, paperPrefs?.darkPage]);

  const prevTextDirRef = useRef<string>(normalizeTextDirection(paperPrefs?.textDirection));

  /**
   * @GOV
   * codes:    BR-ED-DATA-012-EFFECT-ED-ED-EDIT-121
   * type:     EFFECT
   * chain:    ED-EDIT
   * rules:    BR-ED-DATA-012
   * boundary: in=LoadedDocumentViewState | out=FixedZoomAndRestoredReadingPosition
   */
  const persistScrollTop = (path: string, scrollTop: number) => {
    scrollMemo.set(path, scrollTop);
    edViewPrefsStore.setScrollTop(path, scrollTop);
  };

  const flushScrollTop = (path: string, scrollTop: number) => {
    if (scrollSaveTimerRef.current !== null) {
      clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
    }
    persistScrollTop(path, scrollTop);
  };

  const finishViewRestore = (path: string, seq: number, restoreScroll: boolean, jumpLine: number | null) => {
    const key = `${path}\u0000${seq}`;
    if (completedViewRestoreRef.current === key) return;
    completedViewRestoreRef.current = key;
    pendingViewRestoreRef.current = null;
    if (jumpLine === null && !restoreScroll) return;
    const savedTop = jumpLine === null
      ? edViewPrefsStore.getPrefs(path).scrollTop ?? scrollMemo.get(path)
      : undefined;
    if (jumpLine === null && savedTop === undefined) return;
    requestAnimationFrame(() => {
      if (!paperRef.current || lastPathRef.current !== path || edStore.getSnapshot().loadSeq !== seq) return;
      if (jumpLine !== null && editor) {
        jumpToLine(editor, jumpLine);
      } else {
        paperRef.current.scrollTop = (savedTop ?? 0) + ribbonOverlayHeightRef.current;
        paperScrollTopRef.current = paperRef.current.scrollTop;
      }
    });
  };

  const completeViewRestore = (path: string, seq: number) => {
    const pending = pendingViewRestoreRef.current;
    if (!pending || pending.path !== path || pending.loadSeq !== seq) return;
    if (lastPathRef.current !== path || edStore.getSnapshot().loadSeq !== seq) return;
    const activeSession = edStore.getSnapshot().sessions[path];
    if (activeSession?.editFormat === "html" && pendingPaginationLoadSeqRef.current === seq) return;
    const prefs = edViewPrefsStore.getPrefs(path);
    if (!prefs.fitInitialized) {
      const paper = paperRef.current;
      if (!paper) return;
      const paperStyle = window.getComputedStyle(paper);
      const availableWidth = paper.clientWidth
        - Number.parseFloat(paperStyle.paddingLeft || "0")
        - Number.parseFloat(paperStyle.paddingRight || "0");
      if (!(availableWidth > 0)) return;
      const session = edStore.getSnapshot().sessions[path];
      if (session?.editFormat === "html") {
        const pageSetup = session.pageSetup;
        const geometry = pageSetup
          ? pageSetupToGeometry(pageSetup)
          : getPageGeometry(prefs.paper, prefs.orientation, prefs.marginPreset);
        const activeSection = pageSetup?.layout?.sections.find(section => section.id === activeSectionId)
          ?? pageSetup?.layout?.sections[0];
        const pageWidth = activeSection ? activeSection.pageWidth / 15 : geometry.width;
        if (!Number.isFinite(pageWidth) || pageWidth <= 0) return;
        const initialZoom = Math.max(ZOOM.min, Math.min(ZOOM.max, Math.round((availableWidth / pageWidth) * 100) / 100));
        edViewPrefsStore.setZoom(path, initialZoom);
        requestAnimationFrame(() => requestAnimationFrame(() => finishViewRestore(path, seq, pending.restoreScroll, pending.jumpLine)));
        return;
      }
      edViewPrefsStore.setContentWidth(path, Math.max(480, Math.min(1200, Math.round(availableWidth))));
    }
    if (pending.jumpLine !== null) {
      pendingViewRestoreRef.current = null;
      if (editor) requestAnimationFrame(() => {
        if (lastPathRef.current === path && edStore.getSnapshot().loadSeq === seq) jumpToLine(editor, pending.jumpLine!);
      });
      return;
    }
    finishViewRestore(path, seq, pending.restoreScroll, pending.jumpLine);
  };

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper || !openPath) return;
    const retry = () => {
      const pending = pendingViewRestoreRef.current;
      if (pending) completeViewRestore(pending.path, pending.loadSeq);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(retry);
    observer?.observe(paper);
    const raf = requestAnimationFrame(retry);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [openPath, loadSeq]);

  useLayoutEffect(() => {
    const host = zoomHostRef.current;
    const stage = zoomStageRef.current;
    if (!host || !stage) return;
    const resize = () => {
      const rect = stage.getBoundingClientRect();
      host.style.width = `${rect.width}px`;
      host.style.height = `${rect.height}px`;
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [editFormat, openPath, zoom, paperPrefs?.textDirection, paperPrefs?.pageLayoutMode]);

  // 必须声明在 zoomHostRef 尺寸同步 useLayoutEffect 之后，确保读取缩放后的真实 scrollWidth/scrollHeight。
  useViewportCenterZoom({
    scrollRef: paperRef,
    scale: zoom,
    policy: "horizontal-recenter",
    topInset: ribbonOverlayHeight,
    enabled: Boolean(openPath) && !layoutError && loadSeq > 0 && settledLoadSeq === loadSeq && !sourceView,
    resetKey: openPath,
    onScrollAdjusted: (_left, top) => {
      paperScrollTopRef.current = top;
    },
  });

  useEffect(() => {
    const flush = () => {
      const currentPath = edStore.getSnapshot().openPath;
      const currentTop = paperRef.current?.scrollTop;
      if (currentPath && currentTop !== undefined) {
        flushScrollTop(currentPath, Math.max(0, currentTop - ribbonOverlayHeightRef.current));
      }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
    };
  }, []);

  const prefixBefore = (view: EditorView, pos: number) =>
    view.state.doc.textBetween(Math.max(0, pos - 400), pos, " ");

  const anchorContext = (blockId: string, start: number, end: number) => {
    const block = getActiveBlockSnapshotById(blockId);
    if (!block) return null;
    return {
      before: block.text.slice(Math.max(0, start - ASSIST_ANCHOR_CONTEXT_CHARS), start),
      after: block.text.slice(end, Math.min(block.text.length, end + ASSIST_ANCHOR_CONTEXT_CHARS)),
    };
  };

  const isAssistTargetCurrent = (target: AssistTarget | null): target is AssistTarget => {
    if (!target) return false;
    const snap = edStore.getSnapshot();
    if (snap.openPath !== target.docPath || snap.loadSeq !== target.loadSeq) return false;
    if (locateBlock(target.blockId, { start: target.start, end: target.end }) !== "located") return false;
    const block = getActiveBlockSnapshotById(target.blockId);
    if (!block) return false;
    if (block.text.slice(Math.max(0, target.start - target.before.length), target.start) !== target.before) return false;
    if (block.text.slice(target.end, target.end + target.after.length) !== target.after) return false;
    if (!target.text) return true;
    return block.text.slice(target.start, target.end) === target.text;
  };

  const finishCurrentAssist = (event: AssistFinishEvent) => {
    const snap = assistStore.getSnapshot();
    if (snap.kind !== "none" && snap.requestId) void finishAssist(snap.requestId, event);
    assistStore.close();
  };

  const finishAssistId = (requestId: string, event: AssistFinishEvent) => {
    void finishAssist(requestId, event);
  };

  /**
   * @GOV
   * codes:    BR-AG-STATE-003-RB-AG-AG-ASSIST-007
   * type:     RB
   * chain:    AG-ASSIST
   * rules:    BR-AG-STATE-003
   * term_ref: TERM-AG-003, TERM-AG-004
   * boundary: in=AssistTargetPointerOrSelectionChange | consumer=BR-AG-STATE-003
   *           | out=finishAssist(dismissOrAnchorLostAndAssistStoreClosed)
   *           | does_not=show_or_apply_stale_assist_candidate
   */
  const isAssistFloatingTarget = (target: EventTarget | null): boolean => {
    const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    return Boolean(element?.closest(".assist-pop, .assist-ac"));
  };

  const isEditorSelectionOnAssistTarget = (target: AssistTarget): boolean => {
    if (target.mode === "cursor") {
      const cursor = getCursorRef();
      return Boolean(cursor && cursor.blockId === target.blockId && cursor.offset === target.start && target.start === target.end);
    }
    const selection = getSelectionRef();
    return Boolean(selection && selection.blockId === target.blockId && selection.start === target.start && selection.end === target.end);
  };

  const finishAssistIfInteractionTargetChanged = () => {
    const snap = assistStore.getSnapshot();
    if (snap.kind === "none") return;
    const target = snap.target;
    if (!isAssistTargetCurrent(target)) {
      finishCurrentAssist("anchor_lost");
      return;
    }
    if (!isEditorSelectionOnAssistTarget(target)) finishCurrentAssist("dismiss");
  };

  const isAssistKeyboardScope = (event: KeyboardEvent) => {
    const host = hostRef.current;
    if (!host) return false;
    const target = event.target instanceof Node ? event.target : null;
    const active = document.activeElement;
    return Boolean((target && host.contains(target)) || (active && host.contains(active)));
  };

  const assistBoundaryRect = (view: EditorView, hostRect: AssistRect): AssistRect => {
    const viewportRect = toAssistRect(paperRef.current?.getBoundingClientRect() ?? hostRef.current?.getBoundingClientRect() ?? view.dom.getBoundingClientRect());
    return intersectAssistRects(viewportRect, hostRect) ?? hostRect;
  };

  const domRangeRect = (view: EditorView, from: number, to: number): AssistRect | null => {
    try {
      const range = document.createRange();
      const start = view.domAtPos(from);
      const end = view.domAtPos(to);
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      const rect = range.getBoundingClientRect();
      range.detach();
      if (rect.width > 0 || rect.height > 0) return toAssistRect(rect);
    } catch {
      // DOM Range can fail at widget boundaries; callers fall back to ProseMirror coords.
    }
    return null;
  };

  const caretRect = (view: EditorView, pos: number): AssistRect => domRangeRect(view, pos, pos) ?? toAssistRect(view.coordsAtPos(pos));

  const selectionVisualRect = (view: EditorView, from: number, to: number): AssistRect => {
    if (from >= to) return caretRect(view, from);
    const rect = domRangeRect(view, from, to);
    if (rect) return rect;
    return unionAssistRects(caretRect(view, from), caretRect(view, to));
  };

  const assistAnchor = (view: EditorView, targetRect: AssistRect, kind: AssistOverlayKind) => {
    const host = hostRef.current;
    if (!host) return null;
    const hostRect = toAssistRect(host.getBoundingClientRect());
    return computeAssistPlacement({
      kind,
      anchorRect: targetRect,
      boundaryRect: assistBoundaryRect(view, hostRect),
      hostRect,
      floatingSize: ASSIST_FLOATING_SIZE[kind],
    });
  };

  const charOffsetToBlockContentPos = (block: PMNode, offset: number): number => {
    let remaining = Math.max(0, offset);
    let pos = 0;
    let done = false;
    block.content.forEach((child) => {
      if (done) return;
      const len = child.isText ? (child.text?.length ?? 0) : child.isLeaf ? 1 : 0;
      if (remaining <= len) {
        pos += child.isText ? remaining : remaining > 0 ? child.nodeSize : 0;
        done = true;
        return;
      }
      remaining -= len;
      pos += child.nodeSize;
    });
    return pos;
  };

  const assistTargetRange = (view: EditorView, target: AssistTarget): { from: number; to: number } | null => {
    let hit: { node: PMNode; pos: number } | null = null;
    view.state.doc.descendants((node, pos) => {
      if (node.attrs.blockId === target.blockId) {
        hit = { node, pos };
        return false;
      }
      return true;
    });
    const found = hit as { node: PMNode; pos: number } | null;
    if (!found) return null;
    // 审计修复（2026-07-25 · A+D）：容器块不支持字符偏移计算
    if (isContainerBlock(found.node as unknown as { type: { name: string } })) return null;
    const from = found.pos + 1 + charOffsetToBlockContentPos(found.node, target.start);
    const to = found.pos + 1 + charOffsetToBlockContentPos(found.node, target.end);
    return { from, to };
  };

  const assistVisualRectForTarget = (view: EditorView, target: AssistTarget): AssistRect | null => {
    const range = assistTargetRange(view, target);
    if (!range) return null;
    return target.mode === "selection" ? selectionVisualRect(view, range.from, range.to) : caretRect(view, range.from);
  };

  const repositionCurrentAssist = (view: EditorView) => {
    const snap = assistStore.getSnapshot();
    if (snap.kind === "none" || !snap.target || !snap.requestId) return;
    if (!isAssistTargetCurrent(snap.target)) {
      finishCurrentAssist("anchor_lost");
      return;
    }
    const visualRect = assistVisualRectForTarget(view, snap.target);
    const nextAnchor = visualRect ? assistAnchor(view, visualRect, snap.kind) : null;
    if (!nextAnchor) {
      finishCurrentAssist("dismiss");
      return;
    }
    assistStore.setAnchor(snap.requestId, nextAnchor);
  };

  const openInlineAssist = (view: EditorView): boolean => {
    const { from, to, empty } = view.state.selection;
    const docCtx = edStore.getSnapshot();
    if (!docCtx.openPath) return true;
    const visualRect = empty ? caretRect(view, from) : selectionVisualRect(view, from, to);
    const anchor = assistAnchor(view, visualRect, "inline");
    if (!anchor) return true;
    if (empty) {
      const cursor = getCursorRef();
      if (!cursor) return true;
      const ctx = anchorContext(cursor.blockId, cursor.offset, cursor.offset);
      if (!ctx) return true;
      if (!assistStore.claimTrigger("inline")) return true;
      const current = assistStore.getSnapshot();
      if (current.kind !== "none" && current.requestId) finishAssistId(current.requestId, "dismiss");
      assistStore.openInline(anchor, "", {
        docPath: docCtx.openPath,
        loadSeq: docCtx.loadSeq,
        blockId: cursor.blockId,
        start: cursor.offset,
        end: cursor.offset,
        text: "",
        prefix: prefixBefore(view, from),
        before: ctx.before,
        after: ctx.after,
        mode: "cursor",
      });
      return true;
    }
    const ref = getSelectionRef();
    if (!ref) return true;
    const selectedText = view.state.doc.textBetween(from, to, "\n", "￼");
    if (!selectedText) return true;
    const ctx = anchorContext(ref.blockId, ref.start, ref.end);
    if (!ctx) return true;
    if (!assistStore.claimTrigger("inline")) return true;
    const current = assistStore.getSnapshot();
    if (current.kind !== "none" && current.requestId) finishAssistId(current.requestId, "dismiss");
    assistStore.openInline(anchor, selectedText, {
      docPath: docCtx.openPath,
      loadSeq: docCtx.loadSeq,
      blockId: ref.blockId,
      start: ref.start,
      end: ref.end,
      text: selectedText,
      prefix: prefixBefore(view, from),
      before: ctx.before,
      after: ctx.after,
      mode: "selection",
    });
    return true;
  };

  /**
   * @GOV
   * codes:    BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-003
   * type:     EFFECT
   * chain:    AG-ASSIST
   * rules:    BR-AG-STATE-003
   * term_ref: TERM-AG-004
   * boundary: in=EditorCursorTriggerAndAssistResponse | consumer=BR-AG-STATE-003
   *           | out=assistStore(threeCandidatesOrInternalFailureReason)
   *           | does_not=collapse_backend_failure_reason_into_reasonless_empty_state
   */
  const openAutocompleteAssist = (view: EditorView): boolean => {
    const { to } = view.state.selection;
    const docCtx = edStore.getSnapshot();
    if (!docCtx.openPath) return true;
    const cursor = getCursorRef();
    if (!cursor) return true;
    const anchor = assistAnchor(view, caretRect(view, to), "autocomplete");
    if (!anchor) return true;
    const prefix = prefixBefore(view, to);
    const ctx = anchorContext(cursor.blockId, cursor.offset, cursor.offset);
    if (!ctx) return true;
    if (!assistStore.claimTrigger("autocomplete")) return true;
    const current = assistStore.getSnapshot();
    if (current.kind !== "none" && current.requestId) finishAssistId(current.requestId, "dismiss");
    const target: AssistTarget = {
      docPath: docCtx.openPath,
      loadSeq: docCtx.loadSeq,
      blockId: cursor.blockId,
      start: cursor.offset,
      end: cursor.offset,
      text: "",
      prefix,
      before: ctx.before,
      after: ctx.after,
      mode: "cursor",
    };
    const requestId = assistStore.openAutocomplete(anchor, target);
    // 模型参数按 autocomplete 能力偏好解析（BR-AG-DATA-007：跟随全局或显式指定）。
    try {
      const autocompleteModel = modelStore.resolveFor("autocomplete");
      void requestAssist({
        requestId,
        kind: "autocomplete",
        docPath: docCtx.openPath,
        loadSeq: docCtx.loadSeq,
        blockId: target.blockId,
        start: target.start,
        end: target.end,
        prefix,
        before: target.before,
        after: target.after,
        provider: autocompleteModel.provider,
        model: autocompleteModel.model,
      }).then((result) => {
        const suggestions = result.candidates.length ? result.candidates : result.candidate ? [result.candidate] : [];
        if (!assistStore.isCurrent(requestId, "autocomplete")) {
          if (suggestions.length) finishAssistId(requestId, "dismiss");
          return;
        }
        const snap = assistStore.getSnapshot();
        if (!isAssistTargetCurrent(snap.target)) {
          finishAssistId(requestId, "anchor_lost");
          assistStore.close();
          return;
        }
        if (suggestions.length === 3) {
          assistStore.setSuggestions(requestId, suggestions);
        } else {
          const reason = result.failureReason ?? (suggestions.length > 0 ? "candidate_count_mismatch" : "unknown");
          assistStore.setAutocompleteFailure(requestId, reason);
        }
      }).catch(() => {
        if (!assistStore.isCurrent(requestId, "autocomplete")) return;
        finishAssistId(requestId, "dismiss");
        assistStore.setAutocompleteFailure(requestId, "unknown");
      });
    } catch {
      finishAssistId(requestId, "dismiss");
      assistStore.setAutocompleteFailure(requestId, "unknown");
      return true;
    }
    return true;
  };

  const editor = useEditor({
    extensions: buildEditorExtensions(),
    content: SEED_CONTENT,
    onUpdate: ({ editor: activeEditor, transaction, appendedTransactions }) => {
      if (transaction?.getMeta("edSystemAnnotation") === true) return;
      // 纵深防御：若本次 dispatch 的正文变化只来自系统追加事务（如 BlockId 回填），不得当成用户编辑。
      if (
        transaction?.docChanged === false
        && appendedTransactions?.length
        && appendedTransactions.every((tr) => tr.getMeta("edSystemAnnotation") === true)
      ) return;
      const ed = edStore.getSnapshot();
      // 纵深防御：非 rich_doc 会话即使仍有残余事务，也不得把 TipTap 序列化结果写入其会话（HOST-ROUTING-01）。
      if (!isRichDocSession(ed.editFormat, ed.openPath)) return;
      if (ed.openPath && ed.editFormat === "html") {
        const { doc, schema } = activeEditor.state;
        updateDocxV2PmDoc(ed.openPath, () => activeEditor.getJSON());
        edStore.updateEditorRevision(ed.openPath, () => getHTMLFromFragment(doc.content, schema));
      } else {
        if (ed.openPath) {
          edStore.updateContent(ed.openPath, serialize(activeEditor, ed.editFormat, ed.contentFormat, ed.openPath));
        }
        edStore.markDirty();
      }
      if (ed.openPath) scheduleEditorSessionSnapshotPersist(ed.openPath);
      if (assistStore.getSnapshot().kind !== "none") finishCurrentAssist("dismiss");
    },
    editorProps: {
      // 分页模式下，光标已完整可见时阻止冗余 scrollIntoView；真实越界仍由 ProseMirror 原生滚动。
      handleScrollToSelection: handlePaginatedScrollToSelection,
      scrollThreshold: 12,
      scrollMargin: 12,
      // 选区拖拽携带位置引用（PI-ED-10 #6，BR-ED-DATA-004/TERM-ED-005）：dragstart 时把 SelectionRef
      // （字符锚 + 文本 + 来源路径）写入自定义 MIME——拖入 AG 输入面成为位置引用；编辑器内拖动仍走
      // ProseMirror 原生移动（不阻止默认，返回 false）。
      handleDOMEvents: {
        pointerup: (view, event) => {
          schedulePointerActivatedInputScrollGuard(view, event);
          return false;
        },
        mouseup: (view, event) => {
          schedulePointerActivatedInputScrollGuard(view, event);
          return false;
        },
        blur: (view) => {
          clearPointerActivatedInputScrollGuard(view);
          // 选区失焦持久化（ED-SELECTION-PERSIST-01）：PM 的 handleDOMEvents 只取组件级 props，
          // 插件级被遮蔽，故在此桥接。注意：必须延迟到 PM handlers.blur（view.focused=false）之后
          // 再派发 persist 事务——否则 decorations 重算时 focused 仍 true，失焦分支不命中。
          setTimeout(() => persistSelectionOnBlur(view), 0);
          return false;
        },
        focus: (view) => {
          clearPersistedSelection(view);
          return false;
        },
        [PAGINATION_VIEWPORT_CORRECTION_EVENT]: (view, event) => {
          rebasePointerActivatedInputScrollGuard(view, event);
          return false;
        },
        dragstart: (view, _event) => {
          if (selectionContainsImage(view.state.doc, view.state.selection.from, view.state.selection.to)) {
            return false;
          }
          // 拖动锁定（ED-SELECTION-DRAG-01）：锁定当前非空选区为原选区，防原生拖选篡改 selection。
          lockDragSelection(view);
          // MIME 写入统一由 document 冒泡阶段后置回写（REF-REFERENCE-REPAIR-01 F1.3）：PM 内置
          // dragstart 会执行 clearData() 并只重写 text/html·text/plain，此处写入会被清除；此处仅
          // 暂存原选区引用（handleDOMEvents 先于 PM 内置 handler，selection 尚未被篡改）。
          dragStartSelectionRef = getSelectionRef();
          return false; // 不接管 dragstart 本身：编辑器内拖动仍由 PM 触发 drop，handleDrop 接管
        },
        dragend: (view) => {
          // 拖动结束释放锁（未 drop 的拖出场景同样在此解锁；lastNonEmpty 已保持锁定范围）。
          unlockDragSelection(view);
          dragStartSelectionRef = null;
          return false;
        },
        copy: copyEditorSelection,
        paste: (view, event) => {
          const dataTransfer = event.clipboardData;
          if (!dataTransfer) return false;
          const snap = edStore.getSnapshot();
          const isPlainTextPaste =
            snap.editFormat === "text" || (snap.editFormat === "markdown" && snap.contentFormat === "text");
          if (isPlainTextPaste) {
            event.preventDefault();
            const plain = dataTransfer.getData("text/plain") ?? "";
            if (plain) view.pasteText(plain);
            return true;
          }
          const imageFiles = clipboardImageFiles(dataTransfer);
          if (!imageFiles.length) {
            const html = dataTransfer.getData("text/html");
            if (isManagedImageClipboardHtml(html)) return false;
            const dataSources = clipboardImageDataSourcesFromHtml(html);
            if (dataSources.length) {
              event.preventDefault();
              const activeEditor = editorInstanceRef.current;
              const anchor = activeEditor ? imagePasteAnchorAtSelection(activeEditor) : null;
              if (!anchor) {
                setImageDropError("无法在当前光标位置建立图片插入锚点");
                return true;
              }
              void imageIngressRef.current(
                dataSources.map((source) => ({ kind: "data", ...source })),
                anchor,
              );
              return true;
            }
            if (/<img\b/i.test(html)) {
              event.preventDefault();
              setImageDropError("不能直接粘贴远程或未受控图片；请复制本地 PNG/JPEG 文件或图片像素");
              return true;
            }
            if (pasteFormulaClipboard(view, dataTransfer)) {
              event.preventDefault();
              return true;
            }
            if (snap.editFormat === "html") {
              const foreignMode = beginForeignPaste(html);
              if (foreignMode) {
                stashPastePayload({
                  html,
                  text: dataTransfer.getData("text/plain") ?? "",
                  mode: foreignMode,
                });
              }
            }
            return false;
          }
          event.preventDefault();
          const activeEditor = editorInstanceRef.current;
          const anchor = activeEditor ? imagePasteAnchorAtSelection(activeEditor) : null;
          if (!anchor) {
            setImageDropError("无法在当前光标位置建立图片插入锚点");
            return true;
          }
          void Promise.all(imageFiles.map(async (file, index): Promise<ImageIngressSource> => ({
            kind: "data",
            sourceName: clipboardImageName(file, index),
            sourceDataUrl: (await fileAsDataUrl(file)).replace(
              /^data:[^,]*,/i,
              `data:${clipboardImageMediaType(file)};base64,`,
            ),
          }))).then(
            (sources) => imageIngressRef.current(sources, anchor),
            (error) => setImageDropError(error instanceof Error ? error.message : "读取剪贴板图片失败"),
          );
          return true;
        },
      },
      transformPasted: (slice, view) => {
        const snap = edStore.getSnapshot();
        if (snap.editFormat === "markdown") {
          consumeForeignPaste();
          return sanitizeSliceForFormat(slice, snap.editFormat);
        }
        const mode = consumeForeignPaste();
        if (mode !== "merge") return slice;
        const marks = view.state.storedMarks ?? view.state.selection.$from.marks();
        const styleMark = caretStyleMark(marks, view.state.schema);
        const paraAttrs = caretParaFormat(view.state.selection.$from, view.state.schema);
        return new Slice(
          mergeFormattingFragment(slice.content, view.state.schema, styleMark, paraAttrs),
          slice.openStart,
          slice.openEnd,
        );
      },
      handlePaste: (view, event) => {
        if (!takeTextReroute()) return false;
        const plain = event.clipboardData?.getData("text/plain") ?? "";
        if (!plain) return false;
        view.pasteText(plain);
        return true;
      },
      // 选区拖动 drop（ED-SELECTION-DRAG-01）：接管 move 型选区拖动，删除 dragstart 锁定的原选区。
      handleDrop: (view, event, slice, move) => handleSelectionDragDrop(view, event, slice, move),
      handleKeyDown: (view, event) => {
        const mod = event.metaKey || event.ctrlKey;
        if (!mod) return false;
        const key = event.key.toLowerCase();
        const snap = edStore.getSnapshot();
        const isPlainTextKeys =
          snap.editFormat === "text" || (snap.editFormat === "markdown" && snap.contentFormat === "text");
        if (isPlainTextKeys && !event.altKey && (key === "b" || key === "i" || key === "u" || key === "e")) {
          // 纯文本 / 源码保护态屏蔽富文本快捷键，避免产生保存即丢的假格式。
          event.preventDefault();
          return true;
        }

        // ⌘K InlineAssist：有选区时替换选区；无选区时按光标插入。
      if (key === "k") {
        event.preventDefault();
        if (assistStore.getSnapshot().kind === "inline") {
          finishCurrentAssist("dismiss");
          return true;
        }
          return openInlineAssist(view);
        }
        // ⌘J Autocomplete：光标处续写补全——经 ag_request_assist（门禁前置 + 网关，SM-AG-03）取候选。
        if (key === "j") {
          event.preventDefault();
          return openAutocompleteAssist(view);
        }
        return false;
      },
    },
  });
  if (editor) guardSetOptionsDuringComposition(editor);
  editorInstanceRef.current = editor;

  // ── 未保存改动：块级基线比对 + 仅行内新增部分绿增高亮 + 聚焦跳转与可撤销单条还原 ──
  const savedBaselinesRef = useRef<Map<string, Map<string, string>>>(new Map());
  const [unsavedHighlightOn, setUnsavedHighlightOn] = useState(false);
  const [focusedUnsavedId, setFocusedUnsavedId] = useState<string | null>(null);
  const [unsavedSnapshot, setUnsavedSnapshot] = useState<{
    entries: DocUnsavedChangeEntry[];
    totalAddedChars: number;
  }>({ entries: [], totalAddedChars: 0 });
  const unsavedEntriesRef = useRef<DocUnsavedChangeEntry[]>([]);
  unsavedEntriesRef.current = unsavedSnapshot.entries;

  // 文档首次加载稳态或保存完成后刷新基线快照，并自动清零高亮
  useEffect(() => {
    if (!openPath || !editor || editor.isDestroyed) return;
    if (loadSeq <= 0 || settledLoadSeq !== loadSeq) return;
    if (tabState === "saved" || tabState === "normal") {
      savedBaselinesRef.current.set(openPath, collectSavedBlockBaseline(editor.state.doc));
      setUnsavedSnapshot({ entries: [], totalAddedChars: 0 });
      setUnsavedHighlightOn(false);
      setFocusedUnsavedId(null);
    } else if (!savedBaselinesRef.current.has(openPath)) {
      savedBaselinesRef.current.set(openPath, collectSavedBlockBaseline(editor.state.doc));
    }
  }, [openPath, editor, loadSeq, settledLoadSeq, tabState]);

  useEffect(() => {
    if (!openPath || !editor || editor.isDestroyed) return;
    const onDocSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path && detail.path !== openPath) return;
      if (editor.isDestroyed) return;
      savedBaselinesRef.current.set(openPath, collectSavedBlockBaseline(editor.state.doc));
      setUnsavedSnapshot({ entries: [], totalAddedChars: 0 });
      setUnsavedHighlightOn(false);
      setFocusedUnsavedId(null);
    };
    window.addEventListener("binder:doc-saved", onDocSaved);
    return () => window.removeEventListener("binder:doc-saved", onDocSaved);
  }, [openPath, editor]);

  // 文档编辑时防抖重算未保存改动，并在选区移动时自动跟踪光标所在改动项
  useEffect(() => {
    if (!openPath || !editor || editor.isDestroyed) {
      setUnsavedSnapshot({ entries: [], totalAddedChars: 0 });
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const recompute = () => {
      if (editor.isDestroyed) return;
      const baseline = savedBaselinesRef.current.get(openPath);
      if (!baseline) {
        setUnsavedSnapshot({ entries: [], totalAddedChars: 0 });
        return;
      }
      const next = computeDocUnsavedChanges(editor.state.doc, baseline);
      setUnsavedSnapshot(next);
      setFocusedUnsavedId((prev) =>
        prev && next.entries.some((e) => e.item.id === prev) ? prev : null,
      );
    };
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        recompute();
      }, 120);
    };
    const onSel = () => {
      if (editor.isDestroyed) return;
      const pos = editor.state.selection.from;
      const hit = unsavedEntriesRef.current.find((e) => pos >= e.blockPos && pos <= e.blockEndPos);
      if (hit) setFocusedUnsavedId(hit.item.id);
    };
    recompute();
    editor.on("update", schedule);
    editor.on("selectionUpdate", onSel);
    return () => {
      if (timer !== null) clearTimeout(timer);
      editor.off("update", schedule);
      editor.off("selectionUpdate", onSel);
    };
  }, [openPath, editor, loadSeq, settledLoadSeq, tabState]);

  // 将仅新增部分的行内绿增区间推送到 ProseMirror 独立装饰插件
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // 装载完成前不 dispatch 装饰事务：带已载入会话首次挂载/重挂载时，编辑器 doc 仍是 SEED，
    // 任何提前 dispatch 都可能触发插件回填并被误判为编辑，从而把 SEED 写回会话。
    if (!openPath || loadSeq <= 0 || settledLoadSeq !== loadSeq) return;
    const enabled = unsavedHighlightOn && unsavedSnapshot.entries.length > 0 && !sourceView;
    const ranges = enabled
      ? unsavedSnapshot.entries.flatMap((entry) =>
          entry.inlineRanges.map((r) => ({
            id: entry.item.id,
            from: r.from,
            to: r.to,
            focused: entry.item.id === focusedUnsavedId,
          })),
        )
      : [];
    applyUnsavedHighlights(editor.view, { enabled, ranges });
  }, [editor, openPath, loadSeq, settledLoadSeq, unsavedHighlightOn, unsavedSnapshot, focusedUnsavedId, sourceView]);

  const focusDocUnsavedEntry = (id: string) => {
    const entry = unsavedSnapshot.entries.find((e) => e.item.id === id);
    if (!entry || !editor || editor.isDestroyed) return;
    setFocusedUnsavedId(id);
    if (!unsavedHighlightOn) setUnsavedHighlightOn(true);
    const targetPos = entry.inlineRanges[0]?.from ?? Math.min(entry.blockPos + 1, Math.max(1, editor.state.doc.content.size));
    try {
      editor.chain().focus().setTextSelection(targetPos).scrollIntoView().run();
    } catch {
      // 忽略原子块选区异常
    }
  };

  const revertDocUnsavedEntry = (id?: string) => {
    const targetId = id ?? focusedUnsavedId;
    if (!targetId || !editor || editor.isDestroyed) return;
    const entry = unsavedSnapshot.entries.find((e) => e.item.id === targetId);
    if (!entry) return;
    const { doc, tr } = editor.state;
    const maxPos = doc.content.size;
    if (entry.blockPos < 0 || entry.blockEndPos > maxPos) return;
    if (entry.isNewBlock && doc.childCount > 1) {
      tr.delete(entry.blockPos, entry.blockEndPos);
    } else {
      const contentFrom = Math.min(entry.blockPos + 1, maxPos);
      const contentTo = Math.max(contentFrom, Math.min(entry.blockEndPos - 1, maxPos));
      tr.insertText(entry.beforeText, contentFrom, contentTo);
    }
    editor.view.dispatch(tr.scrollIntoView());
  };

  const docUnsavedController: UnsavedChangesController = {
    hasChanges: tabState === "dirty" || unsavedSnapshot.entries.length > 0,
    highlightEnabled: unsavedHighlightOn,
    onToggleHighlight: () => setUnsavedHighlightOn((v) => !v),
    items: unsavedSnapshot.entries.map((e) => e.item),
    focusedId: focusedUnsavedId,
    summaryText: `${unsavedSnapshot.entries.length} 处改动 · 新增 +${unsavedSnapshot.totalAddedChars} 字`,
    onFocusItem: focusDocUnsavedEntry,
    onStep: (delta) => {
      const list = unsavedSnapshot.entries;
      if (list.length === 0) return;
      const curIdx = focusedUnsavedId ? list.findIndex((e) => e.item.id === focusedUnsavedId) : -1;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : list.length - 1)
        : ((curIdx + delta) % list.length + list.length) % list.length;
      focusDocUnsavedEntry(list[nextIdx].item.id);
    },
    onRevertItem: revertDocUnsavedEntry,
    onSave: () => { void triggerActiveSave(); },
  };
  imageIngressRef.current = async (sources, anchor) => {
    const expected = edStore.getSnapshot();
    const expectedPath = expected.openPath;
    const expectedLoadSeq = expected.loadSeq;
    const expectedSession = expectedPath ? expected.sessions[expectedPath] : undefined;
    const activeEditor = editorInstanceRef.current;
    if (
      !activeEditor
      || !expectedPath
      || expected.editFormat !== "html"
      || expectedSession?.baseline === null
      || expectedSession?.baseline === undefined
    ) {
      setImageDropError("只有已载入的 BDocx 编辑会话可以插入本地图片");
      return;
    }
    setImageDropError(null);
    try {
      const imported = [];
      for (const source of sources) {
        imported.push(source.kind === "path"
          ? await importProjectImage(expectedPath, source.sourcePath, expectedSession.baseline)
          : await importProjectImageData(
            expectedPath,
            source.sourceName,
            source.sourceDataUrl,
            expectedSession.baseline,
          ));
      }
      const current = edStore.getSnapshot();
      if (
        current.openPath !== expectedPath
        || current.loadSeq !== expectedLoadSeq
        || current.editFormat !== "html"
        || editorInstanceRef.current !== activeEditor
      ) {
        setImageDropError("文档已切换，图片未插入；已导入的项目资源可供后续使用");
        return;
      }
      const currentSession = current.sessions[expectedPath];
      const applied = applyImageOperations(activeEditor, {
        base: {
          sessionVersion: currentSession?.sessionVersion ?? 0,
          contentHash: currentSession?.contentHash ?? "",
        },
        operations: imported.map((asset) => ({
          op: "insert_image" as const,
          ...anchor,
          assetId: asset.assetId,
          sourcePath: asset.sourcePath,
          sourceHash: asset.sourceHash,
          mediaRef: asset.mediaRef,
          displaySrc: asset.displaySrc,
        })),
      });
      if (!applied) setImageDropError("图片已导入项目，但插入文档失败，请重试");
    } catch (error) {
      const detail = error as { code?: string; message?: string };
      setImageDropError(detail.message ?? detail.code ?? "图片导入失败");
    }
  };

  // 注册编辑器实例供按需查询（PI-ED-10：getSelectionRef/getCursorRef/locateBlock 精确计算）。
  useEffect(() => {
    registerEditor(editor);
    return () => registerEditor(null);
  }, [editor]);

  // DiffCore P1：通过独立的 RichDocDiffAdapter 注册 rich_doc 宿主，并广播文档就绪信号。
  useEffect(() => {
    if (!editor) return;
    return registerDiffHostAdapter(createRichDocDiffAdapter(editor, () => visible));
  }, [editor, visible]);

  useEffect(() => {
    if (!editor || !visible || !openPath || loadSeq === 0) return;
    notifyDiffHostReady("rich_doc", openPath);
  }, [editor, visible, openPath, loadSeq, diffs]);

  // REF-REFERENCE-REPAIR-01 F1.3：document 冒泡阶段 dragstart 后置回写引用 MIME。PM 内置 dragstart
  // handler 注册在编辑器 DOM（冒泡阶段），document 冒泡监听在其之后执行；此时 PM 已完成
  // clearData() + 重写 text/html·text/plain，回写覆盖自定义 MIME 与 text/plain marker，使拖出编辑器
  // 到 AG 输入面仍能经 drag session store 形成 ReferenceToken。
  useEffect(() => {
    if (!editor) return;
    const onDocDragStart = (event: DragEvent) => {
      const ref = dragStartSelectionRef;
      if (!ref) return;
      const path = edStore.getSnapshot().openPath ?? "";
      if (!path || !event.dataTransfer) return;
      startReferenceDrag(event.dataTransfer, makeSelectionReference({ ...ref, path }));
      dragStartSelectionRef = null;
    };
    document.addEventListener("dragstart", onDocDragStart);
    return () => document.removeEventListener("dragstart", onDocDragStart);
  }, [editor]);

  // 光标激活周期只属于当前文档与当前分页几何。文档/格式/缩放切换必须显式清除；
  // 纯选区事务（键盘导航、程序化定位）结束旧周期，但保留同一 mouseup 尚待最终选区同步的待建周期。
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    clearPointerActivatedInputScrollGuard(view);
    const releaseOnSelectionOnlyTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged && transaction.selectionSet) {
        dropPointerActivatedInputScrollGuard(view);
      }
    };
    editor.on("transaction", releaseOnSelectionOnlyTransaction);
    return () => {
      editor.off("transaction", releaseOnSelectionOnlyTransaction);
      clearPointerActivatedInputScrollGuard(view);
    };
  }, [
    editor,
    openPath,
    loadSeq,
    editFormat,
    contentFormat,
    zoom,
    pageSetup,
    paperPrefs?.paper,
    paperPrefs?.orientation,
  ]);

  // 文档内全选快捷键统一入口：
  // 1) 承接 macOS 原生菜单广播的 binder:select-all（避免 AppKit 原生 selectAll: 在分页/不可编辑节点处失步）；
  // 2) 承接非 macOS / 纸张留白获焦时的 Cmd/Ctrl+A keydown，统一走 ProseMirror AllSelection。
  useEffect(() => {
    if (!editor) return;
    const isOtherEditableActive = (el: Element | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true;
      if (el.closest('[role="dialog"], [role="alertdialog"], .assist-pop')) return true;
      const ceRoot = el.closest<HTMLElement>("[contenteditable='true']");
      return Boolean(ceRoot && ceRoot !== editor.view.dom);
    };
    const runDocumentSelectAll = (): boolean => {
      if (!visible || editor.isDestroyed || edStore.getSnapshot().sourceView) return false;
      if (isOtherEditableActive(document.activeElement)) return false;
      editor.chain().focus().selectAll().run();
      return true;
    };
    const onMenuSelectAll = (event: Event) => {
      if (runDocumentSelectAll()) {
        event.preventDefault();
      }
    };
    const onKeyDownSelectAll = (event: KeyboardEvent) => {
      if (!visible || event.defaultPrevented || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "a") return;
      const host = hostRef.current;
      if (!host) return;
      const target = event.target instanceof Element ? event.target : null;
      const active = document.activeElement;
      if (isOtherEditableActive(target) || isOtherEditableActive(active)) return;
      if (!(target && host.contains(target)) && !(active && host.contains(active))) return;
      if (runDocumentSelectAll()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("binder:select-all", onMenuSelectAll);
    window.addEventListener("keydown", onKeyDownSelectAll, true);
    return () => {
      window.removeEventListener("binder:select-all", onMenuSelectAll);
      window.removeEventListener("keydown", onKeyDownSelectAll, true);
    };
  }, [editor, visible]);

  // WebView/系统快捷键可能先于 ProseMirror 消费 ⌘J；在窗口捕获阶段补一层，仅限当前编辑器区域生效。
  useEffect(() => {
    if (!editor) return;
    const onAssistShortcut = (event: KeyboardEvent) => {
      if (!visible || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "j" && key !== "k") return;
      const host = hostRef.current;
      if (!host) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement;
      // P0-9：焦点在宿主外的输入控件（重命名/搜索/设置）时不触发画布级 assist。
      if (isEditableElement(active) && !(active instanceof HTMLElement && active.isContentEditable && host.contains(active))) {
        return;
      }
      if (key === "k" && assistStore.getSnapshot().kind === "inline") {
        event.preventDefault();
        event.stopPropagation();
        finishCurrentAssist("dismiss");
        return;
      }
      if (target?.closest(".assist-pop")) return;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return;
      if (edStore.getSnapshot().sourceView) return;
      if (!(target && host.contains(target)) && !(active && host.contains(active))) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "j") openAutocompleteAssist(editor.view);
      else openInlineAssist(editor.view);
    };
    window.addEventListener("keydown", onAssistShortcut, true);
    return () => window.removeEventListener("keydown", onAssistShortcut, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 触发时从 edStore/ref 读取当前上下文，避免 useEditor 初始化闭包过期。
  }, [editor, openPath, loadSeq, visible]);

  // 文档切换/重载会使 assist 锚失效；旧请求返回后也不应再展示或应用。右键菜单同步关闭。
  useEffect(() => {
    finishCurrentAssist("dismiss");
    setCtxMenu(null);
  }, [openPath, loadSeq]);

  // 纯文本 / 源码保护态禁用 StarterKit Markdown 输入规则与粘贴规则，避免 `# ` / `- ` 前缀被静默吞掉。
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const isPlainTextMode =
      editFormat === "text" || (editFormat === "markdown" && contentFormat === "text");
    editor.setOptions({
      enableInputRules: !isPlainTextMode,
      enablePasteRules: !isPlainTextMode,
    });
  }, [editor, editFormat, contentFormat]);

  // AG-ASSIST 交互锚生命周期：点击浮层外即视为用户放弃；旧请求后续返回由 requestId 失效拦截。
  useEffect(() => {
    if (!editor) return;
    const onPointerDown = (event: PointerEvent) => {
      if (assistStore.getSnapshot().kind === "none") return;
      if (isAssistFloatingTarget(event.target)) return;
      finishCurrentAssist("dismiss");
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 监听器只需读取当前 assistStore；openPath/loadSeq 变化时由上方 effect 先关闭。
  }, [editor, openPath, loadSeq]);

  // AG-ASSIST 交互锚生命周期：键盘移动光标或改变选区，不再允许旧候选继续展示或应用。
  useEffect(() => {
    if (!editor) return;
    editor.on("selectionUpdate", finishAssistIfInteractionTargetChanged);
    return () => {
      editor.off("selectionUpdate", finishAssistIfInteractionTargetChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 事件触发时按当前 ED/assistStore 快照判定，不持有业务状态副本。
  }, [editor, openPath, loadSeq]);

  // AG-ASSIST 视觉锚重定位：滚动/窗口变化只更新浮层位置，不改变逻辑锚与候选。
  useEffect(() => {
    if (!editor) return;
    const paper = paperRef.current;
    let raf = 0;
    const scheduleReposition = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        raf = 0;
        repositionCurrentAssist(editor.view);
      });
    };
    paper?.addEventListener("scroll", scheduleReposition, { passive: true });
    window.addEventListener("resize", scheduleReposition);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      paper?.removeEventListener("scroll", scheduleReposition);
      window.removeEventListener("resize", scheduleReposition);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 重定位读取当前 assistStore；openPath/loadSeq 变化已先关闭旧锚。
  }, [editor, openPath, loadSeq]);

  // 编辑区缩放只改变视觉锚坐标；浮层尺寸保持应用 UI 尺寸并重算位置。
  useEffect(() => {
    if (!editor) return;
    const raf = requestAnimationFrame(() => repositionCurrentAssist(editor.view));
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zoom 变化后按当前逻辑锚重算视觉位置。
  }, [editor, zoom, openPath, loadSeq]);

  // 大纲投影（PI-ED-12）：事务后提取标题树发布（store 内相等跳过，不引发无谓重渲染）。
  useEffect(() => {
    if (!editor) return;
    const publish = () => outlineStore.set(extractOutline(editor.state.doc));
    publish();
    editor.on("transaction", publish);
    return () => {
      editor.off("transaction", publish);
      outlineStore.reset();
    };
  }, [editor]);

  // BDocx 首轮分页 settled 门禁：只接受当前活动 loadSeq；迟到的旧测量不能揭示新文档。
  useEffect(() => {
    if (!editor) return;
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      const failed = paginationFailure(transaction);
      if (failed) { setLayoutError(failed); return; }
      if (!isPaginationSettledTransaction(transaction)) return;
      setLayoutError(null);
      const pendingLoadSeq = pendingPaginationLoadSeqRef.current;
      const current = edStore.getSnapshot();
      if (
        pendingLoadSeq > 0
        && current.loadSeq === pendingLoadSeq
        && current.openPath === lastPathRef.current
      ) {
        pendingPaginationLoadSeqRef.current = 0;
        setSettledLoadSeq(pendingLoadSeq);
        if (current.openPath) completeViewRestore(current.openPath, pendingLoadSeq);
      }
    };
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor]);

  // 载入活动会话：loadSeq 变更（loadDoc / 切换活动会话 setActivePath 投影）→ 先把上一文档的当前编辑序列化
  // 回写其会话（切标签不丢草稿），再 setContent 活动会话内容（不触发脏态）。
  // text/source-protected Markdown 按纯文本装载；结构化 Markdown、docx/html 按 HTML LogicalState 解析。
  useEffect(() => {
    if (!editor || loadSeq === 0) return;
    // 切换标签前：暂存上一活动文档的当前编辑内容到其会话（按其格式序列化）+ 滚动位置（N7）。
    const prev = lastPathRef.current;
    if (prev && prev !== openPath) {
      const prevSess = edStore.getSnapshot().sessions[prev];
      // 只回写由本编辑器装载的 rich_doc 会话；其它宿主（html_canvas/pptx/sheet/plain_text）
      // 的会话从未装载进 TipTap，回写会把序列化文本覆盖到宿主真值上（HOST-ROUTING-01）。
      if (prevSess && isRichDocSession(prevSess.editFormat, prev)) {
        if (prevSess.editFormat === "html") updateDocxV2PmDoc(prev, editor.getJSON(), { silent: true });
        edStore.updateContent(prev, serialize(editor, prevSess.editFormat, prevSess.contentFormat, prev));
      }
      if (prevSess && isRichDocSession(prevSess.editFormat, prev)) {
        persistEditorSessionSnapshot(prev);
        if (paperRef.current) {
          flushScrollTop(prev, Math.max(0, paperRef.current.scrollTop - ribbonOverlayHeightRef.current));
        }
      }
    }
    lastPathRef.current = isRichDocSession(editFormat, openPath) ? openPath : null;
    // 选区持久化生命周期（ED-SELECTION-PERSIST-01）：持久化绑定文档——切走/加载其他文档即清除
    // 上文档的 lastNonEmpty 记录，避免残留位置错误渲染到新 doc（view 仍在旧 doc，清后 setContent）。
    clearPersistedSelection(editor.view);
    // 会话装载归宿主所有（HOST-ROUTING-01 / BR-SYS-DATA-012）：非 rich_doc 会话由各自宿主装载，
    // 本编辑器不清空文档、不改会话内容，仅清自身持有绑定与分页/恢复计时器后返回。
    if (!isRichDocSession(editFormat, openPath)) {
      pendingPaginationLoadSeqRef.current = 0;
      pendingViewRestoreRef.current = null;
      // 只清理本编辑器持有的 rich_doc 绑定；plain_text / html_canvas 等宿主的绑定不得被富文本宿主越权清除。
      const curBinding = getActiveEditorBinding();
      if (curBinding && isRichDocSession(curBinding.editFormat, curBinding.relPath)) {
        clearActiveEditorBinding();
      }
      return;
    }
    const { loadedContent } = edStore.getSnapshot();
    if (!openPath || loadedContent === null) {
      pendingPaginationLoadSeqRef.current = 0;
      pendingViewRestoreRef.current = null;
      clearActiveEditorBinding();
      return;
    }
    setProtectedDocxPresentations(editor, new Map());
    const recoveryError = edStore.getSnapshot().sessions[openPath]?.layoutRecoveryError;
    setLayoutError(recoveryError ?? null);
    const initialPrefsOnLoad = edViewPrefsStore.getPrefs(openPath);
    const waitsForPagination = editFormat === "html" && !recoveryError;
    pendingPaginationLoadSeqRef.current = waitsForPagination ? loadSeq : 0;
    if (editFormat === "html" || (editFormat === "markdown" && contentFormat === "html")) {
      // DOCX 2.0 零 HTML 装载：BDocx 直接消费 v2SessionStore / PM JSON，不再经过 S10 投影或 generateJSON(html)。
      const v2Session = editFormat === "html" && openPath ? getDocxV2Session(openPath) : null;
      let v2PmDoc = v2Session?.pmDoc ?? v2Session?.initialPmDoc ?? null;
      if (!v2PmDoc && editFormat === "html" && loadedContent.trimStart().startsWith("{")) {
        try {
          const parsedJson = JSON.parse(loadedContent) as { type?: unknown } | null;
          if (parsedJson && typeof parsedJson === "object" && parsedJson.type === "doc") {
            v2PmDoc = parsedJson as unknown as NonNullable<typeof v2PmDoc>;
          }
        } catch {
          // 非 PM JSON（例如升级前遗留的旧脏 HTML 快照），走兼容分支
        }
      }
      resetEditorHistory(editor);
      if (v2PmDoc) {
        editor.chain().setMeta("allowProtectedMutation", true).setMeta("addToHistory", false).setContent(v2PmDoc, { emitUpdate: false }).run();
      } else {
        const parsed = generateJSON(loadedContent, buildEditorExtensions());
        editor.chain().setMeta("allowProtectedMutation", true).setMeta("addToHistory", false).setContent(parsed, { emitUpdate: false }).run();
      }
      // 按版面元数据补齐分节标注，确保分页引擎识别多节。
      if (editFormat === "html" && openPath) {
        annotateLayoutSections(
          editor,
          edStore.getSnapshot().sessions[openPath]?.pageSetup?.layout?.sections ?? undefined,
        );
      }
    } else {
      // 纯文本或无法无损处理的 Markdown：源码保护，按行装载，不丢失原始语句。
      resetEditorHistory(editor);
      editor.chain().setMeta("allowProtectedMutation", true).setMeta("addToHistory", false).setContent(textToDoc(loadedContent), { emitUpdate: false }).run();
    }
    bindActiveEditorDocument(
      { relPath: openPath, loadSeq, editFormat, contentFormat },
    );
    // 分页呈现（BR-ED-DATA-003）：内容装载后只经一个命令同步开关/纸张并丢弃上一文档 plan。
    // 防止恢复链与视图偏好链分别重置几何；纯呈现层——不触发脏态（仅 setMeta，docChanged=false）。
    if (editFormat === "html" && openPath && !recoveryError) {
      const sess = edStore.getSnapshot().sessions[openPath];
      const ps = sess?.pageSetup;
      const geo = ps
        ? pageSetupToGeometry(ps)
        : getPageGeometry(initialPrefsOnLoad.paper, initialPrefsOnLoad.orientation, initialPrefsOnLoad.marginPreset);
      editor.commands.syncPaginationLayout(true, geo, ps?.layout, {
        reset: true,
        textDirection: normalizeTextDirection(initialPrefsOnLoad.textDirection),
      });
    } else {
      editor.commands.syncPaginationLayout(false);
      setSettledLoadSeq(loadSeq);
    }
    // 搜索命中跳行：内容设入后定位到目标行（块），随后清除请求。
    const { jumpLine } = edStore.getSnapshot();
    if (jumpLine !== null) edStore.clearJump();
    completedViewRestoreRef.current = null;
    pendingViewRestoreRef.current = { path: openPath, loadSeq, restoreScroll: jumpLine === null, jumpLine };
    if (!waitsForPagination) completeViewRestore(openPath, loadSeq);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅 loadSeq 驱动载入；openPath/loadedContent/editFormat 在 loadSeq 变更时同步刷新，单独入依赖会引发重复 setContent
  }, [editor, loadSeq]);

  // 关闭最后一个文档标签（openPath 变为 null，loadSeq 不递增）时，把当前编辑器最新内容刷回无头 LogicalState 与快照。
  useEffect(() => {
    if (!editor || openPath !== null) return;
    const prev = lastPathRef.current;
    if (!prev) return;
    const prevSess = edStore.getSnapshot().sessions[prev];
    if (prevSess && isRichDocSession(prevSess.editFormat, prev)) {
      if (prevSess.editFormat === "html") updateDocxV2PmDoc(prev, editor.getJSON());
      edStore.updateContent(prev, serialize(editor, prevSess.editFormat, prevSess.contentFormat, prev));
      persistEditorSessionSnapshot(prev);
      if (paperRef.current) {
        flushScrollTop(prev, Math.max(0, paperRef.current.scrollTop - ribbonOverlayHeightRef.current));
      }
    }
    lastPathRef.current = null;
    const curBinding = getActiveEditorBinding();
    if (!curBinding || isRichDocSession(curBinding.editFormat, curBinding.relPath)) {
      clearActiveEditorBinding();
    }
  }, [editor, openPath]);

  useEffect(() => {
    if (!editor || !openPath || editFormat !== "html" || baseline === null) return;
    const controller = new AbortController();
    const sources: Array<{ id: string; index: number; kind: string }> = [];
    const page = edStore.getSnapshot().sessions[openPath]?.pageSetup;
    editor.state.doc.forEach((node) => {
      if (node.type.name !== "protectedDocxObject" || node.attrs.editLayout === "1" || !node.attrs.blockId) return;
      const source = page?.layout?.sourceAnchors?.[node.attrs.blockId] ?? node.attrs.docxIndex;
      if (source !== null && source !== undefined && /^\d+$/.test(String(source))) {
        sources.push({ id: node.attrs.blockId, index: Number(source), kind: node.attrs.docxProtectedKind });
      }
    });
    if (!sources.length) return;
    void loadDocxForPreview(openPath, controller.signal, 0, baseline).then((doc) => {
      if (controller.signal.aborted || editor.isDestroyed) return;
      const presentations = new Map<string, string>();
      for (const source of sources) {
        const html = renderProtectedDocxObject(doc, source.index, source.kind);
        if (html) presentations.set(source.id, html);
      }
      setProtectedDocxPresentations(editor, presentations);
      if (presentations.size && page) {
        editor.commands.syncPaginationLayout(true, pageSetupToGeometry(page), page.layout, { retry: true });
      }
    }).catch((error) => {
      if (!controller.signal.aborted) console.error("[ed-protected-docx]", String(error));
    });
    return () => controller.abort();
  }, [editor, openPath, loadSeq, editFormat, baseline]);

  // 源码/富文本视图切换：进入源码模式时序列化当前编辑内容为 Markdown
  const prevSourceViewRef = useRef(sourceView);
  const sourcePathRef = useRef<string | null>(openPath);
  useEffect(() => {
    if (!editor || editFormat !== "markdown") return;
    const pathChanged = sourcePathRef.current !== openPath;
    sourcePathRef.current = openPath;
    const enteringSource = sourceView && (pathChanged || !prevSourceViewRef.current || !sourceViewTextRef.current);
    if (enteringSource) {
      // 源码视图优先展示磁盘原文：受保护/有损模型不能反向序列化成“伪 Markdown”。
      let md = "";
      if (contentFormat === "text" && markdownSource !== undefined) {
        md = markdownSource;
      } else {
        try {
          const result = serializeMarkdownDocument(editor.getJSON(), markdownSourceOptions());
          if (!result.ok) {
            // 不能把磁盘旧 markdownSource 冒充当前富文本内容：那会静默吞掉未保存编辑。
            setSourceError(`无法安全进入源码视图：${result.message}。请先调整文档内容后再切换。`);
            sourceViewTextRef.current = "";
            setSourceViewText("");
            if (openPath) edStore.setSourceView(openPath, false);
            return;
          }
          md = result.markdown;
        } catch (error) {
          setSourceError(`无法安全进入源码视图：${error instanceof Error ? error.message : String(error)}`);
          sourceViewTextRef.current = "";
          setSourceViewText("");
          if (openPath) edStore.setSourceView(openPath, false);
          return;
        }
      }
      setSourceViewText(md);
      sourceViewTextRef.current = md;
      setSourceError(null);
    } else if (!sourceView && prevSourceViewRef.current && sourceViewTextRef.current) {
      // 从源码视图切回富文本：解析 Markdown 并重载
      try {
        const edited = sourceViewTextRef.current;
        const result = parseMarkdownForEditing(edited);
        if (result.ok && result.contentFormat === "html") {
          editor.chain().setMeta("allowProtectedMutation", true).setContent(generateJSON(result.html!, buildEditorExtensions()), { emitUpdate: false }).run();
          if (openPath) {
            edStore.updateContent(openPath, result.html!);
            edStore.setContentFormat(openPath, "html");
          }
          setSourceError(null);
        } else {
          setSourceError("当前源码包含富文本模式暂不能承载的语法；请保持源码模式或先调整内容。");
          if (openPath) edStore.setSourceView(openPath, true);
        }
      } catch {
        setSourceError("切回富文本失败；源码已保留，可继续编辑后重试。");
        if (openPath) edStore.setSourceView(openPath, true);
      }
    }
    prevSourceViewRef.current = sourceView;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅 sourceView 变化时触发
  }, [sourceView, loadSeq, openPath]);

  const markdownSourceOptions = () => ({
    lineEnding: detectMarkdownLineEnding(markdownSource ?? ""),
    trailingNewline: hasMarkdownTrailingNewline(markdownSource ?? ""),
  });

  const toggleSourceView = () => {
    if (!openPath) return;
    if (!sourceView) {
      if (editor && contentFormat !== "text") {
        const serialized = serializeMarkdownDocument(editor.getJSON());
        if (!serialized.ok) {
          setSourceError(`无法安全进入源码视图：${serialized.message}。请先调整文档内容后再切换。`);
          return;
        }
      }
      setSourceError(null);
      clearActiveEditorBinding();
      edStore.setSourceView(openPath, true);
      return;
    }
    const source = sourceViewTextRef.current || markdownSource || "";
    const parsed = parseMarkdownForEditing(source);
    if (!parsed.ok) {
      setSourceError("当前源码含富文本模式暂不能承载的语法；请调整后再切换，或保持源码模式保存。");
      return;
    }
    setSourceError(null);
    edStore.setSourceView(openPath, false);
  };

  const saveCurrent = async (): Promise<{ ok: boolean; message?: string; conflict?: boolean }> => {
    if (!editor) return { ok: false, message: "编辑器未就绪" };
    if (!isActiveEditorBoundTo(openPath, loadSeq, editFormat, contentFormat)) {
      return { ok: false, message: "编辑器未绑定到当前文档" };
    }
    if (tabState !== "dirty" && tabState !== "pending_diff" && tabState !== "saving") {
      return { ok: true }; // 无脏态，视为已是保存后状态（关闭前批量保存的空操作分支）
    }
    const saveSerialized = async (override = false) => {
      if (editFormat === "html") {
        const pendingPages = awaitTocPagination(editor);
        if (pendingPages) {
          await pendingPages;
          if (editor.isDestroyed || edStore.getSnapshot().openPath !== openPath
            || !isActiveEditorBoundTo(openPath, loadSeq, editFormat, contentFormat)) {
            return { ok: false as const, message: "目录分页期间已切换文档，请重新保存" };
          }
        }
        const saving = editor.storage.protectedDocxObject.savingRevisions;
        const revisionBlocks = new Set<string>();
        editor.state.doc.forEach((block) => {
          if (block.type.name !== "protectedDocxObject" || !block.attrs.blockId) return;
          block.descendants((run) => {
            if (run.type.name === "protectedDocxRun" && run.attrs.decision) revisionBlocks.add(block.attrs.blockId);
          });
        });
        if (Array.from(revisionBlocks).some((id) => saving.has(id))) {
          return { ok: false as const, message: "修订正在保存，请等待当前保存完成" };
        }
        revisionBlocks.forEach((id) => saving.add(id));
        try {
          const pmJson = editor.getJSON();
          const outcome = await saveDocxDocument(JSON.stringify(pmJson), override, undefined, undefined, pmJson);
          return outcome;
        } finally {
          revisionBlocks.forEach((id) => saving.delete(id));
        }
      }
      if (editFormat === "markdown" && sourceView) {
        const source = sourceViewTextRef.current;
        const parsed = parseMarkdownForEditing(source);
        if (!parsed.ok || !parsed.html) {
          // 源码含富文本不支持的结构时，仍允许按源码文本保存；不伪造可编辑的富文本模型。
          return saveMarkdownDocument(source, source, "text", override);
        }
        return saveMarkdownDocument(source, parsed.html, "html", override);
      }
      if (editFormat === "markdown" && contentFormat === "html") {
        const candidate = serializeMarkdownDocument(editor.getJSON(), markdownSourceOptions());
        if (!candidate.ok) return { ok: false as const, message: candidate.message };
        return saveMarkdownDocument(candidate.markdown, editor.getHTML(), "html", override);
      }
      return saveDocument(serialize(editor, editFormat, contentFormat, openPath), override);
    };

    const result = await saveSerialized(false);
    if (!result.ok && result.conflict) {
      const message = `${result.message ?? "磁盘内容已在打开后变化。"} 确定覆盖磁盘版本并保留当前编辑吗？`;
      const confirmed = await new Promise<boolean>((resolve) => {
        conflictResolveRef.current?.(false);
        const done = (value: boolean) => {
          conflictResolveRef.current = null;
          setConflictConfirm(null);
          resolve(value);
        };
        conflictResolveRef.current = done;
        setConflictConfirm({ message, resolve: done });
      });
      if (confirmed) return saveSerialized(true);
    }
    return result;
  };

  useEffect(() => {
    conflictResolveRef.current?.(false);
    localOpenResolveRef.current?.(false);
  }, [openPath]);

  useEffect(() => () => {
    conflictResolveRef.current?.(false);
    localOpenResolveRef.current?.(false);
  }, []);

  const exportCurrent = async (format: "pdf" | "docx" | "html" | "md" | "txt" | "epub") => {
    const saved = await saveCurrent();
    if (!saved.ok) return { ok: false, message: saved.message ?? "请先完成保存后再导出" };
    if (!openPath) return { ok: false, message: "没有可导出的文档" };
    if (format === "pdf") {
      const restorePrintLinks = preparePrintInternalLinks(paperRef.current);
      let restored = false;
      const cleanup = () => {
        if (restored) return;
        restored = true;
        restorePrintLinks();
      };
      const fallbackTimer = window.setTimeout(cleanup, 3000);
      window.addEventListener(
        "afterprint",
        () => {
          window.clearTimeout(fallbackTimer);
          cleanup();
        },
        { once: true },
      );
      try {
        await printCurrentWindow();
        return { ok: true, message: "已打开系统打印预览，可选择「存储为 PDF」" };
      } catch (error) {
        window.clearTimeout(fallbackTimer);
        cleanup();
        return { ok: false, message: (error as { message?: string })?.message ?? "无法打开系统打印" };
      }
    }
    try {
      const destination = await exportDoc(openPath, format);
      void loadDocs().catch(() => {});
      return { ok: true, message: `已导出：${destination}` };
    } catch (error) {
      const message = error as { message?: string };
      return { ok: false, message: message.message ?? "导出失败" };
    }
  };

  const openCurrentExternal = async (
    options?: import("../../services/prvService").OpenExternalOptions,
  ): Promise<{ ok: boolean; message?: string }> => {
    if (!openPath) return { ok: false, message: "没有可打开的文档" };
    const isReveal = options?.target === "reveal";
    const currentTabState = edStore.getSnapshot().tabState;
    if (!isReveal && (isDirtySessionState(currentTabState) || isDirtySessionState(tabState))) {
      const confirmed = await new Promise<boolean>((resolve) => {
        localOpenResolveRef.current?.(false);
        const done = (value: boolean) => {
          localOpenResolveRef.current = null;
          setLocalOpenConfirm(null);
          resolve(value);
        };
        localOpenResolveRef.current = done;
        setLocalOpenConfirm({
          message: "当前文档有未保存修改，是否先保存并在本地打开？",
          resolve: done,
        });
      });
      if (!confirmed) return { ok: true };
      const saved = await saveCurrent();
      if (!saved.ok) {
        return { ok: false, message: saved.message ?? "请先完成保存后再在本地打开" };
      }
    }
    try {
      const outcome = await openExternal(openPath, options);
      if (outcome.mode === "reveal") {
        return { ok: true, message: isReveal ? "已在访达中显示" : "未检测到本地办公工具，已打开文件位置" };
      }
      if (outcome.app) {
        return { ok: true, message: `已用 ${outcome.app} 打开` };
      }
      return { ok: true, message: "已在本地打开" };
    } catch (error) {
      const message = error as { message?: string };
      return { ok: false, message: message.message ?? "本地打开失败" };
    }
  };

  // 关闭前处理（APP-CLOSE-DIFF-LIFECYCLE-01）复用本编辑器的保存路由：注册当前 saveCurrent，
  // 卸载时解除注册（避免已卸载编辑器的处理器被误触发）。经 ref 保证始终调用最新闭包。
  const saveCurrentRef = useRef(saveCurrent);
  saveCurrentRef.current = saveCurrent;
  // 保存处理器按宿主作用域注册（HOST-ROUTING-01）：仅当富文本宿主持有当前会话时注册；
  // plain_text / html_canvas / pptx / sheet 会话由各自宿主注册，避免多宿主互相覆盖。
  useEffect(() => {
    if (!isRichDocSession(editFormat, openPath)) return;
    return registerActiveSaveHandlerScoped(() => saveCurrentRef.current());
  }, [editFormat, openPath, loadSeq]);

  // SYS-IC-01：富文本宿主在激活态注册命令栈；卸载 disposer 还原 Workbench/global 兜底。
  useEffect(() => {
    if (!editor || !openPath || !visible || !isRichDocSession(editFormat, openPath)) return;
    const isActive = () => edStore.getSnapshot().openPath === openPath;
    const canEdit = () => isActive() && !edStore.getSnapshot().sourceView;
    const runNative = (action: "cut" | "copy" | "paste") => {
      try {
        document.execCommand(action);
      } catch {
        // WKWebView 受限时保留原生菜单兜底；不伪造成功。
      }
    };
    return registerCommands([
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "editor",
        allowInInput: true,
        nativeMenu: true,
        when: isActive,
        run: () => { void saveCurrentRef.current(); },
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "editor",
        nativeMenu: true,
        when: canEdit,
        run: () => { editor.commands.undo(); },
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "editor",
        nativeMenu: true,
        when: canEdit,
        run: () => { editor.commands.redo(); },
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        shortcut: "Mod+X",
        scope: "editor",
        when: canEdit,
        run: () => runNative("cut"),
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        shortcut: "Mod+C",
        scope: "editor",
        when: canEdit,
        run: () => runNative("copy"),
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        shortcut: "Mod+V",
        scope: "editor",
        when: canEdit,
        run: () => runNative("paste"),
      },
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "editor",
        when: canEdit,
        run: () => {
          const event = new CustomEvent("binder:select-all", { cancelable: true });
          window.dispatchEvent(event);
          if (!event.defaultPrevented) {
            try {
              document.execCommand("selectAll");
            } catch {
              // 忽略受限宿主。
            }
          }
        },
      },
    ]);
  }, [editor, openPath, visible, editFormat]);

  // P0-2：SaveAll 仍在 window capture 阶段拦截 ⌘S（SYS 在飞）；宿主可见时先拦截单文档保存，
  // ⇧⌘S 不拦截，继续交给全局全部保存。
  useEffect(() => {
    if (!visible) return;
    const onCaptureSave = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      if (!openPath || !isRichDocSession(editFormat, openPath)) return;
      const active = document.activeElement;
      const host = hostRef.current;
      if (!host || !(active === document.body || (active instanceof Node && host.contains(active)))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void executeCommand("doc.save");
    };
    window.addEventListener("keydown", onCaptureSave, true);
    return () => window.removeEventListener("keydown", onCaptureSave, true);
  }, [editFormat, openPath, visible]);


  // 纸张偏好、文字方向及文档级 PageSetup 变化（工具栏切换）→ 实时同步分页引擎（横测竖摆，完整保留每页分页、页眉页脚与边框）。
  useEffect(() => {
    if (!editor || editFormat !== "html" || (openPath && edStore.getSnapshot().sessions[openPath]?.layoutRecoveryError)) return;
    const geo = pageSetup
      ? pageSetupToGeometry(pageSetup)
      : paperPrefs
        ? getPageGeometry(paperPrefs.paper, paperPrefs.orientation, paperPrefs.marginPreset)
        : null;
    if (!geo) return;
    const dir = normalizeTextDirection(paperPrefs?.textDirection);
    const dirChanged = prevTextDirRef.current !== dir;
    prevTextDirRef.current = dir;
    editor.commands.syncPaginationLayout(true, geo, pageSetup?.layout, {
      reset: dirChanged,
      textDirection: dir,
    });
  }, [editor, editFormat, pageSetup, paperPrefs?.paper, paperPrefs?.orientation, paperPrefs?.marginPreset, paperPrefs?.textDirection]); // eslint-disable-line react-hooks/exhaustive-deps -- paperPrefs 对象按字段依赖

  // #10 滚轮/触摸板缩放：ctrl+wheel（macOS 捏合手势合成 ctrlKey）→ 步进缩放；passive:false 以阻止页面缩放。
  useEffect(() => {
    const el = paperRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const path = edStore.getSnapshot().openPath;
      if (!path) return;
      const cur = edViewPrefsStore.getPrefs(path).zoom;
      edViewPrefsStore.setZoom(path, stepZoom(cur, e.deltaY < 0 ? ZOOM.step : -ZOOM.step));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [openPath === null]); // eslint-disable-line react-hooks/exhaustive-deps -- paper 容器随空态/编辑态切换重挂

  useEffect(() => setImageDropActive(false), [openPath, loadSeq]);

  const handlePaperImageDrag = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!imageDropTransferKind(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setImageDropActive(true);
  };

  const handlePaperImageDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    const related = event.relatedTarget;
    if (related instanceof Node && event.currentTarget.contains(related)) return;
    setImageDropActive(false);
  };

  const handlePaperImageDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const transferKind = imageDropTransferKind(event.dataTransfer);
    if (!transferKind) return; // 文档内图片/富文本拖动继续交给 ProseMirror。
    event.preventDefault();
    event.stopPropagation();
    setImageDropActive(false);
    const activeEditor = editorInstanceRef.current;
    const anchor = activeEditor
      ? imageDropAnchorAtClientPoint(activeEditor, event.clientX, event.clientY)
      : null;
    if (!anchor) {
      setImageDropError("当前文档没有可用的图片插入锚点");
      return;
    }
    if (transferKind === "project_image") {
      const ref = readDocRefData(event.dataTransfer);
      if (!ref) {
        setImageDropError("项目图片拖放数据无效，请从文件树重新拖入");
        return;
      }
      if (!/\.(png|jpe?g)$/i.test(ref.relPath)) {
        setImageDropError("仅支持拖入 PNG、JPG 或 JPEG 图片");
        return;
      }
      void imageIngressRef.current([{ kind: "path", sourcePath: ref.relPath }], anchor);
      return;
    }
    const imageFiles = clipboardImageFiles(event.dataTransfer);
    const fileCount = dataTransferFileCount(event.dataTransfer);
    if (!imageFiles.length || imageFiles.length !== fileCount) {
      setImageDropError("仅支持拖入 PNG、JPG 或 JPEG 图片，且一次拖入不能混有其他文件");
      return;
    }
    void Promise.all(imageFiles.map(async (file, index): Promise<ImageIngressSource> => ({
      kind: "data",
      sourceName: clipboardImageName(file, index),
      sourceDataUrl: (await fileAsDataUrl(file)).replace(
        /^data:[^,]*,/i,
        `data:${clipboardImageMediaType(file)};base64,`,
      ),
    }))).then(
      (sources) => imageIngressRef.current(sources, anchor),
      (error) => setImageDropError(error instanceof Error ? error.message : "读取拖入图片失败"),
    );
  };

  /**
   * @GOV
   * codes:    BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001
   * type:     EFFECT
   * chain:    DE-DIFF, ED-EDIT, ED-DECOR
   * rules:    BR-CORE-STATE-001, BR-CORE-STATE-003, BR-DE-DATA-001, BR-DE-STATE-001
   * boundary: in=PendingDiffForOpenedLogicalState | out=ControlledLogicalStatePreviewAndGreenReview(noDiffCardLifecycleTransition)
   */
  // Pending diff 到达当前编辑器时先成为 ED 草稿内容；GreenReview 只在未裁决期间标绿当前 after 内容。
  // 三态链路标注（A-CORE-C-T-01 §5.1）：
  //   deStore 变更（LogicalCandidate 投影层）→ 触发本 effect
  //   → applyEditOps（LogicalState 受控修改）
  //   → applyGreenReview（DisplayState 装饰重算）
  // 每一步都是"LogicalCandidate 变化 → 经受控接口修改 LogicalState → 显示态跟随刷新"，
  // 不是"DisplayState 变化触发 LogicalState"。
  useEffect(() => {
    if (!editor) return;
    const ed = edStore.getSnapshot();
    const open = ed.openPath;
    if (!open || !isRichDocSession(ed.editFormat, open)) return;
    if (!isActiveEditorBoundTo(open, ed.loadSeq, ed.editFormat, ed.contentFormat)) return;
    for (const d of deStore.getSnapshot().diffs) {
      const hasStyleOps = Boolean(d.styleOpsPayload?.length);
      const hasBlockOps = Boolean(d.blockOpsPayload);
      const hasTableOps = Boolean(d.tableOpsPayload);
      const hasImageOps = Boolean(d.imageOpsPayload);
      let imageDiffFinalized = false;
      // 只读历史卡不自动预览：避免整页重启后把同一批操作重复应用到已含预览内容的草稿。
      if (d.relPath !== open || d.state !== "pending" || d.readonly || d.draftApplied || d.draftSaved) continue;
      // 重载恢复：若草稿里已存在这批待插入的新块，说明预览已经应用过；只补记状态，绝不重复插入。
      const insertedIds = collectDiffInsertedBlockIds(d);
      const alreadyApplied = insertedIds.length > 0 && insertedIds.every((blockId) => {
        let found = false;
        editor.state.doc.descendants((node) => {
          if (node.attrs?.blockId === blockId) found = true;
          return !found;
        });
        return found;
      });
      if (alreadyApplied) {
        const current = serialize(editor, editFormat, contentFormat, open);
        const currentPmDoc = editFormat === "html" ? (editor.getJSON() as Record<string, unknown>) : undefined;
        deStore.markDraftApplied(d.diffId, current, tabState, current, currentPmDoc);
        continue;
      }
      const cohort = resolveProposalBatchCohort(deStore.getSnapshot().diffs, d);
      if (cohort.status === "waiting") continue;
      if (cohort.status === "invalid") {
        for (const invalid of cohort.diffs) {
          deStore.markDraftPreviewFailed(invalid.diffId, cohort.reason);
        }
        continue;
      }
      if (cohort.status === "ready") {
        if (cohort.diffs[0]?.diffId !== d.diffId) continue;
        const session = open ? ed.sessions[open] : undefined;
        const firstPayload = cohort.diffs[0]?.blockOpsPayload;
        if (!session || !firstPayload) {
          for (const item of cohort.diffs) {
            deStore.markDraftPreviewFailed(item.diffId, "ED_PROPOSAL_BATCH_SESSION_MISSING");
          }
          continue;
        }
        const baseContent = serialize(editor, editFormat, contentFormat, open);
        const basePmDoc = editFormat === "html" ? (editor.getJSON() as Record<string, unknown>) : undefined;
        const combinedPayload = {
          payloadVersion: firstPayload.payloadVersion,
          base: firstPayload.base,
          operations: cohort.diffs.flatMap((item) => item.blockOpsPayload?.operations ?? []),
        };
        const applied = applyStructuredBlockOperations(
          editor,
          combinedPayload,
          "forward",
          { sessionVersion: session.sessionVersion, contentHash: session.contentHash },
        );
        if (!applied.ok) {
          for (const item of cohort.diffs) deStore.markDraftPreviewFailed(item.diffId, applied.reason);
          continue;
        }
        const appliedContent = serialize(editor, editFormat, contentFormat, open);
        for (const item of cohort.diffs) {
          deStore.markDraftApplied(item.diffId, baseContent, tabState, appliedContent, basePmDoc);
        }
        edStore.updateContent(open, appliedContent);
        void expireOverlappingPendingDiffs(
          open,
          cohort.diffs.map((item) => item.diffId),
          cohort.diffs.flatMap((item) => extractDiffTargetBlockIds(item)),
        );
        const appliedSession = edStore.getSnapshot().sessions[open];
        const checkpoint = cohort.diffs.find((item) => item.previewContinuationRequired);
        if (checkpoint && appliedSession?.content === appliedContent) {
          void acknowledgePreview(checkpoint.diffId);
        }
        continue;
      }
      const baseContent = serialize(editor, editFormat, contentFormat, open);
      const basePmDoc = editFormat === "html" ? (editor.getJSON() as Record<string, unknown>) : undefined;
      const syntheticAfter = isSyntheticAfter(d.after);
      const failDraftPreview = (reason: string) => {
        deStore.markDraftPreviewFailed(d.diffId, reason);
        if (d.previewContinuationRequired && d.patchKind === "replace_document") {
          void compensateCreateDocumentPreviewFailure(d.diffId);
        }
      };
      const hasUdeBatch = d.patchKind === "ude_batch" && Boolean(d.udeBatchPayload?.operations?.length);
      if (!d.blockId && !hasStyleOps && !hasBlockOps && !hasTableOps && !hasImageOps && !hasUdeBatch && syntheticAfter) {
        failDraftPreview("ED_DRAFT_CONTENT_MISSING");
        continue;
      }
      if (hasUdeBatch && d.udeBatchPayload) {
        let udeApplied = executeEditorUdeTransaction(open, {
          operations: d.udeBatchPayload.operations,
          expectedRevision: d.udeBatchPayload.expectedRevision,
          expectedContentHash: d.udeBatchPayload.expectedContentHash,
          commitMode: "apply",
        }, editor);
        // 多卡串联：若当前文档已存在前序已应用预览的 ude_batch 卡，revision 推进来自同会话前序卡，
        // 放宽乐观锁重放一次，交由块/字符级确定性定位器裁决是否存在真实冲突。
        if (!udeApplied.ok && udeApplied.error.code === "STALE_DOCUMENT") {
          const hasEarlierAppliedUde = deStore
            .getSnapshot()
            .diffs
            .some((other) => other.diffId !== d.diffId && other.relPath === open && other.draftApplied && other.patchKind === "ude_batch");
          if (hasEarlierAppliedUde) {
            udeApplied = executeEditorUdeTransaction(open, {
              operations: d.udeBatchPayload.operations,
              commitMode: "apply",
            }, editor);
          }
        }
        if (!udeApplied.ok) {
          const errCode = `UDE_${udeApplied.error.code}`;
          failDraftPreview(errCode);
          // G-6: UDE 乐观锁检测到基线漂移时立即将卡置为 expired，避免卡在可重试错误态
          if (udeApplied.error.code === "STALE_DOCUMENT") {
            void expireDiff(d.diffId, "document_revision_advanced", errCode);
          }
          continue;
        }
        deStore.attachMeta(d.diffId, { udeInverseSnapshot: udeApplied.inverseSnapshot });
      } else if (hasBlockOps && d.blockOpsPayload) {
        const session = open ? ed.sessions[open] : undefined;
        if (!session) {
          failDraftPreview("ED_BLOCK_OPERATION_SESSION_MISSING");
          continue;
        }
        const blockApplied = applyStructuredBlockOperations(
          editor,
          d.blockOpsPayload,
          "forward",
          {
            sessionVersion: session.sessionVersion,
            contentHash: session.contentHash,
          },
        );
        if (!blockApplied.ok) {
          failDraftPreview(blockApplied.reason);
          continue;
        }
      } else if (hasImageOps && d.imageOpsPayload) {
        const session = open ? ed.sessions[open] : undefined;
        let waitingVisualRender = false;
        let visualRenderError: string | null = null;
        const hydratedOps = d.imageOpsPayload.operations.map((op, opIndex) => {
          if (op.op !== "insert_visual" || op.renderedDataUrl) return op;
          const cacheKey = `${d.diffId}:${opIndex}`;
          const cached = renderedVisualsRef.current.get(cacheKey);
          if (cached) {
            if ("error" in cached) {
              visualRenderError = cached.error;
              return op;
            }
            return { ...op, renderedDataUrl: cached.dataUrl, renderedHeight: cached.height };
          }
          waitingVisualRender = true;
          if (!pendingVisualRenderKeysRef.current.has(cacheKey)) {
            pendingVisualRenderKeysRef.current.add(cacheKey);
            void renderVisualAssetToDataUrl(op.visualKind, op.visualSpec, { width: op.width }).then((res) => {
              pendingVisualRenderKeysRef.current.delete(cacheKey);
              if (res.ok) {
                renderedVisualsRef.current.set(cacheKey, { dataUrl: res.dataUrl, height: res.height });
              } else {
                renderedVisualsRef.current.set(cacheKey, { error: res.reason });
              }
              setVisualRenderTick((tick) => tick + 1);
            });
          }
          return op;
        });
        if (visualRenderError) {
          failDraftPreview(visualRenderError);
          continue;
        }
        if (waitingVisualRender) {
          continue;
        }
        const hydratedDiff = hydratedOps === d.imageOpsPayload.operations
          ? d
          : { ...d, imageOpsPayload: { ...d.imageOpsPayload, operations: hydratedOps } };
        const imageApplied = applyPendingImageDiffToEditor(
          editor,
          hydratedDiff,
          session,
          baseContent,
          tabState,
          () => serialize(editor, editFormat, contentFormat, open),
          persistImageDiffSnapshots,
          basePmDoc,
        );
        if (!imageApplied) {
          continue;
        }
        imageDiffFinalized = true;
      } else if (hasTableOps && d.tableOpsPayload) {
        const tableApplied = applyTableOperations(d.tableOpsPayload);
        if (!tableApplied.ok) {
          failDraftPreview(tableApplied.reason);
          continue;
        }
        deStore.setTableSnapshots(d.diffId, tableApplied.before, tableApplied.after);
      } else if (d.patchKind === "ude_batch") {
        failDraftPreview("UDE_BATCH_PAYLOAD_MISSING");
        continue;
      } else if (d.blockId && !syntheticAfter) {
        const applied = applyEditOps([{ op: "replace_block", blockId: d.blockId, text: d.after }]);
        if (!applied.ok) {
          failDraftPreview("ED_DRAFT_ANCHOR_LOST");
          continue;
        }
      } else if (!d.blockId && !hasStyleOps && !hasBlockOps && !hasTableOps && !hasImageOps && d.patchKind === "replace_document" && !syntheticAfter) {
        const applied = applyEditOps([{ op: "replace_document", content: d.after, format: editFormat, contentFormat }]);
        if (!applied.ok) {
          failDraftPreview("ED_DRAFT_REPLACE_FAILED");
          continue;
        }
      } else if (!d.blockId && !hasStyleOps && !hasBlockOps && !hasTableOps && !hasImageOps && !syntheticAfter) {
        failDraftPreview("ED_DRAFT_TARGET_MISSING");
        continue;
      }
      if (hasStyleOps && d.styleOpsPayload) {
        const styled = applyStyleOps(d.styleOpsPayload);
        if (!styled.ok) {
          failDraftPreview(styled.reason);
          continue;
        }
      }
      if (!imageDiffFinalized) {
        deStore.markDraftApplied(
          d.diffId,
          baseContent,
          tabState,
          serialize(editor, editFormat, contentFormat, open),
          basePmDoc,
        );
      }
      // applyEditOps/结构化操作可能同步触发 onUpdate；显式写回同一序列化结果确保 Ack 所携带的
      // sessionVersion/contentHash 必定来自已完成的 LogicalState，而非 DiffProjection 的旧基线。
      const appliedContent = serialize(editor, editFormat, contentFormat, open);
      edStore.updateContent(open, appliedContent);
      // 纯非内容域（页眉/页脚/水印/样式/元数据/脚注配置）未改正文 HTML 时，主动标脏确保 saveAll 与关闭前提醒不遗漏
      if (hasUdeBatch && appliedContent === baseContent && (d.udeBatchPayload?.affectedDomains?.length ?? 0) > 0) {
        const curTabState = edStore.getSnapshot().sessions[open]?.tabState;
        if (curTabState !== "pending_diff") {
          edStore.setTabState(open, "dirty");
        }
      }
      const appliedSession = edStore.getSnapshot().sessions[open];
      const appliedDiff = deStore.getSnapshot().diffs.find((candidate) => candidate.diffId === d.diffId);
      if (appliedDiff?.draftApplied) {
        void expireOverlappingPendingDiffs(
          open,
          [d.diffId],
          extractDiffTargetBlockIds(appliedDiff),
          appliedDiff.patchKind === "replace_document",
        );
      }
      if (
        appliedDiff?.previewContinuationRequired
        && appliedDiff.draftApplied
        && appliedSession?.content === appliedContent
      ) {
        void acknowledgePreview(d.diffId);
      }
    }

    const map = buildRichDocGreenReviewMap(
      deStore.getSnapshot().diffs,
      open ?? "",
      () => currentBlockIds(editor),
    );
    applyGreenReview(editor.view, map);
  }, [editor, diffs, editFormat, contentFormat, tabState, openPath, loadSeq, visualRenderTick]);

  // BR-CORE-STATE-003：background PendingDiff 在目标文档打开后立即迁移到 LogicalState 分流。
  // 迁移不裁决 DiffCard；紧随其后的预览 effect 把同一 payload 应用并在未裁决期间显示绿色增量。
  useEffect(() => {
    if (!editor || !openPath || loadSeq === 0) return;
    for (const d of deStore.getSnapshot().diffs) {
      if (d.relPath !== openPath || d.draftMode !== "background" || d.state !== "pending") continue;
      const snapshot = typeof d.blockIndex === "number"
        ? getActiveBlockSnapshotByIndex(d.blockIndex)
        : null;
      if (d.patchKind === "replace_block" && !snapshot?.blockId && !d.blockId) continue;
      void promotePendingDiffOnOpen(d.diffId, snapshot?.blockId ?? d.blockId);
    }
  }, [editor, openPath, loadSeq]);

  /**
   * @GOV
   * codes:    BR-AG-STATE-003-RB-AG-AG-ASSIST-002
   * type:     RB
   * chain:    AG-ASSIST
   * rules:    BR-AG-STATE-003
   * term_ref: TERM-AG-003, TERM-AG-004
   * boundary: in=assistApplyIntent | out=applyEditOps(inlineReplaceOrCursorInsertAutocompleteInsertNoDiffCard) | consumer=BR-ED-STATE-001,BR-ED-DATA-001,BR-AG-STATE-003| does_not=writeDiskOrCallProviderOrCreateDiffCardOrBypassEditorHistory
   */
  /// AG-ASSIST 落地守则（BR-AG-STATE-003）：⌘K InlineAssist Apply 替换选区或在光标处插入、
  /// ⌘J Autocomplete 插入光标处，二者均经 ED 受控编辑接口（X-FORBID-005 不绕过），**不产 DiffCard、不进入 SM-DE-01**——
  /// 与 Chat Diff 链路（deStore）严格隔离。产出经 ag_request_assist（门禁前置 + 网关，SM-AG-03），
  /// 门禁不可用/失败时静默不提供（不打断编辑）。
  const applyInline = (text: string) => {
    const snap = assistStore.getSnapshot();
    applyAssistAdoption(text, {
      editorReady: Boolean(editor),
      targetCurrent: isAssistTargetCurrent(snap.target),
      snapshot: snap,
      close: () => assistStore.close(),
      apply: (target, value) => applyEditOps([{
        op: "replace_text",
        blockId: target.blockId,
        start: target.start,
        end: target.end,
        text: value,
      }]),
      finishRequest: (requestId, event) => finishAssistId(requestId, event),
      finishCurrent: (event) => finishCurrentAssist(event),
    });
  };
  const pickAutocomplete = (text: string) => {
    const snap = assistStore.getSnapshot();
    if (!editor || snap.kind !== "autocomplete" || !isAssistTargetCurrent(snap.target)) {
      finishCurrentAssist("anchor_lost");
      return;
    }
    const target = snap.target;
    const requestId = snap.requestId;
    assistStore.close();
    const applied = applyEditOps([{ op: "replace_text", blockId: target.blockId, start: target.start, end: target.end, text }]);
    if (requestId) finishAssistId(requestId, applied.ok ? "accept" : "anchor_lost");
  };

  // ⌘K 生成：经 ag_request_assist（门禁前置→网关单次产出，SM-AG-03）；失败/门禁不可用静默关闭（不打断编辑）。
  const generateInline = (instruction: string) => {
    const snap = assistStore.getSnapshot();
    if (snap.kind !== "inline" || !snap.target || !isAssistTargetCurrent(snap.target)) {
      finishCurrentAssist("anchor_lost");
      return;
    }
    const baseText = snap.inlinePreview ?? undefined;
    const requestId = assistStore.startRequest("inline");
    if (!requestId) return;
    const target = snap.target;
    // 模型参数按 inline-assist 能力偏好解析（BR-AG-DATA-007：跟随全局或显式指定）。
    try {
      const inlineModel = modelStore.resolveFor("inlineAssist");
      void requestAssist({
        requestId,
        kind: "inline",
        docPath: target.docPath,
        loadSeq: target.loadSeq,
        blockId: target.blockId,
        start: target.start,
        end: target.end,
        instruction,
        selection: target.mode === "selection" ? target.text : undefined,
        prefix: target.prefix,
        before: target.before,
        after: target.after,
        baseText,
        provider: inlineModel.provider,
        model: inlineModel.model,
        onChunk: (delta) => assistStore.appendInlinePreviewChunk(requestId, delta),
      }).then((result) => {
        const candidate = result.candidate ?? result.candidates[0] ?? null;
        if (!assistStore.isCurrent(requestId, "inline")) {
          if (candidate) finishAssistId(requestId, "dismiss");
          return;
        } // 用户已切走或新请求覆盖，忽略
        if (!isAssistTargetCurrent(assistStore.getSnapshot().target)) {
          finishAssistId(requestId, "anchor_lost");
          assistStore.close();
          return;
        }
        if (candidate) assistStore.setInlinePreview(requestId, candidate);
        else if (result.failureReason === "stale_request") assistStore.close();
        else assistStore.setInlineFailure(requestId, result.failureReason ?? "empty_output");
      }).catch(() => {
        if (!assistStore.isCurrent(requestId, "inline")) return;
        finishAssistId(requestId, "dismiss");
        assistStore.setInlineFailure(requestId, "invoke_error");
      });
    } catch {
      finishAssistId(requestId, "dismiss");
      assistStore.close();
      return;
    }
  };

  const dismissAssist = () => finishCurrentAssist("dismiss");

  // 未打开真实文档 → 诚实空态（不显示可编辑的假 untitled.md）。
  useEffect(()=>{
    if(!editor)return;
    const update=()=>setActiveSectionId(selectedSectionId(editor,pageSetup));
    update();editor.on("selectionUpdate",update);
    return ()=>{editor.off("selectionUpdate",update);};
  },[editor,pageSetup,loadSeq]);

  if (!openPath) {
    return (
      <div className="editor-host editor-empty">
        <div className="editor-empty-main">
          <p className="muted">从文件树打开一个文档开始编辑</p>
        </div>
        {/* 空态也保留编辑器底部状态栏，保证三栏上下框一致；显示真实“未打开文档”而非假数据。 */}
        <EditorStatusBar editor={null} tabState="normal" converting={false} />
      </div>
    );
  }

  // 会话已建但内容未载入（大 docx 转换中）→ 加载骨架，立即反馈不阻塞交互（PI-ED-07 #7）。
  const loading = !layoutError && (loadSeq === 0 || settledLoadSeq !== loadSeq);

  // 编辑器右键（CTX-MENU-01）：富文本模式在正文区弹出上下文菜单；sourceView（textarea）保持无右键
  // （原生 ⌘C/⌘V 可用，避免选区读取与 TipTap 状态不一致）。选区态在触发瞬间读取——contextmenu 后
  // ProseMirror 选区可能被 DOM 重建，须先读后开。
  const onEditorContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || sourceView) return;
    event.preventDefault();
    const { empty } = editor.state.selection;
    // 右键落在对象内时，菜单里追加对象动作（#6c）。
    const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
    const objectPos = at ? findEnclosingObject(editor.state.doc, at.pos)?.pos : undefined;
    const targetEl = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement ?? null;
    const commentAnchorEl = targetEl?.closest?.("[data-comment-ids]") as HTMLElement | null;
    const rawCommentIds = commentAnchorEl?.getAttribute("data-comment-ids") ?? "";
    const commentId = rawCommentIds.split(",").map((s) => s.trim()).filter(Boolean)[0] ?? null;
    setCtxMenu({ x: event.clientX, y: event.clientY, hasSelection: !empty, objectPos, commentId });
  };

  // 剪切/复制经 ProseMirror 剪贴板处理路径（execCommand 触发 PM 的 copy/cut 事件，X-FORBID-005
  // 不绕过编辑接口）；右键粘贴读取剪贴板后交回同一个 paste 事件处理器
  // （WKWebView 可用性为 G4 实测项，失败静默并保留 ⌘V 快捷键路径）。
  const doCut = () => {
    if (!editor) return;
    editor.view.focus();
    document.execCommand("cut");
  };
  const doCopy = () => {
    if (!editor) return;
    editor.view.focus();
    document.execCommand("copy");
  };
  const doPaste = () => {
    if (!editor) return;
    const { loadSeq } = edStore.getSnapshot();
    void readEditorClipboard()
      .then((clipboardData) => {
        if (editor.isDestroyed || loadSeq !== edStore.getSnapshot().loadSeq || !clipboardData.types.length) return;
        editor.view.focus();
        editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      })
      .catch(() => {
        // 静默：读剪贴板失败不打断用户（保留 ⌘V 快捷键路径）。
      });
  };
  const doPastePlain = () => {
    if (!editor) return;
    const { loadSeq } = edStore.getSnapshot();
    void (async () => {
      try {
        let text = "";
        if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
          text = await navigator.clipboard.readText();
        } else {
          const transfer = await readEditorClipboard();
          text = transfer.getData("text/plain");
        }
        if (editor.isDestroyed || loadSeq !== edStore.getSnapshot().loadSeq || !text) return;
        editor.view.focus();
        if (typeof DataTransfer === "function") {
          const plainTransfer = new DataTransfer();
          plainTransfer.setData("text/plain", text);
          editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: plainTransfer, bubbles: true, cancelable: true }));
        } else {
          editor.chain().focus().insertContent(text).run();
        }
      } catch {
        // 静默：读剪贴板失败不打断用户。
      }
    })();
  };

  // 编辑器右键菜单项：有选区→剪切/复制/局部修改（TERM-AG-003）；无选区→粘贴/辅助续写（TERM-AG-004）。
  // AI 项复用 openInlineAssist/openAutocompleteAssist（门禁前置 + 静默语义，BR-AG-STATE-003），
  // 与 ⌘K/⌘J 快捷键行为一致。
  const runObjectAction = (actionId: string, pos: number) => {
    if (!editor) return;
    const tr = editor.state.tr;
    const ok =
      actionId === "moveUp" ? moveObject(tr, pos, -1)
        : actionId === "moveDown" ? moveObject(tr, pos, 1)
          : actionId === "duplicate" ? duplicateObject(tr, pos)
            : actionId === "delete" ? deleteObject(tr, pos)
              : false;
    if (ok) editor.view.dispatch(tr);
  };

  const ctxMenuItems: ContextMenuEntry[] | null = (() => {
    if (!ctxMenu || !editor) return null;
    const objectPos = ctxMenu.objectPos;
    const objectNode = objectPos === undefined ? null : editor.state.doc.nodeAt(objectPos);
    const objectKind = objectNode ? objectKindOf(objectNode.type.name) : null;
    if (objectKind && objectPos !== undefined) {
      const objectItems: ContextMenuEntry[] = contextActionsFor(objectKind, {
        readOnly: objectKind === "coverPage" || objectKind === "tocBlock" || objectKind === "protectedDocxObject",
      }).map((action) => ({
        type: "item",
        id: `object-${action.id}`,
        label: action.label,
        onSelect: () => {
          if (action.id === "properties") setPropsPanel(objectPos);
          else runObjectAction(action.id, objectPos);
        },
      }));
      const tableItems: ContextMenuEntry[] = objectKind === "table" ? [
        { type: "separator", id: "sep-table" },
        { type: "item", id: "row-before", label: "在上方插入行", onSelect: () => { editor.chain().focus().addRowBefore().run(); } },
        { type: "item", id: "row-after", label: "在下方插入行", onSelect: () => { editor.chain().focus().addRowAfter().run(); } },
        { type: "item", id: "row-delete", label: "删除本行", onSelect: () => { editor.chain().focus().deleteRow().run(); } },
        { type: "item", id: "col-before", label: "在左侧插入列", onSelect: () => { editor.chain().focus().addColumnBefore().run(); } },
        { type: "item", id: "col-after", label: "在右侧插入列", onSelect: () => { editor.chain().focus().addColumnAfter().run(); } },
        { type: "item", id: "col-delete", label: "删除本列", onSelect: () => { editor.chain().focus().deleteColumn().run(); } },
        { type: "item", id: "merge-cells", label: "合并单元格", onSelect: () => { editor.chain().focus().mergeCells().run(); } },
        { type: "item", id: "split-cell", label: "拆分单元格", onSelect: () => { editor.chain().focus().splitCell().run(); } },
        { type: "item", id: "row-up", label: "上移本行", onSelect: () => { const tr = editor.state.tr; if (moveTableRow(tr, -1)) editor.view.dispatch(tr); } },
        { type: "item", id: "row-down", label: "下移本行", onSelect: () => { const tr = editor.state.tr; if (moveTableRow(tr, 1)) editor.view.dispatch(tr); } },
      ] : [];
      return [...objectItems, ...tableItems, { type: "separator", id: "sep-object" },
        { type: "item", id: "paste", label: "粘贴", onSelect: doPaste }];
    }
    const commentMenuItems: ContextMenuEntry[] = (() => {
      if (editFormat !== "html" || !openPath) return [];
      const items: ContextMenuEntry[] = [];
      if (ctxMenu.commentId) {
        const hit = getDocxV2Comments(openPath).find((c) => c.id === ctxMenu.commentId);
        if (hit) {
          items.push(
            { type: "separator", id: "sep-comment-hit" },
            {
              type: "item",
              id: "comment-view",
              label: "查看批注",
              onSelect: () => {
                setFocusedCommentId(hit.id);
                setCommentsPanelOpen(true);
              },
            },
            {
              type: "item",
              id: "comment-toggle-resolve",
              label: hit.resolved ? "重新打开批注" : "标记批注已解决",
              onSelect: () => {
                upsertDocxV2Comment(openPath, { ...hit, resolved: !hit.resolved });
                edStore.setTabState(openPath, "dirty");
              },
            },
            {
              type: "item",
              id: "comment-delete",
              label: "删除批注",
              onSelect: () => {
                removeCommentAnchorFromEditor(editor, hit.id);
                deleteDocxV2Comment(openPath, hit.id);
                if (focusedCommentId === hit.id) setFocusedCommentId(null);
                edStore.setTabState(openPath, "dirty");
              },
            },
          );
        }
      }
      items.push(
        { type: "separator", id: "sep-comment-new" },
        {
          type: "item",
          id: "comment-add",
          label: "添加批注",
          onSelect: () => {
            openCommentComposer();
          },
        },
      );
      return items;
    })();

    if (ctxMenu.hasSelection) {
      return [
        { type: "item", id: "cut", label: "剪切", onSelect: doCut },
        { type: "item", id: "copy", label: "复制", onSelect: doCopy },
        { type: "separator", id: "sep-ai" },
        { type: "item", id: "inline", label: "局部修改", onSelect: () => openInlineAssist(editor.view) },
        ...(openPath
          ? [
              {
                type: "item" as const,
                id: "queue-edit",
                label: "加入排队修改",
                onSelect: () => {
                  enqueueSelectionEdit(editor, openPath);
                },
              },
            ]
          : []),
        ...commentMenuItems,
      ];
    }
    return [
      { type: "item", id: "paste", label: "粘贴", onSelect: doPaste },
      { type: "separator", id: "sep-ai" },
      { type: "item", id: "autocomplete", label: "辅助续写", onSelect: () => openAutocompleteAssist(editor.view) },
      ...commentMenuItems,
    ];
  })();

  const activeGeometry = editFormat === "html"
    ? (pageSetup
        ? pageSetupToGeometry(pageSetup)
        : paperPrefs
          ? getPageGeometry(paperPrefs.paper, paperPrefs.orientation, paperPrefs.marginPreset)
          : null)
    : null;
  const effectivePageColor = pageSetup ? (pageSetup.pageColor ?? "") : (paperPrefs?.pageColor ?? "");



  const currentLayout = pageSetup?.layout;
  const currentSectionIndex = currentLayout ? Math.max(0, currentLayout.sections.findIndex(section => section.id === activeSectionId)) : 0;
  const currentSection = currentLayout?.sections[currentSectionIndex];
  const headerPart = currentSection?.headers[pageVariant];
  const footerPart = currentSection?.footers[pageVariant];
  const canEditPagePart = (part: typeof headerPart, field: "text" | "page") => {
    if (!part?.part) return true;
    if (!part.paragraphs) return false;
    const runs = part.paragraphs.flatMap(paragraph => paragraph.runs);
    if (field === "page") return runs.filter(run => run.field === "page").length <= 1;
    return !part.text || runs.filter(run => !run.field && run.text.trim() === part.text).length === 1;
  };

  const updateActivePageSetup = (patch: Partial<PageSetupMeta>) => {
    if (!openPath) return;
    const cur = edStore.getSnapshot().sessions[openPath]?.pageSetup ?? defaultPageSetup();
    const sectionId=editor?selectedSectionId(editor,cur):activeSectionId;
    const next = updateSectionSettings(cur, sectionId, patch, { variant: pageVariant, scope: pageObjectScope });
    if (JSON.stringify(next) === JSON.stringify(cur)) return;
    edStore.setPageSetup(openPath, next, true);
    scheduleEditorSessionSnapshotPersist(openPath);
  };

  const canInsertComponent = editFormat === "markdown" && !sourceView && Boolean(openPath);
  const workspaceComponents = canInsertComponent
    ? wsDocs.filter(doc => !doc.isDir && /\.html?$/i.test(doc.relPath)).map(doc => doc.relPath)
    : undefined;

  const insertWorkspaceComponent = (componentPath: string) => {
    if (!editor || !openPath || !canInsertComponent) return;
    const reference = componentReferenceFromPaths(openPath, componentPath);
    const name = componentPath.slice(componentPath.lastIndexOf("/") + 1);
    const title = name.replace(/\.html?$/i, "") || name;
    const component = { type: EMBEDDED_COMPONENT_TYPE, attrs: { reference, title } };
    const selection = editor.state.selection;
    const replace = selection instanceof NodeSelection && selection.node.type.name === EMBEDDED_COMPONENT_TYPE;
    const position = replace ? { from: selection.from, to: selection.to }
      : selection.$to.depth > 0 ? selection.$to.after(1) : selection.to;
    editor.chain().focus().insertContentAt(position, component).run();
  };

  const workspaceImages = wsDocs
    .filter((d) => !d.isDir && /\.(png|jpe?g)$/i.test(d.relPath))
    .map((d) => d.relPath);

  const insertWorkspaceImageByPath = (relPath: string) => {
    const activeEditor = editorInstanceRef.current;
    if (!activeEditor) return;
    if (!/\.(png|jpe?g)$/i.test(relPath)) {
      setImageDropError("仅支持插入 PNG、JPG 或 JPEG 图片");
      return;
    }
    const anchor = imagePasteAnchorAtSelection(activeEditor);
    if (!anchor) {
      setImageDropError("当前文档没有可用的图片插入锚点，请先点击正文段落");
      return;
    }
    void imageIngressRef.current([{ kind: "path", sourcePath: relPath }], anchor);
  };

  const insertWorkspaceImageAsSrc = (relPath: string) => {
    const activeEditor = editorInstanceRef.current;
    if (!activeEditor) return;
    if (!/\.(png|jpe?g)$/i.test(relPath)) {
      setImageDropError("仅支持插入 PNG、JPG 或 JPEG 图片");
      return;
    }
    activeEditor.chain().focus().setImage({
      src: relPath,
      alt: relPath.split("/").pop() ?? "",
    }).run();
  };

  const insertLocalImageFile = (file: File) => {
    const activeEditor = editorInstanceRef.current;
    if (!activeEditor) return;
    const allowed = file.type === "image/png" || file.type === "image/jpeg" || /\.(png|jpe?g)$/i.test(file.name);
    if (!allowed) {
      setImageDropError("仅支持导入 PNG、JPG 或 JPEG 图片");
      return;
    }
    const anchor = imagePasteAnchorAtSelection(activeEditor);
    if (!anchor) {
      setImageDropError("当前文档没有可用的图片插入锚点，请先点击正文段落");
      return;
    }
    void fileAsDataUrl(file).then(
      (rawDataUrl) => {
        const normalizedUrl = rawDataUrl.replace(
          /^data:[^,]*,/i,
          `data:${clipboardImageMediaType(file)};base64,`,
        );
        return imageIngressRef.current(
          [{ kind: "data", sourceName: clipboardImageName(file, 0), sourceDataUrl: normalizedUrl }],
          anchor,
        );
      },
      (error) => setImageDropError(error instanceof Error ? error.message : "读取本地图片失败"),
    );
  };

  const updateSourceText = (text: string) => {
    setSourceViewText(text);
    sourceViewTextRef.current = text;
    edStore.markDirty();
  };

  const commitFnPlotUpdate = async (
    pos: number,
    spec: FunctionPlotSpec,
    prebuiltSvg?: string,
    prebuiltPng?: string | null,
  ) => {
    if (!editor || !openPath) return;
    const targetNode = editor.state.doc.nodeAt(pos);
    if (!targetNode || targetNode.type.name !== "image") return;
    let svg = prebuiltSvg;
    if (!svg) {
      try {
        svg = buildSvgFromFunctionPlotSpec(spec);
      } catch {
        return;
      }
    }
    const pngDataUrl = prebuiltPng !== undefined ? prebuiltPng : await rasterizeSvgToPngDataUrl(svg, 480, 360);
    const specJson = JSON.stringify(spec);
    const alt = encodeFnPlotAlt(spec.title || targetNode.attrs.alt, specJson);
    let nextSrc = pngDataUrl || `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    let nextMediaSrc = targetNode.attrs.binderMediaSrc ?? null;
    if (editFormat === "html" && pngDataUrl) {
      const imported = await importProjectImageData(
        openPath,
        `function-plot-${Date.now()}.png`,
        pngDataUrl,
        edStore.getSnapshot().baseline,
      );
      nextMediaSrc = imported.mediaRef;
      nextSrc = imported.displaySrc || pngDataUrl;
    }
    const freshNode = editor.state.doc.nodeAt(pos);
    if (!freshNode || freshNode.type.name !== "image") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
      ...freshNode.attrs,
      src: nextSrc,
      binderMediaSrc: nextMediaSrc,
      alt,
      fnPlotSpec: specJson,
      ooxmlOriginalXml: null,
    });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  const commitVisualUpdate = async (
    pos: number,
    visual: VisualDiagramSpec,
    prebuiltDataUrl?: string,
    prebuiltWidth?: number,
  ) => {
    if (!editor || !openPath) return;
    const targetNode = editor.state.doc.nodeAt(pos);
    if (!targetNode || targetNode.type.name !== "image") return;
    let dataUrl = prebuiltDataUrl;
    let nextWidth = prebuiltWidth;
    if (!dataUrl) {
      const rendered = await renderVisualAssetToDataUrl(visual.kind, visual.spec, {
        width: Number(targetNode.attrs.width) || 520,
      });
      if (!rendered.ok) return;
      dataUrl = rendered.dataUrl;
      nextWidth = rendered.width;
    }
    const encodedAlt = encodeVisualAssetAlt(visual.alt, { kind: visual.kind, spec: visual.spec });
    let nextSrc = dataUrl;
    let nextMediaSrc = targetNode.attrs.binderMediaSrc ?? null;
    if (editFormat === "html" && dataUrl.startsWith("data:image/png;base64,")) {
      const imported = await importProjectImageData(
        openPath,
        `visual-${visual.kind}-${Date.now()}.png`,
        dataUrl,
        edStore.getSnapshot().baseline,
      );
      nextMediaSrc = imported.mediaRef;
      nextSrc = imported.displaySrc || dataUrl;
    }
    const freshNode = editor.state.doc.nodeAt(pos);
    if (!freshNode || freshNode.type.name !== "image") return;
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
      ...freshNode.attrs,
      src: nextSrc,
      binderMediaSrc: nextMediaSrc,
      alt: encodedAlt,
      ...(nextWidth && !freshNode.attrs.width ? { width: String(nextWidth) } : {}),
      visualKind: visual.kind,
      visualSpec: visual.spec,
      ooxmlOriginalXml: null,
    });
    try {
      tr.setSelection(NodeSelection.create(tr.doc, pos));
    } catch {
      // 忽略选区恢复异常
    }
    editor.view.dispatch(tr);
  };

  return (
    <div className={`editor-host${focusMode ? " ed-focus-mode" : ""}`} ref={hostRef}>
      {/* 标签栏由 center TabStrip 统一承载（PI-FE-26）；冲突裁决移入底部状态栏（PI-ED-07 #4） */}
      <EditorToolbar
        editor={editor}
        zoom={zoom}
        onZoomIn={() => setZoom(stepZoom(zoom, ZOOM.step))}
        onZoomOut={() => setZoom(stepZoom(zoom, -ZOOM.step))}
        onZoomReset={() => setZoom(ZOOM.default)}
        onFitWidth={activeGeometry ? () => {
          const paper = paperRef.current;
          if (!paper) return;
          const style = window.getComputedStyle(paper);
          const width = paper.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const section = pageSetup?.layout?.sections.find(s => s.id === activeSectionId);
          const ratio = width / (section ? section.pageWidth / 15 : activeGeometry.width);
          setZoom(Math.max(ZOOM.min, Math.min(ZOOM.max, ratio)));
        } : undefined}
        paper={editFormat === "html" && paperPrefs ? paperPrefs.paper : undefined}
        orientation={editFormat === "html" && paperPrefs ? paperPrefs.orientation : undefined}
        onPaperChange={(p) => openPath && edViewPrefsStore.setPaper(openPath, p)}
        onOrientationChange={(o) => openPath && edViewPrefsStore.setOrientation(openPath, o)}
        pageSetup={editFormat === "html" && pageSetup ? projectPageSetup(pageSetup,activeSectionId,pageVariant) : undefined}
        pageObjectTarget={currentSection ? {
          section: currentSectionIndex + 1,
          variant: pageVariant,
          scope: pageObjectScope,
          headerTextEditable: canEditPagePart(headerPart, "text"),
          footerTextEditable: canEditPagePart(footerPart, "text"),
          headerPageEditable: canEditPagePart(headerPart, "page"),
          footerPageEditable: canEditPagePart(footerPart, "page"),
        } : undefined}
        onPageObjectVariantChange={setPageVariant}
        onPageObjectScopeChange={setPageObjectScope}
        onUpdatePageSetup={editFormat === "html" ? updateActivePageSetup : undefined}
        viewPrefs={editFormat === "html" && paperPrefs ? paperPrefs : undefined}
        onUpdateViewPrefs={editFormat === "html" ? (patch) => {
          if (!openPath) return;
          edViewPrefsStore.patchPrefs(openPath, patch);
          if (
            patch.textDirection !== undefined
            || patch.pageBorder !== undefined
            || patch.lineNumbers !== undefined
          ) {
            edStore.setTabState(openPath, "dirty");
          }
        } : undefined}
        localImageDropOnly={editFormat === "html"}
        workspaceComponents={workspaceComponents}
        onInsertWorkspaceComponent={insertWorkspaceComponent}
        workspaceImages={editFormat === "text" ? undefined : workspaceImages}
        onInsertWorkspaceImage={
          editFormat === "html"
            ? insertWorkspaceImageByPath
            : editFormat === "markdown"
              ? insertWorkspaceImageAsSrc
              : undefined
        }
        onPickLocalImageFile={editFormat === "html" ? insertLocalImageFile : undefined}
        editFormat={editFormat}
        tabState={tabState}
        sourceView={sourceView}
        onToggleSourceView={openPath ? toggleSourceView : undefined}
        contentWidth={contentWidth}
        onContentWidthChange={editFormat === "html" ? undefined : (width) => openPath && edViewPrefsStore.setContentWidth(openPath, width)}
        sourceText={sourceView ? sourceViewText : undefined}
        onSourceTextChange={updateSourceText}
        onJumpToLine={(line) => {
          if (editor) jumpToLine(editor, line);
        }}
        exportTargets={exportTargetsForPath(openPath)}
        onExport={exportCurrent}
        docPath={openPath}
        onOpenExternal={openPath ? openCurrentExternal : undefined}
        onCut={doCut}
        onCopy={doCopy}
        onPaste={doPaste}
        onPastePlain={doPastePlain}
        unsavedChanges={!sourceView ? docUnsavedController : undefined}
        onInsertNote={editFormat === "html" ? handleInsertNote : undefined}
        onNavigateNote={editFormat === "html" ? handleNavigateNote : undefined}
        onShowNotesArea={editFormat === "html" ? handleShowNotesArea : undefined}
        noteSettings={noteSettings}
        onUpdateNoteSettings={editFormat === "html" ? handleApplyNoteSettings : undefined}
        onConvertNotes={editFormat === "html" ? handleConvertNotes : undefined}
        noteItems={
          editFormat === "html"
            ? ([
                ...liveNotes.footnote.map((n, idx): NoteDropdownItem => ({
                  kind: "footnote",
                  id: n.id,
                  label: formatNoteOrdinal(idx + 1, noteSettings.footnoteFormat, noteSettings.footnoteStartAt),
                  text: n.text,
                })),
                ...liveNotes.endnote.map((n, idx): NoteDropdownItem => ({
                  kind: "endnote",
                  id: n.id,
                  label: formatNoteOrdinal(idx + 1, noteSettings.endnoteFormat, noteSettings.endnoteStartAt),
                  text: n.text,
                })),
              ])
            : undefined
        }
        onJumpToNoteAnchor={editFormat === "html" ? handleJumpToNoteAnchor : undefined}
        onOpenCommentsPanel={editFormat === "html" ? () => {
          setCommentsPanelOpen((v) => {
            const next = !v;
            if (!next) {
              setFocusedCommentId(null);
            }
            return next;
          });
        } : undefined}
        onNewComment={editFormat === "html" ? openCommentComposer : undefined}
        onNavigateComment={editFormat === "html" && openPath ? (dir) => {
          const all = getDocxV2Comments(openPath);
          if (all.length === 0) {
            setCommentsPanelOpen(true);
            return;
          }
          const { anchored, unanchored } = sortCommentsByDocumentOrder(editor, all);
          const ordered = [...anchored, ...unanchored];
          const curIdx = focusedCommentId ? ordered.findIndex((c) => c.id === focusedCommentId) : -1;
          const nextIdx = curIdx < 0
            ? (dir === "next" ? 0 : ordered.length - 1)
            : (curIdx + (dir === "next" ? 1 : -1) + ordered.length) % ordered.length;
          const target = ordered[nextIdx];
          if (!target) return;
          setCommentsPanelOpen(true);
          setFocusedCommentId(target.id);
          jumpToCommentInEditor(editor, target, { focusEditor: false });
        } : undefined}
        onDeleteCurrentComment={editFormat === "html" && openPath ? () => {
          let targetId = focusedCommentId;
          if (!targetId && editor) {
            const hlType = editor.state.schema.marks.highlight;
            if (hlType) {
              const { from, to } = editor.state.selection;
              const scanFrom = Math.max(0, from);
              const scanTo = Math.min(editor.state.doc.content.size, Math.max(to, from + 1));
              editor.state.doc.nodesBetween(scanFrom, scanTo, (node) => {
                if (targetId || !node.isText) return false;
                const hl = hlType.isInSet(node.marks);
                const raw = typeof hl?.attrs?.commentIds === "string" ? hl.attrs.commentIds : "";
                const first = raw.split(",").map((s) => s.trim()).filter(Boolean)[0];
                if (first) targetId = first;
                return false;
              });
            }
          }
          if (!targetId) return;
          removeCommentAnchorFromEditor(editor, targetId);
          deleteDocxV2Comment(openPath, targetId);
          if (focusedCommentId === targetId) setFocusedCommentId(null);
          edStore.setTabState(openPath, "dirty");
        } : undefined}
        commentsPanelOpen={commentsPanelOpen}
        onLockEncryptedDoc={editFormat === "html" ? () => {
          setDocLocked(true);
        } : undefined}
        onSetPageLayoutMode={editFormat === "html" && openPath ? (mode) => {
          edViewPrefsStore.patchPrefs(openPath, { pageLayoutMode: mode });
          const hostW = paperRef.current?.clientWidth || 1000;
          const geo = pageSetup
            ? pageSetupToGeometry(pageSetup)
            : getPageGeometry(paperPrefs?.paper ?? "A4", paperPrefs?.orientation ?? "portrait", paperPrefs?.marginPreset);
          const nextZoom = computeAdaptivePageZoom(hostW, geo.width, mode);
          setZoom(nextZoom);
          if (mode === "multi") {
            window.requestAnimationFrame(() => {
              paperRef.current?.scrollTo({ top: 0, behavior: "instant" });
            });
          }
        } : undefined}
        focusMode={focusMode}
        onToggleFocusMode={() => setFocusMode((v) => !v)}
        headerFooterActive={Boolean(hfEdit)}
        onToggleHeaderFooter={editFormat === "html" ? (open) => {
          setHfEdit(open ? { kind: "header" } : null);
          if (open) setPageNumberSelected(false);
        } : undefined}
        headerFooterTarget={hfEdit?.kind}
        onChangeHeaderFooterTarget={
          editFormat === "html"
            ? (kind) => setHfEdit((prev) => ({ kind, pageNumber: prev?.pageNumber }))
            : undefined
        }
        hfEditor={hfEditorInstance}
        hfSelectionTick={hfSelectionTick}
        pageNumberActive={pageNumberSelected}
        onTogglePageNumberMode={editFormat === "html" ? (open) => {
          setPageNumberSelected(open);
          if (open) setHfEdit(null);
        } : undefined}
        onEditFnPlot={(pos, spec) => setEditingFnPlot({ pos, spec })}
        onUpdateFnPlot={(pos, spec) => commitFnPlotUpdate(pos, spec)}
        onEditVisualDiagram={(pos, spec) => setEditingVisual({ pos, spec })}
        onUpdateVisualDiagram={(pos, spec) => commitVisualUpdate(pos, spec)}
        onRibbonOverlayHeightChange={handleRibbonOverlayHeightChange}
      />
      {layoutError && <div className="ed-inline-banner" role="alert">
        <span>页面布局不可用：{layoutError}。编辑内容已保留。</span>
        {!(openPath && edStore.getSnapshot().sessions[openPath]?.layoutRecoveryError) && <button type="button" onClick={() => {
          setLayoutError(null);
          if (editor && pageSetup) editor.commands.syncPaginationLayout(true, pageSetupToGeometry(pageSetup), pageSetup.layout, { retry: true });
        }}>重试布局</button>}
      </div>}
      {conflictConfirm && (
        <div className="ed-inline-confirm" role="alertdialog" aria-label="保存冲突确认">
          <span>{conflictConfirm.message}</span>
          <div className="ed-inline-confirm-actions">
            <button type="button" className="ed-inline-confirm-danger" onClick={() => conflictConfirm.resolve(true)}>
              覆盖保存
            </button>
            <button type="button" onClick={() => conflictConfirm.resolve(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {localOpenConfirm && (
        <div className="ed-inline-confirm" role="alertdialog" aria-label="本地打开未保存确认">
          <span>{localOpenConfirm.message}</span>
          <div className="ed-inline-confirm-actions">
            <button type="button" onClick={() => localOpenConfirm.resolve(true)}>
              保存并打开
            </button>
            <button type="button" onClick={() => localOpenConfirm.resolve(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {editFormat === "html" && paperPrefs?.showRuler && activeGeometry && (
        <HorizontalRulerBar
          editor={editor}
          paperRef={paperRef}
          zoom={zoom}
          width={activeGeometry.width}
          marginLeft={activeGeometry.margins?.left ?? activeGeometry.marginX}
          marginRight={activeGeometry.margins?.right ?? activeGeometry.marginX}
          nextTabType={nextTabType}
          onCycleTabType={() => setNextTabType((prev) => cycleTabStopAlign(prev))}
          onMarginsChange={updateActivePageSetup}
          overlayOffset={ribbonOverlayHeight}
        />
      )}
      <div className="ed-paper-workspace" ref={paperWorkspaceRef}>
        {editFormat === "html" && paperPrefs?.showRuler && activeGeometry && (
          <VerticalRuler
            editor={editor}
            paperRef={paperRef}
            zoom={zoom}
            height={activeGeometry.height}
            marginTop={activeGeometry.margins?.top ?? activeGeometry.marginY}
            marginBottom={activeGeometry.margins?.bottom ?? activeGeometry.marginY}
            onMarginsChange={updateActivePageSetup}
          />
        )}
        <div
        className={
          `editor-paper${imageDropActive ? " editor-paper-image-drop-active" : ""}`
          + (editFormat === "html" && paperPrefs?.showGridlines ? " ed-show-gridlines" : "")
          + (editFormat === "html" && paperPrefs?.showFormattingMarks ? " ed-show-pilcrow" : "")
          + (editFormat === "html" && paperPrefs?.darkPage ? " ed-dark-page" : "")
          + (editFormat === "html" && paperPrefs?.pageBorder && paperPrefs.pageBorder.style !== "none"
            ? ` ed-page-border-on${paperPrefs.pageBorder.style === "shadow" ? " ed-page-border-shadow" : ""}`
            : "")
          + (editFormat === "html" && paperPrefs?.lineNumbers === "continuous" ? " ed-line-numbers-continuous" : "")
          + (editFormat === "html" && paperPrefs?.lineNumbers === "perPage" ? " ed-line-numbers-perpage" : "")
          + (editFormat === "html" && paperPrefs?.pageLayoutMode === "multi" ? " ed-page-layout-multi" : "")
          + (editFormat === "html" && hfEdit ? " ed-hf-editing" : "")
          + (editFormat === "html" && pageNumberSelected ? " ed-pagenum-selected" : "")
        }
        data-hf-active={hfEdit?.kind ?? undefined}
        ref={paperRef}
        aria-busy={loading}
        onScroll={() => {
          if (!openPath || !paperRef.current) return;
          const path = openPath;
          const scrollTop = paperRef.current.scrollTop;
          paperScrollTopRef.current = scrollTop;
          // 覆盖式 Ribbon 的可滚动顶部留白不计入文档阅读位置。
          const contentScrollTop = Math.max(0, scrollTop - ribbonOverlayHeightRef.current);
          scrollMemo.set(path, contentScrollTop);
          if (scrollSaveTimerRef.current !== null) clearTimeout(scrollSaveTimerRef.current);
          scrollSaveTimerRef.current = setTimeout(() => {
            scrollSaveTimerRef.current = null;
            persistScrollTop(path, contentScrollTop);
          }, 180);
        }}
        style={
          {
            "--ed-zoom": String(zoom),
            "--ed-content-width": contentWidth === "full" ? "none" : `${contentWidth}px`,
            ...(editFormat === "html" && effectivePageColor && !paperPrefs?.darkPage
              ? { "--ed-page-bg": effectivePageColor }
              : {}),
            ...(editFormat === "html" && paperPrefs?.pageBorder && paperPrefs.pageBorder.style !== "none"
              ? (() => {
                  const pb = paperPrefs.pageBorder;
                  const lineStyle = pb.style === "shadow" ? "solid" : pb.style;
                  const decl = `${pb.widthPx}px ${lineStyle} ${pb.color}`;
                  const s = pb.sides ?? { top: true, bottom: true, left: true, right: true };
                  return {
                    "--ed-pb-top": s.top ? decl : "none",
                    "--ed-pb-bottom": s.bottom ? decl : "none",
                    "--ed-pb-left": s.left ? decl : "none",
                    "--ed-pb-right": s.right ? decl : "none",
                  };
                })()
              : {}),
          } as CSSProperties
        }
        onContextMenu={onEditorContextMenu}
        onClick={(event) => {
          const targetEl = (
            event.target instanceof Element
              ? event.target
              : event.target instanceof Node
                ? event.target.parentElement
                : null
          ) as HTMLElement | null;
          if (editFormat === "html") {
            const noteEl = targetEl?.closest?.("[data-ooxml-note-ref]") as HTMLElement | null;
            if (noteEl) {
              const kind: NoteKind = noteEl.getAttribute("data-ooxml-note-ref") === "endnote" ? "endnote" : "footnote";
              const id = noteEl.getAttribute("data-ooxml-note-id") ?? "";
              if (id) {
                focusInlineNoteOnPage(kind, id);
              }
              setActiveLinkPop(null);
              return;
            }
            const commentAnchorEl = targetEl?.closest?.("[data-comment-ids]") as HTMLElement | null;
            if (commentAnchorEl) {
              const rawIds = commentAnchorEl.getAttribute("data-comment-ids") ?? "";
              const firstId = rawIds.split(",").map((s) => s.trim()).filter(Boolean)[0] ?? null;
              if (firstId) {
                setFocusedCommentId(firstId);
                setCommentsPanelOpen(true);
              }
            }
          }
          if (editFormat === "html") {
            const autoPageNumEl = targetEl?.closest?.("[data-auto-page-num]") as HTMLElement | null;
            if (autoPageNumEl) {
              event.stopPropagation();
              setHfEdit(null);
              setPageNumberSelected(true);
              return;
            }
            if (pageNumberSelected) {
              setPageNumberSelected(false);
            }
          }
          if (hfEdit && editFormat === "html") {
            const hfStrip = targetEl?.closest?.("[data-hf-kind]") as HTMLElement | null;
            if (hfStrip) {
              const kind = hfStrip.dataset.hfKind === "header" ? "header" : hfStrip.dataset.hfKind === "footer" ? "footer" : null;
              if (kind) {
                const num = Number.parseInt(hfStrip.dataset.hfPage ?? "", 10);
                setHfEdit({ kind, pageNumber: Number.isFinite(num) ? num : hfEdit.pageNumber });
                return;
              }
            }
          }
          const anchor = targetEl?.closest?.(".ProseMirror a[href]") as HTMLAnchorElement | null;
          if (!anchor) {
            setActiveLinkPop(null);
            return;
          }
          const href = anchor.getAttribute("href") ?? "";
          if (!href) return;
          if (href.startsWith("#caption:")) {
            event.preventDefault();
            event.stopPropagation();
            navigateHyperlink(href);
            setActiveLinkPop(null);
            return;
          }
          if (event.metaKey || event.ctrlKey) {
            event.preventDefault();
            event.stopPropagation();
            navigateHyperlink(href);
            return;
          }
          const rect = anchor.getBoundingClientRect();
          setLinkCopied(false);
          setActiveLinkPop({
            href,
            left: Math.max(12, Math.min(window.innerWidth - 320, rect.left)),
            top: Math.min(window.innerHeight - 48, rect.bottom + 6),
          });
        }}
        onDoubleClick={(event) => {
          if (editFormat !== "html" || sourceView) return;
          const target = event.target as HTMLElement | null;
          const strip = target?.closest?.("[data-hf-kind]") as HTMLElement | null;
          if (strip) {
            const kind = strip.dataset.hfKind === "header" ? "header" : strip.dataset.hfKind === "footer" ? "footer" : null;
            if (!kind) return;
            event.preventDefault();
            const num = Number.parseInt(strip.dataset.hfPage ?? "", 10);
            setHfEdit({ kind, pageNumber: Number.isFinite(num) ? num : undefined });
            return;
          }
          if (hfEdit) {
            event.preventDefault();
            setHfEdit(null);
          }
        }}
        onDragEnterCapture={handlePaperImageDrag}
        onDragOverCapture={handlePaperImageDrag}
        onDragLeaveCapture={handlePaperImageDragLeave}
        onDropCapture={handlePaperImageDrop}
      >
        {editFormat === "html" && openPath && (() => {
          const css = getDocxV2StylesCss(openPath);
          return css ? <style data-docx-styles="1">{css}</style> : null;
        })()}
        {ribbonOverlayHeight > 0 && (
          <div
            className="ed-toolbar-overlay-spacer"
            style={{ height: ribbonOverlayHeight }}
            aria-hidden="true"
          />
        )}
        {editFormat === "html" ? (
          <>
            {paperPrefs?.pageLayoutMode === "multi" && multiPageData && (
              <MultiPageSpreadView
                data={multiPageData}
                zoom={zoom}
                onReturnSingle={() => {
                  if (!openPath) return;
                  edViewPrefsStore.patchPrefs(openPath, { pageLayoutMode: "single" });
                  const hostW = paperRef.current?.clientWidth || 1000;
                  const geo = pageSetup
                    ? pageSetupToGeometry(pageSetup)
                    : getPageGeometry(paperPrefs?.paper ?? "A4", paperPrefs?.orientation ?? "portrait", paperPrefs?.marginPreset);
                  setZoom(computeAdaptivePageZoom(hostW, geo.width, "single"));
                }}
                onSelectPage={(pageTop) => {
                  if (!openPath) return;
                  edViewPrefsStore.patchPrefs(openPath, { pageLayoutMode: "single" });
                  const hostW = paperRef.current?.clientWidth || 1000;
                  const geo = pageSetup
                    ? pageSetupToGeometry(pageSetup)
                    : getPageGeometry(paperPrefs?.paper ?? "A4", paperPrefs?.orientation ?? "portrait", paperPrefs?.marginPreset);
                  const nextZ = computeAdaptivePageZoom(hostW, geo.width, "single");
                  setZoom(nextZ);
                  window.requestAnimationFrame(() => {
                    window.requestAnimationFrame(() => {
                      paperRef.current?.scrollTo({ top: Math.max(0, pageTop * nextZ), behavior: "smooth" });
                    });
                  });
                }}
              />
            )}
            <div
              className={`ed-docx-scaled-host${paperPrefs?.pageLayoutMode === "multi" && multiPageData ? " is-hidden-by-multi" : ""}`}
              ref={zoomHostRef}
            >
            <div className="ed-docx-scaled-stage" ref={zoomStageRef}>
              <EditorContent editor={editor} className={loading ? "editor-content-loading" : undefined} />
              {liveNoteBoxes.map((box) => {
                const commitInlineNote = (kind: NoteKind, id: string, rawText: string) => {
                  const text = rawText.trim();
                  setInlineNoteEdit(null);
                  if (!openPath) return;
                  recordDocxV2NoteOverride(openPath, kind, { upsert: [{ id, text }] });
                  setLiveNotes((prev) => {
                    const exists = prev[kind].some((n) => n.id === id);
                    return {
                      ...prev,
                      [kind]: exists
                        ? prev[kind].map((n) => (n.id === id ? { ...n, text } : n))
                        : [...prev[kind], { id, text }].sort((a, b) => Number(a.id) - Number(b.id)),
                    };
                  });
                  edStore.setTabState(openPath, "dirty");
                };
                const deleteInlineNote = (kind: NoteKind, id: string) => {
                  setInlineNoteEdit(null);
                  if (!openPath) return;
                  recordDocxV2NoteOverride(openPath, kind, { deleteIds: [id] });
                  setLiveNotes((prev) => ({
                    ...prev,
                    [kind]: prev[kind].filter((n) => n.id !== id),
                  }));
                  edStore.setTabState(openPath, "dirty");
                };
                return (
                  <div
                    key={box.key}
                    className={`ed-live-note-box is-${box.kind}${inlineNoteEdit?.kind === box.kind ? " is-editing" : ""}`}
                    style={{
                      left: `${box.left}px`,
                      top: `${box.anchorY}px`,
                      width: `${box.width}px`,
                      transform: box.anchorEdge === "bottom" ? "translateY(-100%)" : "none",
                    }}
                    role="region"
                    aria-label={box.kind === "footnote" ? "页面脚注区" : "文档尾注区"}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {(box.kind === "footnote" ? noteSettings.showFootnoteSeparator : noteSettings.showEndnoteSeparator) && (
                      <div className="ed-live-note-rule" aria-hidden="true" />
                    )}
                    {box.kind === "endnote" && <div className="ed-live-note-title">尾注</div>}
                    {box.items.map((item) => {
                      const isEditingThis = inlineNoteEdit?.kind === box.kind && inlineNoteEdit.id === item.id;
                      if (isEditingThis) {
                        return (
                          <div key={`${box.kind}-${item.id}`} className="ed-live-note-edit-row">
                            <span className={`ed-live-note-num is-${box.kind}`}>{item.label}</span>
                            <input
                              autoFocus
                              type="text"
                              className="ed-live-note-input"
                              aria-label={`编辑${box.kind === "footnote" ? "脚注" : "尾注"} ${item.label}`}
                              value={inlineNoteEdit.draft}
                              onChange={(e) => setInlineNoteEdit({ kind: box.kind, id: item.id, draft: e.target.value })}
                              onBlur={() => commitInlineNote(box.kind, item.id, inlineNoteEdit.draft)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  commitInlineNote(box.kind, item.id, inlineNoteEdit.draft);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  setInlineNoteEdit(null);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="ed-live-note-del"
                              title="删除此条注释"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => deleteInlineNote(box.kind, item.id)}
                            >
                              ✕
                            </button>
                          </div>
                        );
                      }
                      return (
                        <button
                          key={`${box.kind}-${item.id}`}
                          type="button"
                          className="ed-live-note-item"
                          title="点击原位直接编辑注释内容"
                          onClick={() => setInlineNoteEdit({ kind: box.kind, id: item.id, draft: item.text })}
                        >
                          <span className={`ed-live-note-num is-${box.kind}`}>{item.label}</span>
                          <span className="ed-live-note-text">{item.text}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
              {hfEdit && hfBoxStyle && (() => {
                const activeSec = pageSetup?.layout?.sections.find((s) => s.id === activeSectionId) ?? pageSetup?.layout?.sections[0];
                const part = hfEdit.kind === "header"
                  ? (activeSec?.headers[pageVariant] ?? null)
                  : (activeSec?.footers[pageVariant] ?? null);
                const totalPages = Math.max(
                  1,
                  zoomStageRef.current?.querySelectorAll("[data-hf-kind='header']").length || 1,
                );
                const pageLabel = String(hfEdit.pageNumber ?? 1);
                return (
                  <HeaderFooterRichEditor
                    kind={hfEdit.kind}
                    pageLabel={pageLabel}
                    totalPages={totalPages}
                    part={part}
                    boxStyle={hfBoxStyle}
                    onChange={({ paragraphs, plainText, hasPageNumber }) => {
                      if (hfEdit.kind === "header") {
                        updateActivePageSetup({
                          headerParagraphs: paragraphs,
                          headerText: plainText,
                          showHeaderPageNumber: hasPageNumber,
                        });
                      } else {
                        updateActivePageSetup({
                          footerParagraphs: paragraphs,
                          footerText: plainText,
                          showPageNumber: hasPageNumber,
                        });
                      }
                      if (openPath) {
                        const isHeader = hfEdit.kind === "header";
                        const partPath = part?.part
                          || (isHeader
                            ? (pageVariant === "first" ? "word/headerFirst.xml" : pageVariant === "even" ? "word/headerEven.xml" : "word/header1.xml")
                            : (pageVariant === "first" ? "word/footerFirst.xml" : pageVariant === "even" ? "word/footerEven.xml" : "word/footer1.xml"));
                        const hasRule = isHeader ? Boolean(pageSetup?.headerBorderRule) : Boolean(pageSetup?.footerBorderRule);
                        const border = hasRule ? (isHeader ? "bottom" : "top") : undefined;
                        const activeRule = pageSetup?.pageNumberRule ?? null;
                        recordDocxV2RichHeaderFooterOverride(
                          openPath,
                          partPath,
                          hfEdit.kind,
                          composeHeaderFooterParagraphsWithPageNumberRule(paragraphs, activeRule, pageVariant, hfEdit.kind),
                          border,
                        );
                        if (
                          activeRule?.enabled
                          && (activeRule.placement === "footer-outside"
                            || activeRule.placement === "footer-inside"
                            || activeRule.placement === "header-outside"
                            || activeRule.placement === "header-inside")
                        ) {
                          recordDocxV2RichHeaderFooterOverride(
                            openPath,
                            isHeader ? "word/headerEven.xml" : "word/footerEven.xml",
                            hfEdit.kind,
                            composeHeaderFooterParagraphsWithPageNumberRule(paragraphs, activeRule, "even", hfEdit.kind),
                            border,
                          );
                        }
                      }
                    }}
                    onEditorReady={setHfEditorInstance}
                    onSelectionChange={() => setHfSelectionTick((t) => t + 1)}
                    onClose={() => setHfEdit(null)}
                  />
                );
              })()}
            </div>
            </div>
          </>
        ) : sourceView && editFormat === "markdown" ? (
          <>
            {sourceError && (
              <div className="editor-source-error" role="alert">
                {sourceError}
              </div>
            )}
            <MarkdownSourceView value={sourceViewText} onChange={updateSourceText} />
          </>
        ) : (
          <EditorContent editor={editor} className={loading ? "editor-content-loading" : undefined} />
        )}
        {loading && (
          <div className="editor-loading" role="status" aria-live="polite">
            <span className="editor-loading-spinner" aria-hidden="true" />
            <p className="muted">{converting ? "正在解析文档…" : "正在打开文档…"}</p>
            <span className="editor-loading-bar" aria-hidden="true" />
          </div>
        )}
        {imageDropError && (
          <div className="editor-image-drop-error" role="alert">
            {imageDropError}
            <button type="button" onClick={() => setImageDropError(null)}>关闭</button>
          </div>
        )}
        </div>
        {openPath && editFormat === "html" && commentsPanelOpen && (
          <CommentsPanel
            relPath={openPath}
            editor={editor}
            focusedCommentId={focusedCommentId}
            composeRequestTick={composeCommentTick}
            overlay={commentsOverlay}
            onFocusComment={setFocusedCommentId}
            onDirty={() => edStore.setTabState(openPath, "dirty")}
            onClose={() => {
              setCommentsPanelOpen(false);
              setFocusedCommentId(null);
            }}
          />
        )}
      </div>
      {activeLinkPop && (
        <div
          className="ed-link-action-pop"
          role="dialog"
          aria-label="超链接操作"
          style={{ left: activeLinkPop.left, top: activeLinkPop.top }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <span className="ed-link-action-href" title={activeLinkPop.href}>
            {activeLinkPop.href}
          </span>
          <button
            type="button"
            className="ed-link-action-btn primary"
            title="打开链接（也可按住 ⌘/Ctrl 点击）"
            onClick={() => {
              navigateHyperlink(activeLinkPop.href);
              setActiveLinkPop(null);
            }}
          >
            打开 ↗
          </button>
          <button
            type="button"
            className="ed-link-action-btn"
            title="复制链接地址"
            onClick={() => {
              void navigator.clipboard?.writeText(activeLinkPop.href);
              setLinkCopied(true);
            }}
          >
            {linkCopied ? "已复制" : "复制"}
          </button>
          <button
            type="button"
            className="ed-link-action-btn"
            title="移除超链接"
            onClick={() => {
              editor?.chain().focus().extendMarkRange("link").unsetLink().run();
              setActiveLinkPop(null);
            }}
          >
            移除
          </button>
        </div>
      )}
      <TableMoveControls
        editor={editor}
        enabled={!loading}
        onProperties={setPropsPanel}
      />
      <ImageMoveControls
        editor={editor}
        enabled={!loading}
        onProperties={setPropsPanel}
        onEditFunctionPlot={(pos, specJson) => {
          try {
            const parsed = JSON.parse(specJson) as FunctionPlotSpec;
            if (parsed && typeof parsed.expressions === "string") {
              setEditingFnPlot({ pos, spec: parsed });
            }
          } catch {
            // 忽略非法 JSON 规格
          }
        }}
        onEditVisualDiagram={(pos, spec) => {
          setEditingVisual({ pos, spec });
        }}
      />
      <FunctionPlotDialog
        open={Boolean(editingFnPlot)}
        initialSpec={editingFnPlot?.spec ?? null}
        onClose={() => setEditingFnPlot(null)}
        onInsert={async (svg, spec, pngDataUrl) => {
          if (!editingFnPlot) return;
          await commitFnPlotUpdate(
            editingFnPlot.pos,
            spec ?? editingFnPlot.spec,
            svg,
            pngDataUrl ?? null,
          );
          setEditingFnPlot(null);
        }}
      />
      <VisualDiagramDialog
        open={Boolean(editingVisual && editingVisual.spec.kind !== "abc")}
        initialSpec={editingVisual?.spec ?? null}
        onClose={() => setEditingVisual(null)}
        onSubmit={async ({ kind, spec, alt, dataUrl, width }) => {
          if (!editingVisual) return;
          await commitVisualUpdate(editingVisual.pos, { kind, spec, alt }, dataUrl, width);
          setEditingVisual(null);
        }}
      />
      <MusicScoreDialog
        open={Boolean(editingVisual && editingVisual.spec.kind === "abc")}
        initialSpec={editingVisual?.spec ?? null}
        onClose={() => setEditingVisual(null)}
        onSubmit={async ({ kind, spec, alt, dataUrl, width }) => {
          if (!editingVisual) return;
          await commitVisualUpdate(editingVisual.pos, { kind, spec, alt }, dataUrl, width);
          setEditingVisual(null);
        }}
      />
      <ChartDataModal
        open={editingChartDataPos !== null}
        attrs={
          editingChartDataPos !== null && editor
            ? ((editor.state.doc.nodeAt(editingChartDataPos)?.attrs as Partial<ChartAttrs>) ?? null)
            : null
        }
        onClose={() => setEditingChartDataPos(null)}
        onApply={(patch) => {
          if (!editor || editingChartDataPos === null) return;
          const targetNode = editor.state.doc.nodeAt(editingChartDataPos);
          if (!targetNode || targetNode.type.name !== "columnChart") return;
          const tr = editor.state.tr.setNodeMarkup(editingChartDataPos, undefined, {
            ...targetNode.attrs,
            ...patch,
          });
          try {
            tr.setSelection(NodeSelection.create(tr.doc, editingChartDataPos));
          } catch {
            // ignore
          }
          editor.view.dispatch(tr);
        }}
      />
      <ChartQuickPopover
        action={chartQuickPop?.action ?? null}
        rect={chartQuickPop?.rect ?? null}
        attrs={
          chartQuickPop && editor
            ? ((editor.state.doc.nodeAt(chartQuickPop.pos)?.attrs as Partial<ChartAttrs>) ?? null)
            : null
        }
        onClose={() => setChartQuickPop(null)}
        onPatch={(patch) => {
          if (!editor || !chartQuickPop) return;
          const targetNode = editor.state.doc.nodeAt(chartQuickPop.pos);
          if (!targetNode || targetNode.type.name !== "columnChart") return;
          const tr = editor.state.tr.setNodeMarkup(chartQuickPop.pos, undefined, {
            ...targetNode.attrs,
            ...patch,
          });
          try {
            tr.setSelection(NodeSelection.create(tr.doc, chartQuickPop.pos));
          } catch {
            // ignore
          }
          editor.view.dispatch(tr);
        }}
      />
      <EditorStatusBar
        editor={editor}
        tabState={tabState}
        converting={converting}
        styleNotices={styleNotices}
        zoom={zoom}
        onZoomIn={() => setZoom(stepZoom(zoom, ZOOM.step))}
        onZoomOut={() => setZoom(stepZoom(zoom, -ZOOM.step))}
        onZoomReset={() => setZoom(ZOOM.default)}
        onZoomChange={(value) => setZoom(value)}
        editFormat={editFormat}
        sourceView={sourceView}
        sourceText={sourceView ? sourceViewText : undefined}
        onSave={() => { void saveCurrent(); }}
      />
      {editFormat === "html" && (
        <>
          <ObjectFloatingToolbar editor={editor} onProperties={setPropsPanel} />
          <ObjectPropertiesPanel editor={editor} pos={propsPanel} onClose={() => setPropsPanel(null)} />
        </>
      )}
      <PasteOptionsChip
        editor={editor}
        enabled={!loading && !sourceView && editFormat === "html"}
      />
      <InlineAssistPopover onGenerate={generateInline} onApply={applyInline} onDismiss={dismissAssist} />
      <AutocompleteOverlay
        onPick={pickAutocomplete}
        onDismiss={dismissAssist}
        isKeyboardScope={isAssistKeyboardScope}
      />
      {docLocked && paperPrefs?.docPasswordHash && (
        <DocLockOverlay
          passwordHash={paperPrefs.docPasswordHash}
          onUnlocked={() => setDocLocked(false)}
        />
      )}
      {ctxMenu && ctxMenuItems && (
        <ContextMenu items={ctxMenuItems} x={ctxMenu.x} y={ctxMenu.y} onClose={() => setCtxMenu(null)} />
      )}
    </div>
  );
}
