/**
 * OOXML 预设几何形状 (`<a:prstGeom prst="...">`) → 归一化 SVG Path 生成器（0..1000 坐标系）。
 * 供前端 PPTX 只读预览合成器渲染各种常见 PowerPoint 自选图形、箭头、流程图、星形与标注框。
 */

export interface PresetShapePath {
  /** ViewBox 固定为 0 0 1000 1000，外层 SVG 使用 preserveAspectRatio="none" 拉伸至元素框 */
  d: string;
  /** 是否为开放路径（如直线/连接线，不闭合填充） */
  open?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function regularPolygonPath(sides: number, startAngleDeg = -90): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const rad = ((startAngleDeg + (i * 360) / sides) * Math.PI) / 180;
    const x = Math.round(500 + 500 * Math.cos(rad));
    const y = Math.round(500 + 500 * Math.sin(rad));
    pts.push(`${i === 0 ? "M" : "L"} ${x} ${y}`);
  }
  return `${pts.join(" ")} Z`;
}

function starPath(points: number, innerRatio = 0.382): string {
  const pts: string[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? 500 : 500 * innerRatio;
    const rad = ((-90 + (i * 360) / total) * Math.PI) / 180;
    const x = Math.round(500 + r * Math.cos(rad));
    const y = Math.round(500 + r * Math.sin(rad));
    pts.push(`${i === 0 ? "M" : "L"} ${x} ${y}`);
  }
  return `${pts.join(" ")} Z`;
}

