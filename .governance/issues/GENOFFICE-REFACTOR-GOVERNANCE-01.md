---
文档编号：PRV-ISSUE-GENOFFICE-REFACTOR-GOVERNANCE-01
文档状态：A
负责模块：PRV
文档职责：GenOffice 重构式治理（内化 docs-renderer 与 docx/pptx 只读解析器、剥离写回死代码、彻底移除 packages/genoffice 独立模块并全量纳入 ADU/ADP 治理体系）的 Issue Trace、Scope Lock 与执行记录
上游约束：AGENTS.md、ADU.md、ADP.md、A-CORE-C-P-01_APC.md、A-PRV-M-T-01_预览输出技术设计.md、A-ED-M-T-01_编辑器技术设计.md
直接承接：PRV/ED 原生预览与共享分页内核内化收口
使用边界：保持只读预览与共享分页行为守恒（具体代码与函数直接复制原仓库只读实现），不改变 BDocx/原生 DOCX 双轨边界，不新增编辑入口
变更要求：同步 APC、PRV/ED/SYS/VAL 文档、LICENSE、测试治理注册表、产品能力注册表与 ADUS 派生索引
---

# GENOFFICE-REFACTOR-GOVERNANCE-01

## 授权与 INTAKE

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `VALIDATION`
- `status`: `READY`
- `confirmation`: `YES`
- **人类裁决与授权（2026-11-17）**：
  1. **裁决 1（目录内化与代码保真）**：「同意（另，具体代码、函数尽量复制原仓库，避免带来没必要的bug）」—— 将 `docs-renderer` 内化并入 `src/documentLayout/`，将 `docx-engine` 与 `pptx-engine` 只读解析子集内化并入 `src/components/prv/docx-parser/`、`src/components/prv/pptx-parser/` 与 `src/components/prv/ooxml-shared/`，彻底删除顶层 `packages/genoffice/`。
  2. **裁决 2（空白模板生成处置）**：「不保留」—— 生产解析目录不保留 `blank.ts`（`buildBlankDocx` / `createBlankPptx`），不在 `pptxEngineBridge.ts` 导出 `createBlankPptx`。
  3. **裁决 3（文档与 APC 同步授权）**：「同意更新授权。」—— 授权同步更新 `A-CORE-C-P-01_APC.md`、`LICENSE`、`README.md`、`CLAUDE.md` 及 `PRV`/`ED`/`SYS`/`VAL` 相关文档与治理注册表中的路径引用。

- **Phase Gate Check**：
  - G1/G2/G3 前置产物齐备（`REQ-CORE-004`、`REQ-PRV-001~004` → `BR-PRV-DATA-001`、`BR-PRV-DATA-002`、`BR-ED-DATA-003` → `PRV-VIEW`、`ED-EDIT`）。
  - TERM 前置门禁：不引入新的业务领域概念，无需新增 `TERM` 注册。
  - 工作区保护：保留工作区内并行未提交的 `AG-BASELINE-CONVERGENCE-01` 与 `ED-PRV-EMBED-01` 改动，不回滚、不混同。

---

## 1. 用户可见症状

无用户可见缺陷（架构与治理重构任务）。`packages/genoffice/` 作为独立于 `src/` 之外的 303 文件（约 4.98 万行）顶层目录，包含约 3.1 万行在 Binder 中从未调用的前端写回/编辑/Patch 死代码及 191 个未接入测试文件，且游离于 `@GOV` 扫描与 `executable_globs` 之外，`ED` 共享布局引用 `packages/genoffice/docs-renderer` 存在变更不触发 `ED` 测试的治理盲区。

## 2. 入口点

- `PRV` 原生 DOCX 预览：`src/components/prv/DocxPreview.tsx` → `src/components/prv/docxEngineBridge.ts::loadDocxForPreview` / `parseDocxBytesForPreview`。
- `PRV` 原生 PPTX 预览：`src/components/prv/PptxPreview.tsx` → `src/components/prv/pptxEngineBridge.ts::loadPptxPreviewDeck` / `openPptxForPreview`。
- `ED` / `PRV` 共享分页布局：`src/documentLayout/engine.ts::planDocumentPages` / `planMeasuredPages`、`src/documentLayout/editorAdapter.ts::createPaginationFlowPlanner`、`src/documentLayout/previewAdapter.ts::measurePreviewPages`。

