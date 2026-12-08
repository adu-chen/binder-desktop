---
文档编号：ED-MD-2-FIDELITY-PROMPT-01
文档状态：A
负责模块：ED
文档职责：Issue Trace —— Markdown 确定性保真、CM6 源码视图升级、源/富切换防静默丢改与代理工艺提示词对齐
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01、A-ED-M-D-06、docs/research/binder-ed-core-audit-2026-12-08.md §3.3
直接承接：2026-12-08 人类阶段 2 单 1 开工单
使用边界：语义等价 + 确定性规范化，不重写字节级增量 Codec；不改 DOCX/XLSX/PPTX/HTML 专组文件；不改 PCG 注册表
变更要求：仅改 Scope allowed_files；新增断言并入既有 it 以保持 ED 677 / test:governance 30 文件基线
---

# Issue Trace — ED-MD-2-FIDELITY-PROMPT-01

## 1. 用户可见症状

Markdown 保存后文件尾换行被吞、CRLF 变 LF、表格前多出空行/文首多出换行、setext 标题被改写；富文本→源码切换在序列化失败时会回退磁盘旧 `markdownSource`，可能静默吞掉未保存编辑；源码视图仍是裸 textarea，无行号/Markdown 高亮/CM6 查找替换；代理工艺提示词仅 3 行，缺 frontmatter/GFM/公式/嵌入组件/源码保护边界。

## 2. 入口点

- `src/components/ed/markdown/markdownCodec.ts::parseMarkdownForEditing / serializeMarkdownDocument`
- `src/components/ed/Editor.tsx::toggleSourceView`、源码装载 effect、Markdown 保存分支
- `src/components/ed/markdown/MarkdownSourceView.tsx`（新增 CM6 宿主）
- `src-tauri/resources/prompts/format/markdown.md`（经 `ag/prompts.rs` include_str 注入）

## 3. 相关规则

- `BR-ED-DATA-006`（Markdown 双模/无损保存）
- `BR-ED-DATA-009`（嵌入组件 Markdown 语法）
- `BR-ED-VERIFY-001`（保存前能力/语义守卫）
- `BR-ED-STATE-001`（脏态投影，源码编辑必须标脏）
- 未发现 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`（Markdown 解析 → 编辑 → 源码视图 → 保存）。

## 5. 生产者块

- `BR-ED-DATA-006-DATA-ED-ED-EDIT-014`、`BR-ED-DATA-009-DATA-ED-ED-EDIT-014` 位于 `markdownCodec.ts`。
- `BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015`、`BR-ED-DATA-005/009-GUARD-ED-ED-EDIT-015` 位于 `markdownCodec.ts`。
- `BR-ED-STATE-001` / `BR-ED-DATA-010` 守卫位于 `Editor.tsx` 保存/源码切换分支（既有块）。

## 6. 消费者块

- `Editor.tsx` 富文本/源码保存、`saveMarkdownDocument`、`serializeMarkdownFromHtml`。
- `EditorCore.test.tsx` / `edRuntime.test.ts` 的 Markdown 往返断言。
- AG 工艺提示词注入（`CRAFT_MINDSET_MARKDOWN`）。

## 7. 路径上的空规则块

- 新增 `MarkdownSourceView.tsx` 为受控视图宿主（状态归 Editor），按 ADU §4.3 只展示/受控输入，不新增规则块；无 `rules: []` 变更。

## 8. boundary 假设

- Codec 块 `in=MarkdownDiskState | out=ProseMirrorLogicalStateOrSourceProtectedText`：新增 EOL/尾换行元数据只作为 doc attrs 元数据，不改变正文节点语义 → 成立。
- 保存守卫 `out=MarkdownDiskCandidateOrSerializeFailure`：规范化只改变空白/EOL，不改变语义等价判定 → 成立。
- 源码视图 `tabState` 仍由 `updateSourceText` 标脏 → 成立。

## 9. 运行时假设

- 编辑器 JSON 不携带磁盘 EOL/尾换行，保存/切换时由 `markdownSource` 显式传入 `MarkdownSerializeOptions`；新建文档默认 LF、无尾换行。
- CodeMirror 6 依赖已存在（`@codemirror/state/view/commands/search/language`）；`@codemirror/lang-markdown` 未安装，故用 `StreamLanguage` 轻量高亮，不新增依赖。

## 10. 疑似不变量破坏

- 若规范化误折叠代码围栏内空行 → 已用 fence-aware 处理并加断言。
- 若源码切换仍回退旧 `markdownSource` → 已改为阻断并回退富文本视图，不再静默吞改。
- 若源码 CM6 升级破坏既有 `tabState`/保存守卫 → 复用同一 `updateSourceText`/保存链，测试覆盖。

## 11. 验证计划

- `npx tsc --noEmit`；`npx vitest run src/components/ed/EditorCore.test.tsx`；`npm run test:governance`（30/30）。
- Codec 18 样本矩阵、CRLF/尾换行/表格空行/setext/围栏断言并入既有 `it`（不新增用例数）。
- 源码视图断言：CM6 行号、`Mod-f` keymap 装配、编辑标脏、受保护文档修改标脏。
- Rust：`cargo test --lib -- ag::prompts::tests::markdown_craft_prompt_declares_lossless_boundaries`。
- 不修改 PCG 注册表（由 SYS 阶段 3 统一登记）。
