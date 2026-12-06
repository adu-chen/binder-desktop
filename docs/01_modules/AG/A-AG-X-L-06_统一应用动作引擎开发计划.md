---
文档编号：AG-X-L-06
文档状态：A
负责模块：AG
文档职责：Binder 统一应用动作引擎（AGENT-ACTION-ENGINE-V2）L3 实施开发计划，承接 G1/G2 规则与状态机拆解工作包与验收标准
上游约束：A-CORE-C-P-01_APC.md、A-CORE-C-D-01_产品概述.md、A-AG-M-D-01_代理功能需求描述.md、A-SYS-M-D-01_系统底座功能需求描述.md、A-SYS-I-P-01_数据结构定义.md、A-SYS-I-P-02_IPC协议.md、A-SYS-C-T-02_前端交互架构与流程总图.md、A-AG-I-P-01_代理接口协议.md、A-AG-M-T-01_代理技术设计.md、A-AG-M-S-01_代理状态机设计.md、A-AG-M-T-02_提示词架构设计.md
直接承接：src-tauri/src/action_engine/、src-tauri/src/ag/、src-tauri/src/lib.rs、src/services/uiCommandRegistry.ts、src/services/uiAgentBridge.ts、.governance/
使用边界：L3 开发计划只定义实施顺序、文件范围、依赖与验证，不替代 L2 技术设计作为规则来源
变更要求：计划条目变更须与 L2 规则、链路、状态机与测试治理注册表保持一致
---

# Binder 统一应用动作引擎（Action-First Engine V2）开发计划

## §1 承接追溯矩阵

- **需求（L1）**：`REQ-CORE-016`、`REQ-CORE-022`、`REQ-AG-021`、`REQ-SYS-014`
- **术语（TERM）**：`TERM-SYS-005 (AppActionSpec)`、`TERM-SYS-006 (ActionRegistry)`、`TERM-AG-028 (SideEffectTier)`、`TERM-AG-029 (ActionPolicyEngine)`、`TERM-AG-030 (DeferredActionDiscovery)`
- **链路（CHAIN）**：`SYS-ACTION-BUS`（P1）、`AG-ACTION-ENGINE`（P0）
- **规则（RULE）**：`BR-SYS-DATA-010`、`BR-SYS-VERIFY-003`、`BR-AG-DATA-018`、`BR-AG-VERIFY-003`、`BR-AG-STATE-007`
- **约束（CONSTRAINT）**：`X-SHARED-002`（已修订）、`X-FORBID-012`（前端特化收敛）、`X-FORBID-013`（编译期句柄隔离）
- **状态机（STATE_MACHINE）**：复用并扩展 `SM-AG-02`（不新建顶层状态机）

## §2 工作包清单（WP-AE-01 ~ WP-AE-14）

