---
文档编号：ED-M-T-01
文档状态：A
负责模块：ED
文档职责：ED 编辑器模块级 L2 技术设计（规则 SSOT）——富文本编辑运行时（TipTap）与编辑会话、block 模型与稳定 blockId 定位、md/docx 统一编辑模型、分页与图文媒体的呈现层纯化、编辑器装饰层（decoration）接口契约；承接 REQ-ED-001~009
上游约束：A-ED-M-D-01_编辑器功能需求描述.md（REQ-ED-001~009、ED-01~06）、A-CORE-C-P-01_APC.md（§4.1 ED 职责、§6 状态机阈值、§9 文件系统/离线边界）、A-SYS-C-T-01_系统总体架构.md（§4 ED→WS、X-SEQ-002）、A-SYS-I-P-01_数据结构定义.md（DocRef、X-SHARED-001）、A-SYS-I-P-02_IPC协议.md（统一错误形状 BR-SYS-OBS-002）、A-WS-M-T-01_工作台技术设计.md（BR-WS-DATA-001、BR-WS-PERSIST-001、X-FORBID-004）、A-WS-M-S-01_工作台状态机设计.md（SM-WS-01）、ADU.md（§3 RULE/CHAIN/CONSTRAINT/TERM 格式）
直接承接：本文 RULE/CHAIN/CONSTRAINT/TERM 为 ED 规则 SSOT，代码经 @GOV 映射；文档编辑会话状态机在 A-ED-M-S-01 定义并登记 A-SYS-M-S-01 总图；decoration 接口契约供 DE（diff 呈现）/ AG（局部修改呈现）G2 承接
使用边界：本文是 ED 规则 SSOT；不定义 diff 生成与终态（归 DE）、不定义 DOCX OOXML 解析写回或纯 Rust 二进制转换（归 DOC）、不做文件 I/O 与落盘（归 WS，ED 经 WS）、不锁定 TipTap/ProseMirror 具体版本与扩展集（延实现期选型记录）、状态机内部归 A-ED-M-S-01；inline-assist/autocomplete 业务归 AG（2026-06-11 人类确认），本文定义草稿编辑接口与 decoration 承载面
变更要求：blockId 稳定性语义变更须与 DE（diff 定位）联合复核；decoration 接口契约变更须复核 DE/AG 消费方；跨模块共享结构变更回写 A-SYS-I-P-01（X-SHARED-001）；TERM 一经被 term_ref 引用其 en 不可更改（ADU §3.0）
治理成熟度：draft
---

# Binder 编辑器技术设计（ED · L2 技术设计）

## 0. Terminology Registry

> ED 主责核心业务概念首批注册（跨 session 易漂移 + 代码有实体承载 + 命名混乱致规则误判），
> 承接 A-ED-M-D-01 §7 术语说明。如人类对命名有异议，可在本区域调整后重跑 generate。

<!-- TERM
term_id: TERM-ED-001
chains: ED-EDIT
zh: 内容块
en: Block
forbidden: 内容节点, 段落块, 文本块, 块节点, chunk
-->
ED 编辑模型的结构化组成单元，每个内容块具备稳定 blockId，是 diff 定位（DE）、@mention 引用锚
（REF）与分页切分的统一定位基准（REQ-ED-002）；普通编辑不改变既有 blockId，删除即失效不复用。

<!-- TERM
term_id: TERM-ED-002
chains: ED-DECOR
zh: 编辑器装饰层
en: EditorDecoration
forbidden: 高亮层, 标注层, 覆盖层, overlay层, 装饰器层
-->
ED 在编辑视图上承载非正文呈现（diff 高亮/审阅控件、局部修改提示）的呈现层；按 blockId 定位挂载，
按消费方（DE/AG）信号呈现与复位，自身不修改文档模型与落盘内容（REQ-ED-005）。

<!-- TERM
term_id: TERM-ED-004
chains: ED-EDIT
zh: 字符锚
en: CharAnchor
forbidden: 字符偏移锚, 文本锚, 偏移量锚, inline锚, 字符定位符
-->
会话内字符级内容锚：blockId + 块内纯文本偏移 {start,end}（偏移定义在块内纯文本平面，跨格式统一）。
纯文本/Markdown 锚有效期为编辑会话内；BDocx（DOCX 2.0）块锚经 `w14:paraId` + `customXml/binder-anchors.xml` 跨重开稳定继承，字符偏移仍按当前会话实时计算（REQ-ED-006，BR-ED-DATA-001/004）。

<!-- TERM
term_id: TERM-ED-005
chains: ED-EDIT
zh: 选区引用
en: SelectionRef
forbidden: 选区信息, 拖拽引用, selection数据, 选区数据
-->
编辑器选区的可传递引用：{path, blockId, start, end, text}（含字符锚 + 选区文本）。经受控查询接口
按需读取；选区拖拽入 AG 输入面时作为位置引用载荷（REQ-ED-006），跨模块传递按 REF 注入协议承接。

<!-- TERM
term_id: TERM-ED-006
chains: ED-EDIT
zh: 样式操作
en: StyleOp
forbidden: 样式指令, 格式操作, style命令, 样式patch
-->
受控样式修改操作单元：set_mark / unset_mark / set_block_attr，目标为字符锚区间或 blockId。
agent 样式修改的唯一操作形态（REQ-ED-007，BR-ED-DATA-005）；落盘路径按裁定 D-3 分流
（回合产出经 DE diff 裁决、显式内联视为用户编辑）。

<!-- TERM
term_id: TERM-ED-007
chains: ED-EDIT, AG-TOOL, DE-DIFF
zh: 表格操作
en: TableOperation
forbidden: 表格指令, 表格补丁, table命令
-->
针对稳定 `tableId` 与表格指纹执行的受限结构/属性修改单元。人工表格工具和代理
`table_ops` 共用同一 ProseMirror 规划器；代理产出仍须进入 DE Diff 裁决，不得提交原始 HTML。

<!-- TERM
term_id: TERM-ED-008
chains: ED-EDIT, AG-TOOL, DE-DIFF, DOC-CONVERT
zh: 图片操作
en: ImageOperation
forbidden: 图片指令, 图片补丁, image命令
-->
针对当前 BDocx 图片实例或稳定 Block 执行的受限图片修改单元。代理只可执行项目内图片的独立段落
插入与文档图片节点删除，并须进入 DE Diff 裁决；项目源文件不属于删除目标。

<!-- TERM
term_id: TERM-ED-010
chains: ED-EDIT, DOC-CONVERT
zh: 文档文字方向
en: DocTextDirection
forbidden: 竖排开关, 文本方向模式
-->
文档节级文字排布方向，覆盖 OOXML 四种标准模式（`lrTb` / `tbRl` / `tbRlV` / `btLr`），竖排测量直接读取真实 `writing-mode` 物理列宽并写回 `<w:sectPr><w:textDirection>`。

<!-- TERM
term_id: TERM-ED-011
chains: ED-EDIT, DOC-CONVERT
zh: 页面边框
en: PageBorder
forbidden: 纸张框线, 页框装饰
-->
挂载于每页 `.rm-page-backdrop::after` 的独立四边页面边框配置（线型、线宽、颜色、阴影与四边独立开关），并同步落盘至 `<w:sectPr><w:pgBorders>`。

<!-- TERM
term_id: TERM-ED-012
chains: ED-EDIT, DOC-CONVERT
zh: 页面行号
en: LineNumbers
forbidden: 段落编号条, 行标
-->
页面左侧行号呈现（`none` / `continuous` / `perPage`），以纯 CSS counter 渲染不污染正文与剪贴板，并同步落盘至 `<w:sectPr><w:lnNumType>`。

<!-- TERM
term_id: TERM-ED-013
chains: ED-EDIT
zh: 多页并排视图
en: MultiPageSpread
forbidden: 双页模式, 并排预览
-->
视图选项卡下的双页并排只读总览模式，经 `computeAdaptivePageZoom` 向下取整适配容器宽度，禁用克隆节点二次 `zoom`，点击任意页卡片即时返回单页编辑并定位目标页。

<!-- TERM
term_id: TERM-ED-014
chains: ED-EDIT
zh: 本地访问锁
en: LocalDocumentLock
forbidden: 文档真加密, OOXML加密
-->
基于 Web Crypto SHA-256 哈希与本机 `edViewPrefsStore` 的客户端视图访问锁，用于防止本机误查看或误编辑，不替代标准 OOXML 磁盘加密。

<!-- TERM
term_id: TERM-ED-015
chains: ED-EDIT
zh: 智能题注与交叉引用
en: CaptionAndCrossRef
forbidden: 图片说明条, 编号链接
-->
面向图片、表格与公式的自动序号题注（含按文档序重排与章节前缀）及 `#caption:` 页内跳转交叉引用。

<!-- TERM
term_id: TERM-ED-016
chains: ED-EDIT, DOC-CONVERT
zh: DOCX 2.0 内存会话
en: DocxV2Session
forbidden: V2缓存, 字节草稿
-->
`v2SessionStore` 持有的单文档零 HTML 内存会话状态（原始 `.docx` 字节、实时 PM JSON、样式/页眉页脚/脚注尾注/批注增量覆写），供 `pmToDocxPatch` 外科写回。

<!-- TERM
term_id: TERM-ED-017
chains: ED-EDIT
zh: 统一封面页
en: CoverPage
forbidden: 封套块, 封面占位
-->
由 `CoverPage` 扩展节点与 `coverStyle` / `accentColor` / 可编辑 `CoverLine` 子行构成的原生 DOCX 封面页模型，支持工具栏与代理编辑同源修改。

<!-- TERM
term_id: TERM-ED-018
chains: ED-EDIT
zh: 所见即所得分页符
en: PageBreak
forbidden: 强制换页线, 虚拟分页条
-->
支持 `pageBreakBefore`、`horizontalRule[dataPageBreak="1"]` 与段内 `hardBreak[docxPageBreak]` 的原生分页语义；分页视图下由物理页缝承担换页，常态隐藏非打印虚线，开启格式标记 `¶` 时零排版抖动显隐。

<!-- TERM
term_id: TERM-ED-019
chains: ED-EDIT, AG-TOOL
zh: DOCX 统一文档引擎
en: DocxUde
forbidden: 旧版BDocx引擎, HTML编辑引擎
-->
基于 ProseMirror JSON 与 8 个非内容域侧态的 DOCX 2.0 统一文档事务引擎（`src/docxUde/`），统一承接前台活跃编辑器与后台无头逻辑态的原子读写。

<!-- TERM
term_id: TERM-ED-020
chains: ED-EDIT, AG-TOOL
zh: UDE 动态操作目录
en: UdeOpCatalog
forbidden: 静态能力清单, 硬编码算子表
-->
由 `ude_op_catalog.json` 与运行时扩展自声明合成的单源能力目录，供 `docx_op_catalog` 按关键词/域按需检索。

<!-- TERM
term_id: TERM-ED-021
chains: ED-EDIT, AG-TOOL
zh: 统一文档逻辑态
en: UniversalState
forbidden: 临时态, 内存副本
-->
`DocxUde` 对单篇 DOCX 文档的正文 PM JSON 与侧域设置（节/页眉页脚/样式/脚注尾注/批注/水印/元数据）的原子快照抽象，活跃与无头会话同构。

<!-- TERM
term_id: TERM-ED-022
chains: ED-EDIT, AG-TOOL
zh: DOCX 零 DOM 体检器
en: DocxLinter
forbidden: HTML质检器, 8规则检查
-->
`src/docxUde/linter.ts` 实现的 15 规则 DOCX 2.0 结构与版式体检器（含 `PaginationExtension` 真实几何越界反馈），供 `docx_inspect(mode="lint")` 与 `docx_edit` 完稿自检闭环消费。

## §1 文档定位

本文是 **ED 模块**的 L2 技术设计，是 ED 规则的唯一来源（SSOT，APC §2/§3.2），承接 ED L1
（REQ-ED-001~009）：

```
REQ-CORE-002/004/009 → REQ-ED-001~009（ED L1）→ 本文 RULE/CHAIN/CONSTRAINT/TERM（SSOT）→ 代码(@GOV)
本文 ←引用← A-SYS-I-P-01（DocRef）、A-WS-M-T-01（文件 I/O 经 WS）、A-WS-M-S-01（SM-WS-01 save）
本文 →驱动→ A-ED-M-S-01（文档编辑会话状态机 SM-ED-01）→登记→ A-SYS-M-S-01 总图
本文 decoration 契约 →供→ DE G2（diff 呈现）/ AG G2（局部修改呈现）承接
```

边界（承 ED L1 §6）：

- 本文定义 ED **规则/链路/约束/术语**；编辑会话状态机内部归 A-ED-M-S-01。
- **TipTap/ProseMirror 具体版本、扩展集与自定义 schema 不在本文锁定**（ED-01）：本文以运行时无关的
  契约描述编辑模型语义，框架选型延实现期并补选型记录回填（§10）；APC §4.1 已锁"基于 TipTap"的
  运行时方向，本文不重议。
- diff 终态归 DE、二进制转换归 DOC、落盘归 WS；inline-assist/autocomplete 业务归 AG
  （2026-06-11 人类确认，A-SYS-M-S-01 §3），本文仅定 decoration 承载面。

## §2 技术分层与边界

```
ED 编辑运行时（本文 SSOT）
  ├─ 编辑会话与脏态（§3）        加载（经 WS）→编辑→脏态（驱动 SM-WS-01）→save（经 WS）
  ├─ block 模型与 blockId（§4）   结构化内容块 + 稳定定位（供 DE/REF/分页）
  ├─ md/docx 统一编辑模型（§5）   docx 经 DOC 转换进出，ED 无二进制处理
  ├─ 分页与图文媒体（§6）         呈现层纯化：布局不改模型；媒体资源经 WS 限界
  └─ 编辑器装饰层（§7）           decoration 接口契约（DE/AG 消费）
```

- ED 在 X-SEQ-002 分层下运行：编辑器（前端）经 Service→注册 command 触达 WS/Rust，**ED 无直接
  文件 I/O 路径**；目标路径受 X-FORBID-004 守护。
- 错误统一走 A-SYS-I-P-02 统一错误形状（BR-SYS-OBS-002）。
- 编辑功能离线可用（REQ-CORE-009）：编辑/分页/媒体呈现不依赖在线鉴权；AI 相关呈现（decoration 的
  局部修改内容）的产生归 AG（须过订阅门禁），ED 只呈现。

## §3 编辑会话与脏态（ED-EDIT）

编辑会话生命周期：打开（经 WS 读取内容→解析装载为编辑模型）→编辑（更新模型、产生脏态）→save
（经 WS SM-WS-01 落盘）→关闭（脏态须先保存或经用户确认丢弃）。解析失败降级只读（不建立可编辑
会话，不静默丢内容）；读取失败回统一错误形状，会话不建立。状态机为 SM-ED-01（A-ED-M-S-01）。

### §3.1 编辑器级操作与格式适配（ED-EDITOR-OPERATIONS-01）

> 2026-11-12 信息架构更新（ED-X-D-01）：生产工具栏已改为「顶部快速动作 + 居中 5 标签 + 可展开分区带」。
> 顶部为保存/导出/打印占位；撤销/重做只保留快捷键；查找/定位/字数/分页在“审阅”分区；缩放移至状态栏；
> Markdown 源码/富文本切换在“视图”分区。原“两行工具栏”段落保留为历史实现描述，当前入口以 ED-X-D-01 为准。

两行工具栏的第一行承载编辑器级操作：保存、撤销、重做、当前文档查找替换、定位、缩放、Markdown
源码/富文本切换与导出；文档内容格式操作仍位于第二行。所有替换必须经当前 ProseMirror 会话事务执行，
使其与键入相同地进入脏态和既有 save 路径，不能直接改 DiskState。

定位语义按编辑面区分：纯文本与 Markdown 源码按真实换行定位；富文本没有稳定的视觉折行，因此按
内容块（段落、标题、列表项等）定位，界面必须显式使用“段落”而非暗示视觉行。BDocx 的页码来自
BR-ED-DATA-003 已有的纯呈现分页缝，可用于选择、前后翻页和滚动定位，但不得写入 LogicalState 或
改变保存结果。

导出不属于编辑命令：工具栏向 PRV 已支持的 `prv.export` 发起格式转换（文本/Markdown/HTML ↔ DOCX）；输出 PDF 统一由编辑侧发起系统打印（`window.print()` / 存储为 PDF），PRV 只读预览工具栏不承担打印与导出（与 `A-ED-X-D-01` D2/D8/D9 及 `A-PRV-M-T-01` §2 对齐）。

