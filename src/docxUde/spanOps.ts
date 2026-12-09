import { Fragment, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { allocateUniqueParaBlockId } from "../docxEngine/blockAnchors";
import { buildCharIndexMap, resolveInsertPosition, resolveSpanSelector } from "./charIndexMap";
import type {
  CharIndexMap,
  InlineAtomInsertSpec,
  InlineRunSpec,
  SpanFormatPatch,
  UdeDiagnosticError,
  UdeDiffHighlight,
  UdeSpanOperation,
} from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-134, BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-134
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-CORE-STATE-001
 * boundary: in=EditorStateAndSpanOperationBatch | out=SingleAtomicPmTransactionOrDiagnosticError | does_not=write_disk_or_mount_dom
 */

export interface LocatedBlock {
  node: PMNode;
  pos: number;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-073
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorDocumentNodeAndBlockId | out=LocatedBlockOrNull | does_not=own_decision
 */
export function findBlockById(doc: PMNode, blockId: string): LocatedBlock | null {
  let found: LocatedBlock | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs?.blockId === blockId) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  if (found) return found;

  // S3 契约一：统一表格双 ID（b_tbl_* / b_x_*）与图片双 ID（b_img_* / b_p_*）寻址，
  // 允许调用方直接传入 tableId 或 binderImageId 命中对应的 table / 图片容器段落。
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "table" && node.attrs?.tableId === blockId) {
      found = { node, pos };
      return false;
    }
    if (
      node.type.name === "paragraph"
      && node.childCount === 1
      && node.firstChild?.type.name === "image"
      && node.firstChild.attrs?.binderImageId === blockId
    ) {
      found = { node, pos };
      return false;
    }
    if (node.attrs?.binderImageId === blockId) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}

function collectAllBlockIds(doc: PMNode): Set<string> {
  const used = new Set<string>();
  doc.descendants((node) => {
    const id = node.attrs?.blockId;
    if (typeof id === "string" && id) used.add(id);
  });
  return used;
}

function setOrRemoveMark(
  marks: readonly Mark[],
  markTypeName: string,
  schema: Schema,
  enabled: boolean | null | undefined,
  attrs?: Record<string, unknown>,
): readonly Mark[] {
  if (enabled === undefined) return marks;
  const markType = schema.marks[markTypeName];
  if (!markType) return marks;
  if (enabled === false || enabled === null) {
    return markType.removeFromSet(marks);
  }
  return markType.create(attrs ?? {}).addToSet(marks);
}

/** 将三态 `SpanFormatPatch` 合并到基准 Mark 集合中，未指定字段严格保持不变。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-409
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=MarksAndFormatPatch | out=PatchedMarks | does_not=own_decision
 */
