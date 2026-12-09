---
文档编号：ACCT-X-R-01
文档状态：A
负责模块：ACCT
文档职责：账号会话空规则工具分类
上游约束：ADU.md、A-ACCT-M-T-01_账号会话技术设计.md
直接承接：acctPortal 纯 URL 构造
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# ACCT triage

codes: UTIL-ACCT-CLOUD-AUTH-001
文件: src/services/acctPortal.ts
分类: VALID_EMPTY
原因: normalizePortalBaseUrl 为纯展示计算（文本/百分比/URL 构造，返回新值或只读输入），无订阅/账号业务策略所有权。
已采取动作: 保留纯工具标注；业务语义归调用方与 BR-ACCT-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-ACCT-CLOUD-AUTH-002
文件: src/services/acctPortal.ts
分类: VALID_EMPTY
原因: accountPortalBaseUrl 为纯展示计算（文本/百分比/URL 构造，返回新值或只读输入），无订阅/账号业务策略所有权。
已采取动作: 保留纯工具标注；业务语义归调用方与 BR-ACCT-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-ACCT-CLOUD-AUTH-003
文件: src/services/acctPortal.ts
分类: VALID_EMPTY
原因: accountPortalUrl 为纯展示计算（文本/百分比/URL 构造，返回新值或只读输入），无订阅/账号业务策略所有权。
已采取动作: 保留纯工具标注；业务语义归调用方与 BR-ACCT-STATE-001。
需要人类介入: 否
已解决: 否
