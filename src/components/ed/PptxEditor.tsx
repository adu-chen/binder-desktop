import { memo, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { openPptxPackage } from "../../services/docService";
import {
  agentListPptxCards,
  agentReproposePptxCard,
  agentResolvePptxCard,
  type PptxReviewCard,
} from "../../services/docServicePptx";
import {
  getExternalSessionVersion,
  isExternalSessionSaving,
  saveExternalSession,
  subscribeExternalSessions,
} from "../../services/edSessionAdapter";
import {
  applyPptxTextOverridesToSlide,
  extractTextElementPlainText,
  getPptxV2Session,
  openPptxForPreview,
  pptxTextOverrideKey,
  setPptxV2BaseSession,
  updatePptxElementTextOverride,
  type Slide,
  type SlideSize,
  type TextElement,
} from "../../pptxEngine";
import { PptxSlideView, emuToPx } from "../prv/pptxSlideRenderer";
import { retainEmbeddedFonts } from "../../documentLayout/embeddedFonts";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import { ZOOM, clampZoom, formatZoom, stepZoom } from "./zoom";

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
 * BPptx 演示文稿编辑器宿主（`*.draft.pptx` · TERM-DOC-006 · ED-BPPTX-FOUNDATION-01）。
 * 复用 `pptx-parser` / `PptxSlideView` 画布与 `EditorStatusBar`，经 `edSessionAdapter.saveExternalSession` 统一单飞写回。
 */
export function PptxEditor({ path }: { path: string }) {
  const sessionVersion = useSyncExternalStore(
    subscribeExternalSessions,
    getExternalSessionVersion,
  );
  const session = useMemo(() => {
    void sessionVersion;
    return getPptxV2Session(path);
  }, [path, sessionVersion]);

  const [loading, setLoading] = useState<boolean>(() => !getPptxV2Session(path));
  const [savedOnce, setSavedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [zoom, setZoom] = useState<number>(ZOOM.default);
  const [reloadToken, setReloadToken] = useState(0);
  const [reviewCards, setReviewCards] = useState<PptxReviewCard[]>([]);

  const saving = isExternalSessionSaving(path);

  const refreshReviewCards = useCallback(async () => {
    try {
      const cards = await agentListPptxCards(path);
      setReviewCards(cards);
    } catch {
      /* ignore when workspace not ready */
    }
  }, [path]);

  useEffect(() => {
    void refreshReviewCards();
  }, [refreshReviewCards, reloadToken]);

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
    const cached = getPptxV2Session(path);
    if (cached) {
      setLoading(false);
      setErrorMsg(null);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    openPptxPackage(path)
      .then(async ({ bytes, baseline }) => {
        const previewDeck = await openPptxForPreview(bytes);
        if (!alive) return;
        setPptxV2BaseSession(path, bytes, baseline, previewDeck);
        setActiveIndex(0);
        setLoading(false);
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
  }, [path, reloadToken]);

  useEffect(() => {
    const fonts = session?.previewDeck.embeddedFonts;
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
      if (valid.length > 0) {
        release = retainEmbeddedFonts(valid);
      }
    });
    return () => {
      alive = false;
      release?.();
      release = null;
    };
  }, [session?.previewDeck]);

  const slides = session?.previewDeck.deck.slides ?? [];
  const safeIndex = Math.min(activeIndex, Math.max(0, slides.length - 1));
  const baseSlide = slides[safeIndex] ?? null;

  const displaySlides = useMemo(() => {
    if (!session) return [];
    return slides.map((s) => applyPptxTextOverridesToSlide(s, session.textOverrides));
  }, [slides, session, session?.revision]);

  const displaySlide = displaySlides[safeIndex] ?? null;

  const editableElements = useMemo<TextElement[]>(() => {
    if (!baseSlide) return [];
    return baseSlide.elements.filter(
      (el): el is TextElement => (el.type === "text" || el.type === "shape") && Boolean(el.text),
    );
  }, [baseSlide]);

  const totalChars = useMemo(() => {
    let count = 0;
    for (const effective of displaySlides) {
      for (const el of effective.elements) {
        if ((el.type === "text" || el.type === "shape") && el.text) {
          count += extractTextElementPlainText(el).replace(/\s+/g, "").length;
        }
      }
    }
    return count;
  }, [displaySlides]);

  const handleTextChange = useCallback(
    (slidePath: string, elementId: string, value: string) => {
      updatePptxElementTextOverride(path, slidePath, elementId, value);
    },
    [path],
  );

  const handleSave = useCallback(async () => {
    if (!getPptxV2Session(path) || isExternalSessionSaving(path)) return;
    setErrorMsg(null);
    const outcome = await saveExternalSession(path);
    if (outcome.ok) {
      setSavedOnce(true);
    } else {
      setErrorMsg(outcome.message);
    }
  }, [path]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        if (typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const slideSize = session?.previewDeck.deck.size ?? { cx: 12192000, cy: 6858000 };
  const logicalW = Math.max(320, emuToPx(slideSize.cx));
  const mainScale = Math.max(0.25, Math.min(2, (720 / logicalW) * zoom));
  const thumbScale = Math.max(0.1, 132 / logicalW);

  const statusMetrics: StatusMetrics = {
    primaryLabel: slides.length ? `第 ${safeIndex + 1} / ${slides.length} 页` : "空白演示文稿",
    primaryTitle: `共 ${slides.length} 页幻灯片`,
    charCount: totalChars,
    formatLabel: "BPPTX",
  };

  const tabState = saving
    ? "saving"
    : session?.dirty
      ? "dirty"
      : savedOnce
        ? "saved"
        : "normal";

  const fileName = path.split("/").pop() ?? path;

  return (
    <div className="ed-host pptx-editor" data-testid="pptx-editor" style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="ed-toolbar" role="toolbar" aria-label="演示文稿编辑工具栏">
        <div className="ed-tb-row" style={{ gap: "8px", alignItems: "center" }}>
          <span className="prv-readonly-badge" title="BPptx 可编辑草稿，原始 .pptx 不受影响">BPPTX</span>
          <span style={{ fontSize: "12px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {fileName}
          </span>
          <button
            type="button"
            className="ed-tb-btn"
            disabled={safeIndex <= 0}
            onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
            title="上一页"
          >
            上一页
          </button>
          <span style={{ fontSize: "12px" }}>
            {slides.length ? `${safeIndex + 1} / ${slides.length}` : "0 / 0"}
          </span>
          <button
            type="button"
            className="ed-tb-btn"
            disabled={safeIndex >= slides.length - 1}
            onClick={() => setActiveIndex((i) => Math.min(slides.length - 1, i + 1))}
            title="下一页"
          >
            下一页
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            onClick={() => setZoom((z) => stepZoom(z, -ZOOM.step))}
            disabled={zoom <= ZOOM.min}
            title="缩小"
          >
            −
          </button>
          <span style={{ fontSize: "12px" }}>{formatZoom(zoom)}</span>
          <button
            type="button"
            className="ed-tb-btn"
            onClick={() => setZoom((z) => stepZoom(z, ZOOM.step))}
            disabled={zoom >= ZOOM.max}
            title="放大"
          >
            +
          </button>
          <button
            type="button"
            className="ed-tb-btn"
            disabled={!session?.dirty || saving}
            onClick={() => void handleSave()}
            title="保存 BPptx 草稿 (⌘S)"
          >
            {saving ? "保存中…" : "保存"}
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
        ) : !session || !displaySlide ? (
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
              {displaySlides.map((thumbSlide, idx) => (
                <PptxThumbItem
                  key={thumbSlide.path}
                  slide={thumbSlide}
                  idx={idx}
                  isActive={idx === safeIndex}
                  slideSize={slideSize}
                  mediaUrls={session.previewDeck.mediaUrls}
                  thumbScale={thumbScale}
                  onSelect={setActiveIndex}
                />
              ))}
            </aside>

            <section
              aria-label="幻灯片画布"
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
              <PptxSlideView
                slide={displaySlide}
                size={slideSize}
                mediaUrls={session.previewDeck.mediaUrls}
                scale={mainScale}
                interactive
                onJumpSlide={(idx) => setActiveIndex(Math.max(0, Math.min(slides.length - 1, idx)))}
              />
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
                当前页文本框（{editableElements.length}）
              </div>
              {editableElements.length === 0 ? (
                <p className="muted" style={{ fontSize: "12px" }}>
                  当前页暂无可编辑文本框（图形、图表与 SmartArt 将在保存时原样保留）。
                </p>
              ) : (
                editableElements.map((el, idx) => {
                  const key = pptxTextOverrideKey(baseSlide!.path, el.id);
                  const value = key in session.textOverrides
                    ? session.textOverrides[key]!
                    : extractTextElementPlainText(el);
                  const label = el.name || el.placeholder || `文本框 ${idx + 1}`;
                  return (
                    <label
                      key={el.id}
                      style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}
                    >
                      <span>{label}</span>
                      <textarea
                        aria-label={`编辑 ${label}`}
                        rows={Math.max(2, Math.min(8, value.split("\n").length + 1))}
                        value={value}
                        onChange={(e) => handleTextChange(baseSlide!.path, el.id, e.target.value)}
                        style={{
                          width: "100%",
                          resize: "vertical",
                          padding: "6px 8px",
                          fontFamily: "inherit",
                          fontSize: "12px",
                          borderRadius: "4px",
                          border: "1px solid var(--border, #d1d5db)",
                        }}
                      />
                    </label>
                  );
                })
              )}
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
