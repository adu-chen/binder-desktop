---
文档编号：SYS-C-T-02
文档状态：A
负责模块：SYS
文档职责：Binder 客户端前端交互架构与流程总图（视图层 SSOT）——应用外壳阶段（欢迎页/主工作台）、跨模块界面分区与协作点、核心交互端到端流程图、前端状态对后端状态机/控制态的投影一致性约束；承接 REQ-SYS-006
上游约束：A-SYS-M-D-01_系统底座功能需求描述.md（REQ-SYS-006）、A-CORE-C-P-01_APC.md（§4.1 模块职责、§7 代表性流程）、A-SYS-C-T-01_系统总体架构.md（§2 分层、X-SEQ-002）、A-SYS-M-S-01_状态机总图.md（16 台已定义状态机及 Agent 1.0 当前转移，前端态投影来源）、各模块 I-P（command 面）、A-CORE-X-L-01_总体开发路线图.md（§9 UI 板块 just-in-time）
直接承接：前端开发按本文界面骨架与流程总图施工；前端 store 状态按本文投影规则映射后端状态机；UI 视觉/组件细节贴模块 G4 just-in-time（路线图 §9.2），不在本文
使用边界：本文是前端交互**视图层 SSOT**（架构与流程），**不定义视觉规范/像素/组件库**（路线图 §9 原料 just-in-time）、不重定义业务规则（归各模块 L2）、不定义 command 签名（归各 I-P）；流程图为交互骨架，细粒度交互随各模块 G4 细化
变更要求：界面分区或主干流程变更须复核相关模块状态机与 I-P；前端状态投影规则变更涉 X-FORBID-007 须架构评审
治理成熟度：draft
---

# Binder 前端交互架构与流程总图（SYS · L2 视图层）

## 0. Terminology Registry

> 前端视图层跨 session 高频漂移的核心概念首批注册，
> 供前端 G3/G4 实现阶段 @GOV 的 term_ref 使用。

<!-- TERM
term_id: TERM-SYS-001
chains: IPC-CALL
zh: 设计令牌
en: DesignToken
forbidden: CSS变量, 设计变量, 视觉令牌, token系统, 视觉常量, design token
-->
前端视觉一致性的最小单位：以 CSS 自定义属性（CSS Custom Properties）形式声明的颜色、字体、
间距、圆角、描边值集合，是所有 UI 组件的唯一颜色与尺寸来源；不得在组件内硬编码原始值。
参考稿权威来源：docs/binder_ui/app-styles.css §8 Design Tokens。

<!-- TERM
term_id: TERM-DE-003
chains: DE-DIFF
zh: 修改卡
en: DiffCard
forbidden: diff卡片, AI建议卡, 修改面板, 修改组件, 变更卡, 审阅卡
-->
PendingDiff（TERM-DE-001）在对话面板（Chat Panel）中的视图投影组件，具备互斥可辨状态
（pending / validating / applying / accepted / rejected / expired / conflict / error）；
当前编辑器草稿路径与编辑器绿色审阅层（GreenReview，TERM-ED-003）同步；已打开非激活文档自动应用路径
成功后显示为已应用到 LogicalState 且仍可独立接受/拒绝，不要求 GreenReview 一一对应。DiffCard
归属触发它的 AgentTurn 信息流，按回合内事件时序内嵌在对应 assistant 消息流中（消息片段
TERM-AG-011 / BR-AG-UI-001，AG 技术设计 §3.2），不整体沉到正文底部；同一 ProposalBatch 按
group_index 稳定显示多个可独立裁决的卡片，批量裁决条只是展开逐卡命令的独立全局操作控件。
状态机来源：SM-DE-01；视觉规范：docs/binder_ui/binder-showcase.jsx §02。

<!-- TERM
term_id: TERM-ED-003
chains: ED-DECOR
zh: 绿色审阅层
en: GreenReview
forbidden: 绿色高亮, 编辑器diff层, diff装饰, 正文高亮层, 修改高亮, green review
-->
EditorDecoration（TERM-ED-002）的具体实例，基于 ProseMirror Decoration 叠加在正文之上，
以 4 状态（pending / applying / accepted / expired）呈现 PendingDiff（TERM-DE-001）的锚定位置
与裁决过程；不替换 DOM、不阻挡编辑，与 DiffCard（TERM-DE-003）双向同步。
视觉规范：docs/binder_ui/binder-showcase-2.jsx §05 Green Review。

<!-- TERM
term_id: TERM-SYS-003
chains: SYS-UI-BRIDGE
zh: 前端UI代理桥接
en: UiAgentBridge
forbidden: UI机器人, GUI代理层, 前端遥控器, DOM点击代理
-->
前端承接后端代理 `ag:ui_tool_request` 反向请求的受控薄适配层：负责白名单校验、用户交互锁判定、聚合 L1/L2 只读感知与 L3 应用内局部视觉捕获、调用 `UiCommandRegistry` 执行纯视图命令、触发 Spotlight 轻提示并通过 `ag.ui_tool_response` 回传结果；不持有业务权威态。

<!-- TERM
term_id: TERM-SYS-004
chains: SYS-UI-BRIDGE
zh: 工作台统一命令总线
en: UiCommandRegistry
forbidden: 工具栏模拟点击, 假点击总线, 按钮脚本器
-->
前端工作台纯视图、导航与辅助态命令的唯一注册与分发总线（覆盖侧栏面板切换、文件树展开/定位/打开、标签切换、滚屏定位、三栏宽调节、标尺/网格/格式标记/深色页/缩放/视图模式切换与受控弹窗打开）；人类控件与 Agent 共享同一命令实现，严禁注册任何修改文档内容/写盘页面设置或绕过 `WorkspaceOperation` 的写命令。

## §1 文档定位

本文回答 Q3 暴露的体系空白——此前前端交互被隐式分散在各模块状态机与 command 表，缺一处统一收口。
本文是前端交互的**视图层 SSOT**：把已注册的状态机与接口协议投影为用户可见的界面骨架
与端到端流程，约束前端"按图施工"。

```
REQ-SYS-006（L1）→ 本文（界面骨架 + 流程总图 + 投影约束）→ 前端实现(@GOV)
本文 ←投影← A-SYS-M-S-01（16 台已定义状态机及当前 active 转移：前端态的权威来源）+ 各 I-P（command 面）
本文 不含 ← UI 视觉规范/组件（路线图 §9 原料，just-in-time）
```

## §2 前端分层（承 X-SEQ-002）

```
UI 组件（界面分区，§3）
  └─ Store（前端状态：投影后端状态机/控制态，X-FORBID-007）
       └─ Service（封装 command 调用）
            └─（统一 command 协议，A-SYS-I-P-02）→ 后端
```

**核心原则**：前端 Store 不持有权威业务状态——它是后端状态机（SM-*）与控制态（workspace.db）的
**投影**。界面流转由后端状态决定，前端只呈现与转达意图（§6 X-FORBID-007）。

## §3 界面骨架（区域 → 归属模块）

**应用外壳两阶段**（依活动 workspace 是否存在切换；该切换是 workspace 活动态的投影，非前端独立态）：

```
应用启动
  │
  ├─[无活动 workspace]─→ 欢迎页 Welcome
  │                        ├ 打开/新建 workspace（WS：ws.open_workspace）
  │                        ├ 最近 workspace 列表（WS：ws.list_workspaces）
  │                        ├ 登录入口（ACCT：acct.login，可选——AI 功能才需）
  │                        └ 设置入口（应用偏好）
  │
  └─[有活动 workspace]─→ 主工作台 Workbench
```

**主工作台分区**：

