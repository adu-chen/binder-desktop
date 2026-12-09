import { parseFragment, serialize } from "parse5";
import { buildHtmlDocumentSkeleton } from "./officePresets";
import { decodedOffsetToRaw } from "./parseMap";
import { inspectHtmlEnvelope, inspectHtmlStructure } from "./envelope";
import type {
  HtmlElementEntry,
  HtmlParseMap,
  HtmlTextPatch,
  HtmlUdeCommitResult,
  HtmlUdeDiagnosticError,
  HtmlUdeTransactionRequest,
  HtmlUdeWarning,
} from "./types";
import { computeHtmlContentHash, VAULT_TOKEN_PREFIX } from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-163, BR-CORE-STATE-001-DATA-ED-ED-EDIT-163
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010, BR-CORE-STATE-001
 * boundary: in=HtmlSourceParseMapAndTransactionOps | out=ValidatedAtomicHtmlPatchResult | does_not=corrupt_untouched_source_bytes
 */

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-076
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RawHtmlText | out=HtmlEscapedText | does_not=own_decision
 */
export function escapeHtmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

const INSERT_POSITIONS = new Set(["before", "after", "prepend", "append"]);
const SCAFFOLD_KINDS = new Set(["report", "cards", "dashboard"]);
const TABLE_ACTIONS = new Set(["addRow", "delRow", "addCol", "delCol", "setCell"]);
const MOVE_POSITIONS = new Set(["before", "after"]);
const SCRIPT_PROTECTED_TAGS = new Set(["script", "style"]);
const ATTRIBUTE_NAME_RE = /^[^\s"'<>/=]+$/;
const INLINE_TAG_RE = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const BASE64_ASSET_RE = /data:[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{64,}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function invalidParameter(index: number, field: string, message: string): HtmlUdeDiagnosticError {
  return { index, code: "INVALID_PARAMETER", message, field };
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * ED-HTML-1-2：进入编译前的逐算子参数校验。
 * 目的：杜绝 `undefined` 字面量写入源码、非法枚举静默降级、未知算子静默成功。
 */
function validateOperation(raw: unknown, index: number): HtmlUdeDiagnosticError | null {
  if (!isRecord(raw)) return invalidParameter(index, "operation", "操作必须是对象");
  if (!isNonEmptyString(raw.op)) return invalidParameter(index, "op", "操作缺少 op 字段");
  const requireSid = (): HtmlUdeDiagnosticError | null =>
    isPositiveInteger(raw.sid) ? null : invalidParameter(index, "sid", "sid 必须是正整数");
  switch (raw.op) {
    case "str_replace":
      if (!isNonEmptyString(raw.oldText)) return invalidParameter(index, "oldText", "oldText 不能为空");
      if (!isString(raw.newText)) return invalidParameter(index, "newText", "newText 必须是字符串");
      if (hasOwn(raw, "sid") && !isPositiveInteger(raw.sid)) {
        return invalidParameter(index, "sid", "sid 必须是正整数");
      }
      if (hasOwn(raw, "replaceAll") && typeof raw.replaceAll !== "boolean") {
        return invalidParameter(index, "replaceAll", "replaceAll 必须是布尔值");
      }
      return null;
    case "replace_element":
    case "set_inner_html":
      if (requireSid()) return requireSid();
      if (!isString(raw.html)) return invalidParameter(index, "html", "html 必须是字符串");
      return null;
    case "set_text":
      if (requireSid()) return requireSid();
      if (!isString(raw.text)) return invalidParameter(index, "text", "text 必须是字符串");
      if (hasOwn(raw, "allowFlattenChildren") && typeof raw.allowFlattenChildren !== "boolean") {
        return invalidParameter(index, "allowFlattenChildren", "allowFlattenChildren 必须是布尔值");
      }
      return null;
    case "set_text_node": {
      if (requireSid()) return requireSid();
      if (!isString(raw.text)) return invalidParameter(index, "text", "text 必须是字符串");
      const hasNew = hasOwn(raw, "textNodeIndex");
      const hasLegacy = hasOwn(raw, "index");
      if (hasNew && hasLegacy) {
        return invalidParameter(index, "textNodeIndex", "textNodeIndex 与 index 只能传一个");
      }
      if (!hasNew && !hasLegacy) {
        return invalidParameter(index, "textNodeIndex", "必须提供 textNodeIndex（或旧字段 index）");
      }
      const value = hasNew ? raw.textNodeIndex : raw.index;
      if (!isNonNegativeInteger(value)) {
        return invalidParameter(index, "textNodeIndex", "文本节点索引必须是非负整数");
      }
      return null;
    }
    case "wrap_text": {
      if (requireSid()) return requireSid();
      if (!isNonNegativeInteger(raw.index)) return invalidParameter(index, "index", "index 必须是非负整数");
      if (!isNonNegativeInteger(raw.start) || !isNonNegativeInteger(raw.end)) {
        return invalidParameter(index, "start", "start/end 必须是非负整数");
      }
      if ((raw.end as number) <= (raw.start as number)) {
        return invalidParameter(index, "end", "end 必须大于 start");
      }
      if (!isNonEmptyString(raw.tag) || !INLINE_TAG_RE.test(raw.tag)) {
        return invalidParameter(index, "tag", "tag 必须是合法标签名");
      }
      if (hasOwn(raw, "attrs")) {
        if (!isRecord(raw.attrs)) return invalidParameter(index, "attrs", "attrs 必须是对象");
        for (const [key, value] of Object.entries(raw.attrs)) {
          if (!ATTRIBUTE_NAME_RE.test(key)) return invalidParameter(index, "attrs", `非法属性名 ${key}`);
          if (!isString(value)) return invalidParameter(index, "attrs", `属性 ${key} 的值必须是字符串`);
        }
      }
      return null;
    }
    case "insert_html":
      if (requireSid()) return requireSid();
      if (!isString(raw.position) || !INSERT_POSITIONS.has(raw.position)) {
        return invalidParameter(index, "position", "position 必须是 before/after/prepend/append");
      }
      if (!isString(raw.html)) return invalidParameter(index, "html", "html 必须是字符串");
      return null;
    case "remove":
      return requireSid();
    case "move":
      if (requireSid()) return requireSid();
      if (!isPositiveInteger(raw.refSid)) return invalidParameter(index, "refSid", "refSid 必须是正整数");
      if (!isString(raw.position) || !MOVE_POSITIONS.has(raw.position)) {
        return invalidParameter(index, "position", "position 必须是 before/after");
      }
      return null;
    case "set_attr":
      if (requireSid()) return requireSid();
      if (!isNonEmptyString(raw.name) || !ATTRIBUTE_NAME_RE.test(raw.name)) {
        return invalidParameter(index, "name", "name 必须是合法属性名");
      }
      if (raw.value !== null && !isString(raw.value)) {
        return invalidParameter(index, "value", "value 必须是字符串或 null");
      }
      return null;
    case "set_style": {
      if (requireSid()) return requireSid();
      if (!isRecord(raw.styles) || Object.keys(raw.styles).length === 0) {
        return invalidParameter(index, "styles", "styles 必须是非空对象");
      }
      for (const [key, value] of Object.entries(raw.styles)) {
        if (!isNonEmptyString(key)) return invalidParameter(index, "styles", "样式键不能为空");
        if (value !== null && !isString(value)) {
          return invalidParameter(index, "styles", `样式 ${key} 的值必须是字符串或 null`);
        }
      }
      return null;
    }
    case "set_css_token":
      if (!isNonEmptyString(raw.name)) return invalidParameter(index, "name", "name 不能为空");
      if (!isString(raw.value)) return invalidParameter(index, "value", "value 必须是字符串");
      return null;
    case "patch_json_island":
      if (!isNonEmptyString(raw.islandId)) return invalidParameter(index, "islandId", "islandId 不能为空");
      if (!isRecord(raw.patch)) return invalidParameter(index, "patch", "patch 必须是对象");
      return null;
    case "create_scaffold":
      if (!isString(raw.kind) || !SCAFFOLD_KINDS.has(raw.kind)) {
        return invalidParameter(index, "kind", "kind 必须是 report/cards/dashboard");
      }
      if (hasOwn(raw, "title") && !isString(raw.title)) {
        return invalidParameter(index, "title", "title 必须是字符串");
      }
      return null;
    case "table_op": {
      if (requireSid()) return requireSid();
      if (!isString(raw.action) || !TABLE_ACTIONS.has(raw.action)) {
        return invalidParameter(index, "action", "action 必须是 addRow/delRow/addCol/delCol/setCell");
      }
      if (hasOwn(raw, "row") && !isNonNegativeInteger(raw.row)) {
        return invalidParameter(index, "row", "row 必须是非负整数");
      }
      if (hasOwn(raw, "col") && !isNonNegativeInteger(raw.col)) {
        return invalidParameter(index, "col", "col 必须是非负整数");
      }
      if (raw.action === "setCell") {
        if (!isNonNegativeInteger(raw.row) || !isNonNegativeInteger(raw.col)) {
          return invalidParameter(index, "row", "setCell 需要 row 与 col");
        }
        if (!isString(raw.html)) return invalidParameter(index, "html", "setCell 需要 html 字符串");
      }
      return null;
    }
    case "insert_image": {
      if (requireSid()) return requireSid();
      if (!isString(raw.position) || !INSERT_POSITIONS.has(raw.position)) {
        return invalidParameter(index, "position", "position 必须是 before/after/prepend/append");
      }
      if (!isNonEmptyString(raw.sourceRelPath)) {
        return invalidParameter(index, "sourceRelPath", "sourceRelPath 不能为空");
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw.sourceRelPath) || raw.sourceRelPath.startsWith("/")) {
        return invalidParameter(index, "sourceRelPath", "只接受工作区相对路径");
      }
      if (hasOwn(raw, "alt") && !isString(raw.alt)) {
        return invalidParameter(index, "alt", "alt 必须是字符串");
      }
      return null;
    }
    case "embed_image":
    case "embed_html_asset":
      return {
        index,
        code: "UNSUPPORTED_OPERATION",
        message: `${raw.op} 由 SYS-UI-BRIDGE 展开为 insert_html，不应直接进入 ops.ts`,
      };
    default:
      return {
        index,
        code: "UNSUPPORTED_OPERATION",
        message: `不支持的操作 ${raw.op}`,
      };
  }
}

/** 保护区间：`<script>` 源码区间 + 足够长的 base64 data URI，默认禁止 str_replace 改写。 */
function collectProtectedRanges(source: string, parseMap: HtmlParseMap): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const element of parseMap.elements) {
    if (element.tag === "script") ranges.push(element.range);
  }
  BASE64_ASSET_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BASE64_ASSET_RE.exec(source))) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function intersectsProtected(
  from: number,
  to: number,
  ranges: ReadonlyArray<[number, number]>,
): boolean {
  for (const [start, end] of ranges) {
    if (from < end && start < to) return true;
  }
  return false;
}

