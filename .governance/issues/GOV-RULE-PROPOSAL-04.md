# Issue Trace: GOV-RULE-PROPOSAL-04

- **Task ID**: `GOV-RULE-PROPOSAL-04`
- **Owner**: 治理组（GOV）
- **Task Type**: `GOVERNANCE_CHANGE`
- **Governance Phase**: `PLANNING`
- **Decision Basis**: 2026-12-09 人类要求出草案：SYS 剩余无规则块集中补规则。
- **状态**: **已批准并落地**（2026-12-09，人类「全批」）：4 条规则写入 SYS 设计文档，25 条符号已标注，4 条规则各有 `covers:` 测试。

## 1. 背景

SYS 已清 41/92。剩余 51 条中约 25 条属现有规则集无主责条款：

| 集群 | 条数 | 文件 |
|---|---|---|
| UI 反馈（toast / spotlight / 订阅） | 6 | `services/uiCommandRegistry.ts` |
| 界面偏好（主题） | 6 | `store/themeStore.ts` |
| 用户交互锁 | 5 | `services/uiInteractionLock.ts` |
| 离屏渲染 | 4 | `offscreen/OffscreenRendererApp.tsx` |
| 布局审计探针 | 4 | `services/layoutAuditProbe.ts` |

## 2. 规则草案（4 条）

### 2.1 `BR-SYS-DATA-013` — UI 反馈状态契约

- 目标文档：`docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`
- 主链路：`SYS-UI-BRIDGE`；域：`DATA`

> 应用内反馈（toast / spotlight / feedback 快照）必须由单一反馈状态源统一管理：
> 同一类反馈同时只允许一个活跃实例，新实例替换旧实例而不是叠加；订阅方必须收到当前快照；
> 反馈 dismissed 后必须从状态源移除且不得复现；反馈内容不得包含凭据明文或未脱敏路径。

| 符号 | 类型 |
|---|---|
| `getUiFeedbackSnapshot` / `collectUiActionAvailability` | QUERY |
| `subscribeUiFeedback` | EFFECT(memory) |
| `showUiAgentToast` / `dismissUiAgentToast` / `triggerUiSpotlight` / `dismissUiSpotlight` | EFFECT(memory) |

### 2.2 `BR-SYS-DATA-014` — 界面偏好持久化契约

- 目标文档：同上；域：`DATA`

> 界面偏好（主题等纯本地显示状态）按设备/工作区维度持久化，不进入文档内容、不产生脏态、
> 不上行云端；读取损坏数据必须回退默认值；写入必须幂等；偏好变化只影响显示，不得改变编辑模型。

| 符号 | 类型 |
|---|---|
| `getThemePreference` / `getResolvedTheme` | QUERY |
| `setThemePreference` | EFFECT(local) |
| `subscribeTheme` | EFFECT(memory) |
| `useThemePreference` / `useResolvedTheme` | RB |

### 2.3 `BR-SYS-STATE-010` — 用户交互锁契约

- 目标文档：同上；域：`STATE`

> 自动化操作（Agent 代操作、批量导出等）进行期间必须持有用户交互锁：
> 持锁期间用户输入被明确告知而非静默丢弃；锁必须成对释放，异常路径也必须释放；
> 外部交互（真实用户操作）可提前解锁但必须通知持有方；测试专用重置入口不得进入生产路径。

| 符号 | 类型 |
|---|---|
| `startUserInteractionLock` / `stopUserInteractionLock` | EFFECT(memory) |
| `markUserInteraction` / `touchExternalUserInteraction` | EFFECT(memory) |
| `resetUserInteractionLockForTest` | EFFECT(memory)（测试专用） |

### 2.4 `BR-SYS-DATA-015` — 离屏渲染与布局审计契约

- 目标文档：`docs/01_modules/SYS/A-SYS-I-P-02_IPC协议.md`；域：`DATA`；主链路：`IPC-CALL`

> 离屏渲染必须在隔离文档中执行：注入的 HTML 必须剥离脚本与外部资源，渲染完成信号必须可等待，
> 失败必须回明确错误；布局审计探针只读页面几何、不得修改文档；审计报告必须携带目标标识，
> 不得在非活动目标上产出报告。

| 符号 | 类型 |
|---|---|
| `stripScriptsFromHtml` / `buildOffscreenDocumentHtml` / `buildLayoutAuditReportFromHtmlProbe` | UTIL |
| `waitForOffscreenRenderReady` / `executeOffscreenRenderRequest` | API |
| `buildXlsxDegradedLayoutReport` / `buildPreviewShellLayoutReport` | QUERY |
| `checkLayoutAuditTargetActive` | QUERY |

## 3. 影响面

- 修改 2 份文档（SYS 前端交互架构、SYS IPC 协议），新增 4 条规则 ID；
- 生效后补 25 条标注，刷新 ADUS；
- 每条新规则需 `covers:` 测试引用（现有 SYS/Shell 测试可复用，必要时补最小用例）。

## 4. 风险

- `BR-SYS-DATA-013/014` 落在「架构与流程总图」文档上，需确认该文档可承载 RULE（现行 ADU 允许
  L2 设计文档承载规则，但该文档此前无 RULE 块）；
- `BR-SYS-STATE-010` 与 `BR-SYS-STATE-009`（人工文件树）可能有边界重叠，落笔时需写清；
- 离屏渲染规则与 `BR-PRV-DATA-002`（预览管线）需写清「离屏渲染只为截图/探针，不改文档真值」。

## Scope Lock

- 允许修改：`.governance/issues/GOV-RULE-PROPOSAL-04.md`、`.governance/scopes/GOV-RULE-PROPOSAL-04.json`、`.governance/issues/GOV-ANCHOR-ALIGN-01.md`。
- 禁止修改：任何设计文档与源码（批准前）。
