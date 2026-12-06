---
文档编号：CORE-WAVE3-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 3 CORE 测试治理基线校准与 ADUS 刷新 Issue Trace
上游约束：ADU.md、ADP.md、A-CORE-C-P-01_APC.md、.governance/test-governance.json
直接承接：.governance/scopes/CORE-WAVE3-GOV-01.json 与治理测试/ADUS 同步
使用边界：仅覆盖 `scripts/test_governance.test.mjs`、`docs/00_core/A-CORE-C-R-01_ADUS.md` 与 `.governance/active_scope.json`
变更要求：严禁人工编辑 ADUS 自动生成区；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE3-GOV-01

## 1. 用户可见症状
无用户可见症状（治理门禁对齐）：Wave 3 新增前端回归测试使 `ED`（574→576）与 `SYS`（88→90）用例数超出 `test_governance.test.mjs` 基线断言，触发 `npm run test:governance` 红灯。

## 2. 入口点
- `scripts/test_governance.test.mjs`
- `npm run governance:generate` → `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 3. 相关规则
- `ADU.md §5.6` / `APC §10`、`ADP.md §3.1`

## 4. 相关链路
治理工具链（`governance:generate` / `governance:audit` / `test:governance`）

## 5. 生产者块
- `scripts/generate_adus.mjs` → `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 6. 消费者块
- `scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 仅按 Wave 3 实增前端用例精确上调 `ED`（+2）与 `SYS`（+2）基线，不弱化或删除任何断言。

## 9. 运行时假设
- 无桌面运行时影响。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`、`npm run product:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/CORE-WAVE3-GOV-01.json` 中 `allowed_files`（5 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 建立 CORE 模块 Wave 3 治理补全 Issue Trace |
