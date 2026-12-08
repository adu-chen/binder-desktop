# Binder PPTX 演示文稿全栈能力摸底与 DOCX L3 对标审计

> **审计基线**：`feat/ag-action-engine-v2` @ `ceb00b5d`（2026-12-07 17:36:34）
> **审计方式**：纯只读源码级静态审计（read / grep / git show），**未运行任何构建或测试**，未修改仓库任何文件
> **并行边界**：工作树唯一脏文件 `src-tauri/src/ed/xlsx_session/data_ops.rs` 属并行 XLSX 专项，未读取、未评判
> **证据等级**：`[实测复核]` = 主审员逐行重读；`[静态审计]` = 四路维度审计员定位、主审抽检；所有条目均附 `file:line`
> **审计日期**：2026-12-07

---

## 0. 一页纸总览

### 0.1 核心基线数据

| 指标 | 实测值 | 说明 |
|---|---|---|
| 后端 Rust | 12,768 行 | `pptx_session.rs` 8,031 / `pptx_agent.rs` 2,053 / `pptx_routes.rs` 1,976 / `pptx_validator.rs` 556 / `pptx_template.rs` 152 |
| 前端 TS/TSX | 12,446 行 | `PptxRibbon.tsx` 4,067 / `PptxEditor.tsx` 1,531 / `SlideCanvasStage.tsx` 1,167 / `pptxSlideRenderer.tsx` 1,142 … |
| 合计（本清单） | **25,214 行** | 与指令估算 25,436 相差 222 行（口径差异，无实质影响） |
| `PptxOp` 算子 | **40** 种 | `pptx_session.rs:402-633`；旧文档「33 种」已过时 |
| 前端 op kind | 40 种，**39 可触达** | `import_slide` 无调用方且线协议不匹配（`docServicePptx.ts:212` vs `pptx_session.rs:527`） |
| Rust 测试 | **45** 个（agent 7 / routes 3 / session 30 / validator 5 / template 0） | 旧文档「27 个」已过时 |
| 前端 PPTX 专测 | **1** 个专文件（`pptxP0.test.ts` 3 例）+ 7 个混合套件 | 无 Ribbon 控件枚举测试、无 Agent 回路测试 |
| Ribbon 控件位 | 165 处（137 `<button>` + 16 `<summary>` + 12 `<input>`），约 72 处落 `PptxOp` | 假按钮极少，缺口主要是「能力本身缺失」 |
| 预设形状覆盖 | **54 / 187** | `pptxPresetShapes.ts:52-311` |
| 图案填充覆盖 | 8 / ~48 | `pptxSlideRenderer.tsx:584-622` |
| 验证器硬检查 | 12 类 | `pptx_validator.rs:244-439` |

### 0.2 七问实证裁决表

| # | 问题 | 裁决 | 关键证据 |
|---|---|---|---|
| 1 | 新建 `.pptx` 后能否直接编辑？ | **否**（新建即只读原件） | `doc.create_pptx` 产出 `deck.pptx`（`action_providers/mod.rs:1041-1061`）；`isPptxEditable` 只认 `.draft.pptx`（`docService.ts:578-580`）；格式表 `hostOnlyInDraftForm:true`（`fileFormats.ts:154,377`）`[实测复核]` |
| 2 | Diff 是否真正统一到 `logical_state_preview`？拒绝是否会误伤？ | **未统一；会误伤** | 新表 `pptx_review_ops` 为真源，但旧表 `pptx_review_operations` + `de.propose_pptx/de.repropose_pptx` 仍注册且 `COALESCE` 可读（`de/routes.rs:1636-1651`）；拒绝按**整回合字节快照**恢复（`pptx_agent.rs:855-885`），不失效兄弟卡，且随后重载从磁盘重建会话（`pptx_routes.rs:1124-1155`）`[实测复核]` |
| 3 | 后台/未打开 Tab 的脏 PPTX 是否被 Save All / 关闭守卫覆盖？ | **覆盖（前提是会话已载入）**，但存在更严重的旁路问题 | `supportsHeadless:false` 只排除「无头逻辑态加载」；脏 PPTX 经 `listExternalDirtyPaths()` 进入 Save All（`edService.ts:1180-1184`）与关闭清点（`closeService.ts:69-84,219-235`）`[实测复核]`。真正问题：**切标签页卸载编辑器 → 关闭 Rust 会话 → 重开从磁盘载入 → 未保存编辑丢失、Save All 撞会话不存在**（`Workbench.tsx:490-492`、`PptxEditor.tsx:398-406`、`docServicePptx.ts:353-355`）`[实测复核]` |
| 4 | OOXML 保存链路是否会损包/触发修复弹窗？验证器是否真门禁？ | **主编辑器路径安全；Agent 后台路径不安全** | 保存前 `validate_pptx_bytes` 硬门禁 + `Session::open` 自检 + 磁盘 SHA 冲突检测 + 临时文件原子改名（`pptx_routes.rs:1379-1424`）`[实测复核]`；但 Agent 后台 accept 仅 `Session::open` 即 `fs::write`（`pptx_agent.rs:904-935`），**绕过验证器与草稿护栏** `[实测复核]`。另有 4 个重建型算子在丢失 `xmlns:*`（§1.2） |
| 5 | Ribbon / 画布多少真实可用 vs 假接线？ | **多数真实，少量空壳** | 165 控件位中约 72 直接落 `PptxOp`；确认空壳/失真：`输出 PDF`=`window.print()`（`PptxRibbon.tsx:1063`）、`cloud` 形状无实现回落矩形（`pptxPresetShapes.ts:309`）、`centerObject("v")` 死分支（`:909-923`）、切换/动画只落盘不播放 |
| 6 | 从零做 10 页商业 PPT 的真实瓶颈？ | **读盲 + 回合提前封口 + 诊断/视觉自检缺失** | 读回执无版式/母版/主题色/图表数据/表格网格/段落 run（`pptx_agent.rs:1290-1353`）；`finalize` 默认 `true` 首批即封回合，第二批必 `DE_PPTX_TURN_SEALED`（`:1377-1380,534,404-411`）`[实测复核]`；`needsSelfHeal` 对 PPTX 从不置位，`ui_audit_layout` 的 PPTX 选择器在生产代码中无对应属性（`layoutAuditProbe.ts:593`） |
| 7 | 对 DOCX 2.0（L3）的客观成熟度？Top 5 P0？ | **L1.5**（局部 L2） | 评分卡见 §0.3；Top 5 P0 见 §6.1 |

