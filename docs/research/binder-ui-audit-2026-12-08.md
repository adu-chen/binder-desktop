# Binder UI / 设计系统首轮只读审计报告

> **工作组**：UI-DS（设计系统与工作台界面体验）
> **日期**：2026-12-08
> **基线 commit**：`b1a5e51c`（2026-12-08T07:50:06-06:00）
> **性质**：纯只读审计，仓库零改动；所有产物在 `/tmp/ui-audit/`
> **范围**：`src/styles.css`、`src/store/{themeStore,layoutStore}.ts`、`src/components/{brand,shell}/`、`src/shell/{App,Welcome,Workbench}.tsx`、`src/components/{settings,ag,prv,ed,ws}/` 中与 UI 外壳、视觉、交互、a11y 相关的部分；`.design-preview/` 与 `docs/binder_ui/`
> **不在范围**：编辑内核算法、IPC/Rust 业务状态机、治理受控文件

---

## 0. 审计方法与口径

### 0.1 实际执行

| 项 | 命令 / 方法 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | **exit 0**，无错误 |
| Shell/Settings 测试 | `npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx` | **2 files / 35 tests 全过**（3.25s） |
| 现有颜色门禁 | `npm run check:colors`（`scripts/audit_ui_colors.mjs`） | **exit 1**，1 条违规（`HtmlCanvasEditor.tsx:1709` 打印样式中的 `background:#fff`，属误报，见 §8） |
| 站点 token/对比度 | `npm run site:check` | **exit 0**，28/28 token 一致；6 组对比度通过 |
| CSS 解析 | Python 花括号/注释感知解析器 `analyze_css.py` | 2,768 个规则块；domain/重复/`!important`/token/z-index 统计写入 `css-anatomy.json` |
| 色值剥离 | `tsx-hex.json` + `classify_hex.py`（文件角色 + 行上下文规则） | 1,138 个 TSX hex；生产 1,039；分类结果写入 `tsx-hex-classification.json` |
| 浏览器实拍 | Chrome headless（`localhost:1420`，1440×900） | **`#root` 为空**：非 Tauri 环境 bootstrap 失败，无法作为视觉基线（见 §8.3） |
| 真实渲染素材 | `.design-preview/out/dark-mode-*.png`、`screen.html` | 仅设计稿/静态 mock，非运行态 DOM |

### 0.2 与 SYS 初筛数字的复核

| 指标 | SYS 初筛 | 本次实测 | 口径说明 |
|---|---:|---:|---|
| `src/styles.css` 行数 | 14,787 | **14,787** | 一致 |
| TSX 硬编码 `#hex` | 1,143 | **1,138**（全部）/ **1,039**（生产）/ 99（测试） | 差异约 5 处，来自是否含测试、`#rgb/#rrggbbaa`、大小写/注释口径 |
| 内联 `style={{` | 837 | **840**（生产 838 + 测试 2） | 差异 3 处，同上 |
| 暗色规则 | 51 条 | **18 条 `html[data-theme="dark"]` 规则**（含 2 条打印覆盖、27 处命中、97 行） | 51 可能按“含 dark 的行/跨文件”统计；真实 CSS 选择器规则 18 条（含 2 条打印） |
| `z-index` 2→9999 | 竞价混乱 | **98 条声明；86 条裸值 + 12 条 token；30 种不同值；2×9999、1×9998** | 见 §2.6 |
| `src/components/ui/` | 不存在 | **确认不存在** | `src/components/` 下只有 ag/brand/de/ed/prv/settings/shell/ws |

### 0.3 只读承诺与并发改动说明

- 本审计**未写入仓库任何文件**；所有脚本、截图、JSON、报告均在 `/tmp/ui-audit/`。
- 审计开始时 `git status --short` 为 33 条（24 modified + 9 untracked），已快照到 `/tmp/ui-audit/git-status-baseline.txt`。
- 审计过程中（08:09:33）出现 **12 条新的并发改动**（SYS-ACCT-0 TLS reauth 工作流：`Cargo.toml/lock`、`turn_events.rs`、`ipc/mod.rs`、`AgentPanel.tsx`、`AgentUI.test.tsx`、`agService.ts`、`Workbench.tsx`、`agStore.ts` 及 3 个 issue/scope/docs 文件）。经 diff 核对，均为账户/TLS 逻辑，不含布局/样式改动；**非本审计产生**。
- 最终 `git status --short` 为 45 条。详见 §10.E。

### 0.4 限制

1. CSS 解析器对 `@media` 内规则按选择器归类，行数是“规则体行数”近似；功能域分布以连续段落切分为主，误差 ±1–2%。
2. TSX 色值分类采用“文件角色 + 行上下文”规则，人工复核了 Top 15 文件；混合文件（EditorToolbar/PptxRibbon/RibbonContextualTabs/SheetEditor/SlideCanvasStage）的边界存在约 ±3% 主观误差。
3. 未在 Tauri WebView 中实拍运行态（本环境只有静态 mock）；视觉结论来自 CSS/TSX 静态证据与现有设计稿，不冒充真机截图结论。
4. Node/浏览器无法读取 macOS 原生交通灯实际像素；交通灯结论基于 `tauri.conf.json` 参数与 CSS 安全区推算。

---

## 1. 一页纸结论

### 1.1 六维健康度评级

| # | 维度 | 评级 | 分数 | 一句话判断 | 关键证据 |
|---|---|---|---|---|---|
| 1 | Token 与 CSS 架构 | **D+** | 48/100 | 有 token 的“形”，缺 token 的“治” | 14,787 行单文件；191 处 `!important`（95 规则）；35 个重复选择器/17 个顶层冲突；776 个 CSS hex 中 508 个是 fallback；`#c2410c` 109 次 vs 品牌 `#C24A2A` 约 11 次；98 个 z-index 中 86 个裸值 |
| 2 | 明暗双主题 | **C** | 60/100 | 主路径能看，边缘组件翻车 | 深色覆盖仅 18 条规则/97 行；12 个未定义 token 被 TSX 引用；3 个组件 / 4 个 P0 面（Byok、ToolCall 预览、ToolCall 灯箱、Spotlight toast）；82 处浅墨 rgba 不随主题；`check:colors` 当前失败 |
| 3 | 跨宿主一致性 | **C** | 62/100 | 骨架统一，血肉各长 | 四宿主共用 `.ed-rb-*` 32px 顶栏是优点；但 PPTX 宿主 CSS 为 **0 条**、`PptxRibbon.tsx` **93 处内联样式**、PPTX 全目录 255 处；图标描边 12 种值（1–3.2）、圆角 12 种值、顶栏 32 vs 34、字号 8–15px |
| 4 | 共享 UI 原语 | **D** | 38/100 | 每个弹窗都在重新发明弹窗 | 36 个文件含 dialog/aria-modal 字样、42 处 `role="dialog"`（39 处 JSX）、≥9 套 overlay DOM、14 个 `role="menu"` 文件；**0 个 focus trap**；Welcome/WorkspaceMenu 各复制一份 ~100 行移除弹窗 |
| 5 | 桌面布局与质感 | **B-** | 72/100 | 骨架像桌面应用，边界条件不像 | 86px 交通灯安全区、6px splitter、双击复位、宽度持久化都齐；但三栏 max 合计 1,196px > minWidth 1080，1080 下 center 可到 **-116px**；tab 关闭命中区约 17px |
| 6 | 键盘与 a11y | **D** | 35/100 | 鼠标可用，键盘/辅助技术不可用 | 14 个 `aria-modal` 弹窗 **0 个 focus trap**；TabStrip 的 `role=tab` 是**不可聚焦 div**；11 条 `:focus-visible` vs 32 条 `outline:none`；1 条 `prefers-reduced-motion` 覆盖不了 21 个动画 |

### 1.2 五个最重要的结论

1. **深色模式的问题不是“颜色不够黑”，而是“token 没闭合”。** `--surface-elevated`、`--border-default`、`--fg-primary`、`--status-*`、`--shadow-3` 在 CSS 中不存在，组件却用 `var(--token, #fff/#f4f6fa)` 兜底。结果：BYOK 卡和 ToolCallCard 在墨夜主题下仍是**白底浅字**（1.22:1 / 2.26:1）；UiSpotlight toast 在**浅色**主题下是 `#f4f6fa` 写在 `#FBFAF5` 上（**1.04:1**，等于隐形）。
2. **VI 的锈红在 CSS 里被“Tailwind 橙”顶替。** `styles.css` 中 `#c2410c`（orange-700）出现 **109 次**，品牌 `#C24A2A` 约 11 次；`#2563eb` 39 次。绝大多数是 `var(--rust, #c2410c)` 的 fallback，当前 token 存在所以不渲染，但它说明样式是从另一套调色板复制来的，一旦作用域缺 token 就会整块偏橙。浅色主题下 `--blue` **没有定义**，所有 `var(--blue, #2563eb)` 实际渲染为高饱和蓝，形成 VI 之外的第二个强调色。
3. **无焦点治理是系统性的，不是某个弹窗忘了。** 36 个 dialog 文件、14 个 `aria-modal`，**没有任何一个**实现 focus trap、初始焦点策略或关闭后焦点归还；TabStrip/Tab 的 `role="tab"` 是 div 且无 `tabIndex`/方向键，键盘用户无法切换文档标签；关闭按钮只有约 17px 命中区。
4. **14,787 行不是“大”，是“没有层”。** 2,768 个规则、191 个 `!important`、17 个顶层重复选择器互相覆盖（如 `.rail-btn.active .rail-btn-num` 先在 672 行设锈红、685 行又改回 `--ink-3`；`.ed-rb-med.active` 三套不同实现，最后一套还写着 `#9a3412`）。这些都是“后来补丁压前面补丁”的痕迹，拆分必须按原顺序切片，不能顺手重排。
5. **桌面骨架是资产，别在重构中弄丢。** 交通灯安全区 86px、`data-tauri-drag-region`、splitter 的 pointer capture/方向键/双击复位/localStorage 持久化、`--z-*` 雏形、双主题 token、`.ed-rb-*` 四宿主共用顶栏——这些是做得好的部分。Phase 1 的目标应是“保骨架、清债务”，而不是重画。

### 1.3 先做的七件事（低风险、高收益）

| # | 动作 | 预计 | 风险 |
|---|---|---|---|
| 1 | 补齐/删除 12 个未定义 token：`--surface-elevated`、`--border-default`、`--fg-primary`、`--status-{ok,warn,error}`、`--warning`、`--shadow-2/3`、`--blue`（浅色）、`--font-ui`、`--bg` | 0.5d | 极低；只改 token 定义或删 fallback |
| 2 | 修 3 个组件的 4 个 P0 面：UiSpotlightOverlay toast、ByokSetupCard、ToolCallCard 预览面/灯箱 | 0.5d | 低；改 `background/color` 为现有 token |
| 3 | 修 `.rail-btn.active .rail-btn-num` 重复覆盖；把 `.ed-rb-med.active` 三套合并为一套 | 0.5d | 低；需截图确认激活态 |
| 4 | 三栏宽度按视口联合钳制（side+chat ≤ vw−rail−2×gutter−centerMin），`layoutStore` 单测 | 1d | 低；不改默认值 |
| 5 | 抽 `useFocusTrap` + `useRestoreFocus` 两个 hook，先接 SettingsModal/CloseConfirmDialog/BookExportDialog | 1–2d | 低；不改 DOM 结构 |
| 6 | 给 TabStrip 加 `tabIndex`/方向键/Enter/Delete、关闭按钮 24×24 命中区与 `aria-label` | 1d | 低；测试钩子不变 |
| 7 | 加全局 `@media (prefers-reduced-motion: reduce)` 块，覆盖 `ed-spin`/skeleton/caret/diff-pulse 等非必要动画 | 0.5d | 低；纯 CSS |

---

## 2. CSS 架构与 Token 卫生

### 2.1 规模与总体判断

- `src/styles.css`：**14,787 行 / 404 KB / 2,768 个解析规则 / 2,799 个 `{`**。
- 单一文件同时承载：字体、浅色 token、深色 token、shell、DOCX 内容排版、DOCX Ribbon、XLSX、PPTX（散落）、HTML、PRV、Agent、Settings、打印、深色补丁。
- 这不是“行数问题”，而是**变更耦合**：任何一次 Ribbon 微调都要在 14.8k 行里做全局搜索；`!important` 是这种耦合的必然产物。

### 2.2 功能域行数分布（连续段落，合计 14,787）

