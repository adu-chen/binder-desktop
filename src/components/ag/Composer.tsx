import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { EditorContent, useEditor, type Editor as TipTapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  agStore,
  clearPersistedComposerDraft,
  emptyComposerDraft,
  loadPersistedComposerDraft,
  MAX_QUEUED_PROMPTS,
  savePersistedComposerDraft,
  selectSessionTurnState,
  shallowEqual,
  useAgStoreSelector,
  type AgentComposerDraft,
} from "../../store/agStore";
import { workspaceShell } from "../../store/workspaceShell";
import { modelKey, modelStore, resolveVisionSupport, useModelStore } from "../../store/modelStore";
import { cancelActiveTurn, compactSession, forkSession, listPresetModels, startTurn } from "../../services/agService";
import { EditQueueBar } from "./EditQueueBar";
import { useWsStore } from "../../store/wsStore";
import {
  DOC_REF_MIME,
  SELECTION_REF_MIME,
  readDocRefData,
  readSelectionRefData,
} from "../../services/edLocate";
import {
  REFERENCE_MIME,
  coerceReferencePayload,
  dataTransferHasAnyType,
  isImageFile,
  isImageFileName,
  longTextMeta,
  makeDocReference,
  makeReferenceToken,
  makeSelectionReference,
  promptTextFromParts,
  referenceFromPlainTextPaste,
  referenceKey,
  registerReferenceInsertHandler,
  type MessageContentPart,
  type ModelCapabilityResolution,
  type ReferencePayload,
  type ReferenceTokenAttrs,
  type StagedAttachmentRef,
} from "../../services/referencePayload";
import {
  MAX_ATTACHMENTS_PER_TURN,
  captureScreenAttachment,
  copyImageToClipboard,
  readAttachmentPreview,
  stageBrowserFileAttachment,
  stageWorkspaceFileAttachment,
  unstageAttachment,
  type ScreenCaptureMode,
} from "../../services/referencePayloadAttachments";
import { isIpcError } from "../../services/ipcClient";
import { devTrace } from "../../services/feDevLog";
import { DRAG_SESSION_MIME, resolveReferenceDrag } from "../../services/referenceDrag";
import type { ModelOption } from "../../store/modelStore";
import { SettingsModal } from "../settings/SettingsModal";
import { ScreenCaptureAnnotatorDialog } from "./ScreenCaptureAnnotatorDialog";
import { selectBoundSession, useAgentWindowMode, useBoundSessionIdOverride } from "./AgentSessionContext";
import { dispatchFloatAction, getFloatingWorkspaceId } from "../../services/agentFloatBridge";

function resolveActiveWorkspaceId(): string | undefined {
  return workspaceShell.getSnapshot().activeWorkspace?.workspaceId ?? getFloatingWorkspaceId();
}

function providerShortTag(provider: string): string {
  const p = provider.trim().toLowerCase();
  if (p === "deepseek") return "DS";
  if (p === "openai") return "OA";
  if (p === "anthropic") return "AN";
  if (p === "gemini") return "GM";
  return (provider.trim().slice(0, 2) || "AI").toUpperCase();
}

function modelCapabilityBadges(
  model: ModelOption,
  visionResolutions?: Record<string, ModelCapabilityResolution>,
): string[] {
  const badges: string[] = [];
  const ctx = typeof model.limits?.contextWindow === "number" ? model.limits.contextWindow : 0;
  if (ctx >= 1000) badges.push(`${Math.round(ctx / 1000)}K`);
  const reasoning = typeof model.capabilities?.reasoning === "string" ? model.capabilities.reasoning : "none";
  if (reasoning !== "none") badges.push("推理");
  if (resolveVisionSupport(model, visionResolutions) === "supported") badges.push("视觉");
  return badges;
}

/**
 * @GOV
 * codes:    BR-REF-DATA-004-DATA-AG-REF-INJECT-033
 * type:     DATA
 * chain:    REF-INJECT
 * rules:    BR-REF-DATA-004
 * term_ref: TERM-REF-004, TERM-REF-003
 * boundary: in=ReferencePayload | out=ReferenceTokenInlineAtom
 */
const ReferenceTokenNode = Node.create({
  name: "referenceToken",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  draggable: true,

  addAttributes() {
    return {
      refId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-ref-id"),
        renderHTML: (attrs: Record<string, unknown>) => ({ "data-ref-id": String(attrs.refId ?? "") }),
      },
      kind: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-ref-kind"),
        renderHTML: (attrs: Record<string, unknown>) => ({ "data-ref-kind": String(attrs.kind ?? "") }),
      },
      label: {
        default: "引用",
        parseHTML: (element: HTMLElement) => element.getAttribute("data-ref-label") ?? "引用",
        renderHTML: (attrs: Record<string, unknown>) => ({ "data-ref-label": String(attrs.label ?? "引用") }),
      },
      payload: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const raw = element.getAttribute("data-ref-payload");
          if (!raw) return null;
          try {
            return JSON.parse(decodeURIComponent(raw));
          } catch {
            return null;
          }
        },
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-ref-payload": encodeURIComponent(JSON.stringify(attrs.payload ?? null)),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-reference-token]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const label = String(node.attrs.label ?? "引用");
    const kind = String(node.attrs.kind ?? "unknown");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-reference-token": "true",
        class: `ref-token ref-token-${kind}`,
      }),
      label,
    ];
  },
});

interface MentionQuery {
  query: string;
  from: number;
  to: number;
}

const REFERENCE_DRAG_TYPES = [
  REFERENCE_MIME,
  DRAG_SESSION_MIME,
  SELECTION_REF_MIME,
  DOC_REF_MIME,
  "text/uri-list",
  "text/plain",
] as const;

function activeMentionQuery(editor: TipTapEditor): MentionQuery | null {
  const { $from } = editor.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const prev = at === 0 ? "" : before[at - 1];
  if (prev && !/\s/.test(prev)) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { query, from: $from.start() + at, to: $from.pos };
}

function attrsFromNode(node: JSONContent): ReferenceTokenAttrs | null {
  const attrs = node.attrs as Partial<ReferenceTokenAttrs> | undefined;
  if (!attrs || typeof attrs.refId !== "string" || typeof attrs.label !== "string") return null;
  const payload = coerceReferencePayload(attrs.payload);
  if (!payload || attrs.kind !== payload.kind) return null;
  return { refId: attrs.refId, kind: payload.kind, label: attrs.label, payload };
}

function appendText(parts: MessageContentPart[], text: string) {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last?.type === "text") last.text += text;
  else parts.push({ type: "text", text });
}

function serializeEditor(editor: TipTapEditor): {
  doc: JSONContent;
  parts: MessageContentPart[];
  references: ReferencePayload[];
  tokens: ReferenceTokenAttrs[];
  prompt: string;
} {
  const parts: MessageContentPart[] = [];
  const tokens: ReferenceTokenAttrs[] = [];
  const references: ReferencePayload[] = [];
  const seen = new Set<string>();
  const doc = editor.getJSON();

  const visitInline = (node: JSONContent) => {
    if (node.type === "text") {
      appendText(parts, node.text ?? "");
      return;
    }
    if (node.type === "referenceToken") {
      const token = attrsFromNode(node);
      if (!token) return;
      parts.push({ type: "reference", ...token });
      tokens.push(token);
      const key = referenceKey(token.payload);
      if (!seen.has(key)) {
        references.push(token.payload);
        seen.add(key);
      }
      return;
    }
    node.content?.forEach(visitInline);
  };

  doc.content?.forEach((block, index) => {
    if (index > 0) appendText(parts, "\n");
    block.content?.forEach(visitInline);
  });

  return { doc, parts, references, tokens, prompt: promptTextFromParts(parts) };
}

