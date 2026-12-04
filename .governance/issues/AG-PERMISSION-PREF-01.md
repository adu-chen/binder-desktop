# Issue Trace · AG-PERMISSION-PREF-01 — 代理权限级别按会话记忆并在重启后恢复

| 项 | 内容 |
|---|---|
| 状态 | BLOCKED（定向验证通过；仓库既有全量测试/审计基线失败，SC-04） |
| 严重级别 | P2（体验缺陷；不涉及用户数据丢失，但涉及代理授权档位的持久化语义） |
| 发现来源 | 2026-12-03 用户反馈：输入框权限模式选择「托管」后，下次启动回到默认「协作」 |
| 影响模块 | AG（权限选择与恢复）/ SYS（客户端偏好存储边界） |
| 人类确认 | YES（2026-12-03 选择「按会话记住 + 新会话沿用最近选择」；2026-12-04 调整为「选择只跟随会话，新会话默认协作」） |

> 2026-12-04 调整：新会话不再沿用最近一次选择，固定回落 `standard`；本机偏好形状去掉 `last`，
> 只保留 `bySession` 按会话恢复。硬门禁、单回合冻结与后端 fail-closed 语义不变。

## 1. 用户可见症状

用户在 Agent 输入框的「权限模式」中选择「托管」（`autonomous`）后，关闭并重新打开应用，
输入框重新显示默认的「协作」（`standard`）；历史会话恢复后同样丢失此前档位。
用户无法让显式选择跨应用重启保留。

## 2. 入口点

- 选择：`src/components/ag/Composer.tsx` 权限菜单 `onClick` → `agStore.setSessionPermissionLevel(sessionId, level)`
- 新建：`src/store/agStore.ts::newSession` → `blankSession`
- 启动恢复：`src/services/agService.ts::list_sessions` 投影 → `agStore.hydrateSessions`
- 删除：`src/services/agService.ts::deleteAgentSession` → `agStore.deleteSession`
- 回合启动：`src/services/agService.ts::startTurn` 读取 `session.permissionLevel` 并作为 `permissionLevel` 参数传入 `ag_start_turn`

## 3. 相关规则

- `BR-AG-STATE-002`（工具调用前按最新事实重算 `CapabilityGrant`；权限级别参与裁决）
- `BR-AG-VERIFY-003`（统一应用动作策略与副作用分级）
- `X-FORBID-004`（工作区沙箱）、`X-FORBID-006`（内容修改必经 `Diff Edit`）——任意档位不可绕过
- `TERM-AG-032`（`AgentPermissionLevel`：`readonly` / `standard` / `autonomous`）

本工作包不新增或修改 RULE / CHAIN / CONSTRAINT / TERM 静态定义；仅修订 `REQ-AG-024`
的验收语义与 `A-AG-M-T-01 §13.3/§13.4` 的实现契约。

## 4. 相关链路

`AG-TURN → AG-TOOL`（权限级别在回合启动时冻结并参与工具授权）；
本缺陷的偏好恢复位于 UI → `agStore` 的客户端投影路径，不新增业务链路。

## 5. 生产者块

- 路径上无既有 `@GOV` 生产块：`setSessionPermissionLevel` 是既有的前端会话投影方法，未单独标注。
- 现有生产点：`src/components/ag/Composer.tsx`（用户显式选择）→ `src/store/agStore.ts::setSessionPermissionLevel`。
- 偏好存储由 `src/store/agStore.ts` 内部辅助函数承担，不新增导出符号、不新增 `@GOV` 块。

## 6. 消费者块

- `src/components/ag/Composer.tsx`：读取 `session.permissionLevel ?? "standard"` 显示三档胶囊。
- `src/services/agService.ts::startTurn`：读取会话档位并随 `ag_start_turn` 发送。
- `src-tauri/src/ag/turn_runtime.rs` / `src-tauri/src/ag/tool_registry.rs`：后端按请求值解析并 fail-closed 冻结
  `CapabilityFactorsV2`，本工作包不改其后端语义。

## 7. 路径上的空规则块

无新增 `rules: []` 块；`agStore` 既有投影方法保持未变更的边界语义。

## 8. boundary 假设

- 路径上无 `lifecycle_assumption=` / `document_snapshot=` 声明需要变更。
- 偏好存储只保存档位枚举与会话 id，不含用户内容、模型标识、密钥或文档正文。
- 偏好是 UI 选择记忆，不是授权事实；`CapabilityGrant` 仍由回合请求值与后端硬门禁决定。

## 9. 运行时假设

- 客户端 `localStorage` 在 Tauri WebView 内跨应用重启可用（与既有模型选择、输入草稿一致）。
- `ag.list_sessions` 恢复的会话 id 与用户选择时一致；会话 id 由客户端生成并持久化。
- 存储不可写、JSON 损坏或出现未知档位值时静默回落 `standard`，不得阻断新建会话或回合启动。
- 新会话不继承任何历史选择：`blankSession` 不注入 `permissionLevel`，由 UI/后端按 `standard` 回落。
- 后端 `ag_start_turn` 对缺失/非法 `permissionLevel` 继续 fail-closed 回落 `standard`。

