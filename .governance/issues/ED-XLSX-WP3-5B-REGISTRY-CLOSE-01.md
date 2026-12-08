# Issue Trace: ED-XLSX-WP3-5B-REGISTRY-CLOSE-01

> 文档状态：A（执行期间约束任务范围，完成后作为执行记录保留）
> task_type: CODE_CHANGE · governance_phase: IMPLEMENTATION · 基线：`708ad009`

## 1. 用户可见症状（治理/追溯层）
1. 产品能力注册表只有 BDocx 变体，没有 `VAR-EDIT-BXLSX-*` / `VAR-AGENT-BXLSX-*`；
   Phase 1–3 的 XLSX 编辑、代理提案、只读体检无法被能力图谱/覆盖统计追溯。
2. 测试治理只有 2 张系统验证卡，XLSX Phase 3 没有 G5 场景卡（`VAL-EDIT-BXLSX-PHASE3`），
   `xlsx_edit` 等实现无法引用系统验证证据。
3. `product:generate` 派生的 atlas / coverage / chain audit 与注册表脱节。

## 2. 入口点
- `.governance/product-capability-registry.json`
- `.governance/test-governance.json`
- `docs/40_validation/A-VAL-X-V-08_XLSX编辑与代理提案验证.md`（新增场景卡）
- `scripts/test_governance.test.mjs`（系统验证卡数量断言 2→3）
- `docs/00_core/generated/*`（`product:generate` 派生）

## 3. 相关规则
`BR-PCG-VERIFY-001/002`（产品能力追溯与主链审计）、`BR-AG-DATA-014/017`、`BR-ED-DATA-011`、
`BR-DE-DATA-004`。无 RULE_MISSING。

## 4. 相关链路
`PCG-AUDIT`（注册表追溯）、G5 系统验证；不改运行时代码链路。

## 5. 生产者块
- 注册表 4 个新增变体（2 用户 + 2 代理）
- 系统验证卡 `VAL-EDIT-BXLSX-PHASE3` + 场景卡 `VAL-X-V-08`

## 6. 消费者块
- `scripts/audit_product_capability.mjs` / `product:generate` 派生图谱
- `scripts/test_governance.mjs` 系统验证 inventory

## 7. 路径上的空规则块
注册表与场景卡引用既有 REQ/RULE/TERM/CHAIN，不新增未登记规则；`validation_id` 行按
`collectAuthorityIds` 约定登记。

## 8. boundary 假设
- 变体只登记已实现且有可复跑证据的能力；`system_validation=pending`（真实窗口/外部 Excel 未执行），
  `release=not_ready`，不冒充发布可用。
- 代理变体工具注册非 action：`agent_exposure=not_applicable`，在验收点中写清工具名，避免伪造 action_ids。
- 场景卡只写“自动化证据/未执行观察项”，未执行项不得填通过。

## 9. 运行时假设
- `product:audit` 校验 REQ/RULE/TERM/CHAIN/validation 权威与证据文件存在；
- `test_governance` 校验 system_validation 的 phase(G5/G6)、automation、status、modules 与证据路径。

## 10. 疑似不变量破坏
- 不改变既有变体/验证卡内容与编号；只追加。
- `test_governance.test.mjs` 仅把系统验证卡期望 2→3，不弱化其他断言。
- 派生文件由 `product:generate` 生成，不手工编辑。

## 11. 任务目标与范围（WP-3.5b）
1. 注册表新增 `VAR-EDIT-BXLSX-SESSION-EDIT`、`VAR-EDIT-BXLSX-ADVANCED-VISUAL`、
   `VAR-AGENT-BXLSX-DRAFT-PROPOSAL`、`VAR-AGENT-BXLSX-INSPECT-LINT`。
2. 新增 `VAL-EDIT-BXLSX-PHASE3` 卡与 `A-VAL-X-V-08` 场景卡（S1–S5 + R1–R6）。
3. 更新测试治理断言并重跑 `product:audit` / `test:governance`。
4. `product:generate` 刷新派生图谱并纳入提交。

## 12. 允许修改与禁止触碰边界
允许（= Scope `allowed_files`）：本 Issue/Scope、`.governance/active_scope.json`（仅 `parallel_scope_ids`）、
`.governance/product-capability-registry.json`、`.governance/test-governance.json`、
`scripts/test_governance.test.mjs`、`docs/40_validation/A-VAL-X-V-08_XLSX编辑与代理提案验证.md`、
`docs/00_core/generated/{product-capability-atlas.html,product-capability-coverage.json,product-capability-chain-audit.md,binder-product-function-ledger.xlsx}`。
禁止：ADU.md / ADP.md / AGENTS.md / CLAUDE.md / governance.config.json / APC / ADUS、
其他并行 Scope 文件、`src/**`、`src-tauri/**`、手工编辑 generated 内容。

## 13. 验证计划
- `npm run product:audit`（0 finding / 0 warning）
- `npm run test:governance`（30/30）
- `npm run governance:audit`（不新增 finding，ownership passed）
- `npm run test:plan -- --files <changed_files>`（归档 Runtime Report）
