---
文档编号：AG-X-L-05
文档状态：A
负责模块：AG
文档职责：Agent 视觉感知、排版自检与工作台具身协同专项开发与验证计划（G3 实施基线）
上游约束：A-CORE-C-D-01（REQ-CORE-022）、A-AG-M-D-01（REQ-AG-019/020）、A-SYS-M-D-01（REQ-SYS-013）、A-SYS-I-P-01（BR-SYS-DATA-009）、A-SYS-I-P-02（SYS-UI-BRIDGE / BR-SYS-STATE-009）、A-SYS-C-T-02（TERM-SYS-003/004 / BR-SYS-VERIFY-002 / X-FORBID-012）、A-SYS-M-S-01（SM-AG-05 总图登记）、A-AG-I-P-01（BR-AG-DATA-017）、A-AG-M-T-01（TERM-AG-024..027 / AG-VISUAL-WORKBENCH / BR-AG-VERIFY-002）、A-AG-M-S-01（SM-AG-05 / BR-AG-STATE-006）、A-AG-M-T-02（L3 提示词策略）
直接承接：PI-AVW-01～06 的 G4 CODE_CHANGE Scope、测试与治理审计、G5 真实 macOS 桌面端系统验证
使用边界：本文只规定实施切片、文件范围、依赖与验收门槛，不替代 L2 设计作为规则来源；研发期 UI 测试自动化明确排除在范围之外
变更要求：切片范围或退出条件变更须先核对上游 L1/L2，不得为实现偏差反向修改设计文档
治理成熟度：draft
---

# Agent 视觉感知与工作台具身协同开发与验证计划（G3）

## §1 实施目标与冻结基线

本计划承接 2026-11-27 确认的 **Agent 视觉感知与工作台具身协同** G1/G2 基线，面向产品内写作与排版场景，交付两大核心支柱：

1. **主支柱（P0）· 视觉理解与排版自检**：L1 `UiSnapshot` + L2 `LayoutAudit` 客观布局探针 + L3 WKWebView 局部 `VisualCapture`（复用既有 `vision_tools` 管道与 `supports_vision` 门控），在 `Diff Edit` 受控预览后形成有界（默认最多 2 轮）`VisualSelfCheck` 自检闭环，纯文本模型自动降级至 L1+L2。
2. **辅支柱（P1/P2）· 工作台协同操控与交互导览**：前端统一视图命令总线 `UiCommandRegistry`（人类与 Agent 共用）+ 用户交互锁 + 轻提示 + `data-ui-target` Spotlight 导览与只打开不提交的受控弹窗。

**不可逾越的基线红线（`X-FORBID-012`）**：
- 严禁经前端 UI 命令总线、模拟工具栏点击或视觉桥接绕过 `Diff Edit` 修改文档内容、样式或写盘页面设置（`edStore.pageSetup`）；
- 严禁经 UI 操控绕过 `WorkspaceOperation` + `DecisionRequest` 前置裁决修改磁盘资源；
- 明确排除研发期 UI 自动化测试框架，专注产品内写作与工作台协同能力。

## §2 架构分工与分支策略

- **模块分工**（不新增顶层 `module_code`）：`AG` 领衔工具、四档授权、`SM-AG-05` 与 L3 Prompt；`SYS` 承接反向 IPC 桥、`UiAgentBridge`、`UiCommandRegistry`、WKWebView 原生 `takeSnapshot` 与交互锁/Spotlight；`ED`/`WS` 分别提供 `LayoutAudit` 探针、视图辅助态命令与文件树浏览命令。
- **Git 分支建议**：处理完当前 `fix/docx-native-alignment` 未提交工作后，从主线基线切出独立功能分支 `feat/agent-visual-workbench`，按 Slice 1 → Slice 2 → Slice 3 逐片过 G4 门禁再合入。

## §3 分期垂直切片与 Plan Item 清单

全量实施拆为 **3 个可独立验收的垂直切片（共 6 条 Plan Item）**，所有 PI 初始状态为 `PLANNED`：

