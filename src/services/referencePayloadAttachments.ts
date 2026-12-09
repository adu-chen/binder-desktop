/**
 * @GOV
 * codes:    BR-REF-DATA-005-EFFECT-REF-REF-INJECT-003
 * type:     EFFECT
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * term_ref: TERM-REF-006
 * boundary: in=BrowserFileOrWorkspaceImagePathOrScreenCaptureModeOrAnnotatedPng | out=StagedAttachmentRefHandleOrClipboardAck | effect=IPC-ag_stage_attachment,IPC-ag_unstage_attachment,IPC-ag_capture_screen,IPC-ag_copy_image_to_clipboard | does_not=storeRawBase64InLocalStorageOrWriteIntoWorkspace
 */
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { callCommand } from "./ipcClient";
import {
  isImageFile,
  type ModelCapabilityResolution,
  type StagedAttachmentRef,
} from "./referencePayload";

export const MAX_ATTACHMENTS_PER_TURN = 5;
export const MAX_IMAGE_INPUT_BYTES = 12 * 1024 * 1024; // 前端允许 12 MiB 输入并按需缩放至 ≤ 4 MiB
const MAX_IMAGE_LONG_EDGE = 2048;
const THUMBNAIL_LONG_EDGE = 320;
const HD_PREVIEW_CACHE_MAX = 40;
const hdPreviewCache = new Map<string, string>();

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片解码失败"));
    img.src = src;
  });
}

async function prepareImagePayloads(file: File): Promise<{
  bytesBase64: string;
  previewUrl?: string;
}> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error(`图片「${file.name}」超过 12 MiB 上限，请压缩后再附加。`);
  }
  const rawBuffer = await file.arrayBuffer();
  const rawBase64 = arrayBufferToBase64(rawBuffer);

  // 非浏览器/jsdom 环境（无完整 canvas 2D）直接回退原始字节。
  if (typeof document === "undefined" || typeof HTMLCanvasElement === "undefined") {
    return { bytesBase64: rawBase64 };
  }
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImageElement(dataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return { bytesBase64: rawBase64 };

    // 生成轻量缩略图（≤ 320px 长边，供托盘与历史气泡快速渲染，避免 localStorage 膨胀）。
    let previewUrl: string | undefined;
    const thumbScale = Math.min(1, THUMBNAIL_LONG_EDGE / Math.max(w, h));
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = Math.max(1, Math.round(w * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(h * thumbScale));
    const thumbCtx = thumbCanvas.getContext("2d");
    if (thumbCtx) {
      thumbCtx.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
      previewUrl = thumbCanvas.toDataURL("image/jpeg", 0.8);
    }

    // 大图按需等比缩放至长边 ≤ 2048px，降低视觉 Token 与网关带宽开销。
    const longEdge = Math.max(w, h);
    if (longEdge > MAX_IMAGE_LONG_EDGE || file.size > 4 * 1024 * 1024) {
      const scale = Math.min(1, MAX_IMAGE_LONG_EDGE / longEdge);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const targetMime = file.type === "image/png" && file.size <= 3 * 1024 * 1024 ? "image/png" : "image/jpeg";
        const scaledDataUrl = canvas.toDataURL(targetMime, 0.86);
        const comma = scaledDataUrl.indexOf(",");
        if (comma > 0) {
          return { bytesBase64: scaledDataUrl.slice(comma + 1), previewUrl };
        }
      }
    }
    return { bytesBase64: rawBase64, previewUrl };
  } catch {
    return { bytesBase64: rawBase64 };
  }
}

/**
 * @GOV
 * codes:    BR-REF-DATA-005-API-REF-REF-INJECT-007
 * type:     API
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=BrowserFile | out=StagedAttachment | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function stageBrowserFileAttachment(
  sessionId: string,
  file: File,
): Promise<StagedAttachmentRef> {
  const displayName = file.name || `screenshot-${Date.now()}.png`;
  if (isImageFile(file)) {
    const { bytesBase64, previewUrl } = await prepareImagePayloads(file);
    return invoke<StagedAttachmentRef>("ag_stage_attachment", {
      sessionId,
      displayName,
      bytesBase64,
      workspaceRelPath: null,
      previewUrl: previewUrl ?? null,
    });
  }
  const buffer = await file.arrayBuffer();
  const bytesBase64 = arrayBufferToBase64(buffer);
  return invoke<StagedAttachmentRef>("ag_stage_attachment", {
    sessionId,
    displayName,
    bytesBase64,
    workspaceRelPath: null,
    previewUrl: null,
  });
}

/**
 * @GOV
 * codes:    BR-REF-DATA-005-API-REF-REF-INJECT-008
 * type:     API
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=WorkspaceFilePath | out=StagedAttachment | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function stageWorkspaceFileAttachment(
  sessionId: string,
  relPath: string,
): Promise<StagedAttachmentRef> {
  const displayName = relPath.split("/").filter(Boolean).pop() ?? relPath;
  return invoke<StagedAttachmentRef>("ag_stage_attachment", {
    sessionId,
    displayName,
    bytesBase64: null,
    workspaceRelPath: relPath,
    previewUrl: null,
  });
}

/**
 * @GOV
 * codes:    BR-REF-DATA-005-EFFECT-REF-REF-INJECT-008
 * type:     EFFECT
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=AttachmentId | out=AttachmentUnstaged | effect=memory | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function unstageAttachment(
  sessionId: string,
  attachmentId: string,
): Promise<boolean> {
  try {
    return await invoke<boolean>("ag_unstage_attachment", { sessionId, attachmentId });
  } catch {
    return false;
  }
}

/**
 * 按需从后端私有暂存仓或工作区读取高清图片预览 Data URI（供 Lightbox 放大查看，不写 localStorage）。
 */