| 行段 | 行数 | 域 | 内容 |
|---|---:|---|---|
| 1–186 | 186 | Tokens | `@font-face`、`:root` 浅色 token、深色 token（158–186） |
| 187–286 | 100 | Shell/Welcome | base、`.welcome*`、`.recent*`、全局 button |
| 287–860 | 574 | Shell | `.workbench`、titlebar、rail、tabs、splitter、wsmenu、wsremove、ctx-menu |
| 861–1125 | 265 | Editor/PRV | `.ed-toolbar` 宿主、PRV toolbar |
| 1126–1380 | 255 | Ribbon (DOCX) | 两条常驻行、Ribbon 顶栏/tab/tray |
| 1381–1397 | 17 | Editor | 编辑器状态栏旧段 |
| 1398–1834 | 437 | PRV | 表格预览、PPTX 预览、DOCX 预览 |
| 1835–2747 | 913 | Editor | DiffCard/大纲/图片/骨架/分页/DOCX 扩展节点 |
| 2748–3995 | 1,248 | Agent | 对话面板、任务编排、消息、DiffCard、InlineAssist |
| 3996–4111 | 116 | Settings | 模型配置（BYOK） |
| 4112–4191 | 80 | Modal | 关闭确认弹窗 |
| 4192–4494 | 303 | Agent | 对话区、DiffCard、GreenReview、批量裁决 |
| 4495–4796 | 302 | Shell | 文件树、搜索、内联输入、右键菜单 |
| 4797–5075 | 279 | Agent/Timeline | 时间轴面板 |
| 5076–5271 | 196 | Agent | @mention 引用 |
| 5272–5513 | 242 | Editor/Print | DOCX 分页、打印 |
| 5514–6391 | 878 | Ribbon (DOCX) | 卡片分组、菜单、主题色板、标尺 |
| 6392–6548 | 157 | Ribbon/Editor | 窄窗口、纯文本、Agent 空态 |
| 6549–7002 | 454 | Editor | 对象快捷条、属性面板、函数图、保存全部 |
| 7003–7609 | 607 | Agent | 代码块、KaTeX、脱敏、EditQueue、粘贴条、标尺 |
| 7610–8725 | 1,116 | Editor | 统一上下文面板、批注侧栏 |
| 8726–8886 | 161 | Sheet | 符号栏 + Sheet Ribbon |
| 8887–9219 | 333 | Editor | 表格手柄、文本框、环绕、分节符 |
| 9220–10131 | 912 | Ribbon | 二级菜单、主题色板、标尺、超链接浮层 |
| 10132–10931 | 800 | Editor | 图表、表格样式、封面、形状 |
| 10932–11152 | 221 | Modal | 图表数据编辑弹窗 |
| 11153–11415 | 263 | Ribbon | 图片/裁剪/图片格式 |
| 11416–12388 | 973 | Editor | 页眉页脚、插入面板、页码、乐谱、脚注 |
| 12389–12687 | 299 | Editor | 样式画廊、竖排、页面边框、多页 |
| 12688–12791 | 104 | Editor | 文档加密锁屏 |
| 12792–13045 | 254 | Sheet | 缩略图、小地图、未保存清单 |
| 13046–13531 | 486 | Settings | 设置中心模态框 |
| 13532–14315 | 784 | HTML | HTML 画布宿主 + HtmlRibbon |
| 14316–14412 | 97 | Tokens | 深色主题局部修正 |
| 14413–14501 | 89 | Editor | PlainText 宿主 |
| 14502–14658 | 157 | Modal | EPUB 导出弹窗 |
| 14659–14787 | 129 | Settings | 账户/Agent 门禁/决策回执 |

**按域汇总**：

| 域 | 行数 | 占比 |
|---|---:|---:|
| Editor（DOCX 内容/排版/对象） | 5,605 | 37.9% |
| Agent | 2,633 | 17.8% |
| Ribbon（DOCX/Sheet/图片/HTML 菜单） | 2,465 | 16.7% |
| Shell（含 Welcome/文件树/时间轴） | 976 | 6.6% |
| HTML | 784 | 5.3% |
| Settings | 731 | 4.9% |
| Modal | 458 | 3.1% |
| PRV | 437 | 3.0% |
| Sheet | 415 | 2.8% |
| Tokens（含深色补丁 97 行） | 283 | 1.9% |

> **最刺眼的比例**：Tokens + 深色补丁只占 **1.9%**，Editor 占 **37.9%**；PPTX 没有独立域（0 行专属块），这也是 PPTX 宿主最终走向 255 处内联样式的结构性原因。

### 2.3 规则健康度

| 指标 | 数值 | 说明 |
|---|---:|---|
| 解析规则块 | 2,768 | 含 `@font-face`/`@keyframes`/`@media` 内规则 |
| `!important` 声明 | **191** | 分布在 95 个规则 |
| `!important` 域分布 | Editor 136 / Ribbon 35 / Shell 8 / Tokens 6 / PPTX 4 / Agent 1 / Other 1 | 71% 在 Editor，主要是打印与 DOCX 覆盖 |
| 重复选择器（精确匹配） | **35** | 其中 17 个存在顶层重复（非 `@media`） |
| 顶层冲突选择器 | **17** | 同一选择器在多处定义不同值 |
| 疑似死类 | **35**（排除第三方/动态前缀后） | 手工确认约 20 个强候选 |
| CSS 类名总数 | 1,797 | 选择器中出现的 class 去重 |
| CSS 变量定义 | 93 个唯一名（138 条声明） | 含局部作用域 |
| CSS 变量使用 | 122 个唯一名 | 其中 41 个在 CSS 中无定义 |
| 未被使用的已定义 token | 12 | `--ink-6`、`--sp-12`、`--r-0`、`--font-serif`、`--z-titlebar`、`--z-modal-top`、`--z-anchored-pop` 等 |

#### 17 个顶层重复/冲突（必须逐条裁决）

| 选择器 | 行号 | 冲突点 | 判断 |
|---|---|---|---|
| `.rail-btn.active .rail-btn-num` | 672 / 685 | `--accent-text` → `--ink-3` | **Bug**：后一条覆盖前一条，激活数字不是锈红 |
| `.ed-img-view.selected` | 1907 / 11148 | `outline: 2px blue` → `outline: none` | 后一条为图片统一外框让位，需确认是否仍有选中反馈 |
| `.ed-docx-scaled-stage` | 1969 / 11703 | `position: absolute` → `relative` | 分页/测量两种模式，需注释来源 |
| `.editor-paper .ProseMirror.rm-paginated` | 2160 / 5298 | `background/box-shadow` 两套 | 打印/分页覆盖，需收进 print 层 |
| `.ed-paper-ruler` | 2546 / 7554 | 重复定位/尺寸 | 旧标尺 vs 新标尺 |
| `.ed-rb-seg` | 5718 / 9417 | `radius/bg/border` 被 `!important` 重置 | 后期“去底色”补丁与基础样式打架 |
| `.ed-rb-seg .ed-rb-icon-btn.active` | 5729 / 9419 | 底色 `--bg-card` → `rgba(194,74,42,.1) !important` | 同上 |
| `.ed-rb-med.active` | 5813 / 6417 / 9573 | 三套不同底色/边框/文字，含 `#9a3412` | **必须合并** |
| `.ed-rb-field input…, .ed-rb-input` | 5864 / 9566 | `radius 2px→5px`、`bg card→elevated` | 后期细线框方案覆盖 |
| `.ed-rb-symbol-row` | 6080 / 8712 | `flex-wrap: wrap → nowrap` | 符号栏单行补丁 |
| `.ed-column-chart` | 6853 / 10121 | `margin: 1em → 14px` | 重复定义 |
| `.ed-ruler-handle-first/left/right` | 7734 / 9845 等 | fallback `#2563eb` vs `#c2410c`、`top 1px→0` | 旧蓝残留 + 几何重复 |
| `.ed-rb-shape-grid` | 9195 / 10104 | 重复网格定义 | 后期覆盖 |
| `.ed-rb-symbol-pop` | 9689 / 10108 | 重复弹层定位 | 同上 |
| `.ed-rb-symbol-tabs` | 9696 / 10107 | 重复 tab 样式 | 同上 |
| `.ed-hf-template-card.is-active` | 10403 / 11466 | 同一 border，后者 `!important` | 页眉页脚补丁 |
| `.settings-plan-name` | 13440 / 14664 | 重复字号/颜色 | 账户页补丁 |

> 另有 18 个重复只发生在 `@media print` / 窄屏内（如 `.ed-rb-top`、`.ed-rb-tab`、`.docx-paper-*`），属于合法的响应式/打印覆盖，不计入“冲突”，但拆分时应进入 `print.css` / `responsive.css`，不要继续混在顶层。

#### 强候选死样式（约 20 个）

`composer-input`、`docx-nav-btn`、`docx-preview-hint`、`docx-notes-item`、`docx-notes-id`、`docx-bottom-nav`、`docx-page-indicator`、`mention-option`、`mention-picker`、`mention-doc-row`、`mention-blocks-toggle`、`mention-blocks`、`sheet-cite-pill`、`sheet-cite-pill-addr`、`workbench-pane-toggles`、`byok-form`、`diffbar-done`、`diffbar-x`、`modelcfg-sec`、`modelcfg-group-gap`。

这些类在 `src/**/*.{ts,tsx}` 中没有字面引用（已排除 `cm-*`/`ProseMirror-*`/`tok-*`/`rm-*` 等第三方或动态前缀），集中在已退役的 DOCX 预览导航、@mention 旧选择器、旧 composer、旧 diffbar。删除前需用 `git grep` 再确认一次动态拼接。

### 2.4 Token 卫生

**做得好的：**
- token 语义分层清楚：纸面 `--bg-*`、墨阶 `--ink-*`、分割线 `--rule-*`、强调 `--rust*`、语义 `--forest/--gold`、几何 `--rail-w/--side-w/--chat-w/--rb-*`、层叠 `--z-*`。
- 兼容别名（`--accent`、`--border`、`--text-primary` 等）把历史组件收敛到语义层，方向正确。
- 深色 token 覆盖了纸面、墨阶、分割线、语义色、`--accent-text`，并保留品牌锈红不变，符合 VI。

**问题：**

| 问题 | 证据 | 影响 |
|---|---|---|
| **未定义 token 被引用** | 41 个名字在 CSS 中使用但未定义；其中 `--shadow-3` 4 处无 fallback，`--shadow-2` 1 处有 fallback；`--blue` 仅在深色定义，浅色全部走 `#2563eb` fallback | 弹层阴影直接失效；浅色蓝色成为事实上的第二强调色 |
| **未使用 token 12 个** | `--ink-6`、`--sp-12`、`--r-0`、`--font-serif`、`--z-titlebar`、`--z-modal-top`、`--z-anchored-pop` 等 | 阶梯有“名义值”，但组件不用；`z-index` 仍是裸值 |
| **fallback 成为第二套色板** | 776 个 CSS hex 中 **508 个在 `var()` fallback 内**；109 次 `#c2410c`、39 次 `#2563eb`、34 次 `#334155`、32 次 `#64748b`、29 次 `#cbd5e1` | 一旦 token 作用域缺失，界面整块偏橙/偏蓝，且 fallback 与真实 token 色相不同 |
| **字体 token 指向未打包字体** | `--font-serif: "Instrument Serif", …` 但 `@font-face` 只打包 IBM Plex Sans/Mono；该 token 当前无引用 | 若未来启用会回退 Georgia，破坏 VI |
| **暗色 token 缺 `--blue` 浅色定义** | `:root` 无 `--blue`；dark 有 `#7FA6FF` | 浅色链接/选中框/缩放手柄使用高饱和 `#2563eb`，与纸感克制冲突 |

### 2.5 颜色卫生（CSS 侧）

| 指标 | 数值 |
|---|---:|
| CSS 十六进制色值出现次数 | **776** |
| 其中位于 `var(--x, #hex)` fallback | **508（65.5%）** |
| 其中直接用于声明 | **267（34.5%）** |
| `rgba()` 出现 | **396** |
| 颜色类声明使用 `var()` | **2,230** |
| 颜色类声明使用直接 hex | **209** |
| 颜色类声明使用 rgba | **276** |
| 颜色类声明使用命名色/其他 | 222 / 184 |
| **显式颜色声明的 token 覆盖率** | **约 71.5%**（2,230 / 3,121） |

**调色板漂移：**

| 色值 | CSS 次数 | 角色 | 判断 |
|---|---:|---|---|
| `#c2410c` | **109** | Tailwind orange-700，绝大多数是 `var(--rust, #c2410c)` | 与品牌 `#C24A2A` 不同色相；fallback 债务 |
| `#C24A2A` | 约 11 | 品牌 D-CLAY 锈红 | 真源 |
| `#2563eb` | 39 | Tailwind blue-600，`var(--blue, #2563eb)` | 浅色无 `--blue` 时真实渲染；VI 之外的蓝 |
| `#334155` / `#64748b` / `#cbd5e1` | 34 / 32 / 29 | Tailwind slate 系 | 旧组件/线框/次级文字 |
| `#ffffff` / `#fff` | 101 + 16 | 白底/反白 | 16 处直接白底，多数是文档预览岛（允许），少数需核 |
| `rgba(43,48,43,α)` | 82 | 浅墨投影/悬浮/边框 | 深色下几乎不可见；应改 `--rule`/`--shadow` 或 dark 覆盖 |
| `rgba(15,23,42,α)` | 66 | slate 阴影/遮罩 | 同上 |

