import { resolveTocHeading } from "../../documentLayout/tocNavigation";
import { retainEmbeddedFonts } from "../../documentLayout/embeddedFonts";
import { docxLineHeight } from "../../documentLayout/fonts";
import { bumpLineSampleFontEpoch } from "../../documentLayout/pagination-lines";
import { Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { awaitLayoutResources } from "../../documentLayout/resources";
import { measurePreviewPages } from "../../documentLayout/previewAdapter";
import { LayoutRun, sectionColumnGeometry } from "../../documentLayout/engine";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { renderKatexHtml } from "../../documentLayout/formula";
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
} from "../../docxEngine/types";
import {
  sectionPageBox,
} from "../../documentLayout/pagination-sections";
import { type PageFrame } from "../../documentLayout/engine";

/**
 * PRV-VIEW · BR-PRV-DATA-001, BR-PRV-DATA-002
 * 原生 DOCX 只读预览组件：
 * - 真实 A4/分节纸张画布（含页眉、页脚、页码、水印、页边距）
 * - 基于 `docs-renderer` (`measureBlocks` + `sliceWithLineSplit`) 的行级与表格行级精确切页
 * - 固定页面消费共享布局片段；页眉页脚按分节变体逐页呈现
 * - 独立滚动视口 + 单次缩放控制 + 底部页码导航栏
 */

const twipsToPx = (twips: number | undefined): number => ((twips ?? 0) * 96) / 1440;
export const MAX_DOCX_BLOCKS = 12000;

