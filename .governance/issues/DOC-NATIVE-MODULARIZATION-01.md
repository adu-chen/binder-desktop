---
文档编号：DOC-ISSUE-NATIVE-MODULARIZATION-01
文档状态：A
负责模块：DOC
文档职责：原生引擎职责拆分与规则映射记录
上游约束：ADU.md、ADP.md、A-CORE-C-P-01、A-DOC-M-T-01
直接承接：native_docx 内部重构、标注与行为回归
使用边界：不修复产品行为，不变更前端或保存协议
变更要求：同步派生索引、测试证据路径与 Runtime Report
---

# DOC-NATIVE-MODULARIZATION-01

## 授权与 INTAKE

task_type: CODE_CHANGE；governance_phase: VALIDATION；status: READY。
人类授权原文：「按照建议优化治理这个文件，并且对齐规则映射，对代码进行标注。」
该授权承接本对话已明确的职责拆分、死代码/重复实现清理和公开入口保留建议；不继承主会话的产品布局改造授权。
Phase Gate：既有 REQ-DOC-001/002/003 → BR-DOC-DATA-001/002/003 → DOC-CONVERT 与 DOC G2/G3 已存在；本次仅落实内部组织，不新增产品规则或状态机。

## 1. 用户可见症状

native_docx.rs 共 9218 行，编解码、公式、页面设置与打包集中；存在 unused helper/field、重复转义及错位 @GOV。

## 2. 入口点

保持 doc::native_docx::{build_blank_docx_bytes,docx_to_edit_html,patch_docx_with_html_and_page_setup,patch_docx_with_html,html_to_docx_with_page_setup,html_to_docx,verify_docx_image_layouts,extract_plain_text,markdown_to_docx,docx_to_markdown,PageSetupMeta} 路径及签名。

## 3. 执行路径

routes → edit_chain → native_docx facade → read/HTML/write/package/sections；prv/ref 继续消费原入口。无新并行通道。

## 4. 规则块

BR-DOC-DATA-001：纯 Rust 转换通道；BR-DOC-DATA-002：样式与媒体往返/保留；BR-DOC-DATA-003：会话锚标记。既有四个 IO 标注实际承担编解码策略，退役其旧坐标并记录替代关系；新 RB 标注附着到实际入口，尤其修正 -019 的历史错位。无新增 TERM 需求，内部类型为技术实现词汇。

## 5. 生产者块

旧 IO-DOC-DOC-CONVERT-017/018/019/020 退役，替代坐标见下表；内部业务编解码块按直接职责补标注，不将工具函数伪装为规则 owner。

## 6. 消费者块

edit_chain.rs 的 -016/-004/-021 等委托入口；doc/routes.rs 的 open/save；prv::export；reference DOCX 提取。公开路径不改，调用方无需修改。

## 7. 路径上的空规则块

新标注的通用 XML/转义辅助按 VALID_EMPTY 登记 DOC_triage.md；薄委托沿用被委托块标注，无规则缺失或延期豁免。

## 8. boundary 假设

保存无修改返回原字节，修改块按原流程替换；仅拆分职责，未宣称修复已知复杂对象/分页缺陷。快照和二进制保存协议不变。

## 9. 运行时假设

仍在 DOC 进程内同步执行；不增加外部依赖、网络、子进程；路径与写入权限由既有路由处理；测试从原内联模块迁移，保留断言。

## 10. 疑似不变量破坏

风险为私有符号可见性、共享类型迁移、测试发现路径及标注归属变化。以限定内部可见性、公开入口守恒、函数体差异检查及全量关联测试验证；不绕过检查。

## 11. 验证计划与执行清单

