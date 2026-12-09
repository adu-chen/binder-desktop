/**
 * PPTX 真导出管线（ED-PPTX-PPT2-4-EXPORT-SLIDESHOW-01）。
 *
 * - 纯函数层：`dataUrlToBytes` / `buildPdfFromJpegPages`（PDF 1.4 手写器，零依赖）/
 *   `planSlideExport`（隐藏页过滤 + 页数上限）——可在 Node 测试环境直接断言。
 * - DOM 层：克隆已渲染的 `.pptx-slide-viewport` → `.pptx-slide-canvas`（内部形状自带
 *   SVG），用 `XMLSerializer` 序列化后包进 `<foreignObject>` 一次性烧录到离屏 canvas，
 *   再 `toDataURL`。全程不依赖 html2canvas / jsPDF 等外部库。
 */

/** 单次导出允许的最大幻灯片数（与 PowerPoint 放映/导出体验对齐的硬上限）。 */
export const MAX_EXPORT_SLIDES = 60;
/** 单页序列化 SVG 的字节上限；超过说明页内位图过大，提示用户拆分导出。 */
export const MAX_SERIALIZED_SVG_BYTES = 4 * 1024 * 1024;
/** 栅格化宽度上限（像素）；实际取 min(上限, 逻辑宽 × 2) 兼顾清晰度与内存。 */
export const DEFAULT_EXPORT_WIDTH = 1920;
/** 1pt = 12700 EMU（OOXML 固定换算）。 */
export const EMU_PER_POINT = 12700;

export type PptxExportErrorCode =
  | "INVALID_DATA_URL"
  | "PDF_BUILD_FAILED"
  | "EXPORT_LIMIT"
  | "SLIDE_NOT_RENDERED"
  | "SVG_TOO_LARGE"
  | "RASTERIZE_FAILED"
  | "RASTERIZE_TAINTED"
  | "DOWNLOAD_UNSUPPORTED";

/** 导出错误统一带 code，UI 只展示 message，不需要感知错误类型。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-169
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PptxExportFailureDetails | out=PptxExportErrorInstance | does_not=own_decision
 */
export class PptxExportError extends Error {
  readonly code: PptxExportErrorCode;

