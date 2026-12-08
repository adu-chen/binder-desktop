---
文档编号：VAL-X-V-08
文档状态：A
负责模块：ED、DOC、AG、DE、WS、SYS
文档职责：VAL-EDIT-BXLSX-PHASE3 的 G5 场景卡、自动化证据、真实环境观察项与验证裁决记录
上游约束：REQ-ED-029 / REQ-AG-018 / REQ-DE-010 / REQ-WS-012 / REQ-DOC-007 / APC §5.1
直接承接：.governance/test-governance.json system_validation[VAL-EDIT-BXLSX-PHASE3]
使用边界：只记录验证范围、执行证据和裁决；不定义业务规则，不以部分自动化替代真实系统验证
变更要求：场景、证据、环境、实际结果、缺陷或裁决变化时同步更新；未实际执行不得填写通过
---

# XLSX 编辑、代理提案与保存验证

## 1. 验证身份与当前结论

validation_id: VAL-EDIT-BXLSX-PHASE3

| 字段 | 内容 |
|---|---|
| validation_id | `VAL-EDIT-BXLSX-PHASE3` |
| phase | G5 集成/系统验证 |
| owner / participants | ED / AG、DE、DOC、WS、SYS |
| 当前状态 | `active` |
| 自动化程度 | `partial` |
| 本轮裁决 | `IN_PROGRESS`：Phase 1–3 的 Rust 单测/端到端与前端交互测试已通过；真实 Tauri/WKWebView 的 10k 行性能、像素对齐、外部 Excel 重开与故障注入尚未执行，不得表述为 G5 通过 |
| G5 退出条件 | §4 真实环境观察完成且无阻断缺陷；§5 自动化缺口关闭或经人类裁决；相关回归、治理审计与 G4/G5 门禁通过 |

## 2. 场景与自动化证据

| 场景 | 步骤 | 自动化证据（可复跑） |
|---|---|---|
| S1 BXlsx 新建/编辑/撤销/保存 | `doc.create_xlsx` → 类型化输入/矩形粘贴 → ⌘Z/⌘Y → ⌘S → 关闭重开 | `src-tauri/src/ed/xlsx_session/tests.rs`；`SheetEditor.interaction.test.tsx`；`sheetCore.test.ts` |
| S2 代理只读三原语 | `xlsx_op_catalog` 查 ready → `xlsx_inspect` 读未保存草稿（0-based/sheetId）→ `xlsx_lint` 全表体检 | `src-tauri/src/ag/xlsx_ude_tools.rs`；Rust `ag::xlsx_ude_tools` 单测 |
| S3 单事务跨表提案 | `xlsx_edit` 混合 cell/style/merge/layout/chart/cf/dv/page/data → 单草稿事务/单卡 → 拒绝整体回滚 | `src-tauri/src/ag/xlsx_edit_tools.rs`；Rust 端到端（结构批次、排序/去重/替换、页面设置） |
| S4 接受与保存 | 接受 DiffCard → 会话置脏 → ⌘S 原子写回 → 重新解析 OOXML | `xlsx_edit_tools` 页面设置 accept+save 端到端；`ed::xlsx_session` 保存测试 |
| S5 高级编辑与视觉 | Ribbon 样式/图表/条件格式/数据验证/筛选/页面设置；选区/图表 SVG-PNG 导出；⌘K 局部 AI | `SheetEditor.interaction.test.tsx`；`sheetCore.test.ts`；`SheetVisualExport`；`SheetInlineAssistPopover` |

## 3. 真实环境观察项（未执行，执行前不得填“通过”）

| 项 | 观察内容 | 通过条件 |
|---|---|---|
| R1 真实窗口 | Tauri/WKWebView 打开 `*.draft.xlsx`，输入中文、粘贴、滚动、撤销 | 无输入法/选区/滚动异常，操作延迟可接受 |
| R2 性能 | 10k 行 × 20 列滚动与批量粘贴 | 稳定 60fps（或记录实测基线并人类接受） |
| R3 像素对齐 | Canvas 渲染 vs 参考截图（表头/数字格式/合并/边框） | 关键元素偏差在约定容差内 |
| R4 外部 Excel | Microsoft Excel 重开保存后的工作簿 | 无修复提示，公式/合并/图表/页面设置保留 |
| R5 故障注入 | 磁盘满、保存中退出、外部改写冲突 | 保留脏态/提示冲突，不产生半写包 |
| R6 AI 端到端 | 真实模型多轮：读→提案→诊断→修正→接受/拒绝 | 回执与底稿一致，无重复提交/空白误读 |

## 4. 当前证据边界

- 自动化覆盖：Rust `cargo test --lib` 1006/1006；ED 前端 652 例（sheetCore 41、interaction 39）。
- 自动化缺口：R1–R6 均需真实窗口/外部应用/真实模型，仓库内 mock 不能替代。
- 本卡不把多个测试文件的绿色结果拼成“端到端”；Phase 3 只证明协议、事务与呈现层的可复跑行为。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-12-07 | 首版 | 建立 `VAL-EDIT-BXLSX-PHASE3` G5 场景卡：S1–S5 自动化证据与 R1–R6 真实环境观察项；裁决 IN_PROGRESS。 |
