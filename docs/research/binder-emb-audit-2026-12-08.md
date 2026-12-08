# EMB（具身能力）工作组 · 架构与真实效果全栈只读审计

- 审计日期：2026-12-08
- 基线分支：`feat/ag-action-engine-v2`
- 基线 HEAD：`3b6961e0 docs(governance): refresh ADUS index after XLSX, PPTX and HTML L3 upgrades`
- 审计性质：纯只读、对抗式；仓库零改动
- 审计者：AG-EMB（HAND-EYE / Wave 10）接手人

## 0. 证据口径声明

本报告所有结论标注三类证据，严禁混淆：

| 标记 | 含义 |
|---|---|
| `[实跑]` | 本次真实执行命令，附退出码与通过/失败数 |
| `[静态]` | 只读代码/文档复核，附 `file:line` |
| `[待真机]` | 依赖真实 macOS WKWebView 渲染、像素、系统权限，本次无法判定 |

**关键诚实声明**：jsdom 中 `canvas.toDataURL` 被测试桩替换（`src/services/systemRuntime.test.ts:691,778`），
因此「L3 截图可用」在本仓库从未被像素级验证过。本审计不把 mock 通过等同于 WKWebView 真实像素可用。

---

## 1. 基线核对

| 项 | 结果 |
|---|---|
| HEAD | `3b6961e0` — 与指令一致 `[实跑]` |
| 分支 | `feat/ag-action-engine-v2` `[实跑]` |
| 工作树 | 4 项**他人**在飞改动（`active_scope.json`、`clean_artifacts.mjs`、`xlsx_edit_tools.rs`、`AG-TOOL-324-RULE-ALIGN-01.json`），审计前后零新增 `[实跑]` |

---

## 2. 计划达成率（A-AG-X-L-05 · PI-AVW-01～06）

| PI | 计划要求 | 实际状态 | 判定 |
|---|---|---|---|
| **PI-AVW-01** | 反向桥、call_id 一次性挂起、硬超时、取消作废 | `ui_bridge.rs:147-270`：重复 call_id 拒绝、late_drop、turn_id 不匹配拒绝、`cancel_turn`/`cancel_all` 齐备；5 条 Rust 单测 `[实跑] 5/5` | **已达成** |
| **PI-AVW-02** | L1 快照 + L2 探针（页数/溢出/截断/孤行/断链/字体回退/PPTX 越界重叠） | L2 对 DOCX/PPTX 已达成且颗粒度高；**XLSX 无任何专用分支**；L1 仅 137 行、字段贫瘠 | **缩水达成** |
| **PI-AVW-03** | WKWebView 局部捕获、≤4 MiB、纯文本降级 `visual_attached:false` | 捕获有 zoom 归一化/伪元素物化/样式内联/跨源 fetch 兜底；4 MiB **硬抛错无降采样**；降级链路已实现 | **缩水达成** |
| **PI-AVW-04** | SM-AG-05 状态机 + 2 轮上限 + 纯文本禁入 + 写后失效 + L3 提示词包 | 状态机 10 态、6 条 Rust 单测全绿，已接入 `turn_loop_batch.rs:439-450`；但提示词包仅 6 行 | **已达成（提示词缩水）** |
| **PI-AVW-05** | 18 条白名单命令 + 交互锁 + 轻提示 | 18 条命令全部有 switch 或注册处理器；交互锁**仅单一闸口**且无 blur 兜底 | **缩水达成** |
| **PI-AVW-06** | Spotlight 导览 + 受控弹窗 + `ui_highlight_target` | 15 个静态锚点 + 2 个动态；浮层为固定描边框；`triggerUiSpotlight` **零测试覆盖** | **最小原型** |

**计划外增量**（计划未要求但已落地）：离屏无窗口渲染（AE-FOLLOWUP-03 第一阶段）、HTML iframe 穿透探针（`ED-HTML-3-1`）、PPTX 对象级越界/重叠检测（`SYS-VISUAL-PROBE-PPTX-HTML-01`）。这部分属于**超出计划的正向交付**。

