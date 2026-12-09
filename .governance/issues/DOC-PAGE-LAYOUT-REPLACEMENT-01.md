---
文档编号：DOC-ISSUE-PAGE-LAYOUT-REPLACEMENT-01
文档状态：A
负责模块：DOC
文档职责：页面布局替换的设计确认、实施与验证留痕
上游约束：AGENTS.md、ADP.md、A-CORE-C-P-01、A-DOC-M-T-01、A-ED-M-T-01
直接承接：DOC/ED/PRV 页面语义与布局替换
使用边界：本文件记录已确认的 G2/G3 提案与实际实施，不替代模块技术设计规则，不授权跳过阶段门禁
变更要求：确认后同步 DOC/ED/PRV 技术设计、接口、状态机、计划、测试治理及派生索引
---

# DOC-PAGE-LAYOUT-REPLACEMENT-01

## INTAKE 与 Phase Gate Check

目标 task_type: CODE_CHANGE；目标 governance_phase: IMPLEMENTATION。
本次实际执行：CODE_CHANGE / IMPLEMENTATION。人类于主会话确认 G2/G3 提案，confirmation: YES。
授权：人类在本主会话阅读“文档语义 → 布局计划 → 页面结果”六阶段替换方案后指示“实现修复”。
该授权明确了工作目标和必要重构方向；不是跳过 APC 阶段门禁的豁免。

确认前检查：G1 已有 DOCX/BDocx、页面设置与分页需求基础；G2/G3 尚缺下面新契约的正式设计、转移矩阵与计划映射。现有 ED §6 还明确约束原子容器分页和当前可见 ProseMirror 测量，不能在实现中悄悄撤换。APC §2 规定阶段晋级需人类确认；ADP §5.1 规定缺少前置产物不得修改代码。
当前 IMPLEMENTATION 状态：READY；SC-06 已由人类确认解除，已完成静态传播与实现。

工作区保护：开始时存在 DOC-NATIVE-MODULARIZATION-01 的 7 个受跟踪修改和新增 native_docx/ 等未提交资产。其报告为 READY；全部保留，不能将其作为本任务成果或回滚。本任务基于新的 native_docx facade/sections/read/patch 职责结构设计。

## 1. 用户可见症状

相同原生 DOCX 缩放后换行发生变化；封面未独页；编辑页眉页脚为文档首尾横条；PRV 和 ED 分别规划分页，页面语义在文件、HTML、编辑模型间丢失。

## 2. 入口点

PRV：PrvPanel → DocxPreview → docxEngineBridge::loadDocxForPreview。
ED：edService::openDocument → docService::openDocxForEdit → doc.open_for_edit → native_docx::docx_to_edit_html。
保存：saveDocxDocument → doc.save_from_edit → native_docx::patch_docx_with_html_and_page_setup。
恢复：edStore::restoreSnapshots 与 ed/routes.rs 的 SQLite 快照读写。

## 3. 相关规则

既有 BR-DOC-DATA-001/002/003、BR-DOC-STATE-001、BR-ED-DATA-001/002/003、BR-PRV-DATA-001/002、X-SEQ-002、X-SHARED-001、X-FORBID-004/005。
这些规则为约束依据；多分节元数据、布局状态机和新输入输出的具体条款需要在模块技术设计中补齐并经 generate/audit 登记。本提案不发明可供代码引用的候选 RULE ID。

## 4. 相关链路

DOC-CONVERT → ED-EDIT；PRV-VIEW；IPC-CALL；WS-SAVE。
保留原生只读/BDocx 编辑双轨；不新增绕过 DOC 保存或 WS 落盘的通道。

## 5. 生产者块

native_docx/read.rs 产出编辑 HTML；native_docx/sections.rs 读取节属性；doc/routes.rs 返回打开结果；edStore 保存当前会话；PRV docxEngineBridge 产出 ParsedDoc/SectionInfo。实施时逐项将新字段列入原 @GOV 实际 boundary，不能用新增标注为旧缺失背书。

## 6. 消费者块

Editor.tsx、Pagination.ts、paginationFlow.ts、DocxPreview.tsx、docService.ts、edService.ts、ed/routes.rs 和快照类型。精确代码块清单由实施前生成索引与实际 diff 确定；未确认之前不分配新代码块 ID。

## 7. 路径上的空规则块

读取既有 DOC_triage.md；沿用内部 XML/单位换算工具的分类。初始溯源阶段未新增执行块。本轮新增的规划、适配、调度、字体资源及分节输入输出已按主责规则标注。

## 8. boundary 假设

DiskState 由文件提供；BDocx 当前 LogicalState 由现有 ProseMirror 内容和会话文档元数据共同承载；页面结果仅为派生 DisplayState。布局不写盘、不改正文、不产生 dirty、不重新生成 blockId。
原始 XML 仍用于未修改块及复杂部件保留；布局不能把受保护对象变成可写文本替身。

## 9. 运行时假设

原生预览消费文件版本；BDocx 布局消费当前编辑版本，绝不能用重新读取文件覆盖未保存编辑。所有异步资源/测量结果需携带工作区、会话、文档版本、字体版本和布局输入版本；过期结果丢弃。

## 10. 疑似不变量破坏

风险：扁平页面设置迁移导致旧快照丢失、分节标识被复制/删除而漂移、分页装饰影响 Diff/光标、测量读到自身装饰、双布局主链或静默 fallback、对复杂 XML 重生成。下面的替换合同和测试必须先固定，不能在出现失败后弱化断言。

## 11. 验证计划

按真实 changed_files 运行 test:plan/test:related；governance:audit --issue；product:audit；必要静态定义变化后 governance:generate。
真实浏览器验证固定字体/纸张下 50/100/150% 的行末文本、页数、分页来源一致；Word/WPS 样本验证封面、显式分页、首页不同、奇偶页、分节和页码重启；编辑/恢复/保存重开验证语义；跨页输入、选区、撤销、IME、表格、Diff/Agent 定位回归。
测试与系统验证分列。未跑 WKWebView 不写系统通过；缩放测量不能只检查字号和页数，要检查行末字符及断点来源。

