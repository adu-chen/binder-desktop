---
文档编号：BDOCX-ISSUE-STRUCTURED-EDIT-PROTOCOL-01
文档状态：A
负责模块：DOC
文档职责：BDocx 编辑协议由整篇 HTML 迁移到结构化投影的第一个纵向切片
上游约束：ADU.md、ADP.md、A-CORE-C-P-01、A-DOC-I-P-01、A-DOC-M-T-01
直接承接：doc.open_for_edit 只读结构化投影（S1 影子契约）
使用边界：不改 v1 HTML 字段、不改保存链、不切换会话真值、不改 Agent/Diff 载荷
变更要求：同步 DOC 接口协议变更记录、生成派生索引、留痕未闭合缺口
---

# BDOCX-STRUCTURED-EDIT-PROTOCOL-01

## 授权与 INTAKE

task_type: CODE_CHANGE；governance_phase: IMPLEMENTATION；status: READY。
人类授权原文：「按照建议进行」，并在本轮选择「A. 编辑器语义投影（推荐）」与「确认，按清单执行」。
本授权只承接 BDocx 编辑协议迁移的**第一个只读切片**，不继承主会话其他未提交改动
（工作区 `fix/docx-native-alignment` 上的 UI 外壳、懒序列化、修订同步等改动不属本 Scope，禁止在本任务中整理或回滚）。

Phase Gate：REQ-DOC-001/002/003 → BR-DOC-DATA-001/002/003 → DOC-CONVERT 与 DOC G2/G3 已存在；
本次不新增产品规则、不新增状态机、不改变 BDocx 双轨语义。

## 迁移总方案与本切片位置

目标方案：BDocx 编辑协议从「整篇 HTML」改为「带来源锚点的结构化文档 + 块级变更」。
四步：①定协议与能力声明 ②打通结构化开与存 ③一起切会话/Agent/Diff ④分开验收正确性与耗时。

本切片是第 ② 步的前置：**只读影子投影**。它不替换 v1，只把「编辑器需要的结构」以版本化数据形式
从 DOC 侧产出，供后续 TS 适配器与保存侧对齐；v1 `html` 字段与全部现有调用方行为不变。

### 本切片之前的事实基线（审计结论）

- `doc.open_for_edit` 返回 `{"format":"html","html":...}`；`doc.save_from_edit` 强制要求 `html`。
- 编辑器每次输入把整篇 TipTap 文档序列化为 HTML（`Editor.tsx` `getHTMLFromFragment`）。
- Rust 侧唯一块模型 `NormalizedTopBlock` 是**保存侧 IR**，使用 OOXML 单位（twips / half-pt），
  且为 `pub(super)` 内部类型。
- 编辑器侧段落属性是 **CSS 字符串**（`margin-left: 12pt`、`line-height: 1.5`、`font-size: 12pt`），
  由 `BlockIdExtension` 全局属性承载。
- 因此「结构化契约」必须选边：编辑语义（CSS 字符串）或 OOXML 单位。本次选编辑语义。

## 1. 用户可见症状

当前无直接用户可见症状（本切片不改变打开/保存行为）。
它消除的是一类结构性风险：打开/保存/会话/提案四处各自以整篇 HTML 为准，
每次输入都要同步序列化全文，且块身份、来源锚、版本只能寄居在 HTML 属性中。

## 2. 入口点

- 新增：`doc::native_docx::project_edit_document(&str) -> DocProjection`（`src-tauri/src/doc/native_docx.rs`）
- 接线：`route_open_for_edit`（`src-tauri/src/doc/routes.rs`），仅在请求显式要求时附加 `projection` 字段
- 前端：`openDocxForEdit`（`src/services/docService.ts`），可选请求参数与可选返回类型

## 3. 相关规则

- BR-DOC-DATA-002（样式与媒体往返保真 / 必需子集保留）
- BR-DOC-DATA-003（会话锚标记与来源索引）
- BR-DOC-DATA-001（纯 Rust 转换通道，本地不上行）
本次不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 4. 相关链路

DOC-CONVERT（打开方向：`docx → 编辑模型 → 编辑器`）。
不涉及 ED-EDIT → DE-DIFF → WS-SAVE（保存方向本切片不动）。

## 5. 生产者块

- `[BR-DOC-DATA-002-QUERY-DOC-DOC-CONVERT-209]` 位于 `src-tauri/src/doc/native_docx.rs`（新增）
- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-202]` 位于 `src-tauri/src/doc/routes.rs:101`（既有，打开路由）
- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-004/016]` 位于 `src-tauri/src/doc/edit_chain.rs`（既有，委托入口）

## 6. 消费者块

- `[BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-202]` 位于 `src-tauri/src/doc/routes.rs`（同一路由返回投影）
- 前端 `src/services/docService.ts` 的 `openDocxForEdit`（无 @GOV，属 ED/DOC 前端服务层，
  本切片只加可选类型与透传，不改变调用时序）

## 7. 路径上的空规则块

`units.rs`、`xml.rs`、`html.rs` 中的解析辅助为既有 UTIL / 内部实现，本次不新增 `rules: []` 块。
不新增 TRIAGE_REQUIRED 条目；不修改 `DOC_triage.md`。

## 8. boundary 假设

既有打开路由 `out=EditableHtmlWithStyleSubsetAndPageSetupAndDiskBaseline` 在本切片扩展为
「同一 HTML + 可选结构化投影」，`html`/`page_setup`/`baseline`/`style_report`/`media_base` 全部守恒。
未声明 `lifecycle_assumption=` / `document_snapshot=` 的块在本路径上不受影响。

## 9. 运行时假设

- 仍在 DOC 进程内同步执行，无外部依赖、无网络、无子进程。
- 投影是**纯只读**：不得读盘、不得物化媒体、不得改写 HTML、不得改变 `media_base` 授权。
- 未请求投影时，打开路径的返回体与耗时与现状一致（不额外解析一次 HTML）。

## 10. 疑似不变量破坏

- 风险一：投影解析复用 `parse_html_to_top_blocks`，若与保存侧解析分叉会产生两套真值。
  约束：投影只调用同一函数，不复制解析逻辑；测试断言二者同源。
- 风险二：把投影误当成已完整可取代 v1。约束：投影显式标注 `schemaVersion`，
  文档列出已知缺口（见「已知缺口」），且默认不返回。
- 风险三：在打开路径无条件解析造成大文档首帧变慢。约束：默认关闭，按请求开关开启。

未发现对 ED / AG / DE / WS 的不变量破坏：本切片不进入保存链与会话真值。

## 11. 验证计划

- [ ] `cargo test --manifest-path src-tauri/Cargo.toml --lib doc::`（投影一致性、稳定性、锚点守恒）
- [ ] `npm run test:plan -- --files [actual_changed_files]`
- [ ] `npm run test:related -- --files [same_actual_changed_files]`
- [ ] `npm run governance:generate`（新增 @GOV 块需刷新 ADUS）
- [ ] `npm run governance:audit -- --issue .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md`
- [ ] 手工核对：未请求投影时 `doc.open_for_edit` 响应形状与 HEAD 一致（字段集合不变）

## 契约形状（已确认方案 A）

投影是**编辑器语义**，不是 OOXML 单位，也不是 ProseMirror JSON：

```
DocProjection {
  schemaVersion: 1,
  blockCount: n,
  blocks: [ProjectedBlock]
}
ProjectedBlock {
  blockId?,        // 首次打开为 null：id 由编辑器装载时生成（沿用现状）
  docxIndex?,      // 来源索引；插入块无来源时为 null
  kind,            // paragraph | heading | blockquote | callout | listItem | table | coverPage | toc | protected | protectedText
  protected,
  headingLevel?, list?{kind,level}, style?{...}, runs[], table?
}
```

`style` 的字段与编辑器 `BlockIdExtension` 全局属性一一对应，值为 CSS 字符串
（`lineHeight: "1.50"`、`marginLeft: "12pt"`、`backgroundColor: "#FFE699"`、`borderBottom: "1px solid #CBD5E1"`），
与 `read.rs` 今天写进 HTML 的取值规则一致；单位换算沿用 `twips/20 → pt` 与 `half_pt → pt`。

## 已知缺口（本切片不闭合，后续增量）

1. 标题/副标题/Title 的 `color`/`font-size`/`font-family` 只存在于读取侧 `ParagraphProps`，
   保存侧 IR 未承载 → 投影暂不输出。若要闭合，需让投影改由 `read.rs` 原生产出（方案第 ② 步正题）。
2. 投影暂不输出内容指纹与 `contentHash`：跨端规范化规则与共享样例尚未定义，
   按方案要求不得先发布哈希再补规则。
3. `blockId` 由打开链 `block_backfill` 注入（`b_{时间戳}_{序号}`），每次打开重新生成、跨打开不稳定；
   投影原样透传、不重造 id，因此「重开后沿用同一身份」仍未解决（方案第 ③ 步的身份连续性议题）。
   `docxIndex` 是稳定来源索引，投影与保存回流的锚点都以它为准。

## S2：装载适配器与前后端共享契约样例

人类授权原文：「提交，继续下一步」（承接 S1 已提交结果，进入方案第 ② 步的装载侧）。

目标：证明「同一份文档，用 HTML 装载与用投影装载得到同一个编辑器文档」，这是把 HTML 从装载链上摘掉的判据。

- 新增 `src/services/edProjection.ts`：`projectionToDocJSON(projection)`，把投影映射为 TipTap 文档 JSON
  （段落/标题/引用/列表/表格/图片/公式/marks）。语义未知的块类型显式抛
  `ProjectionUnsupportedBlockError`，不静默降级。
- 新增共享契约样例 `src/services/__fixtures__/bdocx-projection-v1.json`：`{html, projection}` 成对，
  Rust 测试断言真实投影与样例逐字段一致，TS 测试断言 HTML 装载与投影装载的 `editor.getJSON()` 一致。
  两边共用同一份样例，避免各自维护标注。
- 已知不纳入本片等价验收：`blockId`（列表项在 IR 中只承载内层 p 的 id）、`layoutSection`（来自 pageSetup，
  不属于块投影）、封面/目录/受保护块（结构复杂，先 fail-closed）。

## S3：真实编辑器里的影子装载

人类授权原文：「继续下一步」（承接 S2 描述的 S3：在 Editor 装载时同时用 HTML 与投影建文档做对比）。

目标：在真实文档上收集「投影装载 vs HTML 装载」的差异，而不是只在样例上验证。

- 默认关闭（`binder.bdocxProjectionShadow=1` 开启），开启时才向 `doc.open_for_edit` 请求投影；
  关闭时装载路径、请求参数与耗时与现状一致。
- 影子比较在内容装载后异步执行：用投影适配器产出 JSON，与活动编辑器 `getJSON()` 比对；
  差异只记录（有界环缓冲 + 结构化告警），绝不改写文档、不阻塞首帧、不抛错到编辑器。
- 比较前做两类归一：图片 `src` 用稳定相对引用（`binderMediaSrc ?? src`）比较；
  忽略会话级 `blockId` 与版面 `layoutSection`/`layoutSectionEnd`（后者由 pageSetup 提供）。
- 差异报告含首个差异路径，便于逐条收敛到零差异后再切换默认装载。

## S4：补齐字段级缺口（标题行内样式、有序列表标记）

人类授权原文：「继续下一步」（承接 S3 后按方案 B 方向先补字段级缺口）。

目标：把真实文档影子采集最可能命中的字段缺口在 IR 层闭合，而不是等采集后再补。

- `NormalizedParagraph` 增加 `style_color` / `style_font_size_half_pt` / `style_font_family`
  与 `list_type` / `list_start`，由 HTML 导入侧填充；保存侧不消费这些字段，行为不变。
- 投影输出 `styleColor` / `styleFontSize` / `styleFontFamily` 与有序列表 `type` / `start`；
  适配器映射到编辑器同名属性。
- 共享样例扩充为「带行内样式的标题 + `type=a start=3` 的有序列表」，Rust 与 TS 两侧测试自动覆盖。

顺带修掉一个真实缺陷：适配器曾把有序列表的 `type` 直接展开到节点对象上，覆盖了节点自身的 `type`，
导致 TipTap 报 `Unknown node type: a`；已改为包在 `attrs` 内，并由等价测试守住。

## S5：读取侧原生产出段落块（HTML 与会话解耦的第一步）

人类授权原文：「继续」（承接 S4 后的 S5：让 read.rs 产出块结构，用双跑对照验收）。

目标：证明「不经整篇 HTML 也能得到同样的块结构」，为投影脱离 HTML 派生、最终让 HTML 离开打开链铺路。

- `read_paragraphs::render_paragraph_block` 直接从 `word/document.xml` 的 `w:p` 产出 `NormalizedTopBlock`；
  行内内容复用读取侧既有结构（`read_paragraph_children` → `NormalizedRun`），不重写行内解析。
- `read::read_docx_paragraph_blocks` 只覆盖段落；表格/封面/目录/受保护对象仍走既有渲染链，不伪造。
- 验收：`native_paragraph_blocks_match_html_derived_blocks` 对两套语料逐块比对原生块与「HTML→块」派生块。

为保持「切换装载路径时行为不变」，原生实现**刻意对齐了打开侧 HTML 的三处已知丢失**（均已注释）：
列表项除对齐外的块级样式、非标题段落的行内 color/font-size/font-family、超链接内的下划线与默认蓝色。
恢复这三处保真应作为独立变更，不在迁移中夹带。

## S6：原生表格块

人类授权原文：「继续下一步」（承接 S5 的 S6：表格是最后一个高频块）。

- `read_tables` 拆出 `parse_table_raw` / `resolve_table_columns` / `cell_rowspan`，
  HTML 渲染与块产出共用同一份解析；`render_table_block` 直接产出 `NormalizedTable`
  （colspan/rowspan/列宽/底纹/表头/单元格段落）。
