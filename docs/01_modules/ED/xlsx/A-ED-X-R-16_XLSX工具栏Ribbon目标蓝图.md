---
文档编号：ED-X-R-16
文档状态：A
负责模块：ED
文档职责：XLSX 电子表格编辑器工具栏（Ribbon）目标架构蓝图（v1.0 定稿）——6 常驻 + 3 动态上下文标签页最终控件矩阵、方案 C 卡片分组精工 Ribbon 视觉规范（对齐 BDocx ED-X-R-08）、WPS/Excel 表格高频能力对标、Binder AI 原生特色增强、画布空间手柄与浮层规范、已剔除项留痕与分阶段实施路线
上游约束：A-ED-M-D-01_编辑器功能需求描述.md、A-ED-M-T-01_编辑器技术设计.md、A-ED-X-D-01_编辑器工具栏与状态栏决策.md、A-ED-M-D-04_工作簿编辑需求.md、A-SYS-I-P-05_标准XLSX工作簿协议.md、A-VAL-X-V-07_XLSX功能实现矩阵.md
直接承接：BXlsx 工具栏（SheetRibbon / FormulaBar / SheetTabBar）方案 C 卡片精工视觉重构、动态上下文栏（图表工具 / 筛选表 / AI 提案审阅）与高频表格交互闭环落地；同族视觉基准见 docs/01_modules/ED/docx/A-ED-X-R-08_DOCX工具栏Ribbon目标蓝图.md
使用边界：本文为 Binder XLSX（BXlsx）工具栏最终目标规格；具体代码实现按分阶段 Issue Trace 落地，不突破 Rust 唯一权威会话与原件只读护栏
变更要求：标签页增删、动态上下文触发条件、控件增减、图标/毛玻璃规范或阶段划分调整时同步更新本文与变更记录
治理成熟度：draft
---

# Binder 表格（BXlsx）工具栏（Ribbon）目标架构蓝图（v1.0 定稿）

> **最终架构裁决**：
> - **视觉体系与 BDocx 完全同源（方案 C · 卡片分组精工 Ribbon）**：严格延续 [A-ED-X-R-08_DOCX工具栏Ribbon目标蓝图.md](../docx/A-ED-X-R-08_DOCX工具栏Ribbon目标蓝图.md) 的暖纸托盘（`--bg-page`）+ 独立纯白分组卡片（`.ed-rb-group`）+ `9px` 极细分组名 + 24×24 / `1.65px` 线性图标 + macOS 毛玻璃二级面板 + `--rust` 暖锈红动态上下文强调，消除纯文字按钮堆砌与原生 `<select>` 割裂感。
> - **常驻标签页（6 个）**：`开始`、`插入`、`页面布局`、`公式`、`数据`、`视图`（对标 Microsoft Excel & WPS 表格经典六分结构）；**剔除** `审阅`、`开发工具`、`绘图`、`加载项`、`帮助` 及传统重型 BI 入口。
> - **动态上下文标签页（3 个）**：`图表工具`、`筛选表`、`AI 提案审阅` *(Binder 独有)*，平时零占位、触发对应对象/状态时以 `--rust` / `--rust-bg` 高亮浮现。
> - **Binder 原生特色深度融合**：原件只读护栏（`只读原件 → 创建副本` 一键分流）、顶栏常驻 `引用至 AI`（带实时坐标胶囊如 `引用 E3:E6`）、画布原生 `AI 提案审阅`（范围裁决条 + 悬停前后对比气泡 + `aiDiff` 上下文栏）、Rust 唯一权威会话与 OOXML 样式/公式/布局无损写回。

---

## 零、标签页架构总览

| 类别 | 顺序 | Tab ID | 中文名 | 英文名 | 职责定位 |
|---|---|---|---|---|---|
| **常驻 (6)** | 1 | `home` | `开始` | `Home` | 剪贴板（含选择性粘贴/格式刷）、字体与边框填充、对齐/合并/换行/缩进、数字格式与快捷货币/百分比/小数位、条件格式与单元格样式、行列增删与自动求和/查找替换 |
| **常驻 (6)** | 2 | `insert` | `插入` | `Insert` | 图表（柱形/条形/折线/面积/饼图/环形/散点/雷达）、迷你图（预留）、形状/批注、超链接、工作表与行列快捷插入 |
| **常驻 (6)** | 3 | `layout` | `页面布局` | `Page Layout` | 纸张方向/大小/页边距、打印区域与打印标题行、分页预览与手动分页符、网格线/行列标打印开关、缩放至一页打印 |
| **常驻 (6)** | 4 | `formulas` | `公式` | `Formulas` | 函数库分类速插（常用/逻辑/文本/查找引用/日期时间/数学统计/财务）、自动求和家族、名称管理器、公式审核（显示公式/追踪引用与从属/错误检查）、计算控制（立即重算） |
| **常驻 (6)** | 5 | `data` | `数据` | `Data` | 排序（升序/降序/多列自定义排序）、自动筛选与清除、数据工具（数据验证下拉/分列/删除重复项）、导入导出（UTF-8 CSV / 复制 Markdown 表） |
| **常驻 (6)** | 6 | `view` | `视图` | `View` | 工作簿视图（普通视图 / 分页预览）、显示开关（网格线 / 行列标题 / 编辑栏）、窗口冻结（首行 / 首列 / 当前单元格 / 取消冻结）、缩放控制（缩放滑块/100%/缩放到选区） |
| **动态上下文 (3)** | C1 | `chartFormat` | `图表工具` | `Chart Tools` | 选中浮动图表时**自动切入**：图表元素（标题/图例/数据标签/网格线）、样式与配色画廊（6 风格 × 6 配色）、数据范围与行列转置、8 类图表切换、尺寸位置与删除 |
| **动态上下文 (3)** | C2 | `tableDesign` | `筛选表` | `Filter & Table` | 光标位于已开启自动筛选区域内时**高亮出现（不强行切走）**：表头行定位、汇总行开关、斑马纹预设、一键清除全部筛选、导出筛选结果 CSV、将筛选区引用至 AI |
| **动态上下文 (3)** | C3 | `aiDiff` | `AI 提案审阅` *(Binder 特色)* | `AI Proposals` | 当前工作簿存在 `pending` AI 修改提案时**高亮出现**：提案导航（上一条/下一条）、单条/全部接受、单条/全部拒绝、定位高亮变更区域、对比原件、在右侧 Agent 追问 |

