---
文档编号：AUDIT-COMPREHENSIVE-2026-12-05
文档状态：R
负责模块：CORE
文档职责：全量只读穿透式技术与治理审计报告
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md
直接承接：人类发布/收敛决策输入；不承接 REQ_MAP，不定义 RULE/CHAIN/TERM/CONSTRAINT
使用边界：时点快照（2026-12-05 08:56–09:40 CST）；工作树处于活跃并发修改状态；结论需按 §1.2 的 HEAD/工作树区分口径解读
变更要求：不覆盖历史结论；后续复审计须新建文件
---

# Binder 全量穿透式技术与治理审计报告

| 项 | 内容 |
|---|---|
| 审计时间 | 2026-12-05 08:56–09:40（CST） |
| 审计方式 | 全量只读：命令实测 + 源码逐点阅读；**未修改任何业务源码/配置/`.governance/`** |
| 当前分支 | `feat/ag-action-engine-v2` |
| HEAD | `e0be3037` feat(pptx): Batch 1-4 全链路修复、投影回显与 AI 创作闭环 |
| 工作树 | **83 项未提交**（15 未跟踪 / 6 删除 / 62 修改），含 `cloud/admin-portal/`、`.github/`、W-05 脚手架、WIP |
| 报告性质 | L4 只读审计报告（R），不进入实现约束链 |

---

## §0 执行摘要与真实健康度快照

### 0.1 一句话结论

项目在交付侧出现**两个月来最实质的进步**——CI 流水线、macOS 签名公证脚手架、管理端（25 个 `.mjs` + 51 个 ts/tsx）、站点门户（M0–M4）都已落地；但**治理门与测试仍然全红**：`governance:audit` 13 条（HEAD 与工作树同为 13）、`cargo test` 8 红、前端 `vitest` 工作树 14 红 / HEAD 17 红，且四大编辑器（DOCX/PPTX/XLSX/HTML）与三条 DOCX 字节生产路径并存，SSOT 收敛尚未完成。

### 0.2 HEAD 基线态 vs 工作树当前态

| 检查 | HEAD 干净 worktree | 工作树（本轮实测） | 结论 |
|---|---|---|---|
| `governance:audit` | **failed 13** | **failed 13** | **红不来自 WIP**，是已提交状态 |
| `npx tsc --noEmit` | 0 错误（EXIT 0） | 0 错误（EXIT 0） | 绿 |
| `npx vitest run` | 1,130 通过 / **17 失败** | 1,147 通过 / **14 失败** | 双红；WIP 正在修 |
| `cargo check` | 未在 HEAD 复核（见 §6 未验证项） | **EXIT 0**（8.16 s，16 warnings） | 工作树可编译 |
| `cargo test` | 未复核 | **EXIT 101**，839 通过 / 8 失败 | 红 |
| `npm run build` | 未复核 | EXIT 0（1 m 3 s） | 绿 |

> 判定铁律执行说明：本轮**没有**把工作树的瞬时半迁移态当成项目结论。所有失败项均标注了是"HEAD 已存在"还是"WIP 引入"。

### 0.3 量化快照

| 维度 | 数量 |
|---|---:|
| 一手生产代码（Rust） | **119,974 行 / 195 文件** |
| 一手生产代码（前端 TS/TSX） | **165,647 行 / 363 文件** |
| CSS | **14,295 行**（单文件） |
| 云端 dev-gateway | 7,142 行 / 25 个 `.mjs` |
| 管理端 admin-portal | 8,162 行 / 51 个 ts/tsx |
| 站点 portal（site/） | 1,684 行 |
| 脚本 | 7,517 行 |
| 测试（Rust 内联 + 集成） | 45,196 + 899 行 |
| 测试（前端） | 38,192 行 / 46 文件 |
| 文档 | **48,472 行 / 175 文件** |
| 注册规则 / 链路 / 状态机 / 术语 | **134 / 31 / 17 / 108** |
| `@GOV` 块 / `covers:` / 未标注块 | **708 / 1,068 / 1,322** |
| Issue Trace | **323** |
| 测试资产 / 用例 | **192 / 1,972** |

