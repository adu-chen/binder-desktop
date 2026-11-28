---
文档编号：ED-X-R-12
文档状态：R
负责模块：ED
文档职责：沉淀 DOCX 预览与编辑收口形成的跨格式工程范式、不变式与反模式，作为 PPTX、XLSX、HTML 等格式开发 Agent 的统一架构基准
上游约束：CORE-C-P-01、ED-M-D-01、ED-M-T-01、PRV-M-D-01、DOC-M-T-01
直接承接：ED-X-R-13（PPTX）、ED-X-R-14（XLSX）、ED-X-R-15（HTML）开发 Agent 上下文简报
使用边界：本文为工程范式与交付契约（状态 R），不替代各格式 A 类需求/技术设计/接口协议作为规则权威源；不规定具体格式的 UI 形态或数据结构细节
变更要求：当 Binder 跨格式宿主、会话适配器、Diff Edit 契约或收口审计标准发生变化时同步更新
---

# 多格式预览与编辑工程范式（跨格式 Agent 总纲）

> **致阅读本文件的开发 Agent**：
> 本文件**不是**一个通用 Skill，**也不是**一份机械照抄的 SOP。
> DOCX 预览与编辑之所以能在 Binder 中收口到高保真、零损保存、人机同源的工程水准，靠的不是 ProseMirror 或 A4 分页本身，而是背后一套**跨格式成立的架构不变式与验证纪律**。
> 你的职责是：**完整继承 §1 的工程不变式与 §4 的收口标准，同时严格遵守 §2 的格式差异边界与你专属简报中的“反照搬红线”**——绝不把 DOCX 的专属形态硬套到其他格式上。

---

## §0 使用方式与投喂组合

本范式采用 **“1 份总纲 + 3 份格式专属简报”** 结构，避免不同格式的无关上下文互相污染：

| 目标格式 | 开发 Agent 必读组合 | 权威需求与验收入口 |
|---|---|---|
| **PPTX（演示文稿）** | 本文（`ED-X-R-12`）+ [PPTX 开发 Agent 上下文简报](pptx/R-ED-X-R-13_PPTX开发Agent上下文简报.md) | [A-ED-M-D-02](pptx/A-ED-M-D-02_演示文稿编辑需求.md) · [A-VAL-X-V-06](pptx/A-VAL-X-V-06_演示文稿编辑验收矩阵.md) |
| **XLSX（电子表格）** | 本文（`ED-X-R-12`）+ [XLSX 开发 Agent 上下文简报](xlsx/R-ED-X-R-14_XLSX开发Agent上下文简报.md) | [A-ED-M-D-04](xlsx/A-ED-M-D-04_工作簿编辑需求.md) · [A-VAL-X-V-07](xlsx/A-VAL-X-V-07_XLSX功能实现矩阵.md) |
| **HTML（独立网页文档）** | 本文（`ED-X-R-12`）+ [HTML 开发 Agent 上下文简报](html/R-ED-X-R-15_HTML开发Agent上下文简报.md) | [A-ED-M-D-05](html/A-ED-M-D-05_独立HTML编辑需求.md) |
| **DOCX（标杆参照）** | 本文的经验来源，开发其他格式时仅作架构对照 | [A-ED-M-D-03](docx/A-ED-M-D-03_DOCX编辑需求.md) · [DOCX 2.0 切轨路线](docx/A-ED-X-R-05_结构化保存迁移路线.md) · [DOCX 能力审计报告](../../research/binder-docx-vs-genoffice-audit-2026-11-28.md) |

---

## §1 从 DOCX 实战提炼的 9 大跨格式不变式（Invariants）

以下 9 条是 DOCX 能够稳定收口的真正根因。任何新格式编辑器的开发，**这 9 条原则必须成立**，但每条的具体落地方案必须顺应本格式原生特性。

### 不变式 1：原件安全边界（Source-Safety Invariant）
- **核心理念**：永远不要让一次不成熟的编辑或解析边界破坏用户的原始文件。
- **二进制复合包格式（DOCX / PPTX / XLSX）**：
  - 原生文件在 `PRV` 严格只读（`BR-PRV-DATA-001`），绝不就地改写。
  - 进入编辑必须通过「新建」或「显式创建编辑草稿（`*.draft.<ext>`）」派生受控编辑稿（`BDocx` / `BPptx` / `BXlsx`）。