**结论**：CSS 的“颜色真源”名义上是 token，实际上是 **token + 两套 Tailwind fallback + 文档内容色** 三层混用。Phase 1 不需要改所有 fallback，但必须：
1. 把 fallback 中的 `#c2410c` 统一为 `#C24A2A`（或删 fallback，强制 token 存在）；
2. 在 `:root` 定义 `--blue`（建议低饱和墨蓝，或直接用 `--rust`/`--forest` 语义替代）；
3. 补 `--shadow-2/3`，否则弹层没有 elevation；
4. 用脚本禁止“新增 `var(--token, #different-hex)` 且 fallback 与 token 不同”。

### 2.6 z-index 现状

- **98 条 `z-index` 声明**：86 条裸值、12 条 `var(--z-*)`。
- **30 种不同值**：`1,2,3,4,5,6,7,8,10,11,12,14,15,20,24,25,26,27,30,35,40,45,60,65,70,75,80,81,82,90,120,140,160,180,220,3200,9300/9400/9500(TSX),9998,9999`。
- 高频值：`5`×7、`2`×7、`120`×6、`6`×4、`4`×4、`40`×4、`3`×4、`12`×4、`140`×3、`90`×3。
- 两个 `9999`（标尺拖拽提示、HTML 打印根）和一个 `9998`（标尺参考线）；`UiSpotlightOverlay` 在 TSX 里另写 `9300/9400/9500/9800`。
- 已定义但**从未使用**：`--z-titlebar`、`--z-modal-top`、`--z-anchored-pop`；`--z-menu`/`--z-modal` 只覆盖了 6 处。

**判断**：不是“所有值都乱”，而是**同一语义有多个值、且 token 只覆盖了 12%**。真正的风险在未来：新增浮层只能靠“比前面大”来猜。

### 2.7 设计安全、零视觉回归的拆分蓝图

**原则：先切分、不改一行声明；先保级联顺序、不引入 `@layer`。** 现有 CSS 大量依赖源码顺序与 specificity，直接 `@layer` 会把未分层样式抬到层之上，产生不可控回归。

```
src/styles/
  index.css              # 只按原顺序 @import，不含规则
  tokens.css             # 1–157：字体 + 浅色 token
  themes-dark.css        # 158–186 + 14316–14412：深色 token 与局部补丁
  base.css               # 187–286：reset/全局 button/welcome
  shell.css              # 287–860：workbench/titlebar/rail/tabs/splitter/wsmenu
  filetree.css           # 4495–4796：文件树/搜索/右键菜单
  timeline.css           # 4797–5075
  editor-host.css        # 861–1125 + 1986–2050 + 6392–6548（宿主/骨架/纯文本）
  editor-docx.css        # 1126–1380 + 1835–2747 + 5272–5513 + 6549–7002
  editor-objects.css     # 8887–9219 + 10132–10931 + 11416–12388 + 12389–12687 + 12688–12791
  ribbon-docx.css        # 5514–6391 + 9220–10131 + 11153–11415
  ribbon-sheet.css       # 8726–8886 + 12792–13045
  ribbon-pptx.css        # 新增：从 PptxRibbon 内联样式与散落规则中抽取
  ribbon-html.css        # 13717–14315
  preview.css            # 1398–1834
  agent.css              # 2748–3995 + 4192–4494 + 7003–7609
  settings.css           # 3996–4111 + 13046–13531 + 14659–14787
  dialogs.css            # 4112–4191 + 10932–11152 + 14502–14658 + 通用 overlay
  print.css              # 所有 @media print 统一迁入（保持内部顺序）
  legacy-overrides.css   # 9384–9489 等“后期补丁”，Phase 1 原样保留，Phase 2 清退
```

**执行步骤（必须可回滚）：**

1. 记录 `git hash-object src/styles.css` 与关键选择器 computed style 快照（30 个：`.workbench`、`.app-titlebar`、`.rail`、`.tab`、`.ed-rb-top`、`.ed-rb-tab`、`.prv-toolbar`、`.agtabs`、`.settings-modal`、`.ctx-menu` 等，浅/深各一套）。
2. 用脚本按连续行段切片（不是按选择器重排），生成 `src/styles/*.css`；`index.css` 按原顺序 `@import`。
3. `main.tsx` 从 `import "./styles.css"` 改为 `import "./styles/index.css"`。
4. 验证：
   - 拼接后的规则序列与原文件逐选择器一致（可用 PostCSS 解析对比）；
   - `document.styleSheets` 规则数/顺序一致；
   - 2 个现有测试全过；
   - 1440/1280/1080 × light/dark 截图 diff = 0（Phase 0 先建立基线）；
   - 打印预览（DOCX/HTML）抽样 3 页 diff = 0。
5. 拆分完成后，才允许开始“去重/删死样式/替换 fallback”，每个提交只做一类，且带截图。

**不要做的事**：不要在拆分提交里改选择器、改 specificity、改 `!important`、改顺序、改 token 值；不要用 `@layer` 重排现有层叠；不要把 `@media print` 拆散到各域文件（先统一到 print.css，保持内部顺序）。

### 2.8 统一 `--z-*` 分层 Token 表

| Token | 建议值 | 语义 | 现有等价 |
|---|---:|---|---|
| `--z-base` | 0 | 普通文档流 | 0 / 默认 |
| `--z-raised` | 1 | 卡片内抬升/局部层叠 | 1–5 |
| `--z-sticky` | 10 | sticky 工具条/表头 | 6–15 |
| `--z-chrome` | 80 | 编辑器 toolbar/ribbon | 80/81/82/90 |
| `--z-dropdown` | 120 | 菜单/下拉/autocomplete | 120 |
| `--z-modal` | 140 | 模态遮罩与对话框 | 140 |
| `--z-drawer` | 180 | 抽屉/侧滑/模态上的浮层 | 160/180 |
| `--z-popover` | 220 | 锚定弹层/颜色板/浮层 | 220 |
| `--z-spotlight` | 900 | 导览高亮/遮罩 | 9300/9400 |
| `--z-toast` | 950 | 轻提示/保存结果 | 9500/9800 |
| `--z-debug` | 9999 | 标尺参考线/拖拽提示（仅调试/瞬时） | 9998/9999 |

**迁移映射：**

- `2,3,4,5,6,7,8,10,11,12,14,15,20,24,25,26,27,30,35,40,45,60,65,70,75` → `--z-raised` / `--z-sticky`（按“是否 sticky”二分，不保留原数字）。
- `80,81,82,90` → `--z-chrome`；`--z-toolbar`/`--z-ribbon` 作为别名保留一版。
- `120` → `--z-dropdown`；`119` backdrop 用 `calc(var(--z-dropdown) - 1)`。
- `140` → `--z-modal`；`160/180` → `--z-drawer`；`220/3200` → `--z-popover`。
- `9300/9400/9500/9800` → `--z-spotlight` / `--z-toast`（TSX 内联也改 token，不允许裸写）。
- `9998/9999` → `--z-debug`；禁止业务组件使用。
- `--z-titlebar`/`--z-modal-top`/`--z-anchored-pop` 删除或改为上述别名。

**验收**：`grep -E "z-index:\s*[0-9]" src/styles` 结果 ≤ 3 处（只允许 `--z-debug` 内部或第三方覆盖），且 `z-index: 9999` 不再出现在业务 CSS/TSX 中。

---

## 3. 明暗双主题完整度

### 3.1 机制：做得对的部分

`themeStore.ts` 的设计是干净的：

- 单一偏好 `system | light | dark`，持久化 `localStorage["binder.ui.theme"]`；
- 单一开关 `document.documentElement[data-theme]`；
- `index.html` 内联脚本在 CSS/React 前落主题，避免白闪；
- `applyResolvedTheme()` 同步 `colorScheme` 与 macOS 原生窗口主题（`getCurrentWindow().setTheme`）；
- 监听 `prefers-color-scheme`，仅 `system` 时生效；
- 组件通过 `useResolvedTheme()` 只读消费，不各自持主题状态。

**小债务**：`themeStore.ts:70` 与 `index.html` 各自硬编码 `#171916`/`#F7F5EF` 作为首屏兜底。这是合理的 boot 兜底，但应抽成 `themeBootColors` 常量或从 token 生成，避免品牌换色时漏改。

### 3.2 深色覆盖清单：18 条规则 / 97 行 / 18 个类

| 覆盖对象 | 规则数 | 说明 |
|---|---:|---|
| `::selection`（composer/msglist）与 PM 持久选区 | 2 | 深色下换蓝底 |
| `.tok-*` 代码高亮 7 类 | 7 | 关键字/字符串/数字/类型/函数/diff 增删 |
| `.settings-overlay`、`.settings-live-dot`、`.ed-unsaved-item-loc` | 3 | 设置遮罩/在线点/未保存位置 |
| 6 个浮层阴影（wsmenu/cbar/ctx/close/settings/agtabs-history） | 1 组 | 深色用黑阴影+细边 |
| 评论引用/锚点 3 组 | 3 | 琥珀色改暖色淡染 |
| 打印 token 覆盖 | 1 组 | 打印永远浅色纸面 |
| `paper-clone`/`outline-thumb-mirror` 纸张作用域 | 1 组 | 缩略图始终纸墨 |
| 深色 token 定义 | 1 块 | `html[data-theme="dark"]` |

**结论**：深色不是“每个组件一套覆盖”，而是“token 为主 + 16 条 UI 局部补丁（另 2 条打印覆盖）”。方向正确，但补丁只覆盖了最容易出问题的 6 个浮层；**大量组件仍依赖 token 是否用对**。

### 3.3 TSX 硬编码色值：精确剥离统计

**总量**：1,138 个 `#hex`（全部 TSX），其中测试 99 个，**生产 1,039 个**，分布在 54 个生产文件。

| 类别 | 次数 | 占生产 | 判定 | 典型 |
|---|---:|---:|---|---|
| **合法：文档内容调色板/渲染** | **626** | **60.3%** | ✅ 允许 | DOCX 主题色/高亮/封面、XLSX 表格样式/条件格式、PPTX 形状/图表/主题、DOCX 预览 run 颜色、SVG 图示内容 |
| **Token fallback 重复字面量** | **227** | **21.8%** | ⚠️ 债务 | `var(--bg-card, #ffffff)`、`var(--rule, #d1d5db)`、`var(--ink, #1e293b)` |
| **UI 外壳直接硬编码** | **128** | **12.3%** | ❌ 违规 | 工具栏/弹窗/按钮/状态文字/边框 |
| **主题镜像（Mermaid）** | **30** | **2.9%** | ⚠️ 技术例外 | `MessageMarkdown` 用 `dark ? "#E7EAE3" : "#2B302B"` 喂 Mermaid 变量 |
| **沉浸式演示 UI** | **23** | **2.2%** | ⚠️ 有意固定深色 | `SlideshowOverlay` 演讲者视图 |
| **导出/打印固定纸面** | **5** | **0.5%** | ✅ 允许 | `OffscreenRendererApp` 的 `#fff`/`#111827` |
| **合计** | **1,039** | 100% | | |

> 口径：先排除测试；再按“是否在 `var()` fallback / 是否 `style={{` / 是否内容调色板对象 / 文件角色”分类；混合文件（EditorToolbar/PptxRibbon/RibbonContextualTabs/SheetEditor/SlideCanvasStage）逐行人工复核。边界误差约 ±3%。

**UI 外壳 128 次的分布（Top 21）**：

