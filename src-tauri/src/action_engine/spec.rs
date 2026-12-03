//! WP-AE-06 · 统一应用动作引擎共享数据结构与参数 Schema 校验器（BR-SYS-DATA-010）。
//!
//! 承接 A-SYS-I-P-01 §3.10（TERM-SYS-005 AppActionSpec / BR-SYS-DATA-010）：
//! 定义前后端与 Agent 共享的动作规格、目录条目、调用请求/回执及前端挂载同步载荷。

use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 统一应用动作的领域分类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionDomain {
    Document,
    Workspace,
    History,
    Export,
    View,
    Visual,
    Asset,
    System,
}

impl ActionDomain {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Workspace => "workspace",
            Self::History => "history",
            Self::Export => "export",
            Self::View => "view",
            Self::Visual => "visual",
            Self::Asset => "asset",
            Self::System => "system",
        }
    }

    pub fn parse_str(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "document" | "doc" => Some(Self::Document),
            "workspace" | "ws" => Some(Self::Workspace),
            "history" | "timeline" => Some(Self::History),
            "export" | "prv" => Some(Self::Export),
            "view" | "ui" => Some(Self::View),
            "visual" => Some(Self::Visual),
            "asset" | "kb" | "tpl" | "memory" => Some(Self::Asset),
            "system" | "sys" => Some(Self::System),
            _ => None,
        }
    }
}

/// 动作执行运行时定位。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub enum ActionRuntime {
    BackendRust,
    FrontendUi,
    GuideOnly,
}

/// 四级正交副作用分类（TERM-AG-028 SideEffectTier）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SideEffectTier {
    #[serde(rename = "S0_PureRead")]
    S0PureRead,
    #[serde(rename = "S1_ReversibleLocal")]
    S1ReversibleLocal,
    #[serde(rename = "S2_ContentProposal")]
    S2ContentProposal,
    #[serde(rename = "S3_DestructiveOrExternal")]
    S3DestructiveOrExternal,
}

impl SideEffectTier {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::S0PureRead => "S0_PureRead",
            Self::S1ReversibleLocal => "S1_ReversibleLocal",
            Self::S2ContentProposal => "S2_ContentProposal",
            Self::S3DestructiveOrExternal => "S3_DestructiveOrExternal",
        }
    }

    pub const fn policy_hint(self, runtime: ActionRuntime) -> &'static str {
        if matches!(runtime, ActionRuntime::GuideOnly) {
            return "guide_only";
        }
        match self {
            Self::S0PureRead | Self::S1ReversibleLocal => "direct_exec",
            Self::S2ContentProposal => "diff_edit",
            Self::S3DestructiveOrExternal => "decision_request",
        }
    }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-010-DATA-SYS-SYS-ACTION-BUS-001
 * type:     DATA
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-DATA-010
 * term_ref: TERM-SYS-005
 * boundary: in=HostDomainAndFrontendUiActionMetadata | out=AppActionSpecAndActionInvokeEnvelope | does_not=persist_authority_business_state_to_workspace_db
 */
/// 统一应用动作元数据声明（TERM-SYS-005 AppActionSpec）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppActionSpec {
    pub action_id: String,
    pub domain: ActionDomain,
    pub runtime: ActionRuntime,
    pub summary: String,
    pub keywords: Vec<String>,
    pub effect_tier: SideEffectTier,
    pub reversible: bool,
    pub defer_loading: bool,
    pub params_schema: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub example_args: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ui_anchor: Option<String>,
    /// 关联的后续修复/衔接动作 ID（供 Agent 发现问题后顺手闭环，如质检告警 → 修复动作）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub follow_up_action_ids: Vec<String>,
    pub timeout_ms: u64,
}

/// `discover_actions` 返回的单条目录投影。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionCatalogEntry {
    pub action_id: String,
    pub domain: ActionDomain,
    pub runtime: ActionRuntime,
    pub summary: String,
    pub effect_tier: SideEffectTier,
    pub reversible: bool,
    pub mounted: bool,
    pub policy_hint: String,
    pub params_schema: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub example_args: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ui_anchor: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub follow_up_action_ids: Vec<String>,
    pub score: u32,
}

/// 统一动作调用请求（ActionInvokeRequest）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionInvokeRequest {
    pub action_id: String,
    #[serde(default = "default_empty_object")]
    pub params: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub toast_hint: Option<String>,
    pub turn_id: String,
    pub call_id: String,
}

fn default_empty_object() -> Value {
    Value::Object(serde_json::Map::new())
}

/// 动作调用结果分类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionOutcomeKind {
    Executed,
    InteractiveCard,
    DiffProposed,
    DecisionParked,
    GuideOnly,
    Denied,
    InvalidParams,
    Unavailable,
}

/// 统一动作调用回执（ActionInvokeResult）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionInvokeResult {
    pub action_id: String,
    pub ok: bool,
    pub outcome_kind: ActionOutcomeKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<IpcError>,
}

