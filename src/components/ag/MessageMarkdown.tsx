import { Children, isValidElement, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { Components } from "react-markdown";
import { CodeBlock } from "./CodeBlock";
import { handleCopyKatexAsTex, MathFormula, renderInlineMathText, splitDisplayMathSegments } from "./MessageMath";
import { SecretMaskedText } from "./SecretMask";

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

/**
 * P2 轻量块级增量切分：流式输出时按空行切分顶层块，绝不在围栏代码块（``` / ~~~）内部切开；
 * 已完成的冻结块被 React.memo 缓存，每个新 token 仅重解析末尾正在生长的 1 个块，消除长文 O(N²) 卡顿。
 */
function splitStreamingMarkdownBlocks(source: string): string[] {
  const lines = source.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as "`" | "~";
      if (!fenceChar) {
        fenceChar = ch;
        fenceLen = marker.length;
      } else if (fenceChar === ch && marker.length >= fenceLen && line.trim().length === marker.length) {
        fenceChar = null;
        fenceLen = 0;
      }
      current.push(line);
      continue;
    }
    if (!fenceChar && line.trim() === "") {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }
  return blocks.length > 0 ? blocks : [source];
}

export const MessageMarkdown = memo(function MessageMarkdown({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const hasMathSyntax =
    !streaming
    && (
      content.includes("$")
      || content.includes("\\(")
      || content.includes("\\[")
      || /^```(?:math|latex|tex)\b/m.test(content)
    );
  const blocks = useMemo(
    () => (hasMathSyntax ? null : splitStreamingMarkdownBlocks(content)),
    [content, hasMathSyntax],
  );
  // 无数学公式的多块文档在流式与完成态保持一致的分块树，避免流结束时整树卸载重建导致 CodeBlock/Mermaid 闪烁。
  if (blocks && blocks.length > 1) {
    const lastIdx = blocks.length - 1;
    return (
      <div className="msg-md" onCopy={handleCopyKatexAsTex}>
        {blocks.map((block, index) => (
          <MemoMarkdownBlock
            key={index}
            content={block}
            streaming={streaming && index === lastIdx}
            mathEnabled={false}
          />
        ))}
      </div>
    );
  }
  return (
    <div className="msg-md" onCopy={handleCopyKatexAsTex}>
      <MemoMarkdownBlock content={content} streaming={streaming} mathEnabled={!streaming} />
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

let mermaidInitialized = false;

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
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: "base",
            themeVariables: {
              background: "#F8F5EC",
              fontFamily: '"IBM Plex Sans", "PingFang SC", "Noto Sans SC", sans-serif',
              fontSize: "12px",
              textColor: "#221F1A",
              lineColor: "#6E655B",
              primaryColor: "#EFEAE0",
              primaryTextColor: "#221F1A",
              primaryBorderColor: "#B8AEA0",
              secondaryColor: "#E6E2D8",
              secondaryTextColor: "#221F1A",
              secondaryBorderColor: "#C4BBB0",
              tertiaryColor: "#F4F1EA",
              tertiaryTextColor: "#221F1A",
              tertiaryBorderColor: "#C8C0B4",
              nodeBorder: "#B8AEA0",
              clusterBkg: "#F4F1EA",
              clusterBorder: "#C8C0B4",
              edgeLabelBackground: "#F8F5EC",
              // 思维导图 / 多分支图表的柔和暖纸色阶，与 Binder VI 协调
              cScale0: "#E8DFD1",
              cScale1: "#EFE1DA",
              cScale2: "#E2E9E2",
              cScale3: "#EFE6D2",
              cScale4: "#E6E2D8",
              cScale5: "#E8E3DC",
              cScale6: "#E4DDD2",
              cScale7: "#ECE5D8",
              cScaleLabel0: "#221F1A",
              cScaleLabel1: "#221F1A",
              cScaleLabel2: "#221F1A",
              cScaleLabel3: "#221F1A",
              cScaleLabel4: "#221F1A",
              cScaleLabel5: "#221F1A",
              cScaleLabel6: "#221F1A",
              cScaleLabel7: "#221F1A",
            },
          });
          mermaidInitialized = true;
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
  }, [code, renderId, streaming]);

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
