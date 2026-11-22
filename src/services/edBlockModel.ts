/**
 * S10-3（结构化载荷）：把编辑器文档回算为投影同形的块模型。
 *
 * 与 `edProjection`（块模型 → 编辑器）互逆；用于只提交变更块，写回不经过 HTML。
 * 当前覆盖段落/标题/引用/提示框/列表项与全部行内 run；表格、封面、目录、受保护对象
 * 尚未覆盖，遇到时抛 `UnsupportedEditorBlockError`，由调用方回退整篇 HTML 保存。
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import type {
  DocProjectionBlock,
  DocProjectionRun,
  DocProjectionTableCell,
  DocProjectionTableRow,
} from "./docService";

export class UnsupportedEditorBlockError extends Error {
  constructor(readonly blockType: string) {
    super(`结构化保存暂不支持该块类型：${blockType}`);
    this.name = "UnsupportedEditorBlockError";
  }
}

const LIST_TYPES = new Set(["bulletList", "orderedList"]);

/** 投影风格字段 ←→ 编辑器属性名的对应关系（与 edProjection.blockAttrs 互逆）。 */
const STRING_STYLE_KEYS = [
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
] as const;

function styleOf(node: PMNode): Record<string, string | boolean | unknown[]> {
  const attrs = node.attrs as Record<string, unknown>;
  const style: Record<string, string | boolean | unknown[]> = {};
  if (typeof attrs.textAlign === "string" && attrs.textAlign) style.textAlign = attrs.textAlign;
  if (typeof attrs.docxStyleId === "string" && attrs.docxStyleId) style.docxStyleId = attrs.docxStyleId;
  if (typeof attrs.docxStyleRole === "string" && attrs.docxStyleRole) style.docxStyleRole = attrs.docxStyleRole;
  for (const key of STRING_STYLE_KEYS) {
    const value = attrs[key];
    if (typeof value === "string" && value) style[key] = value;
  }
  for (const key of ["keepNext", "keepLines", "widowControl"] as const) {
    if (typeof attrs[key] === "boolean") style[key] = attrs[key];
  }
  if (attrs.pageBreakBefore === "before") style.pageBreakBefore = true;
  if (Array.isArray(attrs.tocBookmarks) && attrs.tocBookmarks.length) {
    style.tocBookmarks = attrs.tocBookmarks;
  }
  return style;
}

function marksOf(node: PMNode): DocProjectionRun["marks"] | undefined {
  const marks: Record<string, string | boolean> = {};
  for (const mark of node.marks) {
    switch (mark.type.name) {
      case "bold": marks.bold = true; break;
      case "italic": marks.italic = true; break;
      case "underline": marks.underline = true; break;
      case "strike": marks.strike = true; break;
      case "code": marks.code = true; break;
      case "highlight": {
        const color = String(mark.attrs.color ?? "").trim();
        if (color) marks.highlight = color.toUpperCase();
        break;
      }
      case "textStyle": {
        const color = String(mark.attrs.color ?? "").trim();
        const fontSize = String(mark.attrs.fontSize ?? "").trim();
        const fontFamily = String(mark.attrs.fontFamily ?? "").trim();
        if (color) marks.color = color.toUpperCase();
        if (fontSize) marks.fontSize = fontSize;
        if (fontFamily) marks.fontFamily = fontFamily;
        break;
      }
      case "link": {
        const href = String(mark.attrs.href ?? "").trim();
        if (href) marks.link = href;
        break;
      }
      default: break;
    }
  }
  return Object.keys(marks).length ? marks : undefined;
}

function runsOf(node: PMNode): DocProjectionRun[] {
  const runs: DocProjectionRun[] = [];
  node.forEach((child) => {
    if (child.isText) {
      const text = child.text ?? "";
      if (!text) return;
      const marks = marksOf(child);
      runs.push({ kind: "text", text, ...(marks ? { marks } : {}) });
      return;
    }
    switch (child.type.name) {
      case "hardBreak": {
        // 分页符与软换行都落在 hardBreak 上，靠 docxPageBreak 属性区分。
        runs.push({ kind: child.attrs.docxPageBreak ? "pageBreak" : "lineBreak" } as DocProjectionRun);
        break;
      }
      case "math": {
        // 打开侧把 display 写成 "block"/"inline"，回算时还原成布尔。
        runs.push({
          kind: "math",
          latex: String(child.attrs.latex ?? ""),
          display: child.attrs.display === "block",
        } as DocProjectionRun);
        break;
      }
      case "image": {
        const src = String(child.attrs.binderMediaSrc ?? child.attrs.src ?? "");
        runs.push({
          kind: "image",
          ...(src ? { src } : {}),
          ...(typeof child.attrs.alt === "string" && child.attrs.alt ? { alt: child.attrs.alt } : {}),
          ...(child.attrs.width ? { width: String(child.attrs.width) } : {}),
          ...(child.attrs.height ? { height: String(child.attrs.height) } : {}),
        } as DocProjectionRun);
        break;
      }
      default:
        throw new UnsupportedEditorBlockError(child.type.name);
    }
  });
  return runs;
}

