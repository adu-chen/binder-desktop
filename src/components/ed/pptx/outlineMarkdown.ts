/**
 * PPTX · Markdown 大纲 → `generate_outline_slides` op 的纯函数解析。
 *
 * 约定（与弹窗提示一致）：
 *   # 页面标题
 *   - 要点
 *   - 要点
 *   # 下一页
 * 空页（无标题且无要点）会被过滤；纯要点页在没有标题时被丢弃，避免生成无标题页。
 */

import type { PptxOp } from "../../../services/docServicePptx";

export interface OutlinePageDraft {
  title: string;
  bullets: string[];
}

const TITLE_RE = /^\s{0,3}#{1,6}(?:\s+(.*?))?\s*$/;
const BULLET_RE = /^\s{0,6}[-*+]\s+(.+?)\s*$/;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-414
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=OutlineMarkdownText | out=OutlineMarkdownModel | does_not=own_decision
 */
export function parseOutlineMarkdown(markdown: string): OutlinePageDraft[] {
  const pages: OutlinePageDraft[] = [];
  let current: OutlinePageDraft | null = null;

  for (const rawLine of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const title = TITLE_RE.exec(line);
    if (title) {
      const text = (title[1] ?? "").trim();
      if (current) pages.push(current);
      current = { title: text, bullets: [] };
      continue;
    }
    const bullet = BULLET_RE.exec(line);
    if (bullet && current) {
      const text = bullet[1]?.trim() ?? "";
      if (text) current.bullets.push(text);
      continue;
    }
    // 非结构化行：并到当前页的要点里，避免用户粘贴自然段时静默丢失。
    if (line.trim() && current) current.bullets.push(line.trim());
  }
  if (current) pages.push(current);

  return pages.filter((page) => page.title.trim().length > 0);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-415
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=OutlineMarkdownModel | out=OutlineSlidesOp | does_not=own_decision
 */
export function buildOutlineSlidesOp(
  pages: readonly OutlinePageDraft[],
  insertAfterSlidePart?: string,
): PptxOp | null {
  const slides = pages
    .map((page) => ({
      title: page.title.trim(),
      bullets: page.bullets.map((b) => b.trim()).filter(Boolean),
    }))
    .filter((page) => page.title.length > 0);
  if (slides.length === 0) return null;
  return {
    kind: "generate_outline_slides",
    slides,
    ...(insertAfterSlidePart ? { insertAfterSlidePart } : {}),
  };
}
