---
文档编号：PRV-EPUB-EXPORT-01
文档状态：A
负责模块：PRV（导出管线）+ DOC（既有转换复用）
文档职责：批次 3B——EPUB 3 单源导出（.md/.txt/.docx → .epub），链路归属 PRV，不做阅读器与多章节
上游约束：ADU.md（§4 / §6）、ADP.md、A-PRV-M-D-01（REQ-PRV-004）、A-PRV-M-T-01（新增 §4bis）、A-DOC-M-T-01（纯 Rust 转换链）
直接承接：2026-12-05 人类确认方案 B（EPUB 导出 · 单文档 v1）
使用边界：只扩展 `prv.export` 目标与前端导出入口；复用 DOCX→HTML 与 md/txt→docx 既有管线；不新增依赖、不写源文件
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — PRV-EPUB-EXPORT-01

## 1. 用户可见症状

长文档作者完成 `.md` / `.draft.docx` 后，只能导出 docx/html/md/txt/PDF，无法交付电子书；竞品（Scrivener Compile、Typora）均支持 EPUB 导出。

## 2. 入口点

- `prv.export`（`src-tauri/src/prv/routes.rs` → `prv::export`）
- 编辑器导出菜单：`src/components/ed/Editor.tsx` / `EditorToolbar.tsx` / `exportTargets.ts`
- 纯文本宿主导出菜单：`src/components/ed/PlainTextEditor.tsx`
- 原生 docx 预览工具栏：`src/components/prv/PrvToolbar.tsx` / `PrvPanel.tsx`

## 3. 相关规则

- `BR-PRV-DATA-002`（导出/转换与失败态）
- `BR-SYS-DATA-012`（格式能力单一真源：导出目标必须登记）
- `BR-DOC-DATA-001`（docx 双链分离；EPUB 复用 DOC 转换链，不新增引擎）
- `X-SHARED-003`（预览渲染器不自建排版；EPUB 只做导出，不做阅读器）

## 4. 相关链路

`PRV-VIEW`、`DOC-CONVERT`（复用）。不新增链路。

## 5. 生产者块

- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-009`（`src-tauri/src/prv/epub.rs::write_epub`）
- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001`（`prv::export` 目标分派扩展）

## 6. 消费者块

`PrvPanel` / `PrvToolbar`、`Editor` / `EditorToolbar`、`PlainTextEditor`、`prvService.exportDoc`、ADUS。

## 7. 路径上的空规则块

无新增空规则块；既有 `PrvToolbar`/`EditorToolbar` 未标注块不在本 Scope。

## 8. boundary 假设

- `prv.export` 的 `in=sourceFile | out=convertedFile | does_not=mutate_source` 不变；EPUB 分支只读源、写目标。
- `docx_to_html` 产出的媒体目录与 HTML 片段结构在本版可信；规整只做 XML 良构化与路径重写，不重排内容。
- `source_to_docx` 对 md/txt/html 的行为不变。

## 9. 运行时假设

- 目标目录可写；`zip` 0.6 支持 Stored/Deflated 与顺序写入。
- 失败时以 `PRV_EPUB_BUILD_FAILED` 返回，前端统一错误形状呈现。

## 10. 疑似不变量破坏

- 不得改写源文件；不得把 EPUB 当预览格式（`.epub` 仍为「不支持内置阅读」）。
- 不得新增第三方依赖（复用 zip/quick-xml/uuid）。
- 多章节不在本版，导出范围为单个源文件。

## 11. 验证计划

1. `cargo test --lib prv`（含 epub 包结构与 md→epub 端到端）
2. `npx tsc --noEmit` + `npm run build`
3. 定向前端：`systemRuntime`（导出目标登记）、`PrvToolbar`（docx 导出含 EPUB）、`EditorControls`（导出目标清单）
4. `npm run governance:generate` → `npm run governance:audit` 零新增

## 文件范围结论

允许修改：

- `src-tauri/src/prv/epub.rs`（新增）
- `src-tauri/src/prv/mod.rs`
- `src/types/fileFormats.ts`（`FileExportTarget` + `epub` 表项 + 导出目标）
- `src/components/ed/exportTargets.ts`
- `src/components/ed/EditorToolbar.tsx`
- `src/components/ed/Editor.tsx`
- `src/components/ed/PlainTextEditor.tsx`
- `src/services/prvService.ts`
- `src/components/prv/PrvToolbar.tsx`
- `src/components/prv/PrvToolbar.test.tsx`
- `src/components/ed/EditorControls.test.tsx`
- `src/services/systemRuntime.test.ts`
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`
- `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）
- `.governance/issues/PRV-EPUB-EXPORT-01.md`
- `.governance/active_scope.json`

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`.governance/test-governance.json`、`docs/research/**`、`cloud/**`、`site/**`、`src-tauri/src/ag/**`、`src-tauri/src/doc/**`（只调用不修改）、`src/components/de/**`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类在批次 3 选型中确认「B：EPUB 导出 · 单文档 v1（推荐）」）
- `scope_reason`: 只新增 EPUB 导出目标与前端入口，复用既有 DOC 转换与 zip，不新增依赖、不做阅读器/多章节。

