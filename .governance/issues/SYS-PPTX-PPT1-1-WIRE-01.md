# Issue Trace — SYS-PPTX-PPT1-1-WIRE-01

1. **任务编号**：`SYS-PPTX-PPT1-1-WIRE-01`（承接已提交的 `PPT-1.1` `7a6b9dec`，完成 SYS 跨模块合龙，与 PPTX 专组即将开展的 `PPT-1.3`/`PPT-1.4b` 及 XLSX 升级零文件重叠）
2. **改动内容**：
   - `src-tauri/src/lib.rs`：注册并分发 `doc.pptx_list_dirty_sessions` 路由至 `doc::pptx_routes::route_pptx_list_dirty_sessions`；
   - `src-tauri/src/ag/turn_tool_dispatch.rs`：`propose_edit(operation="slide_ops")` 补齐 `ExplicitEditTargetSet` 强校验、透传 `chatSessionId`/`taskRunId` 写入 SQLite `pending_diffs` Migration v27 三列、解析 `PptxProposalReceipt` 推入 `diff_events` 与 `!needsSelfHeal` 自愈门禁，并双广播 `binder:pptx-proposals-changed` 与 `binder:pptx-session-changed`；
   - `src/services/edService.ts`：`performSaveAll` 拉取 `doc.pptx_list_dirty_sessions` 兜底保存无头/后台脏 PPTX 会话（无 `.pptx` 工作区零冗余 IPC）；
   - `src/services/deService.ts`：PPTX 裁决接入 `binder:pptx-proposals-changed` 与 `binder:pptx-session-changed` 局部刷新事件（仅 `fullReloadNeeded` 时回退 `binder:doc-restored`）。
3. **验证计划**：`npx tsc --noEmit`、`npx vitest run src/services/edRuntime.test.ts src/services/deRuntime.test.ts`、`cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::turn_tool_dispatch doc::pptx_`、`npm run governance:audit`。
