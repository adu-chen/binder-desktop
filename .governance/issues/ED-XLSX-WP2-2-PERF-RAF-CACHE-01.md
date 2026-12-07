# Issue Trace: ED-XLSX-WP2-2-PERF-RAF-CACHE-01

## 1. 用户可见症状
大表（1 万行 × 数十列）滚动时明显掉帧、CPU 飙高：每次 `scroll` 事件都 `setRenderTick` 触发整棵 `SheetEditor` React 重渲染；
每次编辑/撤销/草稿审阅都会重新解压整份 `.xlsx` 以读取包围盒基线格；视口内一出现公式，每个滚动 Tile 都要重读整表（最高 20 万格）并整表求值一次。
（重构类单：以上为既有性能症状，本单不改变任何用户可见语义与结果正确性。）

## 2. 入口点
- 前端滚动：`src/components/ed/sheet/hooks/useSheetViewport.ts::handleScroll` → `bumpRender()` → `src/components/ed/SheetEditor.tsx::paintCanvas`
- 前端视图态：`src/components/ed/SheetEditor.tsx::handleScroll` → `sheetNavStore.recordSheetViewState`
- Rust 事务热路径：`commit_transaction` / `step_history` / `stage_draft_transaction` / `tombstone_draft_transaction` / `commit_style_patch`
  （均为 `active_base_bytes_ref().load_bytes()` + `read_range_from_bytes` 全量解压读包围盒）
- Rust 读 Tile：`data_ops.rs::read_range_with_session`（含公式时全表读 + 整表求值）

## 3. 相关规则
- `BR-ED-DATA-011`（工作簿会话事务/撤销栈/增量覆盖层语义）
- `BR-DOC-DATA-004`（OOXML 基线读写与 `<v>` 缓存语义）
- 无 RULE_MISSING。

## 4. 相关链路
`ED-EDIT`（读写热路径）；`PRV-VIEW` 仅经 `SheetEditor` 只读模式受间接影响，本单不改其代码。