### Slice 1（P0a）· 反向 UI 桥接与 L1/L2 只读感知底座

| PI | 目标与承接规则 | 预计文件范围 | 依赖 | G4 完成与验收标准 |
|---|---|---|---|---|
| **PI-AVW-01** | **Rust↔Frontend 反向 UI 桥接通道**：实现 `UiBridgeRequestV1`/`UiBridgeResponseV1`、`ag:ui_tool_request` 下行事件、`ag_ui_tool_response` 注册 command、`call_id` 一次性挂起通道、硬超时计时器与 `cancel_settlement` 取消作废。<br>承接：`SYS-UI-BRIDGE`、`BR-SYS-DATA-009`、`BR-SYS-STATE-009` | 后端：`src-tauri/src/ipc/ui_bridge.rs`、`src-tauri/src/lib.rs`、`src-tauri/src/ag/cancel_settlement.rs`<br>前端：`src/services/uiAgentBridge.ts` | 无 | 请求-回执 `call_id` 精确匹配；超时与回合取消立即作废挂起通道并丢弃迟到回执；未注册操作按统一错误形状拒绝；`cargo test` + `vitest` + `@GOV` + `covers` 全绿 |
| **PI-AVW-02** | **L1 `UiSnapshot` + L2 `LayoutAudit` 探针与只读工具**：前端聚合工作台/文件树/标签/`edViewPrefsStore` L1 快照与 BDocx/PPTX/常规编辑器 L2 客观布局探针（页数、横向溢出、纵向截断、孤行、断链图片、字体回退、PPTX 越界/重叠）；后端注册 `ui_get_snapshot`、`ui_audit_layout` 并接入 `read_ui` 授权档位。<br>承接：`BR-SYS-DATA-009`、`BR-AG-DATA-017`、`BR-AG-VERIFY-002` | 前端：`src/services/uiSnapshot.ts`、`src/services/layoutAuditProbe.ts`<br>后端：`src-tauri/src/ag/ui_tools.rs`、`src-tauri/src/ag/tool_registry.rs`、`src-tauri/src/ag/capability_runtime.rs` | PI-AVW-01 | 构造溢出表格与 PPTX 越界样本，L2 探针稳定检出结构化 `issues[]`；纯文本模型可完整调用 L1/L2 且零 UI 变化、零写盘副作用；`@GOV` 补齐 `TERM-AG-024/025` |

### Slice 2（P0b）· L3 局部视觉捕获与排版视觉自检闭环

| PI | 目标与承接规则 | 预计文件范围 | 依赖 | G4 完成与验收标准 |
|---|---|---|---|---|
| **PI-AVW-03** | **macOS WKWebView 局部 `VisualCapture` + 多模态管道接入**：实现应用内 WKWebView 原生 `takeSnapshot`（按目标 DOM Rect 裁剪，零系统录屏权限，≤ 4 MiB），未在视口内目标页支持离屏/画布兜底；后端 `ui_capture_visual` 复用 `vision_tools::supports_vision` 与 `[IMAGE ATTACHMENT — DATA ONLY]` 管道，纯文本模型诚实降级返回 `visual_attached: false`。<br>承接：`BR-SYS-VERIFY-002`、`BR-AG-DATA-017`、`BR-AG-VERIFY-002` | 后端：`src-tauri/src/ipc/webview_capture.rs`、`src-tauri/src/ag/ui_tools.rs`、`src-tauri/src/ag/vision_tools.rs`<br>前端：`src/services/uiAgentBridge.ts` | PI-AVW-02 | 支持 Vision 模型可接收裁剪图像附件且满足 ≤ 4 MiB 限制；纯文本模型自动降级不触发 400；macOS 无需屏幕录制权限；`@GOV` 补齐 `TERM-AG-026` |
| **PI-AVW-04** | **`SM-AG-05` 排版视觉自检闭环与 L3 提示词包**：实现 `SM-AG-05` 状态转移引擎（默认 `max_self_check_rounds = 2` 硬上限、纯文本禁入 `CapturingVisual`、超时/取消终态锁存）；在 `Diff Edit` 受控预览就绪后串联 L2/L3 自检与修正 Proposal；新增 L3 按需 Craft Pack（不污染 L0 静态 `system` 前缀）。<br>承接：`AG-VISUAL-WORKBENCH`、`SM-AG-05`、`BR-AG-STATE-006` | 后端：`src-tauri/src/ag/visual_self_check.rs`、`src-tauri/src/ag/turn_runtime.rs`、`src-tauri/src/ag/prompt_packs.rs`、`src-tauri/resources/prompts/` | PI-AVW-03 | `SM-AG-05` 强制转移矩阵全绿（含所有 `forbidden_transitions`：超 2 轮进入 `CheckBudgetExhausted`、纯文本拒入视觉捕获、终态后迟到回执丢弃）；L0 静态前缀守卫测试保持全绿；`SM-AG-05` 与两条链路状态由 `candidate/planned` 升 `active` |

