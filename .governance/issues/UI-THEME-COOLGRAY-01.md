---
文档编号：UI-THEME-COOLGRAY-01
文档状态：A
负责模块：CORE
文档职责：界面中性底色切换（暖米白 → 亮灰）的执行记录与验证凭据；品牌红保持不变的边界声明
上游约束：ADP.md、ADU.md §6、docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md（TERM-SYS-001）
直接承接：src/styles.css DesignToken 中性层、画布默认色常量
使用边界：仅记录本次中性底色切换；不替代 APC、ADU、ADP
变更要求：再次调整界面底色时新建执行记录，不改写本文
---

# UI-THEME-COOLGRAY-01 · 亮灰中性底 + 品牌红不变

任务类型：CODE_CHANGE（IMPLEMENTATION）
人类指令：2026-12-03「我好像启动过一版 UI 不一样的一个版本……整体更亮一些，一种亮灰，而不是现在的米白」；同日纠正「红色不能改，那是 logo 衍生的品牌色」。

## 0. 执行经过与纠正

首次执行按「苔原 Tundra 全套配色」理解，把 `--rust` 品牌强调一并改为鼠尾草绿 `#5A7059`，同时把危险/待处理语义拆为新令牌。人类随即指出：锈红是 logo 衍生的品牌色，不可更改。

已按纠正回退：品牌红与全部语义色恢复原值，仅保留中性层（纸面/表面/下沉层/画布/墨色/分割线/阴影）的亮灰化。回退以 `git show HEAD:src/styles.css` 为基线重建，确保未夹带任何品牌色改动。

## 1. 用户可见症状

原界面为暖米白（`--bg-page #F4F1EA`、下沉层 `#E6E2D8`、墨色 `#0E0C0A`）。切换后中性层变为冷亮灰：纸面 `#F7F5EF`、表面 `#FBFAF5`、下沉层 `#ECEDE6`、画布 `#EDEEE7`、墨色 `#2B302B`。**品牌锈红 `#C24A2A`、苔绿 `#2E6F4A`、苔黄 `#B58A2E` 与全部语义色保持原值。**

## 2. 入口点

- 中性令牌唯一真值源：`src/styles.css` `:root`。
- 画布默认色：`src/store/edViewPrefsStore.ts` 的 `DEFAULT_CANVAS_BG` 与预设标签。

## 3. 相关规则

无 BR-* / X-* 业务规则直接约束配色。约束来源为 TERM-SYS-001（DesignToken）与 A-SYS-C-T-02 §3.1「Token 唯一真值源、组件不得散写硬编码色」。
RULE_MISSING：配色未见独立 BR 规则，本次不新增规则。

## 4. 相关链路

不涉及数据/状态链路；仅前端渲染层。所有 CHAIN 行为、IPC 契约、持久化 schema 不变。

## 5. 生产者块

无。本次未新增或修改任何 `@GOV` 块。

## 6. 消费者块

无。

## 7. 路径上的空规则块

不适用（无 @GOV 路径变更）。

## 8. boundary 假设

不适用（无 @GOV 块）。

## 9. 运行时假设

- `--canvas-bg` 由 `edViewPrefsStore` 在模块加载时写入 `document.documentElement` 内联样式，**已打开窗口需刷新一次**才采用新默认画布色。
- 已持久化 `binder.ui.canvasBg` 的用户显式选择继续优先；localStorage key 与写入时机不变。
- 文档内容渲染色（DOCX/PPTX/XLSX 正文、主题色、图表调色板、打印导出）不受影响。`--bg-card` 由 `#FFFFFF` 调整为 `#FFFDF8`，会轻微影响 `.rm-page-backdrop` 的纸张兜底色。

## 10. 疑似不变量破坏

未发现业务不变量破坏风险。关键边界：

- **品牌色不变**：`--rust #C24A2A` / `--rust-2 #A33C20` / `--rust-bg` / `--rust-tint`、`--forest`、`--gold` 全部保持 HEAD 原值；所有 `var(--rust*)` 选择器与字面色值未改动（diff 中不含 rust/forest/gold/C24A2A/d97706/2563eb/b45309）。
- 语义保持：危险、待裁决、接受、进行中、选择句柄蓝、评论琥珀、权限三色均沿用原设计，不新增 `--danger` / `--pending` 拆分。
- 仅中性层变化：`--bg-*`、`--ink*`、`--rule*`、`--bg-overlay` 以及等价的中性字面量与阴影。

## 11. 验证计划与结果

- `npm run build`（tsc + vite build）：通过。
- `npm test`：与 HEAD 基线对比无新增失败；失败项为基线既有或未提交的 `pptx-preview-samples` 删除导致，与配色无关。
- `npm run governance:audit`：基线 5 项 failed；本次后 6 项，多出的 `code block IDs appear in ADUS rule view` 来自并行进行中的 AG-MAP 改动，本次配色改动未新增失败项。
- 视觉核对：Chrome headless 渲染欢迎页与组件样张（rail / 侧栏 / 标签条 / 画布 / 聊天 / diff 卡 / composer），确认亮灰底与锈红强调同屏协调。
- 品牌红回归核对：`grep -n "--rust:\|--forest:\|--gold:" src/styles.css` → `#C24A2A` / `#2E6F4A` / `#B58A2E`。

## 文件范围结论

允许修改的文件：

```
src/styles.css
src/store/edViewPrefsStore.ts
src/components/ag/MessageMarkdown.tsx
src/components/ed/SheetEditor.tsx
src/components/ed/sheet/sheetToolbarParts.tsx
src/components/ed/sheet/overlays/FormulaAutocomplete.tsx
docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md
.governance/issues/UI-THEME-COOLGRAY-01.md
```

禁止修改：上述之外的文件（尤其 ADU.md / ADP.md / AGENTS.md / CLAUDE.md / APC / ADUS / 测试注册表 / 文档内容渲染引擎）。

范围说明：未写入 `.governance/active_scope.json` 顶层 Scope Lock。原因：该文件当前被并行的 AG-MAP-ENGINE-01 会话持续写入，读改写存在覆盖他人工作包的风险；本次以人类直接指令作为授权凭据，记录于此，Scope Lock 登记待并行任务收口后由人类补记。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-03 | v1.0 | 首次记录：苔原全套切换（含品牌绿），经人类纠正后作废 |
| 2026-12-03 | v1.1 | 纠正：回退品牌色与语义色，仅保留亮灰中性层；补充品牌色不变量与核对结果 |
