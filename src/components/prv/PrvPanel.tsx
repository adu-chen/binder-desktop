import { useCallback, useEffect, useRef, useState } from "react";
import { previewDoc, mediaSrc, openExternal, exportDoc, printCurrentWindow } from "../../services/prvService";
import { loadDocs } from "../../services/wsService";
import { TablePreview } from "./TablePreview";
import { SheetEditor } from "../ed/SheetEditor";
import { PptxPreview, type PptxPreviewToolbarState } from "./PptxPreview";
import { DocxPreview, type DocxPreviewToolbarState } from "./DocxPreview";
import { invalidateDocxPreviewCache } from "./docxEngineBridge";
import { tiffToDataUrl } from "../../docxEngine/tiff";
import {
  extensionOf,
  getFormatSpec,
  resolvePreviewKind,
  type FilePreviewKind,
} from "../../types/fileFormats";
import {
  PrvToolbar,
  draftPathForNativePreview,
  getPreviewToolbarCapabilities,
  type PreviewExportFormat,
} from "./PrvToolbar";
import { TbBtn } from "../ed/edToolbarParts";
import { openNativeDraft } from "../../services/edDraft";
import { ZOOM, stepZoom, clampZoom } from "../ed/zoom";
import { SurfaceContextMenu } from "../ui/ContextMenu";
import { registerCommands } from "../../services/commandRegistry";
import { useWsStore } from "../../store/wsStore";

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

type Mode = FilePreviewKind | "unsupported";

/** TIFF 单帧转码上限：超过后不冒险在渲染进程整图解码。 */
const TIFF_MAX_BYTES = 64 * 1024 * 1024;

/** 预览右键目标快照：动作均为 PrvToolbar 既有回调的包装，不新增业务能力。 */
interface PreviewMenuTarget {
  selectionText: string;
  canZoom: boolean;
  canFit: boolean;
  canRotate: boolean;
  canSlideshow: boolean;
  canCreateDraft: boolean;
  hasDraft: boolean;
  canReload: boolean;
  canPrint: boolean;
  canOpenExternal: boolean;
  exportFormats: readonly PreviewExportFormat[];
  onCopy: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onRotate: (deltaDeg: -90 | 90) => void;
  onSlideshow: () => void;
  onEnterEdit: () => void;
  onReload: () => void;
  onExport: (format: PreviewExportFormat) => void;
  onPrint: () => void;
  onOpenExternal: () => void;
}

const PREVIEW_EXPORT_LABELS: Record<PreviewExportFormat, string> = {
  docx: "Word 文档",
  html: "HTML 网页",
  md: "Markdown",
  txt: "纯文本",
  epub: "EPUB 电子书",
};
const PREVIEW_EXPORT_FORMATS = Object.keys(PREVIEW_EXPORT_LABELS) as PreviewExportFormat[];

