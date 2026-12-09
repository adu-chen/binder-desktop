# Issue Trace: DOCX2-TOOLBAR-P2-01

- **Task ID**: `DOCX2-TOOLBAR-P2-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-vs-内化 OOXML 引擎-toolbar-audit.md` — P2 工具栏与审阅能力补齐
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类明确指令「继续p2」。
- **Created**: 2026-11-26

---

## 1. 任务范围清单（P2-1 ~ P2-4）

1. **P2-1 表格预设样式库 + 拆分单元格**（`ObjectPropertiesPanel.tsx` + `Editor.tsx`）：
   - 新增 5 套表格预设样式（默认网格 / 学术三线表 / 公文表格 / 商务斑马纹 / 极简灰斑马），一键写入 `borderStyle`、表头底纹、隔行底纹（`TableCellShading` `backgroundColor`）与 `repeatHeader`。
   - 表格属性面板与右键菜单新增「拆分单元格」（`splitCell()`）。
2. **P2-2 多级/自定义编号样式 + 图/表自动题注 + 页眉页脚模板库**（`EditorToolbar.tsx`）：
   - `开始 → 段落工具`：新增有序列表编号样式选择（`1,2,3` / `A,B,C` / `a,b,c` / `I,II,III` / `i,ii,iii`），直连 `OrderedList.type`。
   - `插入 → 题注`：自动扫描文档现有图/表编号并插入连续居中题注（`图 N：` / `表 N：`）。
   - `页面 → 页眉页脚模板`：4 套一键模板（公文标准 / 学术论文 / 商务报告 / 清空），同步写入 `pageSetup` 与 `v2SessionStore.headerFooterOverrides`。
3. **P2-3 中西文独立字体映射**（`EditorToolbar.tsx`）：
   - `开始 → 文字格式`：新增「中西文混排」预设下拉（公文仿宋+Times / 学术宋体+Times / 商务雅黑+Arial / 苹果PingFang+Helvetica），以西文优先+中文回退字体栈精准渲染。
4. **P2-4 审阅 → 批注侧边面板**（`src/components/ed/CommentsPanel.tsx` + `v2SessionStore.ts` + `EditorToolbar.tsx` + `Editor.tsx` + `styles.css`）：
   - 支持针对当前选区/段落新建批注、回复/编辑、标记已解决/重开、删除及点击定位锚点块，会话态由 `v2SessionStore` 统一管理。

---

## 2. `@GOV` 标注规划

- `src/components/ed/CommentsPanel.tsx`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-114`)

---

## 3. Task Runtime Report（ADP §6）

- **Changed Files**:
  - `src/components/ed/CommentsPanel.tsx` (new)
  - `src/docxEngine/v2SessionStore.ts`
  - `src/docxEngine/index.ts`
  - `src/components/ed/ObjectPropertiesPanel.tsx`
  - `src/components/ed/EditorToolbar.tsx`
  - `src/components/ed/Editor.tsx`
  - `src/styles.css`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-TOOLBAR-P2-01.md`
  - `.governance/active_scope.json`
- **Automated Validation**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts`: **4/4 files, 221/221 tests PASSED**.
  - `npx tsc --noEmit`: **0 errors**.
  - `npm run governance:generate`: **PASSED** (`@GOV 535`, `测试资产 133`, `测试用例 1506`).
- **System / Real-Window Validation**:
  - 待提交后执行单次真机脚本 `bash /tmp/run_full_binder_qa.sh` 验证批注面板、中西文混排、编号样式、题注与页眉模板。
