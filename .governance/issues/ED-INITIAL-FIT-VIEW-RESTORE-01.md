---
文档编号：ED-INITIAL-FIT-VIEW-RESTORE-01
文档状态：A
负责模块：ED
文档职责：编辑器首次页面适宽及按文档恢复缩放/阅读位置的 Issue Trace、Scope Lock 输入与运行时报告
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-ED-M-D-01_编辑器功能需求描述.md、A-ED-M-T-01_编辑器技术设计.md、A-ED-M-S-01_编辑器状态机设计.md
直接承接：ED-EDIT / BR-ED-DATA-012 / REQ-ED-030
使用边界：只实现文档视图缩放和滚动位置本地恢复；不保存应用窗口几何、不改工作台分栏、不改文档内容或文件 I/O
变更要求：记录本次源文件、验证证据和 unresolved_items；不得将 ADUS 自动生成区作为人工源编辑
治理成熟度：controlled
---

# Issue Trace — ED-INITIAL-FIT-VIEW-RESTORE-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `ED-INITIAL-FIT-VIEW-RESTORE-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATING` |
| `status` | `BLOCKED` |
| `scope_mode` | `explicit` |
| `confirmation` | `YES` |
| `authorization` | 2026-11-25 人类确认首次适宽、编辑区变宽时页面固定、按文档恢复阅读位置的实施范围；不含应用窗口尺寸/位置恢复。 |

## 1. 用户可见症状

新文档首次打开时以 100% 显示，用户需要手动缩放；重启应用后，已打开文档不能保证回到上次阅读页。手动改变编辑区宽度时，页面应保持原有显示宽度。

## 2. 入口点

| 入口 | 位置 | 作用 |
|---|---|---|
| 文档内容装载与视图偏好读取 | `src/components/ed/Editor.tsx::Editor` 的 `loadSeq` effect | 装载文档、同步分页、安排缩放和滚动恢复 |
| 文档视图偏好读写 | `src/store/edViewPrefsStore.ts::edViewPrefsStore` | 现有按路径 localStorage 保存 zoom/contentWidth；扩展首次缩放标记和 scrollTop |
| 手动缩放/适宽 | `src/components/ed/Editor.tsx::EditorToolbar` props | 保留手动缩放与一次性适宽，并写入固定视图值 |

## 3. 相关规则

- `BR-ED-STATE-001`：编辑会话遵循 ED/WS 生命周期，视图恢复不得修改正文或脏态。
- `BR-ED-DATA-003`：分页/缩放属于纯呈现层，不改变文档模型或落盘内容。
- `BR-ED-DATA-012`：本次新增；新文档只在首次没有已记录缩放时适宽一次，适宽结果固定保存；按文档保存并恢复滚动位置；编辑区 resize 不重算已保存缩放。

## 4. 相关链路

`ED-EDIT`：文档打开 / 会话恢复 → 读取本地视图偏好 → 首次适宽或沿用固定 zoom → 分页稳定后恢复滚动位置。

## 5. 生产者块

- 当前已有：`src/components/ed/Editor.tsx::Editor` 的文档载入 effect（无独立视图恢复规则标注）。
- 本次增加：`edViewPrefsStore` 本地视图偏好读写块，生产首次适宽标记、zoom 和 scrollTop。

## 6. 消费者块

- 当前已有：`src/components/ed/Editor.tsx::Editor` 分页同步、手动 zoom、`restorePendingScroll`。
- 本次扩展：同一 Editor 载入链消费按文档视图偏好，并在分页 settled 后应用。

## 7. 路径上的空规则块

未发现本次路径上已标注 `rules: []` 的生产者或消费者块；如治理审计发现既有空规则块，按其所属模块 triage 结果处理，不扩大本次范围。

## 8. boundary 假设

- `edViewPrefsStore` 是本机阅读视图状态，不是文档语义或文件保存内容；此次成立。
- `scrollTop` 是可见容器坐标，分页/缩放重排会改变坐标；恢复必须等当前文档分页结算后执行，此次成立。

## 9. 运行时假设

- 当前活动文档身份由 `openPath + loadSeq` 校验；恢复回调不得应用到迟到或切换后的文档。
- 编辑器可能因标签切换、关闭或 WebView 页面退出卸载；离开文档时同步保存最后位置，并对滚动写入做节流/退出刷新。
- 新文档首次适宽需等待编辑器可用宽度及分页几何有效；不可见或零宽时延后，不写入错误比例。

## 10. 疑似不变量破坏