| 区域 | 归属模块 | 承载 |
|---|---|---|
| 窗口标题栏 | SYS | Tauri macOS overlay 标题栏；保留系统 traffic lights，通过 `data-tauri-drag-region="deep"` 承载窗口拖拽区。工作台刻意留空：不显示当前标签名、workspace 名或路径；欢迎页仅显示 Binder。不承载 Logo、账号或订阅入口 |
| 模块栏 | SYS（导航）+ WS/AST/KB/TPL | WS/ME/KN/TM 模块入口；时间轴与设置位于模块栏底部工具区；大纲不占模块栏，作为工作区侧栏内的视图页签；顶部 Binder Logo 承载 workspace 菜单（切换最近 / 打开其他文件夹 / 返回欢迎页），具体动作仍走 WS command 与脏态守卫 |
| 侧边栏 | WS | 项目视图：文件树 / 搜索（ws.list_docs/search）；缩览视图：当前激活宿主的页面/幻灯片缩略导航；大纲视图：当前激活文档的标题结构与定位跳转；三视图共用「项目 / 缩览 / 大纲」页签与 WS 模块激活态；缩览与大纲严格按当前激活标签宿主隔离（仅 BDocx 消费 DOCX 缩览/大纲，PPTX 独立走 `pptxNav`，其他格式不共享旧文档状态）；只读预览文件保持正常可点击文件行，叠加轻量 `VIEW` 模式标记，不以灰禁用表达 |
| 编辑区 | ED | md / .txt / BDocx / .html 富文本编辑、分页、装饰层（diff/局部修改呈现挂载点）；无打开文档时默认隐藏编辑区（复用 editorVisible），打开/激活文档自动显示；手动显示空态时保留顶部标签条（可拖拽窗口）与底部状态栏，只显示真实“未打开文档” |
| 对话区（代理编辑面板） | AG | `agent-edit-1.0` 单一 RuntimeProfile：回合输入与流式回显（ag.start_turn/turn_stream）；每轮 ProposalBatch 产出的一个或多个 DiffCard 按事件顺序插入对应 assistant 消息流；不展示 BuildMode 或 CBT 接管入口 |
| diff 审阅 | DE（+ED 装饰层） | diff 高亮（编辑区内联）+ 裁决控件（接受/拒绝） |
| 时间轴面板 | WS | 文档历史节点浏览/预览/还原（ws.list_timeline/restore） |
| 预览面板 | PRV | 原生 `.docx`（`DocxPreview`）/ `.pptx`（`PptxPreview`）/ Excel（`TablePreview`）/ `.pdf`（`prv.preview`）/ 音视频（`prv.media_src`）只读预览（独立面板/标签，与编辑分离，零 LibreOffice/Pandoc） |
| 构建视图 | CBT | P2 路线资产；不属于 Agent 1.0 当前界面骨架，不展示入口、进度或接管状态 |
| 资产面板 | AST/KB/TPL | 记忆/知识库/模板管理 |
| @mention 触发 | REF | 编辑/对话输入内的引用候选浮层（前端进程内，经 ED 扩展点） |
| 编辑器状态栏 | ED/SYS | 编辑器底部保存态、字数、缩放等编辑数据；工作台无全局底部状态栏；不常驻展示 workspace 路径，不承载账户、订阅或 ACCT/ENT 入口 |

> 工作台标题栏为空是刻意决策：文档身份由 center 标签条承担，常驻 workspace 路径会挤占窄窗口并与标签条重复。当前项目上下文由文件树与标签内容体现；workspace 打开/切换/关闭统一从模块栏 Logo 菜单进入，不设常驻路径位。

> 编辑区与 Agent 同时隐藏时进入 side-only：侧栏占满剩余宽度，不保留无内容的 center/chat 轨道；标题栏扩展为整宽，窗口切换按钮保留在右上，保证可恢复。默认窗口宽 1440，启动时按屏幕可用宽度钳制，增量归编辑区。

### 3.1 统一 UI 规范与 DesignToken 约束（UI-RIBBON-UNIFY-01）

所有前端编辑宿主（DOCX / MD / HTML、PPTX、XLSX）与只读预览面板（PRV）共享同一套集中式 DesignToken（唯一真值源：[styles.css](../../../src/styles.css) `:root`），后续新增格式或控件**必须复用 Token 与标准类名，禁止在文件末尾散写硬编码像素或魔数 `z-index` 覆写**。

#### 1. Ribbon 窄方案几何 Token（全偶数像素闭合）

| Token | 标准值 | 适用范围与约束 |
|---|---|---|
| `--rb-top-h` | `32px` | 全部编辑宿主顶栏（`.ed-rb-top`）与只读预览工具栏（`.prv-toolbar`），切换标签零高度跳动 |
| `--rb-tray-h` | `64px` | 全部展开态功能区托盘（`.ed-rb-ribbon` / `.ed-rb-scroll` / `.sheet-ribbon .ed-rb-ribbon`），固定高度不随 Tab 跳动 |
| `--rb-tray-pad-y` / `--rb-tray-pad-x` | `4px` / `10px` | 托盘上下留白 `4px`、左右 `10px` |
| `--rb-card-gap` / `--rb-card-r` | `6px` / `6px` | 工具坞白卡（`.ed-rb-group-body`）横向间距与圆角；白卡统一占满托盘净高 `56px`，**不展示底部分组名称行**（`.ed-rb-group-label { display: none; }`） |
| `--rb-card-pad-y` / `--rb-card-pad-x` | `4px` / `8px` | 白卡内边距，确保按钮与白卡上下沿保持 `4px` 呼吸缝隙，绝不贴边重叠 |
| `--rb-row-h` / `--rb-row-gap` | `22px` / `2px` | 全系单排控件（`.ed-rb-icon-btn` / `.ed-rb-med` / `.ed-rb-combo-trigger` / `.ed-rb-select` / `.ed-rb-input` / `.ed-rb-menu > summary` / `.ed-rb-color` / `.ed-rb-split` / `.ed-rb-seg` / `.ed-rb-field`）统一 `22px` + `box-sizing: border-box`；双排（`.ed-rb-stack`）左对齐，总高 `22 + 2 + 22 = 46px` |
| `--rb-big-h` | `46px` | 大号按钮与样式卡（`.ed-rb-big` / `.ed-rb-menu.big > summary` / `.ed-rb-menu > summary.ed-rb-big` / `.ed-rb-style`）与双排总高 `46px` 像素级等高；`<details class="ed-rb-menu">` 必须为 `display: inline-flex; align-items: center` 消除原生幽灵基线 |
| `--canvas-bg` | 跟随主题（浅 `#EDEEE7` / 深 `#141614`） | 全部编辑与预览的**画布**底色（DOCX 分页编辑与只读预览、PPTX 编辑与只读预览、HTML 编辑、通用预览共用）；默认不写内联值、由浅/深令牌决定，用户可在「视图」Tab 选预设或自定义色覆盖（本地偏好全局共享，不写入文档）。画布只影响页面四周的留白，**不改变纸张 / 幻灯片 / HTML 内容区**——三者各自独立取色 |

#### 2. 顶栏三段防撞车与跨宿主交互契约

- **顶栏三段隔离**：`.ed-rb-top` 采用 `grid-template-columns: minmax(64px, 1fr) minmax(80px, max-content) minmax(64px, 1fr)`；左（`.ed-rb-quick`）、中（`.ed-rb-tabs`）、右（`.ed-rb-top-right`）三区各自启用 `min-width: 0; overflow-x: auto; overflow-y: hidden`，分别采用 `flex-start` / `safe center` / `safe flex-end` 对齐，窄窗口下各自裁剪并独立横向滚动，禁止任何区域越界覆盖相邻区域。
- **统一展开 / 固定生命周期**（DOCX / PPTX / XLSX 各自独立持态，遵循同一契约）：
  1. 初始默认隐藏（`open = false, pinned = false`）；
  2. 点击标签展开对应功能区（不自动锁死 `pinned`）；非固定态下再点同一标签、点击工具栏外部或按 `Esc` 自动收起；
  3. 点击图钉按钮：未固定 → 固定并展开（若收起则展开上次/默认标签）；已固定 → 取消固定并**直接收起**；
  4. **激活红线铁律**：所有标签的 `.active` 与 `aria-selected` 必须同时满足 `isRibbonVisible && activeTab === tab.id`；工具栏隐藏时不得有任何标签显示红色激活态。

#### 3. 全局层叠阶梯 Token（`--z-*`）

| Token | 阶梯值 | 承载层 | 禁止事项 |
|---|---|---|---|
| `--z-titlebar` | `6` | 窗口标题栏 | — |
| `--z-toolbar` | `80` | 编辑器常驻顶栏（`.ed-toolbar.ed-rb`） | 侧栏局部容器（如 `.rail-logo`）不得设低位 `z-index` 锁死子浮层 |
| `--z-ribbon` | `81` | 覆盖式展开功能区（`.ed-rb-ribbon`） | — |
| `--z-menu-backdrop` / `--z-menu` | `119` / `120` | 工作区菜单（`.wsmenu-pop`）、文件树/全局右键菜单（`.ftn-menu` / `.ctx-menu`）、工具栏内弹出菜单 | 禁止使用低于 `--z-ribbon` 的魔数（如 `20`） |
| `--z-modal` | `140` | 全屏模态遮罩（`.modelcfg-overlay` / `.close-dialog-overlay` / `.wsremove-overlay` / `.ed-fnplot-overlay`） | 禁止使用低于 `--z-toolbar` 的魔数（如 `60` / `80`） |
| `--z-modal-top` | `180` | 二级高层模态弹窗（如 `.ed-chart-modal-overlay`） | — |
| `--z-anchored-pop` | `220` | 锚定式 `fixed` 下拉浮层（`.ed-rb-anchored`） | — |

## §4 核心交互流程总图

### 4.1 应用启动与欢迎页（外壳阶段，投影 WS 活动态 + ACCT 会话态）

```mermaid
flowchart TD
  A[应用启动] --> B[恢复上次 workspace 控制态 + 查会话态]
  B --> C{有活动 workspace?}
  C -- 否 --> W[欢迎页 Welcome]
  W --> W1[打开/新建 workspace]
  W --> W2[最近列表选择]
  W --> W3[登录入口 可选]
  W1 --> O[ws.open_workspace]
  W2 --> O
  O --> WB[主工作台 Workbench]
  C -- 是 --> WB
  WB --> LM[模块栏 Logo workspace 菜单]
  LM --> S[ws.switch_workspace / ws.open_workspace]
  LM --> CL[ws.close_workspace]
  S --> WB
  CL --> C
```