- **文本源码格式（独立 `.html`）**：
  - 虽直读直写 WS 文本路径（不派生 `*.draft.html`），但必须对不可安全富文本化的区域建立等价安全边界（受保护交互岛 + 沙箱隔离 + 源码回退），绝不静默清洗用户的 `<head>` / `<style>` / `<script>` / 自定义属性。

### 不变式 2：零有损中转的原生真值模型（Zero-Lossy-Intermediate）
- **DOCX 的最大教训**：早期用 HTML 字符串作为会话真值与保存中转（Legacy HTML / S10 过渡轨），导致样式继承、行距、复杂对象在每次往返中持续衰减，最终不得不彻底切轨至 DOCX 2.0 零 HTML 路径。
- **跨格式铁律**：
  - 会话内存真值 = **原始基准载荷**（二进制包 `baseBytes` 或原始文本 `source`）+ **格式原生的结构化模型 / 增量覆写集合**（参考 `src/docxEngine/v2SessionStore.ts`）。
  - **禁止**把二进制格式转换成 HTML/Markdown/纯文本再反向重建写回；**禁止**在保存时“从渲染 DOM 反序列化整份文档”。
  - 保存成功后必须**原子推进基准载荷**并清空已提交的增量覆写（`commitSavedBytes` 模式）。

### 不变式 3：外科式增量写回与受保护对象零损留存（Surgical Patch & Protected Preservation）
- **核心理念**：写回只碰用户或代理真正改过的节点/部件；未修改的 XML、ZIP 条目、关系（`.rels`）、媒体、主题、厂商扩展、样式定义**逐字节原样留存**。
- **Dirty-Check 零损原则**：如果对象被升级为可编辑态但用户未实际修改（或编辑后与原值一致），写回时跳过重写，直接保留原始切片/字节。
- **受保护对象三原则（Protected Node / Island）**：对于超出当前可写子集的复杂结构（DOCX 的 SmartArt/VBA/复杂文本框，PPTX 的 3D/墨迹/未知动画，XLSX 的透视表/条件格式/外部图表，HTML 的 `<script>`/交互组件）：
  1. **可辨识呈现**：预览/占位清晰可见，不神秘消失；
  2. **编辑态防误伤**：锁定或只读边界，禁止在不知情下被破坏；
  3. **保存时原字节透传**：打开→编辑别处→保存→重开后，受保护对象 100% 完好。

### 不变式 4：跨保存稳定语义锚点体系（Stable Identity & Anchor Protocol）
- 人工编辑、AgentEdit 定位、Diff Edit 冲突检测、时间轴恢复，全部依赖跨保存稳定的对象标识：
  - 不能只靠数组下标（增删一个元素就全错位）。
  - 优先复用格式原生持久化 ID；格式无原生 ID 时建立可落盘且不破坏第三方软件兼容性的锚点机制（如 DOCX 的 `w14:paraId` + `customXml/binder-anchors.xml`）。
  - 具体锚点形态因格式而异（见 §2 差异矩阵），但**“跨保存稳定 + 可精确定位源码/XML 切片”**的要求完全一致。

### 不变式 5：预览与编辑共享解析/样式内核，严格隔离运行时（Shared Kernel, Isolated Runtime）
- **共享什么**：包解析、样式/主题继承解析、字体加载、公式/图表等基础渲染子件。避免“预览长 A 样、点编辑变 B 样”的信任崩塌。
- **隔离什么**：运行时实例、选区、光标、缩放/滚动位置、撤销重做栈、脏态。
- **大文件护栏**：
  - 明确硬上限（文件体积、块数/页数/行列数），超限显式提示而非卡死主线程；
  - 重解析尽量离线程（Worker + 主线程回退），按 `(path, size, mtime, hash)` 做 LRU 缓存。

