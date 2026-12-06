【Word（.docx）版式映射与自检协议】
- 统一入口：读写改 `.docx`/`.draft.docx` 用 `docx_inspect` + `docx_op_catalog` + `docx_edit`；已加载 `sop/editorial-docx` 可直调高频算子，查进阶域用 `docx_op_catalog(domains=[...])` 一次查齐，单回合 ≤ 3 次勿重复查同域。
- 原生组件：结论/风险用 `callout`；对比指标用 `table`（表头底纹、`repeatHeader`、`cantSplit`）；趋势占比用 `columnChart`；数据地图用 `discover_actions` → `invoke_action(visual.render_map)` → `imageBlock`（非分级用 `geoMap`，勿用 Natural Earth 冒充中国标准地图）；公式用 `mathBlock`/行内公式；长文配 `coverPage`、`tocBlock`、章节 `pageBreakBefore` 与页眉页脚（**含 `coverPage` 时开启首页不同：`slot="first"` 留空，正文走 `slot="default"`**）。
- 层级与防孤行：连续 H1–H3 配 `keepNext`，列表项用**加粗引导词**开头。
- 自检闭环与业务终态红线：
  1. 新建/重排/体检须按 **`docx_edit` → `ui_audit_layout` → 按需 `ui_capture_visual`** 顺序核验；纯文本模型以 `ui_audit_layout` 为唯一版式依据，勿调截图；局部小改勿全篇 lint。
  2. 自检后再执行 `docx_edit` 会使旧自检结论失效，必须重走 `ui_audit_layout` 复检后方可宣称通过。
  3. `hostDiagnostics[]` 非空或 `highlights[].afterText` 缺失目标字段时禁称已修复；终态面向业务读者，**禁漏 `b_x_*`/`b_tbl_*` 等内部 ID**，禁编造或矛盾的能力声明，页码/页数/标题逐字对齐回执。
