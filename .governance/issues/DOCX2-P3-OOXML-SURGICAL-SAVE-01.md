# Issue Trace: DOCX2-P3-OOXML-SURGICAL-SAVE-01

- **Task ID**: `DOCX2-P3-OOXML-SURGICAL-SAVE-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 3（OOXML 原位外科 Patch 写回 + Rust `doc.save_ooxml_package` 安全落盘与 `ooxml_validator` 硬门禁闭环）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

打通 **DOCX 2.0（路线 B）** 的写回闭环，使 `BDocx v2` 从打开、编辑到落盘全程零 HTML 往返，并由 Rust 后端守住全部磁盘安全与 OOXML 结构校验红线：

1. **前端 OOXML 原位外科 Patch 写回器（`src/docxEngine/pmToDocxPatch.ts`）**：
   - 纯函数 `patchDocxFromPmJson(baseDocxBytes: Uint8Array, pmDoc: JSONContent): Promise<PatchDocxResult>`：
     - 原样保留原始 `.docx` 包内除 `word/document.xml` 外的所有部件（`styles.xml`、`numbering.xml`、`theme1.xml`、`header*.xml`、`footer*.xml`、`footnotes.xml`、`comments.xml`、`media/*`、`charts/*`、`rels`、`[Content_Types].xml`）。
     - 结合原 `word/document.xml` 的 `scanBody` 块表与末尾 `<w:sectPr>`：
       - 未修改块（`ooxmlOriginalXml` 与当前节点文本/格式一致，或 `protectedDocxObject`）：**100% 字节级原样透传**；
       - 已修改段落/标题/列表项：复用 `ooxmlRawPPr` 并按当前 TipTap `marks`（粗斜下划线/删除线/上下标/颜色/字号/字体/高亮）与属性写回合法 `<w:p>`；
       - 表格（含 `ooxmlBorders`/`borderStyle`/`colwidth`/`backgroundColor`/`ooxmlVAlign`/`colspan`/`rowspan`）：未改动原样透传，已改动精确写回 `<w:tbl>`；
       - 末尾 `<w:sectPr>` 原位保留。
   - 在 `src/docxEngine/index.ts` 统一导出 `patchDocxFromPmJson`。
2. **Rust 安全落盘与 `ooxml_validator` 硬门禁路由（`doc.save_ooxml_package`）**：
   - 在 `src-tauri/src/doc/routes.rs` 新增 `route_save_ooxml_package`，并在 `src-tauri/src/lib.rs` 的 `build_registry` 与 `dispatch` 双处注册。
   - 安全链条与既有 `doc.save_from_edit` 完全对齐：
     1. 强制 `is_docx_rel_path` + `is_bdocx` 校验（原生 `.docx` 拒绝并返回 `DOC_NOT_BDOCX`）；
     2. 强制 `baseline` 内容哈希校验（外部变更且未 `override` 时返回 `WS_SAVE_CONFLICT`）；
     3. 解码 `docxBase64` 并**强制通过 `doc::native_docx::ooxml_validator::validate_docx_bytes` 硬门禁**（校验失败返回 `DOC_OOXML_VALIDATION_FAILED`，原磁盘文件毫发无损）；
     4. 原子写盘（临时文件 + rename）并返回新 `baseline`。
3. **前端服务封装（`src/services/docService.ts`）**：
   - 新增 `saveOoxmlPackage(relPath, docxBytes, baseline, override?)`。

**不在本次范围内（留待 Phase 4 / Phase 5）**：
- Styles Pane 样式表联动编辑、富内容页眉页脚子编辑器、脚注直编、度量兼容字体与标点挤压（Phase 4）。
- 切换 `BDOCX_V2_ENGINE` 默认开启并退役旧 HTML 编辑路径（Phase 5）。
- 不新增独立测试文件（遵守测试文件预算，单测合入既有 `EditorExtensions.test.ts` 与 `src-tauri/src/doc/routes.rs`）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）、`DOC`（`DOC-CONVERT`）
- **关联规则**：`BR-DOC-DATA-002`（OOXML 合法性与原文件保护）、`BR-DOC-DATA-003`（原生 docx 只读隔离）、`BR-ED-DATA-001` / `BR-ED-DATA-003`

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/docxEngine/pmToDocxPatch.ts` | 新增 | ProseMirror JSON → OOXML 原位外科 Patch 写回器（含 `@GOV` 标注） |
| `src/docxEngine/index.ts` | 修改 | 导出 `patchDocxFromPmJson` 与类型 |
| `src-tauri/src/doc/routes.rs` | 修改 | 新增 `route_save_ooxml_package`（含 `@GOV` 标注与 4 项安全/校验/落盘单测） |
| `src-tauri/src/lib.rs` | 修改 | 在 `build_registry` 与 `dispatch` 注册 `doc.save_ooxml_package` |
| `src/services/docService.ts` | 修改 | 新增 `saveOoxmlPackage` IPC 封装 |
| `src/components/ed/extensions/EditorExtensions.test.ts` | 修改 | 新增 Phase 3 端到端 `parseDocx → docxModelToPmJson → TipTap 编辑 → patchDocxFromPmJson → parseDocx 重开` 零 HTML 往返测试 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P3-OOXML-SURGICAL-SAVE-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p3_ooxml_surgical_save` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts src/services/docService.test.ts src/components/prv/PrvToolbar.test.tsx`
2. `cargo test --manifest-path src-tauri/Cargo.toml doc::`
3. `npx tsc --noEmit`（验证 Phase 3 文件 0 错误）
4. `npm run test:plan -- --files src/docxEngine/pmToDocxPatch.ts src/services/docService.ts src-tauri/src/doc/routes.rs src-tauri/src/lib.rs`
5. `npm run governance:generate` + `governance:audit`（确认 Phase 3 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/docxEngine/pmToDocxPatch.ts`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-105`)
- `src-tauri/src/doc/routes.rs::route_save_ooxml_package`：`BR-DOC-DATA-002`, `BR-DOC-DATA-003` (`type: IO`, code `DOC-DOC-CONVERT-245`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **actual_changed_files**:
  - `src/docxEngine/pmToDocxPatch.ts`（新增：`patchDocxFromPmJson` OOXML 原位外科 Patch 写回器，`@GOV` `BR-DOC-DATA-002 + BR-ED-DATA-003` `ED-ED-EDIT-105`）
  - `src/docxEngine/index.ts`（导出 `patchDocxFromPmJson` 与类型）
  - `src-tauri/src/doc/native_docx/ooxml_validator.rs` + `src-tauri/src/doc/native_docx.rs`（`pub(crate)` 暴露 `validate_docx_bytes` 与 `OoxmlValidationReport` 字段）
  - `src-tauri/src/doc/routes.rs`（新增 `route_save_ooxml_package` `@GOV` `DOC-DOC-CONVERT-245` 及 4 项安全/校验/落盘单测）
  - `src-tauri/src/lib.rs`（`build_registry` 与 `dispatch` 双处注册 `doc.save_ooxml_package`）
  - `src/services/docService.ts`（新增 `saveOoxmlPackage` IPC 封装）
  - `src/components/ed/extensions/EditorExtensions.test.ts`（新增 Phase 3 端到端零 HTML 往返测试）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`、`.governance/active_scope.json`
- **automated_tests**:
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::`：**95 passed, 0 failed**（含 `save_ooxml_package_enforces_bdocx_conflict_validator_and_atomic_save`）
  - `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts`：**43 passed, 0 failed**（`docService.test.ts` 21/21 + `PrvToolbar.test.tsx` 24/24 均通过）
  - `npx tsc --noEmit`：Phase 3 全部文件 **0 类型错误**
  - `npm run test:plan`：`status: passed`
  - `npm run governance:generate` + `governance:audit`：ADUS 刷新通过（`@GOV` 块 521），Phase 3 文件 **`checks=0`、`governance_findings=0`、`term_findings=0`**
- **manual_system_validation**:
  - **未验证**：桌面端 WKWebView 与 Microsoft Word 实机保存重开校验。

