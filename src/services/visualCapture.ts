/**
 * PI-AVW-03 · L3 局部真实渲染视觉捕获（VisualCaptureResultV1）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / TERM-AG-026）：
 * 仅捕获应用自身 WebView 目标区域（指定页/幻灯片/选区/Diff 预览/工作台画布），
 * 零系统录屏权限；优先直出 `<canvas>`，常规 DOM 走 SVG foreignObject 离屏画布导出，
 * 严格守住单图 ≤ 4 MiB 上限。
 */

import {
  computeSinglePageHeightPx,
  resolveDocumentPageGeometry,
} from "./pageGeometry";
import { devTrace } from "./feDevLog";
import { resolveSurfaceCaptureTarget } from "./surfaceRenderContract";
import { ensureBuiltinSurfaceContracts } from "./surfaces";
import { requestActiveHtmlVisualCapture } from "../htmlUde";

export type VisualCaptureTargetKind =
  | "page"
  | "slide"
  | "block"
  | "selection"
  | "diff_preview"
  | "workbench";

export interface VisualCaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisualCaptureResultV1 {
  mime: "image/png" | "image/jpeg";
  widthPx: number;
  heightPx: number;
  byteLen: number;
  cropRect: VisualCaptureRect;
  targetKind: VisualCaptureTargetKind;
  dataBase64: string;
}

export const MAX_VISUAL_CAPTURE_BYTES = 4 * 1024 * 1024;

export interface VisualCapturePreviewEntry {
  dataUri: string;
  widthPx: number;
  heightPx: number;
  targetKind: VisualCaptureTargetKind;
}

const MAX_PREVIEW_CACHE = 12;
const recentVisualCaptures = new Map<string, VisualCapturePreviewEntry>();

/** 将本次前端刚捕获的视觉截图缓存在内存中（最多 12 张，零写盘），供聊天流 ToolCallCard 直接呈现给用户。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-025
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=CaptureKeyAndPreview | out=CachedCapturePreview | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function cacheVisualCapturePreview(callId: string, result: VisualCaptureResultV1): void {
  const key = callId.trim();
  if (!key || !result.dataBase64) return;
  if (recentVisualCaptures.has(key)) recentVisualCaptures.delete(key);
  recentVisualCaptures.set(key, {
    dataUri: `data:${result.mime};base64,${result.dataBase64}`,
    widthPx: result.widthPx,
    heightPx: result.heightPx,
    targetKind: result.targetKind,
  });
  while (recentVisualCaptures.size > MAX_PREVIEW_CACHE) {
    const oldest = recentVisualCaptures.keys().next().value;
    if (oldest) recentVisualCaptures.delete(oldest);
    else break;
  }
}

/** 按 toolCallId（兼容 `${turnId}-${callId}` 投影键）读取内存中的视觉截图预览。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-QUERY-SYS-SYS-UI-BRIDGE-012
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=CaptureKey | out=CachedCapturePreview | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export function getVisualCapturePreview(toolCallId: string): VisualCapturePreviewEntry | null {
  if (!toolCallId) return null;
  const direct = recentVisualCaptures.get(toolCallId);
  if (direct) return direct;
  for (const [k, v] of recentVisualCaptures.entries()) {
    if (toolCallId.endsWith(`-${k}`)) return v;
  }
  return null;
}

function isHiddenContainer(el: Element): boolean {
  if (el.closest?.('[aria-hidden="true"]')) return true;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
  }
  return false;
}

/** 严格按优先级列表顺序查找首个可见元素（绝不用逗号选择器，避免 DOM 祖先 .workbench/main 截胡）。 */
function queryFirstVisible(scope: ParentNode, selectors: readonly string[]): Element | null {
  for (const sel of selectors) {
    const candidates = Array.from(scope.querySelectorAll(sel));
    const visible = candidates.find((el) => !isHiddenContainer(el));
    if (visible) return visible;
  }
  return null;
}

