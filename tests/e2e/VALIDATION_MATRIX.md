# Binder 完整验证矩阵（业务链 / 视觉 / 数据 / 时序）

- 状态：**ACTIVE**（QA-E2E-09，2026-12-10）
- 适用：真实 macOS `.app`（Tauri v2 + WKWebView），`e2e-harness` 构建
- 目标：把“能打开/能挂载/无 CSP”的 smoke，升级为**用户可见行为、交互状态、数据落盘、帧级时序**的验证
- 铁律：**没有 oracle 的用例不算验证；smoke PASS 不能当功能验收。**

---

## 0. 为什么重做

现有 8 条 E2E 只能证明：

```text
app 能启动 / 文件能打开 / host 能挂载 / 网关能拒绝 / 无 CSP / 进程能清理
```

它们不能证明：

```text
单元格编辑态是否可读 / 图形文本编辑是否沿用原样式 / HTML 光标是否逐行流动 /
异步编辑器是否闪烁或跳位 / 保存后的 OOXML 是否真的保留样式 / 工具栏是否随上下文变化
```

因此验证分成三层真值，任何一层失败都不能 PASS：

| 真值 | 回答的问题 | 典型证据 |
|---|---|---|
| V 视觉 | 用户看到了什么 | 截图/帧序列、计算样式、对比度、bbox、字体/填充 |
| I 交互 | 用户操作后发生了什么 | 真实事件序列、焦点、选区、光标、状态转换 |
| D 数据 | 最终写进文件的是什么 | 保存后解析 XLSX/PPTX/DOCX/HTML，重开一致 |

---

## 1. 验证分层（L0–L7）

| 层 | 名称 | 证明什么 | 是否可单独作为验收 |
|---|---|---|---|
| L0 | 启动/基础设施 | app、端口、窗口、文件路由、CSP、清理 | 否，仅 smoke |
| L1 | 业务链 | 用户从进入到保存/重开的完整链路 | 否，需 L2–L5 补证 |
| L2 | 状态转换 | 选中/编辑/提交/取消/撤销/冲突/重开 | 否，需 V/D |
| L3 | 视觉/几何 | 颜色、对比度、字体、填充、bbox、层级、光标 | 是（需证据） |
| L4 | 数据持久化 | 保存文件/重开后模型与字节正确 | 是（需证据） |
| L5 | 时序/帧 | 异步挂载、闪烁、跳位、焦点、滚动锚定 | 是（需证据） |
| L6 | 环境矩阵 | 主题、缩放、窗口、IME、长内容、慢机器 | 是（需证据） |
| L7 | 错误/恢复 | 只读、损坏、冲突、断网、崩溃恢复 | 是（需证据） |

**PASS 判定：L1 必须存在，且 L2/L3/L4/L5 中与该行为相关的层全部通过。**

---

## 2. 覆盖维度（不是按“用户点了什么”取样）

### 2.1 表面（Surface）

```text
Welcome / WorkspaceMenu / FileTree / Tabs / RichDoc / PlainText / Markdown /
HtmlCanvas / Sheet / Pptx / PreviewDocx / PreviewPptx / PreviewTable / PreviewPdf /
PreviewImage / PreviewMedia / Unsupported / Agent / DiffDecision / Settings /
CommandPalette / ShortcutHelp / ContextMenu / Export / AuthGate / Telemetry
```

### 2.2 格式（54 个格式表项）

见 §3。验证不是“每个扩展名点开一次”，而是按 **打开路径 × 编辑路径 × 预览器 × 导出目标 × 特殊语义** 分组实例化。

### 2.3 状态（每个可编辑表面）

```text
idle / selected / multi-selected / entering-edit / editing / IME-composing /
dirty / committing / committed / cancelled / blurred / undo / redo /
saving / saved / save-failed / external-changed / conflict / reopened
```

### 2.4 输入方式

```text
单击 / 双击 / 右键 / 键盘字符 / Enter / Tab / Esc / Backspace / Delete /
方向键 / Home/End / 组合键 / 中文 IME / 粘贴（纯文本/HTML/矩形） / 拖拽 /
滚轮 / 缩放 / 窗口 resize
```

### 2.5 环境

```text
light / dark / system / zoom 50% 75% 100% 125% 200% / 窗口宽窄 / 分栏 /
Retina / 长文本 / 大表格 / 多页 PPT / 慢磁盘 / 无网关 / 只读文件
```

### 2.6 时间

```text
进入编辑前 / 进入编辑第一帧 / 稳定后 / 输入中 / 提交瞬间 /
保存中 / 重开后 / 外部改写后
```

---

## 3. 格式矩阵（来自 `src/types/fileFormats.ts`，54 项）

图例：

- `O` 打开路由（editor / preview / unsupported）
- `E` 编辑入口（直接编辑或 `*.draft.*`）
- `S` 保存/重开
- `X` 导出目标
- `V` 视觉/几何
- `D` 数据落盘
- `T` 时序/帧

