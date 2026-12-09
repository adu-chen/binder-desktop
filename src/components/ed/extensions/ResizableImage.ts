import { Image } from "@tiptap/extension-image";
import { setObjectLayoutOffset } from "../../../services/edObjectCommands";

/**
 * 可交互图片（PI-ED-08）：width/height/media identity 及图片样式/裁剪/滤镜均为图片节点属性；
 * NodeView 提供选中态、8 向缩放手柄 + 实时尺寸浮标、画布内可视化自由裁剪态。
 * `data-display` 仅兼容旧会话 HTML，不属于 BDocx 持久能力：OOXML DOCX 往返不保留
 * 该自定义属性，独立图片改由“段落仅含图片”的真实文档结构识别。
 */

/** 拖拽调宽的最小宽度（px）。 */
const MIN_WIDTH = 40;
const MIN_HEIGHT = 30;

export type ImageStylePreset = "none" | "thinBorder" | "rounded" | "softShadow" | "polaroid" | "circle";
export type ImageShadowPreset = "none" | "soft" | "elevated" | "frame";
export type ImageFilterPreset = "none" | "grayscale" | "sepia" | "document" | "soft";
export type ImageBorderStyle = "solid" | "dashed" | "dotted";

export interface ImageStylePresetDef {
  id: ImageStylePreset;
  label: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: ImageBorderStyle;
  borderRadius: number;
  shadow: ImageShadowPreset;
}

export const IMAGE_STYLE_PRESETS: readonly ImageStylePresetDef[] = [
  { id: "none", label: "默认无框", borderColor: "", borderWidth: 0, borderStyle: "solid", borderRadius: 0, shadow: "none" },
  { id: "thinBorder", label: "极简细框", borderColor: "#CBD5E1", borderWidth: 1, borderStyle: "solid", borderRadius: 2, shadow: "none" },
  { id: "rounded", label: "现代圆角", borderColor: "#E2E8F0", borderWidth: 1, borderStyle: "solid", borderRadius: 12, shadow: "none" },
  { id: "softShadow", label: "柔和投影", borderColor: "", borderWidth: 0, borderStyle: "solid", borderRadius: 8, shadow: "soft" },
  { id: "polaroid", label: "拍立得框", borderColor: "#E2E8F0", borderWidth: 1, borderStyle: "solid", borderRadius: 3, shadow: "frame" },
  { id: "circle", label: "圆形裁切", borderColor: "#E2E8F0", borderWidth: 2, borderStyle: "solid", borderRadius: 50, shadow: "soft" },
];

export const IMAGE_FILTER_PRESETS: ReadonlyArray<{ id: ImageFilterPreset; label: string; css: string }> = [
  { id: "none", label: "原图色彩", css: "" },
  { id: "grayscale", label: "黑白灰度", css: "grayscale(100%)" },
  { id: "document", label: "文档扫描增强", css: "grayscale(20%) contrast(125%) brightness(106%)" },
  { id: "sepia", label: "暖色怀旧", css: "sepia(55%) contrast(104%)" },
  { id: "soft", label: "柔和淡雅", css: "saturate(78%) brightness(105%) contrast(94%)" },
];

export const IMAGE_SHADOW_CSS: Record<ImageShadowPreset, string> = {
  none: "",
  soft: "0 6px 20px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.08)",
  elevated: "0 14px 34px rgba(15, 23, 42, 0.22), 0 4px 10px rgba(15, 23, 42, 0.10)",
  frame: "0 8px 24px rgba(15, 23, 42, 0.16)",
};

