import {
  buildHtmlParseMap,
  buildStaticProbeReport,
  executeHtmlUdeOperations,
  foldHtmlVault,
  getHtmlUdeSession,
  inspectHtmlStructure,
  serializeHtmlUdeForDisk,
  upsertHtmlUdeSession,
  type HtmlElementEntry,
  type HtmlProbeReportV2,
  type HtmlUdeOp,
  type HtmlUdeSession,
} from "../htmlUde";
import { edStore } from "../store/edStore";
import { ensureHeadlessSession } from "./edService";
import { buildPendingDiffTargetIndex, projectAgentDiffAwareness } from "../diffCore";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-API-ED-ED-EDIT-168, BR-AG-DATA-018-API-ED-ED-EDIT-168
 * type:     API
 * chain:    ED-EDIT, AG-TURN
 * rules:    BR-ED-DATA-010, BR-AG-DATA-018
 * boundary: in=HtmlAgentInspectOrStageArgs | out=VaultFoldedHtmlInspectSnapshotOrValidatedStageDiffPayload | does_not=write_disk_or_expose_raw_base64_blobs
 */

export type HtmlInspectMode =
  | "overview"
  | "outline"
  | "query"
  | "read_node"
  | "runtime_check"
  | "runtime_probe";

export interface HtmlOpCatalogEntry {
  op: string;
  domain: "text" | "structure" | "style" | "data" | "replace";
  summary: string;
  params: string;
  example: Record<string, unknown>;
}