| WP | 阶段 | 承接规则/链路 | 预计文件范围 | 验收与验证要点 |
|---|---|---|---|---|
| `WP-AE-01` | Phase 0 | 立项与分支基线 | 分支 `feat/ag-action-engine-v2` | 人类批准 3 项关键决策（APC/X-SHARED-002/X-FORBID-013、L1 核心清单、并行解耦） |
| `WP-AE-02` | Phase 1 (G1) | `REQ-CORE-016/022`、`REQ-AG-021`、`REQ-SYS-014` | `A-CORE-C-P-01`、`A-CORE-C-D-01`、`A-AG-M-D-01`、`A-SYS-M-D-01` | G1 需求与流程 A6/F5 闭合 |
| `WP-AE-03` | Phase 2 (G2) | `SYS-ACTION-BUS`、`BR-SYS-DATA-010`、`BR-SYS-VERIFY-003`、`X-FORBID-013` | `A-SYS-I-P-01`、`A-SYS-I-P-02`、`A-SYS-C-T-02`、`A-SYS-M-S-01` | SYS 契约、术语与约束无冲突 |
| `WP-AE-04` | Phase 2 (G2) | `AG-ACTION-ENGINE`、`BR-AG-DATA-018`、`BR-AG-VERIFY-003`、`BR-AG-STATE-007` | `A-AG-I-P-01`、`A-AG-M-T-01`、`A-AG-M-S-01`、`A-AG-M-T-02` | `SM-AG-02` 策略分支与提示词策略闭合 |
| `WP-AE-05` | Phase 2 (G3) | ADUS 与总路线图同步 | `A-CORE-C-R-01`、`A-CORE-X-L-01`、本文 | `governance:generate` 与 `REQ/REQ_MAP/TERM` 验净 |
| `WP-AE-06` | Phase 3 (G4) | `BR-SYS-DATA-010`、`BR-AG-VERIFY-003`、`X-FORBID-013` | `src-tauri/src/action_engine/{mod,spec,handles,registry}.rs`、`src-tauri/src/ag/policy_engine.rs`、`src-tauri/src/lib.rs` | 编译期四级句柄隔离 + 3 条硬门禁与 `S0–S3` 裁决矩阵单测 |
| `WP-AE-07` | Phase 3 (G4) | `BR-AG-DATA-018`、`SYS-ACTION-BUS` | `src-tauri/src/action_engine/router.rs`、`src-tauri/src/ag/action_meta_tools.rs`、`src-tauri/src/ag/tool_platform.rs` | 本地确定性分词检索、Schema 字段级校验与双路路由单测 |
| `WP-AE-08` | Phase 3 (G4) | `BR-SYS-VERIFY-003` | `src-tauri/src/lib.rs`、`src/services/uiCommandRegistry.ts`、`src/services/uiAgentBridge.ts`、`src/shell/Workbench.tsx` | `sys_sync_ui_action_availability` 握手同步、未挂载快速失败 |
| `WP-AE-09` | Phase 3 (G4) | `BR-AG-STATE-007`、`SM-AG-02` | `src-tauri/src/ag/{tool_registry,turn_loop_batch,turn_tool_loop,prompts,prompt_packs}.rs` | `discover_actions`/`invoke_action` 接入回合调度、4 项提示词守卫全绿 |
| `WP-AE-10` | Phase 4 (G4) | `AG-ACTION-ENGINE`、`SYS-ACTION-BUS` | `src-tauri/src/ag/action_providers/`、`src/services/uiCommandRegistry.ts` | 迁入前端 17 条视图命令 + 后端只读/无损派生能力（`doc.create_draft`、`prv.export`、`doc.check_quality`、`compare_docs`、`kb`/`tpl`、`compute_*`、`spreadsheet_*`、`ws.list_operations`） |
| `WP-AE-11` | Phase 4 (G4) | `BR-AG-DATA-018` | `src-tauri/src/ag/{tool_registry,tool_platform,turn_loop_batch}.rs` | L1 常驻工具收敛至 ~14–16 个核心原语（Token 预算下降 ≥ 40%），旧工具名别名兼容回放 |
| `WP-AE-12` | Phase 4 (G4) | PCG 与测试治理注册表 | `.governance/{product-capability-registry,test-governance}.json`、`scripts/audit_product_capability.mjs` | 补齐 `agent_exposure`/`action_ids` 与 `src-tauri/src/action_engine/**` 模块归属，`product:audit`/`test:governance` 全绿 |
| `WP-AE-13` | Phase 5 (G5) | 全规则红队与集成测试 | `src-tauri/tests/sm_broadcast.rs`、`src/services/systemRuntime.test.ts` | 6 项红队安全场景 + MockRuntime 端到端往返 + `npm run test:full` |
| `WP-AE-14` | Phase 5 (G5) | NFR 与系统验收 | 性能基准单测 + G5 验收记录 | `discover_actions` P99 < 5ms、L1 Token 降幅 ≥ 40%、桌面端 G5 实机清单就绪 |

## §3 并行任务零耦合约定

时间轴恢复等并行修复线继续在各自模块（如 `src-tauri/src/workspace/`）独立开发，不阻塞本计划；本引擎 Phase 3 落地后，任意业务模块只需实现 `ActionProvider` 注册 `AppActionSpec` 与对应句柄处理器即可零改动接入 Agent。

## §4 实机验证发现与待解决项（unresolved_items）

