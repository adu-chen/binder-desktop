# Issue Trace: DOCX2-AUDIT2-FIX-01

- **Task ID**: `DOCX2-AUDIT2-FIX-01`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Parent Plan**: HTML 剔除并轨后第二轮深度审计修复（64 位 baseline 精度丢弃阻断保存 + 页面设置落盘 + 已有批注冷开灌入）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类明确指令「提交后继续做一轮审计」。
- **Created**: 2026-11-26

---

## 1. 第二轮审计定位的 4 项原生链路缺陷

1. **A1（P0 阻断：100% BDocx 保存报假冲突）**：`src-tauri/src/doc/routes.rs` 中 `route_open_ooxml_package`（:543）与 `route_save_ooxml_package`（:691）将 64 位 `u64` 哈希 `baseline` 直接以 JSON 数字返回，超过 JS IEEE-754 53 位安全整数后被静默舍入，导致几乎所有 `⌘S` 保存均触发 `WS_SAVE_CONFLICT`「磁盘内容已在打开后变化，请确认覆盖或重载」。改为 `baseline.to_string()` / `saved.baseline.to_string()`。
2. **A2（P0：页面设置修改保存丢失）**：`edService.ts::saveDocxSession` 未将 `pageSetup` 传入 `patchDocxFromPmJson`，`pmToDocxPatch.ts` 仅拼接旧 `trailingSectPr`。补齐 `patchSectPrPageSetup` 原生写回 `<w:pgSz>`（纸张尺寸与横纵向）与 `<w:pgMar>`（页边距 mm→twips）。
3. **A3（P0：已有批注重开消失且新增会清空旧批注）**：`edService.ts::openDocument` 与 `restoreSessionSnapshots` 将 `parsed.comments` 映射灌入 `v2SessionStore`。
4. **A4（P1：未改批注不必要重写 `comments.xml`）**：`v2SessionStore` 新增 `commentsDirty` 标志，冷开灌入不标脏，仅增/改/删批注时标脏回写。


---

## 2. Task Runtime Report

- **Changed Files**:
  - `src-tauri/src/doc/routes.rs`
  - `src/docxEngine/pmToDocxPatch.ts`
  - `src/docxEngine/v2SessionStore.ts`
  - `src/services/edService.ts`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-AUDIT2-FIX-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::routes --lib`: **PASSED** (6/6 tests, 验证 `baseline` 字符串 64 位无损回传)
  - `cargo build --manifest-path src-tauri/Cargo.toml`: **PASSED**
  - `npx tsc --noEmit`: **PASSED** (0 errors)
  - `npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts`: **PASSED** (5/5 files, 252/252 tests)
  - `npm run governance:generate`: **PASSED** (`@GOV 块: 537`, `测试用例: 1518`, `标注延期: 0`)
- **Real-Device Visual Verification**:
  - 修复前 `audit2_02_save_failure_details.png`：`⌘S` 保存 2/2 报假冲突「磁盘内容已在打开后变化，请确认覆盖或重载」。
  - 修复后重编译真机 `audit2_05_cmd_s_saved.png`：编辑 `04_纯Rust导出对比源.draft.docx` 并按 `⌘S` 直接变为绿色 `● 已保存`，零假冲突、通过 Rust `ooxml_validator` 硬门禁原子落盘。
