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

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src-tauri/src/doc/native_docx/projection.rs
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/native_docx/blocks.rs
  - src-tauri/src/doc/native_docx/tests.rs
  - src-tauri/src/doc/routes.rs
  - src/services/docService.ts
  - docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md
  - .governance/issues/BDOCX-STRUCTURED-EDIT-PROTOCOL-01.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - .governance/active_scope.json
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - src/components/**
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