### 0.4 健康度评分

| 维度 | 权重 | 得分 | 依据 |
|---|---:|---:|---|
| 架构设计 | 15% | 92 | DiffCore、动作引擎 v2、多格式引擎分层 |
| 代码质量 | 15% | 62 | 可编译，但 12 处死函数、CSS 1.4 万行、3 条 DOCX 生产路径 |
| 测试健康 | 15% | 58 | 1,972 用例 vs 22 红（8 Rust + 14 前端） |
| 治理健康 | 12% | 55 | audit 13 条；覆盖率 34.9%；4 个未登记源 |
| 构建可复现 | 12% | 72 | tsc/build/check 全绿；CI 已存在 |
| 交付工程 | 12% | **68** | **CI + 签名/公证脚手架 + 管理端 + 站点**（最大进步） |
| 功能完成度 | 12% | 88 | 四格式编辑、地图、多模态、门户 |
| 商业就绪度 | 7% | 48 | 管理端/计量/遥测端点已建；订阅仍为常量 |
| **加权** | 100% | **69.1** | **B−（工程与交付改善，质量门仍红）** |

---

## §1 全局阻断问题 Top 10

> 分级：S0 阻断构建或数据安全 / S1 阻断发布或核心闭环 / S2 架构与稳定性隐患 / S3 治理与清理。

| # | 级别 | 问题 | 精确证据 | 最小修复 |
|---|---|---|---|---|
| 1 | **S1** | 治理审计 13 条硬红，HEAD 与工作树一致，阻断合入/发布 | `npm run governance:audit` EXIT 1；13 条：`CHAIN_INTEGRATION_TEST_INVALID`×2、`CODE_BLOCK_TYPE_MISMATCH`、`CODE_BLOCK_ID_MIXED`、`CODE_BLOCK_ID_DUPLICATE`、`TEST_FILE_BUDGET_EXCEEDED`×4、`TEST_SOURCE_OWNER_MISSING`×4 | 逐条见 §5.5；其中 2 条链路声明与 4 个源登记为"补登记/改声明"，3 条标注为"改 `@GOV`" |
| 2 | **S1** | Rust 8 个用例红，工具平台契约与实现漂移 | `cargo test` EXIT 101；`src/ag/tool_platform.rs:784` 断言 28/28，实际注册 **44 个工具**；`src/ag/tool_registry.rs:3420`、`:4333` | 把 28 改为从注册表派生（不硬编码），并同步 3-tier 权限断言 |
| 3 | **S1** | 前端 14 红（HEAD 17 红），其中 **6 个是 EditorControls/EditorCore 真回归** | `TestingLibraryElementError: Found multiple elements with the text of: 字体`（Ribbon 重构后重复标签）；`Unable to find ... role "tab" name "公式工具"`；`Unable to find a label ... 页面水印选项`；`expected 'dirty' to be 'saved'`（×2） | 先修 6 个真回归（§5.2），再处理契约漂移与硬编码 |
| 4 | **S1** | **DOCX 字节存在三条生产路径**，与"单轨化/零 HTML"设计声明冲突 | ①结构化保存 `src-tauri/src/doc/routes.rs:582`；②后台 diff 落盘 `src-tauri/src/de/routes.rs:581`（`html_to_docx_with_page_setup`）；③新建文档 `src-tauri/src/workspace/routes.rs:836-851`（`html_to_docx`）；对照 `docs/01_modules/DOC/A-DOC-M-S-01_文档转换状态机设计.md:48` 声明"零 HTML 解析" | 二选一：把 ②③ 迁到结构化写入，或修改设计声明并登记为显式兼容路径 |
| 5 | **S2** | **Cmd+Q 可被前端卡住而无法退出**（无应用内强制退出兜底） | `src-tauri/src/lib.rs:22-80`：`applicationShouldTerminate` 在有主窗口时恒返回 `NSTerminateCancel`；`src/services/closeService.ts:155-184`：检查/落盘失败时 `setFailed("…请重试或强制退出")` 后 `return`，从不调用退出 | Rust 侧加"广播后 N 秒未收退出回执则允许终止"的看门狗，或前端失败态提供"强制退出"按钮 |
| 6 | **S2** | **8 条 IPC 路由为孤儿**（注册+路由齐全但全仓零调用方） | `src-tauri/src/lib.rs:234-236`（`doc.xlsx_open/read_range/save_patches`）、`:199-209`（`ws.apply_diff`、`ws.discard_diff`、`ws.get_operation_plan`、`ws.list_pending_diffs`、`ws.persist_diff`）；全仓再查仅剩注册与注释 | 删除或标注 `legacy`；注意 `ws.apply_diff` 的实际落盘已由 `de.accept_diff → apply_diff_sm → workspace::diff_apply::apply_diff` 承担（`src-tauri/src/de/routes.rs:733`），路由本身是死壳 |
| 7 | **S2** | `WorkspaceOperationPlan` 的 `WaitingConfirm` **无 TTL**，只能靠基线漂移转 `Expired` | `src-tauri/src/workspace/operation.rs:162` 仅 `(Revalidating, BaselineDrift) => Expired`；无时间触发 | 增加计划过期清扫（与 DE `sweep_expiry` 同级） |
| 8 | **S2** | **订阅门禁仍是常量**：`subscribed = true` | `cloud/dev-gateway/lic.mjs:22-24` | 接真实订阅态（W-06 剩余项）；在此之前不得对外宣称"订阅门禁有效" |
| 9 | **S2** | 根 `vitest` 与 `node --test` 边界渗漏，**一个测试文件无人执行** | 根 `vitest` 收集到 `scripts/release_macos.test.mjs` → `No test suite found`；`cloud/dev-gateway/providers.test.mjs` 是 vitest 风格，但根 vitest 排除 `**/cloud/**`、CI 只跑 `admin_*.test.mjs` 与 `web_research.test.mjs` | 统一命名约定（`.node-test.mjs` / `.vitest.mjs`）或为两套 runner 建显式清单 |
| 10 | **S3** | 运行时数据库进入工作树且未被忽略 | `git status` 显示 `?? cloud/dev-gateway/gw.db`，`git check-ignore` 无命中 | 在 `.gitignore` 增加 `cloud/**/*.db`（及其 `-wal`/`-shm`） |

