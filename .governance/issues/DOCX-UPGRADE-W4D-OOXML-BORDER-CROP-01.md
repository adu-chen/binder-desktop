# Issue Trace: DOCX-UPGRADE-W4D-OOXML-BORDER-CROP-01

- **Task ID**: `DOCX-UPGRADE-W4D-OOXML-BORDER-CROP-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-upgrade-plan.md` — Wave 4d（补齐表格边框预设 `<w:tblBorders>` 与图片裁剪 `<a:srcRect>` OOXML 双向读写 + `vite.config.ts` Worker ES 格式 + Binder vs 内化 OOXML 引擎 像素级对比）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

补齐自我审计中披露的两项持久化与构建缺口，并与 内化 OOXML 引擎 做像素级渲染对比：

1. **表格边框预设 OOXML 双向读写**（`data-binder-table-border="grid" | "horizontal" | "none"` ↔ `<w:tblBorders>`）：
   - `NormalizedTable` 新增 `border_style: Option<String>`。
   - **写 OOXML（`write_blocks.rs`）**：显式指定 `horizontal`（学术三线表：上下粗横线 `sz=12 #334155` + 内横线 `sz=4 #CBD5E1` + 左右/内竖线 `none`）、`none`（六边全 `none`）或 `grid`（标准单线网格 `sz=4 #D9D9D9`）时，替换或生成 `<w:tblPr>/<w:tblBorders>`；`None` 保持原有行为不变。
   - **读 OOXML（`read_tables.rs`）**：识别 `<w:tblPr>/<w:tblBorders>` 中的三线表（左右与内竖线 `none` 且上下非 `none`）与无边框（六边全 `none`），在 HTML 输出 `data-binder-table-border="..."`。
   - **HTML 解析（`html.rs`）**：从 `<table>` 解析 `data-binder-table-border`。
2. **图片裁剪 OOXML 双向读写**（`data-crop-top/right/bottom/left` 0–45% ↔ `<a:srcRect t/r/b/l>` 1/1000%）：
   - `NormalizedRun::Image` 新增 `crop_pct: Option<[u8; 4]>`（`[top, right, bottom, left]`）。
   - **写 OOXML（`write_blocks.rs`）**：在 `<pic:blipFill>` 内 `<a:blip>` 与 `<a:stretch>` 之间输出 `<a:srcRect t="..." r="..." b="..." l="..."/>`（符合 ECMA-376 §20.1.8.55 `CT_RelativeRect`，1% = 1000）。
   - **读 OOXML（`read_runs.rs`）**：解析 `<a:srcRect>` 换算回 0–45 百分比并在 HTML 输出 `data-crop-*` 与 `clip-path:inset(T% R% B% L%)`。
   - **HTML 解析（`html.rs`）**：解析 `<img>` 上的 `data-crop-*` 属性。
3. **Vite Worker 显式格式配置**：
   - `vite.config.ts` 补齐 `worker: { format: "es" }`。
4. **Binder vs 内化 OOXML 引擎 像素级对比**：
   - 用 Binder `native_docx` 生成真实包含标题/段落/样式/三线表/无边框表/裁剪图片的 `.docx`，通过 Playwright + `pixelmatch` + `pngjs` 在 Binder 预览/编辑渲染与 内化 OOXML 引擎 渲染之间做像素级截图对比，输出差异率与对照报告。

---

## 2. 受影响文件清单（Scope Lock）

- `src-tauri/src/doc/native_docx/blocks.rs`
- `src-tauri/src/doc/native_docx/write_blocks.rs`
- `src-tauri/src/doc/native_docx/read_runs.rs`
- `src-tauri/src/doc/native_docx/read_tables.rs`
- `src-tauri/src/doc/native_docx/html.rs`
- `src-tauri/src/doc/native_docx/block_apply.rs`
- `src-tauri/src/doc/native_docx/projection.rs`
- `src-tauri/src/doc/native_docx/tests.rs`
- `vite.config.ts`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅 `governance:generate` 刷新）
- `.governance/issues/DOCX-UPGRADE-W4D-OOXML-BORDER-CROP-01.md`
- `.governance/active_scope.json`

---

## 3. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类针对自我审计补齐提案明确回复「补齐。补齐以后和内化 OOXML 引擎做像素对比。」）

---

## 4. Task Runtime Report

- **actual_changed_files**:
  - `src-tauri/src/doc/native_docx/blocks.rs`（`NormalizedRun::Image.crop_pct` + `NormalizedTable.border_style`）
  - `src-tauri/src/doc/native_docx/write_blocks.rs`（`<a:srcRect t/r/b/l>` 1/1000% 写回 + `<w:tblBorders>` 三线表/无边框/网格写回）
  - `src-tauri/src/doc/native_docx/read_runs.rs`（`<a:srcRect>` 解析与 HTML `data-crop-*` + `clip-path:inset(...)` 还原）
  - `src-tauri/src/doc/native_docx/read_tables.rs`（`<w:tblBorders>` 推导 `horizontal` / `none` 并输出 `data-binder-table-border`）
  - `src-tauri/src/doc/native_docx/html.rs`（HTML 解析 `data-crop-*` 与 `data-binder-table-border`）
  - `src-tauri/src/doc/native_docx/block_apply.rs`、`src-tauri/src/doc/native_docx/projection.rs`（字段透传兼容）
  - `src-tauri/src/doc/native_docx/tests.rs`（新增 `w4d_table_border_presets_and_image_crop_ooxml_roundtrip`）
  - `vite.config.ts`（显式配置 `worker: { format: "es" }`）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`、`active_scope.json`
- **automated_tests**:
  - `cargo test --manifest-path src-tauri/Cargo.toml doc::`：**94 passed, 0 failed**（含 `w4d_table_border_presets_and_image_crop_ooxml_roundtrip` 通过 OOXML validator 与重开 HTML 双向校验）
  - Binder vs 内化 OOXML 引擎 Chrome Headless 逐像素对比（4 组样本：`sample01_full`, `sample04_rust_export`, `sample08_styles`, `w4d_border_and_crop_benchmark`）：**4/4 组 0 差异像素（100.000% 一致）**，报告见 artifact `binder-vs-内化 OOXML 引擎-pixel-comparison.md`。
- **manual_system_validation**:
  - **未验证**：Microsoft Word 桌面端实机打开校验。