---

## 一、顶部 Chrome、卡片分组 Ribbon 与表格辅助带视觉规范（方案 C 定稿）

> **架构裁决（对齐 BDocx `ED-X-R-08` v2.5–v2.12）**：
> 1. **顶部 Chrome（`32px`，与 BDocx `.ed-rb-top` 严格对齐）**：
>    - **左侧**：图标化 QAT —— `保存 (⌘S)`、`导出 CSV`、`打印`（**不新增撤销/恢复按钮或重复格式徽标**，与 BDocx 顶栏左侧完全一致）。
>    - **中部**：`6 常驻 + 3 动态上下文` 标签栏。常驻激活态为白底卡片 + `2px solid var(--rust)` 底部指示；动态上下文标签统一使用 `--rust` / `--rust-bg` 暖锈红胶囊高亮，**严禁硬编码蓝色或绿色**。
>    - **右侧**：与 BDocx 对齐，仅保留轻量视图快捷按钮（`100%` 比例重置）+ `固定 / 收起功能区` 图钉（`.ed-rb-pin`）。**不在顶栏设置独立 AI 按钮**；选区引用至代理编辑统一归口网格右键菜单，严格遵循 Binder 代理编辑三层架构（辅助续写 / 局部修改 / 代理编辑）。
> 2. **Ribbon 主托盘（`80px` 标准态 / 可折叠为 `0px`，方案 C · Crafted Card-Group Ribbon）**：
>    - 托盘底面使用暖纸底色 `--bg-page`；每个常驻与动态上下文分组以独立纯白卡片 `.ed-rb-group`（`--bg-card` + `0.5px solid var(--rule)` + `5px` 圆角 + 微投影）浮起呈现，底部带细分隔线与 `9px` 极细分组名 `.ed-rb-group-label`。
>    - **窄视口防裁切契约（承接 1440×900 双侧栏真机实测教训）**：
>      - 横向滚动容器 `.ed-rb-scroll` 隐藏视觉滚动条、保留触控板/滚轮横向滚动，同时在左右溢出时呈现**暖纸渐隐边缘 + 轻量 `‹ / ›` 步进箭头**（或在超窄态提供优雅折叠溢出菜单），**绝不允许按钮无提示被裁出视口**。
>      - 顶层 `Workbench` 栅格保障三栏并存时 `<main>` 最小宽 `≥ 320px`，`SheetEditor` 根节点强制 `minWidth: 0; overflow: hidden`。
> 3. **三档控件规范（零纯文字胶囊，全面复用 BDocx 资产）**：
>    - **纯图标小按钮（`.ed-rb-icon-btn`, `26×24`）**：加粗/斜体/下划线/删除线、水平/垂直对齐、自动换行、增减缩进、货币/百分比/千分位/增减小数、行列增删、冻结等高频原子操作，必配 `title` 与 `aria-label`（含快捷键）。
>    - **分段图标组（`.ed-rb-seg`）**：浅陷底色（`--bg-sunken`）包裹互斥或同族图标组（水平对齐 左/中/右、垂直对齐 顶/中/底、文字样式 B/I/U/S、排序 升/降），选中态白底卡片 + `--rust` 图标色。
>    - **紧凑图文按钮（`.ed-rb-med`, `h=24`）与大入口按钮（`.ed-rb-big`, `44×50`）**：用于高辨识度主入口（粘贴、合并居中、条件格式、自动求和、筛选、图表、冻结窗格、引用至 AI、接受/拒绝全部提案等）。
>    - **统一 macOS 毛玻璃二级面板**：全面采用 `RibbonDropdown` 与 `RibbonColorPalette`（顶部自动/无色 + 10×6 Office 主题色渐变 + 10 标准色 + 自定义 `#HEX` 取色器），**彻底替换 `SheetRibbon` 中现有的原生 `<select>` 字体/字号框**。
> 4. **统一图标库（`24×24` viewBox、`1.65px` 线性圆角描边）**：
>    - 复用 `editorToolbarIcons.tsx` 通用图标，并新增 `sheetToolbarIcons.tsx` 补齐表格专属语义图标：13 种 OOXML 边框图样、合并居中、自动换行、数字格式（`¥` / `%` / `,` / `.0+` / `.0-`）、条件格式（数据条/三色阶/大于/小于）、冻结窗格（首行/首列/十字冻结）、筛选漏斗、升/降序、`Σ` 求和、公式审查、引用至 AI 等。
> 5. **表格专属三段辅助带（与 Ribbon 视觉无缝衔接）**：
>    - **公式编辑栏（`FormulaBar`）**：`28px` 单行 / `72px` 多行展开；左侧可编辑名称框（`88px`，支持输入 `A1`/`B2:D6`/`Sheet2!A1` 回车跳转）+ `✕ / ✓ / fx` 按钮组（点击 `fx` 打开函数分类速插浮层）+ 公式/单元格编辑区（编辑公式时启用彩色引用高亮、点击画布单元格自动插入坐标、三层中文 IME 守卫；聚焦公式栏时不挂载 `CellInlineEditor` 抢焦点，直接按 `Enter` 提交、`⌥Enter` 换行）。
>    - **AI 提案裁决条（`SheetDiffOverlay`）**：存在待裁决提案时渲染于公式栏下方（`--gold-bg` 暖金底 + `--gold` 底边），展示 `工作表!范围（N 格）`、摘要与前 3 条真实前后值对比（如 `D3: 12800 → 12160`）以及 `定位` / `接受变更` / `拒绝` 按钮。
>    - **底部工作表栏（`SheetTabBar`）+ 精简状态栏（`EditorStatusBar`）**：
>      - `SheetTabBar`（`28px`）：`＋` 新建表 + 可滚工作表标签（支持标签底部彩条、双击改名、右键复制/设色/删除）+ 实时选区聚合快显（`计数` / `数值计数` / `求和` / `平均` / `最小` / `最大`，点击任一统计项一键复制结果）+ 唯一缩放控制（`−` 滑块 `100%` `+`）。
>      - `EditorStatusBar`（`24px`）：保存态指示点 + 当前表名 + **`单元格 N`**（禁用“字数”文案）+ 当前选区坐标 + `BXLSX` 格式标识；强制 `hideZoom: true`，**绝不渲染重复缩放条**。

