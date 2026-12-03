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
  agentResolvePptxCard,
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
import { ZOOM, clampZoom, stepZoom } from "./zoom";
import { computeAddedRanges, type UnsavedChangeItem, type UnsavedChangesController } from "./unsavedChangesModel";
import {
  objectKey,
  type PptxContextTab,
  type PptxLeftRailMode,
  type PptxRibbonTab,
  type PptxRightDrawerMode,
} from "./pptx/types";
import { PptxRibbon, detectContextTab } from "./pptx/PptxRibbon";
import { pptxNavStore } from "../../store/pptxNavStore";
import { SlideCanvasStage } from "./pptx/SlideCanvasStage";
import { SlideInspectorDrawer } from "./pptx/SlideInspectorDrawer";
import { SlideNotesDrawer } from "./pptx/SlideNotesDrawer";
import { SlideshowOverlay } from "./pptx/SlideshowOverlay";
import { ChartDataModal } from "./pptx/ChartDataModal";
import { findMatchingSlideElement } from "./pptx/elementMatch";
import { mergeIncrementalPreviewDeck } from "./pptx/incrementalPreview";

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-122, BR-ED-DATA-003-RB-ED-ED-EDIT-122
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * term_ref: TERM-DOC-006
 * boundary: in=bpptxDraftRelPath | out=interactiveSlideCanvasAndSurgicalSave | does_not=modify_native_pptx_or_require_tiptap
 */
/**
 * BPptx 演示文稿编辑器宿主（`*.draft.pptx` · TERM-DOC-006 · Route A 纯 Rust DOC 唯一写入权威）。
 * 复用 `pptx-parser` / `PptxSlideView` 底图、`EditorStatusBar` 与 `edSessionAdapter` 单飞写回；
 * 全部编辑操作经 Rust `doc.pptx_apply_ops` / `undo` / `redo` 原子执行并通过 `pptx_validator` 硬校验落盘。
 */
