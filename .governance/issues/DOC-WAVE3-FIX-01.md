---
文档编号：DOC-WAVE3-FIX-01
文档状态：A
负责模块：DOC
文档职责：Wave 3 DOC 模块空白 DOCX 默认行距校准 Issue Trace
上游约束：A-DOC-M-T-01_文档转换技术设计.md、ADU.md、ADP.md
直接承接：.governance/scopes/DOC-WAVE3-FIX-01.json 与 src-tauri/src/doc/native_docx/blank.rs
使用边界：仅覆盖空白 DOCX 模板默认样式行距常量调整
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：DOC-WAVE3-FIX-01

## 1. 用户可见症状
新建空白 `.docx` 默认 `w:line="259"`（1.08 倍紧排行距），冷开新建文档即触发排版布局体检的紧凑行高告警。

## 2. 入口点
- `src-tauri/src/doc/native_docx/blank.rs::BLANK_STYLES_XML`

## 3. 相关规则
- `BR-DOC-DATA-001`

## 4. 相关链路
`DOC-CONVERT`

## 5. 生产者块
- `src-tauri/src/doc/native_docx/blank.rs::BLANK_STYLES_XML`（常量模板，无独立函数块）

## 6. 消费者块
- 空白 `.docx` 创建路径及 `ED` 加载/分页渲染

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- 仅将默认行距由 `259`（1.08x）调整为 `336`（1.40x），不改变 OOXML schema 合法性或既有文档解析逻辑。

## 9. 运行时假设
- 仅影响新建空白 `.docx` 默认样式，不改写已有磁盘文档。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib doc::`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/DOC-WAVE3-FIX-01.json` 中 `allowed_files`（3 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 按 ADU §6.2 补建 DOC 模块 Wave 3 独立 Issue Trace |