> 欢迎页↔工作台的切换 = `workspace.is_active` 的投影（X-FORBID-007 范例）；登录非进入工作台的
> 前置（本地编辑离线可用，REQ-CORE-009），仅 AI 功能要求会话+订阅。Workbench 内关闭/切换
> workspace 的入口统一在模块栏顶部 Logo；工作台标题栏不显示标题或路径，仅承担窗口拖拽。

> 启动投影控制：React 开发态重复 effect 与正常入口必须复用同一 workspace 恢复任务；状态机事件监听也只允许
> 一组有效注册，卸载期间完成的旧注册必须自行注销。恢复中的文档读取采用路径 latest-wins：已切换标签的迟到
> 结果只能补全对应非活动会话，不能重新激活编辑器或触发当前文档的内容/布局重置。

### 4.2 写作与保存（投影 SM-ED-01 + SM-WS-01，含外部修改冲突）

```mermaid
flowchart TD
  E[编辑区编辑] --> D[脏态 Dirty]
  D --> S[触发 save / ws.save_doc 带基线]
  S --> CK{磁盘==加载基线?}
  CK -- 是 --> SV[落盘 Saved 刷新基线]
  CK -- 否(外部已改) --> CF[冲突提示 Conflicted]
  CF --> K[保留我的编辑 → 覆盖确认 override]
  CF --> R[放弃并重载 reload]
  K --> SV
  R --> E
  SV --> E
```

> **工作区级保存全部（2026-11-20，REQ-ED-019）**：`⌘S`/`Ctrl+S` 由 Workbench 级
> `WorkspaceSaveAll` 在 window 捕获阶段统一接管，保存所有已打开且有未保存修改的文档标签；活动文档走
> 既有编辑器保存链，非活动文档按 `editFormat` 从 `EditSession.content` 走后端保存，不切换
> `activeTabId/activePath/loadSeq`，不移动焦点。工具栏与状态栏保存按钮仍只保存活动文档，tooltip 改为
> “保存当前文档”。后台冲突不静默覆盖，逐篇报告失败并保留 dirty；BDocx 后台保存不刷新目录页码缓存；
> 预览 iframe 内部焦点不在父窗口快捷键捕获范围。

> **非阻塞内联确认交互**：保存外部冲突选择、脏标签关闭、非空目录/时间轴/Agent 会话删除、链接/图片替代文本输入均采用前端内联 React 确认条与受控表单完成，禁止调用阻塞 WKWebView 主线程的原生 `window.alert` / `window.confirm` / `window.prompt`。

### 4.3 对话→diff→LogicalState/保存或未打开后台落盘（投影 SM-AG-01 + SM-DE-01 + SM-ED-01 + SM-WS-01）

```mermaid
flowchart TD
  P[对话区发起 ag.start_turn + open_doc_snapshots] --> OS{已打开文档快照完整?}
  OS -- 否 --> SE[阻断回合 / error 卡 不读 DiskState]
  OS -- 是 --> G{订阅门禁 GatePassed?}
  G -- 否 --> DN[明确拒绝 + 订阅引导]
  G -- 是 --> ST[网关流式回显 turn_stream]
  ST --> PR{含修改建议?}
  PR -- 否 --> EN[回复完成]
  PR -- 是 --> PJ[propose_edit 读取 AgentReadContext + 返回 ChangeProposal]
  PJ --> PB[DE 全组校验 + ProposalBatch 按独立连续块组拆分]
  PB --> DM{按文档批次确定 draft_mode?}
  DM -- current_editor --> DR[收齐同批 projections；单卡或结构化多卡聚合为一次 ED 草稿事务 + 逐卡 GreenReview]
  DM -- open_session --> OA{session 基线匹配?}
  DM -- background --> BG{目标文档未打开?}
  OA -- 是 --> OSAP[ed.apply_session_diff 修改 LogicalState + 置脏 + 持久化镜像]
  OA -- 否 --> EX[de.expire_diff / error 卡 禁用裁决]
  BG -- 是 --> DEC2[DiffCard 等待用户接受]
  BG -- 否 --> ER[error 卡 禁止后台写已打开文档]
  DR --> DEC[DiffCard 插入本轮 assistant 消息后]
  OSAP --> DEC
  EX --> DONE[错误卡 / 已失效卡]
  ER --> DONE
  DEC2 --> AC2[接受 de.accept_diff]
  DEC --> AC[接受 de.accept_draft_diff]
  DEC --> RJ[拒绝 de.reject_diff]
  AC --> GR[接受成立 立即复位 GreenReview]
  GR --> SV[用户保存 / ws.save_doc]
  AC2 --> APPLY[ws.apply_diff 未打开后台落盘]
  RJ --> RB[ED 回滚 before + GreenReview 复位]
  SV --> CL[保存成功 清脏态 + 标记落盘]
  APPLY --> CL3[Applied / ApplyError 归 WS]
  RB --> CL
```

> GreenReview 生命周期：只覆盖未裁决卡；接受/拒绝/失效成立即复位，保存只清脏态并标记落盘；
> 已裁决卡在非当前标签、未打开文档或重载后不得补挂。

> AgentEdit 的唯一链路是 `OpenDocSnapshot/AgentReadContext → DiffProjection → DiffCard/ED LogicalState`：
> 前端不得从 tool_request 或整篇当前内容推断 before/after。已打开文档必须读取 LogicalState，未打开文档才读取
> DiskState；后台文本/.html diff 仅适用于未打开文档。ChangeProposal 必须先经 DE 形成 ProposalBatch，按
> 可独立裁决的连续块组生成一个或多个 DiffProjection；前端只逐卡投影，不得把同批卡合成共享终态。既有 BDocx 必须进入打开文档 LogicalState，
> 未应用时不得后台 raw apply 写入 `.docx`。当前编辑器命中的块级 diff 以草稿编辑为主路径，accept 不再直接写文件；
> 已打开非激活文档的 open_session diff 在模型回传后自动预览到 session LogicalState，DiffCard 保持 pending
> 并允许独立接受/拒绝；接受不重复应用，拒绝按原载荷精确回滚。
> 同一文档同一 ProposalBatch 的结构化多卡必须共享生成基线并在前端收齐 `group_count` 后聚合为一次
> ED 前向事务；事务完成才逐卡标记预览成功。整篇版本推进不得让批内卡互相失效，逐卡拒绝只反向本卡
> 目标。任一组缺失、身份/基线不一致、目标重叠或事务失败时零半应用，并使对应文档 cohort 进入失效/错误投影。
> DiffCard 是 AgentTurn 信息流内容，不得沉底汇总为会话级全局列表；无历史锚点的 legacy diff 可显示
> 在“未归属修改建议”fallback 区。批量裁决条仍可作为全局操作控件显示在输入框上方，但动作必须展开为逐卡裁决。

> 局部修改/辅助续写（SM-AG-03）走旁路：编辑区触发→候选装饰呈现→**采纳=用户编辑**
> （ed.apply_edit 进 §4.2 写作流），不经 diff 裁决。

### 4.4 原生 docx 只读预览与 BDocx 双轨编辑（投影 SM-DOC-01 + SM-ED-01）

```mermaid
flowchart TD
  OP[打开 docx 文件] --> CHK{ws.list_docs.is_bdocx?}
  CHK -- false 原生 .docx --> CV[PRV 原生 DocxPreview 流式分页只读预览]
  CV --> PV[预览面板多页纸张呈现 · 原文件只读不改]
  PV --> BTN[用户触发「创建编辑草稿 / 打开编辑草稿」]
  BTN --> CD[doc.create_draft overwrite=false 创建或打开同目录 *.draft.docx]
  CD --> CE[doc.open_for_edit 纯 Rust native_docx OOXML 解码]
  CHK -- true 编辑草稿/Binder 新建 BDocx --> CE
  CE --> PSET[ED setContent + 当前 loadSeq 首轮分页 settled]
  PSET --> ED2[ED BDocx 工具栏与画布编辑]
  ED2 --> SVD[doc.save_from_edit native_docx 外科手术块修补 → ws.save_doc 未修改块字节保留]
  CE -. 转换失败 .-> ER[失败态 会话不建立]
  CV -. 预览失败 .-> ER2[预览失败态 明确错误提示]
  CD -. 目标已是 BDocx 或拒绝覆盖 .-> ER3[返回既有草稿或显式错误]
```

> **双轨分离与零外部二进制**：原生 `.docx`（`is_bdocx = false`）只进 `PRV DocxPreview`（基于内化 `src/components/prv/docx-parser` 与 `src/documentLayout`，内含离线 MIT KaTeX OMML 公式渲染与跨页重复表头 `vMerge` 修复）做只读流式分页预览，保护原生源文件不被直接修改；通过 `[创建编辑草稿 / 打开编辑草稿]` 调用 `doc.create_draft`（默认 `overwrite = false`，已有草稿直接打开而非静默覆盖）即时生成并打开 `*.draft.docx`（`is_bdocx = true`）跳转 `ED`。`BDocx`（`EditDraft` 及通过文件树/Agent 新建的 `.docx`）直接进入 `ED`，由纯 Rust `native_docx` 引擎完成 OOXML 解码与外科手术级块修补保存（零 Pandoc、零 LibreOffice、`reference.docx` 与 Lua 过滤器），并在 SQLite `ed_session_snapshots.page_setup_json`（`Migration 21`）中持久化与 `<w:sectPr>` 同步的页面设置会话快照。当前 `loadSeq` 完成 `setContent` 与首轮分页 settled 前保持加载遮罩，同时保留隐藏的真实编辑 DOM 供布局测量，避免把中间回填帧揭示给用户。

