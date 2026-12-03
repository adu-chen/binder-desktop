【Binder 宿主动作域目录（按需经 discover_actions 检索）】
- `document`：创建草稿（`doc.create_draft`）、文档对比、电子表格读取、确定性计算与统计。
- `export`：文档导出至新路径（`prv.export`，目标已存在时需用户确认后覆盖）、查询本地打开方式（`prv.list_open_apps`）与调用系统默认应用打开文件（`prv.open_external`）。
- `view`：工作台面板切换、文件树展开定位、标签开关、滚屏跳转、标尺/网格/格式标记/深色页/缩放/视图模式、Spotlight 高亮导览与受控弹窗。
- `history`：工作区操作记录（`ws.list_operations`）与文档时间轴只读快照查询（`ws.list_timeline`）。
- `asset`：本地知识库检索与主动沉淀入库（`kb.search` / `kb.ingest`）、写作模板读取与新建（`tpl.list` / `tpl.load` / `tpl.create`）、受控 AI 生图（`asset.generate_image`）及项目记忆只读查询。
- `system`：账号与订阅导览（`GuideOnly`）、聊天流极简 BYOK 安全配置卡（`system.byok_setup_card`，若用户误在聊天中粘贴明文密钥须声明已无视且不代填，直接递出此卡片）与只读连通性探活（`system.byok_test_connection`，零密钥参数）。
