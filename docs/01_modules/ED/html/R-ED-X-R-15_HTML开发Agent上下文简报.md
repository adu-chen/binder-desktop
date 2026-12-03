---
文档编号：ED-X-R-15
文档状态：R
负责模块：ED
文档职责：面向独立 HTML 编辑开发 Agent 的专属上下文简报，将跨格式工程范式精确映射为纯文本源码 + 混合交互岛领域的约束与反照搬红线
上游约束：CORE-C-P-01、ED-M-D-05、ED-M-T-01、ED-X-R-12
直接承接：独立 `.html`/`.htm`（`editFormat = "html_file"`）编辑与预览后续阶段开发
使用边界：本简报仅作开发引导与上下文对齐（状态 R）；产品范围与验收以 A-ED-M-D-05 与 A-ED-M-D-01 为权威源
变更要求：独立 HTML 编解码器、沙箱预览或 Diff 契约更新时同步核对
---

# 独立 HTML 编辑开发 Agent 上下文简报

> **投喂说明**：阅读本简报前，必须先完整阅读总纲 [R-ED-X-R-12_多格式预览与编辑工程范式.md](../R-ED-X-R-12_多格式预览与编辑工程范式.md)。
> 总纲约束你“必须达到与 DOCX 同等的工程水准”，本简报约束你“**如何守住独立 HTML 纯文本源码与动态交互岛的本质边界，绝不把它当成 BDocx 或普通富文本去粗暴重序列化**”。

---

## §1 独立 HTML 的本质模型（为什么它不是 DOCX）

独立 `.html`/`.htm`（`editFormat = "html_file"`）与 DOCX 的历史 HTML 通道**完全是两回事**（`A-ED-X-R-05 §7` 已明确保护该分支）：
- **纯文本源码真值**：磁盘上是 UTF-8 源码，经 WS 文本路径直接读写，**不经过 DOC 二进制转换管线，也不派生 `*.draft.html` 副本**。
- **混合文档形态**：一份独立 HTML 同时包含三类内容：
  1. **文档壳与资源**：`<!DOCTYPE>`、`<head>`、`<meta>`、`<style>`、`<link>`、`<script>`、`<template>`；
  2. **边界清楚的静态正文块**：无 `id` / `on*` / `hidden` 的段落、标题、列表、引用、代码块、静态表格等；
  3. **动态交互岛（Protected Islands）**：带脚本驱动、事件绑定、Canvas/SVG/表单控件或复杂网格布局的活体区域，需要原位运行且不可被富文本编辑器误改。
- **安全边界**：独立 HTML 可能携带任意脚本，其活体预览必须运行在受控沙箱（`iframe sandbox` + 严格权限策略 + `referrerPolicy="no-referrer"` + 平台脚本能力降级提示），绝不可直接注入宿主应用 DOM。

---

## §2 禁止照搬 DOCX 的 6 条红线（Anti-Patterns）

开发独立 HTML 编辑时，以下 DOCX 模式**严禁直接套用**：