function resolveTargetElement(
  targetKind: VisualCaptureTargetKind,
  pageIndex?: number,
  root?: ParentNode | null,
  blockId?: string | null,
  relPath?: string | null,
): { el: Element | null; isDedicatedPageNode: boolean } {
  const scope: ParentNode | null =
    root ?? (typeof document !== "undefined" ? document : null);
  if (!scope) return { el: null, isDedicatedPageNode: false };

  const cleanBlockId = typeof blockId === "string" ? blockId.trim() : "";
  if (cleanBlockId) {
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(cleanBlockId)
        : cleanBlockId.replace(/"/g, '\\"');
    const blockEl = queryFirstVisible(scope, [`[data-block-id="${escaped}"]`]);
    if (blockEl) return { el: blockEl, isDedicatedPageNode: true };
    if (targetKind === "block") return { el: null, isDedicatedPageNode: false };
  }

  if (targetKind === "workbench") {
    const wb = queryFirstVisible(scope, [".workbench", "main"]);
    return { el: wb ?? (scope instanceof Element ? scope : null), isDedicatedPageNode: false };
  }

  if (targetKind === "page" || targetKind === "slide") {
    // 契约二（AG-EMB-01）：独立页面容器的选择器真源统一由渲染面契约提供，
    // 本文件不再维护第二份格式类清单（原与 pageGeometry 双源漂移）。
    ensureBuiltinSurfaceContracts();
    const surfaceTarget = resolveSurfaceCaptureTarget(
      { root: scope, relPath: relPath ?? null, preferDomOnly: Boolean(root) },
      pageIndex ?? 1,
    );
    if (surfaceTarget?.dedicatedPage && surfaceTarget.element) {
      return { el: surfaceTarget.element, isDedicatedPageNode: true };
    }
    const editorSurface = queryFirstVisible(scope, [
      ".editor-paper .ProseMirror",
      ".editor-paper",
      ".ed-canvas",
      ".ProseMirror",
      ".prv-panel",
    ]);
    if (editorSurface) return { el: editorSurface, isDedicatedPageNode: false };
  }
  if (targetKind === "diff_preview") {
    const diffEl = queryFirstVisible(scope, [
      ".de-green-review",
      "[data-diff-preview]",
      ".editor-paper .ProseMirror",
      ".ed-canvas",
      ".ProseMirror",
    ]);
    if (diffEl) return { el: diffEl, isDedicatedPageNode: false };
  }
  if (targetKind === "selection" && typeof window !== "undefined") {
    const sel = window.getSelection?.();
    const anchor = sel?.anchorNode;
    if (anchor) {
      return { el: anchor instanceof Element ? anchor : anchor.parentElement, isDedicatedPageNode: false };
    }
  }
  return {
    el:
      queryFirstVisible(scope, [
        ".editor-paper .ProseMirror",
        ".editor-paper",
        ".ed-canvas",
        ".ProseMirror",
        ".prv-panel",
        "main",
      ]) ?? (scope instanceof Element ? scope : null),
    isDedicatedPageNode: false,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** 将同源 data:image/svg+xml 光栅化为 PNG data URI（避免直接上传 svg+xml 给仅接受 PNG/JPEG 的视觉管道）。 */
async function rasterizeDataUriToPng(
  dataUri: string,
  width: number,
  height: number,
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve();
      };
      img.onerror = () => reject(new Error("data URI rasterize failed"));
      img.src = dataUri;
    });
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * 将已加载的 HTMLImageElement 转为 data:image/png|jpeg;base64,...：
 * 1) 优先直读 data:image/png|jpeg；
 * 2) 其次同源 canvas.toDataURL；
 * 3) 若因 Tauri asset:// / blob: 跨源触发 SecurityError，则经 fetch(src) 拉取原始字节转为同源 data URI（SVG 再光栅化为 PNG）。
 */