### §3.2 文档工具增强与对象上下文（ED-DOCUMENT-TOOL-ENRICHMENT-01）

第二行的文字分组在 BDocx 与 HTML 中提供文字颜色、删除线、文字背景、上标和下标；不再单独建立颜色分组。
高亮收敛为「文字背景」（ED-HIGHLIGHT-BACKGROUND-01）：与文字颜色同款取色器，去除颜色即去除背景，移除
五色预设与清除高亮独立入口。当前 `bdocx-agent-capabilities.json` 为 `1.6.0`（删除线/文字背景/上标/下标/合并单元格尚标为 `unsupported`），`DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 将把工具栏真实能力、四方清单与 Word/WPS 真实 OOXML 往返测试逐项对齐收口。Markdown 不展示该组非子集能力，避免写盘后静默丢失。列表分组只允许当前 `listItem` 升降层级；插入分组可插入水平分隔线，但其是文档节点，不得被解释为分页、页面设置或输出指令。

`DOCX-NATIVE-ALIGNMENT-01` 工具栏与画布收口规则（Phase 2–5 约束）：
- **格式刷（`formatBrush`）**：提取并应用格式时必须覆盖标题（`heading`）并保留段落左右边距与边框属性。
- **结构扩展真实化（`裁决 2.1/2.2`）**：原「文本框」更名为**「边框底纹框（Callout）」**（双向映射 4 边 `<w:pBdr> + <w:shd> + <w:ind w:left w:right>` 与 `marginRight`/`indent_right_twips`；外来 `<w:txbxContent>`/`<v:textbox>` 保留来源结构，能安全定位的 VML 文本框开放普通文字编辑；Binder 工具栏新建的浮动文本框按同一受保护文本布局生成，并允许整块删除）；**封面页**使用 `<w:sdt>` 封面结构与 `<w:sectPr><w:titlePg/></w:sectPr>` 声明（移除硬编码 `"等线 Light"` 依赖）；**生成目录**使用 `TocBlock` + `<w:sdt>` + `TOC \o "1-3" \h \z \u` + `TOC1..9` 双向映射；**数学公式**使用 `MathNode` 双向映射 `<m:oMath>`（OMML ↔ LaTeX）。
- **页面设置 vs 阅读视图偏好严格隔离（`Q3=3A`）**：写入 OOXML 的页面设置（`pgSz`/`pgMar`/`cols`/`background`/简单页眉页脚/水印）与仅影响阅读体验的视图偏好（标尺、网格线、格式标记、深色纸张，严格归 `edViewPrefsStore`）必须在工具栏分区呈现，禁止混淆；页间/页脚分隔显示真实计算分页页码，禁止硬编码 `"— 第 1 页 —"`。
- **受控图片与受保护块（`5A/5B`）**：工具栏提供工作区图片选择器调用 `doc.import_project_image` 受控插图；含 `data-docx-protected` 的未纳入可编辑复杂 OOXML 节点渲染明确只读锁徽标并阻断误修改；移除编辑器遗留 `"正在转换文档…"` 旧提示文案。

图片和表格继续使用选中对象附近的临时工具组。独立图片段落可在 left/center/right 间切换，并只修改
承载图片段落的 `textAlign`；行内图片不提供此入口。表格合并要求当前矩形单元格选择，拆分只对已合并
单元格启用，列宽拖拽 `colwidth` 在 `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 目标双向写入 `w:tblGrid/w:tcW`。图片本地插入/替换走受控导入（工具栏工作区选择器 / 拖入 / 粘贴）、媒体身份与加载基线校验，禁止未受控本地路径或 Data URL 直连。

当前工具栏的完整功能矩阵、格式适配和转换风险见
`A-ED-X-R-03_编辑器工具栏功能与兼容性清单.md`。其中 capability manifest 仍标为 `unsupported` 的入口在未完成对应 Phase 2–5 真实 OOXML 往返测试闭环前不构成保存/重开保真承诺。

<!-- CHAIN
chain_id: ED-EDIT
主责模块: ED
status: active
risk_tier: P1
integration_test: src/components/ed/extensions/EditorExtensions.test.ts::Callout / CoverPage / TocBlock / MathNode / Pagination HR / Table colgroup 扩展往返与离线 NodeView 交互正常（无原生系统弹窗）
-->

<!-- RULE
rule_id: BR-ED-STATE-001
主链路: ED-EDIT
域: STATE
-->
文档编辑会话必须经完整生命周期管理：内容加载与 save 落盘全部经 WS（ED 无直接文件 I/O 路径，
X-SEQ-002/X-FORBID-004）；用户编辑、已有 LogicalState 的 DE 草稿 diff 预览，以及 pending 后打开文档的
DiffPayload 迁移都属于编辑操作，必须产生脏态并驱动 WS save 保存机（SM-WS-01 Idle→Dirty，X-INTER-001
转移点）。同一文档同一 ProposalBatch 的结构化多卡必须共享生成基线，把各卡互不重叠且可独立反向的
操作聚合预检后只 dispatch 一次前向事务；任一操作失败不得产生半应用，成功后每卡仍独立 pending，
整篇 session 版本推进不得使批内兄弟卡失效。已打开但非激活文档的预览必须经 ED session 受控事务修改 `EditSession.content`、递增 session
版本、刷新内容哈希并持久化 `ed_session_snapshots`；预览成功后 DiffCard 仍由用户接受/拒绝裁决，不得自动
accepted。有脏态的会话不得静默关闭或丢失，关闭前须保存或经用户显式确认丢弃；内容解析失败降级只读
而非静默丢内容；编辑功能离线可用，不依赖在线鉴权。状态转移归 SM-ED-01（A-ED-M-S-01）。

<!-- RULE
rule_id: BR-ED-STATE-003
主链路: ED-EDIT
域: STATE
-->
编辑会话必须处理外部变更（订阅 WS 外部变更事件，BR-WS-OBS-001，2026-06-12 缺口补遗）：
**无脏态**（Ready）收到外部变更→自动重载磁盘内容（重载后 blockId 按持久化/重建规则恢复，并给
非阻断提示）；**有脏态**（Editing）收到外部变更或保存冲突（SM-WS-01 saveConflict）→进入冲突
提示，由用户**显式**选择「保留我的编辑（后续保存须经覆盖确认，对接 overrideConfirmed）」或
「放弃我的编辑并重载」——不得静默覆盖外部修改、不得静默重载丢弃脏态，两个方向的内容损失都必须
经用户显式选择。状态转移归 SM-ED-01 的 Conflicted 态（A-ED-M-S-01）。

> **实现回写（2026-07-12）**：已落地保存冲突下限保护——`saveDocument` / `saveDocxDocument`
> 携带加载基线调用 WS/DOC 保存，收到 `WS_SAVE_CONFLICT` 后保持当前会话 dirty 并返回 `conflict`
> 信号；编辑器只在用户显式确认覆盖后以 `override=true` 重试保存。文件监视/`ws.external_change`
> 推送与无脏态自动重载仍按 WS SY-02 延后，不属于本轮已落地能力。

> **已打开文档 LogicalState 门禁（2026-07-18）**：激活文档正常态的唯一真源是已绑定
> `activePath/loadSeq/editFormat` 的 ProseMirror `doc` 实时序列化；标签切换过渡期若目标活动文档
> 的 `EditSession.content` 已存在，则该 session content 是待装载的活动 LogicalState，可供 AG
> 读取，不等待显示渲染；若目标 session 尚未载入则短暂等待，超时阻断。已打开非激活文档的唯一真源是
> `EditSession.content` 加 `sessionVersion/contentHash`。AG/DE 读取已打开文档时，ED 必须提供
> OpenDocSnapshot；已绑定 ProseMirror 无法序列化或缺少版本/哈希时阻断上游，不允许读取 DiskState 或
> `loadedContent` 旧快照。`ed_session_snapshots` 是该 LogicalState 的内部持久化镜像，不是用户文档写盘。
> `ed_open_tabs` 是编辑器打开集合、顺序与当前文档的控制态真源；启动恢复先以 `ed_open_tabs` 恢复标签集合，
> 再只对这些路径恢复 `ed_session_snapshots`。不存在 `ed_open_tabs` 的孤立 session 镜像不得恢复为打开文档；
> 恢复完成后当前文档必须同步为 ED active session，使 AG 轮次可直接读取其 LogicalState。
> workspace 切换/关闭和应用窗口关闭前必须先 flush 当前 `ed_open_tabs` 与 `ed_session_snapshots`；
> 正常编辑过程可做短防抖持久化，但退出/切换边界不得只依赖防抖。

### §3.3 多格式宿主路由与会话装载所有权（HOST-ROUTING-01，承 BR-SYS-DATA-012）

`editorHostRegistry` 是 ED 的宿主路由唯一入口，扩展名与打开表面的判定统一查 `src/types/fileFormats.ts`（`BR-SYS-DATA-012`），ED 内不得再持有第二份扩展名集合：

- `resolveEditorHostKind(tabKind, editFormat, relPath)`：`preview` 标签恒为 `preview`；`bpptx` / `bxlsx` / `html_file` 按会话格式直判；其余按格式表项回退，未知扩展名落 `rich_doc`（兼容历史会话）。
- **会话装载所有权**：`Editor.tsx` 只装载解析后宿主为 `rich_doc` 的会话。切换标签时，上一会话的序列化回写、会话快照持久化与滚动位置落盘同样只对 `rich_doc` 会话执行；非 `rich_doc` 会话由各自宿主（`HtmlCanvasEditor` / `PptxEditor` / `SheetEditor` / 后续 `plain_text` 宿主）独占装载，`Editor` 仅清空编辑器绑定与分页计时器后直接返回。
- 该约束用于消除「隐藏 TipTap 装载一份 + 真实宿主装载一份」的双重投影；`Editor` 不得成为所有会话的默认持有者。
- 宿主流转的调用方（`Workbench` 宿主分派、`OutlinePanel` 大纲归属判定）必须传入会话 `editFormat`，不得只凭扩展名推断。
- 后续 `plain_text` 宿主接入时，只需把格式表对应表项的 `host` 改为 `plain_text` 并在 `Workbench` 增加分支，`Editor` 的装载守卫无需再改。

### §3.4 纯文本宿主（PLAIN-TEXT-HOST-01）

<!-- RULE
rule_id: BR-ED-DATA-013
主链路: ED-EDIT
域: DATA
-->
纯文本族（`.txt` 及 `.json/.yaml/.yml/.toml/.xml/.css/.js/.ts/.py/.sql`）由独立 `PlainTextEditor`（CodeMirror 6）承载，不再进入 TipTap。宿主必须满足：

1. **逐字保真**：磁盘文本与编辑视图之间只允许做换行符表示转换——按原文件主换行符（`\r\n` / `\n` / `\r`）还原，Tab、行尾空行、BOM 与其余字节一律原样保留；禁止 `blockSeparator` 式重拼、禁止把 `\r\n` 静默归一为 `\n` 后写回。
2. **单一 LogicalState**：`edStore.sessions[path].content` 仍是唯一真值；CodeMirror 文档是其视图，编辑经 `updateContent` 回写并置 dirty，外部链路（Diff open_session / 重载）改写会话时视图被动回灌。会话装载与切换回写归 `plain_text` 宿主所有，`Editor` 只装载 `rich_doc`（§3.3）。
3. **表面能力对齐**（缺一不可）：无头会话（`SessionAdapter.text` 按表项 `host=plain_text` 匹配）、保存与冲突裁决（`saveDocument`；冲突须用户显式确认后才 override）、外部变更感知（会话内容变化回灌视图）、状态栏字数/行列、查找替换（CodeMirror search）、系统打印（整篇 `pre` 打印面，避免虚拟滚动截断）、`prv.export` 导出 docx/md/html/txt。
4. **编码策略**：仅 UTF-8 可编辑；非 UTF-8 在 `openDocument` 阶段由 `WS_NOT_UTF8` 明确拒绝并提示另存为 UTF-8，**不做自动转码、不写回**。GB18030 只读解码为后续决策项，未实现前不得以空内容兜底。
5. **Diff 接入**：注册 `plain_text` 宿主适配器，`DiffAnchor.text_line` 定位到行区间并选中滚动；`replace_document` 草稿预览仅在基线哈希一致时整篇应用，`rollbackDocumentDraft` 恢复 `draftBaseContent`。AI 上下文经 `edLocate.registerActivePlainTextSource` 读取同一 LogicalState。
6. **高亮边界**：宿主按扩展名懒加载轻量语言包（json/yaml/xml/css/js/ts/py/sql），只启用语法高亮，不引入补全/lint/格式化，也不得为高亮引入排版/分页语义（X-SHARED-003）；未登记语言保持纯文本，不影响编辑、保存与 Diff。

## §4 block 模型与稳定 blockId（ED-EDIT）

编辑内容以**内容块（Block，TERM-ED-001）**结构化建模：

- 每个内容块在创建时获得 blockId（不透明标识，生成算法延实现期，§10）。
- **稳定性语义**：不删除该块的普通编辑（改文字、改样式、块内操作）不改变其 blockId；块被删除则其
  blockId 永久失效且不复用；块分裂/合并的 blockId 继承规则延实现期敲定并回填本文（§10，ED-02）。
- **失效可感知**：上层（DE/REF）经 blockId 定位失败时必须获得明确的定位失败信号，不得静默错位。

<!-- RULE
rule_id: BR-ED-DATA-001
主链路: ED-EDIT
域: DATA
-->
编辑内容必须以内容块（Block）结构化建模并赋稳定 blockId：不删除该块的普通编辑不改变 blockId；
块删除后其 blockId 永久失效且不复用；上层模块（DE diff 定位、REF 引用锚）经 blockId 定位失败时
必须收到明确失效信号，不得静默错位呈现。**跨保存与关闭重开继承契约（2026-11-27 升级）**：
BDocx（DOCX 2.0 零 HTML 链路）必须将段落/标题 `blockId` 持久化为 OOXML 原生 `w14:paraId`（8 位 Hex，映射 `b_p_<HEX8>`），并将表格/SDT/图表/形状/文本框等非段落顶级块锚点持久化在包内 `customXml/binder-anchors.xml`（含 `blockKind + fingerprint` 回退匹配）；重开文档时优先继承持久化 `blockId`，不再以临时序号全量重建。blockId 若跨模块传递，其共享结构经 SYS 数据结构契约层定义（X-SHARED-001），ED 不私自定义跨进程传输结构。

### §4.1 字符级锚定与选区引用（PI-ED-10，承 REQ-ED-006）

块级锚之上提供**字符锚（CharAnchor，TERM-ED-004）**与**选区引用（SelectionRef，TERM-ED-005）**：
字符锚 = blockId + 块内纯文本偏移 {start,end}；**偏移定义在块内纯文本平面并按 UTF-16 code unit
计数**（JavaScript `String.length` / `textBetween` 语义，
跨 md/docx/html/纯文本统一，与序列化源码偏移无关——docx HTML 模型的标签偏移不作为锚定平面）。
光标/选区位置经**受控查询接口按需读取**（非常驻投影：选区高频变化，常驻投影引发重渲染风暴且
非业务态，X-FORBID-007 无涉）。

<!-- RULE
rule_id: BR-ED-DATA-004
主链路: ED-EDIT
域: DATA
-->
编辑器必须提供会话内字符级内容锚：以 blockId + 块内纯文本偏移 {start,end} 定位（偏移在块内纯文本
平面定义，跨格式统一）；光标与选区经受控查询接口按需读取（SelectionRef 含字符锚与选区文本）。
**锚有效期升级（2026-11-27，取代旧 Pandoc 期 D-2 0% 保留裁定）**：保存不打断内存模型、锚持续有效；
BDocx 经 DOCX 2.0 OOXML 原生 `w14:paraId` + `customXml/binder-anchors.xml` 持久化 `blockId`，同进程关闭标签重开后块级锚稳定继承（纯文本/Markdown 无内嵌块 ID 仍以会话内有效为准）；锚失效（块删除/偏移越界/外部工具篡改丢失）必须回明确失效信号，不得静默错位；跨进程重启的字符偏移重建仍受 `X-FORBID-011` 约束。字符锚/选区引用跨模块传递结构经 SYS 契约层定义（X-SHARED-001）。

## §5 md / b-docx / html 统一编辑模型（ED-EDIT）