function findAttributeInStartTag(
  startTagRaw: string,
  attrName: string,
): { from: number; to: number; valueFrom: number; valueTo: number; quote: string } | null {
  const openMatch = /^<[^\s/>]+/.exec(startTagRaw);
  if (!openMatch) return null;
  const re = /(\s+)([^\s"'<>/=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gy;
  re.lastIndex = openMatch[0].length;
  let m: RegExpExecArray | null;
  while ((m = re.exec(startTagRaw))) {
    if (m[2]!.toLowerCase() !== attrName.toLowerCase()) continue;
    const from = m.index;
    const to = m.index + m[0].length;
    if (m[3] === undefined) {
      return { from, to, valueFrom: to, valueTo: to, quote: "" };
    }
    const rawVal = m[3];
    const quote = rawVal.startsWith('"') ? '"' : rawVal.startsWith("'") ? "'" : "";
    const valStr = m[4] ?? m[5] ?? m[6] ?? "";
    const valueTo = to - (quote ? 1 : 0);
    const valueFrom = valueTo - valStr.length;
    return { from, to, valueFrom, valueTo, quote };
  }
  return null;
}

function setAttrPatch(
  source: string,
  entry: HtmlElementEntry,
  name: string,
  value: string | null,
): HtmlTextPatch {
  const startTagRaw = source.slice(entry.startTag[0], entry.startTag[1]);
  const found = findAttributeInStartTag(startTagRaw, name);
  if (value === null) {
    if (!found) return { from: entry.startTag[0], to: entry.startTag[0], text: "" };
    return {
      from: entry.startTag[0] + found.from,
      to: entry.startTag[0] + found.to,
      text: "",
    };
  }
  const escaped = escapeHtmlAttr(value);
  if (found) {
    if (found.quote) {
      return {
        from: entry.startTag[0] + found.valueFrom,
        to: entry.startTag[0] + found.valueTo,
        text: escaped,
      };
    }
    return {
      from: entry.startTag[0] + found.from,
      to: entry.startTag[0] + found.to,
      text: ` ${name}="${escaped}"`,
    };
  }
  const closeMatch = /\s*\/?>$/.exec(startTagRaw);
  const insertAt = entry.startTag[0] + (closeMatch ? closeMatch.index : startTagRaw.length);
  return {
    from: insertAt,
    to: insertAt,
    text: ` ${name}="${escaped}"`,
  };
}

function mergeInlineStyleString(
  existing: string | null,
  updates: Record<string, string | null>,
): string | null {
  const map = new Map<string, string>();
  if (existing) {
    for (const part of existing.split(";")) {
      const colon = part.indexOf(":");
      if (colon <= 0) continue;
      const k = part.slice(0, colon).trim().toLowerCase();
      const v = part.slice(colon + 1).trim();
      if (k && v) map.set(k, v);
    }
  }
  for (const [rawKey, val] of Object.entries(updates)) {
    const key = rawKey.trim().replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`).toLowerCase();
    if (!key) continue;
    if (val === null || val.trim() === "") map.delete(key);
    else map.set(key, val.trim());
  }
  if (map.size === 0) return null;
  return Array.from(map.entries())
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

function readAttrValueFromStartTag(startTagRaw: string, name: string): string | null {
  const found = findAttributeInStartTag(startTagRaw, name);
  if (!found) return null;
  return startTagRaw.slice(found.valueFrom, found.valueTo);
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-533
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndPatches | out=PatchedHtmlSource | effect=memory | does_not=own_db_truth
 */
export function applyHtmlPatches(source: string, patches: readonly HtmlTextPatch[]): string {
  if (patches.length === 0) return source;
  const sorted = [...patches].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = source;
  for (const p of sorted) {
    out = out.slice(0, p.from) + p.text + out.slice(p.to);
  }
  return out;
}

/**
 * 校验并编译一批 `HtmlUdeOp` 为针对当前基线源码的原子非重叠文本补丁。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-534
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlUdeRequest | out=HtmlUdeOperationResult | effect=memory | does_not=own_db_truth
 */
export function executeHtmlUdeOperations(
  source: string,
  parseMap: HtmlParseMap,
  currentRevision: number,
  request: HtmlUdeTransactionRequest,
): HtmlUdeCommitResult {
  const currentHash = computeHtmlContentHash(source);
  if (request.expectedRevision !== undefined && request.expectedRevision !== currentRevision) {
    return {
      ok: false,
      nextSource: source,
      appliedPatches: [],
      nextRevision: currentRevision,
      nextContentHash: currentHash,
      errors: [
        {
          index: -1,
          code: "STALE_REVISION",
          message: `期望版本 ${request.expectedRevision} 与当前会话版本 ${currentRevision} 不一致`,
        },
      ],
    };
  }
  if (request.expectedContentHash && request.expectedContentHash !== currentHash) {
    return {
      ok: false,
      nextSource: source,
      appliedPatches: [],
      nextRevision: currentRevision,
      nextContentHash: currentHash,
      errors: [
        {
          index: -1,
          code: "HASH_MISMATCH",
          message: `期望内容指纹 ${request.expectedContentHash} 与当前指纹 ${currentHash} 不一致`,
        },
      ],
    };
  }

  const patches: HtmlTextPatch[] = [];
  const errors: HtmlUdeDiagnosticError[] = [];
  const warnings: HtmlUdeWarning[] = [];
  const protectedRanges = collectProtectedRanges(source, parseMap);

  request.operations.forEach((op, index) => {
    const invalid = validateOperation(op, index);
    if (invalid) {
      errors.push(invalid);
      return;
    }
    switch (op.op) {
      case "str_replace": {
        if (!op.oldText) {
          errors.push({ index, code: "INVALID_OPERATION", message: "str_replace.oldText 不能为空" });
          return;
        }
        let scopeStart = 0;
        let scopeEnd = source.length;
        if (op.sid !== undefined) {
          const entry = parseMap.bySid.get(op.sid);
          if (!entry) {
            errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
            return;
          }
          [scopeStart, scopeEnd] = entry.range;
        }
        const hay = source.slice(scopeStart, scopeEnd);
        const allHits: number[] = [];
        let cursor = 0;
        while (cursor <= hay.length - op.oldText.length) {
          const at = hay.indexOf(op.oldText, cursor);
          if (at < 0) break;
          allHits.push(scopeStart + at);
          cursor = at + op.oldText.length;
        }
        const hits = allHits.filter(
          (hit) => !intersectsProtected(hit, hit + op.oldText.length, protectedRanges),
        );
        const skipped = allHits.length - hits.length;
        if (hits.length === 0) {
          if (skipped > 0) {
            errors.push({
              index,
              code: "PROTECTED_REGION",
              message: `匹配到的 ${skipped} 处文本全部位于 <script> 或内嵌 base64 资产内，已拒绝改写；如确需修改请改用对应节点的 sid 定位`,
              sid: op.sid,
            });
          } else {
            errors.push({ index, code: "TEXT_NOT_FOUND", message: "未在目标范围内匹配到待替换文本", sid: op.sid });
          }
          return;
        }
        if (skipped > 0) {
          warnings.push({
            code: "PROTECTED_REGION_SKIPPED",
            message: `已跳过 ${skipped} 处位于 <script> 或内嵌 base64 资产内的匹配`,
          });
        }
        if (hits.length > 1 && !op.replaceAll) {
          errors.push({
            index,
            code: "TEXT_AMBIGUOUS",
            message: `目标文本命中 ${hits.length} 处，请指定 sid 或显式设置 replaceAll=true`,
            sid: op.sid,
          });
          return;
        }
        for (const hit of hits) {
          patches.push({ from: hit, to: hit + op.oldText.length, text: op.newText });
        }
        break;
      }

      case "replace_element": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        patches.push({ from: entry.range[0], to: entry.range[1], text: op.html });
        break;
      }

      case "set_inner_html": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if (VOID_TAGS.has(entry.tag)) {
          errors.push({ index, code: "VOID_ELEMENT", message: `<${entry.tag}> 为空元素，无内部区间`, sid: op.sid });
          return;
        }
        patches.push({ from: entry.inner[0], to: entry.inner[1], text: op.html });
        break;
      }

      case "set_text": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if (VOID_TAGS.has(entry.tag)) {
          errors.push({ index, code: "VOID_ELEMENT", message: `<${entry.tag}> 为空元素，不支持设置文本`, sid: op.sid });
          return;
        }
        if (SCRIPT_PROTECTED_TAGS.has(entry.tag)) {
          errors.push({
            index,
            code: "PROTECTED_REGION",
            message: `<${entry.tag}> 内容属于受保护区，不能用 set_text 改写`,
            sid: op.sid,
          });
          return;
        }
        const childElementCount = parseMap.elements.filter((e) => e.parentSid === entry.sid).length;
        if (childElementCount > 0 && op.allowFlattenChildren !== true) {
          errors.push({
            index,
            code: "FLATTEN_REJECTED",
            message: `节点 sid=${op.sid} 含 ${childElementCount} 个子元素：set_text 会拍平 <span>/<a>/<strong> 等内联结构。请改用 set_text_node（精准替换文本节点）或显式传 allowFlattenChildren=true`,
            sid: op.sid,
          });
          return;
        }
        patches.push({ from: entry.inner[0], to: entry.inner[1], text: escapeHtmlText(op.text) });
        break;
      }

      case "set_text_node": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if (SCRIPT_PROTECTED_TAGS.has(entry.tag)) {
          errors.push({
            index,
            code: "PROTECTED_REGION",
            message: `<${entry.tag}> 内容属于受保护区，不能用 set_text_node 改写`,
            sid: op.sid,
          });
          return;
        }
        const textNodeIndex = op.textNodeIndex ?? op.index ?? -1;
        const tn = entry.textNodes[textNodeIndex];
        if (!tn) {
          errors.push({
            index,
            code: "INVALID_OPERATION",
            message: `节点 sid=${op.sid} 不存在第 ${textNodeIndex} 个直接子文本节点`,
            sid: op.sid,
          });
          return;
        }
        patches.push({ from: tn[0], to: tn[1], text: escapeHtmlText(op.text) });
        break;
      }

      case "wrap_text": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if (SCRIPT_PROTECTED_TAGS.has(entry.tag)) {
          errors.push({
            index,
            code: "PROTECTED_REGION",
            message: `<${entry.tag}> 内容属于受保护区，不能用 wrap_text 改写`,
            sid: op.sid,
          });
          return;
        }
        const tn = entry.textNodes[op.index];
        if (!tn || op.end <= op.start) {
          errors.push({ index, code: "INVALID_OPERATION", message: "wrap_text 区间或文本节点索引无效", sid: op.sid });
          return;
        }
        const rawText = source.slice(tn[0], tn[1]);
        const rawFrom = tn[0] + decodedOffsetToRaw(rawText, op.start);
        const rawTo = tn[0] + decodedOffsetToRaw(rawText, op.end);
        const attrStr = op.attrs
          ? Object.entries(op.attrs)
              .map(([k, v]) => ` ${k}="${escapeHtmlAttr(v)}"`)
              .join("")
          : "";
        patches.push({
          from: rawFrom,
          to: rawTo,
          text: `<${op.tag}${attrStr}>${source.slice(rawFrom, rawTo)}</${op.tag}>`,
        });
        break;
      }

      case "insert_html": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到锚点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if ((op.position === "prepend" || op.position === "append") && VOID_TAGS.has(entry.tag)) {
          errors.push({ index, code: "VOID_ELEMENT", message: `<${entry.tag}> 不支持内部插入`, sid: op.sid });
          return;
        }
        const at =
          op.position === "before"
            ? entry.range[0]
            : op.position === "after"
              ? entry.range[1]
              : op.position === "prepend"
                ? entry.inner[0]
                : entry.inner[1];
        patches.push({ from: at, to: at, text: op.html });
        break;
      }

      case "remove": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        patches.push({ from: entry.range[0], to: entry.range[1], text: "" });
        break;
      }

      case "move": {
        const srcEntry = parseMap.bySid.get(op.sid);
        const refEntry = parseMap.bySid.get(op.refSid);
        if (!srcEntry || !refEntry) {
          errors.push({
            index,
            code: "SID_NOT_FOUND",
            message: `移动节点 sid=${op.sid} 或参考锚点 refSid=${op.refSid} 不存在`,
            sid: op.sid,
          });
          return;
        }
        if (
          srcEntry.range[0] <= refEntry.range[0] &&
          refEntry.range[1] <= srcEntry.range[1]
        ) {
          errors.push({ index, code: "INVALID_OPERATION", message: "不能将祖先元素移动到其自身子树内", sid: op.sid });
          return;
        }
        const movedHtml = source.slice(srcEntry.range[0], srcEntry.range[1]);
        const targetAt = op.position === "before" ? refEntry.range[0] : refEntry.range[1];
        patches.push({ from: srcEntry.range[0], to: srcEntry.range[1], text: "" });
        patches.push({ from: targetAt, to: targetAt, text: movedHtml });
        break;
      }

      case "set_attr": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        patches.push(setAttrPatch(source, entry, op.name, op.value));
        break;
      }

      case "set_style": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        const startTagRaw = source.slice(entry.startTag[0], entry.startTag[1]);
        const existing = readAttrValueFromStartTag(startTagRaw, "style");
        const merged = mergeInlineStyleString(existing, op.styles);
        patches.push(setAttrPatch(source, entry, "style", merged));
        break;
      }

      case "set_css_token": {
        const tokenName = op.name.startsWith("--") ? op.name : `--${op.name}`;
        const styleEntry = parseMap.elements.find((e) => e.tag === "style");
        if (styleEntry) {
          const cssRaw = source.slice(styleEntry.inner[0], styleEntry.inner[1]);
          const escapedName = tokenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const varRe = new RegExp(`(${escapedName}\\s*:\\s*)([^;\\n}]+)`, "m");
          const m = varRe.exec(cssRaw);
          if (m) {
            const valStart = styleEntry.inner[0] + m.index + m[1]!.length;
            const valEnd = valStart + m[2]!.length;
            patches.push({ from: valStart, to: valEnd, text: op.value });
          } else {
            const rootRe = /:root\s*\{/m.exec(cssRaw);
            if (rootRe) {
              const insertPos = styleEntry.inner[0] + rootRe.index + rootRe[0].length;
              patches.push({ from: insertPos, to: insertPos, text: `\n  ${tokenName}: ${op.value};` });
            } else {
              patches.push({
                from: styleEntry.inner[0],
                to: styleEntry.inner[0],
                text: `:root { ${tokenName}: ${op.value}; }\n`,
              });
            }
          }
        } else {
          // ED-HTML-1-2：无 <style> 时插入 <head> 内；无 <head> 时落在 <html> 起始标签之后，
          // 最差回退到 <!DOCTYPE> 之后——绝不插到 <!DOCTYPE> 之前。
          const headEntry = parseMap.elements.find((e) => e.tag === "head");
          const htmlEntry = parseMap.elements.find((e) => e.tag === "html");
          const doctype = /<!doctype[^>]*>/i.exec(source);
          const at = headEntry
            ? headEntry.inner[1]
            : htmlEntry
              ? htmlEntry.startTag[1]
              : doctype
                ? doctype.index + doctype[0].length
                : 0;
          patches.push({
            from: at,
            to: at,
            text: `<style>:root { ${tokenName}: ${op.value}; }</style>`,
          });
        }
        break;
      }

      case "create_scaffold": {
        const title = typeof op.title === "string" && op.title.trim() ? op.title.trim() : "Binder 报告";
        patches.push({
          from: 0,
          to: source.length,
          text: buildScaffoldDocument(op.kind, title),
        });
        break;
      }

      case "table_op": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到表格 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if (entry.tag !== "table") {
          errors.push({
            index,
            code: "INVALID_OPERATION",
            message: "table_op 仅支持 <table> 节点，请先定位表格 sid",
            sid: op.sid,
          });
          return;
        }
        const inner = source.slice(entry.inner[0], entry.inner[1]);
        const mutated = mutateTableFragment(inner, op.action, op.row, op.col, op.html);
        if (mutated === null) {
          errors.push({
            index,
            code: "INVALID_OPERATION",
            message: `表格结构不支持 ${op.action} 操作或行列越界`,
            sid: op.sid,
          });
          return;
        }
        patches.push({ from: entry.inner[0], to: entry.inner[1], text: mutated });
        break;
      }

      case "insert_image": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到锚点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        if ((op.position === "prepend" || op.position === "append") && VOID_TAGS.has(entry.tag)) {
          errors.push({ index, code: "VOID_ELEMENT", message: `<${entry.tag}> 不支持内部插入`, sid: op.sid });
          return;
        }
        const at =
          op.position === "before"
            ? entry.range[0]
            : op.position === "after"
              ? entry.range[1]
              : op.position === "prepend"
                ? entry.inner[0]
                : entry.inner[1];
        const attrs = [
          `src="${escapeHtmlAttr(op.sourceRelPath)}"`,
          `alt="${escapeHtmlAttr(op.alt ?? "")}"`,
          ...(op.width !== undefined ? [`width="${escapeHtmlAttr(String(op.width))}"`] : []),
          ...(op.height !== undefined ? [`height="${escapeHtmlAttr(String(op.height))}"`] : []),
        ].join(" ");
        patches.push({ from: at, to: at, text: `<img ${attrs} />` });
        break;
      }

      case "embed_image":
      case "embed_html_asset": {
        errors.push({
          index,
          code: "UNSUPPORTED_OPERATION",
          message: `${op.op} 由 SYS-UI-BRIDGE 展开为 insert_html，不应直接进入 ops.ts`,
        });
        break;
      }

      case "patch_json_island": {
        const island = parseMap.elements.find(
          (e) =>
            e.tag === "script" &&
            (e.bindTarget === op.islandId || e.idAttr === op.islandId),
        );
        if (!island) {
          errors.push({
            index,
            code: "ISLAND_NOT_FOUND",
            message: `未找到声明式 JSON 数据岛 "${op.islandId}"`,
          });
          return;
        }
        const rawJson = source.slice(island.inner[0], island.inner[1]).trim();
        let parsed: Record<string, unknown>;
        try {
          const obj = JSON.parse(rawJson || "{}");
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
            throw new Error("JSON 根节点须为对象");
          }
          parsed = { ...(obj as Record<string, unknown>), ...op.patch };
        } catch (err) {
          errors.push({
            index,
            code: "INVALID_JSON_ISLAND",
            message: `数据岛 "${op.islandId}" JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
            sid: island.sid,
          });
          return;
        }
        patches.push({
          from: island.inner[0],
          to: island.inner[1],
          text: `\n${JSON.stringify(parsed, null, 2)}\n`,
        });
        break;
      }

      default: {
        const unknown = op as unknown as { op?: unknown };
        errors.push({
          index,
          code: "UNSUPPORTED_OPERATION",
          message: `不支持的操作 ${String(unknown?.op ?? "unknown")}`,
        });
        break;
      }
    }
  });

  if (errors.length > 0) {
    return {
      ok: false,
      nextSource: source,
      appliedPatches: [],
      nextRevision: currentRevision,
      nextContentHash: currentHash,
      errors,
    };
  }

  // 检查非空替换补丁是否出现区间重叠
  const sortedAsc = [...patches].sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < sortedAsc.length; i++) {
    const prev = sortedAsc[i - 1]!;
    const cur = sortedAsc[i]!;
    if (cur.from < prev.to) {
      return {
        ok: false,
        nextSource: source,
        appliedPatches: [],
        nextRevision: currentRevision,
        nextContentHash: currentHash,
        errors: [
          {
            index: i,
            code: "OVERLAPPING_PATCHES",
            message: `操作批次存在源码区间重叠 [${prev.from}, ${prev.to}) 与 [${cur.from}, ${cur.to})`,
          },
        ],
      };
    }
  }

  const nextSource = applyHtmlPatches(source, patches);
  if (nextSource.includes(VAULT_TOKEN_PREFIX) && !source.includes(VAULT_TOKEN_PREFIX)) {
    return {
      ok: false,
      nextSource: source,
      appliedPatches: [],
      nextRevision: currentRevision,
      nextContentHash: currentHash,
      errors: [
        {
          index: 0,
          code: "UNRESOLVED_VAULT_TOKEN",
          message: "检测到未展开的 binder-vault:// 占位句柄，已拒绝写入真值源码",
        },
      ],
    };
  }

  const nextRevision = request.dryRun ? currentRevision : currentRevision + 1;
  const nextContentHash = computeHtmlContentHash(nextSource);

  // ED-HTML-1-2：信封与结构体检为**非阻断**告警，供 UI/Agent 回执提示，不改变 ok 语义。
  if (request.validateEnvelope !== false) {
    warnings.push(...inspectHtmlEnvelope(nextSource).warnings);
  }
  if (request.validateStructure !== false) {
    warnings.push(...inspectHtmlStructure(nextSource).warnings);
  }

  return {
    ok: true,
    nextSource,
    appliedPatches: sortedAsc,
    nextRevision,
    nextContentHash,
    errors: [],
    warnings: warnings.slice(0, 12),
  };
}

