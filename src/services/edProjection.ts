import type { JSONContent } from "@tiptap/core";
import type {
  DocProjection,
  DocProjectionBlock,
  DocProjectionRun,
  DocProjectionTableCell,
} from "./docService";

/**
 * BDocx 结构化投影的装载适配器（BDOCX-STRUCTURED-EDIT-PROTOCOL-01 S2）。
 *
 * 职责边界：把 Rust 产出的**编辑器语义投影**映射成 TipTap 文档 JSON，让装载不再依赖整篇 HTML 解析。
 * 本模块只做纯数据映射：不碰 IPC、不读盘、不改 v1 HTML 装载路径。
 *
 * 约定：投影与 `BlockIdExtension` 全局属性同名同值；`docxIndex` 在编辑器里是字符串 attr，
 * 图片宽高是 `imageCssLengthToPx` 归一后的无单位 px 字符串。
 *
 * 未覆盖的块类型（仅受保护的「非文本布局」对象）显式抛 `ProjectionUnsupportedBlockError`，
 * 由调用方回退到 v1 HTML 装载，不静默降级成空块。
 */

export class ProjectionUnsupportedBlockError extends Error {
  readonly kind: string;

  constructor(kind: string) {
    super(`结构化投影暂不支持装载该块类型：${kind}`);
    this.name = "ProjectionUnsupportedBlockError";
    this.kind = kind;
  }
}

const UNSUPPORTED_BLOCK_KINDS = new Set<string>();

/** 列表容器类型：投影按扁平 listItem + level 描述，装载时还原成嵌套列表。 */
type ListKind = "bullet" | "ordered";

interface ListFrame {
  level: number;
  list: JSONContent;
  lastItem: JSONContent | null;
}

function listNodeType(kind: ListKind): string {
  return kind === "bullet" ? "bulletList" : "orderedList";
}

export interface ProjectionLoadOptions {
  /** 把稳定相对媒体引用投影成当前进程可显示地址；返回 null 时保留相对路径。 */
  resolveMediaSrc?: (mediaRef: string) => string | null;
}

/** 需要 blockId 的块类型（与 BlockIdExtension 的 BINDER_BLOCK_TYPES 对齐）。 */
const BLOCK_ID_TYPES = new Set([
  "paragraph", "heading", "blockquote", "codeBlock", "listItem",
  "tableCell", "tableHeader", "protectedDocxObject",
  "orderedList", "bulletList", "table", "coverPage", "tocBlock",
]);

/**
 * 装载前补齐 blockId 与分节归属。
 *
 * 投影不带会话级 blockId；若留给 BlockIdExtension 补，它会返回一个补齐事务，
 * 触发整篇重渲染（浏览器上代价极高：803 块文档实测多出约 3.5s）。
 * 这里在装载前一次性写好，同时把顶层块的分节继承给子节点，避免装载后再跑一遍补全事务。
 */
function prepareNodes(node: JSONContent, context: { counter: number; section?: string }): JSONContent {
  const out: JSONContent = { ...node };
  const attrs: Record<string, unknown> = { ...(out.attrs ?? {}) };
  if (typeof out.type === "string" && BLOCK_ID_TYPES.has(out.type) && !attrs.blockId) {
    context.counter += 1;
    attrs.blockId = `b_p${context.counter}`;
  }
  if (attrs.layoutSection) context.section = attrs.layoutSection as string;
  else if (context.section && typeof out.type === "string" && BLOCK_ID_TYPES.has(out.type)) {
    attrs.layoutSection = context.section;
  }
  if (Object.keys(attrs).length) out.attrs = attrs;
  if (Array.isArray(out.content)) out.content = out.content.map((child) => prepareNodes(child, context));
  return out;
}

/** 投影 → TipTap 文档 JSON。调用方用 `editor.commands.setContent(json)` 装载。 */
export function projectionToDocJSON(
  projection: DocProjection,
  options?: ProjectionLoadOptions,
): JSONContent {
  const context = { counter: 0, section: undefined as string | undefined };
  return {
    type: "doc",
    content: blocksToContent(projection.blocks, options).map((node) => {
      // 每个顶层块重新开始继承分节；blockId 计数跨块共享，保证全篇唯一。
      context.section = undefined;
      return prepareNodes(node, context);
    }),
  };
}

