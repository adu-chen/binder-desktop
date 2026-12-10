import { memo, useEffect, useRef, useState } from "react";
import {
  canRetryDiffError,
  deStore,
  EXPIRED_REASON_TEXT,
  parseSupersededByDiffId,
  resolveProposalBatchCohort,
  useDeStoreSelector,
  type DiffView,
} from "../../store/deStore";
import { agStore, selectSessionTurnState, useAgStoreSelector } from "../../store/agStore";
import { acceptDiff, rejectDiff } from "../../services/deService";
import { startTurn } from "../../services/agService";
import {
  deriveDiffAnchor,
  hasLocatableAnchor,
  locateDiff,
  summarizeUdeBatch,
  tryLocateDiffSync,
  type LocateOutcome,
} from "../../diffCore";
import { SurfaceContextMenu } from "../ui/ContextMenu";
import { registerCommands } from "../../services/commandRegistry";
import { useAgentWindowMode } from "../ag/AgentSessionContext";
import { dispatchFloatAction } from "../../services/agentFloatBridge";

/**
 * DiffCard（DiffCard / TERM-DE-003 · 参考稿 §6.1）· PI-FE-07。
 * 8 状态视觉互斥：pending / validating / applying / accepted / rejected / expired / conflict / error。
 * 与 GreenReview（编辑器装饰层）一一对应，同一 deStore 单源 → 双向同步（X-INTER-001）。
 */

const STATE_BADGE: Record<DiffView["state"], string> = {
  pending: "待确认",
  validating: "校验中",
  applying: "写入中",
  accepted: "已接受",
  rejected: "已拒绝",
  expired: "已失效",
  conflict: "冲突",
  error: "错误",
};

const PREVIEW_LIMIT = 140;
const HTML_LIKE_RE = /<(?:!DOCTYPE\b|\/?(?:html|head|body|style|script|meta|title|link|p|div|span|h[1-6]|ul|ol|li|table|thead|tbody|tr|th|td|blockquote|pre|code|br|hr|section|article|header|footer|strong|em|b|i|u|a|img)\b)(?:\s[^>]*)?>/i;
const INTERNAL_BLOCK_PREFIX_RE = /^(?:b_[a-z0-9_-]+|new_block_[a-z0-9_-]+|new_\d+|blk_[a-z0-9_-]+):\s*/i;

/** 当前右键卡片的能力/动作快照；命令只读此对象，不持有权威业务状态（X-FORBID-007）。 */
interface DiffCardMenuTarget {
  canAdjudicate: boolean;
  canLocate: boolean;
  canExpand: boolean;
  readableAfter: string;
  onAccept: () => void;
  onReject: () => void;
  onLocate: () => void;
  onToggleDetail: () => void;
}

let diffCardMenuCommandsRegistered = false;
/** 模块级单例注册：N 张 DiffCard 共享一组 diff.card 菜单命令。 */
function ensureDiffCardMenuCommands(): void {
  if (diffCardMenuCommandsRegistered) return;
  diffCardMenuCommandsRegistered = true;
  registerCommands([
    {
      id: "de.diff_card.accept",
      label: "接受",
      category: "edit",
      scope: "workbench",
      when: (ctx) => Boolean((ctx.target as DiffCardMenuTarget | null)?.canAdjudicate),
      contextMenus: [{ surface: "diff.card", group: "adjudicate", order: 10 }],
      run: (ctx) => (ctx.target as DiffCardMenuTarget | null)?.onAccept(),
    },
    {
      id: "de.diff_card.reject",
      label: "拒绝",
      category: "edit",
      scope: "workbench",
      danger: true,
      when: (ctx) => Boolean((ctx.target as DiffCardMenuTarget | null)?.canAdjudicate),
      contextMenus: [{ surface: "diff.card", group: "adjudicate", order: 20 }],
      run: (ctx) => (ctx.target as DiffCardMenuTarget | null)?.onReject(),
    },
    {
      id: "de.diff_card.locate",
      label: "定位到文档",
      category: "navigation",
      scope: "workbench",
      when: (ctx) => Boolean((ctx.target as DiffCardMenuTarget | null)?.canLocate),
      contextMenus: [{ surface: "diff.card", group: "navigate", order: 10 }],
      run: (ctx) => (ctx.target as DiffCardMenuTarget | null)?.onLocate(),
    },
    {
      id: "de.diff_card.toggle_detail",
      label: "展开/收起详情",
      category: "view",
      scope: "workbench",
      when: (ctx) => Boolean((ctx.target as DiffCardMenuTarget | null)?.canExpand),
      contextMenus: [{ surface: "diff.card", group: "navigate", order: 20 }],
      run: (ctx) => (ctx.target as DiffCardMenuTarget | null)?.onToggleDetail(),
    },
    {
      id: "de.diff_card.copy_after",
      label: "复制修改后内容",
      category: "edit",
      scope: "workbench",
      when: (ctx) => Boolean((ctx.target as DiffCardMenuTarget | null)?.readableAfter),
      contextMenus: [{ surface: "diff.card", group: "copy", order: 10 }],
      run: (ctx) => {
        const text = (ctx.target as DiffCardMenuTarget | null)?.readableAfter;
        if (text) void navigator.clipboard?.writeText(text);
      },
    },
  ]);
}
ensureDiffCardMenuCommands();

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (raw, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    })
    .replace(/&#x([0-9a-f]+);/gi, (raw, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    })
    .replace(/&amp;/gi, "&");
}

