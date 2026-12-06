---
id: "sop/editorial-docx"
title: "DOCX 出版级审美与排版工艺"
dimension: "sop"
summary: "DOCX 商业汇报/方案精排、Design Tokens 与高级版式"
max_tokens: 600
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

3. **DOCX-UDE 排版红线**：
   - 严禁用连续空回车凑行距或分页；一律用 `pageBreakBefore` 与段前后距。
   - 标题配 `keepNext` 防页尾孤行，表格行配 `cantSplit` 防跨页撕裂，长表开重复表头。
   - 不确定算子参数时先调 `docx_op_catalog(query=...|domain=...)`；地理地图优先走 `visual.render_map`，流程图/函数/乐谱走 `mermaid`/`functionPlot`/`abc`，配图走 `asset.generate_image`。
   - 关注 `docx_edit` 回执的 `hostDiagnostics[]`，若检出 `error` 立即在下一批修正。
