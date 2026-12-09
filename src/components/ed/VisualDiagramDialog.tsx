import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import {
  detectMermaidDirection,
  detectMermaidTheme,
  MERMAID_TEMPLATES,
  MERMAID_THEMES,
  renderVisualAssetToDataUrl,
  setMermaidDirection,
  setMermaidTheme,
  type MermaidTheme,
  type RenderableVisualKind,
} from "../../services/edVisualRender";
import { decodeVisualAssetMetaFromAlt } from "./extensions/ResizableImage";

export interface VisualDiagramSpec {
  kind: RenderableVisualKind;
  spec: string;
  alt: string;
}

export const DEFAULT_VISUAL_DIAGRAM_SPEC: VisualDiagramSpec = {
  kind: "mermaid",
  spec: MERMAID_TEMPLATES[0].spec,
  alt: MERMAID_TEMPLATES[0].alt,
};

export const DEFAULT_SVG_DIAGRAM_SPEC = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 180" width="480" height="180">
  <rect x="12" y="12" width="456" height="156" rx="12" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  <rect x="34" y="62" width="110" height="56" rx="8" fill="#EFF6FF" stroke="#2563EB" stroke-width="1.5"/>
  <text x="89" y="95" text-anchor="middle" font-size="14" fill="#1E3A8A">输入数据</text>
  <line x1="144" y1="90" x2="180" y2="90" stroke="#64748B" stroke-width="2"/>
  <polygon points="180,85 190,90 180,95" fill="#64748B"/>
  <rect x="190" y="62" width="110" height="56" rx="8" fill="#ECFDF5" stroke="#059669" stroke-width="1.5"/>
  <text x="245" y="95" text-anchor="middle" font-size="14" fill="#065F46">核心处理</text>
  <line x1="300" y1="90" x2="336" y2="90" stroke="#64748B" stroke-width="2"/>
  <polygon points="336,85 346,90 336,95" fill="#64748B"/>
  <rect x="346" y="62" width="100" height="56" rx="8" fill="#FEF3C7" stroke="#D97706" stroke-width="1.5"/>
  <text x="396" y="95" text-anchor="middle" font-size="14" fill="#92400E">输出结果</text>
