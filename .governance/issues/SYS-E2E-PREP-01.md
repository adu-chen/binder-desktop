# Issue Trace: SYS-E2E-PREP-01

## 1. 任务目标与范围
为 macOS Tauri v2 真机 E2E 测试搭建前置隔离底座与安全门禁：
1. `src-tauri/Cargo.toml`：新增默认关闭的 `e2e-harness = []` 编译期隔离特征。
2. `src-tauri/src/lib.rs`：在 `debug_assertions` 或 `feature = "e2e-harness"` 下支持 `BINDER_DATA_DIR` 覆盖 `app_data_dir()`（隔离 `workspace.db` 与 `doc-runtime`），并在启用 `BINDER_ACCT_STORE=memory` 时打印脱敏隔离标识；正式 Release 默认构建强制忽略 `BINDER_DATA_DIR`。
3. `src/services/workspaceService.ts`：仅在 `import.meta.env.VITE_E2E_HARNESS === "1"` 下允许通过 `window.__BINDER_E2E_DIALOG_QUEUE__` 旁路 `@tauri-apps/plugin-dialog` 目录选择弹窗，常规生产构建由 Vite tree-shake 彻底剔除。
4. `src/services/e2eProbe.ts` + `src/main.tsx`：仅在 `VITE_E2E_HARNESS === "1"` 动态挂载 CSP (`securitypolicyviolation`)、`error`、`unhandledrejection` 监听器至 `window.__BINDER_E2E_PROBE__`。
5. `scripts/audit_release_artifacts.mjs`：扩展 `FORBIDDEN_DIST_TOKENS`，硬校验常规 `dist/` 产物不得包含 `__BINDER_E2E_` 符号。

## 2. 涉及模块与静态规则
- BR-SYS-PERSIST-001
- BR-SYS-DATA-003
- BR-ACCT-DATA-001

## 3. 允许修改与禁止触碰边界
见 `.governance/scopes/SYS-E2E-PREP-01.json`。

## 4. 验证计划
- `npm run build && node scripts/audit_release_artifacts.mjs`
- `npx tsc --noEmit`
- `npm test`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- `npm run test:governance`
- `npm run governance:audit`