### 不变式 6：统一宿主路由、会话保活与保存硬门禁（Unified Host & Save Gate）
所有受控可编辑格式必须接入 Binder 既有的统一基础设施，禁止另起炉灶：
- **宿主路由**：在 `src/components/ed/editorHostRegistry.ts` 注册独立宿主槽位，切到预览标签时 `keepAliveOnPreview: true`，避免销毁撤销栈与视图状态。
- **会话与保存单飞**：通过 `src/services/edSessionAdapter.ts` 接入 `isExternalHost`（非 TipTap 格式）、`useSyncExternalStore` 脏态通知、单飞保存（single-flight 防并发写盘）、`saveAllOpenDocuments` 后台保存、切工作区 `clearAllSessions` 防串档。
- **时间轴恢复联动**：监听 `binder:doc-restored` 事件，按 `path` 精确失效缓存并重载（参考 `PptxEditor.tsx` / `SheetEditor.tsx` 已有接入）。
- **保存三道硬门禁**：
  1. **结构硬校验器**：落盘前校验包结构/XML 合法性/关键关系完整性（参考 Rust `ooxml_validator::validate_docx_bytes`），不合法直接拒绝写盘；
  2. **基线冲突检测**：提交保存时校验磁盘基线（`WS_SAVE_CONFLICT`），外部修改不静默覆盖；
  3. **原子写入**：经 WS 原子写盘，保证崩溃/磁盘满时不产生半截坏文件。

### 不变式 7：人工与代理同源契约与能力清单（Human-Agent Parity & Capability Manifest）
- **统一 Diff 语义（`BR-CORE-STATE-001~003`）**：
  - 所有受控编辑格式统一采用 `logical_state_preview`：代理提案的 Diff 预览直接写入 `LogicalState` 并置脏；显式接受只裁决 `DiffCard` 不直接写盘；显式保存（或保存有效 pending 预览）原子写入 `DiskState`。
  - 未打开 UI 标签的文件支持无头 `LogicalState`（Headless Session），打开标签时无缝升为 UI 宿主。
- **能力清单驱动（参考 `src-tauri/resources/bdocx-agent-capabilities.json`）**：
  - 每种格式在接入 AgentEdit 时，必须沉淀机器可读的能力清单，明确标注每项操作的：
    - `agentAvailability`（可用 / 动态条件可用 / 不可用）
    - `diffFidelity`（结构化 / 块级 / 摘要）
    - `roundtripTier`（`verified` / `best-effort` / `unsupported`）
  - 绝不让 Agent 在黑暗中盲猜格式能力或尝试修改受保护结构。

### 不变式 8：原生样式/主题继承还原（Style/Theme Cascade Fidelity）
- **核心教训**：DOCX 早期靠手写通用 CSS 渲染 Quote/Heading/表格，导致文档原有配色、字体、缩进全面走样；后来通过从 `word/styles.xml` 派生作用域 CSS（`styleRegistry.ts`）才真正拉齐保真度。
- **跨格式铁律**：视觉呈现必须从文档原生的样式/主题源派生（而非猜测默认值），并清晰区分**继承值**与**局部覆盖值**，修改局部属性时不得意外抹平继承链。

### 不变式 9：分阶段收敛与“真样本 + 量化诚实审计”收口（Phased Convergence & Honest Audit）
- DOCX 的收口质量很大程度上来自**拒绝自嗨**：不仅跑自动化单测，还用覆盖全要素的真实复杂样本库对照上游/外部权威软件做逐项核验与量化审计（见 `docs/research/binder-docx-vs-genoffice-audit-2026-11-28.md`）。
- 任何格式在声明收口前，必须产出两样东西：
  1. **往返保真分级表**：每项特性实测标注 `verified` / `best-effort` / `unsupported`；
  2. **外部权威软件重开验证记录**：在真实目标软件（PowerPoint / Excel / LibreOffice / 浏览器）中打开保存后的文件，核对无“文件已损坏/需要修复”弹窗、无结构错位、无数据丢失。

---

## §2 四格式本质差异矩阵（保护差异性的总开关）

> **警告**：下表定义了四种格式不可抹平的本质差异。开发任何格式前，先核对本表，确认你没有把 DOCX 的实现假设带入目标格式。

