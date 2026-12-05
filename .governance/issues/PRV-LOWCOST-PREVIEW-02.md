---
文档编号：PRV-LOWCOST-PREVIEW-02
文档状态：A
负责模块：PRV（预览路由与呈现）+ SYS（格式能力表消费）
文档职责：批次 2——`.ods` 表格只读预览、`.tif/.tiff` 经 utif2 转码预览、`.heic` WKWebView 解码实机验证与白名单决策
上游约束：ADU.md（§4 / §6）、ADP.md、A-PRV-M-D-01（REQ-PRV-001/002）、A-PRV-M-T-01（§2 / §3 / §4）、A-SYS-C-T-02（§5.2 BR-SYS-DATA-012）
直接承接：2026-12-05 人类《批次 2：低成本只读预览增量》任务指令
使用边界：只做只读预览增量和格式表登记；不新增编辑器、不改 calamine 管线、不改 IPC 协议；不引入新依赖
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — PRV-LOWCOST-PREVIEW-02

## 1. 用户可见症状

1. `.ods`（OpenDocument 表格）在文件树被当成文本打开，触发 `WS_NOT_UTF8`，用户看不到内容；后端 calamine 实际已支持。
2. `.tif/.tiff`（扫描件、传真、科研图像）同样落文本链失败；Chromium 系 WebView 不解码 `image/tiff`，不能直接进 `<img>`。
3. `.heic`（macOS 相册/截图默认格式之一）打开失败；是否可原生预览此前无实机结论。

## 2. 入口点

- `src/components/ws/FileTreeNode.tsx` 点击分流与类型字形
- `src/components/prv/PrvPanel.tsx` `modeOf` / 预览加载 effect / 图片渲染分支
- `src/components/prv/PrvToolbar.tsx` 预览模式能力矩阵与类型标签
- `src/services/tableData.ts` `isTableFile`（已由格式表派生）
- `src/types/fileFormats.ts` 格式能力表

## 3. 相关规则

- `BR-SYS-DATA-012`（格式能力单一真源）
- `BR-PRV-DATA-001`（只读硬边界）
- `BR-PRV-DATA-002`（预览转换/直出与失败态）
- `X-SHARED-003`（预览渲染器不得自建排版语义）

## 4. 相关链路

`PRV-VIEW`。不新增链路。

## 5. 生产者块

- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001/002`（`src-tauri/src/prv/mod.rs`，不变）
- `BR-SYS-DATA-012-DATA-SYS-PRV-VIEW-001`（`src/types/fileFormats.ts`，新增表项）
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003`（`PrvPanel`，模式扩展）

## 6. 消费者块

`PrvToolbar.tsx`、`FileTreeNode.tsx`、`tableData.ts`、`FileTree.tsx`、ADUS。

## 7. 路径上的空规则块

无新增空规则块；`PrvToolbar`、`FileTreeNode` 既有未标注块不在本 Scope。

## 8. boundary 假设

- `prv.table_data` 与 calamine `open_workbook_auto` 对 `.ods` 的解析路径不变（后端零改动）。
- TIFF 转码只在渲染进程内完成，不写盘、不改原件（BR-PRV-DATA-001）。
- HEIC 解码失败必须落明确失败态并引导「本地打开」，不得静默空白（BR-PRV-DATA-002）。

## 9. 运行时假设

- 渲染进程具备 `fetch(assetUrl)` 与 canvas（TIFF 转码依赖）。
- WKWebView 的图片解码能力随 macOS/WebKit 版本变化；HEIC 白名单以实机结果为准并在失败时回落。

## 10. 疑似不变量破坏

- 预览只读：新增格式不得出现编辑入口或脏态。
- `PrvPanel` 的 `mode` 扩展不得改变既有 docx/pptx/table/media/pdf 分支的缩放、旋转、打印、导出行為。
- TIFF 转码不得把原件字节写回或上传。

## 11. 验证计划

1. `npx tsc --noEmit` + `npm run build`
2. 定向：`src/services/systemRuntime.test.ts`（格式表：ods/tiff/heic）、`src/components/prv/PrvToolbar.test.tsx`（tiff 能力矩阵）、`WorkspaceUI.test.tsx`（字形/点击分流不回归）
3. `npm run governance:generate` → `npm run governance:audit`，与批次 1 后基线比对零新增
4. `npm run test:plan` / `test:related`

## 文件范围结论

允许修改：

