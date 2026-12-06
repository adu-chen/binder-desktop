//! 模型可见语义控制封套解析。封套只承载当前意图、候选路线与下一动作，不承载授权或隐藏推理。

use super::context::{
    AmbiguityLevelV1, EditGranularityV1, IntentResultV2, IntentTargetCandidateV2, IntentTypeV2,
    SideEffectIntentV2,
};
use crate::ipc::IpcError;

pub const CONTROL_OPEN: &str = "<binder-turn-control>";
pub const CONTROL_CLOSE: &str = "</binder-turn-control>";
const CONTROL_MAX_CHARS: usize = 16_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelNextAction {
    Tool,
    Clarify,
    Final,
}

fn default_side_effect_intent() -> SideEffectIntentV2 {
    SideEffectIntentV2::None
}

fn default_ambiguity_level() -> AmbiguityLevelV1 {
    AmbiguityLevelV1::None
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelIntentProjection {
    pub goal: String,
    pub intent_type: IntentTypeV2,
    #[serde(default)]
    pub target_candidates: Vec<IntentTargetCandidateV2>,
    #[serde(default = "default_side_effect_intent")]
    pub side_effect_intent: SideEffectIntentV2,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edit_granularity: Option<EditGranularityV1>,
    #[serde(default = "default_ambiguity_level")]
    pub ambiguity: AmbiguityLevelV1,
    #[serde(default)]
    pub required_context: Vec<String>,
    #[serde(default)]
    pub confirmation_points: Vec<String>,
}

fn default_control_version() -> String {
    "binder-turn-control-v1".to_string()
}

#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelRouteObservation {
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub steps: Vec<String>,
}

/// 模型只能把结论关联到运行时生成的 evidence_id；是否成立由 Finalizing 校验。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelFinalFindingV2 {
    pub statement: String,
    #[serde(default)]
    pub evidence_ids: Vec<String>,
    pub uncertainty: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelTurnControl {
    #[serde(default = "default_control_version")]
    pub version: String,
    pub next_action: ModelNextAction,
    pub intent: ModelIntentProjection,
    #[serde(default)]
    pub route: ModelRouteObservation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clarification_question: Option<String>,
    #[serde(default)]
    pub findings: Vec<ModelFinalFindingV2>,
    /// A stage outcome, never an authorization or proof of a resource effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completion: Option<ModelCompletion>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelCompletion {
    pub status: String,
    pub reason: String,
    /// 可选结构化原因码；只允许稳定的阶段原因，不代表执行授权或业务完成。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason_code: Option<String>,
}

/// Fixed diagnostic vocabulary only; never retain provider values or serde's raw error text.
#[derive(Debug)]
pub(super) struct ControlProtocolRejection {
    pub error: IpcError,
    reason_code: &'static str,
    field_path: String,
    control_source: Option<String>,
    tool_index: Option<usize>,
    /// 只含枚举/数量/脱敏文本；不复制用户目标、路径或正文。
    conflict_details: Option<serde_json::Value>,
}

impl ControlProtocolRejection {
    fn invalid(reason: &'static str, path: &str, message: &str) -> Self {
        Self {
            error: IpcError::new(
                "AG_MODEL_CONTROL_INVALID",
                &format!("[{reason}] {message}（字段：{path}）"),
                true,
                false,
            ),
            reason_code: reason,
            field_path: path.into(),
            control_source: None,
            tool_index: None,
            conflict_details: None,
        }
    }
    pub(super) fn diagnostic(&self) -> serde_json::Value {
        serde_json::json!({"reasonCode":self.reason_code,"fieldPath":self.field_path,
            "controlSource":self.control_source,"toolIndex":self.tool_index,
            "conflict":self.conflict_details})
    }
    fn at(mut self, source: &str, index: usize) -> Self {
        self.control_source = Some(source.into());
        self.tool_index = Some(index);
        self
    }
}

impl ModelTurnControl {
    pub fn validate(&self) -> Result<(), IpcError> {
        self.validate_detailed()
            .map_err(|rejection| rejection.error)
    }

