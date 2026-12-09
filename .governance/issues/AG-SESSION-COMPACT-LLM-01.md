# Issue Trace: AG-SESSION-COMPACT-LLM-01

- **Task ID**: `AG-SESSION-COMPACT-LLM-01`
- **Owner**: AG（代理会话内核）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类派单：真机手动「整理压缩」后第 4–6 轮与 Assistant 分析结论丢失；同日批准追加 `src-tauri/src/ipc/system_tests.rs` 与 `A-SYS-I-P-02_IPC协议.md` 用于登记异步直调命令。
- **状态**: 执行中，`confirmation: YES`。

## 1. 根因

`route_compact_session` 在同步 dispatch 内调用 `deterministic_summary()`：不发 LLM、仅取前 3 条用户消息、丢弃 assistant、`covered_through_turn_id` 覆盖到最后一轮（零尾部保留）、二次压缩覆写旧摘要。

## 2. 方案

1. 新增异步直调命令 `ag_compact_session`（lib.rs generate_handler 注册，白名单与 §3.1 同步登记）。
2. 复用 `compaction.rs` 6 段摘要提示词与 `AiGatewayLlmAdapter`，将「既有 summary_md + 检查点后待压缩回合（user + assistant）」增量合并。
3. 尾部保留最近 2 轮：未压缩回合 > 2 时仅折叠更早回合；≤ 2 时全部折叠（契约写死）。
4. LLM 失败/离线/无模型时降级为修复版确定性摘要（合并旧摘要、覆盖全部待压缩回合、摘录每轮 user+assistant），返回 `mode` 与 `preservedTailTurns`，前端文案诚实区分。
5. UI 消息流不清空；冷启动前缀拓扑与 L2 压缩一致；fork 复用检查点逻辑不变。

## 3. 验收

- `cargo test --lib -- ag::`（新增 6 轮保留/二次合并/降级三组单测）
- `npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts`
- `npx tsc --noEmit`、`npm run governance:audit`、`npm run test:governance`

## 4. 执行记录（2026-12-09）

- 新增 `ag::history_routes::ag_compact_session`（异步 Tauri command，`lib.rs` generate_handler 注册；白名单与 A-SYS-I-P-02 §3.1 同步登记）。
- `select_manual_compaction_turns`：未压缩 >2 轮折叠更早回合、尾部保留最近 2 轮；≤2 轮全部折叠（契约单测写死）。
- `build_manual_compaction_messages`：既有 `summary_md` + 待压缩回合完整 user/assistant（单条上限 4000 字）→ `WRITING_COMPACTION_SYSTEM_PROMPT` 6 段摘要，经 `AiGatewayLlmAdapter`（ENT/BYOK 链路）调用。
- `resolve_manual_summary`：成功 `mode="llm"`；空/失败/离线/未选模型降级为修复版确定性摘要（合并旧摘要、覆盖全部待压缩回合、逐轮摘录 user+assistant），`mode="deterministic_fallback"`。
- 响应新增 `mode`、`preservedTailTurns`；无可压缩回合返回 `mode="noop"`（不伪造摘要）。
- 前端 `compactSession(sessionId, {provider, model})` 改走 `invoke("ag_compact_session")`，Composer 传入当前模型、压缩中显示「正在整理摘要…」、完成按 `mode` 显示「AI 摘要 / 离线摘要」。
- 浮窗路径保持既有 `dispatchFloatAction` 桥接兼容（浮窗动作协议未扩展，走 legacy 同步路由，返回确定性摘要）。
- 测试：`ag::` 含 4 条新单测（6 轮尾部保留、二次增量合并、≤2 轮全折叠、失败降级）；前端 +4 用例（传参、AI/离线标签、invoke 契约）。

## 5. 验证结果

| 命令 | 结果 |
|---|---|
| `cargo test --lib -- ag:: direct_tauri_commands_match_reviewed_sys_allowlist` | **539 passed / 0 failed** |
| `npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts` | **228 passed** |
| `npx tsc --noEmit` | **0 error** |
| `npm run governance:audit` | **passed** |
| `npm run test:governance` | **49 passed，findings: []** |

## 6. 未决 / 说明

1. 浮窗（isFloating）路径仍经 `dispatchFloatAction` → 旧同步路由，得到确定性摘要而非 LLM；扩桥接参数需改 `agentFloatBridge.ts`（不在本单 Scope），留待后续。
2. 本单为绿 `test:governance` 同步更新 AG 前端用例基线 257→261，并将 `scripts/test_governance.test.mjs`、`ADUS` 纳入 Scope（必要基线/生成物维护，按既有先例）。
