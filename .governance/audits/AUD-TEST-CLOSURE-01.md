# AUD-TEST-CLOSURE-01 · Binder 全仓测试体系深度审计

| 项 | 内容 |
|---|---|
| 审计编号 | **AUD-TEST-CLOSURE-01**（项目闭合前全仓测试体系深度审计） |
| 审计时间 | 2026-12-09 19:40–20:45（CST） |
| 审计对象 | `/Users/imatstarbucks/binder`，分支 `feat/ag-action-engine-v2` |
| HEAD | **`ec954d1a`**（工作树干净，0 项未提交） |
| 审计范围 | `src/`、`src-tauri/`、`evals/binder-eval-32/`、`scripts/`、`cloud/dev-gateway/`、`cloud/admin-portal/`、`site/` |
| 审计方法 | 实跑 8 类测试套件 + 静态覆盖映射（236 资产 / 2,347 用例）+ 抽样深读测试源码（~40 文件）+ 窗口/协议/场景逐项核销 |
| 边界 | **只读审计**：除本报告文件外，未修改任何业务代码、测试代码或治理配置（见附录 B 的一次构建缓存清理说明） |
| 评级口径 | **PASS** 有行为级断言且覆盖关键错误分支 / **PARTIAL** 有覆盖但缺关键分支或仅间接覆盖 / **GAP** 无对应测试或仅存在性断言 / **MISSING** 完全空白 |

---

## 1. 实测基线汇总表

### 1.1 套件结果（本轮实跑，命令与退出码）

| # | 套件 | 命令 | 通过 | 失败 | 跳过/todo | 耗时 | 结论 |
|---|---|---|---:|---:|---:|---|---|
| 1 | 前端全量 | `npm test`（Vitest） | **1,393** | **2** | 0 / 0 | **93.03 s**（58 文件） | 红（2 条超时，见 1.2） |
| 2 | Rust 单测 | `cargo test --lib` | **1,123** | 0 | 0 / 0 | 36.70 s（warm） | 绿 |
| 3 | Rust 集成 | `cargo test --test core_chain` | 6 | 0 | 0 / 0 | 0.14 s | 绿 |
| 4 | Rust 集成 | `cargo test --test sm_broadcast` | 7 | 0 | 0 / 0 | 0.23 s | 绿 |
| 5 | 治理自测 | `npm run test:governance` | **51** | 0 | 0 / 0 | 3.88 s | 绿 |
| 6 | 治理审计 | `npm run governance:audit` | — | — | — | 3.82 s | **EXIT 0 / 0 findings** |
| 7 | 评测评分器 | `npm run test:eval-scorers` | 全部断言通过（33 条断言） | 0 | 0 | <1 s | 绿 |
| 8 | 网关（Vitest） | `npm run test:gateway` | **68** | 0 | 0 / 0 | 0.91 s（3 文件） | 绿 |
| 9 | 网关（node:test） | `node --test cloud/dev-gateway/admin_*.test.mjs cloud/dev-gateway/web_research.test.mjs` | 38 | **1** | 0 / 0 | 2.9 s | **红**（`admin_routes.test.mjs:329`） |
| 10 | 管理后台 | `cd cloud/admin-portal && npm test` | **40** | 0 | 0 / 0 | 48.43 s（9 文件） | 绿 |
| 11 | 官网 | `npm run site:test` | **44** | 0 | 0 / 0 | 0.47 s（5 文件） | 绿 |
| 12 | 发布脚本 | `node --test scripts/release_macos.test.mjs` | 25 | 0 | 0 / 25 | 0.3 s | 绿 |
| 13 | 类型检查 | `npx tsc --noEmit` | — | 0 错误 | — | 13.19 s | 绿 |
| 14 | 前端构建 | `npm run build` | — | EXIT 0 | — | 25.41 s | 绿 |
| 15 | Rust 编译 | `cargo check` | — | 0 error / 0 warning | — | 0.84 s（warm） | 绿 |
| 16 | 官网构建 | `npm run site:build` | — | EXIT 0 | — | 0.19 s（vite）+ 前置检查 | 绿 |

> 合计可执行用例：前端 1,395 + Rust 1,136 + 治理 51 + 网关 68(+39 node) + 管理后台 40 + 官网 44 + 发布 25 ≈ **2,800+**（含 node:test 与脚本断言）。`test:inventory` 静态发现 **236 资产 / 2,347 用例**（口径差异见 1.4）。

### 1.2 抖动用例（本轮实证）

| 套件 | 用例 | 现象 | 隔离复跑 | 判定 |
|---|---|---|---|---|
| `npm test` | `src/components/ed/EditorControls.test.tsx:1994`「EditorToolbar 暴露中西文混排字体、有序编号样式、图/表自动题注、页眉页脚模板与批注入口」 | 全量并行运行 **Test timed out in 5000ms**（实际该用例单跑 20.6 s） | `npx vitest run src/components/ed/EditorControls.test.tsx` → **95/95 通过，12.90 s** | **负载敏感 flaky** |
| `npm test` | `src/components/ed/OutlinePanel.test.ts:18`「extracts real page dimensions, landscape flag, displayNumber, heading, snippet, and table/image badges」 | 全量并行运行 12.0 s 超时 | 单文件复跑 **3/3 通过，100 ms** | **负载敏感 flaky** |
| `cargo test`（冷启动全量） | `ag::turn_runtime::tests::fixed_runtime_budget_denial_stops_before_first_or_next_model_call`、`ag::verification::tests::development_scenarios_execute_real_core_and_release_isolated_state` | 冷构建（243 s）并行时 2 失败 | 热缓存全量 **1,123/0**；隔离跑因增量缓存损坏未完成 | **冷启动/负载敏感 flaky** |
| `cargo test`（增量缓存） | — | `dep-graph.part.bin: No such file or directory`（4 次，并行 cargo 触发的增量缓存损坏） | 清理 `target/debug/incremental` 后恢复 | **环境故障**（见附录 B） |

### 1.3 真实红点（非抖动）

| 套件 | 用例 | 断言 | 根因线索 |
|---|---|---|---|
| 网关 node:test | `cloud/dev-gateway/admin_routes.test.mjs:329`「Provider 健康探测：复用环境密钥只读探测，响应/审计均不回显密钥」 | `assert.equal(captured.auth, 'Bearer sk-gateway-env-secret-123')` → 实际 `undefined` | 探针未携带 env 密钥 Authorization 头（服务端探测路径或 mock 捕获点变更） |
| `npm test`（已隔离复跑为绿） | 见 1.2 | — | 结论：抖动而非断言失败，但**全量门禁为红** |

### 1.4 口径说明

- `test:inventory` 的 2,347 用例为**静态发现**（`it(` / `#[test]` 计数），与运行时计数（2,800+）差异来自：`it.each` 展开、node:test 动态用例、脚本内断言未计为 it。
- 模块表（§2.1）中“用例数”采用 inventory 口径（多归属资产会重复计入），仅用于模块间相对比较，不作为总量。

