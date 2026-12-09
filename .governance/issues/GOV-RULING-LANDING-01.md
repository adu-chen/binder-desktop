# Issue Trace: GOV-RULING-LANDING-01

- **Task ID**: `GOV-RULING-LANDING-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-09 人类裁决清单（①A′ ②A ③A+owner 复核 ④A ⑤授权 ⑥A ⑦30 天 ⑧-⑪接受建议）。
- **状态**: 执行中，`confirmation: YES`。

## 1. 目标

把 2026-12-09 的裁决一次性落地：Issue Trace 格式统一、L1 复核周期收紧、钩子收敛、台账刷新、
L0-2 提案产出。除 ADU/ADP 的授权段落外，不改任何业务语义。

## 2. 落地内容

### 2.1 Issue Trace 格式（裁决 ①A′）

- **新写**：四段 + `## Scope Lock`（允许修改 / 禁止修改，或委托 `.governance/scopes/<ID>.json`）。
- **历史兼容**：ADU 十一项、英文格式（Expected Behavior / Allowed Files）、以 Task Runtime Report
  结尾的早期 trace 一律接受，不要求重写。
- **数据修正**：原判断「414 份四段中文」有误。实测 508 份 trace：十一项 299、英文 97、四段 42、
  其余 70；含 Scope Lock 仅 196。故采用 A′（历史兼容）而非严格 A——严格 A 会让 299+97 份历史文件失效。
- 引擎新增 `scripts/issue_trace_format.mjs`，audit 改为调用；无 Scope Lock 的历史 trace 不做越界校验。

### 2.2 L1 复核周期（裁决 ⑦）

45 条豁免 `review_by` 由 90 天改为 **30 天**（2027-01-08）；ADU §4.3 同步写入 30 天口径。

### 2.3 钩子收敛（裁决 ⑩ / DEBT-GOV-014）

`scripts/scope_lock_guard.mjs` 改用共享 `scripts/scope_ownership.mjs`：
只阻断「无归属且命中 forbidden」的文件，与 `governance:audit` 单真值一致；ADP §3.1 说明与变更记录同步。

### 2.4 台账刷新（裁决 ⑨）

- `DEBT-GOV-006` 结清（裁决 A′）；
- `DEBT-GOV-014` 结清（钩子收敛）；
- `DEBT-GOV-001` 数字刷新 1357 → 1528（含 45 条豁免），注明棘轮已上线；
- `DEBT-GOV-007` 767 → 820；
- 新增 `DEBT-GOV-015`：L2 棘轮暂不覆盖 Rust（显式延期，裁决 ⑪）。

### 2.5 L0-2 提案（裁决 ⑤）

产出 `GOV-ANCHOR-ALIGN-01`：84 条锚点候选清单，分「高置信 3 条」与「待判 81 条」，
**只读提案，未改源码**；逐条确认后执行。

## 3. 边界

- 不改业务语义；ADU/ADP 仅改本次授权段落；
- 历史 Issue Trace 不重写；
- L0-2 提案不执行。

## 4. 验证

| # | 命令 | 期望 |
|---|---|---|
| 1 | `vitest -t "Issue Trace 格式"` | 5/5 |
| 2 | `npm run governance:audit` | exit 0、0 findings |
| 3 | `npm run governance:baseline -- --check` | 基线 1528 一致 |
| 4 | `npm run test:governance` | 本单新增用例通过；AG 外部断言见备注 |

## 5. 已知外部红

并发会话新增 AG 前端用例，使 `test_governance.test.mjs` 的 AG 用例基线断言（256）与实测（257）不符；
由 AG 工作包处理，本单不代为吸收。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULING-LANDING-01.md`、`.governance/scopes/GOV-RULING-LANDING-01.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`、`.governance/scopes/GOV-ANCHOR-ALIGN-01.json`、`.governance/scopes/**`（归档）、`.governance/annotation-exemptions.json`、`ADU.md`（§4.3/§6.2）、`ADP.md`（§3.1）、`scripts/issue_trace_format.mjs`、`scripts/audit_taskflow_governance.mjs`、`scripts/scope_lock_guard.mjs`、`scripts/test_governance.test.mjs`、`docs/00_core/A-CORE-X-R-03_规则层治理债务台账.md`。
- 禁止修改：业务源码与测试、`AGENTS.md` / `CLAUDE.md` / `governance.config.json` / APC。
