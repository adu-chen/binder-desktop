# Issue Trace: DOCX2-QA-FIX-01

- **Task ID**: `DOCX2-QA-FIX-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-vs-内化 OOXML 引擎-real-qa-ledger.md` — 真实窗口实测缺陷集中修复（P1 + P2）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-25 人类审阅实测缺陷清单后明确指令「进行修复。修复完成后继续真机验证」。
- **Created**: 2026-11-25

---

## 1. 修复范围清单（对应实测缺陷编号）

| 缺陷编号 | 文件 | 修复内容 |
|---|---|---|
| `DEF-ED-01` | `src/components/shell/TabStrip.tsx` | 按文件扩展名显示真实标签图标（`DOC` / `M↓` / `<>` / `TXT` / `◳`），消除 `.docx` 误显 `M↓` |
| `DEF-ED-03` | `src/styles.css` | `.ed-rb-scroll` 增加 `padding-right: 38px` 与细滚动条，防止 `.ed-rb-pin` 遮挡右侧按钮并明确可横向滚动 |
| `DEF-ED-04` | `src/styles.css` | `.ed-dark-page` 补充 `.ed-cover-page` / `.ed-cover-page-paper` 深色反色规则 |
| `DEF-ED-05` | `src/components/ed/OutlinePanel.tsx` | `jumpToPagePos(pos, pageNumber)` 结合 `.rm-page-gap` 滚动与光标定位，确保点击任意页面缩略图卡片精准跳转 |
| `DEF-ED-06` | `src/styles.css` | `.ed-paper-ruler` 改为 `position: sticky; top: 0; z-index: 12`，多页滚动时标尺始终吸顶可用 |
| `DEF-ED-08` | `src/components/ed/ObjectFloatingToolbar.tsx`、`ImageMoveControls.tsx`、`Editor.tsx` | 图片选中时由 `ImageMoveControls` 统一承载（含新增「属性」按钮直达 `ObjectPropertiesPanel`），`ObjectFloatingToolbar` 跳过 `image` 彻底消除双浮动条重叠 |
| `DEF-ED-09` | `src/components/ed/TableMoveControls.tsx`、`Editor.tsx` | `TableMoveControls` 新增「属性」按钮直达 `ObjectPropertiesPanel`（边框预设与逐列数值列宽） |
| `DEF-PRV-03` | `src/styles.css` | 预览画布外层 `align-items: flex-start` + 纸张 `margin-inline: auto`，修复 `110%+` 高倍缩放左侧裁切 |

---

## 2. 验证计划

1. Vitest 定向回归：`EditorControls.test.tsx`、`EditorExtensions.test.ts`、`PrvToolbar.test.tsx`、`ShellComponents.test.tsx`。
2. `npx tsc --noEmit`（全仓 0 错误）。
3. `npm run governance:audit`（修复文件 0 findings）。
4. **一次性脚本驱动真实 Tauri 窗口多轮业务操作验证**（每个工具栏核心工具、打字、格式、样式、标尺缩进/制表位、图片/表格属性面板、页眉页脚、脚注面板、页面缩略图跳转、保存重开，全程零重复授权弹窗）。
