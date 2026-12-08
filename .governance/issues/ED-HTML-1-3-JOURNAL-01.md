# ED-HTML-1-3-JOURNAL-01 · 可屏蔽事务日志与精准单卡拒绝底座

状态：A。承接人类 2026-12-07 启动指令单 3（P0-3），并预留 SYS 在 `deService`/`edService` ⌘S 显式裁决流的接线点。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   - 拒绝一张 AI 卡片会把整篇回滚到卡片应用前，用户在提案之后的手工编辑被静默丢弃。
   - 切标签页再切回，撤销/重做历史清空（组件 ref 随卸载销毁）。
   - 未打开/非活动 HTML 被 Agent 预演后，htmlUde 会话仍是旧快照，下一次 `html_edit` 基于旧基线生成，应用后可能回退前一次修改。

2. **入口点**
   `src/htmlUde/sessionStore.ts`（会话与事务）、`src/services/edHtmlUdeBridge.ts`（`ensureHtmlUdeSessionReady`）、`src/components/ed/HtmlCanvasEditor.tsx`（撤销栈/提案消费）。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-CORE-STATE-001`、`BR-AG-STATE-006`。

4. **相关链路**
   `ED-EDIT` → `AG-TURN` → `DE`（提案裁决）。

5. **生产者块**
   `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-164`（会话事务）、`BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-164`。

6. **消费者块**
   `BR-AG-STATE-006`（PendingDiff 裁决）、`BR-ED-STATE-003`（保存冲突）。

7. **空规则块**
   无。

8. **boundary 假设**
   - 日志条目两类：`{kind:"ops", ops}`（可确定性重放）与 `{kind:"source", beforeSource, afterSource}`（整篇编辑屏障）。
   - 拒绝 = 对被拒 `diffId` 条目置 `tombstoned=true` 后从 `originSource` 重放未屏蔽条目；重放冲突显式返回 `conflict`，由调用方决定是否整篇回退。
   - 撤销/重做以 `journalCursor` 表达，不复制源码栈。

9. **运行时假设**
   - 重放按条目顺序重建 parseMap，`sid` 分配确定性一致；`source` 屏障若前置条目被屏蔽且当前源漂移，报告冲突。
   - 显式保存成功后 `originSource` 刷新为落盘源码并清空日志（compaction）。

10. **疑似不变量破坏**
    - `HtmlUdeSession` 新增字段，旧字段与 `source/docRevision/previewEpoch` 语义不变。

11. **验证计划**
    - `npx tsc --noEmit`
    - `npx vitest run src/services/edRuntime.test.ts -t "HTML"`
    - `npm run test:governance`

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src/htmlUde/sessionStore.ts
  - src/htmlUde/types.ts
  - src/services/edHtmlUdeBridge.ts
  - src/components/ed/HtmlCanvasEditor.tsx
  - src/services/edRuntime.test.ts
  - .governance/issues/ED-HTML-1-3-JOURNAL-01.md
  - .governance/scopes/ED-HTML-1-3-JOURNAL-01.json
  - .governance/active_scope.json
forbidden_files:
  - src/shell/Workbench.tsx
  - src/services/deService.ts
  - src/services/edService.ts
  - src/services/prvService.ts
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/ipc/ui_bridge.rs
  - AGENTS.md / ADU.md / ADP.md
confirmation: YES
scope_reason: 事务日志 + 精准单卡拒绝 + 撤销持久化（P0-3）。
```

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/services/edRuntime.test.ts -t "HTML"`
- `npm run test:governance`

## Task Runtime Report

- **task_id**: `ED-HTML-1-3-JOURNAL-01`
- **status**: `IMPLEMENTED（待审阅）`。日志/重放/精准拒绝/撤销持久化均已实跑通过；`deService` 接线按派单留给 SYS。
- **changed_files**:
  - `src/htmlUde/types.ts`（HtmlJournalEntry / Replay / Reject 契约）
  - `src/htmlUde/sessionStore.ts`（originSource + journal + cursor、append/replay/undo/redo/reject/accept/compact、事务自动记日志）
  - `src/services/edHtmlUdeBridge.ts`（ensureHtmlUdeSessionReady 与 edStore 内容对账）
  - `src/components/ed/HtmlCanvasEditor.tsx`（撤销/重做改由日志驱动；agent 提案记 `origin:"agent"+diffId`；整篇回退重置日志）
  - `src/services/edRuntime.test.ts`（+2 用例）
- **validation**:
  - `npx tsc --noEmit`：通过。
  - `npx vitest run src/services/edRuntime.test.ts`：通过 75/75（含新增：agent 整篇提案 + 后续人工算子编辑可被精准拒绝并保留；撤销/重做/保存压缩同源；屏障漂移返回 `SOURCE_BARRIER_DRIFT`）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 13/13（保存后继续 ⌘Z 行为保持不变）。
- **导出 API（SYS 接线用）**:
  - `rejectHtmlUdeProposal(relPath: string, diffId: string): HtmlRejectProposalResult`
    - `{ ok, nextSource?, preservedUserOps, fallbackFullRollback?, conflict? }`
  - `acceptHtmlUdeProposal(relPath: string, diffId: string): { ok: boolean; acceptedEntries: number }`
  - `compactHtmlUdeSessionOnSave(relPath: string, savedSource: string): HtmlUdeSession | null`
- **unresolved_items**:
  - `deService` 的拒绝/接受与 `edService` ⌘S 显式裁决流按派单未接线（SYS 下一步）。
  - `compactHtmlUdeSessionOnSave` 未在编辑器保存内调用（保留「保存后继续撤销」体验），由 SYS 在显式裁决流中调用。
  - 整篇源码编辑（CodeMirror）记为 source 屏障；若被拒 agent 条目位于其前，重放返回冲突并提示整篇回退，不做三向合并。
