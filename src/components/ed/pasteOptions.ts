import type {
  Fragment as PmFragment,
  Mark,
  Node as PmNode,
  ResolvedPos,
  Schema,
} from "@tiptap/pm/model";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { EditorState, SelectionBookmark, Transaction } from "@tiptap/pm/state";
import type { Step } from "@tiptap/pm/transform";

/**
 * 外部富文本粘贴模式（适配 Binder TipTap schema，含 Apache-2.0 第三方派生修改，见 THIRD-PARTY-NOTICES.txt）：
 * - 'source'：保留源格式（默认）
 * - 'merge'：合并当前格式（保留加粗/斜体/下划线/删除线/链接/上下标与块结构，
 *            文字样式对齐光标处 textStyle，段落样式仅继承光标段落格式白名单，
 *            绝不克隆 blockId / docxIndex / layoutSection 等身份属性）
 * - 'text'：仅保留纯文本（走纯文本分段插入通道）
 */
export type PasteMode = "source" | "merge" | "text";

export interface PastePayload {
  html: string;
  text: string;
  mode: PasteMode;
}

export interface PasteRestore {
  /** 本次粘贴各步骤的逆步骤（按执行顺序排列） */
  steps: Step[];
  selection: SelectionBookmark;
  storedMarks: readonly Mark[] | null;
}

const MODE_STORAGE_KEY = "binder.ed.pasteFromOtherApps";

/** 允许在 merge 模式下继承的段落格式属性白名单（严禁包含 blockId/docxIndex 等身份属性）。 */
export const PASTE_PARA_FORMAT_ATTRS = [
  "textAlign",
  "lineHeight",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "textIndent",
  "backgroundColor",
  "borderBottom",
] as const;

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, val: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, val);
  } catch {
    // 无痕/受限环境忽略持久化失败
  }
}

/** 读取用户默认的外部粘贴模式（默认保留源格式）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-QUERY-ED-ED-EDIT-444
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=PasteMode | does_not=own_decision
 */
export function defaultPasteMode(): PasteMode {
  const stored = safeStorageGet(MODE_STORAGE_KEY);
  return stored === "merge" || stored === "text" ? stored : "source";
}

/** 持久化用户的默认外部粘贴模式。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-474
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=PasteMode | out=DefaultPasteModeSet | effect=memory | does_not=own_db_truth
 */
export function setDefaultPasteMode(mode: PasteMode): void {
  safeStorageSet(MODE_STORAGE_KEY, mode);
}

/**
 * 判定剪贴板 HTML 是否来自外部程序（网页、Word、邮件等）而非 Binder / ProseMirror 内部复制。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-113
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ClipboardHtmlText | out=ForeignHtmlBoolean | does_not=own_decision
 */
export function isForeignPasteHtml(html: string): boolean {
  if (!html || !html.trim()) return false;
  // ProseMirror / TipTap 内部序列化必带 data-pm-slice，Binder 块序列化带 data-block-id / data-docx-index
  if (/data-pm-slice\s*=|data-block-id\s*=|data-docx-index\s*=/i.test(html)) {
    return false;
  }
  return /<[a-z][\s\S]*>/i.test(html);
}

// ── 单次粘贴握手状态 ────────────────────────────────────────────────────────
// DOM paste -> beginForeignPaste -> transformPasted (consumeForeignPaste)
// -> handlePaste (takeTextReroute)

let pendingMode: PasteMode | null = null;
let overrideMode: PasteMode | null = null;
let consumedMode: PasteMode | null = null;
let rerouteToText = false;

/** 浮层芯片重放时强制指定下一次外部粘贴的模式。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-475
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=PasteMode | out=NextPasteModeForced | effect=memory | does_not=own_db_truth
 */
export function forceNextPasteMode(mode: PasteMode): void {
  overrideMode = mode;
}

/** 在 DOM paste 事件到达时调用；仅外部 HTML 才启动模式握手并返回本次生效模式。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-476
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=ClipboardHtmlText | out=ForeignPasteModeOrNull | effect=memory | does_not=own_db_truth
 */
export function beginForeignPaste(html: string): PasteMode | null {
  consumedMode = null;
  rerouteToText = false;
  if (!isForeignPasteHtml(html)) {
    pendingMode = null;
    overrideMode = null;
    return null;
  }
  const active = overrideMode ?? defaultPasteMode();
  pendingMode = active;
  overrideMode = null;
  if (active === "text") rerouteToText = true;
  return active;
}

/** 在 transformPasted 中消费本次粘贴模式（每次粘贴消费一次）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-477
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=ConsumedPasteModeOrNull | effect=memory | does_not=own_db_truth
 */
export function consumeForeignPaste(): PasteMode | null {
  const mode = pendingMode;
  pendingMode = null;
  consumedMode = mode;
  return mode;
}

/** 查询最近一次消费的外部粘贴模式。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-QUERY-ED-ED-EDIT-445
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=LastForeignPasteModeOrNull | does_not=own_decision
 */
export function lastForeignPasteMode(): PasteMode | null {
  return consumedMode;
}

