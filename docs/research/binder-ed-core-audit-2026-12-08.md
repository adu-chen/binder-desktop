# Binder 通用 ED（ED-CORE）· Markdown · 纯文本 · 通用预览 零改动摸底审计

- **审计对象**：ED 公共底座（宿主/会话/保存/交互/diffCore）、Markdown（ED-MD）、纯文本/代码（ED-TXT）、通用只读预览（PRV-COMMON）
- **仓库 / 基线**：`/Users/imatstarbucks/binder`，分支 `feat/ag-action-engine-v2`，HEAD **`3b6961e0`**（`docs(governance): refresh ADUS index after XLSX, PPTX and HTML L3 upgrades`）
- **审计方式**：纯只读。代码阅读 + grep + 静态调用链追踪 + 治理/测试注册表核对；**未修改仓库任何文件**；运行了只读检查与前端测试（见 §1）。
- **对标口径**：DOCX 2.0 = L3 标杆；L0 未建 / L1 可用但需绕行且有数据风险 / L2 稳定、主链闭环 / L3 深度编辑（沿用 2026-12-07 PPTX/HTML 全栈审计口径）。
- **并行工作树**：`ED-PPTX-PPT2-4` 主 Scope + 7 个并行 Scope；存在他人未提交改动（`xlsx_edit_tools.rs`、`clean_artifacts.mjs`、Scope 指针）。本审计未触碰、未评判这些业务文件。
- **报告位置**：`/tmp/ed-audit/ED-CORE-2026-12-08.md`（未写入仓库，符合零改动与并行 Scope 纪律）。

---

## 0. 一页纸总览

### 0.1 成熟度评分卡

| 子域 | 等级 | 一句话依据 |
|---|---|---|
| **ED 公共底座**（宿主/会话/保存/diffCore） | **L1.5** | 宿主路由单一真源、Save All 与冲突保留是真实底座；但「打开即脏/重挂载回填 SEED」、纯文本保活名不副实、保存期间编辑被回退、Diff 回滚只有文档级 |
| **Markdown（ED-MD）** | **L1.5** | 语义级 Codec 守卫 + frontmatter/GFM/嵌入组件往返成立；但注释/HTML/脚注/告示块整篇降级源码，公式不渲染，保存整篇规范化，代理工艺提示仅 3 行 |
| **纯文本/代码（ED-TXT）** | **L1.5** | CodeMirror 6 宿主真实、EOL/制表/逐字保存成立；但切页保活实际未接、大文件无上限、无性能/IME/搜索回归、混合 EOL 会被归一 |
| **通用预览（PRV）** | **L1.5** | 只读边界与 PDF/图片/音视频/表格分流成立；但**打印与「存储为 PDF」在 WKWebView 下是死按钮**、EPUB 无预览、无搜索/PDF 翻页、表格 5000×256 全量 DOM、PCG 未登记多数格式 |

> 与基准的客观差距：DOCX 2.0 是唯一 L3；据 2026-12-07 审计，PPTX 自评 **L1.5**、HTML 自评 **L1（强 L1/弱 L2）**。本组当前整体 **L1.5**，尚未达到「L2 生产可用、主链闭环」。

### 0.2 Top 5 优先项（P0 止血 + P1 底座，按风险排序）

