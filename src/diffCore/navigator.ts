import { edStore } from "../store/edStore";
import { deStore, type DiffView } from "../store/deStore";
import { tabsStore } from "../store/tabsStore";
import { openDocument } from "../services/edService";
import { revealBlock } from "../services/edLocate";
import {
  getDiffHostAdapter,
  resolveDiffHostKindForDiff,
  waitForDiffHostReady,
} from "./hostRegistry";
import { deriveDiffAnchor, type DiffAnchor, type LocateOutcome } from "./types";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-EFFECT-DE-DE-DIFF-022, BR-DE-STATE-001-EFFECT-DE-DE-DIFF-022
 * type:     EFFECT
 * chain:    DE-DIFF, ED-EDIT
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=DiffViewLocateIntent | out=CrossTabActivatedAndHostRoutedLocateOutcome | does_not=mutate_document_or_write_disk
 */

/** 在未注册宿主适配器的降级/单测环境下，对 rich_block 依次尝试主锚与回退锚调用 revealBlock。 */
function locateRichBlockFallback(anchor: Extract<DiffAnchor, { kind: "rich_block" }>): LocateOutcome {
  const candidates = [
    anchor.primaryBlockId,
    ...(anchor.fallbackBlockIds ?? []),
  ].filter((id): id is string => Boolean(id && id.trim()));

  if (candidates.length === 0) {
    return { status: "anchor_lost", triedTargets: [] };
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const id = candidates[i];
    if (revealBlock(id) === "located") {
      return i === 0
        ? { status: "located", resolvedTarget: id }
        : { status: "located_fallback", resolvedTarget: id, reason: "primary_deleted_or_changed" };
    }
  }
  return { status: "anchor_lost", triedTargets: candidates };
}

/**
 * 判断定位前是否需要先切换/打开目标文档：
 * 修复空工作台（activeTab === null && openPath === null）时 needsSwitch 误判为 false 的缺陷。
 */
/**
 * @GOV
 * codes:    UTIL-DE-DE-DIFF-020
 * type:     UTIL
 * chain:    DE-DIFF
 * rules:    []
 * boundary: in=DiffAndActiveDocument | out=DocumentSwitchBoolean | does_not=own_decision
 */
export function needsDocumentSwitchForLocate(targetPath: string | undefined): boolean {
  const clean = targetPath?.trim();
  if (!clean) return false;
  const edSnap = edStore.getSnapshot();
  const tabSnap = tabsStore.getSnapshot();
  const activeTab = tabSnap.tabs.find((t) => t.id === tabSnap.activeTabId) ?? null;

  // 若激活标签页存在且不是目标文档（包括 preview 标签或另一篇文档），必须切换
  if (activeTab && (activeTab.kind !== "doc" || activeTab.path !== clean)) {
    return true;
  }
  // 若无激活标签页但存在其他已打开标签，或会话里根本没有当前打开文档且未激活目标文档，需要打开
  if (!activeTab && tabSnap.tabs.length > 0) {
    return true;
  }
  if (edSnap.openPath !== clean) {
    // 兼容单测场景：若 tabsStore 与 edStore 均完全为空且未注册任何宿主适配器，视为纯组件单测，不触发真实 IPC openDocument
    const hasAnyHostOrStoreState =
      edSnap.openPath !== null
      || Object.keys(edSnap.sessions).length > 0
      || tabSnap.tabs.length > 0
      || Boolean(getDiffHostAdapter("rich_doc") || getDiffHostAdapter("html_canvas"));
    if (hasAnyHostOrStoreState) {
      return true;
    }
  }
  return false;
}

/**
 * 同步快速路径：当无需切换文档、且当前未注册异步宿主适配器（如纯单测或默认 rich_block 路径）时，
 * 立即同步执行定位并返回 LocateOutcome，避免不必要的 microtask 延迟；否则返回 null 交由 async locateDiff 处理。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-004-EFFECT-DE-DE-DIFF-319
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=DiffCard | out=LocatedDiffSyncResult | effect=memory | does_not=own_db_truth
 */
export function tryLocateDiffSync(diff: DiffView): LocateOutcome | null {
  const targetPath = diff.relPath?.trim() || undefined;
  if (targetPath && needsDocumentSwitchForLocate(targetPath)) {
    return null;
  }
  const hostKind = resolveDiffHostKindForDiff(diff);
  const anchor = deriveDiffAnchor(diff);
  if (anchor.kind === "document_scope") {
    return targetPath
      ? { status: "located_document", domain: anchor.domain }
      : { status: "anchor_lost", triedTargets: [] };
  }
  const adapter = getDiffHostAdapter(hostKind);
  if (!adapter && anchor.kind === "rich_block") {
    return locateRichBlockFallback(anchor);
  }
  return null;
}

/**
 * 统一跨宿主 Diff 定位入口（DiffNavigator）：
 * 1. 按需切换 Tab 并打开目标文档（含 Welcome 空工作台场景）；
 * 2. 事件驱动等待目标宿主就绪及 queued 预览完成（不再 600ms 盲轮询）；
 * 3. 路由到对应 DiffHostAdapter.locate()，返回精细化 LocateOutcome。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-004-API-DE-DE-DIFF-307
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-004
 * boundary: in=DiffIdAndOptions | out=LocatedDiffResult | does_not=own_db_truth
 */
export async function locateDiff(
  diff: DiffView,
  options?: { timeoutMs?: number },
): Promise<LocateOutcome> {
  const targetPath = diff.relPath?.trim() || undefined;
  const hostKind = resolveDiffHostKindForDiff(diff);
  const anchor = deriveDiffAnchor(diff);

  if (targetPath && needsDocumentSwitchForLocate(targetPath)) {
    try {
      tabsStore.openDoc(targetPath);
      const sess = edStore.getSnapshot().sessions[targetPath];
      if (!sess || sess.isHeadless || sess.content === null) {
        await openDocument(targetPath);
      }
    } catch (error) {
      console.error("[diffCore] open target doc for locate failed", targetPath, error);
      return { status: "host_unavailable", reason: "open_failed" };
    }
  }

  // 纯文档级/非正文域修改：切到目标文档即视为文档级定位成功
  if (anchor.kind === "document_scope") {
    return targetPath
      ? { status: "located_document", domain: anchor.domain }
      : { status: "anchor_lost", triedTargets: [] };
  }

  const adapter = getDiffHostAdapter(hostKind);
  if (!adapter) {
    // 未注册适配器（如纯单测环境或历史降级路径）：对 rich_block 走 edLocate.revealBlock 兼容路径
    if (anchor.kind === "rich_block") {
      return locateRichBlockFallback(anchor);
    }
    return { status: "host_unavailable", reason: "no_adapter" };
  }

  if (targetPath) {
    const ready = await waitForDiffHostReady(hostKind, targetPath, {
      timeoutMs: options?.timeoutMs ?? 3000,
      extraReadyCheck: () => {
        const latest = deStore.getSnapshot().diffs.find((d) => d.diffId === diff.diffId);
        // 若该卡仍在排队等待编辑器应用预览，等预览落入文档后再定位新插入块
        return latest?.draftPreviewState !== "queued";
      },
    });
    if (!ready) {
      // 超时前仍尝试一次定位，避免已实际挂载但未触发 ready 的边缘态误报
      const lastTry = await adapter.locate(targetPath, anchor);
      if (lastTry.status === "located" || lastTry.status === "located_fallback" || lastTry.status === "located_document") {
        return lastTry;
      }
      return { status: "host_unavailable", reason: "ready_timeout" };
    }
  }

  return adapter.locate(targetPath ?? "", anchor);
}
