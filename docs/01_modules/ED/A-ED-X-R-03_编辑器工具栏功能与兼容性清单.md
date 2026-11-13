---
文档编号：ED-X-R-03
文档状态：A
负责模块：ED
文档职责：编辑器工具栏的 L3 功能盘点与兼容性审计——登记两行分组、格式/状态适配、对象就近工具、实现入口、当前验证证据与 BDocx 转换风险；不替代 A-ED-M-T-01 中的 RULE/CHAIN SSOT
上游约束：A-ED-M-T-01_编辑器技术设计.md（ED-EDIT、BR-ED-DATA-001/003/007、格式边界）、A-ED-M-D-01_编辑器功能需求描述.md（REQ-ED-001~009）、A-SYS-I-P-04_BDocx代理编辑能力协议.md、src-tauri/resources/bdocx-agent-capabilities.json（当前 BDocx 往返等级）
直接承接：产品设计、前端实现和验收以本文核对“入口是否存在”和“能否安全往返”；具体转换实现与最终格式能力仍以 DOC/PRV 文档及能力清单为准
使用边界：本文对照 `src-tauri/resources/bdocx-agent-capabilities.json`（当前 `1.6.0`）记录当前真实实现与 `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 收口目标；“已实现”仅表示编辑器存在交互入口，不等价于 DOCX 往返保真；未通过真实 Word/WPS OOXML 往返测试闭环的特征不得标为 `verified`；不新增 RULE/CHAIN/CONSTRAINT/TERM
变更要求：每次新增、隐藏、重构或移动工具栏入口，或 BDocx capability manifest 的 roundtripTier 变化时，同步更新本文、A-ED-M-T-01 §3.2、A-SYS-I-P-04 与 capability manifest；涉及 DOCX 转换等级时须以真实 OOXML 往返测试与 DOC 模块证据为准
治理成熟度：draft
---

# 编辑器工具栏功能与兼容性清单

> **2026-11-12 布局说明**：生产工具栏已由两行常驻行升级为「顶部快速动作 + 居中 5 标签 + 可展开 WPS 式分区带」（ED-X-D-01）；本文 §1/§3/§4 的“两行工具栏”描述仅保留为历史能力盘点。当前信息架构、格式可见性与预览工具栏以 **A-ED-X-D-01_编辑器工具栏与状态栏决策.md** 为准。

## §1 目的与读法

工具栏保持两条常驻行：第一行是**编辑器级工具**，第二行是**文档级工具**。图片和表格不占用第三行，
而是在选中对象附近显示临时工具组。窄窗口时各行横向滚动，工具组内部以菜单展开，避免压缩正文区。
每个已打开的菜单在鼠标指针或键盘焦点进入菜单外部时自动关闭；菜单内部的输入、色板和格式操作不触发关闭。

本文把“是否能点击”与“能否安全保存、重开或转换”分开记录：

| 状态 | 含义 |
|---|---|
| 已实现 | 当前 UI 已有入口，命令已接入编辑器。 |
| 已验证 | BDocx capability manifest 标记为 `verified`，或现有转换测试有明确往返证据。 |
| 待验证 | manifest 为 `required_pending`；可编辑，但 DOCX 保存、重开或导出仍需专项回归。 |
| 尽力而为 | manifest 为 `best_effort`；允许使用，但字体替代或格式归一化可能改变结果。 |
| 不支持 | manifest 为 `unsupported`；当前 UI 若仍暴露，只能视为会话内编辑，不应承诺保存/重开/导出后保留。 |
| 不提供 | 当前产品没有安全入口，或明确在范围外。 |

`BDocx` 指当前 DOCX 编辑会话（`editFormat=html`）；`HTML` 指 `.html` 文件编辑会话；Markdown 可在富文本视图与源码视图间切换。

## §2 状态与格式适配总览

| 编辑状态 | 第一行 | 第二行 | 核心边界 |
|---|---|---|---|
| 纯文本（`.txt` 等） | 保存、查找替换、跳转行号、统计、导出 DOCX/HTML/Markdown/PDF、缩放 | 无功能标签；默认收起静态审阅工具，顶部“工具”展开 | 仅展示可在纯段落文档生效且内容可保存的审阅/导航工具；文字级样式和引用/代码块/分隔线不展示。 |
| Markdown 富文本视图 | 第一行完整；可切源码；查找替换作用于 ProseMirror 文档；定位按内容块 | 样式、文字、段落、列表、插入；仅显示可由 Markdown 子集表达的文字能力 | 保存前必须通过 Markdown Codec；源码视图优先展示磁盘原文；受保护源码自动进源码视图并给明确错误。 |
| Markdown 源码视图 | 第一行完整；查找替换与跳转按真实行号；顶部“富文本”可切回；审阅工具默认收起 | 无功能标签 | 源码是此视图的直接编辑面；先解析回富文本成功才切换，失败保留源码并提示。 |
| BDocx（EditDraft `*.draft.docx` 与 Binder 新建 `.docx`；不含旧版 `.doc` 与未转草稿的原生 `.docx`） | 第一行完整；分页出现时显示真实计算页码与页码导航；可经纯 Rust `prv.export` 导出 Markdown/纯文本 | 样式、文字、段落、列表、插入（含图片选择器/表格/分页符/Callout/封面/目录/公式）、页面设置与本地视图偏好（严格分区）、以及对象就近工具 | 当前真实保真以 `manifest 1.6.0` 为准，`DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 经 Word/WPS 往返实测后统一升档；OOXML 页面设置（`pgSz`/`pgMar`/`cols`/`background`/简单页眉页脚/水印）与本地视图偏好（标尺/网格/格式标记/深色纸张，`edViewPrefsStore`）严格分离；`data-docx-protected` 块呈只读锁定。 |
| HTML 文件 | 保存、导出 DOCX/Markdown/TXT/PDF、打印占位 | 富文本菜单（不含 BDocx 页面设置） | 保存为当前支持的 HTML 表达；导出经 `prv.export` 互转；外部复杂 CSS/HTML 不在保真承诺内。 |
| 预览模式（PRV 只读） | 只读徽标；`[创建编辑草稿 / 打开编辑草稿]`（仅原生 `.docx`，过渡入口）、缩放、`[本地打开]` | 不适用 | 预览纯只读（`BR-PRV-DATA-001`）；**不提供导出/打印**；草稿入口在文件树/标签页覆盖后移除；不提供关闭工具（TabStrip 标签 × 承担）；旧版 `.doc`/`.ppt` 显式不支持并引导 `[本地打开]`。 |

