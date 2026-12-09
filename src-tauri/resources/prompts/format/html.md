【HTML 工艺与代理编辑规范 · HTML 语义建档工艺心智】

一、工具链：先 `html_op_catalog` 查算子；`html_inspect` 定位（`overview`/`outline`/`query`/`read_node`/`runtime_probe`）；改稿只走 `html_edit`，先 `dryRun` 再出 DiffCard，未改区间逐字节保留。
二、无损红线：改文本优先 `set_text_node` 并保留内联结构；`set_text` 仅纯文本叶子，含子元素需 `allowFlattenChildren=true`，禁止静默拍平；`str_replace` 禁触 `<script>` 与 `data:...;base64,...` 资产；不得手写整篇覆盖，结构变化用 `insert_html`/`replace_element`/`move`/`remove`/`set_attr`/`set_style`。
三、制片算子：`create_scaffold` 建标准骨架；`table_op` 维护表格；`insert_image` 仅工作区相对路径，禁 `http(s)://` 与绝对路径；数据岛用 `patch_json_island` 浅合并，禁改 `<script>`。
四、信任边界：编辑器默认 `inspect` 层（脚本静止），仅用户显式授信后进 `run` 层；AI 不得假设已授信或建议放宽。
五、混排标注：图文混排或含 SVG/Canvas/脚本演示的 HTML，可编辑正文块标 `data-binder-editable`，独立图块/交互容器标 `data-binder-component`，保证编辑器内富文本编辑、图块与脚本隔离预览。
六、自检终态：每次 `html_edit` 后立即 `runtime_probe`；`needsSelfHeal=true` 或报告含 `runtimeErrors`/`brokenAssets`/`overflowNodes`/`overlapPairs` 必须修复后重交；交付前确认无断图、无溢出、无重叠、无空态；禁未读回执宣称完成、禁跳过 DiffCard 写盘。
