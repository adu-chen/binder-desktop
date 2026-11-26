---
文档编号：ED-X-R-05
文档状态：A
负责模块：ED
文档职责：登记"BDocx 会话真值与保存改为结构化"的迁移路线（第 3 步），给出切片、验收口径与风险，供逐片实施
上游约束：A-ED-M-T-01_编辑器技术设计.md（ED-EDIT）、A-DOC-I-P-01_文档转换接口协议.md（投影 v1 / 保存链）、BDOCX-STRUCTURED-EDIT-PROTOCOL-01
直接承接：切片 S10-1 ~ S10-5 的实施与验收；本文只定路线，不替代实施记录
使用边界：路线改变必须同步本文与 Issue Trace；单切片实施细节写 Issue Trace，不追加到本文
变更要求：切片增删或验收口径变化时更新本文并注明提交
治理成熟度：draft
---

# 结构化保存迁移路线（第 3 步）

> **路线演进声明（2026-11-26 人类裁决）**：本文原 S10 切片（Rust `DocProjection` + `doc.apply_block_changes`）作为过渡中间轨，**已被 DOCX 2.0 零 HTML 彻底切轨路线取代**（见 §7）。S10 轨道将在 Phase A 中下线，防止与 DOCX 2.0 写回产生优先级冲突；工作区独立 `.html`/`.htm` 文件（`editFormat = "html_file"`）属独立业务分支，完全不受影响。

> 前置已完成：读侧默认改用结构化投影装载（`a44dc14`），失败回退 HTML；
> 影子比较在 5 份真实文档上收敛（除已接受的代码块换行与"记录+暂定通过"的分页差异）。

## §1 现状

| 环节 | 现状 |
|---|---|
| 打开 | 一次 OOXML 读取 → 投影 + HTML；编辑器优先用投影装载 |
| 会话真值 | `EditSession.content` 仍是 **HTML 字符串** |
| 保存 | `editor.getHTML()` → Rust 整篇解析 → 按 `docxIndex` 逐块与原文比较 → 未改动块保留字节 |
| 差异 | 保存侧要重新解析整篇 HTML；HTML 序列化损失（如行距、样式细节）会进入比较与写回 |

## §2 目标

会话真值改为"结构化文档 + 块级变更"：保存时只提交**变更集**，Rust 侧按变更应用，
不再重新解析整篇 HTML；未改动块继续字节保留。

收益：保存更快、比较更准（不经过 HTML 序列化）、后续可支撑协同/撤销粒度。

## §3 切片

| 切片 | 内容 | 行为变化 | 验收 |
|---|---|---|---|
| **S10-1** | 会话并行保存结构化快照（`blocks` + 指纹），不改任何现有路径 | 无 | ✅ 已完成（见 Issue Trace）；快照可序列化/恢复，指纹用于 S10-2 判定重算 |
| **S10-2** | 从编辑器文档生成块级变更集（update/insert/delete/move），只写诊断不应用 | 无 | ✅ 已完成（见 Issue Trace）：空/单条 update/delete+insert 三例锁定 |
| **S10-3** | Rust 新增 `apply_block_changes`：按变更集应用，未改动块字节保留（载荷=结构化块模型） | 新增 IPC，未接线 | 与现有 HTML 保存结果做 byte 级对照 |
| S10-3a | 编辑器文档 → 块模型（结构化载荷） | 无 | ✅ 已完成：装载→回算得到同一份块模型（Issue Trace） |
| S10-3b | Rust 按变更集写回（段落类） | 无（未接线） | ✅ 已完成：组合增删改 + 与 HTML 保存 byte 级一致（Issue Trace） |
| S10-3c | IPC `doc.apply_block_changes` + TS 客户端 | 无（未接线） | ✅ 已完成（Issue Trace） |
| S10-4a | 线上变更集生成器 + 保存开关（默认关） | 无 | ✅ 已完成（Issue Trace） |
| **S10-4** | 保存提交切换为变更集；异常回退 HTML（开关可控） | **有** | ✅ 已接线并通过真实文档验收；**默认开启**（置 `0` 回退） |
| S10-5 | 保存影子：同一编辑两条路径比较 document.xml | 无 | ✅ 已完成：段落/增删/标题/列表四类一致（Issue Trace） |
| **S10-5** | 保存影子：同一编辑分别用 HTML 与变更集保存，`document.xml` 对照 | 无 | ✅ 已完成（Issue Trace） |

## §4 关键约束

1. **写侧不可回退**：S10-4 之前不得改变任何保存行为；S10-4 必须有与 HTML 保存等价的可验证证据。
2. **字节保留不变**：未改动块仍走原文切片；变更块的写回沿用现有段落/表格生成器。
3. **回退开关**：S10-4 起提供 `binder.bdocxStructuredSave`（默认开，置 0 回退 HTML），诊断计数可查。
4. **指纹**：S10-1 的结构化快照需带稳定指纹（与 HTML 的 `contentHash` 并存），用于判断会话是否被外部修改。

## §5 风险与应对