const HTML_OP_CATALOG: HtmlOpCatalogEntry[] = [
  {
    op: "set_text",
    domain: "text",
    summary:
      "设置目标 sid 元素的纯文本内容（自动 HTML 转义）；含子元素时默认拒绝（FLATTEN_REJECTED），需显式 allowFlattenChildren=true",
    params: "{ op: 'set_text', sid: number, text: string, allowFlattenChildren?: boolean }",
    example: { op: "set_text", sid: 5, text: "2026 年度经营总览" },
  },
  {
    op: "set_text_node",
    domain: "text",
    summary: "精准替换目标 sid 元素的第 textNodeIndex 个直接子文本节点，保留兄弟与内联子元素",
    params: "{ op: 'set_text_node', sid: number, textNodeIndex: number, text: string }",
    example: { op: "set_text_node", sid: 8, textNodeIndex: 0, text: "核心结论：" },
  },
  {
    op: "wrap_text",
    domain: "text",
    summary: "在目标 sid 的指定子文本区间 [start, end) 外包裹行内标签（如 strong / mark / span）",
    params: "{ op: 'wrap_text', sid: number, index: number, start: number, end: number, tag: string, attrs?: Record<string,string> }",
    example: { op: "wrap_text", sid: 8, index: 0, start: 0, end: 4, tag: "strong" },
  },
  {
    op: "str_replace",
    domain: "replace",
    summary: "在全文档或指定 sid 范围内执行精确源码字符串替换（歧义时自动拒绝）",
    params: "{ op: 'str_replace', oldText: string, newText: string, sid?: number, replaceAll?: boolean }",
    example: { op: "str_replace", sid: 12, oldText: "Q3", newText: "Q4" },
  },
  {
    op: "replace_element",
    domain: "structure",
    summary: "整体替换指定 sid 元素的 outerHTML",
    params: "{ op: 'replace_element', sid: number, html: string }",
    example: { op: "replace_element", sid: 10, html: '<section class="kpi"><h3>营收</h3><p>¥185M</p></section>' },
  },
  {
    op: "set_inner_html",
    domain: "structure",
    summary: "替换指定 sid 元素的 innerHTML（保留外层标签与属性）",
    params: "{ op: 'set_inner_html', sid: number, html: string }",
    example: { op: "set_inner_html", sid: 10, html: "<li>要点一</li><li>要点二</li>" },
  },
  {
    op: "insert_html",
    domain: "structure",
    summary: "相对指定 sid 在 before / after / prepend / append 位置插入 HTML 片段",
    params: "{ op: 'insert_html', sid: number, position: 'before'|'after'|'prepend'|'append', html: string }",
    example: { op: "insert_html", sid: 10, position: "after", html: "<p>补充说明</p>" },
  },
  {
    op: "remove",
    domain: "structure",
    summary: "删除指定 sid 元素",
    params: "{ op: 'remove', sid: number }",
    example: { op: "remove", sid: 15 },
  },
  {
    op: "move",
    domain: "structure",
    summary: "将 sid 元素移动到 refSid 之前或之后",
    params: "{ op: 'move', sid: number, position: 'before'|'after', refSid: number }",
    example: { op: "move", sid: 14, position: "before", refSid: 11 },
  },
  {
    op: "set_attr",
    domain: "style",
    summary: "新增、修改或删除（value=null）指定 sid 元素的 HTML 属性",
    params: "{ op: 'set_attr', sid: number, name: string, value: string | null }",
    example: { op: "set_attr", sid: 5, name: "data-theme", value: "dark" },
  },
  {
    op: "set_style",
    domain: "style",
    summary: "合并或移除（null）指定 sid 元素的内联 style 属性",
    params: "{ op: 'set_style', sid: number, styles: Record<string, string | null> }",
    example: { op: "set_style", sid: 5, styles: { color: "#0f766e", "font-size": "24px" } },
  },
  {
    op: "set_css_token",
    domain: "style",
    summary: "更新 <style> 中已声明的 CSS 自定义变量（--token）值",
    params: "{ op: 'set_css_token', name: string, value: string }",
    example: { op: "set_css_token", name: "--accent", value: "#0f766e" },
  },
  {
    op: "patch_json_island",
    domain: "data",
    summary: "浅合并更新 <script type=\"application/json\" id=\"...\"> 数据岛字段（零破坏其余数据与脚本）",
    params: "{ op: 'patch_json_island', islandId: string, patch: Record<string, unknown> }",
    example: { op: "patch_json_island", islandId: "metrics", patch: { revenue: 185 } },
  },
  {
    op: "create_scaffold",
    domain: "structure",
    summary: "用标准制片骨架整篇重建文档（report/cards/dashboard，零外部 CDN），覆盖现有内容",
    params: "{ op: 'create_scaffold', kind: 'report'|'cards'|'dashboard', title?: string }",
    example: { op: "create_scaffold", kind: "report", title: "2026 年度经营报告" },
  },
  {
    op: "table_op",
    domain: "structure",
    summary: "表格结构编辑：增删行列或按 row/col 写入单元格 HTML",
    params:
      "{ op: 'table_op', sid: number, action: 'addRow'|'delRow'|'addCol'|'delCol'|'setCell', row?: number, col?: number, html?: string }",
    example: { op: "table_op", sid: 12, action: "setCell", row: 1, col: 2, html: "¥185M" },
  },
  {
    op: "insert_image",
    domain: "structure",
    summary: "按工作区相对路径插入图片（不做 base64 内联，保持单文件外链资产）",
    params:
      "{ op: 'insert_image', sid: number, position: 'before'|'after'|'prepend'|'append', sourceRelPath: string, alt?: string, width?: number|string, height?: number|string }",
    example: {
      op: "insert_image",
      sid: 8,
      position: "after",
      sourceRelPath: "./assets/chart.png",
      alt: "趋势图",
    },
  },
];

/**
 * 桥接宏算子：在进入 `ops.ts` 前由 `uiAgentBridge` 展开为 `insert_html`
 * （图片转内联 data URL / HTML 片段内联），因此不参与执行器 switch。
 */
const HTML_BRIDGE_OP_CATALOG: HtmlOpCatalogEntry[] = [
  {
    op: "embed_image",
    domain: "structure",
    summary:
      "把工作区图片资产内联为自包含 data URL 并插入目标位置（由 SYS-UI-BRIDGE 展开为 insert_html，不访问网络）",
    params:
      "{ op: 'embed_image', sid: number, position: 'before'|'after'|'prepend'|'append', sourceRelPath: string, alt?: string, width?: number|string, height?: number|string }",
    example: {
      op: "embed_image",
      sid: 12,
      position: "after",
      sourceRelPath: ".binder/assets/map.png",
      alt: "区域分布",
    },
  },
  {
    op: "embed_html_asset",
    domain: "structure",
    summary:
      "把工作区 HTML 片段资产内联插入（仅接受 .binder/assets/ 下的 .html，由 SYS-UI-BRIDGE 展开为 insert_html）",
    params:
      "{ op: 'embed_html_asset', sid: number, position: 'before'|'after'|'prepend'|'append', sourceRelPath: string }",
    example: {
      op: "embed_html_asset",
      sid: 12,
      position: "after",
      sourceRelPath: ".binder/assets/kpi.html",
    },
  },
];

