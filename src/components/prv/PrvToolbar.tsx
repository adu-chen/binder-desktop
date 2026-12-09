import { useEffect, useRef, type ReactNode } from "react";
import { ZOOM, stepZoom, formatZoom } from "../ed/zoom";
import { TbBtn, Sep, ToolbarMenu } from "../ed/edToolbarParts";
import { isNativeDraftablePreview, nativeDraftPath } from "../../services/edDraft";
import { getFormatSpec } from "../../types/fileFormats";
import { useWsStore } from "../../store/wsStore";

type PreviewMode = "pdf" | "video" | "audio" | "image" | "tiff" | "table" | "pptx" | "docx";

export interface PreviewToolbarPageNav {
  currentPage: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
}

export type PreviewExportFormat = "docx" | "html" | "md" | "txt" | "epub";

export interface PreviewToolbarCapabilities {
  canZoom: boolean;
  canRotate: boolean;
  canPrint: boolean;
  exportFormats: readonly PreviewExportFormat[];
  canCreateDraft: boolean;
  fitLabel: string | null;
}

export const PREVIEW_ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

const EXPORT_FORMAT_META: Record<PreviewExportFormat, { label: string; ext: string }> = {
  docx: { label: "Word 文档", ext: ".docx" },
  html: { label: "HTML 网页", ext: ".html" },
  md: { label: "Markdown", ext: ".md" },
  txt: { label: "纯文本", ext: ".txt" },
  epub: { label: "EPUB 电子书", ext: ".epub" },
};

/** 是否原生 docx / pptx / xlsx 预览（可「创建编辑草稿 / 打开编辑草稿」，原件只读不改写）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-083
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=DocumentPath | out=CanCreateDraftBoolean | does_not=own_decision
 */
export function canCreateDraft(path: string): boolean {
  return isNativeDraftablePreview(path);
}

/** 根据原生 `.docx` 相对路径计算同目录编辑草稿路径。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-084
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=NativeDocxPath | out=DraftDocxPath | does_not=own_decision
 */
export function draftPathForNativeDocx(path: string): string {
  return `${path.replace(/\.docx$/i, "")}.draft.docx`;
}

/** 根据原生 `.docx` / `.pptx` / `.xlsx` 相对路径计算同目录编辑草稿路径（BDocx / BPptx / BXlsx）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-085
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=NativePreviewPath | out=DraftPreviewPath | does_not=own_decision
 */
export function draftPathForNativePreview(path: string): string {
  return nativeDraftPath(path);
}

/** 声明式预览格式能力矩阵：统一驱动 7 种只读预览模式的工具栏控件装配。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-086
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PreviewModeAndPath | out=PreviewToolbarCapabilities | does_not=own_decision
 */
export function getPreviewToolbarCapabilities(
  mode: PreviewMode,
  path: string,
): PreviewToolbarCapabilities {
  // 导出目标唯一来源：FORMAT_SPECS（BR-SYS-DATA-012）；PDF 走打印，不进入预览导出菜单。
  const previewExportFormats = new Set<PreviewExportFormat>(["docx", "html", "md", "txt", "epub"]);
  const exportFormats: PreviewExportFormat[] = (mode === "docx" ? getFormatSpec(path)?.exportTargets ?? [] : [])
    .filter((target): target is PreviewExportFormat =>
      previewExportFormats.has(target as PreviewExportFormat),
    );
  return {
    // 缩放只属于查看；PDF 由 iframe 内原生查看器控制，音视频不提供缩放。
    canZoom: mode === "image" || mode === "tiff" || mode === "table" || mode === "pptx" || mode === "docx",
    canRotate: mode === "image" || mode === "tiff",
    // 可打印格式：文档、演示、表格、图片、PDF（音视频不提供打印）。
    canPrint: mode === "docx" || mode === "pptx" || mode === "table" || mode === "image" || mode === "tiff" || mode === "pdf",
    exportFormats,
    canCreateDraft: (mode === "docx" || mode === "pptx" || mode === "table") && canCreateDraft(path),
    fitLabel: mode === "docx" ? "适应页宽" : mode === "image" || mode === "tiff" ? "适应窗口" : null,
  };
}