| 维度 | DOCX（标杆） | PPTX（演示文稿） | XLSX（电子表格） | HTML（独立网页） |
|---|---|---|---|---|
| **存储与封装** | OOXML ZIP 包 | OOXML ZIP 包 | OOXML ZIP 包 | 纯文本 UTF-8 源码 |
| **原件保护策略** | 原件只读；编辑走 `*.draft.docx`（`BDocx`） | 原件只读；编辑走 `*.draft.pptx`（`BPptx`） | 原件只读；编辑走 `*.draft.xlsx`（`BXlsx`） | 直读直写 WS 文本；动态区走 `ProtectedIsland` + 源码回退 |
| **核心空间/数据模型** | **一维流式富文本 + 多页纸张分页** | **二维固定画布场景图（EMU 坐标 + Z 序 + 变换矩阵）** | **稀疏二维强类型网格 + 公式 DAG 依赖图** | **混合 DOM 树（可编辑静态正文 + 活体交互岛）** |
| **UI 编辑器宿主** | `rich_doc`（TipTap/ProseMirror + `documentLayout`） | `pptx`（独立画布宿主 `PptxEditor`，**不用 TipTap 整页流**） | `sheet`（独立虚拟化网格宿主 `SheetEditor`，**不用 TipTap**） | `rich_doc` 分支（`HtmlFileEditor` 正文 + 隔离 iframe + 源码双视图） |
| **稳定语义锚点** | `w14:paraId` + `customXml/binder-anchors.xml` | `slideId/rId` + 元素 `cNvPr@id` + XML 字节范围 `anchor.range` | `sheetId` + 单元格坐标 `A1` / 区域 `B2:C3` | `data-block-id` + `parse5` 源码偏移 + `ProtectedIsland` token |
| **样式/继承真值源** | `styles.xml` + `theme1.xml` + `numbering.xml` | `theme` → `slideMaster` → `slideLayout` → `slide` 四级继承 | `styles.xml`（`xf`/`numFmt`/`font`/`fill`/`border`）+ 列/行默认 | `<head>` / `<style>` / 内联 `style` / 外部语义 class |
| **典型受保护对象** | SmartArt、复杂文本框、VBA、批注/修订扩展 | 3D、墨迹、公式、批注、厂商扩展、范围外动画/图表 | 合并区、图表、透视表、条件格式、数据校验、宏、未改 `xf` | `<script>`、`<canvas>`、`<iframe>`、带 `id`/`on*` 的交互控件与复杂布局 |
| **写回核心挑战** | 段落/表格/run 差异 patch + 关系/媒体/锚点维护 | 组内坐标变换、母版/版式影响面、图表缓存与内嵌 xlsx 同步、媒体关系 | 强类型保真（如 `00123`）、`sharedStrings` 复用、公式重算与缓存标记、`calcChain` | 源码字节范围外科替换，保留原缩进/属性/head/script 零污染 |
| **外部权威对照软件** | Word / WPS / GenOffice | **Microsoft PowerPoint** / Keynote | **Microsoft Excel** / LibreOffice Calc | **WKWebView / Chromium 浏览器** |

---

## §3 通用工程反模式红线（Anti-Patterns）

以下 7 条均来自 DOCX 开发期的真实踩坑与返工，所有格式 Agent 一律禁止重犯：

1. **禁止多轨并存抢跑**：不要长期同时维护“旧保存通道 + 新外科通道 + 临时回退开关”。切轨时明确唯一主链，过渡期结束后立即退役旧通道（参考 DOCX `A-ED-X-R-05 §7`）。
2. **禁止静默丢弃不支持元素**：遇到当前阶段未支持的元素/属性，必须走“受保护占位 + 原字节透传”，绝不允许解析跳过导致保存后直接蒸发。
3. **禁止用脆弱正则改写复杂嵌套结构**：简单局部替换可行，但涉及嵌套标签/同名元素/复杂属性时，必须使用确定性的 AST/XML 解析与精确区间定位（如 HTML 的 `parse5` `sourceCodeLocationInfo`，OOXML 的结构化 XML/ZIP 定位）。
4. **禁止无校验直接写盘**：二进制 OOXML 包写回前必须经过包级校验器（ZIP 结构、核心 XML well-formed、关系与 Content_Types 一致性），把坏包拦截在落盘之前。
5. **禁止预览与编辑各自维护两套解析逻辑**：预览与编辑如果用两套解析器，一定会长期出现“预览对、编辑错”的分裂；差异只能发生在渲染壳与交互层。
6. **禁止把“单测绿”表述为“往返/视觉验收通过”**：严格区分自动化测试结果与真实软件/真实样本的系统验证结果（呼应 `AGENTS.md §1.3` 与 `APC §10`）。
7. **禁止把 AgentEdit 当作事后外挂补丁**：从设计第一天就同步规划锚点、增量操作原语与能力清单，确保人工操作与代理操作共享同一条 `LogicalState → DiffCard → Save` 管道。