### 0.3 对 DOCX L3 的成熟度评分卡（L0 未建 – L1 可用 – L2 稳定 – L3 标杆）

| 子域 | 定级 | 依据（摘要） |
|---|---|---|
| DOC / OOXML 引擎 | **L2** | 真外科字节补丁（非重序列化）+ 原子写 + 硬验证器；但 4 个重建型算子丢命名空间、删页不回收孤儿部件、原生图表无内嵌 workbook、无「改版式」算子 |
| PRV 预览 | **L2** | 与编辑器共用同一渲染器，母版/版式/占位符继承链、主题色变换、custGeom 深；但预设 54/187、箭头不画、图表数据标签/次轴丢弃、SmartArt 只读 |
| ED 编辑交互 | **L1.5** | 单对象拖拽/缩放/旋转/吸附/层级真实；缺对齐分布、多选整体变换、run 级富文本格式、表格画布内点选编辑、无标签页保活 |
| DE Diff 审阅 | **L1** | 双表双路由并存、拒绝按回合整包回滚、⌘S 全量自动接受、归属列 NULL、定位锚不可靠 |
| AG 代理编排 | **L1** | 无一等工具、读模型盲、`finalize` 提前封口、诊断近死、无视觉自检 |
| WS / SYS 基础设施 | **L1.5** | 草稿派生/只读预览齐；但草稿护栏仅前端、保存按「当前活动工作区」解析路径、会话泄漏、新建即死路 |
| 测试覆盖 | **L1** | 45 个 Rust 单测偏算子矩阵；Agent 调度/封口/诊断零测试；前端仅 1 个专文件 |

---

## 1. 维度 A：OOXML 引擎、会话状态机、验证器与文件身份

> 证据等级：默认 `[静态审计]`；带 ★ 者为主审 `[实测复核]`。

### 1.1 XML 写法：确为外科字节补丁

- `parse()` 只记录节点 `outer_span/inner_span` 字节区间与 `attrs`，不做树重序列化（`pptx_session.rs:984-1064`）；落笔走 `patch` / `patch_node_text_unchecked` / `set_start_tag_attr`（`:1758-1825`）。全文件无 `quick_xml::Writer`，仅 `ZipWriter`（`:259`）。未知节点、未知属性可原样保留。
- **反向例外**：4 处「按 attrs 重建整个元素」会丢 `xmlns:*` 与未知命名空间属性（`parse()` 主动丢弃 xmlns：`:1004-1006,1030-1032`；`canonical()` 输出 `{uri}local`：`:24-42`）：
  - `op_replace_picture` 重建 `<a:blip>`（`:5157-5181`）
  - `op_set_text_style` 重建 `<a:bodyPr>/<a:pPr>/<a:rPr>`（`:2458-2468,2501-2542,2602-2647`）

### 1.2 包结构与关系完整性

| 操作 | 更新部件 | 风险 | 证据 |
|---|---|---|---|
| 加页 | slide+rels、presentation、pres-rels、Content_Types | 低（版式 rel 由参考页复制） | `:3757-3788,3692-3755` |
| 复制页 | slide 原样、rels 重建、图表+`embeddings/*.xlsx` 深拷贝、备注复制 | **备注页 back-rel 仍指向源页**；rel 目标解析失败被静默跳过 | `:3790-3859,4662-4716` |
| 删页 | `p:sldId` + rel + slide/rels + 无主备注 + CT | **media/chart/embedding 及其 CT 变孤儿** | `:3861-3906,4444-4456,4525-4539` |
| 插图 | media、CT Default、slide rels、`<p:pic>` | SVG 只写 `asvg:svgBlip`，无栅格回退 | `:2780-2856` |
| 插表 | 仅 slide XML（inline `a:tbl`） | 无 `a:tableStyleId` | `:3029-3098` |
| 插图表 | chartN.xml、CT、slide rels、graphicFrame | **无 `c:externalData`/内嵌 workbook** → PowerPoint 不可改数 | `:3584-3652` |
| 改版式 | **无此能力** | `PptxOp` 无 layout 算子，全仓零命中 | `:402-633` |
| 跨稿导入 | 复制闭包 + CT + 注册 | 备注静默丢弃；硬编码 `rId999` 可撞 | `:4828-4915` |
| 写备注 | notesMaster/notesSlide/CT/rels | 不写 notes→slide 反向关系 | `:3938-3951,4013-4040` |

### 1.3 验证器：真实门禁，但有明确盲区

- 覆盖面（`pptx_validator.rs:244-439`）：ZIP 可解析、1 万条目上限、路径穿越、64 MiB/256 MiB 预算、重名条目、解压、全部 XML 良构（256 层深）、4 个核心部件、`sldIdLst` 非空、presentation rels 目标存在、`sldId@r:id` 可解析、slide rels 的 `r:id/r:embed` 全部可解析、`grpSp` ≤64 层与 ≤1 万形状、CT Override/Default 覆盖。
- 门禁点：`route_pptx_save_session` 在**任何磁盘写入之前**调用（`pptx_routes.rs:1379-1388`），随后 `Session::open` 自检（`:1389`）、磁盘 SHA 比对（`:1399-1410`）、临时文件原子改名（`:1412-1424`）。★
- 未覆盖：slideMaster/slideLayout/theme/notesSlide 的 rels 闭包；孤儿部件与孤儿 Override；`sldId@id` 唯一性；图表内部 rels；content-type 取值；`mc:AlternateContent`；任何 XSD 校验。且 `check_slide_structure_limits` 解析失败直接 `break`（`:72`），畸形页会静默跳过预算检查。
- **旁路**：Agent 后台 accept 只做 `Session::open` 即落盘（`pptx_agent.rs:913-931`）；`doc.create_pptx`、`doc.create_draft` 亦不经验证器（`action_providers/mod.rs:1055-1061`、`doc/routes.rs:149-159`）。★

### 1.4 会话、撤销与 IPC

- 模块虽单文件 8,031 行，但内部已按 `Package` / projection / patch / text / media / shape / table / chart / slide lifecycle / notes / import / validator 分区（详见 `:1-6009`），具备拆分目录子模块的条件。
- 撤销为**覆盖层快照**而非整包字节：`undo_stack: Vec<Package>`，`MAX_UNDO_DEPTH=64`（`:22,638`）；`Package` 只存 `changes/added/removed` 覆盖层并共享 `Arc<[u8]>` 源（`:72-80`），克隆成本低。★ 50 页含图估算：纯文本编辑约 MB 级；每步插大图则按图大小累加。
- **保存不清空撤销栈**：`save_snapshot(&self)`（`:837-839`），全文件无 `undo_stack.clear()`；⌘S 后 ⌘Z 可返回保存前内容并重新置脏。
- IPC 双通道：`doc.pptx_get_render_bytes` 返回**整包 ZIP 的 Base64**（`pptx_routes.rs:1306-1311`）；`doc.pptx_get_slide_parts` 只回受影响页 UTF-8 + 媒体计数（`:1314-1349`）。编辑器优先走 `getPptxSlideParts`（`PptxEditor.tsx:233`），失败回落整包（`:261`）；但保存后的刷新仍走整包（`edService.ts:1352-1355`）。

