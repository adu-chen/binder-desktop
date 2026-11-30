/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { ABC_SCORE_TEMPLATES, renderVisualAssetToDataUrl } from "./edVisualRender";
import { parseVisualDiagramSpec } from "../components/ed/VisualDiagramDialog";
import { encodeVisualAssetAlt } from "../components/ed/extensions/ResizableImage";
import { EXTRA_SYMBOL_CATEGORIES } from "../components/ed/insertGalleryPresets";

describe("Music Score (ABC Notation) & Music Symbols", () => {
  it("exposes 6 complete ABC templates and music/tone symbols", () => {
    expect(ABC_SCORE_TEMPLATES).toHaveLength(6);
    const musicCat = EXTRA_SYMBOL_CATEGORIES.find((c) => c.id === "music-pinyin");
    expect(musicCat).toBeDefined();
    expect(musicCat!.items).toContain("𝄞");
    expect(musicCat!.items).toContain("♫");
    expect(musicCat!.items).toContain("♯");
    expect(musicCat!.items).toContain("ā");
  });

  it("renders ABC music score into sanitized SVG data URL and supports alt metadata round-trip for double-click editing", async () => {
    const tpl = ABC_SCORE_TEMPLATES[0];
    const res = await renderVisualAssetToDataUrl("abc", tpl.spec, { width: 580 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.svgMarkup).toContain("<svg");
    expect(res.svgMarkup).toContain("</svg>");
    expect(res.dataUrl.startsWith("data:image/")).toBe(true);
    expect(res.width).toBeGreaterThanOrEqual(120);

    const encodedAlt = encodeVisualAssetAlt(tpl.alt, { kind: "abc", spec: tpl.spec });
    const parsed = parseVisualDiagramSpec(null, null, encodedAlt);
    expect(parsed).toEqual({
      kind: "abc",
      spec: tpl.spec,
      alt: tpl.alt,
    });
  });
});
