/**
 * PI-AVW-03 · L3 局部真实渲染视觉捕获（VisualCaptureResultV1）
 *
 * 承接 A-SYS-I-P-01 §3.9（BR-SYS-DATA-009）与 A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002 / TERM-AG-026）：
 * 仅捕获应用自身 WebView 目标区域（指定页/幻灯片/选区/Diff 预览/工作台画布），
 * 零系统录屏权限；优先直出 `<canvas>`，常规 DOM 走 SVG foreignObject 离屏画布导出，
 * 严格守住单图 ≤ 4 MiB 上限。
 */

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

function resolveTargetElement(
  targetKind: VisualCaptureTargetKind,
  pageIndex?: number,
  root?: ParentNode | null,
  blockId?: string | null,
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
    const blockEl = scope.querySelector(`[data-block-id="${escaped}"]`);
    if (blockEl) return { el: blockEl, isDedicatedPageNode: true };
    if (targetKind === "block") return { el: null, isDedicatedPageNode: false };
  }

  if (targetKind === "page" || targetKind === "slide") {
    const pages = Array.from(
      scope.querySelectorAll("[data-page-index], .doc-page, .docx-page, .pptx-slide-canvas"),
    );
    if (pages.length > 0) {
      const idx = Math.max(0, Math.min(pages.length - 1, (pageIndex ?? 1) - 1));
      return { el: pages[idx], isDedicatedPageNode: true };
    }
  }
  if (targetKind === "diff_preview") {
    const diffEl = scope.querySelector(".de-green-review, [data-diff-preview], .ed-canvas, .ProseMirror");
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
      scope.querySelector(".ed-canvas, .ProseMirror, .prv-panel, .workbench, main") ??
      (scope instanceof Element ? scope : null),
    isDedicatedPageNode: false,
  };
}

/** 将已加载的 HTMLImageElement 直接导出为 data:image/png;base64,...，避免 SVG foreignObject 屏蔽 asset:// / blob: URL 导致图片变白框。 */
function rasterizeImageElementToDataUri(imgEl: HTMLImageElement): {
  dataUri: string;
  width: number;
  height: number;
} | null {
  if (typeof document === "undefined") return null;
  const src = imgEl.getAttribute("src") || "";
  if (src.startsWith("data:image/png;base64,") || src.startsWith("data:image/jpeg;base64,")) {
    const w = imgEl.naturalWidth || Math.round(imgEl.getBoundingClientRect().width) || 640;
    const h = imgEl.naturalHeight || Math.round(imgEl.getBoundingClientRect().height) || 360;
    return { dataUri: src, width: Math.min(1600, Math.max(1, w)), height: Math.min(2200, Math.max(1, h)) };
  }
  if (!imgEl.complete || !imgEl.naturalWidth || !imgEl.naturalHeight) return null;
  const scale = Math.min(1, 1600 / imgEl.naturalWidth, 2200 / imgEl.naturalHeight);
  const w = Math.max(1, Math.round(imgEl.naturalWidth * scale));
  const h = Math.max(1, Math.round(imgEl.naturalHeight * scale));
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(imgEl, 0, 0, w, h);
    return { dataUri: c.toDataURL("image/png"), width: w, height: h };
  } catch {
    return null;
  }
}

/** 将克隆 DOM 子树内所有非 data: 的已加载 <img> 内联为 data:image/png，确保 SVG foreignObject 完整渲染地图/图表/插图。 */
function inlineImagesForForeignObject(source: Element, cloned: Element): void {
  const srcImgs = Array.from(source.querySelectorAll("img"));
  const dstImgs = Array.from(cloned.querySelectorAll("img"));
  const count = Math.min(srcImgs.length, dstImgs.length);
  for (let i = 0; i < count; i += 1) {
    const sImg = srcImgs[i];
    const dImg = dstImgs[i];
    const curSrc = dImg.getAttribute("src") || "";
    if (curSrc.startsWith("data:image/")) continue;
    const inlined = rasterizeImageElementToDataUri(sImg);
    if (inlined) {
      dImg.setAttribute("src", inlined.dataUri);
    }
  }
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
  root?: ParentNode | null;
}): Promise<VisualCaptureResultV1> {
  const targetKind: VisualCaptureTargetKind = options?.targetKind ?? (options?.blockId ? "block" : "page");
  const { el, isDedicatedPageNode } = resolveTargetElement(
    targetKind,
    options?.pageIndex,
    options?.root,
    options?.blockId,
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
  // 连续流文档按 pageIndex 裁剪时采用单页标准高度（约 1123px），避免永远只截第 1 页顶部
  const continuousPageOffsetY =
    !isDedicatedPageNode && targetKind === "page" && typeof options?.pageIndex === "number" && options.pageIndex > 1
      ? Math.max(0, Math.round((options.pageIndex - 1) * 1123))
      : 0;
  const heightPx =
    continuousPageOffsetY > 0
      ? Math.min(1300, Math.max(400, Math.round((rect.height || 1200) - continuousPageOffsetY)))
      : Math.max(1, Math.min(2200, Math.round(rect.height || 600)));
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
        throw new Error(`视觉捕获体积 ${byteLen} bytes 超出 4 MiB 上限`);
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
      const rasterized = rasterizeImageElementToDataUri(directImg);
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
  "lineHeight",
  "color",
  "backgroundColor",
  "padding",
  "margin",
  "border",
  "borderRadius",
  "display",
  "boxSizing",
  "textAlign",
  "whiteSpace",
  "width",
  "height",
] as const;

/** 将真实计算样式内联到克隆节点，避免 SVG foreignObject 脱离外链 styles.css 后样式丢失。 */
function inlineComputedStyles(source: Element, target: Element, maxNodes = 400): void {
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
  }
}

  // 2) 常规 DOM 区域：经计算样式内联 + 图片 data URI 内联 + SVG foreignObject 离屏光栅化为 PNG（无需系统录屏权限）
  if (typeof document === "undefined" || typeof XMLSerializer === "undefined") {
    throw new Error("当前运行环境不支持前端离屏视觉渲染");
  }
  const cloned = el.cloneNode(true) as HTMLElement;
  inlineComputedStyles(el, cloned, 1200);
  inlineImagesForForeignObject(el, cloned);
  const serialized = new XMLSerializer().serializeToString(cloned);
  const offsetStyle =
    continuousPageOffsetY > 0
      ? `style="transform:translateY(-${continuousPageOffsetY}px);transform-origin:top left;"`
      : "";
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" ${offsetStyle}>${serialized}</div></foreignObject></svg>`;
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("无法创建离屏 2D 画布上下文");
  }

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, widthPx, heightPx);
      ctx.drawImage(img, 0, 0, widthPx, heightPx);
      resolve();
    };
    img.onerror = () => reject(new Error("DOM 视觉离屏光栅化失败"));
    img.src = svgDataUrl;
  });

  const dataUri = canvas.toDataURL("image/png");
  const parsed = parseDataUri(dataUri);
  if (!parsed) {
    throw new Error("视觉捕获编码为 PNG 失败");
  }
  const byteLen = estimateBase64Bytes(parsed.base64);
  if (byteLen > MAX_VISUAL_CAPTURE_BYTES) {
    throw new Error(`视觉捕获体积 ${byteLen} bytes 超出 4 MiB 上限`);
  }

  return {
    mime: parsed.mime,
    widthPx,
    heightPx,
    byteLen,
    cropRect,
    targetKind,
    dataBase64: parsed.base64,
  };
}