### 1.5 文件身份与生命周期（本维度最重）

- **新建即死路** ★：`doc.create_pptx` 只产出普通 `*.pptx`（`action_providers/mod.rs:1041-1061`），前端 `isPptxEditable` 要求 `.draft.pptx`（`docService.ts:578-580`），格式表又强制 `hostOnlyInDraftForm`（`fileFormats.ts:154,377`）→ 新建后点击是只读预览，必须再「创建编辑草稿」一跳。FileTree 的「＋→pptx」之所以正常，是它先把文件名改写成 `.draft.pptx`（`FileTree.tsx:541-546`）。
- **草稿护栏仅前端**：Rust 唯一拒绝点是 `is_readonly_native_office_target`（`workspace/routes.rs:1144-1156`），仅用于时间线恢复写盘；`doc.pptx_open_session` 接受任意 `.pptx`（`pptx_routes.rs:1129-1136`），`doc.pptx_save_session` 对 `managed.rel_path` 无后缀校验（`:1351-1427`）。★
- **保存用「当前活动工作区」解析路径**：会话打开时记录 `workspace_id`（`:1142-1148`），保存时 `resolve_active` 取活动工作区且**从不比对** `managed.workspace_id`（`:1398`）→ 重命名/移动/切换工作区后，⌘S 可能写到旧路径（重建文件）或另一工作区同名路径。重命名/移动只重绑 docx/xlsx 注册表（`workspace/operation.rs:542-543,849,3294-3295`）。
- **会话泄漏**：bpptx 的 `clearSession` 只清 JS store（`edService.ts:1343`），不像 bxlsx 那样关闭 Rust 会话；Rust 条目只靠编辑器卸载时的 `doc.pptx_close_session`（`PptxEditor.tsx:398-406`）。
- 格式登记：仅 `.pptx` 进入 PPTX 家族（`docService.ts:571-575`）；`.ppt/.ppsx/.potx/.pptm` 未登记，`resolveOpenMode` 对未知扩展回落 `"edit"`（`fileFormats.ts:373`），宏格式可能被送进富文本宿主。

### 1.6 维度 A 缺陷

**P0**
1. 切换工作区/重命名后保存到错误路径（`pptx_routes.rs:1398`，无 `workspace_id` 比对）。
2. Agent 后台 accept 绕过验证器与草稿护栏直接落盘（`pptx_agent.rs:904-935`）。

**P1**
3. 4 个重建型算子丢命名空间/未知属性（`:5157-5181,2458-2647`）。
4. 复制页的备注 back-rel 指向源页（`:4700-4710`）。
5. 保存后记账晚于不可逆改名：`rename`→`seal_and_accept_on_save`→`record_save_node` 任一失败即磁盘/会话失配（`:1424-1457`）。
6. `doc.create_pptx` 身份死路；`.pptm` 等未登记。
7. `doc.create_draft` 用 `fs::copy` 且先 `remove_file`，无验证无原子性（`doc/routes.rs:149-159`），与 `doc.pptx_create_draft` 两套实现并存。

**P2**
8. 删页不回收孤儿部件；原生图表仅缓存不可改数；`op_set_geometry` 重建 `<a:xfrm>` 丢 `flipH/flipV`；跨稿导入丢备注；SVG 无栅格回退；`render()` 体积按中央目录声明值统计（`:247`）。

---

## 2. 维度 B：渲染保真、画布交互与 Ribbon/Inspector

### 2.1 渲染器同构与状态交接

- 预览与编辑器**共用同一渲染器**：`PptxPreview.tsx:12` 与 `SlideCanvasStage.tsx:8` 同引 `PptxSlideView`（`pptxSlideRenderer.tsx:1080`）。编辑器以非交互底图渲染（`interactive={false}`，`SlideCanvasStage.tsx:660-667`），命中框来自 Rust 投影（`:764-992`）。
- **预览→编辑无状态交接**：升格打开的是另一个 `.draft.pptx` 标签（`PrvPanel.tsx:186-194` → `edDraft.ts:55-62`），编辑器固定从第 0 页、默认缩放起步（`PptxEditor.tsx:101-103`）；`pptxNavStore` 双方都写、宿主都不读（仅 `Workbench.tsx:97` / `OutlinePanel` 读）。

### 2.2 保真矩阵（摘要）

| 能力 | 判定 | 证据 |
|---|---|---|
| 母版/版式背景与占位符继承 | 支持 | `parse.ts:213-236,394-441`；`pptxSlideRenderer.tsx:1130-1133` |
| `schemeClr` tint/shade/lumMod/lumOff/satMod/hueOff/alpha | 支持 | `color.ts:233-300` |
| 渐变 / 图案 / 图片填充 | 部分 | `pptxSlideRenderer.tsx:45-54,550-583`；图案 8/48（`:584-622`） |
| 预设形状 | 部分 54/187 | `pptxPresetShapes.ts:52-311`；未知回落矩形 `:309` |
| custGeom | 支持 | `parse.ts:410-414`；`pptxSlideRenderer.tsx:523,636-661` |
| 连线/箭头 | 部分：线画了，**箭头不画** | `parse.ts:599-609` 解析；渲染器无 `marker` |
| normAutofit / spAutoFit | 支持 / 缺失 | `parse.ts:3142-3149`；`types.ts:358` 存而不用 |
| 中英混排 run | 支持 | `pptxSlideRenderer.tsx:134-208` |
| 项目符号/多级编号 | 部分 | `:294-332`；`lvl*20` 缩进近似（`:351`） |
| 表格合并/边框/样式旗标 | 部分 | `:832-850`；编辑后不重算 banding |
| 原生图表 | 部分 | `pptxChartRenderer.tsx:149-211`；**数据标签、次轴、轴标题、gapWidth 全丢**（`chart.ts:174-188,71` 零引用） |
| 图片裁剪/透明/圆角 | 支持 | `:714-760` |
| 阴影/发光/旋转/翻转 | 渲染支持，编辑缺失 | `:502-549,706-712` |
| SmartArt / 公式 / 音视频 | 只读 / 缺失 / 仅海报 | `:982-1029`；无 OMML；`parse.ts:1024-1032` |