---

## 3. 八大拷问逐项实证

### 拷问 1：双轨边界与 `uiAgentBridge` 职责

**结论：边界基本清晰，但 `uiAgentBridge.ts` 已确认为「上帝文件」，是架构债务而非即时故障。**

- 双轨实际关系是**分层**而非重复 `[静态]`：
  - `ui_exec_command`（`ui_tools.rs:715`）是「单条视图命令」的原子通道；
  - `action_engine` 的 `sys.frontend_ui_view` 是「Agent 统一能力发现/执行」的入口，其 `FrontendUi` 动作经 `dispatch_frontend_ui_action`（`action_engine/router.rs:151`）**转发到同一条 UiBridge 通道**，最终仍落到 `UiBridgeOp::ExecCommand`。
  - 即：**不存在两套并行写路径**，而是行动引擎是上层门面、命令总线是下层执行器。这一设计是对的。
- **命令集合完全重合**：`action_providers/mod.rs` 中 18 条 `ui.*` 动作与 `ALLOWED_UI_VIEW_COMMANDS`（`uiCommandRegistry.ts:17-36`）逐条一一对应，无单向存在的孤儿命令 `[静态]`。
- **真实问题在文件职责**：`uiAgentBridge.ts` 1248 行内混装 8 类 op —— `get_snapshot`、`export_headless_render_snapshot`、`audit_layout`、`capture_visual`、`exec_command`、`highlight_target`，以及 **DOCX UDE**（`ude_inspect`/`ude_stage`，:528/:673）与 **HTML UDE**（`html_ude_inspect`/`html_ude_stage`，:895/:961）`[静态]`。
  - 后两者与「具身能力」无关，是 DOC/ED 域的编辑链协议，塞进具身桥接形成**跨域耦合**。
  - 竞态方面**未发现**实质缺陷：call_id 一次性通道、turn_id 校验、late-drop 均在 Rust 侧闭环（`ui_bridge.rs:192-234`），前端只做无状态分发。
  - 错误码方面**未发现吞并**：每条分支都返回统一 `{code,message,retriable,reauth_required}` 形状。

**定级：分层正确、文件失焦。** 建议按 op 前缀拆为 `uiEmbodimentBridge` / `docxUdeBridge` / `htmlUdeBridge`，属 P1 重构，不是 P0 缺陷。

### 拷问 2：L1 态势感知深度

**结论：FAIL —— 不是「精准瘦身」，是信息过贫，且 `ui_get_snapshot` 后端零加工。**

`ui_get_snapshot` 是纯透传（`ui_tools.rs:175-195`，无任何字段增强），因此返回内容 == `collectUiSnapshot` 返回值（`uiSnapshot.ts:111-136`）`[静态]`：

```
activePanel, sideW, chatW, editorVisible, agentVisible,
expandedFolders[], expandedFoldersTruncated,
tabs[]{ id, path, kind:"doc"|"preview", active },
activeTabId, activeDocPath,
viewPrefs{ zoom, showRuler, showGridlines, showFormattingMarks, darkPage, viewMode },
activeModal
```

对照 Agent 决策所需的 6 类宿主上下文，**逐项缺失** `[静态]`：

| Agent 基本问题 | 能否回答 | 证据 |
|---|---|---|
| 所有标签页清单 | ✅ 部分 | `tabs[]` 有，但 **无 format 字段**（仅 path 可推扩展名）、**无脏态** |
| DOCX 当前页码/选区 | ❌ | `uiSnapshot.ts` 全文无 page/selection 字段 |
| XLSX 当前工作表/选区范围 | ❌ | 同上 |
| PPTX 当前页码/选中对象 | ❌ | 同上 |
| HTML 模式(inspect/run)/视图(画布/分屏/源码)/探针健康度 | ❌ | 同上；`edHtmlUdeBridge` 的 probe 状态完全未进快照 |
| PendingDiff 卡片存在性 | ❌ | 同上 |
| 侧栏/模态框 | ✅ 部分 | 有 `activePanel` / `activeModal` |
| 报错横幅 | ❌ | 同上 |

