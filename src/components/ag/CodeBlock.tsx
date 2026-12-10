import { Fragment, memo, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { SecretMaskedText } from "./SecretMask";
import { registerCommands } from "../../services/commandRegistry";
import { SurfaceContextMenu } from "../ui/ContextMenu";

const STREAMING_LINE_GROUP_SIZE = 32;
const TOKENIZE_MAX_LINE_LENGTH = 1000;

type TokenKind = "plain" | "kw" | "str" | "num" | "com" | "type" | "fn" | "diff-add" | "diff-del";
interface CodeToken {
  kind: TokenKind;
  text: string;
}

const LANG_ALIASES: ReadonlyMap<string, string> = new Map([
  ["ts", "ts"], ["typescript", "ts"], ["tsx", "ts"],
  ["js", "js"], ["javascript", "js"], ["jsx", "js"], ["mjs", "js"], ["cjs", "js"],
  ["py", "py"], ["python", "py"],
  ["rs", "rs"], ["rust", "rs"],
  ["json", "json"], ["jsonc", "json"],
  ["sh", "sh"], ["bash", "sh"], ["zsh", "sh"], ["shell", "sh"],
  ["sql", "sql"],
  ["css", "css"], ["scss", "css"],
  ["html", "html"], ["xml", "html"], ["svg", "html"],
  ["yaml", "yaml"], ["yml", "yaml"],
  ["diff", "diff"], ["patch", "diff"],
]);

const KEYWORDS_BY_LANG: Record<string, Set<string>> = {
  ts: new Set(["const", "let", "var", "function", "return", "if", "else", "for", "while", "switch", "case", "break", "continue", "import", "export", "from", "type", "interface", "class", "extends", "implements", "new", "async", "await", "try", "catch", "finally", "throw", "typeof", "keyof", "as", "in", "of", "true", "false", "null", "undefined", "void", "readonly"]),
  js: new Set(["const", "let", "var", "function", "return", "if", "else", "for", "while", "switch", "case", "break", "continue", "import", "export", "from", "class", "extends", "new", "async", "await", "try", "catch", "finally", "throw", "typeof", "in", "of", "true", "false", "null", "undefined"]),
  py: new Set(["def", "class", "return", "if", "elif", "else", "for", "while", "in", "not", "and", "or", "import", "from", "as", "with", "try", "except", "finally", "raise", "pass", "break", "continue", "lambda", "yield", "async", "await", "True", "False", "None"]),
  rs: new Set(["fn", "let", "mut", "pub", "struct", "enum", "impl", "trait", "for", "while", "loop", "if", "else", "match", "return", "use", "mod", "crate", "self", "Self", "where", "async", "await", "const", "static", "type", "true", "false", "Some", "None", "Ok", "Err"]),
  sh: new Set(["if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "case", "esac", "function", "export", "local", "return", "exit", "echo", "cd", "set"]),
  sql: new Set(["SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "GROUP", "BY", "ORDER", "LIMIT", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "INDEX", "AND", "OR", "NOT", "AS", "NULL", "DISTINCT", "COUNT"]),
  json: new Set(["true", "false", "null"]),
};

const COMMON_TOKENS = `"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b\\d+(?:\\.\\d+)?\\b|\\b[A-Z][A-Za-z0-9_]*\\b|\\b[A-Za-z_][A-Za-z0-9_]*\\b`;
const SLASH_TOKEN_RE = new RegExp(`\\/\\/.*$|${COMMON_TOKENS}`, "g");
const HASH_TOKEN_RE = new RegExp(`#.*$|${COMMON_TOKENS}`, "g");
const DASH_TOKEN_RE = new RegExp(`--\\s.*$|${COMMON_TOKENS}`, "g");
const BASE_TOKEN_RE = new RegExp(COMMON_TOKENS, "g");

function tokenizeLine(line: string, lang: string): CodeToken[] {
  if (!line || line.length > TOKENIZE_MAX_LINE_LENGTH) {
    return [{ kind: "plain", text: line }];
  }
  if (lang === "diff") {
    if (line.startsWith("+") && !line.startsWith("+++")) return [{ kind: "diff-add", text: line }];
    if (line.startsWith("-") && !line.startsWith("---")) return [{ kind: "diff-del", text: line }];
    return [{ kind: "plain", text: line }];
  }
  const kwSet = KEYWORDS_BY_LANG[lang];
  const hashComment = lang === "py" || lang === "sh" || lang === "yaml";
  const dashComment = lang === "sql";
  const slashComment = lang === "ts" || lang === "js" || lang === "rs" || lang === "css" || lang === "json";

  const tokenRe = slashComment
    ? SLASH_TOKEN_RE
    : hashComment
      ? HASH_TOKEN_RE
      : dashComment
        ? DASH_TOKEN_RE
        : BASE_TOKEN_RE;
  tokenRe.lastIndex = 0;
  const tokens: CodeToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(line)) !== null) {
    const raw = match[0];
    const start = match.index;
    let kind: TokenKind = "plain";

    if (raw.startsWith("//") && slashComment) {
      kind = "com";
    } else if (raw.startsWith("#") && hashComment) {
      kind = "com";
    } else if (raw.startsWith("--") && dashComment) {
      kind = "com";
    } else if (raw[0] === '"' || raw[0] === "'" || raw[0] === "`") {
      kind = "str";
    } else if (/^\d/.test(raw)) {
      kind = "num";
    } else if (kwSet?.has(lang === "sql" ? raw.toUpperCase() : raw)) {
      kind = "kw";
    } else if (/^[A-Z]/.test(raw) && (lang === "ts" || lang === "rs" || lang === "py")) {
      kind = "type";
    } else if (line[start + raw.length] === "(") {
      kind = "fn";
    } else {
      continue;
    }

    if (start > cursor) {
      tokens.push({ kind: "plain", text: line.slice(cursor, start) });
    }
    tokens.push({ kind, text: raw });
    cursor = start + raw.length;
  }

  if (cursor === 0) return [{ kind: "plain", text: line }];
  if (cursor < line.length) {
    tokens.push({ kind: "plain", text: line.slice(cursor) });
  }
  return tokens;
}

// 全文档共享单个 IntersectionObserver：屏外代码块保持纯文本，进入视口后触发高亮。
type VisibilityCallback = (visible: boolean) => void;
const observerCallbacks = new WeakMap<Element, VisibilityCallback>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const cb = observerCallbacks.get(entry.target);
            cb?.(true);
            sharedObserver?.unobserve(entry.target);
            observerCallbacks.delete(entry.target);
          }
        }
      },
      { rootMargin: "200px 0px" },
    );
  }
  return sharedObserver;
}