Markdown、b-docx 与 **.html**（裁定 D-1，REQ-ED-008）在 ED 内共用**同一结构化编辑模型与交互**：Markdown 经统一 Markdown Codec 解析
装载；原生 `.docx` 不进入 ED 编辑态，只走 PRV 前端内化 `src/components/prv/docx-parser` + `src/documentLayout` 原生只读预览链（经 `doc.create_draft(overwrite=false)` 即时创建或打开 EditDraft `*.draft.docx` 后才可进 ED）；自 2026-11-26 DOCX 2.0 彻底切轨起，b-docx 由 DOC `doc.open_ooxml_package` 校验 `is_bdocx` 并提供原包字节基线，经共享统一 OOXML 引擎（`src/docxEngine/`）零 HTML 解析为 OOXML-Native ProseMirror JSON 进编辑，存盘时经 `pmToDocxPatch.ts` 原位外科写回字节包并经 `doc.save_ooxml_package`（`ooxml_validator` 硬门禁 + WS 原子落盘）写盘（DOCX 往返，REQ-CORE-004）；.html 为文本格式直接解析装载、
序列化 HTML 往返（读写经 WS 文本路径，**不经 DOC 二进制管线**，X-SEQ-004 无涉），且 .html 源可
落盘 `data-block-id`（blockId 跨保存稳定，锚定强于 md 不注入策略）。ED 组件层不私自绕过 `src/docxEngine/` 与 DOC 门禁直接操作 docx 字节。

> **格式与内容编码分离**：`editFormat` 决定 DiskState 的解析/保存管线（text/markdown/html/html_file）；
> `contentFormat` 决定 EditSession/OpenDocSnapshot 中 LogicalState 的序列化编码（text/html）。受支持
> Markdown 打开后以 `editFormat=markdown + contentFormat=html` 持有 ProseMirror 兼容 LogicalState；
> 非支持结构进入 `contentFormat=text` 源码保护路径。DiskState 原文不得与 LogicalState HTML 混用。

<!-- RULE
rule_id: BR-ED-DATA-002
主链路: ED-EDIT
域: DATA
-->
Markdown、b-docx 与 .html 必须共用同一结构化编辑模型（内容块模型，§4），纯文本继续使用 text 模型：Markdown 的 DiskState 必须经 Markdown Codec 进入 ProseMirror LogicalState，保存时从 LogicalState 经同一 Codec 序列化为 Markdown；b-docx 的磁盘包读取、`is_bdocx` 强校验、`ooxml_validator` 硬门禁与原子落盘由 DOC/WS 把关，前端经统一 OOXML 引擎（`src/docxEngine/`）零 HTML 解析与外科写回，ED 编辑器组件不得绕过该受控通道私自拼装或直写 docx 字节；原生 docx
不得直接进入 ED 统一编辑模型，必须先经 `doc.create_draft(overwrite=false)` 转成 EditDraft（b-docx）或走 PRV 只读预览；.html 为文本格式经 WS
文本读写路径直接解析/序列化往返，不引入独立转换管线；docx 往返中编辑模型与样式子集的承载范围以
本文与 DOC L2 的联合契约为准（ED-04/ED-05 延 DOC G2 联合敲定，本规则先锁分工：转换归 DOC、
编辑归 ED）。`editFormat` 与 `contentFormat` 必须分离并经 SYS OpenDocSnapshot 契约共享，AG/DE/会话恢复不得按文件扩展名猜测 LogicalState 编码。

### §5.1 Markdown Codec 与安全往返（ED-MARKDOWN-RICH-ROUNDTRIP-01）

- 默认方言为 CommonMark + GFM 项目子集：H1-H6、粗体/斜体/删除线、有序/无序/任务列表、嵌套列表、引用、行内/围栏代码、链接、图片、表格、分隔线与转义。
- Front Matter、脚注、数学公式、Admonition、Markdown 注释及无法由当前 schema 表达的任意 HTML 不在 v1 无损承诺内；命中后进入源码保护路径。
- 未编辑会话不得触发写盘或规范化；编辑后允许规范化 Markdown，但必须通过支持子集的语义往返校验。
- 四空格或 Tab 按 CommonMark 代码块语义处理，不用改写解析规则掩盖合法语法。

<!-- RULE
rule_id: BR-ED-DATA-006
主链路: ED-EDIT
域: DATA
-->
Markdown 文档必须走独立 `markdown` 格式管线：DiskState 经统一 Markdown Codec 解析为 ProseMirror
LogicalState，DisplayState 以标题、列表、引用、代码、表格等终态样式呈现，保存时从 LogicalState 经
同一 Codec 序列化回 Markdown；`.txt` 不得进入该管线。受支持 Markdown 的 session/OpenDocSnapshot
必须声明 `contentFormat=html`，源码保护路径声明 `contentFormat=text`；调用方不得按扩展名或内容前缀
猜测编码。解析失败或命中非支持结构时必须保留原始源码并降级，不得构造部分文档后继续保存。

<!-- RULE
rule_id: BR-ED-VERIFY-001
主链路: ED-EDIT
域: VERIFY
-->
Markdown 保存必须满足无静默丢失：支持子集执行 parse→serialize→parse 语义等价验证；未编辑文档不得
写盘或因打开/关闭产生规范化差异；序列化、校验或能力检查失败时必须停止写盘、保持 dirty 与原 DiskState，
并返回可诊断错误。任何非支持节点、mark 或块属性不得被静默删除、转为普通文本后假报保存成功。

### §5.2 样式投影与样式操作协议（PI-ED-11，承 REQ-ED-007）

文档样式对 agent **可读可编辑**：

- **读侧（样式投影）**：块结构化投影为 `{blockId, type, text, marks:[{type, range:[start,end],
  attrs}], blockAttrs}`（marks range 在块内纯文本平面，与字符锚同基准）；经 AG 读接口
  （ag.list_blocks 扩展，A-AG-I-P-01）供 agent 消费。
- **写侧（样式操作，StyleOp，TERM-ED-006）**：set_mark / unset_mark / set_block_attr，目标为
  字符锚区间或 blockId；必经 ED 受控编辑接口（ed.apply_edit op 粒度表，A-ED-I-P-01 §4.1）。
- **当前实现入口（2026-07-12）**：文本/块/整篇内容修改统一经 `applyEditOps()` 进入 ProseMirror
  doc（`replace_text` / `replace_block` / `replace_document`）；样式批量修改经 `applyStyleOps()`
  规划并应用单事务。DE 草稿应用、reject 回滚、示例 diff 生成均以当前编辑器 LogicalState 为准，
  不以 `edStore.EditSession.content` 派生缓存作为真值。
- **ProposalBatch 块级预览**：活动编辑器中，同文档同批且具有稳定 blockId/逐块 before/after 的多个
  `replace_block` 先聚合为一次 `applyEditOps()`；多个 `block_ops` 按下述结构化入口聚合。整篇、样式、
  表格、图片与 open_session 字符串载荷当前保持单卡，不得复制全文制造可独立裁决假象。
- **已打开非激活文档入口（2026-07-18）**：`draft_mode=open_session` 的文本/块/整篇 diff 不要求用户切换窗口；
  ED 必须在 `EditSession.content` 上执行 session apply 事务，先校验 `base_session_version` 与
  `base_content_hash`，成功后写回 content、递增版本、刷新哈希、置脏并持久化 `ed_session_snapshots`。
  失败时不得修改 LogicalState，不得改走后台 DiskState apply。
- **落盘分流（裁定 D-3）**：chat/agent 回合产出的样式修改进 DiffPayload 经 DE diff 裁决；当前
  编辑器草稿路径在 pending 时先经 ED 受控编辑接口应用为草稿，accepted 只确认，save 经
  SM-ED-01→SM-WS-01 落盘；用户显式触发的局部修改样式操作视为用户编辑直改（BR-AG-STATE-003
  语义，产生脏态经 SM-ED-01→SM-WS-01）。
- **草稿恢复**：包含 StyleOp 的 pending diff 被拒绝时，ED 必须用草稿应用前的完整编辑器内容恢复，
  不得只回滚单块纯文本；恢复仍经当前编辑器受控接口触发普通脏态/标签态投影。
- **能力清单与防御性校验（2026-07-28）**：代理可用 StyleOp 的名称、attrs 和 DOCX 往返等级由
  A-SYS-I-P-04 BDocxCapabilityManifest 声明；AG 必须在生成 PendingDiff 前校验。ED 的
  `planStyleOps()` 仍须对不可信历史/IPC 载荷做批内原子防御：只接受真实 mark 名
  `bold/italic/underline/strike/highlight/subscript/superscript/code/link/textStyle`，严格校验
  mark attrs、textAlign 目标节点和字符范围；任何未知项整批拒绝，不得等到事务执行中途才发现。

- **富文档结构化内容块（2026-07-30）**：活动 ProseMirror doc 是层级块结构唯一真源。
  `projectAgentEditableBlocks()` 遍历所有稳定 blockId 节点，投影 node type、role、父子层级、node JSON、
  fingerprint 与动态 capabilities；列表/listItem/blockquote 等非 textblock 容器只读，其 paragraph
  子节点独立可写，表格祖先和图片承载块不开放通用写能力。`applyStructuredBlockOperations()` 接受
  单卡 payload 或同文档同批、共享 base 的 payload 列表；前向先核对 batch/group_count、卡间目标互斥和
  可独立反向性，再聚合预检并以一个 transaction 倒序 replaceWith，避免多个列表条目被拼成单段或逐卡
  推进基准。Diff 拒绝只传本卡 payload，使用 exact beforeNode/afterNode 反向事务；节点在提案后被人工
  修改时转 conflict，不使用全文恢复覆盖其他卡或人工改动。

<!-- RULE
rule_id: BR-ED-DATA-005
主链路: ED-EDIT
域: DATA
-->
文档样式必须以机器可读结构投影（块级 marks/blockAttrs，range 在块内纯文本平面与字符锚同基准）
供 agent 读取；样式修改必须以样式操作（StyleOp：set_mark/unset_mark/set_block_attr，目标为字符锚
区间或 blockId）经 ED 受控编辑接口进入（X-FORBID-005），不得绕过接口直改编辑器模型。agent 样式
落盘路径分流（裁定 D-3）：chat/agent 回合产出经 DE diff 裁决；当前编辑器草稿路径由 ED 受控接口
先应用为草稿，accepted 后仍由普通 save 落盘（X-FORBID-006 不允许 AG 直接写文件），用户显式触发的
局部修改样式操作视为用户编辑直改并产生脏态；拒绝含 StyleOp 的草稿 diff 必须恢复草稿前完整内容，
不得存在绕过裁决的回合直写文件路径。样式操作必须经过格式能力检查：Markdown 仅允许目标方言可稳定
表达的 marks/blockAttrs；字体、字号、颜色、下划线、上下标、高亮、文本对齐等非标准能力在 Markdown
模式下必须禁用或返回明确不支持，不得允许编辑后保存静默丢失。已打开非激活文档的 StyleOp 自动应用需要无 ProseMirror runtime
事务；未具备时必须返回明确不支持并让 DiffCard 失效，不得降级为 DiskState 写入。

### §5.3 BDocx 表格操作协议（PI-ED-17）

BDocx 表格以表格操作（TableOperation，TERM-ED-007）表达受控结构与属性修改。操作目标由
`tableId + fingerprint` 锚定，坐标为 0 起逻辑行列；预览规划与实际应用必须共用同一执行器并整批原子
成功。支持集包括课题 A 的行列增删、表头、合并/拆分、纯文本单元格写入、文档流移动，以及课题 B 的
`set_cell_background`。

`set_cell_background` 只修改 `tableCell/tableHeader.backgroundColor`，不得改写单元格子树，因此富
文本、多段落和 inline atom 必须保持不变。颜色只接受不透明 `#RRGGBB` 或 `null`（清除）；合并单元格
只接受其左上锚。TableSnapshot 必须投影每个单元格的 `backgroundColor` 并把它纳入 fingerprint，使
底纹变化能够令旧建议过期。人工多单元格选择使用同一节点属性语义；代理只能使用 `list_tables`
公开的 capability。

人工 `move_table` 与删除表格入口采用当前活动表格邻近的临时按钮组，不在顶部工具组重复呈现。控件以当前
选区解析 tableId，并从选区 DOM 取得活动 table 所属的 TipTap `.tableWrapper`。控件须通过 portal
直接挂载到该 wrapper，并以 wrapper 内 absolute 布局固定在右上角；不得读取或换算 table、paper、
editor host、分页纸张、滚动内容或 viewport 的 top/left。TableView 的 `ignoreMutation` 明确忽略
wrapper 中 contentDOM 之外的 childList/attribute/characterData 变化，因此该外挂 UI 不进入
ProseMirror 文档模型。按钮采用右上方横向迷你工具条，wrapper 为所有表格保留一致的顶部安全区，工具
条不得覆盖表头或单元格，也不得因选区进入/离开导致表格上下跳动。选区离开表格即卸载；表格移动、
分页、缩放和滚动时由 DOM 归属自然跟随。
按钮只调用既有逐块上移/下移 TableOperation，
不可用方向禁用；`mousedown` 不得夺走编辑器选区，移动事务完成后须把选区恢复到同一 tableId，使
控件跟随移动后的表格。真实 TableView DOM 识别必须兼容 table 与 `.tableWrapper`，相同选区再次点击
也须通过 DOM 交互事件唤起控件；删除按钮调用既有 ED `deleteTable` 命令。该控件不引入拖动、任意
位置、浮动定位或嵌套表格跨容器移动。

<!-- RULE
rule_id: BR-ED-DATA-007
主链路: ED-EDIT, AG-TOOL, DE-DIFF
域: DATA
-->
BDocx 表格结构与受支持单元格属性必须以表格操作（TableOperation）进入 ED 受控编辑路径：
目标同时携带稳定 tableId 与 pre-update fingerprint，操作使用 0 起坐标并由同一 ProseMirror 规划器
完成预览与原子应用；任一操作、坐标、动态 capability 或基准不匹配时整批失败。单元格纯色底纹只允许
`set_cell_background(at,color)`，其中 color 为不透明 `#RRGGBB` 或 `null`，合并单元格只接受左上锚；
该操作只修改 tableCell/tableHeader 的 backgroundColor 属性，不得替换或降级富内容子树。

### §5.4 BDocx 图片操作协议

BDocx 图片代理修改以图片操作（ImageOperation，TERM-ED-008）表达。操作批次绑定当前
`sessionVersion + contentHash`；插入以稳定 Block 和 `before/after` 锚定，只生成包含一个图片的独立
顶层段落；删除以 `imageId + fingerprint` 锚定当前图片实例。预览与实际应用必须共用同一
ProseMirror 规划语义并整批原子成功。

`insert_image` 只消费 DOC 已物化的稳定媒体引用与 workspace 来源路径/内容哈希；可选 alt 与受限
正整数 width。`delete_image` 只删除 LogicalState 中的图片节点：独立图片删除其段落，唯一段落时保留
空段落，混排图片只删节点。两种操作都不得删除或改写项目源文件、接受原始 HTML、引入远程/data URL，
也不得扩展为浮动/绝对定位、任意坐标布局、裁剪、旋转或独立高度。非活动编辑器不具备图片节点事务，必须
明确拒绝而不是降级改写 DiskState。

### §5.5 工作区级保存全部（ED-SAVE-ALL-01，承 REQ-ED-019）

`⌘S` 由 Workbench 级 `WorkspaceSaveAll` 在 window 捕获阶段监听（`meta/ctrl + KeyS`，排除
`alt/shift/repeat/isComposing`），保存集合为 `tabsStore` 中所有 `kind="doc"` 且
`isDirtyTabState` 的标签；关闭标签后仍留在 `edStore.sessions` 的缓存会话不保存。活动文档仍走
`triggerActiveSave()`（Editor 保存链，含冲突确认与 BDocx 目录分页）；非活动文档由
`saveAllOpenDocuments()` 按 editFormat 从 `EditSession.content` 走按路径保存，不改变
`activeTabId/activePath/loadSeq` 或焦点。工具栏与状态栏保存按钮继续只保存活动文档。

| editFormat / SessionFormat | 后台保存路径（经 `edSessionAdapter` 注册表分发） | 边界 |
|---|---|---|
| `text` | `saveTextSession` → `ws.save_doc` | 纯文本直接写盘 |
| `html_file` | `saveTextSession` → `ws.save_doc` | 原始 HTML 文本写盘；旧草稿 `contentFormat !== "text"` 拒绝 |
| `markdown`（源码） | `saveMarkdownSession` → `ws.save_doc` | `contentFormat=text` 直接写源码 |
| `markdown`（富文本） | `serializeMarkdownFromHtml` → `saveMarkdownSession` | 走同一 Codec 语义往返；front matter 从 `markdownSource` 保留；失败即拒绝写盘 |
| `html`（`BDocx`） | `saveDocxSession` → `patchDocxFromPmJson` → `doc.save_ooxml_package` | DOCX 2.0 零 HTML 唯一写回链（`doc.save_from_edit` 已彻底移除）；缺 `v2Session` 显式失败关闭 |
| `bpptx` / `bxlsx`（预留槽位） | 经 `registerSessionAdapter` 挂载 | 与 `BDocx` 统一遵循原件只读双轨 + `diffStrategy = logical_state_preview`（2026-11-27 人类裁决） |

