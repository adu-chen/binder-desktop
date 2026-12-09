import type {
  HtmlEnvelope,
  HtmlIntegrityDiagnosis,
  VaultEntry,
  VaultProjection,
} from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-161
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=RawSingleFileHtmlSource | out=FoldedVaultProjectionAndLosslessUnfoldedHtmlSource | does_not=lose_inline_assets_or_leave_vault_tokens_on_disk
 */

export const VAULT_TOKEN_PREFIX = "binder-vault://blob/";
const MIN_DATA_URI_CHARS = 220;
const MIN_JSON_ISLAND_CHARS = 420;

const DATA_URI_RE = /data:([a-zA-Z0-9.+/-]+);base64,[A-Za-z0-9+/=]{180,}/g;
const JSON_ISLAND_RE =
  /(<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>)([\s\S]*?)(<\/script\s*>)/gi;

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-077
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawEnvelopeHtml | out=EnvelopeTextAndDiagnostics | does_not=own_decision
 */
export function parseHtmlEnvelope(raw: string): { text: string; envelope: HtmlEnvelope } {
  const bom = raw.charCodeAt(0) === 0xfeff;
  const body = bom ? raw.slice(1) : raw;
  const crlfCount = (body.match(/\r\n/g) ?? []).length;
  const lfOnlyCount = (body.replace(/\r\n/g, "").match(/\n/g) ?? []).length;
  const eol: "\n" | "\r\n" = crlfCount > lfOnlyCount ? "\r\n" : "\n";
  const normalized = eol === "\r\n" ? body.replace(/\r\n/g, "\n") : body;
  const trailingNewline = normalized.endsWith("\n");
  return {
    text: body,
    envelope: { bom, eol, trailingNewline },
  };
}

/** 计算稳定确定性的内容指纹（FNV-1a 双通道 64-bit hex，供前端同步乐观锁对比）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-092
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceText | out=ContentHash | does_not=own_decision
 */
export function computeHtmlContentHash(source: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x811c9dc5);
  }
  return `hude-${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}-${source.length}`;
}

/** 前端同步预检 HTML 闭合完整性（与后端 Rust `inspect_html_integrity` 互补）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-464
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceText | out=HtmlIntegrityReport | does_not=own_db_truth
 */
export function inspectHtmlSourceIntegrity(source: string): HtmlIntegrityDiagnosis {
  const lower = source.toLowerCase();
  const hasHtmlOpen = lower.includes("<html");
  const truncated = hasHtmlOpen && !lower.includes("</html>");
  return {
    ok: !truncated,
    truncated,
    digestMismatch: false,
  };
}

/**
 * 将单文件 HTML 内嵌的大体积 `data:...;base64,...` 与大型 JSON 数据岛折叠为短句柄，
 * 避免分屏源码编辑器与后续 AI 上下文因 MB 级内联资产卡顿或溢出。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-390
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlVaultContent | out=FoldedVaultMarkup | does_not=own_decision
 */
export function foldHtmlVault(source: string): VaultProjection {
  const entries = new Map<string, VaultEntry>();
  const list: VaultEntry[] = [];
  let seq = 0;

  let step1 = source.replace(DATA_URI_RE, (match, mime: string) => {
    if (match.length < MIN_DATA_URI_CHARS) return match;
    const id = `asset_${String(++seq).padStart(3, "0")}`;
    const token = `${VAULT_TOKEN_PREFIX}${id}`;
    const entry: VaultEntry = {
      id,
      kind: "data_uri",
      label: `${mime} (${(match.length / 1024).toFixed(1)} KB)`,
      byteLength: match.length,
      token,
      rawValue: match,
    };
    entries.set(token, entry);
    list.push(entry);
    return token;
  });

  const foldedSource = step1.replace(
    JSON_ISLAND_RE,
    (whole, openTag: string, jsonBody: string, closeTag: string) => {
      if (jsonBody.length < MIN_JSON_ISLAND_CHARS) return whole;
      const idMatch = /\b(?:data-binder-data|id)\s*=\s*["']([^"']+)["']/i.exec(openTag);
      const islandName = idMatch?.[1] ?? `json_${seq + 1}`;
      const id = `json_${String(++seq).padStart(3, "0")}`;
      const token = `${VAULT_TOKEN_PREFIX}${id}`;
      const entry: VaultEntry = {
        id,
        kind: "json_island",
        label: `#${islandName} (${(jsonBody.length / 1024).toFixed(1)} KB)`,
        byteLength: jsonBody.length,
        token,
        rawValue: jsonBody,
      };
      entries.set(token, entry);
      list.push(entry);
      return `${openTag}${token}${closeTag}`;
    },
  );

  return { foldedSource, entries, list };
}

/**
 * 将折叠视图中的 `binder-vault://blob/...` 句柄无损还原为原始单文件字节；
 * 若发现未知残留句柄则显式抛出错误，绝不把占位符写回磁盘。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-522
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=FoldedVaultMarkup | out=UnfoldedVaultContent | effect=memory | does_not=own_db_truth
 */
export function unfoldHtmlVault(editedFoldedSource: string, vault: VaultProjection): string {
  if (!editedFoldedSource.includes(VAULT_TOKEN_PREFIX)) {
    return editedFoldedSource;
  }
  const tokenRe = /binder-vault:\/\/blob\/([a-zA-Z0-9_-]+)/g;
  return editedFoldedSource.replace(tokenRe, (fullToken) => {
    const found = vault.entries.get(fullToken);
    if (!found) {
      throw new Error(`UNRESOLVED_VAULT_TOKEN: 未找到单文件资产句柄 ${fullToken}，已阻断写回以保护原文件`);
    }
    return found.rawValue;
  });
}