## 10. 疑似不变量破坏

- 不破坏「任何档位不得绕过 `Diff Edit` / 工作区沙箱」：偏好恢复只影响 `permission_level` 入参，
  后端授权矩阵与 `PermissionLevelGuard` 不变。
- 不破坏「单回合冻结」：运行中切换仍只作用于下一回合。
- 不破坏「无用户选择不得静默启用 `autonomous`」：只有用户显式选择过的档位才写入偏好；
  缺失/非法值回落 `standard`。
- 不把偏好写入云端或用户文档：仅本机 `localStorage`。

## 11. 验证计划

- `npx vitest run src/components/ag/AgentUI.test.tsx`：覆盖显式选择按会话写入偏好、重启恢复、
  新会话保持默认协作、损坏偏好回落标准档。
- `npx tsc --noEmit`：类型检查。
- `npm run test:plan -- --files src/store/agStore.ts src/components/ag/AgentUI.test.tsx`：
  生成影响计划；随后按计划运行 `npm run test:related`。
- `npm run governance:generate`：刷新 ADUS（REQ/设计变更）。
- `npm run governance:audit`：治理审计（记录仓库既有基线债务，不伪报通过）。
- 真实应用重启后的 UI 观察：在开发构建中手工验证；若本会话无法启动应用，明确标记未验证。

## Expected Behavior

- 用户在某会话显式选择「顾问 / 协作 / 托管」后，该选择按会话保存在本机。
- 应用重启并恢复会话后，输入框显示该会话此前的显式档位；新建会话固定显示并发送 `standard`，
  不沿用其他会话或历史选择。
- 从未选择、偏好缺失、JSON 损坏或未知档位值时，显示并发送 `standard`。
- 权限偏好不改变后端硬门禁；`ag_start_turn` 仍按本回合请求值 fail-closed 解析。

## Validation Commands

```bash
npx vitest run src/components/ag/AgentUI.test.tsx
npx tsc --noEmit
npm run test:plan -- --files src/store/agStore.ts src/components/ag/AgentUI.test.tsx
npm run test:related -- --files src/store/agStore.ts src/components/ag/AgentUI.test.tsx
npm run governance:generate
npm run governance:audit
```

## 验证结果（2026-12-03）

已通过（与本次改动直接相关）：

- `npx vitest run src/components/ag/AgentUI.test.tsx`：**81/81 passed**，含新增用例
  「按会话记住显式选择，重启恢复，新会话沿用最近选择，损坏偏好回落标准」。
- `npx tsc --noEmit`：exit 0。
- `npm run test:plan -- --files …`：status passed；选择前端全量 + Rust 全量 + `governance:audit`
  （AG 为 critical 模块且跨层风险扩展）。
- `npm run test:related -- --files …`：AgentUI 文件 81/81 通过；停止于 `npm test`
  的仓库既有基线失败（20 failed / 1106 passed，失败集中在 ED 工具条/编辑器、EditorCore、
  agRuntime 已知用例、pptxP0、workspaceRuntime 与治理自测；均不涉及 `agStore` 或权限偏好用例）。
- `npm run governance:generate`：passed（689 个 `@GOV` 块、177 条 REQ、184 个测试资产）。
- `node scripts/audit_taskflow_governance.mjs --issue .governance/issues/AG-PERMISSION-PREF-01.md`：
  Issue Trace structure passed、Scope Lock confirmation passed；Scope 检查失败仅因工作区中 52 个
  既有/并行改动文件不在本包 Scope 内，本包 7 个 allowed_files 均未被标记 `SCOPE_OVERREACH`。

未通过（仓库既有基线，不在本 Scope 内修复）：

- `cargo test --manifest-path src-tauri/Cargo.toml`：791 passed / 9 failed；失败位于
  `ag::tool_registry`、`ag::tool_platform`、`ag::turn_tool_loop`、`ag::verification` ×2、
  `doc::routes`、`ipc::system_tests`、`map::render`。本工作包未修改 Rust 源码；
  失败与既有债务及并行进行的地图工作包一致。
- `npm run governance:audit`：exit 1；既有 `TEST_FILE_BUDGET_EXCEEDED`（ED 29/26、AG 4/3、PRV 3/2）、
  `TEST_SOURCE_OWNER_MISSING`、地图模块规则/测试映射、CHAIN integration 与未覆盖 RULE 等。
  审计输出中没有任何 finding 指向本工作包改动的 6 个文件。
- 真实应用重启后的 UI 观察：未执行（本会话未启动 Binder 桌面构建）；已由
  `hydrateSessions` 重启模拟用例覆盖 store 层恢复逻辑，真实 WebView 持久化仍待人工确认。

### 2026-12-04 调整后复核（新会话固定 standard）

- `npx vitest run src/components/ag/AgentUI.test.tsx`：**86/86 passed**，用例已改为
  「按会话记住显式选择，重启恢复，新会话保持默认协作，损坏偏好回落标准」。