### 2.3 控件清点（165 控件位 / 约 72 落 op）

| 页签 | 控件 | 真实 op | 真实 IPC/OS | 仅前端态 | 空壳 |
|---|---|---|---|---|---|
| 顶栏 chrome | 12 | 0 | 6 | 5 | 1（输出 PDF） |
| 开始 | 37 | 28 | 7 | 2 | 0 |
| 插入 | 10(+36 格) | 7 | 0 | 3 | 0 |
| 设计 | 5 | 5 | 0 | 0 | 0 |
| 动效 | 4 | 4 | 0 | 0 | 0 |
| 放映 | 4 | 1 | 2 | 1 | 0 |
| 审阅 | 9 | 0 | 8 | 1 | 0 |
| 视图 | 13 | 0 | 0 | 13 | 0 |
| 形状格式(上下文) | 15 | 13 | 0 | 2 | 0 |
| 图片格式(上下文) | 5 | 5 | 0 | 0 | 0 |
| 表格设计(上下文) | 14 | 13 | 0 | 1 | 0 |
| 图表设计(上下文) | 6 | 4 | 0 | 2 | 0 |

确认空壳/失真：输出 PDF=`window.print()`（`PptxRibbon.tsx:1063-1069`→`PptxEditor.tsx:1455`）；`cloud` 无实现（`:2304`）；`centerObject("v")` 死分支（`:909-923`）；切换/动画仅落盘不播放（`SlideshowOverlay.tsx:151-165`）；标尺为硬编码刻度（`SlideCanvasStage.tsx:670-730`）；图表插入用固定演示数据（`PptxRibbon.tsx:838-842`）。

### 2.4 八大交互场景

| 场景 | 判定 | 要点 |
|---|---|---|
| ① 对象操控 | 部分 | 框选/拖拽/8 向缩放/旋转/吸附/层级真实；**多选整体变换只动主对象**（`SlideCanvasStage.tsx:814-826`）；**对齐分布、锁定隐藏缺失** |
| ② 文本编辑 | 部分 | 画布内 `<textarea>` 纯文本（`:884-922`），IME 有 composition 守卫（`:892-899`）；**无 run 级选区格式**；手术式 `replace_text_run` 仅单 run 内生效（`textEditMath.ts:79`） |
| ③ 表格/图表 | 部分 | 画布无单元格命中，靠检查器手输行列号（`SlideInspectorDrawer.tsx:16-20,39-67`）；合并/拆分/底纹真实；**图表类型不可切换** |
| ④ 页面管理 | 部分 | 缩略图拖拽排序真实（`SlideThumbnailRail.tsx:218-233`）；**按版式新建、分节缺失**；隐藏/备注真实 |
| ⑤ 剪贴板/快捷键 | 部分 | 对象剪贴为内存单条，重建后仅保留填充/描边（`PptxEditor.tsx:487-565`）；**⌘C/⌘V 未绑定**；外部图片粘贴、格式刷缺失；微调 1pt/10pt 真实 |
| ⑥ 放映/输出 | 部分 | 翻页/演讲者视图/激光笔有；**画笔缺失、切换与动画不播放、隐藏页仍放映**（`PptxEditor.tsx:1495-1505`，`SlideshowOverlay` 无 hidden 过滤）★；PDF/PNG 导出缺失 |
| ⑦ 无头/Save All/关闭守卫 | 见 §0.2 第 3 问 | Save All/关闭**覆盖**；**切标签即丢编辑** |
| ⑧ 标尺/网格/查找替换 | 部分 | 标尺装饰性；网格不参与吸附；查找只跳首个命中，替换为整对象粒度（`PptxEditor.tsx:1288-1390`） |

### 2.5 维度 B 缺陷

**P0**
1. 切标签页丢未保存编辑 + Save All 会话失联（§0.2-3）★。
2. 隐藏页仍参与放映 ★。

**P1**
3. `cloud` 形状名不副实；4. 箭头不画；5. 切换/动画不播放；6. 图表标签/次轴/轴标题丢失；7. 输出 PDF 名不副实；8. 预览→编辑无页码/缩放交接；9. 多选整体变换错误；10. 对齐分布/锁定隐藏缺失；11. 表格画布点选编辑缺失。

**P2**
12. 预设 54/187、图案 8/48；13. 标尺/网格装饰性；14. 查找替换粒度粗；15. 检查器用输入值替代点选；16. 撤销可跨保存（产品语义待定）。

---

## 3. 维度 C：DE Diff 审阅模型、双表双路由与数据安全

### 3.1 统一性：部分统一，双轨仍在

- 新卡真源为 `pptx_review_ops`（migration 25，`db/mod.rs:538-548`），前端只调 `doc.pptx_agent_*`（`lib.rs:274-280`）。
- 旧表 `pptx_review_operations`（migration 23，`:519-526`）与 `de.propose_pptx / de.repropose_pptx` 仍注册（`lib.rs:285-286,345`），前端零调用但 `de/routes.rs:1636-1651` 仍 `COALESCE` 读写 → **旧表存量卡可见但 `resolve_card` 只查新表**（`pptx_agent.rs:797-816`），UI 无法裁决也无法关闭。
- `pptx_agent.rs:4` 注释把新表标成 Migration 23，实际 25，文档已漂移。

### 3.2 拒绝语义：整回合字节恢复（数据丢失链）

逐步字节流（`pptx_agent.rs`）：

1. 回合首批前抓 `pre_turn_bytes`，键为 `(workspace, turn, relPath)`（`:414-441`）。
2. 卡片冲突检查只拦「同对象/同页结构」（`:170-209`），不同页或同页不同对象可并存。
3. 拒绝任一卡：取该回合 `pre_turn_bytes` → `restore_snapshot_bytes` **整包替换**（`:855-872`；`pptx_session.rs:896-904`）★。
4. 只更新本卡状态（`:874-877`），**不做兄弟卡失效/supersede**。
5. 前端随即 `setReloadToken`（`PptxEditor.tsx:293-299`）→ 重开 effect 调 `openPptxSession`（`:358-395`）→ 路由**永远从磁盘新开会话**（`pptx_routes.rs:1124-1155`）并 `closePptxSession(prevSid)`（`:371`）→ 内存恢复与 undo 栈一并作废 ★。