function stripInternalBlockIdPrefixes(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(INTERNAL_BLOCK_PREFIX_RE, ""))
    .join("\n")
    .trim();
}

function extractReadablePmJson(text: string): string | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as { type?: unknown; content?: unknown } | null;
    if (!parsed || typeof parsed !== "object" || parsed.type !== "doc") return null;
    const blocks: string[] = [];
    let current = "";
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const rec = node as { type?: unknown; text?: unknown; content?: unknown };
      if (typeof rec.text === "string") {
        current += rec.text;
        return;
      }
      const isBlock = typeof rec.type === "string"
        && /^(paragraph|heading|blockquote|codeBlock|listItem|tableRow|coverPage)$/.test(rec.type);
      if (Array.isArray(rec.content)) {
        for (const child of rec.content) walk(child);
      }
      if (isBlock) {
        const chunk = current.trim();
        if (chunk) blocks.push(chunk);
        current = "";
      }
    };
    walk(parsed);
    const tail = current.trim();
    if (tail) blocks.push(tail);
    return blocks.join("\n");
  } catch {
    return null;
  }
}

/**
 * 将包含 ProseMirror JSON、HTML 结构标签或内部块 ID 前缀（`b_*:` / `new_block_<uuid>:` / `new_1:`）的 diff 快照
 * 转换为纯文本内容，避免在审阅卡中展示结构代码或内部 UUID。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-019
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffContentRaw | out=ReadableDiffContent | does_not=own_decision
 */
export function readableDiffContent(text: string): string {
  if (!text) return text;
  const pmText = extractReadablePmJson(text);
  if (pmText !== null) {
    return stripInternalBlockIdPrefixes(pmText);
  }
  if (!HTML_LIKE_RE.test(text)) {
    return stripInternalBlockIdPrefixes(text);
  }
  const stripped = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote|pre|section|article|header|footer)>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  return stripInternalBlockIdPrefixes(
    decodeHtmlEntities(stripped)
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n"),
  );
}

function previewText(text: string): string {
  const compact = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(INTERNAL_BLOCK_PREFIX_RE, "");
  if (!compact) return "（空）";
  return compact.length > PREVIEW_LIMIT ? `${compact.slice(0, PREVIEW_LIMIT)}…` : compact;
}

function statusText(
  diff: DiffView,
  locateFeedback: { text: string; tone: "warn" | "muted" } | null,
): { text: string; tone: "ok" | "warn" | "err" | "muted" } | null {
  if (locateFeedback) return locateFeedback;
  if (diff.effectStatus === "discarded_on_abnormal_exit") {
    return { text: "已接受，但未保存内容已丢弃", tone: "warn" };
  }
  if (diff.state === "expired" && diff.terminalReason === "abnormal_exit") {
    return { text: "因上次异常退出已失效", tone: "warn" };
  }
  if (diff.state === "accepted" && diff.effectStatus === "saved") {
    return { text: "已接受并保存", tone: "ok" };
  }
  if (diff.state === "accepted" && diff.effectStatus === "awaiting_save") {
    return { text: "已接受 · 待保存", tone: "warn" };
  }
  if (diff.state === "accepted" && diff.draftApplied) {
    return { text: diff.draftSaved ? "已保存" : "已接受 · 待保存", tone: "ok" };
  }
  if (diff.state === "accepted") return { text: `已写入 · 时间轴 #${diff.timelineSeq ?? "-"}`, tone: "ok" };
  if (diff.state === "conflict") {
    return diff.errorCode
      ? { text: `目标块已在提案后变化（${diff.errorCode}），已停止回滚`, tone: "warn" }
      : { text: `与 ${diff.conflictWith ?? "其他修改"} 范围重叠，接受已禁用`, tone: "warn" };
  }
  if (diff.state === "expired") {
    const supersededBy = diff.supersededByDiffId ?? parseSupersededByDiffId(diff.terminalReason);
    if (diff.expiredReason === "superseded_by_diff" || supersededBy) {
      return { text: EXPIRED_REASON_TEXT.superseded_by_diff, tone: "muted" };
    }
    if (diff.expiredReason) {
      return { text: EXPIRED_REASON_TEXT[diff.expiredReason], tone: "warn" };
    }
  }
  if (diff.state === "error" && diff.draftPreviewState === "failed") {
    return { text: `编辑器预览未应用，文档未因该建议改变（${diff.errorCode ?? "未知错误"}）`, tone: "err" };
  }
  if (diff.state === "error") return { text: diff.errorCode ?? "写入失败", tone: "err" };
  if (
    diff.state === "pending"
    && diff.partialOverlapByDiffIds?.length
    && diff.residualTargetKeys?.length
  ) {
    const coveredCount = diff.supersededTargetKeys?.length ?? 1;
    return {
      text: `${coveredCount} 处已由后续修改覆盖，其余 ${diff.residualTargetKeys.length} 处仍待裁决`,
      tone: "muted",
    };
  }
  return null;
}