> **重要更正**：上一轮我判断 `doc.create_draft … bpptx` 是"PPTX 打包真实缺陷"。本轮读源码后确认：失败来自**测试里手搓的最小 pptx 夹具**（`src-tauri/src/doc/routes.rs:1473-1485` 只写 `presentation.xml` + `slide1.xml`），而生产模板 `src-tauri/src/doc/pptx_template.rs:14,27,44` 会正确写入 `[Content_Types].xml`、`_rels/.rels`、`ppt/_rels/presentation.xml.rels`。**校验器行为正确，是夹具过期**。已降级为 S3 测试债。

---

## §2 维度 A：模块完整性、连通性与 IPC 全量交叉校验

### 2.1 IPC 交叉校验矩阵

| 指标 | 数值 | 证据 |
|---|---:|---|
| 注册命令（`build_registry`） | **132** | `src-tauri/src/lib.rs:187-...` |
| 路由臂（`dispatch` + `route_edit_persistence_command` + 专用 handler） | 144 个字面量 | `lib.rs:369`、`:337`、`:849` |
| **已注册但无路由臂** | **0** | 脚本比对 |
| 前端点号命令字面量 | 120 | `src/**` 非测试 |
| **幽灵命令（前端调用但后端未注册）** | **0** | 7 个 `ui.*` 由前端 `executeUiCommand` 本地处理（`src/services/uiAgentBridge.ts:369`）；`doc.save_from_edit` 仅出现在注释与"断言不被调用"的测试中 |
| **孤儿命令（后端暴露但零调用方）** | **8** | `doc.xlsx_open`、`doc.xlsx_read_range`、`doc.xlsx_save_patches`、`ws.apply_diff`、`ws.discard_diff`、`ws.get_operation_plan`、`ws.list_pending_diffs`、`ws.persist_diff` |
| 直接 `invoke()` 专用命令 | 20 处 | `ag_*`、`ag_ui_tool_response`、`ag_dev_log_*` 等 |

