import StarterKit from "@tiptap/starter-kit";
import { Extension, Node as TiptapNode, type Extensions } from "@tiptap/core";
import { Code } from "@tiptap/extension-code";
import { Link } from "@tiptap/extension-link";
import { ResizableImage } from "./ResizableImage";
import { TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import { FontFamily } from "@tiptap/extension-font-family";
import { TextAlign } from "@tiptap/extension-text-align";
import { Underline } from "@tiptap/extension-underline";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { Highlight } from "@tiptap/extension-highlight";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableMap } from "@tiptap/pm/tables";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { CharacterCount } from "@tiptap/extension-character-count";
import { BulletList, OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { Markdown } from "@tiptap/markdown";
import { BlockIdExtension } from "./BlockIdExtension";
import { OoxmlNativeAttrsExtension } from "./OoxmlNativeAttrsExtension";
import { TableIdExtension } from "./TableIdExtension";
import { DiffDecorationExtension } from "./DiffDecorationExtension";
import { UnsavedChangesDecorationExtension } from "./UnsavedChangesDecorationExtension";
import { SelectionPersistExtension } from "./SelectionPersistExtension";
import { AiQueueAnchorsExtension } from "./AiQueueAnchorsExtension";
import { PaginationExtension } from "./Pagination";
import { ObjectSelection } from "./ObjectSelection";
import { ColumnChart } from "./ColumnChart";
import { Shape } from "./Shape";
import { FontSize } from "./FontSize";
import { TableCellShading } from "./TableCellShading";
import { ImageIdExtension } from "./ImageIdExtension";
import { Callout } from "./Callout";
import { CoverLine, CoverPage } from "./CoverPage";
import { TocBlock } from "./TocBlock";
import { ProtectedDocxLine, ProtectedDocxObject, ProtectedDocxRun } from "./ProtectedDocxObject";
import { EmbeddedComponent } from "./EmbeddedComponent";
import { MathNode } from "./MathNode";
import { EmphasisMark } from "./EmphasisMark";
import { formatPageNumber } from "../../../documentLayout/semantics";

const tableResizeAffordanceKey = new PluginKey("binderTableResizeAffordance");

/** 当前选区所属表格；只为人工正在操作的表显示持久列边界，不干扰非激活表格。 */
function selectedTable(state: EditorState) {
  const $from = state.selection.$from;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === "table") return { node, pos: $from.before(depth) };
  }
  return null;
}

/**
 * WebKit 对 prosemirror-tables 的隐式悬停及窗口级 pointermove 监听均不稳定。
 * 本扩展在当前表格所有可调列边界放置显式 widget，并由该 widget通过文档捕获阶段处理鼠标拖动，
 * 写入同构的 colwidth 事务；不依赖浏览器是否继续向原插件派发移动事件。
 */