后台 BDocx 保存不刷新目录页码缓存，下一次该文档激活保存时刷新；这是本合同的显式限制。每篇文档
独立 best-effort 保存：单篇失败不阻塞其余文档，冲突不自动 `override=true` 并保持 dirty；应用关闭中
或 workspace 已切换时中止剩余项。该能力不新增 ED 状态或事件，逐篇复用 SM-ED-01 与 SM-WS-01 的既有
`dirty → saving → saved` 转移。

## §6 分页与图文媒体（呈现层纯化，ED-EDIT）

- **分页**：分页布局（分页模式、光标与遮罩、打印友好呈现）是**呈现层**行为：由当前文档可映射的
  ProseMirror position 标识 Block/视觉行断点，不改变文档模型与落盘内容；分页开/关与重排不产生模型
  变更，不触发脏态。
- **普通段落视觉行拆分（PI-ED-16，2026-07-26）**：分页先测全部 Block 连续高度，只对当前页实际无法
  整块容纳的**顶层普通段落**按 grapheme 合法位置以指数探测+二分定位视觉行；自然视觉行必须在不含
  段内分页缝的当前可见 ProseMirror 真实排版中测量。已有段内断点时，插件须在同一个 rAF 回调内通过
  纯呈现事务临时过滤 `paragraph-line` widget，直接读取当前纸张宽度、字体、marks、文字方向与缩放下的
  Range 行盒，并在该回调返回前提交最终完整分页方案；不得再用克隆可见 DOM 或 schema `DOMSerializer`
  生成的离屏副本近似真实行宽。断点必须同时满足“后一个 grapheme 进入更低视觉行”与“水平方向回到
  行首侧”；仅纵坐标变化不足以证明换行。分页流采用贪心填页：
  当前页保留所有能够完整容纳的视觉行，只有一行都放不下时才换页，允许页底或页首出现单行片段；
  超整页行以保证前进为准。
  标题、`listItem`/TaskList、引用、代码、表格、图片/媒体，以及含 hardBreak 或 inline atom 的段落保持
  原子 Block；hardBreak 不得作为段内分页候选，因为它会形成未填满短行，且可能与旧 widget 邻近污染
  形态相同。
  Range/position、横向回行或文字方向几何任一不可靠时同样原子降级，不得猜测断点。
  行间断点使用 `span` widget，Block 断点使用 `div` widget，二者均为不可交互 Decoration，不得写入
  LogicalState、DiskState 或 history。
- **分页重测量稳定性**：完整物理分页是硬约束；分页启用期间不得撤下 Block 页缝、页码、纸张高度或末页
  补白，也不得把编辑器切换成无分页模式。为消除旧行间 widget 对自然换行的自证污染，唯一允许的测量
  例外是：捕获可见锚点后，在同一个 rAF 回调内以 `addToHistory=false` 的呈现事务暂时排除
  `paragraph-line` Decoration，保留所有 Block 页缝，立即读取可见 ProseMirror Range，并在回调返回前
  恢复完整方案及锚点；中间态不得跨帧、不得 `await`、不得修改 doc/selection/history/dirty。异常、重试或
  相同方案路径也必须恢复测量态。已有段内分页缝不得作为自身断点有效性的测量依据；重排后不再成立的
  断点必须随最终 Decoration 方案移除，使段落恢复自然连续排版。末页补白是独立 CSS 呈现值；仅该值变化时不得重建
  普通分页缝 DecorationSet。只有分页断点 position、类型或数量变化时才允许重建对应呈现装饰；非末页
  fill 与末页 fill 都只能更新稳定 DOM 的 CSS 变量，不属于 Decoration 身份。既有 Block/行间分页缝高度
  必须按 position 与 `side:-1` bias 从后续 Block 和行坐标扣除，不得用 Block 序号近似。
  重测量触发只能来自文档事务、纸张几何、字体/媒体加载或窗口尺寸等外部布局输入；不得用观察整个
  ProseMirror 高度的 ResizeObserver 反向触发重测量，因为分页缝和末页补白自身会改变该高度并构成正反馈。
- **打开收敛（2026-07-25）**：BDocx 打开期间，编辑器只接受活动路径的**最新**内容载入。workspace 启动恢复
  必须单飞；状态机监听启动必须单飞，且卸载时使尚未完成注册的一组监听失效；同一路径的旧异步打开结果必须
  丢弃。用户已切换到其他标签时，迟到结果只可补全其非活动 `EditSession`，不得改写 `activePath`、推进
  `loadSeq` 或触发当前 ProseMirror `setContent`。内容载入时，分页启用/几何重置必须经一次受控布局事务合并，
  不得以多个命令对同一新文档重复触发分页计划。
- **滚动控制权（2026-07-26）**：浏览器 Scroll Anchoring 只在 `.editor-paper` 滚动容器禁用，不得在
  ProseMirror DOM 写入内联 `overflow-anchor:none`，以保留 ProseMirror 的 `storeScrollPos/resetScrollPos`
  更新期保持。普通输入请求 `scrollIntoView` 时，分页模式只可预先接管**已经完整位于滚动容器 client viewport
  内**的折叠文本光标，阻止冗余滚动；真实越界、不可测量状态和非文本选区必须交还 ProseMirror 原生滚动。
  IME 未处于有效指针激活周期时同样交还原生滚动；若已有有效周期，则 composition 的 doc 变化可沿用相同的
  可见性判定阻止冗余滚动，但分页重测量仍须在 composition 期间暂停并于结束后静默结算。
  可见性只能用浏览器实际 Selection/DOM Range 与容器 client rect 的同一屏幕坐标判断，不得混入
  `scrollTop` 或对内容 CSS zoom 二次换算。若运行时不能提供可靠的绝对 Range，允许把用户在已揭示分页编辑器
  内完成的主键指针定位建立为光标激活周期：以可信的指针屏幕点为锚，只消费后续 Range 相对激活 Range 的位移，
  并按运行时检测的“computed zoom/rect实际比例”换算；估算光标仍可见且用户未改变 `scrollTop` 时可持续
  拦截后续 doc 变化滚动，不得按字符数硬编码。选择导航、真实越界、用户滚动、blur或新指针定位必须结束周期。
  周期只能在 ProseMirror 最终选区同步后的下一帧建立，双击、拖选与非折叠选区不得误建；文档身份、编辑格式、
  缩放、纸张或方向变化必须显式清除待建与现有周期。分页结构结算若主动补偿 `scrollTop`，必须以内部事件同步
  现有周期的滚动基线，不得把分页层写入误判为用户滚动；该事件不得携带或修改文档、选区、分页计划与脏态。
  搜索/大纲跳转与滚动恢复由显式导航命令负责；分页结算只允许在事务返回后校验可见锚点残差并至多补偿一次，
  不得反向补偿普通输入或显式导航。
- **输入期分页冻结（2026-07-26）**：文档内容事务只失效化分页计划；连续输入和 IME composition 期间保留
  当前 break 归属，且 position 以 `assoc=-1` 随文档事务同步映射；被删除或不再位于顶层普通段落内部的
  行间断点安全丢弃。最后一次内容变化静默 450ms 后统一测量并提交一次。首次装载、纸张几何、字体/媒体和
  窗口变化使用独立即时结算。输入期间允许分页呈现短暂滞后，但该状态不得写入模型、脏态或保存内容。
- **分页 DOM 稳定与精度（2026-07-26）**：分页缝 Decoration 身份由按页序确定的稳定 id 承载，结构相等
  由 position+断点类型判断；position 会随事务映射，不得写入 DOM dataset 充当身份。非末页 fill 与末页
  fill 均通过稳定 DOM 的 CSS 变量更新，fill 变化不得重建同一 widget。分页高度计算全程保留小数，只在
  相等判断和最终滚动写入使用亚像素容差，禁止逐页取整形成累计漂移。
- **首帧揭示（2026-07-26）**：BDocx 的 `loadedContent` 只表示转换结果到达；编辑器须继续保持加载遮罩，
  直到 `setContent`、当前 `loadSeq` 绑定和首轮分页 settled 均完成。隐藏期间 `EditorContent` 必须保持挂载
  以供真实 DOM 测量；旧 `loadSeq` 的 settled 结果不得揭示当前文档。
- **图文媒体**：图片等媒体以媒体内容块进入编辑模型；媒体资源文件经 WS 存取并限定 workspace 内
  （X-FORBID-004），ED 不自行落盘媒体文件。来源 BDocx 的已嵌入图片由 DOC 转换层抽取为按 baseline
  隔离的只读编辑媒体，不属于 ED 导入项目文件；ED 的 HTML 节点以 `data-binder-media-src` 保留规范
  相对身份，`src=asset://...` 仅为当前 WebView 显示投影。持久快照与保存输入必须恢复规范相对 `src`，
  重启后经 DOC 重新授权，禁止依赖进程内 URL Map。
- **图片代理操作**：代理插入的项目图片节点除稳定 `data-binder-media-src` 外，还保留 workspace
  相对来源与内容哈希，供未保存草稿在媒体缓存缺失时重新校验和物化；这些属性是草稿恢复元数据，不
  赋予 ED 文件写权限。代理必须先读取当前图片/Block 快照，再由 ImageOperation 单事务应用。DOC
  打开、恢复和保存结果按文档更新本进程媒体显示目录；ED 只用该本地映射把稳定 mediaRef 投影为
  `asset://`，本地绝对目录不得进入 ImageOperation 或模型工具结果。
- **图片人工交互**：图片宽度修改必须由 NodeView 手柄提交单个 ProseMirror 属性事务，DOM 预览不能
  取代 LogicalState；鼠标位移和 DOM 宽度按 computed zoom 归一化，WebKit 使用 document 捕获阶段
  `mousemove/mouseup`，空拖动不产生事务。只有顶层且段落仅含一个图片的媒体 Block 可与相邻顶层 Block
  交换位置，交换时保持段落 blockId、图片媒体身份和 NodeSelection；混排图片不提供块移动方向。
  删除独立图片时删除其段落，文档仅剩该段时保留空段落；混排图片只删除图片节点。
- **inline/block 边界**：BDocx 中行内图片（`<w:r><w:drawing>`）与独立图片段落（`<w:p><w:r><w:drawing>`）由段落结构及原生 OOXML 节点形态区分并往返保留，不提供虚假的 inline/block 持久切换；旧 `data-display` 仅用于会话 HTML 显示兼容，不再使用 `BINDER_IMAGE_LAYOUT_` 文本走私标记（`DOCX-NATIVE-ALIGNMENT-01` 退役 `docx_image_layout.rs`）。浮动、绝对定位和任意位置拖放不在当前支持集。

<!-- RULE
rule_id: BR-ED-DATA-003
主链路: ED-EDIT
域: DATA
-->
分页布局与遮罩是纯呈现层行为，不得改变文档模型或落盘内容，分页重排不产生脏态；图片等媒体以媒体
内容块建模，其资源文件的存取必须经 WS 且限定 workspace 内（X-FORBID-004 / BR-WS-DATA-001），
ED 不得自行写入媒体文件。图片宽度、文档流位置与删除必须通过 ED 受控 LogicalState 事务修改并产生
脏态（BR-ED-STATE-001）；只有独立顶层图片段落可整体上移/下移，混排文字中的图片不得按块重排，
代理仅可通过图片操作（ImageOperation）把经 DOC 物化的 workspace 图片插入稳定 Block 前后，或按
稳定会话 imageId 与当前 fingerprint 删除、缩放、上下移动和设置独立顶层图片段落的左/中/右对齐；
每个图片快照必须给出动态 capabilities、resizeBounds 与 moveDirections。同一图片单批可各含至多
一个缩放、对齐和移动并按固定顺序在单一事务执行；重复同类操作拒绝，删除必须独占。批次基线、动态
能力、锚或来源哈希失效时必须整批拒绝，且不得删除或改写项目源文件。所有操作必须保持未删除图片的
稳定媒体身份。打印/导出管线归 PRV，ED 仅提供打印友好的分页呈现。

自动目录的跳转与预览复用标题定位规则，页码来自已提交的分节分页结果。分页结算只更新显示态；用户明确生成或更新目录后，保存可以把有效页码写为目录字段缓存。

不等宽分栏的来源列宽进入共享语义。当前行盒测量无法精确跨不同列宽续行时，编辑器明确报告分页限制，正文和源分栏设置保留。BDocx 保存回执按提交时的会话身份和版本结算；在途编辑保留脏态，同一路径只允许一次提交在途。

<!-- RULE
rule_id: BR-ED-DATA-012
主链路: ED-EDIT
域: DATA
-->
文档视图状态（缩放比例与滚动位置）按文档路径写入 `edViewPrefsStore`，属于纯本地阅读状态，不进入编辑会话内容、正文 dirty 或文件保存。首次读取时若不存在已记录 zoom，待编辑器可用宽度和分页几何就绪后计算一次 Fit Width 并保存成固定数值；既有 zoom 直接恢复。手动缩放和手动 Fit Width 均写入固定值。编辑区 resize 不触发 zoom 重算。滚动位置在滚动停止、切换文档及页面退出前写回；文档载入时，显式 jumpLine 优先，否则在布局稳定后恢复保存的 scrollTop。分页/缩放导致的布局重算完成之前不得应用旧坐标；异步恢复必须以 `openPath + loadSeq` 校验文档身份。

流式格式首次打开时将当前可用内容宽度保存为数值，不保存会持续跟随容器的 `full`。错误或越界的滚动值按 0 处理。应用窗口尺寸/位置恢复不属于 ED 文档视图规则。

## §7 编辑器装饰层接口契约（ED-DECOR）

装饰层（EditorDecoration，TERM-ED-002）是 ED 供上层呈现非正文内容的唯一受控表面：

- **挂载**：消费方（DE diff 呈现、AG 局部修改呈现）以 blockId 定位请求挂载 decoration；锚失效回
  定位失败信号（BR-ED-DATA-001）。
- **呈现/复位**：decoration 按消费方信号呈现；DE 终态 accepted/rejected/expired 一成立即复位
  该 diff 的 decoration，保存不再承担装饰复位；复位不残留视觉痕迹，接受后正文与脏态保留。
- **GreenReview 草稿语义**：对当前编辑器命中的块级 diff，ED 先把 after 内容替换进目标 Block；
  对显式 `replace_document` 整篇 diff，ED 先把 after 全文替换为编辑器草稿。未携带 blockId 且
  不是显式 `replace_document` / StyleOp 的 diff 必须投影为 error，不得自动整篇替换。decoration
  只在当前 after 内容上显示 GreenReview（绿色背景/绿增预览），不在正文中额外渲染红删预览；
  红删对比保留在 DiffCard。只有已成功应用为 ED 草稿且尚未裁决的 diff 才能挂载 GreenReview；锚失效、
  error 或已裁决卡不得残留绿色装饰。
- **DiffProjection 消费边界**：AG 产生的草稿 diff 必须先携带后端权威 `DiffProjection`，ED 只消费
  其中的 `patch_kind/block_id/block_index/before_text/after_text/style_ops/draft_mode/snapshot_source/base_session_version/base_content_hash`。前端不得从工具请求参数、
  当前整篇内容或 DiffCard 文案反向推断编辑器草稿。文本/md 文档缺 blockId 时可在当前编辑会话内用
  `block_index` 映射到实时 Block；BDocx（DOCX 2.0）必须使用 OOXML-Native ProseMirror 模型中的稳定 `blockId`（持久化于 `w14:paraId` + `customXml/binder-anchors.xml`），缺失或失效
  即 error，不得用整篇替换或重建锚作为隐式降级。
- **非激活打开文档呈现边界**：`draft_mode=open_session` 成功后内容已进入目标 session LogicalState；
  DiffCard 只显示已应用/不可裁决状态。目标文档被激活时，ED 不得再次应用该 diff，只能按当前
  LogicalState 渲染；GreenReview 是否补挂载属于呈现增强，不得影响内容状态。
- **纯呈现**：decoration 不修改文档模型与落盘内容；用户在 decoration 上的交互（接受/拒绝按钮等）
  转达给消费方裁决，ED 不代裁。
- **唯一通道**：上层不得绕过装饰层与编辑接口直接操纵编辑器内部文档状态（X-FORBID-005）。

