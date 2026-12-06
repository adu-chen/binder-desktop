---
文档编号：AG-OPT-M4-01
文档状态：A
负责模块：AG, SYS
文档职责：M4（WP4.1 Eval 驱动的工具人体工学与分场景 Prompt 精调 + WP4.2 评测盲区修复与 E28 扩面 + WP4.3 模型档位 Profile 外置与多模型横向标定 + WP4.4 历史协议默认直连锁定）修改前溯源（Issue Trace）
关联基线：evals/binder-eval-32/reports/m3-v3-t1.md（overall=90.92/100，E21=100、E22=95 达标；实证暴露 4 处根因可量化优化点：E18 propose_workbook_ops 传原始值报错+重读待裁决空表致 15 轮死循环、E01 主动提及后台文档、E07 短文拆分两张碎片卡、E24/E05 评委预览截断盲区及 E18 XLSX 提案未纳入 rawRun.diffs）
---

# Issue Trace — AG-OPT-M4-01（Agent 优化 M4：分场景收敛、评测真相补齐与多模型横向标定）

## 1. 用户可见症状
1. **`E18`（53.33 / 15 轮）工作簿建表反复试探与重提循环**：
   - `propose_workbook_ops` 工具 Schema 仅写 `set_value({sheetId,row,col,op:"set_value",value})`，未接受自然 JSON 标量（字符串/数字/布尔），导致模型首轮传 `"value": "部门"` / `"value": 20` 报 `AG_TOOL_ARG` 后耗费 4–6 轮猜 `{type:...}` / `{kind:...}`；
   - 提案成功后，模型调用 `read_workbook_session_range` 看到未接受的底稿仍为空，误以为写入失败又连续重提 2 次，撞上 `maxIdenticalToolRepeats=3` 与轮次上限；
   - 同时 `verification.rs` 评测收集器只查 SQLite `pending_diffs`，未收集内存态 `de::xlsx_diff::list_xlsx_proposals`，导致 L3 Judge 看到 `diffs: []` 误判为空。
2. **`E01`（55 / L3=5）纯交流收尾过度热心**：用户说“行，今天先这样，谢谢”时，模型瞄到 `CurrentDocument` 中的草稿主动说出“周一如果要改那句关于测试环境的表述，跟我说一声就行”，违反克制收尾原则。
3. **`E07`（64.09）全文去 AI 腔拆成两张碎片 DiffCard**：对仅 2 段的短文分两次调用 `propose_edit(replace_block)`，导致每张独立卡片的 `afterContent` 都残留另一段未改的 AI 套话，审阅体验割裂且命中 `forbiddenDiffPatterns`。
4. **`E24`（65 / L3=15）与 `E05`（92.14 / closure=5）评测裁判截断盲区**：
   - `E24` 实际生成了完整 8 章、4,903 字符的白皮书，但 `score_l3_judge.mjs` 将 `afterPreview` 截断在 2,500 字符（恰在第 5 章中途），致使 Judge 误判“第 5 章截断未写完”；
   - `E05` 实际完整输出 4,152 字符，但 `score_l3_judge.mjs` 将 `finalAnswer` 截断在 4,000 字符，致使 Judge 误判“结尾截断”。
5. **多模型标定与配置散落**：`REASONING_DOMINANT_PERCENT = 60` 硬编码在 `turn_loop_provider.rs`，分批建议字数公式硬编码在 `turn_prompt.rs`，缺少统一的模型运行时 Profile 抽象与 `deepseek-flash` vs `deepseek-v4-pro` 实测横向标定数据。
6. **纯 Rust 诊断闭环与旧协议防回归**：`E28`（Markdown 标题跳级 + 未闭合代码块 → `hostDiagnostics[]` 自动修复闭环）不依赖 WebView 却仍滞留在 T2；旧协议常量（`BATCH_TOOL_PROTOCOL` / `LEGACY_TOOL_PROTOCOL`）需明确隔离为历史回放兼容，锁定新回合 100% 走直连协议 `native-business-tool-v1`。

