# Binder HTML 核心引擎基座与代理编辑交付蓝图（先放再收版）

版本 0.1 · 2026-12-02 · 基座架构与边界基线（G1/G2 立项输入） · 策略原则：**单文件真值、定宽纵向画布、外部零信任安全、页面结构先放再收**。  
参考对照：本地 `src/docxUde/`、`src-tauri/src/ag/docx_ude_tools.rs`、`src-tauri/src/prv/routes.rs`（`BR-PRV-DATA-003/004`），以及 L4 参考仓库 `genoffice/apps/html`、`html-refs/{onlook,grapesjs,reveal.js,observable-framework}`。

---

## 1. 核心定位与基座四原则

Binder 默认新建文档仍为 `.docx`；独立 `.html` 定位为**单文件自包含的全能办公新载体**（兼具富文本排版、高级样式、表格计算、动态演示与脚本自检，原生支持人类可视化编辑与 AI 代理协同）。

基座建设阶段严格执行**「先放再收」**——不在底层预设死板的页面结构模板或狭隘排版限制，只把控四条物理与安全硬边界：

| 原则 | 硬边界定义（宿主强制把控） | 先放开的部分（不设前置枷锁） |
|---|---|---|
| **P1 单一文件真值** | 磁盘持久化永远是**单一、合法、自包含的标准 `.html` 文件**；内存层自动对大体积内联资产（Base64 图片、大型 JSON 数据集、内联库）做句柄折叠（Vault Projection），写盘无损还原 | 不限制页面内部的 HTML5 语义标签组合、CSS 布局方式（Flow / Flex / Grid / 多栏 / 卡片）与内嵌 SVG/Canvas |
| **P2 定宽纵向画布** | 编辑器舞台采用**宽度明确可控、高度纵向自然生长**的有界画布（内置标准文档 `840px` / 宽幅看板 `1120px` / 演示宽屏 `1280px` / 视口自适应档位，支持等比缩放）；页面运行在定宽沙盒视口内，`100vw` 或 `fixed` 天然收束于画布框内，严禁逃逸污染宿主 UI | 不强行拆碎页面结构；不强迫用户二选一“纯文本流或纯自由画布”，整页在统一定宽视口中原汁原味渲染与点选编辑 |
| **P3 外部零信任安全** | 严格区分**工作区受控产物**与**外部未知 `.html`**：外部文件默认以**静态零脚本安全态（`sandbox=""`）**打开；即便用户显式授权沙盒运行脚本，也强制置于无同源权限（opaque origin）、零外网连接（`connect-src 'none'`）、零远程外链脚本、零本地文件系统访问的 `binder-preview://` 隔离沙盒中 | 受控沙盒内完全放开纯前端计算、状态联动、SVG/Canvas 绘制、CSS/WAAPI 动画与自检断言执行 |
| **P4 可寻址、受控 Diff 与定格打印** | 所有结构节点经 `parse5` `ParseMap` 建立稳定跨改版 `sid`；手工与 AI 共用原子算子词表（`HtmlUdeOp`）；AI 修改强制经 `LogicalState` 受控预览 + `Diff Edit` 接受/拒绝；打印/导出 PDF 强制冻结当前 DOM 状态与动画帧按定宽输出 | 不强制页面必须包含特定私有组件标签才能编辑；任意标准 HTML 元素均可点选、内联改字、改样式、调序或交由 Agent 局部改写 |

---

## 2. 外部 `.html` 零信任安全分级规范（硬门禁）

针对外部拷入、下载或非 Binder 创建的野生 `.html/.htm` 文件，建立两级信任隔离模型，杜绝 XSS 逃逸、隐私外带、钓鱼跳转与渲染进程卡死：

### 2.1 信任来源判定（由 `WS` 清单与元数据持久化，不信任文件内容自称）

1. **Trusted（受控工作区产物）**：由 Binder 新建、Agent `create_document` 创建、或用户对当前工作区特定文件（绑定文件 `sha256` 摘要）显式点击「信任并启用交互运行」的 `.html`（登记于 `.binder/html_trust.json`；外部篡改文件导致摘要变化时自动降级回 `Untrusted`）。
2. **Untrusted（外部/未知来源 `.html`，默认态）**：首次进入工作区或文件摘要未登记的所有外部 `.html`。

