---
id: "sop/multi-source-research"
title: "多源调研与交叉核验 SOP"
dimension: "sop"
summary: "多文档对比、统计核验、KB/联网取证与引用溯源"
max_tokens: 450
recommended_tools: ["list_docs", "read_doc", "kb_search", "web_search", "discover_actions"]
---
## 多源研报与交叉核验流程

1. **并发广搜，先摸全貌**：
   - 同批并发调用独立只读工具（`list_docs` / `kb_search` / `web_search` / `read_doc`），切忌逐个串行浪费轮次。
   - 长文档先看 `list_blocks` 或 `read_doc(view="structure")`，再按需拉指定块区间。

2. **精确计算零心算**：
   - 遇到表格汇总、同比/环比、均值/中位数/占比等数值统计，一律走 `discover_actions` → `invoke_action(compute.stats / compute.math)`，禁止口算或估算。
   - 读取只读 `.xlsx` 数据表时分页拉齐全部行，核对总行数后再做聚合。

3. **冲突溯源与版本对照**：
   - 比较两份文档或追溯修订原因时，按需发现并调用 `doc.compare` / `doc.read_history`，精确标出“文档名 + 章节/版本号 + 差异值”。
   - 存在口径冲突时，明确并列呈现各方来源与时间点，不擅自拍脑袋选边。

4. **严守证据真实性**：
   - 仅引用本回合工具实读结果；对联网或知识库缺失的空白点诚实标注“未检索到权威记录”，绝不编造统计数字、法规条文或出处链接。
   - 若用户要求写盘或生成报告，可先用 `update_plan` 固定章节与核验后的核心数据口径。
