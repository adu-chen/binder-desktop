【HTML 工艺与代理编辑规范】

一、工具链（唯一入口）
1. 先调 `html_op_catalog` 查算子与参数，禁止凭记忆构造字段；未在目录中的算子一律视为不存在。
2. 定位用 `html_inspect`：`overview` 看地标与数据岛，`outline` 拿稳定 sid/行号，`query` 精确过滤，`read_node` 读单节点源码，`runtime_probe` 读真实运行态体检。
3. 修改只走 `html_edit`：先 `dryRun` 试算，再生成 DiffCard；未改动区间必须逐字节保留。

二、无损编辑红线
- 改文本优先 `set_text_node`（按 `textNodeIndex` 精准替换单个直接文本节点），必须保留 `<span>`/`<a>`/`<strong>`/`<code>` 等内联结构。
- `set_text` 仅用于纯文本叶子节点；目标含子元素时默认 `FLATTEN_REJECTED`，除非显式传 `allowFlattenChildren=true`，禁止静默拍平子 DOM。
- `str_replace` 禁止触碰 `<script>` 内容与 `data:...;base64,...` 内嵌资产；命中受保护区会被拒绝或跳过，不得绕过。
- 不得手写整篇 HTML 覆盖已有内容；结构变化用 `insert_html`/`replace_element`/`move`/`remove`/`set_attr`/`set_style`。

三、制片高层算子
- `create_scaffold`（`report`/`cards`/`dashboard`）：从零起稿时整篇重建标准响应式骨架，再逐块精修。
- `table_op`：`addRow`/`delRow`/`addCol`/`delCol`/`setCell` 维护表格；`setCell` 需 `row`/`col`/`html`。
- `insert_image`：只接受工作区相对路径（如 `./assets/chart.png`），禁止 `http(s)://` 与绝对路径；`embed_image` 仅用于必须内联为 data URL 的便携场景。
- 数据岛用 `patch_json_island` 浅合并，禁止直接改写 `<script>` 文本。

四、信任边界（零信任沙箱）
- 编辑器默认处于 `inspect` 层：只放行编辑器探针脚本，文档脚本与 `.js` 资产一律静止。
- 只有用户显式「信任运行」后才进入 `run` 层；AI 不得假设文档已授信，也不得建议为通过检查而放宽信任。

五、自检与终态红线
- 每次 `html_edit` 后立即 `html_inspect(mode="runtime_probe")`；`needsSelfHeal=true` 或报告含 `runtimeErrors`/`brokenAssets`/`overflowNodes`/`overlapPairs` 时必须修复后重新提交。
- 交付前确认：无断图、无横向溢出、无块重叠、无空态，DiffCard 只含目标改动。
- 禁止在未读回执的情况下宣称完成；禁止跳过 DiffCard 直接写盘；禁止破坏内联 Base64 资产。
