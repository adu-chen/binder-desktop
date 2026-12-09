import { TableMap } from "@tiptap/pm/tables";
import { findBlockById } from "./spanOps";
import type { LayoutGeometryFeedback } from "./projector";
import type { DocxUniversalState } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-DATA-ED-ED-EDIT-142, BR-DOC-DATA-002-DATA-ED-ED-EDIT-142
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-DOC-DATA-002
 * boundary: in=DocxUniversalStateAndOptionalLayoutFeedback | out=Structured15RuleDocx2LintReport | does_not=mutate_state_or_access_dom
 */

export type UdeLintRuleId =
  | "HEADING_LEVEL_SKIP"
  | "EMPTY_HEADING"
  | "EXCESSIVE_EMPTY_PARAGRAPHS"
  | "INLINE_STYLE_DRIFT"
  | "EMPTY_TABLE"
  | "INCONSISTENT_TABLE_COLUMNS"
  | "IMAGE_MISSING_ID_OR_SRC"
  | "IMAGE_OVERSIZED"
  | "DANGLING_NOTE_REF"
  | "ORPHAN_NOTE_BODY"
  | "DANGLING_COMMENT_ANCHOR"
  | "PENDING_REVISIONS_UNDECIDED"
  | "STALE_TOC_SNAPSHOT"
  | "SECTION_INVALID_MARGINS"
  | "LAYOUT_GEOMETRY_WARNING"
  | "EMPTY_COVER_PAGE";

export type UdeLintSeverity = "error" | "warning" | "info";

export interface UdeLintIssue {
  ruleId: UdeLintRuleId;
  severity: UdeLintSeverity;
  targetId: string;
  message: string;
  suggestion: string;
}

export interface UdeLintReport {
  ok: boolean;
  score: number;
  counts: { error: number; warning: number; info: number };
  issues: UdeLintIssue[];
}

/**
 * DOCX 2.0 内置 15 规则结构、语义与排版 Linter（纯零 DOM，逐步替代遗留 DOCX 1.0 `quality_check`）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-QUERY-ED-ED-EDIT-467
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=UniversalState | out=DocxLintResult | does_not=own_db_truth
 */