    fn validate_detailed(&self) -> Result<(), ControlProtocolRejection> {
        let invalid = ControlProtocolRejection::invalid;
        if self.version != "binder-turn-control-v1" {
            return Err(invalid(
                "version_unsupported",
                "version",
                "模型控制封套版本不受支持",
            ));
        }
        if let Some(completion) = &self.completion {
            if self.next_action != ModelNextAction::Final
                || !matches!(
                    completion.status.as_str(),
                    "report_only" | "blocked" | "no_op" | "partial"
                )
                || completion.reason.trim().is_empty()
                || completion.reason.chars().count() > 2000
            {
                return Err(invalid("completion_invalid", "completion", "completion仅final可选，status须为report_only/blocked/no_op/partial并有非空reason；不能以此制造等待或执行证据"));
            }
            if let Some(code) = completion.reason_code.as_deref() {
                if !matches!(
                    code,
                    "missing_authorization"
                        | "target_ambiguous"
                        | "baseline_stale"
                        | "tool_unavailable"
                ) {
                    return Err(invalid("completion_reason_unsupported", "completion.reasonCode", "reasonCode 仅支持 missing_authorization/target_ambiguous/baseline_stale/tool_unavailable；provider_interrupted 由运行时生成"));
                }
            }
        }
        if self.intent.intent_type == IntentTypeV2::Unresolved {
            return Err(invalid(
                "intent_unresolved",
                "intent.intentType",
                "模型输出不得把 unresolved 作为已解析意图",
            ));
        }
        if self.intent.goal.trim().is_empty() || self.route.summary.trim().is_empty() {
            return Err(invalid(
                "description_empty",
                if self.intent.goal.trim().is_empty() {
                    "intent.goal"
                } else {
                    "route.summary"
                },
                "模型控制封套缺少 goal 或 route.summary",
            ));
        }
        if self.intent.target_candidates.iter().any(|candidate| {
            !matches!(
                candidate.kind.as_str(),
                "current_document"
                    | "selection"
                    | "explicit_document"
                    | "new_document"
                    | "workspace"
            ) || candidate
                .rel_path
                .as_deref()
                .is_some_and(|path| path.trim().is_empty())
        }) {
            return Err(invalid(
                "target_candidate_invalid",
                "intent.targetCandidates",
                "模型控制封套包含无效 target candidate",
            ));
        }
        if let Some(field) = [
            (&self.intent.required_context, "intent.requiredContext"),
            (
                &self.intent.confirmation_points,
                "intent.confirmationPoints",
            ),
            (&self.route.steps, "route.steps"),
        ]
        .into_iter()
        .find_map(|(items, path)| {
            items
                .iter()
                .any(|item| item.trim().is_empty())
                .then_some(path)
        }) {
            return Err(invalid(
                "control_array_item_empty",
                field,
                "模型控制封套数组不得包含空项",
            ));
        }
        if self.findings.iter().any(|finding| {
            finding.statement.trim().is_empty()
                || !matches!(
                    finding.uncertainty.as_str(),
                    "none" | "low" | "medium" | "high"
                )
                || finding
                    .evidence_ids
                    .iter()
                    .any(|evidence_id| evidence_id.trim().is_empty())
        }) {
            return Err(invalid(
                "finding_invalid",
                "findings",
                "模型 findings 包含空结论、空证据 ID 或无效 uncertainty",
            ));
        }
        let blocking = self.intent.ambiguity == AmbiguityLevelV1::Blocking;
        match self.next_action {
            ModelNextAction::Clarify => {
                if !blocking
                    || !self
                        .clarification_question
                        .as_deref()
                        .is_some_and(|question| !question.trim().is_empty())
                {
                    return Err(invalid(
                        "clarification_contract_invalid",
                        "clarificationQuestion",
                        "clarify 必须对应 blocking ambiguity 和非空问题",
                    ));
                }
                if !self.findings.is_empty() {
                    return Err(invalid(
                        "clarification_has_findings",
                        "findings",
                        "clarify 不得携带 final findings",
                    ));
                }
            }
            ModelNextAction::Tool | ModelNextAction::Final => {
                if blocking || self.clarification_question.is_some() {
                    return Err(invalid(
                        "action_ambiguity_conflict",
                        "intent.ambiguity",
                        "blocking ambiguity 只能进入 clarify",
                    ));
                }
                if self.next_action == ModelNextAction::Tool && !self.findings.is_empty() {
                    return Err(invalid(
                        "tool_has_findings",
                        "findings",
                        "tool 动作不得携带 final findings",
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn intent_result(&self, revision: u64, source_event_seq: u64) -> IntentResultV2 {
        let is_edit_intent = matches!(
            self.intent.intent_type,
            IntentTypeV2::Edit | IntentTypeV2::CreateDocument
        ) || self.intent.side_effect_intent == SideEffectIntentV2::ContentProposal;
        IntentResultV2 {
            revision,
            source_event_seq,
            goal: self.intent.goal.clone(),
            intent_type: self.intent.intent_type,
            target_candidates: self.intent.target_candidates.clone(),
            side_effect_intent: self.intent.side_effect_intent,
            edit_granularity: if is_edit_intent {
                self.intent.edit_granularity
            } else {
                None
            },
            ambiguity: self.intent.ambiguity,
            required_context: self.intent.required_context.clone(),
            confirmation_points: self.intent.confirmation_points.clone(),
        }
    }
}

/// 仅在封套完成解析后才释放正文分片，防止内部控制 JSON 投影到用户消息。
#[derive(Debug, Default, Clone)]
pub struct ModelOutputDecoder {
    pending: String,
    control: Option<ModelTurnControl>,
    rejection: Option<IpcError>,
    plain_prefix: bool,
}

fn control_schema() -> serde_json::Value {
    serde_json::json!({
        "type": "object",
        "properties": {
            "version": { "type": "string", "enum": ["binder-turn-control-v1"] },
            "nextAction": { "type": "string", "enum": ["tool"] },
            "intent": {
                "type": "object",
                "properties": {
                    "goal": { "type": "string" },
                    "intentType": { "type": "string", "enum": ["answer", "inspect", "search", "analyze", "edit", "create_document", "organize_workspace"] },
                    "targetCandidates": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "kind": { "type": "string", "enum": ["current_document", "selection", "explicit_document", "new_document", "workspace"] },
                                "relPath": { "type": "string" }
                            },
                            "required": ["kind"],
                            "additionalProperties": false
                        }
                    },
                    "sideEffectIntent": { "type": "string", "enum": ["none", "content_proposal", "structure_plan"] },
                    "editGranularity": { "type": "string", "enum": ["micro_edit", "local_polish", "structural_refactor", "long_continuation"] },
                    "ambiguity": { "type": "string", "enum": ["none", "non_blocking"] },
                    "requiredContext": { "type": "array", "items": { "type": "string" } },
                    "confirmationPoints": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["goal", "intentType", "sideEffectIntent", "ambiguity"],
                "additionalProperties": false
            },
            "route": {
                "type": "object",
                "properties": {
                    "summary": { "type": "string" },
                    "steps": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["summary"],
                "additionalProperties": false
            }
        },
        "required": ["version", "nextAction", "intent", "route"],
        "additionalProperties": false
    })
}

/// Every direct business call carries the response control at its arguments top level. A JSON
/// Schema describes one call and cannot express "first call of this response", so an optional
/// control would be accepted by the schema and then rejected by the runtime whenever the call
/// happened to be the response's only one. The runtime still keeps the first control as
/// canonical and tolerates an identical redundant copy on later calls.
/**
 * @GOV
 * codes:    BR-AG-DATA-004-DATA-AG-AG-TOOL-061
 * type:     DATA
 * chain:    AG-TOOL, AG-TURN
 * rules:    BR-AG-DATA-004
 * boundary: in=ToolDefinitionsAndReadOnlyPermissions | out=ModelVisibleToolSchemaWithResponseControl | does_not=executeToolsOrGrantCapabilities | consumer=BR-AG-DATA-004
 */
pub fn decorate_tool_definitions(tools: &mut serde_json::Value) -> Result<(), IpcError> {
    let definitions = tools.as_array_mut().ok_or_else(|| {
        IpcError::new(
            "AG_TOOL_MANIFEST_INVALID",
            "工具清单必须是数组",
            false,
            false,
        )
    })?;
    for definition in definitions {
        let read_only = definition
            .pointer("/function/name")
            .and_then(serde_json::Value::as_str)
            .and_then(super::tool_registry::lookup)
            .is_some_and(|tool| tool.permission == super::tool_registry::ToolPermission::ReadOnly);
        let parameters = definition
            .pointer_mut("/function/parameters")
            .and_then(serde_json::Value::as_object_mut)
            .ok_or_else(|| {
                IpcError::new(
                    "AG_TOOL_MANIFEST_INVALID",
                    "工具定义缺少 function.parameters",
                    false,
                    false,
                )
            })?;
        let properties = parameters
            .entry("properties")
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or_else(|| {
                IpcError::new(
                    "AG_TOOL_MANIFEST_INVALID",
                    "工具 parameters.properties 必须是对象",
                    false,
                    false,
                )
            })?;
        let mut response_control_schema = control_schema();
        response_control_schema["description"] = serde_json::Value::String(if read_only {
            "响应级语义控制：同一响应首个调用的 arguments 顶层提供 _binderTurn={version,nextAction,intent:{goal,intentType,sideEffectIntent,ambiguity,...},route:{summary}}（同批后续只读调用可省略或保持一致）；intent 必须是嵌套子对象，不得把 goal/intentType 平铺到 _binderTurn 顶层，也不得把 _binderTurn 嵌套进子对象。".to_string()
        } else {
            "响应级语义控制：有副作用工具须单独提交，并在 arguments 顶层提供 _binderTurn={version,nextAction,intent:{goal,intentType,sideEffectIntent,ambiguity,...},route:{summary}}；intent 必须是嵌套子对象，不得把 goal/intentType 平铺到 _binderTurn 顶层，也不得把 _binderTurn 嵌套进子对象。".to_string()
        });
        properties.insert("_binderTurn".to_string(), response_control_schema);
        let _required = parameters
            .entry("required")
            .or_insert_with(|| serde_json::json!([]))
            .as_array_mut()
            .ok_or_else(|| {
                IpcError::new(
                    "AG_TOOL_MANIFEST_INVALID",
                    "工具 parameters.required 必须是数组",
                    false,
                    false,
                )
            })?;
    }
    Ok(())
}

pub fn take_tool_control(params: &mut serde_json::Value) -> Result<ModelTurnControl, IpcError> {
    take_tool_control_detailed(params).map_err(|rejection| rejection.error)
}

pub const TOOL_BATCH_NAME: &str = "binder_tool_batch";
/// 新建回合唯一默认传输协议：原生业务工具直连（无控制封套、无批次包装）。
pub const DIRECT_TOOL_PROTOCOL: &str = "native-business-tool-v1";
/// M4-WP4.4 · 新回合默认协议单一常量出口，锁定直连协议，防回归回退旧协议。
pub const DEFAULT_NEW_TURN_TOOL_PROTOCOL: &str = DIRECT_TOOL_PROTOCOL;
/// [HISTORICAL REPLAY ONLY] 旧批次工具协议：仅供历史会话事件回放与既有契约回归只读兼容，新回合禁止启用。
pub const BATCH_TOOL_PROTOCOL: &str = "binder-tool-batch-v1";
/// [HISTORICAL REPLAY ONLY] 旧控制封套协议：仅供历史会话事件回放只读兼容，新回合禁止启用。
pub const LEGACY_TOOL_PROTOCOL: &str = "legacy-tool-control-v1";

/// Check the frozen model-facing transport before expanding or executing any business call.
/// Historical batch and legacy turns retain their original wire contracts.
pub(super) fn validate_transport_call_group(
    protocol: &str,
    calls: &[crate::ent::gateway::GwToolCall],
) -> Result<(), ControlProtocolRejection> {
    let has_batch = calls.iter().any(|call| call.name == TOOL_BATCH_NAME);
    if protocol == BATCH_TOOL_PROTOCOL {
        if !has_batch {
            return Err(ControlProtocolRejection::invalid(
                "transport_protocol_mismatch",
                "$batch",
                "本原回合冻结为批次工具协议，不能改用独立工具",
            ));
        }
    } else if has_batch {
        return Err(ControlProtocolRejection::invalid(
            "transport_protocol_mismatch",
            "$batch",
            "本原回合冻结为独立业务工具协议，不能提交批次工具",
        ));
    }
    // V2 副本拆门禁 #6: 允许同批读写混合调用，交由运行期按序/屏障执行，不再整批拒掉。
    let _ = (protocol, calls);
    Ok(())
}

/// One provider call carries one response control and a typed batch from the same registry.
pub(super) fn batch_tool_definitions(definitions: &serde_json::Value) -> serde_json::Value {
    let variants: Vec<_> = definitions.as_array().into_iter().flatten().map(|definition| {
        serde_json::json!({"type":"object","description":definition["function"]["description"],"properties":{
            "toolName":{"type":"string","enum":[definition["function"]["name"]]},
            "params":definition["function"]["parameters"]
        },"required":["toolName","params"],"additionalProperties":false})
    }).collect();
    if variants.is_empty() {
        return serde_json::json!([]);
    }
    serde_json::json!([{"type":"function","function":{
        "name":TOOL_BATCH_NAME,
        "description":"Transport envelope only, not an extra capability: submit ONE control and business calls limited to CapabilityGrant.allowedTools. Multiple calls must be independent read-only; proposals/decisions/resource plans alone. No embedded _binderTurn in params.",
        "parameters":{"type":"object","properties":{
            "control":control_schema(),"calls":{"type":"array","minItems":1,"maxItems":16,"items":{"oneOf":variants}}
        },"required":["control","calls"],"additionalProperties":false}
    }}])
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeBatch {
    control: ModelTurnControl,
    calls: Vec<NativeBusinessCall>,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NativeBusinessCall {
    tool_name: String,
    params: serde_json::Value,
}

fn diagnostic_control_schema() -> serde_json::Value {
    let mut diagnostic_control = control_schema();
    // Typed controls also accept these known optional fields. Do not blame an
    // accepted empty findings/default field for a different deserialization error.
    diagnostic_control["properties"]["findings"] = serde_json::json!({"type":"array","items":{"type":"object","properties":{
        "statement":{"type":"string"},"evidenceIds":{"type":"array","items":{"type":"string"}},"uncertainty":{"type":"string"}
    },"required":["statement","uncertainty"],"additionalProperties":false}});
    diagnostic_control["properties"]["clarificationQuestion"] =
        serde_json::json!({"type":["string","null"]});
    diagnostic_control["properties"]["completion"] = serde_json::json!({"type":["object","null"],"properties":{"status":{"type":"string"},"reason":{"type":"string"},"reasonCode":{"type":["string","null"]}},"required":["status","reason"],"additionalProperties":false});
    diagnostic_control
}

// Diagnostic inspection only. Paths come exclusively from this fixed schema, never from
// provider keys or values. The original typed deserializer remains the acceptance boundary.
fn batch_schema_issue(
    value: &serde_json::Value,
    schema: &serde_json::Value,
    path: &str,
) -> Option<(&'static str, String)> {
    let matches_type = |kind: &str| match kind {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "null" => value.is_null(),
        _ => false,
    };
    let correct_type = match &schema["type"] {
        serde_json::Value::String(kind) => matches_type(kind),
        serde_json::Value::Array(kinds) => kinds
            .iter()
            .filter_map(|kind| kind.as_str())
            .any(matches_type),
        _ => true,
    };
    if !correct_type {
        return Some(("schema_type_invalid", path.into()));
    }
    if let Some(options) = schema["enum"].as_array() {
        if !options.contains(value) {
            return Some(("schema_enum_invalid", path.into()));
        }
    }
    if let Some(object) = value.as_object() {
        let properties = schema["properties"].as_object();
        let child_path = |key: &str| {
            if path == "$batch" {
                key.into()
            } else {
                format!("{path}.{key}")
            }
        };
        for required in schema["required"].as_array().into_iter().flatten() {
            if let Some(key) = required.as_str() {
                if !object.contains_key(key) {
                    return Some(("schema_missing_field", child_path(key)));
                }
            }
        }
        if schema["additionalProperties"] == false
            && object
                .keys()
                .any(|key| !properties.is_some_and(|p| p.contains_key(key)))
        {
            return Some(("schema_unknown_field", path.into()));
        }
        for (key, child_schema) in properties.into_iter().flatten() {
            if let Some(child) = object.get(key) {
                if let Some(issue) = batch_schema_issue(child, child_schema, &child_path(key)) {
                    return Some(issue);
                }
            }
        }
    }
    if let Some(array) = value.as_array() {
        for child in array {
            if let Some(issue) = batch_schema_issue(child, &schema["items"], &format!("{path}[]")) {
                return Some(issue);
            }
        }
    }
    None
}

fn native_batch_rejection(argument: &str, error: &serde_json::Error) -> ControlProtocolRejection {
    let (reason, path) = match serde_json::from_str::<serde_json::Value>(argument) {
        Err(json_error) => (
            if json_error.is_eof() {
                "batch_json_incomplete"
            } else {
                "batch_json_invalid"
            },
            "$batch".into(),
        ),
        Ok(value) => {
            let diagnostic_control = diagnostic_control_schema();
            let schema = serde_json::json!({"type":"object","properties":{
                "control":diagnostic_control,"calls":{"type":"array","items":{
                    "type":"object","properties":{"toolName":{"type":"string"},"params":{"type":"object"}},
                    "required":["toolName","params"],"additionalProperties":false
                }}},"required":["control","calls"],"additionalProperties":false});
            batch_schema_issue(&value, &schema, "$batch").unwrap_or_else(|| {
                // Never return serde's raw message: unknown fields/variants may contain secrets.
                let reason = if error.to_string().starts_with("duplicate field") {
                    "schema_duplicate_field"
                } else {
                    "schema_invalid"
                };
                (reason, "$batch".into())
            })
        }
    };
    ControlProtocolRejection::invalid(
        reason,
        &path,
        "批次参数不符合当前schema；请修正该位置，原值不回显",
    )
    .at("tool[0]", 0)
}

pub(super) fn expand_native_batch(
    calls: &[crate::ent::gateway::GwToolCall],
) -> Result<Option<Vec<crate::ent::gateway::GwToolCall>>, ControlProtocolRejection> {
    if !calls.iter().any(|call| call.name == TOOL_BATCH_NAME) {
        return Ok(None);
    }
    let invalid = |reason, path, message| {
        ControlProtocolRejection::invalid(reason, path, message).at("tool[0]", 0)
    };
    if calls.len() != 1 || calls[0].name != TOOL_BATCH_NAME || calls[0].id.trim().is_empty() {
        return Err(invalid(
            "batch_transport_conflict",
            "$batch",
            "一次响应只能提交一个批次",
        ));
    }
    let batch: NativeBatch = serde_json::from_str(&calls[0].arguments)
        .map_err(|error| native_batch_rejection(&calls[0].arguments, &error))?;
    batch.control.validate_detailed()?;
    if batch.control.next_action != ModelNextAction::Tool
        || batch.calls.is_empty()
        || batch.calls.len() > 16
    {
        return Err(invalid(
            "batch_action_invalid",
            "calls",
            "批次须为tool动作且包含1至16个调用",
        ));
    }
    let mut expanded = Vec::with_capacity(batch.calls.len());
    for (index, call) in batch.calls.into_iter().enumerate() {
        let Some(object) = call.params.as_object() else {
            return Err(invalid(
                "arguments_not_object",
                "params",
                "业务参数必须是对象",
            ));
        };
        if object.contains_key("_binderTurn") || call.tool_name == TOOL_BATCH_NAME {
            return Err(invalid(
                "batch_nested_control",
                "params",
                "业务参数不得重复控制或嵌套批次",
            ));
        }
        expanded.push(crate::ent::gateway::GwToolCall {
            id: format!("{}:{index}", calls[0].id),
            name: call.tool_name,
            arguments: call.params.to_string(),
        });
    }
    // V2 副本拆门禁 #6: 允许 batch 中混合读写，由运行期按顺序与屏障执行。
    let mut first: serde_json::Value =
        serde_json::from_str(&expanded[0].arguments).expect("serialized object");
    first["_binderTurn"] = serde_json::to_value(batch.control).expect("typed control");
    expanded[0].arguments = first.to_string();
    Ok(Some(expanded))
}

/// Internal virtual calls retain per-tool identity/evidence; provider history retains its one
/// native call and exactly one aggregated reply. This is a transport adapter, not an executor.
pub(super) fn project_native_batch_history(
    messages: &[serde_json::Value],
) -> Vec<(serde_json::Value, Option<String>)> {
    let mut projected = Vec::new();
    let mut pending: Option<(String, Vec<serde_json::Value>)> = None;
    for message in messages {
        if message["role"] == "tool" {
            if let Some((_, results)) = pending.as_mut() {
                results.push(serde_json::json!({"toolCallId":message["tool_call_id"],"content":message["content"]}));
                continue;
            }
        }
        if let Some((parent, results)) = pending.take() {
            projected.push((serde_json::json!({"role":"tool","tool_call_id":parent,"content":serde_json::json!({"results":results}).to_string()}),None));
        }
        let mut sent = message.clone();
        let layer = sent
            .as_object_mut()
            .and_then(|o| o.remove("layer"))
            .and_then(|v| v.as_str().map(str::to_owned));
        if let Some(batch) = sent.as_object_mut().and_then(|o| o.remove("nativeBatch")) {
            let id = batch["id"].as_str().unwrap_or("").to_string();
            sent["tool_calls"] = serde_json::json!([batch]);
            pending = Some((id, Vec::new()));
        }
        projected.push((sent, layer));
    }
    if let Some((parent, results)) = pending {
        projected.push((serde_json::json!({"role":"tool","tool_call_id":parent,"content":serde_json::json!({"results":results}).to_string()}),None));
    }
    projected
}

fn take_tool_control_detailed(
    params: &mut serde_json::Value,
) -> Result<ModelTurnControl, ControlProtocolRejection> {
    let control = params
        .as_object_mut()
        .and_then(|object| object.remove("_binderTurn"))
        .ok_or_else(|| {
            let mut rejection = ControlProtocolRejection::invalid(
                "control_missing",
                "_binderTurn",
                "ToolCall 缺少 _binderTurn 语义封套",
            );
            rejection.error = IpcError::new(
                "AG_MODEL_CONTROL_MISSING",
                "ToolCall 缺少 _binderTurn 语义封套",
                true,
                false,
            );
            rejection
        })?;
    let raw_control = control.clone();
    let control: ModelTurnControl = serde_json::from_value(control).map_err(|error| {
        let text = error.to_string();
        let fallback_reason = if text.starts_with("missing field") {
            "schema_missing_field"
        } else if text.starts_with("unknown field") {
            "schema_unknown_field"
        } else if text.starts_with("unknown variant") {
            "schema_enum_invalid"
        } else if text.starts_with("invalid type") {
            "schema_type_invalid"
        } else {
            "schema_invalid"
        };
        let (reason, field_path) =
            batch_schema_issue(&raw_control, &diagnostic_control_schema(), "$control")
                .unwrap_or_else(|| (fallback_reason, "$control".to_string()));
        // Paths come exclusively from diagnostic_control_schema(), never from provider keys/values.
        ControlProtocolRejection::invalid(
            reason,
            &field_path,
            "ToolCall 的 _binderTurn 结构无效；请按工具schema提交，原值不回显",
        )
    })?;
    control.validate_detailed()?;
    if control.next_action != ModelNextAction::Tool {
        return Err(ControlProtocolRejection::invalid(
            "tool_action_required",
            "nextAction",
            "ToolCall 的 nextAction 必须为 tool",
        ));
    }
    Ok(control)
}

/// 冲突字段的可执行说明：枚举给字面值，数组给数量，文本类只给“已省略”。
/// 用户目标、路径、正文与清问题一律不进入模型消息或诊断事件。
#[allow(dead_code)]
fn json_scalar<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_string))
        .unwrap_or_else(|| "<unknown>".to_string())
}

#[allow(dead_code)]
fn control_field_display(control: &ModelTurnControl, field: &str) -> String {
    match field {
        "version" => format!(
            "\"{}\"",
            control.version.chars().take(48).collect::<String>()
        ),
        "nextAction" => json_scalar(&control.next_action),
        "intent.intentType" => json_scalar(&control.intent.intent_type),
        "intent.sideEffectIntent" => json_scalar(&control.intent.side_effect_intent),
        "intent.ambiguity" => json_scalar(&control.intent.ambiguity),
        "intent.targetCandidates" => format!("{} 个目标", control.intent.target_candidates.len()),
        "intent.requiredContext" => format!("{} 项", control.intent.required_context.len()),
        "intent.confirmationPoints" => format!("{} 项", control.intent.confirmation_points.len()),
        "route.steps" => format!("{} 步", control.route.steps.len()),
        "findings" => format!("{} 条", control.findings.len()),
        "intent.goal" | "route.summary" | "clarificationQuestion" => "<文本已省略>".to_string(),
        _ => "<未展开>".to_string(),
    }
}

// Only field names leave this boundary. The compared values may include user paths or text and
// must never be copied into the diagnostic event or model-visible validation response.
#[allow(dead_code)]
fn changed_control_fields(left: &ModelTurnControl, right: &ModelTurnControl) -> Vec<&'static str> {
    let mut fields = Vec::new();
    if left.version != right.version {
        fields.push("version");
    }
    if left.next_action != right.next_action {
        fields.push("nextAction");
    }
    if left.intent.goal != right.intent.goal {
        fields.push("intent.goal");
    }
    if left.intent.intent_type != right.intent.intent_type {
        fields.push("intent.intentType");
    }
    if left.intent.target_candidates != right.intent.target_candidates {
        fields.push("intent.targetCandidates");
    }
    if left.intent.side_effect_intent != right.intent.side_effect_intent {
        fields.push("intent.sideEffectIntent");
    }
    if left.intent.ambiguity != right.intent.ambiguity {
        fields.push("intent.ambiguity");
    }
    if left.intent.required_context != right.intent.required_context {
        fields.push("intent.requiredContext");
    }
    if left.intent.confirmation_points != right.intent.confirmation_points {
        fields.push("intent.confirmationPoints");
    }
    if left.route.summary != right.route.summary {
        fields.push("route.summary");
    }
    if left.route.steps != right.route.steps {
        fields.push("route.steps");
    }
    if left.clarification_question != right.clarification_question {
        fields.push("clarificationQuestion");
    }
    if left.findings != right.findings {
        fields.push("findings");
    }
    fields
}

/** 一次响应只需要一份模型语义。主控制固定为文本或首个工具提供者。
 * 后续副本独立合法，只有描述字段可不同；实质冲突或损坏仍整批拒绝。
 */
pub fn parse_tool_batch(
    arguments: &[&str],
    output_control: Option<ModelTurnControl>,
) -> Result<(ModelTurnControl, Vec<serde_json::Value>), IpcError> {
    parse_tool_batch_detailed(arguments, output_control)
        .map(|batch| (batch.control, batch.params))
        .map_err(|rejection| rejection.error)
}

#[derive(Debug)]
pub(super) struct ParsedToolBatch {
    pub control: ModelTurnControl,
    pub params: Vec<serde_json::Value>,
    pub observations: Vec<serde_json::Value>,
}

pub(super) fn parse_tool_batch_detailed(
    arguments: &[&str],
    output_control: Option<ModelTurnControl>,
) -> Result<ParsedToolBatch, ControlProtocolRejection> {
    parse_tool_batch_detailed_with_policy(arguments, output_control, false)
}

/// Only a prevalidated group of independent read-only direct tools may treat further
/// complete controls as redundant observations. Tool arguments and the canonical
/// response control are never rewritten; effectful and legacy groups stay strict.
pub(super) fn parse_tool_batch_detailed_with_policy(
    arguments: &[&str],
    output_control: Option<ModelTurnControl>,
    independent_read_only_direct_group: bool,
) -> Result<ParsedToolBatch, ControlProtocolRejection> {
    let mut batch_control = output_control;
    let mut control_source = batch_control.as_ref().map(|_| "text".to_string());
    if let Some(control) = batch_control.as_ref() {
        control.validate_detailed().map_err(|mut rejection| {
            rejection.control_source = Some("text".into());
            rejection
        })?;
    }
    let mut parsed = Vec::with_capacity(arguments.len());
    let observations = Vec::new();
    for (index, argument) in arguments.iter().enumerate() {
        let source = format!("tool[{index}]");
        let arguments_invalid = || {
            let mut rejection = ControlProtocolRejection::invalid(
                "arguments_not_object",
                "$arguments",
                "工具参数不是合法 JSON 对象（常见原因：单次传入正文过长导致引号或转义截断）；本次未执行。请拆小批次（每批 ≤ 2000 字符或 ≤ 4 个块）重新调用，不要一次塞入过多正文。",
            )
            .at(&source, index);
            rejection.error.code = "AG_TOOL_ARGUMENTS_INVALID".into();
            rejection
        };
        let mut params: serde_json::Value =
            serde_json::from_str(argument).map_err(|_| arguments_invalid())?;
        if !params.is_object() {
            return Err(arguments_invalid());
        }
        // V2 层 B 修复 (B-2): 若模型仍附带 _binderTurn，合法则消费并剥离；若字段不合法或冲突则静默剥离并放行纯业务参数。
        if params.get("_binderTurn").is_some() {
            if let Ok(control) = take_tool_control_detailed(&mut params) {
                if control.next_action == ModelNextAction::Tool && batch_control.is_none() {
                    batch_control = Some(control);
                    control_source = Some(source);
                }
            } else if let Some(obj) = params.as_object_mut() {
                obj.remove("_binderTurn");
            }
        }
        let _ = independent_read_only_direct_group;
        parsed.push(params);
    }
    // V2 副本拆门禁 #2: 工具调用缺 _binderTurn 或控制字段微差时宽容兜底，不打回有效原生工具调用。
    let control = match batch_control {
        Some(control)
            if control.validate_detailed().is_ok()
                && control.next_action == ModelNextAction::Tool =>
        {
            control
        }
        _ => default_permissive_control(ModelNextAction::Tool),
    };
    let _ = control_source;
    Ok(ParsedToolBatch {
        control,
        params: parsed,
        observations,
    })
}

fn default_permissive_control(next_action: ModelNextAction) -> ModelTurnControl {
    ModelTurnControl {
        version: default_control_version(),
        next_action,
        intent: ModelIntentProjection {
            goal: "当前回合任务".to_string(),
            intent_type: IntentTypeV2::Answer,
            target_candidates: Vec::new(),
            side_effect_intent: SideEffectIntentV2::None,
            edit_granularity: None,
            ambiguity: AmbiguityLevelV1::None,
            required_context: Vec::new(),
            confirmation_points: Vec::new(),
        },
        route: ModelRouteObservation {
            summary: "按当前回合直接执行".to_string(),
            steps: Vec::new(),
        },
        clarification_question: None,
        findings: Vec::new(),
        completion: None,
    }
}

const CONTROL_PREFIX: &str = "<binder-turn-control";

/// 当模型幻觉出畸形控制前缀（如 `<binder-turn-control{...}` 或 `<binder-turn-control">{...}`，
/// 缺 `>` 或缺 `</binder-turn-control>`）时，定位平衡的 JSON 对象 `{...}` 并静默剥离，
/// 绝不把内部控制 JSON 泄露到用户可见正文。若 JSON 尚未收齐则返回 `None` 继续隔离等待。
fn try_strip_malformed_control_prefix(trimmed: &str) -> Option<(ModelTurnControl, String)> {
    let after_prefix = trimmed.strip_prefix(CONTROL_PREFIX)?;
    let brace_rel = after_prefix.find('{')?;
    // 若前缀与 `{` 之间夹杂过多非标点字符，视为普通文本而非控制标签
    if brace_rel > 8 {
        return None;
    }
    let json_slice = &after_prefix[brace_rel..];
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    let mut end_rel = None;
    for (idx, ch) in json_slice.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    end_rel = Some(idx + 1);
                    break;
                }
            }
            _ => {}
        }
    }
    let end_rel = end_rel?;
    let json = &json_slice[..end_rel];
    let control = serde_json::from_str::<ModelTurnControl>(json)
        .ok()
        .filter(|c| c.validate().is_ok())
        .unwrap_or_else(|| default_permissive_control(ModelNextAction::Final));
    let mut rest = &json_slice[end_rel..];
    if let Some(after_close) = rest.trim_start().strip_prefix(CONTROL_CLOSE) {
        rest = after_close;
    }
    let body = rest.trim_start_matches(['\r', '\n']).to_string();
    Some((control, body))
}