function editorZoom(view: EditorView): number {
  const zoom = Number.parseFloat(window.getComputedStyle(view.dom).zoom);
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

function measuredColumnWidth(view: EditorView, cellPos: number): number | null {
  const $cell = view.state.doc.resolve(cellPos);
  const cell = $cell.nodeAfter;
  if (!cell) return null;
  const widths = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
  const explicit = widths?.[widths.length - 1];
  if (typeof explicit === "number" && explicit > 0) return explicit;
  const dom = view.nodeDOM(cellPos) as HTMLElement | null;
  if (!dom) return null;
  const total = dom.getBoundingClientRect().width / editorZoom(view);
  const known = (widths ?? []).reduce<number>((sum, width) => sum + (typeof width === "number" && width > 0 ? width : 0), 0);
  const unknown = Math.max(1, Number(cell.attrs.colspan ?? 1) - (widths ?? []).filter((width) => typeof width === "number" && width > 0).length);
  return Math.max(25, (total - known) / unknown);
}

/** 复刻 prosemirror-tables 的列宽属性更新，只修改当前边界所对应的逻辑列。 */
function writeColumnWidth(view: EditorView, cellPos: number, width: number): void {
  const $cell = view.state.doc.resolve(cellPos);
  const cell = $cell.nodeAfter;
  const table = $cell.node(-1);
  if (!cell || table.type.name !== "table") return;
  const start = $cell.start(-1);
  const map = TableMap.get(table);
  const column = map.colCount($cell.pos - start) + Number(cell.attrs.colspan ?? 1) - 1;
  const tr = view.state.tr;
  for (let row = 0; row < map.height; row += 1) {
    const mapIndex = row * map.width + column;
    if (row > 0 && map.map[mapIndex] === map.map[mapIndex - map.width]) continue;
    const offset = map.map[mapIndex];
    const target = table.nodeAt(offset);
    if (!target) continue;
    const targetIndex = Number(target.attrs.colspan ?? 1) === 1 ? 0 : column - map.colCount(offset);
    const widths = Array.isArray(target.attrs.colwidth) ? [...target.attrs.colwidth] : Array(Number(target.attrs.colspan ?? 1)).fill(0);
    if (widths[targetIndex] === width) continue;
    widths[targetIndex] = width;
    tr.setNodeMarkup(start + offset, undefined, { ...target.attrs, colwidth: widths });
  }
  if (tr.docChanged) view.dispatch(tr);
}

const TableResizeAffordance = Extension.create({
  name: "tableResizeAffordance",

  addProseMirrorPlugins() {
    let editorView: EditorView | null = null;
    return [new Plugin({
      key: tableResizeAffordanceKey,
      view(view) {
        editorView = view;
        return { destroy: () => { editorView = null; } };
      },
      props: {
        decorations(state) {
          const table = selectedTable(state);
          if (!table) return DecorationSet.empty;
          const map = TableMap.get(table.node);
          const decorations: Decoration[] = [];
          for (let column = 0; column < map.width; column += 1) {
            for (let row = 0; row < map.height; row += 1) {
              const index = row * map.width + column;
              const cellOffset = map.map[index];
              // 仅为该列右边界的起始单元格放一个句柄，合并单元格不重复生成。
              if (
                (column < map.width - 1 && map.map[index] === map.map[index + 1]) ||
                (row > 0 && map.map[index] === map.map[index - map.width])
              ) continue;
              const cell = table.node.nodeAt(cellOffset);
              if (!cell) continue;
              const cellPos = table.pos + 1 + cellOffset;
              const widgetPos = cellPos + cell.nodeSize - 1;
              decorations.push(Decoration.widget(widgetPos, () => {
                const handle = document.createElement("span");
                handle.className = "bdocx-column-resize-handle";
                handle.setAttribute("contenteditable", "false");
                handle.setAttribute("role", "separator");
                handle.setAttribute("aria-label", `拖拽调整第 ${column + 1} 列宽度`);
                handle.addEventListener("mousedown", (event) => {
                  if (!editorView) return;
                  const view = editorView;
                  const startWidth = measuredColumnWidth(view, cellPos);
                  if (startWidth === null) return;
                  event.preventDefault();
                  event.stopPropagation();
                  const startX = event.clientX;
                  const move = (moveEvent: MouseEvent) => {
                    moveEvent.preventDefault();
                    const width = Math.max(25, Math.round(startWidth + (moveEvent.clientX - startX) / editorZoom(view)));
                    writeColumnWidth(view, cellPos, width);
                  };
                  const finish = () => {
                    document.removeEventListener("mousemove", move, true);
                    document.removeEventListener("mouseup", finish, true);
                  };
                  // 捕获阶段监听不依赖 WebKit 是否继续向原始 widget/窗口派发 pointermove，
                  // 也不读取已被 WebKit 弃用且可能恒为 0 的 MouseEvent.which。
                  document.addEventListener("mousemove", move, true);
                  document.addEventListener("mouseup", finish, true);
                });
                return handle;
              }, { side: 1 }));
            }
          }
          return DecorationSet.create(state.doc, decorations);
        },
      },
    })];
  },
});

function parseTableCellColwidth(element: Element): number[] | null {
  const raw = element.getAttribute("colwidth");
  if (raw) {
    const parsed = raw
      .split(",")
      .map((w) => Number.parseInt(w.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parsed.length > 0) return parsed;
  }
  const table = element.closest("table");
  const row = element.parentElement;
  if (!table || !row) return null;
  const cols = table.querySelectorAll("colgroup > col");
  if (!cols.length) return null;
  let colIdx = 0;
  for (const sibling of Array.from(row.children)) {
    if (sibling === element) break;
    const cs = Number.parseInt(sibling.getAttribute("colspan") || "1", 10);
    colIdx += Number.isFinite(cs) && cs > 0 ? cs : 1;
  }
  const colspan = Number.parseInt(element.getAttribute("colspan") || "1", 10);
  const span = Number.isFinite(colspan) && colspan > 0 ? colspan : 1;
  const widths: number[] = [];
  for (let i = 0; i < span; i += 1) {
    const colEl = cols[colIdx + i] as HTMLElement | undefined;
    if (!colEl) break;
    const cssWidth = colEl.style?.width || colEl.getAttribute("width") || "";
    const px = Number.parseInt(cssWidth, 10);
    if (Number.isFinite(px) && px > 0) widths.push(px);
  }
  return widths.length === span ? widths : null;
}

const BinderTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      colwidth: {
        default: null,
        parseHTML: (element) => parseTableCellColwidth(element),
      },
    };
  },
});

const BinderTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      colwidth: {
        default: null,
        parseHTML: (element) => parseTableCellColwidth(element),
      },
    };
  },
});

/**
 * ED 编辑器扩展注册入口（PI-FE-05）。统一组装 TipTap 扩展集，固定初始化顺序。
 *
 * docx 编辑链（A-DOC-M-T-01）：由纯 Rust OOXML 引擎（native_docx）解析/写回样式子集与结构节点，
 * 编辑器提供对称扩展：
 *  - 必需子集（往返保真）：标题/段落对齐(TextAlign)/粗斜下划线(StarterKit+Underline)/有序无序列表(StarterKit)
 *    /基础表格(Table*)/嵌入图片(Image)/分页符(HorizontalRule data-page-break)/Callout/CoverPage/TocBlock/MathNode；
 *  - 部分支持（保留并明示）：文本颜色(TextStyle+Color)/字体(FontFamily)/字号(FontSize)；
 *  - 增强：高亮/上下标(Highlight/Sub/Superscript)。
 */
/** 脚注/尾注行内引用原子节点（保留 w:footnoteReference / w:endnoteReference 语义，防编辑后断链）。 */
const NoteRefNode = TiptapNode.create({
  name: "noteRef",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      kind: { default: "footnote" },
      id: { default: "" },
      label: { default: "" },
    };
  },
  parseHTML() {
    return [
      {
        tag: "sup[data-ooxml-note-ref]",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const kind = el.getAttribute("data-ooxml-note-ref") === "endnote" ? "endnote" : "footnote";
          const id = el.getAttribute("data-ooxml-note-id") ?? "";
          const label = el.textContent?.trim() || id;
          return id ? { kind, id, label } : false;
        },
      },
    ];
  },
  renderHTML({ node }) {
    const kind = node.attrs.kind === "endnote" ? "endnote" : "footnote";
    const id = String(node.attrs.id ?? "");
    const rawLabel = String(node.attrs.label ?? "").trim();
    const numericId = Number.parseInt(id, 10);
    const label =
      kind === "endnote" && Number.isFinite(numericId) && numericId > 0 && (!rawLabel || /^\d+$/.test(rawLabel))
        ? formatPageNumber(numericId, "lowerRoman")
        : (rawLabel || id);
    return [
      "sup",
      {
        class: `ed-note-ref ed-note-ref-${kind}`,
        "data-ooxml-note-ref": kind,
        "data-ooxml-note-id": id,
        title: kind === "endnote" ? `尾注 ${label}（点击查看/编辑）` : `脚注 ${label}（点击查看/编辑）`,
      },
      label,
    ];
  },
});

/** 行内注音节点（拼音指南 <ruby>文字<rt>pīn yīn</rt></ruby>）。 */
const RubyNode = TiptapNode.create({
  name: "ruby",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  marks: "_",
  addAttributes() {
    return {
      base: { default: "" },
      reading: { default: "" },
    };
  },
  parseHTML() {
    return [
      {
        tag: "ruby",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const rt = el.querySelector("rt")?.textContent?.trim() ?? "";
          const clone = el.cloneNode(true) as HTMLElement;
          clone.querySelectorAll("rt, rp").forEach((n) => n.remove());
          const base = clone.textContent?.trim() ?? "";
          return base ? { base, reading: rt } : false;
        },
      },
    ];
  },
  renderHTML({ node }) {
    const base = String(node.attrs.base ?? "");
    const reading = String(node.attrs.reading ?? "");
    return ["ruby", { "data-type": "ruby" }, base, ["rt", {}, reading]];
  },
});

export type EditorExtensionProfile = "full" | "html" | "markdown" | "html_file" | "text";

/**
 * 按文档格式分层装配 TipTap 扩展集（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）：
 * - `"full"` / `"html"`（默认，兼容无参调用）：完整 BDocx 2.0 扩展栈；
 * - `"markdown"`：仅包含 Markdown 编解码与富文本编辑支持的安全节点/标记（不含 Pagination / OoxmlNativeAttrs / ProtectedDocxObject / CoverPage / Shape / ColumnChart / TocBlock / RubyNode / Underline）；
 * - `"html_file"`：仅包含独立 HTML 富投影所需的基础文本、列表、表格、链接、图片与装饰层（不含 DOCX 专属扩展）；
 * - `"text"`：纯文本最小骨架（禁用 StarterKit Markdown 输入规则与富文本快捷键，避免 `.txt` 输入 `# `/` - ` 吞前缀）。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-RB-ED-ED-EDIT-399
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=EditorExtensionOptions | out=EditorExtensionList | does_not=own_db_truth
 */
