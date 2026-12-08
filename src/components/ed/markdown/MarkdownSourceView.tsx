import { useEffect, useRef } from "react";
import { EditorState, Transaction } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import {
  StreamLanguage,
  defaultHighlightStyle,
  syntaxHighlighting,
  type StreamParser,
} from "@codemirror/language";

type MarkdownHighlightState = {
  fence: string | null;
  frontMatter: boolean;
  line: number;
};

/**
 * 轻量 Markdown 流式高亮（不新增依赖）：覆盖 frontmatter / 代码围栏 / 标题 / 引用 / 列表 /
 * 行内粗体·斜体·删除线·行内代码·链接。表格与 HTML 保持普通文本，避免错误着色。
 */
const markdownStreamParser: StreamParser<MarkdownHighlightState> = {
  startState: () => ({ fence: null, frontMatter: false, line: -1 }),
  token(stream, state) {
    if (stream.sol()) {
      state.line += 1;
      if (state.frontMatter) {
        if (stream.match(/^---\s*$/)) {
          state.frontMatter = false;
          stream.skipToEnd();
          return "meta";
        }
        stream.skipToEnd();
        return "meta";
      }
      if (state.line === 0 && stream.match(/^---\s*$/)) {
        state.frontMatter = true;
        stream.skipToEnd();
        return "meta";
      }
      if (state.fence) {
        const closing = new RegExp(`^${state.fence}\\s*$`);
        if (stream.match(closing)) {
          state.fence = null;
          return "meta";
        }
        stream.skipToEnd();
        return "string";
      }
      const fence = stream.match(/^(```+|~~~+)/) as RegExpMatchArray | null;
      if (fence) {
        state.fence = fence[1].slice(0, 3);
        stream.skipToEnd();
        return "meta";
      }
      if (stream.match(/^#{1,6}\s+/)) return "heading";
      if (stream.match(/^>\s?/)) return "quote";
      if (stream.match(/^\s*(?:[-*+]|\d+\.)\s+/)) return "list";
      if (stream.match(/^(?:-{3,}|\*{3,}|_{3,})\s*$/)) {
        stream.skipToEnd();
        return "meta";
      }
    }
    if (stream.match(/^\*\*[^*\n]+\*\*/)) return "strong";
    if (stream.match(/^~~[^~\n]+~~/)) return "strikethrough";
    if (stream.match(/^\*[^*\n]+\*/)) return "emphasis";
    if (stream.match(/^`[^`\n]+`/)) return "monospace";
    if (stream.match(/^!?\[[^\]\n]*\]\([^)\n]+\)/)) return "link";
    if (stream.match(/^https?:\/\/[^\s)]+/)) return "url";
    stream.next();
    return null;
  },
};

const markdownLanguage = StreamLanguage.define(markdownStreamParser);

const sourceTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent" },
  ".cm-scroller": {
    fontFamily: '"SF Mono", "Cascadia Code", "Fira Code", Menlo, monospace',
    fontSize: "14px",
    lineHeight: "1.65",
    padding: "var(--sp-6)",
    overflow: "auto",
  },
  ".cm-content": { padding: "0", minHeight: "100%" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none" },
  "&.cm-focused": { outline: "none" },
});

export interface MarkdownSourceViewProps {
  value: string;
  onChange: (text: string) => void;
  ariaLabel?: string;
}

/**
 * Markdown 源码视图（CM6）：行号 + Markdown 高亮 + ⌘F 查找替换；受控 value 只在外部变更时
 * 整篇替换（不进撤销栈），用户输入逐次回传，保持既有脏态/保存守卫不变。
 */
export function MarkdownSourceView({ value, onChange, ariaLabel = "Markdown 源码编辑区" }: MarkdownSourceViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const applyingRef = useRef(false);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          dropCursor(),
          EditorState.tabSize.of(2),
          EditorView.lineWrapping,
          markdownLanguage,
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          search({ top: true }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !applyingRef.current) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
          sourceTheme,
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaLabel]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (view.state.doc.toString() === value) return;
    applyingRef.current = true;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
    });
    applyingRef.current = false;
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="editor-source-view"
      data-markdown-source-view
      style={{ padding: 0, whiteSpace: "normal", overflow: "hidden" }}
    />
  );
}
