---
文档编号：PRV-EPUB-BOOK-01
文档状态：A
负责模块：WS（清单）+ PRV（打包）+ ED/WS 前端编排入口
文档职责：批次 3B2——工作区书籍清单 `.binder/book.json`、多章节 EPUB 3 打包、跨章资源隔离、封面/元数据、最小编排入口与实机验收
上游约束：ADU.md（§4 / §6）、ADP.md、A-WS-M-T-01（§4.1 / BR-WS-DATA-005）、A-PRV-M-T-01（§4ter / BR-PRV-DATA-005）、A-PRV-M-D-01（REQ-PRV-004）
直接承接：2026-12-05 人类《批次 3B2：多章节 EPUB 导出》任务指令
使用边界：不做 EPUB 阅读器/导入解析/自定义字体与复杂排版；不新增第三方依赖；不改 DOC 转换引擎
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — PRV-EPUB-BOOK-01

## 1. 用户可见症状

单文档 EPUB 导出只能一本书一章；长篇作者无法按章节顺序编排、填写书名/作者/语言、设置封面，也无法在文件树里手工配置书稿结构（竞品 Scrivener Compile 支持）。

## 2. 入口点

- 文件树头部「导出电子书（EPUB）」按钮 → `BookExportDialog`
- `ws.book_read` / `ws.book_save`（`src-tauri/src/workspace/routes.rs`）
- `prv.export_book`（`src-tauri/src/prv/routes.rs` → `prv::export_book`）

## 3. 相关规则

- `BR-WS-DATA-005`（书籍清单 schema/校验/原子读写）
- `BR-PRV-DATA-005`（无状态多章节打包契约）
- `BR-PRV-DATA-002`（导出失败态/原子）
- `BR-SYS-DATA-012`（前端格式与命令入口）
- `X-FORBID-004`（工作区守界）、`X-SHARED-003`（不做阅读器/排版）

## 4. 相关链路

`WS-FS`（清单）、`PRV-VIEW`（打包/导出）。不新增链路。

## 5. 生产者块

- `BR-WS-DATA-005-GUARD/IO-WS-WS-FS-020..024`（`workspace/book.rs`、`workspace/routes.rs`）
- `BR-PRV-DATA-005-IO/RB-PRV-PRV-VIEW-010..013`（`prv/epub.rs`、`prv/mod.rs`、`prv/routes.rs`）

## 6. 消费者块

`BookExportDialog`、`wsServiceBook`、`prvService.exportBook`、FileTree、ADUS。

## 7. 路径上的空规则块

无新增空规则块。

## 8. boundary 假设

- 清单不是文档：不进入编辑会话/时间轴/diff；写清单不触碰章节文件。
- PRV 无状态：章节 HTML/媒体目录由调用方给出；打包器不读清单。
- 目标 `.epub` 已存在时必须显式 overwrite；先写 `.tmp` 再原子替换。

## 9. 运行时假设

- `.binder` 目录可创建；工作区路径解析拒绝 `..`/绝对路径/符号链接。
- 章节经既有 `source_to_docx → docx_to_html` 转换；媒体目录布局与单章导出一致。

## 10. 疑似不变量破坏

- 章节顺序 = spine/nav 顺序；跨章同名图片不得覆盖；封面 `properties="cover-image"` 且 spine 首位。
- href/src 百分号编码后仍能定位 zip 内原始 UTF-8 条目。
- 不得把 `.epub` 变成可预览/可编辑格式。

## 11. 验证计划

1. `cargo test --lib prv`（多章 spine/nav、混合 md+docx、图片隔离、封面、编码、dcterms 边界）与 `workspace::book` 清单校验。
2. `npx tsc --noEmit` / `npm run build`；`WorkspaceUI` 编排/导出单测。
3. `governance:generate` + `governance:audit`（0 findings）。
4. Apple Books 实机导入含封面 + 4 章 + 图片的样例 EPUB，截图记录；epubcheck 不可用需说明。

## 文件范围结论

允许修改：

- `src-tauri/src/workspace/book.rs`（新增）、`src-tauri/src/workspace/mod.rs`、`src-tauri/src/workspace/routes.rs`
- `src-tauri/src/prv/epub.rs`、`src-tauri/src/prv/mod.rs`、`src-tauri/src/prv/routes.rs`、`src-tauri/src/lib.rs`
- `src/services/wsServiceBook.ts`（新增）、`src/services/prvService.ts`
- `src/components/ws/BookExportDialog.tsx`（新增）、`src/components/ws/FileTree.tsx`
- `src/components/ws/WorkspaceUI.test.tsx`
- `scripts/test_governance.test.mjs`（仅同步 WS 前端测试计数 57→59）
- `src/styles.css`
- `docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md`、`docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md`
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`、`docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）
- `.governance/issues/PRV-EPUB-BOOK-01.md`、`.governance/active_scope.json`

禁止修改：治理控制文档、`governance.config.json`、`.governance/test-governance.json`、`docs/research/**`、`cloud/**`、`site/**`、`src-tauri/src/ag/**`、`src-tauri/src/doc/**`、`src/components/ed/SheetEditor.tsx` / `PptxEditor.tsx` / `HtmlCanvasEditor.tsx`、`src/components/de/**`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类《批次 3B2》任务指令）
- `scope_reason`: 只新增清单契约、多章节打包与最小前端编排，不新增阅读器/导入/排版配置。