1. **[P0] PRV 打印 / 存储为 PDF 是假闭环**：`PrvPanel.tsx:240-244` 直调 `window.print()`；仓库自己的后端注释与 `prvService.printCurrentWindow()` 明确 macOS WKWebView 下 `window.print()` 无响应，必须走 `prv.print`。预览工具栏对 docx/pptx/table/image/tiff/pdf 全部暴露该按钮（`PrvToolbar.tsx:69,218,282-300`），且「存储为 PDF」复用同一 `onPrint`。
2. **[P0] Editor 以「已载入会话」首次挂载会把 LogicalState 覆写为 SEED**：mount 期未保存高亮事务（`Editor.tsx:2540-2550` → `UnsavedChangesDecorationExtension.ts:38`）触发 BlockId 回填（`BlockIdExtension.ts:389`，docChanged）→ `onUpdate`（`Editor.tsx:2249-2262`）把 `SEED_CONTENT` 序列化回会话并置脏。探针实证会话内容变为 `开始写作…`。常规打开因 Editor 先挂载、后 loadDoc 而未触发；重挂载/hydration 顺序变化即命中。
3. **[P0] 文本/Markdown 保存期间的新输入会被静默回退**：`saveTextSession` 在 `await saveTextWithBaseline` 后无条件 `edStore.updateContent(path, normalizedContent)`（`edService.ts:839-853`），Markdown 同理（`:907-908`）；DOCX 侧有 `changedDuringSave` 守卫与测试，文本/Markdown 没有。保存窗口内继续打字 → 新内容从 LogicalState 消失、Tab 由广播置 saved。
4. **[P1] 纯文本宿主切页保活名不副实**：注册表声明 `plain_text.keepAliveOnPreview = true`（`editorHostRegistry.ts:30`），Workbench 实际以 `key={activeTab.path}` 重挂（`Workbench.tsx:570-572`），切页/切文件即丢撤销栈、滚动位与 CodeMirror 实例态。
5. **[P1] Markdown 保存整篇规范化，未改区间并非字节保真**：实测 12/12 可解析样本均 `exact=false`——CRLF→LF、表格补空格/多空行/首行前导换行、setext→ATX、非表格结尾丢尾换行。语义往返守卫能防丢内容，但不能兑现「未改区间无损」的原始承诺。

> 说明：Top 5 中 P0-2 为「探针可复现 + 生产常规路径有挂载顺序护栏」；P0-3 为「代码路径确定、建议补并发回归」。二者都应在声称 L2 前关闭。

### 0.3 真实优势（避免只报丧）

- `editorHostRegistry` + `fileFormats` 的双层单一真源成立，`resolveEditorHostKind` 的「会话格式优先、扩展名回退」有防御（`editorHostRegistry.ts:61-95`）。
- `saveAllOpenDocuments` 是真实实现：单飞、逐篇 best-effort、冲突不静默、活动/后台/无头/外部宿主（BDocx/BPptx/BXlsx）统一调度，且有多个场景测试（`edService.ts:1123-1330`，`edRuntime.test.ts:1160-1336`）。
- `diffCore` 宿主无关协议与重叠/整篇 supersede 判定设计扎实（`types.ts`、`coordinator.ts`），不是空壳。
- PRV 只读边界与路径守界扎实：预览命令面无原地写；媒体按单文件授权 asset（`routes.rs:111-141`）；组件预览 `sandbox`、16MB/128 会话上限、workspace 根 canonicalize 校验齐备。
- Markdown Codec 的「先能力校验、再 parse→serialize→parse 语义等价守卫」是正确方向（`markdownCodec.ts:248-275`）；frontmatter/嵌入组件/任务列表往返实测成立。
- 纯文本 EOL 探测与还原（CRLF/CR/LF、BOM 作为字符保留）有实现与测试（`PlainTextEditor.tsx:67-100`，`EditorCore.test.tsx:1726-1739`）。

---

## 1. 本轮实跑证据（[实测]）

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | **exit 0** |
| 目标前端测试 | `npx vitest run <ED/PRV 11 文件>` | **6 failed / 399 passed / 405**（exit 1） |
| ED/PRV 扩展测试 | `npx vitest run src/components/ed src/components/prv …` | **6 failed / 561 passed / 567**（22 文件，exit 1） |
| 测试治理 | `npm run test:governance` | **exit 0**；ED=30 前端文件/677 用例，PRV=3/40，与注册表一致 |
| 治理审计 | `npm run governance:audit` | **exit 1**：`WORKTREE_CHANGE_UNOWNED: scripts/clean_artifacts.mjs`（他人在飞改动，非本组）；另有 15 条 TERM 未引用 warning |
| 产品能力审计 | `npm run product:audit` | **exit 0**：34 variants，supported 32 / partial 2；automation passed 25 / partial 9；**system_validation pending 32 / blocked 2 / passed 0** |
| Markdown 往返探针 | 临时 vitest（`/tmp`，16 样本） | 12 可解析全部序列化成功；4 类整篇降级源码；12/12 非字节等价；首轮后幂等 |
| 打开即脏探针 | 临时 vitest（`/tmp`，含调用栈） | `tabState=dirty`；调用栈 = 高亮 dispatch → BlockId appendTransaction → `onUpdate` → `markDirty`；会话内容被 SEED 覆盖 |

### 6 个失败用例的归属裁决

