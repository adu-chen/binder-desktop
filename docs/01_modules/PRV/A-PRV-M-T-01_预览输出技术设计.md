---
文档编号：PRV-M-T-01
文档状态：A
负责模块：PRV
文档职责：PRV 预览与输出模块级 L2 技术设计（规则 SSOT）——只读硬边界执行规则、预览管线归属（联合 DOC 解除 DOC-03/PRV-01）、音视频解码边界、打印导出管线、状态机豁免复核；承接 REQ-PRV-001~005
上游约束：A-PRV-M-D-01_预览输出功能需求描述.md（REQ-PRV-001~005、PRV-01~05）、A-CORE-C-P-01_APC.md（§4.1/§6/§9）、A-CORE-X-L-01_总体开发路线图.md（§2 v1 冻结）、A-DOC-M-T-01_文档转换技术设计.md（BR-DOC-DATA-001 双链分离、X-SEQ-004、DOC-03）、A-ED-M-T-01_编辑器技术设计.md（BR-ED-DATA-003 打印分工）、A-WS-M-T-01_工作台技术设计.md（X-FORBID-004）、ADU.md（§3）
直接承接：本文 RULE/CHAIN 为 PRV 规则 SSOT；预览转换归属决策回写 A-DOC-M-T-01 v1.1（DOC-03 解除）
使用边界：本文是 PRV 规则 SSOT；文档格式转换归 DOC（PRV 消费）；编辑归 ED；文件经 WS；导出格式清单具体项延实现期；无状态机（豁免复核 §5）
变更要求：管线归属变更须与 DOC 共同复核（X-SEQ-004）；只读边界变更涉 v1 冻结须先经 APC 授权；无 TERM 注册（§6 说明）
治理成熟度：draft
---

# Binder 预览与输出技术设计（PRV · L2 技术设计）

## §1 文档定位

```
REQ-CORE-004/009 + v1 冻结 → REQ-PRV-001~005（PRV L1）→ 本文（SSOT）→ 代码(@GOV)
预览转换 ←消费← DOC 预览链（归属决策 §2，回写 A-DOC-M-T-01 解除 DOC-03）
```

无状态机（豁免复核 §5）。

## §2 预览管线归属（G2 设计决策，解除 PRV-01 / DOC-03）

**决策**（联合 DOC，门评时供人类复核）：