/** 当前装载使用的选项；由入口设置一次，避免逐层透传。 */
let loadOptions: ProjectionLoadOptions = {};

function activeOptions(): ProjectionLoadOptions {
  return loadOptions;
}

function blocksToContent(
  blocks: DocProjectionBlock[],
  options: ProjectionLoadOptions = activeOptions(),
): JSONContent[] {
  const out: JSONContent[] = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index];
    if (block.kind === "listItem" && block.list) {
      const { node, next } = buildList(blocks, index, options);
      out.push(node);
      index = next;
      continue;
    }
    out.push(blockToNode(block, options));
    index += 1;
  }
  return out;
}

/**
 * 把连续的 listItem 还原成嵌套列表。同层同类型合并；遇到类型或层级回退即结束当前列表，
 * 层级跳跃（>1）按当前层级+1 收敛，避免生成非法嵌套。
 */
function buildList(
  blocks: DocProjectionBlock[],
  start: number,
  options: ProjectionLoadOptions,
): { node: JSONContent; next: number } {
  const baseList = blocks[start].list;
  const baseKind = baseList?.kind ?? "bullet";
  const baseLevel = baseList?.level ?? 0;
  const baseGroup = baseList?.group;
  const root: JSONContent = {
    type: listNodeType(baseKind),
    ...(baseKind === "ordered" ? orderedListAttrs(blocks[start]) : {}),
    content: [],
  };
  const stack: ListFrame[] = [{ level: baseLevel, list: root, lastItem: null }];
  let index = start;

  while (index < blocks.length) {
    const block = blocks[index];
    if (block.kind !== "listItem" || !block.list) break;
    if (block.list.kind !== baseKind) break;
    // 编号定义不同 = 两个独立列表；只在同层比较，避免嵌套列表提前截断外层。
    if (block.list.level === baseLevel && block.list.group !== baseGroup) break;
    const level = Math.max(baseLevel, block.list.level);

    while (stack.length > 1 && level < stack[stack.length - 1].level) stack.pop();
    const frame = stack[stack.length - 1];
    if (level > frame.level) {
      if (!frame.lastItem) break;
      const nested: JSONContent = {
        type: listNodeType(baseKind),
        ...(baseKind === "ordered" ? orderedListAttrs(block) : {}),
        content: [],
      };
      frame.lastItem.content = [...(frame.lastItem.content ?? []), nested];
      stack.push({ level, list: nested, lastItem: null });
    }

    // 列表项在投影里只有一个来源索引：容器 li 只承接 docxIndex，blockId 归内层段落，
    // 与打开链注入「li/p 各一个 id」的差异记为已知缺口（见 Issue Trace）。
    const item: JSONContent = {
      type: "listItem",
      attrs: block.docxIndex === undefined ? {} : { docxIndex: String(block.docxIndex) },
      content: [
        { type: "paragraph", attrs: blockAttrs(block), content: runsToContent(block.runs, options) },
      ],
    };
    const current = stack[stack.length - 1];
    current.list.content = [...(current.list.content ?? []), item];
    current.lastItem = item;
    index += 1;
  }

  return { node: root, next: index };
}

const CALLOUT_PAPER_PROPS = ["top", "right", "bottom", "left"]
  .flatMap((side) => [`border-${side}`, `padding-${side}`])
  .concat("margin-left", "margin-right");

/**
 * callout 的 `paperStyle`：边框/内边距声明 + 两侧缩进，交给与 `Callout.presentationStyle`
 * 同一套 CSSOM 白名单过滤。两条装载路径必须得到同一个串，否则排版会漂移。
 */
function calloutPaperStyle(block: DocProjectionBlock): string | null {
  const style = block.style ?? {};
  const declarations = [
    block.callout?.borderStyles ?? "",
    typeof style.marginLeft === "string" && style.marginLeft ? `margin-left:${style.marginLeft}` : "",
    typeof style.marginRight === "string" && style.marginRight ? `margin-right:${style.marginRight}` : "",
  ].filter(Boolean);
  if (!declarations.length) return null;
  // Callout 用 ": " / "; " 拼接，与 ProtectedDocxObject 的 ":" / ";" 不同。
  return pickPresentationStyle(declarations.join(";"), CALLOUT_PAPER_PROPS, { colon: ": ", join: "; " }) || null;
}

