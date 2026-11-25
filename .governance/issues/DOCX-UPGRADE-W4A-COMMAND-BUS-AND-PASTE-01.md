# Issue Trace: DOCX-UPGRADE-W4A-COMMAND-BUS-AND-PASTE-01

- **Task ID**: `DOCX-UPGRADE-W4A-COMMAND-BUS-AND-PASTE-01`
- **Task Type**: `CODE_CHANGE`
- **Parent Plan**: `binder-docx-upgrade-plan.md` — Wave 4a（高频人工编辑体验深度：统一编辑器命令总线 + 外部粘贴选项浮层）
- **Status**: `VALIDATION` (`confirmation: YES`)
- **Created**: 2026-11-25

---

## 1. 任务目标与范围边界

在保持 Binder `BDocx` / `EditDraft` 双轨架构与既有 `Editor` / `EditorToolbar` 交互不变的前提下，完成 Wave 4 第一批高 ROI 人工编辑体验升级：

1. **统一编辑器命令总线（`src/components/ed/edCommands.ts`）**：
   - 参考 GenOffice `apps/docs/src/shared/commands.ts` 的单一命令注册表理念，为 Binder TipTap 编辑器建立强类型命令注册表 `ED_COMMANDS` 与统一调度接口（`runEdCommand` / `canRunEdCommand` / `isEdCommandActive` / `listEdCommands`）。
   - 覆盖高频编辑、字体格式、段落对齐/标题/缩进、列表、结构块与插入命令（`undo` / `redo` / `bold` / `italic` / `underline` / `strike` / `subscript` / `superscript` / `clearFormatting` / `alignLeft` / `alignCenter` / `alignRight` / `alignJustify` / `setParagraph` / `setHeading1..4` / `bulletList` / `orderedList` / `taskList` / `blockquote` / `codeBlock` / `indentIncrease` / `indentDecrease` / `insertHorizontalRule` / `insertPageBreak` / `insertTable` / `insertCallout` / `insertToc` / `insertCoverPage`）。
   - 将 `src/components/ed/EditorToolbar.tsx` 中的对应高频按钮收敛到 `edCommands.ts` 调度，消除分散重复的 `chain().xxx().run()` 样板，并保证工具栏 / 后续右键菜单 / 快捷键共享同一 `canRun` / `isActive` / `run` 真源。
2. **外部粘贴选项浮层（`src/components/ed/pasteOptions.ts` + `src/components/ed/PasteOptionsChip.tsx`）**：
   - 参考 GenOffice `paste-options.ts` 与 `PasteOptionsChip.tsx`（在 `src/components/prv/GENOFFICE-NOTICE` 补充来源声明）。
   - 支持从外部网页、Word、邮件客户端复制富文本粘贴时的三种模式切换：
     - `source`（保留源格式，默认）
     - `merge`（合并当前格式：清除外源 `textStyle`/`highlight` 改套光标处 `textStyle`，保留 `bold`/`italic`/`underline`/`strike`/`link`/`code`/`subscript`/`superscript` 等强调语义，段落节点仅继承光标段落格式白名单 `textAlign`/`lineHeight`/`marginTop`/`marginBottom`/`marginLeft`/`marginRight`/`textIndent`/`backgroundColor`/`borderBottom`，严禁克隆 `blockId`/`docxIndex`/`layoutSection`/`layoutSectionEnd` 身份属性，表格与公式子树保持原样）
     - `text`（仅保留纯文本：绕过富文本样式，按纯文本行分段插入）
   - 支持 `localStorage` 记忆「始终使用此模式」（默认 `source`），粘贴后在粘贴范围末尾展示非阻塞浮层芯片 `PasteOptionsChip`，支持一键回滚原粘贴（逆向 `Step[]` + `SelectionBookmark` + `storedMarks`）并按新模式重放同一剪贴板 payload；任意后续文档编辑或按 `Esc` 自动隐藏。
   - 严格保持既有受控图片粘贴（`isManagedImageClipboardHtml` / `clipboardImageDataSourcesFromHtml` / `clipboardImageFiles`）与公式剪贴板粘贴（`pasteFormulaClipboard`）优先拦截逻辑不变。

**不在本次范围内（留待 Wave 4b/4c）**：
- 行内页眉/页脚双击直编、可拖拽交互式水平标尺、页面缩略图导航（Wave 4b）
- 表格边框/数值列宽/图片裁剪属性面板增强与 PDF 内部书签链接导出（Wave 4c）
- 不新增任何 Rust / Tauri IPC 变更，不修改 `ADU.md` / `ADP.md` / `AGENTS.md` / `APC`
- 不新增独立测试文件（遵守 `ED` 模块测试文件预算，单测直接合入现有 `EditorControls.test.tsx`）

---