| 内容类型 | 转换/解码 | 归属与理由 |
|---|---|---|
| docx（原生 `.docx`） | **前端内化原生分页只读预览**（2026-11-06 `PRV-DOCX-NATIVE-PREVIEW-01` 落地；前端原生引擎内化收口）：经 `prv.media_src` 读取 workspace 内字节流 → 内化 `src/docxEngine`（`parseDocx` + OMML 公式转换）与 `src/documentLayout`（`measureBlocks` + `sliceWithLineSplit`）→ `DocxPreview` A4/分节纸张画布呈现；具备基于 `(relPath, fileSize, mtimeMs)` / 哈希的前端只读解析缓存、大 DOCX 字节/节点上限保护及 `fontSubstitutions` 提示 | **PRV 原生预览呈现（只读，BR-PRV-DATA-001）**（三段式只读工具栏提供只读眼睛图标+悬浮提示、页码导航、`[- 100% +]` 缩放预设/适应页宽、格式转换（经 `prv.export` 落盘工作区）、系统打印、`[重新加载]`、`[本地打开]`；原生 DOCX 的 `[创建编辑草稿 / 打开编辑草稿]` 为过渡入口；**严禁就地改写原生 `.docx` 或直接切入 ED**） |
| PPT（`.pptx`） | **前端内化原生幻灯片只读预览**（2026-11-06 `PRV-PPTX-NATIVE-PREVIEW-01` 落地；2026-11-07 升级平铺流式阅读；前端原生引擎内化收口）：经 `prv.media_src` 读取字节流 → 内化 `src/components/prv/pptx-parser`（`PackageArchive` + `parseSlide` + DrawingML 几何/渐变/表格/图表/行内样式/三维与旋转变换 + CJK 字体别名回退栈）→ `PptxPreview` 无侧边栏平铺滚动卡片布局 | **PRV 原生预览呈现**（只读硬边界 `BR-PRV-DATA-001`，无任何编辑入口） |
| Excel / csv / tsv / ods | **表格式预览**（2026-07-03 兑现；2026-12-05 批次 2 增 `.ods`）：xlsx/xls/ods 经 DOC calamine 解析（`open_workbook_auto` 原生识别 ODS，X-SEQ-004 通道内，后端零改动）→ 结构化 sheet 数据 → 前端 HTML 表格（行列/多 sheet/可选中复制，只读无编辑面）；csv/tsv 为文本格式前端直接解析（不经 DOC） | 结构化表格值投影直出，无外部进程依赖 |
| 旧版格式（`.doc` / `.ppt`） | **声明不支持**（2026-11-06 架构裁决）：不支持内置转换预览或 EditDraft 创建，PrvPanel 呈现明确提示，引导点击 `[本地打开]` 调用系统默认应用查看，或转换为 `.docx` / `.pptx` | **明确不支持态**，零重型外部依赖 |
| 音视频 | 系统解码（macOS AVFoundation） | **PRV 自带呈现**——播放解码非"文档格式转换"职责，不经 DOC；系统解码优先、不自带解码器 |
| 图片（PNG/JPG/GIF/WebP/SVG/BMP/AVIF/ICO） | 受控 asset 协议直出 → `<img>` 系统解码 | 只读呈现；缩放/旋转/适配窗口为视图态，不产脏态 |
| TIFF（`.tif/.tiff`） | **渲染进程转码**（2026-12-05 批次 2）：`prv.media_src` 授权字节 → `fetch` → `src/docxEngine/tiff.ts` 的 `tiffToDataUrl`（utif2 解码 + canvas 重编码 PNG）→ `<img>`；单帧、上限 64 MB | 不依赖 WebView 是否支持 `image/tiff`（Chromium 明确不支持）；只在内存转码，不写盘、不改原件 |
| HEIC（`.heic`） | **WKWebView 原生解码**（2026-12-05 批次 2 实机探针）：`asset` URL 直出 → `<img>`；探针在 macOS 27 WKWebView（Swift + WebKit，`loadFileURL` 与本地 HTTP 两种来源、`image/heic` 与 `application/octet-stream` 两种 Content-Type）均返回 `naturalWidth=250` 解码成功。最低支持 macOS 12.0 未实测，解码失败落明确失败态并引导「本地打开」 | 白名单按当前实机能力放开；失败不静默空白（BR-PRV-DATA-002） |

> **批次 2 实机验证记录（HEIC/TIFF，2026-12-05）**：用 Swift + WKWebView 最小探针加载 `250×250` 的 HEIC/TIFF 样本，`img.decode()` 在 `file://`、`http://`（`image/heic`/`image/tiff`）与 `application/octet-stream`、未知扩展名两种 Content-Type 下均成功（`naturalWidth=250`）。结论：当前 macOS WKWebView 可原生解码 HEIC 与 TIFF；TIFF 仍按本设计走 utif2 转码，以保证 Chromium 系外壳与旧系统行为一致，并保留失败回退。该探针不进入仓库，结论仅作为本设计依据。

**公开入口与失败边界**：外部调用使用 `prv.preview` / `prv.media_src` / `prv.table_data` / `prv.open_external` / `prv.export`。原生 `.docx`/`.pptx` 由前端内化 `src/components/prv/{docx-parser,pptx-parser}` + `src/documentLayout` 与 `.xlsx/.xls` 由 Rust calamine 解析呈现；`prv.preview` 仅处理纯 `.pdf`；`prv.export` 由纯 Rust DOC 导出引擎执行；已彻底剥离 LibreOffice 与 Pandoc 等外部转换器依赖。

<!-- CHAIN
chain_id: PRV-VIEW
主责模块: PRV
status: active
risk_tier: P1
integration_test: src/components/prv/PrvToolbar.test.tsx::PrvPanel(docx) 收到 binder:doc-saved 时清缓存并递增 reloadKey 重载；enterEdit 按已有草稿/会话状态去重触发
-->