## 3. 相关规则

- `BR-PRV-DATA-001`（预览纯只读硬边界，Excel/PPT 零编辑入口）
- `BR-PRV-DATA-002`（原生 DOCX/PPTX 前端只读解析与分页预览管线）
- `BR-ED-DATA-003`（编辑器与预览共享页面几何、行盒测量与切页规划）
- `X-FORBID-004`（文件读取限定 workspace 边界）

## 4. 相关链路

- `PRV-VIEW`
- `ED-EDIT`

## 5. 生产者块

- `BR-PRV-DATA-002-RB-PRV-PRV-VIEW-040`（新增标注）位于 `src/components/prv/docxEngineBridge.ts`（`parseDocxBytesForPreview` / `loadDocxForPreview`）
- `BR-PRV-DATA-002-RB-PRV-PRV-VIEW-041`（新增标注）位于 `src/components/prv/pptxEngineBridge.ts`（`openPptxForPreview` / `loadPptxPreviewDeck`）
- `BR-PRV-DATA-002-RB-PRV-PRV-VIEW-031` 位于 `src/documentLayout/previewAdapter.ts`
- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-032` 位于 `src/documentLayout/embeddedFonts.ts`
- `BR-ED-DATA-003-RB-ED-ED-EDIT-050~053`（新增标注）位于 `src/documentLayout/paginationMeasure.ts`、`paginationLines.ts`、`paginationSlices.ts`、`paginationSections.ts`

## 6. 消费者块

- `BR-PRV-DATA-001-RB-PRV-PRV-VIEW-005, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-005` 位于 `src/components/prv/DocxPreview.tsx`
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003` 位于 `src/components/prv/PrvPanel.tsx`
- `BR-ED-DATA-003-RB-ED-ED-EDIT-031 / 033 / 039` 位于 `src/documentLayout/engine.ts`
- `BR-ED-DATA-003-RB-ED-ED-EDIT-032` 位于 `src/documentLayout/editorAdapter.ts`
- `BR-ED-DATA-003-RB-ED-ED-EDIT-035` 位于 `src/documentLayout/pageObjects.ts`

## 7. 路径上的空规则块

路径上无未分类的 `rules: []` 块。内化后的底层解析子模块通过门面块承接 `BR-PRV-DATA-001` / `BR-PRV-DATA-002` / `BR-ED-DATA-003`。

## 8. boundary 假设

- 原生 `.docx` 与 `.pptx` 的 `DiskState` 经只读通道读取，解析结果仅用于构建前端只读 `DisplayState`，绝不改写源文件、不产生 `LogicalState` 脏态。
- `src/documentLayout/` 对 `ED` 的测量与切页仅消费当前 `LogicalState` 的 DOM 几何并产出派生 `DisplayState` 分页装饰，不修改文档内容。

## 9. 运行时假设

- 所有只读解析、行盒测量与切页算法保持原仓库的具体代码与函数逻辑不变（仅更新模块相对导入路径、内联 `FOOTNOTE_SEPARATOR_H = 16`、将 `splitXmlChildren` 迁入 `xml-utils.ts`，并移除未调用的写回/编辑文件与 `blank.ts`）。
- 100% 浏览器进程内离线运行，无外部二进制或网络请求。

## 10. 疑似不变量破坏

- 风险点：
  1. 移除 `blank.ts` 后，现有测试文件（`PrvToolbar.test.tsx`、`edRuntime.test.ts`）若仍从生产模块导入 `buildBlankDocx` / `createBlankPptx` 会导致编译失败 → 在测试文件内使用本地最小 ZIP 构造辅助函数替代，保持测试数与断言强度 100% 不变。
  2. 许可证合规风险 → 将 `GENOFFICE-LICENSE`、`GENOFFICE-NOTICE` 迁入 `src/components/prv/`，保留 `vendor/emf-converter/LICENSE`（Apache-2.0）与 `vendor/mtx/LICENSE`（MPL-2.0），并同步根 `LICENSE`。

