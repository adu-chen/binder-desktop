---
文档编号：DOC-X-R-03
文档状态：A
负责模块：DOC
文档职责：原生引擎空规则工具分类
上游约束：ADU.md、A-DOC-M-T-01
直接承接：native_docx XML 工具标注
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# DOC triage

codes: UTIL-DOC-DOC-CONVERT-001
文件: src-tauri/src/doc/native_docx/xml.rs
分类: VALID_EMPTY
原因: escape_xml_text 仅执行字符转义或 XML 切片/属性提取，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-002
文件: src-tauri/src/doc/native_docx/xml.rs
分类: VALID_EMPTY
原因: escape_html_text 仅执行字符转义或 XML 切片/属性提取，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-003
文件: src-tauri/src/doc/native_docx/xml.rs
分类: VALID_EMPTY
原因: xml_attr 仅执行字符转义或 XML 切片/属性提取，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-004
文件: src-tauri/src/doc/native_docx/xml.rs
分类: VALID_EMPTY
原因: direct_child_elements 仅执行字符转义或 XML 切片/属性提取，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-207
文件: src-tauri/src/doc/native_docx/archive.rs
分类: VALID_EMPTY
原因: write_package 只序列化已准备好的 ZIP 条目，不决定文档内容与部件引用。
已采取动作: 登记内存 ZIP 序列化工具，写回规则归部件准备与保存编排。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-334
文件: src-tauri/src/doc/xlsx_styles.rs
分类: RULE_MISSING
原因: parse_theme_palette 解析 xl/theme/theme1.xml 的 12 槽调色板（srgbClr 优先、sysClr@lastClr 兜底），属 OOXML 格式契约；BR-DOC-DATA-004 原文只约束「范围读取保留原始坐标/类型/公式/缓存来源」与「写回以原包为基线、校验受影响部件语义」，未声明主题/样式解析，无专门规则可挂，故不硬挂该规则。
已采取动作: 解除 BR-DOC-DATA-004 绑定，改为无规则 UTIL 块并登记规则缺口（rule_gap）；主题解析作为范围读取/样式回写的支撑工具，行为契约待人类裁决是否新增规则或扩展 BR-DOC-DATA-004 的声明范围。
需要人类介入: 是
已解决: 否

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-10 | v1.0 | 登记原生引擎 XML 辅助工具分类 |
| 2026-11-12 | v1.1 | 登记内存 ZIP 序列化工具分类 |
| 2026-12-07 | v1.2 | 登记 UTIL-DOC-DOC-CONVERT-334（parse_theme_palette）为 RULE_MISSING 规则缺口：主题解析不属 BR-DOC-DATA-004 明文约束面，解除硬挂。 |

codes: UTIL-DOC-DOC-CONVERT-335
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: nameOf 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-336
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: childrenOf 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-337
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: attrsOf 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-338
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: textOf 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-339
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: findChild 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-340
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: findChildren 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-341
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: childrenThroughSdt 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-342
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: boolProp 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-343
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: underlineProp 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-344
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: serializeXNode 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-345
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: escapeXmlText 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-346
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: escapeXmlAttr 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-347
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: textHasComplexScript 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-348
文件: src/docxEngine/xml-utils.ts
分类: VALID_EMPTY
原因: splitXmlChildren 仅执行 preserveOrder XML 节点的读取/序列化/转义，无文档业务策略所有权。
已采取动作: 保留纯工具标注；文档行为规则归编解码调用方。
需要人类介入: 否
已解决: 否