若把 zoom/scrollTop 写入正文快照或触发 `markDirty`，会污染文档语义；若在 resize 后持续重算 zoom，会违背用户要求的固定页面宽度；若分页尚未 settled 即恢复 scrollTop，阅读位置会漂移。本次设计要求均排除这些风险。

## 11. 验证计划

- 规则覆盖：`src/store/edState.test.ts` 覆盖偏好默认值、迁移、zoom initialized、scrollTop 持久化；`src/components/ed/EditorCore.test.tsx` 覆盖首次适宽/恢复路径和用户缩放后 resize 不改变 zoom。
- 链路日志：该视图链为本地同步 UI 状态，无新增日志要求；现有错误处理保持可见且不得吞异常。
- triage：本次不新增 `rules: []`，不更新 triage。
- 自动验证按 `npm run test:plan -- --files [changed_files]` 与同输入 `npm run test:related -- --files [changed_files]` 执行，并记录 TypeScript、governance audit 结果。
- 人工验收：真实桌面 WebView 中首次打开、手动 resize 固定、回到第 15 页附近后退出重启并恢复；本地自动化不替代实机观测。

## Scope Lock

允许修改的文件：

- `docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md` — 新增用户可见视图恢复需求。
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md` — 定义视图状态规则、存储和恢复顺序。
- `docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md` — 补充 open/load/restore 的视图恢复动作边界。
- `src/components/ed/Editor.tsx` — 首次适宽、滚动位置保存和恢复编排。
- `src/store/edViewPrefsStore.ts` — 按文档持久化 zoom 初始化状态及 scrollTop。
- `src/store/edState.test.ts` — 视图偏好存储测试。
- `src/components/ed/EditorCore.test.tsx` — Editor 首次适宽、恢复及固定缩放测试。
- `docs/00_core/A-CORE-C-R-01_ADUS.md` — 仅由 `governance:generate` 更新。
- `.governance/issues/ED-INITIAL-FIT-VIEW-RESTORE-01.md` — 本工作包记录。
- `.governance/active_scope.json` — 本工作包 Scope 镜像。

禁止修改的文件：

- 应用窗口尺寸/位置配置、Rust IPC/数据库、Workbench 分栏和 Agent 面板。
- 文档正文、保存/转换协议及任何未列出的文件。

## Task Runtime Report

| 字段 | 结果 |
|---|---|
| `task_type` | `CODE_CHANGE` |
| `final_state` | `BLOCKED` |
| `changed_files` | 需求、ED 技术/状态机设计、Editor、视图偏好 store、既有 ED 测试、生成 ADUS、Issue Trace 与 active_scope |
| `test_plan` | passed；选择 ED 及 AG/DE/PRV/SYS 直接消费者前端测试 + Rust 全量 + governance audit |
| `focused_frontend` | passed：`edState.test.ts` + `EditorCore.test.tsx`，60 tests |
| `related_frontend` | failed：26/27 files passed，787 passed / 1 failed；`EditorExtensions.test.ts` 的 DOCX 往返断言多出空段落；未跟踪 `__green_probe.test.tsx` 另有环境 teardown 后 `window is not defined` |
| `rust_full` | failed：644 passed / 35 failed；失败均在 AG/ENT（上下文预算、prompt 语义及运行时测试在沙箱 PermissionDenied），未触及本次 ED 源码 |
| `typescript` | failed：错误位于未跟踪 `src/components/ed/__green_probe.test.tsx` 的 `node:fs` 类型、既有 `src/docxEngine/pmToDocxPatch.ts` 类型/API 不匹配；本次修改文件未报错 |
| `governance_generate` | passed：ADUS regenerated，521 @GOV blocks，164 REQ，215 REQ_MAP，1485 tests |
| `governance_audit` | failed：测试治理发现 ED 当前 14 个测试文件超过 baseline 13，及 `src/services/agWorkspaceRuntime.ts` 缺测试 owner；工作区既有问题，均不在本次 Scope |
| `real_webview` | not verified：未在真实 WKWebView 手工验证首次分页适宽、手动 resize 固定、第 15 页附近跨重启恢复 |

`stop_conditions`：`SC-04 VALIDATION_BLOCKED` — prescribed related frontend tests、Rust 全量、TypeScript 与治理审计均未通过；根因位于 Scope 外的并行工作区资产/环境，未修改或弱化这些资产。

`unresolved_items`：窗口几何恢复不在本工作包；视图偏好键按相对路径命名，文档重命名后的键迁移不在本工作包；真实 WKWebView 手工验收待验证。