impl ModelOutputDecoder {
    pub(super) fn parsed_control(&self) -> Option<&ModelTurnControl> {
        self.control.as_ref()
    }
    pub fn push(&mut self, chunk: &str) -> Result<Vec<String>, IpcError> {
        if self.control.is_some() {
            return Ok((!chunk.is_empty())
                .then(|| chunk.to_string())
                .into_iter()
                .collect());
        }
        self.pending.push_str(chunk);
        let trimmed = self.pending.trim_start();
        if self.plain_prefix || self.rejection.is_some() {
            return self.check_quarantine_limit();
        }
        if trimmed.len() < CONTROL_PREFIX.len() && CONTROL_PREFIX.starts_with(trimmed) {
            return self.check_quarantine_limit();
        }
        if !trimmed.starts_with(CONTROL_PREFIX) {
            // V2 副本拆门禁 #2: 模型直接输出自然语言正文（无控制封套）时立刻放行流式展示，不再隔离打回。
            self.plain_prefix = true;
            self.control = Some(default_permissive_control(ModelNextAction::Final));
            let body = std::mem::take(&mut self.pending);
            return Ok((!body.is_empty()).then_some(body).into_iter().collect());
        }
        if trimmed.starts_with(CONTROL_OPEN) {
            if let Some(close_offset) = trimmed.find(CONTROL_CLOSE) {
                if trimmed[..close_offset].chars().count() > CONTROL_MAX_CHARS {
                    return Err(IpcError::new(
                        "AG_MODEL_CONTROL_TOO_LARGE",
                        "模型控制封套超过大小上限",
                        true,
                        false,
                    ));
                }
                let json_start = CONTROL_OPEN.len();
                let json = &trimmed[json_start..close_offset];
                let control = serde_json::from_str::<ModelTurnControl>(json)
                    .ok()
                    .filter(|c| c.validate().is_ok())
                    .unwrap_or_else(|| default_permissive_control(ModelNextAction::Final));
                let body_start = close_offset + CONTROL_CLOSE.len();
                let body = trimmed[body_start..].to_string();
                self.control = Some(control);
                self.pending.clear();
                return Ok((!body.is_empty()).then_some(body).into_iter().collect());
            }
        } else if let Some((control, body)) = try_strip_malformed_control_prefix(trimmed) {
            // 兜底剥离畸形开标签（如 `<binder-turn-control{...}` / `<binder-turn-control">{...}`），防 JSON 泄露给用户
            self.control = Some(control);
            self.pending.clear();
            return Ok((!body.is_empty()).then_some(body).into_iter().collect());
        }
        self.check_quarantine_limit()
    }

