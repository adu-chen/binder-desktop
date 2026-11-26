---
文档编号：DOC-M-D-01
文档状态：A
负责模块：DOC
文档职责：DOC 文档转换模块级功能需求描述——声明模块级 REQ-DOC-*，承接产品级 REQ-CORE-001/004/009/013，界定 BDocx 原生 OOXML 打开/保存转换、纯 Rust md/txt↔docx 导出、@xxx.docx 引用提取、TXT↔Markdown 最小副本转换、样式子集契约与本地纯 Rust 运行时边界
上游约束：A-CORE-C-D-01_产品概述.md（REQ-CORE-001/004/009/013）、R-CORE-X-D-02_Agent1.0冻结能力基线.md（P0/P1 与不可突破边界）、A-CORE-C-P-01_APC.md（§4.1 DOC 模块边界）、A-SYS-C-T-01_系统总体架构.md（§4 DOC→WS,ED 依赖）、A-ED-M-T-01_编辑器技术设计.md（BR-ED-DATA-002 转换归 DOC、§11.1 样式子集选型记录）、A-WS-M-T-01_工作台技术设计.md（X-FORBID-004、save 经 WS）、A-SYS-M-S-01_状态机总图.md（docx 开/存核心链 owner=DOC）、ADU.md（§3.2 REQ 规范）
直接承接：DOC L2 技术设计（转换管线 / 样式子集执行契约 / docx 开存状态机）经 REQ_MAP 映射 RULE/CHAIN/CONSTRAINT/TERM；解除 A-SYS-M-S-01 §3 docx 开/存 planned 行
使用边界：本文是 L1 功能需求描述层，仅声明模块级 REQ-DOC-*，**不定义技术规则**（见 DOC L2）；**代码不得直接映射 REQ**（ADU §3.2）；转换器选型细节、管线实现、缓存策略归 DOC L2/实现期；富文本编辑归 ED；预览呈现与打印导出归 PRV；文件落盘归 WS
变更要求：DOC 职责或转换边界变更须先经 APC 授权再回写本文；REQ 增删按 ADU §3.2 req_id 规则
治理成熟度：draft
---

# Binder DOC 文档转换功能需求描述（L1）

## §1 文档定位

本文是 **DOC 模块**的 L1 功能需求描述：

```
产品概述(REQ-CORE-*) + APC §4.1 → 本文(REQ-DOC-*) → REQ_MAP → DOC L2 规则(SSOT) → 代码(@GOV)
```

DOC 是 Binder 的**文档转换与原生 OOXML 解析生成模块**（APC §4.1）：承载 `BDocx`（原生 DOCX 衍生的编辑草稿及文件树/Agent 新建的 `.docx`）在 OOXML 与统一编辑模型之间的纯 Rust 双向转换（REQ-CORE-004）、样式子集契约的执行、`md/txt ↔ docx` 纯 Rust 导出及 `@xxx.docx` 引用纯文本提取；原生 `.docx` 保持只读并由 PRV 原生只读预览引擎承接。
DOC 依赖 WS（文件经 WS 读写）与 ED（转换目标为 ED 统一编辑模型），被 ED/PRV 消费
（A-SYS-C-T-01 §4：`DOC→WS,ED`）。取材旧版 R-ED-M-R-01 v2.0（DOCX 现状主源，台账 §4.5 P1）与
R-ED-M-R-23（样式子集），原料不为权威，REQ 重新撰写（APC §8）。

## §2 模块定位与职责

**定位**：DOC 是 docx 等二进制文档格式与 Binder 统一编辑模型之间的**唯一转换通道**；其他模块
（ED/PRV/CBT/AG）不内置二进制格式处理。

**职责清单（v1，APC §4.1，方案承旧版实证三模式分离）**：

