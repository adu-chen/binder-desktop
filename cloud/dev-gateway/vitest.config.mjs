// dev-gateway 的 vitest 专属套件（providers.test.mjs）。
// 根 vitest 显式排除 `**/cloud/**`（cloud 下多数文件是 node:test），
// 因此本目录用独立配置运行 vitest 风格的用例；node:test 用例仍由 `node --test` 执行。
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    include: ["providers.test.mjs", "subscription.test.mjs", "ent_gate.test.mjs"],
  },
});