**实际伤害**：Agent 每次要判断「用户现在在哪个文档、什么格式、有没有未保存改动、有没有待裁决 Diff」，都必须额外发起 IPC 或猜测路径扩展名；而 `ui_get_snapshot` 作为 L1「一次调用建立全局态势」的设计意图因此落空。`viewMode` 字段还被写成 `activeTab ? activeTab.kind : "empty"`（`uiSnapshot.ts:133`），**语义错误**——它复用了 tab kind（doc/preview），而非编辑器真实 `viewMode`。

### 拷问 3：L2 跨格式真实穿透力

**结论：DOCX/PPTX/HTML 达到工业级，XLSX 与 PRV 是假绿（P0）。**

| 格式 | 命中契约/路径 | 真实可检出 | 盲区 |
|---|---|---|---|
| **DOCX/BDocx** | `docxSurface`（`pagination_plugin`）+ `dom-pages` | 横向溢出、纵向截断、孤行、断链图、字体回退、空封面、空标题、跨页缝/表元去重、页码归属 | 无真机分页误差校准 |
| **PPTX** | `dom-pages`（`.pptx-slide-canvas`）+ 对象扫描 | `pptx_out_of_bounds`、`pptx_overlap`（`layoutAuditProbe.ts:598-632`） | 仅几何，无文本溢出/字号检测 |
| **HTML** | **绕过契约**，走 iframe 探针 `buildLayoutAuditReportFromHtmlProbe`（`layoutAuditProbe.ts:684-759`） | `html_overlap`/`html_runtime_error`/`html_empty_state`/断链/溢出，失败时回填 `HTML_PROBE_REQUEST_FAILED` degradedReason | 探针失败时退化到外壳扫描 |
| **XLSX** | **无契约、无分支** | **无** | `inferFormat` 仅返回 `"xlsx"`（:75），全文再无第二处 `xlsx`；块选择器是 `h1..h6,p,table,pre,[data-block-id]`（:318-320），canvas 表格命中 0 节点 |
| **MD/TXT** | `flowSurface`（`virtual_page_slice`） | 溢出/截断/断链/孤行 | 分页为 A4 近似切片，非真实排版 |
| **PRV（pdf 等）** | 通用根 `.prv-panel` 兜底 | 溢出/断链 | 外壳扫描，无格式语义 |

**XLSX 假绿定性（P0）**：`runLayoutAudit` 对 xlsx 走完全通用路径，返回
`{ format:"xlsx", scannedBlockCount:0, totalIssues:0, issues:[], degradedReasons:[] }`（:666-677）`[静态]`。
即 Agent 收到**结构与 DOCX 完全同构的「体检通过」报告**，但实际什么都没扫。
缺少的正是「格式不可审计」这个显式降级信号——HTML 路径做对了（会 push `HTML_PROBE_REQUEST_FAILED`），XLSX 没做。

**`SurfaceRenderContract` 抽象层评价（混合）**：
- 真正做到了宿主倒置：`pageGeometry.ts` 已不含任何 `getActiveEditor`/`paginationKey`/格式类选择器，三类宿主按 `priority`（300/200/100）自注册（`surfaceRenderContract.ts:1-196`）。
- **但它不是全格式统一入口**：HTML 完全绕过它（`uiAgentBridge.ts:262` 直接走 htmlUde 探针），XLSX 根本没实现契约。因此现状是「契约服务了 DOCX + 通用兜底」，而非「全格式宿主倒置」。这是抽象层与落地范围之间的真实落差，属于 P1。

### 拷问 4：L3 像素保真与离屏真假闭环