| # | 职责 | 锚定 |
|---|---|---|
| D-J1 | BDocx 打开与 DOCX 2.0 零 HTML 解码：BDocx（编辑草稿 `*.draft.docx` 与 Binder 新建 `.docx`）由 DOC 校验 `is_bdocx` 与加载基线并提供原包字节/受控资源，由统一 OOXML 引擎（`src/docxEngine/`）直接解码为 OOXML-Native ProseMirror 编辑模型（零 HTML 中转、零外部子进程）；兼支持 `@xxx.docx` 引用纯文本提取 | REQ-CORE-004 |
| D-J2 | BDocx 保存与 DOCX 2.0 外科手术式 OOXML 写回：统一 OOXML 引擎基于原包字节基线执行零 HTML 外科手术式写回，经 `doc.save_ooxml_package` 由 Rust DOC 执行 `is_bdocx`、基线冲突与 `ooxml_validator` 硬门禁校验后经 WS 原子落盘（未修改块与非正文部件字节级保留）；彻底退役 BDocx HTML 编辑中转与 S10 块级写回双轨 | REQ-CORE-004 |
| D-J3 | 样式能力契约：按已确认的“格式 × 操作 × 保真等级”四方对齐声明并向用户明示支持、尽力保留与不处理边界；每项由真实 OOXML 往返测试验证后升级 | REQ-CORE-004、A-ED-M-T-01 §11.1 |
| D-J4 | 原生预览协作与纯 Rust 导出服务：原生 `.docx`/`.pptx`/`Excel` 由 PRV 原生引擎直读渲染（零 LibreOffice）；DOC 提供纯 Rust 的 `md/txt ↔ docx` 导出转换（零 Pandoc） | REQ-CORE-004 |
| D-J5 | 纯 Rust 本地转换运行时：DOCX 编辑、空白创建、导出转换与引用提取全程由纯 Rust 原生引擎承载，零 Pandoc / FontPlan / LibreOffice 等外部二进制依赖，离线可用、内容不上行 | REQ-CORE-001/009 |
| D-J6 | 最小文本转换：TXT→Markdown、Markdown→TXT 的目标副本内容转换与保真/损失告知 | REQ-CORE-013 |

> 边界澄清：**编辑链与预览链完全分离，且工作区独立 `.html`/`.htm` 文件属独立业务分支**：原生 `.docx`（`is_bdocx = false`）只走 PRV 原生只读预览链（`DocxPreview`，零 LibreOffice）并通过即时 `doc.create_draft(overwrite=false)` 衍生编辑草稿（EditDraft）；`BDocx`（`is_bdocx = true`）全面切换至 **DOCX 2.0 零 HTML OOXML-Native 编辑链**（`src/docxEngine/` 零 HTML 装载与外科写回 + Rust DOC `ooxml_validator` 硬门禁与 WS 原子落盘），彻底退役 BDocx 的 HTML 中转路径与 S10 中间轨；工作区独立 `.html`/`.htm` 文件（`editFormat = html_file`）的读写/源码/预览属于独立业务分支，完全不受本次切轨影响。编辑呈现归 ED、预览呈现与打印触发归 PRV、落盘归 WS；
> DOC 负责格式校验/导出/原包事务门禁。BDocx 的开/存为状态化核心链（A-SYS-M-S-01 §3，owner=DOC），DOC G2 建机。

## §3 能力范围（DOC v1）

**IN（DOC 承载）**：
- `doc.create_draft`（从原生 DOCX 只读来源创建或打开同目录 `*.draft.docx` 编辑草稿，默认不静默覆盖既有草稿）与 `BDocx` ↔ HTML 编辑模型的纯 Rust 原生 OOXML 双向转换。
- `@xxx.docx` 等工作区 DOCX 引用的原生 OOXML 纯文本提取（经 DOC，不得误用 UTF-8 文本直读）。
- TXT→Markdown 与 Markdown→TXT 的本地内容转换，供新的目标副本提案使用；前者不推断语义，后者明确有损。
- 样式子集四方对齐契约的执行与转换告知（哪些保真/尽力/只读保护/不处理）。
- 纯 Rust 本地导出转换（`md/markdown/txt → docx`、`docx → md`，零 Pandoc）。
- 转换过程中会话级 blockId 锚定协同（打开时由 `block_backfill` 补锚/去重 `data-block-id`，A-ED-M-T-01 §11.2）。
- 纯 Rust 本地运行时与受控 `app_data_dir/doc-runtime/` 临时目录生命周期管理（零外部二进制依赖）。