type P5Node = {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  parentNode?: P5Node | null;
  value?: string;
  namespaceURI?: string;
};

const HTML_NS = "http://www.w3.org/1999/xhtml";

function walkP5(node: P5Node, visit: (node: P5Node) => void): void {
  visit(node);
  for (const child of node.childNodes ?? []) walkP5(child, visit);
}

function cloneP5(node: P5Node): P5Node {
  return {
    nodeName: node.nodeName,
    ...(node.tagName ? { tagName: node.tagName } : {}),
    ...(node.attrs ? { attrs: node.attrs.map((attr) => ({ ...attr })) } : {}),
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(node.namespaceURI ? { namespaceURI: node.namespaceURI } : {}),
    childNodes: (node.childNodes ?? []).map((child) => cloneP5(child)),
  };
}

function tableRows(fragment: P5Node): P5Node[] {
  const rows: P5Node[] = [];
  walkP5(fragment, (node) => {
    if (node.tagName === "tr") rows.push(node);
  });
  return rows;
}

function rowCells(row: P5Node): P5Node[] {
  return (row.childNodes ?? []).filter(
    (child) => child.tagName === "td" || child.tagName === "th",
  );
}

/** 制片骨架：report/dashboard 复用 officePresets，cards 使用内联卡片网格模板。 */
function buildScaffoldDocument(kind: "report" | "cards" | "dashboard", title: string): string {
  if (kind !== "cards") return buildHtmlDocumentSkeleton(kind, title);
  const safeTitle = title.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const cards = Array.from({ length: 3 }, (_, index) => {
    return `      <article style="padding:18px;border:1px solid var(--border,#e2e8f0);border-radius:12px;background:var(--surface,#ffffff);">
        <h3 style="margin:0 0 8px;">卡片 ${index + 1}</h3>
        <p style="margin:0;color:var(--muted,#64748b);">在此填写要点或指标说明。</p>
      </article>`;
  }).join("\n");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    :root { --bg: #f7f5ef; --surface: #ffffff; --ink: #0f172a; --muted: #64748b; --accent: #b45309; --border: #e2e8f0; }
    body { margin: 0; padding: 32px; background: var(--bg); color: var(--ink); font-family: -apple-system, "PingFang SC", sans-serif; }
    main { max-width: 1080px; margin: 0 auto; }
    .cards { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
  </style>
</head>
<body>
  <main>
    <header style="margin-bottom: 20px;">
      <h1 style="margin: 0 0 6px;">${safeTitle}</h1>
      <p style="margin: 0; color: var(--muted);">卡片式要点总览 · 单文件自包含</p>
    </header>
    <section class="cards">
${cards}
    </section>
  </main>
</body>
</html>`;
}

/** 表格结构变更（addRow/delRow/addCol/delCol/setCell），返回表格 innerHTML 或 null。 */
function mutateTableFragment(
  inner: string,
  action: "addRow" | "delRow" | "addCol" | "delCol" | "setCell",
  row?: number,
  col?: number,
  html?: string,
): string | null {
  const fragment = parseFragment(inner) as unknown as P5Node;
  const rows = tableRows(fragment);
  if (rows.length === 0) return null;
  if (action === "addRow") {
    const last = rows[rows.length - 1]!;
    const parent = last.parentNode;
    if (!parent) return null;
    const clone = cloneP5(last);
    walkP5(clone, (node) => {
      if (node.tagName === "td" || node.tagName === "th") node.childNodes = [];
    });
    parent.childNodes = [...(parent.childNodes ?? []), clone];
  } else if (action === "delRow") {
    if (rows.length <= 1) return null;
    const last = rows[rows.length - 1]!;
    const parent = last.parentNode;
    if (!parent?.childNodes) return null;
    parent.childNodes = parent.childNodes.filter((child) => child !== last);
  } else if (action === "addCol") {
    for (const rowNode of rows) {
      rowNode.childNodes = [
        ...(rowNode.childNodes ?? []),
        { nodeName: "td", tagName: "td", attrs: [], childNodes: [], namespaceURI: HTML_NS },
      ];
    }
  } else if (action === "delCol") {
    let removed = 0;
    for (const rowNode of rows) {
      const cells = rowCells(rowNode);
      const last = cells[cells.length - 1];
      if (!last) continue;
      rowNode.childNodes = (rowNode.childNodes ?? []).filter((child) => child !== last);
      removed += 1;
    }
    if (removed === 0) return null;
  } else {
    const targetRow = row === undefined ? null : rows[row];
    const targetCell = targetRow ? rowCells(targetRow)[col ?? -1] : null;
    if (!targetCell) return null;
    const parsed = parseFragment(html ?? "") as unknown as P5Node;
    targetCell.childNodes = (parsed.childNodes ?? []).map((child) => cloneP5(child));
  }
  return serialize(fragment as never);
}
