---
文档编号：ED-M-D-03
文档状态：A
负责模块：ED
文档职责：界定 DOCX 原件与编辑草稿入口
上游约束：CORE-C-P-01、ED-M-D-01
直接承接：ED 技术设计、格式入口与验证资料
使用边界：产品范围与验收状态分别以正式需求和验证矩阵为准。
变更要求：需求归属、接口或证据位置变化时同步核对引用和映射。
---

# DOCX编辑需求

打开原件时先进入 PRV。创建或打开 EditDraft 后，ED 才建立可编辑会话。核对编辑保真时应同时查阅 DOC 写回设计与实际往返证据。

## 格式需求

<!-- REQ
req_id: REQ-ED-012
title: 原生 DOCX 只读与 BDocx / EditDraft 编辑呈现
owner_module: ED
status: active
summary: 原生 DOCX（is_bdocx = false）只经 PRV 进入只读预览、读取和分析，不建立 ED 编辑会话。用户点击 PRV 工具栏 [创建编辑草稿 / 打开编辑草稿] 时，调用 doc.create_draft(overwrite=false) 即时创建或复用同目录 EditDraft（严格后缀 *.draft.docx）并跳转 ED；Agent 对原生 DOCX 的修改意图仅可引导用户或经 CreateDocumentBundle 前置确认新建目标 BDocx，不得原地改写原文件。BDocx（EditDraft 及 Binder 新建 .docx）在 ED 以 HTML 编辑模型与模拟 Word 分页呈现
source_doc: REQ-CORE-004、R-CORE-X-D-02 §3/§4
acceptance: 原生 DOCX 没有直接打开进 ED 的可编辑标签、样式/表格/图片写入工具或原地 save；用户在 PRV 点击创建/打开编辑草稿后即时生成或打开 *.draft.docx（不静默覆盖既有草稿）并进入 ED 呈现模拟 Word 分页，保存只写入目标 BDocx 而不改变原生 DOCX；Agent 新建 BDocx 仍遵循 CreateDocumentBundle 前置确认与三重基线规则
open_issues: EditDraft 命名（strict *.draft.docx）、doc.create_draft 契约及 native_docx/分页实现契约归 ED/DOC/WS DESIGN Scope；四方样式能力对齐、能力开关与 Word/WPS 真实 OOXML 验证矩阵归 DOCX-NATIVE-ALIGNMENT-01
-->

## 关联资料

BDocx 编辑、分页与保存。

- [分页问题记录](A-ED-X-R-04_分页缝页码错位情况说明.md)
- [结构化保存迁移路线](A-ED-X-R-05_结构化保存迁移路线.md)
- [编辑器对象能力与修复项规划](A-ED-X-R-06_编辑器对象能力与修复项规划.md)
- [形状对象架构设计](A-ED-X-R-07_形状对象架构设计.md)
- [原生格式解析与写回](../../DOC/A-DOC-M-D-01_文档转换功能需求描述.md)
- [原件只读预览](../../PRV/A-PRV-M-D-01_预览输出功能需求描述.md)

## 协议与验证

- [BDocx代理编辑能力协议](../../SYS/docx/A-SYS-I-P-04_BDocx代理编辑能力协议.md)
- [编辑器工具栏真实构建验证](../A-ED-X-V-01_编辑器工具栏真实构建验证.md)

[返回 ED 编辑器文档](../R-ED-X-R-09_编辑器文档索引.md)


## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-24 | v1.0 | 承接 ED-M-D-01 中的 REQ-ED-012，沿用原需求编号和验收口径。 |