**OUT（非 DOC）**：
- 富文本编辑运行时——归 ED；预览呈现/打印/导出交互入口——归 PRV；文件 I/O 与落盘——归 WS。
- 普通 PPTX 的编辑解析与写回归 DOC（REQ-CORE-020）；标准 XLSX 新建及副本的解析与回写归 DOC（REQ-CORE-021）；Excel/PPT/音视频预览呈现——归 PRV（前端原生 PPTX 渲染与 Rust calamine 表格直出，零 LibreOffice）。
- 旧版二进制格式（.doc / .ppt）——明确声明不支持，不进入 DOC 转换链。
- md 解析装载——归 ED（md 为编辑模型原生格式，无需 DOC 转换）。
- Markdown↔HTML、HTML↔TXT、原生 DOCX 与 TXT/Markdown/HTML 的通用互转、批量/原地转换——不属于 DOC 1.0 的 REQ-DOC-006；BDocx 不因此变为通用转换。
- 转换器缓存淘汰策略——归 DOC L2/实现期。

## §4 代表性流程（契约级，APC §7）

**D1 · BDocx 打开与 DOCX 2.0 零 HTML 装载（含原生 DOCX 创建编辑草稿）**（D-J1/D-J3）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | ED/PRV/AG/用户 | 原生 DOCX「创建/打开编辑草稿」请求或直接打开 BDocx | 若为原生 DOCX，经 `doc.create_draft(overwrite=false)` 创建或定位同目录 `*.draft.docx`（拒绝已有草稿/BDocx 二次套娃）；随后 DOC 经 WS 校验 `is_bdocx`、读取原包字节流与磁盘基线哈希（并生成样式与只读保护报告） | BDocx 原包字节 + baseline + 样式/保护报告 | 2 | 非 BDocx、包损坏/加密或策略拒绝→统一错误形状，原生 DOCX 不进入编辑会话或被覆盖 |
| 2 | ED/DE | 原包字节、baseline 与报告 | 由统一 OOXML 引擎（`src/docxEngine/` `parseDocx` → `docxModelToPmJson`）直接装载为 OOXML-Native ProseMirror JSON 会话（零 HTML 中转、不回退 S10 投影），在 `v2SessionStore` 持存 `baseBytes` 与部件状态，并向用户告知子集与只读保护范围 | 可编辑 OOXML-Native 会话 + 样式/保护告知 | 终态 | 复杂 OOXML 块（修订/批注/SmartArt/不可写复杂对象）只读锁定；尚不改写原盘 |

**D2 · BDocx 保存与 DOCX 2.0 原位外科写回（往返）**（D-J2）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | ED | BDocx ProseMirror JSON + `baseBytes` + 增量部件覆写 + 加载基线 + save 意图 | 由 `src/docxEngine/pmToDocxPatch.ts` 基于原包字节执行全对象零 HTML 外科手术式 OOXML 写回（含正文块、表格、新建图片/函数图 `word/media/`、公式、列表、超链接、高级块、样式表、页眉页脚、脚注尾注与批注），严禁回退 HTML 写回 | 更新后的 `.docx` 字节包 | 2 | 无法安全编码或基线缺失→统一错误形状显式失败，原生 DOCX 与当前 BDocx 既有落盘版本均不动 |
| 2 | DOC/WS | `.docx` 字节包 + 加载基线 | `doc.save_ooxml_package` 依次执行 `is_bdocx` 强校验、`WS_SAVE_CONFLICT` 基线守卫、`ooxml_validator::validate_docx_bytes` 硬门禁，通过后经 WS `save_atomic` 原子落盘并刷新时间轴与 DE 效果态 | 已保存的 BDocx 与新 baseline | 终态 | 校验失败、落盘失败或冲突归统一错误路径，原盘不变且绝不静默覆盖 |

**D3 · 纯 Rust 导出转换支持**（D-J4）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | PRV | docx/md/txt 导出请求 | DOC 经纯 Rust 原生 OOXML/文本引擎执行 `md/txt ↔ docx` 格式转换（零 Pandoc） | 转换后文件字节（落盘限 workspace 内） | 终态 | 格式不支持或转换失败→统一错误形状，PRV 呈现明确失败态；PDF 导出收敛至打印 |

