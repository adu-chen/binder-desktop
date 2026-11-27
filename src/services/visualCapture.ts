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
): Element | null {
  const scope: ParentNode | null =
    root ?? (typeof document !== "undefined" ? document : null);
  if (!scope) return null;

  if (targetKind === "page" || targetKind === "slide") {
    const pages = Array.from(
      scope.querySelectorAll("[data-page-index], .doc-page, .docx-page, .pptx-slide-canvas"),
    );
    if (pages.length > 0) {
      const idx = Math.max(0, Math.min(pages.length - 1, (pageIndex ?? 1) - 1));
      return pages[idx];
    }
  }
  if (targetKind === "diff_preview") {
    const diffEl = scope.querySelector(".de-green-review, [data-diff-preview], .ed-canvas, .ProseMirror");
    if (diffEl) return diffEl;
  }
  if (targetKind === "selection" && typeof window !== "undefined") {
    const sel = window.getSelection?.();
    const anchor = sel?.anchorNode;
    if (anchor) {
      return anchor instanceof Element ? anchor : anchor.parentElement;
    }
  }
  return (
    scope.querySelector(".ed-canvas, .ProseMirror, .prv-panel, .workbench, main") ??
    (scope instanceof Element ? scope : null)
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
  root?: ParentNode | null;
}): Promise<VisualCaptureResultV1> {
  const targetKind: VisualCaptureTargetKind = options?.targetKind ?? "page";
  const el = resolveTargetElement(targetKind, options?.pageIndex, options?.root);
  if (!el) {
    throw new Error("当前工作台无可捕获的可视目标区域");
  }

  const rect = el.getBoundingClientRect();
  const widthPx = Math.max(1, Math.min(1600, Math.round(rect.width || 800)));
  const heightPx = Math.max(1, Math.min(2200, Math.round(rect.height || 600)));
  const cropRect: VisualCaptureRect = {
    x: Math.round(rect.left || 0),
    y: Math.round(rect.top || 0),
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

  // 2) 常规 DOM 区域：经计算样式内联 + SVG foreignObject 离屏光栅化为 PNG（无需系统录屏权限）
  if (typeof document === "undefined" || typeof XMLSerializer === "undefined") {
    throw new Error("当前运行环境不支持前端离屏视觉渲染");
  }
  const cloned = el.cloneNode(true) as HTMLElement;
  inlineComputedStyles(el, cloned);
  const serialized = new XMLSerializer().serializeToString(cloned);
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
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