| 编号 | 来源 | 问题描述 | 当前状态 | 建议后续动作 |
|---|---|---|---|---|
| `AE-FOLLOWUP-01` | G5 真机验收（2026-11-28） | **Agent 回复面向用户偏晦涩难懂**：① 工具报错中携带内部治理/策略术语（如 `S0–S3`、`前置裁决`、`DecisionRequest`）被模型原样复述给用户；② `l0_system.md` / `prompts.rs` 偏协议约束口吻，缺少面向用户的“日常自然中文、禁止复述内部治理黑话”准则；③ 工具调用前过渡句偶发英文（如 `"I'll start by checking..."`）及机翻腔（如“轨道修订”）。 | 已实现（自动化通过，待真机验证） | 已更新 `l0_system.md` 输出风格与 `policy_engine.rs` 报错文案。 |
| `AE-FOLLOWUP-02` | 产品具身规划（2026-12-02） | **聊天流内极简 BYOK 具身配置与真实连通性探活**：① 不做易误伤的前端发送拦截，若用户误将明文 Key 发进聊天框，Agent 明确声明“出于安全保护已无视且不会使用/代填，建议重置”，并递出信息流内安全卡片；② 卡片极简设计：必填项仅 1 个 `API Key`（原生 password 框直通 `byok_upload` 后清零，LLM 永不接触明文，守住 `X-FORBID-001`/`X-FORBID-013`），未选服务商/模型时按默认预设配置并明确告知（可折叠展开修改）；③ **必须闭环真实连通性验证**：提交后须经网关/后端真实探活（如轻量鉴权或 `max_tokens=1` 探测，返回脱敏连通/延迟/错误码），**仅探活通过才打绿勾并切换模型**，失败则保留错误提示（如密钥无效、服务商不匹配、余额不足）绝不假打绿勾；同时为 Agent 开放只读 `S0` 脱敏探活动作（零密钥入参），支持随时自检诊断。 | 已实现（自动化通过，待真机验证） | 已落地 `POST /byok/test`、`byok_test_connection`、`InteractiveCard` 协议、`ByokSetupCard.tsx` 与 `system.byok_setup_card` / `system.byok_test_connection` 及 `kb.ingest` / `tpl.create` / `prv.open_external` / `prv.list_open_apps`。 |
| `AE-FOLLOWUP-03` | 架构演进待办（2026-12-03） | **内置自托管无感渲染器（Self-Hosted Hidden WebView Renderer）实现无窗口自渲染与自审计**：利用 Tauri 原生隐藏 WebView 窗口（`offscreen-renderer`）+ 复用 Binder 自身前端只读渲染路由（`OffscreenRendererApp`），无需引入 LibreOffice/Chromium 外部重依赖，实现无窗口/未打开/非当前文档的 L2 布局体检与 L3 视觉截图（首切片支持 DOCX/BDocx、Markdown、HTML 与常见纯文本，主窗口零闪烁、零切标签、零抢焦）。关键约束：① 懒启动 + 180s 空闲自动回收 + 主窗口销毁联动退出；② 强制只读隔离（最小权限 capability、剥离脚本、绝不调用写命令）；③ 优先经 `export_headless_render_snapshot` 同步主窗口未保存内存 `LogicalState`，缺失时回落只读磁盘；④ 离屏 L3 截图经 `ag:visual_capture_preview` 同步主窗口聊天流点击放大预览。 | 第一阶段已实现（提交 `ebcb0df5`；DOCX/MD/HTML 自动化验证，待真机验证） | 已落地 `OffscreenRendererHub`、`offscreen-renderer.json`、`OffscreenRendererApp.tsx` 与双路路由；后续第二阶段可按需扩展 PPTX/XLSX 离屏渲染。 |

## §5 内置地图引擎工作包（MAP-ENGINE-01，承接 REQ-AG-025）

- 规则承接：`REQ-AG-025` → `AG-ACTION-ENGINE`、`BR-AG-VERIFY-003`；设计见 `A-AG-M-T-01 §14`。地图专属 `BR-AG-DATA-021` 在 `WP-MAP-01` 落地时随代码登记 `@GOV`。
- 合规前提（2026-12-03 调研）：标准地图经色块/标注编辑后原审图号失效、公开使用须送审；无可自服务的生成式中国地图合规路径，故 M4 暂不立项，只保留适配槽位与 fail-closed。

