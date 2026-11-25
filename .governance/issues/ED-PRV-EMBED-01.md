# ED-PRV-EMBED-01 · 文档嵌入块

文档状态：A  
阶段：DESIGN / VALIDATION  
首批授权：用户回复「确认」，对应 ED/PRV 设计、临时验证与独立 Issue Trace。后续实现文件仍为候选。

## 1. 用户可见症状

完整 HTML 进入 TipTap 后仅按富文本模式显示，网页动画和控件无法原位运行。目标是在 Markdown 正文中保留一个可交互且可独立移动的组件引用。

## 2. 入口点

现状入口为文件树打开后由 `edService.openDocument` 装载。计划增加 Editor 工具栏「插入组件」，按 Markdown 富文本模式启用。预览由节点视图挂载，PRV 负责读取和呈现。

## 3. 相关规则

ED 已有 BR-ED-DATA-005、BR-ED-DATA-006、BR-ED-VERIFY-001。PRV 现有 BR-PRV-DATA-001、BR-PRV-DATA-002，资源读取继承 X-FORBID-004。独立交互预览的权限、会话和资源约束尚待形成正式规则（RULE_MISSING）。现行媒体规则不直接覆盖它。

## 4. 相关链路

打开和编辑经 WS-FS → ED-EDIT，保存经 ED-EDIT → WS-SAVE。块内呈现由 ED-EDIT → PRV-VIEW 发起。AG/DE 的正文提案与恢复另需验证。

## 5. 生产者块

`BR-ED-DATA-006-DATA-ED-ED-EDIT-014` 位于 `src/components/ed/markdown/markdownCodec.ts`，产生 Markdown LogicalState 或受保护源码。拟新增组件预览会话生产者。现有 `route_media_src` 提供单文件媒体授权。

## 6. 消费者块

`BR-ED-VERIFY-001-GUARD-ED-ED-EDIT-015`、`BR-ED-DATA-005-GUARD-ED-ED-EDIT-015` 位于 `src/components/ed/markdown/markdownCodec.ts`，消费 LogicalState 并生成可写盘 Markdown 候选。Editor、PRV 和写盘服务的完整标注路径在实现范围收口时复核。

## 7. 路径上的空规则块

已核对上述 Codec 块，均有规则引用。完整 UI、IPC 和 AG/DE 路径的未分类块清查仍待完成。

## 8. boundary 假设

Codec 边界明确区分 Markdown DiskState、LogicalState 和源码保护。预览状态不参与保存快照。拟新增会话随文档或工作区关闭释放，其边界待实际宿主验证。

## 9. 运行时假设

现有媒体调用只授权一个文件。组件预览引入多资源访问，需要每次请求校验组件目录、工作区及当前会话。组件脚本能力取决于隔离来源和显式本地授权。

## 10. 疑似不变量破坏

未识别标记可能在源码往返或整文替换中丢失。预览实例身份变化可能让编辑相邻正文重置控件。若沿用主窗口来源或开放目录资源，则无法证明 IPC、工作区及组件目录隔离。打印需稳定静态输出。

## 11. 验证计划

- Codec 覆盖显式标记、普通链接、损坏引用、源码视图、撤销和保存重开。
- PRV 与桌面端覆盖相对资源、会话失效、越界拒绝、脚本授权、焦点、动画及打印降级。
- AG/DE 覆盖整文替换与恢复时保留引用。预期日志序列为文档打开、组件预览会话创建、资源读取或拒绝、会话释放，文档保存沿用现行日志。日志避免记录会话凭据和组件内容。
- 新增规则路径接入 ADUS 后，以实际变更文件运行 test:plan、test:related 和 governance:audit。阶段 0 尚未产生业务代码变更。
- triage 待收口：真实 Tauri IPC 验收、平台差异、Agent 并行改动的合并边界。

## 候选实现范围

