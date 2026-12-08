import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ESSAY } from "../src/content/proposals";
import {
  SHARED_TOKEN_NAMES,
  compareTokenSnapshots,
  parseRootTokens,
} from "../tools/check-tokens.mjs";
import { evaluateContrast, evaluateReferences } from "../tools/check-contrast.mjs";

const desktopCss = readFileSync(new URL("../../src/styles/tokens.css", import.meta.url), "utf8");
const siteTokensCss = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
const sitePageCss = readFileSync(new URL("../src/styles/site.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
const noscriptCss = readFileSync(new URL("../public/noscript.css", import.meta.url), "utf8");

const desktopTokens = parseRootTokens(desktopCss);
const siteTokens = parseRootTokens(siteTokensCss);

describe("WEB token contract", () => {
  it("keeps exactly 28 shared tokens and matches the desktop light theme", () => {
    const result = compareTokenSnapshots(desktopTokens, siteTokens);
    expect(SHARED_TOKEN_NAMES).toHaveLength(28);
    expect(Object.keys(siteTokens)).toHaveLength(28);
    expect(result.missing).toEqual([]);
    expect(result.mismatched).toEqual([]);
    expect(result.extra).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("keeps every allowed contrast pair above its threshold", () => {
    const result = evaluateContrast(siteTokens);
    expect(result.ok).toBe(true);
    for (const row of result.rows) {
      expect(row.ratio).toBeGreaterThanOrEqual(row.min);
    }
  });

  it("documents the two forbidden small-text pairs", () => {
    for (const row of evaluateReferences(siteTokens)) {
      expect(row.belowMax).toBe(true);
    }
  });
});

describe("WEB page contract", () => {
  it("renders the five approved sections without external assets", () => {
    expect(html).toContain('lang="zh-CN"');
    expect(html).toContain('name="viewport"');
    for (const id of ["book", "review", "inline", "bounds", "release"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toMatch(/(?:src|href)="https?:\/\//);
  });

  it("declares the 1024 / 720 breakpoints and uses no gradients", () => {
    expect(sitePageCss).toContain("@media (max-width: 1024px)");
    expect(sitePageCss).toContain("@media (max-width: 720px)");
    expect(sitePageCss).toContain('html[data-enhanced="true"] .essay p');
    expect(sitePageCss).not.toMatch(/(?:linear|radial|conic)-gradient\(/);
  });

  it("keeps the static essay, review card and no-JS fallback complete", () => {
    expect(html).toContain('data-island="hero"');
    expect(html).toContain('data-hero="card"');
    expect(html).toContain('data-hero="actions"');
    expect(html).toContain('data-enhanced="true"');
    expect(html).toContain("<noscript>");
    expect(html).toContain('src="./src/main.ts"');
    expect(html).toContain("启用 JavaScript 以裁决。");
    expect(html).toContain("收紧第 2 段");
    expect(html).toContain("它只让两页对齐，然后退回结构里。开向哪边，是门的事。");

    for (const block of ESSAY) {
      expect(html).toContain(`data-block="${block.id}"`);
      if (block.id !== "p2") expect(html).toContain(block.text);
    }
  });

  it("keeps the M2 ledger and inline demos degradable without JS", () => {
    expect(html).toContain('data-island="ledger"');
    expect(html).toContain('data-island="inline"');
    expect(html).toContain('data-ledger="controls"');
    expect(html).toContain('data-ledger="rail"');
    expect(html).toContain('data-ledger="receipt"');
    expect(html).toContain('data-state="conflict"');
    expect(html).toContain("启用 JavaScript 以运行状态轨演示。");
    expect(html).toContain('data-inline="target"');
    expect(html).toContain('data-inline="popover"');
    expect(html).toContain('data-inline="status"');
    expect(html).toContain('data-inline="reset"');
    expect(html).toContain("启用 JavaScript 以试用局部修改。");
    expect(sitePageCss).toContain("#inline-title");
    expect(sitePageCss).toContain('data-placement="margin"');
    expect(sitePageCss).toContain('data-placement="below"');
    expect(sitePageCss).toContain(".topbar.is-ink");
    expect(sitePageCss).toContain(".section-index");
    expect(sitePageCss).toContain(".build-shot");
  });

  it("keeps the M3 chrome, screenshot slot and release mount points", () => {
    expect(html).toContain('data-section-index');
    expect((html.match(/data-section-link="/g) ?? [])).toHaveLength(5);
    expect(html).toMatch(/data-build-shot[^>]*hidden/);
    expect(html).toContain('data-release-cta');
    expect(html).toContain('data-release-manifest');
    expect((html.match(/data-release-field="/g) ?? [])).toHaveLength(7);
    expect(html).toContain("noscript.css");
    expect(html).not.toMatch(/<style\b/);
    expect(noscriptCss).toContain('html[data-enhanced="true"] .essay p');
    expect(noscriptCss).toContain(".essay-toggle");
  });

  it("ships a strict CSP and cache headers", () => {
    expect(headers).toContain("Content-Security-Policy:");
    expect(headers).toContain("default-src 'self'");
    expect(headers).toContain("script-src 'self'");
    expect(headers).toContain("style-src 'self'");
    expect(headers).toContain("connect-src 'self'");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).not.toContain("unsafe-inline");
    expect(headers).toContain("/assets/*");
    expect(headers).toContain("immutable");
  });
});
