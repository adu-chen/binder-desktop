import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";
import { convertFileSrc } from "@tauri-apps/api/core";
import { callCommand as callIpcCommand } from "./ipcClient";

/**
 * PRV Service（X-SEQ-002）：只读预览经 prv.media_src 直出或 prv.preview 触达原生资产预览。
 * 前端原生引擎呈现（DocxPreview/PptxPreview/TablePreview），只读无编辑（PRV 硬边界，A-PRV-M-T-01）。
 */

function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  return callIpcCommand<T>(command, params, "prv");
}

/** 预览文档 → PDF asset URL（后端缓存落盘 + asset 授权，前端 convertFileSrc 生成 URL 交 iframe 加载）。 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-API-PRV-PRV-VIEW-017
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=DocumentRelPath | out=PreviewSessionId | does_not=own_decision
 */
export async function previewDoc(relPath: string): Promise<string> {
  const res = await callCommand<{ format: string; abs_path: string }>("prv.preview", { relPath });
  return convertFileSrc(res.abs_path);
}

export type OpenExternalTarget = "auto" | "default" | "browser" | "reveal" | "app";

export interface OpenExternalOptions {
  target?: OpenExternalTarget;
  appName?: string;
}

export interface OpenExternalResult {
  opened: boolean;
  mode?: "office" | "browser" | "app" | "system" | "reveal";
  app?: string | null;
}

export interface OpenAppCandidate {
  id: string;
  label: string;
  kind: "office" | "browser" | "editor";
}

export interface ListOpenAppsResult {
  apps: OpenAppCandidate[];
  browserSupported: boolean;
}

/** 本地打开：支持 auto / default / browser / reveal / 指定白名单 app（只读查看，X-FORBID-004 守界）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-012-API-PRV-PRV-VIEW-024
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-SYS-DATA-012
 * boundary: in=DocumentRelPathAndOptions | out=OpenedExternalTarget | does_not=own_db_truth | consumer=BR-SYS-DATA-012
 */
export async function openExternal(
  relPath: string,
  options?: OpenExternalOptions,
): Promise<OpenExternalResult> {
  const params: Record<string, unknown> = { relPath };
  if (options?.target) params.target = options.target;
  if (options?.appName) params.appName = options.appName;
  return callCommand<OpenExternalResult>("prv.open_external", params);
}

const BROWSER_OPENABLE_EXTS = new Set([
  "html", "htm", "xhtml", "svg", "pdf", "png", "jpg", "jpeg", "gif", "webp",
]);

/** 判断文件路径是否为浏览器可直接打开渲染的 Web / PDF / 图片格式（与后端 prv::is_browser_openable_ext 保持一致）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-079
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=DocumentPath | out=BrowserOpenableBoolean | does_not=own_decision
 */
export function isBrowserOpenablePath(path?: string | null): boolean {
  if (!path) return false;
  const idx = path.lastIndexOf(".");
  if (idx < 0 || idx === path.length - 1) return false;
  return BROWSER_OPENABLE_EXTS.has(path.slice(idx + 1).toLowerCase());
}

/** 探测本机已安装且可用于打开该文件的候选应用列表与浏览器直开支持度（只读探测）。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-012-API-PRV-PRV-VIEW-025
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-SYS-DATA-012
 * boundary: in=DocumentRelPath | out=OpenAppList | does_not=own_db_truth | consumer=BR-SYS-DATA-012
 */
export async function listOpenApps(relPath: string): Promise<ListOpenAppsResult> {
  return callCommand<ListOpenAppsResult>("prv.list_open_apps", { relPath });
}

/** 外部超链接跳转：桌面端经 prv.open_url 调系统默认浏览器打开，Web/测试环境回退 window.open。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-012-API-PRV-PRV-VIEW-026
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-SYS-DATA-012
 * boundary: in=ExternalUrl | out=UrlOpened | does_not=own_db_truth | consumer=BR-SYS-DATA-012
 */
export async function openExternalUrl(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!trimmed) return;
  try {
    await callCommand<{ opened: boolean }>("prv.open_url", { url: trimmed });
  } catch {
    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(trimmed, "_blank", "noopener,noreferrer");
    }
  }
}

/** 导出文档为目标格式（落 workspace 内，守界）；回导出文件 rel_path。 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-005-API-PRV-PRV-VIEW-018
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=RelPathAndExportFormat | out=ExportedDocumentBytes | does_not=own_decision
 */
export async function exportDoc(relPath: string, format: "docx" | "html" | "md" | "txt" | "epub"): Promise<string> {
  const res = await callCommand<{ rel_path: string }>("prv.export", { relPath, format });
  return res.rel_path;
}

