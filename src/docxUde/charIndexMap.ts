import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import {
  INLINE_ATOM_SENTINEL,
  type CharIndexMap,
  type InlineAtomEntry,
  type InlineRunInfo,
  type InsertPosition,
  type SpanSelector,
  type UdeCandidateMatch,
  type UdeDiagnosticError,
} from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-133
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=TextblockNodeAndSpanSelector | out=BidirectionalCharIndexMapAndResolvedLogicalRange | does_not=mutate_state_or_access_dom
 */

function extractAtomIdentity(node: PMNode): { id: string | null; label: string; autoRemovable: boolean } {
  const kind = node.type.name;
  if (kind === "hardBreak") {
    return { id: null, label: "hardBreak", autoRemovable: true };
  }
  if (kind === "image") {
    const id = typeof node.attrs?.binderImageId === "string" && node.attrs.binderImageId
      ? node.attrs.binderImageId
      : null;
    const alt = typeof node.attrs?.alt === "string" && node.attrs.alt ? node.attrs.alt : "image";
    return { id, label: `image:${alt}`, autoRemovable: false };
  }
  if (kind === "noteRef") {
    const noteKind = String(node.attrs?.kind ?? "footnote");
    const noteId = String(node.attrs?.id ?? "");
    return {
      id: noteId ? `${noteKind}:${noteId}` : null,
      label: `${noteKind}[${node.attrs?.label ?? noteId}]`,
      autoRemovable: false,
    };
  }
  if (kind === "ruby") {
    const base = String(node.attrs?.base ?? "");
    const rt = String(node.attrs?.reading ?? node.attrs?.rt ?? "");
    return {
      id: typeof node.attrs?.blockId === "string" ? node.attrs.blockId : null,
      label: `ruby(${base}|${rt})`,
      autoRemovable: false,
    };
  }
  if (kind === "math") {
    const latex = String(node.attrs?.latex ?? "");
    return {
      id: typeof node.attrs?.blockId === "string" ? node.attrs.blockId : null,
      label: `math(${latex.slice(0, 32)})`,
      autoRemovable: false,
    };
  }
  return {
    id: typeof node.attrs?.blockId === "string" ? node.attrs.blockId : null,
    label: kind,
    autoRemovable: false,
  };
}

function serializeMarks(marks: readonly Mark[]): Array<{ type: string; attrs?: Record<string, unknown> }> {
  return marks.map((m) => ({
    type: m.type.name,
    ...(Object.keys(m.attrs ?? {}).length > 0 ? { attrs: { ...m.attrs } } : {}),
  }));
}

/**
 * 为任意 textblock 节点构建双向精确 `CharIndexMap`：
 * - 逻辑字符偏移 `0..logicalLength` 与 ProseMirror 绝对 `pos` 精确互逆；
 * - 内联原子节点统一映射为 1 字符哨兵 `\uFFFC`，并附带完整 `atoms` 元数据表；
 * - 同步生成连续 Run 表与每偏移处的 Mark 采样能力。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-384
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxSpans | out=CharIndexMap | does_not=own_decision
 */