## 11. 验证计划

1. 运行 `npx tsc --noEmit` 与 `npm run build` 验证 TypeScript 类型检查与 Vite 生产打包通过。
2. 运行 `npm run governance:generate` 与 `npm run product:generate` 刷新 `ADUS`、产品能力沙盘与功能台账。
3. 运行 `npm run test:governance` 与 `npm run product:audit` 验证测试治理注册表（0 未映射可执行文件、文件预算守恒）与产品能力追溯通过。
4. 按实际 `changed_files` 运行 `npm run test:plan` 与 `npm run test:related`，以及 `npm run governance:audit -- --issue .governance/issues/GENOFFICE-REFACTOR-GOVERNANCE-01.md`。

## Expected Behavior

- `packages/genoffice/` 目录彻底移除，仓库顶层不再存在 `packages/` 游离源码目录。
- 原 `docs-renderer` 分页测量、分节、行切分与切片核心模块内化为 `src/documentLayout/pagination*.ts`（剔除 2,213 行未使用的 `line-metrics.ts`），并标注 `@GOV`。
- 原 `docx-engine` 与 `pptx-engine` 只读解析模块内化为 `src/components/prv/docx-parser/`、`src/components/prv/pptx-parser/` 与 `src/components/prv/ooxml-shared/custgeom.ts`，彻底剔除 `generate.ts`、`patch.ts`、`blank.ts` 及 23 个 PPTX 编辑/写回/动画源文件与 191 个外部测试文件。
- 所有只读解析与分页函数体保持原仓库实现不变，所有前端与后端测试、治理审计 100% 通过。

## Validation Commands

```bash
npx tsc --noEmit
npm run build
npm run governance:generate
npm run product:generate
npm run product:audit
npm run test:governance
npm run test:plan -- --files [actual_changed_files]
npm run test:related -- --files [actual_changed_files]
npm run governance:audit -- --issue .governance/issues/GENOFFICE-REFACTOR-GOVERNANCE-01.md
```

## Scope Lock

