# GenOffice 工作簿编辑审计与 Binder 接入方案

2026-11-23 · 参考研究 / 产品决策输入 · 范围为独立电子表格，重点是 XLSX。对照 GenOffice 本地提交 `004b8224` 和 Binder `565164a` 上的当前工作树。Binder 已有未提交的 AG、ED 等改动，本报告按磁盘上的实现判断。本文提出的接口、验收目标与阶段均为建议。

## 一、结论与立项条件

**建议有条件接入。** 最有价值的复用点是 GenOffice 把工作表坐标、类型化操作、按范围读取和原包补丁连成了一条可验证的链。Binder 已有文件授权、代理工具循环、Diff Edit 裁决和保存语义。两者可以在“模型提出操作，应用生成变更计划”处对接。网格引擎、工作簿状态、公式计算和二进制写回则需要专门实现或适配。工程瓶颈在写回保真与并发裁决，单独接出一个可输入的网格只能证明交互可行。

产品上建议先开放**新建工作簿和从原件创建可编辑副本**。双击已有 Excel 文件仍走 PRV；用户显式进入副本以后，手工与代理都操作同一个 ED 会话。这样可以先验证用户价值，并符合 Binder 已有的原件保护习惯。目前 APC §1、PRV 技术设计及产品级边界明确冻结 Excel 编辑，连“只编辑副本”也需要人类批准新增能力。之后再更新需求、模块契约和测试映射；当前 DOCX 活动 Scope 不承担此实现。[APC](../00_core/A-CORE-C-P-01_APC.md) · [PRV 技术设计](../01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md) · [原件与草稿决策](../01_modules/ED/A-ED-X-D-01_编辑器工具栏与状态栏决策.md)

## 二、GenOffice 怎样打开、构建、编辑和保存

| 环节 | 审计观察 | 对接时要保留的性质 |
|---|---|---|
| 打开与解析 | Rust 引擎提供会话式 Open、ReadRange、ReadFormulaCells、FindCells、Close 等命令。工作簿层读取 sheetId、名称与关系、保护与日期系统；工作表层流式扫描 XML，按行块索引，处理共享字符串、样式与共享公式。 | 保存源文件快照和部件身份。区分稳定 sheetId、显示名、A1 地址、实际值、公式文本、缓存结果及样式引用。 |
| 构建编辑器 | React 承载 Univer。导入文件可先建 workbook skeleton，再按范围装载；小表可常驻。空白/演示工作簿还有内存 adapter 与快照同步分支。导入和新建的历史所有者有差别。 | 切换工作表、滚动或切标签只改变视图。未加载、真正空白和已清空必须是三个可区分的状态。 |
| 手工编辑 | 原生网格处理输入和选择；功能区和对话框可经 runUiOps 调用公共执行器。编辑日志记录值、样式、结构和其他专门操作，程序化同步有抑制记录的路径。 | 监听输入法提交、粘贴、撤销与程序化回放。一次逻辑操作只入账一次。 |
| 计算 | 网格侧有公式执行、缓存回退和计算稳定等待。Rust 路径另有 IronCalc 常驻模型，复用已导入文件，撤销导致编辑集合收缩时重建。代码对 1904 日期系统跳过特定的陈旧缓存审计。 | 公式文本是编辑内容，显示值有来源和时效。跨表、共享公式、日期和未知函数都需要单独的验证样本。 |
| 保存 | renderer 把 journal 编成保存请求。主进程将会话 sheetId 解析为文件中的表和部件，针对打开时的快照规划变动。TS gateway 决定替换/新增/删除哪些部件，Rust 拼包，对无关条目保留压缩内容。校验前后清单后从同目录临时文件原子替换。 | 应同时检验目标磁盘版本、未触及部件以及已修改部件内部的语义。CRC 清单只能覆盖其中一部分。 |

源码入口：[解析协议](../../genoffice/apps/sheets/native/xlsx-engine/src/protocol.rs) · [工作簿声明](../../genoffice/apps/sheets/native/xlsx-engine/src/workbook.rs) · [流式索引](../../genoffice/apps/sheets/native/xlsx-engine/src/worksheet.rs) · [网格构建](../../genoffice/apps/sheets/src/renderer/univer-sync.ts) · [编辑日志](../../genoffice/apps/sheets/src/renderer/edit-journal.ts) · [重算](../../genoffice/apps/sheets/native/xlsx-engine/src/recalc.rs) · [保存编排](../../genoffice/apps/sheets/src/main/sheets-main.ts) · [写回与校验](../../genoffice/packages/xlsx-gateway/src/gateway/xlsx-package-io.ts)

