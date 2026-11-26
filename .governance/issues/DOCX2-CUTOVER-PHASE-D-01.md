# Issue Trace: DOCX2-CUTOVER-PHASE-D-01

- **Task ID**: `DOCX2-CUTOVER-PHASE-D-01`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Parent Plan**: `docs/01_modules/ED/docx/A-ED-X-R-05_结构化保存迁移路线.md` §7（Phase D）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类回复「继续d」授权进入 Phase D。
- **Created**: 2026-11-26

---

## 1. 用户可见症状

Phase A–C 完成后，前端 `edService.ts`、`Editor.tsx` 与 `v2FeatureFlag.ts` 仍残留旧 `v2Loader="0"` 回退开关、`prefetchDocxV2BaseSession` 冗余后台抓取、`openDocxForEdit` 旧 HTML 分支以及 S10 `projectionToDocJSON` / `buildBlockChangeSet` 死代码分支。

## 2. 入口点

- `src/docxEngine/v2FeatureFlag.ts::isDocxV2LoaderEnabled`
- `src/services/edService.ts::openDocument`、`restoreSessionSnapshots`、`saveDocxSession`
- `src/components/ed/Editor.tsx`（BDocx 装载与保存回调）

## 3. 相关规则

- `BR-DOC-DATA-002`（DOCX 2.0 唯一零 HTML 主链，退役旧 HTML/S10 路径）
- `BR-ED-DATA-003` / `BR-ED-DATA-006`（ED 会话真值与独立 `html_file` 分支保护）

## 4. 相关链路

`DOC-CONVERT` → `ED-EDIT` → `WS-SAVE`

## 5. 生产者块

- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246]` 位于 `src-tauri/src/doc/routes.rs::route_open_ooxml_package`
- `[BR-ED-DATA-001-RB-ED-ED-EDIT-104]` 位于 `src/docxEngine/docxToPmJson.ts::docxModelToPmJson`

## 6. 消费者块

- `[BR-ED-DATA-002-RB-ED-ED-EDIT-012]` 位于 `src/services/edService.ts`
- `src/components/ed/Editor.tsx`

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- `openDocument` 与 `restoreSessionSnapshots`（干净 BDocx）无条件走 `openOoxmlPackage` → `parseDocx` → `docxModelToPmJson`，不再有 `v2Loader="0"` 回退 HTML 路径。
- 工作区独立 `.html`/`.htm` 文件（`editFormat = "html_file"`）完全不经过上述代码路径，不受影响。
- 非编辑主链的 Rust 能力（`prv.export`、`ws.create_doc`、`@xxx.docx` 提取、`doc.create_draft`、`ooxml_validator`）保持不变；AG/DE 既有协议边界（`bdocx-agent-capabilities.json`、`ag/blocks.rs`、`de/routes.rs`）留作后续独立跨模块合同演进，不在本轮破坏既有 AG/DE 行为。

## 9. 运行时假设

- `isDocxV2LoaderEnabled()` 恒返回 `true`，`setDocxV2LoaderEnabled` 保留为空操作兼容导出。

## 10. 疑似不变量破坏

未发现不变量破坏风险。

## 11. 验证计划

1. `npx tsc --noEmit`
2. `npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/PaginationSuite.test.ts`
3. `cargo test --manifest-path src-tauri/Cargo.toml doc::routes --lib`
4. `npm run governance:generate`

---

## Scope Lock

- **allowed_files**：
  - `src/docxEngine/v2FeatureFlag.ts`
  - `src/services/edService.ts`
  - `src/components/ed/Editor.tsx`
  - `src/components/ed/extensions/EditorExtensions.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-D-01.md`
  - `.governance/active_scope.json`

---

## Task Runtime Report

- **Changed Files**:
  - `src/docxEngine/v2FeatureFlag.ts`
  - `src/services/edService.ts`
  - `src/components/ed/Editor.tsx`
  - `src/components/ed/extensions/EditorExtensions.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-D-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `npx tsc --noEmit`: **PASSED** (0 errors)
  - `npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/PaginationSuite.test.ts`: **PASSED** (5/5 files, 250/250 tests)
  - `npm run governance:generate`: **PASSED** (`@GOV 块: 537`, `测试用例: 1516`, `标注延期: 0`)
- **Unresolved / Noted Items**:
  - 真实桌面 WKWebView + Rust `ooxml_validator` 真机闭环验收尚未执行。
  - AG/DE 既有协议边界（`bdocx-agent-capabilities.json`、`ag/blocks.rs`、`de/routes.rs`）保留未破坏，后续如同步演进为纯 JSON 契约可另开专项。