<!-- CHAIN
chain_id: ED-DECOR
主责模块: ED
status: active
risk_tier: P1
integration_test: deferred: phase-5
-->

<!-- RULE
rule_id: BR-ED-STATE-002
主链路: ED-DECOR
域: STATE
-->
编辑器装饰层必须满足：按 blockId 定位挂载且锚失效回明确失败信号；整篇 content diff 可在草稿替换
完成后按当前编辑器块集合批量挂载 GreenReview；按消费方（DE/AG）信号呈现与复位，DE 终态
accepted/rejected/expired 一成立即复位，保存不再承担装饰复位，消费终态后不残留；decoration 自身不修改文档模型与落盘内容，当前编辑器草稿 diff 的正文替换必须走 ED-EDIT
受控接口，用户在 decoration 上的裁决交互转达消费方处理，ED 不代行裁决（diff 终态归 DE 终态机）。inline-assist/autocomplete 的业务语义
归 AG（2026-06-11 人类确认，A-SYS-M-S-01 §3），本规则只约束其呈现承载面。

<!-- RULE
rule_id: BR-ED-DATA-008
主链路: ED-EDIT, AG-TURN
域: DATA
-->
ED 向 AgentContextFacts（TERM-AG-020 / BR-SYS-DATA-008）提供的编辑会话事实必须直接投影当前 active
workspace 的 ED 会话真值：activeDoc 与 openDocs 逐项携 relPath、source、editFormat、contentFormat、
dirty、baseline、sessionVersion、contentHash；活动路径使用 active_editor/active_editor_session，其他已打开
路径使用 open_editor_session。当前或已打开文档正文仍由同一时点 OpenDocSnapshot LogicalState 承载，
DiskState/loadedContent/显示态不得覆盖这些事实。SelectionFact 只在当前任务显式携带 SelectionRef 时投影，
并保留所属 relPath、blockId 与 range；不得自动捕获无关光标或把选区跨 AgentSession 复用。

ED 只生产事实投影，不负责 ProjectReport 结论、读取证据判定或工具授权；切换标签后，原打开文档仍保留其
自身 LogicalState 版本与脏态，不能被新活动文档身份覆盖。跨 workspace、已关闭会话、未完成加载或
source/version/hash 不一致的事实不得输出为可用 AgentContextFacts。

## §8 跨模块约束（CONSTRAINT）

<!-- CONSTRAINT
constraint_id: X-FORBID-005
摘要: 上层模块（DE/AG/REF 等）不得绕过 ED 装饰层与编辑接口直接操纵编辑器内部文档状态；编辑器文档模型的修改必经 ED 受控接口
涉及模块: ED, DE, AG, REF
链路影响: ED-EDIT, ED-DECOR
-->

**复用既有约束，不重复定义**：

- **X-SEQ-002**（A-SYS-C-T-01）：ED 前端经 Service→command 分层触达后端，不跨层直连 FS/DB/网络。
- **X-FORBID-004**（A-WS-M-T-01）：ED 发起的内容/媒体读写目标路径不越出 workspace root。
- **X-SHARED-001**（A-SYS-I-P-01）：blockId 等跨模块传递结构经 SYS 契约层定义。
- **X-SEQ-003 / X-INTER-001**（A-SYS-M-S-01）：编辑会话为状态化核心链，SM-ED-01 先建机并登记总图；
  ED↔WS 脏态/保存转移点登记 X-INTER-001。

## §9 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-ED-001
target_type: CHAIN
target_id: ED-EDIT
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-001
target_type: RULE
target_id: BR-ED-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-001
target_type: RULE
target_id: BR-ED-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-001
target_type: RULE
target_id: BR-ED-STATE-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-001
target_type: RULE
target_id: BR-ED-DATA-006
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-001
target_type: RULE
target_id: BR-ED-VERIFY-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-002
target_type: RULE
target_id: BR-ED-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-003
target_type: RULE
target_id: BR-ED-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-004
target_type: RULE
target_id: BR-ED-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-005
target_type: CHAIN
target_id: ED-DECOR
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-005
target_type: RULE
target_id: BR-ED-STATE-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-005
target_type: CONSTRAINT
target_id: X-FORBID-005
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-006
target_type: RULE
target_id: BR-ED-DATA-004
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-007
target_type: RULE
target_id: BR-ED-DATA-005
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-008
target_type: RULE
target_id: BR-ED-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-009
target_type: RULE
target_id: BR-ED-DATA-007
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-010
target_type: RULE
target_id: BR-CORE-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-010
target_type: RULE
target_id: BR-CORE-STATE-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-011
target_type: RULE
target_id: BR-ED-DATA-008
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-011
target_type: CONSTRAINT
target_id: X-SHARED-001
status: mapped
-->

<!-- REQ_MAP
req_id: REQ-ED-012
target_type: RULE
target_id: BR-DOC-DATA-001
status: mapped
reason: 原生 DOCX 由 PRV 只读呈现，BDocx 经 DOC 解析与写回，两条链分离。
-->
<!-- REQ_MAP
req_id: REQ-ED-012
target_type: RULE
target_id: BR-ED-DATA-002
status: mapped
reason: 进入 ED 的 BDocx 草稿使用结构化编辑模型；DOC 负责二进制格式转换。
-->

<!-- REQ_MAP
req_id: REQ-ED-030
target_type: RULE
target_id: BR-ED-DATA-012
status: mapped
reason: 文档缩放与阅读位置属于按文档持久化的本地视图态，并在编辑器载入/布局稳定后恢复。
-->

## §10 测试与验收

- **文档视图恢复**（BR-ED-DATA-012 / REQ-ED-030）：没有已记录 zoom 的新文档在尺寸有效后首次适宽并持久化；显式 zoom 会跳过首次计算；手动缩放/适宽后编辑区 resize 不改变 zoom；按文档保存的 zoom/scrollTop 在重启后读取；分页文档在首轮分页 settled 后恢复滚动；jumpLine 优先；视图写入不产生 dirty 或正文变化。

- **会话生命周期**（BR-ED-STATE-001 / SM-ED-01，REQ-ED-001 验收）：md/docx 可打开/编辑/关闭；
  脏态关闭须保存或确认丢弃；解析失败降级只读；断网时编辑可用；ED 无直接文件 I/O 调用路径（静态可查）。
  已有或 pending 后打开文档预览 diff 后 session content/version/hash 更新、置脏并持久化，卡片仍可裁决，切回该文档时不重复应用；
  同文档同批结构化多卡共享生成基线，聚合预检后只产生一个前向事务；任一卡反向只恢复本卡目标，
  其他卡及人工修改不被覆盖，批内卡不因共享预览造成的整篇版本推进而失效；
  重启恢复继承关闭前打开的文档标签、顺序和当前文档，孤立 `ed_session_snapshots` 不恢复为打开文档，恢复后的当前文档可进入 AG 工作序列。
- **Agent 可感知会话事实**（BR-ED-DATA-008，REQ-ED-011 验收）：A 文档未保存后切换 B，冻结事实仍分别
  保留 A/B 的 source、dirty、baseline、sessionVersion/contentHash，正文与事实均不回退 DiskState；只有
  显式 SelectionRef 进入 selection facts，跨 workspace/AgentSession 或不一致快照在 Gate 前拒绝。
- **blockId 稳定**（BR-ED-DATA-001，REQ-ED-002 验收）：普通编辑后既有 blockId 不变；删除块后定位
  该 blockId 收到失效信号；不存在静默错位。
- **Markdown/b-docx 统一模型**（BR-ED-DATA-002/006、BR-ED-VERIFY-001）：Markdown 受支持语法渲染为结构化节点，支持子集语义往返；未编辑不改写、非支持结构不静默保存；docx 进入编辑与往返保存经 DOC
  转换；ED 代码无 docx 二进制处理（静态可查）。
- **呈现层纯化**（BR-ED-DATA-003，REQ-ED-003/004 验收）：分页开/关与重排不改文档模型、不产生脏态；
  媒体资源越界路径被拒（X-FORBID-004）；启动恢复、监听与异步打开并发时，当前活动编辑器只发生一次受控
  内容载入，旧结果不得回填或重新触发分页几何。普通段落行间拆分须覆盖 position 映射、最大可容纳行数、
  零行可容纳才换页、既有 gap position/bias 扣除和复杂节点原子降级。正式应用多轮人工测试后，人类接受
  当前普通段落仍可能行中强制断开、复杂节点仍原子换页的发布边界；该限制不改变分页纯呈现验收。
- **图片人工交互**（BR-ED-DATA-001/003、BR-ED-STATE-001，REQ-ED-004 验收）：真实 NodeView +
  document 捕获鼠标事件在 zoom 下可拖宽，空拖动不产生事务；独立图片段落可移动并保持 blockId、媒体
  属性和选中态；混排图片移动被拒且同段文字不变；删除后的 LogicalState、HTML 序列化和 BDocx
  保存重开图片数量/顺序一致。独立图片段落（`<w:p><w:r><w:drawing>`）与行内图片（`<w:r><w:drawing>`）结构区分测试作为形态边界证据，不得转写为浮动布局支持。
- **图片代理操作**（BR-ED-DATA-001/003、BR-ED-STATE-001，REQ-ED-004 验收）：ImageOperation
  必须校验当前 session/content 基线、Block/image fingerprint 和项目来源哈希；插入只形成稳定 Block
  前后的独立图片段落；删除、缩放、上下移动和 left/center/right 对齐服从稳定 imageId、当前
  fingerprint 与动态能力，删除不触碰项目源文件；整批原子应用、拒绝时恢复草稿前全文，保存重开后的
  图片实例、资源、alt、受限宽度、文档流位置和受支持段落对齐一致。
- **装饰层契约**（BR-ED-STATE-002 / X-FORBID-005，REQ-ED-005 验收）：decoration 按 blockId 挂载、
  按信号呈现/复位且终态不残留；decoration 不改文档模型；不存在绕过 ED 接口直改编辑器状态的调用
  路径（与 DE/AG G4 集成验证）；`open_session` 已应用卡切换到目标文档时不触发二次内容变更。
- **BDocx 表格操作**（BR-ED-DATA-007，REQ-ED-009 验收）：人工和代理操作共用 TableOperation
  规划语义；表格指纹、坐标、动态能力和合并单元格左上锚校验失败时整批拒绝；一个或多个选中单元格
  设置/清除纯色底纹时只改变节点属性，富内容子树保持不变；表格邻近移动按钮随选区/滚动/缩放/事务
  重定位，移动后仍锚定同一 tableId；删除表格入口与移动按钮同组并调用 ED 受控命令，顶部工具组不
  保留重复移动或删除入口。
- 量化 NFR（编辑响应延迟、大文档分页性能）延 G5 标定（APC §9，ED-06）。

## §11 技术债务与盲区（诚实声明）

### §11.1 选型记录（2026-06-11，人类授权 AI 推荐，旧版仓库实证取材）

> 人类指示「参考旧版 binder-project 后由 AI 推荐方案」。以下推荐基于旧版仓库实证
> （package.json、BlockIdExtension.ts、canonical_html.rs、R-ED-M-R-01 v2.0、R-ED-M-R-23），
> 原料不为权威，按 APC §8 经本文重新声明为推荐选型；实现期验证后转正式锁定。

- **TipTap 选型（解除 ED-01）**：TipTap **v3 主版本系**（旧版实证 3.11–3.13 运行良好）+
  `@tiptap/react` + StarterKit + 扩展集基线（table 族 / image / link / text-style / color /
  font-family / text-align / underline / sub·superscript / task-list / highlight /
  character-count / placeholder）；分页移植旧版本地扩展 `tiptap-pagination-plus`。
  次版本号在实现期 lock（锁主版本 v3，避免 v2↔v3 API 断裂）。
- **blockId 算法（解除 ED-02 算法部分）**：沿用旧版实证机制——TipTap Extension 为块级节点
  （paragraph/heading/blockquote/codeBlock/listItem 等）维护 `blockId` 属性（DOM 持久化为
  `data-block-id`）；生成 `block_` + `crypto.randomUUID()`；经 ProseMirror `appendTransaction`
  自动补缺；**分裂去重规则**：split 复制导致重复 blockId 时，文档序首个保留原 id、后续重复者
  重新分配（与 §4「普通编辑不变」语义一致：原块保 id、新块得新 id）。转换层兜底：canonical 化
  时为缺失 `data-block-id` 的块注入（旧版 `inject_missing_data_block_ids` 模式，归 DOC/WS
  转换缓存层）。**md 源文件不注入 blockId**（不污染纯文本源），md 的跨会话锚定经内容哈希辅助
  重建——此点为推荐而非实证，实现期与 DE 定位联合验证后转锁定。
- **docx 样式子集（解除 ED-04/ED-05 的 ED 侧）**：采纳五档能力分层契约（`bdocx-agent-capabilities.json` / `A-SYS-I-P-04`，见 `A-DOC-M-T-01 §4`）——**已验证（verified）**与经 `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 真实 Word/WPS OOXML 往返测试闭环升档的特性为编辑模型承诺承载；**尽力保留**（字体 / 字号 / custom-style）保留并对用户明示替代提示；**受保护来源**（修订、批注、文本框、SmartArt、VBA 宏、非图片绘图）保留原结构。可编辑的普通文字与逐条修订处理按 BR-DOC-DATA-002 约束，其余内容保持只读；边框底纹框（Callout）与 `<w:sdt>` 封面/目录、`<m:oMath>` 公式、OOXML 页面设置（`pgSz`/`pgMar`/`cols`/`background`/简单页眉页脚/水印）及表格 `colwidth ↔ tblGrid/tcW` 纳入 `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 原生往返目标，完整复杂原文档保真仍由 PRV 原生预览（内化 `src/components/prv/docx-parser` + `src/documentLayout` `DocxPreview`）承载。
  转换管线归 DOC（DOC L2 为该子集契约的执行 SSOT，本文为编辑模型侧承载声明）。
  嵌入图片在 `BDOCX-IMAGE-MEDIA-FOUNDATION-01` 已完成资源、alt、宽高与重开证据：TipTap Image 节点
  同时保留稳定媒体身份，并把 OOXML EMU/`wp:extent` 及物理长度单位按 96dpi 规范为 width/height px 属性；
  `BDOCX-IMAGE-INTERACTION-01` 进一步完成 WebKit document 捕获拖宽、独立图片段落文档流移动和人工
  删除；拖宽提交新 width 时清除来源固定 height，由浏览器按固有比例重算。浮动/绝对定位与任意位置
  拖放仍不属于当前支持集；工具栏新增工作区图片选择器（`doc.import_project_image`）配合项目树/Finder 拖入与剪贴板粘贴受控插入图片。`BDOCX-IMAGE-AGENT-EDIT-01` / `ADVANCED-AGENT-OPS-01` 开放受控图片插入、删除、缩放、上下移动与独立段落对齐。

### §11.2 仍开放的债务

- **decoration 与 AG 局部修改的业务契约**：归属已确认 AG（2026-06-11），具体接口契约待 AG G2
  联合承接。
- ~~blockId 会话生命周期与关闭重开重建~~ → **已由 DOCX 2.0 闭合（2026-11-27）**：BDocx 块锚经 `w14:paraId` + `customXml/binder-anchors.xml` 跨会话稳定继承（对齐 `BR-ED-DATA-001/004`）；纯文本/Markdown 仍按当前会话块序分配；旧版 `doc.open_for_edit`/`doc.save_from_edit` HTML 路径与 S10 过渡代码已彻底清空。
- **多格式宿主与扩展解耦（`ED-AUDIT-PHASE1B-HOST-DECOUPLE-01`）**：已建立 `editorHostRegistry.ts`（切预览保活 `<Editor>`、预留 `pptx`/`sheet`/`plain_text` 槽位）、`edSessionAdapter.ts`（统一 `logical_state_preview` Diff 策略与后台保存分发）、分层 `buildEditorExtensions(profile)` 及去 TipTap 耦合的 `EditorStatusBar` `StatusMetrics`。
- ~~分页光标/遮罩具体实现待敲定~~ → **已实现（PI-ED-15，2026-07-26）**：当前控制权、输入期冻结、
  光标激活周期与首帧揭示以 §6 为准；人类已确认当前发布需求并闭合 `SCROLL-JUMP-PAGINATION-01`，
  后续分页算法修改必须继续满足该课题的滚动稳定性回归门槛。
