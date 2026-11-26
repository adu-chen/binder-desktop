# Issue Trace: DOCX2-NATIVE-PARITY-RESTORE-01

- **Task ID**: `DOCX2-NATIVE-PARITY-RESTORE-01`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Parent Plan**: HTML 剔除并轨（`DOCX2-CUTOVER-PHASE-AB/C/D-01`）后全量审计与原生链路能力补齐
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类明确指令「刚刚做了html剔除并轨。好像把很多功能都搞坏了。你审计检查验证一下。使用原生链路补齐功能」。
- **Created**: 2026-11-26

---

## 1. 审计发现的 9 项原生链路退化/缺口

1. **文末多余 `Section properties` 占位框（P0）**：`docxToPmJson.ts` 未跳过 `passthrough("Section properties")` / `<w:sectPr>`，导致每篇 BDocx 末尾渲染黄色虚线框。
2. **柱状图（`columnChart`）重开退化成死占位块且修改丢失（P0）**：`docxToPmJson.ts` 未解码 `Binder Column Chart`，`pmToDocxPatch.ts` 对带 `origXml` 的 `columnChart` 直接透传旧 XML。
3. **文本框（`textbox`）重开不可编辑且修改丢失（P0）**：`docxToPmJson.ts` 未将 `<v:textbox>`/`<w:txbxContent>` 还原为可编辑 `protectedDocxObject`（`editLayout: "1"` + `protectedDocxLine`/`protectedDocxRun`），`pmToDocxPatch.ts` 对带 `origXml` 的文本框透传旧 XML。
4. **形状（`shape`）重开退化成死占位块且修改丢失（P0）**：`docxToPmJson.ts` 未解码 `binder_shape_` VML 与 `<wps:wsp>`，`pmToDocxPatch.ts` 对带 `origXml` 的 `shape` 直接透传旧 XML。
5. **数学公式（`math` / OMML）打开/重开丢失（P0）**：`runsToPmInline` 未处理 `run.math?.omml` → `ommlToLatex` → `{ type: "math" }`。
6. **已有图片缩放/裁剪/改 Alt/函数图二次编辑保存丢失（P0）**：`pmToDocxPatch.ts` 仅判断 `!imgOrig.includes("[fnplot:")`，对二次编辑函数图与改宽/裁剪/改 Alt 均走旧 XML 透传。
7. **封面页（`coverPage`）与目录块（`tocBlock`）重开退化成死占位块（P1）**：`docxToPmJson.ts` 未解码 `Cover Pages` / `Table of Contents` `<w:sdt>`，`pmToDocxPatch.ts` 对带 `origXml` 透传旧 XML。
8. **提示框（`callout`）重开退化成普通段落且修改丢失（P1）**：`docxToPmJson.ts` 未聚合左粗框+底纹段落还原为 `callout`，`pmToDocxPatch.ts` 对带 `origXml` 透传旧 XML。
9. **段内图片（`run.image`）、脚注上标（`run.noteRef`）、分页符与水平分隔线解码缺口（P1）**：`runsToPmInline` 与 `docxToPmJson.ts` 未还原上述内联/块级节点。


---

## 2. Task Runtime Report

- **Changed Files**:
  - `src/docxEngine/docxToPmJson.ts`
  - `src/docxEngine/pmToDocxPatch.ts`
  - `src/components/ed/EditorControls.test.tsx`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-NATIVE-PARITY-RESTORE-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `npx tsc --noEmit`: **PASSED** (0 errors)
  - `npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/extensions/PaginationSuite.test.ts`: **PASSED** (5/5 files, 251/251 tests, 含全部 9 类对象原生写回 → 重开解码 → 二次修改再保存闭环断言)
  - `npm run governance:generate`: **PASSED** (`@GOV 块: 537`, `测试用例: 1517`, `标注延期: 0`)
- **Real-Device Visual Verification (纯原生链路零 HTML)**:
  - 对比修复前 `cutover_01_live.png` / `cutover_04_02bdocx_actual.png` 与修复后 `parity_01_000000_restored.png` / `parity_02_000000_restored.png`：
    - `000000.docx`：函数图 `编辑函数` 按钮在重启后正常出现；柱状图从只读占位框恢复为真实可编辑柱状图；文本框恢复为可编辑边框文本框；文末 `Section properties` 黄色虚线框彻底消失。
    - `03_伪草稿误判边界_报告.draft.preview.draft.docx`：绿色边框底纹提示框完整还原为 `callout` 容器，文末 `Section properties` 黄色虚线框彻底消失。