**能力宽度。** 从 UI、DSL 和 gateway 可以分别追到值、公式、矩形写入、填充、复制、清空、格式、排序筛选、工作表及行列操作。条件格式、数据验证、保护、表对象、图表、图片、批注、透视表、切片器等有专门实现；应逐项区分“解析显示、创建、局部修改、原样保留”。例如改某个普通值时保住已有图表，与改图表来源、插行后自动维护图表引用，是三项不同的验收。工具栏出现控件不足以推断 Excel 的完整兼容性。[操作定义](../../genoffice/packages/xlsx-gateway/src/domain/workbook-dsl.ts) · [执行器](../../genoffice/apps/sheets/src/renderer/op-executor.ts) · [OOXML gateway](../../genoffice/packages/xlsx-gateway/src/gateway/xlsx-gateway.ts)

**构建新文件有两种不同语义。** CLI 的 createXlsx 从 blankWorkbook 起步，把工作表、行数据及所需编辑写成新包。桌面代理的 create_document 导出 XLSX/CSV 时会等公式稳定，然后序列化指定工作表的显示网格；对未完整加载的文件表有拒绝路径。这条导出链适合交付值表，会丢失工作簿级语义。Binder 的“创建可编辑副本”应复制或保留原包；“从零建表”应先建立合法空包，再经普通工作簿操作写内容和公式。[CLI 新建](../../genoffice/packages/cli/src/commands/create.ts) · [桌面代理导出](../../genoffice/apps/sheets/src/renderer/ai/create-document.ts)

**性能设计。** GenOffice 同时预算值单元格数、存储单元格数和矩形覆盖面积。举例，公式常驻分支上限为 5 万个存储单元格，并需满足完整装载条件；完整装载另受 100 万值格、200 万存储格、1000 万矩形格限制。稀疏表的最后一个单元格很远，按矩形展开仍可耗尽内存。这里的数字是上游分流参数，Binder 的 WKWebView 必须独立测量。[装载决策](../../genoffice/apps/sheets/src/renderer/load-budget.ts) · [上游阈值](../../genoffice/apps/sheets/src/renderer/app-constants.ts)

## 三、GenOffice 的代理编辑实际如何执行

1. **读上下文。** createWorkbookSkill 向 AgentLoop 注册上下文构建、工具与结果检查。模型能取得当前工作表、选择和规模，再用 read_range、read_cells、find_cells、aggregate_range、read_formats、read_sheet_features 和公式前驱/后继查询缩小范围。read_range 上限 2000 格，复杂操作指南按需加载。这样可以回答“合计是否覆盖最后一行”，无须把整表提交模型。[技能入口](../../genoffice/apps/sheets/src/renderer/ai/workbook-skill.ts) · [工具与预算](../../genoffice/apps/sheets/src/renderer/ai/tools.ts)
2. **由模型描述操作，由程序规划。** propose_operations 接收摘要和非空操作数组，用 Zod 验证 workbookOperationSchema，随后校验模型不可见的遮蔽范围。规划器再检查目标、装载条件和操作约束。导入文件按 sheetId 读取当前单元格，生成包含 transactionId、baseRevision、cellChanges、formatChanges、structuralChanges 等字段的 ChangePlan；小范围可展开，批量填充等仍保留为范围操作。本地 deterministic planner 仅处理少数固定句式，通用代理能力来自工具循环与 DSL。[工具执行](../../genoffice/apps/sheets/src/renderer/ai/tools.ts) · [计划](../../genoffice/apps/sheets/src/renderer/plan-operations.ts) · [导入表变更计划](../../genoffice/apps/sheets/src/renderer/lazy-plan.ts) · [固定句式规划](../../genoffice/apps/sheets/src/ai/deterministic-planner.ts)
3. **应用于当前工作簿。** App 的 autoApplySafePlan 先提交活动输入框，随后自动应用内容、格式与结构操作。导入工作簿共用功能区的执行器和日志，前置检查后把命令合并进一次 undo batch；空白分支通过 adapter 持有版本和撤销。导入表的 planStillMatches 对逐格修改比较原值或原公式，公式重算得到的显示值不构成冲突。格式、结构和保留为批量的范围没有逐格 before 校验。[自动应用](../../genoffice/apps/sheets/src/renderer/App.tsx) · [冲突检查](../../genoffice/apps/sheets/src/renderer/lazy-plan.ts)
4. **失败语义与回读。** schema 或规划阶段拒绝，整批尚未执行。执行器的异常路径却可以返回 partiallyApplied，超出撤销预算还可能返回 undoDropped。不能把“一个撤销单元”视作事务原子性。成功后工具回读公式结果，对填充、复制或移动抽查目标角点；这能发现部分执行或公式错误，但不能证明整块数据正确。verifySheetsResponse 的专门检查针对“声称已选中”的回复，覆盖面也有明确边界。[执行失败分支](../../genoffice/apps/sheets/src/renderer/op-executor.ts) · [写后回读](../../genoffice/apps/sheets/src/renderer/ai/tools.ts) · [回复检查](../../genoffice/apps/sheets/src/renderer/ai/response-verify.ts)
5. **外部代理。** 桌面 MCP bridge 等待网格就绪，串行调度读取、dry run、应用和保存，以 requestId 关联结果；修改落在与内置代理相同的实时执行器。文件级 CLI 另有工作簿命令。Binder 已有自己的 Agent Loop，适合借用按范围读和类型化计划；另开一条绕过 DE 的 MCP/CLI 写文件路径，会与未保存的编辑会话产生分歧。[桌面 MCP](../../genoffice/apps/sheets/src/renderer/mcp-bridge.ts) · [CLI 文件操作](../../genoffice/packages/cli/src/commands/sheet.ts)