**结论**：IPC 的"幽灵方向"是干净的（无前端调用落空），风险集中在**孤儿方向**——8 条死路由会误导后续调用方（尤其 `ws.apply_diff` 的注释仍声称自己是"accepted 唯一落盘路径"，`src-tauri/src/workspace/routes.rs:787`，而实际落盘在 `de` 侧）。

### 2.2 端到端主链路连通性

| 链路 | 状态 | 证据 / 断点 |
|---|---|---|
| WS 文件/保存/时间轴 | 通 | `ws.*` 前端 20+ 调用，后端路由齐全 |
| ED · DOCX 2.0 | 通（有双路径残留） | 前台上：`doc.save_ooxml_package`；创建/后台仍走 HTML→DOCX（见 Top10 #4） |
| ED · PPTX（BPptx） | 通 | `ed.*` / `doc.pptx_*`；预览 `PptxPreview` |
| ED · XLSX（BXlsx） | 通 | `ed.xlsx_open_session`、`ed.xlsx_read_range` + `src/sheet/` 画布 |
| ED · HTML UDE | 通（新） | `src/htmlUde/`（9 文件）+ `src-tauri/src/ag/html_ude_tools.rs` |
| DOC 引擎 | 通 | `doc.*` 20+ 命令；PPTV/XLSX 校验器均在生产路径 |
| PRV 预览 | 通 | `prv.*`；预览链零 LibreOffice |
| DE / DiffCore | 通 | `de.*` + `src/diffCore/` |
| AG 动作引擎 v2 + 多模态 + 地图 | 通（有测试红） | `ag/*`、`src-tauri/src/map/`（8 文件/1,926 行，`REQ-AG-025`） |
| ACCT/ENT ↔ dev-gateway | 通（门禁为常量） | `/auth/login`、`/gate/check`、`/ai/stream`；`lic.mjs` 常量见 Top10 #8 |
| dev-gateway ↔ admin-portal | **通** | 网关 `admin_routes.mjs:295` 注册 `/admin/v1/*`、`/telemetry/events`；门户 `cloud/admin-portal/src/api/endpoints.ts:50-86`；门户测试 40/40 通过 |
| 桌面端 → 遥测 | **断** | `src/` 与 `src-tauri/src/` 中 `telemetry` **零命中**；仅网关与管理端具备接收/展示 |

---

## §3 维度 B：稳定性与自阻断检测

| 检查项 | 结论 | 证据 |
|---|---|---|
| 3-tier 权限是否误杀只读 | **未发现误杀**：只读档允许全部只读工具 + `ask_user_question`；写工具被拦 | `src-tauri/src/ag/tool_registry.rs:258-300`（只读白名单）、`src-tauri/src/ag/tool_platform.rs:466-486`（`PermissionLevelGuard`，显式放行 `ask_user_question`） |
| 只读档越权风险 | `ui_exec_command` / `ui_highlight_target` 等 UI 写动作对只读档开放 | 同上白名单尾部 |
| `DecisionRequest` 悬空 | 任务中断/失败会批量 `cancel` proposed，`latest_pending_decision_for_session` 限定 `status='waiting'` | `src-tauri/src/ag/task.rs:119-120`、`:721-722`、`:750` |
| `WorkspaceOperationPlan` 悬空 | **`WaitingConfirm` 无 TTL**（见 Top10 #7） | `src-tauri/src/workspace/operation.rs:162` |
| DE diff 过期 | 有超时 + 外部变更双判据，且"检测不可得不误杀" | `src-tauri/src/de/lifecycle.rs:68-95`、`src-tauri/src/de/expiry.rs:93` |
| APP-CLOSE 卡死风险 | **存在**（Cmd+Q 后若关闭编排失败则不退出） | `src-tauri/src/lib.rs:22-80` + `src/services/closeService.ts:155-184` |
| 后台僵尸进程 | 原生守卫在窗口已销毁时返回 `NSTerminateNow`，避免无窗口驻留 | `src-tauri/src/lib.rs:64-70` |
| `SubscriptionGate` 重试风暴 | **未发现**：401 仅"清令牌 + 重试一次"，之后明确 `Denied`；HTTP client 关闭自动重试 | `src-tauri/src/ent/gateway.rs:592-620`、`:408`（`retry(never())`） |
| 429/529 处理 | 归一为 `RateLimited` / `Overloaded` 并带 `retry_after_ms`，不自动循环 | `src-tauri/src/ent/gateway.rs:81-99` |
| 非确定性（flaky） | 2 个用例负载敏感（`ag::verification`），隔离可持续通过；未见硬编码端口（仅 `127.0.0.1:1/2` 作为不可达地址） | `src-tauri/src/ent/gateway.rs:3241` |