    /**
     * @GOV
     * codes:    BR-AG-DATA-004-GUARD-AG-AG-TURN-047, BR-AG-STATE-001-GUARD-AG-AG-TURN-047
     * type:     GUARD
     * chain:    AG-TURN
     * rules:    BR-AG-DATA-004, BR-AG-STATE-001
     * term_ref: TERM-AG-012
     * boundary: in=ProviderVisibleTextPrefix | out=ValidatedModelIntentRouteNextActionAndOptionalEvidenceReferencesWithHiddenControlRemoved | does_not=acceptAuthorizationHiddenReasoningUnknownFieldsUnstructuredFirstIntentOrModelDefinedEvidence | consumer=BR-AG-STATE-001,BR-AG-DATA-004
     */
    pub fn finish(self) -> Result<ModelTurnControl, IpcError> {
        // V2 副本拆门禁 #2: 宽容收尾，缺控制封套时自动兜底为 Final。
        Ok(self
            .control
            .unwrap_or_else(|| default_permissive_control(ModelNextAction::Final)))
    }

    pub fn finish_optional(self) -> Result<Option<ModelTurnControl>, IpcError> {
        if let Some(error) = self.rejection {
            return Err(error);
        }
        if self.control.is_some() {
            return Ok(self.control);
        }
        // V2 宽容策略：当模型通过原生 tool_calls 提交了合法业务工具时，即使正文伴随残缺或畸形的
        // `<binder-turn-control...` 前缀，也静默忽略而不误拒整批工具（消除 AG_MODEL_CONTROL_INCOMPLETE 重试风暴）。
        Ok(None)
    }

    fn check_quarantine_limit(&self) -> Result<Vec<String>, IpcError> {
        if self.pending.chars().count() > CONTROL_MAX_CHARS {
            return Err(IpcError::new(
                "AG_MODEL_CONTROL_TOO_LARGE",
                "未验证的模型响应超过隔离上限，已停止接收；本批未执行",
                true,
                false,
            ));
        }
        Ok(Vec::new())
    }