**D4 · 最小文本转换**（D-J6）

| step | actor | input | action | output | next | exception |
|---|---|---|---|---|---|---|
| 1 | AG/DE | 已确认格式方向、来源冻结内容与目标副本 Proposal | DOC 只转换来源内容；TXT→Markdown 保留文本/换行且不推断语义，Markdown→TXT 产生有损的可读纯文本 | 目标候选内容 + 保真/损失结果 | 2 | 格式不支持、来源不可读或转换失败→统一错误形状，不建立目标 LogicalState 或文件 |
| 2 | DE/ED | 成功的目标候选内容与保真/损失结果 | 交新建目标提案链预览；DOC 不创建标签、不裁决卡片、不写盘 | 可编辑未保存目标或失败 | 终态 | 保存冲突/失败归 WS，保留已存在的目标 LogicalState；来源不被改写 |

## §5 模块级需求声明（REQ-DOC-*）

<!-- REQ
req_id: REQ-DOC-001
title: BDocx 打开与 DOCX 2.0 原生 OOXML 零 HTML 解码（DOCX→ProseMirror OOXML-Native 模型）
owner_module: DOC
status: active
summary: 仅对 BDocx（原生 DOCX 经 `doc.create_draft(overwrite=false)` 即时创建或打开的编辑草稿 `*.draft.docx`，及文件树/Agent 新建的 `.docx`）提供受控原包字节读取与磁盘基线，由统一 OOXML 引擎（`src/docxEngine/`）直接解码为 OOXML-Native ProseMirror JSON 模型（携带会话级 `blockId`/`docxIndex`/`ooxmlOriginalXml` 与原生排版属性）、只读保护标记与样式/字体报告，彻底退役 BDocx HTML 中转解码与 S10 投影双轨；原生 DOCX 保持只读预览不直接进入编辑会话；工作区独立 `.html`/`.htm` 文件（`html_file`）属独立业务分支不受影响
source_doc: REQ-CORE-004、APC §4.1、A-ED-M-T-01（BR-ED-DATA-002）、DOCX-NATIVE-ALIGNMENT-01、2026-11-26 DOCX 2.0 彻底切轨人类裁决
acceptance: 只有 `is_bdocx = true` 文档进入编辑装载；`doc.create_draft(overwrite=false)` 已存在草稿时直接打开而不静默覆盖，并拒绝 `*.draft.docx` 或 `BDocx` 二次套娃；原生 DOCX 不直接建立编辑会话或写回原盘；打开、冷启动恢复与切标签全程零 HTML 中转、零外部子进程；工作区独立 `.html`/`.htm` 文件分支不受影响；解码失败回统一错误形状且不产生半成品会话
open_issues: 复杂 OOXML 节点只读保护清单与样式表持续演进归 DOC/ED L2
-->

<!-- REQ
req_id: REQ-DOC-002
title: BDocx 保存与 DOCX 2.0 原位外科手术式 OOXML 写回（ProseMirror OOXML-Native→DOCX）
owner_module: DOC
status: active
summary: 将 BDocx 的 OOXML-Native ProseMirror 编辑模型基于原包字节基线经统一 OOXML 引擎（`pmToDocxPatch.ts`）执行全对象零 HTML 外科手术式写回，并通过 `doc.save_ooxml_package` 经 Rust `is_bdocx`、基线冲突与 `ooxml_validator` 硬校验及 WS 原子落盘；未修改顶层块与非正文部件字节级保留；彻底退役 `doc.save_from_edit` HTML 写回、S10 `doc.apply_block_changes` 写回与 `NATIVE_FALLBACK` 回退；转换、校验或落盘失败时原生 DOCX 与 BDocx 既有落盘文件均保持不变
source_doc: REQ-CORE-004、A-WS-M-T-01（BR-WS-PERSIST-001）、DOCX-NATIVE-ALIGNMENT-01、2026-11-26 DOCX 2.0 彻底切轨人类裁决
acceptance: 保存端强制校验 `is_bdocx`、加载基线与 `ooxml_validator` 硬门禁；失败不破坏原生 DOCX 或 BDocx 既有文件；支持已验证样式与结构特性（含字体字号/字色/粗斜下删/上下标/代码/链接/高亮底纹/对齐/行距/缩进/制表位/列表/表格结构与合并及列宽 `tblGrid`/`tcW`、单元格底纹、边框底纹框 Callout、`<w:sdt>` 封面与目录、OMML `<m:oMath>` 公式、样式表、页眉页脚与域、脚注尾注、批注、页面设置及工作区受控图片与函数图原生 `word/media/` + `<w:drawing>`/`wp:docPr`），活动标签与后台 `saveAll` 均零 HTML 写回；工作区独立 `.html`/`.htm` 文件（`html_file`）保存链不受影响
open_issues: 会话级 `blockId` 于重开时确定性重建（见 A-ED-M-T-01 §11.2），不依赖在 `.docx` XML 内写入非标准持久化 `blockId`
-->