- ED：`src/components/ed/markdown/markdownCodec.ts`、`src/components/ed/extensions/index.ts`、新增嵌入节点与节点视图、`Editor.tsx`、`EditorToolbar.tsx` 及相关测试。
- PRV：`src/components/prv/` 内嵌入预览组件、`src/services/prvService.ts`、`src-tauri/src/prv/`、`src-tauri/src/lib.rs`。宿主配置只在技术方案验证后具体列入。
- AG/DE：`edLocate.ts`、`edBlockOps.ts`、相关测试与任何必要的提案入口，待复核进行中的独立工作包。
- 首批以外的业务代码、权限配置、生成索引和其他工作包文件均未纳入本次写入范围。

## Runtime Report

- 通过：Marked 将独立一行中的带保留标题链接识别为正常链接，其路径和标题均保留。
- 通过：实际 Binder Markdown Codec 在 JSDOM 中解析候选标记为普通链接，序列化保留保留标题，重开后 JSON 深度相等。Vite 在启动辅助 WebSocket 时报告沙箱 EPERM，模块加载和断言继续成功。
- 已有基线：edRuntime.test.ts 41 项通过。
- unresolved_items：正式原子节点的往返、桌面 Tauri 预览来源和 IPC 隔离、脚本能力及权限释放均未验证。尚无接入组件预览的 Binder 入口。当前完成的是格式候选探针及设计稿。

### macOS WebView 探针

已在 macOS 的原生 WKWebView 执行临时样本。宿主页加载带 `sandbox="allow-scripts"` 的 iframe，入口通过 WKURLSchemeHandler 提供。探针确认 iframe 加载了同目录 CSS 和 JavaScript，脚本收到滑块输入事件，组件应用了预期样式，并且父文档 DOM 访问被拒绝。受执行沙箱限制的首次运行无资源请求并超时。经批准在图形会话运行后断言全部通过。

未验证：Binder 的 Tauri IPC、实际组件目录授权、授权释放、CSP 集成及其他平台。WKWebView 探针未加载 Binder 命令桥，结果不能作为 IPC 验收证据。本次没有更改三处宿主文件。

### Binder Tauri 可见验证窗口

基于当前 Binder 宿主源码、Tauri 2.11.3 和默认窗口能力，在临时副本编译了 macOS 验证版。验证版使用独立应用标识、内存数据库、固定三份组件资源及专用协议。主窗口通过实际 `dispatch` 收到 `ws.active_workspace` 的响应信封。启用交互后，组件加载同目录 CSS 和 JS，无法读取父文档 DOM，且组件窗口中未出现 Tauri JavaScript 桥。通过桌面 UI 将速度从 1× 调到 1.2×，随后修改上方正文，滑块值仍为 1.2×。

本次验证覆盖固定样本和组件公开桥的可见性。工作区目录授权、会话释放、完整 IPC 拒绝策略和 Markdown 编辑器集成仍待验证。临时验证版不作为生产实现提交。

### 用户验收

2026-11-17，用户回复「已验证，正常」。该验收对应 macOS 桌面验证窗口中的小球运动、调速和正文编辑。正式 Markdown 的插入、替换、保存及重开仍需通过系统验收。

## 阶段 1–2 实现范围提案

本批目标是交付一条实际可用的 Markdown 链路。用户从工作区选择 HTML，组件出现在正文原位。默认播放 CSS 动画，经显式授权运行组件脚本。保存并重开后恢复引用，普通 Markdown 链接沿用现行行为。

- ED 持久化与 UI：`src/components/ed/markdown/markdownCodec.ts`、`src/components/ed/extensions/index.ts`、新增 `src/components/ed/extensions/EmbeddedComponent.ts`、`src/components/ed/Editor.tsx`、`src/components/ed/EditorToolbar.tsx`、`src/components/ed/EditorCore.test.tsx`、`src/components/ed/EditorControls.test.tsx`。
- PRV 前端：新增 `src/components/prv/EmbeddedComponentPreview.tsx`、`src/services/prvService.ts`、`src/services/prvRuntime.test.ts`。
- PRV 宿主：`src-tauri/src/prv/mod.rs`、`src-tauri/src/prv/routes.rs`、`src-tauri/src/lib.rs`、`src-tauri/tauri.conf.json`。覆盖资源会话的创建、读取和释放，按工作区和组件目录校验，显式配置预览来源。
- 治理：ED 和 PRV 各自的需求与技术设计文档、两份设计验证稿、本 Issue Trace、`.governance/active_scope.json` 的本任务条目，以及生成的 ADUS。刷新索引前先核查并保留其他任务的并行变更。
- 当前修改中的 AG/DE 文件留待计划的阶段 3。接入前先验证现有普通编辑、源码视图及保存路径的嵌入引用保留行为。