export function buildCharIndexMap(blockNode: PMNode, blockPos: number): CharIndexMap {
  const blockId = typeof blockNode.attrs?.blockId === "string" ? blockNode.attrs.blockId : "";
  const contentStartPos = blockPos + 1;
  const logicalToPm: number[] = [];
  const offsetMarks: Array<readonly Mark[]> = [];
  const atoms: InlineAtomEntry[] = [];
  const runs: InlineRunInfo[] = [];
  let logicalText = "";

  blockNode.forEach((child, childOffset) => {
    const childPmPos = contentStartPos + childOffset;
    if (child.isText) {
      const text = child.text ?? "";
      const start = logicalText.length;
      for (let i = 0; i < text.length; i += 1) {
        logicalToPm.push(childPmPos + i);
        offsetMarks.push(child.marks);
      }
      logicalText += text;
      runs.push({
        runIndex: runs.length,
        start,
        end: logicalText.length,
        text,
        marks: serializeMarks(child.marks),
      });
    } else if (child.isLeaf) {
      const offset = logicalText.length;
      const info = extractAtomIdentity(child);
      logicalToPm.push(childPmPos);
      offsetMarks.push(child.marks);
      atoms.push({
        offset,
        pmPos: childPmPos,
        nodeSize: child.nodeSize,
        kind: child.type.name,
        id: info.id,
        label: info.label,
        autoRemovable: info.autoRemovable,
      });
      logicalText += INLINE_ATOM_SENTINEL;
    }
  });

  // 末尾哨兵映射（用于 offset === logicalLength 的末尾插入/闭区间终点）
  const endPmPos = contentStartPos + blockNode.content.size;
  logicalToPm.push(endPmPos);

  const logicalLength = logicalText.length;

  const logicalOffsetToPmPos = (offset: number): number => {
    const clamped = Math.max(0, Math.min(logicalLength, Math.trunc(offset)));
    return logicalToPm[clamped] ?? endPmPos;
  };

  const pmPosToLogicalOffset = (pmPos: number): number => {
    if (pmPos <= contentStartPos) return 0;
    if (pmPos >= endPmPos) return logicalLength;
    for (let i = 0; i < logicalLength; i += 1) {
      if (logicalToPm[i] >= pmPos) return i;
    }
    return logicalLength;
  };

  const marksAtOffset = (offset: number): readonly Mark[] => {
    if (logicalLength === 0) return [];
    const clamped = Math.max(0, Math.min(logicalLength - 1, Math.trunc(offset)));
    return offsetMarks[clamped] ?? [];
  };

  const atomsInRange = (start: number, end: number): InlineAtomEntry[] =>
    atoms.filter((a) => a.offset >= start && a.offset < end);

  return {
    blockId,
    blockPos,
    contentStartPos,
    logicalText,
    logicalLength,
    atoms,
    runs,
    logicalOffsetToPmPos,
    pmPosToLogicalOffset,
    marksAtOffset,
    atomsInRange,
  };
}

function buildContextSnippet(text: string, start: number, end: number, radius = 16): string {
  const left = text.slice(Math.max(0, start - radius), start);
  const mid = text.slice(start, end);
  const right = text.slice(end, Math.min(text.length, end + radius));
  return `${left}【${mid}】${right}`;
}

export type ResolvedSpanResult =
  | { ok: true; start: number; end: number; matchedText: string }
  | { ok: false; error: UdeDiagnosticError };

/** 将 4 种确定性 `SpanSelector` 解析为精确逻辑字符区间 `[start, end)`，失败返回机器可恢复诊断（Fail-Closed，绝不静默回退整段）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-385
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CharIndexMapAndOffset | out=SpanSelectorOrNull | does_not=own_decision
 */