export const IMAGE_CROP_MODE_EVENT = "binder:image-crop-mode";
export interface ImageCropModeDetail {
  pos: number;
  active?: boolean;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-232
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ImageAttributes | out=ImageCssFilter | does_not=own_decision
 */
export function buildImageCssFilter(attrs: Record<string, unknown>): string {
  const parts: string[] = [];
  const preset = IMAGE_FILTER_PRESETS.find((f) => f.id === attrs.filterPreset);
  if (preset?.css) parts.push(preset.css);
  const br = Number(attrs.brightness ?? 100);
  if (Number.isFinite(br) && br !== 100) parts.push(`brightness(${Math.max(50, Math.min(150, Math.round(br)))}%)`);
  const ct = Number(attrs.contrast ?? 100);
  if (Number.isFinite(ct) && ct !== 100) parts.push(`contrast(${Math.max(50, Math.min(150, Math.round(ct)))}%)`);
  return parts.join(" ");
}

/** OOXML `wp:extent` 解析为 CSS 物理长度；编辑器统一换算为 96dpi CSS px。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-233
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CssLengthValue | out=CssLengthPxOrNull | does_not=own_decision
 */
export function imageCssLengthToPx(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.trim().match(/^([0-9]+(?:\.[0-9]+)?)(px|in|cm|mm|pt|pc)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const factors: Record<string, number> = {
    px: 1,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4,
    pt: 96 / 72,
    pc: 16,
  };
  const px = value * factors[(match[2] ?? "px").toLowerCase()];
  return String(Math.max(1, Math.round(px)));
}

function styleDimension(element: HTMLElement, property: "width" | "height"): string | null {
  const direct = imageCssLengthToPx(element.getAttribute(property));
  if (direct) return direct;
  const style = element.getAttribute("style") ?? "";
  const value = style
    .split(";")
    .map((declaration) => declaration.split(":"))
    .find(([name]) => name?.trim().toLowerCase() === property)?.[1];
  return imageCssLengthToPx(value);
}

function editorZoom(element: HTMLElement): number {
  if (element.closest(".ed-docx-scaled-stage")) {
    const width = element.offsetWidth;
    const scale = width > 0 ? element.getBoundingClientRect().width / width : 0;
    if (Number.isFinite(scale) && scale > 0) return scale;
  }
  const inlineZoom = Number.parseFloat(element.style.zoom);
  if (Number.isFinite(inlineZoom) && inlineZoom > 0) return inlineZoom;
  const zoom = Number.parseFloat(window.getComputedStyle(element).zoom);
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

/** 函数图像 alt 元数据标记（BUG-OBJ-01：使 fnPlotSpec 随 OOXML wp:docPr descr 持久化往返）。 */
const FNPLOT_ALT_MARKER = " [fnplot:";

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-234
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PlotTitleAndSpecJson | out=FnPlotAltText | does_not=own_decision
 */
export function encodeFnPlotAlt(title: string | null | undefined, specJson: string | null | undefined): string {
  const raw = (title ?? "").trim();
  const markerIdx = raw.indexOf(FNPLOT_ALT_MARKER);
  const clean = (markerIdx >= 0 ? raw.slice(0, markerIdx) : raw).trim() || "函数图像";
  if (!specJson || !specJson.trim()) return clean;
  return `${clean}${FNPLOT_ALT_MARKER}${specJson.trim()}]`;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-235
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AltText | out=PlotSpecJsonOrNull | does_not=own_decision
 */
export function decodeFnPlotSpecFromAlt(alt: string | null | undefined): string | null {
  if (!alt) return null;
  const idx = alt.indexOf(FNPLOT_ALT_MARKER);
  if (idx < 0 || !alt.endsWith("]")) return null;
  const rawCandidate = alt.slice(idx + FNPLOT_ALT_MARKER.length, -1).trim();
  if (!rawCandidate) return null;
  const candidate = rawCandidate
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      (typeof parsed.expressions === "string" || typeof parsed.expr === "string")
    ) {
      return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

/** 通用视觉资产 alt 元数据标记（支持 Mermaid / 受限 SVG / 图表 spec 随 OOXML wp:docPr descr 持久化往返）。 */
export type VisualAssetKind = "mermaid" | "svg" | "chart" | "abc";
export interface VisualAssetMeta {
  kind: VisualAssetKind;
  spec: string;
}

const VISUAL_ASSET_ALT_MARKER = " [visual:";
const VALID_VISUAL_KINDS = new Set<VisualAssetKind>(["mermaid", "svg", "chart", "abc"]);

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-236
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AssetTitleAndMeta | out=VisualAssetAltText | does_not=own_decision
 */
export function encodeVisualAssetAlt(
  title: string | null | undefined,
  meta: VisualAssetMeta | null | undefined,
): string {
  const raw = (title ?? "").trim();
  const markerIdx = raw.indexOf(VISUAL_ASSET_ALT_MARKER);
  const clean = (markerIdx >= 0 ? raw.slice(0, markerIdx) : raw).trim() || "视觉图示";
  if (!meta || !VALID_VISUAL_KINDS.has(meta.kind) || !meta.spec.trim()) return clean;
  return `${clean}${VISUAL_ASSET_ALT_MARKER}${JSON.stringify({ kind: meta.kind, spec: meta.spec })}]`;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-237
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AltText | out=VisualAssetMetaOrNull | does_not=own_decision
 */
export function decodeVisualAssetMetaFromAlt(alt: string | null | undefined): VisualAssetMeta | null {
  if (!alt) return null;
  const idx = alt.indexOf(VISUAL_ASSET_ALT_MARKER);
  if (idx < 0 || !alt.endsWith("]")) return null;
  const rawCandidate = alt.slice(idx + VISUAL_ASSET_ALT_MARKER.length, -1).trim();
  if (!rawCandidate) return null;
  const candidate = rawCandidate
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (
      parsed
      && typeof parsed === "object"
      && typeof parsed.kind === "string"
      && VALID_VISUAL_KINDS.has(parsed.kind as VisualAssetKind)
      && typeof parsed.spec === "string"
      && parsed.spec.trim().length > 0
    ) {
      return { kind: parsed.kind as VisualAssetKind, spec: parsed.spec };
    }
  } catch {
    return null;
  }
  return null;
}

/** 裁剪百分比钳制（0..45%，防止图片裁成 0 面积不可见）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-238
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawCropPercent | out=ClampedCropPercent | does_not=own_decision
 */
export function clampImageCropPercent(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(45, Math.round(n));
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-239
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ImageCropAttributes | out=ImageClipPathOrNull | does_not=own_decision
 */
export function imageClipPathFromCrop(attrs: Record<string, unknown>): string | null {
  const t = clampImageCropPercent(attrs.cropTop);
  const r = clampImageCropPercent(attrs.cropRight);
  const b = clampImageCropPercent(attrs.cropBottom);
  const l = clampImageCropPercent(attrs.cropLeft);
  if (t === 0 && r === 0 && b === 0 && l === 0) return null;
  return `inset(${t}% ${r}% ${b}% ${l}%)`;
}

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-020, BR-ED-STATE-001-EFFECT-ED-ED-EDIT-020
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-ED-STATE-001
 * term_ref: TERM-ED-008
 * boundary: in=SelectedImageNodeAndZoomNormalizedMouseDrag | out=LogicalStateImageWidthAttributeTransaction | effect=memory | does_not=write_DiskState_or_media_resource
 */
export const ResizableImage = Image.extend({
  name: "image",

  addAttributes() {
    return {
      ...this.parent?.(),
      /** 显示宽度（px；null=原始尺寸）。 */
      width: {
        default: null as string | null,
        parseHTML: (el) => styleDimension(el as HTMLElement, "width"),
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
      /** 来源图片高度（px）；等比拖宽后清空，让浏览器按固有比例重新计算。 */
      height: {
        default: null as string | null,
        parseHTML: (el) => styleDimension(el as HTMLElement, "height"),
        renderHTML: (attrs) => (attrs.height ? { height: attrs.height } : {}),
      },
      /** 可持久的 BDocx 相对媒体身份（`word/media/*`）；src=asset:// 只是当前进程显示投影。 */
      binderMediaSrc: {
        default: null as string | null,
        parseHTML: (el) => el.getAttribute("data-binder-media-src"),
        renderHTML: (attrs) => (
          attrs.binderMediaSrc ? { "data-binder-media-src": attrs.binderMediaSrc } : {}
        ),
      },
      /** 代理插入图片的 workspace 相对来源；仅用于未保存草稿缓存重建。 */
      binderProjectSrc: {
        default: null as string | null,
        parseHTML: (el) => el.getAttribute("data-binder-project-src"),
        renderHTML: (attrs) => (
          attrs.binderProjectSrc ? { "data-binder-project-src": attrs.binderProjectSrc } : {}
        ),
      },
      /** 与 binderProjectSrc 配对的来源 SHA-256；来源变化时 DOC 明确拒绝重建。 */
      binderProjectHash: {
        default: null as string | null,
        parseHTML: (el) => el.getAttribute("data-binder-project-hash"),
        renderHTML: (attrs) => (
          attrs.binderProjectHash ? { "data-binder-project-hash": attrs.binderProjectHash } : {}
        ),
      },
      /** 旧会话显示兼容；不作为 BDocx inline/block 持久契约。 */
      display: {
        default: "inline",
        parseHTML: (el) => (el.getAttribute("data-display") === "block" ? "block" : "inline"),
        renderHTML: (attrs) => (attrs.display === "block" ? { "data-display": "block" } : {}),
      },
      /** 非破坏性裁剪百分比（0..45%），通过 clip-path: inset(...) 实时预览。 */
      cropTop: {
        default: 0,
        parseHTML: (el) => clampImageCropPercent(el.getAttribute("data-crop-top")),
        renderHTML: (attrs) => (clampImageCropPercent(attrs.cropTop) > 0 ? { "data-crop-top": String(clampImageCropPercent(attrs.cropTop)) } : {}),
      },
      cropRight: {
        default: 0,
        parseHTML: (el) => clampImageCropPercent(el.getAttribute("data-crop-right")),
        renderHTML: (attrs) => (clampImageCropPercent(attrs.cropRight) > 0 ? { "data-crop-right": String(clampImageCropPercent(attrs.cropRight)) } : {}),
      },
      cropBottom: {
        default: 0,
        parseHTML: (el) => clampImageCropPercent(el.getAttribute("data-crop-bottom")),
        renderHTML: (attrs) => (clampImageCropPercent(attrs.cropBottom) > 0 ? { "data-crop-bottom": String(clampImageCropPercent(attrs.cropBottom)) } : {}),
      },
      cropLeft: {
        default: 0,
        parseHTML: (el) => clampImageCropPercent(el.getAttribute("data-crop-left")),
        renderHTML: (attrs) => (clampImageCropPercent(attrs.cropLeft) > 0 ? { "data-crop-left": String(clampImageCropPercent(attrs.cropLeft)) } : {}),
      },
      /** 函数图像可二次编辑元数据（JSON 字符串，VULN-P0-02 / BUG-OBJ-01）。 */
      fnPlotSpec: {
        default: null as string | null,
        parseHTML: (el) => el.getAttribute("data-fnplot-spec") || decodeFnPlotSpecFromAlt(el.getAttribute("alt")),
        renderHTML: (attrs) => (attrs.fnPlotSpec ? { "data-fnplot-spec": String(attrs.fnPlotSpec) } : {}),
      },
      /** 通用视觉资产生成源类型（mermaid / svg / chart）与源码（支持离线重绘与 DOCX wp:docPr/@descr 往返）。 */
      visualKind: {
        default: null as VisualAssetKind | null,
        parseHTML: (el) => {
          const direct = el.getAttribute("data-visual-kind");
          if (direct && VALID_VISUAL_KINDS.has(direct as VisualAssetKind)) return direct as VisualAssetKind;
          return decodeVisualAssetMetaFromAlt(el.getAttribute("alt"))?.kind ?? null;
        },
        renderHTML: (attrs) => (attrs.visualKind ? { "data-visual-kind": String(attrs.visualKind) } : {}),
      },
      visualSpec: {
        default: null as string | null,
        parseHTML: (el) => el.getAttribute("data-visual-spec") || decodeVisualAssetMetaFromAlt(el.getAttribute("alt"))?.spec || null,
        renderHTML: (attrs) => (attrs.visualSpec ? { "data-visual-spec": String(attrs.visualSpec) } : {}),
      },
      /** 图片旋转角度（0/90/180/270）与水平/垂直翻转。 */
      rotation: {
        default: 0,
        parseHTML: (el) => {
          const v = Number(el.getAttribute("data-rotation") ?? 0);
          return Number.isFinite(v) ? ((v % 360) + 360) % 360 : 0;
        },
        renderHTML: (attrs) => (Number(attrs.rotation) ? { "data-rotation": String(Number(attrs.rotation)) } : {}),
      },
      flipH: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-flip-h") === "1",
        renderHTML: (attrs) => (attrs.flipH ? { "data-flip-h": "1" } : {}),
      },
      flipV: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-flip-v") === "1",
        renderHTML: (attrs) => (attrs.flipV ? { "data-flip-v": "1" } : {}),
      },
      /** 图片样式预设、边框、圆角、阴影、透明度与色彩滤镜。 */
      stylePreset: {
        default: "none" as ImageStylePreset,
        parseHTML: (el) => (el.getAttribute("data-style-preset") as ImageStylePreset) || "none",
        renderHTML: (attrs) => (attrs.stylePreset && attrs.stylePreset !== "none" ? { "data-style-preset": String(attrs.stylePreset) } : {}),
      },
      borderColor: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-border-color") ?? "",
        renderHTML: (attrs) => (attrs.borderColor ? { "data-border-color": String(attrs.borderColor) } : {}),
      },
      borderWidth: {
        default: 0,
        parseHTML: (el) => clampNum(el.getAttribute("data-border-width"), 0, 8, 0),
        renderHTML: (attrs) => (clampNum(attrs.borderWidth, 0, 8, 0) > 0 ? { "data-border-width": String(clampNum(attrs.borderWidth, 0, 8, 0)) } : {}),
      },
      borderStyle: {
        default: "solid" as ImageBorderStyle,
        parseHTML: (el) => (el.getAttribute("data-border-style") as ImageBorderStyle) || "solid",
        renderHTML: (attrs) => (attrs.borderStyle && attrs.borderStyle !== "solid" ? { "data-border-style": String(attrs.borderStyle) } : {}),
      },
      borderRadius: {
        default: 0,
        parseHTML: (el) => clampNum(el.getAttribute("data-border-radius"), 0, 50, 0),
        renderHTML: (attrs) => (clampNum(attrs.borderRadius, 0, 50, 0) > 0 ? { "data-border-radius": String(clampNum(attrs.borderRadius, 0, 50, 0)) } : {}),
      },
      shadow: {
        default: "none" as ImageShadowPreset,
        parseHTML: (el) => (el.getAttribute("data-shadow") as ImageShadowPreset) || "none",
        renderHTML: (attrs) => (attrs.shadow && attrs.shadow !== "none" ? { "data-shadow": String(attrs.shadow) } : {}),
      },
      opacity: {
        default: 100,
        parseHTML: (el) => clampNum(el.getAttribute("data-opacity"), 10, 100, 100),
        renderHTML: (attrs) => (clampNum(attrs.opacity, 10, 100, 100) < 100 ? { "data-opacity": String(clampNum(attrs.opacity, 10, 100, 100)) } : {}),
      },
      filterPreset: {
        default: "none" as ImageFilterPreset,
        parseHTML: (el) => (el.getAttribute("data-filter-preset") as ImageFilterPreset) || "none",
        renderHTML: (attrs) => (attrs.filterPreset && attrs.filterPreset !== "none" ? { "data-filter-preset": String(attrs.filterPreset) } : {}),
      },
      brightness: {
        default: 100,
        parseHTML: (el) => clampNum(el.getAttribute("data-brightness"), 50, 150, 100),
        renderHTML: (attrs) => (clampNum(attrs.brightness, 50, 150, 100) !== 100 ? { "data-brightness": String(clampNum(attrs.brightness, 50, 150, 100)) } : {}),
      },
      contrast: {
        default: 100,
        parseHTML: (el) => clampNum(el.getAttribute("data-contrast"), 50, 150, 100),
        renderHTML: (attrs) => (clampNum(attrs.contrast, 50, 150, 100) !== 100 ? { "data-contrast": String(clampNum(attrs.contrast, 50, 150, 100)) } : {}),
      },
      lockAspect: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-lock-aspect") !== "0",
        renderHTML: (attrs) => (attrs.lockAspect === false ? { "data-lock-aspect": "0" } : {}),
      },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      let cropMode = false;
      const isBlock = () => current.attrs.display === "block";

      // Image 配置为 inline node，NodeView DOM 必须保持行内容器；旧 block 投影只通过 CSS 兼容。
      const wrap = document.createElement("span");
      wrap.className = "ed-img-view";
      if (isBlock()) wrap.classList.add("ed-img-block");

      const img = document.createElement("img");
      img.className = "editor-image";

      // 实时尺寸浮标（拖拽时显示）
      const sizeBadge = document.createElement("span");
      sizeBadge.className = "ed-img-size-badge";
      sizeBadge.hidden = true;

      // 8 方向缩放手柄（其中 se 保留 .ed-img-handle 类名兼容既有单测）
      const handlesWrap = document.createElement("span");
      handlesWrap.className = "ed-img-handles";
      handlesWrap.contentEditable = "false";
      const resizeEdges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
      const handleEls: HTMLElement[] = [];

      // 画布内可视化自由裁剪框（8 枚黑色边角手柄 + 暗化遮罩）
      const cropOverlay = document.createElement("span");
      cropOverlay.className = "ed-img-crop-overlay";
      cropOverlay.contentEditable = "false";
      cropOverlay.hidden = true;
      const cropBox = document.createElement("span");
      cropBox.className = "ed-img-crop-box";
      const cropEdges = ["t", "r", "b", "l", "tl", "tr", "bl", "br"] as const;
      for (const ce of cropEdges) {
        const ch = document.createElement("span");
        ch.className = "ed-img-crop-handle";
        ch.dataset.cropEdge = ce;
        ch.title = "拖动裁剪图片边缘（Enter 完成）";
        cropBox.append(ch);
      }
      cropOverlay.append(cropBox);

      const syncCropBox = (t: number, r: number, b: number, l: number) => {
        cropBox.style.top = `${t}%`;
        cropBox.style.right = `${r}%`;
        cropBox.style.bottom = `${b}%`;
        cropBox.style.left = `${l}%`;
      };

      const syncImg = () => {
        if (img.getAttribute("src") !== current.attrs.src) img.src = current.attrs.src as string;
        if (current.attrs.alt) img.alt = current.attrs.alt as string;
        if (current.attrs.width) img.setAttribute("width", String(current.attrs.width));
        else img.removeAttribute("width");
        if (current.attrs.height) img.setAttribute("height", String(current.attrs.height));
        else img.removeAttribute("height");

        const t = clampImageCropPercent(current.attrs.cropTop);
        const r = clampImageCropPercent(current.attrs.cropRight);
        const b = clampImageCropPercent(current.attrs.cropBottom);
        const l = clampImageCropPercent(current.attrs.cropLeft);
        syncCropBox(t, r, b, l);

        const clip = imageClipPathFromCrop(current.attrs);
        if (clip && !cropMode) img.style.clipPath = clip;
        else img.style.removeProperty("clip-path");

        const wrapMode = typeof current.attrs.ooxmlWrap === "string" ? current.attrs.ooxmlWrap.trim() : "";
        if (wrapMode) wrap.dataset.ooxmlWrap = wrapMode;
        else delete wrap.dataset.ooxmlWrap;
        if (wrapMode === "front" || wrapMode === "behind") {
          const ox = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
          const oy = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
          wrap.style.setProperty("--ed-offset-x", `${ox}px`);
          wrap.style.setProperty("--ed-offset-y", `${oy}px`);
        } else {
          wrap.style.removeProperty("--ed-offset-x");
          wrap.style.removeProperty("--ed-offset-y");
        }

        const rot = Number(current.attrs.rotation ?? 0);
        const sx = current.attrs.flipH ? -1 : 1;
        const sy = current.attrs.flipV ? -1 : 1;
        const transforms: string[] = [];
        if (rot) transforms.push(`rotate(${rot}deg)`);
        if (sx !== 1 || sy !== 1) transforms.push(`scale(${sx}, ${sy})`);
        if (transforms.length > 0) img.style.transform = transforms.join(" ");
        else img.style.removeProperty("transform");

        // 样式预设、边框、圆角、阴影、透明度与滤镜
        const presetId = (current.attrs.stylePreset as ImageStylePreset) || "none";
        wrap.dataset.stylePreset = presetId;
        const bw = clampNum(current.attrs.borderWidth, 0, 8, 0);
        const bc = typeof current.attrs.borderColor === "string" ? current.attrs.borderColor.trim() : "";
        const bs = (current.attrs.borderStyle as ImageBorderStyle) || "solid";
        if (bw > 0 && bc) img.style.border = `${bw}px ${bs} ${bc}`;
        else img.style.removeProperty("border");

        const br = clampNum(current.attrs.borderRadius, 0, 50, 0);
        if (presetId === "circle" || br >= 50) {
          img.style.borderRadius = "50%";
          img.style.objectFit = "cover";
        } else if (br > 0) {
          img.style.borderRadius = `${br}px`;
          img.style.removeProperty("object-fit");
        } else {
          img.style.removeProperty("border-radius");
          img.style.removeProperty("object-fit");
        }

        const shadowKey = (current.attrs.shadow as ImageShadowPreset) || "none";
        const shadowCss = IMAGE_SHADOW_CSS[shadowKey] ?? "";
        if (shadowCss) img.style.boxShadow = shadowCss;
        else img.style.removeProperty("box-shadow");

        if (presetId === "polaroid") {
          img.style.padding = "8px 8px 24px 8px";
          img.style.background = "#FFFFFF";
        } else {
          img.style.removeProperty("padding");
          img.style.removeProperty("background");
        }

        const op = clampNum(current.attrs.opacity, 10, 100, 100);
        if (op < 100) img.style.opacity = String(op / 100);
        else img.style.removeProperty("opacity");

        const cssFilter = buildImageCssFilter(current.attrs);
        if (cssFilter) img.style.filter = cssFilter;
        else img.style.removeProperty("filter");
      };
      syncImg();

      let removeDragListeners: (() => void) | null = null;

      const commitAttrs = (patch: Record<string, unknown>) => {
        img.style.removeProperty("width");
        img.style.removeProperty("height");
        sizeBadge.hidden = true;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") {
          syncImg();
          return;
        }
        const imageNode = editor.state.doc.nodeAt(pos);
        if (!imageNode || imageNode.type.name !== "image") {
          syncImg();
          return;
        }
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...imageNode.attrs,
            ...patch,
          }),
        );
      };

      const beginResize = (edge: (typeof resizeEdges)[number], event: MouseEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        removeDragListeners?.();
        const ownerDocument = wrap.ownerDocument;
        const zoom = editorZoom(editor.view.dom);
        const rect = img.getBoundingClientRect();
        const startWidth = Math.max(MIN_WIDTH, rect.width / zoom);
        const startHeight = Math.max(MIN_HEIGHT, rect.height / zoom);
        const aspect = startWidth / Math.max(1, startHeight);
        const parentWidth = wrap.parentElement?.getBoundingClientRect().width ?? 0;
        const maxWidth = parentWidth > 0 ? Math.max(MIN_WIDTH, parentWidth / zoom) : Number.POSITIVE_INFINITY;
        const startX = event.clientX;
        const startY = event.clientY;
        const lockAspect = current.attrs.lockAspect !== false;
        let previewWidth = Math.min(maxWidth, startWidth);
        let previewHeight: number | null = null;
        let moved = false;

        const isCorner = edge.length === 2;
        const isHorizontalOnly = edge === "e" || edge === "w";
        const isVerticalOnly = edge === "n" || edge === "s";

        const move = (moveEvent: MouseEvent) => {
          moveEvent.preventDefault();
          const dx = (moveEvent.clientX - startX) / zoom;
          const dy = (moveEvent.clientY - startY) / zoom;
          if (dx !== 0 || dy !== 0) moved = true;

          const freeRatio = !lockAspect || moveEvent.shiftKey;
          if (isHorizontalOnly) {
            const sign = edge === "w" ? -1 : 1;
            previewWidth = Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(startWidth + sign * dx)));
            previewHeight = freeRatio ? Math.round(startHeight) : null;
          } else if (isVerticalOnly) {
            const sign = edge === "n" ? -1 : 1;
            const nextH = Math.max(MIN_HEIGHT, Math.round(startHeight + sign * dy));
            if (freeRatio) {
              previewWidth = Math.round(startWidth);
              previewHeight = nextH;
            } else {
              previewWidth = Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(nextH * aspect)));
              previewHeight = null;
            }
          } else if (isCorner) {
            const signX = edge.includes("w") ? -1 : 1;
            const signY = edge.includes("n") ? -1 : 1;
            previewWidth = Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(startWidth + signX * dx)));
            previewHeight = freeRatio ? Math.max(MIN_HEIGHT, Math.round(startHeight + signY * dy)) : null;
          }

          img.style.width = `${previewWidth}px`;
          img.setAttribute("width", String(previewWidth));
          if (previewHeight !== null) {
            img.style.height = `${previewHeight}px`;
            img.setAttribute("height", String(previewHeight));
          } else {
            img.style.removeProperty("height");
            img.removeAttribute("height");
          }
          const displayH = previewHeight ?? Math.round(previewWidth / Math.max(0.05, aspect));
          sizeBadge.textContent = `${previewWidth} × ${displayH} px`;
          sizeBadge.hidden = false;
        };

        const finish = (upEvent: MouseEvent) => {
          upEvent.preventDefault();
          removeDragListeners?.();
          if (moved) {
            commitAttrs({
              width: String(Math.round(previewWidth)),
              height: previewHeight !== null ? String(Math.round(previewHeight)) : null,
            });
          } else {
            img.style.removeProperty("width");
            img.style.removeProperty("height");
            sizeBadge.hidden = true;
            syncImg();
          }
        };

        ownerDocument.body.classList.add("ed-obj-dragging");
        removeDragListeners = () => {
          ownerDocument.body.classList.remove("ed-obj-dragging");
          ownerDocument.removeEventListener("mousemove", move, true);
          ownerDocument.removeEventListener("mouseup", finish, true);
          removeDragListeners = null;
        };
        ownerDocument.addEventListener("mousemove", move, true);
        ownerDocument.addEventListener("mouseup", finish, true);
      };

      for (const edge of resizeEdges) {
        const h = document.createElement("span");
        h.className = edge === "se" ? "ed-img-handle ed-img-h-se" : `ed-img-h ed-img-h-${edge}`;
        h.dataset.edge = edge;
        h.contentEditable = "false";
        h.setAttribute("role", "separator");
        h.setAttribute("aria-label", edge === "se" ? "拖拽调整图片宽度" : `拖拽调整图片尺寸 (${edge})`);
        h.setAttribute("title", "拖拽调整图片尺寸（按住 Shift 自由比例）");
        const onDown = (e: MouseEvent) => beginResize(edge, e);
        h.addEventListener("mousedown", onDown);
        handleEls.push(h);
        handlesWrap.append(h);
      }

      // 自由裁剪拖拽交互
      cropBox.addEventListener("mousedown", (e) => {
        const target = e.target as HTMLElement | null;
        const edge = target?.dataset.cropEdge;
        if (!edge || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        removeDragListeners?.();
        const ownerDocument = wrap.ownerDocument;
        const rect = img.getBoundingClientRect();
        const imgW = Math.max(40, rect.width);
        const imgH = Math.max(40, rect.height);
        const startX = e.clientX;
        const startY = e.clientY;
        const initT = clampImageCropPercent(current.attrs.cropTop);
        const initR = clampImageCropPercent(current.attrs.cropRight);
        const initB = clampImageCropPercent(current.attrs.cropBottom);
        const initL = clampImageCropPercent(current.attrs.cropLeft);
        let nextT = initT;
        let nextR = initR;
        let nextB = initB;
        let nextL = initL;

        const move = (ev: MouseEvent) => {
          ev.preventDefault();
          const dxPct = ((ev.clientX - startX) / imgW) * 100;
          const dyPct = ((ev.clientY - startY) / imgH) * 100;
          if (edge.includes("t")) nextT = clampImageCropPercent(Math.min(90 - initB - 10, initT + dyPct));
          if (edge.includes("b")) nextB = clampImageCropPercent(Math.min(90 - initT - 10, initB - dyPct));
          if (edge.includes("l")) nextL = clampImageCropPercent(Math.min(90 - initR - 10, initL + dxPct));
          if (edge.includes("r")) nextR = clampImageCropPercent(Math.min(90 - initL - 10, initR - dxPct));
          syncCropBox(nextT, nextR, nextB, nextL);
        };
        const finish = (ev: MouseEvent) => {
          ev.preventDefault();
          removeDragListeners?.();
          commitAttrs({ cropTop: nextT, cropRight: nextR, cropBottom: nextB, cropLeft: nextL });
        };
        ownerDocument.body.classList.add("ed-obj-dragging");
        removeDragListeners = () => {
          ownerDocument.body.classList.remove("ed-obj-dragging");
          ownerDocument.removeEventListener("mousemove", move, true);
          ownerDocument.removeEventListener("mouseup", finish, true);
          removeDragListeners = null;
        };
        ownerDocument.addEventListener("mousemove", move, true);
        ownerDocument.addEventListener("mouseup", finish, true);
      });

      const setCropMode = (next: boolean) => {
        cropMode = next;
        wrap.classList.toggle("is-cropping", cropMode);
        cropOverlay.hidden = !cropMode;
        handlesWrap.hidden = cropMode;
        syncImg();
      };

      const onCropModeEvent = (e: Event) => {
        const detail = (e as CustomEvent<ImageCropModeDetail>).detail;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (!detail || typeof pos !== "number") return;
        if (detail.pos === pos) {
          setCropMode(typeof detail.active === "boolean" ? detail.active : !cropMode);
        } else if (cropMode) {
          setCropMode(false);
        }
      };

      const onKeyExitCrop = (e: KeyboardEvent) => {
        if (cropMode && (e.key === "Enter" || e.key === "Escape")) {
          e.preventDefault();
          setCropMode(false);
        }
      };

      window.addEventListener(IMAGE_CROP_MODE_EVENT, onCropModeEvent);
      window.addEventListener("keydown", onKeyExitCrop);

      // 浮于文字上方/衬于文字下方：拖拽图片本体自由移动偏移坐标（ED-X-R-09 Phase 2）
      img.addEventListener("pointerdown", (down) => {
        const wm = current.attrs.ooxmlWrap;
        if (down.button !== 0 || !editor.isEditable || cropMode || (wm !== "front" && wm !== "behind")) return;
        const startX = down.clientX;
        const startY = down.clientY;
        const baseX = typeof current.attrs.layoutOffsetX === "number" ? current.attrs.layoutOffsetX : 0;
        const baseY = typeof current.attrs.layoutOffsetY === "number" ? current.attrs.layoutOffsetY : 0;
        const zoom = editorZoom(editor.view.dom);
        let nextX = baseX;
        let nextY = baseY;
        let moved = false;
        const onMove = (ev: PointerEvent) => {
          const dx = (ev.clientX - startX) / zoom;
          const dy = (ev.clientY - startY) / zoom;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          if (!moved) {
            moved = true;
            wrap.ownerDocument.body.classList.add("ed-obj-dragging");
          }
          nextX = Math.max(-400, Math.min(680, Math.round(baseX + dx)));
          nextY = Math.max(-600, Math.min(800, Math.round(baseY + dy)));
          wrap.style.setProperty("--ed-offset-x", `${nextX}px`);
          wrap.style.setProperty("--ed-offset-y", `${nextY}px`);
          sizeBadge.textContent = `X: ${nextX}, Y: ${nextY} px`;
          sizeBadge.hidden = false;
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove, true);
          window.removeEventListener("pointerup", onUp, true);
          wrap.ownerDocument.body.classList.remove("ed-obj-dragging");
          sizeBadge.hidden = true;
          if (!moved) return;
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos !== "number") return;
          const tr = editor.state.tr;
          if (setObjectLayoutOffset(tr, pos, nextX, nextY)) {
            editor.view.dispatch(tr);
          }
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
      });

      wrap.append(img, handlesWrap, cropOverlay, sizeBadge);
      return {
        dom: wrap,
        update(next) {
          if (next.type.name !== "image") return false;
          current = next;
          wrap.classList.toggle("ed-img-block", isBlock());
          syncImg();
          return true;
        },
        selectNode() {
          wrap.classList.add("selected");
        },
        deselectNode() {
          wrap.classList.remove("selected");
          if (cropMode) setCropMode(false);
        },
        ignoreMutation(m) {
          // 手柄拖动的 DOM 预览变更不回灌 ProseMirror（提交经 command）。
          return m.type !== "selection";
        },
        stopEvent(event) {
          const t = event.target as Node | null;
          if (!t) return false;
          return handlesWrap.contains(t) || cropOverlay.contains(t);
        },
        destroy() {
          removeDragListeners?.();
          window.removeEventListener(IMAGE_CROP_MODE_EVENT, onCropModeEvent);
          window.removeEventListener("keydown", onKeyExitCrop);
          handleEls.length = 0;
        },
      };
    };
  },
});