function tokenNode(token: ReferenceTokenAttrs): JSONContent {
  return { type: "referenceToken", attrs: token };
}

function safeFocusEditor(editor: TipTapEditor) {
  try {
    editor.view.focus();
  } catch {
    // Focus is best-effort for drag/drop and paste; insertion still uses the current selection.
  }
}

// F7：@ 候选仅可读文档（md/markdown/docx/html/txt/rtf），资源文件不进入引用候选。
const READABLE_DOC_EXT = new Set(["md", "markdown", "docx", "html", "htm", "txt", "rtf"]);
// ExternalContentRef（TERM-REF-005 / BR-SYS-DATA-007）：有可用只读解析路径（Web File API 纯文本）的扩展名。
const EXTERNAL_READABLE_EXT = new Set(["md", "markdown", "txt", "html", "htm", "rtf"]);
/** 外部文件内容注入上限（防御性截断；仅当前回合 data-only，不落盘/不转存）。 */
const EXTERNAL_CONTENT_CAP = 20000;

function isReadableExternalFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return EXTERNAL_READABLE_EXT.has(name.slice(dot + 1).toLowerCase());
}

function readExternalFileReference(file: File): Promise<ReferencePayload> {
  const base: ReferencePayload = { kind: "file", name: file.name, size: file.size };
  // ExternalContentRef（BR-SYS-DATA-007 / TERM-REF-005）：可读纯文本扩展名经 Web File API 只读解析内容
  // 进当前回合（data-only、不扫描目录/不写盘/不转存）；不可读扩展名仅取元数据，不伪称已读。
  if (!isReadableExternalFileName(file.name)) return Promise.resolve(base);
  return file
    .text()
    .then((text) =>
      text.length > EXTERNAL_CONTENT_CAP
        ? { ...base, readContent: text.slice(0, EXTERNAL_CONTENT_CAP) }
        : { ...base, readContent: text },
    )
    .catch(() => base); // 读取失败：保留元数据，不伪称已读
}

function payloadFromTransfer(dataTransfer: DataTransfer): ReferencePayload | null {
  // REF-REFERENCE-REPAIR-01 F1：优先解析统一 drag session 通道（REFERENCE_MIME → DRAG_SESSION_MIME →
  // text/plain marker，命中即消费清理），再回落旧 selection/doc MIME 与 uri/plain 分类。
  // 外部文件（含内容读取）由 onPaste/onDrop 的独立异步路径处理，不在此同步链。
  const sessionResolved = resolveReferenceDrag(dataTransfer);
  if (sessionResolved) return sessionResolved;
  const selection = readSelectionRefData(dataTransfer);
  if (selection) return makeSelectionReference(selection);
  const doc = readDocRefData(dataTransfer);
  if (doc) return makeDocReference(doc.relPath);
  const uri = dataTransfer.getData("text/uri-list");
  const plain = dataTransfer.getData("text/plain");
  return referenceFromPlainTextPaste(uri || plain);
}

/**
 * Composer（A-SYS-C-T-02 §4.6 · PI-AG-REF-TOKEN-01）。
 * 输入区使用 TipTap inline atom 承载 ReferenceToken：拖拽/粘贴/@mention 都进入正文流；草稿 chip/tray
 * 只是引用摘要，发送后清空，已发送消息用同一 MessageContentPart 渲染。
 */
const HIDE_CAPTURE_WINDOW_KEY = "binder.ag.hideCaptureWindow";