| ext | label | kind | open | host / preview | edit path | X | 必验重点 |
|---|---|---|---|---|---|---|---|
| `md` | Markdown | rich-doc | edit | rich_doc | 直接 | docx,html,txt,epub,pdf | 语法终态、源码标记隐藏、保存无损、导出后重开 |
| `markdown` | Markdown | rich-doc | edit | rich_doc | 直接 | 同上 | 同上 |
| `txt` | 纯文本 | text | edit | plain_text | 直接 | docx,html,md,epub,pdf | 换行/BOM/逐字保存、长文滚动、行粒度 |
| `json` | JSON | text | edit | plain_text | 直接 | — | 纯文本宿主、语法高亮、保存字节 |
| `yaml` | YAML | text | edit | plain_text | 直接 | — | 同上 |
| `yml` | YAML | text | edit | plain_text | 直接 | — | 同上 |
| `toml` | TOML | text | edit | plain_text | 直接 | — | 同上 |
| `xml` | XML | text | edit | plain_text | 直接 | — | 同上 |
| `css` | CSS | text | edit | plain_text | 直接 | — | 同上 |
| `js` | JavaScript | text | edit | plain_text | 直接 | — | 同上 |
| `ts` | TypeScript | text | edit | plain_text | 直接 | — | 同上 |
| `py` | Python | text | edit | plain_text | 直接 | — | 同上 |
| `sql` | SQL | text | edit | plain_text | 直接 | — | 同上 |
| `html` | 网页 | web | edit | html_canvas | 直接画布 | docx,md,txt,pdf | 光标逐行、text node 编辑、toolbar 上下文、script 隔离、字节保留 |
| `htm` | 网页 | web | edit | html_canvas | 直接画布 | 同上 | 同上 |
| `docx` | Word | rich-doc | preview | docx | 创建/打开 `.draft.docx` | html,md,txt,epub,pdf | 原生只读、draft 创建、富文本、页面布局、图片/表格 |
| `pptx` | 演示文稿 | presentation | preview | pptx | 创建/打开 `.draft.pptx` | pdf | 画布/命中框、双击文本编辑、run 样式、版式、保存 |
| `pptm` | 含宏演示 | presentation | preview | pptx | 只读 | — | 只读、宏不执行、明确提示 |
| `ppsx` | 放映格式 | presentation | preview | pptx | 只读 | — | 只读、页序/备注 |
| `potx` | 模板 | presentation | preview | pptx | 只读 | — | 只读、版式渲染 |
| `xlsx` | 电子表格 | spreadsheet | preview | table | 创建/打开 `.draft.xlsx` | pdf | 单元格编辑对比度、公式、样式、合并、缩放、保存 |
| `xls` | Excel 97-2003 | spreadsheet | preview | table | 只读 | — | 只读、旧版解析/提示 |
| `xlsm` | 含宏工作簿 | spreadsheet | preview | table | 只读 | — | 只读、宏不执行 |
| `xlsb` | 二进制工作簿 | spreadsheet | preview | table | 只读 | — | 只读/失败态 |
| `ods` | OpenDocument | spreadsheet | preview | table | 只读 | — | 只读/解析 |
| `csv` | CSV | spreadsheet | preview | table | 只读 | — | 编码、分隔、只读 |
| `tsv` | TSV | spreadsheet | preview | table | 只读 | — | 编码、分隔、只读 |
| `doc` | Word 97-2003 | legacy | unsupported | — | — | — | 明确不支持 + 本地打开 |
| `ppt` | PowerPoint 97-2003 | legacy | unsupported | — | — | — | 明确不支持 + 本地打开 |
| `epub` | EPUB | book | unsupported | — | — | — | 明确不支持 + 本地打开/导出源 |
| `pdf` | PDF | pdf | preview | pdf | 只读 | — | 原生渲染、页数、缩放、打印 |
| `png` | PNG | image | preview | image | 只读 | — | 尺寸/适配窗口/旋转/缩放/透明 |
| `jpg` | JPEG | image | preview | image | 只读 | — | 同上 |
| `jpeg` | JPEG | image | preview | image | 只读 | — | 同上 |
| `gif` | GIF | image | preview | image | 只读 | — | 动画首帧/播放策略 |
| `webp` | WebP | image | preview | image | 只读 | — | 解码/尺寸 |
| `svg` | SVG | image | preview | image | 只读 | — | 矢量渲染/脚本隔离 |
| `bmp` | BMP | image | preview | image | 只读 | — | 解码 |
| `avif` | AVIF | image | preview | image | 只读 | — | 解码/失败回落 |
| `ico` | ICO | image | preview | image | 只读 | — | 多尺寸选择 |
| `tif` | TIFF | image | preview | tiff | 只读 | — | utif2 转码、失败态 |
| `tiff` | TIFF | image | preview | tiff | 只读 | — | 同上 |
| `heic` | HEIC | image | preview | image | 只读 | — | WKWebView 解码/失败回落 |
| `mp4` | MP4 | video | preview | video | 只读 | — | 播放/暂停/seek/失败态 |
| `webm` | WebM | video | preview | video | 只读 | — | 同上 |
| `mov` | MOV | video | preview | video | 只读 | — | 同上 |
| `m4v` | M4V | video | preview | video | 只读 | — | 同上 |
| `ogv` | OGV | video | preview | video | 只读 | — | 同上 |
| `mp3` | MP3 | audio | preview | audio | 只读 | — | 播放/时长/失败态 |
| `wav` | WAV | audio | preview | audio | 只读 | — | 同上 |
| `ogg` | OGG | audio | preview | audio | 只读 | — | 同上 |
| `m4a` | M4A | audio | preview | audio | 只读 | — | 同上 |
| `flac` | FLAC | audio | preview | audio | 只读 | — | 同上 |
| `aac` | AAC | audio | preview | audio | 只读 | — | 同上 |

### 3.1 格式实例化规则

每个格式不是只跑一行；按能力实例化：

```text
打开路径（editor / preview / unsupported）
× 内容状态（空 / 正常 / 长内容 / 损坏 / 只读）
× 环境（light/dark × zoom × window）
× 交互（只读导航 / 编辑 / 保存 / 导出）
```

其中：

- 直接编辑格式（16 项）必须覆盖 E/S/V/D/T；
- Office 三件套必须覆盖“原生只读 + draft 创建/打开 + 编辑 + 保存/重开”；
- 只读格式（26 项）必须覆盖 O/V/T/错误态；
- unsupported（3 项）必须覆盖明确文案/本地打开，不允许空白或静默失败；
- 媒体格式必须覆盖解码失败、错误提示、无自动播放副作用。

---

## 4. 能力矩阵（来自产品能力注册表，8 capabilities / 29 variants）