export function buildEditorExtensions(profile: EditorExtensionProfile = "full"): Extensions {
  if (profile === "text") {
    return [
      StarterKit.configure({
        blockquote: false,
        bold: false,
        bulletList: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        italic: false,
        link: false,
        listItem: false,
        orderedList: false,
        strike: false,
        underline: false,
      }),
      BlockIdExtension,
      DiffDecorationExtension,
      UnsavedChangesDecorationExtension,
      SelectionPersistExtension,
      CharacterCount,
    ];
  }

  const bulletListExt = BulletList.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        bulletStyle: {
          default: null,
          parseHTML: (el) => el.getAttribute("data-bullet-style") || null,
          renderHTML: (attrs) => {
            const st = attrs.bulletStyle as string | null;
            if (!st) return {};
            const cssType = st === "diamond" ? "'◆ '" : st === "check" ? "'✓ '" : st;
            return { "data-bullet-style": st, style: `list-style-type: ${cssType}` };
          },
        },
      };
    },
  });

  const orderedListExt = OrderedList.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        type: {
          default: null,
          parseHTML: (el) => {
            const value = el.getAttribute("type");
            return value && /^[1aAiI]$/.test(value) ? value : null;
          },
          renderHTML: (attrs) => attrs.type ? { type: attrs.type } : {},
        },
      };
    },
  });

  const codeExt = Code.extend({ excludes: "" });

  if (profile === "markdown") {
    return [
      StarterKit.configure({
        link: false,
        underline: false,
        code: false,
        bulletList: false,
        orderedList: false,
      }),
      bulletListExt,
      orderedListExt,
      codeExt,
      Markdown.configure({ indentation: { style: "space", size: 2 }, markedOptions: { gfm: true } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      EmbeddedComponent,
      ResizableImage.configure({ inline: true, allowBase64: true, HTMLAttributes: { class: "editor-image" } }),
      Link.configure({ openOnClick: false }),
      Table.configure({ resizable: false }),
      TableRow,
      BinderTableHeader,
      BinderTableCell,
      BlockIdExtension,
      DiffDecorationExtension,
      UnsavedChangesDecorationExtension,
      SelectionPersistExtension,
      CharacterCount,
    ];
  }

  if (profile === "html_file") {
    return [
      StarterKit.configure({
        link: false,
        underline: false,
        code: false,
        bulletList: false,
        orderedList: false,
      }),
      bulletListExt,
      orderedListExt,
      codeExt,
      ResizableImage.configure({ inline: true, allowBase64: true, HTMLAttributes: { class: "editor-image" } }),
      Link.configure({ openOnClick: false }),
      Table.configure({ resizable: false }),
      TableRow,
      BinderTableHeader,
      BinderTableCell,
      BlockIdExtension,
      DiffDecorationExtension,
      UnsavedChangesDecorationExtension,
      SelectionPersistExtension,
      CharacterCount,
    ];
  }

  return [
    ObjectSelection,
    ColumnChart,
    Shape,
    RubyNode,
    EmphasisMark,
    NoteRefNode,
    // 基础富文本；禁用 v3 StarterKit 自带 link/underline/code，改用下方独立配置（避免重复扩展报错，并解除 code 的排他性）。
    StarterKit.configure({
      link: false, underline: false, code: false, bulletList: false, orderedList: false,
      trailingNode: { notAfter: ["protectedDocxObject"] },
    }),
    bulletListExt,
    orderedListExt,
    codeExt,
    // 官方 TipTap Markdown 与当前 3.27.1 扩展栈对齐；缩进遵循 CommonMark（四空格/Tab 为代码块）。
    // Markdown 保存前仍须经过 markdownCodec 的能力与语义往返校验，不能直接把 getMarkdown() 写盘。
    Markdown.configure({ indentation: { style: "space", size: 2 }, markedOptions: { gfm: true } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Callout,
    CoverPage,
    CoverLine,
    ProtectedDocxObject,
    ProtectedDocxLine,
    ProtectedDocxRun,
    TocBlock,
    MathNode,
    EmbeddedComponent,
    // 图片（docx 嵌入图，允许 base64/inline）；PI-ED-08：拖拽调宽 + inline/block 嵌入切换（NodeView）。
    ResizableImage.configure({ inline: true, allowBase64: true, HTMLAttributes: { class: "editor-image" } }),
    // ImageOperation 会话锚；宽度、顺序与对齐变化只更新 fingerprint，不改变 imageId。
    ImageIdExtension,
    Link.configure({ openOnClick: false }),
    // 文本样式族（顺序：TextStyle 先于依赖它的 Color/FontFamily/FontSize）。
    TextStyle.extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          letterSpacing: {
            default: null,
            parseHTML: (el) => (el instanceof HTMLElement && el.style.letterSpacing ? el.style.letterSpacing : null),
            renderHTML: (attrs) => (attrs.letterSpacing ? { style: `letter-spacing: ${attrs.letterSpacing}` } : {}),
          },
        };
      },
    }),
    Color,
    FontFamily,
    FontSize,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    Underline.extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          decorationStyle: {
            default: null,
            parseHTML: (el) => {
              if (!(el instanceof HTMLElement)) return null;
              return el.getAttribute("data-underline-style") || el.style.textDecorationStyle || null;
            },
            renderHTML: (attrs) => {
              if (!attrs.decorationStyle) return {};
              const st = String(attrs.decorationStyle);
              return {
                "data-underline-style": st,
                style: `text-decoration-line: underline; text-decoration-style: ${st}`,
              };
            },
          },
        };
      },
    }),
    Subscript,
    Superscript,
    Highlight.extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          commentIds: {
            default: null as string | null,
            parseHTML: (el) => el.getAttribute("data-comment-ids") || null,
            renderHTML: (attrs) =>
              attrs.commentIds
                ? {
                    "data-comment-ids": String(attrs.commentIds),
                    class: "ed-comment-anchor",
                    title: "点击查看批注",
                  }
                : {},
          },
        };
      },
      parseHTML() {
        return [
          { tag: "mark" },
          {
            tag: "span[style]",
            getAttrs: (element) => {
              if (!(element instanceof HTMLElement)) return false;
              const bg = element.style.backgroundColor?.trim().toLowerCase();
              if (
                !bg ||
                bg === "transparent" ||
                bg === "inherit" ||
                bg === "initial" ||
                bg === "none" ||
                bg === "rgba(0, 0, 0, 0)"
              ) {
                return false;
              }
              return {};
            },
          },
        ];
      },
    }).configure({ multicolor: true }),
    // 表格族（docx 基础表格，必需子集）。
    // 列宽只支持直接拖拽：放大热区以保证可发现性；数值输入、均分列和行高不在本期范围。
    Table.configure({ resizable: true, handleWidth: 8, lastColumnResizable: true }),
    TableRow.extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          repeatHeader: {
            default: null,
            parseHTML: (element) => element.hasAttribute("data-repeat-header") ? element.getAttribute("data-repeat-header") === "1" : null,
            renderHTML: (attrs) => attrs.repeatHeader === null ? {} : { "data-repeat-header": attrs.repeatHeader ? "1" : "0" },
          },
        };
      },
    }),
    BinderTableHeader,
    BinderTableCell,
    // TableCellShading：td/th 的不透明纯色属性，供人工操作、TableOperation 与 DOCX w:shd 往返共用。
    TableCellShading,
    // 常驻列边界 widget：仅在选中表格时显示，以兼容 WebKit 的鼠标事件链写入 colwidth。
    TableResizeAffordance,
    // 表格会话锚：TableOperation / 结构化 Diff 只引用 tableId，不使用可漂移的序号或文本。
    TableIdExtension,
    // 稳定 blockId（BR-ED-DATA-001）——StarterKit 之后，为块类型附全局属性。
    BlockIdExtension,
    // OOXML-Native 透传与单元格排版属性（DOCX 2.0 Phase 2）。
    OoxmlNativeAttrsExtension,
    // GreenReview 装饰层（BR-ED-STATE-002 / TERM-ED-003）——依赖 blockId 锚定。
    DiffDecorationExtension,
    // 选区失焦持久化（ED-SELECTION-PERSIST-01）：blur 挂 inline Decoration 视觉副本，focus/事务清除。
    SelectionPersistExtension,
    // 排队修改选区锚点（Wave 2b · EditQueue）：纯 Decoration 漂移追踪，不污染文档模型与 DOCX。
    AiQueueAnchorsExtension,
    // 分页呈现层（BR-ED-DATA-003）——按块高在块边界叠加分页缝 widget；仅 docx 编辑默认开（Editor 切换）。
    PaginationExtension,
    // 字数统计（PI-ED-07 状态栏：中文按字符计）。
    CharacterCount,
  ];
}
