import { describe, expect, it } from "vitest";
import {
  DOCX_STYLE_RENDER_POLICY,
  formatParaBorderCss,
  normalizeOoxmlHex,
  resolveDirectParaBorderSide,
  resolveEffectiveParaBorderSide,
  resolveEffectiveParaShading,
  resolveStyleDisplayCssDecls,
  resolveTableDisplayWidthCss,
} from "./styleCascadeResolver";
import { buildDocxStylesCss } from "./styleRegistry";
import type { ParaFormat, StyleDisplay, StyleInfo } from "./types";

describe("styleCascadeResolver · 单一真源样式级联与渲染策略边界", () => {
  it("resolveEffectiveParaBorderSide 遵守 Direct > Style > borderReset 取消语义", () => {
    const styleDisp: StyleDisplay = {
      borderSides: { b: { szPt: 1, color: "4F81BD" }, t: { szPt: 0.75, color: "CBD5E1" } },
    };
    // 1. 无直接边框：继承命名样式表底线与顶线
    expect(formatParaBorderCss(resolveEffectiveParaBorderSide(undefined, styleDisp, "b"))).toBe("1pt solid #4F81BD");
    expect(formatParaBorderCss(resolveEffectiveParaBorderSide(undefined, styleDisp, "t"))).toBe("0.75pt solid #CBD5E1");
    // 2. Direct-only 不拍平样式表属性（防止污染 PM own attrs）
    expect(resolveDirectParaBorderSide(undefined, "b")).toBeUndefined();
    // 3. 直接边框覆写样式表
    const directFmt: ParaFormat = {
      borders: "b",
      borderLines: { b: { szPt: 1.5, color: "1F4E79" } },
    };
    expect(formatParaBorderCss(resolveEffectiveParaBorderSide(directFmt, styleDisp, "b"))).toBe("1.5pt solid #1F4E79");
    expect(formatParaBorderCss(resolveDirectParaBorderSide(directFmt, "b"))).toBe("1.5pt solid #1F4E79");
    // 4. borderReset 显式取消继承边框
    const resetFmt: ParaFormat = { borderReset: "b" };
    expect(resolveEffectiveParaBorderSide(resetFmt, styleDisp, "b")).toBeUndefined();
    expect(resolveDirectParaBorderSide(resetFmt, "b")).toBeUndefined();
    // 5. Callout 内段剥离 borders 后 direct 返回 undefined
    const strippedCalloutFmt: ParaFormat = {
      borders: undefined,
      borderLines: { b: { szPt: 1, color: "3B82F6" } },
    };
    expect(resolveDirectParaBorderSide(strippedCalloutFmt, "b")).toBeUndefined();
  });

  it("resolveEffectiveParaShading 与 normalizeOoxmlHex 正确处理 auto/none 与级联", () => {
    expect(normalizeOoxmlHex("auto")).toBeNull();
    expect(normalizeOoxmlHex("none")).toBeNull();
    expect(normalizeOoxmlHex("1f4e79")).toBe("#1F4E79");
    expect(resolveEffectiveParaShading({ shadingFill: "EFF6FF" }, { shadingFill: "F8FAFC" })).toBe("#EFF6FF");
    expect(resolveEffectiveParaShading(undefined, { shadingFill: "F8FAFC" })).toBe("#F8FAFC");
  });

  it("resolveTableDisplayWidthCss 统一处理百分比、fixedLayout 与自动表宽", () => {
    const twipsToPx = (t: number) => Math.round((t / 20) * (96 / 72));
    expect(resolveTableDisplayWidthCss({ widthPct: 60, fixedLayout: true, colWidthsTwips: [3000, 3000] }, twipsToPx)).toBe("60%");
    expect(resolveTableDisplayWidthCss({ fixedLayout: true, colWidthsTwips: [1400, 2600, 3800, 4400] }, twipsToPx)).toBe(`${twipsToPx(12200)}px`);
    expect(resolveTableDisplayWidthCss({ fixedLayout: false, colWidthsTwips: [1400, 2600] }, twipsToPx)).toBe("100%");
  });

  it("resolveStyleDisplayCssDecls + buildDocxStylesCss 完整投影四边 pBdr、底纹、段距、缩进与表格条件样式，并遵守深色模式边界", () => {
    const titleStyle: StyleInfo = {
      styleId: "Title",
      name: "Title",
      type: "paragraph",
      display: {
        color: "17365D",
        sizeHalfPoints: 52,
        bold: true,
        spaceAfterTwips: 300,
        borderSides: { b: { szPt: 1, color: "4F81BD" } },
      },
    };
    const bannerStyle: StyleInfo = {
      styleId: "BannerHeading",
      name: "Banner Heading",
      type: "paragraph",
      display: {
        color: "1E3A8A",
        shadingFill: "EFF6FF",
        indentLeftTwips: 240,
        borderSides: {
          t: { szPt: 1, color: "3B82F6" },
          b: { szPt: 1, color: "3B82F6" },
          l: { szPt: 3, color: "3B82F6" },
          r: { szPt: 1, color: "3B82F6" },
        },
      },
    };
    const tblStyle: StyleInfo = {
      styleId: "GridTable4",
      name: "Grid Table 4",
      type: "table",
      tableDisplay: {
        firstRow: { fill: "1F4E79", color: "FFFFFF", bold: true },
        lastRow: { fill: "E2E8F0", bold: true },
        firstCol: { bold: true },
        paraJc: "center",
      },
    };

    const proj = resolveStyleDisplayCssDecls(titleStyle);
    expect(proj.lightDecls).toContain("color:#17365D");
    expect(proj.lightDecls).toContain("border-bottom:1pt solid #4F81BD");
    expect(proj.sharedDecls).toContain("font-size:26.0pt");
    expect(proj.sharedDecls).toContain("margin-bottom:15.0pt");

    const css = buildDocxStylesCss(
      new Map([
        [titleStyle.styleId, titleStyle],
        [bannerStyle.styleId, bannerStyle],
        [tblStyle.styleId, tblStyle],
      ]),
    );
    expect(css).toContain(`${DOCX_STYLE_RENDER_POLICY.lightPageScopeSelector} .ProseMirror [data-ooxml-style-id="Title"]`);
    expect(css).toContain("border-bottom:1pt solid #4F81BD");
    expect(css).toContain("background-color:#E2E8F0");
    expect(css).toContain("tr > td:first-child{font-weight:700;}");
    expect(css).toContain("td p,");
    expect(css).toContain("text-align:center");
  });
});