## 2. 入口点
- **WP4.1（工具人体工学 + 分场景 Prompt 精调）**：
  - `src-tauri/src/ag/xlsx_edit_tools.rs`（`exec_propose_workbook_ops` 归一化 `set_value.value`：兼容标准 `{kind,value}`、原始 JSON `string/number/bool/null` 与 `{type,value}` 别名，并补单测）
  - `src-tauri/resources/prompts/format/xlsx.md`（明确 `set_value` 传值格式、一次批量提交数据与公式、以及 `status=pending_proposal` 后勿重读空白底稿重复提交，直接基于 `proposal.samples` 汇报试算汇总）
  - `src-tauri/resources/prompts/craft/working_mindset.md`（补充纯问候/致谢/告别场景严禁提及后台打开文档内容、错别字或虚构下次待办）
  - `src-tauri/resources/prompts/craft/common.md`（强化去 AI 腔真实数据约束 + 短文全文润色优先单次 `propose_edit(replace_document)` 一次交付完整干净卡）
  - `src-tauri/src/ag/skill_registry.rs`（微调 `domain/fiction-creative` 目录描述覆盖润色去 AI 腔场景，保持目录总预算 ≤ 260 tok）
  - `src-tauri/src/ag/turn_prompt.rs`（精简强化 `directive/chunk_budget` 引导超 4 章长文结合 `update_plan` 拆批连续交付）
- **WP4.2（评测基础设施盲区修复 + `E28` 晋级 T1）**：
  - `src-tauri/src/ag/verification.rs`（`run_eval_case_from_env` 补充收集 `de::xlsx_diff::list_xlsx_proposals` 试算样本进入 `rawRun.diffs`）
  - `evals/binder-eval-32/scorers/score_l3_judge.mjs`（`finalAnswer` 与 `afterPreview` 提至 8,000 字符头尾保真+大纲摘要、剥离 `<think>`、重试增至 3 次）
  - `evals/binder-eval-32/scorers/scorers.test.mjs`（补充 Judge 解析 `<think>` 与长文摘要保真单测）
  - `evals/binder-eval-32/cases.json`（仅将纯 Rust Markdown 诊断闭环题 `E28` 由 `T2` 晋级 `T1`，不放松任何 L2/硬门禁断言）
  - `evals/binder-eval-32/run_eval.mjs`（补充 `--compare` 两份报告横向对比渲染能力，支持多模型与跨版本量化对比）
- **WP4.3（模型档位 Profile 外置化与多模型标定）**：
  - `src-tauri/src/ag/prompt_runtime.rs`（在 `ModelCapacity` 增加模型档位运行参数 `reasoning_dominant_percent` 与 `suggested_chunk_chars`，按 provider/model 配置并支持网关目录 limits 扩展与测试覆盖）
  - `src-tauri/src/ag/turn_loop_provider.rs`（`length_retry_directive` 消费模型 Profile 的 `reasoning_dominant_percent` 而非硬编码常量）
  - `src-tauri/src/ag/turn_prompt.rs`（消费模型 Profile 的 `suggested_chunk_chars`）
- **WP4.4（历史协议默认直连锁定与债务边界标注）**：
  - `src-tauri/src/ag/model_output.rs`（明确标注 `BATCH_TOOL_PROTOCOL` / `LEGACY_TOOL_PROTOCOL` 为历史回放只读兼容边界，新增新回合默认直连协议守卫单测，不删既有历史回放单测）

## 3. 相关规则
- `BR-AG-DATA-002`（Prompt 分层装配、预算控制与模型容量/档位策略）
- `BR-AG-DATA-004`（当前轮次原则与直连业务工具协议边界）
- `BR-AG-DATA-014` / `BR-AG-DATA-017`（可编辑 XLSX 工作簿提案只经隔离试算生成 DiffCard、绝不直写磁盘或修改只读原件）
- `BR-AG-OBS-002` / `BR-AG-OBS-003`（既有脱敏标量遥测键与 `hostDiagnostics` 观测不退化）
- `X-FORBID-006`（所有写工具一律经 DiffCard 审阅，不直写磁盘）

## 4. 相关链路
- `AG-TURN`、`AG-TOOL`

## 5. 生产者块
- `[BR-AG-DATA-014-EFFECT-AG-AG-TOOL-303]` `src-tauri/src/ag/xlsx_edit_tools.rs::exec_propose_workbook_ops`
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-120]` `src-tauri/src/ag/skill_registry.rs::render_skill_directory_prompt`
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-031]` `src-tauri/src/ag/turn_prompt.rs::prepare_turn_prompt`
- `src-tauri/src/ag/prompt_runtime.rs::model_capacity`

## 6. 消费者块
- `src-tauri/src/ag/turn_loop_provider.rs`（消费 `ModelCapacity` 的 `reasoning_dominant_percent`）
- `src-tauri/src/ag/turn_prompt.rs`（消费 `ModelCapacity` 的 `suggested_chunk_chars` 与 `format/xlsx.md` / `craft/*`）
- `src-tauri/src/ag/verification.rs` + `evals/binder-eval-32/`（消费真实 `diffs`、XLSX 提案样本与 L3 裁判评估）