**A. 捕获保真（`visualCapture.ts` 735 行）——优于预期，但有 3 个硬缺口**

已具备的工业级处理 `[静态]`：CSS `zoom` 归一化（viewBox 方案）、`::before/::after` 伪元素物化（:590-630）、计算样式内联（:632）、跨源 `asset://` 图片经 fetch 转 data URI 兜底（:265-290）、单图 4 MiB 校验。

缺口：

| # | 缺陷 | 证据 | 影响 |
|---|---|---|---|
| L3-1 | **无 `devicePixelRatio` 处理** | 全文件无 `devicePixelRatio`；画布按 CSS px 建（:696-699） | Retina 下截图等效 1x，灯箱放大后文字发虚 |
| L3-2 | **超 4 MiB 硬抛错，无降采样/JPEG 回退** | `:721-724` `throw new Error("...超出 4 MiB 上限")` | 高密度 A4 页（宽 clamp 1600 × 高 2200，`:393`）可能整次捕获失败 |
| L3-3 | **web font 未内嵌** | 仅内联 `fontFamily` 字符串（:487-490），未序列化 `@font-face` | 自定义/中文字体在 foreignObject 中回退，字形与真实渲染不一致 |

另：`<canvas>` 直出路径的 `toDataURL` 在测试中被桩（见 §6），**像素真实性从未被验证**。

**B. 离屏渲染器闭环——真闭环，但覆盖面窄且有内存常驻风险**

- 支持格式（白名单 `ui_tools.rs:203-223`）：`docx / md / markdown / html / htm / txt / json / xml / css / csv / yaml / yml / toml`。
  **明确不含 xlsx / pptx / pdf。**
- 不支持时的行为**是正确设计**：`ui_tools.rs:441-482` 只有在 `supports_offscreen_format` 通过时才走离屏；否则保持主窗口报错 `UI_AUDIT_TARGET_NOT_ACTIVE` 返回给模型 —— **不会截出空白图**。
- 内存 `LogicalState` 同步：先向主窗口请求 `ExportHeadlessRenderSnapshot`，`hasInMemoryContent` 为真则用内存，否则回落只读磁盘（`ui_tools.rs:319-356`）。DOCX 走 base64 字节，文本走文本；**仅覆盖 docx/文本族**，xlsx/pptx 无内存快照路径。
- 生命周期 `[静态]`：懒启动 + `ensure_ready` 6s 就绪超时（`:23`）、`acquire_render_slot` 串行化（`:138`）、180s 空闲回收（`:25,302-330`）、`mark_closed`/`destroy_window`（`:295`）齐备；2 条 Rust 单测覆盖 ready/trace 与 slot 串行 `[实跑]`。
- **残留风险**：空闲回收 ticker 为 30s（`:310`），窗口最长可常驻约 180–210s；工作区切换隔离依赖 `cancel_all`（`ui_bridge.rs:262`），但**离屏窗口本身不随工作区切换销毁**，切换期间若有在途离屏请求依赖 timeout 兜底，未做主动取消。

### 拷问 5：执行力、导览与人机锁

**A. 命令真闭环率：18/18 有处理器，但 5 条依赖挂载态**

- 18 条命令全部命中 switch 或 `registerUiCommandHandler`（`uiCommandRegistry.ts:332-519` + `Workbench.tsx:128-249` + `FileTree.tsx:252-264`）`[静态]`。
- 未挂载时返回显式 `UI_COMMAND_HANDLER_NOT_MOUNTED`（`uiCommandRegistry.ts:521-528`）——**不是静默失败**，这点做得对。
- 但 `ui.fileTree.*` 3 条只在 FileTree 挂载（侧栏为 files）时可用；`ui.panel.switch` 切到 files 是异步的，同一回合内连续「切面板 + 展开目录」可能命中未挂载竞态。属 P2。

**B. Spotlight 覆盖度：最小原型，非工业级**

