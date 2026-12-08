---
文档编号：SYS-I-P-05
文档状态：A
负责模块：SYS
文档职责：工作区标准 XLSX 可编辑产物在 WS、DOC、ED、AG、DE 间的会话、操作、裁决与提交协议
上游约束：REQ-CORE-021、REQ-WS-012、REQ-DOC-007、REQ-ED-029、REQ-AG-018、REQ-DE-010
直接承接：BR-WS-DATA-004、BR-DOC-DATA-004、BR-ED-DATA-011、BR-AG-DATA-014、BR-DE-DATA-004
使用边界：Phase 1–3 已落地实现映射（见 §2.1）；外部 Excel 互操作、10k 行性能与故障注入仍待 Phase 2 手工验收
变更要求：产品范围变化回到 G1；写入及裁决语义变化须复核 A1–A10
---

# 标准 XLSX 工作簿协议

首版能力和 A1–A10 步骤见[G1 验收表](../../../research/binder-xlsx-g1-2026-11.md)。WS 通过工作区身份记录区分原件、新建与显式副本，原件只读。后端以 workspaceId 与产物 ID 定位同一 ED 会话；路径只用于授权、定位及持久化。前端 Univer 是 W1 候选，负责视口、选择和输入。DOC 负责 OOXML 语义和计算；WS 是文件提交者。网格撤销与后台保存共享后端事务日志。

## 1. 数据与版本

| 对象 | 必需信息及约束 |
|---|---|
| 工作簿身份 | workspaceId、产物 ID、目标相对路径、来源、新建或副本、磁盘基线摘要。文件树内重命名更新登记；身份未知或冲突转只读。拒绝指回原件的符号链接/硬链接目标 |
| 会话 | sessionId、会话世代、内容 revision、持久化 revision、当前磁盘基线；重开更换世代。每个手工事务或已接受提案推进内容版本，选择、读取和重算仅更新视图 |
| 单元格 | sheetId、零基行列、可选样式引用；值区分空白、文本、有限数、布尔、错误；公式另存原文与结果状态（可验证／原文件缓存／待重算／错误）。日期保留数字及 number format、工作簿日期系统 |
| 计划与预览 | planId、幂等请求 ID、世代、baseRevision、操作列表、目标矩形、样本、影响数、可见预览版本。工作表名用于显示；实际定位使用稳定 sheetId |
| 保存记录 | commitId、产物 ID、冻结 revision、预期旧摘要、候选新摘要、临时包及提交状态。记录持久化并按相同 ID 关联历史、裁决效果 |

## 2. 接口、状态与异常

| 调用与所有者 | 输入 → 成功输出 | 必须处理的拒绝或重试 |
|---|---|---|
| WS 创建、复制、打开 | 工作区＋相对路径＋意图 → 目标身份、会话、表目录、能力 | 创建使用排他语义；同名须复用已登记副本或改名。非法包、路径逃逸、加密及签名文件不能进入可写路径 |
| ED/DOC 范围读 | 世代＋revision＋sheetId＋矩形＋预算 → 类型化结果、已加载区域、截断信息 | 未加载须补读或报告，不解释为空格。响应携带版本，客户端丢弃晚到响应 |
| ED 手工事务 | requestId＋基线＋类型化操作 → 新版本及受影响视口 | 同键同负载返回首次回执，同键异负载报冲突。先检查尺寸、保护、公式子集，再一次提交。输入法组合结束后才能快照；无法提交时提示完成输入 |
| AG 目录与观测 | `xlsx_op_catalog`（域/关键词 → ready/planned 算子目录）；`xlsx_inspect`（0-based＋sheetId＋范围 → 会话优先快照、L1 诊断、只读原件 `draftGuidance`）；`xlsx_lint`（全表体检 → 公式错误/合并重叠/图表源/CF-DV sqref） | 未 ready 算子不得宣称可用；`truncated=true` 必须如实说明覆盖范围；只读、不推进 revision；禁对 `.xlsx` 走 `read_doc` |
| AG 编辑提案 | `xlsx_edit`（relPath＋summary＋operations → 单草稿事务＋单张 DiffCard＋瘦身回执）；算子覆盖 cell/style/merge/layout/filter/chart/cf/dv/page/data.replace|sort|dedupe；`sheet.add/rename/delete/duplicate` 走 `workbook.manage_sheet`（S1） | 复用 ExplicitEditTargetSet；每批完整试算；预算超限、同表双数据算子、未 ready 算子、只读原件、过期版本、非法公式均整批拒绝；禁止代理直写文件 |
| DE 裁决 | planId＋预览版本＋动作 → 裁决状态及内容版本 | 错误世代或过期基线返回重新生成提示。重复接受/拒绝返回终态，不能重复应用 |
| WS 保存与恢复 | commitId＋冻结版本＋预期摘要 → 已保存版本、摘要及剩余脏态 | 发生外部变更返回另存/放弃后重载。失败保留手工和已接受增量；同一提交的晚到回执不能清空新版本 |

