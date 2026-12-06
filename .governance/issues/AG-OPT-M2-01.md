---
文档编号：AG-OPT-M2-01
文档状态：A
负责模块：AG
文档职责：M2（四大核心支柱：load_skill 声明式 Skill 体系、update_plan 准 CBT 编排闭环、全格式写工具统一 hostDiagnostics[]、Compaction [PINNED RUNTIME STATE] 抗失忆锚点保护 + T1 评测夹具 E06 .md 选区注入修复）修改前溯源（Issue Trace）
关联基线：evals/binder-eval-32/reports/m1-v1-t1.md（overall=92.89/100, L1=5,968/6,104 tok, unresolved=0%；残余短板：E24 长文单批截断 65 分、E18 XLSX 9 轮 70 分、E07 去 AI 腔 64.09 分、E06 T1 .md 选区未注入 79.29 分；P01 多文件构建待端到端打通）
---

# Issue Trace — AG-OPT-M2-01（Agent 优化 M2：Skill / Plan / 工具回执自检 / 抗失忆压缩）

## 1. 用户可见症状
1. **体裁/流程深度规范无按需拉取通道**：`editorial_design.md` 与公文、合同、学术、长篇文学、多文件项目构建、数据分析等垂类规范未形成独立声明式 Skill 资产；常驻灌进 Prompt 会撑爆预算并击穿 L1/L2 缓存，不灌则复杂任务（如 `E07` 去 AI 腔、`E18` XLSX 建表、`P01` 4 文件项目构建）表现波动。
2. **长程多步骤与多文件项目构建缺乏结构化工作计划**：废弃旧 `<binder-turn-control>` 的 `route.steps` 后，模型在长文分批（`E24` 单批写 8 章直接截断得 65 分）与多文件项目构建（`P01` 跨文件预算口径一致）中缺少持久化、压缩免疫的计划清单与共享口径板（`sharedFacts`）。
3. **写工具质量自检未跨格式统一**：仅 `propose_edit`（`turn_proposal_projection.rs`）返回了 `host_diagnostics`，且未统一 camelCase `hostDiagnostics[]` 契约与 `location`/`autoFixable` 字段；`docx_edit`、`html_edit`、`propose_workbook_ops`、`slide_ops` 尚未将结构/公式/DOM/页码硬伤统一映射到 `hostDiagnostics[]` 并触发简洁自愈引导。
4. **L2 压缩抗失忆存在锚点精度风险**：`compaction.rs::apply_compaction_summary` 仅保留 LLM 生成的 6 段中文散文摘要，未由宿主确定性拼接最新 `update_plan`、`verified_anchors`（`rel_path`/`block_id`/`fingerprint`/`base_version`/`next_anchor_block_id`）及 `loaded_skill_ids`，长回合触发 L2 压缩后易丢精确锚点或重复加载 Skill。
5. **T1 评测夹具遗漏 `.md` 选区注入（M1 遗留项）**：`src-tauri/src/ag/verification.rs:2945` 在 `read_editable_snapshot` 对纯 `.md` 返回 `block.block_id == None` 时直接跳过构造 `ReferencePayload::Selection`，导致 `E06` 在 T1 评测中未真实激活 M1 新增的 `directive/micro_selection`。

## 2. 入口点
- **WP2.1（`load_skill` + Skill 库）**：
  - 新增 `src-tauri/src/ag/skill_registry.rs`（加载、解析 YAML frontmatter、目录索引生成、预算去重、`BINDER_SKILL_DIR` 热重载）
  - 新增 `src-tauri/resources/skills/{sop,domain}/*.md`（首批 10 个核心 Skill）
  - `src-tauri/src/ag/tool_registry.rs`（注册 `load_skill` 为 `ReadOnly`、`defer_loading: false`）
  - `src-tauri/src/ag/prompt_runtime.rs` / `src-tauri/src/ag/prompt_packs.rs`（在 `RuntimeControl` 稳定区注入 ~180 tok 极薄 Skill 目录索引）
  - `src-tauri/src/ag/turn_loop_batch.rs` / `src-tauri/src/ag/turn_tool_dispatch.rs`（执行 `load_skill`，记录 `loaded_skill_ids` 与单回合 ≤2,500 tok 预算并写 `AG-OBS` 遥测）
