import type { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-315
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * term_ref: TERM-ED-015
 * boundary: in=TipTapEditorSelectionAndCaptionPreset | out=InsertedCaptionRenumberedSequenceOrCrossRefLink | does_not=delete_selected_media_or_write_disk
 */
export type CaptionKind = "figure" | "table" | "equation" | "figureEn" | "tableEn";

export interface CaptionPreset {
  kind: CaptionKind;
  label: string;
  shortTag: string;
  placeholder: string;
  positionHint: string;
  defaultPosition: "above" | "below";
  separator: string;
}

export const CAPTION_PRESETS: Record<CaptionKind, CaptionPreset> = {
  figure: {
    kind: "figure",
    label: "图",
    shortTag: "图",
    placeholder: "在此输入图片说明",
    positionHint: "对象下方",
    defaultPosition: "below",
    separator: "：",
  },
  table: {
    kind: "table",
    label: "表",
    shortTag: "表",
    placeholder: "在此输入表格说明",
    positionHint: "表格上方",
    defaultPosition: "above",
    separator: "：",
  },
  equation: {
    kind: "equation",
    label: "公式",
    shortTag: "式",
    placeholder: "在此输入公式说明",
    positionHint: "公式下方",
    defaultPosition: "below",
    separator: "：",
  },
  figureEn: {
    kind: "figureEn",
    label: "Figure",
    shortTag: "Fig",
    placeholder: "Enter figure caption",
    positionHint: "Below object",
    defaultPosition: "below",
    separator: ": ",
  },
  tableEn: {
    kind: "tableEn",
    label: "Table",
    shortTag: "Tbl",
    placeholder: "Enter table caption",
    positionHint: "Above table",
    defaultPosition: "above",
    separator: ": ",
  },
};

export interface CaptionEntry {
  pos: number;
  kind: CaptionKind;
  label: string;
  numberText: string;
  description: string;
  fullText: string;
  refKey: string;
}

const CAPTION_LINE_RE = /^(图|表|公式|Figure|Table)\s*(\d+(?:[-.]\d+)?)([：:.\s]*)(.*)$/i;

function matchCaptionKind(rawLabel: string): CaptionKind {
  const lower = rawLabel.toLowerCase();
  if (rawLabel === "图") return "figure";
  if (rawLabel === "表") return "table";
  if (rawLabel === "公式") return "equation";
  if (lower === "figure") return "figureEn";
  return "tableEn";
}

function canonicalLabel(kind: CaptionKind): string {
  return CAPTION_PRESETS[kind].label;
}

/**
 * 扫描文档中的全部题注段落（按文档先后顺序返回）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-QUERY-ED-ED-EDIT-446
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditor | out=CaptionEntryList | does_not=own_decision
 */
export function scanDocumentCaptions(editor: Editor): CaptionEntry[] {
  const entries: CaptionEntry[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    const text = node.textContent.trim();
    if (!text) return false;
    const m = text.match(CAPTION_LINE_RE);
    if (!m) return false;
    const kind = matchCaptionKind(m[1]);
    const label = canonicalLabel(kind);
    const numberText = m[2];
    const description = (m[4] ?? "").trim();
    const refKey = `${label} ${numberText}`;
    entries.push({
      pos,
      kind,
      label,
      numberText,
      description,
      fullText: text,
      refKey,
    });
    return false;
  });
  return entries;
}

/**
 * 计算题注的安全插入位置：
 * - 表题注（table / tableEn）：若光标在表格内或选中表格，插到表格正上方；
 * - 图/公式题注：若选中图片/图表/形状/公式等对象（NodeSelection），插到该对象所在块的正下方，绝不覆盖对象；
 * - 普通正文光标：若当前段非空，插到当前段落正下方；空段则直接插在当前段。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-QUERY-ED-ED-EDIT-447
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditorAndCaptionKind | out=CaptionInsertPosition | does_not=own_decision
 */
