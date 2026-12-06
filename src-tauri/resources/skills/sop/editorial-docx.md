---
id: "sop/editorial-docx"
title: "DOCX 出版级审美与排版工艺"
dimension: "sop"
summary: "DOCX 商业汇报/方案精排、Design Tokens 与高级版式"
max_tokens: 900
recommended_tools: ["docx_op_catalog", "docx_inspect", "docx_edit"]
---
## DOCX 出版级排版与 Design Tokens 规范

1. **先锁定全篇 Design Tokens（同级严格一致）**：
   - 色彩 60-30-10：全篇最多 1 个主色（如深海蓝 `#0F4761` 或炭灰 `#1E293B`）+ 1 个极浅低饱和辅底色（`#F1F5F9` / `#EFF6FF`）+ 深灰正文（`#1F2937`）与辅助灰（`#64748B`）；禁用彩虹配色与高饱和荧光底色。
   - 字阶梯度：H1 18–22pt → H2 14–15pt → H3 12pt → 正文 10.5–11pt → 页眉/题注 8.5–9pt。
   - 留白与呼吸：标题段前距 > 段后距，正文行距 1.35–1.5；避免连续超过 3 段纯文字墙，交替使用 Callout、结构化清单、3–5 列表格或图表。

2. **题材原型速配**：
   - 商业汇报/战略方案：结论前置 Callout + 精炼数据表 + 细线页眉页码。
   - 产品 PRD/计划书：主色 + 极浅底纹、加粗引导词清单、对比与排期表。
   - 讲义/教材：题号分值对齐、知识点/例题轻量分层、预留作答区。

3. **DOCX-UDE 高频 6 算子速查（直接使用，无需反复查 `docx_op_catalog`）**：
   - 封面：`{ "op": "block.insert", "position": "prepend", "spec": { "nodeType": "coverPage", "title": "主标题", "subtitle": "副标题", "author": "部门", "date": "2026年10月", "accentColor": "#0F4761", "coverStyle": "accent", "breakAfter": true } }`（修改既有封面用 `object.update(targetId, attrs: { accentColor, title, subtitle })`）
   - 标题/正文/列表：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "heading", "level": 1, "content": "一、核心业绩概览" } }` / `nodeType: "paragraph" | "bulletList"`
   - 表格：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "table", "hasHeaderRow": true, "borderStyle": "grid", "rows": [["指标", "数值"], ["GMV", "1.82 亿元"]] } }`
   - 提示框：`{ "op": "block.insert", "position": "append", "spec": { "nodeType": "callout", "variant": "info", "title": "核心结论", "paragraphs": ["要点内容"] } }`
   - 页眉页脚：`{ "op": "headerFooter.set", "kind": "footer", "sectionIndex": 0, "slot": "default", "paragraphs": [{ "text": "第 {PAGE} 页 / 共 {NUMPAGES} 页", "align": "center", "color": "#64748B" }] }`；**含 `coverPage` 时默认开启首页不同**：必须同时将 `slot: "first"` 留空（`paragraphs: []`），正文页眉页脚走 `slot: "default"`，严禁封面页出现页眉或页码。
   - 分页与段距：`{ "op": "block.format", "blockId": "...", "style": { "pageBreakBefore": true, "lineHeight": 1.45, "marginTop": "12pt", "marginBottom": "6pt" } }`
   - 仅在用到图表/地图/公式/分节/批注等进阶域时，一次性传 `docx_op_catalog(domains=[...])` 查齐，单回合 ≤ 3 次。

4. **分批节奏、写后复检与字面真值红线**：
   - **分 2 批构建**：新建多节精排 DOCX 建议第 1 批提交封面 + 核心表 + 结论 Callout（≤ 6–8 ops），第 2 批补其余章节 + 行动计划 + 页眉页脚（≤ 6–8 ops），避免单次塞入 15+ 复杂 ops 拖长等待；阶段完成时顺手在工具批次中并发调用 `update_plan` 推进进度。
   - **严禁用空回车凑行距或分页**；标题配 `keepNext`、表格行配 `cantSplit`。
   - **自检闭环顺序**：严格按 **`docx_edit` → `ui_audit_layout`（客观字号/行高/留白/溢出与页数体检）→ 按需 `ui_capture_visual`** 执行；非视觉模型直接以 `ui_audit_layout` 为唯一版式验收依据，无需调用截图。
   - **回执核验与业务终态红线**：若 `hostDiagnostics[]` 非空、`highlights[].afterText` 缺失写入文案，或在自检后又执行了新的 `docx_edit`（收到 `visual_self_check_invalidated`），必须先修正并重走 `ui_audit_layout` 复检，严禁未经核验直接宣称已修复或验收通过；终态汇报面向业务读者——**严禁泄露内部块/对象 ID**（如 `b_x_*`、`b_tbl_*`、`b_0_*`），**严禁编造或前后矛盾的能力限制声明**（不得传图后又自称纯文本无法核验），页码文案与 `pageCount` 必须与实际写入和回执逐字一致。