## §4bis 次级交互流程（主干之外，贴各模块 G4 再细化）

### 4.5 局部修改 / 辅助续写（投影 SM-AG-03，编辑区旁路，区别于 diff 裁决）

```mermaid
flowchart TD
  T[快捷键手动触发 捕获触发锚和前后文指纹] --> TH{450ms 防抖/latest-wins 通过?}
  TH -- 否 --> ID[静默忽略 不发起模型调用]
  TH -- 是 --> GT{门禁可用?}
  GT -- 无订阅/断网 --> SI[静默不提供 不打断编辑]
  GT -- 是 --> RQ[ag.request_assist 轻量调用]
  RQ --> VC{锚点有效且候选满足契约?}
  VC -- 候选不足 --> EMP[保留轻量空态 不展示半候选]
  VC -- 锚失效 --> AL[静默关闭 ag.finish_assist anchor_lost/dismiss]
  VC -- 是 --> CA[ED 装饰层/overlay 呈现候选]
  CA --> AK[采纳 → ed.apply_edit 作为用户编辑]
  CA --> TC[点击浮层外/光标或选区离开触发锚]
  CA --> DM[忽略/继续键入/交互锚失效 → 装饰复位 ag.finish_assist dismiss]
  TC --> DM
  AK --> FA[ag.finish_assist accept]
  AK --> EF[进 §4.2 写作流 脏态/保存]
```

> 关键区分：辅助采纳是**用户编辑操作**（经 ed.apply_edit 走写作流），不经 diff 裁决；失败一律
> 静默（不报错）。辅助续写严格呈现 3 个候选，候选不足 3 条不展示半候选、不允许采纳，但保留轻量空态；
> 空态不得吞没内部 failure_reason：service、assistStore 与 overlay 诊断点必须保留 gate/网关/解析/旧请求等原因，
> 普通用户界面仍可只显示轻量空态；
> 采纳位置固定为触发瞬间
> 捕获的字符锚，不跟随采纳时光标；局部修改无选区时为光标插入，多轮只传上一轮候选结果与新指令；
> 新请求覆盖旧请求，旧结果返回后不得展示或应用。这是 AI 编辑三层中「辅助续写/局部修改」（①②，轻量直改）与「代理编辑」
> （③，面板级、diff 裁决、会话持久化）在交互层的分界（TERM-AG-003/004/008，2026-07-04 正式定名；
> 「对话编辑」为已退役旧称）。

> 前端实现约束：快捷键监听不得只依赖编辑器内部冒泡事件，须在编辑器宿主焦点范围内捕获
> `Cmd/Ctrl+J` 与 `Cmd/Ctrl+K` 并读取当前 ED 文档上下文；候选 overlay 坐标须区分逻辑锚点与视觉锚点：
> 逻辑锚点用于采纳写入，视觉锚点用于浮层放置。辅助续写按光标矩形优先下方贴近展示，局部修改按
> 选区矩形优先上方居中展示（无选区按光标点），空间不足时上下翻转，横向只做内容区内最小偏移，
> 不得把浮层推到与插入点无关的编辑器窗口边缘；右侧边界必须以 editor-host/center 可见区为硬边界，
> 右侧 gutter 与代理编辑面板不得覆盖或裁掉浮层；
> 编辑器缩放只影响光标/选区视觉锚点，不影响浮层控件尺寸；浮层布局边界使用 editor-paper 可视区与
> editor-host 的交集，不得使用缩放后的 ProseMirror 正文矩形压缩浮层。滚动、缩放或窗口 resize 后，
> 前端应在逻辑锚仍有效时重算浮层位置，结构锚失效才关闭。浮层放置使用稳定静态尺寸模型，
> 不通过运行时 DOM 测量反向驱动状态；局部修改初始态避免过大高度预估，辅助续写触发后必须稳定显示生成中浮层。
> overlay 的 Tab/1/2/3 只在焦点仍处于编辑器宿主或 overlay 内时采纳，输入法 composition 中不得采纳。
> 局部修改弹窗已激活时再次触发 `Cmd/Ctrl+K`，视为放弃本次修改并关闭弹窗，不重开目标、不发起新请求。
> 辅助续写和局部修改浮层打开后，用户点击浮层外、移动光标或改变选区，均视为当前交互目标离开触发锚；
> 前端必须关闭浮层并丢弃已返回/后续返回内容，不展示、不应用、不入历史。该用户放弃路径回写
> `ag.finish_assist dismiss`；只有结构性定位失败才回写 `anchor_lost`。

### 4.6 输入引用注入（投影 REF-INJECT，编辑/对话输入内浮层）

```mermaid
flowchart TD
  SRC["输入 @ / 拖拽 / 粘贴"] --> TY{来源类型}
  TY -- "@mention" --> LC[ref.list_candidates 限 workspace 内候选]
  LC --> SEL{选定目标?}
  SEL -- 无候选 --> EM[空浮层 非错误]
  SEL -- 是 --> RA[ref.resolve_anchor 解析引用锚]
  TY -- "选区/文件/标签/会话/资产/URL/长文本" --> RP[生成 ReferencePayload]
  RA --> RP
  RP --> MK[输入流插入 ReferenceToken + 草稿 chip/tray]
  MK --> CP{草稿引用 > 5?}
  CP -- 是 --> CO[chip/tray 折叠]
  CP -- 否 --> ON{回合发起}
  CO --> ON
  ON --> AG2[references 传入 AG 回合上下文 显式注入优先保留]
  AG2 --> CL[草稿 chip 生命周期终止 已发送消息保留 ReferenceToken]
  RA -. 目标不可达 .-> EF2[明确失败 无悬空引用]
```

> 候选/标记经 ED 扩展点呈现（X-FORBID-005）；注入是**只读参考**（ReferencePayload/RefInjection，
> 无写句柄），与「编辑对象」路径（diff 落盘）由数据结构区分（A-SYS-I-P-01）。短普通文本粘贴仍进
> 输入正文；外部纯文本超过阈值才生成 `long_text` ReferencePayload。

### 4.7 时间轴回溯与还原（投影 SM-WS-03）

```mermaid
flowchart TD
  OPN[打开文档时间轴面板] --> LT[ws.list_timeline 历史节点]
  LT --> SN{选定节点?}
  SN -- 无历史 --> EL[空列表 非错误]
  SN -- 是 --> PV3[ws.preview_node 预览该版本]
  PV3 --> CF3{确认还原?}
  CF3 -- 否 --> LT
  CF3 -- 是 --> RS[ws.restore_node 还原 + 记新节点]
  RS --> RL[ED 重载呈现还原后版本]
  RS -. 还原失败 .-> KP[保持现状 不破坏当前版本]
```

### 4.8 P2 Build/CBT 隔离（Agent 1.0 非活动路径）

`agent-edit-1.0` 不包含 BuildMode、构建按钮、`cbt.takeover`、`cbt.fallback`、CBT 进度或构建执行期
composer 门控；前端不得因多文件目标、模型文字或历史会话元数据投影这些入口和状态。SM-CBT-01 只作为
P2 路线资产保留，与当前 SM-AG-01 没有 active 跨模块转移。未来若启用，必须先建立独立 RuntimeProfile，
重新完成需求、设计、接口、状态机与真实系统验证，不得复用已退役的接管流程作为实现依据。

### 4.9 本地资产管理（投影 AST/KB/TPL，资产面板）

```mermaid
flowchart TD
  AP2[资产面板] --> TAB{记忆 / 知识库 / 模板}
  TAB -- 记忆 AST --> MM[用户浏览/创建/编辑/撤销 可见可溯源]
  TAB -- 知识库 KB --> KK[主动入库/检索 kb.* 本地执行不上行]
  TAB -- 模板 TPL --> TT[模板管理/应用；自动工作流执行为 P2 非当前路径]
  MM --> ISO[均 workspace 级隔离 切换即切换资产集]
  KK --> ISO
  TT --> ISO
```

> 三类资产均 workspace 级隔离。Agent 1.0 不自动写入记忆、不自动检索/注入知识库或模板，也不委托
> AG/CBT 执行模板工作流；只有用户当轮明确选择的既有项目记忆可经 REF 作为 data-only 引用进入回合。
> 资产面板的人工管理能力不因此成为 Agent 工具授权。

### 4.10 账号 / 订阅 / 门户（投影 SM-SYS-01 会话段，状态栏 + 浏览器）

```mermaid
flowchart TD
  SB[状态栏] --> LG{已登录?}
  LG -- 否 --> LI[acct.login 仅 AI 功能要求]
  LG -- 是 --> US[ent.get_subscription_state 用量/订阅展示]
  US --> ACT{用户动作}
  ACT -- 购买/账单/账户管理 --> PO[ent.open_portal → 浏览器门户]
  LI -. 会话过期 .-> RE[reauth_required 触发重认证]
```

