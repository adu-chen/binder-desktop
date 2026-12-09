---
文档编号：DOC-M-T-01
文档状态：A
负责模块：DOC
文档职责：DOC 文档转换模块级 L2 技术设计（规则 SSOT）——docx 转换管线（BDocx 编辑链纯 Rust 原生 OOXML 引擎 / 原生 `.docx` 预览链 PRV 前端原生 `DocxPreview` 与 calamine / 纯 Rust `md/txt↔docx` 导出与 `@xxx.docx` 提取，双链分离）、样式子集四方对齐与执行契约、会话级 blockId 兜底与外科手术 Patch 保持、纯 Rust 本地运行时边界；承接 REQ-DOC-001~005
上游约束：A-DOC-M-D-01_文档转换功能需求描述.md（REQ-DOC-001~005、DOC-01~05）、A-CORE-C-P-01_APC.md（§4.1、§6、§9）、A-ED-M-T-01_编辑器技术设计.md（BR-ED-DATA-002 分工锁定、§11.1/§11.2 样式子集与 blockId 会话生命周期）、A-WS-M-T-01_工作台技术设计.md（BR-WS-PERSIST-001 原子落盘、X-FORBID-004）、A-SYS-I-P-02_IPC协议.md（统一错误形状）、A-SYS-M-S-01_状态机总图.md（docx 开/存核心链、X-SEQ-003/X-INTER-001）、ADU.md（§3 格式）
直接承接：本文 RULE/CHAIN/CONSTRAINT/TERM 为 DOC 规则 SSOT，代码经 @GOV 映射；SM-DOC-01 在 A-DOC-M-S-01 定义并登记总图；样式子集契约与 A-SYS-I-P-04 / `bdocx-agent-capabilities.json` / `style_subset.rs` / `native_docx.rs` 四方对齐并被 ED/PRV/AG 消费
使用边界：本文是 DOC 规则 SSOT；不定义编辑模型内部（归 ED）、不定义预览呈现（归 PRV）、不做文件落盘（经 WS）；状态机内部归 A-DOC-M-S-01
变更要求：样式子集三级清单变更须同步 ED（编辑模型承载）与 PRV（预览补偿）复核；转换链分工变更须经架构评审；TERM 一经被 term_ref 引用其 en 不可更改
治理成熟度：draft
---

# Binder 文档转换技术设计（DOC · L2 技术设计）

## 0. Terminology Registry

<!-- TERM
term_id: TERM-DOC-001
chains: DOC-CONVERT
zh: 样式子集
en: StyleSubset
forbidden: 样式白名单, 格式子集, 样式范围, 支持样式表
-->
b-docx 进入编辑态（旧称「编辑模式」，2026-07-04 起「模式」一词专属 AG 面板）时编辑模型所承载的样式范围。
当前实现按三级结果执行（必需、部分、明确不处理）；目标报告模型扩展为五档（已实测保证、必需待扩展、尽力保留、
仅模板继承、明确不处理）。进入编辑即子集化且对用户可知（REQ-DOC-003）。

<!-- TERM
term_id: TERM-DOC-002
chains: DOC-CONVERT
zh: 编辑草稿
en: EditDraft
forbidden: 草稿副本, draft文件, 临时编辑文件, 编辑副本
-->
EditDraft 是 b-docx 的一种来源形态：原生 docx 进入编辑前创建的同目录副本（命名
`{stem}.draft.docx`，严格以后缀 `.endsWith(".draft.docx")` 判定）。**原生 docx**（`is_bdocx = false`）点击进入 `PRV` 原生只读流式分页预览（`DocxPreview`），经「创建编辑草稿 / 打开编辑草稿」（`doc.create_draft(overwrite=false)`）复制或定位既有 EditDraft 后进 `ED` DOCX 2.0 零 HTML 编辑态；EditDraft 点击直接进编辑。编辑作用于 EditDraft、原 docx 始终只读不被改动；落盘经 DOCX 2.0 统一 OOXML 引擎外科写回与 `doc.save_ooxml_package` 硬校验原子落盘（§2.1）。

<!-- TERM
term_id: TERM-DOC-003
chains: DOC-CONVERT, ED-EDIT
zh: b-docx
en: BDocx
forbidden: 模拟docx, HTML模拟docx, 可编辑docx, 项目docx, 生成docx, docx编辑稿
-->
<!-- TERM
term_id: TERM-DOC-004
chains: DOC-CONVERT
zh: 字体身份修复
en: FontIdentityFix
forbidden: 字体fallback修复, 字形回退修复, 字体替换修复
status: superseded
-->
LO 内置系统字体名与 OOXML 字体名映射修复（历史术语，随 2026-11-06 DOC-PRV-LO-REMOVAL-01 切除 LibreOffice 已退役）。

<!-- TERM
term_id: TERM-DOC-005
chains: DOC-CONVERT, ED-EDIT, DE-DIFF
zh: 单元格底纹
en: TableCellShading
forbidden: 单元格背景, 表格底色, 单元格填色, cell background
-->
BDocx 样式子集中由 `tableCell/tableHeader.backgroundColor` 与 DOCX `w:tcPr/w:shd` 双向承载的
单元格不透明纯色及主题底纹填充。支持显式 `#RRGGBB`、清除以及基于 `w:themeFill` + `w:themeFillTint/Shade`
的主题色计算映射；透明度、渐变和图案不属于该术语的支持子集。

<!-- TERM
term_id: TERM-DOC-006
chains: DOC-CONVERT, ED-EDIT
zh: b-pptx
en: BPptx
forbidden: 模拟pptx, 可编辑pptx, pptx编辑稿, ppt草稿
-->
BPptx 是 Binder 内可编辑的演示文稿文档（2026-11-27 人类裁决，与 `BDocx` 完全对称双轨）：原生 `.pptx` 在 `PRV` 保持只读预览不被就地改写；经新建或显式创建编辑草稿（`*.draft.pptx`）形成 `BPptx` 后进入 `ED` 编辑会话。`BPptx` 的 Diff Edit 统一遵循「预览即写入 `LogicalState` 并置脏，显式保存写入 `DiskState`」。

<!-- TERM
term_id: TERM-DOC-007
chains: DOC-CONVERT, ED-EDIT
zh: b-xlsx
en: BXlsx
forbidden: 模拟xlsx, 可编辑xlsx, xlsx编辑稿, excel草稿
-->
BXlsx 是 Binder 内可编辑的工作簿文档（2026-11-27 人类裁决，与 `BDocx` 完全对称双轨）：原生 `.xlsx` 在 `PRV` 保持只读预览不被就地改写；经新建或显式创建编辑草稿（`*.draft.xlsx`）形成 `BXlsx` 后进入 `ED` 编辑会话。`BXlsx` 的 Diff Edit 统一遵循「预览即写入 `LogicalState` 并置脏，显式保存写入 `DiskState`」。

b-docx 是 Binder 内可编辑的 docx 类文档，区别于原生 `.docx`。2026-11-26 起全面切换至 **DOCX 2.0 零 HTML 统一架构**：打开时由 DOC 校验 `is_bdocx` 并提供原包字节流与磁盘基线，前端统一 OOXML 引擎（`src/docxEngine/`）直接解析为 OOXML-Native ProseMirror JSON 模型供 ED 编辑；保存时由 `pmToDocxPatch.ts` 基于原包字节执行全对象外科手术式 OOXML 写回，经 `doc.save_ooxml_package` 通过 Rust `ooxml_validator` 硬门禁后经 WS 原子落盘。来源包括：原生 docx 经 `doc.create_draft(overwrite=false)` 生成或打开的 EditDraft（`*.draft.docx`）、文件树新建的 docx 文档、Agent 创建的 docx 文档。原生 `.docx`（`is_bdocx = false`）只走 PRV 原生只读预览路径，不进入 BDocx 编辑写回通道。**工作区独立 `.html`/`.htm` 文件（`editFormat = html_file`）属于独立业务分支，不受 BDocx 切除 HTML 路径影响。**

