import { colIndexToLetters0, type XlsxStyleDef } from "../../services/xlsxService";
import { LayoutIndex, type GridRange } from "../model/LayoutIndex";
import { cellKey, SheetDataModel } from "../model/TileCache";
import { formatCellForCanvas } from "../model/NumFmtEngine";
import type { CellConditionalVisual } from "../model/ConditionalFormatting";

/**
 * M2 · High-DPI Canvas 2D 电子表格像素级渲染引擎（GridCanvasRenderer）
 * 严格遵循 Binder Core VI 视觉令牌（暖纸感 #F8F5EC 表头 / 纯白 #FFFFFF 网格纸 / 锈红 #C24A2A 选区 / 琥珀金 #B58A2E AI Diff）。
 * 支持四象限冻结窗格、合并单元格无内线绘制、自动换行与向空邻格溢出、填充柄、行列缩放引导线与蚂蚁线。
 */

export interface ProposalCellBadge {
  planId: string;
  before: string;
  after: string;
  summary: string;
}

export interface GridRenderState {
  layout: LayoutIndex;
  data: SheetDataModel;
  styles: readonly XlsxStyleDef[];
  date1904: boolean;
  scrollLeft: number;
  scrollTop: number;
  viewportWidth: number;
  viewportHeight: number;
  activeRow: number;
  activeCol: number;
  selections: readonly GridRange[];
  showGridlines: boolean;
  showHeaders: boolean;
  showFormulas: boolean;
  /** 拖拽填充柄预览区域 */
  fillPreviewRange: GridRange | null;
  /** 剪贴板蚂蚁线区域 */
  clipboardRange: GridRange | null;
  /** 正在拖拽调整列宽时的屏幕 X 引导线 */
  resizeGuideX: number | null;
  /** 正在拖拽调整行高时的屏幕 Y 引导线 */
  resizeGuideY: number | null;
  /** AI 待裁决提案单元格映射 */
  proposalBadges: ReadonlyMap<string, ProposalCellBadge>;
  /** 蚂蚁线相位（像素偏移） */
  antsOffset: number;
  /** 自动筛选表头行号（null 表示未开启筛选） */
  autoFilterRow?: number | null;
  /** 自动筛选覆盖的列范围（闭区间；缺省时仅在有效数据列显示） */
  autoFilterColRange?: { startCol: number; endCol: number } | null;
  /** 已有生效筛选条件的列号集合 */
  filteredCols?: ReadonlySet<number>;
  /** M6 · 是否显示打印分页虚线（A4 纵向/横向） */
  showPageBreaks?: boolean;
  pageOrientation?: "portrait" | "landscape";
  /** S2 · 编辑公式时的彩色引用区域高亮列表 */
  formulaRefHighlights?: ReadonlyArray<{ range: GridRange; color: string }>;
  /** S3 · 条件格式预计算视觉映射（数据条 / 三色阶 / 突出显示） */
  conditionalVisuals?: ReadonlyMap<string, CellConditionalVisual>;
  /** 单元格原位编辑中（隐藏底层重复红框与填充柄，交由 CellInlineEditor 单一呈现） */
  isEditingCell?: boolean;
  /** 未保存改动高亮单元格集合（键为 cellKey(row, col)） */
  unsavedCellKeys?: ReadonlySet<string>;
  /** 当前聚焦的未保存改动单元格键 */
  focusedUnsavedCellKey?: string | null;
  /** 数据透视表只读输出区（绘制虚线边框与角标）。 */
  pivotRanges?: readonly GridRange[];
}

const THEME = {
  paper: "#FFFFFF",
  headerBg: "#F8F5EC",
  headerActiveBg: "#EBE5D8",
  headerText: "rgba(43, 48, 43, 0.68)",
  headerActiveText: "#0E0C0A",
  gridline: "rgba(43, 48, 43, 0.09)",
  headerBorder: "rgba(43, 48, 43, 0.16)",
  cellBorder: "rgba(43, 48, 43, 0.42)",
  ink: "#0E0C0A",
  rust: "#C24A2A",
  rustFill: "rgba(194, 74, 42, 0.09)",
  gold: "#B58A2E",
  goldFill: "rgba(181, 138, 46, 0.12)",
  forest: "#15803d",
  forestFill: "rgba(21, 128, 61, 0.12)",
  forestFocusedFill: "rgba(21, 128, 61, 0.22)",
  freezeLine: "rgba(43, 48, 43, 0.28)",
  formulaTag: "#2E6F4A",
  fontSans: '"IBM Plex Sans", -apple-system, "PingFang SC", "Noto Sans SC", sans-serif',
};

function px(n: number): number {
  return Math.floor(n) + 0.5;
}

