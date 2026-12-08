# Issue Trace — AG-PPTX-PPT1-3-FIRSTCLASS-01

- **task_id**: `AG-PPTX-PPT1-3-FIRSTCLASS-01`
- **task_type**: `CODE_CHANGE`
- **owner_module**: `AG`
- **depends_on**: `65d99161`（`DOC-PPTX-PPT1-3-INSPECT-DIAG-01` + `DOC-PPTX-PPT2-1-LAYOUT-CHART-OOXML-01`）

## 变更摘要

1. 新增 `src-tauri/src/ag/pptx_ude_tools.rs`，导出 `pptx_op_catalog` / `pptx_inspect` / `pptx_edit` 三原语 OpenAI function-calling schema，以及直连 `crate::doc::pptx_agent::{exec_pptx_op_catalog, exec_pptx_inspect}` 的薄适配器与单元测试。
2. `src-tauri/src/ag/{mod,tool_platform,tool_registry,tool_exec,turn_loop_batch,turn_tool_dispatch}.rs`：
   - 注册三工具至静态真值 `TOOLS`、`tool_platform`、`allowed_tools`、`validate_tool_call`、`tool_definitions_json`、`is_parallel_read_prefetch_safe`（`pptx_inspect` 依赖 `AppState` 排除并发预取，`pptx_op_catalog` 纯只读并发安全）。
   - `turn_loop_batch.rs` 接入 `pptx_inspect` 只读执行；`turn_tool_dispatch.rs` 让 `pptx_edit` 与兼容别名 `propose_edit(operation="slide_ops")` 共用同一条 `ExplicitEditTargetSet` 门禁、多批累加草稿（默认 `finalize=false`）、L1 自愈诊断（`end_after_diff = !needsSelfHeal`）与双事件广播链路（兼容 `relPath/path` 与 `ops/operations`）。
   - `tool_exec.rs` 将 `pptx_edit` 纳入 `ProposalCreated` 回执归类、`pptx_inspect` 纳入读证记录。
3. 升级 `src-tauri/resources/prompts/format/pptx.md` 与 `src-tauri/src/ag/prompts.rs`，明确推荐 `pptx_op_catalog` / `pptx_inspect` / `pptx_edit` 一等原语、版式建页、多批编排与 `needsSelfHeal` 自愈闭环。

## 与并行组零冲突确认

未触碰 `SYS-HTML-1-1-FOUNDATION-01`（`prv/routes.rs` / `workspace/routes.rs` / `ui_bridge.rs` / 前端）、Excel 组（`xlsx_edit_tools.rs` / `native_xlsx/*`）、PPTX 专组未提交文件（`PptxEditor.tsx` / `SlideshowOverlay.tsx`）、HTML 专组文件。
