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

/**
 * W-84：第三方重型依赖分包表（包名 → 稳定 chunk 名）。
 *
 * 只按「包」拆分，不按业务模块拆分：主 chunk 保留应用代码，第三方依赖落到稳定的
 * vendor-* chunk，避免每次改业务代码都让整包 5MB 级 chunk 缓存失效。
 *
 * 刻意不在表里的包：
 * - mermaid / mathlive / abcjs 已经由业务侧的 `import()` 动态加载，天然不在主 chunk，
 *   无需再登记；尤其 mermaid 内部还按图类型继续懒加载，强行写进 manualChunks 会把
 *   这些子模块合并成一个巨型 chunk。
 * - mermaid 自带的嵌套副本（katex@0.18、marked）单独保护，见下方 vendorChunkFor。
 *
 * prosemirror-* 全部收敛到同一个 vendor-editor chunk，配合 resolve.dedupe 保证单实例，
 * 避免 DecorationSet 双实例（见上方 optimizeDeps 注释）。
 */
const VENDOR_CHUNK_BY_PACKAGE: Readonly<Record<string, string>> = {
  // React 运行时：react-dom 依赖 scheduler，必须同 chunk，否则会形成 chunk 相互引用。
  react: "vendor-react",
  "react-dom": "vendor-react",
  scheduler: "vendor-react",
  "use-sync-external-store": "vendor-react",
  // ProseMirror / Tiptap 编辑器内核。
  orderedmap: "vendor-editor",
  "rope-sequence": "vendor-editor",
  linkifyjs: "vendor-editor",
  "fast-equals": "vendor-editor",
  marked: "vendor-editor",
  // ProseMirror 与 CodeMirror 共用的键盘映射表，单列一个小 chunk 供两边引用，避免互相依赖。
  "w3c-keyname": "vendor-editor-shared",
  // CodeMirror / Lezer（HTML 源码面板）。
  "style-mod": "vendor-codemirror",
  crelt: "vendor-codemirror",
  "@marijn/find-cluster-break": "vendor-codemirror",
  // 数学公式（应用侧静态引用；mermaid 的 katex@0.18 是嵌套副本，不在此列）。
  katex: "vendor-katex",
  // 文档解析 / 压缩 / 地理数据（DOCX、XLSX、PPTX 预览与地图渲染）。
  jszip: "vendor-docxml",
  "fast-xml-parser": "vendor-docxml",
  parse5: "vendor-docxml",
  "pinyin-pro": "vendor-docxml",
  utif2: "vendor-docxml",
  "world-atlas": "vendor-docxml",
  pako: "vendor-docxml",
  lie: "vendor-docxml",
  "readable-stream": "vendor-docxml",
  setimmediate: "vendor-docxml",
  immediate: "vendor-docxml",
  inherits: "vendor-docxml",
  isarray: "vendor-docxml",
  "core-util-is": "vendor-docxml",
  "process-nextick-args": "vendor-docxml",
  "safe-buffer": "vendor-docxml",
  string_decoder: "vendor-docxml",
  "util-deprecate": "vendor-docxml",
  anynum: "vendor-docxml",
  entities: "vendor-docxml",
  "@nodable/entities": "vendor-docxml",
  "fast-xml-builder": "vendor-docxml",
  "is-unsafe": "vendor-docxml",
  "path-expression-matcher": "vendor-docxml",
  strnum: "vendor-docxml",
  "xml-naming": "vendor-docxml",
  // Markdown 渲染链（unified / remark / rehype / micromark / mdast / hast 家族）。
  "react-markdown": "vendor-markdown",
  unified: "vendor-markdown",
  bail: "vendor-markdown",
  trough: "vendor-markdown",
  devlop: "vendor-markdown",
  extend: "vendor-markdown",
  "is-plain-obj": "vendor-markdown",
  vfile: "vendor-markdown",
  "vfile-message": "vendor-markdown",
  "decode-named-character-reference": "vendor-markdown",
  "character-reference-invalid": "vendor-markdown",
  "parse-entities": "vendor-markdown",
  "stringify-entities": "vendor-markdown",
  "property-information": "vendor-markdown",
  "space-separated-tokens": "vendor-markdown",
  "comma-separated-tokens": "vendor-markdown",
  "html-url-attributes": "vendor-markdown",
  "style-to-object": "vendor-markdown",
  "style-to-js": "vendor-markdown",
  "inline-style-parser": "vendor-markdown",
  "markdown-table": "vendor-markdown",
  "longest-streak": "vendor-markdown",
  zwitch: "vendor-markdown",
  ccount: "vendor-markdown",
  "trim-lines": "vendor-markdown",
  "trim-trailing-lines": "vendor-markdown",
  "@ungap/structured-clone": "vendor-markdown",
  "estree-util-is-identifier-name": "vendor-markdown",
  dequal: "vendor-markdown",
  debug: "vendor-markdown",
  ms: "vendor-markdown",
  "escape-string-regexp": "vendor-markdown",
  "is-alphabetical": "vendor-markdown",
  "is-alphanumerical": "vendor-markdown",
  "is-decimal": "vendor-markdown",
  "is-hexadecimal": "vendor-markdown",
  "is-whitespace-character": "vendor-markdown",
  "is-word-character": "vendor-markdown",
  // Tauri 前端 API。
  "@tauri-apps/api": "vendor-tauri",
};