function normalizeHexColor(hex: string | undefined): string | undefined {
  if (!hex || hex === "auto") return undefined;
  const cleaned = hex.replace(/^#/, "").trim();
  return /^[0-9a-f]{6}$/i.test(cleaned) ? `#${cleaned}` : undefined;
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

/** Read-only paper projection for a source object already verified against the editing baseline. */
export function renderProtectedDocxObject(
  doc: DocxPreviewDocument,
  sourceIndex: number,
  kind: string,
): string | null {
  const index = doc.editorSourceBlocks.get(sourceIndex);
  if (index === undefined) return null;
  const block = doc.parsed.blocks[index];
  if (!block) return null;
  const matches = block.type === "table"
    || (kind === "chart" && Boolean(block.chartDisplay))
    || (kind === "textbox" && Boolean(block.textboxes?.length))
    || (kind === "smartart" && Boolean(block.diagramDisplay))
    || ((kind === "revision" || kind === "comment") && Boolean(block.runs?.some((run) => run.ins || run.del || run.commentIds?.length)));
  if (!matches) return null;
  return renderToStaticMarkup(<DocxBlockView block={block} doc={doc} fullBlockIndex={index} />);
}

interface ComputedLayout {
  frames: PageFrame[];
  totalPages: number;
  sourceBlocks: Array<{top:number;height:number;el:HTMLElement}>;
}

/** Materialize only the selected line band, so clipped-away text is not duplicated in copy/selection. */
function clonePageFragment(source: HTMLElement, from: number, to: number): {el: HTMLElement; shift: number} {
  const rect=source.getBoundingClientRect();
  if(from<=0.01&&to>=rect.height-0.01)return {el:source.cloneNode(true) as HTMLElement,shift:0};
  let firstOriginal:number|undefined,firstKept:number|undefined;
  const clone=(node:Node):Node|null=>{
    if(node.nodeType===Node.TEXT_NODE) {
      const text=node.textContent??"";if(!text)return null;
      const range=document.createRange();
      const at=(i:number)=>{range.setStart(node,i);range.setEnd(node,i+1);return range.getBoundingClientRect();};
      const initial=at(0);if(firstOriginal===undefined&&initial.height>0)firstOriginal=initial.top;
      let low=0,high=text.length;
      while(low<high){const mid=(low+high)>>>1;if(at(mid).bottom<=rect.top+from+.1)low=mid+1;else high=mid;}
      const start=low;high=text.length;
      while(low<high){const mid=(low+high)>>>1;if(at(mid).top<rect.top+to-.1)low=mid+1;else high=mid;}
      if(low<=start)return null;
      if(firstKept===undefined)firstKept=at(start).top;
      return document.createTextNode(text.slice(start,low));
    }
    if(!(node instanceof Element))return node.cloneNode(false);
    if(node.matches("img,svg,canvas,.docx-formula-inline")) {
      const box=node.getBoundingClientRect();
      if (node.matches(".docx-formula-inline")) {
        if (firstOriginal === undefined) firstOriginal = box.top;
        const center = (box.top + box.bottom) / 2;
        if (center < rect.top + from || center >= rect.top + to) return null;
        if (firstKept === undefined) firstKept = box.top;
        return node.cloneNode(true);
      }
      return box.bottom>rect.top+from&&box.top<rect.top+to?node.cloneNode(true):null;
    }
    const cloned=node.cloneNode(false) as Element;
    for(const child of Array.from(node.childNodes)){const part=clone(child);if(part)cloned.appendChild(part);}
    if(!cloned.childNodes.length&&!node.matches("br,col,colgroup"))return null;
    if(from>0 && cloned instanceof HTMLElement)cloned.style.textIndent="0";
    return cloned;
  };
  return {el:(clone(source)??source.cloneNode(false)) as HTMLElement,shift:firstOriginal!==undefined&&firstKept!==undefined?firstKept-firstOriginal:0};
}

function FrozenPageBody({frame,sourceBlocks,doc,tocPageLabels}:{frame:PageFrame;sourceBlocks:ComputedLayout["sourceBlocks"];doc:DocxPreviewDocument;tocPageLabels:ReadonlyMap<number,string>}) {
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const root=ref.current;if(!root)return;root.replaceChildren();
    const columns=frame.slice.regions??[{top:0,height:frame.height-frame.top-frame.bottom,section:frame.section,columns:[{start:frame.slice.start,end:frame.slice.end}]}];
    for(const region of columns) {
      const { width: colW, gap } = sectionColumnGeometry(doc.metadata.sections[region.section]);
      region.columns.forEach((column,c)=>{
        const clip=document.createElement("div");clip.className="docx-page-column";
        Object.assign(clip.style,{position:"absolute",overflow:"hidden",left:`${c*(colW+gap)}px`,top:`${region.top}px`,width:`${colW}px`,height:`${Math.min(region.height,frame.height-frame.top-frame.bottom-region.top)}px`});
        const repeated=column.repeatHeader??(c===0?frame.slice.repeatHeader:undefined);
        if(repeated) {
          const headerClip=document.createElement("div");Object.assign(headerClip.style,{position:"absolute",top:"0",height:`${repeated.height}px`,width:"100%",overflow:"hidden"});
          for(const source of sourceBlocks) {
            if(source.top>=repeated.top+repeated.height||source.top+source.height<=repeated.top)continue;
            const copy=source.el.cloneNode(true) as HTMLElement;Object.assign(copy.style,{position:"absolute",top:`${source.top-repeated.top}px`,width:`${colW}px`});headerClip.appendChild(copy);
          }
          clip.appendChild(headerClip);
        }
        for(const source of sourceBlocks) {
          if(source.top>=column.end-0.01 || source.top+source.height<=column.start+0.01)continue;
          const wrapper=document.createElement("div");
          const fragment=clonePageFragment(source.el,Math.max(0,column.start-source.top),Math.min(source.height,column.end-source.top));
          Object.assign(wrapper.style,{position:"absolute",left:"0",top:`${source.top-column.start+fragment.shift+(repeated?.height??0)}px`,width:`${colW}px`});
          for (const entry of fragment.el.querySelectorAll<HTMLElement>("[data-docx-toc-target]")) {
            const label = tocPageLabels.get(Number(entry.dataset.docxTocTarget));
            const page = entry.querySelector<HTMLElement>(".docx-toc-page");
            if (label && page) page.textContent = label;
          }
          wrapper.appendChild(fragment.el);clip.appendChild(wrapper);
        }
        root.appendChild(clip);
      });
    }
  },[frame,sourceBlocks,doc,tocPageLabels]);
  return <div ref={ref} className="docx-fixed-page-body" style={{position:"absolute",left:frame.left,top:frame.top,width:frame.width-frame.left-frame.right,height:frame.height-frame.top-frame.bottom}}/>;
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
  pageNumber?: number|string,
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
    doc.embeddedFontAliases,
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
  if (isStrike || run.del) decorations.push("line-through");
  if (run.ins && !decorations.includes("underline")) decorations.push("underline");

  const style: CSSProperties = {
    fontFamily,
    fontSize: `${fontSizePt}pt`,
    fontWeight: isBold ? 700 : suffixWeight ?? 400,
    fontStyle: isItalic ? "italic" : undefined,
    color: run.link && !run.color ? "#1677ff" : rawColor,
    backgroundColor: highlightBg ?? shadingBg ?? (run.del ? "#fee2e2" : run.ins ? "#dcfce7" : run.commentIds?.length ? "#fef3c7" : undefined),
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
      {displayText.split("\f").map((part,index)=><Fragment key={index}>{index>0&&<br className="doc-page-br"/>}{part}</Fragment>)}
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
  pageNumber: number|string;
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

  if (!hasParas && !cleanFallback) {
    return null;
  }

  return (
    <div className={`docx-hf-strip docx-hf-${kind}`} aria-hidden="true" style={{fontFamily:resolveDocxFontStack(doc.defaults.eastAsiaFont,undefined,doc.fontSubstitutions,doc.embeddedFontAliases).fontFamily,fontSize:"9pt",lineHeight:1.35}}>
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

    </div>
  );
}

function PageHeaderFooter({frame,kind,doc,totalPages}:{frame?:PageFrame;kind:"header"|"footer";doc:DocxPreviewDocument;totalPages:number}) {
  if(!frame)return null;
  const content=kind==="header"?frame.header:frame.footer;
  if(!content)return null;
  const part=doc.parsed.hfParts?.[content.part];
  return <HeaderFooterStrip paras={part?.paras} fallbackText={content.pageNumber && !content.text.includes(PAGE_MARK) ? `${content.text} ${PAGE_MARK}` : content.text} doc={doc} pageNumber={frame.displayNumber} totalPages={totalPages} kind={kind}/>;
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
  if (chart.kind === "bar" && !chart.grouping && chart.categories.length && chart.series.length) {
    const width = 600;
    const height = 340;
    const horizontal = chart.horizontal === true;
    const left = horizontal ? 104 : 52;
    const right = width - 24;
    const top = chart.title ? 42 : 18;
    const bottom = height - (chart.legendPos ? 68 : 46);
    const categories = chart.categories.slice(0, 64);
    const values = chart.series.flatMap((series) => series.values.slice(0, categories.length).filter((value): value is number => value !== null && Number.isFinite(value)));
    const min = values.reduce((limit, value) => Math.min(limit, value), 0);
    const max = values.reduce((limit, value) => Math.max(limit, value), 1);
    const valuePosition = (value: number) => horizontal
      ? left + (value - min) / (max - min) * (right - left)
      : bottom - (value - min) / (max - min) * (bottom - top);
    const zero = valuePosition(0);
    const band = (horizontal ? bottom - top : right - left) / categories.length;
    const bar = band * 0.76 / chart.series.length;
    const seriesColor = (index: number) => normalizeHexColor(chart.series[index].color) ?? palette[index % palette.length] ?? "#2563eb";
    return (
      <div className="docx-chart-card" style={{ width: chart.widthPx ? `${chart.widthPx}px` : "100%", maxWidth: "100%", margin: "0 auto" }}>
        <svg role="img" aria-label={chart.title ?? "柱状图"} viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet" style={{ display: "block", width: "100%", aspectRatio: chart.widthPx && chart.heightPx ? `${chart.widthPx} / ${chart.heightPx}` : `${width} / ${height}` }}>
          {chart.title && <text x={width / 2} y={25} textAnchor="middle" fontSize="17" fill={doc.defaults.color}>{chart.title}</text>}
          {[0, 1, 2, 3, 4].map((step) => {
            const value = min + (max - min) * step / 4;
            const at = valuePosition(value);
            return horizontal
              ? <g key={step}><line x1={at} x2={at} y1={top} y2={bottom} stroke="#d7dee6" /><text x={at} y={bottom + 17} textAnchor="middle" fontSize="11">{Number(value.toPrecision(4))}</text></g>
              : <g key={step}><line x1={left} x2={right} y1={at} y2={at} stroke="#d7dee6" /><text x={left - 7} y={at + 4} textAnchor="end" fontSize="11">{Number(value.toPrecision(4))}</text></g>;
          })}
          {categories.map((category, index) => {
            const start = (horizontal ? top : left) + index * band;
            return (
              <g key={index}>
                {chart.series.map((series, seriesIndex) => {
                  const value = series.values[index];
                  if (value == null || !Number.isFinite(value)) return null;
                  const at = valuePosition(value);
                  const axis = start + band * 0.12 + seriesIndex * bar;
                  return <rect key={seriesIndex} x={horizontal ? Math.min(zero, at) : axis}
                    y={horizontal ? axis : Math.min(zero, at)}
                    width={horizontal ? Math.abs(at - zero) : bar}
                    height={horizontal ? bar : Math.abs(at - zero)} fill={seriesColor(seriesIndex)}>
                    <title>{`${category} · ${series.name ?? ""} ${value}`}</title>
                  </rect>;
                })}
                {(categories.length <= 14 || index % Math.ceil(categories.length / 14) === 0) && (
                  horizontal
                    ? <text x={left - 7} y={start + band / 2 + 4} textAnchor="end" fontSize="11">{category.slice(0, 14)}</text>
                    : <text x={start + band / 2} y={bottom + 17} textAnchor="middle" fontSize="11">{category.slice(0, 14)}</text>
                )}
              </g>
            );
          })}
          {chart.legendPos && chart.series.slice(0, 5).map((series, index) => {
            const x = 56 + index * (width - 104) / Math.min(chart.series.length, 5);
            return <g key={index}><rect x={x} y={height - 21} width={10} height={10} fill={seriesColor(index)} /><text x={x + 14} y={height - 12} fontSize="11">{series.name?.slice(0, 12)}</text></g>;
          })}
        </svg>
      </div>
    );
  }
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
  dataIdx,
  tocTarget,
}: {
  block: Block;
  prevBlock?: Block;
  nextBlock?: Block;
  fullBlockIndex: number;
  doc: DocxPreviewDocument;
  dataIdx?: number;
  tocTarget?: number;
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
        const Row = tocTarget === undefined ? "div" : "button";
        return (
          <Row
            {...(tocTarget === undefined ? {} : { type: "button", "data-docx-toc-target": tocTarget })}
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
            <span className="docx-toc-text">{fd.num ? `${fd.num} ` : ""}{fd.left}</span>
            <span className="ed-toc-leader" aria-hidden="true">{" "}</span>
            <span className="ed-toc-page docx-toc-page">{fd.right || " "}</span>
          </Row>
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
    doc.embeddedFontAliases,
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
    sameStyleAsPrev
      ? 0
      : fmt?.spaceBefore ?? styleDisp?.spaceBeforeTwips ?? doc.defaults.spaceBeforeTwips;
  const spaceAfterTwips =
    sameStyleAsNext
      ? 0
      : fmt?.spaceAfter ?? styleDisp?.spaceAfterTwips ?? doc.defaults.spaceAfterTwips;

  const markerInfo = doc.listMarkers.get(fullBlockIndex);
  const indentLeftTwips = fmt?.indentLeft ?? styleDisp?.indentLeftTwips ?? markerInfo?.indentLeft ?? 0;
  const indentRightTwips = fmt?.indentRight ?? styleDisp?.indentRightTwips ?? 0;
  const indentFirstLineTwips = fmt?.indentFirstLine ??
      styleDisp?.indentFirstLineTwips ??
      (markerInfo?.hanging ? -markerInfo.hanging : markerInfo?.firstLine ?? 0);

  const shadingBg = normalizeHexColor(fmt?.shadingDisplay ?? fmt?.shadingFill ?? styleDisp?.shadingFill);
  const bdrTop = fmt?.borderLines?.t ?? styleDisp?.borderSides?.t;
  const bdrRight = fmt?.borderLines?.r ?? styleDisp?.borderSides?.r;
  const bdrBottom = fmt?.borderLines?.b ?? styleDisp?.borderSides?.b;
  const bdrLeft = fmt?.borderLines?.l ?? styleDisp?.borderSides?.l;
  const fmtBorderCss = (b: { szPt?: number; color?: string } | null | undefined) =>
    b ? `${b.szPt ?? 0.75}pt solid ${normalizeHexColor(b.color) ?? "#595959"}` : undefined;
  const isQuoteStyle = /^(quote|intensequote|blocktext|blockquote)$/i.test(block.styleId ?? "");
  const effectiveBorderLeft = fmtBorderCss(bdrLeft) ?? (isQuoteStyle ? "3px solid #94a3b8" : undefined);
  const hasBoxBorders = Boolean(bdrTop && bdrBottom && (bdrLeft || bdrRight));

  const paraStyle: CSSProperties = {
    fontFamily: paraFontFamily,
    fontSize: `${paraSizePt}pt`,
    fontWeight: paraBold ? 700 : paraSuffixWeight ?? 400,
    fontStyle: paraItalic ? "italic" : undefined,
    color: paraColor,
    textAlign: align === "distribute" ? "justify" : align,
    textAlignLast: align === "distribute" ? "justify" : undefined,
    lineHeight: docxLineHeight(lineRule,lineRawTwips,lineSpacing,paraSizePt),
    marginTop: twipsToPx(spaceBeforeTwips),
    marginBottom: twipsToPx(spaceAfterTwips),
    marginLeft: twipsToPx(indentLeftTwips),
    marginRight: twipsToPx(indentRightTwips),
    textIndent: twipsToPx(indentFirstLineTwips),
    backgroundColor: shadingBg,
    borderTop: fmtBorderCss(bdrTop),
    borderRight: fmtBorderCss(bdrRight),
    borderBottom: fmtBorderCss(bdrBottom),
    borderLeft: effectiveBorderLeft,
    padding: hasBoxBorders ? "6px 10px" : undefined,
    paddingLeft: !hasBoxBorders && effectiveBorderLeft ? "10px" : undefined,
    borderRadius: hasBoxBorders ? 4 : undefined,
    overflowWrap: "break-word",
    wordBreak: "break-word",
    whiteSpace: "pre-wrap",
    minHeight: "1.2em",
  };

  const runs = block.runs ?? [];
  const visibleRuns = runs.filter((r) => !r.vanish);

  const markerText = markerInfo
    ? markerInfo.font
      ? decodeSymbolText(markerInfo.font, markerInfo.text) ?? markerInfo.text
      : markerInfo.text
    : block.type === "listItem"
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
      {block.textboxes?.map((tb, idx) => renderTextboxDisplay(tb, idx, doc))}
      {block.chartDisplay && renderChartDisplay(block.chartDisplay, doc)}
      {block.diagramDisplay && renderDiagramDisplay(block.diagramDisplay)}
    </>
  );

  if (block.type === "heading" && !block.outlineOnly) {
    return (
      <h2
        data-idx={dataIdx}
        aria-level={block.level ?? 2}
        className={fmt?.pageBreakBefore ? "prv-page-break-before" : undefined}
        style={paraStyle}
      >
        {content}
      </h2>
    );
  }

  return (
    <p
      data-idx={dataIdx}
      className={fmt?.pageBreakBefore ? "prv-page-break-before" : undefined}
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
 * boundary: in=docRelativePathAndZoom | out=fixedSectionPagesOrExplicitLayoutFailure(readOnlyZeroLibreOffice) | delegate=measurePreviewPages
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
  const [layout, setLayout] = useState<ComputedLayout>({ frames: [], sourceBlocks: [], totalPages: 1 });
  const [currentPage, setCurrentPage] = useState(1);
  const [notesOpen, setNotesOpen] = useState(false);

  const measureFlowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [measureTick, setMeasureTick] = useState(0);
  const layoutRun = useRef(new LayoutRun());
  const statusCallback = useRef(onStatusChange);
  statusCallback.current = onStatusChange;

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setStatus("loading");
    setErrMsg("");
    setDoc(null);
    setCurrentPage(1);
    setLayout({ frames: [], sourceBlocks: [], totalPages: 1 });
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

  useLayoutEffect(()=>doc?retainEmbeddedFonts(doc.embeddedFontFaces):undefined,[doc]);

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

  const tocTargets = useMemo(() => {
    const headings = renderedBlocks.flatMap((block, index) => block.type === "heading" ? [{
      index: block.docxIndex ?? index,
      text: (block.runs ?? []).filter((run) => !run.vanish).map((run) => run.text ?? "").join(""),
      level: block.level ?? 1,
      bookmarks: [...block.hiddenBookmarks ?? [], ...block.bookmarks ?? []],
    }] : []);
    const targets = new Map<Block, number>();
    for (const block of renderedBlocks) {
      const field = block.fieldDisplay;
      if (field?.kind !== "tocLine") continue;
      const heading = resolveTocHeading({
        text: [field.num, field.left].filter(Boolean).join(" "),
        anchor: field.anchor,
        level: field.level ?? 1,
      }, headings);
      if (heading) targets.set(block, heading.index);
    }
    return targets;
  }, [renderedBlocks]);

  const tocPageLabels = useMemo(() => {
    const labels = new Map<number, string>();
    for (const target of new Set(tocTargets.values())) {
      const source = layout.sourceBlocks.find((block) => Number(block.el.dataset.idx) === target);
      const page = source && layout.frames.find((frame) =>
        source.top >= frame.slice.start - 0.01 && source.top < frame.slice.end - 0.01);
      if (page) labels.set(target, page.displayNumber);
    }
    return labels;
  }, [tocTargets, layout]);

  // 在未缩放（100%）隐藏测量流上执行 measureBlocks + sliceWithLineSplit，计算行级/表格行级精确分页
  useLayoutEffect(() => {
    const flowEl = measureFlowRef.current;
    if (!doc || !flowEl || doc.sections.length === 0) return;

    let cancelled = false;
    const token = layoutRun.current.begin();
    const computeLayout = () => {
      if (cancelled || !measureFlowRef.current) return;
      layoutRun.current.advance(token, "Measuring");
      const el = measureFlowRef.current;
      const result=measurePreviewPages(doc,renderedBlocks,el,`${path}:${reloadKey}:${token}`,
        (content,kind,number,total)=>renderToStaticMarkup(<HeaderFooterStrip paras={doc.parsed.hfParts?.[content.part]?.paras} fallbackText={content.pageNumber&&!content.text.includes(PAGE_MARK)?`${content.text} ${PAGE_MARK}`:content.text} doc={doc} pageNumber={number} totalPages={total} kind={kind}/>),
        ()=>{layoutRun.current.advance(token,"Planning");});
      if (!layoutRun.current.advance(token, "Stable")) return;
      statusCallback.current?.("ready");
      setLayout(result);
    };

    const controller = new AbortController();
    void awaitLayoutResources(flowEl, controller.signal).then(() => {
      if (!cancelled) computeLayout();
    }).catch((error: unknown) => {
      if (cancelled || !layoutRun.current.advance(token, "Failed")) return;
      const message = error instanceof Error ? error.message : String(error);
      setLayout({ frames: [], sourceBlocks: [], totalPages: 1 });
      setErrMsg(message);
      setStatus("error");
      statusCallback.current?.("error", message);
    });
    return () => { cancelled = true; controller.abort(); layoutRun.current.cancel(); };

  }, [doc, renderedBlocks, measureTick]);

  useEffect(()=>{
    const fonts=document.fonts;
    const changed=()=>{bumpLineSampleFontEpoch();setMeasureTick(t=>t+1);};
    fonts?.addEventListener?.("loadingdone",changed);
    return ()=>fonts?.removeEventListener?.("loadingdone",changed);
  },[]);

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
    const header = paper.querySelector<HTMLElement>(`[data-layout-page="${clamped}"]`) ?? seam;
    if (header && typeof header.scrollIntoView === "function") {
      header.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const fitPageWidth = () => {
    const canvas = canvasRef.current;
    const width=layout.frames[currentPage-1]?.width??pageBox.width;
    if (!canvas || !onZoomChange || width <= 0) return;
    const availW = Math.max(320, canvas.clientWidth - 48);
    const ratio = Math.round((availW / width) * 20) / 20;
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
        {renderedBlocks.map((block,index)=>{
          const sourceIndex=block.docxIndex??index;
          const section=doc.metadata.sections.find(s=>sourceIndex>=s.startIndex&&(s.endIndex===null||sourceIndex<=s.endIndex))??doc.metadata.sections[0];
          const { width } = sectionColumnGeometry(section);
          return <div key={`measure-${index}`} data-idx={sourceIndex} style={{width,display:"flow-root"}}>
            <DocxBlockView block={block} prevBlock={renderedBlocks[index-1]} nextBlock={renderedBlocks[index+1]} fullBlockIndex={blockToFullIndex.get(block)??index} doc={doc} tocTarget={tocTargets.get(block)}/>
          </div>;
        })}
      </div>

      {/* Fixed pages consume the measured fragments; zoom never reflows their text. */}
      <div ref={canvasRef} className="docx-preview-canvas" onScroll={handleCanvasScroll} onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        const entry = event.target.closest<HTMLElement>("[data-docx-toc-target]");
        const target = entry?.dataset.docxTocTarget;
        if (target === undefined) return;
        paperRef.current?.querySelector<HTMLElement>(`[data-idx="${target}"]`)
          ?.scrollIntoView({ block: "start", behavior: "smooth" });
      }}>
        <div className="docx-paper-zoom-host" style={{width:Math.max(pageBox.width,...layout.frames.map(f=>f.width))*zoom,height:layout.frames.reduce((sum,f)=>sum+f.height+22,0)*zoom}}>
          <article ref={paperRef} data-testid="docx-paper-sheet" style={{transform:`scale(${zoom>0?zoom:1})`,transformOrigin:"top left",width:Math.max(pageBox.width,...layout.frames.map(f=>f.width))}}>
            {layout.frames.map((frame,index)=>{
              const watermark = frame.header?.watermark ?? frame.footer?.watermark;
              return <Fragment key={index}>
              {index>0&&<div data-testid="docx-page-seam" data-docx-page-seam={index+1} style={{height:22}}/>}
              <section className="docx-paper-sheet-flow" data-layout-page={index+1} style={{position:"relative",marginLeft:"auto",marginRight:"auto",width:frame.width,height:frame.height,overflow:"hidden",backgroundColor:doc.pageColor?`#${doc.pageColor}`:"#fff"}}>
                <div style={{position:"absolute",left:frame.left,top:twipsToPx(doc.metadata.sections[frame.section].headerDistance),width:frame.width-frame.left-frame.right}}><PageHeaderFooter frame={frame} kind="header" doc={doc} totalPages={layout.totalPages}/></div>
                {watermark&&<div className="docx-watermark" aria-hidden="true">{watermark}</div>}
                <FrozenPageBody frame={frame} sourceBlocks={layout.sourceBlocks} doc={doc} tocPageLabels={tocPageLabels}/>
                <div style={{position:"absolute",left:frame.left,bottom:twipsToPx(doc.metadata.sections[frame.section].footerDistance),width:frame.width-frame.left-frame.right}}><PageHeaderFooter frame={frame} kind="footer" doc={doc} totalPages={layout.totalPages}/></div>
              </section>
            </Fragment>;})}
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