### 2.2 沙盒隔离与 CSP 硬约束矩阵

| 安全维度 | Untrusted 外部 HTML（默认静态安全态） | Trusted / 用户显式临时开启沙盒运行态 |
|---|---|---|
| **`iframe sandbox` 属性** | 空字符串 `sandbox=""`（**完全禁止脚本执行**、禁同源、禁表单、禁弹窗、禁顶层导航） | `sandbox="allow-scripts"`（**严禁 `allow-same-origin`、严禁 `allow-top-navigation`、严禁 `allow-popups`、严禁 `allow-forms`**） |
| **网络与外链阻断（CSP）** | `default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:`（**100% 阻断任何远程 HTTP/HTTPS/WS 外联与追踪像素**） | 同左基础上仅追加经后端计算的当前文档内联脚本 SHA-256 白名单；**外部 `<script src="http...">`、`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`<a>` 外跳一律由 CSP `connect-src 'none'` 硬拦截** |
| **宿主通信校验（`postMessage`）** | 仅允许只读几何/点选检视探针（由受控预览封装层注入或静态 DOM 净化渲染），忽略页面任何自定义消息 | 类似 `genoffice` 版本令牌机制：仅接受匹配当前 `parseMapVersion` + 白名单消息类型的探针包，丢弃一切伪造载荷，且宿主侧**只将消息当作不可信数据校验后再转译为 `HtmlUdeOp`** |
| **资源与死循环防护** | 单文件读取上限 `16MB`（沿用 `MAX_COMPONENT_FILE_BYTES`）；超限进入只读源码/提示态 | 独立 `iframe` 渲染进程隔离 + 探针心跳超时检测（脚本阻塞超时自动提示并提供一键「停止脚本回退静态态」） |
| **编辑能力可用性** | **静态态照常可编辑！** 用户依然可在定宽画布点选节点改文字、改样式、改源码或让 Agent 修改，无需先冒风险运行外部脚本 | 完整交互编辑 + 热补丁 + 运行态异常/断言探针 |

---

## 3. 单真值核心引擎架构（`HTML-UDE` 基座）

彻底终结当前 `HtmlFileEditor.tsx`「把 HTML 拆成残缺 TipTap 子集 + 只读黑盒孤岛」的割裂做法，收敛为**一套统一核心引擎驱动画布编辑、交互预览、源码分屏、打印定格与 Agent 协同**：

```text
                  ┌──────────────────────────────────────────────┐
                  │     唯一持久化真值：工作区单文件 .html 源码      │
                  └──────────────────────┬───────────────────────┘
                                         │
        ┌────────────────────────────────▼────────────────────────────────┐
        │                 核心基座：Binder HTML-UDE 内核                   │
        │  1. Envelope & Vault：BOM/换行保持 + 单文件 Base64/大JSON 句柄折叠 │
        │  2. ParseMap：parse5 源码偏移树 + 跨改版稳定 sid + 实体/编码双向映射│
        │  3. Style & Data Index：<style> 变量/规则区间 + JSON 数据岛索引   │
        │  4. HtmlUdeOp 编译器：单批次校验、双层乐观锁、原子文本 Patch 生成  │
        │  5. Active / Headless 同构会话：打开标签页与后台未打开文件统一读写 │
        └────────┬───────────────────────┬───────────────────────┬────────┘
                 │                       │                       │
     ┌───────────▼───────────┐ ┌─────────▼─────────┐ ┌───────────▼───────────┐
     │  定宽沙盒画布宿主 (ED) │ │  源码分屏视图 (ED) │ │  原生代理 3 原语 (AG)  │
     │  binder-preview://    │ │  CodeMirror 6     │ │  目标含 .html 时按需挂载│
     │                       │ │                   │ │                       │
     │ • 定宽档位 + 视口缩放  │ │ • 语法高亮与搜索   │ │ • html_op_catalog     │
     │ • Inspect 点选/拖拽/   │ │ • Vault 折叠芯片   │ │ • html_inspect        │
     │   内联富文本/尺寸手柄  │ │ • 画布双向光标同步 │ │   (AST/数据/运行探针)  │
     │ • Hot-Patch 零重载更新 │ │                   │ │ • html_edit           │
     │ • Browse/Present 演播 │ │                   │ │   (暂存→DE 审阅卡片)   │
     │ • Runtime Probe 探针  │ │                   │ │ • 衔接 SM-AG-05 自检   │
     │ • Print 静态定格出口   │ │                   │ │                       │
     └───────────────────────┘ └───────────────────┘ └───────────────────────┘
