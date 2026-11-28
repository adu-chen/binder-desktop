import { useEffect, useRef, useState } from "react";
import { previewDoc, mediaSrc, openExternal } from "../../services/prvService";
import { TablePreview } from "./TablePreview";
import { isTableFile } from "../../services/tableData";
import { PptxPreview } from "./PptxPreview";
import { isPptxFile } from "./pptxEngineBridge";
import { DocxPreview } from "./DocxPreview";
import { isDocxPreviewFile } from "./docxEngineBridge";
import { PrvToolbar } from "./PrvToolbar";
import { invalidateDocxPreviewCache } from "./docxEngineBridge";
import { openNativeDraft } from "../../services/edDraft";
import { ZOOM, stepZoom, clampZoom } from "../ed/zoom";

/**
 * PRV 预览面板（PRV-VIEW · 只读硬边界 · PI-FE-22/24 · 2026-07-03 #1 表格式预览 · PRV-PREVIEW-OPT-01 缓存链路）。
 * 按扩展名分流：
 * - docx → DocxPreview 前端原生流式分页只读预览（Zero LibreOffice）；
 * - pptx → PptxPreview 前端原生只读幻灯片预览；
 * - csv/tsv/xlsx/xls → 表格式预览（TablePreview：行列/多 sheet/可选中复制）；
 * - pdf → prv.preview 预览入口，缓存落盘 + asset 授权 → iframe 直接加载 asset URL；
 * - 音视频 → prv.media_src（asset 协议）流式喂 <video>/<audio>（不进内存，系统解码）。
 * 加载/失败/不支持各有明确态（不静默空白，BR-PRV-DATA-002）；无任何编辑入口。
 */

const VIDEO = new Set(["mp4", "webm", "mov", "m4v", "ogv"]);
const AUDIO = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"]);

