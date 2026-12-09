# Issue Trace: AG-TASK-RESUME-FORK-01

- **Task ID**: `AG-TASK-RESUME-FORK-01`
- **Owner**: AG
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类派单（任务中断续跑、压缩状态冻结与分支尾部继承）；批准 ipc/mod.rs 的 RouteUpdated.sharedFacts 字段与编译器强制同步的 turn_tool_loop.rs 构造点。
- **状态**: 执行中，`confirmation: YES`。

## 1. 五个断层修复

1. `update_plan` 事件流权威：新增 `extract_latest_working_plan`（task_run/session 双模式，结构化 route_updated 不被空 steps 覆盖），续跑包与压缩事实优先使用；旧 `task_plan_steps` 仅兜底。
2. 续跑门禁：`begin_resume_task_run.has_progress` 增加「未完成工作计划」与「成功工具步数 > 0」；紧守 pending_decisions==0 与状态门禁。
3. 冻结态刷新：新增 `collect_pinned_runtime_state`（旧检查点底稿 + 计划/共享口径 + 锚点 + 磁盘存在性 + 重启作废提示）；两条压缩链路写库前重新冻结。
4. 磁盘现实对账：`build_resume_sections_with_disk_check` 新增 `[DISK REALITY CHECK]`，列出真实落盘文件与 `abnormal_exit` 作废 Diff；旧签名薄包装保留。
5. Fork 继承尾部：`route_fork_session` 以父检查点覆盖点为界，增量合并未压缩尾部回合（`compose_fork_summary`），并重新冻结子会话 pinned state；原会话零修改。

## 2. 数据与事件

- `PinnedRuntimeState` 追加 `shared_facts` / `disk_verified_paths` / `discarded_draft_note`（全部 `#[serde(default)]`；既有空对象与旧 JSON 零报错）。
- `AgTurnEventPayload::RouteUpdated` 追加 `shared_facts`（向后兼容可选）；`update_plan` 写入时透传。

## 3. 前端

- TaskRunDock 在 `interrupted` 且存在未完成步骤/既有进度时展示「继续未完成任务（已完成 X/Y 步）」；点击携带 `continuation.taskRunId` 调用既有 `startTurn` 显式续跑；初始化/切换会话绝不自动触发（BR-SYS-STATE-008）。

## 4. 测试

- Rust：仅有计划（无预览/锚点）可续跑且保留 4 步+sharedFacts；磁盘对账列出已落盘与作废草案；`collect_pinned_runtime_state` 冻结最新计划与共享口径；旧 `{"plan":[]}`/空 JSON 反序列化兼容；Fork 摘要合并旧摘要+尾部回合。
- 前端：中断任务按钮渲染、传参 `taskRunId`、初始化不自动续跑。

## 5. 验证（实跑）

| 命令 | 结果 |
|---|---|
| `cargo test --lib -- ag::` | **543 passed / 0 failed**（含本单 5 条新单测） |
| `npx vitest run src/components/ag/AgentUI.test.tsx src/services/agRuntime.test.ts` | **229 passed**（含显式续跑用例） |
| `npx tsc --noEmit` | **0 error** |
| `npm run test:governance` | **51 passed，findings: []**（AG 前端基线 261→262） |

## 6. 未决

- 外部并发改动（ED 服务文件、AST 记忆代码/文档）在提交时仍处于工作树，`governance:audit` 的 worktree ownership/ADUS 索引由其 Scope 收口；本单未触碰这些文件。