- `npx tsc --noEmit`：exit 0。
- `npm run test:plan -- --files …`：passed；仍选择 frontend-full + rust-full + `governance:audit`。
- `npm run test:related -- --files …`：AgentUI 86/86 通过；停止于 `npm test` 既有基线
  （18 failed / 1121 passed，失败集中在 ED/EditorCore/agRuntime 等已知用例）。
- `npm run governance:generate`：passed（689 @GOV blocks、177 REQ、185 test assets、1848 cases）。
- `npm run governance:audit`：exit 1；12 条既有基线 findings，无任何 finding 指向本包文件。
- `cargo test`：未重跑（本次仅前端改动）；前次 791/9 为既有 Rust 基线。
- 真实应用重启 UI：仍未人工验证。

## Task Runtime Report

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: BLOCKED
issue_trace: `.governance/issues/AG-PERMISSION-PREF-01.md`

changed_files:
  - `src/store/agStore.ts` # 修改：按会话持久化权限偏好、启动恢复、新会话固定 standard、删除会话清理
  - `src/components/ag/AgentUI.test.tsx` # 修改：按会话恢复/新会话默认协作/损坏回落用例
  - `docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md` # 修改：REQ-AG-024 验收与 A9-5 流程
  - `docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md` # 修改：§13.3 偏好恢复 + §13.4 持久化契约
  - `docs/00_core/A-CORE-C-R-01_ADUS.md` # 生成：REQ/设计变更后的 ADUS
  - `.governance/active_scope.json` # 修改：登记本工作包 Scope Lock
  - `.governance/issues/AG-PERMISSION-PREF-01.md` # 新增/修改：Issue Trace 与验证记录

scope:
  mode: explicit
  status: confirmed

phase_gate:
  status: passed
  evidence: 人类 2026-12-03 选择「按会话记住 + 新会话沿用最近选择」，2026-12-04 调整为「只跟随会话，新会话默认协作」；REQ-AG-024 与 A-AG-M-T-01 §13.3/§13.4 同步修订，Issue Trace confirmation=YES。

mapping_chain:
  status: complete
  evidence: REQ-AG-024 → A-AG-M-T-01 §13.3/§13.4（既有 REQ_MAP 仍有效）；实现落 `src/store/agStore.ts`；测试经 `AgentUI.test.tsx` 覆盖；未新增 RULE/CHAIN/TERM。

test_impact:
  changed_files: `src/store/agStore.ts`, `src/components/ag/AgentUI.test.tsx`, `docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md`, `docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md`
  direct_modules: AG
  affected_modules: AG, SYS（前端偏好边界），以及选择器按高风险扩展的全模块前端/Rust 回归
  selection: frontend-full + rust-full（selector 判定）

validation:
  - `npx vitest run src/components/ag/AgentUI.test.tsx` # passed（2026-12-03 81/81；2026-12-04 调整后 86/86）
  - `npx tsc --noEmit` # passed
  - `npm run test:plan -- --files …` # passed
  - `npm run test:related -- --files …` # failed（停止于仓库既有 `npm test` 基线；AgentUI 调整后 86/86 通过）
  - `cargo test --manifest-path src-tauri/Cargo.toml` # failed（2026-12-03 既有 Rust 基线 791/9；2026-12-04 未重跑，本包未改 Rust）
  - `npm run governance:generate` # passed
  - `npm run governance:audit` # failed（既有测试治理/地图/规则基线；无 finding 指向本包文件）
  - 真实应用重启 UI # not_run（需人工观察；store 层重启模拟已覆盖）

stop_conditions:
  - SC-04 VALIDATION_BLOCKED：全量前端、Rust 与 governance:audit 因仓库既有基线失败，当前 Scope 内不可修复。

recovery:
  - 人类可选择接受既有基线债务（本工作包定向验证已通过），或扩展 Scope 清理 ED 测试、测试文件预算、地图模块规则映射后重跑 `npm run test:related -- --files …` 与 `npm run governance:audit`。

unresolved_items:
  - 真实 Binder 应用重启后的权限胶囊 UI 尚未人工验证；store 层模拟已覆盖恢复/回落。
  - 仓库既有 `governance:audit` 与全量测试债务不在本 Scope 内，可能掩盖与本改动无关的回归。

## Scope Lock

```yaml
task_type: CODE_CHANGE
scope_id: AG-PERMISSION-PREF-01
confirmation: YES
scope_reason: 修复代理权限档位在应用重启后被重置为默认：按会话持久化用户显式选择并在重启后恢复，新会话固定回落 standard、不继承其他会话；仅改前端投影与本地偏好，不改后端授权事实。
allowed_files:
  - .governance/active_scope.json
  - .governance/issues/AG-PERMISSION-PREF-01.md
  - docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md
  - docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
  - docs/00_core/A-CORE-C-R-01_ADUS.md
  - src/store/agStore.ts
  - src/components/ag/AgentUI.test.tsx
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - governance.config.json
  - docs/research/**
  - src-tauri/src/acct/**
  - src-tauri/src/ast/**
  - src-tauri/src/kb/**
  - src-tauri/src/tpl/**
  - src-tauri/src/cbt/**
```