---

## 2. 三维覆盖度矩阵

### 2.1 全模块覆盖矩阵（14 业务模块）

> 源码/导出口径：按模块目录与注册表 glob 统计（导出为近似计数）；用例与资产取自 `npm run test:inventory`；负向率 = 含错误/拒绝/非法断言的用例占比（启发式，见 §3.3）。

| 模块 | 源码文件 | 源码行 | 导出（近似） | 测试资产 | 用例 | 负向率 | 评级 | 主要缺口（具体符号/场景） |
|---|---:|---:|---:|---:|---:|---:|---|---|
| ACCT | 11 | 3,037 | 85 | 7 | 28 | 25.0% | **PARTIAL** | Token 刷新/401/网络失败已测（`auth_service.rs:547/572/594`）；缺登录→下拉账号切换的 UI 端到端（`AccountSettingsView` 无独立测试，仅经 `SettingsModal.test.tsx:222` 间接） |
| AG | 112 | 106,719 | 873 | 101 | 1,166 | 27.9% | **PARTIAL** | 会话内核/压缩/Fork 有测；**浮窗 6 条路由（`agent_float.rs:651-778`）0 条路由测试**；`AST_SESSION_ID_UNAVAILABLE` 仅生产出现 1 次、**无断言**；`plan_tools.rs`/`spreadsheet_tools.rs`/`format_convert_tools.rs` 单测极薄 |
| AST | 9 | 3,582 | 53 | 10 | 58 | 28.8% | **PARTIAL** | 记忆采集/撤销有测；**三层记忆降级守卫、跨会话零泄漏无专项用例**（`memory_assembly.rs` 无独立测试） |
| CBT | 3 | 547 | 13 | 4 | 12 | 50.0% | **PARTIAL** | 构建/中断有单测；缺与 WS/ED 的真实链路集成 |
| DE | 18 | 10,689 | 129 | 27 | 620 | 27.7% | **PASS** | 过期/冲突/终态/异常退出清扫均有 DB 级测试（`de/lifecycle.rs:337-526`）；缺“并发编辑外部改盘”端到端（`ipc/system_tests.rs:295` 仅覆盖保存冲突） |
| DOC | 67 | 59,974 | 254 | 40 | 603 | 16.7% | **PARTIAL** | 负向率低于 25%；DOCX 往返强（native_docx 62 用例）；**PPTX 损坏样本测试被 `if s6_path.exists()` 守卫，样本已删 → 静默跳过**（`pptx_routes.rs:2336`） |
| ED | 270 | 154,552 | 2,029 | 51 | 1,144 | 21.4% | **PARTIAL** | 负向率低于 25%；`htmlUde`/`pptxEngine`/`xlsxEngine`/`diffCore`/`documentLayout`/`ooxmlShared`/`offscreen` 无独立测试文件（间接覆盖见 §2.2）；`AppTitleBar`/`Splitter`/`PaneHideButton` 无测试 |
| ENT | 15 | 6,930 | 70 | 14 | 67 | 45.1% | **PARTIAL** | 402/429/401 网关侧强（`ent_gate.test.mjs:69-139`）；BYOK 零残留仅 Rust 单测（`ent/byok.rs`），缺端到端“上传失败本地无残留” |
| KB | 2 | 785 | 4 | 4 | 23 | 17.4% | **PARTIAL** | 负向率低于 25%；检索/接地仅有 Eval 用例（E21），无专项单测 |
| PRV | 38 | 22,568 | 235 | 14 | 312 | 22.4% | **PARTIAL** | `PrvToolbar.test.tsx` 格式矩阵强（PDF/EPUB/PPTX/XLSX/图片/音视频/超大/损坏）；负向率低于 25%；EPUB 导出无端到端 |
| REF | 7 | 2,678 | 63 | 13 | 310 | 28.4% | **PARTIAL** | 引用载荷/拖拽有测；附件对抗在 AG（`attachments_adversarial_tests.rs`） |
| SYS | 35 | 12,113 | 254 | 67 | 1,169 | 26.7% | **PASS** | IPC 双向对齐有源码级守卫（`ipc/system_tests.rs:702`）；未注册命令拒绝有测（`ipc/mod.rs:661`）；缺多窗口广播一致性 |
| TPL | 2 | 483 | 9 | 3 | 8 | 75.0% | **PARTIAL** | 仅纯函数单测，无模板/工作流端到端 |
| WS | 19 | 16,020 | 161 | 30 | 545 | 32.1% | **PASS** | 工作区生命周期/时间轴/原子写/资源守卫有测；缺“目录被外部删除/移动”的 UI 级恢复测试 |
| **GW** | 云网关 | 11,084 行 | — | **0**（注册表未登记） | 0 | — | **PARTIAL** | 有 68 Vitest + 39 node:test，但**测试治理注册表 GW 模块 0 资产**，且 1 条 node:test 红 |
| **ADMIN** | 管理后台 | 9,241 行 | — | 0（注册表未登记） | 0 | — | **PARTIAL** | 40 用例；9 条为渲染型 smoke（§3.1） |
| **WEB** | 官网 | 2,366 行 | — | 5 | 44 | 9.1% | **PARTIAL** | 负向率最低；无真实浏览器 E2E |

### 2.2 前端引擎与基础层（盲区专项）

| 目录 | 源码文件 | 源码行 | 独立测试文件 | 用例 | 直接引用测试 | 评级 | 说明 |
|---|---:|---:|---:|---:|---|---|---|
| `src/services` | 68 | 30,394 | 15 | 446 | — | **PASS** | 服务层主战场 |
| `src/store` | 17 | 5,796 | 4 | 81 | — | **PARTIAL** | `edState/systemState/themeStore/assistRuntime`；`wsStore/deStore` 经服务测试间接覆盖 |
| `src/docxEngine` | 39 | 27,156 | 5 | 21 | — | **PARTIAL** | 27k 行仅 21 直测用例（headerFooter/tableFidelity/textbox/styleCascade/invisibleMarkers） |
| `src/docxUde` | 15 | 9,186 | 1 | 45 | — | **PARTIAL** | `docxUde.test.ts` 45 用例 |
| `src/htmlUde` | 10 | 4,378 | **0** | 0 | 6 处（`EditorCore.test.tsx:708-865`） | **PARTIAL** | ParseMap/ops/session 间接覆盖；`inspectorRuntime`/`officePresets`/`codePane` **无直接用例** |
| `src/pptxEngine` | 2 | 272 | **0** | 0 | 2 处（`EditorControls.test.tsx:3992`、`edRuntime.test.ts:1892`） | **PARTIAL** | 文本外科 Patch 有 e2e 场景，无独立单测 |
| `src/xlsxEngine` | 2 | 267 | **0** | 0 | 1 处（`EditorControls.test.tsx:5287`） | **PARTIAL** | 仅会话清理被引用 |
| `src/sheet` | 10 | 4,631 | 1 | 41 | — | **PARTIAL** | 画布渲染/命中测试薄弱 |
| `src/diffCore` | 7 | 1,759 | **0** | 0 | 2 处（`EditorCore.test.tsx:797/1972`） | **PARTIAL** | 宿主注册/回滚间接覆盖；diff 算法无直测 |
| `src/documentLayout` | 19 | 6,589 | **0** | 0 | 5 处（`PaginationSuite.test.ts`、`headerFooterPageNum.test.ts`） | **PARTIAL** | 分页引擎仅经 Suite 间接 |
| `src/ooxmlShared` | 1 | 446 | **0** | 0 | **0** | **GAP** | `custgeom.ts`（自定义几何）完全无测试 |
| `src/offscreen` | 1 | 595 | **0** | 0 | 3 处（`systemRuntime.test.ts:84/1103`） | **PARTIAL** | 渲染文档构建有测；窗口生命周期无直测 |

