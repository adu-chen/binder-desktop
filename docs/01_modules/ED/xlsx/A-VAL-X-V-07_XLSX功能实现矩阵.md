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

基线为 2026-12-07 本地工作树，HEAD 为 1723c8f6（Phase 1–3 交付后）。**当前正常入口已具备可编辑 BXlsx（`*.draft.xlsx`）会话、DiffCard 裁决、全算子批量写入、只读体检与三层 AI 交互。** 下表“自动化证据”仅代表仓库内测试/构建结果；“待手工验收”表示仍需真实窗口、外部 Excel 或性能实测（见 Phase 2 验收清单）。原件仍严格只读。[产品流程与 A1–A10](../../../research/binder-xlsx-g1-2026-11.md) · [操作与状态协议](../../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)

| 能力 | 当前状态与用户可见行为 | 当前证据或待接线处 | owner / 下一验证 |
|---|---|---|---|
| 01 文件树打开原件 | 已实现。原件只读打开，可预览值/样式；只读入口提示创建可编辑副本，`xlsx_inspect` 返回 `draftGuidance` | FileTreeNode、WorkspaceUI、`xlsx_ude_tools` | WS/PRV · A1；真机确认 |
| 02 读取单元格 | 已实现类型化读取（0-based + 稳定 sheetId），文本/数字/布尔/错误/公式与缓存状态分离；会话优先含未保存草稿 | `ed::xlsx_session`、`xlsx_inspect` | DOC/ED · A1–A4 |
| 03 多工作表 | 已实现表签切换、稳定 sheetId、跨表 Point Mode 引用；工作表增删改走 S1 动作 | SheetEditor、`workbook.manage_sheet` | ED · A3/A7 |
| 04 大表与空表 | 已实现分块（tile）视口渲染与 5000 行级查找上限；10k 行 60fps 待手工实测 | GridCanvasRenderer、TileCache、`useSheetDataActions` | ED · Phase 2 手工验收 |
| 05 错误与加载 | 已实现加载态、读取失败提示、空表提示与诊断；`xlsx_lint` 汇总全表问题 | `xlsx_lint`、SheetEditor 错误态 | DOC/ED · A1 |
| 06 工作区新建 XLSX | 已实现。`doc.create_xlsx` 创建合法空包并登记可编辑产物，创建后进入 ED | `ag/action_providers`、`workspace/listing` | WS/DOC · A2 |
| 07 创建副本与重开 | 已实现同目录 `*.draft.xlsx` 副本、原件摘要登记、重开复用会话；未知身份转只读 | `register_editable_xlsx`、`open_or_get_session` | WS/ED · A2 |
| 08 手工输入和切表 | 已实现。类型化输入、IME 组合结束提交、切表保留草稿；单格/批量一次事务 | `commit_transaction`、`useSheetDataActions` | ED · A3；真机输入法复核 |
| 09 矩形复制粘贴 | 已实现矩形粘贴、样式 HTML 剪贴板、公式位移与越界整批拒绝 | `buildMatrixPastePatches`、`parseTsvToPatches` | ED/DOC · A3 |
| 10 撤销/重做 | 已实现会话级撤销/重做（含批量事务与已接受提案），QAT 与快捷键同源 | `step_history`、SheetEditor undo/redo | ED · A3/A5 |
| 11 基础公式 | 已实现同表引用/四则/SUM 等求值与缓存失效；跨表/动态数组保留公式并标识状态 | `ed::xlsx_formula`、`evaluate_sheet_cells` | DOC/ED · A4 |
| 12 未改对象保真 | 已实现 Rust OOXML 局部改写（只改计划内 XML，重读核验），合并区/样式/无关部件保留 | `doc::native_xlsx` 写回测试、`xlsx_session` 保存 | DOC · A9；外部 Excel 手工验收 |
| 13 前后台保存全部 | 已实现 ⌘S/后台保存、冻结 revision、原子替换与失败保留脏态 | `save_session`、`ed.xlsx_save_session` | ED/WS · A6/A8 |
| 14 AgentEdit 授权与读范围 | 已实现显式授权目标 + 会话优先读取；`xlsx_inspect` 只读、不推进 revision | `xlsx_ude_tools`、`tool_registry` ExplicitEditTargetSet | AG/ED · A4/A7 |
| 15 值/公式/清空提案 | 已实现：`xlsx_edit` 统一算子（cell/style/merge/layout/filter/chart/cf/dv/page/data）单草稿事务 + 单张 DiffCard + 瘦身回执；预算/冲突整批拒绝 | `xlsx_edit_tools`、`stage_agent_proposal_tx` | AG/DOC · A4/A7 |
| 16 表内预览与裁决 | 已实现画布裁决条（结构标签/明细/跨表提示/批量接受拒绝）、接受置脏、拒绝整体回滚 | `SheetDiffOverlay`、`de::xlsx_diff` | DE/ED · A5/A6 |
| 17 过期与外部冲突 | 已实现 baseRevision 校验、过期卡提示、superseded 链与重新生成入口 | `stage_agent_proposal_tx`、DiffCard 状态机 | WS/DE · A5/A8 |
| 18 原子写回与故障恢复 | 已实现临时包 + 同步 + 外部版本复核 + 原子替换 + WAL/检查点恢复；磁盘满/断电注入待手工验收 | `save_session`、`tx_journal`、WAL 测试 | WS/DOC · A10 |
| 19 高级编辑 | 已实现样式批量/合并/布局/冻结隐藏/筛选区/图表/条件格式/数据验证/页面设置/替换排序去重；工作表结构走 S1 动作；自动列宽属前端 | `xlsx_edit`、`xlsx_lint`、`workbook.manage_sheet` | DOC/ED · Phase 2 手工验收 |
| 20 Excel 互操作与性能 | 自动化往返/写回测试通过；Microsoft Excel 重开无修复提示、10k 行 60fps、像素对齐待手工验收 | `cargo test --lib`（1006）、前端 ED 测试（652） | DOC/ED/WS · Phase 2 手工验收 |

