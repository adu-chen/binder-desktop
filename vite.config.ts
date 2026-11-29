import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Tauri 2 前端构建配置。X-SEQ-002：前端经 Service→command 触达后端，不跨层直连。
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // 依赖预构建只扫描本应用入口；否则会爬进 genoffice/ 参考工程，
  // 把其 node_modules 里的第二份 prosemirror-view / tiptap 打进来，造成 DecorationSet 双实例。
  optimizeDeps: {
    entries: ["index.html"],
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