**裁决**：
- (a) 两张卡并存时拒绝卡 1 → **卡 2 已应用内容一并消失，且卡 2 仍可被「接受/⌘S」记为已生效**。
- (b) AI 提案后手工编辑 → **拒绝即抹掉手工编辑**；无 journal、无 rebase（PPTX 侧无 xlsx 式事务日志）。
- (c) ⌘S 时存在 pending 卡 → **静默全量自动接受**（§3.3）。

> `deService.ts:991` 注释「原子恢复 pre_turn_bytes」与净效果不符：实际是「丢弃全部未保存会话内容并重载磁盘」。

### 3.3 ⌘S 语义：无校验的批量接受

- `route_pptx_save_session` 写盘成功后调 `seal_and_accept_on_save`（`pptx_routes.rs:1429-1430`，返回值被 `let _` 丢弃）。
- 该函数把该文件**全部** `pending` 且属于 `pptx_review_ops` 的卡置 `accepted / effect_status='saved'`（`pptx_agent.rs:213-235`）★，不按回合、不校验 `after_content` 是否真在写入字节里。
- 后果：即使卡内容已被拒绝恢复或重载清掉，⌘S 仍记账为成功 → **丢失被记录成已保存**。

### 3.4 归属与四面计数

- `pending_diffs` 写入走 `diff_apply::persist_diff`，列清单不含 `chat_session_id / turn_id / task_run_id`（`diff_apply.rs:96-111`）→ PPTX 卡三列恒 NULL；仅 `pptx_review_ops.turn_id` 有值，且 `list_cards` 不回传。
- 四面口径：
  - AgentPanel DiffCard：`deStore.diffs`，注入依赖编辑器挂载或会话装载，元数据先到者胜（`addDiff` 只 append，`deStore.ts:409-411`）。
  - PptxEditor 审阅条：`list_cards`，含 expired 且渲染只取 1 张（`PptxEditor.tsx:1070-1073,1218-1224`）。
  - FileTree 徽标：只计 `state==="pending"`（`FileTree.tsx:39-72`）→ 与审阅条口径必然不等。
  - TaskRunDock：依赖 `sessionId`，PPTX 卡无 `sessionId` → **恒 0**（`TaskRunDock.tsx:80-92`）。
- 无重复累加（注入前查重），但**结构性漏计 + 口径分裂**并存。

### 3.5 定位与高亮

- `DiffCard` 定位 → `locateDiff` → PPTX 适配器按 `anchor.slideId/slideIndex` 切页、按 `shapeId` 选中，**无滚动**（`PptxEditor.tsx:157-205`）。
- 锚来源两路都坏：
  1. 服务端取锚把 `ops_json` 当对象，实为数组 → 恒 `slideIndex=0, shapeId=null`（`de/routes.rs:1763-1791`）。
  2. 前端从 summary 反推 `shapeId="{slidePart}::{shapeId}"`，与 `shapeId` 永不匹配（`deService.ts:382-393`）→ `anchor_lost`。
- 页序变化但 `slideId` 未命中时，直接用旧 `slideIndex`，仅做越界检查 → **静默定位到错页并返回成功**（`PptxEditor.tsx:176-189`）。

### 3.6 维度 C 缺陷

**P0**
1. 拒绝整回合回滚摧毁兄弟卡（`pptx_agent.rs:855-885`）★。
2. ⌘S 无校验全量接受并标 `saved`（`:213-235`；`pptx_routes.rs:1429`）★。
3. 接受不校验内容是否在会话中，仅按「文件是否打开」分支（`:888-902`）。
4. 拒绝后强制重载磁盘会话，销毁未保存编辑与 undo（`PptxEditor.tsx:358-395`）★。

**P1**
5. `promote_on_open` 只迁最新 1 张卡（`:1209-1210`），旧卡永不进会话。
6. 旧表僵尸卡可读不可裁决（`de/routes.rs:1636-1651`）。
7. 定位锚不可靠、无滚动、会谎报成功（§3.5）。
8. 归属三列 NULL、TaskRunDock 恒 0、四面口径不一。
9. 关闭标签不提示未决卡、不清 pending（`pptx_routes.rs:1467-1477`）。

**P2**
10. Migration 注释错误；`resolve_card` 测试/生产双实现；`list_cards` 不回传归属；`finalize_pending_turns_on_conn` 用 `unwrap_or_default()` 吞渲染错误（`:677,679`）。

---

## 4. 维度 D：Agent 编排、工具契约、视觉自检与文档/测试债务

### 4.1 读能力：结构完整但「布局盲」

`read_pptx_for_ag` 回执（`pptx_agent.rs:1290-1353`）包含：`relPath/revision/baseSha256`、画布尺寸 EMU、页数、每页 `slideIndex/slidePart/title/notesText/hidden/transition/backgroundHex`、每个对象的 `refId{slidePart,shapeId,creationId,groupPath,kind}`、`x/y/cx/cy/rot`、全文、`textDirection`、首 run 样式、填充/描边、表格旗标、能力列表、`objectHash`。

**缺失（直接导致盲排与算子不可构造）**：母版与版式列表/当前页版式引用、主题 `clrScheme` 色板与主题字体、占位符 `ph@type/@idx`、段落与 run 数组（段数/项目符号/级别/行距/逐 run 字号）、z-order 序号、图表类型与系列/分类/数值、表格行列数/列宽/单元格文本/合并区、图片原尺寸/裁剪、autofit 缩放、组合子对象、超链接。

### 4.2 写工具：40 种 kind 的「无参数口袋」

- 旧 Schema 声明 40 种 kind 但**零参数描述**（`bdocx_capabilities.rs:1254`，`additionalProperties:true`）；提示词生成 Schema 连 enum 都没有（`tool_registry.rs:3255-3267`）。★
- 40 种均实现；参数直到 serde 反序列化才报错（`pptx_routes.rs:355-362`）。
- **不可构造参数**：`set_chart_point.expectedValue`（读不到图表数值）、`set_table_cell.row/col/expectedText`（读不到表格网格）、`replace_text_run.paragraphIndex/runIndex`（读不到段落结构）→ 高价值非文本编辑必然硬失败。
- manifest 幽灵 kind：`import_slide_from_bytes`（实际线协议 `import_slide`，且前端参数为 `sourceRelPath`，后端要 `source_pptx_bytes`，双重不匹配）。
- **无「按版式建页」算子**：`add_slide` 只有 `insertAfterSlidePart`（`PptxOp::AddSlide` 定义）。

### 4.3 回合协议：`finalize` 默认封口（P0）