| Capability / Variant | 阶段 | 格式 | 自动化现状 | 系统验证 | 必验关键点 |
|---|---|---|---|---|---|
| `CAP-DOCUMENT-RICH-EDIT` / `VAR-EDIT-BXLSX-SESSION-EDIT` | 编辑 | bxlsx | passed | pending | 原件只读；draft 单事务；类型化输入/粘贴/撤销；⌘S 原子保存 |
| 同上 / `VAR-EDIT-BXLSX-ADVANCED-VISUAL` | 编辑 | bxlsx | passed | pending | Ribbon 样式/合并/图表/条件格式/页面；SVG/PNG 导出不改会话 |
| 同上 / `VAR-EDIT-MARKDOWN-SAFE-SAVE` | 编辑 | markdown | passed | pending | 终态富文本、源码标记隐藏、未编辑不改写、不可无损不静默保存 |
| 同上 / `VAR-EDIT-HTML-ROUNDTRIP` | 编辑 | html | passed | pending | 画布直编、保存剥离探针、未改区间字节保留、script/style 不重写 |
| 同上 / `VAR-EDIT-TEXT-LINE-BLOCKS` | 编辑 | text | partial | pending | 纯文本/空行/行粒度；保存重开证据补齐 |
| 同上 / `VAR-EDIT-BDOCX-SUPPORTED-SUBSET` | 编辑 | bdocx | passed | pending | draft 创建/富文本/原生 OOXML/未改部件保留/复杂页眉限制 |
| 同上 / `VAR-OPEN-NATIVE-DOCX-PREVIEW` | 打开 | docx | passed | pending | 原生只读、draft 创建/打开、拒绝二次创建、源码不改写 |
| 同上 / `VAR-EDIT-PPTX-CANVAS` | 编辑 | pptx | passed | pending | 画布命中框、内联文本、拖拽缩放、保存/冲突、原件只读 |
| 同上 / `VAR-EDIT-PPTX-LAYOUT-SWITCH` | 编辑 | pptx | passed | pending | 版式下拉/高亮/单 op 切换/失败回滚/未改母版保留 |
| 同上 / `VAR-EDIT-PPTX-RUN-RICHTEXT` | 编辑 | pptx | passed | pending | run 偏移映射、单事务、相邻 run/继承保留、中文/实体转义 |
| 同上 / `VAR-EDIT-HTML-INSPECT-CANVAS` | 编辑 | html | passed | pending | inspect/run 双档、sandbox 无 same-origin、点选/悬停/双击文本节点 |
| 同上 / `VAR-EDIT-HTML-OP-JOURNAL` | 编辑 | html | passed | pending | 18 算子、set_text 不拍平、journal 撤销重做、保存压缩 |
| 同上 / `VAR-EXPORT-HTML-SELF-CONTAINED` | 导出 | html | passed | pending | 200ms 防抖热补丁、图片 data URL、CSP+sha256、PDF/PNG |
| `CAP-AGENT-DOCUMENT-EDIT` / `VAR-AGENT-BXLSX-DRAFT-PROPOSAL` | 代理 | bxlsx | passed | pending | 只生成建议、不直写、diff 卡片、用户裁决后才保存 |
| 同上 / `VAR-AGENT-BXLSX-INSPECT-LINT` | 代理 | bxlsx | passed | pending | 只读检查/校验结果、不改文件 |
| 同上 / `VAR-AGENT-TEXTUAL-DIFF` | 代理 | text,markdown,html | partial | blocked | 文本 diff、接受/拒绝、拒绝重放、不静默覆盖 |
| 同上 / `VAR-AGENT-BDOCX-STRUCTURED-EDIT` | 代理 | bdocx | passed | blocked | 结构化 Edit、未改块保留、决策链 |
| 同上 / `VAR-AGENT-PPTX-DIFFCARD` | 代理 | pptx | passed | pending | shape/run diff、接受/拒绝、原子保存 |
| 同上 / `VAR-AGENT-PPTX-INSPECT` | 代理 | pptx | passed | pending | 只读 inspect、版式/对象/文本真值 |
| `CAP-WORKSPACE-FILE-MANAGEMENT` / `VAR-WS-CREATE-RESOURCE` | 编辑 | md,text,html,bdocx,folder | partial | pending | 新建文件/文件夹、命名冲突、取消 |
| 同上 / `VAR-WS-DELETE-FOLDER` | 编辑 | folder | partial | pending | 删除文件/文件夹、打开标签、确认、恢复/回收站 |
| 同上 / `VAR-WS-SAVE-TIMELINE` | 保存 | md,text,html,bdocx | partial | pending | 版本时间线、保存失败保留脏态、重开 |
| `CAP-AGENT-MODEL-CONFIG` / `VAR-AG-MODEL-CONFIG` | 配置 | md,text,html,bdocx | partial | pending | 四类能力独立模型、预设/BYOK、密钥不落客户端、保存 |
| `CAP-PREVIEW-OUTPUT` / `VAR-PRV-CACHE-LOCAL-OPEN` | 打开 | docx,xlsx,pptx,pdf | passed | pending | 缓存、本地打开、原件不变、失败提示 |
| 同上 / `VAR-PRV-TOOLBAR-ADAPTIVE` | 打开 | docx,xlsx,pptx | passed | pending | 工具栏按格式/状态适配、禁用态、只读边界 |
| 同上 / `VAR-PRV-PPTX-READONLY` | 打开 | pptx | passed | pending | 只读渲染、页导航、备注、放映、无编辑副作用 |
| 同上 / `VAR-EDIT-PPTX-EXPORT-SLIDESHOW` | 保存 | pptx | passed | pending | 导出 PDF/PNG、放映退出、保存后重开 |
| `CAP-SHELL-INTERACTION` / `VAR-CTX-MENU-UNIFIED` | 外壳 | md,text,html,bdocx,folder | partial | pending | 右键项、禁用态、快捷键、点击外部关闭 |
| 同上 / `VAR-ED-SELECTION-PERSIST` | 编辑 | md,text,html,bdocx | partial | pending | 失焦保留选区、切页/切窗回来一致 |
| 同上 / `VAR-ED-SELECTION-DRAG` | 编辑 | md,text,html,bdocx | partial | pending | 拖动选区不跳位、自动滚动、松手不丢失 |
| `CAP-EDITOR-TOOLBAR-ENHANCEMENT` / `VAR-EDIT-TOOLBAR-CONTEXTUAL` | 编辑 | md,text,html,bdocx | passed | pending | 选区/光标驱动上下文、禁用/激活、菜单 |
| 同上 / `VAR-EDIT-FONT-LOCAL-LIBRARY` | 编辑 | md,html,bdocx | passed | pending | 字体列表、应用、保存/重开、缺字体回退 |
| 同上 / `VAR-EDIT-HIGHLIGHT-BACKGROUND` | 编辑 | md,html,bdocx | passed | pending | 高亮/底色、选区、保存、主题对比 |
| `CAP-AGENT-ACTION-ENGINE` / `VAR-AG-UNIFIED-ACTION-ENGINE` | 代理 | md,text,html,bdocx,docx,pptx,xlsx | passed | pending | ActionRegistry、S0/S1/S2/S3、门禁、Diff/Decision、审计 |