### 证据索引

- 协议与工具实现：[标准 XLSX 协议](../../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)、[`xlsx_ude_tools`](../../../../src-tauri/src/ag/xlsx_ude_tools.rs)、[`xlsx_edit_tools`](../../../../src-tauri/src/ag/xlsx_edit_tools.rs)、[`xlsx_session`](../../../../src-tauri/src/ed/xlsx_session/)。
- 前端入口：[SheetEditor](../../../../src/components/ed/SheetEditor.tsx)、[SheetDiffOverlay](../../../../src/components/ed/sheet/overlays/SheetDiffOverlay.tsx)、[FloatingChartLayer](../../../../src/components/ed/sheet/overlays/FloatingChartLayer.tsx)、[SheetInlineAssistPopover](../../../../src/components/ed/sheet/overlays/SheetInlineAssistPopover.tsx)。
- 测试资产：[sheetCore.test.ts](../../../../src/sheet/sheetCore.test.ts)（41）、[SheetEditor.interaction.test.tsx](../../../../src/components/ed/sheet/__tests__/SheetEditor.interaction.test.tsx)（39）、Rust `ed::xlsx_session` / `ag::xlsx_*` 单测与端到端。
- 本矩阵只登记仓库内可复跑证据；真实窗口、外部 Excel 与性能数据必须由 Phase 2 手工验收补齐，不能用自动化结果替代。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-23 | 原记录 | 首版：按用户入口盘点当前实现与证据，并登记 W1–W6 验收归属。 |
| 2026-11-23 | 原记录 | 第 12、20 行加入 W1a 测试态证据；见[执行记录](../../../../.governance/issues/XLSX-W1-ROUNDTRIP-01.md)。W1b 网格和桌面编辑均未验收。 W1a 定向 4/4 通过，隔离工作树整体 test:related 与治理审计未通过。独立 Excel 验收、三项 ZIP external_attr 差异及无关基线失败详见执行记录。 试验代码位于独立分支 codex/xlsx-w1a，提交 d758357。 |
| 2026-11-23 | 原记录 | W1b ·  · 第 08–10、20 项已补入原生 WKWebView 试验证据。独立页面构建及类型检查通过，test:related 与治理审计未通过；状态为 BLOCKED。见[执行记录与复验步骤](../../../../.governance/issues/XLSX-W1B-GRID-01.md)。 |
| 2026-11-24 | 归档修订 | 整理治理文档记录和格式专题引用。 |
| 2026-12-07 | Phase 1–3 收口 | 按实际入口重写 20 行能力矩阵：新建/副本/输入/粘贴/撤销/公式/保存/代理读写/DiffCard 裁决/原子写回/高级编辑均改为已实现，并标注自动化证据与 Phase 2 手工验收缺口；基线更新为 1723c8f6。 |
