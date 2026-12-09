---
文档编号：PRV-M-D-01
文档状态：A
负责模块：PRV
文档职责：PRV 预览与输出模块级功能需求描述——声明模块级 REQ-PRV-*，承接产品级 REQ-CORE-004/009 与 v1 范围冻结（音视频预览纳入、Excel 原件只读，PPTX 的 PRV 呈现只读），界定原生 docx 语料实测只读预览 / Excel·PPT 预览 / 音视频预览 / 打印与导出
上游约束：A-CORE-C-D-01_产品概述.md（REQ-CORE-004/009）、R-CORE-X-D-02_Agent1.0冻结能力基线.md（P0/P1 与不可突破边界）、A-CORE-C-P-01_APC.md（§4.1 PRV 职责、§9）、A-CORE-X-L-01_总体开发路线图.md（§2 v1 范围冻结：音视频纳入、PPTX 编辑由 ED 承载）、A-SYS-C-T-01_系统总体架构.md（§4 PRV→WS）、A-DOC-M-T-01_文档转换技术设计.md（PRV 原生预览与 DOC 编辑链双链分离、`BR-DOC-DATA-001`、纯 Rust `prv.export`、DOC-03 联合闭合）、A-WS-M-T-01_工作台技术设计.md（X-FORBID-004）、ADU.md（§3.2）
直接承接：PRV L2 技术设计（预览呈现契约 / 打印导出管线）经 REQ_MAP 映射 RULE/CHAIN/CONSTRAINT/TERM；与 DOC 联合闭合 DOC-03（原生 docx/pptx 归 PRV 入库原生引擎呈现，xlsx/xls 解析与纯 Rust 导出归 DOC）
使用边界：本文是 L1 功能需求描述层，仅声明 REQ-PRV-*；**代码不得直接映射 REQ**（ADU §3.2）；原生 docx/pptx 只读预览归 PRV 前端内化原生引擎（`src/components/prv/{docx-parser,pptx-parser}` + `src/documentLayout`），`.pdf` 经 `prv.preview` 直出，xlsx/xls 结构化解析与 DOCX/HTML/Markdown/TXT 纯 Rust 互转归 DOC；BDocx 编辑归 ED；文件读取经 WS
变更要求：PRV 职责或预览范围变更（尤其涉 v1 冻结项）须先经 APC 授权再回写本文；REQ 增删按 ADU §3.2
治理成熟度：draft
---

# Binder PRV 预览与输出功能需求描述（L1）

## §1 文档定位

```
产品概述(REQ-CORE-004/009) + v1 范围冻结 → 本文(REQ-PRV-*) → REQ_MAP → PRV L2 规则(SSOT) → 代码(@GOV)
```

PRV 是**预览与输出模块**：承载多格式只读预览（基于内化 `src/components/prv/{docx-parser,pptx-parser}` 与 `src/documentLayout` 的原生 DOCX/PPTX 前端原生引擎、Excel/表格 calamine 结构化解析、音视频系统解码）与打印/导出
（APC §4.1）。v1 冻结边界（2026-06-09 人类确认，2026-11-09 `DOCX-NATIVE-ALIGNMENT-01` 收口）：**音视频预览纳入 v1；PRV 提供 Excel/PPTX 预览与输出，普通 PPTX 在 ED 编辑（2026-11-23 范围更新）；全面剥离 LibreOffice 与 Pandoc 等外部转换器依赖，导出 PDF 收敛至原生打印**。PRV 依赖 WS（文件边界）。取材台账 §4.7。

## §2 模块定位与职责

| # | 职责 | 锚定 |
|---|---|---|
| P-J1 | 原生 docx 只读预览：前端内化原生分页引擎（`DocxPreview` / `src/components/prv/docx-parser` + `src/documentLayout`）只读呈现，零外部转换器调用且不改写原文件 | REQ-CORE-004、A-DOC-M-T-01 |
| P-J2 | Excel / PPT 预览：前端内化原生 PPTX 预览与表格式只读预览，**无编辑入口** | REQ-CORE-004、v1 冻结 |
| P-J3 | 音视频预览：workspace 内音视频资源的播放预览 | v1 冻结（纳入） |
| P-J4 | 打印与导出：预览内容原生打印输出（`window.print`）与纯 Rust 文档互转（DOCX/HTML/Markdown/TXT，零 Pandoc），PDF 走系统打印 | REQ-CORE-004 |
| P-J5 | 离线可用：预览/打印/导出不依赖在线 | REQ-CORE-009 |