`execute_ag_slide_ops` 的 `finalize` 缺省 `true`（`pptx_agent.rs:1377-1380`）★；首批提交后即 `sealed=true`（`:534`），同回合第二批返回 `DE_PPTX_TURN_SEALED`（`:404-411`）。★ `finalize` 不出现在任何 Schema（`tool_registry.rs:3290` 还是 `additionalProperties:false`），模型无法合法关掉。模块头仍写「聚合多批次为一卡」（`:3`）。

**后果**：任何「6–8 批」生成计划在第一批后失败；与 manifest/提示词的多批建议直接矛盾。

### 4.4 回执与 Token

- 执行回执约 2.3 KB / 48 ops（≈590 token），后续批次重复汇报全回合 key（`:566-580`）。
- 读回执是大头：内容页对象约 633 字符；12 页 × 4 对象 ≈ 41 KB ≈ 10.3k token（其中静态 manifest 7.8 KB ≈ 2k）；20 页 ≈ 17k；无分页、无截断、`complete` 只是布尔。
- 无 PPTX 专属轮次上限，只有全局 `MAX_TOOL_LOOP_ROUNDS=150`（`turn_tool_loop.rs:2076`）。

### 4.5 诊断与自愈：链路存在但基本空转

`attach_slide_ops_host_diagnostics`（`turn_proposal_projection.rs:308-322`）→ `inspect_slide_ops_diagnostics`（`:253-306`）：

| 检查 | 状态 |
|---|---|
| `PPTX_INVALID_PAGE` | **死分支**（读 `op["page"]`，PPTX 算子无 page） |
| `PPTX_NEGATIVE_COORD` | 仅 x/y 生效，5/7 别名死 |
| `PPTX_TEXT_OVERLOAD` | 仅 `text/newText`，漏 `generate_outline_slides` 批量文本与表格单元格 |
| 溢出/重叠/越界/字号过小/对比度/空占位/坏图/单元格溢出/遮挡 | **全未实现** |

- 因唯一 error 检查是死的，`host_diagnostics_error_hint` 永不触发（`:215-224`）。
- `needsSelfHeal` 在 XLSX/HTML/DOCX 均有置位，**PPTX 从不置位**。
- `end_after_diff/proposed_diff/diff_events` 在 PPTX 分发分支完全不设（`turn_tool_dispatch.rs:393-421`）→ 早停与强制修复都不存在。

### 4.6 视觉自检

- `ui_audit_layout` 的 PPTX 分支靠 `[data-pptx-object],[data-object-id]`（`layoutAuditProbe.ts:593`），这两个属性**生产代码零生成**，只有测试夹具伪造（`systemRuntime.test.ts:437`）。
- `ui_capture_visual` 无 PPTX surface 契约（`services/surfaces/index.ts:22-30`），offscreen 路径显式排除 PPTX（`ui_tools.rs:203-220`）。
- 结论：**PPTX 没有可用的逐页多模态自检回路**，所谓自检只是 735 字节提示词里的一句建议（`resources/prompts/format/pptx.md:4`）。

### 4.7 两个 AI 入口的归属

- `PptxInlineAiPopover`：完整可用；走主会话 `startTurn`（`PptxEditor.tsx:612-634`），经 DE 卡路径，不直写。✔
- `PptxAiOutlineDialog`：AI 模式走 `startTurn`；**Markdown 直出模式直接 `applyPptxOps` 写入活动会话**（`PptxEditor.tsx:672-690`），无 PendingDiff、无 DE 审阅（可撤销）。属半旁路。

### 4.8 权限门禁

| 面 | Readonly | Standard | Autonomous | 缺口 |
|---|---|---|---|---|
| `doc.create_pptx` | 拒（`policy_engine.rs:227-239`） | S1 直执行 | 同 | — |
| `propose_edit(slide_ops)` | 拒（`tool_platform.rs:539-570`） | 允许，DE 卡 | 同 | **`ExplicitEditTargetSet` 被丢弃**（`tool_registry.rs:914-915`） |
| `doc.pptx_agent_*` | 无权限级 | 同 | 同 | 前端 ED 路径可直调，无档位约束 |
| `.draft.pptx` 约束 | — | — | — | **Rust 未强制**（`pptx_routes.rs:1062-1067`） |

### 4.9 文档漂移清单

| 文档声明 | 代码事实 |
|---|---|
| 审计报告「33 种 PptxOp」「25 个 Rust 测试」 | 40 种 / 45 个 |
| 「`generate_outline_slides`/`apply_deck_uniform_style` 未在前端暴露」 | Ribbon 已暴露（`PptxRibbon.tsx:2412,2589,2692`） |
| 「⌘K 局部修改尚未接线」 | 已接线（`PptxEditor.tsx:700-717`） |
| 「强制 `*.draft.pptx`，原件只读」 | Agent 写路径无强制 |
| manifest `import_slide_from_bytes` | 无此 kind |
| `pptx_agent.rs:3` 「聚合多批次」 | 首批即封口 |
| PCG 产品能力注册表 | **未登记任何 BPptx 编辑/Agent 能力** |

### 4.10 测试真空

Rust 45 个：agent 7 / routes 3 / session 30 / validator 5 / template 0。前端仅 `pptxP0.test.ts` 为专文件，其余 7 个为混合套件。

Top 5 真空：
1. `execute_ag_slide_ops` 与 PPTX 分发分支（`turn_tool_dispatch.rs:393-421`）零测试 → `finalize` 缺陷因此漏网。
2. 第二批次封口/幂等交互零测试。
3. `attach_slide_ops_host_diagnostics` 零测试；唯一诊断测试用的是**不存在的 kind `add_text` 与 `page`**（`turn_proposal_projection.rs:619-628`），只验证死分支。
4. 表格/图表算子与投影的端到端（读→算→写）零测试。
5. 真实 DOM 下的 PPTX 审计/截图零覆盖（夹具伪造属性）。

---

## 5. 能力矩阵（Ribbon + Inspector + slide_ops）

### 5.1 slide_ops 40 种（全实现，标注风险）

