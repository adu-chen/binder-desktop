# Issue Trace: ED-XLSX-WP2-4A-2-POINTER-MACHINE-01

## 1. 用户可见症状
- 缩放（⌘+滚轮 / 工具栏 / 预览侧缩放）后视口左上角行列跳变，原本盯住的行列被挤走，需反复找回位置；
- `SheetEditor.tsx` 仍以 4800+ 行巨石承载指针交互，拖选/填充柄/行列拖拽的状态与渲染副作用混杂，回归定位成本高；
- 缩放态命中与覆盖层像素换算缺少自动化证据，后续 WP-2.4b（图表随滚、Point Mode）无可靠几何基线。

## 2. 入口点
- `src/components/ed/SheetEditor.tsx::applyZoom` / 外部受控缩放 `useEffect`
- 同文件 `handlePointerDown` / `handlePointerMove` / `handlePointerUp` / `handleGridContextMenu`（原 `dragRef` 状态机）
- `src/sheet/model/LayoutIndex.ts::hitCell / cellScreenRect / rowAtY / colAtX`（几何真源）

## 3. 相关规则
- `BR-ED-DATA-011`（选区与写入语义）
- `BR-DOC-DATA-004`（保真展示几何）
- 无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（指针/缩放）；`PRV-VIEW` 经共享只读视口复用同一指针状态机（只读态由 `readOnly` 守卫禁止写入拖拽）。

## 5. 生产者块
- `BR-ED-DATA-011-RB-ED-ED-EDIT-341` 位于 `src/components/ed/sheet/hooks/useSheetKeyboard.ts`
- 新增 `useSheetPointerMachine` 为 `BR-ED-DATA-011` 链路上的 RB 块（拖选/填充/行列拖拽状态机）

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx`（重绘、选区、编辑态、持久化）
- `src/components/ed/sheet/SheetCanvasViewport.tsx`（指针事件绑定）

## 7. 路径上的空规则块
`LayoutIndex` 为纯几何 UTIL（`rules: []`），本单只补回归断言，不改规则归属。

## 8. 任务目标与范围（WP-2.4a 第二批）
1. **抽离 `useSheetPointerMachine.ts`**：把 `handlePointerDown / handlePointerMove / handlePointerUp / handleGridContextMenu` 与 `dragRef`、`DragMode` 整体迁入独立 Hook，组件只消费四个入口回调；状态机语义逐行保持不变（仅移动，不改逻辑）。
2. **缩放锚定修复**：`applyZoom` 与外部受控缩放（PrvPanel）在缩放前记录左上角锚点行列，缩放后按新几何还原 `scrollTop/scrollLeft` 并同步 `scrollPosRef`（命中测试与覆盖层换算共同读取该 ref），消除缩放后视口跳变。
3. **缩放态几何回归**：补 `hitCell` / `cellScreenRect` / 锚点换算在 1.5× 与 0.5× 下的断言，锁住鼠标命中与浮动覆盖层像素换算的几何基线。

## 9. 允许修改与禁止触碰边界
- 允许范围：
  - `.governance/issues/ED-XLSX-WP2-4A-2-POINTER-MACHINE-01.md`
  - `.governance/scopes/ED-XLSX-WP2-4A-2-POINTER-MACHINE-01.json`
  - `.governance/active_scope.json`（仅 `parallel_scope_ids` 增删本单 ID）
  - `src/components/ed/sheet/hooks/useSheetPointerMachine.ts`（新增）
  - `src/components/ed/SheetEditor.tsx`
  - `src/sheet/sheetCore.test.ts`
  - `scripts/test_governance.test.mjs`（仅 ED 前端测试计数）
- 禁止范围：不可变治理控制文档、其他并行 Scope 文件、`src-tauri/**`（本单纯前端）、`src/sheet/renderer/**`、`NumFmtEngine`、`useSheetClipboard`（WP-2.4a-1 已收口）。

## 10. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`（指针交互回归必须保持 17/17）
- `npm run test:governance`（计数同步）与 `npm run governance:audit`（0 findings）