---

## 二、动态上下文标签页触发矩阵（3 个）

| 顺序 | Tab ID | 中文名 | 英文名 | 触发条件 | 自动切入 / 退回规则 |
|---|---|---|---|---|---|
| C1 | `chartFormat` | `图表工具` | `Chart Tools` | 选中画布上任一浮动图表（`selectedChartId !== null`） | **自动切入** `chartFormat`；点击网格取消选中后恢复 `lastRegularTab` |
| C2 | `tableDesign` | `筛选表` | `Filter & Table` | 当前工作表已开启自动筛选，且活动单元格位于筛选区域内（`inAutoFilterRange`） | **高亮出现，不强行切走**（避免打断常规编辑）；关闭筛选或离开区域后隐藏，若当时正停留在 `tableDesign` 则退回 `lastRegularTab` |
| C3 | `aiDiff` | `AI 提案审阅` | `AI Proposals` | 当前工作簿存在至少 1 条 `state === "pending"` 的 `XlsxProposal`（`pendingProposals.length > 0`） | **高亮出现（带未决数量徽标，如 `AI 提案 (2)`），不强行切走**；全部提案裁决完毕后自动隐藏并退回 `lastRegularTab` |

---

## 三、常驻标签页定稿矩阵（6 个）

### 3.1 开始（`home` / `Home`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **剪贴板 / Clipboard** | 左大 + 右竖 3 小 | `粘贴` / `Paste` | 大分裂按钮（`.ed-rb-big`） | 主区直接粘贴（`⌘V`）；下拉：`保留源格式`(`all`)、`仅粘贴数值`(`values`)、`仅粘贴公式`(`formulas`)、`仅粘贴格式`(`formats`)、`转置粘贴`(`transpose`) | `sheet-paste`, `sheet-paste-special` |
| | 右竖列 | `剪切 (⌘X)`、`复制 (⌘C)`、`格式刷`（单击刷一次 / 双击连续刷至 `Esc`） | 3 个纯图标小按钮 | — | `sheet-cut`, `sheet-copy`, `sheet-format-painter` |
| **字体 / Font** | 上行 | `字体` / `Font` | 毛玻璃下拉（`RibbonDropdown`） | 常用中英文字体（PingFang SC / 微软雅黑 / 宋体 / 黑体 / 楷体 / IBM Plex Sans / Calibri / Arial）+ 本机字体库 | `ed.xlsx_apply_style` (`fontFamily`) |
| | 上行 | `字号` / `Font Size` | 毛玻璃下拉（`RibbonDropdown`） | `8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72`（支持键盘输入自定义 pt） | `ed.xlsx_apply_style` (`fontSize`) |
| | 上行 | `增大字号`、`减小字号` | 2 个纯图标小按钮 | 按标准字号阶梯步进 | `sheet-font-grow`, `sheet-font-shrink` |
| | 下行 | `加粗 (⌘B)`、`倾斜 (⌘I)`、`下划线 (⌘U)`、`删除线` | 分段图标组（`.ed-rb-seg`） | 4 切换图标 | `ed.xlsx_apply_style` (`bold/italic/underline/strike`) |
| | 下行 | `边框` / `Borders` | 分裂下拉面板 | **全量 13 种 OOXML 边框线型**（细/中/粗/双线/虚线/点线等）+ 快捷预设：所有框线、外侧框线、粗外框线、下框线、双底框线（会计合计）、上框线、无框线 + 边框颜色选择 | `ed.xlsx_apply_style` (`border*`) |
| | 下行 | `填充颜色`、`字体颜色` | 2 个分裂色板按钮 | 共享 `RibbonColorPalette`（顶部无填充/自动 + 10×6 主题色 + 10 标准色 + 自定义 HEX） | `ed.xlsx_apply_style` (`bgColor/textColor`) |
| **对齐方式 / Alignment** | 上行 | `顶端对齐`、`垂直居中`、`底端对齐` | 分段图标组（`.ed-rb-seg`） | 3 互斥图标 | `ed.xlsx_apply_style` (`vAlign`) |
| | 上行 | `减少缩进`、`增加缩进` \| `自动换行` | 2 小图标 + 1 紧凑图文切换 | 缩进 0–8 级写回 OOXML `indent`；自动换行写回 `wrapText` | `ed.xlsx_apply_style` (`indent`, `wrapText`) |
| | 下行 | `左对齐`、`水平居中`、`右对齐` | 分段图标组（`.ed-rb-seg`） | 3 互斥图标 | `ed.xlsx_apply_style` (`hAlign`) |
| | 下行 | `合并后居中` / `Merge & Center` | 分裂下拉（紧凑图文） | 主区：合并后居中 / 取消合并；下拉：`合并后居中`、`跨越合并`、`合并单元格`、`取消合并单元格` | `ed.xlsx_set_merge` + `ed.xlsx_apply_style` |
| **数字 / Number** | 上行 | `数字格式` / `Number Format` | 毛玻璃下拉（`RibbonDropdown`） | `常规`、`数值 (#,##0.00)`、`人民币 (¥#,##0.00)`、`美元 ($#,##0.00)`、`会计专用`、`百分比 (0.00%)`、`短日期 (yyyy-mm-dd)`、`长日期`、`时间 (hh:mm:ss)`、`科学计数`、`文本 (@)` | `ed.xlsx_apply_style` (`numFmt` / `numFmtId`) |
| | 下行 | `货币 (¥)`、`百分比 (%)`、`千分位 (,)` \| `增加小数 (.0+)`、`减少小数 (.0-)` | 3 + 2 纯图标小按钮 | `¥` 支持下拉快速切换 `¥ / $ / €`；小数位支持 0–6 位实时增减 | `ed.xlsx_apply_style` (`numFmt`) |
| **样式 / Styles** | 横排 | `条件格式` / `Conditional Formatting` | 大下拉按钮（`.ed-rb-big`） | `突出显示单元格规则`（大于 / 小于 / 介于 / 等于 / 包含文本 / 重复值）、`数据条`（锈红/暖金/森绿/商务蓝）、`色阶`（红-黄-绿 / 绿-白-红）、`清除所选区域规则`、`清除整表规则` | `sheet-cf-add`, `sheet-cf-clear` |
| | 横排 | `单元格样式` / `Cell Styles` | 大下拉画廊（`.ed-rb-big`） | 精选 **12 套 Binder 出版级表格样式**：标题、表头（暖纸加粗底线）、合计行（暖金底+双底线）、强调锈红、警示琥珀、正向森绿、备注灰字、输入单元格、计算单元格、常规还原 | `ed.xlsx_apply_style` (preset batch) |
| **单元格 / Cells** | 竖列 3 小 | `插入`、`删除`、`格式` | 3 个紧凑图文下拉 | `插入`：插入行 / 插入列 / 插入工作表<br>`删除`：删除行 / 删除列 / 删除工作表<br>`格式`：行高… / 自动调整行高 / 列宽… / 自动调整列宽 / 隐藏与取消隐藏行·列 / 保护工作表状态 | `ed.xlsx_mutate_grid`, `ed.xlsx_set_layout`, `ed.xlsx_add_sheet`, `ed.xlsx_delete_sheet` |
| **编辑 / Editing** | 竖列 3 小 | `Σ 自动求和`、`清除`、`查找和选择` | 1 分裂 + 2 下拉（紧凑图文） | `自动求和`：主区 `SUM`，下拉 `平均值(AVERAGE)`、`计数(COUNT)`、`最大值(MAX)`、`最小值(MIN)`<br>`清除`：全部清除 / 仅清除格式 / 仅清除内容<br>`查找和选择`：查找 (`⌘F`) / 替换 (`⌘H`) / 定位条件（空值/公式） | `sheet-autosum`, `sheet-clear`, `sheet-find`, `sheet-replace` |

