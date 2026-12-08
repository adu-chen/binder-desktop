---
文档编号：SYS-I-P-07
文档状态：A
负责模块：SYS
文档职责：工作区独立单文件 HTML（.html/.htm）在 WS、ED、PRV、AG、DE 间的信任分级、HTML-UDE 真值会话、沙箱探针、代理三原语与 Diff Edit 跨模块协议
上游约束：REQ-CORE-001、REQ-CORE-002、REQ-CORE-004、REQ-CORE-016、REQ-CORE-022、REQ-ED-008、REQ-ED-018、REQ-ED-031、REQ-PRV-007、REQ-PRV-008、REQ-AG-022
直接承接：BR-ED-DATA-010、BR-PRV-DATA-004、BR-AG-DATA-018、BR-AG-STATE-006、BR-CORE-STATE-001
使用边界：G2/G3 跨模块契约真源；坚持单文件标准 .html 持久化、定宽纵向画布、外部零信任安全与页面结构先放再收
变更要求：信任门禁、算子语义或裁决生命周期变更须同步复核 ED/PRV/AG/DE 四模块设计文档
---

# 独立 HTML 引擎与代理编辑跨模块协议（HTML-UDE）

本协议承接 [HTML 核心基座蓝图](../../../research/binder-html-foundation-plan-2026-12.md) 与 [独立 HTML 编辑需求](../../ED/html/A-ED-M-D-05_独立HTML编辑需求.md)，确立工作区独立 `.html/.htm` 在单真值核心引擎（`HTML-UDE`）下的跨模块数据所有权、安全隔离与交互契约。

## 1. 数据对象与模块职责边界

| 对象 / 层次 | 权威持有者 | 必需字段与不变式约束 |
|---|---|---|
| **单文件磁盘真值与信任登记** | `WS` | 磁盘始终为单一标准 UTF-8 `.html`（不派生 `*.draft.html`）；`.binder/html_trust.json` 按 `(relPath, sha256)` 记录工作区受控/用户显式信任状态；外部拷入或摘要失配一律归 `Untrusted`；打开时核验末尾 `</html>` 闭合与可选完整性摘要，异常显式告警 |
| **`HTML-UDE` 逻辑会话（`HtmlSession`）** | `ED` | 持有 `sessionId`、`docRevision`、`contentHash`、`envelope`（BOM/换行）、`vaultMap`（大体积 Base64 与大型 JSON 数据岛句柄表）、`parseMap`（`parse5` 源码位置映射与跨改版稳定 `sid`）；活跃画布标签与后台未打开 Headless 会话 100% 同构 |
| **定宽沙箱与运行态探针会话** | `PRV` + `ED` | `prv.open_html_preview` 按 `inspectMode: "inspect" \| "run" \| "static"`（静态/未授信文档经编辑器探针哈希进入 `inspect` 层，文档脚本仍 100% 阻断） 建立 `binder-preview://` 隔离会话；预览拷贝仅在内存中注入临时 `data-binder-sid` 与版本化探针脚本，**严禁写回保存源**；舞台受控于明确版心宽度档位（`840 / 1120 / 1280 / A4(794) / full`） |
| **原子算子批次（`HtmlUdeOp[]`）** | `ED` / `AG` | 手工画布操作与代理 `html_edit` 共用同一算子词表（18 项：`str_replace`、`replace_element`、`set_inner_html`、`set_text`、`set_text_node`、`wrap_text`、`insert_html`、`embed_image`、`embed_html_asset`、`remove`、`move`、`set_attr`、`set_style`、`set_css_token`、`patch_json_island`、`create_scaffold`、`table_op`、`insert_image`），单批次校验乐观锁与非重叠区间后原子编译为原文补丁 |
| **受控提案与审阅裁决** | `DE` + `ED` | 遵循 `diffStrategy = logical_state_preview`：`html_edit(stage)` 直接更新目标 `HtmlSession` 逻辑态并生成 `ProposalBatch` / `DiffCard`；支持画布 Before/After 快照切换与源码 Diff；接受仅结案卡片，拒绝原子回滚至提案前基线，显式保存写盘 |

## 2. 跨模块调用、安全门禁与异常矩阵

| 链路步骤 | 调用方向与协议入口 | 成功输出 | 硬门禁与失败处理 |
|---|---|---|---|
| **1. 打开与安全分级** | `ED → WS (ws.read_doc)` → `PRV (prv.open_html_preview)` | `HtmlSession` + 隔离预览 `sessionId/url` + `trustMode` | 越工作区界拒绝（`X-FORBID-004`）；单文件 > 16MB 拒绝注入预览并降级提示；`Untrusted` 强制 `sandbox=""` + `default-src 'none'` 禁脚本禁外联，但静态画布点选编辑与源码编辑照常可用 |
| **2. 画布热补丁与探针回执** | `ED ↔ Sandbox iframe (postMessage v=parseMapVersion)` | 节点几何选区、内联编辑提交、DOM/CSS/数据岛零重载热更新、`RuntimeProbeReport` | 丢弃 `version` 不匹配或非白名单 tag 的伪造消息；`sandboxed` 模式仍强制 `connect-src 'none'` 阻断一切外网连接与外链 `<script src="http...">`；脚本阻塞支持随时销毁回退 `static` |
| **3. 代理按需发现与检视** | `AG → SYS-DOC-BRIDGE → ED (html_op_catalog / html_inspect)` | 分域算子规格；Vault 折叠后的大纲、`sid` 节点片段、CSS 变量、数据岛及 `runtime_probe`（`HtmlProbeReportV2`：脚本错误/断图/溢出/重叠/空态）报告，`needsSelfHeal=true` 驱动 SM-AG-05 自愈 | 仅当回合 `ExplicitEditTargetSet` 含 `.html/.htm` 时开放；大体积 Base64 在上下文中强制以 `binder-vault://` 句柄呈现，防 Token 溢出与误改损坏 |
| **4. 代理原子暂存与自检** | `AG → SYS-DOC-BRIDGE → ED/DE (html_edit)` → `SM-AG-05` | `LogicalState` 预览生效 + `ProposalBatch` + 编辑后探针自检报告 | `expectedRevision` / `expectedContentHash` 失配、`sid` 缺失或范围重叠整批拒绝（零半成品）；若 `runtime_check` 检出新增脚本异常、断言失败或严重横向溢出，在 `SM-AG-05` 轮次上限（默认 2 轮）内驱动自愈修正 |
| **5. 定格打印与自包含导出** | `ED → PRV / Native Print` | 冻结当前数据状态与动画当前帧的定宽静态分页输出；或含内联 CSP 与 SHA-256 摘要的单文件归档 | 打印隐藏编辑器浮层与临时 `sid` 框，按当前定宽版心映射纸面防止横向截断 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-12-02 | v1.0 | 初版（HTML-UDE G2）：确立独立单文件 HTML 的信任分级安全门禁、`HTML-UDE` 真值会话、定宽画布热补丁探针与代理三原语跨模块协议。 |