### 2.3 后端核心支撑层

| 目录 | 行数 | 测试数 | 评级 | 缺口 |
|---|---:|---:|---|---|
| `ipc/` | 3,761 | 30（含 system_tests 13） | **PASS** | 真实 IPC + DB 有 13 用例；多窗口广播缺失 |
| `db/` | 1,532 | 15 | **PARTIAL** | 迁移 v10/v18/v19/v20/v21/v24/v31/v32 单点有测；**无 v1→v32 全链 fixture** |
| `action_engine/` | 1,739 | 5 | **PARTIAL** | 策略/tier 判定有测（`handles/spec/registry`），但策略矩阵与拒绝分支偏少 |
| `map/` | 1,990 | 18 | **PARTIAL** | 投影/渲染有测；无恶意 spec/资源超限对抗 |
| `session/` | 162 | 3 | **PARTIAL** | 会话基础薄 |
| `fonts/` | 68 | 1 | **PARTIAL** | 字体回退仅 1 用例 |
| `work`. 高风险低覆盖 | — | — | — | `ed/routes.rs`、`ent/usage.rs`、`reference/resolve.rs`、`ag/plan_tools.rs`、`ag/pptx_ude_tools.rs`、`ag/spreadsheet_tools.rs`、`ag/format_convert_tools.rs` 均为文件级 0-2 用例（见 §3.2） |

### 2.4 全窗口/面板矩阵

| 窗口/面板 | 源码 | 测试 | 用例/证据 | 评级 | 缺口 |
|---|---|---|---|---|---|
| AppTitleBar | `components/shell/AppTitleBar.tsx` | **0** | — | **GAP** | 标题/窗口控制/拖拽区无测试 |
| LeftRail | `components/shell/LeftRail.tsx` | 2 | `ShellComponents.test.tsx`、`EditorControls.test.tsx` 提及 | PARTIAL | 仅存在性/切换，无折叠持久化 |
| Splitter | `components/shell/Splitter.tsx` | **0** | — | **GAP** | 拖拽分割/宽度持久化无测试 |
| PaneHideButton | `components/shell/PaneHideButton.tsx` | **0** | — | **GAP** | 面板隐藏/恢复无测试 |
| TabStrip | `components/shell/TabStrip.tsx` | 1 文件 | 拖出引用、右键关闭、未保存态（`ShellComponents.test.tsx:491-565`） | **PASS** | 多标签批量关闭/键盘导航薄弱 |
| WorkspaceMenu | `components/shell/WorkspaceMenu.tsx` | 1 | `ShellComponents.test.tsx` | PARTIAL | 切换/最近列表交互未细测 |
| WorkspaceSaveAll | `components/shell/WorkspaceSaveAll.tsx` | 1 | `ShellComponents.test.tsx` | PARTIAL | 全量保存失败聚合/重试无测 |
| ContextMenu | `components/shell/ContextMenu.tsx` | 2 | `ShellComponents.test.tsx`、`WorkspaceUI.test.tsx` | **PASS** | — |
| UiSpotlightOverlay | `components/shell/UiSpotlightOverlay.tsx` | 1 | `ShellComponents.test.tsx` | PARTIAL | 定位/多步引导无测 |
| **独立 Agent 浮窗** | `shell/FloatingAgentApp.tsx`（89 行）+ `ipc/agent_float.rs`（827 行，6 路由） | 4 单测 | 仅 `float_window_label_sanitizes…`、`titlebar_band_hit_test…`、`percent_encode…`、`detach_position_prefers_os_cursor…`（`agent_float.rs:788-820`） | **GAP** | **0 条路由测试**（detach/move/focus/close/finish-drag/close-all）、**0 条前端测试**、无跨窗同步/回停/截屏隐藏 windowLabel 验证 |
| 离屏渲染通道 | `src/offscreen/OffscreenRendererApp.tsx` + `ipc/offscreen_renderer.rs` | 3 | `offscreen_hub_tracks_ready_state…`、`…propagates_active_trace_id…`、`workspace_switch_invalidation…`（`offscreen_renderer.rs:374-430`） | PARTIAL | 无失败兜底/超时/窗口崩溃恢复 E2E |
| DOCX 富文本编辑器 | `components/ed/Editor.tsx` 等 | 27 文件 | `EditorControls.test.tsx`（95 例）、`EditorCore.test.tsx`、`EditorExtensions.test.ts` | **PASS** | 高负载下 2 条超时（§1.2） |
| SheetEditor | `components/ed/SheetEditor.tsx` | 1 | `sheet/__tests__/SheetEditor.interaction.test.tsx`（41 例） | PARTIAL | 大表/并发/IME 无测 |
| PPTX 预览 + PptxInlineAiPopover | `components/prv/`、`components/ed/pptx/` | 3 | `PrvToolbar.test.tsx`、`pptxP0.test.ts`、`EditorControls.test.tsx` 提及 | PARTIAL | Popover 交互仅 1 处提及 |
| PrvToolbar（多格式只读） | `components/prv/PrvToolbar.tsx` | 1 文件 | 25+ 用例（PDF/CSV/DOCX/PPTX/XLSX/图片/音视频/超大/损坏/旧格式） | **PASS** | EPUB 仅格式徽标，无渲染断言 |
| DiffReview | `components/de/DiffReview.tsx` | 1 文件 | 45 用例（批量/逐卡/样式/表格/冲突） | **PASS** | — |
| OutlinePanel | `components/ed/OutlinePanel.tsx` | 2 | 3 用例（`OutlinePanel.test.ts`） | PARTIAL | 页缩略图用例 12 s 超时（§1.2）；仅 3 例覆盖 2,000+ 行面板 |
| MemoryPanel | `components/ws/MemoryPanel.tsx` | 1 | `MemoryPanel.test.tsx`（9 例） | PARTIAL | 三层记忆/撤销语义未逐项断言 |
| AgentPanel | `components/ag/AgentPanel.tsx` | 2 | `AgentUI.test.tsx`（106 例） | **PASS** | — |
| TaskRunDock | `components/ag/TaskRunDock.tsx` | 1 | `AgentUI.test.tsx` 提及 | PARTIAL | 等待确认/中断态交互薄弱 |
| SettingsModal | `components/settings/SettingsModal.tsx` | 1 文件 | 9 用例（模型/账户/订阅/搜索/Esc） | **PASS** | — |
| AccountSettingsView | `components/settings/AccountSettingsView.tsx` | 0 直接 | 经 `SettingsModal.test.tsx:222` | PARTIAL | 登录/退出/reauth 已测，但账号切换并发态未测 |
| BillingSettingsView | `components/settings/BillingSettingsView.tsx` | 0 直接 | 经 `SettingsModal.test.tsx:260/281` | PARTIAL | 套餐/双配额已测，欠费降级/退订未测 |
| CloseConfirmDialog | `components/shell/CloseConfirmDialog.tsx` | 2 文件 | `ShellComponents.test.tsx:297-453`（7 例） | **PASS** | — |

