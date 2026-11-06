# Issue Trace：DOC-PRV-LO-REMOVAL-01（剥离 LibreOffice、导出 PDF 收敛与旧二进制格式声明不支持）

## 目标

基于人类架构裁决与明确指令（“导出PDF收敛，旧格式声明不支持，切割lo。注意其他功能模块的声明协议一定完整审计、妥善同步”），在原生 `.docx` / `.pptx` / `.xlsx`（含 `.xls`）前端/Rust 预览全面就位后，彻底剥离项目对 LibreOffice（`soffice`）的代码、工具清单、构建脚本与打包资源依赖，并同步更新全仓库模块声明协议与治理资产：

1. **导出 PDF 收敛（`导出PDF收敛`）**：
   - 移除 `prv.export` 后端与前端三处导出入口（`PrvToolbar.tsx`、`FileTree.tsx`、`Editor.tsx`）中依赖 LibreOffice 的 `office → pdf`（`docx / doc / xlsx / xls / pptx / ppt → pdf`）转换项。
   - 保留基于 Pandoc 的文档互转能力：`md / markdown / txt → docx` 与 `docx → md`。
   - PDF 交付统一收敛至现有的预览/编辑器 **`[打印]`**（`window.print()` / 系统存储为 PDF）能力。
2. **旧版二进制格式声明不支持（`旧格式声明不支持`）**：
   - 明确声明 Office 97–2003 二进制旧格式 `.doc`（CFB Word）与 `.ppt`（CFB PowerPoint）不支持内置转换预览、BDocx 草稿创建、编辑器直接打开或 Agent 快照读取（注：`.xls` 由 Rust `calamine` 原生解析，继续保留 `TablePreview` 预览能力）。
   - 文件树点击 `.doc` / `.ppt` 时进入 `PrvPanel` 不支持提示态，明确提示不支持内置预览旧版二进制格式，并引导用户点击工具栏 **`[本地打开]`**（`prv.open_external`）使用系统默认应用查看，或先转换为 `.docx` / `.pptx`。
   - 后端 `doc.create_draft`、`doc.open_for_edit`、`ag::blocks::read_editable_snapshot` 等仅识别 `.docx`，对 `.doc` / `.ppt` 明确拒绝，不再将 `.doc` 混入 `.docx` 链路。
3. **彻底切割 LibreOffice（`切割lo`）**：
   - 删除 `src-tauri/src/doc/libreoffice_runtime.rs`、`src-tauri/src/doc/lo_worker.rs`。
   - 从 `src-tauri/src/doc/mod.rs`、`src-tauri/src/doc/tool_runtime.rs`、`src-tauri/src/doc/convert.rs`、`src-tauri/src/prv/mod.rs`、`src-tauri/src/prv/routes.rs` 移除 `libreoffice` / `soffice` 耦合。
   - 将字体归一化计划 `font-plan.json` 迁入 `src-tauri/resources/tools/font-plan.json`，保留 `src-tauri/src/doc/font_trace.rs` 供字体身份映射与 `BR-DOC-DATA-001` 治理规则持续验证。
   - 从 `src-tauri/resources/tools/manifest.json` 与 `scripts/verify_bundled_tools.sh` 移除 `libreoffice` 条目；清理 `src-tauri/resources/libreoffice/`（含 380 MB `LibreOffice.app`）、`scripts/deploy_lo.sh`、`scripts/build_lo_macos.sh`、`scripts/postprocess_lo_macos.sh` 与 `patches/libreoffice/`。
4. **全模块声明协议与治理资产同步**：
   - 完整审计并同步 `DOC`、`PRV`、`ED`、`WS`、`REF`、`AG`、`SYS`、`CORE` 模块文档及 `.governance/test-governance.json`、`.governance/product-capability-registry.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`。

## 1. 用户可见症状

