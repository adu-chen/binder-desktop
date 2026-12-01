import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openPptxForPreview } from "./pptxEngineBridge";

describe("PPTX P0: SmartArt drawing fallback & parser regression", () => {
  it("parses SmartArt drawing1.xml into previewShapes when data1.xml is absent", async () => {
    const samplePath = path.resolve(
      process.cwd(),
      "pptx-preview-samples/02_SmartArt与OLE降级预览验证.pptx",
    );
    const bytes = new Uint8Array(fs.readFileSync(samplePath));
    const parsed = await openPptxForPreview(bytes);
    expect(parsed.deck.slides.length).toBeGreaterThanOrEqual(1);
    const slide1 = parsed.deck.slides[0]!;
    const smartArtEl = slide1.elements.find(
      (e) => e.type === "passthrough" && e.kind === "smartart",
    );
    expect(smartArtEl, "SmartArt element should exist on slide 1").toBeTruthy();
    if (smartArtEl && smartArtEl.type === "passthrough") {
      expect(smartArtEl.previewShapes?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
  });
});