## §1 文档定位

```
REQ-CORE-004 → REQ-DOC-001~005（DOC L1）→ 本文 RULE/CHAIN/CONSTRAINT/TERM（SSOT）→ 代码(@GOV)
本文 ←分工对偶← A-ED-M-T-01（BR-ED-DATA-002：转换归 DOC、编辑归 ED）
本文 →驱动→ A-DOC-M-S-01（SM-DOC-01 docx 开/存机）→登记→ A-SYS-M-S-01 总图
本文样式子集契约 →供→ ED（编辑模型承载）/ PRV（预览补偿）消费
```

技术方案确立纯原生架构原则：**BDocx 编辑链由纯 Rust 原生 OOXML 引擎（`native_docx`）承载、原生 `.docx`/`.pptx` 预览链由前端仓内原生引擎（`DocxPreview`/`PptxPreview`）与 Rust calamine 承接、`md/txt ↔ docx` 导出与 `@xxx.docx` 引用提取由纯 Rust `doc` 引擎承接、编辑与预览双链完全分离**。彻底移除 Pandoc 二进制、LibreOffice、`FontPlan`、`reference.docx` 与 `preserve-styles.lua` 等外部工具与历史中转资产；运行时不得探测或调用设备外部工具。

## §2 转换管线架构（双链分离 · 零外部二进制）

```
打开编辑   b-docx ──DOC is_bdocx+基线读包 ──→ src/docxEngine/(parseDocx + docxModelToPmJson) ──→ ProseMirror OOXML-Native 模型 ──→ ED 装载（零 HTML）
保存往返   ED ProseMirror JSON + baseBytes ──src/docxEngine/pmToDocxPatch ──→ docx 字节包 ──doc.save_ooxml_package(ooxml_validator + WS 原子落盘)──→ BDocx
只读预览   原生 .docx/.pptx ──PRV 前端统一原生引擎──→ PRV 呈现（零 LibreOffice）
           xlsx/xls         ──Rust calamine──→ TablePreview 呈现
文本导出   md/markdown/txt/html ↔ docx ──纯Rust doc 导出引擎──→ 工作区目标文件（零 Pandoc；与编辑链隔离）
引用读取   @xxx.docx        ──DOC 原生 OOXML 文本提取──→ REF/AG data-only 上下文
独立HTML   workspace *.html/*.htm ──独立 html_file 业务分支（ws.read_doc / ws.save_doc）──→ 不受 BDocx 切轨影响
           旧版 .doc/.ppt   ──声明不支持──→ 引导「本地打开」/ 外部转换
```

- 编辑链与预览链**完全分离**：无共享中间态、无功能黏连；预览链失败不影响编辑链，反之亦然。
- 转换全程在 Binder 进程内**本地纯 Rust 执行**，离线可用，无外部进程依赖，内容不上行（REQ-DOC-005）。
- 禁止调用 `PATH`、`/Applications`、系统 Python/Pandoc/LibreOffice 或用户本机字体替代引擎。
- 文件读写经 WS（X-FORBID-004）；所有运行时中间产物（媒体解包缓存、样式报告调试/快照、快照目录）严格收纳于 `app_data_dir/doc-runtime/<request-or-session-id>/` 并受生命周期清理，不再落于散落的系统临时目录（如 `/tmp/binder_*`）或 workspace 文件树。

### §2.1 编辑链处理逻辑（纯 Rust 原生 OOXML 往返）

**编辑模型为 HTML**（非 markdown）：编辑器 TipTap/ProseMirror 是 HTML 模型，HTML 载体配合样式/扩展属性
承载 OOXML 样式子集、表格与结构节点。

- **打开（b-docx → 可编辑 HTML，`doc.open_for_edit`）**：
  先校验目标确为 `is_bdocx`（拒绝未经 `create_draft` 的原生 `.docx`）；随后经 `doc::native_docx::docx_to_edit_html` 原生解析 OOXML（零 Pandoc/Lua/外部子进程）：
  - 纯 Rust 直接解析 `word/document.xml`、`word/styles.xml`、`word/theme/theme1.xml`、`word/settings.xml`、`word/header*.xml`、`word/footer*.xml` 等包内部件；
  - 提取顶层内容块，经 `block_backfill` 注入会话级 `data-block-id` 并赋予 `data-docx-index`（记录 OOXML 顶层块原始索引）；
  - 映射 TipTap 扩展支持的标准 HTML 与自定义 OOXML 扩展节点：标题/段落（对齐、行距、段间距、首行与左右缩进、底边框）、字色/字号/字体（含缺字与替代提示）、粗斜下删/上下标/代码/链接、高亮 `<mark data-color>` 与字符底纹、表格合并及列宽（`tblGrid`/`tcW ↔ colwidth`）与单元格纯色/主题底纹、边框底纹框（Callout：4 边 `<w:pBdr> + <w:shd> + <w:ind>`）、`<w:sdt>` 封面与目录结构、`<m:oMath>` 公式节点（OMML ↔ LaTeX）、页面设置元数据（`pgSz`/`pgMar`/`cols`/`background`/简单页眉页脚/水印）；
  - 对未纳入可编辑写回范围的复杂 OOXML 节点（`w:ins`、`w:del`、`w:commentReference`/`commentRange*`、`w:footnoteReference`/`w:endnoteReference`、`w:txbxContent`/`v:textbox`、非图片 `<w:drawing>`/`<w:pict>`/`<mc:AlternateContent>`）注入 `data-docx-protected` 只读锁定标记，保留原 XML 并在编辑器锁定不可破坏；
  - 解包图片至 `app_data_dir/doc-runtime/edit-media/` 隔离目录，保留稳定 `data-binder-media-src`（区分独立块级 `<w:p><w:r><w:drawing>` 与行内 `<w:r><w:drawing>`）并在前端投影为 `asset://` 地址；
  - 回 baseline（docx 字节内容哈希）与完整 `style_report`（含五档命中、字体替代与只读保护计数）；HTML 超 **15MB** 拒绝（编辑态上限，防崩溃）。
- **保存（HTML → docx，`doc.save_from_edit`）**：
  强制校验 `is_bdocx` 与加载基线，随后经 `doc::native_docx::patch_docx_with_html` 执行手术式块级 Patch 保存（零外部 Pandoc 进程、零历史 `BINDER_IMAGE_LAYOUT_` 文本标记走私）：
  - **手术式块级 Patch**：未修改的顶层块（通过 `data-docx-index`、保护块标识与哈希对齐）直接 100% 字节级复用 `base_docx` 中的原始 OOXML 字节切片；受保护节点与未改动部件完整保留；
  - 对修改/新增块写回对应原生 OOXML：包括四边 Callout `<w:pBdr>+<w:shd>+<w:ind>`、`<w:sdt>` 封面（含 `<w:sectPr><w:titlePg/></w:sectPr>`）与目录（`TOC \o "1-3" \h \z \u` + `TOC1..9`）、双向 `<m:oMath>`、`w:pgSz/w:pgMar/w:cols/w:background` 及简单 `header*.xml`/`footer*.xml`/水印、`tblGrid`/`tcW` 表格列宽、原生 `<w:p><w:r><w:drawing>` 与 `<w:r><w:drawing>` 图片布局；
  - 修改公式时，仅将受支持的 LaTeX 结构转换为 OMML。同段未改动的原公式优先复用源 XML。无法安全定位的相同公式、只读源结构和无法编码的公式输入通过保存错误显式拒绝；
  - 图片资源保存前校验本地文件存在性、顺序、数量、SHA-256 与 `wp:extent`；
  - 保存后交 WS 保存机执行 baseline guard + `save_atomic` 原子落盘；磁盘内容偏离基线且未 `override=true` 时返回 `WS_SAVE_CONFLICT`，原 docx 不变。