/** 在 handlePaste 中检查是否应改走纯文本插入通道。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-478
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=TextRerouteConsumedBoolean | effect=memory | does_not=own_db_truth
 */
export function takeTextReroute(): boolean {
  const flag = rerouteToText;
  rerouteToText = false;
  return flag;
}

/** 重置全部模块级粘贴握手状态（供单测与异常恢复使用）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-479
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=PasteOptionsReset | effect=memory | does_not=own_db_truth
 */
export function resetPasteOptionsState(): void {
  pendingMode = null;
  overrideMode = null;
  consumedMode = null;
  rerouteToText = false;
  chipPayload = null;
}

// ── 光标上下文提取 ──────────────────────────────────────────────────────────

/** 提取光标位置当前的 textStyle mark（即在此输入新文字时会应用的字体/字号/颜色）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-127
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SelectionMarksAndSchema | out=CaretMarkOrNull | does_not=own_decision
 */
export function caretStyleMark(marks: readonly Mark[], schema: Schema): Mark | null {
  const textStyle = schema.marks.textStyle;
  return textStyle ? (marks.find((mark) => mark.type === textStyle) ?? null) : null;
}

/** 提取光标所在段落的格式属性白名单（不含身份属性）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-128
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ResolvedPositionAndSchema | out=CaretParagraphFormatOrNull | does_not=own_decision
 */
export function caretParaFormat($pos: ResolvedPos, schema: Schema): Record<string, unknown> | null {
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return null;
  for (let depth = $pos.depth; depth >= 1; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type === paragraph) {
      const picked: Record<string, unknown> = {};
      for (const key of PASTE_PARA_FORMAT_ATTRS) {
        if (key in node.attrs) picked[key] = node.attrs[key];
      }
      return picked;
    }
  }
  return null;
}

// ── 合并当前格式 ────────────────────────────────────────────────────────────

/**
 * @GOV
 * codes: BR-ED-DATA-001-RB-ED-ED-EDIT-097, BR-ED-DATA-003-RB-ED-ED-EDIT-097
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-001, BR-ED-DATA-003
 * boundary: in=pastedFragmentCaretStyleAndParaAttrs | out=mergedPasteFragment | does_not=clone_block_identity_attrs_or_mutate_disk
 */
export function mergeFormattingFragment(
  fragment: PmFragment,
  schema: Schema,
  styleMark: Mark | null,
  paraAttrs: Record<string, unknown> | null,
): PmFragment {
  const textStyleType = schema.marks.textStyle;
  const highlightType = schema.marks.highlight;
  const paragraphType = schema.nodes.paragraph;
  const mapped: PmNode[] = [];

  fragment.forEach((node) => {
    // 表格与公式等结构对象保持自身样式子树
    if (node.type.spec.tableRole === "table" || node.type.name === "math") {
      mapped.push(node);
      return;
    }
    if (node.isText) {
      let marks: readonly Mark[] = node.marks.filter(
        (mark) => mark.type !== textStyleType && mark.type !== highlightType,
      );
      if (styleMark) marks = styleMark.addToSet(marks);
      mapped.push(node.mark(marks));
      return;
    }
    const content = mergeFormattingFragment(node.content, schema, styleMark, paraAttrs);
    if (node.type === paragraphType && paraAttrs) {
      mapped.push(node.type.create({ ...node.attrs, ...paraAttrs }, content, node.marks));
    } else {
      mapped.push(node.copy(content));
    }
  });

  return Fragment.from(mapped);
}

// ── 粘贴后浮层芯片 payload 暂存 ─────────────────────────────────────────────

let chipPayload: PastePayload | null = null;

function htmlHasVisibleText(html: string, fallbackText: string): boolean {
  if (fallbackText.trim().length > 0) return true;
  try {
    if (typeof DOMParser !== "undefined") {
      const body = new DOMParser().parseFromString(html, "text/html").body;
      return (body.textContent ?? "").trim().length > 0;
    }
  } catch {
    // 回退正则去标签判定
  }
  return html.replace(/<[^>]+>/g, "").trim().length > 0;
}

/** 暂存待展示粘贴选项芯片的剪贴板载荷（纯空白/无文本载荷不展示芯片）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-480
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=PastePayloadOrNull | out=StashedPastePayload | effect=memory | does_not=own_db_truth
 */
