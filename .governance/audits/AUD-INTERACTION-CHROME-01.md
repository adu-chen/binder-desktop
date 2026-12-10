# AUD-INTERACTION-CHROME-01 · 右键菜单 / 系统菜单栏 / 快捷键 实现基线审计

| 项 | 内容 |
|---|---|
| 审计编号 | **AUD-INTERACTION-CHROME-01** |
| 审计类型 | 只读基线审计（禁止修改源码/配置/测试，仅新增本报告） |
| 审计时间 | 2026-12-10 02:43–04:10（CST） |
| 审计对象 | `/Users/imatstarbucks/binder`，分支 `feat/ag-action-engine-v2` |
| HEAD | **`32c5cc81`**（工作树干净；`git status --short` 仅本报告新增） |
| 豁免依据 | `scripts/scope_ownership.mjs:19` `WORKTREE_OWNERSHIP_EXEMPT_PATTERNS = ['.governance/audits/**']` |
| 方法 | 全仓 `onContextMenu`/`contextmenu`/`addEventListener("keydown")`/`metaKey`/`addKeyboardShortcuts` 静态扫描 + 逐文件阅读菜单构建、事件路由、快捷键处理器 |
| 评分口径 | 0–100；**PASS ≥80 / PARTIAL 50–79 / GAP 25–49 / MISSING <25** |

---

## §0 执行摘要

### 0.1 三项基线得分

| 模块 | 得分 | 等级 | 一句话判定 |
|---|---:|---|---|
| 右键菜单（Context Menu） | **42** | **GAP** | 已有 3 套通用组件 + 3 套内联菜单、12 个业务挂载点；但 10 个交互面为空白、2/3 组件缺焦点恢复/Home-End、无子菜单、**无全局原生菜单兜底** |
| 系统原生菜单栏（Menu Bar） | **30** | **GAP** | 仅 macOS、5 个顶级菜单、2 个自定义事件；无 File/Edit 核心项、无动态启停/勾选、无多窗口命令路由、非 macOS 完全无菜单 |
| 快捷键（Shortcuts） | **40** | **GAP** | 编辑器内覆盖较广，但**无统一注册表**、原生菜单会吞掉 Cmd+Z/C/X/V、无 Cmd+N/W/P/F 等核心键、IME/焦点隔离不完整、96 处 `⌘` 文案硬编码 |
| **综合** | **37** | **D+** | 交互 Chrome 尚处“各面板各自为战”阶段，未达到可发布桌面应用的基线 |

### 0.2 P0 高危冲突/泄漏（详见 §1.3 / §2.3 / §3.2）

| # | 级别 | 问题 | 关键证据 |
|---|---|---|---|
| P0-1 | **S0** | **原生 Edit 菜单吞掉画布编辑器的 Cmd+Z/Cmd+X/C/V**：`Undo/Redo/Cut/Copy/Paste` 使用 AppKit `PredefinedMenuItem`，系统层先于 WebView JS 拦截；Excel/PPTX/HTML 画布的自定义快捷键可能永不执行 | `src-tauri/src/lib.rs:749-763`；同类机制已被项目自证：`lib.rs:710-712` 明确记载“AppKit 原生 selectAll: 会在派发前拦截 ⌘A、绕过前端 keydown” |
| P0-2 | **S0** | **Cmd+S 被 Save All 全局捕获并 stopPropagation**：主窗口内 SheetEditor/PPTX/HTML 画布的“单文档保存”快捷键永远不会执行 | `src/components/shell/WorkspaceSaveAll.tsx:80-97`（window capture，`stopPropagation`）；对照 `useSheetKeyboard.ts:141`、`PptxEditor.tsx:1301`、`HtmlCanvasEditor.tsx:694` |
| P0-3 | **S0** | **无全局 WebView 原生右键兜底**：全仓仅 12 个业务挂载点；未挂载区域（文件树空白、预览区、Agent 消息、时间线、记忆面板、大纲等）右键将暴露 WKWebView 默认菜单（Reload/Back/Forward/Inspect/Look Up） | `grep -rn "contextmenu" src` 仅命中 `htmlUde/inspectorRuntime.ts:141`（iframe 内注入）；Rust 侧 `context_menu` 0 命中；`tauri.conf.json` 无相关配置 |
| P0-4 | **S1** | **桌面核心键缺失**：无 Cmd+N / Cmd+W(关标签) / Cmd+1..9 / Cmd+K(命令面板) / Cmd+/；Cmd+P 仅 SheetEditor 打印、Cmd+F 仅 Sheet/HTML/预览，DOCX 编辑器无查找键；`Cmd+W` 由原生 Close Window 直接关整窗 | `grep` 见 §3.7；`useSheetKeyboard.ts:127`（⌘P）、`HtmlCanvasEditor.tsx:697`（⌘F）；`lib.rs:739` File 菜单仅 `close_window` |
| P0-5 | **S1** | **菜单无动态启停/勾选**：`set_enabled`/`set_checked` 0 命中，Save/Undo/Redo/Cut/Copy 永远可点；View→外观三态无勾选态 | `grep -rn "set_enabled\|set_checked" src-tauri/src` 无菜单相关命中；`lib.rs:765-771` 三个 MenuItem 均 `enabled=true` |
| P0-6 | **S1** | **多窗口菜单路由只覆盖 Cmd+A/主题**；Cmd+Q/关闭窗口依赖 AppKit/前端钩子；无窗口列表、无“主窗口/悬浮窗”切换 | `lib.rs:904-926` 仅处理 `MENU_EDIT_SELECT_ALL_ID` 与 3 个主题 ID |
| P0-7 | **S1** | **FileTree 空白区无右键菜单**；文件夹节点菜单仅 2 项（新建文件/删除）；标签菜单仅 2–3 项 | `FileTree.tsx:762-856`；`FileTreeNode.tsx:161/234` 仅向节点传 `onContextMenu`，空白容器无监听 |
| P0-8 | **S1** | **IME 守卫缺失**：`Cmd+J/Cmd+K`、`Cmd+U`、Sheet 窗口级快捷键、多数弹层 Esc 未检查 `isComposing/keyCode 229` | `Editor.tsx:2918-2925`（无 guard）；`Editor.tsx:1292-1300`（无 guard）；`useSheetKeyboard.ts:167-210`（仅网格 `handleGridKeyDown` 有 guard） |
| P0-9 | **S1** | **焦点隔离缺陷**：Sheet 窗口级监听在重命名输入框、搜索框内也会触发 Cmd+Z/Cmd+S；PptxEditor 的 Cmd+K 不校验焦点是否在本编辑器 | `useSheetKeyboard.ts:167-210` 仅排除 `[role=dialog]`；`PptxEditor.tsx:1164-1181` 无 host 包含判断 |
| P0-10 | **S2** | **快捷键文案与绑定不一致**：工具栏 `打印 / 输出 PDF (⌘P)` 但 DOCX 编辑器无 Cmd+P 绑定；Grid 菜单硬编码 `⌘C/⌘X/⌘V` 与原生拦截冲突 | `EditorToolbar.tsx:3370`；`GridContextMenu.tsx:126-130` |

### 0.3 总体判断

- 交互面**覆盖不完整**：16 个右键表面中 COMPLETE 仅 4 个（文件树文件、编辑器正文、表格网格、标签栏），NONE 6 个。
- 架构**未收口**：3 套通用菜单 + 3 套内联菜单并存，能力参差；快捷键分散在 50 个 `keydown` 监听点 + TipTap/ProseMirror 内置键位中，无单一注册表。
- 原生层**几乎为空**：5 个顶级菜单、2 个事件、0 个动态状态、0 个非 macOS 实现；桌面级标准菜单项缺口 30+ 项。

---

## 1. 模块一：右键菜单（Context Menu）

### 1.1 并行实现盘点（6 套）