## §3 第一行：编辑器级工具

| 分组/工具 | 当前逻辑 | 适用状态 | 实现情况与限制 |
|---|---|---|---|
| 内容宽度 | 窄 600 / 标准 720 / 宽 880 / 适应窗口；按文档记住 | HTML/Markdown/TXT（含源码） | 默认 720 软最大宽度；源码与富文本共用；不写文件、不产脏态；DOCX 使用纸张设置。 |
| 保存 | 触发当前活动编辑器的受控保存处理器，并反馈保存中/成功/失败 | 全部 | 已实现；经 ED→WS 保存路径，不直接写磁盘。导出前必先保存。 |
| 撤销 / 重做 | TipTap `undo` / `redo`；不可执行时禁用 | 全部 | 已实现；只影响当前编辑会话。 |
| 查找 / 替换 | 查找下一处、替换当前、替换全部；富文本经 ProseMirror transaction，源码视图直接修改源码文本 | 全部 | 已实现；查找按文本匹配，不提供正则、大小写、全词或跨文档搜索。 |
| 定位 | 纯文本与 Markdown 源码按行号；富文本按顶层内容块（界面称“段落”） | 全部 | 已实现；富文本不承诺按视觉折行定位。 |
| 页码导航 | 上一页、下一页、下拉选择页；仅在分页缝存在时出现 | 有分页呈现时 | 已实现；是滚动定位，不写入 LogicalState，也不生成 Word 字段；画布页间分界显示真实分页页码（`DOCX-NATIVE-ALIGNMENT-01` 修复硬编码第 1 页缺陷）。 |
| Markdown 源码/富文本 | 在 Markdown 富文本与源码视图间切换 | Markdown | 已实现；解析失败或不支持语法时保留源码保护路径。 |
| 导出 | DOCX/HTML/Markdown/TXT 互转；PDF 走系统打印 | 全部编辑格式 | `prv.export` 纯 Rust 以 DOCX 为保真中介；HTML 先取 `<body>` 片段；PDF 打开系统打印供“存储为 PDF”。 |
| 打印 | 不在编辑器提供 | — | 不提供；仅只读预览成功后的 PRV 流程可打印，避免打印未保存内容或编辑壳。 |
| 缩放 | 50%–200%，10% 步进，默认 100% | 全部 | 已实现；CSS 纯呈现缩放，不改文档内容、不产生脏态。 |

