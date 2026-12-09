# Issue Trace — DOCX-NATIVE-ENGINE-01

## 治理信息

```
task_type:         CODE_CHANGE
governance_phase:  READY
status:            READY
scope_mode:        explicit
confirmation:      YES（2026-11-06 人类明确指示：「OK，执行方案，落地开发」）
关联决策:          D1–D12 及 2026-11-06 完整落地实施方案确认
```

---

## 1. 用户可见症状

无单一崩溃或报错投诉。这是**架构级适配损耗**，表现为五个可观测现象：

1. 打开与保存 BDocx 各需一次 Pandoc 子进程；大文档慢，且存在 15 MB HTML 上限与 60 s 转换超时。
2. 页眉页脚、分节、图表、SmartArt、OMML 公式、未触碰复杂表格等因整包重写而丢失，未改动段落无法做到字节级保留。
3. 颜色、单元格底纹、图片版式依赖 `BINDER_*` 短生命周期文本走私标记在 HTML 与 OOXML 之间传递。
4. 原有转换无法在不触碰段落与 OOXML 非正文部件的前提下做块级精确写回。
5. 创建空白 `.docx` 也需要调用外部子进程。

**结论**：根因不是实现 bug，而是「把一次性格式转换器当作无损往返 + 稳定身份的编辑器内核」的能力契约错配。需要将 BDocx 编辑链升级为原生 OOXML 解析、空白创建与块级局部写回（Surgical Block Patch）引擎，同时保持导出链（`prv::export`）与打印导出 PDF（`window.print()`）独立稳定。

---

## 2. 入口点

| # | 入口 | 位置 | 说明 |
|---|---|---|---|
| E1 | `route_open_for_edit` | `src-tauri/src/doc/routes.rs` | 打开 BDocx 进入编辑，调用 `doc::edit_chain::docx_to_edit_html` |
| E2 | `route_save_from_edit` | `src-tauri/src/doc/routes.rs` | 编辑保存，读取基线 BDocx 字节并调用 `doc::edit_chain::patch_docx_with_html` |
| E3 | `route_create_draft` | `src-tauri/src/doc/routes.rs` | 原生 `.docx` 创建 BDocx 编辑草稿（`{stem}.draft.docx`） |
| E4 | `route_create_doc` / `empty_document_bytes` | `src-tauri/src/workspace/routes.rs` / `operation.rs` | 新建 BDocx，调用 `doc::edit_chain::html_to_docx` |
| E5 | `route_accept_diff` | `src-tauri/src/de/routes.rs` | 后台新建文档 diff 落盘，调用 `doc::edit_chain::html_to_docx` |
| E6 | `read_editable_snapshot` | `src-tauri/src/ag/blocks.rs` | 未打开 BDocx 投影读取，调用 `doc::edit_chain::docx_to_html` |
| E7 | `export` | `src-tauri/src/prv/mod.rs` | `md/txt ↔ docx` 导出转换，继续由 `prv::export` 独立承载 |
| E8 | `native_docx` / `edit_chain` | `src-tauri/src/doc/native_docx.rs` / `edit_chain.rs` | 原生 OOXML 解析、空白创建与块级局部写回实现本体 |

---

## 3. 相关规则

| 规则 | 约束内容 | 本次影响 |
|---|---|---|
| `BR-DOC-DATA-001` | 双链分离、本地不上行、依赖缺失不静默降级 | 保持；BDocx 编辑链升级为进程内纯 Rust 原生 OOXML 引擎，零外部子进程 |
| `BR-DOC-DATA-002` | 样式子集与往返保真分级 | 保持并强化：未改动块与非正文部件逐字节保留，已编辑块覆盖标题/内联样式/颜色/高亮/字体/字号/对齐/列表/链接/表格合并与底纹/图片 |
| `BR-DOC-DATA-003` | 转换层 blockId 兜底 | 保持：`docx_to_edit_html` 注入稳定 `data-block-id` 与 `data-docx-index` 块溯源属性 |
| `BR-DOC-STATE-001` | SM-DOC-01 转换生命周期 | 保持：失败不建立编辑会话、保存失败原文件不变 |
| `BR-ED-DATA-001` | blockId 锚定 | 保持并在 `BlockIdExtension` / `TableIdExtension` 持久化 `data-docx-index` / `data-docx-protected`，分裂/复制块自动清除副本 `docxIndex` |
| `BR-ED-DATA-002` | 转换归 DOC、编辑归 ED | 严格守界 |
| `BR-WS-PERSIST-001` | 原子落盘 | 保持 |
| `BR-WS-STATE-001` | 仅 accepted 落盘 | 保持 |
| `BR-DE-DATA-001/002/003` | ProposalBatch、DiffPayload、生成校验 | 保持 |
| `BR-PRV-DATA-001/002` | 预览只读、管线归属 | 保持：原生 `.docx` 恒走 PRV 只读预览，BDocx 走 ED 编辑，PDF 导出走 `window.print()` |
| `X-SEQ-002` / `X-SEQ-004` | 二进制解析唯一通道归后端 DOC | 保持 |
| `X-FORBID-004` / `X-FORBID-005` / `X-FORBID-006` | 文件读写经 WS、逻辑态经 ED、重编辑经 DE | 保持 |

