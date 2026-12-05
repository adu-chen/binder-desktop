---
文档编号：FORMAT-CATALOG-HOST-ROUTING-01
文档状态：A
负责模块：SYS（跨模块契约）+ ED / PRV / WS / AG / DE（消费方）
文档职责：批次 0——文件格式能力单一真源、Editor 对非 rich_doc 会话的越权装载切断、新格式准入原则与审计基线口径
上游约束：ADU.md（§3.2 / §4 / §6）、ADP.md、A-SYS-C-T-02（前端交互架构与流程总图）、A-ED-M-T-01（编辑器技术设计）、A-PRV-M-T-01（预览输出技术设计）
直接承接：2026-12-05 人类《批次 0：格式能力单一真源与宿主所有权切口》任务指令
使用边界：只收敛扩展名判定与宿主路由，不新增格式、不改预览/编辑视觉与协议、不改 diff 生成链；Rust 侧只做判定表收敛，不改 IPC 形状
变更要求：Scope 扩展须经人类确认并同时更新本文件与 `.governance/active_scope.json`
---

# Issue Trace — FORMAT-CATALOG-HOST-ROUTING-01

## 1. 用户可见症状

无新增可见功能；现存可观察缺陷有两条：

1. 打开 `.html/.htm`（`html_canvas`）、`*.draft.pptx`（`pptx`）、可编辑 `.xlsx`（`sheet`）时，`Editor.tsx` 仍在隐藏态把整篇内容按纯文本装进 TipTap（`Editor.tsx:2987`），与真正的宿主形成两份内容投影，脏态与 AI 上下文存在读错一份的风险。
2. 扩展名判定分散在 6 处以上（`PREVIEW_ONLY`、`MEDIA_TYPES`、`PrvPanel` 三组集合 + `modeOf`、`tableData.isTableFile`、`uiAgentBridge` 内联集合、`editorHostRegistry`、`FileTree.DIRECT_EDITABLE_DOC_TYPES`、Rust `prv/mod.rs` 三处），已经漂移：`uiAgentBridge` 的预览集合缺 `svg/bmp/avif/ico` 且未覆盖 office；`DIRECT_EDITABLE_DOC_TYPES` 缺 `htm`。

## 2. 入口点

- `src/components/ws/FileTree.tsx` → `handleOpenFile` / `handlePreviewFile` / `create`（新建后分流）
- `src/components/ws/FileTreeNode.tsx` → `previewable` 判定
- `src/components/prv/PrvPanel.tsx` → `modeOf(path)`
- `src/services/tableData.ts` → `isTableFile` / `loadTableData`
- `src/services/uiAgentBridge.ts` → `executeUiBridgeRequest` 自动开目标文档分支
- `src/shell/Workbench.tsx` → 宿主分派（`resolveEditorHostKind`）
- `src/components/ed/Editor.tsx` → 会话装载 effect（`Editor.tsx:2913` 起）
- `src/components/ed/editorHostRegistry.ts` → `resolveEditorHostKind`
- `src/components/ed/OutlinePanel.tsx` → `activeHostKind`
- `src-tauri/src/prv/mod.rs` → `render_preview` / `export` / `is_browser_openable_ext`

## 3. 相关规则

- `BR-PRV-DATA-001`（预览只读硬边界）
- `BR-PRV-DATA-002`（预览转换/导出管线）
- `BR-ED-STATE-001`（编辑会话与脏态：打开→装载→保存）
- `X-FORBID-007`（前端不另立权威状态）
- `X-FORBID-004`（工作区文件边界）、`X-SEQ-004`（转换唯一通道）
- 本次新增：`BR-SYS-DATA-012`（文件格式能力单一真源）、`X-SHARED-003`（格式准入与渲染红线），登记于 `A-SYS-C-T-02`。

## 4. 相关链路

`PRV-VIEW`、`ED-EDIT`、`DE-DIFF`（Diff 宿主判定消费）、`SYS-UI-BRIDGE`（Agent 自动开文档消费）。不新增链路。

## 5. 生产者块

- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001/002/003` 位于 `src-tauri/src/prv/mod.rs`
- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003` 位于 `src/components/prv/PrvPanel.tsx`
- `BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-007` 位于 `src/services/uiAgentBridge.ts`
- 本次新增：`BR-SYS-DATA-012-*` 位于 `src/types/fileFormats.ts`；`BR-SYS-DATA-012-GUARD-ED-ED-EDIT-*` 位于 `src/components/ed/editorHostRegistry.ts`

## 6. 消费者块