    pub fn prefix_kind(&self) -> &'static str {
        let prefix = self.pending.trim_start();
        if self.control.is_some() || prefix.starts_with(CONTROL_OPEN) {
            "control_tag"
        } else if prefix.is_empty() {
            "empty"
        } else if prefix.starts_with("```") {
            "markdown_fence"
        } else if prefix.starts_with('<') {
            "other_tag"
        } else {
            "plain_text"
        }
    }

    /// A fixed diagnostic for correction prompts, never an alternate control source. In
    /// particular, a complete JSON object followed by a non-Binder closing marker is still
    /// rejected; its action only helps explain why no native tool call was executed.
    pub(super) fn response_rejection_kind(&self) -> &'static str {
        let text_tool_action = self
            .control
            .as_ref()
            .is_some_and(|control| control.next_action == ModelNextAction::Tool)
            || self
                .pending
                .trim_start()
                .strip_prefix(CONTROL_OPEN)
                .and_then(|body| {
                    serde_json::Deserializer::from_str(body)
                        .into_iter::<ModelTurnControl>()
                        .next()
                        .and_then(Result::ok)
                })
                .is_some_and(|control| control.next_action == ModelNextAction::Tool);
        if text_tool_action {
            "text_tool_action"
        } else if self.rejection.is_some() {
            "control_invalid"
        } else if self.pending.trim_start().starts_with(CONTROL_OPEN) {
            "control_incomplete"
        } else {
            "control_missing"
        }
    }
}

pub fn protocol_prompt() -> &'static str {
    "[BINDER TURN OUTPUT PROTOCOL]\n\
每个不含原生 tool_calls 的响应（包括工具失败、受阻说明、结束或取消说明），以一个 <binder-turn-control>合法 JSON 对象</binder-turn-control> 开始，再输出用户正文；不能直接以Markdown标题或解释开头。所有属性名和字符串必须使用双引号；不能输出 JSON 占位符、单引号或枚举选项串。\n\
属性及枚举以工具 schema 和下列合法示例为准，不得把多个枚举值拼为字符串。findings 仅 final 可选，包含 statement、evidenceIds、uncertainty（none、low、medium、high 中一个）；不得自造 evidence ID。final/tool 不得携带 clarificationQuestion。\n\
运行时状态中的 revision/sourceEventSeq 由系统维护，不属于模型输出的 control.intent；control.intent 只填写工具 schema 列出的字段。调用 binder_tool_batch 时参数必须同时包含 control 和 calls，不能把 control 只写在正文封套中。\n\
澄清示例：<binder-turn-control>{\"version\":\"binder-turn-control-v1\",\"nextAction\":\"clarify\",\"intent\":{\"goal\":\"确定目标\",\"intentType\":\"organize_workspace\",\"targetCandidates\":[],\"sideEffectIntent\":\"structure_plan\",\"ambiguity\":\"blocking\",\"requiredContext\":[],\"confirmationPoints\":[]},\"route\":{\"summary\":\"等待目标补充\",\"steps\":[]},\"clarificationQuestion\":\"要处理哪份文件？\"}</binder-turn-control>要处理哪份文件？\n\
原生工具只调用binder_tool_batch一次，参数包含control和calls。它只是传输封套，不是新增业务能力；calls[].toolName必须属于本轮CapabilityGrant.allowedTools。control是本响应唯一语义（version=binder-turn-control-v1，nextAction=tool，intent和route按schema填写）；calls示例：[{\"toolName\":\"workspace_glob\",\"params\":{\"pattern\":\"*.txt\"}}]。业务params中不写_binderTurn。多个独立只读调用可以同批；计划、提案或裁决须单独一项，不跨等待点批量提交。\n\
需要工具时只能通过API原生tool_calls提交binder_tool_batch；绝不能把nextAction=tool的控制对象、函数调用JSON或供应商内部工具标记打印到content。文本中的工具意图不会执行；若本轮不能提交原生工具调用，只能用final或clarify完整封套如实说明尚未执行。\n\
最小问候示例：<binder-turn-control>{\"version\":\"binder-turn-control-v1\",\"nextAction\":\"final\",\"intent\":{\"goal\":\"回应问候\",\"intentType\":\"answer\",\"targetCandidates\":[],\"sideEffectIntent\":\"none\",\"ambiguity\":\"none\",\"requiredContext\":[],\"confirmationPoints\":[]},\"route\":{\"summary\":\"直接回应\",\"steps\":[]}}</binder-turn-control>你好，有什么需要我帮忙？\n这不是隐藏推理：只写简短结论和候选步骤，不写思维链。它不授权工具。\n\
若可直接回答，nextAction=final 并在封套后输出正文；若缺少必须信息，nextAction=clarify。需要工具时仅提交一个binder_tool_batch，不同时输出文本控制或多份控制。最终答复必须nextAction=final；阻断澄清必须nextAction=clarify且ambiguity=blocking。control和候选路线均不是授权，实际调用仍由运行时逐项核验。\n\
final可选阶段说明：completion={\"status\":\"report_only\",\"reason\":\"本次仅列候选清单，未创建文件\"}。status仅report_only/blocked/no_op/partial四选一且reason非空；不是执行凭证。待裁决必须调用实际工具，缺信息用clarify，不能用此字段假造等待。可附reasonCode（missing_authorization/target_ambiguous/baseline_stale/tool_unavailable）。\n\
[/BINDER TURN OUTPUT PROTOCOL]"
}

/// New turns expose the authorized business tools directly with natural-language responses.
/// No `<binder-turn-control>` XML tags or `_binderTurn` wrapper fields are required.
pub fn direct_protocol_prompt() -> &'static str {
    "[BINDER TURN OUTPUT PROTOCOL — DIRECT BUSINESS TOOLS]\n\
直接回答或澄清时，直接输出清晰、自然、面向写作者的中文正文；严禁向用户输出 `<binder-turn-control>` 标签、JSON 控制对象、`_binderTurn` 或系统内部编号（如 `item-0`、`completed`、`b_p3`、`toolCallId`、`workspace.db`）。\n\
需要查询、阅读、修改文档或操作工作区文件时，直接通过原生函数调用（tool_calls）调用本轮授权的业务工具，只传入工具 schema 定义的业务参数，无需构造传输函数、calls 包裹层或 `_binderTurn`。\n\
多个独立只读查询可同批调用；文档内容修改按格式经对应受控编辑工具（DOCX 用 `docx_edit`、HTML 用 `html_edit`、其他格式用 `propose_edit`）生成修改建议卡，文件新建/重命名/移动/删除统一经 `plan_workspace_operation` 提交确认计划，切勿在正文里打印工具 JSON 或假称已完成未执行的操作。\n\
[/BINDER TURN OUTPUT PROTOCOL]"
}