/** 提取简洁的格式徽标文本（如 DOCX / PPTX / PDF / XLSX / CSV / IMG / VIDEO / AUDIO）。 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-087
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=PreviewModeAndPath | out=PreviewBadgeText | does_not=own_decision
 */
export function formatPreviewBadge(mode: PreviewMode, path: string): string {
  const ext = path.split(".").pop()?.trim().toUpperCase() ?? "";
  if (mode === "docx") return "DOCX";
  if (mode === "pptx") return "PPTX";
  if (mode === "pdf") return ext || "PDF";
  if (mode === "table") return ext || "TABLE";
  if (mode === "image" || mode === "tiff") return ext || "IMG";
  if (mode === "video") return ext || "VIDEO";
  return ext || "AUDIO";
}

/** 图标化下拉菜单（无文字，悬浮显示 title，点击外部自动收起）。 */
function PrvIconMenu({
  title,
  ariaLabel,
  icon,
  children,
}: {
  title: string;
  ariaLabel: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOutside = (event: Event) => {
      const menu = menuRef.current;
      if (!menu?.open) return;
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
    };
  }, []);

  return (
    <details ref={menuRef} className="ed-tb-menu prv-icon-menu">
      <summary title={title} aria-label={ariaLabel}>
        {icon}
        <span className="ed-tb-menu-caret" aria-hidden="true">⌄</span>
      </summary>
      <div
        className="ed-tb-menu-panel prv-menu-panel-left"
        role="group"
        aria-label={ariaLabel}
        onClick={(event) => {
          if ((event.target as HTMLElement | null)?.closest("button") && menuRef.current) {
            menuRef.current.open = false;
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=PreviewModeAndPreviewPath | out=ReadOnlyPreviewToolbar(identityZone, viewControlZone, actionZoneWithPrintAndExport) | does_not=exposeInPlaceEditOrMutateSource
 */
export function PrvToolbar({
  mode,
  path,
  zoom,
  hasDraft,
  status,
  statusNotice,
  hideZoom = false,
  fitActive,
  exporting,
  extraActions,
  onZoomChange,
  onFitView,
  onRotate,
  onReload,
  onPrint,
  onExport,
  onEnterEdit,
  onOpenExternal,
  onPlaySlideshow,
}: {
  mode: PreviewMode;
  path: string;
  /** 当前缩放（image/table/pptx/docx 生效；PrvPanel 持有并施加于 body 容器）。 */
  zoom: number;
  /** 可选显式覆盖是否已有同目录编辑草稿；未传时从 wsStore 动态探测。 */
  hasDraft?: boolean;
  /** 当前加载状态（用于在身份区呈现轻量状态指示）。 */
  status?: "loading" | "ready" | "error";
  /** 可选轻量提示（如格式转换落盘路径或错误提示）。 */
  statusNotice?: string | null;
  /** 隐藏顶栏缩放控件（如 docx/pptx 将比例控件置于底部栏右侧时开启）。 */
  hideZoom?: boolean;
  /** 图片「适应窗口」是否处于激活态（纯视图态）。 */
  fitActive?: boolean;
  /** 是否正在执行格式转换。 */
  exporting?: boolean;
  /** 可选扩展操作区（如批注/脚注/备注开关）。 */
  extraActions?: ReactNode;
  onZoomChange: (zoom: number) => void;
  /** 一键适应页宽（docx）或适应窗口（image），纯视图态。 */
  onFitView?: () => void;
  /** 图片视图 90° 旋转（-90 / +90，纯 CSS 视图态，绝不改写原图）。 */
  onRotate?: (deltaDeg: -90 | 90) => void;
  /** 重新加载当前只读预览资源。 */
  onReload?: () => void;
  /** 打印当前只读预览（系统打印 / 存储为 PDF）。 */
  onPrint?: () => void;
  /** 格式转换（走 prv.export 纯 Rust 导出引擎，落盘在工作区内，不改写源文件）。 */
  onExport?: (format: PreviewExportFormat) => void;
  /**
   * 创建编辑草稿或打开既有编辑草稿（仅原生 docx / pptx / xlsx 预览模式触发）。
   * 过渡期保留：文件树/标签页入口覆盖并验证后再移除此入口（ED-X-D-01 §13）。
   */
  onEnterEdit: () => void;
  /** 本地打开（系统默认应用打开，只读查看；PRV-PREVIEW-OPT-01）。 */
  onOpenExternal?: () => void;
  /** PPTX 只读预览全屏放映入口（置于工具栏右区）。 */
  onPlaySlideshow?: () => void;
}) {
  const { docs } = useWsStore();
  const expectedDraftPath = draftPathForNativePreview(path);
  const draftExists = hasDraft ?? docs.some((d) => !d.isDir && d.relPath === expectedDraftPath);
  const draftButtonLabel = draftExists ? "打开编辑草稿" : "创建编辑草稿";
  const caps = getPreviewToolbarCapabilities(mode, path);
  const fileName = path.split("/").pop() || path;
  const formatBadge = formatPreviewBadge(mode, path);
  const showZoom = caps.canZoom && !hideZoom;
  const showCenter = showZoom || (caps.canRotate && Boolean(onRotate));
  const showExport = Boolean(onExport && caps.exportFormats.length > 0);
  const showPrint = Boolean(onPrint && caps.canPrint);
  const hasOutputGroup = showExport || showPrint;

  return (
    <div className="ed-toolbar prv-toolbar" role="toolbar" aria-label="预览工具栏">
      <div className="prv-tb-grid">
        {/* 左区：所有可交互操作按钮（编辑草稿 → 刷新 → 格式转换 → 打印 → 本地打开 → 扩展抽屉 → 状态） */}
        <div className="prv-tb-zone prv-tb-left">
          {caps.canCreateDraft && (
            <TbBtn title={draftButtonLabel} onClick={onEnterEdit}>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
              </svg>
            </TbBtn>
          )}
          {onReload && (
            <TbBtn title="重新加载预览" onClick={onReload}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </TbBtn>
          )}
          {hasOutputGroup && (
            <div className="prv-tb-group" role="group" aria-label="格式转换与打印">
              {showExport && onExport && (
                <PrvIconMenu
                  title={exporting ? "正在转换格式…" : "格式转换（输出到当前工作区）"}
                  ariaLabel="格式转换"
                  icon={
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M17 2l4 4-4 4" />
                      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                      <path d="M7 22l-4-4 4-4" />
                      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                    </svg>
                  }
                >
                  <div className="prv-menu-heading">格式转换</div>
                  {caps.exportFormats.map((fmt) => {
                    const meta = EXPORT_FORMAT_META[fmt];
                    return (
                      <button
                        key={fmt}
                        type="button"
                        className="prv-zoom-option"
                        disabled={exporting}
                        onClick={() => onExport(fmt)}
                      >
                        <span>{meta.label}</span>
                        <span className="prv-menu-ext">{meta.ext}</span>
                      </button>
                    );
                  })}
                  {showPrint && onPrint && (
                    <>
                      <div className="prv-zoom-divider" aria-hidden="true" />
                      <button
                        type="button"
                        className="prv-zoom-option"
                        onClick={onPrint}
                      >
                        <span>存储为 PDF</span>
                        <span className="prv-menu-ext">.pdf</span>
                      </button>
                    </>
                  )}
                </PrvIconMenu>
              )}
              {showPrint && onPrint && (
                <TbBtn title="打印" onClick={onPrint}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 9 6 2 18 2 18 9" />
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                    <rect x="6" y="14" width="12" height="8" />
                  </svg>
                </TbBtn>
              )}
            </div>
          )}
          {onOpenExternal && (
            <TbBtn title="在本地应用中打开" onClick={onOpenExternal}>
              <span className="prv-tb-external">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
                <span className="prv-tb-btn-text">本地打开</span>
              </span>
            </TbBtn>
          )}
          {extraActions && (
            <>
              <Sep />
              <div className="prv-tb-group">{extraActions}</div>
            </>
          )}
          {status === "loading" && (
            <span className="prv-status-pill" aria-live="polite">加载中…</span>
          )}
          {statusNotice && (
            <span className="prv-status-pill prv-status-notice" role="status" title={statusNotice}>
              {statusNotice}
            </span>
          )}
        </div>

        {/* 中区：按格式能力矩阵自适应的核心查看控制（无底部栏格式在此展示缩放与旋转） */}
        <div className="prv-tb-zone prv-tb-center">
          {showCenter && (
            <>
              {showZoom && (
                <div className="prv-tb-group" role="group" aria-label="缩放控制">
                  <TbBtn
                    title="缩小"
                    onClick={() => onZoomChange(stepZoom(zoom, -ZOOM.step))}
                    disabled={zoom <= ZOOM.min}
                  >
                    −
                  </TbBtn>
                  <ToolbarMenu
                    label={formatZoom(zoom)}
                    title={`缩放比例（当前 ${formatZoom(zoom)}）`}
                  >
                    {PREVIEW_ZOOM_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`prv-zoom-option${Math.abs(zoom - preset) < 0.005 ? " is-active" : ""}`}
                        onClick={() => onZoomChange(preset)}
                      >
                        {formatZoom(preset)}
                      </button>
                    ))}
                    <div className="prv-zoom-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="prv-zoom-option"
                      onClick={() => onZoomChange(ZOOM.default)}
                    >
                      重置 100%
                    </button>
                    {caps.fitLabel && onFitView && (
                      <button
                        type="button"
                        className={`prv-zoom-option${fitActive ? " is-active" : ""}`}
                        onClick={onFitView}
                      >
                        {caps.fitLabel}
                      </button>
                    )}
                  </ToolbarMenu>
                  <TbBtn
                    title="放大"
                    onClick={() => onZoomChange(stepZoom(zoom, ZOOM.step))}
                    disabled={zoom >= ZOOM.max}
                  >
                    +
                  </TbBtn>
                  {caps.fitLabel && onFitView && (
                    <TbBtn
                      title={caps.fitLabel}
                      active={fitActive}
                      onClick={onFitView}
                    >
                      <span className="prv-tb-btn-text">{caps.fitLabel}</span>
                    </TbBtn>
                  )}
                </div>
              )}

              {caps.canRotate && onRotate && (
                <>
                  <Sep />
                  <div className="prv-tb-group" role="group" aria-label="图片方向">
                    <TbBtn title="向左旋转 90°" onClick={() => onRotate(-90)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                        <path d="M3 3v5h5" />
                      </svg>
                    </TbBtn>
                    <TbBtn title="向右旋转 90°" onClick={() => onRotate(90)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                        <path d="M21 3v5h-5" />
                      </svg>
                    </TbBtn>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* 右区：PPT 播放按钮 + 不可交互的只读预览图标、文件名与格式显示徽标 */}
        <div className="prv-tb-zone prv-tb-right">
          {onPlaySlideshow && (
            <>
              <TbBtn title="放映幻灯片" onClick={onPlaySlideshow}>
                <span className="prv-tb-external">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                  <span className="prv-tb-btn-text">播放</span>
                </span>
              </TbBtn>
              <Sep />
            </>
          )}
          <span className="prv-filename" title={path}>{fileName}</span>
          <span
            className="prv-readonly-badge"
            title="只读预览，绝不改写源文件"
            aria-label="只读预览"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </span>
          <span className="prv-format-badge" data-testid="prv-format-badge">{formatBadge}</span>
        </div>
      </div>
    </div>
  );
}

export type { PreviewMode };
