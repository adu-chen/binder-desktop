import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import katex from "katex";
import {
  loadDocxForPreview,
  parseDocxBytesForPreview,
  resolveDocxFontStack,
  decodeSymbolText,
  ommlToLatex,
  PAGE_MARK,
  TOTAL_PAGES_MARK,
  type DocxPreviewDocument,
  type Block,
  type Run,
  type ParaFormat,
  type StyleDisplay,
  type TableStyleDisplay,
  type SectionInfo,
} from "./docxEngineBridge";
import type {
  TableModel,
  TableCell,
  CellBorder,
  CellBorders,
  TableBorders,
  HfParagraph,
  TextboxDisplay,
  ChartDisplay,
  DiagramDisplay,
} from "../../../packages/genoffice/docx-engine/src/types";
import { measureBlocks } from "../../../packages/genoffice/docs-renderer/pagination-measure";
import {
  assignSections,
  effectiveBottomPx,
  effectiveTopPx,
  sectionGeoms,
  sectionPageBox,
} from "../../../packages/genoffice/docs-renderer/pagination-sections";
import { sliceWithLineSplit } from "../../../packages/genoffice/docs-renderer/pagination-lines";

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * 原生 DOCX 只读预览组件：
 * - 真实 A4/分节纸张画布（含页眉、页脚、页码、水印、页边距）
 * - 基于 `docs-renderer` (`measureBlocks` + `sliceWithLineSplit`) 的行级与表格行级精确切页
 * - 四段式全出血分页缝（页尾白底补足 + 当页页脚 + 桌面装订灰缝 + 下页页眉），正文仅渲染一次（跨页选区连续不重复）
 * - 独立滚动视口 + 单次缩放控制 + 底部页码导航栏
 */

const twipsToPx = (twips: number | undefined): number => ((twips ?? 0) * 96) / 1440;
export const MAX_DOCX_BLOCKS = 12000;