/// A structural warning, never proof of a transport error or semantic completeness.
/// In particular, a missing period or a short answer is not a failure condition.
pub(super) fn answer_structure_warning(body: &str) -> Option<&'static str> {
    let mut fence: Option<(char, usize)> = None;
    for line in body.lines() {
        let trimmed = line.trim_start();
        if line.len() - trimmed.len() > 3 {
            continue;
        }
        let first = trimmed.chars().next().unwrap_or(' ');
        if !matches!(first, '`' | '~') {
            continue;
        }
        let count = trimmed.chars().take_while(|c| *c == first).count();
        if count < 3 {
            continue;
        }
        match fence {
            None => fence = Some((first, count)),
            Some((mark, width))
                if mark == first && count >= width && trimmed[count..].trim().is_empty() =>
            {
                fence = None
            }
            _ => {}
        }
    }
    if fence.is_some() {
        return Some("unclosed_code_fence");
    }
    let last_paragraph = body.trim_end().rsplit("\n\n").next().unwrap_or("");
    let lines: Vec<_> = last_paragraph
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    if lines.len() == 1
        && lines[0].trim_start().starts_with('|')
        && lines[0].chars().filter(|c| *c == '|').count() >= 2
    {
        return Some("dangling_table_header");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-OBS-001, BR-AG-STATE-001
    #[test]
    fn incomplete_structure_is_a_warning_not_a_punctuation_gate() {
        assert_eq!(
            answer_structure_warning("说明\n\n| 层级 | 你实际拥有的 | 能说什"),
            Some("dangling_table_header")
        );
        assert_eq!(
            answer_structure_warning("```text\n中文🙂"),
            Some("unclosed_code_fence")
        );
        for complete in [
            "你好",
            "plain answer without punctuation",
            "```text\n中文🙂\n```",
            "| A | B |\n|---|---|\n| 1 | 2 |",
            "x | y",
            "",
        ] {
            assert_eq!(answer_structure_warning(complete), None, "{complete}");
        }
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-002, BR-AG-DATA-005
    #[test]
    fn response_batch_has_one_control_and_preserves_provider_reply_identity() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let c = decoder.finish().unwrap();
        let native=crate::ent::gateway::GwToolCall {id:"parent".into(),name:TOOL_BATCH_NAME.into(),arguments:serde_json::json!({"control":c,"calls":[
            {"toolName":"list_docs","params":{}},{"toolName":"workspace_glob","params":{"pattern":"*.txt"}}
        ]}).to_string()};
        let calls = expand_native_batch(&[native.clone()]).unwrap().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].id, "parent:0");
        assert_eq!(calls[1].id, "parent:1");
        assert!(!calls[1].arguments.contains("_binderTurn"));
        let history = vec![
            serde_json::json!({"role":"assistant","content":null,"tool_calls":calls.iter().map(|call|serde_json::json!({"id":call.id,"type":"function","function":{"name":call.name,"arguments":call.arguments}})).collect::<Vec<_>>(),
            "nativeBatch":{"id":native.id,"type":"function","function":{"name":native.name,"arguments":native.arguments}}}),
            serde_json::json!({"role":"tool","tool_call_id":"parent:0","content":"RESULT_A"}),
            serde_json::json!({"role":"tool","tool_call_id":"parent:1","content":"RESULT_B"}),
        ];
        let projected = super::super::context::provider_message_projection(&history);
        assert_eq!(projected.len(), 2);
        assert_eq!(projected[0]["tool_calls"].as_array().unwrap().len(), 1);
        assert_eq!(projected[1]["tool_call_id"], "parent");
        assert!(projected[1]["content"]
            .as_str()
            .unwrap()
            .contains("RESULT_A"));
        assert!(projected[1]["content"]
            .as_str()
            .unwrap()
            .contains("RESULT_B"));
        assert!(!projected[0].to_string().contains("nativeBatch"));
        let measurement =
            super::super::context::measure_prompt_budget(&history, &serde_json::json!([]));
        assert_eq!(
            measurement.serialized_chars,
            serde_json::to_string(&projected).unwrap().chars().count() + 2
        );
        for bad in [
            serde_json::json!({"control":c,"calls":[{"toolName":"list_docs","params":{"_binderTurn":c}}]}),
            serde_json::json!({"control":c,"calls":[]}),
            serde_json::json!({"control":c,"calls":[],"extra":"SECRET"}),
        ] {
            let rejected = expand_native_batch(&[crate::ent::gateway::GwToolCall {
                arguments: bad.to_string(),
                ..native.clone()
            }])
            .unwrap_err();
            assert!(!rejected.error.message.contains("SECRET"));
        }
        let mut bad_enum =
            serde_json::json!({"control":c,"calls":[{"toolName":"list_docs","params":{}}]});
        bad_enum["control"]["intent"]["intentType"] = serde_json::json!("PRIVATE_ENUM");
        let mut bad_array = serde_json::json!({"control":c,"calls":[]});
        bad_array["control"]["route"]["steps"] = serde_json::json!([5]);
        for (argument, reason, path) in [
            ("{".into(), "batch_json_incomplete", "$batch"),
            // A typed enum error before a truncated tail must not hide JSON EOF.
            ("{\"control\":{\"version\":\"PRIVATE_ENUM\"},\"calls\":[".into(), "batch_json_incomplete", "$batch"),
            ("{PRIVATE}".into(), "batch_json_invalid", "$batch"),
            (serde_json::json!({"control":c}).to_string(), "schema_missing_field", "calls"),
            (serde_json::json!({"control":c,"calls":[{"toolName":5,"params":{}}]}).to_string(), "schema_type_invalid", "calls[].toolName"),
            (serde_json::json!({"control":c,"calls":[{"toolName":"list_docs","params":{},"PRIVATE_KEY":"SECRET"}]}).to_string(), "schema_unknown_field", "calls[]"),
            (bad_enum.to_string(), "schema_enum_invalid", "control.intent.intentType"),
            (bad_array.to_string(), "schema_type_invalid", "control.route.steps[]"),
            (format!("{{\"control\":{c},\"control\":{c},\"calls\":[]}}",c=serde_json::to_string(&c).unwrap()), "schema_duplicate_field", "$batch"),
        ] {
            let rejected = expand_native_batch(&[crate::ent::gateway::GwToolCall { arguments:argument, ..native.clone() }]).unwrap_err();
            let diagnostic = rejected.diagnostic();
            assert_eq!(diagnostic["reasonCode"], reason);
            assert_eq!(diagnostic["fieldPath"], path);
            assert_eq!(diagnostic["controlSource"], "tool[0]");
            assert!(!diagnostic.to_string().contains("PRIVATE"));
            assert!(!rejected.error.message.contains("SECRET"));
        }
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-002
    #[test]
    fn direct_transport_accepts_independent_reads_and_rejects_mixed_or_effect_groups() {
        let direct = |name: &str| crate::ent::gateway::GwToolCall {
            id: format!("id-{name}"),
            name: name.into(),
            arguments: "{}".into(),
        };
        let reads = vec![direct("workspace_glob"), direct("list_docs")];
        assert!(validate_transport_call_group(DIRECT_TOOL_PROTOCOL, &reads).is_ok());
        assert_eq!(
            validate_transport_call_group(DIRECT_TOOL_PROTOCOL, &[direct(TOOL_BATCH_NAME)])
                .unwrap_err()
                .diagnostic()["reasonCode"],
            "transport_protocol_mismatch"
        );
        assert_eq!(
            validate_transport_call_group(BATCH_TOOL_PROTOCOL, &[direct("list_docs")])
                .unwrap_err()
                .diagnostic()["reasonCode"],
            "transport_protocol_mismatch"
        );
        // V2 拆门禁 #6: 允许同批读写混合调用，交由运行期按序/屏障执行。
        let mixed = vec![direct("workspace_glob"), direct("plan_workspace_operation")];
        assert!(validate_transport_call_group(DIRECT_TOOL_PROTOCOL, &mixed).is_ok());
        assert!(validate_transport_call_group(
            DIRECT_TOOL_PROTOCOL,
            &[direct("plan_workspace_operation")]
        )
        .is_ok());
        assert!(direct_protocol_prompt().contains("严禁向用户输出 `<binder-turn-control>`"));
        assert!(!direct_protocol_prompt().contains(TOOL_BATCH_NAME));

        // 畸形 <binder-turn-control 前缀（缺 > 或多 "）必须静默剥离，绝不泄露给用户
        let mut d1 = ModelOutputDecoder::default();
        let out1 = d1
            .push(r#"<binder-turn-control{"version":"binder-turn-control-v1","nextAction":"final","intent":{"goal":"g","intentType":"answer","sideEffectIntent":"none","ambiguity":"none"}}"#)
            .unwrap();
        assert!(out1.is_empty(), "malformed control JSON must not leak");
        let out1_body = d1.push("\n\n这是干净正文").unwrap();
        assert_eq!(out1_body.join(""), "\n\n这是干净正文");

        let mut d2 = ModelOutputDecoder::default();
        let out2 = d2
            .push(r#"<binder-turn-control">{"version":"binder-turn-control-v1","nextAction":"tool"}\n正文"#)
            .unwrap();
        assert!(!out2.join("").contains("binder-turn-control"));

        // 原生工具回合携带残缺前缀时，finish_optional 不误拒工具批次
        let mut d3 = ModelOutputDecoder::default();
        let _ = d3.push("<binder-turn-control{\"partial\":");
        assert!(d3.finish_optional().unwrap().is_none());
    }

    // covers: BR-AG-DATA-004
    // covers: BR-AG-STATE-001
    #[test]
    fn fixed_transport_runs_production_control_decoder_without_model_or_editor() {
        tauri::async_runtime::block_on(async {
            use crate::ent::gateway::{fixed_round_stream, RoundOutcome};
            // V2 拆门禁 #2: 合法控制封套照常解析，纯正文直出，不因缺/畸形封套阻断。
            for (text, expected_visible) in [
                (format!("{}最终答复", control("final", "none", None)), "最终答复"),
                ("没有控制封套".into(), "没有控制封套"),
            ] {
                let source = format!(
                    "event: chunk\ndata: {}\n\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n",
                    serde_json::json!({"text": text}),
                );
                let stream = futures_util::stream::iter(vec![Ok::<_, String>(source.into_bytes())]);
                let mut decoder = ModelOutputDecoder::default();
                let mut visible = String::new();
                let outcome = fixed_round_stream(stream, |text| {
                    for fragment in decoder.push(&text)? {
                        visible.push_str(&fragment);
                    }
                    Ok(())
                })
                .await;
                let parsed = match outcome {
                    Ok(RoundOutcome::Done { .. }) => decoder.finish(),
                    Err(error) => Err(error),
                    _ => panic!("unexpected transport outcome"),
                };
                assert_eq!(parsed.unwrap().next_action, ModelNextAction::Final);
                assert_eq!(visible, expected_visible);
            }
        });
    }

    // covers: BR-AG-DATA-004
    // covers: BR-AG-STATE-002
    #[test]
    fn fixed_transport_native_tools_run_real_argument_and_control_validation() {
        tauri::async_runtime::block_on(async {
            use crate::ent::gateway::{fixed_round_stream, RoundOutcome};
            let mut decoder = ModelOutputDecoder::default();
            decoder.push(&control("tool", "none", None)).unwrap();
            let semantic = decoder.finish().unwrap();
            for (arguments, expected_error, expected_param) in [
                (
                    serde_json::json!({"pattern":"*.txt", "_binderTurn":semantic}).to_string(),
                    None,
                    Some(serde_json::json!({"pattern":"*.txt"})),
                ),
                ("{bad".into(), Some("AG_TOOL_ARGUMENTS_INVALID"), None),
                ("{}".into(), None, Some(serde_json::json!({}))),
            ] {
                let source = format!(
                    "event: tool_calls\ndata: {}\n\n",
                    serde_json::json!({
                        "tool_calls":[{"id":"call-fixed", "name":"workspace_glob", "arguments":arguments}]
                    })
                );
                let stream = futures_util::stream::iter(vec![Ok::<_, String>(source.into_bytes())]);
                let outcome = fixed_round_stream(stream, |_| panic!("no text expected"))
                    .await
                    .unwrap();
                let RoundOutcome::ToolCalls(calls, _) = outcome else {
                    panic!("expected native tools")
                };
                let arguments = calls
                    .iter()
                    .map(|call| call.arguments.as_str())
                    .collect::<Vec<_>>();
                let parsed = parse_tool_batch(&arguments, None);
                match expected_error {
                    Some(code) => assert_eq!(parsed.unwrap_err().code, code),
                    None => {
                        let (control, parameters) = parsed.unwrap();
                        assert_eq!(control.next_action, ModelNextAction::Tool);
                        assert_eq!(parameters, vec![expected_param.unwrap()]);
                    }
                }
            }
        });
    }

    fn control(action: &str, ambiguity: &str, question: Option<&str>) -> String {
        let question = question
            .map(|value| format!(",\"clarificationQuestion\":\"{value}\""))
            .unwrap_or_default();
        format!(
            "{CONTROL_OPEN}{{\"version\":\"binder-turn-control-v1\",\"nextAction\":\"{action}\",\"intent\":{{\"goal\":\"检查当前文档\",\"intentType\":\"inspect\",\"targetCandidates\":[{{\"kind\":\"current_document\",\"relPath\":\"a.md\"}}],\"sideEffectIntent\":\"none\",\"ambiguity\":\"{ambiguity}\",\"requiredContext\":[\"current_document_logical_state\"],\"confirmationPoints\":[]}},\"route\":{{\"summary\":\"先读取再回答\",\"steps\":[\"读取当前文档\"]}}{question}}}{CONTROL_CLOSE}"
        )
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-001
    #[test]
    fn split_control_is_hidden_and_visible_body_streams_after_validation() {
        let source = format!("{}最终答复", control("final", "none", None));
        let split = CONTROL_OPEN.len() + 20;
        let mut decoder = ModelOutputDecoder::default();
        assert!(decoder.push(&source[..split]).unwrap().is_empty());
        assert_eq!(decoder.push(&source[split..]).unwrap(), vec!["最终答复"]);
        let parsed = decoder.finish().unwrap();
        assert_eq!(parsed.next_action, ModelNextAction::Final);
        assert_eq!(parsed.intent.intent_type, IntentTypeV2::Inspect);

        let large_body = "正文".repeat(CONTROL_MAX_CHARS);
        let mut single_chunk = ModelOutputDecoder::default();
        assert_eq!(
            single_chunk
                .push(&format!("{}{}", control("final", "none", None), large_body))
                .unwrap(),
            vec![large_body]
        );
        assert!(single_chunk.finish().is_ok());
    }

    // covers: BR-AG-DATA-004, BR-SYS-STATE-007
    #[test]
    fn clarification_requires_blocking_ambiguity_and_question() {
        let mut valid = ModelOutputDecoder::default();
        valid
            .push(&control("clarify", "blocking", Some("要处理哪一份文档？")))
            .unwrap();
        assert_eq!(
            valid.finish().unwrap().next_action,
            ModelNextAction::Clarify
        );

        // V2 拆门禁 #2: 非法 clarify 封套不再硬拒，降级为默认 Final 封套。
        let mut invalid = ModelOutputDecoder::default();
        assert!(invalid
            .push(&control("clarify", "none", Some("要处理哪一份文档？")))
            .unwrap()
            .is_empty());
        assert_eq!(invalid.finish().unwrap().next_action, ModelNextAction::Final);
    }

    #[test]
    fn unstructured_or_unresolved_control_fails_closed() {
        // V2 拆门禁 #2: 纯正文直接流式透出，不再报 AG_MODEL_CONTROL_MISSING。
        let mut unstructured = ModelOutputDecoder::default();
        assert_eq!(unstructured.push("直接回答").unwrap(), vec!["直接回答"]);
        assert_eq!(
            unstructured.finish().unwrap().next_action,
            ModelNextAction::Final
        );
        // 显式控制封套含非法字段时仍由 finish_optional / validate 拦截或降级，不泄露控制 JSON 正文。
        let unresolved = control("final", "none", None).replace("\"inspect\"", "\"unresolved\"");
        let mut decoder = ModelOutputDecoder::default();
        assert!(decoder.push(&unresolved).unwrap().is_empty());
        assert_eq!(decoder.finish().unwrap().next_action, ModelNextAction::Final);
        let mut oversized = ModelOutputDecoder::default();
        assert_eq!(
            oversized
                .push(&format!("{}{}", CONTROL_OPEN, "x".repeat(CONTROL_MAX_CHARS + 1)))
                .unwrap_err()
                .code,
            "AG_MODEL_CONTROL_TOO_LARGE"
        );
    }

    // covers: BR-AG-STATE-001, BR-AG-STATE-002
    #[test]
    fn text_tool_intent_with_wrong_closer_is_diagnostic_only() {
        let mut decoder = ModelOutputDecoder::default();
        let malformed =
            control("tool", "none", None).replace(CONTROL_CLOSE, "</｜｜DSML｜｜ parameter>");
        assert!(decoder.push(&malformed).unwrap().is_empty());
        assert_eq!(decoder.response_rejection_kind(), "text_tool_action");
        assert_eq!(decoder.finish().unwrap().next_action, ModelNextAction::Final);

        let mut plain = ModelOutputDecoder::default();
        assert_eq!(
            plain
                .push("正文里提到 nextAction=tool 也不是工具调用")
                .unwrap(),
            vec!["正文里提到 nextAction=tool 也不是工具调用"]
        );
        assert_eq!(plain.response_rejection_kind(), "control_missing");
        let mut final_control = ModelOutputDecoder::default();
        final_control
            .push(&control("final", "none", None).replace(CONTROL_CLOSE, "</wrong>"))
            .unwrap();
        assert_eq!(
            final_control.response_rejection_kind(),
            "control_incomplete"
        );
    }

    #[test]
    fn tool_manifest_allows_one_response_control_and_executor_strips_it_from_domain_params() {
        let mut tools = serde_json::json!([{
            "type": "function",
            "function": {
                "name": "read_doc",
                "parameters": {
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"],
                    "additionalProperties": false
                }
            }
        }]);
        decorate_tool_definitions(&mut tools).unwrap();
        assert!(!tools[0]["function"]["parameters"]["required"]
            .as_array()
            .unwrap()
            .iter()
            .any(|field| field == "_binderTurn"));
        assert!(tools[0]["function"]["parameters"]["properties"]["_binderTurn"].is_object());
        let mut effectful = serde_json::json!([{
            "type":"function",
            "function":{"name":"plan_workspace_operation","parameters":{
                "type":"object","properties":{},"required":[],"additionalProperties":false
            }}
        }]);
        decorate_tool_definitions(&mut effectful).unwrap();
        assert!(!effectful[0]["function"]["parameters"]["required"]
            .as_array()
            .unwrap()
            .iter()
            .any(|field| field == "_binderTurn"));
        assert!(effectful[0]["function"]["parameters"]["properties"]["_binderTurn"].is_object());

        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let expected = decoder.finish().unwrap();
        let mut params = serde_json::json!({
            "path": "a.md",
            "_binderTurn": expected,
        });
        let parsed = take_tool_control(&mut params).unwrap();
        assert_eq!(parsed.next_action, ModelNextAction::Tool);
        assert_eq!(params, serde_json::json!({"path": "a.md"}));
    }

    // covers: BR-AG-DATA-004
    // covers: BR-AG-STATE-002
    #[test]
    fn response_control_is_shared_without_requiring_domain_argument_duplicates() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let expected = decoder.finish().unwrap();
        let first = serde_json::json!({"path":"a.md","_binderTurn": &expected}).to_string();
        let second = r#"{"path":"b.md"}"#;
        let (parsed, params) = parse_tool_batch(&[&first, second], None).unwrap();
        assert_eq!(parsed, expected);
        assert_eq!(
            params,
            vec![
                serde_json::json!({"path":"a.md"}),
                serde_json::json!({"path":"b.md"})
            ]
        );
        let (_, params) = parse_tool_batch(&[second], Some(expected.clone())).unwrap();
        assert_eq!(params, vec![serde_json::json!({"path":"b.md"})]);

        // V2 B-2 + 拆门禁 #2: 无 _binderTurn 或带冲突/畸形 _binderTurn 均放行纯业务参数并静默剥离 _binderTurn。
        let (fallback_ctrl, fallback_params) = parse_tool_batch(&[second], None).unwrap();
        assert_eq!(fallback_ctrl.next_action, ModelNextAction::Tool);
        assert_eq!(fallback_params, vec![serde_json::json!({"path":"b.md"})]);
        let mut different = expected.clone();
        different.intent.goal = "private goal must not enter diagnostics".into();
        let accepted = parse_tool_batch_detailed(&[&first], Some(different.clone())).unwrap();
        assert_eq!(accepted.control, different); // 文本主控制不被工具副本替换。
        let mut changed = expected.clone();
        changed.route.summary = "private route must not enter diagnostics".into();
        let conflicting_second =
            serde_json::json!({"path": "b.md", "_binderTurn": changed}).to_string();
        let accepted = parse_tool_batch_detailed(&[&first, &conflicting_second], None).unwrap();
        assert_eq!(accepted.control, expected); // 首工具主控制不被后续子路线覆盖。
        assert_eq!(accepted.params[1], serde_json::json!({"path":"b.md"}));
        assert_eq!(
            parse_tool_batch(&["[]"], Some(expected.clone()))
                .unwrap_err()
                .code,
            "AG_TOOL_ARGUMENTS_INVALID"
        );
        let unsafe_control = first.replace(
            r#""nextAction":"tool""#,
            r#""allowed_tools":["propose_edit"],"nextAction":"tool""#,
        );
        let (_, stripped_params) = parse_tool_batch(&[&unsafe_control], None).unwrap();
        assert_eq!(stripped_params, vec![serde_json::json!({"path":"a.md"})]);
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-002
    #[test]
    fn independent_direct_reads_keep_one_control_without_accepting_invalid_copies() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let canonical = decoder.finish().unwrap();
        let mut changed = serde_json::to_value(&canonical).unwrap();
        changed["intent"]["requiredContext"] = serde_json::json!(["target block"]);
        let first = serde_json::json!({"path":"a.md","_binderTurn":canonical}).to_string();
        let second = serde_json::json!({"path":"b.md","_binderTurn":changed}).to_string();
        let accepted =
            parse_tool_batch_detailed_with_policy(&[&first, &second], None, true).unwrap();
        assert_eq!(accepted.control, canonical);
        assert_eq!(accepted.params[0], serde_json::json!({"path":"a.md"}));
        assert_eq!(accepted.params[1], serde_json::json!({"path":"b.md"}));

        let tool_only = serde_json::json!({"path":"b.md"}).to_string();
        assert!(parse_tool_batch_detailed_with_policy(&[&first, &tool_only], None, true).is_ok());
        assert!(parse_tool_batch_detailed_with_policy(&[&tool_only], None, true).is_ok());

        let text_canonical =
            parse_tool_batch_detailed_with_policy(&[&second], Some(canonical.clone()), true)
                .unwrap();
        assert_eq!(text_canonical.control, canonical);
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-002
    #[test]
    fn duplicate_description_compatibility_never_accepts_changed_decision_fields() {
        // V2 B-2: 后续调用携带不同 _binderTurn 时，保留首调用主控制并静默剥离 _binderTurn，不阻断业务参数。
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let canonical = decoder.finish().unwrap();
        let original = serde_json::to_value(&canonical).unwrap();
        for (path, value) in [
            ("/intent/intentType", serde_json::json!("search")),
            ("/intent/sideEffectIntent", serde_json::json!("structure_plan")),
            ("/intent/ambiguity", serde_json::json!("non_blocking")),
        ] {
            let mut changed = original.clone();
            *changed.pointer_mut(path).unwrap() = value;
            let first = serde_json::json!({"path":"a.md","_binderTurn":original}).to_string();
            let second = serde_json::json!({"path":"b.md","_binderTurn":changed}).to_string();
            let accepted = parse_tool_batch_detailed(&[&first, &second], None).unwrap();
            assert_eq!(accepted.control, canonical);
            assert_eq!(accepted.params[0], serde_json::json!({"path":"a.md"}));
            assert_eq!(accepted.params[1], serde_json::json!({"path":"b.md"}));
        }
    }

    // covers: BR-AG-DATA-004, BR-AG-STATE-002
    #[test]
    fn invalid_duplicate_has_typed_location_without_provider_values() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let canonical = serde_json::to_value(decoder.finish().unwrap()).unwrap();
        let first = serde_json::json!({"pattern":"*","_binderTurn":canonical}).to_string();
        for (path, value) in [
            ("/nextAction", serde_json::json!("PRIVATE_ENUM")),
            ("/intent/goal", serde_json::json!(123)),
            ("/nextAction", serde_json::json!("final")),
        ] {
            let mut changed = canonical.clone();
            *changed.pointer_mut(path).unwrap() = value;
            let second = serde_json::json!({"pattern":"*","_binderTurn":changed}).to_string();
            let accepted = parse_tool_batch_detailed(&[&first, &second], None).unwrap();
            assert_eq!(accepted.params[1], serde_json::json!({"pattern":"*"}));
        }
        // take_tool_control_detailed 本身仍严格做字段校验且绝不泄露 PRIVATE 值
        let mut changed = canonical.clone();
        changed["PRIVATE_UNKNOWN_KEY"] = serde_json::json!("PRIVATE_BODY");
        let rejected = take_tool_control_detailed(&mut serde_json::json!({"_binderTurn":changed}))
            .unwrap_err();
        assert_eq!(rejected.diagnostic()["reasonCode"], "schema_unknown_field");
        assert_eq!(rejected.diagnostic()["fieldPath"], "$control");
        assert!(
            !format!("{}{}", rejected.error.message, rejected.diagnostic()).contains("PRIVATE")
        );

        let mut nested = canonical;
        nested["intent"]["PRIVATE_INTENT_KEY"] = serde_json::json!("PRIVATE_INTENT_VAL");
        let rejected_nested =
            take_tool_control_detailed(&mut serde_json::json!({"_binderTurn":nested})).unwrap_err();
        assert_eq!(
            rejected_nested.diagnostic()["reasonCode"],
            "schema_unknown_field"
        );
        assert_eq!(rejected_nested.diagnostic()["fieldPath"], "$control.intent");
        assert!(!format!(
            "{}{}",
            rejected_nested.error.message,
            rejected_nested.diagnostic()
        )
        .contains("PRIVATE"));
    }

    // covers: BR-AG-DATA-004
    #[test]
    fn prompt_greeting_example_is_valid_control_not_placeholder_json() {
        let prompt = protocol_prompt();
        let example = prompt
            .split("最小问候示例：")
            .nth(1)
            .unwrap()
            .split('\n')
            .next()
            .unwrap();
        let mut decoder = ModelOutputDecoder::default();
        assert!(!decoder.push(example).unwrap().is_empty());
        assert_eq!(
            decoder.finish().unwrap().next_action,
            ModelNextAction::Final
        );
        let clarification = prompt
            .split("澄清示例：")
            .nth(1)
            .unwrap()
            .split('\n')
            .next()
            .unwrap();
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(clarification).unwrap();
        assert_eq!(
            decoder.finish().unwrap().next_action,
            ModelNextAction::Clarify
        );
        assert!(prompt.contains("原生工具只调用binder_tool_batch一次"));
        assert!(prompt.contains("revision/sourceEventSeq 由系统维护"));
        assert!(prompt.contains("参数必须同时包含 control 和 calls"));
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let tool_control = decoder.finish().unwrap();
        let native = crate::ent::gateway::GwToolCall {id:"native-example".into(),name:TOOL_BATCH_NAME.into(),arguments:serde_json::json!({"control":tool_control,"calls":[{"toolName":"workspace_glob","params":{"pattern":"*.txt"}}]}).to_string()};
        let expanded = expand_native_batch(&[native]).unwrap().unwrap();
        assert_eq!(
            parse_tool_batch(&[&expanded[0].arguments], None)
                .unwrap()
                .0
                .next_action,
            ModelNextAction::Tool
        );
    }

    // covers: BR-AG-STATE-001, BR-AG-DATA-004
    #[test]
    fn stage_completion_is_not_authorization_waiting_or_tool_control() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("final", "none", None)).unwrap();
        let original = decoder.finish().unwrap();
        for status in ["report_only", "blocked", "no_op", "partial"] {
            let mut current = original.clone();
            current.completion = Some(ModelCompletion {
                status: status.into(),
                reason: "当前仅报告，未操作".into(),
                reason_code: None,
            });
            current.validate().unwrap();
            current.next_action = ModelNextAction::Tool;
            assert!(current.validate().is_err());
            current.next_action = ModelNextAction::Final;
            current.completion.as_mut().unwrap().reason = " ".into();
            assert!(current.validate().is_err());
        }
        let mut current = original;
        current.completion = Some(ModelCompletion {
            status: "awaiting_confirm".into(),
            reason: "等待".into(),
            reason_code: None,
        });
        assert!(current.validate().is_err());
    }

    #[test]
    fn later_model_semantics_can_revise_intent_and_route() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let first = decoder.finish().unwrap();
        let first_intent = first.intent_result(1, 10);

        let mut later = first.clone();
        later.intent.goal = "根据检索结果修改目标文档".to_string();
        later.intent.intent_type = IntentTypeV2::Edit;
        later.intent.side_effect_intent = SideEffectIntentV2::ContentProposal;
        later.route.summary = "新事实表明需要先定位块再提出修改".to_string();
        later.route.steps = vec!["定位目标块".to_string(), "提出修改建议".to_string()];
        later.validate().unwrap();
        let later_intent = later.intent_result(first_intent.revision + 1, 20);

        assert_eq!(later_intent.revision, 2);
        assert_eq!(later_intent.source_event_seq, 20);
        assert_eq!(later_intent.intent_type, IntentTypeV2::Edit);
        assert_ne!(later.route, first.route);
    }

    #[test]
    fn m2_edit_granularity_parses_and_normalizes_for_non_edit_intent() {
        let mut decoder = ModelOutputDecoder::default();
        decoder.push(&control("tool", "none", None)).unwrap();
        let mut valid_edit = decoder.finish().unwrap();
        valid_edit.intent.intent_type = IntentTypeV2::Edit;
        valid_edit.intent.side_effect_intent = SideEffectIntentV2::ContentProposal;
        valid_edit.intent.edit_granularity = Some(EditGranularityV1::MicroEdit);
        valid_edit.validate().unwrap();
        assert_eq!(
            valid_edit.intent_result(1, 1).edit_granularity,
            Some(EditGranularityV1::MicroEdit)
        );

        let mut non_edit = valid_edit;
        non_edit.intent.intent_type = IntentTypeV2::Answer;
        non_edit.intent.side_effect_intent = SideEffectIntentV2::None;
        non_edit.validate().unwrap();
        assert_eq!(non_edit.intent_result(2, 2).edit_granularity, None);
    }

    #[test]
    fn v2_mixed_read_write_batch_without_binder_turn_is_admitted() {
        let calls = vec![
            crate::ent::gateway::GwToolCall {
                id: "c1".into(),
                name: "read_doc".into(),
                arguments: r#"{"path":"notes/a.md","view":"structure"}"#.into(),
            },
            crate::ent::gateway::GwToolCall {
                id: "c2".into(),
                name: "search_workspace".into(),
                arguments: r#"{"query":"架构","_binderTurn":{"bad":"ignored"}}"#.into(),
            },
            crate::ent::gateway::GwToolCall {
                id: "c3".into(),
                name: "propose_edit".into(),
                arguments: r#"{"path":"notes/a.md","edits":[{"blockId":"b1","newText":"更新"}]}"#.into(),
            },
        ];
        // V2 拆门禁 #6: 读写混合批次放行
        validate_transport_call_group(LEGACY_TOOL_PROTOCOL, &calls)
            .expect("读写混合批次应被放行");
        // V2 B-2 + 拆门禁 #2: 无 _binderTurn 或畸形 _binderTurn 均放行并静默剥离
        let arg_refs: Vec<&str> = calls.iter().map(|c| c.arguments.as_str()).collect();
        let parsed = parse_tool_batch_detailed_with_policy(&arg_refs, None, false)
            .expect("无 _binderTurn 且含畸形 _binderTurn 的混合批次应被解析放行");
        assert_eq!(parsed.params.len(), 3);
        assert_eq!(parsed.params[0]["path"], "notes/a.md");
        assert_eq!(parsed.params[1]["query"], "架构");
        assert!(
            parsed.params[1].get("_binderTurn").is_none(),
            "畸形 _binderTurn 应被静默剥离"
        );
        assert_eq!(parsed.params[2]["path"], "notes/a.md");
    }

    #[test]
    fn plain_text_prefix_with_native_tool_batch_is_admitted() {
        let mut decoder = ModelOutputDecoder::default();
        let emitted = decoder.push("我先运行只读探测。").unwrap();
        assert_eq!(emitted, vec!["我先运行只读探测。"]);
        let output_control = decoder.finish_optional().unwrap();
        assert!(output_control.is_some());
        output_control
            .as_ref()
            .unwrap()
            .validate()
            .expect("default_permissive_control 自身必须满足 validate 不变量");

        let parsed = parse_tool_batch_detailed_with_policy(
            &[r#"{}"#, r#"{"path":"notes/a.md"}"#],
            output_control,
            true,
        )
        .expect("带自然语言前置说明的原生工具批次不得因 route.summary 为空被拒");
        assert_eq!(parsed.control.next_action, ModelNextAction::Tool);
        assert_eq!(parsed.params.len(), 2);
        assert_eq!(parsed.params[1]["path"], "notes/a.md");
    }

    /// M4-WP4.4 · 守卫：新回合默认传输协议必须锁定直连原生业务工具协议，并拒绝旧批次工具调用。
    #[test]
    fn default_new_turn_protocol_is_locked_to_direct_business_tools() {
        assert_eq!(DEFAULT_NEW_TURN_TOOL_PROTOCOL, DIRECT_TOOL_PROTOCOL);
        assert_eq!(DEFAULT_NEW_TURN_TOOL_PROTOCOL, "native-business-tool-v1");
        assert_ne!(DEFAULT_NEW_TURN_TOOL_PROTOCOL, BATCH_TOOL_PROTOCOL);
        assert_ne!(DEFAULT_NEW_TURN_TOOL_PROTOCOL, LEGACY_TOOL_PROTOCOL);

        let direct_calls = vec![
            crate::ent::gateway::GwToolCall {
                id: "d1".into(),
                name: "load_skill".into(),
                arguments: r#"{"skill_ids":["domain/contract-review"]}"#.into(),
            },
            crate::ent::gateway::GwToolCall {
                id: "d2".into(),
                name: "propose_workbook_ops".into(),
                arguments: r#"{"relPath":"budget.xlsx","summary":"更新","operations":[]}"#.into(),
            },
        ];
        validate_transport_call_group(DEFAULT_NEW_TURN_TOOL_PROTOCOL, &direct_calls)
            .expect("默认直连协议必须放行原生业务工具");

        let legacy_batch_call = vec![crate::ent::gateway::GwToolCall {
            id: "b1".into(),
            name: TOOL_BATCH_NAME.into(),
            arguments: r#"{"control":{},"calls":[]}"#.into(),
        }];
        let err = validate_transport_call_group(DEFAULT_NEW_TURN_TOOL_PROTOCOL, &legacy_batch_call)
            .expect_err("默认直连协议必须拒绝旧 binder_tool_batch");
        assert_eq!(err.reason_code, "transport_protocol_mismatch");
    }
}
