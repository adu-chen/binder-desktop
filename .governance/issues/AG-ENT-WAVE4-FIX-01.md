---
文档编号：AG-ENT-WAVE4-FIX-01
文档状态：A
负责模块：AG、ENT
文档职责：Wave 4 AG + ENT 收尾修复（A1 L2 压缩重置 docx_op_catalog 去重、A3 SM-AG-05 仅对 error 级问题强制返工、F2 消除 deepseek-v4-pro 跨会话冷启动视觉能力抖动、A2 压缩收尾空转 update_plan 轮次）Issue Trace
上游约束：A-SYS-I-P-08_跨模块开发契约与协作协议.md、A-AG-M-T-01_代理技术设计.md、A-AG-M-S-01_代理状态机设计.md、A-AG-I-P-01_代理接口协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-ENT-WAVE4-FIX-01.json 与 AG/ENT 源码、提示词与单测
使用边界：严格限定于 AG 与 ENT 管辖文件，严禁触碰 SYS（含 uiAgentBridge.ts / layoutAuditProbe.ts）/ DE / ED / DOC / WS / CORE 文件
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-ENT-WAVE4-FIX-01

## 1. 用户可见症状
1. **[P1 / A1]** L2 上下文压缩生效并折叠早期工具历史后，模型再次查询被压掉的 `docx_op_catalog` 域仍收到 `deduplicated: true`，导致无法重新取回算子规格的死锁。
2. **[P2 / A3]** `ui_audit_layout` 回执仅含非阻断 `warning`（0 条 `error`）时，`SM-AG-05` 仍按 `totalIssues > 0` 触发 `LayoutIssuesFound → RefiningProposal` 强制返工。
3. **[P1 / F2]** 新建会话冷启动首轮未打开模型菜单时，后端 `MODEL_CATALOG_CACHE` 为空导致 `cached_model_descriptor("deepseek", "deepseek-v4-pro")` 返回 `None` → `resolve_vision_support` 落到 `Unknown` → `supports_vision` 乐观返回 `true`，与拉取过 `/models` 后的会话（`Unsupported → false`）产生跨会话抖动。
4. **[P1 / A2]** DOCX 排版收尾阶段，模型常在验收后单独空耗 1 轮仅调用 `update_plan`。

## 2. 入口点
- `src-tauri/src/ag/turn_loop_budget.rs`（L2 压缩成功路径）
- `src-tauri/src/ag/turn_loop_batch.rs`（`docx_op_catalog` 去重逻辑、`ui_audit_layout` → `SM-AG-05` 转移裁决）
- `src-tauri/src/ent/gateway.rs`、`src-tauri/src/ent/commands.rs`（L3 模型目录快照持久化/预热与冷启动缓存收敛）
- `src-tauri/src/ag/turn_runtime.rs`、`src-tauri/src/ag/vision_tools.rs`、`src/services/agService.ts`（回合初始化预热 L3 目录与 `modelDescriptor` 兜底透传）
- `src-tauri/resources/skills/sop/editorial-docx.md`、`src-tauri/resources/prompts/format/docx.md`（收尾并发 `update_plan` 约束）

## 3. 相关规则
- `BR-AG-STATE-006`（`SM-AG-05` 排版视觉自检状态机）
- `BR-AG-DATA-019`（`TERM-AG-031` `ModalitySupport` 四层解析，禁止按 provider 硬编码禁用）
- `BR-AG-DATA-002` / `BR-ENT-VERIFY-001`（上下文压缩预算与门禁前置）
- `BR-AG-DATA-018`（SOP / Prompt Pack 预算与合规）
- 跨模块契约：`A-SYS-I-P-08` C0 / C1 / C2 / C4

## 4. 相关链路
`AG-TURN` → `AG-TOOL` / `AG-VISUAL-WORKBENCH` / `AG-MODEL-CATALOG`

## 5. 生产者块
- `src-tauri/src/ent/gateway.rs`：`ensure_model_catalog_for`（新增 `BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007`）、快照读写与 `seed_model_descriptor_if_absent`
- `src-tauri/src/ag/turn_loop_budget.rs`：`run_llm_compaction` 成功分支重置 `docx_op_catalog` 去重缓存
- `src-tauri/src/ag/turn_loop_batch.rs`：`exec_docx_op_catalog_with_dedup`、`reset_docx_catalog_dedup_cache`、`count_layout_audit_severities` / `apply_layout_audit_self_check_verdict`

## 6. 消费者块
- `src-tauri/src/ag/turn_runtime.rs`、`src-tauri/src/ag/vision_tools.rs`、`src-tauri/src/ent/commands.rs`、`src/services/agService.ts`

## 7. 路径上的空规则块
- 路径上新增的私有工具/解析辅助函数归既有 `BR-AG-STATE-006`、`BR-AG-DATA-019` 与 `BR-AG-DATA-002` 覆盖，不引入未分类 `rules: []` 块。

## 8. boundary 假设
- `ent-model-catalog-cache.json` 仅持久化 `/models` 返回的公开 `PresetModel` 元数据（不含密钥、不含门禁裁决结果，满足 `X-FORBID-001` / `X-FORBID-002`）。
- `ag_start_turn` 新增可选参数 `model_descriptor: Option<PresetModel>` 向后兼容既有调用方；仅在后端 L3 目录仍未命中 `(provider, model)` 时以 `seed_model_descriptor_if_absent` 兜底，不覆盖已同步的实时网关目录，也不破坏 `L2/L4 > L3` 优先级（`BR-AG-DATA-019`）。
- `SM-AG-05` 仅将 `issues[]` 中 `severity == "error"` 视为阻断级缺陷；仅有 `warning` 时走 `LayoutClean → CheckPassed` 且完整保留 `issues[]` 给模型参考。

## 9. 运行时假设
- 回合初始化预热 `/models` 设置短超时（2 秒）且失败静默降级，不阻塞离线或慢网关回合。
- 单元测试通过 `#[cfg(test)]` 线程局部隔离目录缓存，避免跨用例污染进程级 `MODEL_CATALOG_CACHE` 或读写真实用户目录。

## 10. 疑似不变量破坏
- 严禁在 `vision_tools.rs::resolve_vision_support` 中重新引入按 `provider` 名称硬编码禁用视觉（`BR-AG-DATA-019`）；稳定性必须由 L3 目录预热（持久化快照 / 网关 `/models` / 前端同步 `modelDescriptor`）闭环实现。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag:: -- --test-threads=1`、`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::`
- TypeScript / 前端：`npx tsc --noEmit`、`npx vitest run src/services/agRuntime.test.ts`
- 治理：`npm run test:plan -- --files ...`、`npm run test:related -- --files ...`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-ENT-WAVE4-FIX-01.json` 中 `allowed_files`。
- 禁止修改的文件：所有 SYS / DE / ED / DOC / WS / CORE 管辖文件（特别禁碰 `src/services/uiAgentBridge.ts`、`src/services/layoutAuditProbe.ts`）。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 初版（Wave 4 AG + ENT 收尾修复 Issue Trace） |