/** 表格：单元格内的段落复用文本块映射（递归，不含嵌套表格）。 */
function tableToProjection(node: PMNode): DocProjectionBlock {
  const rows: DocProjectionTableRow[] = [];
  const colWidthsPx: Array<number | null> = [];
  node.forEach((row) => {
    const cells: DocProjectionTableCell[] = [];
    row.forEach((cell) => {
      const blocks: DocProjectionBlock[] = [];
      cell.forEach((child) => {
        if (child.type.name !== "paragraph") throw new UnsupportedEditorBlockError(child.type.name);
        blocks.push(textBlockToProjection(child, "paragraph"));
      });
      cells.push({
        isHeader: cell.type.name === "tableHeader",
        colspan: Number(cell.attrs.colspan ?? 1) || 1,
        rowspan: Number(cell.attrs.rowspan ?? 1) || 1,
        ...(typeof cell.attrs.backgroundColor === "string" && cell.attrs.backgroundColor
          ? { shading: String(cell.attrs.backgroundColor).toUpperCase() }
          : {}),
        blocks,
      });
      const widths = Array.isArray(cell.attrs.colwidth) ? (cell.attrs.colwidth as unknown[]) : null;
      if (rows.length === 0) {
        if (widths) {
          for (const width of widths) colWidthsPx.push(typeof width === "number" ? width : null);
        } else {
          for (let offset = 0; offset < (Number(cell.attrs.colspan ?? 1) || 1); offset += 1) {
            colWidthsPx.push(null);
          }
        }
      }
    });
    rows.push({
      cells,
      ...(typeof row.attrs.repeatHeader === "boolean" ? { repeatHeader: row.attrs.repeatHeader } : {}),
    });
  });
  const attrs = node.attrs as Record<string, unknown>;
  return {
    kind: "table",
    protected: false,
    ...(attrs.docxIndex ? { docxIndex: Number(attrs.docxIndex) } : {}),
    ...(attrs.layoutSection ? { layoutSection: String(attrs.layoutSection) } : {}),
    ...(attrs.layoutSectionEnd ? { layoutSectionEnd: true } : {}),
    style: {},
    table: { colWidthsPx, rows },
  };
}

/** 封面：行模型（字段、标签、样式、文本）→ 块载荷；未改动时签名一致，不进入变更集。 */
function coverToProjection(node: PMNode): DocProjectionBlock {
  const attrs = node.attrs as Record<string, unknown>;
  const lines: Array<Record<string, unknown>> = [];
  const fields: Record<string, string> = { title: "", subtitle: "", author: "", date: "" };
  node.forEach((line) => {
    const lineAttrs = line.attrs as Record<string, unknown>;
    const field = typeof lineAttrs.field === "string" ? lineAttrs.field : null;
    const presentation = (lineAttrs.presentation ?? ["p", {}]) as [string, { style?: string }];
    const text = line.textContent;
    if (field && field in fields) fields[field] = text;
    lines.push({
      ...(field ? { field } : {}),
      editable: Boolean(lineAttrs.editable),
      tag: presentation[0] ?? "p",
      style: presentation[1]?.style ?? "",
      text,
      ...(typeof lineAttrs.editable === "boolean" && lineAttrs.editable ? { runs: runsOf(line) } : {}),
    });
  });
  return {
    kind: "coverPage",
    protected: Boolean(attrs.owned) === false,
    ...(attrs.docxIndex ? { docxIndex: Number(attrs.docxIndex) } : {}),
    style: {},
    cover: {
      title: fields.title,
      subtitle: fields.subtitle,
      author: fields.author,
      date: fields.date,
      pageBreak: attrs.breakAfter !== false,
      owned: Boolean(attrs.owned),
      lines: lines as never,
    },
  };
}