- **持久会话恢复（`doc.restore_edit_media`）**：`ed_session_snapshots` 持久镜像保存规范 HTML 与加载
  baseline；重启后后端重新授权该 baseline 的 `app_data_dir/doc-runtime/` 媒体目录。缓存缺失时，仅当磁盘 DOCX 仍等于该 baseline
  才可重新抽取图片；磁盘已变化时不得用新文档媒体替换旧草稿媒体，后续保存仍受原 baseline 冲突保护。
  代理/工具栏插入的项目图片另保留 workspace 相对来源与 SHA-256；缓存缺失时须重新确认来源仍在当前
  workspace、格式/magic 合法且哈希未变，再复制到同一 baseline 媒体目录。来源缺失或哈希变化必须
  明确失败，不得使用相似文件替代。
- **样式子集 ↔ 编辑器扩展**：HTML 的样式需编辑器对应 TipTap 扩展解析为编辑模型节点/标记（映射见 §4.1 表）。
- **运行时纯化**：BDocx 编辑链、空白创建、`prv.export`（`md/txt ↔ docx`）与 `@xxx.docx` 提取全面由纯 Rust `native_docx` 独立承载，零 Pandoc、`FontPlan`、LibreOffice、`preserve-styles.lua` 与 `reference.docx` 依赖。

### §2.1.1 原生引擎实现组织（DOC-NATIVE-MODULARIZATION-01）

`src-tauri/src/doc/native_docx.rs` 保留公开入口与 `PageSetupMeta`，内部实现迁入 `native_docx/`：

| 职责 | 实现 |
|---|---|
| XML 切片、转义、单位与颜色转换 | `xml.rs`、`units.rs` |
| 主题、样式、编号、正文切片 | `styles.rs`、`body.rs` |
| OMML/LaTeX、封面与目录 | `math.rs`、`sdt.rs` |
| 字符/段落/表格解码与打开编排 | `read_runs.rs`、`read_paragraphs.rs`、`read_tables.rs`、`read.rs` |
| 编辑 HTML 规范化、段落与表格生成 | `html.rs`、`write_blocks.rs` |
| 页面、页眉页脚、关系与媒体登记 | `sections.rs`、`package.rs` |
| 空白模板、归档读写、保存编排、图片校验 | `blank.rs`、`archive.rs`、`patch.rs`、`images.rs` |
| Markdown/文本投影、行为回归 | `markdown.rs`、`tests.rs` |

归档层只读取受限 ZIP 条目和序列化部件更新；保存编排持有块复用、页面更新与结果校验。
实现拆分不新增转换通道，不改变公开调用路径、序列化结构、业务规则、样式能力分级或保存协议；
测试从原内联模块迁移，原断言保留。内部共享符号限定 `pub(super)`，调用方不直接访问子模块。

### §2.2 原生 docx / b-docx 双轨路由与生命周期

按 TERM-DOC-003 BDocx 严格区分两条入口：原生 `.docx`（`is_bdocx = false`）只走 PRV 原生只读预览与即时创建/打开草稿入口；`b-docx`（`is_bdocx = true`）才能直接进入 ED 编辑链。

```
原生 docx（foo.docx, is_bdocx=false）
  点击 → PRV 原生只读预览（DocxPreview，零 LO/Pandoc）
    └「创建编辑草稿 / 打开编辑草稿」→ doc.create_draft(overwrite=false)
        → 创建或直接打开同目录 foo.draft.docx（EditDraft / b-docx）
        → doc.open_for_edit → ED HTML 编辑（pure Rust native_docx）
        → ⌘S → doc.save_from_edit → docx 落盘（原 foo.docx 始终不变）

b-docx（*.draft.docx 或 .binder/bdocx_manifest.json 登记项, is_bdocx=true）
  点击 → 直接进 doc.open_for_edit → ED HTML 编辑 → doc.save_from_edit → docx 落盘
```

- **原生 docx 不直接编辑**：保护原始文档，b-docx 是唯一可进入 `doc.open_for_edit` / `doc.save_from_edit` 的 docx 类文档；`route_save_from_edit` 保存端强制复核 `is_bdocx`。
- `doc.create_draft(sourcePath, overwrite?)`：原生 docx → `{stem}.draft.docx`（EditDraft / b-docx）同目录副本（守界 X-FORBID-004）。默认 `overwrite = false`：若 `{stem}.draft.docx` 已存在，直接返回该已有草稿路径供前端打开，**禁止静默覆盖用户既有草稿**；仅当用户显式确认 `overwrite = true` 时才从源文档重建；同时拒绝将既有 `*.draft.docx` 或 `is_bdocx = true` 文件再次作为来源产生套娃草稿。
- 文件树新建与 Agent 创建的 `.docx` 文档直接落入 `b-docx` 分类并登记于 `.binder/bdocx_manifest.json`。
- b-docx 身份识别与重命名守恒：`*.draft.docx` 严格以 `.endsWith(".draft.docx")`（大小写按路径规范处理，禁止子串 `.includes(".draft.")` 误判）识别；其余 Binder 新建 `.docx` 由 `.binder/bdocx_manifest.json` 登记，`ws.list_docs` 投影 `is_bdocx`。执行 `update_bdocx_for_rename` 时，只有旧路径原在清单内（`had_old == true`）且新路径仍以 `.docx` 结尾才迁移登记，防止将原生 `.docx` 或非 docx 文件误升格为 BDocx。
- AgentEdit / REF / DE 读取 BDocx 时消费 DOC HTML 编辑模型快照（`AgentEditableSnapshot`），`reference` `@xxx.docx` 提取则通过 DOC 纯 Rust OOXML 文本提取通道读取，均禁止经 WS `fs::read_to_string` 把 `.docx` ZIP 字节当 UTF-8 处理。
- 既有 BDocx 的 diff 接受不得走后台 raw apply：只有当前编辑器 HTML 草稿成功应用后，accepted 才确认裁决；真正写回 `.docx` 仍由用户保存触发 `doc.save_from_edit` 经 `native_docx` 完成并由 WS 原子落盘。BR-PRV-DATA-001 约束预览视图。普通 PPTX 的编辑需求见 ED-M-D-02，标准 XLSX 的新建与副本编辑见 SYS-I-P-05。

### §2.3 运行时纯化与临时目录边界（LO / Pandoc / FontPlan 历史专项终结）

原 `BLOCK-REL-LO-001` 与 `DOC-LO-RELIABILITY-FONT-PLAN-01` 所关注的 LibreOffice headless 启动、`FontPlan` / `SystemFontList` 字体补丁及 Pandoc 受控分发问题，已随 2026-11-06 切除 LibreOffice（`DOC-PRV-LO-REMOVAL-01`）及 `DOCX-NATIVE-ALIGNMENT-01` 彻底切割 Pandoc / `FontPlan` / `tool_runtime` 而**永久终结**：

1. **零外部进程与零历史包内工具清单**：应用启动与 DOC 转换不再校验、分发或启动 LibreOffice、`soffice`、Pandoc、`FontPlan`、Lua 过滤器或 `reference.docx`；无工具级联阻断（`tool_runtime.rs`、`pandoc_runtime.rs`、`font_trace.rs`、`preserve-styles.lua`、`reference.docx` 与历史 `docx_image_layout.rs` 随 Phase 2–5 退场）。
2. **受控运行时临时目录**：所有编辑解包媒体目录、样式报告缓存及诊断快照统一收口至 `app_data_dir/doc-runtime/<scope>/`，按打开/保存/关闭及启动清理生命周期受控回收；禁止使用无界系统临时目录（如 `std::env::temp_dir()/binder_*`）或污染 workspace 文件树。
3. **字体可用性与缺字诊断**：预览端 `DocxPreview` 与编辑端 `native_docx` 在缺少来源声明字体时，通过结构化 `fontSubstitutions` / `style_report` 向用户明示替换情况，不采用未披露的静默误导，也不构建动态宿主字体扫描替换库。