例：读取“销售”B7、C7 得到 3、10；提案写 D7 公式 =B7*C7。概览与读范围必须来自同一会话世代；预览回执返回 D7 的原内容、公式、计算状态和可验证时的 30。原始公式与格式化显示分开传输。文本类型中以等号开头的字面量仍按文本写入。

### 2.1 Phase 3 实现映射（2026-12-07）

| 能力 | 实现入口 | 不变量与边界 |
|---|---|---|
| 算子目录 | `xlsx_op_catalog` | 每个算子带 `status/available/implementedBy`；目录与真实能力不一致视为缺陷 |
| 只读观测 | `xlsx_inspect` | 0-based + 稳定 `sheetId`；会话优先（含未保存草稿），无会话回退磁盘；`effect=fs`，不推进 revision |
| 全表体检 | `xlsx_lint` | 公式错误值/错误文本/`#REF!`、合并区重叠、图表源空或越界、CF/DV sqref 非法；单次格数与诊断条数有上限，截断显式 |
| 批量编辑 | `xlsx_edit` | 一次调用 = 单草稿事务（单 revision/journal）+ 单张 DiffCard；`ops` 为 `cellPatches` / `mergeDelta` / `layoutDelta` / `structureCheckpoint` 统一 journal 算子 |
| 结构变更 | `workbook.manage_sheet`（S1 动作） | 不并入草稿事务：结构变更需重写 workbook 字节并建立 `StructureCheckpoint`，与草稿预览模型不同；独立确认与回滚 |
| 视觉导出 | `xlsx_export_visual`（前端） | 选区矢量 SVG / 图表 PNG；不写工作区、不改变会话；DOCX 自动嵌入未纳入 |

**Why 结构变更不并入 `xlsx_edit`**：`sheet.*` 会重建 workbook 部件并推进结构检查点，若伪装成普通补丁，DiffCard 会显示“已预览”但接受前结构并未真实可写；因此保留独立 S1 动作，目录以 `implementedBy: invoke_action:workbook.manage_sheet` 如实标注。

**状态转换（2026-11-27 人类裁决统一口径）。** 原生 `.xlsx` 保持只读，新建或显式派生的可编辑副本为 `BXlsx`（`TERM-DOC-007`，`*.draft.xlsx`）。`clean → 手工提交 → dirty`；代理提案的 Diff 预览**直接写入 `LogicalState` 并置脏**（与 `BDocx` / `BPptx` 统一为 `diffStrategy = logical_state_preview`），挂载可裁决 `DiffCard`。用户显式接受只裁决 `DiffCard` 而不直接写盘；用户显式拒绝则回滚对应 `LogicalState` 变更；显式保存有效 pending 预览视同先确认接受，随后原子写入 `DiskState`。保存失败保留脏态与修改内容。后台标签同样按路径经 `SessionAdapter` 取得会话；未打开的 `BXlsx` 经无头 `LogicalState` 承接并在打开时无缝升为 UI 标签。