| # | 实现 | 位置 | 行数 | 使用面 |
|---|---|---|---:|---|
| R1 | 通用 `ContextMenu`（新版） | `src/components/ui/ContextMenu.tsx` | 143 | **全仓 0 引用（死代码）**：`grep -rn "ui/ContextMenu" src` 无命中；带焦点恢复、Home/End/Tab |
| R2 | 通用 `ContextMenu`（在役） | `src/components/shell/ContextMenu.tsx` | 152 | FileTree、TabStrip、Editor、ImageMoveControls、TableMoveControls、DiffCard、FileTree「＋」 |
| R3 | 表格网格菜单 | `src/components/ed/sheet/overlays/GridContextMenu.tsx` | 186 | SheetEditor 单元格/行头/列头 |
| R4 | 工作表标签内联菜单 | `src/components/ed/sheet/SheetTabBar.tsx:160-200` | ~60 | Sheet 标签右键 |
| R5 | HTML 画布内联菜单 | `src/components/ed/HtmlCanvasEditor.tsx:1614-1700` | ~90 | HTML 画布元素右键 |
| R6 | iframe 注入式菜单 | `src/htmlUde/inspectorRuntime.ts:141-153` → `HtmlCanvasEditor.tsx:646` | ~15 | 独立 HTML 预览 iframe 内元素右键（inspect 模式） |

> 另：`FileTree` 的「＋」新建格式下拉复用 R2（`FileTree.tsx:897+`）；`TabStrip`/`Editor` 等 7 处 import 自 `shell/ContextMenu`（`grep` 见附录 A）。**R1 全仓零引用（死代码）**，属未完成迁移遗留。

### 1.2 能力对比

| 能力 | R1 ui | R2 shell | R3 Grid | R4 SheetTab | R5 HtmlCanvas | R6 injected |
|---|---|---|---|---|---|---|
| 视口四边钳制/翻转 | ✅ `ui/ContextMenu.tsx:50-52` | ✅ `shell/ContextMenu.tsx:53-55` | ❌ 仅 `left/top`（`:123-125`） | ❌ `left/top`（`SheetTabBar.tsx:200`） | ❌ `left/top`（`:1633`） | n/a（坐标来自 iframe） |
| 子菜单 Submenu | ❌ 类型无 | ❌ 类型无 | ❌ | ❌ | ❌ | ❌ |
| 键盘导航 ↑/↓ | ✅ `:81-90` | ✅ `:77-90` | ❌ 仅 Esc（`:70`） | ❌ | ❌ | n/a |
| Home/End | ✅ `:91-100` | ❌ | ❌ | ❌ | ❌ | n/a |
| →/← 进出子菜单 | ❌（无子菜单） | ❌ | ❌ | ❌ | ❌ | ❌ |
| Enter/Space 触发 | ✅ `:105-107` | ✅ `:93-97` | ❌ | ❌ | ❌ | n/a |
| Esc 关闭 | ✅ `:70-74` | ✅ `:73-75` | ✅ `:70` | ❌（仅 mouseleave） | ❌（仅 backdrop 点击） | n/a（协议层） |
| Tab 关闭/焦点环 | ✅ `:75-79`（关闭） | ❌ | ❌ | ❌ | ❌ | n/a |
| 焦点恢复（关闭后归还） | ✅ `:46/56` | ❌ | ❌ | ❌ | ❌ | n/a |
| 禁用态 | ✅ `:129-131` | ✅ `:134-136` | ❌ | ❌ | ❌ | n/a |
| 快捷键提示（accelerator） | ❌ 类型无 | ❌ 类型无 | ⚠️ 硬编码文本 | ❌ | ❌ | ❌ |
| 暗色主题 | ✅ CSS class `ui-menu*` | ✅ CSS class `ctx-menu*` | ⚠️ 内联 + CSS 变量 | ⚠️ 内联 + 变量 | ❌ 硬编码 `#fff/#cbd5e1` | 由 iframe 侧决定 |
| role/aria | ✅ `menu/menuitem/separator` | ✅ 同 | ⚠️ `role=menu`（`:120`），按钮无 menuitem | ❌ div 无 role | ⚠️ `role=menu` 有，项有 menuitem | n/a（协议层） |
| 嵌套弹层 Esc 隔离 | ✅ backdrop + stop（Tab/Esc） | ❌ | ❌ | ❌ | ❌ | ❌ |

**结论**：R1 最完整但**未被业务使用**；R2 是事实标准但缺焦点恢复/Home/End/子菜单/快捷键列；R3/R4/R5 基本是“能点”级别。**最低公共能力不足以支撑桌面级交互。**

### 1.3 WebView 原生右键泄漏检查

| 检查项 | 证据 | 结论 |
|---|---|---|
| 全局 `contextmenu` preventDefault 兜底 | `grep -rn 'addEventListener("contextmenu"' src` → 仅 `htmlUde/inspectorRuntime.ts:141`（iframe 内、仅 inspect 模式、仅命中 `[data-binder-sid]`） | **无应用级兜底** |
| Rust/原生层禁用或接管 | `grep -rn "context_menu\|contextmenu" src-tauri/src` → **0 命中**；`tauri.conf.json` 无 `contextmenu` 相关字段 | **无原生配置** |
| 自定义挂载点数量 | `onContextMenu` 业务挂载 **12 处**（FileTreeNode 目录/文件 2、TabStrip、Editor、SheetEditor、SheetCanvasViewport、SheetTabBar、DiffCard、ImageMoveControls、TableMoveControls、HtmlCanvasEditor、FileTree 容器；`FileTreeNode.tsx:181` 为子节点 prop 透传，不计挂载） | 相对全应用表面（§1.4 的 16 面 + 弹窗输入）覆盖率低 |
| 可编辑输入控件 | 未全局拦截 → `<input>/<textarea>/contenteditable` 保留系统拼写/剪贴板菜单（**符合预期**），但同页非编辑区域也会一起暴露 | **无差别泄漏**，未做“编辑控件允许 / Chrome 禁止”的区分 |
| 兜底策略 | 无 | **GAP** |

**风险**：生产构建中，用户在文件树空白、预览区、Agent 消息、时间线、大纲、记忆面板、设置弹窗空白处右键，WKWebView 可弹出 Reload / Back / Forward / Inspect Element / Look Up 等系统项；其中 **Reload 将丢失未保存编辑态**（无 beforeunload 守卫）。

### 1.4 全交互面覆盖矩阵（16 面）

