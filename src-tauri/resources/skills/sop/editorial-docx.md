---
id: "sop/editorial-docx"
title: "DOCX 出版级审美与排版工艺"
dimension: "sop"
summary: "DOCX 商业汇报/方案精排、Design Tokens 与高级版式"
max_tokens: 1450
recommended_tools: ["docx_op_catalog", "docx_inspect", "docx_edit"]
---
## DOCX 出版级排版与 Design Tokens 规范

1. **先锁定全篇 Design Tokens（同级严格一致）**：
   - 色彩 60-30-10：最多 1 主色（如 `#0F4761` / `#1E293B`）+ 1 浅辅底色（`#F1F5F9` / `#EFF6FF`）+ 深灰正文（`#1F2937`）与辅灰（`#64748B`）；禁用彩虹配色与高饱和荧光底色。
   - 字阶：H1 18–22pt → H2 14–15pt → H3 12pt → 正文 10.5–11pt → 页眉/题注 8.5–9pt。
   - 留白：标题段前距 > 段后距，正文行距 1.35–1.5；避免连续超过 3 段纯文字墙，交替用 Callout、清单、3–5 列表格或图表。

2. **题材原型速配**：
   - 商业汇报/方案：结论前置 Callout + 数据表 + 细线页眉页码；PRD/计划书：主色 + 浅底纹 + 加粗引导词清单 + 排期表；讲义/教材：题号分值对齐 + 例题分层 + 作答区。