---

### 3.2 插入（`insert` / `Insert`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **表格 / Tables** | 横排 | `筛选数据表` / `AutoFilter Table` | 大按钮（`.ed-rb-big`） | 智能跳过合并标题行，对当前连续数据区开启筛选并应用暖纸表头样式 | `sheet-toggle-autofilter` |
| **图表 / Charts** | 横排 | `推荐图表 / 柱形图`、`折线图`、`饼图`、`更多图表` | 3 大按钮 + 1 大下拉 | `柱形/条形`（簇状柱形/堆积柱形/条形图）、`折线/面积`（折线图/平滑折线/面积图）、`饼图/环形`（饼图/环形图）、`更多图表`（散点图/雷达图）；创建后自动切入 **`图表工具`** 上下文标签 | `sheet-insert-chart` (`bar/line/area/pie/doughnut/scatter/radar`) |
| **行列与表 / Structure** | 竖列 3 小 | `插入行`、`插入列`、`新建工作表` | 3 个紧凑图文按钮 | 自动移位公式引用与合并区域 | `ed.xlsx_mutate_grid`, `ed.xlsx_add_sheet` |
| **链接与标注 / Links & Notes** | 横排 | `超链接 (⌘K)`、`单元格批注` *(预留)* | 2 个大按钮 | 超链接支持 `https://` 与跨工作表跳转（如 `#汇总看板!A1`）；单元格批注作为 Phase 3 演进项 | `sheet-insert-link`, `sheet-insert-note` |

---

