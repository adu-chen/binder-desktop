# Binder 独立 HTML 全栈能力摸底与 DOCX L3 对标审计报告

- **审计对象**：Binder 独立单文件 `.html` / `.htm`（`editFormat: "html_file"` → `hostKind: "html_canvas"`）
- **仓库 / 基线**：`/Users/imatstarbucks/binder`，分支 `feat/ag-action-engine-v2`，实际 HEAD **`78c03101`**（`2026-12-07 23:03:59 -0600`，`fix(ed): drop duplicate thin-wrapper @GOV for style patches`）
- **审计方式**：纯只读。代码阅读 + grep + 静态调用链追踪 + 治理注册表/测试清单核对；**未修改仓库任何文件、未运行测试、未启动 Tauri 应用**。文中 `[静态]` = 只读代码推断，`[实测]` = 本轮或上一轮实际执行命令所得（测试类结论沿用 2026-12-07 上一轮在 HEAD 附近基线上的实跑结果）。
- **隔离声明**：未读取/评判任何 `xlsx` / `sheet` / `pptx` / `slide` 业务文件与在飞 Scope；跨模块共享文件（`Workbench.tsx`、`edService.ts`、`deService.ts`、`tool_registry.rs`、`turn_tool_dispatch.rs`）仅只读摸底并标注归属。
- **输出位置**：`/tmp/html-audit/html-fullstack-audit-vs-docx-benchmark.md`（未写入仓库）

---

## 0. 一页纸总览

### 0.1 核实后的基线表

| 维度 | 交接/自述 | 本轮核实 | 结论 |
|---|---|---|---|
| 核心源码规模 | ~5,166 行 | `src/htmlUde/*` 2,400（9 文件）+ `HtmlCanvasEditor.tsx` 959 + `HtmlRibbon.tsx` 651 + `edHtmlUdeBridge.ts` 474 + `html_ude_tools.rs` 682 = **5,166**，另 `prompts/format/html.md` 5 行 | 一致 |
| 算子（op） | “13 类原子 `HtmlUdeOp`” | **类型/目录 15 个**（`types.ts:125-166`、`html_ude_tools.rs:138-155`）、**执行器 13 个**（`ops.ts:199-485` 无 default）、`embed_image`/`embed_html_asset` 在桥接层展开为 `insert_html`（`uiAgentBridge.ts:1035-1119`） | 口径不一致：15 / 13 / 文档 14 三套 |
| 格式提示词 | 作为 Agent 规范 | **5 行 / 1,214 字节**，只覆盖 2 个 embed 算子；DOCX 对照 6 行 / 1,842 字节，含工具链与自检红线。13 个可执行算子文档覆盖率 **0/13**（`html.md:1-5`） | 严重欠载 |
| HTML 自动化测试 | “0 个专文件” | **专文件 0**；HTML 直接相关 **25 例**（`EditorCore.test.tsx` 10、`edRuntime.test.ts` 10、`prvRuntime.test.ts` 2、`systemRuntime.test.ts` 1、`html_ude_tools.rs` 2、`routes.rs` 1），含 Markdown/剪贴板 HTML 共 29 例 | 一致（且比“0 专文件”更严峻：能力面缺口 12 处） |
| 文档/PCG | 4 份设计文档 + PCG | 文档存在但 3 份已过期；**PCG 全树仅 1 条 HTML 变体 `VAR-EDIT-HTML-ROUNDTRIP`**，`htmlUde/html_edit/html_inspect/html_op_catalog/trust/sandbox/vault` 关键词 **0 命中** | 治理登记缺失 |
| 交付状态 | 7 个 WP 完成 | 7/7 `status=BLOCKED`（范围外 SC-04），7/7 `system_validation=not verified` | 无 READY |

### 0.2 七问实证裁决

| # | 问题 | 裁决 | 关键证据 |
|---|---|---|---|
| 1 | 切标签卸载是否丢未保存编辑/撤销栈/滚动/分屏/JS 状态？ | **部分丢失（确认）**：源码与脏态存活；**撤销栈、视图模式、滚动位、iframe 运行态、IME 态、演播态全丢**。HTML 是唯一没有 Keep-Alive 的重编辑器 | `Workbench.tsx:536-538`（仅活动标签挂载，未做保活包装）vs `:514/:528`（PPTX/Sheet 保活）；`HtmlCanvasEditor.tsx:106,125-126`（组件态）；源真值在模块级 `sessionStore.ts:52`（存活） |
| 2 | 编辑保存往返是否真正无损？是否泄漏内部标记？ | **“未改区间字节保真”成立；“编辑语义无损”不成立**。不泄漏探针/`data-binder-sid`（注入只作用于内存副本且保存前剥离）；但 `set_text` 覆盖整个 inner 区间会**拍平子元素**，IME 回车会误提交，`str_replace` 可改写 `<script>/<style>/base64`，且提交前无结构校验 | `inspectorRuntime.ts:250-290`（只改副本）、`sessionStore.ts:212-217`（剥离+拒绝 Vault 令牌）、`ops.ts:268-280`（inner 整体替换）、`inspectorRuntime.ts:132-136`（无 `isComposing`） |
| 3 | 多卡并存 + 插队人工编辑，拒绝单卡能否精准回滚？无头能否闭环？ | **不能精准回滚；无头链路可跑但有旧基线风险**。HTML 卡恒为 `replace_document`，拒绝=**整篇回滚到 base**；用户后置编辑被静默丢弃；同文件新卡会**supersede 旧卡但保留其正文**；⌘S 会**静默接受**已应用草稿并落盘；无头应用后 **htmlUde 会话不更新**，连续 `html_edit` 基于旧快照 | `deService.ts:1168-1197`、`:1312-1324`、`edService.ts:182-245,829`、`deService.ts:645-733`（无 upsert）、`edHtmlUdeBridge.ts:147-149` |
| 4 | 沙箱在“阻断越权”与“合法交互/相对资源”之间是否存在洞或残缺？ | **安全边界成立，功能残缺明显**。`sandbox=""`→`allow-scripts`（无 same-origin）、CSP `default-src 'none'`、仅 macOS 允许脚本、资源 `<16MB`。缺口：**非 macOS 无交互脚本**；`../` 资源一律拒绝；无 same-origin 导致 localStorage/Cookie/fetch/ESM 不可用；父窗口 `postMessage` **不校验 source/origin** | `routes.rs:805`（`cfg!(target_os="macos")`）、`:861-868`（拒绝 `.`/`..`/隐藏段）、`:926/:943`（CSP）、`HtmlCanvasEditor.tsx:438-468`（无 source 校验） |
| 5 | Ribbon/双视图有多少真实闭环 vs 假接线/缺失？ | **65 个可交互控件：23 落盘闭环 / 42 仅内存或 DOM / 0 空壳 / 12 项 DOCX L3 能力缺失**。最严重不是“假按钮”，而是**能力门槛与落点错位**：静态 HTML 无法授信→无探针→**画布直编不可达**；主题对无 token 文档**只改 DOM 不落盘**；定格打印**快照从不被打印** | `HtmlRibbon.tsx:327-344,476-500`（信任按钮受 `hasScriptTag` 门控）、`HtmlCanvasEditor.tsx:613-632`（主题 fallback）、`:546-594`（打印）、`:553`（快照写入未被消费） |
| 6 | 从零做一份高颜值可交互报告，Agent 真实瓶颈？ | **瓶颈①无真实运行态自检（`runtimeCheck` 只查缺 `</html>`）②视觉工具穿不透 iframe ③算子粒度粗且无表格/图片/版式算子 ④提示词仅 5 行**。`needsSelfHeal` 实际永不触发（除截断），SM-AG-05 自愈形同虚设 | `edHtmlUdeBridge.ts:404-405,471-472`、`inspectorRuntime.ts:392-416`、`vault.ts:54-63`、`layoutAuditProbe.ts:214-218`、`visualCapture.ts:659` |
| 7 | 客观成熟度与 Top5 P0？ | **L1（强 L1 / 弱 L2）**：单文件直编与 AI 提案骨架已成立，但“安全态直编、Diff 裁决、无头一致、真运行态自检、导出/保活”五项未闭环，不具备 L2 生产可用性 | 见 §0.4 与 §5 |

