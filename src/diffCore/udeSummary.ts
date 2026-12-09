import type { UdeBatchDiffPayload } from "../store/deStore";

/**
 * @GOV
 * codes:    BR-DE-DATA-002-API-DE-DE-DIFF-025, BR-AG-DATA-008-API-DE-DE-DIFF-025
 * type:     API
 * chain:    DE-DIFF, AG-TURN
 * rules:    BR-DE-DATA-002, BR-AG-DATA-008
 * term_ref: TERM-DE-003, TERM-DE-004, TERM-AG-020
 * boundary: in=UdeBatchDiffPayload | out=StructuredUdeBatchChangeSummaryForDiffCardAndAwareness | does_not=mutate_document_or_call_ipc
 */

export type UdeOpCategory =
  | "text"
  | "format"
  | "table"
  | "object"
  | "header_footer"
  | "layout"
  | "style_sheet"
  | "review"
  | "meta";

export interface UdeOpSummaryItem {
  op: string;
  category: UdeOpCategory;
  label: string;
  target?: string;
  badges: string[];
}

export interface UdeBatchSummary {
  totalOps: number;
  isPureStyleOrDomain: boolean;
  categoryCounts: Array<{ category: UdeOpCategory; label: string; count: number }>;
  compactHeadline: string;
  compactTags: string[];
  items: UdeOpSummaryItem[];
  agentSummary: string;
}

const CATEGORY_LABEL: Record<UdeOpCategory, string> = {
  text: "正文内容",
  format: "样式排版",
  table: "表格",
  object: "图文对象",
  header_footer: "页眉页脚",
  layout: "页面版式",
  style_sheet: "样式主题",
  review: "批注修订",
  meta: "文档属性",
};

const ALIGN_LABEL: Record<string, string> = {
  left: "左对齐",
  center: "居中对齐",
  right: "右对齐",
  justify: "两端对齐",
  both: "两端对齐",
};

const SLOT_LABEL: Record<string, string> = {
  default: "默认",
  first: "首页",
  even: "偶数页",
};

const MAX_ITEMS = 50;
const MAX_TAGS = 6;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function strVal(rec: Record<string, unknown> | null, ...keys: string[]): string | undefined {
  if (!rec) return undefined;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return undefined;
}

function numVal(rec: Record<string, unknown> | null, ...keys: string[]): number | undefined {
  if (!rec) return undefined;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return undefined;
}

function extractFormatBadges(spec: Record<string, unknown> | null): string[] {
  if (!spec) return [];
  const badges: string[] = [];
  const push = (tag: string) => {
    if (tag && !badges.includes(tag)) badges.push(tag);
  };

  if (spec.bold === true) push("加粗");
  if (spec.bold === false) push("取消加粗");
  if (spec.italic === true) push("斜体");
  if (spec.underline === true) push("下划线");
  if (spec.strike === true) push("删除线");
  if (spec.superscript === true) push("上标");
  if (spec.subscript === true) push("下标");
  if (spec.clearMarks === true) push("清除格式");

  const fontFamily = strVal(spec, "fontFamily", "font", "asciiFont", "eastAsiaFont");
  if (fontFamily) push(`字体 ${fontFamily}`);
  const fontSize = spec.fontSize ?? spec.size ?? spec.sizePt;
  if (typeof fontSize === "number" && Number.isFinite(fontSize)) {
    push(`字号 ${fontSize}pt`);
  } else if (typeof fontSize === "string" && fontSize.trim()) {
    push(`字号 ${fontSize.trim()}`);
  }
  const color = strVal(spec, "color", "textColor");
  if (color) push(`字色 ${color}`);
  const highlight = strVal(spec, "highlight", "backgroundColor", "shading", "fill");
  if (highlight) push(`底纹 ${highlight}`);

  const align = strVal(spec, "alignment", "textAlign", "align");
  if (align) push(ALIGN_LABEL[align.toLowerCase()] ?? `对齐 ${align}`);

  const lineHeight = spec.lineHeight ?? spec.lineSpacing;
  if (typeof lineHeight === "number" && Number.isFinite(lineHeight)) {
    push(`行距 ${lineHeight}`);
  } else if (typeof lineHeight === "string" && lineHeight.trim()) {
    push(`行距 ${lineHeight.trim()}`);
  }
  const spaceBefore = numVal(spec, "spaceBefore", "spaceBeforePt");
  if (spaceBefore !== undefined) push(`段前 ${spaceBefore}pt`);
  const spaceAfter = numVal(spec, "spaceAfter", "spaceAfterPt");
  if (spaceAfter !== undefined) push(`段后 ${spaceAfter}pt`);
  const firstIndent = spec.indentFirstLine ?? spec.firstLineIndent ?? spec.firstLineChars;
  if (typeof firstIndent === "number" && Number.isFinite(firstIndent)) {
    push(`首行缩进 ${firstIndent}`);
  } else if (typeof firstIndent === "string" && firstIndent.trim()) {
    push(`首行缩进 ${firstIndent.trim()}`);
  }
  const styleId = strVal(spec, "styleId", "style");
  if (styleId) push(`样式 ${styleId}`);
  if (spec.pageBreakBefore === true) push("段前分页");
  if (spec.keepWithNext === true) push("与下段同页");
  if (spec.border || spec.borders) push("边框设置");
  if (spec.link || spec.href) push("超链接");
  return badges;
}

