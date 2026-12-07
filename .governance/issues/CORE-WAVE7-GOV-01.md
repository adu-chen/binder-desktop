---
文档编号：CORE-WAVE7-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 7 治理收口（CORE 侧）：补齐 dev_log.mjs visual_attached 协议泄露检测、校准 ED 前端测试基线（585->587）、归档 Wave 7 四份 Scope 并同步 ADUS
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md
直接承接：.governance/scopes/archive/CORE-WAVE7-GOV-01.json、scripts/dev_log.mjs、scripts/test_governance.test.mjs、docs/00_core/A-CORE-C-R-01_ADUS.md
使用边界：严格限定于 CORE 治理脚本、测试基线与 ADUS 派生索引，不涉及业务代码逻辑修改
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE7-GOV-01

## 1. 用户可见症状
1. Wave 7 `ED` 新增 2 条前端回归单测后，`npm run test:governance` 报 `ED` 基线计数漂移（`585 -> 587`）。
2. `scripts/dev_log.mjs` 增补 `visual_attached` 协议泄露正则检查，与 `AG-UDE-RECEIPT-SLIM-01` 降级文案治理协同。
3. Wave 7 待提交存在未归档 Scope（`AG-UDE-RECEIPT-SLIM-01.json`、`SYS-WAVE7-BROKEN-IMG-FIX-01.json`）及缺失的 `ED` / `CORE` 独立治理记录。

## 2. 入口点
- `scripts/dev_log.mjs`
- `scripts/test_governance.test.mjs`
- `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 3. 相关规则
- ADU §5.6、ADU §6.2、ADP §3.1、APC §10

## 4. 相关链路
`GOV-AUDIT` → `TEST-GOV` → `ADUS-SYNC`

## 5. 生产者块
- `scripts/dev_log.mjs`、`scripts/test_governance.test.mjs`、`scripts/generate_adus.mjs`

## 6. 消费者块
- `npm run test:governance`、`npm run governance:audit`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- `ED` 基线严格对齐 `587`，`SYS` 保持 `96`；归档后 `.governance/active_scope.json` 保持 `idle`。

## 9. 运行时假设
- `docs/00_core/A-CORE-C-R-01_ADUS.md` 仅由 `npm run governance:generate` 机器生成。

## 10. 疑似不变量破坏
- 无破坏。

## 11. 验证计划
- `npm run governance:generate`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/CORE-WAVE7-GOV-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及业务模块源码。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 7 CORE 治理收口、dev_log 协议泄露规则与基线校准 Issue Trace） |
