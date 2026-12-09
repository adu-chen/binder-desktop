/**
 * @GOV
 * codes:    BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-001-DATA-DOC-DOC-CONVERT-080, BR-ED-DATA-004-DATA-DOC-DOC-CONVERT-080
 * type:     DATA
 * chain:    DOC-CONVERT, ED-EDIT
 * rules:    BR-DOC-DATA-002, BR-ED-DATA-001, BR-ED-DATA-004
 * boundary: in=OoxmlParagraphXmlAndNonParaBlockEntries | out=StableCrossSessionBlockIdsAndCustomXmlAnchors | does_not=write_disk_or_mutate_dom
 */
/**
 * DOCX 2.0 跨会话 Block ID 持久化锚点编解码（BR-DOC-DATA-002 / BR-ED-DATA-001 / BR-ED-DATA-004）。
 *
 * - 段落/标题（`<w:p>`）：使用 ECMA-376 / MS-DOCX 标准 `w14:paraId`（8 位大写十六进制，
 *   非 00000000/FFFFFFFF），映射为 `b_p_<HEX8>`；Word/WPS 原生兼容且零视觉副作用。
 * - 非段落顶级块（表格、SDT、图表、形状、文本框、封面、目录、受保护对象等）：
 *   使用 ZIP 包内 `customXml/binder-anchors.xml` 持久化 `{ docxIndex, kind, blockId, fingerprint }`，
 *   重开时优先按 `docxIndex + kind` 精确匹配，若外部编辑导致索引漂移则按 `kind + fingerprint` 回退匹配。
 */

export const W14_NAMESPACE = "http://schemas.microsoft.com/office/word/2010/wordml";
export const BINDER_ANCHORS_PART_PATH = "customXml/binder-anchors.xml";
export const BINDER_ANCHORS_REL_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml";
export const BINDER_ANCHORS_CONTENT_TYPE = "application/xml";

export interface BinderAnchorEntry {
  docxIndex: number;
  kind: string;
  blockId: string;
  fingerprint: string;
  /** 表格跨会话持久化语义 ID（`tableId`，UDE Stage 1）；向后兼容可选字段。 */
  tableId?: string;
}

const PARA_BLOCK_ID_RE = /^b_p_([0-9A-Fa-f]{8})$/;
const VALID_HEX8_RE = /^[0-9A-Fa-f]{8}$/;

function isValidParaIdHex(hex: string): boolean {
  if (!VALID_HEX8_RE.test(hex)) return false;
  const upper = hex.toUpperCase();
  return upper !== "00000000" && upper !== "FFFFFFFF";
}

function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function toValidHex8(n: number): string {
  let v = n >>> 0;
  if (v === 0 || v === 0xffffffff) v = 0x1a2b3c4d;
  return v.toString(16).toUpperCase().padStart(8, "0");
}

function randomValidHex8(): string {
  const buf = new Uint32Array(1);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(buf);
    return toValidHex8(buf[0]);
  }
  return toValidHex8(Math.floor(Math.random() * 0xfffffffe) + 1);
}

/** 从 `<w:p ...>` 开标签中提取 `w14:paraId` 并映射为 `b_p_<HEX8>`。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-408
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParagraphXmlFragment | out=ParaBlockIdOrNull | does_not=own_decision
 */
export function extractParaBlockIdFromXml(xml: string | null | undefined): string | null {
  if (!xml) return null;
  const openTag = /<w:p(?:\s[^>]*)?>/.exec(xml)?.[0];
  if (!openTag) return null;
  const raw = /\bw14:paraId="([0-9A-Fa-f]{8})"/.exec(openTag)?.[1];
  if (!raw || !isValidParaIdHex(raw)) return null;
  return `b_p_${raw.toUpperCase()}`;
}

/** 将编辑器 `blockId` 转换为合法的 8 位大写十六进制 `w14:paraId`（同 ID 确定性映射，不冲突）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-365
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=BlockIdAndUsedParaIdSet | out=ParaIdHex | effect=memory | does_not=reuseRetiredBlockIdOrRenameExistingBlock
 */
export function blockIdToParaIdHex(
  blockId: string | null | undefined,
  usedParaIds?: Set<string>,
): string {
  const m = typeof blockId === "string" ? PARA_BLOCK_ID_RE.exec(blockId.trim()) : null;
  let candidate = m && isValidParaIdHex(m[1])
    ? m[1].toUpperCase()
    : blockId && blockId.trim()
      ? toValidHex8(fnv1a32(blockId.trim()))
      : randomValidHex8();
  if (usedParaIds) {
    let salt = 1;
    while (usedParaIds.has(candidate)) {
      candidate = toValidHex8(fnv1a32(`${candidate}:${salt++}`));
    }
    usedParaIds.add(candidate);
  }
  return candidate;
}

