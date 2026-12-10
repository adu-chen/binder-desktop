import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  buildFrozenPrintHtml,
  buildStaticProbeReport,
  bumpHtmlPreviewEpoch,
  computeHtmlContentHash,
  dispatchHtmlHotPatch,
  extractHtmlSlideSections,
  appendHtmlJournalEntry,
  findElementCoveringOffset,
  getHtmlInspectorProbeHash,
  getHtmlUdeSession,
  HTML_MICRO_COMPONENTS,
  HTML_THEME_PRESETS,
  injectHtmlPreviewProbe,
  parseProbeMessage,
  patchHtmlUdeViewState,
  registerHtmlPreviewFrame,
  resolveHtmlProbeRequest,
  redoHtmlUdeSession,
  runHtmlUdeSessionTransaction,
  serializeHtmlUdeForDisk,
  undoHtmlUdeSession,
  subscribeHtmlUdeSessions,
  upsertHtmlUdeSession,
  type HtmlElementEntry,
  type HtmlMicroComponentId,
  type HtmlParseMap,
  type HtmlUdeOp,
  type HtmlThemePresetId,
} from "../../htmlUde";
import { HtmlUdeSplitPane } from "../../htmlUde/codePane";
import { useWorkspaceShell } from "../../store/workspaceShell";
import {
  buildUniqueReplaceSnippet,
  computeTextNodeHotPatches,
  decodeHtmlText,
  findHtmlMatches,
  mutateTableHtml,
  readInlineStyleValue,
  readAttributeValue,
  resolveWorkspaceRelativePath,
  validateLinkHref,
  validateWorkspaceAssetPath,
} from "./html/htmlSourceSync";
import { HtmlFindReplaceBar } from "./html/HtmlFindReplaceBar";
import { HtmlInlinePrompt } from "./html/HtmlInlinePrompt";
import { buildSelfContainedHtml, renderHtmlToPngBlob } from "./html/htmlExport";
import {
  bindActiveEditorDocument,
  clearActiveEditorBinding,
  getActiveEditorBinding,
  registerActiveSaveHandlerScoped,
} from "../../services/edLocate";
import {
  computeDiffOverlapDescriptor,
  notifyDiffHostReady,
  registerDiffHostAdapter,
  subscribeDiffHostReady,
  type DiffAnchor,
  type LocateOutcome,
} from "../../diffCore";
import { acknowledgePreview } from "../../services/agService";
import { expireOverlappingPendingDiffs } from "../../services/deService";
import { openDocument, saveDocument } from "../../services/edService";
import {
  closeEmbeddedComponent,
  mediaSrc,
  openHtmlPreview,
  printCurrentWindow,
  setHtmlTrust,
  type HtmlPreviewSession,
} from "../../services/prvService";
import { deStore, useDeStore } from "../../store/deStore";
import { edStore, isDirtyTabState, useEdStore } from "../../store/edStore";
import { EditorStatusBar, type StatusMetrics } from "./EditorStatusBar";
import {
  HtmlRibbon,
  type HtmlRibbonCommands,
  type HtmlViewLayout,
} from "./html/HtmlRibbon";
import { executeCommand, isImeComposing, registerCommands } from "../../services/commandRegistry";
import { SurfaceContextMenu } from "../ui/ContextMenu";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170, BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170
 * type:     EFFECT
 * chain:    ED-EDIT, PRV-VIEW
 * rules:    BR-ED-DATA-010, BR-PRV-DATA-004
 * boundary: in=WorkspaceHtmlRelPathAndSingleTruthHtmlUdeSession | out=StandaloneHtmlCanvasHostWithBinderNativeRibbonProbeIframeAndCodeMirror6 | does_not=mount_docx_ribbon_or_split_via_tiptap
 */

/** 当前 HTML 节点右键快照；命令只读此对象，不持有业务真值。 */
interface HtmlNodeMenuTarget {
  canMoveUp: boolean;
  canMoveDown: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCopySelector: () => void;
  onDelete: () => void;
}