- **Block 内分页拆分第一阶段已实现并按当前边界闭合**（`PAGINATION-INTRABLOCK-SPLIT-01`）：
  顶层普通段落已按视觉行和可映射 position 拆分；自动测试覆盖分页流、事务映射与既有 gap 扣除。标题、
  `listItem`/TaskList、引用、代码、表格、图片/媒体和含 inline atom 的段落仍按第一阶段设计原子降级，
  因而这些长 Block 仍可能整块后移或超页；扩展它们必须另行设计容器内全宽 gap 与编辑兼容性。正式
  Tauri/WKWebView 中普通段落 `paragraph-line` widget 仍可能形成已观察到的行中强制断开。人类于
  2026-07-26 明确决定不再继续优化，并接受上述两项为当前版本限制；本课题因此闭合，但不得把限制描述为
  已修复。未来若要求 Word 级自然行分页，必须新开架构课题并继续满足 PI-ED-15 防跳硬门槛。
- **open_session StyleOp 无头事务**：文本/块/整篇替换可在 `EditSession.content` 上执行；StyleOp 需要不依赖
  当前 ProseMirror editor instance 的事务实现。未落地前应返回不支持并让 DiffCard 失效，不能后台写 DiskState。
- **孤立 ED session 镜像清理（2026-11-27 已闭合）**：除恢复链路保证孤立 `ed_session_snapshots` 不会打开文档外，已在强制放弃脏标签（`ed.delete_session_snapshot`）、回收干净无头会话以及删文件/删目录/重命名路由中同步清理对应 `ed_session_snapshots` 行，防止幽灵脏行阻断关闭与删改。
- §11.1 各推荐选型均待实现期验证后转正式锁定；验证不符须回写本文并复核 DE/DOC 依赖方。

### §11.3 BDocx 基础表格结构编辑（2026-07-28）

光标位于 BDocx 表格内时，编辑器必须提供独立、可见的表格工具组：行列增删、首行表头、合并/拆分、
文档流上移/下移及删除表格。合并操作以当前矩形单元格选择为前提；移动仅限顶层文档流中相邻的非表格
块，边界或相邻表格时禁用。列宽允许通过可见列边界拖拽调整，当前会话列宽进入表格快照（`DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 目标实现 `colwidth ↔ w:tblGrid/w:tcW` 双向写回）；不提供数值
列宽、均分列、行高、浮动定位或自由拖放。

富内容单元格的人工编辑保持既有富文本能力，但代理纯文本 `set_cell_text` 必须拒绝，避免覆盖标记或
多个段落。单元格纯色底纹由 §5.3 的 `set_cell_background` 独立承载，只支持不透明 `#RRGGBB` 与清除；
渐变、透明度、图案、主题继承、整行/整表填充和复杂 Word 表格样式仍不属于支持范围。

## §12 后续动作

1. 本文落地后随下一次 `npm run governance:generate` 注册：ED-EDIT / ED-DECOR 链路、
   BR-ED-STATE-001/002、BR-ED-DATA-001/002/003 规则、X-FORBID-005 约束、TERM-ED-001/002 术语、
   REQ-ED-001~005 的 REQ_MAP 进 ADUS。
2. 续 ED G2：A-ED-M-S-01 定义 SM-ED-01（文档编辑会话机），登记 A-SYS-M-S-01 总图与 X-INTER-001
   转移点（ED.edit→SM-WS-01 Idle→Dirty；SM-WS-01 Saved→ED 回 Ready）。
3. 待人类宣布 ED G2 闭合（AI 不自行宣布晋级，APC §2）；DOC G2 时联合解除 ED-04/样式子集与 blockId
   往返保持；DE/AG G2 时承接 decoration 消费契约。


## 页面布局替换合同（DOC-PAGE-LAYOUT-REPLACEMENT-01）

2026-11-10 人类确认的 G2/G3 替换设计；承接既有 DOC-CONVERT / ED-EDIT / PRV-VIEW 与 BR-DOC-DATA-002/003、BR-ED-DATA-003、BR-PRV-DATA-002。

- 页面语义使用 schemaVersion=1 的分节元数据，按正文来源边界保存纸张、边距、分栏、节起始、页码与 default/first/even 页眉页脚引用。缺失引用继承，引用空部件表示明确为空。文档级底色与各节页面设置分别承载。
- 文档快照中的旧扁平 pageSetup 只能作迁移输入和当前节 UI 投影；版本化语义与内容随同一 sessionVersion 持久化。旧快照升级必须校验加载基线；多节有歧义时保留旧内容并报恢复冲突，不自动套用全部节。未知版本失败关闭。
- 原生 DOCX 解析与当前 BDocx 编辑内容经两个适配器生成共同布局输入，不改变原生只读/BDocx 编辑身份。
- 共享规划器消费未缩放的视觉片段、段落分页/保持约束及分节容量，输出页面切片、页码、来源映射和页尾留白。ED 保留单编辑器与真实可见 DOM 测量，布局装饰不写正文/磁盘/撤销记录。
- PRV 与 ED 不再各自决定分页；逐页选择首页/偶数页/默认页眉页脚；其高度纳入正文容量。封面必须具有显式页面边界，不能以卡片高度撑页。缩放只改变显示坐标，不改变文档语义。
- 任务状态：WaitingResources → Measuring → Planning → Stable；必要复测 Planning → Measuring；异常 → Failed；新版本取消旧任务进入 WaitingResources。单任务 Cancelled 为终态。旧任务不得提交；不能失败后回退旧分页；复测有界且不读取自身分页装饰造成反馈。
- 编辑侧以实际分节结束标记决定当前节，段落来源标签仅作来源追踪；复制/分裂副本清除边界标记并继承插入位置的节。边界缺失、复制、重排或原子容器跨多个节时明确报错，不按旧来源标签猜测合并。共享页眉页脚部件编辑保留链接；明确为空的首页变体不受默认页眉修改影响。
- 文档默认字体、字号、行距及段前后距进入元数据；预览和编辑复用字体族映射及行高配方。编辑侧字体呈现装饰不改保存的字体名。
- 页框、正文框、正文片段与来源映射为派生结果，不成为第四份正文真值。字体/图片资源变化使测量版本失效。
- 替换顺序：P1 静态合同与范围；P2 分节语义/IPC/会话迁移；P3 共享布局及 PRV 接管；P4 ED 接管；P5 删除旧分支/CSS/监听及完整验证。旧结果只在测试对照，不设生产 fallback。
- 验收：固定字体的 50/100/150% 行末字符、页数与断点一致；封面/显式分页/分节/首页与奇偶页/页码重启；编辑、会话恢复与保存重开；跨页输入、选区、撤销、IME、表格与 Diff 锚定不退化。自动化与 WKWebView/Word/WPS 验证分开记录。

### 2026-11-10 后续修复约束

当前文档的页面设置变更与新文档载入分开处理。底色和缩放属于显示更新，语义等价的保存回执不使布局失效。同一文档重排保持已提交页框直到新结果一次提交。BDocx 按固定文档宽度排版，外层比例和滚动区域消费同一坐标映射；保留单 ProseMirror 与可见行盒测量。

## 工作区 HTML 嵌入契约

<!-- RULE
rule_id: BR-ED-DATA-009
主链路: ED-EDIT
域: DATA
-->
仅提升顶层独立成段且带有 binder:embed:v1 链接标题的 HTML 相对引用。LogicalState 保存原子节点的引用及标题，DiskState 序列化为同一链接标记。保存前现有语义往返校验覆盖这两项属性。预览在 NodeView 内持有，会话授权与组件运行数据仅用于显示。组件替换使用先选中原子节点、再选择新文件的操作。打印显示组件名称和引用。

<!-- REQ_MAP
req_id: REQ-ED-017
target_type: RULE
target_id: BR-ED-DATA-009
status: mapped
-->

<!-- TERM
term_id: TERM-ED-009
chains: ED-EDIT
zh: 嵌入块
en: EmbeddedComponent
forbidden: 动画块, HTML 卡片
-->
Markdown 中独立可选的 HTML 组件引用。组件视图随编辑节点生命周期挂载。

## 独立 HTML 正文与交互

<!-- RULE
rule_id: BR-ED-DATA-010
主链路: ED-EDIT
域: DATA
-->
独立 HTML（`.html/.htm`，`editFormat = "html_file"`）以原始单文件 HTML 字符串为唯一保存真值，`contentFormat=text` 标记原文快照；旧富文本脏快照保留供恢复，须显式重新读取磁盘才允许写回。`HTML-UDE` 内核基于 `parse5`（`sourceCodeLocationInfo: true`）构建带跨改版稳定锚点（`sid` / `data-block-id`）的 `ParseMap`，并对单文件内联大体积 Base64 资源与大型 JSON 数据集执行内存句柄折叠（Vault Projection），保存写盘时无损展开且剥离一切临时检视属性，确保未改动源码区间逐字节保留。编辑器提供宽度明确可控、高度纵向生长的有界画布（支持标准文档/宽幅/宽屏/自适应档位与缩放）及 CodeMirror 6 分屏源码双向定位，手工画布操作（点选、内联文本/格式、样式/CSS 变量、调序、数据岛修改）与代理事务共用同一套 `HtmlUdeOp` 原子补丁编译器及双层乐观锁，活跃标签与未打开无头会话保持同构；DOM/CSS/数据岛变更优先经热补丁同步至隔离预览以保留页面运行状态，「停止预览」「恢复预览」「重新加载」与信任态切换由视图工具栏提供。详见[独立 HTML 引擎与代理编辑跨模块协议](../SYS/html/A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md)。

<!-- REQ_MAP
req_id: REQ-ED-018
target_type: RULE
target_id: BR-ED-DATA-010
status: mapped
-->

<!-- REQ_MAP
req_id: REQ-ED-031
target_type: CHAIN
target_id: ED-EDIT
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-031
target_type: RULE
target_id: BR-ED-DATA-010
status: mapped
-->

<!-- REQ_MAP
req_id: REQ-ED-019
target_type: CHAIN
target_id: ED-EDIT
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-019
target_type: RULE
target_id: BR-ED-STATE-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-019
target_type: RULE
target_id: BR-ED-DATA-008
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-019
target_type: RULE
target_id: BR-ED-DATA-010
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-ED-019
target_type: RULE
target_id: BR-ED-VERIFY-001
status: mapped
-->

## 标准 XLSX 工作簿

<!-- RULE
rule_id: BR-ED-DATA-011
主链路: ED-EDIT
域: DATA
-->
同一可编辑产物只有一个版本化会话。每个手工事务或接受的提案只记账一次，前后台均从该会话读取与保存。重算及视图滚动不产生内容修改。

详见[工作簿跨模块协议](../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)。

<!-- REQ_MAP
req_id: REQ-ED-029
target_type: RULE
target_id: BR-ED-DATA-011
status: mapped
-->

<!-- REQ_MAP
req_id: REQ-CORE-021
target_type: RULE
target_id: BR-ED-DATA-011
status: mapped
-->

<!-- RULE
rule_id: BR-ED-DATA-014
主链路: ED-EDIT
域: DATA
-->
UDE 能力目录（UdeOpCatalog）必须以 `src/docxUde/ude_op_catalog.json` 为唯一真源：前端动态注册的域必须并集进目录，注册幂等；目录声明的 op、节点类型与可视化种类必须与执行器实际解析路径一致，并可在运行期校验；目录同步经 `sys_sync_ude_op_catalog` 热更新，校验不一致时必须显式失败，不得静默降级或只同步一半。

<!-- RULE
rule_id: BR-ED-DATA-015
主链路: ED-EDIT
域: DATA
-->
跨程序粘贴必须先判定来源（外部 HTML / 托管 HTML / 图片）：外部内容只能按当前编辑格式白名单净化后进入编辑模型；粘贴模式可被一次性强制，但不得跨操作残留；粘贴载荷与恢复快照必须在处理完成后释放；内部复制必须以受控序列化产出带 `data-pm-slice` / 块标识的托管 HTML。

<!-- RULE
rule_id: BR-ED-DATA-016
主链路: ED-EDIT
域: DATA
-->
图注必须绑定所属对象并随对象移动；编号可按章重排；交叉引用以 `refKey` 稳定定位，目标对象删除后引用必须显式失效；跳转只改变视图，不得改动文档内容。

<!-- RULE
rule_id: BR-ED-DATA-017
主链路: ED-EDIT
域: DATA
-->
PPTX 演示视图以只读投影呈现，不得改写演示真值；导出必须先序列化 SVG/位图快照再组装 PDF 或触发下载；导出过程不得阻塞编辑会话；下载只以内存 Blob 触发，不写 workspace 外路径。

