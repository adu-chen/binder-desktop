---
文档编号：DOC-I-P-01
文档状态：A
负责模块：DOC
文档职责：DOC 文档转换模块级接口协议（L2 接口层）——按 A-SYS-I-P-02 骨架声明 docx 草稿创建、打开/保存转换 command、样式子集告知、原生预览协作与纯 Rust `md/txt↔docx` 导出接口；双链分离（编辑链纯 Rust OOXML / 预览链 PRV 前端 GenOffice + calamine）的接口面
上游约束：A-SYS-I-P-02_IPC协议.md（骨架）、A-DOC-M-T-01_文档转换技术设计.md（BR-DOC-* 规则、DOC-CONVERT、X-SEQ-004、TERM-DOC-001/002/003/005、样式能力模型）、A-DOC-M-S-01_文档转换状态机设计.md（SM-DOC-01）、A-WS-I-P-01_工作台接口协议.md（read/save 落盘复用）、A-ED-I-P-01_编辑器接口协议.md（装载对接 open_session）、ADU.md
直接承接：实现期 DOC command 注册（纯 Rust OOXML 引擎，零 Pandoc/LibreOffice 外部二进制）；ED 经 `create_draft` / `open_for_edit` 装载、`save_from_edit` 经转换回 BDocx 落盘 WS；PRV 经纯 Rust `prv.export` 执行 `md/txt↔docx`
使用边界：本文声明 DOC 接口语义级签名；文件落盘经 WS（不重复）；编辑呈现归 ED；预览呈现归 PRV；不新增 RULE/CHAIN/CONSTRAINT/TERM；缓存策略归实现期
变更要求：转换接口语义变更复核 SM-DOC-01 与 ED/PRV 调用方；样式子集清单变更回写 A-DOC-M-T-01 §4 并复核 ED/PRV；blockId 兜底接口变更联动 ED
治理成熟度：draft
---

# Binder 文档转换接口协议（DOC · L2 接口层）

## §1 文档定位

```
A-SYS-I-P-02（骨架）→ 本文（DOC 转换 command）→ 实现 + @GOV(追溯 A-DOC-M-T-01)
编辑链（DOCX 2.0 零 HTML 唯一主链，2026-11-26 彻底切轨）：原生 .docx → doc.create_draft(overwrite=false) → BDocx；ed.open_session(b-docx) → doc.open_ooxml_package（is_bdocx 强校验 + 原包字节 + baseline + pageSetup）→ src/docxEngine 零 HTML 解析为 ProseMirror JSON（继承 w14:paraId 与 customXml/binder-anchors.xml 稳定 blockId）；save → pmToDocxPatch 原位外科写回 → doc.save_ooxml_package（is_bdocx + WS_SAVE_CONFLICT + ooxml_validator 硬门禁 + WS 原子落盘）
预览与导出链：原生 DOCX/PPTX/XLSX/PDF 走前端 GenOffice 原生与 Rust calamine 表格预览（零 LibreOffice）；导出经 prv.export 调用纯 Rust DOC 引擎执行 md/txt↔docx 互转（零 Pandoc），PDF 导出收敛至原生打印（window.print）
```

X-SEQ-004 接口落实：docx 等二进制格式的磁盘包校验、硬门禁与落盘唯一经本文 command，其他模块无二进制落盘入口。

## §2 编辑链转换（DOC-CONVERT / SM-DOC-01）