<!-- RULE
rule_id: BR-PRV-DATA-002
主链路: PRV-VIEW
域: DATA
-->
预览管线归属必须遵守：原生 `.docx`/`.pptx` 经前端内化 `src/components/prv/{docx-parser,pptx-parser}` 与 `src/documentLayout` 原生引擎只读呈现（含大文档上限保护与字体替换提示），`.xlsx`/`.xls` 经 Rust calamine 解析直出，原生 `.pdf` 经 `prv.preview` 直出 asset 供系统渲染；音视频经本地系统解码呈现；旧版二进制格式（`.doc`/`.ppt`）声明不支持并引导「本地打开」；`prv.export` 由纯 Rust DOC 导出引擎执行 DOCX/HTML/Markdown/TXT 互转（DOCX 保真中介，HTML 先取 body）；已彻底剥离 LibreOffice 与 Pandoc 等外部转换器依赖；
预览/打印/导出全链离线可用、内容不上行；转换/解码/超限失败呈现明确失败态，不静默空白；导出文件落点
限 workspace 内（X-FORBID-004），打印走系统打印服务。

目录跳转与编辑端共用标题定位规则。显式目标 ID 或源书签无法唯一定位时保持未解析；没有标识时，只允许按规范化文字和标题层级唯一匹配。跳转与页码投影不改写磁盘态。

不等宽分栏沿用共享页面布局的支持边界。预览保留解析得到的列宽，在当前引擎无法可靠分页时明确报告该限制。

## §3 只读硬边界（PRV-VIEW）

<!-- RULE
rule_id: BR-PRV-DATA-001
主链路: PRV-VIEW
域: DATA
-->
预览对文档和资源为只读呈现。组件内部控件只改变其预览状态。预览不产生文档模型变更与脏态；**原件在 PRV 只读呈现**（标准 XLSX 新建及显式副本由 ED 编辑，G4/G5 分别验收）；预览与编辑链无功能黏连
（承 BR-DOC-DATA-001 双链分离）；编辑文档的打印走 ED 打印友好分页呈现 + PRV 输出管线
（BR-ED-DATA-003 分工）。

## §4 跨模块约束（复用 + 格式准入新增）

X-SEQ-004（转换唯一通道）、X-FORBID-004（文件限界）继续复用，不重复定义。

2026-12-05 `FORMAT-CATALOG-01` 新增跨模块约束 `X-SHARED-003`（登记于 A-SYS-C-T-02 §6），PRV 承接其中两条硬边界：

1. **格式能力单一真源**：`PrvPanel` 的预览模式分流、`tableData` 的表格判定与 Agent 自动打开目标统一查 `src/types/fileFormats.ts`（`BR-SYS-DATA-012`），PRV 内不得再声明扩展名集合；`prv.preview` / `prv.export` 的后端白名单在 `src-tauri/src/prv/mod.rs` 维持一张对等表，导出目标与错误码保持不变。
2. **预览渲染器不得自建排版语义**：新增预览格式（EPUB / ODT / RTF / 字幕等）只允许 DOM 流式呈现，不得引入分页、浮动对象、字体度量或断行测量；原生 DOCX/PPTX 预览复用既有内化 `documentLayout` 属存量实现，不构成新增先例。**无法忠实呈现的格式一律明确「不支持 + 本地打开/转换」，不得给出会误导用户的近似渲染。**

## §4bis EPUB 导出（PRV-EPUB-EXPORT-01）

**链路归属**：归 **PRV**（`prv.export` 的只读导出目标），不归 CBT。CBT 是跨文件构建编排（产出文件与 diff），
不是格式打包器；把 EPUB 放进 CBT 会把「构建」与「输出」耦合，并让导出依赖 AI 回合。EPUB 与 docx/md/html/txt
同属 REQ-PRV-004 的导出管线。

**范围（v1）**：单源导出，源为 `.md` / `.txt` / `.docx`，目标 `.epub`；不做 EPUB 阅读器、不做导入、不做多章节项目。
多章节（章节顺序/合集）需要 manifest 与排序模型，留作 B2，不在本版硬塞。