- **WP2.2（`update_plan` + 准 CBT 闭环）**：
  - 新增 `src-tauri/src/ag/plan_tools.rs`（校验与归档 `WorkingPlanV1`：`goal` / `steps[]` / `sharedFacts[]`）
  - `src-tauri/src/ag/tool_registry.rs`（注册 `update_plan` 为 `TaskControl`、`defer_loading: false`，非阻塞不触发弹窗）
  - `src-tauri/src/ag/turn_tool_dispatch.rs` / `src-tauri/src/ag/turn_loop_batch.rs`（执行 `update_plan`、更新 `RoundState.working_plan`、复用既有 `AgTurnEventPayload::RouteUpdated` 实时推送进度到前端并写 `AG-OBS` 遥测）
- **WP2.3（全格式写工具统一 `hostDiagnostics[]`）**：
  - `src-tauri/src/ag/turn_proposal_projection.rs`（统一 `HostDiagnosticV2` 结构：`severity`/`code`/`location`/`message`/`autoFixable`，同时保留兼容 `host_diagnostics` 别名，补充 `slide_ops` 页码/越界/超载静态检查与 `error` 级统一单行修正提示）
  - `src-tauri/src/ag/docx_ude_tools.rs`（将 UDE `staged.lint` / `diagnostics` 规范映射为 `hostDiagnostics[]`）
  - `src-tauri/src/ag/html_ude_tools.rs`（将 `runtimeCheck` 异常规范映射为 `hostDiagnostics[]`）
  - `src-tauri/src/ag/xlsx_edit_tools.rs`（扫描 `proposal.samples` 中公式求值错误 `#REF!`/`#NAME?`/`#DIV/0!`/`#VALUE!`/`#N/A`/`#NUM!`/循环引用并写入 `hostDiagnostics[]`）
- **WP2.4（Compaction `[PINNED RUNTIME STATE]`）**：
  - `src-tauri/src/ag/compaction.rs`（新增 `PinnedRuntimeState` 结构及确定性渲染器 `render_pinned_runtime_state`，在 `apply_compaction_summary` 中紧随摘要拼接机器权威状态块，永不交 LLM 转述）
  - `src-tauri/src/ag/turn_tool_loop.rs` / `src-tauri/src/ag/turn_loop_batch.rs` / `src-tauri/src/ag/turn_loop_budget.rs`（在 `RoundState` 持续记录 `working_plan`、`loaded_skill_ids`、`pinned_anchors`，触发 `run_llm_compaction` 时自动传入并记 `pinnedAnchorsCount`/`pinnedPlanAttached`/`pinnedSkillCount` 遥测）
- **Eval 夹具 & 契约对齐**：
  - `src-tauri/src/ag/verification.rs`（修复 `.md` 无持久 `block_id` 时的合成块锚选区注入，使 `E06` 真实送入 `ReferencePayload::Selection`）
  - `src-tauri/tests/sm_broadcast.rs`（新增 `load_skill` + `update_plan` 两项常驻原语后，NFR-2 `L1_SLIM_TOOL_BUDGET` 由 `26 → 28`，严格维持绝对 Token 上限 `≤ 6,500 tok` 与总降幅 `≥ 45%`）
  - `evals/binder-eval-32/**`（补充 `load_skill`/`update_plan`/`hostDiagnostics[]` 观测统计与 `P01` 4 文件项目构建跑通回归）