## §3 转换通道与生命周期（DOC-CONVERT）

<!-- CHAIN
chain_id: DOC-CONVERT
主责模块: DOC
status: active
risk_tier: P1
integration_test: src-tauri/src/doc/routes.rs::save_from_edit_blocks_native_docx_and_roundtrips_bdocx_page_setup
-->

<!-- RULE
rule_id: BR-DOC-DATA-001
主链路: DOC-CONVERT
域: DATA
-->
docx 等二进制文档格式的编辑解析/生成、`md/txt ↔ docx` 导出与 `@xxx.docx` 提取必经 DOC 纯 Rust 原生 OOXML 管线（`native_docx`），原生 `.docx` 只读预览由 PRV 前端原生 `DocxPreview` 承载，其他模块不得内置未经管辖的二进制格式处理路径或绕过通道（与 `BR-ED-DATA-002` 对偶；`X-SEQ-004`）；BDocx 编辑链与原生 `.docx` 预览链完全分离，不得共享可写中间态或互相依赖；转换与预览全程本地执行，零 Pandoc / `FontPlan` / LibreOffice / Lua / `reference.docx` 外部子进程或模板依赖，文档内容不得因转换经网络上行，临时产物严格收敛于 `app_data_dir/doc-runtime/`；旧版二进制格式（`.doc`/`.ppt`）声明不支持。

<!-- RULE
rule_id: BR-DOC-STATE-001
主链路: DOC-CONVERT
域: STATE
-->
转换生命周期必须满足：打开转换失败回统一错误形状且不建立编辑会话（对接 SM-ED-01 的
parseFail/loadFail）；保存转换失败或落盘失败时原 docx 文件保持不变（原子性经 WS
BR-WS-PERSIST-001 保障），无半成品落盘；转换中断不残留破坏性中间产物；失败可重试。
状态转移归 SM-DOC-01（A-DOC-M-S-01）。

## §4 样式子集能力模型与四方对齐（DOC-CONVERT）

承 A-ED-M-T-01 §11.1 选型记录（旧版 R-ED-M-R-23 实证复现率），本文与 `native_docx.rs`、`style_subset.rs`、`bdocx-agent-capabilities.json`、`A-SYS-I-P-04` 四方严格对齐：

| 级别 | 清单（Wave 1 实证收口后四方对齐实况） | 对用户的承诺 | 当前证据与落地要求 |
|---|---|---|---|
| 已实测保证 | 标题、粗体、文本颜色、单元格纯色/主题底纹、嵌入图片（含独立段落 `w:jc` 与内联）、段落对齐、斜体/下划线/删除线/高亮底纹/上下标/代码/链接、有序/无序列表、基础表格/合并单元格/表格列宽（`tblGrid`/`tcW`）、边框底纹框（Callout）、`<w:sdt>` 封面与目录、OMML `<m:oMath>`、页面设置 OOXML（`pgSz/pgMar/cols/background/header/footer/watermark`） | 纯 Rust `native_docx` 双向往返 + `ooxml_validator`（ZIP/Content_Types/关系闭环/XML 良构/`xsd:sequence`）校验通过；纯文本修改走 `text_patch` 段内无损补丁，未改块与未改媒体零解压直拼 | `native_docx` + `style_subset.rs` + `bdocx-agent-capabilities.json` + 本文已四方同步为 `verified`，具全特性与 `docx-native-verify/` 真实语料自动化往返回归（2026-11-24 `DOCX-UPGRADE-W1-FIDELITY-01`） |
| 必需待扩展 | （当前为空；后续新增必需特性在完成真实语料 + `ooxml_validator` 闭环前均先落本档） | 禁止跳过实测提前把未闭环特性标为 `verified` | 每项升档均须具真实语料读写、OOXML 校验与重开断言 |
| 尽力保留 | 字体族、字号、同名 custom-style | 内容及可承载的样式尽力保留；缺字与字号度量差异通过 `fontSubstitutions` / `style_report` 对用户明示 | 纯 Rust `native_docx` 直接读写 `w:rFonts`/`w:sz`/`w:pStyle`（零 Pandoc/Lua/`reference.docx`）；未证实跨平台字体完全一致前不宣称无损 |
| 模板默认（新增/新建无基线场景） | 无 `base_docx` 基线时由纯 Rust 生成的默认 `pgSz/pgMar/styles` | 新建 BDocx 与导出 DOCX 使用纯 Rust 合规默认模板；已有 DOCX 编辑优先继承原文档 `sectPr` 并由页面设置对话框显式修改 | 不再使用 `reference.docx` 或假借「仅模板继承」掩盖既有页面属性读取缺失 |
| 只读保护 / 明确不处理 | 修订（`w:ins`/`w:del`）、批注（`w:commentReference`）、脚注/尾注、**外来** Arbitrary `<w:txbxContent>` / `<v:textbox>`、SmartArt、非图片 `<w:drawing>`/`<mc:AlternateContent>`、VBA 宏、复杂样式继承链、外来浮动对象定位 | 打开时注入 `data-docx-protected` 在编辑器只读锁定，保存时原样字节/节点保留不被误删；复杂对象通过 PRV 只读查看 | `doc.open_for_edit` / `doc.get_style_report` 必须列出命中保护/风险项；禁止静默丢弃或误拆原生文本框/修订 |

五档报告已由 `doc.open_for_edit` 同次结果和 `doc.get_style_report` 提供：报告按实际 HTML 命中的特性分类，
并携带 DOCX 文本颜色、TableCellShading、字体替代（`fontSubstitutions`）、受保护复杂 OOXML 块统计以及图片实例/嵌入资源/尺寸恢复计数；ED 在状态栏显示报告摘要与可展开提示。不能匹配的来源特性不得被报告为保真。

<!-- RULE
rule_id: BR-DOC-DATA-002
主链路: DOC-CONVERT
域: DATA
-->
docx 进入编辑态必须按真实四方对齐的 StyleSubset 执行与告知：已实测项维持 Word/WPS 真实 OOXML 回归；未通过真实往返测试的特性不得在清单或报告中提前标为 `verified`；尽力保留项及字体替代必须对用户可知；受保护 OOXML 以磁盘态来源为准。可唯一定位的 VML 文本框（包括 Binder 新建的浮动文本框）与修订或批注段落允许修改普通 `w:t`；可唯一定位的单文字节点行内插入和删除修订允许按同一加载基线、段落和修订 ID 逐条接受或拒绝。未处理的修订、批注边界和对象结构必须保留。无法安全定位的内容、脚注、复杂文本框、SmartArt、非图片 DrawingML 仅保留并限制编辑，不得静默改写。TableCellShading 包含显式 `#RRGGBB` 与 `w:themeFill` 主题色计算映射（透明度/渐变/图案计入未恢复）。嵌入图片支持受控相对资源、alt、显式尺寸、文档流顺序/删除及独立块级 `<w:p><w:r><w:drawing>` 与行内 `<w:r><w:drawing>` 区分；退役基于隐藏文本标记的 `BINDER_IMAGE_LAYOUT_` 走私机制；workspace 项目图片以相对路径、格式/magic 和 SHA-256 校验物化，源文件只读不改；浮动或绝对定位不属于保证集。

旧版单节页面配置先迁移到有效分节配置，仅映射发生变化的字段；无法定位目标节的旧配置拒绝写入。没有旧页面设置的快照可沿用同基线磁盘文件的分节设置。保存先核对来源分节边界的唯一性和顺序，正文、目录和页对象基于同一份有效配置准备部件后统一封包。旋转自定义纸张保留原始尺寸，页边距等变更局部修改对应节属性，保留未涉及的列宽和 XML。已有页眉页脚只按安全目标局部更新，保留未涉及的页码字段、格式及继承关系；只回收已失去引用的 Binder 生成页对象部件。Binder 自动目录的制表位随所属节正文宽度单独更新，保留条目缓存和导入目录的自定义制表位。