/** 有序列表标记类型与起始序号；必须包在 `attrs` 内，否则会覆盖节点的 `type` 字段。 */
function orderedListAttrs(block: DocProjectionBlock): { attrs?: Record<string, unknown> } {
  const attrs: Record<string, unknown> = {};
  if (block.list?.type) attrs.type = block.list.type;
  if (block.list?.start !== undefined) attrs.start = block.list.start;
  return Object.keys(attrs).length ? { attrs } : {};
}

function blockToNode(block: DocProjectionBlock, options: ProjectionLoadOptions): JSONContent {
  if (UNSUPPORTED_BLOCK_KINDS.has(block.kind)) {
    throw new ProjectionUnsupportedBlockError(block.kind);
  }
  switch (block.kind) {
    case "heading":
      return {
        type: "heading",
        attrs: { level: block.headingLevel ?? 1, ...blockAttrs(block) },
        content: runsToContent(block.runs, options),
      };
    case "blockquote":
      // 打开侧 `<blockquote data-docx-index><p style=…>`：缩进等块级样式只在内层段落上，
      // 引用节点自身只承接来源索引。
      return {
        type: "blockquote",
        attrs: {
          ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
        },
        content: [
          { type: "paragraph", attrs: blockAttrs(block), content: runsToContent(block.runs, options) },
        ],
      };
    case "callout": {
      const paperStyle = calloutPaperStyle(block);
      return {
        type: "callout",
        attrs: {
          ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
          ...(block.callout?.borderColor ? { borderColor: block.callout.borderColor } : {}),
          ...(block.callout?.bgColor ? { bgColor: block.callout.bgColor } : {}),
          ...(paperStyle ? { paperStyle } : {}),
        },
        content: [
          {
            type: "paragraph",
            attrs: {
              ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
              ...(typeof block.style?.textAlign === "string" ? { textAlign: block.style.textAlign } : {}),
            },
            content: runsToContent(block.runs, options),
          },
        ],
      };
    }
    case "table":
      if (!block.table) throw new ProjectionUnsupportedBlockError("table");
      return tableToNode(block);
    case "protectedText":
      return protectedTextToNode(block);
    case "columnChart":
      return { type: "columnChart", attrs: { ...blockAttrs(block), columns: block.columns } };
    case "shape":
      return shapeToNode(block);
    case "protected":
      return opaqueProtectedToNode(block);
    case "coverPage":
      return coverPageToNode(block);
    case "toc":
      return tocBlockToNode(block);
    case "paragraph":
      return {
        type: "paragraph",
        attrs: blockAttrs(block),
        content: runsToContent(block.runs, options),
      };
    default:
      throw new ProjectionUnsupportedBlockError(block.kind);
  }
}

/** 块级属性：只映射投影真正承载的字段，其余交给扩展默认值。 */
function blockAttrs(block: DocProjectionBlock): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  if (block.blockId) attrs.blockId = block.blockId;
  if (block.docxIndex !== undefined) attrs.docxIndex = String(block.docxIndex);
  // 分节归属：分页按 layoutSection 切节，缺了会整篇当一节（分页错乱）。
  if (block.layoutSection) attrs.layoutSection = block.layoutSection;
  if (block.layoutSectionEnd) attrs.layoutSectionEnd = "1";
  const style = block.style;
  if (!style) return attrs;
  if (style.textAlign) attrs.textAlign = style.textAlign;
  if (style.docxStyleId) attrs.docxStyleId = style.docxStyleId;
  if (style.docxStyleRole) attrs.docxStyleRole = style.docxStyleRole;
  for (const key of [
    "lineHeight",
    "marginTop",
    "marginBottom",
    "marginLeft",
    "marginRight",
    "textIndent",
    "backgroundColor",
    "borderBottom",
    "styleColor",
    "styleFontSize",
    "styleFontFamily",
  ]) {
    const value = style[key];
    if (typeof value === "string" && value) attrs[key] = value;
  }
  for (const key of ["keepNext", "keepLines", "widowControl"]) {
    const value = style[key];
    if (typeof value === "boolean") attrs[key] = value;
  }
  if (style.pageBreakBefore === true) attrs.pageBreakBefore = "before";
  const bookmarks = style.tocBookmarks;
  if (Array.isArray(bookmarks) && bookmarks.length) attrs.tocBookmarks = bookmarks;
  return attrs;
}