| # | 表面 | 状态 | 现有菜单项 | 主要缺失（对照成熟桌面） |
|---|---|---|---|---|
| 1 | 文件树·文件节点 | **COMPLETE（基础）** | 重命名 / 编辑草稿（视格式）/ 导出 fmt×N / 复制路径 / 放弃未保存 / 删除（`FileTree.tsx:790-856`） | 打开、新标签/分屏、复制相对路径、在 Finder 中显示、复制/移动、添加到 Agent 引用、删除确认以外的危险项 |
| 2 | 文件树·文件夹节点 | **PARTIAL** | 在此新建文件 / 删除（`:764-789`） | 新建文件夹/表格/演示、展开/折叠、在 Finder 中显示、重命名文件夹、复制路径 |
| 3 | 文件树·空白区域 | **NONE** | 无 `onContextMenu`（仅头部按钮：＋/↻/搜索/EPUB） | 新建文件/文件夹、刷新、导入、在 Finder 打开工作区 |
| 4 | 顶部标签栏 | **PARTIAL** | 关闭标签 / 放弃未保存修改 / 编辑草稿（`TabStrip.tsx:128-176`） | 关闭其他/右侧/全部、固定、复制路径、在 Finder 显示、保存/另存为、重开 |
| 5 | 富文本编辑器（bdocx/docx/md/txt） | **COMPLETE（基础）** | 选区：剪切/复制/局部修改/加入排队修改/批注（查看·解决·删除·新增）；光标：粘贴/辅助续写；对象：对象动作 + 表格增删改 + 粘贴（`Editor.tsx:4077-4190`） | 纯文本粘贴、全选、清除格式、拼写、插入链接、对象复制/另存图片、只读降级未验证 |
| 5a | 表格内部 | **PARTIAL** | 行/列增删、合并/拆分、上移/下移（`Editor.tsx:4096-4110`）；TableMoveControls 另有“删除表格” | 列宽/分布、边框、表头重复、排序 |
| 5b | 图片/形状/图表/公式对象 | **PARTIAL** | 经 `contextActionsFor`（`Editor.tsx:4085-4094`）+ ImageMoveControls“删除图片” | 裁剪、替换、尺寸/环绕、另存图片、复制对象 |
| 5c | 只读态（native docx 预览） | **NONE** | 预览走 `PrvPanel`，其 `onContextMenu` 计数 **0**（`PrvPanel.tsx`/`DocxPreview.tsx`） | 任意只读菜单（复制/缩放/外部打开/导出） |
| 6 | 表格编辑器 | **COMPLETE（网格）** | 单元格：复制/剪切/粘贴/仅粘贴值/清空/合并/清除格式/增删行/列/自动求和/自适应列宽/冻结/导出图片/引用 AI；行头/列头专属项（`GridContextMenu.tsx:120-186`） | Sheet 标签菜单仅新建/重命名/复制/删除/颜色（`SheetTabBar.tsx` 内联，无键盘）；图表/浮动对象菜单缺失；只读态菜单被禁用（`SheetCanvasViewport.tsx:91`） |
| 7 | 演示文稿编辑器 | **PARTIAL** | PptxEditor 画布无 `onContextMenu`；仅工具栏/对象按钮；`SlideCanvasStage` 无右键 | 画布空白/形状/文本框/图片/表格/缩略图列表右键全缺 |
| 8 | HTML 画布编辑器 | **PARTIAL** | 元素：编辑/复制节点/上移/下移/删除（`HtmlCanvasEditor.tsx:1614-1700`）；iframe 内 inspect 模式（R6） | 源码视图右键、审查、层级操作、复制 HTML；暗色主题失效（硬编码白） |
| 9 | 文档预览区（PDF/MD/HTML/图片/EPUB/Office） | **NONE** | `PrvPanel` 0 | 复制选中、缩放、外部应用打开、导出、另存 |
| 10 | 大纲面板 | **NONE** | `OutlinePanel.tsx` 0 | 跳转、折叠、复制锚点、添加引用 |
| 11 | Diff 审查卡片/列表 | **PARTIAL** | 卡片：接受/拒绝（`DiffCard.tsx:564-580`）；列表无 | 查看上下文、复制变更、定位（按钮已有非菜单）、批量操作 |
| 12 | Agent 聊天面板（消息/代码块/交付物/输入框） | **NONE** | `MessageList.tsx` 0、`AgentPanel.tsx` 0 | 复制消息/Markdown、复制代码块、重新生成/分叉、删除会话；输入框依赖系统菜单 |
| 13 | Agent 会话列表/时间线 | **NONE** | 0 | 重命名、分叉、导出、删除/恢复 |
| 14 | 独立悬浮窗 | **NONE** | `FloatingAgentApp` 复用 AgentPanel，无菜单 | 输入框/消息区/标题栏/停靠控制右键；`agent-float` 原生菜单路由缺失 |
| 15 | KB / TPL / AST 面板 | **NONE** | `MemoryPanel` 0；KB/TPL 无独立面板菜单 | 记忆：编辑/改层/撤销/删除；模板：插入/重命名/删除 |
| 16 | 模态框/弹窗输入控件 | **PASS（原生）** | 无拦截 → 系统拼写/剪贴板菜单可用；且未全局禁止 | 需在统一兜底策略中显式 allowlist 输入控件，禁止其穿透到底层自定义菜单 |

### 1.5 右键菜单缺口清单（对照桌面基线）

1. **无子菜单**：任何“导出/新建/移动到”都无法分组。
2. **无快捷键提示列**：R2/R1 类型无 accelerator 字段；R3/R5 硬编码文本且与真实绑定可能不一致（见 §3.8）。
3. **无焦点恢复**：R2 关闭后焦点丢失，键盘用户回到文档需重新 Tab。
4. **无全局兜底**：P0-3。
5. **危险操作无二次确认统一策略**：文件删除走 `pendingConfirm`，但 Diff/Agent/表格删除直接执行。
6. **无“仅开发/生产”差异策略**：Inspect/Reload 若泄漏，开发态无害、生产态高风险。
7. **无键盘可达性自动化测试**：R2/R3/R4/R5 的 ↑↓/Home/End/Enter/Esc 无测试（`ShellComponents.test.tsx:530` 仅测标签右键关闭）。

---

## 2. 模块二：系统级原生菜单栏

### 2.1 当前菜单树（仅 macOS）

构建入口：`src-tauri/src/lib.rs:714-793`（`#[cfg(target_os = "macos")]`，`setup` 内 `:939-946` `set_menu`）。

| 顶级 | 子项 | 类型 | Accelerator | 触发路由 |
|---|---|---|---|---|
| Binder（App） | About Binder | Predefined | 原生 | AppKit |
| | Services | Predefined | 原生 | AppKit |
| | Hide / Hide Others / Show All | Predefined | ⌘H / ⌥⌘H | AppKit |
| | Quit | Predefined | ⌘Q | AppKit → `applicationShouldTerminate` → 拦截 + `sys:exit-requested`（`lib.rs:22-130`、`:1056-1076`） |
| File | Close Window | Predefined | ⌘W | AppKit 关聚焦窗口（主窗走 `onCloseRequested` 守卫，`App.tsx:99-112`） |
| Edit | Undo / Redo | Predefined | ⌘Z / ⇧⌘Z | AppKit（**不通知前端**） |
| | Cut / Copy / Paste | Predefined | ⌘X / ⌘C / ⌘V | AppKit（**不通知前端**） |
| | Select All | **自定义** `MenuItem` | ⌘A（`CmdOrCtrl+A`） | `on_menu_event`：聚焦窗 → 主窗 → `app.emit`（`lib.rs:904-921`） |
| View | Follow System / Light / Dark | **自定义** `MenuItem` | 无 | `app.emit("sys:theme-preference")`（`:922-935`） |
| Window | Minimize / Maximize(zoom) / Close Window | Predefined | ⌘M / ⌘W | AppKit |
| **（缺失）** Format / Insert / Help | — | — | — | — |

### 2.2 `sys:menu-*` 事件盘点

| 事件 | 生产端 | 消费端 | 载荷 |
|---|---|---|---|
| `sys:menu-select-all` | `lib.rs:912/914/916` | `App.tsx:126`、`FloatingAgentApp.tsx:56` | 空 |
| `sys:theme-preference` | `lib.rs:932` | `App.tsx:137`、`FloatingAgentApp.tsx:63` | `"system" \| "light" \| "dark"` |
| `sys:exit-requested` | `lib.rs:1073`（RunEvent::ExitRequested）、`macos_exit_guard` | `App.tsx:116` | 空 |

> **仅 2 个菜单命令事件**（select-all、theme）；**没有** `sys:menu-save/new/open/close-tab/undo/redo/find/export/...`。

### 2.3 多窗口路由审计