> 状态来源：`.governance/product-capability-registry.json`（2026-12-10）。`system_validation=pending` 表示
> 目前只有单测/组件测试，没有真实 E2E 业务链证据；不能按 `automation=passed` 推导“已验证”。

---

## 5. 用例目录（按块铺开）

> 说明：用例 ID 是稳定契约；每个 ID 可被多个格式/环境实例化。`Smoke` 只证明 L0/L1，
> 不能替代带 V/I/D/T oracle 的验收。

### B0 启动与基础设施

| ID | 场景 | 必验 oracle | 层 | 优先级 | 现状 |
|---|---|---|---|---|---|
| L0-BOOT-01 | 冷启动到欢迎页 | 窗口、版本、欢迎空态、无 CSP/error/rejection | L0 | P0 | 已有 smoke |
| L0-BOOT-02 | 重复启动/已有实例 | 单实例、焦点、端口、临时目录 | L0/L5 | P1 | 缺 |
| L0-LOG-01 | 启动日志 | 无 panic、无只读 DB、无权限错误 | L0 | P0 | 部分 |
| L0-CLEAN-01 | 退出清理 | 进程组、端口、BINDER_DATA_DIR、临时工作区 | L0 | P0 | 已有 |
| L0-GATE-01 | 本地网关 200/401/402/403 | 状态码/文案/重登/额度/封禁 | L0/L7 | P0 | 已有 |
| L0-BUILD-01 | E2E 二进制 marker | `BINDER_E2E_CONTROL_PORT`、前端 probe | L0 | P0 | 已有诊断 |
| L0-CSP-01 | 全格式打开 | CSP/errors/rejections 全空 | L0 | P0 | 部分（9 类） |
| L0-RACE-01 | 并行构建覆盖 app | 独立副本/重建提示，不产生假失败 | L0 | P1 | 已有 runbook |

### B1 工作区 / 文件树 / 标签

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| WS-OPEN-01 | 打开工作区 | 文件树完整、排序、隐藏文件、只读标记 | L1/V | P0 |
| WS-OPEN-02 | 最近工作区/打开其他文件夹 | recent 顺序、dialog 队列消费、切换投影 | L1 | P0 |
| WS-CLOSE-01 | 返回欢迎页/关闭 | 标签清理、最近记录、脏文档守卫 | L1/L4 | P0 |
| WS-CREATE-01 | 新建文件/文件夹 | 命名、冲突、取消、树刷新、磁盘存在 | L1/D | P0 |
| WS-RENAME-01 | 重命名文件/文件夹 | 打开标签路径更新、磁盘、冲突、撤销 | L1/D | P0 |
| WS-DELETE-01 | 删除文件/文件夹 | 确认、标签关闭、磁盘、恢复/回收站 | L1/D | P0 |
| WS-HIDE-01 | 软隐藏/彻底删除 | `.binder` 保留/清除、树投影、重开 | L1/D | P0 |
| WS-TABS-01 | 多标签打开/切换/关闭 | 激活态、host 正确、重复打开去重 | L1/V | P0 |
| WS-TABS-02 | 脏标签关闭/切换工作区 | 保存/放弃/取消、内容保留、无静默丢失 | L1/L4 | P0 |
| WS-TABS-03 | 标签顺序/溢出/键盘 ⌘1..9 | 顺序稳定、快捷键、滚动 | L1 | P1 |
| WS-CONTEXT-01 | 右键菜单 | 项可用/禁用、快捷键、点击外部关闭 | L1 | P1 |
| WS-RECENT-01 | 最近文件/缺失路径 | 可打开、失效提示、不崩溃 | L1/L7 | P1 |
| WS-LARGE-01 | 大工作区/深目录 | 懒加载、搜索、滚动、无卡死 | L6 | P1 |
| WS-PERM-01 | 只读/无权限目录 | 明确错误、不静默、不写 | L7 | P0 |