function runsToContent(
  runs: DocProjectionRun[] | undefined,
  options: ProjectionLoadOptions,
): JSONContent[] {
  if (!runs?.length) return [];
  const out: JSONContent[] = [];
  for (const run of runs) {
    if (run.kind === "text") {
      const marks = marksToNodes(run);
      out.push({
        type: "text",
        ...(run.text ? { text: run.text } : {}),
        ...(marks.length ? { marks } : {}),
      });
      continue;
    }
    if (run.kind === "lineBreak") {
      out.push({ type: "hardBreak" });
      continue;
    }
    if (run.kind === "pageBreak") {
      out.push({ type: "hardBreak", attrs: { docxPageBreak: true } });
      continue;
    }
    if (run.kind === "math") {
      out.push({
        type: "math",
        attrs: {
          latex: run.latex ?? "",
          display: run.display ? "block" : "inline",
        },
      });
      continue;
    }
    if (run.kind === "image") {
      const mediaRef = run.src ?? "";
      // 与打开侧 HTML 一致：src 是可显示地址，稳定相对引用放在 binderMediaSrc。
      const displaySrc = mediaRef
        ? (options.resolveMediaSrc?.(mediaRef) ?? mediaRef)
        : undefined;
      out.push({
        type: "image",
        attrs: {
          ...(displaySrc ? { src: displaySrc } : {}),
          ...(mediaRef ? { binderMediaSrc: mediaRef } : {}),
          ...(run.alt !== undefined ? { alt: run.alt } : {}),
          ...(run.width ? { width: run.width } : {}),
          ...(run.height ? { height: run.height } : {}),
        },
      });
    }
  }
  return out;
}

type MarkJSON = { type: string; attrs?: Record<string, unknown> };

/** marks 映射：文本样式三项合入一个 textStyle，其余各自成 mark。 */
function marksToNodes(run: DocProjectionRun): MarkJSON[] {
  const marks = run.marks;
  if (!marks) return [];
  const out: MarkJSON[] = [];
  if (marks.bold) out.push({ type: "bold" });
  if (marks.italic) out.push({ type: "italic" });
  if (marks.underline) out.push({ type: "underline" });
  if (marks.strike) out.push({ type: "strike" });
  if (marks.code) out.push({ type: "code" });
  if (typeof marks.link === "string" && marks.link) {
    out.push({ type: "link", attrs: { href: marks.link } });
  }
  if (typeof marks.highlight === "string" && marks.highlight) {
    out.push({ type: "highlight", attrs: { color: marks.highlight } });
  }
  const color = typeof marks.color === "string" ? marks.color : "";
  const fontSize = typeof marks.fontSize === "string" ? marks.fontSize : "";
  const fontFamily = typeof marks.fontFamily === "string" ? marks.fontFamily : "";
  if (color || fontSize || fontFamily) {
    // FontFamily 扩展对未声明的 span 解析出空串（而非 null），装载时必须保持一致才能等价。
    // Color 扩展对未声明颜色的 span 解析出空串（FontSize 是自定义扩展，缺省为 null）。
    out.push({ type: "textStyle", attrs: { color, fontSize: fontSize || null, fontFamily } });
  }
  if (marks.verticalAlign === "superscript") out.push({ type: "superscript" });
  else if (marks.verticalAlign === "subscript") out.push({ type: "subscript" });
  return out;
}

/**
 * 与 `TocBlock.parseTocEntriesJson` 同规则地重建条目 JSON（键序、裁剪、空文本过滤），
 * 否则同一目录在两路径下条目串不同。
 */