### 3.3 页面布局（`layout` / `Page Layout`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **页面设置 / Page Setup** | 横排 | `页边距`、`纸张方向`、`纸张大小`、`打印区域`、`分隔符` | 5 个大下拉按钮 | `页边距`：常规 / 宽 / 窄<br>`方向`：纵向 / 横向<br>`纸张`：A4 / A3 / A5 / B5 / Letter<br>`打印区域`：将当前选区设为打印区域 / 清除打印区域<br>`分隔符`：插入分页符 / 重置所有分页符 | `sheet-page-setup`, `sheet-print-area`, `sheet-page-break` |
| **调整为合适大小 / Scale to Fit** | 竖列 2 控 | `宽度`、`高度` | 2 个毛玻璃下拉 | `自动`、`1 页`、`2 页`（打印缩放自适应） | `sheet-fit-to-page` |
| **工作表选项 / Sheet Options** | 双列 2×2 | `网格线`（查看 / 打印）、`行列标题`（查看 / 打印） | 4 个紧凑复选框 | 查看与打印独立控制 | `sheet-toggle-gridlines`, `sheet-toggle-headers`, `sheet-print-options` |
| **输出 / Print** | 横排 | `分页虚线预览`、`打印 (⌘P)` | 2 个大按钮 | 画布实时叠加 A4 纵向/横向分页虚线；直接调起打印 | `sheet-toggle-page-breaks`, `sheet-print` |

---

### 3.4 公式（`formulas` / `Formulas`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **函数库 / Function Library** | 横排 | `插入函数 (fx)`、`Σ 自动求和` | 2 个大按钮 | `fx` 唤起带中文说明与示例的 74+ 内置函数检索浮层 | `sheet-open-fx-picker`, `sheet-autosum` |
| | 横排 | `常用`、`逻辑`、`文本`、`日期时间`、`查找与引用`、`数学统计` | 6 个大下拉按钮（按类别收纳全部 74+ Rust 引擎函数） | `常用`：`SUM / AVERAGE / COUNT / COUNTA / MAX / MIN / IF / ROUND`<br>`逻辑`：`IF / IFS / IFERROR / IFNA / AND / OR / NOT / SWITCH`<br>`文本`：`CONCAT / CONCATENATE / TEXTJOIN / LEFT / RIGHT / MID / LEN / TRIM / UPPER / LOWER / SUBSTITUTE / FIND / SEARCH / TEXT`<br>`日期时间`：`TODAY / NOW / DATE / YEAR / MONTH / DAY / DATEDIF / EDATE / EOMONTH / WEEKDAY / NETWORKDAYS`<br>`查找引用`：`VLOOKUP / HLOOKUP / XLOOKUP / INDEX / MATCH / CHOOSE / OFFSET / ROW / COLUMN`<br>`数学统计`：`SUMIF / SUMIFS / COUNTIF / COUNTIFS / AVERAGEIF / AVERAGEIFS / SUMPRODUCT / ABS / INT / MOD / POWER / SQRT / RANK / MEDIAN / STDEV / LARGE / SMALL` | `sheet-insert-formula-prefix` |
| **公式审核 / Formula Auditing** | 竖列 3 小 | `显示公式 (⌘\`)`、`追踪引用格` *(Phase 3)*、`错误检查` | 3 个紧凑图文切换/按钮 | 一键全表切换显示公式源码 vs 计算结果；扫描 `#REF! / #DIV/0! / #NAME? / #VALUE! / #CYCLE!` 并定位跳转 | `sheet-toggle-show-formulas`, `sheet-error-check` |
| **计算 / Calculation** | 单项 | `立即重算` / `Recalculate` | 大按钮（`.ed-rb-big`） | 触发 Rust DAG 依赖图全量重算并刷新视口 | `sheet-recalculate` |

---

### 3.5 数据（`data` / `Data`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **排序和筛选 / Sort & Filter** | 左双小 + 右大 + 竖小 | `升序 (A→Z)`、`降序 (Z→A)` | 2 个大按钮或分段大图标 | 自动识别表头行，保留表头仅排序数据区，经 Rust 事务提交可一键撤销 | `sheet-sort-asc`, `sheet-sort-desc` |
| | | `筛选` / `Filter` | 大切换按钮（`.ed-rb-big`） | 智能跳过合并标题行（如 `A1:E1`），自动锁定真实表头行与有效列范围并写回 OOXML `<autoFilter>` | `sheet-toggle-autofilter` |
| | | `清除筛选`、`重新应用` | 竖列 2 小按钮 | 无生效筛选条件时置灰 | `sheet-clear-filters` |
| **数据工具 / Data Tools** | 横排 | `数据验证` / `Data Validation` | 大下拉按钮（`.ed-rb-big`） | `下拉列表验证…`（逗号分隔选项，单元格自动出现下拉箭头并写回 OOXML `<dataValidations>`）、`数值范围限制` *(Phase 3)*、`清除验证规则` | `sheet-data-validation` |
| | 竖列 2 小 | `删除重复项`、`分列` *(Phase 3)* | 2 个紧凑图文按钮 | 对选区按列去重（走单次 Rust 事务可整体撤销） | `sheet-remove-duplicates`, `sheet-text-to-columns` |
| **导出与协作 / Export & AI** | 横排 | `导出 CSV`、`复制为 Markdown 表` *(Binder 特色)* | 2 个大按钮 | RFC-4180 UTF-8 CSV 下载；将当前选区格式化为标准 Markdown 表格并复制到剪贴板，无缝贴入 BDocx / MD 文档 | `sheet-export-csv`, `sheet-copy-markdown` |

---

### 3.6 视图（`view` / `View`）