function useViewportVisible(ref: React.RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    const observer = getSharedObserver();
    if (!node || !observer) {
      setVisible(true);
      return;
    }
    observerCallbacks.set(node, setVisible);
    observer.observe(node);
    return () => {
      observer.unobserve(node);
      observerCallbacks.delete(node);
    };
  }, [ref, visible]);
  return visible;
}

const HighlightedLineGroup = memo(function HighlightedLineGroup({
  text,
  lang,
  highlighted,
  isLastGroup,
}: {
  text: string;
  lang: string;
  highlighted: boolean;
  isLastGroup: boolean;
}) {
  const lines = useMemo(() => text.split("\n"), [text]);
  return (
    <>
      {lines.map((line, index) => {
        const suffix = isLastGroup && index === lines.length - 1 ? "" : "\n";
        if (!highlighted || !lang) {
          return (
            <Fragment key={index}>
              <SecretMaskedText text={line} />
              {suffix}
            </Fragment>
          );
        }
        const tokens = tokenizeLine(line, lang);
        return (
          <Fragment key={index}>
            {tokens.map((tok, tokIdx) =>
              tok.kind === "plain" ? (
                <SecretMaskedText key={tokIdx} text={tok.text} />
              ) : (
                <span key={tokIdx} className={`tok-${tok.kind}`}>
                  <SecretMaskedText text={tok.text} />
                </span>
              ),
            )}
            {suffix}
          </Fragment>
        );
      })}
    </>
  );
});


