import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import {
  agentListPptxCards,
  agentPromotePptxOnOpen,
  agentReproposePptxCard,
  applyPptxOps,
  closePptxSession,
  getPptxRenderBytes,
  getPptxSlideParts,
  openPptxSession,
  redoPptx,
  undoPptx,
  type PptxOp,
  type PptxReviewCard,
  type PptxSessionSnapshot,
  type SlideObjectProjection,
} from "../../services/docServicePptx";
import {
  getPptxV2Session,
  patchPptxPreviewSlideParts,
  refreshPptxPreviewIncremental,
  setPptxV2BaseSession,
} from "../../pptxEngine";
import { emuToPx } from "../prv/pptxSlideRenderer";
import { retainEmbeddedFonts } from "../../documentLayout/embeddedFonts";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import {
  notifyDiffHostReady,
  registerDiffHostAdapter,
  subscribeDiffHostReady,
  type DiffAnchor,
  type LocateOutcome,
} from "../../diffCore";
import { openExternal } from "../../services/prvService";
import { executeCommand, formatShortcut, isImeComposing, registerCommands } from "../../services/commandRegistry";
import { edStore, useEdStore } from "../../store/edStore";
import { ContextMenu, type ContextMenuEntry } from "../ui/ContextMenu";
import { ZOOM, clampZoom, stepZoom } from "./zoom";
import { computeAddedRanges, type UnsavedChangeItem, type UnsavedChangesController } from "./unsavedChangesModel";
import {
  objectKey,
  type PptxContextTab,
  type PptxLeftRailMode,
  type PptxRibbonTab,
  type PptxRightDrawerMode,
} from "./pptx/types";
import { PptxRibbon, detectContextTab, type PptxExportKind } from "./pptx/PptxRibbon";
import { pptxNavStore } from "../../store/pptxNavStore";
import {
  acceptDiff,
  rejectDiff,
  syncPptxReviewCardsToDeStore,
} from "../../services/deService";
import { SlideCanvasStage } from "./pptx/SlideCanvasStage";
import { SlideInspectorDrawer } from "./pptx/SlideInspectorDrawer";
import { SlideNotesDrawer } from "./pptx/SlideNotesDrawer";
import {
  SlideshowOverlay,
  buildSlideshowPlaylist,
  parseSlideAnimations,
  type SlideAnimationPlan,
} from "./pptx/SlideshowOverlay";
import {
  PptxExportError,
  buildPdfFromJpegPages,
  dataUrlToBytes,
  delay,
  downloadBytes,
  downloadDataUrl,
  emuSlideSizeToPoints,
  exportBaseName,
  nextPaint,
  planSlideExport,
  rasterizeSlideFromDom,
  type PdfPageJpeg,
} from "./pptx/pptxExport";
import { ChartDataModal } from "./pptx/ChartDataModal";
import { findMatchingSlideElement } from "./pptx/elementMatch";
import { mergeIncrementalPreviewDeck } from "./pptx/incrementalPreview";
import { startTurn } from "../../services/agService";
import { PptxInlineAiPopover, resolvePptxAiScope, type PptxAiScope } from "./pptx/PptxInlineAiPopover";
import { PptxAiOutlineDialog, type OutlineInsertPosition } from "./pptx/PptxAiOutlineDialog";
import { buildInlineRewritePrompt, buildOutlineAiPrompt } from "./pptx/aiPrompts";
import { parseOutlineMarkdown } from "./pptx/outlineMarkdown";
import { THEME_PRESETS } from "./pptx/PptxRibbon";
import { isSelectionStale, shouldUseFastPatch } from "./pptx/syncGuards";
import {
  alignBoxes,
  boundingBox,
  buildGeometryBatchOps,
  distributeBoxes,
  planClipboardPaste,
  type AlignMode,
  type DistributeAxis,
} from "./pptx/canvasMath";
import { buildFormatPainterOps, type RunTextStylePatch } from "./pptx/textEditMath";

/** `binder:pptx-session-changed`（Tauri 事件与 DOM CustomEvent 共用）载荷。 */
type PptxSessionChangedPayload = {
  sessionId?: string;
  relPath?: string;
  path?: string;
  revision?: number;
  dirty?: boolean;
  affectedSlideParts?: string[];
  fullReloadNeeded?: boolean;
};

/** `binder:pptx-proposals-changed` 载荷：后端用 `path`，deService DOM 事件同样用 `path`。 */
type PptxProposalsChangedPayload = {
  relPath?: string;
  path?: string;
  diffIds?: string[];
};

/**
 * 粘贴大纲 → AG 回合提示词（纯函数）。
 *
 * 弹窗只负责收集文本，不得在前端直接调用 `commitOps`：大纲页必须由 AG 经
 * `pptx_edit`（Rust `doc.pptx_agent_submit_batch` + `doc.pptx_agent_finalize_turn`）
 * 聚合成 DE PendingDiff 审阅卡，用户逐条接受/拒绝后才进入保存链。
 */
function buildPastedOutlinePrompt(args: {
  relPath: string;
  slides: Array<{ title: string; bullets: string[] }>;
  insertAfterSlidePart?: string;
}): string {
  const { relPath, slides, insertAfterSlidePart } = args;
  const op = {
    kind: "generate_outline_slides",
    slides,
    ...(insertAfterSlidePart ? { insertAfterSlidePart } : {}),
  };
  return [
    "【PPTX 粘贴大纲入库任务】",
    "用户已给出完整大纲。请原样转成幻灯片，不要扩写、改写或删除标题与要点。",
    `目标文件：${relPath}`,
    `插入位置：${insertAfterSlidePart ? `页 ${insertAfterSlidePart} 之后` : "文稿末尾"}`,
    "执行要求：只调用 pptx_edit 一次，传 relPath、ops 与 finalize=true（封口生成单张 DiffCard），禁止任何其他写盘方式；本批只包含下面这一条 op：",
    JSON.stringify(op, null, 2),
    "finalize=true 后由 DE 生成待裁决审阅卡；不要自行保存，由用户整卡接受或拒绝。",
    "如果 pptx_edit 回执带阻断诊断，按诊断修复后重试一次；仍失败则如实结束并说明原因，不得伪造成功。",
  ].join("\n");
}

/**
 * SlideCanvasStage 为每个形状节点渲染 `data-testid="pptx-obj-<shapeId>"`（见 SlideCanvasStage）。
 * React 状态提交后才会有目标节点，因此用 rAF 重试 3 帧。
 */
function scrollPptxShapeIntoView(shapeId: string): void {
  if (typeof document === "undefined" || typeof window === "undefined") return;
  const escaped = shapeId.replace(/["\\]/g, "\\$&");
  const selector = `[data-testid="pptx-obj-${escaped}"]`;
  let attempts = 0;
  const tryScroll = () => {
    const node = document.querySelector<HTMLElement>(selector);
    if (node) {
      node.scrollIntoView?.({ block: "center", inline: "center" });
      return;
    }
    attempts += 1;
    if (attempts < 3) {
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(tryScroll);
      } else {
        window.setTimeout(tryScroll, 16);
      }
    }
  };
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(tryScroll);
  } else {
    window.setTimeout(tryScroll, 0);
  }
}

/** 锚点 shapeId 可能是 `slidePart::groupPath/shapeId` 复合键；取末段真实 shapeId。 */
function normalizePptxShapeId(rawShapeId: string): string {
  const afterSep = rawShapeId.includes("::")
    ? rawShapeId.slice(rawShapeId.lastIndexOf("::") + 2)
    : rawShapeId;
  const lastSlash = afterSep.lastIndexOf("/");
  return lastSlash >= 0 ? afterSep.slice(lastSlash + 1) : afterSep;
}

/**
 * BPptx 演示文稿编辑器宿主（`*.draft.pptx` · TERM-DOC-006 · Route A 纯 Rust DOC 唯一写入权威）。
 * 复用 `pptx-parser` / `PptxSlideView` 底图、`EditorStatusBar` 与 `edSessionAdapter` 单飞写回；
 * 全部编辑操作经 Rust `doc.pptx_apply_ops` / `undo` / `redo` 原子执行并通过 `pptx_validator` 硬校验落盘。
 */
/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-DOC-006
 * boundary: in=bpptxDraftRelPath | out=interactiveSlideCanvasAndSurgicalSave | does_not=modify_native_pptx_or_require_tiptap
 */