### 2.5 契约与协议一致性矩阵

| 协议 | 现状证据 | 评级 | 缺口 |
|---|---|---|---|
| IPC 命令注册 ↔ 路由 | 147 条命令；全仓测试文件均至少提及 1 次；`dispatch_registry_and_route_table_are_bijective`（`ipc/system_tests.rs:702`）做源码级双向对齐守卫；未注册命令拒绝测试（`ipc/mod.rs:661`） | **PASS**（静态守卫） | 运行时参数/错误码对齐无全量矩阵；错误分支仅抽样 |
| Action Engine 策略 | `action_engine` 5 用例 + `sm_broadcast` 红队 e2e（`action_engine_v2_end_to_end_red_team_and_nfr_benchmarks`） | PARTIAL | 策略矩阵穷举（S0-S3 × 3 门禁）未覆盖全部组合 |
| SM 广播 | Rust 覆盖 **4/17** 状态机：SM-DE-01/WS-01/AG-01/SYS-01（`sm_broadcast.rs:50-89`）；前端监听 4 个（DE-01/WS-01/WS-02/DOC-01，`smListeners.ts:47-59`）；`binderEvents.test.ts` 仅 2 例 | **PARTIAL** | 缺 AG-02..05、AST-01、CBT-01、ED-01、SYS-02、TPL-01、WS-03/04 共 11 个；**乱序/重复订阅/断连重连/多窗口一致性全缺** |
| DOCX 双向保真 | `native_docx/tests.rs` 62 用例；受保护对象关键词命中 170 处（VML/OMML/修订/批注/页眉页脚/水印）；加密 OLE2 显式拒绝（`w1a_ole2_encrypted_docx_rejected_with_explicit_code`） | **PASS** | 修订/批注的“编辑后回写”端到端未逐项断言 |
| XLSX 公式/样式/合并/多 Sheet | `xlsx_session/*` + `native_xlsx/*` + `xlsx_styles.rs` 共 **62** 用例；故障注入（损坏 ZIP/OLE2/签名/保护表/共享公式，`native_xlsx/tests.rs:339`） | **PASS** | 跨表循环引用/超大表（>10k）仅 tile 读一致性 |
| PPTX Session/校验器 | 61 用例；PHASE3 S6 损坏样本测试**被 `if s6_path.exists()` 守卫**（`pptx_routes.rs:2336`），样本目录已删 → 静默跳过 | **PARTIAL** | 损坏/畸形 PPTX 实际零覆盖（守卫跳过） |
| HTML UDE | 无独立测试；6 处经 `EditorCore.test.tsx` 覆盖 ParseMap/ops/session | **PARTIAL** | `inspectorRuntime`/`officePresets`/`codePane` 无测；XSS/ReDoS 无测 |
| Diff-Apply（DE） | `de/lifecycle.rs` 31 用例（过期/冲突/异常退出/终态）；`system_tests.rs` 覆盖保存冲突 | **PASS** | 部分采纳/原子回滚有覆盖，缺并发多 diff 交错压力测试 |
| Agent/AST 记忆 | `ast/capture.rs` 等有采集/撤销/去重测试；压缩（`compaction.rs`）、Fork（`history.rs:1459`）有测 | PARTIAL | **三层记忆降级守卫无专项**；`AST_SESSION_ID_UNAVAILABLE` 无断言 |
| 鉴权/计费/BYOK | ACCT 28 用例（刷新/401/网络失败保留 token）；网关 401/402/429/SSE 顺序（`ent_gate.test.mjs:69-139`）；admin RBAC 5 用例 | **PARTIAL** | **网关 admin 探针用例红**；管理后台写路径权限无交互测试 |
| DB Schema 迁移 | 15 用例（v10/v18/v19/v20/v21/v24/v31/v32 单点 + 幂等 + 重启 + WAL） | **PARTIAL** | **无 v1→v32 连续升级 fixture**；级联删除（删会话清 `session_memory_entries`）无专项断言 |
| CSP / Asset 协议 | `prv/routes.rs:962` 构建组件 CSP，测试断言 inspect-tier CSP 仅允许单一 hash（`prv/routes.rs:1268`） | PARTIAL | 无真实 iframe 违规加载的端到端拒绝测试 |

---

## 3. 测试颗粒度与伪覆盖清单

### 3.1 浅层 Smoke（点名）

| 文件:行 | 用例 | 问题 | 证据 |
|---|---|---|---|
| `cloud/admin-portal/src/pages/pages.smoke.test.tsx:178` | OverviewPage 渲染 KPI | 仅断言标题存在，无数据→DOM 映射断言 | `findByText('24h 调用')` + heading |
| 同上:185 / 192 / 207 / 214 / 221 / 228 / 235 | Users/Plans/Models/Traces/Usage/Telemetry/Rbac 页 | **7 条渲染型 smoke**：只验证空态文案存在，无交互/写操作/错误态 | 如 `findByText('没有匹配的用户')` |
| 同上:199 | PlansPage 对 auditor 禁用写按钮 | 唯一含权限断言的 smoke（`toBeDisabled`），但未验证点击被拦截 | — |
| `src/components/ed/EditorControls.test.tsx`（117 处 `toBeTruthy()`） | 工具栏/面板存在性断言 | 大量 `expect(screen.getByRole(...)).toBeTruthy()` 只证元素存在，不证行为后果（示例 :204/:208/:209/:220/:228） | 统计：该文件 117 处存在性断言 / 95 用例 |
| `src/components/ag/AgentUI.test.tsx`（117 处 `toBeTruthy()`） | 回执/文本存在性 | 存在性断言占比高；回执数值/状态一致性仅部分断言 | 文件级计数 |
| `src/components/de/DiffReview.test.tsx`（84 处） | 卡片文本存在性 | 批量应用/回退的**落盘/状态终态**仅部分覆盖 | 文件级计数 |

