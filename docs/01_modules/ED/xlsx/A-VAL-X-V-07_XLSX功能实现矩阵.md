---
文档编号：VAL-X-V-07
文档状态：A
负责模块：ED、DOC、WS、AG、DE、PRV
文档职责：记录 Binder 桌面 XLSX 正常入口的实际可用能力、验证证据及下一次验收位置
上游约束：REQ-CORE-021、SYS-I-P-05、XLSX G1 D1–D3
直接承接：工作簿开发计划 W1–W6 与 G1 验收 A1–A10
使用边界：只记录独立 XLSX 工作簿；文档内嵌表格、GenOffice 上游和 PPTX 内嵌工作簿另行验收
变更要求：每次工作包交付同步核对相关行、权威需求、设计映射与实际验证
---

# Binder XLSX 当前功能实现矩阵

基线为 2026-11-23 本地工作树，HEAD 为 565164a，含在途设计与源码变更。**当前可用入口是只读值预览。** 下表“待接入”表示目标和验收已写入设计，在 Binder 工作簿正常入口尚无对应实现；“有通用机制”表示能找到其他格式的可复用入口。测试结果与真实窗口、外部 Excel 验收分别记录。[产品流程与 A1–A10](../../../research/binder-xlsx-g1-2026-11.md) · [操作与状态协议](../../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)

| 能力 | 当前状态与用户可见行为 | 当前证据或待接线处 | owner / 下一验证 |
|---|---|---|---|
| 01 文件树打开原件 | 已有只读路由，XLSX 可点击，显示预览标志，行内不提供编辑按钮 | FileTreeNode、WorkspaceUI 组件测试 | WS/PRV · A1，待真机确认 |
| 02 读取单元格 | 已实现值投影。整数、布尔、空白和文本转字符串，预览缺少类型化编辑所需的原始信息 | prv.table_data、xlsx_to_sheets、cell_value_projection | DOC · A1；W2 加类型化读取 |
| 03 多工作表 | 已实现按表名列标签、切换当前表；显示 HTML 网格，可选择文本。跨格复制的桌面表现待测 | TablePreview 源码；本轮未运行真实窗口 | PRV · W1 对照 |
| 04 大表与空表 | 每表输出最多 5000 行、256 列，显示截断提示；解析范围后才截断。非视口分页 | table_preview、TablePreview；实际峰值内存未测 | DOC/PRV · W1 基准 |
| 05 错误与加载 | 有加载态、读取失败提示、空表提示；缺失文件返回解析错误 | parse_failure_is_explicit 通过；UI 错误呈现据源码 | DOC/PRV · A1 |
| 06 工作区新建 XLSX | 待接入。目标为用户命名的合法空包，创建后即进入 ED | 文件树、新建命令和 WS 文件创建 | WS/DOC · W2，A2 |
| 07 创建副本与重开 | 待接入。文件树和标签菜单建同目录 *.draft.xlsx；重名不可覆盖；未知身份只读 | WS 产物登记与 ED 路由待建；现有 DOCX 路由限定文档类型 | WS/ED · W2–W3，A1/A2 |
| 08 手工输入和切表 | 待接入。需要区分前导零文本、数值、布尔及清空，提交中文输入法组合；每张表持有稳定标识 | W1b：A1 预编辑保持空，确认“报价”后一次值变更。真人候选操作、类型化输入和切表待验 | ED · W1/W3，A3 |
| 09 矩形复制粘贴 | 待接入。要求矩形数据一次提交，越界整批失败 | W1b：WKWebView 原生 paste: 将 TSV 一次写入 B2:C3；Tauri 快捷键和整批越界拒绝待验 | ED/DOC · W3，A3 |
| 10 撤销/重做 | 待接入。包含整次粘贴和已接受提案，切表后仍按会话操作 | W1b：Cmd+Z/Y 整块恢复四格，保留 A1；共享会话日志待接入 | ED · W3/W5，A3/A5 |
| 11 基础公式 | 预览可呈现文件提供的结果；同表引用、四则、SUM 的输入与重算待接入；缓存过期需可识别 | DOC 预览仅读 Data；G2 定义公式与结果状态 | DOC/ED · W4，A4 |
| 12 未改对象保真 | W1a 测试态已对普通 inlineStr 单格作原包局部改写，三表样本的 266 个合并区域和 2705 个样式引用保留。生产保存待接入 | DOC 试验与独立 XML 比对；Excel 重开待验 | DOC · W1/W2，A9 |
| 13 前后台保存全部 | 有按路径保存通用机制；工作簿固定版本写回缺失 | edService.saveAllOpenDocuments、workspace/save.rs | ED/WS · W2/W3，A6/A8 |
| 14 AgentEdit 授权与读范围 | 有目标授权机制；按 sheetId、区域与版本读取未保存输入待接入 | AG tool_registry、显式授权目标集；工作簿读取 IPC 待接入 | AG/ED · W5，A4/A7 |
| 15 值/公式/清空提案 | 有 propose_edit 与文档表 TableOps；独立工作簿操作、预算与整批试算待接入 | AG AgentEditOperation 和实际投影分支 | AG/DOC · W5，A4/A7 |
| 16 表内预览与裁决 | 有 Diff Edit pending/接受/拒绝路由；工作簿范围投影、只撤回提案及保留后续输入待接入 | deService、DE 生命周期；无 XLSX 卡片运行证据 | DE/ED · W5，A5/A6 |
| 17 过期与外部冲突 | 有通用基线校验；XLSX 的旧版本失效、另存副本、放弃后重载待接入 | SYS-I-P-05 对应错误与恢复动作 | WS/DE · W5/W6，A5/A8 |
| 18 原子写回与故障恢复 | 待接入。需覆盖磁盘满、替换后回执丢失、写入中再次编辑、时间轴幂等 | WS 文件提交与时间轴机制可复用；未做 XLSX 故障注入 | WS/DOC · W2/W6，A10 |
| 19 高级编辑 | 首版延期。样式修改、结构变更、排序、图表编辑逐项另验；现有对象透传需单验 | D2；上游有相关操作，Binder 尚无工作簿写路径 | DOC/ED · 后续能力评审 |
| 20 Excel 互操作与性能 | W1a 副本经 LibreOffice Calc 重开并读回 E3。Microsoft Excel 修复提示、视觉布局及网格性能待实测 | W1b：首行索引 0→80→0，值变更计数保持 4；试验入口 JS 5.93 MB，真实性能待测 | DOC/ED/WS · W1/W6，A9 |