async function rasterizeImageElementToDataUri(imgEl: HTMLImageElement): Promise<{
  dataUri: string;
  width: number;
  height: number;
} | null> {
  if (typeof document === "undefined") return null;
  const src = imgEl.getAttribute("src") || "";
  const fallbackW = imgEl.naturalWidth || Math.round(imgEl.getBoundingClientRect().width) || 640;
  const fallbackH = imgEl.naturalHeight || Math.round(imgEl.getBoundingClientRect().height) || 360;
  const scale = Math.min(1, 1600 / Math.max(1, fallbackW), 2200 / Math.max(1, fallbackH));
  const w = Math.max(1, Math.round(fallbackW * scale));
  const h = Math.max(1, Math.round(fallbackH * scale));

  if (src.startsWith("data:image/png;base64,") || src.startsWith("data:image/jpeg;base64,")) {
    return { dataUri: src, width: w, height: h };
  }
  if (src.startsWith("data:image/svg+xml")) {
    const png = await rasterizeDataUriToPng(src, w, h);
    if (png) return { dataUri: png, width: w, height: h };
  }

  // 2) 同源 <img> 直接经 canvas 导出
  if (imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
    try {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(imgEl, 0, 0, w, h);
        return { dataUri: c.toDataURL("image/png"), width: w, height: h };
      }
    } catch {
      // Tauri asset:// / 跨源图片会污染 canvas 抛出 SecurityError，转入 fetch 兜底
    }
  }

  // 3) 跨源 asset:// / http://asset.localhost / blob: 经 fetch 拉取字节并转为同源 data URI
  if (src && typeof fetch === "function") {
    try {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      const contentType = (resp.headers.get("content-type") || "").toLowerCase();
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > MAX_VISUAL_CAPTURE_BYTES) return null;
      const b64 = bytesToBase64(buf);
      if (contentType.includes("jpeg") || contentType.includes("jpg")) {
        return { dataUri: `data:image/jpeg;base64,${b64}`, width: w, height: h };
      }
      if (contentType.includes("svg")) {
        const svgUri = `data:image/svg+xml;base64,${b64}`;
        const png = await rasterizeDataUriToPng(svgUri, w, h);
        if (png) return { dataUri: png, width: w, height: h };
        return null;
      }
      // 默认 PNG（含 asset:// 无显式 content-type 的 PNG 字节）
      return { dataUri: `data:image/png;base64,${b64}`, width: w, height: h };
    } catch {
      return null;
    }
  }
  return null;
}

/** 将克隆 DOM 子树内所有非 data: 的 <img> 异步内联为 data:image/png|jpeg，确保 SVG foreignObject 完整渲染地图/图表/插图。 */
async function inlineImagesForForeignObject(source: Element, cloned: Element): Promise<void> {
  const srcImgs = Array.from(source.querySelectorAll("img"));
  const dstImgs = Array.from(cloned.querySelectorAll("img"));
  const count = Math.min(srcImgs.length, dstImgs.length);
  await Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const sImg = srcImgs[i];
      const dImg = dstImgs[i];
      const curSrc = dImg.getAttribute("src") || "";
      if (curSrc.startsWith("data:image/png;base64,") || curSrc.startsWith("data:image/jpeg;base64,")) {
        return;
      }
      const inlined = await rasterizeImageElementToDataUri(sImg);
      if (inlined) {
        dImg.setAttribute("src", inlined.dataUri);
      }
    }),
  );
}

function estimateBase64Bytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function parseDataUri(dataUri: string): { mime: "image/png" | "image/jpeg"; base64: string } | null {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
  if (!match) return null;
  return {
    mime: match[1] as "image/png" | "image/jpeg",
    base64: match[2],
  };
}

/**
 * @GOV
 * codes:    BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-VERIFY-002, BR-SYS-DATA-009
 * term_ref: TERM-AG-026
 * boundary: in=VisualCaptureOptions(targetKind,pageIndex,rootElement) | out=VisualCaptureResultV1(inAppCroppedImageUnder4MiB) | does_not=invoke_os_screen_recording_or_mutate_document
 */