| 文件 | 次数 | 主要问题 |
|---|---:|---|
| `components/ed/RibbonContextualTabs.tsx` | 20 | 虚线边框 `#cbd5e1`、危险文字 `#b91c1c`、`boxShadow #fff inset` |
| `components/ed/pptx/SlideCanvasStage.tsx` | 19 | 选中框/提示条/加载态固定蓝白（画布 overlay） |
| `components/ed/EditorToolbar.tsx` | 15 | 图标白条、分隔线 `#e5e7eb`、颜色自动 chip `#000` |
| `components/ed/SheetEditor.tsx` | 13 | 打印预览/金色提示文字 `#8C681B`、`#6B6255`、`#fff` 面板 |
| `components/ed/HtmlCanvasEditor.tsx` | 8 | 状态文字 `#475569`、全屏打印遮罩 `#fff`、编辑框 `#cbd5e1` |
| `components/ed/html/HtmlRibbon.tsx` | 8 | 徽标/提示底色 |
| `components/ed/html/HtmlInlinePrompt.tsx` | 7 | 错误文字 `#b91c1c`、输入框白底 |
| `components/ed/pptx/PptxRibbon.tsx` | 6 | 格式刷 `#fef3c7`、形状默认色 |
| `components/ed/pptx/PptxAiOutlineDialog.tsx` | 5 | 弹窗浅色底/边框 |
| `components/ed/sheet/SheetPromptDialog.tsx` | 5 | 错误 `#B91C1C`、输入框白底 |
| `components/ed/pptx/SlideThumbnailRail.tsx` | 3 | 缩略图选中框 |
| `components/ed/pptx/SlideInspectorDrawer.tsx` | 3 | 直接颜色默认值 |
| `components/ed/sheet/overlays/SortDialog.tsx` | 3 | 边框/白底 |
| `components/shell/UiSpotlightOverlay.tsx` | 2 | `#fff` 文字、`rgba(15,23,42,.38)` 遮罩 |
| `components/ed/VisualDiagramDialog.tsx` | 2 | 预览文字 `#64748b` |
| `components/ed/ReviewDocks.tsx` | 2 | 状态 `#dc2626`/`#15803d` |
| `components/ed/html/HtmlFindReplaceBar.tsx` | 2 | 输入框白底 |
| `components/ed/sheet/overlays/SheetDiffOverlay.tsx` | 2 | 反白 `#FFFFFF` |
| `components/ed/sheet/SheetRibbon.tsx` | 1 | 直接边框 |
| `components/ed/sheet/overlays/FilterPopover.tsx` | 1 | 直接边框 |
| `components/ag/ByokSetupCard.tsx` | 1 | 直接状态色（另有 12 个 fallback） |

### 3.4 深色模式高危组件 Top 20

> 评级：**P0 = 当前确定不可读/白底浅字**；**P1 = 大概率刺眼或低对比**；**P2 = 局部/边缘风险**；**P3 = 债务/潜在**。

| # | 组件 | 级别 | 证据 | 对比度/影响 |
|---:|---|---|---|---|
| 1 | `ag/ByokSetupCard.tsx` | **P0** | `background: var(--surface-elevated, #ffffff)`，但 `--surface-elevated` 未定义；卡片无 `color`，继承墨夜 `--ink` | `#E7EAE3` on `#FFFFFF` = **1.22:1**，文字近乎隐形 |
| 2 | `ag/ToolCallCard.tsx`（视觉预览面） | **P0** | 同上 `--surface-elevated`；`--text-secondary` 深色为 `#A9AEA4` | **2.26:1**；部分继承文本 1.22:1 |
| 3 | `ag/ToolCallCard.tsx`（全屏灯箱） | **P0** | 同上；全屏白底 + 深色主题浅灰文字 | 同上，且大面积白闪 |
| 4 | `shell/UiSpotlightOverlay.tsx`（toast） | **P0（浅色）** | `color: var(--fg-primary, #f4f6fa)`，`--fg-primary` 未定义；`background: var(--bg-elevated, #1e2430)` 在浅色解析为 `#FBFAF5` | **1.04:1**，浅色主题文字完全不可见 |
| 5 | `ed/PptxEditor.tsx`（AI 审阅状态卡） | **P1** | `background: card.status === "pending" ? "#eff6ff" : "#fefce8"`; 深色下仍是浅蓝/浅黄卡 | 浅卡 + 深色文字 token 可能 2–3:1；视觉白闪 |
| 6 | `ed/HtmlCanvasEditor.tsx`（状态条） | **P1** | `color: "#475569"` 深色状态文字 | `#475569` on `#171916` = **2.33:1** |
| 7 | `ed/RibbonContextualTabs.tsx`（危险项） | **P1** | `color: "#b91c1c"` / 虚线 `#cbd5e1` | `#b91c1c` on dark ≈ **3.1:1**；白 inset ring 刺眼 |
| 8 | `ed/html` 完整性告警 | **P1** | `color: #9e3520` + `rgba(182,70,46,.12)` | `#9e3520` on `#171916` = **2.51:1** |
| 9 | `ed/ReviewDocks.tsx`（错误/成功文字） | **P1** | `#dc2626` / `#15803d` | 深色 3.66 / 3.53，低于 4.5 |
| 10 | `ed/SheetEditor.tsx`（金色提示文字） | **P1** | `#8C681B` / `#B58A2E` 直接写在深色面板 | 暗底对比约 2.6–3.1 |
| 11 | `ed/SheetPromptDialog.tsx`（错误行） | **P2** | `#B91C1C` 11px | 深色约 3.4:1 |
| 12 | `ed/sheet/overlays/SheetDiffOverlay.tsx` | **P2** | `color: "#FFFFFF"` 直接写在 `var(--rust,#C24A2A)` 上 | 锈红上白字 4.47，临界；深色锈红 3.63 更差 |
| 13 | `ed/pptx/PptxRibbon.tsx`（格式刷） | **P2** | `background: "#fef3c7"` 浅黄 chip | 深色下刺眼；文字继承深色 token 可能低对比 |
| 14 | `ed/pptx/SlideCanvasStage.tsx`（选中/提示） | **P2** | 选中框 `#2563eb`、提示 `#eff6ff`/`#1d4ed8` | 画布 overlay 固定蓝，深色下与 VI 冲突 |
| 15 | `ed/sheet/overlays/SortDialog.tsx` | **P3** | 大量 `var(--x, #light)` fallback | token 存在时正常；缺 token 时白底 |
| 16 | `ed/pptx/ChartDataModal.tsx` | **P3** | 13 个 fallback（`#ffffff`/`#cbd5e1`/`#f8fafc`） | 同上 |
| 17 | `ed/pptx/SlideInspectorDrawer.tsx` | **P3** | 20 个 fallback | 同上 |
| 18 | `ed/pptx/SlideThumbnailRail.tsx` | **P3** | 13 个 fallback | 同上 |
| 19 | `ed/sheet/SheetTabBar.tsx` | **P3** | 9 个 fallback + 6 个色板 | tab 色板是内容色，边框 fallback 是债 |
| 20 | `shell/TabStrip` / `settings/SettingsModal` | **P3** | 主要用 token；`tab-badge` 反白 9px、`settings-live-dot` 固定绿 | 可读但微字；深色已有覆盖 |

**特别说明（不属于破损）**：

- `SlideshowOverlay` 的 23 个深色硬编码是**有意的沉浸式演示面**，不随应用主题变化；但应把颜色收进 `--slide-*` 局部 token，避免未来改版散改。
- `.ed-img-style-card` / `.ed-table-style-card` / `.ed-hf-template-card` / `.ed-chart-style-card` / `.ed-music-preview-box` / `.outline-sheet-grid` / `.ed-html-stage-*` 的白底是**文档内容/样式缩略图**，必须保持浅色；现有门禁已白名单。不要把它们当深色 bug 修掉。

### 3.5 对比度评估（WCAG 2.x，计算值）

| 组合 | 比值 | 结论 | 用途 |
|---|---:|---|---|
| `--ink` / `--bg-page`（浅） | **12.34** | AAA | 正文 |
| `--ink-3` / `--bg-page`（浅） | **5.57** | AA | 次级文字 |
| `--ink-4` / `--bg-page`（浅） | **3.03** | ❌ | `.label` 10px、说明文字 |
| `--ink-5` / `--bg-page`（浅） | **1.88** | ❌❌ | `.label` 变体、8–9px hint |
| `--rust` / `--bg-page`（浅） | **4.47** | 临界 | 小字锈红；建议 `--rust-2`（5.97） |
| `--gold` / `--bg-page`（浅） | **2.90** | ❌ | `.welcome-notice` 13px、dirty 文案 |
| `--ink` / `--bg-page`（深） | **14.55** | AAA | 正文 |
| `--ink-3` / `--bg-page`（深） | **7.82** | AAA | 次级 |
| `--ink-4` / `--bg-page`（深） | **4.44** | 临界 | 说明文字 |
| `--rust` / `--bg-page`（深） | **3.63** | ❌（文本） | 只应用于点/描边 |
| `--accent-text` / `--bg-page`（深） | **5.38** | AA | 深色强调文字 |
| `--gold` / `--bg-page`（深） | **8.12** | AAA | 深色金色文字 |
| 深色 `--ink` on 强制白卡 | **1.22** | ❌❌❌ | Byok/ToolCall P0 |
| 深色 `--ink-4` on 强制白卡 | **2.26** | ❌❌ | ToolCall 预览 |
| `#f4f6fa` on `#FBFAF5` | **1.04** | ❌❌❌ | Spotlight toast 浅色 |
| `#9e3520` on `#171916` | **2.51** | ❌ | HTML 告警 |
| `#475569` on `#171916` | **2.33** | ❌ | HTML 状态 |
| `#dc2626` on `#171916` | **3.66** | ❌ | ReviewDocks 错误 |
| `#15803d` on `#171916` | **3.53** | ❌ | ReviewDocks 成功 |

**微字问题**：`8px`/`8.5px`/`9px` 在 1x 显示器上已低于舒适阅读阈值；叠加 `--ink-5`（1.88:1）会出现“看得见但读不清”的标签。建议把 `.label` 从 `--ink-4` 提到 `--ink-3`，把 8px hint 提到 10px/`--ink-4`。

### 3.6 深色修复顺序

1. **P0（当天）**：定义/修正 3 个 token，改 3 个组件的 `background/color`。
2. **P1（本周）**：把 `#475569`/`#9e3520`/`#dc2626`/`#15803d`/`#8C681B` 等状态文字换成 `--ink-3`/`--accent-text`/`--forest`/`--gold`；深色下用 `--accent-text` 而非 `--rust`。
3. **P2（Phase 1）**：82 处 `rgba(43,48,43,α)` 与 66 处 `rgba(15,23,42,α)` 逐条判断：阴影/遮罩改 `--shadow-*`/`--bg-overlay`，或加 dark 覆盖。
4. **P3（Phase 2）**：迁移 227 个 TSX fallback 到原语，禁止组件自行写 fallback。

---

## 4. 跨宿主视觉一致性

### 4.1 指标矩阵

| 宿主 | 顶栏结构 | 顶栏高 | tab 高 | 主按钮 | 圆角 | 字号 | 状态栏 | 图标描边 | 专属 CSS |
|---|---|---:|---:|---|---|---|---|---|---|
| DOCX `EditorToolbar` | `.ed-toolbar.ed-rb` + `.ed-rb-top` + tray | 32 (`--rb-top-h`) | 32 | 28×26 | 2 (`--r-1`) | 12.5 (tab) / 9 (status) | 24 (`--statusbar-h`) | **1.65**（`editorToolbarIcons`） | 大量 |
| XLSX `SheetRibbon` | `.sheet-ribbon` 复用 `.ed-rb-top` | 32 | 32 | 28×26 | 2 | 12.5 | 24（`EditorStatusBar`） | 混合（内联 SVG） | 8 条 |
| PPTX `PptxRibbon` | `.ed-toolbar.ed-rb.pptx-ribbon` 复用 `.ed-rb-top` | 32 | 32 | 28×26 | 2 | 12.5 | 24（`EditorStatusBar`） | 混合 | **0 条** |
| HTML `HtmlRibbon` | `.ed-toolbar.ed-rb` 复用 | 32 | 32 | 28×26 | 2 | 12.5 | 24 | 混合 | 少量（徽标/模式） |
| PlainText | 复用 HTML/Editor 宿主 | 32 | 32 | 24 | 2 | 12 | 24 | 混合 | CodeMirror 主题 |
| PRV `PrvToolbar` | `.prv-toolbar` 三段式 | 32 | — | 26×26 | 2 | 11–12 | **无独立状态栏** | **1.8** | 约 130 行 |
| AgentPanel | `.agtabs` | **34** (`--topbar-h`) | 33.5 / active 29.5 | 26×26 | **5** | 12 | — | **1.35/1.5/2** | 大量 |
| SettingsModal | 自定义 nav + main header | 无统一顶栏 | — | 关闭 28×28 | **6 / 10** | 12 / 15 / 11.5 | — | **1.4/1.35** | 486 行 |

**一致的部分（应保留）：**
- 四个编辑器宿主的 Ribbon 顶栏都复用 `.ed-rb-top`，高度 32、tab 32、按钮 28×26、激活态 rust 下划线/底色，这是正确的“一个 Ribbon 骨架”。
- 状态栏复用 `EditorStatusBar`（DOCX/XLSX/PPTX/HTML/PlainText），高度 24、字体 9、保存态点/文案统一。
- 中心文档标签 `.tab` 与 Agent 会话标签 `.agtab` 的视觉规则几乎逐行相同（高 34、active 29.5、顶部 2px 锈红），说明视觉语言本身是统一的——只是代码复制了两份。