/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-465
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=NoInput | out=HtmlOpCatalog | does_not=own_db_truth
 */
export function getHtmlOpCatalog(domain?: string, query?: string) {
  const normDomain = domain?.trim().toLowerCase() ?? "all";
  const normQuery = query?.trim().toLowerCase() ?? "";
  const filtered = HTML_OP_CATALOG.filter((entry) => {
    if (normDomain && normDomain !== "all" && entry.domain !== normDomain) return false;
    if (!normQuery) return true;
    const hay = `${entry.op} ${entry.domain} ${entry.summary} ${entry.params}`.toLowerCase();
    return hay.includes(normQuery);
  });
  return {
    version: "html-ude-catalog-v1",
    domains: ["text", "structure", "style", "data", "replace"],
    total: filtered.length,
    operations: filtered,
    // ED-HTML-1-2：两个桥接宏算子由 SYS-UI-BRIDGE 展开为 insert_html，不进入 ops.ts 执行器。
    bridgeOperations: HTML_BRIDGE_OP_CATALOG,
    totalWithBridge: filtered.length + HTML_BRIDGE_OP_CATALOG.length,
  };
}

async function ensureHtmlUdeSessionReady(relPath: string): Promise<HtmlUdeSession | null> {
  const existing = getHtmlUdeSession(relPath);
  const edSess = edStore.getSnapshot().sessions[relPath];
  if (existing) {
    // ED-HTML-1-3：无头/非活动预览只推进 edStore，htmlUde 会话可能滞后；
    // 与编 store 真值对账，避免下一次 html_edit 基于旧基线生成 before/after。
    if (edSess && edSess.content !== null && edSess.content !== existing.source) {
      return upsertHtmlUdeSession(relPath, edSess.content, { revision: 1, resetJournal: true });
    }
    return existing;
  }
  if (edSess && edSess.content !== null) {
    return upsertHtmlUdeSession(relPath, edSess.content, { revision: 1 });
  }
  const headless = await ensureHeadlessSession(relPath);
  if (!headless) return null;
  const after = getHtmlUdeSession(relPath);
  if (after) return after;
  const loaded = edStore.getSnapshot().sessions[relPath];
  if (loaded && loaded.content !== null) {
    return upsertHtmlUdeSession(relPath, loaded.content, { revision: 1 });
  }
  return null;
}

function summarizeElementText(source: string, el: HtmlElementEntry, maxChars = 120): string {
  const raw = source
    .slice(el.inner[0], el.inner[1])
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return raw.length > maxChars ? `${raw.slice(0, maxChars)}…` : raw;
}

