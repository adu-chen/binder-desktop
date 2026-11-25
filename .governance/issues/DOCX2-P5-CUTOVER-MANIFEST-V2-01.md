# Issue Trace: DOCX2-P5-CUTOVER-MANIFEST-V2-01

- **Task ID**: `DOCX2-P5-CUTOVER-MANIFEST-V2-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 5（`BDocxCapabilityManifest 2.0.0` 能力升版 + 默认启用 `BDOCX_V2_ENGINE` + 全链路验收收口）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

按 **DOCX 2.0（路线 B）** Phase 5 收官规划，完成引擎默认切换与能力清单升版：

1. **默认启用 `BDOCX_V2_ENGINE`（`src/docxEngine/v2FeatureFlag.ts` + `src/docxEngine/index.ts`）**：
   - 将 `isDocxV2LoaderEnabled()` 切换为默认返回 `true`（仅当 `localStorage.getItem("binder.docx.v2Loader") === "0"` 时显式回退 legacy 路径），支持一键安全回滚。
   - 导出 `DOCX_ENGINE_VERSION = "2.0.0"`。
2. **`BDocxCapabilityManifest` 升版至 `2.0.0`（四方对齐 SSOT）**：
   - `src-tauri/resources/bdocx-agent-capabilities.json`：`version` 升级为 `"2.0.0"`；在 `roundtrip` 中新增 DOCX 2.0 已验证能力：`ooxml_surgical_save`、`style_registry_roundtrip`、`tab_stops`、`header_footer_fields`、`footnotes_endnotes`、`cjk_typography`（全部 `tier: "verified"`）。
   - `src-tauri/src/doc/style_subset.rs`：`VERIFIED` SSOT 同步纳入上述 6 项能力，同时保留既有 `protected_complex_preserve` / `smartart` / `text_box` / `vba_macro` 风险告知语义不破坏。
   - `src-tauri/src/ag/bdocx_capabilities.rs`：更新 `version == "2.0.0"` 单测断言。
3. **DOCX 2.0 全链路闭环单测（合入 `src/components/ed/extensions/EditorExtensions.test.ts`）**：
   - 验证 `isDocxV2LoaderEnabled()` 默认开启与显式回滚；
   - 验证 `parseDocx → docxModelToPmJson → TipTap 编辑（含样式集联动/制表位）→ patchDocxFromPmJson（含 styleOverrides / headerFooterOverrides / noteOverrides）→ parseDocx / parseNotesXml` 完整闭环。

**不在本次范围内**：
- 不删除既有 `docx_to_edit_html` / `html_to_docx`（保留作为 HTML 单向导出与 `v2Loader="0"` 紧急回退路径）。
- 不新增独立测试文件（遵守测试文件预算）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）、`DOC`（`DOC-CONVERT`）、`AG`（`BDocxCapabilityManifest`）
- **关联规则**：`BR-DOC-DATA-002`、`BR-ED-DATA-003`、`BR-AG-EDIT-001`

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/v2FeatureFlag.ts` | 修改 | 默认启用 `BDOCX_V2_ENGINE`（`"0"` 可回滚），新增 `DOCX_ENGINE_VERSION = "2.0.0"` |
| `src/docxEngine/index.ts` | 修改 | 导出 `DOCX_ENGINE_VERSION` |
| `src-tauri/resources/bdocx-agent-capabilities.json` | 修改 | 升版至 `2.0.0`，新增 6 项 DOCX 2.0 `verified` 能力 |
| `src-tauri/src/doc/style_subset.rs` | 修改 | `VERIFIED` SSOT 与 Manifest 2.0.0 同步对齐 |
| `src-tauri/src/ag/bdocx_capabilities.rs` | 修改 | 更新单测 `version == "2.0.0"` 断言 |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增 Phase 5 默认开启开关与全链路端到端单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P5-CUTOVER-MANIFEST-V2-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p5_cutover_manifest_v2` 状态 |

---

## 4. 测试与验证计划

1. `cargo test --manifest-path src-tauri/Cargo.toml --lib doc::` + `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::bdocx_capabilities::`
2. `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/PaginationSuite.test.ts src/components/prv/PrvToolbar.test.tsx`
3. `npx tsc --noEmit`（验证 Phase 5 全部文件 0 错误）
4. `npm run test:plan -- --files src/docxEngine/v2FeatureFlag.ts src-tauri/src/doc/style_subset.rs src-tauri/src/ag/bdocx_capabilities.rs`
5. `npm run governance:generate` + `governance:audit`（确认 Phase 5 文件 0 findings）

---

## 5. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 6. Task Runtime Report

- **Status**: `VALIDATION`
- **Automated Tests**:
  - Rust `cargo test --manifest-path src-tauri/Cargo.toml --lib doc::`: **95/95 passed**.
  - Rust `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::bdocx_capabilities::`: **9/9 passed**（含 `bundled_manifest_is_valid_versioned_and_matches_doc_tiers` 校验 `2.0.0` Manifest 与 `style_subset.rs` SSOT 完整一致）。
  - Vitest (`EditorExtensions.test.ts`, `EditorControls.test.tsx`, `PaginationSuite.test.ts`, `PrvToolbar.test.tsx`): **179/179 passed** (4 files)。
  - `npx tsc --noEmit`: **0 errors** across all Phase 5 files（仅范围外既有 `__green_probe.test.tsx`）。
  - `npm run test:plan -- --files src/docxEngine/v2FeatureFlag.ts src-tauri/src/doc/style_subset.rs src-tauri/src/ag/bdocx_capabilities.rs`: **passed**（映射至 `AG, DOC, ED, SYS`）。
  - `npm run governance:generate`: **passed**（`525 @GOV` 块，`1494` 测试用例）。
  - `npm run governance:audit`: **0 findings** across `checks`, `governance_findings`, `term_findings` for all Phase 5 files。
- **Manual / Real-Environment Verification**:
  - Real Tauri WKWebView full app launch and Microsoft Word opening of end-to-end patched `.docx`: **not verified** in this automated session.
- **Unresolved Items**:
  - Pre-existing workspace debt outside scope (`__green_probe.test.tsx`, unrelated `AG` audit items) untouched.