| command | 参数（语义） | 结果 | 特有错误/状态 | 归属 |
|---|---|---|---|---|
| `doc.create_draft` | sourcePath（原生 `.docx`）、`overwrite`（可选 bool，默认 `false`） | 创建或直接返回同目录 `{stem}.draft.docx`（EditDraft / b-docx）路径与 `alreadyExisted` 标记 | `DOC_DRAFT_SOURCE_IS_BDOCX`（禁止对既有 `*.draft.docx` 或 `is_bdocx = true` 二次套娃）；目标已存在且 `overwrite=false` 返回既有草稿不覆盖；守界 X-FORBID-004 | TERM-DOC-002/003、BR-DOC-DATA-001 |
| `doc.open_ooxml_package` | DocRef（默认强校验 `is_bdocx = true`；可选 `draftFromNative = true` 允许只读读取原生 `.docx` 字节派生内存无头草稿） | BDocx 原始 `.docx` 字节流（base64）、加载基线 `baseline`（常规 BDocx 为 u64 字符串；`draftFromNative=true` 时为 `null` 表示未落盘内存草稿，附 `draft_rel_path: "{stem}.draft.docx"`）与 `pageSetup` 元数据；前端 `src/docxEngine/` 零 HTML 解析为 OOXML-Native ProseMirror JSON 并继承 `w14:paraId` + `customXml/binder-anchors.xml` 持久 `blockId` | 默认拒绝非 BDocx；文件读取/解析失败（→SM-DOC-01 OpenError，会话不建立） | DOCX 2.0 唯一打开主链、BR-DOC-DATA-001/002、BR-ED-DATA-001 |
| `doc.save_ooxml_package` | DocRef（常规 BDocx 强校验 `is_bdocx = true`；未落盘 `*.draft.docx` 内存草稿允许 `baseline = null` 走首次落盘创建）、外科写回后的完整 `.docx` 字节流（base64）、加载基线 `baseline`、`override`（默认 `false`） | 新基线哈希（docx 字节内容哈希，IPC 十进制字符串）；首次落盘自动 `mark_bdocx`，同步记时间轴 save 节点并翻转 DE `awaiting_save→saved` | 拒绝非 BDocx；非草稿缺基线报 `DOC_BASELINE_REQUIRED`；未落盘草稿目标已被外部创建报 `WS_EXISTS`；`ooxml_validator` 硬门禁失败（原文件不变）；**WS_SAVE_CONFLICT**（磁盘≠基线且未 override，原文件不变） | DOCX 2.0 唯一保存主链、SM-DOC-01 SaveConverting、BR-DOC-DATA-002、BR-WS-OBS-001 |
| `doc.open_for_edit`（历史遗留兼容） | DocRef（`b-docx`） | 历史 DOCX 1.0 HTML 编辑模型（仅保留用于读取旧版 HTML 快照迁移兼容，不再作为 BDocx 常规打开主链） | 拒绝非 BDocx；convert_failed | 历史兼容（DOCX 2.0 已切轨至 `doc.open_ooxml_package`） |
| `doc.restore_edit_media`（历史遗留兼容） | DocRef、规范 HTML、持久快照 baseline | 仅用于旧版 HTML 快照恢复时的媒体目录重建与授权 | `DOC_IMAGE_MEDIA_RESTORE_CONFLICT`；`DOC_IMAGE_RESOURCE_MISSING` | 历史兼容 |
| `doc.import_project_image` | 活动 BDocx DocRef、baseline，以及三选一人工来源：系统拖放绝对 sourcePath、项目文件树规范相对 sourcePath、剪贴板 sourceName+PNG/JPEG base64 data URL | 受控项目 assetId/sourcePath/sourceHash + baseline mediaRef/显示授权；受控根内复用，否则复制到首个配置图片根的 `imported/` | 来源多选/缺失、相对路径越界、data URL 类型/编码无效、非普通文件/符号链接/空文件/超限/扩展名与 PNG/JPEG magic 不匹配/复制失败明确拒绝 | BR-DOC-DATA-002；BR-WS-DATA-001；源文件不移动、不删除、不改写；data URL 不进入 LogicalState |
| `doc.materialize_project_image`（内部服务） | workspace root、项目相对路径、预期 SHA-256、BDocx baseline | baseline 媒体目录内稳定 mediaRef + 已验证来源元数据 | `DOC_PROJECT_IMAGE_INVALID/CHANGED`；越界/符号链接/格式或 magic 不匹配 | BR-DOC-DATA-002；BR-WS-DATA-001；TERM-ED-008 |
| `doc.save_from_edit`（已退役） | — | 已于 2026-11-26 DOCX 2.0 彻底切轨退役，不再承担 BDocx 编辑保存角色 | — | 已由 `doc.save_ooxml_package` 取代 |
| `doc.get_style_report` | DocRef（b-docx） | 独立取得同一转换逻辑的四方对齐五档报告：实际命中特性、`fontSubstitutions`、受保护复杂 OOXML 统计、颜色/单元格底纹/图片恢复计数及风险告知 | `DOC_EDIT_COLOR_PROCESS_FAIL`；`DOC_EDIT_CELL_SHADING_PROCESS_FAIL`；`DOC_IMAGE_OOXML_INVALID`；OOXML 解析错误 | TERM-DOC-001 StyleSubset；TERM-DOC-005 TableCellShading；用户可知 |

