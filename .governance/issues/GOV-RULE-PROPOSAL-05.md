# Issue Trace: GOV-RULE-PROPOSAL-05

- **Task ID**: `GOV-RULE-PROPOSAL-05`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `PLANNING`
- **Decision Basis**: 2026-12-09 人类要求收尾：SYS/PRV/DOC/ENT 剩余无规则块集中补规则。
- **状态**: **已批准并落地**（2026-12-09，人类「全批」）：5 条规则写入 4 份设计文档，30 条符号已标注（2 条改绑既有规则），6 条规则各有 `covers:` 测试。

## 1. 背景

模块专项已清零 AG / REF / DE / WS / ACCT；剩余 31 条全部卡在「无规则」：

| 集群 | 条数 | 文件 |
|---|---|---|
| SYS 设置页视图 | 8 | `SettingsPlaceholders.tsx` |
| SYS 焦点陷阱 | 3 | `ui/focusTrap.ts` |
| SYS 应用壳/窗口宿主 | 5 | `App.tsx`、`FloatingAgentApp.tsx`、`TabStrip.tsx`、`WorkspaceMenu.tsx`、`tabsStore.ts` |
| PRV 字体解码结构 | 4 | `pptx-parser/vendor/mtx/lzcomp.ts` |
| PRV 测试注入钩子 | 1 | `docxParseOffThread.ts` |
| DOC 项目媒体导入/写回 | 4 | `docService.ts` |
| DOC pptx 卡片裁决 | 2 | `docServicePptx.ts` |
| ENT 遥测 | 3 | `entService.ts` |

## 2. 规则草案（5 条）

### 2.1 `BR-SYS-DATA-016` — 设置页视图契约

- 目标文档：`docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`
- 主链路：`SYS-UI-BRIDGE`；域：`DATA`

> 设置页视图只做展示与意图转发，不持有业务真值：读操作经对应模块 service/store，
> 写操作必须以显式意图提交并等待结果，不在视图内缓存会与真值分叉的状态；
> 视图不得直接读写文件系统或数据库；批量设置项必须逐项可撤销/可重置。

| 符号 | 类型 |
|---|---|
| `SettingCard` / `SettingRow` | UTIL |
| `AgentRulesSettingsView` / `GeneralAppearanceSettingsView` / `EditorPrefsSettingsView` / `ShortcutsSettingsView` / `WorkspaceSystemSettingsView` / `BillingSettingsView` | RB |

### 2.2 `BR-SYS-STATE-011` — 焦点陷阱契约

- 目标文档：同上；域：`STATE`

> 模态容器必须使用统一焦点陷阱：打开时记录原焦点并在关闭时恢复；Tab/Shift+Tab 只在容器内循环；
> Esc 仅关闭最上层模态；嵌套模态各自持有独立陷阱；隐藏或禁用元素不得成为焦点目标。

| 符号 | 类型 |
|---|---|
| `getFocusableElements` | QUERY |
| `createFocusTrap` | EFFECT(memory) |
| `useFocusTrap` | RB |

### 2.3 `BR-SYS-DATA-017` — 应用壳与窗口宿主契约

- 目标文档：同上；域：`DATA`

> 应用壳（主窗口、悬浮窗）只负责装配与路由：不得在壳内保存业务状态；
> 标签条/工作区菜单只投影当前 workspace 与标签真值，操作经 WS/SYS 命令进入；
> 重认证事件只能触发会话态刷新，不得在壳内直接改写文档或存储。

| 符号 | 类型 |
|---|---|
| `App` / `FloatingAgentApp` | RB |
| `TabStrip` / `WorkspaceMenu` | RB |
| `useTabsStore` | RB |
| `onIpcReauthRequired` | EFFECT(memory)，改绑 `BR-ACCT-STATE-001`（带 consumer） |

### 2.4 `BR-PRV-DATA-006` — 预览字体解码结构契约

- 目标文档：`docs/01_modules/PRV/A-PRV-M-T-01_预览技术设计.md`
- 主链路：`PRV-VIEW`；域：`DATA`

> 内嵌字体解码结构（MTX/LZ/Bit/Huffman）只服务于预览渲染链：不得写回工作区或文档；
> 解码失败必须抛显式错误而非返回半成品；解码器不持有跨文档缓存；结构内部的位读写器
> 仅限本解码过程使用，不得外泄为通用工具。

| 符号 | 类型 |
|---|---|
| `MtxError` | RB |
| `BitWriter` / `BitReader` | RB |
| `AHuff` | RB |

`docxParseOffThread._setDocxParseWorkerFactoryForTest` 为测试专用钩子，**不新增规则**，
以 triage 记录挂起（1 条）。

### 2.5 `BR-DOC-DATA-005` — 项目媒体导入与写回契约

- 目标文档：`docs/01_modules/DOC/A-DOC-M-T-01_文档转换技术设计.md`
- 主链路：`DOC-CONVERT`；域：`DATA`

> 项目媒体（图片等）导入必须写入 workspace 内受管目录并返回可复原的引用；
> 写回必须基于原包/原快照基线，失败不得留下半写文件；重复导入同名媒体必须去重或显式覆盖；
> 媒体改写不得改变文档结构，只在必要范围内更新引用。

| 符号 | 类型 |
|---|---|
| `importProjectImage` / `importProjectImageData` | API |
| `restoreDocxEditMedia` / `writeEditMedia` | EFFECT(memory)，`does_not=write_disk_outside_workspace` |

DOC 的 `agentResolvePptxCard` / `agentReproposePptxCard` 改绑既有 `BR-DE-DATA-001`（带 consumer），
不新增规则。

### 2.6 `BR-ENT-DATA-003` — 遥测开关与事件契约

- 目标文档：`docs/01_modules/ENT/A-ENT-M-T-01_订阅门控技术设计.md`
- 主链路：`CLOUD-INVOKE`；域：`DATA`

> 遥测必须显式开关、默认关闭或按产品声明；开关状态本地持久化但不作为门禁依据；
> 事件内容不得包含凭据、文档内容或未脱敏路径；关闭后不得继续发送，重开必须可恢复；
> 发送失败不得影响主流程。

| 符号 | 类型 |
|---|---|
| `entTelemetryGetOptIn` | QUERY |
| `entTelemetrySetOptIn` | EFFECT(local) |
| `emitTelemetryEvent` | EFFECT(memory) |

## 3. 影响面

- 修改 4 份文档（SYS、PRV、DOC、ENT），新增 5 条规则 ID；
- 生效后补 30 条标注（另 1 条 PRV 测试钩子以 triage 挂起）；
- 每条新规则需 `covers:` 测试引用，必要时补最小用例。

## 4. 风险

- `BR-SYS-DATA-016` 覆盖面宽（8 个视图），需确认不与 `BR-SYS-DATA-013/014` 重叠：
  013 是反馈状态、014 是偏好持久化，本条是「视图不持真值」的通用约束，需在文本中写清优先级；
- `BR-SYS-DATA-017` 与 `BR-WS-DATA-001`（路径边界）相邻：本条只管壳层装配，不重复路径规则；
- `BR-ENT-DATA-003` 与产品遥测政策需一致，落笔前需确认默认开关口径。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULE-PROPOSAL-05.md`、`.governance/scopes/GOV-RULE-PROPOSAL-05.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`。
- 禁止修改：任何设计文档与源码（批准前）。
