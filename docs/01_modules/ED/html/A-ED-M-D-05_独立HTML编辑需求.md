---
文档编号：ED-M-D-05
文档状态：A
负责模块：ED
文档职责：定义独立 HTML 编辑与重开要求
上游约束：CORE-C-P-01、ED-M-D-01
直接承接：ED 技术设计、格式入口与验证资料
使用边界：产品范围与验收状态分别以正式需求和验证矩阵为准。
变更要求：需求归属、接口或证据位置变化时同步核对引用和映射。
---

# 独立HTML编辑需求

以独立 .html 文件为验收对象。打开同时含静态正文与动态控件的样本，编辑正文并保存重开，分别核对文本格式和隔离交互；复杂页面走完整源码路径。

## 格式需求

<!-- REQ
req_id: REQ-ED-008
title: .html 富文本编辑接入
owner_module: ED
status: active
summary: 独立 .html 文件加入统一编辑模型：富文本编辑 + blockId（.html 源可落盘 data-block-id）+ 序列化往返保真；读写经 WS 文本路径（非二进制，不经 DOC 管线）
source_doc: REQ-CORE-004、2026-07-03 人类需求 #1 与裁定 D-1（A-ED-X-L-02 §2：.html 富文本入范围）
acceptance: .html 打开为富文本并可编辑；编辑保存往返保真；blockId 跨保存稳定（.html 可落盘 id，锚定强于 md）
open_issues: 统一模型扩展归 ED L2（BR-ED-DATA-002 修订）；.html 的 head/script 等非正文内容的处理策略实现期定
-->

<!-- REQ
req_id: REQ-ED-018
title: 独立 HTML 正文编辑与原位交互
owner_module: ED
status: active
summary: 直接打开独立 HTML，可编辑边界清楚的静态文本，交互块在同一标签页继续运行。
source_doc: ED-HTML-LIVE-01
acceptance: 正文与普通文档共用原编辑器和工具栏，支持选区加粗、插入段落、保真保存和重开。动态计数和交互控件保留在隔离预览。无法定位的复杂页面可预览并编辑完整源码。
open_issues: 平台和复杂布局的能力边界以实际验证为准
-->

## 关联资料

独立 HTML 文件的正文编辑与原位交互。

- [独立 HTML 正文与交互](../A-ED-M-D-01_编辑器功能需求描述.md#独立-html-正文与交互)
- [工具栏与状态栏决策](../A-ED-X-D-01_编辑器工具栏与状态栏决策.md)

## 构建验证

- [编辑器多格式与预览真实构建验证](../A-ED-X-V-02_编辑器多格式与预览真实构建验证.md)
- [编辑器转换与Markdown源码修复验证](../markdown/A-ED-X-V-03_编辑器转换与Markdown源码修复验证.md)

[返回 ED 编辑器文档](../R-ED-X-R-09_编辑器文档索引.md)


## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-24 | v1.0 | 承接 ED-M-D-01 中的 REQ-ED-008、REQ-ED-018，沿用原需求编号和验收口径。 |
