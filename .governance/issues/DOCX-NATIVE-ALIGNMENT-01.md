---
文档编号：CORE-ISSUE-DOCX-NATIVE-ALIGNMENT-01
文档状态：A
负责模块：CORE
文档职责：DOCX 原生预览、BDocx 纯 Rust 编辑、LibreOffice/Pandoc 彻底切割与四重同步闭合修复 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-CORE-C-D-01_产品概述.md
直接承接：Phase 2–5 架构对齐与纯 Rust 原生 OOXML 实施工作包（分支 fix/docx-native-alignment）
使用边界：定义本次工作包的问题溯源、规则链路、@GOV 变更守恒、预期行为、验证命令与 Scope Lock；Phase 1 仅完成设计与文档对齐，confirmation 由人类确认 YES 后方可执行 Phase 2–5 代码改动
---

# Issue Trace — DOCX-NATIVE-ALIGNMENT-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-NATIVE-ALIGNMENT-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `READY` |
| `scope_mode` | `explicit` |
| `confirmation` | `YES` |
| `base_branch` | `fix/docx-native-alignment`（基线 `e8c364b`，遗留资产快照 tag `archive/lo-pandoc-legacy`） |
| `human_decisions` | `Q1–Q11`（含 `1a / 3a / 4b / 5a / 6a / 8a / 10a / 不开源 / 即时建草稿打开`）+ `裁决 1–6`（含 `2a 边框底纹框 / 2d 双向 OMML↔LaTeX`）+ Gate 确认：`confirmation=YES`、离线 MIT `katex`、根 `LICENSE` 专有闭源声明、授权更新 `APC §4.1`；SC-01 确认扩展 `src/services/edBlockOps.ts`、`git add -N packages/genoffice`，以及 Turn 10 收口扩展 **A1**（SQLite `Migration 21` `page_setup_json` 持久化与系统 IPC 回归：`db/mod.rs` / `ed/routes.rs` / `ipc/system_tests.rs` 及全量 20 处原生弹窗移除：`AgentPanel.tsx` / `AgentUI.test.tsx` / `TimelinePanel.tsx` / `FileTree.tsx` / `EditorToolbar.tsx` / `ImageMoveControls.tsx` / `tabsStore.ts` / `TabStrip.tsx` / `ShellComponents.test.tsx`）与 **A2**（同步 `README.md` / `APC` / `A-VAL-X-V-02` / `A-SYS-C-T-02` / `CLAUDE.md` / `LICENSE` / `GENOFFICE-NOTICE` / `.governance/*`，明确不改动 `A-SYS-C-T-01` 与 `ADU/ADP/AGENTS`） |

---

## Expected Behavior

完成 `.docx` / `BDocx` 四重同步（L1/L2/L3 规格 ↔ Rust 后端 ↔ React/TipTap 前端 ↔ `.governance/` 注册表）闭合修复，彻底剥离 LibreOffice/Pandoc 遗留耦合与 `.p1-spike/` 外部原型依赖：

1. **双轨语义严格闭环（`1a / 3a / 8a / Q7`）**：
   - **原生 `.docx`（`is_bdocx = false`）**：点击直接进入 `PRV` 只读原生流式分页预览（`DocxPreview.tsx` + 仓内 Git 跟踪的 `packages/genoffice/`），零 LO/Pandoc 调用；源原生 `.docx` 严格只读，任何保存/AI 写工具不得改写。预览工具栏与文件树 `[创建编辑草稿 / 打开编辑草稿]` 调用 `doc.create_draft(overwrite=false)` 即时创建并打开同目录 `{stem}.draft.docx`（若草稿已存在则直接打开、禁止静默覆盖；显式 `overwrite=true` 方可重建；拒绝以 `*.draft.docx` 或已有 `BDocx` 作为来源）。
   - **`BDocx`（`is_bdocx = true`）**：由 `.binder/bdocx_manifest.json` 登记或文件名严格以 `.draft.docx` 结尾（修复 `listing.rs` / `docService.ts` / `FileTreeNode.tsx` 中 `.includes(".draft.")` 误判）；直接进入 `ED` 富文本编辑，后端全程由纯 Rust 原生 OOXML 引擎 `native_docx` 读写；`update_bdocx_for_rename` 仅在 `had_old == true` 且新路径为 `.docx` 时保留 BDocx 身份（修复原生 `.docx` 重命名被意外晋升的漏洞）；`route_save_from_edit` 写前强制校验 `is_bdocx`。
   - **引用注入（`@xxx.docx`）**：`reference/routes.rs::route_ref_build_injection` 对 `.docx` 走纯 Rust `native_docx` 只读纯文本提取，消除 `read_to_string` 读 ZIP 失败。
2. **Pandoc / FontPlan / Lua / `reference.docx` 彻底切割（`裁决 4 & 6 / Q6 = 6A`）**：
   - 将 `.p1-spike/vendor/{docs-renderer,docx-engine,pptx-engine,GENOFFICE-LICENSE,GENOFFICE-NOTICE}` 迁入仓内受版本控制的 `packages/genoffice/`，补齐 `jszip` / `fast-xml-parser` / `utif2` 正式 npm 依赖，解除 `vite.config.ts` / `.gitignore` 对 `.p1-spike/` 的依赖。
   - `prv::export`（`md/txt ↔ docx`）改由纯 Rust 原生 OOXML 导入/导出模块实现，零 Pandoc 子进程；删除 `src-tauri/src/doc/{tool_runtime,pandoc_runtime,font_trace,docx_image_layout}.rs`、`src-tauri/resources/tools/**`、`preserve-styles.lua`、`reference.docx` 及 `scripts/{prepare,verify}_bundled_tools.sh`；移除 `lib.rs` 中 `doc::tool_runtime::initialize` 与 `package.json` `verify:bundled-tools` 钩子；清理 `docx_color.rs` / `docx_cell_shading.rs` / `edit_chain.rs` / `block_backfill.rs` / `ag/blocks.rs` 的 `BINDER_*` 短生命周期标记与 Pandoc 残留。
   - Binder 维持闭源：根 `package.json` 明确 `"license": "UNLICENSED"`，在 `packages/genoffice/` 保留 Apache-2.0 第三方声明（`GENOFFICE-LICENSE` / `GENOFFICE-NOTICE`），根 `LICENSE` 依人类确认处置；`tauri.conf.json` 配置严格离线 CSP（禁用外部脚本与外部字体请求）。
