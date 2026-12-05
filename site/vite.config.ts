import { defineConfig } from "vitest/config";
import type { Plugin, ResolvedConfig } from "vite";
import releaseData from "./public/release.json";
import { releaseView } from "./src/release-model";

/*
 * WEB / M0 · 门户独立构建
 * 与桌面端 Tauri 的 vite.config.ts 完全分离：
 *   - 根目录 site/，端口 4173，避开 Tauri 的 1420；
 *   - base "./" 允许根域或子路径部署；
 *   - 单页、无框架、无 JS 入口（M1 再引入岛屿）。
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const NOSCRIPT_CSS_MARKER = "<noscript data-noscript-css></noscript>";

/*
 * noscript.css 是 public 资源。Vite 默认会在 HTML 里解析 <link> 并提示
 * “不存在于构建期”，但该文件本来就要在运行时从 public 根路径提供。
 * 构建前先摘掉链接，HTML 处理完成后再按 base 还原，输出保持干净。
 */
function noscriptCssStripPlugin(): Plugin {
  return {
    name: "binder-noscript-css-strip",
    enforce: "pre",
    transformIndexHtml: {
      order: "pre",
      handler(html: string) {
        return html.replace(
          /<noscript>\s*<link[^>]*href="\.\/noscript\.css"[^>]*>\s*<\/noscript>/,
          NOSCRIPT_CSS_MARKER,
        );
      },
    },
  };
}

function noscriptCssRestorePlugin(): Plugin {
  let base = "/";
  return {
    name: "binder-noscript-css-restore",
    configResolved(config: ResolvedConfig) {
      base = config.base || "/";
    },
    transformIndexHtml: {
      order: "post",
      handler(html: string) {
        const href = `${base.endsWith("/") ? base : `${base}/`}noscript.css`;
        return html.replace(
          NOSCRIPT_CSS_MARKER,
          `<noscript><link rel="stylesheet" href="${href}"></noscript>`,
        );
      },
    },
  };
}

function releaseHtmlPlugin() {
  const view = releaseView(releaseData);
  const rows = view.rows
    .map((row) => `<dt>${escapeHtml(row.label)}</dt>\n            <dd data-release-field="${row.field}">${escapeHtml(row.value)}</dd>`)
    .join("\n            ");
  const cta = view.published
    ? `<a class="button button-paper" href="${escapeHtml(view.href)}" download>${escapeHtml(view.ctaLabel)}</a>
            <p class="release-micro">${escapeHtml(view.note)}</p>`
    : `<button class="button button-paper" type="button" disabled>${escapeHtml(view.ctaLabel)}</button>
            <p class="release-micro">${escapeHtml(view.note)}</p>`;
  return {
    name: "binder-release-html",
    transformIndexHtml(html: string) {
      return html
        .replace(
          /<!-- release-manifest:start -->[\s\S]*?<!-- release-manifest:end -->/,
          `<!-- release-manifest:start -->\n            ${rows}\n            <!-- release-manifest:end -->`,
        )
        .replace(
          /<!-- release-cta:start -->[\s\S]*?<!-- release-cta:end -->/,
          `<!-- release-cta:start -->\n            ${cta}\n            <!-- release-cta:end -->`,
        );
    },
  };
}

export default defineConfig({
  plugins: [releaseHtmlPlugin(), noscriptCssStripPlugin(), noscriptCssRestorePlugin()],
  root: "site",
  base: "./",
  publicDir: "public",
  server: { port: 4173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020",
    cssCodeSplit: false,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
