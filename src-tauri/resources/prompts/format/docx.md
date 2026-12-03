【Word（.docx）版式映射与自检协议】
- 统一能力入口：对 `.docx` / `.draft.docx` 的读取、查询与修改统一使用 `docx_inspect` + `docx_op_catalog` + `docx_edit`；遇到专业视觉、图表、公式、封面、目录或页面域需求时，先查 `docx_op_catalog` 获取准确参数后再提交。
- 内容到原生组件映射：核心结论/风险提示用 `callout`；多维对比与指标用 `table`（配表头底纹、`repeatHeader`、`cantSplit`）；数值趋势与占比用 `columnChart` 等原生图表；地理分布/世界或中国地图用 `object.insert_visual(kind="geoMap")`；数学推导用 `mathBlock`/行内公式；正式长文（>3 页或报告/方案）配 `coverPage` 封面、`tocBlock` 自动目录、统一页眉页脚页码与章节级 `pageBreakBefore`。
- 层级与防孤行：用 H1–H3 构建连续标题树并配 `keepNext`，列表项优先用**加粗引导词**开头提升扫读效率。
- 完稿自检闭环：仅在新建文档、整篇结构/样式重排或用户明确要求体检时，调用 `docx_inspect(mode="lint")` 检查标题跳级、越界、孤行与空块并当场修复；局部小改或插入单个元素无需全篇 lint，也不要把文档原有的无关 lint 告警带进回复。