/** 分配一个在 `usedBlockIds` 中不冲突的新持久化段落 `blockId`（`b_p_<HEX8>`）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-364
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=PreferredParaBlockIdAndUsedIdSet | out=AllocatedUniqueParaBlockId | effect=memory | does_not=reuseRetiredBlockIdOrRenameExistingBlock
 */
export function allocateUniqueParaBlockId(
  preferred: string | null | undefined,
  usedBlockIds: Set<string>,
): string {
  if (preferred && preferred.trim() && !usedBlockIds.has(preferred.trim())) {
    const clean = preferred.trim();
    usedBlockIds.add(clean);
    return clean;
  }
  let candidate = `b_p_${randomValidHex8()}`;
  while (usedBlockIds.has(candidate)) {
    candidate = `b_p_${randomValidHex8()}`;
  }
  usedBlockIds.add(candidate);
  return candidate;
}

/** 分配一个在 `usedBlockIds` 中不冲突的非段落块 `blockId`（`b_x_<HEX8>`）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-363
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=PreferredBlockIdAndUsedIdSet | out=AllocatedUniqueNonParaBlockId | effect=memory | does_not=reuseRetiredBlockIdOrRenameExistingBlock
 */
export function allocateUniqueNonParaBlockId(
  preferred: string | null | undefined,
  usedBlockIds: Set<string>,
): string {
  if (preferred && preferred.trim() && !usedBlockIds.has(preferred.trim())) {
    const clean = preferred.trim();
    usedBlockIds.add(clean);
    return clean;
  }
  let candidate = `b_x_${randomValidHex8()}`;
  while (usedBlockIds.has(candidate)) {
    candidate = `b_x_${randomValidHex8()}`;
  }
  usedBlockIds.add(candidate);
  return candidate;
}

/** 分配一个在 `usedTableIds` 中不冲突的跨会话持久化表格 ID（`b_tbl_<HEX8>`）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-362
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=PreferredTableIdAndUsedIdSet | out=AllocatedUniqueTableId | effect=memory | does_not=reuseRetiredBlockIdOrRenameExistingBlock
 */
export function allocateUniqueTableId(
  preferred: string | null | undefined,
  usedTableIds: Set<string>,
): string {
  if (preferred && preferred.trim() && !usedTableIds.has(preferred.trim())) {
    const clean = preferred.trim();
    usedTableIds.add(clean);
    return clean;
  }
  let candidate = `b_tbl_${randomValidHex8()}`;
  while (usedTableIds.has(candidate)) {
    candidate = `b_tbl_${randomValidHex8()}`;
  }
  usedTableIds.add(candidate);
  return candidate;
}

/** 分配一个在 `usedImageIds` 中不冲突的跨会话持久化图片 ID（`b_img_<HEX8>`）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-001-EFFECT-ED-ED-EDIT-361
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001
 * boundary: in=PreferredImageIdAndUsedIdSet | out=AllocatedUniqueImageId | effect=memory | does_not=reuseRetiredBlockIdOrRenameExistingBlock
 */
export function allocateUniqueImageId(
  preferred: string | null | undefined,
  usedImageIds: Set<string>,
): string {
  if (preferred && preferred.trim() && !usedImageIds.has(preferred.trim())) {
    const clean = preferred.trim();
    usedImageIds.add(clean);
    return clean;
  }
  let candidate = `b_img_${randomValidHex8()}`;
  while (usedImageIds.has(candidate)) {
    candidate = `b_img_${randomValidHex8()}`;
  }
  usedImageIds.add(candidate);
  return candidate;
}

/** 计算图片节点的稳定锚点指纹（覆盖 alt/视觉类型/尺寸与 src 首尾摘要，抗外部索引偏移）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-407
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ImageAnchorAttributes | out=ImageAnchorFingerprintHash | does_not=own_decision
 */
export function computeImageAnchorFingerprint(attrs: Record<string, unknown> | null | undefined): string {
  const a = attrs ?? {};
  const src = typeof a.src === "string" ? a.src : "";
  const srcSig = src.length > 96
    ? `${src.length}:${src.slice(0, 48)}:${src.slice(-48)}`
    : `${src.length}:${src}`;
  const alt = typeof a.alt === "string" ? a.alt.trim().slice(0, 128) : "";
  const visualKind = typeof a.visualKind === "string" ? a.visualKind : "";
  const width = a.width != null ? String(a.width) : "";
  const height = a.height != null ? String(a.height) : "";
  return `image:${toValidHex8(fnv1a32(`${srcSig}|${alt}|${visualKind}|${width}x${height}`))}`;
}

/**
 * 若 `<w:p ...>` 尚未携带 `w14:paraId`，仅在开标签注入 `w14:paraId="..."`，
 * 不修改 `<w:pPr>` 与 `<w:r>` 内部字节；若已有 `w14:paraId` 则按目标值保持一致。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-406
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ParagraphXmlAndParaIdHex | out=ParagraphXmlWithParaId | does_not=own_decision
 */