**不一致的部分：**
1. **顶栏 32 vs 34**：Ribbon/PRV 32，center TabStrip/Agent 34，titlebar 行 32 但元素 34（`--titlebar-h` vs `--topbar-h`）。三者并排时会出现 2px 的“台阶”。
2. **圆角 2 / 5 / 6 / 8 / 10 / 12**：Ribbon 按钮 2，Agent op 5，Settings nav 6，Settings modal 10，Chart modal 12，Workspace remove 8。没有 `--r-*` 之外的语义。
3. **图标描边 1–3.2 共 12 种值**：DOCX 1.65、Shell 1.7、PRV 1.8、Settings 1.4、Agent 1.35/1.45/1.5/1.6/2、PPTX/Sheet/HTML 内联 SVG 各不相同。设计意图（`editorToolbarIcons` 注释）是 **1.65**，实际只有 DOCX 遵守。
4. **PPTX 无宿主 CSS**：`pptx-ribbon` 在 CSS 中出现 **0 次**；`PptxRibbon.tsx` 93 处内联样式、PPTX 目录 255 处。它看起来“像”其他 Ribbon，是因为复制了 JSX 结构，而不是共享样式。
5. **PRV 无状态栏**：DOCX/XLSX/PPTX/HTML 都有 24px 状态栏，PRV 只有工具栏里的 `prv-status-pill`；在预览长文档时缺少页码/缩放等状态信息，视觉上“少一条腿”。
6. **字号 8–15px 共约 13 档**：8（hint）、8.5（zoom）、9（status）、9.5、10、10.5、11、11.5、12、12.5、13、14、15。Ribbon tab 12.5 / Settings 12 / PRV 11 / Agent 12 / status 9，没有 4px/2px 的模数关系。
7. **分割线 0.5px vs 1px**：Ribbon 内多为 0.5，部分弹层/输入框 1px；深色下 0.5px 的 `--rule` 与 1px 的 `--rule-strong` 混用。
8. **激活态三套**：Ribbon 按钮 = rust 底 + rust 边；Tab = 顶部 2px rust（无底色）；Agent op = rust 底 + 5px 圆角；Settings nav = rust 底 + 6px 圆角。语义相同、表达四种。
9. **图标尺寸**：15/16/18/20/24 混用；Ribbon 顶部 15px、tray 18px、Settings 14px、PRV 15/16px。
10. **弹窗头部/底部**：CloseDialog / Settings / wsremove / BookExport / ChartModal / SheetPrompt / PptxInline 各有自己的 padding、标题字号、按钮顺序（有的“取消→确认”，有的“确认→取消”）。

### 4.2 “拼装感/割裂感”清单（按刺眼程度）

| # | 现象 | 位置 | 建议 |
|---:|---|---|---|
| 1 | PPTX Ribbon 全靠内联样式，和 DOCX 只是“长得像” | `PptxRibbon.tsx` 93 处 `style={{` | 抽 `ribbon-pptx.css` + 共享 Ribbon 原语 |
| 2 | 图标粗细从 1 到 3.2，同一行里肉眼可见不齐 | 全部宿主 | 定 `--icon-stroke: 1.65`，SVG 统一 `strokeWidth={1.65}`；大图标 1.8 |
| 3 | 32px/34px 两套顶栏 | Ribbon vs TabStrip/Agent | 统一 `--bar-h: 32`，标签栏用 `calc(var(--bar-h) + 2px)` 明确表达 |
| 4 | 弹窗圆角 8/10/12 三种 | wsremove / settings / chart-modal | 定 `--r-dialog: 10px`，全量替换 |
| 5 | Settings 与 Agent 的按钮圆角 5/6，Ribbon 2 | 同屏可见 | 定 `--r-control: 4px`（小）、`--r-card: 6px`、`--r-dialog: 10px` |
| 6 | PRV 无状态栏，长文档预览缺页码/缩放 | `PrvPanel` | 复用 `EditorStatusBar` 的 `metrics` 模式 |
| 7 | 激活态四种表达 | Ribbon/Tab/Agent/Settings | 定“rust 底 + 细边”为主，Tab 保留顶部线作为唯一例外 |
| 8 | CloseConfirmDialog 无标题关联/无 Esc | `CloseConfirmDialog.tsx` | 用 Dialog 原语重写 |
| 9 | 两套“移除工作区”弹窗复制 | Welcome + WorkspaceMenu | 抽 `WorkspaceRemoveDialog` |
| 10 | `--shadow-3` 未定义，多个弹层没有阴影 | `.ed-rb-status-pop` 等 4 处 | 定义 shadow 阶（见 §2.4） |

### 4.3 根因

1. **没有“宿主样式层”抽象**：DOCX 的样式写在全局 CSS，PPTX 只能复制 JSX + 内联；Sheet/HTML 各补一点。共享的是 class 名，不是组件。
2. **两代 Ribbon 并存**：`.ed-tb-*`（旧双行 26/28）与 `.ed-rb-*`（新 32/64）同时存在；`EditorToolbar` 里两者都有，导致按钮高度/字号有两套。
3. **后期补丁文化**：9384–9489 一整段“去掉底色/克隆毛玻璃/统一箭头”的 `!important` 补丁，说明基础样式没有被修改，而是被覆盖。
4. **没有视觉 token 的“尺度阶”**：只有 `--sp-*`、`--r-*`，没有 `--control-h-*`、`--font-size-*`、`--icon-*`，于是每个宿主自行决定 24/26/28/32/34。

### 4.4 拉齐建议（Phase 3）

- 新增尺度 token：`--control-h-sm: 22px`、`--control-h-md: 26px`、`--control-h-lg: 32px`；`--font-2xs: 9px`、`--font-xs: 10px`、`--font-sm: 11px`、`--font-md: 12px`、`--font-lg: 14px`；`--icon-stroke: 1.65`；`--r-control: 4px`、`--r-card: 6px`、`--r-dialog: 10px`。
- 把 PPTX 的内联样式按“布局/颜色/尺寸”三类抽出：布局进 `ribbon-pptx.css`，颜色进 token，尺寸进尺度 token；保留少量动态（选中对象颜色）内联。
- 统一 4 个宿主的 Ribbon 顶栏 DOM/类名；Sheet/HTML 已经是 `.ed-rb-top`，PPTX 也是，只需把内联换成类。
- PRV 增加 `EditorStatusBar`（`metrics` 模式），至少显示页码/缩放/只读。
- 统一弹窗头部/底部：标题 14–15px/600、副标题 11.5/`--ink-4`、底部按钮右对齐、取消在左、危险在右。

---

## 5. 共享 UI 原语缺口与重复造轮子

### 5.1 现状盘点

| 指标 | 数量 | 说明 |
|---|---:|---|
| 含 `role="dialog"` / `aria-modal` 字样的生产文件 | **36** | 不含测试；含少量 selector 误命中 |
| `role="dialog"` 出现 | **42** | 其中 3 处是 selector 字符串，JSX 39 处 |
| `aria-modal="true"` 文件 | **14** | 真正的模态语义只有 14 个 |
| 独立的 dialog/overlay CSS 家族 | **9** | `close-dialog`、`settings`、`wsremove`、`book-dialog`、`ed-chart-modal`、`ed-fnplot`、`ed-music-modal`、`ed-doc-lock`、`long-text-modal` |
| 含 overlay/modal/dialog/popover/pop/menu 的 CSS 类 | **183** | 命名碎片化 |
| 含 `role="menu"` 的文件 | **14**（60 处） | 仅 23 处 `role=menuitem`；仅 `ContextMenu` 实现完整方向键 |
| Toast/通知类实现 | ≥ 5 | UiSpotlight toast、WorkspaceSaveAll、tabstrip-notice、workspace notice、tabstrip-confirm |
| 重复的“移除工作区”弹窗 | 2 份 | `Welcome.tsx` 与 `WorkspaceMenu.tsx` 各约 100 行 JSX |
| 重复的 tab 视觉 | 2 份 | `.tab` 与 `.agtab` 几乎逐行相同 |
| focus trap | **0** | 全仓无 `focusTrap`/`inert`/焦点归还 |
| `autoFocus` | 16 处 | 零散；不是统一的初始焦点策略 |

### 5.2 重复造轮子的具体证据

1. **移除工作区弹窗**：`Welcome.tsx:136-233` 与 `WorkspaceMenu.tsx:212-309` 是同一套 radio / 警告 / 确认 JSX，注释也承认 “TODO(WS-REMOVE-BACKEND): … 抽成共享 WorkspaceRemoveDialog，避免两份 JSX 漂移”。
2. **Tab 与 AgentTab**：`.tab`（800–843）与 `.agtab`（2758–2780）在高度、active 高度、顶部 2px 锈红、右侧 0.5px 分割、字体 12 上完全同构，只是类名/最大宽度不同。
3. **菜单**：`ContextMenu` 有方向键/Enter/Esc/焦点；`WorkspaceMenu` 只有 Esc，菜单项仍是普通 button；`ObjectFloatingToolbar` 有 6 个 `role=menu` 弹层但没有方向键；`GridContextMenu`、`SheetTabBar`、`PptxRibbon` 各自实现。14 个文件里只有 1 个真正遵守 menu 键盘模式。
4. **Dialog 头部/底部**：`close-dialog-head/foot`、`settings-main-hd`、`wsremove-title/actions`、`book-dialog-hd/ft`、`ed-chart-modal-head/foot`、`ed-fnplot-*` 各写一套；按钮顺序/间距/关闭按钮尺寸/标题字号都不同。
5. **通知**：`UiSpotlightOverlay` 的 toast（`role=status` + `aria-live`）、`WorkspaceSaveAll` 的浮层（`aria-live`）、`tabstrip-notice`（`role=alert`）、`workspace-save-all failed`（`role=alert`）各自定位/配色/关闭方式不同。
6. **颜色输入**：`SheetToolbarParts` 的 hex 输入、`PptxRibbon` 的 `defaultValue="#FFFFFF"`、`RibbonContextualTabs` 的 `activeCellShading`、`EditorToolbar` 的 `<input type=color>` 各写一套；没有共享的 `ColorField`。

### 5.3 首期 8 个原语（≤8，按复用频次排序）

| # | 原语 | 解决的问题 | 最小 API（建议） | 必须继承的钩子/行为 | 首批迁移 |
|---:|---|---|---|---|---|
| 1 | `Button` | 主/次/危险/幽灵、加载、图标+文字、尺寸 | `variant`, `size`, `loading`, `icon`, `danger`, `as` | 保留 `data-testid`/`data-ui-target`/`aria-*` 透传；`disabled` 不改变布局 | CloseDialog、Settings、WorkspaceRemove、BookExport |
| 2 | `IconButton` | 28×26 / 26×26 / 24×24 三档，`aria-label` 必填 | `label`（必填）, `size`, `active`, `tone` | `title` 不替代 `aria-label`；`aria-pressed` 仅在 toggle 时 | Ribbon 顶栏、PRV、Agent ops、Tab 关闭 |
| 3 | `Input` | 文本/密码/数字/hex，前后缀，错误态 | `value`, `onChange`, `invalid`, `prefix/suffix`, `size` | 保留 `aria-invalid`/`aria-describedby`；不改变现有 `name` | Settings 搜索、BYOK、SheetPrompt、SortDialog、SheetTabBar |
| 4 | `Select` | 原生/自定义下拉，键盘可达 | `options`, `value`, `onChange`, `aria-label` | 必须支持 ↑↓/Home/End/Enter/Esc；保留 `data-testid` | Ribbon 字号/字体/行距、Settings 选项 |
| 5 | `Dialog` | overlay + 焦点陷阱 + Esc + 初始焦点 + 焦点归还 + labelledby | `open`, `onClose`, `title`, `description`, `footer`, `size`, `initialFocusRef` | `role=dialog`、`aria-modal`、`aria-labelledby`、`data-testid` 由调用方透传；关闭后焦点回触发器 | CloseDialog、Settings、WorkspaceRemove、BookExport、SheetPrompt、SortDialog、ChartDataModal、FunctionPlot、MusicScore、VisualDiagram |
| 6 | `Popover` | 锚定、视口钳制、外点关闭、Esc、焦点归还 | `anchorRef`, `open`, `onClose`, `placement`, `matchWidth` | 保留现有 `left/top` 定位行为；不阻断编辑器选区 | WorkspaceMenu、颜色板、Ribbon 二级菜单、Sheet 筛选 |
| 7 | `ContextMenu` | 统一 menu/menuitem、方向键、禁用/分隔/危险、视口钳制 | `items`, `x`, `y`, `onClose` | 现有 `ContextMenu` 的 `data-ctx-index`/`role` 语义原样保留；作为唯一菜单实现 | 文件树、TabStrip、DiffCard、表格/图片、Agent 消息 |
| 8 | `Toast` / `Banner` | `status`/`alert`、堆叠、自动消失、关闭 | `tone`, `duration`, `action`, `onDismiss` | `role=status/alert`、`aria-live`；保留现有 `data-testid` | UiSpotlight toast、WorkspaceSaveAll、tabstrip-notice、workspace notice |