| # | 用例 | 归属 | 结论 |
|---|---|---|---|
| 1 | `edProjection.test.ts`「覆盖矩阵包含全部对象类型」 | ED 共享/数学对象新增方 | 对象矩阵新增 `math`，期望数组未同步；测试陈旧，非产品回归 |
| 2 | `EditorControls.test.tsx` NotesEditorPanel 脚注 upsert | DOCX | DOCX 组 |
| 3 | `EditorControls.test.tsx` DOCX2 冷开批注不误标脏 | DOCX | 打开即写 `commentIdLookup`，与 #4/#5 同属「读路径污染写状态」模式，DOCX 组 |
| 4 | `EditorCore.test.tsx` 缩放/滚动恢复「不产生脏态」 | **本组（ED 底座）** | 滚动/缩放恢复本身通过；失败点是挂载后误判 dirty（根因见 §3.1） |
| 5 | `EditorCore.test.tsx` Markdown 源码视图「先 saved 后 dirty」 | **本组（ED-MD/底座）** | 同一根因；与「Markdown 源码脏态」是同一缺陷，不是两个问题 |
| 6 | `EditorExtensions.test.ts` 三线表 Decoration | DOCX/表格 | 跨组 |

> 关键纠偏：交接中把 #4 描述为「缩放滚动恢复失败」，实测恢复逻辑通过，失败在**脏态断言**；#4/#5 是同一个 mount 期写回缺陷的两个投影。

---

## 2. 通用 ED 底座（ED-BASE）

### 2.1 宿主路由与保活矩阵（[静态]，Workbench 只读引用）

| 格式/宿主 | 注册表 keepAlive | Workbench 实际 | 撤销栈/滚动/组件态 | 无头会话 |
|---|---|---|---|---|
| DOCX/Markdown 富文本（`rich_doc`） | true | Editor 常驻挂载，display 切换（`Workbench.tsx:574-580`） | 存活 | 支持 |
| 独立 HTML（`html_canvas`） | true | 活动 + 脏 + LRU≤3 keep-alive（`:528-566`） | 存活 | 支持 |
| PPTX（`pptx`） | true | 活动 + 脏 + LRU≤3 keep-alive（`:508-526`） | 存活 | 外部宿主 |
| XLSX（`sheet`） | true | 全部打开 Tab keep-alive（`:535-548`） | 存活 | 外部宿主 |
| **纯文本/代码（`plain_text`）** | **true** | **仅活动时挂载，`key=path` 重挂（`:570-572`）** | **切页即丢** | 支持 |
| 只读预览（`preview`） | false | 按活动 Tab 挂载 | 预期不保留 | 不适用 |

结论：**除纯文本外，保活承诺基本兑现**；`plain_text` 的注册表声明与实现不一致，是 ED-BASE 的 P1。

### 2.2 会话与保存

- 适配器注册齐全：`text` / `html_file` / `markdown` / `html`（docx）/ `bpptx` / `bxlsx`；`supportsHeadless` 与 `saveInBackground` 均有实现（`edService.ts:1326-1445`）。
- Save All 设计正确：单飞、跳过 converting/saving、活动文档走 `triggerActiveSave`、无头会话纳入、xlsx/pptx 额外拉取 Rust 脏会话兜底（`edService.ts:1132-1260`）。
- **P0-3 竞态**：`saveTextSession` / `saveMarkdownSession` 在 await 写盘后直接用「提交时内容」覆盖会话，未比较 `sessionVersion`/最新内容；只对 `html_file` 做了 `changedDuringSave` 分支（`edService.ts:842-853`）。DOCX 已有「保存期间输入仍为 dirty、内容保持 latest」的测试（`edRuntime.test.ts:984-1023`），文本/Markdown 无对应实现与测试。
- **P2 结算依赖广播**：文本保存成功不显式 `markSaved`，saved 态依赖 `sm:SM-WS-01` 广播投影（`edRuntime.test.ts:350-357`、`smListeners.ts:46-49`）；广播丢失则保存成功后仍显示 dirty。DOCX/HTML 有各自的显式/版本结算路径，文本族没有兜底。
- `binder:doc-restored` 只在 PPTX/Sheet 接入（`PptxEditor.tsx:579`、`SheetEditor.tsx:915`），富文本/纯文本/HTML 无监听；会话恢复依赖 snapshot 与 loadSeq，属设计差异，当前无 P0 证据。

