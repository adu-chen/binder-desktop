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

codes: UTIL-DOC-DOC-CONVERT-349
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: staysVanished 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-350
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: hasLayoutRunContent 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-351
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: crossParaCommentMarkers 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-352
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: bookmarkNamesOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-353
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: rawPPrOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-354
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: isThinRule 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-355
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: ruleDisplayOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-356
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: isInvisibleEmptyShape 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-357
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: isInvisibleVmlPict 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-358
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: stripTextboxes 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-359
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: hostPageBreak 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-360
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: txbxHasStructuredContent 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-361
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: collectNodes 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-362
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: collectTopNodes 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-363
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: autoSpaceOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-364
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: tabStopsOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-365
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: ptabDisplayStops 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-366
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: convertibleHyperlink 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-367
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: onlyOleFields 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-368
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: onlyXeFields 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-369
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: checkboxStateOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-370
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: indentTwipsOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-371
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: charIndentsOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-372
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergeCharIndents 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-373
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: activeCharIndents 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-374
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: resolveCharIndents 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-375
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: emptyParaSizeHalfPoints 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-376
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: emptyParaMarkFont 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-377
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: splitImageRun 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-378
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: rubyFragmentsOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-379
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: rubyPartText 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-380
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: themeLangEaSlotFont 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-381
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: themedRFonts 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-382
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: partXmlSpacePreserve 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-383
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergeRuns 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-384
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: shdDisplayFill 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-385
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: tableLookOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-386
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: paraBorderSidesOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-387
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: paraBordersOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-388
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergeStyleBorders 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-389
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergedBorderLinesOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-390
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergedBorderLinesOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-391
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: mergedBorderLinesOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-392
文件: src/docxEngine/parse-props.ts
分类: VALID_EMPTY
原因: cellMarginsOf 为纯 XML→值 读取/合并函数，无文档业务策略所有权（文件头声明为 pure readers）。
已采取动作: 保留纯工具标注；段落/运行/表格属性语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-401
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: stripHash 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-400
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: lineTwipsOf 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-399
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: colorFrom 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-398
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: autoColorOf 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-397
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: onOffOf 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-396
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: plainText 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-395
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: mathTokens 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-394
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: decodeNumericCharRefs 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-393
文件: src/docxEngine/parse-xml-text.ts
分类: VALID_EMPTY
原因: decodeEntities 为纯文本/属性解析函数（OOXML 字符引用、属性值、纯文本抽取），无文档业务策略所有权。
已采取动作: 保留纯工具标注；文本语义归编解码调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-408
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: extractParaBlockIdFromXml 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-407
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: computeImageAnchorFingerprint 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-406
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: ensureParaIdOnParagraphXml 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-405
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: computeBlockAnchorFingerprint 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-404
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: buildBinderAnchorsXml 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-403
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: parseBinderAnchorsXml 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-402
文件: src/docxEngine/blockAnchors.ts
分类: VALID_EMPTY
原因: createAnchorResolver 为纯锚点解析/指纹/XML 构造函数，无文档业务策略所有权（blockId 稳定性规则归 BR-ED-DATA-001 的 EFFECT 块）。
已采取动作: 保留纯工具标注；锚点语义归调用方与 BR-ED-DATA-001/004。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-416
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: parseChartPartXml 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-415
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: shadeHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-414
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: tintHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-413
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: lumHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-412
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: buildChartPartXml 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-411
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: patchChartPartXml 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-410
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: buildChartWorkbookXlsxBase64 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-409
文件: src/docxEngine/chart.ts
分类: VALID_EMPTY
原因: patchChartWorkbookXlsxBase64 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-424
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: lineBoxOf 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-423
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: colorNodeHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-422
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: topLevelDrawings 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-421
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: drawingAnchorMeta 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-420
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: resolveAnchorPagePos 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-419
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: gradFillApproxHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-418
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: w14TextFillHex 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-417
文件: src/docxEngine/parse-drawing-geometry.ts
分类: VALID_EMPTY
原因: composeGroupCtm 为纯图表/绘图 XML 解析、颜色换算或 XML 构造，无文档业务策略所有权。
已采取动作: 保留纯工具标注；图表/绘图形状语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-430
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: customEnumItems 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-429
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: formatNumber 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-428
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: bulletMarkerScale 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-427
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: computeListMarkerInfos 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-426
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: computeListMarkers 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-425
文件: src/docxEngine/list-markers.ts
分类: VALID_EMPTY
原因: markerTabAdvance 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-436
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: ommlFragmentsOf 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-435
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: mathTokensOf 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-434
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: ommlToMathML 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-433
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: ommlToLatex 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-432
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: latexToOmml 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-431
文件: src/docxEngine/math.ts
分类: VALID_EMPTY
原因: mathParagraphXml 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-442
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlColorHex 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-441
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlGroupScale 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-440
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlCoordPx 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-439
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlPathToNormD 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-438
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlShapeDimPx 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-437
文件: src/docxEngine/parse-vml.ts
分类: VALID_EMPTY
原因: vmlWordArtBox 为纯列表编号/数学公式/VML 解析与换算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-449
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: normalizeOoxmlHex 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-448
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: resolveDirectParaBorderSide 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-447
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: resolveEffectiveParaBorderSide 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-446
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: formatParaBorderCss 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-445
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: resolveEffectiveParaShading 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-444
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: resolveTableDisplayWidthCss 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-443
文件: src/docxEngine/styleCascadeResolver.ts
分类: VALID_EMPTY
原因: resolveStyleDisplayCssDecls 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-456
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: resolveMainDocumentPath 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-455
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseRels 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-454
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseComments 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-453
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseProtection 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-452
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseWriteProtection 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-451
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseRemovePersonalInfo 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-450
文件: src/docxEngine/parse-package.ts
分类: VALID_EMPTY
原因: parseNumbering 为纯样式解析/CSS 投影或包内只读条目解析，无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式优先级与包结构语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-464
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: sectionSettingsFromXml 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-463
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: readSectionSettings 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-462
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: xmlFlagOn 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-461
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: applyPageNumType 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-460
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: readSections 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-459
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: applySectionSettings 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-458
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: applySectionStartType 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-457
文件: src/docxEngine/section.ts
分类: VALID_EMPTY
原因: readPageColor 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-470
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: findSourcesPart 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-469
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: parseSourcesXml 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-468
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: buildSourcesXml 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-467
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: buildSourcesItemPropsXml 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-466
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: citationText 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-465
文件: src/docxEngine/sources.ts
分类: VALID_EMPTY
原因: bibliographyLine 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-476
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: readThemeFonts 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-475
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: applyThemeFonts 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-474
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: readThemeColors 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-473
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: resolveThemeColor 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-472
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: applyThemeColors 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-471
文件: src/docxEngine/theme.ts
分类: VALID_EMPTY
原因: buildThemeXml 为纯 XML 读写/主题与分节设置转换（apply* 均返回新字符串，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分节与主题语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-480
文件: src/docxEngine/font-table.ts
分类: VALID_EMPTY
原因: parseFontTable 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-479
文件: src/docxEngine/font-table.ts
分类: VALID_EMPTY
原因: isSfnt 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-478
文件: src/docxEngine/font-table.ts
分类: VALID_EMPTY
原因: deobfuscateOdttf 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-477
文件: src/docxEngine/font-table.ts
分类: VALID_EMPTY
原因: readEmbeddedFonts 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-484
文件: src/docxEngine/symbol-fonts.ts
分类: VALID_EMPTY
原因: isSymbolFont 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-483
文件: src/docxEngine/symbol-fonts.ts
分类: VALID_EMPTY
原因: decodeSymbolChar 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-482
文件: src/docxEngine/symbol-fonts.ts
分类: VALID_EMPTY
原因: toSymbolPua 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-481
文件: src/docxEngine/symbol-fonts.ts
分类: VALID_EMPTY
原因: decodeSymbolText 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-488
文件: src/docxEngine/parse-sdt.ts
分类: VALID_EMPTY
原因: parseSdtBlock 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-487
文件: src/docxEngine/parse-sdt.ts
分类: VALID_EMPTY
原因: sdtMeta 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-486
文件: src/docxEngine/parse-sdt.ts
分类: VALID_EMPTY
原因: splitSdtParts 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-485
文件: src/docxEngine/parse-sdt.ts
分类: VALID_EMPTY
原因: sdtTableXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-491
文件: src/docxEngine/parse-fields.ts
分类: VALID_EMPTY
原因: tocLevelOf 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-490
文件: src/docxEngine/parse-fields.ts
分类: VALID_EMPTY
原因: fieldDisplayOf 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-489
文件: src/docxEngine/parse-fields.ts
分类: VALID_EMPTY
原因: fieldLabel 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-495
文件: src/docxEngine/watermark.ts
分类: VALID_EMPTY
原因: readWatermarkText 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-494
文件: src/docxEngine/watermark.ts
分类: VALID_EMPTY
原因: readWatermarkStyle 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-493
文件: src/docxEngine/watermark.ts
分类: VALID_EMPTY
原因: watermarkParagraphXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-492
文件: src/docxEngine/watermark.ts
分类: VALID_EMPTY
原因: patchWatermarkInHeaderXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-499
文件: src/docxEngine/ink.ts
分类: VALID_EMPTY
原因: anchoredInkRunXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-498
文件: src/docxEngine/ink.ts
分类: VALID_EMPTY
原因: stripInkRuns 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-497
文件: src/docxEngine/ink.ts
分类: VALID_EMPTY
原因: findInkRuns 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-496
文件: src/docxEngine/ink.ts
分类: VALID_EMPTY
原因: injectInkRunsIntoParagraph 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-503
文件: src/docxEngine/notesPatch.ts
分类: VALID_EMPTY
原因: buildEmptyNotesXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-502
文件: src/docxEngine/notesPatch.ts
分类: VALID_EMPTY
原因: deleteNoteInXml 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-501
文件: src/docxEngine/notesPatch.ts
分类: VALID_EMPTY
原因: ensureContentTypeOverride 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-500
文件: src/docxEngine/notesPatch.ts
分类: VALID_EMPTY
原因: ensureRelationship 为纯字节/XML/字体解析或字符串构造（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-506
文件: src/docxEngine/headerFooterPatch.ts
分类: VALID_EMPTY
原因: parseHeaderFooterTextToSpecs 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-505
文件: src/docxEngine/headerFooterPatch.ts
分类: VALID_EMPTY
原因: patchHeaderFooterXmlFromRichParagraphs 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-504
文件: src/docxEngine/headerFooterPatch.ts
分类: VALID_EMPTY
原因: composeHeaderFooterParagraphsWithPageNumberRule 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-508
文件: src/docxEngine/commentsPatch.ts
分类: VALID_EMPTY
原因: assignOoxmlCommentIds 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-507
文件: src/docxEngine/commentsPatch.ts
分类: VALID_EMPTY
原因: ensureCommentsPackageEntries 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-510
文件: src/docxEngine/docxToPmJson.ts
分类: VALID_EMPTY
原因: computeColumnChartFingerprint 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-509
文件: src/docxEngine/docxToPmJson.ts
分类: VALID_EMPTY
原因: computeBlockNodeFingerprint 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-512
文件: src/docxEngine/metafile.ts
分类: VALID_EMPTY
原因: isMetafileMime 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-511
文件: src/docxEngine/metafile.ts
分类: VALID_EMPTY
原因: metafileToDataUrl 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-514
文件: src/docxEngine/notes.ts
分类: VALID_EMPTY
原因: parseNotesXml 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-513
文件: src/docxEngine/notes.ts
分类: VALID_EMPTY
原因: nextNoteId 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-516
文件: src/docxEngine/ooxml-normalize.ts
分类: VALID_EMPTY
原因: needsOoxmlNormalization 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-515
文件: src/docxEngine/ooxml-normalize.ts
分类: VALID_EMPTY
原因: normalizeOoxmlXml 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-518
文件: src/docxEngine/parse-styles.ts
分类: VALID_EMPTY
原因: parseStyles 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-517
文件: src/docxEngine/parse-styles.ts
分类: VALID_EMPTY
原因: styleRunFormat 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-520
文件: src/docxEngine/styleRegistry.ts
分类: VALID_EMPTY
原因: patchStylesXml 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-519
文件: src/docxEngine/styleRegistry.ts
分类: VALID_EMPTY
原因: buildDocxStylesCss 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-522
文件: src/docxEngine/tiff.ts
分类: VALID_EMPTY
原因: isTiffMime 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-521
文件: src/docxEngine/tiff.ts
分类: VALID_EMPTY
原因: tiffToDataUrl 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-524
文件: src/docxEngine/zip-load.ts
分类: VALID_EMPTY
原因: assertZipWithinLimits 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-523
文件: src/docxEngine/zip-load.ts
分类: VALID_EMPTY
原因: loadDocxZip 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-525
文件: src/docxEngine/pmToDocxPatch.ts
分类: VALID_EMPTY
原因: normalizeSectPrChildOrder 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-526
文件: src/docxEngine/scan.ts
分类: VALID_EMPTY
原因: scanBody 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-528
文件: src/docxEngine/parse-block-passes.ts
分类: VALID_EMPTY
原因: blockRunGroups 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-527
文件: src/docxEngine/parse-block-passes.ts
分类: VALID_EMPTY
原因: floatTableColumnSpan 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-529
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isDocxEditable 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-530
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isNativeDocxPreview 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-531
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isPptxEditable 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-532
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isNativePptxPreview 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-533
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isXlsxEditable 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-534
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: isNativeXlsxPreview 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-EDIT-535
文件: src/services/docServicePptx.ts
分类: VALID_EMPTY
原因: isEditablePptxPath 为纯路径判定（返回布尔，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；转换/会话语义归调用方与 BR-DOC-STATE-001。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-536
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: projectMediaDisplaySrc 为纯媒体路径/HTML 还原（返回新字符串，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；媒体导入语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-537
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: restoreMediaSrc 为纯媒体路径/HTML 还原（返回新字符串，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；媒体导入语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-DOC-DOC-CONVERT-538
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: prepareDocxSnapshotHtml 为纯媒体路径/HTML 还原（返回新字符串，不改参数、无 I/O），无文档业务策略所有权。
已采取动作: 保留纯工具标注；媒体导入语义归调用方。
需要人类介入: 否
已解决: 否
