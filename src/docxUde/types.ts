import type { JSONContent } from "@tiptap/core";
import type { Mark, Schema } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-145, BR-CORE-STATE-001-DATA-ED-ED-EDIT-145
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-CORE-STATE-001
 * boundary: in=UdeOperationSpecAndSelectors | out=TypedUdeTransactionAndDiagnosticContracts | does_not=mutate_state_or_access_dom
 */

export const INLINE_ATOM_SENTINEL = "\uFFFC";

export type UdeErrorCode =
  | "STALE_DOCUMENT"
  | "BLOCK_NOT_FOUND"
  | "BLOCK_NOT_TEXTBLOCK"
  | "PROTECTED_BLOCK"
  | "OFFSET_OUT_OF_RANGE"
  | "EXPECTED_TEXT_MISMATCH"
  | "QUOTE_NOT_FOUND"
  | "QUOTE_AMBIGUOUS"
  | "REGEX_INVALID"
  | "REGEX_NOT_FOUND"
  | "REGEX_AMBIGUOUS"
  | "RUN_INDEX_OUT_OF_RANGE"
  | "OVERLAPPING_SPANS"
  | "PROTECTED_INLINE_ATOM"
  | "MERGE_NOT_ADJACENT"
  | "TABLE_NOT_FOUND"
  | "TABLE_CELL_OUT_OF_RANGE"
  | "UNSUPPORTED_CONVERSION"
  | "DOMAIN_TARGET_NOT_FOUND"
  | "INVALID_OPERATION";

export interface UdeCandidateMatch {
  occurrence: number;
  start: number;
  end: number;
  matchedText: string;
  context: string;
}

export interface UdeDiagnosticError {
  code: UdeErrorCode;
  message: string;
  targetId?: string;
  reason: string;
  validRange?: string;
  availableValues?: string[];
  didYouMean?: string;
  currentRevision?: number;
  currentContentHash?: string;
  candidates?: UdeCandidateMatch[];
}

export interface InlineAtomEntry {
  /** 块内逻辑字符偏移（对应 `logicalText` 中的 `\uFFFC` 位置）。 */
  offset: number;
  /** 对应 ProseMirror 文档中的绝对位置。 */
  pmPos: number;
  /** 对应 ProseMirror 节点的 `nodeSize`。 */
  nodeSize: number;
  /** 节点类型名（如 `image` / `noteRef` / `ruby` / `math` / `hardBreak`）。 */
  kind: string;
  /** 稳定实体 ID（图片为 `binderImageId`，注脚为 `kind:id`，其他为 `blockId` 或 `null`）。 */
  id: string | null;
  /** 人类/代理可读摘要标签。 */
  label: string;
  /** 是否允许被普通文本替换自动移除（`hardBreak` 为 true，业务原子如 `image`/`noteRef`/`ruby`/`math` 为 false）。 */
  autoRemovable: boolean;
}