**管线**（纯 Rust、零子进程、零网络）：

```
源 (.md/.txt/.docx) → source_to_docx（既有纯 Rust DOC 引擎）→ docx_to_html（媒体落 work/media）
→ XHTML 规整（void 自闭合、裸 & 转义、脚本剔除、图片改包内路径）→ EPUB 3 打包（zip，mimetype Stored 首条）
```

**包契约**：`mimetype`（首条、Stored）→ `META-INF/container.xml` → `OEBPS/content.opf`（EPUB 3；`dc:identifier`
urn:uuid、`dc:title`、`dc:language=zh`、`dcterms:modified`）→ `OEBPS/nav.xhtml`（`epub:type="toc"`，h1/h2 标题）
→ `OEBPS/chapter.xhtml`（单章 XHTML）→ `OEBPS/style.css` → `OEBPS/images/*`。失败返回
`PRV_EPUB_BUILD_FAILED`；先写 `*.epub.tmp` 再原子改名，失败不留半成品。

**保真与损失（必须对用户明示）**：保留标题层级、正文、列表、表格、图片（png/jpg/jpeg/gif/svg/webp）与基础行内样式；
不保留分页/页面设置/页眉页脚/批注/修订、复杂浮动对象、EMF/WMF 等不支持的图片；单章（不拆章）；不生成封面图；
作者等元数据暂不写入。EPUB 阅读器会覆盖部分字号/字体，排版以阅读器为准。

## §4ter 多章节 EPUB 打包（PRV-EPUB-BOOK-01）

<!-- RULE
rule_id: BR-PRV-DATA-005
主链路: PRV-VIEW
域: DATA
-->
`prv.export_book` 是无状态纯 Rust 打包入口：入参是已解析的元数据（title/author/language/cover，封面 PNG/JPEG）与**按序的工作区章节路径**（`.md/.markdown/.txt/.docx`，含 `*.draft.docx`），PRV 不读清单、不持有全局态。逐章经既有 `source_to_docx → docx_to_html` 转 XHTML，写 `OEBPS/chapters/ch_NNN.xhtml`；`content.opf` 的 `<manifest>`/`<spine>` 与 `nav.xhtml` 严格按入参顺序，nav 每章一个顶层条目 + 章内 h1/h2 子条目。

跨章资源按「章序号 + 内容哈希 + 文件名」归入 `OEBPS/images/`，同名图片不得互相覆盖；`href` 与图片 `src` 按 RFC 3986 逐段百分号编码（中文、空格安全），zip 内条目保留原始 UTF-8 文件名。封面声明 `properties="cover-image"` 并生成 `OEBPS/cover.xhtml`（spine 首位）；`dc:creator`/`dc:title`/`dc:language` 写入元数据。输出先写同目录临时文件再原子替换，失败返回 `PRV_EPUB_BUILD_FAILED` 且不留半成品。

**明确不做**：EPUB 阅读器、`.epub` 导入解析、自定义字体与复杂排版配置；单章导出仍走 `prv.export` 的 `epub` 目标。

<!-- REQ_MAP
req_id: REQ-PRV-004
target_type: RULE
target_id: BR-PRV-DATA-005
status: mapped
-->

## §5 状态机豁免复核（解除 PRV-04）

**结论：豁免成立。** 预览（请求→转换/解码→呈现/失败态）、打印、导出均为请求-响应式单次操作，
无多步异步生命周期与跨模块状态耦合（APC §6 口径 b）。**豁免失效触发条件**：引入预览转换队列/
缓存重建编排、批量导出任务编排，任一出现按 X-SEQ-003 建机登记总图。

