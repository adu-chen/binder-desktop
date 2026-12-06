---
文档编号：GOV-MULTI-SCOPE-01
文档状态：A
负责模块：CORE（治理工具链）
文档职责：拆分单体 active_scope、新增工作树 Diff 归属门禁、补全测试治理路径注册表
上游约束：ADU.md（§4 / §6）、ADP.md（§3.1 Scope Lock / §4 Stop Conditions）、APC §4
直接承接：2026-12-05 人类《治理体系结构升级（解决并行开发与假绿灯问题）》指令
使用边界：只改治理脚本与治理数据；不改业务代码、不改 ADU/ADP/AGENTS/CLAUDE 控制文档
变更要求：Scope 扩展须经人类确认并同步 `.governance/scopes/GOV-MULTI-SCOPE-01.json`
---

# Issue Trace — GOV-MULTI-SCOPE-01

| 项 | 内容 |
|---|---|
| 状态 | READY（实现并验证通过；真机无关） |
| 严重级别 | P1（治理假绿灯：并行混写与未归属改动可绕过审计） |
| 发现来源 | 2026-12-05 多包并行收口过程中暴露：单体台账 6084 行、116 个 `*_work_package` 旁路 key、工作树混写无法被审计识别 |
| 影响模块 | CORE（治理工具链） |
| 人类确认 | YES（2026-12-05 人类《治理体系结构升级》指令，Task Type: GOVERNANCE_CHANGE） |

## 1. 用户可见症状

无用户界面可见症状。治理症状：单一 `.governance/active_scope.json` 承载全部历史工作包，
并行开发时各会话向同一文件堆叠 `*_work_package` key；`governance:audit` 在无 Issue Trace 参数时
不检查工作树改动归属，未登记文件可静默通过（假绿灯）。

## 2. 入口点

- `scripts/scope_lock_guard.mjs`（PreToolUse 钩子，编辑期 Scope 校验）
- `scripts/audit_taskflow_governance.mjs::runWorktreeOwnershipAudit`（提交期归属门禁）
- `.governance/test-governance.json`（模块与路径注册表）
- `scripts/scope_registry.mjs`（新增：Scope 存储加载器）

## 3. 相关规则

治理域，无业务 BR-* 规则适用。约束来源：ADU §4（@GOV 强制范围）、ADU §6（Issue Trace）、
ADP §3.1（Scope Lock confirmation）、ADP §4（Stop Conditions）。记为 **RULE_MISSING（治理域豁免）**。

## 4. 相关链路

无业务链路；治理工具链本身不注册 CHAIN。

## 5. 生产者块

无 @GOV 业务块（脚本不属于业务代码块）。

## 6. 消费者块

无 @GOV 业务块。消费方为 `npm run governance:audit`、`npm run test:governance` 与编辑器钩子。

## 7. 路径上的空规则块

无（本次不触碰业务 `rules: []` 块）。

## 8. boundary 假设

- 钩子保持 **fail-open**（IO/解析异常放行），避免钩子故障锁死会话；
- 审计门禁保持 **fail-closed**（无法归属即 exit 1）。
- 该分工是本次改造的核心不变量，不得互换。

## 9. 运行时假设

- `git` 可用且工作树为仓库根；
- `git status --short -uall` 能输出未跟踪文件的逐文件路径（避免 `?? dir/` 聚合成目录）。

## 10. 疑似不变量破坏

- 若不变量被破坏（钩子 fail-closed 或审计 fail-open），会分别造成「会话锁死」与「假绿灯」；
- 迁移期间旧版单体 `active_scope.json` 必须仍可被加载器回退识别，否则历史会话中断。

## 11. 验证计划

- `npm run test:governance`（含 test_governance 自测与 registry audit）
- `npm run governance:audit`（含新 `worktree diff ownership` 检查）
- 负向探针：在工作树创建未被 Scope 允许的文件，确认 audit exit 1 且列出该文件
- 正向：删除探针后 audit exit 0

## Scope Lock