### 0.3 成熟度评分卡（对标 DOCX 2.0 L3）

| 子域 | 等级 | 依据（一句话） |
|---|---|---|
| HTML-UDE 引擎与无损往返 | **L2-** | ParseMap 稳定 sid + 字节级补丁 + Vault 折叠是 L2 级底座；但 `set_text` 拍平子树、envelope 死代码、无结构校验把它拉回 L1+ |
| 画布渲染与安全沙箱 | **L2-** | 零信任分级、CSP、sha256 授信与 `<16MB` 边界完整；但非 macOS 无脚本、静态态不可直编、授信每次保存失效 |
| WYSIWYG / 源码双视图交互 | **L1** | 每击键重建预览、无源码→画布反向定位、格式能力仅 6 个算子、无查找替换/图片/表格/导出/缩放 |
| DE Diff 与无头并发 | **L1+** | 卡片/Diff 回执/拒绝回滚真实；但整篇回滚、静默接受、旧基线、过期卡正文残留 |
| AG 三原语与视觉自检 | **L1** | 三原语与 catalog 成立；`runtimeCheck` 名不副实、视觉审计穿不透 iframe、提示词 5 行 |
| 导出与基础设施 | **L0-** | 画布内零导出；定格打印在生产路径不生效；无 Keep-Alive；无 A4/页面设置 |
| 测试与治理 | **L1** | 25 例覆盖引擎/保存/宿主；0 专文件、0 Rust E2E、0 打印/信任生命周期/Keep-Alive 测试；PCG 未登记；7/7 WP BLOCKED |

> 定级口径：L0 不可用；L1 可用但需绕行且存在数据风险；L2 生产可用、主链路闭环；L3 深度编辑（DOCX 2.0 对标）。

### 0.4 Top 5 必须优先根治的 P0

1. **P0-1 静态安全态“画布直编”名存实亡**：信任入口以 `hasScriptTag` 为门槛（`HtmlRibbon.tsx:327,476`），无 `<script>` 的普通办公 HTML 永远无法授信 → 不注入探针（`HtmlCanvasEditor.tsx:383`）→ 点选/双击/热补丁全部失效，只剩 ≤8 个标签快捷点选。**主用例（静态报告）直接不可用。**
2. **P0-2 拒绝 Diff = 整篇回滚，吞掉用户后置编辑**：`deService.ts:1184-1192` 无条件 `rollbackDocumentDraft(base)`，`activeHasPostDraftEdit` 只用于置脏（`:1317-1319`）；HTML 适配器 `commitSource(base)` 整篇替换（`HtmlCanvasEditor.tsx:333`）。
3. **P0-3 ⌘S 静默接受 AI 草稿 + 过期卡正文仍落盘**：`edService.ts:829` → `acceptAppliedPendingDiffsForSave`（`:182-245`）自动 `de.accept_draft_diff`；`pending_diff` 守卫在生产代码从不置位（无写入点）→ 守卫失效。过期卡正文留在文档、卡变只读，形成“已写入但无法裁决”的状态（`deService.ts:256-261,319-325`）。
4. **P0-4 无头/非活动 HTML 的 htmlUde 会话滞后 → 连续 Agent 编辑基于旧 base**：`deService.applyOpenSessionDiff` 只更新 edStore（`:645-733`，全仓无 `upsertHtmlUdeSession`），`ensureHtmlUdeSessionReady` 命中旧会话即返回（`edHtmlUdeBridge.ts:147-149`）→ 第二次 `html_edit` 的 `beforeSource/nextSource` 来自旧快照，应用后可能**回退上一次已预览的修改**。
5. **P0-5 运行时自检是假的，SM-AG-05 自愈不触发**：`runtimeCheck = buildStaticProbeReport`（`edHtmlUdeBridge.ts:405`），只检测“有 `<html` 缺 `</html>`”（`inspectorRuntime.ts:392-416`、`vault.ts:54-63`），`needsSelfHeal = !ok`（`:471`）。JS 报错、断图、横向溢出都不会触发返工；`lastProbeReport` 需用户手点“运行体检”才产生（`HtmlCanvasEditor.tsx:535-544`，`run_probe` 全仓唯一入口）。

---

## 1. 维度 A：引擎、无损往返、沙箱与文件生命周期

### A1. 源码无损往返

**成立的部分（L2 级）**

- 所有编辑都编译为 `HtmlTextPatch[]` 并对字符串做区间替换，未命中区间逐字节保留：`ops.ts:143-151`、`:196-538`。
- `sid` 跨重建稳定：`data-block-id` 优先，否则按 `tag + path` 桶内最近偏移匹配，`usedSids` 防重复：`parseMap.ts:112-141`、`:200-225`。
- Vault 折叠只影响展示/AI 上下文，保存前强制展开；遇到未解析句柄直接抛错拒写：`vault.ts:120-131`、`sessionStore.ts:212-217`、`ops.ts:522-538`。
- 内部探针只注入内存副本，绝不进真值：`inspectorRuntime.ts:246-290`；保存守卫再剥一次 `data-binder-sid`：`sessionStore.ts:216`。
- 编辑失败整批拒绝（原子），返回原 source 与全部诊断：`ops.ts:488-497`。