- `read::read_docx_blocks` 取代只覆盖段落的版本，按文档顺序产出段落与表格。
- 双跑对照测试扩展到表格，并断言语料至少覆盖一个表格块（防「测试通过但没测表格」）。
- 单元格段落只保留打开侧 HTML 同样承载的对齐与底纹；其余块级样式仍按既有缺口对齐。

## S7a：原生封面与目录块

人类授权原文：「继续」（承接 S6 的 S7a：先做封面与目录，受保护对象另拆）。

- `sdt::render_cover_block`：复用 `cover_source` 的封面段落模型，产出 `CoverPage{title,subtitle,author,date}`。
- `toc::parse_toc` 从 `try_render_toc_sdt` 中抽出，HTML 渲染与块产出共用；`render_toc_block` 产出 `Toc{title,max_level,entries}`。
- `read::read_docx_blocks` 的 `w:sdt` 分派：先试封面，再试目录，都不是则留空给既有渲染链。
- 双跑对照语料增加「封面 + 目录 + 标题」文档，并断言三类块（表格/封面/目录）都至少覆盖一次。

## S7b-1 Task Runtime Report — 受保护对象结构外化

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/blocks.rs # 新增 ProtectedTextLayout/Line/Run，ProtectedText 增加 layout
  - src-tauri/src/doc/native_docx/protected_text.rs # 新增 render_layout（由 parse 产出）与 layout_from_html（提交侧对称反解）
  - src-tauri/src/doc/native_docx/html.rs # 受保护分支同时反解 layout
  - src-tauri/src/doc/native_docx/read_paragraphs.rs # 受保护段落产出 Protected/ProtectedText + layout
  - src-tauri/src/doc/native_docx/read.rs # 受保护表格、未知 SDT、公式段落与其余顶层对象的原生分派
  - src-tauri/src/doc/native_docx/patch.rs # 模式匹配补 `..`（保存行为不变）
  - src-tauri/src/doc/native_docx/tests.rs # 语料增加受保护对象文档，断言受保护块至少覆盖一次

validation:
  - cargo test --lib doc:: # passed（61 项）
  - cargo test # passed（547 + 5 + 4）
  - npm test（选择器定向 28 文件）# passed
  - npm run governance:generate # passed（@GOV 451）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

验收结论：受保护对象（文本框 / 修订+批注 / 受保护表格）在打开侧现在有与 HTML 完全等价的结构化版面；
双跑对照覆盖段落/表格/封面/目录/受保护对象/公式，且受保护块与表格、封面、目录一样有"至少命中一次"的断言。

保存链未改动：`patch` 仍消费 `edits`，本次只是让 `ProtectedText` 多带一份 layout（保存侧以 `..` 忽略）。

unresolved_items（S7b-1 新增）:
  - "图层已外化，但投影契约仍只暴露 protectedKind；S7b-2 需要把 layout 与 revisionModel 加进投影并由适配器映射。"
  - "受保护表格在打开侧整体是一个受保护对象，单元格内容不可编辑；原生分派已与之一致，未改变该语义。"


```yaml
task_type: CODE_CHANGE
allowed_files:
  - src-tauri/src/doc/native_docx/projection.rs
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/native_docx/blocks.rs
  - src-tauri/src/doc/native_docx/html.rs
  - src-tauri/src/doc/native_docx/read.rs
  - src-tauri/src/doc/native_docx/read_paragraphs.rs
  - src-tauri/src/doc/native_docx/read_runs.rs
  - src-tauri/src/doc/native_docx/read_tables.rs
  - src-tauri/src/doc/native_docx/sdt.rs
  - src-tauri/src/doc/native_docx/protected_text.rs
  - src-tauri/src/doc/native_docx/toc.rs
  - src-tauri/src/doc/native_docx/math.rs
  - src-tauri/src/doc/native_docx/tests.rs
  - src-tauri/src/doc/routes.rs
  - src/services/docService.ts
  - src/services/edService.ts
  - src/services/edProjection.ts
  - src/services/edProjection.test.ts
  - src/services/edProjectionShadow.ts
  - src/services/edProjectionShadow.test.ts
  - src/components/ed/Editor.tsx
  - src/services/__fixtures__/bdocx-projection-v1.json
  - scripts/test_governance.test.mjs
  - .governance/test-governance.json
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md
  - .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - .governance/active_scope.json
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - src/components/ag/**
  - src/components/de/**
  - src/components/prv/**
  - src/components/ws/**
  - src/components/shell/**
  - src/store/**
  - src-tauri/src/ag/**
  - src-tauri/src/de/**
  - src-tauri/src/ws/**
confirmation: YES
scope_reason: 人类本轮选择方案 A 并确认按清单执行；清单只覆盖只读投影的生产者、路由附加字段、前端透传、协议变更记录与派生索引。
```

## Expected Behavior

- `doc.open_for_edit` 未带 `projection: true` 时响应与现状逐字段一致。
- 带 `projection: true` 时额外返回 `projection`，其余字段不变。
- 投影对同一 HTML 幂等：连续两次产出完全相同；块数量、`docxIndex` 与 v1 HTML 顶层锚点守恒。
- 不改保存链、不改会话真值、不改 Agent/Diff 载荷。

## Validation Commands

```text
cargo test --manifest-path src-tauri/Cargo.toml --lib doc::
npm run governance:generate
npm run test:plan -- --files [actual_changed_files]
npm run test:related -- --files [same_actual_changed_files]
npm run governance:audit -- --issue .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md
```

## Task Runtime Report — BDocx 结构化投影第一切片

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY（附未闭合项；见 unresolved_items）
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/projection.rs # 新增：版本化投影契约与 HTML→投影转换
  - src-tauri/src/doc/native_docx.rs # 新增 mod、`project_edit_document` 与 @GOV QUERY 块
  - src-tauri/src/doc/native_docx/tests.rs # 新增 3 条投影测试
  - src-tauri/src/doc/routes.rs # open_for_edit 可选 projection 字段、边界说明、1 条路由测试
  - src/services/docService.ts # 投影类型、可选请求参数与透传
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md # 接口字段、边界说明、v1.18 变更记录
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 派生索引
  - .governance/active_scope.json # Scope Lock 机器可读镜像
  - .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md # 本 Issue Trace

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: REQ-DOC-001/002/003 → BR-DOC-DATA-001/002/003 → DOC-CONVERT 与 DOC G2/G3 均已在册；本切片不新增规则、链路或状态机。

mapping_chain:
  status: complete
  evidence: BR-DOC-DATA-002 → QUERY-DOC-DOC-CONVERT-209（native_docx.rs）→ routes 打开路由 → 前端 docService；测试 covers 指向既有规则。

test_impact:
  changed_files: 7 个（见 changed_files 前 7 项）
  direct_modules: CORE, DOC, ED, WS
  affected_modules: AG, CORE, DE, DOC, ED, PRV, SYS, WS
  selection: frontend-full + rust-full + governance:audit（选择器判定为共享配置或广泛影响，未缩量）

validation:
  - npx tsc --noEmit # passed（0 error）
  - npm test # passed（27 files / 730 tests）
  - cargo test --manifest-path src-tauri/Cargo.toml # passed（545 lib + 5 core_chain + 4 sm_broadcast）
  - cargo test --lib doc:: # passed（59 项，含本切片新增 4 项）
  - npm run governance:generate # passed（@GOV 块 444）
  - npm run test:plan -- --files [changed] # passed（选择器输出前已审阅）
  - npm run test:related -- --files [same] # passed（exit 0）
  - npm run governance:audit # passed（0 findings，0 warnings）
  - npm run governance:audit -- --issue … # failed（仅 "Issue Trace scope" 检查：19 个同工作区其他未提交文件不在本 Issue 的 allowed_files 内；非本切片文件）

stop_conditions:
  - 无

unresolved_items:
  - "Issue 级 audit 的 scope 检查被同工作区其他未提交改动阻断（19 个文件，均不属本切片）。解除需先处置那些改动的归属（提交或回退），本 Scope 内不得为其扩权。"
  - "标题/副标题/Title 的行内 color/font-size/font-family 未进入投影：数据只存在于读取侧 ParagraphProps，需投影改由 read.rs 原生产出（方案第 ② 步正题）。"
  - "内容指纹与 contentHash 未定义：跨端规范化规则与共享样例未落地前不发布哈希（方案第 ③ 步前提）。"
  - "blockId 由 block_backfill 每次打开重新生成，跨打开不稳定；身份延续规则仍待第 ③ 步解决。"
  - "TS 侧 projection→节点映射（装载适配器）与保存侧块级变更未实现，投影目前无消费者。"

## S2 Task Runtime Report — 装载适配器与前后端共享样例

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src/services/edProjection.ts # 新增：投影 → TipTap 文档 JSON 适配器（未支持块显式失败）
  - src/services/edProjection.test.ts # 新增：投影装载与 HTML 装载的等价验收
  - src/services/__fixtures__/bdocx-projection-v1.json # 新增：前后端共享契约样例（html+projection）
  - src-tauri/src/doc/native_docx/projection.rs # 图片宽高改为编辑器语义的 px 字符串
  - src-tauri/src/doc/native_docx/tests.rs # 新增样例一致性测试，调整宽高断言
  - scripts/test_governance.test.mjs # ED 前端测试资产 11→12、用例 274→276
  - .governance/test-governance.json # ED 前端测试文件预算 11→12
  - docs/00_core/A-CORE-C-R-01_ADUS.md # governance:generate 派生索引（测试资产 110 / 用例 1243）

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（28 files / 732 tests）
  - cargo test --manifest-path src-tauri/Cargo.toml # passed（546 lib + 5 core_chain + 4 sm_broadcast）
  - cargo test --lib doc:: # passed（60 项）
  - npm run test:governance # passed（29 项）
  - npm run governance:generate # passed
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0，选择器判为 npm test + tsc + 全量 cargo + audit）
  - npm run governance:audit # passed（0 findings，0 warnings）

验收结论：同一份文档用 v1 HTML 装载与用结构化投影装载，`editor.getJSON()` 完全一致
（标题/段落/marks/链接/颜色/无序与有序列表/表头 + 单元格底纹 + 列宽/图片）。这是「HTML 可以离开装载链」的第一份可执行证据。

unresolved_items（S2 新增）:
  - "投影未承载列表容器 id 与 layoutSection：列表项只带内层 p 的来源索引，版面分节仍由 pageSetup 提供。"
  - "封面/目录/受保护块在适配器中显式抛 ProjectionUnsupportedBlockError，尚未映射。"
  - "投影未承载公式只读标记与有序列表标记类型（type/start），等价验收样例暂不覆盖。"

## S3 Task Runtime Report — 真实编辑器影子装载比较

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY（自动化未覆盖装配点，见 unresolved_items）
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src/services/edProjectionShadow.ts # 新增：开关、归一比较、差异记录（有界 20 条）
  - src/services/edProjectionShadow.test.ts # 新增：等价/差异捕获/src 归一/忽略属性/开关 5 项
  - src/services/docService.ts # 投影进程内缓存与读取；打开时登记
  - src/services/edService.ts # 仅在影子开关开启时向 open_for_edit 请求投影
  - src/components/ed/Editor.tsx # HTML 装载后异步只读比较，不改文档、不阻塞
  - scripts/test_governance.test.mjs # ED 资产 12→13、用例 276→281
  - .governance/test-governance.json # ED 测试文件预算 12→13
  - docs/00_core/A-CORE-C-R-01_ADUS.md # 派生索引（测试资产 111 / 用例 1248）

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 737 tests）
  - cargo test # passed（546 + 5 + 4）
  - npm run test:governance # passed（29 项）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

unresolved_items（S3 新增）:
  - "Editor 装配点未被自动化覆盖：需要挂载完整编辑器并预置投影缓存；当前只验证了比较器本身与开关默认关闭。"
  - "尚未在真实文档上跑过影子采集：需要在应用内设置 localStorage binder.bdocxProjectionShadow=1 后打开 BDocx，观察结构化告警并按路径收敛差异。"
  - "投影缓存以 relPath 为键、进程内有效，重开覆盖；不是会话真值，不参与保存。"

## S4 Task Runtime Report — 字段级缺口闭合

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/blocks.rs # 增加 style_color/style_font_size_half_pt/style_font_family/list_type/list_start
  - src-tauri/src/doc/native_docx/html.rs # 从 open tag 填充上述字段；有序列表 type/start 逐层透传
  - src-tauri/src/doc/native_docx/projection.rs # 输出 styleColor/styleFontSize/styleFontFamily 与 list.type/list.start
  - src/services/docService.ts # 投影 list 类型补 type/start
  - src/services/edProjection.ts # 映射标题行内样式与有序列表属性；修正 type 覆盖节点 type 的缺陷
  - src/services/__fixtures__/bdocx-projection-v1.json # 样例扩充为带行内样式标题 + type=a start=3 有序列表

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 737 tests，计数未变，仅样例变严）
  - cargo test # passed（546 + 5 + 4）
  - cargo test --lib doc:: # passed（60 项）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

缺陷修正（由等价测试捕获）:
  - 适配器把有序列表的 `type` 标记直接展开到节点对象，覆盖了节点自身的 `type`，TipTap 报
    `Unknown node type: a`；已改为包在 `attrs` 内。没有这条等价测试，该缺陷会以「列表静默消失」的形式进入产品。

unresolved_items（S4 新增）:
  - "公式的 `data-math-readonly`（sourceReadOnly）仍不进投影。"
  - "嵌套有序列表的 type/start 已按各自 level 透传，但样例只覆盖单层。"