> `Tabs` 不在首期 8 个里，但应在 Phase 2 紧跟：`TabStrip`、`agtabs`、`Settings nav`、`Ribbon tabs` 共享“高度/激活态/溢出/键盘”四件事。可用 `Tabs` + `Tab` 两个组件承接，避免继续复制 `.tab`/`.agtab`。

### 5.4 原语落地守卫

1. **不改钩子**：所有 `data-ui-target`（18 处）、`data-testid`（283 处）、`aria-*`（810 处）必须由原语透传；迁移前后用 `git grep` diff 对比。
2. **不改 DOM 语义**：`role=dialog`/`role=menu`/`role=tab` 保持不变；只加行为，不改标签层级（除非修 TabStrip 的 button-in-tab）。
3. **每个原语先写测试**：焦点陷阱（Tab 循环/Shift+Tab）、Esc、外点、焦点归还、`aria-labelledby`、禁用态；用 `@testing-library/user-event` 而不是只 `fireEvent`。
4. **先做“壳”不做“皮”**：Phase 2 只统一行为/DOM/aria，视觉值仍走现有 class；Phase 3 再统一尺寸/圆角/字号，避免一次改两层。
5. **一次只迁一个宿主**：先 Settings/CloseDialog（低频、易测），再 Sheet/PPTX 弹窗，最后 Ribbon 菜单（高频、回归面大）。

---

## 6. 工作台布局、窄屏响应式与桌面原生细节

### 6.1 `AppTitleBar`（macOS 交通灯与拖拽）

**做得好的：**
- `tauri.conf.json`：`titleBarStyle: "Overlay"`、`hiddenTitle: true`、`trafficLightPosition: {x:14,y:17}`，与 34px 标题栏中心对齐。
- `.app-titlebar` 用 `grid-template-columns: 86px 1fr 86px` 预留交通灯安全区；工作台标题栏宽度 `calc(var(--rail-w) + var(--side-w))`，侧栏隐藏时收窄到 86px，避免遮挡。
- `data-tauri-drag-region="deep"` + 路径按钮 `data-tauri-drag-region="false"`，拖拽与点击复制路径不冲突。
- 路径按钮有 `title`/`aria-label`/`is-copied` 反馈，复制失败静默（可接受）。

**问题：**
- `--titlebar-h: 32px` 与 `--topbar-h: 34px` 并存；`.workbench > .app-titlebar` 高 34 但 grid 行高 32，元素比行多 2px，靠 z-index 6 覆盖到 work 顶部。视觉上通常没问题，但这是“用覆盖补布局”，在缩放/窄屏下容易出现 2px 缝。
- 标题栏右侧也预留 86px（`1fr` 两侧对称），在 316px 宽（rail 44 + side 272）时，路径可用宽度只有约 **120px**，长路径会严重截断；窄屏 900 的媒体查询才把右列改成 24px。
- `title` 与 `pathLabel` 同时存在时，`title` 在 grid 第 2 列，`pathLabel` 也在第 2 列，二者会重叠/挤压；当前 Workbench 不同时传，但 API 没有约束。
- 交通灯安全区 86px 是硬编码；若 macOS 改变交通灯尺寸或用户开启“增大指针”，需要重新量。建议用 `env()`/Tauri 参数推导，至少在注释里写明依据。

### 6.2 `LeftRail`

- 44px 宽、32×36 按钮、激活态左侧 3px 锈红条（`left:-6px`，落在 44px 轨道内），视觉节奏正确。
- 四个模块按钮用 `aria-pressed`，但**可访问名是 “WS I·A” 而不是“工作区”**：按钮内容是 `<span>WS</span><span>I·A</span>`，`title="工作区"` 只在无内容时作为名称兜底。屏幕阅读器会读“WS I A”。应加 `aria-label={it.label}`（或视觉隐藏文本）。
- 工作台父组 `rail-ws-group` 展开“编辑/构建”子模式，构建按钮 `aria-disabled` + `onClick preventDefault`，但仍是可聚焦按钮；`aria-pressed={false}` + `aria-disabled` 组合可用，建议加 `tabIndex={-1}` 或明确“规划中”提示。
- 底部“窗口显隐”弹出组：有 `aria-expanded`/`aria-controls`/`aria-pressed`，外点关闭；无 Esc 关闭、无焦点归还、无方向键。整体可用，但键盘体验不完整。
- 时间轴/设置按钮有 `aria-label`，好。

### 6.3 `TabStrip`

**结构：**
```
div.tabstrip-wrap[data-tauri-drag-region]
  div.tabstrip[role=tablist]
    div.tab[role=tab][draggable]  ← 不可聚焦
      span.tab-glyph
      span.tab-name
      span.tab-dot / tab-badge / tab-spinner
      button.tab-close             ← 可聚焦，但嵌套在 role=tab 内
  ContextMenu
  tabstrip-notice[role=alert]
  tabstrip-confirm[role=alertdialog]
```

**问题：**
1. **键盘不可切换**：`role="tab"` 的 div 没有 `tabIndex`、没有 `onKeyDown`；Tab 键只能到关闭按钮，无法激活/切换标签。`aria-selected` 存在但无法操作。
2. **嵌套交互元素**：`button.tab-close` 在 `role="tab"` 内，违反 ARIA tab 的“tab 内不应有交互子元素”惯例；应把关闭按钮移出 tab 或改为 tab 的 action。
3. **关闭命中区**：`.tab-close` 只有 `padding:0 2px`、font-size 13、无宽高，实际约 **17×17**，低于 24×24 推荐值；且 `title="关闭"` 没有 `aria-label`（title 可作名称但不稳定）。
4. **拖拽双通道**：HTML5 `draggable` + `onDragStart`（引用拖出）与 pointer 拖动排序（阈值 6px）同时存在，手指/鼠标移动时可能同时触发原生 drag 与 reorder；需要明确“按住 Alt 拖出 / 普通拖动排序”的互斥规则。
5. **溢出**：`.tabstrip` 横向滚动、滚轮转横滚、激活滚入视区，做得完整；但 200px max-width + 关闭按钮 + dirty/badge，窄屏时标签名可能只剩 2–3 个字。
6. **确认条**：`tabstrip-confirm` 是 `role=alertdialog` 但无 `aria-modal`、无焦点管理；它出现在标签栏下方，键盘焦点仍在原处。

### 6.4 `Splitter`

**做得好的：**
- 6px gutter 轨，`role="separator"`、`aria-orientation="vertical"`、`tabIndex=0`；
- pointer capture、`touch-action:none`、拖拽时 `body` cursor/user-select 处理；
- 方向键 ±16px、双击复位、`layoutStore` 持久化、`clampWidth` 单测；
- hover/focus 时中缝变 2px 锈红，视觉反馈清楚。

**问题：**
1. **没有 `aria-valuenow/min/max`**：separator 可聚焦但没有值语义，屏幕阅读器不知道当前宽度；方向键调整也没有 `aria-valuetext` 播报。
2. **没有 `aria-controls`**：不知道控制的是 side/chat 哪个面板。
3. **没有 Home/End**：键盘只能 16px 步进，无法快速到 min/max。
4. **组合宽度未按视口钳制**：见 §6.6，这是实际布局 bug。
5. **卸载时未清理 `body.style.cursor/userSelect`**：如果拖拽中组件卸载（切换 workspace/隐藏面板），body 可能残留 `col-resize`/`user-select:none`。

### 6.5 `Welcome` 空态

- 结构简单：wordmark 44px、副标题、打开按钮、disabled 登录按钮、最近列表（loading/error/empty/ready 四态）、错误重试。
- 优点：四态完整，错误有重试，最近列表有移除按钮（带 `aria-label`）。
- 问题：
  1. `登录（AI 功能）` 是 disabled ghost 按钮，**没有说明为什么不可用**（没有 title/aria-describedby/提示文案）；用户会以为是 bug。
  2. `.actions` 纵向按钮没有统一宽度（CSS `display:flex; flex-direction:column`，按钮宽度由内容决定），视觉上两行按钮左对齐但长短不一；建议 `align-items:stretch` + `max-width:320px`。
  3. `.recent-item` 路径文本是否 ellipsis 需确认（CSS 未见 `overflow` 规则），长路径可能撑破 320px 容器；`recent-row` 的移除按钮 24px，命中区尚可。
  4. 欢迎页也复制了一份“移除工作区”弹窗（见 §5.2）。
  5. 空态没有“拖入文件/打开最近”的键盘焦点顺序设计；Tab 顺序是 打开→登录(disabled 跳过)→最近项→移除，尚可，但没有 `autoFocus`。

### 6.6 1024 / 900 宽度：三栏挤压与裁切

**布局公式**（`.work`）：
```
rail 44 + side(sideW) + gutter 6 + center(1fr, min 0) + gutter 6 + chat(chatW)
```
`layoutStore` 允许 `side 180–520`、`chat 280–620`。单个值都钳制了，但**没有联合钳制**。

| 视口 | side / chat | center 计算值 | 结果 |
|---:|---|---:|---|
| 1440 | 272 / 372（默认） | 740 | 正常 |
| 1440 | 520 / 620（双 max） | **244** | 编辑器被压到 244px |
| 1280 | 520 / 620 | **84** | 几乎不可用 |
| 1080（Tauri minWidth） | 272 / 372 | **380** | 可用（设计目标） |
| 1080 | 520 / 620 | **−116** | **center 被 `minmax(0,1fr)` 压到 0，三栏溢出/互相覆盖** |
| 1024 | 272 / 372 | **324** | 低于 minWidth，仍可渲染但 Ribbon 三列已很挤 |
| 900 | 272 / 372 | **200** | 标签/工具栏开始裁切 |
| 900 | 520 / 620 | **−296** | 完全崩坏 |

**结论：**
- 1080 是 Tauri 的最小宽度，默认布局可用；但用户把 side/chat 拖大后缩小窗口，`localStorage` 里仍是 520/620，**center 会被压成 0**。这是“合法操作序列导致非法布局”，属于 P1。
- 1024/900 低于产品 `minWidth`，严格说不是受支持窗口；但浏览器 dev/预览、外接低分辨率屏、未来 Web 版都可能到达。当前只有 `@media (max-width:900px)` 改标题栏，没有三栏回退（抽屉/浮层/自动收起 side/chat），所以 1024 以下不能声称“响应式可用”。
- 900 时 `.app-titlebar` 右列从 86 改 24，但 `.workbench > .app-titlebar` 宽度仍是 rail+side=316；路径可用宽度约 316−86−24−24=182px，仍很窄。
- Ribbon 在 1199 以下进入紧凑模式（隐藏 hint/status、icon 24），在 1080 时 center 380 可用；1024 时 center 324，Ribbon 三列 `minmax(64,1fr) / max-content / minmax(64,1fr)` 会被 max-content 的 tabs 撑开，左右快速区压缩，可能出现横向滚动/裁切。

**建议：**
1. `layoutStore` 增加 `clampToViewport(sideW, chatW, viewportW)`：保证 `side + chat ≤ vw − rail − 2*gutter − centerMin`（centerMin 建议 360–420）；resize 时重新钳制并持久化。
2. 在 1080–1199 保留“三栏”；<1080 自动收起 side 或 chat 为 overlay/drawer（用户可手动恢复）；<900 进入“单栏 + 抽屉”模式。
3. 为 TabStrip 增加“窄屏只显示图标 + dirty 点”的紧凑态；关闭按钮 24×24。
4. 用 `ResizeObserver`/`window.matchMedia` 做断点，而不是只靠 CSS 固定列；布局状态与 Tauri 窗口尺寸联动。

### 6.7 桌面原生细节清单

| 项 | 现状 | 风险/建议 |
|---|---|---|
| 交通灯安全区 | 86px，x=14/y=17 | 与 34px 标题栏匹配；建议注释依据，并在 macOS 大字号下实测 |
| 拖拽区 | titlebar/tabstrip/rail/agtabs 都有 `data-tauri-drag-region` | 子元素交互需显式 `="false"`；目前只有路径按钮做了，Tab/Agent 标签未做，需实测点击是否被拖拽吞掉 |
| 窗口最小尺寸 | 1080×600 | 与 `@media(max-width:900)` 不一致；建议要么提高断点，要么统一 minWidth |
| 原生标题栏主题 | `setTheme(resolved)` | 已做；失败静默，可接受 |
| 双击标题栏缩放 | 依赖系统 | 未验证；Tauri overlay 下需确认 |
| 右键菜单 | 自定义 ContextMenu | 未禁用系统菜单？编辑器区可能同时弹系统菜单，需实测 |
| 滚动条 | 多处 `::-webkit-scrollbar { display:none }` | 隐藏滚动条降低可发现性；至少保留 hover 显示/键盘可达 |
| 字体平滑 | `-webkit-font-smoothing: antialiased` | macOS 上偏细；小字号 8–9px 会更难读 |
| 全屏/演示 | SlideshowOverlay 固定深色 | 有意设计；退出路径/Esc 已有 |
| 高 DPI | 0.5px 边框 | Retina 正常；1x 外接屏可能消失/变粗，需真机走查 |

