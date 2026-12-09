---
文档编号：DE-X-R-01
文档状态：A
负责模块：DE
文档职责：DiffEdit 空规则工具分类
上游约束：ADU.md、A-DE-M-T-01_DiffEdit技术设计.md
直接承接：diffCore 纯函数
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# DE triage

codes: UTIL-DE-DE-DIFF-001
文件: src/diffCore/coordinator.ts
分类: VALID_EMPTY
原因: extractDiffTargetBlockIds 为纯函数（从 DiffView 提取目标 blockId 列表），无裁决策略所有权。
已采取动作: 保留纯工具标注；目标块语义归 BR-DE-DATA-001/002 的调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-002
文件: src/diffCore/coordinator.ts
分类: VALID_EMPTY
原因: computeDiffOverlapDescriptor 为纯函数（从 DiffView 计算重叠描述），无裁决策略所有权。
已采取动作: 保留纯工具标注；重叠语义归 BR-DE-DATA-003 的调用方。
需要人类介入: 否
已解决: 否