/** 代码块右键菜单：模块级单例注册，避免每个代码块重复注册同名命令。 */
const codeMenuTarget: { current: { code: string; selectionText: string } | null } = { current: null };
let codeMenuCommandsRegistered = false;
function ensureCodeMenuCommands(): void {
  if (codeMenuCommandsRegistered) return;
  codeMenuCommandsRegistered = true;
  registerCommands([
    {
      id: "ag.codeblock.copy_selection",
      label: "复制所选代码",
      category: "edit",
      scope: "agent",
      shortcut: "Mod+C",
      when: (ctx) => Boolean(ctx.selectionText),
      contextMenus: [{ surface: "agent.codeblock", group: "copy", order: 10 }],
      run: () => {
        const text = codeMenuTarget.current?.selectionText ?? "";
        if (text) void navigator.clipboard?.writeText(text);
      },
    },
    {
      id: "ag.codeblock.copy_all",
      label: "复制全部代码",
      category: "edit",
      scope: "agent",
      contextMenus: [{ surface: "agent.codeblock", group: "copy", order: 20 }],
      run: () => {
        const text = codeMenuTarget.current?.code ?? "";
        if (text) void navigator.clipboard?.writeText(text);
      },
    },
  ]);
}

export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  streaming = false,
}: {
  code: string;
  language?: string;
  streaming?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const visible = useViewportVisible(wrapRef);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const [codeMenu, setCodeMenu] = useState<{ x: number; y: number; selectionText: string } | null>(null);

  useEffect(() => {
    ensureCodeMenuCommands();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const openCodeMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const selection = window.getSelection();
    const selectionText = selection
      && selection.anchorNode
      && wrapRef.current?.contains(selection.anchorNode)
      ? selection.toString()
      : "";
    codeMenuTarget.current = { code, selectionText };
    setCodeMenu({ x: event.clientX, y: event.clientY, selectionText });
  };

  const normalizedLang = language ? (LANG_ALIASES.get(language.toLowerCase()) ?? "") : "";

  // 32 行分桶：以原始字符串传参，未闭合围栏流式增长时前面已冻结桶的值严格相等，memo 真正命中。
  const lineGroups = useMemo(() => {
    const lines = code.split("\n");
    const groups: string[] = [];
    for (let i = 0; i < lines.length; i += STREAMING_LINE_GROUP_SIZE) {
      groups.push(lines.slice(i, i + STREAMING_LINE_GROUP_SIZE).join("\n"));
    }
    return groups;
  }, [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  };

  const shouldHighlight = !streaming && visible && Boolean(normalizedLang);

  return (
    <div
      className="msg-codeblock"
      ref={wrapRef}
      data-streaming={streaming ? "true" : "false"}
      onContextMenu={openCodeMenu}
    >
      <div className="msg-code-head">
        <span className="msg-code-lang">{language || "text"}</span>
        <button
          type="button"
          className={`msg-code-copy${copied ? " is-copied" : ""}`}
          aria-label="复制代码"
          onClick={() => void handleCopy()}
        >
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre className="msg-pre msg-pre-code">
        <code className={language ? `language-${language}` : undefined}>
          {lineGroups.map((groupText, idx) => (
            <HighlightedLineGroup
              key={idx}
              text={groupText}
              lang={normalizedLang}
              highlighted={shouldHighlight}
              isLastGroup={idx === lineGroups.length - 1}
            />
          ))}
        </code>
      </pre>
      {codeMenu && (
        <SurfaceContextMenu
          surface="agent.codeblock"
          context={{ selectionText: codeMenu.selectionText }}
          x={codeMenu.x}
          y={codeMenu.y}
          onClose={() => setCodeMenu(null)}
          ariaLabel="代码操作"
        />
      )}
    </div>
  );
});
