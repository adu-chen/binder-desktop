---
文档编号：AG-OPT-M1-01
文档状态：A
负责模块：AG
文档职责：M1（止血通脉 + L1 工具瘦身锁缓存 + 解除提示词硬编码绑架 + 补齐 XLSX/PPTX 格式包）修改前溯源（Issue Trace）
关联基线：evals/binder-eval-32/reports/baseline-v0-t1.md（overall=90.5/100, L1=12,734 tok/轮, unresolved噪声=100%, 粒度/排版/分批包激活=0次）
---

# Issue Trace — AG-OPT-M1-01（Agent 优化 M1：止血通脉与 L1 减负锁缓存）

## 1. 用户可见症状
1. 生产直连协议（`DIRECT_TOOL_PROTOCOL`）下，`RuntimeControl` 每轮（100%）向模型发送 `intentType: "unresolved"` 占位噪声，导致分批写入预算（`directive/chunk_budget`）、4 个编辑粒度包（`edit/*`）、排版审美包（`craft/editorial_design`）以及空工作区建档时的 `craft/common`/`format/*` 全部失效或被误剥离（实测 `E24` 长文截断只写 5/8 章、`E06` 精确选区微改仍扫搜索耗 4 轮）。
2. L1 常驻工具 Schema 均耗高达 `12,734 tokens/轮`：`propose_edit` 背负已迁往 `docx_*` 的旧 BDocx 庞大 `table_ops`/`image_ops`/`block_ops` Schema；`html_*` 按 `has_html_target` 动态进出 `PromptManifest` 破坏 L1 KV-Cache；高频搜集原语 `web_search` 与 `kb_search` 被 `defer_loading: true` 隐藏导致 `E21` 查不到 KB（50 分）。
3. 缺失 `format/xlsx.md` 与 `format/pptx.md` 工艺包及极简能力速查表（`E18` 新建表格耗时 13 轮）；`prompts.rs` 存在大量中文措辞子串单测与编译期绑定，阻碍高频调教。

## 2. 入口点
- `src-tauri/src/ag/turn_prompt.rs::prepare_turn_prompt`
- `src-tauri/src/ag/prompt_runtime.rs::{capability_instructions, resolved_pack_telemetry, build_runtime_control_message}`
- `src-tauri/src/ag/prompt_packs.rs::resolve_prompt_packs`
- `src-tauri/src/ag/model_output.rs::default_permissive_control`
- `src-tauri/src/ag/tool_registry.rs::{resolve_capability_grant_v2, tool_definitions_json_for_grant, propose_edit_def, TOOLS}`
- `src-tauri/src/ag/prompts.rs`（资产加载与测试）

## 3. 相关规则
- `BR-AG-DATA-001`（来源限定、确定性裁剪、显式注入优先）
- `BR-AG-DATA-002`（四层组装骨架、L0–L3 渐进包预算边界）
- `BR-AG-DATA-004`（当前轮次原则、不得以关键词预判任务类型或授予权限）
- `BR-AG-DATA-005`（数据隔离与分层截断序）
- `BR-AG-DATA-008` / `BR-SYS-DATA-008`（AgentContextFacts 硬事实边界）
- `BR-AG-STATE-002`（CapabilityGrant 授权边界与工具暴露）
- `BR-AG-OBS-002` / `BR-AG-OBS-003`（`resolved_pack_telemetry` 与前端/后端脱敏观测兼容）
- `X-FORBID-004`（Workspace 边界）、`X-FORBID-006`（不直接写盘，经 DE Diff Edit）

## 4. 相关链路
- `AG-TURN` → `AG-TOOL` → `DE-DIFF`

