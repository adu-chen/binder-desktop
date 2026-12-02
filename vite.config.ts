import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * macOS Tauri WKWebView 会持久化遵守 Vite dev 对 /node_modules/.vite/deps/* 返回的
 * `Cache-Control: max-age=31536000,immutable`。一旦 .vite/deps 重建导致内部共享 chunk
 * 哈希变化而 browserHash 恰好不变，WKWebView 会永久读取旧入口并请求已不存在的 chunk 报 404。
 * 在 dev 阶段强制对预构建依赖覆写 no-store，彻底消除该死锁。
 */
function disableDevDepsImmutableCache(): Plugin {
  return {
    name: "binder-disable-dev-deps-immutable-cache",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req as { url?: string }).url;
        if (url && url.includes("/node_modules/.vite/deps/")) {
          const response = res as {
            setHeader: (name: string, value: number | string | readonly string[]) => unknown;
          };
          const origSetHeader = response.setHeader.bind(response);
          response.setHeader = (name: string, value: number | string | readonly string[]) => {
            if (name.toLowerCase() === "cache-control") {
              return origSetHeader(name, "no-store, no-cache, must-revalidate");
            }
            return origSetHeader(name, value);
          };
        }
        next();
      });
    },
  };
}

// Tauri 2 前端构建配置。X-SEQ-002：前端经 Service→command 触达后端，不跨层直连。
export default defineConfig({
  plugins: [react(), disableDevDepsImmutableCache()],
  clearScreen: false,
  // 依赖预构建只扫描本应用入口；否则会爬进 genoffice/ 参考工程，
  // 把其 node_modules 里的第二份 prosemirror-view / tiptap 打进来，造成 DecorationSet 双实例。
  // 同时显式纳入运行时动态 import() 的重依赖，避免启动后二次触发 re-optimize 导致 chunk 失效。
  optimizeDeps: {
    entries: ["index.html"],
    include: [
      "react-markdown",
      "remark-gfm",
      "rehype-sanitize",
      "abcjs",
      "mathlive",
      "mermaid",
    ],
  },
  resolve: {
    dedupe: ["prosemirror-view", "prosemirror-model", "prosemirror-state", "prosemirror-transform"],
  },
  worker: {
    format: "es",
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/.agent-v2-copy/**", "**/deepseek-harness/**", "**/genoffice/**"] },
  },
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "**/.claude/**", "**/.agent-v2-copy/**", "**/deepseek-harness/**", "**/genoffice/**"],
  },
});