### B2 Markdown / TXT / 代码类

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| MD-OPEN-01 | 打开 md/markdown | 终态富文本、标题/列表/表格/代码/数学/Mermaid | L1/V | P0 |
| MD-EDIT-01 | 输入/删除/换行 | 内容、脏态、光标、撤销 | L1/L2 | P0 |
| MD-SAVE-01 | 保存/重开 | 文件字节、语法等价、未编辑不改写 | L4 | P0 |
| MD-SOURCE-01 | 源码标记隐藏 | 不显示 `#`/`**` 等标记；源码模式可查看 | V | P0 |
| MD-EXPORT-01 | docx/html/txt/epub/pdf | 文件存在、可重开、关键内容/样式 | D | P0 |
| TXT-EDIT-01 | 输入/换行/BOM/CRLF | 逐字保存、行尾保持、编码 | L1/D | P0 |
| TXT-SAVE-01 | 长文本/大文件 | 无截断、滚动、保存/重开 | L6/D | P0 |
| CODE-EDIT-01 | json/yaml/toml/xml/css/js/ts/py/sql | 纯文本宿主、语法高亮、字节保存 | L1/D | P0 |
| RICH-UNDO-01 | 撤销/重做 | 文本、样式、选区、保存后 | L2 | P0 |
| RICH-SELECT-01 | 选区拖动/失焦 | 选区保持、不跳位、工具栏上下文 | L2 | P0 |

### B3 HTML 画布

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| HTML-OPEN-01 | 打开 html/htm | 直接 HtmlCanvasEditor，不经 TipTap | L1/V | P0 |
| HTML-CARET-01 | 行内输入/Enter/方向键 | 光标逐行、无容器级跳变、滚动锚定 | L2/L5 | **P0 重点** |
| HTML-CARET-02 | Backspace 合并/Delete 拆分 | 行结构、光标位置、撤销 | L2/L5 | P0 |
| HTML-TEXT-01 | 双击文本节点 | 命中正确节点、光标落点、样式继承 | L1/V | P0 |
| HTML-TOOLBAR-01 | 选区/光标变化 | 工具栏上下文、激活态、禁用态 | V/L2 | **P0 重点** |
| HTML-SOURCE-01 | 源码/画布切换 | 未改区间字节保留、临时探针剥离 | D | P0 |
| HTML-SCRIPT-01 | inspect/run/授信 | sandbox 无 same-origin、脚本阻断/显式授信 | L7 | P0 |
| HTML-UNDO-01 | journal 撤销/重做 | 操作序列、保存后游标、重放 | L2/D | P0 |
| HTML-EXPORT-01 | self-contained/PDF/PNG | 图片内联、CSP、sha256、可打开 | D | P0 |
| HTML-CONFLICT-01 | 外部改写 | 冲突提示、不静默覆盖、可裁决 | L7 | P0 |

### B4 XLSX

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| XLSX-OPEN-01 | 原生 `.xlsx` 只读预览 | 表格渲染、只读、无编辑副作用 | L1/V | P0 |
| XLSX-DRAFT-01 | 创建/打开 `.draft.xlsx` | 原件不变、draft 路径、编辑器挂载 | L1/D | P0 |
| XLSX-CELL-01 | 选中 B5 → 进入编辑 | **编辑态文字/背景对比度、字体、边框** | L3 | **P0 缺陷** |
| XLSX-CELL-02 | 输入/回车/取消 | 值、公式栏、选区、脏态、撤销 | L1/L2 | P0 |
| XLSX-FORMULA-01 | 公式编辑/计算 | 公式文本、计算值、跨表引用 | L1/D | P0 |
| XLSX-STYLE-01 | 字体/填充/对齐/合并 | Ribbon 状态、渲染、保存 XML | L3/D | P0 |
| XLSX-PASTE-01 | 矩形粘贴/带样式 | 单事务、撤销、选区 | L2/D | P1 |
| XLSX-UNDO-01 | 撤销/重做 | 值/样式/选区/事务 | L2 | P0 |
| XLSX-SAVE-01 | ⌘S 保存/重开 | 原子写、未改部件保留、XML 值/样式 | L4 | P0 |
| XLSX-CONFLICT-01 | 外部改写 | 冲突、不覆盖、保留脏态 | L7 | P0 |
| XLSX-SHEET-01 | 增删改名/跨表公式 | 工作表结构、公式、重开 | L1/D | P1 |
| XLSX-SCROLL-01 | 大表/冻结/缩放 | 命中、滚动、渲染、无错位 | L5/L6 | P1 |
| XLSX-CHART-01 | 图表/条件格式/数据验证 | 创建/编辑/保存/重开 | D | P1 |
| XLSX-EXPORT-01 | PDF/CSV/图表 SVG/PNG | 输出存在、内容、不写工作区 | D | P1 |

### B5 PPTX

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| PPTX-OPEN-01 | 原生 `.pptx` 只读预览 | 页数/缩略图/备注/导航/放映 | L1/V | P0 |
| PPTX-DRAFT-01 | 创建/打开 `.draft.pptx` | 原件不变、draft 路径、编辑器 | L1/D | P0 |
| PPTX-SHAPE-01 | 选中/命中/多选/拖拽 | 命中框、选择态、坐标 EMU、无错位 | L2/V | P0 |
| PPTX-TEXT-01 | 双击图形进入文本编辑 | **编辑层 bbox=源图形 bbox、fill/font/颜色继承、无异步闪烁** | L3/L5 | **P0 缺陷** |
| PPTX-TEXT-02 | 输入/提交/取消/点击外部 | 文本 run、焦点、无残影、撤销 | L2 | P0 |
| PPTX-TEXT-03 | 选区/run 样式条 | 只作用于选中 run、继承保持 | L2/V | P0 |
| PPTX-LAYOUT-01 | 版式切换 | 下拉高亮、单 op、失败回滚 | L1/D | P0 |
| PPTX-OBJ-01 | 移动/缩放/旋转/组合 | 几何、锚点、撤销、保存 | L2/D | P0 |
| PPTX-SLIDE-01 | 增删/复制/重排/隐藏/备注 | 页序、缩略图、保存/重开 | L1/D | P0 |
| PPTX-MEDIA-01 | 图片/音视频 | 占位/播放/删除/保存 | L1/D | P1 |
| PPTX-TABLE-01 | 表格单元格编辑 | 命中、输入、样式、保存 | L2/D | P1 |
| PPTX-CHART-01 | 图表数据/保存 | 数据、渲染、重开 | D | P1 |
| PPTX-EXPORT-01 | PDF/PNG/放映 | 输出、退出、无副作用 | D | P1 |

