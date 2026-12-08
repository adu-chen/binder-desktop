# Issue Trace — DOC-PPTX-PPT1-3-INSPECT-DIAG-01（PPT-1.3 后端读/目录/诊断内核）

1. **任务**：为 ag/ 一等工具提供纯净 Rust 入口：`exec_pptx_inspect`、`exec_pptx_op_catalog`、`inspect_pptx_session_diagnostics`，并把真实诊断/样本/sessionId 接入 `execute_ag_slide_ops` 回执。
2. **依据**：`binder-pptx-fullstack-audit-2026-12-07.md` P0-6（读模型缺版式/段落/表格/图表）、P1-5（诊断空转、needsSelfHeal 缺失）。
3. **范围**：仅 `pptx_session/*`（只读投影扩展）、`pptx_agent.rs`、`pptx_routes.rs`（仅移除 list_dirty 的 allow(dead_code)）与治理两件。
4. **禁止**：`ag/*`、`lib.rs`、`de/*`、任何 XLSX 文件、核心治理文件；一等工具注册由 SYS 后续对接。
5. **交付**：inspect 三 scope（deck_overview/slide_detail/layout_catalog，分页+字符预算）；op_catalog 40 种精确 schema/示例；5 类 L1 诊断；回执 hostDiagnostics/needsSelfHeal/samples/sessionId。
6. **验收**：`cargo test --lib -- doc::pptx_` 全绿 0 warning，新增单测覆盖三 scope、catalog、诊断（越界/重叠/溢出）。
7. **回滚**：未提交前 `git checkout -- src-tauri/src/doc/pptx_agent.rs ...`。