### Slice 3（P1 + P2）· 工作台统一命令总线与交互导览弹窗

| PI | 目标与承接规则 | 预计文件范围 | 依赖 | G4 完成与验收标准 |
|---|---|---|---|---|
| **PI-AVW-05** | **`UiCommandRegistry` 命令总线 + 交互锁 + `ui_exec_command`**：建立前端统一纯视图/导航命令总线（面板切换、文件树展开/折叠/定位、打开/切换/关闭无脏态 Tab、滚屏定位、三栏宽调节、`edViewPrefsStore` 标尺/网格/格式标记/深色页/缩放/视图模式）；实现用户交互锁与轻提示条；后端注册 `ui_exec_command` 并执行 `exec_view_cmd` 授权与 `X-FORBID-012` 硬拦截。<br>承接：`BR-SYS-VERIFY-002`、`BR-AG-DATA-017`、`BR-AG-VERIFY-002`、`X-FORBID-012` | 前端：`src/services/uiCommandRegistry.ts`、`src/services/uiInteractionLock.ts`、`src/shell/Workbench.tsx`、`src/components/ws/FileTree.tsx`、`src/components/ed/Editor.tsx`<br>后端：`src-tauri/src/ag/ui_tools.rs`、`src-tauri/src/ag/capability_runtime.rs` | PI-AVW-01 | 全部白名单命令经总线执行且零写盘副作用；越权/写盘命令被前后双端拒绝；用户键入/拖拽期交互锁生效并返回 `deferred_by_user_lock`；人类按钮与 Agent 共享命令实现 |
| **PI-AVW-06** | **Spotlight 高亮导览 + 受控弹窗调起 + `ui_highlight_target`**：为高频工具栏与面板入口注册稳定 `data-ui-target` 锚点，实现 Spotlight 视觉脉冲与提示气泡；支持受控打开 `model_config`/`export`/`print`/`page_setup`/`timeline` 弹窗（仅打开不代点提交）；后端注册 `ui_highlight_target` 与 `guide_ui` 授权。<br>承接：`BR-SYS-VERIFY-002`、`BR-AG-DATA-017`、`BR-AG-VERIFY-002` | 前端：`src/components/shell/UiSpotlightOverlay.tsx`、`src/services/uiCommandRegistry.ts`、`src/shell/Workbench.tsx`<br>后端：`src-tauri/src/ag/ui_tools.rs` | PI-AVW-05 | 合法 `data-ui-target` 可高亮并可一键关闭；受控弹窗只打开不自动提交；非法目标或未注册弹窗被拒绝 |

## §4 治理注册表与测试基线约束