const VENDOR_CHUNK_BY_PREFIX: ReadonlyArray<readonly [string, string]> = [
  ["@tiptap/", "vendor-editor"],
  ["prosemirror-", "vendor-editor"],
  ["@codemirror/", "vendor-codemirror"],
  ["@lezer/", "vendor-codemirror"],
  ["@tauri-apps/", "vendor-tauri"],
  ["remark-", "vendor-markdown"],
  ["rehype-", "vendor-markdown"],
  ["mdast-util-", "vendor-markdown"],
  ["hast-util-", "vendor-markdown"],
  ["micromark", "vendor-markdown"],
  ["unist-util-", "vendor-markdown"],
  ["character-entities", "vendor-markdown"],
];

const NODE_MODULES_SEGMENT = "/node_modules/";

function packageNameOf(id: string): string | undefined {
  const markerIndex = id.lastIndexOf(NODE_MODULES_SEGMENT);
  if (markerIndex < 0) return undefined;
  const segments = id.slice(markerIndex + NODE_MODULES_SEGMENT.length).split("/");
  const name = segments[0];
  if (!name) return undefined;
  if (name.startsWith("@")) {
    const scope = segments[1];
    return scope ? `${name}/${scope}` : undefined;
  }
  return name;
}

function vendorChunkFor(id: string): string | undefined {
  // mermaid/node_modules 下是它自带的嵌套副本（katex@0.18、marked@不同大版本）。
  // 这些模块只能留在 mermaid 的异步分块里；否则会被 manualChunks 与顶层同名包
  // 合并、提升为静态加载，首屏反而变大。
  if (id.includes("/node_modules/mermaid/node_modules/")) return undefined;

  const packageName = packageNameOf(id);
  if (!packageName) return undefined;

  const exactChunk = VENDOR_CHUNK_BY_PACKAGE[packageName];
  if (exactChunk) return exactChunk;

  for (const [prefix, chunk] of VENDOR_CHUNK_BY_PREFIX) {
    if (packageName.startsWith(prefix)) return chunk;
  }
  return undefined;
}

// Tauri 2 前端构建配置。X-SEQ-002：前端经 Service→command 触达后端，不跨层直连。
export default defineConfig({
  plugins: [react(), disableDevDepsImmutableCache()],
  clearScreen: false,
  // 依赖预构建只扫描本应用入口；否则会爬进本地参考工程目录，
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
  build: {
    rollupOptions: {
      output: {
        // W-84：第三方依赖按包拆分为稳定 vendor chunk，主 chunk 只保留应用代码。
        manualChunks: vendorChunkFor,
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    // W-84：cloud/ 是独立部署的 Node 服务与管理端，不参与桌面端前端构建，
    // 监听其文件既无意义又会被 dev-gateway 的运行期文件（gw.db 等）反复触发。
    watch: {
      ignored: ["**/src-tauri/**", "**/cloud/**", "**/.agent-v2-copy/**", "**/deepseek-harness/**", "**/genoffice/**"],
    },
  },
  test: {
    // W-84：根 vitest 只负责桌面端前端；cloud/ 下的 node:test / admin-portal 测试
    // 由各自目录的脚本执行，避免被根 vitest 误扫（node:test 文件也会误报失败）。
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/cloud/**",
      "**/.claude/**",
      "**/.agent-v2-copy/**",
      "**/deepseek-harness/**",
      "**/genoffice/**",
      // W-05 发布签名脚本的 node:test 套件：由 `node --test` 执行，
      // 不能进根 vitest（否则报 "No test suite found"）。
      // 注意：`scripts/test_governance.test.mjs` 是根 vitest 的一部分，禁止加入本列表。
      "scripts/release_macos.test.mjs",
      // Binder-Eval-32 评测打分器自测：独立 node:assert 脚本，由 `npm run test:eval-scorers` 执行，
      // 不能进根 vitest（无 describe/it 会报 "No test suite found"）。
      "evals/binder-eval-32/scorers/scorers.test.mjs",
    ],
  },
});