1. 打包体积与工具链负担：`src-tauri/resources/libreoffice/LibreOffice.app` 占用约 380 MB，且 macOS 下 `soffice` 受 AppKit SIGABRT / 沙箱限制（历史阻塞项 `BLOCK-REL-LO-001`）。
2. 导出菜单残留：在 `.docx` / `.xlsx` / `.pptx` 原生预览已就位且具备 `[打印]` 能力后，导出菜单仍暴露依赖 LibreOffice 的 `导出 PDF` 选项；旧 `.doc` / `.ppt` 在文件树与导出菜单中仍被视作可转 PDF 或可建草稿格式。

## 2. 入口点

- `src-tauri/src/doc/tool_runtime.rs`：`ToolManifest`、`DocToolRuntime::from_resource_dir`（移除 `libreoffice` / `soffice` 校验与字段）。
- `src-tauri/src/doc/convert.rs`：`ConvertTool`（将预览链标识从 `LibreOffice` 更新为 `NativePreview`，保持编辑链 `Pandoc` 与预览链 `NativePreview` 完全分离的 `BR-DOC-DATA-001` 守卫）。
- `src-tauri/src/prv/mod.rs` & `src-tauri/src/prv/routes.rs`：`render_preview` 与 `export`（移除 `convert_to_pdf`，对非原生转换预览返回 `PRV_UNSUPPORTED`，导出仅保留 Pandoc `md/txt → docx` 与 `docx → md`）。
- `src-tauri/src/doc/routes.rs`、`src-tauri/src/workspace/listing.rs`、`src-tauri/src/workspace/routes.rs`、`src-tauri/src/de/routes.rs`、`src-tauri/src/ag/blocks.rs`、`src-tauri/src/ag/edit_support.rs`、`src-tauri/src/reference/routes.rs`：`is_docx_rel_path` / `is_docx_doc_type` / `is_readable_reference_doc` 收敛为仅 `.docx`（不含 `.doc`）。
- `src/components/prv/PrvToolbar.tsx`、`src/components/ws/FileTree.tsx`、`src/components/ed/Editor.tsx`：导出目标收敛（移除 `pdf` 导出目标与 `.doc` / `.ppt` 导出目标）。
- `src/services/docService.ts`、`src/components/ws/FileTreeNode.tsx`、`src/components/prv/PrvPanel.tsx`、`src/components/ag/Composer.tsx`：`.doc` / `.ppt` 归入只读预览面板不支持提示态（引导 `[本地打开]`），不进入 BDocx 草稿创建或可引用文档集。

## 3. 相关规则

- `BR-DOC-DATA-001`（编辑链与预览链分离、包内工具版本与路径锁定、字体映射追踪）。
- `BR-PRV-DATA-001`（预览只读硬边界）。
- `BR-PRV-DATA-002`（预览与导出管线归属编排、失败态与不支持格式明确回报、导出落点限 workspace 内 `X-FORBID-004`）。

## 4. 相关链路

- `DOC-CONVERT`（包内 Pandoc 编辑转换链与字体映射）。
- `PRV-VIEW`（原生预览分流、不支持格式明确提示 + `[本地打开]`、Pandoc 导出链 `md/txt ↔ docx`）。

## 5. 生产者块

- `BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001`（`src-tauri/src/doc/convert.rs`）
- `BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-002`（`src-tauri/src/doc/tool_runtime.rs`）
- `BR-DOC-DATA-001-DATA-DOC-DOC-CONVERT-006` / `007`（`src-tauri/src/doc/font_trace.rs`）

## 6. 消费者块

- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001`（`src-tauri/src/prv/mod.rs` `render_preview`）
- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-002`（`src-tauri/src/prv/mod.rs` `export`）
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-002`（`src/components/prv/PrvToolbar.tsx`）
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003`（`src/components/prv/PrvPanel.tsx`）

## 7. 路径上的空规则块

无新增业务 `rules: []` 块。

## 8. boundary 假设

