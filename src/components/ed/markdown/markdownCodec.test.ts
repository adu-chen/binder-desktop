/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import {
  parseMarkdownForEditing,
  serializeMarkdownDocument,
  serializeMarkdownFromHtml,
  type MarkdownSerializeResult,
} from "./markdownCodec";

// covers: BR-ED-DATA-006
// covers: BR-ED-DATA-009

const INLINE_MATH = String.raw`$\alpha + \beta = \gamma$`;
const BLOCK_MATH = String.raw`$$ \int_0^1 x^2 \, dx = \frac{1}{3} $$`;

/** 模拟含 LaTeX 公式的 Markdown 语料（mermaid-latex-code.md 同类结构）。 */
const FIXTURE = `# LaTeX 样例

第一段普通文本，用于验证编辑保存。

行内公式 ${INLINE_MATH} 保持不变。

${BLOCK_MATH}

\`\`\`mermaid
graph TD; A-->B;
\`\`\`

结尾段落。
`;

function parseOk(markdown: string) {
  const parsed = parseMarkdownForEditing(markdown);
  if (parsed.ok !== true) throw new Error(`parse failed: ${JSON.stringify(parsed)}`);
  return parsed.json;
}

function serializeOk(markdown: string): Extract<MarkdownSerializeResult, { ok: true }> {
  const result = serializeMarkdownDocument(parseOk(markdown));
  if (result.ok !== true) throw new Error(`serialize failed: ${JSON.stringify(result)}`);
  return result;
}

describe("Markdown Codec · LaTeX 公式透传（DEF-R2-P1-02）", () => {
  it("未编辑文档往返：行内/块级公式逐字保留，不被转义", () => {
    const result = serializeOk(FIXTURE);
    expect(result.markdown).toBe(FIXTURE);
    expect(result.markdown).toContain(INLINE_MATH);
    expect(result.markdown).toContain(BLOCK_MATH);
    expect(result.markdown).not.toContain(String.raw`\\alpha`);
    expect(result.markdown).not.toContain(String.raw`\_0^1`);
  });

  it("仅修改第 1 段后保存：未触碰的公式源码在输出中逐字节无损", () => {
    const json = parseOk(FIXTURE);
    const firstParagraph = json.content?.[1];
    expect(firstParagraph?.type).toBe("paragraph");
    const textNode = firstParagraph?.content?.[0];
    expect(textNode?.type).toBe("text");
    textNode.text = "第一段普通文本（已编辑）。";

    const result = serializeMarkdownDocument(json);
    expect(result.ok).toBe(true);
    if (result.ok !== true) return;

    // 逐字节等价：仅第 1 段变化，公式与其余内容原样保留（磁盘写入内容即此字符串）
    const expected = FIXTURE.replace(
      "第一段普通文本，用于验证编辑保存。",
      "第一段普通文本（已编辑）。",
    );
    expect(result.markdown).toBe(expected);
    expect(result.markdown).toContain(INLINE_MATH);
    expect(result.markdown).toContain(BLOCK_MATH);
    // 公式内 `\,` 不得被解析为转义逗号，`\` 与 `_` 不得被 Markdown 二次转义
    expect(result.markdown).not.toContain(String.raw`x^2 , dx`);
    expect(result.markdown).not.toContain(String.raw`\\int`);
    expect(result.markdown).not.toContain(String.raw`\_0`);
  });

  it("跨行 $$ 块公式往返逐字保留", () => {
    const source = `$$\n\\int_0^1 x \\, dx = \\frac{1}{3}\n$$\n`;
    const result = serializeOk(source);
    expect(result.markdown).toBe(source);
  });

  it("公式内的下划线与星号不被 Markdown 解析为强调或被转义", () => {
    const source = String.raw`公式 $a_1 * b_2 * c$ 与 $x_1 + y_2$ 均保持原文。` + "\n";
    const result = serializeOk(source);
    expect(result.markdown).toBe(source);
  });

  it("货币与未成对 $ 不误判为公式，也不引入额外转义", () => {
    const source = "价格是 $5 到 $10 之间，未成对 $ 号保持原样。\n";
    const result = serializeOk(source);
    expect(result.markdown).toBe(source);
  });

  it("后台 HTML 序列化路径（非活跃会话保存）同样保留公式原文", () => {
    const parsed = parseMarkdownForEditing(FIXTURE);
    if (parsed.ok !== true) throw new Error(`parse failed: ${JSON.stringify(parsed)}`);
    const result = serializeMarkdownFromHtml(parsed.html, FIXTURE);
    expect(result.ok).toBe(true);
    if (result.ok !== true) return;
    expect(result.markdown).toContain(INLINE_MATH);
    expect(result.markdown).toContain(BLOCK_MATH);
    expect(result.markdown).not.toContain(String.raw`\\alpha`);
  });

  it("代码块与行内代码中的 $...$ 保持原样", () => {
    const source = "`$a_b$` 与\n\n```md\n$x_1 \\, y$\n```\n";
    const result = serializeOk(source);
    expect(result.markdown).toContain("`$a_b$`");
    expect(result.markdown).toContain(String.raw`$x_1 \, y$`);
  });
});
