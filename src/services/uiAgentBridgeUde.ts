/**
 * 文档 UDE 桥接处理器（UiUdeBridgeHandlers）
 *
 * EMB-2-1（P1-1）：从 `uiAgentBridge.ts` 拆出的「文档 UDE」子模块，承载
 * DOCX `ude_inspect` / `ude_stage` 与 HTML `html_ude_inspect` / `html_ude_stage`，
 * 以及 `expandHtmlEmbedImageOps` / `expandHtmlEmbedHtmlAssetOps` 两个 HTML 资产展开器。
 * 与具身能力无关，拆分后消除桥接层的跨域耦合。
 */

import { ensureHeadlessSession } from "./edService";
import { isNativeDocxPreview } from "./docService";
import { mediaSrc } from "./prvService";
import { nativeDocxDraftPath } from "./edDraft";
import { edStore } from "../store/edStore";
import { executeEditorUdeTransaction, extractActiveEditorLayoutMetrics, getEditorUdeState, lintEditorDocx, prepareUdeVisualOperations, projectEditorDocxBlocks, projectEditorDocxOverview, queryEditorDocxBlocks, queryEditorDocxSpans, queryEditorDocxTableCells } from "./edUdeBridge";
import { inspectHtmlDocument, stageHtmlEditTransaction, type HtmlInspectMode } from "./edHtmlUdeBridge";
import { type HtmlUdeOp } from "../htmlUde";
import { lintDocxUniversalState, projectLayoutGeometryFeedback } from "../docxUde";
import { pinUdeOperationIds } from "../docxUde/blockAndObjectOps";
import { buildPendingDiffTargetIndex, projectAgentDiffAwareness, projectSupersededDiffLinks } from "../diffCore";
import type { BlockQueryFilter, ProjectBlocksOptions, SpanQueryFilter, TableCellQueryFilter, UdeOperation } from "../docxUde";
import type { UiBridgeRequestV1, UiBridgeResponseV1 } from "./uiAgentBridge";

/** 执行文档 UDE 桥接 op；返回 null 表示非本模块负责的 op。 */
/**
 * @GOV
 * codes:    BR-SYS-DATA-009-EFFECT-SYS-SYS-UI-BRIDGE-021
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-009
 * boundary: in=UdeBridgeOperation | out=UdeBridgeOpResult | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-009
 */
