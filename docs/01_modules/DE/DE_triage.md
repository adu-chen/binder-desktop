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

codes: UTIL-DE-DE-DIFF-003
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: summarizeDiffTextForAgent 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-004
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: summarizeDiffPairForAgent 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-005
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: projectSupersededDiffLinks 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-006
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: collectCreatedBlockIdsForAwareness 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-007
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: collectAffectedTargetsForAwareness 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-008
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: projectAgentDiffAwareness 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-009
文件: src/diffCore/awareness.ts
分类: VALID_EMPTY
原因: buildPendingDiffTargetIndex 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-010
文件: src/store/deStore.ts
分类: VALID_EMPTY
原因: mapRustDiffState 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-011
文件: src/store/deStore.ts
分类: VALID_EMPTY
原因: mapWsApplyState 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-012
文件: src/store/deStore.ts
分类: VALID_EMPTY
原因: parseSupersededByDiffId 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-013
文件: src/store/deStore.ts
分类: VALID_EMPTY
原因: canRetryDiffError 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-014
文件: src/store/deStore.ts
分类: VALID_EMPTY
原因: toGreenReview 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-015
文件: src/diffCore/types.ts
分类: VALID_EMPTY
原因: collectRichBlockAnchorIds 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-016
文件: src/diffCore/types.ts
分类: VALID_EMPTY
原因: deriveDiffAnchor 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-017
文件: src/diffCore/types.ts
分类: VALID_EMPTY
原因: hasLocatableAnchor 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-018
文件: src/diffCore/udeSummary.ts
分类: VALID_EMPTY
原因: summarizeUdeBatch 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-019
文件: src/components/de/DiffCard.tsx
分类: VALID_EMPTY
原因: readableDiffContent 为纯映射/投影/摘要（返回新值或只读输入，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；差异语义归调用方与 BR-DE-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DE-DE-DIFF-020
文件: src/diffCore/navigator.ts
分类: VALID_EMPTY
原因: needsDocumentSwitchForLocate 为纯判定（diff+活动文档→布尔，不改参数），无差异业务策略所有权。
已采取动作: 保留纯工具标注；定位语义归 BR-DE-DATA-004 的行为块。
需要人类介入: 否
已解决: 否