1. **`.governance/test-governance.json` 同步要求（G4 实施时随新增文件同步）**：
   - 后端新增 `src-tauri/src/ag/*` 已被现有 `AG` glob 覆盖；新增 `src-tauri/src/ipc/ui_bridge.rs`、`webview_capture.rs` 需确认命中 `SYS` glob；
   - 前端新增 `src/services/uiAgentBridge.ts`、`uiCommandRegistry.ts`、`uiSnapshot.ts`、`layoutAuditProbe.ts`、`uiInteractionLock.ts`、`src/components/shell/UiSpotlightOverlay.tsx` 须在创建同轮登记到 `SYS`/`ED`/`AG` 对应 `source_globs`，避免触发 `fail_on_unmapped_executable`；
   - **前端测试文件基线纪律**：优先把新增前端单测/组件测并入既有归属测试文件（如 `src/services/agRuntime.test.ts`、`src/store/systemState.test.ts`），不无故突破 `baseline_frontend_test_files`；若确实需要新增独立测试文件，须先提请人类批准基线调整。
2. **`.governance/product-capability-registry.json` 同步要求**：
   - 在 Slice 1/2/3 完成 G4 并进入 G5 验收前，将「Agent 视觉感知与排版自检」「工作台协同操控与导览」作为独立产品能力条目及证据 ID 登记入产品能力注册表并运行 `npm run product:generate && npm run product:audit`。
3. **G4 规则清零目标**：
   - 随 PI-AVW-01～06 落地，本次 G2 新增的 6 条规则（`BR-SYS-DATA-009`、`BR-SYS-STATE-009`、`BR-SYS-VERIFY-002`、`BR-AG-DATA-017`、`BR-AG-VERIFY-002`、`BR-AG-STATE-006`）全部获得生产 `@GOV` 与 `covers` 断言覆盖，对应 `orphan_rules` 归零。

## §5 G5 真实桌面端系统验证清单

自动化通过不替代 G5 系统验证（APC §10）。进入发布前须在真实 macOS 桌面端逐项验证并留痕：

| 验证编号 | 场景 | 核心通过判据 |
|---|---|---|
| **VAL-AVW-01** | BDocx 复杂表格与分页排版自检 | Agent 生成带溢出表格的排版提案 → 预览后自动触发 L2+L3 自检 → 在 ≤ 2 轮内修正列宽/分页并交用户裁决，无死循环 |
| **VAL-AVW-02** | PPTX 幻灯片防重叠/越界视觉自检 | Agent 排版幻灯片 → L2 检出越界/重叠 + L3 视觉确认构图 → 自我修正后再呈现 DiffCard |
| **VAL-AVW-03** | 纯文本模型（如 DeepSeek）平滑降级 | 切换至不支持 Vision 的模型 → L1/L2 正常工作，`ui_capture_visual` 诚实返回 `visual_attached: false`，零 400 崩溃、零伪称看图 |
| **VAL-AVW-04** | 工作台协同与反幽灵操控 | Agent 展开文件树、定位文档、开启标尺/缩放、高亮导出按钮均带轻提示且零写盘；用户打字时不抢焦点；中途点「停止」后零迟到 UI 动作 |
| **VAL-AVW-05** | macOS 隐私与红线核验 | 签名/打包环境下执行 L3 局部捕获**不弹出** macOS 屏幕录制权限弹窗；尝试经 UI 命令修改文档内容或删除文件被 `X-FORBID-012` 硬拒绝 |

## §6 风险、债务与退出条件

- **已知技术风险**：WKWebView `takeSnapshot` 在目标元素滚出当前视口时无法直接截全页，需在 PI-AVW-03 结合临时滚动/离屏渲染或单页分页容器方案实测验证。
- **G3 退出条件**：本计划文档落盘、路线图挂接完成、全部切片可追溯至 G1/G2 规则链且 `generate_adus` / `test:governance` / `product:audit` 无回归。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-11-27 | v1.0 | 初版（AGENT-VISUAL-WORKBENCH G3）：拆分 Slice 1–3 共 6 条 Plan Item（PI-AVW-01～06），明确文件范围、治理注册表约束、测试基线纪律与 G5 五项真实桌面端系统验证卡。 |
