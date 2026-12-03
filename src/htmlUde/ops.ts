import { decodedOffsetToRaw } from "./parseMap";
import type {
  HtmlElementEntry,
  HtmlParseMap,
  HtmlTextPatch,
  HtmlUdeCommitResult,
  HtmlUdeDiagnosticError,
  HtmlUdeTransactionRequest,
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

export function escapeHtmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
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

  request.operations.forEach((op, index) => {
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
        const hits: number[] = [];
        let cursor = 0;
        while (cursor <= hay.length - op.oldText.length) {
          const at = hay.indexOf(op.oldText, cursor);
          if (at < 0) break;
          hits.push(scopeStart + at);
          cursor = at + op.oldText.length;
        }
        if (hits.length === 0) {
          errors.push({ index, code: "TEXT_NOT_FOUND", message: "未在目标范围内匹配到待替换文本", sid: op.sid });
          return;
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
        patches.push({ from: entry.inner[0], to: entry.inner[1], text: escapeHtmlText(op.text) });
        break;
      }

      case "set_text_node": {
        const entry = parseMap.bySid.get(op.sid);
        if (!entry) {
          errors.push({ index, code: "SID_NOT_FOUND", message: `未找到节点 sid=${op.sid}`, sid: op.sid });
          return;
        }
        const tn = entry.textNodes[op.index];
        if (!tn) {
          errors.push({
            index,
            code: "INVALID_OPERATION",
            message: `节点 sid=${op.sid} 不存在第 ${op.index} 个直接子文本节点`,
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
          const headEntry = parseMap.elements.find((e) => e.tag === "head");
          const at = headEntry ? headEntry.inner[1] : 0;
          patches.push({
            from: at,
            to: at,
            text: `<style>:root { ${tokenName}: ${op.value}; }</style>`,
          });
        }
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

  return {
    ok: true,
    nextSource,
    appliedPatches: sortedAsc,
    nextRevision,
    nextContentHash,
    errors: [],
  };
}