## 5. 生产者块
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-303` 位于 `src-tauri/src/ed/xlsx_session/tx_journal.rs::commit_transaction`
- `BR-ED-DATA-011-EFFECT-ED-ED-EDIT-306` 位于 `src-tauri/src/ed/xlsx_session/layout_structure.rs::commit_style_patch`
- `BR-ED-DATA-011-QUERY-ED-ED-EDIT-302` 位于 `src-tauri/src/ed/xlsx_session/data_ops.rs::read_range_with_session`
- `BR-ED-DATA-011-RB-ED-ED-EDIT-343` 位于 `src/components/ed/sheet/hooks/useSheetViewport.ts`

## 6. 消费者块
- `src/components/ed/SheetEditor.tsx::paintCanvas`（Canvas 主绘制，消费 `scrollPosRef` 与 Tile 模型）
- `src/store/sheetNavStore.ts::recordSheetViewState`（侧栏缩览与升格视图交接消费）
- `src-tauri/src/ed/xlsx_session/recalc.rs::recalculate_and_record`（消费重算结果与活跃基线字节）

## 7. 路径上的空规则块
无 `rules: []` 块位于本次执行路径上；新增辅助模块 `xlsx_session/base_read.rs` 中的纯函数按 UTIL（`rules: []`）登记，不新增链路块。

## 8. 任务目标与范围
执行《Binder XLSX 全栈架构、业务逻辑与功能升级总体方案 v1.1》Phase 2 **`WP-2.2`**（大表性能重构）：

1. **前端纯 `rAF` Canvas 滚动重绘**（`useSheetViewport.ts`、`SheetEditor.tsx`）：
   - `handleScroll` 不再调用 `bumpRender()`（不再 `setRenderTick`），改为通过 `requestAnimationFrame` 直接调度 `paintCanvasRef.current?.()`；
   - 同一帧内多次 `scroll` 事件合并为一次绘制（rAF 去重），卸载时取消未执行的帧；
   - 仅在 `ensureTilesLoaded` 拉回新单元格、视口尺寸变化、缩放变化、Tab 重新可见时触发一次 React 重绘；
   - `recordSheetViewState` 在滚动期间改为节流（rAF + 尾随 150ms 冲刷）并保留 ref 直写，避免高频写入抖动；工作表/焦点格/缩放变化仍即时记录，保证升格视图交接不丢位。
2. **Rust 事务热路径复用 `archive_cache`**（`tx_journal.rs`、`layout_structure.rs`、新增 `base_read.rs`）：
   - 抽公共辅助 `read_base_cells_for_bounds(cache, active_base, bounds_by_sheet, max_cells)`，优先 `read_range_from_sheet_cache` 定点切片，仅在无缓存（>50 MB）时回退 `active_base.load_bytes()`；
   - 接入 `commit_transaction`、`step_history`、`stage_draft_transaction`、`tombstone_draft_transaction`、`commit_style_patch`（以及 `commit_layout_update` 的同类包围盒读取）。
3. **会话级 `evaluated_cache` 避免读 Tile 重复全表求值**（`types.rs`、`data_ops.rs`、`recalc.rs`）：
   - `XlsxSession` 新增按 `sheet_id` 缓存的整表求值结果（含覆盖范围与 `epoch`），任何值/公式/样式/布局/结构变更（`rebuild_overlay`、`commit_style_patch`、`commit_layout_update`、WAL 恢复）使 `epoch` 递增并清空；
   - `read_range_with_session` 命中缓存时跳过整表读 + 整表求值，仅按请求矩形切片；写回缓存前复核 `epoch`，杜绝把过期求值结果写回会话；
   - 缓存规模设有上限（单表格数 / 表数），超限不写入。
4. **长操作取消令牌**（`data_ops.rs` 排序/替换/去重 + `recalc.rs` 全表重算）：
   - 会话级 `AtomicU64` 世代令牌，排序/替换/去重/重算的逐行循环检查世代，被新请求取代时提前返回明确错误码（不产生半成品写入）。

## 9. 允许修改与禁止触碰边界
- 允许范围：
  - `.governance/issues/ED-XLSX-WP2-2-PERF-RAF-CACHE-01.md`
  - `.governance/scopes/ED-XLSX-WP2-2-PERF-RAF-CACHE-01.json`
  - `.governance/active_scope.json`（仅 `parallel_scope_ids` 增删本单 ID）
  - `src/components/ed/SheetEditor.tsx`
  - `src/components/ed/sheet/hooks/useSheetViewport.ts`
  - `src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
  - `src-tauri/src/ed/xlsx_session/mod.rs`
  - `src-tauri/src/ed/xlsx_session/base_read.rs`（新增）
  - `src-tauri/src/ed/xlsx_session/types.rs`
  - `src-tauri/src/ed/xlsx_session/session_core.rs`
  - `src-tauri/src/ed/xlsx_session/tx_journal.rs`
  - `src-tauri/src/ed/xlsx_session/layout_structure.rs`
  - `src-tauri/src/ed/xlsx_session/data_ops.rs`
  - `src-tauri/src/ed/xlsx_session/recalc.rs`
  - `src-tauri/src/ed/xlsx_session/wal.rs`
  - `src-tauri/src/ed/xlsx_session/tests.rs`
  - `scripts/test_governance.test.mjs`（仅 ED 前端测试计数）
- 禁止范围：不可变治理控制文档（`ADU.md` / `ADP.md` / `AGENTS.md` / `CLAUDE.md` / `governance.config.json` / `APC` / `ADUS`）、
  其他并行 Scope 的文件（`AG-EMB-01`、`GOV-RULES-ALIGN-01` 等未提交改动一律不触碰）、`src/services/xlsxService.ts` 的 IPC 契约形状。

## 10. 验证计划
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（全绿 + 0 警告）
- 新增 Rust 单测：10,000 行大表滚动读 Tile（缓存命中/失效一致性）、包围盒基线读取在缓存与回退两条路径等价、取消令牌提前退出
- `npx tsc --noEmit`
- `npx vitest run src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx`
- `npm run test:governance`（含 `scripts/test_governance.test.mjs` 计数同步）
- `npm run governance:audit` → 0 findings