```yaml
task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
status: SCOPED
scope_mode: explicit
confirmation: YES
allowed_files:
  - packages/genoffice/** # 移除独立顶层目录及其下 303 个文件
  - src/documentLayout/** # 内化 docs-renderer 分页核心并更新适配器导入与 @GOV
  - src/components/prv/** # 内化 docx-parser、pptx-parser、ooxml-shared、许可证声明并更新桥接层与测试
  - src/services/edRuntime.test.ts # 移除对 packages/genoffice/docx-engine blank 的导入，改用测试内联最小 docx 构造
  - vite.config.ts # 移除已废弃的 **/packages/genoffice/** 测试排除项
  - LICENSE # 同步内化后的 GenOffice 及其子组件 Apache-2.0 / MPL-2.0 路径声明
  - README.md # 同步架构目录树与原生预览路径说明
  - CLAUDE.md # 如有引用同步更新
  - docs/00_core/A-CORE-C-P-01_APC.md # 人类裁决 3 授权：同步 §4.1 PRV 模块描述与变更记录
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 自动派生刷新
  - docs/00_core/generated/** # product:generate 自动派生刷新
  - docs/01_modules/PRV/** # 同步 PRV 需求与技术设计中的原生预览源码路径描述
  - docs/01_modules/ED/** # 同步 ED 技术设计中的原生预览与共享布局路径描述
  - docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md # 同步前端架构总图路径说明
  - docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md # 同步验证文档中的预览路径说明
  - .governance/test-governance.json # 移除 PRV.source_globs 中失效的 packages/genoffice/**
  - .governance/product-capability-registry.json # 同步产品能力注册表中的原生预览实现路径说明
  - .governance/function-ledger.json # product:generate 自动派生刷新
  - .governance/issues/GENOFFICE-REFACTOR-GOVERNANCE-01.md # 本任务 Issue Trace 与 Runtime Report
  - .governance/issues/ED-PRV-EMBED-01.md # 保留工作区并行任务产物
  - .governance/active_scope.json # 更新活跃 Scope Lock
  - scripts/test_governance.test.mjs # 保留工作区并行修改并在需要时验证测试治理断言
  - src/components/ed/** # 保留工作区并行任务未提交改动
  - src/services/prvService.ts # 保留工作区并行任务未提交改动
  - src/services/prvRuntime.test.ts # 保留工作区并行任务未提交改动
  - src-tauri/src/lib.rs # 保留工作区并行任务未提交改动
  - src-tauri/src/prv/** # 保留工作区并行任务未提交改动
  - src-tauri/tauri.conf.json # 保留工作区并行任务未提交改动
  - docs/01_modules/AG/** # 保留工作区并行任务未提交改动
  - src-tauri/src/ag/** # 保留工作区并行任务未提交改动
  - src-tauri/src/reference/context.rs # 保留工作区并行任务未提交改动
  - src-tauri/src/types/mod.rs # 保留工作区并行任务未提交改动
  - src/components/ag/** # 保留工作区并行任务未提交改动
  - src/components/de/** # 保留工作区并行任务未提交改动
  - src/services/agRuntime.test.ts # 保留工作区并行任务未提交改动
  - src/services/agService.ts # 保留工作区并行任务未提交改动
  - src/services/edBlockOps.ts # 保留工作区并行任务未提交改动
  - src/services/edLocate.ts # 保留工作区并行任务未提交改动
  - src/services/edOperations.test.ts # 保留工作区并行任务未提交改动
  - src/services/referencePayload.ts # 保留工作区并行任务未提交改动
forbidden_files:
  - ADU.md # 静态治理规则源，禁止修改
  - ADP.md # 开发过程运行时协议，禁止修改
  - AGENTS.md # AI 会话准则，禁止修改
  - governance.config.json # 治理路径配置，禁止修改
  - docs/01_modules/SYS/A-SYS-C-T-01_系统总体架构.md # 保持冻结
  - src-tauri/src/doc/** # 本次仅重构前端 genoffice，不触碰后端 Rust DOC 引擎
scope_reason: 人类裁决 1-3 明确确认内化目录结构（具体代码与函数直接复制原仓库）、不保留 blank.ts、授权更新 APC 与相关治理文档及注册表。
```

## Task Runtime Report — GENOFFICE-REFACTOR-GOVERNANCE-01

