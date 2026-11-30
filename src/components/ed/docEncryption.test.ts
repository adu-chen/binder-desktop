import { describe, expect, it } from "vitest";
import { computeAdaptivePageZoom, hashDocPassword, verifyDocPassword } from "./docEncryption";

describe("docEncryption & adaptive single/multi-page zoom", () => {
  it("hashes and verifies document passwords accurately", async () => {
    const hash = await hashDocPassword("secret1234");
    expect(hash.length).toBeGreaterThan(6);
    expect(await verifyDocPassword("secret1234", hash)).toBe(true);
    expect(await verifyDocPassword("wrong-pass", hash)).toBe(false);
  });

  it("computes adaptive zoom for single-page and side-by-side multi-page modes", () => {
    const singleZoom = computeAdaptivePageZoom(1100, 794, "single");
    const multiZoom = computeAdaptivePageZoom(1100, 794, "multi");
    expect(singleZoom).toBeGreaterThanOrEqual(0.5);
    expect(singleZoom).toBeLessThanOrEqual(1.15);
    // Multi-page must scale down to fit 2 pages + gap inside 1100px
    expect(multiZoom).toBeLessThan(singleZoom);
    expect(multiZoom).toBeGreaterThanOrEqual(0.4);
    expect(multiZoom * (794 * 2 + 28)).toBeLessThanOrEqual(1100);
  });
});
