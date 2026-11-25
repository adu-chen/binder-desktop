# Issue Trace: DOCX2-P6-RUNTIME-HOTPATH-WIRING-01

- **Task ID**: `DOCX2-P6-RUNTIME-HOTPATH-WIRING-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 6（运行态热路径切换与 UI 接线收口）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

基于 §9.2 全量代码调用点审计发现，将 Phase 1–5 已验证的 DOCX 2.0 引擎能力正式接入 `BDocx` 生产打开/保存热路径与编辑 UI，同时严格保持 `Three-State Model`、`WS_SAVE_CONFLICT`、`PendingDiff`/`blockId` 锚点及 `v2Loader="0"` 一键回滚兼容：

1. **DOCX 2.0 会话状态与字节基线缓存（`src/docxEngine/v2SessionStore.ts`）**：
   - 管理每个已打开 `BDocx` 路径的 `baseDocxBytes`、`initialPmDoc`（OOXML-Native JSON）、待提交的 `styleOverrides` / `headerFooterOverrides` / `noteOverrides`，支持清除与保存后基线原子刷新。
2. **打开与保存热路径接线（`src/services/edService.ts` + `src/components/ed/Editor.tsx`）**：
   - **打开热路径**：`openDocument` 在 `isDocxEditable(relPath)` 且 `isDocxV2LoaderEnabled()` 时，保留 `openDocxForEdit` 获取权威 `baseline` / `styleReport` / `pageSetup` 的同时，通过既有 `mediaSrc` 读取原始 `.docx` 字节流 → `parseDocx` → `docxModelToPmJson` 缓存至 `v2SessionStore`（若离线测试环境无字节流或解析失败则自动无感回退 HTML 路径，零破坏）。
   - **保存热路径**：`Editor.tsx` 传入 `editor.getJSON()` 至 `saveDocxDocument`；`saveDocxSession` 在 v2 会话具备 `baseDocxBytes` 与 `pmJson` 且无冲突修订块时，优先执行 `patchDocxFromPmJson(baseBytes, pmJson, overrides) → saveOoxmlPackage(path, bytes, baseline, override)`，成功后刷新 `baseDocxBytes` 与 `baseline` 并清空已提交的 `overrides`；遇到 `WS_SAVE_CONFLICT` 直接上报冲突（绝不静默覆盖），遇到非冲突异常安全回退至 `saveDocxFromEdit`。
3. **UI 与排版层消费接线**：
   - **页眉/页脚直编持久化**（`src/components/ed/Editor.tsx`）：`HeaderFooterInlineBar` 提交时，除更新既有 `pageSetup` 外，同步将多段/对齐/域规格记录到 `v2SessionStore.recordHeaderFooterOverride`，随下次 v2 保存写回 `word/header1.xml` / `word/footer1.xml`。
   - **样式集一键联动**（`src/components/ed/EditorToolbar.tsx`）：将标题/正文快速样式套用与 `v2SessionStore.recordStyleOverride` + `applyStyleUpdateToEditor` 联动，提供「同步更新全文同样式」能力。
   - **CJK 度量兼容字体栈**（`src/documentLayout/fonts.ts`）：在 `resolveDocxFontStack` 中接入 `resolveMetricCompatibleFontStack`，统一预览与编辑态跨平台字体度量回落。

**不在本次范围内**：
- 不新增 Rust IPC 命令（完全复用既有 `doc.save_ooxml_package` 与 `prv.media_src`）。
- 不新增独立测试文件（遵守测试文件预算，单测合入既有 `src/services/edRuntime.test.ts` 与 `src/components/ed/extensions/EditorExtensions.test.ts`）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）、`DOC`（`DOC-CONVERT`）
- **关联规则**：`BR-DOC-DATA-002`、`BR-ED-DATA-001`、`BR-ED-DATA-003`、`BR-ED-VERIFY-001`

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/v2SessionStore.ts` | 新增 | `BDocx` v2 会话字节基线与待写回 `styleOverrides`/`headerFooterOverrides`/`noteOverrides` 缓存（含 `@GOV` 标注） |
| `src/docxEngine/index.ts` | 修改 | 导出 `v2SessionStore` 公共 API |
| `src/services/edService.ts` | 修改 | `openDocument` 并行加载 v2 字节基线、`saveDocxDocument`/`saveDocxSession` 接入 `patchDocxFromPmJson → saveOoxmlPackage` 热路径与冲突透传 |
| `src/components/ed/Editor.tsx` | 修改 | 保存时透传 `editor.getJSON()`；`HeaderFooterInlineBar` 提交同步记录 `headerFooterOverrides` |
| `src/components/ed/EditorToolbar.tsx` | 修改 | 接入 `applyStyleUpdateToEditor` + `recordStyleOverride` 全文样式联动按钮 |
| `src/documentLayout/fonts.ts` | 修改 | `resolveDocxFontStack` 接入 `resolveMetricCompatibleFontStack` |
| `src/services/edRuntime.test.ts` | 修改 | 新增 `saveDocxDocument` 走 `patchDocxFromPmJson → saveOoxmlPackage` 热路径、刷新基线与 `WS_SAVE_CONFLICT` 透传单测 |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增 `v2SessionStore` 生命周期与 `resolveDocxFontStack` 度量兼容字体回落单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P6-RUNTIME-HOTPATH-WIRING-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p6_runtime_hotpath_wiring` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/services/edRuntime.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts src/components/prv/PrvToolbar.test.tsx`
2. `npx tsc --noEmit`（验证 Phase 6 全部文件 0 错误）
3. `npm run test:plan -- --files src/docxEngine/v2SessionStore.ts src/services/edService.ts src/components/ed/Editor.tsx src/components/ed/EditorToolbar.tsx src/documentLayout/fonts.ts`
4. `npm run governance:generate` + `governance:audit`（确认 Phase 6 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/docxEngine/v2SessionStore.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: DATA`, code `ED-ED-EDIT-110`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **Status**: `VALIDATION`
- **Automated Tests**:
  - Vitest 5 suites (`edRuntime.test.ts` 56/56, `EditorExtensions.test.ts` 50/50, `EditorControls.test.tsx` 31/31, `PaginationSuite.test.ts` 75/75, `PrvToolbar.test.tsx` 24/24): **236/236 passed**.
  - `npx tsc --noEmit`: **0 errors** across all Phase 6 files (only pre-existing unrelated `src/components/ed/__green_probe.test.tsx` outside scope).
  - `npm run test:plan -- --files src/docxEngine/v2SessionStore.ts src/services/edService.ts src/components/ed/Editor.tsx src/components/ed/EditorToolbar.tsx src/documentLayout/fonts.ts`: **passed** (mapped to `AG, CORE, DE, DOC, ED`).
  - `npm run governance:generate`: **passed** (`526 @GOV` blocks, `1496` discovered test cases).
  - `npm run governance:audit`: **0 findings** across `checks`, `governance_findings`, `term_findings` for all Phase 6 files.
- **Manual / Real-Environment Verification**:
  - Real Tauri WKWebView `__TAURI_INTERNALS__` `prefetchDocxV2BaseSession` + ⌘S `doc.save_ooxml_package` end-to-end desktop launch and Microsoft Word opening: **not verified** in this automated session.
- **Unresolved Items**:
  - Footnote/Endnote interactive editor panel UI remains optional future UI work (`notesPatch.ts` + `v2SessionStore.recordDocxV2NoteOverride` are engine-ready).
  - Pre-existing workspace debt outside scope untouched.