function buildCanvasFont(style: XlsxStyleDef | undefined, zoom: number): string {
  const weight = style?.bold ? "600" : "400";
  const italic = style?.italic ? "italic" : "normal";
  const pt = style?.fontSize ?? 11;
  const sizePx = Math.max(9, Math.min(36, Math.round(pt * 1.22 * zoom)));
  const family = style?.fontFamily ? `"${style.fontFamily}", ${THEME.fontSans}` : THEME.fontSans;
  return `${italic} ${weight} ${sizePx}px ${family}`;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (maxWidth <= 8) return [text];
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const ch of para) {
      const candidate = current + ch;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export function renderSpreadsheetCanvas(
  canvas: HTMLCanvasElement,
  state: GridRenderState,
): void {
  const { layout, viewportWidth, viewportHeight } = state;
  if (viewportWidth <= 0 || viewportHeight <= 0) return;

  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 3) : 1;
  const targetW = Math.round(viewportWidth * dpr);
  const targetH = Math.round(viewportHeight * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const cssW = `${viewportWidth}px`;
  const cssH = `${viewportHeight}px`;
  if (canvas.style.width !== cssW) canvas.style.width = cssW;
  if (canvas.style.height !== cssH) canvas.style.height = cssH;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. 纯白表格纸底色
  ctx.fillStyle = THEME.paper;
  ctx.fillRect(0, 0, viewportWidth, viewportHeight);

  const headerW = state.showHeaders ? layout.headerWidth : 0;
  const headerH = state.showHeaders ? layout.headerHeight : 0;
  const freezeW = layout.freezeWidth;
  const freezeH = layout.freezeHeight;

  const [visRowStart, visRowEnd] = layout.visibleRowRange(
    state.scrollTop,
    viewportHeight - headerH,
  );
  const [visColStart, visColEnd] = layout.visibleColRange(
    state.scrollLeft,
    viewportWidth - headerW,
  );

  // 2. 四象限顺序绘制：先主滚动区 → 左侧冻结列 → 顶部冻结行 → 左上全冻结角
  // 2a. 主象限（右下）
  paintQuadrant(ctx, state, {
    clipX: headerW + freezeW,
    clipY: headerH + freezeH,
    clipW: viewportWidth - headerW - freezeW,
    clipH: viewportHeight - headerH - freezeH,
    rowStart: visRowStart,
    rowEnd: visRowEnd,
    colStart: visColStart,
    colEnd: visColEnd,
    offsetX: headerW - state.scrollLeft,
    offsetY: headerH - state.scrollTop,
  });

  // 2b. 左下冻结列
  if (layout.freezeCols > 0) {
    paintQuadrant(ctx, state, {
      clipX: headerW,
      clipY: headerH + freezeH,
      clipW: freezeW,
      clipH: viewportHeight - headerH - freezeH,
      rowStart: visRowStart,
      rowEnd: visRowEnd,
      colStart: 0,
      colEnd: layout.freezeCols - 1,
      offsetX: headerW,
      offsetY: headerH - state.scrollTop,
    });
  }

  // 2c. 右上冻结行
  if (layout.freezeRows > 0) {
    paintQuadrant(ctx, state, {
      clipX: headerW + freezeW,
      clipY: headerH,
      clipW: viewportWidth - headerW - freezeW,
      clipH: freezeH,
      rowStart: 0,
      rowEnd: layout.freezeRows - 1,
      colStart: visColStart,
      colEnd: visColEnd,
      offsetX: headerW - state.scrollLeft,
      offsetY: headerH,
    });
  }

  // 2d. 左上全冻结角
  if (layout.freezeRows > 0 && layout.freezeCols > 0) {
    paintQuadrant(ctx, state, {
      clipX: headerW,
      clipY: headerH,
      clipW: freezeW,
      clipH: freezeH,
      rowStart: 0,
      rowEnd: layout.freezeRows - 1,
      colStart: 0,
      colEnd: layout.freezeCols - 1,
      offsetX: headerW,
      offsetY: headerH,
    });
  }

  // 3. 冻结分隔线（精致微影）
  if (layout.freezeRows > 0) {
    const fy = px(headerH + freezeH);
    ctx.strokeStyle = THEME.freezeLine;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(headerW, fy);
    ctx.lineTo(viewportWidth, fy);
    ctx.stroke();
  }
  if (layout.freezeCols > 0) {
    const fx = px(headerW + freezeW);
    ctx.strokeStyle = THEME.freezeLine;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(fx, headerH);
    ctx.lineTo(fx, viewportHeight);
    ctx.stroke();
  }

  // 4. 绘制行号与列标头（暖纸感 #F8F5EC + 锈红选中指示条）
  if (state.showHeaders) {
    paintHeaders(ctx, state, headerW, headerH, visRowStart, visRowEnd, visColStart, visColEnd);
  }

  // 5. 列宽/行高拖拽引导线
  if (state.resizeGuideX !== null) {
    ctx.save();
    ctx.strokeStyle = THEME.rust;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(px(state.resizeGuideX), 0);
    ctx.lineTo(px(state.resizeGuideX), viewportHeight);
    ctx.stroke();
    ctx.restore();
  }
  if (state.resizeGuideY !== null) {
    ctx.save();
    ctx.strokeStyle = THEME.rust;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(0, px(state.resizeGuideY));
    ctx.lineTo(viewportWidth, px(state.resizeGuideY));
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

interface QuadrantSpec {
  clipX: number;
  clipY: number;
  clipW: number;
  clipH: number;
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  offsetX: number;
  offsetY: number;
}

function paintQuadrant(
  ctx: CanvasRenderingContext2D,
  state: GridRenderState,
  q: QuadrantSpec,
): void {
  if (q.clipW <= 0 || q.clipH <= 0) return;
  const { layout, data, styles } = state;

  ctx.save();
  ctx.beginPath();
  ctx.rect(q.clipX, q.clipY, q.clipW, q.clipH);
  ctx.clip();

  // 底色（覆盖下层象限渗透）
  ctx.fillStyle = THEME.paper;
  ctx.fillRect(q.clipX, q.clipY, q.clipW, q.clipH);

  // 1. 基础发丝网格线
  if (state.showGridlines) {
    ctx.strokeStyle = THEME.gridline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let r = q.rowStart; r <= q.rowEnd + 1; r += 1) {
      const y = px(q.offsetY + layout.rowTop(r));
      if (y >= q.clipY - 1 && y <= q.clipY + q.clipH + 1) {
        ctx.moveTo(q.clipX, y);
        ctx.lineTo(q.clipX + q.clipW, y);
      }
    }
    for (let c = q.colStart; c <= q.colEnd + 1; c += 1) {
      const x = px(q.offsetX + layout.colLeft(c));
      if (x >= q.clipX - 1 && x <= q.clipX + q.clipW + 1) {
        ctx.moveTo(x, q.clipY);
        ctx.lineTo(x, q.clipY + q.clipH);
      }
    }
    ctx.stroke();
  }

  // 2. 收集本象限可见合并单元格，逐格绘制背景/边框/文字
  const paintedMerges = new Set<string>();
  const drawSingleCell = (
    row: number,
    col: number,
    x: number,
    y: number,
    w: number,
    h: number,
    isMerged: boolean,
  ) => {
    const cell = data.getCell(row, col);
    const style =
      cell?.styleIndex !== undefined && cell.styleIndex >= 0 ? styles[cell.styleIndex] : undefined;
    const ck = cellKey(row, col);
    const badge = state.proposalBadges.get(ck);
    const cf = state.conditionalVisuals?.get(ck);
    const isUnsaved = Boolean(state.unsavedCellKeys?.has(ck));
    const isFocusedUnsaved = state.focusedUnsavedCellKey === ck;

    // 背景填充（条件格式色阶/高亮 > 单元格静态背景；合并单元格无色时用纸白遮罩内部网格线）
    const fillBg = cf?.bgColor ?? style?.bgColor;
    if (fillBg) {
      ctx.fillStyle = fillBg;
      ctx.fillRect(x + 0.5, y + 0.5, Math.max(0, w - 0.5), Math.max(0, h - 0.5));
    } else if (isMerged) {
      ctx.fillStyle = THEME.paper;
      ctx.fillRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
    }

    // S3 · 条件格式数据条（绘制在文字底层、背景上层）
    if (cf?.barRatio !== undefined && cf.barRatio > 0) {
      const barPad = 2;
      const barW = Math.max(2, Math.round((w - barPad * 2) * cf.barRatio));
      const barH = Math.max(4, h - barPad * 2);
      ctx.save();
      ctx.fillStyle = `${cf.barColor ?? "#C24A2A"}38`;
      ctx.fillRect(x + barPad, y + barPad, barW, barH);
      ctx.strokeStyle = `${cf.barColor ?? "#C24A2A"}88`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + barPad + 0.5, y + barPad + 0.5, Math.max(0, barW - 1), Math.max(0, barH - 1));
      ctx.restore();
    }

    // AI Diff 淡琥珀底色
    if (badge) {
      ctx.fillStyle = THEME.goldFill;
      ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
    } else if (isUnsaved) {
      // 未保存改动绿增底色（聚焦项加深）
      ctx.fillStyle = isFocusedUnsaved ? THEME.forestFocusedFill : THEME.forestFill;
      ctx.fillRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
    }

    // OOXML 13 种边框线型与自定义颜色绘制
    const topStyle = style?.borderTopStyle ?? (style?.borderTop ? "thin" : undefined);
    const rightStyle = style?.borderRightStyle ?? (style?.borderRight ? "thin" : undefined);
    const bottomStyle = style?.borderBottomStyle ?? (style?.borderBottom ? "thin" : undefined);
    const leftStyle = style?.borderLeftStyle ?? (style?.borderLeft ? "thin" : undefined);
    if (topStyle || rightStyle || bottomStyle || leftStyle) {
      const borderColor = style?.borderColor ?? THEME.cellBorder;
      const strokeSide = (
        st: string | undefined,
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        isHoriz: boolean,
      ) => {
        if (!st || st === "none") return;
        ctx.save();
        ctx.strokeStyle = borderColor;
        const isThick = st === "thick";
        const isMedium =
          st === "medium" ||
          st === "mediumDashed" ||
          st === "mediumDashDot" ||
          st === "mediumDashDotDot";
        ctx.lineWidth = isThick ? 2.5 : isMedium ? 1.8 : st === "hair" ? 0.6 : 1;
        if (st === "dashed" || st === "mediumDashed") {
          ctx.setLineDash([5, 3]);
        } else if (st === "dotted" || st === "hair") {
          ctx.setLineDash([2, 2]);
        } else if (st === "dashDot" || st === "mediumDashDot" || st === "slantDashDot") {
          ctx.setLineDash([6, 2, 2, 2]);
        } else if (st === "dashDotDot" || st === "mediumDashDotDot") {
          ctx.setLineDash([6, 2, 2, 2, 2, 2]);
        }
        if (st === "double") {
          ctx.lineWidth = 1;
          const off = 1.5;
          ctx.beginPath();
          if (isHoriz) {
            ctx.moveTo(x1, px(y1 - off));
            ctx.lineTo(x2, px(y2 - off));
            ctx.moveTo(x1, px(y1 + off));
            ctx.lineTo(x2, px(y2 + off));
          } else {
            ctx.moveTo(px(x1 - off), y1);
            ctx.lineTo(px(x2 - off), y2);
            ctx.moveTo(px(x1 + off), y1);
            ctx.lineTo(px(x2 + off), y2);
          }
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(isHoriz ? x1 : px(x1), isHoriz ? px(y1) : y1);
          ctx.lineTo(isHoriz ? x2 : px(x2), isHoriz ? px(y2) : y2);
          ctx.stroke();
        }
        ctx.restore();
      };
      strokeSide(topStyle, x, y, x + w, y, true);
      strokeSide(bottomStyle, x, y + h, x + w, y + h, true);
      strokeSide(leftStyle, x, y, x, y + h, false);
      strokeSide(rightStyle, x + w, y, x + w, y + h, false);
    }

    // 文本渲染（公式模式 / 格式化值）
    if (cell) {
      const formatted =
        state.showFormulas && cell.formula
          ? { text: `=${cell.formula}`, overrideColor: THEME.formulaTag, isNumeric: false }
          : formatCellForCanvas(cell, style, state.date1904);
      if (formatted.text) {
        ctx.save();
        ctx.font = buildCanvasFont(style, layout.zoom);
        ctx.fillStyle = cf?.textColor ?? formatted.overrideColor ?? style?.textColor ?? THEME.ink;

        const indentPx = (style?.indent ?? 0) * Math.round(10 * layout.zoom);
        const padX = Math.round(6 * layout.zoom) + indentPx;
        const align = style?.hAlign ?? (formatted.isNumeric ? "right" : "left");

        // 非换行数值宽度超出单元格时按 Excel 惯例显示 "###"
        let displayText = formatted.text;
        if (formatted.isNumeric && !style?.wrapText && !state.showFormulas) {
          const numW = ctx.measureText(displayText).width + padX * 2;
          if (numW > w + 2 && w >= 24) {
            const hashCount = Math.max(3, Math.floor((w - padX * 2) / Math.max(5, ctx.measureText("#").width)));
            displayText = "#".repeat(Math.min(12, hashCount));
          }
        }

        // 计算允许绘制的最大宽度（非换行且左对齐时，若右侧邻格为空则允许适度溢出，符合 Excel 习惯）
        let drawW = w;
        if (!style?.wrapText && !isMerged && align === "left") {
          const textW = ctx.measureText(displayText).width + padX * 2;
          if (textW > w) {
            let nextC = col + 1;
            while (drawW < textW && nextC < layout.colCount && nextC <= q.colEnd + 2) {
              const neighbor = data.getCell(row, nextC);
              if (neighbor && (neighbor.value.kind !== "empty" || neighbor.formula)) break;
              if (data.getMergeContaining(row, nextC)) break;
              drawW += layout.getColWidth(nextC);
              nextC += 1;
            }
          }
        }

        ctx.beginPath();
        ctx.rect(x + 1, y + 1, Math.max(0, drawW - 2), Math.max(0, h - 2));
        ctx.clip();

        ctx.textAlign = align === "center" ? "center" : align === "right" ? "right" : "left";
        const anchorX =
          align === "center"
            ? x + drawW / 2
            : align === "right"
              ? x + drawW - padX
              : x + padX;
        const fontPx = Math.max(9, Math.min(36, Math.round((style?.fontSize ?? 11) * 1.22 * layout.zoom)));

        if (style?.wrapText || displayText.includes("\n")) {
          const lineH = Math.round((style?.fontSize ?? 11) * 1.48 * layout.zoom);
          const lines = wrapTextLines(ctx, displayText, Math.max(12, w - padX * 2));
          const totalTextH = lines.length * lineH;
          let startY = y + Math.round(3 * layout.zoom) + lineH * 0.78;
          if (style?.vAlign === "center" || !style?.vAlign) {
            startY = y + Math.max(lineH * 0.8, (h - totalTextH) / 2 + lineH * 0.78);
          } else if (style?.vAlign === "bottom") {
            startY = y + h - totalTextH + lineH * 0.78 - Math.round(2 * layout.zoom);
          }
          ctx.textBaseline = "alphabetic";
          for (let i = 0; i < lines.length; i += 1) {
            const lineTxt = lines[i]!;
            const ly = startY + i * lineH;
            ctx.fillText(lineTxt, anchorX, ly);
            if (style?.underline || style?.strike) {
              const tw = Math.min(w - padX * 2, ctx.measureText(lineTxt).width);
              const lx = align === "center" ? anchorX - tw / 2 : align === "right" ? anchorX - tw : anchorX;
              ctx.strokeStyle = formatted.overrideColor ?? style?.textColor ?? THEME.ink;
              ctx.lineWidth = 1;
              ctx.beginPath();
              if (style.underline) {
                ctx.moveTo(lx, px(ly + 2));
                ctx.lineTo(lx + tw, px(ly + 2));
              }
              if (style.strike) {
                ctx.moveTo(lx, px(ly - fontPx * 0.32));
                ctx.lineTo(lx + tw, px(ly - fontPx * 0.32));
              }
              ctx.stroke();
            }
          }
        } else {
          ctx.textBaseline = "middle";
          const anchorY =
            style?.vAlign === "top"
              ? y + Math.round(10 * layout.zoom)
              : style?.vAlign === "bottom"
                ? y + h - Math.round(9 * layout.zoom)
                : y + h / 2 + 0.5;
          ctx.fillText(displayText, anchorX, anchorY);
          if (style?.underline || style?.strike) {
            const tw = Math.min(drawW - padX * 2, ctx.measureText(displayText).width);
            const lx =
              align === "center"
                ? anchorX - tw / 2
                : align === "right"
                  ? anchorX - tw
                  : anchorX;
            ctx.strokeStyle = formatted.overrideColor ?? style?.textColor ?? THEME.ink;
            ctx.lineWidth = 1;
            ctx.beginPath();
            if (style.underline) {
              const uy = px(anchorY + fontPx * 0.45);
              ctx.moveTo(lx, uy);
              ctx.lineTo(lx + tw, uy);
            }
            if (style.strike) {
              const sy = px(anchorY);
              ctx.moveTo(lx, sy);
              ctx.lineTo(lx + tw, sy);
            }
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // AI Pending Diff 虚线外框与右上角琥珀三角标
    if (badge) {
      ctx.save();
      ctx.strokeStyle = THEME.gold;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 2]);
      ctx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
      ctx.setLineDash([]);
      ctx.fillStyle = THEME.gold;
      ctx.beginPath();
      ctx.moveTo(x + w - 7, y + 1);
      ctx.lineTo(x + w - 1, y + 1);
      ctx.lineTo(x + w - 1, y + 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (isUnsaved) {
      ctx.save();
      if (isFocusedUnsaved) {
        ctx.strokeStyle = THEME.forest;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
      }
      ctx.fillStyle = THEME.forest;
      ctx.beginPath();
      ctx.moveTo(x + w - 6, y + 1);
      ctx.lineTo(x + w - 1, y + 1);
      ctx.lineTo(x + w - 1, y + 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // M5 · 自动筛选表头下拉按钮（右下角 14×14 徽章，已筛选列用锈红高亮，仅在筛选列范围内绘制）
    const inFilterCols =
      !state.autoFilterColRange ||
      (col >= state.autoFilterColRange.startCol && col <= state.autoFilterColRange.endCol);
    if (state.autoFilterRow === row && inFilterCols && w >= 24 && h >= 16) {
      const isFiltered = Boolean(state.filteredCols?.has(col));
      const bx = x + w - 16;
      const by = y + Math.floor((h - 14) / 2);
      ctx.save();
      ctx.fillStyle = isFiltered ? THEME.rust : THEME.headerBg;
      ctx.strokeStyle = isFiltered ? THEME.rust : THEME.headerBorder;
      ctx.lineWidth = 1;
      ctx.fillRect(bx, by, 14, 14);
      ctx.strokeRect(bx + 0.5, by + 0.5, 13, 13);
      ctx.fillStyle = isFiltered ? "#FFFFFF" : THEME.headerText;
      ctx.beginPath();
      ctx.moveTo(bx + 4, by + 5);
      ctx.lineTo(bx + 10, by + 5);
      ctx.lineTo(bx + 7, by + 9.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  };

  for (let r = q.rowStart; r <= q.rowEnd; r += 1) {
    const rh = layout.getRowHeight(r);
    if (rh <= 0) continue;
    const y = q.offsetY + layout.rowTop(r);
    for (let c = q.colStart; c <= q.colEnd; c += 1) {
      const cw = layout.getColWidth(c);
      if (cw <= 0) continue;
      const merge = data.getMergeContaining(r, c);
      if (merge) {
        const mk = cellKey(merge.startRow, merge.startCol);
        if (paintedMerges.has(mk)) continue;
        paintedMerges.add(mk);
        const mx = q.offsetX + layout.colLeft(merge.startCol);
        const my = q.offsetY + layout.rowTop(merge.startRow);
        const mw = layout.colLeft(merge.endCol + 1) - layout.colLeft(merge.startCol);
        const mh = layout.rowTop(merge.endRow + 1) - layout.rowTop(merge.startRow);
        drawSingleCell(merge.startRow, merge.startCol, mx, my, mw, mh, true);
      } else {
        const x = q.offsetX + layout.colLeft(c);
        drawSingleCell(r, c, x, y, cw, rh, false);
      }
    }
  }

  // 2.9 数据透视表只读输出区：金色虚线边框 + 角标，提示用户该区域受保护。
  if (state.pivotRanges && state.pivotRanges.length > 0) {
    for (const range of state.pivotRanges) {
      const rect = layout.rangeScreenRect(range, state.scrollLeft, state.scrollTop);
      const pivotHeaderW = state.showHeaders ? layout.headerWidth : 0;
      const pivotHeaderH = state.showHeaders ? layout.headerHeight : 0;
      if (
        rect.x + rect.width < pivotHeaderW ||
        rect.y + rect.height < pivotHeaderH ||
        rect.x > state.viewportWidth ||
        rect.y > state.viewportHeight
      ) {
        continue;
      }
      ctx.save();
      ctx.strokeStyle = "rgba(181, 138, 46, 0.88)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, Math.max(0, rect.width - 1), Math.max(0, rect.height - 1));
      ctx.setLineDash([]);
      const label = "透视表";
      const fontPx = Math.max(9, Math.round(9 * layout.zoom));
      ctx.font = `600 ${fontPx}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const badgeW = ctx.measureText(label).width + 8;
      const badgeH = fontPx + 5;
      ctx.fillStyle = "rgba(181, 138, 46, 0.94)";
      ctx.fillRect(rect.x, rect.y, badgeW, badgeH);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(label, rect.x + 4, rect.y + badgeH / 2);
      ctx.restore();
    }
  }

  // 3. 选区叠层 + 锈红主框 + 右下角填充柄（+）
  for (let i = 0; i < state.selections.length; i += 1) {
    const sel = state.selections[i]!;
    const sx = q.offsetX + layout.colLeft(sel.startCol);
    const sy = q.offsetY + layout.rowTop(sel.startRow);
    const sw = layout.colLeft(sel.endCol + 1) - layout.colLeft(sel.startCol);
    const sh = layout.rowTop(sel.endRow + 1) - layout.rowTop(sel.startRow);
    if (sw <= 0 || sh <= 0) continue;

    // 多格选区填充微透锈红
    if (sel.startRow !== sel.endRow || sel.startCol !== sel.endCol) {
      ctx.fillStyle = THEME.rustFill;
      ctx.fillRect(sx, sy, sw, sh);
    }

    // 主选区边框（单元格原位编辑态由 CellInlineEditor 单一呈现，避免双红框叠加）
    if (!(i === 0 && state.isEditingCell)) {
      ctx.strokeStyle = THEME.rust;
      ctx.lineWidth = i === 0 ? 2 : 1.5;
      ctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(0, sw - 1), Math.max(0, sh - 1));

      // 主选区右下角 7×7 填充柄（Fill Handle）
      if (i === 0) {
        ctx.fillStyle = THEME.rust;
        ctx.fillRect(sx + sw - 4, sy + sh - 4, 7, 7);
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + sw - 4.5, sy + sh - 4.5, 8, 8);
      }
    }
  }

  // 4. 活动单元格在多格选区内留白提示
  const activeMerge = data.getMergeContaining(state.activeRow, state.activeCol);
  const ar = activeMerge ? activeMerge.startRow : state.activeRow;
  const ac = activeMerge ? activeMerge.startCol : state.activeCol;
  const arEnd = activeMerge ? activeMerge.endRow : state.activeRow;
  const acEnd = activeMerge ? activeMerge.endCol : state.activeCol;
  const primarySel = state.selections[0];
  if (
    primarySel &&
    (primarySel.startRow !== primarySel.endRow || primarySel.startCol !== primarySel.endCol)
  ) {
    const ax = q.offsetX + layout.colLeft(ac);
    const ay = q.offsetY + layout.rowTop(ar);
    const aw = layout.colLeft(acEnd + 1) - layout.colLeft(ac);
    const ah = layout.rowTop(arEnd + 1) - layout.rowTop(ar);
    ctx.strokeStyle = THEME.rust;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ax + 1, ay + 1, Math.max(0, aw - 2), Math.max(0, ah - 2));
  }

  // 5. 填充柄拖拽预览虚线框
  if (state.fillPreviewRange) {
    const fr = state.fillPreviewRange;
    const fx = q.offsetX + layout.colLeft(fr.startCol);
    const fy = q.offsetY + layout.rowTop(fr.startRow);
    const fw = layout.colLeft(fr.endCol + 1) - layout.colLeft(fr.startCol);
    const fh = layout.rowTop(fr.endRow + 1) - layout.rowTop(fr.startRow);
    ctx.save();
    ctx.strokeStyle = THEME.rust;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(fx + 0.5, fy + 0.5, Math.max(0, fw - 1), Math.max(0, fh - 1));
    ctx.restore();
  }

  // 6. 剪贴板蚂蚁线
  if (state.clipboardRange) {
    const cr = state.clipboardRange;
    const cx = q.offsetX + layout.colLeft(cr.startCol);
    const cy = q.offsetY + layout.rowTop(cr.startRow);
    const cw = layout.colLeft(cr.endCol + 1) - layout.colLeft(cr.startCol);
    const ch = layout.rowTop(cr.endRow + 1) - layout.rowTop(cr.startRow);
    ctx.save();
    ctx.strokeStyle = THEME.rust;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -state.antsOffset;
    ctx.strokeRect(cx + 0.5, cy + 0.5, Math.max(0, cw - 1), Math.max(0, ch - 1));
    ctx.restore();
  }

  // 6b. S2 · 编辑公式时的彩色引用区域高亮框
  if (state.formulaRefHighlights && state.formulaRefHighlights.length > 0) {
    for (const ref of state.formulaRefHighlights) {
      const rr = ref.range;
      const rx = q.offsetX + layout.colLeft(rr.startCol);
      const ry = q.offsetY + layout.rowTop(rr.startRow);
      const rw = layout.colLeft(rr.endCol + 1) - layout.colLeft(rr.startCol);
      const rh = layout.rowTop(rr.endRow + 1) - layout.rowTop(rr.startRow);
      if (rw <= 0 || rh <= 0) continue;
      ctx.save();
      ctx.fillStyle = `${ref.color}1A`;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = ref.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(0, rw - 1), Math.max(0, rh - 1));
      ctx.restore();
    }
  }

  // 7. M6 · 打印分页虚线预览（A4 纵向/横向按缩放同步）
  if (state.showPageBreaks) {
    const pageW = Math.round((state.pageOrientation === "landscape" ? 1020 : 720) * layout.zoom);
    const pageH = Math.round((state.pageOrientation === "landscape" ? 720 : 1020) * layout.zoom);
    ctx.save();
    ctx.strokeStyle = "rgba(29, 78, 216, 0.55)";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (let wx = pageW; wx < layout.totalWidth; wx += pageW) {
      const sx = px(q.offsetX + wx);
      if (sx >= q.clipX && sx <= q.clipX + q.clipW) {
        ctx.moveTo(sx, q.clipY);
        ctx.lineTo(sx, q.clipY + q.clipH);
      }
    }
    for (let wy = pageH; wy < layout.totalHeight; wy += pageH) {
      const sy = px(q.offsetY + wy);
      if (sy >= q.clipY && sy <= q.clipY + q.clipH) {
        ctx.moveTo(q.clipX, sy);
        ctx.lineTo(q.clipX + q.clipW, sy);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function paintHeaders(
  ctx: CanvasRenderingContext2D,
  state: GridRenderState,
  headerW: number,
  headerH: number,
  visRowStart: number,
  visRowEnd: number,
  visColStart: number,
  visColEnd: number,
): void {
  const { layout, viewportWidth, viewportHeight } = state;
  const primary = state.selections[0];
  const fontSize = Math.max(10, Math.round(11 * layout.zoom));
  ctx.font = `500 ${fontSize}px ${THEME.fontSans}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 1. 顶部列标（先滚动列，再冻结列）
  const drawColHeader = (c: number, x: number) => {
    const w = layout.getColWidth(c);
    if (w <= 0) return;
    const isSel = primary ? c >= primary.startCol && c <= primary.endCol : c === state.activeCol;
    ctx.fillStyle = isSel ? THEME.headerActiveBg : THEME.headerBg;
    ctx.fillRect(x, 0, w, headerH);
    ctx.strokeStyle = THEME.headerBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(x + w), 0);
    ctx.lineTo(px(x + w), headerH);
    ctx.moveTo(x, px(headerH));
    ctx.lineTo(x + w, px(headerH));
    ctx.stroke();

    if (isSel) {
      ctx.fillStyle = THEME.rust;
      ctx.fillRect(x, headerH - 2, w, 2);
    }

    ctx.fillStyle = isSel ? THEME.headerActiveText : THEME.headerText;
    ctx.fillText(colIndexToLetters0(c), x + w / 2, headerH / 2 + 0.5);
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(headerW + layout.freezeWidth, 0, viewportWidth - headerW - layout.freezeWidth, headerH);
  ctx.clip();
  for (let c = visColStart; c <= visColEnd; c += 1) {
    drawColHeader(c, headerW + layout.colLeft(c) - state.scrollLeft);
  }
  ctx.restore();

  if (layout.freezeCols > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(headerW, 0, layout.freezeWidth, headerH);
    ctx.clip();
    for (let c = 0; c < layout.freezeCols; c += 1) {
      drawColHeader(c, headerW + layout.colLeft(c));
    }
    ctx.restore();
  }

  // 2. 左侧行号（先滚动行，再冻结行）
  const drawRowHeader = (r: number, y: number) => {
    const h = layout.getRowHeight(r);
    if (h <= 0) return;
    const isSel = primary ? r >= primary.startRow && r <= primary.endRow : r === state.activeRow;
    ctx.fillStyle = isSel ? THEME.headerActiveBg : THEME.headerBg;
    ctx.fillRect(0, y, headerW, h);
    ctx.strokeStyle = THEME.headerBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, px(y + h));
    ctx.lineTo(headerW, px(y + h));
    ctx.moveTo(px(headerW), y);
    ctx.lineTo(px(headerW), y + h);
    ctx.stroke();

    if (isSel) {
      ctx.fillStyle = THEME.rust;
      ctx.fillRect(headerW - 2, y, 2, h);
    }

    ctx.fillStyle = isSel ? THEME.headerActiveText : THEME.headerText;
    ctx.fillText(String(r + 1), headerW / 2, y + h / 2 + 0.5);
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headerH + layout.freezeHeight, headerW, viewportHeight - headerH - layout.freezeHeight);
  ctx.clip();
  for (let r = visRowStart; r <= visRowEnd; r += 1) {
    drawRowHeader(r, headerH + layout.rowTop(r) - state.scrollTop);
  }
  ctx.restore();

  if (layout.freezeRows > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, headerH, headerW, layout.freezeHeight);
    ctx.clip();
    for (let r = 0; r < layout.freezeRows; r += 1) {
      drawRowHeader(r, headerH + layout.rowTop(r));
    }
    ctx.restore();
  }

  // 3. 左上全选角标（经典右下小三角）
  ctx.fillStyle = THEME.headerBg;
  ctx.fillRect(0, 0, headerW, headerH);
  ctx.strokeStyle = THEME.headerBorder;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, headerW - 1, headerH - 1);
  ctx.fillStyle = "rgba(43, 48, 43, 0.24)";
  ctx.beginPath();
  ctx.moveTo(headerW - 4, headerH - 11);
  ctx.lineTo(headerW - 4, headerH - 4);
  ctx.lineTo(headerW - 11, headerH - 4);
  ctx.closePath();
  ctx.fill();
}
