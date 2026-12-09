import { deStore, parseSupersededByDiffId, type DiffView } from "../store/deStore";
import { resolveDiffHostKindForDiff } from "./hostRegistry";
import { extractDiffTargetBlockIds } from "./coordinator";
import { deriveDiffAnchor, type DiffAnchor, type DiffHostKind } from "./types";
import { summarizeUdeBatch } from "./udeSummary";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DE-DE-DIFF-024, BR-AG-DATA-008-API-DE-DE-DIFF-024
 * type:     API
 * chain:    DE-DIFF, AG-TURN
 * rules:    BR-DE-DATA-001, BR-AG-DATA-008
 * term_ref: TERM-DE-001, TERM-DE-003, TERM-AG-020
 * boundary: in=DeStoreDiffCollectionAndOptionalFilter | out=HostAgnosticAgentDiffAwarenessSnapshot | does_not=mutate_document_or_expose_full_body
 */

const SUMMARY_MAX_CHARS = 120;
const INTERNAL_BLOCK_PREFIX_RE = /^(?:b_[a-z0-9_-]+|new_block_[a-z0-9_-]+|new_\d+|blk_[a-z0-9_-]+):\s*/i;
const HTML_TAG_RE = /<[^>]+>/g;

export interface AgentDiffAwarenessItem {
  diffId: string;
  relPath: string;
  hostKind: DiffHostKind;
  state: DiffView["state"];
  draftApplied: boolean;
  anchor: DiffAnchor;
  createdBlockIds: string[];
  affectedTargets: string[];
  locationLabel: string;
  beforeSummary: string;
  afterSummary: string;
  taskRunId?: string;
}

export interface ProjectAgentDiffAwarenessOptions {
  relPath?: string;
  sessionId?: string;
  onlyPending?: boolean;
  includeReadonly?: boolean;
  limit?: number;
}

function extractPmJsonPlainText(raw: string): string | null {
  const trimmed = raw.trimStart();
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

/** 将 diff 的 before/after 压缩为供 Agent 感知的短纯文本摘要（去 PM JSON、去标签、去内部块前缀、限长 120 字）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-003
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffText | out=AgentDiffSummary | does_not=own_decision
 */
export function summarizeDiffTextForAgent(raw: string | undefined | null, maxChars = SUMMARY_MAX_CHARS): string {
  if (!raw) return "";
  const pmText = extractPmJsonPlainText(raw);
  const source = pmText !== null ? pmText : raw;
  const cleaned = source
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(HTML_TAG_RE, " ")
    .split("\n")
    .map((line) => line.trim().replace(INTERNAL_BLOCK_PREFIX_RE, ""))
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}…` : cleaned;
}

/** 统一产出单条 Diff 的 before/after 短摘要：空 PM JSON 归一化为空串，纯样式/UDE 非内容域修改确保 beforeSummary !== afterSummary。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-004
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffPair | out=AgentDiffPairSummary | does_not=own_decision
 */
export function summarizeDiffPairForAgent(
  diff: Pick<DiffView, "before" | "after" | "styleOps" | "udeBatchPayload">,
  maxChars = SUMMARY_MAX_CHARS,
): { beforeSummary: string; afterSummary: string } {
  const beforeSummary = summarizeDiffTextForAgent(diff.before, maxChars);
  let afterSummary = summarizeDiffTextForAgent(diff.after, maxChars);
  if (diff.styleOps?.length && (!afterSummary || afterSummary === beforeSummary)) {
    afterSummary = summarizeDiffTextForAgent(`样式变更：${diff.styleOps.join("、")}`, maxChars);
  } else if (diff.udeBatchPayload?.operations?.length && (!afterSummary || afterSummary === beforeSummary)) {
    afterSummary = summarizeDiffTextForAgent(summarizeUdeBatch(diff.udeBatchPayload).agentSummary, maxChars);
  }
  return { beforeSummary, afterSummary };
}

export interface SupersededDiffLink {
  diffId: string;
  relPath: string;
  supersededByDiffId: string;
  locationLabel: string;
}

/** 投影同文档（或全工作区）因重叠被后序修改覆盖的因果链，供 docx_inspect 与观测账实核对使用。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-005
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffList | out=SupersededDiffLinkList | does_not=own_decision
 */
export function projectSupersededDiffLinks(
  relPath?: string,
  limit = 8,
): SupersededDiffLink[] {
  const targetPath = relPath?.trim();
  const links: SupersededDiffLink[] = [];
  for (const diff of deStore.getSnapshot().diffs) {
    if (!diff.relPath) continue;
    if (targetPath && diff.relPath !== targetPath) continue;
    if (diff.state !== "expired") continue;
    const supersededBy = diff.supersededByDiffId ?? parseSupersededByDiffId(diff.terminalReason);
    if (!supersededBy && diff.expiredReason !== "superseded_by_diff") continue;
    links.push({
      diffId: diff.diffId,
      relPath: diff.relPath,
      supersededByDiffId: supersededBy ?? "",
      locationLabel: diff.locationLabel?.trim() || "",
    });
    if (links.length >= limit) break;
  }
  return links;
}

/**
 * 统一提取 DiffView 新建/拆分出的块 ID（同时覆盖 ude_batch 与 block_ops，不再遗漏 ude_batch）。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-006
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffList | out=CreatedBlockIdSet | does_not=own_decision
 */
export function collectCreatedBlockIdsForAwareness(diff: DiffView): string[] {
  const out: string[] = [];
  const push = (id: unknown) => {
    if (typeof id === "string" && id.trim() && !out.includes(id.trim())) {
      out.push(id.trim());
    }
  };
  for (const op of diff.blockOpsPayload?.operations ?? []) {
    if (op.op !== "insert_before" && op.op !== "insert_after" && op.op !== "append") continue;
    const attrs = op.afterNode && typeof op.afterNode === "object"
      ? (op.afterNode as { attrs?: { blockId?: unknown } }).attrs
      : undefined;
    push(attrs?.blockId);
  }
  if (diff.patchKind === "ude_batch") {
    for (const op of diff.udeBatchPayload?.operations ?? []) {
      if (!op || typeof op !== "object") continue;
      const rec = op as unknown as Record<string, unknown>;
      if (rec.op === "block.insert" && rec.spec && typeof rec.spec === "object") {
        push((rec.spec as Record<string, unknown>).blockId);
      } else if (rec.op === "object.insert_visual") {
        push(rec.blockId);
      } else if (rec.op === "span.split_block") {
        push(rec.newBlockId);
      }
    }
  }
  return out;
}

/** 提取跨宿主受影响目标标识（DOCX/MD 为 blockId，HTML 为 sid:<n>，Sheet 为 sheet!A1，PPTX 为 slide:<n>#<shape>）。 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-007
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffList | out=AffectedTargetList | does_not=own_decision
 */
export function collectAffectedTargetsForAwareness(diff: DiffView, anchor: DiffAnchor): string[] {
  if (anchor.kind === "html_dom") {
    const sids = [anchor.primarySid, ...(anchor.fallbackSids ?? [])].filter(
      (sid): sid is number => typeof sid === "number" && Number.isFinite(sid) && sid > 0,
    );
    return Array.from(new Set(sids)).map((sid) => `sid:${sid}`);
  }
  if (anchor.kind === "sheet_range") {
    return [`${anchor.sheetName || anchor.sheetId}!${anchor.rangeA1}`];
  }
  if (anchor.kind === "pptx_shape") {
    const base = anchor.slideId ?? `slide:${anchor.slideIndex}`;
    return [anchor.shapeId ? `${base}#${anchor.shapeId}` : base];
  }
  if (anchor.kind === "text_line") {
    return [`L${anchor.startLine}-${anchor.endLine}`];
  }
  if (anchor.kind === "document_scope") {
    return anchor.domain ? [`domain:${anchor.domain}`] : ["document"];
  }
  const blockIds = extractDiffTargetBlockIds(diff);
  const created = collectCreatedBlockIdsForAwareness(diff);
  return Array.from(new Set([...blockIds, ...created]));
}