```

### 3.1 四大基座子系统职责与模块落点

| 模块归属 | 新增/升级组件 | 核心工程职责 |
|---|---|---|
| **`ED`（内核层）** | `src/htmlUde/{parseMap,vault,ops,styleIndex,linter,sessionStore}.ts` | `parse5` 源码位置映射与稳定 `sid` 匹配；Base64/大体积 JSON 内存折叠与展开；`HtmlUdeOp` 原子编译（`str_replace`、`replace_element`、`set_inner_html`、`set_text`、`set_text_node`、`wrap_text`、`insert_html`、`remove`、`move`、`set_attr`、`set_style`、`set_css_token`、`set_css_rule`、`patch_json_island`）；双层乐观锁（`docRevision` + `contentHash`）；活跃与 Headless 会话同构管理 |
| **`ED`（视图层）** | `src/components/ed/{HtmlCanvasStage,HtmlInspectorBar,HtmlCodeEditor}.tsx` | 替换现有限制重重的 `HtmlFileEditor.tsx`：提供定宽纵向画布（`840 / 1120 / 1280 / fluid` 档位 + 缩放）、视图模式切换（`编辑画布 / 交互浏览 / 分屏源码 / 全屏演播`）、选中节点浮动工具条（内联文本/富文本格式、尺寸、调序、局部唤起 AI）与 CodeMirror 6 分屏编辑器 |
| **`PRV + ED`（沙盒与探针）** | `src-tauri/src/prv/routes.rs` + `src/htmlUde/inspectorRuntime.ts` | 扩展 `prv.open_html_preview` 支持 `trustMode: "static" \| "sandboxed"` 与增量更新；预览拷贝注入临时 `data-binder-sid` 与探针脚本（保存时零污染）：支持 DOM/CSS/JSON 热补丁（避免无谓重载丢状态）、采集 `onerror` / `unhandledrejection` / `console.error` / 横向溢出 / 可选校验断言，以及冻结当前帧打印输出 |
| **`AG + DE`（代理与审阅）** | `src-tauri/src/ag/html_ude_tools.rs` + `src/services/edHtmlUdeBridge.ts` | 对标 `docx_ude_tools.rs`，仅当回合目标集合包含 `.html/.htm` 时挂载 `html_op_catalog`（S0）、`html_inspect`（S0，含 `overview / outline / query / read_node / runtime_check`）、`html_edit`（S2，`dryRun / stage` 产出 `ProposalBatch` 进入现有 `DE` 接受/拒绝流，支持画布 Before/After 预览切换 + 源码 Diff），并接入 `SM-AG-05` 视觉与运行态联合自检 |

---

## 4. 分阶段实施工作包（按 G1 → G4 推进路线）

遵循「基座先行、先放再收、每包可独立回归」原则，拆分为 4 个递进工作包（WP）：

| 工作包 | 阶段目标 | 核心交付物 | 验收判据 |
|---|---|---|---|
| **WP-HTML-1：安全定宽画布与 `HTML-UDE` 真值底座** | 跑通单文件无损读写、外部安全隔离、定宽画布与 `ParseMap + Vault` | 1. 外部/内部 HTML 信任分级与 `binder-preview://` 静态/沙盒双模 CSP；<br>2. `src/htmlUde/`（`ParseMap` 稳定 `sid`、Vault 大数据折叠、`HtmlUdeOp` 原子 Patch 编译器、无头/活跃同构会话）；<br>3. 定宽纵向画布宿主 + CodeMirror 6 分屏源码双向定位 | 任意外部复杂 HTML 默认零脚本安全打开不白屏、不外联；带数 MB Base64 图片的单文件打开与源码滚动流畅；所有算子往返不污染未改区间 |
| **WP-HTML-2：画布直编交互与热补丁探针** | 在定宽画布内实现丝滑手工编辑、运行态健康探针与定格打印 | 1. 画布 `inspect` 探针：悬停/点选框、单击/双击内联改字与行内格式、拖拽调序与宽高调整、CSS 变量/样式修改；<br>2. DOM/CSS/JSON 热更新通道（改字改样式不整页刷新）；<br>3. `Runtime Probe`（捕获脚本异常、溢出检测、内嵌断言回执）+ 当前帧静态定格打印 | 含 `<script>`、图表、表格与动画的单文件 HTML 可直接在画布点选改字改样式且不丢失当前交互状态；脚本报错可被探针精确捕获；打印输出定宽不截断 |
| **WP-HTML-3：原生代理编辑 3 原语与 Diff Edit 闭环** | 让 AI 代理对 `.html` 拥有不低于 DOCX 2.0 的结构化观测、编辑与自检能力 | 1. `html_op_catalog` / `html_inspect` / `html_edit` + `SYS-DOC-BRIDGE` 前端桥接；<br>2. 提案接入 `DE`（画布 Before/After 切换 + 变更节点高亮徽章 + 源码 Diff + 接受/拒绝/保存恢复）；<br>3. 接入 `SM-AG-05`：提交提案后自动跑 `runtime_check` 探针与按需视觉自检，拦截脚本报错或计算不一致草稿 | 未打开与已打开的 `.html` 均支持后台/前台结构化 `html_edit`；故意注入脚本语法/断言错误时代理能在回合内收到探针诊断并自愈修复；拒绝提案字节级回滚 |
| **WP-HTML-4：按需收敛的高阶办公增强（先放后收层）** | 在开放基座稳定后，按真实高频场景补齐开箱即用的体验增强 | 1. 高质量可选文档主题包与新建引导骨架（不强制锁定）；<br>2. 复杂长文区/表格/公式的富文本增强输入器无缝协同；<br>3. 章节演播（Present Mode）与单文件离线微组件预设库（按需内联，零外部依赖） | 日常办公长文+测算表+动态图解创建体验顺滑，导出单文件在系统浏览器离线双击完整可用、打印成册 |