> 说明：存在性断言本身不必然无效，但当其占单文件断言 ≥50% 且无后续行为断言时，判为浅层；上述文件均已抽样确认至少 1 条用例仅存在性断言即结束。

### 3.2 过度 Mock / 失真

| 文件:行 | 问题 | 说明 |
|---|---|---|
| `src/services/deRuntime.test.ts`（27 处 `vi.mock`，33 处 `toHaveBeenCalled`） | 核心命令 mock 后仅验证信封 | 例：`:194` persistImageDiffSnapshots 只断言 `invoke("dispatch", …)` 参数，未断言快照真实落库；`:217` 同类。部分用例（`:231/:290/:390`）已补 store 状态断言，属**混合型**，需按用例分级 |
| `src/services/agRuntime.test.ts`（`vi.mock("@tauri-apps/api/core")`） | 106 用例依赖 mock invoke | 命令参数与前端投影断言充分，但**真实 Rust 路由不被执行**；与 `ipc/system_tests.rs` 的真实链路存在双轨风险 |
| `src/components/ed/EditorCore.test.tsx` 高负载超时 | 巨型测试文件（2,000+ 行）内联大量动态 import | 单用例 20 s 级，5 s 超时下易抖动 |

### 3.3 负向/边界比例（按模块）

| 模块 | 负向占比 | 判定（阈值 25%） |
|---|---:|---|
| WEB | 9.1% | ❌ |
| DOC | 16.7% | ❌ |
| KB | 17.4% | ❌ |
| ED | 21.4% | ❌ |
| PRV | 22.4% | ❌ |
| ACCT | 25.0% | ⚠️ 边界 |
| SYS | 26.7% | ✅ |
| DE | 27.7% | ✅ |
| AG | 27.9% | ✅ |
| REF | 28.4% | ✅ |
| AST | 28.8% | ✅ |
| WS | 32.1% | ✅ |
| ENT | 45.1% | ✅ |
| CBT | 50.0% | ✅ |
| TPL | 75.0% | ✅ |

### 3.4 副作用与持久化漏检

- **做得好的**：`src-tauri/src/ipc/system_tests.rs` 对保存/落盘有真实文件与 DB 断言（`:295` 冲突后磁盘不变、`:354/:480/:583` 落盘内容、`:492` `pending_diffs` 状态、`:543` timeline 计数）；`workspace/diff_apply.rs:660/703/755` 持久化幂等/不可信路径/状态读取。
- **漏检点**：`deRuntime.test.ts:194` 等仅命令信封；`agents` 前端测试对 `ag.*` 命令只断言 invoke 参数，不验证后端落盘；`Admin pages.smoke` 无写操作故无落盘断言。

### 3.6 测试文件预算与整合债务（`test:inventory` 标注）

| 模块 | 当前/基线 → 整合目标 | 含义 |
|---|---|---|
| SYS | **7/7 → 3** | 前端测试文件数超整合目标 4 个 |
| WS | **3/3 → 2** | 超 1 个 |
| PRV | **4/4 → 3** | 超 1 个 |
| AG | 3/4 → 4 | 在基线内（frontend 3，基线 4） |
| ED / DE / DOC / CORE / WEB | 均满足基线 | — |

> 来源：`npm run test:inventory` 的 `frontend baseline → target` 列；该债务不阻断运行，但说明部分模块测试文件碎片化。

### 3.5 脆弱/跳过用例清单

| 项 | 数量 | 明细 |
|---|---:|---|
| `skip` | 1 | `scripts/release_macos.test.mjs:430`（非 macOS 条件跳过；当前 macOS 不触发） |
| `todo` | 0 | — |
| `only` | 0 | — |
| 固定长睡眠 | 0 | 仅 5 处短 `setTimeout`（0/30/60/80 ms，`EditorCore.test.tsx:2036`、`WorkspaceUI.test.tsx:941`、`systemRuntime.test.ts:775` 等） |
| 负载敏感超时 | 2 | `EditorControls.test.tsx:1994`、`OutlinePanel.test.ts:18`（§1.2） |
| 冷启动敏感 | 2 | `turn_runtime::fixed_runtime_budget_denial…`、`verification::development_scenarios…`（§1.2） |
| 静默守卫跳过 | 1 | `pptx_routes.rs:2336` 损坏 PPTX 样本（文件已删，`if exists` 直接跳过） |

---

## 4. 普通与极端场景覆盖对照表

### 4.1 普通高频工作流

| # | 场景 | 现状 | 证据 | 缺口 |
|---|---|---|---|---|
| W1 | 冷启动 → 打开/切换工作区 → 打开 DOCX/XLSX/PPTX/MD/代码 → 编辑 → 保存 → 关闭确认 → 重启恢复 | **PARTIAL** | `workspaceService.switch.test.ts`、`workspaceRuntime.test.ts`、`ShellComponents.test.tsx:135-227`（关闭编排）、`EditorCore.test.tsx:928`（缩放/滚动恢复）、`ipc/system_tests.rs:305/363`（快照恢复） | 无“应用重启后完整恢复（工作区+标签+脏态）”单测；XLSX/PPTX 打开→保存闭环未串联 |
| W2 | 选区/多文件引用 → Agent 对话 → 工具调用 → Diff 审阅 → 采纳/回退 → 文档与历史一致 | **PARTIAL** | `agRuntime.test.ts`（106 例 mock）、`DiffReview.test.tsx`（45 例）、`system_tests.rs:446/511`（接受草稿/新建保存）、`core_chain.rs`（DE→WS 落盘） | 真实 IPC + 真实模型/工具循环的闭环仅覆盖部分；历史一致性断言薄弱 |
| W3 | 设置页登录/切换账号/配置模型/BYOK → 记忆保存/一键改层/撤销 → 浮窗脱离与吸回 | **PARTIAL** | `SettingsModal.test.tsx:157-292`（账户/订阅）、`MemoryPanel.test.tsx`、`AgentUI.test.tsx` | **浮窗脱离/吸回无前端测试**；记忆“一键改层/撤销”无端到端 |

### 4.2 极端与对抗场景