### B6 只读预览 / 媒体

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| PRV-DOCX-01 | Word 预览 | 页数、分页、图片/表格、缩放、无编辑副作用 | L1/V | P0 |
| PRV-PPTX-01 | PPT 预览 | 页序、缩略图、备注、放映 | L1/V | P0 |
| PRV-XLSX-01 | Excel 预览 | 表格/画布渲染、缩放、只读 | L1/V | P0 |
| PRV-PDF-01 | PDF | 页数、缩放、打印入口 | L1/V | P0 |
| PRV-IMAGE-01 | png/jpg/jpeg/gif/webp/svg/bmp/avif/ico/tif/tiff/heic | 尺寸/适配/旋转/透明/失败回落 | L1/V/L7 | P0 |
| PRV-MEDIA-01 | mp4/webm/mov/m4v/ogv/mp3/wav/ogg/m4a/flac/aac | 播放/暂停/seek/时长/失败提示 | L1/V/L7 | P0 |
| PRV-UNSUPPORTED-01 | doc/ppt/epub | 明确不支持、无空白、本地打开 | L1/V | P0 |
| PRV-TOOLBAR-01 | 所有预览 | 适配项、禁用态、不越权 | V | P0 |
| PRV-CACHE-01 | 缓存/本地打开 | 原件不变、缓存失效、重开 | L4/L7 | P0 |
| PRV-ZOOM-01 | 50–200% / fit | 几何、清晰度、无裁切 | V | P0 |

### B7 Agent / Diff / Decision

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| AG-GATE-01 | 401/402/403/网络 | 文案、重登、额度、封禁、恢复 | L1/L7 | P0 |
| AG-SEND-01 | 发送/流式/停止/重试 | 用户消息、流式内容、取消、错误 | L1/L5 | P0 |
| AG-DIFF-01 | 文本/xlsx/pptx/bdocx diff 卡 | 结构、接受/拒绝、批量、无静默写 | L1/D | P0 |
| AG-DECISION-01 | S2/S3 决策 | 请求、批准/拒绝、落盘/回滚 | L1/D | P0 |
| AG-INSPECT-01 | 只读检查 | 结果正确、不修改文件 | D | P0 |
| AG-MODEL-01 | 四类模型配置 | 选择、保存、密钥不落客户端 | L1/D | P0 |
| AG-HISTORY-01 | 会话/浮窗 | 切换、关闭、重开、状态 | L1 | P1 |
| AG-ERROR-01 | 模型/网关失败 | 可恢复、不丢草稿、不假成功 | L7 | P0 |

### B8 Shell / Settings / Palette

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| SHELL-PALETTE-01 | ⌘⇧P 打开/过滤/执行/关闭 | 命令、焦点、Esc、设置挂载 | L1 | P0（已有） |
| SHELL-SHORTCUTS-01 | ⌘/ 速查 | 动态列表、Esc、上下文 | L1/V | P0（已有） |
| SHELL-SETTINGS-01 | 设置各页/搜索/保存 | 页签、值、持久化、关闭 | L1/D | P0 |
| SHELL-SETTINGS-02 | 账户/遥测/认证 | 登录、Strict Opt-in、文件 | L1/D | P0（部分） |
| SHELL-CONTEXT-01 | 统一右键菜单 | 可用/禁用、快捷键、关闭 | L1 | P0 |
| SHELL-NAV-01 | Rail 切换各面板 | 面板、焦点、状态保持 | L1 | P0 |
| SHELL-A11Y-01 | 键盘可达/焦点环 | Tab 顺序、Esc、回车 | L2/V | P1 |
| SHELL-WELCOME-01 | 欢迎页最近/登录 | 最近、空态、入口 | L1 | P1 |

### B9 保存 / 持久化 / 导出

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| DATA-SAVE-01 | 全编辑宿主 ⌘S | 原子性、无截断、失败保留脏态 | L4 | P0 |
| DATA-REOPEN-01 | 保存后重开 | 内容/样式/结构相等 | L4 | P0 |
| DATA-CONFLICT-01 | 外部改写/冲突 | 检测、不覆盖、裁决、丢弃 | L4/L7 | P0 |
| DATA-EXPORT-01 | 所有 exportTargets | 文件可打开、内容/样式、命名 | L4 | P0 |
| DATA-UNDO-01 | 保存/撤销/重做 | 会话版本、磁盘版本一致 | L2/L4 | P0 |
| DATA-CORRUPT-01 | 损坏/截断文件 | 明确错误、不崩溃、不覆盖 | L7 | P0 |

### B10 环境 / 视觉 / 时序

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| ENV-THEME-01 | light/dark/system | 文字/背景对比、边框、选中态 | V | P0 |
| ENV-ZOOM-01 | 50/75/100/125/200 | 几何、清晰度、无裁切、光标 | V/L5 | P0 |
| ENV-WINDOW-01 | 宽窄/分栏/resize | 布局、工具栏、无重叠 | V | P0 |
| ENV-IME-01 | 中文输入/候选/回车 | 组合态、提交、不丢字、不误发 | L2/L5 | P0 |
| ENV-LARGE-01 | 长文本/大表/多页 | 性能、滚动、无卡死 | L5/L6 | P0 |
| ENV-SLOW-01 | 慢磁盘/异步 | 加载态、超时、可取消 | L5/L7 | P1 |
| VIS-CONTRAST-01 | 所有文字表面 | WCAG ≥4.5:1（大字 ≥3:1），编辑态同样 | V | P0 |
| VIS-GEOMETRY-01 | 覆盖层/选中框/光标 | bbox 与源元素一致（≤1px） | V | P0 |
| VIS-FRAME-01 | 关键转换帧序列 | 无黑闪/白闪/残影/跳位/焦点丢失 | L5 | P0 |