function errorText(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

function useHtmlUdeSessionSnapshot(path: string | null | undefined) {
  return useSyncExternalStore(
    subscribeHtmlUdeSessions,
    () => getHtmlUdeSession(path),
    () => getHtmlUdeSession(path),
  );
}

function LegacyHtmlDraft({ path, source, dirty }: { path: string; source: string; dirty: boolean }) {
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const reopen = () => {
    setConfirming(false);
    void openDocument(path).catch((error) => setNotice(errorText(error)));
  };
  useEffect(() => {
    if (!dirty) void openDocument(path).catch((error) => setNotice(errorText(error)));
  }, [path, dirty]);
  return (
    <div className="editor-host ed-html-host">
      <p role="alert">旧版富文本草稿已保留。复制所需内容后，可从磁盘重新打开完整 HTML。</p>
      <button onClick={() => (dirty ? setConfirming(true) : reopen())}>从磁盘重新打开</button>
      {confirming && (
        <span role="alert" style={{ display: "inline-flex", gap: 8, marginLeft: 8 }}>
          重新打开会放弃此旧版草稿。
          <button onClick={reopen}>继续</button>
          <button onClick={() => setConfirming(false)}>取消</button>
        </span>
      )}
      <textarea className="editor-source-view" aria-label="旧版 HTML 草稿" readOnly value={source} />
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-RB-ED-ED-EDIT-393
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlCanvasEditorProps | out=HtmlCanvasEditorSurface | does_not=own_db_truth
 */
export function HtmlCanvasEditor({ path }: { path: string }) {
  const edSnap = useEdStore();
  const deSnap = useDeStore();
  const edSession = edSnap.sessions[path] ?? null;
  const session = useHtmlUdeSessionSnapshot(path);
  const workspaceShell = useWorkspaceShell();
  const workspaceId = workspaceShell.activeWorkspace?.workspaceId ?? "no-workspace";
  const workspaceRoot = workspaceShell.activeWorkspace?.rootPath ?? "";
  const workspaceKey = `${workspaceId}|${workspaceRoot}`;
  const absolutePath = workspaceRoot
    ? `${workspaceRoot.replace(/[\\/]+$/, "")}/${path.replace(/^[\\/]+/, "")}`
    : path;

  const [viewLayout, setViewLayout] = useState<HtmlViewLayout>("canvas");
  const viewLayoutRef = useRef<HtmlViewLayout>(viewLayout);
  viewLayoutRef.current = viewLayout;
  // DEF-R2-P1-03：canvas <-> split 共用同一 iframe，只有进出纯源码才挂载/卸载预览会话。
  const previewMounted = viewLayout !== "source";
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [preview, setPreview] = useState<HtmlPreviewSession | { error: string } | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [trustBusy, setTrustBusy] = useState(false);
  const [trustError, setTrustError] = useState<string | null>(null);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [presentOpen, setPresentOpen] = useState(false);
  const [presentIndex, setPresentIndex] = useState(0);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [iframeHeight, setIframeHeight] = useState<number>(680);
  const [probeHash, setProbeHash] = useState<string | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ offset: number; token: number } | null>(null);
  const [findMode, setFindMode] = useState<"find" | "replace" | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; sid: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [promptState, setPromptState] = useState<
    | { kind: "link"; initial: string; error: string | null }
    | { kind: "image-insert"; initial: string; error: string | null }
    | { kind: "image-replace"; initial: string; error: string | null }
    | null
  >(null);
  const [frozenPrintHtml, setFrozenPrintHtml] = useState<string | null>(null);
  const printTriggeredRef = useRef(false);
  const runFrozenPrintRef = useRef<() => void>(() => {});
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const printGuardRef = useRef(false);
  const lastHydratedPathRef = useRef<string | null>(null);
  const previewEpochRef = useRef<number>(session?.previewEpoch ?? 1);
  previewEpochRef.current = session?.previewEpoch ?? previewEpochRef.current;
  const probeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewDocRef = useRef<{ source: string; map: HtmlParseMap } | null>(null);
  const previewBuiltIdentityRef = useRef("");
  const previewBuildSequenceRef = useRef(0);
  const lastWorkspaceKeyRef = useRef(workspaceKey);
  const pendingSourceJournalRef = useRef<{ base: string } | null>(null);
  const revealTokenRef = useRef(0);
  const removeSelectedRef = useRef<() => void>(() => {});
  const flushWaitersRef = useRef(new Map<string, () => void>());
  const flushSequenceRef = useRef(0);
  const probeReadyRef = useRef(false);

  // ED-HTML-1-1B：编辑器探针哈希只从编译期常量计算，交给后端进入 inspect 层（文档脚本仍阻断）。
  useEffect(() => {
    let disposed = false;
    void getHtmlInspectorProbeHash().then((hash) => {
      if (!disposed) setProbeHash(hash);
    });
    return () => {
      disposed = true;
    };
  }, []);

  const requestProbe = useCallback(() => {
    if (probeTimerRef.current) clearTimeout(probeTimerRef.current);
    probeTimerRef.current = setTimeout(() => {
      probeTimerRef.current = null;
      dispatchHtmlHotPatch(path, { kind: "run_probe" });
    }, 120);
  }, [path]);

  // ED-HTML-2-1：源码输入 burst 合并为一条日志，避免逐字符 undo/日志膨胀。
  const flushPendingSourceJournal = useCallback(() => {
    const pending = pendingSourceJournalRef.current;
    if (!pending) return;
    pendingSourceJournalRef.current = null;
    const cur = getHtmlUdeSession(path);
    if (cur && cur.source !== pending.base) {
      appendHtmlJournalEntry(path, cur.source, { origin: "user", beforeSource: pending.base });
    }
  }, [path]);

  const rebuildPreviewFromSession = useCallback(
    (source?: string) => {
      const cur = getHtmlUdeSession(path);
      if (!cur) return;
      const builtSource = source ?? cur.source;
      previewDocRef.current = { source: builtSource, map: cur.parseMap };
      previewBuildSequenceRef.current += 1;
      // DEF-R3-P1-02：预览缓存身份 = 工作区 + 绝对路径 + 内容指纹 + 重建序号，杜绝跨工作区同名文件复用。
      previewBuiltIdentityRef.current = `${workspaceId}|${absolutePath}|${computeHtmlContentHash(builtSource)}|${previewBuildSequenceRef.current}`;
      bumpHtmlPreviewEpoch(path);
      setPreviewGeneration((value) => value + 1);
    },
    [path, workspaceId, absolutePath],
  );

  const resyncPreviewBaseline = useCallback(() => {
    const cur = getHtmlUdeSession(path);
    if (!cur) return;
    previewDocRef.current = { source: cur.source, map: cur.parseMap };
  }, [path]);

  // 200ms 防抖：文本节点级差异走 `set_text_node` 热补丁，结构/属性/脚本变化才整页重载。
  const schedulePreviewSync = useCallback(() => {
    if (previewSyncTimerRef.current) clearTimeout(previewSyncTimerRef.current);
    previewSyncTimerRef.current = setTimeout(() => {
      previewSyncTimerRef.current = null;
      const cur = getHtmlUdeSession(path);
      if (!cur) return;
      const doc = previewDocRef.current;
      const patches = doc
        ? computeTextNodeHotPatches(doc.source, doc.map, cur.source, cur.parseMap)
        : null;
      if (doc && patches && patches.length > 0) {
        for (const patch of patches) {
          dispatchHtmlHotPatch(path, { kind: "set_text_node", ...patch });
        }
        previewDocRef.current = { source: cur.source, map: cur.parseMap };
        requestProbe();
      } else if (doc) {
        previewDocRef.current = { source: cur.source, map: cur.parseMap };
        bumpHtmlPreviewEpoch(path);
        setPreviewGeneration((value) => value + 1);
      }
      flushPendingSourceJournal();
    }, 200);
  }, [path, requestProbe, flushPendingSourceJournal]);

  useEffect(
    () => () => {
      if (probeTimerRef.current) clearTimeout(probeTimerRef.current);
      if (previewSyncTimerRef.current) clearTimeout(previewSyncTimerRef.current);
    },
    [],
  );

  // 兜底：iframe load 未触发（离屏/测试宿主）时也要关闭快照层并完成打印。
  useEffect(() => {
    if (!frozenPrintHtml) return;
    const timer = setTimeout(() => runFrozenPrintRef.current(), 500);
    return () => clearTimeout(timer);
  }, [frozenPrintHtml]);

  // DEF-R3-P1-02：工作区切换时丢弃上一工作区的静态预览身份/iframe，等待新工作区会话重新装载。
  useEffect(() => {
    if (lastWorkspaceKeyRef.current === workspaceKey) return;
    lastWorkspaceKeyRef.current = workspaceKey;
    previewDocRef.current = null;
    previewBuiltIdentityRef.current = "";
    lastHydratedPathRef.current = null;
    setPreview(null);
    setSaveStatus(null);
    setInspectorError(null);
    setPreviewGeneration((value) => value + 1);
  }, [workspaceKey]);

  // 1. 若 edStore 尚未载入当前 HTML 会话，主动拉起 openDocument(path)
  useEffect(() => {
    if (!edSession && lastHydratedPathRef.current !== path) {
      lastHydratedPathRef.current = path;
      void openDocument(path).catch((err) => setSaveStatus(`打开失败：${errorText(err)}`));
    }
  }, [path, edSession]);

  // 3. 统一源码提交入口：单真值更新（HtmlUdeSession + edStore）。
  //    `journal: null` 表示本次变更已有事务日志/撤销重放负责，不再追加条目。
  const commitSource = useCallback(
    (
      nextSource: string,
      options?: {
        markDirty?: boolean;
        journal?: { origin: "user" | "agent"; diffId?: string } | null;
        syncPreview?: "structural" | "resync" | "debounced" | "none";
      },
    ) => {
      const prevSource = edStore.getSnapshot().sessions[path]?.content ?? "";
      if (nextSource === prevSource) return;
      const syncPreview = options?.syncPreview ?? "structural";
      if (options?.journal !== null && syncPreview === "structural") {
        flushPendingSourceJournal();
      }
      const current = getHtmlUdeSession(path);
      if (options?.journal !== null) {
        if (!current) {
          upsertHtmlUdeSession(path, nextSource);
        } else if (current.source !== nextSource) {
          appendHtmlJournalEntry(path, nextSource, options?.journal ?? { origin: "user" });
        }
      } else if (current && current.source !== nextSource) {
        upsertHtmlUdeSession(path, nextSource);
      }
      edStore.updateContent(path, nextSource);
      if (options?.markDirty !== false) {
        edStore.setTabState(path, "dirty");
      }
      setSaveStatus(null);
      // ED-HTML-1-1B：源码一变更就让旧体检报告失效，并请求新一帧真实运行态报告。
      patchHtmlUdeViewState(path, { lastProbeReport: null });
      requestProbe();
      if (syncPreview === "structural") rebuildPreviewFromSession(nextSource);
      else if (syncPreview === "resync") resyncPreviewBaseline();
      else if (syncPreview === "debounced") schedulePreviewSync();
    },
    [path, requestProbe, flushPendingSourceJournal, rebuildPreviewFromSession, resyncPreviewBaseline, schedulePreviewSync],
  );

  // ED-HTML-2-2：所有编辑命令统一入口——先合并源码输入 burst，再走事务日志。
  const runTransaction = (request: { operations: HtmlUdeOp[]; dryRun?: boolean }) => {
    flushPendingSourceJournal();
    return runHtmlUdeSessionTransaction(path, request);
  };

  // 2. 将 edStore 载入的文本内容水合到唯一真值 HtmlUdeSession，并同步外部回滚/重载的预览基线
  useEffect(() => {
    if (!edSession || edSession.content === null || edSession.contentFormat !== "text") return;
    const cur = getHtmlUdeSession(path);
    const externalChanged = Boolean(cur && cur.source !== edSession.content);
    if (!cur || externalChanged) {
      // ED-HTML-1-3：外部重载/回滚是新的真值起点，旧日志不可再重放，必须重置。
      upsertHtmlUdeSession(path, edSession.content, externalChanged ? { resetJournal: true } : undefined);
      if (externalChanged) {
        rebuildPreviewFromSession(edSession.content);
        return;
      }
    }
    if (!previewDocRef.current) rebuildPreviewFromSession(edSession.content);
  }, [path, edSession, rebuildPreviewFromSession]);

  // 切换文档路径：清空预览基线引用（新路径由水合/初始化 effect 重建）
  useEffect(() => {
    flushPendingSourceJournal();
    previewDocRef.current = null;
    setSaveStatus(null);
    setTrustError(null);
    setPrintStatus(null);
    setRevealRequest(null);
  }, [path, flushPendingSourceJournal]);

  // 会话首次就绪时建立预览基线（后续源码变更由 commitSource 驱动）
  useEffect(() => {
    if (!session || previewDocRef.current) return;
    rebuildPreviewFromSession(session.source);
  }, [session, rebuildPreviewFromSession]);

  // 4. 撤销 / 重做（ED-HTML-1-3：历史由 HtmlUdeSession.journal 驱动，切页不丢）
  const handleUndo = useCallback(() => {
    const result = undoHtmlUdeSession(path);
    if (!result.ok || result.source === undefined) return;
    commitSource(result.source, { journal: null, syncPreview: "structural" });
  }, [path, commitSource]);

  const handleRedo = useCallback(() => {
    const result = redoHtmlUdeSession(path);
    if (!result.ok || result.source === undefined) return;
    commitSource(result.source, { journal: null, syncPreview: "structural" });
  }, [path, commitSource]);

  // ED-HTML-2-1：源码编辑走 200ms 防抖增量同步；真值即时更新，日志按输入 burst 合并。
  const handleSourceChange = useCallback(
    (nextSource: string) => {
      const cur = getHtmlUdeSession(path);
      if (cur && !pendingSourceJournalRef.current) {
        pendingSourceJournalRef.current = { base: cur.source };
      }
      commitSource(nextSource, { journal: null, syncPreview: "debounced" });
    },
    [path, commitSource],
  );

  /**
   * DEF-R2-P1-03：切视图/⌘S 前显式 flush iframe 内活跃内联编辑。
   * 探针先提交 `binder-html:commit_text` 再回 `flush_ack`，同源 postMessage 保序，收到 ack 即代表真值已落会话。
   */
  const flushInlineEdit = useCallback(async (timeoutMs = 220): Promise<boolean> => {
    const frame = iframeRef.current;
    if (!frame?.contentWindow || !probeReadyRef.current) return true;
    flushSequenceRef.current += 1;
    const requestId = `flush-${Date.now().toString(36)}-${flushSequenceRef.current}`;
    if (!dispatchHtmlHotPatch(path, { kind: "flush_inline_edit", requestId })) return true;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        flushWaitersRef.current.delete(requestId);
        resolve(false);
      }, Math.max(80, timeoutMs));
      flushWaitersRef.current.set(requestId, () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }, [path]);

  const handleSetViewLayout = useCallback(
    (next: HtmlViewLayout) => {
      if (next === viewLayoutRef.current) return;
      if (viewLayoutRef.current === "source" || !probeReadyRef.current) {
        // 探针未就绪时不存在活跃内联编辑，直接切换，保持交互即时性。
        setViewLayout(next);
        return;
      }
      void flushInlineEdit().finally(() => setViewLayout(next));
    },
    [flushInlineEdit],
  );

  // 5. 单真值保存（先 flush 内联编辑，再直读 HtmlUdeSession.source → 出站守卫 → saveDocument）
  const handleSave = useCallback(
    async (override = false) => {
      // DEF-R2-P1-03：⌘S 前先提交 iframe 内未失焦的内联编辑。
      await flushInlineEdit();
      const curSource =
        getHtmlUdeSession(path)?.source ?? edStore.getSnapshot().sessions[path]?.content ?? "";
      try {
        const sanitized = serializeHtmlUdeForDisk(curSource);
        const outcome = await saveDocument(sanitized, override);
        if (outcome.ok) {
          // 日志压缩由 SYS 的显式保存裁决流调用 compactHtmlUdeSessionOnSave 完成，
          // 编辑器内保留日志以支持「保存后继续 ⌘Z」。
          setSaveStatus("已保存");
        } else {
          setSaveStatus(outcome.message || "保存失败");
        }
        return outcome;
      } catch (err) {
        const msg = errorText(err);
        setSaveStatus(msg);
        return { ok: false as const, message: msg };
      }
    },
    [path, flushInlineEdit],
  );

  // 注册全局活动保存处理器（支持 TitleBar 保存按钮与 WorkspaceSaveAll）
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;
  const commitSourceRef = useRef(commitSource);
  commitSourceRef.current = commitSource;
  useEffect(() => {
    return registerActiveSaveHandlerScoped(() => saveRef.current(false));
  }, [path]);

  // DIFF-P0-03：绑定活动 HTML 文档身份与源码读写器（承接 Save All、关闭保存与 D4 后置编辑检测）
  useEffect(() => {
    if (edStore.getSnapshot().openPath !== path) return;
    const sess = edStore.getSnapshot().sessions[path];
    bindActiveEditorDocument(
      {
        relPath: path,
        loadSeq: edStore.getSnapshot().loadSeq,
        editFormat: sess?.editFormat ?? "html_file",
        contentFormat: sess?.contentFormat ?? "text",
      },
      () => getHtmlUdeSession(path)?.source ?? edStore.getSnapshot().sessions[path]?.content ?? "",
      (next) => commitSourceRef.current(next, { markDirty: true }),
    );
    return () => {
      if (getActiveEditorBinding()?.relPath === path) clearActiveEditorBinding();
    };
  }, [path, edSnap.loadSeq, edSession?.editFormat, edSession?.contentFormat]);

  // DiffCore P0：注册 html_canvas 宿主适配器，承接 iframe sid 精准定位与无损整文档回滚（根治 ED_DRAFT_ROLLBACK_RESTORE_FAILED）
  useEffect(() => {
    const unregister = registerDiffHostAdapter({
      hostKind: "html_canvas",
      previewMode: "in_place_draft",
      isReady: (relPath: string) => {
        if (relPath !== path) return false;
        const cur = getHtmlUdeSession(path);
        return Boolean(cur && cur.source !== null);
      },
      onReady: (listener) => subscribeDiffHostReady("html_canvas", listener),
      locate: async (relPath: string, anchor: DiffAnchor): Promise<LocateOutcome> => {
        if (relPath !== path) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        if (anchor.kind === "document_scope") {
          return { status: "located_document", domain: anchor.domain };
        }
        if (anchor.kind !== "html_dom") {
          return { status: "located_document" };
        }
        const cur = getHtmlUdeSession(path);
        if (!cur) {
          return { status: "host_unavailable", reason: "ready_timeout" };
        }
        const candidates = [anchor.primarySid, ...(anchor.fallbackSids ?? [])].filter(
          (sid): sid is number => typeof sid === "number" && Number.isFinite(sid) && sid > 0,
        );
        for (let i = 0; i < candidates.length; i += 1) {
          const sid = candidates[i];
          if (!cur.parseMap.bySid.has(sid)) continue;
          patchHtmlUdeViewState(path, { selectedSid: sid });
          const canHotLocate = cur.trustState === "trusted"
            && !cur.integrity.truncated
            && !cur.integrity.digestMismatch;
          if (canHotLocate) {
            dispatchHtmlHotPatch(path, { kind: "select_sid", sid });
            return i === 0
              ? { status: "located", resolvedTarget: `sid:${sid}` }
              : { status: "located_fallback", resolvedTarget: `sid:${sid}`, reason: "primary_deleted_or_changed" };
          }
          // DIFF-P2-08：未授信静态模式下，源码/分栏视图已由 HtmlUdeSplitPane 自动滚动 CodeMirror 到 selectedSid；
          // 纯预览态禁用探针脚本，如实回传降级态并保留 selectedSid，不假报 located。
          if (viewLayoutRef.current !== "canvas") {
            return i === 0
              ? { status: "located", resolvedTarget: `source:sid:${sid}` }
              : { status: "located_fallback", resolvedTarget: `source:sid:${sid}`, reason: "primary_deleted_or_changed" };
          }
          return {
            status: "located_fallback",
            resolvedTarget: `sid:${sid}`,
            reason: "untrusted_preview_static",
          };
        }
        if (typeof anchor.line === "number" && anchor.line > 0) {
          return { status: "located_document", domain: `line:${anchor.line}` };
        }
        return {
          status: "anchor_lost",
          triedTargets: candidates.map((sid) => `sid:${sid}`),
        };
      },
      rollbackDocumentDraft: (relPath: string, baseContent: string) => {
        if (relPath !== path) {
          return { ok: false, reason: "html_canvas_path_mismatch" };
        }
        // 整篇回退是新的真值起点：旧日志不可重放，重置后再同步编辑器。
        upsertHtmlUdeSession(path, baseContent, { resetJournal: true });
        commitSourceRef.current(baseContent, {
          markDirty: false,
          journal: null,
          syncPreview: "structural",
        });
        return { ok: true };
      },
    });
    return unregister;
  }, [path]);

  useEffect(() => {
    if (!session) return;
    notifyDiffHostReady("html_canvas", path);
  }, [path, session, previewGeneration]);

  // 6. 自动消费 DE pending replace_document 提案（承接 WP-HTML-3 html_edit）
  useEffect(() => {
    const queued = deSnap.diffs.find(
      (d) =>
        d.relPath === path &&
        d.state === "pending" &&
        d.patchKind === "replace_document" &&
        d.draftPreviewState === "queued",
    );
    if (!queued) return;
    const before = getHtmlUdeSession(path)?.source ?? edStore.getSnapshot().sessions[path]?.content ?? "";
    const prevTabState = edStore.getSnapshot().sessions[path]?.tabState ?? "saved";
    commitSource(queued.after, {
      markDirty: true,
      journal: { origin: "agent", diffId: queued.diffId },
    });
    deStore.markDraftApplied(queued.diffId, before, prevTabState, queued.after);
    // DIFF-P1-09：HTML 预览落位后同步触发重叠覆盖过期（superseded_by_diff）与 PreviewAck 检查点
    const overlap = computeDiffOverlapDescriptor(queued);
    void expireOverlappingPendingDiffs(
      path,
      [queued.diffId],
      overlap.targetKeys,
      overlap.isFullDocument,
    );
    if (queued.previewContinuationRequired) {
      void acknowledgePreview(queued.diffId);
    }
  }, [deSnap.diffs, path, commitSource]);

  // 7/8. 预览会话：由 previewDocRef 快照 + previewGeneration 驱动；热补丁只改 DOM，不重建 iframe。
  useEffect(() => {
    if (!probeHash) {
      setPreview(null);
      return;
    }
    if (!previewMounted) return;
    const doc = previewDocRef.current;
    if (!doc || !doc.source) {
      // DIFF-P1-09：新建空 HTML 文档拒绝回滚回空串时清空旧预览 iframe，避免残留已拒绝内容
      setPreview(null);
      return;
    }
    const sessionNow = getHtmlUdeSession(path);
    const html = injectHtmlPreviewProbe(doc.source, doc.map, {
      mode: sessionNow?.interactionMode ?? "inspect",
      canvasWidth: sessionNow?.canvasWidth ?? 840,
      includeScript: true,
      probeVersion: sessionNow?.previewEpoch ?? 1,
    });
    probeReadyRef.current = false;
    let disposed = false;
    let sessionId: string | undefined;
    const release = (id: string) => {
      void closeEmbeddedComponent(id).catch((err) => console.warn("HTML 预览会话关闭失败", err));
    };
    void openHtmlPreview(path, html, { probeHash })
      .then((res) => {
        if (disposed) {
          release(res.id);
          return;
        }
        sessionId = res.id;
        if (res.trustState || res.integrity) {
          patchHtmlUdeViewState(path, {
            ...(res.trustState ? { trustState: res.trustState } : {}),
            ...(res.integrity ? { integrity: res.integrity } : {}),
          });
        }
        setPreview(res);
      })
      .catch((err) => {
        if (!disposed) setPreview({ error: errorText(err) });
      });
    return () => {
      disposed = true;
      if (sessionId) release(sessionId);
    };
  }, [path, probeHash, previewGeneration, previewMounted]);

  // 从源码/纯源码切回画布时，若预览基线落后于真值，用最新真值重建一次（不回退内容）。
  useEffect(() => {
    if (viewLayout === "source") return;
    const cur = getHtmlUdeSession(path);
    const doc = previewDocRef.current;
    if (!cur || !doc) return;
    if (doc.source !== cur.source) rebuildPreviewFromSession();
  }, [viewLayout, path, rebuildPreviewFromSession]);

  // 注册活跃 iframe 供热补丁信道使用
  useEffect(() => {
    registerHtmlPreviewFrame(path, iframeRef.current);
    return () => registerHtmlPreviewFrame(path, null);
  }, [path, preview, viewLayout]);

  // 9. 监听来自沙箱探针的版本围栏 postMessage（源校验 + previewEpoch 围栏，拒绝伪造/过期帧）
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const cur = getHtmlUdeSession(path);
      if (!cur) return;
      const frameWindow = iframeRef.current?.contentWindow ?? null;
      // 真实浏览器里跨 iframe 消息必带 source；合成事件（测试环境）没有 source，放行但版本围栏照旧。
      if (event.source && event.source !== frameWindow) return;
      if (event.source && !frameWindow) return;
      const msg = parseProbeMessage(event.data, previewEpochRef.current);
      if (!msg) return;
      if (msg.type === "binder-html:ready") {
        probeReadyRef.current = true;
        requestProbe();
        return;
      }
      if (msg.type === "binder-html:flush_ack") {
        const requestId = msg.requestId;
        const waiter = requestId ? flushWaitersRef.current.get(requestId) : undefined;
        if (requestId && waiter) {
          flushWaitersRef.current.delete(requestId);
          waiter();
        }
        return;
      }
      if (msg.type === "binder-html:select") {
        patchHtmlUdeViewState(path, { selectedSid: msg.sid });
      } else if (msg.type === "binder-html:commit_text") {
        const operation =
          typeof msg.textNodeIndex === "number"
            ? ({ op: "set_text_node", sid: msg.sid, text: msg.text, textNodeIndex: msg.textNodeIndex } as const)
            : ({ op: "set_text", sid: msg.sid, text: msg.text } as const);
        const res = runTransaction({ operations: [operation] });
        if (res.ok) {
          setInspectorError(null);
          commitSource(res.nextSource, { syncPreview: "resync" });
        } else {
          setInspectorError(res.errors[0]?.message ?? "文本直编失败");
        }
      } else if (msg.type === "binder-html:context_menu") {
        patchHtmlUdeViewState(path, { selectedSid: msg.sid });
        const rect = iframeRef.current?.getBoundingClientRect();
        setContextMenu({
          x: (rect?.left ?? 0) + msg.x,
          y: (rect?.top ?? 0) + msg.y,
          sid: msg.sid,
        });
      } else if (msg.type === "binder-html:resize") {
        setIframeHeight(Math.max(680, msg.height + 32));
      } else if (msg.type === "binder-html:probe_report") {
        const report = { ...msg.report, sourceHash: cur.contentHash };
        patchHtmlUdeViewState(path, { lastProbeReport: report });
        resolveHtmlProbeRequest(path, msg.requestId, report);
      } else if (msg.type === "binder-html:frozen_snapshot") {
        const frozen = buildFrozenPrintHtml(msg.html, {
          canvasWidth: cur.canvasWidth,
          title: path,
        });
        patchHtmlUdeViewState(path, { lastFrozenPrintHtml: frozen });
        setPrintStatus("已生成定格打印快照");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [path, commitSource, requestProbe]);

  // 10. 宿主快捷键（⌘S / ⌘Z / ⌘⇧Z）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e)) return;
      if (edStore.getSnapshot().activePath !== path) return;
      if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          typeof target.closest === "function" &&
          target.closest("input,textarea,select,[contenteditable='true'],.cm-editor")
        ) {
          return;
        }
        const selected = getHtmlUdeSession(path)?.selectedSid ?? null;
        if (selected === null) return;
        e.preventDefault();
        removeSelectedRef.current();
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        void saveRef.current(false);
      } else if (key === "f") {
        e.preventDefault();
        setFindMode("find");
      } else if (key === "h") {
        e.preventDefault();
        setFindMode("replace");
      } else if (key === "z" && viewLayout === "canvas") {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewLayout, handleUndo, handleRedo]);

  // SYS-IC-01：仅活动 HTML 实例注册 scope=html 命令；隐藏保活实例不覆盖活动实例。
  useEffect(() => {
    if (edStore.getSnapshot().activePath !== path) return;
    const whenActive = () => edStore.getSnapshot().activePath === path;
    return registerCommands([
      {
        id: "doc.save",
        label: "保存",
        category: "file",
        shortcut: "Mod+S",
        scope: "html",
        allowInInput: true,
        nativeMenu: true,
        when: whenActive,
        run: () => { void saveRef.current(false); },
      },
      {
        id: "edit.undo",
        label: "撤销",
        category: "edit",
        shortcut: "Mod+Z",
        scope: "html",
        nativeMenu: true,
        when: whenActive,
        run: () => handleUndo(),
      },
      {
        id: "edit.redo",
        label: "重做",
        category: "edit",
        shortcut: "Mod+Shift+Z",
        scope: "html",
        nativeMenu: true,
        when: whenActive,
        run: () => handleRedo(),
      },
      {
        id: "editor.find",
        label: "查找",
        category: "edit",
        shortcut: "Mod+F",
        scope: "html",
        allowInInput: true,
        when: whenActive,
        run: () => setFindMode("find"),
      },
      {
        id: "editor.replace",
        label: "替换",
        category: "edit",
        shortcut: "Mod+H",
        scope: "html",
        allowInInput: true,
        when: whenActive,
        run: () => setFindMode("replace"),
      },
      {
        id: "html.node.edit",
        label: "编辑元素",
        category: "edit",
        scope: "html",
        when: (ctx) => Boolean(ctx.target),
        contextMenus: [{ surface: "editor.html", group: "node", order: 10 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onEdit(),
      },
      {
        id: "html.node.duplicate",
        label: "复制节点",
        category: "edit",
        scope: "html",
        when: (ctx) => Boolean(ctx.target),
        contextMenus: [{ surface: "editor.html", group: "node", order: 20 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onDuplicate(),
      },
      {
        id: "html.node.move_up",
        label: "上移",
        category: "edit",
        scope: "html",
        when: (ctx) => Boolean((ctx.target as HtmlNodeMenuTarget | null)?.canMoveUp),
        contextMenus: [{ surface: "editor.html", group: "node", order: 30 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onMoveUp(),
      },
      {
        id: "html.node.move_down",
        label: "下移",
        category: "edit",
        scope: "html",
        when: (ctx) => Boolean((ctx.target as HtmlNodeMenuTarget | null)?.canMoveDown),
        contextMenus: [{ surface: "editor.html", group: "node", order: 40 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onMoveDown(),
      },
      {
        id: "html.node.copy_selector",
        label: "复制选择器",
        category: "edit",
        scope: "html",
        when: (ctx) => Boolean(ctx.target),
        contextMenus: [{ surface: "editor.html", group: "node", order: 50 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onCopySelector(),
      },
      {
        id: "html.node.delete",
        label: "删除节点",
        category: "edit",
        scope: "html",
        danger: true,
        when: (ctx) => Boolean(ctx.target),
        contextMenus: [{ surface: "editor.html", group: "node", order: 60 }],
        run: (ctx) => (ctx.target as HtmlNodeMenuTarget | null)?.onDelete(),
      },
    ]);
  }, [edSnap.activePath, path, handleUndo, handleRedo]);

  // P0-2：SaveAll 仍在 capture 阶段拦截 ⌘S；活动 HTML 实例先执行单文档保存。
  useEffect(() => {
    if (edStore.getSnapshot().activePath !== path) return;
    const onCaptureSave = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event)) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void executeCommand("doc.save");
    };
    window.addEventListener("keydown", onCaptureSave, true);
    return () => window.removeEventListener("keydown", onCaptureSave, true);
  }, [edSnap.activePath, path]);

  if (edSession && edSession.contentFormat !== "text") {
    return (
      <LegacyHtmlDraft
        path={path}
        source={edSession.content ?? ""}
        dirty={isDirtyTabState(edSession.tabState)}
      />
    );
  }

  if (!session) {
    return (
      <div className="ed-html-canvas-host" role="status">
        <p className="ed-html-canvas-loading">正在加载独立 HTML 画布…</p>
      </div>
    );
  }

  const dirty = Boolean(edSession && isDirtyTabState(edSession.tabState));
  const canUndo = session.journalCursor > 0;
  const canRedo = session.journalCursor < session.journal.length;
  const hasScriptTag = session.parseMap.elements.some((e) => e.tag === "script");
  const integrityWarn = session.integrity.truncated || session.integrity.digestMismatch;
  const probe = session.lastProbeReport;
  const stageMaxWidth =
    session.canvasWidth === "full" ? "100%" : session.canvasWidth === "a4" ? "794px" : `${session.canvasWidth}px`;
  // ED-HTML-1-1B：inspect 层只放行编辑器探针哈希，文档脚本仍被 CSP 阻断，但探针需要脚本权限才能工作。
  const previewInspectMode: "inspect" | "run" | "static" =
    preview && !("error" in preview)
      ? (preview.inspectMode ??
        (preview.scriptStatus === "enabled"
          ? "run"
          : preview.scriptStatus === "unsupported"
            ? "static"
            : "inspect"))
      : "static";
  const probeFrameReady = previewInspectMode === "inspect" || previewInspectMode === "run";
  const staticEditingBanner = hasScriptTag && session.trustState !== "trusted";

  const handleToggleTrust = async () => {
    if (trustBusy) return;
    setTrustBusy(true);
    setTrustError(null);
    try {
      const nextTrusted = session.trustState !== "trusted";
      const res = await setHtmlTrust(path, nextTrusted);
      patchHtmlUdeViewState(path, {
        trustState: res.trustState,
        integrity: res.integrity,
      });
      rebuildPreviewFromSession();
    } catch (err) {
      setTrustError(errorText(err));
    } finally {
      setTrustBusy(false);
    }
  };

  const handleRunProbe = () => {
    const sent = probeFrameReady && !integrityWarn && dispatchHtmlHotPatch(path, { kind: "run_probe" });
    if (!sent) {
      const report = buildStaticProbeReport(session.source, session.parseMap, session.canvasWidth);
      patchHtmlUdeViewState(path, { lastProbeReport: report });
    }
  };

  // ED-HTML-2-3：真定格打印——先把冻结快照渲染到 print-root iframe，再打印主窗口（@media print 只显示该快照）。
  const handleFrozenPrint = () => {
    if (printGuardRef.current) return;
    printGuardRef.current = true;
    const frozen = buildFrozenPrintHtml(session.source, {
      canvasWidth: session.canvasWidth,
      title: path,
    });
    printTriggeredRef.current = false;
    patchHtmlUdeViewState(path, { lastFrozenPrintHtml: frozen });
    setFrozenPrintHtml(frozen);
    setPrintStatus("已生成定格打印快照");
  };

  const runFrozenPrint = () => {
    if (!frozenPrintHtml || printTriggeredRef.current) return;
    printTriggeredRef.current = true;
    void printCurrentWindow()
      .catch(() => {})
      .finally(() => {
        setFrozenPrintHtml(null);
        printGuardRef.current = false;
      });
  };
  runFrozenPrintRef.current = runFrozenPrint;

  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("读取资源失败"));
      reader.readAsDataURL(blob);
    });

  const resolveExportAsset = async (reference: string): Promise<string | null> => {
    const relPath = resolveWorkspaceRelativePath(path, reference);
    if (!relPath) return null;
    try {
      const url = await mediaSrc(relPath);
      const response = await fetch(url);
      if (!response.ok) return null;
      return await blobToDataUrl(await response.blob());
    } catch {
      return null;
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportBaseName = path.split("/").pop()?.replace(/\.html?$/i, "") || "binder-export";

  const handleExportSelfContained = async () => {
    try {
      const result = await buildSelfContainedHtml(session.source, {
        resolveAsset: resolveExportAsset,
      });
      downloadBlob(
        new Blob([result.html], { type: "text/html;charset=utf-8" }),
        `${exportBaseName}.self-contained.html`,
      );
      setExportStatus(
        `已导出自包含 HTML（内联 ${result.inlinedAssets} 张图片，剥离 ${result.strippedScripts} 段脚本${
          result.warnings.length > 0 ? `，${result.warnings.length} 条告警` : ""
        }）`,
      );
    } catch (error) {
      setExportStatus(errorText(error));
    }
  };

  const handleExportPng = async () => {
    const frozen = buildFrozenPrintHtml(session.source, {
      canvasWidth: session.canvasWidth,
      title: path,
    });
    const blob = await renderHtmlToPngBlob(frozen, { width: session.canvasWidth === "full" ? 1280 : session.canvasWidth === "a4" ? 794 : session.canvasWidth });
    if (!blob) {
      setExportStatus("当前环境不支持 PNG 栅格化");
      return;
    }
    downloadBlob(blob, `${exportBaseName}.png`);
    setExportStatus("已导出 PNG");
  };

  const handleExportPdf = () => {
    handleFrozenPrint();
    setExportStatus("已打开打印对话框，可选择“存储为 PDF”");
  };

  const handleInsertComponent = (componentId: HtmlMicroComponentId) => {
    const preset = HTML_MICRO_COMPONENTS.find((c) => c.id === componentId);
    if (!preset) return;
    const anchorSid =
      session.selectedSid ??
      session.parseMap.elements.find((e) => e.tag === "body")?.sid ??
      session.parseMap.elements[session.parseMap.elements.length - 1]?.sid;
    if (!anchorSid) return;
    const position = session.selectedSid ? "after" : "append";
    const res = runTransaction({
      operations: [{ op: "insert_html", sid: anchorSid, position, html: `\n${preset.html}\n` }],
    });
    if (res.ok) {
      commitSource(res.nextSource);
    }
  };

  const handleApplyTheme = (themeId: HtmlThemePresetId) => {
    const theme = HTML_THEME_PRESETS.find((t) => t.id === themeId);
    if (!theme) return;
    const ops = Object.entries(theme.tokens)
      .filter(([token]) => session.source.includes(token))
      .map(([name, value]) => ({ op: "set_css_token" as const, name, value }));
    if (ops.length > 0) {
      const res = runTransaction({ operations: ops });
      if (res.ok) {
        for (const op of ops) {
          dispatchHtmlHotPatch(path, { kind: "set_css_token", name: op.name, value: op.value });
        }
        commitSource(res.nextSource, { syncPreview: "resync" });
      }
    } else {
      // ED-HTML-2-2：无 :root token 的文档先注入 <style> 令牌块并落盘（不再是只改 DOM 的伪闭环）。
      const headEntry = session.parseMap.elements.find((el) => el.tag === "head");
      const fallbackAnchor =
        headEntry ??
        session.parseMap.elements.find((el) => el.tag === "html") ??
        session.parseMap.elements[0] ??
        null;
      if (!fallbackAnchor) {
        setInspectorError("找不到 <head> 插入锚点，无法应用主题");
        return;
      }
      const tokenCss = Object.entries(theme.tokens)
        .map(([name, value]) => `${name}: ${value};`)
        .join(" ");
      const res = runTransaction({
        operations: [
          {
            op: "insert_html",
            sid: fallbackAnchor.sid,
            position: headEntry ? "append" : "prepend",
            html: `<style>:root { ${tokenCss} }</style>`,
          },
        ],
      });
      if (!res.ok) {
        setInspectorError(res.errors[0]?.message ?? "主题落盘失败");
        return;
      }
      commitSource(res.nextSource);
    }
  };

  const selectedElement =
    session.selectedSid !== null ? (session.parseMap.bySid.get(session.selectedSid) ?? null) : null;
  const selectedRawInner = selectedElement
    ? session.source.slice(selectedElement.inner[0], selectedElement.inner[1])
    : "";
  const siblings = selectedElement
    ? session.parseMap.elements.filter((e) => e.parentSid === selectedElement.parentSid)
    : [];
  const idxInParent = selectedElement ? siblings.findIndex((e) => e.sid === selectedElement.sid) : -1;
  const prevSibling = idxInParent > 0 ? siblings[idxInParent - 1]! : null;
  const nextSibling =
    idxInParent >= 0 && idxInParent < siblings.length - 1 ? siblings[idxInParent + 1]! : null;

  const handleCommitElementText = (text: string) => {
    if (!selectedElement) return;
    setInspectorError(null);
    const res = runTransaction({
      operations: [{ op: "set_text", sid: selectedElement.sid, text }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "文本直编失败");
      return;
    }
    dispatchHtmlHotPatch(path, { kind: "set_text", sid: selectedElement.sid, text });
    commitSource(res.nextSource, { syncPreview: "resync" });
  };

  const handleCommitElementStyle = (styles: Record<string, string | null>) => {
    if (!selectedElement) return;
    setInspectorError(null);
    const res = runTransaction({
      operations: [{ op: "set_style", sid: selectedElement.sid, styles }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "样式热补丁失败");
      return;
    }
    dispatchHtmlHotPatch(path, { kind: "set_style", sid: selectedElement.sid, styles });
    commitSource(res.nextSource, { syncPreview: "resync" });
  };

  const handleMoveElement = (position: "before" | "after", refSid: number) => {
    if (!selectedElement) return;
    setInspectorError(null);
    const res = runTransaction({
      operations: [{ op: "move", sid: selectedElement.sid, position, refSid }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "节点移动失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const handleRemoveElement = () => {
    if (!selectedElement) return;
    setInspectorError(null);
    const res = runTransaction({
      operations: [{ op: "remove", sid: selectedElement.sid }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "节点删除失败");
      return;
    }
    patchHtmlUdeViewState(path, { selectedSid: null });
    commitSource(res.nextSource);
  };
  removeSelectedRef.current = handleRemoveElement;

  // ---- ED-HTML-2-2：Ribbon L3 命令（全部走事务日志，可撤销） ----
  const handleCommitAttribute = (name: string, value: string | null) => {
    if (!selectedElement) return;
    setInspectorError(null);
    const res = runTransaction({
      operations: [{ op: "set_attr", sid: selectedElement.sid, name, value }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "属性设置失败");
      return;
    }
    commitSource(res.nextSource, { syncPreview: "resync" });
  };

  const toggleInlineStyle = (
    prop: "font-style" | "text-decoration",
    onValue: string,
    offValue: string,
  ) => {
    if (!selectedElement) return;
    const startTagRaw = session.source.slice(
      selectedElement.startTag[0],
      selectedElement.startTag[1],
    );
    const current = readInlineStyleValue(startTagRaw, prop);
    const active = Boolean(current && current.includes(onValue));
    handleCommitElementStyle({ [prop]: active ? offValue : onValue });
  };

  const wrapWholeTextInline = (tag: string, attrs?: Record<string, string>) => {
    if (!selectedElement) return;
    setInspectorError(null);
    const childCount = session.parseMap.elements.filter(
      (el) => el.parentSid === selectedElement.sid,
    ).length;
    if (childCount > 0 || selectedElement.textNodes.length !== 1) {
      setInspectorError("该节点含子元素或多个文本节点，暂不支持整段行内包裹");
      return;
    }
    const rawInner = session.source.slice(selectedElement.inner[0], selectedElement.inner[1]);
    const decodedLength = decodeHtmlText(rawInner).length;
    if (decodedLength === 0) {
      setInspectorError("该节点没有可包裹的文本");
      return;
    }
    const res = runTransaction({
      operations: [
        {
          op: "wrap_text",
          sid: selectedElement.sid,
          index: 0,
          start: 0,
          end: decodedLength,
          tag,
          ...(attrs ? { attrs } : {}),
        },
      ],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "行内包裹失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const convertList = (kind: "ul" | "ol") => {
    if (!selectedElement) return;
    setInspectorError(null);
    const inner = session.source.slice(selectedElement.inner[0], selectedElement.inner[1]);
    const html =
      selectedElement.tag === "ul" || selectedElement.tag === "ol"
        ? `<p>${inner}</p>`
        : `<${kind}><li>${inner}</li></${kind}>`;
    const res = runTransaction({
      operations: [{ op: "replace_element", sid: selectedElement.sid, html }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "列表转换失败");
      return;
    }
    commitSource(res.nextSource);
  };

  // ED-HTML-2-3：图片/链接全部改为内联 Popover，不再使用浏览器原生弹窗。
  const insertImage = () => {
    setPromptState({ kind: "image-insert", initial: "./assets/image.png", error: null });
  };

  const replaceImage = () => {
    if (!selectedElement || selectedElement.tag !== "img") {
      setInspectorError("请先在画布中选中 <img> 节点");
      return;
    }
    const startTag = session.source.slice(selectedElement.startTag[0], selectedElement.startTag[1]);
    setPromptState({
      kind: "image-replace",
      initial: readAttributeValue(startTag, "src") ?? "",
      error: null,
    });
  };

  const insertLink = () => {
    if (!selectedElement) return;
    setInspectorError(null);
    const startTag = session.source.slice(selectedElement.startTag[0], selectedElement.startTag[1]);
    const initial =
      selectedElement.tag === "a" ? (readAttributeValue(startTag, "href") ?? "") : "https://";
    setPromptState({ kind: "link", initial, error: null });
  };

  const applyImageSource = (src: string) => {
    if (!selectedElement) {
      const anchor = session.parseMap.elements.find((el) => el.tag === "body");
      if (!anchor) {
        setInspectorError("找不到图片插入锚点");
        return;
      }
      const res = runTransaction({
        operations: [
          { op: "insert_html", sid: anchor.sid, position: "append", html: `\n<img src="${src}" alt="" />\n` },
        ],
      });
      if (!res.ok) setInspectorError(res.errors[0]?.message ?? "插入图片失败");
      else commitSource(res.nextSource);
      return;
    }
    const res = runTransaction({
      operations: [
        {
          op: "insert_html",
          sid: selectedElement.sid,
          position: "after",
          html: `\n<img src="${src}" alt="" />\n`,
        },
      ],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "插入图片失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const applyLinkHref = (href: string) => {
    if (!selectedElement) return;
    if (!href) {
      if (selectedElement.tag !== "a") {
        setInspectorError("当前节点不是链接");
        return;
      }
      const res = runTransaction({
        operations: [
          {
            op: "replace_element",
            sid: selectedElement.sid,
            html: session.source.slice(selectedElement.inner[0], selectedElement.inner[1]),
          },
        ],
      });
      if (res.ok) commitSource(res.nextSource);
      return;
    }
    if (selectedElement.tag === "a") handleCommitAttribute("href", href);
    else wrapWholeTextInline("a", { href });
  };

  const submitPrompt = (value: string) => {
    if (!promptState) return;
    if (promptState.kind === "link") {
      const error = validateLinkHref(value);
      if (error) {
        setPromptState({ ...promptState, error });
        return;
      }
      setPromptState(null);
      applyLinkHref(value.trim());
      return;
    }
    const error = validateWorkspaceAssetPath(value);
    if (error) {
      setPromptState({ ...promptState, error });
      return;
    }
    const src = value.trim();
    setPromptState(null);
    if (promptState.kind === "image-replace") handleCommitAttribute("src", src);
    else applyImageSource(src);
  };

  const tableAction = (action: "addRow" | "delRow" | "addCol" | "delCol") => {
    let table = selectedElement;
    while (table && table.tag !== "table" && table.parentSid) {
      table = session.parseMap.bySid.get(table.parentSid) ?? null;
    }
    if (!table || table.tag !== "table") {
      setInspectorError("请先选中表格或其单元格");
      return;
    }
    setInspectorError(null);
    const tableHtml = session.source.slice(table.range[0], table.range[1]);
    const mutated = mutateTableHtml(tableHtml, action);
    if (!mutated) {
      setInspectorError("当前表格结构不支持该操作");
      return;
    }
    const res = runTransaction({
      operations: [{ op: "replace_element", sid: table.sid, html: mutated }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "表格操作失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const duplicateNode = () => {
    if (!selectedElement) return;
    const html = session.source.slice(selectedElement.range[0], selectedElement.range[1]);
    const res = runTransaction({
      operations: [{ op: "insert_html", sid: selectedElement.sid, position: "after", html }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "复制节点失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const copySelector = () => {
    if (!selectedElement) return;
    const selector = selectedElement.path;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(selector).catch(() => {});
    }
    setSaveStatus(`已复制选择器：${selector}`);
  };

  const revealSourceOffset = (offset: number) => {
    revealTokenRef.current += 1;
    setRevealRequest({ offset, token: revealTokenRef.current });
    const cur = getHtmlUdeSession(path);
    if (!cur) return;
    const hit = findElementCoveringOffset(cur.parseMap, offset);
    if (hit) {
      patchHtmlUdeViewState(path, { selectedSid: hit.sid });
      dispatchHtmlHotPatch(path, { kind: "select_sid", sid: hit.sid });
    }
  };

  const handleReplaceOne = (offset: number, length: number, replacement: string) => {
    const cur = getHtmlUdeSession(path);
    if (!cur) return;
    const snippet = buildUniqueReplaceSnippet(cur.source, offset, length, replacement);
    if (!snippet) {
      setInspectorError("无法为当前命中构造唯一替换片段");
      return;
    }
    const res = runTransaction({
      operations: [{ op: "str_replace", oldText: snippet.oldText, newText: snippet.newText }],
    });
    if (!res.ok) {
      setInspectorError(res.errors[0]?.message ?? "替换失败");
      return;
    }
    commitSource(res.nextSource);
  };

  const handleReplaceAll = (
    query: string,
    replacement: string,
    options: { caseSensitive: boolean; wholeWord: boolean },
  ) => {
    const cur = getHtmlUdeSession(path);
    if (!cur || !query) return;
    const matches = findHtmlMatches(cur.source, query, options);
    if (matches.length === 0) return;
    const uniqueTexts = Array.from(new Set(matches.map((match) => match.text)));
    let nextSource: string | null = null;
    for (const oldText of uniqueTexts) {
      const res = runTransaction({
        operations: [{ op: "str_replace", oldText, newText: replacement, replaceAll: true }],
      });
      if (!res.ok) {
        setInspectorError(res.errors[0]?.message ?? "全部替换失败");
        return;
      }
      nextSource = res.nextSource;
    }
    if (nextSource) commitSource(nextSource, { journal: null });
  };

  const ribbonCommands: HtmlRibbonCommands = {
    openFind: () => setFindMode("find"),
    openReplace: () => setFindMode("replace"),
    toggleItalic: () => toggleInlineStyle("font-style", "italic", "normal"),
    toggleUnderline: () => toggleInlineStyle("text-decoration", "underline", "none"),
    toggleStrike: () => toggleInlineStyle("text-decoration", "line-through", "none"),
    wrapInlineCode: () => wrapWholeTextInline("code"),
    convertList,
    insertLink,
    insertImage,
    replaceImage,
    tableAction,
    exportSelfContained: () => void handleExportSelfContained(),
    exportPdf: handleExportPdf,
    exportPng: () => void handleExportPng(),
    setZoom: (value) => setZoom(Math.min(2, Math.max(0.5, value))),
    fitWidth: () => {
      setZoom(1);
      patchHtmlUdeViewState(path, { canvasWidth: "full" });
      dispatchHtmlHotPatch(path, { kind: "set_canvas_width", width: "full" });
    },
  };

  const statusMetrics: StatusMetrics = {
    primaryLabel: `幅面 ${session.canvasWidth === "full" ? "自适应" : session.canvasWidth === "a4" ? "A4" : `${session.canvasWidth}px`}`,
    charCount: session.parseMap.elements.length,
    countLabel: "节点",
    hideZoom: true,
    formatLabel: session.trustState === "trusted" ? "HTML · 沙箱" : "HTML · 静态",
  };

  const slides = presentOpen
    ? extractHtmlSlideSections(session.source, session.parseMap, session.canvasWidth)
    : [];
  const safeSlideIdx = slides.length > 0 ? Math.min(presentIndex, slides.length - 1) : 0;
  const activeSlide = slides[safeSlideIdx] ?? null;

  const htmlMenuTarget: HtmlNodeMenuTarget | null = contextMenu && selectedElement
    ? (() => {
        const siblings = selectedElement.parentSid
          ? session.parseMap.elements.filter((el) => el.parentSid === selectedElement.parentSid)
          : [];
        const index = siblings.findIndex((el) => el.sid === selectedElement.sid);
        return {
          canMoveUp: index > 0,
          canMoveDown: index >= 0 && index < siblings.length - 1,
          onEdit: () => setContextMenu(null),
          onDuplicate: () => {
            duplicateNode();
            setContextMenu(null);
          },
          onMoveUp: () => {
            if (index > 0) handleMoveElement("before", siblings[index - 1]!.sid);
            setContextMenu(null);
          },
          onMoveDown: () => {
            if (index >= 0 && index < siblings.length - 1) {
              handleMoveElement("after", siblings[index + 1]!.sid);
            }
            setContextMenu(null);
          },
          onCopySelector: () => {
            copySelector();
            setContextMenu(null);
          },
          onDelete: () => {
            handleRemoveElement();
            setContextMenu(null);
          },
        };
      })()
    : null;

  return (
    <div
      className="ed-html-canvas-host"
      data-host="html_canvas"
      data-html-canvas-stage="true"
      data-html-rel-path={path}
    >
      {/* Binder 原生 Crafted Card-Group Ribbon（与 DOCX/PPTX/Sheet 100% 视觉统一） */}
      <HtmlRibbon
        dirty={dirty}
        saveStatus={saveStatus}
        printStatus={printStatus}
        canUndo={canUndo}
        canRedo={canRedo}
        interactionMode={session.interactionMode}
        canvasWidth={session.canvasWidth}
        viewLayout={viewLayout}
        vaultFoldEnabled={session.vaultFoldEnabled}
        vaultCount={session.vault.list.length}
        hasScriptTag={hasScriptTag}
        trustState={session.trustState}
        trustBusy={trustBusy}
        trustError={trustError}
        integrityTruncated={session.integrity.truncated}
        integrityDigestMismatch={session.integrity.digestMismatch}
        probeReport={probe}
        selectedElement={selectedElement}
        selectedRawInner={selectedRawInner}
        canMovePrev={Boolean(prevSibling)}
        canMoveNext={Boolean(nextSibling)}
        inspectorError={inspectorError}
        onSave={() => void handleSave(false)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSetInteractionMode={(mode) => {
          patchHtmlUdeViewState(path, { interactionMode: mode });
          dispatchHtmlHotPatch(path, { kind: "set_mode", mode });
        }}
        onSetCanvasWidth={(width) => {
          patchHtmlUdeViewState(path, { canvasWidth: width });
          dispatchHtmlHotPatch(path, { kind: "set_canvas_width", width });
        }}
        onSetViewLayout={handleSetViewLayout}
        onToggleVaultFold={(enabled) => patchHtmlUdeViewState(path, { vaultFoldEnabled: enabled })}
        onInsertComponent={handleInsertComponent}
        onApplyTheme={handleApplyTheme}
        onReloadPreview={() => {
          flushPendingSourceJournal();
          rebuildPreviewFromSession(session.source);
        }}
        onToggleTrust={() => void handleToggleTrust()}
        onRunProbe={handleRunProbe}
        onOpenPresent={() => {
          setPresentIndex(0);
          setPresentOpen(true);
        }}
        onFrozenPrint={handleFrozenPrint}
        onCommitElementText={handleCommitElementText}
        onCommitElementStyle={handleCommitElementStyle}
        onMoveElementPrev={() => prevSibling && handleMoveElement("before", prevSibling.sid)}
        onMoveElementNext={() => nextSibling && handleMoveElement("after", nextSibling.sid)}
        onRemoveElement={handleRemoveElement}
        onClearSelection={() => {
          patchHtmlUdeViewState(path, { selectedSid: null });
          dispatchHtmlHotPatch(path, { kind: "select_sid", sid: null });
        }}
        commands={ribbonCommands}
        zoom={zoom}
      />

      {findMode && (
        <HtmlFindReplaceBar
          source={session.source}
          mode={findMode}
          onClose={() => setFindMode(null)}
          onReveal={revealSourceOffset}
          onReplaceOne={handleReplaceOne}
          onReplaceAll={handleReplaceAll}
        />
      )}

      {/* 结构面包屑与静态安全态快速点选条（零脚本模式下也能一键选中节点直编） */}
      {viewLayout !== "source" && (() => {
        const crumbs: HtmlElementEntry[] = [];
        let cursor: HtmlElementEntry | null = selectedElement;
        while (cursor) {
          crumbs.unshift(cursor);
          cursor = cursor.parentSid ? (session.parseMap.bySid.get(cursor.parentSid) ?? null) : null;
        }
        const staticQuickPicks =
          !selectedElement && session.trustState !== "trusted" && session.interactionMode === "inspect"
            ? session.parseMap.elements
                .filter((e) => /^(h[1-6]|section|article|header|p|table)$/.test(e.tag))
                .slice(0, 8)
            : [];
        if (crumbs.length === 0 && staticQuickPicks.length === 0) return null;
        return (
          <nav className="ed-html-breadcrumb" aria-label="HTML 元素层级导航">
            {crumbs.length > 0 ? (
              crumbs.map((el, idx) => (
                <span key={el.sid} className="ed-html-crumb-item">
                  {idx > 0 && <span className="ed-html-crumb-sep">›</span>}
                  <button
                    type="button"
                    className={"ed-html-crumb-btn" + (el.sid === selectedElement?.sid ? " active" : "")}
                    onClick={() => {
                      patchHtmlUdeViewState(path, { selectedSid: el.sid });
                      dispatchHtmlHotPatch(path, { kind: "select_sid", sid: el.sid });
                    }}
                  >
                    {el.tag}
                    {el.idAttr ? `#${el.idAttr}` : ""}
                  </button>
                </span>
              ))
            ) : (
              <>
                <span className="ed-html-crumb-hint">静态安全态快速点选：</span>
                {staticQuickPicks.map((el) => (
                  <button
                    key={el.sid}
                    type="button"
                    className="ed-html-crumb-btn"
                    onClick={() => patchHtmlUdeViewState(path, { selectedSid: el.sid })}
                  >
                    {el.tag}
                    {el.idAttr ? `#${el.idAttr}` : ` #${el.sid}`}
                  </button>
                ))}
              </>
            )}
          </nav>
        );
      })()}

      {/* ED-HTML-1-1B：静态态默认可编辑；仅文档级脚本被零信任拦截时提示可显式授信 */}
      {staticEditingBanner && (
        <div
          role="status"
          style={{
            margin: "0 12px 6px",
            padding: "6px 10px",
            borderRadius: 6,
            fontSize: 12,
            lineHeight: 1.5,
            color: "#7c2d12",
            background: "#fff7ed",
            border: "1px solid #fed7aa",
          }}
        >
          文档脚本已由零信任沙箱拦截（当前可自由画布编辑）；如需运行交互脚本请点击「信任运行」。
        </div>
      )}

      {/* 主工作区：画布舞台 + CodeMirror 6 源码面板（三态统一） */}
      <div className={`ed-html-canvas-body is-${viewLayout}`}>
        {viewLayout !== "source" && (
          <div className="ed-html-stage-scroll">
            <div className="ed-html-stage-frame" style={{ maxWidth: stageMaxWidth, zoom }}>
              {!preview ? (
                <p className="ed-html-canvas-loading" role="status">
                  正在加载 HTML 预览…
                </p>
              ) : "error" in preview ? (
                <p className="ed-html-integrity-alert" role="alert">
                  {preview.error}
                </p>
              ) : (
                <>
                  {preview.scriptStatus === "unsupported" && (
                    <p role="status">当前平台仅支持静态 HTML 预览。</p>
                  )}
                  <iframe
                    key={`${preview.id}:${previewBuiltIdentityRef.current}`}
                    ref={iframeRef}
                    className="ed-html-stage-iframe"
                    style={{ height: `${iframeHeight}px` }}
                    title="HTML 交互预览"
                    src={preview.url}
                    sandbox={probeFrameReady ? "allow-scripts" : ""}
                    allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
                    referrerPolicy="no-referrer"
                  />
                </>
              )}
            </div>
          </div>
        )}

        {viewLayout !== "canvas" && (
          <div className={`ed-html-source-slot is-${viewLayout}`}>
            <HtmlUdeSplitPane
              source={session.source}
              parseMap={session.parseMap}
              vault={session.vault}
              selectedSid={session.selectedSid}
              vaultFoldEnabled={session.vaultFoldEnabled}
              onSelectSid={(sid) => {
                patchHtmlUdeViewState(path, { selectedSid: sid });
                dispatchHtmlHotPatch(path, { kind: "select_sid", sid });
              }}
              onToggleVaultFold={(enabled) =>
                patchHtmlUdeViewState(path, { vaultFoldEnabled: enabled })
              }
              onSourceChange={handleSourceChange}
              revealOffset={revealRequest?.offset ?? null}
              revealToken={revealRequest?.token}
            />
          </div>
        )}
      </div>

      {/* 演播模式安全隔离浮层 */}
      {presentOpen && activeSlide && (
        <div
          className="ed-html-present-overlay"
          role="dialog"
          aria-label="HTML 章节演播模式"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Escape") setPresentOpen(false);
            else if (e.key === "ArrowRight" || e.key === " ") {
              e.preventDefault();
              setPresentIndex((i) => Math.min(slides.length - 1, i + 1));
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              setPresentIndex((i) => Math.max(0, i - 1));
            }
          }}
        >
          <div className="ed-html-present-header">
            <span className="ed-html-present-title">
              {activeSlide.title}（{safeSlideIdx + 1} / {slides.length}）
            </span>
            <div className="ed-html-present-actions">
              <button
                type="button"
                className="ed-html-present-btn"
                disabled={safeSlideIdx <= 0}
                onClick={() => setPresentIndex((i) => Math.max(0, i - 1))}
              >
                上一页
              </button>
              <button
                type="button"
                className="ed-html-present-btn"
                disabled={safeSlideIdx >= slides.length - 1}
                onClick={() => setPresentIndex((i) => Math.min(slides.length - 1, i + 1))}
              >
                下一页
              </button>
              <button
                type="button"
                className="ed-html-present-btn is-primary"
                onClick={() => setPresentOpen(false)}
              >
                退出演播
              </button>
            </div>
          </div>
          <iframe
            className="ed-html-present-frame"
            title={`演播页 ${safeSlideIdx + 1}`}
            sandbox=""
            srcDoc={activeSlide.safeHtml}
          />
        </div>
      )}

      {contextMenu && htmlMenuTarget && (
        <SurfaceContextMenu
          surface="editor.html"
          context={{ target: htmlMenuTarget }}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          ariaLabel="HTML 元素上下文菜单"
        />
      )}

      {exportStatus && (
        <div role="status" style={{ padding: "2px 12px", fontSize: 12, color: "#475569" }}>
          {exportStatus}
        </div>
      )}

      {frozenPrintHtml && (
        <>
          <style>{`@media print { body * { visibility: hidden !important; } #binder-html-print-root, #binder-html-print-root * { visibility: visible !important; } #binder-html-print-root { display: block !important; position: fixed !important; inset: 0 !important; z-index: 9999 !important; background: #fff !important; } }`}</style>
          <div
            id="binder-html-print-root"
            style={{ position: "fixed", inset: 0, zIndex: 80, background: "#ffffff" }}
          >
            <iframe
              title="HTML 定格打印快照"
              srcDoc={frozenPrintHtml}
              style={{ width: "100%", height: "100%", border: 0 }}
              onLoad={() => {
                window.setTimeout(() => runFrozenPrintRef.current(), 80);
              }}
            />
          </div>
        </>
      )}

      {promptState && (
        <HtmlInlinePrompt
          title={
            promptState.kind === "link"
              ? "编辑链接"
              : promptState.kind === "image-insert"
                ? "插入图片"
                : "替换图片"
          }
          label={promptState.kind === "link" ? "链接地址" : "工作区相对路径"}
          placeholder={promptState.kind === "link" ? "https:// 或 ./page.html" : "./assets/image.png"}
          initialValue={promptState.initial}
          error={promptState.error}
          confirmLabel={promptState.kind === "link" ? "应用链接" : "应用图片"}
          onSubmit={submitPrompt}
          onCancel={() => setPromptState(null)}
        />
      )}

      <EditorStatusBar
        editor={null}
        metrics={statusMetrics}
        tabState={edSession?.tabState ?? "normal"}
        converting={false}
        editFormat="html_file"
        sourceView={viewLayout === "source"}
        sourceText={session.source}
        onSave={() => void handleSave(false)}
      />
    </div>
  );
}