function tableCellText(diff: DiffView, row: number, column: number, phase: "before" | "after"): string | null {
  const table = phase === "before" ? diff.tableBefore : diff.tableAfter;
  const cell = table?.cells.find((candidate) => (
    row >= candidate.row
    && row < candidate.row + candidate.rowspan
    && column >= candidate.column
    && column < candidate.column + candidate.colspan
  ));
  return cell?.text ?? null;
}

function tableCellShading(diff: DiffView, row: number, column: number, phase: "before" | "after"): string | null {
  const table = phase === "before" ? diff.tableBefore : diff.tableAfter;
  const cell = table?.cells.find((candidate) => (
    row >= candidate.row
    && row < candidate.row + candidate.rowspan
    && column >= candidate.column
    && column < candidate.column + candidate.colspan
  ));
  return cell?.backgroundColor ?? null;
}

function tableOperationDetails(diff: DiffView): string[] {
  if (!diff.tableOpsPayload) return [];
  return diff.tableOpsPayload.operations.map((operation) => {
    switch (operation.op) {
      case "set_cell_text": {
        const label = `R${operation.at.row + 1}C${operation.at.column + 1}`;
        const before = tableCellText(diff, operation.at.row, operation.at.column, "before");
        const after = tableCellText(diff, operation.at.row, operation.at.column, "after");
        return `${label}：${before === null ? "（应用前待解析）" : previewText(before)} → ${after === null ? previewText(operation.text) : previewText(after)}`;
      }
      case "merge_cells":
        return `合并范围：R${operation.from.row + 1}C${operation.from.column + 1} 至 R${operation.to.row + 1}C${operation.to.column + 1}`;
      case "split_cell":
        return `拆分单元格：R${operation.at.row + 1}C${operation.at.column + 1}`;
      case "set_header_row":
        return `首行表头：${diff.tableBefore?.headerRow ? "是" : "否"} → ${operation.enabled ? "是" : "否"}`;
      case "set_cell_background":
        return "";
      case "move_table":
        return `文档流位置：第 ${(diff.tableBefore?.ordinal ?? 0) + 1} 个表格 → 第 ${(diff.tableAfter?.ordinal ?? diff.tableBefore?.ordinal ?? 0) + 1} 个表格`;
      default:
        return "";
    }
  }).filter(Boolean);
}

function imageOperationDetails(diff: DiffView): Array<{ title: string; details: string[] }> {
  if (!diff.imageOpsPayload) return [];
  return diff.imageOpsPayload.operations.map((operation) => {
    if (operation.op === "insert_image") {
      const beforeIds = new Set(diff.imageBefore?.map((image) => image.imageId) ?? []);
      const inserted = diff.imageAfter?.find((image) => (
        !beforeIds.has(image.imageId)
        &&
        image.projectSourcePath === operation.sourcePath
        && image.projectSourceHash === operation.sourceHash
        && image.blockId !== operation.anchorBlockId
      ));
      return {
        title: `插入图片 · ${operation.sourcePath}`,
        details: [
          `位置：Block ${operation.anchorBlockId} ${operation.position === "before" ? "之前" : "之后"}`,
          `替代文本：${operation.alt === undefined || operation.alt === "" ? "（无）" : operation.alt}`,
          `宽度：${operation.width === undefined ? "保留图片默认宽度" : `${operation.width}px`}`,
          `资源：${operation.mediaRef}`,
          `来源哈希：${operation.sourceHash}`,
          `结果：${inserted ? `已生成图片实例 ${inserted.imageId}` : "等待应用到当前草稿"}`,
        ],
      };
    }
    if (operation.op === "insert_visual") {
      return {
        title: `插入视觉图示（${operation.visualKind}）${operation.alt ? ` · ${operation.alt}` : ""}`,
        details: [
          `位置：Block ${operation.anchorBlockId} ${operation.position === "before" ? "之前" : "之后"}`,
          `宽度：${operation.width === undefined ? "520px（默认）" : `${operation.width}px`}`,
          `渲染模式：本地离线高清图（保留源码元数据，支持对话重绘）`,
        ],
      };
    }
    const previous = diff.imageBefore?.find((image) => (
      image.imageId === operation.imageId && image.fingerprint === operation.fingerprint
    ));
    const current = diff.imageAfter?.find((image) => image.imageId === operation.imageId);
    if (operation.op === "resize_image") {
      return {
        title: `缩放图片 · ${operation.imageId}`,
        details: [
          `宽度：${previous?.width ?? "默认宽度"} → ${current?.width ?? `${operation.width}px`}`,
          `高度：${previous?.height ?? "按比例"} → ${current?.height ?? "按比例"}`,
          `位置：${previous?.blockId ? `Block ${previous.blockId}` : "当前图片节点"}`,
        ],
      };
    }
    if (operation.op === "move_image") {
      return {
        title: `移动图片 · ${operation.imageId}`,
        details: [
          `方向：${operation.direction === "up" ? "向上" : "向下"}`,
          `文档流位置：第 ${(previous?.ordinal ?? 0) + 1} 张 → 第 ${(current?.ordinal ?? previous?.ordinal ?? 0) + 1} 张`,
          `Block：${previous?.blockId ?? "（无）"} → ${current?.blockId ?? previous?.blockId ?? "（无）"}`,
        ],
      };
    }
    if (operation.op === "set_image_layout") {
      return {
        title: `图片段落对齐 · ${operation.imageId}`,
        details: [
          `对齐：${previous?.alignment ?? "left"} → ${current?.alignment ?? operation.alignment}`,
          `位置：${previous?.blockId ? `Block ${previous.blockId}` : "独立图片段落"}`,
        ],
      };
    }
    return {
      title: `删除文档图片 · ${operation.imageId}`,
      details: [
        `原位置：${previous?.blockId ? `Block ${previous.blockId}` : `第 ${(previous?.ordinal ?? 0) + 1} 张图片`}`,
        `原替代文本：${previous?.alt ?? "（无）"}`,
        `原尺寸：${previous?.width ?? "默认宽度"}${previous?.height ? ` × ${previous.height}` : ""}`,
        `原资源：${previous?.mediaRef ?? "（等待当前图片快照）"}`,
        `原项目来源：${previous?.projectSourcePath ?? "（非项目来源）"}`,
        `原来源哈希：${previous?.projectSourceHash ?? "（无）"}`,
        "项目源文件：保留，不执行删除",
        `结果：${diff.imageAfter?.some((image) => image.imageId === operation.imageId) ? "目标仍存在（需重新校验）" : "文档图片节点已移除"}`,
      ],
    };
  });
}