| # | 场景 | 现状 | 已有测试证据 | 缺口 |
|---|---|---|---|---|
| E1 | 中断与恢复（杀进程/重启/压缩/Fork） | **PARTIAL** | `ag/compaction.rs`（计划/摘要/RuntimeControl 保留）、`history.rs:1459`（Fork 血缘）、`session_checkpoints` 迁移 v31；DE `sweep_abnormal_exit`（`de/lifecycle.rs:455/526`） | 无“进程强杀→重启→不重复副作用”的真进程级 E2E；压缩+Fork 组合态无测 |
| E2 | 超大规模文档（百页 DOCX/大 XLSX/几十页 PPTX/100+ 轮对话） | **PARTIAL** | XLSX `large_sheet_tile_reads_stay_consistent…`（10k 行 tile）；Eval-32 E03（28,000 字）/E17（200 行）为**评测脚本**非单测 | DOCX 百页连续分页无单测；PPTX 几十页无单测；100+ 轮压缩无单测（仅 Eval 手工） |
| E3 | 损坏/恶意/畸形输入 | **PARTIAL** | DOCX 加密 OLE2 拒绝（`w1a_ole2_encrypted_docx_rejected…`）；XLSX 故障注入（损坏 ZIP/OLE2/签名/保护表/共享公式，`native_xlsx/tests.rs:339`）；PRV 超大/损坏（`PrvToolbar.test.tsx:578/839`） | **PPTX 损坏样本测试静默跳过**；超深嵌套 XML/HTML、ReDoS、超长文件名、Unicode/RTL/竖排极端组合无专项 |
| E4 | 并发与多窗口竞态 | **GAP** | `workspace/operation.rs:3676`（claim-once 注释）；`system_tests.rs:295`（保存冲突） | **无 main↔agent-float 并发测试**；无“编辑中外部改盘”编辑器级测试；无快速连点保存/切标签压力测试 |
| E5 | 中文 IME 与高频编辑 | **PARTIAL** | `editorComposeGuard.test.ts` 4 例（组合态延迟/销毁/Enter 拦截）；PaginationSuite 提及 IME | 无 IME + AI 浮层/自动保存/协作更新组合；高频 Undo/Redo + Diff 叠加无测 |
| E6 | 网络与云端故障 | **PARTIAL** | 网关 401/402/429/SSE（`ent_gate.test.mjs`）、`agRuntime.test.ts` 流式中断/超时/500 | **1 条网关 admin 探针用例红**；Token 流式生成中途过期无专项；弱网/断网 UI 降级无 E2E |
| E7 | 系统资源与权限异常 | **PARTIAL** | XLSX 只读原件会话（`xlsx_session/tests.rs:2423/2894`）；`workspace/routes.rs:1156` 只读原生 Office 判定 | 磁盘只读/无写权限、文件被占用锁死、工作区目录被外部删除/移动无测试；字体缺失仅 1 用例 |
| E8 | 安全与隐私边界 | **PARTIAL** | CSP 构建断言（`prv/routes.rs:1268`）；`dist/` 抽查无开发态调试钩子；localStorage 抽查无凭据明文（仅 UI 偏好/草稿/权限偏好） | 无生产构建自动扫描（debug hook/端点泄漏）门禁；无 CSP 违规运行时拒绝测试；无 localStorage 敏感字段 lint |

---

## 5. 闭合前必补测试需求清单

> 每条：编号 / 风险 / 归属 / 建议文件 / 断言要点 / 验收命令。P0=闭合阻断，P1=发布前，P2=后续。

### 5.1 P0（阻断闭合）

| ID | 风险描述 | 归属 | 建议新增/强化文件 | 断言要点 | 验收命令 |
|---|---|---|---|---|---|
| **P0-1** | 真实 IPC+SQLite 闭环不足：Agent turn/工具/记忆/压缩/Fork 的跨层链路仅部分覆盖 | SYS+AG+AST | `src-tauri/src/ipc/system_tests.rs`（新增 turn/memory 用例）、`src-tauri/tests/core_chain.rs` | 真实 MockRuntime：打开工作区→Agent turn→工具执行→中断→重启→压缩→Fork→三层记忆落库→删会话级联清 `session_memory_entries`；断言 DB 行数/终态 | `cargo test --manifest-path src-tauri/Cargo.toml --test core_chain` |
| **P0-2** | 多窗口浮窗与离屏渲染：6 条 float 路由 0 测试、前端 0 测试 | SYS+AG | `src-tauri/src/ipc/agent_float.rs`（新增 route 用例）、`src/shell/FloatingAgentApp.test.tsx`（新建）、`src-tauri/src/ipc/offscreen_renderer.rs` | detach/move/focus/close/finish-drag 返回结构与会话绑定；跨窗状态同步（主窗 store 变更→浮窗镜像）；回停后窗口销毁；截屏隐藏指定 windowLabel；离屏失败兜底返回显式错误 | `cargo test --lib ipc::agent_float` + `npx vitest run src/shell/FloatingAgentApp.test.tsx` |
| **P0-3** | 四大引擎往返/损坏抗性：PPTX 损坏测试静默跳过；HTML UDE 无直测 | DOC+ED | `src-tauri/src/doc/pptx_routes.rs`（去掉 `if exists`，内联构造损坏包）、`src/htmlUde/*.test.ts`（新建） | 损坏 ZIP/缺 `[Content_Types].xml`/非法 XML 必须显式拒绝且不 panic；HTML UDE ParseMap/ops/session/vault 往返零静默丢失 | `cargo test --lib doc::pptx` + `npx vitest run src/htmlUde` |
| **P0-4** | 前端引擎盲区：`htmlUde/pptxEngine/xlsxEngine/diffCore/documentLayout/ooxmlShared/offscreen` 无独立测试文件 | ED | 上述目录各建 `*.test.ts` | 每目录 ≥1 个纯函数契约用例 + 1 个错误分支；`ooxmlShared/custgeom` 至少 guides 求值/非法路径；`diffCore` 至少块级回滚/宿主注册 | `npx vitest run src/ooxmlShared src/diffCore src/htmlUde src/pptxEngine src/xlsxEngine src/documentLayout src/offscreen` |
| **P0-5** | 鉴权/计费/配额：网关 admin 探针真实红；admin RBAC 仅 smoke | ENT+ACCT+ADMIN+GW | `cloud/dev-gateway/admin_routes.test.mjs`（修复 :329）、`cloud/admin-portal/src/pages/*.interaction.test.tsx`（新建） | 探针必须携带 env 密钥且响应/审计不回显；admin 写操作（改套餐/封禁/改配额）按 capability 拒绝/放行，并断言后端请求与审计 | `node --test cloud/dev-gateway/admin_*.test.mjs` + `cd cloud/admin-portal && npm test` |
| **P0-6** | DB 迁移完整性：无 v1→v32 全链升级；级联删除无专项 | SYS | `src-tauri/src/db/mod.rs`（新增全链 fixture） | 构造 v1 库→连续 `migrate()` 至 v32 幂等；中断迁移回滚不留半成品；删 session 级联清 `session_memory_entries`/checkpoints | `cargo test --lib db::` |
| **P0-7** | 生产构建/发布冒烟：无自动“调试钩子/CSP 违规”扫描 | SYS+ED | `scripts/audit_release_artifacts.mjs`（新建）+ CI | `dist/` 无 devtools/调试全局/本地端点；CSP 策略存在且无 `unsafe-eval`；`site:build` 产物可加载 | `npm run build && node scripts/audit_release_artifacts.mjs` |
| **P0-8** | **实测红**：`admin_routes.test.mjs:329` 失败进入 CI | GW | 同上（P0-5） | 断言 `captured.auth === 'Bearer sk-gateway-env-secret-123'` 且响应/审计无明文 | `node --test cloud/dev-gateway/admin_routes.test.mjs` |
| **P0-9** | 抖动门禁：全量 Vitest 2 条超时（5 s 限制 vs 20 s 用例）；冷启动 2 条 Rust 负载敏感 | ED+SYS | `src/components/ed/EditorControls.test.tsx`、`src/components/ed/OutlinePanel.test.ts`（**只调单文件 testTimeout，不放宽断言**）；Rust 两条加串行/放宽环境等待 | 连续 2 次全量运行 0 失败；超时用例单独文件跑 ≤3 s | `npm test`（连续 2 次） |
| **P0-10** | 记忆安全：`AST_SESSION_ID_UNAVAILABLE` 无断言；三层记忆跨会话零泄漏无专项 | AST+AG | `src-tauri/src/ag/action_providers/mod.rs`（新增错误码用例）、`src-tauri/src/ast/*`（新增 tier 隔离用例） | 缺 session_id 时返回 `AST_SESSION_ID_UNAVAILABLE` 且不落库；session/workspace/user 三层隔离读取；跨会话不泄漏 | `cargo test --lib ast:: ag::action_providers` |
| **P0-11** | SM 广播覆盖 4/17；无乱序/重连/多窗口一致 | SYS+AG | `src-tauri/tests/sm_broadcast.rs`、`src/services/binderEvents.test.ts` | 全部 17 SM 至少 1 次 roundtrip；重复订阅去重；断连重连后事件不乱序；main+float 双窗收到同一事件 | `cargo test --test sm_broadcast` + `npx vitest run src/services/binderEvents.test.ts` |
| **P0-12** | UI 外壳窗口盲区：AppTitleBar/Splitter/PaneHideButton 0 测试 | ED+SYS | `src/components/shell/ShellComponents.test.tsx`（扩展） | 标题栏窗口控制/拖拽区；Splitter 拖拽与宽度持久化；PaneHideButton 隐藏/恢复与布局 store 同步 | `npx vitest run src/components/shell` |