type Mode = "pdf" | "video" | "audio" | "image" | "table" | "pptx" | "docx";
function modeOf(path: string): Mode {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (VIDEO.has(ext)) return "video";
  if (AUDIO.has(ext)) return "audio";
  if (IMAGE.has(ext)) return "image";
  if (isTableFile(path)) return "table";
  if (isPptxFile(path)) return "pptx";
  if (isDocxPreviewFile(path)) return "docx";
  return "pdf";
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003
 * type:     GUARD
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001
 * boundary: in=previewablePath | out=readOnlyRender(noInPlaceEditEntryDraftSpawnsSeparateEditSession)
 */
/// 预览只读硬边界守则（BR-PRV-DATA-001）：预览面板纯只读呈现（PDF/图片/音视频），不提供任何原地内容
/// 修改交互、不产生文档模型变更与脏态；Excel/PPT 无编辑入口（v1 冻结）。原生 docx 的「创建编辑草稿 / 打开编辑草稿」
/// 不改预览源——复制为 *.draft.docx 后另起独立编辑会话（DOC 编辑链），预览与编辑链不黏连（承 BR-DOC-DATA-001）。
export function PrvPanel({ path }: { path: string }) {
  const mode = modeOf(path);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [zoom, setZoom] = useState<number>(ZOOM.default);
  const [docReloadKey, setDocReloadKey] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // 鼠标/触控板缩放适配（image/table 视图态，PRV-PREVIEW-OPT-01 追加）：
  // - Ctrl/Cmd + 滚轮 → 步进缩放（普通滚轮留给滚动，不拦截）；
  // - 触控板捏合 → WebKit gesture 事件（scale 相对手势起始基线）。
  // 只作用于 CSS zoom 视图态（--prv-zoom），无文档模型变更、无脏态（BR-PRV-DATA-001）。
  // pdf 模式不在此列：iframe 内 WKWebView 原生查看器自持缩放（悬浮条 + 原生捏合）。
  useEffect(() => {
    if (mode !== "image" && mode !== "table" && mode !== "pptx" && mode !== "docx") return;
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((z) => stepZoom(z, event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
    };
    let base = zoomRef.current;
    const onGestureStart = () => {
      base = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      const scale = (event as unknown as { scale?: number }).scale;
      if (typeof scale !== "number" || !Number.isFinite(scale)) return;
      setZoom(clampZoom(base * scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [mode]);

  // docx / pptx / xlsx 双轨流程：原生文件只读预览 →「创建编辑草稿 / 打开编辑草稿」→ doc.create_draft(overwrite=false)
  // 若草稿已存在则返回 alreadyExisted=true 直接打开，绝不静默覆盖既有草稿；原件永不被改写。
  const enterEdit = async () => {
    try {
      await openNativeDraft(path);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
      setStatus("error");
    }
  };

  useEffect(() => {
    if (mode !== "docx") return;
    const onSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (!detail?.path || detail.path === path) {
        invalidateDocxPreviewCache(path);
        setDocReloadKey((k) => k + 1);
      }
    };
    window.addEventListener("binder:doc-saved", onSaved);
    return () => window.removeEventListener("binder:doc-saved", onSaved);
  }, [mode, path]);

  // 本地打开：系统默认应用打开 workspace 内文件（只读查看，X-FORBID-004 守界）
  const openLocal = async () => {
    try {
      await openExternal(path);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setErrMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
      setStatus("error");
    }
  };

  useEffect(() => {
    let alive = true;
    if (mode === "table" || mode === "pptx" || mode === "docx") return; // 表格、PPTX 与 DOCX 预览由各自组件自管数据加载
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "doc" || ext === "ppt") {
      setStatus("error");
      setErrMsg(`不支持内置预览旧版二进制格式（.${ext}），请点击上方「本地打开」使用系统默认应用查看，或转换为 .docx / .pptx 格式。`);
      return;
    }
    setStatus("loading");
    setUrl(null);
    // 媒体格式（图片/音视频）走受控 asset 协议直出（mediaSrc）；PDF 走 prv.preview 预览入口
    const loader = (mode === "image" || mode === "video" || mode === "audio")
      ? mediaSrc(path)
      : previewDoc(path);
    loader
      .then((u) => {
        if (!alive) return;
        setUrl(u); // asset URL 无需 revoke
        setStatus("ready");
      })
      .catch((e) => {
        if (!alive) return;
        const err = e as { code?: string; message?: string };
        setErrMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
        setStatus("error");
      });
    return () => {
      alive = false;
    };
  }, [path, mode]);

  const name = path.split("/").pop();
  return (
    <div className="prv-panel">
      <PrvToolbar
        mode={mode}
        path={path}
        zoom={zoom}
        onZoomChange={setZoom}
        onEnterEdit={() => void enterEdit()}
        onOpenExternal={() => void openLocal()}
      />
      <div
        ref={bodyRef}
        className="prv-body"
        style={{ "--prv-zoom": mode === "pptx" || mode === "docx" ? "1" : String(zoom) } as React.CSSProperties}
      >
        {mode === "table" && status !== "error" && <TablePreview path={path} />}
        {mode === "pptx" && <PptxPreview path={path} zoom={zoom} onStatusChange={setStatus} />}
        {mode === "docx" && (
          <DocxPreview
            path={path}
            zoom={zoom}
            reloadKey={docReloadKey}
            onZoomChange={setZoom}
            onStatusChange={setStatus}
          />
        )}
        {mode !== "table" && mode !== "pptx" && mode !== "docx" && status === "loading" && (
          <p className="muted">加载中…</p>
        )}
        {status === "error" && errMsg && (
          <p className="prv-error" role="alert">
            预览失败：{errMsg}
          </p>
        )}
        {status === "ready" && url && mode === "pdf" && (
          <iframe className="prv-frame" src={url} title="文档预览" />
        )}
        {status === "ready" && url && mode === "video" && (
          <video
            className="prv-media"
            src={url}
            controls
            onError={() => {
              setErrMsg("视频解码或加载失败，请使用「本地打开」查看");
              setStatus("error");
            }}
          />
        )}
        {status === "ready" && url && mode === "audio" && (
          <audio
            className="prv-media prv-audio"
            src={url}
            controls
            onError={() => {
              setErrMsg("音频解码或加载失败，请使用「本地打开」查看");
              setStatus("error");
            }}
          />
        )}
        {status === "ready" && url && mode === "image" && (
          <img
            className="prv-media prv-image"
            src={url}
            alt={name}
            onError={() => {
              setErrMsg("图片加载失败或格式不受支持，请使用「本地打开」查看");
              setStatus("error");
            }}
          />
        )}
      </div>
    </div>
  );
}