/** 目录：原子节点 → 块载荷（条目 JSON 解析回对象数组）。 */
function tocToProjection(node: PMNode): DocProjectionBlock {
  const attrs = node.attrs as Record<string, unknown>;
  let entries: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(String(attrs.entriesJson ?? "[]"));
    if (Array.isArray(parsed)) entries = parsed as Array<Record<string, unknown>>;
  } catch {
    entries = [];
  }
  const maxLevel = Number(attrs.maxLevel ?? 3);
  return {
    kind: "toc",
    protected: false,
    ...(attrs.docxIndex ? { docxIndex: Number(attrs.docxIndex) } : {}),
    style: {},
    toc: {
      title: String(attrs.tocTitle ?? "目录") || "目录",
      maxLevel: Number.isFinite(maxLevel) ? Math.min(6, Math.max(1, maxLevel)) : 3,
      entries,
      refreshable: attrs.canRefresh !== false,
    },
  };
}

function textBlockToProjection(node: PMNode, kind: DocProjectionBlock["kind"]): DocProjectionBlock {
  const attrs = node.attrs as Record<string, unknown>;
  const block: DocProjectionBlock = {
    kind,
    protected: false,
    ...(attrs.docxIndex ? { docxIndex: Number(attrs.docxIndex) } : {}),
    ...(attrs.layoutSection ? { layoutSection: String(attrs.layoutSection) } : {}),
    ...(attrs.layoutSectionEnd ? { layoutSectionEnd: true } : {}),
    // tocBookmarks 在契约里是数组，但 style 的声明是 string|boolean（沿用既有类型）。
    style: styleOf(node) as Record<string, string | boolean>,
    runs: runsOf(node),
  };
  if (kind === "heading") block.headingLevel = Number(attrs.level ?? 1);
  if (kind === "callout") {
    const borderColor = String(attrs.borderColor ?? "");
    const bgColor = String(attrs.bgColor ?? "");
    block.callout = {
      ...(borderColor ? { borderColor } : {}),
      ...(bgColor ? { bgColor } : {}),
    };
  }
  return block;
}

/** 列表项：容器透明，按嵌套深度给出 level。 */
function collectListItems(
  list: PMNode,
  level: number,
  out: DocProjectionBlock[],
): void {
  const kind = list.type.name === "orderedList" ? "ordered" : "bullet";
  const attrs = list.attrs as Record<string, unknown>;
  list.forEach((item) => {
    if (item.type.name !== "listItem") throw new UnsupportedEditorBlockError(item.type.name);
    let block: DocProjectionBlock | null = null;
    item.forEach((child) => {
      if (LIST_TYPES.has(child.type.name)) {
        collectListItems(child, level + 1, out);
        return;
      }
      if (child.type.name === "paragraph") {
        if (!block) {
          block = textBlockToProjection(child, "listItem");
          block.list = {
            kind,
            level,
            ...(typeof attrs.type === "string" && attrs.type ? { type: attrs.type } : {}),
            ...(typeof attrs.start === "number" ? { start: attrs.start } : {}),
          };
          out.push(block);
        }
        return;
      }
      throw new UnsupportedEditorBlockError(child.type.name);
    });
  });
}

