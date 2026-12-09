import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-143, BR-CORE-STATE-001-DATA-ED-ED-EDIT-143
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-CORE-STATE-001
 * boundary: in=ProseMirrorNodeOrJsonAndOptionalSideState | out=CanonicalBlockFingerprintAndDocContentHash | does_not=mutate_state_or_access_dom
 */

/** 确定性 JSON 序列化（按对象键字典序排序，消除属性插入顺序差异）。 */
export function stableJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

/** 32 位 FNV-1a 哈希（8 位小写十六进制）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-068
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=ArbitraryTextValue | out=Fnv1a32FingerprintHex | does_not=own_decision
 */
export function fnv1a32Hex(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 全域唯一规范块指纹（GUI 活跃编辑器与 Headless 无头会话 100% 同算法）。
 * 只覆盖节点类型、属性与全部子节点/Mark，不包含易漂移的文档绝对偏移。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-089
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmBlockNodeOrJson | out=CanonicalBlockFingerprint | does_not=own_decision
 */
export function computeCanonicalBlockFingerprint(
  node: PMNode | JSONContent | Record<string, unknown>,
): string {
  const json = node && typeof node === "object" && "toJSON" in node && typeof node.toJSON === "function"
    ? node.toJSON()
    : node;
  return `block-v1-${fnv1a32Hex(stableJson(json))}`;
}

/**
 * 规范化 PM JSON 节点/Mark 的 `attrs`：剔除 `null` / `undefined` 默认等价键，
 * 消除无头构造与活跃 TipTap 编辑器补齐默认 `null` 属性导致的假 `content_hash_mismatch`。
 */
function canonicalizePmJsonForHash(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalizePmJsonForHash);
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v === undefined) continue;
    if (k === "attrs" && v && typeof v === "object" && !Array.isArray(v)) {
      const cleanedAttrs: Record<string, unknown> = {};
      for (const [ak, av] of Object.entries(v as Record<string, unknown>)) {
        if (av === null || av === undefined) continue;
        cleanedAttrs[ak] = av;
      }
      if (Object.keys(cleanedAttrs).length > 0) {
        out.attrs = cleanedAttrs;
      }
      continue;
    }
    out[k] = canonicalizePmJsonForHash(v);
  }
  return out;
}

/**
 * 文档级规范内容哈希（覆盖完整正文 PM JSON 及可选的非正文 SideState 摘要），
 * 与单调递增的 `docRevision` 共同构成 UDE 双层乐观锁。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-418
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocxContent | out=DocContentHash | does_not=own_decision
 */
export function computeDocContentHash(
  pmDoc: PMNode | JSONContent | Record<string, unknown>,
  sideStateSummary?: Record<string, unknown> | null,
): string {
  const docJson = pmDoc && typeof pmDoc === "object" && "toJSON" in pmDoc && typeof pmDoc.toJSON === "function"
    ? pmDoc.toJSON()
    : pmDoc;
  const canonicalDoc = canonicalizePmJsonForHash(docJson);
  const payload = sideStateSummary ? { doc: canonicalDoc, side: sideStateSummary } : { doc: canonicalDoc };
  return `doc-v1-${fnv1a32Hex(stableJson(payload))}`;
}
