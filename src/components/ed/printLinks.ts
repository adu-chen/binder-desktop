/**
 * PDF 打印导出内部链接注入器（Wave 4c · ED-EDIT）。
 * macOS WKWebView 原生 `window.print()` →「存储为 PDF」会自动把页面内 `<a href="#id">` 与
 * 目标元素 `id` 编译为 PDF 可点击内部跳转链接（GoTo annotation）。
 * 本模块仅在打印瞬间无痕补写标题 `id` 并为 `.ed-toc-entry` 目录行包裹 `<a href="#...">`，
 * 打印结束后立即无痕还原 DOM，不触碰 ProseMirror LogicalState。
 */

function makeAnchorId(blockId: string): string {
  return `binder-anchor-${blockId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

function normalizeHeadingText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * @GOV
 * codes: BR-ED-DATA-003-EFFECT-ED-ED-EDIT-101
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=editorDomRootElement | out=printLinkRestoreCallback | does_not=mutate_prosemirror_state_or_write_disk
 */
export function preparePrintInternalLinks(root: HTMLElement | null | undefined): () => void {
  if (!root) return () => undefined;

  const addedIds: HTMLElement[] = [];
  const wrappedLinks: Array<{ entry: HTMLElement; link: HTMLAnchorElement }> = [];

  const headingByBlockId = new Map<string, string>();
  const headingByText = new Map<string, string>();

  const headings = root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6");
  headings.forEach((heading, idx) => {
    const blockId = heading.getAttribute("data-block-id") ?? `heading_${idx + 1}`;
    let anchorId = heading.id;
    if (!anchorId) {
      anchorId = makeAnchorId(blockId);
      heading.id = anchorId;
      addedIds.push(heading);
    }
    headingByBlockId.set(blockId, anchorId);
    const text = normalizeHeadingText(heading.textContent ?? "");
    if (text && !headingByText.has(text)) {
      headingByText.set(text, anchorId);
    }
  });

  const tocEntries = root.querySelectorAll<HTMLElement>(".ed-toc-entry");
  tocEntries.forEach((entry) => {
    if (entry.querySelector("a.ed-print-toc-link")) return;
    const explicitTarget =
      entry.getAttribute("data-toc-block-id")
      ?? entry.getAttribute("data-target-block-id")
      ?? entry.getAttribute("data-block-id");

    let targetId = explicitTarget ? headingByBlockId.get(explicitTarget) : undefined;
    if (!targetId) {
      const labelEl = entry.querySelector<HTMLElement>(".ed-toc-text");
      const rawText = normalizeHeadingText((labelEl ?? entry).textContent ?? "");
      // 去除目录末尾页码数字，匹配标题正文
      const stripped = rawText.replace(/\s+\d+$/, "").trim();
      targetId = headingByText.get(rawText) ?? headingByText.get(stripped);
    }
    if (!targetId) return;

    const link = document.createElement("a");
    link.className = "ed-print-toc-link";
    link.setAttribute("href", `#${targetId}`);
    while (entry.firstChild) {
      link.appendChild(entry.firstChild);
    }
    entry.appendChild(link);
    wrappedLinks.push({ entry, link });
  });

  return () => {
    for (const { entry, link } of wrappedLinks) {
      while (link.firstChild) {
        entry.insertBefore(link.firstChild, link);
      }
      link.remove();
    }
    for (const heading of addedIds) {
      heading.removeAttribute("id");
    }
  };
}
