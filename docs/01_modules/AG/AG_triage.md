---
文档编号：AG-X-R-01
文档状态：A
负责模块：AG
文档职责：AG 纯工具（rules: []）空规则代码块分类
上游约束：ADU.md、A-AG-M-T-01
直接承接：resolveAgentFloatSize 悬浮窗尺寸计算工具
使用边界：仅登记现存空规则代码块；新增符号须同步补记录
变更要求：符号或路径迁移须同步更新本表
---

# AG triage

codes: UTIL-AG-AG-TURN-001
文件: src/components/ag/AgentPanel.tsx
分类: VALID_EMPTY
原因: resolveAgentFloatSize 仅按编辑器可见宽度计算 4:3 悬浮窗逻辑尺寸，无业务策略所有权、无副作用、可独立测试。
已采取动作: 保留纯工具标注（UTIL）；窗口尺寸展示策略由悬浮窗调用方持有。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-002
文件: src/components/ag/AgentPanel.tsx
分类: VALID_EMPTY
原因: classifyAgentGateError 为纯错误文本分类（门禁/重认证文案归一），无代理业务策略所有权。
已采取动作: 保留纯工具标注；门禁裁决语义归 AG 回合规则与调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-003
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: humanizeToolName 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-004
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: humanizeToolParams 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-005
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: sanitizeToolDetail 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-006
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: summarizeToolGroup 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-007
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: splitFriendlyError 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-008
文件: src/components/ag/toolLabels.ts
分类: VALID_EMPTY
原因: parseSteerUserContent 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-009
文件: src/components/ag/taskRunView.ts
分类: VALID_EMPTY
原因: lastUserTurnId 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-010
文件: src/components/ag/taskRunView.ts
分类: VALID_EMPTY
原因: selectTaskRunForSession 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-011
文件: src/components/ag/taskRunView.ts
分类: VALID_EMPTY
原因: isWaitingAction 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-012
文件: src/components/ag/taskRunView.ts
分类: VALID_EMPTY
原因: currentActionLabel 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-013
文件: src/components/ag/MessageMath.tsx
分类: VALID_EMPTY
原因: splitDisplayMathSegments 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-014
文件: src/components/ag/MessageMath.tsx
分类: VALID_EMPTY
原因: renderInlineMathText 为纯文本/视图选择器（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理回合语义归调用方与 BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-015
文件: src/services/agContextCollector.ts
分类: VALID_EMPTY
原因: mergeLegacyBlockRefs 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-016
文件: src/services/agContextCollector.ts
分类: VALID_EMPTY
原因: delay 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-017
文件: src/services/agContextCollector.ts
分类: VALID_EMPTY
原因: bindingMatches 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-018
文件: src/services/agContextCollector.ts
分类: VALID_EMPTY
原因: validateSelectionFact 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-019
文件: src/store/agStore.ts
分类: VALID_EMPTY
原因: emptyComposerDraft 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-020
文件: src/store/agStore.ts
分类: VALID_EMPTY
原因: shallowEqual 为纯合并/比较/构造函数（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理上下文语义归调用方与 BR-AG-DATA-008 / BR-AG-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-021
文件: src/services/agService.ts
分类: VALID_EMPTY
原因: validateToolCallReceipt 为纯载荷校验（返回校验结果，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；工具回执语义归 BR-AG-STATE-002 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-022
文件: src/components/ag/AgentSessionContext.tsx
分类: VALID_EMPTY
原因: selectBoundSession 为纯选择器（state→session，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；会话绑定语义归 BR-AG-STATE-001 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-023
文件: src/components/ag/AgentSessionsPanel.tsx
分类: VALID_EMPTY
原因: formatSessionTime 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-024
文件: src/components/ag/ByokSetupCard.tsx
分类: VALID_EMPTY
原因: parseInteractiveCardResult 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-025
文件: src/components/ag/DeliverablesCard.tsx
分类: VALID_EMPTY
原因: parseDeliverablesResult 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-026
文件: src/components/ag/QuestionDecisionCard.tsx
分类: VALID_EMPTY
原因: parseQuestionPayload 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-027
文件: src/components/ag/SecretMask.tsx
分类: VALID_EMPTY
原因: scanSecretSpans 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否

codes: UTIL-AG-AG-TURN-028
文件: src/store/modelStore.ts
分类: VALID_EMPTY
原因: modelKey 为纯解析/格式化/扫描（返回新值或只读输入，不改参数），无代理业务策略所有权。
已采取动作: 保留纯工具标注；代理 UI 语义归调用方与 BR-AG-UI-001。
需要人类介入: 否
已解决: 否