---

## 7. 键盘交互、焦点管理与可访问性

### 7.1 对话框矩阵（36 个文件 / 14 个 aria-modal）

| 文件 | aria-modal | 可访问名 | Esc | 初始焦点 | focus trap | 焦点归还 |
|---|---|---|---|---|---|---|
| `settings/SettingsModal.tsx` | ✅ | ✅ `aria-label="设置"` | ✅ | ❌ | ❌ | ❌ |
| `shell/CloseConfirmDialog.tsx` | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `shell/WorkspaceMenu.tsx`（remove dialog） | ✅ | ✅ `aria-labelledby` | ✅ | ✅ radio | ❌ | ❌ |
| `shell/ContextMenu.tsx` | —（menu） | ✅ `role=menu` | ✅ | ✅ 菜单容器 | ❌（menu 不需要） | ❌ |
| `ws/BookExportDialog.tsx` | ✅ | ✅ `aria-label` | ✅ | ❌ | ❌ | ❌ |
| `ed/ChartDataModal.tsx` | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/pptx/ChartDataModal.tsx` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ed/FunctionPlotDialog.tsx` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ed/MusicScoreDialog.tsx` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ed/VisualDiagramDialog.tsx` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ed/shell`（DocLockOverlay） | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| `ed/sheet/SheetPromptDialog.tsx` | ❌（有 role=dialog） | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/sheet/overlays/SortDialog.tsx` | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| `ed/pptx/PptxAiOutlineDialog.tsx` | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/pptx/PptxInlineAiPopover.tsx` | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/html/HtmlInlinePrompt.tsx` | ❌ | ✅ | ✅ | ✅ | ❌ | ❌ |
| `ag/Composer.tsx` / `MessageList.tsx` / `ToolCallCard.tsx` | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/sheet/overlays/FilterPopover.tsx` | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `ed/sheet/overlays/ConditionalFormatManager.tsx` | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |

**汇总：**
- 14 个 `aria-modal` 中：**8 个有 Esc**、**3 个有 autoFocus**、**0 个有 focus trap**、**0 个有焦点归还**。
- 36 个含 dialog 字样的文件：22 个有 Esc、8 个有 autoFocus、34 个有可访问名、**1 个无名称**（`CloseConfirmDialog`；`PrvPanel` 只是 selector 字符串误命中）。
- 关闭方式：有的 Esc，有的点遮罩，有的只能点按钮；没有统一。

### 7.2 关键缺陷

1. **CloseConfirmDialog 是“最该可靠”的弹窗，却最弱**：`role=dialog aria-modal`，但没有 `aria-labelledby`（标题是 div）、没有 Esc、没有初始焦点、没有 trap、没有焦点归还。用户在关闭应用时如果只用键盘，焦点可能仍在背景按钮上。
2. **SettingsModal 没有 trap/初始焦点**：打开后 Tab 可以走到背景的 rail/tabstrip；关闭后焦点回到 body，不回到触发按钮。Esc 有，但 `e.stopPropagation()` 只在 window 监听，可能与编辑器 Esc 冲突。
3. **FunctionPlot/VisualDiagram/MusicScore/PptxChartData 没有 Esc**：点遮罩可关（部分），键盘只能找关闭按钮。
4. **WorkspaceMenu 的 menu 语义不完整**：`role=menu` 但子项是普通 button（无 `role=menuitem`），没有方向键/Home/End，打开后焦点不进入菜单；Esc 关闭但不归还焦点。对比 `ContextMenu` 的完整实现，说明团队已有正确范式，只是没有复用。
5. **TabStrip 键盘不可用**（见 §6.3）：这是 a11y 的最高优先级之一，因为它是工作台的主导航。
6. **自定义 dropdown 多依赖 `<details>/<summary>`**：原生键盘可用是优点；但 `role=menu` 的浮层（ObjectFloatingToolbar 等）没有方向键，`aria-haspopup` 和 `aria-expanded` 有，行为不完整。

### 7.3 焦点环与动效

- **`:focus-visible` 仅 11 条**，而 `outline: none` 32 条。很多输入框用 `border-color` 代替 outline（可接受），但自定义 div/按钮（`.ctx-menu-item`、`.pane-splitter`、`.side-tab`）需要确保有可见反馈：
  - `.ctx-menu-item:focus-visible` 用背景色替代 outline，可接受；
  - `.pane-splitter:focus-visible` 用 2px 锈红中缝，可接受；
  - `.side-tab:focus-visible` 1px rust-tint，偏弱；
  - `.ed-rb-icon-btn`、`.tab`、`.agtab`、`.rail-btn` 没有自定义 focus-visible，依赖 UA 默认环；在深色/自定义背景上可能对比不足。
- **建议**：全局 `:focus-visible { outline: 2px solid var(--rust-tint); outline-offset: 2px; }`，对 `outline:none` 的输入框保留 `border-color` + `box-shadow` 双保险；不要在全局去掉 outline。
- **动效**：21 个 `animation:`、13 个 `@keyframes`、72 个 `transition:`；`prefers-reduced-motion` 只有 1 条（`.ag-shimmer`）。未降级的包括：`ed-spin`（加载 spinner）、`ed-indeterminate`、`msg-caret-blink`、`sendbusy`、`composer-send-blink`、`diff-fill`、`diffcard-pulse-ring`、`diffLocatePulse`、`edBlockLocatePulse`、`uiSpotlightBreath`。其中 spinner/进度是必要反馈，可保留但降低速度；闪烁/呼吸/位移应降级。
- **建议**：在 `base.css` 加：
  ```css
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.001ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.001ms !important;
      scroll-behavior: auto !important;
    }
    .ag-shimmer, .ui-spotlight-frame, .diffcard-pulse-ring { animation: none !important; }
  }
  ```
  并在 TSX 中对 `matchMedia('(prefers-reduced-motion: reduce)')` 的滚动/自动播放做短路。

### 7.4 其他 a11y 观察

| 项 | 现状 | 建议 |
|---|---|---|
| 图标按钮名称 | Ribbon/PRV/Agent 多数有 `aria-label`；Tab 关闭只有 `title` | 所有 icon-only 按钮强制 `aria-label`，`title` 只作补充 |
| Rail 按钮名称 | 内容是 “WS / I·A”，可访问名不是“工作区” | `aria-label={label}` 或 sr-only 文本 |
| `aria-live` | 9 处；toast/status 基本覆盖 | 动态保存状态/错误用 `role=status/alert` + `aria-live`；避免一次性播报整段 |
| 颜色语义 | dirty 点仅颜色 + `aria-label`；badge 数字有文本 | 增加文字/形状差异（如 dot + “未保存”），不要只靠颜色 |
| 表格/网格 | Sheet/表格有 `role=grid` 等 | 保持；确保方向键/Enter 行为与角色匹配 |
| 语言 | `html lang="zh-CN"` | 好；英文缩写（DOC/PPT）需 `lang` 或 aria-label 说明 |
| 缩放 | 200% 浏览器缩放未验证 | 需在 Phase 3 真机走查；固定 px 高度（24/32/34）可能裁切文字 |

---

## 8. 实跑基线与 UI 验证策略

### 8.1 实跑结果

```
npx tsc --noEmit
EXIT: 0

npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx
✓ src/components/settings/SettingsModal.test.tsx (9 tests)
✓ src/components/shell/ShellComponents.test.tsx (26 tests)
Test Files  2 passed (2)
Tests       35 passed (35)
EXIT: 0

npm run check:colors
[audit_ui_colors] 1 violation(s):
  src/components/ed/HtmlCanvasEditor.tsx :: (inline) :: 1709: ... @media print ... background: #fff ...
EXIT: 1