3. **编辑工具与 OOXML 双向真实保真（`裁决 2.1 (2a) / 2.2 (2d) / 2.3 / 3 (5A-5C) / 5 (10a) / Q3 / Q4 (4b)`）**：
   - 工具栏原「文本框」重命名为 **「边框底纹框（Callout）」**，实现 `border / background / padding / marginRight` ↔ 段落 4 边 `<w:pBdr> + <w:shd> + <w:ind w:left w:right>` 双向 OOXML 保真；外部原生真文本框（`<w:txbxContent>` / `<v:textbox>`）继续作为受保护只读对象（`data-docx-protected`），保存原样切片保留。
   - 补齐封面页（`<w:sdt>` cover + `<w:sectPr><w:titlePg/></w:sectPr>`，清除 `"等线 Light"` 硬编码）、生成目录（`TocBlock` ↔ `<w:sdt>` `TOC \o "1-3" \h \z \u` + `TOC1..9`）、双向页面设置 OOXML（`pgSz` / `pgMar` / `cols` / `background` / 简单 `header*.xml` / `footer*.xml` / 水印）与表格列宽（`colwidth` ↔ `tblGrid`/`tcW`）；纯本地视图态（标尺 / 网格线 / 格式标记 / 暗色纸张）留在 `edViewPrefsStore` 并在 UI 明确区分。
   - 实现 `omml <-> latex` 双向解析与序列化（`<m:oMath>` / `MathNode`），前端离线渲染器采用人类 Confirmation Gate 确认的离线 MIT `katex` 打包分发。
   - 修复 `EditorToolbar.tsx` `formatBrush`（支持标题、保留段边距与边框）与 `Editor.tsx` 固定 `"— 第 1 页 —"` 页脚及 `native_docx.rs` 固定页脚；移除 `Editor.tsx` / `EditorStatusBar.tsx` 遗留 `"正在转换文档…"` 旧文案。
   - 图片链（`5A`）增加工具栏工作区图片选择器直调 `doc.import_project_image`，原生 `<w:p><w:r><w:drawing>` 块级居中/左/右与 `<w:r><w:drawing>` 内联直写，废弃 `BINDER_IMAGE_LAYOUT_` 与 `docx_image_layout.rs`；保护态（`5B`）为 `w:ins/w:del/commentReference/footnoteReference/endnoteReference/txbxContent/drawing/mc:AlternateContent` 展示可读受保护徽章；预览底座（`5C`）增加字节/节点上限保护、`(relPath, fileSize, mtimeMs)` 缓存键与 `fontSubstitutions` 提示；运行时临时目录（`Q11`）统一收敛至 `app_data_dir/doc-runtime/{style-report,ag-snapshot,edit-media}`；会话级 `blockId`（`10a`）仍由 `block_backfill` 在重开时确定性重建，不向 OOXML XML 写入 `data-block-id`。

---

## 1. 用户可见症状

1. **文档语义、构建资源与真实架构严重撕裂**：设计文档长期宣称已纯 Rust 原生，但代码库仍打包约 188.6 MB GPL Pandoc 二进制并保留 `tool_runtime.rs` / `pandoc_runtime.rs` / `font_trace.rs` / `preserve-styles.lua` / `reference.docx` / `verify_bundled_tools.sh`，导致每次打开仍初始化旧工具链且 `prv::export`（`md/txt ↔ docx`）及部分测试仍依赖 Pandoc。
2. **双轨身份与只读边界存在漏洞**：`*.draft.` 子串匹配过宽、原生 `.docx` 重命名后被 `update_bdocx_for_rename` 错写进 `.binder/bdocx_manifest.json`、预览创建草稿无条件覆盖既有草稿、`route_save_from_edit` 缺少保存前 `is_bdocx` 强制守卫、`reference/routes.rs` 用 UTF-8 读取二进制 `.docx` 导致 `@xxx.docx` 失败。
3. **预览底座未受控入仓且 UI 存在半伪功能**：`DocxPreview` / `PptxPreview` 直接从 `.gitignore` 忽略的 `.p1-spike/` 导入核心解析与分页引擎；编辑器工具栏存在「文本框」实为段落边框底纹、「格式刷」对标题不生效且剥离边框、固定 `"— 第 1 页 —"` 页脚、公式/封面/目录/页面设置与表格列宽 OOXML 双向未闭环、临时目录散落系统 `temp_dir()`。

---

## 2. 入口点

| # | 入口 | 位置 | 说明 |
|---|---|---|---|
| E1 | 应用启动初始化 | `src-tauri/src/lib.rs::run` | 移除 `doc::tool_runtime::initialize(&app.handle())`，初始化 `app_data_dir/doc-runtime` 收敛根目录 |
| E2 | 草稿创建与 BDocx 身份判定 | `src-tauri/src/doc/routes.rs::route_create_draft`、`src-tauri/src/workspace/listing.rs`（`is_draft_bdocx_rel` / `update_bdocx_for_rename`）、`src/services/docService.ts`、`src/components/ws/{FileTree,FileTreeNode}.tsx`、`src/components/prv/{PrvPanel,PrvToolbar}.tsx` | `doc.create_draft(overwrite=false)` 即时创建/打开 `*.draft.docx`；严格 `.draft.docx` 与重命名身份守恒 |
| E3 | BDocx 打开 / 恢复 / 保存 / 样式报告 | `src-tauri/src/doc/routes.rs`（`route_open_for_edit` / `route_restore_edit_media` / `route_save_from_edit` / `route_get_style_report`）、`src-tauri/src/doc/edit_chain.rs`、`src-tauri/src/doc/native_docx.rs`、`src-tauri/src/doc/image_media.rs` | `route_save_from_edit` 增加 `is_bdocx` 写前硬校验；纯 Rust OOXML 双向（`Callout` / `TocBlock` / `omml` / `sectPr` / `tblGrid` / 原生图片）；临时目录迁入 `app_data_dir/doc-runtime/` |
| E4 | 原生 `.docx` / `.pptx` 只读预览与导出 | `src/components/prv/{docxEngineBridge.ts,DocxPreview.tsx,pptxEngineBridge.ts,pptxSlideRenderer.tsx,pptxChartRenderer.tsx}`、`src-tauri/src/prv/mod.rs::export`、`packages/genoffice/**` | `.p1-spike/vendor/*` 迁入 `packages/genoffice/`；`DocxPreview` 增加资源上限、缓存键与字体回退提示；`prv::export` 纯 Rust 化 |
| E5 | `@xxx.docx` 引用内容提取与 Agent 投影 | `src-tauri/src/reference/routes.rs::route_ref_build_injection`、`src-tauri/src/ag/{blocks.rs,bdocx_capabilities.rs,edit_support.rs}`、`src-tauri/resources/bdocx-agent-capabilities.json` | `.docx` 引用改走 `native_docx` 纯文本提取；`ag/blocks.rs` 临时目录收敛及移除 `pandoc_available` 测试依赖；同步 Agent 结构化能力清单 |
| E6 | 编辑器 UI / TipTap 扩展 / 视图偏好 | `src/components/ed/{Editor.tsx,EditorToolbar.tsx,EditorStatusBar.tsx}`、`src/components/ed/extensions/{index.ts,BlockIdExtension.ts,ResizableImage.ts,...}`、`src/store/edViewPrefsStore.ts`、`src/styles.css` | `边框底纹框（Callout）`、真实公式/目录/封面/页面设置/图片选择器、修复格式刷与动态页脚、保护态徽章与清晰本地视图边界 |
| E7 | 安全策略与构建配置 | `src-tauri/tauri.conf.json`、`package.json`、`vite.config.ts`、`LICENSE`、`scripts/*` | 配置严格离线 `csp`；删除 `verify:bundled-tools` 及 Pandoc/Lua/`FontPlan`/`reference.docx`；闭源许可证对齐 |