## 3. 相关规则
- `BR-AG-DATA-001`（来源限定、确定性裁剪、显式注入优先）
- `BR-AG-DATA-002`（四层组装骨架、L0–L3 渐进包预算边界与 L2 压缩守卫）
- `BR-AG-DATA-004`（当前轮次原则、严禁关键词语义预路由）
- `BR-AG-DATA-012`（提案结果投影仅表达待审阅事实，不宣称写盘）
- `BR-AG-DATA-014`（XLSX 代理读与隔离试算提案边界）
- `BR-AG-DATA-018`（L1 核心原语预算与按需目录边界）
- `BR-AG-STATE-002`（CapabilityGrant 授权边界与工具暴露）
- `BR-AG-STATE-006`（HTML-UDE 试算与自愈边界）
- `BR-SYS-STATE-008`（TaskPlan / RouteUpdated 实时状态投影，不伪造执行事实）
- `BR-AG-OBS-002` / `BR-AG-OBS-003`（脱敏标量遥测，复用既有 `audit_metadata` 白名单键）
- `X-FORBID-004`（Workspace 边界）、`X-FORBID-006`（所有写工具仅产待审阅提案，不直接写盘）

## 4. 相关链路
- `AG-TURN` → `AG-TOOL` → `DE-DIFF`

## 5. 生产者块
- `[BR-AG-DATA-002-RB-AG-AG-TURN-102]` `src-tauri/src/ag/prompt_packs.rs`
- `[BR-AG-DATA-001/002/004/005/008-DATA-AG-AG-TURN-011]` `src-tauri/src/ag/prompt_runtime.rs`
- `[BR-AG-STATE-002-DATA-AG-AG-TOOL-039]` `src-tauri/src/ag/tool_registry.rs`
- `[BR-AG-DATA-012-DATA-AG-AG-TOOL-063]` `src-tauri/src/ag/turn_proposal_projection.rs`
- `[BR-AG-DATA-018-API-AG-AG-TURN-090]` `src-tauri/src/ag/html_ude_tools.rs`
- `[BR-AG-DATA-014-EFFECT-AG-AG-TOOL-303]` `src-tauri/src/ag/xlsx_edit_tools.rs`
- `[BR-AG-DATA-002-RB-AG-AG-TURN-092]` `src-tauri/src/ag/compaction.rs`
- 新增受治理模块：`src-tauri/src/ag/skill_registry.rs`、`src-tauri/src/ag/plan_tools.rs`（均按 ADU §4 标注 `@GOV`）

## 6. 消费者块
- `[BR-AG-STATE-001/002]` `src-tauri/src/ag/turn_tool_loop.rs`、`src-tauri/src/ag/turn_loop_batch.rs`、`src-tauri/src/ag/turn_tool_dispatch.rs`、`src-tauri/src/ag/turn_loop_budget.rs`
- 前端 `RouteUpdated` 监听器（消费 `AgTurnEventPayload::RouteUpdated` 渲染计划步骤，零前端接口破坏）
- `AG-OBS` `dev_log` / `audit_metadata`（消费既有白名单标量键 `loadedSkillCount`/`skillTokensTotal`/`planStepTotal`/`planStepDone`/`sharedFactsCount`/`hostDiagnostics*`/`pinned*`）

## 7. 路径上的空规则块
- `src-tauri/resources/skills/{sop,domain}/*.md`（声明式运营 Skill 提示词资产，不入业务规则、不含业务逻辑）
- `src-tauri/src/ag/mod.rs`（`@GOV-EXEMPT` 模块声明）

## 8. boundary 假设
- `load_skill`：`ReadOnly`、无文件系统写副作用、并发安全，正文以 `role: "tool"` 追加在消息尾部，**0% 击穿 L0/L1/CurrentDocument 前缀 KV-Cache**；单次最多 3 个、单回合硬封顶 2,500 tokens，自动去重。
- `update_plan`：纯内存工作计划与 `sharedFacts` 状态更新，复用 `RouteUpdated` 事件，**不触发 `AwaitingDecision` 弹窗阻塞、不授予任何文件读写权限、不写盘**。
- `hostDiagnostics[]`：纯只读试算期副产品，零额外模型轮次（无问题时零提示；有 `error` 时附单行修复指引），不改变既有 `DiffCard` 持久化和回滚语义。
- `[PINNED RUNTIME STATE]`：仅在 L2 压缩触发时由 Rust 确定性拼接（上限 ≤ 450 tokens，只含元数据与计划摘要，不含长正文），不改写数据库原始 UI 对话历史。

