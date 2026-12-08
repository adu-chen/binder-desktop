# Issue Trace: ED-XLSX-WP3-4B-VISUAL-EXPORT-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`3c64822b`

## 1. 用户可见症状
1. 表格里的图表无法导出为图片，用户想放进 DOCX/PPT 时只能截图（分辨率与背景不可控）。
2. 选中区域无法导出为图片，长表格贴到文档里只能复制 CSV/文本，丢失表头底色、加粗与合并区。
3. WP-3.4「跨格式资产复用」缺少从 XLSX 到 DOCX 的视觉资产出口。

## 2. 入口点
- 新增 `src/sheet/export/SheetVisualExport.ts`（选区 SVG 构建 / SVG DOM 序列化 / 下载）
- `src/components/ed/sheet/overlays/FloatingChartLayer.tsx`（图表卡 PNG/SVG 导出按钮）
- `src/components/ed/sheet/overlays/GridContextMenu.tsx`（「导出选区为图片」）
- `src/components/ed/SheetEditor.tsx`（导出编排、复用 `renderVisualAssetToDataUrl` 栅格化）

## 3. 相关规则
`BR-ED-DATA-011`（会话/选区数据）、`BR-DE-DATA-004`（视觉资产/呈现）。
无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（选区/图表数据）→ 前端 SVG 序列化 → `edVisualRender` 受控栅格化 → 浏览器下载（PNG/SVG）。
不写工作区文件、不改 DOCX。

## 5. 生产者块
- 新增纯函数 `buildRangeSvg` / `escapeXmlText` / `serializeSvgElement`
- 复用既有 `renderVisualAssetToDataUrl`（SVG 安全清洗 + @2x 栅格化 + 无 Canvas 回退）

## 6. 消费者块
- 图表卡 PNG/SVG 按钮、网格右键「导出选区为图片」、SheetEditor 导出编排

## 7. 路径上的空规则块
前端呈现/导出层，不新增 Rust @GOV 块；纯函数以 `// covers: BR-ED-DATA-011` 测试覆盖。

## 8. boundary 假设
- 选区导出为**矢量 SVG**：值/公式展示文本、底色、加粗/斜体、合并区、网格线；
  不覆盖条件格式/数据条/图片/图表，避免伪装完整还原。
- 图表导出取自画布上已渲染的 SVG 节点（与屏显同源），经 `sanitizeSvgMarkup` 清洗后
  栅格化为 @2x PNG；只读/原生图表拒绝导出（避免导出占位符）。
- 下载走浏览器锚点（与 CSV 导出一致），不写工作区；DOCX 嵌入由用户/AI 后续引用文件完成。

## 9. 运行时假设
- `renderVisualAssetToDataUrl` 在无 Canvas 环境回退 SVG data URL；此时导出改为下载 SVG 并提示。
- 选区尺寸经 `maxWidth/maxHeight` 等比缩放（默认 2400px），避免超大 SVG。
- 列宽/行高取 `LayoutIndex.getRaw*`（未缩放像素），与 100% 屏显一致。

## 10. 疑似不变量破坏
- 不改变网格/图表渲染与编辑行为；仅新增导出入口。
- 不写盘、不推进会话 revision。
- 图表导出失败（未渲染/只读）给出错误提示，不静默或导出占位图。

## 11. 任务目标与范围（WP-3.4b）
1. `SheetVisualExport` 纯函数：选区→SVG、DOM→字符串、data URL、下载。
2. 图表卡 PNG/SVG 按钮；网格右键「导出选区为图片」。
3. SheetEditor 复用视觉渲染器完成 PNG 栅格化与失败回退。
4. 测试：builder 3 例（转义/合并/缩放）+ 交互 1 例（右键导出触发下载、图表按钮存在）。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`src/sheet/export/SheetVisualExport.ts`、`src/components/ed/sheet/overlays/FloatingChartLayer.tsx`、
`src/components/ed/sheet/overlays/GridContextMenu.tsx`、`src/components/ed/SheetEditor.tsx`、
`src/sheet/sheetCore.test.ts`、`src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`、
`scripts/test_governance.test.mjs`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/components/de/**`、新增前端测试文件（预算 30 个已满）。

## 13. 验证计划
- `npx vitest run src/sheet/sheetCore.test.ts src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `npx tsc --noEmit`
- `npm run test:governance`（ED 计数 648→652）与 `npm run governance:audit`
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