- `src/types/fileFormats.ts`（ods / tif / tiff / heic 表项；`FilePreviewKind` 增 `tiff`）
- `src/components/prv/PrvPanel.tsx`（tiff 模式、utif2 转码、图片类分支归一）
- `src/components/prv/PrvToolbar.tsx`（tiff 模式能力）
- `src/components/ws/FileTreeNode.tsx`（ods/tif/heic 字形）
- `src/services/systemRuntime.test.ts`（格式表断言）
- `src/components/prv/PrvToolbar.test.tsx`（能力矩阵断言）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`
- `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`（REQ-PRV-002 补充 .ods）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）
- `.governance/issues/PRV-LOWCOST-PREVIEW-02.md`
- `.governance/active_scope.json`

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`.governance/test-governance.json`、`docs/research/**`、`cloud/**`、`site/**`、`src-tauri/**`、`src/components/ed/**`、`src/components/de/**`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类直接下达《批次 2：低成本只读预览增量》任务指令）
- `scope_reason`: 只放开只读预览格式与 TIFF 转码分支，不改后端解析、不新增依赖、不新增编辑器。

---

## Task Runtime Report — PRV-LOWCOST-PREVIEW-02

### 0. final_state

`READY`。`.ods` 进入表格只读预览；`.tif/.tiff` 经 utif2 渲染进程转码为 PNG 预览（保留缩放/旋转/适配/打印）；`.heic` 经真实 WKWebView 探针验证可解码后放开白名单，失败回落明确失败态。审计全绿（0 findings / 0 failed checks）。

### 1. changed_files

- `src/types/fileFormats.ts`（新增 `ods` / `tif` / `tiff` / `heic` 表项；`FilePreviewKind` 增 `tiff`）
- `src/components/prv/PrvPanel.tsx`（`tiff` 模式；`fetch(mediaSrc)` → `tiffToDataUrl` → PNG；64 MB 上限；图片类分支归一为 `isImageLike`）
- `src/components/prv/PrvToolbar.tsx`（`tiff` 能力矩阵：缩放/旋转/打印/适应窗口、无导出/草稿；徽标 `TIFF`）
- `src/components/ws/FileTreeNode.tsx`（`ODS/TIF/HEI` 字形）
- `src/services/systemRuntime.test.ts`（ods/tiff/heic 格式表断言、`isTableFile`）
- `src/components/prv/PrvToolbar.test.tsx`（tiff 能力矩阵与徽标）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`（§2 表格 + HEIC/TIFF 验证记录 + v2.3）
- `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`（REQ-PRV-002 补 `.ods` + 变更记录）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）
- `.governance/issues/PRV-LOWCOST-PREVIEW-02.md`、`.governance/active_scope.json`

### 2. scope

- `mode`: explicit
- `status`: confirmed
- 无范围外业务改动；后端 `src-tauri/**` 未改（calamine `open_workbook_auto` 已原生识别 `.ods`）。

### 3. phase_gate

- `status`: passed
- `evidence`: 先登记 PRV 技术设计 §2（格式归属 + 验证记录）与 REQ-PRV-002 验收范围，再改代码；承接 `BR-SYS-DATA-012` / `BR-PRV-DATA-001/002`，未新增 RULE/CHAIN/TERM。

### 4. mapping_chain

- `status`: complete
- `evidence`: `BR-SYS-DATA-012` 表项 → `resolvePreviewKind` → `PrvPanel` 模式；`BR-PRV-DATA-001` 只读边界不变；测试覆盖 ods/tiff/heic 路由与 tiff 能力矩阵。

### 5. test_impact

- `direct_modules`: CORE, DOC, ED, PRV, SYS, WS
- `selection`: frontend-full + rust-full + tsc + audit（选择器保守升级）

### 6. validation

- `npx tsc --noEmit` / `npm run build` # passed（21.77s）
- `npm run governance:generate` # passed（732 @GOV / 136 规则 / 1990 用例）
- `npm run governance:audit` # **passed**（0 governance findings / 0 test-governance findings / 0 failed checks；批次 1 后的未覆盖规则检查已被并行工作修复）
- 定向：`systemRuntime + PrvToolbar + WorkspaceUI` 101/101 passed
- 全量前端：1157 passed / 14 failed，与批次 1 全量失败集合**逐条一致**（无新增）
- 全量 Rust：853 passed / 2 failed（`ag::verification`，本批未改 Rust，与批次 1 一致）
- `npm run test:plan` # passed（9 个 changed_files 全部映射）

### 7. stop_conditions

无。

### 8. HEIC 实机验证记录

- 方法：`swift` + `WKWebView` 最小探针（临时目录，不进入仓库），加载 250×250 HEIC 样本；测量 `img.decode()` 与 `naturalWidth`。
- 结果：`file://`、`http://127.0.0.1`（`image/heic`、`application/octet-stream`、未知扩展名 `.bin`）**均解码成功**（`naturalWidth=250`）；同一探针下 PNG 对照组正常。
- 结论：当前开发机（macOS 27 / 当前 WebKit）可用 `<img>` 原生预览 HEIC，故放开白名单。
- 限制：项目 `minimumSystemVersion = 12.0`，macOS 12 的 WKWebView 未实测；解码失败时 `PrvPanel` 的 `onError` 会呈现明确失败提示并引导「本地打开」，不会静默空白。

### 9. unresolved_items

- HEIC 仅在 macOS 27 实机验证；macOS 12 最低目标版本未验证（失败有明确回退，但可能显示「格式不受支持」而非预览）。
- TIFF 仅支持单帧（`tiffToDataUrl` 取首个 IFD）；多页扫描件只看首帧，> 64 MB 明确拒绝。
- TIFF 转码依赖 canvas，jsdom 单测无法覆盖；本轮只有路由/能力矩阵测试，转码路径需真实 WebView 手工验证。
- `.ods` 为值投影（无公式/样式/列宽），与既有 xlsx/csv 表格式预览口径一致；未新增 ODS 专项样本测试（calamine 解析已有 xlsx 用例覆盖）。
- HEIC/TIFF 探针脚本与样本留在 `/tmp/heic-probe`，未提交仓库。
