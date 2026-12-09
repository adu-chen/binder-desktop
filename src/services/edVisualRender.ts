/**
 * 受控视觉资产离屏渲染器（Phase 2B）：
 * - 接收 Agent 提交的受限 Mermaid 或受限 SVG 源码
 * - 严格安全清洗（禁止 script / foreignObject / 事件属性 / 外部 URL）
 * - 本地离线渲染为 @2x 高清 PNG data URL（无 Canvas 能力的测试环境平滑回退为 SVG data URL）
 * - 供 image_ops(insert_visual) 插入 ResizableImage 并携带 visualKind/visualSpec 持久化往返 DOCX
 */

export type RenderableVisualKind = "mermaid" | "svg" | "abc";
export type MermaidTheme = "default" | "neutral" | "forest" | "base" | "dark";
export type MermaidFlowDirection = "TD" | "LR" | "RL" | "BT";

export const ABC_SCORE_TEMPLATES: ReadonlyArray<{
  id: string;
  label: string;
  desc: string;
  alt: string;
  spec: string;
}> = [
  {
    id: "twinkle",
    label: "小星星（带歌词）",
    desc: "C 大调 4/4 拍 · 单声部与中文歌词",
    alt: "小星星五线谱",
    spec: `X:1
T:小星星
M:4/4
L:1/4
Q:1/4=108
K:C
C C G G | A A G2 | F F E E | D D C2 |
w:一 闪 一 闪 亮 晶 晶， 满 天 都 是 小 星 星。
G G F F | E E D2 | G G F F | E E D2 |]
w:挂 在 天 空 放 光 明， 好 像 许 多 小 眼 睛。`,
  },
  {
    id: "piano-grand",
    label: "钢琴双手大谱表",
    desc: "高音旋律 + 低音分解和弦伴奏",
    alt: "钢琴双手练习曲",
    spec: `X:1
T:C 大调钢琴小品
M:4/4
L:1/8
Q:1/4=96
%%staves {1 2}
V:1 clef=treble
V:2 clef=bass
K:C
[V:1] e4 d2 c2 | d4 G4 | A2 c2 B2 d2 | c8 |]
[V:2] C,G,CG, C,G,CG, | G,,D,B,D, G,,D,B,D, | F,,C,A,C, G,,D,B,D, | C,G,C6 |]`,
  },
  {
    id: "guitar-chords",
    label: "吉他和弦弹唱谱",
    desc: "和弦标记 + 旋律 + 反复记号",
    alt: "吉他和弦弹唱谱",
    spec: `X:1
T:夏日和弦进行
M:4/4
L:1/4
Q:1/4=112
K:C
|: "C"E G c B | "Am"A c E2 | "F"F A c A | "G"G B d2 :|
"C"e2 d c | "G"B2 A G | "F"A c "G"B d | "C"c4 |]`,
  },
  {
    id: "ode-to-joy",
    label: "欢乐颂（经典旋律）",
    desc: "附点节奏 + 经典四乐句结构",
    alt: "欢乐颂五线谱",
    spec: `X:1
T:欢乐颂
C:L. v. Beethoven
M:4/4
L:1/4
Q:1/4=116
K:C
E E F G | G F E D | C C D E | E3/2 D/ D2 |
E E F G | G F E D | C C D E | D3/2 C/ C2 |]`,
  },
  {
    id: "duet",
    label: "二声部视唱合唱",
    desc: "双声部卡农与和声训练",
    alt: "二声部视唱练习",
    spec: `X:1
T:二声部视唱练习
M:3/4
L:1/4
Q:1/4=100
%%staves 1 2
V:1 name="S" clef=treble
V:2 name="A" clef=treble
K:G
[V:1] G B d | c B A | B d g | f3 |
[V:2] D G B | A G F | G B d | A3 |
[V:1] e d c | B A G | A B A | G3 |]
[V:2] c B A | G F E | F G F | G3 |]`,
  },
  {
    id: "blank-staff",
    label: "空白五线谱",
    desc: "4 小节标准空白谱表（可打印手写）",
    alt: "空白五线谱",
    spec: `X:1
T:五线谱练习纸
M:4/4
L:1/4
K:C
x4 | x4 | x4 | x4 |
x4 | x4 | x4 | x4 |]`,
  },
];