| 分组 | kind | 状态 |
|---|---|---|
| 文本 | `set_text` `replace_text_run` `set_text_style` | 有缺陷：多段被压平；run 索引不可读 |
| 媒体 | `insert_picture` `replace_picture` `set_picture_crop` | 可用；`replace_picture` 必传 Base64，token 昂贵 |
| 几何 | `set_geometry` `reorder_object` `group_objects` `ungroup_objects` | 可用；`set_geometry` 丢 flip |
| 形状 | `insert_shape` `set_shape_style` `delete_object` | 可用；`cloud` 名不副实 |
| 表格 | `insert_table` `add/delete_table_row` `add/delete_table_col` `set_table_cell` `merge/split_table_cells` `set_table_cell_style` `set_table_style_flags` | 实现完整；**读侧无网格，行列为盲猜** |
| 图表 | `insert_chart` `set_chart_point` | 插入无内嵌 workbook；改点需 `expectedValue`（读不到） |
| 页面 | `add_slide` `duplicate_slide` `delete_slide` `reorder_slides` `set_slide_notes` `set_slide_hidden` `set_slide_size` `set_slide_background` `set_slide_transition` `import_slide` | 可用；**无按版式建页**；`import_slide` 前端不可用 |
| 主题 | `set_theme_accent_color` `apply_deck_uniform_style` | 可用；只用到 accent1 |
| 生成 | `generate_outline_slides` | 可用；批量文本无诊断 |
| 动画 | `set_object_animation` | 落盘不播放 |

### 5.2 Inspector

- Properties：文本 blur 落 `set_text`（`SlideInspectorDrawer.tsx:598-616`）、文本方向双算子（`:546-596`）、表格快速编辑 11 控件全真实（`:9-229`）、图表单点编辑（`:231-328`）、受保护对象提示（`:651-667`）。
- Layers：选中 + 前后移（`:444,496-508`）。
- **缺失**：几何 x/y/w/h、字体、填充描边、裁剪、阴影、锁定隐藏、重命名、alt 文本。

---

## 6. 问题分级清单

### 6.1 P0（架构/丢数据/损包/红线）

| # | 问题 | 证据 | 性质 |
|---|---|---|---|
| **P0-1** | 切换标签页卸载 PPTX 编辑器 → 关闭 Rust 会话 → 重开从磁盘载入；未保存编辑丢失，`dirty` 残留导致 Save All 撞会话不存在 | `Workbench.tsx:490-492`；`PptxEditor.tsx:398-406`；`docServicePptx.ts:353-355`；`edService.ts:1349-1352` | 丢数据（常规操作） ★ |
| **P0-2** | 拒绝单卡按**整回合**字节恢复：摧毁同回合其他卡内容与用户手工编辑；随后强制重载磁盘会话，undo 一并销毁 | `pptx_agent.rs:855-885`；`pptx_session.rs:896-904`；`PptxEditor.tsx:293-299,358-395` | 丢数据/静默 ★ |
| **P0-3** | ⌘S 无校验地把该文件全部 pending 卡置 `accepted/saved`，不验证内容是否在写入字节中 | `pptx_agent.rs:213-235`；`pptx_routes.rs:1429-1430` | 丢数据被记账为成功 ★ |
| **P0-4** | Agent 后台 accept 直接写非草稿 `.pptx`，仅 `Session::open`，绕过 `pptx_validator` 与 `.draft.pptx` 红线 | `pptx_agent.rs:904-935`；对照门禁 `pptx_routes.rs:1379-1388` | 损包/红线 ★ |
| **P0-5** | `finalize` 默认 `true` 首批即封口，同回合第二批必失败；`finalize` 不在 Schema 中，模型无法关闭 | `pptx_agent.rs:1377-1380,534,404-411` | Agent 主链路不可用 ★ |
| **P0-6** | Agent 读回执缺版式/母版/主题/图表/表格/段落；`set_chart_point/set_table_cell/replace_text_run` 参数不可构造；无按版式建页算子 | `pptx_agent.rs:1290-1353`；`pptx_session.rs:402-633` | Agent 能力天花板 |
| **P0-7** | `doc.create_pptx` 产出普通 `.pptx`，前端判定只读 → 新建后必须再派生草稿；且 Rust 无草稿护栏 | `action_providers/mod.rs:1041-1061`；`docService.ts:578-580`；`pptx_routes.rs:1129-1136` | 身份/红线 ★ |
| **P0-8** | 保存按「当前活动工作区」解析路径，不与会话 `workspace_id` 比对 → 重命名/切工作区后写错路径 | `pptx_routes.rs:1398`；会话记录 `:1142-1148` | 丢数据/污染 |
| **P0-9** | 隐藏页仍参与放映 | `PptxEditor.tsx:1495-1505`；`SlideshowOverlay` 无 hidden 过滤 | 体验/正确性 ★ |

### 6.2 P1（关键能力与 Agent 体验）

- Diff：旧表僵尸卡可读不可裁决；`promote_on_open` 只迁 1 张；定位锚不可靠且无滚动；归属三列 NULL、TaskRunDock 恒 0、四面口径不一。
- OOXML：4 个重建算子丢命名空间；复制页备注 back-rel 指向源页；删页孤儿部件；原生图表无内嵌 workbook；保存后记账晚于改名；无「改版式」。
- 渲染：预设 54/187、箭头不画、图表标签/次轴/轴标题丢失、spAutoFit 缺失、切换/动画不播放、SmartArt 只读。
- 编辑：对齐分布、锁定隐藏、多选整体变换、run 级格式、表格画布点选、图表类型切换、分节、外部图片粘贴、格式刷、⌘C/⌘V。
- 输出：PDF/PNG 导出缺失，打印为 `window.print()`。
- Agent：诊断近死、`needsSelfHeal` 缺失、无视觉自检、通用 `propose_edit` 一等多义、无 `pptx_inspect`。
- 治理：`pptx_agent.rs` 0 `@GOV`、0 ADUS 行；PCG 未登记 PPTX；诊断测试只测死分支。

### 6.3 P2（精致度/性能）

撤销栈跨保存无「已保存」基线；删页不回收媒体；标尺装饰性；网格不吸附；查找只跳首个；检查器手输行列；标尺/缩放栏重复；`render()` 体积按中央目录声明值统计；`Package::render` 全量 ZIP 每次保存。

---

## 7. 分阶段升级路线图

> 标注：`[内部]` PPTX 专组可独立推进；`[跨模块]` 需与 SYS/DE/AG/WS 契约组先冻结接口。

### Phase 1 — 架构地基与 Diff/身份统一（P0 全清）