| WP | 阶段 | 文件范围 | 验收与验证要点 |
|---|---|---|---|
| `WP-MAP-01` | M1 渲染内核 | `src-tauri/src/map/**`、`src-tauri/Cargo.toml`、`src-tauri/resources/geo/**`（Natural Earth 110m/50m/10m） | 离线渲染 SVG + PNG@2x；世界/区域视口、分级设色+图例、气泡、路线、比例尺/指北针、标签避让；`resvg` MPL-2.0 登记；单测覆盖投影、spec 校验、色阶与资产冲突 |
| `WP-MAP-02` | M1 DOCX 落点 | `src/docxUde/**`、DOCX 动作 Schema/提示词、`src-tauri/src/ag/action_providers/**` | 模型经 `visual.render_map` 生成资产并插入 DOCX；旧 `geoMap` 规格不回归；重开文档保留元数据；渲染期零网络、资产仅在工作区 |
| `WP-MAP-03` | M2 跨格式（已实现） | `slide_ops` 复用 `insertPicture.sourceRelPath`、`html_edit` 新增 `embed_image` | 同一资产可插入 PPTX/HTML；HTML 桥接展开为自包含 data URL（≤8MB、仅图片、拒绝远程）；落点仍受 `Diff Edit`/`html_edit` 门禁 |
| `WP-MAP-04` | M3 HTML 交互（已实现） | `visual.render_map({interactive:true})` 自包含片段 + `html_edit.embed_html_asset` | tooltip/缩放平移/图例筛选可用，零网络、零第三方依赖；仅内联 `.binder/assets/` 下 `.html`（≤2MB） |
| `WP-MAP-05` | M4（暂缓） | 中国省级适配器 | 仅在取得授权/审图号后立项；未取得前保持 fail-closed，不内置中国边界数据 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-11-28 | v1.0 | 初版（AGENT-ACTION-ENGINE-V2 G3）：正式落库 `WP-AE-01`～`WP-AE-14` 实施计划与规则追溯矩阵。 |
| 2026-11-28 | v1.1 | 补充 §4 实机验证发现与待解决项（登记 `AE-FOLLOWUP-01`：Agent 回复晦涩与内部术语泄漏待专项优化）。 |
| 2026-12-02 | v1.2 | §4 新增规划项 `AE-FOLLOWUP-02`（聊天流极简 BYOK 安全配置卡 + 网关真实连通性探活闭环与 `S0` 自检动作）。 |
| 2026-12-03 | v1.3 | 按序完成 V2.1 三阶段落地（`AE-FOLLOWUP-01`、`InteractiveCard` + `AE-FOLLOWUP-02`、高价值具身动作与 `followUpActionIds`），更新 §4 状态。 |
| 2026-12-03 | v1.4 | §4 新增架构待办 `AE-FOLLOWUP-03`（内置自托管隐藏 WebView 无感渲染器，零外部依赖实现非当前/未打开文档无感截图）。 |
| 2026-12-03 | v1.5 | 新增 §5 内置地图引擎工作包 `WP-MAP-01`~`WP-MAP-05`（承接 REQ-AG-025；中国专题图因合规不可行暂缓，仅留适配槽位）。 |
| 2026-12-03 | v1.6 | `WP-MAP-03` 跨格式落点落地：PPTX 复用 `insertPicture.sourceRelPath`；HTML 新增 `embed_image` 桥接展开 data URL；`visual.render_map` 返回三格式 `insertHints`。 |
| 2026-12-03 | v1.7 | `WP-MAP-04` HTML 交互地图落地：interactive 片段（tooltip/缩放/图例筛选）与 `embed_html_asset` 落点。 |
| 2026-12-05 | v1.8 | `AE-FOLLOWUP-03` 第一阶段落地：内置无窗口离屏自渲染与自审计引擎（`OffscreenRendererHub` + `OffscreenRendererApp` + 双路路由 + 内存 `LogicalState` 同步 + 聊天流预览同步）。 |
| 2026-12-05 | v1.9 | `AE-FOLLOWUP-03` 状态表补记第一阶段落地提交 `ebcb0df5`，与 v1.8 版本记录对齐（内容无新增）。 |
