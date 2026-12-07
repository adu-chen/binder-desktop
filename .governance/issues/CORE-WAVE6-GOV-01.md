---
文档编号：CORE-WAVE6-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 6 治理收口（CORE 侧）：按模块归档 Wave 6 五份 Scope、校准前端测试治理基线计数（ED 584->585、SYS 95->96、AG 249->250）并同步刷新 ADUS 派生索引
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md
直接承接：.governance/scopes/archive/CORE-WAVE6-GOV-01.json、scripts/test_governance.test.mjs、docs/00_core/A-CORE-C-R-01_ADUS.md
使用边界：严格限定于 CORE 治理索引与测试治理基线校准，不涉及业务代码逻辑修改
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE6-GOV-01

## 1. 用户可见症状
1. Wave 6 在 `ED`（+1）与 `SYS`（+1）新增前端回归单测后，`npm run test:governance` 报前端用例基线计数漂移（1/30 失败）。
2. Wave 6 待提交存在未归档 Scope（`AG-A1-A2-A3-FIX-01.json`、`SYS-WAVE6-AUDIT-FIX-01.json`）及缺失的 `ED` / `GW` / `CORE` 独立治理记录，且 `ADUS` 索引需随变更同步刷新。

## 2. 入口点
- `scripts/test_governance.test.mjs`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 3. 相关规则
- ADU §5.6、ADU §6.2、ADP §3.1、APC §10

## 4. 相关链路
`GOV-AUDIT` → `TEST-GOV` → `ADUS-SYNC`

## 5. 生产者块
- `scripts/test_governance.test.mjs`、`scripts/generate_adus.mjs`

## 6. 消费者块
- `npm run test:governance`、`npm run governance:audit`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 基线计数与实测 inventory 精确对齐：`ED: 584 -> 585`、`SYS: 95 -> 96`。
- 归档后 `.governance/active_scope.json` 保持 `idle`。

## 9. 运行时假设
- `docs/00_core/A-CORE-C-R-01_ADUS.md` 仅由 `npm run governance:generate` 机器生成。

## 10. 疑似不变量破坏
- 无破坏。

## 11. 验证计划
- `npm run governance:generate`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/CORE-WAVE6-GOV-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及业务模块源码。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 6 CORE 治理收口与基线校准 Issue Trace） |