## S5 Task Runtime Report — 原生段落块与双跑对照

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/read_paragraphs.rs # 新增 render_paragraph_block（OOXML 段落 → 块 IR）
  - src-tauri/src/doc/native_docx/read.rs # 新增 read_docx_paragraph_blocks（只覆盖段落）
  - src-tauri/src/doc/native_docx/read_runs.rs # 暴露段落行内结构 + flatten_paragraph_children
  - src-tauri/src/doc/native_docx/blocks.rs # NormalizedTopBlock 增加 PartialEq（测试比较用）
  - src-tauri/src/doc/native_docx/math.rs # FormulaProjection 字段对 crate 可见
  - src-tauri/src/doc/native_docx/tests.rs # 新增原生块 ↔ HTML 派生块双跑对照

validation:
  - npx tsc --noEmit # passed
  - npm test（选择器定向 28 文件）# passed（688 tests）
  - cargo test # passed（547 lib + 5 core_chain + 4 sm_broadcast）
  - cargo test --lib doc:: # passed（61 项，含新增双跑对照）
  - npm run governance:generate # passed（@GOV 446）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

验收结论：两套语料（手工构造的复杂 docx + 生成的多元素 docx）上，原生段落块与「HTML→块」派生块
逐块相等；差异仅有行距 ±2 twips（HTML 只保留两位小数）与 block_backfill 注入的会话内 id。

为「切换装载路径时行为不变」而刻意对齐的三处打开侧丢失（均已在代码注释标明）:
  1. 列表项：HTML 只保留对齐，块级样式（样式 id/段距/缩进/底纹/行距）在打开链上本就丢失。
  2. 非标题段落：行内 color/font-size/font-family 只对标题写出，普通段落由样式表承担。
  3. 超链接内的下划线与默认蓝（0563C1）：HTML 由 `<a>` 承担呈现，不重复包裹。
三者都属于既有 HTML 表示的缺口，恢复保真应作为独立变更，不在迁移里夹带。

unresolved_items（S5 新增）:
  - "表格/封面/目录/受保护对象尚无原生产出，投影仍从 HTML 派生；S6 才可能让投影脱离 HTML。"
  - "行距的双跑对照只做 ±2 twips 容差，未定位具体舍入边界。"

## S6 Task Runtime Report — 原生表格块

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/read_tables.rs # 拆出 parse_table_raw/resolve_table_columns/cell_rowspan，新增 render_table_block
  - src-tauri/src/doc/native_docx/read.rs # read_docx_paragraph_blocks → read_docx_blocks（段落 + 表格）
  - src-tauri/src/doc/native_docx/read_runs.rs # 链接分支去掉未使用绑定
  - src-tauri/src/doc/native_docx/tests.rs # 双跑对照扩展到表格，并断言语料至少含一个表格

validation:
  - cargo test --lib doc:: # passed（61 项）
  - cargo test # passed（547 + 5 + 4）
  - npm test（选择器定向 28 文件）# passed
  - npm run governance:generate # passed（@GOV 447）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

验收结论：两套语料上，原生块（段落 + 表格）与「HTML→块」派生块逐块相等；
覆盖 colspan/rowspan/列宽/表头/单元格底纹与单元格段落。测试显式断言语料含表格，防止空跑。

unresolved_items（S6 新增）:
  - "封面（w:sdt cover）、目录（w:sdt TOC）与受保护对象仍无原生产出，是投影改接原生块的最后一组缺口。"
  - "受保护段落含修订编辑模型（ProtectedTextEdits），其结构目前由 HTML 反解，原生路径需要独立建模。"

## S7a Task Runtime Report — 原生封面与目录块

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/sdt.rs # 新增 render_cover_block（复用 cover_source）
  - src-tauri/src/doc/native_docx/toc.rs # 抽出 parse_toc，新增 render_toc_block，HTML 渲染改为消费同一份解析
  - src-tauri/src/doc/native_docx/read.rs # w:sdt 分派：封面 → 目录 → 既有渲染链
  - src-tauri/src/doc/native_docx/tests.rs # 语料增加封面+目录文档；断言表格/封面/目录各至少覆盖一次

validation:
  - cargo test --lib doc:: # passed（61 项，含既有封面+目录往返测试）
  - cargo test # passed（547 + 5 + 4）
  - npm test（选择器定向 28 文件）# passed
  - npm run governance:generate # passed（@GOV 449）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

验收结论：三套语料上，原生块（段落/表格/封面/目录）与「HTML→块」派生块逐块相等。
目录侧把解析从渲染函数里抽出来共用，避免 HTML 与块两条路径各写一份 SDT 解析。

unresolved_items（S7a 新增）:
  - "受保护对象（文本框/修订/批注）仍无原生产出，是投影改接原生块的最后一组缺口。"
  - "受保护段落的修订编辑模型（ProtectedTextEdits）目前由 HTML 反解，原生路径需要独立建模——S7b 的核心难点。"

## S7b 设计（受保护对象：为什么不能照搬前几片）

前三类块都是「OOXML → 结构 → 渲染」的单向关系；受保护对象不是：

```
OOXML ──parse()──> ProtectedText{lines, box_style} ──render()──> HTML
                                                        │
                                          submitted_text() ◀── 反解回 edits（保存侧真值）
```

现状有三个耦合点，任何一处单独改都会制造两套真值：

1. **保存侧真值来自 HTML 反解**：`ProtectedTextEdits{slots, decisions}` 是 `submitted_text(html)`
   从编辑器提交的 HTML 反解出来的。`decisions`（接受/拒绝修订）只存在于提交侧，OOXML 里没有。
2. **打开侧结构只活在字符串里**：`ProtectedText{lines, box_style}` 生成 HTML 后即丢弃，
   块 IR 只保留 `kind` 与 `edits`，投影因此只能拿到 `protectedKind`。
3. **编辑器节点属性面宽**：`protectedDocxObject` 需要 kind/locked/revisionId/decision/paperStyle/
   slot/textLayout/editLayout 等，只靠 `kind` 无法重建。

### 建议的落地顺序（每步都可单独验收）

**S7b-1（结构外化，不动保存链）**
- 块 IR 增加 `ProtectedTextLayout{ box_style, lines[{align, runs}] }`，
  `runs` 为 `Text{slot,text,style}` / `Locked{kind,text,style,revisionId?}`；
- 打开侧：`protected_text::render_layout()` 由 `parse()` 直接产出（复用同一份模型）；
- 提交侧：`html.rs` 从受保护 div 反解出同样的 layout，保证两条路径可比；
- 验收：双跑语料加入「文本框 + 修订/批注 + 受保护表格」文档，逐块比对 layout；
  `edits` 在比对中显式忽略（它是保存侧决策记录，打开时本就为空）。

**S7b-2（投影契约扩展）**
- 投影 `protected` 块增加 `layout` 字段与 `revisionModel` 标记；
- TS 适配器把 layout 映射为 `protectedDocxObject` + 行/run 子节点，撤销当前的 fail-closed。

**S7b-3（保存侧切换，最后做）**
- `patch` 的修订写回改为消费 layout + decisions 的合并结果，`submitted_text` 退役；
- 需要单独的保存重开回归（含 `data-docx-revision-decision` 的接受/拒绝往返）。

### 不做什么

- 不在 S7b-1 里改动 `submitted_text` 与 patch 行为：保存链保持现状，避免「打开契约」与
  「保存真值」同时变动而无法归因。
- 不把 `decisions` 放进打开侧：它属于用户裁决，不能从 OOXML 推导。

## S8 Task Runtime Report — 投影改接原生块

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/read.rs # 抽出 block_for_element；新增 docx_bytes_to_edit_html_with_projection（一次读取，块解析用独立指标实例）
  - src-tauri/src/doc/native_docx/projection.rs # 新增 project_blocks（由块 IR 直接投影）
  - src-tauri/src/doc/native_docx.rs # 新增 docx_to_edit_html_with_projection 门面，导出 DocProjection
  - src-tauri/src/doc/edit_chain.rs # 新增 docx_to_edit_with_projection
  - src-tauri/src/doc/routes.rs # 请求投影时走一次读取入口，否则保持原路径
  - src-tauri/src/doc/native_docx/tests.rs # 抽出语料；新增「原生投影 == HTML 派生投影」验收
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md # v1.19 说明生产路径与 blockId 归属

validation:
  - cargo test --lib doc:: # passed（62 项，含新增 S8 验收）
  - cargo test # passed（548 + 5 + 4）
  - npm test（选择器定向 28 文件）# passed
  - npm run governance:generate # passed（@GOV 452）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed（0 findings）

验收结论：打开链在请求投影时只读取并解析一次 OOXML，同时得到编辑 HTML 与结构化投影；
原生投影与「HTML → 块 → 投影」逐字段一致（会话内 blockId 除外）。默认打开路径未变、耗时未变。

对既有描述的修正:
  - 早期记的「投影原样透传 block_backfill 注入的 blockId」不再成立：原生块不经 HTML，投影不含会话内 id；
    编辑器装载时自行生成，HTML 路径的 id 与投影不互通。已同步 A-DOC-I-P-01 v1.19。

unresolved_items（S8 新增）:
  - "投影仍不含内容指纹/哈希；跨端规范化规则与共享样例仍未定义。"
  - "受保护对象在投影里仍只有 protectedKind，S7b-2 才补 layout 与适配器映射。"

## S7b-2 Task Runtime Report — 受保护对象进入投影契约

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/projection.rs # 新增 ProjectedProtectedLayout/Line/Run，块输出 protectedLayout 与 revisionModel
  - src/services/docService.ts # 投影类型补充 protectedLayout/revisionModel 与子类型
  - src/services/edProjection.ts # protectedText → protectedDocxObject 子树；新增 pickPresentationStyle；fail-closed 集合收窄为 opaque protected
  - src/services/edProjection.test.ts # 失败关闭用例覆盖 coverPage/toc/protected，并断言 protectedText 可装载
  - src/services/__fixtures__/bdocx-projection-v1.json # 样例增加文本框受保护块
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md # v1.20 契约说明

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（737 tests；样例变严，计数不变）
  - cargo test --lib doc:: # passed（62 项）
  - npm run test:plan / test:related -- --files [changed] # passed（exit 0）
  - npm run governance:audit # passed

验收结论：文本框类受保护对象可由投影装载，且与 HTML 装载得到同一编辑器文档；
`paperStyle` 的白名单过滤在适配器内与 `ProtectedDocxObject.presentationStyle` 同规则，由等价测试守住。

fail-closed 集合从 4 类收窄为 1 类：
  - 仍不支持：受保护「非文本布局」对象（如受保护表格）——它只有降级文本，没有行/片段结构。
  - 已支持：封面、目录（S7a 契约 + 适配器）、protectedText（本次）。

unresolved_items（S7b-2 新增）:
  - "受保护表格等 opaque 对象需要在 IR 侧补 `fallback` 文本才能装载；当前装载侧失败关闭。"
  - "修订决策（accept/reject）仍只存在于提交侧，投影不带 decisions；装载出的修订节点 decision 为 null。"

## 影子采集可用性（S3 增强）

- `runProjectionShadowCompare` 记录后把最近报告挂到 `globalThis.__bdocxProjectionShadow`（最多 20 条），
  便于在开发者工具里一次性复制，而不是逐条翻告警。
- 开关 `binder.bdocxProjectionShadow=1` 在**每次打开文档时**读取；设置后重新打开文档即生效，无需重启应用。
- 该镜像只含报告（relPath / equal / diffs / capturedAt），不含文档内容；受限宿主下写入失败被忽略。

## 真实文档影子采集 · 第一轮（2026-11-13）

样本：4 份真实 BDocx（合同流程 / BDOCX 说明 / 边界报告 / 导出对比源）。
结论：比对链路在真实文档上可用；暴露出 6 类问题，其中 4 类当场修复，2 类需要契约扩展。

已修复（本轮）:
  1. 空 `alt`：投影输出 `""` 而 HTML 侧为 `null` → 空 alt 不再输出。
  2. 会话内 id 噪声：`tableId`/`imageId` 与 `blockId` 一样由装载时生成，比较器统一忽略。
  3. `marks` 差异不可诊断：比较器改为输出两侧 marks JSON。
  4. callout 归属错误：块级样式（margin/背景）被同时套到 callout 节点与内层段落，
     HTML 侧内层 `<p>` 只有对齐 → 内层段落只承接 docxIndex 与 textAlign；callout 增加 bgColor。

仍需处理（按优先级）:
  1. **封面/目录适配器未实现**（我的遗漏）：S7a 只把两者加进 Rust 契约，TS 侧仍 fail-closed。
     目录可映射（tocTitle/maxLevel/entriesJson）；封面不可——投影只保留 4 个字段值，
     丢失了封面行结构，需要契约扩展。
  2. **callout.paperStyle**：HTML 从 div style 取边框/内边距，IR 未承载 `callout_border_styles`。
  3. `$.content[5].marginLeft` 一类差异：疑似 callout/引用段落的同类归属问题，待下一轮确认。

## 真实文档影子采集 · 第二轮（2026-11-13）

样本：同 4 份文档重跑。差异从 6 条收敛到 1 条，且该条定位到根因后已修复。

残留差异根因：`$.content[0].content[0]: marks ... "color":"##FFE500"`
  - 原生读取侧把高亮色产出为大写带 `#`（`#FFE500`），HTML 派生侧为小写（`#ffe500`）；
  - 投影对 IR 值无条件补 `#`，于是原生路径变成 `##FFE500`。
修复：
  1. `flatten_paragraph_children` 统一把 highlight 转小写，与 HTML 派生路径一致；
  2. 投影新增 `hash_hex()`（先剥前缀再补一个 `#`），IR 里 `color` 无前缀、`highlight` 带前缀都能得到单 `#`。
