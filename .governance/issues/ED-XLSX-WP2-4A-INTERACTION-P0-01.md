# Issue Trace: ED-XLSX-WP2-4A-INTERACTION-P0-01

## 1. 用户可见症状
- 合并单元格内按方向键/Tab 光标卡死（选区不动），无法离开合并区；
- 右键点击行号/列标/单元格时，蓝色活动框与选区不跟随右键目标，后续菜单命令作用于旧选区；
- 从本应用复制到 DOCX/Word 时目标表格丢失字体/颜色/填充/对齐（`text/html` 只带纯文本），从 DOCX 贴回表格同样丢样式；
- 应用内复制公式后粘贴到其他位置，相对引用不随位移偏移（`=A1` 粘到下一行仍是 `=A1`）；
- 行高/列宽/超链接/数据验证下拉仍弹系统 `window.prompt()`，破坏桌面端观感且无法内联校验（Phase 2 硬门禁要求全仓零 `window.prompt()`）。

## 2. 入口点
- `src/components/ed/sheet/hooks/useSheetKeyboard.ts::handleGridKeyDown`（方向键/Tab）
- `src/components/ed/SheetEditor.tsx`：`SheetCanvasViewport.onContextMenu` 内联处理器
- `src/components/ed/sheet/hooks/useSheetClipboard.ts::handleCopy/handlePaste/handlePasteFromClipboard`
- `src/sheet/interaction/SheetInteractionUtils.ts::serializeSelectionToHtml/buildMatrixPastePatches`
- `SheetEditor.tsx` 5 处 `window.prompt`（行高 / 列宽 / 链接 URL / 链接文字 / 下拉选项）

## 3. 相关规则
- `BR-ED-DATA-011`（工作簿会话写入与选区语义）
- `BR-DOC-DATA-004`（OOXML 保真；粘贴到 DOCX 的 HTML 表示）
- 无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`；`PRV-VIEW` 经共享只读视口受影响（只读态禁用写入类交互，本单保持）。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-340` 位于 `src/components/ed/sheet/hooks/useSheetClipboard.ts`

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（选区/菜单/弹窗宿主）
- `src/components/ed/sheet/SheetCanvasViewport.tsx`（指针绑定）

## 7. 路径上的空规则块
新增 `SheetPromptDialog.tsx` 为纯展示组件（无规则块）；`SheetInteractionUtils` 内新增 HTML 样式序列化与公式位移为 UTIL（`rules: []`）。

## 8. 任务目标与范围（WP-2.4a 第一批）
1. **`window.prompt()` 全量清零**：新增内联 `SheetPromptDialog`（受控弹窗，Enter 提交 / Esc 取消 / 内联校验），替换行高、列宽、超链接（URL + 显示文字双字段）、数据验证下拉共 5 处系统 prompt。
2. **合并格导航死锁修复**：方向键 / Tab / Shift+Tab 从合并区内出发时，目标取合并区在该方向的外沿（下→`endRow+1`、上→`startRow-1`、右→`endCol+1`、左→`startCol-1`），Shift+方向扩选同源修正。
3. **右键先选中目标**：右键行号选整行、列标选整列、单元格在选区外时先选中该格（合并格取锚点），再弹出上下文菜单。
4. **剪贴板保真升级**：
   - `serializeSelectionToHtml` 输出带内联样式的 `<td style="…">`（字体/粗斜体/字色/填充/对齐/换行/边框），支持双向带样式互粘到 DOCX；
   - `buildMatrixPastePatches` 新增 `origin` 偏移：应用内复制后粘贴时，公式按 `(Δrow, Δcol)` 做相对引用位移（`$` 锁定不动，越界转 `#REF!`），并以源 TSV 一致性判定是否为应用内来源。
5. **明确延后**：`useSheetPointerMachine.ts` 指针状态机抽离与缩放态命中/浮层像素换算归入 **`WP-2.4a-2`**（需独立 Scope：涉及 800+ 行指针状态机搬迁与缩放命中回归矩阵，与本批的零散交互修复分开评审更安全）。

## 9. 允许修改与禁止触碰边界
- 允许范围：
  - `.governance/issues/ED-XLSX-WP2-4A-INTERACTION-P0-01.md`
  - `.governance/scopes/ED-XLSX-WP2-4A-INTERACTION-P0-01.json`
  - `.governance/active_scope.json`（仅 `parallel_scope_ids` 增删本单 ID）
  - `src/components/ed/SheetEditor.tsx`
  - `src/components/ed/sheet/SheetPromptDialog.tsx`（新增）
  - `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
  - `src/components/ed/sheet/hooks/useSheetClipboard.ts`
  - `src/sheet/interaction/SheetInteractionUtils.ts`
  - `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - `src/sheet/sheetCore.test.ts`
  - `scripts/test_governance.test.mjs`（仅 ED 前端测试计数）
- 禁止范围：不可变治理控制文档、其他并行 Scope 文件、`src-tauri/**` 后端（本单纯前端）、`src/sheet/renderer/**` 与 `NumFmtEngine`（WP-2.3 已收口）。

## 10. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- 新增断言：合并格方向键/Tab 脱离、右键先选中、`text/html` 带样式、公式粘贴相对偏移
- `npm run test:governance`（计数同步）与 `npm run governance:audit`（0 findings）
- `grep -rn "window.prompt" src/` 必须为空
