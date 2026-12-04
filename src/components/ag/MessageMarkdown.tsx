import { Children, isValidElement, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { Components } from "react-markdown";
import { CodeBlock } from "./CodeBlock";
import { handleCopyKatexAsTex, MathFormula, renderInlineMathText, splitDisplayMathSegments } from "./MessageMath";
import { SecretMaskedText } from "./SecretMask";
import { useResolvedTheme } from "../../store/themeStore";

const REMARK_PLUGINS: [typeof remarkGfm, { singleTilde: boolean }][] = [[remarkGfm, { singleTilde: false }]];

/** sanitize 白名单（rehype-sanitize 默认 schema + 保留语言类名；GFM 表格标签默认已含）。 */
const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className"],
  },
};

const REHYPE_PLUGINS: [typeof rehypeSanitize, typeof schema][] = [[rehypeSanitize, schema]];

/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-012
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * term_ref: TERM-AG-011
 * boundary: in=AssistantMessageText | out=sanitizedMarkdownElements | effect=memory | caller_context=messageFlowRender | does_not=execute_raw_HTML_or_allow_webview_navigation | consumer=BR-AG-UI-001
 */
const MemoMarkdownBlock = memo(function MemoMarkdownBlock({
  content,
  streaming,
  mathEnabled,
}: {
  content: string;
  streaming: boolean;
  mathEnabled: boolean;
}) {
  const components = useMemo(() => createComponents(streaming, mathEnabled), [streaming, mathEnabled]);
  const mathSegments = useMemo(
    () => (mathEnabled ? splitDisplayMathSegments(content) : null),
    [content, mathEnabled],
  );

  if (mathSegments && (mathSegments.length > 1 || mathSegments[0]?.kind === "math_display")) {
    return (
      <>
        {mathSegments.map((seg, idx) =>
          seg.kind === "math_display" ? (
            <MathFormula key={`dm-${idx}`} tex={seg.tex} display />
          ) : (
            <ReactMarkdown
              key={`md-${idx}`}
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={REHYPE_PLUGINS}
              components={components}
            >
              {seg.text}
            </ReactMarkdown>
          ),
        )}
      </>
    );
  }

  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      components={components}
    >
      {content}
    </ReactMarkdown>
  );
});

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING_RE = /^\s{0,3}#{1,6}\s/;
const DISPLAY_MATH_DOLLAR_RE = /^\s*\$\$\s*$/;
const DISPLAY_MATH_BRACKET_OPEN_RE = /^\s*\\\[\s*$/;
const DISPLAY_MATH_BRACKET_CLOSE_RE = /^\s*\\\]\s*$/;
const MATH_CODE_FENCE_RE = /^```(?:math|latex|tex)\b/m;

/** 单块超过该长度时，只在标题/围栏这类可中断段落的安全边界再切分，避免末块无限增长。 */
const STREAM_BLOCK_SPLIT_CHARS = 2000;
/** 超长末块的最大重解析间隔：常规长度仍逐片更新，只有长块降频以控制解析成本。 */
const STREAM_LIVE_BLOCK_INTERVAL_MS = 120;
/** 达到该长度才启用末块节流，避免常规回答出现可见延迟。 */
const STREAM_LIVE_BLOCK_MIN_CHARS = 2000;

/**
 * 轻量块级增量切分：流式输出时按空行切分顶层块，绝不在围栏代码块（``` / ~~~）
 * 或跨行块级公式（$$ / \[）内部切开；已完成的冻结块被 React.memo 缓存，
 * 每个新 token 仅重解析末尾正在生长的 1 个块，消除长文 O(N²) 卡顿。
 */
function splitStreamingMarkdownBlocks(source: string): string[] {
  const lines = source.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let currentChars = 0;
  let fence: { ch: "`" | "~"; len: number } | null = null;
  let displayMath: "$$" | "\\[" | null = null;

  const pushBlock = () => {
    if (current.length === 0) return;
    blocks.push(current.join("\n"));
    current = [];
    currentChars = 0;
  };

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);
    // 超长块只在安全边界（标题/新围栏）处切开；两段分别解析与整段解析的渲染语义一致。
    const atSafeBoundary = !fence && !displayMath && (HEADING_RE.test(line) || fenceMatch !== null);
    if (currentChars >= STREAM_BLOCK_SPLIT_CHARS && atSafeBoundary) {
      pushBlock();
    }

    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as "`" | "~";
      if (!fence) {
        fence = { ch, len: marker.length };
      } else if (fence.ch === ch && marker.length >= fence.len && line.trim().length === marker.length) {
        fence = null;
      }
      current.push(line);
      currentChars += line.length + 1;
      continue;
    }

    if (!fence) {
      const closesDisplayMath = displayMath === "$$"
        ? DISPLAY_MATH_DOLLAR_RE.test(line)
        : displayMath === "\\["
          ? DISPLAY_MATH_BRACKET_CLOSE_RE.test(line)
          : false;
      if (displayMath && closesDisplayMath) {
        displayMath = null;
      } else if (!displayMath && (DISPLAY_MATH_DOLLAR_RE.test(line) || DISPLAY_MATH_BRACKET_OPEN_RE.test(line))) {
        displayMath = DISPLAY_MATH_DOLLAR_RE.test(line) ? "$$" : "\\[";
      } else if (!displayMath && line.trim() === "") {
        pushBlock();
        continue;
      }
    }

    current.push(line);
    currentChars += line.length + 1;
  }
  pushBlock();
  return blocks.length > 0 ? blocks : [source];
}