## G2 提案：统一契约

### A. 文档语义与持久化

建议采用 DocumentLayoutMetadataV1（技术类型名，尚未注册为业务 TERM）：
- schemaVersion=1；文档身份/加载基线由外层会话持有，不在元数据中重复创造真值。
- sections：有序分节记录；每节具有会话内 sectionId、正文边界来源、startType（continuous/nextPage/oddPage/evenPage）、实际纸张 twips、页边距、分栏及页码规则。
- headerFooterParts：按来源部件标识保存展示语义/可支持的简单可编辑载荷；各节具有 default/first/even 引用；“继承”和“明确为空”不可混为 null。
- titlePg 与 evenAndOddHeaders 独立；PAGE/NUMPAGES 的字段身份与显示结果分离。
- 正文分页/分栏/分节是语义节点或属性；新增节点不改变既有 blockId 生命周期，不以文档位置代替身份。
- Rust 产出结构化元数据，不把全部原 XML 当成可由前端任意写回的参数。
- ProseMirror 文本/表格等编辑内容仍为现有 LogicalState；metadata 与内容以同一 sessionVersion 原子快照保存，不能独立持久化造成错配。

扁平 PageSetupMeta：升级为当前节的 UI 投影；不得继续作为与 sections 并列的独立可写真值。旧接口边界只在迁移适配器读取，完成升级后新写入均使用版本化载荷。
旧快照：有加载基线且文件未变时，从基线文件重建分节，按旧数据实际能力迁移其文档级设置；有歧义（尤其多节）时保留原始快照并提示恢复冲突，不擅自将旧设置套用全部节。用户未保存文本不得丢弃。不兼容 schema 明确拒绝自动解释；不能静默重置页面设置。

### B. 统一布局输入

两个只读适配器：原生 ParsedDoc → LayoutInput；当前 PM 内容 + DocumentLayoutMetadataV1 → LayoutInput。
LayoutInput 含来源映射、解析后的段落/文字样式、分页与保持约束、表格行策略、资源状态和分节。禁止调用方各自应用另一套默认字体、默认纸张或 keepNext 规则。
具体字体/行测量可基于实际 DOM；统一样式配方、资源版本和未缩放坐标，而不是要求两个模式拥有相同 DOM。

### C. 计划与结果

LayoutPlan：模型约束与测量几何合并；来源映射保持到 blockId/字符范围或来源 DOCX index；明确硬分页和自然溢出分页原因。
PageLayoutResult：版本、状态、每页纸张/正文框、sectionId、显示页码、正文行/表格片段、页眉页脚变体/几何、来源位置映射与限制诊断。
它是可重建数据，不写到正文/OOXML/撤销历史。滚动和缩放不改变语义版本；字体变化改变测量环境版本。

### D. 布局状态机提案

owner=ED，PRV 消费同一调度合同；适用两个布局适配器。
状态：WaitingResources → Measuring → Planning → Stable；必要复测 Planning → Measuring；异常 → Failed。
任何状态收到新文档版本：取消旧任务、进入 WaitingResources；Cancelled 为单次任务终态，不是文档稳定状态。
资源失败：形成明确诊断；不能无限等待。字体替代使用版本化结果重测量；重试次数与稳定判据可配置且可验证，不接受“直到看起来正常”。
禁止：旧版本提交、新布局失败回退旧分页、布局任务修改 doc/selection/history/dirty、读取自身分页高度制造反馈。
ED 保留真实可见编辑 DOM 测量约束；如后续必须更改测量方式，需在正式 ED §6 明确替代条款、原因与真实行盒证据，不能隐式忽略原文。

### E. 呈现与新旧交接

共享布局核心只产出结果；ED 单编辑器适配器执行 Decoration 与每页装饰；PRV 固定页面适配器呈现同一坐标基准的片段。
禁止每页一个可编辑 TipTap；禁止把页眉页脚继续作为全文首尾横条。
上游仅抽取明确可复用的纯算法与类型，通过 Binder 适配器接入并保留许可，不复制上游 App/Ribbon 编排。

替换清单：
- paginationFlow.ts 的独立规则移至共享核心；其旧入口在调用迁移后删除，不能保留永久重导出制造假迁移。
- Pagination.ts 收敛为 ED 测量适配、事务映射及装饰执行，不再拥有第二套分页规则。
- DocxPreview.tsx 移出测量/规划职责，删除无布局测试路径与生产路径不同的分页符判断。
- 文档首尾 header/footer banner、水印全局装饰、封面卡片撑页、重复页面几何和废弃 CSS 随接管清理。
- 缓存按 workspaceId、文件基线/编辑版本、元数据版本、字体/资源环境标识；切换工作区失效。
- 不删除仍被 PPTX 或其他消费者使用的 vendored 模块；以实际调用关系确认清理。
- 只允许测试中比较旧结果；正式路径一次切换，不增加用户可见实验开关或运行失败 fallback。

## G3 提案：实施与交付顺序

P1：更新 DOC/ED/PRV 技术设计、接口、状态机、计划与必要 SYS 共享契约；新增静态规则经过注册后再供代码引用。
P2：完成 Rust 分节读取/保存与 typed IPC、编辑模型语义、会话同版本持久化和历史快照迁移。
P3：建立共享输入、字体/资源版本、计划、结果、调度；用样本验证后接管 PRV，删除旧 PRV 规划。
P4：ED 接管，保留单编辑器、blockId/Diff/选区合同，替换分页与逐页对象；删除旧 ED 规则和 UI 装饰。
P5：清理死代码、重复类型/CSS/监听；真实 changed_files 关联测试、治理审计和 WKWebView 样本验证分证据交付。
每阶段未完成不得声称整个替换完成，不以新增公共接口未接线作为交付。