| 分组卡片 | 布局 | 控件（中文 / 英文） | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|---|
| **工作簿视图 / Workbook Views** | 横排 | `普通视图`、`分页预览` | 2 个大互斥切换按钮 | 分页预览在画布叠加 A4 打印分页虚线与页码水印 | `sheet-view-normal`, `sheet-toggle-page-breaks` |
| **显示 / Show** | 竖列 3 小 | `网格线`、`行列标题`、`编辑栏 (fx)` | 3 个紧凑复选开关 | 实时切换 Canvas 网格线、A/B/C 与 1/2/3 标头、`FormulaBar` 可见性 | `sheet-toggle-gridlines`, `sheet-toggle-headers`, `sheet-toggle-formulabar` |
| **窗口冻结 / Freeze Panes** | 横排 | `冻结窗格` / `Freeze Panes` | 大下拉按钮（`.ed-rb-big`） | `冻结拆分窗格（当前单元格上方和左侧）`、`冻结首行`、`冻结首列`、`取消冻结窗格`（同步写回 OOXML `<pane>`） | `ed.xlsx_set_layout` (`freezeRow`, `freezeCol`) |
| **缩放 / Zoom** | 横排 | `缩放`、`100%`、`缩放到选区` | 1 分段缩放控制 + 2 大按钮 | `50% / 75% / 100% / 125% / 150% / 200%` 快捷切换，与底部 `SheetTabBar` 缩放双向同步 | `sheet-zoom` |

---

## 四、动态上下文标签页定稿矩阵（3 个）

### 4.1 图表工具（`chartFormat` / `Chart Tools` — 选中图表自动切入）

| 分组卡片 | 控件 | 控件类型 | 子项 / 选项 | 命令 ID |
|---|---|---|---|---|
| **图表元素 / Chart Elements** | `图表标题`、`图例位置`、`数据标签`、`网格线` | 4 个紧凑图文下拉/开关 | 图例：隐藏 / 顶部 / 底部 / 右侧；数据标签开关 | `chart-update-elements` |
| **图表样式 / Chart Styles** | `配色方案` + `6 卡片视觉样式库` | 1 下拉 + 缩略卡片画廊 | Binder 暖锈红、商务蓝、森绿、暖金、莫兰迪、极简灰；无框/细框/柔影/深底 | `chart-update-style` |
| **数据 / Data** | `选择数据范围`、`切换行/列` | 2 个大按钮 | 修改绑定 A1 区域（如 `报价明细!B2:E5`）、一键行列转置 | `chart-update-data` |
| **类型 / Type** | `更改图表类型` | 大下拉面板 | 柱形 / 条形 / 折线 / 面积 / 饼图 / 环形 / 散点 / 雷达 | `chart-change-type` |
| **排列与大小 / Size** | `宽 / 高 (px)`、`置于顶层`、`删除图表` | 数值输入 + 2 小按钮 | 删除按钮采用 `.danger` 悬停态 | `chart-resize`, `chart-delete` |

### 4.2 筛选表（`tableDesign` / `Filter & Table` — 光标位于筛选区内高亮出现）

| 分组卡片 | 控件 | 控件类型 | 子项 / 选项 | 命令 ID |
|---|---|---|---|---|
| **筛选控制 / Filter Control** | `清除全部筛选`、`关闭筛选` | 2 个大按钮 | 一键恢复全部隐藏行或移除 `<autoFilter>` | `sheet-clear-filters`, `sheet-toggle-autofilter` |
| **表结构 / Table Options** | `标题行锁定（冻结表头）`、`底部插入汇总行`、`隔行斑马纹` | 3 个紧凑图文开关 | 快捷冻结到表头行、在数据区末行自动生成 `=SUM(...)` 汇总行、一键应用暖纸斑马纹 | `table-freeze-header`, `table-insert-total-row`, `table-apply-zebra` |
| **区域输出 / Range Actions** | `导出当前区 CSV`、`引用此表至 AI` *(Binder 特色)* | 2 个大按钮 | 仅导出未隐藏筛选行；一键将整张筛选表注入右侧 Agent | `sheet-export-csv`, `sheet-cite-to-agent` |

### 4.3 AI 提案审阅（`aiDiff` / `AI Proposals` — Binder 独有特色，存在待裁决提案时高亮出现）

| 分组卡片 | 控件 | 控件类型 | 子项 / 选项 | 命令 ID / 后端协议 |
|---|---|---|---|---|
| **提案导航 / Navigation** | `上一条提案`、`下一条提案`、`定位变更区域` | 2 小图标 + 1 大按钮 | 自动切到目标工作表并居中滚动至 `targetRangeA1` | `diff-prev`, `diff-next`, `diff-focus-range` |
| **范围裁决 / Adjudication** | `接受当前`、`拒绝当前` \| `全部接受`、`全部拒绝` | 2 大按钮（锈红主色/细框）+ 竖列 2 小 | 接受进入 Rust `LogicalState` 并置脏（待显式 `⌘S` 落盘）；拒绝仅移除提案层，完整保留手工修改 | `ed.xlsx_accept_proposal`, `ed.xlsx_reject_proposal` |
| **协作追问 / Agent Loop** | `在 Agent 中追问此提案`、`对比原件差异` | 2 个大按钮 | 将提案摘要与选区上下文回注右侧 Agent 对话框，开启多轮微调 | `diff-ask-agent`, `diff-compare-origin` |

---

## 五、画布空间手柄、交互浮层与右键菜单规范

1. **网格画布空间手柄（High-DPI Canvas 2D 原生渲染）**：
   - **选区填充柄（右下角 6×6 锈红方块）**：拖拽向下/向右自动延续等差数列、日期或相对引用公式（尊重 `$A$1` 绝对锁）；双击填充柄自动向下填充至相邻列末尾。
   - **合并单元格选区对齐**：无论首次打开、点击合并区任意子格还是切表返回，选区均强制经过 `expandRangeForMerges`，确保锈红选框与填充柄完整包裹合并区。
   - **行列边线拖拽**：悬停列头/行头右/下边线出现 `col-resize` / `row-resize` 光标与贯穿画布的锈红虚线参考线；双击边线自动适配内容列宽/行高。
