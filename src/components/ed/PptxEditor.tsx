import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  openPptxForPreview,
  setPptxV2BaseSession,
  type Slide,
  type SlideSize,
} from "../../pptxEngine";
import { PptxSlideView, emuToPx } from "../prv/pptxSlideRenderer";
import { retainEmbeddedFonts } from "../../documentLayout/embeddedFonts";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import { ZOOM, clampZoom, formatZoom, stepZoom } from "./zoom";

const PX_PER_EMU = 96 / 914400;
function pxToEmu(px: number): number {
  return Math.round(px / PX_PER_EMU);
}

interface DragState {
  mode: "move" | "resize";
  obj: SlideObjectProjection;
  startClientX: number;
  startClientY: number;
  dxPx: number;
  dyPx: number;
}

const PptxThumbItem = memo(function PptxThumbItem({
  slide,
  idx,
  isActive,
  slideSize,
  mediaUrls,
  thumbScale,
  onSelect,
}: {
  slide: Slide;
  idx: number;
  isActive: boolean;
  slideSize: SlideSize;
  mediaUrls: Record<string, string>;
  thumbScale: number;
  onSelect: (idx: number) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={() => onSelect(idx)}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "4px",
        padding: "4px",
        border: isActive ? "2px solid var(--accent, #2563eb)" : "1px solid var(--border, #d1d5db)",
        borderRadius: "4px",
        background: "transparent",
        cursor: "pointer",
      }}
    >
      <PptxSlideView
        slide={slide}
        size={slideSize}
        mediaUrls={mediaUrls}
        scale={thumbScale}
        interactive={false}
      />
      <span style={{ fontSize: "11px" }}>第 {idx + 1} 页</span>
    </button>
  );
});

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
  const [drag, setDrag] = useState<DragState | null>(null);

  const rustSessionIdRef = useRef<string | null>(null);
  const saving = isExternalSessionSaving(path);

  const syncRustRenderToV2Store = useCallback(
    async (snap: PptxSessionSnapshot) => {
      const { bytes } = await getPptxRenderBytes(snap.sessionId);
      const previewDeck = await openPptxForPreview(bytes);
      const entry = setPptxV2BaseSession(path, bytes, snap.baseSha256, previewDeck);
      entry.rustSessionId = snap.sessionId;
      entry.dirty = snap.dirty;
      setRustSnap(snap);
    },
    [path],
  );

  const refreshReviewCards = useCallback(async () => {
    try {
      const cards = await agentListPptxCards(path);
      setReviewCards(cards);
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

  // Close Rust session on unmount
  useEffect(() => {
    return () => {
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

  const objectKey = (obj: SlideObjectProjection) =>
    `${obj.refId.slidePart}::${obj.refId.groupPath.join("/")}/${obj.refId.shapeId}`;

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
        await syncRustRenderToV2Store(next);
      } catch (e) {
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
      await syncRustRenderToV2Store(next);
    } catch (e) {
      setErrorMsg((e as { message?: string })?.message ?? "撤销失败");
    }
  }, [rustSnap, syncRustRenderToV2Store]);

  const handleRedo = useCallback(async () => {
    if (!rustSnap || rustSnap.redoDepth === 0) return;
    setErrorMsg(null);
    try {
      const next = await redoPptx(rustSnap.sessionId);
      await syncRustRenderToV2Store(next);
    } catch (e) {
      setErrorMsg((e as { message?: string })?.message ?? "重做失败");
    }
  }, [rustSnap, syncRustRenderToV2Store]);

  const handleSave = useCallback(async () => {
    if (!getPptxV2Session(path) || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    const outcome = await saveExternalSession(path);
    if (outcome.ok) {
      setSavedOnce(true);
      setRustSnap((prev) => (prev ? { ...prev, dirty: false, savedRevision: prev.revision } : prev));
    } else {
      setErrorMsg(outcome.message);
    }
  }, [path]);

  // Keyboard shortcuts: Cmd/Ctrl+S, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (!e.shiftKey && key === "s") {
        if (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        e.preventDefault();
        void handleSave();
      } else if (key === "z" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        if (e.shiftKey) void handleRedo();
        else void handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave, handleUndo, handleRedo]);

  const slideSize = v2Session?.previewDeck.deck.size ?? { cx: 12192000, cy: 6858000 };
  const logicalW = Math.max(320, emuToPx(slideSize.cx));
  const mainScale = Math.max(0.25, Math.min(2, (720 / logicalW) * zoom));
  const thumbScale = Math.max(0.1, 132 / logicalW);

  // Canvas drag / resize pointer listeners
  useEffect(() => {
    if (!drag) return;
    const onMove = (ev: MouseEvent) => {
      setDrag((prev) =>
        prev
          ? { ...prev, dxPx: ev.clientX - prev.startClientX, dyPx: ev.clientY - prev.startClientY }
          : null,
      );
    };
    const onUp = (ev: MouseEvent) => {
      const dxPx = ev.clientX - drag.startClientX;
      const dyPx = ev.clientY - drag.startClientY;
      setDrag(null);
      if (Math.abs(dxPx) < 2 && Math.abs(dyPx) < 2) return;
      const dxEmu = pxToEmu(dxPx / mainScale);
      const dyEmu = pxToEmu(dyPx / mainScale);
      const o = drag.obj;
      if (drag.mode === "move") {
        void commitOps([
          {
            kind: "set_geometry",
            target: o.refId,
            x: Math.max(0, o.x + dxEmu),
            y: Math.max(0, o.y + dyEmu),
            cx: o.cx,
            cy: o.cy,
            rot: o.rot,
          },
        ]);
      } else {
        void commitOps([
          {
            kind: "set_geometry",
            target: o.refId,
            x: o.x,
            y: o.y,
            cx: Math.max(180000, o.cx + dxEmu),
            cy: Math.max(180000, o.cy + dyEmu),
            rot: o.rot,
          },
        ]);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [drag, mainScale, commitOps]);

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

  return (
    <div
      className="ed-host pptx-editor"
      data-testid="pptx-editor"
      style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
    >
      <div className="ed-toolbar" role="toolbar" aria-label="演示文稿编辑工具栏">
        <div className="ed-tb-row" style={{ gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
          <span className="prv-readonly-badge" title="BPptx 可编辑草稿，原始 .pptx 不受影响">
            BPPTX
          </span>
          <span style={{ fontSize: "12px", fontWeight: 500, maxWidth: "180px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {fileName}
          </span>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-save-btn"
            disabled={!isDirty || saving}
            onClick={() => void handleSave()}
            title="保存 BPptx 草稿 (⌘S)"
          >
            {saving ? "保存中…" : isDirty ? "保存 *" : "已保存"}
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-undo-btn"
            disabled={!rustSnap || rustSnap.undoDepth === 0}
            onClick={() => void handleUndo()}
            title="撤销 (⌘Z)"
          >
            撤销
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-redo-btn"
            disabled={!rustSnap || rustSnap.redoDepth === 0}
            onClick={() => void handleRedo()}
            title="重做 (⇧⌘Z)"
          >
            重做
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-add-textbox-btn"
            disabled={!activeProjSlide}
            onClick={() =>
              activeProjSlide &&
              void commitOps([
                {
                  kind: "insert_textbox",
                  slidePart: activeProjSlide.slidePart,
                  x: 914400,
                  y: 914400,
                  cx: 3657600,
                  cy: 731520,
                  text: "新建文本框",
                },
              ])
            }
          >
            + 文本框
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-add-rect-btn"
            disabled={!activeProjSlide}
            onClick={() =>
              activeProjSlide &&
              void commitOps([
                {
                  kind: "insert_shape",
                  slidePart: activeProjSlide.slidePart,
                  preset: "roundRect",
                  x: 1828800,
                  y: 1828800,
                  cx: 2286000,
                  cy: 1143000,
                  text: "形状",
                  fillHex: "#2563EB",
                },
              ])
            }
          >
            + 矩形
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-delete-obj-btn"
            disabled={!selectedObj}
            onClick={() => {
              if (!selectedObj) return;
              setSelectedKey(null);
              void commitOps([{ kind: "delete_object", target: selectedObj.refId }]);
            }}
          >
            删除对象
          </button>
          {selectedObj?.capabilities.includes("edit_text") && (
            <>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  void commitOps([{ kind: "set_text_style", target: selectedObj.refId, bold: true }])
                }
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  void commitOps([{ kind: "set_text_style", target: selectedObj.refId, italic: true }])
                }
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  void commitOps([{ kind: "set_text_style", target: selectedObj.refId, fontSizePt: 28 }])
                }
              >
                28pt
              </button>
              <button
                type="button"
                className="ed-tb-btn"
                onClick={() =>
                  void commitOps([{ kind: "set_text_style", target: selectedObj.refId, align: "ctr" }])
                }
              >
                居中
              </button>
            </>
          )}
          <button
            type="button"
            className="ed-tb-btn"
            data-testid="pptx-add-slide-btn"
            onClick={() =>
              void commitOps([{ kind: "add_slide", insertAfterSlidePart: activeProjSlide?.slidePart }])
            }
          >
            + 页
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            disabled={!activeProjSlide}
            onClick={() =>
              activeProjSlide &&
              void commitOps([{ kind: "duplicate_slide", slidePart: activeProjSlide.slidePart }])
            }
          >
            复制页
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            disabled={!activeProjSlide || slides.length <= 1}
            onClick={() =>
              activeProjSlide &&
              void commitOps([{ kind: "delete_slide", slidePart: activeProjSlide.slidePart }])
            }
          >
            删页
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            onClick={() => setZoom((z) => stepZoom(z, -ZOOM.step))}
            disabled={zoom <= ZOOM.min}
          >
            −
          </button>
          <span style={{ fontSize: "12px" }}>{formatZoom(zoom)}</span>
          <button
            type="button"
            className="ed-tb-btn"
            onClick={() => setZoom((z) => stepZoom(z, ZOOM.step))}
            disabled={zoom >= ZOOM.max}
          >
            +
          </button>
        </div>
      </div>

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
            <aside
              aria-label="幻灯片缩略图"
              style={{
                width: "164px",
                borderRight: "1px solid var(--border, #e5e7eb)",
                overflowY: "auto",
                padding: "10px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
                flexShrink: 0,
              }}
            >
              {slides.map((thumbSlide, idx) => (
                <PptxThumbItem
                  key={thumbSlide.path}
                  slide={thumbSlide}
                  idx={idx}
                  isActive={idx === safeIndex}
                  slideSize={slideSize}
                  mediaUrls={v2Session.previewDeck.mediaUrls}
                  thumbScale={thumbScale}
                  onSelect={(i) => {
                    setActiveIndex(i);
                    setSelectedKey(null);
                  }}
                />
              ))}
            </aside>

            <section
              aria-label="幻灯片画布"
              onClick={() => setSelectedKey(null)}
              style={{
                flex: 1,
                overflow: "auto",
                display: "flex",
                justifyContent: "center",
                alignItems: "flex-start",
                padding: "20px",
                background: "var(--canvas-bg, #f3f4f6)",
              }}
            >
              <div style={{ position: "relative", flexShrink: 0 }}>
                <div style={{ pointerEvents: "none" }}>
                  <PptxSlideView
                    slide={displaySlide}
                    size={slideSize}
                    mediaUrls={v2Session.previewDeck.mediaUrls}
                    scale={mainScale}
                    interactive={false}
                  />
                </div>
                <div style={{ position: "absolute", inset: 0 }}>
                  {(activeProjSlide?.objects ?? []).map((obj) => {
                    const key = objectKey(obj);
                    const isSelected = key === selectedKey;
                    const isDragging = drag && objectKey(drag.obj) === key;
                    const left =
                      emuToPx(obj.x) * mainScale +
                      (isDragging && drag.mode === "move" ? drag.dxPx : 0);
                    const top =
                      emuToPx(obj.y) * mainScale +
                      (isDragging && drag.mode === "move" ? drag.dyPx : 0);
                    const width = Math.max(
                      20,
                      emuToPx(obj.cx) * mainScale +
                        (isDragging && drag.mode === "resize" ? drag.dxPx : 0),
                    );
                    const height = Math.max(
                      20,
                      emuToPx(obj.cy) * mainScale +
                        (isDragging && drag.mode === "resize" ? drag.dyPx : 0),
                    );
                    return (
                      <div
                        key={key}
                        data-testid={`pptx-obj-${obj.refId.shapeId}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedKey(key);
                        }}
                        onMouseDown={(ev) => {
                          if (!obj.capabilities.includes("move_resize")) return;
                          ev.stopPropagation();
                          setSelectedKey(key);
                          setDrag({
                            mode: "move",
                            obj,
                            startClientX: ev.clientX,
                            startClientY: ev.clientY,
                            dxPx: 0,
                            dyPx: 0,
                          });
                        }}
                        style={{
                          position: "absolute",
                          left,
                          top,
                          width,
                          height,
                          cursor: obj.capabilities.includes("move_resize") ? "move" : "default",
                          border: isSelected ? "2px solid #2563eb" : "1px dashed transparent",
                          boxSizing: "border-box",
                        }}
                      >
                        {isSelected && obj.capabilities.includes("move_resize") && (
                          <div
                            onMouseDown={(ev) => {
                              ev.stopPropagation();
                              setDrag({
                                mode: "resize",
                                obj,
                                startClientX: ev.clientX,
                                startClientY: ev.clientY,
                                dxPx: 0,
                                dyPx: 0,
                              });
                            }}
                            style={{
                              position: "absolute",
                              right: -5,
                              bottom: -5,
                              width: 10,
                              height: 10,
                              background: "#2563eb",
                              border: "1px solid #fff",
                              cursor: "nwse-resize",
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            <aside
              aria-label="幻灯片文本编辑区"
              style={{
                width: "280px",
                borderLeft: "1px solid var(--border, #e5e7eb)",
                overflowY: "auto",
                padding: "12px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                flexShrink: 0,
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 600 }}>
                当前页对象（{activeProjSlide?.objects.length ?? 0}）
              </div>
              {(activeProjSlide?.objects ?? [])
                .filter((o) => o.capabilities.includes("edit_text"))
                .map((obj, idx) => {
                  const key = objectKey(obj);
                  const label = obj.name || `文本框 ${idx + 1}`;
                  return (
                    <label
                      key={key}
                      style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}
                    >
                      <span>{label}</span>
                      <textarea
                        aria-label={`编辑 ${label}`}
                        rows={Math.max(2, Math.min(8, (obj.text ?? "").split("\n").length + 1))}
                        defaultValue={obj.text ?? ""}
                        key={`${key}-${rustSnap?.revision ?? 0}`}
                        onFocus={() => setSelectedKey(key)}
                        onBlur={(e) => {
                          if (e.target.value !== (obj.text ?? "")) {
                            void commitOps([
                              {
                                kind: "set_text",
                                target: obj.refId,
                                expectedText: obj.text ?? undefined,
                                newText: e.target.value,
                              },
                            ]);
                          }
                        }}
                        style={{
                          width: "100%",
                          resize: "vertical",
                          padding: "6px 8px",
                          fontFamily: "inherit",
                          fontSize: "12px",
                          borderRadius: "4px",
                          border:
                            selectedKey === key
                              ? "1px solid var(--accent, #2563eb)"
                              : "1px solid var(--border, #d1d5db)",
                        }}
                      />
                    </label>
                  );
                })}
            </aside>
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
    </div>
  );
}
