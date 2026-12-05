---
文档编号：PLAIN-TEXT-HOST-01
文档状态：A
负责模块：ED（宿主与编辑链）+ SYS（宿主分派）+ WS（文件树入口）+ DE（text_line Diff）
文档职责：批次 1——PlainTextEditor（CodeMirror 6）宿主落地、.txt 迁出 TipTap、数据保真与表面能力对齐、text_line Diff 接入
上游约束：ADU.md（§4 / §6）、ADP.md、A-ED-M-T-01（§3.3 / §3.4）、A-SYS-C-T-02（§5.2）、A-DE-M-T-01、A-PRV-M-T-01
直接承接：2026-12-05 人类《批次 1：plain_text 宿主落地》任务指令（批次 0 完成后执行）
使用边界：不新增富文本/排版引擎；不改 .md/.docx 编辑链；不改 prv.export 协议；非 UTF-8 一律不静默转码
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — PLAIN-TEXT-HOST-01

## 1. 用户可见症状

1. `.txt` 与 `.json/.yaml/.toml/.xml/.py/.sql` 等纯文本文件被装进 TipTap 富文本宿主，逐段成段、行内格式语义错位；任何一次编辑保存都会经 `editor.getText({ blockSeparator: "\n" })` 把 CRLF 归一为 LF、丢掉行尾换行与制表符（数据保真缺陷）。
2. 纯文本没有行号、缩进保留、源码查找替换；长代码/日志阅读体验与写作场景割裂。
3. 纯文本的 AI 修改只能走富文本块锚点，`DiffAnchor.text_line` 已定义但无宿主适配器，Diff 卡定位落空。

## 2. 入口点

- `src/shell/Workbench.tsx` 中心区宿主分派（`resolveEditorHostKind` → `PlainTextEditor`）
- `src/components/ws/FileTreeNode.tsx` 点击分流 / `FileTree.tsx` 新建菜单
- `src/services/edService.ts` `openDocument`（`editFormat="text"` 会话装载）
- `src/components/ed/PlainTextEditor.tsx` 新建：CodeMirror 宿主、保存、导出、打印、Diff 预览
- `src/diffCore/hostRegistry.ts` 宿主适配器注册与 `waitForDiffHostReady`
- `src/services/edLocate.ts` 活动保存处理器与活动文档绑定

## 3. 相关规则

- `BR-SYS-DATA-012`（格式能力单一真源）
- `BR-ED-STATE-001`（编辑会话与脏态）、`BR-ED-STATE-003`（保存冲突不静默覆盖）
- `BR-ED-DATA-010`（LogicalState 与保存链；逐字节保真归本宿主）
- `BR-PRV-DATA-002`（导出管线，`prv.export` 源含 txt）
- `BR-DE-DATA-001` / `BR-DE-STATE-001`（Diff 宿主适配与就绪）
- `X-FORBID-007`（前端不另立权威状态）、`X-SHARED-003`（格式准入与渲染红线）

## 4. 相关链路

`ED-EDIT`（装载→编辑→脏态→保存）、`DE-DIFF`（text_line 锚点与草稿预览/回滚）、`PRV-VIEW`（导出/打印）。不新增链路。

## 5. 生产者块

- `BR-SYS-DATA-012-*` 位于 `src/types/fileFormats.ts`
- `BR-SYS-DATA-012-RB/GUARD-ED-ED-EDIT-346/347` 位于 `editorHostRegistry.ts`
- 新增宿主块：`PlainTextEditor`（`BR-ED-DATA-010` / `BR-ED-STATE-003` / `BR-DE-DATA-001`）

## 6. 消费者块

`Workbench.tsx`、`diffCore/hostRegistry.ts`、`edService.ts`、`edLocate.ts`、`FileTree.tsx`、`FileTreeNode.tsx`、`ADUS`。

## 7. 路径上的空规则块

`editorHostRegistry`、`FileTreeNode`、`FileTree`、`plainText` 宿主相关块按本次新增标注；其它既有未标注块不在本 Scope。

## 8. boundary 假设

- `prv.export` 的 `in=sourceFile | out=convertedFile | does_not=mutate_source` 不变。
- `saveDocument` 的冲突语义（`conflict=true` 且保持 dirty）不变；宿主只能经用户显式确认后 `override`。
- 宿主 `content` 真值仍是 `edStore.sessions[path].content`（X-FORBID-007），CodeMirror 文档是同一 LogicalState 的视图。

## 9. 运行时假设

- Workbench 同一时刻只挂载一个可编辑宿主的 active save handler；`registerActiveSaveHandlerScoped` 以「仍是当前处理器」判定卸载。
- 非 UTF-8 文件在 `openDocument` 阶段被 `WS_NOT_UTF8` 拒绝，宿主不会以空内容兜底。