### 5.2 P1（发布前补齐）

| ID | 需求 | 归属 | 文件 | 验收 |
|---|---|---|---|---|
| P1-1 | 关键人工验收路径脚本化（DOCX 全要素样本预览+编辑保存、Agent Eval-32 T1 基线、IME+多标签） | QA+ED+AG | `evals/binder-eval-32/run_eval.mjs` 接 CI；`scripts/e2e/*.mjs`（新建） | `npm run test:e2e`（新建）通过 |
| P1-2 | 负向测试比例：DOC 16.7%/ED 21.4%/PRV 22.4%/KB 17.4%/WEB 9.1% 提至 ≥25% | DOC/ED/PRV/KB/WEB | 各模块测试文件 | 各模块负向占比 ≥25% |
| P1-3 | HTML UDE 专项：`inspectorRuntime`/`officePresets`/`codePane` | ED | `src/htmlUde/*.test.ts` | 每模块 ≥1 用例 |
| P1-4 | 大规模文档：DOCX 百页分页/PPTX 几十页/100+ 轮压缩 | ED+AG | `src-tauri/src/doc/native_docx/tests.rs`、`ag/compaction.rs` | 大样本用例且 <10 s |
| P1-5 | 并发竞态：main↔float 同会话、快速连点保存/切标签、外部改盘 | SYS+WS+ED | `src-tauri/src/ipc/system_tests.rs`、`src/components/ed/EditorCore.test.tsx` | 每类 ≥1 用例 |
| P1-6 | 资源异常：磁盘只读/文件锁/工作区目录被删/字体缺失 | WS+ED | `src-tauri/src/workspace/*`、`src/components/ed/*` | 显式错误码且不 panic |
| P1-7 | CSP 运行时违规拒绝（iframe/外链/脚本） | SYS+PRV | `src-tauri/src/prv/routes.rs` | 违规加载被拒 |
| P1-8 | 管理后台从 smoke 升级为交互（写操作/错误态/权限拦截） | ADMIN | `cloud/admin-portal/src/pages/*.interaction.test.tsx` | 每页 ≥1 写操作用例 |
| P1-9 | BYOK 端到端零残留（上传失败/成功/探活） | ENT | `src-tauri/src/ent/byok.rs` + 网关 | 本地无残留断言 |

### 5.3 P2（后续）

| ID | 需求 | 归属 |
|---|---|---|
| P2-1 | telemetry 对抗（断网/脱敏/白名单） | ENT |
| P2-2 | Eval-32 T1 接入 CI 回归门禁 | AG+QA |
| P2-3 | 地图动作恶意 spec/资源超限 | AG+MAP |
| P2-4 | 变异测试/覆盖率门禁（增量行覆盖） | QA |

---

## 6. 闭合判定结论

### 6.1 结论：**BLOCKED**

当前**不具备闭合条件**。三条硬性理由：

1. **存在真实红点**：`cloud/dev-gateway/admin_routes.test.mjs:329` 确定性失败（Provider 探针丢 env 密钥头），且该套件在 CI 中执行。
2. **门禁抖动**：`npm test` 全量 2 条超时失败（隔离复跑通过），说明 5 s 超时与 20 s 级用例不匹配；冷启动 Rust 亦出现 2 条负载敏感失败。**“有时绿”不构成闭合证据。**
3. **多维覆盖缺口未闭合**：浮窗 6 路由 0 测试、SM 广播 4/17、PPTX 损坏测试静默跳过、`ooxmlShared` 0 测试、DB 无 v1→v32 全链、admin 仅 smoke、负向率 5 个模块 <25%。

### 6.2 阻断解除的硬性阈值

| # | 阈值 | 验收方式 |
|---|---|---|
| T1 | 全部必需套件连续 **2 次全量运行 0 失败**（Vitest/Rust lib+Rust 集成/governance/gateway vitest+node/admin/site/release） | 记录退出码与日志 |
| T2 | 0 个 `skip/todo/only`（非平台条件跳过除外）；0 个“存在性断言即结束”的新增用例 | 脚本扫描 |
| T3 | P0-1..P0-12 每项 ≥1 条**行为级**自动化用例（断言最终状态/落盘/DB/事件，而非仅 `toHaveBeenCalled`） | 逐项验收命令 |
| T4 | 每个引擎目录 ≥1 个独立测试文件；每个窗口组件 ≥1 条交互用例 | 目录/文件检查 |
| T5 | 负向/边界用例占比：DOC/ED/PRV/KB/WEB ≥25%（或登记豁免理由） | 静态统计 |
| T6 | 损坏/畸形样本测试不得以 `if exists` 静默跳过 | 代码审查 |
| T7 | CI required checks 覆盖 T1 全部套件 | `.github/workflows/ci.yml` 审查 |

