# Issue Trace: ED-XLSX-WP2-4B-4-CHART-SYNC-HANDLES-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`2fa33747`

## 1. 用户可见症状
1. 工作表滚动或缩放后，浮动图表仍钉在视口左上角的旧像素位，滚出可视区的数据行对应的图表不跟随，
   用户看到的图表与它引用的数据源区域「错位」（数据源彩框随 Canvas 正确移动，图表不动）。
2. 选中图表只有一个右下角缩放手柄，无法四边/四角独立改宽高，也无法拖左边/上边同时改位置。
3. 只读预览态点击图表完全不显示选中高亮（`selectedChartId` 被强制置空），用户无法确认图表的数据源。

## 2. 入口点
- `src/components/ed/sheet/overlays/FloatingChartLayer.tsx::FloatingChartLayer`（`left/top = chart.x/chart.y` 绝对定位 + `startWindowDrag`）
- `src/components/ed/SheetEditor.tsx::requestPaint`（WP-2.2 rAF 单次绘制，滚动不触发 React 重渲染）
- `src/components/ed/SheetEditor.tsx` 图表加载恢复（`setCharts(restoredCharts)`）与 `onUpdateChart` 落盘
- `src/sheet/model/LayoutIndex.ts::cellScreenRect / rangeScreenRect`（滚动 + 冻结 + 缩放的唯一换算真源）

## 3. 相关规则
`BR-ED-DATA-011`（选区/图表几何与交互语义）、`BR-DOC-DATA-004`（图表保真展示与数据源几何）。
无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（图表对象交互与落盘）、`DOC-CONVERT`（图表锚点写回，仅消费 chart.x/y，不改 Rust）。

## 5. 生产者块
- `BR-DOC-DATA-004-RB-ED-ED-EDIT-301` 位于 `src/components/ed/SheetEditor.tsx`（Canvas 宿主 / 会话快照 → 图表状态）
- 渲染数据源彩框：`src/sheet/renderer/GridCanvasRenderer.ts::paintQuadrant`（WP-2.4B-3 已交付，本单不改）

## 6. 消费者块
- `src/components/ed/sheet/overlays/FloatingChartLayer.tsx`（视口像素定位、拖拽/缩放交互）
- `src/components/ed/SheetEditor.tsx::paintCanvas`（`chartSourceRange` 彩框，随滚动同步）
- `src-tauri/src/doc/native_xlsx/charts.rs`（仅消费 `chart.x/y/width/height` 写 OOXML 锚点，本单不改）

## 7. 路径上的空规则块
`FloatingChartLayer.tsx` 现有几何/拖拽为纯展示辅助函数（`rules: []` UTIL），本单新增的坐标换算与
手柄尺寸约束同属 UTIL，不新增 `@GOV` ID。

## 8. boundary 假设（lifecycle_assumption / document_snapshot）
- `SheetEditor` 的图表状态来自 Rust 权威会话快照（`document_snapshot=session`），本单只改坐标解释，不改快照来源。
- 图表持久化仍走 `persistSheetLayout({ charts })` → `ed::xlsx_session_set_layout`，`lifecycle_assumption=session_draft`，
  松手才落盘、不直写磁盘的既有语义成立。
- 假设 `LayoutIndex.rowTop/colLeft` 为「含缩放的世界坐标」，与新增 chart.x/y 语义同一坐标系。

## 9. 运行时假设（caller_context / runtime_guard）
- `caller_context=SheetEditorCanvasViewport`：滚动容器与 Canvas 同原点（`inset:0` 视口），
  覆盖层坐标 = Canvas 坐标，左/上表头偏移由 `LayoutIndex.headerWidth/headerHeight` 提供。
- `runtime_guard=readOnly`：只读预览（`SheetEditor readOnly=true`）必须禁用拖拽/缩放手柄，
  仅保留选中高亮与数据源彩框；不产生写入、脏态或 journal。
- 滚动期不得 `setRenderTick`（WP-2.2 性能红线），图表位移必须在同一 rAF 内由命令式同步完成。

## 10. 疑似不变量破坏
- 不破坏「只读预览零写入」：所有新增交互在 `locked`（`readOnly || external`）下短路。
- 不破坏「拖拽中不落盘、松手落盘」：仍复用 `onUpdateChart(id, patch, commit)` 三态语义。
- 不改变 `chart.x/y` 的 Rust 消费口径（`x/88`、`y/24` 世界坐标），反而把前端口径校正为与世界坐标一致；
  旧工作簿首次加载按当前滚动位换算一次，视觉位置不跳变。

## 11. 任务目标与范围（WP-2.4B-4）
1. **图表随滚动同步位移**：`chart.x/y` 视为工作表世界坐标（与 `LayoutIndex.rowTop/colLeft` 同坐标系、含缩放），
   渲染时换算为视口像素（`header + world - scroll`，冻结象限不滚动），滚动 rAF 内命令式同步，
   不走 React 整树重渲染；拖拽结束把视口像素反算回世界坐标并落盘。
2. **8 向缩放手柄**：选中图表显示 8 个手柄（四角 + 四边），拖拽分别改 `width/height` 与位置
   （左/上类同时改 x/y 与尺寸），最小 240×160、最大 820×620，沿用「拖拽中不落盘、松手落盘」。
3. **保留数据源彩框**：`GridRenderState.chartSourceRange`（WP-2.4B-3）继续由 Canvas 画琥珀金虚线框，
   与图表在同一滚动帧内同步位移。
4. **只读预览边界**：`readOnly=true` 禁用拖拽与缩放手柄，仅保留选中高亮 + 彩框，零写入零脏态。
5. **向后兼容**：首次迁移按当前滚动位把旧视口像素换算为世界坐标一次（同一会话内幂等），
   缩放变化时按缩放比换算，保证 0.5×/1×/2× 下滚动无漂移。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/components/ed/sheet/overlays/FloatingChartLayer.tsx`、`src/components/ed/SheetEditor.tsx`、
`src/sheet/sheetCore.test.ts`、`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、
`scripts/test_governance.test.mjs`（ED 用例计数同步）。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src-tauri/**`、`src/sheet/renderer/GridCanvasRenderer.ts`（WP-2.4B-3 已收口）。

## 13. 验证计划
- `npx tsc --noEmit`（0 error）
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - 纯函数：世界↔视口换算、0.5×/1×/2× 滚动同步无漂移、冻结象限、8 向手柄边界与 min/max 约束
  - 交互：只读预览选中高亮且无手柄；可写态 8 手柄存在/拖拽提交一次
- `npm run test:governance`（ED 计数同步后 30/30）
- `npm run governance:audit`（0 findings）
- `npm run test:plan -- --files <changed_files>`（结果存档 Runtime Report）
- 链路日志：无新增日志序列要求（纯前端几何/交互），不更新 triage 条目。
