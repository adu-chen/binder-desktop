#!/usr/bin/env node
/*
 * WEB / M0 · 共享 token 快照校验
 *
 * 校验三件事：
 *   1. site/src/styles/tokens.css 恰好声明 28 个共享 token；
 *   2. 每个值都与 src/styles/tokens.css 的 :root 浅色主题逐字一致；
 *   3. site/src/assets/fonts 下三个 woff2 与 public/fonts 的同名文件 sha256 一致。
 *
 * 只读，不写文件。CLI 失败退出码 1。
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SHARED_TOKEN_NAMES = [
  "--bg-page",
  "--bg-sunken",
  "--bg-card",
  "--bg-overlay",
  "--ink",
  "--ink-2",
  "--ink-3",
  "--ink-4",
  "--ink-5",
  "--rule",
  "--rule-strong",
  "--rule-faint",
  "--rust",
  "--rust-2",
  "--rust-bg",
  "--forest",
  "--forest-2",
  "--forest-bg",
  "--gold",
  "--gold-bg",
  "--font-sans",
  "--font-mono",
  "--sp-2",
  "--sp-3",
  "--sp-4",
  "--sp-6",
  "--r-1",
  "--r-2",
];

const HERE = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(HERE, "../..");
export const DESKTOP_CSS = "src/styles/tokens.css";
export const SITE_CSS = "site/src/styles/tokens.css";

const FONT_FILES = [
  "ibm-plex-sans-latin.woff2",
  "ibm-plex-mono-400.woff2",
  "ibm-plex-mono-500.woff2",
];

/** 取第一个 :root { ... } 的块内容；花括号计数，避免被注释或后续块干扰。 */
export function extractRootBlock(cssText) {
  const match = /:root\s*\{/.exec(cssText);
  if (!match) throw new Error("未找到 :root 块");
  const start = match.index + match[0].length;
  let depth = 0;
  for (let index = start; index < cssText.length; index += 1) {
    const char = cssText[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      if (depth === 0) return cssText.slice(start, index);
      depth -= 1;
    }
  }
  throw new Error(":root 块未闭合");
}

function normalizeValue(value) {
  return value.replace(/\s+/g, " ").trim();
}

/** 解析 :root 内的自定义属性；保留原始书写顺序。 */
export function parseRootTokens(cssText) {
  const block = extractRootBlock(cssText);
  const tokens = {};
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = normalizeValue(match[2]);
  }
  return tokens;
}

/**
 * 对比桌面端与站点快照。
 * missing: 任一侧缺少共享 token；mismatched: 值不同；extra: 站点多出的自定义属性。
 */
export function compareTokenSnapshots(desktopTokens, siteTokens, expectedNames = SHARED_TOKEN_NAMES) {
  const expected = new Set(expectedNames);
  const missing = [];
  const mismatched = [];

  for (const name of expectedNames) {
    if (!(name in desktopTokens)) missing.push({ name, side: "desktop" });
    if (!(name in siteTokens)) missing.push({ name, side: "site" });
    if (name in desktopTokens && name in siteTokens && desktopTokens[name] !== siteTokens[name]) {
      mismatched.push({ name, desktop: desktopTokens[name], site: siteTokens[name] });
    }
  }

  const extra = Object.keys(siteTokens).filter((name) => !expected.has(name));
  return {
    missing,
    mismatched,
    extra,
    ok: missing.length === 0 && mismatched.length === 0 && extra.length === 0,
  };
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function checkFontCopies(root = PROJECT_ROOT) {
  return FONT_FILES.map((file) => {
    const desktop = join(root, "public/fonts", file);
    const site = join(root, "site/src/assets/fonts", file);
    if (!existsSync(desktop) || !existsSync(site)) {
      return { file, status: "missing", desktop: existsSync(desktop), site: existsSync(site) };
    }
    const desktopHash = sha256(desktop);
    const siteHash = sha256(site);
    return {
      file,
      status: desktopHash === siteHash ? "matched" : "mismatched",
      desktopHash,
      siteHash,
    };
  });
}

export function loadSnapshots(root = PROJECT_ROOT) {
  return {
    desktop: parseRootTokens(readFileSync(join(root, DESKTOP_CSS), "utf8")),
    site: parseRootTokens(readFileSync(join(root, SITE_CSS), "utf8")),
  };
}

export function runTokenCheck(root = PROJECT_ROOT) {
  const { desktop, site } = loadSnapshots(root);
  const result = compareTokenSnapshots(desktop, site);
  const fonts = checkFontCopies(root);
  const fontFailures = fonts.filter((font) => font.status !== "matched");

  process.stdout.write("[WEB] token snapshot\n");
  if (result.ok) {
    process.stdout.write(`  ok   ${SHARED_TOKEN_NAMES.length}/${SHARED_TOKEN_NAMES.length} shared tokens match ${DESKTOP_CSS}\n`);
  } else {
    for (const item of result.missing) {
      process.stdout.write(`  MISSING  ${item.name} (${item.side})\n`);
    }
    for (const item of result.mismatched) {
      process.stdout.write(`  MISMATCH ${item.name}\n           desktop: ${item.desktop}\n           site:    ${item.site}\n`);
    }
    for (const name of result.extra) {
      process.stdout.write(`  EXTRA    ${name} (仅存在于站点快照)\n`);
    }
  }

  process.stdout.write("[WEB] font copies\n");
  for (const font of fonts) {
    if (font.status === "matched") {
      process.stdout.write(`  ok   ${font.file}\n`);
    } else {
      process.stdout.write(`  FAIL ${font.file}: ${font.status}\n`);
    }
  }

  return result.ok && fontFailures.length === 0;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  let ok = false;
  try {
    ok = runTokenCheck();
  } catch (error) {
    process.stderr.write(`[WEB] token check failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exit(ok ? 0 : 1);
}