> 边界澄清：**原生 DOCX 只读预览与 BDocx 双轨入口（2026-11-09 `DOCX-NATIVE-ALIGNMENT-01` 架构裁决）**：
> 1. **原生 DOCX（`is_bdocx = false`）**：点击直接进入 `PRV` 原生流式分页只读预览（`DocxPreview`，基于内化 `src/components/prv/docx-parser` 与 `src/documentLayout`，零 LibreOffice/Pandoc 调用；支持基于 `(relPath, fileSize, mtimeMs)` / 内容哈希缓存、大 DOCX 字节/节点上限保护及字体替换/公式呈现反馈），原文件严格只读不写回；预览工具栏只提供 `[只读预览]` 徽标、`[- 100% +]`（适用时）和 `[本地打开]`。原生 DOCX 的 `[创建编辑草稿]` / `[打开编辑草稿]` 是 ED-X-D-01 §13 的过渡入口：文件树、标签页入口覆盖并验证后从预览工具栏移除；预览不提供导出/打印。
> 2. **BDocx（`is_bdocx = true`）**：原生 DOCX 的 EditDraft（严格后缀 `*.draft.docx`）及通过 Binder 文件树/Agent 新建的 `.docx` 点击直接进入 `ED` 富文本编辑；`BDocx` 由纯 Rust OOXML 引擎 `native_docx` 解码与块级写回。
> 3. **Excel / PPT**：**PRV 只读呈现**（标准 XLSX 编辑入口归 WS/ED）；`.pptx` 采用 `PRV` 前端原生幻灯片只读预览（`PptxPreview`），`.xlsx/.xls/.csv/.tsv` 采用表格式只读预览。

## §3 能力范围（PRV v1）

**IN**：原生 DOCX 前端原生分页只读预览；PPTX 前端原生只读预览；Excel/表格只读预览；音视频播放预览；打印输出；纯 Rust 文本格式导出（`md/markdown/txt ↔ docx`，零 Pandoc）；以上全部离线可用。

**OUT**：任何编辑能力（由 ED 承载；原生 DOCX 通过即时创建/打开 EditDraft 转入 ED 编辑，普通 PPTX 编辑由 ED 承载）；旧版二进制格式（`.doc`/`.ppt`，声明不支持并引导「本地打开」）；
DOCX 编辑态解析写回、calamine 表格解析与纯 Rust 导出内核（DOC，DOC-03 联合边界）；文件 I/O（经 WS）。

## §4 代表性流程（契约级，APC §7）

**P1 · 多格式预览**

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | 用户 | 选定 workspace 内文件 | PRV 按格式路由预览管线（原生 docx/pptx 走前端原生引擎；xlsx/csv/tsv 走表格预览；媒体直出；.doc/.ppt 显式提示不支持） | 只读预览呈现 | 2 | 转换/解码/不支持→明确失败/提示态呈现，不静默空白 |
| 2 | 用户 | 打印/导出意图 | PRV 执行打印输出/导出（DOCX/HTML/Markdown/TXT 互转；PDF 为系统打印存储） | 打印任务/导出文件 | 终态 | 导出目标在 workspace 内（越界拒绝）；失败回统一错误形状 |

> Excel/PPT 预览呈现中**不提供任何编辑交互**（预览画布保持只读）。

## §5 模块级需求声明（REQ-PRV-*）

<!-- REQ
req_id: REQ-PRV-001
title: 原生 docx 只读预览与 EditDraft 入口分流
owner_module: PRV
status: active
summary: 原生 docx（is_bdocx = false）由前端仓内原生分页渲染引擎（DocxPreview）只读呈现，零外部转换器调用；支持流式纸张排版、分页指示、大文档上限保护与字体替换提示，并提供过渡期 [创建编辑草稿 / 打开编辑草稿]（doc.create_draft(overwrite=false)）入口，文件树/标签页入口覆盖后移除；解析失败呈现明确失败态
source_doc: REQ-CORE-004、A-DOC-M-T-01（BR-DOC-DATA-001 双链分离、REQ-DOC-004）
acceptance: 原生 DOCX 直接进入原生只读预览，零外部转换器调用且不修改原文件；工具栏可即时创建或打开同目录 EditDraft（*.draft.docx）并跳转 ED；大文档超限与解析失败态明确
open_issues: 无
-->

