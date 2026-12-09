import type { JSONContent } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { allocateUniqueParaBlockId } from "../docxEngine/blockAnchors";
import { buildCharIndexMap } from "./charIndexMap";
import { createHeadlessEditorState } from "./schema";
import { findBlockById } from "./spanOps";
import type {
  HeaderFooterSlotKind,
  InlineRunSpec,
  UdeBodyOperation,
  UdeDiagnosticError,
  UdeDiffHighlight,
  UdeSectionSpec,
  UdeSideDomainOperation,
  UdeSideState,
} from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-139, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-139
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-CORE-STATE-001
 * boundary: in=EditorStateSideStateAndDomainOp | out=UpdatedBodyAndSideStateOrDiagnosticError | does_not=write_disk_or_mount_dom
 */

export function cloneSideState(side: UdeSideState): UdeSideState {
  return JSON.parse(JSON.stringify(side)) as UdeSideState;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-072
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SectionIndex | out=UdeSectionSpec | does_not=own_decision
 */
export function createDefaultSection(sectionIndex = 0): UdeSectionSpec {
  return {
    sectionIndex,
    breakType: "nextPage",
    paperSize: "A4",
    widthTwips: 11906,
    heightTwips: 16838,
    orientation: "portrait",
    marginsTwips: { top: 1440, right: 1800, bottom: 1440, left: 1800, header: 851, footer: 992, gutter: 0 },
    columns: 1,
    textDirection: "lrTb",
    pageBorders: null,
    lineNumbers: null,
    pageNumberStart: null,
    pageNumberFormat: "decimal",
    differentFirstPage: false,
    differentOddEven: false,
  };
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-090
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PartialUdeSideState | out=UdeSideState | does_not=own_decision
 */
export function createDefaultSideState(partial?: Partial<UdeSideState>): UdeSideState {
  const base: UdeSideState = {
    sections: [createDefaultSection(0)],
    headersFooters: {},
    styles: {},
    theme: { colorScheme: {} },
    numbering: {},
    notes: {
      footnotes: {},
      endnotes: {},
      footnoteConfig: { numberFormat: "decimal", position: "pageBottom", restartRule: "continuous", startNumber: 1 },
      endnoteConfig: { numberFormat: "lowerRoman", position: "docEnd", restartRule: "continuous", startNumber: 1 },
      bookmarks: {},
    },
    review: {
      comments: {},
      revisions: {},
    },
    watermarks: {},
    meta: { custom: {} },
    assets: {},
  };
  if (!partial) return base;
  return cloneSideState({
    ...base,
    ...partial,
    sections: partial.sections?.length ? partial.sections : base.sections,
    notes: partial.notes ? { ...base.notes, ...partial.notes } : base.notes,
    review: partial.review ? { ...base.review, ...partial.review } : base.review,
    theme: partial.theme ? { ...base.theme, ...partial.theme } : base.theme,
    meta: partial.meta ? { ...base.meta, ...partial.meta, custom: { ...(partial.meta.custom ?? {}) } } : base.meta,
  });
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-408
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HeaderFooterPartRef | out=HeaderFooterUri | does_not=own_decision
 */
export function headerFooterUri(
  kind: "header" | "footer",
  sectionIndex: number,
  slot: HeaderFooterSlotKind,
): string {
  return `${kind}:${sectionIndex}:${slot}`;
}

function buildInlineMarksFromRunFormat(format: InlineRunSpec["format"] | Record<string, unknown> | undefined): Array<{ type: string; attrs?: Record<string, unknown> }> {
  if (!format || typeof format !== "object") return [];
  const f = format as Record<string, unknown>;
  const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
  if (f.bold === true) marks.push({ type: "bold" });
  if (f.italic === true) marks.push({ type: "italic" });
  if (f.underline === true) marks.push({ type: "underline" });
  if (f.strike === true) marks.push({ type: "strike" });
  const tsAttrs: Record<string, unknown> = {};
  if (typeof f.color === "string" && f.color.trim()) tsAttrs.color = f.color.trim();
  if (typeof f.fontSize === "string" && f.fontSize.trim()) tsAttrs.fontSize = f.fontSize.trim();
  else if (typeof f.fontSizePt === "number" && Number.isFinite(f.fontSizePt)) tsAttrs.fontSize = `${f.fontSizePt}pt`;
  if (typeof f.fontFamily === "string" && f.fontFamily.trim()) tsAttrs.fontFamily = f.fontFamily.trim();
  if (Object.keys(tsAttrs).length > 0) marks.push({ type: "textStyle", attrs: tsAttrs });
  return marks;
}

function buildMiniPmDocFromParagraphs(
  paragraphs: Array<string | InlineRunSpec[] | Record<string, unknown>>,
  prefix: string,
): JSONContent {
  const used = new Set<string>();
  const list = paragraphs.length ? paragraphs : [""];
  return {
    type: "doc",
    content: list.map((p, idx) => {
      const blockId = allocateUniqueParaBlockId(`${prefix}_p_${idx}`, used);
      if (typeof p === "string") {
        return {
          type: "paragraph",
          attrs: { blockId },
          ...(p ? { content: [{ type: "text", text: p }] } : {}),
        };
      }
      if (Array.isArray(p)) {
        const inline = p
          .filter((r) => typeof r?.text === "string" && r.text.length > 0)
          .map((r) => {
            const marks = buildInlineMarksFromRunFormat(r.format);
            return { type: "text", text: r.text, ...(marks.length ? { marks } : {}) };
          });
        return {
          type: "paragraph",
          attrs: { blockId },
          ...(inline.length ? { content: inline } : {}),
        };
      }
      // 兼容模型传入富文本段落对象 { text, align?, bold?, italic?, color?, fontSize?, runs? }
      const obj = p as Record<string, unknown>;
      const align = typeof obj.align === "string"
        ? obj.align
        : typeof obj.textAlign === "string"
          ? obj.textAlign
          : undefined;
      const attrs: Record<string, unknown> = { blockId, ...(align ? { textAlign: align } : {}) };
      if (Array.isArray(obj.runs)) {
        const inline = (obj.runs as InlineRunSpec[])
          .filter((r) => typeof r?.text === "string" && r.text.length > 0)
          .map((r) => {
            const marks = buildInlineMarksFromRunFormat(r.format ?? (r as unknown as Record<string, unknown>));
            return { type: "text", text: r.text, ...(marks.length ? { marks } : {}) };
          });
        return { type: "paragraph", attrs, ...(inline.length ? { content: inline } : {}) };
      }
      const text = typeof obj.text === "string" ? obj.text : "";
      const marks = buildInlineMarksFromRunFormat((obj.format as Record<string, unknown> | undefined) ?? obj);
      return {
        type: "paragraph",
        attrs,
        ...(text ? { content: [{ type: "text", text, ...(marks.length ? { marks } : {}) }] } : {}),
      };
    }),
  };
}

export type BodyBatchRunner = (
  editorState: EditorState,
  operations: readonly UdeBodyOperation[],
) =>
  | { ok: true; nextEditorState: EditorState; affectedBlockIds: string[]; highlights: UdeDiffHighlight[] }
  | { ok: false; error: UdeDiagnosticError };

export type SideDomainApplyResult =
  | {
      ok: true;
      nextEditorState: EditorState;
      nextSideState: UdeSideState;
      affectedBlockIds: string[];
      affectedDomains: string[];
      highlight: UdeDiffHighlight;
    }
  | { ok: false; error: UdeDiagnosticError };

function removeNoteRefsFromBody(editorState: EditorState, kind: "footnote" | "endnote", noteId: string): {
  nextEditorState: EditorState;
  affectedBlockIds: string[];
} {
  const positions: Array<{ from: number; to: number; blockId: string | null }> = [];
  editorState.doc.descendants((node, pos) => {
    if (node.type.name === "noteRef" && node.attrs?.kind === kind && String(node.attrs?.id) === noteId) {
      const resolved = editorState.doc.resolve(pos);
      let ownerBlockId: string | null = null;
      for (let d = resolved.depth; d >= 0; d -= 1) {
        const bid = resolved.node(d).attrs?.blockId;
        if (typeof bid === "string" && bid) {
          ownerBlockId = bid;
          break;
        }
      }
      positions.push({ from: pos, to: pos + node.nodeSize, blockId: ownerBlockId });
    }
    return true;
  });
  if (!positions.length) return { nextEditorState: editorState, affectedBlockIds: [] };
  const tr = editorState.tr;
  const affected = new Set<string>();
  for (const item of positions.sort((a, b) => b.from - a.from)) {
    tr.delete(item.from, item.to);
    if (item.blockId) affected.add(item.blockId);
  }
  return { nextEditorState: editorState.apply(tr), affectedBlockIds: [...affected] };
}

function removeCommentIdFromBody(editorState: EditorState, commentId: string): {
  nextEditorState: EditorState;
  affectedBlockIds: string[];
} {
  const hlType = editorState.schema.marks.highlight;
  if (!hlType) return { nextEditorState: editorState, affectedBlockIds: [] };
  const tr = editorState.tr;
  const affected = new Set<string>();
  let changed = false;

  editorState.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const hl = hlType.isInSet(node.marks);
    const rawIds = typeof hl?.attrs?.commentIds === "string" ? hl.attrs.commentIds : "";
    if (!rawIds) return false;
    const ids = rawIds.split(",").map((s) => s.trim()).filter(Boolean);
    if (!ids.includes(commentId)) return false;
    const nextIds = ids.filter((id) => id !== commentId);
    const color = hl?.attrs?.color ?? null;
    tr.removeMark(pos, pos + node.nodeSize, hlType);
    if (nextIds.length > 0 || color) {
      tr.addMark(pos, pos + node.nodeSize, hlType.create({ color, commentIds: nextIds.length ? nextIds.join(",") : null }));
    }
    changed = true;
    const resolved = editorState.doc.resolve(pos);
    for (let d = resolved.depth; d >= 0; d -= 1) {
      const bid = resolved.node(d).attrs?.blockId;
      if (typeof bid === "string" && bid) {
        affected.add(bid);
        break;
      }
    }
    return false;
  });

  return {
    nextEditorState: changed ? editorState.apply(tr) : editorState,
    affectedBlockIds: [...affected],
  };
}

/**
 * 执行单条 D1–D8 非内容域原子算子（支持 Mini-PM 页眉页脚/注脚编辑，以及正文-非正文联动事务）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-526
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=SessionAndSideDomainOp | out=SideDomainOpApplied | effect=memory | does_not=own_db_truth
 */
export function applySingleSideDomainOperation(
  editorState: EditorState,
  sideState: UdeSideState,
  op: UdeSideDomainOperation,
  bodyRunner: BodyBatchRunner,
): SideDomainApplyResult {
  const nextSide = cloneSideState(sideState);
  let nextEditor = editorState;
  const affectedBlocks: string[] = [];

  // --- D1: Sections & Page Layout ---
  if (op.op === "section.update") {
    const sec = nextSide.sections[op.sectionIndex];
    if (!sec) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: `section:${op.sectionIndex}`,
          message: `未找到节 section:${op.sectionIndex}`,
          reason: "section_not_found",
          validRange: `0..${Math.max(0, nextSide.sections.length - 1)}`,
        },
      };
    }
    nextSide.sections[op.sectionIndex] = {
      ...sec,
      ...op.patch,
      marginsTwips: op.patch.marginsTwips ? { ...sec.marginsTwips, ...op.patch.marginsTwips } : sec.marginsTwips,
      sectionIndex: op.sectionIndex,
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [`section:${op.sectionIndex}`],
      highlight: { blockId: `section:${op.sectionIndex}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "section.insert") {
    if (op.atIndex < 0 || op.atIndex > nextSide.sections.length) {
      return {
        ok: false,
        error: {
          code: "OFFSET_OUT_OF_RANGE",
          targetId: `section:${op.atIndex}`,
          message: `分节插入索引 ${op.atIndex} 越界`,
          reason: "section_index_out_of_range",
          validRange: `0..${nextSide.sections.length}`,
        },
      };
    }
    const created: UdeSectionSpec = { ...createDefaultSection(op.atIndex), ...(op.spec ?? {}), sectionIndex: op.atIndex };
    nextSide.sections.splice(op.atIndex, 0, created);
    nextSide.sections.forEach((s, idx) => { s.sectionIndex = idx; });
    if (op.afterBlockId) {
      const loc = findBlockById(nextEditor.doc, op.afterBlockId);
      if (!loc) {
        return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.afterBlockId, message: `未找到分节锚点块 ${op.afterBlockId}`, reason: "section_anchor_not_found" } };
      }
      const tr = nextEditor.tr.setNodeMarkup(loc.pos, undefined, {
        ...(loc.node.attrs ?? {}),
        layoutSectionEnd: `section-${Math.max(0, op.atIndex - 1)}`,
      });
      nextEditor = nextEditor.apply(tr);
      affectedBlocks.push(op.afterBlockId);
    }
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [`section:${op.atIndex}`],
      highlight: { blockId: `section:${op.atIndex}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "section.delete") {
    if (nextSide.sections.length <= 1 || op.sectionIndex < 0 || op.sectionIndex >= nextSide.sections.length) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: `section:${op.sectionIndex}`,
          message: `无法删除节 section:${op.sectionIndex}（文档至少保留 1 节）`,
          reason: "section_delete_invalid",
          validRange: nextSide.sections.length > 1 ? `0..${nextSide.sections.length - 1}` : "min_1_section",
        },
      };
    }
    nextSide.sections.splice(op.sectionIndex, 1);
    nextSide.sections.forEach((s, idx) => { s.sectionIndex = idx; });
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`section:${op.sectionIndex}`],
      highlight: { blockId: `section:${op.sectionIndex}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  // --- D2: Headers & Footers (Mini-PM!) ---
  if (op.op === "headerFooter.set") {
    const uri = headerFooterUri(op.kind, op.sectionIndex, op.slot);
    const existing = nextSide.headersFooters[uri];
    const nextDoc = op.paragraphs !== undefined
      ? buildMiniPmDocFromParagraphs(op.paragraphs, uri.replace(/:/g, "_"))
      : (existing?.doc ?? buildMiniPmDocFromParagraphs([""], uri.replace(/:/g, "_")));
    nextSide.headersFooters[uri] = {
      uri,
      kind: op.kind,
      sectionIndex: op.sectionIndex,
      slot: op.slot,
      linkToPrevious: op.linkToPrevious ?? existing?.linkToPrevious ?? false,
      borderRule: op.borderRule !== undefined ? op.borderRule : (existing?.borderRule ?? null),
      doc: nextDoc,
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [uri],
      highlight: { blockId: uri, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "headerFooter.mutate") {
    const uri = headerFooterUri(op.kind, op.sectionIndex, op.slot);
    const existing = nextSide.headersFooters[uri];
    if (!existing) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: uri,
          message: `未找到页眉/页脚部件 ${uri}`,
          reason: "header_footer_not_found",
          availableValues: Object.keys(nextSide.headersFooters),
        },
      };
    }
    const miniState = createHeadlessEditorState(existing.doc, editorState.schema);
    const ran = bodyRunner(miniState, op.operations);
    if (!ran.ok) return ran;
    nextSide.headersFooters[uri] = {
      ...existing,
      doc: ran.nextEditorState.doc.toJSON() as JSONContent,
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [uri],
      highlight: {
        blockId: uri,
        op: op.op,
        beforeText: miniState.doc.textContent,
        afterText: ran.nextEditorState.doc.textContent,
      },
    };
  }

  // --- D3: Styles & Theme ---
  if (op.op === "style.upsert") {
    const prev = nextSide.styles[op.styleId];
    // FULL-STRESS-03: 兼容 definition 扁平传参（如 { fontFamily, colorHex, bold }）与嵌套 { run, paragraph } 两种形态
    const rawDef = (op.definition ?? {}) as unknown as Record<string, unknown>;
    const flatRun: Record<string, unknown> = {};
    if (typeof rawDef.fontFamily === "string") flatRun.fontFamily = rawDef.fontFamily;
    if (typeof rawDef.fontSizePt === "number") flatRun.fontSizePt = rawDef.fontSizePt;
    if (typeof rawDef.colorHex === "string") flatRun.colorHex = rawDef.colorHex;
    else if (typeof rawDef.color === "string") flatRun.colorHex = rawDef.color;
    if (typeof rawDef.bold === "boolean") flatRun.bold = rawDef.bold;
    if (typeof rawDef.italic === "boolean") flatRun.italic = rawDef.italic;
    const flatPara: Record<string, unknown> = {};
    if (typeof rawDef.lineHeight === "number") flatPara.lineHeight = rawDef.lineHeight;
    if (typeof rawDef.spaceBeforePt === "number") flatPara.spaceBeforePt = rawDef.spaceBeforePt;
    if (typeof rawDef.spaceAfterPt === "number") flatPara.spaceAfterPt = rawDef.spaceAfterPt;
    if (typeof rawDef.align === "string") flatPara.textAlign = rawDef.align;

    nextSide.styles[op.styleId] = {
      styleId: op.styleId,
      name: op.definition.name ?? prev?.name ?? op.styleId,
      kind: op.definition.kind ?? prev?.kind ?? "paragraph",
      basedOn: op.definition.basedOn !== undefined ? op.definition.basedOn : (prev?.basedOn ?? null),
      nextStyleId: op.definition.nextStyleId !== undefined ? op.definition.nextStyleId : (prev?.nextStyleId ?? null),
      paragraph: { ...(prev?.paragraph ?? {}), ...flatPara, ...(op.definition.paragraph ?? {}) },
      run: { ...(prev?.run ?? {}), ...flatRun, ...(op.definition.run ?? {}) },
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`style:${op.styleId}`],
      highlight: { blockId: `style:${op.styleId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "style.delete") {
    if (!nextSide.styles[op.styleId]) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: `style:${op.styleId}`,
          message: `未找到命名样式 ${op.styleId}`,
          reason: "style_not_found",
          availableValues: Object.keys(nextSide.styles),
        },
      };
    }
    delete nextSide.styles[op.styleId];
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`style:${op.styleId}`],
      highlight: { blockId: `style:${op.styleId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "theme.update") {
    nextSide.theme = {
      ...nextSide.theme,
      ...op.patch,
      colorScheme: { ...nextSide.theme.colorScheme, ...(op.patch.colorScheme ?? {}) },
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: ["theme:default"],
      highlight: { blockId: "theme:default", op: op.op, beforeText: "", afterText: "" },
    };
  }

  // --- D4: Numbering ---
  if (op.op === "numbering.upsert") {
    nextSide.numbering[op.numId] = { numId: op.numId, ...op.definition };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`numbering:${op.numId}`],
      highlight: { blockId: `numbering:${op.numId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "numbering.delete") {
    if (!nextSide.numbering[op.numId]) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: `numbering:${op.numId}`,
          message: `未找到编号定义 ${op.numId}`,
          reason: "numbering_not_found",
          availableValues: Object.keys(nextSide.numbering),
        },
      };
    }
    delete nextSide.numbering[op.numId];
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`numbering:${op.numId}`],
      highlight: { blockId: `numbering:${op.numId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  // --- D5: Footnotes, Endnotes & Bookmarks ---
  if (op.op === "note.insert") {
    const bucket = op.kind === "footnote" ? nextSide.notes.footnotes : nextSide.notes.endnotes;
    // N-1: 默认分配合规 ECMA-376 ST_DecimalNumber 正整数 w:id（取已有数字 ID 最大值 + 1），杜绝非数字 fn_1/en_1
    let noteId = op.noteId?.trim() || "";
    if (!noteId) {
      let maxNum = 0;
      for (const existingId of Object.keys(bucket)) {
        const n = Number.parseInt(existingId, 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
      noteId = String(maxNum + 1);
    }
    const noteDoc = buildMiniPmDocFromParagraphs([op.text], `${op.kind}_${noteId}`);
    bucket[noteId] = { id: noteId, kind: op.kind, doc: noteDoc };

    // 联动正文：提供 anchorBlockId（无论是否传 position）时在同一次原子事务里插入 noteRef 原子；
    // 缺省 position 时默认追加到锚点块末尾，避免正文漏挂 noteRef 造成孤儿脚注/尾注。
    let effectiveAnchorBlockId = op.anchorBlockId?.trim() || "";
    if (!effectiveAnchorBlockId && op.position) {
      // 无意义孤立 position 不强行挂载
    } else if (effectiveAnchorBlockId) {
      let effectivePosition = op.position;
      if (!effectivePosition) {
        const anchorLoc = findBlockById(nextEditor.doc, effectiveAnchorBlockId);
        if (anchorLoc) {
          const map = buildCharIndexMap(anchorLoc.node, anchorLoc.pos);
          effectivePosition = { mode: "offset", offset: map.logicalLength };
        }
      }
      if (effectivePosition) {
        const linked = bodyRunner(nextEditor, [
          {
            op: "span.insert",
            blockId: effectiveAnchorBlockId,
            position: effectivePosition,
            content: { kind: "noteRef", noteKind: op.kind, id: noteId, label: noteId },
          },
        ]);
        if (!linked.ok) return linked;
        nextEditor = linked.nextEditorState;
        affectedBlocks.push(...linked.affectedBlockIds);
      }
    }
    const uri = `${op.kind}:${noteId}`;
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [uri],
      highlight: {
        blockId: uri,
        op: op.op,
        beforeText: "",
        afterText: typeof op.text === "string" ? op.text : op.text.map((r) => r.text).join(""),
      },
    };
  }

  if (op.op === "note.mutate") {
    const bucket = op.kind === "footnote" ? nextSide.notes.footnotes : nextSide.notes.endnotes;
    const existing = bucket[op.noteId];
    const uri = `${op.kind}:${op.noteId}`;
    if (!existing) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: uri,
          message: `未找到注释 ${uri}`,
          reason: "note_not_found",
          availableValues: Object.keys(bucket),
        },
      };
    }
    const miniState = createHeadlessEditorState(existing.doc, editorState.schema);
    const ran = bodyRunner(miniState, op.operations);
    if (!ran.ok) return ran;
    bucket[op.noteId] = { ...existing, doc: ran.nextEditorState.doc.toJSON() as JSONContent };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [uri],
      highlight: {
        blockId: uri,
        op: op.op,
        beforeText: miniState.doc.textContent,
        afterText: ran.nextEditorState.doc.textContent,
      },
    };
  }

  if (op.op === "note.delete") {
    const bucket = op.kind === "footnote" ? nextSide.notes.footnotes : nextSide.notes.endnotes;
    const uri = `${op.kind}:${op.noteId}`;
    if (!bucket[op.noteId]) {
      return {
        ok: false,
        error: {
          code: "DOMAIN_TARGET_NOT_FOUND",
          targetId: uri,
          message: `未找到注释 ${uri}`,
          reason: "note_not_found",
          availableValues: Object.keys(bucket),
        },
      };
    }
    delete bucket[op.noteId];
    const cleaned = removeNoteRefsFromBody(nextEditor, op.kind, op.noteId);
    nextEditor = cleaned.nextEditorState;
    affectedBlocks.push(...cleaned.affectedBlockIds);
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [uri],
      highlight: { blockId: uri, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "note.update_config") {
    if (op.kind === "footnote") {
      nextSide.notes.footnoteConfig = { ...nextSide.notes.footnoteConfig, ...op.patch };
    } else {
      nextSide.notes.endnoteConfig = { ...nextSide.notes.endnoteConfig, ...op.patch };
    }
    const uri = `notes_config:${op.kind}`;
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [uri],
      highlight: { blockId: uri, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "bookmark.upsert") {
    const loc = findBlockById(nextEditor.doc, op.blockId);
    if (!loc) {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `书签目标块 ${op.blockId} 不存在`, reason: "bookmark_block_not_found" } };
    }
    nextSide.notes.bookmarks[op.name] = {
      name: op.name,
      blockId: op.blockId,
      ...(op.startOffset !== undefined ? { startOffset: op.startOffset } : {}),
      ...(op.endOffset !== undefined ? { endOffset: op.endOffset } : {}),
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [op.blockId],
      affectedDomains: [`bookmark:${op.name}`],
      highlight: { blockId: `bookmark:${op.name}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "bookmark.delete") {
    if (!nextSide.notes.bookmarks[op.name]) {
      return { ok: false, error: { code: "DOMAIN_TARGET_NOT_FOUND", targetId: `bookmark:${op.name}`, message: `未找到书签 ${op.name}`, reason: "bookmark_not_found" } };
    }
    delete nextSide.notes.bookmarks[op.name];
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`bookmark:${op.name}`],
      highlight: { blockId: `bookmark:${op.name}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  // --- D6: Comments & Track Changes ---
  if (op.op === "comment.create") {
    const commentId = op.commentId?.trim() || `cmt_${Object.keys(nextSide.review.comments).length + 1}`;
    let quote = op.quote ?? "";
    if (op.anchorBlockId && op.selector) {
      const linked = bodyRunner(nextEditor, [
        {
          op: "span.annotate",
          blockId: op.anchorBlockId,
          selector: op.selector,
          action: "add_comment",
          commentId,
        },
      ]);
      if (!linked.ok) return linked;
      nextEditor = linked.nextEditorState;
      affectedBlocks.push(...linked.affectedBlockIds);
      if (!quote && linked.highlights[0]?.beforeText) {
        quote = linked.highlights[0].beforeText;
      }
    } else if (op.anchorBlockId && quote.trim()) {
      // FULL-STRESS-06: 仅传 anchorBlockId + quote（未显式传 selector）时自动按 quote 标注正文批注锚点，避免 DANGLING_COMMENT_ANCHOR
      const linked = bodyRunner(nextEditor, [
        {
          op: "span.annotate",
          blockId: op.anchorBlockId,
          selector: { mode: "quote", exact: quote.trim() },
          action: "add_comment",
          commentId,
        },
      ]);
      if (linked.ok) {
        nextEditor = linked.nextEditorState;
        affectedBlocks.push(...linked.affectedBlockIds);
      }
    }
    nextSide.review.comments[commentId] = {
      id: commentId,
      author: op.author,
      text: op.text,
      quote,
      blockId: op.anchorBlockId ?? null,
      resolved: false,
      createdAt: new Date().toISOString(),
      replies: [],
    };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [`comment:${commentId}`],
      highlight: { blockId: `comment:${commentId}`, op: op.op, beforeText: quote, afterText: op.text },
    };
  }

  if (op.op === "comment.reply") {
    const thread = nextSide.review.comments[op.commentId];
    if (!thread) {
      return { ok: false, error: { code: "DOMAIN_TARGET_NOT_FOUND", targetId: `comment:${op.commentId}`, message: `未找到批注 ${op.commentId}`, reason: "comment_not_found" } };
    }
    thread.replies.push({
      id: op.replyId?.trim() || `${op.commentId}_r${thread.replies.length + 1}`,
      author: op.author,
      text: op.text,
      createdAt: new Date().toISOString(),
    });
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`comment:${op.commentId}`],
      highlight: { blockId: `comment:${op.commentId}`, op: op.op, beforeText: "", afterText: op.text },
    };
  }

  if (op.op === "comment.resolve") {
    const thread = nextSide.review.comments[op.commentId];
    if (!thread) {
      return { ok: false, error: { code: "DOMAIN_TARGET_NOT_FOUND", targetId: `comment:${op.commentId}`, message: `未找到批注 ${op.commentId}`, reason: "comment_not_found" } };
    }
    thread.resolved = op.resolved;
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`comment:${op.commentId}`],
      highlight: { blockId: `comment:${op.commentId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "comment.delete") {
    if (!nextSide.review.comments[op.commentId]) {
      return { ok: false, error: { code: "DOMAIN_TARGET_NOT_FOUND", targetId: `comment:${op.commentId}`, message: `未找到批注 ${op.commentId}`, reason: "comment_not_found" } };
    }
    delete nextSide.review.comments[op.commentId];
    const cleaned = removeCommentIdFromBody(nextEditor, op.commentId);
    nextEditor = cleaned.nextEditorState;
    affectedBlocks.push(...cleaned.affectedBlockIds);
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: affectedBlocks,
      affectedDomains: [`comment:${op.commentId}`],
      highlight: { blockId: `comment:${op.commentId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "revision.decide") {
    const targetStatus = op.decision === "accept" ? "accepted" : "rejected";
    const affectedDomains: string[] = [];
    if (op.revisionId === "all") {
      for (const rev of Object.values(nextSide.review.revisions)) {
        if (rev.status === "pending") {
          rev.status = targetStatus;
          affectedDomains.push(`revision:${rev.id}`);
        }
      }
    } else {
      const rev = nextSide.review.revisions[op.revisionId];
      if (!rev) {
        return { ok: false, error: { code: "DOMAIN_TARGET_NOT_FOUND", targetId: `revision:${op.revisionId}`, message: `未找到修订 ${op.revisionId}`, reason: "revision_not_found" } };
      }
      rev.status = targetStatus;
      affectedDomains.push(`revision:${rev.id}`);
    }
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains,
      highlight: { blockId: `revision:${op.revisionId}`, op: op.op, beforeText: "", afterText: targetStatus },
    };
  }

  // --- D7: Watermarks & TOC Refresh ---
  if (op.op === "watermark.set") {
    nextSide.watermarks[op.sectionIndex] = { sectionIndex: op.sectionIndex, ...op.spec };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`watermark:${op.sectionIndex}`],
      highlight: { blockId: `watermark:${op.sectionIndex}`, op: op.op, beforeText: "", afterText: op.spec.text },
    };
  }

  if (op.op === "watermark.clear") {
    delete nextSide.watermarks[op.sectionIndex];
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`watermark:${op.sectionIndex}`],
      highlight: { blockId: `watermark:${op.sectionIndex}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "toc.refresh") {
    const loc = findBlockById(nextEditor.doc, op.blockId);
    if (!loc || loc.node.type.name !== "tocBlock") {
      return { ok: false, error: { code: "BLOCK_NOT_FOUND", targetId: op.blockId, message: `未找到目录块 ${op.blockId}`, reason: "toc_block_not_found" } };
    }
    const maxLevel = op.maxLevel ?? Number(loc.node.attrs?.maxLevel ?? 3);
    const headings: Array<{ level: number; text: string; targetBlockId: string }> = [];
    nextEditor.doc.descendants((node) => {
      if (node.type.name === "heading") {
        const level = Number(node.attrs?.level ?? 1);
        if (level >= 1 && level <= maxLevel) {
          headings.push({
            level,
            text: node.textContent.trim(),
            targetBlockId: String(node.attrs?.blockId ?? ""),
          });
        }
      }
      return true;
    });
    const tr = nextEditor.tr.setNodeMarkup(loc.pos, undefined, {
      ...(loc.node.attrs ?? {}),
      maxLevel,
      entriesJson: JSON.stringify(headings),
      ooxmlOriginalXml: null,
    });
    nextEditor = nextEditor.apply(tr);
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [op.blockId],
      affectedDomains: [`toc:${op.blockId}`],
      highlight: { blockId: op.blockId, op: op.op, beforeText: "", afterText: `${headings.length} headings` },
    };
  }

  // --- D8: Metadata & Media Asset GC ---
  if (op.op === "meta.update") {
    if (op.core) {
      nextSide.meta = { ...nextSide.meta, ...op.core, custom: { ...nextSide.meta.custom } };
    }
    if (op.custom) {
      for (const [k, v] of Object.entries(op.custom)) {
        if (v === null) delete nextSide.meta.custom[k];
        else nextSide.meta.custom[k] = v;
      }
    }
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: ["meta:core"],
      highlight: { blockId: "meta:core", op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "asset.register") {
    nextSide.assets[op.asset.assetId] = { ...op.asset };
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: [`asset:${op.asset.assetId}`],
      highlight: { blockId: `asset:${op.asset.assetId}`, op: op.op, beforeText: "", afterText: "" },
    };
  }

  if (op.op === "asset.gc") {
    const referenced = new Set<string>();
    const scanDoc = (docNode: { descendants?: (cb: (n: { type: { name: string }; attrs?: Record<string, unknown> }) => void) => void }) => {
      docNode.descendants?.((n) => {
        if (n.type.name === "image") {
          if (typeof n.attrs?.binderImageId === "string") referenced.add(n.attrs.binderImageId);
          if (typeof n.attrs?.src === "string") referenced.add(n.attrs.src);
        }
      });
    };
    scanDoc(nextEditor.doc);
    for (const hf of Object.values(nextSide.headersFooters)) {
      scanDoc(createHeadlessEditorState(hf.doc, editorState.schema).doc);
    }
    for (const note of [...Object.values(nextSide.notes.footnotes), ...Object.values(nextSide.notes.endnotes)]) {
      scanDoc(createHeadlessEditorState(note.doc, editorState.schema).doc);
    }
    const removed: string[] = [];
    for (const assetId of Object.keys(nextSide.assets)) {
      if (!referenced.has(assetId)) {
        delete nextSide.assets[assetId];
        removed.push(`asset:${assetId}`);
      }
    }
    return {
      ok: true,
      nextEditorState: nextEditor,
      nextSideState: nextSide,
      affectedBlockIds: [],
      affectedDomains: removed,
      highlight: { blockId: "asset:gc", op: op.op, beforeText: "", afterText: `removed ${removed.length}` },
    };
  }

  return { ok: false, error: { code: "INVALID_OPERATION", message: "未知非内容域操作", reason: "unknown_side_op" } };
}