  constructor(code: PptxExportErrorCode, message: string) {
    super(message);
    this.name = "PptxExportError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* 导出计划：隐藏页过滤 + 页数上限                                      */
/* ------------------------------------------------------------------ */

export interface ExportSlideRef {
  hidden?: boolean;
  path?: string;
}

export interface ExportSlideProjectionRef {
  hidden?: boolean;
}

export interface SlideExportPlan {
  /** 可导出的原始幻灯片索引（已过滤隐藏页，顺序与文档一致）。 */
  indexes: number[];
  /** 被隐藏标记跳过的页数。 */
  skippedHidden: number;
  /** 输入总页数（含隐藏页）。 */
  total: number;
  /** 非空表示整批导出不可执行（例如超过页数上限）。 */
  error?: string;
}

/** 页数上限守卫（纯函数）：超限时给出可直接展示的中文提示。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-170
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideCountAndLimit | out=ExportLimitCheckResult | does_not=own_decision
 */
export function checkSlideExportLimit(
  count: number,
  maxSlides: number = MAX_EXPORT_SLIDES,
): { ok: boolean; message?: string } {
  const max = Math.max(1, Math.floor(maxSlides));
  if (!Number.isFinite(count) || count <= 0) {
    return { ok: false, message: "没有可导出的幻灯片。" };
  }
  if (count > max) {
    return {
      ok: false,
      message: `单次最多导出 ${max} 页（当前 ${count} 页），请分批导出。`,
    };
  }
  return { ok: true };
}

/**
 * 构建导出计划。
 * 隐藏页判定同时接受前端解析模型（`slide.hidden`，预留）与 Rust `SlideProjection.hidden`，
 * 任一为 true 即跳过（与放映层 `isHiddenSlideshowSlide` 同一语义）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-171
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideRefsAndLimit | out=SlideExportPlan | does_not=own_decision
 */
export function planSlideExport(
  slides: ReadonlyArray<ExportSlideRef | null | undefined>,
  projections: ReadonlyArray<ExportSlideProjectionRef | null | undefined> = [],
  options: { maxSlides?: number; includeHidden?: boolean } = {},
): SlideExportPlan {
  const total = slides.length;
  const indexes: number[] = [];
  let skippedHidden = 0;
  slides.forEach((slide, index) => {
    const hidden = slide?.hidden === true || projections[index]?.hidden === true;
    if (hidden && options.includeHidden !== true) {
      skippedHidden += 1;
      return;
    }
    indexes.push(index);
  });
  if (total === 0) {
    return { indexes: [], skippedHidden, total, error: "没有可导出的幻灯片。" };
  }
  const limit = checkSlideExportLimit(indexes.length, options.maxSlides);
  if (!limit.ok) {
    return { indexes: [], skippedHidden, total, error: limit.message };
  }
  return { indexes, skippedHidden, total };
}

/* ------------------------------------------------------------------ */
/* Data URL → 字节                                                     */
/* ------------------------------------------------------------------ */

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * 解析 `data:<mime>;base64,<payload>`（也接受裸 base64 与百分号编码的字节）。
 * 非法输入抛 `PptxExportError("INVALID_DATA_URL")`，不静默返回空数组。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-172
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DataUrlText | out=DecodedBytes | does_not=own_decision
 */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  if (typeof dataUrl !== "string" || dataUrl.length === 0) {
    throw new PptxExportError("INVALID_DATA_URL", "图片 data URL 为空，无法导出。");
  }
  const match = /^data:([^,]*),(.*)$/s.exec(dataUrl);
  if (!match) {
    throw new PptxExportError("INVALID_DATA_URL", "图片 data URL 格式无效，无法导出。");
  }
  const meta = match[1] ?? "";
  const payload = match[2] ?? "";
  if (meta.toLowerCase().includes(";base64")) {
    try {
      return decodeBase64(payload.replace(/\s+/g, ""));
    } catch {
      throw new PptxExportError("INVALID_DATA_URL", "图片 base64 数据损坏，无法导出。");
    }
  }
  try {
    const decoded = decodeURIComponent(payload);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i) & 0xff;
    return bytes;
  } catch {
    throw new PptxExportError("INVALID_DATA_URL", "图片 data URL 解码失败，无法导出。");
  }
}

/* ------------------------------------------------------------------ */
/* 最小 PDF 1.4 写入器（每页一张 DCTDecode JPEG）                       */
/* ------------------------------------------------------------------ */

export interface PdfPageJpeg {
  /** 已编码的 JPEG 字节（DCTDecode 流原样嵌入）。 */
  jpegBytes: Uint8Array;
  /** 像素宽（JPEG SOF 内的真实宽度，调用方从 canvas 取得）。 */
  widthPx: number;
  heightPx: number;
}

export interface PdfPageSizePt {
  width: number;
  height: number;
}

const PDF_HEADER = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
const TEXT_ENCODER = new TextEncoder();

