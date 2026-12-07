---
文档编号：CORE-WAVE9-GOV-01
文档状态：A
负责模块：CORE
文档职责：Wave 9 治理收口（CORE 侧）：归档 Wave 9 三份 Scope 并同步刷新 ADUS 派生索引
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md
直接承接：.governance/scopes/archive/CORE-WAVE9-GOV-01.json、docs/00_core/A-CORE-C-R-01_ADUS.md
使用边界：严格限定于 CORE 治理记录与 ADUS 派生索引，不涉及业务代码逻辑修改
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：CORE-WAVE9-GOV-01

## 1. 用户可见症状
1. Wave 9 新增 3 条 Rust 内联单测（总用例 `2173 -> 2176`），`ADUS` 派生索引需同步刷新，且 `AG` / `ED` / `CORE` Scope 需归档收口。

## 2. 入口点
- `docs/00_core/A-CORE-C-R-01_ADUS.md`

## 3. 相关规则
- ADU §6.2、ADP §3.1、APC §10

## 4. 相关链路
`GOV-AUDIT` → `ADUS-SYNC`

## 5. 生产者块
- `scripts/generate_adus.mjs`

## 6. 消费者块
- `npm run test:governance`、`npm run governance:audit`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 前端测试基线无变化（`test:governance` 30/30 通过），归档后 `.governance/active_scope.json` 保持 `idle`。

## 9. 运行时假设
- `docs/00_core/A-CORE-C-R-01_ADUS.md` 仅由 `npm run governance:generate` 机器生成。

## 10. 疑似不变量破坏
- 无破坏。

## 11. 验证计划
- `npm run governance:generate`
- `npm run test:governance`
- `npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/archive/CORE-WAVE9-GOV-01.json`。
- 禁止修改的文件：所有不可变治理控制文档及业务模块源码。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 初版（Wave 9 CORE 治理收口与 ADUS 同步 Issue Trace） |