### 2.3 通用交互组件（抽检）

- `zoom.ts` / `useViewportCenterZoom` / `EditorStatusBar`：纯视图态，边界钳制有测试；未见写盘副作用。
- `OutlinePanel`：纯函数（页缩略、活动标题、跳转）有单测，非空壳。
- `UnsavedChangesDock` + `unsavedChangesModel`：行内绿增范围计算有 5 个单测；与 P0-2 的耦合点在高亮 dispatch 的时机，不在模型。
- `ReviewDocks`、`pasteOptions`、`assistPlacement`（测试被注册表 exclude）、`edCommands`、`printLinks`：接线真实，未发现 P0；assistPlacement 的测试排除是治理口径问题（P2，建议 SYS 说明）。
- `editorComposeGuard`：只接入 `Editor.tsx`（`:2`），未接入 PlainText/HTML/PPTX/Sheet；ProseMirror 合成 Enter 的修复只覆盖富文本宿主。PlainText 由 CodeMirror 自身处理组合态，暂未见同类缺陷证据，但**无 IME 回归测试**。

### 2.4 diffCore

- 协议层完整：`DiffAnchor` 六类锚点 + `LocateOutcome` 五态诊断 + 宿主就绪事件 + `rollbackDocumentDraft`（`types.ts`、`hostRegistry.ts`）。
- 重叠判定真实支持局部/整篇/残余键（`coordinator.ts:60-140`），不是装饰。
- **P1 缺口：回滚粒度只有文档级**。协议没有块级/补丁级回滚；PlainText 的 `rollbackDocumentDraft` 整篇替换（`PlainTextEditor.tsx:494-505`），HTML 同类。对 `replace_block` 的拒绝会回滚整篇，可能吞掉草稿后的用户编辑——与 HTML 审计 P0-2 同构，只是本组宿主（TXT）同样中招。
- Markdown/TXT 的块锚：Markdown `blockId` 只存在于内存（磁盘语法不承载），每次打开由 BlockId 扩展补发 UUID；跨重启的 pending DiffCard 锚点稳定性没有测试证据（P1，建议补「保存-重启-定位」用例）。

---

## 3. 根因深挖

### 3.1 「打开即脏 / 重挂载回填 SEED」调用链（已实证）

```
Editor 挂载
  └─ useEffect(unsaved highlight)            Editor.tsx:2540
       └─ applyUnsavedHighlights(view, …)    UnsavedChangesDecorationExtension.ts:38
            └─ view.dispatch(tr.setMeta(…))  // 本意 docChanged=false
                 └─ BlockId appendTransaction  BlockIdExtension.ts:389
                      // SEED 段落无 blockId → 补 ID → 真实 docChanged
                      └─ TipTap emit("update")
                           └─ onUpdate     Editor.tsx:2249-2262
                                ├─ updateContent(path, serialize(seed))
                                └─ markDirty()
```

- 触发条件：Editor 首次挂载时 store 里**已经有** `openPath + content`（测试、重挂载、hydration 顺序变化）。
- 实测：loadDoc 写入 `<p>正文甲</p><p>正文乙</p>`，render 后会话内容变为 `<p data-block-id="…">开始写作…</p>`，`tabState=dirty`。
- 生产常路径为何没爆：Workbench 的 Editor 在无文档时就已常驻挂载，`loadDoc` 之后 loadSeq 变化再装载；因此常规「打开文件」不会走「带内容首次挂载」。
- 仍必须修：任何 remount（工作区切换 `key={wsKey}`、HMR、错误边界恢复、未来懒挂载）或 hydration 顺序调整都会命中；且两个既有测试持续红，挡住 ED 基线。
- 建议最小修法（二选一或并用）：
  1. BlockId 回填事务打 `edSystemAnnotation` meta，`onUpdate` 已有该守卫（`Editor.tsx:2250`）；
  2. 高亮 effect 在 `settledLoadSeq === loadSeq && activeEditorBinding` 前不 dispatch，或改为 load 完成后的显式调用。
  3. 回归：把 #4/#5 保留，并新增「带脏会话重挂载不丢内容、不误标脏」。

### 3.2 PRV 打印死按钮