---

## Task Runtime Report — PRV-EPUB-BOOK-01

### 0. final_state

`READY`（实机验收部分通过，缺口见 §8）。清单、多章节打包、封面/元数据、URL 编码、原子落盘与文件树编排入口全部落地；审计 0 findings、构建通过。

### 1. changed_files

- `src-tauri/src/workspace/book.rs`（新增：schema/校验/原子读写）、`workspace/mod.rs`、`workspace/routes.rs`（`ws.book_read` / `ws.book_save`）
- `src-tauri/src/prv/epub.rs`（多章节打包重写：逐章 XHTML、按序 spine/nav、跨章图片哈希隔离、封面、URL 编码、原子写）、`prv/mod.rs`（`export_book` 编排）、`prv/routes.rs`（`prv.export_book`）、`lib.rs`（注册与分发）
- `src/services/wsServiceBook.ts`（新增）、`src/services/prvService.ts`（`exportBook`）
- `src/components/ws/BookExportDialog.tsx`（新增编排弹窗）、`src/components/ws/FileTree.tsx`（入口与通知）、`src/styles.css`
- `src/components/ws/WorkspaceUI.test.tsx`（+2 编排/导出用例）
- `scripts/test_governance.test.mjs`（WS 测试计数 57→59）
- `docs/01_modules/WS/A-WS-M-T-01_工作台技术设计.md`（§4.1 / `BR-WS-DATA-005` / `REQ-WS-013`）
- `docs/01_modules/WS/A-WS-M-D-01_工作台功能需求描述.md`（`REQ-WS-013`）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`（§4ter / `BR-PRV-DATA-005`）
- `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`（REQ-PRV-004 扩展）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）
- `.governance/issues/PRV-EPUB-BOOK-01.md`、`.governance/active_scope.json`

### 2. scope

- `mode`: explicit
- `status`: confirmed（人类《批次 3B2》指令）
- 说明：`scripts/test_governance.test.mjs` 仅改 WS 测试计数基线，用于吸收新增 2 个编排用例。

### 3. phase_gate

- `status`: passed
- `evidence`: 先落 WS §4.1 / PRV §4ter 契约与 `REQ-WS-013` / `REQ-PRV-004` 验收，再实现；未新增链路/TERM。

### 4. mapping_chain

- `status`: complete
- `evidence`: `BR-WS-DATA-005` → `ws.book_*` routes/service/dialog；`BR-PRV-DATA-005` → `write_book` / `export_book` / `prv.export_book`；测试覆盖顺序、隔离、封面、编码、UTC。

### 5. test_impact

- `direct_modules`: CORE, DOC, ED, PRV, SYS, WS
- `selection`: frontend-full + rust-full + tsc + audit

### 6. validation

- `cargo test --lib prv` # passed 13/13（含 4 个 EPUB 用例：多章 spine/nav、混合 md+docx、图片隔离/封面、编码+UTC 边界）
- `cargo test --lib workspace::book` # passed
- `npx tsc --noEmit` / `npm run build` # passed（39.17s）
- `npm run governance:generate` # passed（745 @GOV / 138 规则 / 263 REQ_MAP / 201 测试资产 / 1997 用例）
- `npm run governance:audit` # passed（0 findings / 0 failed checks）
- `WorkspaceUI.test.tsx` # 50/50 passed（含 2 个编排/导出用例）
- 全量前端：1160 passed / 13 failed；其中 11 为既有 `EditorControls` 工具栏用例（运行顺序敏感）、1 为 `test_governance` inventory 在并行满载下 10s 超时（单独运行通过）；相对批次 3 无新增确定性失败
- 全量 Rust：858 passed / 2 failed（`ag::verification` 既有，未改 AG）

### 7. stop_conditions

无。

### 8. 实机验收（Apple Books）

- 产物：`/var/folders/.../binder_epub_book_87701/book.epub`（4 章 + 封面 + 2 张章内图，跨章同名 `image1.png` 隔离）。
- `open -a Books <file>` 返回 0；Books 书库出现《测试书》，作者“作者”，缩略图为封面图（仓库 `.num-zoom.png` 的“2”），并记录 20% 阅读进度 → **封面属性与元数据被 Books 正确消费**。
- 限制：本会话未获 macOS 辅助功能/AppleScript 自动化授权，无法驱动 Books 翻页或截取阅读器正文；`epubcheck` 未安装且无 Java，未运行。因此“正文逐页渲染”未取得可视化证据，仅以包结构与 XHTML/OPF 良构断言佐证。
- 结论：**导入与封面/元数据实机通过；正文阅读器目视验收未完成**，需在有人工桌面会话时补一次。

### 9. unresolved_items

- 多书籍仅支持工作区根一本 `.binder/book.json`；章节排序为上/下移按钮（无拖拽）；封面从工作区图片中选择（无系统文件选择器）。
- nav 仅 h1/h2；章内 h3 不进目录；章标题取首个 h1（无 h1 时取章内首个标题，再退回文件名）。
- 跨章图片隔离按章序号+哈希；相同图片不跨章去重（可接受）。
- 清单读取对不存在的章节只做结构校验（允许打开后删改），保存时强制存在性校验。
- EPUB 阅读器逐页目视与 epubcheck 未完成（见 §8）。
- `test_governance` inventory 用例在并行满载下 10s 超时（单独运行通过），属既有测试预算问题。
