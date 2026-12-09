# Issue Trace: GOV-RULE-PROPOSAL-01

- **Task ID**: `GOV-RULE-PROPOSAL-01`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `PLANNING`
- **Decision Basis**: 2026-12-09 人类选择 B：对无法绑定既有规则的剩余符号，先出补规则草案（不动受保护文档）。
- **状态**: **已批准并落地**（2026-12-09，人类「全批」）：3 条新规则 + 2 条补充条款已写入设计文档，7 条符号已标注。

## 1. 背景

L0-2「散点标注债」已清 87 条（1225 → 1138），剩余 7 条符号在现有规则里找不到可绑定的主责条款：

| # | 符号 | 文件 | 性质 |
|---|---|---|---|
| 1 | `registerDiffHostAdapter` | `src/diffCore/hostRegistry.ts` | 注册 diff 宿主适配器（写模块注册表） |
| 2 | `unregisterDiffHostAdapter` | 同上 | 注销适配器 |
| 3 | `getDiffHostAdapter` | 同上 | 按 hostKind 取适配器 |
| 4 | `emitBinderEvent` | `src/services/binderEvents.ts` | 前端事件总线广播 |
| 5 | `registerUiCommandHandler` | `src/services/uiCommandRegistry.ts` | 注册 UI 命令处理器 |
| 6 | `switchWorkspace` | `src/services/workspaceService.ts` | 切换工作区（IPC + store 投影） |
| 7 | `syncPptxReviewCardsToDeStore` | `src/services/deService.ts` | 把 PPTX 审阅卡同步进 DE store |

## 2. 新规则草案（需授权写入设计文档）

### 2.1 `BR-DE-DATA-005` — Diff 宿主适配器注册契约

- 目标文档：`docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md`（§ 宿主适配器）
- 主链路：`DE-DIFF`；域：`DATA`
- 覆盖：`registerDiffHostAdapter`、`unregisterDiffHostAdapter`、`getDiffHostAdapter`

> **草案原文**：Diff 呈现按 `hostKind`（`docx` / `sheet` / `pptx` / `html`）注册宿主适配器。
> 注册必须幂等且返回注销函数；同一 `hostKind` 重复注册以最后一次为准并记录来源；
> 未注册宿主的查询返回 `null`，由调用方回退到通用呈现，不得静默丢弃 diff；
> 注册表只持有渲染能力，不得持有文档真值、会话或磁盘字节。

拟定块：
```text
registerDiffHostAdapter     EFFECT  BR-DE-DATA-005-EFFECT-DE-DE-DIFF-NNN  effect=memory | does_not=hold_document_truth
unregisterDiffHostAdapter   EFFECT  BR-DE-DATA-005-EFFECT-DE-DE-DIFF-NNN  effect=memory | does_not=hold_document_truth
getDiffHostAdapter          QUERY   BR-DE-DATA-005-QUERY-DE-DE-DIFF-NNN   does_not=own_decision
```

### 2.2 `BR-SYS-OBS-003` — 前端事件总线广播契约

- 目标文档：`docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md`（或新建 SYS 前端事件章节）
- 主链路：`SYS-ACTION-BUS`；域：`OBS`
- 覆盖：`emitBinderEvent`

> **草案原文**：前端跨组件事件必须经统一事件总线广播（`binderEvents`），事件名来自封闭枚举；
> 广播同步派发给当次订阅者，订阅方异常必须隔离、不得中断其余订阅者；
> 事件载荷只允许不可变 DTO，禁止透传 store 快照、DOM 节点或后端字节。

拟定块：
```text
emitBinderEvent  EFFECT  BR-SYS-OBS-003-EFFECT-SYS-SYS-ACTION-BUS-NNN  effect=memory | does_not=own_subscriber_rollback
```

### 2.3 `BR-SYS-VERIFY-003` 补充条款（不新增规则 ID）

- 目标文档：`docs/00_core/...`（VERIFY-003 当前所在文档）
- 覆盖：`registerUiCommandHandler`

> **补充原文**：前端 UI 命令处理器经 `registerUiCommandHandler` 注册，注册必须幂等并返回注销函数；
> 未注册命令一律视为不可用（不得默认放行）；命令可用性由 `isAllowedUiViewCommand` 与本注册表共同决定。

拟定块：
```text
registerUiCommandHandler  EFFECT  BR-SYS-VERIFY-003-EFFECT-SYS-SYS-UI-BRIDGE-NNN  effect=memory | does_not=own_availability_policy
```

### 2.4 `BR-WS-STATE-010` — 工作区切换事务

- 目标文档：`docs/01_modules/WS/...`（WS 状态机设计）
- 主链路：`WS-FS`；域：`STATE`
- 覆盖：`switchWorkspace`

> **草案原文**：切换工作区必须先校验目标工作区存在且可打开，再原子替换活动工作区指针；
> 切换失败保留原活动工作区并回明确错误；切换过程中不得让两个工作区同时处于活动态；
> 未保存脏态按既有保存/冲突规则处理，不得因切换静默丢弃。

拟定块：
```text
switchWorkspace  EFFECT  BR-WS-STATE-010-EFFECT-WS-WS-FS-NNN  effect=store | does_not=discard_dirty_without_conflict
```

### 2.5 `BR-DE-DATA-003` 补充条款（不新增规则 ID）

- 覆盖：`syncPptxReviewCardsToDeStore`

> **补充原文**：PPTX 审阅卡与 DE 的 DiffCard 必须保持同源投影：以 `relPath + cardId` 为键同步，
> 同一卡片不得在两个 store 出现互相矛盾的状态；同步只更新 DE 侧的投影，不反向修改 PPTX 会话真值。

拟定块：
```text
syncPptxReviewCardsToDeStore  EFFECT  BR-DE-DATA-003-EFFECT-DE-DE-DIFF-NNN  effect=store | does_not=own_pptx_session_truth
```

## 3. 影响面

- 修改 4 份设计文档（DE / SYS / WS），**均为受保护语义文档**，需人类逐条授权；
- 新增 2 条规则 ID（DE-DATA-005、SYS-OBS-003、WS-STATE-010 共 3 条）+ 2 处补充条款；
- 生效后需 `governance:generate` 刷新 ADUS 规则注册表；
- 预计再清 7 条，L0-2 全量收口（82/82）。

## 4. 风险

- 为标注而造规则，可能让规则层膨胀；上述 3 条均为真实契约（注册/广播/切换事务），不是空规则；
- 若你认为其中某条不值得成为规则，可将其符号按 `RULE_MISSING` 显式挂起，不强行补写。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULE-PROPOSAL-01.md`、`.governance/scopes/GOV-RULE-PROPOSAL-01.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`。
- 禁止修改：`AGENTS.md` / `ADU.md` / `ADP.md` / `CLAUDE.md` / `governance.config.json` / APC，以及任何设计文档（批准前）。