## §4 第二行：文档级工具与分组

### 4.1 样式与文字

| 分组 | 工具 | Markdown 富文本 | BDocx / HTML | 当前真实基线（manifest 1.6.0）与对齐目标 |
|---|---|---:|---:|---|
| 样式 | 正文、标题 1–6、Title/Subtitle | 已实现 | 已实现 | BDocx `heading` 为 `verified`；Title/Subtitle 与样式继承在 Phase 2–5 纳入 Word/WPS 语料回归矩阵。 |
| 文字 | 加粗、斜体、删除线 | 已实现 | 已实现 | `bold` 为 `verified`；`italic` 当前 `required_pending`、`strike` 当前 `unsupported`，Phase 2–5 完成 `native_docx` 双向往返实测后统一对齐。 |
| 文字 | 行内代码 | 已实现 | 按清单对齐 | 当前 `manifest 1.6.0` 标 `unsupported`；Phase 2–5 若实现纯 Rust `w:rStyle`/等宽往返并实测通过则开放，否则隐藏/受限。 |
| 文字 | 下划线 | 不显示 | 已实现 | 当前 `manifest 1.6.0` 标 `required_pending`，Phase 2–5 往返实测闭环后升 `verified`。 |
| 文字 | 文字颜色 | 不显示 | 已实现 | BDocx `text_color` 为 `verified`；颜色入口归入“文字”，不再单独建“颜色”分组。 |
| 文字 | 文字背景（取色器） | 不显示 | 已实现 | **当前 `manifest 1.6.0` 标 `unsupported`**，正由 `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 将标准 16 色 `<w:highlight>` 与 `<w:rPr><w:shd>` 往返纳入 Word/WPS 实测闭环；UI 为同款取色器。 |
| 文字 | 上标 / 下标 | 不显示 | 已实现 | 当前 `manifest 1.6.0` 标 `unsupported`，Phase 2–5 纳入 `w:vertAlign` 往返实测闭环后对齐。 |
| 文字 | 字号 / 字体 | 不显示 | 已实现 | BDocx 当前为 `best_effort`；本地字体库枚举（CoreText）+ 引号规范化；缺字或替代时经 `fontSubstitutions` 向用户明示。 |
| 文字 | 格式刷（`formatBrush`） / 清除格式 | 已实现 | 已实现 | **Phase 2–5 必修项（裁决 2.3）**：修复 `formatBrush` 对标题失效问题并保留段落边距与边框；清除格式保留段落结构。 |

### 4.2 段落、列表、插入、公式与页面设置

| 分组 | 工具 | Markdown 富文本 | BDocx / HTML | 当前真实基线（manifest 1.6.0）与对齐目标 |
|---|---|---:|---:|---|
| 段落 | 左/中/右/两端对齐、行距、段间距、首行/左右缩进、底边框/底纹 | 不显示 | 已实现 | `paragraph_align` 当前 `required_pending`，Phase 2–5 将 `align`/间距/缩进/底边框/底纹统一纳入真实 OOXML 往返实测并升档。 |
| 段落 | 引用、代码块、分隔线 | 已实现 | 已实现 | Markdown 为已定义子集；BDocx 代码块与分隔线在 Phase 2–5 明确分层级与往返证据。 |
| 列表 | 无序 / 有序列表 / 任务列表 / 升降级 | 已实现（任务列表仅 MD） | 已实现 | BDocx `ordered_list`/`unordered_list` 当前 `required_pending`，Phase 2–5 补齐实测；非列表项禁用缩进误伪装。 |
| 插入 | 链接 | 已实现 | HTML 可用 | 当前 `manifest 1.6.0` `link` 为 `unsupported`，Phase 2–5 完成 `<w:hyperlink>` + `_rels` 往返实测后同步开放。 |
| 插入 | 图片 | URL 提示 | HTML / BDocx 已实现＋Phase 2–5 增强 | BDocx 图片拖入/粘贴与资源往返为 `verified`；**Phase 2–5（5A）新增工具栏工作区图片选择器**（调用 `doc.import_project_image`），仍禁用不受控路径/Data URL。 |
| 插入 | 表格（3×3 / 扩展矩阵） | 已实现 | 已实现 | `basic_table` 当前 `required_pending`；**Phase 2–5（Q3=3A）补齐 `colwidth ↔ tblGrid/tcW` 双向写回**及真实 OOXML 往返测试闭环。 |
| 插入 | **边框底纹框（Callout）**（原「文本框」） | 不显示 | **Phase 2–5 重构** | **裁决 2.1（2a）**：由「文本框」更名为 Callout，双向映射 4 边 `<w:pBdr> + <w:shd> + <w:ind>` 与 `marginRight`/`indent_right_twips`；外来 `<w:txbxContent>`/`<v:textbox>` 以 `data-docx-protected` 只读锁定。 |
| 插入 | **文本框（Binder 新建浮动文本框）** | 不显示 | **2026-11-13 新增** | Binder 创建的文本框以 VML `<w:pict><v:shape>` + `<w:textbox>`/`<w:txbxContent>` 写入，`position:absolute` 相对页面浮动；重开后可编辑框内普通文字并由受保护文本 patch 写回 `w:t`。外来任意 `<w:txbxContent>`/`<v:textbox>` 仍只读保护。 |
| 插入 | **封面页 / 生成目录（TOC）** | 不显示 | **Phase 2–5 真实化** | **裁决 2.1**：封面页通过 `<w:sdt>` + `<w:sectPr><w:titlePg/></w:sectPr>` 声明（移除硬编码 `"等线 Light"`）；目录通过 `TocBlock` + `<w:sdt>` + `TOC \o "1-3" \h \z \u` + `TOC1..9` 双向映射。 |
| 插入 | **数学公式（MathNode）** | 不显示 | **Phase 2–5 新增** | **裁决 2.2（2d）**：TipTap `MathNode` 双向映射 `<m:oMath>`（OMML ↔ LaTeX），离线本地渲染。 |
| 页面设置 | **纸张 / 页边距 / 分栏 / 页面背景 / 简单页眉页脚 / 水印** | 不显示 | **Phase 2–5 OOXML 双向** | **Q3 = 3A**：真实写入与读取 `w:pgSz`/`pgMar`/`cols`/`background`/简单 `header*.xml`/`footer*.xml`/水印，与下方本地阅读偏好严格分区。 |
| 视图偏好 | **标尺 / 网格线 / 格式标记 / 深色纸张** | 不显示 | 已实现（仅本地 `edViewPrefsStore`） | 严格限定为编辑器本地视图偏好，不写入 DOCX XML，并在工具栏与「页面设置」清晰区隔。 |
| 保护块 | **受保护复杂 OOXML 节点**（修订/批注/脚注/Arbitrary 文本框/SmartArt） | — | **Phase 2–5 只读锁定徽标** | **5B**：携带 `data-docx-protected` 呈现只读锁定徽标且禁止改写，保存时 100% 字节旁路保留。 |

## §5 选中对象就近工具

### 5.1 图片工具组

| 工具 | 出现条件 | 当前状态 | 兼容性/保护边界 |
|---|---|---|---|
| Alt 文本 | 已选中图片 | 已实现 | 编辑图片属性；应以保存重开实测为准。 |
| 恢复原始宽度 | 已选中且有显式宽度 | 已实现 | 图片 width/height 复位。 |
| 左/中/右对齐 | **独立图片段落** | 已实现 | 直接修改承载段落 `textAlign`；BDocx image layout 已验证。混排图片禁用。 |
| 上移 / 下移 | 可在文档流移动的独立图片 | 已实现 | BDocx image move 已验证；混排图片禁用，防止破坏同段文字。 |
| 删除 | 已选中图片 | 已实现 | BDocx image delete 已验证；删除文档实例，不删除项目源图片文件。 |
| 本地替换图片 | — | 不提供 | 尚无复用受控导入、媒体身份和基线校验的完整 UI 链；不得以本地路径或 Data URL 直接替换 `src`。 |

### 5.2 表格工具组

| 工具 | 出现/启用条件 | 当前状态 | BDocx 往返等级 |
|---|---|---|---|
| 插入行/列、删除行/列、表头行、上下移动 | 当前选中表格，按 capability 启用 | 已实现 | `basic_table` 待验证。 |
| 单元格底纹 | 当前单元格，按 capability 启用 | 已实现 | verified。 |
| 合并单元格 | 当前为可合并的矩形选区，且 TipTap `can().mergeCells()` 为真 | 已实现 | **merged_cells 不支持**；不能承诺保存/重开/导出保留。 |
| 拆分单元格 | 当前单元格已合并，且 TipTap `can().splitCell()` 为真 | 已实现 | **merged_cells 不支持**；不能承诺保存/重开/导出保留。 |
| 删除表格 | 当前选中表格 | 已实现 | 手工命令；删除后应按当前保存链验证。 |
| 列边界拖拽 / `colwidth` | 拖拽表格列边框 | 已实现（会话）/ Phase 2–5（OOXML 双向） | **Phase 2–5 目标** `colwidth ↔ w:tblGrid/w:tcW` 双向写回（数值列宽/均分列/行高/浮动仍不提供）。 |

## §6 需要收口对齐的风险与一致性清单

| 优先级 | 风险/不一致 | 当前真实表现（manifest 1.6.0） | 用户影响 | `DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 处置 |
|---|---|---|---|---|
| P0 | 四方清单与 UI 工具栏/后端错位 | manifest 1.6.0 将斜体/下划线/对齐/列表/基础表格标为 `required_pending`、删除线/文字背景/上下标/合并单元格标为 `unsupported`，但 `EditorToolbar` 与 `native_docx` 已部分暴露或未完成 Word/WPS 往返实测 | 工具栏暴露与能力清单、代理能力不一致，存在虚假承诺风险 | 经真实 OOXML + Word/WPS 语料往返测试闭环后四方同步对齐；未通过实测项严格按真实等级受控暴露或禁用 |
| P0 | 历史半伪工具按钮与样式耦合缺陷 | 存在「文本框」伪映射 2 边、封面硬编码 `"等线 Light"`、目录假块、格式刷忽略标题及硬编码 `"— 第 1 页 —"` | 导出后与工具栏所见语义不符 | 更名为「边框底纹框（Callout）」并补全 4 边与 `marginRight`、`<w:sdt>` 封面/目录、`MathNode`、修复 `formatBrush` 与真实分页页码 |
| P1 | 页面设置 vs 本地阅读视图偏好混用风险 | `edViewPrefsStore` 与真实 DOCX `pgSz`/`pgMar`/`cols`/`header`/`footer` 边界易混淆 | 用户可能误以为标尺/深色纸张已写入 DOCX | UI 分区清晰隔离，`pgSz`/`pgMar`/`cols`/`background`/简单页眉页脚/水印双向进 OOXML，标尺/网格/格式标记/深色纸张严格留守本地偏好 |
| P1 | 字号、字体为 `best_effort` | 已可编辑 | 字体缺失或替代会改变排版 | 保持 `fontSubstitutions` 提示与本地字体库枚举引号规范化 |
| P1 | 插入图片缺乏工具栏工作区选择器 & 保护块缺只读提示 | 仅支持拖入/粘贴；复杂 OOXML 块无明显只读锁标识 | 用户不易主动选取项目图片或误以为受保护块可编辑 | `5A/5B` 补齐工具栏 `doc.import_project_image` 选择器、`data-docx-protected` 只读锁定徽标与移除旧过渡文案 |