## 四、Binder 现状与匹配度

| 边界 | Binder 当前行为 | 匹配度与接入成本 |
|---|---|---|
| 文件读取与预览 | XLSX/XLS 经 PRV 路由到 DOC 的 calamine；每张表返回名称和字符串行列，最多 5000 行 × 256 列，CSV/TSV 走前端文本解析。TablePreview 按行生成 HTML，可切表、复制。 | **预览入口可沿用，编辑数据模型匹配度低。** 限额发生在读取 worksheet_range 后，无法当作大表流式读；结果缺原始坐标起点、类型、公式与格式。 |
| ED 会话 | 编辑按路径持有 LogicalState、脏态与版本。保存全部区分活动标签及后台会话，按 editFormat 选择保存实现。 | **生命周期匹配度高，内容契约低。** 需要 workbook 会话句柄、版本和 journal；后台保存、切标签、重启都不能依赖挂载中的网格或把 ZIP 放进字符串 content。 |
| AG 授权与快照 | 工具注册按能力和 ExplicitEditTargetSet 授权。propose_edit 先验证目标再生成 ChangeProposal。已有 list_tables / table_ops 依赖富文档快照、sessionVersion/contentHash、tableId/fingerprint 和动态能力。 | **授权和失效机制匹配度高，地址与操作不通用。** 文档内嵌表格通过节点锚定。工作簿需要 sheetId、矩形、值/公式以及跨工作表引用。两种 schema 应分开路由。 |
| DE 裁决 | 活动/已开会话可先把 pending 预览投射到 LogicalState，接受后待保存；保存有效 pending 也可确认裁决。无 LogicalState 的后台路径有单独接受与落盘流程。卡片允许多批并存、过期和拒绝。 | **裁决语义匹配度高，冲突与预览表示需要扩展。** 现有投影以文本或结构载荷、块锚为主；整表 before/after 字符串、按块判断重叠都不够。 |
| DOC / WS 持久化 | 已有工作区路径边界、保存、基线及历史机制；DOC 的表格入口只提供值预览。 | **基础设施部分匹配。** XLSX 需要保留原包、选择性补丁、二进制版本和可恢复的提交。文本写盘路径不能承载。 |

Binder 源码：[PRV 路由](../../src-tauri/src/prv/routes.rs) · [DOC 值投影](../../src-tauri/src/doc/table_preview.rs) · [HTML 网格](../../src/components/prv/TablePreview.tsx) · [ED 会话和保存](../../src/services/edService.ts) · [工具授权](../../src-tauri/src/ag/tool_registry.rs) · [文档表操作校验](../../src-tauri/src/ag/edit_table_runtime.rs) · [AG 投影](../../src-tauri/src/ag/edit_projection.rs) · [DE 前端分流](../../src/services/deService.ts) · [DE 后端生命周期](../../src-tauri/src/de/lifecycle.rs)

**现有样本说明了差距。** 对仓库自带的工具栏对照工作簿作了只读 ZIP/XML 检查。三个工作表分别有 1698、373、634 个带样式引用的单元格，分别有 55、60、151 个合并区域，均无公式。即使只改一个标题，值矩阵重建也无法恢复这 266 个合并区域。该文件适合作为保存保真的首个样本；公式验收必须另选文件。[样本](GenOffice-工具栏与状态栏对照表-2026-11-10.xlsx)