> 购买/账单/设备会话/注销均在**个人账户门户**（浏览器）；桌面端不内置支付（BR-ENT-DATA-002）。
> BYOK 管理在桌面端**模型配置**（模块栏底部设置入口）：Provider 密钥一次性上送网关代持，列表只显示
> 网关返回的截断脱敏 preview，支持删除/重新上送，完整密钥不回显、不落客户端；已配置模型列表中的
> provider/model key 按可用宽度截断，来源标签（预设/BYOK）与显示名用于辨识。
> 模型配置弹窗当前通过遮罩或右上角 × 关闭，Esc/焦点陷阱未接入（P1 UI 债务）。
> 模型调用前的门禁不在此图（属各 AI 回合内部，见 §4.3/§4.5）。

### 4.11 右键上下文菜单（统一 ContextMenu，CTX-MENU-01）

右键菜单收敛为 SYS 前端交互的统一轻量组件 `ContextMenu`（纯展示组件）：**不持有业务状态、不决定
启停/disabled**（X-FORBID-007——菜单项集与禁用态由各目标面调用方从既有投影 store 计算后传入）；
行为最小集为**视口钳制**（右/下溢出翻转）、**键盘可达**（Esc 关闭、↑/↓ 导航、Enter 触发）、
backdrop 点击关闭、`role="menu"/"menuitem"`。样式沿用 `.ftn-menu` token 基线提升为 `.ctx-menu`
（深色主题兼容）。WKWebView 无系统右键菜单，故右键入口均需本组件承载。

| 目标面 | 菜单项 | 动作复用（X-SEQ-002） |
|---|---|---|
| 文件树·文件节点 | 重命名 / 导出 X（按源类型）/ 复制路径 / 删除 | `ws.rename_doc` / `prv.export` / `ws.delete_doc` |
| 文件树·目录节点 | 在此新建文件 | `ws.create_doc`（子目录相对路径） |
| 编辑器·有选区 | 剪切 / 复制 / 局部修改（TERM-AG-003） | ProseMirror 剪贴板事件（execCommand）/ `ag.request_assist` |
| 编辑器·无选区 | 粘贴 / 辅助续写（TERM-AG-004） | `navigator.clipboard.readText`→`insertContent` / `ag.request_assist` |
| DiffCard（pending） | 接受 / 拒绝 | `de.accept_diff` / `de.reject_diff` |
| 表格选中态 | 删除表格 | TipTap `deleteTable`（ED 受控接口，X-FORBID-005） |
| 图片选中态 | 删除图片 | `deleteActiveImage`（ED 受控接口） |
| 已打开文档标签 | 关闭标签 | `tabsStore.close`（视图层导航态，X-FORBID-007 允许） |
| 预览面板 | 不提供 | 只读面；导出已覆盖于文件树 |

> 关键约束：编辑器 AI 项（局部修改/辅助续写）复用 `openInlineAssist`/`openAutocompleteAssist`
> 既有触发路径——门禁前置 + 静默语义与 ⌘K/⌘J 快捷键一致（BR-AG-STATE-003），不新增模型调用面；
> 剪切/复制经 ProseMirror 剪贴板处理，粘贴经 Web Clipboard API 读取（WKWebView 可用性为实现期
> 实测项，失败则菜单项静默、保留 ⌘V 快捷键）；目录节点 1.0 仅「在此新建文件」（目录重命名/删除
> 无命令面，明示后续增强）；右键目标面交互不再分散各模块局部实现，新增目标面统一挂入本组件。

## §5 跨模块界面协作点（一个界面多模块协作）

| 协作点 | 参与模块 | 协作语义 |
|---|---|---|
| diff 呈现 | DE（逻辑/裁决）+ ED（LogicalState/装饰层）+ 用户（仅可裁决允许路径） | DE 将 ProposalBatch 按可独立裁决连续块组生成一个或多个卡片→current_editor 同文档结构化多卡收齐后一次事务预览、open_session 按安全载荷预览，随后逐卡等待独立裁决；background 仅未打开文档可由用户接受后落盘（ED 不代裁，X-FORBID-005） |
| 局部修改呈现 | AG（候选）+ ED（装饰层）+ 用户（采纳） | AG 候选→ED 装饰呈现→采纳经 ed.apply_edit 进编辑模型 |
| @mention | REF（解析）+ ED（触发浮层）+ AG（消费注入） | ED 触发面→REF 候选/锚→注入 AG 回合上下文 |
| 时间轴还原 | WS（节点/还原）+ ED（重载呈现） | WS 列节点→预览→还原→ED 重载编辑模型 |
| P2 Build/CBT 隔离 | AG + CBT | Agent 1.0 不投影构建入口、接管/回落或 CBT 运行态；未来 Profile 须重新建链，不复用历史转移 |
| 显式项目记忆引用 | AST（用户管理）+ REF（显式引用）+ AG（组装） | 只有用户当轮明确选择的既有项目记忆以 data-only 快照进入回合；KB/TPL 不自动检索、执行或注入 |
| 外部变更冲突 | WS（感知/基线）+ ED（会话裁决）+ 用户（选择） | WS 发外部变更事件→无脏态自动重载/有脏态进 Conflicted→用户选保留或重载（双向损失均显式） |
| 账户/订阅 | ACCT（会话）+ ENT（用量/门禁）+ 门户（浏览器） | 状态栏展示→购买/管理跳转门户（桌面端不内置支付） |
| Agent 视觉感知与工作台协同 | SYS（`UiAgentBridge`/`UiCommandRegistry`）+ AG（授权/自检）+ ED/WS（探针/视图命令） | 反向请求经白名单与用户交互锁校验；只读感知拉取 L1/L2/L3；视图命令带轻提示执行且零写盘副作用 |

### §5.1 前端 UI 代理桥接、命令总线与导览底座（SYS-UI-BRIDGE，BR-SYS-VERIFY-002）

1. **统一视图命令总线（`UiCommandRegistry`）**：白名单命令集合限定为纯视图与导航域：
   - 面板与布局：`ui.panel.switch`、`ui.layout.setPaneWidth`、`ui.layout.toggleEditor`；
   - 文件树浏览：`ui.fileTree.expandFolder`、`ui.fileTree.collapseFolder`、`ui.fileTree.revealFile`；
   - 文档导航与视口：`ui.tabs.open`（只读预览或既有可编辑打开）、`ui.tabs.focus`、`ui.tabs.closeClean`（仅无脏态标签）、`ui.editor.scrollTo`（页码/大纲标题/Block/Diff/幻灯片）；
   - 编辑器视图辅助态（直接对齐 `edViewPrefsStore` 非写盘集合）：`ui.view.setRuler`、`ui.view.setGridlines`、`ui.view.setFormattingMarks`、`ui.view.setDarkPage`、`ui.view.setZoom`、`ui.view.switchMode`；
   - 受控弹窗调起（只打开，绝不代点确认）：`ui.modal.open`（`model_config` / `export` / `print` / `page_setup` / `timeline`）。
2. **局部视觉捕获（无录屏权限）**：当前主实现采用应用内 WebView `<canvas>` 直出 + 关键计算样式内联的 SVG `foreignObject` 离屏光栅化裁剪（零外部依赖、零系统屏幕录制权限）；macOS 原生 WKWebView `takeSnapshot` 桥接作为后续可选原生增强（需经依赖评审）。
3. **人机主权与交互锁**：
   - 维护轻量用户交互锁（键入、选区拖拽、指针按下窗口期内），视图命令遇到交互锁时避让或返回 `deferred_by_user_lock: true`，不抢占焦点；
   - 所有可见 UI 命令与 Spotlight 高亮（基于稳定 `data-ui-target` 锚点）必须伴随克制的轻提示与一键取消/接管入口。
4. **与统一应用动作引擎收敛（`SYS-ACTION-BUS`）**：`UiCommandRegistry` 作为 `ActionRegistry` 在前端 `FrontendUi` 运行时的统一提供者，注册/卸载命令或锚点变化时通过 `sys_sync_ui_action_availability` 实时同步挂载状态至后端；`X-FORBID-012` 收敛为 `ActionPolicyEngine` 与 `X-FORBID-013` 在前端运行时的特化防线，不再维护第二套独立静态白名单。

<!-- RULE
rule_id: BR-SYS-VERIFY-002
主链路: SYS-UI-BRIDGE
域: VERIFY
-->
前端 UI 代理桥接与命令总线白名单规则：`UiAgentBridge` 仅可执行 `UiCommandRegistry` 中登记的纯视图、导航、辅助态与只打开不提交的受控弹窗命令，以及只读 L1/L2 感知与限定应用内 WebView 区域的 L3 局部视觉捕获（不得触发系统录屏权限）；未注册或写盘越权命令一律按统一错误形状拒绝；可见 UI 动作必须遵守用户交互锁不抢焦点并附带可感知轻提示。

### §5.2 文件格式能力单一真源与宿主路由（FORMAT-CATALOG-01）