### §4.1 样式子集 ↔ 编辑器扩展映射（前端 ED 承载，实现 SSOT）

编辑链产出的 HTML 样式与结构节点须由编辑器（TipTap，ED 前端）对应扩展解析，否则将降级为纯标记或丢失：

| 子集级别 | 样式 / 结构项 | TipTap 扩展 / 实现映射 |
|---|---|---|
| 基础结构 | 标题/段落/列表/粗斜 | StarterKit |
| 基础样式 | 段落对齐 / 下划线 / 删除线 / 代码 / 链接 | `TextAlign` / `Underline` / `Strike` / `Code` / `Link` |
| 表格与列宽 | 基础表格 / 行列 / 合并与跨行 / 单元格底纹 / 列宽 | `Table` / `TableRow` / `TableHeader` / `TableCell` / `TableCellShading`（含 `tblGrid`/`tcW ↔ colwidth`） |
| 图文媒体 | 独立块级图片与行内图片（含 `data-binder-media-src` / 相对路径） | `ResizableImage`（原生 `<w:p><w:r><w:drawing>` 与 `<w:r><w:drawing>` 区分） |
| 富文本扩展 | 文本颜色 / 字体 / 字号 / 高亮底纹 / 上下标 / 行距缩进 | `TextStyle` + `Color` + `FontFamily` + `FontSize` + `Highlight` + `Subscript` + `Superscript` + 段落排版属性 |
| 原生 OOXML 结构（Phase 2–5） | 边框底纹框（Callout）/ 封面页（`<w:sdt>`）/ 生成目录（`<w:sdt>` + `TOC1..9`）/ 数学公式（`<m:oMath>`）/ 受保护块只读锁 | `CalloutBlock` / `TocBlock` / `MathNode` / `ProtectedDocxBlock`（配合页面设置 `pgSz/pgMar/cols/background/header/footer/watermark` 模型） |

> 顺序约束：`TextStyle` 须先于依赖它的 `Color`/`FontFamily`/`FontSize`；StarterKit 禁其 v3 自带
> `link`/`underline` 避重复。扩展集变更须与本表及 `bdocx-agent-capabilities.json` 同步（ED 承载范围 ↔ DOC 子集契约一致）。

## §5 blockId 跨会话持久化与手术式 Patch（DOC-CONVERT · 2026-11-27 升级）

2026-11-27（`DOCX2-BLOCK-ID-HEADLESS-LOGICALSTATE-01`）取代旧 Pandoc 期“会话级工作锚（重开必换锚）”限制：
- **段落与标题（`<w:p>`）**：使用 ECMA-376 / MS-DOCX 原生属性 `w14:paraId`（8 位大写 Hex，映射为 `b_p_<HEX8>`）落盘持久化，写回时自动补齐 `xmlns:w14`，Word/WPS 原生兼容且零视觉副作用。
- **非段落顶级块（表格/SDT/图表/形状/文本框/封面/目录/受保护对象）**：在 ZIP 内维护轻量级 `customXml/binder-anchors.xml`（同步注册 `[Content_Types].xml` 与 `word/_rels/document.xml.rels` 并经 `ooxml_validator` 校验），重开时按 `docxIndex + kind` 优先、`kind + fingerprint` 回退匹配，表格单元格派生自稳定 `tableBlockId`，确保关闭重开与插删段落后 100% 稳定继承。
在打开阶段，`docx_to_edit_html` / `block_backfill` 为缺少或重复 `data-block-id` 的块级元素确定性分配会话级 `blockId` 与 `data-docx-index`；
在保存阶段，纯 Rust `native_docx` 借助会话内 `data-docx-index` 与块摘要完成未修改块的 100% 字节级 OOXML 手术式复用，不向 `.docx` XML 写入专有持久化自定义 ID；重新打开文档时通过 `block_backfill` 按确定性块序重建会话 `blockId` 供当次会话内 ED/DE/REF 使用。

<!-- RULE
rule_id: BR-DOC-DATA-003
主链路: DOC-CONVERT
域: DATA
-->
docx→编辑模型转换必须为缺失 data-block-id 的块级元素注入 blockId 兜底（生成规则与 ED blockId
机制一致，A-ED-M-T-01 §11.1），保障上层锚定不因转换缺锚；编辑模型→docx 转换尽力保留
data-block-id；往返保留度不达标时必须显式采用"重建锚"降级契约并回写本文与 A-ED-M-T-01，
不得静默让锚漂移。

实现约定（2026-07-09 修复）：`docx_to_html` 的返回值必须是已完成 blockId canonical 化的 HTML；
`p/h1-h6/blockquote/li/pre/div/table` 等块级元素缺失 `data-block-id` 时注入新 id，已有唯一 id
保持，重复 id 重新分配。AG/DE/ED 不再对 b-docx 的磁盘转换结果另行补锚，避免同一文档在不同入口
出现不同锚模型。

## §6 跨模块约束（CONSTRAINT）

<!-- CONSTRAINT
constraint_id: X-SEQ-004
摘要: docx 等二进制文档格式的解析/生成必须经 DOC 转换管线，任何模块不得内置二进制文档转换库或另立转换路径
涉及模块: DOC, ED, WS, PRV, CBT, AG
链路影响: DOC-CONVERT, ED-EDIT
-->

**复用既有约束**：X-FORBID-004（文件路径限界）、X-SHARED-001（跨模块结构经 SYS）、
X-SEQ-003（SM-DOC-01 先建机）、X-INTER-001（DOC↔ED、DOC↔WS 转移点登记总图）。

## §7 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-DOC-001
target_type: CHAIN
target_id: DOC-CONVERT
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-001
target_type: RULE
target_id: BR-DOC-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-002
target_type: RULE
target_id: BR-DOC-STATE-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-002
target_type: RULE
target_id: BR-DOC-DATA-003
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-003
target_type: RULE
target_id: BR-DOC-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-004
target_type: RULE
target_id: BR-DOC-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-005
target_type: RULE
target_id: BR-DOC-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-DOC-005
target_type: CONSTRAINT
target_id: X-SEQ-004
status: mapped
-->

## §8 测试与验收

- **唯一通道与双链分离**（BR-DOC-DATA-001 / X-SEQ-004）：除 DOC（及 PRV 前端原生只读渲染器）外无二进制文档处理代码（静态可查）；
  预览链失败不影响编辑链；断网时 BDocx 开/存、原生预览与纯 Rust `md/txt ↔ docx` 导出可用；无文档内容网络上行。
- **必需子集与四方对齐往返保真**（BR-DOC-DATA-002，REQ-DOC-003 验收）：使用真实 Word / WPS 生成的多样本 OOXML 语料验证 `native_docx` 解码→编辑→外科手术写回→重开断言，覆盖字符样式、高亮底纹、段落排版、列表、表格结构/合并/底纹/列宽（`tblGrid`/`tcW`）、Callout 边框底纹框、`<w:sdt>` 封面与目录、OMML `<m:oMath>`、页面设置 OOXML（`pgSz/pgMar/cols/background/header/footer/watermark`）、独立与行内 `<w:drawing>` 图片及复杂受保护 OOXML 只读完整保留；每项实测闭环前不得标为 `verified`。
- **零外部进程与无头测试纯化**（BR-DOC-DATA-001）：干净 worktree 构建与全量 `cargo test`/`npm test` 不依赖任何包外或包内 Pandoc / LibreOffice / `FontPlan` 二进制；临时目录仅落于受控 `app_data_dir/doc-runtime/` 且关闭后清理。
- **转换原子性**（BR-DOC-STATE-001 / SM-DOC-01）：注入打开/保存转换失败或 `is_bdocx = false` 拒写时，会话不建立/原文件字节级不变、
  无半成品、可重试；`doc.create_draft(overwrite=false)` 已有草稿不静默覆盖。