export async function captureVisualTarget(options?: {
  targetKind?: VisualCaptureTargetKind;
  pageIndex?: number;
  blockId?: string | null;
  relPath?: string | null;
  root?: ParentNode | null;
}): Promise<VisualCaptureResultV1> {
  const targetKind: VisualCaptureTargetKind = options?.targetKind ?? (options?.blockId ? "block" : "page");
  // SYS-VISUAL-PROBE-PPTX-HTML-01（HTML-3.1）：独立 HTML 目标优先走受控冻结快照离屏栅格化，
  // 彻底规避对跨源 sandboxed iframe 截图产白框的问题；无活跃 HTML 会话或失败时回落常规 DOM 路径。
  if (
    !options?.root
    && options?.relPath
    && /\.html?$/i.test(options.relPath.trim())
    && targetKind !== "workbench"
    && targetKind !== "diff_preview"
  ) {
    const htmlCap = await requestActiveHtmlVisualCapture(options.relPath.trim(), {
      maxWidth: 1600,
      maxHeight: 2200,
    }).catch(() => ({ ok: false as const }));
    if (htmlCap.ok && htmlCap.dataUrl) {
      const parsed = parseDataUri(htmlCap.dataUrl);
      if (parsed) {
        const byteLen = estimateBase64Bytes(parsed.base64);
        if (byteLen <= MAX_VISUAL_CAPTURE_BYTES) {
          const w = Math.max(1, Math.round(htmlCap.width ?? 1120));
          const h = Math.max(1, Math.round(htmlCap.height ?? 800));
          return {
            mime: parsed.mime,
            widthPx: w,
            heightPx: h,
            byteLen,
            cropRect: { x: 0, y: 0, width: w, height: h },
            targetKind,
            dataBase64: parsed.base64,
          };
        }
      }
    }
  }
  const { el, isDedicatedPageNode } = resolveTargetElement(
    targetKind,
    options?.pageIndex,
    options?.root,
    options?.blockId,
    options?.relPath,
  );
  if (!el) {
    throw new Error(
      options?.blockId
        ? `当前视口未找到目标块 data-block-id="${options.blockId}"`
        : "当前工作台无可捕获的可视目标区域",
    );
  }

  const rect = el.getBoundingClientRect();
  const widthPx = Math.max(1, Math.min(1600, Math.round(rect.width || 800)));

  // 契约二：单页视觉捕获统一消费 PageGeometry 真源，严格按单页纸张切片裁剪，
  // 彻底杜绝连续流下 page_index=1 截出跨多页长条图（如 619x1773）。
  let continuousPageOffsetY = 0;
  let heightPx = Math.max(1, Math.min(2200, Math.round(rect.height || 600)));

  if (!isDedicatedPageNode && targetKind === "page") {
    const requestedPage = Math.max(1, Math.round(options?.pageIndex ?? 1));
    const geom = resolveDocumentPageGeometry({
      relPath: options?.relPath,
      root: options?.root ?? el,
      preferDomOnly: Boolean(options?.root),
    });
    const matchedSlice =
      geom.slices[Math.min(Math.max(0, requestedPage - 1), Math.max(0, geom.slices.length - 1))];
    const singlePageMaxH = computeSinglePageHeightPx(widthPx);
    if (matchedSlice) {
      continuousPageOffsetY = Math.max(0, matchedSlice.topOffsetPx);
      // 单页高度绝不超过按当前宽计算的 A4 单页比例上限（约 1 : 1.414）
      heightPx = Math.max(
        1,
        Math.min(singlePageMaxH, matchedSlice.heightPx),
      );
    } else {
      continuousPageOffsetY = Math.max(0, Math.round((requestedPage - 1) * singlePageMaxH));
      const remaining = Math.max(1, Math.round((rect.height || singlePageMaxH) - continuousPageOffsetY));
      heightPx = Math.max(1, Math.min(singlePageMaxH, remaining));
    }
  }

  const cropRect: VisualCaptureRect = {
    x: Math.round(rect.left || 0),
    y: Math.round((rect.top || 0) + continuousPageOffsetY),
    width: widthPx,
    height: heightPx,
  };

  // 1) 目标本身或内部主画布是 <canvas> 时，直接导出 PNG（零外部依赖、100% 像素保真）
  const canvasEl =
    el.tagName === "CANVAS"
      ? (el as HTMLCanvasElement)
      : (el.querySelector("canvas") as HTMLCanvasElement | null);
  if (canvasEl && typeof canvasEl.toDataURL === "function") {
    const uri = canvasEl.toDataURL("image/png");
    const parsed = parseDataUri(uri);
    if (parsed) {
      const byteLen = estimateBase64Bytes(parsed.base64);
      if (byteLen > MAX_VISUAL_CAPTURE_BYTES) {
        // P0-4：直出画布同样不得因超限直接崩溃，走统一阶梯降级。
        const encoded = encodeCanvasWithinBudget(canvasEl, MAX_VISUAL_CAPTURE_BYTES, 1);
        return {
          mime: encoded.mime,
          widthPx: canvasEl.width || widthPx,
          heightPx: canvasEl.height || heightPx,
          byteLen: encoded.byteLen,
          cropRect,
          targetKind,
          dataBase64: encoded.base64,
        };
      }
      return {
        mime: parsed.mime,
        widthPx: canvasEl.width || widthPx,
        heightPx: canvasEl.height || heightPx,
        byteLen,
        cropRect,
        targetKind,
        dataBase64: parsed.base64,
      };
    }
  }

  // 1b) 若精确捕获单个图片/视觉块（如世界地图、图表、SVG 插图），直接导出该 <img> 真实像素，100% 保真不白框
  if (targetKind === "block") {
    const directImg =
      el.tagName === "IMG"
        ? (el as HTMLImageElement)
        : (() => {
            const imgs = el.querySelectorAll("img");
            const textLen = (el.textContent || "").replace(/\uFFFC/g, "").trim().length;
            return imgs.length === 1 && textLen < 40 ? (imgs[0] as HTMLImageElement) : null;
          })();
    if (directImg) {
      const rasterized = await rasterizeImageElementToDataUri(directImg);
      const parsed = rasterized ? parseDataUri(rasterized.dataUri) : null;
      if (rasterized && parsed) {
        const byteLen = estimateBase64Bytes(parsed.base64);
        if (byteLen <= MAX_VISUAL_CAPTURE_BYTES) {
          return {
            mime: parsed.mime,
            widthPx: rasterized.width,
            heightPx: rasterized.height,
            byteLen,
            cropRect,
            targetKind,
            dataBase64: parsed.base64,
          };
        }
      }
    }
  }

const INLINE_STYLE_PROPS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "textDecoration",
  "color",
  "backgroundColor",
  "backgroundImage",
  "padding",
  "margin",
  "border",
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderRadius",
  "borderCollapse",
  "borderSpacing",
  "boxShadow",
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "zIndex",
  "transform",
  "transformOrigin",
  "flex",
  "flexDirection",
  "flexGrow",
  "flexShrink",
  "justifyContent",
  "alignItems",
  "alignSelf",
  "gap",
  "gridTemplateColumns",
  "boxSizing",
  "textAlign",
  "textIndent",
  "verticalAlign",
  "whiteSpace",
  "wordBreak",
  "listStyleType",
  "overflow",
  "opacity",
  "width",
  "minWidth",
  "maxWidth",
  "height",
  "minHeight",
] as const;