---

## 3. 相关规则

| 规则 / 约束 | 约束内容 | 本次影响 |
|---|---|---|
| `BR-DOC-DATA-001` | 双链分离（只读预览链与 BDocx 纯 Rust 原生 OOXML 编辑链互不混淆）、本地不上行、异常明确报错 | 删除 `tool_runtime.rs` / `pandoc_runtime.rs` / `font_trace.rs` 的 6 个旧 `@GOV` 块后，`BR-DOC-DATA-001` 仍由 `doc/convert.rs`、`doc/native_docx.rs`、`doc/edit_chain.rs`、`prv/mod.rs`、`reference/routes.rs` 及对应 `// covers: BR-DOC-DATA-001` 完整承接，零外部子进程 |
| `BR-DOC-DATA-002` | OOXML 样式子集分级与双向保真；`StyleReport` 如实告知未恢复/受保护项 | 扩展 `native_docx` 与 `style_subset.rs` 支持 Callout（`pBdr/shd/ind`）、封面（`sdt/titlePg`）、目录（`sdt/TOC`）、`omml <-> latex`、页边距/分栏/底色/简单页眉页脚/水印、表格列宽与原生图片 `<w:drawing>`；废除 `BINDER_*` 短标记 |
| `BR-DOC-DATA-003` | 转换层 `blockId` 确定性重建兜底 | 保持会话级 `block_backfill` 与 `data-docx-index` 溯源，不在 OOXML XML 持久化 `data-block-id`（`10a`） |
| `BR-DOC-STATE-001` | `SM-DOC-01` 转换与保存生命周期 | 打开/保存失败不破坏原文件；`doc.create_draft(overwrite=false)` 不静默覆盖既有草稿 |
| `BR-ED-DATA-001` / `002` / `003` / `007` | `blockId` 锚定、ED 归编辑/DOC 归转换、受控图片与页面几何、表格结构 | 修复 `formatBrush`、动态页脚、列宽持久化与图片选择器；新增 `TocBlock` / `Callout` / `MathNode` 保持稳定 `blockId` |
| `BR-PRV-DATA-001` / `002` | 预览只读硬边界、`PRV-VIEW` 管线归属与工作区内导出 | 原生 `.docx` 恒走 `PRV` + `packages/genoffice/`，`prv::export` 纯 Rust 化且输出限 workspace |
| `BR-WS-DATA-001` / `PERSIST-001` | workspace 边界、原生 `.docx` 保护、`BDocx` 清单与原子保存 | 修复 `is_draft_bdocx_rel`（strict `.draft.docx`）与 `update_bdocx_for_rename`（仅 `had_old` 保留） |
| `BR-REF-DATA-001` / `002` / `VERIFY-001` | `@mention` 锚定校验与可读载荷组装 | `@xxx.docx` 走纯 Rust `native_docx` 提取，保持只读不升级写权限 |
| `BR-AG-DATA-001` / `005` / `BR-SYS-DATA-006` | `BDocx` 代理能力清单与受限投影 | `ag/blocks.rs` 临时目录迁移及测试脱钩 Pandoc；同步扩展 `bdocx_capabilities` |
| `X-SEQ-002` / `004`、`X-FORBID-004` / `005` / `006` | 统一 IPC、二进制解析归后端、文件写盘经 WS、状态/重编辑守界 | 强化 `route_save_from_edit` 的 `is_bdocx` 检查与运行期目录隔离 |

---

## 4. 相关链路

```
PRV-VIEW（原生 .docx 只读预览 / doc.create_draft / 纯 Rust prv::export）
  ──▶ DOC-CONVERT（纯 Rust native_docx 读写 / edit_chain / image_media / omml / style_report）
  ──▶ ED-EDIT（TipTap 真实工具与扩展 / edViewPrefsStore / Callout / MathNode / TocBlock / PageSetup）
  ──▶ WS-FS & WS-SAVE（strict *.draft.docx / bdocx_manifest 重命名守恒 / save_atomic_sm）
  ──▶ DE-DIFF & AG-TURN & REF-INJECT（BDocx 能力同步 / ag_snapshot 收敛 / @xxx.docx 提取）
  ──▶ IPC-CALL（命令路由、app_data_dir/doc-runtime 与离线 CSP 安全边界）
```

---

## 5. 生产者块

| `@GOV` codes | 位置 | 备注（Phase 2–5 变更策略） |
|---|---|---|
| `BR-DOC-STATE-001-RB-DOC-DOC-CONVERT-001`、`BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001` | `src-tauri/src/doc/convert.rs` | 更新 `ConvertTool::Pandoc` → `NativeOoxml`，持续作为 `BR-DOC-DATA-001` 生产块 |
| `BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-016/004/021`、`BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-016/021` | `src-tauri/src/doc/edit_chain.rs` | 删除 `resolve_resource` 与 Pandoc 条件测试；新增纯 Rust `md/txt ↔ docx` & `BR-DOC-DATA-001` 声明与单测 |
| `BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-017/018/019/020`、`BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-018/019` | `src-tauri/src/doc/native_docx.rs` | 扩展 OOXML 双向、纯文本提取（供 REF）、`omml <-> latex`、纯 Rust `md/txt ↔ docx` 及 `BR-DOC-DATA-001` 本地零子进程守卫 |
| `BR-DOC-DATA-003-DATA-DOC-DOC-CONVERT-011/003`、`BR-DOC-DATA-003-GUARD-DOC-DOC-CONVERT-015` | `src-tauri/src/doc/block_backfill.rs` | 保留会话级确定性 `blockId` 重建（`10a`），清理注释中的 Pandoc 表述 |
| `BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-001/002` | `src-tauri/src/doc/style_subset.rs` | 同步 Callout/Toc/Formula/PageSetup 样式子集分级与报告 |
| `BR-DOC-DATA-002-*-009/011/012/013/014/015`、`BR-WS-DATA-001-*-011/015` | `src-tauri/src/doc/image_media.rs` | `edit_media_dir` 收敛至 `app_data_dir/doc-runtime/edit-media` |
| `BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-002` | `src-tauri/src/doc/tool_runtime.rs` | **计划退役删除**（移除包内 Pandoc / FontPlan 运行时） |
| `BR-DOC-DATA-001-DATA-DOC-DOC-CONVERT-012`、`BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-001/002` | `src-tauri/src/doc/pandoc_runtime.rs` | **计划退役删除**（改为纯 Rust OOXML 实现并入 `doc::native_docx` / `doc::export`） |
| `BR-DOC-DATA-001-DATA-DOC-DOC-CONVERT-006/007` | `src-tauri/src/doc/font_trace.rs` | **计划退役删除**（FontPlan 随 LO/Pandoc 体系一起退出仓库） |
| `BR-DOC-DATA-002-DATA-DOC-DOC-CONVERT-008`、`BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-006/007` | `src-tauri/src/doc/docx_cell_shading.rs` | 剥离 `BINDER_CELL_SHADING_` 短生命周期标记及旧 `@GOV` 描述，对齐纯 `native_docx` 原生 `w:shd` 处理或清理退役辅助 |
| `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001/002/003` | `src-tauri/src/prv/mod.rs` | `export` 断开 `pandoc_runtime`，改为纯 Rust `doc` 导入/导出 |
| `BR-WS-DATA-001-EFFECT-WS-WS-FS-008`、`BR-WS-DATA-001-QUERY-WS-WS-FS-002/005/006` | `src-tauri/src/workspace/listing.rs` | 修正 `is_draft_bdocx_rel` 与 `update_bdocx_for_rename`（仅 `had_old` 且 `.docx` 时保留） |
| `BR-REF-DATA-002-API-REF-REF-INJECT-004`、`BR-REF-VERIFY-001-API-REF-REF-INJECT-004` | `src-tauri/src/reference/routes.rs` | `.docx` 引用读取改为 `doc::native_docx` 纯文本提取 |
| `BR-ED-DATA-001-DATA-ED-ED-EDIT-001/002`、`BR-ED-DATA-003-*-ED-ED-EDIT-020/026` | `src/components/ed/extensions/{BlockIdExtension,TableIdExtension,ResizableImage}.ts`、`src/services/docService.ts` | 保持 block/table/image 锚定与 `isDocxEditable` strict `.draft.docx` |