function normalizeTocEntries(entries: Array<Record<string, unknown>> | undefined): Array<Record<string, unknown>> {
  return (entries ?? [])
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const level = Number(item.level ?? 1);
      return {
        level: Number.isInteger(level) ? Math.min(6, Math.max(1, level)) : 1,
        text: typeof item.text === "string" ? item.text.trim() : "",
        ...(typeof item.anchor === "string" && item.anchor ? { anchor: item.anchor } : {}),
        ...(typeof item.targetBlockId === "string" && item.targetBlockId
          ? { targetBlockId: item.targetBlockId }
          : {}),
        ...(typeof item.page === "string" && item.page ? { page: item.page } : {}),
      };
    })
    .filter((item) => Boolean(item.text));
}

/** 目录：原子节点，条目以 JSON 承载（与 `TocBlock.entriesJson` 同形）。 */
function tocBlockToNode(block: DocProjectionBlock): JSONContent {
  const toc = block.toc;
  if (!toc) throw new ProjectionUnsupportedBlockError("toc");
  return {
    type: "tocBlock",
    attrs: {
      ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
      tocTitle: toc.title || "目录",
      maxLevel: toc.maxLevel ?? 3,
      entriesJson: JSON.stringify(normalizeTocEntries(toc.entries)),
      generated: false,
      canRefresh: toc.refreshable ?? true,
    },
  };
}

/** 结构化形状（ED-X-R-07）：几何与样式直传，文本只读。 */
function shapeToNode(block: DocProjectionBlock): JSONContent {
  const shape = block.shape;
  if (!shape) throw new ProjectionUnsupportedBlockError("shape");
  return {
    type: "shape",
    attrs: {
      ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
      preset: shape.preset,
      anchor: shape.anchor,
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
      rotation: shape.rotation ?? null,
      fillColor: shape.fillColor ?? null,
      strokeColor: shape.strokeColor ?? null,
      strokeWidthPx: shape.strokeWidthPx ?? null,
      text: shape.text ?? "",
      shapeId: shape.shapeId ?? null,
      flipH: shape.flipH ?? false,
      flipV: shape.flipV ?? false,
    },
    content: [],
  };
}

/** opaque 受保护对象：只有类型与降级文本，没有行结构。 */
function opaqueProtectedToNode(block: DocProjectionBlock): JSONContent {
  return {
    type: "protectedDocxObject",
    attrs: {
      ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
      docxProtected: "1",
      ...(block.protectedKind ? { docxProtectedKind: block.protectedKind } : {}),
      // 打开侧对非文本布局对象写 locked，编辑器据此走"整段只读 + 降级文本"分支。
      editLayout: "locked",
      revisionModel: null,
      fallback: block.protectedFallback ?? "",
    },
    content: [],
  };
}

function coverPageToNode(block: DocProjectionBlock): JSONContent {
  const cover = block.cover;
  if (!cover) throw new ProjectionUnsupportedBlockError("coverPage");
  return {
    type: "coverPage",
    attrs: {
      ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
      breakAfter: cover.pageBreak ?? true,
      owned: cover.owned ?? false,
    },
    content: (cover.lines ?? []).map((line) => {
      return {
        type: "coverLine",
        attrs: {
          field: line.field ?? null,
          editable: line.editable,
          // presentation 的样式沿用打开侧原串，与 CoverPage.readCover 的取值一致。
          presentation: [line.tag, line.style ? { style: line.style } : {}],
        },
        // 与 CoverPage.readCover 一致：只有 Binder 生成的封面解析行内格式，
        // 导入封面按纯文本装载（否则行内会被拆成多段，样式也与打开侧不一致）。
        content: cover.owned && line.runs?.length
          ? runsToContent(line.runs, {})
          : line.text
            ? [{ type: "text" as const, text: line.text }]
            : [],
      };
    }),
  };
}

const OBJECT_STYLE_PROPS = ["width", "min-height", "background-color", "border-color", "border-width"];
const LINE_STYLE_PROPS = ["text-align"];
const RUN_STYLE_PROPS = [
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "vertical-align",
];

