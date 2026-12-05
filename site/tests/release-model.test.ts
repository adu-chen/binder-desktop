import { describe, expect, it } from "vitest";
import {
  formatSize,
  isPublished,
  notarizedLabel,
  parseRelease,
  releaseView,
  safeDownloadHref,
  versionLabel,
} from "../src/release-model";

const publishedRaw = {
  version: "0.1.0",
  channel: "preview",
  platform: "macOS 12+ · Apple Silicon",
  build: "2026.12.05",
  url: "https://downloads.example.com/Binder_0.1.0_aarch64.dmg",
  size: 123456789,
  sha256: "a".repeat(64),
  notarized: false,
  publishedAt: null,
};

describe("release model", () => {
  it("keeps an empty release unpublished with em-dash fields", () => {
    const view = releaseView({});
    expect(view.published).toBe(false);
    expect(view.href).toBe("");
    expect(view.ctaLabel).toBe("预览版尚未发布");
    expect(view.fields.version).toBe("0.1.0 / preview");
    expect(view.fields.platform).toBe("macOS 12+ · Apple Silicon");
    expect(view.fields.build).toBe("—");
    expect(view.fields.size).toBe("—");
    expect(view.fields.sha256).toBe("—");
    expect(view.fields.notarized).toBe("—");
    expect(view.note).toContain("构建出包后");
    expect(view.rows).toHaveLength(7);
  });

  it("publishes a complete manifest and formats size/notarization", () => {
    const view = releaseView(publishedRaw);
    expect(view.published).toBe(true);
    expect(view.href).toBe(publishedRaw.url);
    expect(view.ctaLabel).toBe("下载 0.1.0 .dmg");
    expect(view.fields.build).toBe("2026.12.05");
    expect(view.fields.size).toBe("117.7 MB");
    expect(view.fields.sha256).toBe("a".repeat(64));
    expect(view.fields.notarized).toBe("未公证 · 见发布说明");
    expect(view.note).toContain("未公证");
  });

  it("keeps a notarized release publishable and notes direct open", () => {
    const view = releaseView({ ...publishedRaw, notarized: true });
    expect(view.published).toBe(true);
    expect(view.fields.notarized).toBe("已公证");
    expect(view.note).toContain("可直接打开");
  });

  it("rejects incomplete or unsafe releases", () => {
    expect(isPublished(parseRelease({ ...publishedRaw, url: "" }))).toBe(false);
    expect(isPublished(parseRelease({ ...publishedRaw, url: "javascript:alert(1)" }))).toBe(false);
    expect(isPublished(parseRelease({ ...publishedRaw, url: "http://example.com/a.dmg" }))).toBe(false);
    expect(isPublished(parseRelease({ ...publishedRaw, size: null }))).toBe(false);
    expect(isPublished(parseRelease({ ...publishedRaw, sha256: "short" }))).toBe(false);
    expect(isPublished(parseRelease({ ...publishedRaw, notarized: null }))).toBe(false);
  });

  it("normalizes malformed input without throwing", () => {
    expect(parseRelease(undefined)).toMatchObject({ version: "0.1.0", size: null, notarized: null });
    expect(parseRelease("nope" as unknown)).toMatchObject({ version: "0.1.0", size: null });
    expect(parseRelease({ version: "", platform: "", channel: "" })).toMatchObject({
      version: "0.1.0",
      channel: "",
      platform: "macOS 12+ · Apple Silicon",
    });
    expect(parseRelease({ size: "123" }).size).toBeNull();
    expect(parseRelease({ notarized: "true" }).notarized).toBeNull();
  });

  it("formats bytes and labels deterministically", () => {
    expect(formatSize(null)).toBe("—");
    expect(formatSize(0)).toBe("—");
    expect(formatSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatSize(1024 * 1024 * 1024)).toBe("1.00 GB");
    expect(notarizedLabel(true)).toBe("已公证");
    expect(notarizedLabel(false)).toBe("未公证 · 见发布说明");
    expect(notarizedLabel(null)).toBe("—");
    expect(versionLabel(parseRelease({ version: "0.1.0", channel: "" }))).toBe("0.1.0");
  });

  it("only allows https and same-origin relative download URLs", () => {
    expect(safeDownloadHref("https://example.com/a.dmg")).toBe("https://example.com/a.dmg");
    expect(safeDownloadHref("/downloads/a.dmg")).toBe("/downloads/a.dmg");
    expect(safeDownloadHref("./downloads/a.dmg")).toBe("./downloads/a.dmg");
    expect(safeDownloadHref("http://example.com/a.dmg")).toBe("");
    expect(safeDownloadHref("//example.com/a.dmg")).toBe("");
    expect(safeDownloadHref("javascript:alert(1)")).toBe("");
    expect(safeDownloadHref("  ")).toBe("");
  });
});