---

## 6. 消费者块

| `@GOV` / 消费者位置 | 消费内容 |
|---|---|
| `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003`、`BR-PRV-DATA-001/002-RB-PRV-PRV-VIEW-004/005`（`src/components/prv/{PrvPanel,PrvToolbar,DocxPreview}.tsx`、`docxEngineBridge.ts`） | 消费仓内 `packages/genoffice/`；执行只读 `.docx` 预览、字节/节点保护、缓存、字体回退提示与 `doc.create_draft(overwrite=false)` |
| `src-tauri/src/doc/routes.rs`（`route_create_draft` / `route_open_for_edit` / `route_save_from_edit` / `route_get_style_report`）、`src-tauri/src/workspace/routes.rs`、`src-tauri/src/de/routes.rs` | 消费 `native_docx` / `edit_chain` / `is_bdocx`；确保草稿创建/复用、保存前 `is_bdocx` 校验与运行时目录收敛 |
| `BR-AG-DATA-001-QUERY-AG-AG-TURN-010`、`BR-DOC-DATA-003-QUERY-AG-AG-TURN-010`（`src-tauri/src/ag/blocks.rs`）及 `src-tauri/src/ag/bdocx_capabilities.rs` | 消费纯 Rust 只读快照、新 `app_data_dir/doc-runtime/ag-snapshot` 与对齐后的结构化能力清单 |
| `src/components/ed/{Editor.tsx,EditorToolbar.tsx,EditorStatusBar.tsx}`、`src/components/ws/{FileTree,FileTreeNode}.tsx`、`src/store/edViewPrefsStore.ts` | 消费双轨状态、`边框底纹框（Callout）`、真实公式/目录/封面/页面设置/图片选择器、动态页脚与修复后的格式刷 |

---

## 7. 路径上的空规则块

经全路径扫描（`src-tauri/src/{doc,prv,reference,workspace,ag,de}/` 与 `src/components/{ed,prv,ws}/`、`src/services/docService.ts`、`src/store/`），路径上不存在未分类或新增的 `rules: []` 块，无需新增 `triage` 记录；Phase 2–5 若新增独立导出纯函数/服务块，须按 ADU §4.3/§5.2 规范补齐 `@GOV`（或履行 `triage` 判断）并通过 `governance:audit`。

---

## 8. boundary 假设

路径涉及的 `@GOV` 块经核查未声明显式 `lifecycle_assumption=` 或 `document_snapshot=` 键值对；按各 `boundary:` 声明的等价边界核验如下：

| 相关 `@GOV` boundary 声明 | 边界语义 | 本次修改后是否成立 |
|---|---|---|
| `BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001`（`convert.rs`） | `in=convertChainDependency \| out=toolPermitOrUnifiedError(missingDepNoSilentDegrade)` | **成立**（将 `ConvertTool::Pandoc` 调整为 `ConvertTool::NativeOoxml`，仍保持编辑链与预览链双链隔离、失败明确报错） |
| `BR-DOC-DATA-002/003-IO-DOC-DOC-CONVERT-016/004/021`（`edit_chain.rs`、`native_docx.rs`） | 原生 OOXML 解析、空白创建与按 `data-docx-index` 手术式局部 Patch；不泄露本地路径，保存失败原文件不变 | **成立**（并补全 `Callout`/`Toc`/`omml`/`sectPr`/`tblGrid`/原生图片与 `is_bdocx` 写前守卫；`10a` 维持会话级 `blockId`，不写入 OOXML） |
| `BR-PRV-DATA-001/002-RB-PRV-PRV-VIEW-004/005` & `GUARD-003`（`PrvPanel`/`PrvToolbar`/`DocxPreview`/`prv/mod.rs`） | 预览严格只读、`ZeroLibreOffice`、`does_not=expose_edit_commands_or_close_tool`、`export` 守界 workspace 内且仅纯 Rust `md/txt ↔ docx` | **成立**（迁移 `.p1-spike/vendor/` 到 `packages/genoffice/`、`prv::export` 脱离 Pandoc，不改变只读与落点约束） |
| `BR-REF-DATA-002/VERIFY-001-API-REF-REF-INJECT-004`（`reference/routes.rs`） | 读取**读取时点**内容组装 data-only `RefInjection`，不升级写权限 | **成立**（`.docx` 改走纯 Rust 只读提取，仍只产生 data-only 上下文） |
| `BR-ED-DATA-003-RB/EFFECT-ED-ED-EDIT-026`（`docService.ts`） | 仅稳定相对 `mediaRef` 进 `LogicalState`，`asset://` 不落盘，本地缓存路径不进模型上下文 | **成立**（且工具栏图片选择器直接复用 `doc.import_project_image` 受控管线） |

---

## 9. 运行时假设

路径 `@GOV` 块未声明显式 `caller_context=` 或 `runtime_guard=` 字段；按实际运行时前条件与不变量核验如下：

| 运行时前条件 / 守卫 | 约束要求 | 本次修改影响 |
|---|---|---|
| **零外部子进程离线运行** | 编辑/预览/导出/引用提取全程进程内本地执行，无 LibreOffice / Pandoc 子进程、无外网请求 | **强化成立**：删除 Pandoc 二进制、Lua/`reference.docx`/`font-plan.json` 及初始化流程，并在 `tauri.conf.json` 配置严格离线 CSP |
| **双轨与重命名身份守恒** | `is_bdocx` 仅来自 `.binder/bdocx_manifest.json` 或 strict `*.draft.docx`；原生 `.docx` 绝不静默升级为可编辑或被写入 | **修复漏洞后成立**：消除 `update_bdocx_for_rename` 错写、`*.draft.` 误匹配与 `route_save_from_edit` 漏检 |
| **包内前端资产完整性** | 预览引擎不再依赖 `.gitignore` 忽略的 `.p1-spike/` 或未声明 `jszip` 等第三方包 | **成立**：迁入 Git 跟踪的 `packages/genoffice/` 并在 `package.json` 显式声明依赖 |
| **运行期临时目录生命周期** | 编辑媒体、样式报告与 Agent 只读快照目录隔离可控、可清理 | **改进成立**：统一收敛到 `app_data_dir/doc-runtime/{edit-media,style-report,ag-snapshot}` |