```yaml
task_type: CODE_CHANGE
governance_phase: VALIDATION
final_state: READY
issue_trace: .governance/issues/GENOFFICE-REFACTOR-GOVERNANCE-01.md

changed_files:
  - packages/genoffice/** # 删除全部 303 个文件（约 4.98 万行），彻底消除顶层独立游离目录
  - src/documentLayout/dom-range.ts # 内化原 docs-renderer DOM Range 复用槽
  - src/documentLayout/pagination-types.ts # 内化原 docs-renderer 分页类型定义
  - src/documentLayout/pagination-measure.ts # 内化原 docs-renderer DOM 块盒测量并补齐 @GOV (BR-ED-DATA-003, BR-PRV-DATA-002)
  - src/documentLayout/pagination-slices.ts # 内化原 docs-renderer 分节切页算法（内联 FOOTNOTE_SEPARATOR_H=16，移除 2,213 行 line-metrics.ts）并补齐 @GOV
  - src/documentLayout/pagination-lines.ts # 内化原 docs-renderer 行切分与字形缓存纪元并补齐 @GOV
  - src/documentLayout/pagination-sections.ts # 内化原 docs-renderer 分节几何与分栏计算并补齐 @GOV
  - src/documentLayout/{engine,editorAdapter,previewAdapter,embeddedFonts,pageObjects}.ts # 切换至内化后的分页与类型模块
  - src/components/prv/ooxml-shared/custgeom.ts # 内化共享 DrawingML 自定义几何解析器
  - src/components/prv/docx-parser/** # 内化原 docx-engine 28 个只读解析源文件与 vendor/emf-converter（剔除 generate/patch/blank/protection/resource-cleanup/text-patch 等写回死代码与 97 个外部测试文件）
  - src/components/prv/pptx-parser/** # 内化原 pptx-engine 16 个只读解析源文件与 vendor/mtx（剔除 23 个编辑/动画/写回源文件、blank.ts 与 94 个外部测试文件）
  - src/components/prv/{GENOFFICE-LICENSE,GENOFFICE-NOTICE} # 保留 Apache-2.0 许可证与内化裁剪附注
  - src/components/prv/{DocxPreview.tsx,docxEngineBridge.ts,pptxEngineBridge.ts,pptxSlideRenderer.tsx,pptxChartRenderer.tsx,PrvToolbar.test.tsx} # 切换至内化解析模块，补齐桥接层 @GOV，移除 createBlankPptx 生产导出并在测试内联最小夹具
  - src/services/edRuntime.test.ts # 切换至内化 docx-parser 并内联测试最小 docx 构造
  - vite.config.ts # 移除已废弃的 **/packages/genoffice/** 测试排除项
  - .governance/test-governance.json # 移除 PRV.source_globs 中失效的 packages/genoffice/**
  - .governance/product-capability-registry.json # 同步原生预览实现路径描述
  - .governance/function-ledger.json # product:generate 自动刷新
  - LICENSE, README.md, docs/00_core/A-CORE-C-P-01_APC.md, docs/00_core/A-CORE-C-R-01_ADUS.md, docs/00_core/generated/**, docs/01_modules/PRV/**, docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md, docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md, docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md # 四重治理与权威文档路径同步

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: 人类已作出裁决 1-3（确认内化目录并保持原仓库具体代码实现、不保留 blank.ts、授权更新 APC 及相关文档）。

mapping_chain:
  status: complete
  evidence: REQ-CORE-004 / REQ-PRV-001~004 -> BR-PRV-DATA-001 / BR-PRV-DATA-002 / BR-ED-DATA-003 -> PRV-VIEW / ED-EDIT -> @GOV (RB-ED-ED-EDIT-050~053, RB-PRV-PRV-VIEW-040~043) -> PrvToolbar.test.tsx / prvRuntime.test.ts / edRuntime.test.ts / PaginationSuite.test.ts.

test_impact:
  changed_files: [src/documentLayout/**, src/components/prv/**, src/services/edRuntime.test.ts, vite.config.ts, .governance/test-governance.json, .governance/product-capability-registry.json, docs/**]
  direct_modules: [AG, CORE, DOC, ED, ENT, PRV, SYS, WS]
  affected_modules: [ACCT, AG, AST, CBT, CORE, DE, DOC, ED, ENT, KB, PRV, REF, SYS, TPL, WS]
  selection: [product:test, test:governance, frontend-full, tsc, governance:audit]

validation:
  - npx tsc --noEmit # passed (0 errors)
  - npm run build # passed (tsc && vite build, 595 modules bundled cleanly)
  - npm run governance:generate # passed (466 @GOV blocks, 108 rules, 27 chains, 115 test assets, 1321 tests)
  - npm run product:generate && npm run product:audit # passed (0 findings, 0 warnings)
  - npm run test:governance # passed (29/29 tests passed, 256 executable sources checked, 0 unmapped executable sources, 0 unowned tests, 0 findings)
  - vitest run --maxWorkers=4 # passed (29/29 test files passed, 795/795 tests passed)
  - npm run governance:audit -- --issue .governance/issues/GENOFFICE-REFACTOR-GOVERNANCE-01.md # passed (status=passed, 0 governance_findings)
  - 实机桌面窗口验证（人类确认） # passed：01_原生DOCX只读预览_全要素样本.docx load_ready (51 blocks, 173ms) 与 文档/演示文稿/商务汇报.pptx load_ready (21 slides, 11 media_assets, 1381ms) 全部正常加载呈现，人类指示「OK，闭合本次治理」

stop_conditions:
  - 无

recovery:
  - 无

unresolved_items:
  - 工作区中并行任务（AG-BASELINE-CONVERGENCE-01 与 ED-PRV-EMBED-01）的未提交改动已原样保留，未回滚或混入本任务逻辑。
  - G5 实机 macOS WKWebView 与复杂 Word/WPS 样本的人工系统验收不在本次内部架构重构范围，维持既有 pending 状态。
```
