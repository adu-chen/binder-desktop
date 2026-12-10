/**
 * 函数图像生成器（SVG）：把表达式采样成折线，绘制坐标轴、刻度与曲线。
 *
 * 定位：作为"插入图片"的一种来源。生成结果可下载为 .svg 或经图片插入链写入文档；
 * 本模块只负责生成，不接触编辑器与文件系统。
 */

export interface FunctionPlotOptions {
  /** 表达式，变量为 x；如 "x^2"、"sin(x)"、"1/x"。 */
  expressions: string[];
  xMin: number;
  xMax: number;
  yMin?: number;
  yMax?: number;
  width?: number;
  height?: number;
  /** 采样点数，默认 480。 */
  samples?: number;
  /** 首条曲线颜色（hex，如 "#1D4ED8"）。 */
  strokeColor?: string;
  /** 曲线线条粗细（px，默认 2，范围 1–5）。 */
  strokeWidth?: number;
  /** 是否显示网格线，默认 true。 */
  showGrid?: boolean;
  /** 是否显示曲线图例，默认 false。 */
  showLegend?: boolean;
  /** 是否启用 1:1 等比例坐标轴（仅在 Y 范围自动时生效），默认 false。 */
  equalAspect?: boolean;
  /** 可选图像标题。 */
  title?: string;
}

type MathNode = (x: number) => number;

interface ExpressionToken {
  kind: "number" | "identifier" | "operator" | "lparen" | "rparen" | "comma";
  text: string;
}

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  log: Math.log,
  log10: Math.log10,
  log2: Math.log2,
  pow: Math.pow,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  min: Math.min,
  max: Math.max,
};

const MULTI_ARG_FUNCTIONS = new Set(["pow", "min", "max"]);

/** CSP 安全的表达式分词；不构造函数、不执行任意代码。 */
function tokenizeExpression(expression: string): ExpressionToken[] {
  const tokens: ExpressionToken[] = [];
  let cursor = 0;
  while (cursor < expression.length) {
    const rest = expression.slice(cursor);
    const char = expression[cursor]!;
    if (/\s/.test(char)) {
      cursor += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
      if (!match) throw new Error(`表达式包含非法字符：${expression}`);
      tokens.push({ kind: "number", text: match[0] });
      cursor += match[0].length;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      const match = /^[A-Za-z][A-Za-z0-9]*/.exec(rest);
      if (!match) throw new Error(`表达式包含非法字符：${expression}`);
      tokens.push({ kind: "identifier", text: match[0] });
      cursor += match[0].length;
      continue;
    }
    if (char === "*" && expression[cursor + 1] === "*") {
      tokens.push({ kind: "operator", text: "^" });
      cursor += 2;
      continue;
    }
    if ("+-*/^".includes(char)) {
      tokens.push({ kind: "operator", text: char });
      cursor += 1;
      continue;
    }
    if (char === "(") {
      tokens.push({ kind: "lparen", text: char });
      cursor += 1;
      continue;
    }
    if (char === ")") {
      tokens.push({ kind: "rparen", text: char });
      cursor += 1;
      continue;
    }
    if (char === ",") {
      tokens.push({ kind: "comma", text: char });
      cursor += 1;
      continue;
    }
    throw new Error(`表达式包含非法字符：${expression}`);
  }
  return tokens;
}