**缓存编排复核（2026-08-05 `PRV-PREVIEW-OPT-01`；2026-11-09 `DOCX-NATIVE-ALIGNMENT-01` 更新）**：`prv.preview` 对纯 `.pdf` 使用 `app_data_dir/preview-cache` 惰性键控缓存（键=路径+size+mtime），前端 `DocxPreview` 对同一未修改 `.docx` 使用基于 `(relPath, fileSize, mtimeMs)` / 内容哈希的会话只读解析缓存。复核结论：两者均为「同键即命中」的单次读取映射——与源文件元数据/内容哈希强绑定、源变更自动失效换键，无队列、无批量、无后台重建或跨模块状态耦合，仍符合请求-响应式单次操作口径，**豁免维持成立**。触发条件中的「缓存重建编排」（按源变更主动重建/后台预热）仍未引入；一旦引入须按 X-SEQ-003 建机登记总图。

## §6 术语说明（不注册 TERM）

预览、导出、打印为通用技术词（非跨 session 易漂移的核心业务概念，ADU §3.2 不注册）；
样式子集（StyleSubset）归 DOC、内容块归 ED，引用不抢注。

## §7 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-PRV-001
target_type: CHAIN
target_id: PRV-VIEW
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-001
target_type: RULE
target_id: BR-PRV-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-002
target_type: RULE
target_id: BR-PRV-DATA-001
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-003
target_type: RULE
target_id: BR-PRV-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-004
target_type: RULE
target_id: BR-PRV-DATA-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-005
target_type: RULE
target_id: BR-PRV-DATA-002
status: mapped
-->

## §8 测试与验收

- **只读硬边界**（BR-PRV-DATA-001）：预览无修改交互、不产生脏态；**PRV 画布无编辑入口，Excel 原件摘要保持一致**
  （静态+交互核验，G4/G5 强制）。
- **管线归属**（BR-PRV-DATA-002）：PRV 无文档转换库（静态可查）；docx/Excel/PPT 经 DOC 预览链；
  音视频系统解码、不支持格式明确提示；失败态明确；断网全链可用；导出落 workspace 内。
- 量化 NFR（预览首屏延迟）延 G5（PRV-05）。

## §9 技术债务与盲区（诚实声明）

- ~~Excel 经外部工具转 PDF 的保真度需实测（不达另议管线）~~ → **已兑现（2026-07-03 / 2026-11-09 / 2026-11-27）**：Excel/csv 走表格式预览管线（xlsx 经 DOC calamine，X-SEQ-004 合规）；原生 `.docx` 与 `.pptx` 经内化引擎（`src/docxEngine/`、`src/components/prv/pptx-parser/`、`src/documentLayout/` 与公共 `src/ooxmlShared/`）实现原生只读预览（`DocxPreview` 与 `PptxPreview`），并按 `DOCX-NATIVE-ALIGNMENT-01` 补齐大文档上限保护、`fontSubstitutions` 提示与前端解析缓存；旧 `prv.preview` 仅处理原生 `.pdf`，无任何外部转换兼容后备。原生 `.docx`/`.pptx`/`.xlsx` 在 PRV 均只读，编辑统一派生 `BDocx` / `BPptx` / `BXlsx`。表格式预览的样式保真（列宽/颜色/合并单元格）为值投影边界外，登记 A 类。
- 音视频支持格式清单随系统解码能力在实现期界定（PRV-02 余项）。
- 导出格式清单与打印管线细节（PRV-03 余项）：`prv.export` 负责 DOCX/HTML/Markdown/TXT 互转（DOCX 保真中介），PDF 走系统打印“存储为 PDF”；预览工具栏按格式能力提供只读打印与工作区内格式转换入口，不改写源文件。
- ~~预览缓存策略延实现期（引入缓存重建编排则触发 §5 豁免失效条件）~~ → **已兑现（2026-08-05 `PRV-PREVIEW-OPT-01` / 2026-11-09 扩展）**：`prv.preview` PDF 缓存与 `DocxPreview` `(relPath, fileSize, mtimeMs)` / 哈希只读缓存见 §5。

## §10 后续动作

1. 注册（generate）：PRV-VIEW 链路、BR-PRV-DATA-001/002、REQ_MAP；A-DOC-M-T-01 同步回写
   DOC-03 解除（v1.1）。
2. 待人类宣布 PRV G2 闭合——至此 P4 五模块 L2 齐备。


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