## 2. 涉及模块与链路

- **主模块**：`ED`（`ED-EDIT`）
- **相关链路**：`CHAIN-ED-EDIT`（人工编辑链路）
- **关联规则**：
  - `BR-ED-DATA-001`（块标识 `blockId` 稳定且唯一：粘贴合并格式时严禁克隆 `blockId`/`docxIndex` 等身份属性）
  - `BR-ED-DATA-003`（编辑区受控格式与内容操作）
  - `BR-ED-STATE-001`（编辑触发脏态投影与正常 undo/redo 历史一致性）

---

## 3. 术语对齐检查（ADUS 术语注册表）

- 使用正式术语：`BDocx`、`EditDraft`、`LogicalState`、`DisplayState`、`StyleSubset`、`EditorDecoration`、`SelectionRef`。
- 不引入未注册的 `term_ref`；不触碰 `PendingDiff` / `DiffCard` / `GreenReview` 裁决语义。

---

## 4. 受影响文件清单（Scope Lock）

| 文件路径 | 变更类型 | 说明 |
|---------|---------|------|
| `src/components/ed/edCommands.ts` | 新增 | 统一 TipTap 编辑器命令注册表与调度器（含 `@GOV` 标注） |
| `src/components/ed/pasteOptions.ts` | 新增 | 外源 HTML 判定、粘贴模式握手、`mergeFormattingFragment`、粘贴逆向回滚与恢复纯逻辑（含 `@GOV` 标注） |
| `src/components/ed/PasteOptionsChip.tsx` | 新增 | 粘贴后非阻塞浮层选项芯片（保留源格式 / 合并当前格式 / 仅保留纯文本 / 设为默认） |
| `src/components/ed/Editor.tsx` | 修改 | 接入 `paste` 握手、`transformPasted` / `handlePaste` 文本分流，挂载 `<PasteOptionsChip />` |
| `src/components/ed/EditorToolbar.tsx` | 修改 | 高频格式/对齐/列表/结构/插入按钮收敛到 `edCommands.ts` |
| `src/styles.css` | 修改 | `.ed-paste-chip` 浮层芯片与菜单样式（使用既有 Binder CSS 变量，兼容深浅色主题） |
| `src/components/prv/GENOFFICE-NOTICE` | 修改 | 补充 Wave 4a `pasteOptions.ts` / `PasteOptionsChip.tsx` 参考归属说明 |
| `src/components/ed/EditorControls.test.tsx` | 修改 | 新增 `edCommands` 命令注册/执行/状态测试与 `pasteOptions` + `PasteOptionsChip` 单元/交互测试 |
| `docs/00_core/A-CORE-C-R-01_ADUS.md` | 自动生成 | 仅通过 `npm run governance:generate` 刷新 |
| `.governance/issues/DOCX-UPGRADE-W4A-COMMAND-BUS-AND-PASTE-01.md` | 本文件 | Issue Trace + Runtime Report |
| `.governance/active_scope.json` | 修改 | 登记并更新 `docx_upgrade_w4a_work_package` 状态 |

---

## 5. 关键设计决策与边界

1. **内部复制 vs 外部粘贴隔离**：
   - `isForeignPasteHtml(html)` 检测 `data-pm-slice`、`data-block-id`、`data-docx-index` 等 Binder/ProseMirror 内部标记；内部复制粘贴不触发外源模式覆盖与浮层芯片，保持原样。
   - 纯图片、空文本或远程 `<img>` 仍由 `Editor.tsx` 现有图片受控通道优先处理，绝不绕过图片校验。
2. **合并格式白名单安全**：
   - `PARA_FORMAT_ATTRS` 仅包含 `textAlign`, `lineHeight`, `marginTop`, `marginBottom`, `marginLeft`, `marginRight`, `textIndent`, `backgroundColor`, `borderBottom`；绝不复制 `blockId`, `docxIndex`, `layoutSection`, `layoutSectionEnd`, `docxProtected`。
3. **命令总线向后兼容**：
   - `EditorToolbar.tsx` 中现有按钮的 `aria-label`、`title`、禁用逻辑与 `aria-pressed` 保持完全兼容，不破坏既有 `EditorControls.test.tsx` 断言。
4. **无原生对话框**：
   - 不使用 `window.alert` / `confirm` / `prompt`。

---

## 6. 风险与回滚策略

- **风险 1**：ProseMirror `view.pasteHTML` 在某些 jsdom / WKWebView 环境下 `DataTransfer` / `ClipboardEvent` 构造兼容差异。
  - **缓解**：在 `PasteOptionsChip` 重放路径提供安全回退（若 `ClipboardEvent` 构造不可用，则通过 `view.pasteHTML(html)` 或 `text` 通道安全降级，绝不抛未捕获异常）。
