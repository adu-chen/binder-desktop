---
文档编号：SYS-AG-SESSION-FOUNDATION-01
文档状态：A
负责模块：SYS
文档职责：无限会话与会话分支（Session Fork）的 Wave 0 系统底座契约与 workspace.db v31 Schema 冻结
上游约束：A-SYS-I-P-01_数据结构定义.md（BR-SYS-DATA-002 / BR-SYS-PERSIST-001 / BR-SYS-STATE-008）、A-SYS-I-P-02_IPC协议.md（§3 双轨 IPC 准入）、A-SYS-I-P-08_跨模块开发契约与协作协议.md
直接承接：AG-SESSION-INFINITY-01（单 1：AG 内核闭环）、AG-SESSION-UX-FORK-01（单 2：AG 体验与分支）
使用边界：仅冻结共享数据结构契约与 SQLite v31 迁移；不修改任何 AG/AST/ED 业务代码
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：SYS-AG-SESSION-FOUNDATION-01

## 1. 背景与 Wave 0 锁定决议

基于 2026-12-08 人类裁决，Binder Agent 会话能力升级确立四项产品铁律：
1. **无限会话、零上限感知**：单会话无轮次/窗口天花板，禁止“即将到达上限 / 请切换窗口”类焦虑预警。
2. **上下文大小冷静可见 + 按需手动压缩**：展示当前上下文占用体积，允许用户主动触发「整理压缩」。
3. **无感自适应自动压缩**：按真实运行态静默滚动压缩并守护 KV-Cache，过期噪音退出 Model View（UI 日志 100% 保留）。
4. **会话分支（Session Fork）而非接替淘汰**：带摘要创建分支会话用于探索分支方向，原会话保持原样继续使用。

同时锁定两项架构边界：
- **严格解耦 `AST` 长期记忆库**：`agent_session_checkpoints` 严禁自动同步写入 `memory_entries` / `user_memory_entries`。
- **严守 `BR-SYS-STATE-008`**：重启后 `mark_all_stale_as_interrupted()` 保持不自动偷跑；仅在用户显式点击「继续任务」时由 `begin_resume_task_run` 拼装完整确定性续跑包。

## 2. 本单交付范围（Wave 0）

1. **`docs/01_modules/SYS/A-SYS-I-P-01_数据结构定义.md`（v1.29）**
   - §3 新增 `AgentSessionCheckpoint` 控制态基线契约，扩展 `AgentSession` 可选分支谱系字段 `parent_session_id`、`forked_from_turn_id`。
   - §4 新增 `agent_session_checkpoints` 控制态扩展表与 `agent_sessions` 分支列定义。
2. **`src-tauri/src/db/mod.rs`（Schema v31）**
   - 追加 `Migration { version: 31 }`：创建 `agent_session_checkpoints` 及索引 `idx_agent_session_checkpoints_ws`；为 `agent_sessions` 追加可空列 `parent_session_id`、`forked_from_turn_id`。
   - 新增单测 `migration_v31_adds_session_checkpoints_and_fork_lineage`（验证 v30→v31 升级、幂等性、旧会话保留及检查点读写）。
3. **IPC 轨道裁决（复核 `A-SYS-I-P-02 §3.1`）**
   - `ag.compact_session` 与 `ag.fork_session` 属常规业务 RPC，统一走 `dispatch` + `CommandRegistry` 轨道，**不得**新增直调 `#[tauri::command]`。
   - `session_context_budget` 作为加法事件复用既有 `AgTurnEvent` Channel（§5），不新增独立传输通道。
4. **向 AG 组发出并行开发治理单**
   - 单 1（内核闭环）：`.governance/scopes/AG-SESSION-INFINITY-01.json` + `.governance/issues/AG-SESSION-INFINITY-01.md`
   - 单 2（体验与分支）：`.governance/scopes/AG-SESSION-UX-FORK-01.json` + `.governance/issues/AG-SESSION-UX-FORK-01.md`

## 3. 验证门禁

- `npm run governance:generate`（刷新 ADUS）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- db::tests`
- `npm run governance:audit`
- `npm run test:governance`