export function ensureParaIdOnParagraphXml(xml: string, paraIdHex: string): string {
  const m = /<w:p(\s[^>]*)?>/.exec(xml);
  if (!m) return xml;
  const openTag = m[0];
  if (/\bw14:paraId="[^"]*"/.test(openTag)) {
    const replaced = openTag.replace(/\bw14:paraId="[^"]*"/, `w14:paraId="${paraIdHex}"`);
    return xml.slice(0, m.index) + replaced + xml.slice(m.index + openTag.length);
  }
  const injected = openTag.endsWith("/>")
    ? `${openTag.slice(0, -2)} w14:paraId="${paraIdHex}"/>`
    : `${openTag.slice(0, -1)} w14:paraId="${paraIdHex}">`;
  return xml.slice(0, m.index) + injected + xml.slice(m.index + openTag.length);
}

/** 计算非段落块稳定内容指纹（用于外部编辑导致 docxIndex 偏移时的安全回退匹配）。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-405
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BlockKindAndTextSummary | out=BlockAnchorFingerprintHash | does_not=own_decision
 */
export function computeBlockAnchorFingerprint(kind: string, textSummary: string): string {
  const normalized = textSummary.replace(/\s+/g, " ").trim().slice(0, 256);
  return `${kind}:${toValidHex8(fnv1a32(`${kind}|${normalized}`))}`;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeXmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/** 序列化 `customXml/binder-anchors.xml`。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-404
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BinderAnchorEntryList | out=BinderAnchorsXmlFragment | does_not=own_decision
 */
export function buildBinderAnchorsXml(entries: readonly BinderAnchorEntry[]): string {
  const items = entries
    .map(
      (e) =>
        `  <anchor docxIndex="${e.docxIndex}" kind="${escapeXmlAttr(e.kind)}" blockId="${escapeXmlAttr(e.blockId)}" fingerprint="${escapeXmlAttr(e.fingerprint)}"${e.tableId ? ` tableId="${escapeXmlAttr(e.tableId)}"` : ""}/>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<binderAnchors version="1">\n${items}\n</binderAnchors>\n`;
}

/** 解析 `customXml/binder-anchors.xml`。 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-403
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BinderAnchorsXmlFragment | out=BinderAnchorEntryList | does_not=own_decision
 */
export function parseBinderAnchorsXml(xml: string | null | undefined): BinderAnchorEntry[] {
  if (!xml) return [];
  const out: BinderAnchorEntry[] = [];
  const re = /<anchor\b([^>]*)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const idxRaw = /\bdocxIndex="(\d+)"/.exec(attrs)?.[1];
    const kind = /\bkind="([^"]+)"/.exec(attrs)?.[1];
    const blockId = /\bblockId="([^"]+)"/.exec(attrs)?.[1];
    const fingerprint = /\bfingerprint="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const tableId = /\btableId="([^"]+)"/.exec(attrs)?.[1];
    if (!idxRaw || !kind || !blockId) continue;
    const docxIndex = Number.parseInt(idxRaw, 10);
    if (!Number.isFinite(docxIndex)) continue;
    out.push({
      docxIndex,
      kind: unescapeXmlAttr(kind),
      blockId: unescapeXmlAttr(blockId),
      fingerprint: unescapeXmlAttr(fingerprint),
      ...(tableId ? { tableId: unescapeXmlAttr(tableId) } : {}),
    });
  }
  return out;
}

/**
 * 锚点解析器：优先按 `docxIndex + kind` 匹配，失败后按 `kind + fingerprint` 唯一回退匹配；
 * 每条持久化锚点至多消费一次，避免重复分配。
 */
/**
 * @GOV
 * codes:    UTIL-DOC-DOC-CONVERT-402
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=BinderAnchorEntryList | out=AnchorResolverFunction | does_not=own_decision
 */
export function createAnchorResolver(entries: readonly BinderAnchorEntry[]) {
  const consumed = new Set<number>();
  const matchEntry = (docxIndex: number | null, kind: string, fingerprint: string): BinderAnchorEntry | null => {
    if (docxIndex !== null) {
      for (let i = 0; i < entries.length; i += 1) {
        if (consumed.has(i)) continue;
        const e = entries[i];
        if (e.docxIndex === docxIndex && e.kind === kind) {
          consumed.add(i);
          return e;
        }
      }
    }
    if (fingerprint) {
      for (let i = 0; i < entries.length; i += 1) {
        if (consumed.has(i)) continue;
        const e = entries[i];
        if (e.kind === kind && e.fingerprint === fingerprint) {
          consumed.add(i);
          return e;
        }
      }
    }
    return null;
  };
  return {
    match(docxIndex: number | null, kind: string, fingerprint: string): string | null {
      return matchEntry(docxIndex, kind, fingerprint)?.blockId ?? null;
    },
    matchEntry,
  };
}
