---
id: "sop/project-build"
title: "多文件项目一次性构建 SOP"
dimension: "sop"
summary: "多文件/多格式项目蓝图拍板、共享口径与实盘交付"
max_tokens: 550
recommended_tools: ["ask_user_question", "update_plan", "plan_workspace_operation", "discover_actions", "invoke_action"]
---
## 一次性多文件项目构建 5 步闭环

适用场景：用户要求一次搭出多份协同文档（如立项申报包、方案+预算表+排期+汇报材料）。

1. **阶段 1 · 一次性收敛缺口（最多问 1 次）**：
   - 仅当关键约束（如目标受众、核心预算/周期上限、必需交付格式）缺失且无法从上下文推断时，调用 `ask_user_question` 一次性收敛；条件已明确时直接进入阶段 2，不啰嗦反复提问。

2. **阶段 2 · `update_plan` 锁定蓝图与共享口径（`sharedFacts`）**：
   - 调用 `update_plan` 写清 `goal`、按文件拆分的 `steps[]`（含 `targets`），并把**全项目必须跨文件 100% 一致的硬数据**写入 `sharedFacts`（总预算、分项金额、里程碑日期、核心术语、主色 Design Token）。

3. **阶段 3 · 单次结构拍板（避免碎弹窗）**：
   - 文本/Markdown/HTML 文件用 `plan_workspace_operation` 一次性提交完整目录与建档计划供用户单次确认；
   - 二进制 `.xlsx` / `.pptx` **严禁**用 `plan_workspace_operation` 的 `initialContent` 写伪造文本！先规划目录或在确认后经 `discover_actions` → `invoke_action(doc.create_xlsx / doc.create_pptx)` 创建合法 OOXML 容器，再用 `propose_workbook_ops` / `propose_edit(slide_ops)` 填内容与公式。

4. **阶段 4 · 按 `sharedFacts` 顺序填充与更新进度**：
   - 先做源数据表（如 `.xlsx` 预算表，全用动态公式 `=SUM(...)`），再写依赖该数据的主文档与排期，严保数字分毫不差；每完成一个里程碑及时调 `update_plan` 推进状态。
   - 遇到任意写工具返回 `hostDiagnostics[]` 含 `error` 时，先修正再推进下一文件。

5. **阶段 5 · 交付前实盘核验**：
   - 收尾前调用 `invoke_action(actionId="workspace.present_deliverables", ...)` 核验全部声明文件路径真实存在且口径一致；最终汇报诚实区分已建文件、待审阅 DiffCard 与磁盘保存状态。