1. **禁止走 Rust DOC 二进制管线或强制创建 `*.draft.html` 副本**：`REQ-ED-008` 明确规定 `.html` 走 WS 文本路径直接编辑与保存，不走 OOXML 打包流程。
2. **禁止把整份 HTML 喂给 TipTap 后用 `editor.getHTML()` 覆盖写盘**：一旦整篇重序列化，用户的 `<!DOCTYPE>`、`<head>`、`<style>`、`<script>`、缩进排版、自定义 `data-*`/class 属性与交互组件会瞬间被清洗破坏。**必须**坚持 `htmlSourceCodec.ts` 的 `parse5` AST 字节偏移外科补丁路线！
3. **禁止对 HTML 强行套用 A4 纸张分页**：HTML 是流式/视口自适应网页文档，没有固定物理纸张分页概念（打印除外），禁止复用 DOCX 的 `documentLayout` 分页缝逻辑。
4. **禁止为了“能编辑”而破坏沙箱隔离或静默剥离 `<script>`**：活体交互块必须留在隔离预览（`HtmlFilePreviewNode` + `openHtmlPreview` 会话），并由 ProseMirror `filterTransaction` 守卫防止被误删、移动或篡改；无权运行脚本的平台显式提示“仅支持静态预览”。
5. **禁止假设所有 HTML 都能拆成可编辑正文**：对于 SPA 产物、整页 canvas、深度嵌套交互应用等无法定位静态正文边界的复杂页面，必须**诚实降级**为“原位隔离预览 + 视图→源码完整编辑”，绝不强行拆解导致页面崩溃。
6. **禁止用脆弱正则做源码替换**：HTML 允许省略闭合标签、存在注释/CDATA/脚本内尖括号；所有正文块与交互岛定位必须依赖 `parse5`（`sourceCodeLocationInfo: true`）的确定性字节偏移。

---

## §3 9 大不变式在独立 HTML 上的精确映射

| 总纲不变式 | 独立 HTML 专属落地方案 |
|---|---|
| **1. 原件安全** | 虽直读直写 WS 文本，但以 **外科字节补丁 + `ProtectedIsland` 事务守卫 + 复杂页自动降级源码模式** 构成等价安全边界；绝不污染未改动源码区域。 |
| **2. 原生真值** | 会话真值始终锚定**原始 HTML 源码字符串**（`projection.source`）+ `parse5` 定位映射；正文富文本视图只是对可定位静态块的结构化投影，保存时经 `patchHtmlSource` 回填到原源码。 |
| **3. 外科写回与受保护对象** | 仅替换实际发生文本/格式变化的正文块源码区间；`<head>`、`<style>`、`<script>`、未改动块、交互岛（`ProtectedIsland`）逐字符原样保留。 |
| **4. 稳定锚点** | 静态正文块支持可落盘的 `data-block-id` 稳定锚点（`REQ-ED-008`），锚定强度高于 Markdown；交互岛由 `islandIndex` + 投影 `token` 锁定顺序与完整性。 |
| **5. 共享内核、隔离运行** | 静态正文复用 `Editor` 主工具栏（选区加粗、插段等，符合 `REQ-ED-018`），活体交互块运行在独立预览会话（`openHtmlPreview` / `closeEmbeddedComponent`），切换或卸载时严格释放预览会话防泄漏。 |
| **6. 宿主/保存硬门禁** | 复用 `rich_doc` 宿主中的 `html_file` 独立分支与 `edSessionAdapter` 统一保存/`WS_SAVE_CONFLICT` 冲突检测/原子写；补齐源码级校验（避免补丁拼出破坏标签闭合或损坏 `<script>` 边界的畸形源码）。 |
| **7. 人机同源与能力清单** | 接入 `logical_state_preview` + 无头 `LogicalState`；明确区分代理对“静态正文块（按 `data-block-id`）”与“整份源码”的操作边界，沉淀 `html-file-agent-capabilities.json`，禁止代理通过正文工具误删交互岛。 |
| **8. 样式/主题还原** | 正文编辑区在安全前提下尽量尊重文档自身排版语义，避免把文档 `<style>` 泄漏到 Binder 主壳 UI；交互岛在独立 iframe 中完整执行文档原 `<style>` 与脚本。 |
| **9. 真样本量化收口** | 准备 5 类真样本（纯静态文章、正文+计数交互混排页、带内联 `<style>` 与自定义属性的页面、带 `data-binder-editable`/`data-binder-component` 显式标记页、无法拆解的复杂整页应用），在 Binder 编辑器与真实浏览器中核对往返保真与交互可用性。 |

---

## §4 当前仓库已有地基清单（可直接复用，勿重复造轮子）

