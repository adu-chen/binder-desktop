---
文档编号：CORE-WAVE8-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 8 治理收口（CORE 侧）：按模块归档 Wave 8 六份 Scope、校准前端测试治理基线计数（ED 587->589）并同步刷新 ADUS 派生索引
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md
直接承接：.governance/scopes/archive/CORE-WAVE8-GOV-01.json、scripts/test_governance.test.mjs、docs/00_core/A-CORE-C-R-01_ADUS.md
使用边界：严格限定于 CORE 治理基线与 ADUS 派生索引，不涉及业务代码逻辑修改
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE8-GOV-01

## 1. 用户可见症状
1. Wave 8 在 `ED`（+2）与 `GW/AG`（+1）新增前端/网关测试后，`npm run test:governance` 报基线计数漂移（1/30 失败）。
2. Wave 8 存在混合 Scope（`ENT-GW-RETRY-DIAG-01.json`）、未归档 Scope 及缺失的 `ED` / `CORE` 独立治理记录，且 `ADUS` 需随源码变更刷新。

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
- 基线计数严格对齐实测 inventory：`ED: 587 -> 589`、`AG: 250 -> 251`、`SYS` 保持 `96`。

## 9. 运行时假设
- `docs/00_core/A-CORE-C-R-01_ADUS.md` 仅由 `npm run governance:generate` 机器生成。

## 10. 疑似不变量破坏
- 无破坏。

## 11. 验证计划
- `npm run governance:generate`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/CORE-WAVE8-GOV-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及业务模块源码。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 8 CORE 治理收口与基线校准 Issue Trace） |
