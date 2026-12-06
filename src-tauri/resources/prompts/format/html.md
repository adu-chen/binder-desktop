【HTML 语义建档工艺心智】
- 语义结构：使用 <body><main>...</main></body> 作为文档根容器；正文严格使用 h1–h3、p、ul/ol、table、blockquote、small 表达逻辑层级，禁止用空段落凑间距或无语义 div 堆砌正文。
- 图文与交互混排：图文并茂或含 SVG/Canvas/脚本演示的独立 HTML，给可编辑正文块标注 data-binder-editable，给每个独立图块或交互演示容器（如 <figure>/<section>）标注 data-binder-component，使正文在编辑器内可直接富文本编辑、图块与脚本在隔离预览区稳定运行。
- 数据地图：先 `discover_actions` → `invoke_action(visual.render_map, {...})` 生成地图资产，再用 `html_edit` 的 `embed_image`（`sid` / `position` / `sourceRelPath`）内联插入；需要悬浮/缩放/图例筛选时传 `interactive:true`，改用 `embed_html_asset`（只接受 `.binder/assets/` 下 `.html` 片段）。不要手写 Base64、远程图片地址或外部地图链接。中国省级地图不内置（合规原因）。
- 视觉与数据：长文按节分段控制阅读节奏，对比/清单优先结构化为 table 或列表，样式保持克制内聚并维护块锚点稳定。