---

## 10. 疑似不变量破坏

1. **删除 `tool_runtime.rs` / `pandoc_runtime.rs` / `font_trace.rs` 导致的 `BR-DOC-DATA-001` 承载转移**：
   - 删除此三文件会移除 6 个历史 `@GOV` 块与对应 Pandoc/FontPlan 测试。若不及时在 `native_docx.rs` / `edit_chain.rs` / 纯 Rust 导出模块补足 `BR-DOC-DATA-001` 生产 `@GOV` 块及 `// covers: BR-DOC-DATA-001` 测试，会导致 `governance:audit` 报 `OWNER_MISSING` 或测试覆盖缺口。
   - **对策**：Phase 2–5 删旧同时在纯 Rust 双链隔离、纯 Rust `md/txt ↔ docx` 导出及 `reference` 读取路径补全 `BR-DOC-DATA-001` `@GOV` 块与测试，并运行 `npm run governance:generate && npm run governance:audit`。
2. **`docx_cell_shading.rs` 旧 `BINDER_CELL_SHADING_` 标记依赖**：
   - 目前 3 个 `BR-DOC-DATA-002` 块指向 Pandoc 短生命周期标记逻辑；若在清理 `BINDER_*` 时直接删除文件需同步确保 `native_docx.rs` 与对应单测承接 `TERM-DOC-005`（防止 `TERM_ORPHAN` 与测试减少）。
3. **测试文件预算与既有清点计数（`.governance/test-governance.json` & `scripts/test_governance.test.mjs`）**：
   - 各模块 `baseline_frontend_test_files` 冻结增长，且 `scripts/test_governance.test.mjs` 断言 `ED=250`、`PRV=24`、`WS=42` 等具体前端用例数。
   - **对策**：Phase 2–5 新增前端测试全部合入既有测试文件，不擅自增删测试文件数量；更新用例后经真实全量测试通过同步维护 `scripts/test_governance.test.mjs` 与 `.governance/product-capability-registry.json`（需 `product:test` / `test:governance` 验证）。
4. **`A-CORE-C-P-01_APC.md` §4.1 授权边界**：
   - `APC` 修改须人类显式确认，Phase 1 未提前改动，待 Confirmation Gate 一并请求授权后在 Phase 2 同步 `DOC | 纯 Rust 原生 OOXML 转换引擎`。

---

## Validation Commands

> 说明：以下为 **Phase 2–5 代码改动完成后**必须实际运行并留存输出的验证命令清单；Phase 1 仅完成 `DOC_ONLY` 治理/设计审计与 `test:plan` 干跑。

```bash
# 1. 派生视图与治理全量只读审计（含 --issue Scope 核验）
npm run governance:generate
npm run governance:audit -- --issue .governance/issues/DOCX-NATIVE-ALIGNMENT-01.md
npm run test:governance
npm run product:generate
npm run product:audit
npm run product:test

# 2. 按实际 changed_files 执行变更影响计划与定向+全量测试
npm run test:plan -- --files [actual_changed_files]
npm run test:related -- --files [actual_changed_files]

# 3. 完整类型、前端、Rust 与桌面构建验证
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run test:full
npm run build

# 4. G5 真实 OOXML 语料 + macOS Tauri WKWebView 人工交互验收（自动化不替代）
#    - Word / WPS 生成复杂样本（标题/多级列表/边框底纹框 Callout/封面/目录/OMML公式/合并底纹表格/页眉页脚水印分栏/修订批注脚注文本框受保护对象/图片）
#    - 真实窗口验证：原生 .docx 只读预览 -> 创建/复用 *.draft.docx -> 编辑保存重开回环；@xxx.docx 引用；offline CSP 无外网请求
```

---

## 11. 验证计划与 Scope Lock

1. **测试覆盖与断言重点**：
   - Rust：`doc::*` 全量单测（含 `native_docx` 双向 `Callout/Toc/Cover/Omml↔LaTeX/SectPr/TableColWidth/NativeDrawing/md↔docx/doc.create_draft(overwrite=false)`、`route_save_from_edit` 的 `is_bdocx` 守卫、`update_bdocx_for_rename` 守恒、`@xxx.docx` 引用纯文本提取、`ag/blocks` 无 Pandoc 快照、`app_data_dir/doc-runtime/` 路径）及 `src-tauri/tests/core_chain.rs`；新增/保持 `// covers: BR-DOC-DATA-001/002/003`、`BR-REF-DATA-002`、`BR-WS-DATA-001`、`BR-PRV-DATA-002`。
   - Frontend：合并至既有 `docService.test.ts`、`PrvToolbar.test.tsx`、`prvRuntime.test.ts`、`EditorControls.test.tsx`、`EditorExtensions.test.ts`、`edRuntime.test.ts`、`edOperations.test.ts`、`WorkspaceUI.test.tsx`、`workspaceRuntime.test.ts`（strict `.draft.docx`、草稿即时创建与复用、格式刷、动态页脚、边框底纹框、公式、目录、封面、页面设置、图片选择器、`DocxPreview` 字节上限与缓存键、零 Pandoc/LO 残留）。
2. **链路日志与运行时状态验证**：
   - 验证 `SM-DOC-01` 广播序列（`Idle -> OpenConverting -> Ready -> SaveConverting -> Ready`）、`doc.create_draft` 冲突保护与 `[prv-docx]` / `StyleReport` 日志完整输出。
3. **triage 与产品能力台账**：
   - 确保 `triage` 无未分类 `rules: []`；Phase 5 更新 `.governance/product-capability-registry.json` 并执行 `product:generate` / `product:audit` / `product:test`。