function previewHeaderFooterParagraphs(paragraphs: unknown): string {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return "";
  const parts: string[] = [];
  for (const p of paragraphs) {
    if (typeof p === "string") {
      if (p.trim()) parts.push(p.trim());
    } else if (Array.isArray(p)) {
      const joined = p
        .map((r) => {
          const rec = asRecord(r);
          return typeof rec?.text === "string" ? rec.text : "";
        })
        .join("")
        .trim();
      if (joined) parts.push(joined);
    }
    if (parts.join(" ").length >= 24) break;
  }
  const text = parts.join(" ").trim();
  if (!text) return "";
  return text.length > 24 ? `${text.slice(0, 24)}…` : text;
}

function summarizeSingleUdeOp(rawOp: unknown): UdeOpSummaryItem {
  const rec = asRecord(rawOp) ?? {};
  const op = typeof rec.op === "string" ? rec.op : "unknown";
  const blockTarget = strVal(rec, "blockId", "tableId", "targetBlockId");

  if (op === "span.format" || op === "span.annotate") {
    const patch = asRecord(rec.marks) ?? asRecord(rec.patch) ?? asRecord(rec.format) ?? asRecord(rec.attrs) ?? rec;
    const badges = extractFormatBadges(patch);
    const label = op === "span.annotate"
      ? "行内标注"
      : badges.length > 0
        ? `字符格式：${badges.slice(0, 4).join("、")}`
        : "调整字符样式";
    return { op, category: "format", label, target: blockTarget, badges };
  }

  if (op === "block.format") {
    const patch = asRecord(rec.patch) ?? asRecord(rec.format) ?? asRecord(rec.attrs) ?? rec;
    const badges = extractFormatBadges(patch);
    const label = badges.length > 0
      ? `段落格式：${badges.slice(0, 4).join("、")}`
      : "调整段落格式";
    return { op, category: "format", label, target: blockTarget, badges };
  }

  if (op === "block.convert") {
    const targetType = strVal(rec, "targetType", "toType", "nodeType") ?? "块类型";
    const level = numVal(rec, "level");
    const desc = targetType === "heading" && level ? `${level} 级标题` : targetType;
    return {
      op,
      category: "format",
      label: `转换块类型：${desc}`,
      target: blockTarget,
      badges: [`转为 ${desc}`],
    };
  }

  if (op === "block.move") {
    return { op, category: "format", label: "移动段落位置", target: blockTarget, badges: ["移动块"] };
  }

  if (
    op === "block.insert" ||
    op === "block.replace" ||
    op === "block.delete" ||
    op === "block.merge" ||
    op === "span.replace" ||
    op === "span.insert" ||
    op === "span.delete" ||
    op === "span.split_block"
  ) {
    const labelMap: Record<string, string> = {
      "block.insert": "插入内容块",
      "block.replace": "替换内容块",
      "block.delete": "删除内容块",
      "block.merge": "合并内容块",
      "span.replace": "替换行内文本",
      "span.insert": "插入行内文本",
      "span.delete": "删除行内文本",
      "span.split_block": "拆分段落",
    };
    return { op, category: "text", label: labelMap[op] ?? op, target: blockTarget, badges: [] };
  }

  if (op.startsWith("table.")) {
    if (op === "table.format") {
      const patch = asRecord(rec.patch) ?? asRecord(rec.format) ?? asRecord(rec.style) ?? rec;
      const badges = extractFormatBadges(patch);
      return {
        op,
        category: "table",
        label: badges.length > 0 ? `表格样式：${badges.slice(0, 4).join("、")}` : "调整表格样式与边框",
        target: blockTarget,
        badges: badges.length > 0 ? badges : ["表格样式"],
      };
    }
    const tableLabels: Record<string, string> = {
      "table.set_cell": "更新表格单元格",
      "table.insert_row": "表格插入行",
      "table.delete_row": "表格删除行",
      "table.insert_column": "表格插入列",
      "table.delete_column": "表格删除列",
      "table.set_header_row": "设置表格表头行",
    };
    const label = tableLabels[op] ?? `表格操作 (${op})`;
    return { op, category: "table", label, target: blockTarget, badges: [label] };
  }

  if (op === "object.insert_visual" || op === "object.update" || op === "protected.edit_slot") {
    const kind = strVal(rec, "kind", "objectKind", "visualKind") ?? "对象";
    const label = op === "object.insert_visual"
      ? `插入视觉对象（${kind}）`
      : op === "object.update"
        ? `更新对象属性（${kind}）`
        : "更新受保护槽位";
    return { op, category: "object", label, target: blockTarget, badges: [label] };
  }

  if (op === "headerFooter.set" || op === "headerFooter.mutate") {
    const kind = rec.kind === "footer" ? "页脚" : "页眉";
    const sectionIndex = numVal(rec, "sectionIndex") ?? 0;
    const slotKey = strVal(rec, "slot") ?? "default";
    const slotLabel = SLOT_LABEL[slotKey] ?? slotKey;
    const preview = previewHeaderFooterParagraphs(rec.paragraphs);
    const borderRule = strVal(rec, "borderRule");
    const target = `第 ${sectionIndex + 1} 节·${slotLabel}${kind}`;
    const badges = [`${kind}(${slotLabel})`];
    if (borderRule) badges.push(borderRule === "bottom" ? "底边框" : "顶边框");
    const label = preview
      ? `设置${target}：「${preview}」`
      : `设置${target}`;
    return { op, category: "header_footer", label, target, badges };
  }

  if (op === "section.update" || op === "section.insert" || op === "section.delete") {
    const sectionIndex = numVal(rec, "sectionIndex", "atIndex") ?? 0;
    const patch = asRecord(rec.patch) ?? asRecord(rec.spec);
    const badges: string[] = [];
    const orientation = strVal(patch, "orientation");
    if (orientation) badges.push(orientation === "landscape" ? "横向页面" : "纵向页面");
    const paper = strVal(patch, "paperSize", "paper");
    if (paper) badges.push(`纸张 ${paper}`);
    if (patch?.margins) badges.push("调整页边距");
    if (patch?.columns) badges.push("分栏设置");
    if (patch?.differentFirstPage !== undefined) badges.push("首页不同");
    if (patch?.differentOddAndEven !== undefined) badges.push("奇偶页不同");
    const verb = op === "section.insert" ? "新增分节" : op === "section.delete" ? "删除分节" : "页面设置";
    const target = `第 ${sectionIndex + 1} 节`;
    return {
      op,
      category: "layout",
      label: badges.length > 0 ? `${target}${verb}：${badges.join("、")}` : `${target}${verb}`,
      target,
      badges: badges.length > 0 ? badges : [verb],
    };
  }

  if (op === "style.upsert" || op === "style.delete" || op === "theme.update") {
    if (op === "theme.update") {
      return { op, category: "style_sheet", label: "更新文档主题配色与字体", badges: ["文档主题"] };
    }
    const styleId = strVal(rec, "styleId") ?? "未命名样式";
    const def = asRecord(rec.definition);
    const badges = extractFormatBadges(def);
    const verb = op === "style.delete" ? "删除样式" : "更新样式";
    return {
      op,
      category: "style_sheet",
      label: badges.length > 0 ? `${verb}「${styleId}」：${badges.slice(0, 4).join("、")}` : `${verb}「${styleId}」`,
      target: styleId,
      badges: [`样式 ${styleId}`, ...badges.slice(0, 2)],
    };
  }

  if (op === "numbering.upsert" || op === "numbering.delete") {
    const numId = strVal(rec, "numId") ?? "";
    const label = op === "numbering.delete" ? `删除编号定义 ${numId}`.trim() : `更新多级编号 ${numId}`.trim();
    return { op, category: "style_sheet", label, badges: ["多级编号"] };
  }

  if (op.startsWith("note.") || op.startsWith("bookmark.")) {
    const kind = rec.kind === "endnote" ? "尾注" : op.startsWith("bookmark.") ? "书签" : "脚注";
    const verb = op.endsWith(".delete") ? "删除" : op.endsWith(".update_config") ? "配置" : "更新";
    return { op, category: "review", label: `${verb}${kind}`, badges: [`${verb}${kind}`] };
  }

  if (op.startsWith("comment.") || op === "revision.decide") {
    const label = op === "revision.decide"
      ? (rec.decision === "reject" ? "拒绝修订" : "接受修订")
      : op === "comment.create"
        ? "新增批注"
        : op === "comment.reply"
          ? "回复批注"
          : op === "comment.resolve"
            ? "解决批注"
            : "删除批注";
    return { op, category: "review", label, badges: [label] };
  }

  if (op === "watermark.set" || op === "watermark.clear") {
    const spec = asRecord(rec.spec);
    const text = strVal(spec, "text");
    const label = op === "watermark.clear"
      ? "清除水印"
      : text
        ? `设置水印：「${text}」`
        : "设置水印";
    return { op, category: "layout", label, badges: [op === "watermark.clear" ? "清除水印" : "水印"] };
  }

  if (op === "toc.refresh") {
    return { op, category: "layout", label: "刷新目录", target: blockTarget, badges: ["刷新目录"] };
  }

  if (op === "meta.update" || op === "asset.register" || op === "asset.gc") {
    const label = op === "meta.update"
      ? "更新文档元数据"
      : op === "asset.register"
        ? "注册媒体资源"
        : "清理未用媒体资源";
    return { op, category: "meta", label, badges: [label] };
  }

  return { op, category: "format", label: `复合操作（${op}）`, target: blockTarget, badges: [op] };
}