<!-- RULE
rule_id: BR-ED-DATA-018
主链路: ED-EDIT
域: DATA
-->
表格数据模型单实例持有行列数据，外部变更必须经受控 patch 应用并保持布局索引一致；渲染只读模型、不得修改数据；导出复用的 SVG/位图序列化不得引入 UI 状态。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-09-03 | v1.65 | AG-ADAPTIVE-RUNTIME-DESIGN-01：BR-ED-STATE-001 与结构化 BlockOperation 补齐 ProposalBatch 多卡事务语义——同文档同批共享基线、互斥目标聚合为一次前向事务，逐卡反向只作用本卡目标，批内整篇版本推进不互相失效。 |
| 2026-08-29 | v1.10 | AG-CONFORMANCE-CODE-S4A：新增 BR-ED-DATA-008 与 REQ-ED-011 映射，冻结 ED→AgentContextFacts 的活动/打开会话、LogicalState 版本、脏态、基准与任务显式选区事实边界。 |
| 2026-06-11 | v1.0 | 初版（ED G2 首件）：ED 规则 SSOT——编辑会话与脏态（经 WS、离线可用、解析失败降级只读）、内容块模型与稳定 blockId（失效可感知）、md/docx 统一编辑模型（二进制归 DOC）、分页与媒体呈现层纯化、编辑器装饰层接口契约（DE/AG 消费）；注册链路 ED-EDIT / ED-DECOR（均 P1）、规则 BR-ED-STATE-001/002·BR-ED-DATA-001/002/003、约束 X-FORBID-005（复用 X-SEQ-002/003·X-FORBID-004·X-SHARED-001·X-INTER-001）、术语 TERM-ED-001 Block / TERM-ED-002 EditorDecoration；REQ_MAP（REQ-ED-001~005）；债务（TipTap 选型/blockId 算法/样式子集/往返保持延后并记明 owner） |
| 2026-06-11 | v1.1 | 人类决策落地：inline-assist/autocomplete 归属确认 AG（边界表述更新）；§11.1 新增选型记录（人类授权 AI 推荐，旧版仓库实证取材）——TipTap v3 系 + React + StarterKit + 扩展集基线 + tiptap-pagination-plus 移植（解除 ED-01）、blockId = TipTap Extension + block_+UUID + appendTransaction 补缺/分裂去重 + 转换层兜底注入、md 源不注入（解除 ED-02 算法部分）、docx 样式子集三级契约（必需/部分/不处理，执行 SSOT 归 DOC L2）；§11.2 余债收敛（往返保留度/分页适配/验证后转锁定） |
| 2026-06-12 | v1.2 | Q2 缺口补遗（人类确认采纳）：§3 新增 BR-ED-STATE-003 外部变更会话处理——无脏态自动重载、有脏态/保存冲突进入显式裁决（保留己方→覆盖确认 / 放弃重载），双向内容损失均须用户显式选择；REQ_MAP 补 REQ-ED-001→BR-ED-STATE-003 |
| 2026-07-03 | v1.3 | §11.2 实测回填（PI-ED-09，A-ED-X-L-02 批B 地基）：blockId 跨 docx 往返保留率 0%（Pandoc 不落自定义属性）→ 按既定降级走兜底重建（reconcileBlockIds 补缺）；契约语义锁定「锚有效期 = 编辑会话内、重开必换锚」（与裁定 D-2 一致）；附带登记保存侧样式衰减与 data-custom-style 残留（DOC 侧既有债务佐证） |
| 2026-07-03 | v1.4 | 批B 契约注册（A-ED-X-L-02 §4，人类裁定 D-1/D-2/D-3）：§0 注册 TERM-ED-004 CharAnchor / TERM-ED-005 SelectionRef / TERM-ED-006 StyleOp；§4.1 字符级锚定与选区引用 + BR-ED-DATA-004（会话内字符锚、纯文本偏移平面、失效可感知）；§5 扩展为 md/docx/html 统一模型 + BR-ED-DATA-002 修订（.html 文本路径不经 DOC）；§5.1 样式投影与操作协议 + BR-ED-DATA-005（可读投影 + StyleOp 受控写 + D-3 落盘分流）；REQ_MAP 补 REQ-ED-006→004 / 007→005 / 008→002 |
| 2026-07-08 | v1.5 | 修正当前编辑器草稿 diff 语义：pending 时经 ED 受控接口把 after 替换进目标 Block 并置脏态，GreenReview 只给 after 内容加绿色背景；accepted 不再改正文，rejected 回滚 before，save 成功后复位 GreenReview |
| 2026-07-04 | v1.5 | 术语统一清扫（承 2026-07-04 人类三轮裁决）：正文禁用别名替换——内联辅助→局部修改、自动补全→辅助续写、对话编辑→Diff Edit、Chat↔Build 接管→构建移交/回落、chat/chat-agent 回合→代理回合；文件名与变更记录历史行不改写 |
| 2026-07-09 | v1.6 | 同步 TERM-DOC-003 b-docx/BDocx：§5 与 BR-ED-DATA-002 将 ED 可编辑 docx 类输入收敛为 b-docx，明确原生 `.docx` 不进入 ED 编辑态，只走 DOC/PRV 预览链或先由 DOC 转为 b-docx |
| 2026-07-09 | v1.7 | 补齐 StyleOp 草稿应用与拒绝恢复约定：Agent 回合 `style_ops` 经 DE 裁决后由 ED 受控接口应用为草稿；拒绝含 StyleOp 的草稿 diff 必须恢复草稿前完整内容 |
| 2026-07-09 | v1.8 | 补齐整篇 content diff 与 GreenReview 绿增呈现约定：整篇 diff 在 pending 时经 ED 受控接口替换为草稿并按当前块集合挂载 GreenReview；正文内只显示 after 绿增效果，红删留在 DiffCard |
| 2026-07-09 | v1.9 | 收紧 GreenReview 挂载条件：只有已成功应用为 ED 草稿的 diff 才能挂载绿色审阅层；锚失效或 error 卡不得残留绿色装饰 |
| 2026-07-09 | v1.10 | 收紧整篇草稿替换入口：ED 仅对 `patchKind=replace_document` 的显式整篇 diff 执行全文替换；无 blockId 且非 StyleOp 的局部 diff 进入 error，避免 BDocx 精准编辑失败时误走整篇替换 |
| 2026-07-09 | v1.11 | 补齐 DiffProjection 消费边界：ED 草稿/GreenReview 只消费后端权威投影；文本/md 可在当前会话用 block_index 映射实时 Block，BDocx 必须使用 canonical `data-block-id`，缺失即 error 不降级 |
| 2026-07-12 | v1.12 | 三态实现回写：保存冲突路径已以 `WS_SAVE_CONFLICT` + `override=true` 显式覆盖确认落地；文件监视/`ws.external_change` 推送仍延后；补 `applyEditOps`/`applyStyleOps` 当前实现入口，明确 DE 草稿与回滚读取当前 ProseMirror LogicalState 而非派生缓存 |
| 2026-07-18 | v1.13 | 补齐已打开文档 LogicalState 门禁：active 取 ProseMirror 实时序列化，非 active open session 取 `EditSession.content + sessionVersion/contentHash`；`draft_mode=open_session` 经 ED session 事务自动应用并持久化 `ed_session_snapshots` |
| 2026-07-18 | v1.14 | 补齐启动恢复打开标签协议：`ed_open_tabs` 作为打开集合、顺序和当前文档真源；恢复只对打开集合取 session 镜像，恢复后当前文档直接进入 AG LogicalState 读取链 |
| 2026-07-18 | v1.15 | ED-MARKDOWN-RICH-ROUNDTRIP-01：替代 Markdown 纯文本实现裁决，修订 BR-ED-DATA-002/005；新增 BR-ED-DATA-006 Markdown Codec 与 BR-ED-VERIFY-001 无静默丢失规则；区分 editFormat/contentFormat，补 CommonMark+GFM 支持矩阵、源码保护与 REQ-ED-001 映射 |
| 2026-07-25 | v1.16 | 分页滚动闪跳修复设计：重测量改为读取当前分页树并扣除既有分页缝几何，禁止以临时隐藏/恢复可见分页缝换取无缝测量；末页补白与普通分页缝 DecorationSet 更新解耦，仅分页结构变化才重建普通装饰。复用 BR-ED-DATA-003 / ED-EDIT，不新增规则。 |
| 2026-07-25 | v1.17 | 分页打开即振荡复盘：禁止以整个 ProseMirror 的 ResizeObserver 作为重测量源，改为仅由文档事务、纸张几何、字体/媒体加载与窗口尺寸等外部输入失效化；分页方案提交不能递归触发下一轮重排。 |
| 2026-07-25 | v1.18 | BDocx 打开控制面收敛：启动恢复、状态机监听均单飞；异步打开按路径 latest-wins，非活动路径迟到结果仅补全会话不重置当前编辑器；内容载入将分页启用与纸张几何合并为一次布局事务。 |
| 2026-07-25 | v1.19 | 修正缩放下的光标自动滚动判定：统一以视口 rect 判断可见性，移除 scrollTop/clientHeight 混算与高频日志；底部仍可见光标不再错误放行 ProseMirror 默认滚动。 |
| 2026-07-25 | v1.20 | 分页视口锚定落地：结构分页变化前后保持可见光标/首内容块的屏幕位置，分页层成为唯一布局滚动控制器；停用 ProseMirror scroll-preserve 竞争写入、淘汰过期测量并修正末页底边距叠加。 |
| 2026-07-25 | v1.21 | 分页锚定首帧修正：将补偿由下一帧移入分页提交同一任务，优先以原生 Selection/Dom range 而非 widget 边界 `coordsAtPos` 作为可见光标锚，避免先下推再回拉的单跳。 |
| 2026-07-26 | v1.22 | 分页控制权重新收敛：恢复 ProseMirror 原生 preserve/scrollIntoView；输入期冻结 break plan，静默后一次结算；Decoration 结构与 fill CSS 更新解耦并保留小数精度；分页事务只做末尾残差校验；BDocx 等待当前 loadSeq 首轮 settled 后揭示。 |
| 2026-07-26 | v1.23 | 发布构建复测后收敛残余首输入单跳：保留 ProseMirror 更新期 preserve 与真实越界滚动，分页模式仅在折叠文本光标已经完整可见时预拦截冗余 `scrollIntoView`；Selection/DOM Range 与 client viewport 统一使用屏幕坐标，不混入 scrollTop/zoom。 |
| 2026-07-26 | v1.24 | Range可见性门控真机失败后增加一次性指针激活事务门控：主键定位记录doc引用与scrollTop，只对其后的第一次doc变化且用户未主动滚动时吞掉scrollIntoView；消费/非内容请求/blur即失效，composition首输入纳入但不接管后续原生滚动。 |
| 2026-07-26 | v1.25 | 第二字符稳定单跳证明一次性门控仅延迟原生归位；升级为光标激活周期，以指针真实屏幕点和Range相对位移估算后续光标，运行时适配zoom是否已进入rect，仍可见且用户未滚动时持续拦截，真实越界/导航/blur释放。 |
| 2026-07-26 | v1.26 | 闭合前隐患收口：分页内部scrollTop补偿以专用事件更新激活周期基线；文档/格式/缩放/纸张身份变化显式清理；指针守卫延至ProseMirror最终选区同步后建立，排除双击、拖选与非折叠选区。 |
| 2026-07-26 | v1.27 | 实现一致性同步：明确fill只更新稳定DOM、不重建Decoration；IME仅在无有效激活周期时无条件交还原生滚动；关闭“分页方案待敲定”旧债务，并登记当前仅支持顶层块/listItem边界、尚不支持块内行盒拆分页。 |
| 2026-07-26 | v1.28 | 课题迁移：人类确认闭合 SCROLL-JUMP-PAGINATION-01；Block 内分页拆分转入 PAGINATION-INTRABLOCK-SPLIT-01，锁定普通段落视觉行先行、复杂类型原子降级、纯呈现不改模型及滚动稳定性硬回归门槛。 |
| 2026-07-26 | v1.29 | PI-ED-16 第一阶段实现同步：分页计划迁移为可映射 position+稳定页序id；顶层普通段落按grapheme合法位置以指数探测+二分定位视觉行，并按2+2优先规则拆分；既有Block/行间gap按position+bias扣除，复杂节点和不可测几何原子降级。自动验证完成，正式WKWebView交互与缩放矩阵仍待人工验收。 |
| 2026-07-26 | v1.30 | PI-ED-16人工验收纠偏：2+2防孤行会主动撤回上一页本可容纳的一行并制造页尾空白；现行规则改为贪心填页——保留当前页所有完整可容纳视觉行，仅零行可容纳时换页，允许单行页首/页尾片段。测量、position映射、输入冻结与滚动补偿边界不变。 |
| 2026-07-26 | v1.31 | PI-ED-16行尾断点修复：确认旧段内`display:block`分页缝会污染可见DOM换行并自证旧position；自然行改由无分页缝离屏段落副本测量，断点增加纵向换行+横向回行双验证，无法证明即整段原子降级；旧断点移除后由Decoration自然恢复连续排版，不修改LogicalState。 |
| 2026-07-26 | v1.32 | PI-ED-16二次人工失败纠偏：v1.31离屏副本仍克隆了受WebKit辅助BR/残留结构污染的可见DOM，不能作为自然排版真值；现改由ProseMirror LogicalState经schema DOMSerializer重新生成段落，并将含hardBreak段落原子降级，禁止短行/疑似旧widget污染成为分页候选。 |
| 2026-07-26 | v1.33 | PI-ED-16物理分页边界纠正：完整保留页缝、页码、纸张高度和既有防跳链；废止离屏近似。已有段内断点重测时，仅在同一rAF内以呈现事务暂时过滤paragraph-line widget，Block页缝始终保留，直接读取当前可见ProseMirror真实行盒并在回调返回前恢复最终完整分页。 |
| 2026-07-26 | v1.34 | 块模型A+D方案落地：引入"容器块"（orderedList/bulletList）与"内容块"（paragraph/heading/listItem/codeBlock/blockquote）两级分类，容器块获得blockId但对分页/投影透明；BlockIdExtension导出isContentBlock/isContainerBlock/iterContentBlocks；edLocate的topBlockAt改为resolveContentBlock递归穿透容器；edStyleOps/outlineStore改用descendants遍历；Pagination新增flattenBlocks展平列表容器；findTopBlockSnapshotById/getTopBlockSnapshotByIndex/getTopBlockIdByIndex改为descendants收集所有blockId节点。后端blocks.rs/deService.ts/block_backfill.rs同步扩展ul/ol标签。BR-ED-DATA-003分页闭环，PI-FE-30债务台账更新。 |
| 2026-07-26 | v1.34 | 分页课题闭合：人类接受普通段落仍可能行中强制断开及复杂节点原子降级作为当前版本边界；移除正式人工矩阵开放门禁，保留物理分页、纯呈现规则、打开收敛和PI-ED-15防跳控制。 |
| 2026-07-28 | v1.35 | BDocx 表格基础交互实现同步：新增 §11.3，表格内独立可见工具组覆盖行列、表头、合并/拆分、文档流移动与删除；列边界拖拽可见且写入会话快照。锁定不支持数值/均分列、行高、浮动/自由拖放、背景底纹和复杂样式往返；富内容单元格拒绝代理纯文本覆盖。 |
| 2026-07-28 | v1.36 | BDocx TableCellShading：注册 TERM-ED-007 TableOperation 与 BR-ED-DATA-007；新增 `set_cell_background` 的颜色、坐标、富内容保护、指纹和原子规划契约；§11.3 将纯色底纹从排除项收敛为明确支持子集。 |
| 2026-07-28 | v1.37 | BDocx 表格移动入口迁移：顶部工具组移除 `↑表/↓表`，改为活动表格附近的临时上下按钮；锁定选区/滚动/缩放/事务重定位、不可用方向禁用及移动后同一 tableId 继续激活，不扩大为拖动或任意位置移动。 |
| 2026-07-28 | v1.38 | 表格邻近控件真实 UI 修复：活动表格 DOM 改由选区 `domAtPos` 优先解析并兼容 TableView wrapper，补充 pointerup/keyup/focusin 与嵌套滚动重定位；删除表格入口一并迁入邻近按钮组，顶部不再重复展示。 |
| 2026-07-28 | v1.39 | 表格邻近控件位置修复：依据人工截图确认 WebKit 下 viewport fixed 坐标与编辑器容器错位；改为 editor-host 内 absolute 局部坐标，控件默认贴表格右上侧、空间不足回落左侧，并保持 paper 可视区钳制。 |
| 2026-07-28 | v1.40 | 表格邻近控件锚定方案重构：人工复测证明 editor-host 局部坐标仍受分页/缩放布局影响；废止祖先坐标换算，改由 `document.body` portal 承载 fixed 浮层，直接使用活动 table 的 viewport DOMRect 作为唯一位置真值。 |
| 2026-07-28 | v1.41 | 表格邻近控件改为 DOM 归属锚定：人工复测证明 table viewport rect 路径仍不可靠；删除全部几何计算，React portal 直接挂到活动 TipTap `.tableWrapper`，由 wrapper 内 absolute 右上角布局自然跟随表格。 |
| 2026-07-28 | v1.42 | 表格邻近控件防遮挡优化：依据人工截图将右上角竖向按钮组改为横向迷你工具条；所有 tableWrapper 保留一致顶部安全区，避免遮挡最后一列表头/单元格及选区切换时的布局跳动。 |
| 2026-07-28 | v1.43 | StyleOp 接入 A-SYS-I-P-04 BDocxCapabilityManifest；明确 AG Diff 前静态/锚/范围校验与 ED 对历史/IPC 载荷的严格批内原子防御，真实 mark 名固定为 subscript/superscript。 |
| 2026-07-28 | v1.44 | BDOCX-IMAGE-MEDIA-FOUNDATION-01：锁定 BDocx 图片稳定相对媒体身份与 `asset://` 显示投影分层；持久快照/保存去投影、重启经 DOC 重新授权；ResizableImage 恢复 Pandoc 物理宽高并明确本课题不含移动或代理图片操作。 |
| 2026-07-28 | v1.44 | 明确 CharAnchor 偏移单位为 UTF-16 code unit，与 JavaScript/ProseMirror 实现及 BDocx 代理执行前校验统一。 |
| 2026-07-28 | v1.45 | BDOCX-IMAGE-INTERACTION-01：BR-ED-DATA-003 纳入图片属性事务、独立图片段落移动/删除和媒体身份保持边界；WebKit 拖宽改用 document 捕获鼠标事件；真实 Pandoc 探针确认 data-display 不持久，撤下 inline/block 按钮声明。 |
| 2026-07-29 | v1.46 | BDOCX-IMAGE-AGENT-EDIT-01：注册 TERM-ED-008 ImageOperation；定义项目内图片独立段落插入、图片实例删除、动态基线/锚/来源哈希校验、批原子草稿事务、源文件保护与代理缩放/移动排除边界。 |
| 2026-07-29 | v1.47 | BDOCX-IMAGE-ADVANCED-AGENT-OPS-01：ImageOperation 扩展受控缩放、上下移动与独立段落对齐，锁定稳定 imageId、当前 fingerprint、动态能力和同图单批一操作。 |
| 2026-07-30 | v1.48 | 图片编辑闭合审计：移除“代理缩放/移动不可用”的历史排除描述；当前子集对齐 ImageOperation 组合缩放/布局/移动与受控拖入，继续排除高级布局。 |
| 2026-08-01 | v1.50 | ED-EDITOR-OPERATIONS-01：定义编辑器级保存、撤销重做、查找替换、格式感知定位、BDocx 纯呈现页码导航与格式化导出；明确编辑态无打印入口，打印仅归 PRV 只读预览。 |
| 2026-08-01 | v1.51 | ED-DOCUMENT-TOOL-ENRICHMENT-01：补齐受支持文字、列表和分隔线工具；图片对齐与表格合并/拆分保持对象就近入口，并明确本地替换图片须待受控导入链接线。 |
| 2026-08-01 | v1.52 | ED-DOCUMENT-TOOL-ENRICHMENT-01：高亮增加预设色板、自定义不透明底色与清除入口；Markdown 继续不暴露该样式。 |
| 2026-08-01 | v1.53 | ED-DOCUMENT-TOOL-ENRICHMENT-01：已登记的删除线命令同时开放给 Markdown、BDocx 与 HTML 富文本。 |
| 2026-08-01 | v1.54 | ED-DOCUMENT-TOOL-ENRICHMENT-01：文字颜色并入文字分组，取消第二行独立颜色分组。 |
| 2026-08-01 | v1.55 | ED-DOCUMENT-TOOLBAR-COMPATIBILITY-01：回链工具栏功能与兼容性清单；明确 UI 已暴露能力不等于 BDocx 往返保真。 |
| 2026-08-05 | v1.56 | PRV-TOOLBAR-ADAPTIVE-01：抽取 EditorToolbar 的 TbBtn/Sep/ToolbarMenu 为共享组件 edToolbarParts（EditorToolbar 行为不变）；预览模式 PrvToolbar 按内容类型自适应工具集（创建草稿/导出/缩放/打印），只读边界不弱化、不提供关闭工具。 |
| 2026-08-05 | v1.57 | ED-FONT-LOCAL-LIBRARY-01：字体组本地字体库同步——新增 fonts.list_fonts（macOS CoreText 只读枚举）+ fontService 缓存；字体下拉常用子集置顶（仅可用展示）+ 本地字体追加（document.fonts.check 过滤）；写入前 toCssFontFamily 引号规范化（修复多词字体名无引号拆词）；枚举失败/空列表回退常用子集，不阻塞编辑。 |
| 2026-08-06 | v1.58 | ED-TXT-TOOLBAR-01：修正纯文本（.txt）不展示内容编辑工具栏的误读决策——txt 第二行提供段落组（引用/代码块/分隔线）内容编辑工具；仅展示可在纯段落文档生效且内容可保存的段落级结构工具；文字级样式（字体/字号/颜色等）不展示（txt 保存为纯文本不持久化）。详细矩阵回链 A-ED-X-R-03 v1.5。 |
| 2026-08-06 | v1.59 | ED-SELECTION-PERSIST-01：选区失焦持久化——失焦后浏览器原生 ::selection 不渲染高亮（PM selection state 仍保留），新增 SelectionPersistExtension：blur 时对选区挂 inline Decoration（.pm-selection-persist）视觉副本，focus 清除；不修改 selection state、不替换 DOM（X-FORBID-005）。实现注记：①PM someProp(handleDOMEvents) 只取组件级 props（插件级被遮蔽），blur/focus 事件桥接放在 Editor.tsx editorProps.handleDOMEvents（persistSelectionOnBlur/clearPersistedSelection，blur 延迟派发待 view.hasFocus() 归 false）；②失焦时序——WKWebView 失焦可能先清 DOM selection 再发 blur，插件 state 记录最后非空选区（lastNonEmpty），blur 挂装饰用记录而非实时 selection，失焦同步事务（collapsed）不覆盖记录；③v2 统一链路——原生 ::selection 透明禁用，选区高亮统一由 PM Decoration 实时渲染（聚焦拖选与失焦持久化同样式），decorations 实时跟随非空 TextSelection + 失焦回退 lastNonEmpty；④生命周期——持久化绑定文档，切换文档（loadSeq 变更）即 clear 记录，避免跨文档残留；agent 输入面（Composer 输入框 + 会话流 .msglist）统一品牌蓝 ::selection（纯文本不做持久化），PDF 预览 iframe 为 WKWebView 原生查看器、跨 document 不可 CSS 覆盖、保留原生。 |
| 2026-08-07 | v1.61 | ED-SELECTION-DRAG-01：选区拖动错位修复——从选区中间按下拖动时 WebKit 原生拖选篡改 selection（从按下点重新拖出），PM 原生 drop 的 deleteSelection() 删除被篡改选区而非原选区（编辑器内错删错插、拖出引用锚错位）。修复：dragstart 锁定原选区（插件 dragLock）→ 拖动期间 lastNonEmpty/decorations 以锁定范围为准；自定义 handleDrop 删除锁定范围并插入；dragend 解锁；拖出编辑器（agent 输入框）原选区保持（引用语义）。 |
| 2026-08-07 | v1.62 | ED-TOOLBAR-CONTEXTUAL-GROUPS-01 / ED-EDITOR-OPERATIONS-01 实现闭合登记（DOC-SYNC-01）：工具栏按上下文分组、编辑操作富化（保存/撤销/查找/格式定位）、对象就近工具（图片/表格）合并进 EditorControls 自动化；08-05 闭合提交 c0e9823 未在本文登记，本行补录。 |
| 2026-08-07 | v1.63 | ED-HIGHLIGHT-BACKGROUND-01（DOC-SYNC-01）：§3.2 高亮正文口径收敛为「文字背景」（与文字颜色同款取色器、移除五色预设/清除独立入口），与 A-ED-X-R-03 v1.4 一致；覆盖本行之前的 v1.52「预设色板+清除入口」旧描述。 |
| 2026-08-06 | v1.60 | ED-FONT-LOCAL-LIBRARY-01 锁死缺陷修复：fontService.listLocalFonts 移除 attempted 永久锁死——dev 启动期 Rust backend 未就绪的瞬时 IPC 失败只影响当次调用，下次调用自动重试；仅成功结果进入 cachedFamilies 缓存（此前一次失败后本会话永远回退常用子集，表现为"本地字体突然消失"）。观测定位：Rust CoreText 枚举 212 族、document.fonts.check 全通过，唯一失败点即该锁死。 |
| 2026-07-30 | v1.49 | AG-RICH-BLOCK-STRUCTURED-EDIT-01：活动富文档块投影直接来自 ProseMirror 层级节点；容器/原子块只读，内容子块独立写；BlockOperation 批原子应用及 fingerprint 冲突安全的 exact node 回滚取代 HTML 字符串替换。 |
| 2026-08-13 | v1.64 | DIFF-STATE-COMPASS-01：BR-ED-STATE-001 与 REQ-ED-010 映射 BR-CORE-STATE-001/003；已有或 pending 后打开迁移的同一 payload 都经受控预览进入 LogicalState、显示绿色增量并保留卡片裁决。 |
| 2026-11-06 | v1.65 | DOC-PRV-LO-REMOVAL-01：LibreOffice 彻底切除；§3.1 导出菜单收敛——BDocx 移除直接导出 PDF 选项，PDF 输出收敛至原生预览打印（系统打印转 PDF）；§11.1 更新查看补偿为 PRV 原生预览方案。 |
| 2026-11-07 | v1.66 | DOCX-NATIVE-ENGINE-01：终结 §11.2 中 DOCX 往返 blockId 保留率 0% 的历史债务；BlockIdExtension/TableIdExtension 注入 data-docx-index/protected，配合纯 Rust native_docx 原生手术式 Patch 引擎实现未修改块 100% 字节级无损保留与分裂去重。 |
| 2026-11-09 | v1.67 | DOCX-NATIVE-ALIGNMENT-01：更正 `§11.2` v1.66 对 `blockId` 的过头声明，对齐 `BR-ED-DATA-004` 与裁决 `10a`（OOXML 不持久 `data-block-id`，关闭重开后由 `block_backfill` 重建会话级 `blockId`）；更新 `§3.2` / `§5` / `§6` / `§11.1` / `§11.3`（四方能力清单真实对齐目标、Callout 更名与 `marginRight`、`<w:sdt>` 封面/目录、`MathNode`/OMML、OOXML 页面设置 vs `edViewPrefsStore` 严格隔离、`formatBrush` 标题与边框修复、真实分页页码、工具栏工作区图片选择器、`data-docx-protected` 只读锁定呈现、移除 Pandoc/走私标记遗留）。 |

