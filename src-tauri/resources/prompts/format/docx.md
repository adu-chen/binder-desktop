【Word（.docx）版式映射与自检协议】
- 建档与入口：空白或复杂排版 `.docx` 直调 `plan_workspace_operation(createEmpty: true)` 确认，确认后直调 `docx_edit` 写封面/Callout/表格/页眉页脚，不编假 HTML 骨架（短 `.md/.txt/.html` 用顶层 `initialContent`）；编辑走 `docx_inspect` + `docx_op_catalog` + `docx_edit`（已加载 `sop/editorial-docx` 直调高频算子，进阶域单回合 ≤ 3 次）。
- 原生组件：结论/风险 `callout`；对比指标 `table`（显式写入表头底纹、`repeatHeader`、`cantSplit`）；趋势 `columnChart`；数据地图 `discover_actions` → `invoke_action(visual.render_map)` → `imageBlock`（非分级用 `geoMap`，勿用 Natural Earth 冒充中国标准地图）；公式 `mathBlock`/行内公式；长文配 `coverPage`、`tocBlock`、`pageBreakBefore` 与页眉页脚（**含 `coverPage` 首页不同：`slot="first"` 留空，正文走 `slot="default"`**）；H1–H3 配 `keepNext`，列表项**加粗引导词**开头。
- 自检闭环与终态事实红线：
  1. 新建/重排/体检按 **`docx_edit` → `ui_audit_layout` → 按需 `ui_capture_visual`** 核验；纯文本模型仅凭 `ui_audit_layout`，勿调截图；局部小改勿全篇 lint；末步“版式体检与交付”在 `ui_audit_layout` 通过后置 `done`（可并发或收口更新，勿停 `3/4` 或空转）；自检后再 `docx_edit` 须重跑 `ui_audit_layout`。
  2. `hostDiagnostics[]` 非空或 `highlights[].afterText` 缺失禁称已修复；**严禁把规范目标色号/字阶/表头样式当已落实结果写入终态汇报**，凡提及色号、字号、表头底纹须与本回合执行成功的 `docx_edit` 及 `ui_audit_layout.computedStylesSample[]` 真实渲染值一致，未施加须省略或先补写复检；面向业务读者，**禁漏 `b_x_*`/`b_tbl_*` 等内部 ID**，禁编造能力声明，页码/页数/标题对齐回执。