function formatTokenCount(tokens: number | null | undefined): string {
  const value = tokens ?? 0;
  if (value <= 0) return "0";
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1)}K`;
  }
  return String(value);
}

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-023
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=ComposerProps | out=ComposerSurface | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function Composer() {
  const boundSessionId = useBoundSessionIdOverride();
  const isFloating = useAgentWindowMode() === "floating";
  const {
    sessionId,
    sessionMode,
    sessionPermissionLevel,
    sending,
    blockedByDecision,
    resumingClarification,
    queuedCount,
  } = useAgStoreSelector((state) => {
    const session = selectBoundSession(state, boundSessionId);
    const turnState = selectSessionTurnState(state, session.id);
    return {
      sessionId: turnState.sessionId,
      sessionMode: session.mode,
      sessionPermissionLevel: session.permissionLevel ?? "standard",
      sending: turnState.sendingInThisSession,
      blockedByDecision: turnState.blockedByDecision,
      resumingClarification: session.messages.some((message) => message.turnStatus === "clarifying"),
      queuedCount: session.queuedPrompts?.length ?? 0,
    };
  }, shallowEqual);
  const { models, capabilityPref, visionResolutions } = useModelStore();
  const currentModel = modelStore.availableFor("agentEdit");
  const agentModelKey = capabilityPref.agentEdit.mode === "explicit"
    ? capabilityPref.agentEdit.modelKey
    : modelStore.getSnapshot().selectedKey;
  const [modelError, setModelError] = useState("");
  const [attachmentError, setAttachmentError] = useState("");
  const [lightboxAtt, setLightboxAtt] = useState<StagedAttachmentRef | null>(null);
  const [lightboxHdUrl, setLightboxHdUrl] = useState<string | null>(null);
  const [loadingLightboxHd, setLoadingLightboxHd] = useState(false);
  const [draftThumbUrls, setDraftThumbUrls] = useState<Record<string, string>>({});
  const [viewingLongText, setViewingLongText] = useState<{
    label: string;
    text: string;
    charCount: number;
    lineCount: number;
  } | null>(null);
  const [copiedLongText, setCopiedLongText] = useState(false);
  const attachLightboxRef = useRef<HTMLDivElement>(null);
  const attachLongTextRef = useRef<HTMLDivElement>(null);
  useFocusTrap(attachLightboxRef, Boolean(lightboxAtt));
  useFocusTrap(attachLongTextRef, Boolean(viewingLongText));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { docs } = useWsStore();

  const [draft, setDraft] = useState<AgentComposerDraft>(() => {
    const snap = agStore.getSnapshot();
    const current = snap.sessions.find((s) => s.id === sessionId);
    const inMemory = current?.composerDraft;
    if (inMemory && (inMemory.prompt.trim() || inMemory.tokens.length > 0 || (inMemory.attachments?.length ?? 0) > 0)) return inMemory;
    const wsId = resolveActiveWorkspaceId();
    return loadPersistedComposerDraft(wsId, sessionId) ?? inMemory ?? emptyComposerDraft();
  });
  const contextBudget = useAgStoreSelector((state) => state.contextBudgets[sessionId] ?? state.contextBudget);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const [contextBusy, setContextBusy] = useState(false);
  const [contextNote, setContextNote] = useState<string | null>(null);
  const attachmentsRef = useRef<StagedAttachmentRef[]>(draft.attachments ?? []);
  attachmentsRef.current = draft.attachments ?? [];
  const [atQuery, setAtQuery] = useState<MentionQuery | null>(null);
  const [atSelectedIndex, setAtSelectedIndex] = useState(0);
  const [escStopArmed, setEscStopArmed] = useState(false);
  const escStopTimerRef = useRef<number | null>(null);
  const lastCompositionEndRef = useRef(0);
  const draftPersistTimerRef = useRef<number | null>(null);
  const [modelPop, setModelPop] = useState(false);
  const modelPopRef = useRef<HTMLDivElement>(null);
  const [permPop, setPermPop] = useState(false);
  const permPopRef = useRef<HTMLDivElement>(null);
  const [attachMenu, setAttachMenu] = useState(false);
  const [hideCaptureWindow, setHideCaptureWindow] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem(HIDE_CAPTURE_WINDOW_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const [capturing, setCapturing] = useState(false);
  const [annotator, setAnnotator] = useState<{ attachment: StagedAttachmentRef; src: string } | null>(null);
  const [modelCatalogStatus, setModelCatalogStatus] = useState("");
  const modelCatalogRequestRef = useRef(0);
  const [configOpen, setConfigOpen] = useState(false);
  const [gateNotice, setGateNotice] = useState(false);
  const draftSessionIdRef = useRef(sessionId);
  const applyingSessionDraftRef = useRef(false);

  useEffect(() => () => {
    modelCatalogRequestRef.current += 1;
    if (escStopTimerRef.current !== null) window.clearTimeout(escStopTimerRef.current);
    if (draftPersistTimerRef.current !== null) window.clearTimeout(draftPersistTimerRef.current);
  }, []);

  useEffect(() => {
    if (!sending && escStopArmed) {
      setEscStopArmed(false);
      if (escStopTimerRef.current !== null) {
        window.clearTimeout(escStopTimerRef.current);
        escStopTimerRef.current = null;
      }
    }
  }, [sending, escStopArmed]);

  useEffect(() => {
    setAtSelectedIndex(0);
  }, [atQuery?.query]);

  useEffect(() => {
    if (!permPop) return;
    const onOutside = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof globalThis.Node && permPopRef.current?.contains(target)) return;
      setPermPop(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setPermPop(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [permPop]);

  // 附件菜单：Esc 与外部点击关闭（与权限气泡同款交互）。
  useEffect(() => {
    if (!attachMenu) return;
    const onOutside = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof globalThis.Node && attachMenuRef.current?.contains(target)) return;
      setAttachMenu(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setAttachMenu(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [attachMenu]);

  useEffect(() => {
    if (!modelPop) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof globalThis.Node && modelPopRef.current?.contains(target)) return;
      setModelPop(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setModelPop(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modelPop]);

  const refreshPresetCatalog = () => {
    const requestId = ++modelCatalogRequestRef.current;
    setModelCatalogStatus("正在同步可用模型…");
    void listPresetModels()
      .then((list) => {
        if (modelCatalogRequestRef.current !== requestId) return;
        if (!list.length) {
          setModelCatalogStatus("预设清单为空；当前显示本地清单");
          return;
        }
        modelStore.mergePresetModels(
          list.map((model) => ({
            provider: model.provider,
            model: model.model,
            label: model.label,
            source: "preset" as const,
            ...(model.driver ? { driver: model.driver } : {}),
            ...(model.limits ? { limits: model.limits } : {}),
            ...(model.capabilities ? { capabilities: model.capabilities } : {}),
          })),
        );
        setModelCatalogStatus("");
      })
      .catch(() => {
        if (modelCatalogRequestRef.current === requestId) {
          setModelCatalogStatus("预设清单同步失败；当前显示本地清单，重新打开可重试");
        }
      });
  };

  const syncDraftAttachments = (nextAttachments: StagedAttachmentRef[]) => {
    attachmentsRef.current = nextAttachments;
    const sid = draftSessionIdRef.current;
    setDraft((prev) => {
      const nextDraft: AgentComposerDraft = {
        ...prev,
        ...(nextAttachments.length > 0 ? { attachments: nextAttachments } : { attachments: undefined }),
      };
      agStore.setComposerDraft(sid, nextDraft);
      const wsId = resolveActiveWorkspaceId();
      savePersistedComposerDraft(wsId, sid, nextDraft);
      return nextDraft;
    });
  };

  const appendStagedAttachments = (items: StagedAttachmentRef[]) => {
    if (items.length === 0) return;
    const current = attachmentsRef.current;
    const next = [...current];
    for (const item of items) {
      if (next.length >= MAX_ATTACHMENTS_PER_TURN) {
        setAttachmentError(`单条消息最多附加 ${MAX_ATTACHMENTS_PER_TURN} 个附件。`);
        break;
      }
      if (next.some((existing) => existing.attachmentId === item.attachmentId)) continue;
      next.push(item);
    }
    syncDraftAttachments(next);
  };

  /** EMB-SCREEN-CAPTURE-02：打开标注器（截屏后自动弹出，也可从缩略图随时二次标注）。 */
  const openAnnotator = async (att: StagedAttachmentRef) => {
    const cached = att.previewUrl ?? draftThumbUrls[att.attachmentId];
    if (cached) {
      setAnnotator({ attachment: att, src: cached });
      return;
    }
    try {
      const src = await readAttachmentPreview(draftSessionIdRef.current, att);
      if (!src) {
        setAttachmentError("无法加载该图片进行标注，请重试。");
        return;
      }
      setAnnotator({ attachment: att, src });
    } catch (err: unknown) {
      setAttachmentError(err instanceof Error ? err.message : "无法加载该图片进行标注。");
    }
  };

  /** 完成标注：用标注版替换原附件，并清理旧临时附件（零残留）。 */
  const applyAnnotation = async (file: File) => {
    const current = annotator;
    if (!current) return;
    const sid = draftSessionIdRef.current;
    // 标注版先写系统剪贴板：用户在任意应用 Cmd+V 即可粘贴标注后的截图。
    try {
      await copyImageToClipboard(file);
    } catch (err: unknown) {
      devTrace("AG_VISUAL", "WARN", "annotator.clipboard_write_failed", "标注图写入剪贴板失败", {
        meta: { reason: err instanceof Error ? err.message : String(err) },
      });
    }
    try {
      const staged = await stageBrowserFileAttachment(sid, file);
      const next = attachmentsRef.current.map((item) =>
        item.attachmentId === current.attachment.attachmentId ? staged : item,
      );
      syncDraftAttachments(next);
      if (current.attachment.source === "staged") {
        void unstageAttachment(sid, current.attachment.attachmentId);
      }
    } catch (err: unknown) {
      // 标注图保存失败时保留原图，绝不丢失用户截屏。
      devTrace("AG_VISUAL", "WARN", "annotator.stage_failed", "标注图暂存失败，已保留原图", {
        meta: { reason: err instanceof Error ? err.message : String(err) },
      });
      setAttachmentError(err instanceof Error ? err.message : "标注图保存失败，已保留原图。");
    } finally {
      setAnnotator(null);
    }
  };

  /** EMB-SCREEN-CAPTURE-01：系统截屏直接落入当前输入框附件区（与粘贴/上传完全同构）。 */
  const runScreenCapture = async (mode: ScreenCaptureMode) => {
    if (capturing) return;
    setAttachMenu(false);
    setAttachmentError("");
    setCapturing(true);
    try {
      const ref = await captureScreenAttachment(
        draftSessionIdRef.current,
        mode,
        hideCaptureWindow,
      );
      appendStagedAttachments([ref]);
      await openAnnotator(ref);
    } catch (err: unknown) {
      const code = isIpcError(err) ? err.code : "";
      // 用户 Esc 取消：静默恢复，绝不弹错误横幅。
      if (code === "SYS_SCREEN_CAPTURE_CANCELLED") return;
      if (code === "SYS_SCREEN_CAPTURE_PERMISSION_DENIED") {
        setAttachmentError(
          "未获得屏幕录制权限，请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许 Binder 后重试",
        );
        return;
      }
      setAttachmentError(
        err instanceof Error && err.message ? err.message : "截屏失败，请稍后重试。",
      );
    } finally {
      setCapturing(false);
    }
  };

  const stageAndAttachBrowserFiles = async (files: File[], dropPos?: number) => {
    setAttachmentError("");
    const imageFiles: File[] = [];
    const otherFiles: File[] = [];
    for (const file of files.slice(0, MAX_ATTACHMENTS_PER_TURN)) {
      if (isImageFile(file)) imageFiles.push(file);
      else otherFiles.push(file);
    }
    if (otherFiles.length > 0) {
      const payloads = await Promise.all(otherFiles.map(readExternalFileReference));
      payloads.forEach((payload, index) => {
        insertReferencePayload(payload, undefined, index === 0 ? dropPos : undefined);
      });
    }
    if (imageFiles.length > 0) {
      const sid = draftSessionIdRef.current;
      const staged: StagedAttachmentRef[] = [];
      for (const img of imageFiles) {
        if (attachmentsRef.current.length + staged.length >= MAX_ATTACHMENTS_PER_TURN) {
          setAttachmentError(`单条消息最多附加 ${MAX_ATTACHMENTS_PER_TURN} 个附件。`);
          break;
        }
        try {
          const ref = await stageBrowserFileAttachment(sid, img);
          staged.push(ref);
        } catch (err: unknown) {
          setAttachmentError(err instanceof Error ? err.message : `暂存图片「${img.name}」失败。`);
        }
      }
      appendStagedAttachments(staged);
    }
  };

  const removeAttachment = (att: StagedAttachmentRef) => {
    const next = attachmentsRef.current.filter((item) => item.attachmentId !== att.attachmentId);
    syncDraftAttachments(next);
    setAttachmentError("");
    if (att.source === "staged") {
      void unstageAttachment(draftSessionIdRef.current, att.attachmentId);
    }
  };

  const refreshDraft = (editor: TipTapEditor) => {
    if (applyingSessionDraftRef.current) return;
    const next = serializeEditor(editor);
    const currentAttachments = attachmentsRef.current;
    const nextDraft: AgentComposerDraft = {
      doc: next.doc,
      tokens: next.tokens,
      prompt: next.prompt,
      ...(currentAttachments.length > 0 ? { attachments: currentAttachments } : {}),
    };
    const sid = draftSessionIdRef.current;
    setDraft(nextDraft);
    agStore.setComposerDraft(sid, nextDraft);
    setAtQuery(activeMentionQuery(editor));
    if (draftPersistTimerRef.current !== null) window.clearTimeout(draftPersistTimerRef.current);
    const wsId = resolveActiveWorkspaceId();
    draftPersistTimerRef.current = window.setTimeout(() => {
      savePersistedComposerDraft(wsId, sid, nextDraft);
    }, 300);
  };

  const defaultPlaceholder = sending
    ? "描述你想要的修改…（@ 引用文档 · Shift+Enter 换行）"
    : "描述你想要的修改…（@ 引用文档 · Enter 发送 · Shift+Enter 换行）";
  const decisionPlaceholder = "存在待决策项，请先在上方确认或取消后继续对话…";
  const placeholderText = blockedByDecision ? decisionPlaceholder : defaultPlaceholder;

  const editor = useEditor({
    extensions: [StarterKit, ReferenceTokenNode],
    content: draft.doc,
    editorProps: {
      attributes: {
        class: "composer-prosemirror",
        role: "textbox",
        "aria-label": "Agent 输入",
        "data-placeholder": placeholderText,
      },
    },
    onCreate: ({ editor }) => refreshDraft(editor),
    onUpdate: ({ editor }) => refreshDraft(editor),
    onSelectionUpdate: ({ editor }) => setAtQuery(activeMentionQuery(editor)),
  });

  useEffect(() => {
    if (!editor?.view?.dom) return;
    editor.view.dom.setAttribute("data-placeholder", placeholderText);
  }, [editor, placeholderText]);

  useEffect(() => {
    if (!blockedByDecision && gateNotice) {
      setGateNotice(false);
    }
  }, [blockedByDecision, gateNotice]);

  useEffect(() => {
    if (!editor || draftSessionIdRef.current === sessionId) return;
    const latestSession = agStore.getSnapshot().sessions.find((s) => s.id === sessionId);
    const inMemory = latestSession?.composerDraft;
    const wsId = resolveActiveWorkspaceId();
    const nextDraft = (inMemory && (inMemory.prompt.trim() || inMemory.tokens.length > 0))
      ? inMemory
      : (loadPersistedComposerDraft(wsId, sessionId) ?? inMemory ?? emptyComposerDraft());
    applyingSessionDraftRef.current = true;
    editor.commands.setContent(nextDraft.doc, { emitUpdate: false });
    applyingSessionDraftRef.current = false;
    draftSessionIdRef.current = sessionId;
    setDraft(nextDraft);
    setAtQuery(activeMentionQuery(editor));
    setModelPop(false);
  }, [editor, sessionId]);

  useEffect(() => {
    if (sessionMode === "build") {
      if (isFloating) void dispatchFloatAction({ type: "setMode", sessionId, mode: "edit" });
      else agStore.setMode("edit", sessionId);
    }
  }, [isFloating, sessionId, sessionMode]);

  // REQ-REF-010：@ 候选覆盖可读文档与工作区图片资产（PNG/JPEG/WebP）。
  const isReadableReferenceDoc = (relPath: string): boolean => {
    const dot = relPath.lastIndexOf(".");
    if (dot < 0) return false;
    const ext = relPath.slice(dot + 1).toLowerCase();
    return READABLE_DOC_EXT.has(ext) || isImageFileName(relPath);
  };
  const fileDocs = docs.filter((d) => !d.isDir && isReadableReferenceDoc(d.relPath));
  const atMatches = atQuery
    ? fileDocs.filter((d) => d.relPath.toLowerCase().includes(atQuery.query.toLowerCase())).slice(0, 8)
    : [];

  const insertReferencePayload = (payload: ReferencePayload, range?: { from: number; to: number }, pos?: number) => {
    if (!editor) return;
    const token = makeReferenceToken(payload);
    safeFocusEditor(editor);
    const chain = editor.chain();
    if (pos !== undefined) chain.setTextSelection(pos);
    if (range) chain.deleteRange(range);
    chain.insertContent([tokenNode(token), { type: "text", text: " " }]).run();
    setAtQuery(null);
  };

  // 侧栏面板（记忆库等）经引用注入总线注入引用（BR-SYS-DATA-007 / TERM-AST-002，data-only）。
  useEffect(() => {
    if (!editor) return;
    registerReferenceInsertHandler(insertReferencePayload);
    return () => registerReferenceInsertHandler(null);
  }, [editor, insertReferencePayload]);

  const selectAtMention = (relPath: string) => {
    if (!atQuery) return;
    if (isImageFileName(relPath)) {
      const range = { from: atQuery.from, to: atQuery.to };
      if (editor) {
        safeFocusEditor(editor);
        editor.chain().deleteRange(range).run();
      }
      setAtQuery(null);
      setAttachmentError("");
      void stageWorkspaceFileAttachment(draftSessionIdRef.current, relPath)
        .then((ref) => appendStagedAttachments([ref]))
        .catch((err: unknown) => {
          setAttachmentError(err instanceof Error ? err.message : `引用工作区图片「${relPath}」失败。`);
        });
      return;
    }
    insertReferencePayload(makeDocReference(relPath), { from: atQuery.from, to: atQuery.to });
  };

  const removeReferenceToken = (refId: string) => {
    if (!editor) return;
    let range: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "referenceToken" && node.attrs.refId === refId) {
        range = { from: pos, to: pos + node.nodeSize };
        return false;
      }
      return true;
    });
    if (range) {
      safeFocusEditor(editor);
      editor.chain().deleteRange(range).run();
    }
  };

  const clearComposerDraft = () => {
    if (!editor) return;
    editor.commands.clearContent(true);
    attachmentsRef.current = [];
    const emptyDraft = emptyComposerDraft();
    setDraft(emptyDraft);
    agStore.setComposerDraft(draftSessionIdRef.current, emptyDraft);
    clearPersistedComposerDraft(resolveActiveWorkspaceId(), draftSessionIdRef.current);
    setAtQuery(null);
    setAttachmentError("");
  };

  const draftAttachments = draft.attachments ?? [];

  useEffect(() => {
    let cancelled = false;
    const missing = draftAttachments.filter(
      (att) => att.mediaKind === "image" && !att.previewUrl && !draftThumbUrls[att.attachmentId],
    );
    if (missing.length === 0) return;
    for (const att of missing) {
      void readAttachmentPreview(draftSessionIdRef.current, att).then((url) => {
        if (!cancelled && url) {
          setDraftThumbUrls((prev) => (prev[att.attachmentId] === url ? prev : { ...prev, [att.attachmentId]: url }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [draftAttachments, draftThumbUrls]);

  useEffect(() => {
    if (!lightboxAtt || lightboxAtt.mediaKind !== "image") {
      setLightboxHdUrl(null);
      setLoadingLightboxHd(false);
      return;
    }
    const cached = draftThumbUrls[lightboxAtt.attachmentId];
    if (cached) {
      setLightboxHdUrl(cached);
      setLoadingLightboxHd(false);
      return;
    }
    let cancelled = false;
    setLightboxHdUrl(null);
    setLoadingLightboxHd(true);
    void readAttachmentPreview(draftSessionIdRef.current, lightboxAtt).then((url) => {
      if (cancelled) return;
      if (url) {
        setLightboxHdUrl(url);
        setDraftThumbUrls((prev) => ({ ...prev, [lightboxAtt.attachmentId]: url }));
      }
      setLoadingLightboxHd(false);
    });
    return () => {
      cancelled = true;
    };
  }, [lightboxAtt, draftThumbUrls]);

  const openLongTextModal = (token: ReferenceTokenAttrs) => {
    if (token.payload.kind !== "long_text") return;
    const meta = longTextMeta(token.payload.text, token.payload.charCount);
    setCopiedLongText(false);
    setViewingLongText({
      label: token.label,
      text: token.payload.text,
      charCount: meta.charCount,
      lineCount: meta.lineCount,
    });
  };
  // EMB-SCREEN-CAPTURE-02（人类裁决）：前端不再按模型视觉标注拦截带图消息，
  // 一律允许发送，交给后端视觉管线（原生读图 / B2 视觉观察桥 / 模型自身反馈）处理。

  const send = () => {
    if (!editor) return;
    // AG-1.0-DECISION-CARD-01 / F4：统一复用 selectSessionTurnState 的会话级待裁决判定，
    // 仅在存在真实未决 DecisionRequest 时门控，绝不因异步 DiffCard 或已终结回合的残留项锁死输入框。
    if (selectSessionTurnState(agStore.getSnapshot(), sessionId).blockedByDecision) {
      setGateNotice(true);
      return;
    }
    const snapshot = serializeEditor(editor);
    const submittedAttachments = attachmentsRef.current;
    if (!snapshot.prompt.trim() && snapshot.references.length === 0 && submittedAttachments.length === 0) return;

    // 会话级隔离：只有本会话运行中才进入待发队列；其他会话运行不阻断本会话新回合。
    const liveAg = agStore.getSnapshot();
    if (liveAg.activeTurns[sessionId]) {
      if (queuedCount >= MAX_QUEUED_PROMPTS) return;
      const queuePayload = {
        prompt: snapshot.prompt.trim() || (submittedAttachments.length > 0 ? "请参考以上附件内容" : "请参考以上引用内容"),
        references: snapshot.references,
        displayParts: snapshot.parts,
        ...(submittedAttachments.length > 0 ? { attachments: submittedAttachments } : {}),
      };
      if (isFloating) {
        void dispatchFloatAction({ type: "enqueuePrompt", sessionId, item: queuePayload });
        clearComposerDraft();
      } else {
        const added = agStore.enqueuePrompt(sessionId, queuePayload);
        if (added) clearComposerDraft();
      }
      return;
    }

    if (!currentModel && !resumingClarification) {
      setModelError(`AG_MODEL_UNAVAILABLE：所选模型 ${agentModelKey} 不可用，请先重新选择。`);
      return;
    }
    setModelError("");
    const turnOpts = {
      targetSessionId: sessionId,
      references: snapshot.references,
      displayParts: snapshot.parts,
      ...(submittedAttachments.length > 0 ? { attachments: submittedAttachments } : {}),
    };
    const promise = isFloating
      ? dispatchFloatAction({ type: "startTurn", sessionId, prompt: snapshot.prompt, opts: turnOpts })
      : Promise.resolve(startTurn(snapshot.prompt, turnOpts));
    void promise.catch((error: unknown) => {
      setModelError(error instanceof Error ? error.message : "模型选择不可用，未发送请求。");
    });
    clearComposerDraft();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!editor) return;
    // 三层 IME 防护：覆盖 Safari compositionend 后 10ms 延迟 keydown。
    if (
      e.nativeEvent.isComposing
      || e.keyCode === 229
      || (performance.now() - lastCompositionEndRef.current < 10)
    ) {
      return;
    }
    if (atQuery && atMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setAtSelectedIndex((prev) => (prev + 1) % atMatches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setAtSelectedIndex((prev) => (prev - 1 + atMatches.length) % atMatches.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        e.preventDefault();
        const picked = atMatches[atSelectedIndex] ?? atMatches[0];
        if (picked) selectAtMention(picked.relPath);
        return;
      }
    }
    if (e.key === "Escape") {
      if (atQuery) {
        setAtQuery(null);
        return;
      }
      if (sending) {
        e.preventDefault();
        if (escStopArmed) {
          setEscStopArmed(false);
          if (escStopTimerRef.current !== null) {
            window.clearTimeout(escStopTimerRef.current);
            escStopTimerRef.current = null;
          }
          if (isFloating) void dispatchFloatAction({ type: "cancelTurn", sessionId });
          else void cancelActiveTurn(sessionId);
        } else {
          setEscStopArmed(true);
          if (escStopTimerRef.current !== null) window.clearTimeout(escStopTimerRef.current);
          escStopTimerRef.current = window.setTimeout(() => {
            setEscStopArmed(false);
            escStopTimerRef.current = null;
          }, 1200);
        }
        return;
      }
      return;
    }
    if (e.key !== "Enter") return;
    if (e.shiftKey) return;
    e.preventDefault();
    send();
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const data = e.clipboardData;
    if (!data) return;
    // 含外部文件或剪贴板截图：图片走通用暂存仓（BR-REF-DATA-005），非图片文件走既有只读引用路径。
    const pastedFiles = Array.from(data.files ?? []);
    if (pastedFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      void stageAndAttachBrowserFiles(pastedFiles);
      return;
    }
    const payload = payloadFromTransfer(data);
    if (!payload) return;
    e.preventDefault();
    e.stopPropagation();
    insertReferencePayload(payload);
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length > 0) {
      void stageAndAttachBrowserFiles(picked);
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    if (dataTransferHasAnyType(e.dataTransfer, REFERENCE_DRAG_TYPES) || (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files"))) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const onDrop = (e: React.DragEvent) => {
    if (!editor) return;
    let pos: number | undefined;
    if (typeof document.elementFromPoint === "function") {
      try {
        pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
      } catch {
        pos = undefined;
      }
    }
    const data = e.dataTransfer;
    const droppedFiles = Array.from(data?.files ?? []);
    if (droppedFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      void stageAndAttachBrowserFiles(droppedFiles, pos);
      return;
    }
    const payload = payloadFromTransfer(data);
    if (!payload) return;
    e.preventDefault();
    e.stopPropagation();
    if (payload.kind === "doc" && isImageFileName(payload.relPath)) {
      setAttachmentError("");
      void stageWorkspaceFileAttachment(draftSessionIdRef.current, payload.relPath)
        .then((ref) => appendStagedAttachments([ref]))
        .catch((err: unknown) => {
          setAttachmentError(err instanceof Error ? err.message : `引用工作区图片「${payload.relPath}」失败。`);
        });
      return;
    }
    insertReferencePayload(payload, undefined, pos);
  };

  const visibleTokens = draft.tokens.slice(0, 5);
  const hiddenTokenCount = Math.max(0, draft.tokens.length - visibleTokens.length);
  // REF-REFERENCE-REPAIR-01 F2 / REQ-REF-010：纯引用或纯附件均可发送。
  // EMB-SCREEN-CAPTURE-02：不再叠加视觉模型门控，带图消息一律可发。
  const canSend = (Boolean(draft.prompt.trim()) || draft.tokens.length > 0 || draftAttachments.length > 0)
    && !sending
    && !blockedByDecision;
  const sendCls = sending ? "is-busy" : canSend ? "is-ready" : "is-disabled";

  return (
    <div className={`composer${blockedByDecision ? " is-decision-blocked" : ""}`} onDragOverCapture={onDragOver} onDropCapture={onDrop}>
      {gateNotice && (
        <div className="composer-gate">
          存在待你决策的任务项：请先在上方裁决区完成决策（确认并继续 / 取消），完成后才能继续对话。
        </div>
      )}
      <EditQueueBar
        disabled={sending || blockedByDecision}
        onSubmitBatch={(prompt) => {
          const liveTurn = selectSessionTurnState(agStore.getSnapshot(), sessionId);
          if (liveTurn.sendingInThisSession || liveTurn.blockedByDecision) {
            setModelError("当前有进行中的回合或待决策项，请稍后再提交编辑队列。");
            return false;
          }
          if (!currentModel) {
            setModelError(`AG_MODEL_UNAVAILABLE：所选模型 ${agentModelKey} 不可用，请先重新选择。`);
            return false;
          }
          setModelError("");
          const batchPromise = isFloating
            ? dispatchFloatAction({ type: "startTurn", sessionId, prompt, opts: { targetSessionId: sessionId } })
            : Promise.resolve(startTurn(prompt, { targetSessionId: sessionId }));
          void batchPromise.catch((error: unknown) => {
            setModelError(error instanceof Error ? error.message : "模型选择不可用，未发送请求。");
          });
          return true;
        }}
      />
      {draftAttachments.length > 0 && (
        <div className="composer-attachments" aria-label="草稿附件">
          {draftAttachments.map((att) => {
            const thumbSrc = att.previewUrl ?? draftThumbUrls[att.attachmentId];
            return att.mediaKind === "image" ? (
              <div
                key={att.attachmentId}
                className="att-thumb-card"
                title={`${att.displayName}${att.dimensions ? ` (${att.dimensions.width}×${att.dimensions.height})` : ""} · 点击查看大图`}
              >
                <button
                  type="button"
                  className="att-thumb-preview"
                  onClick={() => setLightboxAtt(att)}
                  aria-label={`预览附件 ${att.displayName}`}
                >
                  {thumbSrc ? (
                    <img src={thumbSrc} alt={att.displayName} />
                  ) : (
                    <span className="att-thumb-placeholder">🖼</span>
                  )}
                </button>
                <span className="att-thumb-name">{att.displayName}</span>
                <button
                  type="button"
                  className="att-thumb-annotate"
                  onClick={() => void openAnnotator(att)}
                  aria-label={`标注附件 ${att.displayName}`}
                >
                  标注
                </button>
                <button
                  type="button"
                  className="att-thumb-x"
                  onClick={() => removeAttachment(att)}
                  aria-label={`移除附件 ${att.displayName}`}
                >
                  ×
                </button>
              </div>
            ) : (
              <span key={att.attachmentId} className="mention-chip mention-chip-file" title={att.displayName}>
                📎 {att.displayName}
                <button
                  type="button"
                  className="mention-chip-x"
                  onClick={() => removeAttachment(att)}
                  aria-label={`移除附件 ${att.displayName}`}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
      {draft.tokens.length > 0 && (
        <div className="composer-mentions" aria-label="草稿引用">
          {visibleTokens.map((token) =>
            token.kind === "long_text" ? (
              <span
                key={token.refId}
                className="mention-chip mention-chip-long_text mention-chip-clickable"
                title="点击查看长文本全文"
              >
                <button
                  type="button"
                  className="mention-chip-body"
                  onClick={() => openLongTextModal(token)}
                >
                  📄 {token.label}
                </button>
                <button
                  type="button"
                  className="mention-chip-x"
                  onClick={() => removeReferenceToken(token.refId)}
                  aria-label="移除引用"
                >
                  ×
                </button>
              </span>
            ) : (
              <span key={token.refId} className={`mention-chip mention-chip-${token.kind}`} title={token.label}>
                {token.label}
                <button
                  type="button"
                  className="mention-chip-x"
                  onClick={() => removeReferenceToken(token.refId)}
                  aria-label="移除引用"
                >
                  ×
                </button>
              </span>
            ),
          )}
          {hiddenTokenCount > 0 && (
            <span className="mention-chip mention-chip-more" title={draft.tokens.slice(5).map((t) => t.label).join("\n")}>
              +{hiddenTokenCount} 引用
            </span>
          )}
        </div>
      )}

      {atQuery && atMatches.length > 0 && (
        <div className="mention-inline" role="listbox" aria-label="引用文档候选">
          {atMatches.map((d, idx) => (
            <button
              key={d.relPath}
              type="button"
              role="option"
              aria-selected={idx === atSelectedIndex}
              className={`mention-block-option${idx === atSelectedIndex ? " is-active" : ""}`}
              onMouseEnter={() => setAtSelectedIndex(idx)}
              onClick={() => selectAtMention(d.relPath)}
            >
              @{d.relPath}
            </button>
          ))}
        </div>
      )}

      {escStopArmed && sending && (
        <div className="composer-esc-hint" role="status">
          再按一次 Esc 停止当前回复
        </div>
      )}

      <div
        className="composer-box"
        onKeyDownCapture={onKeyDown}
        onPasteCapture={onPaste}
        onCompositionEndCapture={() => {
          lastCompositionEndRef.current = performance.now();
        }}
      >
        <div
          className={`composer-editor${editor?.isEmpty ? " is-empty" : ""}`}
          onClick={(e) => {
            const target = (e.target as HTMLElement | null)?.closest?.('[data-ref-kind="long_text"]');
            if (!target) return;
            const refId = target.getAttribute("data-ref-id");
            if (!refId) return;
            const token = draft.tokens.find((t) => t.refId === refId && t.kind === "long_text");
            if (token) openLongTextModal(token);
          }}
        >
          <EditorContent editor={editor} />
        </div>
        <div className="composer-bar">
          <div className="composer-bar-left">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,.md,.markdown,.txt,.html,.htm,.rtf,.json,.csv"
              multiple
              hidden
              aria-label="选择附件文件"
              onChange={onFileInputChange}
            />
            <div className="cbar-wrap" ref={attachMenuRef}>
              <button
                type="button"
                className="cbar-btn cbar-btn-attach"
                title="添加图片、文件或系统截屏"
                aria-label="添加附件"
                aria-haspopup="menu"
                aria-expanded={attachMenu}
                aria-busy={capturing}
                disabled={sending || blockedByDecision || capturing}
                onClick={() => setAttachMenu((open) => !open)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
              {attachMenu && (
                <div className="cbar-pop cbar-pop-attach" role="menu" aria-label="添加内容">
                  <div className="cbar-pop-hd">
                    <span className="cbar-pop-hd-title">添加</span>
                    <span className="cbar-pop-hd-count">图片 / 文件 / 截屏</span>
                  </div>
                  <div className="cbar-pop-list">
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      onClick={() => {
                        setAttachMenu(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <span className="cbar-pop-main">
                        <span className="cbar-pop-label">导入图片或文件</span>
                        <span className="cbar-pop-hint">PNG/JPEG/WebP 或文本文件</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      onClick={() => void runScreenCapture("region")}
                    >
                      <span className="cbar-pop-main">
                        <span className="cbar-pop-label">框选截屏</span>
                        <span className="cbar-pop-hint">拖拽框选任意屏幕区域，Esc 取消</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      onClick={() => void runScreenCapture("window")}
                    >
                      <span className="cbar-pop-main">
                        <span className="cbar-pop-label">截取窗口</span>
                        <span className="cbar-pop-hint">悬停高亮后单击截取窗口</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      onClick={() => void runScreenCapture("fullscreen")}
                    >
                      <span className="cbar-pop-main">
                        <span className="cbar-pop-label">截取全屏</span>
                        <span className="cbar-pop-hint">即时截取主显示器全屏</span>
                      </span>
                    </button>
                  </div>
                  <label className="cbar-pop-toggle">
                    <input
                      type="checkbox"
                      checked={hideCaptureWindow}
                      onChange={(event) => {
                        const next = event.target.checked;
                        setHideCaptureWindow(next);
                        try {
                          window.localStorage.setItem(
                            HIDE_CAPTURE_WINDOW_KEY,
                            next ? "true" : "false",
                          );
                        } catch {
                          // 偏好持久化失败不影响本次截屏行为
                        }
                      }}
                    />
                    <span>截屏时隐藏当前窗口</span>
                  </label>
                </div>
              )}
            </div>
            <div className="cbar-wrap" ref={permPopRef}>
              {(() => {
                const permOptions = [
                  {
                    value: "readonly" as const,
                    label: "顾问",
                    desc: "只读分析，不修改文档或工作区文件",
                  },
                  {
                    value: "standard" as const,
                    label: "协作",
                    desc: "改文走建议卡，文件操作与扩范围需确认",
                  },
                  {
                    value: "autonomous" as const,
                    label: "托管",
                    desc: "跨文档与常规整理免确认；改文仍留建议卡，删文件仅本轮明示免确认",
                  },
                ];
                const renderPermIcon = (value: "readonly" | "standard" | "autonomous") => {
                  if (value === "readonly") {
                    return (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                        <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.35" />
                      </svg>
                    );
                  }
                  if (value === "autonomous") {
                    return (
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M9.1 1.9L3.8 8.8h3.9l-.8 5.3 5.3-6.9H8.3l.8-5.3z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                      </svg>
                    );
                  }
                  return (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M8 2.2l4.8 1.9v3.6c0 3-2 5.3-4.8 6.1-2.8-.8-4.8-3.1-4.8-6.1V4.1L8 2.2z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                      <path d="M5.8 8.1l1.5 1.5 3-3.1" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  );
                };
                const currentPerm =
                  permOptions.find((opt) => opt.value === sessionPermissionLevel) ?? permOptions[1];
                return (
                  <>
                    <button
                      type="button"
                      className={`cbar-btn cbar-btn-perm is-${currentPerm.value}${permPop ? " active" : ""}`}
                      title={`代理权限：${currentPerm.label} — ${currentPerm.desc}`}
                      aria-label={`代理权限级别：${currentPerm.label}`}
                      aria-haspopup="menu"
                      aria-expanded={permPop}
                      onClick={() => {
                        setModelPop(false);
                        setPermPop((v) => !v);
                      }}
                    >
                      <span className={`cbar-perm-dot is-${currentPerm.value}`} aria-hidden="true" />
                      <span>{currentPerm.label}</span>
                      <svg className="cbar-caret-svg" width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {permPop && (
                      <div className="cbar-pop cbar-pop-perm" role="menu" aria-label="代理权限级别">
                        <div className="cbar-pop-hd">
                          <span className="cbar-pop-hd-title">权限模式</span>
                          <span className="cbar-pop-hd-count">当前会话</span>
                        </div>
                        <div className="cbar-pop-list">
                          {permOptions.map((opt) => {
                            const isSelected = sessionPermissionLevel === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                role="menuitemradio"
                                aria-checked={isSelected}
                                className={`cbar-pop-item cbar-perm-item is-${opt.value}${isSelected ? " selected" : ""}`}
                                onClick={() => {
                                  if (isFloating) void dispatchFloatAction({ type: "setPermissionLevel", sessionId, level: opt.value });
                                  else agStore.setSessionPermissionLevel(sessionId, opt.value);
                                  setPermPop(false);
                                }}
                              >
                                <span className={`cbar-perm-ico is-${opt.value}`} aria-hidden="true">
                                  {renderPermIcon(opt.value)}
                                </span>
                                <span className="cbar-pop-main">
                                  <span className="cbar-pop-top">
                                    <span className="cbar-pop-label">{opt.label}</span>
                                  </span>
                                  <span className="cbar-pop-hint">{opt.desc}</span>
                                </span>
                                <span className="cbar-pop-check" aria-hidden="true">
                                  {isSelected ? (
                                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                                      <path d="M3.5 8.3l3 3 6-6.3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="cbar-wrap" ref={modelPopRef}>
              <button
                type="button"
                className={`cbar-btn cbar-btn-model${modelPop ? " active" : ""}${!currentModel ? " is-unavailable" : ""}`}
                title="模型选择"
                aria-haspopup="menu"
                aria-expanded={modelPop}
                onClick={() => {
                  setPermPop(false);
                  if (!modelPop) refreshPresetCatalog();
                  setModelPop((v) => !v);
                }}
              >
                <svg className="cbar-model-ico" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M8 2.2l1.25 3.25L12.5 6.7l-3.25 1.25L8 11.2 6.75 7.95 3.5 6.7l3.25-1.25L8 2.2z"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="cbar-model-name">{currentModel?.label ?? `模型不可用：${agentModelKey}`}</span>
                {currentModel?.source === "byok" && <span className="cbar-pop-src">BYOK</span>}
                <svg className="cbar-caret-svg" width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {resumingClarification && <span className="label" title="补充说明会沿用原回合模型">续行沿用原模型</span>}
              {modelPop && (
                <div className="cbar-pop" role="menu">
                  <div className="cbar-pop-hd">
                    <span className="cbar-pop-hd-title">切换模型</span>
                    <span className="cbar-pop-hd-count">{models.length} 个可用</span>
                  </div>
                  {modelCatalogStatus && (
                    <div className="cbar-pop-status" role="status">
                      {modelCatalogStatus}
                    </div>
                  )}
                  <div className="cbar-pop-list">
                    {(() => {
                      const availablePresets = models.filter((m) => m.source !== "byok");
                      const customByok = models.filter((m) => m.source === "byok");
                      const renderOption = (m: ModelOption) => {
                        const key = modelKey(m);
                        const isSelected = agentModelKey === key;
                        const badges = modelCapabilityBadges(m, visionResolutions);
                        return (
                          <button
                            key={key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isSelected}
                            className={`cbar-pop-item${isSelected ? " selected" : ""}`}
                            onClick={() => {
                              if (isFloating) void dispatchFloatAction({ type: "setModelPref", modelKey: key });
                              else modelStore.setCapabilityPref("agentEdit", { mode: "explicit", modelKey: key });
                              setModelError("");
                              setModelPop(false);
                            }}
                          >
                            <span className="cbar-pop-provider" aria-hidden="true">
                              {providerShortTag(m.provider)}
                            </span>
                            <span className="cbar-pop-main">
                              <span className="cbar-pop-top">
                                <span className="cbar-pop-label">{m.label}</span>
                                {m.source === "byok" && <span className="cbar-pop-src">BYOK</span>}
                                {badges.map((badge) => (
                                  <span key={badge} className="cbar-pop-badge">{badge}</span>
                                ))}
                              </span>
                              <span className="cbar-pop-hint">{key}</span>
                            </span>
                            <span className="cbar-pop-check" aria-hidden="true">
                              {isSelected ? (
                                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                                  <path d="M3.5 8.3l3 3 6-6.3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              ) : null}
                            </span>
                          </button>
                        );
                      };
                      return (
                        <>
                          {availablePresets.map(renderOption)}
                          {customByok.length > 0 && (
                            <div className="cbar-pop-group-label">我的自定义模型</div>
                          )}
                          {customByok.map(renderOption)}
                        </>
                      );
                    })()}
                  </div>
                  <div className="cbar-pop-foot">
                    <button
                      type="button"
                      className="cbar-pop-add"
                      onClick={() => {
                        setModelPop(false);
                        setConfigOpen(true);
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                      <span>添加或管理模型</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="cbar-wrap cbar-wrap-context">
              <button
                type="button"
                className="cbar-btn cbar-btn-context"
                title="上下文占用：可整理压缩或创建会话分支"
                aria-label="上下文占用"
                aria-haspopup="menu"
                aria-expanded={contextMenuOpen}
                onClick={() => setContextMenuOpen((open) => !open)}
              >
                <span className="cbar-ctx-text">
                  {contextBudget ? formatTokenCount(contextBudget.usedTokens) : "上下文"}
                </span>
              </button>
              {contextMenuOpen && (
                <div className="cbar-pop cbar-pop-context" role="menu" aria-label="上下文操作">
                  <div className="cbar-pop-hd">
                    <span className="cbar-pop-hd-title">上下文</span>
                    <span className="cbar-pop-hd-count">
                      {contextBudget
                        ? `${formatTokenCount(contextBudget.usedTokens)} / ${formatTokenCount(contextBudget.contextWindow)}`
                        : "尚未测量"}
                    </span>
                  </div>
                  <div className="cbar-pop-list">
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      disabled={contextBusy}
                      onClick={() => {
                        if (contextBusy) return;
                        setContextBusy(true);
                        setContextNote("正在整理摘要…");
                        const run = isFloating
                          ? dispatchFloatAction<{
                              beforeTokens: number;
                              afterTokens: number;
                              mode?: "llm" | "deterministic_fallback" | "noop";
                            }>({
                              type: "compactSession",
                              sessionId,
                            })
                          : compactSession(sessionId, {
                              provider: currentModel?.provider,
                              model: currentModel?.model,
                            });
                        void run
                          .then((result) => {
                            if (result.mode === "noop") {
                              setContextNote("没有可整理的新回合");
                              return;
                            }
                            const label = result.mode === "deterministic_fallback"
                              ? "已整理（离线摘要）"
                              : "已整理（AI 摘要）";
                            setContextNote(
                              `${label}：${formatTokenCount(result.beforeTokens)} → ${formatTokenCount(result.afterTokens)}`,
                            );
                          })
                          .catch((error: unknown) => setContextNote(
                            error instanceof Error ? error.message : String(error),
                          ))
                          .finally(() => setContextBusy(false));
                      }}
                    >
                      <span>整理压缩</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="cbar-pop-item"
                      disabled={contextBusy}
                      onClick={() => {
                        if (contextBusy) return;
                        setContextBusy(true);
                        const run = isFloating
                          ? dispatchFloatAction<{ session: { title: string } }>({
                              type: "forkSession",
                              sessionId,
                            })
                          : forkSession(sessionId);
                        void run
                          .then((result) => setContextNote(`已创建分支：${result.session.title}`))
                          .catch((error: unknown) => setContextNote(
                            error instanceof Error ? error.message : String(error),
                          ))
                          .finally(() => setContextBusy(false));
                      }}
                    >
                      <span>创建分支</span>
                    </button>
                  </div>
                  {contextNote && <div className="cbar-pop-note">{contextNote}</div>}
                </div>
              )}
            </div>
          </div>

          <button
            className={`composer-send composer-send-main ${sendCls}`}
            onClick={sending ? () => { if (isFloating) void dispatchFloatAction({ type: "cancelTurn", sessionId }); else void cancelActiveTurn(sessionId); } : send}
            disabled={!sending && !canSend}
            aria-label={sending ? "停止当前 Agent 回合" : "发送"}
            title={
              sending
                ? "停止当前 Agent 回合"
                : blockedByDecision
                  ? "存在待决策项，请先在上方裁决"
                  : canSend
                    ? "发送（Enter）"
                    : "输入内容或引用后可发送"
            }
          >
            {sending ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {configOpen && <SettingsModal onClose={() => setConfigOpen(false)} initialTab="models" />}
      {lightboxAtt && (
        <div
          className="att-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`预览附件 ${lightboxAtt.displayName}`}
          onClick={() => setLightboxAtt(null)}
        >
          <div className="att-lightbox-inner" ref={attachLightboxRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            {lightboxHdUrl || lightboxAtt.previewUrl ? (
              <img
                src={lightboxHdUrl ?? lightboxAtt.previewUrl}
                alt={lightboxAtt.displayName}
                className="att-lightbox-img"
              />
            ) : (
              <div className="att-lightbox-loading">{loadingLightboxHd ? "正在加载原图…" : "原图不可用"}</div>
            )}
            <div className="att-lightbox-bar">
              <span>
                {lightboxAtt.displayName}
                {lightboxAtt.dimensions ? ` · ${lightboxAtt.dimensions.width}×${lightboxAtt.dimensions.height}` : ""}
                {loadingLightboxHd ? " · 加载原图中…" : ""}
              </span>
              <button type="button" className="ghost" onClick={() => setLightboxAtt(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
      {viewingLongText && (
        <div
          className="att-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="查看长文本附件"
          onClick={() => setViewingLongText(null)}
        >
          <div className="long-text-modal" ref={attachLongTextRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="long-text-modal-hd">
              <span className="long-text-modal-title">{viewingLongText.label}</span>
              <span className="long-text-modal-meta">
                {viewingLongText.charCount} 字 · {viewingLongText.lineCount} 行
              </span>
            </div>
            <pre className="long-text-modal-body">{viewingLongText.text}</pre>
            <div className="long-text-modal-ft">
              <button
                type="button"
                className="ghost"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(viewingLongText.text);
                    setCopiedLongText(true);
                    window.setTimeout(() => setCopiedLongText(false), 1500);
                  } catch {
                    // 剪贴板不可用时静默忽略
                  }
                }}
              >
                {copiedLongText ? "已复制" : "复制全文"}
              </button>
              <button type="button" className="ghost" onClick={() => setViewingLongText(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
      {capturing && <p role="status" className="muted">正在截屏…</p>}
      {attachmentError && <p role="alert" className="muted">{attachmentError}</p>}
      {modelError && <p role="alert" className="muted">{modelError}</p>}
      {annotator && (
        <ScreenCaptureAnnotatorDialog
          open
          imageSrc={annotator.src}
          displayName={annotator.attachment.displayName}
          onSkip={() => setAnnotator(null)}
          onConfirm={applyAnnotation}
        />
      )}
    </div>
  );
}
