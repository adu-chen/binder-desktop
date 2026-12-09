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