**不成立 / 有损的部分**

| 缺陷 | 证据 | 后果 |
|---|---|---|
| `set_text` 替换**整个 inner 区间** | `ops.ts:268-280`（`patches.push({from: inner[0], to: inner[1]})`） | 编辑含 `<strong>/<span>/<br>` 的容器 → 子树被拍平为纯文本 |
| 双击编辑提交 `textContent` | `inspectorRuntime.ts:98-108`（`text: el.textContent`） | 与上条叠加：WYSIWYG 双击即**有损**，且无提示 |
| IME 回车未判 `isComposing` | `inspectorRuntime.ts:132-136` | 中文输入法回车确认候选词 → 提前 `finishEdit(true)`，提交半成品 |
| `focusout`/点击他处隐式提交 | `inspectorRuntime.ts:113,137-139` | 未改任何字符也会写 source + 压一条 undo |
| `str_replace` 可命中 `<script>/<style>/base64` | `ops.ts:206-240`（作用域=整篇或 sid range，无排除） | 违背工具描述“脚本逐字节不变”，可破坏内联资产 |
| 无结构校验 | `ops.ts:499-538`（只查重叠 + Vault 令牌） | 可写入不闭合标签/提前闭合 `</style>`；parse5 `errorCount` 采集了但**无人消费**（`parseMap.ts:151-157`） |
| envelope（BOM/EOL/尾换行）解析但从不应用 | `vault.ts:25-37` 定义，全仓 0 调用 | 死代码；CRLF 文件插入 `\n` 会产生混合换行 |
| `set_css_token` 无 `<head>` 时插到 offset 0 | `ops.ts:436-442` | 新 `<style>` 落在 `<!DOCTYPE>` **之前**，触发 quirks mode |
| 必填字符串缺失会写成字面量 `undefined` | `ops.ts:148`（`+` 拼接）配合 Rust 无 schema（`html_ude_tools.rs:114-118`） | 源码出现 `>undefined<`，且提案正常生成 |
| 未知 op 静默成功 | `ops.ts:199-486` 无 default/穷尽检查；`html_ude_tools.rs:253-259` 只查非空数组 | 空提案、`nextRevision+1`、`status:"staged"` |

### A2. iframe 沙箱与交互保真

**安全侧（成立）**

- 独立 HTML 走自定义协议会话（`binder-preview://`），入口文件与资源都经 Rust 白名单 MIME 与大小限制：`routes.rs:678-730`、`:855-880`、`:373`（`MAX_COMPONENT_FILE_BYTES = 16MB`）。
- `sandbox` 只在 `scriptStatus==="enabled"` 时给 `allow-scripts`，**从不给 `allow-same-origin`**：`HtmlCanvasEditor.tsx:859`；演播 iframe 恒 `sandbox=""`：`:941`。
- CSP：`default-src 'none'; script-src 'none' | 源+sha256 | 源+unsafe-inline`，`connect-src 'none'`、`object-src 'none'`、`worker-src 'none'`：`routes.rs:926-944`。
- 未授信/完整性异常时强制静态（不注入脚本、不服务 `.js`）：`routes.rs:803-812`、`inspectorRuntime.ts:273`。
- 授信以 `(relPath, sha256)` 绑定磁盘字节：`routes.rs:585-604`，篡改即失效（`:668` 附近测试覆盖）。

**功能侧（残缺）**

| 缺陷 | 证据 | 影响 |
|---|---|---|
| 脚本仅在 macOS 启用 | `routes.rs:805`（`(!standalone \|\| cfg!(target_os = "macos"))`） | Windows/Linux 上 `scriptStatus="unsupported"`，交互 HTML 全部退化为静态（UI 有提示 `HtmlCanvasEditor.tsx:849-851`） |
| 资源拒绝 `..` 段 | `routes.rs:861-868`（`matches!(name, "." \| "..") \|\| starts_with('.')`） | `../assets/a.png` 类常见布局直接 404 |
| 无 same-origin 的连锁限制 | `sandbox` 无 `allow-same-origin`（`:859`）+ CSP `connect-src 'none'` | `localStorage`/`document.cookie` 抛 SecurityError；`fetch/XHR` 全禁；`<script type="module">` 走 CORS 且响应**无 ACAO 头**（`routes.rs:955-963`）→ 现代 ESM 图表库不可用 |
| 父窗口不校验消息来源 | `HtmlCanvasEditor.tsx:438-468` 只做 `parseProbeMessage(event.data, previewEpoch)`，无 `event.source === iframe.contentWindow` / origin 判断 | 任一有脚本权限的同页 iframe 可伪造 `commit_text/select/frozen_snapshot`（受 epoch 数字围栏，可枚举）；影响面限于自文档，属 P1 |
| 单文件 16MB 上限 | `routes.rs:373,533-537,690` | 大屏/多图报告被拒，前端只显示错误串（`HtmlCanvasEditor.tsx:843-846`），无降级预案 |
| 授信保存即失效 | 授信按磁盘 sha（`routes.rs:596-601`）；保存后不重登记（`setHtmlTrust` 全仓唯一调用方是按钮 `HtmlCanvasEditor.tsx:521`） | 每次 `⌘S` 后下次重建预览回落 Untrusted，交互与直编静默消失 |

### A3. 标签页生命周期、Keep-Alive、无头会话

**Keep-Alive：无。**

- HTML 宿主只在活动标签渲染且以 path 为 key：`Workbench.tsx:536-538`。
- 对照：PPTX 有 LRU=3 保活（`Workbench.tsx:490-520`）、Sheet 全量保活（`:522-535`）。`editorHostRegistry.ts:33` 虽声明 `html_canvas: keepAliveOnPreview: true`，但该字段**全仓无生产消费者**（仅 `EditorControls.test.tsx:3965` 断言 rich_doc）。

**卸载后的状态归属**

| 状态 | 归属 | 切标签后 |
|---|---|---|
| 源码真值 / 脏态 | `htmlUde` 模块级 Map（`sessionStore.ts:52`）+ `edStore` | **存活**（未保存编辑不丢） |
| 选中节点 / 幅面 / 交互模式 / Vault 折叠 / 信任态 / 体检报告 | `HtmlUdeSession`（`sessionStore.ts:134-151`） | **存活**（全局单例） |
| 撤销/重做栈 | 组件 `useRef`（`HtmlCanvasEditor.tsx:125-126`） | **丢** |
| 视图模式 canvas/split/source | 组件 `useState`（`:106`） | **丢**（回画布） |
| iframe 运行态（JS 变量/定时器/动画/表单/滚动） | iframe 实例 | **丢**（会话关闭+重建） |
| 画布滚动位置、iframe 高度、演播态、保存提示 | 组件态（`:109-121`） | **丢** |

