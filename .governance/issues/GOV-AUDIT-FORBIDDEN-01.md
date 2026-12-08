# Issue Trace: GOV-AUDIT-FORBIDDEN-01

- **Task ID**: `GOV-AUDIT-FORBIDDEN-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-08 人类确认 DEBT-GOV-014 为真实引擎缺陷，要求「单开一个小治理单修 `scripts/audit_taskflow_governance.mjs` 并补单测」。
- **Upstream**: `DEBT-GOV-014`（规则层治理债务台账 §2）；ADP §3.1「工作树 Diff 归属门禁」「并行 Scope 登记与切换」
- **状态**: 已开工（2026-12-08 人类批准）。`confirmation: YES`；`ADP.md §3.1` 已获显式授权修改。

## 1. 症状（治理视角）

当两个并行 Scope 互把对方的工作目录列为 `forbidden_files` 时：

- 任一方改动都会命中对方 forbidden，`governance:audit` 报 `WORKTREE_CHANGE_FORBIDDEN` 并 exit 1；
- 结果是**登记并行 Scope 反而让审计全红**，团队只能退回空闲态（仅告警），parallel 登记能力事实上不可用。

实证（2026-12-08 提交收口）：ACCT-1-1/1-2、ENT-1-1/1-2、UI-1-1、ED-CORE-0/1 等 8 个工作包同时登记后，
**116 个改动文件全部被判 forbidden**，其中绝大多数正是某个兄弟 Scope 的 `allowed_files`。

## 2. 入口点

`scripts/audit_taskflow_governance.mjs::runWorktreeOwnershipAudit`，两处判定：

- 活跃态（第 ~1025 行）：`forbidden = changed.filter(file => scopes.some(scope => matchesAnyPattern(file, scope.forbidden_files)))`
- 空闲态（第 ~1002 行）：`forbiddenIdle` 用同一逻辑，只检查并行 Scope。

两处都只做「是否命中任何 Scope 的 forbidden」，**不与 allowed_files 求交**。

## 3. 相关规则

- ADP §3.1「工作树 Diff 归属门禁」：现措辞「任一 Scope 的 forbidden_files 一票否决」正是缺陷来源，需同批修正。
- ADP §3.1「并行 Scope 登记与切换」：编辑期放行集合 = 活跃 allowed ∪ 并行 allowed；本次修复应把 forbidden 也按同一归属口径收敛。
- DEBT-GOV-014（本单承接）。
- 链路：无。治理工具链本身不在业务链路上。

## 4. 期望行为（修复口径）

**归属优先 + 单 Scope 内排除优先**（2026-12-08 人类修正第 4 例语义）：

```
effectivelyOwned(S, f) = matches(S.allowed_files, f) && !matches(S.forbidden_files, f)
owned(f)               = ∃S: effectivelyOwned(S, f)
unowned(f)             = !owned(f)
forbidden(f)           = unowned(f) && ∃S: matches(S.forbidden_files, f)
```

即：

- **单 Scope 内**：`forbidden_files` 优先于自身 `allowed_files`（显式排除胜过自身放行）；
- **跨 Scope 间**：`owned` 优先——被任一 Scope 有效认领的文件，不再被兄弟 Scope 的 forbidden 判红；
- 无任何 Scope 有效认领、且被列为 forbidden 的文件，仍报 `WORKTREE_CHANGE_FORBIDDEN`（保留 forbidden 挡住「无主越界写入」的原意）。

## 5. 改动方案

1. 抽出纯函数模块 `scripts/scope_ownership.mjs`：
   - `matchesAnyPattern(file, patterns)`
   - `computeOwnership({ changed, scopes, mode })` → `{ owned, unowned, forbidden }`
2. `audit_taskflow_governance.mjs` 两处改调该函数，空闲态与活跃态共用同一口径（不再各写一份）。
3. 单测**并入既有** `scripts/test_governance.test.mjs`（不新建 `*.test.mjs`，避免撞 CORE 模块 2 个测试文件的预算基线），至少覆盖：
   - 文件属 A 的 allowed、同时属 B 的 forbidden → 判 owned，不判 forbidden；
   - 文件无归属且属 B 的 forbidden → 判 forbidden；
   - 空闲态下并行 Scope 之间同样适用；
   - 同一 Scope `dir/**` allow + `dir/file` forbid（无其他 Scope allow）→ forbidden；若另有兄弟 Scope allow `dir/file` → owned；
   - 无任何 Scope → unowned，且不误报 forbidden。
4. ADP §3.1 措辞同步（`一票否决` → 归属优先口径），已获人类显式授权，仅改 §3.1，其余章节不动。

## 6. 边界与禁止

- 不修改 Scope JSON schema，不放宽 `unowned` 判定，不改业务代码。
- 不得为了让审计变绿而把 owned 文件重新判红，或把 forbidden 整体禁用——修的是「归属优先」，不是「取消 veto」。
- 单测必须用纯函数 fixture，不依赖真实工作树（避免与在飞改动耦合）。

## 7. 验证计划

- `npx vitest run scripts/test_governance.test.mjs` 全绿（含新增 5 例）；
- `npm run test:governance` 保持 30/30；
- 构造「双 Scope 互禁」fixture，断言不再误报；
- 空闲态与登记态各跑一次 `npm run governance:audit`，`WORKTREE_CHANGE_FORBIDDEN` 只应出现在真正无归属且被禁的文件上。

## Scope Lock

- 允许修改：`.governance/issues/GOV-AUDIT-FORBIDDEN-01.md`、`.governance/scopes/GOV-AUDIT-FORBIDDEN-01.json`、`scripts/audit_taskflow_governance.mjs`、`scripts/scope_ownership.mjs`（新增）、`scripts/test_governance.test.mjs`、`.governance/test-governance.json`、`ADP.md`（仅 §3.1）、`docs/00_core/A-CORE-X-R-03_规则层治理债务台账.md`。
- 禁止修改：`src/**`、`src-tauri/**`、`cloud/**`、业务测试；`ADU.md` / `AGENTS.md` 及其他章节不动；`scripts/scope_lock_guard.mjs` 的钩子口径另单收敛。
- 说明：本 Scope 的 `forbidden_files` 刻意留空——否则本单自身会成为 DEBT-GOV-014 的下一个受害者。
