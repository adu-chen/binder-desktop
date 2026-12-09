import { useEffect, useMemo, useRef } from "react";
import { Extension, Node, mergeAttributes, type Editor as TipTapEditor, type JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import TextAlign from "@tiptap/extension-text-align";
import { FontSize } from "./extensions/FontSize";
import type { HeaderFooterContent, PageObjectParagraph, PageObjectRun } from "../../documentLayout/semantics";
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-317, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-317
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-DOC-DATA-002
 * boundary: in=HeaderFooterPartAndRichParagraphEdits | out=UpdatedHeaderFooterParagraphsAndPageNumberField | does_not=write_disk_directly
 */
export type HeaderFooterKind = "header" | "footer";
export type HfFieldKind = "page" | "totalPages" | "date";

const FIELD_TOKEN_SPLIT_RE = /(\{(?:PAGE|NUMPAGES|DATE)\})/g;

export const HF_FONT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "默认字体" },
  { value: "SimSun, 宋体, serif", label: "宋体" },
  { value: "SimHei, 黑体, sans-serif", label: "黑体" },
  { value: "Microsoft YaHei, 微软雅黑, sans-serif", label: "微软雅黑" },
  { value: "KaiTi, 楷体, serif", label: "楷体" },
  { value: "FangSong, 仿宋, serif", label: "仿宋" },
  { value: "Arial, Helvetica, sans-serif", label: "Arial" },
  { value: "Times New Roman, serif", label: "Times New Roman" },
  { value: "Georgia, serif", label: "Georgia" },
];

export const HF_FONT_SIZE_OPTIONS = ["8pt", "9pt", "10pt", "10.5pt", "11pt", "12pt", "14pt", "16pt"] as const;

function createHfFieldExtension(preview: { pageLabel: string; totalPages: number; dateLabel: string }) {
  return Node.create({
    name: "hfField",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    marks: "_",

    addAttributes() {
      return {
        field: {
          default: "page",
          parseHTML: (el) => (el as HTMLElement).getAttribute("data-hf-field") ?? "page",
          renderHTML: (attrs) => ({ "data-hf-field": String(attrs.field ?? "page") }),
        },
      };
    },

    parseHTML() {
      return [{ tag: "span[data-hf-field]" }];
    },

    renderHTML({ node, HTMLAttributes }) {
      const field = String(node.attrs.field ?? "page") as HfFieldKind;
      const display =
        field === "page"
          ? preview.pageLabel
          : field === "totalPages"
            ? String(preview.totalPages)
            : preview.dateLabel;
      const title =
        field === "page" ? "动态页码域（选中可独立设置字体/字号/颜色）"
          : field === "totalPages" ? "动态总页数域（选中可独立设置字体/字号/颜色）"
            : "动态日期域";
      return [
        "span",
        mergeAttributes(HTMLAttributes, {
          class: "ed-hf-field-chip",
          contenteditable: "false",
          title,
        }),
        display,
      ];
    },
  });
}

const HfTabNode = Node.create({
  name: "hfTab",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  parseHTML() {
    return [{ tag: "span[data-hf-tab]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-hf-tab": "1",
        class: "ed-hf-tab-spacer",
        contenteditable: "false",
        title: "制表位分栏（Tab）",
      }),
      "\u200B",
    ];
  },
});

function createHfKeymapExtension(onClose: () => void) {
  return Extension.create({
    name: "hfKeymap",
    addKeyboardShortcuts() {
      return {
        Tab: () => this.editor.commands.insertContent({ type: "hfTab" }),
        Escape: () => {
          onClose();
          return true;
        },
      };
    },
  });
}

function marksFromRun(run: PageObjectRun, fallback?: { bold?: boolean; italic?: boolean; colorHex?: string | null }): NonNullable<JSONContent["marks"]> {
  const marks: NonNullable<JSONContent["marks"]> = [];
  if (run.bold || fallback?.bold) marks.push({ type: "bold" });
  if (run.italic || fallback?.italic) marks.push({ type: "italic" });
  if (run.underline) marks.push({ type: "underline" });
  const textStyleAttrs: Record<string, string> = {};
  if (run.fontFamily) textStyleAttrs.fontFamily = run.fontFamily;
  if (run.fontSizePt && Number.isFinite(run.fontSizePt)) textStyleAttrs.fontSize = `${run.fontSizePt}pt`;
  const color = run.colorHex ?? fallback?.colorHex;
  if (color) textStyleAttrs.color = color.startsWith("#") ? color : `#${color}`;
  if (Object.keys(textStyleAttrs).length > 0) {
    marks.push({ type: "textStyle", attrs: textStyleAttrs });
  }
  return marks;
}

/** 将 HeaderFooterContent 转为 TipTap 子编辑器文档（无损保留多段落、逐 Run 样式、域节点与 Tab 分栏）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-374
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HeaderFooterPart | out=TipTapDocument | does_not=own_decision
 */