- `DocToolRuntime::from_resource_dir`：`in=binderResourceDirAndToolManifest | out=verifiedBundledPandocAndFontPlan(noPathOrSystemFallback)`。
- `prv::export`：`in=absSourcePathExtTargetFormatAndAbsDest | out=exportedDocxOrMdAtDest(viaDocPandocChain)`。
- `prv::render_preview`：`in=absSourcePathAndExt | out=unsupportedPreviewFormatError(nativePreviewHandledInFrontendOrTableRoute)`。

## 9. 运行时假设

- 包内工具仅包含 `pandoc`、`preserve-styles.lua`、`reference.docx` 与 `font-plan.json`，启动静态校验不再检查或依赖 `LibreOffice.app`。
- `.docx`、`.pptx`、`.xlsx`/`.xls`/`.csv`/`.tsv`、`.pdf`、图片与音视频均由前端原生渲染器或 Rust `calamine` / 系统 WebView 原生解码完成预览，全程零外部重型进程。
- `.doc` 与 `.ppt` 点击后进入 `PrvPanel` 不支持提示态，可通过顶部工具栏 `[本地打开]` 调用系统默认应用打开。

## 10. 疑似不变量破坏

- 删除 `libreoffice_runtime.rs` 会移除 `BR-DOC-DATA-001-IO-DOC-DOC-CONVERT-003/004/005` 三个代码块；`BR-DOC-DATA-001` 仍由 `convert.rs`（`001`）、`tool_runtime.rs`（`002`）、`pandoc_runtime.rs`（`008`–`011`）与 `font_trace.rs`（`006`、`007`）完整承载。修改后必须运行 `npm run governance:generate` 刷新 `ADUS.md` 并通过 `governance:audit`。

## 11. 验证计划

1. `bash scripts/verify_bundled_tools.sh`：验证包内 Pandoc 与支撑资产完整性。
2. `npx tsc --noEmit`：前端类型检查零错误。
3. `vitest run`：前端全量单元测试通过（含更新后的 `PrvToolbar.test.tsx` 与 `prvRuntime.test.ts`）。
4. `cargo test --manifest-path src-tauri/Cargo.toml`：Rust 全量单元与集成测试通过。
5. `npm run governance:generate` + `npm run product:generate` + `npm run governance:audit` + `npm run product:audit` + `node scripts/audit_taskflow_governance.mjs`：全套治理审计零红项通过。

## 12. 实施与验证证据（Runtime Report）

### 12.1 变更实施要点

1. **PDF 导出收敛**：
   - `src-tauri/src/prv/mod.rs`：`export` 移除 `convert_to_pdf`，仅保留 Pandoc 处理的 `md/txt → docx` 与 `docx → md`，显式拒绝 `pdf` 与旧二进制 `.doc` 导出；单测 `export_pipeline_format_matrix` 覆盖格式矩阵。
   - `src/components/prv/PrvToolbar.tsx`、`src/components/ws/FileTree.tsx`、`src/components/ed/Editor.tsx`：导出菜单移除 `PDF` 选项，统一仅提供 `md/txt → docx` 与 `docx → md`。PDF 输出统一由现有原生预览与编辑器的 `[打印]`（`window.print()` / 系统打印存储为 PDF）承接。
2. **旧版二进制格式声明不支持**：
   - 明确声明 Office 97–2003 二进制格式 `.doc`（Word 97-2003）与 `.ppt`（PowerPoint 97-2003）不受内置转换、编辑或草稿支持。
   - `src-tauri/src/doc/routes.rs`：`is_docx_rel_path` 严格匹配 `.docx`，非 docx 返回 `DOC_UNSUPPORTED_LEGACY_FORMAT`。
   - `src-tauri/src/workspace/listing.rs`、`src-tauri/src/workspace/routes.rs`、`src-tauri/src/de/routes.rs`、`src-tauri/src/ag/blocks.rs`、`src-tauri/src/ag/edit_support.rs`、`src-tauri/src/reference/routes.rs`：收敛为仅识别 `.docx`。
   - `src/components/prv/PrvPanel.tsx`：增加对 `.doc` 与 `.ppt` 的显式不支持提示卡片，引导用户使用顶部工具栏 `[本地打开]`（`prv.open_external`）调用系统默认应用查看，或转换为 `.docx` / `.pptx`。
   - `src/services/docService.ts`、`src/components/ws/FileTreeNode.tsx`、`src/components/ag/Composer.tsx`：`.doc` 归入只读预览、不进入 BDocx 草稿或编辑路由。
