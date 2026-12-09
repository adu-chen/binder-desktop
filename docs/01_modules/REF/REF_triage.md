---
文档编号：REF-X-R-01
文档状态：A
负责模块：REF
文档职责：引用注入层空规则工具分类
上游约束：ADU.md、A-REF-M-T-01_引用技术设计.md
直接承接：referencePayload 纯构造/判定函数
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# REF triage

codes: UTIL-REF-REF-INJECT-001
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: isImageFileName 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-002
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: isImageFile 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-003
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: dataTransferHasAnyType 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-004
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: makeDocReference 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-005
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: makeMemoryReference 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-006
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: makeSelectionReference 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-007
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: makeReferenceToken 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-008
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: longTextMeta 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-009
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: referenceLabel 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-010
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: referenceKey 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-011
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: isLikelyUrl 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-012
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: fileNameFromFileUrl 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-013
文件: src/services/referencePayload.ts
分类: VALID_EMPTY
原因: referenceFromPlainTextPaste 为纯引用载荷构造/判定（返回新值或只读输入，不改参数），无引用业务策略所有权。
已采取动作: 保留纯工具标注；引用语义归调用方与 BR-REF-DATA-003/004。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-014
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: failureDiagnostic 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-015
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: diagnosticSummary 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-016
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: projectionFromDetail 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-017
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: proposalBatchFromProjection 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-018
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: summarizeStyleOp 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-019
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: parseTableOps 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-020
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: parseUdeBatchPayload 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-021
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: parseImageOps 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-022
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: summarizeImageOperation 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-023
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: toCurrentTurnProjection 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-024
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: toSession 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-025
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: normalizeEpochMs 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-026
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: serializeMessage 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-027
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: messageFromPersisted 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-028
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: turnFailureMessage 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-029
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: normalizeToolState 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-030
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: appendToolToMessage 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-031
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: projectTurns 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-032
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: collectTurnDiffRefs 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-033
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: diffStateFromStatus 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-034
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: hydratedDiffPatch 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-REF-REF-INJECT-035
文件: src/services/agTurnProjector.ts
分类: VALID_EMPTY
原因: unavailableDiff 为纯回合投影/解析/摘要（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；回合投影语义归调用方与 BR-AG-DATA-001。
需要人类介入: 否
已解决: 否
