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

function formatOoxmlCommentDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return new Date().toISOString();
  if (trimmed.includes("T")) return trimmed;
  return `${trimmed.replace(" ", "T")}:00Z`;
}

function buildCommentParagraphsXml(text: string): string {
  const lines = text.split(/\r?\n/);
  return lines
    .map((line) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`)
    .join("");
}

/** 为批注及其回复分配稳定的 OOXML 数字 w:id，供 word/comments.xml 与正文 commentRangeStart/End 共享对齐。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-508
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=DocxCommentItemList | out=CommentIdMap | does_not=own_decision
 */
export function assignOoxmlCommentIds(
  comments: readonly DocxV2CommentItem[],
): Map<string, string> {
  const idMap = new Map<string, string>();
  let seq = 0;
  for (const item of comments) {
    seq += 1;
    idMap.set(item.id, String(seq));
    for (const reply of item.replies ?? []) {
      seq += 1;
      idMap.set(reply.id, String(seq));
    }
  }
  return idMap;
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-115, BR-ED-DATA-003-DATA-ED-ED-EDIT-115
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=docxV2CommentItems | out=validOoxmlWordCommentsXml | does_not=write_disk_or_mutate_dom
 */
export function buildCommentsXml(
  comments: readonly DocxV2CommentItem[],
  idMap?: ReadonlyMap<string, string>,
): string {
  const resolvedMap = idMap ?? assignOoxmlCommentIds(comments);
  let fallbackSeq = 0;
  const nodes: string[] = [];
  for (const item of comments) {
    fallbackSeq += 1;
    const id = escapeXml(resolvedMap.get(item.id) ?? String(fallbackSeq));
    const author = escapeXml(item.author || "审阅者");
    const date = escapeXml(formatOoxmlCommentDate(item.createdAt));
    const statusPrefix = item.resolved ? "[已解决] " : "";
    nodes.push(
      `<w:comment w:id="${id}" w:author="${author}" w:date="${date}">${buildCommentParagraphsXml(statusPrefix + item.text)}</w:comment>`,
    );
    for (const reply of item.replies ?? []) {
      fallbackSeq += 1;
      const replyId = escapeXml(resolvedMap.get(reply.id) ?? String(fallbackSeq));
      const replyAuthor = escapeXml(reply.author || "审阅者");
      const replyDate = escapeXml(formatOoxmlCommentDate(reply.createdAt));
      nodes.push(
        `<w:comment w:id="${replyId}" w:author="${replyAuthor}" w:date="${replyDate}">${buildCommentParagraphsXml(reply.text)}</w:comment>`,
      );
    }
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${nodes.join("")}</w:comments>`;
}

/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-507
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ContentTypesXmlAndRelsXml | out=ContentTypesAndRelsWithComments | does_not=own_decision
 */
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