<!-- REQ
req_id: REQ-PRV-002
title: Excel / PPT 预览（无编辑入口）
owner_module: PRV
status: active
summary: workspace 内 Excel/ODS/PPT 文件可只读预览并打印/导出；普通 PPTX、标准 XLSX 新建与可编辑副本的编辑另走 ED
source_doc: REQ-CORE-004（PRV 预览职责）、路线图 §2 v1 冻结
acceptance: Excel/ODS/PPT 可预览、可打印/导出；预览视图保持只读，PPTX 编辑从 ED 进入（验收可静态+交互核验）
open_issues: 预览转换归属（DOC 扩展预览链 vs PRV 自带）联合 DOC 解除 DOC-03（§7 PRV-01）
-->

<!-- REQ
req_id: REQ-PRV-003
title: 音视频预览
owner_module: PRV
status: active
summary: workspace 内音视频资源可播放预览（v1 冻结纳入）；解码失败呈现明确失败态；格式支持范围 G2 界定
source_doc: 路线图 §2 v1 冻结（音视频纳入，归 PRV）
acceptance: 常见音视频格式可在应用内播放预览；不支持格式有明确提示
open_issues: 支持格式清单与解码能力边界（系统解码 vs 自带）归 PRV G2（§7 PRV-02）
-->

<!-- REQ
req_id: REQ-PRV-004
title: 打印与导出
owner_module: PRV
status: active
summary: 预览内容可打印输出与导出（导出格式清单 G2 定，含 docx/md/html/txt/EPUB）；导出文件落 workspace 内（越界拒绝）；编辑文档的打印友好分页呈现由 ED 提供、输出管线归 PRV
source_doc: REQ-CORE-004、A-ED-M-T-01（BR-ED-DATA-003 分工）
acceptance: 可打印与导出（含 `.md/.txt/.docx` → `.epub` 单源导出，以及多章节 `.epub`：按清单顺序写 spine/nav、章内 h1/h2、封面入包、跨章图片隔离、中文/空格 href 编码；EPUB 3 包结构合规、失败不留半成品）；导出落 workspace 内；失败回统一错误形状
open_issues: 导出格式清单与管线归 PRV G2（§7 PRV-03）
-->

<!-- REQ
req_id: REQ-PRV-005
title: 离线可用
owner_module: PRV
status: active
summary: 预览/打印/导出全链离线可用，不依赖在线鉴权（REQ-CORE-009：预览打印属本地功能）
source_doc: REQ-CORE-009
acceptance: 断网时预览/打印/导出可用
open_issues: 无
-->

## §6 模块边界与约束（边界闭合）

- **只读硬边界**：PRV 无编辑能力；普通 PPTX 编辑归 ED，标准 XLSX 新建与可编辑副本归 ED。
- **双链分离承接**：原生 docx 由 PRV 前端原生引擎（`src/docxEngine/` + `src/documentLayout/`）只读呈现，Excel 消费 DOC calamine 解析，BDocx 编辑归纯 Rust `native_docx` + ED，预览链与编辑链无功能黏连（`BR-DOC-DATA-001`）。
- **文件边界**：读取与导出落点均经 WS、限 workspace 内（X-FORBID-004）。
- **状态机阈值预判**：预览/打印为请求-响应式呈现，预判豁免建机，G2 复核（若引入预览缓存编排/
  长转换队列则评估建机）。
- **L4 原料边界**：取材台账 §4.7（含音视频相关 §4.14 VAL 审计参考），原料不为权威。

## §7 G1 问题暴露清单

| 编号 | 分类 | 状态 | 处置 |
|---|---|---|---|
| PRV-01 | BOUNDARY_OPEN | 显式延期 | Excel/PPT（及音视频转码如需）预览转换归属——DOC 扩展预览链 vs PRV 自带，PRV G2 联合 DOC 解除 DOC-03 |
| PRV-02 | BOUNDARY_OPEN | 显式延期 | 音视频支持格式清单与解码边界（系统解码优先）归 PRV G2 |
| PRV-03 | BOUNDARY_OPEN | 显式延期 | 导出格式清单与打印管线归 PRV G2 |
| PRV-04 | FLOW_INCOMPLETE | 显式延期 | 状态机豁免预判待 PRV G2 复核 |
| PRV-05 | ACCEPTANCE_MISSING | 部分关闭 | 定性验收已入 §5；量化指标（预览首屏延迟）延 G5 NFR |

## §8 后续动作

1. 待人类宣布 PRV G1 闭合后进入 PRV G2：预览呈现契约、Excel/PPT 转换归属（联合 DOC 解除
   DOC-03）、音视频格式边界、打印导出管线、豁免复核。
2. G2 经 REQ_MAP 映射 REQ-PRV-001~005。

## 工作区 HTML 嵌入