加固：双跑语料与共享契约样例都加入「红字 + 高亮」段落，该类回归会被自动拦住。

仍未采集到的场景（下一轮补齐）:
  - 封面/目录文档（适配器仍 fail-closed，属已知缺口）；
  - 文本框 / 修订 / 批注；
  - 含缩放的图片；
  - 超长文档（>20 页）。

## 真实文档影子采集 · 第三轮（2026-11-13）

人类确认的范围调整：**批注不做**（Binder 的 docx 编辑不兼容批注）、**修订跳过**（不是原生修订，
而是与 Binder Diff 结合的新逻辑）、**文本框只能来自导入文档**（无插入工具，低优先）。
封面确认存在，且是当前唯一阻断项。

第三轮差异与处置:
  1. `adapter-invalid: coverPage` —— 封面适配器未实现（已知缺口，待决策）。
  2. `callout.paperStyle` ← 已修：
     - IR 增加 `callout_border_styles`；HTML 侧从容器 style 反解 border-*/padding-*，
       原生侧取 `ParagraphProps.callout_border_styles`；
     - callout 的左右缩进写在容器 div 上，HTML 侧此前未回填到段落，已补；
     - 投影新增 `callout.borderStyles`；适配器按 `Callout.paperStyle` 的 `": "`/`"; "` 拼接规则合成，
       注意与 `ProtectedDocxObject` 的 `":"`/`";"` 不同，`pickPresentationStyle` 已支持两种分隔符。
  3. `marks`（code + Consolas）与 `content[5].marginLeft` —— 待下一轮定位；
     比较器的 marks 差异已改为 `type(attrs)` 短签名，避免控制台截断。

封面契约的取舍（待人类确认）:
  - 封面在编辑器里是 `coverPage > coverLine*`，每行的 `presentation` 是 DOMOutputSpec 结构，
    由该行自己的段落 HTML 生成；投影当前只保留 title/subtitle/author/date 四个字段，行结构已丢失。
  - 选项 A：把每行 presentation 结构化进契约（工作量大，且本质是把行内 HTML 换个形状搬运）；
  - 选项 B：装载时按文档回退——投影含适配器不支持的块时，整篇回退 HTML 装载并记诊断。
    这样含封面的文档继续走旧路径，其余文档可先切投影；封面后续再补。

## 封面原生行模型（A-1 / A-2）

人类决策：封面走 **A**（行模型 = 段落，不做文本框），并要求顺带实现可编辑。

### A-1：结构

- 块 IR `CoverPage` 增加 `lines: Vec<CoverLine>` 与 `page_break`；
  `CoverLine { field?, editable, tag, style, text }`。
- 原生侧与 HTML 侧都产出同一组行：原生复用段落渲染器再拆解（过渡桥，保证与 HTML 同源）。
- 投影输出 `cover { pageBreak, lines[] }`；适配器合成 `coverPage > coverLine*`，
  `presentation` 由行模型生成，样式过滤与 `CoverPage.coverContent` 同规则（16 属性 / `prop: value` / `"; "`）。
- 结果：`adapter-invalid: coverPage` 消失，封面可被投影装载。

### A-2：可编辑

- 可编辑性判据从"是不是 4 个字段"改成"该行文本能否安全写回"（唯一 `w:t`）：
  渲染侧对所有此类行输出 `data-cover-editable="1"`，编辑器 `readCover` 不再要求 `field !== null`。
- 保存由"补丁 4 个字段"改为"按行补丁文本"：`patch_cover_page_sdt(raw, &[String])`
  按行序替换文本，样式与其余 XML 字节保留；行数不一致或行不可定位时显式拒绝。
- 新增测试：含非字段行（第 5 行）的封面 → 编辑该行 → 保存 → 重开，文本落盘且 Title 段
  `<w:b/>`/`<w:sz w:val="56"/>` 仍在；既有封面往返测试改为编辑标题行文本。

### 边界

- 只支持**文本编辑**：`coverLine` 是 `content: "text*"`，行内富文本会被拍平，
  因此不做样式编辑也不承诺行内混合格式。
- 多 run 的行（无法唯一定位文本）保持锁定，不做静默丢弃。
- 封面写回仍是"原 SDT 内文本补丁"，不整块重生成——避免破坏导入文档的封面设计。

## A-3 设计（封面样式可编辑）与前置条件

A-3 与 A-1/A-2 不同：它同时要改**编辑器节点模型**与**保存写回**，且两者必须同批上线，
否则会出现"能改样式但存不回去"的中间态。

### 必然要动的两处

1. **coverLine 节点模型**
   - 现状：`content: "text*"` + `marks: ""` + `presentation`（白名单 DOM 树）。
   - 目标：`content: "inline*"`（允许 marks）+ 段落级 attrs（textAlign/段距/行高/字体字号颜色）；
     `presentation` 由 attrs 与 marks 合成，或直接移除。
   - 影响：`CoverPage.ts` 的 `readCover`／`lineSpec`／nodeView 重写；工具栏需要把 `coverLine`
     纳入可格式化目标。

2. **封面写回改为"行级重生成"**
   - 现状：按行补丁文本（A-2），样式字节保留。
   - 目标：对每行解析成 `NormalizedParagraph`，与原始行 IR 比较：
     未变化 → 保留原始 XML 字节；变化 → 用 `generate_paragraph_ooxml` 重生成该段落。
   - 影响：`CoverLine` 需携带解析后的段落；`cover_source` 需暴露每段在 raw 中的字节范围；
     `patch_cover_page_sdt` 从"文本补丁"改为"按行替换/保留"。

### 保真边界

- 未改动的行字节保留；改动的行按我们的样式子集重生成——**行内未被建模的 Word 私有属性会丢失**。
- 这正是之前建议"按归属分治"的原因：Binder 生成的封面（`binder-cover-page`）可以安全重生成；
  Office 导入的封面重生成会改写原作者的设计。建议 A-3 只对 owned 生效，导入封面维持 A-2 的文本补丁。

### 前置条件（当前未满足）

工作区存在并行的文本框实现，且与本任务落在同一批文件
（`html.rs`/`patch.rs`/`write_blocks.rs`/`protected_text.rs`/`tests.rs`）与同一批 ED 文件；
前端当前 `tsc` 因该实现处于中间态而失败。A-3 需要先让工作区回到可编译、可提交的状态，
否则无法验证"改样式 → 保存 → 重开"的闭环，也无法给出可信的回归结论。

## A-3 Task Runtime Report — 封面样式可编辑

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

changed_files:
  - src-tauri/src/doc/native_docx/blocks.rs # CoverLine 增加 paragraph；CoverPage 增加 owned
  - src-tauri/src/doc/native_docx/sdt.rs # cover_source 返回归属；渲染输出 data-cover-source；新增 generate_cover_sdt_from_lines/cover_texts_unchanged
  - src-tauri/src/doc/native_docx/html.rs # 行内容解析为段落、解析 data-cover-source
  - src-tauri/src/doc/native_docx/patch.rs # 未改动→字节保留；owned→整块重生成；导入→按行文本补丁
  - src-tauri/src/doc/native_docx/projection.rs # 封面行输出 owned 与 runs
  - src/components/ed/extensions/CoverPage.ts # coverLine 改 inline* 并允许 marks；readCover 解析行内内容；新增 owned 属性
  - src/services/docService.ts / edProjection.ts # 契约字段与适配器映射
  - src/services/__fixtures__/bdocx-projection-v1.json # 样例封面改为 owned 且含粗体行
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md # v1.21

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 737 tests）
  - cargo test --lib（全量）# passed（550 项）
  - cargo test --lib doc:: # passed（64 项）
  - 新增断言：非字段行加粗 → owned 封面重生成后 `<w:b/>` 数增加、文本落盘
  - 新增断言：未改动封面 → document.xml 字节不变
  - npm run governance:generate / test:plan / test:related / governance:audit # passed

行为口径:
  - `owned=true`（Binder 生成）：行内可编辑且可加格式，保存整块重生成 SDT。
  - `owned=false`（Office 导入）：行内纯文本，保存按行补丁文本，样式与其他 XML 字节保留。
  - 未改动（所有行文本与原文一致）：整块字节保留，不做任何重写。

unresolved_items（A-3）:
  - "导入封面的行内格式不可编辑（避免能改但存不回去）；如需支持，需先决定导入封面的保真策略。"
  - "封面段落级样式（对齐/段距）在编辑器里仍不可改：coverLine 不是 textblock，工具栏未纳入。"

## 真实文档影子采集 · 第四轮（2026-11-13）

处置:
  1. `adapter-invalid: toc` —— 目录适配器未实现（上一轮只做了封面）。已补：
     IR `Toc` 增加 `refreshable`；投影输出 `toc.refreshable`；适配器生成 `tocBlock` 原子节点
     （tocTitle/maxLevel/entriesJson/generated/canRefresh）。共享样例加入目录块，等价测试覆盖。
  2. `textStyle(color="")+code` vs `textStyle(fontFamily="Consolas")+code` —— Color 扩展对未声明
     颜色的 span 解析出空串，适配器此前给 null。已改为空串默认，与编辑器一致。
  3. 代码块文本差异与「子节点数 211 ≠ 209」—— 信息不足（控制台截断）。比较器的文本差异改为
     「长度 + 首个差异窗口」，下一轮可直接定位；结构差异仍输出路径与子节点数。

待下一轮确认:
  - 代码块（`+code`）的文本切分是否与 HTML 路径一致（换行/hardBreak 表示）。
  - `智能炒饭机器人…商业计划书` 少 2 个顶层节点：疑似列表嵌套或受保护对象的归并差异。

## 真实文档影子采集 · 第五轮（2026-11-13）

处置:
  1. `highlight(color="#BAE6FD") ≠ "#bae6fd"` —— 大小写不一致。编辑器按 HTML 原文保留大小写，
     打开侧渲染的是大写，而 IR 归一化成了小写。改为 IR 两侧统一大写（html.rs 解析与原生 flatten）。
  2. `adapter-invalid: protected` —— opaque 受保护对象（图表/受保护表格等）此前 fail-closed。已补：
     IR 的 `Protected` 携带 `kind` 与 `fallback`；投影输出 `protectedKind`/`protectedFallback`；
     适配器生成 `protectedDocxObject`（`editLayout="locked"` + 降级文本）。
     打开侧对受保护表格渲染为空表体，因此其 fallback 与渲染结果一致为空串（不写类型占位标签）。
  3. 代码块文本差异（长度 123≠212，`\n` 与折叠空白）—— **未修，属行为差异而非缺陷**：
     HTML 路径把非 `<pre>` 里的换行折叠为空格，投影保留原始 `\n`。见下方决策点。

## 待决策：代码块空白

- 现状：同一段代码在 HTML 装载下换行被折叠（`y 9 | * 8 | ...`），投影装载下保留换行与缩进。
- 这不是投影的缺陷，而是 HTML 渲染链的既有丢失（ProseMirror 对非 `pre` 内容折叠空白）。
- 二选一：
  A. 让投影也折叠（行为中性，装载切换无感，但继续丢掉代码块换行）；
  B. 接受投影更保真（切换后代码块换行恢复，属于可见的行为改进）。
- **人类决策：选 B**（接受投影更保真）。投影不改；切换默认装载时把"代码块换行恢复"写进变更说明。
- 影子比较器对这类差异会持续报出；在切换评估中按"已知且已接受的行为改进"处理。

## 顶层节点数差异诊断增强

`子节点数 211 ≠ 209` 只给总数无法定位。比较器现在在同一处附上**顶层类型直方图差异**，
例如 `子节点数 211 ≠ 209（paragraph 180≠178）`，直接指出少的是哪一类节点。

## 列表合并缺陷（第五轮遗留，已修）

直方图定位：`子节点数 211 ≠ 209（bulletList 45≠43）`。
根因：相邻但**编号定义不同**的两个 `<ul>`，在投影侧被合并成一个列表。
IR 只带 `list_kind/level/type/start`，丢了 `num_id`；适配器无从判断"这是两个列表"。

修复：
- IR 增加 `list_group`（原生取 `w:numId`；HTML 侧由打开侧 `<ul|ol data-list-id="{numId}">` 反解）；
- 投影输出 `list.group`；适配器在**同层** group 变化处断开列表（嵌套列表不受影响）。

注：`data-list-id` 只用于打开与对照；编辑器序列化后该属性会丢失，但投影是打开时由原生块生成的，
不依赖会话 HTML，因此不影响投影正确性。

## 真实文档影子采集 · 第六轮（2026-11-13）

已收敛：`智能餐饮机器人…商业计划书` 在列表编号分组修复后 `equal: true`。

处置:
  1. 高亮大小写（`#ffff00` vs `#FFFF00`）—— 大小写取决于 HTML 原文，不存在"统一正确值"。
     移到比较器处理：mark 的十六进制颜色在比较时统一大写，语义相同不再算差异。
  2. TOC 条目 JSON 键序不同（`level,text,anchor,page` vs `anchor,level,page,text`）——
     适配器改为按 `parseTocEntriesJson` 的归一化规则重建（键序、层级裁剪、空文本过滤）。
  3. 标题缺 `tocBookmarks` —— IR 增加 `toc_bookmarks`（原生取段落书签；HTML 侧反解
     `data-docx-toc-bookmarks`），投影输出、适配器写回 `tocBookmarks`。
  4. 属性差异消息补上节点类型（形如 `$.content[5](paragraph).marginLeft`），
     为剩余的 `marginLeft: null ≠ "18pt"` 提供定位信息。

待确认: `01_原生DOCX只读预览_全要素样本` 还剩 `marginLeft: null ≠ "18pt"`（4 处），
下一轮由节点类型定位。

## 真实文档影子采集 · 第七轮（2026-11-13）

