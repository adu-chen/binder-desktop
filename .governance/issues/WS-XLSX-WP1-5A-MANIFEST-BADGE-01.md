---
文档编号：WS-XLSX-WP1-5A-MANIFEST-BADGE-01
文档状态：A
负责模块：WS
文档职责：XLSX Phase 1 零冲突前置单（WP-1.5a-WS）——修复 FileTree 侧边栏红标双算（1+1=2）、父目录重命名与 Agent 资源计划操作同步 xlsx_manifest.json
上游约束：BR-WS-DATA-004、A-SYS-I-P-05、XLSX 全栈升级总方案 v1.2
直接承接：.governance/scopes/WS-XLSX-WP1-5A-MANIFEST-BADGE-01.json 与 listing.rs、operation.rs、FileTree.tsx、WorkspaceUI.test.tsx
使用边界：仅修改上述 4 个 WS 文件与本单 2 个治理文件，保持 WS 前端测试基线 59 条不变
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：WS-XLSX-WP1-5A-MANIFEST-BADGE-01

## 1. 用户可见症状
1. 当 XLSX 提案既存在于内存 `xlsxProposalCounts` 又同步进统一 `deStore` `diffs` 时，左侧文件树把两者直接累加，导致 1 条提案显示红标 `2`。
2. 通过 Agent 资源计划重命名/移动/删除可编辑 `.xlsx` 或其父目录时，`workspace/operation.rs` 仅同步了 `bdocx_manifest.json`，遗漏了 `xlsx_manifest.json`，且 `update_xlsx_for_rename` 未处理父目录前缀重命名，导致可编辑工作簿意外退化为只读原件或残留陈旧记录。

## 2. 入口点
- `src/components/ws/FileTree.tsx`（`pendingCount` 聚合）
- `src-tauri/src/workspace/listing.rs::update_xlsx_for_rename`
- `src-tauri/src/workspace/operation.rs`（`RenameResource`/`MoveResource`/`DeleteResource`/`DiscardCreatedResource` 与补偿分支）

## 3. 相关规则
- `BR-WS-DATA-004`、`X-FORBID-007`

## 4. 相关链路
`WS-SAVE`、`WS-FS`

## 5. 生产者块
- `src-tauri/src/workspace/listing.rs`、`src-tauri/src/workspace/operation.rs`、`src/components/ws/FileTree.tsx`

## 6. 消费者块
- `FileTreeNode` 徽标投影、`is_editable_xlsx` 身份判权、`ed::xlsx_session`

## 7. 路径上的空规则块
- 无。

## 8. boundary 假设
- `FileTree` 对同一路径上的 sheet 类 pending diff 与 `xlsxProposalCounts` 取去重最大值（`Math.max`）再叠加非 sheet 类 diff，避免双重计数同时兼容无头未同步前场景；
- `update_xlsx_for_rename` 同时支持单文件重命名与父目录前缀重命名，原件重命名绝不提升为可编辑产物。

## 9. 运行时假设
- 无。

## 10. 疑似不变量破坏
- 无。

## 11. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/components/ws/WorkspaceUI.test.tsx src/services/workspaceRuntime.test.ts`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib workspace::`
- `npm run test:governance`、`npm run governance:audit`

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 建单启动 WP-1.5a-WS：修复 FileTree 红标双算、父目录重命名与资源计划 xlsx_manifest 同步 |
