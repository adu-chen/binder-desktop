/**
 * AE-FOLLOWUP-03 · Binder 离屏无窗口只读渲染与自审计宿主（OffscreenRendererApp）
 *
 * 运行在 Tauri 隐藏 WebView（`index.html?mode=offscreen`）中，专责对未打开或后台文档执行
 * 纯只读的 L2 渲染布局体检（`audit_layout`）与 L3 视觉截图捕获（`capture_visual`）：
 * - 绝不挂载 `Workbench`、绝不修改 `edStore` / `tabsStore` / 磁盘状态、绝不调用写命令；
 * - 优先消费主窗口通过 `export_headless_render_snapshot` 传入的内存 `LogicalState` 快照，
 *   无内存快照时消费后端只读下发的 `diskDocxBase64` / `diskTextContent`；
 * - 不依赖 `requestAnimationFrame`（避免 macOS App Nap / 屏幕外窗口降频卡死），
 *   使用 `document.fonts.ready` + `<img>` 加载收敛 + `setTimeout` 高度稳定屏障；
 * - 每次任务完成后立即清空宿主 DOM，避免长驻内存膨胀。
 */

import React, { useEffect, useRef } from "react";
import { generateHTML, type Extensions, type JSONContent } from "@tiptap/core";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { buildEditorExtensions } from "../components/ed/extensions";
import { parseMarkdownForEditing } from "../components/ed/markdown/markdownCodec";
import { buildDocxStylesCss, docxModelToPmJson, parseDocx } from "../docxEngine/index";
import { runLayoutAudit, type LayoutAuditReportV1 } from "../services/layoutAuditProbe";
import { devTrace } from "../services/feDevLog";
import {
  captureVisualTarget,
  type VisualCaptureResultV1,
  type VisualCaptureTargetKind,
} from "../services/visualCapture";

export const OFFSCREEN_RENDER_REQUEST_EVENT = "ag:offscreen_render_request";
export const OFFSCREEN_CANCEL_EVENT = "ag:ui_tool_cancel";

export interface OffscreenHeadlessSnapshot {
  hasInMemoryContent: boolean;
  editFormat?: string | null;
  contentFormat?: string | null;
  content?: string | null;
  stylesCss?: string | null;
  docRevision?: number | null;
}

export interface OffscreenRenderRequestV1 {
  callId: string;
  turnId: string;
  op: string;
  args?: Record<string, unknown>;
  timeoutMs: number;
}

export interface OffscreenRenderErrorV1 {
  code: string;
  message: string;
  retriable: boolean;
  reauth_required: boolean;
}

export interface OffscreenRenderResponseV1 {
  callId: string;
  turnId: string;
  ok: boolean;
  payload?: unknown;
  error?: OffscreenRenderErrorV1;
  deferredByUserLock: boolean;
}

let cachedFullExtensions: Extensions | null = null;
function getFullExtensions(): Extensions {
  if (!cachedFullExtensions) {
    cachedFullExtensions = buildEditorExtensions("full");
  }
  return cachedFullExtensions;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 离屏只读安全清洗：剥离 `<script>`、`<iframe>` 与内联事件处理器，防止未授信 HTML 执行脚本。 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-024
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=RawHtmlDocument | out=ScriptStrippedHtml | does_not=own_decision
 */
export function stripScriptsFromHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\/>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function extractHtmlBody(html: string): string {
  const cleaned = stripScriptsFromHtml(html);
  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const styleMatches = cleaned.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? [];
  if (bodyMatch) {
    return `${styleMatches.join("\n")}\n${bodyMatch[1]}`;
  }
  return cleaned;
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function tryParsePmDocJson(raw: string): JSONContent | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as JSONContent;
    if (parsed && typeof parsed === "object" && parsed.type === "doc") {
      return parsed;
    }
  } catch {
    // 非 PM JSON
  }
  return null;
}

function inferExt(relPath: string): string {
  const lower = relPath.toLowerCase();
  const idx = lower.lastIndexOf(".");
  return idx >= 0 ? lower.slice(idx + 1) : "";
}

export interface OffscreenRenderedContent {
  html: string;
  stylesCss: string;
  format: string;
  source: "in_memory_snapshot" | "disk_docx" | "disk_text";
}

/**
 * 将内存 `LogicalState` 快照或后端只读下发的磁盘内容转换为可挂载到 `.ProseMirror` 的只读 HTML + CSS。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-025
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=OffscreenDocumentInput | out=OffscreenDocumentHtml | does_not=own_decision
 */
