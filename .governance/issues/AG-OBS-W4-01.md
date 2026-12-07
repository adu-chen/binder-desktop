---
文档编号：AG-OBS-W4-01
文档状态：A
负责模块：AG
文档职责：Wave 4 AG 观测日志集成测试 latest 软链隔离 Issue Trace
上游约束：A-AG-M-T-01_代理技术设计.md（BR-AG-OBS-002/003）、A-SYS-I-P-08_跨模块开发契约与协作协议.md、ADU.md、ADP.md
直接承接：.governance/scopes/AG-WAVE4-FIX-01.json 与 src-tauri/src/ag/dev_log.rs
使用边界：仅覆盖 `src-tauri/src/ag/dev_log.rs` 集成测试隔离 `latest` 软链（`scripts/dev_log.mjs` 归 `CORE-WAVE4-GOV-01`）
变更要求：范围扩展须走 ADP §3.3；完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：AG-OBS-W4-01

## 1. 用户可见症状
Cargo 集成测试（如 `tests/sm_broadcast.rs`）链接 `binder_lib` 时 `cfg!(test)` 为 `false`，导致跑 `cargo test` 会覆盖桌面端 `binder-dev-logs/latest` 软链。

## 2. 入口点
- `src-tauri/src/ag/dev_log.rs::update_latest_symlink`

## 3. 相关规则
- `BR-AG-OBS-002`、`BR-AG-OBS-003`

## 4. 相关链路
`AG-TURN`

## 5. 生产者块
- `src-tauri/src/ag/dev_log.rs`

## 6. 消费者块
- `scripts/dev_log.mjs`（读取 `binder-dev-logs/latest`）

## 7. 路径上的空规则块
- 观测日志基础设施按 ADU §5.5 豁免 `@GOV`。

## 8. boundary 假设
- 仅在检测到测试进程/临时目录上下文时跳过更新 `latest` 软链，不影响真实桌面运行时的日志落盘与 `latest` 指针刷新。

## 9. 运行时假设
- 发布态与开发态真实 Tauri 进程仍正常维护 `latest` 软链。

## 10. 疑似不变量破坏
- 未发现不变量破坏风险。

## 11. 验证计划
- Rust：`cargo test --manifest-path src-tauri/Cargo.toml --lib ag::dev_log::`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`
- 治理：`npm run governance:audit`

## 文件范围控制
- 允许修改的文件：见 `.governance/scopes/AG-WAVE4-FIX-01.json`。
- 禁止修改的文件：不在允许列表中的文件默认禁止。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-06 | v1.0 | 初版（Wave 4 F4/F5 观测收尾） |
| 2026-12-07 | v1.1 | 按 ADU §2.2/§2.4/§6.2 规范化为标准十一项 Issue Trace，`scripts/dev_log.mjs` 拆分归入 `CORE-WAVE4-GOV-01` |