/** 把表达式编译为 f(x)。仅接受数学字符/常量/函数名，CSP 下不使用 eval/Function。 */
function compile(expression: string): (x: number) => number {
  const trimmed = expression.trim();
  if (!trimmed) throw new Error("表达式为空");
  const tokens = tokenizeExpression(trimmed);
  if (tokens.length === 0) throw new Error("表达式为空");

  let cursor = 0;
  const peek = (): ExpressionToken | undefined => tokens[cursor];
  const take = (): ExpressionToken | undefined => tokens[cursor++];
  const syntaxError = (): never => { throw new Error(`表达式无法解析：${expression}`); };

  const parseExpression = (): MathNode => parseAdditive();

  const parsePrimary = (): MathNode => {
    const token = take();
    if (!token) return syntaxError();
    if (token.kind === "number") {
      const value = Number(token.text);
      if (!Number.isFinite(value)) return syntaxError();
      return () => value;
    }
    if (token.kind === "identifier") {
      if (peek()?.kind === "lparen") {
        const fn = MATH_FUNCTIONS[token.text];
        if (!fn) throw new Error(`表达式包含不支持的函数：${token.text}`);
        take();
        const args: MathNode[] = [];
        if (peek()?.kind !== "rparen") {
          args.push(parseExpression());
          while (peek()?.kind === "comma") {
            take();
            args.push(parseExpression());
          }
        }
        if (take()?.kind !== "rparen") return syntaxError();
        if (MULTI_ARG_FUNCTIONS.has(token.text)) {
          if (token.text === "pow" ? args.length !== 2 : args.length < 1) return syntaxError();
        } else if (args.length !== 1) {
          return syntaxError();
        }
        return (x) => fn(...args.map((arg) => arg(x)));
      }
      if (token.text === "x") return (x) => x;
      if (token.text === "PI") return () => Math.PI;
      if (token.text === "E") return () => Math.E;
      throw new Error(`表达式包含不支持的标识符：${token.text}`);
    }
    if (token.kind === "lparen") {
      const node = parseExpression();
      if (take()?.kind !== "rparen") return syntaxError();
      return node;
    }
    return syntaxError();
  };

  const parsePower = (): MathNode => {
    const base = parsePrimary();
    if (peek()?.kind === "operator" && peek()?.text === "^") {
      take();
      const exponent = parseUnary();
      return (x) => Math.pow(base(x), exponent(x));
    }
    return base;
  };

  const parseUnary = (): MathNode => {
    const token = peek();
    if (token?.kind === "operator" && (token.text === "+" || token.text === "-")) {
      take();
      const node = parseUnary();
      return token.text === "-" ? (x) => -node(x) : node;
    }
    return parsePower();
  };

  const startsPrimary = (token: ExpressionToken | undefined): boolean =>
    token?.kind === "number" || token?.kind === "identifier" || token?.kind === "lparen";

  const parseMultiplicative = (): MathNode => {
    let left = parseUnary();
    for (;;) {
      const token = peek();
      if (token?.kind === "operator" && (token.text === "*" || token.text === "/")) {
        take();
        const right = parseUnary();
        const previous = left;
        left = token.text === "*"
          ? (x) => previous(x) * right(x)
          : (x) => previous(x) / right(x);
        continue;
      }
      // 兼容旧输入 2x / 2(x+1) 的隐式乘法。
      if (startsPrimary(token)) {
        const right = parseUnary();
        const previous = left;
        left = (x) => previous(x) * right(x);
        continue;
      }
      break;
    }
    return left;
  };

  const parseAdditive = (): MathNode => {
    let left = parseMultiplicative();
    for (;;) {
      const token = peek();
      if (token?.kind !== "operator" || (token.text !== "+" && token.text !== "-")) break;
      take();
      const right = parseMultiplicative();
      const previous = left;
      left = token.text === "+"
        ? (x) => previous(x) + right(x)
        : (x) => previous(x) - right(x);
    }
    return left;
  };

  const root = parseExpression();
  if (cursor !== tokens.length) return syntaxError();
  return (x: number) => {
    const value = root(x);
    return typeof value === "number" ? value : Number.NaN;
  };
}

function niceStep(span: number): number {
  const raw = span / 8;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const normalized = raw / magnitude;
  const step = normalized >= 5 ? 5 : normalized >= 2 ? 2 : 1;
  return step * magnitude;
}

const COLORS = ["#1D4ED8", "#C2410C", "#15803D", "#7C3AED", "#BE123C"];