| 风险 | 应对 |
|---|---|
| 变更集漏掉编辑器内的隐式变化（属性继承、列表重编号） | S10-2 的诊断在真实文档上比对"变更集重放结果 vs 编辑器文档" |
| Rust 侧应用与 HTML 保存结果不一致 | S10-3 起持续做 byte 级对照，差异必须解释 |
| 会话持久化/恢复格式变化导致旧会话不可恢复 | S10-1 只增字段，旧会话按缺失处理并回退 HTML |
| 修订回灌路径（`revisionBlocks`）与新保存不一致 | S10-4 前梳理并补对照用例 |

## §5.1 结构化保存覆盖矩阵（2026-11-14）

| 块 | 内容编辑 | 结构编辑 | 备注 |
|---|---|---|---|
| 段落/标题/引用/提示框/列表项 | ✅ | ✅ 增删块 | 影子对照一致 |
| 表格 | ✅ 单元格 | ✅ 增删行（整表重生成） | 影子对照一致 |
| 导入封面 | ✅ 按行补丁 | — | |
| Binder 封面 | ✅ 整块重生成 | — | 样式由 presentation 反解（非逐字节） |
| 目录 | ✅ 整块重生成 | — | 条目内容一致（非逐字节） |
| 受保护对象 | 只读（不改不进变更集） | — | |

## §6 当前阻塞与未决

- ~~性能对照（原方案第 4 步）~~：已完成。长文档（803 块）投影 222ms vs HTML 281ms，
  短文档持平；测量工具 `__bdocxBench()`，明细见 Issue Trace。
- 分页缝页码差异按"记录 + 暂定通过"处理（见 ED-X-R-04），不在本路线内。
- 表格上下移动/整表选中待人类补充复现步骤。

## §7 DOCX 2.0 彻底切轨与 HTML 路径退役路线（2026-11-26 生效）

目标：彻底消除 BDocx 编辑链的三轨并存（Legacy HTML / S10 / DOCX 2.0），实现 **100% 零 HTML 打开、恢复、后台保存与原位外科写回**；同时**严格隔离并保护工作区独立 `.html`/`.htm` 文件（`editFormat = "html_file"`）的独立业务分支**。

| 阶段 | 范围与核心改动 | 验收门槛 |
|---|---|---|
| **Phase A · 停 S10 与基线修复** | 停用 `isStructuredSaveEnabled()` / `isProjectionLoadEnabled()` 抢跑分支；`restoreSessionSnapshots` 补齐 `prefetchDocxV2BaseSession`；保存优先级唯一收敛至 DOCX 2.0。 | 活动与恢复标签 100% 持有 `v2Sess.baseBytes`；S10 不再拦截 `styleOverrides`/`headerFooterOverrides`/`noteOverrides`/`comments`。 |
| **Phase B · 零 HTML 装载与会话真值切换** | 后端新增受控原包读取（`is_bdocx` + `baseline` + 字节/样式报告）；`openDocument` / `Editor.tsx` 正式消费 `parseDocx` + `docxModelToPmJson`（`initialPmDoc`）装载；`edStore` BDocx `editFormat` 与持久化快照切至 OOXML-Native PM JSON（与 `html_file` 彻底解耦）；`saveSessionInBackground` 直接持 PM JSON 保存。 | 打开、冷启动恢复、切标签与 `saveAll` 零 `doc.open_for_edit` / `generateJSON(html)` 调用；独立 `.html`/`.htm` 文件打开/编辑/源码/保存零回归。 |
| **Phase C · 补齐 `pmToDocxPatch.ts` 8 类写回缺口** | 在 `src/docxEngine/pmToDocxPatch.ts` 实现新建图片与函数图（`word/media/`、`.rels`、`[Content_Types].xml`、`wp:docPr/@descr`）、公式（OMML）、新建超链接、新建列表、新建受保护对象与高级块（`columnChart`/`shape`/`callout`/`coverPage`/`tocBlock`）原生 OOXML 写回；彻底删除 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK` 与 `v2Loader="0"` 回滚。 | 全部 8 类场景新建→保存→重开真机与单测往返通过，通过 `ooxml_validator` 硬校验，函数图重开恢复 `编辑函数` 入口。 |
| **Phase D · 退役旧通道与跨模块收口** | 退役 BDocx 编辑链对 `doc.open_for_edit` / `doc.save_from_edit` / `doc.apply_block_changes` 与 S10 模块的调用；评估并收口 AG（`ag/blocks.rs` + `bdocx-agent-capabilities.json`）与 DE（`de/routes.rs`）的 HTML 契约；保留 `prv.export`、`ws.create_doc`、`@xxx.docx` 提取与 `ooxml_validator`；`route_save_ooxml_package` 补齐 `SM-DOC-01` 状态广播。 | `governance:audit` 0 error；前端/Rust 全量测试通过；工作区 `.html`/`.htm` 独立测试全绿。 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-13 | `1c3f903` 之后 | 首次登记路线与切片 |
| 2026-11-24 | 归档修订 | 归入 DOCX 专题，统一变更记录格式。 |
| 2026-11-26 | DOCX 2.0 切轨 | 声明 S10 中间轨被 DOCX 2.0 全面取代，新增 §7 四阶段（Phase A–D）零 HTML 彻底切轨实施路线与 `html_file` 独立分支保护条款。 |
