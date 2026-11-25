# Issue Trace: DOCX2-P4B-HEADER-FOOTER-NOTES-01

- **Task ID**: `DOCX2-P4B-HEADER-FOOTER-NOTES-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 4b（富内容页眉/页脚多段编辑 + 脚注/尾注直编与 OOXML 回写）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

按 **DOCX 2.0（路线 B）** Phase 4b 规划，补齐专业长文档的页眉/页脚富内容多段与脚注/尾注 OOXML 双向回写闭环：

1. **富内容页眉/页脚 OOXML 补丁引擎（`src/docxEngine/headerFooterPatch.ts`）**：
   - 定义 `HeaderFooterParagraphSpec`（支持多段文本、对齐 `left/center/right`、加粗/斜体与内嵌 OOXML 简单域 `PAGE` / `NUMPAGES` / `DATE`）。
   - `patchHeaderFooterXml(baseXml, paragraphs)`：保留原 `<w:hdr>` / `<w:ftr>` 根声明及命名空间，生成符合 ECMA-376 规范的多段 `<w:p>` 与 `<w:fldSimple w:instr="PAGE"/>` 域。
2. **脚注/尾注 OOXML 双向回写引擎（`src/docxEngine/notesPatch.ts`）**：
   - 复用 `src/docxEngine/notes.ts` 的 `NOTE_PART_PATH` / `NOTE_REL_TYPE` / `NOTE_CONTENT_TYPE` / `nextNoteId`。
   - `buildEmptyNotesXml(kind)` / `upsertNoteInXml(baseXml, kind, note)` / `deleteNoteInXml(baseXml, kind, id)`：严格保留 `w:type="separator"` / `w:type="continuationSeparator"` 等结构条目，精确更新或新增带 `<w:footnoteRef/>` / `<w:endnoteRef/>` 自引用标记的脚注/尾注。
3. **接入 `patchDocxFromPmJson`（`src/docxEngine/pmToDocxPatch.ts` + `src/docxEngine/index.ts`）**：
   - 扩展 `PatchDocxOptions`：`headerFooterOverrides`（按部件路径如 `word/header1.xml` 写回）与 `noteOverrides`（按 `footnote` / `endnote` 增删改条目；若原包缺失 `word/footnotes.xml` / `word/endnotes.xml`，自动补齐部件、`[Content_Types].xml` Override 与 `word/_rels/document.xml.rels` Relationship）。
4. **页眉/页脚内联条升级（`src/components/ed/HeaderFooterInlineBar.tsx` + `src/styles.css`）**：
   - 保持既有 `HeaderFooterInlineBarProps` 向后兼容；
   - 新增对齐切换（左/中/右）与快捷插入域按钮（`{PAGE}` / `{NUMPAGES}` / `{DATE}`）及多行输入支持，提交时一并回传 `align` 与多段解析结果。

**不在本次范围内（留待 Phase 5）**：
- `BDocxCapabilityManifest 2.0.0` Agent 能力开放、默认启用 `BDOCX_V2_ENGINE` 与旧 HTML 路径退役（Phase 5）。
- 不新增独立测试文件（遵守测试文件预算，单测合入既有 `EditorControls.test.tsx` 与 `EditorExtensions.test.ts`）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **关联规则**：`BR-DOC-DATA-002`（OOXML 页眉/页脚与脚注/尾注部件合法写回）、`BR-ED-DATA-003`（编辑区受控格式与页眉/页脚直编）

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/headerFooterPatch.ts` | 新增 | 页眉/页脚多段与内置域 OOXML 生成/补丁（含 `@GOV` 标注） |
| `src/docxEngine/notesPatch.ts` | 新增 | 脚注/尾注 OOXML 增删改与部件初始化（含 `@GOV` 标注） |
| `src/docxEngine/pmToDocxPatch.ts` | 修改 | `PatchDocxOptions` 接入 `headerFooterOverrides` 与 `noteOverrides` 写回及包关系自动补齐 |
| `src/docxEngine/index.ts` | 修改 | 导出 `headerFooterPatch` 与 `notesPatch` 公共 API |
| `src/components/ed/HeaderFooterInlineBar.tsx` | 修改 | 支持对齐切换与快捷插入 `{PAGE}` / `{NUMPAGES}` / `{DATE}` 域及多段编辑 |
| `src/styles.css` | 修改 | 页眉/页脚快捷域与对齐按钮样式 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 新增 `HeaderFooterInlineBar` 域插入与对齐切换单测 |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增 `patchHeaderFooterXml`、`upsertNoteInXml` / `deleteNoteInXml` 与 `patchDocxFromPmJson` 端到端往返单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P4B-HEADER-FOOTER-NOTES-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p4b_header_footer_notes` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`
2. `npx tsc --noEmit`（验证 Phase 4b 全部文件 0 错误）
3. `npm run test:plan -- --files src/docxEngine/headerFooterPatch.ts src/docxEngine/notesPatch.ts src/docxEngine/pmToDocxPatch.ts src/components/ed/HeaderFooterInlineBar.tsx`
4. `npm run governance:generate` + `governance:audit`（确认 Phase 4b 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/docxEngine/headerFooterPatch.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-108`)
- `src/docxEngine/notesPatch.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-109`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **Status**: `VALIDATION`
- **Automated Tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`: **78/78 passed** (`EditorExtensions.test.ts` 47/47, `EditorControls.test.tsx` 31/31).
  - `npx tsc --noEmit`: **0 errors** across all Phase 4b files (only pre-existing unrelated `src/components/ed/__green_probe.test.tsx` outside scope).
  - `npm run test:plan -- --files src/docxEngine/headerFooterPatch.ts src/docxEngine/notesPatch.ts src/docxEngine/pmToDocxPatch.ts src/components/ed/HeaderFooterInlineBar.tsx`: **passed** (mapped to `DOC, ED`).
  - `npm run governance:generate`: **passed** (`525 @GOV` blocks, `1492` discovered test cases).
  - `npm run governance:audit`: **0 findings** across `checks`, `governance_findings`, `term_findings` for all Phase 4b files.
- **Manual / Real-Environment Verification**:
  - Real WKWebView `HeaderFooterInlineBar` visual layout and Microsoft Word opening of generated `word/header1.xml` + `word/footnotes.xml` (`[Content_Types].xml` & `word/_rels/document.xml.rels`): **not verified** in this automated session.
- **Unresolved Items**:
  - Pre-existing workspace debt outside scope untouched.