```yaml
task_type: CODE_CHANGE
governance_phase: VALIDATION
status: READY
scope_mode: explicit
confirmation: YES
allowed_files:
  - packages/genoffice/** # 仓内正式托管原 .p1-spike/vendor/{docs-renderer,docx-engine,pptx-engine,GENOFFICE-*}
  - package.json # 新增 jszip/fast-xml-parser/utif2 与公式依赖、license=UNLICENSED、移除 verify:bundled-tools
  - package-lock.json # 锁定新增前端依赖版本
  - vite.config.ts # 移除 .p1-spike 测试排除规则并适配 packages/genoffice 别名/构建
  - tsconfig.json # 如有需要适配 packages/genoffice 路径解析
  - .gitignore # 清理过时 pandoc/*/pandoc、libreoffice 占位说明与 .p1-spike 状态
  - LICENSE # 按人类确认处置闭源版权声明及第三方开源许可清单
  - README.md # Turn 10 A2 授权同步架构、安装构建、纯 Rust DOCX/BDocx 与 GenOffice 说明
  - CLAUDE.md # Turn 10 A2 授权同步至 AGENTS.md v1.15 口径
  - .p1-spike/** # 迁移 vendor 后清理/对照（被 gitignore 忽略）
  - packages/genoffice/GENOFFICE-NOTICE # 完整保留上游 Mainfunc/Unicode 声明并追加 Binder 裁剪子集裁剪附注（Addendum）
  - src-tauri/Cargo.toml # 如有轻量 Rust crate 调整
  - src-tauri/Cargo.lock # 锁定 Rust 依赖
  - src-tauri/tauri.conf.json # 增加严格离线 CSP、移除 pandoc 资源声明依赖
  - src-tauri/src/lib.rs # 移除 doc::tool_runtime::initialize、配置 app_data_dir/doc-runtime 收敛
  - src-tauri/src/db/mod.rs # Turn 10 A1 授权：Migration 21 为 ed_session_snapshots 增加 page_setup_json 持久化列
  - src-tauri/src/ed/routes.rs # Turn 10 A1 授权：读写 ed_session_snapshots.page_setup_json
  - src-tauri/src/ipc/system_tests.rs # Turn 10 A1 授权：bdocx_snapshot_persists_and_restores_page_setup_through_ipc 系统 IPC 回归测试
  - src-tauri/src/doc/** # 删除 tool_runtime/pandoc_runtime/font_trace/docx_image_layout；升级 native_docx/edit_chain/convert/routes/image_media/style_subset/block_backfill/cell_shading/color 及纯 Rust 导出
  - src-tauri/src/prv/** # prv::export 改为纯 Rust DOC 导入/导出链，彻底断开 pandoc_runtime
  - src-tauri/src/reference/** # @xxx.docx 引用读取改走 native_docx 纯文本提取
  - src-tauri/src/workspace/** # strict *.draft.docx 识别、update_bdocx_for_rename 守恒与 BDocx 路径校验
  - src-tauri/src/ag/** # ag/blocks 临时目录收敛与移除 pandoc_available 测试耦合、bdocx_capabilities 同步、OpenDocSnapshot page_setup
  - src-tauri/src/de/** # 检查新建 BDocx、diff accept page_setup/media_dir 与结构化能力衔接
  - src-tauri/tests/** # core_chain 集成测试覆盖纯 Rust BDocx 与双轨链路
  - src-tauri/resources/** # 删除 tools/**、preserve-styles.lua、reference.docx；同步 bdocx-agent-capabilities.json
  - scripts/prepare_bundled_tools.sh # 废弃删除 Pandoc 下载准备脚本
  - scripts/verify_bundled_tools.sh # 废弃删除 Pandoc/FontPlan 构建校验脚本
  - scripts/test_governance.test.mjs # 同步新增测试后的模块动态测试用例断言数
  - src/components/prv/** # 切换 packages/genoffice；DocxPreview 上限/缓存键/字体提示/KaTeX OMML/vMerge；PrvPanel/PrvToolbar 即时草稿流程与统一文案
  - src/components/ed/** # 边框底纹框（Callout）、公式/目录/封面/页面设置/图片选择器、修复 formatBrush/动态页脚、清理旧转换文案与原生 prompt/alert/confirm、扩展/控件测试
  - src/components/ag/AgentPanel.tsx # Turn 10 A1 授权：移除 window.confirm/alert，改为内联非原生确认/反馈
  - src/components/ag/AgentUI.test.tsx # Turn 10 A1 授权：同步非原生删除会话确认测试断言
  - src/components/ws/FileTree.tsx # 草稿即时创建/打开衔接；移除 10 处 window.alert/confirm
  - src/components/ws/FileTreeNode.tsx # strict *.draft.docx 识别与统一草稿文案
  - src/components/ws/TimelinePanel.tsx # Turn 10 A1 授权：移除 window.confirm/alert，改为内联非原生确认/错误提示
  - src/components/ws/WorkspaceUI.test.tsx # 文件树 BDocx 与草稿入口回归测试
  - src/components/shell/TabStrip.tsx # Turn 10 A1 授权：脏标签关闭内联非原生确认UI
  - src/components/shell/ShellComponents.test.tsx # Turn 10 A1 授权：TabStrip 脏标签关闭非原生确认回归测试
  - src/services/docService.ts # strict *.draft.docx、createDocxDraft(overwrite) 与项目图片直调
  - src/services/docService.test.ts # DOC 服务层双轨与草稿冲突/重建单测
  - src/services/edService.ts # 编辑器打开/保存与 BDocx 能力对齐、pageSetup 持久化传递
  - src/services/edBlockOps.ts # 5B 受保护 DOCX 节点阻止 Agent delete_node/replace_node 并置空写能力
  - src/services/edImageOps.ts # 受控图片布局与原生 drawing 对齐
  - src/services/edStyleOps.ts # Callout/段落边框底纹与样式操作对齐
  - src/services/edTableOps.ts # 表格列宽/底纹与 Agent 结构化操作对齐
  - src/services/edRuntime.test.ts # 编辑/保存/重开回环测试
  - src/services/edOperations.test.ts # 样式/表格/图片操作测试
  - src/services/prvService.ts # 预览与导出服务对接纯 Rust 后端
  - src/services/prvRuntime.test.ts # 预览缓存/导出回归测试
  - src/services/workspaceRuntime.test.ts # 工作区清单与重命名守恒回归测试
  - src/services/referencePayload.test.ts # .docx 引用载荷回归测试
  - src/store/edViewPrefsStore.ts # 澄清纯本地视图态与 OOXML 文档级页面设置边界
  - src/store/edStore.ts # 文档级 pageSetup / 保护态元数据状态同步
  - src/store/edState.test.ts # store 状态测试
  - src/store/tabsStore.ts # Turn 10 A1 授权：移除 globalThis.confirm，改为 pendingCloseTabId 非原生状态机守卫
  - src/store/systemState.test.ts # Turn 10 A1 授权：tabsStore 非原生脏标签关闭守卫测试
  - src/styles.css # Callout/Toc/Math/保护态徽章/预览/内联确认条与完整 @media print/@ed-cols-4/@ed-dark-page 样式
  - src/main.tsx # 离线公式样式引入（katex/dist/katex.min.css）
  - docs/00_core/A-CORE-C-P-01_APC.md # 仅在人类明确授权后更新 §4.1 DOC 职责描述与 §8 测试基线（A2）
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 自动派生刷新
  - docs/00_core/generated/** # product:generate 自动派生刷新
  - docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md # Turn 10 A2 授权同步（剔除 Pandoc/LO，仅 BDocx 纯 Rust 编辑/G5 待验）
  - docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md # Turn 10 A2 授权同步（对齐纯 Rust OOXML / GenOffice / 统一草稿入口）
  - .governance/product-capability-registry.json # 同步对齐原生预览与 BDocx 能力变体及测试证据
  - .governance/test-governance.json # 适配 packages/genoffice 映射并移除失效引用
  - .governance/function-ledger.json # 同步功能明细表台账文案
  - .governance/issues/DOCX-NATIVE-ALIGNMENT-01.md # 本 Issue Trace 与 Runtime Report 更新
  - .governance/active_scope.json # Scope Lock 镜像与验证记录更新
forbidden_files:
  - ADU.md # 静态治理规则源，禁止未授权修改
  - ADP.md # 开发过程协议，禁止未授权修改
  - AGENTS.md # AI 会话准则，禁止未授权修改
  - docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md # Turn 10 明确未批准修改，保持冻结
  - src-tauri/src/acct/** # 账号认证模块，超出本工作包范围
  - src-tauri/src/ent/** # 订阅门控与 AI 网关模块，超出本工作包范围
  - src-tauri/src/ast/** # 本地记忆协同模块，超出本工作包范围
  - src-tauri/src/kb/** # 本地知识库模块，超出本工作包范围
  - src-tauri/src/tpl/** # 模板工作流模块，超出本工作包范围
  - src-tauri/src/cbt/** # 多文件构建模块，超出本工作包范围
  - docs/research/** # L4 只读调研参考文档，禁止回写
  - docs/binder_ui/** # 只读 UI 原型参考，禁止回写
  - docs/.archive/** # 历史归档目录，禁止回写
scope_reason: 完成 .docx/BDocx 四重同步对齐与 Turn 10 收口闭环（P0/P1/P2 OOXML 缺陷、四重 StyleSubset SSOT、20 处原生弹窗移除、SQLite pageSetup 持久化、许可证/A2 文档同步、治理测试重新再生），严格收敛于上述文件范围。
```