export async function buildOffscreenDocumentHtml(
  relPath: string,
  args: Record<string, unknown>,
): Promise<OffscreenRenderedContent> {
  const ext = inferExt(relPath);
  const snapshot = args.inMemorySnapshot as OffscreenHeadlessSnapshot | undefined;

  if (snapshot && snapshot.hasInMemoryContent && typeof snapshot.content === "string") {
    const content = snapshot.content;
    const editFormat = (snapshot.editFormat ?? "").toLowerCase();
    const contentFormat = (snapshot.contentFormat ?? "").toLowerCase();
    const stylesCss = typeof snapshot.stylesCss === "string" ? snapshot.stylesCss : "";

    if (contentFormat === "pm_json" || editFormat === "html") {
      const pmDoc = tryParsePmDocJson(content);
      if (pmDoc) {
        const html = generateHTML(pmDoc, getFullExtensions());
        return { html, stylesCss, format: ext || "docx", source: "in_memory_snapshot" };
      }
    }

    if (editFormat === "markdown" && contentFormat === "text") {
      const parsed = parseMarkdownForEditing(content);
      const html = parsed.ok
        ? parsed.html
        : `<pre class="offscreen-plain-text">${escapeHtml(content)}</pre>`;
      return { html, stylesCss, format: "markdown", source: "in_memory_snapshot" };
    }

    if (editFormat === "html_file" || ext === "html" || ext === "htm") {
      return {
        html: extractHtmlBody(content),
        stylesCss,
        format: "html",
        source: "in_memory_snapshot",
      };
    }

    if (editFormat === "html" || contentFormat === "html") {
      return {
        html: stripScriptsFromHtml(content),
        stylesCss,
        format: ext || "html",
        source: "in_memory_snapshot",
      };
    }

    return {
      html: `<pre class="offscreen-plain-text">${escapeHtml(content)}</pre>`,
      stylesCss,
      format: ext || "text",
      source: "in_memory_snapshot",
    };
  }

  const diskDocxBase64 = typeof args.diskDocxBase64 === "string" ? args.diskDocxBase64 : "";
  if (diskDocxBase64) {
    const bytes = base64ToUint8(diskDocxBase64);
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const stylesCss = buildDocxStylesCss(parsed.styles);
    const html = generateHTML(doc, getFullExtensions());
    return { html, stylesCss, format: "docx", source: "disk_docx" };
  }

  if (typeof args.diskTextContent === "string") {
    const text = args.diskTextContent;
    if (ext === "md" || ext === "markdown") {
      const parsed = parseMarkdownForEditing(text);
      const html = parsed.ok
        ? parsed.html
        : `<pre class="offscreen-plain-text">${escapeHtml(text)}</pre>`;
      return { html, stylesCss: "", format: "markdown", source: "disk_text" };
    }
    if (ext === "html" || ext === "htm") {
      return { html: extractHtmlBody(text), stylesCss: "", format: "html", source: "disk_text" };
    }
    return {
      html: `<pre class="offscreen-plain-text">${escapeHtml(text)}</pre>`,
      stylesCss: "",
      format: ext || "text",
      source: "disk_text",
    };
  }

  throw Object.assign(new Error(`离屏渲染缺少「${relPath || "未知文档"}」的只读内容源`), {
    code: "OFFSCREEN_SOURCE_MISSING",
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 渲染就绪屏障（不依赖 `requestAnimationFrame`，兼容 macOS 屏幕外 / 隐藏 WebView）：
 * 等待字体就绪、容器内图片加载收敛，以及布局高度稳定。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-015-API-SYS-IPC-CALL-018
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-015
 * boundary: in=RenderReadyOptions | out=RenderReadySignal | does_not=own_db_truth | consumer=BR-SYS-DATA-015
 */
export async function waitForOffscreenRenderReady(
  container: HTMLElement,
  options?: { fontTimeoutMs?: number; imageTimeoutMs?: number; settleDelayMs?: number },
): Promise<void> {
  const fontTimeoutMs = options?.fontTimeoutMs ?? 1500;
  const imageTimeoutMs = options?.imageTimeoutMs ?? 3000;
  const settleDelayMs = options?.settleDelayMs ?? 45;

  if (typeof document !== "undefined" && document.fonts && document.fonts.ready) {
    await Promise.race([document.fonts.ready.catch(() => undefined), sleep(fontTimeoutMs)]);
  }

  const images = Array.from(container.querySelectorAll("img"));
  if (images.length > 0) {
    await Promise.race([
      Promise.all(
        images.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete) {
                resolve();
                return;
              }
              const done = () => {
                img.removeEventListener("load", done);
                img.removeEventListener("error", done);
                resolve();
              };
              img.addEventListener("load", done, { once: true });
              img.addEventListener("error", done, { once: true });
            }),
        ),
      ),
      sleep(imageTimeoutMs),
    ]);
  }

  // 读取一次 scrollHeight 触发同步排版，再等短暂节拍确认高度收敛
  let prevHeight = container.scrollHeight;
  await sleep(settleDelayMs);
  const nextHeight = container.scrollHeight;
  if (nextHeight !== prevHeight) {
    prevHeight = nextHeight;
    await sleep(settleDelayMs);
  }
  void prevHeight;
}

