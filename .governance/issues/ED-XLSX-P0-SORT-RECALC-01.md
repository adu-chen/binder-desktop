---
文档编号：ED-XLSX-P0-SORT-RECALC-01
文档状态：A
负责模块：ED
文档职责：BXlsx 标准 XLSX 工作簿排序下沉与「重算/重载」解耦的 Issue Trace 与 Scope Lock
上游约束：docs/01_modules/SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md、docs/01_modules/ED/xlsx/A-ED-M-D-04_工作簿编辑需求.md、ADU.md（§6）、ADP.md
直接承接：2026-12-05《表格模块全链条审计报告》P0-1 / P0-2 / P1-8 / P1-12
使用边界：只覆盖工作簿排序、公式行引用平移、内存重算与 dirty 态重载保护；不覆盖 AI 提案、CF/DV 写回、预览渲染与打印
变更要求：Scope 扩展须按 ADP §3.3 经人类确认后更新本文件与 .governance/active_scope.json
---

# Issue Trace — ED-XLSX-P0-SORT-RECALC-01

## Resolution — RESOLVED (Baseline Accepted)

2026-12-05：人类裁决接受定向验证基线（Rust 定向 9/9、TypeScript 通过、前端定向 75/75），
全量仓库中的 AG/PPTX/Cloud 既有失败另案处理，本工作包关闭为 `RESOLVED (Baseline Accepted)`。
后续增量公式重算与 XML 子区块无损补丁见 `.governance/issues/ED-XLSX-P1-FORMULA-XML-01.md`。

## 1. 用户可见症状

1. 对大表执行排序（尤其 ⌘A 全选后排序）时，视口外未加载的行被当成空值整批清空，保存后原数据永久丢失；超过 5 万格时 ⌘Z 也无法恢复。
2. 排序后带相对引用的公式（如 `=A2+B2`）原样留在新行，引用指向错误单元格。
3. 点击 Ribbon「立即重算」会在用户不知情的情况下丢弃全部未保存编辑，红点消失、撤销栈清空。

## 2. 入口点

- 排序：`src/components/ed/SheetEditor.tsx::handleSort`（约 L2289）→ `src/sheet/interaction/SheetDataOps.ts::buildSortRangePatches`（L38）。
- 重算：`src/components/ed/SheetEditor.tsx` 的 `onRecalculate`（约 L2954）→ `setReloadToken` → 初始化 effect（约 L404）以 `forceReload = true` 调 `ed.xlsx_open_session` → `src-tauri/src/ed/routes.rs::route_xlsx_open_session` → `src-tauri/src/ed/xlsx_session.rs::open_or_get_session`。
- 重载：同一 `reloadToken` 通道，被 `binder:doc-restored` 与冲突横幅「放弃本地修改并重载」复用（SheetEditor L3371 起）。

## 3. 相关规则

- `BR-ED-DATA-011`（工作簿后端唯一权威会话、事务日志、唯一撤销栈、按范围读取合并磁盘基线与未保存增量）
- `BR-DOC-DATA-004`（原生 XLSX 读写、字节级局部补丁、公式缓存失效与 ECMA-376 校验）
- `BR-WS-PERSIST-001`（WS 原子落盘：临时文件 + 重命名）
- `X-FORBID-007`（前端会话状态是投影，不另立权威落盘态）
- `X-FORBID-004`（工作区边界；不做工作区外读写）

## 4. 相关链路

`ED-EDIT` → `WS-SAVE`；`ED-EDIT` → `DOC-CONVERT`（保存时的字节级补丁与校验）。

## 5. 生产者块

- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-301` 位于 `src-tauri/src/ed/xlsx_session.rs`（打开/复用权威会话）
- `BR-ED-DATA-011-QUERY-ED-ED-EDIT-302` 位于 `src-tauri/src/ed/xlsx_session.rs`（范围读取合并增量）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-303` 位于 `src-tauri/src/ed/xlsx_session.rs`（事务提交与撤销栈）
- `BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-303` 位于 `src-tauri/src/doc/native_xlsx.rs`（类型化范围读取）
- 本次新增：`BR-ED-DATA-011-EFFECT-ED-ED-EDIT-321`（会话级排序）、`BR-ED-DATA-011-QUERY-ED-ED-EDIT-322`（内存级重算）、`BR-ED-DATA-011-API-ED-ED-EDIT-323`（排序 IPC 封装）、`BR-ED-DATA-011-API-ED-ED-EDIT-324`（重算 IPC 封装）

## 6. 消费者块

- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-304` 位于 `src-tauri/src/ed/xlsx_session.rs`（撤销/重做，消费 journal）
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-305` 位于 `src-tauri/src/ed/xlsx_session.rs`（保存，消费 journal 正向补丁）
- `src/components/ed/SheetEditor.tsx` 消费会话快照、受影响格与提案列表（前端状态投影）

