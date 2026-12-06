---
文档编号：RUST-GREEN-CLOSE-01
文档状态：A
负责模块：WS（书籍清单）、PRV（EPUB 导出）、AG（验证运行时）
文档职责：第 2 轮审计收口——Book @GOV 唯一性复核、PRV 类型可见性、ag::verification 用例隔离与 Rust 内联单测补齐
上游约束：ADU.md（§4 / §5.6 / §6）、ADP.md、A-WS-M-T-01（BR-WS-DATA-005）、A-PRV-M-T-01（BR-PRV-DATA-005）、A-AG-M-T-01
直接承接：2026-12-05 人类《基于第 2 轮审计报告的 4 项低风险收口》任务指令
使用边界：不改生产业务规则/链路/boundary 语义；不改前端、cloud、scripts、Cargo 清单；不新增依赖
变更要求：Scope 扩展须经人类确认并同步 `.governance/active_scope.json`
---

# Issue Trace — RUST-GREEN-CLOSE-01

## 1. 用户可见症状

审计报告指出治理门与 Rust 测试仍为红色：2 条 `@GOV` ID 撞车风险、`prv/mod.rs` 编译告警、
`ag::verification` 的 2 条用例在全量并行下失败，且 Book/EPUB 缺少量边界单测。
工作树已包含 Book 接入提交，本轮先按当前事实复核再收口。

## 2. 入口点

- `src-tauri/src/workspace/book.rs`（清单校验/原子读写）
- `src-tauri/src/workspace/routes.rs`（`ws.book_read` / `ws.book_save`）
- `src-tauri/src/prv/mod.rs`、`src-tauri/src/prv/epub.rs`（`export_book` 多章节打包）
- `src-tauri/src/ag/verification.rs`（`ag::verification::tests`）

## 3. 相关规则

- `BR-WS-DATA-005`（书籍清单 schema/路径/扩展名校验与原子读写）
- `BR-PRV-DATA-005`（多章节 EPUB 无状态打包契约）
- `BR-AG-DATA-002` / `BR-AG-DATA-005`（提示预算计量与预算证据）
- `BR-SYS-STATE-008`、`BR-AG-DATA-001`（隔离验证与状态释放）

## 4. 相关链路

`WS-FS`（清单 I/O）、`PRV-VIEW`（EPUB 导出）、`AG-TURN`（验证运行时）。不新增链路。

## 5. 生产者块

- `BR-WS-DATA-005-GUARD/IO-WS-WS-FS-020..024`（已存在于 book.rs / routes.rs）
- `BR-PRV-DATA-005-IO/RB-PRV-PRV-VIEW-010..013`（epub.rs / mod.rs / routes.rs）

## 6. 消费者块

`ws.book_read` / `ws.book_save` 路由、`prv.export_book` 路由、验证命令 `ag_verify_run`。

## 7. 路径上的空规则块

无新增空规则块；本轮不新增 RULE / CHAIN / CONSTRAINT / TERM。

## 8. boundary 假设

- 清单不是文档：不进入时间轴/编辑会话/diff；写清单不触碰章节文件。
- 校验失败不得留下半成品，也不得覆盖已有合法清单。
- EPUB 章节顺序 = spine/nav 顺序；包结构（mimetype 首条 Stored、container、OPF 3.0、nav）保持。
- 测试隔离只影响测试执行顺序/临时目录，不改变生产函数签名与授权语义。

## 9. 运行时假设

- `.binder` 目录可创建；`resolve_in_workspace` 拒绝 `..` 与绝对路径。
- 测试使用独立临时目录；默认并行 `cargo test --lib` 下不共享可变文件。
- 预算估算已改为 CJK 感知（ASCII 4 字符/token、非 ASCII 2 字符/token）。

## 10. 疑似不变量破坏

- 旧断言 `estimatedTokens == ceil(serializedChars/4)` 与 CJK 感知估算冲突，导致
  `development_scenarios_execute_real_core_and_release_isolated_state` 确定性失败；
  失败时持有的测试互斥锁被毒化，连带第二条用例失败。
- 现有 Book 单测已覆盖正常 roundtrip 与 `../`，但未覆盖非法 JSON、缺必填字段、
  非法 schema、绝对路径与路由级读写。

## 11. 验证计划

1. `cargo check --manifest-path src-tauri/Cargo.toml`：0 errors / 0 warnings。
2. `cargo test --manifest-path src-tauri/Cargo.toml --lib`：默认并行，0 failed；含新增
   `workspace::book::tests` 与 `export_book` 用例。
3. `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`。
4. `npm run governance:audit`：EXIT 0，0 findings，0 failed checks。
5. `npm run test:inventory`。
6. `git diff --stat` 复核未触碰前端/cloud/scripts/Cargo 清单等禁止区域。

## 12. 执行结果（2026-12-05）

### 12.1 已完成

- Task 1：全仓 `WS-FS-` 当前最大编号为 `024`；`book.rs` 使用 `GUARD/IO-020..022`，`routes.rs` 使用 `IO-023..024`，审计 `CODE_BLOCK_ID_DUPLICATE` 通过（746 blocks / 0 findings），无需再次顺延；未运行 `governance:generate`（无 @GOV/ID/ADUS 生成物变化）。
- Task 2：`prv/mod.rs` 的 `epub` 模块与 `export_book` 参数/返回类型统一为 `pub(crate)` 有效可见性；`cargo check` EXIT 0、0 warnings。
- Task 3：`ag::verification::tests` 加 `serial_guard()`（毒化锁恢复）、保留 UUID 临时目录；修正 CJK 感知预算断言；适配历史压缩：压缩摘要调用独立计数、压缩后合并真实工具回执、从历史/摘要提取真实 `next_cursor`。两条用例在默认并行全量运行中通过。
- Task 4：`workspace::book::tests` 新增非法 JSON/缺字段/非法 schema、绝对/穿越路径、路由级原子 roundtrip；`prv::tests` 新增多章节 EPUB 包结构/内容断言。

### 12.2 验证

- `cargo check --manifest-path src-tauri/Cargo.toml`：EXIT 0，0 errors / 0 warnings。
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：871 passed / 1 failed / 0 filtered（872）；本单新增与 `ag::verification` 用例均通过。
- `cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`：**7 passed / 0 failed / EXIT 0**（人类确认 `L1_SLIM_TOOL_BUDGET=21` 与 `NFR-2a=40.0%`；保留 `ExportHeadlessRenderSnapshot` 测试 mock 分支）。
- `npm run governance:audit`：EXIT 0，0 findings / 0 failed checks。
- `npm run test:inventory`：EXIT 0，201 assets / 2010 cases / 0 unowned / 0 focused。

### 12.3 未解除阻断（非本 Scope）

- `ag::turn_runtime::tests::fixed_runtime_gate_transport_failures_close_without_model_or_tool_replay`：`Http(403)` ordinal=2 时 Gate 计数 1（期望 2），单独运行确定性失败；文件与并行 `PROD-AUTH-CUTOVER-01` / `AG-STREAM-BUDGET-REPAIR-01` 工作区相关，按人类指示继续由其处理。