- `PrvPanel.handlePrint` 只调 `window.print()`（`:240-244`），未调用 `printCurrentWindow()`。
- 后端路由注释与实现明确：WKWebView 下必须 `WebviewWindow::print()`（`routes.rs:316-326`）；`prvService.printCurrentWindow` 已封装且 Editor/PlainText/Sheet 都在用（`Editor.tsx:3261`、`PlainTextEditor.tsx:543`、`SheetEditor.tsx:455`）。
- 影响：预览态打印和「存储为 PDF」在桌面端无响应；对 PDF 模式即使有响应也只会打印整个应用壳，而非 PDF 内容。
- 修法：`PrvPanel` 改用 `printCurrentWindow()`，并补「docx/table/image/pdf 四模式点击 → 调用 prv.print」的组件测试；PDF 是否打印 iframe 内容需真机确认。

### 3.3 Markdown 保存规范化（实测矩阵）

| 输入 | 结果 | 结论 |
|---|---|---|
| 标题/列表/引用/代码块/链接/图片 | 语义保持 | 可用 |
| 任务列表 / 嵌套列表 / 有序起始 3 | 语义保持 | 可用 |
| YAML frontmatter | 逐字保留（attrs 往返） | 可用 |
| 行内/块公式 `$…$` / `$$…$$` | 作为纯文本保留，**不渲染公式** | 能力名不副实（charter 期望渲染） |
| 嵌入组件 `[标题](x.html "binder:embed:v1")` | 往返保持 | 可用 |
| HTML 注释 / 脚注 / 原始 HTML / `:::` 告示块 | **整篇降级源码保护** | 富文本不可用（整篇） |
| 表格对齐/单元格 | 补齐空格、表前多一空行、表在文首时加前导 `\n` | 非字节保真 |
| setext 标题 | 转为 ATX | 非字节保真 |
| CRLF | 转 LF | 非字节保真 |
| 非表格结尾 | 丢尾换行 | 非字节保真 |
| 再保存 | 首轮后幂等 | 不会持续膨胀 |

- 现有守卫是「语义等价」而非「字节等价」，与角色卡的「未改区间往返无损」不一致；需要人类裁决口径（见 §7）。
- `inspectMarkdownSource` 的 `math` reason 已成死代码（类型保留、无写入点，`markdownCodec.ts:10-16,102-112`）；数学在 Markdown profile 中无 MathNode（`extensions/index.ts:402-420`），所以「支持数学公式」应表述为「作为文本保留」。
- 源/富切换：序列化失败时回退到 `markdownSource ?? editor.getText()`（`Editor.tsx:3105`）——展示的是磁盘旧文，若用户此时保存源码，富文本侧未保存编辑会被静默丢弃。工具栏已对 Markdown 隐藏对齐/域等不支持项（`!isMarkdown` 多处），触发概率低，但缺守卫与测试（P2）。
- 源码视图是裸 `<textarea>`（`Editor.tsx:4921-4933`），无 CodeMirror 的行号/高亮/搜索高亮；大文档源码体验弱于 TXT 宿主。

### 3.4 纯文本宿主

- 能力：行号、当前行高亮、括号匹配、软换行常开、`searchKeymap`（⌘F 搜索面板含替换）、9 种语言懒加载、EOL 探测/还原、保存冲突内联确认、`prv.print` 打印、行级 GreenReview、`plain_text` Diff 适配器。**基本盘真实。**
- 缺口：
  - 保活未接（§2.1）。
  - 无文件大小上限：`save::read_doc` 整文件 `fs::read` + UTF-8 校验（`workspace/save.rs:29-42`）；CodeMirror 每次 `docChanged` 都 `toString()` + FNV hash + 全量 `updateContent`（`PlainTextEditor.tsx:326-336`）。10MB+ 文件的按键延迟/内存没有预算与测试。
  - 混合 EOL 文件保存时按「多数决」统一（`detectLineEnding`/`toDiskText`），不是逐行保真（P2；可在状态栏明示）。
  - 无 IME、无大文件、无搜索、无保活、无行级回滚测试（仅 3 个测试，`EditorCore.test.tsx:1726-1779`）。
  - `.json/.yaml/.ts` 等代码文件没有导出目标（设计如此），但 `.txt` 可导出 docx/html/md/epub/pdf；工具栏只有一个下拉，无快捷键，体验偏弱（P2）。

---

## 4. 通用只读预览（PRV-COMMON）

### 4.1 分发矩阵（静态核实）