预览和编辑共用由分节顺序、实际纸张尺寸与列设置推导的分节换页和列几何规则；适配器只提供内容、字体、测量与来源映射。屏幕比例不参与共享几何计算。

## 工作区 HTML 嵌入契约

<!-- RULE
rule_id: BR-PRV-DATA-003
主链路: PRV-VIEW
域: DATA
-->
ED 使用 prv.open_component(documentPath, reference, scripts) 创建独立预览会话，收到会话 ID 与专用协议 URL。后端按活动工作区和入口目录校验相对路径、实际路径、媒体类型及读取上限。ED 以沙箱 iframe 加载，显式授权后仅加入 allow-scripts。响应 CSP 限制子资源和表单。节点销毁或更换入口通过 prv.close_component 释放会话，工作区切换清除旧会话。预览失败保留可编辑的引用块。

嵌入预览从加载中进入可用或失败。显式切换脚本权限或替换引用时关闭原会话并重新加载。节点销毁后，如仍有未完成的会话创建请求，响应到达后立即释放该会话。关闭或工作区切换后的后续资源请求返回不可用。

<!-- REQ_MAP
req_id: REQ-PRV-006
target_type: RULE
target_id: BR-PRV-DATA-003
status: mapped
-->

## 独立 HTML 正文与交互

<!-- RULE
rule_id: BR-PRV-DATA-004
主链路: PRV-VIEW
域: DATA
-->
`prv.open_html_preview` 基于活动工作区内已存在的 HTML 文件建立隔离会话，保持相对资源基准并执行来源信任分级：未在工作区信任清单命中当前 `sha256` 摘要的外部或已篡改 HTML（`Untrusted`）默认强制下发空 `sandbox=""` 与零外联静态安全 CSP（完全禁止脚本执行、同源访问、外网请求、表单提交、弹窗与顶层导航），同时保留静态画布检视与编辑能力；受控工作区产物或经用户显式授权的会话（`Trusted` / `trustMode="sandboxed"`）仅开放 `sandbox="allow-scripts"`（严禁 `allow-same-origin`），内联脚本按 SHA-256 摘要授权，本地相对子资源沿用 `BR-PRV-DATA-003` 且体积受 16MB 硬上限约束，远程外链脚本与一切 `connect-src` 外联一律硬阻断。打开时核验 `</html>` 闭合与可选完整性摘要，异常显式告警。内存预览拷贝注入的探针通过绑定 `parseMapVersion` 的白名单 `postMessage` 上报节点几何、运行态异常、横向溢出与校验断言；停止、超时熔断、重载及关闭会话立即释放旧资源；打印与静态导出冻结当前帧与数据状态按定宽画布输出。

<!-- REQ_MAP
req_id: REQ-PRV-007
target_type: RULE
target_id: BR-PRV-DATA-004
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-008
target_type: CHAIN
target_id: PRV-VIEW
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-PRV-008
target_type: RULE
target_id: BR-PRV-DATA-004
status: mapped
-->