</svg>`;

/** 从图片节点 attrs 解析可二次编辑的视觉图示元数据（mermaid / svg / abc）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-429
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawDiagramSpec | out=VisualDiagramSpec | does_not=own_decision
 */
export function parseVisualDiagramSpec(
  visualKind: unknown,
  visualSpec: unknown,
  alt?: unknown,
): VisualDiagramSpec | null {
  const directKind = visualKind === "mermaid" || visualKind === "svg" || visualKind === "abc" ? visualKind : null;
  const directSpec = typeof visualSpec === "string" && visualSpec.trim() ? visualSpec : null;
  if (directKind && directSpec) {
    const rawAlt = typeof alt === "string" ? alt : "";
    const cleanAlt =
      rawAlt.replace(/\s*\[visual:\{[\s\S]*\}\]\s*$/i, "").trim()
      || (directKind === "mermaid" ? "Mermaid 图示" : directKind === "abc" ? "五线谱" : "矢量图示");
    return { kind: directKind, spec: directSpec, alt: cleanAlt };
  }
  const decoded = decodeVisualAssetMetaFromAlt(typeof alt === "string" ? alt : null);
  if (decoded && (decoded.kind === "mermaid" || decoded.kind === "svg" || decoded.kind === "abc") && decoded.spec.trim()) {
    const rawAlt = typeof alt === "string" ? alt : "";
    const cleanAlt = rawAlt.replace(/\s*\[visual:\{[\s\S]*\}\]\s*$/i, "").trim() || (decoded.kind === "abc" ? "五线谱" : "视觉图示");
    return { kind: decoded.kind, spec: decoded.spec, alt: cleanAlt };
  }
  return null;
}

interface VisualDiagramDialogProps {
  open: boolean;
  onClose: () => void;
  initialSpec?: VisualDiagramSpec | null;
  onSubmit: (result: {
    kind: RenderableVisualKind;
    spec: string;
    alt: string;
    dataUrl: string;
    width: number;
    height: number;
  }) => void | Promise<void>;
}

/** 插入/二次编辑视觉图示（Mermaid 流程图/架构图/时序图/思维导图 或受限 SVG）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-398
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=VisualDiagramDialogProps | out=VisualDiagramDialogSurface | does_not=own_db_truth
 */
export function VisualDiagramDialog({ open, onClose, initialSpec, onSubmit }: VisualDiagramDialogProps) {
  const [kind, setKind] = useState<RenderableVisualKind>(DEFAULT_VISUAL_DIAGRAM_SPEC.kind);
  const [spec, setSpec] = useState(DEFAULT_VISUAL_DIAGRAM_SPEC.spec);
  const [alt, setAlt] = useState(DEFAULT_VISUAL_DIAGRAM_SPEC.alt);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number }>({ width: 520, height: 320 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open);

  useEffect(() => {
    if (!open) return;
    const src = initialSpec ?? DEFAULT_VISUAL_DIAGRAM_SPEC;
    setKind(src.kind);
    setSpec(src.spec);
    setAlt(src.alt);
    setError(null);
  }, [open, initialSpec]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderVisualAssetToDataUrl(kind, spec).then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setPreviewUrl(res.dataUrl);
          setPreviewSize({ width: res.width, height: res.height });
          setError(null);
        } else {
          setPreviewUrl(null);
          setError(res.reason === "ED_VISUAL_MERMAID_RENDER_FAILED" ? "Mermaid 语法有误，请检查节点与箭头语法" : `渲染失败：${res.reason}`);
        }
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, kind, spec]);

  if (!open) return null;

  const currentTheme: MermaidTheme = kind === "mermaid" ? detectMermaidTheme(spec) : "default";
  const currentDir = kind === "mermaid" ? detectMermaidDirection(spec) : null;

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const rendered = await renderVisualAssetToDataUrl(kind, spec);
      if (!rendered.ok) {
        setError(rendered.reason === "ED_VISUAL_MERMAID_RENDER_FAILED" ? "Mermaid 语法有误，无法生成图示" : `渲染失败：${rendered.reason}`);
        return;
      }
      await onSubmit({
        kind,
        spec,
        alt: alt.trim() || (kind === "mermaid" ? "Mermaid 图示" : "矢量图示"),
        dataUrl: rendered.dataUrl,
        width: rendered.width,
        height: rendered.height,
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ed-fnplot-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={initialSpec ? "编辑视觉图示" : "插入视觉图示"}
      onClick={onClose}
    >
      <div className="ed-fnplot-dialog" ref={panelRef} tabIndex={-1} style={{ width: 620, maxWidth: "92vw" }} onClick={(e) => e.stopPropagation()}>
        <header>
          <strong>{initialSpec ? "编辑视觉图示" : "插入视觉图示（Mermaid / SVG）"}</strong>
          <button type="button" onClick={onClose} aria-label="关闭">×</button>
        </header>

        <div className="ed-fnplot-ranges" style={{ alignItems: "center" }}>
          <label>
            类型
            <select
              aria-label="图示源码类型"
              value={kind}
              onChange={(e) => {
                const nextKind = e.target.value as RenderableVisualKind;
                setKind(nextKind);
                if (nextKind === "svg" && !spec.trim().toLowerCase().startsWith("<svg")) {
                  setSpec(DEFAULT_SVG_DIAGRAM_SPEC);
                  if (!alt.trim() || MERMAID_TEMPLATES.some((t) => t.alt === alt.trim())) {
                    setAlt("矢量示意图");
                  }
                } else if (nextKind === "mermaid" && (!spec.trim() || spec.trim().toLowerCase().startsWith("<svg"))) {
                  setSpec(MERMAID_TEMPLATES[0].spec);
                  if (!alt.trim() || alt.trim() === "矢量示意图") {
                    setAlt(MERMAID_TEMPLATES[0].alt);
                  }
                }
              }}
            >
              <option value="mermaid">Mermaid 图示</option>
              <option value="svg">受限 SVG</option>
            </select>
          </label>
          <label>
            标题 / 说明
            <input
              type="text"
              aria-label="图示标题"
              value={alt}
              placeholder="如：系统架构图"
              onChange={(e) => setAlt(e.target.value)}
            />
          </label>
          {kind === "mermaid" && (
            <label>
              主题
              <select
                aria-label="Mermaid 主题"
                value={currentTheme}
                onChange={(e) => setSpec((prev) => setMermaidTheme(prev, e.target.value as MermaidTheme))}
              >
                {MERMAID_THEMES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </label>
          )}
          {kind === "mermaid" && currentDir && (
            <label>
              方向
              <select
                aria-label="Mermaid 方向"
                value={currentDir}
                onChange={(e) => setSpec((prev) => setMermaidDirection(prev, e.target.value as "TD" | "LR"))}
              >
                <option value="TD">纵向 (TD)</option>
                <option value="LR">横向 (LR)</option>
              </select>
            </label>
          )}
        </div>

        {kind === "mermaid" && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="group" aria-label="Mermaid 快捷模板">
            {MERMAID_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="ed-hf-chip"
                onClick={() => {
                  setSpec(tpl.spec);
                  setAlt(tpl.alt);
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>
        )}

        <label>
          {kind === "mermaid" ? "Mermaid 源码" : "SVG 源码（自动清洗脚本与外链）"}
          <textarea
            aria-label="图示源码"
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            rows={7}
            style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}
          />
        </label>

        <div className="ed-fnplot-preview" style={{ minHeight: 160 }}>
          {error ? (
            <p className="ed-fnplot-error">{error}</p>
          ) : previewUrl ? (
            <img
              alt={alt || "图示预览"}
              src={previewUrl}
              style={{ maxWidth: "100%", maxHeight: 240, objectFit: "contain" }}
            />
          ) : (
            <p style={{ color: "#64748b", fontSize: 12 }}>正在渲染预览…</p>
          )}
        </div>

        <footer>
          <span style={{ fontSize: 11, color: "#64748b", marginRight: "auto" }}>
            {previewSize.width} × {previewSize.height} px
          </span>
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" disabled={Boolean(error) || busy || !spec.trim()} onClick={() => void handleConfirm()}>
            {busy ? "渲染中…" : (initialSpec ? "更新图示" : "插入图示")}
          </button>
        </footer>
      </div>
    </div>
  );
}
