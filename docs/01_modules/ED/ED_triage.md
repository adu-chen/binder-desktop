---
文档编号：ED-X-R-18
文档状态：A
负责模块：ED
文档职责：编辑器分页与布局空规则工具分类
上游约束：ADU.md、A-ED-M-T-01_编辑器技术设计.md
直接承接：src/documentLayout 分页几何空规则代码块
使用边界：仅登记现存空规则代码块，不定义分页算法标准
变更要求：符号或路径迁移须同步记录
---

# ED triage

codes: UTIL-ED-ED-EDIT-001
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: effectiveTopPx 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-002
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: canvasContentTopPx 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-003
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: effectiveBottomPx 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-004
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionGridPitchPt 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-005
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: docGridPitchPt 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-006
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionCharSpacePt 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-007
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: docCharSpacePt 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-008
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionColumns 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-009
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: explicitSectionColumnWidths 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-010
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionColGeom 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-011
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionBidi 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-012
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: columnLayoutSpecs 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-013
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionWidthSpecs 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-014
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionGridPitchSpecs 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-015
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionCharSpaceSpecs 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-016
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: vAlignShiftSpecs 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-017
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: sectionGeoms 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-018
文件: src/documentLayout/pagination-sections.ts
分类: VALID_EMPTY
原因: liveSections 为纯几何计算（页边距/栏宽/网格/字符间距），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页策略与结果校验归调用方与 BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-019
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: pinnedFloatPage 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-020
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: anchorBoxLift 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-021
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: computePageSlices 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-022
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: computeSectionedSlices 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-023
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: insertParityBlanks 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-024
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: sectionFirstPages 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-025
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: pageAt 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-026
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: visiblePageCount 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-027
文件: src/documentLayout/pagination-slices.ts
分类: VALID_EMPTY
原因: pageStartBlocks 为纯分页切片计算（切片边界/页索引/可见页数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-038
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: sectionSettings 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-037
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: resolvePageNumberSlot 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-036
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: twipsToPx 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-035
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: assertLayout 为纯元数据计算/校验函数（校验不通过时抛错，但不变更任何状态），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-034
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: sectionForSource 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-033
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: hasLeadingStandaloneCoverPage 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-032
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: resolveEffectiveFirstPageTitlePg 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-031
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: pageVariant 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-030
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: projectPageSetup 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-029
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: htmlWithSavedSourceAnchors 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-028
文件: src/documentLayout/semantics.ts
分类: VALID_EMPTY
原因: formatPageNumber 为纯元数据计算/校验函数，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与页眉页脚策略归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-041
文件: src/documentLayout/pagination-lines.ts
分类: VALID_EMPTY
原因: cellCutYs 为纯分页测量/缓存/表格标志计算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归 BR-ED-DATA-003 的 QUERY/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-040
文件: src/documentLayout/pagination-lines.ts
分类: VALID_EMPTY
原因: createLineRectsCache 为纯分页测量/缓存/表格标志计算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归 BR-ED-DATA-003 的 QUERY/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-039
文件: src/documentLayout/pagination-lines.ts
分类: VALID_EMPTY
原因: lineBreakBoundaries 为纯分页测量/缓存/表格标志计算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归 BR-ED-DATA-003 的 QUERY/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-043
文件: src/documentLayout/pagination-measure.ts
分类: VALID_EMPTY
原因: tableRowFlags 为纯分页测量/缓存/表格标志计算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归 BR-ED-DATA-003 的 QUERY/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-042
文件: src/documentLayout/pagination-measure.ts
分类: VALID_EMPTY
原因: tableHeaderFlags 为纯分页测量/缓存/表格标志计算，无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页呈现策略归 BR-ED-DATA-003 的 QUERY/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-045
文件: src/documentLayout/fonts.ts
分类: VALID_EMPTY
原因: resolveDocxFontStack 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-044
文件: src/documentLayout/fonts.ts
分类: VALID_EMPTY
原因: docxLineHeight 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-046
文件: src/documentLayout/cjkTypography.ts
分类: VALID_EMPTY
原因: resolveMetricCompatibleFontStack 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-047
文件: src/documentLayout/dom-range.ts
分类: VALID_EMPTY
原因: rangeSlot 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-048
文件: src/documentLayout/formula.ts
分类: VALID_EMPTY
原因: renderKatexHtml 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-049
文件: src/documentLayout/previewAdapter.ts
分类: VALID_EMPTY
原因: previewMetadata 为纯解析/构造/格式化函数（返回新值，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DOC-DATA / BR-ED-DATA 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-053
文件: src/documentLayout/engine.ts
分类: VALID_EMPTY
原因: sectionGeometry 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-052
文件: src/documentLayout/engine.ts
分类: VALID_EMPTY
原因: sectionGeometries 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-051
文件: src/documentLayout/engine.ts
分类: VALID_EMPTY
原因: sectionColumnGeometry 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-050
文件: src/documentLayout/engine.ts
分类: VALID_EMPTY
原因: resolvePageFrames 为纯几何/分组计算（无参数写入），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与既有规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-054
文件: src/services/docService.ts
分类: VALID_EMPTY
原因: rewriteMediaSrc 为纯字符串改写（把保存态 HTML 的 img src 换成 asset URL），无文档业务策略所有权；呈现守则归 BR-ED-DATA-003 的 RB 块。
已采取动作: 保留纯工具标注；媒体呈现地址改写归调用方与既有 RB 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-066
文件: src/docxUde/adapters.ts
分类: VALID_EMPTY
原因: restoreHeaderFooterFieldTokens 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-067
文件: src/docxUde/blockAndObjectOps.ts
分类: VALID_EMPTY
原因: collectUsedIds 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-068
文件: src/docxUde/fingerprint.ts
分类: VALID_EMPTY
原因: fnv1a32Hex 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-071
文件: src/docxUde/schema.ts
分类: VALID_EMPTY
原因: createUniversalDocxSchema 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-070
文件: src/docxUde/schema.ts
分类: VALID_EMPTY
原因: parsePmDocFromJson 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-069
文件: src/docxUde/schema.ts
分类: VALID_EMPTY
原因: createHeadlessEditorState 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-072
文件: src/docxUde/sideDomains.ts
分类: VALID_EMPTY
原因: createDefaultSection 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-073
文件: src/docxUde/spanOps.ts
分类: VALID_EMPTY
原因: findBlockById 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-074
文件: src/docxUde/state.ts
分类: VALID_EMPTY
原因: createUniversalState 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-075
文件: src/htmlUde/envelope.ts
分类: VALID_EMPTY
原因: inspectHtmlEnvelope 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-076
文件: src/htmlUde/ops.ts
分类: VALID_EMPTY
原因: escapeHtmlText 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-077
文件: src/htmlUde/vault.ts
分类: VALID_EMPTY
原因: parseHtmlEnvelope 为 UDE 层纯解析/构造/指纹函数（返回新值或只读文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；UDE 语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-078
文件: src/components/ed/PlainTextEditor.tsx
分类: VALID_EMPTY
原因: countPlainTextMetrics 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-079
文件: src/components/ed/docEncryption.ts
分类: VALID_EMPTY
原因: verifyDocPassword 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-080
文件: src/components/ed/edCommands.ts
分类: VALID_EMPTY
原因: listEdCommands 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-081
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: isPaginationSettledTransaction 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-082
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: decodeHtmlText 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-083
文件: src/components/ed/richDocDiffAdapter.ts
分类: VALID_EMPTY
原因: collectDiffInsertedBlockIds 为纯文本/命令/差异计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-084
文件: src/components/ed/edCommands.ts
分类: VALID_EMPTY
原因: canRunEdCommand 为纯谓词（只读编辑器命令状态，不写回），无文档业务策略所有权。
已采取动作: 保留纯工具标注；命令可用性语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-085
文件: src/components/ed/edCommands.ts
分类: VALID_EMPTY
原因: isEdCommandActive 为纯谓词（只读编辑器命令状态，不写回），无文档业务策略所有权。
已采取动作: 保留纯工具标注；命令可用性语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-087
文件: src/services/xlsxService.ts
分类: VALID_EMPTY
原因: colIndexToLetters0 为纯地址格式换算（列号↔字母、A1 地址），无文档业务策略所有权；地址语义归 BR-DE-DATA-004 的调用方。
已采取动作: 保留纯工具标注；表格地址契约归调用方与 BR-SYS-I-P-05。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-088
文件: src/services/xlsxService.ts
分类: VALID_EMPTY
原因: formatA1Address 为纯地址格式换算（列号↔字母、A1 地址），无文档业务策略所有权；地址语义归 BR-DE-DATA-004 的调用方。
已采取动作: 保留纯工具标注；表格地址契约归调用方与 BR-SYS-I-P-05。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-089
文件: src/docxUde/fingerprint.ts
分类: VALID_EMPTY
原因: computeCanonicalBlockFingerprint 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-090
文件: src/docxUde/sideDomains.ts
分类: VALID_EMPTY
原因: createDefaultSideState 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-091
文件: src/docxUde/state.ts
分类: VALID_EMPTY
原因: wrapEditorStateAsUniversalState 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-092
文件: src/htmlUde/vault.ts
分类: VALID_EMPTY
原因: computeHtmlContentHash 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-093
文件: src/services/edLocate.ts
分类: VALID_EMPTY
原因: charOffsetInBlock 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-094
文件: src/services/xlsxService.ts
分类: VALID_EMPTY
原因: cellToEditText 为纯计算/构造函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-095
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: parseA1Address 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-096
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: formatSelectionLabel 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-114
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: shiftFormulaReferences 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-115
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: buildFillHandlePatches 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-099
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: serializeSelectionToTsv 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-100
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: parseTsvToPatches 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-116
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: buildAutoSumPatches 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-117
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: extractFormulaRefHighlights 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-118
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: findDataBoundary 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-119
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: serializeSelectionToHtml 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-120
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: computeAutoScrollDelta 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-121
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: toggleFormulaRefAbsolute 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-122
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: insertFormulaReference 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-123
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: formatSheetQualifier 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-109
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: formatQualifiedFormulaRef 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-125
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: parseHtmlTableToMatrix 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-126
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: buildMatrixPastePatches 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-113
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: isForeignPasteHtml 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-127
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: caretStyleMark 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-128
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: caretParaFormat 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-129
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: capturePasteRestore 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-130
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: revertPaste 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-131
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: changedRangeOfTransaction 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-132
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: sanitizeFragmentForFormat 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-133
文件: src/components/ed/pasteOptions.ts
分类: VALID_EMPTY
原因: sanitizeSliceForFormat 为纯计算/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-124
文件: src/sheet/interaction/SheetInteractionUtils.ts
分类: VALID_EMPTY
原因: findDataValidationViolation 为纯校验计算（按规则与值返回违规规则），无文档业务策略所有权。
已采取动作: 保留纯工具标注；数据校验语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-134
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: resolveSortTarget 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-135
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: isRangeTilesLoaded 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-136
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: collectColumnFilterValues 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-137
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: computeHiddenRowsForFilters 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-138
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: findMatchingCells 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-139
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: findMatchingCellsAuthoritative 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-140
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: buildReplaceAllPatches 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-141
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: rowMatchesFilters 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-142
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: serializeMatrixToCsv 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-143
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: serializeMatrixToMarkdown 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-144
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: buildTotalRowPatches 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-145
文件: src/sheet/interaction/SheetDataOps.ts
分类: VALID_EMPTY
原因: serializeSheetToCsv 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-146
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: getPageGeometry 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-147
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: pageContentHeight 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-148
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: defaultPageSetup 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-149
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: paperKindFromPageSetup 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-150
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: marginPresetFromMm 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-151
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: marginPresetToMm 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-152
文件: src/store/edViewPrefsStore.ts
分类: VALID_EMPTY
原因: pageSetupToGeometry 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-153
文件: src/services/edEditQueue.ts
分类: VALID_EMPTY
原因: truncateExcerpt 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-154
文件: src/services/edEditQueue.ts
分类: VALID_EMPTY
原因: liveEditQueueItems 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-155
文件: src/services/edEditQueue.ts
分类: VALID_EMPTY
原因: buildEditQueuePrompt 为纯计算/序列化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-156
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: normalizeEditorLayoutMetadata 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-157
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: sameBreaks 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-158
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: samePlan 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-159
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: mapPageBreakPlan 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-160
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: shouldRebuildPageGapDecorations 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-161
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: shouldMeasurePagination 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-162
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: paginationMeasureDelay 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-163
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: samePageGeometry 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-164
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: diffExtents 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-165
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: gapHeightBeforePosition 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-166
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: normalizeRenderedPositionY 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-167
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: diffExtentsWithoutPageGaps 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-168
文件: src/components/ed/extensions/Pagination.ts
分类: VALID_EMPTY
原因: resolveLayoutAwareExtent 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-169
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: PptxExportError 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-170
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: checkSlideExportLimit 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-171
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: planSlideExport 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-172
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: dataUrlToBytes 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-173
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: buildPdfFromJpegPages 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-174
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: emuSlideSizeToPoints 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-175
文件: src/components/ed/pptx/pptxExport.ts
分类: VALID_EMPTY
原因: exportBaseName 为纯分页/导出计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；分页与导出语义归调用方与 BR-ED-DATA-003 / BR-DOC-DATA-002。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-176
文件: src/services/edLocate.ts
分类: VALID_EMPTY
原因: blockTextLength 为纯块内偏移/锚点计算（只读 ProseMirror 文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；锚点语义归 BR-ED-DATA-004 的查询/效果块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-177
文件: src/services/edLocate.ts
分类: VALID_EMPTY
原因: resolveSelectionAnchor 为纯块内偏移/锚点计算（只读 ProseMirror 文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；锚点语义归 BR-ED-DATA-004 的查询/效果块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-178
文件: src/services/edLocate.ts
分类: VALID_EMPTY
原因: getTopBlockIdByIndex 为纯块内偏移/锚点计算（只读 ProseMirror 文档，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；锚点语义归 BR-ED-DATA-004 的查询/效果块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-179
文件: src/services/edService.ts
分类: VALID_EMPTY
原因: isHtmlFile 为纯路径判定/快照构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；会话持久化语义归 BR-ED-DATA-011 的 API/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-180
文件: src/services/edService.ts
分类: VALID_EMPTY
原因: isMarkdownFile 为纯路径判定/快照构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；会话持久化语义归 BR-ED-DATA-011 的 API/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-181
文件: src/services/edService.ts
分类: VALID_EMPTY
原因: makePersistedSnapshot 为纯路径判定/快照构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；会话持久化语义归 BR-ED-DATA-011 的 API/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-182
文件: src/services/edService.ts
分类: VALID_EMPTY
原因: isHeadlessEditablePath 为纯路径判定/快照构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；会话持久化语义归 BR-ED-DATA-011 的 API/EFFECT 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-183
文件: src/htmlUde/sessionStore.ts
分类: VALID_EMPTY
原因: replayHtmlJournal 为纯函数（journal 重放 / 磁盘序列化，返回新值不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 会话语义归 BR-ED-DATA-010 的 EFFECT/QUERY 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-184
文件: src/htmlUde/sessionStore.ts
分类: VALID_EMPTY
原因: serializeHtmlUdeForDisk 为纯函数（journal 重放 / 磁盘序列化，返回新值不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 会话语义归 BR-ED-DATA-010 的 EFFECT/QUERY 块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-185
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: isEditorContentReady 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-186
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: selectionContainsImage 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-187
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: clipboardImageFiles 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-188
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: imageDropTransferKind 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-189
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: isManagedImageClipboardHtml 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-190
文件: src/components/ed/Editor.tsx
分类: VALID_EMPTY
原因: clipboardImageDataSourcesFromHtml 为纯判定/解析（只读输入，返回布尔/列表），无文档业务策略所有权。
已采取动作: 保留纯工具标注；剪贴板与图片语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-191
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: computeClientViewportRect 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-192
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: isRenderedRectInsideViewport 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-193
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: shouldArmPointerActivatedInputScroll 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-194
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: shouldSuppressPaginatedSelectionScroll 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-195
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: estimatePointerActivatedCaretRect 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-196
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: shouldSuppressPointerActivatedInputScroll 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-197
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: normalizeViewportPixelsPerScrollPixel 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-198
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: computeViewportAnchorScrollDelta 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-199
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: shouldApplyViewportAnchorCorrection 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-200
文件: src/components/ed/extensions/paginationViewportAnchor.ts
分类: VALID_EMPTY
原因: computeClampedViewportScrollTop 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-201
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: computeResizedRect 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-202
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: computeSmartSnap 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-203
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: computeRotation60000ths 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-204
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: rectsIntersect 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-205
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: boundingBox 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-206
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: alignBoxes 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-207
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: distributeBoxes 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-208
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: buildGeometryBatchOps 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-209
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: planClipboardPaste 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-210
文件: src/components/ed/pptx/canvasMath.ts
分类: VALID_EMPTY
原因: hitTestTableCell 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-211
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: computeTextNodeHotPatches 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-212
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: findHtmlMatches 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-213
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: countOccurrences 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-214
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: buildUniqueReplaceSnippet 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-215
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: readInlineStyleValue 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-216
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: mutateTableHtml 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-217
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: validateLinkHref 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-218
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: validateWorkspaceAssetPath 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-219
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: readAttributeValue 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-220
文件: src/components/ed/html/htmlSourceSync.ts
分类: VALID_EMPTY
原因: resolveWorkspaceRelativePath 为纯几何/源码处理函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-221
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: isHiddenSlideshowSlide 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-222
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: buildSlideshowPlaylist 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-223
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: collectTopLevelShapeIds 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-224
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: parseSlideAnimations 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-225
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: advanceSlideshowCursor 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-226
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: retreatSlideshowCursor 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-227
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: reduceAnnotationLayer 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-228
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: resolveTransitionClass 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-229
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: resolveTransitionDurationMs 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-230
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: parseSlideTransition 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-231
文件: src/components/ed/pptx/SlideshowOverlay.tsx
分类: VALID_EMPTY
原因: parseSlideHidden 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-232
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: buildImageCssFilter 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-233
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: imageCssLengthToPx 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-234
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: encodeFnPlotAlt 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-235
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: decodeFnPlotSpecFromAlt 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-236
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: encodeVisualAssetAlt 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-237
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: decodeVisualAssetMetaFromAlt 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-238
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: clampImageCropPercent 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-239
文件: src/components/ed/extensions/ResizableImage.ts
分类: VALID_EMPTY
原因: imageClipPathFromCrop 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-240
文件: src/services/edDraft.ts
分类: VALID_EMPTY
原因: nativeDocxDraftPath 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-241
文件: src/services/edDraft.ts
分类: VALID_EMPTY
原因: nativePptxDraftPath 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-242
文件: src/services/edDraft.ts
分类: VALID_EMPTY
原因: nativeXlsxDraftPath 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-244
文件: src/services/edDraft.ts
分类: VALID_EMPTY
原因: isNativeDraftablePreview 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-243
文件: src/services/edDraft.ts
分类: VALID_EMPTY
原因: nativeDraftPath 为纯解析/编解码/路径函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-245
文件: src/services/edBlockOps.ts
分类: VALID_EMPTY
原因: fingerprintBlockNode 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-246
文件: src/services/edBlockOps.ts
分类: VALID_EMPTY
原因: projectAgentEditableBlocksFromPmDoc 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-247
文件: src/services/edBlockOps.ts
分类: VALID_EMPTY
原因: parseStructuredBlockEditPayload 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-248
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: normalizeChartType 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-249
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: getStylePresetDef 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-250
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: getPaletteDef 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-251
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: normalizeChartData 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-252
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: syncColumnsFromMatrix 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-253
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: transposeChartData 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-254
文件: src/components/ed/extensions/ColumnChart.ts
分类: VALID_EMPTY
原因: renderChartSvg 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-255
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: formatCm 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-256
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: cycleTabStopAlign 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-257
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: cycleTabStopLeader 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-258
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: parseCssLengthPx 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-259
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: snapRulerPx 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-260
文件: src/components/ed/HorizontalRuler.tsx
分类: VALID_EMPTY
原因: clampRulerIndents 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-261
文件: src/components/ed/EditorToolbar.tsx
分类: VALID_EMPTY
原因: toCssFontFamily 为纯投影/解码/格式化函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-262
文件: src/xlsxEngine/v2SessionStore.ts
分类: VALID_EMPTY
原因: xlsxCellOverrideKey 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-263
文件: src/xlsxEngine/v2SessionStore.ts
分类: VALID_EMPTY
原因: getEffectiveCellInput 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-264
文件: src/pptxEngine/v2SessionStore.ts
分类: VALID_EMPTY
原因: pptxTextOverrideKey 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-265
文件: src/pptxEngine/v2SessionStore.ts
分类: VALID_EMPTY
原因: extractTextElementPlainText 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-266
文件: src/components/ed/OutlinePanel.tsx
分类: VALID_EMPTY
原因: resolveSidebarCapabilities 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-267
文件: src/components/ed/OutlinePanel.tsx
分类: VALID_EMPTY
原因: samePageThumbnails 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-268
文件: src/components/ed/OutlinePanel.tsx
分类: VALID_EMPTY
原因: findActivePageNumber 为纯键/文本/缩略图计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-011 / BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-269
文件: src/sheet/export/SheetVisualExport.ts
分类: VALID_EMPTY
原因: escapeXmlText 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-270
文件: src/sheet/export/SheetVisualExport.ts
分类: VALID_EMPTY
原因: buildRangeSvg 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-271
文件: src/sheet/export/SheetVisualExport.ts
分类: VALID_EMPTY
原因: svgDataUrl 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-272
文件: src/sheet/model/NumFmtEngine.ts
分类: VALID_EMPTY
原因: excelSerialToDate 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-273
文件: src/sheet/model/NumFmtEngine.ts
分类: VALID_EMPTY
原因: splitFormatSections 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-274
文件: src/sheet/model/NumFmtEngine.ts
分类: VALID_EMPTY
原因: formatCellForCanvas 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-275
文件: src/sheet/model/TileCache.ts
分类: VALID_EMPTY
原因: cellKey 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-276
文件: src/sheet/interaction/AssistTableParse.ts
分类: VALID_EMPTY
原因: stripAssistCodeFence 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-277
文件: src/sheet/interaction/AssistTableParse.ts
分类: VALID_EMPTY
原因: parseAssistTableText 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-278
文件: src/sheet/model/ConditionalFormatting.ts
分类: VALID_EMPTY
原因: rangeContainsCell 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-279
文件: src/sheet/model/ConditionalFormatting.ts
分类: VALID_EMPTY
原因: evaluateConditionalFormats 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-280
文件: src/sheet/interaction/XlsxProposalSummary.ts
分类: VALID_EMPTY
原因: summarizeXlsxProposalChanges 为纯计算/序列化/解析函数（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；表格渲染与格式语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-281
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: inspectMarkdownSource 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-282
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: detectMarkdownLineEnding 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-283
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: hasMarkdownTrailingNewline 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-284
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: normalizeMarkdownBlockSpacing 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-285
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: normalizeMarkdownSemantic 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-286
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: serializeMarkdownFromHtml 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-287
文件: src/components/ed/markdown/markdownCodec.ts
分类: VALID_EMPTY
原因: parseMarkdownToJSON 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-288
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: buildRichRunSpans 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-289
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: resolveWordRange 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-290
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: resolveRunRangeForSelection 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-291
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: buildRunStyleOps 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-292
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: readTableCellText 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-293
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: buildFormatPainterOps 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-294
文件: src/components/ed/pptx/textEditMath.ts
分类: VALID_EMPTY
原因: buildSurgicalTextOps 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-295
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: planVerticalParagraphColumnBreaks 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-296
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: planVerticalPageBreaks 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-297
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: normalizeTextDirection 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-298
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: isVerticalTextDirection 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-299
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: verticalBlockShift 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-300
文件: src/components/ed/extensions/verticalTextLayout.ts
分类: VALID_EMPTY
原因: computeVerticalBlockPlacements 为纯编解码/布局/文本计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；Markdown/竖排/文本语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-301
文件: src/components/ed/extensions/SelectionPersistExtension.ts
分类: VALID_EMPTY
原因: buildPersistDecorations 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-302
文件: src/services/edStyleOps.ts
分类: VALID_EMPTY
原因: parseStyleOps 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-303
文件: src/services/edStyleOps.ts
分类: VALID_EMPTY
原因: extractBlockStyles 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-304
文件: src/services/edStyleOps.ts
分类: VALID_EMPTY
原因: projectDocStyles 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-305
文件: src/services/edStyleOps.ts
分类: VALID_EMPTY
原因: posFromCharOffset 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-306
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: pxToEmu 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-307
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: emuToPx 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-308
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: normalizeShapeColor 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-309
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: validateShape 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-310
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: defaultShapeStyle 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-311
文件: src/services/edShapeModel.ts
分类: VALID_EMPTY
原因: createShape 为纯投影/换算/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；样式/形状语义归调用方与 BR-ED-DATA-001/005。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-312
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: objectKindOf 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-313
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: isEditorObject 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-314
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: actionsForObject 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-315
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: objectActionMatrix 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-316
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: toolbarActionsFor 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-317
文件: src/services/edObjectActions.ts
分类: VALID_EMPTY
原因: contextActionsFor 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-318
文件: src/services/edTableOps.ts
分类: VALID_EMPTY
原因: parseTableOperation 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-319
文件: src/services/edTableOps.ts
分类: VALID_EMPTY
原因: parseTableEditPayload 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-320
文件: src/services/edTableOps.ts
分类: VALID_EMPTY
原因: projectTables 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-321
文件: src/services/edTableOps.ts
分类: VALID_EMPTY
原因: summarizeTableOperation 为纯对象/表格操作的解析或元数据计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；对象与表格语义归 BR-ED-DATA-001/003/007 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-322
文件: src/htmlUde/inspectorRuntime.ts
分类: VALID_EMPTY
原因: parseProbeMessage 为纯探针/报表/热补丁构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 编辑语义归 BR-ED-DATA-010 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-323
文件: src/htmlUde/inspectorRuntime.ts
分类: VALID_EMPTY
原因: buildHotPatchEnvelope 为纯探针/报表/热补丁构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 编辑语义归 BR-ED-DATA-010 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-324
文件: src/htmlUde/inspectorRuntime.ts
分类: VALID_EMPTY
原因: buildStaticProbeReport 为纯探针/报表/热补丁构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 编辑语义归 BR-ED-DATA-010 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-325
文件: src/htmlUde/inspectorRuntime.ts
分类: VALID_EMPTY
原因: buildFrozenPrintHtml 为纯探针/报表/热补丁构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；HTML 编辑语义归 BR-ED-DATA-010 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-326
文件: src/services/pinyinHelper.ts
分类: VALID_EMPTY
原因: stripSyllableTone 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-327
文件: src/services/pinyinHelper.ts
分类: VALID_EMPTY
原因: applyToneToSyllable 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-328
文件: src/services/pinyinHelper.ts
分类: VALID_EMPTY
原因: normalizeNumberedPinyin 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-329
文件: src/services/pinyinHelper.ts
分类: VALID_EMPTY
原因: formatSyllableByMode 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-330
文件: src/services/pinyinHelper.ts
分类: VALID_EMPTY
原因: buildPinyinEntries 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-331
文件: src/components/ed/extensions/TocBlock.ts
分类: VALID_EMPTY
原因: clampTocLevel 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-332
文件: src/components/ed/extensions/TocBlock.ts
分类: VALID_EMPTY
原因: parseTocEntriesJson 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-333
文件: src/components/ed/extensions/TocBlock.ts
分类: VALID_EMPTY
原因: extractTocEntries 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-334
文件: src/docxUde/blockAndObjectOps.ts
分类: VALID_EMPTY
原因: pinUdeOperationIds 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-335
文件: src/docxUde/blockAndObjectOps.ts
分类: VALID_EMPTY
原因: normalizeFunctionPlotInput 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-336
文件: src/docxUde/blockAndObjectOps.ts
分类: VALID_EMPTY
原因: buildBlockNodeFromSpec 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-337
文件: src/docxUde/blockAndObjectOps.ts
分类: VALID_EMPTY
原因: normalizeColwidth 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-SHEET-338
文件: src/components/ed/sheet/overlays/FloatingChartLayer.tsx
分类: VALID_EMPTY
原因: chartViewportRect 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-SHEET-339
文件: src/components/ed/sheet/overlays/FloatingChartLayer.tsx
分类: VALID_EMPTY
原因: chartViewportToWorld 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-SHEET-340
文件: src/components/ed/sheet/overlays/FloatingChartLayer.tsx
分类: VALID_EMPTY
原因: moveChartRect 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-SHEET-341
文件: src/components/ed/sheet/overlays/FloatingChartLayer.tsx
分类: VALID_EMPTY
原因: resizeChartRect 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-SHEET-342
文件: src/components/ed/sheet/overlays/FloatingChartLayer.tsx
分类: VALID_EMPTY
原因: extractChartSeries 为纯计算/解析/几何换算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-343
文件: src/services/edVisualRender.ts
分类: VALID_EMPTY
原因: sanitizeSvgMarkup 为纯净化/排序（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-344
文件: src/components/ed/CommentsPanel.tsx
分类: VALID_EMPTY
原因: sortCommentsByDocumentOrder 为纯净化/排序（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-345
文件: src/components/ed/FunctionPlotDialog.tsx
分类: VALID_EMPTY
原因: parseFunctionPlotSpec 为纯解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-346
文件: src/components/ed/FunctionPlotDialog.tsx
分类: VALID_EMPTY
原因: buildSvgFromFunctionPlotSpec 为纯解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-003。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-347
文件: src/components/ed/extensions/BlockIdExtension.ts
分类: VALID_EMPTY
原因: isContentBlock 为纯节点判定/遍历（返回布尔或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-348
文件: src/components/ed/extensions/BlockIdExtension.ts
分类: VALID_EMPTY
原因: isContainerBlock 为纯节点判定/遍历（返回布尔或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-349
文件: src/components/ed/extensions/BlockIdExtension.ts
分类: VALID_EMPTY
原因: iterContentBlocks 为纯节点判定/遍历（返回布尔或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-ED-DATA-001。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-350
文件: src/components/ed/zoom.ts
分类: VALID_EMPTY
原因: clampZoom 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-351
文件: src/components/ed/zoom.ts
分类: VALID_EMPTY
原因: stepZoom 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-352
文件: src/components/ed/zoom.ts
分类: VALID_EMPTY
原因: formatZoom 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-353
文件: src/components/ed/zoom.ts
分类: VALID_EMPTY
原因: computeAdaptivePageZoom 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-354
文件: src/docxUde/queryEngine.ts
分类: VALID_EMPTY
原因: buildDocumentOutline 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-355
文件: src/docxUde/queryEngine.ts
分类: VALID_EMPTY
原因: queryBlocks 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-356
文件: src/docxUde/queryEngine.ts
分类: VALID_EMPTY
原因: querySpans 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-357
文件: src/docxUde/queryEngine.ts
分类: VALID_EMPTY
原因: queryTableCells 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-358
文件: src/docxUde/styleCascade.ts
分类: VALID_EMPTY
原因: extractInheritedParagraphAttrs 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-359
文件: src/docxUde/styleCascade.ts
分类: VALID_EMPTY
原因: extractDominantRunMarks 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-360
文件: src/docxUde/styleCascade.ts
分类: VALID_EMPTY
原因: applyParagraphStylePatch 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-361
文件: src/docxUde/styleCascade.ts
分类: VALID_EMPTY
原因: resolveEffectiveBlockStyle 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-362
文件: src/htmlUde/parseMap.ts
分类: VALID_EMPTY
原因: lineNumberAtOffset 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-363
文件: src/htmlUde/parseMap.ts
分类: VALID_EMPTY
原因: buildHtmlParseMap 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-364
文件: src/htmlUde/parseMap.ts
分类: VALID_EMPTY
原因: findElementCoveringOffset 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-365
文件: src/htmlUde/parseMap.ts
分类: VALID_EMPTY
原因: decodedOffsetToRaw 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-366
文件: src/services/edTableCommands.ts
分类: VALID_EMPTY
原因: enclosingTable 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-367
文件: src/services/edTableCommands.ts
分类: VALID_EMPTY
原因: currentRowIndex 为纯计算/查询/解析（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-368
文件: src/components/ed/noteSettings.ts
分类: VALID_EMPTY
原因: formatNoteOrdinal 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-369
文件: src/components/ed/noteSettings.ts
分类: VALID_EMPTY
原因: noteSpacingForPreset 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-370
文件: src/components/ed/noteSettings.ts
分类: VALID_EMPTY
原因: filterNoteDropdownItems 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-371
文件: src/store/edStore.ts
分类: VALID_EMPTY
原因: mapSaveState 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-372
文件: src/store/edStore.ts
分类: VALID_EMPTY
原因: hashLogicalContent 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-373
文件: src/store/edStore.ts
分类: VALID_EMPTY
原因: isDirtyTabState 为纯格式化/映射/哈希（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-374
文件: src/components/ed/HeaderFooterRichEditor.tsx
分类: VALID_EMPTY
原因: headerFooterPartToTipTapDoc 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-375
文件: src/components/ed/HeaderFooterRichEditor.tsx
分类: VALID_EMPTY
原因: tipTapDocToHeaderFooterResult 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-376
文件: src/components/ed/PageThumbnailCard.tsx
分类: VALID_EMPTY
原因: sanitizeThumbnailClone 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-377
文件: src/components/ed/PageThumbnailCard.tsx
分类: VALID_EMPTY
原因: buildPageThumbnailMirror 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-378
文件: src/components/ed/extensions/TableCellShading.ts
分类: VALID_EMPTY
原因: normalizeTableCellShading 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-379
文件: src/components/ed/extensions/TableCellShading.ts
分类: VALID_EMPTY
原因: parseTableCellShading 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-380
文件: src/components/ed/extensions/TableCellShading.ts
分类: VALID_EMPTY
原因: renderTableCellShading 为纯转换/净化/样式计算（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-381
文件: src/components/ed/pptx/syncGuards.ts
分类: VALID_EMPTY
原因: isSlideOrderUnchanged 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-382
文件: src/components/ed/pptx/syncGuards.ts
分类: VALID_EMPTY
原因: shouldUseFastPatch 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-383
文件: src/components/ed/pptx/syncGuards.ts
分类: VALID_EMPTY
原因: isSelectionStale 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-384
文件: src/docxUde/charIndexMap.ts
分类: VALID_EMPTY
原因: buildCharIndexMap 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-385
文件: src/docxUde/charIndexMap.ts
分类: VALID_EMPTY
原因: resolveSpanSelector 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-386
文件: src/docxUde/charIndexMap.ts
分类: VALID_EMPTY
原因: resolveInsertPosition 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-387
文件: src/docxUde/projector.ts
分类: VALID_EMPTY
原因: projectLayoutGeometryFeedback 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-388
文件: src/docxUde/projector.ts
分类: VALID_EMPTY
原因: projectDocumentOverview 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-389
文件: src/docxUde/projector.ts
分类: VALID_EMPTY
原因: projectBlocksWithDeltaStyle 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-390
文件: src/htmlUde/vault.ts
分类: VALID_EMPTY
原因: foldHtmlVault 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-391
文件: src/store/outlineStore.ts
分类: VALID_EMPTY
原因: extractOutline 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-392
文件: src/store/outlineStore.ts
分类: VALID_EMPTY
原因: sameOutline 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-393
文件: src/components/ed/editorHostRegistry.ts
分类: VALID_EMPTY
原因: getEditorHostDescriptor 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-394
文件: src/components/ed/editorHostRegistry.ts
分类: VALID_EMPTY
原因: listEditorHostDescriptors 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-395
文件: src/components/ed/extensions/FontSize.ts
分类: VALID_EMPTY
原因: parseFontSize 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-396
文件: src/components/ed/extensions/FontSize.ts
分类: VALID_EMPTY
原因: renderFontSize 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-397
文件: src/components/ed/extensions/prosemirrorPerf.ts
分类: VALID_EMPTY
原因: fastForChild 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-398
文件: src/components/ed/extensions/prosemirrorPerf.ts
分类: VALID_EMPTY
原因: fastFindIndex 为纯判定/映射/投影（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-399
文件: src/services/edFunctionPlot.ts
分类: VALID_EMPTY
原因: buildFunctionPlotSvg 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-400
文件: src/services/edFunctionPlot.ts
分类: VALID_EMPTY
原因: plotStats 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-401
文件: src/ooxmlShared/custgeom.ts
分类: VALID_EMPTY
原因: evalGuides 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-402
文件: src/ooxmlShared/custgeom.ts
分类: VALID_EMPTY
原因: parseCustGeom 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-403
文件: src/services/edLayoutSections.ts
分类: VALID_EMPTY
原因: annotateLayoutSections 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-404
文件: src/services/edLayoutSections.ts
分类: VALID_EMPTY
原因: layoutDiagnostic 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-405
文件: src/services/xlsxService.ts
分类: VALID_EMPTY
原因: formatXlsxDryRunSide 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-406
文件: src/services/xlsxService.ts
分类: VALID_EMPTY
原因: normalizeRawInputToPatch 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-407
文件: src/services/edHeadlessPm.ts
分类: VALID_EMPTY
原因: extractHeadlessBlockSnapshots 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-408
文件: src/docxUde/sideDomains.ts
分类: VALID_EMPTY
原因: headerFooterUri 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-409
文件: src/docxUde/spanOps.ts
分类: VALID_EMPTY
原因: applyFormatPatchToMarks 为纯计算/解析/格式化（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-410
文件: src/components/ed/pptx/types.ts
分类: VALID_EMPTY
原因: pxToEmu 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-411
文件: src/components/ed/pptx/types.ts
分类: VALID_EMPTY
原因: objectKey 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-412
文件: src/components/ed/pptx/aiPrompts.ts
分类: VALID_EMPTY
原因: buildInlineRewritePrompt 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-413
文件: src/components/ed/pptx/aiPrompts.ts
分类: VALID_EMPTY
原因: buildOutlineAiPrompt 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-414
文件: src/components/ed/pptx/outlineMarkdown.ts
分类: VALID_EMPTY
原因: parseOutlineMarkdown 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-415
文件: src/components/ed/pptx/outlineMarkdown.ts
分类: VALID_EMPTY
原因: buildOutlineSlidesOp 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-416
文件: src/components/ed/pptx/elementMatch.ts
分类: VALID_EMPTY
原因: findMatchingSlideElement 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-417
文件: src/components/ed/pptx/incrementalPreview.ts
分类: VALID_EMPTY
原因: mergeIncrementalPreviewDeck 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-418
文件: src/docxUde/fingerprint.ts
分类: VALID_EMPTY
原因: computeDocContentHash 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-419
文件: src/components/ed/extensions/OoxmlNativeAttrsExtension.ts
分类: VALID_EMPTY
原因: borderSpecToCss 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-420
文件: src/components/ed/extensions/MathNode.ts
分类: VALID_EMPTY
原因: mathClipboardText 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-421
文件: src/components/ed/extensions/paginationFastPath.ts
分类: VALID_EMPTY
原因: canSkipSingleBlockRepagination 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-422
文件: src/components/ed/insertGalleryPresets.ts
分类: VALID_EMPTY
原因: stripPageNumberTokens 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-423
文件: src/components/ed/unsavedChangesModel.ts
分类: VALID_EMPTY
原因: computeAddedRanges 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-424
文件: src/components/ed/sheet/ribbon/types.ts
分类: VALID_EMPTY
原因: adjustDecimalFormat 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-425
文件: src/htmlUde/officePresets.ts
分类: VALID_EMPTY
原因: buildHtmlDocumentSkeleton 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-426
文件: src/htmlUde/officePresets.ts
分类: VALID_EMPTY
原因: extractHtmlSlideSections 为纯计算/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-427
文件: src/components/ed/RibbonContextualTabs.tsx
分类: VALID_EMPTY
原因: detectRibbonContext 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-428
文件: src/components/ed/StylesGalleryDock.tsx
分类: VALID_EMPTY
原因: resolveActiveBuiltinStyleId 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-429
文件: src/components/ed/VisualDiagramDialog.tsx
分类: VALID_EMPTY
原因: parseVisualDiagramSpec 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-430
文件: src/components/ed/sheet/overlays/FormulaAutocomplete.tsx
分类: VALID_EMPTY
原因: extractActiveFunctionCall 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-431
文件: src/components/ed/sheet/overlays/FormulaAutocomplete.tsx
分类: VALID_EMPTY
原因: extractFormulaTokenPrefix 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-432
文件: src/components/ed/pptx/PptxRibbon.tsx
分类: VALID_EMPTY
原因: detectContextTab 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-433
文件: src/services/edGeoMapRender.ts
分类: VALID_EMPTY
原因: normalizeGeoMapSpec 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-434
文件: src/components/ed/exportTargets.ts
分类: VALID_EMPTY
原因: exportTargetsForPath 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-435
文件: src/components/ed/pptx/PptxInlineAiPopover.tsx
分类: VALID_EMPTY
原因: resolvePptxAiScope 为纯判定/解析/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-436
文件: src/components/ed/extensions/EmbeddedComponent.ts
分类: VALID_EMPTY
原因: isEmbeddedComponentReference 为纯判定/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-437
文件: src/components/ed/extensions/EmbeddedComponent.ts
分类: VALID_EMPTY
原因: componentReferenceFromPaths 为纯判定/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-438
文件: src/components/ed/extensions/ObjectSelection.ts
分类: VALID_EMPTY
原因: findEnclosingObject 为纯判定/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-439
文件: src/components/ed/extensions/ObjectSelection.ts
分类: VALID_EMPTY
原因: objectToolbarModel 为纯判定/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-440
文件: src/components/ed/html/htmlExport.ts
分类: VALID_EMPTY
原因: buildSelfContainedHtml 为纯判定/构造（返回新值或只读输入，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 ED 系列规则。
需要人类介入: 否
已解决: 否

codes: UTIL-ED-ED-EDIT-441
文件: src/components/ed/richDocDiffAdapter.ts
分类: VALID_EMPTY
原因: buildRichDocGreenReviewMap 为纯映射（diff 状态→GreenReview 映射，不改参数），无文档业务策略所有权。
已采取动作: 保留纯工具标注；语义归调用方与 BR-DE-DATA-001。
需要人类介入: 否
已解决: 否