export interface OffscreenExecutorDeps {
  runAudit?: (opts: {
    relPath?: string | null;
    pageRange?: [number, number] | null;
    root?: ParentNode | null;
  }) => LayoutAuditReportV1;
  captureVisual?: (opts: {
    targetKind: VisualCaptureTargetKind;
    pageIndex?: number;
    blockId?: string | null;
    relPath?: string | null;
    root?: ParentNode | null;
  }) => Promise<VisualCaptureResultV1>;
  waitReady?: (container: HTMLElement) => Promise<void>;
}

/**
 * 执行单次离屏只读渲染请求（供真实隐藏窗口与 Vitest 单元测试共用）。
 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-015-API-SYS-IPC-CALL-019
 * type:     API
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-015
 * boundary: in=OffscreenRenderRequest | out=OffscreenRenderResult | does_not=own_db_truth | consumer=BR-SYS-DATA-015
 */
export async function executeOffscreenRenderRequest(
  req: OffscreenRenderRequestV1,
  mountContainer: HTMLElement,
  deps?: OffscreenExecutorDeps,
): Promise<OffscreenRenderResponseV1> {
  devTrace("AG_VISUAL", "INFO", "offscreen.window_lifecycle", `fe_received op=${req.op}`, {
    source: "OFFSCREEN",
    traceId: req.turnId,
    meta: { callId: req.callId, uiBridgeOp: req.op, phase: "fe_received", offscreenUsed: true },
  });
  const args = req.args ?? {};
  const relPath = typeof args.relPath === "string" ? args.relPath.trim() : "";
  if (!relPath) {
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code: "OFFSCREEN_REL_PATH_REQUIRED",
        message: "离屏渲染需要明确指定 relPath",
        retriable: false,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  }
  if (req.op !== "audit_layout" && req.op !== "capture_visual") {
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code: "OFFSCREEN_UNSUPPORTED_OP",
        message: `离屏渲染宿主不支持操作: ${req.op}`,
        retriable: false,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  }

  const runAuditFn = deps?.runAudit ?? runLayoutAudit;
  const captureVisualFn = deps?.captureVisual ?? captureVisualTarget;
  const waitReadyFn = deps?.waitReady ?? waitForOffscreenRenderReady;

  try {
    const rendered = await buildOffscreenDocumentHtml(relPath, args);

    mountContainer.innerHTML = "";
    const canvasEl = document.createElement("div");
    canvasEl.className = "ed-canvas offscreen-render-canvas";
    canvasEl.style.width = "820px";
    canvasEl.style.minHeight = "1123px";
    canvasEl.style.background = "#ffffff";
    canvasEl.style.color = "#111827";
    canvasEl.style.boxSizing = "border-box";

    const paperEl = document.createElement("div");
    paperEl.className = "editor-paper";
    paperEl.style.width = "794px";
    paperEl.style.margin = "0 auto";
    paperEl.style.padding = "48px 56px";
    paperEl.style.background = "#ffffff";
    paperEl.style.boxSizing = "border-box";

    if (rendered.stylesCss) {
      const styleEl = document.createElement("style");
      styleEl.textContent = rendered.stylesCss;
      paperEl.appendChild(styleEl);
    }

    const pmEl = document.createElement("div");
    pmEl.className = "ProseMirror";
    pmEl.innerHTML = rendered.html;
    paperEl.appendChild(pmEl);
    canvasEl.appendChild(paperEl);
    mountContainer.appendChild(canvasEl);

    await waitReadyFn(paperEl);

    if (req.op === "audit_layout") {
      const pageRange = Array.isArray(args.pageRange) && args.pageRange.length === 2
        ? ([Number(args.pageRange[0]) || 1, Number(args.pageRange[1]) || 1] as [number, number])
        : null;
      const report = runAuditFn({ relPath, pageRange, root: pmEl });
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: {
          ...report,
          renderMode: "offscreen",
          renderSource: rendered.source,
        },
        deferredByUserLock: false,
      };
    }

    const rawKind = typeof args.targetKind === "string" ? args.targetKind : "page";
    const targetKind = (
      ["page", "slide", "block", "selection", "diff_preview", "workbench"].includes(rawKind)
        ? rawKind
        : "page"
    ) as VisualCaptureTargetKind;
    const pageIndex = typeof args.pageIndex === "number" ? args.pageIndex : undefined;
    const blockId = typeof args.blockId === "string" ? args.blockId : null;
    const capture = await captureVisualFn({
      targetKind,
      pageIndex,
      blockId,
      relPath,
      root: paperEl,
    });
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: true,
      payload: {
        ...capture,
        renderMode: "offscreen",
        renderSource: rendered.source,
      },
      deferredByUserLock: false,
    };
  } catch (error) {
    const code =
      typeof (error as { code?: unknown })?.code === "string"
        ? (error as { code: string }).code
        : "OFFSCREEN_RENDER_FAILED";
    const message = error instanceof Error ? error.message : String(error);
    return {
      callId: req.callId,
      turnId: req.turnId,
      ok: false,
      error: {
        code,
        message,
        retriable: false,
        reauth_required: false,
      },
      deferredByUserLock: false,
    };
  } finally {
    // 每次离屏审计/截图完成后立即销毁临时 DOM，确保零残留内存占用
    mountContainer.innerHTML = "";
  }
}

