# Issue Trace: ED-XLSX-WP2-1-UNIFIED-PREVIEW-KEEPALIVE-01

## 1. 任务目标与范围
执行《Binder XLSX 全栈架构、业务逻辑与功能升级总体方案 v1.1》Phase 2 **`WP-2.1`**（单引擎只读预览统一、原地无闪升格与切 Tab 保活）：
1. **抽离共享 `<SheetCanvasViewport />` 并为 `SheetEditor` 补齐 `readOnly` 与 `visible` 模式**：
   - 新增 `src/components/ed/sheet/SheetCanvasViewport.tsx`，承载 High-DPI Canvas 2D 网格、虚拟滚动容器与覆盖层插槽；
   - `SheetEditor` 支持 `readOnly?: boolean`（调用 `openXlsxSession(..., readOnly=true)`，不进入 `v2SessionStore` 脏态，隐藏 Ribbon/Diff/InlineEditor/写入菜单，仅允许选区/导航/滚动/切表/缩放/复制）、`externalZoom` / `onZoomChange` / `onStatusChange` / `reloadKey` 及 `visible?: boolean`；
   - `SheetTabBar` 支持 `readOnly?: boolean`（隐藏 `+` 新增表、双击重命名与右键管理菜单，保留切表/选区聚合统计/缩放）；
   - `useSheetKeyboard` 与 `useSheetViewport` 严格遵守 `visible` 与 `readOnly` 边界（隐藏 Tab 不拦截全局快捷键、不覆写侧栏 `sheetNavStore`；只读态不触发保存/撤销/重做/加粗/清格/编辑）。
2. **`PrvPanel` 对 `.xlsx` 原件切至统一 Canvas 引擎并修复常驻加载态**：
   - `.xlsx` 原件由 `<SheetEditor path={path} readOnly ... />` 渲染，实现只读预览与编辑态像素级视觉一致；
   - 同步 `onStatusChange` 修复 `PrvPanel` 表格模式常驻 `status="loading"` 缺陷；
   - `.csv` / `.tsv` / `.xls` / `.xlsm` / `.xlsb` 继续走 `TablePreview` 不受回归影响。
3. **原地升格视图态无缝交接 + `Workbench` 表格 Tab 切页保活**：
   - `sheetNavStore` 新增 `recordSheetViewState` / `handoffSheetViewState` / `consumeSheetViewHandoff`，在 `openNativeXlsxDraft` 派生编辑草稿前交接 `{ sheetId, scrollLeft, scrollTop, zoom, activeRow, activeCol }`，编辑态打开后自动还原工作表、滚动位、缩放与焦点格；
   - `Workbench.tsx` 对所有已打开的 `sheet` Tab 采用 `display: contents / none` 隐藏保活（与富文本 `<Editor />` 一致），切换 Tab 不卸载 Canvas/Tile 缓存，关闭 Tab 正常释放。

## 2. 涉及模块与静态规则
- 模块：`ED`、`PRV`、`SYS`
- 规则：`BR-ED-DATA-011`、`BR-DOC-DATA-004`、`BR-PRV-DATA-001`、`BR-SYS-DATA-012`
- 链路：`ED-EDIT`、`PRV-VIEW`

## 3. 允许修改与禁止触碰边界
- 允许范围：
  - `src/components/ed/sheet/SheetCanvasViewport.tsx`（新增）
  - `src/components/ed/SheetEditor.tsx`
  - `src/components/ed/sheet/SheetTabBar.tsx`
  - `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
  - `src/components/ed/sheet/hooks/useSheetViewport.ts`
  - `src/store/sheetNavStore.ts`
  - `src/services/edDraft.ts`
  - `src/components/prv/PrvPanel.tsx`
  - `src/shell/Workbench.tsx`
  - `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - `src/components/prv/PrvToolbar.test.tsx`
- 禁止范围：不可变治理控制文档（`ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / `governance.config.json` / `APC` / `ADUS`）及 Rust 后端代码。

## 4. 验证计划
- `npx vitest run src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx src/components/prv/PrvToolbar.test.tsx src/components/ed/EditorControls.test.tsx`
- `npx tsc --noEmit`
- `npm run test:governance`
- `npm run governance:audit`