function concatBytes(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function formatPt(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

function streamObject(dict: string, payload: Uint8Array): Uint8Array {
  const normalized = dict.trim();
  const dictionary = normalized.length > 0 ? `<< ${normalized} /Length ${payload.length} >>` : `<< /Length ${payload.length} >>`;
  return concatBytes([
    TEXT_ENCODER.encode(`${dictionary}\nstream\n`),
    payload,
    TEXT_ENCODER.encode("\nendstream"),
  ]);
}

/**
 * 纯函数：把若干 JPEG 页写成 PDF 1.4 字节流。
 *
 * 结构：Catalog → Pages → 每页 Page/Contents/Image XObject；图像用 `/DCTDecode`
 * 直接嵌入原始 JPEG（不重新编码、不依赖任何 PDF 库）。MediaBox 为 `sizePt`
 * （幻灯片 EMU 换算为 pt），内容流把图像铺满整页。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-173
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=JpegPagesAndPageSize | out=PdfDocumentBytes | does_not=own_decision
 */
export function buildPdfFromJpegPages(
  pages: ReadonlyArray<PdfPageJpeg>,
  sizePt: PdfPageSizePt,
): Uint8Array {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new PptxExportError("PDF_BUILD_FAILED", "PDF 至少需要一页幻灯片图像。");
  }
  const pageWidth = Number(sizePt?.width);
  const pageHeight = Number(sizePt?.height);
  if (!Number.isFinite(pageWidth) || !Number.isFinite(pageHeight) || pageWidth <= 0 || pageHeight <= 0) {
    throw new PptxExportError("PDF_BUILD_FAILED", "PDF 页面尺寸无效。");
  }
  pages.forEach((page, index) => {
    if (
      !page ||
      !(page.jpegBytes instanceof Uint8Array) ||
      page.jpegBytes.length === 0 ||
      !Number.isFinite(page.widthPx) ||
      !Number.isFinite(page.heightPx) ||
      page.widthPx <= 0 ||
      page.heightPx <= 0
    ) {
      throw new PptxExportError("PDF_BUILD_FAILED", `第 ${index + 1} 页缺少有效的 JPEG 图像。`);
    }
  });

  const count = pages.length;
  const pageObjNum = (index: number) => 3 + index * 3;
  const contentObjNum = (index: number) => 4 + index * 3;
  const imageObjNum = (index: number) => 5 + index * 3;
  const objectCount = 2 + count * 3;

  const chunks: Uint8Array[] = [TEXT_ENCODER.encode(PDF_HEADER)];
  const offsets = new Array<number>(objectCount + 1).fill(0);
  let byteLength = chunks[0]!.length;

  const append = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };
  const beginObject = (objNum: number) => {
    offsets[objNum] = byteLength;
    append(TEXT_ENCODER.encode(`${objNum} 0 obj\n`));
  };
  const endObject = () => append(TEXT_ENCODER.encode("endobj\n"));

  // 1: Catalog
  beginObject(1);
  append(TEXT_ENCODER.encode("<< /Type /Catalog /Pages 2 0 R >>\n"));
  endObject();

  // 2: Pages
  beginObject(2);
  const kids = pages.map((_, index) => `${pageObjNum(index)} 0 R`).join(" ");
  append(TEXT_ENCODER.encode(`<< /Type /Pages /Count ${count} /Kids [${kids}] >>\n`));
  endObject();

  pages.forEach((page, index) => {
    const width = Math.max(1, Math.round(page.widthPx));
    const height = Math.max(1, Math.round(page.heightPx));

    // Page
    beginObject(pageObjNum(index));
    append(
      TEXT_ENCODER.encode(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatPt(pageWidth)} ${formatPt(pageHeight)}] ` +
          `/Resources << /XObject << /Im0 ${imageObjNum(index)} 0 R >> /ProcSet [/PDF /ImageC] >> ` +
          `/Contents ${contentObjNum(index)} 0 R >>\n`,
      ),
    );
    endObject();

    // Contents：把图像缩放铺满整页。
    beginObject(contentObjNum(index));
    const content = TEXT_ENCODER.encode(
      `q\n${formatPt(pageWidth)} 0 0 ${formatPt(pageHeight)} 0 0 cm\n/Im0 Do\nQ\n`,
    );
    append(streamObject("", content));
    endObject();

    // Image XObject：原始 JPEG + /DCTDecode。
    beginObject(imageObjNum(index));
    append(
      streamObject(
        `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode`,
        page.jpegBytes,
      ),
    );
    endObject();
  });

  const xrefOffset = byteLength;
  const xrefHeader = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  const xref =
    xrefHeader +
    offsets
      .slice(1)
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join("");
  append(TEXT_ENCODER.encode(xref));
  append(
    TEXT_ENCODER.encode(
      `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    ),
  );

  return concatBytes(chunks);
}