function nodeText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  if (Array.isArray(value)) return value.map(nodeText).join("");
  const node = value as Record<string, unknown>;
  if (node.type === "hardBreak") return "\n";
  if (typeof node.text === "string") return node.text;
  return nodeText(node.content);
}

function nodeBlockId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const attrs = (value as Record<string, unknown>).attrs;
  if (!attrs || typeof attrs !== "object") return null;
  const blockId = (attrs as Record<string, unknown>).blockId;
  return typeof blockId === "string" && blockId ? blockId : null;
}

function blockOperationDetails(diff: DiffView): Array<{
  key: string;
  blockId: string;
  nodeType: string;
  before: string;
  after: string;
  op: string;
  placement?: string;
}> {
  return diff.blockOpsPayload?.operations.map((operation, index) => {
    const insertion = operation.op === "insert_before" || operation.op === "insert_after" || operation.op === "append";
    const insertedId = insertion ? nodeBlockId(operation.afterNode) : null;
    const placement = operation.op === "insert_before"
      ? `插入到 ${operation.blockId} 之前`
      : operation.op === "insert_after"
        ? `插入到 ${operation.blockId} 之后`
        : operation.op === "append"
          ? "追加到文档末尾"
          : undefined;
    return {
      key: `${index}:${operation.op}:${operation.blockId}:${insertedId ?? ""}`,
      blockId: insertedId ?? operation.blockId,
      nodeType: operation.expectedNodeType,
      before: nodeText(operation.beforeNode),
      after: operation.op === "delete_node" ? "【已删除】" : nodeText(operation.afterNode),
      op: operation.op,
      placement,
    };
  }) ?? [];
}

/**
 * @GOV
 * codes:    BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001, BR-DE-DATA-002, BR-DE-STATE-001
 * term_ref: TERM-DE-003, TERM-DE-005, TERM-ED-008
 * boundary: in=PendingDiffWithValidatedProposalBatchAndBeforeAfterSnapshots | out=StructuredSeparatelyAdjudicableDiffCardOrReadOnlyBatchFailure | effect=none | does_not=inferMissingBatchIdentityOrEnableAdjudicationBeforeCompleteCohort
 */
