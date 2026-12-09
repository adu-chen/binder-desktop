/**
 * 脚注/尾注 OOXML 双向回写与包关系维护（DOCX 2.0 Phase 4b）。
 * 严格保留 separator / continuationSeparator 系统分隔符，并维护 footnoteRef / endnoteRef 自引用标记。
 */
import { nextNoteId, parseNotesXml, type NoteKind } from "./notes";

export interface NotePatchEntry {
  /** 缺省时自动分配下一个可用整数 id */
  id?: string;
  /** 支持 \n 换行表示多段脚注/尾注正文 */
  text: string;
}

export interface NotePartOverrides {
  upsert?: readonly NotePatchEntry[];
  deleteIds?: readonly string[];
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function noteTags(kind: NoteKind): {
  root: string;
  entry: string;
  refTag: string;
  refStyle: string;
  paraStyle: string;
} {
  if (kind === "footnote") {
    return {
      root: "w:footnotes",
      entry: "w:footnote",
      refTag: "w:footnoteRef",
      refStyle: "FootnoteReference",
      paraStyle: "FootnoteText",
    };
  }
  return {
    root: "w:endnotes",
    entry: "w:endnote",
    refTag: "w:endnoteRef",
    refStyle: "EndnoteReference",
    paraStyle: "EndnoteText",
  };
}

/** 生成符合 ECMA-376 最小规范（含 separator 与 continuationSeparator）的空脚注/尾注 XML。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-503
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=NoteKind | out=EmptyNotesXmlFragment | does_not=own_decision
 */
export function buildEmptyNotesXml(kind: NoteKind): string {
  const { root, entry } = noteTags(kind);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<${root} xmlns:w="${W_NS}">`
    + `<${entry} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></${entry}>`
    + `<${entry} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></${entry}>`
    + `</${root}>`
  );
}

function buildNoteEntryXml(kind: NoteKind, id: string, text: string): string {
  const { entry, refTag, refStyle, paraStyle } = noteTags(kind);
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const parasXml = lines
    .map((line, idx) => {
      const pPr = `<w:pPr><w:pStyle w:val="${paraStyle}"/></w:pPr>`;
      const refPrefix = idx === 0
        ? `<w:r><w:rPr><w:rStyle w:val="${refStyle}"/></w:rPr><${refTag}/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>`
        : "";
      const textRun = line
        ? `<w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`
        : "";
      return `<w:p>${pPr}${refPrefix}${textRun}</w:p>`;
    })
    .join("");
  return `<${entry} w:id="${escapeXml(id)}">${parasXml}</${entry}>`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-RB-ED-ED-EDIT-109, BR-ED-DATA-003-RB-ED-ED-EDIT-109
 * type: RB
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=notesXmlKindAndNotePatchEntry | out=updatedNotesXmlAndNoteId | does_not=remove_separator_entries_or_write_disk
 */
export function upsertNoteInXml(
  baseXml: string,
  kind: NoteKind,
  entry: NotePatchEntry,
): { xml: string; id: string } {
  const { root, entry: entryTag } = noteTags(kind);
  const source = baseXml && baseXml.includes(`</${root}>`) ? baseXml : buildEmptyNotesXml(kind);
  const id = entry.id && entry.id.trim() ? entry.id.trim() : nextNoteId(parseNotesXml(source, kind));
  const nextEntryXml = buildNoteEntryXml(kind, id, entry.text);

  // 精确匹配非 separator 的同 id 条目（避免误改 w:type="separator"）
  const existingRe = new RegExp(
    `<${entryTag}(?![^>]*\\bw:type=")[^>]*\\bw:id="${escapeRegExp(id)}"[^>]*>[\\s\\S]*?</${entryTag}>`,
  );
  if (existingRe.test(source)) {
    return { xml: source.replace(existingRe, nextEntryXml), id };
  }

  const closeTag = `</${root}>`;
  const closeIdx = source.lastIndexOf(closeTag);
  const xml = source.slice(0, closeIdx) + nextEntryXml + source.slice(closeIdx);
  return { xml, id };
}

/** 删除指定 id 的真实脚注/尾注条目（永不删除 separator / continuationSeparator）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-502
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=NotesXmlAndNoteId | out=NoteDeletedXmlFragment | does_not=own_decision
 */
export function deleteNoteInXml(baseXml: string, kind: NoteKind, id: string): string {
  const { entry: entryTag } = noteTags(kind);
  const re = new RegExp(
    `<${entryTag}(?![^>]*\\bw:type=")[^>]*\\bw:id="${escapeRegExp(id)}"[^>]*>[\\s\\S]*?</${entryTag}>`,
  );
  return baseXml.replace(re, "");
}

/** 确保 [Content_Types].xml 中已登记指定部件的 Override。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-501
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=ContentTypesXmlAndPartName | out=ContentTypesXmlWithOverride | does_not=own_decision
 */
export function ensureContentTypeOverride(
  contentTypesXml: string,
  partName: string,
  contentType: string,
): string {
  const normalizedPart = partName.startsWith("/") ? partName : `/${partName}`;
  if (contentTypesXml.includes(`PartName="${normalizedPart}"`)) {
    return contentTypesXml;
  }
  const closeIdx = contentTypesXml.lastIndexOf("</Types>");
  if (closeIdx === -1) return contentTypesXml;
  const override = `<Override PartName="${escapeXml(normalizedPart)}" ContentType="${escapeXml(contentType)}"/>`;
  return contentTypesXml.slice(0, closeIdx) + override + contentTypesXml.slice(closeIdx);
}

/** 确保 word/_rels/document.xml.rels 中已登记指定 Relationship。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-500
 * type:     UTIL
 * chain:    DOC-CONVERT
 * rules:    []
 * boundary: in=RelsXmlAndRelTarget | out=RelsXmlWithRelationship | does_not=own_decision
 */
export function ensureRelationship(
  relsXml: string,
  relType: string,
  target: string,
): string {
  if (relsXml.includes(`Type="${relType}"`)) {
    return relsXml;
  }
  let maxId = 0;
  const idRe = /\bId="rId(\d+)"/g;
  let m: RegExpExecArray | null;
  while ((m = idRe.exec(relsXml)) !== null) {
    const n = Number.parseInt(m[1], 10);
    if (n > maxId) maxId = n;
  }
  const nextRel = `<Relationship Id="rId${maxId + 1}" Type="${escapeXml(relType)}" Target="${escapeXml(target)}"/>`;
  const closeIdx = relsXml.lastIndexOf("</Relationships>");
  if (closeIdx === -1) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${nextRel}</Relationships>`;
  }
  return relsXml.slice(0, closeIdx) + nextRel + relsXml.slice(closeIdx);
}