| 工作包 | 内容 | 归属 |
|---|---|---|
| 1.1 会话保活与身份 | `PptxEditor` 标签保活（对齐 XLSX `data-sheet-keepalive`）；或保存后再卸载；重开复用会话而非磁盘重建 | `[内部]` + `[跨模块]` Workbench 契约 |
| 1.2 拒绝语义重写 | 单卡级回滚：以「卡内 ops 的逆操作」或「按卡快照」替代回合整包；兄弟卡 rebase 或显式失效；拒绝后不销毁 undo | `[跨模块]` DE 状态机 + `[内部]` |
| 1.3 保存语义 | 明确「保存即接受」策略：仅接受内容确在写入字节中的卡；否则标 expired 并提示；禁止 `let _` 吞错 | `[跨模块]` DE + `[内部]` |
| 1.4 草稿红线下沉 | Rust 层强制 `.draft.pptx`（或显式 `allowOriginal`）；Agent 后台 accept 走 `validate_pptx_bytes` + 原子写 | `[内部]` + `[跨模块]` AG 工具契约 |
| 1.5 文件身份 | `create_pptx` 直接产出 `*.draft.pptx`（或返回可直接编辑的 draft）；`workspace_id` 保存比对；`create_draft` 单实现 | `[内部]` + `[跨模块]` WS 路径契约 |
| 1.6 双表收口 | 下线 `de.propose_pptx/de.repropose_pptx`；迁移旧表存量；补 `chat_session_id/turn_id/task_run_id` | `[跨模块]` DE 迁移 |
| 1.7 回合协议 | `finalize` 显式化并入 Schema；默认 `false`；提供 `finalize_turn` 收口；补封口/幂等测试 | `[跨模块]` AG 回合协议 |

### Phase 2 — 渲染保真与核心交互补齐

| 工作包 | 内容 | 归属 |
|---|---|---|
| 2.1 版式与母版编辑 | 新增 `set_slide_layout` / 按版式建页；读回执补版式列表与主题色板 | `[内部]`（算子）+ `[跨模块]`（读契约） |
| 2.2 图表 | 插入时生成内嵌 `.xlsx` + `c:externalData`；数据标签/次轴/轴标题/gapWidth；图表类型切换 | `[内部]` |
| 2.3 形状与线 | 补齐高频预设（目标 ≥120/187）；箭头 marker；图案映射扩充 | `[内部]` |
| 2.4 富文本 | run 级选区格式；段落/项目符号/行距面板；表格画布点选编辑 | `[内部]` |
| 2.5 多选与对齐 | 多选整体变换；对齐/分布；锁定/隐藏；分节 | `[内部]` |
| 2.6 输出 | 逐页 PNG/PDF 导出（走同一渲染器离屏）；打印样式表 | `[内部]` + `[跨模块]` Shell 导出契约 |
| 2.7 放映 | 切换与动画播放；隐藏页跳过；全屏 API；画笔 | `[内部]` |

### Phase 3 — Agent 智能制片与视觉自检闭环

| 工作包 | 内容 | 归属 |
|---|---|---|
| 3.1 一等工具 | `pptx_inspect` + `pptx_op_catalog` + `pptx_edit`（对齐 `docx_edit`），弃用 `propose_edit(slide_ops)` 多义入口 | `[跨模块]` AG 工具注册表 |
| 3.2 读模型 | 回执补版式/主题/段落 run/表格网格/图表系列/z-order/占位符；分页与截断 | `[内部]` + `[跨模块]` 读契约 |
| 3.3 诊断自愈 | 实现溢出/重叠/越界/字号/对比度/空占位检查；`needsSelfHeal` 置位；`end_after_diff` 接入；补测试 | `[内部]` + `[跨模块]` turn_loop |
| 3.4 视觉自检 | 逐页 `ui_capture_visual` surface；`ui_audit_layout` 真实 `data-pptx-object` 属性；多模态回灌 | `[跨模块]` SYS 截图 + UI 审计契约 |
| 3.5 制片编排 | 大纲→分页→母版→图文→表格→图表的分阶段计划模板；回合内连贯性预算 | `[内部]` prompt + 编排 |
| 3.6 入口收编 | AI 大纲的 Markdown 直出改为生成 pending 卡；两个 AI 入口统一走 DE | `[内部]` |

---

## 8. 审计边界与未验证项

1. 未运行构建/测试/应用；全部结论为源码静态推断，涉及运行时竞态（Tauri 事件顺序、`pptx-session-updated` 与重载时序）未实测。
2. 仓库缺 `pptx-preview-samples/` 真实样本（`pptx_routes.rs:1551` 测试会提前返回），未用真实商业稿验证「PowerPoint 修复弹窗」；命名空间丢失与备注 back-rel 的实际触发率未实测。
3. `pptx_review_operations` 旧表在真实用户库是否有存量行未验证（仅代码可读性证实）。
4. 未验证 `finalize:false` 能否穿过各 provider 的 strict schema（代码路径存在，未实测）。
5. 未验证 `[data-object-id]` 是否由动态属性/CSS-in-JS 注入（grep 零命中，但未穷尽）。
6. Token 估算为合成样本测量，非 provider 实际计费值。
7. 未读取并行 XLSX 脏文件 `src-tauri/src/ed/xlsx_session/data_ops.rs`，未评判其内容。

---

## 附：审计方法

- 四路并行只读审计（A 引擎/身份、B 渲染/交互、C Diff/并发、D Agent/治理），全部使用 read/grep/glob 与只读 `git` 命令。
- 交叉校验：同一事实至少两路独立取证（如 `isPptxEditable` 由 A 与我分别定位；`finalize` 由 C/D 独立发现）。
- 主审对 9 个 P0 中 7 个逐行复核（标记 ★），其余保留 `[静态审计]` 标注。

---

## SYS 系统契约组交叉复核附注（2026-12-07）

- **复核结论**：认可本审计报告全部 9 项 P0、核心架构定级（`L1.5`）与源码级证据链，可直接作为《Binder PPTX 全栈升级总规划（v1.0）》输入基线。
- **独立抽检复核项**：已直接复核 `src/shell/Workbench.tsx:491`、`src-tauri/src/doc/pptx_agent.rs:855-945,1377-1380`、`src-tauri/src/doc/pptx_routes.rs:1124-1155`、`src-tauri/src/ag/turn_tool_dispatch.rs:399-421`，P0-1/2/3/4/5/7/8 事实与行号均准确。
- **1 处事实勘误（§4.8 `doc.create_pptx` 权限表）**：`AG-XLSX-WP1-4A-PERM-GATE-01`（commit `765987db`）已在 `src-tauri/src/ag/policy_engine.rs` 为 `doc.create_pptx` 补齐 `Standard`（协作档）前置停泊确认卡门禁（`ParkedForDecision { escalation_from_s1: true }`）；故权限层剩余缺口收敛为 `pptx_edit` / `propose_edit(slide_ops)` 的 `ExplicitEditTargetSet` 强校验与 Rust 侧可编辑清单护栏。