3. **彻底切除 LibreOffice 依赖**：
   - 物理删除 `src-tauri/resources/libreoffice/`（包含 380MB `LibreOffice.app`），释放包体积。
   - 物理删除 `src-tauri/src/doc/libreoffice_runtime.rs`、`src-tauri/src/doc/lo_worker.rs`、`scripts/deploy_lo.sh`、`scripts/build_lo_macos.sh`、`scripts/postprocess_lo_macos.sh`、`patches/libreoffice/`。
   - 将 `font-plan.json` 迁移至 `src-tauri/resources/tools/font-plan.json`（SHA-256: `ba7e267281d643697bf8c070fdfbc4432150cab7bfc2cc90234ea087abd2c758`），保留 `font_trace.rs` 与 `tool_runtime.rs` 对字体映射的持续验证。
   - 更新 `src-tauri/resources/tools/manifest.json` 与 `scripts/verify_bundled_tools.sh`。
   - 更新 `src-tauri/src/doc/mod.rs`、`src-tauri/src/doc/tool_runtime.rs`、`src-tauri/src/doc/convert.rs`（`ConvertTool::NativePreview`）、`src-tauri/src/doc/pandoc_runtime.rs`（注入 `--reference-doc reference.docx` 确保完全沙箱化自治）。
   - 更新 `src-tauri/src/prv/mod.rs`（`render_preview` 仅处理 `.pdf`，其余返回 `PRV_UNSUPPORTED`）与 `src-tauri/src/prv/routes.rs`。
4. **全模块声明协议与治理资产同步**：
   - 更新 `DOC`：`A-DOC-M-D-01`、`A-DOC-M-T-01`、`A-DOC-I-P-01`、`A-DOC-X-L-01`、`A-DOC-M-S-01`。
   - 更新 `PRV`：`A-PRV-M-D-01`、`A-PRV-M-T-01`、`A-PRV-I-P-01`、`A-PRV-X-L-01`。
   - 更新 `ED`：`A-ED-M-T-01`。
   - 更新 `SYS`：`A-SYS-C-T-02`。
   - 更新 `CORE`：`A-CORE-X-R-01`（`BLOCK-REL-LO-001` 标记为已闭合/原生替代终结）、`A-CORE-X-R-05`、`A-CORE-X-L-03`。
   - 更新治理配置：`.governance/test-governance.json`、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`。

### 12.2 验证结果记录

1. **包内工具校验**：`bash scripts/verify_bundled_tools.sh` → `passed`（Pandoc 与 font-plan 验证通过，LibreOffice 彻底移除）。
2. **前端类型检查**：`npx tsc --noEmit` → `passed`（0 errors）。
3. **前端单元测试**：`npm test`（Vitest）→ `27 test files, 689/689 passed`（100% 通过，含 `PrvToolbar.test.tsx` 12 项与 `prvRuntime.test.ts` 7 项）。
4. **Rust 全量测试**：`cargo test --manifest-path src-tauri/Cargo.toml` → `538/538 passed`（529 unit tests + 5 core_chain integration tests + 4 sm_broadcast tests 全部通过）。
5. **测试治理审计**：`npm run test:governance` → `29/29 passed`，112 测试资产 / 1207 动态测试用例 / 0 unmapped / 0 unowned。
6. **治理全量审计**：`npm run governance:audit` → `status: passed`，findings: [], warnings: []。
7. **产品能力图谱审计**：`npm run product:generate && npm run product:audit` → `status: passed`，findings: [], warnings: []。

## 状态

confirmation: YES（2026-11-06 人类明确指令：“导出PDF收敛，旧格式声明不支持，切割lo。注意其他功能模块的声明协议一定完整审计、妥善同步。”）
current_state: READY