/** 编辑器文档 → 投影块序列。遇到未覆盖的块类型抛错，由调用方回退。 */
export function editorDocToBlocks(doc: PMNode): DocProjectionBlock[] {
  const blocks: DocProjectionBlock[] = [];
  doc.forEach((node) => {
    const name = node.type.name;
    if (LIST_TYPES.has(name)) {
      collectListItems(node, 0, blocks);
      return;
    }
    switch (name) {
      case "paragraph":
        blocks.push(textBlockToProjection(node, node.attrs.borderColor || node.attrs.bgColor ? "callout" : "paragraph"));
        return;
      case "heading":
        blocks.push(textBlockToProjection(node, "heading"));
        return;
      case "columnChart":
        blocks.push({kind: "columnChart", blockId: node.attrs.blockId, ...(node.attrs.docxIndex != null && {docxIndex: Number(node.attrs.docxIndex)}), columns: node.attrs.columns, protected: false, style: {}, runs: []});
        return;
      case "shape": {
        const { preset, anchor, x, y, width, height, rotation, fillColor, strokeColor, strokeWidthPx, text, shapeId, flipH, flipV } = node.attrs;
        blocks.push({
          ...(node.attrs.docxIndex != null ? { docxIndex: Number(node.attrs.docxIndex) } : {}),
          kind: "shape", protected: false, style: {}, runs: [],
          shape: { preset, anchor, x, y, width, height, ...(rotation != null && { rotation }),
            ...(fillColor && { fillColor }), ...(strokeColor && { strokeColor }),
            ...(strokeWidthPx != null && { strokeWidthPx }), text, ...(shapeId && { shapeId }),
            ...(flipH && { flipH }), ...(flipV && { flipV }) },
        });
        return;
      }
      case "table":
        blocks.push(tableToProjection(node));
        return;
      case "coverPage":
        blocks.push(coverToProjection(node));
        return;
      case "tocBlock":
        blocks.push(tocToProjection(node));
        return;
      case "blockquote": {
        let inner: PMNode | null = null;
        node.forEach((child) => {
          if (!inner) inner = child;
        });
        if (!inner) throw new UnsupportedEditorBlockError("blockquote(empty)");
        const block = textBlockToProjection(inner, "blockquote");
        block.style = styleOf(inner) as Record<string, string | boolean>;
        blocks.push(block);
        return;
      }
      default: {
        // 来源图表只投影锁定对象的业务字段；会话锚及呈现节点不属于保存载荷。
        if (name === "protectedDocxObject" && node.attrs.docxProtectedKind === "chart"
          && node.attrs.docxIndex != null && node.attrs.editLayout === "locked" && node.attrs.docxProtected === "1" && !node.childCount) {
          blocks.push({
            kind: "protected", protected: true, protectedKind: "chart",
            protectedFallback: node.attrs.fallback, docxIndex: Number(node.attrs.docxIndex),
          });
          return;
        }
        // 未覆盖但需要参与比较的块（表格/封面/目录/受保护对象）：以不透明块占位。
        // 内容未变时不会进入变更集（签名一致）；真被改动时会送到 Rust 并显式拒绝，
        // 保存随即回退整篇 HTML——既不妨碍未涉及它们的编辑，也不会静默写坏。
        const opaqueKind: DocProjectionBlock["kind"] =
          name === "table" ? "table"
            : name === "coverPage" ? "coverPage"
              : name === "tocBlock" ? "toc"
                : "protected";
        const index = node.attrs.docxIndex;
        blocks.push({
          kind: opaqueKind,
          protected: true,
          ...(index ? { docxIndex: Number(index) } : {}),
          style: {},
          // 用不可见前缀标记"这是不透明块的内容指纹"，仅供比较，不参与写回。
          runs: [{ kind: "text", text: `\u0000opaque:${JSON.stringify(node.toJSON())}` }],
        });
        return;
      }
    }
  });
  return blocks;
}

export interface WireBlockChange {
  op: "update" | "delete" | "insert";
  docxIndex?: number;
  afterDocxIndex?: number | null;
  block?: DocProjectionBlock;
}

function blockSignature(block: DocProjectionBlock): string {
  // OOXML 投影还带分节等打开侧元数据。原生图表数据与锁定来源分别按语义比较。
  if (block.kind === "columnChart") return JSON.stringify([block.kind, block.docxIndex, block.columns]);
  if (block.kind === "protected" && block.protected && block.protectedKind === "chart") {
    return JSON.stringify([block.kind, block.docxIndex, block.protectedKind, block.protectedFallback]);
  }
  const { blockId: _ignored, ...rest } = block as DocProjectionBlock & { blockId?: string };
  return JSON.stringify(rest);
}

/**
 * 由"打开时的块基线"与"当前文档回算块"生成线上变更集。
 *
 * 规则：有 docxIndex 的块按索引对齐（签名不同=update，基线有而当前无=delete）；
 * 没有 docxIndex 的块视为新增，锚点为它前一个已存在块的 docxIndex（无则文首）。
 */
export function buildBlockChangeSet(
  baseline: DocProjectionBlock[],
  current: DocProjectionBlock[],
): WireBlockChange[] {
  const changes: WireBlockChange[] = [];
  const baselineByIndex = new Map<number, DocProjectionBlock>();
  for (const block of baseline) {
    if (block.docxIndex !== undefined) baselineByIndex.set(block.docxIndex, block);
  }
  if (baseline.some(block => block.docxIndex == null)) {
    throw new UnsupportedEditorBlockError("保存后来源索引待同步");
  }
  const seen = new Set<number>();
  let anchor: number | null = null;

  for (const block of current) {
    const index = block.docxIndex;
    if (index === undefined) {
      changes.push({ op: "insert", afterDocxIndex: anchor, block });
      continue;
    }
    if (anchor !== null && index <= anchor) throw new UnsupportedEditorBlockError("来源块顺序已改变");
    seen.add(index);
    const before = baselineByIndex.get(index);
    if (!before) {
      // 已存在但基线里没有该索引：按新增处理（锚点为前一个块）。
      changes.push({ op: "insert", afterDocxIndex: anchor, block });
    } else if (blockSignature(before) !== blockSignature(block)) {
      changes.push({ op: "update", docxIndex: index, block });
    }
    anchor = index;
  }
  for (const index of baselineByIndex.keys()) {
    if (!seen.has(index)) changes.push({ op: "delete", docxIndex: index });
  }
  return changes;
}
