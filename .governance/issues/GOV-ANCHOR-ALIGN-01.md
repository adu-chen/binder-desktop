# Issue Trace: GOV-ANCHOR-ALIGN-01

- **Task ID**: `GOV-ANCHOR-ALIGN-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-09 人类批准 ⑤（L0-2 锚点修复授权出只读 proposal 清单）。
- **状态**: **提案经复核作废**（2026-12-09）。原判“锚点错位”不成立，改为存量标注债，见 §2.1。

## 1. 问题

负空间扫描把"符号上方 5 行内有 @GOV 块结束"视为已标注。实测有 **84** 个导出符号的最近 @GOV
位于第 6–30 行，多为「@GOV 锚在 interface/类型上、真正的组件或函数在其下方」，属**锚点错位**而非缺标注。

## 2. 提案口径

对每条候选，按证据分两档：

- **高置信（块内提及符号名，3 条）**：把 @GOV 块下移至符号紧上方，不动内容；
- **待判（81 条）**：需人工确认块的归属——两种动作二选一：
  A) 块本就描述该符号 → 下移；
  B) 块描述的是上方的类型/接口 → 保留原块，为该符号补标注（需先确认其规则归属）。

清单为**只读提案**：未修改任何源码。确认后按档执行，并逐条复跑 audit。

## 2.1 复核结论（2026-12-09，执行前逐条核对）

**提案前提不成立，本条不再按“下移 @GOV”执行。** 对 82 条候选（原 84 条中有 2 条已随 L3 清零）
逐条定位“@GOV 块之后、被标记符号之前”的第一个声明：

| 结论 | 数量 | 含义 |
|---|---|---|
| 块正上方是**另一个导出** | 65 | 块属于那个符号，下移会夺走它的标注 |
| 块正上方是**模块级常量/local 函数/文档注释** | 17 | 块属于该常量，被标记符号本就无标注 |
| 块与被标记符号相邻（真正错位） | **0** | 不存在“块就在符号上方但行距 >5”的情形 |

结论：这 82 条不是“锚点错位”，而是**普通未标注导出**——与 L3 的债同性质，需要逐符号判定
UTIL/QUERY/EFFECT 并绑定规则；任何批量下移都会造成既有符号失去标注（回归）。

## 2.2 修正后的处置

- 本条从“锚点修复”重新定性为“存量标注债”，并入 L3 同类流程；
- 若要继续，按文件分批做（组件类先判纯展示/宿主，服务类先定位规则），不再整批移动。

## 3.1 批次 1（已交付，2026-12-09）

按“散点标注债”重新开工，先处理有紧邻注释规则依据的 5 条：

| 符号 | 类型 | 规则 | 处理 |
|---|---|---|---|
| `hasStandaloneCoverPage` | GUARD | BR-ED-DATA-003 | 原块 GUARD-348 被 4 行描述挤到 >5 行外 → **下移到描述之后**（不是新建） |
| `resolveEffectiveLayoutMetadataForDoc` | QUERY | BR-ED-DATA-003 | 同上，原块 QUERY-358 下移到描述之后 |
| `singleInlineEditIndex` | QUERY | BR-ED-DATA-003 | 新增 `...-QUERY-ED-ED-EDIT-376` |
| `analyzeDiffOverlap` | QUERY | BR-DE-DATA-003 | 新增 `...-QUERY-DE-DE-DIFF-004` |
| `rewriteMediaSrc` | UTIL | — | 纯字符串改写，`UTIL-ED-ED-EDIT-054` + triage VALID_EMPTY |

**重要发现**：前两条不是“没有标注”，而是**块与函数之间夹了 4 行文档注释**，把距离推到 5 行窗口外。
真正的修法是“把块移到注释之后”，而不是新增块——我最初误建了重复块，已回滚重做。

## 3.2 批次 2（已交付，2026-12-09）

| 符号 | 类型 | 主责规则 | codes |
|---|---|---|---|
| `startTurn` | RB | BR-AG-STATE-001（回合生命周期） | `BR-AG-STATE-001-RB-AG-AG-TURN-112` |
| `acceptDiff` | EFFECT(store) | BR-CORE-STATE-001（受控预览/接受） | `BR-CORE-STATE-001-EFFECT-DE-DE-DIFF-010` |
| `ensureHeadlessSession` | RB | BR-CORE-STATE-001 | `BR-CORE-STATE-001-RB-ED-ED-EDIT-349` |

**收窄说明**：这三个函数紧邻注释各引用 2–3 条规则，本批只绑**主责**一条；
其余引用视为上下文（如可观测性/相邻状态机），未强行多绑，留待复核时确认。

## 3.3 批次 3（已交付，2026-12-09）

| 符号 | 类型 | 规则（多绑） | codes |
|---|---|---|---|
| `PptxEditor` | RB | BR-DOC-DATA-002 + BR-ED-DATA-003 | `...-RB-ED-ED-EDIT-350`（两条码共用同一块 ID） |
| `MemoryPanel` | RB | BR-SYS-DATA-007 + BR-AST-DATA-003 + BR-AST-DATA-004 | `...-RB-WS-AST-MEMORY-028` |
| `loadRecentWorkspaces` | EFFECT(store) | BR-SYS-OBS-002 | `...-EFFECT-WS-IPC-CALL-304` |

**规则**：一个 `@GOV` 块的多个 codes 必须共用**同一个代码块 ID**（TYPE-MODULE-CHAIN-SEQ），
chain 段唯一；`PptxEditor` 最初写成 DOC-CONVERT/ED-EDIT 两个块 ID，audit 报 `CODE_BLOCK_ID_MIXED`，
已统一为 ED-EDIT。

## 3.4 批次 4（已交付，2026-12-09，按人类要求逆序：先尾部队列）

先清尾部 UDE 层 12 条纯函数（全部 UTIL，无规则绑定）：

- `src/docxUde/*`（9）：`restoreHeaderFooterFieldTokens`、`collectUsedIds`、`fnv1a32Hex`、
  `createUniversalDocxSchema`、`parsePmDocFromJson`、`createHeadlessEditorState`、
  `createDefaultSection`、`findBlockById`、`createUniversalState`；
- `src/htmlUde/*`（3）：`inspectHtmlEnvelope`、`escapeHtmlText`、`parseHtmlEnvelope`；
- codes `UTIL-ED-ED-EDIT-066..077`；`ED_triage.md` +12 条 VALID_EMPTY。

**踩坑记录**：首次编号从 054 起，与批次 1 已用的 `UTIL-ED-ED-EDIT-054` 撞车，
`governance:generate` 直接抛 `TRIAGE_RECORD_DUPLICATE` 拒绝生成；改为 066..077 后恢复。
经验：新增 UTIL 前必须先查该模块该类型最大序号，不能按批次局部计数。

## 3.5 批次 5（已交付，2026-12-09）

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `getPptxV2Session` | QUERY | BR-ED-DATA-011（单一版本化会话） | `...-QUERY-ED-ED-EDIT-377` |
| `getXlsxV2Session` | QUERY | BR-ED-DATA-011 | `...-QUERY-ED-ED-EDIT-378` |
| `classifyAgentGateError` | UTIL | —（`AG_triage.md` VALID_EMPTY） | `UTIL-AG-AG-TURN-002` |

## 3.6 批次 6（已交付，2026-12-09）

`src/services/edLocate.ts` 中规则明确的部分（3 条，均绑 `BR-ED-DATA-004` 字符锚/选区引用守则）：

| 符号 | 类型 | codes |
|---|---|---|
| `getCursorRef` | QUERY | `...-QUERY-ED-ED-EDIT-379` |
| `getSelectionRef` | QUERY | `...-QUERY-ED-ED-EDIT-380` |
| `findTopBlockSnapshotById` | QUERY | `...-QUERY-ED-ED-EDIT-381` |

**未处理（6 条）**：`triggerActiveSave`、`bindActiveEditorDocument`、`clearActiveEditorBinding`、
`getActiveEditorBinding`、`isActiveEditorBoundTo`、`setActiveDocumentContent`——
属编辑器绑定/存盘状态，需先确定 `BR-CORE-STATE-001` 与 `BR-ED-STATE-003` 的主责边界，
不与锚点规则混绑。

## 3.7 批次 7（已交付，2026-12-09）

`edLocate` 剩余 6 条（编辑器绑定/存盘状态），按规则主责拆分：

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `triggerActiveSave` | EFFECT(ipc) | BR-CORE-STATE-001（受控保存入口） | `...-EFFECT-ED-ED-EDIT-393` |
| `bindActiveEditorDocument` | EFFECT(memory) | BR-ED-STATE-003（外部变更路由需知道绑定） | `...-EFFECT-ED-ED-EDIT-394` |
| `clearActiveEditorBinding` | EFFECT(memory) | BR-ED-STATE-003 | `...-EFFECT-ED-ED-EDIT-395` |
| `setActiveDocumentContent` | EFFECT(memory) | BR-ED-STATE-003（无脏态自动重载路径） | `...-EFFECT-ED-ED-EDIT-396` |
| `getActiveEditorBinding` | QUERY | BR-ED-STATE-003 | `...-QUERY-ED-ED-EDIT-382` |
| `isActiveEditorBoundTo` | QUERY | BR-ED-STATE-003 | `...-QUERY-ED-ED-EDIT-383` |

判据：**保存入口**归 `BR-CORE-STATE-001`；**绑定/重载路由**归 `BR-ED-STATE-003`。

**踩坑**：`setActiveDocumentContent` 的块最初插在长文档注释之前，距离 15 行仍算未标注；
已把块移到注释之后、紧贴函数（与批次 1 同类问题，第二次出现）。

## 3.8 批次 8（已交付，2026-12-09）

`src/components/ed` 中纯函数部分（7 条）：

| 符号 | 类型 | codes |
|---|---|---|
| `countPlainTextMetrics` | UTIL | `...-078` |
| `verifyDocPassword` | UTIL | `...-079` |
| `listEdCommands` | UTIL | `...-080` |
| `isPaginationSettledTransaction` | UTIL | `...-081` |
| `decodeHtmlText` | UTIL | `...-082` |
| `collectDiffInsertedBlockIds` | UTIL | `...-083` |
| `getPaginationPageCount` | QUERY / BR-ED-DATA-003 | `...-QUERY-ED-ED-EDIT-384` |

**漏了一条**：`paginationFailure` 因与 `isPaginationSettledTransaction` 同文件、脚本用文件路径做 key 被覆盖，
本批未插入（审计差值 −7 与之吻合）。已记入待办，下一批补。

## 3.9 批次 9（已交付，2026-12-09）

`src/components/ed` 余量（5 条）：

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `canRunEdCommand` | UTIL | — | `UTIL-ED-ED-EDIT-084` |
| `isEdCommandActive` | UTIL | — | `UTIL-ED-ED-EDIT-085` |
| `MultiPageSpreadView` | RB | BR-ED-DATA-003（分页呈现） | `...-RB-ED-ED-EDIT-351` |
| `HtmlFindReplaceBar` | RB | BR-ED-DATA-010（HTML 编辑） | `...-RB-ED-ED-EDIT-352` |
| `HtmlInlinePrompt` | RB | BR-ED-DATA-010 | `...-RB-ED-ED-EDIT-353` |

**更正批次 8 的“漏项”判断**：`paginationFailure` 并未漏——它与 `isPaginationSettledTransaction` 相邻，
批次 8 的块在 5 行窗口内同时覆盖了两者。审计差值已核对一致。

**踩坑**：UTIL 块 `rules:` 字段生成时传了空串而非 `[]`，audit 报 `OWNER_MISSING: @GOV block missing rules`；
已修正。

## 3.10 批次 10（已交付，2026-12-09）

services 小件 + components/ed 尾，共 11 条：

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `loadDiffDetails` | API | BR-SYS-STATE-008（+consumer） | `...-API-DE-DE-DIFF-305` |
| `loadPersistedDiffs` | EFFECT(store) | BR-DE-DATA-002 | `...-EFFECT-DE-DE-DIFF-304` |
| `generateSampleDiff` | EFFECT(memory) | BR-CORE-STATE-003 | `...-EFFECT-DE-DE-DIFF-305` |
| `printCurrentWindow` | EFFECT(dom) | BR-PRV-DATA-005 | `...-EFFECT-PRV-PRV-VIEW-002` |
| `openHtmlPreview` | RB | BR-PRV-DATA-004 | `...-RB-PRV-PRV-VIEW-096` |
| `scheduleUiActionAvailabilitySync` | EFFECT(memory) | BR-SYS-VERIFY-003 | `...-EFFECT-SYS-SYS-UI-BRIDGE-013` |
| `moveAgentSessionWindow` | API | BR-SYS-DATA-003 | `...-API-SYS-IPC-CALL-011` |
| `focusAgentSessionWindow` | API | BR-SYS-DATA-003 | `...-API-SYS-IPC-CALL-012` |
| `SheetEditor` | RB | BR-DOC-DATA-004 + BR-ED-DATA-011 + BR-DE-DATA-004 | `...-RB-ED-ED-EDIT-354`（三码同块） |
| `withOriginalFindIndex` | EFFECT(memory) | BR-ED-DATA-003 | `...-EFFECT-ED-ED-EDIT-397` |
| `withOriginalForChild` | EFFECT(memory) | BR-ED-DATA-003 | `...-EFFECT-ED-ED-EDIT-398` |

`loadDiffDetails` 因绑定 pilot 17 条之一 `BR-SYS-STATE-008`，补 `consumer=` 后测试通过。

## 3.11 批次 11（已交付，2026-12-09）

`src/services/xlsxService.ts` 全部 12 条，统一绑 `BR-ED-DATA-011`（同一可编辑产物单一版本化会话）：

| 类别 | 符号 | codes |
|---|---|---|
| QUERY（2） | `listDirtyXlsxSessions`、`readXlsxSessionRange` | `...-QUERY-ED-ED-EDIT-385/386` |
| API（8） | `undo/redo/close/applyStyleBatch/duplicate/add/rename/delete` XlsxSession | `...-API-ED-ED-EDIT-336..343` |
| UTIL（2） | `colIndexToLetters0`、`formatA1Address`（地址换算，无规则） | `UTIL-ED-ED-EDIT-087/088` |

判据：8 个函数都是 `callCommand("ed.xlsx_*")` 的薄 IPC 包装 → API；2 个读接口 → QUERY；
2 个纯地址换算 → UTIL + triage。

## 3.12 批次 12（已交付，2026-12-09）

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `extractDiffTargetBlockIds` | UTIL | —（新建 `DE_triage.md`，DE-X-R-01） | `UTIL-DE-DE-DIFF-001` |
| `resolveSurfaceAuditContract` | QUERY | BR-SYS-DATA-009 | `...-QUERY-SYS-SYS-UI-BRIDGE-008` |
| `resolveSurfaceCaptureTarget` | QUERY | BR-SYS-DATA-009（同文件同契约） | `...-QUERY-SYS-SYS-UI-BRIDGE-009` |

## 3.13 批次 13（已交付，2026-12-09）

收尾批 13 条：

| 类别 | 符号 | codes |
|---|---|---|
| UTIL（7） | `computeDiffOverlapDescriptor`(DE)、`computeCanonicalBlockFingerprint`、`createDefaultSideState`、`wrapEditorStateAsUniversalState`、`computeHtmlContentHash`、`charOffsetInBlock`、`cellToEditText` | `UTIL-DE-DE-DIFF-002`、`UTIL-ED-ED-EDIT-089..094` |
| API（5） | `commitPptxV2SavedBytes`、`syncXlsxRustSession`（BR-ED-DATA-011）、`closeAgentSessionWindow`、`finishAgentFloatDrag`、`closeAllAgentWindows`（BR-SYS-DATA-003） | `...-API-ED-ED-EDIT-344/345`、`...-API-SYS-IPC-CALL-013..015` |
| RB（1） | `HtmlUdeSplitPane`（BR-ED-DATA-010 明确含「CodeMirror 6 分屏」） | `...-RB-ED-ED-EDIT-355` |

## 3.14 批次 14（已交付，2026-12-09）

6 条按既有规则文本直接覆盖：

| 符号 | 类型 | 规则 | codes |
|---|---|---|---|
| `mediaSrc` | API | BR-PRV-DATA-002 | `...-API-PRV-PRV-VIEW-015` |
| `openEmbeddedComponent` | API | BR-PRV-DATA-003（原文即 `prv.open_component`） | `...-API-PRV-PRV-VIEW-016` |
| `getEditorUdeState` | QUERY | BR-CORE-STATE-001 | `...-QUERY-ED-ED-EDIT-387` |
| `waitSurfaceRenderSettled` | RB | BR-SYS-DATA-009 | `...-RB-SYS-SYS-UI-BRIDGE-006` |
| `isAllowedUiViewCommand` | QUERY | BR-SYS-VERIFY-003 | `...-QUERY-SYS-SYS-UI-BRIDGE-010` |
| `applyHeadlessReplaceBlock` | EFFECT(memory) | BR-CORE-STATE-001 | `...-EFFECT-ED-ED-EDIT-399` |

剩余 7 条（hostRegistry 3、`emitBinderEvent`、`registerUiCommandHandler`、`switchWorkspace`、
`syncPptxReviewCardsToDeStore`）已出草案：`GOV-RULE-PROPOSAL-01`。

## 3.15 批次 15（已交付，2026-12-09，规则落地批）

人类「全批」批准后，规则与标注同步落地：

- 设计文档新增：`BR-DE-DATA-005`（Diff 宿主适配器注册契约）、`BR-SYS-OBS-003`（前端事件总线广播契约）、
  `BR-WS-STATE-010`（工作区切换事务）；补充条款：`BR-DE-DATA-003`、`BR-SYS-VERIFY-003`；
- 7 条标注：
  - hostRegistry：`registerDiffHostAdapter`(306)、`unregisterDiffHostAdapter`(307)、`getDiffHostAdapter`(QUERY-005)；
  - `emitBinderEvent` → `BR-SYS-OBS-003-EFFECT-SYS-SYS-ACTION-BUS-014`；
  - `registerUiCommandHandler` → `BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-015`；
  - `switchWorkspace` → `BR-WS-STATE-010-EFFECT-WS-WS-FS-305`；
  - `syncPptxReviewCardsToDeStore` → `BR-DE-DATA-003-EFFECT-DE-DE-DIFF-308`；
- 新增覆盖测试：`binderEvents.test.ts`（SYS +2）、`workspaceService.switch.test.ts`（WS +2），
  并在 `deRuntime.test.ts` 为适配器注册补 `covers: BR-DE-DATA-005`；同步模块测试文件预算与 inventory 基线。

**新发现 13 条 emergent 候选**：`getPaginationPageCount`、`hostRegistry.notifyDiffHostReady`、
`subscribeDiffHostReady`、`inspectHtmlSourceIntegrity`、`clearPptxV2Session`、`dispatchFloatAction`、
`onBinderEvent`、`extractHeadlessBlockSnapshots`、`blockTextLength`、`executeEditorUdeTransaction` 等。
成因：部分块被长文档注释挤到 5 行窗口外，或此前距离本就在 6–30 行之间；需再一轮核对。

## 3.16 机制改造（P0，已交付 2026-12-09）

按「全量重扫」暴露的两个工序缺陷落地三项改造：

1. **修复错位块**：`Pagination.ts` 的 `BR-ED-DATA-003-QUERY-ED-ED-EDIT-384` 原先被插进
   `isPaginationSettledTransaction` 函数体，现已移到 `getPaginationPageCount` 紧上方并生效
   （unannotated 1124 → 1123）。
2. **`npm run governance:scan`（只读）**：以 `governance:audit` 的 `block_unannotated` 为唯一口径，
   对每条未标注符号判定：无块 / 块属于上一导出 / 仅注释隔开（可修复）/ 需人工。
   当前结果：1060 无块 + 58 块属他人 + 5 需人工 + 0 可移动修复。
3. **`npm run governance:annotate`（安全插入）**：按符号定位，插到符号紧上方（跳过文档注释），
   插入后立即校验相邻性，失败自动回滚；默认 dry-run。
4. **审计新增 `@GOV block adjacency` 警告**：块与其后第一个导出声明的距离 >5 行即计入
   `warnings`（不阻断），当前存量 **13** 个。

## 3.17 双块合并（P0.5，已交付 2026-12-09）

对 adjacency 警告暴露的 13 处逐一核对，发现 **13/13 都是「同一符号两块」**：
存量块被文档注释挤开 + 本会话又新增了一块。按「以函数实际行为为准」合并 10 处
（另 3 处为模块常量块，不属于可执行导出扫描范围，adjacency 检查已收窄后不再误报）：

| 符号 | 保留 | 删除 | 理由 |
|---|---|---|---|
| `PptxEditor` | 存量 RB-122（移至注释后） | 新增 RB-350 | 同规则同类型，保留存量 |
| `singleInlineEditIndex` | 新增 QUERY-376 | 存量 RB-041 | 纯事务查询 → QUERY |
| `collectDiffInsertedBlockIds` | 新增 UTIL-083 | 存量 API-020 | 纯函数 → UTIL |
| `MemoryPanel` | 新增 RB-028 | 存量 API-956 | 组件编排 → RB |
| `analyzeDiffOverlap` | 新增 QUERY-004 | 存量 QUERY-003 | 同类型去重 |
| `startTurn` | 存量 EFFECT-035（移至注释后） | 新增 RB-112 | 回合发起有副作用 → EFFECT，且存量带 term_ref/consumer |
| `acceptDiff` | 存量 API-001（移至注释后） | 新增 EFFECT-010 | IPC + 状态转移边界 → API，存量绑 3 条规则 |
| `rewriteMediaSrc` | 新增 UTIL-054 | 存量 RB-006 | 纯字符串改写 → UTIL |
| `getCursorRef` | 新增 QUERY-379 | 存量 QUERY-007 | 同类型去重 |
| `ensureHeadlessSession` | 存量 EFFECT-310（移至注释后） | 新增 RB-349 | 建/开会话有副作用 → EFFECT |

结果：`@GOV` 块 1231 → **1221**；`unannotated` 保持 **1123**（无回归）；
audit `@GOV block adjacency` 警告 **13 → 0**。

## 3. 候选清单（保留原始提案，勿按“下移”执行）

| 文件 | 符号 | 行 | 最近 @GOV 距离 | 块内提及符号 | 建议动作 |
|---|---|---|---|---|---|
| `src/components/ag/AgentPanel.tsx` | `classifyAgentGateError` | 89 | 19 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/MultiPageSpreadView.tsx` | `MultiPageSpreadView` | 17 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/PlainTextEditor.tsx` | `countPlainTextMetrics` | 57 | 16 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/PptxEditor.tsx` | `PptxEditor` | 204 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/SheetEditor.tsx` | `SheetEditor` | 297 | 26 | 是 | 下移 @GOV 至符号紧上方 |
| `src/components/ed/docEncryption.ts` | `verifyDocPassword` | 31 | 29 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/edCommands.ts` | `canRunEdCommand` | 355 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/edCommands.ts` | `isEdCommandActive` | 362 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/edCommands.ts` | `listEdCommands` | 368 | 28 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/Pagination.ts` | `isPaginationSettledTransaction` | 334 | 21 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/Pagination.ts` | `paginationFailure` | 338 | 25 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/Pagination.ts` | `getPaginationPageCount` | 343 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/Pagination.ts` | `hasStandaloneCoverPage` | 362 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/Pagination.ts` | `resolveEffectiveLayoutMetadataForDoc` | 379 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/paginationFastPath.ts` | `singleInlineEditIndex` | 46 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/prosemirrorPerf.ts` | `withOriginalFindIndex` | 121 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/extensions/prosemirrorPerf.ts` | `withOriginalForChild` | 132 | 24 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/html/HtmlFindReplaceBar.tsx` | `HtmlFindReplaceBar` | 26 | 21 | 是 | 下移 @GOV 至符号紧上方 |
| `src/components/ed/html/HtmlInlinePrompt.tsx` | `HtmlInlinePrompt` | 23 | 19 | 是 | 下移 @GOV 至符号紧上方 |
| `src/components/ed/html/htmlSourceSync.ts` | `decodeHtmlText` | 29 | 24 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ed/richDocDiffAdapter.ts` | `collectDiffInsertedBlockIds` | 23 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/components/ws/MemoryPanel.tsx` | `MemoryPanel` | 70 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/diffCore/coordinator.ts` | `extractDiffTargetBlockIds` | 33 | 27 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/diffCore/coordinator.ts` | `analyzeDiffOverlap` | 110 | 16 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/diffCore/hostRegistry.ts` | `registerDiffHostAdapter` | 20 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/diffCore/hostRegistry.ts` | `unregisterDiffHostAdapter` | 30 | 23 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/diffCore/hostRegistry.ts` | `getDiffHostAdapter` | 37 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/documentLayout/pagination-sections.ts` | `effectiveTopPx` | 40 | 24 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxEngine/styleCascadeResolver.ts` | `normalizeOoxmlHex` | 33 | 29 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/adapters.ts` | `restoreHeaderFooterFieldTokens` | 67 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/blockAndObjectOps.ts` | `collectUsedIds` | 56 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/fingerprint.ts` | `fnv1a32Hex` | 23 | 18 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/schema.ts` | `createUniversalDocxSchema` | 21 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/schema.ts` | `parsePmDocFromJson` | 29 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/schema.ts` | `createHeadlessEditorState` | 34 | 27 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/sideDomains.ts` | `createDefaultSection` | 31 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/spanOps.ts` | `findBlockById` | 29 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/docxUde/state.ts` | `createUniversalState` | 46 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/htmlUde/codePane.tsx` | `HtmlUdeSplitPane` | 40 | 27 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/htmlUde/envelope.ts` | `inspectHtmlEnvelope` | 30 | 24 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/htmlUde/ops.ts` | `escapeHtmlText` | 41 | 24 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/htmlUde/vault.ts` | `parseHtmlEnvelope` | 25 | 16 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/pptxEngine/v2SessionStore.ts` | `getPptxV2Session` | 59 | 28 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/agService.ts` | `startTurn` | 1701 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/agentFloatBridge.ts` | `moveAgentSessionWindow` | 186 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/agentFloatBridge.ts` | `focusAgentSessionWindow` | 197 | 26 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/binderEvents.ts` | `emitBinderEvent` | 32 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/deService.ts` | `loadDiffDetails` | 368 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/deService.ts` | `loadPersistedDiffs` | 589 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/deService.ts` | `generateSampleDiff` | 774 | 25 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/deService.ts` | `acceptDiff` | 821 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/docService.ts` | `rewriteMediaSrc` | 293 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edHeadlessPm.ts` | `applyHeadlessReplaceBlock` | 197 | 29 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `triggerActiveSave` | 84 | 15 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `bindActiveEditorDocument` | 91 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `clearActiveEditorBinding` | 114 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `getActiveEditorBinding` | 121 | 19 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `isActiveEditorBoundTo` | 125 | 23 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `findTopBlockSnapshotById` | 354 | 28 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `setActiveDocumentContent` | 498 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `getCursorRef` | 541 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edLocate.ts` | `getSelectionRef` | 555 | 27 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edService.ts` | `ensureHeadlessSession` | 1545 | 13 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/edUdeBridge.ts` | `getEditorUdeState` | 66 | 23 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/prvService.ts` | `printCurrentWindow` | 124 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/prvService.ts` | `openHtmlPreview` | 185 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/surfaceRenderContract.ts` | `resolveSurfaceAuditContract` | 192 | 18 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/surfaceRenderContract.ts` | `resolveSurfaceCaptureTarget` | 204 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/uiCommandRegistry.ts` | `scheduleUiActionAvailabilitySync` | 259 | 20 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/uiCommandRegistry.ts` | `registerUiCommandHandler` | 269 | 30 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/workspaceService.ts` | `loadRecentWorkspaces` | 216 | 28 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `listDirtyXlsxSessions` | 397 | 22 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `readXlsxSessionRange` | 519 | 12 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `undoXlsxSession` | 548 | 16 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `redoXlsxSession` | 552 | 20 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `closeXlsxSession` | 571 | 14 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `applyXlsxStyleBatch` | 628 | 25 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `duplicateXlsxSheet` | 692 | 26 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `addXlsxSheet` | 718 | 17 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `renameXlsxSheet` | 722 | 21 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `deleteXlsxSheet` | 730 | 29 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `colIndexToLetters0` | 782 | 17 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/services/xlsxService.ts` | `formatA1Address` | 794 | 29 | 否 | 待判：确认块归属后下移，或为符号补标注 |
| `src/xlsxEngine/v2SessionStore.ts` | `getXlsxV2Session` | 74 | 28 | 否 | 待判：确认块归属后下移，或为符号补标注 |

## 4. 验收

- 执行后 `BLOCK_UNANNOTATED` 应下降（每条有效修复 -1）；
- 若符号改为补标注，必须绑定真实规则，不得为过 audit 挂空规则；
- 执行后同步下调基线（`npm run governance:baseline`）。

## Scope Lock

- 允许修改（确认后）：上述清单涉及的前端源文件、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`、`.governance/scopes/GOV-ANCHOR-ALIGN-01.json`、`.governance/block-unannotated-baseline.json`。
- 禁止修改：`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC；Rust 源码。

## 3.18 程序收尾（2026-12-09）

- 全库 `BLOCK_UNANNOTATED`：**1573 → 5**（含 45 条 L1 豁免不计入债务）。
- 模块清零：AG、REF、DE、WS、ACCT、SYS、DOC、ENT、PRV（除 1 条测试钩子）、ED（除 4 条开发工具）。
- 规则：146 → **164**（新增 18 条，全部经人类批准）。
- `@GOV` 块：1459 → **2344**。
- 测试治理：`test:governance` 51/51；`governance:audit` findings 0（仅外部 ownership 红）。
- 人类决策：剩余 5 条不新增规则，作为已知豁免债登记：
  `edTiming.mark` / `resetTiming` / `timingSnapshot`、`edBench.runLoadBench`
  （开发期性能观测）、`docxParseOffThread._setDocxParseWorkerFactoryForTest`（测试注入钩子）。
- 新增规则清单（18）：BR-AG-STATE-004、BR-AG-DATA-011、BR-AG-PERSIST-002、BR-SYS-DATA-012/013/014/015/016/017、
  BR-SYS-STATE-010/011、BR-ED-DATA-014/015/016/017/018、BR-PRV-DATA-006、BR-DOC-DATA-005、BR-ENT-DATA-003。