export function PptxEditor({ path }: { path: string }) {
  const { openPath: activePath } = useEdStore();
  const sessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  const v2Session = useMemo(() => {
    void sessionVersion;
    return getPptxV2Session(path);
  }, [path, sessionVersion]);

  const [rustSnap, setRustSnap] = useState<PptxSessionSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [savedOnce, setSavedOnce] = useState(false);
  // DEF-R2-P2-02: brief 已保存 confirmation after a successful ⌘S.
  const [justSaved, setJustSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(ZOOM.default);
  const [reloadToken, setReloadToken] = useState(0);
  const [reviewCards, setReviewCards] = useState<PptxReviewCard[]>([]);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [defaultPresenterMode, setDefaultPresenterMode] = useState(false);
  const [chartModalOpen, setChartModalOpen] = useState(false);
  // Presentation cursor is seeded at open time so a show never rewrites the editor's page (S6).
  const [slideshowStartIndex, setSlideshowStartIndex] = useState(0);
  // 逐页动画计划：打开放映时经 getPptxSlideParts 拉取 <p:timing> 解析（失败则只播切页过渡）。
  const [slideshowPlans, setSlideshowPlans] = useState<
    ReadonlyArray<SlideAnimationPlan | undefined>
  >([]);
  // 真导出管线（PNG/PDF）：进度、错误与并发闸门。
  const [exportBusy, setExportBusy] = useState(false);
  const [exportNotice, setExportNotice] = useState<{
    kind: "progress" | "done" | "error";
    message: string;
  } | null>(null);
  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const exportBusyRef = useRef(false);
  // ⌘K 内联 AI 与 AI 大纲入口：只发起真实 AG 回合，结果仍走 PendingDiff 审阅卡。
  const [aiScope, setAiScope] = useState<PptxAiScope | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineBusy, setOutlineBusy] = useState(false);
  const [outlineStatus, setOutlineStatus] = useState<string | null>(null);
  const [outlineError, setOutlineError] = useState<string | null>(null);
  const [multiSelectedKeys, setMultiSelectedKeys] = useState<string[]>([]);
  const [canvasMenu, setCanvasMenu] = useState<{ x: number; y: number; objectKey: string | null } | null>(null);
  const [activeRibbonTab, setActiveRibbonTab] = useState<PptxRibbonTab | PptxContextTab>("home");
  const [leftRailMode, setLeftRailMode] = useState<PptxLeftRailMode>("thumbnails");
  const [rightDrawerMode, setRightDrawerMode] = useState<PptxRightDrawerMode>("closed");
  const [notesOpen, setNotesOpen] = useState(false);
  const [showRulers, setShowRulers] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [findReplaceOpen, setFindReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findStatus, setFindStatus] = useState("");
  const [ribbonOverlayHeight, setRibbonOverlayHeight] = useState(0);
  const [stageViewport, setStageViewport] = useState<{ w: number; h: number } | null>(null);
  const [unsavedHighlightOn, setUnsavedHighlightOn] = useState(false);
  const [focusedUnsavedId, setFocusedUnsavedId] = useState<string | null>(null);
  const inlineCommitRef = useRef<(() => Promise<void>) | null>(null);
  const savedBaselineRef = useRef<
    Map<string, { text: string; x: number; y: number; cx: number; cy: number; rot: number }>
  >(new Map());
  const baselineInitPathRef = useRef<string | null>(null);

  const rustSessionIdRef = useRef<string | null>(null);
  const rustSnapRef = useRef<PptxSessionSnapshot | null>(null);
  rustSnapRef.current = rustSnap;
  const isMountedRef = useRef(true);
  const commitOpsRef = useRef<(ops: PptxOp[]) => void>(() => {});
  const slideSizeRef = useRef<{ cx: number; cy: number }>({ cx: 12192000, cy: 6858000 });
  const v2SessionRef = useRef(v2Session);
  v2SessionRef.current = v2Session;
  const saving = isExternalSessionSaving(path);

  // DiffCore P2：注册 pptx 宿主适配器，按 slideIndex / slideId / shapeId 原生定位并广播就绪信号
  useEffect(() => {
    return registerDiffHostAdapter({
      hostKind: "pptx",
      previewMode: "isolated_overlay",
      isReady: (relPath: string) => relPath === path && Boolean(rustSnapRef.current),
      onReady: (listener) => subscribeDiffHostReady("pptx", listener),
      locate: async (relPath: string, anchor: DiffAnchor): Promise<LocateOutcome> => {
        if (relPath !== path) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        const snap = rustSnapRef.current;
        if (!snap) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        if (anchor.kind === "document_scope") {
          return { status: "located_document", domain: anchor.domain };
        }
        if (anchor.kind !== "pptx_shape") {
          return { status: "located_document" };
        }
        const slides = snap.projection.slides ?? [];
        if (slides.length === 0) {
          return { status: "anchor_lost", triedTargets: [`slide:${anchor.slideIndex}`] };
        }
        // 冻结锚点契约 `{ slidePart, slideIndex, shapeId }`：DiffCore 目前把 slidePart 放在
        // `slideId`（deService 构造），未来也可能直接给 `slidePart`，两者都接受。
        const extendedAnchor = anchor as typeof anchor & { slidePart?: string };
        const anchorSlidePart = (extendedAnchor.slidePart ?? anchor.slideId ?? "").trim();
        const triedTargets: string[] = [];
        if (anchorSlidePart) triedTargets.push(`part:${anchorSlidePart}`);
        if (Number.isInteger(anchor.slideIndex)) triedTargets.push(`slide:${anchor.slideIndex}`);

        // 1) 稳定键 slidePart 优先：重排后 slideIndex 可能漂移，不能先按位置跳。
        let targetIdx = anchorSlidePart
          ? slides.findIndex((s) => s.slidePart === anchorSlidePart)
          : -1;
        // 2) 仅当没有 slidePart（旧锚点）或该位置的投影仍是同一部件时才信任位置回退；
        //    否则宁可报 not-found，也不静默跳到另一页。
        if (targetIdx < 0) {
          const indexCandidate =
            Number.isInteger(anchor.slideIndex) && anchor.slideIndex >= 0
              ? slides[anchor.slideIndex]
              : undefined;
          if (
            indexCandidate &&
            (!anchorSlidePart || indexCandidate.slidePart === anchorSlidePart)
          ) {
            targetIdx = anchor.slideIndex;
          }
        }
        if (targetIdx < 0 || targetIdx >= slides.length) {
          return {
            status: "anchor_lost",
            triedTargets:
              triedTargets.length > 0 ? triedTargets : [`slide:${anchor.slideIndex}`],
          };
        }
        setActiveIndex(targetIdx);
        if (anchor.shapeId) {
          const targetSlide = slides[targetIdx];
          const rawShapeId = anchor.shapeId;
          const bareShapeId = normalizePptxShapeId(rawShapeId);
          const match = targetSlide?.objects.find((o) => {
            const compositeKey = objectKey(o);
            return (
              compositeKey === rawShapeId ||
              o.refId.shapeId === rawShapeId ||
              o.refId.shapeId === bareShapeId
            );
          });
          if (!match) {
            return {
              status: "anchor_lost",
              triedTargets: [...triedTargets, `shape:${rawShapeId}`],
            };
          }
          // Selection keys are composite (`slidePart::groupPath/shapeId`); a bare shapeId can
          // never match, so every writer — including DiffCore — must use objectKey().
          setSelectedKey(objectKey(match));
          scrollPptxShapeIntoView(match.refId.shapeId);
          return {
            status: "located",
            resolvedTarget: `slide:${targetIdx}#${match.refId.shapeId}`,
          };
        }
        return { status: "located", resolvedTarget: `slide:${targetIdx}` };
      },
    });
  }, [path]);

  useEffect(() => {
    if (!rustSnap) return;
    notifyDiffHostReady("pptx", path);
  }, [path, rustSnap]);

  const syncRustRenderToV2Store = useCallback(
    async (
      snap: PptxSessionSnapshot,
      opts?: { projectionMayBeStale?: boolean },
    ) => {
      const prevEntry = getPptxV2Session(path);
      const prevPreviewDeck = prevEntry?.previewDeck;
      const prevSlideOrder = prevPreviewDeck?.deck.slides.map((s) => s.path) ?? [];
      // 事件驱动补丁没有新的 projection 可比对页序；若 affectedSlideParts 出现投影里不存在
      // 的新页（add/duplicate/import）、或一次触及全部页面（reorder/deck 级），
      // 视为结构变更并退回整包解析，避免局部补丁停留在旧页序。
      const projectedParts = new Set(snap.projection.slides.map((s) => s.slidePart));
      const staleStructural =
        opts?.projectionMayBeStale === true &&
        snap.affectedSlideParts.length > 0 &&
        (snap.affectedSlideParts.some(
          (part) => !part.startsWith("ppt/slides/slide") || !projectedParts.has(part),
        ) ||
          (snap.projection.slides.length > 1 &&
            snap.affectedSlideParts.length >= snap.projection.slides.length));
      // Fast patching assumes the cached preview already has the final slide order; a reorder
      // keeps the slide count identical, so compare the actual order as well (S3).
      const canFastPatch =
        Boolean(prevEntry && prevPreviewDeck?.archive) &&
        !staleStructural &&
        shouldUseFastPatch({
          hasArchive: Boolean(prevPreviewDeck?.archive),
          affectedSlideParts: snap.affectedSlideParts,
          prevSlidePaths: prevSlideOrder,
          nextProjection: snap.projection,
        });

      if (canFastPatch && prevEntry && prevPreviewDeck) {
        try {
          const delta = await getPptxSlideParts(snap.sessionId, snap.affectedSlideParts);
          if (!isMountedRef.current) return;
          // Only patch when the fetched parts belong to the revision we are about to publish;
          // otherwise a concurrent commit/undo could be overwritten by stale slide XML (S4).
          // A requested part missing from the payload means the slide was deleted → full refresh.
          const partsComplete = snap.affectedSlideParts.every((part) => part in delta.parts);
          if (
            delta.revision === snap.revision &&
            delta.mediaCount === prevPreviewDeck.mediaCount &&
            partsComplete
          ) {
            const patchedDeck = patchPptxPreviewSlideParts(
              prevPreviewDeck,
              delta.parts,
              snap.affectedSlideParts,
            );
            if (patchedDeck) {
              const entry = setPptxV2BaseSession(
                path,
                prevEntry.baseBytes,
                snap.baseSha256,
                patchedDeck,
              );
              entry.rustSessionId = snap.sessionId;
              entry.dirty = snap.dirty;
              if (isMountedRef.current) setRustSnap(snap);
              return;
            }
          }
        } catch {
          /* fall back to full bytes fetch when slide-parts IPC is unavailable */
        }
      }

      const { bytes, revision: renderedRevision } = await getPptxRenderBytes(snap.sessionId);
      if (!isMountedRef.current) return;
      // A concurrent commit may have advanced the session while the event patch was in
      // flight; publish the bytes' own revision so the next op never sends expectedRevision
      // behind the live session.
      const publishedSnap: PptxSessionSnapshot =
        renderedRevision > snap.revision
          ? {
              ...snap,
              revision: renderedRevision,
              dirty: renderedRevision !== snap.savedRevision,
            }
          : snap;
      const rawPreviewDeck = await refreshPptxPreviewIncremental(
        prevPreviewDeck,
        bytes,
        snap.affectedSlideParts,
      );
      if (!isMountedRef.current) return;
      const previewDeck = mergeIncrementalPreviewDeck(
        prevPreviewDeck,
        rawPreviewDeck,
        snap.affectedSlideParts,
      );
      const entry = setPptxV2BaseSession(path, bytes, snap.baseSha256, previewDeck);
      entry.rustSessionId = snap.sessionId;
      entry.dirty = publishedSnap.dirty;
      if (isMountedRef.current) {
        setRustSnap(publishedSnap);
      }
    },
    [path],
  );

  /**
   * 事件驱动增量刷新（P0-1 / P0-2）：
   * - 只认当前 relPath；事件带 sessionId 时必须与当前 Rust 会话一致（旧事件可能不带）。
   * - 同一 revision 的迟到 / 重复事件只同步脏态，不重复拉页。
   * - fullReloadNeeded 才重建；其余按 affectedSlideParts 走既有的单页热补丁路径，
   *   不调用 setReloadToken，因此不会重新 open_session、撤销栈与手工编辑都保留。
   */
  const applyPptxSessionChanged = useCallback(
    async (detail: PptxSessionChangedPayload | undefined) => {
      if (!detail) return;
      const targetPath = detail.relPath ?? detail.path;
      if (!targetPath || targetPath !== path) return;
      const currentSessionId = rustSessionIdRef.current;
      if (detail.sessionId && detail.sessionId !== currentSessionId) return;
      const base = rustSnapRef.current;
      if (!base) return;
      if (currentSessionId && base.sessionId !== currentSessionId) return;
      if (detail.fullReloadNeeded === true) {
        setReloadToken((n) => n + 1);
        return;
      }
      const revision =
        typeof detail.revision === "number" ? detail.revision : base.revision;
      // 迟到事件（本地已有更高 revision）直接丢弃，避免把新页覆盖成旧 XML。
      if (revision < base.revision) return;
      // 后端 `dirty` 的定义就是 revision != savedRevision；旧事件缺省时按该定义推导，
      // 避免 agent 提案已把会话改脏而顶部仍显示“已保存”。
      const dirty =
        typeof detail.dirty === "boolean"
          ? detail.dirty
          : revision !== base.savedRevision;
      if (revision === base.revision) {
        // 同一修订只可能脏态变化（如 finalize 事件晚于 submit 事件）。
        if (dirty !== base.dirty) {
          setRustSnap({ ...base, dirty });
          const entry = getPptxV2Session(path);
          if (entry) entry.dirty = dirty;
        }
        return;
      }
      const affectedSlideParts = Array.isArray(detail.affectedSlideParts)
        ? detail.affectedSlideParts
        : [];
      const nextSnap: PptxSessionSnapshot = {
        ...base,
        revision,
        dirty,
        affectedSlideParts,
      };
      if (affectedSlideParts.length === 0) {
        // 没有可重放的页面时仅同步修订/脏态，避免无谓的整包 IPC。
        setRustSnap(nextSnap);
        const entry = getPptxV2Session(path);
        if (entry) entry.dirty = dirty;
        return;
      }
      try {
        await syncRustRenderToV2Store(nextSnap, { projectionMayBeStale: true });
      } catch {
        // 局部补丁失败保留上一修订；下一次 apply/undo 快照或 doc-restored 会收敛。
      }
    },
    [path, syncRustRenderToV2Store],
  );

  const refreshReviewCards = useCallback(async () => {
    try {
      const cards = await agentListPptxCards(path);
      if (isMountedRef.current) {
        setReviewCards(cards);
        syncPptxReviewCardsToDeStore(path, cards, true);
      }
    } catch {
      /* ignore when workspace not ready */
    }
  }, [path]);

  const resolvePptxCard = useCallback(
    (diffId: string, decision: "accept" | "reject") => {
      const action = decision === "accept" ? acceptDiff(diffId) : rejectDiff(diffId);
      void action
        .then(() => {
          // P0-2：拒绝不再无条件 setReloadToken。deService 会把
          // `doc.pptx_agent_resolve_card` 返回的 session / affectedSlideParts /
          // fullReloadNeeded 转成 `binder:pptx-session-changed`；上面的监听按页补丁并保留
          // 撤销栈，仅 fullReloadNeeded === true 时才重建。
          return refreshReviewCards();
        })
        .catch((e: { message?: string }) =>
          setErrorMsg(e?.message ?? (decision === "accept" ? "接受失败" : "拒绝失败")),
        );
    },
    [refreshReviewCards],
  );

  useEffect(() => {
    const onDocRestored = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path === path) {
        setReloadToken((n) => n + 1);
      }
    };
    window.addEventListener("binder:doc-restored", onDocRestored);
    return () => window.removeEventListener("binder:doc-restored", onDocRestored);
  }, [path]);

  useEffect(() => {
    let alive = true;
    const unlisteners: Array<() => void> = [];
    const keepUnlisten = (fn: () => void) => {
      if (alive) unlisteners.push(fn);
      else fn();
    };
    const onSessionChanged = (payload: PptxSessionChangedPayload | undefined) => {
      if (!alive) return;
      void applyPptxSessionChanged(payload);
    };
    const onProposalsChanged = (payload: PptxProposalsChangedPayload | undefined) => {
      if (!alive) return;
      const targetPath = payload?.relPath ?? payload?.path;
      if (targetPath && targetPath !== path) return;
      // 提案裁决/到达只刷新审阅卡，不重载演示文稿。
      void refreshReviewCards();
    };

    // DOM CustomEvent（deService / 其它前端服务派发）。
    const onDomSessionChanged = (event: Event) => {
      onSessionChanged((event as CustomEvent<PptxSessionChangedPayload>).detail);
    };
    const onDomProposalsChanged = (event: Event) => {
      onProposalsChanged((event as CustomEvent<PptxProposalsChangedPayload>).detail);
    };
    window.addEventListener("binder:pptx-session-changed", onDomSessionChanged);
    window.addEventListener("binder:pptx-proposals-changed", onDomProposalsChanged);

    // 历史事件 `pptx-session-updated` 与 `binder:pptx-session-changed` 由后端同批发射：
    // 统一交给增量补丁，既保留原监听行为，又不再整包重载。
    void listen<PptxSessionChangedPayload>("pptx-session-updated", (ev) => {
      if (!alive || ev.payload?.relPath !== path) return;
      onSessionChanged(ev.payload);
      void refreshReviewCards();
    })
      .then(keepUnlisten)
      .catch(() => {});
    void listen<PptxSessionChangedPayload>("binder:pptx-session-changed", (ev) => {
      onSessionChanged(ev.payload);
    })
      .then(keepUnlisten)
      .catch(() => {});
    void listen<PptxProposalsChangedPayload>("binder:pptx-proposals-changed", (ev) => {
      onProposalsChanged(ev.payload);
    })
      .then(keepUnlisten)
      .catch(() => {});
    void listen<{ relPath?: string }>("pptx-review-updated", (ev) => {
      if (!alive || ev.payload?.relPath !== path) return;
      setAiStatus((prev) =>
        prev ? "提案已到达：请在画布审阅卡接受或拒绝" : prev,
      );
      setOutlineStatus((prev) =>
        prev ? "大纲提案已到达：请在审阅卡接受或拒绝" : prev,
      );
      void refreshReviewCards();
    })
      .then(keepUnlisten)
      .catch(() => {});
    return () => {
      alive = false;
      window.removeEventListener("binder:pptx-session-changed", onDomSessionChanged);
      window.removeEventListener("binder:pptx-proposals-changed", onDomProposalsChanged);
      for (const unlisten of unlisteners) unlisten();
    };
  }, [path, applyPptxSessionChanged, refreshReviewCards]);

  // Open Rust DOC session on mount / reloadToken change
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErrorMsg(null);
    openPptxSession(path)
      .then(async (snap) => {
        if (!alive) {
          void closePptxSession(snap.sessionId).catch(() => {});
          return;
        }
        const prevSid = rustSessionIdRef.current;
        if (prevSid && prevSid !== snap.sessionId) {
          void closePptxSession(prevSid).catch(() => {});
        }
        rustSessionIdRef.current = snap.sessionId;
        const promoted = await agentPromotePptxOnOpen(snap.sessionId, path).catch(() => ({
          promoted: false,
          revision: undefined as number | undefined,
        }));
        const effectiveSnap =
          promoted.promoted && typeof promoted.revision === "number"
            ? { ...snap, revision: promoted.revision, dirty: true }
            : snap;
        await syncRustRenderToV2Store(effectiveSnap);
        await refreshReviewCards();
        if (alive) setLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as { code?: string; message?: string };
        setErrorMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [path, reloadToken, syncRustRenderToV2Store, refreshReviewCards]);

  // Close Rust session on unmount & guard async state updates
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const sid = rustSessionIdRef.current;
      rustSessionIdRef.current = null;
      if (sid) void closePptxSession(sid).catch(() => {});
    };
  }, []);

  // Retain embedded fonts
  useEffect(() => {
    const fonts = v2Session?.previewDeck.embeddedFonts;
    if (
      !fonts?.length ||
      typeof FontFace === "undefined" ||
      typeof document === "undefined" ||
      !("fonts" in document)
    ) {
      return;
    }
    let alive = true;
    let release: (() => void) | null = null;
    const loadPromises: Promise<FontFace | null>[] = [];
    for (const ef of fonts) {
      try {
        const copy = new Uint8Array(ef.sfnt.byteLength);
        copy.set(ef.sfnt);
        const face = new FontFace(ef.typeface, copy.buffer, {
          weight: ef.style === "bold" || ef.style === "boldItalic" ? "bold" : "normal",
          style: ef.style === "italic" || ef.style === "boldItalic" ? "italic" : "normal",
        });
        loadPromises.push(face.load().catch(() => null));
      } catch {
        /* ignore unsupported embedded font subset */
      }
    }
    void Promise.all(loadPromises).then((loadedFaces) => {
      if (!alive) return;
      const valid = loadedFaces.filter((f): f is FontFace => f !== null);
      if (valid.length > 0) release = retainEmbeddedFonts(valid);
    });
    return () => {
      alive = false;
      release?.();
    };
  }, [v2Session?.previewDeck]);

  const slides = v2Session?.previewDeck.deck.slides ?? [];
  const safeIndex = Math.min(activeIndex, Math.max(0, slides.length - 1));
  const displaySlide = slides[safeIndex] ?? null;
  const activeProjSlide = rustSnap?.projection.slides[safeIndex] ?? null;

  // P0-9：宿主侧先过滤隐藏页，保证放映起始页 / 页数与可见列表一致；
  // SlideshowOverlay 内部还会按同一规则再过滤一次（防御任意调用方绕过）。
  const slideshowPlaylist = useMemo(
    () => buildSlideshowPlaylist(slides, rustSnap?.projection.slides ?? []),
    [slides, rustSnap],
  );
  const slideshowSlides = useMemo(
    () => slideshowPlaylist.map((entry) => entry.slide),
    [slideshowPlaylist],
  );
  const slideshowProjSlides = useMemo(
    () => slideshowPlaylist.map((entry) => entry.projection),
    [slideshowPlaylist],
  );

  // 对象入场动画真值：只认 Rust 会话当前 XML（doc.pptx_get_slide_parts）。
  // 拉取失败 / 无会话时不伪造计划，放映层退化为「仅切页过渡」。
  const loadSlideshowAnimationPlans = useCallback(async () => {
    const sessionId = rustSessionIdRef.current;
    const visibleSlides = slideshowPlaylist.map((entry) => entry.slide);
    if (!sessionId || visibleSlides.length === 0) {
      setSlideshowPlans([]);
      return;
    }
    try {
      const res = await getPptxSlideParts(
        sessionId,
        visibleSlides.map((slide) => slide.path),
      );
      if (!isMountedRef.current) return;
      setSlideshowPlans(visibleSlides.map((slide) => parseSlideAnimations(res.parts?.[slide.path])));
    } catch {
      // <p:timing> XML 不可用：不阻断放映，只保留切页过渡（产品降级路径）。
      if (isMountedRef.current) setSlideshowPlans([]);
    }
  }, [slideshowPlaylist]);

  const handleStartSlideshow = useCallback(
    (fromStart: boolean) => {
      if (fromStart || slideshowPlaylist.length === 0) {
        setSlideshowStartIndex(0);
      } else {
        // 当前编辑页若被隐藏，从其后第一张可见页开始，而不是落到隐藏页。
        const visibleIdx = slideshowPlaylist.findIndex((entry) => entry.sourceIndex >= safeIndex);
        setSlideshowStartIndex(
          visibleIdx >= 0 ? visibleIdx : Math.max(0, slideshowPlaylist.length - 1),
        );
      }
      setSlideshowPlans([]);
      setSlideshowOpen(true);
      void loadSlideshowAnimationPlans();
    },
    [slideshowPlaylist, safeIndex, loadSlideshowAnimationPlans],
  );

  const selectedObj = useMemo(() => {
    if (!activeProjSlide || !selectedKey) return null;
    return activeProjSlide.objects.find((o) => objectKey(o) === selectedKey) ?? null;
  }, [activeProjSlide, selectedKey]);

  useEffect(() => {
    setCanvasMenu(null);
  }, [activeIndex, path]);

  // Delete / undo / redo / slide removal can drop the selected object; clear the stale key so
  // the ribbon and canvas do not advertise a selection that no longer exists.
  useEffect(() => {
    if (!selectedKey || !activeProjSlide) return;
    if (isSelectionStale(activeProjSlide.objects, selectedKey)) {
      setSelectedKey(null);
    }
  }, [selectedKey, activeProjSlide]);

  const groupSelectedObjects = useCallback(() => {
    if (!activeProjSlide || multiSelectedKeys.length < 2) return;
    const targets = activeProjSlide.objects
      .filter(
        (obj) =>
          multiSelectedKeys.includes(objectKey(obj)) &&
          obj.rot === 0 &&
          obj.refId.groupPath.length === 0,
      )
      .map((obj) => obj.refId);
    if (targets.length < 2) return;
    setMultiSelectedKeys([]);
    void commitOpsRef.current([
      { kind: "group_objects", slidePart: activeProjSlide.slidePart, targets },
    ]);
  }, [activeProjSlide, multiSelectedKeys]);

  const ungroupSelectedObject = useCallback(() => {
    if (!selectedObj || selectedObj.refId.groupPath.length === 0) return;
    void commitOpsRef.current([
      { kind: "ungroup_objects", target: selectedObj.refId },
    ]);
  }, [selectedObj]);


  // 多对象剪贴板：一次复制/剪切整组形状、文本框、图片的快照（内存多条目），粘贴时用既有
  // 原语按同一级联偏移整体重建并一次提交。表格/图表暂不支持粘贴，会明确返回失败。
  const objectClipboardRef = useRef<
    Array<{
      obj: SlideObjectProjection;
      element: ReturnType<typeof findMatchingSlideElement>;
    }>
  >([]);
  const pasteCascadeRef = useRef(0);
  const [formatPainterSource, setFormatPainterSource] = useState<SlideObjectProjection | null>(
    null,
  );
  // Canvas 文本编辑时由 SlideCanvasStage 发布：Ribbon 字体控件优先作用于 textarea 选区。
  const runStyleApplierRef = useRef<((patch: RunTextStylePatch) => void) | null>(null);
  const applyRunStyle = useCallback((patch: RunTextStylePatch): boolean => {
    const apply = runStyleApplierRef.current;
    if (!apply) return false;
    apply(patch);
    return true;
  }, []);

  const clipboardSelection = useCallback((): SlideObjectProjection[] => {
    if (!activeProjSlide) return [];
    if (multiSelectedKeys.length >= 2) {
      return activeProjSlide.objects.filter((o) => multiSelectedKeys.includes(objectKey(o)));
    }
    return selectedObj ? [selectedObj] : [];
  }, [activeProjSlide, multiSelectedKeys, selectedObj]);

  const copySelectedObject = useCallback((): boolean => {
    if (!displaySlide) return false;
    const targets = clipboardSelection();
    if (targets.length === 0) return false;
    objectClipboardRef.current = targets.map((obj) => ({
      obj,
      element: findMatchingSlideElement(displaySlide.elements, obj),
    }));
    pasteCascadeRef.current = 0;
    return true;
  }, [clipboardSelection, displaySlide]);

  const cutSelectedObject = useCallback((): boolean => {
    const targets = clipboardSelection();
    if (targets.length === 0) return false;
    const deletable = targets.filter((obj) => obj.capabilities.includes("delete"));
    if (deletable.length === 0) return false;
    if (!copySelectedObject()) return false;
    setSelectedKey(null);
    setMultiSelectedKeys([]);
    void commitOpsRef.current(
      deletable.map((obj) => ({ kind: "delete_object", target: obj.refId })),
    );
    return true;
  }, [clipboardSelection, copySelectedObject]);

  const pasteObject = useCallback((): boolean => {
    const clip = objectClipboardRef.current;
    if (clip.length === 0 || !activeProjSlide) return false;
    const boxes = planClipboardPaste(
      clip.map(({ obj }) => ({ x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy })),
      slideSizeRef.current,
      { cascade: pasteCascadeRef.current + 1 },
    );
    const ops: PptxOp[] = [];
    clip.forEach(({ obj, element }, index) => {
      const box = boxes[index]!;
      const { x, y } = box;
      const kind = obj.refId.kind;
      if (kind === "picture") {
        const mediaRef = element && element.type === "picture" ? element.mediaRef : null;
        const dataUrl = mediaRef
          ? v2SessionRef.current?.previewDeck.mediaUrls[mediaRef]
          : undefined;
        if (!mediaRef || !dataUrl) return;
        const ext = mediaRef.toLowerCase().split(".").pop() ?? "png";
        ops.push({
          kind: "insert_picture",
          slidePart: activeProjSlide.slidePart,
          imageBase64: dataUrl,
          mediaExt: ext,
          x,
          y,
          cx: obj.cx,
          cy: obj.cy,
        });
      } else if (element?.type === "shape") {
        type InsertShapeOp = Extract<PptxOp, { kind: "insert_shape" }>;
        const preset = ((element.presetGeometry as string | undefined) ??
          "rect") as InsertShapeOp["preset"];
        ops.push({
          kind: "insert_shape",
          slidePart: activeProjSlide.slidePart,
          preset,
          x,
          y,
          cx: obj.cx,
          cy: obj.cy,
          text: obj.text ?? undefined,
          fillHex: obj.fillHex ?? undefined,
          strokeHex: obj.strokeHex ?? undefined,
        });
      } else if (kind === "textbox" || kind === "title" || element?.type === "text") {
        const direction =
          obj.textDirection && obj.textDirection !== "wordArtVert"
            ? obj.textDirection
            : undefined;
        ops.push({
          kind: "insert_textbox",
          slidePart: activeProjSlide.slidePart,
          x,
          y,
          cx: obj.cx,
          cy: obj.cy,
          text: obj.text ?? "",
          textDirection: direction,
        });
      }
    });
    if (ops.length === 0) return false;
    pasteCascadeRef.current += 1;
    void commitOpsRef.current(ops);
    return true;
  }, [activeProjSlide]);

  // 格式刷：捕获当前对象的填充/描边/文字样式，下一次点击目标对象时一次性套用；
  // 再次点击按钮或按 Esc 取消（可见状态由 Ribbon/画布提示共同呈现）。
  const toggleFormatPainter = useCallback(() => {
    setFormatPainterSource((prev) => (prev ? null : selectedObj));
  }, [selectedObj]);

  const applyFormatPainter = useCallback(
    (target: SlideObjectProjection) => {
      const source = formatPainterSource;
      if (!source) return;
      const ops = buildFormatPainterOps(source, target);
      setFormatPainterSource(null);
      if (ops.length > 0) void commitOpsRef.current(ops);
    },
    [formatPainterSource],
  );

  useEffect(() => {
    if (!formatPainterSource) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFormatPainterSource(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formatPainterSource]);

  // 对齐/分布：≥2 个对象相对选区包围盒对齐，单选保持“相对幻灯片”旧行为；
  // 分布要求 ≥3 个对象。所有 set_geometry 合并为同一批，一次撤销即可回退。
  const alignSelectedObjects = useCallback(
    (mode: AlignMode) => {
      if (!activeProjSlide) return;
      const keys =
        multiSelectedKeys.length >= 2
          ? multiSelectedKeys
          : selectedKey
            ? [selectedKey]
            : [];
      if (keys.length === 0) return;
      const targets = activeProjSlide.objects.filter(
        (obj) => keys.includes(objectKey(obj)) && obj.capabilities.includes("move_resize"),
      );
      if (targets.length === 0) return;
      const boxes = targets.map((obj) => ({ x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy }));
      const container =
        targets.length >= 2
          ? boundingBox(boxes)
          : { x: 0, y: 0, cx: slideSizeRef.current.cx, cy: slideSizeRef.current.cy };
      const ops = buildGeometryBatchOps(targets, alignBoxes(boxes, mode, container));
      if (ops.length > 0) void commitOpsRef.current(ops);
    },
    [activeProjSlide, multiSelectedKeys, selectedKey],
  );

  const distributeSelectedObjects = useCallback(
    (axis: DistributeAxis) => {
      if (!activeProjSlide || multiSelectedKeys.length < 3) return;
      const targets = activeProjSlide.objects.filter(
        (obj) =>
          multiSelectedKeys.includes(objectKey(obj)) &&
          obj.capabilities.includes("move_resize"),
      );
      if (targets.length < 3) return;
      const boxes = targets.map((obj) => ({ x: obj.x, y: obj.y, cx: obj.cx, cy: obj.cy }));
      const ops = buildGeometryBatchOps(targets, distributeBoxes(boxes, axis));
      if (ops.length > 0) void commitOpsRef.current(ops);
    },
    [activeProjSlide, multiSelectedKeys],
  );

  const commitOps = useCallback(
    async (ops: PptxOp[]) => {
      if (!rustSnap || ops.length === 0) return;
      setErrorMsg(null);
      try {
        const next = await applyPptxOps(rustSnap.sessionId, rustSnap.revision, ops);
        if (!isMountedRef.current) return;
        await syncRustRenderToV2Store(next);
      } catch (e) {
        if (!isMountedRef.current) return;
        const err = e as { message?: string };
        setErrorMsg(err?.message ?? "操作失败，已保持上一修订");
      }
    },
    [rustSnap, syncRustRenderToV2Store],
  );

  commitOpsRef.current = (ops) => void commitOps(ops);

  const openInlineAi = useCallback(() => {
    const scope = resolvePptxAiScope(selectedObj, activeProjSlide);
    if (!scope) return;
    setAiScope(scope);
    setAiStatus(null);
    setAiError(null);
    setAiBusy(false);
  }, [selectedObj, activeProjSlide]);

  const closeInlineAi = useCallback(() => {
    setAiScope(null);
    setAiBusy(false);
    setAiStatus(null);
    setAiError(null);
  }, []);

  const submitInlineAi = useCallback(
    (instruction: string) => {
      if (!aiScope) return;
      setAiBusy(true);
      setAiError(null);
      setAiStatus("已提交 AG 回合，等待审阅卡…");
      const prompt = buildInlineRewritePrompt({ relPath: path, scope: aiScope, instruction });
      void startTurn(prompt)
        .then(() => {
          if (isMountedRef.current) setAiBusy(false);
        })
        .catch((error: unknown) => {
          if (!isMountedRef.current) return;
          setAiBusy(false);
          setAiStatus(null);
          setAiError(
            (error as { message?: string })?.message ?? "AG 回合提交失败，请检查模型与权限设置",
          );
        });
    },
    [aiScope, path],
  );

  const submitOutlineAi = useCallback(
    ({ topic, pages, position, themeId }: {
      topic: string;
      pages: number;
      position: OutlineInsertPosition;
      themeId: string | null;
    }) => {
      setOutlineBusy(true);
      setOutlineError(null);
      setOutlineStatus("已提交 AG 回合，等待审阅卡…");
      const insertAfter = position === "after-current" ? activeProjSlide?.slidePart : undefined;
      const themeName = themeId
        ? THEME_PRESETS.find((theme) => theme.id === themeId)?.name ?? null
        : null;
      const prompt = buildOutlineAiPrompt({
        relPath: path,
        topic,
        pages,
        insertAfterSlidePart: insertAfter,
        themeName,
      });
      void startTurn(prompt)
        .then(() => {
          if (isMountedRef.current) setOutlineBusy(false);
        })
        .catch((error: unknown) => {
          if (!isMountedRef.current) return;
          setOutlineBusy(false);
          setOutlineStatus(null);
          setOutlineError(
            (error as { message?: string })?.message ?? "AG 回合提交失败，请检查模型与权限设置",
          );
        });
    },
    [path, activeProjSlide],
  );

  const submitOutlineMarkdown = useCallback(
    (markdown: string, position: OutlineInsertPosition) => {
      const pages = parseOutlineMarkdown(markdown);
      if (pages.length === 0) {
        setOutlineError("没有解析到有效页面：请使用 # 标题 与 - 要点");
        return;
      }
      const insertAfter =
        position === "after-current" ? activeProjSlide?.slidePart : undefined;
      const prompt = buildPastedOutlinePrompt({
        relPath: path,
        slides: pages.map((page) => ({
          title: page.title.trim(),
          bullets: page.bullets.map((bullet) => bullet.trim()).filter(Boolean),
        })),
        insertAfterSlidePart: insertAfter,
      });
      setOutlineBusy(true);
      setOutlineError(null);
      setOutlineStatus("已提交 AG 回合，等待审阅卡…");
      void startTurn(prompt)
        .then(() => {
          if (isMountedRef.current) setOutlineBusy(false);
        })
        .catch((error: unknown) => {
          // 回合启动失败/被取消：必须解除 busy 并给出原因，不能把弹窗锁在「提交中」。
          if (!isMountedRef.current) return;
          setOutlineBusy(false);
          setOutlineStatus(null);
          setOutlineError(
            (error as { message?: string })?.message ?? "AG 回合提交失败，请检查模型与权限设置",
          );
        });
    },
    [path, activeProjSlide],
  );

  // ⌘K：选中对象 → 对象作用域；无选中 → 当前页作用域。放映中与原生输入框内不拦截。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      if (event.defaultPrevented || slideshowOpen) return;
      const active = document.activeElement;
      const root = editorRootRef.current;
      if (root && active && active !== document.body && active instanceof Node && !root.contains(active)) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      const scope = resolvePptxAiScope(selectedObj, activeProjSlide);
      if (!scope) return;
      event.preventDefault();
      openInlineAi();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [slideshowOpen, selectedObj, activeProjSlide, openInlineAi]);

  // 大纲栏通过自定义事件请求打开生成弹窗（避免跨组件 prop 穿透）。
  useEffect(() => {
    const onOpenOutline = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path && detail.path !== path) return;
      setOutlineOpen(true);
      setOutlineStatus(null);
      setOutlineError(null);
    };
    window.addEventListener("binder:pptx-open-ai-outline", onOpenOutline);
    return () =>
      window.removeEventListener("binder:pptx-open-ai-outline", onOpenOutline);
  }, [path]);

  const handleUndo = useCallback(async () => {
    if (!rustSnap || rustSnap.undoDepth === 0) return;
    setErrorMsg(null);
    try {
      const next = await undoPptx(rustSnap.sessionId);
      if (!isMountedRef.current) return;
      await syncRustRenderToV2Store(next);
    } catch (e) {
      if (!isMountedRef.current) return;
      setErrorMsg((e as { message?: string })?.message ?? "撤销失败");
    }
  }, [rustSnap, syncRustRenderToV2Store]);

  const handleRedo = useCallback(async () => {
    if (!rustSnap || rustSnap.redoDepth === 0) return;
    setErrorMsg(null);
    try {
      const next = await redoPptx(rustSnap.sessionId);
      if (!isMountedRef.current) return;
      await syncRustRenderToV2Store(next);
    } catch (e) {
      if (!isMountedRef.current) return;
      setErrorMsg((e as { message?: string })?.message ?? "重做失败");
    }
  }, [rustSnap, syncRustRenderToV2Store]);

  const handleSave = useCallback(async () => {
    if (!getPptxV2Session(path) || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    // Flush the in-canvas textarea draft first so ⌘S saves exactly what the user sees.
    await inlineCommitRef.current?.();
    const outcome = await saveExternalSession(path);
    if (!isMountedRef.current) return;
    if (outcome.ok) {
      setSavedOnce(true);
      setJustSaved(true);
      setRustSnap((prev) => {
        if (prev) {
          const nextBase = new Map<string, { text: string; x: number; y: number; cx: number; cy: number; rot: number }>();
          for (const sl of prev.projection.slides) {
            for (const o of sl.objects) {
              nextBase.set(`${o.refId.slidePart}::${o.refId.shapeId}`, {
                text: o.text ?? "",
                x: o.x,
                y: o.y,
                cx: o.cx,
                cy: o.cy,
                rot: o.rot,
              });
            }
          }
          savedBaselineRef.current = nextBase;
        }
        return prev ? { ...prev, dirty: false, savedRevision: prev.revision } : prev;
      });
      setUnsavedHighlightOn(false);
      setFocusedUnsavedId(null);
      // DIFF-P1-06：保存即接受（seal_and_accept_on_save）后刷新前端审阅卡，避免顶部待审横幅残影
      void refreshReviewCards();
    } else {
      setErrorMsg(outcome.message);
    }
  }, [path, refreshReviewCards]);

  const handleMoveSlide = useCallback(
    async (delta: -1 | 1) => {
      if (!rustSnap) return;
      const parts = rustSnap.projection.slides.map((s) => s.slidePart);
      const nextIdx = safeIndex + delta;
      if (nextIdx < 0 || nextIdx >= parts.length) return;
      const reordered = [...parts];
      const [moved] = reordered.splice(safeIndex, 1);
      reordered.splice(nextIdx, 0, moved!);
      setActiveIndex(nextIdx);
      await commitOps([{ kind: "reorder_slides", orderedSlideParts: reordered }]);
    },
    [rustSnap, safeIndex, commitOps],
  );

  const handleReorderSlidesDrag = useCallback(
    async (fromIdx: number, toIdx: number) => {
      if (!rustSnap || fromIdx === toIdx) return;
      const parts = rustSnap.projection.slides.map((s) => s.slidePart);
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= parts.length || toIdx >= parts.length) return;
      const reordered = [...parts];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved!);
      setActiveIndex(toIdx);
      await commitOps([{ kind: "reorder_slides", orderedSlideParts: reordered }]);
    },
    [rustSnap, commitOps],
  );

  // SYS-IC-01：仅当前活动 PPTX 会话注册命令栈；保活隐藏实例不得覆盖活动宿主。
  useEffect(() => {
    // 生产保活：非活动会话不注册；独立/测试挂载（edStore 尚无活动路径）允许注册以验证闭环。
    if (activePath !== null && activePath !== path) return;
    const isActive = () => edStore.getSnapshot().openPath === null || edStore.getSnapshot().openPath === path;
    const canEdit = () => isActive() && !slideshowOpen;
    return registerCommands([
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "pptx",
        allowInInput: true,
        nativeMenu: true,
        when: isActive,
        run: () => { void handleSave(); },
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "pptx",
        nativeMenu: true,
        when: canEdit,
        run: () => { void handleUndo(); },
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "pptx",
        nativeMenu: true,
        when: canEdit,
        run: () => { void handleRedo(); },
      },
      {
        id: "edit.cut",
        label: "剪切",
        category: "edit",
        shortcut: formatShortcut("Mod+X"),
        scope: "pptx",
        when: canEdit,
        run: () => { cutSelectedObject(); },
      },
      {
        id: "edit.copy",
        label: "复制",
        category: "edit",
        shortcut: formatShortcut("Mod+C"),
        scope: "pptx",
        when: canEdit,
        run: () => { copySelectedObject(); },
      },
      {
        id: "edit.paste",
        label: "粘贴",
        category: "edit",
        shortcut: formatShortcut("Mod+V"),
        scope: "pptx",
        when: canEdit,
        run: () => { pasteObject(); },
      },
      {
        id: "edit.select_all",
        label: "全选",
        category: "edit",
        shortcut: "Mod+A",
        scope: "pptx",
        when: canEdit,
        run: () => {
          const objects = activeProjSlide?.objects ?? [];
          setSelectedKey(null);
          setMultiSelectedKeys(objects.map(objectKey));
        },
      },
    ]);
  }, [
    activePath,
    activeProjSlide,
    copySelectedObject,
    cutSelectedObject,
    handleRedo,
    handleSave,
    handleUndo,
    pasteObject,
    path,
    slideshowOpen,
  ]);

  // P0-2：SaveAll capture 仍在；当前 PPTX 活动时先拦截单文档 ⌘S，⇧⌘S 继续走全部保存。
  useEffect(() => {
    if (activePath !== null && activePath !== path) return;
    const onCaptureSave = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      const active = document.activeElement;
      const root = editorRootRef.current;
      if (!root || !(active === document.body || (active instanceof Node && root.contains(active)))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void executeCommand("doc.save");
    };
    window.addEventListener("keydown", onCaptureSave, true);
    return () => window.removeEventListener("keydown", onCaptureSave, true);
  }, [activePath, path]);

  // Keyboard shortcuts: Cmd/Ctrl+S, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+C/X/V,
  // Arrow nudge, Delete
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e)) return;
      if (editorRootRef.current?.closest('[aria-hidden="true"]')) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const activeTag = activeEl?.tagName;
      const inInput =
        activeTag === "INPUT" ||
        activeTag === "TEXTAREA" ||
        activeTag === "SELECT" ||
        activeEl?.isContentEditable === true;

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (!e.shiftKey && key === "s") {
          if (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
            return;
          }
          e.preventDefault();
          void handleSave();
        } else if (key === "z" && !inInput) {
          e.preventDefault();
          if (e.shiftKey) void handleRedo();
          else void handleUndo();
        } else if (!e.shiftKey && !inInput && !slideshowOpen && key === "c") {
          if (copySelectedObject()) e.preventDefault();
        } else if (!e.shiftKey && !inInput && !slideshowOpen && key === "x") {
          if (cutSelectedObject()) e.preventDefault();
        } else if (!e.shiftKey && !inInput && !slideshowOpen && key === "v") {
          if (pasteObject()) e.preventDefault();
        }
        return;
      }

      // While presenting, arrow keys page the slideshow and Delete must not mutate the deck.
      if (slideshowOpen || inInput || !selectedObj) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selectedObj.capabilities.includes("delete")) {
        e.preventDefault();
        setSelectedKey(null);
        void commitOps([{ kind: "delete_object", target: selectedObj.refId }]);
        return;
      }
      if (
        selectedObj.capabilities.includes("move_resize") &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown")
      ) {
        e.preventDefault();
        const stepEmu = e.shiftKey ? 12700 : 127000; // 1pt or 10pt
        const dx = e.key === "ArrowLeft" ? -stepEmu : e.key === "ArrowRight" ? stepEmu : 0;
        const dy = e.key === "ArrowUp" ? -stepEmu : e.key === "ArrowDown" ? stepEmu : 0;
        void commitOps([
          {
            kind: "set_geometry",
            target: selectedObj.refId,
            x: Math.max(0, selectedObj.x + dx),
            y: Math.max(0, selectedObj.y + dy),
            cx: selectedObj.cx,
            cy: selectedObj.cy,
            rot: selectedObj.rot,
          },
        ]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleSave,
    handleUndo,
    handleRedo,
    selectedObj,
    commitOps,
    slideshowOpen,
    copySelectedObject,
    cutSelectedObject,
    pasteObject,
  ]);

  const slideSize = v2Session?.previewDeck.deck.size ?? { cx: 12192000, cy: 6858000 };
  slideSizeRef.current = slideSize;
  const logicalW = Math.max(320, emuToPx(slideSize.cx));

  // 首次载入时捕获演示文稿已保存基线快照
  useEffect(() => {
    if (!rustSnap) return;
    if (baselineInitPathRef.current === path && savedBaselineRef.current.size > 0) return;
    baselineInitPathRef.current = path;
    const nextBase = new Map<string, { text: string; x: number; y: number; cx: number; cy: number; rot: number }>();
    for (const sl of rustSnap.projection.slides) {
      for (const o of sl.objects) {
        nextBase.set(`${o.refId.slidePart}::${o.refId.shapeId}`, {
          text: o.text ?? "",
          x: o.x,
          y: o.y,
          cx: o.cx,
          cy: o.cy,
          rot: o.rot,
        });
      }
    }
    savedBaselineRef.current = nextBase;
    setUnsavedHighlightOn(false);
    setFocusedUnsavedId(null);
  }, [path, rustSnap]);

  const pptxUnsaved = useMemo(() => {
    const base = savedBaselineRef.current;
    const entries: Array<{
      item: UnsavedChangeItem;
      slideIndex: number;
      objKey: string;
      obj: PptxSessionSnapshot["projection"]["slides"][number]["objects"][number];
      isNew: boolean;
      before: { text: string; x: number; y: number; cx: number; cy: number; rot: number } | null;
    }> = [];
    const slideSet = new Set<number>();
    const highlightKeys = new Set<string>();
    if (!rustSnap || base.size === 0) {
      return { entries, slideCount: 0, highlightKeys };
    }
    rustSnap.projection.slides.forEach((sl, sIdx) => {
      for (const o of sl.objects) {
        const compositeKey = `${o.refId.slidePart}::${o.refId.shapeId}`;
        const prev = base.get(compositeKey) ?? null;
        const curText = o.text ?? "";
        const isNew = !prev;
        const textChanged = !prev || prev.text !== curText;
        const geomChanged =
          !prev ||
          prev.x !== o.x ||
          prev.y !== o.y ||
          prev.cx !== o.cx ||
          prev.cy !== o.cy ||
          prev.rot !== o.rot;
        if (!isNew && !textChanged && !geomChanged) continue;

        slideSet.add(sIdx);
        highlightKeys.add(compositeKey);
        const ranges = computeAddedRanges(prev?.text ?? "", curText);
        const addedSnippets = ranges
          .map((r) => curText.slice(r.start, r.end).trim())
          .filter(Boolean);
        const addedCharCount = ranges.reduce(
          (sum, r) => sum + curText.slice(r.start, r.end).replace(/\s+/g, "").length,
          0,
        );
        const addedText =
          addedSnippets.length > 0
            ? addedSnippets.join(" … ").slice(0, 60)
            : isNew
              ? `新增对象（${o.name || "元素"}）`
              : geomChanged && !textChanged
                ? "位置 / 尺寸已调整"
                : "文本已删改";
        entries.push({
          item: {
            id: compositeKey,
            locationLabel: `第 ${sIdx + 1} 页 · ${o.name || "对象"}`,
            addedText,
            addedCharCount,
            revertable: isNew ? o.capabilities.includes("delete") : o.capabilities.includes("edit_text") || o.capabilities.includes("move_resize"),
          },
          slideIndex: sIdx,
          objKey: objectKey(o),
          obj: o,
          isNew,
          before: prev,
        });
      }
    });
    return { entries, slideCount: slideSet.size, highlightKeys };
  }, [rustSnap]);

  const focusPptxUnsaved = (id: string) => {
    const hit = pptxUnsaved.entries.find((e) => e.item.id === id);
    if (!hit) return;
    setFocusedUnsavedId(id);
    if (!unsavedHighlightOn) setUnsavedHighlightOn(true);
    setActiveIndex(hit.slideIndex);
    setSelectedKey(hit.objKey);
  };

  const revertPptxUnsaved = (id?: string) => {
    const targetId = id ?? focusedUnsavedId;
    if (!targetId) return;
    const hit = pptxUnsaved.entries.find((e) => e.item.id === targetId);
    if (!hit) return;
    const ops: PptxOp[] = [];
    if (hit.isNew) {
      if (hit.obj.capabilities.includes("delete")) {
        ops.push({ kind: "delete_object", target: hit.obj.refId });
      }
    } else if (hit.before) {
      if (hit.before.text !== (hit.obj.text ?? "") && hit.obj.capabilities.includes("edit_text")) {
        ops.push({
          kind: "set_text",
          target: hit.obj.refId,
          expectedText: hit.obj.text ?? "",
          newText: hit.before.text,
        });
      }
      if (
        (hit.before.x !== hit.obj.x ||
          hit.before.y !== hit.obj.y ||
          hit.before.cx !== hit.obj.cx ||
          hit.before.cy !== hit.obj.cy ||
          hit.before.rot !== hit.obj.rot) &&
        hit.obj.capabilities.includes("move_resize")
      ) {
        ops.push({
          kind: "set_geometry",
          target: hit.obj.refId,
          x: hit.before.x,
          y: hit.before.y,
          cx: hit.before.cx,
          cy: hit.before.cy,
          rot: hit.before.rot,
        });
      }
    }
    if (ops.length > 0) void commitOps(ops);
  };

  const pptxUnsavedController: UnsavedChangesController = {
    hasChanges: Boolean(rustSnap?.dirty ?? v2Session?.dirty) || pptxUnsaved.entries.length > 0,
    highlightEnabled: unsavedHighlightOn,
    onToggleHighlight: () => setUnsavedHighlightOn((v) => !v),
    items: pptxUnsaved.entries.map((e) => e.item),
    focusedId: focusedUnsavedId,
    summaryText: `${pptxUnsaved.entries.length} 处改动 · 涉及 ${pptxUnsaved.slideCount} 页`,
    onFocusItem: focusPptxUnsaved,
    onStep: (delta) => {
      const list = pptxUnsaved.entries;
      if (list.length === 0) return;
      const curIdx = focusedUnsavedId ? list.findIndex((e) => e.item.id === focusedUnsavedId) : -1;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : list.length - 1)
        : ((curIdx + delta) % list.length + list.length) % list.length;
      focusPptxUnsaved(list[nextIdx].item.id);
    },
    onRevertItem: revertPptxUnsaved,
    onSave: () => void handleSave(),
  };
  const logicalH = Math.max(180, emuToPx(slideSize.cy));
  const baseScale = stageViewport
    ? Math.min(1, Math.max(0.3, Math.min((stageViewport.w - 64) / logicalW, (stageViewport.h - 64) / logicalH)))
    : Math.min(1, 720 / logicalW);
  const mainScale = Math.max(0.25, Math.min(3, baseScale * zoom));
  const thumbScale = Math.max(0.1, 132 / logicalW);

  const totalChars = useMemo(() => {
    if (!rustSnap) return 0;
    let count = 0;
    for (const s of rustSnap.projection.slides) {
      for (const o of s.objects) {
        if (o.text) count += o.text.replace(/\s+/g, "").length;
      }
    }
    return count;
  }, [rustSnap]);

  const statusMetrics: StatusMetrics = {
    primaryLabel: slides.length ? `第 ${safeIndex + 1} / ${slides.length} 页` : "空白演示文稿",
    primaryTitle: `共 ${slides.length} 页幻灯片`,
    charCount: totalChars,
    formatLabel: "BPPTX",
  };

  const isDirty = Boolean(rustSnap?.dirty ?? v2Session?.dirty);

  useEffect(() => {
    if (isDirty) setJustSaved(false);
  }, [isDirty]);
  const tabState = saving ? "saving" : isDirty ? "dirty" : savedOnce ? "saved" : "normal";
  const fileName = path.split("/").pop() ?? path;

  const exportErrorMessage = (error: unknown): string => {
    if (error instanceof PptxExportError || error instanceof Error) {
      return error.message || "导出失败，请重试。";
    }
    return "导出失败，请重试。";
  };

  /**
   * 真导出管线（零系统打印弹窗 / 原生 alert / prompt）：
   * - PNG 当前页：直接栅格化主舞台已渲染的 `.pptx-slide-viewport`；
   * - PNG 全部页 / PDF：按导出计划逐页驱动 activeIndex，两帧重绘后栅格化，最后顺序下载 /
   *   组装 PDF。隐藏页与超过 60 页的批次由纯函数计划层拦截。
   */
  const runPptxExport = useCallback(
    async (kind: PptxExportKind) => {
      if (exportBusyRef.current) return;
      const allSlides = slides;
      if (allSlides.length === 0) {
        setExportNotice({ kind: "error", message: "没有可导出的幻灯片。" });
        return;
      }
      const baseName = exportBaseName(path);
      const previousIndex = safeIndex;
      const previousSelection = selectedKey;
      const resolveViewport = () =>
        editorRootRef.current?.querySelector<HTMLElement>(
          '[data-testid="pptx-canvas-stage"] .pptx-slide-viewport',
        ) ?? null;

      if (kind === "png-current") {
        exportBusyRef.current = true;
        setExportBusy(true);
        try {
          setExportNotice({ kind: "progress", message: "正在渲染当前页 PNG…" });
          await nextPaint();
          const viewport = resolveViewport();
          if (!viewport) {
            throw new PptxExportError("SLIDE_NOT_RENDERED", "画布尚未渲染完成，请稍后重试。");
          }
          const shot = await rasterizeSlideFromDom(viewport, { format: "png" });
          downloadDataUrl(shot.dataUrl, `${baseName}-p${previousIndex + 1}.png`);
          setExportNotice({
            kind: "done",
            message: `已导出当前页 PNG（${shot.widthPx}×${shot.heightPx}）。`,
          });
        } catch (error) {
          setExportNotice({ kind: "error", message: exportErrorMessage(error) });
        } finally {
          exportBusyRef.current = false;
          setExportBusy(false);
        }
        return;
      }

      const plan = planSlideExport(allSlides, rustSnap?.projection.slides ?? []);
      if (plan.error) {
        setExportNotice({ kind: "error", message: plan.error });
        return;
      }

      exportBusyRef.current = true;
      setExportBusy(true);
      const hiddenNote =
        plan.skippedHidden > 0 ? `（跳过 ${plan.skippedHidden} 张隐藏页）` : "";
      try {
        if (kind === "pdf") {
          const pages: PdfPageJpeg[] = [];
          for (let i = 0; i < plan.indexes.length; i += 1) {
            const sourceIndex = plan.indexes[i]!;
            setExportNotice({
              kind: "progress",
              message: `正在渲染第 ${i + 1}/${plan.indexes.length} 页…`,
            });
            setActiveIndex(sourceIndex);
            setSelectedKey(null);
            await nextPaint();
            const viewport = resolveViewport();
            if (!viewport) {
              throw new PptxExportError("SLIDE_NOT_RENDERED", "画布尚未渲染完成，请稍后重试。");
            }
            const shot = await rasterizeSlideFromDom(viewport, {
              format: "jpeg",
              quality: 0.9,
            });
            pages.push({
              jpegBytes: dataUrlToBytes(shot.dataUrl),
              widthPx: shot.widthPx,
              heightPx: shot.heightPx,
            });
          }
          setExportNotice({ kind: "progress", message: `正在组装 ${pages.length} 页 PDF…` });
          const pdf = buildPdfFromJpegPages(pages, emuSlideSizeToPoints(slideSize));
          downloadBytes(pdf, "application/pdf", `${baseName}.pdf`);
          setExportNotice({
            kind: "done",
            message: `已导出 PDF：${pages.length} 页${hiddenNote}。`,
          });
        } else {
          for (let i = 0; i < plan.indexes.length; i += 1) {
            const sourceIndex = plan.indexes[i]!;
            setExportNotice({
              kind: "progress",
              message: `正在导出第 ${i + 1}/${plan.indexes.length} 页 PNG…`,
            });
            setActiveIndex(sourceIndex);
            setSelectedKey(null);
            await nextPaint();
            const viewport = resolveViewport();
            if (!viewport) {
              throw new PptxExportError("SLIDE_NOT_RENDERED", "画布尚未渲染完成，请稍后重试。");
            }
            const shot = await rasterizeSlideFromDom(viewport, { format: "png" });
            downloadDataUrl(shot.dataUrl, `${baseName}-p${sourceIndex + 1}.png`);
            // 顺序下载之间留出间隔，降低 WebView 连续下载被拦截的概率。
            await delay(240);
          }
          setExportNotice({
            kind: "done",
            message: `已导出 ${plan.indexes.length} 页 PNG${hiddenNote}。`,
          });
        }
      } catch (error) {
        setExportNotice({ kind: "error", message: exportErrorMessage(error) });
      } finally {
        setActiveIndex(previousIndex);
        setSelectedKey(previousSelection);
        exportBusyRef.current = false;
        setExportBusy(false);
      }
    },
    [slides, rustSnap, path, safeIndex, slideSize, selectedKey],
  );

  const contextTab = detectContextTab(selectedObj);
  const effectiveRibbonTab: PptxRibbonTab | PptxContextTab =
    activeRibbonTab === "shape_format" ||
    activeRibbonTab === "picture_format" ||
    activeRibbonTab === "table_design" ||
    activeRibbonTab === "chart_design"
      ? (contextTab ?? "home")
      : activeRibbonTab;
  const pendingReviewCount = reviewCards.filter(
    (c) => c.status === "pending" || (c.status === "expired" && !c.successorDiffId),
  ).length;
  const activePendingCard = reviewCards.find((c) => c.status === "pending") ?? null;
  const affectedSlideParts = activePendingCard?.summary.affectedSlideParts ?? [];

  // 将 PPTX 缩略图 / 大纲导航投影发布至左侧栏 OutlinePanel，为主画布释放约 184px 视口。
  useEffect(() => {
    if (!v2Session || slides.length === 0) {
      pptxNavStore.clear(path);
      return;
    }
    pptxNavStore.set({
      path,
      mode: leftRailMode,
      slides,
      projSlides: rustSnap?.projection.slides ?? [],
      affectedSlideParts,
      activeIndex: safeIndex,
      slideSize,
      mediaUrls: v2Session.previewDeck.mediaUrls,
      thumbScale,
      onSelectSlide: (i) => {
        setActiveIndex(i);
        setSelectedKey(null);
      },
      onReorderSlides: (fromIdx, toIdx) => void handleReorderSlidesDrag(fromIdx, toIdx),
      onModeChange: setLeftRailMode,
      onAddSlide: () =>
        void commitOps([
          { kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart },
        ]),
    });
  }, [
    path,
    leftRailMode,
    v2Session,
    slides,
    rustSnap,
    affectedSlideParts,
    safeIndex,
    slideSize,
    thumbScale,
    handleReorderSlidesDrag,
  ]);

  useEffect(() => {
    return () => pptxNavStore.clear(path);
  }, [path]);

  return (
    <div
      ref={editorRootRef}
      className="ed-host pptx-editor"
      data-testid="pptx-editor"
      style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
      onContextMenu={(event) => {
        const target = event.target as HTMLElement | null;
        const objectEl = target?.closest<HTMLElement>('[data-testid^="pptx-obj-"]');
        // 仅画布区域接管右键；Ribbon/检查器输入框保留原生菜单。
        if (!objectEl && !target?.closest('[data-testid="pptx-canvas-stage"]')) return;
        const shapeId = objectEl?.getAttribute("data-testid")?.replace("pptx-obj-", "") ?? null;
        const hit = shapeId ? activeProjSlide?.objects.find((obj) => obj.refId.shapeId === shapeId) ?? null : null;
        if (hit) {
          setSelectedKey(objectKey(hit));
          setMultiSelectedKeys([]);
        } else {
          setSelectedKey(null);
          setMultiSelectedKeys([]);
        }
        event.preventDefault();
        setCanvasMenu({ x: event.clientX, y: event.clientY, objectKey: hit ? objectKey(hit) : null });
      }}
    >
      <PptxRibbon
        fileName={fileName}
        activeTab={effectiveRibbonTab}
        onSelectTab={setActiveRibbonTab}
        contextTab={contextTab}
        isDirty={isDirty}
        saving={saving}
        justSaved={justSaved}
        undoDepth={rustSnap?.undoDepth ?? 0}
        redoDepth={rustSnap?.redoDepth ?? 0}
        slideIndex={safeIndex}
        slideCount={slides.length}
        activeProjSlide={activeProjSlide}
        slideSize={slideSize}
        selectedObj={selectedObj}
        zoom={zoom}
        leftRailMode={leftRailMode}
        rightDrawerMode={rightDrawerMode}
        notesOpen={notesOpen}
        showRulers={showRulers}
        showGrid={showGrid}
        defaultPresenterMode={defaultPresenterMode}
        pendingReviewCount={pendingReviewCount}
        onSave={() => void handleSave()}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        onCommitOps={(ops) => void commitOps(ops)}
        onOpenAiOutline={() => setOutlineOpen(true)}
        multiSelectedCount={multiSelectedKeys.length}
        onGroupObjects={groupSelectedObjects}
        onUngroupObjects={ungroupSelectedObject}
        canUngroup={Boolean(selectedObj && selectedObj.refId.groupPath.length > 0)}
        onCopyObject={copySelectedObject}
        onCutObject={cutSelectedObject}
        onPasteObject={pasteObject}
        layouts={rustSnap?.layouts}
        currentLayoutPart={displaySlide?.layoutPath ?? null}
        onAlignObjects={alignSelectedObjects}
        onDistributeObjects={distributeSelectedObjects}
        formatPainterActive={formatPainterSource !== null}
        onToggleFormatPainter={toggleFormatPainter}
        onApplyRunStyle={applyRunStyle}
        onMoveSlide={(d) => void handleMoveSlide(d)}
        onClearSelection={() => setSelectedKey(null)}
        onStartSlideshow={handleStartSlideshow}
        onToggleDefaultPresenterMode={() => setDefaultPresenterMode((v) => !v)}
        onResolveActiveCard={
          activePendingCard
            ? (decision) => resolvePptxCard(activePendingCard.diffId, decision)
            : undefined
        }
        onZoomChange={(z) => setZoom(clampZoom(z))}
        onLeftRailModeChange={(mode) => {
          setLeftRailMode(mode);
          pptxNavStore.requestFocusSidebar();
        }}
        onRightDrawerModeChange={setRightDrawerMode}
        onToggleNotes={() => setNotesOpen((v) => !v)}
        onToggleRulers={() => setShowRulers((v) => !v)}
        onToggleGrid={() => setShowGrid((v) => !v)}
        onOpenFindReplace={() => setFindReplaceOpen((v) => !v)}
        onOpenChartDataModal={() => setChartModalOpen(true)}
        onExport={(kind) => void runPptxExport(kind)}
        exporting={exportBusy}
        exportStatus={exportNotice?.message ?? null}
        relPath={path}
        onRibbonOverlayHeightChange={setRibbonOverlayHeight}
        unsavedChanges={pptxUnsavedController}
        onOpenExternal={async (options) => {
          try {
            const isReveal = options?.target === "reveal";
            if (!isReveal && isDirty) {
              await handleSave();
            }
            const outcome = await openExternal(path, options);
            if (outcome.mode === "reveal") {
              return { ok: true, message: isReveal ? "已在访达中显示" : "未检测到本地演示工具，已打开文件位置" };
            }
            if (outcome.app) {
              return { ok: true, message: `已用 ${outcome.app} 打开` };
            }
            return { ok: true, message: "已在本地打开" };
          } catch (error) {
            const msg = (error as { message?: string })?.message ?? "本地打开失败";
            return { ok: false, message: msg };
          }
        }}
      />

      {errorMsg && (
        <div className="prv-error" role="alert" style={{ margin: "8px 12px" }}>
          {errorMsg}
        </div>
      )}

      {exportNotice && (
        <div
          data-testid="pptx-export-toast"
          role={exportNotice.kind === "error" ? "alert" : "status"}
          style={{
            margin: "8px 12px",
            padding: "6px 10px",
            borderRadius: "6px",
            fontSize: "12px",
            color: exportNotice.kind === "error" ? "#991b1b" : "#1e3a8a",
            background: exportNotice.kind === "error" ? "#fef2f2" : "#eff6ff",
            border: `1px solid ${exportNotice.kind === "error" ? "#fecaca" : "#bfdbfe"}`,
          }}
        >
          {exportNotice.message}
        </div>
      )}

      {reviewCards
        .filter((c) => c.status === "pending" || (c.status === "expired" && !c.successorDiffId))
        .slice(0, 1)
        .map((card) => (
          <div
            key={card.diffId}
            data-testid="pptx-review-banner"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "6px 12px",
              fontSize: "12px",
              background: card.status === "pending" ? "#eff6ff" : "#fefce8",
              borderBottom: "1px solid var(--border, #e5e7eb)",
            }}
          >
            <span>
              {card.status === "pending"
                ? `代理修改待裁决（${card.summary.batchCount ?? 1} 批 / ${card.summary.opCount ?? 1} 项操作）`
                : "检测到异常退出遗留的未裁决代理修改"}
            </span>
            {card.status === "pending" ? (
              <>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-card-accept-btn"
                  onClick={() => resolvePptxCard(card.diffId, "accept")}
                >
                  接受
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-card-reject-btn"
                  onClick={() => resolvePptxCard(card.diffId, "reject")}
                >
                  拒绝
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ed-tb-btn"
                data-testid="pptx-card-repropose-btn"
                onClick={() =>
                  void agentReproposePptxCard(card.diffId)
                    .then(() => refreshReviewCards())
                    .catch((e: { message?: string }) => setErrorMsg(e?.message ?? "重新提案失败"))
                }
              >
                重新提案
              </button>
            )}
          </div>
        ))}

      <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        {loading ? (
          <div style={{ padding: "24px" }} className="muted">
            正在加载 BPptx 演示文稿…
          </div>
        ) : !v2Session || !displaySlide ? (
          <div style={{ padding: "24px" }} className="muted">
            当前演示文稿无可显示幻灯片。
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0, position: "relative" }}>
              {findReplaceOpen && (
                <div
                  data-testid="pptx-find-replace-bar"
                  style={{
                    position: "absolute",
                    top: `${10 + ribbonOverlayHeight}px`,
                    right: "14px",
                    zIndex: 60,
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "6px 10px",
                    background: "var(--bg-card, #ffffff)",
                    border: "0.5px solid var(--rule, #cbd5e1)",
                    borderRadius: "8px",
                    boxShadow: "0 8px 24px rgba(15, 23, 42, 0.14)",
                    fontSize: "12px",
                  }}
                >
                  <input
                    type="text"
                    aria-label="跨页查找内容"
                    placeholder="跨页查找…"
                    value={findQuery}
                    onChange={(e) => {
                      setFindQuery(e.target.value);
                      setFindStatus("");
                    }}
                    style={{
                      width: "120px",
                      height: "24px",
                      padding: "0 6px",
                      border: "0.5px solid var(--rule)",
                      borderRadius: "4px",
                      fontSize: "12px",
                    }}
                  />
                  <input
                    type="text"
                    aria-label="替换为"
                    placeholder="替换为…"
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    style={{
                      width: "120px",
                      height: "24px",
                      padding: "0 6px",
                      border: "0.5px solid var(--rule)",
                      borderRadius: "4px",
                      fontSize: "12px",
                    }}
                  />
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => {
                      const q = findQuery.trim();
                      if (!q || !rustSnap) return;
                      const allSlides = rustSnap.projection.slides;
                      for (let offset = 0; offset < allSlides.length; offset += 1) {
                        const idx = (safeIndex + offset) % allSlides.length;
                        const hit = allSlides[idx]?.objects.find(
                          (o) => o.capabilities.includes("edit_text") && (o.text ?? "").includes(q),
                        );
                        if (hit) {
                          setActiveIndex(idx);
                          setSelectedKey(objectKey(hit));
                          setFindStatus(`已定位第 ${idx + 1} 页`);
                          return;
                        }
                      }
                      setFindStatus("未找到匹配项");
                    }}
                  >
                    查找
                  </button>
                  <button
                    type="button"
                    className="ed-tb-btn"
                    onClick={() => {
                      const q = findQuery.trim();
                      if (!q || !rustSnap) return;
                      const ops: PptxOp[] = [];
                      for (const sl of rustSnap.projection.slides) {
                        for (const o of sl.objects) {
                          if (o.capabilities.includes("edit_text") && o.text && o.text.includes(q)) {
                            ops.push({
                              kind: "set_text",
                              target: o.refId,
                              expectedText: o.text,
                              newText: o.text.split(q).join(replaceQuery),
                            });
                          }
                        }
                      }
                      if (ops.length === 0) {
                        setFindStatus("无匹配项可替换");
                        return;
                      }
                      void commitOps(ops);
                      setFindStatus(`已替换 ${ops.length} 处对象`);
                    }}
                  >
                    全部替换
                  </button>
                  {findStatus && (
                    <span style={{ fontSize: "11px", color: "var(--ink-4)" }}>{findStatus}</span>
                  )}
                  <button
                    type="button"
                    className="ed-tb-btn"
                    aria-label="关闭查找替换"
                    onClick={() => setFindReplaceOpen(false)}
                  >
                    ×
                  </button>
                </div>
              )}
              <SlideCanvasStage
                relPath={path}
                displaySlide={displaySlide}
                activeProjSlide={activeProjSlide}
                slideSize={slideSize}
                mediaUrls={v2Session.previewDeck.mediaUrls}
                mainScale={mainScale}
                selectedKey={selectedKey}
                showRulers={showRulers}
                showGrid={showGrid}
                ribbonOverlayHeight={ribbonOverlayHeight}
                zoom={zoom}
                onZoomChange={(z) => setZoom(clampZoom(z))}
                onViewportSizeChange={setStageViewport}
                slideKey={activeProjSlide?.slidePart ?? safeIndex}
                slideIndex={safeIndex}
                canGoPrevSlide={safeIndex > 0}
                canGoNextSlide={safeIndex < slides.length - 1}
                unsavedHighlightKeys={unsavedHighlightOn ? pptxUnsaved.highlightKeys : undefined}
                focusedUnsavedKey={unsavedHighlightOn ? focusedUnsavedId : null}
                onStepSlide={(delta) => {
                  setActiveIndex((i) => Math.max(0, Math.min(slides.length - 1, i + delta)));
                  setSelectedKey(null);
                }}
                pendingAiCard={
                  activePendingCard
                    ? {
                        diffId: activePendingCard.diffId,
                        opCount: activePendingCard.summary.opCount ?? 1,
                        affectedSlideParts: activePendingCard.summary.affectedSlideParts,
                        affectedObjectKeys: activePendingCard.summary.affectedObjectKeys,
                      }
                    : null
                }
                onSelectKey={setSelectedKey}
                onAiRewrite={openInlineAi}
                onMultiSelectedKeysChange={setMultiSelectedKeys}
                onGroupObjects={groupSelectedObjects}
                onUngroupObjects={ungroupSelectedObject}
                onCommitOps={commitOps}
                commitEditingRef={inlineCommitRef}
                onAcceptAiCard={(diffId) => resolvePptxCard(diffId, "accept")}
                onRejectAiCard={(diffId) => resolvePptxCard(diffId, "reject")}
                formatPainterActive={formatPainterSource !== null}
                onApplyFormatPainter={applyFormatPainter}
                runStyleApplierRef={runStyleApplierRef}
              />
              <SlideNotesDrawer
                open={notesOpen}
                activeProjSlide={activeProjSlide}
                onToggle={() => setNotesOpen((v) => !v)}
                onCommitOps={(ops) => void commitOps(ops)}
              />
            </div>

            <SlideInspectorDrawer
              mode={rightDrawerMode}
              onModeChange={setRightDrawerMode}
              activeProjSlide={activeProjSlide}
              selectedKey={selectedKey}
              onSelectKey={setSelectedKey}
              onCommitOps={(ops) => void commitOps(ops)}
            />
          </>
        )}
      </div>

      <EditorStatusBar
        editor={null}
        metrics={statusMetrics}
        tabState={tabState}
        converting={loading}
        zoom={zoom}
        onZoomIn={() => setZoom((z) => stepZoom(z, ZOOM.step))}
        onZoomOut={() => setZoom((z) => stepZoom(z, -ZOOM.step))}
        onZoomReset={() => setZoom(ZOOM.default)}
        onZoomChange={(z) => setZoom(clampZoom(z))}
        onSave={() => void handleSave()}
      />

      {chartModalOpen && selectedObj && selectedObj.refId.kind === "chart" && displaySlide && (
        <ChartDataModal
          chartEl={
            (() => {
              const matched = findMatchingSlideElement(displaySlide.elements, selectedObj);
              return matched && matched.type === "chart" ? matched : null;
            })()
          }
          selectedObj={selectedObj}
          onClose={() => setChartModalOpen(false)}
          onCommitOps={(ops) => void commitOps(ops)}
        />
      )}

      {slideshowOpen && displaySlide && v2Session && (
        <SlideshowOverlay
          slides={slideshowSlides}
          projSlides={slideshowProjSlides}
          slideSize={slideSize}
          mediaUrls={v2Session.previewDeck.mediaUrls}
          logicalWidth={logicalW}
          slideIndex={slideshowStartIndex}
          initialPresenterMode={defaultPresenterMode}
          animationPlans={slideshowPlans}
          onExit={() => setSlideshowOpen(false)}
        />
      )}

      {aiScope && (
        <PptxInlineAiPopover
          scope={aiScope}
          busy={aiBusy}
          status={aiStatus}
          error={aiError}
          onSubmit={submitInlineAi}
          onClose={closeInlineAi}
        />
      )}

      {outlineOpen && (
        <PptxAiOutlineDialog
          busy={outlineBusy}
          status={outlineStatus}
          error={outlineError}
          onClose={() => setOutlineOpen(false)}
          onSubmitAi={submitOutlineAi}
          onSubmitMarkdown={submitOutlineMarkdown}
        />
      )}
      {canvasMenu && (
        <ContextMenu
          items={(() => {
            const hit = canvasMenu.objectKey && activeProjSlide
              ? activeProjSlide.objects.find((obj) => objectKey(obj) === canvasMenu.objectKey) ?? null
              : null;
            const entries: ContextMenuEntry[] = [];
            if (hit) {
              entries.push(
                { type: "item", id: "pptx:copy", label: "复制", shortcut: formatShortcut("Mod+C"), onSelect: () => { copySelectedObject(); } },
                { type: "item", id: "pptx:cut", label: "剪切", shortcut: formatShortcut("Mod+X"), disabled: !hit.capabilities.includes("delete"), onSelect: () => { cutSelectedObject(); } },
                { type: "item", id: "pptx:paste", label: "粘贴", shortcut: formatShortcut("Mod+V"), disabled: objectClipboardRef.current.length === 0, onSelect: () => { pasteObject(); } },
                { type: "separator", id: "pptx:sep-edit" },
                { type: "item", id: "pptx:delete", label: "删除对象", danger: true, disabled: !hit.capabilities.includes("delete"), onSelect: () => { setSelectedKey(null); void commitOpsRef.current([{ kind: "delete_object", target: hit.refId }]); } },
                { type: "separator", id: "pptx:sep-layer" },
                { type: "item", id: "pptx:front", label: "置于顶层", onSelect: () => { void commitOpsRef.current([{ kind: "reorder_object", target: hit.refId, action: "front" }]); } },
                { type: "item", id: "pptx:forward", label: "上移一层", onSelect: () => { void commitOpsRef.current([{ kind: "reorder_object", target: hit.refId, action: "forward" }]); } },
                { type: "item", id: "pptx:backward", label: "下移一层", onSelect: () => { void commitOpsRef.current([{ kind: "reorder_object", target: hit.refId, action: "backward" }]); } },
                { type: "item", id: "pptx:back", label: "置于底层", onSelect: () => { void commitOpsRef.current([{ kind: "reorder_object", target: hit.refId, action: "back" }]); } },
                { type: "separator", id: "pptx:sep-slide" },
              );
            } else {
              entries.push({
                type: "item",
                id: "pptx:paste-empty",
                label: "粘贴",
                shortcut: formatShortcut("Mod+V"),
                disabled: objectClipboardRef.current.length === 0 || !activeProjSlide,
                onSelect: () => { pasteObject(); },
              });
              entries.push({ type: "separator", id: "pptx:sep-empty" });
            }
            entries.push({
              type: "item",
              id: "pptx:new-slide",
              label: "在当前页后新建幻灯片",
              disabled: !activeProjSlide,
              onSelect: () => {
                void commitOpsRef.current([
                  { kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart },
                ]);
              },
            });
            return entries;
          })()}
          x={canvasMenu.x}
          y={canvasMenu.y}
          onClose={() => setCanvasMenu(null)}
          ariaLabel="幻灯片右键菜单"
        />
      )}
    </div>
  );
}
