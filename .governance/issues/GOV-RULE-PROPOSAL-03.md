# Issue Trace: GOV-RULE-PROPOSAL-03

- **Task ID**: `GOV-RULE-PROPOSAL-03`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `PLANNING`
- **Decision Basis**: 2026-12-09 人类要求出草案：AG/PRV 剩余无规则块集中补规则。
- **状态**: **已批准并落地**（2026-12-09，人类「全批」）：4 条规则写入 AG/SYS 设计文档，19 条符号已标注，4 条规则各有 `covers:` 测试。

## 1. 背景

AG 已清 82/98，PRV 已清 112/120。剩余块全部属于「现有规则集无主责条款」：

| 集群 | 条数 | 文件 |
|---|---|---|
| AG 决策与资源组恢复 | 6 | `services/agService.ts` |
| AG BYOK/模型目录 | 6 | `services/agAssistService.ts` |
| AG 输入草稿持久化 | 3 | `store/agStore.ts` |
| 通用 IPC 包装 / 打开外部程序 | 4 | `services/agContextCollector.ts`、`services/prvService.ts` |

合计 19 条。

## 2. 规则草案（4 条）

### 2.1 `BR-AG-STATE-004` — 决策裁决与资源组恢复契约

- 目标文档：`docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md`
- 主链路：`AG-TURN`；域：`STATE`

> 待裁决决策必须与所属会话/回合绑定：同一决策不得重复裁决；裁决后必须推进对应动作并投影到 store；
> 资源组恢复只在原始 workspace 作用域内进行，恢复失败必须回到可重试状态并保留已完成子步骤，
> 不得静默丢弃；创建文档预览失败必须补偿（回滚预览态）并显式报告。

| 符号 | 类型 |
|---|---|
| `resolveDecision` | EFFECT(memory) |
| `resolveDecisionAndContinue` | API |
| `refreshSettledResourceGroup` | API |
| `resumeSavedResourceGroups` | API |
| `continueSavedResourceGroup` | API |
| `compensateCreateDocumentPreviewFailure` | EFFECT(memory) |

### 2.2 `BR-AG-DATA-011` — BYOK 与模型目录契约

- 目标文档：同上；域：`DATA`

> BYOK 密钥与模型目录以服务端/本地加密存储为真源：上传与删除必须立即生效且任何响应都不回显明文；
> 模型列表与提供商清单必须来自同一目录投影；连接测试必须使用真实凭据但不得落盘明文；
> assist 结束时不得遗留测试态或临时凭据。

| 符号 | 类型 |
|---|---|
| `uploadByok` / `byokDeleteKey` / `byokTestConnection` | API |
| `listPresetModels` / `byokListProviders` | QUERY |
| `finishAssist` | EFFECT(memory) |

### 2.3 `BR-AG-PERSIST-002` — 输入草稿持久化契约

- 目标文档：同上；域：`PERSIST`

> Composer 输入草稿按 `workspace + session` 维度本地持久化，不进入对话历史、不上行云端；
> 读取必须容忍损坏数据并回退为空草稿；清除必须幂等；草稿不得包含凭据明文。

| 符号 | 类型 |
|---|---|
| `loadPersistedComposerDraft` | QUERY |
| `savePersistedComposerDraft` | EFFECT(local) |
| `clearPersistedComposerDraft` | EFFECT(local) |

### 2.4 `BR-SYS-DATA-012` — 外部程序打开与通用 IPC 包装契约

- 目标文档：`docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md`
- 主链路：`IPC-CALL`；域：`DATA`

> 打开外部程序或 URL 必须经统一 IPC 包装，目标路径与协议必须落在允许清单内；
> 调用失败必须回明确错误（与 `BR-SYS-OBS-002` 的错误形状一致），不得静默吞掉；
> 通用 dispatch 包装不得绕过命令白名单，也不得把调用方内部对象直接透传给后端。

| 符号 | 类型 |
|---|---|
| `openExternal` / `listOpenApps` / `openExternalUrl` | API |
| `dispatchCall` | API |

**与既有规则边界**：`BR-SYS-OBS-002` 管错误形状，本规则管「哪些目标允许打开、经哪条包装」，
两者互补不重叠。

## 3. 影响面

- 修改 2 份文档（AG 技术设计、SYS IPC 协议），新增 4 条规则 ID；
- 生效后补 19 条标注，刷新 ADUS；
- 每条新规则需要 `covers:` 测试引用（AG 决策/资源组、BYOK、草稿、外部打开各找到或补最小测试）。

## 4. 风险

- `BR-AG-DATA-011` 与既有 `BR-AG-MODEL-CATALOG` 链可能有重叠，落笔前需确认链注册表；
- `BR-SYS-DATA-012` 与 `BR-PRV-DATA-003`（open_component）边界需写清：本规则只覆盖「外部程序/URL」，
  内嵌组件仍归 PRV。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULE-PROPOSAL-03.md`、`.governance/scopes/GOV-RULE-PROPOSAL-03.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`。
- 禁止修改：任何设计文档与源码（批准前）。