/** 生成函数图像 SVG（含坐标轴、刻度与多条曲线）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-399
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FunctionPlotSpec | out=FunctionPlotSvgText | does_not=own_decision
 */
export function buildFunctionPlotSvg(options: FunctionPlotOptions): string {
  const width = options.width ?? 480;
  const height = options.height ?? 360;
  const samples = options.samples ?? 480;
  const xMin = options.xMin;
  const xMax = options.xMax;
  if (!(xMax > xMin)) throw new Error("x 范围无效：xMax 必须大于 xMin");
  const fns = options.expressions.map(compile);
  if (!fns.length) throw new Error("至少需要一个表达式");

  const xs: number[] = [];
  for (let index = 0; index <= samples; index += 1) {
    xs.push(xMin + ((xMax - xMin) * index) / samples);
  }
  const series = fns.map((fn) => xs.map((x) => fn(x)));

  const finite = series.flat().filter((value) => Number.isFinite(value));
  if (!finite.length) throw new Error("该表达式在给定范围内没有实数值");
  let yMin = options.yMin ?? Math.min(...finite);
  let yMax = options.yMax ?? Math.max(...finite);
  if (!(yMax > yMin)) {
    yMin -= 1;
    yMax += 1;
  } else {
    const pad = (yMax - yMin) * 0.08;
    if (options.yMin === undefined) yMin -= pad;
    if (options.yMax === undefined) yMax += pad;
  }

  const titleText = options.title?.trim() ?? "";
  const showGrid = options.showGrid !== false;
  const showLegend = options.showLegend === true;
  const strokeWidth = Math.max(1, Math.min(5, Number(options.strokeWidth) || 2));
  const primaryColor = options.strokeColor && /^#[0-9a-f]{6}$/i.test(options.strokeColor.trim())
    ? options.strokeColor.trim()
    : COLORS[0];
  const margin = { left: 44, right: 16, top: titleText ? 30 : 16, bottom: 32 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  if (options.equalAspect && options.yMin === undefined && options.yMax === undefined) {
    const targetYSpan = ((xMax - xMin) * plotH) / plotW;
    const yCenter = (yMin + yMax) / 2;
    yMin = yCenter - targetYSpan / 2;
    yMax = yCenter + targetYSpan / 2;
  }
  const toX = (x: number) => margin.left + ((x - xMin) / (xMax - xMin)) * plotW;
  const toY = (y: number) => margin.top + ((yMax - y) / (yMax - yMin)) * plotH;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Helvetica, Arial, sans-serif" font-size="11">`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  if (titleText) {
    const escTitle = titleText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    parts.push(`<text x="${(width / 2).toFixed(1)}" y="18" text-anchor="middle" font-size="13" font-weight="600" fill="#0F172A">${escTitle}</text>`);
  }

  // 网格与刻度
  const stepX = niceStep(xMax - xMin);
  const stepY = niceStep(yMax - yMin);
  const grid: string[] = [];
  for (let x = Math.ceil(xMin / stepX) * stepX; x <= xMax + 1e-9; x += stepX) {
    const px = toX(x);
    if (showGrid) {
      grid.push(`<line x1="${px.toFixed(1)}" y1="${margin.top}" x2="${px.toFixed(1)}" y2="${(margin.top + plotH).toFixed(1)}" stroke="#E5E7EB"/>`);
    }
    grid.push(`<text x="${px.toFixed(1)}" y="${(margin.top + plotH + 14).toFixed(1)}" text-anchor="middle" fill="#6B7280">${Number(x.toFixed(2))}</text>`);
  }
  for (let y = Math.ceil(yMin / stepY) * stepY; y <= yMax + 1e-9; y += stepY) {
    const py = toY(y);
    if (showGrid) {
      grid.push(`<line x1="${margin.left}" y1="${py.toFixed(1)}" x2="${(margin.left + plotW).toFixed(1)}" y2="${py.toFixed(1)}" stroke="#E5E7EB"/>`);
    }
    grid.push(`<text x="${(margin.left - 6).toFixed(1)}" y="${(py + 4).toFixed(1)}" text-anchor="end" fill="#6B7280">${Number(y.toFixed(2))}</text>`);
  }
  parts.push(...grid);

  // 坐标轴（越过 0 的位置）
  const axisY = yMin <= 0 && yMax >= 0 ? toY(0) : margin.top + plotH;
  const axisX = xMin <= 0 && xMax >= 0 ? toX(0) : margin.left;
  parts.push(`<line x1="${margin.left}" y1="${axisY.toFixed(1)}" x2="${(margin.left + plotW).toFixed(1)}" y2="${axisY.toFixed(1)}" stroke="#111827" stroke-width="1.2"/>`);
  parts.push(`<line x1="${axisX.toFixed(1)}" y1="${margin.top}" x2="${axisX.toFixed(1)}" y2="${(margin.top + plotH).toFixed(1)}" stroke="#111827" stroke-width="1.2"/>`);
  parts.push(`<text x="${(margin.left + plotW - 4).toFixed(1)}" y="${(axisY - 6).toFixed(1)}" text-anchor="end" fill="#111827">x</text>`);
  parts.push(`<text x="${(axisX + 6).toFixed(1)}" y="${(margin.top + 12).toFixed(1)}" fill="#111827">y</text>`);

  // 曲线：连续有效点连成路径，遇到 NaN/越界断开
  series.forEach((values, index) => {
    const color = index === 0 ? primaryColor : COLORS[index % COLORS.length];
    let path = "";
    let open = false;
    values.forEach((value, sampleIndex) => {
      if (!Number.isFinite(value) || value < yMin || value > yMax) {
        open = false;
        return;
      }
      const px = toX(xs[sampleIndex]);
      const py = toY(value);
      path += `${open ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)} `;
      open = true;
    });
    if (path) {
      parts.push(`<path d="${path.trim()}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round"/>`);
    }
  });

  // 可选图例（右上角半透明卡片）
  if (showLegend && options.expressions.length > 0) {
    const labels = options.expressions.map((expr) => {
      const clean = expr.trim();
      const short = clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
      return `y = ${short}`;
    });
    const maxChars = Math.max(...labels.map((l) => l.length), 6);
    const boxW = Math.min(plotW - 12, Math.max(76, maxChars * 6.4 + 28));
    const rowH = 16;
    const boxH = labels.length * rowH + 8;
    const boxX = margin.left + plotW - boxW - 6;
    const boxY = margin.top + 6;
    parts.push(`<g class="ed-fnplot-legend">`);
    parts.push(`<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="4" fill="#ffffff" fill-opacity="0.9" stroke="#E5E7EB"/>`);
    labels.forEach((label, index) => {
      const color = index === 0 ? primaryColor : COLORS[index % COLORS.length];
      const ly = boxY + 4 + index * rowH + 10;
      const escLabel = label.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      parts.push(`<line x1="${(boxX + 8).toFixed(1)}" y1="${(ly - 3).toFixed(1)}" x2="${(boxX + 20).toFixed(1)}" y2="${(ly - 3).toFixed(1)}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`);
      parts.push(`<text x="${(boxX + 25).toFixed(1)}" y="${ly.toFixed(1)}" fill="#1E293B" font-size="10">${escLabel}</text>`);
    });
    parts.push(`</g>`);
  }

  parts.push("</svg>");
  return parts.join("");
}

/** 简易统计：用于诊断与测试（是否含曲线、是否越界采样）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-400
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=FunctionPlotSpec | out=FunctionPlotStats | does_not=own_decision
 */
export function plotStats(svg: string): { paths: number; hasAxes: boolean } {
  return {
    paths: (svg.match(/<path /g) ?? []).length,
    hasAxes: svg.includes(">x<") && svg.includes(">y<"),
  };
}
