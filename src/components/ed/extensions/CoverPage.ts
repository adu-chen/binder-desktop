import { Node, mergeAttributes } from "@tiptap/core";
import { DOMSerializer, DOMParser as PMDOMParser, Fragment, type DOMOutputSpec, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

const fields = ["title", "subtitle", "author", "date"] as const;
type CoverField = typeof fields[number];

export interface CoverPageAttrs {
  title: string;
  subtitle: string;
  author: string;
  date: string;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    coverPage: {
      insertCoverPage: (attrs?: Partial<CoverPageAttrs>) => ReturnType;
    };
  }
}



// Measurements of the native template for newly inserted covers.
const templateStyles = [
  "margin-top:72pt;margin-bottom:12pt;font-size:28pt;font-weight:bold;color:#0F172A",
  "margin-bottom:24pt;font-size:14pt;color:#475569",
  "margin-top:48pt;margin-bottom:6pt;font-size:12pt;color:#334155",
  "margin-bottom:12pt;font-size:11pt;color:#64748B",
];

function buildCoverLine(
  schema: Schema,
  field: CoverField | null,
  editable: boolean,
  presentation: [string, { style?: string }],
  content: Fragment | PMNode[] | string,
) {
  const inline = typeof content === "string"
    ? (content ? [schema.text(content)] : [])
    : content;
  return schema.nodes.coverLine.create({ field, editable, presentation }, inline);
}

function templateCover(schema: Schema, values: CoverPageAttrs) {
  return fields.map((field, index) => buildCoverLine(schema, field, true, [
    index === 0 ? "h1" : "p",
    { style: `text-align:center;${templateStyles[index]}` },
  ], values[field]));
}

function readCover(element: HTMLElement, schema: Schema): Fragment {
  const sourceRows = Array.from(element.children).filter((row) => row.hasAttribute("data-cover-field") && row.firstElementChild);
  const fieldValue = (name: CoverField) => element.getAttribute(`data-${name}`) ?? element.getAttribute(`data-cover-${name}`);
  if (!sourceRows.length && !element.hasAttribute("data-cover-page-break")) {
    const text = Array.from(element.children, (el) => el.textContent ?? "");
    return Fragment.fromArray(templateCover(schema, {
      title: fieldValue("title") ?? text[0] ?? "文档标题",
      subtitle: fieldValue("subtitle") ?? text[1] ?? "",
      author: fieldValue("author") ?? text[2] ?? "",
      date: fieldValue("date") ?? text[3] ?? "",
    }));
  }
  const owned = element.getAttribute("data-cover-source") === "binder";
  return Fragment.fromArray(sourceRows.map((row) => {
    const field = fields.find((key) => key === row.getAttribute("data-cover-field")) ?? null;
    // 可编辑性以来源声明为准：字段行与非字段行只要写回能安全定位文本，都应可编辑。
    const editable = row.getAttribute("data-cover-editable") === "1";
    const paragraph = row.firstElementChild as HTMLElement;
    const tag = paragraph.tagName.toLowerCase();
    const style = paragraph.getAttribute("style") ?? "";
    // Binder 生成的封面支持行内格式：内容从 DOM 解析为 inline 节点（保留 marks）；
    // 导入封面维持纯文本，避免"能改样式但存不回去"。
    // 取解析结果里那个段落/标题节点的行内内容（block 节点不能直接放进 coverLine）。
    const parsedBlock = owned && editable
      ? PMDOMParser.fromSchema(schema).parse(paragraph).firstChild
      : null;
    const content = parsedBlock ? parsedBlock.content : (paragraph.textContent ?? "");
    return buildCoverLine(schema, field, editable, [tag, style ? { style } : {}], content);
  }));
}

/** Keep the source run wrapper around the editable text slot. */
function lineSpec(node: PMNode): DOMOutputSpec {
  const editable: boolean = node.attrs.editable;
  const [tag, attrs] = node.attrs.presentation as [string, Record<string, unknown>?];
  return ["div", {
    "data-cover-field": node.attrs.field ?? "",
    "data-cover-editable": editable ? "1" : "0",
  }, [tag, { ...(attrs ?? {}) }, 0]];
}

