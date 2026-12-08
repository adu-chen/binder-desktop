# Issue Trace: GOV-FINAL-SEAL-2026-12-08-01

- **Task ID**: `GOV-FINAL-SEAL-2026-12-08-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-08 人类指令「本波 7 组工程最终封箱收口」；SYS 显式授权清理 `acct/lifecycle.rs` 的唯一编译 warning。
- **Upstream**: `HEAD = b0f2416f`，工作树 0 脏文件；EMB / ED-CORE / AG / UI-DS / ACCT / ENT / GOV 七组代码已全部合入。
- **状态**: 执行中；`confirmation: YES`，`forbidden_files: []`。**先汇报，人类确认后再提交。**

## 1. 背景

七组专项已全部合入主线，本单只做「封箱」：清掉最后 1 条编译告警、把已完成 Scope 归档、
基于干净主线刷新派生索引 ADUS、跑全链路基线总验。不新增功能、不改业务语义。

## 2. 四项封箱动作

### 2.1 清零唯一 Rust 编译 warning（SYS 显式授权）

- 位置：`src-tauri/src/acct/lifecycle.rs:15` `use super::secret_store::SecretStore;`
- 原因：该类型只被 `#[cfg(test)] pub fn memory_lifecycle(...)` 与 `#[cfg(test)] mod tests` 使用，
  非测试构建下为 unused import。
- 处置：仅给该 import 加 `#[cfg(test)]`（1 行），不动其他业务源码。
- 验收：`cargo check --lib` 0 warning；`cargo test --lib -- acct::` 28/28 通过。

### 2.2 集中归档已完成 Scope

- 现状：`.governance/scopes/` 46 份（archive 247 份）。
- 判据：该 Scope 的交付物已随主线合入（git log 中可检索到对应 Task ID 的 commit），
  且工作树无其未提交改动 → 置 `status: "READY"` 并移入 `archive/`，补 `_archived_at`。
- 例外：若核实某 Scope 实际未完成/未合入（重点核查 `AG-TOOL-324-RULE-ALIGN-01`），
  如实保留在 `scopes/` 并在报告说明，**不得误归档**。
- 收尾：`active_scope.json` 保持空闲态（active 与 parallel 均为 null/[]）。

### 2.3 刷新 ADUS

- `npm run governance:generate`（不手工编辑自动生成区）。
- 记录 @GOV 块、规则、链路、TERM、测试资产、测试用例数的变化。

### 2.4 全链路基线总验

按人类给定清单实跑并贴真实结果（见 §5）。

## 3. 涉及模块与静态规则

- 模块：`CORE`（治理）、`ACCT`（仅 1 行 import 标注）。
- 本单不新增/修改任何 RULE / CHAIN / CONSTRAINT / TERM / @GOV 块；
  `lifecycle.rs` 的 `@GOV` 语义不变（只影响测试构建可见性）。

## 4. 红线

- 严禁修改 `AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / `A-CORE-C-P-01_APC.md`。
- 业务源码只允许改 `src-tauri/src/acct/lifecycle.rs` 的 1 行 import 属性。
- **先不 commit**；报告人类确认后精确提交。

## 5. 验证计划（全部实跑）

| # | 命令 | 期望 |
|---|---|---|
| 1 | `cargo check --manifest-path src-tauri/Cargo.toml --lib` | exit 0 且 0 warning |
| 2 | `cargo test --lib -- acct:: ent::byok:: ent::commands:: ent::gateway:: ent::telemetry:: ent::usage:: ag::vision_observer ipc::offscreen_renderer` | 全通过 |
| 3 | `npm run test:gateway` | 全通过 |
| 4 | `npx tsc --noEmit` / `npm run build` | 通过 |
| 5 | `npm run check:colors` / `npm run site:check` | 通过 |
| 6 | `npm run test:governance` | 35/35，`findings: []` |
| 7 | `npm run governance:audit` | exit 0、0 findings；告警如实列出 |

## 6. 回滚

- 归档操作可从 `archive/` 原路移回；`_archived_at` 删除即可复原。
- `lifecycle.rs` 的 1 行改动可单行回退，无行为影响。
- ADUS 可由 `governance:generate` 任意次重生成。

## Scope Lock

- 允许修改：`.governance/issues/GOV-FINAL-SEAL-2026-12-08-01.md`、`.governance/scopes/GOV-FINAL-SEAL-2026-12-08-01.json`、`.governance/scopes/**`（归档搬移与 `_archived_at`）、`.governance/active_scope.json`、`docs/00_core/A-CORE-C-R-01_ADUS.md`、`src-tauri/src/acct/lifecycle.rs`。
- 禁止修改：受保护控制文档（`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC）、其余全部业务源码与测试。
- 说明：本 Scope 不登记进 `active_scope.json`（保持空闲态），`forbidden_files` 留空以免触发并行 Scope 互锁。