/** 仅当块内可能出现数学语法时启用 KaTeX，避免普通文本块的额外扫描成本。 */
function blockHasMath(block: string): boolean {
  return block.includes("$")
    || block.includes("\\(")
    || block.includes("\\[")
    || MATH_CODE_FENCE_RE.test(block);
}

/**
 * 末块节流：超长块按固定间隔提交新内容，其余情况直接透传。
 * 只节流“正在生长且已很长”的块，常规回答的逐片顺滑不受影响。
 */
function useStreamingBlockThrottle(value: string, enabled: boolean): string {
  const [settled, setSettled] = useState(value);
  const lastFlushRef = useRef(0);
  const latestRef = useRef(value);

  useEffect(() => {
    latestRef.current = value;
    if (!enabled) {
      lastFlushRef.current = 0;
      return;
    }
    const wait = Math.max(0, lastFlushRef.current + STREAM_LIVE_BLOCK_INTERVAL_MS - performance.now());
    const timer = window.setTimeout(() => {
      lastFlushRef.current = performance.now();
      setSettled(latestRef.current);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [value, enabled]);

  return enabled ? settled : value;
}

/** 末块独立渲染：块索引变化时 key 变化，节流状态随组件重建自然复位。 */
const LiveMarkdownBlock = memo(function LiveMarkdownBlock({
  content,
  streaming,
}: {
  content: string;
  streaming: boolean;
}) {
  const throttled = useStreamingBlockThrottle(
    content,
    streaming && content.length >= STREAM_LIVE_BLOCK_MIN_CHARS,
  );
  return (
    <MemoMarkdownBlock
      content={throttled}
      streaming={streaming}
      mathEnabled={blockHasMath(throttled)}
    />
  );
});

export const MessageMarkdown = memo(function MessageMarkdown({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const blocks = useMemo(() => splitStreamingMarkdownBlocks(content), [content]);
  const lastIndex = blocks.length - 1;
  // 分块树在流式与完成态保持一致：公式在块内即时渲染、结束时不再整树切换，避免闪烁与重排。
  return (
    <div className="msg-md" onCopy={handleCopyKatexAsTex}>
      {blocks.slice(0, lastIndex).map((block, index) => (
        <MemoMarkdownBlock
          key={index}
          content={block}
          streaming={false}
          mathEnabled={blockHasMath(block)}
        />
      ))}
      <LiveMarkdownBlock
        key={`live-${lastIndex}`}
        content={blocks[lastIndex] ?? ""}
        streaming={streaming}
      />
    </div>
  );
});

/** 链接仅允许 http/https，并阻止 Tauri WebView 内导航（BR-AG-UI-001）。 */
function SafeLink({ href, children, ...props }: { href?: string; children?: React.ReactNode } & React.ComponentPropsWithoutRef<"a">) {
  const safe = typeof href === "string" && /^https?:\/\//i.test(href);
  return (
    <a
      {...props}
      href={safe ? href : undefined}
      rel="noopener noreferrer"
      title={safe ? href : undefined}
      onClick={(event) => event.preventDefault()}
    >
      {children}
    </a>
  );
}

type MermaidTheme = "light" | "dark";

/** 聊天内 Mermaid 图主题：与 App 亮/深色令牌同源；切换主题时重新初始化并重绘。 */
function mermaidThemeVariables(theme: MermaidTheme): Record<string, string> {
  const dark = theme === "dark";
  const ink = dark ? "#E7EAE3" : "#2B302B";
  const surface = dark ? "#232621" : "#FBFAF5";
  const surface2 = dark ? "#2A2E29" : "#ECEDE6";
  const surface3 = dark ? "#30342F" : "#E2E5DB";
  const line = dark ? "#7A8175" : "#727A6F";
  const border = dark ? "#4A5048" : "#C3C9BC";
  const cluster = dark ? "#1E211D" : "#F7F5EF";
  const scale = dark
    ? ["#2E332D", "#3A2F28", "#2C3A31", "#37332A", "#33312E", "#2F332F", "#3A3630", "#34302B"]
    : ["#E3E7DC", "#F0E3D9", "#DFE8DF", "#EFE8D3", "#E4E0D6", "#E8E4DC", "#E3DED2", "#ECE6DA"];
  return {
    background: surface,
    fontFamily: '"IBM Plex Sans", "PingFang SC", "Noto Sans SC", sans-serif',
    fontSize: "12px",
    textColor: ink,
    lineColor: line,
    primaryColor: surface2,
    primaryTextColor: ink,
    primaryBorderColor: border,
    secondaryColor: surface3,
    secondaryTextColor: ink,
    secondaryBorderColor: border,
    tertiaryColor: cluster,
    tertiaryTextColor: ink,
    tertiaryBorderColor: border,
    nodeBorder: border,
    clusterBkg: cluster,
    clusterBorder: border,
    edgeLabelBackground: surface,
    cScale0: scale[0],
    cScale1: scale[1],
    cScale2: scale[2],
    cScale3: scale[3],
    cScale4: scale[4],
    cScale5: scale[5],
    cScale6: scale[6],
    cScale7: scale[7],
    cScaleLabel0: ink,
    cScaleLabel1: ink,
    cScaleLabel2: ink,
    cScaleLabel3: ink,
    cScaleLabel4: ink,
    cScaleLabel5: ink,
    cScaleLabel6: ink,
    cScaleLabel7: ink,
  };
}

let mermaidInitializedTheme: MermaidTheme | null = null;

const MERMAID_MIN_SCALE = 0.4;
const MERMAID_MAX_SCALE = 3.0;
const MERMAID_ZOOM_STEP = 0.2;

function clampScale(next: number): number {
  return Math.min(MERMAID_MAX_SCALE, Math.max(MERMAID_MIN_SCALE, Math.round(next * 100) / 100));
}

function MermaidBlock({ code, streaming }: { code: string; streaming: boolean }) {
  const rawId = useId();
  const renderId = `binder-mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const resolvedTheme = useResolvedTheme();
  const [showSource, setShowSource] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ pointerId: number; startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, [code]);

  useEffect(() => {
    if (streaming || !code.trim()) return;
    let cancelled = false;
    setFailed(false);
    void import("mermaid")
      .then(async (mod) => {
        const mermaid = mod.default;
        if (mermaidInitializedTheme !== resolvedTheme) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: "base",
            themeVariables: mermaidThemeVariables(resolvedTheme),
          });
          mermaidInitializedTheme = resolvedTheme;
        }
        const out = await mermaid.render(renderId, code);
        if (!cancelled) setSvg(out.svg);
      })
      .catch(() => {
        if (!cancelled) {
          setSvg(null);
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, renderId, streaming, resolvedTheme]);

  const resetView = () => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    // 仅响应 Ctrl/Cmd + 滚轮（含触控板双指捏合），不劫持对话流正常纵向滚动
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.12 : -0.12;
    setScale((prev) => clampScale(prev + delta));
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOrigin.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseX: pan.x,
      baseY: pan.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOrigin.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    setPan({
      x: origin.baseX + (event.clientX - origin.startX),
      y: origin.baseY + (event.clientY - origin.startY),
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragOrigin.current?.pointerId === event.pointerId) {
      dragOrigin.current = null;
      setDragging(false);
    }
  };

  if (streaming) {
    return (
      <div className="msg-mermaid-card" role="status">
        <div className="msg-mermaid-bar">
          <span>Mermaid 图表</span>
        </div>
        <div className="msg-mermaid-pending">正在生成流程图…</div>
      </div>
    );
  }

  if (failed) {
    return (
      <pre className="msg-pre">
        <code className="language-mermaid">
          <span className="msg-code-lang">mermaid</span>
          {code}
        </code>
      </pre>
    );
  }

  return (
    <div className="msg-mermaid-card">
      <div className="msg-mermaid-bar">
        <span>图表</span>
        <div className="msg-mermaid-actions">
          {!showSource && svg && (
            <>
              <button
                type="button"
                className="msg-mermaid-zoom-btn"
                title="缩小"
                aria-label="缩小图表"
                disabled={scale <= MERMAID_MIN_SCALE}
                onClick={() => setScale((prev) => clampScale(prev - MERMAID_ZOOM_STEP))}
              >
                -
              </button>
              <button
                type="button"
                className="msg-mermaid-zoom-btn"
                title="重置缩放与位置"
                aria-label="重置图表缩放"
                onClick={resetView}
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className="msg-mermaid-zoom-btn"
                title="放大"
                aria-label="放大图表"
                disabled={scale >= MERMAID_MAX_SCALE}
                onClick={() => setScale((prev) => clampScale(prev + MERMAID_ZOOM_STEP))}
              >
                +
              </button>
            </>
          )}
          <button
            type="button"
            className="msg-mermaid-toggle"
            onClick={() => setShowSource((prev) => !prev)}
          >
            {showSource ? "图表" : "源码"}
          </button>
        </div>
      </div>
      {showSource || !svg ? (
        <pre className="msg-pre" style={{ margin: 0, border: "none" }}>
          <code className="language-mermaid">{code}</code>
        </pre>
      ) : (
        <div
          className={`msg-mermaid-viewport${dragging ? " is-dragging" : ""}`}
          title="拖拽平移 · ⌘/Ctrl + 滚轮缩放"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div
            className="msg-mermaid-canvas"
            style={{
              width: `${scale * 100}%`,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      )}
    </div>
  );
}

function enhanceTextChildren(children: ReactNode, mathEnabled: boolean): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child !== "string") return child;
    if (mathEnabled && (child.includes("$") || child.includes("\\("))) {
      return renderInlineMathText(child);
    }
    return <SecretMaskedText text={child} />;
  });
}

function createComponents(streaming: boolean, mathEnabled: boolean): Components {
  return {
    a: SafeLink,
    p({ children, ...props }) {
      return <p {...props}>{enhanceTextChildren(children, mathEnabled)}</p>;
    },
    li({ children, ...props }) {
      return <li {...props}>{enhanceTextChildren(children, mathEnabled)}</li>;
    },
    td({ children, ...props }) {
      return <td {...props}>{enhanceTextChildren(children, mathEnabled)}</td>;
    },
    table({ children, ...props }) {
      return (
        <div className="msg-table-wrap">
          <table {...props}>{children}</table>
        </div>
      );
    },
    pre({ children }) {
      const child = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
      const className = child?.props?.className ?? "";
      if (child && /\blanguage-mermaid\b/.test(className)) {
        const code = String(child.props.children ?? "").replace(/\n$/, "");
        return <MermaidBlock code={code} streaming={streaming} />;
      }
      if (child && /\blanguage-(?:math|latex|tex)\b/i.test(className)) {
        const code = String(child.props.children ?? "").replace(/\n$/, "");
        if (mathEnabled) return <MathFormula tex={code} display />;
        return <CodeBlock code={code} language="math" streaming />;
      }
      if (child) {
        const match = /language-([\w-]+)/.exec(className);
        const code = String(child.props.children ?? "").replace(/\n$/, "");
        return <CodeBlock code={code} language={match?.[1]} streaming={streaming} />;
      }
      return <pre className="msg-pre">{children}</pre>;
    },
    code({ className, children, ...props }) {
      const rawText = !className && typeof children === "string" ? children.trim() : "";
      const xlsxRefMatch = rawText
        ? /^(?:'([^']+)'|([A-Za-z0-9_\u4e00-\u9fa5]+))!([A-Z]{1,3}\d{1,7}(?::[A-Z]{1,3}\d{1,7})?)$/.exec(rawText)
        : null;
      if (xlsxRefMatch) {
        const sheetName = xlsxRefMatch[1] ?? xlsxRefMatch[2];
        const rangeA1 = xlsxRefMatch[3];
        const triggerJump = () => {
          window.dispatchEvent(
            new CustomEvent("binder:xlsx-jump-ref", { detail: { sheetName, rangeA1 } }),
          );
        };
        return (
          <code
            className="msg-xlsx-ref"
            role="button"
            tabIndex={0}
            title={`定位至工作表 ${sheetName}!${rangeA1}`}
            onClick={triggerJump}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                triggerJump();
              }
            }}
            style={{
              cursor: "pointer",
              color: "var(--rust, #C24A2A)",
              textDecoration: "underline",
              textDecorationStyle: "dotted",
              textUnderlineOffset: "2px",
            }}
            {...props}
          >
            {children}
          </code>
        );
      }
      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    },
  };
}