补充：`splitSourceOpen` 字段（`sessionStore.ts:46`）全仓无读写，是死字段。

**无头会话**

- 能力存在且不依赖 iframe：`ensureHtmlUdeSessionReady` → `ensureHeadlessSession` → `readDoc` → `loadHeadlessDoc` → `upsertHtmlUdeSession`（`edService.ts:1491-1598`，`:1581`）。
- `html_inspect`/`html_edit` 均只读前端内存态，不碰 `contentWindow`（`edHtmlUdeBridge.ts:147-163,360-474`）。
- UI 桥超时 **5,000ms**（`ui_bridge.rs:29`，上限 15,000），对“读盘 + parse5 + Vault + 序列化”的大文件偏紧（`html_ude_tools.rs:282,322`）。
- `Save All` 可保存无头脏会话：`edService.ts:1158-1166,1270-1274,1324-1340`；关闭流程同（`closeService.ts:232`）。
- **缺口**：无头快照不跨重启恢复（`workspaceService.ts:125-131` 只恢复打开标签）→ 重启后 `headless_session` 卡 accept 会以 `ED_OPEN_SESSION_REQUIRED` 过期（`deService.ts:661-665`）。

**清理**

- `clearHtmlUdeSession` 只在两处调用：无头回收（`edService.ts:1600-1613`）与显式放弃（`:1640` 附近）。
- 普通关闭标签走 `edStore.closeSession`（转无头），但 `tabsStore.close(force:true)` 只 `discardSession`，**不清 htmlUde**（`tabsStore.ts:120-127`）→ 强关/删除路径存在会话残留（内存级，P2）。

---

## 2. 维度 B：画布 WYSIWYG、Ribbon 与源码双视图

### B1. 控件真伪总账

- 可交互控件 **65 个**：落盘闭环 **23**、仅内存/DOM **42**、空壳 **0**、DOCX L3 同类能力缺失 **12**。
- 无 TODO/空 handler；`grep TODO|console.` 仅 `HtmlCanvasEditor.tsx:405` 一条 warn。**问题不是假按钮，而是“真按钮做不全 + 大半能力没有入口”。**
- `HtmlUdeOp` 15 个算子中，画布 UI 只驱动 **6 个**（`set_text`/`set_style`/`set_css_token`/`insert_html`/`move`/`remove`）；`embed_image`/`embed_html_asset`/`patch_json_island`/`set_attr`/`str_replace`/`replace_element`/`set_inner_html`/`set_text_node`/`wrap_text` 只能经 Agent 到达。**人工能力是 AI 能力的子集。**

### B2. 关键控件逐项判定（摘录）

| 控件 | 位置 | 判定 | 说明 |
|---|---|---|---|
| 保存（三入口同源） | `HtmlRibbon.tsx:141`、`HtmlCanvasEditor.tsx:742,955` | 闭环 | `serializeHtmlUdeForDisk` → `saveDocument`；但 ⌘S 实际被 `WorkspaceSaveAll` capture 拦截（`WorkspaceSaveAll.tsx:71-80`），语义不分叉 |
| 撤销/重做 | `HtmlRibbon.tsx:274-279` | 闭环 | 组件 ref 栈、深度 60、切页即清；⌘Z 仅 canvas 模式（`:479`） |
| 定格打印 | `:151,318` → `:546-594` | **仅内存** | 冻结快照写 `lastFrozenPrintHtml` 后**从不渲染**；Tauri 走 `prv.print` 打印**主窗口实时内容**（`routes.rs:316-333`）；非 Tauri 才打印快照 |
| 信任运行 / 切回静态 | `:327-344,474-502` | 仅内存（设计如此） | 受 `hasScriptTag && !integrityWarn` 门控 → 静态 HTML 无入口 |
| 插入 4 微组件 | `:348-376` → `:596-611` | 闭环 | `insert_html` 固定模板，无参数面板；插入后不选中/不滚动 |
| 设计 3 主题 | `:381-405` → `:613-632` | **条件闭环** | 仅当源码含目标 CSS 变量（`--bg/--ink/...`）才写 source；否则**只发热补丁改 DOM，重载即丢** |
| 幅面 840/1120/1280/full | `:283-307` | 仅内存 | 改宿主 `max-width`（`:838`）+ 注入 `--binder-canvas-max-width`（该变量对第三方文档**无消费方**，只有内置骨架引用 `officePresets.ts:226`） |
| 视图三态 | `:215-233,423-447` | 仅内存 | 每次切换关闭并重建预览会话与 iframe（`:429`） |
| 运行态体检 | `:504-511` → `:535-544` | 仅内存 | 受信走探针；未授信退化为“缺 `</html>`”静态检查 |
| 元素文本直编 | `:542-559` | 闭环（有损） | `set_text` 覆盖 inner |
| 字号/加粗/对齐/色板 | `:563-623` | 闭环 | 8 档字号、单档加粗（不可取消）、3 对齐、8 色；无斜体/下划线/行距/缩进/列表 |
| 上移/下移/删除 | `:626-636` | 闭环 | 仅同级相邻；删除无二次确认、无 Delete 键 |
| 结构面包屑 | `HtmlCanvasEditor.tsx:796-832` | 仅内存 | 未授信态无高亮反馈（无探针）；**这是静态态唯一可用的点选路径** |
| 静态快速点选（≤8） | `:814-829` | 仅内存 | 只列 `h1-6/section/article/header/p/table` 前 8 个，点击不发 hotpatch |
| 分屏源码 | `codePane.tsx` | 闭环（性能缺陷） | 每击键 `commitSource(hotPatched:false)`（`:90`）→ 重建预览会话（`:429`）；外部同步整篇替换（`:117-126`）会重置光标 |

### B3. 双视图同步的真实语义

1. **源码 → 画布**：每次击键 → `commitSource(hotPatched:false)` → `bumpHtmlPreviewEpoch` + `setPreviewBaseSource`（`HtmlCanvasEditor.tsx:187-190`）→ `instrumentedPreviewHtml` 重算（`:377-392`）→ effect 关闭旧 `binder-preview://` 会话并新建（`:395-429`）→ **整页重载**。没有 debounce、没有增量 DOM 补丁映射；输入越快，IPC/会话/iframe churn 越大。
2. **画布 → 源码**：仅热补丁类（文字/内联样式/CSS 变量）走 `dispatchHtmlHotPatch` + `commitSource(hotPatched:true)`；**结构类（插入/移动/删除/主题写入）一律 `hotPatched:false` 触发整页重载**。
3. **画布冷补丁不更新基线**：`hotPatched:true` 跳过 `setPreviewBaseSource`（`:187-190`），`instrumentedPreviewHtml` 的 memo 也不含 `source` 依赖 → 热补丁后若切到分屏再切回画布，iframe 按**旧基线**重建，编辑结果在画布上“消失”，直到点“重载预览”（`:757-761`）。
4. **源码 → 画布定位**：无。`selectedSid` 只用于 chip 高亮（`codePane.tsx:199`），不滚动、不选中行；DiffCard 定位在源码视图返回 `source:sid:N` 但**不跳行**（`HtmlCanvasEditor.tsx:308-314`）。
5. **IME**：CodeMirror 自身支持 IME；画布内联编辑无 `compositionstart/end` 处理（见 A1）。

