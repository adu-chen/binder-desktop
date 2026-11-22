# 独立 HTML 正文编辑与交互预览接入范围

状态：A。用户已确认接入范围。用户已验收本地原型并要求接入，以下文件范围用于仓库的 ADP Scope Lock。

## Issue Trace

1. **用户可见症状**。直接打开独立 HTML 走 TipTap 富文本投影，迷宫画面和键盘操作未运行。
2. **入口点**。文件树 `FileTreeNode` 已经把 HTML 交给 `edService.openDocument`。保留这一入口，在 `Editor` 为 HTML 会话提供正文与交互预览视图。
3. **相关规则**。BR-ED-DATA-002、BR-ED-STATE-001、BR-ED-STATE-003、BR-PRV-DATA-003、BR-WS-DATA-001、BR-WS-PERSIST-001 和 X-FORBID-004。独立 HTML 保真写回与正文/交互边界需要新增正式契约。
4. **相关链路**。打开由 WS-FS → ED-EDIT，块内预览由 ED-EDIT → PRV-VIEW，写入由 ED-EDIT → WS-SAVE。
5. **生产者块**。ED 的 BR-ED-DATA-002-RB-ED-ED-EDIT-012 打开会话，PRV 的 BR-PRV-DATA-003-IO-PRV-PRV-VIEW-004 创建受限预览会话，WS 保存入口提供文件基线。
6. **消费者块**。ED 的 BR-ED-STATE-003-EFFECT-ED-ED-EDIT-013 处理保存冲突。PRV 的 BR-PRV-DATA-003-IO-PRV-PRV-VIEW-016 执行会话与资源读取校验。
7. **空规则块**。已核对上述入口标注。新增 HTML 源码定位、预览入口及写回行为随新规则登记，实施前复核关联的 Editor 入口和 triage。
8. **边界假设**。磁盘态为完整 HTML。正文编辑只更新已定位的文本范围，预览实例保存交互状态。保存基线和交互状态独立。
9. **运行时假设**。现有 HTML 标签、保存键和关闭提醒继续由 ED 负责。预览会话按工作区和资源目录授权。脚本在隔离 iframe 中运行，用户可编辑的 DOM 由 Binder 持有。
10. **不变量风险**。任意 HTML 转为富文本会丢失源码结构。运行脚本可能产生动态节点或重新排版。历史脏快照可能是 TipTap 片段，不能直接作为完整 HTML 写回依据。预览关闭和工作区切换后要清理资源权限。
11. **验证计划**。验证局部文本替换、HTML 转义、资源相对路径、冲突保留、无损重开、旧快照和未知结构的失败态。用真实水晶迷宫和简化样本测试键盘焦点及运行中编辑。按实际变更文件运行 test:plan、test:related 和 governance:audit。

## 接入行为