/* ------------------------------------------------------------------ */
/* 幻灯片尺寸换算                                                       */
/* ------------------------------------------------------------------ */

/** 把 OOXML 幻灯片尺寸（EMU）换算成 PDF 页面尺寸（pt）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-174
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EmuSlideSize | out=PdfPageSizePoints | does_not=own_decision
 */
export function emuSlideSizeToPoints(size: { cx: number; cy: number }): PdfPageSizePt {
  const cx = Number(size?.cx);
  const cy = Number(size?.cy);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) {
    return { width: 960, height: 540 };
  }
  return {
    width: Math.max(1, Math.round((cx / EMU_PER_POINT) * 100) / 100),
    height: Math.max(1, Math.round((cy / EMU_PER_POINT) * 100) / 100),
  };
}

/* ------------------------------------------------------------------ */
/* DOM 栅格化                                                          */
/* ------------------------------------------------------------------ */

export interface RasterizeSlideOptions {
  /** 像素宽上限，默认 1920。 */
  maxWidth?: number;
  /** PNG（当前页/全部页图片）或 JPEG（PDF 内嵌页）。 */
  format?: "png" | "jpeg";
  /** JPEG 质量，默认 0.9。 */
  quality?: number;
  /** JPEG 背景色（透明区域会被压成黑白噪点，必须铺底）。 */
  background?: string;
  /** 等待页内 `<img>` 解码的超时，默认 5s；超时按当前状态继续导出。 */
  imageTimeoutMs?: number;
}

export interface RasterizedSlide {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
}

function pxFromCss(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stripAnimationArtifacts(root: Element): void {
  const nodes = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const node of nodes) {
    node.classList.remove("pptx-anim-hidden", "pptx-step-in");
    node.removeAttribute("data-pptx-anim-effect");
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new PptxExportError("RASTERIZE_FAILED", "幻灯片 SVG 无法被浏览器解码为图片。"));
    image.src = url;
  });
}

async function waitForImages(root: ParentNode, timeoutMs: number): Promise<void> {
  if (typeof HTMLImageElement === "undefined") return;
  const images = Array.from(root.querySelectorAll("img"));
  const pending = images.filter((img) => !(img.complete && img.naturalWidth > 0));
  if (pending.length === 0) return;
  await Promise.all(
    pending.map(
      (img) =>
        new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            img.removeEventListener("load", finish);
            img.removeEventListener("error", finish);
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, Math.max(200, timeoutMs));
          img.addEventListener("load", finish);
          img.addEventListener("error", finish);
        }),
    ),
  );
}

function svgByteLength(svg: string): number {
  if (typeof TEXT_ENCODER.encode === "function") return TEXT_ENCODER.encode(svg).length;
  return svg.length * 2;
}

/**
 * 克隆当前已渲染的幻灯片并序列化为自包含 SVG：
 * - 首选 `.pptx-slide-canvas`（`PptxSlideView` 的正文层，内部形状各自带 `<svg>`）；
 * - 退化路径：直接克隆 viewport 内第一个 `<svg>`（纯 SVG 宿主的保底）。
 * 超过 `MAX_SERIALIZED_SVG_BYTES` 时抛错，避免一次导出把内存打满。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-017-QUERY-ED-ED-EDIT-448
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=SlideDomRootAndOptions | out=SerializedSlideSvg | does_not=own_decision
 */