- **会话级 blockId 兜底**（BR-DOC-DATA-003）：`docx_to_edit_html` / `block_backfill` 保证返回 HTML 的全部顶层块具备唯一 `data-block-id` 与 `data-docx-index`；重开按确定性序位重建会话 `blockId`。
- 量化 NFR（首开 <12s / 缓存后 <2s / 准确率 ≥90%，旧版目标）延 G5 标定复核（DOC-05）。

## §9 技术债务与盲区（诚实声明）

- **外部转换器供应链彻底退场**（DOC-01）：Pandoc、`FontPlan`、LibreOffice、`reference.docx` 与 `preserve-styles.lua` 按 `DOCX-NATIVE-ALIGNMENT-01` 在 Phase 2–5 彻底退出代码与安装包资源清单，历史基线仅留存于 `archive/lo-pandoc-legacy` git tag；构建再复现不依赖外部二进制。
- **macOS 平台矩阵**（DOC-PLAT-001）：最低 macOS 版本、arm64/x86_64 双架构构建、CSP 离线资源及签名/公证验证随发布工程收口；不得以调用设备外部工具规避。
- **复杂 OOXML 对象的渐进覆盖与只读保护**：修订、批注、脚注/尾注、SmartArt、**外来** Arbitrary 文本框及外来浮动布局采取只读保护 + 字节无损旁路策略；Binder 自己新建的浮动文本框例外，按受保护文本布局生成 VML `<w:textbox>` 并允许编辑框内普通 `w:t`。
- **Excel/PPT/音视频预览归属**（DOC-03，已联合解除）：Excel 表格由 Rust calamine 解析直出，PPTX/DOCX 由 PRV 前端原生引擎只读呈现，音视频由系统解码；与 DOC 编辑链完全解耦。
- **样式子集与字体替代告知交互形态**（DOC-04）：已在 ED 状态栏显示摘要，后续可演进更细粒度检查抽屉。
- **运行时临时缓存生命周期治理**：`app_data_dir/doc-runtime/` 媒体/报告/快照目录需随会话关闭与启动过期清理完成自动回收（Phase 2–5 落位，淘汰 `/tmp` 无界目录）。

## §10 后续动作

1. 落地后随 `npm run governance:generate` 注册：DOC-CONVERT 链路、BR-DOC-DATA-001/002/003、
   BR-DOC-STATE-001 规则、X-SEQ-004 约束、TERM-DOC-001~003、REQ_MAP 进 ADUS。
2. 续 A-DOC-M-S-01（SM-DOC-01 docx 开/存机），登记总图（docx 行 planned→active）与
   X-INTER-001 转移点（DOC↔ED 装载、DOC↔WS 落盘）。
3. 待人类宣布 DOC G2 闭合；PRV G1 时联合解除 DOC-03。


## 页面布局替换合同（DOC-PAGE-LAYOUT-REPLACEMENT-01）

2026-11-10 人类确认的 G2/G3 替换设计；承接既有 DOC-CONVERT / ED-EDIT / PRV-VIEW 与 BR-DOC-DATA-002/003、BR-ED-DATA-003、BR-PRV-DATA-002。

- 页面语义使用 schemaVersion=1 的分节元数据，按正文来源边界保存纸张、边距、分栏、节起始、页码与 default/first/even 页眉页脚引用。缺失引用继承，引用空部件表示明确为空。文档级底色与各节页面设置分别承载。
- 文档快照中的旧扁平 pageSetup 只能作迁移输入和当前节 UI 投影；版本化语义与内容随同一 sessionVersion 持久化。旧快照升级必须校验加载基线；多节有歧义时保留旧内容并报恢复冲突，不自动套用全部节。未知版本失败关闭。
- 原生 DOCX 解析与当前 BDocx 编辑内容经两个适配器生成共同布局输入，不改变原生只读/BDocx 编辑身份。
- 共享规划器消费未缩放的视觉片段、段落分页/保持约束及分节容量，输出页面切片、页码、来源映射和页尾留白。ED 保留单编辑器与真实可见 DOM 测量，布局装饰不写正文/磁盘/撤销记录。
- PRV 与 ED 不再各自决定分页；逐页选择首页/偶数页/默认页眉页脚；其高度纳入正文容量。封面必须具有显式页面边界，不能以卡片高度撑页。缩放只改变显示坐标，不改变文档语义。
- 任务状态：WaitingResources → Measuring → Planning → Stable；必要复测 Planning → Measuring；异常 → Failed；新版本取消旧任务进入 WaitingResources。单任务 Cancelled 为终态。旧任务不得提交；不能失败后回退旧分页；复测有界且不读取自身分页装饰造成反馈。
- 页框、正文框、正文片段与来源映射为派生结果，不成为第四份正文真值。字体/图片资源变化使测量版本失效。
- 替换顺序：P1 静态合同与范围；P2 分节语义/IPC/会话迁移；P3 共享布局及 PRV 接管；P4 ED 接管；P5 删除旧分支/CSS/监听及完整验证。旧结果只在测试对照，不设生产 fallback。
- 验收：固定字体的 50/100/150% 行末字符、页数与断点一致；封面/显式分页/分节/首页与奇偶页/页码重启；编辑、会话恢复与保存重开；跨页输入、选区、撤销、IME、表格与 Diff 锚定不退化。自动化与 WKWebView/Word/WPS 验证分开记录。

### 2026-11-10 后续修复约束

页眉页脚变更以现有分节与变体引用为目标。已有部件按可证明的 XML 位置局部修改文字及 PAGE 字段，保留未选字段、段落、格式和关系。多处文字目标不明确、字段跨越不受支持的结构或关系无法安全迁移时拒绝写回，并保留未保存会话。

## 标准 XLSX 工作簿

<!-- RULE
rule_id: BR-DOC-DATA-004
主链路: DOC-CONVERT
域: DATA
-->
范围读取保留原始坐标、类型、公式与缓存来源。每次写回以原包为基线，只提交经能力检查的单元格补丁；校验目标值、受影响部件内部语义与未触及部件后才交 WS 替换目标。

详见[工作簿跨模块协议](../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)。

<!-- REQ_MAP
req_id: REQ-DOC-007
target_type: RULE
target_id: BR-DOC-DATA-004
status: mapped
-->