/**
 * 将 `ude_batch` 载荷聚合为人类与 Agent 均可直接消费的结构化变更摘要（DIFF-P1-14 / 契约三 §2）。
 * 彻底解决纯样式、页眉页脚、页面设置等修改时 `beforeSummary === afterSummary` 不可辨识的问题。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-018
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=UdeBatchPayload | out=UdeBatchSummary | does_not=own_decision
 */
export function summarizeUdeBatch(payload: UdeBatchDiffPayload): UdeBatchSummary {
  const ops = Array.isArray(payload.operations) ? payload.operations : [];
  const totalOps = ops.length;
  const counts = new Map<UdeOpCategory, number>();
  const items: UdeOpSummaryItem[] = [];
  const tagsByCategory = new Map<UdeOpCategory, string[]>();

  for (let i = 0; i < ops.length; i += 1) {
    const item = summarizeSingleUdeOp(ops[i]);
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    if (items.length < MAX_ITEMS) items.push(item);
    let bucket = tagsByCategory.get(item.category);
    if (!bucket) {
      bucket = [];
      tagsByCategory.set(item.category, bucket);
    }
    for (const badge of item.badges) {
      if (!bucket.includes(badge)) bucket.push(badge);
    }
  }

  const categoryCounts = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => ({
      category,
      label: CATEGORY_LABEL[category],
      count,
    }));

  const isPureStyleOrDomain = totalOps > 0 && !counts.has("text");
  const breakdown = categoryCounts.slice(0, 4).map((c) => `${c.label} ×${c.count}`).join(" · ");
  const prefix = isPureStyleOrDomain ? "样式与版式修改" : "复合修改";
  const compactHeadline = totalOps > 0
    ? `${prefix}（${totalOps} 项）${breakdown ? `：${breakdown}` : ""}`
    : "UDE 复合修改";
  // 按类别轮询抽取紧凑标签，防止单一格式类占满 6 格而挤掉页眉页脚/页面版式等跨类标签。
  const compactTags: string[] = [];
  const orderedBuckets = categoryCounts
    .map((c) => tagsByCategory.get(c.category) ?? [])
    .filter((b) => b.length > 0);
  for (let depth = 0; compactTags.length < MAX_TAGS; depth += 1) {
    let added = false;
    for (const bucket of orderedBuckets) {
      if (depth < bucket.length) {
        const tag = bucket[depth];
        if (!compactTags.includes(tag)) {
          compactTags.push(tag);
          if (compactTags.length >= MAX_TAGS) break;
        }
        added = true;
      }
    }
    if (!added) break;
  }

  const detailSample = items
    .filter((it) => it.category !== "text")
    .slice(0, 3)
    .map((it) => it.label)
    .join("；");
  const agentSummaryRaw = detailSample
    ? `${compactHeadline}（${detailSample}）`
    : compactHeadline;
  const agentSummary = agentSummaryRaw.length > 120
    ? `${agentSummaryRaw.slice(0, 120)}…`
    : agentSummaryRaw;

  return {
    totalOps,
    isPureStyleOrDomain,
    categoryCounts,
    compactHeadline,
    compactTags,
    items,
    agentSummary,
  };
}