- 锚点总数：**15 个静态**（`workbench-root/agent`、`side-tab-{pages,outline,files}`、`file-tree`、`editor-toolbar`、`editor-tabs`、`editor-pane`、`plain-text-editor`、`nav-{rail,ws-mode-edit,ws-mode-build,timeline-btn,settings-btn}`）+ 2 个动态模板 `[实跑 grep]`。
- 浮层实现（`UiSpotlightOverlay.tsx:106-162`）：固定定位描边框 + 标签气泡 + 关闭按钮，`pointerEvents:none` 不阻断交互。
- 定位跟踪：rAF 700ms 平滑滚屏追踪 + `resize`/`scroll`(capture) 监听（`:40-56`）——**块定位偏移问题已被妥善处理**。
- 缺口：
  - **无遮罩/暗化**，目标与周围无视觉对比强化；
  - **锚点不在 DOM（折叠侧栏/未挂载面板）时 `rect=null` 直接不渲染**（`:37,59`），前端不回报「未找到」；不过后端在 `!targetEl && !openModal` 时返回 `UI_HIGHLIGHT_TARGET_NOT_FOUND`（`uiAgentBridge.ts:496-501`），所以模型侧仍能感知失败 —— 这一层补得对；
  - **无模态遮挡感知**：目标被弹窗覆盖时仍按 rect 画框（z-index 9400 压在弹窗上），会指向被遮挡区域；
  - **`triggerUiSpotlight` 零测试**（全仓 grep 无测试引用）。
- **定级：L1 最小原型**（能指、能关、能跟随滚动；不处理遮挡/折叠/多步导览）。

**C. 人机锁：设计过简，存在「锁死」与「看不见 iframe」两个真实缺陷**

`uiInteractionLock.ts` 全文 75 行，仅 4 个监听（`keydown`/`pointerdown`/`pointerup`/`pointercancel`），600ms 宽限（`:14-36,68-75`）`[静态]`：

| 缺陷 | 证据 | 影响 |
|---|---|---|
| 锁死风险 | `pointerDown` 仅在 `pointerup/pointercancel` 复位（`:23-26`）；窗口失焦、拖拽中途 Cmd+Tab、系统级拖拽结束在窗外 → **永不复位** | 之后所有 `ui_exec_command` 永久返回 `deferred_by_user_lock` |
| iframe 盲区 | 监听挂在 `window`，**不冒泡穿透 iframe** | 用户在 HTML 编辑 iframe 内打字/点击时，Agent 仍可抢操作 |
| IME 半覆盖 | 依赖 `keydown`；未监听 `compositionstart/end`、`input`、`beforeinput` | 语音/粘贴/自动填充触发时不更新活跃期 |
| 闸口单一 | 全仓仅 `uiAgentBridge.ts:419` 一处调用 `isUserInteracting()` | 只拦 `exec_command`，**不拦 `capture_visual`/`highlight_target`/`audit_layout`**（这三者只读，可不拦，但与「导览不抢焦点」的承诺存在文案落差） |

**其中「锁死」是 P0 级稳定性缺陷**（一次异常拖拽即可让具身操控能力全局失效且无自愈路径）。

### 拷问 6：视觉自检状态机与 `needsSelfHeal` 的协同

**结论：两者是分层互补，不是割裂；但提示词引导深度不足。**