`src/shell/Workbench.tsx`、`src/components/ws/FileTree.tsx`、`src/components/ws/FileTreeNode.tsx`、`src/components/prv/PrvPanel.tsx`、`src/services/tableData.ts`、`src/services/uiAgentBridge.ts`、`src/components/ed/OutlinePanel.tsx`、`src/diffCore/hostRegistry.ts`、`src-tauri/src/prv/mod.rs`。

## 7. 路径上的空规则块

`editorHostRegistry.ts`、`FileTreeNode.tsx`、`FileTree.tsx`、`tableData.ts`、`OutlinePanel.tsx` 当前无 `@GOV` 块。本次只对新增单一真源与新增守卫补标注，既有未标注块按审计既有口径（warning）不在本 Scope 内补齐，记入 unresolved_items。

## 8. boundary 假设

- `PrvPanel` 的 `in=previewablePath`、`out=readOnlyRender` 假设不变；改造后仍不产生编辑入口。
- `prv.export` 的 `in=sourceFile`、`out=convertedFile`、`does_not=mutate_source` 假设不变；本次只把白名单来源改为单表。
- `uiAgentBridge` 的 `out=uiToolResponse` 假设不变；自动开文档分支的打开目标从「office 一律 doc」收敛为「按格式默认表面」，属行为修正，记录于 §10。

## 9. 运行时假设

- `Workbench` 每次渲染可读取 `edStore` 会话的 `editFormat`；`Editor` 装载 effect 的 `openPath/loadSeq` 顺序不变。
- `draftCore` 中 `resolveDiffHostKindForDiff` 已传 `editFormat`，本次不改其判定顺序。
- Rust `open_workbook_auto` / `export` 的调用点与错误码不变。

## 10. 疑似不变量破坏

- **破坏风险 1**：`uiAgentBridge` 预览集合收敛后，`.docx/.pptx/.xlsx` 的自动打开从 `openDoc` 变为 `openPreview`（当前 `openDoc` 对二进制会 `WS_NOT_UTF8` 失败并被吞掉）。这是修正，但属可见行为变化，必须在验收中单列。
- **破坏风险 2**：`FileTree` 直接可编辑计数补 `htm` 后，文件树底部「可编辑」计数会增加（修正）。
- **破坏风险 3**：`Editor` 停止装载非 rich_doc 会话后，`EditorStatusBar` 在隐藏态显示空指标；隐藏态不可见，不构成回归，但需确认无其它消费方读取该隐藏态字数。
- 不变量：所有 `resolveEditorHostKind` 现有输入的返回值保持不变（`EditorControls.test.tsx:3957` / `EditorCore.test.tsx:1170` 既有断言必须继续通过）。

## 11. 验证计划

1. `npx vitest run src/services/systemRuntime.test.ts src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx`
2. `cargo test --manifest-path src-tauri/Cargo.toml prv`
3. `npx tsc --noEmit` + `npm run build`
4. `npm run governance:generate`（新增 RULE/CONSTRAINT/代码块）→ `npm run governance:audit`，与基线（13 governance / 8 test_governance findings）逐条比对，新增必须为 0。
5. `npm run test:plan` / `test:related` 以实际 changed_files 重算。

## 文件范围结论

允许修改：

- `src/types/fileFormats.ts`（新增：声明式格式能力表 + 纯查询）
- `src/components/ed/editorHostRegistry.ts`（宿主判定改为查表 + 新增 `isRichDocSession` 守卫）
- `src/components/ed/Editor.tsx`（非 rich_doc 会话不装载）
- `src/components/ed/OutlinePanel.tsx`（宿主判定传 `editFormat`）
- `src/shell/Workbench.tsx`（宿主分派传 `editFormat`）
- `src/components/ws/FileTreeNode.tsx`（预览/媒体/可编辑判定改为查表）
- `src/components/ws/FileTree.tsx`（`PREVIEW_ONLY` 派生 + 直接可编辑计数查表）
- `src/components/prv/PrvPanel.tsx`（`modeOf` 改为查表）
- `src/services/tableData.ts`（`isTableFile` 改为查表）
- `src/services/uiAgentBridge.ts`（自动开文档分支改为查表）
- `src-tauri/src/prv/mod.rs`（三处扩展名判定收敛为单表 + 单测）
- `src/services/systemRuntime.test.ts`（单一真源一致性单测）
- `src/components/ed/EditorControls.test.tsx`（宿主守卫单测）
- `src/components/ed/EditorCore.test.tsx`（Editor 不装载非 rich_doc 会话的行为测试）
- `src/components/ws/WorkspaceUI.test.tsx`（既有夹具 `a.md` + `docType=xlsx` 的后端不变量冲突修正：docType 由扩展名派生，改为一致的 xlsx 夹具；断言语义不变）
- `scripts/test_governance.test.mjs`（SYS/ED 测试计数基线同步）
- `docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`（BR-SYS-DATA-012 + X-SHARED-003 + 变更记录）
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`（宿主所有权切口 + 变更记录）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`（格式单一真源复用 + 预览渲染红线 + 变更记录）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅 `governance:generate` 生成）
- `.governance/issues/FORMAT-CATALOG-HOST-ROUTING-01.md`
- `.governance/active_scope.json`

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`.governance/test-governance.json`（本次不新增源文件路径、不改测试文件预算）、`docs/research/**`、`cloud/**`、`site/**`、`src-tauri/src/ag/**`、`src-tauri/src/doc/**`、`src/components/ed/SheetEditor.tsx`、`src/components/ed/PptxEditor.tsx`、`src/components/ed/HtmlCanvasEditor.tsx`。

