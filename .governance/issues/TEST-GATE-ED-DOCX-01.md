# Issue Trace: TEST-GATE-ED-DOCX-01

- **Task ID**: `TEST-GATE-ED-DOCX-01`
- **Owner**: ED-DOCX（兼 ED 公共测试）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类派单「任务单 2：TEST-GATE-ED-DOCX-01（对应 W-93 前端 ED 部分）」。
- **状态**: 执行中，`confirmation: YES`。

## 1. 目标

关闭 W-93 前端 ED 相关的 4 条红用例：

1. **S1 生产回归**：三线表 `data-binder-table-border="horizontal"` Decoration 返回 null。
2. **契约漂移核对**：脚注 N-2（NotesEditorPanel upsert）、批注 M-2（DOCX2 冷开不误标脏）、
   对象矩阵缺失 `math`。要求逐条判定「契约演进 → 同步测试」或「生产缺口 → 修生产」，
   不得以弱化/删除断言换取通过。

## 2. 落地内容

### 2.1 S1 三线表 Decoration（生产修复）

- 根因：`0867a938` 引入 1:1 OOXML 边框渲染后，`OoxmlNativeAttrsExtension` 对已带
  `ooxmlBorders` 的表格一律抑制 legacy 粗粒度属性，且 `syncTableWrapperStyles` 主动移除该属性；
  三线表（`borderStyle === "horizontal"`）因此丢失语义标记。
- 修法：仅对 `horizontal` 恢复注入与保留；`none` / `grid` 继续维持 1:1 抑制，
  确保 `tableFidelity.test.ts` 的「已解析边框不得输出 none」契约不回退。

### 2.2 脚注 N-2（生产修复）

- 根因：`68d4e5dd` 的 N-2 去重在 `deleteIds` 命中时把同 id 的 `upsert` 一并剔除，
  导致「编辑已有脚注后再删除」丢失编辑记录，与测试契约不符。
- 修法：`upsert` / `deleteIds` 各自独立记录；写入时改为「先 upsert 后 delete」，
  使删除始终胜出，从根上杜绝「插后删复活」，不再需要数组级互相抵消。

### 2.3 批注 M-2（生产修复）

- 根因：`68d4e5dd` 的 M-2 在 `!commentsDirty && comments.length > 0` 时无条件回传
  `commentIdLookup`，冷开即产生补丁选项，误判为脏。
- 修法：会话新增「批注已随一次保存落盘」状态位；仅在该状态成立（Save #2 起）时回传
  `commentIdLookup`，冷开继续返回 `undefined`，同时保留二次保存批注锚点契约。

### 2.4 对象矩阵 `math`（测试同步）

- `math` 已由 `68a2bb3c` 登记为一等对象（`KIND_ACTIONS.math = ["delete"]`），
  生产侧无缺口；`edProjection.test.ts` 的期望数组未同步，属契约演进。

## 3. 边界

- 只改 ED 编辑器/DOCX 引擎与对应测试；不触碰 `src/components/ag/**`、`src/services/ws*`、
  `src-tauri/**`。
- 不弱化、不删除任何既有断言；不新增测试文件。
- 不修改治理控制文档（ADU/ADP/AGENTS/CLAUDE/APC/ADUS）。

## 4. 验证

| # | 命令 | 期望 |
|---|---|---|
| 1 | `npx vitest run src/components/ed/extensions/EditorExtensions.test.ts` | 全绿（含三线表用例） |
| 2 | `npx vitest run src/components/ed/EditorControls.test.tsx` | 全绿（含脚注/批注两例） |
| 3 | `npx vitest run src/services/edProjection.test.ts` | 全绿 |
| 4 | `npx vitest run src/docxUde/docxUde.test.ts` | 全绿（M-2 二次保存锚点不回退） |
| 5 | `npx tsc --noEmit` | exit 0 |
| 6 | `npm run governance:audit` | exit 0（外部脏文件见 §5） |

## 5. 已知外部红

工作树存在他组未提交改动 `src-tauri/src/doc/pptx_session/mod.rs`（+3 行 `pub use`），
无任何 Scope 认领。本单登记活跃 Scope 后，该文件将成为 `WORKTREE_CHANGE_UNOWNED`，
`governance:audit` 因此无法单独回到 exit 0；本单不代签、不 stash，按跨组 blocker 上报。

## Scope Lock

- 允许修改：`.governance/issues/TEST-GATE-ED-DOCX-01.md`、`.governance/scopes/TEST-GATE-ED-DOCX-01.json`、
  `.governance/active_scope.json`、`src/components/ed/extensions/OoxmlNativeAttrsExtension.ts`、
  `src/components/ed/extensions/TableIdExtension.ts`、`src/components/ed/extensions/EditorExtensions.test.ts`、
  `src/components/ed/EditorControls.test.tsx`、`src/docxEngine/v2SessionStore.ts`、
  `src/docxEngine/pmToDocxPatch.ts`、`src/services/edProjection.test.ts`。
- 禁止修改：`src/components/ag/**`、`src/services/ws*`、`src-tauri/**`、`ADU.md`、`ADP.md`、
  `AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-*`。