---

## §4 维度 C：分叉逻辑与 SSOT 偏移

### 4.1 分叉矩阵

| 分叉点 | 现状 | 风险 |
|---|---|---|
| **DOCX 字节生产** | 3 条路径（结构化保存 / 后台 diff 的 HTML 重渲染 / 新建文档的 HTML 生成） | **高**：同一文件不同写入路径保真度不同，且与"零 HTML"设计声明矛盾 |
| **编辑器模型** | 4 套：TipTap(DOCX)、Canvas(PPTX)、Canvas+Tile(XLSX)、HTML UDE | 高：选区/撤销/Diff/快捷键各写一份；`src/diffCore/` 正在收敛 |
| **模型目录 SSOT** | 网关 `MODEL_CATALOG`（5 模型）→ Rust `default_model` 已对齐（`src-tauri/src/ent/gateway.rs:13-21`）；前端 `src/store/modelStore.ts:52-66` 仍硬编码 2 条默认 + 6 条 legacy 键 | 低：有迁移映射，但新增模型需改三处 |
| **UI 状态 vs DB vs 磁盘** | 有保存基线守卫（FNV-1a + `WS_SAVE_CONFLICT`）与 `v2SessionStore` 版本号；但后台 diff 与前台会话可同时指向同一文件 | 中：需以基线哈希为唯一裁决，当前 `de` 侧已携带基线（`src-tauri/src/de/routes.rs:616`） |
| **规则 SSOT** | ADUS 134 条规则 vs 代码 `@GOV` 708 块；未标注 1,322 块 | 中：覆盖率 34.9%，"规则驱动"在新增代码上未落地 |

### 4.2 SSOT 具体断点

1. **DOCX 保存契约**：`doc.save_ooxml_package`（结构化包）与 `de.accept_diff` 的 HTML 重渲染并存，后者仍是后台接受路径的唯一落盘方式。
2. **模型能力表**：`cloud/dev-gateway/model_catalog.mjs` 声称 SSOT，但前端 `UNCONFIGURED_LEGACY_PRESET_KEYS`（`src/store/modelStore.ts:70-77`）保留 6 个旧键，删除目录项时可能残留。
3. **`ws.apply_diff` 语义**：注释仍宣称"accepted 唯一落盘路径"，实际落盘在 `de.accept_diff`；两个"唯一"并存。

---

## §5 维度 D/E：死代码、残留与治理对齐

### 5.1 Rust 编译告警（`cargo check`：16 warnings）