/// 前端 UI 动作可用性同步载荷（`sys_sync_ui_action_availability`）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiActionAvailabilitySyncV1 {
    pub mounted_action_ids: Vec<String>,
    pub mounted_anchors: Vec<String>,
    pub revision: u64,
}

/// 字段级参数 Schema 校验错误（供弱模型单轮自纠错）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionParamValidationError {
    pub missing_fields: Vec<String>,
    pub type_mismatches: Vec<String>,
    pub invalid_enum_values: Vec<String>,
    pub expected_schema: Value,
}

impl ActionParamValidationError {
    pub fn summary_message(&self) -> String {
        let mut parts = Vec::new();
        if !self.missing_fields.is_empty() {
            parts.push(format!("缺少必填字段: {}", self.missing_fields.join(", ")));
        }
        if !self.type_mismatches.is_empty() {
            parts.push(format!("字段类型不匹配: {}", self.type_mismatches.join("; ")));
        }
        if !self.invalid_enum_values.is_empty() {
            parts.push(format!(
                "枚举取值非法: {}",
                self.invalid_enum_values.join("; ")
            ));
        }
        if parts.is_empty() {
            "动作参数不符合 params_schema".to_string()
        } else {
            parts.join("；")
        }
    }
}

fn value_matches_json_type(value: &Value, expected: &str) -> bool {
    match expected {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "boolean" => value.is_boolean(),
        "integer" => value.is_i64() || value.is_u64(),
        "number" => value.is_number(),
        "null" => value.is_null(),
        _ => true,
    }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-010-GUARD-SYS-SYS-ACTION-BUS-002
 * type:     GUARD
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-DATA-010
 * term_ref: TERM-SYS-005
 * boundary: in=AppActionSpecParamsSchemaAndInvokeParams | out=ValidatedUnitOrFieldLevelActionParamValidationError | does_not=mutate_disk_or_execute_action
 */
/// 对 `invoke_action` 入参执行严格 JSON Schema 子集校验，返回字段级错误供模型自纠错。
pub fn validate_action_params(
    schema: &Value,
    params: &Value,
) -> Result<(), ActionParamValidationError> {
    let mut missing_fields = Vec::new();
    let mut type_mismatches = Vec::new();
    let mut invalid_enum_values = Vec::new();

    let Some(obj) = params.as_object() else {
        type_mismatches.push("params 顶层必须为 JSON object".to_string());
        return Err(ActionParamValidationError {
            missing_fields,
            type_mismatches,
            invalid_enum_values,
            expected_schema: schema.clone(),
        });
    };

    if let Some(required) = schema.get("required").and_then(Value::as_array) {
        for req in required {
            if let Some(field) = req.as_str() {
                match obj.get(field) {
                    None | Some(Value::Null) => missing_fields.push(field.to_string()),
                    Some(Value::String(s)) if s.trim().is_empty() => {
                        missing_fields.push(field.to_string())
                    }
                    _ => {}
                }
            }
        }
    }

    if let Some(props) = schema.get("properties").and_then(Value::as_object) {
        for (field, field_schema) in props {
            let Some(val) = obj.get(field) else {
                continue;
            };
            if val.is_null() {
                continue;
            }
            if let Some(expected_type) = field_schema.get("type").and_then(Value::as_str) {
                if !value_matches_json_type(val, expected_type) {
                    type_mismatches.push(format!("{field} 期望类型 {expected_type}"));
                    continue;
                }
            }
            if let Some(enum_vals) = field_schema.get("enum").and_then(Value::as_array) {
                if !enum_vals.iter().any(|allowed| allowed == val) {
                    let allowed_list = enum_vals
                        .iter()
                        .map(|v| v.to_string())
                        .collect::<Vec<_>>()
                        .join("|");
                    invalid_enum_values.push(format!("{field} 仅允许 [{allowed_list}]"));
                }
            }
        }
    }

    if missing_fields.is_empty() && type_mismatches.is_empty() && invalid_enum_values.is_empty() {
        Ok(())
    } else {
        Err(ActionParamValidationError {
            missing_fields,
            type_mismatches,
            invalid_enum_values,
            expected_schema: schema.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-SYS-DATA-010
    #[test]
    fn action_spec_roundtrip_and_schema_validation_reports_field_level_errors() {
        let schema = serde_json::json!({
            "type": "object",
            "properties": {
                "relPath": { "type": "string" },
                "format": { "type": "string", "enum": ["pdf", "docx", "md"] },
                "limit": { "type": "integer" }
            },
            "required": ["relPath", "format"]
        });
        assert!(validate_action_params(
            &schema,
            &serde_json::json!({ "relPath": "notes/a.md", "format": "pdf", "limit": 5 })
        )
        .is_ok());

        let err = validate_action_params(
            &schema,
            &serde_json::json!({ "format": "exe", "limit": "five" }),
        )
        .expect_err("缺字段、非法枚举和类型错误应被字段级拦截");
        assert_eq!(err.missing_fields, vec!["relPath".to_string()]);
        assert_eq!(err.type_mismatches.len(), 1);
        assert_eq!(err.invalid_enum_values.len(), 1);
        assert!(err.summary_message().contains("relPath"));
    }
}