### Scope 修订记录

- 2026-12-05 VALIDATING 阶段：新增 `src/components/ws/WorkspaceUI.test.tsx`。原因：该既有用例以 `a.md` 路径 + `docType=xlsx` 构造节点，与 `workspace/listing.rs` 的「docType 由扩展名派生」不变量冲突；单一真源按扩展名判定后必须让夹具自洽。仅改夹具路径，断言与语义未变。已在 Task Runtime Report 中披露。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`（先补规则/契约，再改代码）
- `confirmation`: `YES`（2026-12-05 人类直接下达《批次 0》任务指令原文：「请在 Binder 仓库按 CLAUDE.md / ADP.md 流程启动 批次 0：格式能力单一真源与宿主所有权切口（先补设计规则/契约再改代码，S 级）」）
- `scope_reason`: 只做格式能力单一真源、宿主所有权切口与准入原则，不新增格式、不改 IPC 与业务规则语义。

---

## Task Runtime Report — FORMAT-CATALOG-HOST-ROUTING-01

### 0. final_state

`READY`。批次 0 三项范围全部落地：格式能力单一真源 + 一致性单测、Editor 非 rich_doc 会话装载切断（含 Workbench/OutlinePanel 会话格式透传）、新格式准入四问与预览渲染红线登记；审计相对基线零新增。

### 1. changed_files

- `src/types/fileFormats.ts`（新增：`FORMAT_SPECS` + `resolveOpenMode` / `resolvePreviewKind` / `isPreviewOnlyFormat` / `opensInEditor` / `getFormatSpec` / `extensionOf`）
- `src/components/ed/editorHostRegistry.ts`（宿主判定查表 + `isRichDocSession` 守卫）
- `src/components/ed/Editor.tsx`（非 rich_doc 会话不装载；切换回写/快照只对 rich_doc；`onUpdate` 纵深防御）
- `src/components/ed/OutlinePanel.tsx`（宿主判定传目标标签会话格式）
- `src/shell/Workbench.tsx`（宿主分派与 pptx 侧栏判定传会话 `editFormat`）
- `src/components/ws/FileTreeNode.tsx`（预览/可编辑判定查表，删除 `PREVIEW_ONLY` / `MEDIA_TYPES`）
- `src/components/ws/FileTree.tsx`（新建分流查表 + 直接可编辑计数查表，删除 `DIRECT_EDITABLE_DOC_TYPES`）
- `src/components/prv/PrvPanel.tsx`（`modeOf` 查表 + `unsupported` 明确提示，删除三组扩展名集合）
- `src/services/tableData.ts`（`isTableFile` 查表）
- `src/services/uiAgentBridge.ts`（Agent 自动开文档按默认打开表面分流）
- `src-tauri/src/prv/mod.rs`（`BACKEND_FORMAT_CAPABILITIES` 单表驱动 `render_preview` / `export` / `is_browser_openable_ext` + 单测）
- `src/services/systemRuntime.test.ts`（+4 一致性用例）
- `src/components/ed/EditorControls.test.tsx`（+1 宿主守卫用例）
- `src/components/ed/EditorCore.test.tsx`（+1 Editor 装载行为用例）
- `src/components/ws/WorkspaceUI.test.tsx`（既有夹具自洽修正，断言语义不变）
- `scripts/test_governance.test.mjs`（SYS/ED 测试计数基线同步）
- `docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`（§5.2 + `BR-SYS-DATA-012` + `X-SHARED-003`）
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`（§3.3 宿主路由与会话装载所有权）
- `docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md`（§4 承接 `X-SHARED-003` + 预览红线）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（`governance:generate` 生成）
- `.governance/issues/FORMAT-CATALOG-HOST-ROUTING-01.md`、`.governance/active_scope.json`

### 2. scope

