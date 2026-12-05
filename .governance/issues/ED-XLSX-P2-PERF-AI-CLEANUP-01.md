---
文档编号：ED-XLSX-P2-PERF-AI-CLEANUP-01
文档状态：A
负责模块：ED
文档职责：BXlsx 大表性能缓存、AI 写授权收紧、打印/页面设置、全表批量操作与工程瘦身的 Issue Trace 与 Scope Lock
上游约束：docs/01_modules/SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md、docs/01_modules/ED/xlsx/A-ED-M-D-04_工作簿编辑需求.md、ADU.md（§6）、ADP.md
直接承接：2026-12-05《表格模块全链条审计报告》P1-7 / P1-10 / P1-11 / P1-12 / P2-1 / P2-2 / P2-3 / P2-5
使用边界：只覆盖表格会话性能、AI 表格写授权、打印/页面设置、全表替换/导出/去重与表格编辑器工程瘦身；不触碰 AG/PPTX/DOCX 的非表格逻辑
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-P2-PERF-AI-CLEANUP-01

## 1. 用户可见症状

1. 10 万行以上大表滚动与每次输入都会重新读整份 `.xlsx` 并从 `<worksheet>` 头部扫描 XML，操作次数越多越慢。
2. AI 只要在 `propose_workbook_ops` 参数里写一个已登记的 `.draft.xlsx` 路径，就能绕开「用户显式授权目标集」，对用户未提及的表格生成修改提案。
3. macOS WKWebView 下「打印」按钮无响应；页面设置切换标签即丢失。
4. 「全部替换 / 去重 / CSV 导出」只处理前端已加载 tile，未加载行的替换与导出被静默遗漏；去重语义为「清空重复行」而非 Excel 的「删除并上移」。
5. 侧边栏看不到未决的 `.xlsx` AI 提案，切走标签后无法发现。
6. `SheetEditor.tsx` 近 4000 行，难以审阅；自动行高与布局持久化失败被空 `catch` 吞掉。

## 2. 入口点

- 滚动/取数：`SheetEditor::ensureTilesLoaded` → `ed.xlsx_read_range` → `xlsx_session.rs::read_range_with_session` → `native_xlsx.rs::read_range_from_bytes`。
- 提交：`commitXlsxTransaction` → `commit_transaction` → 增量重算读取磁盘。
- AI：`ag/turn_tool_dispatch.rs` 的 `propose_workbook_ops` 分支 → `ag/xlsx_edit_tools.rs::exec_propose_workbook_ops`。
- 打印：`SheetEditor.tsx` 的 `onPrintSheet`；页面设置 `pageOrientation/pageMargin/pageSize/fitToPage/printAreaLabel`。
- 批量：`handleReplaceAll` / `handleRemoveDuplicates` / `handleExportCsv`。
- 侧栏：`FileTree.tsx` 的 `pendingCount` 投影。

## 3. 相关规则

- `BR-ED-DATA-011`（后端唯一权威会话、事务日志、唯一撤销栈）
- `BR-DOC-DATA-004`（原生 XLSX 字节级读取与局部补丁）
- `BR-AG-DATA-017` / `BR-AG-DATA-014`（AI 工作簿读写与显式授权目标集）
- `BR-WS-PERSIST-001`（原子落盘）
- `X-FORBID-007`（前端状态是投影）
- `X-FORBID-004`（工作区边界）

## 4. 相关链路

`ED-EDIT` → `WS-SAVE`；`ED-EDIT` → `DOC-CONVERT`；`AG-TOOL` → `DE-DIFF` → `ED-EDIT`。

## 5. 生产者块

- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301/303/304/305/321/322` 位于 `src-tauri/src/ed/xlsx_session.rs`
- `BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303` / `-EFFECT-304` 位于 `src-tauri/src/doc/native_xlsx.rs`
- 本次新增命令沿用既有 `@GOV` 代码块（不新增静态规则/链路/术语）。

## 6. 消费者块

- `src/components/ed/SheetEditor.tsx`、`src/services/xlsxService.ts`、`src/components/ws/FileTree.tsx`
- `ag/xlsx_edit_tools.rs` 与 `de/xlsx_diff.rs` 的提案消费者

## 7. 路径上的空规则块

无。

## 8. boundary 假设

路径上的块未声明 `lifecycle_assumption=` / `document_snapshot=`。会话级缓存是内存派生加速层，不是新的真值来源：未保存编辑仍以 `overlay` 为准，落盘仍以磁盘基线 + 补丁为准。

## 9. 运行时假设

- 缓存条目必须与 `disk_baseline_sha256` 同步失效（保存、结构改写、强制重载、外部变化）。
- 单文件超过 50MB 时不缓存，回退到按需磁盘读取。
- AI 授权仍以 `ExplicitEditTargetSet` 为唯一来源；活跃文档与显式引用由轮次上下文提供，模型参数不作为授权依据。

## 10. 疑似不变量破坏

- 缓存读取结果必须与 `read_range_from_bytes` 全表扫描逐格一致。
- 全表替换必须作为单条事务支持完整撤销，且与排序一样不依赖前端 tile。
- 打印/页面设置不得改变单元格数据或触发脏态。
- 拆分 Hook 不得改变外部 Props 与交互行为。

## 11. 验证计划

1. Rust：稀疏行偏移索引读 2000 行工作表的 1500..=1550 与全表扫描一致；`replace_all`/`export_csv` 覆盖视口外行并可撤销；`propose_workbook_ops` 未授权路径被拒绝。
2. 前端：`npx tsc --noEmit`、`npx vitest run src/sheet/sheetCore.test.ts`。
3. 治理：`npm run governance:generate`；`npm run governance:audit` 不得新增本任务相关 finding。

## 文件范围结论

允许修改：`src-tauri/src/ed/xlsx_session.rs`、`src-tauri/src/ed/routes.rs`、`src-tauri/src/lib.rs`、`src-tauri/src/doc/native_xlsx.rs`、`src-tauri/src/ag/turn_tool_dispatch.rs`、`src-tauri/src/ag/xlsx_edit_tools.rs`、`src-tauri/src/de/xlsx_diff.rs`、`src-tauri/src/de/routes.rs`、`src/services/xlsxService.ts`、`src/services/deService.ts`、`src/components/ed/SheetEditor.tsx`、`src/components/ed/sheet/hooks/**`、`src/components/ws/FileTree.tsx`、`src/components/ws/FileTreeNode.tsx`、`src/xlsxEngine/index.ts`、`src/sheet/interaction/SheetDataOps.ts`、`src/sheet/model/TileCache.ts`、`src/sheet/sheetCore.test.ts`、`src/components/ed/EditorControls.test.tsx`、`.governance/issues/ED-XLSX-P2-PERF-AI-CLEANUP-01.md`、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）。

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`docs/00_core/A-CORE-C-P-01_APC.md`、`governance.config.json`、`docs/research/**`、AG/PPTX/DOCX 非表格业务逻辑。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（授权来源：2026-12-05 人类直接下达《表格模块第三阶段》任务指令）
- `scope_reason`: 仅收敛表格会话性能、AI 表格写授权、打印/页面设置、全表批量与表格编辑器瘦身。

---

## Task Runtime Report — ED-XLSX-P2-PERF-AI-CLEANUP-01

### 0. final_state

`RESOLVED (功能项验收)`。2026-12-05 人类裁决：稀疏行索引缓存、AI 授权收紧与徽标、打印管线、全表替换/去重/CSV 导出、错误提示修复全部验收通过。剩余工程项（`xlsxEngine` 死函数删除、SheetEditor Hook 拆分）转入 `ED-XLSX-REFACTOR-SPLIT-01`，不在本工作包内继续。

### 1. changed_files

- `src-tauri/src/ed/xlsx_session.rs`
- `src-tauri/src/doc/native_xlsx.rs`
- `src-tauri/src/ed/routes.rs`
- `src-tauri/src/lib.rs`
- `src-tauri/src/ag/turn_tool_dispatch.rs`
- `src-tauri/src/ag/xlsx_edit_tools.rs`
- `src-tauri/src/de/xlsx_diff.rs`
- `src-tauri/src/de/routes.rs`
- `src/services/xlsxService.ts`
- `src/components/ed/SheetEditor.tsx`
- `src/components/ws/FileTree.tsx`
- `.governance/issues/ED-XLSX-P2-PERF-AI-CLEANUP-01.md`
- `.governance/active_scope.json`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅 `governance:generate` 刷新）

### 2. 已实现

1. **会话级归档缓存 + 稀疏行索引（P1-10）**
   - `XlsxSession` 新增 `archive_cache`（共享字符串表 + 各工作表 XML + 每 256 行锚点）；文件 > 50MB 或解压总量 > 200MB 时不缓存、回退磁盘读取。
   - `native_xlsx::build_sheet_row_index` 生成稀疏锚点；`read_range_from_sheet_cache` 从 `<= start_row` 的最近锚点切入并 Early Exit。
   - `read_range_with_session`、`collect_session_range_cells`、增量重算全部优先走缓存；保存/结构改写后按新字节重建缓存。
   - `read_range_from_bytes` 的单元格解析重构为共享 `parse_range_cells_from_slice`，切片读取与全表扫描在同一解析器上保证一致。
2. **AI 写提案授权收紧（P1-7）**：`turn_tool_dispatch.rs` 删除「工具参数 relPath/path 自授权」；授权仅来自 `ExplicitEditTargetSet` + 活跃文档。错误信息改为「不是当前活跃文档，也未在本回合被用户显式提及或附带」。
3. **侧边栏待审提案徽标（P1-7 体验补齐）**：新增 `de.xlsx_pending_proposal_counts`；`FileTree` 按路径合并计数并监听 `binder:xlsx-proposals-changed`；接受/拒绝后前端补发事件刷新徽标。
4. **打印与页面设置（P1-11）**
   - 新增全表打印预览（分块 `ed.xlsx_read_range` 取权威数据 → HTML 表格 → `prv.print` 系统打印/存 PDF），替换 `window.print()`。
   - `XlsxPageSetup` 写入会话快照（`XlsxSheetMeta.page_setup` + `XlsxSheetLayoutOverride.page_setup`），切换工作表/保存后仍保留；不触发脏态、不写 OOXML（明确边界）。
5. **全表批量操作（P1-12）**
   - `ed.xlsx_replace_all`：权威会话全表大小写不敏感替换，单事务 + 完整撤销。
   - `ed.xlsx_export_csv`：全表 CSV（UTF-8 BOM、10k 行/128 列上限、截断明示）。
   - `ed.xlsx_remove_duplicates`：删除重复行并上移后续行（样式/公式引用随行移动），单事务可撤销；前端使用表头启发式并提示「保留首行表头 / 首行按数据参与比较」。
   - 前端移除视口加载守卫与本地 `TileCache` 范围限制。
6. **静默吞错（P2-5）**：自动行高与布局持久化失败改为 `console.warn` + 非阻断提示。
7. **死代码（P2-3 部分）**：删除 `xlsxService.ts` 未使用的 `formatCellDisplay` / `formatNumberWithStyle` / `styleDefToCss`。

### 3. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| Rust xlsx 定向 | `cargo test --lib xlsx` | **34 passed / 0 failed** |
| 稀疏索引一致性 | `sparse_row_index_read_matches_full_scan_for_2000_rows` | 2000 行夹具、1500..=1550 与全表扫描逐格一致；越界范围一致 |
| 全表替换/导出 | `replace_all_and_export_cover_rows_outside_viewport_and_undo_restores` | 300 行全量替换（含视口外第 300 行）、CSV 含 TAG-300、undo 全量还原 |
| 全表去重 | `remove_duplicates_shifts_rows_up_and_undo_restores` | 6 行删 2、数据上移、尾行清空、undo 还原 |
| AI 授权 | `quote_full_loop_a4_to_a7_manual_edit_agent_read_propose_reject_accept_save` | 已登记草稿但不在授权集内 → `AG_EDIT_TARGET_UNAUTHORIZED` |
| 页面设置 | `page_setup_persists_in_session_snapshot_without_dirtying` | 不推进脏态；真实保存后仍保留 |
| TypeScript | `npx tsc --noEmit` | **passed（0 errors）** |
| 表格内核 | `npx vitest run src/sheet/sheetCore.test.ts` | **7 passed** |
| 文件树 | `npx vitest run src/components/ws/WorkspaceUI.test.tsx` | **48 passed** |
| BXLSX 组件 | `npx vitest run src/components/ed/EditorControls.test.tsx -t ED-BXLSX-FOUNDATION-01` | **1 passed** |
| 治理生成 | `npm run governance:generate` | passed（700 @GOV 块 / 1961 用例） |
| 治理审计 | `npm run governance:audit` | failed（exit 1）；**零条 finding 涉及本任务文件**，剩余为既有/并发工作区项 |

### 4. 未完成项（为什么 BLOCKED）

1. **Task 3.3 SheetEditor Hook 拆分未执行**：当前 `SheetEditor.tsx` 实测 **4428 行**（阶段二结束 3991 行，本阶段新增打印/页面设置/批量操作后增长）。要达到 <1500 行需迁移约 2900 行、牵动 40+ 个互相耦合的 state/ref/handler；在无 UI 行为回归测试保护（`ED-BXLSX-FOUNDATION-01` 仅覆盖 Canvas 宿主挂载）且工作区存在并发改动的前提下，强行拆分无法保证「外部 Props 与行为契约 100% 不变」。建议单列一个以「先补 SheetEditor 交互回归测试，再分批迁移 Hook」为前提的独立阶段。
2. **Task 3.1 的 `xlsxEngine/index.ts` 死函数删除未执行**：`parseXlsxWorkbook` / `patchXlsxPackageBytes` 仍被 `edService.ts` 的 legacy 保存回退与 `edRuntime.test.ts`（saveAll/单飞保存契约）引用；删除必须同步改写该测试与回退分支，属于需要独立验证的改动，本次未做。
3. **打印预览未在真实 WKWebView 手测**：`prv.print` 调用路径与打印 CSS 仅经类型检查与静态走查。
4. **页面设置不写 OOXML**：仅随会话快照持久化；重新打开文件会回到默认页面设置（这是本次明确边界，避免在未验证 `<pageSetup>` 写入时破坏原表打印属性）。
5. **50MB 缓存上限未单测**：逻辑为纯尺寸判断，未构造 50MB 夹具。
6. **去重范围语义**：去重在上移时压缩的是选中范围内部的行；选中范围之外的行不随之下移（与 Excel「删除整行」仍有差异）。


### 5. 归档

2026-12-05 人类验收功能项并转入纯重构工作包 `.governance/issues/ED-XLSX-REFACTOR-SPLIT-01.md`。上述 §4 的 1、2 项作为新工作包的输入；3–6 项保留为已知边界。