### B4. 打印 / 导出

| 能力 | 状态 | 证据 |
|---|---|---|
| 打印（系统对话框） | 真实（macOS 走 `prv.print`） | `HtmlCanvasEditor.tsx:558-566`、`prvService.ts:124-133` |
| 定格打印（冻结动画/快照） | **生产路径不生效** | 快照写 session 后无消费（`:553`，全仓仅 3 处引用）；打印的是主窗口实时 iframe |
| 画布内导出 PDF/PNG/HTML | **不存在** | `HtmlRibbon` 无导出组；`HtmlCanvasEditor` 未 import `exportDoc` |
| 应用级导出 | 仅文件树/预览面板，格式 docx/html/md/txt，**无 pdf/png** | `FileTree.tsx:618-640`、`PrvPanel.tsx:251` |
| 格式表声明 | html → docx/md/txt/pdf | `fileFormats.ts:121`，与 UI 不一致 |

### B5. 快捷键实测清单

| 键 | 绑定 | 生效条件 |
|---|---|---|
| ⌘S | `WorkspaceSaveAll.tsx:71-80`（capture，prevent+stop） | 全局；画布本地绑定（`HtmlCanvasEditor.tsx:476-478`）被遮蔽，但最终回调同一 handler |
| ⌘Z / ⌘⇧Z | `HtmlCanvasEditor.tsx:479-485` | **仅 `viewLayout==="canvas"`**；分屏/源码由 CodeMirror `historyKeymap` 接管（焦点需在编辑器内） |
| ⌘Y | 无 | macOS 无绑定（CodeMirror 映射为 Mod-Shift-z） |
| ⌘F | 仅 CodeMirror `searchKeymap` | 画布模式无查找替换；无宿主级替换全部/结果计数 |
| ⌘P | 无 | 只能点按钮 |

---

## 3. 维度 C：DE Diff、多卡并发、无头回滚

### C1. 落地路径（一句话）

`html_edit` → Rust 经 `SYS-UI-BRIDGE` 调前端 `stageHtmlEditTransaction` 原子试算 → 前端返回 before/next 全文 → **Rust 落库 ProposalBatch + PendingDiff（`patchKind:"replace_document"`）** → `agService` 投影为 DiffCard → 活动画布消费 queued 卡把 next 写回唯一真值并**重建预览会话**。

证据链：`turn_tool_dispatch.rs:811-884` → `html_ude_tools.rs:301-338` → `uiAgentBridge.ts:924-994` → `edHtmlUdeBridge.ts:360-474` → `html_ude_tools.rs:376-457` → `agService.ts:2345-2521` → `HtmlCanvasEditor.tsx:349-374`。

### C2. 多卡并发与回滚（数据安全核心）

数据结构：**按卡各自整篇 base/next 快照**，无文件级基线账本。

- Rust：`before_snapshot` + `after_content` 全文（`html_ude_tools.rs:403-413`）。
- 前端：`draftBaseContent/draftAfterContent` 全文（`deStore.ts:224-245,498-522`）。
- 重叠判定：`replace_document` 直接视为“整篇替换”（`coordinator.ts:44-47`）→ 同文件任意两卡都是 full supersede。

| 场景 | 实际行为 | 证据 |
|---|---|---|
| Card1 已预览应用，Card2 到达 | Card2 应用时把 Card1 标 `superseded_by_diff`，**但 Card1 的正文仍留在编辑器**；Card1 变只读，`rejectDiff` 直接 return | `deService.ts:256-261,319-325`；`deStore.ts:444-449`；`deService.ts:971` |
| 先应用旧卡 | `expireOverlappingPendingDiffs(except=[旧卡], isFullDocument=true)` 会把**后创建、尚未应用的 Card2** 一并过期 | `HtmlCanvasEditor.tsx:364-370`、`deService.ts:235-327` |
| 拒绝 Card1 | 整篇回滚到 `draftBaseContent`；若有后序已应用卡，仅活动文档有 LIFO 守卫 | `deService.ts:1168-1197`、`coordinator.ts:173-202` |
| 用户后置编辑后拒绝 | **仍然回滚**，`activeHasPostDraftEdit` 只置 dirty | `deService.ts:1179-1181,1184-1192,1317-1319` |
| 非活动/无头拒绝 | 同样整篇 `rollbackDocumentDraft`，仅校验“当前内容==after” | `deService.ts:1089-1117,1251-1294` |

结论：**“多卡并存 + 精准回滚”不成立**。HTML 实际是“单卡有效、后到者覆盖前者正文”的模型，且存在“已写入但无法裁决”的过期卡残留。

### C3. 人工编辑与 pending 卡

- 无 rebase、无编辑即失效。`expireStalePendingForPath` 已定义但**生产零调用**（`deService.ts:339`，仅测试引用）。
- **⌘S**：`saveTextSession` → `acceptAppliedPendingDiffsForSave`（`edService.ts:829,182-245`）。内容仍等于 `after` → **调 `de.accept_draft_diff` 静默接受并落盘**；不等 → `de.expire_diff` 后**照常保存当前内容**（`:222-231,830`）。
- 期望的“有 pending 时阻止保存”守卫（`:818-824`）依赖 `tabState==="pending_diff"`，但**生产代码从不写这个状态**（全仓仅读取），守卫对 HTML 实际不触发。
- 结论：保存语义是“所见即所存”，但缺少“AI 修改是否被用户同意”的显式凭证，且过期卡无法追溯。

### C4. 无头 / 非活动链路

- 不依赖 iframe；source 来自 `ensureHeadlessSession` 的读盘内存会话；默认 5s 超时。
- 编辑结果只落 DB（`diskWritten=false`），真正写盘靠 Save All / 关闭保存（`edService.ts:1158-1166`）。
- **一致性缺口**：`applyOpenSessionDiff` 只 `edStore.applySessionContent`（`deService.ts:695-704`），**不更新 htmlUde 会话**；而 `ensureHtmlUdeSessionReady` 命中旧会话即返回（`edHtmlUdeBridge.ts:147-149`）。因此：
  1. 第一次 `html_edit`（无头）→ 应用 → edStore 新、htmlUde 旧；
  2. 第二次 `html_edit` → `beforeSource` 仍是旧全文 → `nextSource` 基于旧全文生成；
  3. 应用第二张卡 → **回退第一张卡的修改**。
  这是目前最隐蔽的数据回退路径（P0-4）。