export function resolveSpanSelector(map: CharIndexMap, rawSelector: SpanSelector): ResolvedSpanResult {
  const { logicalText, logicalLength, blockId } = map;
  if (!rawSelector || typeof rawSelector !== "object") {
    return {
      ok: false,
      error: {
        code: "INVALID_OPERATION",
        targetId: blockId,
        message: "selector 必须是对象，例如 {\"mode\":\"quote\",\"exact\":\"目标文本\"} 或 {\"mode\":\"offset\",\"start\":0,\"end\":4,\"expectedText\":\"目标文本\"}",
        reason: "invalid_selector",
      },
    };
  }
  const sRec = rawSelector as unknown as Record<string, unknown>;
  const inferredMode: string | undefined = typeof sRec.mode === "string"
    ? sRec.mode
    : typeof sRec.type === "string"
      ? sRec.type
      : typeof sRec.start === "number" && typeof sRec.end === "number"
        ? "offset"
        : typeof sRec.exact === "string"
          ? "quote"
          : typeof sRec.pattern === "string"
            ? "regex"
            : typeof sRec.runIndex === "number"
              ? "run"
              : undefined;
  const selector = { ...sRec, mode: inferredMode } as unknown as SpanSelector;

  if (selector.mode === "offset") {
    const { start, end, expectedText } = selector;
    if (
      !Number.isInteger(start)
      || !Number.isInteger(end)
      || start < 0
      || end < start
      || end > logicalLength
    ) {
      return {
        ok: false,
        error: {
          code: "OFFSET_OUT_OF_RANGE",
          targetId: blockId,
          message: `字符偏移 [${start}, ${end}) 越界`,
          reason: "offset_out_of_range",
          validRange: `0..${logicalLength}`,
        },
      };
    }
    const actual = logicalText.slice(start, end);
    if (expectedText !== undefined && actual !== expectedText) {
      const idx = logicalText.indexOf(expectedText);
      return {
        ok: false,
        error: {
          code: "EXPECTED_TEXT_MISMATCH",
          targetId: blockId,
          message: `偏移 [${start}, ${end}) 处实际文本为 "${actual}"，与预期 "${expectedText}" 不符`,
          reason: "expected_text_mismatch",
          validRange: `0..${logicalLength}`,
          ...(idx >= 0 ? { didYouMean: `offset [${idx}, ${idx + expectedText.length})` } : {}),
        },
      };
    }
    return { ok: true, start, end, matchedText: actual };
  }

  if (selector.mode === "quote") {
    const { exact, prefix, suffix, occurrence } = selector;
    if (!exact) {
      return {
        ok: false,
        error: {
          code: "INVALID_OPERATION",
          targetId: blockId,
          message: "quote 定位器的 exact 不能为空",
          reason: "empty_quote",
        },
      };
    }
    const matches: UdeCandidateMatch[] = [];
    let searchFrom = 0;
    while (searchFrom <= logicalLength) {
      const idx = logicalText.indexOf(exact, searchFrom);
      if (idx < 0) break;
      const end = idx + exact.length;
      const prefixOk = !prefix || logicalText.slice(0, idx).endsWith(prefix);
      const suffixOk = !suffix || logicalText.slice(end).startsWith(suffix);
      if (prefixOk && suffixOk) {
        matches.push({
          occurrence: matches.length + 1,
          start: idx,
          end,
          matchedText: exact,
          context: buildContextSnippet(logicalText, idx, end),
        });
      }
      searchFrom = idx + 1;
    }
    if (matches.length === 0) {
      return {
        ok: false,
        error: {
          code: "QUOTE_NOT_FOUND",
          targetId: blockId,
          message: `在块 ${blockId} 中未找到匹配文本 "${exact}"`,
          reason: "quote_not_found",
          validRange: `0..${logicalLength}`,
        },
      };
    }
    if (occurrence !== undefined) {
      const picked = matches[occurrence - 1];
      if (!picked) {
        return {
          ok: false,
          error: {
            code: "QUOTE_NOT_FOUND",
            targetId: blockId,
            message: `occurrence=${occurrence} 超出命中数 ${matches.length}`,
            reason: "occurrence_out_of_range",
            validRange: `1..${matches.length}`,
            candidates: matches,
          },
        };
      }
      return { ok: true, start: picked.start, end: picked.end, matchedText: picked.matchedText };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        error: {
          code: "QUOTE_AMBIGUOUS",
          targetId: blockId,
          message: `在块 ${blockId} 中找到 ${matches.length} 处 "${exact}"，请提供 prefix/suffix 或 occurrence`,
          reason: "quote_ambiguous",
          validRange: `1..${matches.length}`,
          candidates: matches,
        },
      };
    }
    return { ok: true, start: matches[0].start, end: matches[0].end, matchedText: matches[0].matchedText };
  }

  if (selector.mode === "regex") {
    let re: RegExp;
    try {
      const baseFlags = selector.flags ?? "";
      const flags = baseFlags.includes("g") ? baseFlags : `${baseFlags}g`;
      re = new RegExp(selector.pattern, flags);
    } catch (err) {
      return {
        ok: false,
        error: {
          code: "REGEX_INVALID",
          targetId: blockId,
          message: `非法正则表达式 "${selector.pattern}": ${String(err)}`,
          reason: "invalid_regex",
        },
      };
    }
    const matches: UdeCandidateMatch[] = [];
    const groupIdx = selector.captureGroup ?? 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(logicalText)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const groupVal = groupIdx > 0 ? m[groupIdx] : m[0];
      if (groupVal === undefined) continue;
      const groupOffsetInFull = groupIdx > 0 ? m[0].indexOf(groupVal) : 0;
      const start = m.index + Math.max(0, groupOffsetInFull);
      const end = start + groupVal.length;
      matches.push({
        occurrence: matches.length + 1,
        start,
        end,
        matchedText: groupVal,
        context: buildContextSnippet(logicalText, start, end),
      });
    }
    if (matches.length === 0) {
      return {
        ok: false,
        error: {
          code: "REGEX_NOT_FOUND",
          targetId: blockId,
          message: `正则 /${selector.pattern}/ 在块 ${blockId} 中无匹配`,
          reason: "regex_not_found",
        },
      };
    }
    if (selector.occurrence !== undefined) {
      const picked = matches[selector.occurrence - 1];
      if (!picked) {
        return {
          ok: false,
          error: {
            code: "REGEX_NOT_FOUND",
            targetId: blockId,
            message: `occurrence=${selector.occurrence} 超出正则命中数 ${matches.length}`,
            reason: "occurrence_out_of_range",
            validRange: `1..${matches.length}`,
            candidates: matches,
          },
        };
      }
      return { ok: true, start: picked.start, end: picked.end, matchedText: picked.matchedText };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        error: {
          code: "REGEX_AMBIGUOUS",
          targetId: blockId,
          message: `正则 /${selector.pattern}/ 命中 ${matches.length} 处，请指定 occurrence`,
          reason: "regex_ambiguous",
          validRange: `1..${matches.length}`,
          candidates: matches,
        },
      };
    }
    return { ok: true, start: matches[0].start, end: matches[0].end, matchedText: matches[0].matchedText };
  }

  if (selector.mode === "run") {
    const run = map.runs[selector.runIndex];
    if (!run) {
      return {
        ok: false,
        error: {
          code: "RUN_INDEX_OUT_OF_RANGE",
          targetId: blockId,
          message: `runIndex=${selector.runIndex} 越界（共 ${map.runs.length} 个文本 Run）`,
          reason: "run_index_out_of_range",
          validRange: map.runs.length > 0 ? `0..${map.runs.length - 1}` : "empty",
        },
      };
    }
    return { ok: true, start: run.start, end: run.end, matchedText: run.text };
  }

  return {
    ok: false,
    error: {
      code: "INVALID_OPERATION",
      targetId: blockId,
      message: "无法识别的 selector：请传 {\"mode\":\"quote\",\"exact\":\"...\"} 或 {\"mode\":\"offset\",\"start\":N,\"end\":M,\"expectedText\":\"...\"}",
      reason: "unknown_selector_mode",
    },
  };
}

