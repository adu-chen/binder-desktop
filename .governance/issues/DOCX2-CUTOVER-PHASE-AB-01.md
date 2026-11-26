# Issue Trace: DOCX2-CUTOVER-PHASE-AB-01

- **Task ID**: `DOCX2-CUTOVER-PHASE-AB-01`
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Parent Plan**: `docs/01_modules/ED/docx/A-ED-X-R-05_结构化保存迁移路线.md` §7（Phase A + Phase B）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Authorization**: 2026-11-26 人类回复「确认」。
- **Created**: 2026-11-26

---

## 1. 用户可见症状

当前打开、重开或后台保存 BDocx（`*.draft.docx` / 新建 `.docx`）时，系统仍处于三轨并存状态：
1. 打开与冷启动恢复仍调用 Rust `doc.open_for_edit` 产出 HTML / S10 投影，DOCX 2.0 `docxModelToPmJson` 产出的 `initialPmDoc` 无人消费，导致前端对象解码（如函数图 `fnPlotSpec`）在重开时不生效；
2. 保存时 S10 `applyBlockChanges`（默认开启）排在 DOCX 2.0 `patchDocxFromPmJson` 之前抢跑，且冷启动恢复与后台 `saveAll` 缺失 `v2Sess.baseBytes` / `pmJson`，导致直接退回 HTML 写回。

## 2. 入口点

- 打开/重载：`src/services/edService.ts::openDocument`、`src/services/edService.ts::reloadDocument`
- 冷启动恢复：`src/services/edService.ts::restoreSessionSnapshots`
- 编辑器装载与保存：`src/components/ed/Editor.tsx`（`loadSeq` 装载 Effect、保存回调）、`src/services/edService.ts::saveDocxSession`、`src/services/edService.ts::saveSessionInBackground`
- Rust 后端原包读取与保存：`src-tauri/src/doc/routes.rs::route_open_ooxml_package`（新增）、`src-tauri/src/doc/routes.rs::route_save_ooxml_package`、`src-tauri/src/lib.rs`

## 3. 相关规则

- `BR-DOC-DATA-001`（纯本地无外部子进程、预览与编辑分离）
- `BR-DOC-DATA-002`（DOCX 2.0 零 HTML 原生 OOXML 解码、外科写回与 `ooxml_validator` 硬门禁）
- `BR-DOC-DATA-003`（`is_bdocx` 写前强校验与基线冲突守卫）
- `BR-DOC-STATE-001`（`SM-DOC-01` docx 开/存状态机转移）
- `BR-ED-DATA-001` / `BR-ED-DATA-002` / `BR-ED-DATA-003` / `BR-ED-DATA-006` / `BR-ED-DATA-007`（ED 统一编辑模型、会话真值、独立 `html_file` 业务分支隔离）
- `BR-WS-PERSIST-001` / `X-FORBID-004`（WS 路径守界与原子落盘）

## 4. 相关链路

`DOC-CONVERT` → `ED-EDIT` → `WS-SAVE`

## 5. 生产者块

- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246]` 位于 `src-tauri/src/doc/routes.rs::route_open_ooxml_package`（本次新增：受控读取 BDocx 原包字节、`baseline`、`page_setup`，并发射 `SM-DOC-01`）
- `[BR-ED-DATA-001-RB-ED-ED-EDIT-104, BR-ED-DATA-003-RB-ED-ED-EDIT-104, BR-ED-DATA-007-RB-ED-ED-EDIT-104]` 位于 `src/docxEngine/docxToPmJson.ts::docxModelToPmJson`
- `[BR-DOC-DATA-002-DATA-ED-ED-EDIT-110, BR-ED-DATA-003-DATA-ED-ED-EDIT-110]` 位于 `src/docxEngine/v2SessionStore.ts::setDocxV2BaseSession` / `updateDocxV2PmDoc`

## 6. 消费者块

- `[BR-ED-DATA-002-RB-ED-ED-EDIT-012, BR-ED-DATA-006-RB-ED-ED-EDIT-012]` 位于 `src/services/edService.ts::openDocument`、`restoreSessionSnapshots`
- `[BR-ED-DATA-003-UI-ED-ED-EDIT-*]` 位于 `src/components/ed/Editor.tsx`（直接消费 `v2Session.pmDoc ?? v2Session.initialPmDoc` 装载 TipTap，并在编辑/切标签时同步 `updateDocxV2PmDoc`）
- `[BR-DOC-DATA-002-RB-ED-ED-EDIT-105, BR-ED-DATA-003-RB-ED-ED-EDIT-105]` 位于 `src/docxEngine/pmToDocxPatch.ts::patchDocxFromPmJson`
- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245]` 位于 `src-tauri/src/doc/routes.rs::route_save_ooxml_package`

## 7. 路径上的空规则块

无新增 `rules: []` 块。路径上已有辅助函数均在既有规则链覆盖内。

## 8. boundary 假设

- `route_open_ooxml_package`：严格校验 `is_bdocx`，`baseline` 为该次读取 `.docx` 字节的确定性哈希，与 `docx_base64` 同次原子读取，假设成立。
- `v2SessionStore`：维护内存 `baseBytes` + `initialPmDoc` + 实时 `pmDoc`，在打开、冷启动恢复、编辑更新、切标签与保存后同步刷新；关闭标签时清理，假设成立。
- **独立 `html_file` 分支保护**：`editFormat === "html_file"` 的所有读写/预览/源码路径完全不进入 `openOoxmlPackage` / `v2SessionStore` / `saveDocxSession`，假设成立。