<!-- RULE
rule_id: BR-DOC-DATA-005
主链路: DOC-CONVERT
域: DATA
-->
项目媒体（图片等）导入必须写入 workspace 内受管目录并返回可复原的引用；写回必须基于原包/原快照基线，失败不得留下半写文件；重复导入同名媒体必须去重或显式覆盖；媒体改写不得改变文档结构，只在必要范围内更新引用。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版（DOC G2 首件）：DOC 规则 SSOT——双链分离转换管线（编辑链 Pandoc / 预览链 LibreOffice→PDF，旧版 R-ED-M-R-01 v2.0 实证采纳）、转换生命周期与原子性、样式子集三级执行契约（R-ED-M-R-23 实证清单）、blockId 转换层兜底与往返降级契约；注册链路 DOC-CONVERT（P1）、规则 BR-DOC-DATA-001/002/003·BR-DOC-STATE-001、约束 X-SEQ-004、术语 TERM-DOC-001 StyleSubset；REQ_MAP（REQ-DOC-001~005）；债务（版本/过滤器/往返实测/PRV 归属/告知形态延后记明） |
| 2026-06-11 | v1.1 | DOC-03 解除（随 PRV G2 联合，A-PRV-M-T-01 §2）：Excel/PPT 预览转换归 DOC 预览链扩展（LibreOffice→PDF，X-SEQ-004 覆盖）、音视频系统解码归 PRV；§9 债务更新；保真度实测留实现期 |
| 2026-06-24 | v1.2 | 实现期处理逻辑细化（文档·设计·代码同步，移植旧版 binder-project 跑通链路）：新增 §2.1 编辑链处理逻辑（编辑模型为 HTML 非 markdown；打开 `pandoc docx+styles → html+raw_html+native_divs+native_spans + preserve-styles.lua + extract-media`，保存 `html → docx --reference-doc reference.docx`；HTML 15MB 上限；资源 reference.docx/preserve-styles.lua 经 bundle）、§2.2 docx 编辑流程（原生 docx→预览→「创建草稿进行编辑」doc.create_draft→编辑；`*.draft.docx`/生成 docx→直编辑；原文档不改动）、§4.1 样式子集↔TipTap 编辑器扩展映射表（必需/部分/增强 ↔ TextAlign/Underline/Table*/Image/TextStyle+Color/FontFamily/FontSize/Highlight/Sub·Superscript）；新增术语 TERM-DOC-002 编辑草稿 EditDraft；命令 doc.open_for_edit/save_from_edit/create_draft 见 A-DOC-I-P-01 v1.1~v1.3；预览链优化版 LibreOffice 打包阻断见 A-CORE-X-R-01 §9。规则/链路不变（BR-DOC-* + DOC-CONVERT），REQ_MAP 不变 |
| 2026-06-24 | v1.3 | docx 编辑渲染修复（设计·代码同步）：§2.1 去 `--standalone`（pandoc 只输出 <body> 正文片段，不含 <head>/<style> CSS——否则 CSS 被当代码块渲染）；明确前端须用 `generateJSON(html, extensions)` 按 HTML 解析绕过 tiptap-markdown 对 setContent(string) 的 markdown 劫持（旧项目编辑器无 markdown 扩展故 HTML 原生解析正常，本项目为 md 编辑装了该扩展需显式绕过）。规则/术语/链路不变 |
| 2026-07-04 | v1.4 | 术语统一清扫（承 2026-07-04 人类三轮裁决）：正文禁用别名替换——内联辅助→局部修改、自动补全→辅助续写、对话编辑→Diff Edit、Chat↔Build 接管→构建移交/回落、chat/chat-agent 回合→代理回合；文件名与变更记录历史行不改写 |
| 2026-07-09 | v1.5 | 注册 TERM-DOC-003 b-docx/BDocx：明确原生 `.docx` 只走 LibreOffice→PDF 预览路径，b-docx 才进入 HTML / ProseMirror 编辑链；同步 EditDraft 为 b-docx 来源形态，补充文件树新建与 Agent 创建 docx 文档的编辑分类 |
| 2026-07-09 | v1.6 | 补充 BDocx 身份持久化实现约定：`*.draft.docx` 命名兼容识别，文件树新建/Agent 创建 `.docx` 通过 `.binder/bdocx_manifest.json` 登记并由 `ws.list_docs.is_bdocx` 投影；身份清单不替代 docx 字节内容权威 |
| 2026-07-09 | v1.7 | 接线 blockId 转换层兜底实现约定：`docx_to_html` 返回前必须为块级元素注入/去重 `data-block-id`，AG/DE/ED 共用该 canonical HTML 作为 b-docx 编辑锚模型 |
| 2026-07-09 | v1.8 | 补齐 AgentEdit 消费 BDocx 的转换契约：AG/REF/DE 读取统一走 DOC HTML 编辑模型快照，禁止 WS 文本读取 `.docx` 字节；既有 BDocx diff 未进入当前编辑器 HTML 草稿时禁止后台 raw apply，保存仍由 `doc.save_from_edit` 转换落盘 |
| 2026-07-12 | v1.9 | 三态实现回写：`doc.save_from_edit` 保存链补加载基线与 `override` 语义，转换成功后经 WS baseline guard + `save_atomic` 落盘；磁盘偏离基线时返回 `WS_SAVE_CONFLICT` 且原 docx 不变 |
| 2026-07-21 | v2.0 | DOC-BUNDLED-RUNTIME-01：新增受校验包内工具清单、resource_dir 唯一路径和构建前校验设计；Pandoc 版本/哈希/许可证锁定。明确 LO 的 GlyphFallback 源码改造、重建、签名与公证仍为发布阻断，当前包内 LO 转换 SIGABRT 不得由系统回退掩盖。 |
| 2026-07-21 | v2.1 | DOC-LO-RELIABILITY-FONT-PLAN-01：补充 LO 无 GUI 启动、稳定 headless、CoreText 包内字体注册及 GlyphFallback 源码策略；将 Pandoc 样式能力改为“已实测 / 必需待扩展 / 尽力 / 模板继承 / 不处理”五档，并锁定三层回归验收。DOC-PLAT-001 仅登记暂缓。 |
| 2026-07-21 | v2.2 | 审计修正：工具失效改为 DOC 功能降级而非 Binder 启动失败；LO profile/临时文件收敛至应用缓存；字体完整性扩展为整个嵌套 app 清单与签名；GlyphFallback 改为 shaping run/grapheme cluster 覆盖；五档样式明确为待 PI-DOC-02 实现的目标模型。 |
| 2026-07-27 | v2.3 | DOCX-COLOR-ROUNDTRIP-01：文本颜色升级为已实测保证；保存侧以短生命周期标记驱动 OOXML `w:color` 写入，打开侧从 `word/document.xml` 恢复 HTML 颜色；五档样式报告、`doc.get_style_report` 与 ED 状态栏风险告知接线，并以 DOCX XML + HTML 重开回归验证。 |
| 2026-07-22 | v2.3 | 人类确认继续 LO 源码融合路线：在 §2.3 增加 Font Trace 与只读 Render Proxy 前置，明确先分流 family 规则、profile 与 glyph fallback，再进入 CoreText/GlyphFallback 源码裁决；原生 Office 源文件始终不修改。 |
| 2026-07-22 | v2.4 | S0 实现回写：Font Trace/空 FontPlan 已开始落地并通过 DOCX/PPTX/真实参考文档测试；源码 tree 已确认有 headless/quartz 路径，完整源码重建仍受本机构建资源阻断。 |
| 2026-07-22 | v2.5 | 通用方案校正：明确具体字体只作语料；移除运行时旧 `fontsubst.xcu` 宿主默认字体替换，未知字体不再被外部规则静默定向，等待可验证的包内 FontPlan 与源码 GlyphFallback。 |
| 2026-07-22 | v2.6 | S1 源码证据回写：确认 Quartz `create_SalInstance()` 无条件初始化 `NSApplication`，与既有崩溃栈一致；`--headless` 不等于不触发 AppKit。空间恢复后，实际编译仍由完整 Xcode/JDK 前置门控。 |
| 2026-07-28 | v2.7 | BDocx TableCellShading：注册 TERM-DOC-005；将不透明单元格纯色底纹纳入已实测样式子集，锁定 HTML/ProseMirror 属性与 DOCX `w:shd` 双向适配、恢复统计和明确排除边界。 |
| 2026-07-28 | v2.8 | BDOCX-IMAGE-MEDIA-FOUNDATION-01：嵌入图片升级为已实测保证；锁定 baseline 媒体目录、稳定相对媒体身份、重启授权/同基线重建、保存前资源校验、Pandoc 警告与最终 OOXML 图片计数门禁，并补图片实例/资源/尺寸恢复报告。 |
| 2026-07-28 | v2.9 | BDOCX-IMAGE-INTERACTION-01：BR-DOC-DATA-002 收紧 image=Verified 的解释，增加图片文档流顺序和删除结果的真实 Pandoc/HTML 重开证据；确认 data-display 丢失并将浮动/绝对定位继续列为明确不处理。 |
| 2026-07-29 | v2.10 | BDOCX-IMAGE-AGENT-EDIT-01：BR-DOC-DATA-002 增加 workspace 项目图片格式/magic/SHA-256 校验、baseline 稳定媒体物化、来源/hash 草稿重建与源文件只读边界。 |
| 2026-07-29 | v2.11 | BDOCX-IMAGE-ADVANCED-AGENT-OPS-01：保存链增加图片数量、媒体内容、wp:extent、文档流顺序与独立图片段落 w:jc 对齐联合验证。 |
| 2026-11-06 | v2.12 | DOC-PRV-LO-REMOVAL-01：全面剥离 LibreOffice 依赖，原生预览由前端原生引擎（DOCX/PPTX）与 Rust calamine（表格）承载，解除 BLOCK-REL-LO-001 阻断；旧版二进制格式（.doc/.ppt）声明不支持，导出 PDF 收敛至原生打印。 |
| 2026-11-07 | v2.13 | DOCX-NATIVE-ENGINE-01：BDocx 编辑链全面迁移至纯 Rust 原生 OOXML 解析与手术式块级 Patch 引擎（native_docx）；废除 Pandoc 子进程与 lua/reference 依赖；支持标题字体、荧光高亮与 RGB 底纹双轨、段落排版属性及单元格主题底纹（w:themeFill）；TERM-DOC-004 标记退役，TERM-DOC-005 扩充主题底纹支持。 |
| 2026-11-09 | v2.14 | DOCX-NATIVE-ALIGNMENT-01（人类裁决）：原位重写 `BR-DOC-DATA-001` 彻底确立纯 Rust 原生 OOXML 管线、PRV `DocxPreview` 与零 Pandoc/FontPlan/LibreOffice 外部二进制规则；§2.1/§2.2 确立 `doc.create_draft(overwrite=false)` 防静默覆盖、`*.draft.docx` 严格后缀判定、`update_bdocx_for_rename` 清单守恒、`route_save_from_edit` 强校验 `is_bdocx`、受控 `app_data_dir/doc-runtime/` 临时目录、`@xxx.docx` 原生文本提取、复杂 OOXML 只读保护、Callout/SDT/OMML/PageSetup/`colwidth` 及原生块/行内图片写回；§2.3 终结 LO/Pandoc/FontPlan 历史专项；§4/§4.1 对齐四方能力矩阵与 Word/WPS 真实语料门槛；§5 明确 `blockId` 会话级生命周期与 `block_backfill` 重建契约；同步 §8/§9。 |
| 2026-11-10 | v2.15 | DOC-NATIVE-MODULARIZATION-01：记录原生引擎职责拆分、公开入口保留、归档读写与保存编排分离及测试迁移；业务规则不变。 |