/** 多章节 EPUB 导出参数（PRV-EPUB-BOOK-01）。 */
export interface BookExportParams {
  title: string;
  author: string;
  language: string;
  cover: string | null;
  chapters: string[];
  overwrite?: boolean;
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-005-API-PRV-PRV-VIEW-014
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=BookExportParams | out=ExportedEpubRelPathAndSummary | effect=IPC-[prv.export_book]
 */
/** 多章节 EPUB 导出：PRV 原子写出工作区内 `.epub`（目标存在需显式 overwrite）。 */
export async function exportBook(params: BookExportParams): Promise<{
  rel_path: string;
  chapters: number;
  images: number;
  bytes: number;
}> {
  return callCommand("prv.export_book", { ...params });
}

/**
 * 调起系统原生打印预览（支持「存储为 PDF」，无需连接实体打印机）：
 * Tauri 2 macOS WKWebView 下直接调 `window.print()` 默认无响应，优先经 `prv.print` 调用 `WebviewWindow::print()`，
 * 仅在纯浏览器或测试环境回退 `window.print()`。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-005-EFFECT-PRV-PRV-VIEW-002
 * type:     EFFECT
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-005
 * boundary: in=CurrentPreviewWindow | out=PrintInvocation | effect=dom | does_not=own_print_content
 */
export async function printCurrentWindow(): Promise<void> {
  const hasTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (hasTauri) {
    await callCommand<{ opened: boolean }>("prv.print", {});
    return;
  }
  if (typeof window !== "undefined" && typeof window.print === "function") {
    window.print();
  }
}

/**
 * 音视频源 URL（asset 协议流式）：prv.media_src 守界 + 授权该文件 → convertFileSrc → asset URL。
 * 大文件不进内存（webview 从磁盘流式解码）；只读。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-API-PRV-PRV-VIEW-015
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=WorkspaceMediaRelPath | out=AssetUrl | does_not=own_media_bytes
 */
export async function mediaSrc(relPath: string): Promise<string> {
  const res = await callCommand<{ abs_path: string }>("prv.media_src", { relPath });
  return convertFileSrc(res.abs_path);
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-003-API-PRV-PRV-VIEW-016
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-003
 * boundary: in=DocumentPathAndReference | out=EmbeddedComponentSession | does_not=own_component_rendering
 */
export async function openEmbeddedComponent(
  documentPath: string, reference: string, scripts: boolean,
): Promise<{ id: string; url: string }> {
  return callCommand("prv.open_component", { documentPath, reference, scripts });
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-003-API-PRV-PRV-VIEW-019
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-003
 * boundary: in=EmbeddedComponentId | out=EmbeddedComponentClosed | does_not=own_decision
 */
export async function closeEmbeddedComponent(id: string): Promise<void> {
  await callCommand("prv.close_component", { id });
}

export interface HtmlPreviewIntegrity {
  ok: boolean;
  truncated: boolean;
  digestMismatch: boolean;
  diskSha256?: string;
}

export type HtmlPreviewSession = {
  id: string;
  url: string;
  scriptStatus: "enabled" | "static" | "unsupported";
  inspectMode?: "inspect" | "run" | "static";
  trustState?: "trusted" | "untrusted";
  integrity?: HtmlPreviewIntegrity;
};

/**
 * @GOV
 * codes: BR-PRV-DATA-004-IO-PRV-PRV-VIEW-019
 * type: IO
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-004
 * boundary: in=WorkspaceHtmlRelPathAndTrustFlag | out=PersistedWorkspaceHtmlTrustState
 */
export async function setHtmlTrust(
  relPath: string,
  trusted: boolean,
): Promise<{ relPath: string; trustState: "trusted" | "untrusted"; integrity: HtmlPreviewIntegrity }> {
  return callCommand("prv.set_html_trust", { relPath, trusted });
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-004-RB-PRV-PRV-VIEW-096
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-004
 * boundary: in=RelPathAndPreviewHtml | out=OpenedHtmlPreview | does_not=own_preview_rendering
 */
export async function openHtmlPreview(
  relPath: string,
  previewHtml: string,
  options?: { probeHash?: string },
): Promise<HtmlPreviewSession> {
  const probeHash = options?.probeHash?.trim() || undefined;
  const inlineScriptDigests: Promise<string>[] = [];
  let hasExternalScript = false;
  function visit(parent: DefaultTreeAdapterTypes.ParentNode) {
    for (const node of parent.childNodes) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      if (node.tagName !== "script") { visit(node); continue; }
      const type = node.attrs.find(attr => attr.name === "type")?.value.trim().toLowerCase();
      if (type && !["module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"].includes(type)) continue;
      if (node.attrs.some(attr => attr.name === "src")) {
        hasExternalScript = true;
        continue;
      }
      const text = node.childNodes.filter(defaultTreeAdapter.isTextNode).map(child => child.value).join("");
      inlineScriptDigests.push(crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(hash =>
        btoa(String.fromCharCode(...new Uint8Array(hash)))));
    }
  }
  visit(parse(previewHtml));
  const resolvedDigests = await Promise.all(inlineScriptDigests);
  // 仅排除 SHA-256 精确命中调用方显式传入 probeHash 的编辑器探针脚本，防止文档伪造属性绕过零脚本边界。
  const docInlineHashes = [...new Set(
    probeHash ? resolvedDigests.filter((digest) => digest !== probeHash) : resolvedDigests,
  )];
  const hasScript = hasExternalScript || docInlineHashes.length > 0;
  const session = await callCommand<HtmlPreviewSession>("prv.open_html_preview", {
    relPath,
    previewHtml,
    hasScript,
    inlineHashes: docInlineHashes,
    ...(probeHash ? { probeHash } : {}),
  });
  if (!["enabled", "static", "unsupported"].includes(session.scriptStatus)) {
    await closeEmbeddedComponent(session.id);
    throw new Error("HTML 预览服务版本不匹配，请重新启动当前版本的 Binder。");
  }
  return session;
}