export function applyFormatPatchToMarks(
  schema: Schema,
  baseMarks: readonly Mark[],
  patch: SpanFormatPatch,
): readonly Mark[] {
  let next: readonly Mark[] = [...baseMarks];

  next = setOrRemoveMark(next, "bold", schema, patch.bold);
  next = setOrRemoveMark(next, "italic", schema, patch.italic);
  next = setOrRemoveMark(next, "strike", schema, patch.strike);
  // 兼容 catalog 声明的 script ("sub" | "super" | null) 与原生 subscript / superscript 字段
  const effectiveSub = patch.subscript !== undefined
    ? patch.subscript
    : (patch.script === "sub" ? true : (patch.script === "super" || patch.script === null ? null : undefined));
  const effectiveSup = patch.superscript !== undefined
    ? patch.superscript
    : (patch.script === "super" ? true : (patch.script === "sub" || patch.script === null ? null : undefined));
  next = setOrRemoveMark(next, "subscript", schema, effectiveSub);
  next = setOrRemoveMark(next, "superscript", schema, effectiveSup);
  next = setOrRemoveMark(next, "code", schema, patch.code);
  next = setOrRemoveMark(next, "emphasisMark", schema, patch.emphasisMark);

  // underline + underlineStyle (decorationStyle)
  // FULL-STRESS-02: 兼容 underline 直接传字符串（如 "wave" / "wavy" / "double" / "dotted" / "dashed" / "single" / "none"）
  if (patch.underline !== undefined || patch.underlineStyle !== undefined) {
    const ulType = schema.marks.underline;
    if (ulType) {
      const existing = ulType.isInSet(next);
      const rawUl = patch.underline as boolean | string | null | undefined;
      if (rawUl === false || rawUl === null || (typeof rawUl === "string" && rawUl.trim().toLowerCase() === "none")) {
        next = ulType.removeFromSet(next);
      } else if (rawUl === true || typeof rawUl === "string" || patch.underlineStyle !== undefined) {
        const rawStyle = patch.underlineStyle !== undefined
          ? patch.underlineStyle
          : (typeof rawUl === "string" ? rawUl.trim().toLowerCase() : (existing?.attrs?.decorationStyle ?? null));
        const normalizedStyle = rawStyle === "wave"
          ? "wavy"
          : rawStyle === "single" || rawStyle === "solid"
            ? null
            : rawStyle;
        next = ulType.create(normalizedStyle ? { decorationStyle: normalizedStyle } : {}).addToSet(next);
      }
    }
  }

  // link
  if (patch.link !== undefined) {
    const linkType = schema.marks.link;
    if (linkType) {
      if (patch.link === null || patch.link === "") {
        next = linkType.removeFromSet(next);
      } else {
        next = linkType.create({ href: patch.link }).addToSet(next);
      }
    }
  }

  // highlight (保留既有 commentIds，互不覆盖)
  if (patch.highlight !== undefined) {
    const hlType = schema.marks.highlight;
    if (hlType) {
      const existing = hlType.isInSet(next);
      const commentIds = existing?.attrs?.commentIds ?? null;
      if (patch.highlight === null || patch.highlight === "") {
        if (commentIds) {
          next = hlType.create({ color: null, commentIds }).addToSet(next);
        } else {
          next = hlType.removeFromSet(next);
        }
      } else {
        next = hlType.create({
          color: patch.highlight,
          ...(commentIds ? { commentIds } : {}),
        }).addToSet(next);
      }
    }
  }

  // textStyle (color / fontSize / fontSizePt / fontFamily / letterSpacing 合并更新)
  if (
    patch.color !== undefined
    || patch.fontSize !== undefined
    || patch.fontSizePt !== undefined
    || patch.fontFamily !== undefined
    || patch.letterSpacing !== undefined
  ) {
    const tsType = schema.marks.textStyle;
    if (tsType) {
      const existing = tsType.isInSet(next);
      const attrs: Record<string, unknown> = { ...(existing?.attrs ?? {}) };
      if (patch.color !== undefined) attrs.color = patch.color;
      if (patch.fontSize !== undefined) {
        attrs.fontSize = patch.fontSize;
      } else if (patch.fontSizePt !== undefined) {
        if (patch.fontSizePt === null || patch.fontSizePt === "") {
          attrs.fontSize = null;
        } else if (typeof patch.fontSizePt === "number" && Number.isFinite(patch.fontSizePt) && patch.fontSizePt > 0) {
          attrs.fontSize = `${patch.fontSizePt}pt`;
        } else if (typeof patch.fontSizePt === "string") {
          const trimmed = patch.fontSizePt.trim();
          attrs.fontSize = /^\d+(\.\d+)?$/.test(trimmed) ? `${trimmed}pt` : (trimmed || null);
        }
      }
      if (patch.fontFamily !== undefined) attrs.fontFamily = patch.fontFamily;
      if (patch.letterSpacing !== undefined) attrs.letterSpacing = patch.letterSpacing;
      const hasAnyValue = Object.values(attrs).some((v) => v !== null && v !== undefined && v !== "");
      if (hasAnyValue) {
        next = tsType.create(attrs).addToSet(next);
      } else {
        next = tsType.removeFromSet(next);
      }
    }
  }

  return next;
}

function dominantMarksInRange(map: CharIndexMap, start: number, end: number): readonly Mark[] {
  if (end <= start) return map.marksAtOffset(start);
  let bestMarks: readonly Mark[] = map.marksAtOffset(start);
  let bestLen = -1;
  for (const run of map.runs) {
    const overlapStart = Math.max(run.start, start);
    const overlapEnd = Math.min(run.end, end);
    const len = overlapEnd - overlapStart;
    if (len > bestLen) {
      bestLen = len;
      bestMarks = map.marksAtOffset(overlapStart);
    }
  }
  return bestMarks;
}