### B11 错误 / 恢复

| ID | 场景 | 必验 oracle | 层 | 优先级 |
|---|---|---|---|---|
| ERR-READONLY-01 | 只读文件/目录 | 禁止写、明确提示、不丢内容 | L7 | P0 |
| ERR-MISSING-01 | 文件被删/路径失效 | 错误态、标签处理、可恢复 | L7 | P0 |
| ERR-DISK-01 | 磁盘满/写失败 | 保留脏态、错误、可重试 | L7 | P0 |
| ERR-NET-01 | 网关离线/超时 | 可重试、不假成功 | L7 | P0 |
| ERR-CRASH-01 | 异常退出/恢复 | 草稿/会话恢复，不覆盖磁盘 | L7 | P0 |
| ERR-PERM-01 | 权限拒绝 | 明确错误、无部分写入 | L7 | P0 |

---

## 6. 当前 8 条 spec 的真实覆盖

| spec | 能证明 | 不能证明 |
|---|---|---|
| `sys-cold-start` | 冷启动、欢迎空态、无 CSP | 任何编辑/视觉/数据 |
| `gw-gate-auth-matrix` | 网关 200/401/402/403 | 文档行为 |
| `sys-smoke-workspace` | 打开工作区、文件树、DOCX 预览挂载 | 编辑态、对比度、几何 |
| `ws-save-conflict-remove` | md/txt 编辑 + 冲突 + 软隐藏/删除 | XLSX/PPTX/HTML 编辑；视觉/数据解析 |
| `cloud-auth-agent` | dev 登录、402、401、遥测 | Agent 流式内容、Diff/Decision 实操 |
| `formats-open` | 9 类 host 挂载、零 CSP | 54 格式全覆盖；编辑、视觉、数据 |
| `ws-switch-workspaces` | A/B 工作区切换、投影 | 跨工作区编辑态/历史迁移 |
| `shell-palette-shortcuts` | 命令面板/快捷键速查 | 其余 Shell 表面、可访问性 |

**结论：当前 8 条全部是 L0/L1 smoke。不得再用“8/8 PASS”宣称格式/编辑功能已验证。**

---

## 7. P0 详细用例（必须最先补）

### 7.1 XLSX 单元格编辑（XLSX-CELL-01/02）

**业务链**

```text
打开 standard.xlsx（只读预览）
→ 创建编辑草稿（*.draft.xlsx）
→ 名称框输入 B5 回车
→ 双击/F2 进入编辑
→ 输入 16
→ Enter 提交
→ ⌘S 保存
→ 重开 draft
```

**必须断言**

1. 编辑前：B5 的值/样式/选区；`getComputedStyle` 的文字色、背景色、字体、字号、边框；
2. 进入编辑：编辑层/输入框 bbox 与单元格 bbox 误差 ≤1px；
3. 编辑态对比度：文字/背景 ≥4.5:1（不能黑底黑字）；
4. 输入后：值、公式栏、脏态、光标；
5. 提交后：值、选区、撤销可用；
6. 保存后：解析 `xl/worksheets/sheet1.xml` + `styles.xml`，值与样式正确；
7. 重开后：渲染和编辑态仍正确。

**证据**：编辑态截图/帧、计算样式 JSON、bbox JSON、保存文件 XML 片段。

### 7.2 PPTX 图形文本编辑（PPTX-TEXT-01/02）

**业务链**

```text
打开 standard.pptx（只读预览）
→ 创建编辑草稿（*.draft.pptx）
→ 第 2 页选中椭圆（pptx-obj-*）
→ 双击进入内联文本编辑
→ 输入/修改文本
→ 点击外部提交
→ ⌘S 保存
→ 重开
```

**必须断言**

1. 选中态 bbox、fill、font、文本；
2. 双击后 `pptx-inline-text-editor` 挂载耗时、第一帧/稳定帧；
3. 编辑层 bbox = 源图形 bbox（≤1px），fill/font/字号/颜色/对齐继承；
4. 编辑中不得出现第二个错位编辑器、白底/黑底重置、原图形消失；
5. 提交后文本/run 正确，未改对象不变；
6. 保存后解析 `ppt/slides/slide2.xml`：`a:xfrm`、`a:solidFill`、`a:rPr`、`a:t`；
7. 重开后一致。

**证据**：编辑前/第一帧/稳定帧截图，几何/样式 JSON，XML 片段。

### 7.3 HTML 光标编辑（HTML-CARET-01/02）

**业务链**

```text
打开 self-contained.html
→ 点击正文段落
→ 输入字符 → Enter 换行 → 上/下方向键跨行 → Backspace 合并
→ 保存
→ 重开
```

**必须断言**

1. 光标在文本节点内，不是容器级选区；
2. 每次按键后 caret rect 的 x/y、所在行、滚动位置；
3. 上下方向键跨行时光标保持列位置，不跳回容器开头/末尾；
4. 输入/换行/合并后文本结构与未改区间字节保留；
5. 工具栏上下文随光标/选区变化；
6. 保存后磁盘 HTML 无临时探针/`data-binder-sid`，未改区间字节保留；
7. 重开后文本/光标可继续编辑。

**证据**：按键序列、每步 caret/line rect、帧序列、保存文件 diff。

---

## 8. 可验证性改造需求（先于用例）

当前探针只有 `text/visible/class/disabled/checked/aria`，无法支撑上述 oracle。必须先补：