| 类型 | 数量 | 明细（`file:line`） |
|---|---:|---|
| `dead_code`（function never used） | **12** | `src/doc/native_docx/protected_text.rs:570` `render_layout`；`read.rs:70` `protected_marker`；`read.rs:98` `block_for_element`；`read.rs:198` `read_saved_revision_paragraphs`；`read_paragraphs.rs:545` `render_paragraph_block`；`read_runs.rs:348` `flatten_paragraph_children`；`read_tables.rs:402` `render_table_block`；`sdt.rs:258` `render_cover_block`；`toc.rs:268` `render_toc_block`；`src/ag/vision_tools.rs:368`；`src/ag/turn_control.rs:641`；`src/ag/turn_loop_provider.rs:445` |
| `unused_imports` | 2 | `src/doc/native_docx.rs:6`、`src/ag/turn_runtime.rs:11` |
| `unused_assignments` | 2 | `src/doc/xlsx_formula.rs:2766`、`:2767` |

> 12 个 `render_*` 系列集中在 `native_docx`，指向 DOCX 2.0 渲染路径重构后的**旧渲染器残留**（dimension D 核心证据）。

### 5.2 前端残留与死代码

| 项 | 证据 |
|---|---|
| **仅测试引用的生产模块** | `src/components/ed/NotesEditorPanel.tsx`、`src/components/ed/HeaderFooterInlineBar.tsx`、`src/services/edShapeModel.ts` —— 生产代码零 import，仅 `EditorControls.test.tsx:1607/1339`、`edProjection.test.ts:7` 使用 |
| CSS 体量 | `src/styles.css` **14,295 行 / 2,819 条顶层规则** |
| TODO/FIXME | 全仓 **6** 处，其中真实 UI 债 2 处：`src/shell/Welcome.tsx:135`、`src/components/shell/WorkspaceMenu.tsx:211`（同一 TODO 两份） |
| 无效测试文件 | `scripts/release_macos.test.mjs`（被根 vitest 收集但无 suite）；`cloud/dev-gateway/providers.test.mjs`（vitest 风格，无人执行） |
| 运行时资产入库风险 | `cloud/dev-gateway/gw.db` 未跟踪且未忽略 |

### 5.3 状态机完整性

| 指标 | 数值 | 说明 |
|---|---:|---|
| 注册状态机 | **17** | ADUS §状态机注册表 |
| 抽样核对 | `SM-WS-04`（WS-OPERATION）：12 状态含 `Expired`/`Interrupted`/`PartialFailed` + 恢复路径 —— 完整；`SM-DOC-01`：`Idle` 既是初态也是唯一终态，错误态 `OpenError/SaveError` 走 retry 回 `Idle` —— 设计合法但需注意"错误态非终态"；`SM-AG-05` 仍为 `candidate`（未激活）却挂在两条 active 链路上 |
| 发现的缺口 | `SM-AG-05`（`docs/00_core/A-CORE-C-R-01_ADUS.md` 状态机表）status=candidate，但 `AG-VISUAL-WORKBENCH`、`SYS-UI-BRIDGE` 已在使用 —— 状态机注册状态落后于实现 |

### 5.4 规则/链路/标注缺口（`governance:audit` 13 条，HEAD 同）

| 类型 | 数量 | 精确位置 |
|---|---:|---|
| `CHAIN_INTEGRATION_TEST_INVALID` | 2 | `AG-ACTION-ENGINE`、`SYS-ACTION-BUS`，均指向 `src-tauri/tests/sm_broadcast.rs` 但无法解析到具名用例 |
| `CODE_BLOCK_TYPE_MISMATCH` | 1 | `src/services/referencePayloadAttachments.ts:2`（`BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-004` 与 `@GOV` type 不符） |
| `CODE_BLOCK_ID_MIXED` | 1 | 同文件 `:2`（一宏多 block ID） |
| `CODE_BLOCK_ID_DUPLICATE` | 1 | `EFFECT-AG-AG-TURN-026`：`src-tauri/src/ag/history_routes.rs:186` 与 `src-tauri/src/ag/task_runtime.rs:80` |
| `TEST_FILE_BUDGET_EXCEEDED` | 4 | CORE `2/1`、ED `30/26`、AG `4/3`、PRV `3/2` |
| `TEST_SOURCE_OWNER_MISSING` | 4 | `src/components/settings/SettingsModal.tsx`、`SettingsPlaceholders.tsx`、`src/store/sheetNavStore.ts`、`src/store/themeStore.ts` |
| 覆盖率 | — | `@GOV` 708 / (708+1,322) = **34.9%**；`covers:` 1,068 |
| 术语孤儿 | 15 | `TERM-CORE-001/003/004`、`TERM-AG-006` 等（warning 级） |