export async function executeUiUdeBridgeOp(
  req: UiBridgeRequestV1,
): Promise<UiBridgeResponseV1 | null> {
    if (req.op === "ude_inspect") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      if (!relPath) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_REL_PATH_REQUIRED", message: "ude_inspect 缺少 relPath 参数", retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      // G-2: 原生 .docx 经 ensureHeadlessSession 派生到同目录 *.draft.docx，须使用解析后的 targetPath
      let targetPath = relPath;
      if (!getEditorUdeState(targetPath)) {
        const snap = await ensureHeadlessSession(relPath);
        if (snap?.relPath) {
          targetPath = snap.relPath;
        } else if (isNativeDocxPreview(relPath)) {
          targetPath = nativeDocxDraftPath(relPath);
        }
      }
      const liveState = getEditorUdeState(targetPath);
      const liveMeta = liveState
        ? { docRevision: liveState.docRevision, contentHash: liveState.contentHash }
        : {};
      const pendingDiffs = projectAgentDiffAwareness({ relPath: targetPath, onlyPending: true });
      const supersededDiffs = projectSupersededDiffLinks(targetPath);
      const pendingDiffMeta = {
        ...(pendingDiffs.length > 0 ? { pendingDiffs } : {}),
        ...(supersededDiffs.length > 0 ? { supersededDiffs } : {}),
      };
      const mode = typeof req.args?.mode === "string" ? req.args.mode : "overview";
      let payload: unknown;
      if (mode === "overview") {
        const overview = projectEditorDocxOverview(targetPath);
        payload = overview ? { ...overview, ...pendingDiffMeta } : null;
      } else if (mode === "blocks") {
        const opts = (req.args?.options && typeof req.args.options === "object"
          ? req.args.options
          : {}) as ProjectBlocksOptions;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const hasBlockFilter = Array.isArray(opts.blockIds) && opts.blockIds.length > 0;
        const startIndex = typeof opts.startIndex === "number" && opts.startIndex >= 0 ? opts.startIndex : 0;
        const effectiveLimit = !hasBlockFilter && opts.limit === undefined ? 40 : opts.limit;
        const allMatching = projectEditorDocxBlocks(targetPath, {
          ...opts,
          startIndex: 0,
          limit: undefined,
        });
        const totalBlocks = allMatching.length;
        const rawBlocks = hasBlockFilter
          ? allMatching
          : effectiveLimit !== undefined
            ? allMatching.slice(startIndex, startIndex + effectiveLimit)
            : allMatching.slice(startIndex);
        const blocks = targetIdx
          ? rawBlocks.map((b) => {
              const hit = targetIdx.get(b.blockId);
              return hit?.length ? { ...b, pendingDiffIds: hit } : b;
            })
          : rawBlocks;
        const hasMore = !hasBlockFilter && startIndex + blocks.length < totalBlocks;
        payload = {
          ...liveMeta,
          ...pendingDiffMeta,
          totalBlocks,
          returnedCount: blocks.length,
          hasMore,
          ...(hasMore ? { nextStartIndex: startIndex + blocks.length } : {}),
          blocks,
        };
      } else if (mode === "query_blocks") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as BlockQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxBlocks(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.blockId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "query_spans") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as SpanQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxSpans(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.blockId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "query_table_cells") {
        const filter = (req.args?.filter && typeof req.args.filter === "object"
          ? req.args.filter
          : {}) as TableCellQueryFilter;
        const targetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(targetPath) : null;
        const rawHits = queryEditorDocxTableCells(targetPath, filter);
        const hits = targetIdx
          ? rawHits.map((h) => {
              const hit = targetIdx.get(h.tableId);
              return hit?.length ? { ...h, pendingDiffIds: hit } : h;
            })
          : rawHits;
        payload = { ...liveMeta, ...pendingDiffMeta, hits };
      } else if (mode === "lint") {
        const lintReport = lintEditorDocx(targetPath);
        payload = lintReport ? { ...liveMeta, ...lintReport } : null;
      } else {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "UDE_INSPECT_MODE_INVALID",
            message: `不支持的 ude_inspect mode: ${mode}（可选 overview/blocks/query_blocks/query_spans/query_table_cells/lint）`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      if (payload === null) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_SESSION_UNAVAILABLE", message: `无法加载 DOCX 2.0 会话: ${targetPath}`, retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload,
        deferredByUserLock: false,
      };
    }

    if (req.op === "ude_stage") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      const operations = Array.isArray(req.args?.operations) ? (req.args.operations as UdeOperation[]) : null;
      if (!relPath || !operations || operations.length === 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: { code: "UDE_STAGE_ARGS_INVALID", message: "ude_stage 必须提供 relPath 与非空 operations 数组", retriable: false, reauth_required: false },
          deferredByUserLock: false,
        };
      }
      // G-2: 解析原生 .docx → *.draft.docx 映射后的实际会话路径
      let targetPath = relPath;
      if (!getEditorUdeState(targetPath)) {
        const snap = await ensureHeadlessSession(relPath);
        if (snap?.relPath) {
          targetPath = snap.relPath;
        } else if (isNativeDocxPreview(relPath)) {
          targetPath = nativeDocxDraftPath(relPath);
        }
      }
      const preUdeState = getEditorUdeState(targetPath);
      const edSnapBefore = edStore.getSnapshot();
      const edSessBefore = edSnapBefore.sessions[targetPath];
      const dryRun = Boolean(req.args?.dryRun);
      const expectedRevision = typeof req.args?.expectedRevision === "number"
        ? req.args.expectedRevision
        : typeof req.args?.expectedDocRevision === "number"
          ? req.args.expectedDocRevision
          : undefined;
      const rawExpectedContentHash = typeof req.args?.expectedContentHash === "string"
        ? req.args.expectedContentHash.trim()
        : undefined;
      // AG-TBL-04: 若模型传入了系统提示词 openDocs 里的 edStore.contentHash（非 doc-v1-* 格式），
      // 且其与当前活跃会话的实时 contentHash 严格相等，说明文档未过期，归一化为 UDE 实时哈希避免误报 STALE_DOCUMENT。
      const expectedContentHash = rawExpectedContentHash
        && !rawExpectedContentHash.startsWith("doc-v1-")
        && edSessBefore?.contentHash
        && rawExpectedContentHash === edSessBefore.contentHash
        && preUdeState?.contentHash
        ? preUdeState.contentHash
        : rawExpectedContentHash || undefined;
      const preparedVisuals = await prepareUdeVisualOperations(operations, targetPath);
      if (!preparedVisuals.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: { diagnostic: preparedVisuals.error },
          error: {
            code: `UDE_${preparedVisuals.error.code}`,
            message: preparedVisuals.error.message,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const effectiveOperations = preUdeState
        ? pinUdeOperationIds(preUdeState.editorState.doc, preparedVisuals.operations)
        : preparedVisuals.operations;
      const staged = executeEditorUdeTransaction(targetPath, {
        operations: effectiveOperations,
        expectedRevision,
        expectedContentHash,
        commitMode: dryRun ? "dry_run" : "stage",
      });
      if (!staged.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: {
            diagnostic: staged.error,
            ...(staged.diagnostics && staged.diagnostics.length > 0
              ? { diagnostics: staged.diagnostics }
              : {}),
          },
          error: {
            code: `UDE_${staged.error.code}`,
            message: staged.error.message,
            retriable: staged.error.code === "STALE_DOCUMENT",
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      // 诚实边界守卫：拦截尚未接入 OOXML 落盘持久化的纯内存非内容域，禁止静默返回 ok:true 后保存丢数
      const UNPERSISTED_DOMAIN_PREFIXES = ["theme:", "numbering:", "bookmark:", "revision:", "asset:"];
      const unpersistedDomains = staged.affectedDomains.filter((d) =>
        UNPERSISTED_DOMAIN_PREFIXES.some((prefix) => d.startsWith(prefix)),
      );
      if (unpersistedDomains.length > 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: {
            diagnostic: {
              code: "DOMAIN_PERSISTENCE_UNSUPPORTED",
              message: `以下非内容域当前尚未接入 DOCX 2.0 磁盘持久化（${unpersistedDomains.join(", ")}），为避免保存后静默丢数，已拒绝暂存。`,
              reason: "unpersisted_side_domain",
              unpersistedDomains,
            },
          },
          error: {
            code: "UDE_DOMAIN_PERSISTENCE_UNSUPPORTED",
            message: `非内容域 ${unpersistedDomains.join(", ")} 尚未接入 DOCX 2.0 磁盘写回，拒绝静默吞掉修改。`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const liveLayoutMetrics = extractActiveEditorLayoutMetrics(targetPath);
      const liveLayoutFeedback = liveLayoutMetrics
        ? projectLayoutGeometryFeedback(staged.nextState, liveLayoutMetrics)
        : undefined;
      const postLint = lintDocxUniversalState(staged.nextState, liveLayoutFeedback);
      // G-1 / G-6: 回传真实的 draftMode / snapshotSource / baseSessionVersion / baseContentHash / prevContentHash
      const edSnap = edStore.getSnapshot();
      const edSess = edSnap.sessions[targetPath];
      const draftMode = edSnap.openPath === targetPath
        ? "current_editor"
        : edSess?.isHeadless
          ? "headless_session"
          : "open_session";
      const snapshotSource = draftMode === "current_editor"
        ? "active_editor"
        : draftMode === "headless_session"
          ? "headless_editor_session"
          : "open_editor_session";
      const liveRevision = preUdeState?.docRevision ?? staged.prevRevision;
      const liveContentHash = preUdeState?.contentHash ?? null;
      // 计算点击「定位」时在变更后文档中依然存活的锚点 blockId（纯 block.delete 时回退到相邻存活兄弟块）
      const survivingIds = new Set<string>();
      staged.nextState.editorState.doc.descendants((node) => {
        if (typeof node.attrs?.blockId === "string" && node.attrs.blockId) {
          survivingIds.add(node.attrs.blockId);
        }
      });
      let locateBlockId: string | null = staged.affectedBlockIds.find((id) => survivingIds.has(id)) ?? null;
      if (!locateBlockId && preUdeState && staged.affectedBlockIds.length > 0) {
        const deletedSet = new Set(staged.affectedBlockIds);
        const topLevelIds: string[] = [];
        preUdeState.editorState.doc.forEach((child) => {
          if (typeof child.attrs?.blockId === "string" && child.attrs.blockId) {
            topLevelIds.push(child.attrs.blockId);
          }
        });
        const firstDelIdx = topLevelIds.findIndex((id) => deletedSet.has(id));
        if (firstDelIdx >= 0) {
          for (let i = firstDelIdx - 1; i >= 0; i -= 1) {
            if (survivingIds.has(topLevelIds[i])) {
              locateBlockId = topLevelIds[i];
              break;
            }
          }
          if (!locateBlockId) {
            for (let i = firstDelIdx + 1; i < topLevelIds.length; i += 1) {
              if (survivingIds.has(topLevelIds[i])) {
                locateBlockId = topLevelIds[i];
                break;
              }
            }
          }
        }
      }
      const didMutate =
        !dryRun &&
        (staged.contentHash !== liveContentHash ||
          staged.affectedBlockIds.length > 0 ||
          staged.affectedDomains.length > 0);
      // UDE stage 模式自身不递增 docRevision（state.ts 仅 apply 时 +1），但预览落入编辑器后
      // v2SessionStore.withDocxV2AtomicRevision 严格递增 +1；此处回传 postEditRevision 使
      // next_base 与 postEditContentHash 同属预览后版本，根治连环 UDE_STALE_DOCUMENT。
      const postEditRevision = didMutate
        ? Math.max(staged.nextRevision, liveRevision + 1)
        : liveRevision;
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: {
          targetPath,
          draftMode,
          snapshotSource,
          baseSessionVersion: edSess?.sessionVersion ?? null,
          // edStore.applyOpenSessionDiff 校验 LogicalState 短哈希（edSess.contentHash），
          // 不可用 UDE doc-v1-* 哈希覆盖，否则后台已打开的 BDocx 会触发 ED_OPEN_SESSION_BASE_MISMATCH。
          baseContentHash: edSess?.contentHash ?? liveContentHash ?? null,
          prevContentHash: liveContentHash,
          currentRevision: liveRevision,
          currentContentHash: liveContentHash,
          postEditContentHash: staged.contentHash,
          commitMode: staged.commitMode,
          prevRevision: staged.prevRevision,
          nextRevision: postEditRevision,
          docRevision: postEditRevision,
          // AG-TBL-04: dryRun 未改变文档状态，contentHash 保持实时文档哈希，避免后续正式提交误传试算后哈希触发 STALE_DOCUMENT
          contentHash: dryRun ? (liveContentHash ?? staged.contentHash) : staged.contentHash,
          ...(dryRun
            ? { lockHint: "dryRun 未修改文档；正式提交请沿用 currentRevision/currentContentHash（或省略乐观锁字段），勿传 postEditContentHash。" }
            : {}),
          preparedOperations: effectiveOperations,
          ...(locateBlockId ? { locateBlockId } : {}),
          affectedBlockIds: staged.affectedBlockIds,
          affectedDomains: staged.affectedDomains,
          highlights: staged.highlights,
          ...(staged.diagnostics && staged.diagnostics.length > 0 ? { diagnostics: staged.diagnostics } : {}),
          lint: {
            ok: postLint.ok,
            score: postLint.score,
            counts: postLint.counts,
            issues: postLint.issues.slice(0, 12),
          },
        },
        deferredByUserLock: false,
      };
    }

    if (req.op === "html_ude_inspect") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      if (!relPath) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_REL_PATH_REQUIRED",
            message: "html_ude_inspect 缺少 relPath 参数",
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const rawMode = typeof req.args?.mode === "string" ? req.args.mode : "overview";
      const validModes = new Set<HtmlInspectMode>([
        "overview",
        "outline",
        "query",
        "read_node",
        "runtime_check",
      ]);
      if (!validModes.has(rawMode as HtmlInspectMode)) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_INSPECT_MODE_INVALID",
            message: `不支持的 html_ude_inspect mode: ${rawMode}`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const options =
        req.args?.options && typeof req.args.options === "object" && !Array.isArray(req.args.options)
          ? (req.args.options as Record<string, unknown>)
          : {};
      const payload = await inspectHtmlDocument(relPath, rawMode as HtmlInspectMode, options);
      if (!payload) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_SESSION_UNAVAILABLE",
            message: `无法加载 HTML-UDE 会话: ${relPath}`,
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload,
        deferredByUserLock: false,
      };
    }

    if (req.op === "html_ude_stage") {
      const relPath = typeof req.args?.relPath === "string" ? req.args.relPath.trim() : "";
      const operations = Array.isArray(req.args?.operations)
        ? (req.args.operations as HtmlUdeOp[])
        : null;
      if (!relPath || !operations || operations.length === 0) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_STAGE_ARGS_INVALID",
            message: "html_ude_stage 必须提供 relPath 与非空 operations 数组",
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      let expandedOperations: HtmlUdeOp[];
      try {
        const withImages = await expandHtmlEmbedImageOps(operations);
        expandedOperations = await expandHtmlEmbedHtmlAssetOps(withImages);
      } catch (error) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          error: {
            code: "HTML_UDE_EMBED_IMAGE_FAILED",
            message: error instanceof Error ? error.message : String(error),
            retriable: false,
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      const staged = await stageHtmlEditTransaction(relPath, {
        operations: expandedOperations,
        expectedRevision:
          typeof req.args?.expectedRevision === "number" ? req.args.expectedRevision : undefined,
        expectedContentHash:
          typeof req.args?.expectedContentHash === "string"
            ? req.args.expectedContentHash.trim() || undefined
            : undefined,
        dryRun: Boolean(req.args?.dryRun),
      });
      if (!staged.ok) {
        return {
          callId: req.callId,
          turnId: req.turnId,
          ok: false,
          payload: { diagnostic: staged.error },
          error: {
            code: `HTML_UDE_${staged.error.code}`,
            message: staged.error.message,
            retriable:
              staged.error.code === "STALE_REVISION" || staged.error.code === "HASH_MISMATCH",
            reauth_required: false,
          },
          deferredByUserLock: false,
        };
      }
      return {
        callId: req.callId,
        turnId: req.turnId,
        ok: true,
        payload: staged,
        deferredByUserLock: false,
      };
    }

  return null;
}

const EMBED_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * 把 `embed_image` 展开为 `insert_html`：读取工作区图片资产并内联为 data URL，
 * 保证 HTML 自包含且不把 Base64 回注给模型上下文。
 * 注入 `resolveAssetUrl`/`fetchImpl` 便于单测；生产默认走 `mediaSrc` + `fetch`。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-020
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=HtmlEmbedImageOps | out=ExpandedImageOps | does_not=own_decision
 */
export async function expandHtmlEmbedImageOps(
  operations: HtmlUdeOp[],
  resolveAssetUrl: (relPath: string) => Promise<string> = mediaSrc,
  fetchImpl: typeof fetch = fetch,
  toBase64: (bytes: Uint8Array) => string = (bytes) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  },
): Promise<HtmlUdeOp[]> {
  const expanded: HtmlUdeOp[] = [];
  for (const op of operations) {
    if (op.op !== "embed_image") {
      expanded.push(op);
      continue;
    }
    const source = typeof op.sourceRelPath === "string" ? op.sourceRelPath.trim() : "";
    if (!source) throw new Error("embed_image 需要 sourceRelPath（工作区相对路径）");
    if (/^(https?:|data:|blob:)/i.test(source)) {
      throw new Error("embed_image 只接受工作区相对路径，不接受远程或 data URL");
    }
    const assetUrl = await resolveAssetUrl(source);
    const response = await fetchImpl(assetUrl);
    if (!response.ok) {
      throw new Error(`读取地图资产失败（${source}，HTTP ${response.status}）`);
    }
    const blob = await response.blob();
    if (blob.size > EMBED_IMAGE_MAX_BYTES) {
      throw new Error(`embed_image 资产超过 ${EMBED_IMAGE_MAX_BYTES / (1024 * 1024)}MB 上限`);
    }
    const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const dataUrl = `data:${mime};base64,${toBase64(bytes)}`;
    const attrs = [`src="${dataUrl}"`];
    if (op.alt?.trim()) attrs.push(`alt="${escapeHtmlAttribute(op.alt.trim())}"`);
    if (op.width !== undefined && op.width !== "") attrs.push(`width="${escapeHtmlAttribute(String(op.width))}"`);
    if (op.height !== undefined && op.height !== "") attrs.push(`height="${escapeHtmlAttribute(String(op.height))}"`);
    attrs.push('style="max-width:100%;height:auto"');
    expanded.push({
      op: "insert_html",
      sid: op.sid,
      position: op.position,
      html: `<img ${attrs.join(" ")} />`,
    });
  }
  return expanded;
}

const EMBED_HTML_MAX_CHARS = 2 * 1024 * 1024;

/**
 * 把 `embed_html_asset` 展开为 `insert_html`：内联 `.binder/assets/` 下的自包含 HTML 片段
 * （M3 交互地图），避免把大段 HTML 放进模型上下文。
 */
/**
 * @GOV
 * codes:    UTIL-SYS-SYS-UI-BRIDGE-021
 * type:     UTIL
 * chain:    SYS-UI-BRIDGE
 * rules:    []
 * boundary: in=HtmlEmbedAssetOps | out=ExpandedAssetOps | does_not=own_decision
 */
export async function expandHtmlEmbedHtmlAssetOps(
  operations: HtmlUdeOp[],
  resolveAssetUrl: (relPath: string) => Promise<string> = mediaSrc,
  fetchImpl: typeof fetch = fetch,
): Promise<HtmlUdeOp[]> {
  const expanded: HtmlUdeOp[] = [];
  for (const op of operations) {
    if (op.op !== "embed_html_asset") {
      expanded.push(op);
      continue;
    }
    const source = typeof op.sourceRelPath === "string"
      ? op.sourceRelPath.trim().replace(/\\/g, "/")
      : "";
    if (!source.startsWith(".binder/assets/") || !source.toLowerCase().endsWith(".html")) {
      throw new Error("embed_html_asset 仅接受 .binder/assets/ 下的 .html 片段");
    }
    const assetUrl = await resolveAssetUrl(source);
    const response = await fetchImpl(assetUrl);
    if (!response.ok) {
      throw new Error(`读取 HTML 资产失败（${source}，HTTP ${response.status}）`);
    }
    const text = await response.text();
    if (text.length > EMBED_HTML_MAX_CHARS) {
      throw new Error(`embed_html_asset 片段超过 ${EMBED_HTML_MAX_CHARS / (1024 * 1024)}MB 上限`);
    }
    if (!text.trim()) throw new Error("embed_html_asset 片段为空");
    expanded.push({ op: "insert_html", sid: op.sid, position: op.position, html: text });
  }
  return expanded;
}