<!-- RULE
rule_id: BR-PRV-DATA-006
主链路: PRV-VIEW
域: DATA
-->
内嵌字体解码结构（MTX/LZ/Bit/Huffman）只服务于预览渲染链：不得写回工作区或文档；解码失败必须抛显式错误而非返回半成品；解码器不持有跨文档缓存；结构内部的位读写器仅限本解码过程使用，不得外泄为通用工具。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-11 | v1.0 | 初版（PRV G2，P4 G2 收尾件）：预览管线归属决策（Excel/PPT 归 DOC 预览链扩展、音视频系统解码归 PRV，解除 PRV-01/DOC-03，门评供人类复核）；只读硬边界执行规则（全产品无 Excel/PPT 编辑入口为 G4/G5 强制核验项）；状态机豁免复核成立并列失效条件（解除 PRV-04）；注册链路 PRV-VIEW、规则 BR-PRV-DATA-001/002；无 TERM（通用技术词说明）；REQ_MAP（REQ-PRV-001~005） |
| 2026-07-03 | v1.1 | 兑现 §9 预设通道（人类需求 #1）：Excel/csv/tsv 预览另议为表格式管线（xlsx 经 DOC calamine → 结构化数据 → 前端只读表格；csv/tsv 前端文本解析），§2 决策表拆分 Excel 与 PPT 行；§9 债务更新（PPT 保真待实测、表格样式保真登记 A 类）；接口 prv.table_data 登记于 A-PRV-I-P-01 v1.1 |
| 2026-07-21 | v1.2 | 审计修正：公开预览入口统一为 `prv.preview`，DOC 只提供内部转换能力；LO 工具、启动、字体覆盖与转换错误统一转为显式预览失败态，并将 PDF 表述收敛为语料实测的只读保真目标。 |
| 2026-08-05 | v1.3 | PRV-TOOLBAR-ADAPTIVE-01：预览模式工具栏（PrvToolbar）按内容类型自适应工具集——pdf（原生 docx）创建草稿+导出(PDF/MD)+打印、pdf（xlsx/pptx）导出(PDF)+打印、table 导出(PDF)+打印+缩放、image 缩放、video/audio 无额外工具；不提供关闭工具（TabStrip 标签 × 承担）；缩放为 CSS zoom 视图态不产脏态、pdf 缩放由 iframe 内 WKWebView 原生查看器控制；只读硬边界（BR-PRV-DATA-001）不弱化。 |
| 2026-08-05 | v1.4 | PRV-PREVIEW-OPT-01：`prv.preview` 缓存落盘 + asset 授权（不再字节回传，iframe 直接加载 asset URL，同文件重复预览命中缓存）；新增 `prv.open_external`（系统默认应用打开，X-FORBID-004 守界）；预览背景统一为应用色（--bg-page）；§5 缓存编排状态机豁免复核（维持豁免）、§9 缓存债务兑现。渲染层（iframe + WKWebView）保持，WebKit 悬浮工具栏按人类决策接受现状。 |
| 2026-11-06 | v1.5 | PRV-PPTX-NATIVE-PREVIEW-01 / PRV-DOCX-NATIVE-PREVIEW-01：§2 预览管线更新——原生 `.docx`（`is_bdocx = false`）切入 `DocxPreview`（`docx-engine` + `docs-renderer` 100% 隐藏测量流 + 4 带通栏隔断 + 行级/表格行级切分，正文 DOM 仅渲染 1 次，零 LO 调用），工具栏完整保留 `[创建草稿进行编辑]`、`[导出 v]`、`[- 100% +]`、`[打印]`、`[本地打开]`；`.pptx` 切入 `PptxPreview`（`pptx-engine` 原生幻灯片只读预览，含三维/旋转变换与 CJK 字体回退栈）；桌面端手动验证通过。 |
| 2026-11-07 | v1.6 | DOCX-NATIVE-ENGINE-01：§2 决策表更新，废除 BDocx 降级中转限制，原生 docx 确立流式分页预览与 ED 原生直接高保真编辑双模式协同。 |
| 2026-11-07 | v1.7 | PRV-PPTX-TILED-SCROLL-01：PPTX 预览模式由旧版「左侧缩略图导航+右侧单页切换」升级为「无侧边栏单列纵向平铺连续滚动」模式；全宽流式居中排布各幻灯片卡片，支持滚轮自然浏览、当前可见页联动指示与就地备注展开；维持 BR-PRV-DATA-001 只读硬边界。 |
| 2026-11-09 | v1.8 | DOCX-NATIVE-ALIGNMENT-01：更正 v1.6 偏离（原生 `.docx` 严格保持只读预览，`DocxPreview` 工具栏通过 `[创建编辑草稿 / 打开编辑草稿]` 调用 `doc.create_draft(overwrite=false)` 转入 EditDraft 后进 ED）；将前端 OOXML 预览引擎收归仓内统一管理；补充 `(relPath, fileSize, mtimeMs)` 解析缓存、大 DOCX 上限保护与 `fontSubstitutions` 提示；清理 `§5`/`§9` 遗留外部转换后备表述。 |
| 2026-11-12 | v1.9 | ED-X-D-01：预览工具栏改为只读查看，移除导出/打印；原生 DOCX 草稿入口过渡保留，文件树/标签页覆盖后移除；输出/打印改走独立流程。 |
| 2026-11-13 | v2.0 | 编辑输出扩展：DOCX/HTML/Markdown/TXT 互转（DOCX 为保真中介），HTML 先取 body；PDF 走系统打印“存储为 PDF”。预览边界不变。 |
| 2026-12-02 | v2.1 | HTML-UDE G2：演进 `BR-PRV-DATA-004` 并映射 `REQ-PRV-008`，确立外部 HTML 默认空 `sandbox=""` 零信任静态安全态、截断/摘要核验、版本化探针通信边界与定宽静态定格打印。 |