在动手前，务必先读懂以下已存在的生产代码与设计文档：
- **需求与验证权威源**：
  - [A-ED-M-D-05_独立HTML编辑需求.md](A-ED-M-D-05_独立HTML编辑需求.md)（`REQ-ED-008`、`REQ-ED-018`）
  - [A-ED-X-V-02_编辑器多格式与预览真实构建验证.md](../A-ED-X-V-02_编辑器多格式与预览真实构建验证.md)
- **前端核心实现（已具备完整雏形）**：
  - [HtmlFileEditor.tsx](../../../../src/components/ed/HtmlFileEditor.tsx)（`HtmlFilePreviewNode`、`HtmlPreviewSettings`、沙箱 `iframe`、`filterTransaction` 受保护岛防删守卫）
  - [htmlSourceCodec.ts](../../../../src/components/ed/htmlSourceCodec.ts)（`parse5` 源码位置解析、`inspectHtmlSource`、`patchHtmlSource`、`<template data-binder-preview-prose>` 占位替换）
  - [Editor.tsx](../../../../src/components/ed/Editor.tsx) 中 `editFormat === "html_file"` 分支与源码视图切换
- **预览会话服务**：
  - `src/services/prvService.ts`（`openHtmlPreview` / `closeEmbeddedComponent`）

---

## §5 建议推进顺序与关键验收哨卡

1. **稳定锚点与外科补丁加固**：补齐 `data-block-id` 跨保存稳定落盘与回读；覆盖列表、引用、表格、内联格式（加粗/斜体/链接/代码）与插段/删段的外科源码补丁，确保未改区域字节 diff 为 0。
2. **正文 ↔ 源码双视图无缝同步**：核查富文本视图与源码视图切换时的脏态同步、撤销边界、重开保真，以及交互岛运行/停止/重载控制与预览会话释放（无资源泄漏）。
3. **复杂页安全降级与样式隔离**：验证多交互岛交错、`<script>`/`<style>` 内含特殊字符、整页 SPA 降级为源码模式等边界，确保安全沙箱不可逃逸。
4. **AgentEdit / Diff Edit 融合**：打通 `html_file` 无头 `LogicalState`、按 `data-block-id` 的精准 Diff 提案与拒绝回滚，确保代理修改静态正文时不触碰交互岛。
5. **真样本收口与诚实审计**：用 5 类真样本完成“编辑→保存→重开→浏览器独立打开”全链路验证，产出往返能力分级表与平台脚本支持边界说明。
6. **极简安全自包含导出与完整性/截断检测（2026-12-02 人类决策承接）**：
   - 坚持标准单文件 `.html`（不造 `.htmls` 后缀、不建云端托管分发页），聚焦本地编辑、离线存档、跨设备自用与演示；
   - 静态展示/存档导出模式支持资源内联 + 原生 `<meta http-equiv="Content-Security-Policy">`（默认禁脚本与静默外联）；
   - `<head>` 写入无侵入轻量完整性摘要（`sha256`，暂不引入重型 PKI 证书），Binder 打开 `.html` 时校验 `</html>` 闭合与完整性摘要，命中截断或外部篡改立即显式告警（防止 HTML 静默截断丢内容），并维持非信任/外部 HTML 的隔离沙箱红线；
   - 导出入口附场景分工提示（本地归档/跨设备演示 → HTML；对外邮件/客户审批 → DOCX / PDF）；预留未来纯前端离线验签页扩展口（零上传），当前阶段不开发。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-28 | v1.0 | 初版：基于总纲 `ED-X-R-12` 与当前仓库 `HtmlFileEditor`/`htmlSourceCodec` 地基，制定独立 HTML 编辑开发 Agent 专属简报。 |
| 2026-12-02 | v1.1 | §5 新增步骤 6：承接人类确认的独立 HTML 定位边界与极简安全/防截断落地规划（标准 `.html` + 自包含 CSP 导出 + 轻量 SHA-256 完整性与截断检测）。 |