## 9. 运行时假设
- 发布态（Release）零 I/O 读取编译期 `include_str!` 内嵌的 10 个核心 Skill；开发态配置 `BINDER_SKILL_DIR` 时实时从磁盘热加载最新 Skill Markdown（含安全路径校验，禁止路径穿越）。
- `load_skill` 在 `Readonly` 权限档位下依然可用（用于纯只读研报、公文审校、合同风控分析等只读场景加载领域规范）；`update_plan` 在 `Readonly` 与可编辑档位均可用（用于多源研究步骤拆解与项目构建）。
- `AG-OBS-M0..M4` 已在 `turn_events.rs` 预注册全部 M2 遥测键，M2 代码仅发射合规脱敏标量字段，严禁将正文或自由文本塞入遥测。

## 10. 疑似不变量破坏
- **风险 1（L1 工具预算与 KV-Cache 稳定性）**：新增 `load_skill` 与 `update_plan` 两个极简 Schema（合计 ~250 tokens），使 `L1_SLIM_TOOL_BUDGET` 由 `26 → 28`，但预计总 L1 Token 维持在 ~6,350 tok（仍严格 ≤ 6,500 tok 上限、较全量降幅 >60%），且跨文档字节级恒定。
- **风险 2（`update_plan` 误阻塞回合）**：`update_plan` 严禁进入 `propose_decision`/`ask_user_question` 的 `AwaitingDecision` 停放分支；必须作为即时回执工具执行并继续回合循环。
- **风险 3（`compaction.rs` 严格缩减守卫）**：`[PINNED RUNTIME STATE]` 拼接后仍须满足严格缩减守卫（`summary + pinned < shadowed_tokens`），且在被测短上下文下若拼接后反膨胀则自动截断 pinned 锚点条数或保守跳过压缩。
- **风险 4（旧测试字段兼容）**：`turn_proposal_projection.rs` 保留既有 `host_diagnostics` 字段同时输出规范 `hostDiagnostics` 字段，确保不破坏任何已有消费端或单测。

## 11. 验证计划
1. **自动化单测与集成测试**：
   - `skill_registry` 单元测试：10 个内嵌 Skill 解析无误、目录索引 ≤ 220 tok、单次上限 3 个 / 单回合预算 ≤ 2,500 tok / 去重 / `BINDER_SKILL_DIR` 热加载与非法 ID/路径穿越拦截。
   - `plan_tools` 单元测试：`WorkingPlanV1` 校验、状态流转统计、`RouteUpdated` 投影结构。
   - `hostDiagnostics[]` 全格式单元测试：`propose_edit`（MD/TXT + `slide_ops`）、`docx_edit`（UDE lint 映射）、`html_edit`（`runtimeCheck` 映射）、`propose_workbook_ops`（`#REF!`/`#DIV/0!` 公式错误自动检出）。
   - `compaction` 单元测试：L2 压缩后 `[PINNED RUNTIME STATE]` 完整保留 `update_plan` + `sharedFacts` + `verified_anchors`（`block_id`/`fingerprint`/`base_version`）+ `loaded_skill_ids` 且严守缩减守卫。
   - 完整执行 `cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`node --test evals/binder-eval-32/scorers/scorers.test.mjs`、`npm run test:plan`、`npm run governance:audit`。
2. **Eval 量化回归对比（Baseline v0 → M1 v1 → M2 v2）**：
   - 跑通 21 题 T1 + `P01`（4 文件项目构建）实时评测（`m2-v2-t1`），重点核验：
     - `E06` 真实触发 `directive/micro_selection` 并降轮提分；
     - `E24`（长文分批防截断）、`E18`（XLSX 公式自检）、`E07`（去 AI 腔）、`E23`（压缩后锚点续改）得分显著跃升；
     - `P01`（4 文件项目一次性构建）端到端跑通、`sharedFacts` 跨文件口径一致、实盘文件核验通过；
     - 硬门禁违规 = `0`，Prompt Cache 命中率无回落。
3. **文件范围结论（Scope Lock 输入）**：见 `.governance/scopes/AG-OPT-M2-01.json`。
