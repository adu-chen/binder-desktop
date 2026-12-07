---
文档编号：DE-XLSX-WP1-5A-SAMPLE-PARSE-01
文档状态：A
负责模块：DE
文档职责：XLSX Phase 1 零冲突前置单（WP-1.5a-DE）——修复 deService.ts formatXlsxSampleSide 与 Rust XlsxCellValue {kind,value} 序列化契约错配并前向兼容 beforeDisplay/afterDisplay
上游约束：BR-DE-DATA-004、A-SYS-I-P-05、XLSX 全栈升级总方案 v1.2
直接承接：.governance/scopes/DE-XLSX-WP1-5A-SAMPLE-PARSE-01.json 与 src/services/deService.ts、src/services/deRuntime.test.ts
使用边界：仅修改上述 2 个 DE 文件与本单 2 个治理文件，保持 DE 前端测试基线 110 条不变
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DE-XLSX-WP1-5A-SAMPLE-PARSE-01

## 1. 用户可见症状
Rust `XlsxCellValue` 采用 `#[serde(tag = "kind", content = "value", rename_all = "snake_case")]` 输出 `{ kind: "text", value: "华东" }`，但 `deService.ts::formatXlsxSampleSide` 仅判断旧格式 `"Text" in rec` / `"Number" in rec`，导致所有非公式单元格在 `deStore` `DiffCard` 摘要中全部回退为 `"（空）"`。

## 2. 入口点
- `src/services/deService.ts::formatXlsxSampleSide`

## 3. 相关规则
- `BR-DE-DATA-004`、`BR-DE-STATE-001`

## 4. 相关链路
`DE-DIFF`

## 5. 生产者块
- `src/services/deService.ts`

## 6. 消费者块
- `deStore`、`AgentPanel` `DiffCard`、`DiffReview`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 优先使用后端权威 `beforeDisplay` / `afterDisplay`（对齐 WP-1.3a 冻结契约），其次兼容 `beforeFormula`/`afterFormula` 与 Rust tagged `{ kind, value }` 序列化格式，同时保留纯字符串/标量兜底。

## 9. 运行时假设
- 无。

## 10. 疑似不变量破坏
- 无。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/services/deRuntime.test.ts`
- `npm run test:governance`、`npm run governance:audit`

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单启动 WP-1.5a-DE：修复 formatXlsxSampleSide 对 {kind,value} 与 beforeDisplay/afterDisplay 的解析 |
