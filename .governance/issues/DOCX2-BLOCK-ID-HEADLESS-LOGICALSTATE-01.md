# Issue Trace: DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01

## 1. 任务标识与背景
- **issue_id**: `DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01`
- **task_type**: `CODE_CHANGE`
- **人类确认**: 2026-11-27 人类确认完整方案，拍板 D1=选项A（同进程关标签/重开继承 Block ID 与 Headless LogicalState；跨进程重启维持 `X-FORBID-010/011` 与 `BR-SYS-STATE-004/005` 并将 Headless 脏态纳入清点）、D2=选项A（常规可编辑文档统一走 Headless `LogicalState`，`BR-CORE-STATE-002` 仅保留给无前端编辑模型的后台格式且强制全量 `base_disk_hash` 校验，同时为即将上线的 PPTX/XLSX 预留格式可扩展无头槽位）。
- **核心问题**:
  1. DOCX 2.0 每次打开重新生成递增 `b_v2_N` 临时 `blockId` 且写回不持久化，导致关闭重开后块锚点全部漂移。
  2. 未打开文档（`background` 模式）多张 Diff 卡静态承载整篇 `after_content`，且 `de.accept_diff` 仅校验 PPTX 基线导致其余格式直接 `baseline=None` 全量覆写磁盘（`a → a+b → a+c` 静默丢失 `b`）；且后端硬阻断未打开 BDocx 编辑。

## 2. 受影响模块与主链路
- **模块**: `CORE`, `SYS`, `DOC`, `ED`, `DE`, `AG`, `WS`
- **主链路**: `DOC-CONVERT`, `ED-EDIT`, `DE-DIFF`, `AG-TOOL`, `WS-SAVE`, `WS-DIFF-APPLY`, `APP-CLOSE`, `DATA-MIGRATE`

## 3. 关联规则与约束
- `BR-CORE-STATE-001`, `BR-CORE-STATE-002`, `BR-CORE-STATE-003`
- `BR-DOC-DATA-002`
- `BR-ED-DATA-001`, `BR-ED-DATA-002`, `BR-ED-DATA-003`, `BR-ED-DATA-004`
- `BR-DE-DATA-001`, `BR-DE-DATA-002`, `BR-DE-DATA-003`, `BR-DE-STATE-001`, `BR-DE-STATE-002`
- `BR-WS-STATE-001`
- `BR-SYS-STATE-004`, `BR-SYS-STATE-005`, `BR-SYS-DATA-005`, `BR-SYS-STATE-008`
- `X-FORBID-008`, `X-FORBID-009`, `X-FORBID-010`, `X-FORBID-011`, `X-SHARED-001`

## 4. 受影响状态机
- `SM-ED-01`（扩展 Headless 逻辑态加载/脏态/升级为 UI Tab 转移）
- `SM-DE-01`（`headless_session` 归入 `LogicalState` 受控预览/接受仅裁决/保存路径；`background` 强制基线校验）
- `SM-WS-01` / `SM-WS-02`（后台 `apply_diff` 强制基线哈希守卫；无头逻辑态走 `SM-WS-01` 按路径保存）
- `SM-SYS-02`（应用关闭清点与保存/放弃覆盖 `session_mode='headless'`）

## 5. 改动范围（Scope Lock）
- **文档与协议**:
  - `docs/00_core/A-CORE-C-P-01_APC.md`
  - `docs/00_core/A-CORE-C-T-01_三态模型.md`
  - `docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md`
  - `docs/01_modules/SYS/A-SYS-M-T-02_应用关闭技术设计.md`
  - `docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md`
  - `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`
  - `docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md`
  - `docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md`
  - `docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md`
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅由 `npm run governance:generate` 生成）
- **后端（Rust）**:
  - `src-tauri/src/db/mod.rs`（Schema 向前迁移：`ed_session_snapshots.session_mode`、`diff_payloads.base_disk_hash`）
  - `src-tauri/src/types/mod.rs`（`OpenDocSnapshot.session_mode`）
  - `src-tauri/src/de/store.rs`, `src-tauri/src/de/routes.rs`（全格式 `background_review_baseline` 哈希校验、`headless_session` 支持）
  - `src-tauri/src/ag/blocks.rs`, `src-tauri/src/ag/edit_runtime.rs`（识别 `headless_editor_session`、放开有头/无头逻辑态 BDocx 编辑）
  - `src-tauri/src/ed/routes.rs`（持久化与读取 `session_mode`）
  - `src-tauri/src/doc/native_docx/ooxml_validator.rs`（验证 `w14:paraId` 与 `customXml/binder-anchors.xml` 关系）
- **前端（TypeScript）**:
  - `src/docxEngine/types.ts`, `src/docxEngine/parse.ts`, `src/docxEngine/docxToPmJson.ts`, `src/docxEngine/pmToDocxPatch.ts`
  - `src/components/ed/extensions/BlockIdExtension.ts`
  - `src/store/edStore.ts`, `src/store/deStore.ts`
  - `src/services/edHeadlessPm.ts`（新增无 DOM ProseMirror 事务执行器）
  - `src/services/edService.ts`, `src/services/deService.ts`, `src/services/closeService.ts`
- **测试**:
  - `src/docxEngine/*.test.ts`（或现有 `src/services/edRuntime.test.ts` / `src/services/deRuntime.test.ts`）
  - `src-tauri/src/de/routes.rs` / `src-tauri/src/workspace/diff_apply.rs` / `src-tauri/src/doc/native_docx/ooxml_validator.rs` 单元测试

