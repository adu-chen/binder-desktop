import { parse, defaultTreeAdapter, type DefaultTreeAdapterTypes } from "parse5";
import { serializeHtmlUdeForDisk } from "../../../htmlUde";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-176
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndAssetResolver | out=SelfContainedHtmlWithCspAndIntegrityMeta | does_not=mutate_document_truth
 */

export type HtmlExportAssetResolver = (relPath: string) => Promise<string | null>;

export interface SelfContainedExportOptions {
  /** 把同工作区相对图片内联为 data URL；默认 true。 */
  inlineImages?: boolean;
  resolveAsset?: HtmlExportAssetResolver;
  /** 注入静态安全 CSP meta；默认 true。 */
  injectCsp?: boolean;
  /** 注入 binder-integrity sha256 meta；默认 true。 */
  injectIntegrity?: boolean;
  /** 是否保留并允许文档脚本（默认 false：剥离脚本并 script-src 'none'）。 */
  allowScripts?: boolean;
}

export interface SelfContainedExportResult {
  html: string;
  inlinedAssets: number;
  strippedScripts: number;
  warnings: string[];
}

const ZERO_DIGEST = "0".repeat(64);

function applyPatches(
  source: string,
  patches: Array<{ from: number; to: number; text: string }>,
): string {
  const sorted = [...patches].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = source;
  for (const patch of sorted) {
    out = out.slice(0, patch.from) + patch.text + out.slice(patch.to);
  }
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function buildCspMeta(allowScripts: boolean): string {
  const scriptSrc = allowScripts ? "'unsafe-inline'" : "'none'";
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; media-src data:; script-src ${scriptSrc}; base-uri 'none'; form-action 'none'" />`;
}

function insertIntoHead(html: string, fragment: string): string {
  if (/<\/head\s*>/i.test(html)) return html.replace(/<\/head\s*>/i, `${fragment}\n</head>`);
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length;
    return `${html.slice(0, at)}<head>${fragment}</head>${html.slice(at)}`;
  }
  return `<!doctype html><html><head>${fragment}</head><body>${html}</body></html>`;
}

/**
 * 生成「单文件自包含 HTML」：同工作区相对图片内联为 data URL，
 * 注入静态安全 CSP 与 `binder-integrity` sha256（协议与后端 `inspect_html_integrity` 一致：
 * 计算整篇字节时把摘要本身替换为 64 个 `0`）。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-440
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlExportInput | out=SelfContainedHtml | does_not=own_decision
 */
export async function buildSelfContainedHtml(
  source: string,
  options: SelfContainedExportOptions = {},
): Promise<SelfContainedExportResult> {
  const warnings: string[] = [];
  let cleanSource = source;
  try {
    cleanSource = serializeHtmlUdeForDisk(source);
  } catch (error) {
    warnings.push(error instanceof Error ? error.message : String(error));
  }

  const doc = parse(cleanSource, { sourceCodeLocationInfo: true });
  const patches: Array<{ from: number; to: number; text: string }> = [];
  const assets: Array<{ relPath: string; from: number; to: number }> = [];
  let strippedScripts = 0;

  const visit = (node: DefaultTreeAdapterTypes.Node) => {
    if (defaultTreeAdapter.isElementNode(node)) {
      if (node.tagName === "script" && options.allowScripts !== true) {
        const location = node.sourceCodeLocation;
        if (location) {
          patches.push({ from: location.startOffset, to: location.endOffset, text: "" });
          strippedScripts += 1;
        }
        return;
      }
      if (node.tagName === "img" && options.inlineImages !== false) {
        const attr = node.attrs.find((item) => item.name.toLowerCase() === "src");
        const attrLoc = node.sourceCodeLocation?.attrs?.["src"];
        if (attr && attrLoc) {
          const value = attr.value.trim();
          if (value && !/^(data:|https?:|blob:|#|\/\/)/i.test(value)) {
            assets.push({ relPath: value, from: attrLoc.startOffset, to: attrLoc.endOffset });
          }
        }
      }
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child);
  };
  visit(doc);

  let inlinedAssets = 0;
  if (assets.length > 0 && options.resolveAsset) {
    for (const asset of assets) {
      const dataUrl = await options.resolveAsset(asset.relPath);
      if (!dataUrl) {
        warnings.push(`未能内联图片资源：${asset.relPath}`);
        continue;
      }
      patches.push({ from: asset.from, to: asset.to, text: `src="${dataUrl}"` });
      inlinedAssets += 1;
    }
  } else if (assets.length > 0) {
    warnings.push(`存在 ${assets.length} 个相对图片资源但未提供解析器，保留原路径`);
  }

  let html = applyPatches(cleanSource, patches);

  const headFragments: string[] = [];
  if (options.injectCsp !== false) headFragments.push(buildCspMeta(options.allowScripts === true));
  if (options.injectIntegrity !== false) {
    headFragments.push(`<meta name="binder-integrity" content="sha256:${ZERO_DIGEST}" />`);
  }
  if (headFragments.length > 0) html = insertIntoHead(html, headFragments.join("\n"));

  if (options.injectIntegrity !== false) {
    const digest = await sha256Hex(html);
    html = html.replace(ZERO_DIGEST, digest);
  }

  return { html, inlinedAssets, strippedScripts, warnings };
}

/**
 * 把自包含 HTML 栅格化为 PNG（SVG foreignObject → canvas）。
 * 在缺少 canvas/Image 的环境（测试）返回 null，由调用方提示。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-368
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlExportInput | out=PngBlob | does_not=own_db_truth
 */
export async function renderHtmlToPngBlob(
  html: string,
  options?: { width?: number },
): Promise<Blob | null> {
  try {
    if (typeof document === "undefined" || typeof Image === "undefined") return null;
    const width = options?.width ?? 1280;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const serialized = new XMLSerializer().serializeToString(doc.documentElement);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const image = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    });
    if (!loaded) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(1, Math.round((image.height / Math.max(1, image.width)) * width));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
  } catch {
    return null;
  }
}