- **风险 2**：粘贴重放时触发额外 `onUpdate` / 脏态或与 `BlockIdExtension` 冲突。
  - **缓解**：`revertPaste` 仅回滚当前粘贴步并带独立 meta `pasteOptionsRevert`，随后的重放由 `BlockIdExtension` 自动分配唯一 `blockId`，保持 `BR-ED-DATA-001` 不变量。
- **回滚策略**：独立文件 + 最小化 `Editor.tsx` / `EditorToolbar.tsx` 接线，可直接按文件回退。

---

## 7. 测试与验证计划

1. `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`
2. `npx tsc --noEmit`（验证 Wave 4a 文件 0 类型错误，区分既有仓库外围错误）
3. `npm run test:plan -- --files src/components/ed/edCommands.ts src/components/ed/pasteOptions.ts src/components/ed/PasteOptionsChip.tsx src/components/ed/Editor.tsx src/components/ed/EditorToolbar.tsx src/components/ed/EditorControls.test.tsx`
4. `npm run governance:generate` + `npm run governance:audit`（确认 Wave 4a 文件 0 findings）
5. 明确标注自动化测试通过与真实 WKWebView / Word 剪贴板粘贴手工验证的边界。

---

## 8. `@GOV` 标注规划

- `src/components/ed/edCommands.ts`：`BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-096`)
- `src/components/ed/pasteOptions.ts`：`BR-ED-DATA-001`, `BR-ED-DATA-003` (`type: RB`, code `ED-ED-EDIT-097`)

---

## 9. Scope Lock 确认

- `confirmation`: `YES`（2026-11-25 人类回复「确认」解锁）

---

## 10. Task Runtime Report

- **actual_changed_files**:
  - `src/components/ed/edCommands.ts`（新增：`ED_COMMANDS` 统一命令注册表与 `runEdCommand`/`canRunEdCommand`/`isEdCommandActive`/`listEdCommands`，`@GOV` `BR-ED-DATA-003-RB-ED-ED-EDIT-096`）
  - `src/components/ed/pasteOptions.ts`（新增：外源 HTML 判定、模式握手、`mergeFormattingFragment`、`capturePasteRestore`/`revertPaste`，`@GOV` `BR-ED-DATA-001/003-RB-ED-ED-EDIT-097`）
  - `src/components/ed/PasteOptionsChip.tsx`（新增：粘贴后非阻塞选项浮层，`@GOV` `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-098`）
  - `src/components/ed/Editor.tsx`（接入外源粘贴握手、`transformPasted` 合并格式、`handlePaste` 纯文本分流，挂载 `<PasteOptionsChip />`）
  - `src/components/ed/EditorToolbar.tsx`（高频格式/对齐/列表/结构/插入按钮收敛至 `edCommands.ts`）
  - `src/styles.css`（新增 `.ed-paste-chip*` 浮层样式）
  - `src/components/prv/GENOFFICE-NOTICE`（补充 `pasteOptions.ts` / `PasteOptionsChip.tsx` 参考归属）
  - `src/components/ed/EditorControls.test.tsx`（新增 Wave 4a `edCommands` 与 `pasteOptions` + `PasteOptionsChip` 单元/交互测试）
  - `docs/00_core/A-CORE-C-R-01_ADUS.md`（通过 `npm run governance:generate` 自动刷新）
  - `.governance/active_scope.json`
- **automated_tests**:
  - `npx vitest run src/components/ed/EditorControls.test.tsx src/components/ed/EditorCore.test.tsx src/components/ed/extensions/EditorExtensions.test.ts`：**3 files / 90 passed (0 failed)**（含新增 `edCommands`、`pasteOptions`、`PasteOptionsChip` 全部用例）
  - `npx tsc --noEmit`：Wave 4a 文件 **0 类型错误**（全仓仍存在 5 个范围外既有错误：`src/components/ed/__green_probe.test.tsx` 1 处 + `src/services/agRuntime.test.ts` 4 处）
  - `npm run test:plan -- --files ...`：`status: passed`
  - `npm run governance:generate`：通过（`@GOV` 块 511）
  - `npm run governance:audit`：Wave 4a 文件 **0 findings**（全仓 audit 仍因范围外既有未提交 PPTX/XLSX 债与 `__green_probe.test.tsx` 退出 1）
- **manual_system_validation**:
  - **未验证**：真实桌面端 WKWebView 从 Word / Safari / 邮件客户端复制富文本粘贴并点击浮层芯片切换三种模式的实机交互观察。
- **unresolved_items**:
  - 范围外既有工作区债（PPTX/XLSX/AG 未提交改动与 `__green_probe.test.tsx`）未触碰。
  - Wave 2b + Wave 3b + Wave 4a 目前均已在工作区完成并验证，尚未 git commit。