仅剩 `blockquote.marginLeft`（8 处，全在同一文档）。

根因：打开侧引用是 `<blockquote data-docx-index><p style=…>` —— 缩进等块级样式只写在内层段落上；
适配器把 `blockAttrs` 同时套到了引用节点与内层段落，于是引用节点多出 `marginLeft`。

修复：引用节点只承接 `docxIndex`，块级样式保留在内层段落（与 callout 的处理一致）。
共享样例增加带缩进的引用块，等价测试覆盖。

至此这批真实文档的差异：
- `02_BDocx直接编辑与双向保真` → equal
- `智能餐饮机器人…商业计划书` → equal
- `03_伪草稿误判边界_报告` → equal
- `01_原生DOCX只读预览_全要素样本` → 本修复后预期 equal
- `06_函数图像示范_象限示意` → 仅代码块空白（已按人类决策 B 接受）

## 真实文档影子采集 · 收敛结论（2026-11-13）

最终一轮：5 份真实 BDocx，`documents: 5 / equal: 4 / different: 1 / totalDiffs: 4`。

| 文档 | 结果 |
|---|---|
| 01_原生DOCX只读预览_全要素样本.draft.docx | equal |
| 02_BDocx直接编辑与双向保真.draft.docx | equal |
| 03_伪草稿误判边界_报告.draft.preview.draft.docx | equal |
| 04_纯Rust导出对比源.draft.docx | equal |
| 06_函数图像示范_象限示意.docx | 4 处，均为代码块换行（人类决策 B：接受投影更保真） |

结论：**除已接受的代码块空白外，这批真实文档上「投影装载」与「HTML 装载」等价。**
装载路径切换的前置条件成立；写入侧仍提交 HTML，本次切换只改"读"，不改"写"。

## S9 Task Runtime Report — 默认装载切到结构化投影

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY
issue_trace: .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md

人类授权：确认「默认开启 + 失败回退 HTML」「接受代码块换行恢复」「真实文档人工验收」。

changed_files:
  - src/components/ed/Editor.tsx # BDocx 装载优先走投影，异常回退 HTML；切换后影子比对改为与 HTML 解析结果比
  - src/services/edProjection.ts # 装载选项 resolveMediaSrc；图片同时写 src（显示地址）与 binderMediaSrc（稳定引用）
  - src/services/edProjectionShadow.ts # 装载开关/诊断（binder.bdocxProjectionLoadDisable）、runLoadedSnapshotShadow
  - src/services/edService.ts # 开启装载时也请求投影
  - src/services/__fixtures__/bdocx-projection-v1.json # 图片补 data-binder-media-src，贴合真实打开链
  - src/services/edProjection.test.ts # 新增媒体地址投影用例
  - scripts/test_governance.test.mjs # ED 前端用例 282→283

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 739 tests）
  - npm run test:governance # passed（29 项）
  - cargo test --lib # passed（550 项）
  - npm run governance:audit # passed（0 findings）

行为口径:
  - 默认：BDocx 装载用结构化投影；任何异常（适配器抛错/投影缺失）回退 HTML 并计数。
  - 应急：`localStorage.binder.bdocxProjectionLoadDisable = "1"` 强制回退 HTML，无需发版。
  - 诊断：`window.__bdocxProjectionLoad()` → `{used, fallback, lastReason}`。
  - 写侧不变：会话内容、版本、保存仍以 HTML 为准；本次只改"读"。
  - 影子比较保留：开关开启时，用 HTML 解析结果作参考与当前文档比对（切换后仍有效）。

unresolved_items（S9）:
  - "真实文档的打开/编辑/保存/重开与图片、表格、封面、目录的实际呈现需人工验收。"
  - "首帧与分页稳定时间的对比测量尚未执行（方案第 4 步）。"

## 切换后验收（2026-11-13）

`window.__bdocxProjectionLoad()` → `{used: 5, fallback: 0}`：五份真实文档全部走投影装载，无回退。

切换后影子比较（当前文档 vs HTML 解析）只剩两类差异:
  1. `06` 代码块换行（4 处）—— 已按决策 B 接受。
  2. `04` 边框颜色书写格式：`1px solid #CBD5E1` vs `1px solid rgb(203, 213, 225)` ——
     浏览器 CSSOM 归一造成的同色不同写法。已移入比较器：attrs 中的 rgb()/rgba() 统一转十六进制后比较。

## 切换后回归处置（2026-11-13）

| 报告 | 判定 | 处置 |
|---|---|---|
| 封面主标题样式丢失 | 切换引入（导入封面被按行内格式拆装） | 已修：导入封面按纯文本装载 |
| 保存卡死 | 未复现 | 计时器就位；后续一次保存正常 |
| 分页错乱（商业计划书） | **非本次切换引入**：置 `binder.bdocxProjectionLoadDisable=1` 用 HTML 装载仍复现 | 记录为独立问题；新增 `__bdocxLayout()` 与 `__bdocxPages()` 两个诊断 |
| 列表容器被补分节（白条） | 切换引入（`Number(null)===0` 误判） | 已修：仅处理非空锚点，含回归用例 |
| 表格上下移动/整表选中 | 待确认操作方式与环境 | 记录，待人类补充复现步骤 |

诊断入口:
- `__bdocxProjectionLoad()` → `{used, fallback, lastReason, blocks, sections}`
- `__bdocxLayout()` → 分节元数据与实际归属
- `__bdocxPages()` → 分页计划（页数/断点/末页填充）
- `__bdocxTiming()` → `{load.content, load.pagination, load.total, save.total}`

## 分页缝页码差异 · 处置结论（2026-11-13）

- 人类判定：**记录差异，暂定通过**，不阻塞结构化投影迁移。
- 记录文档：docs/01_modules/ED/docx/A-ED-X-R-04_分页缝页码错位情况说明.md
- 已确认事实：同一 docx 在只读预览按 Letter（816×1056 @96dpi）渲染、在编辑器按 A4（794×1123）渲染，
  原因是该文档缺 `w:pgSz`/`w:pgMar`，两链各取不同缺省（宽差 22px、高差约 71px/页）。
- 未确认：页码落位与纸型差异无数据支撑的因果关系；`__bdocxPages().frames` 未取得。
- 后续候选：统一缺省纸型（A4 或 Letter）、缺 `pgSz` 时提示；均未实施。

## 装载性能实测与回归修复（2026-11-13）

测量工具：`__bdocxBench(路径, {rounds})`（同进程重复打开，中位数）。

| 场景（商业计划书 803 块 / 35 页） | content | pagination | total |
|---|---|---|---|
| HTML 装载（对照） | 91ms | 191ms | **281ms** |
| 投影装载（修复前） | 4725ms | 1579ms | **6332ms** |
| 投影装载（修复后） | 34ms | 188ms | **222ms** |

分段定位（修复前）：`load.parse` 2ms、`load.setContent` 3543ms、`load.annotate` 989ms、`plugin.blockid` 1ms。

根因：投影装载没带会话级信息，装载后触发两个额外全量事务——
1. `blockId` 缺失 → BlockIdExtension 返回补齐事务 → 整篇重渲染（浏览器上放大到数秒；jsdom 无布局只放大 2.4 倍，掩盖了问题）；
2. 子节点缺 `layoutSection` → `annotateLayoutSections` 再发一次全量事务（989ms）。

修复（`02bf178`）：装载前在适配器一次性补齐 `blockId`（`b_p{n}`，全篇唯一）并把顶层块分节继承给子节点；
投影装载跳过 `annotateLayoutSections`。等价测试比较前剔除 `blockId`（会话级身份，不入装载契约）。

结论：切换后投影装载在长文档上比 HTML 装载快约 21%（222ms vs 281ms），短文档两者持平。

## S10-1 · 会话结构化快照（并行保存）

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY

changed_files:
  - src/services/edStructuredSnapshot.ts # 新增：捕获/存取/序列化/指纹/诊断
  - src/services/edService.ts # 打开 docx 时并行保存快照（无投影则清除）
  - src/services/edProjection.test.ts # 3 个用例（round-trip / 非法载荷 / 指纹判定）
  - scripts/test_governance.test.mjs # 测试计数 288→291

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 747 tests）
  - npm run governance:audit # passed

行为口径:
  - 只读留底：会话真值、保存链、渲染路径均未改动。
  - 无投影（HTML 回退 / 非 docx）时不写入快照，并清除该路径旧快照。
  - 指纹为块模型的 FNV-1a 32 位，用于 S10-2 判定"是否需要重算变更集"。
  - 诊断：window.__bdocxSnapshot() 列出当前快照路径/块数/指纹。

未做（后续切片）:
  - 快照持久化到磁盘（当前仅进程内）；持久化随 S10-2 一起定格式。
  - 从编辑器文档回算块模型（S10-2）。

## S10-2 · 块级变更集（只诊断）

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: READY

changed_files:
  - src/services/edBlockChanges.ts # 新增：编辑器文档→块序列（含指纹）、与基线比较出变更集、诊断入口
  - src/components/ed/Editor.tsx # 装载后记录基线；保存前（DEV）打印变更集，不改变保存行为
  - src/services/edProjection.test.ts # 3 个用例（空/单条 update/delete+insert）
  - scripts/test_governance.test.mjs # 计数 291→294

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 750 tests）
  - npm run governance:audit # passed

行为口径:
  - 只诊断：保存链仍 serialize(editor,"html")，变更集不被消费；DEV 下 console.info 最多 20 条。
  - 比较键 blockId；列表容器透明、块节点各占一条；table/coverPage/tocBlock/protectedDocxObject 作为不透明块整块比较。
  - 指纹 = 类型 + 文本 + 归一化属性（忽略 blockId）的 FNV-1a。
  - 顺序变化记为 move；缺席/新增分别为 delete/insert。

未做（后续切片）:
  - 变更集应用到 Rust（S10-3）、保存切换（S10-4）、保存影子对照（S10-5）。

## S10-3a · 编辑器文档 → 块模型（结构化载荷前置）

人类裁决：变更块采用**结构化模型**（不经过 HTML），见 S10-3 选定 B。

changed_files:
  - src/services/edBlockModel.ts # 新增：编辑器文档回算投影同形块模型（未覆盖类型显式抛错）
  - src/services/edProjection.test.ts # 2 例：装载→回算同一份块模型；表格显式抛错

覆盖范围（本切片）:
  - 块：paragraph / heading / blockquote / callout / listItem（含嵌套层级）
  - 行内：text（bold/italic/underline/strike/code/highlight/color/fontSize/fontFamily/link）、
    hardBreak→pageBreak、math、image（src 取 binderMediaSrc）
  - 样式：textAlign、docxStyleId/Role、行高、四向间距、首行缩进、底色、下边框、
    keepNext/keepLines/widowControl、pageBreakBefore、tocBookmarks

未覆盖（抛 UnsupportedEditorBlockError，调用方回退 HTML）:
  - table / coverPage / tocBlock / protectedDocxObject

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 752 tests）
  - npm run governance:audit # passed

后续: S10-3b（Rust 按变更集写回 + byte 级对照）、补齐表格/封面/目录/受保护对象的回算。

## S10-3b · Rust 结构化块变更应用（未接线）

changed_files:
  - src-tauri/src/doc/native_docx/block_apply.rs # 新增：按变更集 update/insert/delete 重建 document.xml
  - src-tauri/src/doc/native_docx.rs # 注册模块（暂 allow(dead_code)，IPC 接线在下一片）
  - src-tauri/src/doc/native_docx/tests.rs # 2 个用例

实现要点:
  - 只改 changed 块：未改动块沿用原文切片（`full_slice_with_markers`），保持字节不变；
  - 块载荷是**结构化模型**（kind/style/runs），不经过 HTML；段落由 `generate_paragraph_ooxml` 生成，
    传原 XML 以保留未表达样式；
  - 支持 paragraph / heading / blockquote / callout / listItem 与 text/lineBreak/pageBreak/math run；
    其余块类型或 image run 显式报错（`DOC_BLOCK_UNSUPPORTED*`），由调用方回退 HTML；
  - insert 以 `afterDocxIndex` 为锚（null 表示文首），delete 按原索引剔除，三者可在同一批里组合。

validation:
  - cargo test --lib doc:: # passed（66，含新增 2 例）
  - 新增用例1：空变更集 document.xml 字节不变；update+insert+delete 组合后重开，文本增删改均落盘；
  - 新增用例2（**byte 级对照**）：同一处 update，结构化写回与 HTML 保存产出的 document.xml 完全一致。
  - npm test # passed（29 files / 752 tests）
  - npm run governance:audit # passed

未做（S10-3c）:
  - IPC 命令 `doc.apply_block_changes` 与 TS 侧接线（含基线校验、保存状态机、回退开关）；
  - 表格/封面/目录/受保护对象的回算与写回；image run 的写回。

## S10-4a · 线上变更集生成器与保存开关

changed_files:
  - src/services/edBlockModel.ts # buildBlockChangeSet：基线块 + 当前块 → update/delete/insert（含锚点）
  - src/services/edStructuredSnapshot.ts # isStructuredSaveEnabled()：binder.bdocxStructuredSave，默认关闭
  - src/services/edProjection.test.ts # 2 例：三类操作齐全、未改动为空
  - scripts/test_governance.test.mjs # 计数 296→298

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 754 tests）
  - npm run governance:audit # passed

行为口径:
  - 开关默认关闭；未接线，保存链仍为整篇 HTML。
  - 变更集规则：按 docxIndex 对齐；签名不同=update；基线有当前无=delete；
    无 docxIndex=insert，锚点为前一个已存在块的 docxIndex（无则文首）。

未做（S10-4b）:
  - 保存入口接线：编辑器事务后生成变更集 → doc.apply_block_changes；
    需镜像 saveDocxDocument 的会话/基线/媒体/修订回灌记账，异常一律回退 HTML。
  - S10-5 保存影子：同一编辑分别走两条路径，比较 document.xml。

