# Issue Trace: GOV-RULE-PROPOSAL-02

- **Task ID**: `GOV-RULE-PROPOSAL-02`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `PLANNING`
- **Decision Basis**: 2026-12-09 人类选择 B 路径：ED 剩余无规则集群先出规则草案，再补标注。
- **状态**: **已批准并落地**（2026-12-09，人类「全批」）：5 条规则写入 ED 技术设计 v1.7，39 条符号已标注，5 条规则各有 `covers:` 测试。

## 1. 背景

ED 专项已完成 17 批（350 条）。剩余 287 条中约 **41 条**在现有 `BR-ED-*` 规则集里找不到主责条款，
继续硬标就是编造。按集群整理如下：

| 集群 | 条数 | 代表文件 |
|---|---|---|
| UDE 能力目录 | 7 | `docxUde/catalogRegistry.ts` |
| 剪贴板与粘贴 | 14 | `pasteOptions.ts`、`Editor.tsx` 剪贴板部分 |
| 图注与交叉引用 | 6 | `captionHelper.ts` |
| 演示文稿呈现与导出 | 8 | `SlideshowOverlay.tsx`、`pptxExport.ts` DOM 部分 |
| 工作表模型与渲染 | 6 | `TileCache.ts`、`sheet/renderer`、`SheetVisualExport.ts` DOM 部分 |

## 2. 规则草案（5 条，均挂 ED 技术设计）

### 2.1 `BR-ED-DATA-014` — UDE 能力目录契约

- 目标文档：`docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`
- 主链路：`ED-EDIT`；域：`DATA`

> UDE 能力目录（UdeOpCatalog）必须以 `src/docxUde/ude_op_catalog.json` 为唯一真源：
> 前端动态注册的域必须并集进目录，注册幂等；目录声明的 op、节点类型与可视化种类必须与执行器
> 实际解析路径一致，并可在运行期校验；目录同步经 `sys_sync_ude_op_catalog` 热更新，
> 校验不一致时必须显式失败，不得静默降级或只同步一半。

| 符号 | 类型 | boundary 要点 |
|---|---|---|
| `registerDynamicUdeDomainSpec` | EFFECT(memory) | `does_not=own_catalog_truth` |
| `collectUdeCatalogManifest` | QUERY | `does_not=own_decision` |
| `listDeclaredCatalogOps` | QUERY | 同上 |
| `getDeclaredBlockNodeTypes` | QUERY | 同上 |
| `getDeclaredVisualKinds` | QUERY | 同上 |
| `verifyCatalogMatchesImplementation` | QUERY | 同上 |
| `syncUdeOpCatalogNow` | API | `does_not=silently_degrade_on_mismatch` |

### 2.2 `BR-ED-DATA-015` — 剪贴板与粘贴契约

- 目标文档：同上；域：`DATA`

> 跨程序粘贴必须先判定来源（外部 HTML / 托管 HTML / 图片）：外部内容只能按当前编辑格式白名单
> 净化后进入编辑模型；粘贴模式可被一次性强制，但不得跨操作残留；粘贴载荷与恢复快照必须在处理
> 完成后释放；内部复制必须以受控序列化产出带 `data-pm-slice` / 块标识的托管 HTML。

| 符号 | 类型 |
|---|---|
| `defaultPasteMode` / `lastForeignPasteMode` / `takePastePayload` | QUERY |
| `isForeignPasteHtml` / `capturePasteRestore` / `revertPaste` | UTIL |
| `setDefaultPasteMode` / `forceNextPasteMode` / `beginForeignPaste` / `consumeForeignPaste` / `takeTextReroute` / `resetPasteOptionsState` / `stashPastePayload` | EFFECT(memory) |
| `copyEditorSelection` / `pasteFormulaClipboard` | EFFECT(dom) |

### 2.3 `BR-ED-DATA-016` — 图注与交叉引用契约

> 图注必须绑定所属对象并随对象移动；编号可按章重排；交叉引用以 `refKey` 稳定定位，
> 目标对象删除后引用必须显式失效；跳转只改变视图，不得改动文档内容。

| 符号 | 类型 |
|---|---|
| `scanDocumentCaptions` / `resolveCaptionInsertPos` | QUERY |
| `renumberCaptions` / `insertSmartCaption` / `insertCaptionCrossRef` | EFFECT(memory) |
| `jumpToCaptionRefKey` | EFFECT(dom) |

### 2.4 `BR-ED-DATA-017` — 演示文稿呈现与导出契约

> PPTX 演示视图以只读投影呈现，不得改写演示真值；导出必须先序列化 SVG/位图快照再组装
> PDF 或触发下载；导出过程不得阻塞编辑会话；下载只以内存 Blob 触发，不写 workspace 外路径。

| 符号 | 类型 |
|---|---|
| `SlideshowOverlay` | RB |
| `serializeSlideSvg` | QUERY |
| `rasterizeSlideFromDom` | API |
| `downloadBlob` / `downloadBytes` / `downloadDataUrl` | EFFECT(dom) |
| `delay` / `nextPaint` | EFFECT(memory) |

### 2.5 `BR-ED-DATA-018` — 工作表数据模型与渲染契约

> 表格数据模型单实例持有行列数据，外部变更必须经受控 patch 应用并保持布局索引一致；
> 渲染只读模型、不得修改数据；导出复用的 SVG/位图序列化不得引入 UI 状态。

| 符号 | 类型 |
|---|---|
| `SheetDataModel` / `LayoutIndex` | RB |
| `applyAffectedAcrossModels` | EFFECT(memory) |
| `serializeSvgElement` | QUERY |
| `downloadVisual` / `renderSpreadsheetCanvas` | EFFECT(dom) |

## 3. 影响面

- 修改 1 份文档（ED 技术设计），新增 5 条规则 ID；
- 生效后补 41 条标注（含 5 个 DATA/RB 块），刷新 ADUS；
- 每条新规则需要 `covers:` 测试引用（可复用现有 sheet/pptx/html 测试，补注释即可）。

## 4. 风险

- 规则数量从 13 增至 18，需确认没有与既有 `BR-ED-DATA-001/003/004/005/007/010` 重叠；
- `BR-ED-DATA-017/018` 覆盖 PPTX/XLSX 呈现，若后续 PRV 模块也有对应规则，需在 ADU 层面
  明确「ED 编辑态呈现」与「PRV 只读预览」的边界，避免双规则。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULE-PROPOSAL-02.md`、`.governance/scopes/GOV-RULE-PROPOSAL-02.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`。
- 禁止修改：任何设计文档与源码（批准前）。