### 证据索引

- 只读路由、HTML 网格和 Rust 值投影分别见[文件树](../../../../src/components/ws/FileTreeNode.tsx)、[预览组件](../../../../src/components/prv/TablePreview.tsx)、[数据服务](../../../../src/services/tableData.ts)、[预览路由](../../../../src-tauri/src/prv/routes.rs)及[解析和两项单测](../../../../src-tauri/src/doc/table_preview.rs)。
- 共享机制的依据见[ED 保存](../../../../src/services/edService.ts)、[代理操作枚举](../../../../src-tauri/src/ag/edit_types.rs)、[AG 授权](../../../../src-tauri/src/ag/tool_registry.rs)、[DE 裁决](../../../../src/services/deService.ts)、[WS 保存](../../../../src-tauri/src/workspace/save.rs)。产品能力注册表已有多格式预览和工具栏条目；其聚合状态不能替代工作簿编辑验收。[注册表](../../../../.governance/product-capability-registry.json)
- 本轮执行三个前端测试文件，合计 65/65 通过，包含 XLSX 识别、文件树只读标志、行内编辑入口限制，也包含其他格式的用例。Rust 定向运行 doc::table_preview::tests，值投影和失败路径 2/2 通过。两组结果不覆盖 XLSX 写回、实际 Excel 重开及性能。[预览服务测试](../../../../src/services/prvRuntime.test.ts) · [工作区组件测试](../../../../src/components/ws/WorkspaceUI.test.tsx) · [工具栏测试](../../../../src/components/prv/PrvToolbar.test.tsx)

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-23 | 原记录 | 首版：按用户入口盘点当前实现与证据，并登记 W1–W6 验收归属。 |
| 2026-11-23 | 原记录 | 第 12、20 行加入 W1a 测试态证据；见[执行记录](../../../../.governance/issues/XLSX-W1-ROUNDTRIP-01.md)。W1b 网格和桌面编辑均未验收。 W1a 定向 4/4 通过，隔离工作树整体 test:related 与治理审计未通过。独立 Excel 验收、三项 ZIP external_attr 差异及无关基线失败详见执行记录。 试验代码位于独立分支 codex/xlsx-w1a，提交 d758357。 |
| 2026-11-23 | 原记录 | W1b ·  · 第 08–10、20 项已补入原生 WKWebView 试验证据。独立页面构建及类型检查通过，test:related 与治理审计未通过；状态为 BLOCKED。见[执行记录与复验步骤](../../../../.governance/issues/XLSX-W1B-GRID-01.md)。 |
| 2026-11-24 | 归档修订 | 整理治理文档记录和格式专题引用。 |