- 跨重启：无头快照不恢复 → 卡片 accept 触发 `ED_OPEN_SESSION_REQUIRED` 过期（`deService.ts:661-665`）。

### C5. 定位高亮与计数

- DiffCard 定位走宿主适配器，按 `primarySid + fallbackSids` 在 `parseMap.bySid` 找存活节点，受信时 `postMessage select_sid` → iframe 内 `scrollIntoView`（`HtmlCanvasEditor.tsx:278-328`、`inspectorRuntime.ts:187-190`）。
- 未授信静态：无探针 → 不滚动不高亮，返回 `located_fallback/untrusted_preview_static`；源码视图返回 `source:sid:N` 但**不跳行**（仅 chip 高亮）。
- 计数：`deStore.diffs` 是唯一源，`AgentPanel/DiffCard`、文件树徽标、`TaskRunDock` 均投影同一 store（`deStore.ts` 单一状态机），四面计数同源；差异主要体现在“expired 但正文在文档里”导致**卡片数=0 而内容含 AI 修改**的语义错位。

---

## 4. 维度 D：Agent 三原语、运行态自检与治理

### D1. 三原语能力深度

| 原语 | 实现 | 深度评估 |
|---|---|---|
| `html_op_catalog` | Rust 静态表 15 条（`html_ude_tools.rs:138-155`）；前端 TS 目录 13 条且**生产未使用**（`edHtmlUdeBridge.ts:130`，仅测试引用） | 可用；两套目录版本号相同、条目不同（15 vs 13），响应形状不同（`domain` vs `domains`） |
| `html_inspect` | overview（标题/地标/JSON 岛）、outline（≤200）、query（tag/id/class/text/bindTarget）、read_node（outer/inner + children）、runtime_check（`edHtmlUdeBridge.ts:180-351`） | 结构可见；**无计算样式、无包围盒、无溢出、无分页/字符预算**；`runtime_check` 依赖陈旧 `lastProbeReport` |
| `html_edit` | 原子试算 + 提案落库 + 回执（`html_ude_tools.rs:301-485`） | 回执 12 字段不含原文/diff（有预算意识）；失败回执双层嵌套且丢顶层错误码；无逐算子 schema |

**一致性问题（四处）**：类型 15 / 执行器 13 / Rust 目录 15 / 文档 14（`A-SYS-I-P-07:23` 含不存在的 `set_css_rule`）/ 提示词覆盖 2/15。

**校验强度**：Rust 只校验 `operations` 非空数组，`items` 是裸 `{type:"object"}`（`html_ude_tools.rs:114-118`）；前端 switch 无 default。后果：缺字段→`undefined` 字面量或 TypeError；非法 `position` 静默降级；`expectedRevision` 传字符串会被桥接层转 `undefined`，乐观锁**静默失效**（`uiAgentBridge.ts:963-968`、`ops.ts:163-194`）。

### D2. 运行态自检（核心否定结论）

- `html_edit` 的 `runtimeCheck` = `buildStaticProbeReport`（`edHtmlUdeBridge.ts:405`）：仅“含 `<html` 且缺 `</html>`”一项（`inspectorRuntime.ts:392-416`、`vault.ts:54-63`）。
- `needsSelfHeal = !runtimeCheck.ok`（`:471`）→ 仅截断时为 true。
- 真正的运行态探针（`window.onerror`、`unhandledrejection`、`console.error`、横向溢出、`__binderAssert`）只在**受信画布 + 用户手点“运行体检”**时产生（`inspectorRuntime.ts:72-176`、`:216-217`；`HtmlCanvasEditor.tsx:535-544`），且结果**不进入编辑决策**。
- `lastProbeReport` 在源码变更时**不清空**（`sessionStore.ts:149`）→ `html_inspect(runtime_check)` 可能返回编辑前的报告。
- Rust 诊断映射字段（`scriptErrors/consoleErrors/horizontalOverflow/base64Corrupted`）与真实探针字段（`errors/overflowSids/assertions`）**不匹配**（`html_ude_tools.rs:500-590`），多数分支为死代码。
- 结论：**SM-AG-05 自愈回路语义存在、信号极弱，实际只在文件截断时触发。**

### D3. 视觉自检能否穿透 iframe

- `ui_audit_layout`：`runLayoutAudit` 在**父窗口 DOM** 查找 `.editor-paper .ProseMirror / .ed-canvas / .ProseMirror / .prv-panel / main`（`layoutAuditProbe.ts:214-218`）。HTML 画布内容在跨源 iframe 内 → 命中 `main`，审计到的是**应用外壳**，不是文档。
- `ui_capture_visual`：DOM 序列化 → SVG `foreignObject` 截图（`visualCapture.ts:659`）。跨源 iframe 无法被序列化渲染 → **截到空白 iframe 区域**。
- 结论：两个视觉工具对 HTML 画布**不可用/误报**，必须走 iframe 内自绘或 Rust 侧渲染。

### D4. 权限与治理

- 权限档门禁：`html_edit`/`html_inspect` 属写/读工具，走统一 `ToolDecision` 与 `ExplicitEditTargetSet`（`turn_tool_dispatch.rs:811+`），未见明显旁路；`plan_workspace_operation(create .html)` 的档位差异本轮未逐档验证（列入未验证项）。
- 文档漂移（节选，完整见 §6）：
  - 文档称 `data-block-id` 可落盘（`A-ED-M-D-05:25`）→ 实际只读不写（`parseMap.ts:201`，生成方是 DOCX 的 `BlockIdExtension.ts:172`）。
  - 文档称分屏“双向定位”（`A-ED-M-D-05:47`）→ 实际单向（`codePane.tsx:133-167`）。
  - 文档称导出写 `binder-integrity` sha256（`A-ED-M-D-05:66`）→ **只有读侧**（`routes.rs:542-577`），无任何写入点。
  - 文档称 14 算子含 `set_css_rule` → 不存在。
  - 文档称 840/1120/1280/fluid + 等比缩放 → 实为 `full` 且无缩放。
  - `R-ED-X-R-15` 整体描述已删除的 `HtmlFileEditor/htmlSourceCodec` 架构，已失效。
- PCG：`htmlUde`/`html_edit`/`trust`/`sandbox`/`vault` **零登记**；`VAR-EDIT-HTML-ROUNDTRIP` 仍写 TipTap 语义，证据 tests 错配（引用 `blocks.rs`）。
- 测试：25 例直接覆盖，0 专文件；Rust 仅 2 例纯函数 + 1 例信任；**0 例**覆盖 `html_edit` 端到端、DiffCard 接受/拒绝、打印、信任生命周期、Keep-Alive、16MB 降级、BOM/CRLF、算子词表 parity、静态态直编。