<!-- RULE
rule_id: BR-SYS-DATA-012
主链路: PRV-VIEW, ED-EDIT
域: DATA
-->
文件格式能力只有一个声明式真源：`src/types/fileFormats.ts` 的 `FORMAT_SPECS`。任一扩展名的**默认打开表面（编辑 / 只读预览 / 明确不支持）、编辑器宿主、只读预览渲染器、派生草稿能力、导出目标、Diff 锚点类型与不支持提示**均从该表查询；`FileTreeNode`（预览 / 媒体 / 可直接编辑）、`PrvPanel`（预览模式）、`tableData`（表格判定）、`uiAgentBridge`（自动打开目标）、`editorHostRegistry`（宿主判定）与 `FileTree`（新建分流、直接可编辑计数）不得再各自声明扩展名集合。新增格式 = 新增一行表项 + 一致性单测，禁止新增分散白名单。

宿主路由约束（承 BR-ED-STATE-001 / X-FORBID-007）：

1. `resolveEditorHostKind(tabKind, editFormat, relPath)` 以会话 `editFormat` 为优先真值，缺省回退表项；`preview` 标签恒为 `preview`，不因扩展名改写。
2. **会话装载归宿主所有**：`Editor.tsx` 只装载 `rich_doc` 会话；`html_canvas` / `pptx` / `sheet` / `plain_text` / `preview` 会话不得被 Editor 以纯文本 `textToDoc` 装入隐藏编辑实例（否则同一路径存在两份内容投影，脏态与 AI 上下文可能读错）。`plain_text` 已由 `PlainTextEditor`（CodeMirror 6）实现并接入 `Workbench`：`.txt` 与代码/配置文本默认进该宿主，`Workbench` 按 `resolveEditorHostKind` 分支挂载。
3. **新格式准入四问**（任一项未回答不得进入可编辑态）：

| 准入项 | 表字段 | 未回答时的处理 |
|---|---|---|
| 谁装载会话 | `host` | 只允许只读预览或明确不支持 |
| AI 怎么改 | `diffAnchor` + 工具能力登记 | 不得宣称「可编辑」 |
| Diff 锚在哪 | `diffAnchor`（`rich_block` / `html_dom` / `text_line` / `sheet_range` / `pptx_shape` / `none`） | 同上 |
| 不支持时怎么拒绝 | `unsupportedHint` / 统一错误形状 | 不得静默空白 |

4. Rust 侧 `prv.preview` / `prv.export` 的扩展名白名单与前端表同源维护（Rust 对等表 `src-tauri/src/prv/mod.rs`），只承担后端直出与转换判定，不反向决定前端宿主。

## §6 前端状态投影约束（CONSTRAINT）

<!-- CONSTRAINT
constraint_id: X-FORBID-007
摘要: 前端 Store 不得另立权威业务状态，须投影后端状态机（SM-*）与控制态（workspace.db）；界面流转由后端状态决定，前端只呈现与转达意图，不得本地维护与后端可漂移的并行业务状态
涉及模块: SYS, WS, ED, DE, AG, CBT, DOC, AST, KB, TPL, REF, PRV, ACCT, ENT
链路影响: ED-EDIT, AG-TURN, DE-DIFF, WS-FS, WS-SAVE, CBT-BUILD
-->

<!-- CONSTRAINT
constraint_id: X-FORBID-012
摘要: 禁止经前端 UI 命令总线、模拟工具栏点击或视觉桥接绕过 Diff Edit 修改文档内容、样式或写盘页面设置，或绕过 WorkspaceOperation 前置裁决修改磁盘资源
涉及模块: SYS, AG, ED, WS, DE
链路影响: SYS-UI-BRIDGE, AG-VISUAL-WORKBENCH, DE-DIFF, WS-FS
-->

<!-- CONSTRAINT
constraint_id: X-SHARED-003
摘要: 文件格式能力必须单一真源（扩展名→打开表面/宿主/预览/导出/锚点只查一张表）且新格式先过准入四问；预览渲染器不得自建排版语义（分页/浮动/字体度量/断行测量）
涉及模块: SYS, WS, ED, PRV, DE, AG, DOC
链路影响: PRV-VIEW, ED-EDIT, DE-DIFF, SYS-UI-BRIDGE
-->

> X-SHARED-003 的边界：**单一真源**约束的是「判定来源」，不限制各宿主内部的呈现实现；**禁止自建排版语义**约束的是预览类渲染器（EPUB / ODT / RTF / 字幕等新增预览），要求复用现有 DOM 流式呈现，不得为某个格式另造分页、浮动与字体度量。原生 DOCX/PPTX 预览已在 PRV 内化的 `documentLayout` 上实现，属既有例外而非新增先例。

> X-FORBID-007 是本文的核心约束：防止前端状态与后端状态机漂移（如前端自存"已保存"标志而非投影
> SM-WS-01 Saved、前端自判"已通过门禁"而非投影 SM-SYS-01——后者还撞 X-FORBID-002 硬边界）。
> 前端可缓存**展示数据**（如用量数字、文件列表）用于呈现，但不得用作业务决策依据（承 BR-ENT-DATA-002
> 同源原则）。纯前端视图态（面板开合、滚动位置、主题）不属业务状态，不受本约束。

## §7 需求到规则映射（REQ_MAP）

<!-- REQ_MAP
req_id: REQ-SYS-006
target_type: CONSTRAINT
target_id: X-FORBID-007
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-SYS-013
target_type: RULE
target_id: BR-SYS-VERIFY-002
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-SYS-013
target_type: CONSTRAINT
target_id: X-FORBID-012
status: mapped
-->
<!-- REQ_MAP
req_id: REQ-CORE-022
target_type: CONSTRAINT
target_id: X-FORBID-012
status: mapped
-->

## §8 测试与验收

- **流程可追溯**（REQ-SYS-006）：§4 四条主干流程（欢迎页/写作保存/对话裁决/docx 开存）端到端
  可追溯到对应状态机与 command；新前端功能须挂入本图或显式扩展本图。
- **投影一致**（X-FORBID-007，G4/G5）：静态审查前端 Store 无与后端可漂移的并行业务状态（如自存
  门禁通过/保存终态/diff 终态）；界面流转由后端事件驱动（状态机投影），核心交互在 G5 跨模块联调
  验证界面与后端态一致。
- **独立裁决投影**（DE-DIFF，G4/G5）：单块、相邻不可分、相邻可独立、不连续和跨文档样本按
  ProposalBatch/group_index 渲染 1/N 张卡；同文档结构化多卡只产生一次前向编辑事务，拒绝一张只回滚
  本卡目标且其余卡仍可裁决；任一卡终态不改变同批其他卡，批量动作保留逐项真实结果。
- **右键菜单**（CTX-MENU-01，G4）：ContextMenu 组件键盘可达（Esc/↑↓/Enter）与视口钳制有自动化
  断言；各目标面菜单项集与 disabled 态由投影 store 计算（无本地业务判断）；文件树迁移不回归既有
  重命名/导出/删除路径。
- UI 视觉/可用性验收 just-in-time 贴各模块 G4（路线图 §9.2），不在本文。

## §9 技术债务与盲区（诚实声明）

- 本文是**交互骨架**（含主干 §4.1~4.4 + 次级 §4.5~4.10），非穷举的细粒度交互稿；各模块 G4
  实现时细化区域内交互（控件级/微状态/动效）并回挂本图。
- 界面布局（分区的具体排布、面板停靠/标签策略）属 UI 设计，取材路线图 §9 原料（binder-vi/
  binder_ui），just-in-time 落地，本文只定区域归属与协作点。
- **center 编辑区/预览采用「单窗多 tab」**（PI-FE-26，2026-06-23 实现期决策落定）：center 顶部统一
  标签栏承载**文档（ED）+ 预览（PRV）同列共存**，多个预览（office/媒体/图片）可同时开为多标签；
  标签为**视图层导航态**（tabsStore，X-FORBID-007），不另立后端业务态——文档内容/脏态仍归 edStore。
  多文档各自保留未保存编辑（按路径会话）为后续增强。**跨窗口（多窗）并存**仍延后。
- 移动端/响应式不在 v1（桌面 macOS）。

## §10 后续动作

1. 落地后随 generate 注册 X-FORBID-007、REQ-SYS-006 的 REQ_MAP 进 ADUS。
2. 各模块 G4 实现前端时按本图施工，区域内细粒度交互回挂本文（扩展 §4/§5）。
3. UI 视觉规范贴模块推进（路线图 §9.2）；与 binder-vi/binder_ui 原料对齐时按 §9.3 架构对齐改写。

<!-- RULE
rule_id: BR-SYS-DATA-013
主链路: SYS-UI-BRIDGE
域: DATA
-->
应用内反馈（toast / spotlight / feedback 快照）必须由单一反馈状态源统一管理：同一类反馈同时只允许一个活跃实例，新实例替换旧实例而不是叠加；订阅方必须收到当前快照；反馈 dismissed 后必须从状态源移除且不得复现；反馈内容不得包含凭据明文或未脱敏路径。