---

## 12. Task Runtime Report — DOCX-NATIVE-ALIGNMENT-01

```yaml
task_type: CODE_CHANGE
governance_phase: VALIDATION
final_state: READY
issue_trace: .governance/issues/DOCX-NATIVE-ALIGNMENT-01.md

changed_files:
  - packages/genoffice/** # 新增 303 文件：从 .p1-spike/vendor 迁入 Git 托管原生预览/分页渲染底座，完整保留 Apache-2.0 GENOFFICE-LICENSE / GENOFFICE-NOTICE（含 Binder 裁剪子集附注）及 sub-vendor LICENSE
  - package.json, package-lock.json, vite.config.ts, LICENSE, .gitignore # 声明 jszip/fast-xml-parser/utif2/katex，license=UNLICENSED 专有闭源与第三方声明，移除 .p1-spike 测试排除与 verify:bundled-tools，清理 pandoc/libreoffice 占位忽略项
  - src-tauri/Cargo.toml, src-tauri/tauri.conf.json, src-tauri/src/lib.rs # 移除 doc::tool_runtime::initialize，收敛 runtime 目录至 app_data_dir/doc-runtime，配置严格离线 CSP
  - src-tauri/src/db/mod.rs, src-tauri/src/ed/routes.rs, src-tauri/src/ipc/system_tests.rs # Turn 10 A1：SQLite Migration 21 为 ed_session_snapshots 增加 page_setup_json 列、路由读写及 Tauri Mock Webview IPC 持久化回归测试
  - src-tauri/src/doc/{mod,convert,edit_chain,native_docx,routes,image_media,style_subset,block_backfill,docx_cell_shading,docx_color}.rs # 删除 tool_runtime/pandoc_runtime/font_trace/docx_image_layout；route_save_from_edit 强制校验 is_bdocx；doc.create_draft(overwrite=false) 冲突保护；纯 Rust OOXML 双向 Callout/CoverPage/TocBlock/omml↔LaTeX/SectPr/TableColWidth/NativeDrawing 及纯 Rust md/txt↔docx
  - src-tauri/src/prv/{mod,routes}.rs, src-tauri/src/reference/routes.rs, src-tauri/src/workspace/listing.rs, src-tauri/src/de/routes.rs, src-tauri/src/ag/{blocks,edit_runtime,edit_runtime_tests,prompts,reference_runtime,tool_exec,tool_registry,turn_runtime,verification}.rs, src-tauri/resources/bdocx-agent-capabilities.json # prv::export 纯 Rust 化；@xxx.docx 走 native_docx 只读提取；strict *.draft.docx 与 update_bdocx_for_rename 身份守恒；ag/blocks runtime 路径与 OpenDocSnapshot.page_setup 收敛；删除 tools/**、preserve-styles.lua、reference.docx 及 scripts/{prepare,verify}_bundled_tools.sh
  - src/components/{prv,ed,ws,ag,shell}/**, src/services/{docService,edService,edBlockOps,edStyleOps}.ts, src/store/{edStore,edViewPrefsStore,tabsStore}.ts, src/main.tsx, src/styles.css # 切换 packages/genoffice/、DocxPreview 字节上限/缓存键/KaTeX OMML/重复表头 vMerge、Callout 边框底纹框、CoverPage/TocBlock/MathNode/PageSetup(1..4 栏与 SQLite 持久化)/工作区图片直调/formatBrush/动态页脚、受保护节点徽章、20 处原生弹窗改内联 React 确认与 BDocx 能力清单对齐
  - src/services/{docService,edOperations,edRuntime}.test.ts, src/components/ed/{EditorControls.test.tsx,extensions/EditorExtensions.test.ts}, src/components/prv/PrvToolbar.test.tsx, src/components/ws/WorkspaceUI.test.tsx, src/components/ag/AgentUI.test.tsx, src/components/shell/ShellComponents.test.tsx, src/store/edState.test.ts # 全部新增/更新前端回归并入既有 26 个物理测试文件
  - README.md, CLAUDE.md, docs/00_core/A-CORE-C-P-01_APC.md, docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md, docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md, docs/00_core/A-CORE-C-R-01_ADUS.md, docs/00_core/generated/**, .governance/{function-ledger,product-capability-registry,test-governance,active_scope}.json, scripts/test_governance.test.mjs, .governance/issues/DOCX-NATIVE-ALIGNMENT-01.md # A2 文档与治理注册表四重同步闭环（总 working tree 412 条目：303 packages/genoffice + 109 非 genoffice 路径）

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: 人类已确认 Q1-Q11、裁决 1-6、Confirmation Gate（confirmation=YES、离线 MIT KaTeX、专有闭源 LICENSE、授权更新 APC §4.1）、SC-01（edBlockOps.ts 与 git add -N packages/genoffice）及 Turn 10 收口扩展 A1/A2；Phase 1-6 门禁全部闭合。

mapping_chain:
  status: complete
  evidence: REQ-CORE-004/006/009 -> BR-DOC-DATA-001/002/003、BR-DOC-STATE-001、BR-PRV-DATA-001/002、BR-WS-DATA-001/PERSIST-001、BR-ED-DATA-001/002/003/007/008、BR-REF-DATA-002/VERIFY-001、BR-AG-DATA-001/005 -> PRV-VIEW/DOC-CONVERT/ED-EDIT/WS-FS/REF-INJECT/AG-TURN/IPC-CALL -> @GOV 与 // covers 双向闭环，product:audit/test 全通过。

test_impact:
  changed_files:
    - 实际 working tree 共 412 条目（109 个非 genoffice 路径 + 303 个 packages/genoffice/** 文件，传入选择器覆盖全部可执行变更路径）
  direct_modules:
    - AG, CORE, DE, DOC, ED, PCG, PRV, REF, SYS, WS
  affected_modules:
    - ACCT, AG, AST, CBT, CORE, DE, DOC, ED, ENT, KB, PCG, PRV, REF, SYS, TPL, WS
  selection:
    - full_frontend + full_rust + product:test + test:governance + npx tsc --noEmit + governance:audit

validation:
  - npm test # passed：27 个 vitest 测试文件（含 26 个物理 *.test.* 文件）、714/714 用例全通过
  - cargo test --manifest-path src-tauri/Cargo.toml # passed：537/537 lib 单测/系统测试 + 5/5 core_chain + 4/4 sm_broadcast（共 546/546 通过，0 failed，0 ignored；因沙箱环回 127.0.0.1 TCP 阻断，独立放行沙箱执行 loopback HTTP 用例）
  - npm run test:governance # passed：29/29 通过（108 assets / 1240 tests / 0 findings / 0 warnings）
  - npm run product:test # passed：13 passed | 16 skipped (29)
  - npm run test:plan / npm run test:related # passed：选择器无未映射可执行文件（unmapped_executable=[]），影响套件实测全通过
  - npm run governance:audit -- --issue .governance/issues/DOCX-NATIVE-ALIGNMENT-01.md # passed：0 governance_findings、Scope Lock 与 Issue Trace scope 通过、0 TERM_UNREGISTERED/TERM_DUPLICATE
  - npm run product:audit # passed（7 capabilities / 19 variants / 0 findings）
  - npm run build # passed：tsc 0 错误，Vite 完成 598 模块离线打包（含本地 KaTeX 字体）
  - rustfmt --edition 2021 --check (23 modified module .rs) & git diff --check -- . ':(exclude)packages/genoffice/' # passed：0 格式或空白符违例（其余 4 个 ag/*.rs 仅调整 OpenDocSnapshot.page_setup 共 8 行，存在既有历史格式样式）
  - G5 人工系统验收（Word/WPS 复杂 OOXML 样本语料 + macOS Tauri WKWebView 实机离线 CSP/交互闭环） # pending：自动化测试不替代真实窗口与实样人工验收，release 状态维持 not_ready

stop_conditions:
  - 无（所有自动化门禁与治理审计已闭合；G5 人工系统验收未宣称通过，作为非阻断交付前待办移交人类）

recovery:
  - 沙箱内首次执行 cargo test 触发 30 项 loopback HTTP fixture 用例 ENT_AUTH_UNREACHABLE（非业务回归）；保持同命令独立 BypassSandbox 重跑后 546/546 全通过。

unresolved_items:
  - G5 真实 OOXML 样本语料（Word/WPS 生成的标题/多级列表/边框底纹框 Callout/封面/目录/OMML 公式/合并底纹表格/页眉页脚水印分栏/修订批注脚注文本框受保护对象/图片）及 macOS Tauri WKWebView 实机离线 CSP 与交互闭环尚未人工实机验收；系统验证为 pending，禁止宣称可发布（release: not_ready）。
  - git working tree 保留于 fix/docx-native-alignment 分支未提交，等待人类显式 commit 授权后执行统一提交。
  - governance:audit 输出的非阻断 informational 扫描提示保留记录：1）new_domain_concept_candidates（如 CalloutOptions、CoverPageOptions、CoverPageAttrs、MathNodeOptions、TocEntry、TocBlockOptions、DocxPreviewDocument 等 TipTap/预览类型定义，代码未使用 term_ref，待后续按需要补充 TERM）；2）BLOCK_UNANNOTATED 启发式警告（纯展示/辅助导出函数如 isDocxPreviewFile、resolveDocxFontStack、parseDocxBytesForPreview、invalidateDocxPreviewCache、loadDocxForPreview、clampTocLevel、parseTocEntriesJson、extractTocEntries、createDocxDraft 等，依 ADU §4.3 属辅助/展示层非阻断）；3）遗留跨模块 REQ_MAP 重复条目（REQ-SYS-001/002 等非本工作包范畴）。
```