export function serializeSlideSvg(
  root: HTMLElement,
  options: { maxWidth?: number } = {},
): { svg: string; widthPx: number; heightPx: number; logicalWidth: number; logicalHeight: number } {
  if (typeof XMLSerializer === "undefined") {
    throw new PptxExportError("RASTERIZE_FAILED", "当前环境不支持 XMLSerializer，无法导出。");
  }
  const maxWidth = Math.max(320, Math.round(options.maxWidth ?? DEFAULT_EXPORT_WIDTH));
  const canvasEl = root.matches(".pptx-slide-canvas")
    ? root
    : root.querySelector<HTMLElement>(".pptx-slide-canvas");
  const serializer = new XMLSerializer();

  if (canvasEl) {
    const logicalWidth = Math.max(
      1,
      Math.round(canvasEl.offsetWidth || pxFromCss(canvasEl.style.width) || 960),
    );
    const logicalHeight = Math.max(
      1,
      Math.round(canvasEl.offsetHeight || pxFromCss(canvasEl.style.height) || (logicalWidth * 9) / 16),
    );
    const clone = canvasEl.cloneNode(true) as HTMLElement;
    stripAnimationArtifacts(clone);
    // 编辑态画布带 `transform: scale(z)`；导出按逻辑尺寸输出，缩放交给外层 viewBox。
    clone.style.transform = "";
    clone.style.transformOrigin = "";
    clone.style.margin = "0";
    const serialized = serializer.serializeToString(clone);
    const scale = Math.min(2, maxWidth / logicalWidth);
    const widthPx = Math.max(1, Math.round(logicalWidth * scale));
    const heightPx = Math.max(1, Math.round(logicalHeight * scale));
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" ` +
      `viewBox="0 0 ${logicalWidth} ${logicalHeight}">` +
      `<foreignObject x="0" y="0" width="${logicalWidth}" height="${logicalHeight}">${serialized}</foreignObject>` +
      `</svg>`;
    if (svgByteLength(svg) > MAX_SERIALIZED_SVG_BYTES) {
      throw new PptxExportError(
        "SVG_TOO_LARGE",
        `单页序列化 SVG 超过 ${Math.round(MAX_SERIALIZED_SVG_BYTES / (1024 * 1024))}MB，请先将大图压缩后再导出。`,
      );
    }
    return { svg, widthPx, heightPx, logicalWidth, logicalHeight };
  }

  // 退化：宿主直接把整页画成一张 <svg>。
  const svgEl = root.querySelector<SVGSVGElement>("svg");
  if (!svgEl) {
    throw new PptxExportError("SLIDE_NOT_RENDERED", "未找到已渲染的幻灯片画布，无法导出。");
  }
  const viewBox = svgEl.viewBox?.baseVal;
  const logicalWidth = Math.max(1, Math.round(viewBox?.width || svgEl.width?.baseVal?.value || 960));
  const logicalHeight = Math.max(1, Math.round(viewBox?.height || svgEl.height?.baseVal?.value || 540));
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  stripAnimationArtifacts(clone);
  const serialized = serializer.serializeToString(clone);
  const scale = Math.min(2, maxWidth / logicalWidth);
  const widthPx = Math.max(1, Math.round(logicalWidth * scale));
  const heightPx = Math.max(1, Math.round(logicalHeight * scale));
  if (svgByteLength(serialized) > MAX_SERIALIZED_SVG_BYTES) {
    throw new PptxExportError(
      "SVG_TOO_LARGE",
      `单页序列化 SVG 超过 ${Math.round(MAX_SERIALIZED_SVG_BYTES / (1024 * 1024))}MB，请先将大图压缩后再导出。`,
    );
  }
  return { svg: serialized, widthPx, heightPx, logicalWidth, logicalHeight };
}

/**
 * 把已渲染的幻灯片栅格化为 data URL。
 *
 * 说明：`<foreignObject>` 方案对 WKWebView/Chromium 均可用；若页内图片是跨域资源会
 * 污染 canvas，这里捕获 `toDataURL` 异常并转成可展示的错误。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-017-API-ED-ED-EDIT-363
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=SlideDomRootAndRasterOptions | out=RasterizedSlideBitmap | does_not=own_decision
 */
