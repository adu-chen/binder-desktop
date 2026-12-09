---
文档编号：WS-X-R-01
---

# WS triage

codes: UTIL-WS-WS-FS-001
文件: src/components/ws/FileTree.tsx
分类: VALID_EMPTY
原因: computePendingFileCounts 为纯树模型构造/计数（返回新值或只读输入，不改参数），无工作区业务策略所有权。
已采取动作: 保留纯工具标注；文件树语义归调用方与 BR-WS-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-WS-WS-FS-002
文件: src/components/ws/FileTree.tsx
分类: VALID_EMPTY
原因: buildTree 为纯树模型构造/计数（返回新值或只读输入，不改参数），无工作区业务策略所有权。
已采取动作: 保留纯工具标注；文件树语义归调用方与 BR-WS-DATA-001。
需要人类介入: 否
已解决: 否