export function resolveCaptionInsertPos(
  editor: Editor,
  kind: CaptionKind,
): { insertPos: number; replaceEmptyPara: boolean } {
  const { selection, doc } = editor.state;
  const { $from } = selection;
  const isTableCaption = kind === "table" || kind === "tableEn";

  if (isTableCaption) {
    if (selection instanceof NodeSelection && selection.node.type.name === "table") {
      return { insertPos: selection.from, replaceEmptyPara: false };
    }
    for (let d = $from.depth; d >= 1; d -= 1) {
      if ($from.node(d).type.name === "table") {
        return { insertPos: $from.before(d), replaceEmptyPara: false };
      }
    }
  }

  if (selection instanceof NodeSelection) {
    if ($from.depth === 0) {
      return { insertPos: Math.min(doc.content.size, selection.to), replaceEmptyPara: false };
    }
    return { insertPos: Math.min(doc.content.size, $from.after(1)), replaceEmptyPara: false };
  }

  // 光标在表格内插图题注时，放到表格下方，避免塞进单元格
  for (let d = $from.depth; d >= 1; d -= 1) {
    if ($from.node(d).type.name === "table") {
      return { insertPos: Math.min(doc.content.size, $from.after(d)), replaceEmptyPara: false };
    }
  }

  if ($from.depth >= 1) {
    const parent = $from.parent;
    if (parent.type.name === "paragraph" && parent.content.size === 0 && $from.depth === 1) {
      return { insertPos: $from.before(1), replaceEmptyPara: true };
    }
    return { insertPos: Math.min(doc.content.size, $from.after(1)), replaceEmptyPara: false };
  }

  return { insertPos: doc.content.size, replaceEmptyPara: false };
}

/**
 * 按文档先后顺序自动重排全部题注编号（支持可选包含章号，如「图 1-1」）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-EFFECT-ED-ED-EDIT-484
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditorAndChapterFlag | out=RenumberedCaptions | effect=memory | does_not=own_db_truth
 */
export function renumberCaptions(
  editor: Editor,
  includeChapter = false,
): { updatedCount: number; entries: CaptionEntry[] } {
  const { doc } = editor.state;
  const counters = new Map<CaptionKind, number>();
  let chapterNum = 0;

  const edits: Array<{ from: number; to: number; replacement: string; marks: readonly import("@tiptap/pm/model").Mark[] }> = [];

  doc.descendants((node, pos) => {
    if (node.type.name === "heading" && Number(node.attrs?.level ?? 0) === 1) {
      chapterNum += 1;
      if (includeChapter) {
        counters.clear();
      }
      return false;
    }
    if (node.type.name !== "paragraph") return true;
    const raw = node.textContent;
    const leadWs = raw.length - raw.trimStart().length;
    const trimmed = raw.trimStart();
    const m = trimmed.match(CAPTION_LINE_RE);
    if (!m) return false;

    const kind = matchCaptionKind(m[1]);
    const label = canonicalLabel(kind);
    const nextSeq = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, nextSeq);

    const expectedNum = includeChapter && chapterNum > 0 ? `${chapterNum}-${nextSeq}` : String(nextSeq);
    const oldPrefixLen = m[1].length + (trimmed.slice(m[1].length).match(/^\s*/)?.[0].length ?? 0) + m[2].length;
    const expectedPrefix = `${label} ${expectedNum}`;
    const actualPrefix = trimmed.slice(0, oldPrefixLen);

    if (actualPrefix !== expectedPrefix) {
      const textStart = pos + 1 + leadWs;
      const firstChild = node.firstChild;
      const marks = firstChild?.marks ?? [];
      edits.push({
        from: textStart,
        to: textStart + oldPrefixLen,
        replacement: expectedPrefix,
        marks,
      });
    }
    return false;
  });

  if (edits.length > 0) {
    const tr = editor.state.tr;
    // 从后往前替换，避免位置偏移
    for (let i = edits.length - 1; i >= 0; i -= 1) {
      const e = edits[i];
      tr.replaceWith(e.from, e.to, editor.state.schema.text(e.replacement, e.marks));
    }
    editor.view.dispatch(tr);
  }

  return {
    updatedCount: edits.length,
    entries: scanDocumentCaptions(editor),
  };
}

/**
 * 智能插入自动编号题注：
 * 1. 自动识别选中图片/图表/表格位置（图在下、表在上，不覆盖选中对象）；
 * 2. 插入后立即按文档先后顺序重排全篇同类编号；
 * 3. 自动选中占位说明文字，方便用户直接覆盖输入。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-EFFECT-ED-ED-EDIT-485
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditorAndCaptionKind | out=InsertedCaption | effect=memory | does_not=own_db_truth
 */