## 6. 根因分析
1. `src/docxEngine/docxToPmJson.ts:796` 使用纯内存递增号 `b_v2_${++blockSeq}`，`pmToDocxPatch.ts` 写回不落盘 `w14:paraId` 或锚点映射。
2. `src-tauri/src/de/routes.rs:598-617` 的 `background_review_baseline` 仅校验 `pptx`，其余格式返回 `Ok(None)`，绕过了 `apply_diff` 的 `loaded_baseline` 冲突守卫。
3. 未打开文档缺少 `LogicalState`，且 `applyOpenSessionPatch` 不支持无 DOM 富文档结构化块事务。

## 7. 方案与设计决策
- **DOCX Block ID 持久化**：`<w:p>` 使用 ECMA-376/MS-DOCX 标准 `w14:paraId`（8 位 Hex，映射 `b_p_<HEX8>`），非段落块（表格/SDT/图表/形状/文本框等）通过 ZIP 内 `customXml/binder-anchors.xml` 持久化（含 `blockKind + fingerprint` 回退匹配）。
- **P0 后台基线防线**：所有 `background` diff 持久化 `base_disk_hash`，落盘强制校验，冲突返 `WS_SAVE_CONFLICT`。
- **无头 LogicalState**：`ed_session_snapshots.session_mode = 'headless'`；前端无头加载并经 `edHeadlessPm` 执行无 DOM 结构化块事务（`block_ops` / `replace_block`）；打开文档时无缝升级为 UI Tab；应用关闭清点与 `saveSessionInBackground` 统一覆盖无头脏会话；协议与数据结构按格式可扩展，预留即将上线的 PPTX/XLSX 无头会话接入槽位。

## 8. 风险与缓解
- Word 外部编辑删除或重排非段落块 → `binder-anchors.xml` 采用 `docxIndex + blockKind` 优先、`blockKind + fingerprint` 兜底，失败分配新 ID 不错配。
- 孤立 `headless` 快照误恢复为 UI Tab → 严格以 `ed_open_tabs` 控制 UI 标签，`session_mode='headless'` 不触发 Tab 打开。
- `w14:paraId` 重复（复制/回车分裂）→ `BlockIdExtension` 与 `docxToPmJson` 双重去重并分配新 8 位 Hex。

## 9. 依赖与前置条件
- 无新增第三方 npm/cargo 依赖，复用既有 `@tiptap/pm/state`、`jszip`、`rusqlite`、`quick_xml`。

## 10. 验证计划
- Rust 单元测试：`cargo test --manifest-path src-tauri/Cargo.toml`（覆盖 P0 基线冲突、`ooxml_validator`、`session_mode` 迁移与 `headless_editor_session`）。
- 前端单测：`npx vitest run`（覆盖 DOCX 2.0 `w14:paraId` + `binder-anchors.xml` 多次保存重开 100% 稳定继承；未打开文档 `a→a+b→a+b+c` 与拒1接2得 `a+c`；关闭清点无头保存）。
- 治理验证：`npm run governance:generate`、`npm run governance:audit`、`npm run test:plan`、`npm run test:related`、`npm run test:governance`。

## 11. 状态与留痕（Task Runtime Report）
- **当前状态**: `READY_FOR_REVIEW` (2026-11-27)
- **自动化测试验证（已实测通过）**:
  - `npx tsc --noEmit`：0 errors
  - 前端受影响 6 套件（`edRuntime.test.ts` 58、`deRuntime.test.ts` 49、`systemRuntime.test.ts` 15、`workspaceRuntime.test.ts` 9、`edState.test.ts` 31、`systemState.test.ts` 24）：**186 / 186 passed**
    - 新增验证：DOCX 2.0 段落/标题（`w14:paraId`）+ 表格（`customXml/binder-anchors.xml`）在修改与插入新段导致 `docxIndex` 偏移并关闭重开后，全部 `blockId` 100% 稳定继承；
    - 新增验证：未打开文本与未打开 BDocx 经无头 `LogicalState` 多卡叠加得 `a+b+c`，拒卡 1 接卡 2 精准得 `a+c`（不覆盖不偷渡），点击打开无缝升级为 UI Tab 且零二次读盘。
  - Rust 受影响套件（`workspace::diff_apply::` 7、`db::` 13、`de::` 23）：**43 / 43 passed**
    - 新增验证：`migration_v24_adds_session_mode_and_base_disk_hash`、`background_accept_enforces_base_disk_hash_preventing_multi_diff_overwrite`（`a+b` 后接受 `a+c` 必返 `WS_SAVE_CONFLICT`）。
  - 治理验证：`npm run governance:generate` 通过；`node scripts/test_governance.mjs audit` 通过（`unmapped_executable_sources: 0`, `findings: []`）。
- **系统/UI 验证边界（未执行）**:
  - 真实 Tauri 桌面端 WKWebView 交互与真实 Word/WPS 打开生成的 `.docx` 人工核验尚未执行，留待人工验收。
- **范围外既有遗留项（unresolved_items）**:
  - `scripts/test_governance.test.mjs:213` 既有硬编码基线断言 `expected 398 to be 345`（非本次引入，已在 `.governance/active_scope.json` 登记为既有债务）。