<!-- RULE
rule_id: BR-SYS-DATA-014
主链路: SYS-UI-BRIDGE
域: DATA
-->
界面偏好（主题等纯本地显示状态）按设备/工作区维度持久化，不进入文档内容、不产生脏态、不上行云端；读取损坏数据必须回退默认值；写入必须幂等；偏好变化只影响显示，不得改变编辑模型。

<!-- RULE
rule_id: BR-SYS-STATE-010
主链路: SYS-UI-BRIDGE
域: STATE
-->
自动化操作（Agent 代操作、批量导出等）进行期间必须持有用户交互锁：持锁期间用户输入被明确告知而非静默丢弃；锁必须成对释放，异常路径也必须释放；外部交互（真实用户操作）可提前解锁但必须通知持有方；测试专用重置入口不得进入生产路径。

<!-- RULE
rule_id: BR-SYS-DATA-016
主链路: SYS-UI-BRIDGE
域: DATA
-->
设置页视图只做展示与意图转发，不持有业务真值：读操作经对应模块 service/store，写操作必须以显式意图提交并等待结果，不在视图内缓存会与真值分叉的状态；视图不得直接读写文件系统或数据库；批量设置项必须逐项可撤销/可重置。

<!-- RULE
rule_id: BR-SYS-STATE-011
主链路: SYS-UI-BRIDGE
域: STATE
-->
模态容器必须使用统一焦点陷阱：打开时记录原焦点并在关闭时恢复；Tab/Shift+Tab 只在容器内循环；Esc 仅关闭最上层模态；嵌套模态各自持有独立陷阱；隐藏或禁用元素不得成为焦点目标。

