import { useState } from "react";
import { ZOOM, stepZoom, formatZoom } from "../ed/zoom";
import { TbBtn, Sep, ToolbarMenu } from "../ed/edToolbarParts";
import { isNativeDocxPreview } from "../../services/docService";
import { useWsStore } from "../../store/wsStore";

type PreviewMode = "pdf" | "video" | "audio" | "image" | "table" | "pptx" | "docx";
type ExportFormat = "pdf" | "docx" | "md";

/** 预览工具栏的导出能力矩阵：按扩展名决定可导出目标（复用 prv.export；PDF 导出已收敛至打印）。 */
export function exportTargetsForPreview(path: string): ExportFormat[] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "docx") return ["md"];
  return [];
}

/** 是否原生 docx 预览（可「创建编辑草稿 / 打开编辑草稿」）。 */
export function canCreateDraft(path: string): boolean {
  return isNativeDocxPreview(path);
}

/** 根据原生 `.docx` 相对路径计算同目录编辑草稿路径。 */
export function draftPathForNativeDocx(path: string): string {
  return `${path.replace(/\.docx$/i, "")}.draft.docx`;
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-004, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-004
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=PreviewModeAndPreviewPath | out=ModeAdaptiveReadOnlyPreviewToolbar(createDraftOrExportOrPrintOrZoomViewState) | does_not=expose_edit_commands_or_close_tool
 */
export function PrvToolbar({
  mode,
  path,
  status,
  zoom,
  hasDraft,
  onZoomChange,
  onEnterEdit,
  onExport,
  onPrint,
  onOpenExternal,
}: {
  mode: PreviewMode;
  path: string;
  /** 预览加载态：pdf 打印需 ready；table 由 TablePreview 自管、视为可用。 */
  status: "loading" | "ready" | "error";
  /** 当前缩放（image/table 生效；PrvPanel 持有并施加于 body 容器）。 */
  zoom: number;
  /** 可选显式覆盖是否已有同目录编辑草稿；未传时从 wsStore 动态探测。 */
  hasDraft?: boolean;
  onZoomChange: (zoom: number) => void;
  /** 创建编辑草稿或打开既有编辑草稿（仅原生 docx 预览模式触发）。 */
  onEnterEdit: () => void;
  /** 导出为指定格式（复用 prv.export，落 workspace 内）。 */
  onExport: (format: ExportFormat) => Promise<{ ok: boolean; message?: string }>;
  /** 打印当前预览（pdf 为 iframe 系统打印；table 为 window.print）。 */
  onPrint: () => void;
  /** 本地打开（系统默认应用打开，只读查看；PRV-PREVIEW-OPT-01）。 */
  onOpenExternal?: () => void;
}) {
  const { docs } = useWsStore();
  const [exportState, setExportState] = useState<"idle" | "exporting" | "success" | "error">("idle");
  const [exportMessage, setExportMessage] = useState("");

  const exportTargets = exportTargetsForPreview(path);
  const canCreate = (mode === "pdf" || mode === "docx") && canCreateDraft(path);
  const expectedDraftPath = draftPathForNativeDocx(path);
  const draftExists = hasDraft ?? docs.some((d) => !d.isDir && d.relPath === expectedDraftPath);
  const draftButtonLabel = draftExists ? "打开编辑草稿" : "创建编辑草稿";
  // pdf/table/pptx/docx 均可打印；未就绪（转换中/解析中/失败）时禁用，不静默（BR-PRV-DATA-002 失败态明确）。
  const canPrint = mode === "pdf" || mode === "table" || mode === "pptx" || mode === "docx";
  const printDisabled = (mode === "pdf" || mode === "pptx" || mode === "docx") && status !== "ready";
  // 缩放对 image/table/pptx/docx 生效（视图态缩放）；pdf 由 iframe 内 WKWebView 原生查看器控制。
  const canZoom = mode === "image" || mode === "table" || mode === "pptx" || mode === "docx";

  const runExport = async (format: ExportFormat) => {
    if (exportState === "exporting") return;
    setExportState("exporting");
    setExportMessage("正在导出…");
    const outcome = await onExport(format);
    setExportState(outcome.ok ? "success" : "error");
    setExportMessage(outcome.message ?? (outcome.ok ? "导出完成" : "导出失败"));
  };

  return (
    <div className="ed-toolbar prv-toolbar" role="toolbar" aria-label="预览工具栏">
      <div className="ed-tb-row">
        {mode === "docx" && (
          <span className="prv-readonly-badge" title="原生 DOCX 只读预览，绝不改写源文件">只读预览</span>
        )}
        {canCreate && (
          <>
            <TbBtn title={draftButtonLabel} onClick={onEnterEdit}>{draftButtonLabel}</TbBtn>
            <Sep />
          </>
        )}
        {exportTargets.length > 0 && (
          <>
            <ToolbarMenu label="导出" title="导出文档">
              {exportTargets.map((format) => (
                <TbBtn
                  key={format}
                  title={`导出为 ${format.toUpperCase()}`}
                  disabled={exportState === "exporting"}
                  onClick={() => { void runExport(format); }}
                >
                  导出 {format.toUpperCase()}
                </TbBtn>
              ))}
              {exportMessage && (
                <span className={`ed-tb-action-state ${exportState}`} role="status">{exportMessage}</span>
              )}
            </ToolbarMenu>
            <Sep />
          </>
        )}
        {canZoom && (
          <>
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
        {canPrint && (
          <>
            {canZoom && <Sep />}
            <TbBtn title="打印" disabled={printDisabled} onClick={onPrint}>打印</TbBtn>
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

export type { PreviewMode, ExportFormat };