export async function rasterizeSlideFromDom(
  root: HTMLElement,
  options: RasterizeSlideOptions = {},
): Promise<RasterizedSlide> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new PptxExportError("RASTERIZE_FAILED", "当前环境不支持图片栅格化，无法导出。");
  }
  await waitForImages(root, options.imageTimeoutMs ?? 5000);
  const serialized = serializeSlideSvg(root, { maxWidth: options.maxWidth });
  const format = options.format ?? "png";
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized.svg)}`;
  const image = await loadImage(encoded);
  const canvas = document.createElement("canvas");
  canvas.width = serialized.widthPx;
  canvas.height = serialized.heightPx;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new PptxExportError("RASTERIZE_FAILED", "当前环境缺少 2D canvas，无法栅格化幻灯片。");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  if (format === "jpeg") {
    context.fillStyle = options.background ?? "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  } catch {
    throw new PptxExportError("RASTERIZE_FAILED", "浏览器无法把幻灯片 SVG 绘制到 canvas。");
  }
  let dataUrl: string;
  try {
    dataUrl =
      format === "jpeg"
        ? canvas.toDataURL("image/jpeg", options.quality ?? 0.9)
        : canvas.toDataURL("image/png");
  } catch {
    throw new PptxExportError(
      "RASTERIZE_TAINTED",
      "幻灯片包含跨域图片，浏览器禁止导出；请把图片嵌入演示文稿后重试。",
    );
  }
  return { dataUrl, widthPx: canvas.width, heightPx: canvas.height };
}

/* ------------------------------------------------------------------ */
/* 下载                                                                */
/* ------------------------------------------------------------------ */

/** 用隐藏 anchor 触发浏览器下载（Tauri WebView 与普通浏览器通用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-017-EFFECT-ED-ED-EDIT-488
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=BlobAndFilename | out=DownloadTriggered | effect=memory | does_not=own_db_truth
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") {
    throw new PptxExportError("DOWNLOAD_UNSUPPORTED", "当前环境不支持文件下载。");
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-017-EFFECT-ED-ED-EDIT-489
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=BytesMimeAndFilename | out=DownloadTriggered | effect=memory | does_not=own_db_truth
 */
export function downloadBytes(bytes: Uint8Array, mime: string, filename: string): void {
  // `Uint8Array` 可能是 `ArrayBufferLike` 视图，复制一份避免 BlobPart 类型收窄问题。
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  downloadBlob(new Blob([copy], { type: mime }), filename);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-017-EFFECT-ED-ED-EDIT-490
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=DataUrlAndFilename | out=DownloadTriggered | effect=memory | does_not=own_db_truth
 */
export function downloadDataUrl(dataUrl: string, filename: string): void {
  const mimeMatch = /^data:([^;,]*)/i.exec(dataUrl);
  const mime = mimeMatch?.[1] || "application/octet-stream";
  downloadBytes(dataUrlToBytes(dataUrl), mime, filename);
}

/** 顺序下载之间的短间隔，降低 WebView 连续下载被拦截的概率。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-017-EFFECT-ED-ED-EDIT-491
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=Milliseconds | out=DelayElapsed | effect=memory | does_not=own_db_truth
 */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, Math.max(0, ms));
  });
}

/** 等待两次 `requestAnimationFrame`（无 rAF 环境回退到 setTimeout），供逐页切换后重绘。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-017-EFFECT-ED-ED-EDIT-492
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-017
 * boundary: in=NoInput | out=NextPaintElapsed | effect=memory | does_not=own_db_truth
 */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const raf =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16);
    raf(() => raf(() => resolve()));
  });
}

/** 把导出文件名洗成安全基础名：`deck.draft.pptx` → `deck`。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-175
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentRelPath | out=ExportBaseName | does_not=own_decision
 */
export function exportBaseName(relPath: string): string {
  const file = relPath.split("/").pop() ?? relPath;
  const stripped = file.replace(/\.(draft\.)?pptx$/i, "");
  const safe = stripped.replace(/[\\/:*?"<>|]+/g, "-").trim();
  return safe || "presentation";
}