### 5.5 文档与实现漂移

| 漂移点 | 证据 | 严重度 |
|---|---|---|
| 设计声明"零 HTML 解析"，代码仍有 3 条 HTML→DOCX 生产路径 | `docs/01_modules/DOC/A-DOC-M-S-01_文档转换状态机设计.md:48` vs `de/routes.rs:581`、`workspace/routes.rs:836` | **高** |
| `MAP` 引擎（`src-tauri/src/map/`，1,926 行）无独立模块条目，仅以 `REQ-AG-025` 挂在 AG 下 | `docs/00_core/A-CORE-C-P-01_APC.md` §4.1 无 MAP 行；ADUS 模块表无 MAP | 中 |
| `admin-portal`（8,162 行）无模块文档 | `docs/02_cloud/` 仅云端概述/APC/GW 需求；`find docs -name "*admin*"` 零命中 | 中 |
| 文档总量 48,472 行 vs 代码 30 万行量级 | 结构上"文档密度"已低于 11 月（当时 1:2） | 低 |
| 历史审计报告 `A-CORE-X-R-06`（2026-11-07）数字已全面过期 | 文件自述为时点快照，可接受但需在索引标注"已过期" | 低 |

---

## §6 按优先级排期的收敛路线图

### P0 · 立即止血（当天–2 天）

| # | 动作 | 判据 |
|---|---|---|
| 1 | 修 `tool_platform.rs:784` 的 28 硬编码（改为注册表派生）与 `tool_registry.rs:3420/4333` 断言 | `cargo test` 8→≤2 |
| 2 | 修 6 个 EditorControls/EditorCore 真回归（重复"字体"标签、公式工具 tab、水印 label、dirty→saved ×2） | `vitest` 14→≤6 |
| 3 | 统一测试 runner 边界：`scripts/release_macos.test.mjs` 改名或排除；`providers.test.mjs` 纳入 CI 或删除 | `vitest` 无 "No test suite found" |
| 4 | `.gitignore` 增加 `cloud/**/*.db*` 并清理 `gw.db` | `git status` 无 `?? gw.db` |
| 5 | 修 3 处 `@GOV` 标注 + 2 条链路集成测试声明 + 4 个测试源登记 + 4 个预算基线 | `governance:audit` EXIT 0 |

### P1 · 本周清零（3–7 天）

| # | 动作 | 判据 |
|---|---|---|
| 6 | 删/降级 8 条孤儿 IPC 路由；修正 `ws.apply_diff` 的"唯一落盘"注释 | 孤儿 8→0 |
| 7 | 给 `WaitingConfirm` 加 TTL 清扫 | 存在超时转 `Expired` 的用例 |
| 8 | Cmd+Q 看门狗或应用内"强制退出" | 关闭失败态可在 10 s 内退出 |
| 9 | 清理 12 个 `dead_code` 函数与 2 个未用 import | `cargo check` warnings ≤2 |
| 10 | 处理 3 个"仅测试引用"模块（接线或删除） | 生产 import 或删除 |

### P2 · 架构收口（2–4 周）

| # | 动作 | 判据 |
|---|---|---|
| 11 | DOCX 三路径收敛为一条（或显式标注兼容路径并写回设计） | 设计 ↔ 代码一致 |
| 12 | 四编辑器共享选区/撤销/Diff（经 `src/diffCore/`） | 公共层覆盖 ≥3 编辑器 |
| 13 | CSS 拆分（14,295 行 → 按域 ≤10 个文件） | 单文件 ≤2,000 行 |
| 14 | 订阅真实化（`lic.mjs` 常量 → 订阅态） | 无订阅时 `/gate/check` 返回 `denied` |
| 15 | 桌面端遥测接线（W-08 剩余） | `src/` 出现 telemetry 上报点 |
| 16 | 补 MAP / admin-portal 模块文档与 APC 登记 | ADUS 模块表覆盖全部代码域 |