export const DiffCard = memo(function DiffCard({ diff }: { diff: DiffView }) {
  const isFloating = useAgentWindowMode() === "floating";
  const { diffId, title, before, after, state } = diff;
  const doAcceptDiff = () => (isFloating ? dispatchFloatAction({ type: "acceptDiff", diffId }) : acceptDiff(diffId));
  const doRejectDiff = () => (isFloating ? dispatchFloatAction({ type: "rejectDiff", diffId }) : rejectDiff(diffId));
  const supersededById = diff.supersededByDiffId ?? parseSupersededByDiffId(diff.terminalReason);
  // DIFF-P3-01：细粒度 store 订阅，仅订阅当前卡片所属批次校验态与后继覆盖卡是否存在，消除列表级联重渲染。
  const { batchCohort, hasSupersedingCard } = useDeStoreSelector(
    (s) => ({
      batchCohort: resolveProposalBatchCohort(s.diffs, diff),
      hasSupersedingCard: Boolean(
        supersededById && s.diffs.some((candidate) => candidate.diffId === supersededById),
      ),
    }),
    (a, b) =>
      a.hasSupersedingCard === b.hasSupersedingCard
      && a.batchCohort.status === b.batchCohort.status
      && (a.batchCohort.status === "invalid" ? a.batchCohort.reason : undefined)
        === (b.batchCohort.status === "invalid" ? b.batchCohort.reason : undefined),
  );
  const busy = state === "validating" || state === "applying";
  const batchUnavailable = batchCohort.status === "waiting" || batchCohort.status === "invalid";
  const readonly = Boolean(diff.readonly || batchUnavailable);
  const [expanded, setExpanded] = useState(false);
  const [locateFeedback, setLocateFeedback] = useState<{ text: string; tone: "warn" | "muted" } | null>(null);
  const [acting, setActing] = useState(false);
  const actingRef = useRef(false);
  const turnBusy = useAgStoreSelector((s) => selectSessionTurnState(s, diff.sessionId).turnBusy);
  const runCardAction = (fn: () => Promise<unknown>) => {
    if (actingRef.current) return;
    actingRef.current = true;
    setActing(true);
    void Promise.resolve()
      .then(fn)
      .catch((error) => console.error("[de-diff] card action failed", error))
      .finally(() => {
        actingRef.current = false;
        setActing(false);
      });
  };
  const previewRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // DiffCard 右键（CTX-MENU-01）：仅 pending 且可裁决态提供接受/拒绝快捷入口。
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: DiffCardMenuTarget } | null>(null);
  const readableBefore = readableDiffContent(before);
  const readableAfter = readableDiffContent(after);
  const longPreview = readableBefore.length > PREVIEW_LIMIT
    || readableAfter.length > PREVIEW_LIMIT
    || /\n/.test(readableBefore + readableAfter);
  const hasStyleOps = Boolean(diff.styleOps && diff.styleOps.length > 0);
  const hasBlockOps = Boolean(diff.blockOpsPayload);
  const hasTableOps = Boolean(diff.tableOps && diff.tableOps.length > 0);
  const hasImageOps = Boolean(diff.imageOpsPayload || (diff.imageOps && diff.imageOps.length > 0));
  const hasUdeBatch = Boolean(diff.udeBatchPayload?.operations?.length);
  const udeSummary = hasUdeBatch ? summarizeUdeBatch(diff.udeBatchPayload!) : null;
  const isSuperseded = state === "expired" && (diff.expiredReason === "superseded_by_diff" || Boolean(supersededById));
  const tableDetails = hasTableOps ? tableOperationDetails(diff) : [];
  const imageDetails = hasImageOps ? imageOperationDetails(diff) : [];
  const blockDetails = hasBlockOps ? blockOperationDetails(diff) : [];
  const tableShadingDetails = diff.tableOpsPayload?.operations.flatMap((operation) => {
    if (operation.op !== "set_cell_background") return [];
    return [{
      label: `R${operation.at.row + 1}C${operation.at.column + 1}`,
      before: tableCellShading(diff, operation.at.row, operation.at.column, "before"),
      after: tableCellShading(diff, operation.at.row, operation.at.column, "after") ?? operation.color,
    }];
  }) ?? [];
  const canExpand = longPreview || hasStyleOps || hasBlockOps || hasTableOps || hasImageOps || hasUdeBatch;
  const showUdeStylePreview = Boolean(
    udeSummary && (udeSummary.isPureStyleOrDomain || readableBefore === readableAfter),
  );
  const rawLocation = diff.locationLabel?.trim() ?? "";
  const meaningfulLocation = rawLocation && rawLocation !== "历史修改建议" && rawLocation !== "未知位置"
    ? rawLocation
    : "";
  const derivedAnchor = deriveDiffAnchor(diff);
  const canLocate = hasLocatableAnchor(diff);
  const isDocScopeOnly = derivedAnchor.kind === "document_scope";
  const hasLocation = Boolean(canLocate || meaningfulLocation);
  const location = meaningfulLocation || (isDocScopeOnly ? "整篇文档" : "目标块");
  const titleHasRelPath = Boolean(diff.relPath && title.includes(diff.relPath));
  const locationText = diff.relPath && !titleHasRelPath
    ? `${diff.relPath} · ${location}`
    : location;
  const beforeView = previewText(readableBefore);
  const afterView = previewText(readableAfter);
  const detail = batchCohort.status === "waiting"
    ? { text: "正在等待同批修改卡收齐；当前不可裁决", tone: "muted" as const }
    : batchCohort.status === "invalid"
      ? { text: `提案批次校验失败（${batchCohort.reason}）；当前不可裁决`, tone: "err" as const }
      : statusText(diff, locateFeedback);
  const styleSummary = hasStyleOps ? `样式 ${diff.styleOps?.length ?? 0} 项` : "";
  const udeInlineSummary = hasUdeBatch && udeSummary && !showUdeStylePreview
    ? `${udeSummary.isPureStyleOrDomain ? "样式版式" : "复合操作"} ${udeSummary.totalOps} 项`
    : "";
  const blockSummary = hasBlockOps
    ? `修改 ${diff.blockOpsPayload?.operations.length ?? 0} 处`
    : "";
  const tableSummary = hasTableOps ? `表格操作 ${diff.tableOps?.length ?? 0} 项` : "";
  const imageSummary = hasImageOps
    ? `图片操作 ${diff.imageOpsPayload?.operations.length ?? diff.imageOps?.length ?? 0} 项`
    : "";
  const inlineStatus = [detail?.text, blockSummary, styleSummary, udeInlineSummary, tableSummary, imageSummary].filter(Boolean).join(" · ");
  const canRetryError = canRetryDiffError(diff);
  const previewQueued = state === "pending" && diff.draftPreviewState === "queued";

  useEffect(() => {
    setLocateFeedback(null);
  }, [diff.diffId, diff.blockId, state]);

  useEffect(() => {
    if (!expanded) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (detailRef.current?.contains(target) || previewRef.current?.contains(target)) return;
      setExpanded(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [expanded]);

  const applyLocateOutcome = (outcome: LocateOutcome) => {
    if (outcome.status === "located" || outcome.status === "located_document") {
      setLocateFeedback(null);
      return;
    }
    if (outcome.status === "located_fallback") {
      setLocateFeedback({
        text: outcome.reason === "untrusted_preview_static"
          ? "未授信静态预览已选中节点（切至源码或启用交互预览可自动滚动）"
          : "原目标已变动，已定位到邻近区域",
        tone: "muted",
      });
      return;
    }
    if (outcome.status === "host_unavailable") {
      setLocateFeedback({ text: "文档加载中或编辑器未就绪，请稍后重试", tone: "warn" });
      return;
    }
    setLocateFeedback({ text: "目标块已不可定位，建议重新生成", tone: "warn" });
  };

  const onLocate = () => {
    if (isFloating) {
      setLocateFeedback(null);
      void dispatchFloatAction<LocateOutcome>({ type: "locateDiff", diffId })
        .then(applyLocateOutcome)
        .catch((error) => {
          console.error("[de-diff] float locateDiff failed", diff.diffId, error);
          setLocateFeedback({ text: "目标块已不可定位，建议重新生成", tone: "warn" });
        });
      return;
    }
    const syncOutcome = tryLocateDiffSync(diff);
    if (syncOutcome) {
      applyLocateOutcome(syncOutcome);
      return;
    }
    setLocateFeedback(null);
    void locateDiff(diff)
      .then(applyLocateOutcome)
      .catch((error) => {
        console.error("[de-diff] locateDiff failed", diff.diffId, error);
        setLocateFeedback({ text: "目标块已不可定位，建议重新生成", tone: "warn" });
      });
  };

  // DiffCard 右键菜单（SYS-IC-01）：commands 从 ctx.target 读当前卡快照；
  // 必须阻止冒泡，避免会话流中误触外层 agent.message 菜单或全局兜底。
  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({
      x: event.clientX,
      y: event.clientY,
      target: {
        canAdjudicate: state === "pending" && !readonly && !previewQueued && !acting,
        canLocate,
        canExpand,
        readableAfter,
        onAccept: () => runCardAction(doAcceptDiff),
        onReject: () => runCardAction(doRejectDiff),
        onLocate,
        onToggleDetail: () => setExpanded((v) => !v),
      },
    });
  };

  const onJumpSuperseded = () => {
    if (!supersededById || typeof document === "undefined") return;
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(supersededById)
      : supersededById.replace(/"/g, '\\"');
    const target = document.querySelector<HTMLElement>(`.diffcard[data-diff-id="${escaped}"]`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("diffcard-locate-pulse");
    void target.offsetWidth;
    target.classList.add("diffcard-locate-pulse");
  };

  return (
    <div
      data-diff-id={diffId}
      className={`diffcard diffcard-${state}${isSuperseded ? " diffcard-superseded" : ""}${expanded ? " diffcard-expanded" : ""}`}
      onContextMenu={onContextMenu}
    >
      <div className="diffcard-row diffcard-row-title">
        <span className="diffcard-title" title={title}>{title}</span>
        {/* AG-TASK-01 F1b：批次徽标（第 x/y 批）。 */}
        {diff.proposalBatch && (
          <span className="diffcard-badge diffcard-batch" title={`提案批次 ${diff.proposalBatch.id}`}>
            修改 {diff.proposalBatch.groupIndex}/{diff.proposalBatch.groupCount}
          </span>
        )}
        <span
          className="diffcard-badge"
          title={isSuperseded && supersededById ? `已被 ${supersededById} 合并覆盖` : undefined}
        >
          {isSuperseded ? "已合并覆盖" : STATE_BADGE[state]}
        </span>
      </div>
      {hasLocation && (
        <div className="diffcard-row diffcard-row-location">
          <span className="diffcard-location" title={locationText}>{locationText}</span>
          {canLocate && (
            <button type="button" className="ghost diffcard-locate" onClick={onLocate}>
              {isDocScopeOnly ? "打开文档" : "定位"}
            </button>
          )}
        </div>
      )}

      <div
        ref={previewRef}
        className={canExpand ? "diffcard-preview-toggle" : undefined}
        role={canExpand ? "button" : undefined}
        tabIndex={canExpand ? 0 : undefined}
        aria-expanded={canExpand ? expanded : undefined}
        aria-label={canExpand ? (expanded ? "收起详情" : "展开详情") : undefined}
        onClick={canExpand ? () => setExpanded((v) => !v) : undefined}
        onKeyDown={canExpand ? (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setExpanded((v) => !v);
          }
        } : undefined}
      >
        {showUdeStylePreview && udeSummary ? (
          <div className="diffcard-ude-summary">
            <div className="diffcard-ude-headline" title={udeSummary.compactHeadline}>
              {udeSummary.compactHeadline}
            </div>
            {udeSummary.compactTags.length > 0 && (
              <div className="diffcard-styles">
                {udeSummary.compactTags.map((tag, idx) => (
                  <span key={idx} className="diffcard-style-tag">{tag}</span>
                ))}
                {udeSummary.totalOps > udeSummary.compactTags.length && (
                  <span className="diffcard-style-tag diffcard-style-tag-more">
                    共 {udeSummary.totalOps} 项 · 点击展开
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="diffcard-row diffcard-row-before">
              <span className="diffcard-mark">-</span>
              <span className="diffcard-line diffcard-before" title={readableBefore || "（空）"}>{beforeView}</span>
            </div>
            <div className="diffcard-row diffcard-row-after">
              <span className="diffcard-mark">+</span>
              <span className="diffcard-line diffcard-after" title={readableAfter || "（空）"}>{afterView}</span>
            </div>
          </>
        )}
      </div>

      {(
        ((state === "pending" || state === "conflict" || state === "expired" || state === "error") && !readonly)
        || busy
        || Boolean(inlineStatus)
      ) && (
        <div className="diffcard-row diffcard-row-actions">
          <div className="diffcard-actions">
            {state === "pending" && !readonly && (
              <>
                <button
                  className="diffcard-accept"
                  disabled={previewQueued || acting}
                  title={previewQueued ? "等待编辑器完成预览后才能接受" : undefined}
                  onClick={() => runCardAction(doAcceptDiff)}
                >
                  {previewQueued ? "预览准备中…" : "接受 ⏎"}
                </button>
                <button className="ghost" disabled={acting} onClick={() => runCardAction(doRejectDiff)}>拒绝 ⌫</button>
              </>
            )}
            {state === "conflict" && !readonly && (
              <>
                <button className="diffcard-accept" disabled>接受 ⏎</button>
                <button className="ghost" disabled={acting} onClick={() => runCardAction(doRejectDiff)}>拒绝 ⌫</button>
              </>
            )}
            {state === "expired" && !readonly && (
              <>
                {isSuperseded ? (
                  hasSupersedingCard && (
                    <button type="button" className="ghost" onClick={onJumpSuperseded}>
                      查看后续修改
                    </button>
                  )
                ) : (
                  <button
                    disabled={acting || turnBusy}
                    title={turnBusy ? "当前有进行中的回合或待决策项，请稍后再试" : undefined}
                    onClick={() => {
                      if (selectSessionTurnState(agStore.getSnapshot(), diff.sessionId).turnBusy) return;
                      runCardAction(async () => {
                        const target = diff.relPath ? `文档 ${diff.relPath}` : "当前文档";
                        const loc = diff.locationLabel ? `（${diff.locationLabel}）` : "";
                        if (selectSessionTurnState(agStore.getSnapshot(), diff.sessionId).turnBusy) return;
                        const prompt = `请基于最新文档状态，重新生成针对${target}${loc}「${title}」的修改建议。`;
                        if (isFloating && diff.sessionId) {
                          await dispatchFloatAction({
                            type: "startTurn",
                            sessionId: diff.sessionId,
                            prompt,
                            opts: { targetSessionId: diff.sessionId },
                          });
                        } else {
                          await startTurn(prompt, {
                            targetSessionId: diff.sessionId,
                          });
                        }
                      });
                    }}
                  >
                    重新生成
                  </button>
                )}
                <button
                  className="ghost"
                  disabled={acting}
                  onClick={() => {
                    if (isFloating) void dispatchFloatAction({ type: "dismissExpiredDiff", diffId });
                    else deStore.dismissExpired(diffId);
                  }}
                >
                  关闭
                </button>
              </>
            )}
            {state === "error" && !readonly && (
              <>
                {canRetryError
                  ? <button disabled={acting} onClick={() => runCardAction(doAcceptDiff)}>重试 ↻</button>
                  : <span className="diffcard-status diffcard-status-error">需重新生成修改建议</span>}
                <button className="ghost" disabled={acting} onClick={() => runCardAction(doRejectDiff)}>
                  {canRetryError ? "拒绝" : "关闭"}
                </button>
              </>
            )}
            {busy && <button disabled>处理中…</button>}
          </div>
          {state === "applying" && <span className="diffcard-progress"><span /></span>}
          {inlineStatus && <span className={`diffcard-status diffcard-status-${detail?.tone ?? "muted"}`}>{inlineStatus}</span>}
        </div>
      )}

      {expanded && (
        <div ref={detailRef} className="diffcard-detail">
          <div className="diffcard-detail-line diffcard-detail-before">
            <span className="diffcard-mark">-</span>
            <pre>{readableBefore || "（空）"}</pre>
          </div>
          <div className="diffcard-detail-line diffcard-detail-after">
            <span className="diffcard-mark">+</span>
            <pre>{readableAfter || "（空）"}</pre>
          </div>
          {/* 样式变更摘要（PI-ED-11 · 裁定 D-3 方案A：回合样式修改经本卡裁决呈现） */}
          {hasStyleOps && (
            <div className="diffcard-styles">
              {diff.styleOps?.map((s, i) => (
                <span key={i} className="diffcard-style-tag">{s}</span>
              ))}
            </div>
          )}
          {hasBlockOps && (
            <div className="diffcard-block-ops">
              {blockDetails.map((operation) => (
                <div key={operation.key} className="diffcard-block-operation">
                  <strong>
                    {operation.blockId} · {operation.nodeType}
                    {operation.op === "delete_node" ? "（删除）" : ""}
                    {operation.placement ? `（${operation.placement}）` : ""}
                  </strong>
                  <div className="diffcard-detail-line diffcard-detail-before">
                    <span className="diffcard-mark">-</span>
                    <pre>{operation.before || "（空）"}</pre>
                  </div>
                  <div className="diffcard-detail-line diffcard-detail-after">
                    <span className="diffcard-mark">+</span>
                    <pre className={operation.op === "delete_node" ? "diffcard-deleted" : undefined}>{operation.after || "（空）"}</pre>
                  </div>
                </div>
              ))}
            </div>
          )}
          {hasTableOps && (
            <div className="diffcard-table-ops">
              <div className="diffcard-table-shape">
                {diff.tableBefore ? `${diff.tableBefore.rows}×${diff.tableBefore.columns}` : "表格"}
                {diff.tableAfter ? ` → ${diff.tableAfter.rows}×${diff.tableAfter.columns}` : ""}
              </div>
              {diff.tableOps?.map((operation, index) => (
                <span key={index} className="diffcard-style-tag">{operation}</span>
              ))}
              {tableDetails.map((detail, index) => (
                <div key={index} className="diffcard-table-detail">{detail}</div>
              ))}
              {tableShadingDetails.map((detail, index) => (
                <div key={index} className="diffcard-table-shading-detail">
                  <span className="diffcard-table-shading-label">{detail.label}</span>
                  <span
                    className={`diffcard-table-shading-swatch${detail.before ? "" : " is-empty"}`}
                    style={detail.before ? { backgroundColor: detail.before } : undefined}
                    aria-label={`原底纹 ${detail.before ?? "无"}`}
                  />
                  <code>{detail.before ?? "无底纹"}</code>
                  <span aria-hidden="true">→</span>
                  <span
                    className={`diffcard-table-shading-swatch${detail.after ? "" : " is-empty"}`}
                    style={detail.after ? { backgroundColor: detail.after } : undefined}
                    aria-label={`新底纹 ${detail.after ?? "无"}`}
                  />
                  <code>{detail.after ?? "无底纹"}</code>
                </div>
              ))}
            </div>
          )}
          {hasUdeBatch && udeSummary && (
            <div className="diffcard-ude-ops">
              <div className="diffcard-ude-ops-head">
                {udeSummary.compactHeadline}
              </div>
              {udeSummary.items.map((item, idx) => (
                <div key={idx} className="diffcard-ude-op-item">
                  <span className="diffcard-ude-op-label">{item.label}</span>
                  {item.target && !item.label.includes(item.target) && (
                    <span className="diffcard-ude-op-target">{item.target}</span>
                  )}
                </div>
              ))}
              {udeSummary.totalOps > udeSummary.items.length && (
                <div className="diffcard-ude-op-more">
                  其余 {udeSummary.totalOps - udeSummary.items.length} 项已折叠
                </div>
              )}
            </div>
          )}
          {hasImageOps && (
            <div className="diffcard-image-ops">
              <div className="diffcard-image-counts">
                图片实例：{diff.imageBefore?.length ?? "待解析"} → {diff.imageAfter?.length ?? "待应用"}
              </div>
              {imageDetails.map((operation, index) => (
                <div key={index} className="diffcard-image-operation">
                  <strong>{operation.title}</strong>
                  {operation.details.map((detail, detailIndex) => (
                    <div key={detailIndex} className="diffcard-image-detail">{detail}</div>
                  ))}
                </div>
              ))}
              {!imageDetails.length && diff.imageOps?.map((operation, index) => (
                <span key={index} className="diffcard-style-tag">{operation}</span>
              ))}
            </div>
          )}
        </div>
      )}
      {ctxMenu && (
        <SurfaceContextMenu
          surface="diff.card"
          context={{ target: ctxMenu.target }}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          ariaLabel="修改卡操作"
        />
      )}
    </div>
  );
});