- [x] 拆分并清理已确认冗余，记录原有函数体差异。
- [x] 校准 @GOV 类型/规则/实际边界；空规则分类完整。
- [x] 同步设计实现组织说明、产品测试证据与自动派生索引。
- [x] cargo fmt、实际 changed_files 的 test:plan/test:related、governance:audit --issue、product:audit。
- [x] 记录未解决项；没有修改日志/状态机路由，现有 core_chain/系统测试验证其调用链。

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src-tauri/src/doc/native_docx.rs
  - src-tauri/src/doc/native_docx/**
  - .governance/issues/DOC-NATIVE-MODULARIZATION-01.md
  - .governance/active_scope.json
  - docs/01_modules/DOC/DOC_triage.md
  - docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md
  - .governance/product-capability-registry.json
  - .governance/function-ledger.json
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - docs/00_core/generated/**
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - src/components/**
confirmation: YES
scope_reason: 人类在本侧对话明确授权 native_docx 职责拆分、清理及治理映射；支持文件仅为本变更留痕和派生索引。
```

## Expected Behavior

保持公开调用路径、签名、错误与转换行为；原单文件由 facade 及职责模块替代。仅删除零调用函数和未消费字段、合并等价转义、移除未用参数，归档读写从保存编排抽离；既有测试断言保留。治理标注对应实际实现，不以标注宣称已知缺陷被修复。

## Validation Commands

```text
rustfmt --edition 2021 --check src-tauri/src/doc/native_docx.rs
cargo test --manifest-path src-tauri/Cargo.toml --lib doc::native_docx
npm run governance:generate
npm run test:plan -- --files [actual_changed_files]
npm run test:related -- --files [same_actual_changed_files]
npm run governance:audit -- --issue .governance/issues/DOC-NATIVE-MODULARIZATION-01.md
npm run product:audit
```

## 历史坐标退役与替代

四个旧 IO 坐标原本承载策略分支，不符合 ADU IO 分类；原坐标不再分配或复用。替代为新的 RB 坐标，规则 ID 保持不变。

| 退役坐标 | 替代坐标 | 实现模块 |
|---|---|---|
| IO-DOC-DOC-CONVERT-017 | RB-DOC-DOC-CONVERT-192 | blank.rs |
| IO-DOC-DOC-CONVERT-018 | RB-DOC-DOC-CONVERT-193 | read.rs |
| IO-DOC-DOC-CONVERT-019 | RB-DOC-DOC-CONVERT-194 | patch.rs |
| IO-DOC-DOC-CONVERT-020 | RB-DOC-DOC-CONVERT-195 | patch.rs |

## AI 语义复核（ADU §5.7）

只消费本次变更涉及的 34 个 semantic_review_candidates，不把全仓库候选集当作本任务修复范围。逐项核对了文档规则正文与对应实现；4 个 UTIL 空规则按 triage 管理。

| 规则 | 核对分组 | 结论依据 |
|---|---|---|
| BR-DOC-DATA-001 | Markdown/文本投影 | 原生 DOC 转换与提取入口，进程内执行；输出为 DOCX 字节、Markdown 或纯文本。 |
| BR-DOC-DATA-002 | 样式与媒体编解码 | 字符/段落/表格/公式/SDT/页面元数据各块的 boundary 描述实际转换；归档层处理包条目，未声称完整实现所有复杂对象保护。 |
| BR-DOC-DATA-003 | 会话锚与来源块 | 打开入口通过 block_backfill 产生会话锚；保存入口按 data-docx-index 复用来源块。没有改变锚生命周期。 |

各非主责实现块以 `consumer=` 描述其直接消费者；`archive::read_package/write_package` 由保存编排调用；基础 XML 工具不挂业务规则。四处旧 IO 类型已用新 RB 坐标替换并留痕，未复用退役坐标。

语义复核未发现本次新增 boundary 的核心实体命名漂移；这不是对既有 DOCX 产品缺陷的关闭判定。既有复杂对象全篇替换/表格内保护、TXT 解释等问题不在本内部重构范围，仍需独立修复与产品验收。

## Runtime Report

task_type: CODE_CHANGE
governance_phase: VALIDATION
final_state: READY
issue_trace: .governance/issues/DOC-NATIVE-MODULARIZATION-01.md

changed_files:
- native_docx.rs：由 9218 行收敛为 111 行 facade，既有公开类型与 10 个函数路径保留。
- native_docx/：19 个实现职责模块及 1 个测试模块；归档读取/序列化从保存编排抽离。
- DOC_triage.md 与 DOC 技术设计：记录 4 个纯工具分类及实现职责图。
- product-capability-registry.json：3 处测试证据迁到 tests.rs；产品状态不变。
- ADUS、产品能力派生 HTML/JSON：由生成器刷新；active_scope 仅新增/更新本任务子记录，既有主任务状态保留。

scope:
  mode: explicit
  status: confirmed
phase_gate:
  status: passed
  evidence: 既有 DOC 需求、规则、转换链与计划支撑内部等价重构；没有新增产品行为。
mapping_chain:
  status: complete
  evidence: REQ-DOC-001/002/003 → BR-DOC-DATA-001/002/003 → DOC-CONVERT → 38 个引擎标注（含 4 个空规则工具）→ 原测试及消费者回归；退役坐标及替代关系已记录。
test_impact:
  changed_files: 实际 29 个路径，包含所有未跟踪新增 Rust 文件，输入 test:plan 与 test:related 完全相同。
  unmapped_executable: []
  selection: product:test、test:governance、frontend-full、rust-full、governance:audit
validation:
- cargo check --lib：passed，无新增编译警告。
- rustfmt --edition 2021 --check src-tauri/src/doc/native_docx.rs：passed（包含其子模块）。
- git diff --check：passed。
- 原生 DOCX 定向测试：16/16 passed。
- 同输入 test:plan / test:related：passed（退出码 0）；前端 714/714、Rust lib 537/537 + core_chain 5/5 + sm_broadcast 4/4。
- test:governance：29/29 passed；108 资产、1240 用例。
- product:test：13 项匹配测试通过，其余 16 项为现有脚本 -t 筛选；全部 29 项已另经 test:governance 通过。
- governance:audit --issue：passed，0 findings；product:audit：passed，0 findings。
- 函数体 token 对比：原 161 个函数（含方法/测试）中 156 个函数体不变；删除 css_to_highlight_name，新增 read_package/write_package；仅 4 个原函数体变化（转义委托、未用字段计算删除、未用参数调用删除、保存归档拆分）。原测试函数 16 个、断言宏 174 处均保留，测试函数体 token 不变。
- 真实 WKWebView / Word/WPS 系统验收：未执行；本内部重构不宣称关闭该产品验证。
stop_conditions: 无未解除项。
recovery:
- 拆分编译中发现的跨模块可见性/trait import 与缺失 derive 已在本范围内修正，无禁用检查。
- 全仓 cargo fmt --check 暴露已有范围外文件格式差异（如 ag/block_ops.rs）；未顺手格式化，改以本任务所有 Rust 模块的 rustfmt --check 验证，不宣称全仓格式通过。
unresolved_items:
- 既有复杂对象全篇替换/表格内保护、TXT 解释等产品问题保留，未借内部重构修改行为或降低验证标准。
- html.rs 仍约 1188 行；其中是现存规范化解析逻辑，不因文件行数机械分割。后续若改编辑模型/解析策略须独立设计。
- 辅助类型为内部技术记录，不新增业务 TERM；未升级治理成熟度或 release/system_validation 状态。
- 未执行提交；所有变更保留供人类审阅。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-10 | v1.0 | 承接人类授权完成内部职责重构、冗余清理、规则标注与完整关联验证 |