## 五、建议架构与路线选择

| 路线 | 收益 | 制约与判断 |
|---|---|---|
| 扩展 TablePreview 或将整表转换成富文档 | 简单值表很快能演示 | 输入时已丢失格式、公式和包关系。仅适用于明确的值表导出。 |
| 整体嵌入 GenOffice Sheets 或让 CLI 接管写盘 | 最快获得参考功能的演示 | Electron 主进程、preload、Node 文件 IO、Univer 历史、代理自动应用都与 Binder 的 Tauri/DE 边界相交；后台 CLI 也读不到手工未保存内容。适合做行为对照。 |
| **ED 接入 Univer，DOC 持有 XLSX，AG/DE 接入工作簿操作** | 保留成熟网格和上游测试思路；手工、代理共享会话与写回，原件可保护 | **推荐原型路线。** 拆出浏览器可用的 DSL 与坐标逻辑，先移植必要的原包补丁切片。高级功能随保真与性能证据开放。 |

**移植边界。** GenOffice xlsx-gateway 是私有 workspace 包，声明无 Electron、无 Univer，但它的生产拼包适配器直接导入 node:fs、node:crypto、临时目录。Rust xlsx-engine 含索引、重算、流式 archive patch；完整的语义补丁规划仍在 TypeScript。仅复制 Rust crate 会缺写回逻辑，把整个 gateway 放进 WebView 又缺宿主 API。建议 DOC 先用隔离 Rust crate 包装会话读取、部件定位和最小值/公式补丁，将上游输入输出样本作为一致性基准；前端仅保留可移植的类型与视图。独立 sidecar 是引擎隔离备选，要另外验证进程恢复、签名、包体和 IPC 开销。上游与 Binder 的 calamine/zip 版本不同，应先验证兼容与构建体积。引入源码时逐包核对 LICENSE、NOTICE、依赖及素材清单。[gateway 声明](../../genoffice/packages/xlsx-gateway/package.json) · [Node IO 边界](../../genoffice/packages/xlsx-gateway/src/gateway/xlsx-package-io.ts) · [引擎依赖](../../genoffice/apps/sheets/native/xlsx-engine/Cargo.toml) · [Binder 依赖](../../src-tauri/Cargo.toml) · [上游 NOTICE](../../genoffice/NOTICE)

### 从一次代理修改看模块如何协作

假设用户要在“销售”表的 D2:D101 计算数量乘单价，同时手工改了 B7，尚未保存。以下接口名表达建议职责。

1. **WS / DOC 打开。** 由工作区相对路径建立可编辑副本，绑定源包摘要、工作簿会话和稳定 sheetId。ED 挂载网格，只请求可视范围；用户的 B7 进入会话增量，版本递增。DOC 提供“基线 + 当前增量”的一致读取视图。
2. **AG 定位。** 沿用授权目标集。工作簿概览只返回表、范围、选择及能力；代理先读表头和少量样本，确认数量和单价列。读回应明确 raw value、formula、display、计算状态、版本和是否截断。对只读/保护区在方案生成前给出原因。
3. **生成建议。** 在既有 propose_edit 中按目标类型暴露拟议的 workbook_ops。模型表达“在 D2 写 =B2*C2 并向下填充”，运行时校验 sheetId、矩形、边界、保护及成本，按相对/绝对引用规则编译。首版若尚未支持填充，只开放明确指定公式的小范围批次。由后端生成操作 ID、基线、影响范围和供审阅的样本，不让模型上传完整 ZIP 或任意脚本。
4. **DE 预览及裁决。** 在隔离增量上完整试运行，用一次版本交换发布有效预览；卡片显示表名、D2:D101、100 个目标、首末公式，以及能验证的计算结果。若用户随后又改 D7，重叠建议过期或要求重新规划；改 F7 可保留。若改 B7，公式可随依赖重算，依赖旧 B7 算出的固定值提案则需要重验。首版可用整会话版本保守失效，之后再细化读写范围。拒绝仅移除该提案效果，保留手工 B7 与其他有效卡片。有效 pending 的保存遵循 Binder 现有裁决规则。
5. **ED / DOC / WS 提交。** 每路径串行，保存固定版本的 journal 到同目录临时 XLSX，重新解析校验后复核目标版本并替换；快照、时间轴与裁决效果使用提交 ID 协调。磁盘满或冲突时保留 dirty 和未落盘状态；保存中产生的新修改留在下一版 journal。相同事务重试按 ID 去重，崩溃恢复时以文件摘要判定替换是否已发生。对未打开的工作簿，首版建议先建立可恢复会话后再预览，沿用已有 BDocx 的受控方向。
6. **返回证据。** 工具回执分别标记“已生成建议、已预览、已接受、已写盘”；预览可读到 B7 手工值算出的结果。对不支持的函数保留原公式，返回“缓存值 / 待重算 / 未知”，防止代理把旧数值当作已验证结论。

