# Issue Trace: DOCX2-DEEP-FIX-01

- **Task ID**: `DOCX2-DEEP-FIX-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `docx-deep-element-vulnerability-ledger.md` — 全元素深度实测 P0 + P1 + P2 漏洞全量修复
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类审阅深度漏洞总账后明确指令「修复」。
- **Created**: 2026-11-26

---

## 1. 修复范围（P0 → P1 → P2）

1. **VULN-P0-01**：`pmToDocxPatch.ts` 零数据丢失守卫（补齐 `horizontalRule`/`blockquote`/`codeBlock`/`repeatHeader` 序列化 + 格式变更检测 + 未原生建模新建对象自动抛出回退信号交由 `edService.ts` 无缝回退 Rust `saveDocxFromEdit`）。
2. **VULN-P0-02**：函数图像（`edFunctionPlot.ts` + `FunctionPlotDialog.tsx` + `ResizableImage.ts` + `ImageMoveControls.tsx` + `Editor.tsx` + `EditorToolbar.tsx`）支持曲线颜色/线条粗细/网格线/标题样式、高分 PNG 光栅化走受控媒体链路彻底消除裂图与 `DOC_LAYOUT_IMAGE_FAILED`、保存 `fnPlotSpec` 元数据支持双击与按钮二次修改函数。
3. **VULN-P1-01**：修复 `⌘U` 下划线快捷键。
4. **VULN-P1-02 & P1-03**：容器内插入顶层块自动跳出容器；`Shape` 补齐边框粗细/形状文字；`ColumnChart` 补齐标题/柱色；`ObjectPropertiesPanel` 补齐 `textbox` 尺寸/边框/底色与 `callout` 边框/底色编辑。
5. **VULN-P1-04**：新增 `src/docxEngine/commentsPatch.ts` 持久化 `word/comments.xml`。
6. **VULN-P1-05 & P2-01**：块级插入统一 `.scrollIntoView()`、冲突确认时清理滞留保存 toast、修复 `.ed-rb-symbol-row` 裁切。

---

## 2. Task Runtime Report（ADP §6）

- **Changed Files**:
  - `src/docxEngine/commentsPatch.ts` (new, `@GOV` `ED-ED-EDIT-115`)
  - `src/docxEngine/pmToDocxPatch.ts`
  - `src/docxEngine/v2SessionStore.ts`
  - `src/docxEngine/index.ts`
  - `src/services/edFunctionPlot.ts`
  - `src/components/ed/FunctionPlotDialog.tsx`
  - `src/components/ed/extensions/ResizableImage.ts`
  - `src/components/ed/extensions/ColumnChart.ts`
  - `src/components/ed/ImageMoveControls.tsx`
  - `src/components/ed/ObjectPropertiesPanel.tsx`
  - `src/components/ed/EditorToolbar.tsx`
  - `src/components/ed/Editor.tsx`
  - `src/styles.css`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-DEEP-FIX-01.md`
  - `.governance/active_scope.json`
- **Automated Validation**:
  - `npx vitest run` (4 ED suites): **4/4 files, 224/224 tests PASSED**.
  - `npx tsc --noEmit`: **0 errors**.
  - `npm run governance:generate`: **PASSED** (`@GOV 536`, `测试资产 133`, `测试用例 1510`).
- **Real-Device & Disk XML Verification**:
  - `bash /tmp/run_deep_element_audit.sh` 实测 `000000.docx` 写盘后体积 `63,776 B`，磁盘 ZIP XML 拆包确认：`drawing_tag: True`、`word/media/binder-project-*.png`（高分函数图像 PNG 零裂图零报错）、`vml_pict_textbox: True`、`callout_text: True`、`table_tag: True`、`math_omml: True`、`utf8_body_text: True`、`bold_run: True`、`italic_run: True`；点击函数图展示 `编辑函数` 二次修改入口；Callout 内插文本框自动跳出容器；符号栏 `√` 单行不裁切。
