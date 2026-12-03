import type { EditFormat } from "../../store/edStore";
import type { TabKind } from "../../store/tabsStore";

/**
 * 多格式编辑器宿主类型（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）。
 *
 * 将 Workbench 中心区从硬编码的 `preview | Editor` 二选一解耦为按格式/能力路由的宿主槽位：
 * - `rich_doc`：富文本文档宿主（当前承载 BDocx / Markdown / 独立 HTML / 兼容 TXT）
 * - `plain_text`：纯文本/源码宿主槽位（后续 TXT 脱离 TipTap 独立演进）
 * - `pptx`：BPptx 演示文稿画布宿主槽位（原件只读走 `preview`，编辑稿走本槽位）
 * - `sheet`：BXlsx 电子表格网格宿主槽位（原件只读走 `preview`，编辑稿走本槽位）
 * - `preview`：只读预览宿主（原生 DOCX / 原生 PPTX / 原生 XLSX / PDF / 图片 / 音视频）
 */
export type EditorHostKind = "rich_doc" | "plain_text" | "pptx" | "sheet" | "html_canvas" | "preview";

export interface EditorHostDescriptor {
  kind: EditorHostKind;
  /** 是否在切至只读预览标签时保持宿主实例挂载（避免销毁撤销栈、光标与滚动锚点）。 */
  keepAliveOnPreview: boolean;
  /** 是否已接入生产 UI 宿主实现；false 表示预留槽位（BPptx / BXlsx 后续阶段接入）。 */
  implemented: boolean;
}

const HOST_DESCRIPTORS: Record<EditorHostKind, EditorHostDescriptor> = {
  rich_doc: { kind: "rich_doc", keepAliveOnPreview: true, implemented: true },
  plain_text: { kind: "plain_text", keepAliveOnPreview: true, implemented: false },
  pptx: { kind: "pptx", keepAliveOnPreview: true, implemented: true },
  sheet: { kind: "sheet", keepAliveOnPreview: true, implemented: true },
  html_canvas: { kind: "html_canvas", keepAliveOnPreview: true, implemented: true },
  preview: { kind: "preview", keepAliveOnPreview: false, implemented: true },
};

/** 返回指定宿主类型的静态描述。 */
export function getEditorHostDescriptor(kind: EditorHostKind): EditorHostDescriptor {
  return HOST_DESCRIPTORS[kind];
}

/** 列出全部已注册的编辑器宿主描述（供诊断与能力自检）。 */
export function listEditorHostDescriptors(): EditorHostDescriptor[] {
  return Object.values(HOST_DESCRIPTORS);
}

/**
 * 按当前标签类型、编辑格式与路径解析目标宿主。
 * - `preview` 标签恒定路由至 `preview`（只读硬边界，BR-PRV-DATA-001）；
 * - `doc` 标签按扩展名/编辑格式分派：当前 BDocx / Markdown / HTML / TXT 落入 `rich_doc`，
 *   同时为未来 `*.draft.pptx`（BPptx）与 `*.draft.xlsx`（BXlsx）预留精确宿主判定。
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
  if (lower.endsWith(".draft.pptx")) return "pptx";
  if (lower.endsWith(".draft.xlsx") || lower.endsWith(".xlsx")) return "sheet";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html_canvas";
  return "rich_doc";
}