> 结构化投影（BDOCX-STRUCTURED-EDIT-PROTOCOL-01）是 `doc.open_for_edit` 的**只读附加字段**，不是装载真值：
> 未请求时不返回，请求时与 `html`、`page_setup`、`baseline`、`style_report` 同次产出且不改变这些字段。
> 投影以**编辑器语义**取值（`lineHeight: "1.50"`、`marginLeft: "12pt"`、`backgroundColor: "#FFE699"`、
> `fontSize: "12pt"`），与 ED `BlockIdExtension` 全局属性同名同值；`blockId` 原样透传 `block_backfill`
> 注入的会话内锚（每次打开重新生成，跨打开不稳定），`docxIndex` 为 OOXML 正文来源索引。
> 投影由读取侧**原生块**直接产出（打开链一次读取同时得到 HTML 与块），不再二次解析编辑 HTML；
> 会话内 `blockId` 由编辑器装载时生成，不进入投影（HTML 路径的 id 由 `block_backfill` 注入，两者不互通）。
> 契约版本只允许增量字段；内容指纹尚未纳入，补齐前不得以投影替代 `html` 作为装载输入。
> 受保护对象（文本框/修订/批注）除 `protectedKind` 外还输出 `protectedLayout`（盒样式 + 行 + 片段）
> 与 `revisionModel`，供编辑器重建只读节点；受保护的「非文本布局」对象仍只有类型，装载侧保持失败关闭。
> 封面输出 `cover { pageBreak, owned, lines[{field?, editable, tag, style, text, runs}] }`：
> `owned=true`（Binder 生成）时编辑器行内可承载格式，保存整块重生成 SDT；`owned=false`（Office 导入）
> 维持按行文本补丁、样式字节保留。未改动的封面在保存时保持字节不变。
> 投影不读盘、不物化媒体、不进入保存链。

> md 不经 DOC（编辑模型原生格式，ED 直载）；docx 往返中 `block_backfill` 分配会话级 `data-block-id` 并结合 `data-docx-index` 驱动 `native_docx` 手术式 Patch（未改动块与受保护复杂 OOXML 节点 100% 字节级无损保留）。
> 保存时 HTML 的 `data-binder-cell-shading` / `background-color` 接受 `#RRGGBB` 与基于主题色的映射，由 `native_docx` 物化为 `<w:shd>`；重开时恢复显式纯色与 `w:themeFill` 主题色填充。渐变、图案与嵌套表格计入未恢复统计。
> 图片 HTML 以相对 `src` + `data-binder-media-src` 为稳定身份；`asset://` 仅是 ED 显示投影，不得进入保存输入。
> `native_docx` 区分独立图片段落（`<w:p><w:r><w:drawing>`）与行内图片（`<w:r><w:drawing>`），不再使用历史 `BINDER_IMAGE_LAYOUT_` 文本标记走私或 `Pandoc stderr`；浮动/绝对定位仍不受支持。保存端按 HTML 图片顺序核对最终 OOXML 图片数、嵌入媒体 SHA-256、显式宽高对应的 `wp:extent` 及独立图片段落 `w:jc`，任一不一致均在原文件覆盖前失败。
> 代理插入的项目图片同时保留 workspace 相对来源与 SHA-256。缓存缺失时
> `doc.restore_edit_media` 先按该来源/hash 重建，再检查原 baseline DOCX；来源文件永不因文档图片
> 删除而删除或改写。保存转换成功后，当前 HTML 实际引用的普通媒体文件会复制到新 baseline 的隔离
> 媒体目录并重新授权；前端按文档记录该本地显示目录，工具结果与模型上下文只携带稳定 mediaRef，
> 不暴露本地绝对缓存路径。
> 本地拖入图片的绝对路径只作为本次系统授权输入。持久文档只保存受控项目相对 sourcePath、SHA-256
> 与稳定 mediaRef；重复内容复用既有导入资产，撤销文档插入不回收项目资产。