| 格式 | 渲染链路 | 状态/缺口 |
|---|---|---|
| PDF | `prv.preview` → 原文件 asset 授权 → `<iframe>` | 可用；PCG/注释宣称「缓存落盘」，实现是**直接加载原文件**（`mod.rs:87-98`），无缓存副本；翻页/搜索依赖 WKWebView 原生查看器 |
| 图片（png/jpg/gif/webp/svg/bmp/avif/ico/heic） | `prv.media_src` → asset → `<img>` | 可用；HEIC 依赖 macOS 版本（注释称已实机探针），未复验 |
| TIFF | asset → 64MB 内 utif2 转 PNG（内存） | 可用；超限明确报错 |
| 音视频（mp4/webm/mov/m4v/ogv/mp3/wav/ogg/m4a/flac/aac） | `prv.media_src` → asset → `<video>/<audio>` | 链路可用；**WKWebView 对 ogg/ogv/flac/aac 的实际解码未验证**，失败态有 onError 文案 |
| CSV/TSV | 前端 `parseCsv`（RFC4180 子集） | 可用；**不剥 UTF-8 BOM**（`tableData.ts`），首格会带 `\uFEFF`；5000 行截断 |
| XLSX | 预览态 `SheetEditor readOnly` | 可用（XLSX 组能力，只审计接线） |
| XLS/XLSB | `prv.table_data` → calamine | 可用 |
| ODS | `prv.table_data` → calamine `open_workbook_auto` | 声明为 table，但**无 ODS 样本测试**；实际是否解析成功未验证 |
| EPUB | **无预览**：`fileFormats.ts:275-281` `open:"unsupported"` | 角色卡宣称 EPUB 预览，与产品设计（只做导出，`A-PRV-M-T-01 §4bis/§4ter`）冲突；见 §7 |
| 未知/不支持 | 明确错误态 + 本地打开 | 可用 |
| Markdown 嵌入组件 | `EmbeddedComponentPreview`（Markdown 文档内 iframe） | sandbox 分级、脚本按文档/引用临时授权、16MB/128 会话上限；缺 source/origin 校验（HTML 组同类风险，仅记录） |

### 4.2 工具栏闭环率

- 交互控件约 20 个（随模式增减）：编辑草稿/打开草稿、刷新、格式转换、打印、本地打开、缩放 ±/预设/重置/适应、旋转、放映、批注/脚注/备注开关。
- **真闭环**：除打印外的全部回调都有真实落点；导出走 `prv.export`，草稿走 `edDraft`，本地打开走 `prv.open_external`。
- **假闭环**：打印 + 「存储为 PDF」（同一 `onPrint`）。
- **能力缺失（相对角色卡）**：无统一搜索；无 PDF 页导航；`PreviewToolbarPageNav` 类型存在但通用工具栏未消费（docx/pptx 用各自底栏）。不是「假按钮」，是**未实现**。
- **测试盲区**：`PrvToolbar.test.tsx` 27 例中 **0 例打印**；无 ODS、无 EPUB、无真实媒体解码、无 PDF 翻页。

### 4.3 只读与安全

- 未发现写盘副作用：预览命令集为 `prv.preview/media_src/table_data/open_external/open_url/list_open_apps/print`，`prvRuntime.test.ts:40-52` 专门断言「无原地写命令」。
- 路径守界：统一 `resolve_active` → `resolve_in_workspace`；组件预览额外 canonicalize + `starts_with(workspace_root)`；媒体只授权单文件 asset scope。
- 风险点：
  - `PrvPanel` 打印（功能，不是安全）。
  - `TablePreview` 全量渲染：后端上限 5000×256，前端 `sheet.rows.map` + 每行 `colCount` 单元格（`TablePreview.tsx:98-105`），最坏 128 万 DOM 单元格 → 主线程卡死/内存尖峰。**P1 性能边界**。
  - CSV BOM（P2）。
  - 音视频编码覆盖未按 WKWebView 做能力探测（P1 验证缺口）。

### 4.4 PCG（产品能力注册表）

