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
title: 原生 DOCX 只读与 BDocx / EditDraft DOCX 2.0 零 HTML 编辑呈现
owner_module: ED
status: active
summary: 原生 DOCX（is_bdocx = false）只经 PRV 进入只读预览、读取和分析，不建立 ED 编辑会话。用户点击 PRV 工具栏 [创建编辑草稿 / 打开编辑草稿] 时，调用 doc.create_draft(overwrite=false) 即时创建或复用同目录 EditDraft（严格后缀 *.draft.docx）并跳转 ED；Agent 对原生 DOCX 的修改意图仅可引导用户或经 CreateDocumentBundle 前置确认新建目标 BDocx，不得原地改写原文件。BDocx（EditDraft 及 Binder 新建 .docx）在 ED 彻底切换至 DOCX 2.0 零 HTML 的 OOXML-Native ProseMirror 编辑模型与模拟 Word 分页呈现，退役 BDocx HTML 中转路径与 S10 结构化双轨；工作区独立 `.html`/`.htm` 文件（`editFormat = html_file`）属独立业务分支，完全不受影响
source_doc: REQ-CORE-004、R-CORE-X-D-02 §3/§4、2026-11-26 DOCX 2.0 彻底切轨人类裁决
acceptance: 原生 DOCX 没有直接打开进 ED 的可编辑标签、样式/表格/图片写入工具或原地 save；用户在 PRV 点击创建/打开编辑草稿后即时生成或打开 *.draft.docx（不静默覆盖既有草稿）并进入 ED 以 DOCX 2.0 零 HTML 装载呈现模拟 Word 分页，打开、冷启动恢复、后台保存与写回全程不经 HTML 中转且不破坏原生 DOCX；工作区独立 `.html`/`.htm` 文件编辑/源码/预览路径零回归；Agent 新建 BDocx 仍遵循 CreateDocumentBundle 前置确认与三重基线规则
open_issues: EditDraft 命名（strict *.draft.docx）、doc.create_draft 与 doc.save_ooxml_package 契约、pmToDocxPatch 全对象原生写回补齐与历史通道退役清单归 ED/DOC/WS DESIGN Scope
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
| 2026-11-26 | v1.1 | DOCX 2.0 彻底切轨（人类裁决）：REQ-ED-012 明确 BDocx 彻底切换至 DOCX 2.0 零 HTML OOXML-Native ProseMirror 模型，退役 BDocx HTML 路径与 S10 双轨，并明确保护工作区独立 `.html`/`.htm` 文件（`html_file`）业务分支不受影响。 |
