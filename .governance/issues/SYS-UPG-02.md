# Issue Trace — SYS-UPG-02（SYS 深层安全隔离、S0 物理只读锁、工作区收尾与 CSP 拆分）

1. **问题 / 任务陈述**：深度审计暴露 4 项高 ROI 底层缺口，按人类批准立即实施深一轮 `SYS` 加固：
   - **P0 离屏窗口隔离漏洞**：`lib.rs` 的 `invoke_handler` 未对 `offscreen-renderer` 窗口限制命令白名单，`local-navigation` 对非 `main` 窗口直接 `return true` 放行外网导航；
   - **P0 `X-FORBID-013` 权限缺口**：`S0ReadHandle::query_db` 传递 `&rusqlite::Connection`（允许 `&self` 执行 `INSERT/UPDATE/DELETE`），未在 SQLite 层物理禁止写库；
   - **P1 工作区边界收尾与 WAL 检查点**：`ws.open/switch/close_workspace` 后仅清理 `ComponentSessions`，未作废 `UiBridgeHub` 在途请求，且 `db::checkpoint_and_optimize` 全库生产 0 调用；
   - **P1 架构守卫升级与 CSP 拆分**：`X-FORBID-003` Rust 守卫升级为全路径内联 `crate::<mod>::` 棘轮扫描；新增 TS `ALLOWED_UI_VIEW_COMMANDS` ↔ Rust `FrontendUi` 双端对齐守卫；`tauri.conf.json` 拆分生产 `csp`（去 `localhost`/`127.0.0.1`）与 `devCsp`。
2. **所属模块与链路**：纯 `SYS` 底座（零越界业务模块）；链路 `IPC-CALL`、`SYS-UI-BRIDGE`、`SYS-ACTION-BUS`、`DATA-MIGRATE`。
3. **关联规则与约束**：`BR-SYS-DATA-003`、`BR-SYS-STATE-009`、`BR-SYS-VERIFY-003`、`BR-SYS-PERSIST-001`、`X-FORBID-003`、`X-FORBID-012`、`X-FORBID-013`。
4. **验证计划**：`cargo test`（SYS 单元与集成测试）、`npx tsc --noEmit`、`npm run governance:generate`、`npm run governance:audit`。
