---
文档编号：ENT-WAVE4-FIX-01
文档状态：A
负责模块：ENT
文档职责：Wave 4 ENT 模块 L3 公开模型目录快照持久化与冷启动预热 Issue Trace
上游约束：A-AG-M-T-01_代理技术设计.md（BR-AG-DATA-019）、A-SYS-I-P-03_云接口契约.md、ADU.md、ADP.md
直接承接：.governance/scopes/ENT-WAVE4-FIX-01.json 与 src-tauri/src/ent/{gateway,commands}.rs
使用边界：仅覆盖 `src-tauri/src/ent/gateway.rs` 与 `src-tauri/src/ent/commands.rs`，绝不落盘密钥或绕过订阅门禁
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：ENT-WAVE4-FIX-01

## 1. 用户可见症状
新建会话冷启动首轮未拉取 `/models` 时，后端 `MODEL_CATALOG_CACHE` 为空导致 `deepseek-v4-pro` 视觉能力跨会话抖动；原快照写入使用固定 pid 临时文件存在并发写盘竞态（W-5）。

## 2. 入口点
- `src-tauri/src/ent/gateway.rs::persist_model_catalog_snapshot` / `hydrate_model_catalog_from_snapshot` / `ensure_model_catalog_for`
- `src-tauri/src/ent/commands.rs::list_models`

## 3. 相关规则
- `BR-AG-DATA-019`、`BR-ENT-STATE-001`、`X-FORBID-001`、`X-FORBID-002`

## 4. 相关链路
`AG-MODEL-CATALOG`

## 5. 生产者块
- `BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-008` 位于 `src-tauri/src/ent/gateway.rs::persist_model_catalog_snapshot`（本次补齐 `@GOV`）
- `BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-003` 位于 `src-tauri/src/ent/gateway.rs::hydrate_model_catalog_from_snapshot`（本次补齐 `@GOV`）
- `src-tauri/src/ent/gateway.rs::ensure_model_catalog_for`

## 6. 消费者块
- `BR-AG-DATA-019-QUERY-AG-AG-MODEL-CATALOG-003` 位于 `src-tauri/src/ag/vision_tools.rs`
- `src-tauri/src/ag/turn_runtime.rs`

## 7. 路径上的空规则块
- 路径上未发现未分类的 `rules: []` `@GOV` 块。

## 8. boundary 假设
- 快照仅含 `/models` 公开元数据，不含任何密钥或订阅裁决；临时文件使用唯一 UUID 路径原子 rename 消除同进程竞态。

## 9. 运行时假设
- 本地快照回灌仅补充缓存缺失条目，不覆盖本进程实时同步的网关目录。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险；已补齐 `persist_model_catalog_snapshot` 与 `hydrate_model_catalog_from_snapshot` `@GOV`。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ent::gateway::`、`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::vision_tools::`
- 治理：`npm run governance:generate`、`npm run test:governance`、`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/ENT-WAVE4-FIX-01.json`（4 个文件）。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-07 | v1.0 | 按 ADU §6.2 补建 ENT 模块 Wave 4 独立 Issue Trace |