拟允许文件范围：src-tauri/src/doc/**；src-tauri/src/ed/**；src-tauri/src/db/mod.rs；src-tauri/src/types/**；src-tauri/src/ipc/system_tests.rs；src/services/docService*、edService*；src/store/ed*；src/components/ed/**、prv/**；src/styles.css；新增共享布局实现目录（需登记 owner/risk/consumers）；DOC/ED/PRV 设计/接口/状态机/计划；SYS 共享接口文档；本任务 Issue、active_scope、测试治理/产品注册表及其生成物。
禁止：ADU/ADP/AGENTS/APC 与 governance.config.json；Agent 执行架构、DE 裁决、工作区文件树、非 DOCX 格式编辑器、云端服务和整套工具栏重做。
若实现必须改变 Diff/Agent 锚定合同、复杂对象可编辑性或超出以上范围，触发 Scope 扩展并先提交人类审核。

## 提案阶段报告（历史，确认前）

当时仅完成入口检查、当前实现溯源和可审阅 G2/G3 提案。没有修改任何业务代码、旧治理控制文档或既有未提交重构。未运行业务测试，不宣称功能已修复。
unresolved_items：正式模块静态定义/接口传播、状态机及 G2/G3 人类阶段确认；所有代码、迁移、清理与真实布局验证尚待实施。
final_state: BLOCKED（SC-06，仅针对 IMPLEMENTATION）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-10 | v1.0 | 完成实施入口检查、十一项溯源与统一页面语义/布局替换 G2/G3 提案；代码实施等待阶段门禁 |

## 实施 Scope Lock（人类确认）

confirmation: YES
授权原文：人类对本文件的 G2/G3 提案回复「确认」。
允许范围沿用 G3 拟允许文件范围；共享布局目录定为 src/documentLayout/，登记 ED 主责、PRV 直接消费者。历史重构资产保持不变，不计作本任务独立产出。

## Scope 扩展确认

人类答复：「允许扩展这四个文件，继续完成替换」。允许分页核心 pagination-types.ts / pagination-slices.ts / pagination-lines.ts / pagination-sections.ts 及现有测试文件补回归（含 scripts/test_governance.test.mjs 的直接消费者断言）。

## Expected Behavior

统一文档语义、布局计划和页面结果；保留原生只读/BDocx 编辑身份；删除旧独立分页主链；未知快照版本和迁移歧义失败关闭，原文和未保存编辑保留。

## Validation Commands

```sh
npm run governance:generate
npm run test:plan -- --files [actual_changed_files]
npm run test:related -- --files [actual_changed_files]
npm run governance:audit -- --issue .governance/issues/DOC-PAGE-LAYOUT-REPLACEMENT-01.md
npm run product:audit
```

```yaml
task_type: CODE_CHANGE
confirmation: YES
allowed_files:
  - package.json
  - package-lock.json
  - src-tauri/src/doc/**
  - src-tauri/src/ed/**
  - src-tauri/src/db/mod.rs
  - src-tauri/src/types/**
  - src-tauri/src/ipc/system_tests.rs
  - src/services/docService.ts
  - src/services/docService.test.ts
  - src/services/edRuntime.test.ts
  - src/services/edService.ts
  - src/store/edStore.ts
  - src/store/edViewPrefsStore.ts
  - src/components/ed/**
  - src/components/prv/**
  - src/documentLayout/**
  - src/styles.css
  - docs/01_modules/DOC/**
  - docs/01_modules/ED/**
  - docs/01_modules/PRV/**
  - docs/01_modules/SYS/A-SYS-I-P-01_共享接口约定.md
  - .governance/**
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - docs/00_core/generated/**
  - src/docxEngine/docs-renderer/pagination-types.ts
  - src/docxEngine/docs-renderer/pagination-slices.ts
  - src/docxEngine/docs-renderer/pagination-lines.ts
  - src/docxEngine/docs-renderer/pagination-sections.ts
  - scripts/test_governance.test.mjs
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - governance.config.json
```

## Task Runtime Report — 文档语义到页面结果

task_type: CODE_CHANGE

governance_phase: IMPLEMENTATION

final_state: READY（实现验证可交付审阅；系统验收状态另列）

issue_trace: DOC-PAGE-LAYOUT-REPLACEMENT-01

scope: explicit / confirmed。人类确认 G2/G3 与四个受托管分页文件的范围扩展；实际改动其中三个。保留 e0ddff6 基线工作区已有的原生模块拆分、产品台账及生成物。

phase_gate: passed。按确认的 P1–P5 完成技术设计/接口传播、版本化页面语义、共享规划与两端接管、旧入口与残余呈现清理、实现验证。

mapping_chain: complete。REQ-DOC-001/002/003、REQ-ED-003、REQ-PRV-001 承接 DOC-CONVERT / ED-EDIT / PRV-VIEW 现有规则；本轮代码标注与覆盖沿用 BR-DOC-DATA-002/003、BR-ED-DATA-003、BR-PRV-DATA-001/002。

实施结果：

- DOC 分节几何、页面对象变体、正文分页符、默认字体和来源映射分别建模；保存保持链接与明确空变体，保护复杂部件。单独改底色不重写任一分节属性。保存回执更新来源索引，连续保存保留已有 blockId。
- PRV 与 ED 使用同一分页规划器。预览物化未缩放的固定页面片段；编辑仍为一个 ProseMirror，页框、列宽、行片段和逐页对象作为装饰。排版失效产生新任务，过期任务不提交；失败清掉旧页面结果并保留正文。
- 退役独立 `paginationFlow.ts`、旧预览缝的正文重组路径、全文页眉页脚横条与整篇 CSS 分栏。原生解析缓存按授权来源和真实内容隔离；内嵌字体在文档自己的名字空间加载，显示时注册，最后一个使用方关闭后释放。
- 旧快照仅在同基线的可判定单节输入上迁移；多节歧义、版本不兼容和边界冲突均显式报告，保留未保存正文。

### 实际测试影响与自动化证据

- `test:plan`、`test:related` 按实际工作区 **69 个文件**选择并执行；归属模块：AG, CORE, DE, DOC, ED, PCG, PRV, SYS, WS；影响模块：ACCT, AG, AST, CBT, CORE, DE, DOC, ED, ENT, KB, PCG, PRV, REF, SYS, TPL, WS。执行前端全量、类型检查、Rust 全量及治理检查。下列 changed_files 为本任务隔离范围的 67 个文件，包含此前工作区已有的同范围文件。
- 前端 **723/723**；Rust **539/539** 单元、**5/5 + 4/4** 集成；测试治理 **29/29**；`tsc --noEmit`、`npm run build`、`product:audit`、通用 `governance:audit` 及 `git diff --check` 通过。生产构建有分块体积提示。
- `governance:audit --issue` 在基线 e0ddff6 的隔离副本上验证同内容文件，**0 阻断发现**。工作区同时新增 `docs/01_modules/ED/docx/A-ED-X-R-08_DOCX工具栏Ribbon目标蓝图.md` 和 `src-tauri/tests/fixtures/three_sheet_merges_sample.xlsx`，不属于本任务；联合工作区范围审计识别出这两项，未移动、修改或扩展授权以纳入它们。
- 原受限环境中 30 个 Rust 测试无法启动本地服务。使用相同选择器和输入在获准运行本地服务的环境重跑后全部通过；没有排除用例或改变断言。

语义比对（ADU §5.7）：逐项核对本轮新增标注及受影响入口。DOC 的语义/来源写回为保存边界，ED 运行阶段与物理分页为纯装饰，用户主动修改页面配置通过会话写入，PRV 为只读来源解析与页面呈现。旧 A4 输出和旧 hardBreak 资格描述已随替换纠正；未发现本任务遗留的术语错配。未知版本、多节冲突及资源失败均未被描述为成功。

### 实际浏览器验证与待验收边界

- 研究 DOCX 由真实预览组件呈现为三页，封面单独一页。50% / 100% / 150% 的逐页行末字符一致；样本每页正文行数为 3 / 24 / 16。编辑呈现三档缩放的逐段行末字符一致；已实际输入并撤销，正文恢复原样。
- 分节双栏样本在单个编辑器内产生独立列宽和计划位移。紧行距段内显式分页稳定呈现两页，正文前后行的纵向间距与两张纸间距相差小于 0.01 CSS px。
- 浏览器实际 FontFace 加载了两个同名来源字体并验证隔离、引用计数释放与坏字体显式失败；嵌入字体的合成 DOCX 预览采用文档内字体资源名。
- 浏览器验证使用临时本地页、研究/合成文件以及生产组件和扩展。浏览器证据：`binder-layout-browser-evidence.json`；截图：`binder-pages-50.png`。

stop_conditions: 无未解除项。SC-06 已由阶段确认解除；SC-01 的四文件扩展已确认；首次环境限制经完整回归重跑解除。

recovery: 旧快照与边界冲突保留正文；显式告知，不猜测重建边界。

unresolved_items:

- 截图对应的原 DOCX 尚未与 Word/WPS、正式 macOS WKWebView 做同文件系统对照。真实打印、输入法及长表格和浮动对象的复杂布局仍待系统验收。
- 复杂对象编辑及保真继续按现有 StyleSubset 边界；未将嵌入字体编辑或任意 Word 特性标记为已验证。整套工具栏改版单列后续范围。

changed_files（隔离验证快照，含原工作区既有变更）：

```text
.governance/active_scope.json
.governance/issues/DOC-NATIVE-MODULARIZATION-01.md
.governance/issues/DOC-PAGE-LAYOUT-REPLACEMENT-01.md
.governance/product-capability-registry.json
.governance/test-governance.json
docs/00_core/A-CORE-C-R-01_ADUS.md
docs/00_core/generated/product-capability-atlas.html
docs/00_core/generated/product-capability-coverage.json
docs/01_modules/DOC/A-DOC-I-P-01_文档转换接口协议.md
docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md
docs/01_modules/DOC/DOC_triage.md
docs/01_modules/ED/A-ED-I-P-01_编辑器接口协议.md
docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md
docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md
docs/01_modules/PRV/A-PRV-I-P-01_预览输出接口协议.md
docs/01_modules/PRV/A-PRV-M-T-01_预览输出技术设计.md
src/docxEngine/docs-renderer/pagination-lines.ts
src/docxEngine/docs-renderer/pagination-slices.ts
src/docxEngine/docs-renderer/pagination-types.ts
scripts/test_governance.test.mjs
src-tauri/src/doc/native_docx.rs
src-tauri/src/doc/native_docx/archive.rs
src-tauri/src/doc/native_docx/blank.rs
src-tauri/src/doc/native_docx/body.rs
src-tauri/src/doc/native_docx/html.rs
src-tauri/src/doc/native_docx/images.rs
src-tauri/src/doc/native_docx/layout.rs
src-tauri/src/doc/native_docx/markdown.rs
src-tauri/src/doc/native_docx/math.rs
src-tauri/src/doc/native_docx/package.rs
src-tauri/src/doc/native_docx/patch.rs
src-tauri/src/doc/native_docx/read.rs
src-tauri/src/doc/native_docx/read_paragraphs.rs
src-tauri/src/doc/native_docx/read_runs.rs
src-tauri/src/doc/native_docx/read_tables.rs
src-tauri/src/doc/native_docx/sdt.rs
src-tauri/src/doc/native_docx/sections.rs
src-tauri/src/doc/native_docx/styles.rs
src-tauri/src/doc/native_docx/tests.rs
src-tauri/src/doc/native_docx/units.rs
src-tauri/src/doc/native_docx/write_blocks.rs
src-tauri/src/doc/native_docx/xml.rs
src-tauri/src/doc/routes.rs
src-tauri/src/ed/routes.rs
src/components/ed/Editor.tsx
src/components/ed/extensions/BlockIdExtension.ts
src/components/ed/extensions/Pagination.ts
src/components/ed/extensions/PaginationSuite.test.ts
src/components/ed/extensions/paginationFlow.ts
src/components/prv/DocxPreview.tsx
src/components/prv/PrvToolbar.test.tsx
src/components/prv/docxEngineBridge.ts
src/documentLayout/editorAdapter.ts
src/documentLayout/editorFonts.ts
src/documentLayout/embeddedFonts.ts
src/documentLayout/engine.ts
src/documentLayout/fonts.ts
src/documentLayout/pageObjects.ts
src/documentLayout/previewAdapter.ts
src/documentLayout/resources.ts
src/documentLayout/semantics.ts
src/services/docService.ts
src/services/edRuntime.test.ts
src/services/edService.ts
src/store/edStore.ts
src/store/edViewPrefsStore.ts
src/styles.css
```



## 后续修复：页眉页脚写回与编辑画布

2026-11-10，人类在收到逐阶段修复方案后要求「实现修复」。继续使用本 Issue 已确认的文件范围，保留前次交付记录。适用 G2/G3 合同落到 DOC/ED/PRV 现有技术设计；本轮仍采用真实可见 ProseMirror 测量与共享 F2 求解，不引入独立测量编辑器或扩大复杂对象的编辑范围。

1. 用户可见症状：关页码后保存可丢失同部件的总页数和格式；页面设置触发整页撤下；WKWebView 缩放可改变断行；连续节改纸张尺寸时两端页数分叉。
2. 入口：EditorToolbar 页面操作、Editor 的会话配置同步与缩放、doc.save_from_edit、DocxPreview 测量及显示。
3. 规则：BR-DOC-DATA-001/002/003、BR-ED-DATA-003、BR-PRV-DATA-001/002、X-FORBID-005；REQ-DOC-003、REQ-ED-003/004、REQ-PRV-001 沿用已登记映射。
4. 链路：DOC-CONVERT → ED-EDIT → DOC-CONVERT；DOC-CONVERT / ED-EDIT → 共享规划 → PRV-VIEW / ED-EDIT。
5. 生产者：原生 extract_layout / patch_layout（196/197），ED updateSectionSettings（030）、planMeasuredPages（031）及页面对象测量（035）。
6. 消费者：PaginationExtension（BR-ED-DATA-003-RB-ED-ED-EDIT-005）、measurePreviewPages（BR-PRV-DATA-002-RB-PRV-PRV-VIEW-031）、doc.save_from_edit。
7. 空规则块：现有 XML 取子节点/转义 UTIL 与视图坐标换算只处理通用格式/坐标，不拥有编辑决定。
8. boundary：同一 BDocx 加载基线和 sessionVersion 对齐正文、页面设置及来源身份；布局结果只属显示态。
9. 运行时：现有 BDocx 身份和原子保存守卫继续生效；新版本取消旧布局任务，可见测量归一到固定纸张坐标。
10. 不变量：未选中的字段和 OOXML 必须保留；背景、缩放与相同配置不使布局失效；同一文档重排在提交前保留已显示页面。
11. 验证：原生测试覆盖 PAGE 与 NUMPAGES 共存、保护拒写、保存重开；现有 ED/PRV 套件验证同步、分节和缩放；WKWebView 用实测行尾、页框保留和选区坐标补系统证据。按实际改动运行 test:plan、test:related 和治理审计。

| 阶段 | 规则与涉及文件 | 交付证据 |
|---|---|---|
| F1 安全写回 | BR-DOC-DATA-002，native_docx 的布局/部件 XML 与现有 Rust 测试，ED 的当前节页面操作及 doc.save_from_edit | PAGE 独立修改保留非目标内容；不能定位的修改明确拒绝；配置与正文同一保存版本 |
| F2 共用几何 | BR-ED-DATA-003 / BR-PRV-DATA-002，src/documentLayout、两端适配器及已批准的分页核心 | 混合纸张与分节采用同一换页判据；输出保留页码/来源；纯显示变化无正文测量 |
| F3 固定坐标与提交 | BR-ED-DATA-003，Pagination/Editor/CSS 与现有 PaginationSuite | 缩放不改变行尾；同文档配置更新保留已提交页框；替换时校验旧任务、选区与滚动 |

### 后续修复实施与验证记录

- 实施：原生已有页眉页脚按可定位 XML 位置写回，受保护结构拒绝不明确写入。移除一个 PAGE 字段的 DOCX 往返测试比对完整页脚 XML（包含 NUMPAGES、文字和右对齐/加粗）及无关节属性。验证只修改前节时，后续原来继承的节仍保持原值。当前编辑入口支持目标节、变体、仅此节或链接节、页眉或页脚页码、节编号规则。撤除文档设置向本地偏好的双写。
- 布局：两端复用纸张变更和连续分节换页、列几何及有界字段测量。分离首次装载与当前文档变更，等价设置跳过，页眉页脚在有效正文区域不变时复用断点。BDocx 正文固定 100% 排版，外层整页变换并提供适应宽度。保留可见 ProseMirror 的真实行盒测量。
- 验证：实际工作区 72 个路径执行 test:plan / test:related；前端 724，Rust 540 + 5 + 4，测试治理 29，生产构建、TypeScript 和通用治理审计通过。本任务隔离副本匹配 70 个文件，Issue 范围审计通过；两份并行 内化 OOXML 引擎 调研文件保留原处。
- WKWebView：六页合成文档在切换页码、修改底色、重复提交等值配置时，页框最小/最大数均为 6，已显示纸张节点均保留。中文段落在 50/100/150% 和适应宽度下的行尾位置均为 37/74/111/148/185/216。50% 和 150% 下指定位置输入正文并撤销通过。证据来自临时加载生产编辑器的 WKWebView；未覆盖原始用户文件、输入法候选交互或 Word/WPS 逐页对照。
- 未完成：独立记录页眉页脚字段编辑历史并接入正文编辑器撤销；统一两端复杂表格、浮动对象及富页眉页脚的版式投影。两端仍测量各自的正文 DOM，部分复杂页眉页脚在编辑端只保留来源并限制编辑；不能声明两端全面分页一致。


## 后续修复：封面、公式与目录的正文投影

沿用已确认范围和原有规则链。用户在收到替换方案后要求实现。当前编辑器和预览仍测量各自真实正文，编辑控件退出正文布局。封面复用普通段落解析，样式与分页标记来自源 SDT。封面已有字段只改可定位的文字节点，未改 OMML 从当前来源段落复用。目录首次打开显示源缓存，预览水印由当前页的页眉页脚变体决定。复杂对象编辑能力另行评审。验证用原有自动化套件及同一份 02 样本的 WKWebView 和 OOXML 往返。

### 实施与验证记录

- 实施。移除纸面内的封面表单、公式控件占位和目录卡片。封面段落复用源样式，显式换页跟随源 SDT。恢复旧封面快照时按同一基线和来源位置补齐样式并保留未保存的字段。段内分页允许在行内公式前后断行，公式整体留在同一页。预览从实际选中的页眉页脚部件取得水印。
- 自动化。对实际工作区 77 个路径运行 test:plan / test:related，前端 724 项、Rust 540 + 5 + 4 项、测试治理 29 项通过。TypeScript、生产构建、治理审计和 git diff --check 通过。隔离副本中的 75 个任务路径通过 Issue 范围审计，两份并行调研文件在工作区保留。
- 同一原始 02 样本在 WKWebView 的编辑与只读预览中均为 3 页。封面四段，标题居中、28pt、#0F4761，打开封面编辑浮层前后纸面尺寸相同。目录读取 4 条缓存。预览水印结果为第 1 页空、第 2–3 页「草稿」。两端各 4 条公式，无 KaTeX 错误。行内公式开关编辑框的测量宽度均为 74.39 CSS px。
- 跨页验收。短页合成段落包含 21 个行内公式，生成 3 页及 2 个段内页缝，公式节点完整。
- 写回验收。用 02 的编辑器序列化 HTML 写入临时副本，无改动时 document.xml 与源一致。通过封面控件修改标题后仅目标文字变化。单独修改公式旁正文时，源文档四处 OMML 逐字节一致。
- 未决。旧快照曾丢失的目录缓存和显式清空无法区分，历史快照未自动补写目录。含复杂绘图的封面和不受支持的 OMML 不扩大编辑范围。表格结构重建时的公式来源定位以及 Word/WPS 全文逐页对照另行处理。

## 后续修复：编辑交互、对象投影与保存保护

人类要求实施同一 01 样本审计发现的问题，并扩大到常规与特殊格式的复现测试。沿用已确认文件范围与 BR-DOC-DATA-002、BR-ED-DATA-003、BR-PRV-DATA-002。编辑器通过 ProseMirror Decoration 挂载几何；资源重新挂载不构成排版输入变化。装载可显式替换整个会话内容，普通编辑不能删除受保护源，DOC 保存独立校验。复杂对象的显示、编辑和原件保存分别验证。

### 实施与验收

- 去除测量阶段对可编辑正文的宽度、位置写入；分节几何只通过 ProseMirror Decoration 提交。图片资源变化按来源和固有尺寸失效，图片拖宽使用实际屏幕比例。原始 01 在空闲窗口无重复加载、分页结算及图片/公式 DOM 替换。
- 原始 01 在 WKWebView 的 50%、100%、150% 下真实鼠标选中图片、拖宽、撤销，并打开 3 条公式的编辑框。拖动 18 屏幕像素，源宽 240 CSS px 分别写入 276、258、252 CSS px。输入封面标题经过正文选区和撤销。编辑纸面显示图表、文本框和修订。编辑与预览均为 4 页，编辑表格有行级页缝并避开垂直合并组。
- 原始 02 完成 27 个浏览器断言，覆盖输入、选区替换、删除、粘贴、撤销重做、粗斜下划线删除线、字色高亮、链接、上下标、对齐、列表缩进、表格编辑和底纹、合并拆分、插入分页与刷新目录。回归发现工具栏旧封面入口及受保护末块触发自动补空段，已修复。
- 保存重开。01 和 02 的编辑器序列化后无修改保存逐字节一致。单改 01 封面或公式只修改目标文字或 OMML。02 的格式写入后重开，原公式和受保护段落仍一致。含单元格图表的临时副本保留整表原 XML；移除该表保护标记和整篇删除均被拒绝。原件保持不变。
- 自动化。81 个实际路径执行 test:plan 和 test:related；前端 724 项、Rust 540 + 5 + 4 项、测试治理 29 项通过。TypeScript、生产构建、通用治理审计和 git diff --check 通过。隔离副本的 79 个任务路径通过 Issue 范围审计，两份并行调研文件留在工作区。
- 未决。含无法可靠写回的复杂对象或公式的表格整表保留，当前为只读；部分复杂图表仍使用简化显示。未逐页对照 Word/WPS、验证输入法候选或验证表格行内跨页与复杂浮动对象的全部组合。

## 后续修复：纸面公式编辑

人类要求实现公式原位编辑，并明确批准引入 MathLive 及扩展 package.json / package-lock.json。BR-ED-DATA-003 与 BR-DOC-DATA-002 保持生效。公式内部选区由可视组件管理，正文仍以整体公式参与测量。编辑事务即时进入正文历史，撤销恢复原式；保存端拒绝不能可靠转换的输入。

### 本轮实现和系统验收

- ED 原位交互由 MathLive 接管。公式静态显示使用 KaTeX，首次进入编辑时加载本地脚本和字体。点击坐标在编辑视图首帧排版后转换为公式内部选区。回车、离焦或横向离开公式后回到静态显示。正文历史记录同一公式的连续输入。
- DOC 将受支持的结构写为 OMML。无法写回的命令和缺失参数返回明确错误。复用未改动公式的原 XML，受保护源公式不能通过改写同段 HTML 移除。非标准分式样式保留源 XML 并限制编辑。
- macOS WKWebView 使用临时窗口实际发送鼠标与键盘事件。块级分母从 `2a` 改为 `3a`，撤销恢复 `2a`，重做后回车退出。行内上标从 2 改为 3，点击只读公式未挂载编辑器。原生 DOCX 测试验证分母写入与重开，以及未改动的行内 OMML 字节一致。
- 自动化。实际工作区的 83 个路径通过 `test:plan` 和 `test:related`，前端 724 项、Rust 549 项、测试治理 29 项通过。TypeScript、生产构建、通用治理审计及差异检查通过。隔离副本排除两份独立的 内化 OOXML 引擎 调研文件后通过 Issue 范围审计。
- 未决。编辑范围由 DOCX 可写结构决定。复杂表格内的公式仍由源保护逻辑处理。同段多个相同公式无法可靠匹配原式时显式拒绝写回。未逐项验证 Word/WPS、输入法与不同缩放下所有数学结构。

## 后续修复：受保护对象的选中与局部文字编辑

沿用已确认范围。图表等受保护对象的整块选中由 ED 明确显示。可定位的 VML 文本框和修订/批注段落只开放原文的普通文字，保留对象结构、修订内容与批注边界。DOC 从同一基线源 XML 解析可写位置并校验提交，只替换对应 w:t。旧快照从相同来源恢复局部文字模型。

### 实施与验收

- ED 选中图表时显示边框。支持的文本框和修订段落提供普通文字的原位选区、复制粘贴、撤销重做和整块选择。事务校验拒绝删掉对象、改变段落和文字节点边界或改写修订节点。旧快照按匹配基线、对象类型和来源位置补齐可编辑结构。
- DOC 保存从基线重定位普通文字节点并逐一校验，保存重开保留文本框外框、修订和批注引用。原始 01 草稿的 WKWebView 真实鼠标点选图表并显示边框，拖选两处普通文字并输入、撤销重做。文本框选择后复制只读出选中文字，粘贴可撤销。原始 02 的普通段落输入与撤销、图片点选通过。
- 01 无改动保存与源文件逐字节一致。编辑后 `word/document.xml` 仅两处目标文字改变，图表和批注部件逐字节一致。既有归档写入器仍会重新排序关系项并补齐默认图像类型。验证只对临时副本写入。
- 仍只保留图表数据、修订操作、批注操作、无法安全定位的复杂文本框和表格内受保护对象。未用 Word/WPS 对编辑后文件做视觉对照，未实测输入法候选。
- 自动化。84 个实际路径通过 test:plan 和 test:related。前端 724 项、Rust 540 项单元测试及 9 项集成测试、测试治理 29 项通过。TypeScript、生产构建、治理审计和 git diff --check 通过。隔离工作区的 82 个任务路径通过 Issue 范围审计，两份并行调研文件保留原处。

## 后续修复：行内修订处理和文本框边框整选

用户确认实施逐条接受或拒绝行内修订，以及点击 VML 文本框边框整选。沿用当前 Scope 和 BR-DOC-DATA-002、BR-ED-DATA-003。修订按加载基线、段落与修订 ID 定位，处理后保留无关修订和批注边界。普通删除仍不能移除受保护对象。保存返回处理段落的规范内容并与新基线同步。复杂或不可定位修订继续受保护。

### 实施与验收

- 红框中的行内插入和删除修订各自提供接受、拒绝。保留的文字立即可选可改，保存前的修订处理与普通输入可分别撤销和重做。保存后按新基线重投影目标段落。旧快照按同一基线补齐修订 ID 并保留未保存的普通文字。原生保存拒绝来源基线变化、未知 ID 和不能唯一定位的修订。
- VML 文本框四边可整选，选中轮廓及角标与文档原边框区分，框内正常拖选。受保护对象的整块删除仍受原保护约束。
- 原始 01 草稿在临时 macOS WKWebView 中实际点击蓝边整选、拖选框内文字、点击接受插入、撤销重做、继续编辑保留的文字，并拒绝删除修订。用交互产生的 HTML 写入临时副本，保存重开且无修改再次保存逐字节一致。逐条与合并保存得到相同的包部件。逐字节核对正文目标修订之外的 XML、批注、图表及单独保存时未处理的修订。原件保持不变。
- 85 个实际路径通过 test:plan 与 test:related。前端 726 项、Rust 单元测试 540 项及集成测试 9 项、测试治理 29 项通过。TypeScript、生产构建、治理审计与 git diff --check 通过。隔离工作区的 83 个任务路径通过 Issue 范围审计。
- 未决。支持可唯一定位的单文字节点行内插入和删除修订。多文字节点、跨段、移动和格式修订仍保留原结构。修订提交后以新基线为准。未做 Word/WPS 对照和中文输入法候选实测。

## 后续优化：目录生成、跳转与写回

用户要求实施目录优化，沿用已确认的 DOC/ED/PRV 范围与 BR-DOC-DATA-002、BR-ED-DATA-003、BR-PRV-DATA-002。已有目录打开时保留缓存；生成与刷新采用同一标题提取。目录条目绑定标题，分页页码来自当前页面结果。手动目录通过显式转换进入正文。未变更的目录保留原 XML；更新时维护标题锚点、页码字段和可可靠保留的来源结构。复杂字段的重建须明确拒绝。

### 实施与验收

- 编辑器插入和更新共用标题提取。打开原文件保留目录缓存且不改变文档，已定位条目从当前分页结果显示页码。编辑与预览可点击跳转；同名标题在生成后按独立身份定位。目录名称独立编辑，显式转换为手动目录保留当时的条目、缩进和已显示页码，转换可撤销。
- 原生写回按源结构保留未变更目录。更新支持的目录时保留 SDT 属性、源字段的受支持选项、标题段落及可匹配的条目样式；创建正文书签、目录链接和 PAGEREF 字段。自定义目录字段不能安全更新时保留源 XML，目录名称可独立写回。目录页码写回使用生成或更新后已提交的分页结果。
- 原始 01 的 WebKit 编辑和预览均显示 4 条源目录并能鼠标跳转。更新为 7 条后验证编辑和预览页码为 2、2、2、2、2、3、3，手动转换保留页码且可撤销。原稿无修改保存逐字节一致；更新副本的目录 SDT 属性、批注及图表保持原样，7 条书签、超链接与页码字段逐条配对，保存重开预览再次点选通过。
- 26 个实际路径执行 test:plan 和 test:related；前端 726 项、Rust 单元 540 项和集成 9 项通过。TypeScript、生产构建、通用治理审计和差异检查通过。24 个范围内路径通过隔离 Issue 审计；两份独立的 内化 OOXML 引擎 调研文件留在工作区。
- 未决。特殊自定义目录字段仅保留；编辑端自动目录仍是单个分页块，超长目录尚未支持逐条跨页。未做 Word/WPS 对照。

## 后续修复：DOCX 编辑治理审计收敛

以 d238e2b 为基线，按用户授权修复已审计的兼容写回分支、目录与页面设置错位、导航重复规则、重复解析和治理缺口。复用 DOC-CONVERT、ED-EDIT、PRV-VIEW 及原 Scope。旧配置在 DOC 入口迁移为版本化分节设置；不能无歧义迁移或安全编辑的页对象明确拒绝。正文与目录消费同一份有效分节配置。验证包括旧页脚 NUMPAGES 原样保留，以及同次保存目录与新页边距生效。

### Task Runtime Report

- `task_type` 为 CODE_CHANGE，`governance_phase` 为 VALIDATION。Scope 沿用本 Issue Trace 的显式确认。实际变更 27 个路径，涉及 DOC 写回、ED/PRV 目录定位、对应测试、规则、索引和产品能力注册；文件清单以本轮提交前工作区差异为准。
- `mapping_chain` 已连接 BR-DOC-DATA-002、BR-ED-DATA-003、BR-PRV-DATA-002 与三条现有链路，打开、写回、受保护内容和共用目录定位的标注已纳入 ADUS。链路登记指向实际执行的路由或组件集成测试。
- `test_impact` 已按实际路径执行选择器，运行产品能力和测试治理检查、前端全量、TypeScript、Rust 全量以及治理审计。前端 726 项、Rust 单元 540 项和集成 9 项通过。生产构建和 27 个范围内文件的隔离 Scope 审计通过。
- `validation` 的样本验证。旧格式快照修改页脚文字后，当前默认页脚仍包含 NUMPAGES。同次更新目录并增加 15 mm 左边距后，OOXML 左边距从 1440 变为 2290 twips，目录右对齐制表位从 9026 变为 8176 twips。
- `unresolved_items`。本轮样本证据覆盖实际 DOCX 读写和包内 XML，桌面端 Word/WPS 对照未运行。超长自动目录逐条跨页仍按上轮记录保留为待办。仓库扫描仍报告非阻断标注候选。

## 后续修复：分节校验与保存版本

沿用本 Issue 已确认的 Scope 和 DOC-CONVERT、ED-EDIT、PRV-VIEW。分节写回按来源边界的有序身份校验，页面属性按发生改变的字段写回。Binder 自动目录的制表位与条目缓存独立更新。已失去引用的 Binder 生成页对象与对应包登记一并回收。BDocx 保存回执仅结算提交版本和原会话，无旧页面设置的同基线快照沿用来源分节。

不等宽分栏从源 OOXML 保留列宽并明确报告分页限制。完整支持需要按列宽测量续行，在不同宽度的列之间映射字符位置和跨栏表格。本轮保留这项重构待评审。

### Task Runtime Report

- `task_type` 为 CODE_CHANGE，`governance_phase` 为 VALIDATION。结合上轮未提交改动，在已确认 Scope 内按 36 个实际路径执行影响计划和回归，工作区其他原型及调研改动独立保留。
- `mapping_chain` 沿用 BR-DOC-DATA-002、BR-ED-DATA-003、BR-PRV-DATA-002。新增页对象回收标注，修正页面设置与保存块的类型和边界；内存 ZIP 序列化工具以空规则登记在 DOC triage。测试和索引随实际实现刷新。
- `validation` 自动化。前端 728 项、Rust 单元 541 项及集成 9 项、测试治理 29 项通过。TypeScript、生产构建、产品能力审计、通用治理与隔离范围审计通过。
- `validation` 临时 DOCX 复现。分节交换及同时改页边距均拒绝写回，原序改字成功；自定义纸张旋转保留 9000 × 13000 twips；只改边距后目录制表位为 8176 twips；连续编辑页脚保留 NUMPAGES，首次生成后包内条目数保持 18。隔离会话测试覆盖旧保存事件、较新输入和脏态。
- `unresolved_items`。逐列重排尚未实现。本轮验证分栏数据保留、预览错误提示与其他正常分页，未做 Word/WPS 逐页对照。