| 场景 | 当前行为 | 风险 |
|---|---|---|
| 焦点在主窗 | `select_all` 命中 focused 窗口（`:906-912`） | ✅ |
| 焦点在 `agent-float-*` | focused 命中浮窗 → 浮窗自己处理（`FloatingAgentApp.tsx:56-59`） | ✅ 全选可用；但 Edit→Undo/Cut/Copy/Paste 走 AppKit，浮窗内仅有输入框层面语义 |
| 无窗口焦点（macOS 关闭所有窗口、Dock 驻留） | `app.emit("sys:menu-select-all")` 广播**所有窗口** | ⚠️ 广播语义错误：若仍有浮窗未获焦，会同时全选 |
| 主窗已关、仅浮窗 | `select_all` → focused 浮窗；File→Close Window 关闭浮窗 | ⚠️ 无“新建主窗/显示主窗”入口，`File` 菜单无法恢复主窗 |
| 主窗存在 + 浮窗存在 | Predefined Close Window 作用于**聚焦**窗口 | ✅ 但 `App.tsx` 的 `onCloseRequested` 只挂在 main（`:99`），浮窗关闭无脏态守卫 |
| Cmd+Q（浮窗存在、主窗已关） | `ExitRequested` 分支：main 不存在 → 允许退出（`lib.rs:1078-1080`） | ⚠️ 浮窗会话状态不落盘直接退出 |

**结论**：`on_menu_event` 只承担 4 个自定义 ID；**没有统一的“菜单命令 → 焦点窗口 → 前端命令”路由层**，多窗口语义靠 AppKit 默认行为兜底。

### 2.4 原生菜单与前端状态同步

| 检查 | 结果 | 证据 |
|---|---|---|
| `set_enabled` / `set_checked` / `set_text` 动态更新 | **无** | `grep -rn "set_enabled\|set_checked" src-tauri/src` 无菜单相关命中 |
| Save/Undo/Redo/Cut/Copy 在无文档/未脏/只读时灰显 | **不支持**（全部 `enabled=true`，或 Predefined 恒可用） | `lib.rs:742-748`（`MenuItem::with_id(..., true, ...)`） |
| View 三态勾选 | **无勾选同步**（未 `set_checked`），菜单无法反映当前主题 | `lib.rs:765-771` |
| 窗口列表 / Bring All to Front | **缺失** | `lib.rs:777-787` 仅 minimize/maximize/close |
| 设置（Cmd+,）/ 检查更新 / 账号 | **缺失**；设置仅前端弹窗，检查更新按钮为 `disabled` 占位 | `SettingsPlaceholders.tsx:463` |
| 脏文档退出拦截 | ✅ Cmd+Q → ExitRequested 拦截；窗口关闭 → `onCloseRequested` | `lib.rs:1056-1080`、`App.tsx:99-118` |

### 2.5 桌面标准菜单缺口（HIG 对照）

| 顶级 | 应有 | 现状 | 缺口数 |
|---|---|---|---:|
| App | 关于、设置 ⌘,、账号/登录、检查更新、服务、隐藏、退出（脏守卫） | 关于/服务/隐藏/退出；**无设置、账号、更新** | 3 |
| File | 新建文档/表格/演示/工作区、打开工作区、最近工作区、保存 ⌘S、全部保存 ⇧⌘S、另存为、导出、打印、关闭标签 ⌘W、关闭窗口 ⇧⌘W | **仅 Close Window** | 11 |
| Edit | 撤销/重做/剪切/复制/粘贴/粘贴并匹配样式/全选/查找/替换/全局搜索 | 撤销/重做/剪切/复制/粘贴/全选（原生）；**无粘贴匹配样式、查找、替换、全局搜索** | 4 |
| View | 文件树/大纲/Agent/预览开关、缩放、全屏、主题、浮窗停靠 | 仅主题三态 | 5+ |
| Format/Insert | 标题、粗斜下划线、列表、链接/图片/表格/公式 | **无顶级菜单** | 全缺 |
| Window | 最小化、缩放、切换标签、窗口列表 | 最小化/缩放/关闭；**无窗口列表/切换** | 2 |
| Help | 快捷键一览、文档/反馈、诊断日志 | **无 Help 菜单** | 全缺 |

### 2.6 跨平台前瞻

| 平台 | 现状 | 证据 |
|---|---|---|
| macOS | 有自定义菜单 | `#[cfg(target_os = "macos")]`（`lib.rs:702/714/901/939`） |
| Windows/Linux | **无菜单栏**（未 `set_menu`，未构建默认菜单） | 同上；`tauri.conf.json` 无 menu 配置 |
| 修饰键文案 | 菜单文案为英文（Follow System/Light/Dark），与中文 UI 混排 | `lib.rs:765-771` |

---

## 3. 模块三：快捷键

### 3.1 全仓快捷键登记（按监听层级）

#### A. Tauri 原生 Accelerator

| 组合 | 归属 | 绑定位置 | 处理方 | 是否到达前端 |
|---|---|---|---|---|
| ⌘Q | 退出 | `PredefinedMenuItem::quit`（`lib.rs:731`） | AppKit + `macos_exit_guard` | 经 `sys:exit-requested` ✅ |
| ⌘W | 关闭窗口 | `PredefinedMenuItem::close_window`（`lib.rs:739/785`） | AppKit | 经 `onCloseRequested`（仅 main）⚠️ |
| ⌘Z / ⇧⌘Z / ⌘X / ⌘C / ⌘V | 编辑 | `lib.rs:754-759` Predefined | AppKit | **否** ❌ |
| ⌘A | 全选 | 自定义 `:742-748` | Rust → 前端 | ✅ |
| ⌘H / ⌥⌘H / ⌘M | 系统 | Predefined | AppKit | n/a |
| ⌘, / ⌘N / ⌘P / ⌘F / ⌘S(菜单) | — | **未绑定** | — | — |

#### B. 全局/窗口级 capture 监听（前端）

| 组合 | 作用域 | 位置 | 行为 | IME |
|---|---|---|---|---|
| ⌘S / ⌃S | 主窗口全局 | `WorkspaceSaveAll.tsx:80-97` | 保存全部（capture + stopPropagation） | ✅ `isComposing` |
| ⌘A / ⌃A | 活跃编辑器 | `Editor.tsx:2868-2890` | 文档级全选（分页 ProseMirror 兜底） | ✅ `isComposing` |
| ⌘J / ⌘K | 活跃编辑器 | `Editor.tsx:2918-2945` | 续写 / 局部 AI | ❌ 无 guard |
| ⌘U / ⌃U | 活跃编辑器 | `Editor.tsx:1292-1305` | 下划线（md/txt 拦截丢弃） | ❌ 无 guard |
| ⌥⌘M | 富文本编辑器 | `Editor.tsx:1177-1192` | 打开批注 | ❌ 无 guard |
| Esc | 专注模式 | `Editor.tsx:1305-1315` | 退出专注 | n/a |
| ⌘C/⌘X/⌘V/⌘Z | 表格画布 | `useSheetKeyboard.ts:110-163`（bubble，window） | 自定义复制/剪切/撤销 | ⚠️ 窗口级无 guard |
| ⌘S/⌘Z/⇧⌘Z/⌘F/⌘H/⌘P/⌘B/I/U/⌘K/⇧⌘K | 表格画布 | `useSheetKeyboard.ts:115-160` | 保存/撤销/查找/打印/格式/AI | ⚠️ 同上 |
| ⌘K | PPTX | `PptxEditor.tsx:1163-1181` | 内联 AI | ❌ |
| ⌘S/Z/⇧Z/C/X/V | PPTX | `PptxEditor.tsx:1294-1325` | 保存/撤销/剪贴板对象 | ❌ |
| ⌘S/F/H/Z | HTML 画布 | `HtmlCanvasEditor.tsx:674-720` | 保存/查找/替换/撤销 | ❌ |
| Esc | 各浮层 | `Dialog.tsx:84`、`Popover.tsx:87`、`UiSpotlightOverlay.tsx:125` 等 | 关闭 | ❌ |

#### C. 编辑器内核键位