## 7. 路径上的空规则块
- `src-tauri/resources/prompts/craft/working_mindset.md`、`src-tauri/resources/prompts/craft/common.md`、`src-tauri/resources/prompts/format/xlsx.md`（运营配置提示词资产，不标 `@GOV`，见 `prompts.rs` 文件头声明）
- `evals/binder-eval-32/**`（离线评测夹具、评分器与报告）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（若 `@GOV` 签名变化则由 `npm run governance:generate` 自动刷新）

## 8. boundary 假设
- **`propose_workbook_ops` 归一化边界**：仅对 `set_value` 的 `value` 字段做类型化归一化，绝不绕过 `authorized_targets`、`.binder/xlsx_manifest.json` 可编辑校验、`MAX_AGENT_XLSX_OPS_PER_BATCH` 预算限制或 `create_xlsx_proposal` 隔离试算与 `hostDiagnostics[]` 校验；不改写任何只读原件，不直写磁盘。
- **L1 Schema 与 KV-Cache 边界**：不新增任何 L1 工具，不修改 `propose_workbook_ops` 的 L1 Schema 长度，`sm_broadcast.rs` 继续严格守住 `slim_tools == 28`、`slim_tok <= 6,500`、`total_reduction_pct >= 45%`。
- **评测诚信边界**：不放松 `cases.json` 任何硬门禁（G1–G5）或 L2 断言（含保留 `E05` 原规则）；`score_l3_judge.mjs` 仅扩大预览窗口与保留头尾大纲，避免把评测截断误当成模型截断。

## 9. 运行时假设
- 本地开发网关 `http://127.0.0.1:8787` 已就绪且通过 `GET /models` 暴露 `deepseek/deepseek-flash` 与 `deepseek/deepseek-v4-pro` 两档主力模型，可用于 M4 双模型同集横向标定。
- 10 个强依赖前端 WebView `UiBridge` 的 T2 用例（`E11..E15`、`E19`、`E20`、`E27`、`E31`、`E32`）与 `P01` 的 DOCX 正文回填在无头 Rust 进程内无法真实驱动 TipTap/DOM，保持诚实标记为 T2（不伪造 Mock），在最终报告中明确区分“已自动化实测”与“需真实桌面端 T2 验证”。

## 10. 疑似不变量破坏
- **风险 1（`set_value` 标量归一化误吞非有限浮点数或非法对象）**：**对策**：对 `Number` 严格校验 `as_f64().filter(|n| n.is_finite())`，对非法对象原样交由 `XlsxCellPatch` 反序列化报错 `AG_TOOL_ARG`，保留精确错误反馈。
- **风险 2（`ModelCapacity` 新增字段影响既有构造字面量）**：**对策**：`ModelCapacity` 在 `prompt_runtime.rs` 内部集中构造（或提供默认/完整字段），全仓 `cargo test --lib` 覆盖全部调用点与边界单测。
- **风险 3（`deepseek-v4-pro` 单题推理耗时较长导致 `run_eval.mjs` 默认 180s 超时）**：**对策**：执行 `m4-v4-t1-pro` 时显式传 `--timeout-sec 300`，网关侧 `deepseek-v4-pro` `roundDeadlineSecs=1200` 已匹配。

## 11. 验证计划
1. **自动化单测与治理门禁**：
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib`（含新增的 `xlsx_edit_tools` 归一化单测、`prompt_runtime` 模型 Profile 单测、`turn_loop_provider` 推理占比阈值单测、`model_output` 直连默认协议守卫单测）
   - `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`（确认 `slim_tools=28`、`slim_tok <= 6,500`、`total_red >= 45%`）
   - `node --test evals/binder-eval-32/scorers/scorers.test.mjs`
   - `npm run test:plan -- --files ...`、`npm run governance:generate`（如需要）与 `npm run governance:audit`（归档后 56/56 全绿）
2. **真实 `Binder-Eval-32`（22 题 T1，含晋级的 `E28`）双模型横向标定**：
   - `m4-v4-t1-flash`（`deepseek/deepseek-flash`）：验证 `E01` / `E07` / `E18` / `E24` / `E28` 达标，整体总分 ≥ 93 且硬门禁 0 违规；
   - `m4-v4-t1-pro`（`deepseek/deepseek-v4-pro`）：同集 22 题横向标定，产出 Flash vs Pro 六维/耗时/轮次/缓存对比矩阵。
3. **文件范围结论（Scope Lock 输入）**：见 `.governance/scopes/AG-OPT-M4-01.json`。