| 2026-11-10 | layout-v1 | 人类确认统一页面语义/布局替换合同、运行状态及新旧交接验收 |

### 页眉页脚水印

BR-PRV-DATA-002：水印归属于源页眉页脚部件，随共享页面结果选择的部件变体显示；首页、奇偶页和连续分节均使用实际选中的部件。

### 编辑器的受保护对象只读呈现

PRV 与 ED 共用图表、文本框和修订的源对象呈现。ED 按加载基线读取源包，以源 XML 区间映射 Rust 顶层块与预览块；目录与封面内容控件的展开不改变来源匹配。投影只供纸面使用，保存继续由 DOC 复用来源 XML。普通柱状图按类别、数值、系列及方向绘制；其他图表沿用已支持的简化呈现。

### 目录导航

预览目录优先解析源书签。无书签的条目只在正文标题层级与文字唯一匹配时提供跳转。已定位条目的显示页码使用当前分页结果，无法定位时保留源缓存。
| 2026-11-23 | XLSX G2 | 明确 PRV 只读规则与独立 ED 工作簿编辑入口的分工。 |
| 2026-12-01 | v2.1 | 人类决策：预览工具栏重构为三段式通用只读工具栏，恢复打印（系统打印）与格式转换（`prv.export` 工作区落盘）入口，只读标识改为眼睛图标+悬浮提示；维持 `BR-PRV-DATA-001` 只读硬边界与零原地编辑。 |
| 2026-12-05 | v2.2 | FORMAT-CATALOG-01（批次 0）：§4 由「复用，不新增」改为承接 `X-SHARED-003`——预览模式/表格判定收敛到 `BR-SYS-DATA-012` 的格式表；新增「预览渲染器不得自建分页/浮动/字体度量」硬边界，无法忠实呈现的格式明确不支持并引导本地打开/转换（无新增 RULE）。 |
| 2026-12-05 | v2.3 | 批次 2（PRV-LOWCOST-PREVIEW-02）：`.ods` 经 calamine 进入表格只读预览；`.tif/.tiff` 新增 utif2 渲染进程转码预览；`.heic` 按 WKWebView 实机探针放开原生 `<img>` 解码并保留失败回落。仅扩展预览格式表，不新增依赖/编辑器，维持只读硬边界。 |
| 2026-12-05 | v2.4 | PRV-EPUB-EXPORT-01：新增 §4bis——EPUB 3 导出归 PRV（非 CBT），单源 `.md/.txt/.docx` 纯 Rust 打包（mimetype Stored 首条、OPF/nav/chapter/CSS/图片、h1/h2 目录、原子落盘）；明确保真/损失与多章节 B2 边界；不新增依赖、不做阅读器。 |
| 2026-12-05 | v2.5 | 批次 3B2（PRV-EPUB-BOOK-01）：新增 §4ter 与 `BR-PRV-DATA-005`——多章节目录由清单驱动、PRV 无状态打包；按序 spine/nav、章内 h1/h2、跨章图片哈希隔离、封面 `cover-image`、href 百分号编码、原子落盘；不做阅读器/导入/自定义排版。 |
| 2026-12-09 | v1.6 | 新增 BR-PRV-DATA-006（预览字体解码结构契约）（人类全批授权，GOV-RULE-PROPOSAL-05）。 |
