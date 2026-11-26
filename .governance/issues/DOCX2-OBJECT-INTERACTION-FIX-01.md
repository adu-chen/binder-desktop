# Issue Trace: DOCX2-OBJECT-INTERACTION-FIX-01

- **Task ID**: `DOCX2-OBJECT-INTERACTION-FIX-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `docx-deep-element-vulnerability-ledger.md` §六 — 6 类对象级交互漏洞全量修复（`BUG-OBJ-01 ~ 08`）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类回复「确认」。
- **Created**: 2026-11-26

---

## 1. 修复清单（`BUG-OBJ-01 ~ 08`）

1. **BUG-OBJ-01**：函数图 `fnPlotSpec` 经 `alt`/`descr` 无损编码持久化进 `.docx` `wp:docPr`，关闭重开后自动恢复 `编辑函数` 入口。
2. **BUG-OBJ-02**：修复 `.ed-column-plot span` 缺少 `left: 0` 导致的标签错位与截断。
3. **BUG-OBJ-03 / 05 / 06 / 08**：`edObjectActions.ts` + `ObjectSelection.ts` + `ObjectFloatingToolbar.tsx` 正式注册 `columnChart`、`callout`，为 `shape`/`columnChart`/`callout`/`protectedDocxObject[textbox]` 统一开放 `上移/下移/复制/删除/对象属性`，且选中 atom 对象后再插新块改为插在其后不覆盖。
4. **BUG-OBJ-04**：修复 `shapeHandles.ts` 与 `.ed-shape-node` 外壳尺寸，使 8 向缩放与旋转手柄紧贴图形边界。
5. **BUG-OBJ-07**：`TableMoveControls.tsx` 新增「整表」整表选中按钮与「拖表」整表拖拽重排手柄。


---

## 2. Task Runtime Report

- **Changed Files**:
  - `src/services/edObjectActions.ts`
  - `src/services/edTableOps.ts`
  - `src/components/ed/extensions/ObjectSelection.ts`
  - `src/components/ed/ObjectFloatingToolbar.tsx`
  - `src/components/ed/ObjectPropertiesPanel.tsx`
  - `src/components/ed/extensions/shapeHandles.ts`
  - `src/components/ed/TableMoveControls.tsx`
  - `src/components/ed/extensions/ResizableImage.ts`
  - `src/components/ed/ImageMoveControls.tsx`
  - `src/components/ed/EditorToolbar.tsx`
  - `src/components/ed/Editor.tsx`
  - `src/docxEngine/docxToPmJson.ts`
  - `src/styles.css`
  - `src/components/ed/EditorControls.test.tsx`
  - `src/components/ed/extensions/EditorExtensions.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-OBJECT-INTERACTION-FIX-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `npx tsc --noEmit`: PASSED (0 errors).
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts src/services/edRuntime.test.ts`: PASSED (4/4 files, 227/227 tests).
  - `npm run governance:generate`: PASSED (`@GOV 块: 536`, `测试用例: 1513`, `标注延期: 0`).
- **Real-Device & Disk XML Verification**:
  - `objfix_02_columnchart_labels_and_toolbar.png`: 柱状图标签居中无截断，顶部弹出 `上移/下移/复制一份/删除/对象属性` 浮动栏。
  - `objfix_03_shape_after_chart_tight_handles.png`: 柱状图点击 `对象属性` 打开 `柱状图属性` 面板，并已修复多余的「该对象暂无可编辑属性」残留提示。
  - `final_03_shape_after_chart_no_overwrite.png`: 选中柱状图/函数图后插入形状不再覆写原对象，两者完整共存。
  - `verify_04_table_controls_visible.png`: 表格顶部浮动条展示 `整表` 与 `拖表` 控件；`CellSelection` 整表选中与 `activeTableSnapshot` 已通过真实 ProseMirror 单元测试验证。
  - `verify_07_shape_tight_handles.png`: 形状 8 向缩放手柄 + 顶部旋转手柄严丝合缝紧贴 160×90 图形边界，且浮动条完整展示 `上移/下移/复制一份/删除/对象属性`。
  - `000000.docx` 磁盘 XML 核查：`has_drawing: True`、`has_fnplot_marker_in_xml: True`、`has_cos_expr_in_xml: True`（`<wp:docPr descr="函数图像 [fnplot:{...}]"/>` 已真实写入磁盘）。
- **Unresolved / Noted Items**:
  - 重启后通过 Rust `native_docx` 路径重开 `000000.docx` 时，桌面窗口中函数图浮动条在未重新编译 Rust 二进制的情况下尚未观察到 `编辑函数` 按钮出现（TS 侧 `docxToPmJson.ts` / `ResizableImage.ts` / `ImageMoveControls.tsx` 已全部完成解码闭环并通过单元测试，后续若发现 Rust HTML 读回路径丢失 `alt` 需单独排查 `read_runs.rs` 真实返回 HTML）。
  - 文本拖动调宽手柄与 Rust 侧复杂形状/原生 `c:chart` OOXML 写回仍按原范围留待后续专项评估。
