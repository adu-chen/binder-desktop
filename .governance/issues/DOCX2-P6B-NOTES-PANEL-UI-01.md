# Issue Trace: DOCX2-P6B-NOTES-PANEL-UI-01

- **Task ID**: `DOCX2-P6B-NOTES-PANEL-UI-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-2.0-route-b-blueprint.md` — Phase 6b（脚注/尾注交互编辑面板 UI 接线）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

补齐 §9.2 审计报告中唯一剩余的可选 UI 面板——**脚注/尾注交互编辑面板（`NotesEditorPanel`）**，并与 `v2SessionStore.recordDocxV2NoteOverride` 及 `edService` 零 HTML 外科保存热路径端到端打通：

1. **新增脚注/尾注交互面板组件（`src/components/ed/NotesEditorPanel.tsx`）**：
   - 支持「脚注（`footnote`）」与「尾注（`endnote`）」标签切换；
   - 自动从 `v2SessionStore` 当前 `baseBytes`（`word/footnotes.xml` / `word/endnotes.xml`）及待写回 `noteOverrides` 加载已有条目；
   - 支持**新增条目**（自动分配 `nextNoteId`）、**行内修改正文**、**删除条目**，每次操作立即写入 `recordDocxV2NoteOverride` 并触发 `onDirty`（使 `⌘S` 通过 `patchDocxFromPmJson → saveOoxmlPackage` 持久化至 `.docx`）；
   - 支持 `Escape` 快捷关闭，严格禁止 `window.alert`/`prompt`/`confirm`。
2. **工具栏与主编辑器接线（`EditorToolbar.tsx` + `Editor.tsx` + `styles.css`）**：
   - `EditorToolbar.tsx` 插入区（`!isMarkdown`）新增「脚注/尾注」入口按钮（通过可选 prop `onOpenNotesPanel` 触发，保持既有调用完全兼容）；
   - `Editor.tsx` 管理 `notesPanelOpen` 状态并挂载 `<NotesEditorPanel />`，在内容变更时将当前会话标记为 `dirty`。
3. **单测合入既有套件（`src/components/ed/EditorControls.test.tsx`）**：
   - 验证 `NotesEditorPanel` 脚注/尾注切换、新增、修改、删除，以及 `peekDocxV2PatchOptions` 中 `noteOverrides` 与 `onDirty` 回调。

**不在本次范围内**：
- 不修改 Rust 后端（复用既有 `doc.save_ooxml_package` 与 `ooxml_validator`）。
- 不新增独立测试文件（遵守测试文件预算）。

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **关联规则**：`BR-DOC-DATA-002`、`BR-ED-DATA-003`

---

## 3. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/components/ed/NotesEditorPanel.tsx` | 新增 | 脚注/尾注交互编辑面板组件（含 `@GOV` 标注） |
| `src/components/ed/EditorToolbar.tsx` | 修改 | 插入区新增可选「脚注/尾注」入口按钮 |
| `src/components/ed/Editor.tsx` | 修改 | 挂载 `NotesEditorPanel` 并联动会话脏态 |
| `src/styles.css` | 修改 | `.ed-notes-panel` 面板样式 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 新增 `NotesEditorPanel` 交互与 `noteOverrides` 单测 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX2-P6B-NOTES-PANEL-UI-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记 `docx2_p6b_notes_panel_ui` 状态 |

---

## 4. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`
2. `npx tsc --noEmit`（验证 Phase 6b 全部文件 0 错误）
3. `npm run test:plan -- --files src/components/ed/NotesEditorPanel.tsx src/components/ed/EditorToolbar.tsx src/components/ed/Editor.tsx`
4. `npm run governance:generate` + `governance:audit`（确认 Phase 6b 文件 0 findings）

---

## 5. `@GOV` 标注规划

- `src/components/ed/NotesEditorPanel.tsx`：`BR-DOC-DATA-002`, `BR-ED-DATA-003` (`type: EFFECT`, code `ED-ED-EDIT-111`)

---

## 6. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 7. Task Runtime Report

- **Status**: `VALIDATION`
- **Automated Tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`: **82/82 passed** (`EditorControls.test.tsx` 32/32, `EditorExtensions.test.ts` 50/50).
  - `npx tsc --noEmit`: **0 errors** across all Phase 6b files (only pre-existing unrelated `src/components/ed/__green_probe.test.tsx` outside scope).
  - `npm run test:plan -- --files src/components/ed/NotesEditorPanel.tsx src/components/ed/EditorToolbar.tsx src/components/ed/Editor.tsx`: **passed** (mapped to `AG, CORE, DE, DOC, ED`).
  - `npm run governance:generate`: **passed** (`527 @GOV` blocks, `1497` discovered test cases).
  - `npm run governance:audit`: **0 findings** across `checks`, `governance_findings`, `term_findings` for all Phase 6b files.
- **Manual / Real-Environment Verification**:
  - Real Tauri WKWebView visual inspection of `NotesEditorPanel` & `⌘S` persistence to Microsoft Word: **not verified** in this automated session.
- **Unresolved Items**:
  - Pre-existing workspace debt outside scope untouched.