function buildInlineFragment(
  schema: Schema,
  content: string | InlineRunSpec[],
  inheritedMarks: readonly Mark[],
  explicitOnly: boolean,
): Fragment {
  const nodes: PMNode[] = [];
  const baseMarks = explicitOnly ? [] : inheritedMarks;
  if (typeof content === "string") {
    if (content.length > 0) {
      nodes.push(schema.text(content, baseMarks));
    }
    return Fragment.fromArray(nodes);
  }
  for (const run of content) {
    if (!run.text) continue;
    const marks = run.format
      ? applyFormatPatchToMarks(schema, baseMarks, run.format)
      : baseMarks;
    nodes.push(schema.text(run.text, marks));
  }
  return Fragment.fromArray(nodes);
}

function buildInlineAtomNode(schema: Schema, spec: InlineAtomInsertSpec): PMNode | null {
  if (spec.kind === "hardBreak") {
    return schema.nodes.hardBreak?.create() ?? null;
  }
  if (spec.kind === "noteRef") {
    return schema.nodes.noteRef?.create({
      kind: spec.noteKind,
      id: spec.id,
      label: spec.label ?? spec.id,
    }) ?? null;
  }
  if (spec.kind === "ruby") {
    // F-C02: RubyNode Schema 与 pmToDocxPatch 均使用 reading 属性而非 rt
    return schema.nodes.ruby?.create({
      base: spec.base,
      reading: spec.rt,
    }) ?? null;
  }
  if (spec.kind === "math") {
    // F-C03: MathNode 严格要求 display 为 "block" | "inline" 字符串
    return schema.nodes.math?.create({
      latex: spec.latex,
      display: spec.display ? "block" : "inline",
    }) ?? null;
  }
  if (spec.kind === "image") {
    return schema.nodes.image?.create({
      src: spec.src,
      ...(spec.alt !== undefined ? { alt: spec.alt } : {}),
      ...(spec.width !== undefined ? { width: spec.width } : {}),
      ...(spec.height !== undefined ? { height: spec.height } : {}),
      ...(spec.binderImageId !== undefined ? { binderImageId: spec.binderImageId } : {}),
    }) ?? null;
  }
  return null;
}

function isInlineAtomSpec(value: unknown): value is InlineAtomInsertSpec {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && "kind" in value);
}

function checkProtectedAtoms(
  map: CharIndexMap,
  start: number,
  end: number,
  allowAtomRemoval?: string[],
): UdeDiagnosticError | null {
  const allowSet = new Set(allowAtomRemoval ?? []);
  const blocked = map
    .atomsInRange(start, end)
    .filter((a) => !a.autoRemovable && (!a.id || !allowSet.has(a.id)));
  if (blocked.length === 0) return null;
  return {
    code: "PROTECTED_INLINE_ATOM",
    targetId: map.blockId,
    message: `区间 [${start}, ${end}) 包含受保护的内联对象（${blocked.map((a) => a.label).join(", ")}），禁止静默删除`,
    reason: "protected_inline_atom_in_range",
    availableValues: blocked.map((a) => a.id ?? a.label),
  };
}

interface PlannedEdit {
  opIndex: number;
  blockId: string;
  opName: UdeSpanOperation["op"];
  /** 用于同块重叠检测的逻辑字符区间 `[logicalStart, logicalEnd]`（插入点为 `[offset, offset]`）。 */
  logicalStart: number;
  logicalEnd: number;
  /** 用于自底向上排序的文档绝对起止位置（先按 `sortPmEnd` 降序，再按 `sortPmPos` 降序，确保边界插入不偏移右侧区间）。 */
  sortPmPos: number;
  sortPmEnd: number;
  highlight: UdeDiffHighlight;
  apply: (tr: Transaction, schema: Schema, usedBlockIds: Set<string>) => void;
}

