import { useEffect, useMemo, useRef } from "react";
import { Extension, Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import FontFamily from "@tiptap/extension-font-family";
import TextAlign from "@tiptap/extension-text-align";
import { FontSize } from "./extensions/FontSize";
import type { HeaderFooterContent, PageObjectParagraph, PageObjectRun } from "../../documentLayout/semantics";
import type { HeaderFooterKind } from "./HeaderFooterInlineBar";

export type HfFieldKind = "page" | "totalPages" | "date";

const FIELD_TOKEN_SPLIT_RE = /(\{(?:PAGE|NUMPAGES|DATE)\})/g;

const HF_FONT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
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

const HF_FONT_SIZE_OPTIONS = ["8pt", "9pt", "10pt", "10.5pt", "11pt", "12pt", "14pt", "16pt"] as const;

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
  onSwitchKind: (nextKind: HeaderFooterKind) => void;
  onClose: () => void;
}

/** 方案 B：页眉/页脚独立富文本子编辑器（支持多段落、逐选区字体/字号/颜色、Tab 左右/三栏分排与动态页码域芯片）。 */
export function HeaderFooterRichEditor({
  kind,
  pageLabel,
  totalPages,
  part,
  boxStyle,
  onChange,
  onSwitchKind,
  onClose,
}: HeaderFooterRichEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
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
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        onChangeRef.current(tipTapDocToHeaderFooterResult(ed.getJSON()));
      }, 60);
    },
  }, [kind, extensions]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, []);

  const commitNow = () => {
    if (!editor) return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    onChangeRef.current(tipTapDocToHeaderFooterResult(editor.getJSON()));
  };

  const applyLeftTextRightPageLayout = () => {
    if (!editor) return;
    const current = tipTapDocToHeaderFooterResult(editor.getJSON());
    const cleanText = current.plainText
      .replace(/第\s*\{PAGE\}\s*页\s*[/／]\s*共\s*\{NUMPAGES\}\s*页/g, "")
      .replace(/\{PAGE\}\s*[/／]\s*\{NUMPAGES\}/g, "")
      .replace(/\{PAGE\}/g, "")
      .replace(/\{NUMPAGES\}/g, "")
      .trim() || (kind === "header" ? "文档标题" : "页脚说明");
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "left" },
          content: [
            { type: "text", text: cleanText },
            { type: "hfTab" },
            { type: "text", text: "第 " },
            { type: "hfField", attrs: { field: "page" } },
            { type: "text", text: " 页 / 共 " },
            { type: "hfField", attrs: { field: "totalPages" } },
            { type: "text", text: " 页" },
          ],
        },
      ],
    });
    commitNow();
    editor.commands.focus("end");
  };

  const applyTwoLineLayout = () => {
    if (!editor) return;
    const current = tipTapDocToHeaderFooterResult(editor.getJSON());
    const cleanText = current.plainText
      .replace(/第\s*\{PAGE\}\s*页\s*[/／]\s*共\s*\{NUMPAGES\}\s*页/g, "")
      .replace(/\{PAGE\}\s*[/／]\s*\{NUMPAGES\}/g, "")
      .replace(/\{PAGE\}/g, "")
      .replace(/\{NUMPAGES\}/g, "")
      .trim() || (kind === "header" ? "文档标题" : "页脚说明文字");
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "left" },
          content: [{ type: "text", text: cleanText }],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [
            { type: "text", text: "- " },
            { type: "hfField", attrs: { field: "page" } },
            { type: "text", text: " -" },
          ],
        },
      ],
    });
    commitNow();
    editor.commands.focus("end");
  };

  if (!editor) return null;

  const textStyleAttrs = editor.getAttributes("textStyle") as {
    fontFamily?: string;
    fontSize?: string;
    color?: string;
  };
  const currentFont = textStyleAttrs.fontFamily ?? "";
  const currentSize = textStyleAttrs.fontSize ?? "9pt";
  const currentColor = textStyleAttrs.color && /^#[0-9a-f]{6}$/i.test(textStyleAttrs.color)
    ? textStyleAttrs.color
    : "#334155";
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
      <div className={`ed-hf-rich-toolbar is-${kind}`} role="toolbar" aria-label={`${label}独立富文本格式栏`}>
        <span className="ed-hf-rich-badge">{label} · 第 {pageLabel} 页</span>
        <select
          className="ed-hf-rich-select"
          aria-label="字体"
          title="为选中文字或页码域单独设置字体"
          value={currentFont}
          onChange={(e) => {
            const val = e.target.value;
            if (val) editor.chain().focus().setFontFamily(val).run();
            else editor.chain().focus().unsetFontFamily().run();
          }}
        >
          {HF_FONT_OPTIONS.map((opt) => (
            <option key={opt.value || "default"} value={opt.value}>{opt.label}</option>
          ))}
        </select>
        <select
          className="ed-hf-rich-select ed-hf-rich-select-sm"
          aria-label="字号"
          title="为选中文字或页码域单独设置字号"
          value={HF_FONT_SIZE_OPTIONS.includes(currentSize as (typeof HF_FONT_SIZE_OPTIONS)[number]) ? currentSize : "9pt"}
          onChange={(e) => editor.chain().focus().setFontSize(e.target.value).run()}
        >
          {HF_FONT_SIZE_OPTIONS.map((sz) => (
            <option key={sz} value={sz}>{sz}</option>
          ))}
        </select>
        <button
          type="button"
          className={`ed-hf-rich-btn${editor.isActive("bold") ? " is-active" : ""}`}
          title="粗体（作用于当前选区或页码）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          className={`ed-hf-rich-btn${editor.isActive("italic") ? " is-active" : ""}`}
          title="斜体（作用于当前选区或页码）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <em>I</em>
        </button>
        <button
          type="button"
          className={`ed-hf-rich-btn${editor.isActive("underline") ? " is-active" : ""}`}
          title="下划线"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <u>U</u>
        </button>
        <input
          type="color"
          className="ed-hf-rich-color"
          aria-label="文字颜色"
          title="为选中文字或页码域单独设置颜色"
          value={currentColor}
          onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
        />
        <span className="ed-hf-rich-sep" aria-hidden="true" />
        {(["left", "center", "right"] as const).map((al) => (
          <button
            key={al}
            type="button"
            className={`ed-hf-rich-btn${editor.isActive({ textAlign: al }) ? " is-active" : ""}`}
            title={al === "left" ? "当前行左对齐" : al === "center" ? "当前行居中" : "当前行右对齐"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().setTextAlign(al).run()}
          >
            {al === "left" ? "左" : al === "center" ? "中" : "右"}
          </button>
        ))}
        <span className="ed-hf-rich-sep" aria-hidden="true" />
        <button
          type="button"
          className="ed-hf-rich-chip"
          title="在光标处插入动态页码域（可单独选中改字体/颜色）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().insertContent({ type: "hfField", attrs: { field: "page" } }).run()}
        >
          +页码
        </button>
        <button
          type="button"
          className="ed-hf-rich-chip"
          title="在光标处插入总页数域"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().insertContent({ type: "hfField", attrs: { field: "totalPages" } }).run()}
        >
          +总页数
        </button>
        <button
          type="button"
          className="ed-hf-rich-chip"
          title="在光标处插入日期域"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().insertContent({ type: "hfField", attrs: { field: "date" } }).run()}
        >
          +日期
        </button>
        <button
          type="button"
          className="ed-hf-rich-chip"
          title="插入制表位分栏（按 Tab 键也可插入，实现同一行左文右码或左/中/右三栏）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().insertContent({ type: "hfTab" }).run()}
        >
          →| 分栏
        </button>
        <span className="ed-hf-rich-sep" aria-hidden="true" />
        <button
          type="button"
          className="ed-hf-rich-chip is-preset"
          title="一键排版：左侧文字 + 右侧页码（同一行分栏）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={applyLeftTextRightPageLayout}
        >
          左文右码
        </button>
        <button
          type="button"
          className="ed-hf-rich-chip is-preset"
          title="一键排版：第一行文字 + 第二行居中页码"
          onMouseDown={(e) => e.preventDefault()}
          onClick={applyTwoLineLayout}
        >
          双行分排
        </button>
        <span className="ed-hf-rich-sep" aria-hidden="true" />
        <button
          type="button"
          className="ed-hf-rich-chip"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            commitNow();
            onSwitchKind(kind === "header" ? "footer" : "header");
          }}
        >
          切到{kind === "header" ? "页脚" : "页眉"}
        </button>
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