npm run site:check
ok 28/28 shared tokens match src/styles.css
ok 6/6 contrast pairs
EXIT: 0
```

**结论**：
- 类型/现有测试健康，UI 行为测试覆盖面不错（关闭编排、TabStrip 右键/拖出、ContextMenu 键盘、WorkspaceSaveAll、Settings 搜索/Esc）。
- 现有颜色门禁**当前是红的**，且是误报：它没有剥掉 TSX 内 `<style>{`@media print ...`}</style>` 的打印块。应把 `stripPrintBlocks` 同样应用到 TSX 的 `@media print` 字符串，或把该行加入白名单并注释理由。
- 门禁只检查“不透明白底/半透明白面板”，**不检查**：未定义 token、`var(--x, #fff)` fallback、浅色文字写在 token 背景、`rgba(43,48,43,α)` 深色失效、对比度、focus trap。它给了虚假的安全感。

### 8.2 现有测试的盲区

- 34 个 UI 测试全是 JSDOM 行为/文本断言，没有 `getComputedStyle`、没有布局尺寸、没有截图。
- JSDOM 不加载真实字体、不做布局、不支持 `:focus-visible`/`prefers-reduced-motion`、不计算对比度；因此：
  - 32 vs 34 高度、17px 关闭按钮、200px 标签、三栏负宽，测试都发现不了；
  - 深色白底浅字、1.04:1 toast，测试也发现不了；
  - focus trap、Esc、焦点归还，现有测试只覆盖了 ContextMenu 的 Esc/方向键，没有覆盖 Dialog。

### 8.3 视觉验证工作流建议

**目标**：让“CSS/TSX 改动 → 双主题 × 多宽度 × 多宿主截图 → diff → 人工裁决”成为可重复流程，而不是靠 jsdom 盲调。

#### A. 先建立“可截图的真实壳”

当前 `localhost:1420` 在 Chrome headless 下 `#root` 为空（Tauri bootstrap 依赖），不能直接截图。三个选项：

1. **Tauri WebView 截图（最真实，推荐）**：
   - 用 `npm run tauri dev` 启动；在 DevTools/自动化中用 `tauri-driver` + WebDriver，或加一个仅 dev 的 `window.__BINDER_SHOT__` 钩子调用 `html2canvas`/`screencapture`。
   - 优点：真实字体、真实交通灯、真实滚动条、真实 DPI；缺点：CI 重。
2. **浏览器 boot shim（最快）**：
   - 在 `main.tsx` 或 Vite dev 插件里 mock `@tauri-apps/api` 的 `invoke`/`getCurrentWindow`/`listen`，让 `Welcome` 能渲染；workbench 需要 mock workspace 投影。
   - 优点：Playwright/Chrome 可直接跑；缺点：不是原生壳，交通灯/窗口效果需另测。
3. **静态设计稿（现有）**：
   - `.design-preview/screen.html` + `themes.css` 是设计方向稿，不是产品 CSS；只能验证“设计意图”，不能验证实现。不要用它替代产品截图。

#### B. 截图矩阵（最小可用）

| 维度 | 取值 | 数量 |
|---|---|---:|
| 主题 | light / dark | 2 |
| 宽度 | 1440 / 1280 / 1080（+ 1024/900 作为 dev 兜底） | 3–5 |
| 宿主 | Welcome / DOCX / XLSX / PPTX / HTML / PlainText / PRV / Agent / Settings / 关闭弹窗 | 10 |
| 状态 | 默认 / 空态 / 脏态 / 弹窗打开 / 窄屏 | 3–5 |

首批 20 张：Welcome(2)、DOCX(2)、XLSX(2)、PPTX(2)、HTML(2)、PRV(2)、Agent(2)、Settings(2)、CloseDialog(2)、窄屏 1080(2)。

#### C. diff 与阈值

- 用 Playwright `toHaveScreenshot` 或 `pixelmatch`：`threshold: 0.1`、`maxDiffPixelRatio: 0.01`；字体渲染差异用 `deviceScaleFactor: 2` 固定。
- 每张图固定：`prefers-color-scheme`、`localStorage["binder.ui.theme"]`、窗口尺寸、缩放 100%、关闭动画（`reducedMotion: "reduce"`）。
- 人工只看 diff 图，不逐张看原图；diff 超过阈值才阻断。

#### D. 计算型门禁（比截图更早、更便宜）

建议新增三个只读脚本（Phase 1 实现，不新增依赖）：

1. `ui:check:tokens`
   - 解析 `:root`/dark 的 token 定义与 `var()` 引用；
   - 失败条件：组件引用了未定义 token 且无 fallback；`--shadow-*`/`--z-*`/`--surface-*` 关键族缺失；`var(--x, #hex)` 的 fallback 与 token 值色差 > ΔE 5。
2. `ui:check:contrast`
   - 内置 WCAG 公式，扫描 `color/background` 配对（CSS + TSX 静态可判定的部分）；
   - 失败条件：正文 < 4.5、非正文 < 3、已知“白底浅字”组合；
   - 输出 Top 20 风险，不要求全绿（存量债务先报告）。
3. `ui:check:dark`
   - 扫描 `background` 为固定浅色（#fff/#f8…）且不在 allowlist（文档预览岛）的规则；
   - 扫描 TSX `style` 中的固定浅色背景；
   - 把当前 `audit_ui_colors.mjs` 扩展为“白底 + 浅字 + 未定义 token”三类。

#### E. 人工走查清单（Phase 3，每宿主 10 分钟）

1. 浅/深切换，观察 3 秒内是否有白闪/黑闪；
2. 打开每个弹窗，Tab 循环 2 圈、Esc、焦点是否回到触发按钮；
3. 关闭按钮 24×24 命中区（用鼠标慢速点击边缘）；
4. 三栏拖到 max，再缩窗口到 1080，确认 center 不消失；
5. 1080 下 Ribbon 顶栏三个区域是否裁切；
6. 交通灯是否遮挡路径/品牌；
7. 200% 缩放是否裁切文字；
8. `prefers-reduced-motion` 下是否仍有闪烁/位移；
9. 深色下滚动到每个面板底部，找白底/浅字；
10. 打印预览 DOCX/HTML 是否仍是浅色纸面。

### 8.4 建议的 npm scripts（提案，不在本次实施）

```json
{
  "ui:shots": "playwright test tests/visual --project=chromium",
  "ui:check:tokens": "node scripts/audit_ui_tokens.mjs",
  "ui:check:contrast": "node scripts/audit_ui_contrast.mjs",
  "ui:check:dark": "node scripts/audit_ui_colors.mjs --strict"
}
```

> 注意：`check:colors` 已存在但当前红；不要把它接进 `test:full` 之前先修掉误报，否则会训练团队忽略门禁。

---

## 9. 分阶段改造路线图（草案）

### Phase 0（0.5–1 天）· 冻结基线

| 任务 | 产出 | 验收 |
|---|---|---|
| 记录 `styles.css` hash、30 个关键选择器 computed style、现有截图 | `/tmp/ui-audit/baseline/*` | 可复现 |
| 修 `check:colors` 的 TSX 打印块误报 | 1 行 allowlist/解析修正 | `npm run check:colors` exit 0 |
| 建立截图矩阵（Tauri 或 shim） | 20 张基线 | 双主题/1080/1440 |

### Phase 1（1–2 周）· CSS 分层 + z token + 深色止血

| 任务 | 细节 | 验收 |
|---|---|---|
| 1.1 拆分 `src/styles/*` | 按 §2.7 的连续段落切片；`index.css` 保序；不改声明 | 规则序列一致；截图 diff 0 |
| 1.2 `--z-*` 落地 | 12 个 token；替换 86 个裸值；TSX 9300/9400/9500/9800 改 token | `z-index: <number>` ≤ 3 处；层叠走查通过 |
| 1.3 深色 P0 | 3 个组件 + 5 个缺失 token | 对比度 ≥ 4.5；深色截图无白底 |
| 1.4 重复/死样式 | 17 个冲突逐条裁决；删 20 个强候选死类 | 每个删除有截图/引用证据 |
| 1.5 颜色 fallback | `#c2410c`→`#C24A2A`；`:root` 定义 `--blue`；补 `--shadow-2/3` | `ui:check:tokens` 绿；视觉 diff 0 |
| 1.6 深度门禁 | `ui:check:tokens`/`ui:check:contrast` 只报告不阻断 | 报告存档，不接 CI |

**Phase 1 完成标准**：`styles.css` 变为 `index.css` + 17 个域文件；`z-index` 裸值 ≤ 3；3 个组件 P0 修复；现有 35 个测试全过；双主题 1080/1440 截图 diff 0。

### Phase 2（2–3 周）· 原语沉淀 + 外壳统一

| 任务 | 细节 | 验收 |
|---|---|---|
| 2.1 建 `src/components/ui/` | Button/IconButton/Input/Select/Dialog/Popover/ContextMenu/Toast | 每个有测试 + a11y 断言 |
| 2.2 Dialog 迁移 | CloseDialog、Settings、WorkspaceRemove、BookExport、SheetPrompt、SortDialog、ChartDataModal、FunctionPlot、MusicScore、VisualDiagram | 焦点 trap/Esc/归还全过 |
| 2.3 菜单统一 | 14 个 `role=menu` 收敛到 ContextMenu/Popover | 方向键/Enter/Esc 覆盖 |
| 2.4 Tab 统一 | TabStrip/agtabs/Settings nav/Ribbon tabs 共享 Tabs | 键盘可切换/关闭；关闭按钮 24×24 |
| 2.5 通知统一 | Toast/Banner 替换 5 处 | `role=status/alert` + 堆叠 |
| 2.6 移除弹窗去重 | Welcome/WorkspaceMenu 共用 | 删除约 100 行重复 |

**Phase 2 完成标准**：36 个 dialog 文件降到 ≤ 20；0 个无 trap 的 `aria-modal`；TabStrip 键盘可用；`src/components/ui/` 有 8 个原语 + 测试。

### Phase 3（2 周）· 跨宿主视觉拉齐 + 真机走查

| 任务 | 细节 | 验收 |
|---|---|---|
| 3.1 尺度 token | control-h/font-size/icon-stroke/radius | 4 宿主 Ribbon 指标一致 |
| 3.2 PPTX 去内联 | 93 处 → ≤ 10 处动态内联；新建 `ribbon-pptx.css` | PPTX 与 DOCX 并排走查无差异 |
| 3.3 PRV 状态栏 | 复用 `EditorStatusBar` metrics | 页码/缩放/只读齐 |
| 3.4 响应式 | 1080–1199 三栏；<1080 抽屉；<900 单栏 | 1024/900 不裁切 |
| 3.5 真机截图 | 双主题 × 10 宿主 × 3 宽度 | 视觉基线入库；人工签字 |
| 3.6 a11y 扫尾 | focus-visible 全局、reduced-motion、对比度 | Axe/Lighthouse 0 critical |

**Phase 3 完成标准**：跨宿主指标表（§4.1）全部对齐；PPTX 内联 ≤ 10；截图矩阵人工通过；a11y 无 critical。

### 风险与回滚

| 风险 | 缓解 |
|---|---|
| 拆分改变 cascade | 只按连续段落切片；保序；不改 specificity/`!important`；截图 diff 0 |
| 原语迁移改变 DOM 导致测试失败 | 先透传所有 `data-*`/aria；一次只迁一个宿主；保留旧组件一版 |
| 深色修复引入浅色回归 | 每个修复双主题截图；对比度脚本 |
| 三栏钳制改变用户习惯 | 只在“合计超视口”时钳制；保留默认值；提供“恢复默认” |
| 并发工作流冲突 | Phase 1 只动 `styles/*` 与 token；与原工作流约定锁文件范围 |

---

## 10. 附录

### A. 证据文件

| 文件 | 内容 |
|---|---|
| `/tmp/ui-audit/css-anatomy.json` | 规则/域/重复/`!important`/token/z-index 原始数据 |
| `/tmp/ui-audit/tsx-hex.json` | 1,138 个 TSX hex 的文件/行/上下文 |
| `/tmp/ui-audit/tsx-hex-classification.json` | 生产 1,039 个 hex 的分类汇总与 per-file |
| `/tmp/ui-audit/css-direct-hex.json` | 267 个 CSS 直接 hex 的选择器/行 |
| `/tmp/ui-audit/git-status-baseline.txt` | 审计开始时的 git status（33 条） |
| `/tmp/ui-audit/git-status-final-raw.txt` | 审计结束时的 git status（45 条） |
| `/tmp/ui-audit/check-colors.log` | 现有颜色门禁失败输出 |
| `/tmp/ui-audit/site-check.log` | 站点 token/对比度通过输出 |
| `/tmp/ui-audit/shots/welcome-1440-light.png` | 浏览器 headless 空白页证据（`#root` 为空） |

### B. 顶层重复选择器完整清单

见 §2.3 表（17 条）+ 18 条 `@media` 内合法覆盖。原始数据在 `css-anatomy.json` 的 `duplicate_selectors` / `conflicting_duplicates`。

### C. 死样式强候选（20）

`composer-input`、`docx-nav-btn`、`docx-preview-hint`、`docx-notes-item`、`docx-notes-id`、`docx-bottom-nav`、`docx-page-indicator`、`mention-option`、`mention-picker`、`mention-doc-row`、`mention-blocks-toggle`、`mention-blocks`、`sheet-cite-pill`、`sheet-cite-pill-addr`、`workbench-pane-toggles`、`byok-form`、`diffbar-done`、`diffbar-x`、`modelcfg-sec`、`modelcfg-group-gap`。

> 删除前用 `git grep -n "<class>"` 再确认；动态拼接（`${}`）可能让静态扫描漏报。`outline-l1..4`、`align-*`、`col-*` 等是动态类，**不要**删。

### D. TSX UI 外壳硬编码 Top 文件（完整 21）

见 §3.3。原始逐行清单在 `tsx-hex.json`，筛选 `UI chrome hardcode` 即可。

### E. git status：基线 vs 最终

**基线（33 条，07:59）**：

```
 M .governance/active_scope.json
 M scripts/clean_artifacts.mjs
 M src-tauri/src/ag/xlsx_edit_tools.rs
 M src-tauri/src/ipc/offscreen_renderer.rs
 M src/components/ed/Editor.tsx
 M src/components/ed/EditorCore.test.tsx
 M src/components/ed/PlainTextEditor.tsx
 M src/components/ed/extensions/BlockIdExtension.ts
 M src/components/prv/EmbeddedComponentPreview.tsx
 M src/components/prv/PrvPanel.tsx
 M src/components/prv/PrvToolbar.test.tsx
 M src/components/prv/TablePreview.tsx
 M src/components/shell/ShellComponents.test.tsx
 M src/components/shell/UiSpotlightOverlay.tsx
 M src/services/layoutAuditProbe.ts
 M src/services/prvRuntime.test.ts
 M src/services/surfaceRenderContract.ts
 M src/services/surfaces/index.ts
 M src/services/systemRuntime.test.ts
 M src/services/tableData.ts
 M src/services/uiAgentBridge.ts
 M src/services/uiCommandRegistry.ts
 ?? .governance/issues/ED-CORE-0-MOUNT-SEED-GUARD-01.md
 ?? .governance/issues/ED-CORE-1-PRV-PRINT-TABLE-01.md
 ?? .governance/issues/EMB-2-1-BRIDGE-SPOTLIGHT-OFFSCREEN-01.md
 ?? .governance/scopes/AG-TOOL-324-RULE-ALIGN-01.json
 ?? .governance/scopes/ED-CORE-0-MOUNT-SEED-GUARD-01.json
 ?? .governance/scopes/ED-CORE-1-PRV-PRINT-TABLE-01.json
 ?? .governance/scopes/EMB-2-1-BRIDGE-SPOTLIGHT-OFFSCREEN-01.json
 ?? src/services/surfaces/htmlCanvasSurface.ts
 ?? src/services/surfaces/xlsxSheetSurface.ts
 ?? src/services/uiAgentBridgeEmbodiment.ts
 ?? src/services/uiAgentBridgeUde.ts
```

**最终（45 条）**：在基线之上新增 12 条**并发工作流**改动（08:09:33，SYS-ACCT-0 TLS reauth）：

```
 M src-tauri/Cargo.lock
 M src-tauri/Cargo.toml
 M src-tauri/src/ag/turn_events.rs
 M src-tauri/src/ipc/mod.rs
 M src/components/ag/AgentPanel.tsx
 M src/components/ag/AgentUI.test.tsx
 M src/services/agService.ts
 M src/shell/Workbench.tsx
 M src/store/agStore.ts
?? .governance/issues/SYS-ACCT-0-TLS-REAUTH-01.md
?? .governance/scopes/SYS-ACCT-0-TLS-REAUTH-01.json
?? docs/research/binder-acct-audit-2026-12-08.md
```

**结论**：本审计**未产生任何仓库改动**；新增的 12 条来自并行工作流，时间戳与 diff 内容均可佐证（`AgentPanel`/`Workbench` 为账户/TLS 逻辑，不是 UI 样式）。

### F. 方法可复现命令

```bash
# 统计
wc -l src/styles.css
grep -c '!important' src/styles.css
grep -o 'z-index:[^;]*' src/styles.css | sort | uniq -c
python3 /tmp/ui-audit/analyze_css.py
python3 /tmp/ui-audit/classify_hex.py

# 基线
npx tsc --noEmit
npx vitest run src/components/shell/ShellComponents.test.tsx src/components/settings/SettingsModal.test.tsx
npm run check:colors; echo "exit=$?"
npm run site:check
```

---

## 11. 一句话总结

Binder 的 UI 不是“没设计”，而是**设计已经长出来了，但根还缠在一个 14.8k 行的单文件里**：token 有形、Ribbon 有骨架、桌面有质感，但深色靠 fallback、弹窗靠复制、a11y 靠自觉、跨宿主靠内联。先保骨架、再拆层、再收口原语，是风险最低、收益最高的路径。