---

## 5. 进入正式编码前的门禁衔接清单（G1 → G3）

按 `APC §2 / §5` 与 `ADP.md`，在启动 `WP-HTML-1` 代码修改前依次完成以下轻量闭环动作：

1. **G1 需求增量登记**：
   - `docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md`：更新独立 HTML 编辑需求（定宽画布、画布点选直编、分屏源码与 Vault 折叠）；
   - `docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md`：补充外部 HTML 零信任默认静态安全态与显式沙盒授权需求；
   - `docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md` & `A-DE-M-D-01_DiffEdit功能需求描述.md`：补充 HTML 原生代理检视/编辑与运行态探针自检需求。
2. **G2 技术设计与规则映射**：
   - `A-ED-M-T-01`（演进 `BR-ED-DATA-010` 或新增 `HTML-UDE` 规则）、`A-PRV-M-T-01`（强化 `BR-PRV-DATA-004` 信任分级）、`A-AG-I-P-01` & `A-AG-M-T-01`（定义 `html_op_catalog / html_inspect / html_edit` 协议与 `SM-AG-05` 探针衔接）、`A-SYS-I-P-02`（补齐 `UiBridgeOp` 的 HTML UDE 通道）。
3. **G3 计划与测试治理登记**：
   - 更新 `.governance/test-governance.json`（登记 `src/htmlUde` 模块归属与消费者映射）并出具 `WP-HTML-1` 的 `Issue Trace` 与 `Scope Lock`。