<!-- REQ
req_id: REQ-DOC-003
title: 样式能力契约、四方对齐与用户明示
owner_module: DOC
status: active
summary: 对 BDocx 建立 `native_docx.rs`、`style_subset.rs`、`bdocx-agent-capabilities.json` 与 `A-SYS-I-P-04` 四方严格一致的样式能力分级（已实测保证 / 必需待扩展 / 尽力保留 / 明确不处理或只读保护）：未通过真实 OOXML 往返自动化测试的特性不得标为 verified；受保护复杂 OOXML 节点与字体替代/样式降级风险必须对用户可读明示
source_doc: REQ-CORE-004、A-ED-M-T-01 §11.1（选型记录）、DOCX-NATIVE-ALIGNMENT-01
acceptance: 每项特性在四方矩阵中的可用性、往返等级与检测口径一致；所有已标为 verified 的样式、表格、图片、Callout、SDT、OMML、页面设置与列宽特性须有真实 OOXML 往返测试闭环；受保护复杂 OOXML（修订/批注/脚注/SmartArt/任意文本框）在前端呈只读锁定且原 XML 节点零破坏保存；部分支持或字体替代通过报告与状态栏对用户明示；不处理项通过 PRV 原生只读预览查看
open_issues: 高级 OOXML 扩展特性的逐步覆盖范围随 DOC L2 与真实语料回归同步推进
-->

<!-- REQ
req_id: REQ-DOC-004
title: 原生预览协作与纯 Rust 导出服务（供 PRV）
owner_module: DOC
status: active
summary: 原生 `.docx`/`.pptx`/表格由 PRV 原生预览引擎只读直出（零 LibreOffice），与 BDocx 编辑链完全分离；DOC 提供纯 Rust 实现的 `md/markdown/txt → docx` 与 `docx → md` 本地导出转换（零 Pandoc），导出 PDF 收敛至原生打印
source_doc: REQ-CORE-004、APC §4.1（PRV 职责分界）、DOCX-NATIVE-ALIGNMENT-01
acceptance: 原生 DOCX/PPTX/XLSX 走 PRV 原生渲染与 Rust calamine 表格直出；DOC 纯 Rust 导出引擎支持 `md/txt ↔ docx` 且零外部进程；预览链与 BDocx 编辑链无功能黏连；旧版二进制 `.doc`/`.ppt` 声明不支持并引导「本地打开」
open_issues: 无
-->

<!-- REQ
req_id: REQ-DOC-005
title: 纯 Rust 本地转换运行时与离线边界
owner_module: DOC
status: active
summary: 转换全程在 Binder 进程内由纯 Rust 原生引擎本地执行，不打包也不调用 Pandoc、FontPlan、LibreOffice 等外部二进制或系统工具，不访问设备字体库作隐藏转换，离线可用且文档内容不上行云端；临时报告/媒体目录严格收敛于受控 `app_data_dir/doc-runtime/` 生命周期内
source_doc: REQ-CORE-001、REQ-CORE-009、APC §9、DOCX-NATIVE-ALIGNMENT-01
acceptance: 断网时 BDocx 开/存与纯 Rust `md/txt ↔ docx` 导出、`.docx` 引用提取可用；无网络传输文档内容；安装包与运行时零 Pandoc/FontPlan/LibreOffice 依赖，不探测 PATH、`/Applications` 或用户本地工具；临时目录与缓存只落在受控 `app_data_dir/doc-runtime/` 内并按生命周期清理
open_issues: 临时缓存容量与过期清理阈值随 DOC L2 收敛
-->