- `visual_self_check.rs` 10 态状态机（`:19-41`），终态含 `CheckPassed/CheckBudgetExhausted/BridgeTimedOut/Cancelled/BridgeFailed`；6 条 Rust 单测覆盖 2 轮预算、纯文本禁入、写后失效、迟到事件丢弃 `[实跑] 6/6`。
- **真实触发点已接入回合循环**：`turn_loop_batch.rs:439-450` 在 `ui_audit_layout` 下发前执行 `prepare_visual_self_check_cycle` + `UiToolDispatched` 转移，回执后按结果 `transition`；`turn_tool_loop.rs:3200` 跨回合携带上下文。不是纸面状态机。
- **与 `needsSelfHeal` 的关系正确**：
  - `needsSelfHeal` 是**格式级编辑回执内的轻量诊断**（XLSX `xlsx_edit_tools.rs:592`、PPTX `pptx_ude_tools.rs:92`、HTML `edHtmlUdeBridge.ts:440-451`、DOCX `turn_tool_dispatch.rs:499/701`），决定**本回合是否继续自愈**（`end_after_diff = !needs_self_heal`）。
  - SM-AG-05 是**视觉级排版自检预算**，决定 **L3 捕获与修正轮次**。
  - 两者作用面不同（编辑正确性 vs 排版观感），**未发现互相覆盖或绕过**，也没有重复自检证据。**这一部分设计是清晰的，不该推倒。**
- **提示词是短板**：`craft_visual_workbench.md` 仅 **6 行 / 1.5 KB**。对照 `format/html.md` 27 行、`craft/editorial_design.md` 24 行、`format/xlsx.md` 6 行 `[实跑 wc]`。它只说了「何时调 L1/L2/L3」「纯文本降级」「2 轮上限」「红线」，**没有**：各格式该看哪些 issue kind、L2 报告如何解读优先级、`degradedReasons` 语义（如 `VIRTUAL_PAGE_SLICE_FALLBACK` 意味着分页不可信）、`visual_attached:false` 之后的具体回退策略。颗粒度显著低于同仓其他 craft/format 包。

### 拷问 7：测试含金量

**实跑结果** `[实跑]`：

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | **exit 0** |
| `npx vitest run src/services/systemRuntime.test.ts` | **52 passed / 52** |
| `cargo test --lib -- ipc::ui_bridge` | **5 passed / 5** |
| `cargo test --lib -- ag::ui_tools ag::visual_self_check ag::vision_tools` | **11 passed / 11** |

**含金量评估（分化明显）**：

- **真实边界/失败路径断言（高价值）**：
  - Rust 侧质量高：`hub_cancel_all_clears_all_turns_for_workspace_switch`、`hub_delivers_matched_response_and_rejects_turn_mismatch`、`hub_cancel_turn_invalidates_pending_and_drops_late_response_with_zero_side_effect`（超时/取消/迟到/串档四类失败路径全覆盖）；
  - `text_only_model_is_forbidden_from_entering_capturing_visual`、`invalidate_on_document_mutation_clears_check_passed_and_requires_recheck`、`self_check_exhausts_budget_after_two_refinement_rounds_preventing_loop`（禁入/脏态/熔断三条红线全覆盖）；
  - 前端 `F1/F2/F4-layoutAudit` 误报治理类用例（8px 容差、跨页缝、行内 span 穿透）是真实回归护栏。
- **mock 自证绿灯（低价值）**：`canvas.toDataURL` 被桩（`systemRuntime.test.ts:691,778`），L3 仅验证「取到 dataUri 字符串」，**未验证像素**；`fetch` 跨源兜底路径同样为桩。
- **核心测试真空**：
  1. **`UiSpotlightOverlay` / `triggerUiSpotlight` 零测试**；
  2. **`uiInteractionLock` 无锁死/iframe/IME 边界测试**（仅一条 `markUserInteraction(...,true)` 正向用例，:621）；
  3. **XLSX L2 无任何测试**（因其无实现）；
  4. **离屏生命周期无 Rust 侧窗口销毁/回收测试**（仅 ready/slot/trace）；
  5. **无任何像素级/真机渲染验证**。

---

## 4. 六大子能力 L0–L3 客观评级

