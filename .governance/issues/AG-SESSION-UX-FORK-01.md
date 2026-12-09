---
文档编号：AG-SESSION-UX-FORK-01
文档状态：A
负责模块：AG
文档职责：单 2（上下文可见性、手动压缩与会话分支 Session Fork）——ag.compact_session / ag.fork_session RPC、轻量上下文占用事件与 Composer 极简交互
上游约束：SYS-AG-SESSION-FOUNDATION-01（v31 Schema 与 A-SYS-I-P-01 §3/§4）、A-SYS-I-P-02 §3.1（常规 RPC 走 dispatch）、AG-SESSION-INFINITY-01（单 1 检查点内核）
直接承接：AG 组执行（与单 1 文件边界清晰：UI 组件可按契约先行开发，后端 RPC 复用单 1 检查点接口后合拢联调）
使用边界：仅覆盖手动压缩、会话分支与极简上下文大小显示；不改动自动压缩内核阈值、不碰 DB Schema、不碰 AST 记忆库
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-SESSION-UX-FORK-01（派发给 AG 工作组 · 单 2）

## 1. 任务目标与交互原则

在单 1「无限会话内核闭环」之上，为用户提供冷静透明的上下文控制权与**会话分支（Session Fork）**能力：
- **零上限焦虑**：仅冷静展示当前上下文大小（如 `34K` 或微型环形占比），不设硬上限阻断，不弹“即将满窗/请换窗”红警。
- **按需手动压缩**：用户可在任意节点（如完成一个子模块、准备切换子话题前）点击「整理压缩」，立即执行一次 L2 6 段摘要 + `PinnedRuntimeState` 落库，净化后续注意力。
- **会话分支（Session Fork）**：用户点击「创建分支」时，带当前会话摘要与锚点开启新会话标签并记录 `parent_session_id` / `forked_from_turn_id`；**原会话原封不动、继续无限对话**，新分支用于探索不同方向或拆出独立子任务。

## 2. 四项必做交付清单

### 2.1 常规 `dispatch` RPC：`ag.compact_session` 与 `ag.fork_session`（`history_routes.rs` / `lib.rs`）
遵循 `A-SYS-I-P-02 §3.1` 常规 RPC 轨道（在 `CommandRegistry` 与 `dispatch` 路由表成对登记，**不新增直调 `#[tauri::command]`**）：
1. **`ag.compact_session`**
   - 入参：`{ sessionId: string, modelId?: string }`
   - 行为：校验会话当前无运行中回合（运行中返回明确 retriable 提示，不强拆流）；将当前检查点之后未压缩的历史轮次经既有 `compaction.rs` 6 段摘要算法 + `PinnedRuntimeState` 归并生成新检查点并落库；返回 `{ checkpoint, beforeTokens, afterTokens, compactionCount }`。
2. **`ag.fork_session`**
   - 入参：`{ sourceSessionId: string, title?: string }`
   - 行为：读取 `sourceSessionId` 最新 `AgentSessionCheckpoint`（若尚无检查点或存在较多未压缩增量轮次，即时生成一次轻量 6 段摘要 + `PinnedRuntimeState`）；在 `agent_sessions` 新建子会话记录，写入 `parent_session_id = sourceSessionId`、`forked_from_turn_id = latest_turn_id`；将生成的检查点写入新会话的 `agent_session_checkpoints` 行；**绝对不归档、不修改原会话**；返回新 `AgentSessionRecord` 与摘要预览。

### 2.2 轻量上下文占用事件（`turn_events.rs` / `agService.ts` / `agStore.ts`）
- 复用既有 `AgTurnEvent` Channel，新增轻量加法事件 `session_context_budget`：`{ sessionId, usedTokens, contextWindow, compactedCount, hasCheckpoint }`，在每轮 prompt 装配后与手动压缩完成后推送。
- `agStore.ts` 按 `sessionId` 记录最新预算快照，切会话或重启加载历史时保持独立不串线。

### 2.3 `Composer.tsx` 极简上下文指示器与操作浮层（`Composer.tsx` / `AgentPanel.tsx`）
- 在输入框工具栏边缘增加低调的上下文大小胶囊/微型环（显示如 `28.4K` 或占比，**无红色上限警告、无强提醒弹窗**）。
- 点击展开轻量浮层，提供两个明确动作：
  1. **整理压缩**：调用 `ag.compact_session`，展示压缩前后的体积变化与静默确认反馈（历史对话流完整保留，不清空界面）。
  2. **创建分支会话**：调用 `ag.fork_session`，自动切换到新分支标签，顶部/副标题轻量标示分支来源（可一键跳回原会话），原会话保持活跃可用。

### 2.4 `TaskRunDock.tsx` 续跑提示对齐
- 中断任务（`status === 'interrupted'`）仍由用户手动点击「继续任务」触发（严守 `BR-SYS-STATE-008`），在续跑按钮旁清晰呈现将自动带入的计划进度与未决变更摘要。

## 3. 并行协作说明（与单 1 的文件切分）

- **单 1 与单 2 唯一交汇文件**：`src/services/agService.ts`。
  - 建议单 1 先行完成 `agService.ts` 的 `.slice(-30)` 移除与检查点内核，单 2 随后在 `agService.ts` 追加 `compactSession` / `forkSession` 与 `session_context_budget` 监听；
  - 若 AG 组双人并行，单 2 可先完成 `Composer.tsx` / `AgentPanel.tsx` / `agStore.ts` / `AgentUI.test.tsx` 的 UI 与状态层开发，待单 1 合入后再接 `history_routes.rs` 与 `agService.ts`。

## 3.1 执行记录（2026-12-09 实跑，未提交）

- RPC：`route_compact_session` / `route_fork_session` 走 dispatch + CommandRegistry（双向登记，无新增直调 command）；
  手动压缩为确定性 6 段摘要（dispatch 同步语义内不发起 LLM 调用），fork 复制最新检查点并写谱系，原会话零修改。
- 事件：`ipc::AgTurnEventPayload::SessionContextBudget`（`session_context_budget`）由 `turn_tool_loop` 每轮装配后发射。
- 前端：`agStore.contextBudgets` 按会话隔离；`agService` 监听事件并新增 `compactSession` / `forkSession`；
  Composer 增加冷静胶囊（`34.2K` 或「上下文」，无上限红警/不阻断发送）与「整理压缩 / 创建分支」浮层；
  AgentUI 补 3 用例；AgentPanel 标签增加「分支」徽标并支持一键跳回原会话；TaskRunDock 中断文案明示续跑将带入的内容。

验证：cargo check 0 warning；bijective/allowlist 2/2；AG 前端 245/245；tsc 0 error；
test:governance 35/35 findings:[]；governance:audit passed（AG 前端测试基线 251→254 已同批更新）。

## 4. 验收与自检门禁

- Rust 测试：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::history_routes dispatch_registry_and_route_table_are_bijective direct_tauri_commands_match_reviewed_sys_allowlist`
- 前端测试：`npm run test:related -- --files src/components/ag/Composer.tsx src/components/ag/TaskRunDock.tsx src/store/agStore.ts`（含 `AgentUI.test.tsx` 新增用例：上下文胶囊无红警、手动压缩不清空消息流、创建分支后原会话保留且新分支带谱系标识）
- 治理审计：`npm run governance:audit` + `npm run test:governance`
- 完成后保持未提交状态，汇报 Runtime Report 等待 SYS 复核。
