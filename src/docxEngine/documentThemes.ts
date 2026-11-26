import type { Editor } from "@tiptap/core";
import { applyStyleUpdateToEditor, type BuiltinStyleId, type DocxStylePatch } from "./styleRegistry";
import { recordDocxV2StyleOverride } from "./v2SessionStore";

export type DocumentThemeId = "official_cn" | "academic" | "business" | "minimal";

export interface DocumentThemePreset {
  id: DocumentThemeId;
  label: string;
  description: string;
  styles: Partial<Record<BuiltinStyleId, DocxStylePatch>>;
}

export const DOCUMENT_THEMES: Readonly<Record<DocumentThemeId, DocumentThemePreset>> = {
  official_cn: {
    id: "official_cn",
    label: "中文公文（仿宋/黑体）",
    description: "仿宋三号正文、黑体标题、1.5 倍行距",
    styles: {
      Title: { fontFamily: "SimSun", fontSizePt: 22, colorHex: "#111827", bold: true, align: "center", spaceAfterPt: 14 },
      Heading1: { fontFamily: "SimHei", fontSizePt: 16, colorHex: "#111827", bold: true, lineHeight: 1.5, spaceBeforePt: 12, spaceAfterPt: 6 },
      Heading2: { fontFamily: "KaiTi", fontSizePt: 15, colorHex: "#111827", bold: true, lineHeight: 1.5, spaceBeforePt: 10, spaceAfterPt: 4 },
      Heading3: { fontFamily: "FangSong", fontSizePt: 14, colorHex: "#111827", bold: true, lineHeight: 1.5, spaceBeforePt: 8, spaceAfterPt: 4 },
      Normal: { fontFamily: "FangSong", fontSizePt: 14, colorHex: "#111827", lineHeight: 1.5, spaceAfterPt: 4 },
    },
  },
  academic: {
    id: "academic",
    label: "学术论文（宋体/Times）",
    description: "宋体小四正文、层级黑体标题、1.5 倍行距",
    styles: {
      Title: { fontFamily: "SimHei", fontSizePt: 18, colorHex: "#0F172A", bold: true, align: "center", spaceAfterPt: 12 },
      Heading1: { fontFamily: "SimHei", fontSizePt: 15, colorHex: "#0F172A", bold: true, lineHeight: 1.4, spaceBeforePt: 14, spaceAfterPt: 6 },
      Heading2: { fontFamily: "SimHei", fontSizePt: 13, colorHex: "#1E293B", bold: true, lineHeight: 1.4, spaceBeforePt: 10, spaceAfterPt: 4 },
      Heading3: { fontFamily: "SimSun", fontSizePt: 12, colorHex: "#1E293B", bold: true, lineHeight: 1.4, spaceBeforePt: 8, spaceAfterPt: 4 },
      Normal: { fontFamily: "SimSun", fontSizePt: 12, colorHex: "#111827", lineHeight: 1.5, spaceAfterPt: 6 },
    },
  },
  business: {
    id: "business",
    label: "商务报告（等线/现代蓝）",
    description: "等线正文、深海蓝层级标题、清爽段距",
    styles: {
      Title: { fontFamily: "DengXian", fontSizePt: 24, colorHex: "#0F4761", bold: true, align: "center", spaceAfterPt: 14 },
      Heading1: { fontFamily: "DengXian", fontSizePt: 18, colorHex: "#0F4761", bold: true, lineHeight: 1.35, spaceBeforePt: 16, spaceAfterPt: 8 },
      Heading2: { fontFamily: "DengXian", fontSizePt: 14, colorHex: "#156082", bold: true, lineHeight: 1.35, spaceBeforePt: 12, spaceAfterPt: 6 },
      Heading3: { fontFamily: "DengXian", fontSizePt: 12, colorHex: "#1E293B", bold: true, lineHeight: 1.4, spaceBeforePt: 8, spaceAfterPt: 4 },
      Normal: { fontFamily: "DengXian", fontSizePt: 10.5, colorHex: "#1E293B", lineHeight: 1.5, spaceAfterPt: 6 },
    },
  },
  minimal: {
    id: "minimal",
    label: "现代极简（微软雅黑）",
    description: "无衬线舒适阅读排版、宽松行距",
    styles: {
      Title: { fontFamily: "Microsoft YaHei", fontSizePt: 22, colorHex: "#111827", bold: true, align: "left", spaceAfterPt: 12 },
      Heading1: { fontFamily: "Microsoft YaHei", fontSizePt: 16, colorHex: "#111827", bold: true, lineHeight: 1.4, spaceBeforePt: 14, spaceAfterPt: 6 },
      Heading2: { fontFamily: "Microsoft YaHei", fontSizePt: 13.5, colorHex: "#334155", bold: true, lineHeight: 1.4, spaceBeforePt: 10, spaceAfterPt: 4 },
      Normal: { fontFamily: "Microsoft YaHei", fontSizePt: 10.5, colorHex: "#1F2937", lineHeight: 1.65, spaceAfterPt: 8 },
    },
  },
};

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-112, BR-ED-DATA-003-RB-ED-ED-EDIT-112
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=tiptapEditorThemeIdAndOptionalRelPath | out=totalUpdatedBlocksAcrossAllThemeStyles | does_not=write_disk_or_modify_unmatched_nodes
 */
export function applyDocumentThemeToEditor(
  editor: Editor,
  themeId: DocumentThemeId,
  relPath?: string | null,
): number {
  const preset = DOCUMENT_THEMES[themeId];
  if (!preset) return 0;
  let totalUpdated = 0;
  for (const [styleId, patch] of Object.entries(preset.styles)) {
    if (!patch) continue;
    totalUpdated += applyStyleUpdateToEditor(editor, styleId, patch);
    if (relPath) {
      recordDocxV2StyleOverride(relPath, styleId, patch);
    }
  }
  return totalUpdated;
}
