# Issue Trace: AG-UDE-RECEIPT-SLIM-01

1. **问题摘要**：
   - **F2 [P0]**：`docx_edit`（`src-tauri/src/ag/docx_ude_tools.rs`）完成 SQLite `PendingDiff` 落盘后，直接将原始 `staged`（含供持久化用的 `preparedOperations` 及 65–72KB `_renderedSrc: "data:image/png;base64,..."`）整包序列化到模型可见回执，导致单条工具结果高达 ~72KB（~28K tokens），引发多轮 L2 压缩失忆与雪崩。
   - **A1 [P1]**：`src-tauri/src/ag/ui_tools.rs` 中 `DowngradeToLayoutAudit` 需确保自然语言不含 `（visual_attached: false）`（仅在 JSON 结构字段保留 `"visual_attached": false`），并在已知 `vision=false` 时明确提示模型本回合勿重复调用 `ui_capture_visual`。
2. **所属模块**：AG（`src-tauri/src/ag/docx_ude_tools.rs`、`src-tauri/src/ag/ui_tools.rs`）。
3. **涉及规则与链路**：
   - `AG-TOOL` / `BR-AG-DATA-018`（`exec_docx_edit` 试算/暂存与模型回执边界）
   - `AG-VISUAL-WORKBENCH` / `BR-AG-DATA-017`、`BR-AG-VERIFY-002`（`authorize_ui_tool` / `exec_ui_capture_visual` 纯文本模型诚实降级与协议字段不外泄）
4. **复现根因**：
   - `uiAgentBridge.ts` 必须在 `staged.preparedOperations` 中保留 `_renderedSrc` Base64 PNG，供 `docx_ude_tools.rs:788` 写入 SQLite `PendingDiff`。
   - `docx_ude_tools.rs:916` 落盘后未经克隆/裁剪，直接把原始 `"staged": staged` 拼入 `receipt` 返回模型；异常诊断路径（L703）亦可能透出原始 payload。
   - `ui_tools.rs` 降级提示未显式告知模型“本回合勿再次调用 `ui_capture_visual`”。
5. **修复方案**：
   - 在 `src-tauri/src/ag/docx_ude_tools.rs` 新增 `sanitize_staged_for_model_receipt` 与 `redact_image_data_uris_in_value` 及 `build_docx_edit_model_receipt`：克隆 `staged`，移除 `preparedOperations` / `prepared_operations`，并递归将任意 `data:image/...;base64,...` 替换为轻量占位 `[image_data_uri_omitted: NKB]`；严格仅用于模型可见回执与错误诊断，绝不触碰落盘 SQLite 的原始 `staged` / `effective_ops`。
   - 在 `src-tauri/src/ag/ui_tools.rs` 收口 `DowngradeToLayoutAudit.reason`（保持纯人话无 `visual_attached` 泄露，明确提示本回合勿再次调用 `ui_capture_visual`）与 `build_visual_capture_downgrade_meta`（保留 JSON `"visual_attached": false`，新增 `"do_not_retry_this_turn": true`）。
   - 在 `docx_ude_tools.rs` 补单测验证 72KB Base64 PNG 输入时，原始 `staged` 未被破坏，且模型回执 JSON 不含 `preparedOperations`、不含 `data:image/`、体积严格受控（`< 4096` 字节）；在 `ui_tools.rs` 补断言覆盖降级回执与防重复调用提示。
6. **边界与不变量**：
   - SQLite `PendingDiff` 落盘路径（`docx_ude_tools.rs:724-893`）必须继续消费完整的原始 `staged.preparedOperations`（含 `_renderedSrc`）。
   - 严禁修改 ED/SYS/GW/DE/WS/DOC 文件（严格遵守 C0 隔离）。
7. **影响范围**：仅限 `src-tauri/src/ag/docx_ude_tools.rs`、`src-tauri/src/ag/ui_tools.rs`。
8. **回滚策略**：回退本单两处 Rust 文件改动即可恢复原状，无 schema 或存储迁移。
9. **验证计划**：
   - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 ag::docx_ude_tools ag::ui_tools`
   - `cargo check --manifest-path src-tauri/Cargo.toml`
   - `npm run test:plan -- --files src-tauri/src/ag/docx_ude_tools.rs src-tauri/src/ag/ui_tools.rs`
   - `npm run governance:audit`
10. **未验证项（显式声明）**：G5 真实桌面端 Mermaid 插入 `docx_edit` 落盘后接受/拒绝 DiffCard 与端到端上下文 token 观测需重启桌面端实测。
11. **确认状态**：用户派单 `AG-UDE-RECEIPT-SLIM-01` 已明确授权实现与单测验收。