## S10-4b · 保存入口接入变更集（默认关闭 + 回退）

changed_files:
  - src/services/edService.ts # saveDocxDocument 增加第 5 参 changes；开关开启且有变更时走 applyBlockChanges，
                             # 失败/未启用一律回退 saveDocxFromEdit（整篇 HTML）
  - src/components/ed/Editor.tsx # 保存前用结构化快照 + 编辑器回算生成变更集；成功后刷新两份基线
  - scripts/test_governance.test.mjs # DE 归属用例计数 78→79

validation:
  - npx tsc --noEmit # passed
  - npm test # passed（29 files / 755 tests）
  - npm run test:governance # passed
  - npm run governance:audit # passed

行为口径:
  - 开关 binder.bdocxStructuredSave 默认关闭：关闭时保存路径与之前完全一致。
  - 开启且无修订决策、且变更集非空 → doc.apply_block_changes；任何异常（含原生拒绝）回退 HTML 保存，
    回退原因 console.warn 可见。
  - 结构化保存成功后刷新"编辑器基线"与"结构化快照"，避免下次重复提交同一批变更。
  - 修订回灌（revisionBlocks 非空）一律走 HTML 路径，不进结构化分支。

未做（S10-5）:
  - 保存影子对照：同一编辑分别经两条路径保存，比较 document.xml（需在原生侧提供 dry-run 或比较函数）。
  - 真实文档手动验收：开启开关后"编辑→保存→重开"，并确认回退计数为 0。

## S10-5 · 保存影子对照（HTML 保存 vs 结构化变更集）

changed_files:
  - src-tauri/src/doc/native_docx/tests.rs # 3 个影子用例（同一编辑、两条路径，比较 document.xml）

用例与结果（全部 assert_eq 通过）:
  1. `save_shadow_body_paragraph_edit` —— 段落文本 + 段距样式的 update；
  2. `save_shadow_insert_and_delete` —— 同批 delete 索引 1 + insert 到索引 0 之后；
  3. `save_shadow_heading_and_list_item_edits` —— 标题文本与列表项文本各一条 update。

含义：在这三类最常见编辑上，结构化写回与整篇 HTML 保存产出的 `word/document.xml` **完全一致**。

validation:
  - cargo test --lib doc::native_docx::tests::save_shadow # 3 passed
  - 全量 cargo test --lib # 555 passed（见下条 S10 收口记录）

未做（需要人工验收）:
  - 真实工作区文档：开启 `binder.bdocxStructuredSave` 后走"编辑→保存→重开"，
    并确认无 `[bdocx-structured-save] … 回退 HTML 保存` 告警。
  - 表格/封面/目录/受保护对象的回算与写回（当前显式回退 HTML）。

## S10-4c · 未覆盖块以不透明块参与比较（避免整篇回退）

真实文档验收发现：`02_BDocx直接编辑与双向保真` 含封面，`editorDocToBlocks` 直接抛
`UnsupportedEditorBlockError: coverPage`，导致**整篇**回退 HTML——即使编辑只发生在普通段落。

改为：表格/封面/目录/受保护对象在回算时以**不透明块**参与比较（kind 映射保留，
内容以 `\0opaque:<JSON>` 指纹放在 runs 里）。内容未改动时签名一致，不进入变更集；
真被改动时才送到 Rust，由 `DOC_BLOCK_UNSUPPORTED*` 显式拒绝并回退 HTML。

效果：文档里有封面/目录/表格不再妨碍"普通段落编辑走结构化保存"；回退只发生在
真正改动这些未覆盖块时。用例已改为断言不透明块的 kind/protected/指纹前缀。

validation:
  - npx tsc --noEmit / npm test # passed（29 files / 755 tests）
  - npm run governance:audit # passed

## S10-4d · 行内节点补齐（公式 / 软换行）

真实文档验收又发现两处回算缺口：
  - 数学公式节点名是 `math`（不是 mathInline/mathBlock），回算时会抛 UnsupportedEditorBlockError
    → 整篇回退。已改为读取 `attrs.latex` 与 `display === "block"`。
  - `hardBreak` 被一律当作分页符：软换行会被写成 `w:br w:type="page"`（**会产生错误分页**）。
    已按 `docxPageBreak` 属性区分 pageBreak / lineBreak。

validation: npm test 755 passed；npm run governance:audit passed。

## S10-4 真实文档验收（人类确认通过）

开启 `binder.bdocxStructuredSave=1` 后，在真实工作区文档上验证：

| 文档 | 场景 | 结果 |
|---|---|---|
| 02_BDocx直接编辑与双向保真 | 改正文 → 保存 → 关闭重开 | ✅ 通过（无回退告警） |
| 01_原生DOCX只读预览_全要素样本 | 改正文（文档含公式/表格/目录）→ 保存 → 重开 | ✅ 通过 |
| 分页 | 保存后换页位置 | ✅ 未改变（验证软换行修复） |

验收过程中修掉的回算缺口（均已提交）：
  - 含封面/目录/表格时整篇回退 → 改为不透明块参与比较（`6e10d5b`）；
  - 公式节点未覆盖 → 支持 `math` 回算（`49fcc8e`）；
  - `hardBreak` 一律当分页符 → 按 `docxPageBreak` 区分分页与软换行（`49fcc8e`）。

结论：结构化保存在"段落级编辑"场景下可正常工作，未覆盖块（表格/封面/目录/受保护对象）
的**内容改动**仍走 HTML 回退，正确性不受影响。

未决:
  - 是否把 `binder.bdocxStructuredSave` 默认打开（需人类决定）。
  - 表格/封面/目录/受保护对象的写回覆盖（当前回退）。

## S10-6a · 表格写回（消除一类回退）

changed_files:
  - src/services/edBlockModel.ts # tableToProjection：表格→块模型（列宽、表头、跨行跨列、底纹、单元格段落）
  - src-tauri/src/doc/native_docx/block_apply.rs # 表格载荷 → NormalizedTable → generate_table_ooxml
  - src-tauri/src/doc/native_docx/tests.rs # 影子用例：单元格文本编辑，两条保存路径 document.xml 一致
  - src/services/edProjection.test.ts # 用例更新：表格已支持；不透明路径改用封面验证

validation:
  - cargo test --lib # 556 passed（含新增表格影子用例）
  - npm test # 755 passed
  - npm run governance:audit # passed

行为口径:
  - 表格块的**内容编辑**（单元格段落）现在走结构化写回，与 HTML 保存 byte 级一致；
  - 表格结构变更（增删行列）暂未覆盖，仍由原生显式拒绝并回退 HTML；
  - 封面/目录/受保护对象仍是回退路径（下一片处理）。

## S10-6b · 封面写回（导入封面按行补丁）

changed_files:
  - src/services/edBlockModel.ts # coverToProjection：封面行模型（字段/标签/样式/文本）→ 块载荷
  - src-tauri/src/doc/native_docx/block_apply.rs # coverPage 分支：导入封面 patch_cover_page_sdt；
                                                 # Binder 生成封面显式拒绝（DOC_BLOCK_COVER_OWNED_UNSUPPORTED）→ 回退
  - src/services/edProjection.test.ts # 用例更新：封面为真实载荷（不再是不透明块）

行为口径:
  - 导入封面（owned=false）：行文本改动按行打补丁，与 HTML 保存同一策略；
  - Binder 生成封面（owned=true）：需要整块重生成（含段落样式重建），当前显式拒绝并回退 HTML；
  - 封面未改动时签名一致，不进入变更集，不影响其它块的编辑。

validation: cargo test --lib doc:: 70 passed；npm test 755 passed；governance:audit passed。

未做:
  - Binder 生成封面（owned）的整块重生成写回；
  - 目录（toc）写回；表格结构变更；受保护对象（设计上只读）。

## S10-6c · 表格结构变更（已验证，无需新代码）

结论：写回采用**整表重生成**（`generate_table_ooxml`），因此增删行/列不需要额外逻辑。
新增两个影子用例验证：

  - `save_shadow_table_add_row`：2 行 → 3 行；
  - `save_shadow_table_delete_row`：2 行 → 1 行。

两者与 HTML 保存产出的 `document.xml` **完全一致**（连同 S10-6a 的单元格编辑共 3 例）。

validation: cargo test --lib 558 passed；npm test 755 passed；governance:audit passed。

剩余覆盖（按价值递减）:
  - 目录（toc）写回：需把分节 tab_stop 传入渲染层；
  - Binder 生成封面（owned）整块重生成；
  - 受保护对象：设计只读，未改动不进变更集（已满足）。

## S10-6d · 目录写回

changed_files:
  - src-tauri/src/doc/native_docx/block_apply.rs # 分节 tab_stop 传入渲染层；toc 分支 → generate_toc_sdt_ooxml
  - src/services/edBlockModel.ts # tocBlock → 块载荷（title/maxLevel/entries/refreshable）
  - src-tauri/src/doc/native_docx/tests.rs # 影子用例：目录条目文本改动

口径:
  - 目录按条目**整块重生成**（与打开侧同一生成器与 tab stop），不是逐条打补丁；
    因此与 HTML 保存的 XML 不是逐字节相同，但条目内容一致、可被重新解析。
  - 用例断言：两条路径的结果都包含更新后的条目文本。

validation: cargo test --lib 559 passed；npm test 755 passed；governance:audit passed。

剩余: Binder 生成封面（owned）整块重生成。

## S10-6e · Binder 生成封面（owned）整块重生成

changed_files:
  - src-tauri/src/doc/native_docx/block_apply.rs # owned 封面：行模型 + presentation CSS 反解 → 段落样式，
                                                 # 经 generate_cover_sdt_from_lines 整块重生成
  - src-tauri/src/doc/native_docx/tests.rs # 用例：改封面标题后重开，标题更新且封面结构仍在

口径与限制:
  - 行 presentation 的 CSS（对齐/字号/字体/颜色/底纹/间距/缩进/行高）反解为段落样式；
  - 封面整块重生成，**不保证与 HTML 保存逐字节一致**（生成器可能把字号等写入样式定义而非行内 run）；
    用例因此断言"标题已更新 + 封面结构仍在"，而非字节相等；
  - 文本以外的封面样式保真需真实文档人工核对（建议在 02 上再验一次）。

validation: cargo test --lib 560 passed；npm test 755 passed；governance:audit passed。

至此 S10 全部覆盖项落地：
  段落/标题/引用/提示框/列表项、表格（内容+结构）、导入封面、Binder 封面、目录；
  受保护对象按设计只读（未改动不进变更集）。

## S10 真实文档验收（人类确认通过）

开启 `binder.bdocxStructuredSave=1` 后，在真实工作区文档上完成验收：

| 场景 | 结果 |
|---|---|
| 段落/列表编辑（02、01） | ✅ 保存→重开内容正确，无回退告警 |
| 表格单元格编辑 | ✅ |
| 表格增删行 | ✅（影子 byte 级一致） |
| 导入封面文本 | ✅ |
| Binder 封面标题（02） | ✅ 标题与观感正常 |
| 目录条目 | ✅（语义级） |

结论：**结构化保存已覆盖全部块类型**，回退仅在异常或未覆盖的结构场景发生。
S10-1 ~ S10-6e 全部交付；下一步可选：将开关默认打开（需人类决定）。

## S10-7 · 结构化保存默认开启

人类决定：打开默认开关。

changed_files:
  - src/services/edStructuredSnapshot.ts # isStructuredSaveEnabled 默认 true；置 "0" 时回退整篇 HTML

行为:
  - 默认：保存提交块级变更集；异常/未覆盖结构自动回退 HTML（console.warn 可见）。
  - 回退开关：localStorage.setItem("binder.bdocxStructuredSave", "0") 后重载即可回到整篇 HTML 保存。

validation: npm test 755 passed；governance:audit passed。

## 迁移收口后的缺口盘点（2026-11-14）

人类决定与取舍已记入 docs/01_modules/ED/docx/A-ED-X-R-06_编辑器对象能力与修复项规划.md：
  - 批注：不做（记录保留）；修订/Agent：待 Agent 收口后处理；
  - 分页缝页码、预览/编辑器纸型不一致、`docx edit media restore failed`：合并归因为原始文档
    格式问题，暂放；
  - 待做：图片写回、回退计数、固定行距、列表样式、封面行内格式、表格交互、文本框插入、形状、
    图表、函数象限图；对象编辑交互按"浮动条 + 右键 + 属性面板 + 工具栏插入"分层方案推进。

## ED-X-R-06 #1 · 保存回退计数（已完成）

changed_files:
  - src/services/edStructuredSnapshot.ts # recordStructuredSave / recordChangeSetSkipped / structuredSaveSnapshot
  - src/services/edService.ts # 结构化保存成功/失败计数
  - src/components/ed/Editor.tsx # 变更集生成失败（回算抛错）计入回退
  - src/services/edProjection.test.ts # 计数用例
  - scripts/test_governance.test.mjs # 298→299

用法: `__bdocxStructuredSave()` → `{ attempts, succeeded, fallbacks, lastReason }`

validation: npm test 756 passed；governance:audit passed。

## ED-X-R-06 #2 · 图片 run 写回（部分完成，仍有阻塞）

已做:
  - Rust `run_to_normalized` 支持 `image`（src/alt/宽高，px→EMU）；
  - IPC 路由传入编辑媒体目录（`edit_media_dir(baseline)`），与保存路径同源。