3. **DOCX-UDE 高频 6 算子速查（直接使用，无需反复查 `docx_op_catalog`）**：
   - **样式显式写入红线**：**插入 `heading`/`paragraph`/`table` 不会自动套用第 1 节 Design Tokens，必须在 `block.insert` 或 `table.set_cell`/`span.format` 中显式写入**（一步成稿，零额外返工轮次）。
   - 封面：`{ "op": "block.insert", "position": "prepend", "spec": { "nodeType": "coverPage", "title": "主标题", "subtitle": "副标题", "author": "部门", "date": "2026年10月", "accentColor": "#0F4761", "coverStyle": "accent", "breakAfter": true } }`（改既有封面用 `object.update(targetId, attrs: { accentColor, title, subtitle })`）
   - 标题（H1 一步带色/字号/防孤行；H2/H3 按第 1 节字阶类推）：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "heading", "level": 1, "content": [{ "text": "一、核心业绩概览", "format": { "color": "#0F4761", "fontSizePt": 20, "bold": true } }], "style": { "keepNext": true, "marginTop": "14pt", "marginBottom": "6pt" } } }`
   - 正文（一步带深灰/字号/行距；列表用 `nodeType: "bulletList"`）：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "paragraph", "content": [{ "text": "核心正文内容", "format": { "color": "#1F2937", "fontSizePt": 11 } }], "style": { "lineHeight": 1.45, "marginBottom": "6pt" } } }`
   - 商务表头精排表格：
     - 建表：`rows[0]` 用白字加粗 `InlineRunSpec[]` + `hasHeaderRow: true`（自动设置 `repeatHeader: true`）+ `borderStyle: "horizontal"`：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "table", "hasHeaderRow": true, "borderStyle": "horizontal", "rows": [[[{ "text": "指标", "format": { "color": "#FFFFFF", "bold": true } }], [{ "text": "数值", "format": { "color": "#FFFFFF", "bold": true } }]], ["GMV", "1.82 亿元"]] } }`
     - 表头底纹：在第 2 批用 `{ "op": "table.set_cell", "tableId": "...", "row": 0, "col": 0, "cellStyle": { "backgroundColor": "#0F4761", "ooxmlVAlign": "center" } }` 逐列补表头底纹（可选偶数数据行 `#F8FAFC` 斑马纹）。
   - 提示框：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "callout", "variant": "info", "title": "核心结论", "paragraphs": ["要点内容"] } }`
   - 页眉页脚：`{ "op": "headerFooter.set", "kind": "footer", "sectionIndex": 0, "slot": "default", "paragraphs": [{ "text": "第 {PAGE} 页 / 共 {NUMPAGES} 页", "align": "center", "color": "#64748B" }] }`；**含 `coverPage` 默认首页不同**：`slot: "first"` 留空（`paragraphs: []`），正文走 `slot: "default"`，严禁封面出现页眉/页码。
   - 分页与段距：`{ "op": "block.format", "blockId": "...", "style": { "pageBreakBefore": true, "lineHeight": 1.45, "marginTop": "12pt", "marginBottom": "6pt" } }`
   - **块替换类型与读取红线**：`block.replace` 仅限 `paragraph` / `heading` / `codeBlock` 等纯文本块；更新或重建 `columnChart`、`coverPage`、`table` 等非文本对象块必须用 `object.update` 或 `block.delete + block.insert`，**禁止对对象块调 `block.replace` 连续撞 `UDE_BLOCK_NOT_TEXTBLOCK`**；**严禁对 `.docx` 二进制文档调用 `read_doc`**，统一使用 `docx_inspect`（`query_spans` 合法过滤字段为 `{ quote?, regex?, flags?, captureGroup?, blockIds?, includeSideDomains?, limit? }`，至少传 `quote` 或 `regex`）。
   - 仅用到图表/地图/公式/分节/批注等进阶域时，一次性传 `docx_op_catalog(domains=[...])` 查齐，单回合 ≤ 3 次。

4. **建档方式、分批节奏、复检与终态事实红线**：
   - **空建直排**：新建空白文档（`.txt/.md/.html/.docx`）或复杂排版 `.docx` 报告时，直接调 `plan_workspace_operation(createEmpty: true)` 确认建档，确认后直调 `docx_edit` 一次性写入封面/Callout/表格/页眉页脚，不再先编假 HTML 骨架再删除；短 `.md/.txt/.html` 一步成稿继续用 `initialContent`。
   - **分 2 批构建与计划收口**：第 1 批写封面 + 核心表 + Callout（≤ 6–8 ops），第 2 批补其余章节 + 表头 `table.set_cell` 底纹 + 行动计划 + 页眉页脚（≤ 6–8 ops）；阶段完成并发调 `update_plan`（与业务工具同批，**勿单轮空跑 `update_plan`**）；若末步为“版式体检与交付”，在 `ui_audit_layout` 通过后置 `done`（可与末次工具并发或收口更新），避免停在 `3/4` 且勿空转。
   - **严禁用空回车凑行距/分页**；标题配 `keepNext`、表格行配 `cantSplit`。
   - **自检闭环**：常规编辑按 **`docx_edit` → `ui_audit_layout` → 按需 `ui_capture_visual`** 执行；**当用户显式要求“视觉体检/看渲染效果”且当前会话 `vision=true` 时，在 `ui_audit_layout` 后必须至少调用 1 次 `ui_capture_visual` 抽检关键页（封面/表格页）再下视觉结论**；**增量编辑插入图表/表格或修改封面版式后，同样在受控预览态直接调用 `ui_audit_layout` 完成自检，严禁回复“你确认后我再跑版式体检”**；纯文本模型（`vision=false`）仅以 `ui_audit_layout` 为唯一依据，勿调截图。
   - **回执与终态事实红线**：若 `hostDiagnostics[]` 非空、`highlights[].afterText` 缺失，或自检后又执行新 `docx_edit`（`visual_self_check_invalidated`），须修正并重跑 `ui_audit_layout`；**严禁把规范中的目标色号/字阶/表头样式当成已落实结果写入终态汇报**——终态凡提及具体色号、字号、表头底纹，必须与本回合实际执行成功的 `docx_edit` 算子及 `ui_audit_layout.computedStylesSample[]` 真实渲染值一致，未实际施加的样式必须如实省略或先补写后再复检；终态面向业务读者，**禁漏 `b_x_*`/`b_tbl_*` 等内部 ID**，禁编造或矛盾的能力声明，页码与 `pageCount` 逐字对齐回执。