<!-- RULE
rule_id: BR-SYS-DATA-017
主链路: SYS-UI-BRIDGE
域: DATA
-->
应用壳（主窗口、悬浮窗）只负责装配与路由：不得在壳内保存业务状态；标签条/工作区菜单只投影当前 workspace 与标签真值，操作经 WS/SYS 命令进入；重认证事件只能触发会话态刷新，不得在壳内直接改写文档或存储。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-12 | v1.0 | 初版（视图层 SSOT，补 Q3 暴露的前端交互收口空白）：应用外壳两阶段（欢迎页/主工作台，投影 workspace 活动态）；主工作台界面分区→归属模块映射（含欢迎页/侧边栏/编辑/对话/diff/时间轴/预览/构建/资产/@mention/账户栏）；四条核心交互流程总图（启动欢迎页 / 写作保存含冲突 / 对话→diff→裁决→落盘 / docx 开编预览存，mermaid）；跨模块界面协作点 5 项；核心约束 X-FORBID-007（前端状态投影、不另立权威）；REQ_MAP（REQ-SYS-006，新增于 A-SYS-M-D-01）；债务（细粒度交互/布局/多窗形态贴 G4 与 §9 原料） |
| 2026-06-12 | v1.1 | 补次级交互流程（人类指示）：§4bis 新增 6 条——内联辅助/自动补全（4.5，旁路非 diff）、@mention 引用注入（4.6，只读参考）、时间轴回溯还原（4.7）、Chat↔Build 接管与多文件构建（4.8）、本地资产管理（4.9，workspace 隔离）、账号/订阅/门户（4.10，门户在浏览器）；§5 协作点表补 3 项（Chat↔Build 接管/资产注入/外部变更冲突）；§9 债务更新（骨架含主干+次级，控件级细化贴 G4）；无新增注册项，ADUS 计数不变 |
| 2026-07-08 | v1.2 | 修正对话→diff 主流程：当前编辑器命中的块级 diff 先应用为 ED 草稿并置脏态，accept 仅确认，reject 回滚，save 成功后复位 GreenReview；后台/整篇 diff 可保留旧 apply 路径 |
| 2026-07-04 | v1.2 | 术语沿革回写（人类三轮裁决）：§3 对话区更名「代理编辑面板」（AgentEdit，编辑/构建双模式）；4.5 分界句改用 AI 编辑三层正式名（辅助续写/局部修改/代理编辑，「对话编辑」退役）；4.8 更名「构建移交/回落」并按新判据重绘（对话阶段→蓝图→显式触发即确认/提议经确认→原窗口呈现→执行期禁对话→回落编辑） |
| 2026-07-09 | v1.3 | 修正 DiffCard 视图归属：每轮 DiffCard 渲染到对应 assistant 消息后，legacy 未归属卡进入 fallback 区；批量裁决条保留输入框上方全局操作定位 |
| 2026-07-08 | v1.3 | §4.6 从 @mention 单一路径扩为输入引用注入流程：覆盖 @mention、拖拽、粘贴；引入 ReferencePayload→ReferenceToken→AG references→发送后保留令牌的前端状态表现；补草稿 chip/tray 超过 5 条折叠与长文本阈值行为 |
| 2026-07-09 | v1.4 | 同步 TERM-DOC-003 b-docx/BDocx：§3 编辑区承载改为 md / b-docx / .html；§4.4 改为原生 docx 只读预览、创建 b-docx 后进入编辑链，并标明 b-docx 来源 |
| 2026-07-09 | v1.5 | 补充 BDocx 前端投影约定：文件树必须消费 `ws.list_docs.is_bdocx` 区分 b-docx 编辑链与原生 docx 预览链，禁止仅用扩展名或文件名推断普通 `.docx` 是否可编辑 |
| 2026-07-09 | v1.6 | 修正 AgentEdit 前端主链：对话修改经 `AgentEditableSnapshot → DiffProjection → DiffCard/ED 草稿`，前端禁止预测 before/after；既有 BDocx 未进当前编辑器 HTML 草稿时不得后台 raw apply |
| 2026-07-16 | v1.7 | 细化 §4.5 AG-ASSIST 交互：快捷键手动触发、防抖/latest-wins、辅助续写 3 候选、局部修改光标插入与 refine 上轮基底，采纳仍经 ed.apply_edit 进入写作流 |
| 2026-07-16 | v1.8 | 同步窗口壳 overlay 改造：§3 增加窗口标题栏与模块栏职责，标题栏只显示当前标题并作为拖拽区；workspace 切换/打开/关闭入口从标题栏路径迁移到模块栏顶部 Binder Logo；§4.1 更新欢迎页/工作台切换流程 |
| 2026-07-16 | v1.9 | 补充 §4.5 AG-ASSIST 前端触发与定位约束：编辑器宿主内 capture 快捷键兜底、读取当前 ED 上下文，候选 overlay 按编辑纸张可视区钳制 |
| 2026-07-16 | v1.10 | 修正 §4.5 局部修改弹窗激活态快捷键语义：再次触发 `Cmd/Ctrl+K` 为放弃并关闭，不重开目标、不发起新请求 |
| 2026-07-16 | v1.11 | 同步文件树只读预览视觉：只读预览文件不再作为灰禁用状态呈现，改为正常可点击文件行叠加轻量 `VIEW` 模式标记，open/dirty/pending 等会话状态仍保持互斥投影 |
| 2026-07-16 | v1.12 | 续修 §4.5 AG-ASSIST：补触发锚前后文指纹、严格 3 候选、终态回写 `ag.finish_assist`、overlay 键盘焦点与输入法保护 |
| 2026-07-16 | v1.13 | 修正 §4.5 AG-ASSIST 浮层定位：逻辑锚点用于写入，视觉锚点用于放置；辅助续写贴近光标、局部修改贴近选区/光标并支持上下翻转，避免边缘钳制脱离插入点 |
| 2026-07-16 | v1.14 | 修正 §4.5 右侧遮挡边界：AG-ASSIST 浮层放置必须叠加 center/editor-host 可见右边界，靠右时 end 对齐，避免被代理编辑面板遮挡或裁切 |
| 2026-07-16 | v1.15 | 补充 §4.5 AG-ASSIST 交互锚生命周期：点击浮层外、光标移动或选区变化即关闭辅助浮层并丢弃候选，用户放弃回写 dismiss，结构锚丢失回写 anchor_lost |
| 2026-07-16 | v1.16 | 补充 §4.5 AG-ASSIST 缩放定位：浮层尺寸不随正文缩放；边界改用 editor-paper/editor-host 可视区；滚动、缩放、窗口 resize 后重算位置 |
| 2026-07-16 | v1.17 | 修正 §4.5 AG-ASSIST 稳定定位：撤销运行时 DOM 测量反向驱动状态，改为静态尺寸模型，避免预估高度过大与测量链导致浮层消失 |
| 2026-07-16 | v1.18 | 修正 §4.5 AG-ASSIST 辅助续写失败态：候选不足 3 条时保留空态，不展示半候选、不允许采纳，避免浮层瞬间关闭 |
| 2026-07-17 | v1.19 | 收敛 §4.5 AG-ASSIST 空态诊断：普通 UI 保持轻量空态，但 service/store/overlay 必须保留内部 failure_reason |
| 2026-07-18 | v1.20 | 修正 §4.3 AgentEdit 主链：发起回合必须携 open_doc_snapshots；DiffProjection 按 current_editor/open_session/background 三路径分流，已打开非激活文档自动应用 LogicalState 并禁用 DiffCard 裁决，未打开文档才允许后台落盘 |
| 2026-07-21 | v1.21 | 审计修正：原生 docx 预览总图统一为 `prv.preview` 消费 DOC 内部转换能力；删除不存在的 `doc.render_preview`，并将“全保真”收敛为 LO 语料实测的只读预览目标。 |
| 2026-07-25 | v1.22 | 补齐启动恢复投影收敛：workspace 恢复与状态机监听单飞；路径 latest-wins 防止迟到文档结果重新激活编辑器或回填当前布局。 |
| 2026-07-26 | v1.23 | BDocx 打开流程增加当前 loadSeq 的首轮分页 settled 门禁；转换结果到达后保持加载遮罩，避免揭示 setContent 与分页收敛的中间回填帧。 |
| 2026-08-06 | v1.24 | 新增 §4.11 右键上下文菜单（统一 ContextMenu，CTX-MENU-01）：右键收敛为 SYS 纯展示组件（不持业务状态、X-FORBID-007），覆盖文件树文件/目录、编辑器选区/光标（剪切/复制/粘贴 + 局部修改/辅助续写）、DiffCard、表格/图片、标签栏；预览面板不提供；§8 补右键菜单验收条目；无新增 TERM/RULE 标注块 |
| 2026-08-07 | v1.25 | AG-MSG-RENDER-01：TERM-DE-003 DiffCard 归属语义由"对应 assistant 消息后方"细化为"按回合内事件时序内嵌于 assistant 消息流"（消息片段 TERM-AG-011 / BR-AG-UI-001） |
| 2026-09-03 | v1.26 | AG-ADAPTIVE-RUNTIME-DESIGN-01：前端对话主链接入 ProposalBatch 多卡投影；按可独立裁决连续块组逐卡呈现与裁决；同文档结构化多卡收齐后一次 ED 前向事务、逐卡局部反向；修正 open_session 预览后禁用裁决的旧表述。 |
| 2026-09-03 | v1.27 | AG-ADAPTIVE-RUNTIME-DESIGN-01：移除 Agent 1.0 前端骨架中的编辑/构建双模式和 active CBT 接管流程；SM-CBT-01 仅保留为 P2 路线资产；关闭自动记忆/知识/模板和工作流委托投影，仅保留用户显式项目记忆引用，并同步状态机总数口径。 |
| 2026-11-06 | v1.28 | DOC-PRV-LO-REMOVAL-01：§4.4 原生 docx 预览流程图及说明同步更新——切除 LibreOffice，原生 docx 采用 PRV 原生 DocxPreview 零 LO 只读呈现。 |
| 2026-11-07 | v1.29 | DOCX-NATIVE-ENGINE-01：重构 §4.4 流程图，抹除 Pandoc 转换框与 BDocx 降级副本分支；确立纯 Rust native_docx 原生打开编辑、外科手术修补保存与流式分页预览统一链路。 |
| 2026-11-09 | v1.30 | DOCX-NATIVE-ALIGNMENT-01（人类裁决 1a/Q7）：同步 §3 预览面板/编辑区职责（原生 `.docx`/`.pptx`/Excel 零 LO/Pandoc）与 §4.4 流程图，恢复「原生 `.docx` 只读预览 + `doc.create_draft(overwrite=false)` 即时创建/打开编辑草稿」与「`BDocx` 直接原生 OOXML 编辑」清晰双轨。 |
| 2026-11-10 | v1.31 | DOCX-NATIVE-ALIGNMENT-01（Turn 10 A1/A2 收口）：§3 编辑区标明 `md / .txt / BDocx / .html`；§4.2 明确全工作台采用内联 React 确认条/受控表单替代原生 `window.alert/confirm/prompt`；§4.4 登记 SQLite `ed_session_snapshots.page_setup_json`（`Migration 21`）会话持久化与 `DocxPreview` 离线 MIT KaTeX OMML 渲染。 |
| 2026-11-20 | v1.32 | UI-SIDEPANEL-OUTLINE-01：大纲从模块栏移入侧边栏，作为工作区旁的「工作区 / 大纲」视图页签；模块栏收敛为 WS/ME/KN/TM/TL（I·A~I·E）；大纲 store 与 blockId 跳转逻辑不变；无新增 TERM/RULE。 |
| 2026-11-20 | v1.33 | UI-RAIL-UTILITY-01：时间轴从模块栏模块组移到底部工具区，外显样式对齐设置按钮；模块栏收敛为 WS/ME/KN/TM；时间轴面板与命令逻辑不变。 |
| 2026-11-20 | v1.34 | UI-EMPTY-EDITOR-FRAME-01：没有打开文档时编辑区保留顶部标签条（承载窗口拖拽）与底部状态栏（显示“未打开文档”），与聊天/侧栏顶部对齐；不显示假文档数据。 |
| 2026-11-20 | v1.35 | UI-TITLEBAR-EMPTY-01：按当前产品决策同步标题栏/路径口径——Workbench 标题栏刻意留空，只承担窗口拖拽，不常驻显示当前标签名、workspace 名或路径；当前项目上下文由文件树/标签内容承担，workspace 操作统一从模块栏 Logo 菜单进入；编辑器底部状态栏不展示 workspace 路径，工作台无全局底部状态栏。 |
| 2026-11-20 | v1.36 | ED-SAVE-ALL-01：§4.2 登记 Workbench 级 ⌘S 保存全部；活动文档走既有保存链，后台文档按 editFormat 保存且不切换标签；工具栏/状态栏保持 active-only。 |
| 2026-11-20 | v1.37 | MODEL-CONFIG-DOC-SYNC-01：按当前实现同步模型配置口径——BYOK 管理在桌面模型配置（上送/截断脱敏 preview/删除），不在账户门户；门户仅购买/账单/设备会话/注销；已配置模型 key 按宽度截断；弹窗无 Esc/焦点陷阱登记为 P1 UI 债务。 |
| 2026-11-23 | v1.38 | UI-SIDE-ONLY-01：默认窗口宽 1200→1440（启动按屏幕宽度钳制，增量归编辑区）；无 tab 时编辑区默认隐藏，打开/激活文档自动显示；编辑器与 Agent 同时隐藏时侧栏占满（side-only），标题栏全宽、切换按钮保留。 |
| 2026-11-24 | v1.39 | GREEN-REVIEW-LIFECYCLE-01：对话→diff 流程把 GreenReview 复位从保存节点移到接受/拒绝/失效节点；保存只清脏态并标记落盘。 |
| 2026-11-27 | v1.40 | AGENT-VISUAL-WORKBENCH G2：注册术语 `TERM-SYS-003 (UiAgentBridge)` / `TERM-SYS-004 (UiCommandRegistry)`，新增 §5.1 命令总线/局部视觉捕获/交互锁规范、`BR-SYS-VERIFY-002`、跨模块硬约束 `X-FORBID-012` 与 `REQ-SYS-013`/`REQ-CORE-022` 映射。 |
| 2026-11-28 | v1.41 | AGENT-ACTION-ENGINE-V2 G2：§5.1 明确 `UiCommandRegistry` 经 `sys_sync_ui_action_availability` 收敛入 `ActionRegistry`（`FrontendUi` 运行时），`X-FORBID-012` 收敛为 `ActionPolicyEngine` + `X-FORBID-013` 在前端的特化规则。 |
| 2026-11-30 | v1.42 | UI-RIBBON-UNIFY-01：同步 §3 侧边栏三页签统一为「项目 / 缩览 / 大纲」且按当前激活宿主严格隔离；新增 §3.1 统一 UI 规范与 DesignToken 约束（`--rb-*` 窄方案几何、`--z-*` 全局层叠阶梯、顶栏三段裁剪滚动、全格式功能区默认隐藏/取消固定直接收起/隐藏态零红线契约）；无新增 TERM/RULE。 |
| 2026-12-05 | v1.43 | FORMAT-CATALOG-01（批次 0）：新增 §5.2 与 `BR-SYS-DATA-012`——文件格式能力收敛为 `src/types/fileFormats.ts` 唯一声明式真源，宿主路由以会话 `editFormat` 为优先、`Editor` 只装载 `rich_doc` 会话；登记新格式准入四问与 `X-SHARED-003`（单一真源 + 预览渲染器不得自建分页/浮动/字体度量）。 |
| 2026-12-05 | v1.44 | PLAIN-TEXT-HOST-01（批次 1）：`plain_text` 宿主落地（CodeMirror 6，`PlainTextEditor`），Workbench 正式分支挂载；`.txt` 与代码/配置文本改由该宿主承载，Editor 装载守卫覆盖全部非 rich_doc 宿主。 |
| 2026-12-09 | v1.45 | 新增 BR-SYS-DATA-013（UI 反馈状态契约）、BR-SYS-DATA-014（界面偏好持久化契约）、BR-SYS-STATE-010（用户交互锁契约）（人类全批授权，GOV-RULE-PROPOSAL-04）。 |
| 2026-12-09 | v1.46 | 新增 BR-SYS-DATA-016（设置页视图契约）、BR-SYS-STATE-011（焦点陷阱契约）、BR-SYS-DATA-017（应用壳与窗口宿主契约）（人类全批授权，GOV-RULE-PROPOSAL-05）。 |