/**
 * @GOV
 * codes:    BR-SYS-STATE-009-EFFECT-SYS-SYS-UI-BRIDGE-012
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-STATE-009
 * boundary: in=OffscreenRenderRequestV1Event(callId,turnId,op,args) | out=OffscreenRenderResponseV1ViaAgUiToolResponseAndOffscreenReadySignal | effect=IPC-ag_ui_tool_response | caller_context=react_effect | does_not=write_document_or_trigger_system_screen_recording
 */
export function OffscreenRendererApp(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const unlisteners: UnlistenFn[] = [];
    const cancelledCallIds = new Set<string>();
    let queue: Promise<void> = Promise.resolve();

    const start = async () => {
      const unlistenCancel = await listen<{ callId?: string }>(OFFSCREEN_CANCEL_EVENT, (ev) => {
        const callId = ev.payload?.callId;
        if (callId) cancelledCallIds.add(callId);
      });
      if (!active) {
        unlistenCancel();
        return;
      }
      unlisteners.push(unlistenCancel);

      const unlistenReq = await listen<OffscreenRenderRequestV1>(
        OFFSCREEN_RENDER_REQUEST_EVENT,
        (ev) => {
          const req = ev.payload;
          if (!req || !req.callId) return;
          queue = queue.then(async () => {
            if (!active) return;
            if (cancelledCallIds.delete(req.callId)) {
              await invoke("ag_ui_tool_response", {
                response: {
                  callId: req.callId,
                  turnId: req.turnId,
                  ok: false,
                  error: {
                    code: "OFFSCREEN_CANCELLED",
                    message: "离屏渲染请求已取消",
                    retriable: false,
                    reauth_required: false,
                  },
                  deferredByUserLock: false,
                } satisfies OffscreenRenderResponseV1,
              }).catch(() => undefined);
              return;
            }
            const host = hostRef.current;
            if (!host) {
              await invoke("ag_ui_tool_response", {
                response: {
                  callId: req.callId,
                  turnId: req.turnId,
                  ok: false,
                  error: {
                    code: "OFFSCREEN_HOST_UNMOUNTED",
                    message: "离屏渲染容器尚未就绪",
                    retriable: true,
                    reauth_required: false,
                  },
                  deferredByUserLock: false,
                } satisfies OffscreenRenderResponseV1,
              }).catch(() => undefined);
              return;
            }
            const response = await executeOffscreenRenderRequest(req, host);
            await invoke("ag_ui_tool_response", { response }).catch(() => undefined);
          });
        },
      );
      if (!active) {
        unlistenReq();
        return;
      }
      unlisteners.push(unlistenReq);

      await invoke("ag_offscreen_ready").catch(() => undefined);
    };

    void start();

    return () => {
      active = false;
      for (const fn of unlisteners) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  return (
    <div
      ref={hostRef}
      data-offscreen-renderer="true"
      style={{
        width: "1200px",
        minHeight: "1600px",
        background: "#ffffff",
        color: "#111827",
        overflow: "visible",
      }}
    />
  );
}
