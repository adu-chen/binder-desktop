# Issue Trace: DOCX2-TOOLBAR-P0-P1-01

- **Task ID**: `DOCX2-TOOLBAR-P0-P1-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-vs-内化 OOXML 引擎-toolbar-audit.md` — P0 + P1 工具栏能力补齐（基于 内化 OOXML 引擎 全量拆解审计）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-25 人类审阅工具栏审计报告后明确指令「提交修复，后针对上述完整的审计报告按顺序修复，不但p0，然后继续审计」。
- **Created**: 2026-11-25

---

## 1. 任务范围清单（P0 + P1）

1. **P0-1 文档主题与一键排版**（`src/docxEngine/documentThemes.ts` + `EditorToolbar.tsx`）：4 套内置文档主题（中文公文/学术论文/商务报告/现代极简），一键级联更新全文样式并记录 `styleOverrides` 写回 `word/styles.xml`。
2. **P0-2 审阅 → 文档质检人工面板**（`src/components/ed/QualityCheckPanel.tsx` + `EditorToolbar.tsx` + `Editor.tsx`）：接入既有 `checkDocxQuality`（8 项规则），展示问题列表并支持点击定位到目标段落。
3. **P0-3 段落高级排版与首行缩进 2 字符**（`EditorToolbar.tsx`）：新增「首行2字」一键开关与「段控」弹窗（`keepNext` / `keepLines` / `pageBreakBefore`）。
4. **P0-4 Ribbon 左右滚动指示 + 专注写作模式**（`EditorToolbar.tsx` + `Editor.tsx` + `styles.css`）：Ribbon 溢出左右滚动箭头与「专注模式」一键沉浸写作。
5. **P1-1 表格工具增强 + 空白页 & 水平分隔线**（`ObjectPropertiesPanel.tsx` + `EditorToolbar.tsx`）：新增「均分列宽」、「单元格垂直对齐（`ooxmlVAlign`）」、「表头跨页重复（`ooxmlRepeatHeaderRows`）」及插入「空白页」「分隔线」。
6. **P1-2 脚注面板联动正文插入上标锚点 `[n]`**（`NotesEditorPanel.tsx` + `Editor.tsx`）。
7. **P1-3 水平标尺制表位前导符切换**（`HorizontalRuler.tsx`：`Shift+单击` 循环 `none → dot → hyphen → underscore`）。

---

## 2. `@GOV` 标注规划

- `src/docxEngine/documentThemes.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-112`)
- `src/components/ed/QualityCheckPanel.tsx`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-113`)

---

## 3. Task Runtime Report（ADP §6）

- **Changed Files**:
  - `src/docxEngine/documentThemes.ts` (new)
  - `src/docxEngine/index.ts`
  - `src/components/ed/QualityCheckPanel.tsx` (new)
  - `src/components/ed/HorizontalRuler.tsx`
  - `src/components/ed/NotesEditorPanel.tsx`
  - `src/components/ed/ObjectPropertiesPanel.tsx`
  - `src/components/ed/EditorToolbar.tsx`
  - `src/components/ed/Editor.tsx`
  - `src/styles.css`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-TOOLBAR-P0-P1-01.md`
  - `.governance/active_scope.json`
- **Automated Validation**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts`: **4/4 files, 218/218 tests PASSED**.
  - `npx tsc --noEmit`: **0 errors** across entire repository.
  - `npm run governance:generate`: **PASSED** (`@GOV 534`, `测试资产 133`, `测试用例 1501`, `unmapped_executable_sources: 0`, `unowned_tests: 0`).
  - `npm run governance:audit`: `test_governance` **0 findings / 0 warnings**; `DOCX2-TOOLBAR-P0-P1-01` 涉及文件 **0 findings**（仅存既有非 DOCX 域 AG/XLSX 历史遗留项）。
- **System / Real-Window Validation**:
  - 待提交后执行单次真机窗口实测脚本（`bash /tmp/run_full_binder_qa.sh`）并核验截图。
