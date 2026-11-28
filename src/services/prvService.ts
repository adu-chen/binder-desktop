import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";

/**
 * PRV Service（X-SEQ-002）：只读预览经 prv.media_src 直出或 prv.preview 触达原生资产预览。
 * 前端原生引擎呈现（DocxPreview/PptxPreview/TablePreview），只读无编辑（PRV 硬边界，A-PRV-M-T-01）。
 */

interface CommandResponse<T> {
  correlation_id: string;
  result?: T;
  error?: { code: string; message: string; retriable: boolean; reauth_required: boolean };
}

let seq = 0;
async function callCommand<T>(command: string, params: Record<string, unknown>): Promise<T> {
  const request = { command, correlation_id: `prv-${Date.now()}-${(seq += 1)}`, params };
  const response = await invoke<CommandResponse<T>>("dispatch", { request });
  if (response.error) throw response.error;
  if (response.result === undefined) {
    throw { code: "IPC_EMPTY_RESULT", message: `${command} 无返回`, retriable: false, reauth_required: false };
  }
  return response.result;
}

/** 预览文档 → PDF asset URL（后端缓存落盘 + asset 授权，前端 convertFileSrc 生成 URL 交 iframe 加载）。 */
export async function previewDoc(relPath: string): Promise<string> {
  const res = await callCommand<{ format: string; abs_path: string }>("prv.preview", { relPath });
  return convertFileSrc(res.abs_path);
}

export interface OpenExternalResult {
  opened: boolean;
  mode?: "office" | "system" | "reveal";
  app?: string | null;
}

/** 本地打开：Office 优先 Word/WPS，无办公工具则打开文件路径；非 Office 走系统默认应用（只读查看，X-FORBID-004 守界）。 */
export async function openExternal(relPath: string): Promise<OpenExternalResult> {
  return callCommand<OpenExternalResult>("prv.open_external", { relPath });
}

/** 外部超链接跳转：桌面端经 prv.open_url 调系统默认浏览器打开，Web/测试环境回退 window.open。 */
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
export async function exportDoc(relPath: string, format: "docx" | "html" | "md" | "txt"): Promise<string> {
  const res = await callCommand<{ rel_path: string }>("prv.export", { relPath, format });
  return res.rel_path;
}

/**
 * 音视频源 URL（asset 协议流式）：prv.media_src 守界 + 授权该文件 → convertFileSrc → asset URL。
 * 大文件不进内存（webview 从磁盘流式解码）；只读。
 */
export async function mediaSrc(relPath: string): Promise<string> {
  const res = await callCommand<{ abs_path: string }>("prv.media_src", { relPath });
  return convertFileSrc(res.abs_path);
}

export async function openEmbeddedComponent(
  documentPath: string, reference: string, scripts: boolean,
): Promise<{ id: string; url: string }> {
  return callCommand("prv.open_component", { documentPath, reference, scripts });
}

export async function closeEmbeddedComponent(id: string): Promise<void> {
  await callCommand("prv.close_component", { id });
}

type HtmlPreviewSession = { id: string; url: string; scriptStatus: "enabled" | "static" | "unsupported" };

export async function openHtmlPreview(relPath: string, previewHtml: string): Promise<HtmlPreviewSession> {
  const digests: Promise<string>[] = [];
  let hasScript = false;
  function visit(parent: DefaultTreeAdapterTypes.ParentNode) {
    for (const node of parent.childNodes) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      if (node.tagName !== "script") { visit(node); continue; }
      const type = node.attrs.find(attr => attr.name === "type")?.value.trim().toLowerCase();
      if (type && !["module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"].includes(type)) continue;
      hasScript = true;
      if (node.attrs.some(attr => attr.name === "src")) continue;
      const text = node.childNodes.filter(defaultTreeAdapter.isTextNode).map(child => child.value).join("");
      digests.push(crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(hash =>
        btoa(String.fromCharCode(...new Uint8Array(hash)))));
    }
  }
  visit(parse(previewHtml));
  const inlineHashes = [...new Set(await Promise.all(digests))];
  const session = await callCommand<HtmlPreviewSession>("prv.open_html_preview", { relPath, previewHtml, hasScript, inlineHashes });
  if (!["enabled", "static", "unsupported"].includes(session.scriptStatus)) {
    await closeEmbeddedComponent(session.id);
    throw new Error("HTML 预览服务版本不匹配，请重新启动当前版本的 Binder。");
  }
  return session;
}