| 2026-11-10 | layout-v1 | 人类确认统一页面语义/布局替换合同、运行状态及新旧交接验收 |
| 2026-11-20 | v1.68 | ED-SAVE-ALL-01：新增 §5.5 工作区级保存全部——Workbench 捕获 ⌘S、脏标签逐篇保存、后台 Markdown/BDocx 按路径写回、冲突不覆盖、不切换活动标签；工具栏/状态栏保存按钮保持 active-only；不新增 ED 状态或规则。 |

### 文档对象的纸面显示

BR-ED-DATA-003：封面和目录以文档内容参与排版，封面源换页标记参与分页。行内公式以原子宽度参与断行。公式平时由 KaTeX 显示。点击可编辑公式时，纸面同一位置加载离线 MathLive，光标进入点中的公式结构。公式节点保留在文档中，输入通过正文事务更新公式并进入撤销历史。离开公式后恢复静态渲染。只读公式和受保护对象内的公式不启动编辑。

### BDocx 交互与受保护对象

BR-ED-DATA-003：纸面测量读取已提交的几何装饰，图片拖动按纸面的实际屏幕缩放换算。装载新会话显式授权整篇替换；全选、剪切和删除仍受受保护源约束。封面文字在纸面编辑，无法无损写回的字段保留原样。

### BDocx 受保护对象的局部选区

原生图表支持整块选中和可见边框。可定位的文本框和修订或批注段落在纸面暴露普通文字选区，并提供独立的整块选择入口。普通输入、文字替换与撤销进入正文历史。事务校验保持来源身份、段落和文字节点边界以及修订内容。旧会话快照仅在来源基线匹配且对象能唯一定位时恢复局部文字结构。

### 修订选择与文本框边框命中

点击可定位的行内修订显示逐条接受或拒绝，处理和其后的文字变化参与未保存历史。文本框边框整选，框内文字仍使用正文选区。修订保存成功后，处理段落采用新基线返回的内容。

### 自动目录与手动目录

插入和更新共用正文标题提取。目录标题可独立编辑；条目通过文档标题身份定位，页码取自当前已提交的分页结果。打开旧目录不改变文档，正文标题变化后提供更新提示。显式转换把当前条目和页码写入可编辑段落，转换参与撤销历史。
| 2026-11-23 | XLSX G2 | 新增标准 XLSX 工作簿技术规则与需求映射。 |
| 2026-11-24 | 文档映射 | 补录 REQ-ED-012 对原生预览与编辑链分流、BDocx 编辑模型的两条既有规则映射。 |
| 2026-11-24 | GREEN-REVIEW-LIFECYCLE-01 | ED-DECOR 与 BR-ED-STATE-002 收敛为"接受/拒绝/失效成立即复位，保存不承担装饰复位"；GreenReview 只挂载未裁决草稿，已裁决卡不补挂。 |
### DOCX 2.0 统一 OOXML-Native 引擎与零 HTML 唯一主链（2026-11-26 彻底切轨）

BR-ED-DATA-003 / BR-DOC-DATA-002：编辑器与预览统一共享 `src/docxEngine/` 公共模块，自 2026-11-26 起 BDocx 编辑全面切换为**唯一零 HTML 闭环**，彻底退役 BDocx HTML 中转路径与 S10 结构化双轨：
- ① **零 HTML 装载与模型真值**：`openDocument` 与冷启动 `restoreSessionSnapshots` 统一读取 BDocx 原包字节，经 `parseDocx` → `docxModelToPmJson`（`ED-ED-EDIT-104`）直接生成 OOXML-Native ProseMirror JSON 装载 TipTap（搭配 `OoxmlNativeAttrsExtension` `ED-ED-EDIT-103` 保留 `ooxmlStyleId`/`ooxmlTabs`/`ooxmlBorders`/`ooxmlVAlign`/`ooxmlOriginalXml`）；会话真值与持久化快照改为 ProseMirror JSON（不再经 `doc.open_for_edit` HTML 或 `generateJSON(html)` 中转，亦不再并行 S10 `DocProjection`）。
- ② **全对象零 HTML 外科写回**：`v2SessionStore`（`ED-ED-EDIT-110`）维护已打开/已恢复 `BDocx` 的 `baseBytes` 与待写回部件覆写（样式表、页眉页脚、脚注尾注、批注）；活动标签与后台 `saveAll` 统一经 `patchDocxFromPmJson`（`ED-ED-EDIT-105`）→ `doc.save_ooxml_package` 零 HTML 原子写盘（遇到 `WS_SAVE_CONFLICT` 严格透传绝不覆盖）。`pmToDocxPatch.ts` 补齐新建图片/函数图（`word/media/` 打包与 `wp:docPr/@descr`）、公式、超链接、列表、受保护对象与高级块（图表/形状/标注/封面/目录）的原生 OOXML 写回，彻底移除 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK` 回退、S10 `applyBlockChanges` 抢跑分支与 `v2Loader="0"` 回滚开关。
- ③ **专业排版与交互**：`styleRegistry`（`ED-ED-EDIT-106`）+ 工具栏「同步全文样式」联动更新并写回 `word/styles.xml`；`HorizontalRuler` 支持交互式制表位（点击新增/单击循环 `left→center→right→decimal`/双击删除并写回 `<w:tabs>`）；`headerFooterPatch`（`ED-ED-EDIT-108`）+ `HeaderFooterInlineBar` 支持多段/对齐/`{PAGE}`/`{NUMPAGES}`/`{DATE}` 域；`notesPatch`（`ED-ED-EDIT-109`）+ `NotesEditorPanel`（`ED-ED-EDIT-111`）提供脚注/尾注交互直编与包关系自动维护；`cjkTypography`（`ED-ED-EDIT-107`）接入 `documentLayout/fonts.ts` 提供跨平台度量兼容字体回落栈与中文标点挤压检测。
- ④ **独立业务分支保护**：工作区独立 `.html`/`.htm` 文件（`editFormat = "html_file"`）的源码/富文本投影/预览/保存链路属于独立业务分支，与 BDocx 完全隔离，本次彻底切轨不得触碰或影响 `html_file` 逻辑。

| 2026-11-25 | ED-INITIAL-FIT-VIEW-RESTORE-01 | 新增 BR-ED-DATA-012：文档首次适宽一次、固定 zoom、按文档持久化滚动并在布局稳定后恢复；视图态不影响文档内容/dirty。 |
| 2026-11-25 | v1.69 | DOCX 2.0（Phase 1–6b）：落地统一 `src/docxEngine/`、OOXML-Native 属性与零 HTML 外科写回热路径（`edService.ts` + `v2SessionStore`）、样式表全文联动、标尺制表位、页眉页脚域、脚注/尾注交互面板 `NotesEditorPanel` 与度量兼容字体栈（`ED-ED-EDIT-102` ~ `111`）。 |
| 2026-11-26 | v1.70 | DOCX 2.0 彻底切轨（人类裁决）：BDocx 打开/恢复/保存/后台 `saveAll` 全面收口为 DOCX 2.0 零 HTML 唯一主链，退役 S10 投影/块写回双轨与 `NATIVE_FALLBACK` HTML 回退，并明确声明工作区独立 `.html`/`.htm` 文件（`html_file`）业务分支不受影响。 |
| 2026-11-27 | v1.71 | 文档对齐同步：更新 §5 与 `BR-ED-DATA-002` 与 DOCX 2.0 统一 OOXML 引擎（`src/docxEngine/` + `doc.open_ooxml_package`/`doc.save_ooxml_package`）保持一致，并闭合孤立 `ed_session_snapshots` 清理债务。 |
| 2026-12-02 | v1.72 | HTML-UDE G2：演进 `BR-ED-DATA-010` 承接 `REQ-ED-031`（定宽纵向画布、`ParseMap` 稳定 `sid`、单文件 Vault 大数据折叠、`HtmlUdeOp` 原子补丁、CodeMirror 6 分屏同步与活跃/无头同构会话），对接 `A-SYS-I-P-07`。 |
| 2026-12-05 | v1.73 | FORMAT-CATALOG-01（批次 0）：新增 §3.3 多格式宿主路由与会话装载所有权——宿主判定统一查 `BR-SYS-DATA-012` 的格式表，`Editor` 只装载 `rich_doc` 会话并只对 `rich_doc` 会话做切换回写/快照；`Workbench`/`OutlinePanel` 必须传入会话 `editFormat`；为后续 `plain_text` 宿主预留零改动装载守卫。 |
| 2026-12-05 | v1.74 | PLAIN-TEXT-HOST-01（批次 1）：新增 §3.4 与 `BR-ED-DATA-013`——`.txt` 与代码/配置文本改由 `PlainTextEditor`（CodeMirror 6）承载，逐字保真（主换行符还原、Tab/BOM/行尾保留）、保存冲突显式裁决、状态栏/查找替换/打印/导出对齐、`text_line` Diff 与整篇草稿预览回滚；非 UTF-8 明确拒绝不转码。 |
| 2026-12-05 | v1.75 | FORMAT-MAINLINE-CLOSE-01：PlainText 宿主按扩展名懒加载 @codemirror 语言包（json/yaml/xml/css/js/ts/py/sql，仅高亮无补全/lint）；导出目标与预览导出能力统一查 `FORMAT_SPECS`，移除 `tableData.isTableFile` 薄别名。 |
| 2026-12-09 | v1.7 | 新增 5 条规则（人类全批授权，GOV-RULE-PROPOSAL-02）：BR-ED-DATA-014 UDE 能力目录契约、015 剪贴板与粘贴契约、016 图注与交叉引用契约、017 演示文稿呈现与导出契约、018 工作表数据模型与渲染契约。 |
