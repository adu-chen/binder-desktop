#!/usr/bin/env node
/*
 * WEB / M0 · 对比度校验
 *
 * 以站点 token 快照为准，校验 6 组“允许使用”的配对达到阈值，
 * 并打印 2 组“禁止作为小字使用”的参考值（不参与失败判定）。
 *
 * 只读，不写文件。CLI 失败退出码 1。
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseRootTokens, PROJECT_ROOT, SITE_CSS } from "./check-tokens.mjs";

export const CONTRAST_PAIRS = [
  { id: "ink-page", fg: "--ink", bg: "--bg-page", min: 7, label: "正文 / 页面" },
  { id: "ink3-page", fg: "--ink-3", bg: "--bg-page", min: 4.5, label: "页边注 / 标签" },
  { id: "rust2-page", fg: "--rust-2", bg: "--bg-page", min: 4.5, label: "小字锈红 / 页面" },
  { id: "rust-card", fg: "--rust", bg: "--bg-card", min: 4.5, label: "锈红 / 纸面" },
  { id: "forest-card", fg: "--forest", bg: "--bg-card", min: 4.5, label: "接受 / 纸面" },
  { id: "gold-card", fg: "--gold", bg: "--bg-card", min: 3, label: "冲突 / 纸面（仅描边或大字号）" },
];

export const REFERENCE_PAIRS = [
  {
    id: "rust-page",
    fg: "--rust",
    bg: "--bg-page",
    max: 4.5,
    note: "亮锈红在页面底色差 0.03 不及格；小字改用 --rust-2。",
  },
  {
    id: "ink4-page",
    fg: "--ink-4",
    bg: "--bg-page",
    max: 4.5,
    note: "ink-4 在页面底色仅 3.2 左右；标签改用 --ink-3。",
  },
];

export function parseColor(value) {
  const text = String(value).trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const number = Number.parseInt(hex[1], 16);
    return {
      r: (number >> 16) & 0xff,
      g: (number >> 8) & 0xff,
      b: number & 0xff,
      a: 1,
    };
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(text);
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] === undefined ? 1 : Number(rgba[4]),
    };
  }
  throw new Error(`不支持的颜色值: ${text}`);
}

function composite(foreground, background) {
  const alpha = foreground.a;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    a: 1,
  };
}

export function relativeLuminance(color) {
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

export function contrastRatio(foregroundValue, backgroundValue) {
  const background = parseColor(backgroundValue);
  if (background.a < 1) throw new Error("背景色必须不透明");
  const foreground = composite(parseColor(foregroundValue), background);
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function evaluateContrast(tokens) {
  const rows = CONTRAST_PAIRS.map((pair) => {
    const foreground = tokens[pair.fg];
    const background = tokens[pair.bg];
    if (!foreground || !background) {
      throw new Error(`缺少 token: ${!foreground ? pair.fg : pair.bg}`);
    }
    const ratio = contrastRatio(foreground, background);
    return { ...pair, ratio, passed: ratio >= pair.min };
  });
  return { rows, ok: rows.every((row) => row.passed) };
}

export function evaluateReferences(tokens) {
  return REFERENCE_PAIRS.map((pair) => {
    const foreground = tokens[pair.fg];
    const background = tokens[pair.bg];
    if (!foreground || !background) {
      throw new Error(`缺少 token: ${!foreground ? pair.fg : pair.bg}`);
    }
    const ratio = contrastRatio(foreground, background);
    return { ...pair, ratio, belowMax: ratio < pair.max };
  });
}

export function runContrastCheck(root = PROJECT_ROOT) {
  const tokens = parseRootTokens(readFileSync(join(root, SITE_CSS), "utf8"));
  const result = evaluateContrast(tokens);
  const references = evaluateReferences(tokens);

  process.stdout.write("[WEB] contrast (site tokens)\n");
  for (const row of result.rows) {
    const mark = row.passed ? "ok  " : "FAIL";
    process.stdout.write(
      `  ${mark} ${row.label.padEnd(22, " ")} ${row.ratio.toFixed(2).padStart(5, " ")}  >= ${row.min.toFixed(2)}\n`,
    );
  }

  process.stdout.write("[WEB] reference only (not a pass criterion)\n");
  for (const row of references) {
    process.stdout.write(
      `  note ${row.fg} on ${row.bg}: ${row.ratio.toFixed(2)}  < ${row.max.toFixed(2)} · ${row.note}\n`,
    );
  }

  return result.ok;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  let ok = false;
  try {
    ok = runContrastCheck();
  } catch (error) {
    process.stderr.write(`[WEB] contrast check failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exit(ok ? 0 : 1);
}