export function PptxEditor({ path }: { path: string }) {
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(ZOOM.default);
  const [reloadToken, setReloadToken] = useState(0);
  const [reviewCards, setReviewCards] = useState<PptxReviewCard[]>([]);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [defaultPresenterMode, setDefaultPresenterMode] = useState(false);
  const [chartModalOpen, setChartModalOpen] = useState(false);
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
  const savedBaselineRef = useRef<
    Map<string, { text: string; x: number; y: number; cx: number; cy: number; rot: number }>
  >(new Map());
  const baselineInitPathRef = useRef<string | null>(null);

  const rustSessionIdRef = useRef<string | null>(null);
  const rustSnapRef = useRef<PptxSessionSnapshot | null>(null);
  rustSnapRef.current = rustSnap;
  const isMountedRef = useRef(true);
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
        let targetIdx = anchor.slideIndex;
        if (anchor.slideId) {
          const byId = slides.findIndex(
            (s) => s.slidePart === anchor.slideId || String(s.slideIndex) === anchor.slideId,
          );
          if (byId >= 0) targetIdx = byId;
        }
        if (targetIdx < 0 || targetIdx >= slides.length) {
          return {
            status: "anchor_lost",
            triedTargets: [anchor.slideId ?? `slide:${anchor.slideIndex}`],
          };
        }
        setActiveIndex(targetIdx);
        if (anchor.shapeId) {
          setSelectedKey(anchor.shapeId);
          return { status: "located", resolvedTarget: `slide:${targetIdx}#${anchor.shapeId}` };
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
    async (snap: PptxSessionSnapshot) => {
      const prevEntry = getPptxV2Session(path);
      const prevPreviewDeck = prevEntry?.previewDeck;
      const canFastPatch =
        Boolean(prevEntry && prevPreviewDeck?.archive) &&
        snap.affectedSlideParts.length > 0 &&
        snap.affectedSlideParts.every((p) => p.startsWith("ppt/slides/slide")) &&
        prevPreviewDeck!.deck.slides.length === snap.projection.slides.length;

      if (canFastPatch && prevEntry && prevPreviewDeck) {
        try {
          const delta = await getPptxSlideParts(snap.sessionId, snap.affectedSlideParts);
          if (!isMountedRef.current) return;
          if (delta.mediaCount === prevPreviewDeck.mediaCount) {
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

      const { bytes } = await getPptxRenderBytes(snap.sessionId);
      if (!isMountedRef.current) return;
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
      entry.dirty = snap.dirty;
      if (isMountedRef.current) {
        setRustSnap(snap);
      }
    },
    [path],
  );

  const refreshReviewCards = useCallback(async () => {
    try {
      const cards = await agentListPptxCards(path);
      if (isMountedRef.current) {
        setReviewCards(cards);
      }
    } catch {
      /* ignore when workspace not ready */
    }
  }, [path]);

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
    let unlistenSession: (() => void) | undefined;
    let unlistenReview: (() => void) | undefined;
    void listen<{ relPath?: string }>("pptx-session-updated", (ev) => {
      if (!alive || ev.payload?.relPath !== path) return;
      setReloadToken((n) => n + 1);
      void refreshReviewCards();
    })
      .then((fn) => {
        if (alive) unlistenSession = fn;
        else fn();
      })
      .catch(() => {});
    void listen<{ relPath?: string }>("pptx-review-updated", (ev) => {
      if (!alive || ev.payload?.relPath !== path) return;
      void refreshReviewCards();
    })
      .then((fn) => {
        if (alive) unlistenReview = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlistenSession?.();
      unlistenReview?.();
    };
  }, [path, refreshReviewCards]);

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

  const selectedObj = useMemo(() => {
    if (!activeProjSlide || !selectedKey) return null;
    return activeProjSlide.objects.find((o) => objectKey(o) === selectedKey) ?? null;
  }, [activeProjSlide, selectedKey]);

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
    const outcome = await saveExternalSession(path);
    if (!isMountedRef.current) return;
    if (outcome.ok) {
      setSavedOnce(true);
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
    } else {
      setErrorMsg(outcome.message);
    }
  }, [path]);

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

  // Slideshow keyboard navigation (Escape / ArrowLeft / ArrowRight / Space)
  useEffect(() => {
    if (!slideshowOpen) return;
    const onSlideKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSlideshowOpen(false);
      } else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(Math.max(0, slides.length - 1), i + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onSlideKey);
    return () => window.removeEventListener("keydown", onSlideKey);
  }, [slideshowOpen, slides.length]);

  // Keyboard shortcuts: Cmd/Ctrl+S, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Arrow nudge, Delete
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const inInput = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";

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
        }
        return;
      }

      if (inInput || !selectedObj) return;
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
  }, [handleSave, handleUndo, handleRedo, selectedObj, commitOps]);

  const slideSize = v2Session?.previewDeck.deck.size ?? { cx: 12192000, cy: 6858000 };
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
  const tabState = saving ? "saving" : isDirty ? "dirty" : savedOnce ? "saved" : "normal";
  const fileName = path.split("/").pop() ?? path;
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
      className="ed-host pptx-editor"
      data-testid="pptx-editor"
      style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
    >
      <PptxRibbon
        fileName={fileName}
        activeTab={effectiveRibbonTab}
        onSelectTab={setActiveRibbonTab}
        contextTab={contextTab}
        isDirty={isDirty}
        saving={saving}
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
        onMoveSlide={(d) => void handleMoveSlide(d)}
        onClearSelection={() => setSelectedKey(null)}
        onStartSlideshow={(fromStart) => {
          if (fromStart) setActiveIndex(0);
          setSlideshowOpen(true);
        }}
        onToggleDefaultPresenterMode={() => setDefaultPresenterMode((v) => !v)}
        onResolveActiveCard={
          activePendingCard
            ? (decision) => {
                void agentResolvePptxCard(activePendingCard.diffId, decision)
                  .then(() => {
                    if (decision === "reject") setReloadToken((n) => n + 1);
                    return refreshReviewCards();
                  })
                  .catch((e: { message?: string }) =>
                    setErrorMsg(e?.message ?? (decision === "accept" ? "接受失败" : "拒绝失败")),
                  );
              }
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
        onPrint={() => {
          if (typeof window !== "undefined" && typeof window.print === "function") {
            window.print();
          }
        }}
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
                  onClick={() =>
                    void agentResolvePptxCard(card.diffId, "accept")
                      .then(() => refreshReviewCards())
                      .catch((e: { message?: string }) => setErrorMsg(e?.message ?? "接受失败"))
                  }
                >
                  接受
                </button>
                <button
                  type="button"
                  className="ed-tb-btn"
                  data-testid="pptx-card-reject-btn"
                  onClick={() =>
                    void agentResolvePptxCard(card.diffId, "reject")
                      .then(() => {
                        setReloadToken((n) => n + 1);
                        return refreshReviewCards();
                      })
                      .catch((e: { message?: string }) => setErrorMsg(e?.message ?? "拒绝失败"))
                  }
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
                onCommitOps={(ops) => void commitOps(ops)}
                onAcceptAiCard={(diffId) =>
                  void agentResolvePptxCard(diffId, "accept")
                    .then(() => refreshReviewCards())
                    .catch((e: { message?: string }) => setErrorMsg(e?.message ?? "接受失败"))
                }
                onRejectAiCard={(diffId) =>
                  void agentResolvePptxCard(diffId, "reject")
                    .then(() => {
                      setReloadToken((n) => n + 1);
                      return refreshReviewCards();
                    })
                    .catch((e: { message?: string }) => setErrorMsg(e?.message ?? "拒绝失败"))
                }
              />
              <SlideNotesDrawer
                open={notesOpen}
                activeProjSlide={activeProjSlide}
                revision={rustSnap?.revision ?? 0}
                onToggle={() => setNotesOpen((v) => !v)}
                onCommitOps={(ops) => void commitOps(ops)}
              />
            </div>

            <SlideInspectorDrawer
              mode={rightDrawerMode}
              onModeChange={setRightDrawerMode}
              activeProjSlide={activeProjSlide}
              revision={rustSnap?.revision ?? 0}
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
          slides={slides}
          projSlides={rustSnap?.projection.slides ?? []}
          slideSize={slideSize}
          mediaUrls={v2Session.previewDeck.mediaUrls}
          logicalWidth={logicalW}
          slideIndex={safeIndex}
          initialPresenterMode={defaultPresenterMode}
          onPrev={() => setActiveIndex((i) => Math.max(0, i - 1))}
          onNext={() => setActiveIndex((i) => Math.min(slides.length - 1, i + 1))}
          onExit={() => setSlideshowOpen(false)}
        />
      )}
    </div>
  );
}