export const MERMAID_THEMES: ReadonlyArray<{ value: MermaidTheme; label: string }> = [
  { value: "default", label: "默认蓝" },
  { value: "neutral", label: "极简灰" },
  { value: "forest", label: "森林绿" },
  { value: "base", label: "商务基调" },
  { value: "dark", label: "暗夜深色" },
];

export const MERMAID_TEMPLATES: ReadonlyArray<{
  id: string;
  label: string;
  alt: string;
  spec: string;
}> = [
  {
    id: "flowchart",
    label: "流程图",
    alt: "业务流程图",
    spec: "flowchart TD\n  A[需求确认] --> B{方案评审}\n  B -->|通过| C[开发实现]\n  B -->|修改| A\n  C --> D[测试发布]",
  },
  {
    id: "sequence",
    label: "时序图",
    alt: "系统时序图",
    spec: "sequenceDiagram\n  participant U as 用户\n  participant A as 客户端\n  participant S as 服务端\n  U->>A: 发起请求\n  A->>S: 校验并提交\n  S-->>A: 返回结果\n  A-->>U: 刷新界面",
  },
  {
    id: "architecture",
    label: "架构图",
    alt: "系统架构图",
    spec: "flowchart LR\n  UI[桌面客户端] --> GW[API 网关]\n  GW --> Auth[认证服务]\n  GW --> Core[核心引擎]\n  Core --> DB[(本地存储)]",
  },
  {
    id: "mindmap",
    label: "思维导图",
    alt: "主题思维导图",
    spec: "mindmap\n  root((核心主题))\n    目标拆解\n      短期里程碑\n      长期规划\n    执行路径\n      方案设计\n      验证交付",
  },
  {
    id: "gantt",
    label: "甘特图",
    alt: "项目排期甘特图",
    spec: "gantt\n  title 项目排期\n  dateFormat YYYY-MM-DD\n  section 设计\n  需求评审 :a1, 2026-01-01, 5d\n  技术方案 :after a1, 5d\n  section 研发\n  核心实现 :2026-01-11, 10d",
  },
];

const MERMAID_INIT_THEME_RE = /^%%\{init:\s*\{[^}]*'theme'\s*:\s*'(default|neutral|forest|base|dark)'[^}]*\}\}%%\s*\n?/i;
const MERMAID_FLOW_DIR_RE = /^((?:%%\{[^\n]*\}%%\s*\n)*\s*(?:flowchart|graph)\s+)(TD|TB|LR|RL|BT)\b/i;

/** 读取 Mermaid 源码顶部的主题指令，未显式声明返回 "default"。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-450
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=NoInput | out=MermaidTheme | does_not=own_db_truth
 */
export function detectMermaidTheme(spec: string): MermaidTheme {
  const m = MERMAID_INIT_THEME_RE.exec(spec.trimStart());
  return (m?.[1]?.toLowerCase() as MermaidTheme) ?? "default";
}

/** 写入或更新 Mermaid 源码顶部的主题指令（持久化于 visualSpec，天然支持 DOCX 往返）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-497
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=MermaidTheme | out=MermaidThemeSet | effect=memory | does_not=own_db_truth
 */
export function setMermaidTheme(spec: string, theme: MermaidTheme): string {
  const stripped = spec.replace(MERMAID_INIT_THEME_RE, "");
  if (theme === "default") return stripped;
  return `%%{init: {'theme': '${theme}'}}%%\n${stripped}`;
}

/** 读取 flowchart/graph 类型的布局方向；非流程图返回 null。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-QUERY-ED-ED-EDIT-451
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=NoInput | out=MermaidDirection | does_not=own_db_truth
 */
export function detectMermaidDirection(spec: string): MermaidFlowDirection | null {
  const m = MERMAID_FLOW_DIR_RE.exec(spec);
  if (!m) return null;
  const dir = m[2].toUpperCase();
  return dir === "TB" ? "TD" : (dir as MermaidFlowDirection);
}

/** 替换 flowchart/graph 的布局方向（TD / LR / RL / BT）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-498
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=MermaidDirection | out=MermaidDirectionSet | effect=memory | does_not=own_db_truth
 */
