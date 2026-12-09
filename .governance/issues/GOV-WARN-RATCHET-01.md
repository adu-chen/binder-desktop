# Issue Trace: GOV-WARN-RATCHET-01

- **Task ID**: `GOV-WARN-RATCHET-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-09 人类「按顺序开工」——批准存量告警四层方案中的 **L0（规范对齐）** 与 **L2（基线棘轮）**；L1（声明式豁免）待人类批准口径后另行开工。
- **Upstream**: `HEAD = e3ab7df6`；当时存量告警 `TERM_ORPHAN 16`、`BLOCK_UNANNOTATED 1572`。

## 1. 背景

两类存量告警性质不同：

- `TERM_ORPHAN` 是**规范与引擎错位**：ADU §3.2 明确 `term_ref` 为可选字段、历史代码与未标注块不纳入统计，该 warning「仅当项目已全量完成 @GOV 标注时」才有意义；引擎却无条件逐条报。
- `BLOCK_UNANNOTATED` 是**真实存量债**：1572 个导出符号未标注，只能分批偿还；当前引擎把它恒定为 `passed`（informational），既无止损也无方向。

本单只做「规范对齐 + 止增」，不动任何业务代码与规则定义。

## 2. L0-1　TERM_ORPHAN 按 ADU §3.2 判定

- 抽出 `shouldEvaluateTermOrphans(unannotatedCount)`：仅当未标注块为 0 时才逐条判定。
- 未达条件时输出**一条聚合** `TERM_ORPHAN_DEFERRED`（记录被挂起的 term 数与未标注块数），不逐条告警。
- 全量标注完成后自动恢复逐条 `TERM_ORPHAN`，无需再改代码。
- 效果：16 条逐条告警 → 1 条聚合 informational；**未关闭任何检查**。

## 3. L2　BLOCK_UNANNOTATED 基线棘轮

- 新增 `.governance/block-unannotated-baseline.json`：按模块记录未标注符号数与总量（首版 = 实测值）。
- 新增 `governance_warning_policy.mjs`：`countUnannotatedByModule` / `compareBlockBaseline` 纯函数。
- `governance:audit` 新增检查 `BLOCK_UNANNOTATED baseline ratchet`：
  - 模块超过基线 → `BLOCK_UNANNOTATED_REGRESSION`（error，审计失败）；
  - 出现基线中不存在的模块且计数 > 0 → `BLOCK_UNANNOTATED_NEW_MODULE`（error）；
  - 总量超过基线 → `BLOCK_UNANNOTATED_TOTAL_REGRESSION`（error）；
  - 低于基线 → passed，并给出负 delta，提示可下调基线。
- 首版基线直接取实测值，**不制造新红**；此后只降不升。

## 4. 本轮基线快照

| 模块 | 未标注符号 |
|---|---|
| ED | 1037 |
| PRV | 126 |
| SYS | 112 |
| AG | 107 |
| DE | 50 |
| REF | 50 |
| DOC | 43 |
| WS | 27 |
| ENT | 12 |
| ACCT | 8 |
| AST | 1 |
| **合计** | **1573** |

`ED` 占 66%，是后续 L1/L3 的首要对象。

## 5. 禁止事项与边界

- 不改任何业务源码、规则定义、受保护控制文档。
- 不整体关闭 `BLOCK_UNANNOTATED`，不把存量一次性判红。
- 豁免必须走 ADU §5.3.1 精确 `文件 + symbol` 键（L1 阶段，需人类批准）。

## 6. 验证

| # | 命令 | 期望 |
|---|---|---|
| 1 | `npm run test:governance` | 39/39（原 35 + 新增 4） |
| 2 | `npm run governance:audit` | exit 0、0 findings、ratchet passed、`TERM_ORPHAN_DEFERRED` 1 条 |
| 3 | 构造模块超额 fixture | `compareBlockBaseline` 单测覆盖回归/新模块/总量三类信号 |

## Scope Lock

- 允许修改：`.governance/issues/GOV-WARN-RATCHET-01.md`、`.governance/scopes/GOV-WARN-RATCHET-01.json`、`.governance/block-unannotated-baseline.json`、`.governance/test-governance.json`、`scripts/governance_warning_policy.mjs`、`scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`。
- 禁止修改：`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC；全部业务源码与测试。