| 来源 | 键位 | 位置 |
|---|---|---|
| TipTap StarterKit + Underline + Link | ⌘B/I/U、⌘⇧X、⌘Z/⇧⌘Z、⌘A、⌘K（Link 扩展未配置快捷键则无） | `extensions/index.ts:351/412/442/499` |
| ProseMirror `handleKeyDown` | ⌘K 内联辅助、纯文本态屏蔽 BIU/E | `Editor.tsx:2531-2560` |
| 自定义扩展 | `ObjectSelection`（Esc 选对象）、`CoverPage`、`HeaderFooterRichEditor` | `ObjectSelection.ts:68`、`CoverPage.ts:241`、`HeaderFooterRichEditor.tsx:115` |
| CodeMirror（PlainTextEditor/Markdown 源码） | 默认键位（⌘A/Z/F 等由 CodeMirror 消费） | `src/components/ed/PlainTextEditor.tsx` |

#### D. 其他编辑器/浮层

| 区域 | 键位 | 位置 |
|---|---|---|
| 幻灯片放映 | Esc/←/→ | `SlideshowOverlay.tsx:680-710` |
| 公式编辑器 | Esc/Enter/⌘Z | `MathNode.ts:231-240` |
| 表格网格导航 | 方向/Tab/Enter/F2/⌘A/⌘Home/End | `useSheetKeyboard.ts:200-350` |
| 单元格编辑 | Enter/⇧Tab/Alt+Enter/Esc | `CellInlineEditor.tsx:120-145` |
| 公式栏 | Enter/Esc/Alt+Enter/Alt+Esc | `FormulaBar.tsx:70-195` |
| Sheet 标签 | Enter/Esc | `SheetTabBar.tsx:127-129` |
| Agent 输入框 | Enter 发送 / ⇧Enter 换行 / ↑↓ 历史 / Esc | `Composer.tsx:447-490, 961-980` |
| 下拉/自动补全 | ↑↓/Tab/Esc | `AutocompleteOverlay.tsx:51-80`、`FormulaAutocomplete.tsx:178-190` |
| 对话框/弹层 | Esc、Tab 焦点陷阱 | `Dialog.tsx:78-94`、`focusTrap.ts:60-115` |
| 分栏/标签栏 | ←→/Home/End/Enter/Delete | `Splitter.tsx:56-60`、`TabStrip.tsx:190-205` |

> 完整 50 个 `keydown` 监听点清单见附录 A（file:line）。

### 3.2 冲突、劫持与边界缺陷（C-01..C-14）

| ID | 严重度 | 问题 | 证据 | 影响 |
|---|---|---|---|---|
| C-01 | **S0** | 原生 Edit 菜单（Undo/Redo/Cut/Copy/Paste）先于 JS 拦截 | `lib.rs:754-759`；机制自证 `lib.rs:710-712` | 表格/PPTX/HTML 画布的 ⌘Z/C/X/V 可能永不执行；⌘C 复制走 DOM 而非画布选区 |
| C-02 | **S0** | `WorkspaceSaveAll` capture ⌘S 覆盖所有编辑器单文档保存 | `WorkspaceSaveAll.tsx:80-97` vs `useSheetKeyboard.ts:141`、`PptxEditor.tsx:1301`、`HtmlCanvasEditor.tsx:694` | 主窗口内“保存当前文档”语义实际是“全部保存”；单文档保存路径死代码 |
| C-03 | S1 | ⌘K 双注册：Editor capture + ProseMirror `handleKeyDown` + PPTX 窗口监听 + Sheet 窗口监听 | `Editor.tsx:2918`、`:2544`、`PptxEditor.tsx:1163`、`useSheetKeyboard.ts:130` | 多 tab 同时挂载时存在跨编辑器误触发（PptxEditor 无 host 判断） |
| C-04 | S1 | ⌘A：原生 Predefined 已被替换为自定义（正确），但 Sheet 绘制层又自行处理 ⌘A（`useSheetKeyboard.ts:206`）；TipTap 也有 ⌘A | `lib.rs:742`、`useSheetKeyboard.ts:206`、`Editor.tsx:2868` | 三处实现，依赖焦点与 defaultPrevented 协调，脆弱 |
| C-05 | S1 | Esc 多监听：Dialog/Popover/Spotlight/各编辑器/上下文菜单/专注模式 | `Dialog.tsx:84`、`Popover.tsx:87`、`UiSpotlightOverlay.tsx:125`、`Editor.tsx:1305` 等 | 单次 Esc 可能触发多层关闭；Dialog 有嵌套判断（`:80-83`），Popover/Spotlight 无 |
| C-06 | S1 | 捕获阶段顺序依赖：`WorkspaceSaveAll`(window) → `Editor`(window) → 组件 bubble；任一 `stopPropagation` 改变后续 | 上述各处 | 新增监听容易造成“有的按键突然失效” |
| C-07 | S1 | `Editor` ⌘U 捕获加 `active.isFocused` 判断，但 `⌘J/⌘K` 捕获仅检查 host 包含；焦点在编辑器内 `<input>` 时 `⌘J` 可能触发 | `Editor.tsx:2925-2943` | 输入框内快捷键穿透 |
| C-08 | S1 | `useSheetKeyboard` 窗口级监听未排除输入控件（仅排除 `[role=dialog]`） | `useSheetKeyboard.ts:100-107` | 重命名输入框/搜索框内 ⌘Z/⌘S 触发画布动作 |
| C-09 | S1 | `PptxEditor` ⌘K 无 host/focus 包含判断 | `PptxEditor.tsx:1164-1181` | 其他 tab/浮窗焦点时误开 PPTX AI 浮窗（若仍挂载） |
| C-10 | S2 | 平台修饰键统一使用 `metaKey \|\| ctrlKey`（31 处）；无 `isMac` 分支文案；⌘ 文案 96 处硬编码 | `grep ⌘ src/components` 96 | Windows/Linux 显示 ⌘ 但实际 Ctrl，且部分文案（⌘P）无绑定 |
| C-11 | S2 | WebView 默认快捷键未拦截：⌘R/F5、⌘P、⌘F、⌘+/−/0、⌘[ ] | 全仓 0 命中 `F5`/`⌘R` 拦截；DOCX 无 ⌘F；缩放仅 `PrvPanel.tsx:121-131` | 生产态误刷新丢未保存；打印/缩放行为不可控 |
| C-12 | S1 | IME 守卫缺失：`Editor ⌘J/K`、`⌘U`；`useSheetKeyboard` 窗口级；Dialog/Popover Esc | `Editor.tsx:2918-2925`、`useSheetKeyboard.ts:167`、`Dialog.tsx:76`、`Popover.tsx:80` | 中文选词期间可能误触发 AI/撤销/关窗 |
| C-13 | S2 | 无 Cmd+N/W(标签)/P/F/1..9/Shift+F/命令面板/快捷键帮助 | §3.7 grep 0 | 桌面应用核心键缺失 |
| C-14 | S2 | 文案与绑定不一致：`打印 (⌘P)` 无绑定；Grid 菜单 `⌘C/⌘X/⌘V` 与原生拦截冲突 | `EditorToolbar.tsx:3370`、`GridContextMenu.tsx:126-130` | 用户按键无反应（或系统行为） |

### 3.3 IME 守卫覆盖

| 位置 | guard | 证据 |
|---|---|---|
| WorkspaceSaveAll | ✅ `isComposing` | `:81` |
| Editor ⌘A | ✅ | `:2869` |
| Editor ⌘J/K | ❌ | `:2918-2925` |
| Editor ⌘U | ❌ | `:1292-1300` |
| Sheet 网格导航 | ✅ `isComposing/keyCode229/Process` | `useSheetKeyboard.ts:205` |
| Sheet 窗口级快捷键 | ❌ | `:167` |
| PPTX 快捷键 | ❌ | `PptxEditor.tsx:1294+` |
| HTML 画布 | ❌ | `HtmlCanvasEditor.tsx:676+` |
| Composer 输入 | ✅ | `Composer.tsx:954` |
| 公式栏/单元格编辑/自动补全 | ✅ | `FormulaBar.tsx:189`、`CellInlineEditor.tsx:120`、`AutocompleteOverlay.tsx:45` |
| Dialog/Popover/Spotlight Esc | ❌ | `Dialog.tsx:76`、`Popover.tsx:80`、`UiSpotlightOverlay.tsx:124` |

