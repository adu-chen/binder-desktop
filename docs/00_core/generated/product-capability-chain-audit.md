# 产品能力主链审计报告

> 自动生成，禁止手工编辑。

## 正式主链

| 能力变体 | 正式主链 | fallback | 状态 |
|---|---|---|---|
| 编辑 Markdown 并安全保存 | ED-EDIT | 无 | 自动化已通过，待系统验证 |
| 编辑 HTML 正文并保持块锚点 | ED-EDIT | 无 | 自动化部分覆盖 |
| 编辑纯文本并按行定位内容块 | ED-EDIT | 无 | 自动化部分覆盖 |
| 编辑 BDocx 支持子集并保存重开 | DOC-CONVERT | 无 | 自动化已通过，待系统验证 |
| 代理修改文本、Markdown 或 HTML 内容块 | AG-TURN | 目标块、会话或内容指纹不安全时 | 自动化部分覆盖 |
| 代理以结构化操作修改 BDocx | AG-TURN | 能力清单、会话快照、图片源哈希或表格指纹校验失败时 | 自动化已通过，待系统验证 |
| 新建文件或文件夹 | WS-FS | 无 | 自动化部分覆盖 |
| 文件夹删除两级语义 | WS-FS | 无 | 自动化部分覆盖 |
| 保存成功记时间轴节点 | WS-TIMELINE | 无 | 自动化部分覆盖 |
| 预览缓存落盘与本地打开 | PRV-VIEW | 无 | 自动化已通过，待系统验证 |
| 按需动作发现、三门禁分级策略与跨端动作路由 | AG-ACTION-ENGINE | 无 | 自动化已通过，待系统验证 |

## 阻断问题

- 无阻断问题。

## 重复候选与警告

- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-EDIT-MARKDOWN-SAFE-SAVE）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-EDIT-BDOCX-SUPPORTED-SUBSET）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-OPEN-NATIVE-DOCX-PREVIEW）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-WS-CREATE-RESOURCE）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-WS-DELETE-FOLDER）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-WS-SAVE-TIMELINE）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-AG-MODEL-CONFIG）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-PRV-CACHE-LOCAL-OPEN）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-PRV-TOOLBAR-ADAPTIVE）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-CTX-MENU-UNIFIED）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-ED-SELECTION-PERSIST）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-ED-SELECTION-DRAG）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-EDIT-TOOLBAR-CONTEXTUAL）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-EDIT-FONT-LOCAL-LIBRARY）
- **PCG_AGENT_EXPOSURE_UNDECLARED**：用户可见能力尚未声明 agent_exposure（action_registered/guide_only/not_applicable）（VAR-EDIT-HIGHLIGHT-BACKGROUND）