---

## 5. 问题分级清单

### P0（会静默改变文档内容/毁掉主用例）

| ID | 问题 | 触发 | 证据 |
|---|---|---|---|
| P0-1 | 静态 HTML 无法授信 → 无探针 → 画布点选/双击/热补丁全失效 | 任意不含 `<script>` 的 `.html` 打开 | `HtmlRibbon.tsx:327,476`、`HtmlCanvasEditor.tsx:383,510`、`inspectorRuntime.ts:273` |
| P0-2 | 拒绝提案=整篇回滚，丢弃用户后置编辑 | 预览已应用 → 用户改字 → 点拒绝 | `deService.ts:1184-1192,1317-1319`、`HtmlCanvasEditor.tsx:333` |
| P0-3 | ⌘S 静默接受 AI 草稿；过期卡正文仍落盘且不可裁决 | 预览已应用 → ⌘S；或同文件第二张卡到达 | `edService.ts:182-245,829`、`deService.ts:256-261,319-325` |
| P0-4 | 无头/非活动应用后 htmlUde 旧基线 → 连续 `html_edit` 回退前次修改 | 未打开或非活动 HTML 连续两次 AI 编辑 | `deService.ts:645-733`、`edHtmlUdeBridge.ts:147-149,460-468` |
| P0-5 | `runtimeCheck` 只查缺 `</html>`，自愈不触发 | AI 引入 JS 报错/断图/溢出 | `edHtmlUdeBridge.ts:405,471`、`inspectorRuntime.ts:392-416` |
| P0-6 | 双击/`set_text` 拍平子元素（有损写回） | 双击含内联标签的容器并提交 | `inspectorRuntime.ts:106`、`ops.ts:268-280` |

### P1（体验/一致性/丢失风险）

1. 无 Keep-Alive：切页丢撤销栈/视图/滚动/运行态（`Workbench.tsx:536-538`）。
2. 定格打印快照从不被打印；打印的是实时主窗口（`HtmlCanvasEditor.tsx:553`、`routes.rs:316-333`）。
3. 授信按磁盘 sha，保存即失效且不自动续信（`routes.rs:596-601`）。
4. 源码每击键重建预览会话与 iframe（`codePane.tsx:90` → `HtmlCanvasEditor.tsx:429`）。
5. 热补丁不更新基线 → 切视图后画布显示旧内容（`:187-190,377-392`）。
6. IME 回车误提交（`inspectorRuntime.ts:132-136`）。
7. 主题对无 token 文档只改 DOM 不落盘（`:613-632`）。
8. 画布内零导出（`HtmlRibbon` 无导出；`fileFormats.ts:121` 声明不符）。
9. 非 macOS 无交互脚本（`routes.rs:805`）；`../` 资源被拒（`:861-868`）。
10. 父窗口 `postMessage` 不校验 source/origin（`HtmlCanvasEditor.tsx:438-468`）。
11. 算子参数无 schema：`undefined` 字面量、非法 position 静默降级、乐观锁可被字符串关闭（`ops.ts:148`、`html_ude_tools.rs:114-118`）。
12. `html.md` 5 行、0/13 算子文档；无自检红线与失败处理（`html.md:1-5`）。
13. `html_inspect(runtime_check)` 返回陈旧报告（`sessionStore.ts:149`）。
14. `ui_audit_layout`/`ui_capture_visual` 对 HTML 画布不可用（`layoutAuditProbe.ts:214-218`、`visualCapture.ts:659`）。
15. 5s UI 桥超时对大文件偏紧（`ui_bridge.rs:29`）。
16. 无头卡跨重启不可接受（`deService.ts:661-665`）。
17. PCG 零登记、7/7 WP BLOCKED（治理可追溯性）。

### P2（体验/整洁/文档）

- `parseHtmlEnvelope` 死代码、`splitSourceOpen` 死字段、`expireStalePendingForPath` 死函数、TS `getHtmlOpCatalog` 生产死代码。
- `set_css_token` 无 `<head>` 时插到 offset 0（doctype 之前）。
- `patch_json_island` 不校验 `type`、不转义 `</script>`。
- 静态快速点选点击无反馈；`sid` 暴露在 UI；状态栏“字数”实为节点数；`hideZoom` 无缩放。
- `tabsStore.close(force)` 不清 htmlUde 会话。
- `html.md` 与 `format` 目录中 DOCX 深度不对称。

---

## 6. 文档与治理漂移清单（节选 12 条）

| # | 声明 | 现实 | 判定 |
|---|---|---|---|
| 1 | `data-block-id` 落盘（`A-ED-M-D-05:25`） | 只读不写（`parseMap.ts:201`） | 夸大 |
| 2 | 导出写 sha256 完整性指纹（`A-ED-M-D-05:66`） | 只有读侧校验（`routes.rs:542-577`） | 半实现 |
| 3 | 安全自包含导出（内联资源 + CSP meta） | 无导出实现，`prv.export(html)` 仅原样写字节 | 未实现 |
| 4 | 定格打印冻结当前帧 | Tauri 打印主窗口实时 DOM | 夸大 |
| 5 | 零信任静态态“照常编辑” | 静态态无探针，只能源码/≤8 快捷点选 | 夸大 |
| 6 | 受控产物自动 Trusted | 无自动登记；保存后失效 | 未实现 |
| 7 | 分屏双向定位 | 仅单向 | 夸大 |
| 8 | 14 算子含 `set_css_rule` | 13 执行 / 15 目录，无该算子 | 文档滞后 |
| 9 | 840/1120/1280/fluid + 缩放 | `full` 且无 zoom | 不一致 |
| 10 | `keepAliveOnPreview: true` | 字段无消费者 | 声明空转 |
| 11 | R-15 简报（`htmlSourceCodec`/`HtmlFilePreviewNode`） | 已删除（WP-07） | 已失效 |
| 12 | PCG `VAR-EDIT-HTML-ROUNDTRIP` | 仍写 TipTap 语义、证据错配 | 过时 |

---

## 7. 分阶段升级路线图（建议）

### Phase 1 · 地基/安全/数据正确（P0 收口）