const PSEUDO_STYLE_PROPS = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "width",
  "height",
  "margin",
  "padding",
  "backgroundColor",
  "backgroundImage",
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderRadius",
  "color",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "opacity",
  "boxSizing",
  "transform",
] as const;

/** 计算元素实际生效的视觉缩放比例（兼容 CSS `zoom`，防止 78% 等缩放下 SVG foreignObject 右偏/裁切）。 */
function resolveEffectiveZoomScale(el: Element, visualWidthPx: number): number {
  const htmlEl = el as HTMLElement;
  const layoutWidth = typeof htmlEl.offsetWidth === "number" ? htmlEl.offsetWidth : 0;
  if (layoutWidth > 0 && visualWidthPx > 0) {
    const ratio = visualWidthPx / layoutWidth;
    if (Number.isFinite(ratio) && ratio >= 0.25 && ratio <= 4) {
      return ratio;
    }
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const rawZoom = (window.getComputedStyle(el) as CSSStyleDeclaration & { zoom?: string }).zoom;
    const parsed = rawZoom ? Number.parseFloat(rawZoom) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.25 && parsed <= 4) {
      return parsed;
    }
  }
  return 1;
}

/** 将可见装饰性 ::before / ::after 伪元素物化为真实子节点，避免 SVG foreignObject 脱离 styles.css 后丢失封面装饰线。 */
function materializePseudoElement(
  source: Element,
  target: HTMLElement,
  pseudo: "::before" | "::after",
): void {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return;
  let pcs: CSSStyleDeclaration;
  try {
    pcs = window.getComputedStyle(source, pseudo);
  } catch (err) {
    console.debug("[SYS-SYS-UI-BRIDGE] materializePseudoElement skip:", err instanceof Error ? err.message : String(err));
    return;
  }
  const rawContent = (pcs.content || "").trim();
  if (!rawContent || rawContent === "none" || rawContent === "normal") return;
  const unquoted =
    (rawContent.startsWith('"') && rawContent.endsWith('"')) ||
    (rawContent.startsWith("'") && rawContent.endsWith("'"))
      ? rawContent.slice(1, -1)
      : rawContent;
  const hasVisibleBox =
    (Number.parseFloat(pcs.width) > 0 && Number.parseFloat(pcs.height) > 0) ||
    (pcs.backgroundColor && pcs.backgroundColor !== "rgba(0, 0, 0, 0)" && pcs.backgroundColor !== "transparent") ||
    Boolean(unquoted);
  if (!hasVisibleBox) return;
  const ownerDoc = target.ownerDocument;
  if (!ownerDoc) return;
  const el = ownerDoc.createElement("span");
  el.setAttribute("data-visual-capture-pseudo", pseudo.slice(2));
  if (unquoted) el.textContent = unquoted;
  for (const prop of PSEUDO_STYLE_PROPS) {
    const val = pcs[prop];
    if (val) el.style[prop] = val;
  }
  if (pseudo === "::before") {
    target.insertBefore(el, target.firstChild);
  } else {
    target.appendChild(el);
  }
}

