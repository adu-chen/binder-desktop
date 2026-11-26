import type { DocxV2CommentItem } from "./v2SessionStore";
import { ensureContentTypeOverride, ensureRelationship } from "./notesPatch";

export const COMMENTS_PART_PATH = "word/comments.xml";
export const COMMENTS_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml";
export const COMMENTS_REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-115, BR-ED-DATA-003-DATA-ED-ED-EDIT-115
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=docxV2CommentItems | out=validOoxmlWordCommentsXml | does_not=write_disk_or_mutate_dom
 */
export function buildCommentsXml(comments: readonly DocxV2CommentItem[]): string {
  const items = comments.map((item, idx) => {
    const id = escapeXml(String(idx + 1));
    const author = escapeXml(item.author || "审阅者");
    const date = escapeXml(
      item.createdAt.includes("T")
        ? item.createdAt
        : `${item.createdAt.replace(" ", "T")}:00Z`,
    );
    const body = item.quote
      ? `[${item.quote}] ${item.text}`
      : item.text;
    const statusPrefix = item.resolved ? "[已解决] " : "";
    return `<w:comment w:id="${id}" w:author="${author}" w:date="${date}"><w:p><w:r><w:t xml:space="preserve">${escapeXml(statusPrefix + body)}</w:t></w:r></w:p></w:comment>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${items.join("")}</w:comments>`;
}

export function ensureCommentsPackageEntries(
  contentTypesXml: string,
  relsXml: string,
): { contentTypesXml: string; relsXml: string } {
  return {
    contentTypesXml: ensureContentTypeOverride(
      contentTypesXml,
      `/${COMMENTS_PART_PATH}`,
      COMMENTS_CONTENT_TYPE,
    ),
    relsXml: ensureRelationship(relsXml, COMMENTS_REL_TYPE, "comments.xml"),
  };
}