export function insertSmartCaption(
  editor: Editor,
  kind: CaptionKind,
  opts?: { includeChapter?: boolean },
): CaptionEntry | null {
  const preset = CAPTION_PRESETS[kind];
  const { schema } = editor.state;
  const paraType = schema.nodes.paragraph;
  if (!paraType) return null;

  const { insertPos, replaceEmptyPara } = resolveCaptionInsertPos(editor, kind);
  const textStyleMark = schema.marks.textStyle
    ? schema.marks.textStyle.create({ fontSize: "10.5pt", color: "#475569" })
    : null;
  const prefixText = `${preset.label} 0${preset.separator}`;
  const fullText = `${prefixText}${preset.placeholder}`;
  const textNode = schema.text(fullText, textStyleMark ? [textStyleMark] : []);
  const paraAttrs = paraType.spec.attrs && "textAlign" in paraType.spec.attrs
    ? { textAlign: "center" }
    : {};
  const captionNode = paraType.create(paraAttrs, textNode);

  const tr = editor.state.tr;
  if (replaceEmptyPara) {
    const existing = editor.state.doc.nodeAt(insertPos);
    if (existing) {
      tr.replaceWith(insertPos, insertPos + existing.nodeSize, captionNode);
    } else {
      tr.insert(insertPos, captionNode);
    }
  } else {
    tr.insert(insertPos, captionNode);
  }
  editor.view.dispatch(tr);

  // 按文档先后顺序自动重排编号
  const { entries } = renumberCaptions(editor, Boolean(opts?.includeChapter));

  // 找到刚插入位置的题注并选中占位描述文字，方便直接打字覆盖
  const inserted = entries.find((e) => Math.abs(e.pos - insertPos) <= 2)
    ?? entries.filter((e) => e.kind === kind).slice(-1)[0]
    ?? null;

  if (inserted) {
    const node = editor.state.doc.nodeAt(inserted.pos);
    if (node) {
      const descIdx = node.textContent.indexOf(preset.placeholder);
      if (descIdx >= 0) {
        const from = inserted.pos + 1 + descIdx;
        const to = from + preset.placeholder.length;
        try {
          const selTr = editor.state.tr
            .setSelection(TextSelection.create(editor.state.doc, from, to))
            .scrollIntoView();
          editor.view.dispatch(selTr);
          editor.view.focus();
        } catch {
          editor.commands.focus();
        }
      }
    }
  }

  return inserted;
}

/**
 * 在当前光标处插入指向指定题注的交叉引用（带内部锚点 #caption:...，点击可直接跳转）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-EFFECT-ED-ED-EDIT-486
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditorAndCaptionEntry | out=InsertedCaptionCrossRef | effect=memory | does_not=own_db_truth
 */
export function insertCaptionCrossRef(
  editor: Editor,
  entry: CaptionEntry,
  mode: "labelOnly" | "full" = "labelOnly",
): void {
  const displayText = mode === "full" ? entry.fullText : entry.refKey;
  const href = `#caption:${encodeURIComponent(entry.refKey)}`;
  const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
  if (editor.schema.marks.link) {
    marks.push({ type: "link", attrs: { href } });
  }
  editor.chain().focus().insertContent({
    type: "text",
    text: displayText,
    ...(marks.length > 0 ? { marks } : {}),
  }).run();
}

/**
 * 跳转并选中文档中对应的题注段落。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-016-EFFECT-ED-ED-EDIT-487
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-016
 * boundary: in=ActiveEditorAndRefKey | out=CaptionJumped | effect=memory | does_not=own_db_truth
 */
export function jumpToCaptionRefKey(editor: Editor, refKey: string): boolean {
  const normalized = refKey.trim().toLowerCase();
  const entries = scanDocumentCaptions(editor);
  const hit = entries.find((e) => e.refKey.toLowerCase() === normalized)
    ?? entries.find((e) => e.fullText.toLowerCase().startsWith(normalized));
  if (!hit) return false;
  try {
    const pos = Math.min(editor.state.doc.content.size, hit.pos + 1);
    const tr = editor.state.tr
      .setSelection(TextSelection.create(editor.state.doc, pos))
      .scrollIntoView();
    editor.view.dispatch(tr);
    editor.view.focus();
    return true;
  } catch {
    return false;
  }
}