2. **浮动对象空间手柄**：
   - **浮动图表（`FloatingChartLayer`）**：支持标题栏拖拽移动 + 8 向缩放手柄 + 右上角 WPS 风格 3 枚悬浮快捷按钮（`＋元素` / `🎨样式` / `📊选区`），点击即同步激活 `图表工具` 动态上下文标签。
3. **画布轻量化浮层（零重弹窗打断）**：
   - **选择性粘贴胶囊**：`⌘V` 粘贴后在选区右下角浮现极简毛玻璃胶囊（`保留全部` / `仅粘贴数值` / `仅公式` / `转置`），输入任意内容或按 `Esc` 自动消失。
   - **数据验证下拉箭头**：活动单元格命中 `<dataValidations>` 列表规则时，单元格右侧呈现轻量下拉按钮，点击弹出毛玻璃选项列表。
   - **自动筛选浮层（`FilterPopover`）**：点击有效表头列 `▾` 徽章弹出：升序/降序、关键字搜索、全选/反选值列表、确定/清除。
   - **AI Diff 单元格悬停气泡**：悬停画布上琥珀虚线标记的待裁决单元格，弹出 `原值 → 建议值` 与修改理由气泡。
   - **公式自动补全浮层（`FormulaAutocomplete`）**：输入 `=` 后实时匹配 74+ 函数名、中文简介与参数签名，支持上下键与 `Tab` 补全。
4. **四套精准右键上下文菜单（`GridContextMenu`）**：
   - **单元格右键**：剪切 / 复制 / 粘贴 / 仅粘贴数值 / 插入行·列 / 删除行·列 / 合并居中 / 清除内容 / 清除格式 / **引用选区至 AI**。
   - **行头 / 列头右键**：上方插入行（左侧插入列）/ 删除行（列）/ 设置行高（列宽）/ 自动调整 / 隐藏 / 取消隐藏。
   - **工作表标签右键**：重命名 / 复制工作表 / 设置标签颜色（8 色预设 + 无色）/ 删除工作表。

---

## 六、分阶段实施路线（承接当前 M0–M6 + S1–S4 基座）

| 阶段 | 目标与范围 | 与当前代码基座的衔接关系 |
|---|---|---|
| **Phase 1（方案 C 视觉重构与顶栏精炼）** | 1. 将 `SheetRibbon.tsx` 从单行纯文字按钮升级为 **方案 C（`80px` 暖纸托盘 + 独立纯白 `.ed-rb-group` 卡片 + `9px` 底部组名 + `.ed-rb-seg` 分段图标组）**；<br>2. 新增 `sheetToolbarIcons.tsx`（全套 `24×24 / 1.65px` 线性图标），替换全部纯文字按钮；<br>3. 复用 `RibbonDropdown` 与 `RibbonColorPalette` 替换原生 `<select>` 字体/字号框与 24 色简易色板；<br>4. 顶栏右侧接入常驻 **`引用至 AI`**（带实时选区坐标微标）与折叠图钉，溢出时提供左右步进箭头。 | 底层 Rust 会话、`ed.xlsx_apply_style`、`ed.xlsx_set_merge`、`ed.xlsx_mutate_grid`、`ed.xlsx_set_layout`、`requestReferenceInsert` **已全部就绪**，本阶段纯前端组件精工升级，零后端改动。 |
| **Phase 2（3 个动态上下文标签闭环）** | 1. 落地 `C1: 图表工具 (chartFormat)` 并升级 `FloatingChartLayer`（补齐面积/环形/散点/雷达 8 类图、6 风格×6 配色、8 向手柄与右上角 3 枚悬浮快捷钮）；<br>2. 落地 `C2: 筛选表 (tableDesign)`（联动 `autoFilterSpec`，补齐冻结表头、末行汇总、暖纸斑马纹与仅导出可见筛选行）；<br>3. 落地 `C3: AI 提案审阅 (aiDiff)`（联动 `pendingProposals`，支持提案间导航、全部接受/拒绝、Agent 追问回注）。 | `FloatingChartLayer`、`autoFilterSpec` 与 `SheetDiffOverlay` 底座已打通，本阶段统一收口到动态上下文 Ribbon 交互范式。 |
| **Phase 3（高频进阶工具与出版级细节）** | 1. 公式库 `fx` 分类速插浮层（全量 74+ 函数中文签名检索）与公式错误扫描定位；<br>2. 数据工具补齐 `删除重复项`、选择性粘贴 `转置`、`复制为 Markdown 表`、单元格样式 12 套预设画廊；<br>3. 页面设置补齐打印区域、缩放至一页、行列自动适配列宽/行高双击手柄；<br>4. 补齐超链接与单元格批注（`<comments>` OOXML 双向持久化）。 | 复用现有 Rust `commit_transaction` 单次原子提交与 `xlsx_writer` OOXML 写回管线，按需增量扩展。 |

---

## 七、暂缓评估项留痕（本轮暂不实现，待后续需求确认）

> 说明：以下能力在当前版本中**暂缓纳入**，但**尚未最终剔除**；后续若业务场景明确需要，可按需开启专项评审并回补。