<!-- REQ
req_id: REQ-DOC-006
title: 最小文本格式转换与保真/损失告知
owner_module: DOC
status: active
summary: 仅对已确认的 TXT→Markdown、Markdown→TXT 目标副本 Proposal 在本地转换来源内容。TXT→Markdown 只保留文本和换行，不自动推断标题、列表、任务或其他 Markdown 语义；Markdown→TXT 是有损转换，输出可读纯文本但不承诺样式、结构、表格、图片或可逆往返。DOC 只处理内容转换，不改写来源、不创建目标文件或标签
source_doc: REQ-CORE-013、R-CORE-X-D-02 §3/§4、A-AG-M-D-01（REQ-AG-012）
acceptance: 仅支持两条已确认方向且全部本地执行；转换结果随 Proposal 提供输入/输出格式及保真或损失说明；TXT→Markdown 不注入未在来源表达的 Markdown 语义；Markdown→TXT 不伪称无损或可逆；不支持的格式、来源读取失败或转换失败返回明确失败且不产生目标 LogicalState 或磁盘文件；HTML 互转、通用 DOCX 互转、批量/原地转换无入口，BDocx 仍仅遵循 REQ-DOC-001/002 的专用编辑链
open_issues: 文本编码、换行、空白、具体 Markdown 语法降级/序列化规则、转换错误形状、能力检测和测试语料归 DOC/ED/WS/DE DESIGN Scope；本 L1 不定义算法、工具或接口
-->

## §6 模块边界与约束（边界闭合）

- **职责边界**：DOC 只做格式转换（§2 D-J1–D-J6）；不编辑、不呈现、不落盘、不预览展示。
- **唯一转换通道**：docx 等二进制格式的解析/生成必经 DOC（ED 无二进制代码，BR-ED-DATA-002 对偶），
  DOC L2 以 CONSTRAINT 锁定。
- **双链分离**：原生 DOCX 只读预览链（PRV `DocxPreview`，零 LibreOffice）与 BDocx 编辑链（纯 Rust `native_docx`，零 Pandoc）完全分离，无功能黏连。
- **文件边界**：DOC 读写文档经 WS（X-FORBID-004 路径守护）；转换中间产物仅位于 `app_data_dir/doc-runtime/` 受控请求生命周期内，
  不进入 workspace 文件树或无界系统临时目录。
- **状态机边界**：docx 开/存为状态化核心链（X-SEQ-003），DOC G2 建机（SM-DOC-01）并登记总图。
- **L4 原料边界**：取材台账 §4.6 docx 子节（A-ED-M-T-04、R-ED-M-R-01 P1 主源、R-ED-M-R-23），
  原料不为权威。

## §7 G1 问题暴露清单

| 编号 | 分类 | 状态 | 处置 |
|---|---|---|---|
| DOC-01 | BOUNDARY_OPEN | 已闭合规划终结（`DOCX-NATIVE-ALIGNMENT-01`） | Pandoc/LibreOffice/FontPlan/Lua/`reference.docx` 在 Phase 2–5 全面退场，由纯 Rust 原生 OOXML 与入库 `packages/genoffice/` 承接 |
| DOC-02 | DESIGN_RISK | 已闭合收口 | `blockId` 确认为会话级生命周期（裁决 5 = 10a），打开时经 `block_backfill` 重建，编辑会内由 `data-docx-index` 支撑手术式修补，不再向 XML 写入持久化 custom ID（联动 A-ED-M-T-01 §11.2） |
| DOC-03 | BOUNDARY_OPEN | 已联合解除 | Excel 表格经 Rust calamine 直出（DOC/PRV），PPTX/DOCX 走前端原生只读预览（PRV），音视频由系统解码（PRV） |
| DOC-04 | NEEDS_HUMAN_DECISION | 已收敛实现，随能力扩展演进 | 样式子集告知与字体替代提示通过状态栏摘要与可展开面板呈现，四方能力矩阵实时对齐 |
| DOC-05 | ACCEPTANCE_MISSING | 部分关闭 | 定性验收已入 §5；量化指标（转换耗时：旧版目标首开 <12s/缓存 <2s、准确率 ≥90%）延 G5 标定复核 |
| DOC-06 | PLATFORM_DEFERRED | 已登记，暂不处理 | macOS 最低版本与 arm64/x86_64 发布矩阵见 DOC-PLAT-001；本轮不扩大为跨架构实现 |
| DOC-07 | DESIGN_RISK | 已识别，待 G2 | TXT↔Markdown 的编码/换行、语法降级、保真/损失表达、失败形状和语料验证须按 REQ-DOC-006 联合 AG/DE/ED/WS 设计；不得把现有 BDocx 或内部转换函数泛化为已支持格式矩阵。 |