| 2026-11-10 | layout-v1 | 人类确认统一页面语义/布局替换合同、运行状态及新旧交接验收 |

### 封面、公式和目录来源保真

BR-DOC-DATA-002：封面 SDT 的纸面段落沿用普通段落解析。现有封面的字段写回按源 XML 定位，仅替换目标文字节点，无法可靠定位的改动明确拒绝。目录打开时读取原有条目缓存。正文公式写回可依据当前来源段落中的公式位置及内容，复用未修改的 OMML。

### 受保护来源的保存门禁

BR-DOC-DATA-002：保存时校验每个受保护顶层来源唯一且仍在编辑提交中。表格含无法安全重建的后代时保留整表 XML，任何不包含该来源的保存均被拒绝。

可写的 VML 文本框与修订/批注段落仍属于受保护来源。DOC 从源 XML 识别普通文字位置，保存只修改可定位的 w:t，保留对象结构、修订及批注元数据。无法确定安全位置的对象继续只读。

### 行内插入与删除修订

可定位的单文字节点行内修订按加载基线、段落与修订 ID 接受或拒绝。保留内容时保留源文字格式，删除修订恢复为普通文字时转换删除文字节点。批注边界及未处理修订保留，返回该段落保存后可重新编辑的规范内容。

### 自动目录的字段写回

未编辑的目录保留原 XML。已支持的目录更新在保留源 SDT 属性、目录标题段落及可匹配条目样式的前提下更新字段结果。新条目指向正文标题书签，并写回链接、PAGEREF 与已取得的页面标签。复杂自定义字段保留来源，无法安全更新时明确拒绝写入。
### DOCX 2.0 唯一主链与旧 HTML/S10 路径全面退役（2026-11-26 人类裁决）

BR-DOC-DATA-002：自 2026-11-26 起，BDocx 编辑链**彻底切换至 DOCX 2.0 零 HTML 统一架构**，不再保留 HTML 双轨或 S10 中间轨：
1. **唯一打开主链**：DOC 侧提供 `is_bdocx` 强校验、原包字节与磁盘基线（`baseline`）及只读样式/保护诊断，前端统一引擎 `src/docxEngine/`（`parseDocx` → `docxModelToPmJson`）直接生成 OOXML-Native ProseMirror JSON 装载编辑器，彻底退役 `doc.open_for_edit` 的 HTML 编辑装载路径与 S10 `DocProjection` 装载路径。
2. **唯一保存主链（`doc.save_ooxml_package`，`DOC-DOC-CONVERT-245`）**：前端 `src/docxEngine/pmToDocxPatch.ts` 补齐新建图片/函数图（`word/media/` 与关系打包）、公式、超链接、列表、受保护对象及高级块的原生 OOXML 写回，彻底移除 `DOCX_V2_PATCH_REQUIRES_NATIVE_FALLBACK` 回退；后端 `doc.save_ooxml_package` 强制执行四道门禁（① `is_bdocx` 校验；② `WS_SAVE_CONFLICT` 基线校验；③ `ooxml_validator::validate_docx_bytes` 结构/关系/`CT_Settings`/`CT_SectPr` 硬校验；④ `save_atomic_sm` 原子写盘、时间轴记录与 DE 效果态同步），并接入 `SM-DOC-01` 状态广播。彻底退役 `doc.save_from_edit`（HTML 写回）与 `doc.apply_block_changes`（S10 块级写回）的编辑保存角色。
3. **明确保留边界（不误伤独立业务）**：
   - 工作区独立 `.html`/`.htm` 文件（`editFormat = html_file`，经 `ws.read_doc` / `ws.save_doc`）属于独立业务分支，完全不受影响；
   - Rust `native_docx` 仅收缩保留为非编辑主链能力：`ooxml_validator` 硬校验、`prv.export`（`md/txt/html ↔ docx` 导出）、`ws.create_doc` 初始空白 `.docx` 生成、`@xxx.docx` 纯文本提取及 `doc.create_draft`。
4. **四方能力对齐**：`style_subset.rs` `VERIFIED` SSOT 同步纳入 6 项 DOCX 2.0 已验证能力（`ooxml_surgical_save`、`style_registry_roundtrip`、`tab_stops`、`header_footer_fields`、`footnotes_endnotes`、`cjk_typography`），与 `BDocxCapabilityManifest 2.0.0` 四方对齐。

| 2026-11-23 | XLSX G2 | 新增标准 XLSX 工作簿技术规则与需求映射。 |
| 2026-11-25 | v2.16 | DOCX 2.0（Phase 1–6b）：新增 `doc.save_ooxml_package`（`DOC-DOC-CONVERT-245`）零 HTML 外科写回原子通道与 `ooxml_validator` 硬门；`style_subset.rs` `VERIFIED` SSOT 同步纳入 6 项 DOCX 2.0 能力并对齐 `BDocxCapabilityManifest 2.0.0`。 |
| 2026-11-26 | v2.17 | DOCX 2.0 彻底切轨（人类裁决）：统一 §0/§2 与文末架构口径，确立 DOCX 2.0 为 BDocx 唯一零 HTML 打开/保存主链，声明彻底退役 `doc.open_for_edit` HTML 装载、S10 投影/块写回、`doc.save_from_edit` 与 `NATIVE_FALLBACK`；明确保护工作区独立 `.html`/`.htm`（`html_file`）业务分支及 `prv.export`/`@xxx.docx`/`ws.create_doc` 保留边界。 |
| 2026-12-09 | v1.6 | 新增 BR-DOC-DATA-005（项目媒体导入与写回契约）（人类全批授权，GOV-RULE-PROPOSAL-05）。 |
