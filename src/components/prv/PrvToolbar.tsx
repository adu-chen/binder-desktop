import { ZOOM, stepZoom, formatZoom } from "../ed/zoom";
import { TbBtn, Sep } from "../ed/edToolbarParts";
import { isNativeDraftablePreview, nativeDraftPath } from "../../services/edDraft";
import { useWsStore } from "../../store/wsStore";

type PreviewMode = "pdf" | "video" | "audio" | "image" | "table" | "pptx" | "docx";

/** 是否原生 docx / pptx / xlsx 预览（可「创建编辑草稿 / 打开编辑草稿」，原件只读不改写）。 */
export function canCreateDraft(path: string): boolean {
  return isNativeDraftablePreview(path);
}

/** 根据原生 `.docx` 相对路径计算同目录编辑草稿路径。 */
export function draftPathForNativeDocx(path: string): string {
  return `${path.replace(/\.docx$/i, "")}.draft.docx`;
}

/** 根据原生 `.docx` / `.pptx` / `.xlsx` 相对路径计算同目录编辑草稿路径（BDocx / BPptx / BXlsx）。 */
export function draftPathForNativePreview(path: string): string {
  return nativeDraftPath(path);
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=PreviewModeAndPreviewPath | out=ReadOnlyPreviewToolbar(readonlyBadge, optionalDraftEntryDuringMigration, zoom, openExternal) | does_not=exposeExportOrPrintOrInPlaceEdit
 */
export function PrvToolbar({
  mode,
  path,
  zoom,
  hasDraft,
  onZoomChange,
  onEnterEdit,
  onOpenExternal,
}: {
  mode: PreviewMode;
  path: string;
  /** 当前缩放（image/table/pptx/docx 生效；PrvPanel 持有并施加于 body 容器）。 */
  zoom: number;
  /** 可选显式覆盖是否已有同目录编辑草稿；未传时从 wsStore 动态探测。 */
  hasDraft?: boolean;
  onZoomChange: (zoom: number) => void;
  /**
   * 创建编辑草稿或打开既有编辑草稿（仅原生 docx 预览模式触发）。
   * 过渡期保留：文件树/标签页入口覆盖并验证后再移除此入口（ED-X-D-01 §13）。
   */
  onEnterEdit: () => void;
  /** 本地打开（系统默认应用打开，只读查看；PRV-PREVIEW-OPT-01）。 */
  onOpenExternal?: () => void;
}) {
  const { docs } = useWsStore();
  const expectedDraftPath = draftPathForNativePreview(path);
  const draftExists = hasDraft ?? docs.some((d) => !d.isDir && d.relPath === expectedDraftPath);
  const draftButtonLabel = draftExists ? "打开编辑草稿" : "创建编辑草稿";
  const canCreate = (mode === "docx" || mode === "pptx" || mode === "table") && canCreateDraft(path);
  // 缩放只属于查看；PDF 由 iframe 内原生查看器控制。
  const canZoom = mode === "image" || mode === "table" || mode === "pptx" || mode === "docx";

  return (
    <div className="ed-toolbar prv-toolbar" role="toolbar" aria-label="预览工具栏">
      <div className="ed-tb-row">
        <span className="prv-readonly-badge" title="只读预览，绝不改写源文件">只读预览</span>
        {canCreate && (
          <>
            <Sep />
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
          </>
        )}
        {canZoom && (
          <>
            <Sep />
            <TbBtn title="缩小" onClick={() => onZoomChange(stepZoom(zoom, -ZOOM.step))} disabled={zoom <= ZOOM.min}>−</TbBtn>
            <button
              type="button"
              className="ed-tb-zoom"
              title="重置缩放（100%）"
              aria-label={"当前缩放 " + formatZoom(zoom) + "，点击重置为 100%"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onZoomChange(ZOOM.default)}
            >
              {formatZoom(zoom)}
            </button>
            <TbBtn title="放大" onClick={() => onZoomChange(stepZoom(zoom, ZOOM.step))} disabled={zoom >= ZOOM.max}>+</TbBtn>
          </>
        )}
        {onOpenExternal && (
          <>
            <Sep />
            <TbBtn title="在本地应用中打开" onClick={onOpenExternal}>本地打开</TbBtn>
          </>
        )}
      </div>
    </div>
  );
}

export type { PreviewMode };