- `CAP-PREVIEW-OUTPUT` 仅 4 个 variant：缓存/本地打开、工具栏自适应、PPTX 只读、PPTX 放映导出；formats 只覆盖 docx/xlsx/pptx/pdf。
- **未登记**：图片、音视频、TIFF、EPUB（导出虽实现但无独立 variant）、CSV/TSV/ODS、嵌入组件预览、通用打印/存储为 PDF。
- `VAR-EDIT-TEXT-LINE-BLOCKS`：`support: partial`，验收明写「格式专项保存重开证据需要补齐」，validations 为空。
- `VAR-AGENT-TEXTUAL-DIFF`：`support: partial`，system_validation = **blocked**。
- 全局：34 variants 中 **system_validation passed = 0**（pending 32 / blocked 2）。自动化绿不能表述为系统验证通过。

---

## 5. 治理与测试基线

1. **工作树当前不绿**：`governance:audit` exit 1，根因是并行改动 `scripts/clean_artifacts.mjs` 未被任何 Scope 覆盖；另有 15 条 TERM orphan warning。不是本组改动，但会阻断任何 READY/合入声明；需对应 Scope Owner 或 SYS 处理。
2. **ED 前端基线红**：ED 677 用例中本轮可复现 6 failed；其中 2 个属本组（同一根因），4 个属 DOCX/共享对象矩阵。测试治理脚本只校验「文件数/用例数」，不校验通过率，所以 `test:governance` 仍绿——这正是需要人工区分「基线锁定」与「基线健康」的地方。
3. **新增测试的基线纪律**：修 P0-2/P0-3/打印时必须新增断言。建议优先并入既有 `it`（`EditorCore.test.tsx`、`PrvToolbar.test.tsx`、`edRuntime.test.ts`），若新增独立 `it`，在交付报告精确报数并由 SYS 同步 677 基线；禁止私改 `scripts/test_governance.test.mjs`。
4. **PCG 证据过期**：`VAR-PRV-CACHE-LOCAL-OPEN` 的「PDF 缓存落盘」与实现不符；`VAR-EDIT-MARKDOWN-SAFE-SAVE` 的 acceptance 只写「子集语义等价」，未覆盖规范化/源码保护边界；PRV variant 的 `formats` 漏多数预览格式。属 GOVERNANCE_CHANGE，需登记后由 SYS 协审。

---

## 6. 分阶段建议（比例与风险匹配）

### 阶段 0 · 止血与基线转绿（约 1–2 人日）
- 修 P0-2：BlockId 回填打系统 meta / 高亮 dispatch 延后至 load settled；保留 #4/#5 并加「带会话重挂载」回归。
- 通报 #1/#2/#3/#6 的归属方（DOCX/对象矩阵），由对应组修；本组不越界。
- 与 SYS 对齐 `scripts/clean_artifacts.mjs` 的 Scope 归属，恢复 `governance:audit` 绿。

### 阶段 1 · P0/P1 功能止血（约 3–5 人日）
- PRV 打印改 `printCurrentWindow()` + 四模式测试；真机验证 WKWebView 打印与「存储为 PDF」。
- 文本/Markdown 保存竞态：写盘后比较 `sessionVersion`/`contentHash`，若已前进则保持 dirty 并返回「已保存上一版本」；补并发回归（对齐 DOCX 用例）。
- PlainText 保活：按 path 保留实例（隐藏而非卸载），或引入与 PPTX/HTML 相同的 keep-alive 容器；补撤销栈/滚动回归。
- TablePreview 虚拟化或把上限降到可承受范围（如 2000×100），并补大表测试。
- CSV BOM 剥离。

### 阶段 2 · 体验与底座升级（约 5–8 人日）
- Markdown 保真策略落地：至少补尾换行、CRLF、表格对齐/空行、setext 的确定性规则与测试；若产品要求字节保真，需改增量 patch 模型（大改，先立项）。
- Markdown 代理工艺提示扩展（frontmatter/公式/嵌入组件/源码保护/编辑边界），与 HTML 27 行对齐；补 `replace_block` 的 Markdown E2E。
- diffCore 增加块级回滚协议（`rollbackBlockDraft` 或 patch 逆操作），TXT/HTML/MD 逐步接入。
- 统一查找替换/内联输入/缩放/只读条沉淀评估：当前各宿主各自实现，重复但不阻塞；先抽「查找替换面板」与「内联确认」两种高频件。
- 大文本打开上限与性能预算（读盘、CodeMirror、FNV、每键 updateContent）。