## 9. 运行时假设

- `openOoxmlPackage` 经标准 Tauri IPC `dispatch`（`doc.open_ooxml_package`）直接返回 base64 字节，不再依赖 `fetch(asset://...)` 仅在真实 Tauri 窗口才生效的约束，单元测试与桌面端走完全一致的装载路径。
- `edStore` 的 `editFormat === "html"` 标识暂在本阶段保留（以保持现有 35+ 处分页/标尺/工具栏/AG/DE UI 判断零破坏），但 BDocx 装载与会话真值内容优先以 `v2SessionStore` 的 ProseMirror `JSONContent`（及持久化 PM JSON 快照）为准；遇到升级前遗留的脏 HTML 快照时仍允许安全恢复，不崩溃不丢草稿。

## 10. 疑似不变量破坏

- **已识别并规避**：
  1. 若直接改动 `editFormat === "html"` 枚举值，会波及 `Editor.tsx`/工具栏/AG/DE 大量条件判断且容易误伤 `html_file` 判断 → 本阶段保持 `editFormat === "html"` 不变，严格隔离 `html_file`，只切换 BDocx 的底层装载与真值来源至 DOCX 2.0 PM JSON。
  2. Phase C（补齐 `pmToDocxPatch.ts` 8 类新对象写回缺口）尚未实施前，Phase A+B 仅移除 S10 抢跑并打通零 HTML 装载与后台 `pmJson` 保存；在 Phase C 落地前暂保留 `edService.ts` 对 `NATIVE_FALLBACK` 的兜底捕获，避免 Phase B 单独合入时新建图片/公式保存立即报错（Phase C 补齐 8 类写回后再彻底删除 `NATIVE_FALLBACK`）。

## 11. 验证计划

1. **自动化测试（按 `npm run test:plan` 与精准回归）**：
   - Rust：`cargo test --manifest-path src-tauri/Cargo.toml doc::routes`（新增 `open_ooxml_package` 守卫、基线一致性、原生 `.docx` 拒绝、`SM-DOC-01` 事件与 `save_ooxml_package` 测试）。
   - 前端：`npx tsc --noEmit`；`npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx`（覆盖零 HTML 装载、停用 S10、冷启动恢复携带 `baseBytes`、后台 `saveAll` 走 `doc.save_ooxml_package`、以及 `.html`/`.htm` `html_file` 独立分支零回归）。
2. **治理与链路检查**：
   - `npm run governance:generate`、`npm run governance:audit`、`npm run test:plan -- --files <changed_files>`。
3. **Triage 更新**：无新增 `rules: []` 项。

---

## Scope Lock（待人类确认）

- **allowed_files**：
  - `src-tauri/src/doc/routes.rs`
  - `src-tauri/src/lib.rs`
  - `src/services/docService.ts`
  - `src/docxEngine/v2SessionStore.ts`
  - `src/services/edProjectionShadow.ts`
  - `src/services/edStructuredSnapshot.ts`
  - `src/services/edService.ts`
  - `src/components/ed/Editor.tsx`
  - `src/services/docService.test.ts`
  - `src/services/edRuntime.test.ts`
  - `src/components/ed/extensions/EditorExtensions.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-AB-01.md`
  - `.governance/active_scope.json`
- **明确不修改**：
  - 所有 `html_file`（`.html`/`.htm`）独立业务逻辑与测试断言
  - `src/docxEngine/pmToDocxPatch.ts`（归 Phase C）
  - `src-tauri/src/ag/`、`src-tauri/src/de/`（归 Phase D）

---

## Task Runtime Report

- **Changed Files**:
  - `src-tauri/src/doc/routes.rs`
  - `src-tauri/src/lib.rs`
  - `src/services/docService.ts`
  - `src/docxEngine/v2SessionStore.ts`
  - `src/services/edProjectionShadow.ts`
  - `src/services/edStructuredSnapshot.ts`
  - `src/services/edService.ts`
  - `src/components/ed/Editor.tsx`
  - `src/services/docService.test.ts`
  - `src/services/edRuntime.test.ts`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`
  - `.governance/issues/DOCX2-CUTOVER-PHASE-AB-01.md`
  - `.governance/active_scope.json`
- **Automated Verification**:
  - `npx tsc --noEmit`: **PASSED** (0 errors)
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::routes --lib`: **PASSED** (6/6 tests, incl. `open_ooxml_package_enforces_bdocx_and_returns_exact_bytes_and_baseline`)
  - `npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts src/components/ed/extensions/EditorExtensions.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/extensions/PaginationSuite.test.ts`: **PASSED** (5/5 files, 250/250 tests, incl. `.html` `html_file` independent branch regression tests)
  - `npm run governance:generate`: **PASSED** (`@GOV 块: 537`, `测试用例: 1516`, `标注延期: 0`)
  - `npm run test:plan -- --files ...`: **PASSED**
- **Unresolved / Next Phase Items**:
  - 真实桌面 WKWebView 运行态验证尚未执行（待 Phase C 补齐 8 类写回缺口后统一做真机闭环验收）。
  - Phase C 待补齐 `src/docxEngine/pmToDocxPatch.ts` 8 类原生 OOXML 写回并彻底删除 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK` 回退。
  - 既有工作区 4 条 XLSX G2 `OWNER_MISSING` 审计告警（`BR-DE-DATA-004`/`BR-DOC-DATA-004`/`BR-ED-DATA-011`/`BR-WS-DATA-004`）属范围外历史债，本次未引入任何新增审计错误。