export function stashPastePayload(payload: PastePayload | null): void {
  if (payload && !htmlHasVisibleText(payload.html, payload.text)) {
    chipPayload = null;
    return;
  }
  chipPayload = payload;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-015-EFFECT-ED-ED-EDIT-481
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-015
 * boundary: in=NoInput | out=TakenPastePayloadOrNull | effect=memory | does_not=own_db_truth
 */
export function takePastePayload(): PastePayload | null {
  const payload = chipPayload;
  chipPayload = null;
  return payload;
}

// ── 粘贴逆向回滚与恢复 ──────────────────────────────────────────────────────

/** 记录粘贴事务的逆向步骤与原始光标/storedMarks，供切换粘贴模式时精确回滚重放。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-129
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorStateAndTransactions | out=PasteRestoreSnapshot | does_not=own_decision
 */
export function capturePasteRestore(
  before: EditorState,
  transactions: readonly Transaction[],
): PasteRestore | null {
  if (!transactions.length || transactions[0]?.before !== before.doc) return null;
  const steps: Step[] = [];
  for (const tr of transactions) {
    tr.steps.forEach((step, index) => {
      const docBeforeStep = tr.docs[index];
      if (docBeforeStep) steps.push(step.invert(docBeforeStep));
    });
  }
  steps.reverse();
  return {
    steps,
    selection: before.selection.getBookmark(),
    storedMarks: before.storedMarks,
  };
}

/** 生成回滚粘贴并恢复原光标选区与 storedMarks 的事务；文档已无法匹配逆步骤时返回 null。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-130
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorStateAndPasteRestore | out=RevertTransactionOrNull | does_not=own_decision
 */
export function revertPaste(state: EditorState, restore: PasteRestore): Transaction | null {
  const tr = state.tr;
  try {
    for (const step of restore.steps) {
      if (tr.maybeStep(step).failed) return null;
    }
    return tr
      .setSelection(restore.selection.resolve(tr.doc))
      .setStoredMarks(restore.storedMarks);
  } catch {
    return null;
  }
}

/** 计算单个事务变更后在最终文档中的覆盖范围。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-131
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ProseMirrorTransaction | out=ChangedRangeOrNull | does_not=own_decision
 */
export function changedRangeOfTransaction(tr: Transaction): { from: number; to: number } | null {
  let from = Infinity;
  let to = -Infinity;
  const maps = tr.mapping.maps;
  maps.forEach((stepMap, index) => {
    stepMap.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      let start = newFrom;
      let end = newTo;
      for (let later = index + 1; later < maps.length; later += 1) {
        const nextMap = maps[later];
        if (!nextMap) continue;
        start = nextMap.map(start, 1);
        end = nextMap.map(end, -1);
      }
      from = Math.min(from, start);
      to = Math.max(to, end);
    });
  });
  return from <= to ? { from, to } : null;
}

// ── 非 DOCX 格式粘贴净化（ED-FORMAT-TEXT-MD-HTML-01） ─────────────────────────

const MARKDOWN_SAFE_MARKS = new Set(["bold", "italic", "strike", "code", "link"]);

const MARKDOWN_STRIPPED_BLOCK_ATTRS = new Set([
  "textAlign",
  "textAlignLast",
  "lineHeight",
  "marginLeft",
  "marginRight",
  "textIndent",
  "spaceBefore",
  "spaceAfter",
  "backgroundColor",
  "borderTop",
  "borderBottom",
  "borderLeft",
  "borderRight",
  "pageBreakBefore",
  "keepWithNext",
  "bulletStyle",
  "colwidth",
  "repeatHeader",
]);

function stripAttrsForFormat(
  node: PmNode,
  editFormat: "markdown" | "html_file",
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...node.attrs };
  for (const key of Object.keys(next)) {
    if (key.startsWith("ooxml") || key.startsWith("docx")) {
      next[key] = null;
      continue;
    }
    if (editFormat === "markdown") {
      if (MARKDOWN_STRIPPED_BLOCK_ATTRS.has(key)) {
        next[key] = null;
      } else if (node.type.name === "orderedList" && key === "type") {
        next[key] = null;
      } else if (node.type.name === "image" && (key === "width" || key === "height" || key === "display")) {
        next[key] = key === "display" ? "inline" : null;
      }
    }
  }
  return next;
}

/** 按目标文档格式净化粘贴片段：Markdown 剥离不可保存的标记与 DOCX 样式属性；HTML 剥离 OOXML 残留属性。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-132
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmFragmentAndEditFormat | out=SanitizedFragment | does_not=own_decision
 */
export function sanitizeFragmentForFormat(
  fragment: PmFragment,
  editFormat: "markdown" | "html_file",
): PmFragment {
  const mapped: PmNode[] = [];
  fragment.forEach((node) => {
    if (node.isText) {
      const marks = editFormat === "markdown"
        ? node.marks.filter((mark) => MARKDOWN_SAFE_MARKS.has(mark.type.name))
        : node.marks;
      mapped.push(node.mark(marks));
      return;
    }
    const content = sanitizeFragmentForFormat(node.content, editFormat);
    const cleanedAttrs = stripAttrsForFormat(node, editFormat);
    const marks = editFormat === "markdown"
      ? node.marks.filter((mark) => MARKDOWN_SAFE_MARKS.has(mark.type.name))
      : node.marks;
    try {
      mapped.push(node.type.create(cleanedAttrs, content, marks));
    } catch {
      mapped.push(node.copy(content));
    }
  });
  return Fragment.from(mapped);
}

/** 对 ProseMirror 粘贴 Slice 执行格式安全净化（防止 Markdown 粘贴触发 ED_MARKDOWN_UNSUPPORTED_MODEL）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-133
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmSliceAndEditFormat | out=SanitizedSlice | does_not=own_decision
 */
export function sanitizeSliceForFormat(
  slice: Slice,
  editFormat: "markdown" | "html_file",
): Slice {
  return new Slice(
    sanitizeFragmentForFormat(slice.content, editFormat),
    slice.openStart,
    slice.openEnd,
  );
}
