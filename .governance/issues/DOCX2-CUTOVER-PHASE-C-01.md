# Issue Trace: DOCX2-CUTOVER-PHASE-C-01

- **Task ID**: `DOCX2-CUTOVER-PHASE-C-01`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Parent Plan**: `docs/01_modules/ED/docx/A-ED-X-R-05_结构化保存迁移路线.md` §7（Phase C）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类回复「继续」授权进入 Phase C。
- **Created**: 2026-11-26

---

## 1. 用户可见症状

DOCX 2.0 `patchDocxFromPmJson` 此前对新建图片（含函数图 PNG）、公式（OMML）、新建超链接、新建列表、新建受保护对象与新建高级块（`columnChart`、`shape`、`callout`、`coverPage`、`tocBlock`）主动抛出 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK`，导致保存时仍静默回退到旧 Rust HTML 写回通道（`doc.save_from_edit`）。

## 2. 入口点

- `src/docxEngine/pmToDocxPatch.ts::patchDocxFromPmJson`
- `src/services/edService.ts::saveDocxSession`

## 3. 相关规则

- `BR-DOC-DATA-002`（DOCX 2.0 全对象零 HTML 原生 OOXML 写回与 `ooxml_validator` 硬门禁）
- `BR-DOC-DATA-003`（`is_bdocx` 与基线冲突守卫）
- `BR-ED-DATA-003`（ED 富文本与对象模型往返保真，独立 `html_file` 业务分支零影响）

## 4. 相关链路

`ED-EDIT` → `DOC-CONVERT` → `WS-SAVE`

## 5. 生产者块

- `[BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105]` 位于 `src/docxEngine/pmToDocxPatch.ts::patchDocxFromPmJson`

## 6. 消费者块

- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245]` 位于 `src-tauri/src/doc/routes.rs::route_save_ooxml_package`
- `src/services/edService.ts::saveDocxSession`

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- 新建图片字节来源于 `data:image/*;base64,...`（含函数图 PNG）或受控 `fetch(asset://...)`；写入 `word/media/` 时同步更新 `[Content_Types].xml` 与 `word/_rels/document.xml.rels`，满足 `ooxml_validator` 无悬空 `rId` 与媒体存在性约束。
- 独立 `html_file`（`.html`/`.htm`）业务分支不经过 `pmToDocxPatch.ts` 与 `saveDocxSession`，完全不受影响。

## 9. 运行时假设

- 所有 `word/_rels/document.xml.rels` 新增关系均按现有最大 `rIdN` 递增分配唯一 `rId`，绝不与原包关系冲突。
- `<w:document>` 根节点按需补齐 `xmlns:r` / `xmlns:wp` / `xmlns:a` / `xmlns:pic` / `xmlns:m` / `xmlns:v`，确保所有新对象 XML 在 Word/WPS 与 `ooxml_validator` 下完全良构。

## 10. 疑似不变量破坏

未发现不变量破坏风险。

## 11. 验证计划

1. `npx tsc --noEmit`（0 errors）
2. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/services/edRuntime.test.ts src/services/docService.test.ts`（新增 8 类对象零 HTML 写回 + 重开往返测试，含函数图 `fnPlotSpec` 经 `wp:docPr/@descr` 无损往返恢复，验证不再抛出 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK`）
3. `npm run governance:generate`

---

## Scope Lock

- **allowed_files**：
  - `src/docxEngine/pmToDocxPatch.ts`
  - `src/services/edService.ts`
  - `src/components/ed/EditorControls.test.tsx`
  - `src/components/ed/extensions/EditorExtensions.test.ts`
  - `src/services/edRuntime.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-C-01.md`
  - `.governance/active_scope.json`

---

## Task Runtime Report

- **Changed Files**:
  - `src/docxEngine/pmToDocxPatch.ts`
  - `src/services/edService.ts`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-C-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `npx tsc --noEmit`: **PASSED** (0 errors)
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts src/services/docService.test.ts`: **PASSED** (5/5 files, 250/250 tests, incl. all 8 native OOXML writers + function plot `fnPlotSpec` zero-HTML roundtrip)
  - `git grep DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK src/`: **0 matches**
  - `npm run governance:generate`: **PASSED**
- **Unresolved / Next Phase Items**:
  - 真实桌面 WKWebView + Rust `ooxml_validator` 真机闭环验收尚未执行。
  - Phase D 待退役 BDocx 旧编辑通道引用与 AG/DE HTML 契约收口。