### ADU §5.7 / §5.8 语义审计结论

- **变更路径 `@GOV` 语义比对（`ADU §5.7`）**：逐一核对本次改动涉及的 Rust 后端（`doc/{block_backfill,convert,docx_cell_shading,edit_chain,image_media,native_docx,style_subset}.rs`、`prv/mod.rs`、`reference/routes.rs`、`workspace/listing.rs`、`ag/blocks.rs`、`lib.rs`）与前端（`src/components/{ed,prv}/*`、`src/services/{docService,edService,edStyleOps}.ts`、`src/store/edStore.ts`）全部 `semantic_review_candidates` 与规则原文：`ConvertTool::Pandoc` → `NativeOoxml`、`docx_cell_shading.rs` `does_not=emit_intermediate_marker_runs` + `TERM-DOC-005`、`edit_chain.rs` `BR-DOC-DATA-001`（纯 Rust 零子进程 `IO-DOC-DOC-CONVERT-001/002`）、`reference/routes.rs` `TERM-REF-002`、`DocxPreview`/`PrvToolbar`/`PrvPanel` 只读边界与 `docService`/`edBlockOps` `TERM-ED-008` 实体命名均与对应规则完全一致，**0 项 `possible_term_drift` 偏差，0 项 `BOUNDARY_ABSTRACT` 违规**。
- **新概念候选暴露（`ADU §5.8`）**：新增 TipTap 扩展选项/数据结构接口（`CalloutOptions`、`CoverPageOptions`、`CoverPageAttrs`、`MathNodeOptions`、`TocEntry`、`TocBlockOptions`）及预览类型（`DocxPreviewDocument` 等）属纯前端 TypeScript 结构类型，未在代码中使用 `term_ref`；已作为非阻断信息记入 `unresolved_items`。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-09 | v1.0 | Phase 1 完成 `.docx` / `BDocx` 四重同步审计、规则链映射、Issue Trace 与 Scope Lock 冻结；人类确认 `Q1-Q11`、`裁决 1-6`、Confirmation Gate 与 `SC-01` 扩展授权。 |
| 2026-11-10 | v2.0 | Phase 2–6 完成全部代码、资源切割（Pandoc/FontPlan/Lua/`.p1-spike`）、`packages/genoffice/` 迁仓托管、纯 Rust OOXML 双向能力补齐、`APC/ADUS/PCG/test-governance` 四重同步、全量测试/治理审计闭环，状态推进至 `VALIDATION` / `READY`（待 G5 实机系统验收与人类最终提交授权）。 |