function foldSnippet(raw: string, maxChars = 4000): string {
  const folded = foldHtmlVault(raw).foldedSource;
  if (folded.length <= maxChars) return folded;
  return `${folded.slice(0, maxChars)}\n<!-- truncated (${folded.length} chars) -->`;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-466
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceText | out=HtmlDocumentInspection | does_not=own_db_truth
 */
export async function inspectHtmlDocument(
  relPath: string,
  mode: HtmlInspectMode = "overview",
  options: Record<string, unknown> = {},
): Promise<Record<string, unknown> | null> {
  const session = await ensureHtmlUdeSessionReady(relPath);
  if (!session) return null;

  const pendingDiffs = projectAgentDiffAwareness({ relPath, onlyPending: true });
  const pendingDiffMeta = pendingDiffs.length > 0 ? { pendingDiffs } : {};
  const pendingTargetIdx = pendingDiffs.length > 0 ? buildPendingDiffTargetIndex(relPath) : null;

  const baseMeta = {
    relPath,
    docRevision: session.docRevision,
    contentHash: session.contentHash,
    trustState: session.trustState,
    canvasWidth: session.canvasWidth,
    integrity: session.integrity,
    vaultCount: session.vault.list.length,
    ...pendingDiffMeta,
  };

  if (mode === "overview") {
    const headingsAndLandmarks = session.parseMap.elements
      .filter((el) =>
        /^(h[1-6]|header|nav|main|section|article|aside|footer|table|canvas|svg|script)$/.test(el.tag),
      )
      .slice(0, 80)
      .map((el) => {
        const hitDiffs = pendingTargetIdx?.get(`sid:${el.sid}`);
        return {
          sid: el.sid,
          tag: el.tag,
          id: el.idAttr,
          className: el.className || undefined,
          bindTarget: el.bindTarget || undefined,
          line: el.line,
          textPreview: el.tag === "script" ? undefined : summarizeElementText(session.source, el, 90),
          ...(hitDiffs?.length ? { pendingDiffIds: hitDiffs } : {}),
        };
      });

    const jsonIslands = session.parseMap.elements
      .filter((el) => {
        if (el.tag !== "script") return false;
        const startRaw = session.source.slice(el.startTag[0], el.startTag[1]);
        return /type\s*=\s*["']application\/json["']/i.test(startRaw);
      })
      .map((el) => ({
        sid: el.sid,
        islandId: el.idAttr ?? el.bindTarget ?? `sid_${el.sid}`,
        line: el.line,
        byteLength: el.inner[1] - el.inner[0],
      }));

    return {
      ...baseMeta,
      elementCount: session.parseMap.elements.length,
      scriptCount: session.parseMap.elements.filter((e) => e.tag === "script").length,
      styleCount: session.parseMap.elements.filter((e) => e.tag === "style").length,
      jsonIslands,
      outline: headingsAndLandmarks,
    };
  }

  if (mode === "outline") {
    const limit = typeof options.limit === "number" ? Math.min(200, Math.max(1, options.limit)) : 120;
    const outline = session.parseMap.elements
      .filter((e) => !["html", "head", "meta", "link"].includes(e.tag))
      .slice(0, limit)
      .map((el) => {
        const hitDiffs = pendingTargetIdx?.get(`sid:${el.sid}`);
        return {
          sid: el.sid,
          tag: el.tag,
          id: el.idAttr,
          className: el.className || undefined,
          path: el.path,
          line: el.line,
          textPreview: el.tag === "script" || el.tag === "style" ? undefined : summarizeElementText(session.source, el, 80),
          ...(hitDiffs?.length ? { pendingDiffIds: hitDiffs } : {}),
        };
      });
    return { ...baseMeta, totalElements: session.parseMap.elements.length, outline };
  }

  if (mode === "query") {
    const tag = typeof options.tag === "string" ? options.tag.trim().toLowerCase() : "";
    const id = typeof options.id === "string" ? options.id.trim() : "";
    const className = typeof options.className === "string" ? options.className.trim() : "";
    const textContains =
      typeof options.textContains === "string" ? options.textContains.trim().toLowerCase() : "";
    const bindTarget = typeof options.bindTarget === "string" ? options.bindTarget.trim() : "";
    const limit = typeof options.limit === "number" ? Math.min(50, Math.max(1, options.limit)) : 20;

    const hits = session.parseMap.elements
      .filter((el) => {
        if (tag && el.tag !== tag) return false;
        if (id && el.idAttr !== id) return false;
        if (className && !el.className.split(/\s+/).includes(className)) return false;
        if (bindTarget && el.bindTarget !== bindTarget) return false;
        if (textContains) {
          const text = summarizeElementText(session.source, el, 400).toLowerCase();
          if (!text.includes(textContains)) return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((el) => {
        const hitDiffs = pendingTargetIdx?.get(`sid:${el.sid}`);
        return {
          sid: el.sid,
          tag: el.tag,
          id: el.idAttr,
          className: el.className || undefined,
          path: el.path,
          line: el.line,
          outerHtml: foldSnippet(session.source.slice(el.range[0], el.range[1]), 1200),
          ...(hitDiffs?.length ? { pendingDiffIds: hitDiffs } : {}),
        };
      });

    return { ...baseMeta, count: hits.length, hits };
  }

  if (mode === "read_node") {
    const sid = typeof options.sid === "number" ? options.sid : Number(options.sid ?? 0);
    const el = session.parseMap.bySid.get(sid);
    if (!el) {
      return {
        ...baseMeta,
        found: false,
        error: `未找到 sid=${sid} 对应的 HTML 元素`,
      };
    }
    const children = session.parseMap.elements
      .filter((c) => c.parentSid === el.sid)
      .map((c) => ({ sid: c.sid, tag: c.tag, id: c.idAttr, line: c.line }));
    const nodePendingDiffs = pendingTargetIdx?.get(`sid:${el.sid}`);
    return {
      ...baseMeta,
      found: true,
      node: {
        sid: el.sid,
        tag: el.tag,
        id: el.idAttr,
        className: el.className || undefined,
        bindTarget: el.bindTarget || undefined,
        parentSid: el.parentSid,
        path: el.path,
        line: el.line,
        children,
        outerHtml: foldSnippet(session.source.slice(el.range[0], el.range[1]), 4000),
        innerHtml: foldSnippet(session.source.slice(el.inner[0], el.inner[1]), 3000),
        ...(nodePendingDiffs?.length ? { pendingDiffIds: nodePendingDiffs } : {}),
      },
    };
  }

  // mode === "runtime_check" | "runtime_probe"
  // 只认「同一内容指纹 + runtime 模式」的报告；编辑后的旧报告一律视为陈旧，不再假绿。
  const cached = session.lastProbeReport as HtmlProbeReportV2 | null;
  const fresh = Boolean(
    cached &&
      cached.mode === "runtime" &&
      cached.sourceHash &&
      cached.sourceHash === session.contentHash,
  );
  if (!fresh) {
    const staticReport = buildStaticProbeReport(session.source, session.parseMap, session.canvasWidth);
    return {
      ...baseMeta,
      report: { ...staticReport, sourceHash: session.contentHash },
      probeStatus: "stale",
      diagnostics: [],
      needsSelfHeal: session.integrity.truncated || session.integrity.digestMismatch,
    };
  }
  const report = cached as HtmlProbeReportV2;
  const needsSelfHeal =
    !report.ok || session.integrity.truncated || session.integrity.digestMismatch;
  return {
    ...baseMeta,
    report,
    probeStatus: "fresh",
    diagnostics: buildProbeDiagnostics(report),
    needsSelfHeal,
  };
}

function buildProbeDiagnostics(report: HtmlProbeReportV2) {
  const diagnostics: Array<Record<string, unknown>> = [];
  for (const error of report.runtimeErrors.slice(0, 20)) {
    diagnostics.push({
      code: error.kind === "console_error" ? "HTML_CONSOLE_ERROR" : "HTML_RUNTIME_ERROR",
      severity: "error",
      message: error.message,
      ...(typeof error.line === "number" ? { line: error.line } : {}),
    });
  }
  for (const asset of report.brokenAssets.slice(0, 10)) {
    diagnostics.push({
      code: "HTML_BROKEN_ASSET",
      severity: "error",
      message: `断图/零尺寸图片：${asset.url}`,
      ...(asset.sid ? { sid: asset.sid } : {}),
    });
  }
  for (const node of report.overflowNodes.slice(0, 10)) {
    diagnostics.push({
      code: "HTML_HORIZONTAL_OVERFLOW",
      severity: "warning",
      message: `节点横向溢出（right=${node.right}）`,
      sid: node.sid,
    });
  }
  for (const pair of report.overlapPairs.slice(0, 10)) {
    diagnostics.push({
      code: "HTML_BLOCK_OVERLAP",
      severity: "warning",
      message: `块重叠：sid:${pair.aSid} 与 sid:${pair.bSid}（重叠 ${Math.round(pair.overlapRatio * 100)}%）`,
      sid: pair.aSid,
    });
  }
  if (report.emptyStateDetected) {
    diagnostics.push({
      code: "HTML_EMPTY_STATE",
      severity: "warning",
      message: "页面近似空态（正文极少且无图片/表格/交互元素）",
    });
  }
  return diagnostics;
}

export interface HtmlStageRequest {
  operations: HtmlUdeOp[];
  expectedRevision?: number;
  expectedContentHash?: string;
  dryRun?: boolean;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-523
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlEditTransaction | out=StagedHtmlEdit | effect=memory | does_not=own_db_truth
 */
export async function stageHtmlEditTransaction(relPath: string, req: HtmlStageRequest) {
  const session = await ensureHtmlUdeSessionReady(relPath);
  if (!session) {
    return {
      ok: false as const,
      error: {
        code: "HTML_SESSION_UNAVAILABLE",
        message: `无法建立 HTML-UDE 会话: ${relPath}`,
      },
    };
  }

  const commit = executeHtmlUdeOperations(session.source, session.parseMap, session.docRevision, {
    operations: req.operations,
    expectedRevision: req.expectedRevision,
    expectedContentHash: req.expectedContentHash,
    dryRun: Boolean(req.dryRun),
  });

  if (!commit.ok) {
    const first = commit.errors[0];
    return {
      ok: false as const,
      error: {
        code: first?.code ?? "HTML_EDIT_FAILED",
        message: first?.message ?? "html_edit 原子试算未通过",
        errors: commit.errors,
      },
    };
  }

  let sanitizedNext: string;
  try {
    sanitizedNext = serializeHtmlUdeForDisk(commit.nextSource);
  } catch (err) {
    return {
      ok: false as const,
      error: {
        code: "UNRESOLVED_VAULT_TOKEN",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }

  const nextMap = buildHtmlParseMap(sanitizedNext, commit.nextRevision, session.parseMap);
  const runtimeCheck = buildStaticProbeReport(sanitizedNext, nextMap, session.canvasWidth);
  // ED-HTML-1-1B：编辑路径先做真实结构体检；运行态诊断由画布在应用提案后回传，
  // 由下一步 html_inspect(runtime_probe) 读取（避免用「静态假绿」冒充运行态）。
  const structure = inspectHtmlStructure(sanitizedNext);
  const needsSelfHeal = structure.truncated || structure.errorCount > 0;
  // DiffCore P0：提取 HTML-UDE 变更后的存活 sid 作为结构化锚点（纯 remove 回退父级存活 sid）
  const rawSids: number[] = [];
  for (const op of req.operations) {
    const rec = op as unknown as Record<string, unknown>;
    if (typeof rec.sid === "number" && Number.isFinite(rec.sid) && rec.sid > 0 && !rawSids.includes(rec.sid)) {
      rawSids.push(rec.sid);
    }
    if (typeof rec.refSid === "number" && Number.isFinite(rec.refSid) && rec.refSid > 0 && !rawSids.includes(rec.refSid)) {
      rawSids.push(rec.refSid);
    }
  }
  const survivingSids: number[] = [];
  for (const sid of rawSids) {
    if (nextMap.bySid.has(sid) && !survivingSids.includes(sid)) {
      survivingSids.push(sid);
    } else {
      const prevEl = session.parseMap.bySid.get(sid);
      const parentSid = prevEl?.parentSid;
      if (typeof parentSid === "number" && nextMap.bySid.has(parentSid) && !survivingSids.includes(parentSid)) {
        survivingSids.push(parentSid);
      }
    }
  }
  const primarySid = survivingSids[0];
  const primaryEl = typeof primarySid === "number" ? nextMap.bySid.get(primarySid) : undefined;
  const anchor = typeof primarySid === "number"
    ? {
        kind: "html_dom" as const,
        primarySid,
        fallbackSids: survivingSids.slice(1),
        ...(primaryEl?.path ? { cssPath: primaryEl.path } : {}),
        ...(typeof primaryEl?.line === "number" ? { line: primaryEl.line } : {}),
      }
    : {
        kind: "document_scope" as const,
        domain: "html",
      };
  const edSnap = edStore.getSnapshot();
  const edSess = edSnap.sessions[relPath];
  const isCurrentActive = edSnap.openPath === relPath;
  const draftMode = isCurrentActive
    ? "current_editor"
    : edSess?.isHeadless
      ? "headless_session"
      : "open_session";

  return {
    ok: true as const,
    targetPath: relPath,
    hostKind: "html_canvas" as const,
    anchor,
    dryRun: Boolean(req.dryRun),
    draftMode,
    snapshotSource: isCurrentActive ? "active_editor" : "headless_editor_session",
    baseSessionVersion: edSess?.sessionVersion ?? null,
    baseContentHash: edSess?.contentHash ?? null,
    prevRevision: session.docRevision,
    nextRevision: commit.nextRevision,
    prevContentHash: session.contentHash,
    nextContentHash: commit.nextContentHash,
    appliedPatchesCount: commit.appliedPatches.length,
    beforeSource: session.source,
    beforeSnippet: foldSnippet(session.source, 2400),
    afterSnippet: foldSnippet(sanitizedNext, 2400),
    nextSource: sanitizedNext,
    runtimeCheck,
    structureWarnings: structure.warnings,
    runtimeCheckDeferred: true,
    probeStatus: "deferred",
    needsSelfHeal,
  };
}

// ED-HTML-3-1：供 SYS `layoutAuditProbe.ts` / `visualCapture.ts` 穿透 iframe 的统一只读入口。
export {
  requestActiveHtmlLayoutProbe,
  requestActiveHtmlVisualCapture,
  type HtmlLayoutProbeResponse,
  type HtmlVisualCaptureResponse,
} from "../htmlUde";
