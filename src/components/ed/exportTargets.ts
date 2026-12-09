import { getFormatSpec, type FileExportTarget } from "../../types/fileFormats";

export type EditorExportFormat = "pdf" | "docx" | "html" | "md" | "txt" | "epub";

const EDITOR_EXPORT_FORMATS = new Set<EditorExportFormat>([
  "pdf",
  "docx",
  "html",
  "md",
  "txt",
  "epub",
]);

/**
 * 编辑器可导出目标（BR-SYS-DATA-012）：唯一来源是 `FORMAT_SPECS.exportTargets`，
 * 不在组件内另行声明源/目标矩阵；未知格式不提供导出。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-434
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocumentPath | out=ExportTargetList | does_not=own_decision
 */
export function exportTargetsForPath(relPath: string | null): EditorExportFormat[] {
  const targets = getFormatSpec(relPath ?? "")?.exportTargets ?? [];
  return targets.filter(
    (target: FileExportTarget): target is EditorExportFormat =>
      EDITOR_EXPORT_FORMATS.has(target as EditorExportFormat),
  );
}
