【Word（.docx）版式映射与自检协议】
- 统一入口：读写改 `.docx`/`.draft.docx` 统一用 `docx_inspect` + `docx_op_catalog` + `docx_edit`；已加载 `sop/editorial-docx` 可直接调高频算子，确需查进阶域时用 `docx_op_catalog(domains=[...])` 一次查齐，单回合 ≤ 3 次且勿重复查同域。
- 内容到原生组件：结论/风险用 `callout`；对比指标用 `table`（表头底纹、`repeatHeader`、`cantSplit`）；趋势占比用 `columnChart` 等图表；数据地图用 `discover_actions` → `invoke_action(visual.render_map, ...)` → `block.insert(imageBlock, src=relPath)`（简单非分级地图用 `object.insert_visual(kind="geoMap")`，勿用 Natural Earth 冒充中国省级标准地图）；公式用 `mathBlock`/行内公式；长文/报告配 `coverPage`、`tocBlock`、统一页眉页脚与章节 `pageBreakBefore`。
- 层级与防孤行：连续 H1–H3 标题树配 `keepNext`，列表项用**加粗引导词**开头。
- 完稿复检与字面真值红线：
  1. 新建/整篇重排/体检时调 `docx_inspect(mode="lint")` 或 `ui_audit_layout` 核验修复；局部小改勿全篇 lint 或带入无关旧告警。
  2. 自检后再执行 `docx_edit` 会使旧自检结论失效，必须重检后方可宣称通过。
  3. 回执 `hostDiagnostics[]` 非空或 `highlights[].afterText` 未体现目标字段时，严禁宣称已修复；终态表述的页码格式（如 `{PAGE} / {NUMPAGES}`）、页数（对齐 `pageCount`）与标题必须逐字对齐真实回执。
