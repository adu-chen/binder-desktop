# Issue Trace — PPT-1.2 & PPT-1.4a SYS 契约组零冲突前置（汇总索引）

1. **任务集群**：`WS-PPTX-PPT1-2A-MANIFEST-01` / `SYS-PPTX-PPT1-2B-FORMATS-01` / `AG-PPTX-PPT1-2C-CREATE-REGISTER-01` / `DE-PPTX-PPT1-2D-ANCHOR-FIX-01` / `ED-PPTX-PPT1-4A-KEEPALIVE-HEADLESS-01`
2. **依据规划**：《Binder PPTX 全栈升级总规划（v1.0）》已获人类审批，锁定 4 项架构决策（D1 `.binder/pptx_manifest.json`、D2 一等工具链、D3 可屏蔽事务日志+Keep-Alive、D4 审计报告归档）。
3. **本批交付（与并行 XLSX 升级及 PPTX 专组 `PPT-1.1` 零文件重叠）**：
   - `WS`：新增 `.binder/pptx_manifest.json`（`register_editable_pptx`/`is_editable_pptx`/`update_pptx_for_rename` 支持目录前缀迁移/`cleanup_pptx_under`），`ws.list_docs` 透出 `isEditablePptx`，接入 `operation.rs`、`wsService`/`wsStore`/`docService`/`FileTree`/`FileTreeNode`；
   - `SYS`：`fileFormats.ts` 为 `pptx` 启用 `editableByRegistration: true`（去除 `hostOnlyInDraftForm`），登记 `.pptm`/`.ppsx`/`.potx` 只读预览；
   - `AG`：`doc.create_pptx` 写盘前经 `validate_pptx_bytes` 硬校验并调用 `register_editable_pptx` 登记自然文件名可编辑身份；
   - `DE`：`de/routes.rs` 修复 `default_pptx_anchor` 按数组解析 `pptx_review_ops.ops_json` 及嵌套 `refId`/`slidePart` 提取真实 `slideIndex` 与 `shapeId`；
   - `ED/Shell`：`Workbench.tsx` 为 `PptxEditor` 接入 `data-pptx-keepalive`（LRU=3 + 活动/脏标签常驻，根治 P0-1）；`edService.ts` 开启 `bpptx` `supportsHeadless: true`、`clearSession` 关闭 Rust 会话消除泄漏、`ensureHeadlessSession` 接管可编辑 PPTX。
4. **验证计划**：`npx tsc --noEmit`、受影响前端测试套件、受影响 Rust 测试套件、`npm run test:governance`、`npm run governance:audit`。