**计算。** 同表引用、四则及 SUM 走经语料比对的单一计算路径。跨表、共享/数组、动态溢出、外部引用及未知函数保留原公式并标识缓存来源。编辑输入会使可能受影响的缓存失效。不能验证作用域与缓存安全时拒绝该次写入并保留当前会话。W1 校验包补丁；W4 才决定可代表新计算结果写回的函数和数值误差测试集。

**保存与故障。** 先提交活动输入，冻结版本 V；DOC 从源快照复制未触及部件，只修改计划内的 XML 并重读核验。WS 按目标串行，在同卷创建临时包、同步文件、重核外部版本、替换目标并同步目录；G2 实现核对 macOS 协调写入与外部非协作写者的竞争窗口，无法可靠判定时走另存。恢复时目标等于新摘要则补记历史，等于旧摘要则保留待保存增量，两者皆非则提示冲突。恢复过程不重做已接受的同一批次。V 后提交的手工修改保留为 dirty。

## 3. 验证与 W1 实施提案

| 需求与规则 | 首次证明点 | 后续验证 |
|---|---|---|
| REQ-DOC-007 / BR-DOC-DATA-004 | W1 在真实三表样本副本改一个普通格；核对目标、266 个合并区域、样式引用和无关部件，独立 Excel 重开无修复提示 | W2/W4 扩大类型与公式语料；A2、A9 |
| REQ-ED-029 / BR-ED-DATA-011 | W1 最小实际 WKWebView 网格：中文输入提交一次，矩形粘贴、滚动、撤销实测，记录包体和输入耗时 | W3/W4 会话、后台保存与重算；A3、A4、A8 |
| REQ-WS-012 / BR-WS-DATA-004 | W1 限临时副本并核对原件摘要 | W2/W6 磁盘满、路径冲突、替换前后退出、时间轴幂等；A1、A2、A8、A10 |
| REQ-AG-018 / BR-AG-DATA-014；REQ-DE-010 / BR-DE-DATA-004 | W5 真实代理先读未保存 B7 后提案，对比手工操作得到的内容 | A4–A7、A10；包含超界批次、同基线双卡与后置手工输入 |
| Phase 3 三原语 / BR-AG-DATA-014、BR-AG-DATA-017 | `xlsx_op_catalog`/`xlsx_inspect`/`xlsx_lint`/`xlsx_edit` 的 Rust 单测与端到端（含结构/布局/数据算子、拒绝回滚、接受保存） | Phase 2 手工验收：真实模型多轮、10k 行、外部 Excel 重开 |

**W1 建议边界。** 在独立工作树建立两个可删除的试验入口：DOC 只改一格，ED 只验证网格交互。锁定后的包应列出所需源码、样本路径、构建依赖与测试归属。上游 JS gateway 的 Node 文件 IO 和 Electron 壳均不进入工作簿协议；生产实现优先评估 Rust 包补丁，先验证会导致返工的部分。网格/写回各自记录通过条件和替代方案，拿到结果后再确认生产依赖及预算。已知缺口包括解包资源上限、具体 IPC 载荷上限、旧文件识别迁移策略及实机延迟数值，分别在 W1/W2 用数据定标。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-23 | 原记录 | 首版，承接 D1–D3，提交协议与 W1 试验边界评审。 |
| 2026-11-24 | 归档修订 | 整理治理文档记录和格式专题引用。 |
| 2026-12-07 | Phase 1–3 收口 | 新增 §2.1 Phase 3 实现映射（catalog/inspect/lint/edit、结构变更走 S1 动作、视觉导出边界）；更新 AG 读/提案行与验证表；使用边界改为“实现映射 + 手工验收待补”。 |