/**
 * 统一 Agent 变更感知投影（DiffCore 唯一出口）：
 * 供 agContextCollector、docx_inspect、html_inspect 及后续 sheet/pptx inspect 共享，
 * 确保 Agent 在任何编辑器模式下都清楚知晓“自己改过哪里、改了什么”。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-008
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffList | out=AgentDiffAwareness | does_not=own_decision
 */
export function projectAgentDiffAwareness(
  options: ProjectAgentDiffAwarenessOptions = {},
): AgentDiffAwarenessItem[] {
  const {
    relPath,
    sessionId,
    onlyPending = true,
    includeReadonly = false,
    limit = 20,
  } = options;
  const targetPath = relPath?.trim();

  const items: AgentDiffAwarenessItem[] = [];
  for (const diff of deStore.getSnapshot().diffs) {
    if (!diff.relPath) continue;
    if (!includeReadonly && diff.readonly === true) continue;
    if (targetPath && diff.relPath !== targetPath) continue;
    if (sessionId && diff.sessionId !== sessionId) continue;
    if (onlyPending && diff.state !== "pending") continue;

    const anchor = deriveDiffAnchor(diff);
    const createdBlockIds = collectCreatedBlockIdsForAwareness(diff).slice(0, 32);
    const affectedTargets = collectAffectedTargetsForAwareness(diff, anchor).slice(0, 32);

    const { beforeSummary, afterSummary } = summarizeDiffPairForAgent(diff);

    items.push({
      diffId: diff.diffId,
      relPath: diff.relPath,
      hostKind: resolveDiffHostKindForDiff(diff),
      state: diff.state,
      draftApplied: diff.draftApplied === true || diff.draftPreviewState === "applied",
      anchor,
      createdBlockIds,
      affectedTargets,
      locationLabel: diff.locationLabel?.trim() || "",
      beforeSummary,
      afterSummary,
      ...(diff.taskRunId ? { taskRunId: diff.taskRunId } : {}),
    });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * 构建 `目标标识 -> pendingDiffId[]` 反向索引，供 docx_inspect(blocks) 与 html_inspect(outline)
 * 直接给被 Agent 修改/新增的节点打标。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-009
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=PendingDiffList | out=PendingDiffTargetIndex | does_not=own_decision
 */
export function buildPendingDiffTargetIndex(relPath: string): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const items = projectAgentDiffAwareness({ relPath, onlyPending: true, limit: 50 });
  for (const item of items) {
    for (const target of item.affectedTargets) {
      const list = index.get(target);
      if (list) {
        if (!list.includes(item.diffId)) list.push(item.diffId);
      } else {
        index.set(target, [item.diffId]);
      }
    }
  }
  return index;
}