/** 将真实计算样式内联到克隆节点，避免 SVG foreignObject 脱离外链 styles.css 后样式丢失。 */
function inlineComputedStyles(source: Element, target: Element, maxNodes = 3000): void {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return;
  const srcQueue: Element[] = [source];
  const dstQueue: Element[] = [target];
  let visited = 0;
  while (srcQueue.length > 0 && dstQueue.length > 0 && visited < maxNodes) {
    const s = srcQueue.shift()!;
    const d = dstQueue.shift()! as HTMLElement;
    visited += 1;
    if (d.style) {
      const cs = window.getComputedStyle(s);
      for (const prop of INLINE_STYLE_PROPS) {
        const val = cs[prop];
        if (val) d.style[prop] = val;
      }
    }
    const sChildren = s.children;
    const dChildren = d.children;
    const count = Math.min(sChildren.length, dChildren.length);
    for (let i = 0; i < count; i += 1) {
      srcQueue.push(sChildren[i]);
      dstQueue.push(dChildren[i]);
    }
    if (d.style) {
      materializePseudoElement(s, d, "::before");
      materializePseudoElement(s, d, "::after");
    }
  }
}

  // 2) 常规 DOM 区域：经计算样式内联 + 图片 data URI 内联 + SVG foreignObject 离屏光栅化为 PNG（无需系统录屏权限）
  if (typeof document === "undefined" || typeof XMLSerializer === "undefined") {
    throw new Error("当前运行环境不支持前端离屏视觉渲染");
  }
  const zoomScale = resolveEffectiveZoomScale(el, widthPx);
  const cssWidth = Math.max(1, Math.round(widthPx / zoomScale));
  const cssHeight = Math.max(1, Math.round(heightPx / zoomScale));
  const cssOffsetY = Math.max(0, Math.round(continuousPageOffsetY / zoomScale));

  const cloned = el.cloneNode(true) as HTMLElement;
  inlineComputedStyles(el, cloned, 3000);
  // 归一化根节点外边距、宽度与 CSS zoom，确保 foreignObject 内以 1:1 布局坐标渲染再按 viewBox 等比光栅化，
  // 消除编辑区缩放/居中导致的右偏与右侧裁切。
  cloned.style.margin = "0";
  cloned.style.marginTop = "0";
  cloned.style.marginRight = "0";
  cloned.style.marginBottom = "0";
  cloned.style.marginLeft = "0";
  (cloned.style as CSSStyleDeclaration & { zoom?: string }).zoom = "1";
  cloned.style.boxSizing = "border-box";
  cloned.style.width = `${cssWidth}px`;
  cloned.style.minWidth = `${cssWidth}px`;
  cloned.style.maxWidth = `${cssWidth}px`;

  await inlineImagesForForeignObject(el, cloned);
  const serialized = new XMLSerializer().serializeToString(cloned);
  const innerOffsetStyle =
    cssOffsetY > 0
      ? ` style="transform:translateY(-${cssOffsetY}px);transform-origin:top left;"`
      : "";
  const fontFaceCss = collectInlineFontFaceCss();
  const fontStyleTag = fontFaceCss ? `<style type="text/css">${fontFaceCss}</style>` : "";
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cssWidth} ${cssHeight}" width="${widthPx}" height="${heightPx}"><foreignObject width="${cssWidth}" height="${cssHeight}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${cssWidth}px;height:${cssHeight}px;overflow:hidden;position:relative;">${fontStyleTag}<div${innerOffsetStyle}>${serialized}</div></div></foreignObject></svg>`;
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  // P1-4：以物理像素绘制提升 Retina 清晰度；`widthPx`/`heightPx` 仍上报 CSS 逻辑尺寸。
  const dpr = resolveCaptureDpr();
  const physicalWidth = Math.max(1, Math.min(3200, Math.round(widthPx * dpr)));
  const physicalHeight = Math.max(1, Math.min(4400, Math.round(heightPx * dpr)));

  const canvas = document.createElement("canvas");
  canvas.width = physicalWidth;
  canvas.height = physicalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法创建离屏 2D 画布上下文");
  }

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, physicalWidth, physicalHeight);
      ctx.drawImage(img, 0, 0, physicalWidth, physicalHeight);
      resolve();
    };
    img.onerror = () => reject(new Error("DOM 视觉离屏光栅化失败"));
    img.src = svgDataUrl;
  });

  // P0-4：预算内确定性编码，超限走阶梯降级而非崩溃。
  const encoded = encodeCanvasWithinBudget(canvas, MAX_VISUAL_CAPTURE_BYTES, dpr);

  return {
    mime: encoded.mime,
    widthPx,
    heightPx,
    byteLen: encoded.byteLen,
    cropRect,
    targetKind,
    dataBase64: encoded.base64,
  };
}