- `mode`: explicit
- `status`: confirmed（2026-12-05 人类《批次 0》指令）
- 修订：VALIDATING 阶段补 `src/components/ws/WorkspaceUI.test.tsx`（夹具 `a.md` + `docType=xlsx` 与「docType 由扩展名派生」不变量冲突），仅改夹具路径，断言未变；已在本报告与 Issue Trace 登记。

### 3. phase_gate

- `status`: passed
- `evidence`: 先在设计文档登记 `BR-SYS-DATA-012` / `X-SHARED-003` 并 `governance:generate`（规则 registered、约束入表）后才改代码；G2 设计层承接既有 REQ-PRV-001/002/006、REQ-ED-* 的格式与宿主语义；未新增链路、状态机或 TERM。任务为人类直接下达的 S 级批次，未新增计划文档条目。

### 4. mapping_chain

- `status`: complete
- `evidence`: `BR-SYS-DATA-012` → 代码块 `DATA/QUERY/GUARD/RB-SYS-PRV-VIEW-001..007`、`RB/GUARD-ED-ED-EDIT-346/347`、`DATA-PRV-PRV-VIEW-007`；测试覆盖 `systemRuntime`（4）、`EditorControls`（1）、`EditorCore`（1）、`prv::backend_format_capabilities_are_single_source`；`X-SHARED-003` 涉及模块 SYS/WS/ED/PRV/DE/AG/DOC、链路 PRV-VIEW/ED-EDIT/DE-DIFF/SYS-UI-BRIDGE。

### 5. test_impact

- `changed_files`: 见 §1（20 个业务/文档文件）
- `direct_modules`: AG, CORE, DE, DOC, ED, ENT, PCG, PRV, SYS, WS
- `affected_modules`: ACCT, AG, AST, CBT, CORE, DE, DOC, ED, ENT, KB, PCG, PRV, REF, SYS, TPL, WS
- `selection`: frontend-full + rust-full（SYS 为 critical、文档变更影响多模块，选择器保守升级）

### 6. validation

- `npx tsc --noEmit` # passed（0 errors，含 `npm run build` 内建 tsc）
- `npm run build` # passed（45.81s，产物正常）
- `npm run governance:generate` # passed（724 @GOV 块 / 135 规则 / 21 约束 / 199 测试资产 / 1987 用例）
- `npm run governance:audit` # failed，但**与改动前基线逐条一致**：13 governance findings、8 test-governance findings、15 term findings、5 个失败检查项；新增 0、修复 0。`block_unannotated` 1322 → 1317（本次补标注）。
- 定向：`systemRuntime.test.ts` 26/26 passed；`WorkspaceUI.test.tsx` 48/48 passed；`cargo test --lib prv` 9/9 passed；`EditorCore.test.tsx` 35 passed / 3 failed（HEAD 基线同 3 条）；`EditorControls.test.tsx` 77 passed / 6 failed（HEAD 75/7，同为已知工具栏/水印/公式用例，运行顺序敏感）
- 全量前端：1146 passed / 22 failed / 1168；HEAD 基线 35 failed。相对 HEAD 新增的 4 条中，3 条为 `EditorControls` 顺序敏感用例、1 条 `deRuntime` 隔离运行通过。
- 全量 Rust：850 passed / 5 failed（`ag` / `doc` / `ipc` 既有失败；`prv` 全绿）
- `npm run test:related` # 失败于既有 `npm test`（15 failed / 1153 passed），命令链按设计中止

### 7. stop_conditions

无。

### 8. unresolved_items

- `PrvToolbar.getPreviewToolbarCapabilities` 的导出目标仍按 `ext === "docx"` 与 DOC service 判定，未纳入本次表（下一批）。
- `OutlinePanel.resolveSidebarCapabilities`、`layoutAuditProbe`、`FileTree` 新建 xlsx 特判、`docService`/`edDraft` 原生预览判定仍是格式判断点；其中 `edService.isMarkdownFile` 属编解码语义，不建议盲目查表。
- `tableData.isTableFile` 已无生产调用（仅测试），保留为薄别名，待消费者稳定后移除。
- `.txt` 仍由 TipTap 纯文本模式承载；`plain_text` 宿主未接入（装载守卫已就绪，接入时只改表项 `host` 与 Workbench 分支）。
- `uiAgentBridge` 对原生 office 的自动打开由「文档标签」改为「只读预览」（修正 `WS_NOT_UTF8` 失败路径），未做实机视觉感知回归。
- 全仓既有红基线与本批无关：ED 30/26、PRV 3/2、AG 4/3、CORE 2/1 测试文件预算超基线；`referencePayloadAttachments` 代码块类型混用；`EFFECT-AG-AG-TURN-026` 重复块 ID；`EditorControls` 已知 7 条工具栏用例不稳定。
