//! @GOV-EXEMPT: 模块声明与再导出，无执行分支；行为由各子模块的 @GOV 块承接。
//! SYS-ACTION-BUS · Binder 统一应用动作引擎底座（AGENT-ACTION-ENGINE-V2）。
//!
//! 承接 A-SYS-I-P-01 §3.10（BR-SYS-DATA-010 / X-FORBID-013 / TERM-SYS-005 / TERM-SYS-006）与
//! A-SYS-I-P-02 §5.3（BR-SYS-VERIFY-003）：
//! 合并后端 Rust 领域动作与前端已挂载 UI 动作于单一 `ActionRegistry`，
//! 通过编译期四级能力句柄物理隔离副作用，并经 `ActionRouter` 双路路由执行。

pub mod handles;
pub mod registry;
pub mod router;
pub mod spec;

pub use handles::{
    ActionHandler, S0ReadHandle, S1ReversibleHandle, S2ProposalHandle, S3DecisionHandle,
};
pub use registry::{ActionProvider, ActionRegistry, ActionRegistryHub};
pub use router::{dispatch_backend_action, dispatch_frontend_ui_action, ActionRouterContext};
pub use spec::{
    validate_action_params, ActionCatalogEntry, ActionDomain, ActionInvokeRequest,
    ActionInvokeResult, ActionOutcomeKind, ActionParamValidationError, ActionRuntime,
    AppActionSpec, SideEffectTier, UiActionAvailabilitySyncV1,
};