export function buildPresetShapePath(
  preset: string | undefined,
  adjust?: Record<string, number>,
  widthPx = 100,
  heightPx = 100,
): PresetShapePath {
  const prst = preset ?? "rect";
  const shortSide = Math.max(1, Math.min(widthPx, heightPx));
  const rxScale = shortSide / Math.max(1, widthPx);
  const ryScale = shortSide / Math.max(1, heightPx);

  switch (prst) {
    case "rect":
    case "flowChartProcess":
      return { d: "M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z" };

    case "roundRect":
    case "flowChartAlternateProcess": {
      const adj = clamp((adjust?.adj ?? 16667) / 100000, 0, 0.5);
      const rx = Math.round(adj * 1000 * rxScale);
      const ry = Math.round(adj * 1000 * ryScale);
      return {
        d:
          `M ${rx} 0 L ${1000 - rx} 0 ` +
          `A ${rx} ${ry} 0 0 1 1000 ${ry} ` +
          `L 1000 ${1000 - ry} ` +
          `A ${rx} ${ry} 0 0 1 ${1000 - rx} 1000 ` +
          `L ${rx} 1000 ` +
          `A ${rx} ${ry} 0 0 1 0 ${1000 - ry} ` +
          `L 0 ${ry} ` +
          `A ${rx} ${ry} 0 0 1 ${rx} 0 Z`,
      };
    }

    case "flowChartTerminator": {
      const rx = Math.round(500 * rxScale);
      return {
        d:
          `M ${rx} 0 L ${1000 - rx} 0 ` +
          `A ${rx} 500 0 0 1 ${1000 - rx} 1000 ` +
          `L ${rx} 1000 ` +
          `A ${rx} 500 0 0 1 ${rx} 0 Z`,
      };
    }

    case "ellipse":
    case "flowChartConnector":
      return {
        d: "M 500 0 A 500 500 0 1 1 500 1000 A 500 500 0 1 1 500 0 Z",
      };

    case "triangle":
    case "flowChartExtract": {
      const apex = clamp(((adjust?.adj ?? 50000) / 100000) * 1000, 0, 1000);
      return { d: `M ${apex} 0 L 1000 1000 L 0 1000 Z` };
    }

    case "rtTriangle":
      return { d: "M 0 0 L 1000 1000 L 0 1000 Z" };

    case "diamond":
    case "flowChartDecision":
      return { d: "M 500 0 L 1000 500 L 500 1000 L 0 500 Z" };

    case "parallelogram":
    case "flowChartInputOutput": {
      const off = clamp(((adjust?.adj ?? 25000) / 100000) * 1000 * rxScale, 0, 500);
      return { d: `M ${off} 0 L 1000 0 L ${1000 - off} 1000 L 0 1000 Z` };
    }

    case "trapezoid":
    case "flowChartManualOperation": {
      const off = clamp(((adjust?.adj ?? 25000) / 100000) * 1000 * rxScale, 0, 480);
      return { d: `M ${off} 0 L ${1000 - off} 0 L 1000 1000 L 0 1000 Z` };
    }

    case "pentagon":
      return { d: regularPolygonPath(5) };

    case "hexagon":
    case "flowChartPreparation": {
      const off = clamp(((adjust?.adj ?? 25000) / 100000) * 1000 * rxScale, 0, 480);
      return {
        d: `M ${off} 0 L ${1000 - off} 0 L 1000 500 L ${1000 - off} 1000 L ${off} 1000 L 0 500 Z`,
      };
    }

    case "heptagon":
      return { d: regularPolygonPath(7) };

    case "octagon": {
      const off = clamp(((adjust?.adj ?? 29289) / 100000) * 1000, 0, 480);
      return {
        d:
          `M ${off} 0 L ${1000 - off} 0 L 1000 ${off} L 1000 ${1000 - off} ` +
          `L ${1000 - off} 1000 L ${off} 1000 L 0 ${1000 - off} L 0 ${off} Z`,
      };
    }

    case "decagon":
      return { d: regularPolygonPath(10) };

    case "dodecagon":
      return { d: regularPolygonPath(12) };

    case "star4":
      return { d: starPath(4, 0.35) };
    case "star5":
      return { d: starPath(5, 0.382) };
    case "star6":
      return { d: starPath(6, 0.5) };
    case "star8":
      return { d: starPath(8, 0.42) };
    case "star10":
      return { d: starPath(10, 0.45) };
    case "star12":
      return { d: starPath(12, 0.48) };

    case "plus":
    case "mathPlus": {
      const a = clamp(((adjust?.adj ?? 25000) / 100000) * 1000, 100, 450);
      return {
        d:
          `M ${a} 0 L ${1000 - a} 0 L ${1000 - a} ${a} L 1000 ${a} L 1000 ${1000 - a} ` +
          `L ${1000 - a} ${1000 - a} L ${1000 - a} 1000 L ${a} 1000 L ${a} ${1000 - a} ` +
          `L 0 ${1000 - a} L 0 ${a} L ${a} ${a} Z`,
      };
    }

    case "snip1Rect": {
      const s = clamp(((adjust?.adj ?? 16667) / 100000) * 1000, 0, 500);
      return { d: `M 0 0 L ${1000 - s} 0 L 1000 ${s} L 1000 1000 L 0 1000 Z` };
    }

    case "snip2SameRect": {
      const s = clamp(((adjust?.adj1 ?? 16667) / 100000) * 1000, 0, 480);
      return { d: `M ${s} 0 L ${1000 - s} 0 L 1000 ${s} L 1000 1000 L 0 1000 L 0 ${s} Z` };
    }

    case "snip2DiagRect": {
      const s = clamp(((adjust?.adj1 ?? 16667) / 100000) * 1000, 0, 480);
      return {
        d: `M ${s} 0 L 1000 0 L 1000 ${1000 - s} L ${1000 - s} 1000 L 0 1000 L 0 ${s} Z`,
      };
    }

    case "rightArrow":
    case "notchedRightArrow":
    case "stripedRightArrow": {
      const shaftHalf = clamp(((adjust?.adj1 ?? 50000) / 100000) * 500, 80, 480);
      const headLen = clamp(((adjust?.adj2 ?? 50000) / 100000) * 1000 * rxScale, 150, 750);
      const hx = 1000 - headLen;
      const topY = 500 - shaftHalf;
      const botY = 500 + shaftHalf;
      const notch = prst === "notchedRightArrow" ? Math.min(180, hx * 0.4) : 0;
      return {
        d:
          `M 0 ${topY} L ${hx} ${topY} L ${hx} 0 L 1000 500 L ${hx} 1000 ` +
          `L ${hx} ${botY} L 0 ${botY} L ${notch} 500 Z`,
      };
    }

    case "leftArrow": {
      const shaftHalf = clamp(((adjust?.adj1 ?? 50000) / 100000) * 500, 80, 480);
      const headLen = clamp(((adjust?.adj2 ?? 50000) / 100000) * 1000 * rxScale, 150, 750);
      const topY = 500 - shaftHalf;
      const botY = 500 + shaftHalf;
      return {
        d:
          `M 0 500 L ${headLen} 0 L ${headLen} ${topY} L 1000 ${topY} ` +
          `L 1000 ${botY} L ${headLen} ${botY} L ${headLen} 1000 Z`,
      };
    }

    case "upArrow": {
      const shaftHalf = clamp(((adjust?.adj1 ?? 50000) / 100000) * 500, 80, 480);
      const headLen = clamp(((adjust?.adj2 ?? 50000) / 100000) * 1000 * ryScale, 150, 750);
      const lx = 500 - shaftHalf;
      const rx = 500 + shaftHalf;
      return {
        d:
          `M 500 0 L 1000 ${headLen} L ${rx} ${headLen} L ${rx} 1000 ` +
          `L ${lx} 1000 L ${lx} ${headLen} L 0 ${headLen} Z`,
      };
    }

    case "downArrow": {
      const shaftHalf = clamp(((adjust?.adj1 ?? 50000) / 100000) * 500, 80, 480);
      const headLen = clamp(((adjust?.adj2 ?? 50000) / 100000) * 1000 * ryScale, 150, 750);
      const hy = 1000 - headLen;
      const lx = 500 - shaftHalf;
      const rx = 500 + shaftHalf;
      return {
        d:
          `M ${lx} 0 L ${rx} 0 L ${rx} ${hy} L 1000 ${hy} ` +
          `L 500 1000 L 0 ${hy} L ${lx} ${hy} Z`,
      };
    }

    case "leftRightArrow": {
      const shaftHalf = clamp(((adjust?.adj1 ?? 50000) / 100000) * 500, 80, 480);
      const headLen = clamp(((adjust?.adj2 ?? 40000) / 100000) * 1000 * rxScale, 120, 400);
      const topY = 500 - shaftHalf;
      const botY = 500 + shaftHalf;
      return {
        d:
          `M 0 500 L ${headLen} 0 L ${headLen} ${topY} L ${1000 - headLen} ${topY} ` +
          `L ${1000 - headLen} 0 L 1000 500 L ${1000 - headLen} 1000 ` +
          `L ${1000 - headLen} ${botY} L ${headLen} ${botY} L ${headLen} 1000 Z`,
      };
    }

    case "chevron": {
      const tip = clamp(((adjust?.adj ?? 50000) / 100000) * 1000 * rxScale, 100, 480);
      return {
        d: `M 0 0 L ${1000 - tip} 0 L 1000 500 L ${1000 - tip} 1000 L 0 1000 L ${tip} 500 Z`,
      };
    }

    case "homePlate": {
      const tip = clamp(((adjust?.adj ?? 50000) / 100000) * 1000 * rxScale, 100, 500);
      return {
        d: `M 0 0 L ${1000 - tip} 0 L 1000 500 L ${1000 - tip} 1000 L 0 1000 Z`,
      };
    }

    case "donut":
    case "Donut": {
      const hole = clamp(500 - ((adjust?.adj ?? 25000) / 100000) * 500, 80, 450);
      return {
        d:
          `M 500 0 A 500 500 0 1 1 500 1000 A 500 500 0 1 1 500 0 Z ` +
          `M 500 ${500 - hole} A ${hole} ${hole} 0 1 0 500 ${500 + hole} A ${hole} ${hole} 0 1 0 500 ${500 - hole} Z`,
      };
    }

    case "heart":
      return {
        d:
          "M 500 880 C 200 680 0 460 0 260 C 0 100 130 0 280 0 " +
          "C 390 0 460 60 500 150 C 540 60 610 0 720 0 " +
          "C 870 0 1000 100 1000 260 C 1000 460 800 680 500 880 Z",
      };

    case "flowChartDocument":
      return {
        d: "M 0 0 L 1000 0 L 1000 850 Q 750 1000 500 850 T 0 850 Z",
      };

    case "wedgeRectCallout":
    case "wedgeRoundRectCallout":
      return {
        d: "M 0 0 L 1000 0 L 1000 820 L 420 820 L 240 1000 L 280 820 L 0 820 Z",
      };

    case "line":
    case "straightConnector1":
      return { d: "M 0 0 L 1000 1000", open: true };

    case "bentConnector2":
      return { d: "M 0 0 L 1000 0 L 1000 1000", open: true };

    case "bentConnector3":
      return { d: "M 0 0 L 500 0 L 500 1000 L 1000 1000", open: true };

    case "curvedConnector3":
      return { d: "M 0 0 C 500 0 500 1000 1000 1000", open: true };

    default:
      return { d: "M 0 0 L 1000 0 L 1000 1000 L 0 1000 Z" };
  }
}