### 3.4 输入控件焦点隔离

| 场景 | 是否隔离 | 证据 |
|---|---|---|
| Editor ⌘A 在其它输入框 | ✅ `isOtherEditableActive` | `Editor.tsx:2874-2880` |
| Editor ⌘J/K 在 input/textarea | ✅ 显式跳过 input/textarea | `Editor.tsx:2936` |
| Editor ⌘U | ⚠️ 仅 `active.isFocused` | `Editor.tsx:1298` |
| Sheet 窗口级快捷键 | ❌ | `useSheetKeyboard.ts:167` |
| Pptx ⌘K | ⚠️ 跳过 input/textarea（无 host 判断） | `PptxEditor.tsx:1169-1173` |
| Pptx ⌘Z/C/X/V | ✅ `inInput` 判断 | `PptxEditor.tsx:1296-1318` |
| HtmlCanvas ⌘Z | ✅ 排除 INPUT/TEXTAREA | `HtmlCanvasEditor.tsx:698-701` |
| HtmlCanvas ⌘S/F/H | ❌ 无隔离 | `:694-697` |
| WorkspaceSaveAll ⌘S | ❌ 无隔离（设计上全局） | `:80-97` |

### 3.5 平台修饰键

- 统一写法 `metaKey || ctrlKey`：31 处（见附录 A 清单），**无 `isMac` 平台分支**。
- 文案：`⌘` 硬编码 96 处（`src/components`），含 `⌘P`（无绑定）、`⌘S`（全局保存全部）、`⌘Z`（可能被原生吞）；**无一处按平台切换 Ctrl**。
- `CmdOrCtrl+A`（原生）与前端 ⌘A 双轨，靠 `sys:menu-select-all` 桥接。

### 3.6 WebView 默认快捷键泄漏

| 键 | 是否拦截 | 证据/风险 |
|---|---|---|
| ⌘R / F5 | ❌ 无 | 全仓 0 命中；生产误刷新丢未保存态（无 beforeunload） |
| ⌘P | ❌ 无（DOCX）；菜单/打印按钮存在 | `EditorToolbar.tsx:3370` 文案误标；系统打印行为未定义 |
| ⌘F | ❌ DOCX 无绑定；查找仅 Ribbon 按钮 | `EditorToolbar.tsx:2942` |
| ⌘+/−/0 | ⚠️ 仅预览区（`PrvPanel.tsx:121-131`）；编辑器依赖 ctrl+wheel 缩放 | 页面级缩放未禁用 |
| ⌘[ / ⌘] | ❌ 无拦截 | WebView 历史导航风险（单页应用通常无害但不可控） |

### 3.7 缺失的核心快捷键与发现性

| 应有 | 现状 | 证据 |
|---|---|---|
| 命令面板（⌘K/⌘⇧P） | ❌ 不存在 | 全仓无 CommandPalette |
| 快捷键速查（⌘/） | ❌ | 无 Help 菜单、无 cheatsheet |
| 标签切换（⌘1..9 / Ctrl+Tab） | ❌ | grep 0 |
| 关闭标签（⌘W 语义） | ❌ 原生关整窗 | `lib.rs:739` |
| 新建文档（⌘N） | ❌ | grep 0 |
| 快速打开（⌘P） | ❌ | grep 0 |
| 全局搜索（⌘⇧F） | ❌ | grep 0 |
| 聚焦 Agent / 唤起浮窗 | ❌ | grep 0 |
| Sheet/PPTX/HTML 撤销一致性 | ⚠️ 有实现但可能被原生吞（C-01） | 见 §3.2 |
| 快捷键文案单一真源 | ❌ 96 处 `⌘` 硬编码 + `edCommands.ts` 内 `shortcut` 字符串 + Ribbon 文案 | `edCommands.ts:80+`、`EditorToolbar.tsx:3336-3431` |

### 3.8 文案/绑定不一致清单

| 文案 | 位置 | 实际绑定 | 判定 |
|---|---|---|---|
| `保存当前文档 (⌘S)` | `EditorToolbar.tsx:3336` | 全局 Save All（C-02） | ⚠️ 语义偏差 |
| `打印 / 输出 PDF (⌘P)` | `EditorToolbar.tsx:3370` | DOCX 无 ⌘P | ❌ 无效文案 |
| `撤销 (⌘Z)` / `重做 (⇧⌘Z)` | `:3380/:3387` | 原生拦截风险 | ⚠️ 需真机验证 |
| Grid `⌘C/⌘X/⌘V/⌘⇧V` | `GridContextMenu.tsx:126-130` | 原生拦截风险 + 自定义 | ⚠️ 双轨 |
| `引用至 AI ⌘⇧K` | `GridContextMenu.tsx`（末项） | `useSheetKeyboard.ts:134` 有绑定 | ✅ |

---

## 4. 架构收口建议

### 4.1 统一右键菜单原语（UnifiedContextMenu）

**目标**：以 `ui/ContextMenu.tsx` 为基座（已具备焦点恢复/Home-End/钳制），吸收 R2/R3/R5 的能力，删除 R2/R4/R5。

```
ContextMenuEntry =
  | { type: 'item'; id; label; shortcut?; icon?; danger?; disabled?; checked?; onSelect }
  | { type: 'separator'; id }
  | { type: 'submenu'; id; label; icon?; items: ContextMenuEntry[] }   // 新增
```

能力要求：
1. 视口碰撞：四边翻转（优先下方/右侧，空间不足翻上/左）。
2. 键盘：↑↓ Home End →←（进出子菜单）Enter Space Esc Tab（关闭并归还焦点）。
3. 焦点：打开记录 `document.activeElement`，关闭 `if isConnected` 归还。
4. accelerator label：`shortcut` 字段由命令注册表注入，**禁止硬编码**。
5. 暗色：仅用 `var(--*)` 设计令牌，禁止 `#fff`（R5 修复）。
6. 统一 `role=menu/menuitem/separator` + `aria-disabled`。
7. 全局原生兜底：`App` 根挂 `contextmenu` 捕获——若目标在 `input/textarea/[contenteditable]` 且非 Binder 自定义菜单区域 → 允许默认；否则 `preventDefault()`。

**迁移映射**：R2 → 新原语（7 处调用点）；R3 保留为“表格网格菜单内容”，但外壳换新原语；R4/R5 删除内联实现；R6 保留 iframe 注入协议。

### 4.2 单一命令与快捷键注册表（Command & Keybinding Registry）

```
CommandDef {
  id: 'doc.save' | 'doc.saveAll' | 'tab.close' | 'editor.undo' | 'agent.focus' | ...
  title: string
  scope: 'global' | 'workspace' | 'editor' | 'sheet' | 'slide' | 'html' | 'agent' | 'modal'
  keybinding: { mac: 'Mod+S', win: 'Ctrl+S' }
  when?: (ctx) => boolean        // 启用条件（脏/只读/选区/工作区）
  imeSafe?: boolean              // 默认 true；单键快捷键必须 true
  run: (ctx) => Promise<void> | void
  menu?: { top: 'File' | 'Edit' | ...; order: number; checked?: (ctx)=>boolean }
}
```