function normalizeHexColor(hex: string | undefined): string | undefined {
  if (!hex || hex === "auto") return undefined;
  const cleaned = hex.replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned}` : undefined;
}

function renderKatexHtml(latex: string, displayMode: boolean): string | null {
  const trimmed = latex.trim();
  if (!trimmed) return null;
  try {
    return katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      output: "htmlAndMathml",
    });
  } catch {
    return null;
  }
}

const HIGHLIGHT_COLOR_MAP: Record<string, string> = {
  yellow: "#fff566",
  green: "#95de64",
  cyan: "#5cdbd3",
  magenta: "#ff85c0",
  blue: "#69b1ff",
  red: "#ff7875",
  darkBlue: "#1d39c4",
  darkCyan: "#006d75",
  darkGreen: "#237804",
  darkMagenta: "#9e1068",
  darkRed: "#a8071a",
  darkYellow: "#d4b106",
  darkGray: "#8c8c8c",
  lightGray: "#d9d9d9",
  black: "#262626",
};

function borderCss(b: CellBorder | undefined): string | undefined {
  if (!b) return undefined;
  if (b.style === "none" || b.style === "nil") return "none";
  const widthPt = b.szEighths ? Math.max(0.5, b.szEighths / 8) : 0.75;
  const lineStyle =
    b.style === "dashed" || b.style === "dashSmallGap"
      ? "dashed"
      : b.style === "dotted"
        ? "dotted"
        : b.style === "double"
          ? "double"
          : "solid";
  const color = normalizeHexColor(b.color) ?? "#595959";
  return `${ lineStyle === "double" ? Math.max(3, widthPt * 2) : widthPt }pt ${lineStyle} ${color}`;
}

/** 将段落的 runs 按字符偏移切分为前后两段（用于跨页段落按精确行盒边界拆行，保持正文仅渲染一次）。 */
function sliceRunsByCharOffset(runs: Run[], startChar: number, endChar?: number): Run[] {
  const out: Run[] = [];
  let cursor = 0;
  const limit = endChar ?? Number.POSITIVE_INFINITY;
  for (const run of runs) {
    if (run.vanish) continue;
    const len = run.image ? 1 : run.text.length;
    const runStart = cursor;
    const runEnd = cursor + len;
    cursor = runEnd;
    if (runEnd <= startChar || runStart >= limit) continue;
    if (run.image) {
      out.push(run);
      continue;
    }
    const localStart = Math.max(0, startChar - runStart);
    const localEnd = Math.min(run.text.length, limit - runStart);
    if (localEnd > localStart) {
      out.push({
        ...run,
        text: run.text.slice(localStart, localEnd),
      });
    }
  }
  return out;
}

/** 在测量 DOM 块内用 Range 二分查找给定相对 Y 坐标对应的字符偏移量。 */
function findCharOffsetAtRelativeY(blockEl: HTMLElement, targetRelY: number): number | null {
  if (typeof document === "undefined" || typeof document.createRange !== "function") return null;
  const blockRect = blockEl.getBoundingClientRect();
  if (blockRect.height <= 0) return null;
  const targetScreenY = blockRect.top + targetRelY;

  // 收集正文文本节点（跳过 data-docx-list-marker 列表符号）
  const textNodes: Array<{ node: Text; start: number; end: number }> = [];
  let totalChars = 0;
  const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest("[data-docx-list-marker]")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let current: Node | null = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const len = textNode.data.length;
    if (len > 0) {
      textNodes.push({ node: textNode, start: totalChars, end: totalChars + len });
      totalChars += len;
    }
    current = walker.nextNode();
  }
  if (totalChars <= 1 || textNodes.length === 0) return null;

  const range = document.createRange();
  const charRectAt = (charIndex: number): DOMRect | null => {
    const clamped = Math.max(0, Math.min(totalChars - 1, charIndex));
    const entry = textNodes.find((t) => clamped >= t.start && clamped < t.end);
    if (!entry) return null;
    const offset = clamped - entry.start;
    try {
      range.setStart(entry.node, offset);
      range.setEnd(entry.node, Math.min(entry.node.data.length, offset + 1));
      const rect = range.getClientRects().item(0) ?? range.getBoundingClientRect();
      return rect.height > 0 || rect.width > 0 ? rect : null;
    } catch {
      return null;
    }
  };

  let low = 1;
  let high = totalChars - 1;
  let best: number | null = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const rect = charRectAt(mid);
    if (!rect) break;
    if (rect.top >= targetScreenY - 1.5) {
      best = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  range.detach?.();
  if (best === null || best <= 0 || best >= totalChars) return null;
  return best;
}

/** 在测量表格 DOM 内查找跨页边界对应的行下标。 */
function findTableRowSplitAtRelativeY(tableEl: HTMLElement, targetRelY: number, totalRows: number): number | null {
  const tableRect = tableEl.getBoundingClientRect();
  if (tableRect.height <= 0) return null;
  const targetScreenY = tableRect.top + targetRelY;
  const rows = Array.from(tableEl.querySelectorAll(":scope > tbody > tr, :scope > tr")) as HTMLElement[];
  if (rows.length <= 1) return null;
  for (let r = 1; r < Math.min(rows.length, totalRows); r++) {
    const rowRect = rows[r].getBoundingClientRect();
    if (rowRect.top >= targetScreenY - 2) {
      return r;
    }
  }
  return null;
}

interface PageSeamBreak {
  /** 切页后进入的新页码（2..N） */
  pageNumber: number;
  /** 上一页剩余留白高度（CSS px） */
  fill: number;
  /** 切页所在的节下标 */
  sectionIndex: number;
  /** block = 块前换页；para = 段内按字符偏移换页；table = 表格按行换页 */
  kind: "block" | "para" | "table";
  /** 在 visibleBlocks 中的下标 */
  blockIndex: number;
  /** 当 kind === "para" 时的字符偏移；当 kind === "table" 时的行下标 */
  splitOffset?: number;
}

interface ComputedLayout {
  breaks: PageSeamBreak[];
  lastFill: number;
  totalPages: number;
}

function renderRunNode(
  run: Run,
  key: string | number,
  paraFont: string | undefined,
  paraSizePt: number,
  paraBold: boolean | undefined,
  paraItalic: boolean | undefined,
  paraColor: string | undefined,
  doc: DocxPreviewDocument,
  pageNumber?: number,
  totalPages?: number,
): ReactNode {
  if (run.vanish) return null;

  if (run.image) {
    if (run.image.rule) {
      const r = run.image.rule;
      return (
        <span
          key={key}
          style={{
            display: "block",
            width: r.widthPx ? `${r.widthPx}px` : "100%",
            height: `${r.thicknessPx ?? 1}px`,
            backgroundColor: normalizeHexColor(r.colorHex) ?? "#8c8c8c",
            margin: r.align === "center" ? "6px auto" : r.align === "right" ? "6px 0 6px auto" : "6px 0",
          }}
        />
      );
    }
    if (run.image.dataUrl) {
      const transforms: string[] = [];
      if (run.image.rotDeg) transforms.push(`rotate(${run.image.rotDeg}deg)`);
      if (run.image.flipH) transforms.push("scaleX(-1)");
      if (run.image.flipV) transforms.push("scaleY(-1)");
      return (
        <img
          key={key}
          src={run.image.dataUrl}
          alt=""
          style={{
            display: "inline-block",
            verticalAlign: "middle",
            width: run.image.widthPx ? `${run.image.widthPx}px` : undefined,
            height: run.image.heightPx ? `${run.image.heightPx}px` : undefined,
            maxWidth: "100%",
            transform: transforms.length > 0 ? transforms.join(" ") : undefined,
            border: run.image.border
              ? `${run.image.border.widthPt}pt solid #${run.image.border.color}`
              : undefined,
          }}
        />
      );
    }
  }

  const charStyle: StyleDisplay | undefined = run.styleId
    ? doc.parsed.styles.get(run.styleId)?.display
    : undefined;

  const rawFont = run.eastAsiaFont ?? run.font ?? run.fontAscii ?? charStyle?.font ?? charStyle?.fontAscii ?? paraFont;
  const { fontFamily, fontWeight: suffixWeight } = resolveDocxFontStack(
    rawFont,
    doc.defaults.eastAsiaFont,
    doc.fontSubstitutions,
  );

  const sizeHalfPoints = run.sizeHalfPoints ?? charStyle?.sizeHalfPoints;
  const fontSizePt = sizeHalfPoints ? sizeHalfPoints / 2 : paraSizePt;
  const isBold = run.bold ?? charStyle?.bold ?? paraBold;
  const isItalic = run.italic ?? charStyle?.italic ?? paraItalic;
  const isUnderline = run.underline ?? charStyle?.underline;
  const isStrike = run.strike ?? charStyle?.strike;
  const rawColor =
    run.color === "auto"
      ? doc.defaults.color
      : normalizeHexColor(run.color) ??
        normalizeHexColor(run.themeColor) ??
        normalizeHexColor(charStyle?.color) ??
        paraColor ??
        doc.defaults.color;

  const highlightBg = run.highlight ? HIGHLIGHT_COLOR_MAP[run.highlight] : undefined;
  const shadingBg = normalizeHexColor(run.shading);
  const caps = run.caps ?? charStyle?.caps;
  const charSpacingTwips = run.charSpacingTwips ?? charStyle?.charSpacingTwips;

  let displayText = run.text ?? "";
  if (pageNumber !== undefined && displayText.includes(PAGE_MARK)) {
    displayText = displayText.split(PAGE_MARK).join(String(pageNumber));
  }
  if (totalPages !== undefined && displayText.includes(TOTAL_PAGES_MARK)) {
    displayText = displayText.split(TOTAL_PAGES_MARK).join(String(totalPages));
  }
  if (rawFont) {
    displayText = decodeSymbolText(rawFont, displayText) ?? displayText;
  }

  const decorations: string[] = [];
  if (isUnderline || run.link) decorations.push("underline");
  if (isStrike) decorations.push("line-through");

  const style: CSSProperties = {
    fontFamily,
    fontSize: `${fontSizePt}pt`,
    fontWeight: isBold ? 700 : suffixWeight ?? 400,
    fontStyle: isItalic ? "italic" : undefined,
    color: run.link && !run.color ? "#1677ff" : rawColor,
    backgroundColor: highlightBg ?? shadingBg,
    textDecoration: decorations.length > 0 ? decorations.join(" ") : undefined,
    textTransform: caps === "all" ? "uppercase" : undefined,
    fontVariant: caps === "small" ? "small-caps" : undefined,
    letterSpacing: charSpacingTwips ? `${twipsToPx(charSpacingTwips)}px` : undefined,
    verticalAlign:
      run.vertAlign === "superscript"
        ? "super"
        : run.vertAlign === "subscript"
          ? "sub"
          : undefined,
  };

  if (run.vertAlign === "superscript" || run.vertAlign === "subscript") {
    style.fontSize = `${Math.max(6, fontSizePt * 0.72)}pt`;
  }

  if (run.math) {
    const inlineLatex = run.math.omml ? ommlToLatex(run.math.omml) : null;
    const html = inlineLatex ? renderKatexHtml(inlineLatex, false) : null;
    if (html) {
      return (
        <span
          key={key}
          className="docx-formula-inline"
          style={{ fontSize: style.fontSize }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    return (
      <span key={key} className="docx-formula-inline" style={{ ...style, fontStyle: "italic" }}>
        {displayText}
      </span>
    );
  }

  if (run.noteRef) {
    return (
      <sup
        key={key}
        className="docx-note-ref"
        title={`${run.noteRef.kind === "footnote" ? "脚注" : "尾注"} ${run.text}`}
        style={{ ...style, fontSize: `${Math.max(7, fontSizePt * 0.72)}pt`, color: "#1677ff" }}
      >
        [{displayText}]
      </sup>
    );
  }

  if (run.ruby) {
    return (
      <ruby key={key} style={style}>
        {displayText}
        <rt style={{ fontSize: "0.6em" }}>{run.ruby.rt}</rt>
      </ruby>
    );
  }

  return (
    <span key={key} style={style} title={run.link?.tooltip || run.link?.href}>
      {displayText}
    </span>
  );
}

function HeaderFooterStrip({
  paras,
  fallbackText,
  doc,
  pageNumber,
  totalPages,
  kind,
}: {
  paras?: HfParagraph[] | null;
  fallbackText?: string | null;
  doc: DocxPreviewDocument;
  pageNumber: number;
  totalPages: number;
  kind: "header" | "footer";
}) {
  const hasParas = Boolean(paras && paras.length > 0);
  const cleanFallback = fallbackText
    ?.split(PAGE_MARK)
    .join(String(pageNumber))
    .split(TOTAL_PAGES_MARK)
    .join(String(totalPages))
    .trim();

  if (!hasParas && !cleanFallback && kind === "header") {
    return null;
  }

  return (
    <div className={`docx-hf-strip docx-hf-${kind}`} aria-hidden="true">
      {hasParas ? (
        paras!.map((p, idx) => (
          <div
            key={idx}
            className="docx-hf-para"
            style={{
              textAlign: p.align === "distribute" ? "justify" : p.align ?? (kind === "footer" ? "center" : "left"),
              fontSize: "9pt",
              color: "#6b7280",
              lineHeight: 1.35,
            }}
          >
            {p.runs.map((r, ri) =>
              renderRunNode(r, ri, doc.defaults.eastAsiaFont, 9, false, false, "#6b7280", doc, pageNumber, totalPages),
            )}
          </div>
        ))
      ) : cleanFallback ? (
        <div className="docx-hf-para" style={{ textAlign: "center", fontSize: "9pt", color: "#6b7280" }}>
          {cleanFallback}
        </div>
      ) : null}
      {kind === "footer" && !hasParas && !cleanFallback && (
        <div className="docx-hf-page-num">
          {pageNumber} / {totalPages}
        </div>
      )}
    </div>
  );
}

function DocxPageSeam({
  pageNumber,
  totalPages,
  fill,
  section,
  doc,
}: {
  pageNumber: number;
  totalPages: number;
  fill: number;
  section: SectionInfo;
  doc: DocxPreviewDocument;
}) {
  const settings = section.settings;
  const marginLeft = twipsToPx(settings.marginLeft);
  const marginRight = twipsToPx(settings.marginRight);
  const marginTop = effectiveTopPx(settings, 0);
  const marginBottom = effectiveBottomPx(settings, 0);
  const prevPage = pageNumber - 1;

  return (
    <div
      className="docx-page-seam page-gap"
      data-testid="docx-page-seam"
      data-docx-page-seam={pageNumber}
      aria-label={`第 ${pageNumber} 页分隔`}
      style={{
        marginLeft: -marginLeft,
        marginRight: -marginRight,
      }}
    >
      {/* 1. 当页剩余内容高度补足（纯白纸面，保证每页视觉高度恒等于标准纸张） */}
      <div
        className="docx-page-seam-fill"
        style={{
          height: Math.max(0, fill),
          background: doc.pageColor ? `#${doc.pageColor}` : "#ffffff",
        }}
      />
      {/* 2. 当页底部页边距与页脚区 */}
      <div
        className="docx-page-seam-footer"
        style={{
          minHeight: Math.max(36, marginBottom),
          paddingLeft: marginLeft,
          paddingRight: marginRight,
          background: doc.pageColor ? `#${doc.pageColor}` : "#ffffff",
        }}
      >
        <HeaderFooterStrip
          paras={doc.parsed.footerParas}
          fallbackText={doc.parsed.footerText}
          doc={doc}
          pageNumber={prevPage}
          totalPages={totalPages}
          kind="footer"
        />
      </div>
      {/* 3. 两张纸之间的桌面装订灰缝 */}
      <div
        className="docx-page-seam-gutter"
        style={{
          height: 22,
          background: "var(--bg-sunken, #e7e5e4)",
          borderTop: "1px solid rgba(15, 23, 42, 0.14)",
          borderBottom: "1px solid rgba(15, 23, 42, 0.14)",
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          paddingRight: 16,
          fontSize: 11,
          color: "var(--ink-4, #78716c)",
        }}
      >
        <span className="docx-page-seam-badge">第 {pageNumber} 页</span>
      </div>
      {/* 4. 下一页顶部页边距与页眉区 */}
      <div
        className="docx-page-seam-header"
        style={{
          minHeight: Math.max(36, marginTop),
          paddingLeft: marginLeft,
          paddingRight: marginRight,
          background: doc.pageColor ? `#${doc.pageColor}` : "#ffffff",
        }}
      >
        <HeaderFooterStrip
          paras={doc.parsed.headerParas}
          fallbackText={doc.parsed.headerText}
          doc={doc}
          pageNumber={pageNumber}
          totalPages={totalPages}
          kind="header"
        />
      </div>
    </div>
  );
}

function renderTextboxDisplay(tb: TextboxDisplay, idx: number, doc: DocxPreviewDocument): ReactNode {
  const fill = normalizeHexColor(tb.fill) ?? "#ffffff";
  const borderColor = normalizeHexColor(tb.borderColor) ?? "#d0d7de";
  const borderWidth = tb.borderWidthPx ?? (tb.borderColor ? 1 : 0);
  const borderStyle = tb.borderDash === "dashed" ? "dashed" : tb.borderDash === "dotted" ? "dotted" : "solid";

  return (
    <div
      key={`tb-${idx}`}
      className="docx-textbox-card"
      style={{
        width: tb.widthPx ? `${tb.widthPx}px` : undefined,
        minHeight: tb.heightPx ? `${tb.heightPx}px` : undefined,
        maxWidth: "100%",
        backgroundColor: fill,
        border: borderWidth > 0 ? `${borderWidth}px ${borderStyle} ${borderColor}` : "1px solid #e5e7eb",
        padding: `${tb.insetTopPx ?? 6}px ${tb.insetRightPx ?? 10}px ${tb.insetBottomPx ?? 6}px ${tb.insetLeftPx ?? 10}px`,
        margin: "6px 0",
        boxSizing: "border-box",
        borderRadius: tb.prst === "roundRect" ? 6 : 2,
      }}
    >
      {tb.paras.map((p, pi) => (
        <div
          key={pi}
          style={{
            textAlign: p.align === "distribute" ? "justify" : p.align,
            marginTop: twipsToPx(p.spaceBefore),
            marginBottom: twipsToPx(p.spaceAfter),
            lineHeight: p.lineSpacing ?? 1.25,
          }}
        >
          {p.listMarker ? <span style={{ marginRight: 6 }}>{p.listMarker.text}</span> : null}
          {p.runs.map((r, ri) =>
            renderRunNode(
              r,
              ri,
              doc.defaults.eastAsiaFont,
              doc.defaults.sizePt,
              false,
              false,
              normalizeHexColor(tb.textColor) ?? doc.defaults.color,
              doc,
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function renderChartDisplay(chart: ChartDisplay, doc: DocxPreviewDocument): ReactNode {
  const palette = chart.palette?.map((c) => `#${c.replace(/^#/, "")}`) ?? [
    "#2563eb",
    "#059669",
    "#d97706",
    "#dc2626",
    "#7c3aed",
  ];
  return (
    <div
      className="docx-chart-card"
      style={{
        width: chart.widthPx ? `${Math.min(chart.widthPx, 640)}px` : "100%",
        maxWidth: "100%",
        border: "1px solid #e5e7eb",
        borderRadius: 6,
        padding: "12px 16px",
        margin: "8px 0",
        background: "#fafafa",
      }}
    >
      {chart.title && (
        <div style={{ fontWeight: 600, fontSize: "11pt", textAlign: "center", marginBottom: 8, color: doc.defaults.color }}>
          {chart.title}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {chart.series.map((s, si) => {
          const color = normalizeHexColor(s.color) ?? palette[si % palette.length];
          const maxVal = Math.max(1, ...s.values.map((v) => Math.abs(v ?? 0)));
          return (
            <div key={si} style={{ fontSize: "9.5pt" }}>
              {s.name && <div style={{ fontWeight: 500, marginBottom: 2, color: "#374151" }}>{s.name}</div>}
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                {s.values.slice(0, 8).map((val, vi) => {
                  const pct = val !== null ? Math.round((Math.abs(val) / maxVal) * 100) : 0;
                  const cat = chart.categories[vi] ?? `${vi + 1}`;
                  return (
                    <div key={vi} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 72, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#6b7280" }}>
                        {cat}
                      </span>
                      <div style={{ flex: 1, height: 10, background: "#e5e7eb", borderRadius: 3, overflow: "hidden" }}>
                        <div style={{ width: `${pct}%`, height: "100%", background: color }} />
                      </div>
                      <span style={{ width: 48, textAlign: "right", fontVariantNumeric: "tabular-nums", color: "#374151" }}>
                        {val ?? "-"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function renderDiagramDisplay(diagram: DiagramDisplay): ReactNode {
  return (
    <div
      className="docx-diagram-card"
      style={{
        position: "relative",
        width: diagram.widthPx ? `${diagram.widthPx}px` : "100%",
        height: diagram.heightPx ? `${diagram.heightPx}px` : 180,
        maxWidth: "100%",
        margin: "8px 0",
        overflow: "hidden",
      }}
    >
      {diagram.shapes.map((sp, idx) => (
        <div
          key={idx}
          style={{
            position: "absolute",
            left: sp.xPx,
            top: sp.yPx,
            width: Math.max(2, sp.wPx),
            height: Math.max(2, sp.hPx),
            backgroundColor: normalizeHexColor(sp.fillHex) ?? (sp.texts?.length ? "#f3f4f6" : "transparent"),
            border: sp.lnHex ? `${sp.lnWPx ?? 1}px solid #${sp.lnHex.replace(/^#/, "")}` : undefined,
            borderRadius: sp.prst === "ellipse" ? "50%" : sp.prst === "roundRect" ? 6 : 2,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 4,
            boxSizing: "border-box",
            fontSize: sp.fontSizePt ? `${sp.fontSizePt}pt` : "9.5pt",
            color: normalizeHexColor(sp.textColorHex) ?? "#1f2328",
            textAlign: "center",
          }}
        >
          {sp.texts?.join("\n")}
        </div>
      ))}
    </div>
  );
}

function DocxTableView({
  block,
  table,
  startRow = 0,
  endRow,
  includeRepeatHeaders = false,
  doc,
  dataIdx,
}: {
  block: Block;
  table: TableModel;
  startRow?: number;
  endRow?: number;
  includeRepeatHeaders?: boolean;
  doc: DocxPreviewDocument;
  dataIdx?: number;
}) {
  const totalRows = table.rows.length;
  const finalEndRow = endRow ?? totalRows;
  const tblStyle: TableStyleDisplay | undefined = table.tblStyleId
    ? doc.parsed.styles.get(table.tblStyleId)?.tableDisplay
    : undefined;
  const tblBorders: TableBorders | undefined = table.borders ?? tblStyle?.borders;
  const defaultCellMar = table.cellMarTwips ?? tblStyle?.cellMarTwips;

  // 组装本片需要渲染的行下标列表（续表自动带上 repeatHeaderRows 表头行）
  const rowIndices: number[] = [];
  let repeatCount = 0;
  if (includeRepeatHeaders && startRow > 0 && table.repeatHeaderRows) {
    for (let r = 0; r < startRow; r++) {
      if (table.repeatHeaderRows[r]) {
        rowIndices.push(r);
        repeatCount += 1;
      }
    }
  }
  for (let r = startRow; r < finalEndRow; r++) {
    rowIndices.push(r);
  }

  // 计算本分片内的纵向合并 rowSpan（基于 vMerge: 'restart' | 'continue'；重复表头段与正文切片各自独立闭合）
  const computeRowSpan = (listPos: number, colIdx: number): number => {
    const limitPos = listPos < repeatCount ? repeatCount : rowIndices.length;
    let span = 1;
    for (let nextPos = listPos + 1; nextPos < limitPos; nextPos++) {
      const nextRow = table.rows[rowIndices[nextPos]];
      const nextCell = nextRow?.[colIdx];
      if (nextCell?.vMerge === "continue") {
        span += 1;
      } else {
        break;
      }
    }
    return span;
  };

  return (
    <table
      data-idx={dataIdx}
      className="docx-table"
      style={{
        borderCollapse: "collapse",
        width: table.widthPct ? `${table.widthPct}%` : "100%",
        tableLayout: table.colWidthsPct?.length || table.colWidthsTwips?.length ? "fixed" : "auto",
        margin: startRow > 0 ? "0 0 8px" : "6px 0 10px",
        marginLeft: table.align === "center" ? "auto" : table.indentTwips ? twipsToPx(table.indentTwips) : undefined,
        marginRight: table.align === "center" ? "auto" : undefined,
        backgroundColor: normalizeHexColor(table.fill) ?? normalizeHexColor(tblStyle?.fill),
      }}
    >
      {(table.colWidthsPct?.length || table.colWidthsTwips?.length) && (
        <colgroup>
          {(table.colWidthsPct ?? table.colWidthsTwips ?? []).map((w, ci) => (
            <col
              key={ci}
              style={{
                width: table.colWidthsPct ? `${w}%` : `${twipsToPx(w)}px`,
              }}
            />
          ))}
        </colgroup>
      )}
      <tbody>
        {rowIndices.map((rowIndex, listPos) => {
          const row = table.rows[rowIndex];
          if (!row) return null;
          const isFirstRow = rowIndex === 0 && (table.tableLook?.firstRow ?? true);
          const isLastRow = rowIndex === totalRows - 1 && Boolean(table.tableLook?.lastRow);
          const isBandRow =
            !isFirstRow &&
            !isLastRow &&
            (table.tableLook?.bandedRows ?? false) &&
            rowIndex % 2 === 1;
          const rowHeightTwips = table.rowHeightsTwips?.[rowIndex];

          return (
            <tr
              key={rowIndex}
              style={{
                height: rowHeightTwips ? `${twipsToPx(rowHeightTwips)}px` : undefined,
              }}
            >
              {row.map((cell: TableCell, ci: number) => {
                const isFirstBodyRow = listPos === repeatCount;
                // 若当前单元格是 vMerge: 'continue' 且本分片上方已有起始行，则由上方 rowSpan 覆盖
                if (cell.vMerge === "continue" && listPos > 0 && !isFirstBodyRow) {
                  return null;
                }
                const rowSpan =
                  cell.vMerge === "restart" || (cell.vMerge === "continue" && (listPos === 0 || isFirstBodyRow))
                    ? computeRowSpan(listPos, ci)
                    : 1;

                const isFirstCol = ci === 0 && Boolean(table.tableLook?.firstColumn);
                const condStyle = isFirstRow
                  ? tblStyle?.firstRow
                  : isLastRow
                    ? tblStyle?.lastRow
                    : isFirstCol
                      ? tblStyle?.firstCol
                      : undefined;

                const cellFill =
                  normalizeHexColor(cell.fill) ??
                  normalizeHexColor(condStyle?.fill) ??
                  (isBandRow ? normalizeHexColor(tblStyle?.band1Fill) : undefined) ??
                  normalizeHexColor(tblStyle?.fill);

                const cb: CellBorders | undefined = cell.borders;
                const bTop = borderCss(cb?.top ?? (rowIndex === 0 ? tblBorders?.top : tblBorders?.insideH));
                const bBottom = borderCss(
                  cb?.bottom ?? (rowIndex === totalRows - 1 ? tblBorders?.bottom : tblBorders?.insideH),
                );
                const bLeft = borderCss(cb?.left ?? (ci === 0 ? tblBorders?.left : tblBorders?.insideV));
                const bRight = borderCss(
                  cb?.right ?? (ci === row.length - 1 ? tblBorders?.right : tblBorders?.insideV),
                );

                const padTop = twipsToPx(cell.cellMarTwips?.top ?? defaultCellMar?.top ?? 60);
                const padBottom = twipsToPx(cell.cellMarTwips?.bottom ?? defaultCellMar?.bottom ?? 60);
                const padLeft = twipsToPx(cell.cellMarTwips?.left ?? defaultCellMar?.left ?? 108);
                const padRight = twipsToPx(cell.cellMarTwips?.right ?? defaultCellMar?.right ?? 108);

                const cellBold = cell.bold ?? condStyle?.bold ?? tblStyle?.wholeTable?.bold;
                const cellColor =
                  normalizeHexColor(cell.color) ??
                  normalizeHexColor(condStyle?.color) ??
                  normalizeHexColor(tblStyle?.wholeTable?.color) ??
                  doc.defaults.color;
                const cellSizePt = condStyle?.sizeHalfPoints
                  ? condStyle.sizeHalfPoints / 2
                  : tblStyle?.wholeTable?.sizeHalfPoints
                    ? tblStyle.wholeTable.sizeHalfPoints / 2
                    : doc.defaults.sizePt;

                return (
                  <td
                    key={ci}
                    colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                    rowSpan={rowSpan > 1 ? rowSpan : undefined}
                    style={{
                      borderTop: cell.gridGap ? "none" : bTop ?? "1px solid #d0d7de",
                      borderBottom: cell.gridGap ? "none" : bBottom ?? "1px solid #d0d7de",
                      borderLeft: cell.gridGap ? "none" : bLeft ?? "1px solid #d0d7de",
                      borderRight: cell.gridGap ? "none" : bRight ?? "1px solid #d0d7de",
                      padding: `${padTop}px ${padRight}px ${padBottom}px ${padLeft}px`,
                      backgroundColor: cellFill,
                      verticalAlign: cell.vAlign === "center" ? "middle" : cell.vAlign ?? "top",
                      textAlign: cell.align === "distribute" ? "justify" : cell.align,
                      overflowWrap: "break-word",
                      wordBreak: "break-word",
                    }}
                  >
                    {cell.richParas && cell.richParas.length > 0 ? (
                      cell.richParas.map((rp, rpi) => {
                        const rpStyle = rp.styleId ? doc.parsed.styles.get(rp.styleId)?.display : undefined;
                        const rpAlign = rp.align ?? rpStyle?.align ?? cell.align;
                        return (
                          <div
                            key={rpi}
                            style={{
                              textAlign: rpAlign === "distribute" ? "justify" : rpAlign,
                              textAlignLast: rpAlign === "distribute" ? "justify" : undefined,
                              marginTop: twipsToPx(rp.spaceBefore ?? tblStyle?.paraSpacing?.beforeTwips ?? 0),
                              marginBottom: twipsToPx(rp.spaceAfter ?? tblStyle?.paraSpacing?.afterTwips ?? 0),
                              textIndent: rp.indentFirstLine ? twipsToPx(rp.indentFirstLine) : undefined,
                              lineHeight:
                                rp.lineRule === "exact" && rp.lineRawTwips
                                  ? `${twipsToPx(rp.lineRawTwips)}px`
                                  : rp.lineSpacing ?? tblStyle?.paraSpacing?.lineSpacing ?? 1.2,
                              minHeight: rp.runs.length === 0 ? "1.15em" : undefined,
                            }}
                          >
                            {rp.runs.length > 0
                              ? rp.runs.map((r, ri) =>
                                  renderRunNode(
                                    r,
                                    ri,
                                    rpStyle?.font ?? doc.defaults.eastAsiaFont,
                                    rpStyle?.sizeHalfPoints ? rpStyle.sizeHalfPoints / 2 : cellSizePt,
                                    cellBold,
                                    rpStyle?.italic,
                                    cellColor,
                                    doc,
                                  ),
                                )
                              : "\u00a0"}
                          </div>
                        );
                      })
                    ) : (
                      <div
                        style={{
                          fontWeight: cellBold ? 700 : undefined,
                          color: cellColor,
                          fontSize: `${cellSizePt}pt`,
                          whiteSpace: "pre-wrap",
                        }}
                      >
                        {cell.paras.join("\n") || "\u00a0"}
                      </div>
                    )}
                    {cell.nestedTables?.map((nt, nti) => (
                      <DocxTableView key={`nt-${nti}`} block={block} table={nt} doc={doc} />
                    ))}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function DocxBlockView({
  block,
  prevBlock,
  nextBlock,
  fullBlockIndex,
  doc,
  runsOverride,
  isContinuation = false,
  suppressBottomMargin = false,
  dataIdx,
}: {
  block: Block;
  prevBlock?: Block;
  nextBlock?: Block;
  fullBlockIndex: number;
  doc: DocxPreviewDocument;
  runsOverride?: Run[];
  isContinuation?: boolean;
  suppressBottomMargin?: boolean;
  dataIdx?: number;
}) {
  if (block.type === "table" && block.table) {
    return <DocxTableView block={block} table={block.table} doc={doc} dataIdx={dataIdx} />;
  }

  if (block.type === "image") {
    const transforms: string[] = [];
    if (block.imageRotDeg) transforms.push(`rotate(${block.imageRotDeg}deg)`);
    if (block.imageFlipH) transforms.push("scaleX(-1)");
    if (block.imageFlipV) transforms.push("scaleY(-1)");
    return (
      <div
        data-idx={dataIdx}
        className="docx-image-block"
        style={{
          textAlign: block.imageAlign ?? "left",
          margin: "8px 0",
          paddingLeft: block.imageParagraphIndentLeft ? twipsToPx(block.imageParagraphIndentLeft) : undefined,
        }}
      >
        {block.imageDataUrl ? (
          <img
            src={block.imageDataUrl}
            alt={block.label ?? ""}
            data-prv-image
            style={{
              display: "inline-block",
              width: block.imageWidthPx ? `${block.imageWidthPx}px` : undefined,
              height: block.imageHeightPx ? `${block.imageHeightPx}px` : undefined,
              maxWidth: "100%",
              transform: transforms.length > 0 ? transforms.join(" ") : undefined,
              border: block.imageBorder
                ? `${block.imageBorder.widthPt}pt solid #${block.imageBorder.color}`
                : undefined,
            }}
          />
        ) : (
          <span className="docx-placeholder-chip">[图片：{block.label ?? "未命名"}]</span>
        )}
      </div>
    );
  }

  // 处理独立图表、SmartArt、目录域或 декоративная 分隔线
  if (block.type === "passthrough") {
    if (block.decorative) {
      return (
        <hr
          data-idx={dataIdx}
          style={{
            border: "none",
            borderTop: `${block.ruleThicknessPx ?? 1}px solid ${normalizeHexColor(block.ruleColorHex) ?? "#d0d7de"}`,
            width: block.ruleWidthPx ? `${block.ruleWidthPx}px` : "100%",
            margin: "8px 0",
          }}
        />
      );
    }
    if (block.chartDisplay) {
      return (
        <div data-idx={dataIdx}>
          {renderChartDisplay(block.chartDisplay, doc)}
        </div>
      );
    }
    if (block.diagramDisplay) {
      return (
        <div data-idx={dataIdx}>
          {renderDiagramDisplay(block.diagramDisplay)}
        </div>
      );
    }
    if (block.fieldDisplay) {
      const fd = block.fieldDisplay;
      if (fd.kind === "pageBreak") {
        return <div data-idx={dataIdx} className="doc-field-pagebreak" style={{ height: 0 }} />;
      }
      if (fd.kind === "tocLine") {
        const levelIndent = ((fd.level ?? 1) - 1) * 18;
        return (
          <div
            data-idx={dataIdx}
            className="docx-toc-line"
            style={{
              display: "flex",
              alignItems: "baseline",
              paddingLeft: levelIndent,
              fontSize: fd.szHalfPoints ? `${fd.szHalfPoints / 2}pt` : `${doc.defaults.sizePt}pt`,
              fontWeight: fd.bold ? 600 : 400,
              lineHeight: 1.5,
              margin: "2px 0",
            }}
          >
            {fd.num && <span style={{ marginRight: 6 }}>{fd.num}</span>}
            <span>{fd.left}</span>
            <span
              style={{
                flex: 1,
                borderBottom: "1px dotted #9ca3af",
                margin: "0 8px",
                minWidth: 16,
              }}
            />
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{fd.right}</span>
          </div>
        );
      }
      return (
        <p data-idx={dataIdx} style={{ margin: "4px 0" }}>
          {fd.left ?? block.previewText ?? ""}
        </p>
      );
    }
    if (block.textboxes && block.textboxes.length > 0) {
      return (
        <div data-idx={dataIdx}>
          {block.textboxes.map((tb, idx) => renderTextboxDisplay(tb, idx, doc))}
        </div>
      );
    }
    if (block.formulaDisplay) {
      const latex =
        block.formulaDisplay.latex ||
        (block.formulaDisplay.omml ? ommlToLatex(block.formulaDisplay.omml) : null);
      const html = latex ? renderKatexHtml(latex, true) : null;
      if (html) {
        return (
          <div
            data-idx={dataIdx}
            className="docx-formula-block docx-formula-katex"
            style={{ textAlign: "center", margin: "8px 0" }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return (
        <div data-idx={dataIdx} className="docx-formula-block" style={{ textAlign: "center", margin: "8px 0", fontStyle: "italic" }}>
          {block.formulaDisplay.tokens.join(" ")}
        </div>
      );
    }
    if (block.previewText) {
      return (
        <p data-idx={dataIdx} style={{ margin: "4px 0", whiteSpace: "pre-wrap" }}>
          {block.previewText}
        </p>
      );
    }
    return null;
  }

  // 普通段落 / 标题 / 列表项
  const styleInfo = block.styleId ? doc.parsed.styles.get(block.styleId) : undefined;
  const styleDisp: StyleDisplay | undefined = styleInfo?.display;
  const fmt: ParaFormat | undefined = block.format;

  const paraFontName =
    fmt?.emptyRunFontFamily ??
    styleDisp?.font ??
    styleDisp?.fontAscii ??
    (block.type === "heading" ? doc.parsed.themeFonts?.majorEastAsia ?? doc.parsed.themeFonts?.major : undefined) ??
    doc.defaults.eastAsiaFont;
  const { fontFamily: paraFontFamily, fontWeight: paraSuffixWeight } = resolveDocxFontStack(
    paraFontName,
    doc.defaults.eastAsiaFont,
    doc.fontSubstitutions,
  );

  const defaultHeadingHalfPts =
    block.type === "heading" && !block.outlineOnly
      ? block.level === 1
        ? 32
        : block.level === 2
          ? 28
          : block.level === 3
            ? 24
            : 21
      : undefined;
  const sizeHalfPoints =
    fmt?.emptyRunSizeHalfPoints ?? styleDisp?.sizeHalfPoints ?? defaultHeadingHalfPts ?? doc.defaults.sizePt * 2;
  const paraSizePt = sizeHalfPoints / 2;
  const paraBold = styleDisp?.bold ?? (block.type === "heading" && !block.outlineOnly ? true : doc.defaults.bold);
  const paraItalic = styleDisp?.italic ?? doc.defaults.italic;
  const paraColor =
    styleDisp?.color && styleDisp.color !== "auto" ? `#${styleDisp.color}` : doc.defaults.color;

  const align = fmt?.align ?? styleDisp?.align ?? "left";
  const lineRule = fmt?.lineRule ?? styleDisp?.lineRule ?? doc.defaults.lineRule;
  const lineRawTwips = fmt?.lineRawTwips ?? styleDisp?.lineRawTwips ?? doc.defaults.lineRawTwips;
  const lineSpacing = fmt?.lineSpacing ?? styleDisp?.lineSpacing ?? doc.defaults.lineSpacing;

  const contextualSpacing = fmt?.contextualSpacing ?? styleDisp?.contextualSpacing ?? false;
  const sameStyleAsPrev = Boolean(contextualSpacing && prevBlock && prevBlock.styleId === block.styleId);
  const sameStyleAsNext = Boolean(contextualSpacing && nextBlock && nextBlock.styleId === block.styleId);

  const spaceBeforeTwips =
    isContinuation || sameStyleAsPrev
      ? 0
      : fmt?.spaceBefore ?? styleDisp?.spaceBeforeTwips ?? doc.defaults.spaceBeforeTwips;
  const spaceAfterTwips =
    suppressBottomMargin || sameStyleAsNext
      ? 0
      : fmt?.spaceAfter ?? styleDisp?.spaceAfterTwips ?? doc.defaults.spaceAfterTwips;

  const markerInfo = !isContinuation ? doc.listMarkers.get(fullBlockIndex) : undefined;
  const indentLeftTwips = fmt?.indentLeft ?? styleDisp?.indentLeftTwips ?? markerInfo?.indentLeft ?? 0;
  const indentRightTwips = fmt?.indentRight ?? styleDisp?.indentRightTwips ?? 0;
  const indentFirstLineTwips = isContinuation
    ? 0
    : fmt?.indentFirstLine ??
      styleDisp?.indentFirstLineTwips ??
      (markerInfo?.hanging ? -markerInfo.hanging : markerInfo?.firstLine ?? 0);

  const shadingBg = normalizeHexColor(fmt?.shadingDisplay ?? fmt?.shadingFill ?? styleDisp?.shadingFill);
  const bdrBottom = fmt?.borderLines?.b ?? styleDisp?.borderSides?.b;

  const paraStyle: CSSProperties = {
    fontFamily: paraFontFamily,
    fontSize: `${paraSizePt}pt`,
    fontWeight: paraBold ? 700 : paraSuffixWeight ?? 400,
    fontStyle: paraItalic ? "italic" : undefined,
    color: paraColor,
    textAlign: align === "distribute" ? "justify" : align,
    textAlignLast: align === "distribute" ? "justify" : undefined,
    lineHeight:
      lineRule === "exact" && lineRawTwips
        ? `${twipsToPx(lineRawTwips)}px`
        : lineRule === "atLeast" && lineRawTwips
          ? `max(${twipsToPx(lineRawTwips)}px, ${lineSpacing ?? 1.2})`
          : lineSpacing ?? 1.25,
    marginTop: twipsToPx(spaceBeforeTwips),
    marginBottom: twipsToPx(spaceAfterTwips),
    marginLeft: twipsToPx(indentLeftTwips),
    marginRight: twipsToPx(indentRightTwips),
    textIndent: twipsToPx(indentFirstLineTwips),
    backgroundColor: shadingBg,
    borderBottom: bdrBottom
      ? `${bdrBottom.szPt ?? 0.75}pt solid ${normalizeHexColor(bdrBottom.color) ?? "#595959"}`
      : undefined,
    overflowWrap: "break-word",
    wordBreak: "break-word",
    whiteSpace: "pre-wrap",
    minHeight: "1.2em",
  };

  const runs = runsOverride ?? block.runs ?? [];
  const visibleRuns = runs.filter((r) => !r.vanish);

  const markerText = markerInfo
    ? markerInfo.font
      ? decodeSymbolText(markerInfo.font, markerInfo.text) ?? markerInfo.text
      : markerInfo.text
    : block.type === "listItem" && !isContinuation
      ? "•"
      : null;

  const content = (
    <>
      {markerText && (
        <span
          data-docx-list-marker
          style={{
            display: "inline-block",
            minWidth: markerInfo?.hanging ? twipsToPx(markerInfo.hanging) : "1.4em",
            textIndent: 0,
            paddingRight: 4,
          }}
        >
          {markerText}
        </span>
      )}
      {visibleRuns.length > 0
        ? visibleRuns.map((run, ri) =>
            renderRunNode(run, ri, paraFontName, paraSizePt, paraBold, paraItalic, paraColor, doc),
          )
        : "\u00a0"}
      {!isContinuation &&
        block.textboxes?.map((tb, idx) => renderTextboxDisplay(tb, idx, doc))}
      {!isContinuation && block.chartDisplay && renderChartDisplay(block.chartDisplay, doc)}
      {!isContinuation && block.diagramDisplay && renderDiagramDisplay(block.diagramDisplay)}
    </>
  );

  if (block.type === "heading" && !block.outlineOnly) {
    return (
      <h2
        data-idx={dataIdx}
        aria-level={block.level ?? 2}
        className={fmt?.pageBreakBefore && !isContinuation ? "prv-page-break-before" : undefined}
        style={paraStyle}
      >
        {content}
      </h2>
    );
  }

  return (
    <p
      data-idx={dataIdx}
      className={fmt?.pageBreakBefore && !isContinuation ? "prv-page-break-before" : undefined}
      style={paraStyle}
    >
      {content}
    </p>
  );
}

/**
 * @GOV
 * codes:    BR-PRV-DATA-001-RB-PRV-PRV-VIEW-005, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-005
 * type:     RB
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=docRelativePathAndZoom | out=paginatedA4CanvasRendered(readOnlyZeroLibreOffice)
 */
export function DocxPreview({
  path,
  zoom = 1,
  reloadKey = 0,
  customBytesLoader,
  onZoomChange,
  onStatusChange,
  maxBlocks = MAX_DOCX_BLOCKS,
}: {
  path: string;
  zoom?: number;
  reloadKey?: number;
  customBytesLoader?: (path: string, signal?: AbortSignal) => Promise<Uint8Array>;
  onZoomChange?: (zoom: number) => void;
  onStatusChange?: (status: "loading" | "ready" | "error", message?: string) => void;
  maxBlocks?: number;
}) {
  const effectiveMaxBlocks = Math.max(1, maxBlocks);
  const [doc, setDoc] = useState<DocxPreviewDocument | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errMsg, setErrMsg] = useState("");
  const [layout, setLayout] = useState<ComputedLayout>({ breaks: [], lastFill: 0, totalPages: 1 });
  const [currentPage, setCurrentPage] = useState(1);
  const [notesOpen, setNotesOpen] = useState(false);

  const measureFlowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [measureTick, setMeasureTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setStatus("loading");
    setErrMsg("");
    setDoc(null);
    setCurrentPage(1);
    setLayout({ breaks: [], lastFill: 0, totalPages: 1 });
    onStatusChange?.("loading");
    const startedAt = performance.now();
    console.info(
      "[prv-docx]",
      JSON.stringify({
        event: "load_start",
        path,
        reloadKey,
        renderer: "frontend-docx-engine",
      }),
    );

    const loaderPromise = customBytesLoader
      ? customBytesLoader(path, controller.signal).then((bytes) => parseDocxBytesForPreview(bytes))
      : loadDocxForPreview(path, controller.signal, reloadKey);

    loaderPromise
      .then((loaded) => {
        if (!alive) return;
        setDoc(loaded);
        setStatus("ready");
        onStatusChange?.("ready");
        console.info(
          "[prv-docx]",
          JSON.stringify({
            event: "load_ready",
            path,
            reloadKey,
            blocks: loaded.visibleBlocks.length,
            rendered_blocks: Math.min(loaded.visibleBlocks.length, effectiveMaxBlocks),
            sections: loaded.sections.length,
            styles: loaded.parsed.styles.size,
            embedded_fonts: loaded.parsed.embeddedFonts?.length ?? 0,
            font_substitutions: loaded.fontSubstitutions.size,
            elapsed_ms: Math.round(performance.now() - startedAt),
          }),
        );
      })
      .catch((err: unknown) => {
        if (!alive || controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrMsg(msg);
        setStatus("error");
        onStatusChange?.("error", msg);
        console.error(
          "[prv-docx]",
          JSON.stringify({
            event: "load_error",
            path,
            reloadKey,
            error: msg,
          }),
        );
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [path, reloadKey, customBytesLoader]);

  const renderedBlocks = useMemo<Block[]>(() => {
    if (!doc) return [];
    return doc.visibleBlocks.length > effectiveMaxBlocks
      ? doc.visibleBlocks.slice(0, effectiveMaxBlocks)
      : doc.visibleBlocks;
  }, [doc, effectiveMaxBlocks]);
  const isBlockCapped = Boolean(doc && doc.visibleBlocks.length > effectiveMaxBlocks);

  const primarySection = useMemo<SectionInfo | null>(() => {
    if (!doc || doc.sections.length === 0) return null;
    return doc.sections[0];
  }, [doc]);

  const pageBox = useMemo(() => {
    if (!primarySection) {
      return { width: 793.7, height: 1122.5, contentWidth: 604.7 };
    }
    return sectionPageBox(primarySection.settings);
  }, [primarySection]);

  const blockToFullIndex = useMemo(() => {
    const map = new Map<Block, number>();
    if (!doc) return map;
    doc.parsed.blocks.forEach((b, i) => map.set(b, i));
    return map;
  }, [doc]);

  // 在未缩放（100%）隐藏测量流上执行 measureBlocks + sliceWithLineSplit，计算行级/表格行级精确分页
  useLayoutEffect(() => {
    const flowEl = measureFlowRef.current;
    if (!doc || !flowEl || doc.sections.length === 0) return;

    let cancelled = false;
    const computeLayout = () => {
      if (cancelled || !measureFlowRef.current) return;
      const el = measureFlowRef.current;
      const origin = el.getBoundingClientRect().top;
      const measured = measureBlocks(el, origin, 1);
      assignSections(measured.blocks, doc.sections);
      const geoms = sectionGeoms(doc.sections);
      const primaryBudget = geoms[0]?.contentHeight ?? 930;

      if (
        primaryBudget <= 0 ||
        (measured.totalHeight <= 0 && measured.blocks.every((b) => b.height <= 0))
      ) {
        // jsdom 或尚未完成首帧布局时：识别显式分页符（pageBreakBefore / fieldDisplay.pageBreak）以保证测试与首帧分页可判定
        const explicitBreaks: PageSeamBreak[] = [];
        let pageNum = 1;
        renderedBlocks.forEach((b, vi) => {
          const styleDisp = b.styleId ? doc.parsed.styles.get(b.styleId)?.display : undefined;
          const hasExplicitBreak =
            vi > 0 &&
            (Boolean(b.format?.pageBreakBefore ?? styleDisp?.pageBreakBefore) ||
              b.fieldDisplay?.kind === "pageBreak");
          if (hasExplicitBreak) {
            pageNum += 1;
            explicitBreaks.push({
              pageNumber: pageNum,
              fill: Math.max(0, primaryBudget),
              sectionIndex: 0,
              kind: "block",
              blockIndex: vi,
            });
          }
        });
        setLayout({
          breaks: explicitBreaks,
          lastFill: 0,
          totalPages: pageNum,
        });
        return;
      }

      const slices = sliceWithLineSplit(
        measured.blocks,
        geoms,
        measured.totalHeight,
        1,
        (docxIdx) => {
          const match = renderedBlocks.find((b, vi) => (b.docxIndex ?? vi) === docxIdx);
          if (!match) return undefined;
          const styleDisp = match.styleId ? doc.parsed.styles.get(match.styleId)?.display : undefined;
          const fmt = match.format;
          return {
            keepNext: fmt?.keepNext ?? styleDisp?.keepNext,
            keepLines: fmt?.keepLines ?? styleDisp?.keepLines,
            breakBefore: fmt?.pageBreakBefore ?? styleDisp?.pageBreakBefore,
            ...(fmt?.widowControl === false ? { widowControl: false as const } : {}),
          };
        },
      );

      if (slices.length <= 1) {
        const used = slices[0] ? Math.max(0, slices[0].end - slices[0].start) : measured.totalHeight;
        setLayout({
          breaks: [],
          lastFill: Math.max(0, primaryBudget - used),
          totalPages: 1,
        });
        return;
      }

      const breaks: PageSeamBreak[] = [];
      for (let p = 0; p < slices.length - 1; p++) {
        const curSlice = slices[p];
        const nextSlice = slices[p + 1];
        const cutY = nextSlice.start;
        const secIdx = Math.max(0, Math.min(doc.sections.length - 1, nextSlice.section));
        const secBudget = geoms[ curSlice.section ]?.contentHeight ?? primaryBudget;
        const usedOnPage = Math.max(0, curSlice.end - curSlice.start);
        const fill = Math.max(0, secBudget - usedOnPage);
        const pageNumber = p + 2;

        // 定位 cutY 落在哪个测量块上
        let matched = false;
        for (let bi = 0; bi < measured.blocks.length; bi++) {
          const mb = measured.blocks[bi];
          const visIndex = Math.min(bi, renderedBlocks.length - 1);
          const vBlock = renderedBlocks[visIndex];

          // 1) 块前边界换页
          if (Math.abs(mb.top - cutY) <= 2 || (mb.top > cutY - 2 && (bi === 0 || measured.blocks[bi - 1].top + measured.blocks[bi - 1].height <= cutY + 2))) {
            breaks.push({
              pageNumber,
              fill,
              sectionIndex: secIdx,
              kind: "block",
              blockIndex: visIndex,
            });
            matched = true;
            break;
          }

          // 2) 块内部换页（跨页段落或跨页表格）
          if (cutY > mb.top + 2 && cutY < mb.top + mb.height - 2 && mb.el && vBlock) {
            const relY = cutY - mb.top;
            if (vBlock.type === "table" && vBlock.table) {
              const splitRow = findTableRowSplitAtRelativeY(mb.el, relY, vBlock.table.rows.length);
              if (splitRow !== null && splitRow > 0 && splitRow < vBlock.table.rows.length) {
                breaks.push({
                  pageNumber,
                  fill,
                  sectionIndex: secIdx,
                  kind: "table",
                  blockIndex: visIndex,
                  splitOffset: splitRow,
                });
                matched = true;
                break;
              }
            } else if (
              (vBlock.type === "paragraph" || vBlock.type === "heading" || vBlock.type === "listItem") &&
              vBlock.runs &&
              vBlock.runs.length > 0
            ) {
              const splitChar = findCharOffsetAtRelativeY(mb.el, relY);
              if (splitChar !== null && splitChar > 0) {
                breaks.push({
                  pageNumber,
                  fill,
                  sectionIndex: secIdx,
                  kind: "para",
                  blockIndex: visIndex,
                  splitOffset: splitChar,
                });
                matched = true;
                break;
              }
            }

            // 若无法在块内找到行/表格行切点，回退为在该块或下一块前换页
            breaks.push({
              pageNumber,
              fill,
              sectionIndex: secIdx,
              kind: "block",
              blockIndex: Math.min(renderedBlocks.length - 1, visIndex + 1),
            });
            matched = true;
            break;
          }
        }

        if (!matched && renderedBlocks.length > 0) {
          breaks.push({
            pageNumber,
            fill,
            sectionIndex: secIdx,
            kind: "block",
            blockIndex: renderedBlocks.length - 1,
          });
        }
      }

      const lastSlice = slices[slices.length - 1];
      const lastBudget = geoms[lastSlice.section]?.contentHeight ?? primaryBudget;
      const lastUsed = Math.max(0, lastSlice.end - lastSlice.start);
      setLayout({
        breaks,
        lastFill: Math.max(0, lastBudget - lastUsed),
        totalPages: slices.length,
      });
    };

    computeLayout();
    const fontsReady =
      typeof document !== "undefined" && "fonts" in document && document.fonts?.ready
        ? document.fonts.ready
        : Promise.resolve();
    void fontsReady.then(() => {
      if (!cancelled) computeLayout();
    });

    return () => {
      cancelled = true;
    };
  }, [doc, renderedBlocks, measureTick]);

  // 监听画布滚动，自动高亮当前所在页码
  const handleCanvasScroll = () => {
    const canvas = canvasRef.current;
    const paper = paperRef.current;
    if (!canvas || !paper || layout.totalPages <= 1) return;
    const seams = Array.from(paper.querySelectorAll<HTMLElement>("[data-docx-page-seam]"));
    if (seams.length === 0) return;
    const canvasRect = canvas.getBoundingClientRect();
    const threshold = canvasRect.top + canvasRect.height * 0.35;
    let active = 1;
    for (const seam of seams) {
      const rect = seam.getBoundingClientRect();
      const pageNum = Number(seam.dataset.docxPageSeam) || 1;
      if (rect.top <= threshold) {
        active = pageNum;
      } else {
        break;
      }
    }
    if (active !== currentPage) setCurrentPage(active);
  };

  const scrollToPage = (targetPage: number) => {
    const clamped = Math.max(1, Math.min(layout.totalPages, targetPage));
    setCurrentPage(clamped);
    const canvas = canvasRef.current;
    const paper = paperRef.current;
    if (!canvas || !paper) return;
    if (clamped === 1) {
      canvas.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const seam = paper.querySelector<HTMLElement>(`[data-docx-page-seam="${clamped}"]`);
    const header = seam?.querySelector<HTMLElement>(".docx-page-seam-header") ?? seam;
    if (header && typeof header.scrollIntoView === "function") {
      header.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const fitPageWidth = () => {
    const canvas = canvasRef.current;
    if (!canvas || !onZoomChange || pageBox.width <= 0) return;
    const availW = Math.max(320, canvas.clientWidth - 48);
    const ratio = Math.round((availW / pageBox.width) * 20) / 20;
    onZoomChange(Math.max(0.5, Math.min(2, ratio)));
  };

  if (status === "loading") {
    return (
      <div className="docx-preview-state">
        <p className="muted">正在解析 DOCX 文档…</p>
      </div>
    );
  }

  if (status === "error" || !doc) {
    return (
      <div className="docx-preview-state">
        <p className="prv-error" role="alert">
          DOCX 预览失败：{errMsg || "文件格式不受支持或已损坏"}
        </p>
      </div>
    );
  }

  const settings = primarySection?.settings;
  const marginLeft = settings ? twipsToPx(settings.marginLeft) : 90;
  const marginRight = settings ? twipsToPx(settings.marginRight) : 90;
  const marginTop = settings ? effectiveTopPx(settings, 0) : 96;
  const marginBottom = settings ? effectiveBottomPx(settings, 0) : 96;
  const paperBg = doc.pageColor ? `#${doc.pageColor}` : "#ffffff";

  // 按 layout.breaks 组装可见分页流（每个字符/单元格只渲染一次）
  const breaksByBlock = new Map<number, PageSeamBreak[]>();
  for (const brk of layout.breaks) {
    const list = breaksByBlock.get(brk.blockIndex) ?? [];
    list.push(brk);
    breaksByBlock.set(brk.blockIndex, list);
  }

  const visibleChildren: ReactNode[] = [];
  renderedBlocks.forEach((block, index) => {
    const prevBlock = index > 0 ? renderedBlocks[index - 1] : undefined;
    const nextBlock = index + 1 < renderedBlocks.length ? renderedBlocks[index + 1] : undefined;
    const fullIdx = blockToFullIndex.get(block) ?? index;
    const blockBreaks = breaksByBlock.get(index) ?? [];

    // 1. 在该块起始前的换页缝
    for (const brk of blockBreaks.filter((b) => b.kind === "block")) {
      const sec = doc.sections[brk.sectionIndex] ?? primarySection!;
      visibleChildren.push(
        <DocxPageSeam
          key={`seam-block-${brk.pageNumber}-${index}`}
          pageNumber={brk.pageNumber}
          totalPages={layout.totalPages}
          fill={brk.fill}
          section={sec}
          doc={doc}
        />,
      );
    }

    // 2. 段内按字符偏移切分的跨页段落
    const paraBreaks = blockBreaks
      .filter((b) => b.kind === "para" && typeof b.splitOffset === "number")
      .sort((a, b) => (a.splitOffset ?? 0) - (b.splitOffset ?? 0));

    // 3. 表格内按行下标切分的跨页表格
    const tableBreaks = blockBreaks
      .filter((b) => b.kind === "table" && typeof b.splitOffset === "number")
      .sort((a, b) => (a.splitOffset ?? 0) - (b.splitOffset ?? 0));

    if (paraBreaks.length > 0 && block.runs && block.runs.length > 0) {
      let charCursor = 0;
      paraBreaks.forEach((brk, partIdx) => {
        const splitAt = brk.splitOffset!;
        const partRuns = sliceRunsByCharOffset(block.runs!, charCursor, splitAt);
        visibleChildren.push(
          <DocxBlockView
            key={`block-${index}-part-${partIdx}`}
            block={block}
            prevBlock={prevBlock}
            nextBlock={nextBlock}
            fullBlockIndex={fullIdx}
            doc={doc}
            runsOverride={partRuns}
            isContinuation={partIdx > 0}
            suppressBottomMargin
            dataIdx={partIdx === 0 ? block.docxIndex ?? index : undefined}
          />,
        );
        const sec = doc.sections[brk.sectionIndex] ?? primarySection!;
        visibleChildren.push(
          <DocxPageSeam
            key={`seam-para-${brk.pageNumber}-${index}`}
            pageNumber={brk.pageNumber}
            totalPages={layout.totalPages}
            fill={brk.fill}
            section={sec}
            doc={doc}
          />,
        );
        charCursor = splitAt;
      });
      const tailRuns = sliceRunsByCharOffset(block.runs, charCursor);
      visibleChildren.push(
        <DocxBlockView
          key={`block-${index}-tail`}
          block={block}
          prevBlock={prevBlock}
          nextBlock={nextBlock}
          fullBlockIndex={fullIdx}
          doc={doc}
          runsOverride={tailRuns}
          isContinuation
        />,
      );
      return;
    }

    if (tableBreaks.length > 0 && block.type === "table" && block.table) {
      let rowCursor = 0;
      tableBreaks.forEach((brk, partIdx) => {
        const splitRow = brk.splitOffset!;
        visibleChildren.push(
          <DocxTableView
            key={`table-${index}-part-${partIdx}`}
            block={block}
            table={block.table!}
            startRow={rowCursor}
            endRow={splitRow}
            includeRepeatHeaders={partIdx > 0}
            doc={doc}
            dataIdx={partIdx === 0 ? block.docxIndex ?? index : undefined}
          />,
        );
        const sec = doc.sections[brk.sectionIndex] ?? primarySection!;
        visibleChildren.push(
          <DocxPageSeam
            key={`seam-table-${brk.pageNumber}-${index}`}
            pageNumber={brk.pageNumber}
            totalPages={layout.totalPages}
            fill={brk.fill}
            section={sec}
            doc={doc}
          />,
        );
        rowCursor = splitRow;
      });
      visibleChildren.push(
        <DocxTableView
          key={`table-${index}-tail`}
          block={block}
          table={block.table}
          startRow={rowCursor}
          endRow={block.table.rows.length}
          includeRepeatHeaders
          doc={doc}
        />,
      );
      return;
    }

    visibleChildren.push(
      <DocxBlockView
        key={`block-${index}`}
        block={block}
        prevBlock={prevBlock}
        nextBlock={nextBlock}
        fullBlockIndex={fullIdx}
        doc={doc}
        dataIdx={block.docxIndex ?? index}
      />,
    );
  });

  const allNotes = [...(doc.parsed.footnotes ?? []), ...(doc.parsed.endnotes ?? [])];
  const substitutionEntries = Array.from(doc.fontSubstitutions.entries());

  return (
    <div
      className="docx-preview"
      data-testid="docx-preview"
      role="region"
      aria-label="原生 DOCX 只读预览"
    >
      {isBlockCapped && (
        <div className="docx-preview-banner" role="status">
          文档内容较多（共 {doc.visibleBlocks.length} 块），为保障只读预览性能仅展示前 {effectiveMaxBlocks} 块；完整浏览请点击「本地打开」。
        </div>
      )}
      {substitutionEntries.length > 0 && (
        <div className="docx-preview-substitutions" role="status">
          字体替代：{substitutionEntries.slice(0, 6).map(([from, to]) => `${from} → ${to}`).join("；")}
          {substitutionEntries.length > 6 ? "…" : ""}
        </div>
      )}
      {/* 隐藏的 100% 基准测量流：不受外层缩放与分页缝干扰，提供稳定精确的 DOM 行盒与表格行几何 */}
      <div
        ref={measureFlowRef}
        aria-hidden="true"
        className="docx-measure-flow"
        style={{
          position: "fixed",
          left: -20000,
          top: 0,
          width: `${pageBox.contentWidth}px`,
          visibility: "hidden",
          pointerEvents: "none",
          zIndex: -1,
        }}
        onLoadCapture={() => setMeasureTick((t) => t + 1)}
      >
        {renderedBlocks.map((block, index) => (
          <DocxBlockView
            key={`measure-${index}`}
            block={block}
            prevBlock={index > 0 ? renderedBlocks[index - 1] : undefined}
            nextBlock={index + 1 < renderedBlocks.length ? renderedBlocks[index + 1] : undefined}
            fullBlockIndex={blockToFullIndex.get(block) ?? index}
            doc={doc}
            dataIdx={block.docxIndex ?? index}
          />
        ))}
      </div>

      {/* 独立滚动视口 */}
      <div ref={canvasRef} className="docx-preview-canvas" onScroll={handleCanvasScroll}>
        <div
          className="docx-paper-zoom-host"
          style={{
            zoom: zoom > 0 ? zoom : 1,
          } as CSSProperties}
        >
          <article
            ref={paperRef}
            className="docx-paper-sheet-flow"
            data-testid="docx-paper-sheet"
            style={{
              width: `${pageBox.width}px`,
              minHeight: `${pageBox.height}px`,
              paddingLeft: `${marginLeft}px`,
              paddingRight: `${marginRight}px`,
              paddingTop: 0,
              paddingBottom: 0,
              backgroundColor: paperBg,
              position: "relative",
              boxSizing: "border-box",
            }}
          >
            {/* 首页顶部页边距与页眉 */}
            <div
              className="docx-first-page-header"
              style={{
                minHeight: Math.max(36, marginTop),
                display: "flex",
                flexDirection: "column",
                justifyContent: "flex-end",
                paddingBottom: 8,
                boxSizing: "border-box",
              }}
            >
              <HeaderFooterStrip
                paras={doc.parsed.headerParas}
                fallbackText={doc.parsed.headerText}
                doc={doc}
                pageNumber={1}
                totalPages={layout.totalPages}
                kind="header"
              />
            </div>

            {/* 水印层 */}
            {doc.watermarkText && (
              <div className="docx-watermark" aria-hidden="true">
                {doc.watermarkText}
              </div>
            )}

            {/* 正文与四段式分页缝 */}
            <div className="docx-body-content">
              {visibleChildren.length > 0 ? (
                visibleChildren
              ) : (
                <p className="muted" style={{ minHeight: "1.5em" }}>
                  {"\u00a0"}
                </p>
              )}
            </div>

            {/* 末页剩余留白补足 + 末页页脚 */}
            <div
              className="docx-last-page-fill"
              style={{
                height: Math.max(0, layout.lastFill),
              }}
            />
            <div
              className="docx-last-page-footer"
              style={{
                minHeight: Math.max(36, marginBottom),
                display: "flex",
                flexDirection: "column",
                justifyContent: "flex-start",
                paddingTop: 8,
                boxSizing: "border-box",
              }}
            >
              <HeaderFooterStrip
                paras={doc.parsed.footerParas}
                fallbackText={doc.parsed.footerText}
                doc={doc}
                pageNumber={layout.totalPages}
                totalPages={layout.totalPages}
                kind="footer"
              />
            </div>
          </article>
        </div>
      </div>

      {/* 脚注/尾注折叠抽屉（当文档含脚注/尾注时可展开查看） */}
      {allNotes.length > 0 && notesOpen && (
        <div className="docx-notes-drawer" role="region" aria-label="文档脚注与尾注">
          <div className="docx-notes-hd">
            <span>脚注 / 尾注（{allNotes.length}）</span>
            <button type="button" className="pptx-nav-btn" onClick={() => setNotesOpen(false)}>
              收起
            </button>
          </div>
          <div className="docx-notes-body">
            {allNotes.map((n, idx) => (
              <div key={`${n.id}-${idx}`} className="docx-note-item">
                <strong>[{ idx + 1 }]</strong> {n.text}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 底部固定页码与视图控制栏 */}
      <div className="docx-bottom-bar" data-testid="docx-bottom-bar">
        <div className="pptx-pager">
          <button
            type="button"
            className="pptx-nav-btn"
            disabled={currentPage <= 1}
            onClick={() => scrollToPage(currentPage - 1)}
            title="上一页"
          >
            ‹ 上一页
          </button>
          <span className="pptx-page-indicator" aria-live="polite">
            第 <strong>{currentPage}</strong> / {layout.totalPages} 页
          </span>
          <button
            type="button"
            className="pptx-nav-btn"
            disabled={currentPage >= layout.totalPages}
            onClick={() => scrollToPage(currentPage + 1)}
            title="下一页"
          >
            下一页 ›
          </button>
        </div>
        <div className="docx-bottom-actions">
          {onZoomChange && (
            <>
              <button type="button" className="pptx-nav-btn" onClick={fitPageWidth} title="适应页面宽度">
                适应页宽
              </button>
              <button type="button" className="pptx-nav-btn" onClick={() => onZoomChange(1)} title="重置为 100%">
                100%
              </button>
            </>
          )}
          {allNotes.length > 0 && (
            <button
              type="button"
              className={`pptx-nav-btn${notesOpen ? " is-active" : ""}`}
              onClick={() => setNotesOpen((v) => !v)}
            >
              脚注 ({allNotes.length})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