export function lintDocxUniversalState(
  state: DocxUniversalState,
  layoutFeedback?: LayoutGeometryFeedback,
): UdeLintReport {
  const issues: UdeLintIssue[] = [];
  const doc = state.editorState.doc;
  const side = state.sideState;

  // 1 & 2: 标题层级跳跃 + 空标题
  let prevHeadingLevel = 0;
  const liveHeadings: Array<{ level: number; text: string; targetBlockId: string }> = [];

  // 3: 连续空段计数
  let consecutiveEmptyParas = 0;

  // 9 & 10: 正文 noteRef 收集
  const referencedFootnotes = new Set<string>();
  const referencedEndnotes = new Set<string>();

  // 11: 正文 commentIds 收集
  const referencedCommentIds = new Set<string>();

  // 计算首节可打印宽度（px，供图片超宽检查）
  const sec0 = side.sections[0];
  const printableWidthPx = sec0
    ? Math.max(120, Math.round(((sec0.widthTwips - sec0.marginsTwips.left - sec0.marginsTwips.right) / 1440) * 96))
    : 620;

  // 顶层连续空段检查
  for (let i = 0; i < doc.childCount; i += 1) {
    const child = doc.child(i);
    const bid = typeof child.attrs?.blockId === "string" ? child.attrs.blockId : `top_${i}`;
    if (child.type.name === "paragraph" && child.childCount === 0) {
      consecutiveEmptyParas += 1;
      if (consecutiveEmptyParas === 2) {
        issues.push({
          ruleId: "EXCESSIVE_EMPTY_PARAGRAPHS",
          severity: "warning",
          targetId: bid,
          message: "检测到连续空段落（建议用段落段前/段后距替代空行排版）",
          suggestion: "删除多余空段并改用 block.format 设置 marginTop / marginBottom",
        });
      }
    } else {
      consecutiveEmptyParas = 0;
    }
  }

  doc.descendants((node) => {
    const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";

    if (node.type.name === "heading") {
      const level = Number(node.attrs?.level ?? 1);
      const text = node.textContent.trim();
      liveHeadings.push({ level, text, targetBlockId: bid });

      if (!text) {
        issues.push({
          ruleId: "EMPTY_HEADING",
          severity: "error",
          targetId: bid || "heading",
          message: `发现空标题（H${level}）`,
          suggestion: "补充标题文本或删除该空标题块",
        });
      }
      if (prevHeadingLevel > 0 && level > prevHeadingLevel + 1) {
        issues.push({
          ruleId: "HEADING_LEVEL_SKIP",
          severity: "warning",
          targetId: bid || "heading",
          message: `标题层级从 H${prevHeadingLevel} 直接跳至 H${level}`,
          suggestion: `建议通过 block.convert 调整为 H${prevHeadingLevel + 1} 以保持大纲连续`,
        });
      }
      prevHeadingLevel = level;

      // 4: 标题使用硬编码内联字号覆盖（样式漂移）
      let hasInlineFontSizeOverride = false;
      node.forEach((child) => {
        if (child.isText && child.marks.some((m) => m.type.name === "textStyle" && m.attrs?.fontSize)) {
          hasInlineFontSizeOverride = true;
        }
      });
      if (hasInlineFontSizeOverride && (node.attrs?.ooxmlStyleId || node.attrs?.docxStyleId)) {
        issues.push({
          ruleId: "INLINE_STYLE_DRIFT",
          severity: "info",
          targetId: bid || "heading",
          message: `标题 "${text.slice(0, 20)}" 带有内联字号覆盖，可能导致同级标题样式漂移`,
          suggestion: "建议用 span.format 将 fontSize 设为 null 回归样式表，或用 style.upsert 全局修改标题样式",
        });
      }
    }

    // 5 & 6: 表格空表 & 列结构一致性
    if (node.type.name === "table") {
      const tblId = typeof node.attrs?.tableId === "string" ? node.attrs.tableId : bid;
      if (!node.textContent.trim()) {
        issues.push({
          ruleId: "EMPTY_TABLE",
          severity: "warning",
          targetId: tblId || "table",
          message: `表格 ${tblId} 所有单元格均为空`,
          suggestion: "填充表格数据或删除空表",
        });
      }
      try {
        const map = TableMap.get(node);
        if (map.width <= 0 || map.height <= 0) {
          issues.push({
            ruleId: "INCONSISTENT_TABLE_COLUMNS",
            severity: "error",
            targetId: tblId || "table",
            message: `表格 ${tblId} 网格维度异常 (${map.height}x${map.width})`,
            suggestion: "检查合并单元格或重建表格结构",
          });
        }
      } catch {
        issues.push({
          ruleId: "INCONSISTENT_TABLE_COLUMNS",
          severity: "error",
          targetId: tblId || "table",
          message: `表格 ${tblId} 行列结构不一致，无法解析 TableMap`,
          suggestion: "补齐缺失单元格或规范化 colspan/rowspan",
        });
      }
    }

    // 7 & 8: 图片 ID/Src 缺失与超宽
    if (node.type.name === "image") {
      const imgId = typeof node.attrs?.binderImageId === "string" ? node.attrs.binderImageId : "";
      const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
      if (!imgId || !src) {
        issues.push({
          ruleId: "IMAGE_MISSING_ID_OR_SRC",
          severity: "error",
          targetId: imgId || "image",
          message: "图片缺少持久化 binderImageId 或有效 src",
          suggestion: "通过 object.update 补全或重新导入图片资产",
        });
      }
      const w = Number.parseFloat(String(node.attrs?.width ?? "0"));
      if (Number.isFinite(w) && w > printableWidthPx) {
        issues.push({
          ruleId: "IMAGE_OVERSIZED",
          severity: "warning",
          targetId: imgId || "image",
          message: `图片宽度 ${w}px 超过当前节可打印宽度 ${printableWidthPx}px`,
          suggestion: `建议通过 object.update 将 width 调整至 <= ${printableWidthPx}px`,
        });
      }
    }

    // 9: noteRef 引用完整性
    if (node.type.name === "noteRef") {
      const kind = node.attrs?.kind === "endnote" ? "endnote" : "footnote";
      const id = String(node.attrs?.id ?? "");
      if (kind === "footnote") {
        referencedFootnotes.add(id);
        if (!side.notes.footnotes[id]) {
          issues.push({
            ruleId: "DANGLING_NOTE_REF",
            severity: "error",
            targetId: `footnote:${id}`,
            message: `正文脚注引用 footnote:${id} 在 notes 域中找不到对应注释体`,
            suggestion: "补充该脚注内容或删除悬空引用",
          });
        }
      } else {
        referencedEndnotes.add(id);
        if (!side.notes.endnotes[id]) {
          issues.push({
            ruleId: "DANGLING_NOTE_REF",
            severity: "error",
            targetId: `endnote:${id}`,
            message: `正文尾注引用 endnote:${id} 在 notes 域中找不到对应注释体`,
            suggestion: "补充该尾注内容或删除悬空引用",
          });
        }
      }
    }

    // 11: 收集正文引用的 commentIds
    if (node.isText) {
      for (const mark of node.marks) {
        if (mark.type.name === "highlight" && typeof mark.attrs?.commentIds === "string") {
          for (const cid of mark.attrs.commentIds.split(",").map((s) => s.trim()).filter(Boolean)) {
            referencedCommentIds.add(cid);
          }
        }
      }
    }

    return true;
  });

  // 10: 孤立注脚体检查
  for (const fnId of Object.keys(side.notes.footnotes)) {
    if (!referencedFootnotes.has(fnId)) {
      issues.push({
        ruleId: "ORPHAN_NOTE_BODY",
        severity: "warning",
        targetId: `footnote:${fnId}`,
        message: `脚注 footnote:${fnId} 未在正文中被任何 noteRef 引用`,
        suggestion: "在正文插入对应 noteRef 或用 note.delete 清理孤立脚注",
      });
    }
  }
  for (const enId of Object.keys(side.notes.endnotes)) {
    if (!referencedEndnotes.has(enId)) {
      issues.push({
        ruleId: "ORPHAN_NOTE_BODY",
        severity: "warning",
        targetId: `endnote:${enId}`,
        message: `尾注 endnote:${enId} 未在正文中被任何 noteRef 引用`,
        suggestion: "在正文插入对应 noteRef 或用 note.delete 清理孤立尾注",
      });
    }
  }

  // 11: 悬空批注锚点检查
  for (const cmt of Object.values(side.review.comments)) {
    if (cmt.resolved) continue;
    const blockMissing = cmt.blockId ? !findBlockById(doc, cmt.blockId) : false;
    const markMissing = !referencedCommentIds.has(cmt.id);
    if (blockMissing || (cmt.blockId && markMissing)) {
      issues.push({
        ruleId: "DANGLING_COMMENT_ANCHOR",
        severity: "warning",
        targetId: `comment:${cmt.id}`,
        message: `未解决批注 comment:${cmt.id} 的正文锚点已缺失`,
        suggestion: "重新锚定批注或标记为已解决/删除",
      });
    }
  }

  // 12: 未裁决修订检查
  for (const rev of Object.values(side.review.revisions)) {
    if (rev.status === "pending") {
      issues.push({
        ruleId: "PENDING_REVISIONS_UNDECIDED",
        severity: "info",
        targetId: `revision:${rev.id}`,
        message: `修订 revision:${rev.id}（${rev.kind}）尚未裁决`,
        suggestion: "发布前建议通过 revision.decide 接受或拒绝全部修订",
      });
    }
  }

  // 13: 目录过期检测 + 空封面检测
  doc.descendants((node) => {
    if (node.type.name === "coverPage" && !node.textContent.trim()) {
      const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "coverPage";
      issues.push({
        ruleId: "EMPTY_COVER_PAGE",
        severity: "warning",
        targetId: bid,
        message: `封面块 ${bid} 为空（缺少标题/副标题等封面文本行）`,
        suggestion: `使用 object.update(targetId="${bid}", attrs={ title: "...", subtitle: "..." }) 补全封面内容`,
      });
    }
    if (node.type.name === "tocBlock") {
      const bid = typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "tocBlock";
      const maxLevel = Number(node.attrs?.maxLevel ?? 3);
      const expected = liveHeadings.filter((h) => h.level >= 1 && h.level <= maxLevel);
      let actual: Array<{ level: number; text: string; targetBlockId: string }> = [];
      try {
        const parsed = JSON.parse(String(node.attrs?.entriesJson ?? "[]"));
        if (Array.isArray(parsed)) {
          actual = parsed.map((e: Record<string, unknown>) => ({
            level: Number(e?.level ?? 1),
            text: String(e?.text ?? ""),
            targetBlockId: String(e?.targetBlockId ?? ""),
          }));
        }
      } catch {
        actual = [];
      }
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        issues.push({
          ruleId: "STALE_TOC_SNAPSHOT",
          severity: "warning",
          targetId: bid,
          message: `目录块 ${bid} 与当前文档标题树不一致（已过期）`,
          suggestion: `执行 toc.refresh（blockId="${bid}"）刷新目录`,
        });
      }
    }
    return true;
  });

  // 14: 分节边距合法性检查
  for (const sec of side.sections) {
    const hSum = sec.marginsTwips.left + sec.marginsTwips.right;
    const vSum = sec.marginsTwips.top + sec.marginsTwips.bottom;
    if (hSum >= sec.widthTwips || vSum >= sec.heightTwips) {
      issues.push({
        ruleId: "SECTION_INVALID_MARGINS",
        severity: "error",
        targetId: `section:${sec.sectionIndex}`,
        message: `节 section:${sec.sectionIndex} 页边距之和大于等于纸张尺寸`,
        suggestion: "通过 section.update 缩小页边距或增大纸张尺寸",
      });
    }
  }

  // 15: 分页几何反馈诊断（Layout Geometry Bridge 联动）
  if (layoutFeedback) {
    for (const oh of layoutFeedback.orphanHeadings ?? []) {
      issues.push({
        ruleId: "LAYOUT_GEOMETRY_WARNING",
        severity: "warning",
        targetId: oh.blockId,
        message: `标题 "${oh.text.slice(0, 20)}" 孤立在第 ${oh.headingPage} 页底部，下一段落在第 ${oh.nextBlockPage} 页`,
        suggestion: "建议对该标题执行 block.format 设置 keepNext: true",
      });
    }
    for (const ov of layoutFeedback.overflowBlocks ?? []) {
      issues.push({
        ruleId: "LAYOUT_GEOMETRY_WARNING",
        severity: "error",
        targetId: ov.blockId,
        message: `块 ${ov.blockId} 在第 ${ov.page} 页发生版面溢出（高度 ${ov.heightPx}px）`,
        suggestion: "检查表格/图片尺寸、竖排列宽或插入分页符",
      });
    }
    for (const st of layoutFeedback.splitTables ?? []) {
      issues.push({
        ruleId: "LAYOUT_GEOMETRY_WARNING",
        severity: "info",
        targetId: st.blockId,
        message: `表格 ${st.blockId} 在第 ${st.page} 页发生跨页断表`,
        suggestion: "建议通过 table.set_header_row 开启表头跨页重复（repeatHeader: true）",
      });
    }
  }

  const counts = {
    error: issues.filter((i) => i.severity === "error").length,
    warning: issues.filter((i) => i.severity === "warning").length,
    info: issues.filter((i) => i.severity === "info").length,
  };
  const score = Math.max(0, 100 - counts.error * 20 - counts.warning * 5 - counts.info * 1);

  return {
    ok: counts.error === 0,
    score,
    counts,
    issues,
  };
}