---

## 4. 相关链路

```
DOC-CONVERT → WS-SAVE
DOC-CONVERT → DE-DIFF
DOC-CONVERT → AG-TURN（未打开 BDocx 只读投影与 Agent 块级/表格/样式/图片编辑）
DOC-CONVERT → ED-EDIT（HTML 装载与 TipTap 块级属性保持）
PRV-VIEW（原生只读预览与导出保持独立）
```

---

## 5. 生产者块

| @GOV codes | 位置 |
|---|---|
| `BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016` | `src-tauri/src/doc/edit_chain.rs`（`docx_to_edit_html` / `docx_to_html`） |
| `BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-004` | `src-tauri/src/doc/edit_chain.rs`（`html_to_docx` / `patch_docx_with_html`） |
| `BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-011` | `src-tauri/src/doc/block_backfill.rs` |
| `BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-001` | `src-tauri/src/doc/style_subset.rs` |
| `BR-ED-DATA-001-DATA-ED-ED-EDIT-001` | `src/components/ed/extensions/BlockIdExtension.ts` |
| `BR-ED-DATA-001-DATA-ED-ED-EDIT-002` | `src/components/ed/extensions/TableIdExtension.ts` |

---

## 6. 消费者块

| 位置 | 消费内容 |
|---|---|
| `src-tauri/src/doc/routes.rs` | 打开/保存 BDocx 的 HTML 与局部写回 docx 字节 |
| `src-tauri/src/workspace/routes.rs` / `operation.rs` | 新建 BDocx 初始 docx 字节 |
| `src-tauri/src/de/routes.rs` | 后台新建文档 diff 落盘 docx 字节 |
| `src-tauri/src/ag/blocks.rs` | 未打开 BDocx 的只读 HTML 投影 |
| `src/components/ed/Editor.tsx` | TipTap 编辑态加载与保存序列化 |

---

## 7. 路径上的空规则块

未发现新增未分类的 `rules: []` 块。

---

## 8. boundary 假设

| 假设 | 状态 |
|---|---|
| 转换失败不建立编辑会话 | 成立 |
| 保存失败原 docx 保持不变、无半成品 | 成立（落盘仍走 WS baseline guard + `save_atomic`） |
| 未修改块与非正文 OOXML 部件逐字节保留 | 成立（`patch_docx_with_html` 按 `data-docx-index` 原样切片回写） |
| 原生 `.docx` 只读、BDocx 可编辑的双轨产品语义 | 成立（`is_bdocx` 判据与 `.binder/bdocx_manifest.json` 保持不变） |
| 文档快照以 LogicalState 为准 | 成立 |

---

## 9. 运行时假设

| 假设 | 状态 |
|---|---|
| BDocx 创建、打开、编辑、保存全程进程内本地执行，零 Pandoc 子进程 | 成立 |
| 不使用 `BINDER_*` 短生命周期文本走私标记 | 成立（直接生成与解析 OOXML 节点） |
| 图片媒体按 baseline 隔离目录校验与物化，验证 `verify_docx_images` 与 `verify_docx_image_layouts` | 成立 |
| `prv::export`（`md/txt ↔ docx`）与 PDF 打印导出（`window.print()`）不受影响 | 成立 |

---

## 10. 疑似不变量破坏

