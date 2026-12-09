---
文档编号：SYS-X-R-01
文档状态：A
负责模块：SYS
文档职责：系统层空规则工具分类
上游约束：ADU.md、A-SYS-I-P-02_IPC协议.md
直接承接：surface/ipc/dom 纯函数
使用边界：仅登记现存空规则代码块
变更要求：符号或路径迁移须同步记录
---

# SYS triage

codes: UTIL-SYS-SYS-ACTION-BUS-001
文件: src/services/surfaces/domPrimitives.ts
分类: VALID_EMPTY
原因: normalizePath 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-002
文件: src/services/surfaces/domPrimitives.ts
分类: VALID_EMPTY
原因: isHiddenElement 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-003
文件: src/services/surfaces/domPrimitives.ts
分类: VALID_EMPTY
原因: isExplicitPageBreakBefore 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-004
文件: src/services/surfaces/domPrimitives.ts
分类: VALID_EMPTY
原因: isCoverPageElement 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-005
文件: src/services/surfaces/domPrimitives.ts
分类: VALID_EMPTY
原因: resolveBlockId 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-006
文件: src/services/ipcClient.ts
分类: VALID_EMPTY
原因: isIpcError 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-007
文件: src/services/ipcClient.ts
分类: VALID_EMPTY
原因: isReauthRequiredError 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-008
文件: src/services/ipcClient.ts
分类: VALID_EMPTY
原因: formatIpcError 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-009
文件: src/store/layoutStore.ts
分类: VALID_EMPTY
原因: clampWidth 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-010
文件: src/store/layoutStore.ts
分类: VALID_EMPTY
原因: clampLayoutToViewport 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-011
文件: src/services/pageGeometry.ts
分类: VALID_EMPTY
原因: resolveDocumentPageGeometry 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-012
文件: src/services/surfaceRenderContract.ts
分类: VALID_EMPTY
原因: computeSinglePageHeightPx 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-013
文件: src/services/surfaceRenderContract.ts
分类: VALID_EMPTY
原因: emptyPageGeometry 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-014
文件: src/services/surfaces/docxSurface.ts
分类: VALID_EMPTY
原因: createDocxSurfaceContract 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-015
文件: src/services/surfaces/domPageNodesSurface.ts
分类: VALID_EMPTY
原因: createDomPageNodesSurfaceContract 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-016
文件: src/services/surfaces/flowSliceSurface.ts
分类: VALID_EMPTY
原因: createFlowSliceSurfaceContract 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-017
文件: src/services/surfaces/htmlCanvasSurface.ts
分类: VALID_EMPTY
原因: createHtmlCanvasSurfaceContract 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-018
文件: src/services/surfaces/xlsxSheetSurface.ts
分类: VALID_EMPTY
原因: createXlsxSheetSurfaceContract 为纯 DOM 判定/路径归一/契约构造（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；系统语义归调用方与 BR-SYS-DATA-009 / BR-SYS-OBS-003。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-019
文件: src/services/surfaceRenderContract.ts
分类: VALID_EMPTY
原因: waitForNextPaint 为纯展开/画布编码/等待函数（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；UI 桥语义归调用方与 BR-SYS-DATA-009。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-020
文件: src/services/uiAgentBridgeUde.ts
分类: VALID_EMPTY
原因: expandHtmlEmbedImageOps 为纯展开/画布编码/等待函数（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；UI 桥语义归调用方与 BR-SYS-DATA-009。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-021
文件: src/services/uiAgentBridgeUde.ts
分类: VALID_EMPTY
原因: expandHtmlEmbedHtmlAssetOps 为纯展开/画布编码/等待函数（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；UI 桥语义归调用方与 BR-SYS-DATA-009。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-022
文件: src/services/visualCapture.ts
分类: VALID_EMPTY
原因: encodeCanvasWithinBudget 为纯展开/画布编码/等待函数（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；UI 桥语义归调用方与 BR-SYS-DATA-009。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-023
文件: src/store/themeStore.ts
分类: VALID_EMPTY
原因: resolveTheme 为纯主题解析（偏好+系统模式→主题，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；主题偏好语义归调用方。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-024
文件: src/offscreen/OffscreenRendererApp.tsx
分类: VALID_EMPTY
原因: stripScriptsFromHtml 为纯 HTML 构造/审计报告拼装（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；离屏/审计语义归 BR-SYS-DATA-015 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-025
文件: src/offscreen/OffscreenRendererApp.tsx
分类: VALID_EMPTY
原因: buildOffscreenDocumentHtml 为纯 HTML 构造/审计报告拼装（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；离屏/审计语义归 BR-SYS-DATA-015 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-026
文件: src/services/layoutAuditProbe.ts
分类: VALID_EMPTY
原因: buildLayoutAuditReportFromHtmlProbe 为纯 HTML 构造/审计报告拼装（返回新值或只读输入，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；离屏/审计语义归 BR-SYS-DATA-015 的行为块。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-UI-BRIDGE-027
文件: src/components/shell/UiSpotlightOverlay.tsx
分类: VALID_EMPTY
原因: isRectOccludedByModal 为纯矩形遮挡判定（返回布尔，不改参数），无系统业务策略所有权。
已采取动作: 保留纯工具标注；spotlight 语义归调用方与 BR-SYS-DATA-013。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-028
文件: src/components/settings/SettingsPlaceholders.tsx
分类: VALID_EMPTY
原因: SettingCard 为纯展示卡片/行（只渲染 props，无业务状态、无 I/O）。
已采取动作: 保留纯工具标注；设置页语义归 BR-SYS-DATA-016 的视图块。
需要人类介入: 否
已解决: 否

codes: UTIL-SYS-SYS-ACTION-BUS-029
文件: src/components/settings/SettingsPlaceholders.tsx
分类: VALID_EMPTY
原因: SettingRow 为纯展示卡片/行（只渲染 props，无业务状态、无 I/O）。
已采取动作: 保留纯工具标注；设置页语义归 BR-SYS-DATA-016 的视图块。
需要人类介入: 否
已解决: 否
