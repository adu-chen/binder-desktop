import { describe, expect, it } from "vitest";
import {
  computeVerticalBlockPlacements,
  isVerticalTextDirection,
  normalizeTextDirection,
  planVerticalPageBreaks,
  planVerticalParagraphColumnBreaks,
  verticalBlockShift,
} from "./verticalTextLayout";

describe("verticalTextLayout (GenOffice verticalTextSpecs port)", () => {
  it("normalizes legacy and OOXML text directions cleanly", () => {
    expect(normalizeTextDirection(undefined)).toBe("lrTb");
    expect(normalizeTextDirection("horizontal")).toBe("lrTb");
    expect(normalizeTextDirection("vertical-rl")).toBe("tbRl");
    expect(normalizeTextDirection("tbRl")).toBe("tbRl");
    expect(normalizeTextDirection("tbRlV")).toBe("tbRlV");
    expect(normalizeTextDirection("vertical-lr")).toBe("btLr");
    expect(normalizeTextDirection("btLr")).toBe("btLr");
    expect(isVerticalTextDirection("lrTb")).toBe(false);
    expect(isVerticalTextDirection("tbRl")).toBe(true);
    expect(isVerticalTextDirection("tbRlV")).toBe(true);
    expect(isVerticalTextDirection("btLr")).toBe(true);
  });

  it("places tbRl blocks right-to-left and preserves exact page body height flow", () => {
    const lineLenPx = 1003;
    const fillWidthPx = 642;
    const blocks = [
      { from: 0, to: 10, height: 40 },
      { from: 10, to: 22, height: 60 },
      { from: 22, to: 35, height: 50 },
    ];
    const placements = computeVerticalBlockPlacements(blocks, [], {
      mode: "tbRl",
      lineLenPx,
      fillWidthPx,
    });

    expect(placements).toHaveLength(3);
    // Block 0: rightmost column [602..642], dy=0
    expect(placements[0]).toMatchObject({ dx: 602, dy: 0, marginBottomPx: 40 - 1003, firstOnPage: true });
    // Block 1: [542..602], dy=-40
    expect(placements[1]).toMatchObject({ dx: 542, dy: -40, marginBottomPx: 60 - 1003, firstOnPage: false });
    // Block 2 (last): [492..542], dy=-100, marginBottom=-100
    expect(placements[2]).toMatchObject({ dx: 492, dy: -100, marginBottomPx: -100, firstOnPage: false });

    // Verify exact net page flow height == lineLenPx (1003px)
    const netFlowHeight = placements.reduce((sum, p) => sum + p.lineLenPx + p.marginBottomPx, 0);
    expect(netFlowHeight).toBeCloseTo(lineLenPx, 2);
  });

  it("splits across multiple pages cleanly and places btLr left-to-right", () => {
    const lineLenPx = 900;
    const fillWidthPx = 600;
    const blocks = [
      { from: 0, to: 10, height: 320 },
      { from: 10, to: 20, height: 320 }, // page 2 starts at pos 10
    ];
    const placements = computeVerticalBlockPlacements(blocks, [10], {
      mode: "btLr",
      lineLenPx,
      fillWidthPx,
    });
    expect(placements[0]).toMatchObject({ dx: 0, dy: 0, marginBottomPx: 0, firstOnPage: true });
    expect(placements[1]).toMatchObject({ dx: 0, dy: 0, marginBottomPx: 0, firstOnPage: true });
    expect(verticalBlockShift("btLr", 600, 120, 80)).toEqual({ dx: 120, dy: -120 });

    const autoBreaks = planVerticalPageBreaks(
      [
        { from: 0, to: 10, height: 350 },
        { from: 10, to: 20, height: 300 },
        { from: 20, to: 30, height: 200 },
      ],
      600,
    );
    expect(autoBreaks).toEqual([10]);
  });

  it("clamps oversized single block dx >= 0 in tbRl so it does not overflow past the left margin", () => {
    const blocks = [{ from: 0, to: 40, height: 780 }];
    const placements = computeVerticalBlockPlacements(blocks, [], {
      mode: "tbRl",
      lineLenPx: 931,
      fillWidthPx: 602,
    });
    expect(placements).toHaveLength(1);
    expect(placements[0]).toMatchObject({ dx: 0, dy: 0, marginBottomPx: 0, firstOnPage: true });
  });

  it("splits oversized vertical paragraph columns across pages via planVerticalParagraphColumnBreaks", () => {
    const cols = Array.from({ length: 12 }, (_, idx) => ({ pos: 10 + idx * 20, widthPx: 60 }));
    // fillWidthPx = 300 fits 5 columns per page (5 * 60 = 300) → breaks at col 5 (pos 110) and col 10 (pos 210)
    expect(planVerticalParagraphColumnBreaks(cols, 300)).toEqual([110, 210]);
  });
});