| # | 子能力 | 评级 | 一句话定性 | 关键硬证据 |
|---|---|---|---|---|
| 1 | `SYS-UI-BRIDGE` 反向桥接底座 | **L3** | 请求-回执闭环严谨，超时/取消/迟到/串档全防住，是 EMB 最扎实的一块 | `ui_bridge.rs:147-270`；`[实跑] 5/5` |
| 2 | L1 态势感知 `ui_get_snapshot` | **L1** | 只有布局壳与视图偏好，缺全部编辑上下文，且 `viewMode` 语义错误 | `uiSnapshot.ts:30-50,133`；后端零加工 `ui_tools.rs:175-195` |
| 3 | L2 布局体检 + `SurfaceRenderContract` | **L2**（DOCX/PPTX/HTML 侧接近 L3，XLSX/PRV 为 L0） | 对 DOCX 的探针工程深度高，但 XLSX 完全假绿、HTML 绕过契约 | `layoutAuditProbe.ts:75,318-320,666-677`；`uiAgentBridge.ts:262` |
| 4 | L3 视觉捕获 + 离屏渲染 | **L2** | 捕获补偿机制成熟、离屏生命周期完整；但无 DPR、超限硬失败、字体未内嵌、格式覆盖窄 | `visualCapture.ts:393,696-724`；`ui_tools.rs:203-223` |
| 5 | 工作台操纵 + 导览 + 人机锁 | **L1** | 命令总线真闭环，但 Spotlight 是描边框原型、人机锁有锁死缺陷 | `uiInteractionLock.ts:23-36`；`UiSpotlightOverlay.tsx:106-162` |
| 6 | 视觉自检状态机 + 提示词 | **L2**（状态机 L3，提示词 L1） | 状态机接入真实回合且红线齐全；提示词包仅 6 行，引导颗粒度严重不足 | `visual_self_check.rs:19-41`；`turn_loop_batch.rs:439-450`；`craft_visual_workbench.md:1-6` |

---

## 5. 改造清单（P0 → P1 → P2）

### P0（架构硬伤 / 假闭环 / 稳定性风险）

| ID | 问题 | 证据 | 建议 |
|---|---|---|---|
| **P0-1** | **XLSX L2 假绿**：无分支、扫 canvas 得 0 块、返回「通过」 | `layoutAuditProbe.ts:75,318-320,666-677` | 至少补 `degradedReasons:["FORMAT_NOT_AUDITABLE:xlsx"]` 并 `issues:[]` 时禁止模型据此判绿；正解是接 XLSX 真实诊断（`xlsx_edit_tools` 已有 `host_diagnostics`） |
| **P0-2** | **人机锁可锁死**：`pointerDown` 无 blur/visibilitychange 复位 | `uiInteractionLock.ts:23-26` | 补 `window.blur` / `visibilitychange` / 超时自动复位；补锁死单测 |
| **P0-3** | **L1 无 format/脏态/编辑上下文**，Agent 无法一次建立态势 | `uiSnapshot.ts:30-50` | 至少补 `format`、`isDirty`、`hasPendingDiff`、`activeEditorContext{page,selection}` |
| **P0-4** | **L3 超 4 MiB 硬抛错**无降采样 | `visualCapture.ts:721-724` | 加降级链：PNG → 降 DPR → JPEG q0.8 → 明确错误 |

### P1（深度与全格式颗粒度）

| ID | 问题 | 证据 |
|---|---|---|
| P1-1 | `uiAgentBridge.ts` 混装 DOCX/HTML UDE，跨域耦合 | `uiAgentBridge.ts:528,673,895,961` |
| P1-2 | `SurfaceRenderContract` 未被 HTML/XLSX 采用，名不副实 | `uiAgentBridge.ts:262`；`layoutAuditProbe` 无 xlsx |
| P1-3 | 提示词包 6 行，远低于同仓 craft/format 颗粒度 | `craft_visual_workbench.md` vs `format/html.md`(27) |
| P1-4 | L3 无 DPR 处理，Retina 图发虚 | `visualCapture.ts` 全文无 `devicePixelRatio` |
| P1-5 | web font 未内嵌，foreignObject 字形失真 | `visualCapture.ts:487-490` |
| P1-6 | 离屏仅 docx/文本族；xlsx/pptx 无内存快照路径 | `ui_tools.rs:203-223` |
| P1-7 | `viewMode` 复用 tab.kind，语义错误 | `uiSnapshot.ts:133` |