function parseCommentIds(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function applyCommentAnnotationOnRange(
  tr: Transaction,
  schema: Schema,
  pmFrom: number,
  pmTo: number,
  action: "add_comment" | "remove_comment",
  commentId: string,
): void {
  const hlType = schema.marks.highlight;
  if (!hlType || pmTo <= pmFrom) return;
  tr.doc.nodesBetween(pmFrom, pmTo, (node, pos) => {
    if (!node.isText) return true;
    const segFrom = Math.max(pmFrom, pos);
    const segTo = Math.min(pmTo, pos + node.nodeSize);
    if (segTo <= segFrom) return false;
    const existing = hlType.isInSet(node.marks);
    const prevIds = parseCommentIds(existing?.attrs?.commentIds);
    const nextIds = action === "add_comment"
      ? (prevIds.includes(commentId) ? prevIds : [...prevIds, commentId])
      : prevIds.filter((id) => id !== commentId);
    const color = existing?.attrs?.color ?? null;
    tr.removeMark(segFrom, segTo, hlType);
    if (nextIds.length > 0 || color) {
      tr.addMark(
        segFrom,
        segTo,
        hlType.create({
          color,
          commentIds: nextIds.length > 0 ? nextIds.join(",") : null,
        }),
      );
    }
    return false;
  });
}

export type PlanAndApplyResult =
  | {
      ok: true;
      tr: Transaction;
      affectedBlockIds: string[];
      highlights: UdeDiffHighlight[];
    }
  | {
      ok: false;
      error: UdeDiagnosticError;
    };

/**
 * 对一批字符级/块拆分合并操作执行：
 * 1. 全量前置校验（锚点解析 + 保护守卫 + 同块重叠检测）；
 * 2. 自底向上（descending PM pos）确定性排序；
 * 3. 在单一 ProseMirror `Transaction` 内原子执行。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-005-EFFECT-ED-ED-EDIT-527
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-005
 * boundary: in=EditorAndSpanOperations | out=SpanOperationsApplied | effect=memory | does_not=own_db_truth
 */
export function planAndApplySpanOperations(
  state: EditorState,
  operations: readonly UdeSpanOperation[],
): PlanAndApplyResult {
  const { doc, schema } = state;
  const planned: PlannedEdit[] = [];
  const mapCache = new Map<string, { loc: LocatedBlock; map: CharIndexMap }>();

  const getTextblockMap = (
    blockId: string,
  ): { ok: true; loc: LocatedBlock; map: CharIndexMap } | { ok: false; error: UdeDiagnosticError } => {
    const cached = mapCache.get(blockId);
    if (cached) return { ok: true, ...cached };
    const loc = findBlockById(doc, blockId);
    if (!loc) {
      return {
        ok: false,
        error: {
          code: "BLOCK_NOT_FOUND",
          targetId: blockId,
          message: `未找到 blockId="${blockId}" 的节点`,
          reason: "block_not_found",
        },
      };
    }
    if (loc.node.attrs?.docxProtected === "1") {
      return {
        ok: false,
        error: {
          code: "PROTECTED_BLOCK",
          targetId: blockId,
          message: `块 "${blockId}" 处于 OOXML 受保护状态，禁止直接修改`,
          reason: "protected_block",
        },
      };
    }
    if (!loc.node.isTextblock) {
      return {
        ok: false,
        error: {
          code: "BLOCK_NOT_TEXTBLOCK",
          targetId: blockId,
          message: `块 "${blockId}"（类型 ${loc.node.type.name}）不是文本块，无法执行字符级操作`,
          reason: "block_not_textblock",
        },
      };
    }
    const map = buildCharIndexMap(loc.node, loc.pos);
    mapCache.set(blockId, { loc, map });
    return { ok: true, loc, map };
  };

  for (let opIndex = 0; opIndex < operations.length; opIndex += 1) {
    const op = operations[opIndex];

    if (op.op === "block.merge") {
      const targetRes = getTextblockMap(op.targetBlockId);
      if (!targetRes.ok) return targetRes;
      const sourceRes = getTextblockMap(op.sourceBlockId);
      if (!sourceRes.ok) return sourceRes;

      const targetEndPos = targetRes.loc.pos + targetRes.loc.node.nodeSize;
      if (targetEndPos !== sourceRes.loc.pos) {
        return {
          ok: false,
          error: {
            code: "MERGE_NOT_ADJACENT",
            targetId: op.targetBlockId,
            message: `块 "${op.targetBlockId}" 与 "${op.sourceBlockId}" 不相邻，无法合并`,
            reason: "blocks_not_adjacent",
          },
        };
      }
      const joinPos = targetEndPos;
      planned.push({
        opIndex,
        blockId: op.targetBlockId,
        opName: "block.merge",
        logicalStart: targetRes.map.logicalLength,
        logicalEnd: targetRes.map.logicalLength,
        sortPmPos: joinPos,
        sortPmEnd: joinPos,
        highlight: {
          blockId: op.targetBlockId,
          op: "block.merge",
          beforeText: `${targetRes.map.logicalText}\n${sourceRes.map.logicalText}`,
          afterText: `${targetRes.map.logicalText}${sourceRes.map.logicalText}`,
        },
        apply: (tr) => {
          tr.join(joinPos);
        },
      });
      continue;
    }

    const blockRes = getTextblockMap(op.blockId);
    if (!blockRes.ok) return blockRes;
    const { map } = blockRes;

    if (op.op === "span.replace") {
      const resolved = resolveSpanSelector(map, op.selector);
      if (!resolved.ok) return resolved;
      const atomErr = checkProtectedAtoms(map, resolved.start, resolved.end, op.allowAtomRemoval);
      if (atomErr) return { ok: false, error: atomErr };

      const pmFrom = map.logicalOffsetToPmPos(resolved.start);
      const pmTo = map.logicalOffsetToPmPos(resolved.end);
      const policy = op.markPolicy ?? "inherit_start";
      const inheritedMarks = policy === "explicit"
        ? []
        : policy === "inherit_dominant"
          ? dominantMarksInRange(map, resolved.start, resolved.end)
          : map.marksAtOffset(resolved.start);
      const afterText = typeof op.replacement === "string"
        ? op.replacement
        : op.replacement.map((r) => r.text).join("");

      planned.push({
        opIndex,
        blockId: op.blockId,
        opName: "span.replace",
        logicalStart: resolved.start,
        logicalEnd: resolved.end,
        sortPmPos: pmFrom,
        sortPmEnd: pmTo,
        highlight: {
          blockId: op.blockId,
          op: "span.replace",
          logicalRange: [resolved.start, resolved.end],
          beforeText: resolved.matchedText,
          afterText,
        },
        apply: (tr, s) => {
          const frag = buildInlineFragment(s, op.replacement, inheritedMarks, policy === "explicit");
          tr.replaceWith(pmFrom, pmTo, frag);
        },
      });
      continue;
    }

    if (op.op === "span.insert") {
      const resolved = resolveInsertPosition(map, op.position);
      if (!resolved.ok) return resolved;
      const pmPos = map.logicalOffsetToPmPos(resolved.offset);
      const policy = op.markPolicy ?? "inherit_left";
      const inheritedMarks = policy === "explicit"
        ? []
        : policy === "inherit_right"
          ? map.marksAtOffset(resolved.offset)
          : map.marksAtOffset(Math.max(0, resolved.offset - 1));

      if (isInlineAtomSpec(op.content)) {
        const atomSpec = op.content;
        const atomNode = buildInlineAtomNode(schema, atomSpec);
        if (!atomNode) {
          return {
            ok: false,
            error: {
              code: "INVALID_OPERATION",
              targetId: op.blockId,
              message: `Schema 不支持内联原子类型 "${atomSpec.kind}"`,
              reason: "unsupported_inline_atom",
            },
          };
        }
        planned.push({
          opIndex,
          blockId: op.blockId,
          opName: "span.insert",
          logicalStart: resolved.offset,
          logicalEnd: resolved.offset,
          sortPmPos: pmPos,
          sortPmEnd: pmPos,
          highlight: {
            blockId: op.blockId,
            op: "span.insert",
            logicalRange: [resolved.offset, resolved.offset],
            beforeText: "",
            afterText: `[${atomSpec.kind}]`,
          },
          apply: (tr) => {
            tr.insert(pmPos, atomNode);
          },
        });
      } else {
        const textContent = op.content;
        const afterText = typeof textContent === "string"
          ? textContent
          : textContent.map((r) => r.text).join("");
        planned.push({
          opIndex,
          blockId: op.blockId,
          opName: "span.insert",
          logicalStart: resolved.offset,
          logicalEnd: resolved.offset,
          sortPmPos: pmPos,
          sortPmEnd: pmPos,
          highlight: {
            blockId: op.blockId,
            op: "span.insert",
            logicalRange: [resolved.offset, resolved.offset],
            beforeText: "",
            afterText,
          },
          apply: (tr, s) => {
            const frag = buildInlineFragment(s, textContent, inheritedMarks, policy === "explicit");
            if (frag.size > 0) tr.insert(pmPos, frag);
          },
        });
      }
      continue;
    }

    if (op.op === "span.delete") {
      const resolved = resolveSpanSelector(map, op.selector);
      if (!resolved.ok) return resolved;
      const atomErr = checkProtectedAtoms(map, resolved.start, resolved.end, op.allowAtomRemoval);
      if (atomErr) return { ok: false, error: atomErr };

      const pmFrom = map.logicalOffsetToPmPos(resolved.start);
      const pmTo = map.logicalOffsetToPmPos(resolved.end);
      planned.push({
        opIndex,
        blockId: op.blockId,
        opName: "span.delete",
        logicalStart: resolved.start,
        logicalEnd: resolved.end,
        sortPmPos: pmFrom,
        sortPmEnd: pmTo,
        highlight: {
          blockId: op.blockId,
          op: "span.delete",
          logicalRange: [resolved.start, resolved.end],
          beforeText: resolved.matchedText,
          afterText: "",
        },
        apply: (tr) => {
          if (pmTo > pmFrom) tr.delete(pmFrom, pmTo);
        },
      });
      continue;
    }

    if (op.op === "span.format") {
      const resolved = resolveSpanSelector(map, op.selector);
      if (!resolved.ok) return resolved;
      const pmFrom = map.logicalOffsetToPmPos(resolved.start);
      const pmTo = map.logicalOffsetToPmPos(resolved.end);

      planned.push({
        opIndex,
        blockId: op.blockId,
        opName: "span.format",
        logicalStart: resolved.start,
        logicalEnd: resolved.end,
        sortPmPos: pmFrom,
        sortPmEnd: pmTo,
        highlight: {
          blockId: op.blockId,
          op: "span.format",
          logicalRange: [resolved.start, resolved.end],
          beforeText: resolved.matchedText,
          afterText: resolved.matchedText,
        },
        apply: (tr, s) => {
          if (pmTo <= pmFrom) return;
          // 按文本段逐段合并三态 Mark，避免抹掉区间内其他未提及的既有样式
          const segments: Array<{ from: number; to: number; marks: readonly Mark[] }> = [];
          tr.doc.nodesBetween(pmFrom, pmTo, (node, pos) => {
            if (!node.isText) return true;
            const segFrom = Math.max(pmFrom, pos);
            const segTo = Math.min(pmTo, pos + node.nodeSize);
            if (segTo > segFrom) {
              segments.push({ from: segFrom, to: segTo, marks: node.marks });
            }
            return false;
          });
          for (const seg of segments) {
            const nextMarks = applyFormatPatchToMarks(s, seg.marks, op.format);
            for (const oldMark of seg.marks) {
              if (!nextMarks.some((m) => m.eq(oldMark))) {
                tr.removeMark(seg.from, seg.to, oldMark);
              }
            }
            for (const newMark of nextMarks) {
              if (!seg.marks.some((m) => m.eq(newMark))) {
                tr.addMark(seg.from, seg.to, newMark);
              }
            }
          }
        },
      });
      continue;
    }

    if (op.op === "span.annotate") {
      const resolved = resolveSpanSelector(map, op.selector);
      if (!resolved.ok) return resolved;
      const pmFrom = map.logicalOffsetToPmPos(resolved.start);
      const pmTo = map.logicalOffsetToPmPos(resolved.end);

      planned.push({
        opIndex,
        blockId: op.blockId,
        opName: "span.annotate",
        logicalStart: resolved.start,
        logicalEnd: resolved.end,
        sortPmPos: pmFrom,
        sortPmEnd: pmTo,
        highlight: {
          blockId: op.blockId,
          op: "span.annotate",
          logicalRange: [resolved.start, resolved.end],
          beforeText: resolved.matchedText,
          afterText: resolved.matchedText,
        },
        apply: (tr, s) => {
          applyCommentAnnotationOnRange(tr, s, pmFrom, pmTo, op.action, op.commentId);
        },
      });
      continue;
    }

    if (op.op === "span.split_block") {
      const resolved = resolveInsertPosition(map, op.position);
      if (!resolved.ok) return resolved;
      const pmPos = map.logicalOffsetToPmPos(resolved.offset);
      const sourceAttrs = { ...(blockRes.loc.node.attrs ?? {}) };

      planned.push({
        opIndex,
        blockId: op.blockId,
        opName: "span.split_block",
        logicalStart: resolved.offset,
        logicalEnd: resolved.offset,
        sortPmPos: pmPos,
        sortPmEnd: pmPos,
        highlight: {
          blockId: op.blockId,
          op: "span.split_block",
          logicalRange: [resolved.offset, resolved.offset],
          beforeText: map.logicalText,
          afterText: `${map.logicalText.slice(0, resolved.offset)}\n${map.logicalText.slice(resolved.offset)}`,
        },
        apply: (tr, _s, usedBlockIds) => {
          const nextId = allocateUniqueParaBlockId(op.newBlockId ?? null, usedBlockIds);
          const nextAttrs = {
            ...sourceAttrs,
            blockId: nextId,
            docxIndex: null,
            ooxmlOriginalXml: null,
          };
          tr.split(pmPos, 1, [{ type: blockRes.loc.node.type, attrs: nextAttrs }]);
        },
      });
    }
  }

  // 同块多 Span 重叠冲突前置检测（避免同一块内两个修改相互踩踏）
  const byBlock = new Map<string, PlannedEdit[]>();
  for (const item of planned) {
    const list = byBlock.get(item.blockId) ?? [];
    list.push(item);
    byBlock.set(item.blockId, list);
  }
  for (const [blockId, items] of byBlock.entries()) {
    if (items.length <= 1) continue;
    const sortedAsc = [...items].sort((a, b) => a.logicalStart - b.logicalStart || a.logicalEnd - b.logicalEnd);
    for (let i = 1; i < sortedAsc.length; i += 1) {
      const prev = sortedAsc[i - 1];
      const curr = sortedAsc[i];
      const prevIsPoint = prev.logicalStart === prev.logicalEnd;
      const currIsPoint = curr.logicalStart === curr.logicalEnd;
      const overlaps = prevIsPoint && currIsPoint
        ? prev.logicalStart === curr.logicalStart
        : prev.logicalEnd > curr.logicalStart;
      if (overlaps) {
        return {
          ok: false,
          error: {
            code: "OVERLAPPING_SPANS",
            targetId: blockId,
            message: `块 "${blockId}" 内存在重叠的字符操作区间：[${prev.logicalStart}, ${prev.logicalEnd}) 与 [${curr.logicalStart}, ${curr.logicalEnd})`,
            reason: "overlapping_spans_in_same_block",
          },
        };
      }
    }
  }

  // 按文档绝对位置从大到小（先按 sortPmEnd 降序，再按 sortPmPos 降序）单事务原子执行
  const executionOrder = [...planned].sort(
    (a, b) => b.sortPmEnd - a.sortPmEnd || b.sortPmPos - a.sortPmPos || b.opIndex - a.opIndex,
  );
  const tr = state.tr;
  const usedBlockIds = collectAllBlockIds(doc);
  const affectedSet = new Set<string>();
  const highlights: UdeDiffHighlight[] = [];

  for (const item of executionOrder) {
    item.apply(tr, schema, usedBlockIds);
    affectedSet.add(item.blockId);
  }
  // highlights 按原始调用顺序返回，便于审阅与诊断
  for (const item of planned) {
    highlights.push(item.highlight);
  }

  return {
    ok: true,
    tr,
    affectedBlockIds: [...affectedSet],
    highlights,
  };
}