| 能力 | 用途 |
|---|---|
| `query` 返回 `rect` | bbox/几何一致性 |
| `query` 返回 `styles`（color/backgroundColor/font/border/opacity） | 对比度/字体/填充 |
| `selection` / `caretRect` | HTML/编辑器光标与选区 |
| `dblclick` | PPTX 图形文本编辑、HTML 文本节点 |
| `clickAt(x,y)` | 画布/图形/表格坐标命中 |
| `screenshot`/帧序列 | 视觉证据、黑闪/残影 |
| OOXML/HTML 解析 helper | 保存后数据真值 |
| 稳定等待（状态而非 sleep） | 异步编辑/保存时序 |

没有这些能力，写出来的“验证”仍然只能是 `count>0`。

### 8.1 QA-E2E-09 已补的能力

- `query` 返回 `rect` 与 `styles`（color/background/font/border/fill/stroke）；
- `dblclick`、`clickAt`（Pointer/Mouse 序列）；
- `selection`（input/textarea + contenteditable Range/clientRects）；
- `windowInfo`、按 CGWindow id 捕获 Binder 窗口截图；
- `frameQuery/Selection/ClickAt/Key/InsertText/Command`（跨沙箱 iframe）；
- key 扩展：F2/Delete/方向键/Home/End/PageUp/PageDown/Space。

### 8.2 仍缺的能力

- HTML `.ed-html-stage-iframe` 为 `sandbox="allow-scripts"`，顶层 probe 仍不能访问；
  需要产品侧 test-only in-frame probe（postMessage）——当前 HTML 光标/容器编辑只能 `UNVERIFIED`；
- 帧序列捕获（60fps/关键帧）与逐帧对比尚未实现；
- OOXML/ZIP 解析 helper 尚未接入 XLSX/PPTX 保存断言；
- 原生键盘/IME（CGEvent）仍受 AX 权限限制。

---

## 9. 执行波次

| 波次 | 内容 | 出口条件 |
|---|---|---|
| W0 | 重新标注 8 条为 SMOKE；补 oracle 能力（rect/styles/caret/dblclick/screenshot/解析） | 能力单测通过；smoke 不冒充验收 |
| W1 | XLSX-CELL、PPTX-TEXT、HTML-CARET 三条 P0 业务链 | 三条均有 V/I/D/T 证据；现缺陷被稳定复现 |
| W2 | Office draft 创建/保存/重开；Tabs/文件树生命周期；HTML 工具栏/undo/export | L1+L4 通过 |
| W3 | 54 格式预览/媒体矩阵 + 主题/缩放/IME | L3/L6/L7 通过 |
| W4 | Agent/Diff/Decision/ActionEngine 链 | L1/L4 通过 |
| W5 | 全环境矩阵、错误恢复、帧序列回归 | 全部 P0/P1 通过 |

**门禁**：W1 未通过前，不发布“格式编辑已验证”的结论；任何 P0 失败不得用 known issue 吞掉。

---

## 10. 通过/失败判定

一条用例只有同时满足以下条件才是 PASS：

```text
[ ] 真实用户事件序列（非直接改 DOM 状态）
[ ] 视觉/几何 oracle 通过（对比度、bbox、字体/填充、光标）
[ ] 交互 oracle 通过（焦点、选区、状态转换、撤销）
[ ] 保存后数据 oracle 通过（文件/模型解析）
[ ] 时序 oracle 通过（无闪烁/跳位/残影；异步有界）
[ ] 清理通过（进程/端口/临时目录）
[ ] 证据留存（截图/帧、样式/几何 JSON、文件片段、日志）
```

任一缺失 → `INCOMPLETE`，不能写 PASS。

---

## 11. 失败分类与回流

| 分类 | 例子 | 回流 |
|---|---|---|
| 产品视觉缺陷 | 黑底黑字、对比度不足 | 样式/主题负责人；最低层回归 + E2E 守链 |
| 产品交互缺陷 | 异步编辑错位、光标跳容器 | 编辑器负责人；事件/状态回归 |
| 产品数据缺陷 | 保存丢样式、未改区间被重写 | 格式引擎负责人；XML/字节回归 |
| 测试 oracle 缺口 | 只断言 host 存在 | 验证负责人；补 oracle 后才能关闭 |
| 环境/竞态 | 并行构建覆盖 app、端口占用 | runbook/隔离；不记为产品失败 |
| 已知限制 | EPUB 不支持内置阅读 | 产品边界；必须显式文案 + 用例断言，不冒充 PASS |

---

## 12. 当前已复现的 P0（2026-12-10）

| Finding | 证据 | 状态 |
|---|---|---|
| `FINDING-VIS-XLSX-01` | B5 编辑态 `color=rgb(0,0,0)` / `bg=rgb(35,38,33)`，对比度 **1.37:1**；截图 `artifacts/investigations/xlsx-b5-edit.png` | OPEN，待 ED/XLSX |
| `FINDING-VIS-PPTX-01` | 椭圆编辑层 bbox 误差 ≤2px，但背景被重置为 `rgb(15,23,42)`，源缩略图为橙色；截图 `artifacts/investigations/pptx-ellipse-editor.png` | OPEN，待 ED/PPTX |
| `FINDING-VIS-HTML-01` | `.ed-html-stage-iframe` 为 `sandbox="allow-scripts"`（无 same-origin），顶层 E2E 无法读取 selection/caret；HTML 光标问题 **UNVERIFIED** | OPEN，需 in-frame test-only probe |

## 13. 当前结论

- 现有 8 条 **全部是 smoke**，不能证明格式/编辑正确；
- 截图中的 XLSX 黑底黑字、PPTX 样式重置已由 W1 诊断稳定复现，证明新 oracle 有效；
- HTML 光标/容器编辑因 iframe 沙箱无法从顶层观察，当前只能标记 `UNVERIFIED`，不能写 PASS；
- 先补 W0 的 in-frame probe/帧序列/数据解析能力，再铺 54 格式/29 能力变体；
- 每个 PASS 必须带视觉/交互/数据/时序证据；否则记为 `INCOMPLETE`，不是“验证通过”。