### P2（体验打磨与真机验收）

| ID | 问题 | 证据 |
|---|---|---|
| P2-1 | Spotlight 无遮罩/无折叠面板感知/无模态遮挡处理 | `UiSpotlightOverlay.tsx:37,59,106-162` |
| P2-2 | `triggerUiSpotlight` 零测试 | 全仓 grep 无 |
| P2-3 | 人机锁不拦 iframe 内交互 | `uiInteractionLock.ts:29-36` |
| P2-4 | `ui.fileTree.*` 与 `ui.panel.switch` 存在同回合挂载竞态 | `Workbench.tsx:128` / `FileTree.tsx:252` |
| P2-5 | 离屏窗口不随工作区切换主动销毁 | `offscreen_renderer.rs:302-330` |

---

## 6. 待真机实测清单（本次无法判定）

1. WKWebView 下 SVG `foreignObject` 的**中文字形/字体回退**真实表现；
2. L3 截图在**真实 Retina**下的清晰度与 4 MiB 命中率；
3. 真实 DOCX 分页与 `docxInspect` 页数一致性（`VAL-AVW-01`）；
4. 离屏窗口冷启动耗时与关闭主窗口后**进程/内存残留**（`VAL-AVW-05`）；
5. 签名/打包环境下**不弹屏幕录制权限**；
6. Spotlight 在真实折叠侧栏/滚动/弹窗遮挡下的视觉表现；
7. HTML iframe 内输入时人机锁的实际盲区。

---

## 7. 直觉检验结论（明确回答）

**确实简陋 / 不匹配全仓深度的部分：**

1. **L1 态势感知**——最明显的短板。全仓 DOCX/XLSX/PPTX/HTML 的 L3 工程都做到了对象级/像素级，而 L1 只有 137 行且缺全部编辑上下文，`viewMode` 还是错的。这是「模型看不见自己工作台」的直接成因。
2. **XLSX 的 L2**——不是简陋，是**根本不存在**，却返回「通过」。这是最危险的一处，因为它会主动误导模型。
3. **人机锁**——75 行、4 个事件、单一闸口、可锁死，与「反幽灵操控」的承诺不匹配。
4. **提示词包** ——6 行，明显低于同仓 `format/html.md`(27) / `craft/editorial_design.md`(24) 的标准。
5. **Spotlight**——描边框级别，离「导览」还有遮罩/遮挡/多步的差距。

**已经扎实、不该推倒重来的部分：**

1. **`SYS-UI-BRIDGE` 反向桥**——call_id 一次性通道 + turn_id 校验 + late-drop + cancel_all，配套 5 条失败路径单测，是全仓质量线以上的基础设施。
2. **SM-AG-05 状态机**——10 态、6 条红线单测、真实接入回合循环，且与四格式 `needsSelfHeal` 分工清晰不打架。这块设计是对的。
3. **L2 的 DOCX 探针**——跨页缝 96px 出血修正、表元去重、行内 span 穿透、页码归属，这些是真刀真枪踩过坑的工程，不是纸面闭环。
4. **L3 的捕获补偿链**——zoom viewBox 归一化、伪元素物化、计算样式内联、跨源 fetch 兜底，思路正确且实现完整。
5. **离屏渲染器的生命周期**——懒启动/就绪超时/串行槽/空闲回收/主窗口联动，且不支持格式时显式报错而非截空白图，判断是对的。

**一句话总评**：EMB 的**底座与状态机是 L3 水准，感知纵深与人机锁是 L1 水准，XLSX 侧存在 P0 级假绿**。问题不在"纸面闭环"，而在**感知层偷工 + 覆盖不均**——最该补的是 L1 信息量与 XLSX 可审计性，最不该动的是桥接底座与 SM-AG-05。