> 术语：样式子集为 DOC 主责核心概念，在 DOC L2 注册 TERM。

## §8 后续动作

1. 待人类宣布 DOC G1 闭合后进入 DOC G2：转换管线规则 SSOT、样式子集执行契约、SM-DOC-01
   BDocx 开/存状态机（解除总图 planned 行）、与 ED/WS 的 X-INTER-001 转移点登记。
2. G2 经 REQ_MAP 把 REQ-DOC-001~006 映射为 RULE/CHAIN/CONSTRAINT/TERM。
3. PRV G1 时联合确认 DOC-03（预览转换服务归属）。

<!-- REQ
req_id: REQ-DOC-007
title: 标准 XLSX 工作簿往返
owner_module: DOC
status: active
summary: 按编辑目标解析和写回原包，保留未修改工作表、合并、样式及关系；支持的公式有可验证的结果来源。
source_doc: REQ-CORE-021，2026-11-23 人类裁决 D1–D3
acceptance: 三表样本仅改一格，Excel 重开无修复提示，266 个合并区域保留；未知公式缓存状态可区分。
-->

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版：DOC 文档转换模块级 L1；声明 REQ-DOC-001~005（docx 打开转换 / 保存转换往返 / 样式子集契约与用户明示 / 预览转换服务 / 本地转换运行时与离线边界），承接 REQ-CORE-001/004/009 与 APC §4.1；采纳旧版实证三模式分离（编辑链 Pandoc / 预览链 LibreOffice→PDF / 保存链 HTML→Pandoc→DOCX，R-ED-M-R-01 v2.0 原料）；代表性流程 D1–D3；G1 暴露清单 DOC-01~05 |
| 2026-07-04 | v1.1 | 术语统一清扫（承 2026-07-04 人类三轮裁决）：正文禁用别名替换——内联辅助→局部修改、自动补全→辅助续写、对话编辑→Diff Edit、Chat↔Build 接管→构建移交/回落、chat/chat-agent 回合→代理回合；文件名与变更记录历史行不改写 |
| 2026-07-21 | v1.2 | DOC-BUNDLED-RUNTIME-01：REQ-DOC-005 收紧为 Pandoc、LibreOffice 与默认字体均须由 Binder 包内受控资源提供；禁止 PATH、`/Applications` 或其他设备本地安装回退；包内资源校验失败必须显式失败。 |
| 2026-07-21 | v1.3 | DOC-LO-RELIABILITY-FONT-PLAN-01：登记 DOC-06 / DOC-PLAT-001 为暂缓平台债务；本轮修复范围聚焦无界面 LO 运行、稳定 headless、确定性包内字体回退和 Pandoc 样式能力可告知。 |
| 2026-07-21 | v1.4 | 审计修正：REQ-DOC-005 明确包内工具失效只禁用 DOC command、不得阻断 Binder 其余功能启动；运行时仍无系统工具/字体回退。 |
| 2026-07-21 | v1.5 | 审计修正：预览保真改为以 LO 语料实测为准的只读目标；REQ-DOC-003 明确当前三级结果、五档目标报告和 ED 样式闭环待实现；转换中间产物改由应用数据目录受控生命周期管理。 |
| 2026-07-27 | v1.6 | DOCX-COLOR-ROUNDTRIP-01：回写文本颜色的保存/重开保真、实际检测报告与 ED 状态栏告知闭合范围；保留其余样式子集与高级 OOXML 检测为未闭合项。 |
| 2026-07-28 | v1.7 | BDocx TableCellShading：REQ-DOC-002/003 纳入单元格纯色底纹的 OOXML `w:shd` 保存、重开恢复、实际检测与风险报告；渐变、主题与图案填充仍不在保证集。 |
| 2026-07-28 | v1.8 | BDOCX-IMAGE-INTERACTION-01：REQ-DOC-002/003 增加图片文档流顺序和删除结果的保存重开验收；明确 data-display、浮动/绝对定位不属于嵌入图片保证集。 |
| 2026-07-29 | v1.9 | BDOCX-IMAGE-AGENT-EDIT-01：REQ-DOC-002/003 增加 workspace 项目图片的受控物化、来源/hash 草稿恢复以及资源、alt、尺寸、位置和删除结果验收。 |
| 2026-08-13 | v2.0 | AG-1.0-R3-REQUIREMENTS-01：原生 DOCX 收敛为只读预览/分析；仅新建的 BDocx 编辑副本走 DOCX→HTML→DOCX 编辑转换，原文件不进入编辑链或被写回；HTML/BDocx 样式子集仍待人类确认。 |
| 2026-08-13 | v2.1 | R3 自检收紧：删除文字颜色等旧有“已闭合”样式承诺；样式操作须先获 R3 矩阵确认并专项验证，才可进入 OOXML 保存保证。 |
| 2026-08-14 | v2.2 | AG-1.0-R3-STYLE-REQUIREMENTS-01：R3 确认样式子集进入 DOC L1；字符基础样式 P0，颜色/突出显示、段落样式、字号与字体族 P1，字体族含 BDocx；真实验证是实现后的开放门槛。 |
| 2026-08-14 | v2.3 | AG-1.0-R4-CONVERSION-REQUIREMENTS-01：新增 REQ-DOC-006；仅 TXT→Markdown、Markdown→TXT 承接为本地目标副本转换，前者不推断语义、后者明示有损；HTML 与通用 DOCX 转换仍排除，BDocx 保持专用编辑副本链。 |
| 2026-11-06 | v2.4 | DOC-PRV-LO-REMOVAL-01：全面剥离包内 LibreOffice 依赖，原生预览转向前端原生渲染器（DOCX/PPTX）与 Rust calamine 表格直出，解除 BLOCK-REL-LO-001 阻断；声明旧版二进制格式（.doc/.ppt）不支持，导出 PDF 收敛至原生打印。 |
| 2026-11-07 | v2.5 | DOCX-NATIVE-ENGINE-01：BDocx 编辑链全面升级为纯 Rust 原生 OOXML 解析与手术式块级 Patch 引擎（native_docx），彻底剥离 Pandoc 子进程与 lua 过滤器依赖，未改动块与非正文部件 100% 字节级保留；更新 D-J1/D-J2/D-J5 职责与边界。 |
| 2026-11-09 | v2.6 | DOCX-NATIVE-ALIGNMENT-01（人类裁决）：统一双轨语义（原生 DOCX 只读预览 + `doc.create_draft(overwrite=false)` 即时创建/打开编辑草稿；BDocx 直接纯 Rust 编辑）；确立纯 Rust `md/txt↔docx` 导出与 `@xxx.docx` 提取、零 Pandoc/FontPlan/LibreOffice 外部二进制目标；消除四方能力矩阵撕裂与禁用别名残留；明确 `blockId` 会话级语义及 `app_data_dir/doc-runtime/` 边界。 |
| 2026-11-23 | PPTX G1 | 明确 DOC 的 PPTX 编辑链职责。 |
| 2026-11-23 | XLSX G1 | 同步标准 XLSX 编辑的产品边界与模块验收。 |
| 2026-11-26 | v2.7 | DOCX 2.0 彻底切轨（人类裁决）：更新 D-J1/D-J2、D1/D2 与 REQ-DOC-001/002 为 DOCX 2.0 零 HTML OOXML-Native 装载与原位外科写回（`src/docxEngine/` + `doc.save_ooxml_package` + `ooxml_validator`），彻底退役 BDocx HTML 中转与 S10 双轨，并明确保护工作区独立 `.html`/`.htm` 文件（`html_file`）业务分支不受影响。 |