| 范围 | 暂缓项 | 当前暂缓原因（待后续确认） |
|---|---|---|
| **一级标签页** | `审阅 (Review)`、`开发工具 (Developer)`、`绘图 (Draw)`、`加载项 (Add-ins)`、`帮助 (Help)` | 批注修订/AI 审阅暂收口至 `aiDiff` 与右侧 Agent；宏/墨迹暂不在本轮范围内 |
| **顶部 Chrome** | 自动保存开关、云端协作头像栏、重复文档模式切换 | 当前执行 `*.draft.xlsx` 显式 `⌘S` 落盘与本地工作区模型（`BR-ED-DATA-011`） |
| **开始** | 独立「AI 助手」大按钮组、艺术字/文本立体效果、RTL 文字方向 | 避免与右侧 Agent 面板重复，待后续评估 |
| **插入** | `数据透视表 (PivotTable)`、`三维地图`、`SmartArt`、`OLE 嵌入对象`、`屏幕截图`、`图标库` | 工程复杂度较高，本轮优先完成高频表格与图表闭环 |
| **公式** | `公式求值分步弹窗`、`监视窗口`、`手动/自动重算模式切换` | Rust DAG 增量重算当前默认实时计算，后续按需开放手动控制 |
| **数据** | `Power Query`、`获取外部数据 (ODBC / SQL / OData / Web)`、`规划求解`、`模拟分析`、`分级显示/分类汇总` | 外部连接器与重型 BI 工具暂缓，待后续专项评估 |
| **视图** | `新建窗口`、`全部重排`、`并排查看`、`同步滚动`、`自定义视图`、`宏` | 待与工作台多窗口能力协同评估 |
| **底部状态栏** | `EditorStatusBar` 重复缩放滑块、「字数」统计文案 | 缩放统一归口 `SheetTabBar`，状态栏显示 `单元格 N` |

---

## 八、实现状态（Phase 1–3 收口，2026-12-07）

> 本蓝图的“Phase 1–3”指 Ribbon 路线图阶段，不等同总计划 WP-2.x / WP-3.x 工作包编号。以下按实际代码与测试结果登记，未手工验收项明确标注。

| 蓝图范围 | 实现状态 | 证据与偏差 |
|---|---|---|
| 6 常驻标签 + 3 动态上下文（含 AI 提案审阅） | 已实现（`SheetRibbon` 6 页签 + `ChartFormatTab` / `TableDesignTab` / `AiDiffTab` 动态上下文） | `SheetRibbon.tsx`、`ribbon/*`；Ribbon 拆分为 9 个文件后仍有交互回归 |
| 方案 C 卡片分组 / 图标 / 颜色板 / 下拉 | 已实现 | `sheetToolbarIcons.tsx`、`RibbonDropdown`、`RibbonColorPalette` |
| 图表工具（8 类图、配色、8 向手柄、悬浮快捷钮） | 已实现（柱/线/饼/环形/面积/散点等；PNG/SVG 视觉导出） | `FloatingChartLayer`；`SheetVisualExport`；手工像素验收待做 |
| 筛选表 / 冻结 / 斑马纹 / 汇总行 | 已实现（筛选浮层、仅外圈边框、`SUBTOTAL` 汇总行、仅导出可见行 CSV） | `FilterPopover`、`useSheetPointerMachine`、`buildTotalRowPatches` |
| AI 提案审阅（导航 / 全部接受拒绝 / 结构标签） | 已实现（单卡与批量裁决、结构/布局/图表/CF/DV/页面标签、跨表提示） | `SheetDiffOverlay`、`SheetEditor`；批量顺序提交 |
| 公式库 `fx` 分类速插 / 错误扫描 | 部分实现（74+ 函数自动补全、`xlsx_lint` 全表体检；分步求值弹窗仍暂缓） | `FormulaAutocomplete`、`xlsx_lint` |
| 数据工具（去重 / 转置 / Markdown 表 / 样式预设） | 已实现（去重、转置、复制 Markdown、12 套样式批次；排序弹窗） | `xlsx_edit`、`SheetDataOps`、`SortDialog`、`ConditionalFormatManager` |
| 页面设置（打印区域 / 缩放 / 适配行列） | 已实现（页面设置、打印预览、打印标题行；自动列宽仍归前端） | `page.set_setup`、打印预览；`layout.auto_fit` 未接入代理 |
| 超链接 / 批注（`<comments>`） | 未实现（WP-3.4 未纳入，暂缓项保留） | 无 OOXML 批注双向持久化 |
| 工作表结构（新增/重命名/删除/复制） | 已实现但走 S1 动作 `workbook.manage_sheet`，不并入 `xlsx_edit` 草稿事务 | 结构变更需重写 workbook 字节 + `StructureCheckpoint` |
| AI 局部修改（⌘K） | 已实现（内联弹窗、公式解释、结果解析）；**⌘K 语义由“引用至 AI”改为局部修改，⌘⇧K 承接引用** | `SheetInlineAssistPopover`、`useSheetKeyboard` |
| 网格性能 / 像素对齐 / Excel 互操作 | 自动化测试通过；10k 行 60fps、像素级对比、Microsoft Excel 重开待 Phase 2 手工验收 | `cargo test --lib`（1006）、前端 ED 测试（652） |

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-11-30 | v1.0 | 初版定稿并纳入 ED/xlsx 治理体系（`ED-X-R-16`）：对齐 BDocx `ED-X-R-08` 方案 C 卡片分组精工 Ribbon 与 macOS 毛玻璃规范，结合 Excel/WPS 表格高频能力与 Binder AI 原生特色，确立 **6 常驻 + 3 动态上下文（含 Binder 独有 `AI 提案审阅`）** 完整控件矩阵、三段辅助带、空间手柄与分阶段实施路线及已剔除项留痕 |
| 2026-12-07 | v1.1 | Phase 1–3 收口：新增 §八 实现状态（6+3 页签、图表/筛选/AI 审阅、数据工具、页面设置、结构动作、⌘K 语义变更与手工验收缺口），区分蓝图路线图阶段与总计划 WP 编号。 |