## §3 预览与导出链（PRV-VIEW 消费 / BR-DOC-DATA-002）

| 能力 / 命令 | 参数（语义） | 结果 | 特有错误 | 归属 |
|---|---|---|---|---|
| 原生预览能力（前端 GenOffice 原生 + Rust calamine） | DocRef（docx / pptx / xlsx / xls / pdf） | 只读渲染（前端 DOM 纸张 / 幻灯片画布 / 表格组件） | `PRV_UNSUPPORTED`（旧版二进制 .doc/.ppt 声明不支持并引导「本地打开」） | 前端原生预览引擎 + `prv.table_data` |
| `prv.export`（纯 Rust 导出） | 源路径、目标格式（`md` / `txt` ↔ `docx`） | 导出文件落地在 workspace 内（零 Pandoc） | `PRV_EXPORT_UNSUPPORTED`（PDF 导出已收敛至打印；旧版二进制格式不支持直接导出） | 纯 Rust DOC 导出链 |

> 预览链与编辑链**完全分离**：原生预览与导出失败不影响编辑链，反之亦然（BR-DOC-DATA-001）；
> 音视频不经 DOC（PRV 系统解码，A-PRV-M-T-01 §2）。预览为单次无状态呈现。

## §4 跨模块对接小结（仅索引）

| 环节 | 调用 | 文档 |
|---|---|---|
| docx 装载/重启恢复 | `ed.open_session(docx)` → `doc.open_ooxml_package` → `src/docxEngine/` 零 HTML 解析（继承 `w14:paraId` + `customXml/binder-anchors.xml` 稳定 `blockId`）；仅遗留旧 HTML 快照兼容 `doc.restore_edit_media` | A-ED-I-P-01 §2 / SM-DOC-01 §3 |
| docx 落盘 | `pmToDocxPatch` 零 HTML 外科写回 → `doc.save_ooxml_package`（`is_bdocx` + `ooxml_validator` 硬门禁 + WS baseline guard 与原子落盘） | A-WS-I-P-01 §3 / SM-DOC-01 §3 |
| 原生预览 | PRV 前端渲染（DOCX / PPTX / 媒体）+ `prv.table_data`（表格） | A-PRV-M-T-01 §2 |
| 导出 | PRV `prv.export` → 纯 Rust DOC 引擎执行 `md/txt↔docx` 互转（PDF 收敛至打印） | A-PRV-M-T-01 §3 |

## §5 测试与验收

- `doc.create_draft(overwrite=false)` 对原生 `.docx` 创建/直接打开草稿（不静默覆盖，拒套娃）；`doc.open_for_edit`/`doc.save_from_edit` 强校验 `is_bdocx`、成功装载 + 四方对齐报告与只读保护统计、失败 OpenError 会话不建立；真实 Word/WPS OOXML 样本往返断言覆盖必需样式/表格/列宽/Callout/SDT/OMML/页面设置/图片；图片缓存重启恢复、资源缺失、越界引用、图片计数下降、文档流顺序和删除结果均有定向测试；转换失败时原文件不变；双链分离；`prv.export` 纯 Rust 测试通过；X-SEQ-004（除 DOC 与 PRV 原生只读预览外无二进制转换入口，静态可查）；会话级 `block_backfill` 兜底注入；与 ED/WS/PRV 联调。

