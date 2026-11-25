# Issue Trace: DOCX2-P4A-STYLES-TABS-CJK-01

- **Task ID**: `DOCX2-P4A-STYLES-TABS-CJK-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 4a（样式表联动读写 + 标尺交互式制表位 + 度量兼容字体与 CJK 标点挤压）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

按 **DOCX 2.0（路线 B）** Phase 4 规划，落地首批专业文档排版核心能力：

1. **样式表联动引擎（`src/docxEngine/styleRegistry.ts` + `pmToDocxPatch.ts`）**：
   - 定义标准文档样式集合（`Normal` / `Heading1..4` / `Title` / `Subtitle` / `Quote`）的字体、字号、颜色、加粗、行距、段前段后属性模型。
   - `applyStyleUpdateToEditor(editor, styleId, patch)`：修改某一文档样式定义时，实时联动更新编辑器内所有继承该 `ooxmlStyleId`（或对应 `heading` level）的段落节点属性与文本样式，彻底告别逐段手刷。
   - `patchStylesXml(stylesXml, styleId, patch)`：精确更新 `word/styles.xml` 中目标 `<w:style w:styleId="...">` 的 `<w:pPr>` / `<w:rPr>`，原样保留其余未修改样式；在 `pmToDocxPatch.ts` 中接入 `options.styleOverrides`，实现样式表修改持久化到 `.docx`。
2. **标尺交互式制表位（`src/components/ed/HorizontalRuler.tsx` + `src/docxEngine/pmToDocxPatch.ts`）**：
   - 在 `HorizontalRuler.tsx` 刻度条空白区点击即可添加制表位（4px 网格吸附，换算为 twips 写入当前段落 `ooxmlTabs`），点击已有制表位标记循环切换对齐方式（`left` → `center` → `right` → `decimal`），双击删除制表位。
   - 在 `pmToDocxPatch.ts` 的 `buildParagraphPPr` 中将 `ooxmlTabs` 精确写回 `<w:tabs><w:tab w:val="..." w:pos="..."/></w:tabs>`。
3. **度量兼容字体映射与 CJK 标点挤压（`src/documentLayout/cjkTypography.ts`）**：
   - `resolveMetricCompatibleFontStack(fontName)`：为 Word 高频中英文字体（`Calibri` / `Cambria` / `Times New Roman` / `Arial` / `SimSun` / `SimHei` / `DengXian` / `FangSong` / `KaiTi` / `Microsoft YaHei`）提供确定性的跨平台度量兼容字体回落栈，减少无商业字体环境下的折行与换页漂移。
   - `findCjkPunctuationCompressions(text)`：识别相邻中文全角标点挤压对（如 `），`、`》、`、`”。`、`（“`），输出精确字符偏移与压缩比例（`0.5` em），供分页与排版层使用。

**不在本次范围内（留待 Phase 4b / Phase 5）**：
- 富内容页眉/页脚多段子编辑器与脚注/尾注直编（Phase 4b）。
- `BDocxCapabilityManifest 2.0.0` Agent 能力开放与旧 HTML 编辑路径退役（Phase 5）。
- 不新增独立测试文件（遵守测试文件预算，单测合入既有 `EditorControls.test.tsx` 与 `EditorExtensions.test.ts`）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **关联规则**：`BR-DOC-DATA-002`（OOXML `styles.xml` / `<w:tabs>` 合法写回）、`BR-ED-DATA-003`（编辑区受控格式与排版计算）

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/styleRegistry.ts` | 新增 | 样式表联动引擎（`applyStyleUpdateToEditor` + `patchStylesXml`，含 `@GOV` 标注） |
| `src/documentLayout/cjkTypography.ts` | 新增 | 度量兼容字体映射与 CJK 标点挤压纯逻辑（含 `@GOV` 标注） |
| `src/docxEngine/pmToDocxPatch.ts` | 修改 | 写入 `<w:tabs>` 并支持 `options.styleOverrides` 更新 `word/styles.xml` |
| `src/docxEngine/index.ts` | 修改 | 导出 `styleRegistry` 公共 API |
| `src/components/ed/HorizontalRuler.tsx` | 修改 | 支持点击添加/切换/双击删除段落制表位（读写 `ooxmlTabs`） |
| `src/styles.css` | 修改 | 标尺制表位标记 `.ed-ruler-tab-stop` 样式 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 新增标尺制表位交互与 `cjkTypography` 单测 |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增样式表全文档联动与 `styles.xml`/`<w:tabs>` 写回往返单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P4A-STYLES-TABS-CJK-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p4a_styles_tabs_cjk` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts`
2. `npx tsc --noEmit`（验证 Phase 4a 全部文件 0 错误）
3. `npm run test:plan -- --files src/docxEngine/styleRegistry.ts src/documentLayout/cjkTypography.ts src/docxEngine/pmToDocxPatch.ts src/components/ed/HorizontalRuler.tsx`
4. `npm run governance:generate` + `governance:audit`（确认 Phase 4a 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/docxEngine/styleRegistry.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-106`)
- `src/documentLayout/cjkTypography.ts`：`BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-107`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **Status**: `VALIDATION`
- **Automated Tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts`: **150/150 passed** (3 files: `PaginationSuite.test.ts` 75/75, `EditorExtensions.test.ts` 45/45, `EditorControls.test.tsx` 30/30).
  - `npx tsc --noEmit`: **0 errors** across all Phase 4a files (only pre-existing unrelated `src/components/ed/__green_probe.test.tsx` outside scope).
  - `npm run test:plan -- --files src/docxEngine/styleRegistry.ts src/documentLayout/cjkTypography.ts src/docxEngine/pmToDocxPatch.ts src/components/ed/HorizontalRuler.tsx`: **passed** (mapped to `DOC, ED`).
  - `npm run governance:generate`: **passed** (`523 @GOV` blocks, `1489` discovered test cases).
  - `npm run governance:audit`: **0 findings** across `checks`, `governance_findings`, `term_findings` for all Phase 4a files.
- **Manual / Real-Environment Verification**:
  - Real WKWebView pointer interaction on `HorizontalRuler` tab stops and Microsoft Word visual inspection of patched `word/styles.xml` / `<w:tabs>`: **not verified** in this automated session.
- **Unresolved Items**:
  - Pre-existing workspace debt outside scope (`__green_probe.test.tsx`, unrelated `AG` audit items) untouched.