### 阶段 3 · 治理与真机验收（约 3–5 人日）
- PCG 补 variant：image/audio/video/tiff/csv/tsv/ods/embedded/print；补 `VAR-EPUB-EXPORT`；修正 PDF 缓存过期描述；为每个 variant 建 system validation 卡。
- 真机矩阵：WKWebView 打印、媒体 codec（ogg/webm/flac/aac/heic）、ODS 样本、10/50MB 文本、IME、外部软件往返（Markdown 在 VS Code/Obsidian 重开、TXT 在编辑器重开）。
- 人类裁决 EPUB 范围与 Markdown 保真口径后，再更新角色卡与设计文档。

---

## 7. 需要人类裁决 / 未解决项

1. **EPUB 范围冲突**：角色卡把 EPUB 列为 PRV 预览；设计文档明确「只做导出、不做阅读器」。建议保持导出-only 并修正角色卡；若要阅读器，需新 REQ/G2/G3。
2. **Markdown 保真口径**：接受「语义等价 + 规范化」还是要求「未改区间字节保真」？前者补测试与文档即可，后者需要新 Codec 架构，成本量级不同。
3. **预览搜索/PDF 翻页**：是否纳入 v1？PDF 可依赖 WKWebView 原生查看器；若要应用内统一工具栏，需新增控件与测试。
4. **红测试归属**：4 个 DOCX/对象矩阵失败由谁修、何时修；`clean_artifacts.mjs` 的 Scope 归属。
5. **PCG 基线**：新增预览能力 variant 与 system validation 卡由 SYS 统一登记；本报告只给缺口清单，不改注册表。
6. **未验证声明**：本报告未运行 Rust 测试、未启动 Tauri、未做真机媒体/打印/IME/大文件验证；相关结论均标为静态或待真机。

---

## 8. 覆盖边界（诚实声明）

- **深读**：`editorHostRegistry`、`fileFormats`、`edStore` 关键段、`edSessionAdapter`、`edService` 保存/Save All、`Editor.tsx` 装载/脏态/源码/保存分支、`markdownCodec` 全量、`PlainTextEditor` 全量、`PrvPanel`/`PrvToolbar`/`TablePreview`/`EmbeddedComponentPreview`、`prvService`、`diffCore/types+coordinator+hostRegistry`、`prv` Rust 关键路由。
- **抽检**：Outline/Unsaved/Review/Paste/assist/commands/timing/bench（未逐行读完，未发现 P0，但不宣称已穷尽）。
- **未做**：Rust `cargo test`、真实 Tauri 运行、媒体解码/打印/IME/大文件真机、Agent `propose_edit` 端到端、外部软件往返、性能基准。
- **并行隔离**：未读取/评判 XLSX/PPTX/HTML 业务实现；仅只读引用 Workbench 挂载逻辑与格式表。

---

## 9. Task Runtime Report（紧凑版）

```markdown
## Task Runtime Report — ED-CORE / Markdown / TXT / PRV 零改动摸底审计

task_type: DOC_ONLY
governance_phase: VALIDATION
final_state: READY

changed_files:
  - 无（报告写入 /tmp/ed-audit/ED-CORE-2026-12-08.md，未写入仓库）

validation:
  - npx tsc --noEmit # passed（exit 0）
  - 目标 Vitest（ED/PRV 11 文件） # failed（6 failed / 399 passed；2 个属本组，4 个跨组）
  - ED/PRV 扩展 Vitest（22 文件） # failed（6 failed / 561 passed）
  - npm run test:governance # passed（ED=30/677，PRV=3/40）
  - npm run governance:audit # failed（WORKTREE_CHANGE_UNOWNED: scripts/clean_artifacts.mjs，非本组改动）
  - npm run product:audit # passed（system_validation passed=0 / pending=32 / blocked=2）
  - Markdown 往返探针（/tmp） # passed 运行；12 可解析样本均成功序列化，字节等价 0/12
  - 打开即脏探针（/tmp） # 复现；调用栈定位至 BlockId 回填 → onUpdate → markDirty

unresolved_items:
  - governance:audit 红：scripts/clean_artifacts.mjs 未被并行 Scope 覆盖
  - 4 个 DOCX/对象矩阵红测试归属待确认
  - EPUB 范围、Markdown 保真口径、预览搜索/翻页范围待人类裁决
  - 未做 Rust 测试与真机 WKWebView/媒体/IME/大文件验证
```

---

*报告完。所有行号以 HEAD 3b6961e0 为准；[实测] 与 [静态] 已在正文区分。*