### 6.4 交付物与工作树门禁的冲突（重要发现）

本报告落盘后，`npm run governance:audit` 由 **EXIT 0 变为 EXIT 1**，且**唯一失败项**是：

```json
{"name":"worktree diff ownership","status":"failed","changed_files":1,
 "active_scope":"AG-MEM-TIER3-2B",
 "unowned":[".governance/audits/AUD-TEST-CLOSURE-01.md"],"forbidden":[]}
```

- **不是代码/测试缺陷**：工作树唯一改动就是本审计报告文件；审计基线（§1）在落盘前测得，EXIT 0 / 0 findings。
- **根因**：GOV-MULTI-SCOPE-01 的 `worktree diff ownership` 门禁要求所有未提交改动被活跃/并行 Scope 的 `allowed_files` 覆盖，而**没有任何 Scope 登记 `.governance/audits/**`**；审计产物无豁免通道。
- **审计侧处置**：严格遵守“禁止修改治理配置”红线，**未**创建 Scope、未改 `active_scope.json`、未改门禁脚本；仅如实登记。
- **建议的人类处置（三选一）**：
  1. 在治理配置中为 `.governance/audits/**` 增加全局允许（推荐，审计产物应豁免）；
  2. 为审计报告登记专用 Scope（`allowed_files: [".governance/audits/AUD-TEST-CLOSURE-01.md"]`）；
  3. 将本报告提交入库，使工作树恢复干净（门禁随之转绿）。
- **修复后验收**：`npm run governance:audit` 回到 EXIT 0 / 0 findings。

### 6.3 建议的闭合顺序

```
P0-8（修红）→ P0-9（去抖）→ P0-11/P0-12（协议+UI 盲区）→ P0-2/P0-3/P0-4（窗口+引擎）
→ P0-1/P0-6/P0-10（跨层+DB+记忆）→ P0-5/P0-7（商业+发布冒烟）→ T1/T7 → READY
```

---

## 附录 A：证据命令清单

```bash
npm test                                        # 1,393/2，93.03 s
cargo test --manifest-path src-tauri/Cargo.toml --lib           # 1,123/0（warm，36.70 s）
cargo test --manifest-path src-tauri/Cargo.toml --test core_chain   # 6/0
cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast # 7/0
npm run test:governance                         # 51/51
npm run governance:audit                        # EXIT 0，0 findings，2,341 blocks
npm run test:eval-scorers                       # PASS
npm run test:gateway                            # 68/68
node --test cloud/dev-gateway/admin_*.test.mjs cloud/dev-gateway/web_research.test.mjs  # 38/1（admin_routes:329）
cd cloud/admin-portal && npm test               # 40/40
npm run site:test && npm run site:build         # 44/44；build OK
node --test scripts/release_macos.test.mjs      # 25/25
npx tsc --noEmit && npm run build               # 0 error；build OK（25.41 s）
cargo check --manifest-path src-tauri/Cargo.toml # 0 warning / 0 error
npm run test:inventory                          # 236 资产 / 2,347 用例
```

## 附录 B：审计边界与环境事件披露

- **只读边界**：除本报告 `.governance/audits/AUD-TEST-CLOSURE-01.md` 外，未修改任何业务代码、测试代码或治理配置。
- **环境事件**：审计中并行执行 `cargo test` 导致 `src-tauri/target/debug/incremental` 增量缓存损坏（`dep-graph.part.bin: No such file or directory`）。为恢复可执行基线，清理了该**构建缓存目录**（非源码/配置），随后以 `CARGO_INCREMENTAL=0` 重跑得到 1,123/0 的干净基线。该操作不影响仓库内容，但按“只读审计”口径在此披露。
- **交付物门禁冲突**：本报告文件触发 `worktree diff ownership` 失败（详见 §6.4），属治理工具对审计产物的豁免缺口，非代码缺陷。
- **未验证项**：真实 GUI 窗口级浮窗拖拽/吸回（需真机）；真实模型网关 Eval-32 T1 重跑（需 API Key）；真进程强杀恢复（需外部进程控制）；CSP 运行时违规（需真实 WebView 加载恶意页）。

## 附录 C：审计工单（可直接分发）

| 工单 | 工作组 | 内容 | 文件 | 验收 |
|---|---|---|---|---|
| AUD-01 | GW | 修 admin provider 探针 red | `cloud/dev-gateway/admin_routes.test.mjs:329` | node --test 通过 |
| AUD-02 | ED | 去抖 2 条超时（只调 testTimeout） | `EditorControls.test.tsx:1994`、`OutlinePanel.test.ts:18` | 连续 2 次 npm test 0 失败 |
| AUD-03 | SYS+AG | 浮窗路由 + 前端测试 | `agent_float.rs`、`FloatingAgentApp.test.tsx` | 6 路由用例 |
| AUD-04 | DOC | 去掉损坏 PPTX 静默守卫 | `pptx_routes.rs:2336` | 损坏包显式拒绝 |
| AUD-05 | ED | 7 个引擎目录补独立测试 | `src/{htmlUde,pptxEngine,xlsxEngine,diffCore,documentLayout,ooxmlShared,offscreen}` | 每目录 ≥1 文件 |
| AUD-06 | SYS | SM 广播 17/17 + 多窗口 | `sm_broadcast.rs`、`binderEvents.test.ts` | 全 SM roundtrip |
| AUD-07 | AST+AG | 记忆三层隔离 + `AST_SESSION_ID_UNAVAILABLE` | `ast/*`、`action_providers/mod.rs` | 错误码 + 隔离断言 |
| AUD-08 | SYS | DB v1→v32 全链 + 级联 | `db/mod.rs` | 全链幂等 |
| AUD-09 | ADMIN | smoke → 交互（写操作/RBAC） | `cloud/admin-portal/src/pages/*.test.tsx` | 每页 ≥1 写操作 |
| AUD-10 | ED+SYS | 外壳窗口 3 个 GAP | `ShellComponents.test.tsx` | 3 组件交互 |
| AUD-11 | QA | CI required + 发布冒烟扫描 | `.github/workflows/ci.yml`、`scripts/audit_release_artifacts.mjs` | CI 全绿强制 |

---

**审计结论**：Binder 的测试体系在“链路与治理”维度已达到相当深度（真实 IPC+DB、DE 生命周期、DOCX 往返、网关故障矩阵、治理 51 用例），但在**窗口层、浮窗/离屏、部分前端引擎、SM 广播覆盖面、DB 全链迁移、管理后台交互**六个方向存在结构性盲区，同时存在 1 条真实红点与 2 类门禁抖动。**当前状态为 BLOCKED，解除条件见 §6.2。**