阻塞（未完成）:
  - 写回时被媒体资源校验拒绝：`DOC_IMAGE_RESOURCE_MISSING: 检测到缺失的图片资源（media/sample.png），
    已拒绝覆盖原文档`。该校验发生在打包/图片复检阶段，需要与保存路径的媒体授权/物化流程对齐
    （`authorize_media_files` / `materialize_project_images`），否则含图段落仍会回退 HTML。
  - 因此当前行为与改造前一致（回退），**尚不能宣称图片写回可用**；尝试性影子用例已移除。

下一步:
  - 在 `apply_block_changes` 前补齐媒体物化与授权（与 `route_save_from_edit` 相同顺序），
    再恢复"含图段落文本编辑"影子用例。

## ED-X-R-06 #2 · 图片 run 写回（已完成）

前一次记录的"被媒体资源校验阻塞"实为**测试准备步骤的媒体目录传参错误**（`html_to_docx` 预检
按 `media_dir.join(src)` 解析，src 已含 `media/` 前缀，故应传测试根目录）。

修复与验证:
  - Rust `run_to_normalized` 支持 `image`（src/alt/宽高，px→EMU）；
  - IPC 路由传入编辑媒体目录（`edit_media_dir(baseline)`）；
  - 新增影子用例 `save_shadow_paragraph_with_image_text_edit`：含图段落改文本后重开，
    文本已更新且图片仍在。

validation: cargo test --lib 561 passed；npm test 756 passed；governance:audit passed。

结论：含图段落的文本编辑不再触发回退。

## ED-X-R-06 #3 · 固定行距（lineRule=exact）保真（已完成）

changed_files:
  - blocks.rs # NormalizedParagraph 增 line_rule（None=auto）
  - read_paragraphs.rs # exact 时保留 line_height_240，并在 HTML 上追加 data-docx-line-rule="exact"
  - html.rs # 解析该标记 → twips + 规则（无标记时仍按倍数 ×240）
  - write_blocks.rs # line_rule 为 exact/atLeast 时写入对应 w:lineRule
  - projection.rs # 固定行距投影为 "12pt"，倍数仍为 "1.50"
  - block_apply.rs # 载荷的 "12pt" → twips + exact；倍数走 ×240

validation:
  - 新增用例 `exact_line_rule_round_trips_through_html`：HTML(12pt+exact) → docx 写出
    `w:line="240" w:lineRule="exact"` → 重开仍带 exact 标记与 12pt；
  - cargo test --lib 562 passed；npm test 756 passed；governance:audit passed。

效果：改动含固定行距的段落后，保存不再把它退化成默认/倍数行距。

## ED-X-R-06 #5 · 封面行内格式（维持现状，已关闭）

人类决定：**维持现状**，不为导入封面开放行内格式。

依据（代码事实）：
  - 导入封面保存走 `patch_cover_page_sdt`，仅对"文字落在单个 w:t"的行按文本范围替换，
    多 run 行显式拒绝；
  - 支持格式只能选"仅单 run 行可改格式"（能力不可预测）或"整块重生成"（重排 Office 版式），
    两者都不如保版式；
  - Binder 生成封面的行内格式已可用（读取解析行内节点 + 保存整块重生成）。

结论：此项关闭，不再排期。

## ED-X-R-06 #4 · 列表项段落样式保真（已完成）

人类已确认接受可见变化：列表项按原文档显示段距与行高。

changed_files:
  - body.rs # RenderedTopBlock::ListItem 用 attr_str 承载段落属性（替换仅 align）
  - read_paragraphs.rs # 列表项与普通段落共用属性串；保留行高/段距；缩进与样式 id 仍按打开侧清空
  - tests.rs # 用例：li>p 的行高与段距在往返后保留

口径:
  - 列表项保留：行高（含 exact 规则）、段前/段后距；
  - 列表项仍清空：段落缩进（由编号层级决定，避免双重缩进）、样式 id（与打开侧一致）；
  - 该改动会改变现有列表外观（更贴近原文档），属**已确认的可见变更**。

validation: cargo test --lib 563 passed；npm test 756 passed；governance:audit passed。

## ED-X-R-06 #11 · 函数象限图生成器（SVG，核心完成）

changed_files:
  - src/services/edFunctionPlot.ts # 表达式 → 采样 → SVG（坐标轴/刻度/网格/多曲线）
  - src/services/edProjection.test.ts # 3 例：单曲线、多曲线与无 0 区间、非法输入报错
  - scripts/test_governance.test.mjs # 测试计数 299→302

能力:
  - 支持 "x^2 - 4"、"sin(x)"、"1/x" 等表达式；多头曲线按颜色区分；
  - 自动 y 范围与留白；NaN/越界采样自动断线；坐标轴过 0 位置自适应；
  - 表达式白名单校验（拒绝 eval/window 等标识符与非数学字符）。

未做（下一步）:
  - 插入链：把生成的 SVG 变成文档图片（需要媒体文件落盘 + 图片插入入口 + 对话框）。
  - 文件命名遵循 ED 模块 source_globs（`src/services/ed*`），未改动治理注册表。

validation: npm test 759 passed；test:governance 29 passed；governance:audit passed。

## ED-X-R-06 #6a · 对象能力注册表（框架前置）

changed_files:
  - src/services/edObjectActions.ts # 对象类型 → 可用动作的声明与查询（表/图/封面/目录/受保护对象）
  - src/services/edProjection.test.ts # 3 例：识别与动作、只读过滤、覆盖矩阵
  - scripts/test_governance.test.mjs # 计数 302→305

口径:
  - 只做声明与查询，不执行编辑；工具栏/浮动条/右键/属性面板后续统一从这里取能力；
  - 只读对象（受保护对象、图片在只读上下文）自动过滤掉改动类动作；
  - 表格独有 "selectAll"（整表选中），为 #7 表格交互预留。

后续切片（未做）:
  - #6b 统一对象选中模型（NodeSelection、Esc、Delete/方向键、拖拽手柄）；
  - #6c 浮动条与右键菜单接入注册表；
  - #6d 属性面板骨架（宽高/位置/边框/环绕）。

validation: npm test 762 passed；governance:audit passed。

## ED-X-R-06 #6b · 统一对象选中模型（部分完成）

changed_files:
  - src/components/ed/extensions/ObjectSelection.ts # findEnclosingObject + selectNearestObject 命令 + Esc 快捷键
  - src/components/ed/extensions/index.ts # 注册扩展
  - src/components/ed/extensions/EditorExtensions.test.ts # 2 例：表格内部定位、普通段落无对象

口径:
  - Esc 从对象内部把选区提升为整对象选中（NodeSelection）；
  - `selectNearestObject` 命令供后续浮动条/右键菜单调用；
  - 删除/复制/上移下移不在本片实现，逐步接入对象能力注册表。

根因（已查明）:
  - jsdom 把 `NodeSelection` 派发后重置回 `TextSelection`（DOM 选区能力限制），
    所以断言"派发后的 editor.state.selection"必然失败；命令本身是正确的。
  - 用例改为断言**派发的事务**（`view.dispatch` 的 spy）：事务 selection 为 NodeSelection 且指向表格。

validation: npm test 764 passed；governance:audit passed。

## ED-X-R-06 #6c-1 · 对象动作层（移动/删除/复制）

changed_files:
  - src/services/edObjectCommands.ts # moveObject / deleteObject / duplicateObject（纯事务变换）
  - src/components/ed/extensions/EditorExtensions.test.ts # 2 例：上移与边界、复制与删除
  - scripts/test_governance.test.mjs # 计数 308→310

口径:
  - 只做事务变换，不依赖编辑器实例；浮动条、右键菜单、快捷键后续共用；
  - 到达文档边界返回 false（不产生空事务）。

未做（#6c-2）:
  - 浮动条 UI：选中对象时出现在对象上方，动作从 edObjectActions 取；
  - 右键菜单接入；属性面板入口（#6d）。

## ED-X-R-06 #11-2 · 编辑媒体写入 IPC（函数图插入前置）

changed_files:
  - src-tauri/src/doc/routes.rs # doc.write_edit_media：base64 → 编辑媒体目录 media/<name>，返回相对 src
  - src-tauri/src/lib.rs # 注册命令
  - src/services/docService.ts # writeEditMedia(relPath, filename, bytes, baseline)

口径:
  - 仅 BDocx 会话可写；文件名白名单（字母数字与 ._-），扩展名限 png/jpg/jpeg/webp/svg；
  - 单文件 ≤ 8MB；写入位置 `<edit_media>/media/<name>`，与 `register_image` 的解析一致；
  - 返回 `{ src: "media/<name>" }`，可直接用于 `setImage({ src })`。

validation: cargo check passed；npx tsc 无错误；governance:audit passed。

未做: 插入对话框（表达式/范围/预览）与工具栏入口。

## ED-X-R-06 #11-3 · 插入对话框（函数图像）

changed_files:
  - src/components/ed/FunctionPlotDialog.tsx # 表达式/范围输入 + 实时 SVG 预览 + 插入
  - src/components/ed/EditorToolbar.tsx # 「插入 → 图片」菜单新增「函数图像」入口；插入时写媒体并 setImage
  - src/components/ed/EditorControls.test.tsx # 用例：预览渲染、非法表达式报错

流程: 表达式 → buildFunctionPlotSvg → 预览 → writeEditMedia(生成 .svg) → setImage({ src })

validation: npm test 768 passed；governance:audit passed。

未验证（需应用内人工验收）:
  - 对话框在真实工具栏中的定位与关闭行为；
  - 插入后的显示、保存（走图片写回）与重开一致性。

## ED-X-R-06 #6c-2 · 对象浮动条 UI

changed_files:
  - src/components/ed/ObjectFloatingToolbar.tsx # 选中对象时显示在对象上方；动作来自注册表
  - src/components/ed/extensions/ObjectSelection.ts # objectToolbarModel(state)
  - src/components/ed/Editor.tsx # 挂载浮动条
  - src/styles.css # .ed-object-toolbar 样式
  - src/components/ed/extensions/EditorExtensions.test.ts # 用例：动作集合与只读过滤

口径:
  - 仅"整对象选中"（NodeSelection）时显示；只读对象过滤掉改动类动作；
  - 动作直接复用 edObjectCommands（移动/复制/删除），不新增编辑逻辑；
  - "属性"入口留给 #6d 属性面板。

未验证（需应用内人工验收）:
  - 浮动条定位（coordsAtPos）在真实页面中的位置与遮挡；
  - 点击动作后的选区/焦点行为。
  自动化只覆盖动作集合，覆盖不到浮层交互（jsdom 无法提供真实坐标）。

validation: npm test 769 passed；governance:audit passed。

## ED-X-R-06 #6d · 属性面板编辑（图片）

changed_files:
  - src/services/edObjectCommands.ts # updateObjectAttrs（浅合并属性）
  - src/components/ed/ObjectPropertiesPanel.tsx # 图片可改宽高与替代文本；其它对象仍只读
  - src/components/ed/extensions/EditorExtensions.test.ts # 用例：更新图片宽高/替代文本

口径:
  - 图片：宽高（px 字符串，空=自动）、替代文本可编辑，走一次事务；
  - 表格/封面/目录：仍只读展示（行列数、归属、标题）；
  - 表格行列结构、单元格宽度等留待 #6e。

validation: npm test 781 passed；governance:audit passed。

未验证: 面板输入与应用的交互需应用内人工验收。

## ED-X-R-06 #6e · 表格结构命令（右键菜单）

changed_files:
  - src/components/ed/Editor.tsx # 表格对象右键菜单追加行列插入/删除与合并
  - src/components/ed/extensions/EditorExtensions.test.ts # 用例：addRowAfter/deleteRow/addColumnAfter/deleteColumn

口径:
  - 复用 TipTap 表格命令，不新增结构逻辑；
  - 拖拽换行、列宽拖拽属交互层，未做（需要拖拽手柄与测量）。

validation: npm test 782 passed；governance:audit passed。

## ED-X-R-06 #6f · 形状/文本框插入（需要单独设计，未实现）

结论：不进入本轮实现。理由与前置条件：

1. 形状是 DrawingML（`w:drawing` 内的 `a:spPr`/`a:prstGeom`/`a:t`），当前代码只做读取（受保护 opaque）与
   文本布局对象，没有形状**写入**生成器；
2. 需要新增：形状生成（rect/line/ellipse + 文本）、锚点与环绕属性、编辑手柄（拖拽缩放/移动）、
   与分页测量共存（浮动对象会影响版面）；
3. 文本框同理：`w:txbxContent` 的写入 + 与既有受保护文本框读取语义对齐。

建议把它拆成独立项目级任务（形状读写 + 手柄 + 环绕），而不是在本轮顺带做。

## ED-X-R-06 #6e 收尾 · 行移动 + 列宽拖拽确认

changed_files:
  - src/services/edTableCommands.ts # enclosingTable / currentRowIndex / moveTableRow
  - src/components/ed/Editor.tsx # 右键菜单增加"上移本行/下移本行"
  - src/components/ed/extensions/EditorExtensions.test.ts # 用例：交换顺序与越界

口径:
  - 列宽拖拽：表格扩展已配置 `resizable: true`（handleWidth 8），无需新增代码；
  - 行移动：先以命令+菜单提供同等能力；拖拽换行需要手柄与命中测试，未做；
  - 行交换走一次 replaceWith，保持表格属性和单元格内容。

validation: npm test 783 passed；governance:audit passed。

## ED-X-R-06 #6f · 形状对象：架构与模型（第一步完成）

changed_files:
  - docs/01_modules/ED/docx/A-ED-X-R-07_形状对象架构设计.md # 架构：模型、OOXML 映射、节点属性、6 阶段、交互与风险
  - src/services/edShapeModel.ts # ShapeModel + 5 预设 + px/EMU 换算 + 校验 + 默认样式
  - src/services/edProjection.test.ts # 3 例：单位换算、校验、线条锚定限制