let previewMenuCommandsRegistered = false;
/** 模块级单例注册：单一预览宿主共享 preview.content 菜单命令。 */
function ensurePreviewMenuCommands(): void {
  if (previewMenuCommandsRegistered) return;
  previewMenuCommandsRegistered = true;
  registerCommands([
    {
      id: "prv.preview.copy",
      label: "复制所选内容",
      category: "edit",
      shortcut: "Mod+C",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.selectionText),
      contextMenus: [{ surface: "preview.content", group: "copy", order: 10 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onCopy(),
    },
    {
      id: "prv.preview.zoom_in",
      label: "放大",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canZoom),
      contextMenus: [{ surface: "preview.content", group: "view", order: 10 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onZoomIn(),
    },
    {
      id: "prv.preview.zoom_out",
      label: "缩小",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canZoom),
      contextMenus: [{ surface: "preview.content", group: "view", order: 20 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onZoomOut(),
    },
    {
      id: "prv.preview.fit",
      label: "适应窗口",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canFit),
      contextMenus: [{ surface: "preview.content", group: "view", order: 30 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onFit(),
    },
    {
      id: "prv.preview.rotate_left",
      label: "向左旋转 90°",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canRotate),
      contextMenus: [{ surface: "preview.content", group: "view", order: 40 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onRotate(-90),
    },
    {
      id: "prv.preview.rotate_right",
      label: "向右旋转 90°",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canRotate),
      contextMenus: [{ surface: "preview.content", group: "view", order: 50 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onRotate(90),
    },
    {
      id: "prv.preview.slideshow",
      label: "放映幻灯片",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canSlideshow),
      contextMenus: [{ surface: "preview.content", group: "view", order: 60 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onSlideshow(),
    },
    {
      id: "prv.preview.create_draft",
      label: "创建编辑草稿",
      category: "file",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canCreateDraft
        && !(ctx.target as PreviewMenuTarget | null)?.hasDraft),
      contextMenus: [{ surface: "preview.content", group: "document", order: 10 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onEnterEdit(),
    },
    {
      id: "prv.preview.open_draft",
      label: "打开编辑草稿",
      category: "file",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canCreateDraft
        && (ctx.target as PreviewMenuTarget | null)?.hasDraft),
      contextMenus: [{ surface: "preview.content", group: "document", order: 10 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onEnterEdit(),
    },
    {
      id: "prv.preview.reload",
      label: "重新加载预览",
      category: "view",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canReload),
      contextMenus: [{ surface: "preview.content", group: "document", order: 20 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onReload(),
    },
    ...PREVIEW_EXPORT_FORMATS.map((format) => ({
      id: `prv.preview.export_${format}`,
      label: PREVIEW_EXPORT_LABELS[format],
      category: "file" as const,
      scope: "preview" as const,
      when: (ctx: { target?: unknown }) => Boolean(
        (ctx.target as PreviewMenuTarget | null)?.exportFormats.includes(format),
      ),
      contextMenus: [{
        surface: "preview.content" as const,
        group: "document",
        order: 30,
        submenu: "导出",
      }],
      run: (ctx: { target?: unknown }) => (ctx.target as PreviewMenuTarget | null)?.onExport(format),
    })),
    {
      id: "prv.preview.print",
      label: "打印",
      category: "file",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canPrint),
      contextMenus: [{ surface: "preview.content", group: "document", order: 50 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onPrint(),
    },
    {
      id: "prv.preview.open_external",
      label: "在本地应用中打开",
      category: "file",
      scope: "preview",
      when: (ctx) => Boolean((ctx.target as PreviewMenuTarget | null)?.canOpenExternal),
      contextMenus: [{ surface: "preview.content", group: "document", order: 60 }],
      run: (ctx) => (ctx.target as PreviewMenuTarget | null)?.onOpenExternal(),
    },
  ]);
}
ensurePreviewMenuCommands();

/** 预览模式分流：唯一来源是格式能力表（BR-SYS-DATA-012）；无渲染器的格式显式「不支持」。 */
function modeOf(path: string): Mode {
  return resolvePreviewKind(path) ?? "unsupported";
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
  const isImageLike = mode === "image" || mode === "tiff";
  const isXlsxCanvasPreview = mode === "table" && /\.xlsx$/i.test(path);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [zoom, setZoom] = useState<number>(ZOOM.default);
  const [docReloadKey, setDocReloadKey] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [imageFit, setImageFit] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [docxToolbar, setDocxToolbar] = useState<DocxPreviewToolbarState | null>(null);
  const [pptxToolbar, setPptxToolbar] = useState<PptxPreviewToolbarState | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { docs } = useWsStore();
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: PreviewMenuTarget } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setStatusNotice(null);
      noticeTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => () => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
  }, []);

  useEffect(() => {
    setRotation(0);
    setImageFit(true);
    setZoom(ZOOM.default);
    setStatusNotice(null);
    setDocxToolbar(null);
    setPptxToolbar(null);
  }, [path]);

  // 鼠标/触控板缩放 + 键盘缩放快捷键（image/table/pptx/docx 纯视图态）：
  // - Ctrl/Cmd + 滚轮 → 步进缩放（普通滚轮留给滚动，不拦截）；
  // - Ctrl/Cmd + = / - / 0 → 放大 / 缩小 / 重置 100%；
  // - 触控板捏合 → WebKit gesture 事件（scale 相对手势起始基线）。
  // 只作用于视图态，无文档模型变更、无脏态（BR-PRV-DATA-001）。
  // pdf 模式不在此列：iframe 内 WKWebView 原生查看器自持缩放（悬浮条 + 原生捏合）。
  useEffect(() => {
    if (!isImageLike && mode !== "table" && mode !== "pptx" && mode !== "docx") return;
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (isImageLike) setImageFit(false);
      setZoom((z) => stepZoom(z, event.deltaY < 0 ? ZOOM.step : -ZOOM.step));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        if (isImageLike) setImageFit(false);
        setZoom((z) => stepZoom(z, ZOOM.step));
      } else if (event.key === "-") {
        event.preventDefault();
        if (isImageLike) setImageFit(false);
        setZoom((z) => stepZoom(z, -ZOOM.step));
      } else if (event.key === "0") {
        event.preventDefault();
        setZoom(ZOOM.default);
      } else if (!event.altKey && !event.shiftKey && event.key.toLowerCase() === "a") {
        if (mode === "docx" || mode === "table" || mode === "pptx") {
          const selection = window.getSelection();
          if (selection) {
            event.preventDefault();
            const range = document.createRange();
            range.selectNodeContents(el);
            selection.removeAllRanges();
            selection.addRange(range);
          }
        }
      }
    };
    const onMenuSelectAll = (event: Event) => {
      if (mode !== "docx" && mode !== "table" && mode !== "pptx") return;
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        if (active.closest('[role="dialog"], [role="alertdialog"], [contenteditable="true"]')) return;
      }
      const selection = window.getSelection();
      if (!selection) return;
      event.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
    };
    let base = zoomRef.current;
    const onGestureStart = () => {
      base = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      const scale = (event as unknown as { scale?: number }).scale;
      if (typeof scale !== "number" || !Number.isFinite(scale)) return;
      if (isImageLike) setImageFit(false);
      setZoom(clampZoom(base * scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("binder:select-all", onMenuSelectAll);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("binder:select-all", onMenuSelectAll);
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

  const handleReload = useCallback(() => {
    if (mode === "docx") {
      invalidateDocxPreviewCache(path);
    }
    setErrMsg("");
    setDocReloadKey((k) => k + 1);
  }, [mode, path]);

  const handleZoomChange = useCallback(
    (nextZoom: number) => {
      if (isImageLike) setImageFit(false);
      setZoom(nextZoom);
    },
    [mode],
  );

  const handleRotate = useCallback((deltaDeg: -90 | 90) => {
    setRotation((deg) => (deg + deltaDeg + 360) % 360);
  }, []);

  const handlePrint = useCallback(() => {
    // macOS WKWebView 下 window.print() 默认无响应；必须经 prv.print（WebviewWindow::print）。
    void printCurrentWindow().catch((error) => {
      const err = error as { code?: string; message?: string } | null;
      showNotice(`打印失败：${err?.message ?? String(error)}`);
    });
  }, [showNotice]);

  const handleExport = useCallback(
    async (format: PreviewExportFormat) => {
      if (exporting) return;
      setExporting(true);
      try {
        const dest = await exportDoc(path, format);
        await loadDocs().catch(() => {});
        showNotice(`已转换：${dest}`);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        showNotice(`转换失败：${err?.message ?? String(e)}`);
      } finally {
        setExporting(false);
      }
    },
    [exporting, path, showNotice],
  );

  const handleSheetPreviewStatus = useCallback(
    (next: "loading" | "ready" | "error", msg?: string) => {
      setStatus(next);
      if (next === "error" && msg) {
        setErrMsg(msg);
      } else if (next === "ready") {
        setErrMsg("");
      }
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    if (mode === "table") {
      // 非 .xlsx 表格由 TablePreview 自管加载，立即置 ready 避免 PrvToolbar 常驻「加载中」；.xlsx 由 SheetEditor(readOnly) 回调驱动状态。
      if (!isXlsxCanvasPreview) {
        setStatus("ready");
      }
      return;
    }
    if (mode === "pptx" || mode === "docx") return; // PPTX 与 DOCX 预览由各自组件自管数据加载
    if (mode === "unsupported") {
      setStatus("error");
      setErrMsg(
        getFormatSpec(path)?.unsupportedHint
          ?? `不支持内置预览该格式（.${extensionOf(path) || "未知"}），请点击上方「本地打开」使用系统默认应用查看。`,
      );
      return;
    }
    setStatus("loading");
    setUrl(null);
    // TIFF：Chromium 系不解码 image/tiff，取受控字节后经 utif2 转 PNG（只在内存，不写盘）。
    if (mode === "tiff") {
      void (async () => {
        try {
          const asset = await mediaSrc(path);
          const response = await fetch(asset);
          if (!response.ok) throw new Error(`读取 TIFF 失败（HTTP ${response.status}）`);
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength > TIFF_MAX_BYTES) {
            throw new Error("TIFF 文件过大（> 64 MB），请使用「本地打开」查看");
          }
          const png = tiffToDataUrl(bytes);
          if (!png) throw new Error("TIFF 解码失败，请使用「本地打开」查看");
          if (!alive) return;
          setUrl(png);
          setStatus("ready");
        } catch (e) {
          if (!alive) return;
          const err = e as { code?: string; message?: string };
          setErrMsg(err?.message ? `[${err.code ?? "?"}] ${err.message}` : String(e));
          setStatus("error");
        }
      })();
      return () => {
        alive = false;
      };
    }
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
  }, [path, mode, docReloadKey]);

  const onFitView =
    isImageLike
      ? () => {
          setImageFit((prev) => {
            const next = !prev;
            if (next) setZoom(ZOOM.default);
            return next;
          });
        }
      : undefined;

  const onPreviewContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const targetEl = event.target as HTMLElement | null;
    if (targetEl?.closest('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const caps = mode === "unsupported" ? null : getPreviewToolbarCapabilities(mode, path);
    const selection = typeof window !== "undefined" ? window.getSelection() : null;
    const selectionInside = Boolean(
      selection
      && selection.rangeCount > 0
      && bodyRef.current
      && selection.anchorNode
      && bodyRef.current.contains(selection.anchorNode),
    );
    const selectionText = selectionInside && selection && !selection.isCollapsed
      ? selection.toString().trim()
      : "";
    const expectedDraftPath = draftPathForNativePreview(path);
    const hasDraft = docs.some((doc) => !doc.isDir && doc.relPath === expectedDraftPath);
    const exportFormats = caps?.exportFormats ?? [];
    setCtxMenu({
      x: event.clientX,
      y: event.clientY,
      target: {
        selectionText,
        canZoom: Boolean(caps?.canZoom),
        canFit: Boolean(onFitView),
        canRotate: Boolean(caps?.canRotate),
        canSlideshow: mode === "pptx" && Boolean(pptxToolbar?.onPlaySlideshow),
        canCreateDraft: Boolean(caps?.canCreateDraft),
        hasDraft,
        canReload: true,
        canPrint: Boolean(caps?.canPrint),
        canOpenExternal: true,
        exportFormats,
        onCopy: () => {
          if (selectionText) void navigator.clipboard?.writeText(selectionText);
        },
        onZoomIn: () => handleZoomChange(stepZoom(zoom, ZOOM.step)),
        onZoomOut: () => handleZoomChange(stepZoom(zoom, -ZOOM.step)),
        onFit: () => onFitView?.(),
        onRotate: (deltaDeg) => handleRotate(deltaDeg),
        onSlideshow: () => pptxToolbar?.onPlaySlideshow?.(),
        onEnterEdit: () => void enterEdit(),
        onReload: () => handleReload(),
        onExport: (format) => void handleExport(format),
        onPrint: () => handlePrint(),
        onOpenExternal: () => void openLocal(),
      },
    });
  };

  const extraActions =
    mode === "docx" && docxToolbar && (docxToolbar.commentCount > 0 || docxToolbar.noteCount > 0) ? (
      <>
        {docxToolbar.commentCount > 0 && (
          <TbBtn
            title="切换文档批注面板"
            active={docxToolbar.commentsOpen}
            onClick={docxToolbar.onToggleComments}
          >
            <span className="prv-tb-btn-text">批注 ({docxToolbar.commentCount})</span>
          </TbBtn>
        )}
        {docxToolbar.noteCount > 0 && (
          <TbBtn
            title="切换文档脚注与尾注面板"
            active={docxToolbar.notesOpen}
            onClick={docxToolbar.onToggleNotes}
          >
            <span className="prv-tb-btn-text">脚注 ({docxToolbar.noteCount})</span>
          </TbBtn>
        )}
      </>
    ) : mode === "pptx" && pptxToolbar?.hasNotes ? (
      <TbBtn
        title={pptxToolbar.showNotes ? "隐藏演讲者备注" : "查看演讲者备注"}
        active={pptxToolbar.showNotes}
        onClick={pptxToolbar.onToggleNotes}
      >
        <span className="prv-tb-btn-text">{pptxToolbar.showNotes ? "隐藏备注" : "备注"}</span>
      </TbBtn>
    ) : null;

  const name = path.split("/").pop();
  const formatLabel = getFormatSpec(path)?.label ?? extensionOf(path).toUpperCase();
  const pageLabel = docxToolbar
    ? `第 ${docxToolbar.currentPage}/${docxToolbar.totalPages} 页`
    : pptxToolbar
      ? `第 ${pptxToolbar.currentPage}/${pptxToolbar.totalPages} 页`
      : mode === "table"
        ? "表格"
        : "";
  const statusLabel = status === "loading" ? "加载中" : status === "error" ? "预览失败" : pageLabel || "就绪";

  return (
    <div className="prv-panel">
      <PrvToolbar
        // 不支持态沿用旧版「pdf 工具栏」的只读控件组合（无缩放/无转换），仅为保持界面一致。
        mode={mode === "unsupported" ? "pdf" : mode}
        path={path}
        zoom={zoom}
        status={status}
        statusNotice={statusNotice}
        hideZoom={mode === "docx" || mode === "pptx"}
        fitActive={isImageLike ? imageFit : false}
        exporting={exporting}
        extraActions={extraActions}
        onZoomChange={handleZoomChange}
        onFitView={onFitView}
        onRotate={isImageLike ? handleRotate : undefined}
        onReload={handleReload}
        onPrint={handlePrint}
        onExport={(fmt) => void handleExport(fmt)}
        onEnterEdit={() => void enterEdit()}
        onOpenExternal={() => void openLocal()}
        onPlaySlideshow={mode === "pptx" ? pptxToolbar?.onPlaySlideshow : undefined}
      />
      <div
        ref={bodyRef}
        className={`prv-body${isXlsxCanvasPreview ? " prv-body-sheet" : ""}`}
        onContextMenu={onPreviewContextMenu}
        style={{
          "--prv-zoom":
            mode === "pptx" || mode === "docx" || isXlsxCanvasPreview ? "1" : String(zoom),
        } as React.CSSProperties}
      >
        {mode === "table" && isXlsxCanvasPreview && status !== "error" && (
          <SheetEditor
            key={path}
            path={path}
            readOnly
            reloadKey={docReloadKey}
            externalZoom={zoom}
            onZoomChange={handleZoomChange}
            onStatusChange={handleSheetPreviewStatus}
          />
        )}
        {mode === "table" && !isXlsxCanvasPreview && status !== "error" && (
          <TablePreview key={`${path}:${docReloadKey}`} path={path} />
        )}
        {mode === "pptx" && (
          <PptxPreview
            path={path}
            zoom={zoom}
            reloadKey={docReloadKey}
            onZoomChange={handleZoomChange}
            onStatusChange={setStatus}
            onToolbarSync={setPptxToolbar}
          />
        )}
        {mode === "docx" && (
          <DocxPreview
            path={path}
            zoom={zoom}
            reloadKey={docReloadKey}
            onZoomChange={setZoom}
            onStatusChange={setStatus}
            onToolbarSync={setDocxToolbar}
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
        {status === "ready" && url && isImageLike && (
          <img
            className={`prv-media prv-image${imageFit ? " is-fit" : " is-actual"}`}
            src={url}
            alt={name}
            data-rotation={rotation}
            style={rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
            onError={() => {
              setErrMsg("图片加载失败或格式不受支持，请使用「本地打开」查看");
              setStatus("error");
            }}
          />
        )}
      </div>
      {ctxMenu && (
        <SurfaceContextMenu
          surface="preview.content"
          context={{ target: ctxMenu.target }}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          ariaLabel="预览操作"
        />
      )}
      <footer className="prv-statusbar" role="status" aria-label="预览状态栏">
        <span className="prv-statusbar-readonly">只读</span>
        <span className="prv-statusbar-format" title={path}>{formatLabel}</span>
        <span className="prv-statusbar-info">{statusLabel}</span>
        <span className="prv-statusbar-spacer" aria-hidden="true" />
        <span className="prv-statusbar-zoom">{Math.round(zoom * 100)}%</span>
      </footer>
    </div>
  );
}