未发现对 `BR-ED-DATA-002`、`BR-DOC-DATA-001/002/003`、`BR-DOC-STATE-001`、`X-SEQ-002`、`X-SEQ-004`、`X-FORBID-004`、`X-FORBID-005`、`BR-WS-PERSIST-001` 的破坏。

---

## 11. 验证计划与 Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: READY
confirmation: YES
allowed_files:
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/mod.rs
  - src-tauri/src/doc/edit_chain.rs
  - src-tauri/src/doc/routes.rs
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/components/ed/EditorControls.test.tsx
  - src/components/ed/extensions/index.ts
  - src/components/ed/extensions/BlockIdExtension.ts
  - src/components/ed/extensions/TableIdExtension.ts
  - src/components/ed/extensions/EditorExtensions.test.ts
  - src/store/edViewPrefsStore.ts
  - src/styles.css
  - scripts/test_governance.test.mjs
  - .governance/issues/DOCX-NATIVE-ENGINE-01.md
  - .governance/active_scope.json
```

---

## 12. Task Runtime Report

```json
{
  "task_id": "DOCX-NATIVE-ENGINE-01",
  "task_type": "CODE_CHANGE",
  "governance_phase": "READY",
  "status": "READY",
  "scope_respected": true,
  "changed_files": [
    "src-tauri/src/doc/native_docx.rs",
    "src-tauri/src/doc/mod.rs",
    "src-tauri/src/doc/edit_chain.rs",
    "src-tauri/src/doc/routes.rs",
    "src/components/ed/Editor.tsx",
    "src/components/ed/EditorToolbar.tsx",
    "src/components/ed/EditorControls.test.tsx",
    "src/components/ed/extensions/BlockIdExtension.ts",
    "src/components/ed/extensions/TableIdExtension.ts",
    "src/components/ed/extensions/EditorExtensions.test.ts",
    "src/store/edViewPrefsStore.ts",
    "src/styles.css",
    "scripts/test_governance.test.mjs",
    ".governance/issues/DOCX-NATIVE-ENGINE-01.md",
    ".governance/active_scope.json"
  ],
  "validation": {
    "tsc_no_emit": "passed (0 errors)",
    "frontend_tests": "passed (27 files, 697/697 tests passed)",
    "rust_doc_tests": "passed (53/53 doc::* unit tests passed, including 5 native_docx tests)",
    "test_governance": "passed (29/29 passed)",
    "governance_audit": "passed (0 findings, 0 warnings)"
  },
  "unresolved_items": []
}
```

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-10-28 | v1.0 | 建立 DOCX 原生引擎改造 Issue Trace。 |
| 2026-11-06 | v2.0 | 人类确认完整落地实施方案并授权开发（「OK，执行方案，落地开发」）：实现 `doc::native_docx` 原生 OOXML 创建、解析与块级局部写回引擎，接入 `edit_chain` 与 `route_save_from_edit`，并在前端 `BlockIdExtension` / `TableIdExtension` 持久化 `data-docx-index` / `data-docx-protected` 与分裂去重，全量测试与治理审计通过。 |
| 2026-11-07 | v3.0 | 人类确认 内化 OOXML 引擎 架构融合与成熟编辑工具栏/画布高保真升级方案（「方案符合预期。开发实现」）：修复 `<w:body>` 顶层非可视书签/校对标记误判 `[复杂块]`、`styles.xml` 字节偏移与 `theme1.xml` 主题色/字体/关联字符样式（`w:link` + `w:basedOn`）继承链解析，实现 `Title` / `Subtitle` / `Heading` 与段落行距/段前段后/首行缩进/底纹/底边框/分页符的双向无损保真，并升级 `EditorToolbar` 与 `Editor` 画布为成熟 Office Ribbon 功能集。 |
| 2026-11-07 | v3.1 | 修复补齐样式继承与高保真往返：1）字符背景色解耦为标准 16 色 `<w:highlight>` 与自定义 RGB/主题色字符底纹 `<w:rPr><w:shd>`，同时前端扩展 TipTap Highlight 解析 `span[style]` 背景色并放宽 `Code` mark 排他性；2）段落背景色/底边框/行距/段间距/缩进完整双向写回与解析；3）标题字体全级次继承；4）单元格底纹解析支持 `w:themeFill`；5）全套 53 项 Rust doc 单元测试与 697 项前端测试全部通过。 |
