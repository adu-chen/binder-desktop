# Issue Trace: ED-XLSX-WP3-5A-DOCS-SYNC-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: DOC_ONLY · governance_phase: IMPLEMENTATION · 基线：`1723c8f6`

## 1. 用户可见症状（文档层）
1. `A-VAL-X-V-07` 功能实现矩阵仍停留在 2026-11-23 “当前可用入口是只读值预览”，
   06–19 行几乎全部标“待接入”，与 Phase 1–3 已交付的新建/编辑/撤销/公式/保存/
   代理提案/DiffCard 裁决/高级编辑/体检完全不符。
2. `A-SYS-I-P-05` 标准协议把 AG 读/提案写成“拟议逻辑动作”，未登记 Phase 3 的
   `xlsx_op_catalog` / `xlsx_inspect` / `xlsx_lint` / `xlsx_edit` 与结构变更走 S1 动作的边界。
3. `A-ED-X-R-16` Ribbon 蓝图缺少“实现状态”一节，读者无法区分已交付、偏差（⌘K 语义）、
   与仍暂缓项（批注/超链接）。

## 2. 入口点
- `docs/01_modules/SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md`
- `docs/01_modules/ED/xlsx/A-VAL-X-V-07_XLSX功能实现矩阵.md`
- `docs/01_modules/ED/xlsx/A-ED-X-R-16_XLSX工具栏Ribbon目标蓝图.md`

## 3. 相关规则
`BR-ED-DATA-011`、`BR-AG-DATA-014`、`BR-AG-DATA-017`、`BR-DE-DATA-004`、`BR-WS-DATA-004`。
无 RULE_MISSING。

## 4. 相关链路
文档收口，不改变 `ED-EDIT` / `AG-TOOL` / `DE-DIFF` 代码链路。

## 5. 生产者块
三份权威/验证文档；本单只更新正文与变更记录，不新增 @GOV 块。

## 6. 消费者块
Human 评审、Phase 2 手工验收清单、后续 WP-3.5b 注册表收口。

## 7. 路径上的空规则块
文档不涉及代码块；内容引用既有规则编号，避免新增未登记规则。

## 8. boundary 假设
- 矩阵只登记“仓库内可复跑证据”；真实窗口、外部 Excel、性能数据明确标为待手工验收，
  不以自动化结果替代系统验证。
- `A-SYS-I-P-05` 的“结构变更不并入 `xlsx_edit`”边界如实说明原因，避免文档承诺与实现不符。
- Ribbon 蓝图区分“蓝图路线图 Phase”与“总计划 WP-3.x”，并登记 ⌘K→⌘⇧K 语义变更。

## 9. 运行时假设
无运行时变更；文档状态保持 A，变更记录按时间追加。

## 10. 疑似不变量破坏
- 不改文档头字段语义、不删除既有变更记录、不改规则/需求编号。
- 不宣称未实现能力（批注/超链接、代理 auto_fit、DOCX 自动嵌入仍标缺口）。

## 11. 任务目标与范围（WP-3.5a）
1. 重写 `A-VAL-X-V-07` 20 行能力矩阵与证据索引（基线 1723c8f6）。
2. `A-SYS-I-P-05` 新增 §2.1 Phase 3 实现映射，更新 AG 行、验证表与变更记录。
3. `A-ED-X-R-16` 新增 §八 实现状态与偏差/暂缓项。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
上述三份文档。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/**`、`src-tauri/**`、注册表文件（留 WP-3.5b）。

## 13. 验证计划
- `npm run governance:audit`（文档头/变更记录/归属不新增 finding）
- `npm run test:plan -- --files <changed_files>`（确认计划为空或仅治理检查）
- 人工复核：矩阵行与代码入口/提交号一一对应
