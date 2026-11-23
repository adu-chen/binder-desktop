//! Phase 2/3 · 六边形纯 Agent 内核（Hexagonal Pure Agent Core）。
//!
//! 隔离红线：本目录下全部文件严格零 `tauri::`、零宿主模块（`crate::de`/`ed`/`ws`/`doc`）、
//! 零 SQLite、零 HTTP 依赖，可独立无头编译并在纯内存中毫秒级回放完整多轮会话。

/**
 * @GOV
 * codes:    BR-AG-STATE-001-DATA-AG-AG-TURN-093
 * type:     DATA
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=HexagonalPureCoreModules | out=HostIndependentAgentCoreExports | effect=none | does_not=dependOnTauriEditorSqliteOrHttp | consumer=BR-AG-STATE-001
 */
pub mod engine;
pub mod ports;
pub mod replay;
pub mod resilience;
pub mod scheduler;
pub mod steer;