export interface InlineRunInfo {
  runIndex: number;
  start: number;
  end: number;
  text: string;
  marks: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

export interface CharIndexMap {
  blockId: string;
  blockPos: number;
  contentStartPos: number;
  logicalText: string;
  logicalLength: number;
  atoms: InlineAtomEntry[];
  runs: InlineRunInfo[];
  logicalOffsetToPmPos: (offset: number) => number;
  pmPosToLogicalOffset: (pmPos: number) => number;
  marksAtOffset: (offset: number) => readonly Mark[];
  atomsInRange: (start: number, end: number) => InlineAtomEntry[];
}

/** 4 种确定性字符跨度锚定器。 */
export type SpanSelector =
  | {
      mode: "offset";
      start: number;
      end: number;
      expectedText?: string;
    }
  | {
      mode: "quote";
      exact: string;
      prefix?: string;
      suffix?: string;
      /** 1-based 命中序号；省略时若命中多处将返回 `QUOTE_AMBIGUOUS` 及全部候选。 */
      occurrence?: number;
    }
  | {
      mode: "regex";
      pattern: string;
      flags?: string;
      captureGroup?: number;
      /** 1-based 命中序号；省略时若命中多处将返回 `REGEX_AMBIGUOUS` 及全部候选。 */
      occurrence?: number;
    }
  | {
      mode: "run";
      runIndex: number;
    };

/** 精确插入点定位器。 */
export type InsertPosition =
  | {
      mode: "offset";
      offset: number;
    }
  | {
      mode: "quote";
      exact: string;
      edge: "before" | "after";
      prefix?: string;
      suffix?: string;
      occurrence?: number;
    };

/** 三态字符样式 Patch：`非 null 值 = 设置`，`null = 显式清除`，`undefined = 保持不动`。 */
export interface SpanFormatPatch {
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  underlineStyle?: string | null;
  strike?: boolean | null;
  subscript?: boolean | null;
  superscript?: boolean | null;
  /** 便捷别名：`"sub"` → subscript，`"super"` → superscript，`null` → 清除上下标。 */
  script?: "sub" | "super" | null;
  code?: boolean | null;
  link?: string | null;
  highlight?: string | null;
  color?: string | null;
  fontSize?: string | null;
  /** 便捷别名：字号（pt 数值或字符串，如 `14` → `"14pt"`，`null` → 清除字号）。 */
  fontSizePt?: number | string | null;
  fontFamily?: string | null;
  letterSpacing?: string | null;
  emphasisMark?: boolean | null;
}

export interface InlineRunSpec {
  text: string;
  format?: SpanFormatPatch;
}

export type InlineAtomInsertSpec =
  | { kind: "hardBreak" }
  | { kind: "noteRef"; noteKind: "footnote" | "endnote"; id: string; label?: string }
  | { kind: "ruby"; base: string; rt: string }
  | { kind: "math"; latex: string; display?: boolean }
  | { kind: "image"; src: string; alt?: string; width?: string; height?: string; binderImageId?: string };

export type UdeSpanOperation =
  | {
      op: "span.replace";
      blockId: string;
      selector: SpanSelector;
      replacement: string | InlineRunSpec[];
      markPolicy?: "inherit_start" | "inherit_dominant" | "explicit";
      allowAtomRemoval?: string[];
    }
  | {
      op: "span.insert";
      blockId: string;
      position: InsertPosition;
      content: string | InlineRunSpec[] | InlineAtomInsertSpec;
      markPolicy?: "inherit_left" | "inherit_right" | "explicit";
    }
  | {
      op: "span.delete";
      blockId: string;
      selector: SpanSelector;
      allowAtomRemoval?: string[];
    }
  | {
      op: "span.format";
      blockId: string;
      selector: SpanSelector;
      format: SpanFormatPatch;
    }
  | {
      op: "span.annotate";
      blockId: string;
      selector: SpanSelector;
      action: "add_comment" | "remove_comment";
      commentId: string;
    }
  | {
      op: "span.split_block";
      blockId: string;
      position: InsertPosition;
      newBlockId?: string;
    }
  | {
      op: "block.merge";
      targetBlockId: string;
      sourceBlockId: string;
    };

/** 三态段落样式 Patch：`非 null 值 = 设置`，`null = 显式清除自有覆盖（恢复样式表继承）`，`undefined = 保持不动`。 */
export interface ParagraphStylePatch {
  ooxmlStyleId?: string | null;
  docxStyleId?: string | null;
  textAlign?: "left" | "center" | "right" | "justify" | null;
  textAlignLast?: "left" | "center" | "right" | "justify" | null;
  lineHeight?: string | number | null;
  marginTop?: string | null;
  marginBottom?: string | null;
  marginLeft?: string | null;
  marginRight?: string | null;
  textIndent?: string | null;
  backgroundColor?: string | null;
  borderBottom?: string | null;
  keepNext?: boolean | null;
  keepLines?: boolean | null;
  widowControl?: boolean | null;
  pageBreakBefore?: "before" | null;
  ooxmlNumId?: string | null;
  ooxmlIlvl?: number | null;
  ooxmlTabs?: unknown[] | null;
}

/** 块级插入规格（覆盖全内容模型：标准块、列表、Callout、分页符、表格、封面、目录、图表、形状、公式、独立图片）。 */
export type BlockInsertSpec =
  | {
      nodeType: "paragraph" | "heading" | "codeBlock";
      level?: 1 | 2 | 3 | 4 | 5 | 6;
      language?: string;
      content?: string | InlineRunSpec[];
      style?: ParagraphStylePatch;
      blockId?: string;
    }
  | {
      nodeType: "blockquote" | "callout";
      variant?: string;
      title?: string;
      paragraphs: Array<string | InlineRunSpec[]>;
      blockId?: string;
    }
  | {
      nodeType: "bulletList" | "orderedList" | "taskList";
      items: Array<{ content: string | InlineRunSpec[]; checked?: boolean }>;
      blockId?: string;
    }
  | {
      nodeType: "horizontalRule";
      isPageBreak?: boolean;
      blockId?: string;
    }
  | {
      nodeType: "table";
      rows: Array<Array<string | InlineRunSpec[]>>;
      hasHeaderRow?: boolean;
      borderStyle?: "grid" | "horizontal" | "none" | null;
      ooxmlTblStyleId?: string | null;
      colWidthsTwips?: number[] | null;
      blockId?: string;
      tableId?: string;
    }
  | {
      nodeType: "tocBlock";
      title?: string;
      maxLevel?: number;
      blockId?: string;
    }
  | {
      nodeType: "columnChart";
      title?: string;
      chartType?: string;
      categories?: string[];
      series?: Array<{ name: string; color?: string; values: number[] }>;
      columns?: Array<{ label: string; value: number }>;
      blockId?: string;
    }
  | {
      nodeType: "shape";
      attrs?: Record<string, unknown>;
      shapeKind?: string;
      text?: string;
      fillColor?: string;
      strokeColor?: string;
      textColor?: string;
      width?: number | string;
      height?: number | string;
      blockId?: string;
    }
  | {
      nodeType: "coverPage";
      attrs?: Record<string, unknown>;
      title?: string | InlineRunSpec[];
      subtitle?: string | InlineRunSpec[];
      author?: string | InlineRunSpec[];
      date?: string | InlineRunSpec[];
      accentColor?: string;
      coverStyle?: "classic" | "accent" | "academic" | "minimal" | "darkblock";
      coverAlign?: "auto" | "left" | "center" | "right";
      breakAfter?: boolean;
      titleColor?: string;
      titleFormat?: SpanFormatPatch;
      blockId?: string;
    }
  | {
      nodeType: "mathBlock";
      latex: string;
      blockId?: string;
    }
  | {
      nodeType: "imageBlock";
      src: string;
      alt?: string;
      width?: string;
      height?: string;
      textAlign?: "left" | "center" | "right";
      ooxmlWrap?: "square-left" | "square-right" | "topBottom" | "behind" | "front" | null;
      blockId?: string;
      binderImageId?: string;
    }
  | {
      nodeType: "visualBlock";
      kind: UdeVisualKind;
      spec: string | UdeFunctionPlotInputSpec;
      alt?: string;
      width?: number | string;
      textAlign?: "left" | "center" | "right";
      blockId?: string;
      binderImageId?: string;
      /** 由前端离屏渲染桥自动注入，调用方无需手填。 */
      _renderedSrc?: string;
      _renderedWidth?: number;
      _renderedHeight?: number;
      _fnPlotSpecJson?: string;
    };

/** 编辑器内置离屏视觉渲染引擎类型：五线谱（ABC）、函数图像（坐标系曲线）、Mermaid 图示、安全 SVG。 */
export type UdeVisualKind = "abc" | "functionPlot" | "mermaid" | "svg" | "geoMap";

export interface UdeFunctionPlotInputSpec {
  /** 函数解析式（多条曲线用换行分隔，如 "x^2 - 2*x - 3\n2*x - 2"）。 */
  expressions: string;
  xMin?: number | string;
  xMax?: number | string;
  yMin?: number | string;
  yMax?: number | string;
  strokeColor?: string;
  strokeWidth?: number;
  showGrid?: boolean;
  showLegend?: boolean;
  equalAspect?: boolean;
  title?: string;
}

export type BlockConvertTarget =
  | { nodeType: "paragraph" }
  | { nodeType: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { nodeType: "codeBlock"; language?: string }
  | { nodeType: "blockquote" }
  | { nodeType: "callout"; variant?: string }
  | { nodeType: "bulletList" }
  | { nodeType: "orderedList" }
  | { nodeType: "taskList"; checked?: boolean };

export interface TableCellStylePatch {
  backgroundColor?: string | null;
  ooxmlVAlign?: "top" | "center" | "bottom" | null;
  /** Agent 兼容别名（自动归一化 middle -> center 并写入 ooxmlVAlign）。 */
  vAlign?: "top" | "center" | "middle" | "bottom" | null;
  verticalAlign?: "top" | "center" | "middle" | "bottom" | null;
  ooxmlBorders?: Record<string, unknown> | null;
  ooxmlTextDirection?: "tbRl" | "btLr" | null;
  colwidth?: number[] | null;
}

export interface TableFormatPatch {
  ooxmlTblStyleId?: string | null;
  borderStyle?: "grid" | "horizontal" | "none" | null;
  ooxmlBorders?: Record<string, unknown> | null;
  ooxmlColWidthsTwips?: number[] | null;
}

export type UdeBlockAndObjectOperation =
  | {
      op: "block.replace";
      blockId: string;
      content: string | InlineRunSpec[];
      /** 默认 true：自动继承原块全部段落样式/OOXML 锚点及主导字符样式。 */
      inheritFormatting?: boolean;
      allowAtomRemoval?: string[];
    }
  | {
      op: "block.insert";
      position: "before" | "after" | "append" | "prepend";
      anchorBlockId?: string;
      spec: BlockInsertSpec;
      /** 默认 true：紧邻段落插入时自动继承相邻段落的可视排版属性（不复制 docxIndex/blockId）。 */
      inheritSiblingStyle?: boolean;
    }
  | {
      op: "block.delete";
      blockId: string;
      allowProtected?: boolean;
    }
  | {
      op: "block.convert";
      blockId: string;
      target: BlockConvertTarget;
    }
  | {
      op: "block.format";
      blockId: string;
      style: ParagraphStylePatch;
    }
  | {
      op: "block.move";
      blockId: string;
      anchorBlockId: string;
      position: "before" | "after";
    }
  | {
      op: "table.set_cell";
      tableId: string;
      row: number;
      col: number;
      /** 支持纯文本、富文本 Run 列表或多段富文本（超越旧纯文本限制）。 */
      content?: string | InlineRunSpec[] | Array<string | InlineRunSpec[]>;
      cellStyle?: TableCellStylePatch;
      paragraphStyle?: ParagraphStylePatch;
    }
  | {
      op: "table.insert_row";
      tableId: string;
      at: number;
      cells?: Array<string | InlineRunSpec[]>;
      isHeader?: boolean;
    }
  | {
      op: "table.delete_row";
      tableId: string;
      row: number;
    }
  | {
      op: "table.insert_column";
      tableId: string;
      at: number;
      cells?: Array<string | InlineRunSpec[]>;
    }
  | {
      op: "table.delete_column";
      tableId: string;
      col: number;
    }
  | {
      op: "table.set_header_row";
      tableId: string;
      row: number;
      repeatHeader: boolean;
    }
  | {
      op: "table.format";
      tableId: string;
      format: TableFormatPatch;
    }
  | {
      op: "object.insert_visual";
      position: "before" | "after" | "append" | "prepend";
      anchorBlockId?: string;
      kind: UdeVisualKind;
      /**
       * - kind="abc"：标准 ABC 记谱法文本（含 X:/T:/M:/L:/K: 头与音符行）；
       * - kind="functionPlot"：函数表达式字符串（如 "x^2 - 2*x - 3"）或完整 UdeFunctionPlotInputSpec 对象；
       * - kind="mermaid"：Mermaid 图源码（flowchart / sequenceDiagram / gantt / stateDiagram 等）；
       * - kind="svg"：不含 script/外部外链的安全 <svg ...>...</svg> 源码。
       */
      spec: string | UdeFunctionPlotInputSpec;
      alt?: string;
      width?: number | string;
      textAlign?: "left" | "center" | "right";
      blockId?: string;
      binderImageId?: string;
      /** 由前端离屏渲染桥自动注入，调用方无需手填。 */
      _renderedSrc?: string;
      _renderedWidth?: number;
      _renderedHeight?: number;
      _fnPlotSpecJson?: string;
    }
  | {
      op: "object.update";
      /** 目标 `blockId` 或图片 `binderImageId`。 */
      targetId: string;
      attrs: Record<string, unknown>;
    }
  | {
      op: "protected.edit_slot";
      blockId: string;
      lines: string[];
    };

// --- Stage 4: 8 大非内容模块（D1–D8）一等基础能力类型定义 ---

export type OoxmlTextDirection = "lrTb" | "tbRl" | "tbRlV" | "btLr";

/** D1: 分节与页面版式域 */
export interface UdeSectionSpec {
  sectionIndex: number;
  breakType: "nextPage" | "continuous" | "evenPage" | "oddPage";
  paperSize: "A4" | "A3" | "A5" | "B5" | "Letter" | "Legal" | "Custom";
  widthTwips: number;
  heightTwips: number;
  orientation: "portrait" | "landscape";
  marginsTwips: { top: number; right: number; bottom: number; left: number; header?: number; footer?: number; gutter?: number };
  columns: number;
  columnSpacingTwips?: number;
  columnSeparator?: boolean;
  textDirection: OoxmlTextDirection;
  pageBorders?: Record<string, unknown> | null;
  lineNumbers?: { countBy?: number; start?: number; restart?: "newPage" | "newSection" | "continuous" } | null;
  pageNumberStart?: number | null;
  pageNumberFormat?: "decimal" | "lowerRoman" | "upperRoman" | "chineseCounting" | null;
  differentFirstPage?: boolean;
  differentOddEven?: boolean;
}

/** D2: 页眉与页脚域（正文为完整 Mini-PM JSONContent，支持全部块级与字符级算子） */
export type HeaderFooterSlotKind = "default" | "first" | "even";

export interface UdeHeaderFooterPart {
  uri: string; // e.g. "header:0:default" | "footer:0:first"
  kind: "header" | "footer";
  sectionIndex: number;
  slot: HeaderFooterSlotKind;
  linkToPrevious: boolean;
  borderRule?: "bottom" | "top" | null;
  doc: JSONContent;
}

/** D3: 样式表与主题域 */
export interface UdeStyleDefinition {
  styleId: string;
  name: string;
  kind: "paragraph" | "character" | "table" | "numbering";
  basedOn?: string | null;
  nextStyleId?: string | null;
  paragraph?: Record<string, unknown>;
  run?: Record<string, unknown>;
}

export interface UdeThemeState {
  colorScheme: Record<string, string>;
  majorFont?: string;
  minorFont?: string;
  eastAsiaFont?: string;
}

/** D4: 编号与多级列表域 */
export interface UdeNumberingLevelSpec {
  ilvl: number;
  format: "decimal" | "lowerLetter" | "upperLetter" | "lowerRoman" | "upperRoman" | "chineseCounting" | "bullet";
  text: string; // e.g. "%1.%2." or "第%1条"
  start: number;
  indentLeftTwips?: number;
  hangingTwips?: number;
  linkedStyleId?: string | null;
}

export interface UdeNumberingDefinition {
  numId: string;
  name?: string;
  levels: UdeNumberingLevelSpec[];
}

/** D5: 脚注、尾注与书签交叉引用域（注释体为完整 Mini-PM JSONContent） */
export interface UdeNoteEntry {
  id: string;
  kind: "footnote" | "endnote";
  doc: JSONContent;
}

export interface UdeNoteConfig {
  numberFormat: "decimal" | "lowerRoman" | "upperRoman" | "lowerLetter" | "chineseCounting" | "chicago";
  position: "pageBottom" | "beneathText" | "sectEnd" | "docEnd" | "sectionEnd" | "documentEnd";
  restartRule: "continuous" | "eachSect" | "eachPage";
  startNumber: number;
}

export interface UdeBookmarkEntry {
  name: string;
  blockId: string;
  startOffset?: number;
  endOffset?: number;
}

/** D6: 批注与修订协作域 */
export interface UdeCommentReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface UdeCommentThread {
  id: string;
  author: string;
  text: string;
  quote: string;
  blockId: string | null;
  resolved: boolean;
  createdAt: string;
  replies: UdeCommentReply[];
}

export interface UdeRevisionEntry {
  id: string;
  kind: "ins" | "del" | "format";
  author: string;
  blockId: string;
  text: string;
  status: "pending" | "accepted" | "rejected";
  createdAt?: string;
}

/** D7: 水印与文档级装饰 */
export interface UdeWatermarkSpec {
  sectionIndex: number;
  text: string;
  fontFamily?: string;
  fontSizePt?: number;
  color?: string;
  opacity?: number;
  rotationDeg?: number;
  diagonal?: boolean;
}

/** D8: 文档属性、保护与媒体资产 */
export interface UdeDocumentMeta {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string[];
  description?: string;
  custom: Record<string, string>;
}

export interface UdeMediaAssetEntry {
  assetId: string;
  mimeType: string;
  byteLength: number;
  label?: string;
}

/** 8 大非内容域统一状态容器（全部纳入 `contentHash` 与原子回滚快照）。 */
export interface UdeSideState {
  sections: UdeSectionSpec[];
  headersFooters: Record<string, UdeHeaderFooterPart>;
  styles: Record<string, UdeStyleDefinition>;
  theme: UdeThemeState;
  numbering: Record<string, UdeNumberingDefinition>;
  notes: {
    footnotes: Record<string, UdeNoteEntry>;
    endnotes: Record<string, UdeNoteEntry>;
    footnoteConfig: UdeNoteConfig;
    endnoteConfig: UdeNoteConfig;
    bookmarks: Record<string, UdeBookmarkEntry>;
  };
  review: {
    comments: Record<string, UdeCommentThread>;
    revisions: Record<string, UdeRevisionEntry>;
  };
  watermarks: Record<number, UdeWatermarkSpec>;
  meta: UdeDocumentMeta;
  assets: Record<string, UdeMediaAssetEntry>;
}

export type UdeBodyOperation = UdeSpanOperation | UdeBlockAndObjectOperation;

/** Stage 4: 8 大非内容域原子算子（可与正文算子混排在同一次复合事务中原子提交/回滚）。 */
export type UdeSideDomainOperation =
  // D1: Sections & Page Layout
  | { op: "section.update"; sectionIndex: number; patch: Partial<Omit<UdeSectionSpec, "sectionIndex">> }
  | { op: "section.insert"; atIndex: number; spec?: Partial<Omit<UdeSectionSpec, "sectionIndex">>; afterBlockId?: string }
  | { op: "section.delete"; sectionIndex: number }
  // D2: Headers & Footers (Mini-PM!)
  | {
      op: "headerFooter.set";
      kind: "header" | "footer";
      sectionIndex: number;
      slot: HeaderFooterSlotKind;
      paragraphs?: Array<string | InlineRunSpec[]>;
      linkToPrevious?: boolean;
      borderRule?: "bottom" | "top" | null;
    }
  | {
      op: "headerFooter.mutate";
      kind: "header" | "footer";
      sectionIndex: number;
      slot: HeaderFooterSlotKind;
      operations: readonly UdeBodyOperation[];
    }
  // D3: Styles & Theme
  | { op: "style.upsert"; styleId: string; definition: Partial<Omit<UdeStyleDefinition, "styleId">> }
  | { op: "style.delete"; styleId: string }
  | { op: "theme.update"; patch: Partial<UdeThemeState> }
  // D4: Numbering & Multi-level Lists
  | { op: "numbering.upsert"; numId: string; definition: Omit<UdeNumberingDefinition, "numId"> }
  | { op: "numbering.delete"; numId: string }
  // D5: Footnotes, Endnotes & Bookmarks (Linked body + Mini-PM note body!)
  | {
      op: "note.insert";
      kind: "footnote" | "endnote";
      noteId?: string;
      text: string | InlineRunSpec[];
      anchorBlockId?: string;
      position?: InsertPosition;
    }
  | {
      op: "note.mutate";
      kind: "footnote" | "endnote";
      noteId: string;
      operations: readonly UdeBodyOperation[];
    }
  | { op: "note.delete"; kind: "footnote" | "endnote"; noteId: string }
  | { op: "note.update_config"; kind: "footnote" | "endnote"; patch: Partial<UdeNoteConfig> }
  | { op: "bookmark.upsert"; name: string; blockId: string; startOffset?: number; endOffset?: number }
  | { op: "bookmark.delete"; name: string }
  // D6: Comments & Track Changes
  | {
      op: "comment.create";
      commentId?: string;
      author: string;
      text: string;
      anchorBlockId?: string;
      selector?: SpanSelector;
      quote?: string;
    }
  | { op: "comment.reply"; commentId: string; author: string; text: string; replyId?: string }
  | { op: "comment.resolve"; commentId: string; resolved: boolean }
  | { op: "comment.delete"; commentId: string }
  | { op: "revision.decide"; revisionId: string | "all"; decision: "accept" | "reject" }
  // D7: Watermarks & TOC Refresh
  | { op: "watermark.set"; sectionIndex: number; spec: Omit<UdeWatermarkSpec, "sectionIndex"> }
  | { op: "watermark.clear"; sectionIndex: number }
  | { op: "toc.refresh"; blockId: string; maxLevel?: number }
  // D8: Metadata & Media Asset GC
  | { op: "meta.update"; core?: Partial<Omit<UdeDocumentMeta, "custom">>; custom?: Record<string, string | null> }
  | { op: "asset.register"; asset: UdeMediaAssetEntry }
  | { op: "asset.gc" };

export type UdeOperation = UdeBodyOperation | UdeSideDomainOperation;

export type UdeCommitMode = "apply" | "stage" | "dry_run";

export interface UdeTransactionRequest {
  expectedRevision?: number;
  expectedContentHash?: string;
  commitMode?: UdeCommitMode;
  operations: readonly UdeOperation[];
}

export interface UdeDiffHighlight {
  blockId: string;
  op: UdeOperation["op"];
  logicalRange?: [number, number];
  beforeText: string;
  afterText: string;
}

export interface DocxUniversalState {
  readonly schema: Schema;
  readonly editorState: EditorState;
  readonly docRevision: number;
  readonly contentHash: string;
  /** 同 docRevision 下经活跃编辑器插件默认属性归一化后与 `contentHash` 逻辑等价的暂存哈希集合。 */
  readonly equivalentContentHashes?: readonly string[];
  /** 8 大非内容域统一状态容器（D1–D8 一等公民）。 */
  readonly sideState: UdeSideState;
}

export interface UdeInverseSnapshot {
  doc: JSONContent;
  sideState: UdeSideState;
}

export interface UdeOpDiagnostic {
  level: "warning" | "error";
  code: string;
  op: string;
  targetId?: string;
  rejectedFields?: string[];
  message: string;
  suggestion?: string;
}

export type UdeCommitResult =
  | {
      ok: true;
      commitMode: UdeCommitMode;
      prevRevision: number;
      nextRevision: number;
      contentHash: string;
      nextState: DocxUniversalState;
      affectedBlockIds: string[];
      affectedDomains: string[];
      highlights: UdeDiffHighlight[];
      /** 操作级结构化诊断（未识别/未生效字段告警，严禁静默吞字段）。 */
      diagnostics?: UdeOpDiagnostic[];
      /** 完整事务前文档 + 非内容域快照，保证任意复合事务可 100% 精确无损回滚。 */
      inverseSnapshot: UdeInverseSnapshot;
    }
  | {
      ok: false;
      error: UdeDiagnosticError;
      diagnostics?: UdeOpDiagnostic[];
    };
