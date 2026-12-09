import type { Editor } from "@tiptap/core";

export type EdCommandCategory = "history" | "format" | "paragraph" | "list" | "insert";

export interface EdCommandDef {
  id: EdCommandId;
  label: string;
  category: EdCommandCategory;
  shortcut?: string;
  toggle?: boolean;
  isActive?: (editor: Editor) => boolean;
  canRun?: (editor: Editor) => boolean;
  run: (editor: Editor) => boolean;
}

export type EdCommandId =
  | "undo"
  | "redo"
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "code"
  | "subscript"
  | "superscript"
  | "clearFormatting"
  | "alignLeft"
  | "alignCenter"
  | "alignRight"
  | "alignJustify"
  | "setParagraph"
  | "setHeading1"
  | "setHeading2"
  | "setHeading3"
  | "setHeading4"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "liftListItem"
  | "sinkListItem"
  | "blockquote"
  | "codeBlock"
  | "insertHorizontalRule"
  | "insertPageBreak"
  | "insertTable"
  | "insertCallout"
  | "insertToc"
  | "insertCoverPage";

function focusChain(editor: Editor) {
  return editor.chain().focus();
}

function hasCoverPageNode(editor: Editor): boolean {
  let found = false;
  editor.state?.doc?.descendants?.((node) => {
    if (node.type?.name === "coverPage") {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * 统一编辑器命令注册表（Wave 4a · ED-EDIT）。
 * 工具栏、快捷键与后续右键菜单共用同一命令元信息、可用性检查与执行入口，
 * 避免各 UI 面重复拼接 `editor.chain().focus()...run()`。
 */
export const ED_COMMANDS: Readonly<Record<EdCommandId, EdCommandDef>> = {
  undo: {
    id: "undo",
    label: "撤销",
    category: "history",
    shortcut: "⌘Z",
    canRun: (editor) => editor.can().undo(),
    run: (editor) => focusChain(editor).undo().run(),
  },
  redo: {
    id: "redo",
    label: "重做",
    category: "history",
    shortcut: "⇧⌘Z",
    canRun: (editor) => editor.can().redo(),
    run: (editor) => focusChain(editor).redo().run(),
  },
  bold: {
    id: "bold",
    label: "加粗",
    category: "format",
    shortcut: "⌘B",
    toggle: true,
    isActive: (editor) => editor.isActive("bold"),
    run: (editor) => focusChain(editor).toggleBold().run(),
  },
  italic: {
    id: "italic",
    label: "斜体",
    category: "format",
    shortcut: "⌘I",
    toggle: true,
    isActive: (editor) => editor.isActive("italic"),
    run: (editor) => focusChain(editor).toggleItalic().run(),
  },
  underline: {
    id: "underline",
    label: "下划线",
    category: "format",
    shortcut: "⌘U",
    toggle: true,
    isActive: (editor) => editor.isActive("underline"),
    run: (editor) => focusChain(editor).toggleUnderline().run(),
  },
  strike: {
    id: "strike",
    label: "删除线",
    category: "format",
    toggle: true,
    isActive: (editor) => editor.isActive("strike"),
    run: (editor) => focusChain(editor).toggleStrike().run(),
  },
  code: {
    id: "code",
    label: "行内代码",
    category: "format",
    toggle: true,
    isActive: (editor) => editor.isActive("code"),
    run: (editor) => focusChain(editor).toggleCode().run(),
  },
  subscript: {
    id: "subscript",
    label: "下标",
    category: "format",
    toggle: true,
    isActive: (editor) => editor.isActive("subscript"),
    run: (editor) => focusChain(editor).toggleSubscript().run(),
  },
  superscript: {
    id: "superscript",
    label: "上标",
    category: "format",
    toggle: true,
    isActive: (editor) => editor.isActive("superscript"),
    run: (editor) => focusChain(editor).toggleSuperscript().run(),
  },
  clearFormatting: {
    id: "clearFormatting",
    label: "清除文字格式",
    category: "format",
    run: (editor) => focusChain(editor).unsetAllMarks().run(),
  },
  alignLeft: {
    id: "alignLeft",
    label: "左对齐",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive({ textAlign: "left" }),
    run: (editor) => focusChain(editor).setTextAlign("left").run(),
  },
  alignCenter: {
    id: "alignCenter",
    label: "居中",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive({ textAlign: "center" }),
    run: (editor) => focusChain(editor).setTextAlign("center").run(),
  },
  alignRight: {
    id: "alignRight",
    label: "右对齐",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive({ textAlign: "right" }),
    run: (editor) => focusChain(editor).setTextAlign("right").run(),
  },
  alignJustify: {
    id: "alignJustify",
    label: "两端对齐",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive({ textAlign: "justify" }),
    run: (editor) => focusChain(editor).setTextAlign("justify").run(),
  },
  setParagraph: {
    id: "setParagraph",
    label: "正文",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("paragraph"),
    run: (editor) => focusChain(editor).setParagraph().run(),
  },
  setHeading1: {
    id: "setHeading1",
    label: "标题 1",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("heading", { level: 1 }),
    run: (editor) => focusChain(editor).setHeading({ level: 1 }).run(),
  },
  setHeading2: {
    id: "setHeading2",
    label: "标题 2",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    run: (editor) => focusChain(editor).setHeading({ level: 2 }).run(),
  },
  setHeading3: {
    id: "setHeading3",
    label: "标题 3",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    run: (editor) => focusChain(editor).setHeading({ level: 3 }).run(),
  },
  setHeading4: {
    id: "setHeading4",
    label: "标题 4",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("heading", { level: 4 }),
    run: (editor) => focusChain(editor).setHeading({ level: 4 }).run(),
  },
  bulletList: {
    id: "bulletList",
    label: "无序列表",
    category: "list",
    toggle: true,
    isActive: (editor) => editor.isActive("bulletList"),
    run: (editor) => focusChain(editor).toggleBulletList().run(),
  },
  orderedList: {
    id: "orderedList",
    label: "有序列表",
    category: "list",
    toggle: true,
    isActive: (editor) => editor.isActive("orderedList"),
    run: (editor) => focusChain(editor).toggleOrderedList().run(),
  },
  taskList: {
    id: "taskList",
    label: "任务列表",
    category: "list",
    toggle: true,
    isActive: (editor) => editor.isActive("taskList"),
    run: (editor) => focusChain(editor).toggleTaskList().run(),
  },
  liftListItem: {
    id: "liftListItem",
    label: "降低列表层级",
    category: "list",
    canRun: (editor) => editor.isActive("listItem"),
    run: (editor) => focusChain(editor).liftListItem("listItem").run(),
  },
  sinkListItem: {
    id: "sinkListItem",
    label: "提高列表层级",
    category: "list",
    canRun: (editor) => editor.isActive("listItem"),
    run: (editor) => focusChain(editor).sinkListItem("listItem").run(),
  },
  blockquote: {
    id: "blockquote",
    label: "引用",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("blockquote"),
    run: (editor) => focusChain(editor).toggleBlockquote().run(),
  },
  codeBlock: {
    id: "codeBlock",
    label: "代码块",
    category: "paragraph",
    toggle: true,
    isActive: (editor) => editor.isActive("codeBlock"),
    run: (editor) => focusChain(editor).toggleCodeBlock().run(),
  },
  insertHorizontalRule: {
    id: "insertHorizontalRule",
    label: "插入分隔线",
    category: "insert",
    run: (editor) => focusChain(editor).setHorizontalRule().run(),
  },
  insertPageBreak: {
    id: "insertPageBreak",
    label: "插入分页符",
    category: "insert",
    run: (editor) =>
      focusChain(editor)
        .insertContent({
          type: "horizontalRule",
          attrs: { dataPageBreak: "1" },
        })
        .run(),
  },
  insertTable: {
    id: "insertTable",
    label: "插入表格",
    category: "insert",
    run: (editor) => focusChain(editor).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  insertCallout: {
    id: "insertCallout",
    label: "插入边框底纹框",
    category: "insert",
    run: (editor) =>
      focusChain(editor)
        .insertContent({
          type: "callout",
          attrs: {
            borderColor: "#2563EB",
            bgColor: "#EFF6FF",
          },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "重点提示：在此输入边框底纹框内容…" }],
            },
          ],
        })
        .run(),
  },
  insertToc: {
    id: "insertToc",
    label: "插入目录",
    category: "insert",
    run: (editor) => focusChain(editor).insertTocBlock().run(),
  },
  insertCoverPage: {
    id: "insertCoverPage",
    label: "插入封面页",
    category: "insert",
    canRun: (editor) => !hasCoverPageNode(editor),
    run: (editor) => (hasCoverPageNode(editor) ? false : focusChain(editor).insertCoverPage().run()),
  },
};

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-096
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=tiptapEditorAndCommandId | out=commandExecutionOutcome | does_not=write_disk_or_bypass_editor_transactions
 */
export function runEdCommand(editor: Editor | null | undefined, id: EdCommandId): boolean {
  if (!editor) return false;
  const def = ED_COMMANDS[id];
  if (!def) return false;
  if (def.canRun && !def.canRun(editor)) return false;
  return def.run(editor);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-084
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorAndCommandId | out=CommandRunnableBoolean | does_not=own_decision
 */
export function canRunEdCommand(editor: Editor | null | undefined, id: EdCommandId): boolean {
  if (!editor) return false;
  const def = ED_COMMANDS[id];
  if (!def) return false;
  return def.canRun ? def.canRun(editor) : true;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-085
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorAndCommandId | out=CommandActiveBoolean | does_not=own_decision
 */
export function isEdCommandActive(editor: Editor | null | undefined, id: EdCommandId): boolean {
  if (!editor) return false;
  const def = ED_COMMANDS[id];
  return def?.isActive ? def.isActive(editor) : false;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-080
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=CommandCategoryFilter | out=EdCommandDefinitionList | does_not=own_decision
 */
export function listEdCommands(category?: EdCommandCategory): EdCommandDef[] {
  const all = Object.values(ED_COMMANDS);
  return category ? all.filter((cmd) => cmd.category === category) : all;
}