/** 捕获用 DPR：限制在 [1, 2]，避免 Retina 下体积/耗时失控。 */
function resolveCaptureDpr(): number {
  const raw = typeof window !== "undefined" ? Number(window.devicePixelRatio) : 1;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(2, Math.max(1, raw));
}

const MAX_FONT_FACE_CSS_CHARS = 64 * 1024;

/**
 * 收集同源样式表中的 `@font-face` 规则并内联进 SVG，减少 foreignObject 脱离文档后
 * 中文字体/自定义字体回退成默认字形。跨域样式表因浏览器安全策略不可读，跳过并记录。
 */
function collectInlineFontFaceCss(): string {
  if (typeof document === "undefined" || !document.styleSheets) return "";
  const chunks: string[] = [];
  let total = 0;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch (err) {
      devTrace("SYS-UI-BRIDGE", "DEBUG", "visual_capture.fontface_skipped", String(err));
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) {
      const text = rule?.cssText ?? "";
      if (!/^@font-face/i.test(text.trim())) continue;
      if (total + text.length > MAX_FONT_FACE_CSS_CHARS) break;
      chunks.push(text);
      total += text.length;
    }
    if (total >= MAX_FONT_FACE_CSS_CHARS) break;
  }
  return chunks.join("\n");
}

/** 阶梯降级结果：如实标注最终 mime 与实际字节数。 */
export interface EncodedCaptureImage {
  mime: "image/png" | "image/jpeg";
  base64: string;
  byteLen: number;
  /** 最终采用的缩放比例（1 表示未缩放）。 */
  scale: number;
}

