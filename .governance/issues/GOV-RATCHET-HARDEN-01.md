# Issue Trace: GOV-RATCHET-HARDEN-01

- **Task ID**: `GOV-RATCHET-HARDEN-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `VALIDATION`
- **Decision Basis**: 2026-12-09 人类「实现 l2 修复」——修掉 `GOV-WARN-RATCHET-01` 交付时自陈的五条局限中属本层的三条。
- **Upstream**: `HEAD = bb28077b`（L0-1 + L2 首版）

## 1. 修复范围（对应 L2 描述 §9 的局限）

| 原局限 | 本单处置 |
|---|---|
| ④ 基线损坏会退化成「未初始化」而放行（fail-open） | **修复**：新增 `validateBaselineDoc`，schema/类型/合计不一致一律 `BLOCK_UNANNOTATED_BASELINE_INVALID` → audit 失败（fail-closed） |
| ⑤ 无官方基线更新入口，只能手工编辑 JSON | **修复**：新增 `npm run governance:baseline`（`--check` 只比对、默认拒绝上调总量、`--allow-increase` 需显式放行） |
| ③ 模块归属异常时只表现为一个笼统的 NEW_MODULE | **修复**：新增 `BLOCK_UNANNOTATED_UNMAPPED` finding，直接列出无法归属的文件（上限 50 条），并把 `unmapped` 计数写入检查对象 |

**不在本单范围**（维持原判）：

- ① 只覆盖前端 TS/TSX —— 扩到 Rust 属新范围，需单独立项与 Rust 侧基线；
- ② `@GOV` 锚点 5 行窗口的 83 个候选 —— 属 L0-2，需要逐条人工确认，不能脚本批改。

## 2. 实现细节

### 2.1 基线校验（fail-closed）

`validateBaselineDoc(doc)` 校验：

- `schema === 1`；
- `total` 为非负整数；
- `by_module` 为对象，且每个值都是非负整数；
- `total === sum(by_module)`（防止手工改一半）。

审计侧：基线文件存在但解析失败或校验不过 → `BLOCK_UNANNOTATED_BASELINE_INVALID` + 检查失败；
基线文件缺失仍按「首次初始化」放行（附 `note` 与实测 `current_by_module`）。

### 2.2 `governance:baseline` CLI

```
npm run governance:baseline                    # 写入基线（默认拒绝上调总量）
npm run governance:baseline -- --allow-increase # 显式允许上调（提交信息须说明原因）
npm run governance:baseline -- --check          # 只比对，有漂移 exit 1
```

- 数据来源恒为 `governance:audit` 的实际计算（单一真值），脚本不重复实现扫描逻辑；
- 总量上调时默认 `exit 2` 并提示 `--allow-increase`，防止「顺手把基线抬上去」；
- `--check` 可用于 CI/提交前自检。

### 2.3 UNMAPPED 显性化

新增 `BLOCK_UNANNOTATED_UNMAPPED` finding（error 级），列出无法映射到模块的文件；
同时从 `new_modules` 中剔除 `UNMAPPED`，避免同一根因产生两条语义不同的告警。

## 3. 边界

- 不改业务源码、规则定义、受保护控制文档。
- 不放宽任何既有检查；基线制度仍是「只降不升」。
- 不吸收当前工作树中他人未提交的增量（见 §5）。

## 4. 验证

| # | 命令 | 期望 |
|---|---|---|
| 1 | `npx vitest run scripts/test_governance.test.mjs -t "Baseline 文档校验"` | 2/2 |
| 2 | `npx vitest run scripts/test_governance.test.mjs -t "Governance Warning Policy"` | 4/4 |
| 3 | `npm run governance:baseline -- --check` | 无漂移时 exit 0；有漂移 exit 1 并给出差值 |
| 4 | `npm run governance:audit` | 基线合法时按棘轮口径判定 |

## 5. 已知外部红（非本单引入）

提交时工作树存在并发会话未提交改动：

- 新增 `src/components/shell/PaneHideButton.tsx` → 未标注导出 +1，`BLOCK_UNANNOTATED` 1573 → 1574，
  棘轮按设计判红（`BLOCK_UNANNOTATED_REGRESSION`）；
- 新增 AG 前端用例 → `test_governance.test.mjs` 中 AG 用例基线断言 `256` 与实际 `257` 不符。

两者应由所属工作包在自己的提交中处理（补 `@GOV` 或更新用例基线）；本单不代为吸收。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RATCHET-HARDEN-01.md`、`.governance/scopes/GOV-RATCHET-HARDEN-01.json`、`.governance/test-governance.json`、`package.json`、`scripts/governance_warning_policy.mjs`、`scripts/governance_baseline.mjs`、`scripts/audit_taskflow_governance.mjs`、`scripts/test_governance.test.mjs`。
- 禁止修改：业务源码与测试、`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC。