## §6 债务与盲区

- Pandoc、`FontPlan`、LibreOffice、`reference.docx` 与 `preserve-styles.lua` 已按 `DOCX-NATIVE-ALIGNMENT-01` 纳入退场切割计划，零外部工具探测或兜底。
- 旧版二进制格式（.doc / .ppt）明确不支持，不进入 DOC 转换链。
- 当前告知形态为 ED 状态栏的“样式提示：N”与缺字替代/受保护节点只读徽标；完整报告面板仍可作为后续产品增强。

## 页面布局替换接口（2026-11-10）

`doc.open_for_edit.page_setup.layout` 为 schemaVersion=1 的分节载荷，含有序 sections、来源范围、纸张 twips、首页/奇偶页规则、页码规则和页眉页脚变体。载荷同时提供文档默认 typography 与分栏间距。复杂页眉页脚对象修改返回 DOC_LAYOUT_PAGE_OBJECT_PROTECTED，不能将其静默改成纯文本。根层扁平字段只作旧输入迁移；新界面通过当前节投影读写。版本不支持或分节边界冲突时拒绝保存，原文件不变。

`doc.restore_edit_media` 仅在请求 baseline 与来源文件一致时返回 `page_setup`，用于旧快照迁移，不以磁盘正文替换编辑内容。`doc.save_from_edit` 在落盘前校验最终布局，成功回传 baseline、page_setup 与 source_anchors（blockId → 新文件块位置）。调用方只更新来源映射与布局基线，不重建正文或 blockId；后续保存用该映射适配来源索引。映射随版本化快照保存。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-12 | v1.0 | 初版（实现前置件，文档往返面）：DOC 接口协议——编辑链 3（open_for_edit 装载+子集告知、save_from_edit 往返落盘 WS、get_style_report）、预览链 1（render_preview docx/Excel/PPT→PDF，与编辑链分离）、§4 跨模块对接索引（ED/WS/PRV）；X-SEQ-004 二进制转换唯一入口固化；零新增注册项；债务（版本/往返实测/Excel·PPT 保真/告知形态延后） |
| 2026-07-21 | v1.7 | 审计修正：移除不存在的公开 `doc.render_preview`，唯一公开预览入口统一为 `prv.preview`，DOC 只提供内部转换能力；预览错误细分为工具无效、headless 启动、字体覆盖与转换失败；五档样式报告标注为 PI-DOC-02 的目标接口，`doc.get_style_report` 在完成前不得调用。 |
| 2026-06-24 | v1.1 | 编辑链 command 实现接线（代码同步）：`doc.open_for_edit`（docx → 可编辑 HTML，经 doc/edit_chain.rs docx+styles + preserve-styles.lua，回 baseline 供冲突保护）、`doc.save_from_edit`（编辑 HTML → docx --reference-doc reference.docx → WS save_atomic 原子落盘 + 外部变更保护）已注册 lib.rs 并路由；处理逻辑对齐旧项目 binder-project（HTML 而非 markdown，承载样式子集「部分支持」层）；资源 reference.docx/preserve-styles.lua 入 bundle.resources。data-block-id 注入兜底（BR-DOC-DATA-003）与样式子集告知（get_style_report）+ extract-media 图片接入为实现期续接（A 类）；前端 docx→TipTap 编辑流接 doc.* command |
| 2026-06-24 | v1.2 | 编辑器扩展集对齐（格式修复，代码同步）：docx→HTML 的样式子集需编辑器对应 TipTap 扩展解析为「成熟文本块」，否则内联 style/颜色/字号/表格在编辑器显示为生标记。按旧项目补齐扩展集 ↔ 三级子集映射：必需子集（对齐 TextAlign / 下划线 Underline / 基础表格 Table* / 嵌入图片 Image）、部分支持（颜色 TextStyle+Color / 字体 FontFamily / 字号 FontSize 自定义扩展）、增强（高亮 Highlight / 上下标 Sub·Superscript）；StarterKit 禁 v3 自带 link/underline 避重复；前端 src/components/ed/extensions（index.ts + FontSize.ts）。待续：原生 docx「预览→编辑建草稿」流程与 草稿/生成docx 直编辑流程（旧版成熟链路） |
| 2026-06-24 | v1.3 | docx 成熟编辑流程接线（旧版链路，代码同步）：新增 `doc.create_draft`（原生 docx → 同目录 `{stem}.draft.docx` 副本，守界）。流程区分按文件名——**原生 docx（非 *.draft.docx）点击 → 只读 PDF 预览**（PrvPanel「创建草稿进行编辑」按钮 → create_draft → openDoc 进编辑模式）；**草稿/生成 docx（*.draft.docx）点击 → 直接编辑**（FileTreeNode 路由 + isDocxEditable 草稿专属）。对齐旧项目 create_draft_docx + DocxPdfPreview 成熟逻辑。前端：docService.createDocxDraft/isNativeDocxPreview、FileTreeNode 原生预览·草稿编辑、PrvPanel 编辑按钮 |
| 2026-07-12 | v1.4 | 三态实现回写：`doc.save_from_edit` 签名补加载基线与 override；保存结果回新基线哈希字符串；转换成功后仍经 WS 保存前 baseline guard 与原子落盘，冲突返回 `WS_SAVE_CONFLICT` 且原 docx 不变 |
| 2026-07-21 | v1.5 | DOC-BUNDLED-RUNTIME-01：补充工具运行时契约——转换接口仅调用 resource_dir 内经 manifest 校验的 Pandoc/LibreOffice；设备本地工具不再是候选路径，并登记 LO 字形回退与稳定构建的未闭合发布债务。 |
| 2026-07-21 | v1.6 | DOC-LO-RELIABILITY-FONT-PLAN-01：扩充样式告知为五档能力矩阵；预览失败语义纳入 headless/缺字诊断；记录 LO 内部确定性字体修复路径与暂缓平台矩阵。 |
| 2026-07-27 | v1.8 | DOCX-COLOR-ROUNDTRIP-01：注册 `doc.get_style_report`；`doc.open_for_edit` 回同次 `style_report`；明确文本颜色的 OOXML 恢复统计与 ED 状态栏风险告知。 |
| 2026-07-28 | v1.9 | BDocx TableCellShading：样式报告增加 `cell_shading_recovery`；锁定 HTML 标记到 OOXML `w:shd`、重开恢复、未恢复计数和 `DOC_EDIT_CELL_SHADING_PROCESS_FAIL` 错误语义。 |
| 2026-07-28 | v1.10 | BDOCX-IMAGE-MEDIA-FOUNDATION-01：新增 `doc.restore_edit_media`；`open_for_edit`/样式报告增加图片实例、资源、尺寸恢复统计；`save_from_edit` 锁定 baseline 媒体目录、资源/路径/Pandoc 警告/OOXML 图片数门禁与明确错误。 |
| 2026-07-28 | v1.11 | BDOCX-IMAGE-INTERACTION-01：图片保存契约补文档流顺序和删除结果；明确 data-display 不持久、浮动/绝对定位不支持，并增加真实往返排除断言。 |
| 2026-07-29 | v1.12 | BDOCX-IMAGE-AGENT-EDIT-01：新增项目图片内部物化契约与来源/hash 草稿重建；明确稳定 mediaRef、越界/格式/magic/哈希错误和项目源文件保护。 |
| 2026-07-29 | v1.13 | BDOCX-IMAGE-ADVANCED-AGENT-OPS-01：`save_from_edit` 图片门禁从计数扩展为实例数、媒体内容与顺序、`wp:extent` 及独立图片段落 `w:jc` 核验；失败继续保持原 DOCX 不变。 |
| 2026-07-29 | v1.14 | BDOCX-IMAGE-COMPOSITE-IMPORT-01：新增 `doc.import_project_image`，锁定受控根复用/原子复制、格式 magic、大小、SHA-256、去重、源文件保护和 baseline 媒体物化。 |
| 2026-11-06 | v1.15 | DOC-PRV-LO-REMOVAL-01：全面剥离 LibreOffice 依赖，PRV 预览收敛至前端原生（DOCX/PPTX）与 Rust calamine 表格，导出 PDF 收敛至打印，声明旧版 .doc/.ppt 不支持。 |
| 2026-07-30 | v1.15 | BDOCX-IMAGE-COMPOSITE-IMPORT-01 人工入口闭合：`doc.import_project_image` 同时接受系统绝对路径、项目文件树规范相对路径或剪贴板 PNG/JPEG data URL；所有来源统一做大小、magic、哈希、去重和原子复制。 |
| 2026-11-07 | v1.16 | DOCX-NATIVE-ENGINE-01：`doc.open_for_edit` 与 `doc.save_from_edit` 全面接入纯 Rust native_docx 原生 OOXML 手术式 Patch 引擎；闭合 blockId 往返保留（未改动块 100% 字节级无损保留）；支持单元格主题底纹（w:themeFill）与字符高亮底色双向往返。 |
| 2026-11-13 | v1.21 | BDOCX-STRUCTURED-EDIT-PROTOCOL-01 A：封面改为行模型（`cover.lines`，含 `owned` 与行内 `runs`）；Binder 生成的封面可编辑并整块重生成，Office 导入封面保留按行文本补丁；未改动封面保存时字节不变 |
| 2026-11-13 | v1.20 | BDOCX-STRUCTURED-EDIT-PROTOCOL-01 S7b-2：投影为受保护对象增加 `protectedLayout`（盒样式/行/片段）与 `revisionModel`，编辑器适配器据此重建只读节点；受保护「非文本布局」对象仍失败关闭 |
| 2026-11-13 | v1.19 | BDOCX-STRUCTURED-EDIT-PROTOCOL-01 S8：投影改由读取侧原生块直接产出（打开链一次读取同时得到 HTML 与块），不再二次解析编辑 HTML；明确会话内 blockId 不进入投影 |
| 2026-11-13 | v1.18 | BDOCX-STRUCTURED-EDIT-PROTOCOL-01：`doc.open_for_edit` 新增可选 `projection` 只读结构化投影（`schemaVersion=1`，编辑器语义取值、块身份与来源索引显式化），默认关闭且不改变既有字段；明确投影在标题行内样式与内容指纹补齐前不得替代 `html` 作为装载真值 |
| 2026-11-09 | v1.17 | DOCX-NATIVE-ALIGNMENT-01：补齐 `doc.create_draft(overwrite=false)` 防静默覆盖/禁套娃契约、`is_bdocx` 开存强校验、`app_data_dir/doc-runtime/` 临时目录收敛、纯 Rust `prv.export`（`md/txt↔docx`，零 Pandoc）、受保护复杂 OOXML 节点锁定、Callout/SDT/OMML/PageSetup/列宽及原生 `<w:drawing>` 块/行内图片契约，移除历史 Pandoc/LO 残留表述。 |

| 2026-11-10 | layout-v1 | 同步经人类确认的页面语义、来源映射和布局失败接口 |
| 2026-11-27 | v1.22 | 文档对齐同步：登记 DOCX 2.0 唯一开存主链 `doc.open_ooxml_package` 与 `doc.save_ooxml_package`（含 `w14:paraId` + `customXml/binder-anchors.xml` Block ID 持久继承与 `ooxml_validator` 硬门禁），标明 `doc.save_from_edit` 已退役、`doc.open_for_edit` / `doc.restore_edit_media` 降为历史遗留兼容，消除与 `A-DOC-M-D-01/S-01/T-01` 的直接矛盾。 |

`doc.save_from_edit` 的 `revision_blocks` 以段落 blockId 为键返回处理修订后从新文档投影的段落 HTML。普通保存返回空映射。处理修订时要求磁盘基线与加载基线一致，冲突返回 `DOCX_REVISION_BASELINE_CHANGED`。