<!-- REQ
req_id: REQ-PRV-006
title: 工作区 HTML 组件预览
owner_module: PRV
status: active
summary: 嵌入块在正文原位加载工作区 HTML 入口和相对资源，默认支持 CSS，脚本由用户显式启用。
source_doc: ED-PRV-EMBED-01
acceptance: 未启用脚本、启用脚本和资源缺失均有可见状态。组件只读取会话授权目录内允许的资源，关闭或切换工作区后会话失效。
open_issues: Agent 整文操作与静态导出在后续阶段验收
-->

嵌入块在正文原位加载工作区 HTML 入口和相对资源，默认支持 CSS，脚本由用户显式启用。 未启用脚本、启用脚本和资源缺失均有可见状态。组件只读取会话授权目录内允许的资源，关闭或切换工作区后会话失效。

## 独立 HTML 正文与交互

<!-- REQ
req_id: REQ-PRV-007
title: 独立 HTML 隔离运行
owner_module: PRV
status: active
summary: 独立 HTML 会话可原位加载完整页面或交互部分。活动文档自动呈现 CSS，macOS 在隔离会话内自动运行文档声明的脚本；视图工具栏支持停止、恢复及重新加载。
source_doc: ED-HTML-LIVE-01
acceptance: 正文修改和保存保留运行实例。资源仍限定于活动工作区内的组件目录，关闭时释放会话。
open_issues: 平台和复杂布局的能力边界以实际验证为准
-->

独立 HTML 会话可原位加载完整页面或交互部分。活动文档自动呈现 CSS，macOS 在隔离会话内自动运行文档声明的脚本；视图工具栏支持停止、恢复及重新加载。 正文修改和保存保留运行实例。资源仍限定于活动工作区内的组件目录，关闭时释放会话。

<!-- REQ
req_id: REQ-PRV-008
title: 独立 HTML 零信任来源安全分级、运行态探针与静态定格输出
owner_module: PRV
status: active
summary: 对工作区内独立 HTML 执行受控来源信任分级：外部拷入或完整性摘要未匹配的未知来源 HTML 默认以静态零脚本安全态（空 sandbox 且阻断一切外网连接、远程脚本、表单与顶层导航）装入预览与画布检视；仅工作区受控创建或经用户对当前文件摘要显式授权的 HTML 可在无同源权限、零外网、零本地文件 I/O 的隔离沙箱中运行脚本并回传运行态健康/断言探针诊断；打印与导出 PDF 时按定宽画布冻结当前 DOM 状态与动画帧输出确定性静态页面。
source_doc: REQ-CORE-001、REQ-CORE-004、2026-12-02 人类确认外部 HTML 安全底线与定宽定格原则（binder-html-foundation-plan-2026-12.md）
acceptance: 未登记或已被外部修改的 .html 打开时默认零脚本执行、零远程请求且显式提示安全状态，同时静态画布检视与编辑仍正常可用；显式启用沙箱脚本后，远程外链脚本、fetch/XHR/WS 外联、弹窗与导航均被 CSP 与 sandbox 硬阻断；探针仅接受匹配当前版本令牌的白名单诊断包（捕获脚本异常、横向溢出与校验断言），阻塞脚本可一键停止回退静态态；打印/导出冻结当前帧与数据态，不产生空白框或横向截断。
open_issues: 跨平台 WebView 打印分页细粒度表现随桌面真机验证持续标定
-->