## 7. 路径上的空规则块

无。路径上的 `@GOV` 块均已有非空 `rules:`。

## 8. boundary 假设

路径上的块未声明 `lifecycle_assumption=` / `document_snapshot=` 字段；本次改动不改变「磁盘基线 + 会话增量」的边界语义，`does_not=` 声明继续成立。新增排序块声明 `does_not=rely_on_frontend_tile_snapshot_or_write_disk_directly`。

## 9. 运行时假设

- 既有假设：`read_range_with_session` 每次从磁盘读基线再叠加 `overlay`。排序必须保持同一真值来源，不得依赖前端 tile 快照。
- 既有假设：`commit_transaction` 以 `revision` 做并发校验。排序在锁内复核读盘时的 revision，避免并发提交被覆盖。
- 既有假设：`force_reload` 等价于「丢弃会话重建」。本次收紧为「脏态且未显式 `discardUnsaved` 时拒绝」，调用方需显式表达放弃意图。
- 无 `caller_context=` / `runtime_guard=` 字段被违反。

## 10. 疑似不变量破坏

- 不得丢失未加载区域的单元格、样式与公式（P0-1）。
- 撤销必须完整还原排序前的行内容与样式（P0-1 二次伤害）。
- 排序不得在含合并单元格的范围内执行（避免破坏合并结构）。
- 重算不得改变 `revision` / `persisted_revision` / `dirty` / `journal` / `overlay`（P0-2）。
- 强制重载不得在无显式放弃意图时清空脏会话（P0-2）。
- 未发现其他不变量破坏风险。

## 11. 验证计划

1. Rust 单测（`src-tauri/src/ed/xlsx_session.rs` `#[cfg(test)]`）：
   - 300 行夹具、仅「加载」前 200 行场景：改第 5/280 行 → 倒序 → 280 行到顶且无数据被清空 → undo 全量恢复；
   - 相对引用 `=A2+B2` 与绝对引用 `=$A$1+B2` 随行移动正确平移；
   - 脏态下 `recalculate_session` 保留 overlay/journal/dirty，值仍可读。
2. `npx tsc --noEmit`。
3. `npx vitest run`（前端全量）。
4. `npm run test:plan -- --files <changed>` 与同输入 `npm run test:related -- --files <changed>`。
5. `npm run governance:audit`。
6. 链路日志：`ed.xlsx_sort_range` 返回单事务 revision；`ed.xlsx_recalculate_session` 不推进 revision；`ed.xlsx_open_session` 脏态强制重载返回 `XLSX_SESSION_DIRTY_RELOAD_BLOCKED`。

## 文件范围结论

允许修改：

- `src-tauri/src/ed/xlsx_session.rs` — 新增会话级排序、内存重算、dirty 重载保护
- `src-tauri/src/ed/routes.rs` — 新增两条路由与 `discardUnsaved` 参数
- `src-tauri/src/lib.rs` — 注册 `ed.xlsx_sort_range` / `ed.xlsx_recalculate_session`
- `src-tauri/src/doc/xlsx_formula.rs` — 新增单行移动的相对行引用平移函数
- `src/services/xlsxService.ts` — 新增 `sortXlsxRange` / `recalculateXlsxSession`，`openXlsxSession` 支持 `discardUnsaved`
- `src/sheet/model/TileCache.ts` — 新增范围失效（invalidateRange）
- `src/sheet/interaction/SheetDataOps.ts` — 废弃 `buildSortRangePatches`，新增排序目标解析与未加载范围守卫
- `src/sheet/sheetCore.test.ts` — 同步替换排序单测为守卫/目标解析用例
- `src/components/ed/SheetEditor.tsx` — 切换排序与重算调用链、脏态重载确认、批量操作未加载守卫
- `.governance/issues/ED-XLSX-P0-SORT-RECALC-01.md` — 本文件
- `.governance/active_scope.json` — Scope Lock 记录

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`docs/00_core/A-CORE-C-P-01_APC.md`、`governance.config.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`、`docs/research/**`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（授权来源：2026-12-05 人类直接下达《表格模块 P0 止血修复》任务指令，逐条指定文件、命令与验收标准）
- `scope_reason`: 仅修复审计确认的 P0 数据丢失链路与 P1-8/P1-12 连带止血，不改其它模块。

---

## Task Runtime Report — ED-XLSX-P0-SORT-RECALC-01

### 0. final_state

`BLOCKED`（SC-04 VALIDATION_BLOCKED）。实现与定向验证完成；全量套件/治理审计的失败项均为 Scope 外既有问题。

### 1. changed_files

- `src-tauri/src/ed/xlsx_session.rs`
- `src-tauri/src/ed/routes.rs`
- `src-tauri/src/lib.rs`
- `src-tauri/src/doc/xlsx_formula.rs`
- `src/services/xlsxService.ts`
- `src/sheet/model/TileCache.ts`
- `src/sheet/interaction/SheetDataOps.ts`
- `src/sheet/sheetCore.test.ts`
- `src/components/ed/SheetEditor.tsx`
- `.governance/issues/ED-XLSX-P0-SORT-RECALC-01.md`
- `.governance/active_scope.json`