/**
 * 与 `ProtectedDocxObject.presentationStyle` 同规则：只用 CSSOM 取白名单属性并按 `prop:value` 拼接。
 * 两边必须一致，否则同一文档会因装载路径不同而得到不同的 paperStyle（等价测试会守住）。
 */
export function pickPresentationStyle(
  style: string,
  properties: string[],
  separators: { colon?: string; join?: string } = {},
): string {
  if (!style) return "";
  const colon = separators.colon ?? ":";
  const join = separators.join ?? ";";
  const probe = document.createElement("span");
  probe.setAttribute("style", style);
  return properties
    .map((property) => {
      const value = probe.style.getPropertyValue(property);
      return value && !/[;{}]/.test(value) ? `${property}${colon}${value}` : "";
    })
    .filter(Boolean)
    .join(join);
}

/** 受保护对象：由投影的行/片段结构重建 `protectedDocxObject` 子树。 */
function protectedTextToNode(block: DocProjectionBlock): JSONContent {
  const layout = block.protectedLayout;
  if (!layout) throw new ProjectionUnsupportedBlockError(block.kind);
  return {
    type: "protectedDocxObject",
    attrs: {
      ...(block.docxIndex !== undefined ? { docxIndex: String(block.docxIndex) } : {}),
      docxProtected: "1",
      ...(block.protectedKind ? { docxProtectedKind: block.protectedKind } : {}),
      editLayout: "1",
      revisionModel: block.revisionModel ? "1" : null,
      fallback: "",
      paperStyle: pickPresentationStyle(layout.boxStyle, OBJECT_STYLE_PROPS),
    },
    content: layout.lines.map((line) => ({
      type: "protectedDocxLine",
      attrs: {
        paperStyle: pickPresentationStyle(line.align ? `text-align:${line.align}` : "", LINE_STYLE_PROPS),
      },
      content: line.runs.map((run) => ({
        type: "protectedDocxRun",
        attrs: {
          slot: run.kind === "text" && run.slot !== undefined ? String(run.slot) : null,
          locked: run.kind === "locked" ? (run.locked ?? null) : null,
          revisionId: run.revisionId ?? null,
          decision: null,
          paperStyle: pickPresentationStyle(run.style, RUN_STYLE_PROPS),
        },
        content: run.text ? [{ type: "text", text: run.text }] : [],
      })),
    })),
  };
}

function tableToNode(block: DocProjectionBlock): JSONContent {
  const table = block.table;
  if (!table) throw new ProjectionUnsupportedBlockError("table");
  const colWidths = table.colWidthsPx ?? [];
  const activeRowspans: number[] = [];
  const rows = table.rows.map((row) => {
    const cells: JSONContent[] = [];
    let cursor = 0;
    for (const cell of row.cells) {
      while ((activeRowspans[cursor] ?? 0) > 0) {
        activeRowspans[cursor] -= 1;
        cursor += 1;
      }
      const span = Math.max(1, cell.colspan || 1);
      const widths = colWidths.slice(cursor, cursor + span);
      const colwidth =
        widths.length === span && widths.every((width) => typeof width === "number")
          ? (widths as number[])
          : null;
      cells.push(cellToNode(cell, colwidth));
      if (cell.rowspan > 1) {
        for (let offset = 0; offset < span; offset += 1) {
          activeRowspans[cursor + offset] = cell.rowspan - 1;
        }
      }
      cursor += span;
    }
    return {
      type: "tableRow",
      ...(row.repeatHeader !== undefined ? { attrs: { repeatHeader: row.repeatHeader } } : {}),
      content: cells,
    };
  });
  return { type: "table", attrs: blockAttrs(block), content: rows };
}

function cellToNode(cell: DocProjectionTableCell, colwidth: number[] | null): JSONContent {
  return {
    type: cell.isHeader ? "tableHeader" : "tableCell",
    attrs: {
      colspan: Math.max(1, cell.colspan || 1),
      rowspan: Math.max(1, cell.rowspan || 1),
      ...(colwidth ? { colwidth } : {}),
      ...(cell.shading ? { backgroundColor: cell.shading } : {}),
    },
    content: blocksToContent(cell.blocks),
  };
}