## §7 已知不提供的能力

- 编辑态打印、原生 `blockId` 写入 DOCX XML（维持会话内生命周期，重开经 `block_backfill` 确定性重建）、原生 `.docx` 就地直接编辑。
- 对**外来的**任意浮动文本框（`<w:txbxContent>`/`<v:textbox>`）、修订（`w:ins`/`w:del`）、批注、脚注/尾注、SmartArt 与 VBA 宏的直接编辑（均受 `data-docx-protected` 只读保护并无损旁路保留）。
- 表格的行高、数值列宽输入框、均分列、嵌套表格与复杂艺术边框样式；图片字体文字环绕、裁剪、旋转与远程 URL 直插。
- Markdown 无法无损表达的富文本样式：颜色、高亮、下划线、上标、下标、字体和字号等。
- 查找替换的正则、大小写、全词、跨文档及格式查找。

## §8 当前验证与维护动作

- 已有自动化：`EditorControls.test.tsx`、`EditorExtensions.test.ts` 与 `PrvToolbar.test.tsx` 覆盖两行模式、核心工具命令、扩展持久化与预览工具栏自适应矩阵；`src-tauri` 覆盖 `native_docx` 基础单测。
- 注意事项：`DOCX-NATIVE-ALIGNMENT-01` Phase 2–5 将新增 Callout / SDT 封面与目录 / OMML 公式 / 页面设置 / `colwidth` / `formatBrush` / 分页页码 / 图片选择器 / `data-docx-protected` 保护与 `prv.export` / `@xxx.docx` 提取测试，并以真实 OOXML 语料 + Word/WPS 打开一致性校验作为升档前置门槛。
- 每次工具栏或 capability manifest 变更时，必须同步更新本文、`A-ED-M-T-01`、`A-SYS-I-P-04` 与 `bdocx-agent-capabilities.json`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-08-01 | v1.0 | 首次盘点两行工具栏、对象就近工具、格式状态适配、实现入口和 BDocx 往返风险；明确当前 UI 暴露与 capability manifest 不一致的高风险项。 |
| 2026-08-01 | v1.1 | 工具栏交互完善：登记所有弹出组的外部 pointer/focus 自动关闭语义，以及自动化验证证据。 |
| 2026-08-05 | v1.2 | PRV-TOOLBAR-ADAPTIVE-01：§2 新增预览模式（PRV 只读）适配行——按预览类型自适应的创建草稿/导出/缩放/打印工具集，无编辑命令、不提供关闭工具；登记 PrvToolbar 自动化验证。 |
| 2026-08-05 | v1.3 | ED-FONT-LOCAL-LIBRARY-01：§4.1 字体行更新——本地字体库同步（CoreText 枚举 + 常用子集置顶 + 可用性过滤 + 引号规范化），BDocx 往返 best_effort 不变。 |
| 2026-08-06 | v1.4 | ED-HIGHLIGHT-BACKGROUND-01：§4.1 高亮行更新——高亮收敛为「文字背景」（与文字颜色同款取色器），移除五色预设/清除高亮独立入口；BDocx 不支持口径不变。 |
| 2026-08-06 | v1.5 | ED-TXT-TOOLBAR-01：§2 纯文本行更新——修正此前"纯文本不展示内容编辑工具栏"的误读决策：txt 提供段落组（引用/代码块/分隔线）内容编辑工具栏；仅展示可在纯段落文档生效且内容可保存的段落级结构工具；文字级样式（字体/字号/颜色等）不展示（txt 保存为纯文本不持久化）。随后按人类指示移除段落组前的提示文案（提示语义保留在 §2 核心边界列）。 |
| 2026-08-07 | v1.6 | ED-TOOLBAR-CONTEXTUAL-GROUPS-01 / ED-EDITOR-OPERATIONS-01 实现闭合登记（DOC-SYNC-01）：上下文分组、编辑操作富化与对象就近工具自 v1.0 矩阵起已覆盖，08-05 闭合实现随 EditorControls 自动化验证（EditorControls.test.tsx）；本行补录实现闭合，避免与 A-ED-M-T-01 v1.62 脱节。 |
| 2026-11-07 | v1.7 | DOCX-NATIVE-ENGINE-01：工具栏全面升级为成熟 Office Ribbon 架构（样式预设、文字格式/颜色/底色、段落对齐/缩进/行距/边框、插入表格/底纹/分页符、页面视图/标尺/字数统计）；BDocx 高亮底色、删除线、上下标与段落排版由纯 Rust 原生 OOXML 引擎全面承接高保真往返。 |
| 2026-11-09 | v1.8 | DOCX-NATIVE-ALIGNMENT-01：如实对照 `bdocx-agent-capabilities.json` v1.6.0 与 v1.7 过头声明，完整登记 Phase 2–5 收口项（Callout 更名与 `marginRight`、`<w:sdt>` 封面/目录、`MathNode`/OMML、OOXML 页面设置 vs `edViewPrefsStore` 严格分区、`colwidth`、`formatBrush`、真实分页页码、工具栏工作区图片选择器、`data-docx-protected` 只读锁定徽标与纯 Rust `prv.export`），并以真实 Word/WPS OOXML 往返实测作为升档前置门槛。 |
| 2026-11-12 | v1.9 | ED-X-D-01：布局升级为顶部快速动作 + 5 标签折叠分区带；补充 HTML/Markdown/TXT 格式可见性决策；预览工具栏收敛为只读查看，移除导出/打印，原生 DOCX 草稿入口按 §13 过渡。 |
| 2026-11-13 | v2.0 | 人类补充：HTML 及全部编辑格式增加 DOCX/HTML/Markdown/TXT 互转和 PDF 系统打印；Markdown 源码优先磁盘原文、受保护源码自动进源码视图；源码/TXT 审阅工具默认收起。 |
| 2026-11-13 | v2.1 | 流式格式内容宽度：HTML/Markdown/TXT 默认 720 软最大宽度，支持 600/720/880/适应窗口；源码同宽并支持缩放；按文档本地偏好。 |
