---
文档编号：CORE-WAVE2-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 2 CORE 观测脚本修复、测试基线校准与 ADUS 刷新 Issue Trace
上游约束：ADU.md、ADP.md、A-CORE-C-P-01_APC.md、.governance/test-governance.json
直接承接：.governance/scopes/CORE-WAVE2-GOV-01.json 与治理脚本/索引同步
使用边界：仅覆盖 `scripts/dev_log.mjs`、`scripts/test_governance.test.mjs`、`docs/00_core/A-CORE-C-R-01_ADUS.md` 与 `.governance/active_scope.json`
变更要求：严禁人工编辑 ADUS 自动生成区；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE2-GOV-01

## 1. 用户可见症状
无直接用户可见症状（开发治理与观测修复）：`scripts/dev_log.mjs` 存在用量重复统计与静默 `catch`；`scripts/test_governance.test.mjs` 前端用例基线计数滞后 4 个模块（+33 例）导致 `npm run test:governance` 硬门失败。

## 2. 入口点
- `scripts/dev_log.mjs::collectLoadedSkillsFromIo` / `buildTurnSummary`
- `scripts/test_governance.test.mjs`（前端用例基线断言）
- `npm run governance:generate`（刷新 `docs/00_core/A-CORE-C-R-01_ADUS.md`）

## 3. 相关规则
- `ADU.md §5.5`（禁止静默 `catch`）、`ADU.md §5.6` / `APC §10`（测试治理基线与 `// covers:`）、`ADP.md §3.1`（多 Scope 指针与工作树归属）

## 4. 相关链路
治理工具链（`governance:generate` / `governance:audit` / `test:governance`）

## 5. 生产者块
- `scripts/generate_adus.mjs` → `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 6. 消费者块
- `scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`

## 7. 路径上的空规则块
- `scripts/` 不在 `src/` / `src-tauri/src/` 的 `@GOV` 扫描域内，但遵守 ADU §5.5 日志规范与测试治理门禁。

## 8. boundary 假设
- `test_governance.test.mjs` 用例计数仅按 Wave 2 真实新增测试断言精确上调（`ED 570→574`、`SYS 80→88`、`DE 96→110`、`AG 239→246`），不删减或弱化任何断言。

## 9. 运行时假设
- `dev_log.mjs` 解析损坏的 `load_skill` 参数 JSON 时记录诊断日志而非静默吞错。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已按人类裁决补齐全部 8 个模块的并行 Scope 覆盖工作树改动。

## 11. 验证计划
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`、`npm run product:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/CORE-WAVE2-GOV-01.json` 中 `allowed_files`（6 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 建立 CORE 模块 Wave 2 治理补全 Issue Trace |
