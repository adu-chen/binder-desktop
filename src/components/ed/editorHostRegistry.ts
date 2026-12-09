import type { EditFormat } from "../../store/edStore";
import type { TabKind } from "../../store/tabsStore";
import { getFormatSpec, type FileHostKind } from "../../types/fileFormats";

/**
 * 多格式编辑器宿主类型（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）。
 *
 * 将 Workbench 中心区从硬编码的 `preview | Editor` 二选一解耦为按格式/能力路由的宿主槽位：
 * - `rich_doc`：富文本文档宿主（当前承载 BDocx / Markdown / 独立 HTML / 兼容 TXT）
 * - `plain_text`：纯文本/源码宿主（CodeMirror 6，承载 TXT 与代码/配置文本）
 * - `pptx`：BPptx 演示文稿画布宿主槽位（原件只读走 `preview`，编辑稿走本槽位）
 * - `sheet`：BXlsx 电子表格网格宿主槽位（原件只读走 `preview`，编辑稿走本槽位）
 * - `preview`：只读预览宿主（原生 DOCX / 原生 PPTX / 原生 XLSX / PDF / 图片 / 音视频）
 *
 * 扩展名与宿主的判定来源统一为 `src/types/fileFormats.ts`（BR-SYS-DATA-012），
 * 本文件只保留「会话格式优先、扩展名回退」的路由顺序，不再持有扩展名集合。
 */
export type EditorHostKind = FileHostKind | "preview";

export interface EditorHostDescriptor {
  kind: EditorHostKind;
  /** 是否在切至只读预览标签时保持宿主实例挂载（避免销毁撤销栈、光标与滚动锚点）。 */
  keepAliveOnPreview: boolean;
  /** 是否已接入生产 UI 宿主实现；false 表示预留槽位。 */
  implemented: boolean;
}

const HOST_DESCRIPTORS: Record<EditorHostKind, EditorHostDescriptor> = {
  rich_doc: { kind: "rich_doc", keepAliveOnPreview: true, implemented: true },
  plain_text: { kind: "plain_text", keepAliveOnPreview: true, implemented: true },
  pptx: { kind: "pptx", keepAliveOnPreview: true, implemented: true },
  sheet: { kind: "sheet", keepAliveOnPreview: true, implemented: true },
  html_canvas: { kind: "html_canvas", keepAliveOnPreview: true, implemented: true },
  preview: { kind: "preview", keepAliveOnPreview: false, implemented: true },
};

/** 返回指定宿主类型的静态描述。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-393
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorHostId | out=EditorHostDescriptorOrNull | does_not=own_decision
 */
export function getEditorHostDescriptor(kind: EditorHostKind): EditorHostDescriptor {
  return HOST_DESCRIPTORS[kind];
}

/** 列出全部已注册的编辑器宿主描述（供诊断与能力自检）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-394
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoInput | out=EditorHostDescriptorList | does_not=own_decision
 */
export function listEditorHostDescriptors(): EditorHostDescriptor[] {
  return Object.values(HOST_DESCRIPTORS);
}

/**
 * 按当前标签类型、编辑格式与路径解析目标宿主。
 * - `preview` 标签恒定路由至 `preview`（只读硬边界，BR-PRV-DATA-001）；
 * - 会话 `editFormat` 为优先真值：`bpptx` / `bxlsx` / `html_file` 直判；
 * - 其余按格式表项回退，仅草稿形态可编辑的格式（pptx）按 `draftSuffix` 判定；
 * - 未知扩展名回落 `rich_doc`（兼容历史会话与纯文本载体）。
 *
 * @GOV
 * codes:    BR-SYS-DATA-012-RB-ED-ED-EDIT-346
 * type:     RB
 * chain:    ED-EDIT, PRV-VIEW
 * rules:    BR-SYS-DATA-012
 * boundary: in=TabKindAndSessionEditFormatAndRelPath | out=EditorHostKind(richDocFallbackForUnknownExtensions) | delegate=fileFormats.getFormatSpec
 */
export function resolveEditorHostKind(
  tabKind: TabKind | undefined,
  editFormat?: EditFormat | "bpptx" | "bxlsx",
  relPath?: string | null,
): EditorHostKind {
  if (tabKind === "preview") return "preview";
  if (editFormat === "bpptx") return "pptx";
  if (editFormat === "bxlsx") return "sheet";
  if (editFormat === "html_file") return "html_canvas";
  const lower = relPath?.toLowerCase() ?? "";
  const spec = getFormatSpec(lower);
  if (spec?.host && (!spec.hostOnlyInDraftForm || (spec.draftSuffix && lower.endsWith(spec.draftSuffix)))) {
    return spec.host;
  }
  return "rich_doc";
}

/**
 * 会话是否归 `rich_doc` 宿主所有（HOST-ROUTING-01）。
 * `Editor.tsx` 只装载返回 true 的会话；切换标签时也只对这些会话做序列化回写与快照持久化，
 * 防止非富文本会话被隐藏的 TipTap 以纯文本二次装载，形成两份内容投影。
 *
 * @GOV
 * codes:    BR-SYS-DATA-012-GUARD-ED-ED-EDIT-347, BR-ED-STATE-001-GUARD-ED-ED-EDIT-347
 * type:     GUARD
 * chain:    ED-EDIT
 * rules:    BR-SYS-DATA-012, BR-ED-STATE-001
 * boundary: out=boolean（true 当该会话应由 rich_doc 宿主装载）
 */
export function isRichDocSession(
  editFormat: EditFormat | "bpptx" | "bxlsx" | undefined,
  relPath?: string | null,
): boolean {
  return resolveEditorHostKind("doc", editFormat, relPath) === "rich_doc";
}