---

## §4 标准五阶段推进节拍与收口标准

各格式不必机械照搬 DOCX 的切片名称，但应遵循同一套工程收敛节拍：

| 阶段 | 核心目标 | 必须交付的客观证据 |
|---|---|---|
| **Phase 0 · 地基与安全闭环** | 只读预览 + 独立宿主槽位 + `v2SessionStore` + `edSessionAdapter` 单飞保存 + 最小外科 patch + 包/语法校验器 + `WS_SAVE_CONFLICT` + `binder:doc-restored` | 打开真实样本→微改一处→保存→重开，未改部分字节/结构 100% 保留；外部修改冲突拦截通过 |
| **Phase 1 · 核心原生读写与样式还原** | 覆盖本格式 80% 高频核心编辑操作 + 原生样式/主题继承还原 + 撤销重做 + IME 输入法/剪贴板闭环 | 核心能力单测 + 组件交互测试通过；预览与编辑视觉基线一致 |
| **Phase 2 · 复合对象与受保护边界** | 复合对象（如 PPTX 形状/组/表格/图表/媒体，XLSX 公式/多表/矩形粘贴，HTML 静态结构+交互岛）+ 全量受保护对象零损透传 | 复杂样本（含受保护对象）修改并保存后，在外部权威软件重开无修复提示、无对象丢失 |
| **Phase 3 · AgentEdit / Diff Edit 融合** | 接入无头 `LogicalState`、Diff 预览置脏、按轮按稿 `DiffCard` 裁决、撤销/冲突保留、机器可读 Capability Manifest | 端到端集成测试覆盖：已打开会话、未打开无头会话、保存有效 pending、拒绝回滚 |
| **Phase 4 · 真样本库与诚实审计收口** | 构建覆盖全要素的真实样本集（建议 5–8 份，覆盖简单/复杂/极限/大文件），执行往返保真分级与外部权威软件对照审计 | 产出《往返能力分级表（verified / best-effort / unsupported）》+ 已知缺口与诚实边界记录 + `test:related` / `governance:audit` 全绿 |

---

## §5 Binder 跨模块接线与治理速查

开发 Agent 在本仓库工作时，以下接线点为硬约束（路径均已核实）：

- **宿主注册与路由**：[editorHostRegistry.ts](../../../src/components/ed/editorHostRegistry.ts)
- **会话适配器与单飞保存**：[edSessionAdapter.ts](../../../src/services/edSessionAdapter.ts)
- **DOCX 标杆参考实现**：
  - 内存会话基准与覆写模型：[v2SessionStore.ts](../../../src/docxEngine/v2SessionStore.ts)
  - 样式表作用域 CSS 派生：[styleRegistry.ts](../../../src/docxEngine/styleRegistry.ts)
  - 外科式写回参考：[pmToDocxPatch.ts](../../../src/docxEngine/pmToDocxPatch.ts)
  - 代理能力清单范式：[bdocx-agent-capabilities.json](../../../src-tauri/resources/bdocx-agent-capabilities.json)
  - Rust OOXML 校验器范式：[ooxml_validator.rs](../../../src-tauri/src/doc/native_docx/ooxml_validator.rs)
- **治理与测试门禁**：严格遵守 `AGENTS.md`、`ADP.md`、`APC`（`docs/00_core/A-CORE-C-P-01_APC.md`）。代码修改前确认前置 G1/G2 文档与 `REQ_MAP`/规则定义是否齐备；缺失时按 `SC-02 / SC-06 / SC-07` 暂停并上报，不得绕过治理直接硬写游离代码。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-28 | v1.0 | 基于 DOCX 预览与编辑收口经验，建立跨格式工程范式总纲（9 大不变式、4 格式差异矩阵、7 条反模式红线与五阶段收口标准），配套 PPTX/XLSX/HTML 三份独立 Agent 上下文简报。 |