要求：
1. **Scope 优先级**：`Modal > Overlay > ActiveEditor/ActiveInput > Panel > Global`；同一组合键只允许最高优先级消费，消费后 `preventDefault + stopPropagation`。
2. **IME 守卫统一**：`if (e.isComposing || e.keyCode === 229) return` 由注册表统一注入，禁止各组件自行判断。
3. **平台文案同源**：`Mod` → macOS `⌘` / Win `Ctrl`；Tooltip、菜单 label、快捷键帮助均从注册表生成（消除 96 处硬编码）。
4. **原生桥接**：Rust 菜单项 `id` = `CommandDef.id`；`on_menu_event` 统一 `sys:menu-command { commandId }` 广播（替换逐项手写事件）。
5. **启用/勾选同步**：前端 `menu:state { [commandId]: { enabled, checked } }` → Rust `set_enabled/set_checked`（多窗口：仅主窗状态为准）。
6. **焦点路由**：`on_menu_event` 统一 `focused window → main → emit`，并对 `agent-float-*` 做能力白名单（只有 Agent 相关命令）。

### 4.3 原生菜单 ↔ 前端命令桥接契约

```ts
// Rust → 前端（替换 sys:menu-select-all / sys:theme-preference 的手写分支）
"sys:menu-command": { commandId: string, windowLabel?: string }
// 前端 → Rust（菜单状态）
"menu:sync": { enabled: Record<string, boolean>, checked: Record<string, boolean> }
// 浮窗能力
"sys:menu-capabilities": { windowLabel: string, commands: string[] }
```

菜单树定义建议放在 Rust 静态表（`MenuSpec` 数组），与前端 CommandDef 通过 `id` 对齐；启动时一次性构建，避免 5 个顶级菜单散落在 `lib.rs:714-793`。

---

## 5. 工单拆解（P0 / P1 / P2）

### P0（闭合阻断，按依赖排序）

| ID | 工单 | 归属 | 涉及文件 | 验收标准（可机检） |
|---|---|---|---|---|
| IC-01 | **原生菜单命令桥**：自定义 Save/New/Close Tab/Find/Export 等为 `MenuItem`，统一 `sys:menu-command` 广播；移除 Predefined Undo/Redo/Cut/Copy/Paste 或改为带 `id` 的自定义项 | SYS | `src-tauri/src/lib.rs:714-793, 904-935`；`src/shell/App.tsx`；`src/shell/FloatingAgentApp.tsx` | Rust 单测：菜单树包含 N 项且每个 id 有 handler；前端测试：收到 `sys:menu-command` 分发且浮窗能力白名单生效 |
| IC-02 | **Cmd+S 归一**：删除 WorkspaceSaveAll 的 capture 拦截，改由命令注册表分发 `doc.save`（当前编辑器）/`doc.saveAll`（⇧⌘S）；Sheet/PPTX/HTML 的本地 handler 删除 | SYS+ED | `WorkspaceSaveAll.tsx:80-97`；`WorkspaceSaveAll.test`；`useSheetKeyboard.ts`；`PptxEditor.tsx`；`HtmlCanvasEditor.tsx` | 单测：在 Sheet/PPTX 编辑器聚焦时 ⌘S 只保存当前文档；⇧⌘S 才全部保存；无双重保存 |
| IC-03 | **画布编辑器撤销/剪贴板修复**：确认并解决原生拦截；必要时把 Undo/Redo/Cut/Copy/Paste 全部改为自定义菜单项 + 命令广播，画布编辑器监听命令而非 keydown | SYS+ED | `lib.rs:749-763`；`useSheetKeyboard.ts:110-163`；`PptxEditor.tsx:1294-1325`；`HtmlCanvasEditor.tsx:674-720` | 真机验收：画布聚焦时 ⌘Z/⌘C/⌘V 生效且不触发 DOM 撤销；自动化：命令桥单测 + 编辑器命令单测 |
| IC-04 | **统一 ContextMenu 原语**：合并 R1/R2，补子菜单、accelerator、四边翻转、焦点恢复；迁移 7 处调用；删除 R4/R5 内联菜单 | ED+SYS | `ui/ContextMenu.tsx`、`shell/ContextMenu.tsx`（删除）、`GridContextMenu.tsx`、`SheetTabBar.tsx:160+`、`HtmlCanvasEditor.tsx:1614+` | 单测：↑↓/Home/End/→←/Enter/Esc/focus 归还/禁用/子菜单/视口翻转；快照：暗色下无硬编码色 |
| IC-05 | **全局原生右键兜底**：App 根 contextmenu 捕获，输入控件 allowlist，其余 preventDefault；可选 Wry/原生层配置 | SYS | `src/shell/App.tsx`（新增 effect）、`Workbench.tsx`；Rust/tauri.conf 评估 | 单测：非编辑区右键无原生菜单、输入框右键保留；生产构建手工验证 WKWebView |
| IC-06 | **FileTree 空白区与文件夹菜单补齐**：空白区菜单（新建/刷新/导入/Finder）；文件夹菜单（新建文件夹/展开/重命名/Finder/删除） | WS | `FileTree.tsx:762-856`、`FileTreeNode.tsx:161-250` | 单测：空白区右键出现 4 项；文件夹 6 项；动作调用对应 store/service |
| IC-07 | **标签菜单补齐 + ⌘W 关标签**：关闭其他/右侧/全部、固定、复制路径、Finder、另存为；⌘W 在标签聚焦时关标签（无标签才关窗） | WS+SYS | `TabStrip.tsx:128-176`；`lib.rs:739`；`tabsStore` | 单测：6 个菜单项；⌘W 行为分支；原生 Close Window 仅无标签时生效 |
| IC-08 | **快捷键注册表落地（第一阶段）**：CommandDef + scope 优先级 + IME guard + 平台文案；迁移 Editor 的 ⌘A/⌘J/⌘K/⌘U、Sheet/PPTX/HTML 的窗口监听 | SYS+ED | 新建 `src/services/commandRegistry.ts`；`Editor.tsx:2868-2945, 1292-1311`；`useSheetKeyboard.ts`；`PptxEditor.tsx`；`HtmlCanvasEditor.tsx` | 单测：同键多绑时仅最高 scope 触发；IME 组合态不触发；macOS/Win 文案生成正确 |
| IC-09 | **预览区右键菜单**：复制选中、缩放、外部打开、导出（按格式能力） | PRV | `PrvPanel.tsx`、`PptxPreview.tsx`、`DocxPreview.tsx` | 单测：各格式菜单项与回调；只读不出现编辑项 |
| IC-10 | **Agent 消息/代码块/会话右键**：复制 Markdown、复制代码、重新生成/分叉、删除会话 | AG | `MessageList.tsx:1061+`、`AgentPanel.tsx:483+`、`AgentSessionsPanel.tsx` | 单测：菜单项与剪贴板断言；消息选择上下文正确 |
| IC-11 | **DiffCard 菜单补齐**：查看上下文、复制变更、定位、接受/拒绝（保留） | DE | `DiffCard.tsx:564-580` | 单测：5 项；非 pending 时禁用/隐藏 |
| IC-12 | **菜单/快捷键状态同步**：`menu:sync` → `set_enabled/set_checked`；View 三态勾选；Save/Undo 按脏态启用 | SYS | `lib.rs:714-793`；`App.tsx`；`edStore/deStore` 选择器 | 单测：状态变化后 Rust 收到 sync；菜单项 enabled/checked 变化（Rust 侧可观测） |
| IC-13 | **WebView 泄漏拦截**：⌘R/F5 阻止（可配置）、⌘P 统一打印入口、⌘F 文档查找、页面缩放禁用 | SYS+ED | `App.tsx`、`Editor.tsx`（查找）、`PrvPanel.tsx` | 单测：keydown 被 preventDefault；手工：生产 ⌘R 不刷新 |
| IC-14 | **Help 菜单 + 快捷键速查（⌘/）**：从注册表生成只读速查表 | SYS | `lib.rs`（Help 菜单）、新建 `ShortcutHelpDialog.tsx` | 单测：⌘/ 打开；列表与注册表一致 |

### P1（发布前）

