import { parse } from "parse5";
import type { HtmlEnvelope, HtmlUdeWarning } from "./types";
import { parseHtmlEnvelope } from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-172
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndEnvelopePolicy | out=EnvelopeDiagnosticsAndAppliedBomEolTrailingNewline | does_not=mutate_source_without_explicit_apply
 */

const MAX_STRUCTURE_MESSAGES = 8;

export interface HtmlEnvelopeDiagnostics {
  bom: boolean;
  eol: "\n" | "\r\n";
  trailingNewline: boolean;
  mixedEol: boolean;
  crlfCount: number;
  lfOnlyCount: number;
  warnings: HtmlUdeWarning[];
}

/**
 * 激活 `parseHtmlEnvelope` 校验链路：返回 BOM/换行/尾换行诊断与可回传告警。
 * 只诊断，不修改源码；需要落盘保真时由 `applyHtmlEnvelope` 显式应用。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-075
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=HtmlSourceText | out=HtmlEnvelopeDiagnostics | does_not=own_decision
 */
export function inspectHtmlEnvelope(source: string): HtmlEnvelopeDiagnostics {
  const { envelope, text } = parseHtmlEnvelope(source);
  const crlfCount = (text.match(/\r\n/g) ?? []).length;
  const lfOnlyCount = (text.replace(/\r\n/g, "").match(/\n/g) ?? []).length;
  const mixedEol = crlfCount > 0 && lfOnlyCount > 0;
  const warnings: HtmlUdeWarning[] = [];
  if (mixedEol) {
    warnings.push({
      code: "ENVELOPE_MIXED_EOL",
      message: `检测到混合换行（CRLF ${crlfCount} 处 / LF ${lfOnlyCount} 处），保存后新增行沿用主换行`,
    });
  }
  return {
    bom: envelope.bom,
    eol: envelope.eol,
    trailingNewline: envelope.trailingNewline,
    mixedEol,
    crlfCount,
    lfOnlyCount,
    warnings,
  };
}

/**
 * 按既有信封策略归一化待落盘源码（BOM / 主换行 / 尾换行）。
 * 无损编辑只在显式保存路径调用，不参与每次事务提交。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-530
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndEnvelope | out=AppliedHtmlEnvelope | effect=memory | does_not=own_db_truth
 */
export function applyHtmlEnvelope(source: string, envelope: HtmlEnvelope): string {
  let next = source;
  if (next.charCodeAt(0) === 0xfeff) next = next.slice(1);
  if (envelope.eol === "\n") {
    next = next.replace(/\r\n/g, "\n");
  } else {
    next = next.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  }
  if (envelope.trailingNewline) {
    if (!next.endsWith(envelope.eol)) next = `${next}${envelope.eol}`;
  } else {
    while (next.endsWith("\n") || next.endsWith("\r")) {
      next = next.replace(/\r?\n$/, "");
    }
  }
  return envelope.bom ? `\uFEFF${next}` : next;
}

export interface HtmlStructureDiagnostics {
  errorCount: number;
  truncated: boolean;
  messages: string[];
  warnings: HtmlUdeWarning[];
}

/**
 * 轻量结构体检：不使用 `sourceCodeLocationInfo`，只收集 parse5 解析错误与
 * `</html>` 截断信号，作为事务的**非阻断**告警回传。
 */
/**
 * @GOV
 * codes:    BR-ED-DATA-010-QUERY-ED-ED-EDIT-468
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceText | out=HtmlStructureReport | does_not=own_db_truth
 */
export function inspectHtmlStructure(source: string): HtmlStructureDiagnostics {
  const messages: string[] = [];
  let errorCount = 0;
  try {
    parse(source, {
      onParseError: (error) => {
        errorCount += 1;
        if (messages.length < MAX_STRUCTURE_MESSAGES) {
          messages.push(`${error.code}@${error.startLine}:${error.startCol}`);
        }
      },
    });
  } catch (err) {
    errorCount += 1;
    messages.push(err instanceof Error ? err.message : String(err));
  }
  const lower = source.toLowerCase();
  const truncated = lower.includes("<html") && !lower.includes("</html>");
  const warnings: HtmlUdeWarning[] = [];
  if (truncated) {
    warnings.push({
      code: "STRUCTURE_TRUNCATED",
      message: "HTML 缺少 </html> 闭合标签（文件可能被截断）",
    });
  }
  if (errorCount > 0) {
    warnings.push({
      code: "STRUCTURE_PARSE_ERROR",
      message: `parse5 报告 ${errorCount} 处结构异常：${messages.join(", ")}`,
    });
  }
  return { errorCount, truncated, messages, warnings };
}
