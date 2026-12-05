export type EditorExportFormat = "pdf" | "docx" | "html" | "md" | "txt" | "epub";

/**
 * 编辑器可导出目标：DOCX/HTML/Markdown/TXT 互转，PDF 由系统打印输出。
 * 源格式本身不出现在候选里；未知格式不提供导出。
 */
export function exportTargetsForPath(relPath: string | null): EditorExportFormat[] {
  const raw = relPath?.split(".").pop()?.toLowerCase() ?? "";
  const source = raw === "markdown" ? "md" : raw === "htm" ? "html" : raw;
  if (!["docx", "html", "md", "txt"].includes(source)) return [];
  // EPUB 仅作为 .md / .txt / .docx 的导出目标（HTML 源不在本版产品范围）。
  const targets: EditorExportFormat[] = source === "html"
    ? ["docx", "md", "txt", "pdf"]
    : ["docx", "html", "md", "txt", "epub", "pdf"];
  return targets.filter((format) => format !== source);
}
