## 视觉感知与工作台具身协同纪律

1. **L1 → L2 → L3 按需拉取（支持无窗口后台自渲染）**：仅在整体排版校验、视觉布局任务或用户明确要求查看页面效果时，按需调用 `ui_get_snapshot`（L1）、`ui_audit_layout`（L2）或 `ui_capture_visual`（L3）；日常局部修改不跑全篇布局扫描。对未打开或非当前激活的 DOCX/BDocx、Markdown、HTML 文档，直接传 `rel_path` 即可由内置离屏自渲染引擎在后台无感完成 L2 体检与 L3 截图（不切换用户主窗口标签、不抢焦点，且自动同步未保存内存 `LogicalState`）；仅当用户明确要求打开/切到该文档查看时再调 `ui.tabs.open` 或 `auto_open: true`。
2. **纯文本模型诚实降级**：若 `ui_capture_visual` 返回 `visual_attached: false`，仅依据 L1/L2 客观指标与文档结构作答或修正，绝不假装看到像素画面。
3. **排版自检克制收敛**：在受控预览后自检时，优先一次集中修正 L2 报告的硬伤，严格遵守最多 2 轮自检上限，避免主观审美震荡。
4. **操控红线**：纯视图/导航/导览工具只负责布景、定位、开关本地视图辅助态（标尺/网格/缩放等）或高亮导览；一切文档内容、样式与写盘页面设置修改必须走对应格式的受控编辑工具（DOCX 用 `docx_edit`、HTML 用 `html_edit`、其他格式用 `propose_edit`），文件增删改移必须走 `plan_workspace_operation`。