### 2. 新增/变更的 Tauri Command

| Command | 参数 | 返回 |
|---|---|---|
| `ed.xlsx_sort_range`（新增） | `relPath`, `sheetId`, `range{startRow,endRow,startCol,endCol}`, `keys[{colOffset,ascending}]`, `hasHeader` | `XlsxMutationResult{session,idempotentHit,affectedCells}` |
| `ed.xlsx_recalculate_session`（新增） | `relPath` | `XlsxRecalculateResult{session,scannedSheets,verifiedFormulas,unsupportedFormulas,errorFormulas,truncated}` |
| `ed.xlsx_open_session`（扩展） | 追加 `discardUnsaved`（默认 false） | 脏态强制重载在未显式放弃时返回 `XLSX_SESSION_DIRTY_RELOAD_BLOCKED` |

新增错误码：`XLSX_SORT_MERGED_CONFLICT`、`ED_XLSX_SORT_RANGE_INVALID`、`ED_XLSX_SORT_RANGE_TOO_LARGE`、`ED_XLSX_SORT_KEYS_REQUIRED`、`ED_XLSX_SORT_KEYS_INVALID`、`XLSX_SESSION_DIRTY_RELOAD_BLOCKED`。

### 3. 验证结果（区分自动化与系统验证）

| 检查 | 命令 | 结果 |
|---|---|---|
| Rust 定向单测 | `cargo test --lib ed::xlsx_session::tests` | **9 passed / 0 failed**（新增 4 项：300 行排序+撤销、公式行引用平移、脏态重算、脏态重载阻断） |
| Rust 全量 | `cargo test` | 808 passed / **12 failed**（全部位于 `ag::tool_platform`、`ag::tool_registry`、`ag::turn_tool_loop`、`ag::verification`、`doc::pptx_session`、`doc::routes`、`ipc::system_tests`，未触及本任务文件） |
| 前端类型 | `npx tsc --noEmit` | **passed（0 errors）** |
| 前端定向 | `npx vitest run src/sheet/sheetCore.test.ts src/services/edRuntime.test.ts` | **75 passed / 0 failed** |
| 前端全量 | `npx vitest run` | 1132 passed / 54 failed（19 files），失败集中于 `cloud/admin-portal`（`document/window is not defined`）、DOCX/PPTX/HTML-UDE 工具栏、`agRuntime/workspaceRuntime/edProjection` 等；唯一表格相关失败 `ED-BXLSX-FOUNDATION-01` 在 HEAD 即失败（断言 Canvas 编辑器已不再渲染的 DOM 单元格） |
| 影响计划 | `npm run test:plan -- --files <changed>` | **passed**（选择 npm test + tsc + cargo test + governance:audit） |
| 影响回归 | `npm run test:related -- --files <changed>` | **失败于共享前端全量既有失败后中止**（`[test-governance] 命令失败: npm test`），未进入后续步骤；tsc/cargo/audit 已分别单独执行 |
| 治理生成 | `npm run governance:generate` | **passed**（693 @GOV 块；新增 321/322/323/324 已进入 ADUS） |
| 治理审计 | `npm run governance:audit` | **failed（exit 1）**：剩余 finding 全部为既有/并发工作区项；新增 ED-ED-EDIT-321..324 已不再被报告为重复或未索引 |

### 4. 未验证 / 未解决项

1. **真实桌面窗口未手测**：排序后视口刷新、重算提示、脏态重载确认横幅均只经自动化与代码走查，未在 WKWebView 实机操作。
2. **全量套件红（SC-04）**：`cargo test` 12 项、`vitest` 54 项与 `governance:audit` 的剩余 finding 均来自既有/并发工作区改动（AG 重复 code、CHAIN integration_test、ED/AG/PRV 测试文件预算、AG 规则覆盖、SettingsModal 未登记 owner），涉及文件均未被本任务修改；修复它们需要超出本 Scope 的文件。定性为 SC-04，任务记录为 BLOCKED，等待人类裁决「修复既有 WIP」或「接受当前定向验证证据」。
3. **单格选区自动探测仍依赖已加载 tile**：它是前端用于确定排序范围的启发式，不再读写/生成缓存补丁；大表若要排序整块数据，应先显式选择范围（⌘A 或框选），由后端全量排序。
4. **文本排序无 ICU 区域排序**：采用小写字典序 + 原串兜底，中文按 Unicode 码位而非拼音排序。
5. **`affected_cells` 回传上限 20000 格**：超出部分不回传，前端以视口整段重读为准；`journal` 仍保存完整正/逆补丁，撤销不受影响。
