# Issue Trace: DOCX2-P2-OOXML-NATIVE-LOADER-01

- **Task ID**: `DOCX2-P2-OOXML-NATIVE-LOADER-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 2（OOXML-Native TipTap 属性扩展 + `docxModelToPmJson` 零 HTML 装载器 + v2 灰度开关）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

作为 **DOCX 2.0（路线 B）** 的核心装载阶段，彻底打通 **`src/docxEngine` 结构化模型 → TipTap ProseMirror JSON（零 HTML 字符串往返）** 通道，并保留 Binder 全部既有 `blockId` / `tableId` / `PendingDiff` / `GreenReview` 契约：

1. **OOXML-Native TipTap 属性扩展（`src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`）**：
   - 在不改变既有节点名与 StarterKit 兼容性的前提下，为 TipTap Schema 注入 OOXML-Native 透传与排版属性：
     - `paragraph` / `heading` / `listItem`：`ooxmlStyleId`、`ooxmlRawPPr`、`ooxmlOriginalXml`、`ooxmlNumId`、`ooxmlIlvl`、`ooxmlTabs`
     - `table`：`ooxmlTblStyleId`、`ooxmlOriginalXml`、`ooxmlBorders`、`ooxmlColWidthsTwips`
     - `tableCell` / `tableHeader`：`ooxmlRawTcPr`、`ooxmlBorders`（直接投影为 CSS 四边独立边框）、`ooxmlVAlign`（直接投影为 CSS `vertical-align`）
     - `image`：`ooxmlOriginalXml`、`ooxmlWrap`
   - 接入 `src/components/ed/extensions/index.ts`（默认全部为 `null`，不影响 Markdown / 纯文本 / v1 路径）。
2. **零 HTML 装载适配器（`src/docxEngine/docxToPmJson.ts`）**：
   - 纯函数 `docxModelToPmJson(parsed, options)` 将 `src/docxEngine` 解析出的 `Block[]` 直接映射为 TipTap `JSONContent`（全程零 HTML 序列化与 `parseHTML`）：
     - 段落/标题（含对齐、行距、段前段后、左右/首行缩进、底纹、底边框、`bookmarks`、`styleId`、`rawPPr`、`originalXml`）
     - 嵌套列表（`bulletList`/`orderedList` + `ooxmlNumId`/`ooxmlIlvl`）
     - 富文本 Run（`bold`/`italic`/`underline`/`strike`/`code`/`subscript`/`superscript`/`color`/`highlight`/`fontSize`/`fontFamily`/`link`/`math`/`hardBreak`）
     - 表格（`colspan`/`rowspan`/`vMerge`、`colwidth` px、表级边框预设与单元格级独立 `ooxmlBorders`、`backgroundColor`、`ooxmlVAlign`、`rawTcPr`、`originalXml`）
     - 图片（`src`/`width`/`height`、`imageCrop` → `cropTop/Right/Bottom/Left`、`ooxmlWrap`、`ooxmlOriginalXml`）
     - 受保护复杂块（`passthrough` → `protectedDocxObject` 原位透传）
   - 装载前一次性赋稳定唯一 `blockId` / `tableId` / `docxIndex`，满足 `BR-ED-DATA-001` 且避免二次补齐事务。
3. **BDocx v2 灰度开关（`src/docxEngine/v2FeatureFlag.ts`）**：
   - 提供 `isDocxV2LoaderEnabled()` / `setDocxV2LoaderEnabled(enabled)`（`localStorage` key `binder.docx.v2Loader`，默认 `false` 保持主线稳定，待 Phase 3 OOXML 写回闭环完成后切换默认开启）。
   - 在 `src/docxEngine/index.ts` 统一导出 `docxModelToPmJson`、`isDocxV2LoaderEnabled`、`setDocxV2LoaderEnabled`。

**不在本次范围内（留待 Phase 3）**：
- OOXML 原位外科 Patch 写回与 Rust `doc.save_ooxml_package` 落盘命令（Phase 3）。
- 不新增独立测试文件（遵守 `ED` 模块测试文件预算，单测合入既有 `EditorExtensions.test.ts`）。
- 不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `APC`。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **关联规则**：`BR-ED-DATA-001`（块与表格稳定标识）、`BR-ED-DATA-003`（编辑区受控格式与内容装载）、`BR-ED-DATA-007`（表格结构与单元格属性一致性）

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts` | 新增 | OOXML-Native TipTap 全局属性扩展（含 `@GOV` 标注） |
| `src/components/ed/extensions/index.ts` | 修改 | 在 `buildEditorExtensions()` 中注册 `OoxmlNativeAttrsExtension` |
| `src/docxEngine/docxToPmJson.ts` | 新增 | `DocxDocument` → TipTap ProseMirror JSON 零 HTML 装载器（含 `@GOV` 标注） |
| `src/docxEngine/v2FeatureFlag.ts` | 新增 | `BDOCX_V2_ENGINE` 灰度开关读写 |
| `src/docxEngine/index.ts` | 修改 | 导出 `docxModelToPmJson`、`isDocxV2LoaderEnabled`、`setDocxV2LoaderEnabled` |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增 Phase 2 `OoxmlNativeAttrsExtension` 与 `docxModelToPmJson` 端到端真实 TipTap 装载测试 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P2-OOXML-NATIVE-LOADER-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p2_ooxml_native_loader` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/prv/PrvToolbar.test.tsx`
2. `npx tsc --noEmit`（验证 Phase 2 全部文件 0 类型错误）
3. `npm run test:plan -- --files src/components/ed/extensions/OoxmlNativeAttrsExtension.ts src/docxEngine/docxToPmJson.ts src/docxEngine/v2FeatureFlag.ts`
4. `npm run governance:generate` + `npm run governance:audit`（确认 Phase 2 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`：`BR-ED-DATA-003`, `BR-ED-DATA-007` (`type: DATA`, code `ED-ED-EDIT-103`)
- `src/docxEngine/docxToPmJson.ts`：`BR-ED-DATA-001`, `BR-ED-DATA-003`, `BR-ED-DATA-007` (`type: RB`, code `ED-ED-EDIT-104`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **actual_changed_files**:
  - `src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`（新增：OOXML-Native TipTap 全局属性扩展，`@GOV` `BR-ED-DATA-003/007` `ED-ED-EDIT-103`）
  - `src/components/ed/extensions/index.ts`（注册 `OoxmlNativeAttrsExtension`）
  - `src/docxEngine/docxToPmJson.ts`（新增：`docxModelToPmJson` 零 HTML 装载器，`@GOV` `BR-ED-DATA-001/003/007` `ED-ED-EDIT-104`）
  - `src/docxEngine/v2FeatureFlag.ts`（新增：`isDocxV2LoaderEnabled` / `setDocxV2LoaderEnabled` 灰度开关）
  - `src/docxEngine/index.ts`（导出 `docxModelToPmJson` 与灰度开关）
  - `src/components/ed/extensions/EditorExtensions.test.ts`（合入 Phase 2 端到端真实 TipTap 装载单测）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/active_scope.json`
- **automated_tests**:
  - `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/prv/PrvToolbar.test.tsx`：**4 files / 121 passed (0 failed)**
  - `npx tsc --noEmit`：Phase 2 全部文件 **0 类型错误**
  - `npm run test:plan -- --files src/components/ed/extensions/OoxmlNativeAttrsExtension.ts src/docxEngine/docxToPmJson.ts src/docxEngine/v2FeatureFlag.ts`：`status: passed`（`direct modules: ED`）
  - `npm run governance:generate` + `governance:audit`：ADUS 刷新通过（`@GOV` 块 517），Phase 2 文件 **`governance_findings=0`、`term_findings=0`**
- **manual_system_validation**:
  - **未验证**：真实桌面端开启 `binder.docx.v2Loader=1` 打开外部复杂 Word 文档并人工目检（待 Phase 3 OOXML 原位外科 Patch 写回闭环完成后整体开放默认通道）。