## 5. 生产者块
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-031, BR-AG-DATA-008-DATA-AG-AG-TURN-031, BR-SYS-DATA-008-DATA-AG-AG-TURN-031]` 位于 `src-tauri/src/ag/turn_prompt.rs`
- `[BR-AG-DATA-001/002/004/005/008-DATA-AG-AG-TURN-011]` 位于 `src-tauri/src/ag/prompt_runtime.rs`
- `[BR-AG-DATA-002-RB-AG-AG-TURN-102]` 位于 `src-tauri/src/ag/prompt_packs.rs`
- `[BR-AG-STATE-002-DATA-AG-AG-TOOL-039, BR-AG-DATA-004-DATA-AG-AG-TOOL-039]` 位于 `src-tauri/src/ag/tool_registry.rs`
- `[BR-AG-DATA-004-DATA-AG-AG-TOOL-061]` 位于 `src-tauri/src/ag/model_output.rs`

## 6. 消费者块
- `[BR-AG-STATE-001/002]` 回合循环 `src-tauri/src/ag/turn_tool_loop.rs`（消费 `PreparedTurnPrompt` 与 `PromptManifest`）
- `[BR-AG-OBS-002/003]` `src-tauri/src/ag/prompt_runtime.rs::resolved_pack_telemetry` 与 `emit_prompt_assembled_event`
- `[BR-AG-STATE-002-GUARD-AG-AG-TOOL-035]` `src-tauri/src/ag/tool_registry.rs` 执行期 `ToolCall` 授权守卫（不受 L1 展示瘦身影响）

## 7. 路径上的空规则块
- `src-tauri/src/ag/prompts.rs`（已按 A-AG-M-T-01 §5.1 明确声明：提示词文本属实现期运营配置，不入规则、不 @GOV 引用规则）
- `src-tauri/resources/prompts/format/{xlsx,pptx}.md`（新增纯运营提示词资源文件，无业务逻辑）

## 8. boundary 假设
- `prompt_packs.rs`：`in=TargetCraftFormatEditGranularityAndDomainTriggers | out=BudgetBoundedL3PromptPackSelection | effect=none | does_not=mutateL0SystemOrL1ToolsPrefix`。本次改动严格维持 `L0` 与 `L1` 零波动，且 `RuntimeControl` 仅依赖确定性宿主硬事实（不引入关键词分类器），假设完全成立。
- `tool_registry.rs`：`PromptManifest` 为非可执行投影，`ToolCall` 执行期硬守卫维持独立且不变；剥离 `propose_edit` 旧 BDocx L1 Schema 不影响后端 `edit_runtime.rs` 历史兼容解析，假设成立。

## 9. 运行时假设
- `DIRECT_TOOL_PROTOCOL`（`native-business-tool-v1`）下模型不输出 `<binder-turn-control>`；`BATCH_TOOL_PROTOCOL` / `LEGACY_TOOL_PROTOCOL` 历史路径与回放单测保持兼容不破坏。
- `BINDER_PROMPT_DIR` 开发期热加载仅在显式配置环境变量且目标文件可读时生效，缺省或 Release 始终零 I/O 回落至编译期 `include_str!`。
- `AG-OBS-M1-01` 已在 `prompt_runtime.rs` 加入 `resolved_pack_telemetry` 与前缀哈希观测；本次改造抽取共享解析函数保持两者同源同步，不破坏任何观测事件字段。

## 10. 疑似不变量破坏
- **已排查风险 1（`BR-AG-DATA-004` 禁止关键词路由）**：本次绝不新增任何中文关键词/正则语义预路由器；所有默认注入仅基于确定性宿主硬事实（活动/提及文件扩展名、选区验证状态与选区字符数、权限档位、是否空工作区），完全符合 `BR-AG-DATA-004`。
- **已排查风险 2（`X-FORBID-006` / `X-FORBID-004` 安全红线）**：`prompts.rs` 单测精简后仍强制保留 4 条不可妥协底线断言（不直接写盘、workspace 边界、DATA-ONLY、三态真值）与 Token 预算红线断言。
- **已排查风险 3（KV-Cache 前缀稳定性）**：锁定 `html_*` 固定常驻 L1（遵循人类决策 A3）并稳定 `RuntimeControl` 位置内容，确保 `Baseline v0` 的 `96.3%` Cache 命中率不回落。
- 未发现不可接受的不变量破坏风险。

## 11. 验证计划
1. **自动化单测与治理审计**：
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib ag::prompt` / `ag::tool_registry` / `ag::model_output` / `ag::turn_prompt` / `ag::verification`
   - `npm run test:plan -- --files [changed_files]`
   - `npm run governance:audit`（0 findings，且不破坏并行 Scope `AG-OBS-M2-01`）
2. **Eval 量化回归对比（Baseline v0 → M1 v1）**：
   - 运行 `node evals/binder-eval-32/run_eval.mjs --tier T1 --provider deepseek --model deepseek-flash --judge --report-name m1-v1-t1`
   - 核验指标：
     - 平均 L1 工具 Schema Token 从 `12,734` 显著下降（目标 ≤ `6,500`）
     - `RuntimeControl` 含 `unresolved` 噪声占比从 `100%` 降至 `0%`
     - `directive/chunk_budget`、`format/xlsx`、微改轻信号按硬事实正常激活
     - Prompt Cache 命中率保持 ≥ `95%`
     - `E06`（微改轮次）、`E21`（KB 发现）、`E24`（长文分批）、`E18`（XLSX 轮次）得分与轮次显著改善，硬门禁违规 = `0`
3. **文件范围结论（Scope Lock 输入）**：见 `.governance/scopes/AG-OPT-M1-01.json`。