---

## §7 实测命令与退出码（原始记录）

| # | 命令 | 退出码 | 耗时 | 关键输出 |
|---|---|---:|---:|---|
| 1 | `git status -s` | 0 | <1 s | 83 项（15 ?? / 6 D / 62 M） |
| 2 | `git log -n 5 --oneline` | 0 | <1 s | HEAD `e0be3037` |
| 3 | `cargo check --manifest-path src-tauri/Cargo.toml` | **0** | 8.16 s | 16 warnings（12 dead_code / 2 unused_imports / 2 unused_assignments） |
| 4 | `cargo test --manifest-path src-tauri/Cargo.toml` | **101** | 1 m 42 s（用例 14.73 s） | 839 通过 / 8 失败 |
| 5 | `npx tsc --noEmit` | **0** | 18.9 s | 0 error |
| 6 | `npm run build` | **0** | 1 m 4 s | 69 个 JS chunk；主 `index` 512.11 kB；dist 14 MB |
| 7 | `npx vitest run` | **1** | 31.6 s | 1,147 通过 / 14 失败 / 53 文件（8 文件红） |
| 8 | `node --check cloud/dev-gateway/server.mjs` | **0** | <1 s | 语法通过 |
| 9 | `node --test cloud/dev-gateway/*.test.mjs` | **1** | <1 s | 38 通过 / 1 失败（`providers.test.mjs` 为 vitest 风格，runner 不匹配） |
| 10 | `cloud/admin-portal`: `npx tsc --noEmit` | **0** | ~9 s | 0 error |
| 11 | `cloud/admin-portal`: `npm run build` | **0** | 1.03 s | 构建成功 |
| 12 | `cloud/admin-portal`: `npm test` | **0** | 4.25 s | 40/40 通过（9 文件） |
| 13 | `npm run governance:audit` | **1** | ~20 s | 13 findings（工作树与 HEAD 相同） |
| 14 | `npm run test:inventory` | **0** | ~2 s | 192 资产 / 1,972 用例 / WEB 模块新增 |
| 15 | `npm run product:audit` | **0** | ~2 s | 通过 |
| 16 | `npm run check:colors` | **0** | ~1 s | 108 个 tsx 无越界面板 |
| 17 | `npm run site:check` | **0** | ~2 s | token/对比度通过（2 条 note 级对比度提示） |
| 18 | HEAD worktree: `npm run governance:audit` | **1** | ~20 s | 13 findings（与工作树一致） |
| 19 | HEAD worktree: `npx vitest run` | **1** | 32.2 s | 1,130 通过 / 17 失败 |

---

## §8 未验证项（诚实披露）

| 项 | 原因 |
|---|---|
| `cargo test` 在干净 HEAD worktree 的结果 | 需独立 target 全量编译（约 5–8 min），本轮未执行；工作树已可编译且 8 红均与 HEAD 同期文件相关 |
| 真实桌面窗口（Cmd+Q、关闭编排、四格式编辑） | 需 GUI 会话；仅做代码级路径判定 |
| 管理端与站点在真实浏览器中的交互 | 仅跑 tsc/build/单测；未做浏览器验收 |
| 地图引擎渲染质量 | 未做像素/合规底图核验 |
| 生产云端（AUTH/LIC/KMS） | 仓库内只有 dev-gateway |
| 市场数据 | 沿用 2026-11-07 调研口径 |

---

## 附录：本轮只读边界声明

- 未修改 `src/`、`src-tauri/`、`cloud/`、`scripts/`、`.governance/`、`.github/`、`package.json`、`Cargo.toml` 等任何文件。
- 未杀任何外部进程；`src-tauri/target` 未被占用，故直接使用默认 target 目录。
- 唯一写入：本报告文件。