| step_id | actor | input | action | output | next_step | exception |
|---|---|---|---|---|---|---|
| P-H1 | ED → PRV | 工作区 `.html` 路径、内存预览源与信任请求 | PRV 核验工作区路径守界与信任态；`Untrusted` 强制下发空 `sandbox` 与禁脚本 CSP，`Trusted`/显式授权下发 SHA-256 脚本白名单与 `connect-src 'none'` 隔离头 | 隔离预览会话 URL + 安全模式回执 | P-H2 | 路径越界或超 16MB 立即拒绝，不创建会话 |
| P-H2 | 沙箱探针 → ED | 版本化 `postMessage` 诊断包 | 校验版本令牌与消息白名单，上报几何选区、运行态错误、溢出与断言结果，或接收热补丁局部更新 | 实时健康度与画布反馈 | P-H3 | 伪造消息直接丢弃；脚本无响应允许随时销毁会话回退静态态 |
| P-H3 | 用户 → PRV/ED | 触发打印或静态导出 | 冻结当前运行帧与数据状态，注入静态安全 CSP / `@media print` 定宽规则后交原生打印管线 | 确定性静态分页输出 | 终态 | 导出目标冲突或越界由 WS/PRV 拒绝 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版（P4，五模块 L1 收尾）：PRV 预览与输出模块级 L1；声明 REQ-PRV-001~005（docx 全保真预览 / Excel·PPT 预览无编辑入口 / 音视频预览 / 打印导出 / 离线可用），承接 REQ-CORE-004/009 与 v1 范围冻结；只读硬边界与双链分离承接；G1 暴露清单 PRV-01~05（Excel/PPT 转换归属联合 DOC-03） |
| 2026-07-21 | v1.1 | 审计修正：REQ-PRV-001 的“全保真”改为以 LO 语料实测为准的只读预览目标，明确不构成对任意 Office 文档的无条件承诺；DOC 工具、启动、字体覆盖和转换故障均须显式呈现。 |
| 2026-08-13 | v1.2 | AG-1.0-R3-REQUIREMENTS-01：原生 DOCX 固定为只读预览/分析，编辑请求离开预览链并创建 BDocx 编辑副本；修正原生 DOCX 可编辑的遗留表述。 |
| 2026-11-06 | v1.3 | PRV-DOCX-NATIVE-PREVIEW-01 / PRV-PPTX-NATIVE-PREVIEW-01：按人类确认的终局双路径边界更新 §2 边界澄清——原生 `.docx`（`is_bdocx = false`）点击进入 `PRV` 原生分页只读预览（`DocxPreview`，零 LibreOffice 调用，全产品唯一原生 DOCX 预览场景），通过 `[创建草稿进行编辑]` 转入 `BDocx`；`BDocx`（`is_bdocx = true`）点击直接进入 `ED` 编辑；`.pptx` 采用 `PRV` 原生幻灯片只读预览（`PptxPreview`）。 |
| 2026-11-06 | v1.4 | DOC-PRV-LO-REMOVAL-01：全面剥离 LibreOffice 依赖；旧版二进制格式（.doc/.ppt）声明不支持，导出 PDF 收敛至原生打印。 |
| 2026-11-07 | v1.5 | DOCX-NATIVE-ENGINE-01：修订 REQ-PRV-001 与边界澄清，废除 BDocx 降级中转概念，确立原生 DOCX 原生流式多页预览与 ED 原生直接编辑双模式协同。 |
| 2026-11-09 | v1.6 | DOCX-NATIVE-ALIGNMENT-01：修正 v1.5 偏离，恢复原生 `.docx`（只读预览 + `[创建编辑草稿 / 打开编辑草稿]` `doc.create_draft(overwrite=false)`）与 `BDocx` 双轨边界；预览引擎锚定前端原生 OOXML 渲染引擎，补充大文档上限保护、缓存与字体替换提示；`prv.export` 从 Pandoc 切换为纯 Rust DOC 导出引擎。 |
| 2026-11-12 | v1.7 | ED-X-D-01：预览工具栏收敛为只读查看（只读徽标/缩放/本地打开），移除导出/打印；原生 DOCX 草稿入口作为过渡例外保留，文件树/标签页入口覆盖后移除。 |
| 2026-11-13 | v1.8 | 编辑文档输出扩展为 DOCX/HTML/Markdown/TXT 互转；PDF 输出走系统打印“存储为 PDF”。预览仍不承担导出/打印。 |
| 2026-11-23 | PPTX G1 | 区分 PRV 只读呈现与 ED 演示文稿编辑入口。 |
| 2026-11-23 | XLSX G1 | 同步标准 XLSX 编辑的产品边界与模块验收。 |
| 2026-12-02 | HTML-UDE G1 | 新增 REQ-PRV-008（独立 HTML 零信任来源安全分级、运行态探针与静态定格输出）及 P-H1~P-H3 流程表。 |
| 2026-12-05 | PRV-LOWCOST-PREVIEW-02 | REQ-PRV-002 验收范围补 `.ods`（calamine 原生解析，只读表格预览）；图片类预览（TIFF 转码、HEIC 实机验证）归技术设计 §2 登记，不新增 REQ。 |
| 2026-12-05 | PRV-EPUB-EXPORT-01 | REQ-PRV-004 导出清单补 EPUB（单源 `.md/.txt/.docx` → `.epub`，PRV 管线）；多章节与阅读器明确不在本版。 |
| 2026-12-05 | EPUB G2 | REQ-PRV-004 扩展多章节 EPUB：顺序 spine/nav、封面 cover-image、跨章图片隔离、href 编码与原子落盘。 |