export type ResolvedInsertResult =
  | { ok: true; offset: number }
  | { ok: false; error: UdeDiagnosticError };

/** 将 `InsertPosition` 解析为精确逻辑插入偏移 `0..logicalLength`（Fail-Closed）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-386
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CharIndexMapAndOffset | out=InsertPosition | does_not=own_decision
 */
export function resolveInsertPosition(map: CharIndexMap, rawPosition: InsertPosition): ResolvedInsertResult {
  if (!rawPosition || typeof rawPosition !== "object") {
    return {
      ok: false,
      error: {
        code: "INVALID_OPERATION",
        targetId: map.blockId,
        message: "position 必须是对象，例如 {\"mode\":\"offset\",\"offset\":0} 或 {\"mode\":\"quote\",\"exact\":\"锚点\",\"edge\":\"after\"}",
        reason: "invalid_insert_position",
      },
    };
  }
  const pRec = rawPosition as unknown as Record<string, unknown>;
  const mode = typeof pRec.mode === "string"
    ? pRec.mode
    : typeof pRec.offset === "number"
      ? "offset"
      : typeof pRec.exact === "string"
        ? "quote"
        : undefined;
  if (mode === "offset") {
    const offset = pRec.offset as number;
    if (!Number.isInteger(offset) || offset < 0 || offset > map.logicalLength) {
      return {
        ok: false,
        error: {
          code: "OFFSET_OUT_OF_RANGE",
          targetId: map.blockId,
          message: `插入偏移 ${offset} 越界`,
          reason: "insert_offset_out_of_range",
          validRange: `0..${map.logicalLength}`,
        },
      };
    }
    return { ok: true, offset };
  }
  if (mode === "quote") {
    const resolved = resolveSpanSelector(map, {
      mode: "quote",
      exact: String(pRec.exact ?? ""),
      prefix: typeof pRec.prefix === "string" ? pRec.prefix : undefined,
      suffix: typeof pRec.suffix === "string" ? pRec.suffix : undefined,
      occurrence: typeof pRec.occurrence === "number" ? pRec.occurrence : undefined,
    });
    if (!resolved.ok) return resolved;
    return { ok: true, offset: pRec.edge === "before" ? resolved.start : resolved.end };
  }
  return {
    ok: false,
    error: {
      code: "INVALID_OPERATION",
      targetId: map.blockId,
      message: "无法识别的 position：请传 {\"mode\":\"offset\",\"offset\":N} 或 {\"mode\":\"quote\",\"exact\":\"...\",\"edge\":\"before\"|\"after\"}",
      reason: "unknown_insert_position_mode",
    },
  };
}