export function headerFooterPartToTipTapDoc(part: HeaderFooterContent | null): JSONContent {
  if (!part) {
    return { type: "doc", content: [{ type: "paragraph", attrs: { textAlign: "left" } }] };
  }
  const fallbackStyle = { bold: part.bold, italic: part.italic, colorHex: part.colorHex };

  if (part.paragraphs && part.paragraphs.length > 0) {
    return {
      type: "doc",
      content: part.paragraphs.map((para) => {
        const align = para.align === "center" || para.align === "right" ? para.align : (part.align ?? "left");
        const nodes: JSONContent[] = [];
        for (const run of para.runs) {
          if (run.tab) {
            nodes.push({ type: "hfTab" });
            continue;
          }
          const marks = marksFromRun(run, fallbackStyle);
          if (run.field === "page" || run.field === "totalPages" || run.field === "date") {
            nodes.push({
              type: "hfField",
              attrs: { field: run.field },
              ...(marks.length ? { marks } : {}),
            });
            continue;
          }
          if (run.text) {
            const parts = run.text.split(FIELD_TOKEN_SPLIT_RE).filter(Boolean);
            for (const seg of parts) {
              if (seg === "{PAGE}" || seg === "{NUMPAGES}" || seg === "{DATE}") {
                const field: HfFieldKind = seg === "{PAGE}" ? "page" : seg === "{NUMPAGES}" ? "totalPages" : "date";
                nodes.push({
                  type: "hfField",
                  attrs: { field },
                  ...(marks.length ? { marks } : {}),
                });
              } else {
                nodes.push({
                  type: "text",
                  text: seg,
                  ...(marks.length ? { marks } : {}),
                });
              }
            }
          }
        }
        return {
          type: "paragraph",
          attrs: { textAlign: align },
          ...(nodes.length ? { content: nodes } : {}),
        };
      }),
    };
  }

  // 兼容仅含纯文本/模板字符串的旧模型
  const rawText = part.text ?? "";
  const hasPageToken = /\{PAGE\}/.test(rawText);
  const fullText =
    part.pageNumber && !hasPageToken
      ? (rawText ? `${rawText} {PAGE}` : "{PAGE}")
      : rawText;
  const lines = fullText.replace(/\r\n/g, "\n").split("\n");
  const align = part.align ?? "center";
  const baseMarks = marksFromRun({ text: "", bold: false, italic: false }, fallbackStyle);

  return {
    type: "doc",
    content: lines.map((line) => {
      const nodes: JSONContent[] = [];
      for (const seg of line.split(FIELD_TOKEN_SPLIT_RE).filter(Boolean)) {
        if (seg === "{PAGE}" || seg === "{NUMPAGES}" || seg === "{DATE}") {
          const field: HfFieldKind = seg === "{PAGE}" ? "page" : seg === "{NUMPAGES}" ? "totalPages" : "date";
          nodes.push({
            type: "hfField",
            attrs: { field },
            ...(baseMarks.length ? { marks: baseMarks } : {}),
          });
        } else {
          nodes.push({
            type: "text",
            text: seg,
            ...(baseMarks.length ? { marks: baseMarks } : {}),
          });
        }
      }
      return {
        type: "paragraph",
        attrs: { textAlign: align },
        ...(nodes.length ? { content: nodes } : {}),
      };
    }),
  };
}