---

## Task Runtime Report — PRV-EPUB-EXPORT-01

### 0. final_state

`READY`。EPUB 3 单源导出上线：`.md/.txt/.docx → .epub`，归 PRV `prv.export`，纯 Rust、零新依赖；包结构通过单测（mimetype Stored 首条、XHTML/OPF XML 良构、TOC、图片入包），失败原子回滚不留半成品。多章节与阅读器明确不在本版。

### 1. changed_files

- `src-tauri/src/prv/epub.rs`（新增：XHTML 规整、图片重写、标题/TOC、OPF/nav/CSS、zip 打包、2 个单测）
- `src-tauri/src/prv/mod.rs`（`mod epub`；`export` 目标增 `epub`；后端能力表增 epub 目标）
- `src/types/fileFormats.ts`（`FileExportTarget` 增 `epub`；md/txt/docx 导出目标增 epub；`.epub` 登记为「不支持内置阅读」）
- `src/components/ed/exportTargets.ts`（md/txt/docx 导出清单增 epub；html 源不提供）
- `src/components/ed/EditorToolbar.tsx` / `Editor.tsx`（导出类型与菜单支持 epub）
- `src/components/ed/PlainTextEditor.tsx`（纯文本宿主导出菜单支持 epub）
- `src/services/prvService.ts`（`prv.export` 格式类型增 epub）
- `src/components/prv/PrvToolbar.tsx`（原生 docx 预览导出菜单增 EPUB 元信息）
- `src/components/prv/PrvToolbar.test.tsx` / `EditorControls.test.tsx` / `systemRuntime.test.ts`（期望同步 + EPUB 目标登记断言）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`（§4bis + v2.4）
- `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`（REQ-PRV-004 + 变更记录）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）
- `.governance/issues/PRV-EPUB-EXPORT-01.md`、`.governance/active_scope.json`

### 2. scope

- `mode`: explicit
- `status`: confirmed（人类选型确认方案 B 单文档 v1）
- 无范围外业务改动；未改 `src-tauri/src/doc/**`（只调用既有转换）。

### 3. phase_gate

- `status`: passed
- `evidence`: 先补 PRV 技术设计 §4bis（归属、包契约、保真/损失）与 REQ-PRV-004 验收，再改代码；承接 `BR-PRV-DATA-002` / `BR-SYS-DATA-012`，未新增链路/状态机/TERM。

### 4. mapping_chain

- `status`: complete
- `evidence`: `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-009`（`write_epub`）→ `prv.export` 目标分派 → 前端导出入口；测试覆盖包结构与 md→epub 端到端。

### 5. test_impact

- `direct_modules`: AG, CORE, DE, DOC, ED, PRV, SYS
- `selection`: frontend-full + rust-full + tsc + audit

### 6. validation

- `cargo test --lib prv` # passed（11/11，含 2 个 EPUB 用例）
- `npx tsc --noEmit` / `npm run build` # passed（32.38s）
- `npm run governance:generate` # passed（733 @GOV / 136 规则 / 200 测试资产 / 1992 用例）
- `npm run governance:audit` # passed（0 findings / 0 failed checks）
- 定向前端：`systemRuntime` 26/26、`PrvToolbar` 27/27、`EditorControls -t 纯文本模式…` 1/1
- 全量前端：1163 passed / 8 failed，与批次 2 失败集合比对**无新增**（6 条既有失败已被并行工作修复）
- 全量 Rust：855 passed / 2 failed（`ag::verification` 既有；本次 +2 EPUB 用例）
- `npm run test:plan` # passed

### 7. stop_conditions

无。

### 8. unresolved_items

- **多章节**：未实现章节 manifest/排序/合集；当前为单源单章。多章节需要先定 manifest（如 `.binder/book.json`）再进 B2。
- **EPUB 校验**：未运行 epubcheck（环境无该工具、无网络）；仅做包结构断言 + `chapter.xhtml`/`content.opf` XML 良构解析。真实阅读器（Apple Books / Calibre）未实测。
- **保真损失**：不保留分页/页面设置/页眉页脚/批注/修订、复杂浮动对象与 EMF/WMF；单章不拆；无封面图与作者元数据；阅读器会覆盖部分字体字号。
- **媒体文件名**：OPF `href` 未做 URL 编码（空格/中文文件名理论上可能不合规）；当前 DOC 媒体名通常为 ASCII。
- **`dcterms:modified`**：用自实现的 UTC 换算生成，未加专门单测。
- **实机**：未在真实 WKWebView 点击导出菜单验证落盘（仅 Rust 管线 + jsdom 菜单测试）。