| 项 | 归属 | 要点 |
|---|---|---|
| 静态态可编辑模型 | **[HTML 专组内部]** | 把“授信”与“探针注入”解耦：探针脚本属于编辑器自身、不是文档脚本；静态态也应注入**无文档脚本执行**的最小 inspector（或在信任模型上区分 `inspect`/`run` 两档）。需同步改 `routes.rs` 的 `scripts` 门槛与 CSP。 |
| 提案裁决语义 | **[HTML 专组内部]** + **[跨模块需 SYS 冻结契约]**（`deService`/`edService`） | 拒绝改“整篇回滚”为“按 anchor 反向应用”；`draftBaseContent` 之外增加 `postDraftEdit` 检测与三选一（保留用户编辑/放弃/合并）；`⌘S` 前显式二次确认或“接受并保存”按钮。 |
| 无头一致性 | **[HTML 专组内部]** | `applyOpenSessionDiff` 后同步 `upsertHtmlUdeSession`；`ensureHtmlUdeSessionReady` 与 edStore 对账（contentHash 不一致即重建）。 |
| 真运行态自检 | **[HTML 专组内部]** + **[跨模块需 SYS 冻结契约]**（`ui_bridge` 超时/回执） | `html_edit` stage 后触发一次 `run_probe`（受信）或静态结构 lint（未授信），把 `errors/overflowSids/brokenAssets` 纳入 `needsSelfHeal`；补 `img` 加载失败捕获、重叠/对比度检测；探针字段与 Rust 诊断映射对齐。 |
| 有损写回止血 | **[HTML 专组内部]** | 双击编辑优先 `set_text_node`/区间 `wrap_text`；容器节点禁止直接 `set_text`；IME `isComposing` 守卫；提交前 parse5 复检 + 失败回执。 |
| Keep-Alive | **[HTML 专组内部]** | 参照 PPTX LRU=3 包装（`Workbench.tsx:490-520`），把撤销栈/视图/滚动迁入 session 或提升为模块级。 |

### Phase 2 · 直编体验与双视图跃升

| 项 | 归属 | 要点 |
|---|---|---|
| 源码↔画布增量同步 | **[HTML 专组内部]** | debounce + 结构 diff → 热补丁映射；仅在结构变化时重建；补齐“源码光标 → 画布节点”反向定位。 |
| Ribbon 能力补齐 | **[HTML 专组内部]** | 查找替换、图片插入/替换、表格行列、链接/列表、Delete 键、右键菜单、缩放、A4/页面设置。 |
| 导出与打印 | **[HTML 专组内部]** + **[跨模块需 SYS 冻结契约]**（`prv.export`） | 画布内导出 PDF/PNG/单文件 HTML（资源内联 + CSP meta + sha256 写入，与文档声明对齐）；打印改为渲染冻结快照。 |
| 主题落盘 | **[HTML 专组内部]** | 无 token 文档先注入 `:root` 再应用；或提供“转换为主题化文档”。 |
| 沙箱能力补齐 | **[HTML 专组内部]** + **[跨模块需 SYS 冻结契约]**（`routes.rs`） | 允许 `../` 资源（限工作区内规范化校验）；评估 `allow-same-origin` + 严格 CSP 的可行性以支持 localStorage/ESM；非 macOS 平台支持。 |

### Phase 3 · Agent 制片与真运行态视觉闭环

| 项 | 归属 | 要点 |
|---|---|---|
| 制片算子 | **[HTML 专组内部]** | 新增 `create_document`/骨架、`set_heading_level`、`table_*`、`insert_image`（非仅 base64 内联）、`set_layout`（Flex/Grid 预设）；统一 TS/Rust/文档三处目录并加 parity 测试。 |
| 视觉自检穿透 iframe | **[HTML 专组内部]** + **[跨模块需 SYS 冻结契约]**（`ui_capture_visual`/`ui_audit_layout`） | 两条路：① iframe 内探针自绘 + `postMessage` 回传 bitmap/布局快照；② Rust 侧离屏渲染。现方案（父窗口 DOM/foreignObject）对 HTML 无效。 |
| 提示词工程 | **[HTML 专组内部]** | `html.md` 从 5 行扩到与 `docx.md` 对等：工具链、算子 schema、失败处理、自检红线、制片工作流（骨架→分节→图表→校验）。 |
| 治理收口 | **[HTML 专组内部]** | PCG 登记 HTML-UDE 能力与验收点；7 个 WP 的 BLOCKED 需在范围外债务清理后复跑并转 READY；建立 `html*.test.ts` 专文件（引擎/Diff/信任/打印/Keep-Alive）。 |

---

## 8. 审计边界与未验证项

- **未运行**：本轮未执行任何测试、构建或应用启动；`cargo test`/`vitest` 结论沿用上一轮（2026-12-07）在 HEAD 附近基线的实跑：`EditorCore -t "HTML"` 12/12、`edRuntime+prvRuntime` 81/81、`cargo test prv::` 14/14、`html_ude_tools` 2/2、`governance:audit` passed。
- **未实机**：Tauri macOS WKWebView 下的打印对话框、授信切换持久化、连续热补丁围栏、ResizeObserver 双滚动条、真实 LLM 回合自愈——全部未验证，且本轮为只读审计不做真机。
- **静态推断项**（建议实机复核）：⌘S 被 SaveAll 遮蔽后的最终行为、切视图重建 iframe 导致的画布内容回退、预览会话 churn 的实际卡顿、`ui_capture_visual` 对 iframe 的实际截图结果。
- **未覆盖**：`plan_workspace_operation(create .html)` 在三档权限下的逐档表现；`de.reject_diff`/`ws.apply_diff` 的 Rust 写盘原子性细节；xlsx/pptx 并行改动对共享文件的潜在影响（按红线不评）。
- **方法局限**：全部结论为源码级静态证据；行号对应 HEAD `78c03101`，仓库若继续变更需按符号名重新定位。

---

*本报告为只读审计产物，未对仓库做任何修改。*

---

## SYS 系统契约组交叉复核附注（2026-12-07）

- **复核结论**：认可本审计报告全部 6 项 P0、整体成熟度定级（`L1`）与源码级证据链，正式纳入《Binder HTML 全栈升级总规划（v1.0）》输入基线。
- **独立抽检复核项**：已直接复核 `src/components/ed/html/HtmlRibbon.tsx:327-344`（信任入口受 `hasScriptTag` 门控导致静态 HTML 无法注入探针）与 `src/services/edHtmlUdeBridge.ts:404-405`（`runtimeCheck` 仅调 `buildStaticProbeReport` 检测缺 `</html>`），P0-1 与 P0-5 事实与行号均 100% 准确。
- **已由人类锁定的 4 项架构拍板**：① 探针与文档脚本解耦为 `inspect`/`run` 两档（CSP sha256 仅放行编辑器探针，保存自动续信）；② 对齐 XLSX/PPTX 采用可屏蔽统一事务日志（`originSource + journal[tombstoned] + replay`）+ 无头基线同步；③ iframe 内受控探针穿透回传运行态错误/布局/像素快照（严格校验 `event.source`）；④ 报告归档至本路径。