function parsePtNumber(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = /([\d.]+)\s*pt/i.exec(raw);
  if (m) {
    const n = Number.parseFloat(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const px = /([\d.]+)\s*px/i.exec(raw);
  if (px) {
    const n = Number.parseFloat(px[1]) * 0.75;
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(1)) : null;
  }
  return null;
}

function runStyleFromMarks(marks?: JSONContent["marks"]): Pick<PageObjectRun, "bold" | "italic" | "underline" | "fontFamily" | "fontSizePt" | "colorHex"> {
  let bold = false;
  let italic = false;
  let underline = false;
  let fontFamily: string | null = null;
  let fontSizePt: number | null = null;
  let colorHex: string | null = null;
  for (const mark of marks ?? []) {
    if (mark.type === "bold") bold = true;
    else if (mark.type === "italic") italic = true;
    else if (mark.type === "underline") underline = true;
    else if (mark.type === "textStyle" && mark.attrs) {
      if (typeof mark.attrs.fontFamily === "string" && mark.attrs.fontFamily.trim()) {
        fontFamily = mark.attrs.fontFamily.trim();
      }
      const pt = parsePtNumber(mark.attrs.fontSize);
      if (pt !== null) fontSizePt = pt;
      if (typeof mark.attrs.color === "string" && mark.attrs.color.trim()) {
        colorHex = mark.attrs.color.trim();
      }
    }
  }
  return {
    bold,
    italic,
    ...(underline ? { underline: true } : {}),
    ...(fontFamily ? { fontFamily } : {}),
    ...(fontSizePt !== null ? { fontSizePt } : {}),
    ...(colorHex ? { colorHex } : {}),
  };
}

/** 将 TipTap 子编辑器文档序列化为 PageObjectParagraph[]、派生纯文本与页码标记。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-375
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=TipTapDocument | out=HeaderFooterResult | does_not=own_decision
 */
export function tipTapDocToHeaderFooterResult(doc: JSONContent): {
  paragraphs: PageObjectParagraph[];
  plainText: string;
  hasPageNumber: boolean;
} {
  const paragraphs: PageObjectParagraph[] = [];
  const plainLines: string[] = [];
  let hasPageNumber = false;

  for (const block of doc.content ?? []) {
    if (block.type !== "paragraph") continue;
    const alignRaw = block.attrs?.textAlign;
    const align = alignRaw === "center" || alignRaw === "right" ? alignRaw : "left";
    const runs: PageObjectRun[] = [];
    const lineTokens: string[] = [];

    for (const child of block.content ?? []) {
      if (child.type === "hfTab") {
        runs.push({ text: "\t", bold: false, italic: false, tab: true });
        lineTokens.push(" ");
      } else if (child.type === "hfField") {
        const field = (child.attrs?.field as HfFieldKind) || "page";
        if (field === "page") hasPageNumber = true;
        runs.push({
          text: "",
          field,
          ...runStyleFromMarks(child.marks),
        });
        lineTokens.push(field === "page" ? "{PAGE}" : field === "totalPages" ? "{NUMPAGES}" : "{DATE}");
      } else if (child.type === "text" && typeof child.text === "string" && child.text.length > 0) {
        if (/\{PAGE\}/.test(child.text)) hasPageNumber = true;
        runs.push({
          text: child.text,
          ...runStyleFromMarks(child.marks),
        });
        lineTokens.push(child.text);
      }
    }

    paragraphs.push({ align, runs });
    plainLines.push(lineTokens.join(""));
  }

  const isAllEmpty = paragraphs.every((p) => p.runs.length === 0);
  return {
    paragraphs: isAllEmpty ? [] : paragraphs,
    plainText: isAllEmpty ? "" : plainLines.join("\n"),
    hasPageNumber,
  };
}

export interface HeaderFooterRichEditorProps {
  kind: HeaderFooterKind;
  pageLabel: string;
  totalPages: number;
  part: HeaderFooterContent | null;
  boxStyle: { left: number; top: number; width: number; minHeight: number };
  onChange: (next: {
    paragraphs: PageObjectParagraph[];
    plainText: string;
    hasPageNumber: boolean;
  }) => void;
  onEditorReady?: (editor: TipTapEditor | null) => void;
  onSelectionChange?: () => void;
  onClose: () => void;
}

/** 页眉/页脚独立富文本子编辑器：原位极简编辑框，所有格式命令统一收口至顶部「页眉页脚」动态工具栏。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-RB-ED-ED-EDIT-378
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=HeaderFooterRichEditorProps | out=HeaderFooterRichEditorSurface | does_not=own_db_truth
 */
export function HeaderFooterRichEditor({
  kind,
  pageLabel,
  totalPages,
  part,
  boxStyle,
  onChange,
  onEditorReady,
  onSelectionChange,
  onClose,
}: HeaderFooterRichEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onEditorReadyRef = useRef(onEditorReady);
  onEditorReadyRef.current = onEditorReady;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const debounceRef = useRef<number | null>(null);
  const dateLabel = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        code: false,
      }),
      Underline,
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      TextAlign.configure({ types: ["paragraph"], alignments: ["left", "center", "right"] }),
      createHfFieldExtension({ pageLabel, totalPages, dateLabel }),
      HfTabNode,
      createHfKeymapExtension(() => onCloseRef.current()),
    ],
    [pageLabel, totalPages, dateLabel],
  );

  const initialDoc = useMemo(() => headerFooterPartToTipTapDoc(part), [kind]);

  const editor = useEditor({
    extensions,
    content: initialDoc,
    autofocus: "end",
    onUpdate: ({ editor: ed }) => {
      onSelectionChangeRef.current?.();
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        onChangeRef.current(tipTapDocToHeaderFooterResult(ed.getJSON()));
      }, 60);
    },
    onSelectionUpdate: () => {
      onSelectionChangeRef.current?.();
    },
  }, [kind, extensions]);

  useEffect(() => {
    onEditorReadyRef.current?.(editor ?? null);
    return () => {
      onEditorReadyRef.current?.(null);
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [editor]);

  const commitNow = () => {
    if (!editor) return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    onChangeRef.current(tipTapDocToHeaderFooterResult(editor.getJSON()));
  };

  if (!editor) return null;

  const label = kind === "header" ? "页眉" : "页脚";

  return (
    <div
      className={`ed-hf-rich-host is-${kind}`}
      style={{
        left: `${boxStyle.left}px`,
        top: `${boxStyle.top}px`,
        width: `${boxStyle.width}px`,
        minHeight: `${Math.max(28, boxStyle.minHeight)}px`,
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      data-testid="ed-hf-rich-editor"
    >
      <div className={`ed-hf-rich-corner is-${kind}`}>
        <span className="ed-hf-rich-badge">{label} · 第 {pageLabel} 页</span>
        <button
          type="button"
          className="ed-hf-rich-done"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            commitNow();
            onClose();
          }}
        >
          完成
        </button>
      </div>
      <div className="ed-hf-rich-canvas">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