export const CoverLine = Node.create({
  name: "coverLine",
  content: "inline*",
  defining: true,
  addAttributes() {
    return {
      field: { default: null },
      editable: { default: false },
      presentation: { default: ["p", {}] },
    };
  },
  renderHTML({ node }) { return lineSpec(node); },
  addNodeView() {
    return ({ node }) => {
      const result = DOMSerializer.renderSpec(document, lineSpec(node));
      const dom = result.dom as HTMLElement;
      if (!node.attrs.editable) dom.contentEditable = "false";
      return { dom, contentDOM: result.contentDOM };
    };
  },
});

/** The cover is a source SDT containing editable text fields in their original paragraph order. */
export const CoverPage = Node.create({
  name: "coverPage",
  group: "block",
  content: "coverLine*",
  isolating: true,

  addAttributes() {
    return {
      breakAfter: {
        default: true,
        rendered: false,
        parseHTML: (el) => el.getAttribute("data-cover-page-break") !== "0",
      },
      owned: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-cover-source") === "binder",
        renderHTML: (attrs) => (attrs.owned ? { "data-cover-source": "binder" } : {}),
      },
      coverStyle: {
        default: "classic",
        parseHTML: (el) => el.getAttribute("data-cover-style") || "classic",
        renderHTML: (attrs) => (attrs.coverStyle && attrs.coverStyle !== "classic" ? { "data-cover-style": String(attrs.coverStyle) } : {}),
      },
      accentColor: {
        default: "#156082",
        parseHTML: (el) => el.getAttribute("data-cover-accent") || "#156082",
        renderHTML: (attrs) => (attrs.accentColor ? { "data-cover-accent": String(attrs.accentColor) } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="cover-page"]', getContent: (el, schema) => readCover(el as HTMLElement, schema) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const values: CoverPageAttrs = { title: "", subtitle: "", author: "", date: "" };
    node.forEach((line) => {
      const field = line.attrs.field as CoverField | null;
      if (field) values[field] = line.textContent;
    });
    const coverStyle = String(node.attrs.coverStyle || "classic");
    const accentColor = String(node.attrs.accentColor || "#156082");
    return ["div", mergeAttributes(HTMLAttributes, {
      "data-type": "cover-page",
      "data-cover-page-break": node.attrs.breakAfter ? "1" : "0",
      "data-cover-style": coverStyle,
      "data-cover-accent": accentColor,
      style: `--ed-cover-accent: ${accentColor}`,
      class: `ed-cover-page ed-cover-page-paper ed-cover-style-${coverStyle}`,
      "data-title": values.title,
      "data-subtitle": values.subtitle,
      "data-author": values.author,
      "data-date": values.date,
    }), 0];
  },

  addCommands() {
    return {
      insertCoverPage: (attrs) => ({ state, commands }) => {
        let exists = false;
        state.doc.forEach((node) => { if (node.type.name === this.name) exists = true; });
        if (exists) return false;
        const rows = templateCover(state.schema, {
          title: attrs?.title ?? "文档标题",
          subtitle: attrs?.subtitle ?? "副标题",
          author: attrs?.author ?? "作者",
          date: attrs?.date ?? new Date().toISOString().slice(0, 10),
        });
        return commands.insertContentAt(0, this.type.create(null, rows).toJSON());
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.isActive("coverLine"),
      "Shift-Enter": () => this.editor.isActive("coverLine"),
    };
  },

  addProseMirrorPlugins() {
    return [new Plugin({
      filterTransaction(tr, state) {
        if (!tr.docChanged || tr.getMeta("allowProtectedMutation")) return true;
        let valid = true;
        state.doc.forEach((cover, pos) => {
          if (cover.type.name !== "coverPage") return;
          const mapped = tr.mapping.mapResult(pos, 1);
          const next = tr.doc.nodeAt(mapped.pos);
          if (next?.type !== cover.type) {
            // An explicit whole-block replacement may remove the cover.
            if (!mapped.deleted || state.selection.from > pos || state.selection.to < pos + cover.nodeSize) valid = false;
            return;
          }
          if (next.childCount !== cover.childCount) {
            valid = false;
            return;
          }
          cover.forEach((line, _, index) => {
            const revised = next.child(index);
            if (!line.sameMarkup(revised) || (!line.attrs.editable && !line.eq(revised))) valid = false;
          });
        });
        return valid;
      },
    })];
  },
});
