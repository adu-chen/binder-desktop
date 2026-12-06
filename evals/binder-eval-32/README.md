# Binder-Eval-32 — Agent 能力量化基线评测套件

基于 [binder_agent_optimization_plan.md](../../docs/) 设计的 Binder Agent 黄金评测集（32 道核心题 + `P01` 一次性 4 文件项目构建综合压测，其中失败恢复专项 10 题占 31%）。

## 目录结构

- `cases.json`：33 题声明式用例、6 维雷达权重、L2 程序断言与 L3 5 项原子 Rubric。
- `scripts/generate_fixtures.mjs`：确定性生成全部 33 组夹具（含数学真值校验的 `sales_200.xlsx`、OOXML `.docx` 与 2 万字以上长文档）。
- `lib/gateway_tee.mjs`：透明 HTTP/SSE 旁路探针，串联在 Binder Rust 运行时与 `cloud/dev-gateway` 之间，精确观测每轮 L1 工具 Schema Token、实际激活 Prompt Pack、`unresolved` 噪声占比、Prompt Cache 命中率与耗时。
- `scorers/score_hard_gates.mjs`：L1 硬门禁一票否决（`G1–G5`）。
- `scorers/score_l2_program.mjs`：L2 确定性程序打分（50 分）。
- `scorers/score_l3_judge.mjs`：L3 结构化 LLM-as-a-Judge 打分（50 分，调用本地 `cloud/dev-gateway`）。
- `run_eval.mjs`：统一 CLI 驱动与 JSON/Markdown 基线报表生成器。

## 快速使用

### 1. 重建夹具 & 验证评分器
```bash
node evals/binder-eval-32/scripts/generate_fixtures.mjs
node evals/binder-eval-32/scorers/scorers.test.mjs
```

### 2. 启动 Binder 本地 AI 网关（需在 `cloud/dev-gateway/.env` 或环境变量中配置可用 API Key）
```bash
cd cloud/dev-gateway && npm start
```

### 3. 运行 T1 无头基线（20 题，直连 Binder 真实 Rust 运行时）
```bash
# 查看题库清单
node evals/binder-eval-32/run_eval.mjs --list

# 跑完整 T1 基线（含 L3 Judge 裁判）
node evals/binder-eval-32/run_eval.mjs \
  --tier T1 \
  --provider deepseek \
  --model deepseek-chat \
  --judge \
  --report-name baseline-v0

# 仅跑指定几题快速回归（不调 Judge，纯 L1+L2）
node evals/binder-eval-32/run_eval.mjs \
  --cases E01,E06,E21,E23,E26 \
  --report-name smoke-v0

# 对已采集的原始报告重新打分（零模型重跑成本）
node evals/binder-eval-32/run_eval.mjs \
  --score-only evals/binder-eval-32/reports/baseline-v0.json \
  --judge \
  --report-name baseline-v0-rescored
```
