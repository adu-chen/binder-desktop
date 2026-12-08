# Issue Trace — DOC-PPTX-PPT1-1-SESSION-JOURNAL-01（PPT-1.1 会话单源 + 可屏蔽事务日志）

1. **任务集群**：`DOC-PPTX-PPT1-1-SESSION-JOURNAL-01`，对应《Binder PPTX 全栈升级总规划（v1.0）》工作包 **PPT-1.1**，一次性清零审计 P0-1/P0-2/P0-3/P0-4/P0-5/P0-8 的后端根因。
2. **依据**：`docs/research/binder-pptx-fullstack-audit-2026-12-07.md`（基线 `ceb00b5d`）与已获人类批准的 4 项架构决策（D1 manifest 身份 / D2 一等工具链 / D3 可屏蔽事务日志 + Keep-Alive / D4 审计归档）。
3. **现状事实（审计证据）**：
   - `Session` 仅 `undo_stack: Vec<Package>`，无 origin/journal，拒绝按整回合字节恢复（`pptx_agent.rs:855-885`）；
   - ⌘S 全量把 pending 卡置 `accepted/saved`（`pptx_agent.rs:213-235`）；
   - Agent 后台 accept 裸 `fs::write`，绕过 `validate_pptx_bytes`（`pptx_agent.rs:904-935`）；
   - `execute_ag_slide_ops` 的 `finalize` 缺省 `true`，首批即封口（`:1377-1380`）；
   - 会话按 `session_id` 索引，保存用活动工作区解析路径且不比对 `workspace_id`（`pptx_routes.rs:1398`）。
4. **SYS 前置（本单依赖、不修改其文件）**：`crate::workspace::listing::{is_editable_pptx, register_editable_pptx, update_pptx_baseline}`、`Workbench.tsx` `data-pptx-keepalive`、`doc.create_pptx` 校验登记、Migration v27 三归属列，均已就绪（并行 Scope `SYS-PPTX-PPT1-2-FOUNDATION-01`）。
5. **本单变更范围**：
   - `pptx_session.rs` → `pptx_session/{mod,types,package,journal,text_ops,shape_media,table_chart,slide_lifecycle,projection,tests}.rs` 机械拆分 + 零行为回归；
   - 会话索引改为 `(workspace_id, normalized_rel_path)`，`session_id` 保留兼容映射；`open_session` 支持复用脏会话、`readOnly`、`forceReload`、`discardUnsaved`；
   - 新增可屏蔽事务日志 `origin_bytes + journal + undo_cursor + tombstoned`，单卡 Reject 走重放、保存按「实际活跃」接受；
   - 新增 `route_pptx_list_dirty_sessions`；
   - 废除 Agent 后台裸写，统一 `is_editable_pptx → base_sha256 → validate_pptx_bytes → 原子写 → 时间线 → update_pptx_baseline`；
   - `finalize` 默认 `false` + 冻结 `PptxProposalReceipt` + v27 三列落库；
   - 4 处重建算子保留 `xmlns:*`/`flipH/flipV`；验证器补 rels 闭环、`sldId@id` 唯一性、畸形结构显式报错。
6. **不做**：不新增 SQLite Migration 版本号；不改 `lib.rs`/`de/routes.rs`/`ag/*`/`workspace/*`/前端文件（由 SYS 契约组合龙）；不触碰 XLSX/Sheet 任何文件。
7. **静态定义影响**：不新增/修改 RULE / CHAIN / CONSTRAINT / TERM；新增导出符号仅为模块拆分与 `pub(crate)` 内核入口，不构成业务规则变化。
8. **风险与缓解**：拆分巨石可能引入可见性/导入回归 —— 以 45 个既有 Rust 测试 + 6 个新增回归用例为闸门；日志重放可能改变撤销语义 —— 保留 `undo/redo` 外部契约与 `undoDepth/redoDepth` 字段。
9. **验收**：`cargo test --manifest-path src-tauri/Cargo.toml --lib -- doc::pptx_` 全量通过；6 项新增场景见任务单 §3。
10. **Scope Lock**：见 `.governance/scopes/DOC-PPTX-PPT1-1-SESSION-JOURNAL-01.json`；`forbidden_files` 命中即停。
11. **回滚**：本单未提交；如需回滚，`git checkout -- src-tauri/src/doc/pptx_session.rs src-tauri/src/doc/pptx_routes.rs src-tauri/src/doc/pptx_agent.rs src-tauri/src/doc/pptx_validator.rs` 并删除新目录。