function scaleCanvas(source: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const width = Math.max(1, Math.round(source.width * factor));
  const height = Math.max(1, Math.round(source.height * factor));
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("无法创建离屏 2D 画布上下文");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return out;
}

/**
 * EMB-1-2（P0-4）：在 4 MiB 预算内确定性编码画布，禁止直接抛错。
 * 阶梯：PNG@DPR → PNG@1x（DPR>1）→ JPEG 0.85 → 0.75x JPEG 0.75 → 0.5x JPEG 0.65 → 明确失败。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-022
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=CanvasAndBudget | out=BudgetedEncodedImage | does_not=own_decision
 */
export function encodeCanvasWithinBudget(
  canvas: HTMLCanvasElement,
  maxBytes: number = MAX_VISUAL_CAPTURE_BYTES,
  dpr: number = 1,
): EncodedCaptureImage {
  const steps: Array<{ scale: number; mime: "image/png" | "image/jpeg"; quality?: number }> = [
    { scale: 1, mime: "image/png" },
  ];
  if (dpr > 1.01) steps.push({ scale: 1 / dpr, mime: "image/png" });
  steps.push(
    { scale: 1, mime: "image/jpeg", quality: 0.85 },
    { scale: 0.75, mime: "image/jpeg", quality: 0.75 },
    { scale: 0.5, mime: "image/jpeg", quality: 0.65 },
  );

  let lastByteLen = 0;
  for (const step of steps) {
    const target = step.scale === 1 ? canvas : scaleCanvas(canvas, step.scale);
    const uri =
      step.mime === "image/jpeg"
        ? target.toDataURL("image/jpeg", step.quality)
        : target.toDataURL("image/png");
    const parsed = parseDataUri(uri);
    if (!parsed) continue;
    const byteLen = estimateBase64Bytes(parsed.base64);
    lastByteLen = byteLen;
    if (byteLen <= maxBytes) {
      return { mime: parsed.mime, base64: parsed.base64, byteLen, scale: step.scale };
    }
  }
  const budgetLabel =
    maxBytes >= 1024 * 1024
      ? `${Math.round(maxBytes / 1024 / 1024)} MiB`
      : `${maxBytes} bytes`;
  throw new Error(`视觉捕获体积 ${lastByteLen} bytes 在阶梯降级后仍超出 ${budgetLabel} 上限`);
}