| ID | 工单 | 归属 | 验收 |
|---|---|---|---|
| IC-15 | 命令面板（⌘K/⌘⇧P）与标签切换（⌘1..9/Ctrl+Tab）、⌘N、⌘⇧F | SYS+WS | 单测 + 手工 |
| IC-16 | View 菜单：文件树/大纲/Agent/预览开关、缩放、全屏、浮窗停靠 | SYS | 菜单项与 store 同步 |
| IC-17 | Window 菜单：窗口列表、Bring All to Front、切换主窗/浮窗 | SYS | 多窗口手工 + Rust 单测 |
| IC-18 | Format/Insert 菜单（上下文启用） | ED | 单测 |
| IC-19 | 非 macOS 菜单栏（Windows/Linux）或明确“无菜单”策略 | SYS | 平台构建检查 |
| IC-20 | IME 全量补齐（Editor/Sheet 窗口级/Dialog/Popover） | ED+SYS | 单测：isComposing 场景 |
| IC-21 | 焦点隔离补齐（Sheet 输入框、Pptx host 判断） | ED | 单测 |
| IC-22 | 快捷键文案单一真源（删除 96 处硬编码） | SYS+ED | lint/单测：无硬编码 ⌘ |
| IC-23 | Sheet 标签/HTML 菜单暗色与键盘导航 | ED | 视觉快照 + 单测 |

### P2（后续）

| ID | 工单 | 归属 |
|---|---|---|
| IC-24 | 右键菜单“最近使用/搜索菜单项” | SYS |
| IC-25 | 菜单项 icon/分组对齐 HIG | SYS |
| IC-26 | 浮窗独立菜单能力（最小集） | AG |
| IC-27 | 快捷键自定义/冲突检测 UI | SYS |

---

## 6. 结论与完成判据

### 6.1 判定

**BLOCKED（不可发布）**：三项基线均低于 50 分，且存在 S0 级原生/前端快捷键竞争（P0-1/P0-2）与原生右键泄漏（P0-3）。

### 6.2 阻断解除的硬性阈值

1. **零 S0**：画布编辑器 ⌘Z/C/V 与 ⌘S 语义经真机验证正确，且有自动化命令桥单测。
2. **原生菜单**：File/Edit/View/Window/Help 达到 §2.5 表的最低集（P0 项），且每个菜单项有 `id` + `sys:menu-command` 路由 + 动态 enabled/checked。
3. **右键**：16 面全部 ≥PARTIAL；R1/R2 合并为单一原语；全局兜底上线；输入控件 allowlist 生效。
4. **快捷键注册表**：单一注册表覆盖 ≥90% 快捷键；同键冲突可静态检测；IME/焦点守卫由框架统一注入。
5. **发现性**：至少 1 个快捷键速查入口（Help 菜单 / ⌘/）。
6. **测试**：新增单测覆盖命令路由、菜单状态同步、菜单键盘导航、IME、焦点隔离；多窗口手工验收清单归档。

### 6.3 建议分波次

- **波次 1（1–2 天）**：IC-01/02/03（原生桥 + Cmd+S 归一 + 画布快捷键）——解决 S0。
- **波次 2（2–3 天）**：IC-04/05/06/07（统一右键 + 兜底 + 文件树/标签菜单）。
- **波次 3（3–5 天）**：IC-08/12/13/14（注册表 + 状态同步 + 泄漏拦截 + Help）。
- **波次 4（3–5 天）**：IC-09/10/11 + P1（预览/Agent/Diff/命令面板/平台菜单）。

### 6.4 未验证项（诚实披露）

- 原生菜单对 ⌘Z/C/X/V 的实际拦截行为：基于 `lib.rs:710-712` 的同类机制证据推断，**未在真机逐键实测**（需 macOS 原生窗口）。
- WKWebView 生产态原生右键是否出现：取决于 Tauri/Wry 版本与 devtools 开关，**未在打包产物上实测**。
- 非 macOS 平台无菜单的实际表现：仅静态确认无 `set_menu`。
- 浮窗关闭时 Agent 会话状态是否落盘：未做真机进程级验证。

---

## 附录 A：证据索引

### A.1 右键菜单挂载点（14）

```
FileTreeNode.tsx:161/181/234      TabStrip.tsx:218        Editor.tsx:4727
SheetEditor.tsx:4409              SheetCanvasViewport.tsx:91  SheetTabBar.tsx:160
DiffCard.tsx:593                  ImageMoveControls.tsx:207   TableMoveControls.tsx:384
HtmlCanvasEditor.tsx:1614         FileTree.tsx:1016        （R1/R2/R4/R5 自身）
```

### A.2 全局 keydown 监听点（50）

```
htmlUde/inspectorRuntime.ts:190        ui/focusTrap.ts:103              ui/Popover.tsx:87
ui/Dialog.tsx:84                       shell/UiSpotlightOverlay.tsx:125 shell/WorkspaceMenu.tsx:64
shell/WorkspaceSaveAll.tsx:88          ed/ObjectFloatingToolbar.tsx:91  ed/ImageMoveControls.tsx:112
ed/HtmlCanvasEditor.tsx:711            ed/EditorToolbar.tsx:1469/1568   ed/Editor.tsx:1187/1305/1316/2884/2918
ed/PasteOptionsChip.tsx:159            ed/SheetEditor.tsx:2587          ed/ChartDataModal.tsx:87/385
ed/PptxEditor.tsx:984/1179/1350        ed/TableMoveControls.tsx:153     ed/pptx/PptxRibbon.tsx:1049
ed/pptx/SlideshowOverlay.tsx:718       ed/sheet/sheetToolbarParts.tsx:169 ed/sheet/SheetRibbon.tsx:248
ed/sheet/overlays/GridContextMenu.tsx:73  ed/sheet/overlays/FilterPopover.tsx:64
ed/sheet/overlays/FormulaAutocomplete.tsx:195  ed/sheet/hooks/useSheetKeyboard.ts:167
ag/ToolCallCard.tsx:54                 ag/AgentPanel.tsx:483            ag/AutocompleteOverlay.tsx:84
ag/MessageList.tsx:1061                ag/Composer.tsx:450/469/487      ag/ScreenCaptureAnnotatorDialog.tsx:233
prv/PptxPreview.tsx:283                prv/PrvPanel.tsx:173             services/uiInteractionLock.ts:102
ed/extensions/ResizableImage.ts:806    MathNode.ts:231  shapeHandles.ts:55  ProtectedDocxObject.ts:268/287
ag/useChatScrollFollow.ts:96
```

### A.3 关键源码

- 原生菜单：`src-tauri/src/lib.rs:700-793`（构建）、`:901-935`（事件）、`:939-946`（set_menu）、`:1056-1080`（退出守卫）
- 菜单事件：`sys:menu-select-all`、`sys:theme-preference`、`sys:exit-requested`（`App.tsx:116-149`）
- 右键组件：`ui/ContextMenu.tsx`、`shell/ContextMenu.tsx`、`GridContextMenu.tsx`
- 命令注册（局部）：`src/components/ed/edCommands.ts:1-80`（仅 ED 命令元信息，无 scope/keybinding/IME）
- 快捷键文案：`EditorToolbar.tsx:3336-3431`、`GridContextMenu.tsx:126-130`、`Editor.tsx:257/2545`

### A.4 审计命令

```bash
git rev-parse --short HEAD                       # 32c5cc81
git status --short                               # 仅报告新增
grep -rn "onContextMenu" src --include="*.tsx"   # 14 业务挂载
grep -rn "contextmenu" src --include="*.ts"      # 仅 iframe 注入
grep -rn "addEventListener(\"keydown\"" src      # 50 处
grep -rn "metaKey\|ctrlKey" src                  # 31 处组合
grep -rn "addKeyboardShortcuts" src              # 3 处 TipTap 扩展
grep -rn "isComposing" src                       # 20 处（分布见 §3.3）
grep -rn "set_enabled\|set_checked" src-tauri    # 0 菜单状态同步
grep -rn "sys:menu-" src src-tauri               # 2 个菜单命令事件
```