### 首版能力与发布顺序

| 阶段 | 交付范围 | 进入下一阶段所需证据 |
|---|---|---|
| 产品决策与技术试验 | 确认可编辑副本与新建的产品入口。真实 WKWebView 中挂载最小网格，用 Rust 打开现有样本，只改一格后重开。 | 原件哈希不动，目标格正确，三个工作表和 266 个合并区域保留；中文输入、粘贴、滚动和文件大小开销实测。失败先定位网格或写回层。 |
| 人工编辑闭环 | 首批普通 XLSX，新建/打开副本、切表、原类型值、有限矩形粘贴、清空、撤销、保存全部。既有公式和样式要保留，保护区及无法安全改写的目标拒绝。 | 前后台保存、切标签、外部修改、磁盘满、保存期间继续输入及重启恢复通过。文本编号 00123、布尔、日期、空串与删除分别验证。 |
| 代理闭环 | 接入概览、范围读、值/公式建议、矩形审阅、拒绝/接受及写后回读。先开放经过验证的公式子集。 | 同一操作经手工与代理得到相同的文件语义；批次中途失败零可见残留；重试不重复；拒绝不抹去后置手工编辑；授权范围外不能写。 |
| 扩容与高级编辑 | 根据性能证据开放大表、填充、格式、排序与结构变更。CSV/TSV 单独定义编码、引号、空值和公式语义。XLS、XLSM、加密、签名及复杂对象按能力矩阵开放。 | 插删行必须验证跨表公式、合并、名称、表和图表引用；读取支持、原样透传、可编辑、另存格式逐项验收。无法保证的文件继续走只读入口。 |

## 六、怎样验证“高效稳定”

- **语料与保真。** 用现有对照表覆盖样式与合并，再准备跨表公式、共享公式、数组/溢出、1900/1904 日期系统、空洞、保护、批注、图表和带未知扩展的工作簿。对无操作另存和单格改写分别核对包清单及未触及部件内容；同一被改 worksheet 内的兄弟节点也要做语义比较。最后用独立表格应用重开，检查是否提示修复、显示与重算是否正确。上游 22/22 指标只覆盖其特定 styled fixture。[上游样本记分表](../../genoffice/scripts/xlsx-roundtrip-accuracy-scorecard.md) · [共享公式端到端用例](../../genoffice/e2e/sheets-paste-shared-formula-save.spec.ts)
- **性能。** 固定首发机型与 WKWebView 版本，至少分小表、10 万有效格、多表公式、百万行稀疏四组。记录冷开至首个可编辑视口、输入至绘制、10×1000 粘贴、保存耗时、峰值 RSS、IPC 请求次数与字节数，区分冷/热缓存。建议首轮目标为 10 万有效格样本首屏 p95 ≤ 2 秒、普通输入 p95 ≤ 50 毫秒；这些是待校准的目标，尚无 Binder 实测。大表若不能在预算内完整编辑，应显示范围与能力限制，避免误将未加载数据写成空值。
- **事务与代理。** 构造两张 pending 卡片重叠、不同标签同路径、旧版本回执晚到、计划第 N 项失败、重算失败、保存与关闭并发、写临时包后中断、替换成功后状态回执丢失。验收以重开后的文件、会话增量及 DE 状态三方一致为准。按读写区域和摘要回传结果，批量操作只返回计数、抽样与异常；全量正确性由确定性校验器承担。
- **测试归属。** DOC 负责解析/写回与语料，ED 负责网格、可见区域、输入和后台保存，AG 负责授权、快照和工具契约，DE 负责裁决与重叠，WS 负责路径、基线、原子替换与恢复。实施前登记功能归属、直接消费者和测试选择路径；上游用例移植后要从 Binder 的正常打开、编辑及保存入口执行。

**本轮证据边界。** 已核对本地源码、测试用例及一个真实 XLSX 的包内结构。未运行 GenOffice 桌面、代理模型回合、跨应用重开、Binder 工作簿原型或性能基准。源码能支持架构可行性判断；交互兼容、公式正确率、内存上限和往返保真仍需以上实验确定。

变更记录 · 2026-11-23 · 首版，记录 GenOffice 编辑与代理实现、Binder 架构匹配和分期建议。