## 10. 疑似不变量破坏

- **数据保真**：宿主不得对换行、行尾、Tab、BOM 做隐式归一；保存写回必须与视图文本逐字一致。
- **宿主所有权**：`.txt` 改由 plain_text 装载后，`Editor.tsx` 不得再绑定/装载/回写该会话（含保存处理器与 binding）。
- **保存链**：`⌘S` 全局保存、关闭前保存、工具栏保存三条入口必须都命中 plain_text 会话，不得退回「编辑器未就绪」。
- **Diff 基线**：草稿预览只在会话基线未漂移时应用；回滚只恢复 `draftBaseContent`，不得覆盖裁决后的新编辑。

## 11. 验证计划

1. `npx tsc --noEmit` + `npm run build`
2. 定向：`src/components/ed/EditorCore.test.tsx`（宿主装载/保存/脏态/CRLF 保真）、`src/services/edRuntime.test.ts`（保存链）、`src/services/prvRuntime.test.ts`（导出）
3. `npm run governance:generate` → `npm run governance:audit`，与批次 0 后基线比对零新增
4. `npm run test:plan` / `test:related` 以实际 changed_files 重算

## 文件范围结论

允许修改：

- `src/components/ed/PlainTextEditor.tsx`（新增：CodeMirror 6 宿主）
- `src/components/ed/editorHostRegistry.ts`（plain_text implemented）
- `src/shell/Workbench.tsx`（宿主分支）
- `src/types/fileFormats.ts`（.txt 与代码/配置格式改挂 plain_text）
- `src/components/ws/FileTreeNode.tsx`（类型字形）
- `src/components/ws/FileTree.tsx`（新建菜单）
- `src/components/ed/Editor.tsx`（保存处理器按宿主作用域注册、binding 清理归位）
- `src/services/edLocate.ts`（新增 scoped 保存处理器注册）
- `src/services/edService.ts`（非 UTF-8 打开错误文案）
- `src/styles.css`（宿主与打印样式）
- `src/components/ed/EditorCore.test.tsx`（宿主回归）
- `scripts/test_governance.test.mjs`（ED 测试计数）
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`
- `docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（仅生成）
- `.governance/issues/PLAIN-TEXT-HOST-01.md`
- `.governance/active_scope.json`

禁止修改：`ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`、`governance.config.json`、`docs/00_core/A-CORE-C-P-01_APC.md`、`.governance/test-governance.json`、`docs/research/**`、`cloud/**`、`site/**`、`src-tauri/src/ag/**`、`src-tauri/src/doc/**`、`src/components/ed/SheetEditor.tsx`、`src/components/ed/PptxEditor.tsx`、`src/components/ed/HtmlCanvasEditor.tsx`、`src/components/de/**`。

## Scope Lock

- `task_type`: `CODE_CHANGE`
- `governance_phase`: `DESIGN` → `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类直接下达《批次 1：plain_text 宿主落地》任务指令）
- `scope_reason`: 只做纯文本宿主的落地与 .txt 迁移，不新增格式族、不改富文本/排版引擎与 IPC 协议。

---

## Task Runtime Report — PLAIN-TEXT-HOST-01

### 0. final_state

`READY`（带已披露缺口）。PlainTextEditor 宿主落地并接入 Workbench；`.txt` 与 9 类代码/配置文本迁出 TipTap；逐字保真（主换行符/Tab/BOM）、保存冲突、无头会话、状态栏、查找替换、打印、导出、`text_line` Diff 定位与整篇草稿预览/回滚均已接线；非 UTF-8 走明确拒绝（不转码）。语法高亮与 GB18030 只读解码未落地，见 §8。

### 1. changed_files

- `src/components/ed/PlainTextEditor.tsx`（新增：CodeMirror 6 宿主、换行保真编解码、保存/冲突、打印/导出、Diff 适配器）
- `src/components/ed/editorHostRegistry.ts`（`plain_text` → `implemented: true`）
- `src/shell/Workbench.tsx`（`plain_text` 宿主分支与挂载）
- `src/types/fileFormats.ts`（`.txt` 与 json/yaml/yml/toml/xml/css/js/ts/py/sql 改挂 `plain_text`，`text_line` 锚点）
- `src/components/ws/FileTreeNode.tsx`（代码/配置类型字形）
- `src/components/ws/FileTree.tsx`（新建 JSON/YAML/Python；非 UTF-8 打开提示）
- `src/components/ed/Editor.tsx`（保存处理器按宿主作用域注册；binding 清理只清自己；卸载 scoped）
- `src/services/edLocate.ts`（scoped 保存处理器、plain_text 文本读取器、无 TipTap 时的 `getActiveDocumentContent`）
- `src/services/edService.ts`（`text` 适配器无头匹配改为表项 `host=plain_text`，覆盖全部纯文本族）
- `src/styles.css`（宿主布局、状态栏、打印面）
- `src/components/ed/EditorCore.test.tsx`（+2：换行保真、CodeMirror 装载与 CRLF 写回）
- `src/components/ed/EditorControls.test.tsx`（宿主判定断言更新为 plain_text）
- `src/components/ws/WorkspaceUI.test.tsx`（新建菜单标签同步）
- `scripts/test_governance.test.mjs`（ED 测试计数 566→568）
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md`（§3.4 + `BR-ED-DATA-013` + 变更记录）
- `docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`（§5.2 宿主落地 + 变更记录）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）
- `.governance/issues/PLAIN-TEXT-HOST-01.md`、`.governance/active_scope.json`