- 文件树直接打开 .html/.htm。正文始终可编辑，游戏在同页的隔离嵌入块里运行。编辑、保存正文时保持同一预览实例。
- 只编辑能从结构明确定位到原文的静态文本。优先使用显式正文标记。对已验收的简单布局，允许在满足结构条件时识别交互区域前后的静态正文。动态计数、Canvas 和按钮属于交互块。
- 对不明确或复杂的文档提供完整页面预览和保真源码编辑。首版不猜测共享脚本或混合 DOM 的可编辑边界。
- 用带源码位置的 HTML 解析器定位文本范围，修改按逆序写入原文。预览控件和运行期 DOM 不进入保存源文件。保存沿用现有基线和冲突处理。
- 默认加载 CSS。用户可显式启用交互块脚本。启用或显式重开时允许创建新预览实例。正文输入和正文保存不重建。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - package.json
  - package-lock.json
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/components/ed/HtmlFileEditor.tsx
  - src/components/ed/htmlSourceCodec.ts
  - src/components/ed/EditorCore.test.tsx
  - src/styles.css
  - src/services/edService.ts
  - src/components/prv/EmbeddedComponentPreview.tsx
  - src/services/prvService.ts
  - src/services/prvRuntime.test.ts
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/lib.rs
  - scripts/test_governance.test.mjs
  - .governance/active_scope.json
  - .governance/issues/ED-HTML-LIVE-01.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md
  - docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md
  - docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md
  - docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - src/services/edLocate.ts
  - src/services/edBlockOps.ts
  - packages/genoffice/**
confirmation: YES
scope_reason: 独立 HTML 正文编辑、隔离预览和局部保真写回。
```

## Expected Behavior

文件树直接打开独立 HTML。正文可随时改字，交互块使用隔离预览会话。编辑及保存不替换正在运行的预览。

## Validation Commands

使用实际变更路径运行 test:plan、test:related、governance:audit，并验证 macOS WKWebView 中的真实迷宫副本。

## Runtime Report

已实现独立 HTML 编辑视图。HTML 原文按文本会话持久化，解析器在可确认的静态文本范围上做局部写回。旧富文本脏快照由编辑器保留，用户须显式重开才能转换到新保存路径。预览通过工作区受限协议接收只在内存中的投影，正文改字和保存不重新创建 iframe。

- 构建与检查。前端生产构建、Rust cargo check、test:plan 与治理审计通过。
- 自动化。新增回归覆盖 Canvas 外正文定位、保留内联样式和脚本、转义、复杂 HTML 全页预览降级和独立预览 IPC 请求。前端定向 33 项通过，确认改字和保存复用同一 iframe。Rust 585 项单元测试、5 项 core_chain、4 项 sm_broadcast 通过。原生编译结束后，完整影响测试中的前端 800 项通过。并行 AG 编译恢复后，以实际 20 个变更路径重跑完整影响验证。前端 800 项、TypeScript、Rust 586 项单元测试与 9 项集成测试、治理审计均通过。
- 系统验收。独立 macOS 验收应用使用原始水晶迷宫的临时副本。桌面验收版直接从文件树打开 HTML。启用脚本后 Canvas 棋盘绘制正常，按钮和方向键可用。两步后改标题并保存，游戏仍保持两步，继续按方向键走到第三步。再修改玩法说明并保存、关闭重开，两处文字均恢复，脚本重新启用。逐字节比较确认只有 h1 与 small 内的两个文本范围改变。原工作区文件未作为写盘测试目标。

终态：READY。桌面系统验收覆盖 macOS WKWebView 的真实迷宫副本。其他平台未执行桌面专项验收。

## 原编辑器接入复核

用户确认原编辑器内的正文排版和原位交互为验收目标。发现独立 HTML 分支提前返回专用输入框，原工具栏和正文选区均缺失。沿用本 Issue Trace 和文件范围，正文、交互节点及源码合并由 ED 负责，PRV 继续提供工作区隔离预览。新增验证覆盖工具栏格式、后置段落、保护组件、切换及保存重开。

### 验证结果

- 当前 HTML 正文使用原 TipTap 实例、EditorContent、功能区及状态栏。动画以原子节点进入同一文档。旧版脏草稿仍提供恢复界面。
- 组件回归实际挂载 Binder Editor，选区加粗、换段、原工具栏保存、重开及阻止整块删除均通过。两次打开预览对应初始加载和显式启用脚本，改字与保存复用同一 iframe。
- macOS 系统验证使用普通开发服务 localhost:1420、隔离的测试数据库和《单摆观察》副本。桌面可见原功能区、可编辑段落与单摆暂停控件。WKWebView 自动化通过原工具栏加粗“我的观察”，在末尾新增段落并保存，预览元素及其会话 URL 保持一致。逐字比对磁盘 head 和整个 figure 均一致。新的验证进程从文件树重开磁盘文件，加粗、段落、工具栏和预览均恢复。
- 最终变更影响计划覆盖本轮十个文件。生产构建、800 项前端、595 项 Rust、TypeScript 和治理审计通过。本轮桌面验证平台为 macOS。复杂页面继续提供整体预览与源码编辑。

## 预览栏与源码入口调整

用户指定移除文件内容上方的程序控件，并采用 Markdown 的工具栏源码入口。复用上文 Issue Trace 与预览授权范围，纳入 EditorToolbar.tsx。原位保留文件提供的交互，脚本开关与重新加载位于「视图」。验证同一工具栏内切换、源码编辑保存、恢复富文本、预览会话隔离及 Markdown 行为。

验收通过。macOS 桌面使用普通开发前端和单摆副本，从文件树打开后确认预览容器内没有程序按钮。通过「视图 → 源码」修改标题、保存并从工具栏返回富文本，标题与动画预览均恢复，磁盘副本已写入新标题。挂载编辑器回归覆盖显式脚本授权和会话重置；8 个变更路径的完整影响测试、TypeScript、生产构建、治理审计通过，前端 800 项、Rust 595 项。

## ED-HTML-AUTORUN-01 独立 HTML 离线自动运行

用户确认离线原型后接入普通编辑入口。沿用上述 ED-EDIT、PRV-VIEW 链路和测试归属。默认运行活动文档的隔离预览，按内容最小授权，停止、恢复、重载归属视图工具栏。正文编辑与快照均须保留原始 HTML。验证首次打开、停止释放、恢复、正文编辑、保存、干净快照重开及静态样本。

普通 macOS 应用包系统验收：在文件树打开《水晶迷宫 2.5D.html》，完整迷宫在零步时可见；点击右下方向键，步数由 0 变为 1。从单摆切回迷宫也在零步时显示地图。《单摆观察》同时显示可编辑段落与文件内暂停控件。首次桌面检查曾出现空白画布，原因未确认。正文编辑、保存、预览实例连续性和工具栏命令另由挂载编辑器回归验证。19 个路径的影响计划及全部所选命令通过：810 项前端、607 项 Rust、TypeScript 和治理审计。桌面验收平台为 macOS。