export function setMermaidDirection(spec: string, dir: MermaidFlowDirection): string {
  if (!MERMAID_FLOW_DIR_RE.test(spec)) return spec;
  return spec.replace(MERMAID_FLOW_DIR_RE, `$1${dir}`);
}

export interface VisualRenderResult {
  ok: true;
  dataUrl: string;
  svgMarkup: string;
  width: number;
  height: number;
}

export interface VisualRenderError {
  ok: false;
  reason: string;
}

const MAX_VISUAL_SPEC_BYTES = 32_768;
const MAX_RENDERED_SVG_BYTES = 512_000;
const DEFAULT_WIDTH_PX = 520;
const DEFAULT_HEIGHT_PX = 320;

let mermaidInitialized = false;
let renderSeq = 0;

/** 严格清洗受限 SVG：拒绝脚本、外部引用、事件处理器与 foreignObject。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-343
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawSvgMarkup | out=SanitizedSvgMarkup | does_not=own_decision
 */
export function sanitizeSvgMarkup(
  rawSvg: string,
  maxBytes = MAX_VISUAL_SPEC_BYTES,
): { ok: true; svg: string } | { ok: false; reason: string } {
  const trimmed = rawSvg.trim();
  if (!trimmed) return { ok: false, reason: "ED_VISUAL_SPEC_EMPTY" };
  if (trimmed.length > maxBytes) return { ok: false, reason: "ED_VISUAL_SPEC_TOO_LARGE" };
  const lower = trimmed.toLowerCase();
  if (!lower.includes("<svg") || !lower.includes("</svg>")) {
    return { ok: false, reason: "ED_VISUAL_SVG_INVALID_ROOT" };
  }
  const forbiddenPatterns = [
    /<script\b/i,
    /<foreignobject\b/i,
    /<iframe\b/i,
    /<object\b/i,
    /<embed\b/i,
    /\bon[a-z]+\s*=/i,
    /javascript\s*:/i,
    /\b(?:xlink:)?href\s*=\s*["']\s*https?:/i,
    /url\(\s*["']?\s*https?:/i,
  ];
  for (const pattern of forbiddenPatterns) {
    if (pattern.test(trimmed)) {
      return { ok: false, reason: "ED_VISUAL_SVG_UNSAFE_CONTENT" };
    }
  }
  const withXmlns = /xmlns\s*=/i.test(trimmed)
    ? trimmed
    : trimmed.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { ok: true, svg: withXmlns };
}

function parseSvgDimensions(svg: string, fallbackWidth: number): { width: number; height: number } {
  const vbMatch = /viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(svg);
  if (vbMatch) {
    const vw = Number.parseFloat(vbMatch[1]);
    const vh = Number.parseFloat(vbMatch[2]);
    if (Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0) {
      const ratio = vh / vw;
      const width = Math.max(120, Math.min(1200, Math.round(fallbackWidth || vw)));
      const height = Math.max(80, Math.min(1600, Math.round(width * ratio)));
      return { width, height };
    }
  }
  const wMatch = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(svg);
  const hMatch = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(svg);
  const w = wMatch ? Number.parseFloat(wMatch[1]) : fallbackWidth || DEFAULT_WIDTH_PX;
  const h = hMatch ? Number.parseFloat(hMatch[1]) : Math.round(w * (DEFAULT_HEIGHT_PX / DEFAULT_WIDTH_PX));
  return {
    width: Math.max(120, Math.min(1200, Math.round(Number.isFinite(w) && w > 0 ? w : DEFAULT_WIDTH_PX))),
    height: Math.max(80, Math.min(1600, Math.round(Number.isFinite(h) && h > 0 ? h : DEFAULT_HEIGHT_PX))),
  };
}

function svgToBase64DataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

async function rasterizeSvgToPngDataUrl(
  svg: string,
  width: number,
  height: number,
  dpr = 2,
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return null;

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const svgUrl = svgToBase64DataUrl(svg);

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = canvas.toDataURL("image/png");
        resolve(png.startsWith("data:image/png;base64,") ? png : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = svgUrl;
  });
}

/** 将 Mermaid、受限 SVG 或 ABC 乐谱源码离线渲染为高清 PNG data URL（无 Canvas 环境回退为 SVG data URL）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-API-ED-ED-EDIT-364
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=VisualAssetAndOptions | out=DataUrl | does_not=own_db_truth
 */
export async function renderVisualAssetToDataUrl(
  kind: RenderableVisualKind,
  spec: string,
  options?: { width?: number; visualTranspose?: number },
): Promise<VisualRenderResult | VisualRenderError> {
  const trimmed = spec.trim();
  if (!trimmed) return { ok: false, reason: "ED_VISUAL_SPEC_EMPTY" };
  if (trimmed.length > MAX_VISUAL_SPEC_BYTES) return { ok: false, reason: "ED_VISUAL_SPEC_TOO_LARGE" };

  let svgMarkup: string;
  if (kind === "svg") {
    const sanitized = sanitizeSvgMarkup(trimmed);
    if (!sanitized.ok) return sanitized;
    svgMarkup = sanitized.svg;
  } else if (kind === "abc") {
    if (typeof document === "undefined") {
      return { ok: false, reason: "ED_VISUAL_ABC_NO_DOM" };
    }
    const host = document.createElement("div");
    host.style.position = "fixed";
    host.style.left = "-20000px";
    host.style.top = "0";
    host.style.width = `${Math.max(420, options?.width ?? 580)}px`;
    document.body.append(host);
    try {
      const abcjs = await import("abcjs");
      const staffwidth = Math.max(360, (options?.width ?? 580) - 36);
      abcjs.renderAbc(host, trimmed, {
        staffwidth,
        paddingtop: 10,
        paddingbottom: 12,
        paddingleft: 14,
        paddingright: 14,
        ...(options?.visualTranspose ? { visualTranspose: options.visualTranspose } : {}),
      });
      const svgEl = host.querySelector("svg");
      if (!svgEl) return { ok: false, reason: "ED_VISUAL_ABC_RENDER_FAILED" };
      if (!svgEl.getAttribute("xmlns")) {
        svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      }
      const rawSvg = svgEl.outerHTML
        .replace(/<svg\b([^>]*)>/i, '<svg$1><rect width="100%" height="100%" fill="#FFFFFF"/>');
      const sanitized = sanitizeSvgMarkup(rawSvg, MAX_RENDERED_SVG_BYTES);
      if (!sanitized.ok) return sanitized;
      svgMarkup = sanitized.svg;
    } catch {
      return { ok: false, reason: "ED_VISUAL_ABC_RENDER_FAILED" };
    } finally {
      host.remove();
    }
  } else {
    try {
      const mod = await import("mermaid");
      const mermaid = mod.default;
      if (!mermaidInitialized) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "default",
          htmlLabels: false,
          flowchart: { htmlLabels: false },
          class: { htmlLabels: false },
          fontFamily: "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
        });
        mermaidInitialized = true;
      }
      const id = `binder-visual-${Date.now()}-${++renderSeq}`;
      const rendered = await mermaid.render(id, trimmed);
      // Mermaid v11 在部分图类型（如空边标签）仍可能输出空 <foreignObject .../> 占位，移除后走严格安全校验
      const cleanedMermaidSvg = rendered.svg
        .replace(/<foreignObject\b[^>]*>\s*(?:<div[^>]*>\s*<\/div>\s*)?<\/foreignObject>/gi, "")
        .replace(/<foreignObject\b[^>]*\/>/gi, "");
      const sanitized = sanitizeSvgMarkup(cleanedMermaidSvg, MAX_RENDERED_SVG_BYTES);
      if (!sanitized.ok) return sanitized;
      svgMarkup = sanitized.svg;
    } catch {
      return { ok: false, reason: "ED_VISUAL_MERMAID_RENDER_FAILED" };
    }
  }

  const { width, height } = parseSvgDimensions(svgMarkup, options?.width ?? DEFAULT_WIDTH_PX);
  const pngUrl = await rasterizeSvgToPngDataUrl(svgMarkup, width, height, 2);
  return {
    ok: true,
    dataUrl: pngUrl ?? svgToBase64DataUrl(svgMarkup),
    svgMarkup,
    width,
    height,
  };
}