/**
 * @GOV
 * codes:    BR-REF-DATA-005-QUERY-REF-REF-INJECT-002
 * type:     QUERY
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=AttachmentId | out=AttachmentPreviewOrNull | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function readAttachmentPreview(
  sessionId: string,
  att: Pick<StagedAttachmentRef, "attachmentId" | "source" | "relPath" | "mediaKind">,
): Promise<string | null> {
  if (att.mediaKind !== "image") return null;
  const cacheKey = `${sessionId}:${att.source}:${att.attachmentId}:${att.relPath ?? ""}`;
  const cached = hdPreviewCache.get(cacheKey);
  if (cached) return cached;
  try {
    const dataUrl = await invoke<string>("ag_read_attachment_preview", {
      sessionId,
      attachmentId: att.attachmentId,
      source: att.source,
      relPath: att.relPath ?? null,
    });
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      if (hdPreviewCache.size >= HD_PREVIEW_CACHE_MAX) {
        const oldest = hdPreviewCache.keys().next().value;
        if (oldest !== undefined) hdPreviewCache.delete(oldest);
      }
      hdPreviewCache.set(cacheKey, dataUrl);
      return dataUrl;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-004
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ProviderAndModelSlug | out=ModelCapabilityResolution | effect=IPC-ag_probe_model_capabilities | does_not=persistCapabilityOrProviderCredential
 */
export async function probeModelCapabilities(
  provider: string,
  model: string,
): Promise<ModelCapabilityResolution> {
  return invoke<ModelCapabilityResolution>("ag_probe_model_capabilities", {
    provider,
    model,
  });
}

/** 系统截屏模式（EMB-SCREEN-CAPTURE-01）。 */
export type ScreenCaptureMode = "region" | "window" | "fullscreen";

function resolveCurrentWindowLabel(): string | undefined {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return undefined;
  }
  try {
    return getCurrentWindow().label || undefined;
  } catch {
    return undefined;
  }
}

/**
 * 触发 macOS 系统截屏并把结果直接落进既有暂存管道（EMB-SCREEN-CAPTURE-01）。
 *
 * 与粘贴/上传图片完全同构：返回标准 `StagedAttachmentRef`，前端走同一套附件区渲染、
 * 缩略图/灯箱与 `MAX_ATTACHMENTS_PER_TURN` 校验，不另造图片附件协议。
 * 传入当前窗口标签 `windowLabel`，确保悬浮窗开启「截屏时隐藏当前窗口」仅隐藏该悬浮窗本身。
 * 用户按 Esc 取消由后端返回 `SYS_SCREEN_CAPTURE_CANCELLED`，调用方应静默处理。
 */
/**
 * @GOV
 * codes:    BR-REF-DATA-005-API-REF-REF-INJECT-009
 * type:     API
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=ScreenCaptureOptions | out=StagedScreenCapture | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function captureScreenAttachment(
  sessionId: string,
  mode: ScreenCaptureMode,
  hideWindow: boolean = true,
  windowLabel?: string,
  copyToClipboard: boolean = true,
): Promise<StagedAttachmentRef> {
  const resolvedLabel = windowLabel ?? resolveCurrentWindowLabel();
  return callCommand<StagedAttachmentRef>(
    "ag.capture_screen",
    {
      sessionId,
      mode,
      hideWindow,
      copyToClipboard,
      ...(resolvedLabel ? { windowLabel: resolvedLabel } : {}),
    },
    "ag",
  );
}

/**
 * 把（标注后的）PNG 写入系统剪贴板，供用户直接在任意应用里 Cmd+V 粘贴。
 * 走 macOS NSPasteboard（后端 osascript），不依赖浏览器用户手势。
 */
/**
 * @GOV
 * codes:    BR-REF-DATA-005-EFFECT-REF-REF-INJECT-009
 * type:     EFFECT
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-005
 * boundary: in=ImageBytesAndMime | out=ImageCopiedToClipboard | effect=memory | does_not=own_db_truth | consumer=BR-REF-DATA-005
 */
export async function copyImageToClipboard(
  file: Blob,
): Promise<{ copied: boolean; byteLen: number }> {
  const buffer = await file.arrayBuffer();
  const pngBase64 = arrayBufferToBase64(buffer);
  return callCommand<{ copied: boolean; byteLen: number }>(
    "ag.copy_image_to_clipboard",
    { pngBase64 },
    "ag",
  );
}