- `task_type`: `GOVERNANCE_CHANGE`
- `governance_phase`: `IMPLEMENTATION`
- `confirmation`: `YES`（2026-12-05 人类指令）
- 允许：`scripts/scope_registry.mjs`、`scripts/scope_lock_guard.mjs`、`scripts/audit_taskflow_governance.mjs`、
  `scripts/test_governance.mjs`、`.governance/**`、`docs/00_core/A-CORE-C-R-01_ADUS.md`
- 禁止：`src/**`、`src-tauri/src/**`、`cloud/**`、`docs/01_modules/**`、`package-lock.json`

## Runtime Report

### 0. final_state

`READY`。

### 1. changed_files

- `scripts/scope_registry.mjs`（新增）：多 Scope 存储加载器（指针/并行/归档/旧版回退）。
- `scripts/scope_lock_guard.mjs`：改为经注册表定位，支持 `BINDER_SCOPE_ID` 与并行 Scope 联合允许。
- `scripts/audit_taskflow_governance.mjs`：新增 `worktree diff ownership` 门禁（`-uall` 展开未跟踪文件，
  未归属/命中 forbidden 即 failed + exit 1）。
- `scripts/test_governance.mjs`：新增 `audit_exemptions` 校验（EXEMPTION-* 必填字段）。
- `.governance/test-governance.json`：新增 `GW` 模块（`cloud/dev-gateway/**`）、
  `src-tauri/src/map/**`（AG）、`src-tauri/resources/**`（AG）、`src-tauri/capabilities/**`（SYS）、
  `docs/research/**`（CORE），并登记 `EXEMPTION-GW-DEV-01`。
- `.governance/active_scope.json`：由单体改为指针（schema_version=2）。
- `.governance/scopes/GOV-MULTI-SCOPE-01.json`（新增）：当前活跃 Scope。
- `.governance/scopes/archive/*.json`（新增 135 份）：历史工作包与 `docx2_*` 分片归档 + `LEGACY-ACTIVE-SCOPE.json`。

### 2. validation

- `npm run test:governance` → passed（30/30 + registry audit passed）。
- `npm run governance:audit` → passed；`worktree diff ownership` 检查通过（143 条改动全部归属）。
- 负向探针：`docs/research/__unowned_probe.txt` → audit exit 1，`WORKTREE_CHANGE_UNOWNED` 精确列出该文件；删除后恢复 passed。

### 3. 诚实声明

- 归档脚本为一次性迁移，未入库；归档结果可人工核对（每份含 `_source_key` / `_archived_at`）。
- 未修改 ADU/ADP/AGENTS/CLAUDE；新存储模型以本 Issue Trace 与 `scope_registry.mjs` 注释为准。
- `EXEMPTION-GW-DEV-01` 仅登记「dev-gateway 不在 test:inventory 发现根」这一事实，未改变其可执行变更需映射到 GW 模块的要求。

---

## 收尾记录（2026-12-06）

- **指针复位**：`GOV-MULTI-SCOPE-01` 移入 `.governance/scopes/archive/`（补 `_archived_at`），
  `active_scope.json` 的 `active_scope_id` / `active_scope_file` 设为 `null`，`parallel_scope_ids: []` → **空闲态**。
- **空闲态行为**：`scope_lock_guard` 放行（仅并行 Scope 的 forbidden 阻断）；`governance:audit`
  对未提交改动输出 `WORKTREE_CHANGE_UNSCOPED` **警告但不阻断**（对齐 ADP §1.2 轻量路径）。
- **ADP.md §3.1**（人类显式授权）：旧版单体 schema 替换为 v2 指针 + `scopes/<SCOPE-ID>.json` + `archive/`；
  新增并行 Scope 登记/切换流程（`parallel_scope_ids` + `BINDER_SCOPE_ID` + 完成后归档并复位 `null`）。
- **新增 `npm run scope:show`**：输出 pointer 模式、活跃 Scope（或空闲态）、并行 Scope 的
  allowed_files 数量与状态、归档数量；只读。
- **CLAUDE.md / AGENTS.md**：grep 确认仅引用 `.governance/active_scope.json` 路径，无旧 schema 字段硬编码，未修改。
- **验证**：`npm run scope:show`（idle，136 归档）、`npm run test:governance`（30/30 passed）、
  `npm run governance:audit`（idle + 9 改动 → passed，1 条 warning，0 findings）。