实现退出条件为插入、交互、正文编辑、保存并重开全链运行，自动化覆盖引用往返、普通链接兼容、越界拒绝和授权释放，桌面验收覆盖 iframe 交互及运行边界。用户已回复「确认实现范围」。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src/components/ed/markdown/markdownCodec.ts
  - src/components/ed/extensions/index.ts
  - src/components/ed/extensions/EmbeddedComponent.ts
  - src/components/ed/Editor.tsx
  - src/components/ed/EditorToolbar.tsx
  - src/components/ed/EditorCore.test.tsx
  - src/components/ed/EditorControls.test.tsx
  - src/components/prv/EmbeddedComponentPreview.tsx
  - src/services/prvService.ts
  - src/services/prvRuntime.test.ts
  - src-tauri/src/prv/mod.rs
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/lib.rs
  - src-tauri/tauri.conf.json
  - .governance/active_scope.json
  - .governance/issues/ED-PRV-EMBED-01.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md
  - docs/01_modules/ED/markdown/R-ED-X-R-08_文档嵌入块设计验证.md
  - docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md
  - docs/01_modules/PRV/A-PRV-M-D-01_预览输出功能需求描述.md
  - docs/01_modules/PRV/A-PRV-X-R-01_组件预览设计验证.md
  - docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - src/services/edBlockOps.ts
  - src/services/edLocate.ts
confirmation: YES
scope_reason: 人类确认阶段 1–2 的 Markdown 原位嵌入范围。
```

## Expected Behavior

Markdown 文档从「插入」选择工作区 HTML，生成能保存重开的嵌入块。预览加载目录内的相对资源，脚本须由用户单独启用。预览关闭或工作区切换后，旧授权失效。

## Validation Commands

按本任务实际变更路径运行 `npm run test:plan -- --files …`、`npm run test:related -- --files …` 和 `npm run governance:audit`。本地构建后用独立工作区验证实际 Tauri 编辑器链路。

## 阶段 1–2 实际验证

- Markdown Codec 将显式标记提升为原子节点，普通链接保持现有语义。节点经 HTML LogicalState、Markdown 序列化和再次打开保持标题和相对引用。
- macOS 实际 Binder 界面使用临时工作区。通过「插入 → 插入 HTML 组件」插入中文文件名的组件。默认出现 CSS 预览，启用脚本后出现「脚本已运行」。调速至 1.5×，修改邻近正文后仍为 1.5×。保存写盘保留了编辑内容和 `binder:embed:v1` 标记。关闭重开后 HTML 组件恢复，脚本重新等待启用。源码视图往返也恢复了组件。桌面端选中后删除、撤销均正常。
- Rust 组件测试 2 项通过，覆盖允许目录内的 CSS、脚本授权、其他 HTML 拒绝、目录和符号链接越界、关闭及工作区清理。TypeScript 检查、前端构建及治理审计通过。
- 按实际变更文件运行影响选择及回归。低并发重复执行前端全量后，794 项通过，唯一失败为共享治理测试中 ED 数量断言仍为 320。新增两项 ED 测试后，实际为 322。共享测试文件的写入授权待确认。
- Rust 全量首次在受限环境运行时，需绑定本机回环地址的 30 项既有测试受权限阻断。允许本机回环后，Rust 全量复跑通过（585 项单元测试、5 项 core_chain、4 项 sm_broadcast）。
- unresolved_items：共享测试数量基线、桌面端上移／下移控件、替换与系统打印专项验收、其他平台、Agent／Diff 整文修改保护和静态导出。现有工作区有其他任务并行变更，最终治理状态以本工作包证据为准。