口径:
  - 只定义模型与校验，不接编辑器节点、不接原生读写；
  - 读取侧现状是受保护 opaque（shape/shapeGroup），P1 才升级为结构化形状；
  - 形状内文本第一版只读（不进入 TipTap 文档模型，避免嵌套编辑复杂度）；
  - P4（写回）完成前，形状改动一律回退 HTML 保存。

validation: npm test 786 passed；governance:audit passed。

后续阶段: P1 读取 → P2 渲染 → P3 手柄 → P4 写回 → P5 插入 → P6 浮动环绕。

## ED-X-R-07 P1a · 形状解析器（已完成）

changed_files:
  - src-tauri/src/doc/native_docx/shape_read.rs # wps:wsp → NormalizedShape
  - src-tauri/src/doc/native_docx.rs # 注册模块（暂 allow(dead_code)）
  - src-tauri/src/doc/native_docx/tests.rs # 2 例：行内矩形（尺寸/位置/旋转/颜色/文本/id）、不支持与浮动直线

解析口径:
  - 尺寸取 wp:extent（cx/cy），位置取 a:xfrm/a:off，旋转 rot/60000；
  - 预设白名单：rect / roundRect / ellipse / line(straightConnector1)，其余（组合、自由曲线）不解析；
  - 填充从 a:solidFill 取，描边颜色/宽度从 a:ln 取（避免把描边色当填充）；
  - 文本取 w:txbxContent 内各段落拼接（换行分隔）。

validation: cargo test --lib 567 passed；npm test 786 passed；governance:audit passed。

未做（P1b）: 块识别（w:drawing 段落 → 形状块）、投影字段、编辑器 shape 节点与只读渲染。

## ED-X-R-07 P1b · 形状 IR 与投影（部分完成）

changed_files:
  - blocks.rs # NormalizedBlockContent::Shape(Box<NormalizedShape>)
  - shape_read.rs # 旋转改存原始整数（rotation_raw），满足 IR 的 Eq
  - projection.rs # ProjectedShape + project_shape（EMU→px）
  - patch.rs # 形状未改动保留原字节；改动显式拒绝 → 回退 HTML
  - markdown.rs # 形状暂不导出
  - tests.rs # 用例：形状块投影为 px 模型

已验证:
  - cargo test --lib 568 passed（双跑一致）；
  - 投影用例：roundRect 192×96px、x=10px、文本/填充正确。

未做（P1c）:
  - 块识别：`w:p` 内 `w:drawing` → Shape 块。**尝试后回退**：语料本身含形状，
    HTML 派生路径尚无形状表示，接入会使双跑（原生 vs HTML 派生）不一致；
    需与 HTML 渲染 + html.rs 解析一起做。
  - 编辑器 shape 节点与只读渲染。

## ED-X-R-07 P1c · 前置发现：HTML 渲染是独立路径

排查结论（决定 P1c 的实施方式）：

- 打开侧 HTML 由 `read.rs` 的**元素循环**直接渲染（`render_docx_source*` → `RenderedTopBlock`），
  并不消费 `NormalizedBlockContent`；块 IR 目前只服务投影与保存。
- 因此给形状加 HTML 表示，需要改**元素渲染**（`w:p` 内含 drawing → 输出 shape div），
  再在 `html.rs` 解析回 IR，最后才轮到块识别与双跑一致。
- 这也解释了为什么"只在 read.rs 拦一层"会让双跑失败：两侧的表示层根本没有形状。

P1c 的执行顺序（下一轮）：
  1. 元素渲染：`w:p` 仅含 drawing 且可解析 → `<div data-type="shape" data-...>`（text 放内部）；
  2. html.rs：解析该 div → `NormalizedBlockContent::Shape`；
  3. read.rs `block_for_element`：同一判定下产出 Shape 块（与 HTML 同源，双跑才成立）；
  4. TS：docService 类型 + 适配器 + `shape` 节点 + SVG 只读渲染；
  5. 验收：`01_原生DOCX只读预览_全要素样本` 打开后形状可见。

## ED-X-R-07 P1c-1 · 形状 HTML 解析（已完成）

changed_files:
  - src-tauri/src/doc/native_docx/html.rs # data-type="shape" div → Shape 块（px→EMU）
  - src-tauri/src/doc/native_docx/tests.rs # 用例：div → IR 字段逐项断言

口径:
  - 属性命名：data-shape-preset/anchor/x/y/width/height/rotation/fill/stroke/stroke-width/id；
  - 文本取 div 内纯文本；宽高为 0 时忽略该 div（防止空形状）；
  - 目前**无生产者**，不改变现有打开行为（形状仍按受保护对象显示）。

validation: cargo test --lib 569 passed；governance:audit passed。

下一步（P1c-2）:
  - 元素渲染产出该 div（w:p 仅含可解析 drawing 时）；
  - read.rs 块识别同步接入（两条路径同源，双跑才成立）；
  - TS：类型/适配器/shape 节点 + SVG 只读渲染。

## ED-X-R-07 P1c-2 · 形状进入打开链路（Rust 完成）

changed_files:
  - src-tauri/src/doc/native_docx/read.rs # render_shape_div（-emu 精确 + px 显示）；块识别与渲染同源判定
  - src-tauri/src/doc/native_docx/html.rs # 优先解析 -emu 属性，保证往返精确
  - src-tauri/src/doc/native_docx/tests.rs # 用例：原生解析 → div → IR 字段全等

口径:
  - 判定条件唯一：`shape_read::parse_shape` 成功（原生块与 HTML 渲染同源），因此双跑一致；
  - 未支持预设（组合/自由曲线）仍走受保护对象；
  - HTML 同时带 px 属性（显示用）与 -emu 属性（精确往返）。

过程中修复: 一次批量替换误伤了受保护表格分支（重复 `"w:tbl"` arm），已删除重复并复跑全绿。

validation: cargo test --lib 570 passed；governance:audit passed。

下一步（P1c-3）: TS 侧——docService 类型、适配器映射、`shape` 节点与 SVG 只读渲染、投影等价测试。

## ED-X-R-07 P1c-3 · 形状节点与装载（TS 完成）

changed_files:
  - src/services/docService.ts # kind 增加 shape + 形状字段
  - src/components/ed/extensions/Shape.ts # shape 节点（atom，SVG 只读渲染）
  - src/components/ed/extensions/index.ts # 注册节点
  - src/services/edProjection.ts # 投影形状块 → shape 节点
  - src/services/edProjection.test.ts # 用例：几何/样式/文本/旋转

能力:
  - 渲染：矩形、圆角矩形、椭圆、直线、箭头；填充/描边/线宽/旋转/文本；
  - 只读：无编辑手柄（P3）、无写回（P4 前改动回退 HTML）；
  - 对象能力：作为可选中对象参与 #6b/#6c（浮动条/属性面板）。

validation: npm test 787 passed；cargo test --lib 570 passed；governance:audit passed。

P1 完成。后续: P2 视觉校准（真实文档比对）→ P3 手柄 → P4 写回 → P5 插入 → P6 浮动环绕。

## ED-X-R-07 P2 · 视觉校准（实测完成，修复待做）

样本：`文字文稿1.docx`（7 形状，全部浮动锚定）。

关键发现:
  - 填充/描边不在 `a:solidFill`，而在 `wps:style/fillRef|lnRef` + `schemeClr`（accent1 等主题色）；
    当前解析不到 → 落到默认色，观感不符。**P2 首要修复**。
  - 线宽来自主题 `lnStyleLst`（`a:ln@w` 缺失）。
  - `a:xfrm` 带 flipH/flipV，未解析。
  - 预设覆盖：rect / straightConnector1 支持；borderCallout1 / downArrowCallout / irregularSeal1 /
    lightningBolt 不支持（5/7 仍受保护）。
  - 7/7 浮动锚定 → 页面位置属 P6。

结论：形状"能识别、能显示"，但**颜色/线宽/翻转**三项与 Word 观感有差；callout 预设覆盖需产品决策。

## ED-X-R-07 P2-1 · 主题色解析（已完成）

changed_files:
  - shape_read.rs # parse_shape 接收主题色表；wps:style fillRef/lnRef + schemeClr（lumMod/lumOff）
  - read.rs # 传入 ctx.theme.colors
  - tests.rs # 2 例：主题引用解析（含 75% 亮度）、fillRef idx=0 无填充

口径:
  - 优先级：a:solidFill > wps:style 引用色；
  - fillRef idx="0" = 无填充；无 a:ln 时描边仍从 lnRef 解析；
  - 亮度修正按 lumMod 缩放 + lumOff 叠加后 clamp 到 0–255。

validation: cargo test --lib 572 passed；governance:audit passed。

P2 剩余: 主题线宽（lnRef idx → lnStyleLst）、flipH/flipV、callout 预设（borderCallout1/downArrowCallout）。

## ED-X-R-07 P2-2 · 形状翻转（已完成）

changed_files:
  - shape_read.rs # a:xfrm@flipH/flipV → flip_h/flip_v
  - read.rs / html.rs # div 属性 data-shape-flip-h/v 往返
  - projection.rs / docService.ts / edProjection.ts / Shape.ts # 透传到 SVG transform
  - tests.rs # 默认值断言

validation: cargo test --lib 572 passed；npm test 787 passed；governance:audit passed。

P2 剩余: 主题线宽（lnRef idx → 主题 lnStyleLst）、callout 预设（borderCallout1/downArrowCallout）。

## ED-X-R-07 P2-3 · 主题线宽（已完成，标准三档）

changed_files:
  - styles.rs # DocxThemeInfo.line_widths（默认 6350/12700/19050）
  - shape_read.rs # lnRef@idx → 主题线宽（idx 从 1 起，0=无描边，越界回退 1pt）
  - tests.rs # 样本风格断言 12700 EMU

口径与限制:
  - 当前使用 Office 标准三档线宽；自定义主题的 `a:lnStyleLst` 尚未解析（后续可补）；
  - 显式 `a:ln@w` 仍优先于主题档位。

validation: cargo test --lib 572 passed；npm test 787 passed；governance:audit passed。

P2 剩余: callout 预设（borderCallout1 / downArrowCallout）。

## ED-X-R-07 P2-4 · callout 类形状（近似几何，已完成）

changed_files:
  - shape_read.rs # borderCallout1 → callout；downArrowCallout → arrowCallout
  - Shape.ts # 两类 callout 的 SVG 路径（矩形 + 尾巴 / 矩形 + 向下箭头）
  - tests.rs # callout 预设解析断言

已知近似（记录）:
  - `a:avLst` 调整值未解析，尾巴/箭头位置按比例近似（16%/22%、30%/18%）；
  - irregularSeal1 / lightningBolt 仍不支持（装饰类，保持受保护对象）。

validation: cargo test --lib 572 passed；npm test 787 passed；governance:audit passed。

P2 完成。剩余: P3 手柄、P4 写回、P5 插入、P6 浮动环绕。

## 2026-11-20 用户编号 #1–#10 续修运行记录

- #1–#2 沿用保存回退计数和结构化图片写回。#3–#4 修复 HTML 固定行距规则及结构化列表段距覆盖，双路径对照 OOXML。#5 验证 Binder 封面局部粗体和相邻普通文字，外来封面沿用文字保护。
- #6–#8 接入对象工具条、属性面板与行内形状。复用表格行移动事务，验证跨行合并保护。浏览器组件验证实际拖行 A→C、撤销、行内形状手柄缩放与旋转。
- #9 WPS 打开由实际写入器生成的 DOCX，检查浮动文本框与内部文字。
- #10 用户确认首版支持 Binder 新建柱状图及改值。数据采用原生单系列 c:barChart/col、strLit 和 numLit。识别 Binder 生成且独占的部件，兼容性判断失败时按来源对象保护。覆盖编辑器改值、两条保存路径与重开。未进行 Microsoft Word 桌面验收。
- unresolved_items：浮动形状定位与环绕（P6）、导入封面行内格式、完整桌面跨应用系统验收。
- 最终验证：41 个任务路径的 test:plan 与 test:related 均通过。前端 801 项、Rust 单元 595 项与集成 9 项通过，TypeScript 检查与 governance:audit 通过；单独执行 test:governance，29 项通过。生产读取器 parseDocx 打开实际生成并再次保存的 DOCX，得到 Income=15.25、Refund=-2 的两根纵向柱。

## 2026-11-20 柱状图桌面验收

按 REQ-ED-012 的单系列柱状图验收表，从当前源码构建 macOS Tauri 应用。使用独立工作区和数据库，原始 DOCX 样本含已有图表、图表关系及内嵌 XLSX。桌面驱动点击功能区与数据表单，正常调用应用的保存命令。

初验复现两项缺陷。连续插入、改值时撤销会同时撤销插入，已为「应用」建立独立历史步骤；未改动的受保护图表在打开投影与编辑器变更集中表达不同，触发后端拒写并自动回退，已按图表来源索引和只读内容识别未改动的块。两项均先复现，再验证对应回归断言。

最终桌面运行通过。通过原生 DOCX 进入对应草稿，「插入 → 柱状图」按钮和数据入口可命中。验证 1–100 个分类、拒绝空数值、添加和删除分类、负数、小数与零、一次撤销和重做。默认保存 attempts=1 / succeeded=1 / fallbacks=0；关闭再打开显示 15.25、-2、0。关闭结构化保存开关，修改首项为 16.5，保存并再次重开。独立解包与当前生产预览解析器均得到 16.5、-2、0。核对原始 DOCX 全文件以及草稿内外来图表的绘图段落、图表 XML、关系和内嵌 XLSX 均字节一致。5 个任务路径的影响计划及执行通过，前端 810 项、Rust 单元 598 项和集成 9 项、TypeScript 与治理审计通过。桌面证据范围为 macOS Binder 当前源码构建，未测试 Microsoft Word。