### 2. scope

- `mode`: explicit
- `status`: confirmed
- 修订：无新增范围外业务文件；`EditorCore.test.tsx` 既有 `auto-fit.txt` / `restore-*.txt` 用例因 `.txt` 改宿主，路径改为 `.note`（保留“通用流式文档”测试意图），已在 §8 披露。

### 3. phase_gate

- `status`: passed
- `evidence`: 先补 ED §3.4 `BR-ED-DATA-013` 与 SYS §5.2 契约，`governance:generate` 注册后再改代码；承接既有 `REQ-ED-*` / `BR-SYS-DATA-012`，未新增链路/状态机/TERM。

### 4. mapping_chain

- `status`: complete
- `evidence`: `BR-ED-DATA-013` → `DATA/QUERY/RB-ED-ED-EDIT-348..356` + `PlainTextEditor`；`BR-ED-STATE-003` 覆盖保存冲突；`BR-DE-DATA-001` 覆盖 `plain_text` 适配器；测试 `EditorCore` 2 例 + `covers` 标注。

### 5. test_impact

- `direct_modules`: AG, CORE, DE, DOC, ED, ENT, PCG, PRV, REF, SYS, WS
- `selection`: frontend-full + rust-full + tsc + audit（选择器保守升级）

### 6. validation

- `npx tsc --noEmit` # passed
- `npm run build` # passed（26.32s）
- `npm run governance:generate` # passed（732 @GOV / 136 规则 / 21 约束 / 199 测试资产 / 1990 用例）
- `npm run governance:audit` # failed，剩余失败检查仅 `test coverage comments reference rules`（未覆盖规则 BR-AG-DATA-018/019/020、BR-SYS-DATA-011，属并行工作）；governance findings 13→0、test-governance 8→0（含并行工作已修复项），本次新增 0
- 定向：`EditorCore -t PLAIN-TEXT` 2/2 passed；`edRuntime + prvRuntime` 78/78 passed；`WorkspaceUI + systemRuntime` 74/74 passed；`EditionControls`/`EditorCore` 其余既有失败与批次 0 一致
- 全量前端：1157 passed / 14 failed，与批次 0 全量失败集合比对**无新增**（批次 0 22 failed，部分既有失败被并行工作修复）
- 全量 Rust：853 passed / 2 failed（`ag::verification`，本次未改 Rust）
- `npm run test:related` # 失败于既有 `npm test`（17 failed / 1154 passed），按设计中止

### 7. stop_conditions

无。

### 8. unresolved_items

- **编码**：本轮策略为「UTF-8 可编辑；非 UTF-8 明确拒绝并提示另存为 UTF-8，绝不自动转码写回」。GB18030 只读解码未实现（需要只读会话语义与后端解码命令，属产品决策），已按约定不做静默转换。
- **语法高亮**：未引入语言包（本机 npm registry 不可用，仅能使用已声明依赖）；宿主保留语言扩展挂载点，当前所有纯文本族为无着色源码编辑。`EditSession` 中无 `.yaml/.json` 语法高亮，不影响编辑/保存/Diff。
- **实机验证**：未在真实 WKWebView 验证打印面板、导出落盘、保存冲突确认与 CM 输入法行为；仅有 jsdom 组件测试与代码路径验证。
- **既有测试路径调整**：`auto-fit` / `restore-scroll` 两例由 `.txt` 改 `.note`，因 `.txt` 已不归 Editor；两例在批次 0 即为失败用例（同一断言），本次未改变其断言。
- **导出目标双源**：`src/components/ed/exportTargets.ts` 仍按扩展名判定，PlainText 宿主已改用 `FORMAT_SPECS.exportTargets`；下一批收敛。
- **帮助说明**：仅在宿主状态栏提供 UTF-8/保真/非转码 tooltip，未新增独立帮助页。
- **Agent 视觉捕获**：`plain_text` 会话的截图/布局探针未做专项回归。
