---
文档编号：PRV-X-R-01
文档状态：A
负责模块：PRV
文档职责：预览层空规则工具分类
上游约束：ADU.md、A-PRV-M-T-01_预览技术设计.md
直接承接：pptx-parser 纯解析函数
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# PRV triage

codes: UTIL-PRV-PRV-VIEW-001
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: parsePlaceholderMap 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-002
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: parseDefRPrStyle 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-003
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: parseLstStyleLevels 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-004
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: parseDefaultTextStyle 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-005
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: parseMasterTextStyles 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-006
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderInsets 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-007
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderAnchor 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-008
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderAnchorCtr 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-009
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: placeholderStyleChain 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-010
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: mergeTextStyleChain 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-011
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderFillSpPr 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-012
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderTransform 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-013
文件: src/components/prv/pptx-parser/placeholder.ts
分类: VALID_EMPTY
原因: resolvePlaceholderPresetGeom 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-014
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: parseTheme 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-015
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: themeWithOverride 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-016
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: eaScriptOfLang 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-017
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: resolveFontRef 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-018
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: resolveSchemeColor 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-019
文件: src/components/prv/pptx-parser/theme.ts
分类: VALID_EMPTY
原因: parseClrMap 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-020
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: asXmlNode 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-021
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: xmlArray 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-022
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: escapeXmlText 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-023
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: escapeXmlAttr 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-024
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: creationIdExtXml 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-025
文件: src/components/prv/pptx-parser/xml-utils.ts
分类: VALID_EMPTY
原因: creationIdXml 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-026
文件: src/components/prv/pptx-parser/color.ts
分类: VALID_EMPTY
原因: resolveColorNode 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-027
文件: src/components/prv/pptx-parser/color.ts
分类: VALID_EMPTY
原因: applyColorMods 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-028
文件: src/components/prv/pptx-parser/color.ts
分类: VALID_EMPTY
原因: hexToRgb 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-029
文件: src/components/prv/pptx-parser/color.ts
分类: VALID_EMPTY
原因: scaleLuminance 为纯 XML 解析/主题解析/颜色换算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/003。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-030
文件: src/components/prv/pptx-parser/notes.ts
分类: VALID_EMPTY
原因: unescapeXml 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-031
文件: src/components/prv/pptx-parser/notes.ts
分类: VALID_EMPTY
原因: notesPathForSlide 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-032
文件: src/components/prv/pptx-parser/parse.ts
分类: VALID_EMPTY
原因: parseBackground 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-033
文件: src/components/prv/pptx-parser/parse.ts
分类: VALID_EMPTY
原因: sliceGroupChildXmls 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-034
文件: src/components/prv/pptx-parser/parse.ts
分类: VALID_EMPTY
原因: layoutDiagramFallback 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-035
文件: src/components/prv/pptx-parser/parse.ts
分类: VALID_EMPTY
原因: parseDecorations 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-036
文件: src/components/prv/pptx-parser/table-style.ts
分类: VALID_EMPTY
原因: resolveTableStyle 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-037
文件: src/components/prv/pptx-parser/table-style.ts
分类: VALID_EMPTY
原因: cellStyleBorders 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-038
文件: src/components/prv/pptx-parser/table-style.ts
分类: VALID_EMPTY
原因: cellPartStyle 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-039
文件: src/components/prv/pptx-parser/chart.ts
分类: VALID_EMPTY
原因: parseChartXml 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-040
文件: src/components/prv/pptx-parser/chartex.ts
分类: VALID_EMPTY
原因: parseChartExXml 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-041
文件: src/components/prv/pptx-parser/scan.ts
分类: VALID_EMPTY
原因: scanSlide 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-042
文件: src/components/prv/pptx-parser/table-grid.ts
分类: VALID_EMPTY
原因: tableRowGridCols 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-043
文件: src/components/prv/pptx-parser/dgm-hier.ts
分类: VALID_EMPTY
原因: parseHierConstraints 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-044
文件: src/components/prv/pptx-parser/dgm-hier.ts
分类: VALID_EMPTY
原因: layoutHierTree 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-045
文件: src/components/prv/pptx-parser/embedded-fonts.ts
分类: VALID_EMPTY
原因: eotToSfnt 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-046
文件: src/components/prv/pptx-parser/embedded-fonts.ts
分类: VALID_EMPTY
原因: listEmbeddedFonts 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-047
文件: src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts
分类: VALID_EMPTY
原因: unpackLz 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-048
文件: src/components/prv/pptx-parser/vendor/mtx/lzcomp.ts
分类: VALID_EMPTY
原因: unpackMtx 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-049
文件: src/components/prv/pptx-parser/vendor/mtx/ctf.ts
分类: VALID_EMPTY
原因: sanitizeCmap 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-050
文件: src/components/prv/pptx-parser/vendor/mtx/ctf.ts
分类: VALID_EMPTY
原因: ctfToSfnt 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否

codes: UTIL-PRV-PRV-VIEW-051
文件: src/components/prv/pptx-parser/vendor/mtx/index.ts
分类: VALID_EMPTY
原因: mtxToSfnt 为纯解析/解压/布局计算（返回新值或只读输入，不改参数），无预览业务策略所有权。
已采取动作: 保留纯工具标注；预览语义归调用方与 BR-PRV-DATA-001/002。
需要人类介入: 否
已解决: 否
