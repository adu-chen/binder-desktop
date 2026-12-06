//! UDE-AGENT-BRIDGE · DOCX 2.0 通用文档引擎（UDE）极简 3 原语工具执行器
//!
//! 承接 `docx_ude_architecture_blueprint.md` 与 `agent_docx_interaction_audit.md`：
//! - `docx_op_catalog`（S0 本地确定性）：按域按需查询 UDE 算子目录与参数示例，保护 L1 KV-Cache；
//! - `docx_inspect`（S0 只读）：经 `SYS-DOC-BRIDGE`（`UiBridgeOp::UdeInspect`）直调前端 `edUdeBridge`，
//!   获取零漂移实时 DOCX 2.0 全景大纲、主样式差量块、AST 标题子树/跨非内容域检索、语义表列查询与 15 规则 Linter；
//! - `docx_edit`（S2 暂存试算）：经 `SYS-DOC-BRIDGE`（`UiBridgeOp::UdeStage`）在前端 UDE 上以 `stage`/`dry_run`
//!   模式原子试算复合操作批次（字符级/块/表/对象/D1–D8 非内容域任意混排），零写盘，返回受影响范围与编辑后 Linter 报告。

use super::edit_support::{gen_id, now_millis};
use crate::de::generate::{build_payload, generate_diff, ChangeProposal};
use crate::de::store::persist_proposal_batch;
use crate::ipc::ui_bridge::{
    request_frontend, UiBridgeOp, UiBridgeRequestV1, DEFAULT_UI_BRIDGE_TIMEOUT_MS,
};
use crate::ipc::IpcError;
use crate::types::{DocRef, LocateResult, ProposalBatch};
use crate::{active_ws, lock_db, AppState};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;
use std::sync::{OnceLock, RwLock};
use tauri::Manager;

pub const UDE_OP_CATALOG_VERSION: &str = "ude-catalog-v2";
const EMBEDDED_UDE_OP_CATALOG_JSON: &str = include_str!("../../../src/docxUde/ude_op_catalog.json");

static LIVE_UDE_CATALOG: OnceLock<RwLock<Option<Value>>> = OnceLock::new();

fn live_catalog_slot() -> &'static RwLock<Option<Value>> {
    LIVE_UDE_CATALOG.get_or_init(|| RwLock::new(None))
}

/// 接收前端 `catalogRegistry` 挂载或动态插件注册后推送的实时能力目录快照。
pub fn sync_live_ude_catalog(catalog: Value) -> Result<(usize, String), IpcError> {
    let version = catalog
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or(UDE_OP_CATALOG_VERSION)
        .to_string();
    let domain_count = catalog
        .get("domains")
        .and_then(Value::as_object)
        .map(|m| m.len())
        .ok_or_else(|| IpcError::new("AG_UDE_CATALOG_INVALID", "catalog.domains 必须是对象", false, false))?;
    if let Ok(mut guard) = live_catalog_slot().write() {
        *guard = Some(catalog);
    }
    Ok((domain_count, version))
}
const ALLOWED_INSPECT_MODES: &[&str] = &[
    "overview",
    "blocks",
    "query_blocks",
    "query_spans",
    "query_table_cells",
    "lint",
];

/// OpenAI function-calling schema for `docx_op_catalog`（S0 本地按需拉取编辑器动态能力目录）。
pub fn docx_op_catalog_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "docx_op_catalog",
            "description": "按需查询编辑器当前声明的 DOCX 引擎能力目录与算子参数规格（支持按 domain 查看域规格，或传 query 关键词检索任意专业对象、图形谱表、公式图表或版式能力）。严禁未经查询假设某类对象不支持。",
            "parameters": {
                "type": "object",
                "properties": {
                    "domain": {
                        "type": "string",
                        "description": "查询指定域的算子规格（如 all/span/block/table/object/protected/section/headerFooter/style/numbering/note/review/chrome/meta 或动态注册的扩展域）；省略且无 query 时默认 all 返回全域摘要索引"
                    },
                    "query": {
                        "type": "string",
                        "description": "可选语义关键词检索（中文或英文，如具体对象名、图形/谱表类型或排版属性），精准返回匹配域与算子示例"
                    }
                }
            }
        }
    })
}

/// OpenAI function-calling schema for `docx_inspect`（S0 实时只读观测与 AST 查询）。
pub fn docx_inspect_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "docx_inspect",
            "description": "实时只读检视 DOCX 2.0 文档（自动兼容当前活跃编辑器与未打开无头会话，零 ID 漂移）：支持 overview（全景大纲+表图+8大非内容域摘要）、blocks（主样式差量块+内联原子哨兵+能力位图）、query_blocks（按标题子树/样式/类型检索）、query_spans（跨正文/页眉页脚/脚注尾注精确字符跨度检索）、query_table_cells（按表头语义列检索）与 lint（15 规则 DOCX 2.0 结构/排版自检）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "目标 .docx 文档相对工作区路径"
                    },
                    "mode": {
                        "type": "string",
                        "enum": ["overview", "blocks", "query_blocks", "query_spans", "query_table_cells", "lint"],
                        "description": "检视模式，默认 overview"
                    },
                    "filter": {
                        "type": "object",
                        "description": "query_blocks / query_spans / query_table_cells 使用的过滤对象"
                    },
                    "options": {
                        "type": "object",
                        "description": "blocks 模式分页与过滤选项（blockIds / startIndex / limit）"
                    }
                },
                "required": ["relPath"]
            }
        }
    })
}

/// OpenAI function-calling schema for `docx_edit`（S2 复合原子事务暂存/预演）。
pub fn docx_edit_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "docx_edit",
            "description": "在 DOCX 2.0 通用文档引擎（UDE）上以单事务原子方式试算/暂存复合编辑批次（支持混排编辑器在 docx_op_catalog 中声明的任意正文、表格、专业对象与非内容域算子，自动兼容前台与无界面后台会话）。内置双层乐观锁、自动格式继承与编辑后 Linter 自检；严禁直接写盘。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "目标 .docx 文档相对工作区路径"
                    },
                    "operations": {
                        "type": "array",
                        "items": { "type": "object" },
                        "description": "按执行顺序排列的 UdeOperation 数组（具体格式可用 docx_op_catalog 查询）"
                    },
                    "expectedRevision": {
                        "type": "integer",
                        "description": "可选乐观锁版本号（来自最近一次 docx_inspect 返回的 docRevision；不确定时可省略）"
                    },
                    "expectedContentHash": {
                        "type": "string",
                        "description": "可选内容哈希乐观锁（来自最近一次 docx_inspect 返回的 contentHash；严禁传入 dryRun 的 postEditContentHash，不确定时可省略）"
                    },
                    "dryRun": {
                        "type": "boolean",
                        "description": "true = 仅模拟并返回差异摘要与 Linter 报告，默认 false（stage 暂存模式）"
                    }
                },
                "required": ["relPath", "operations"]
            }
        }
    })
}

fn current_catalog_manifest() -> Value {
    if let Ok(guard) = live_catalog_slot().read() {
        if let Some(live) = guard.as_ref() {
            return live.clone();
        }
    }
    serde_json::from_str(EMBEDDED_UDE_OP_CATALOG_JSON).unwrap_or_else(|_| {
        json!({
            "version": UDE_OP_CATALOG_VERSION,
            "domains": {}
        })
    })
}

fn domain_matches_query(domain_key: &str, entry: &Value, q_lower: &str) -> bool {
    if domain_key.to_lowercase().contains(q_lower) {
        return true;
    }
    if entry
        .get("summary")
        .and_then(Value::as_str)
        .is_some_and(|s| s.to_lowercase().contains(q_lower))
    {
        return true;
    }
    for array_key in ["keywords", "supportedNodeTypes", "supportedVisualKinds"] {
        if let Some(arr) = entry.get(array_key).and_then(Value::as_array) {
            if arr
                .iter()
                .filter_map(Value::as_str)
                .any(|kw| kw.to_lowercase().contains(q_lower) || q_lower.contains(&kw.to_lowercase()))
            {
                return true;
            }
        }
    }
    if let Some(ops) = entry.get("ops").and_then(Value::as_array) {
        for op_entry in ops {
            let op_name = op_entry.get("op").and_then(Value::as_str).unwrap_or("");
            let note = op_entry.get("note").and_then(Value::as_str).unwrap_or("");
            if op_name.to_lowercase().contains(q_lower) || note.to_lowercase().contains(q_lower) {
                return true;
            }
        }
    }
    false
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-310
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=DocxOpCatalogDomainQuery | out=VersionedUdeOpCatalogJson | does_not=mutate_document_or_call_network
 */
/// 执行 `docx_op_catalog`：毫秒级查询编辑器同源注册的能力目录（支持按 domain 或 query 关键词按需检索）。
pub fn exec_docx_op_catalog(args: &Value) -> Result<String, IpcError> {
    let manifest = current_catalog_manifest();
    let version = manifest
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or(UDE_OP_CATALOG_VERSION);
    let empty_map = serde_json::Map::new();
    let catalog = manifest
        .get("domains")
        .and_then(Value::as_object)
        .unwrap_or(&empty_map);

    let query = args
        .get("query")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let explicit_domain = args
        .get("domain")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let payload = if let Some(q) = query {
        let q_lower = q.to_lowercase();
        let mut matches = serde_json::Map::new();
        for (k, v) in catalog {
            if let Some(dom) = explicit_domain {
                if dom != "all" && dom != k {
                    continue;
                }
            }
            if domain_matches_query(k, v, &q_lower) {
                matches.insert(k.clone(), v.clone());
            }
        }
        let all_summaries: serde_json::Map<String, Value> = catalog
            .iter()
            .map(|(k, v)| (k.clone(), v.get("summary").cloned().unwrap_or(Value::Null)))
            .collect();
        json!({
            "version": version,
            "query": q,
            "matchedCount": matches.len(),
            "matches": matches,
            "allDomainsOverview": if matches.is_empty() { Value::Object(all_summaries) } else { Value::Null },
        })
    } else {
        let domain = explicit_domain.unwrap_or("all");
        if domain == "all" {
            let summaries: serde_json::Map<String, Value> = catalog
                .iter()
                .map(|(k, v)| {
                    let summary = v.get("summary").cloned().unwrap_or(Value::Null);
                    let node_types = v.get("supportedNodeTypes").cloned();
                    let visual_kinds = v.get("supportedVisualKinds").cloned();
                    if node_types.is_some() || visual_kinds.is_some() {
                        let mut obj = serde_json::Map::new();
                        obj.insert("summary".into(), summary);
                        if let Some(nt) = node_types {
                            obj.insert("supportedNodeTypes".into(), nt);
                        }
                        if let Some(vk) = visual_kinds {
                            obj.insert("supportedVisualKinds".into(), vk);
                        }
                        (k.clone(), Value::Object(obj))
                    } else {
                        (k.clone(), summary)
                    }
                })
                .collect();
            json!({
                "version": version,
                "domains": summaries,
                "hint": "传入具体 domain（如 object / block / span / table / section / headerFooter / note / review / chrome）或传 query 关键词可查看完整算子参数与示例"
            })
        } else if let Some(entry) = catalog.get(domain) {
            json!({
                "version": version,
                "domain": domain,
                "catalog": entry
            })
        } else {
            let available: Vec<&str> = catalog.keys().map(String::as_str).collect();
            return Err(IpcError::new(
                "AG_UDE_CATALOG_DOMAIN_UNKNOWN",
                &format!("未知 UDE 算子域 \"{domain}\"，可选域: {}", available.join(", ")),
                false,
                false,
            ));
        }
    };
    serde_json::to_string(&payload).map_err(|e| {
        IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("序列化算子目录失败: {e}"), false, false)
    })
}

pub fn validate_docx_inspect_args(args: &Value) -> Result<(String, String), IpcError> {
    let rel_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "docx_inspect 缺少 relPath 参数", false, false))?;
    let mode = args
        .get("mode")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("overview");
    if !ALLOWED_INSPECT_MODES.contains(&mode) {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            &format!("docx_inspect 不支持的 mode=\"{mode}\"，可选: {}", ALLOWED_INSPECT_MODES.join(", ")),
            false,
            false,
        ));
    }
    Ok((rel_path.to_string(), mode.to_string()))
}

pub fn validate_docx_edit_args(args: &Value) -> Result<(String, usize), IpcError> {
    let rel_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "docx_edit 缺少 relPath 参数", false, false))?;
    let ops = args
        .get("operations")
        .and_then(Value::as_array)
        .filter(|arr| !arr.is_empty())
        .ok_or_else(|| {
            IpcError::new("AG_TOOL_ARG", "docx_edit 必须提供非空 operations 数组", false, false)
        })?;
    Ok((rel_path.to_string(), ops.len()))
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-311
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=AppHandleTurnIdCallIdAndDocxInspectArgs | out=LiveDocx2UdeInspectionJsonViaSysDocBridge | does_not=mutate_document_or_write_disk
 */
/// 执行 `docx_inspect`：经 `SYS-DOC-BRIDGE` 实时读取前端 UDE 观测/查询/Linter 结果。
pub async fn exec_docx_inspect<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    call_id: &str,
    args: &Value,
    cancel: Option<&AtomicBool>,
) -> Result<String, IpcError> {
    let (rel_path, mode) = validate_docx_inspect_args(args)?;
    let bridge_args = json!({
        "relPath": rel_path,
        "mode": mode,
        "filter": args.get("filter").cloned().unwrap_or(Value::Null),
        "options": args.get("options").cloned().unwrap_or(Value::Null),
    });
    let req = UiBridgeRequestV1::new(
        call_id,
        turn_id,
        UiBridgeOp::UdeInspect,
        bridge_args,
        DEFAULT_UI_BRIDGE_TIMEOUT_MS,
    );
    let resp = request_frontend(app, req, cancel).await?;
    if !resp.ok {
        let err = resp.error.unwrap_or_else(|| {
            IpcError::new("AG_UDE_INSPECT_FAILED", "docx_inspect 执行失败", false, false)
        });
        return Err(err);
    }
    serde_json::to_string(&resp.payload.unwrap_or(Value::Null)).map_err(|e| {
        IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("序列化 docx_inspect 结果失败: {e}"), false, false)
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-EFFECT-AG-AG-TOOL-312
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=AppHandleTurnIdCallIdAndDocxEditArgs | out=StagedUdeCommitResultWithLintFeedback | does_not=write_disk_or_bypass_green_review
 */
/// 执行 `docx_edit`：经 `SYS-DOC-BRIDGE` 在前端 UDE 上原子试算/暂存复合操作批次，返回差异摘要与编辑后 Linter 报告。
pub async fn exec_docx_edit<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    call_id: &str,
    args: &Value,
    cancel: Option<&AtomicBool>,
) -> Result<String, IpcError> {
    let (rel_path, _op_count) = validate_docx_edit_args(args)?;
    let dry_run = args.get("dryRun").and_then(Value::as_bool).unwrap_or(false);
    let bridge_args = json!({
        "relPath": rel_path,
        "operations": args.get("operations").cloned().unwrap_or(Value::Array(vec![])),
        "expectedRevision": args.get("expectedRevision").cloned().unwrap_or(Value::Null),
        "expectedContentHash": args.get("expectedContentHash").cloned().unwrap_or(Value::Null),
        "dryRun": dry_run,
    });
    let req = UiBridgeRequestV1::new(
        call_id,
        turn_id,
        UiBridgeOp::UdeStage,
        bridge_args,
        DEFAULT_UI_BRIDGE_TIMEOUT_MS,
    );
    let resp = request_frontend(app, req, cancel).await?;
    if !resp.ok {
        let err_code = resp
            .error
            .as_ref()
            .map(|e| e.code.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("UDE_VALIDATION_FAILED");
        let err_msg = resp
            .error
            .as_ref()
            .map(|e| e.message.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("docx_edit 校验未通过");
        let retriable = resp.error.as_ref().map(|e| e.retriable).unwrap_or(false);
        let detail = resp
            .payload
            .as_ref()
            .and_then(|p| serde_json::to_string(p).ok())
            .map(|s| format!("{err_msg} (diagnostic: {s})"))
            .unwrap_or_else(|| err_msg.to_string());
        return Err(IpcError::new(err_code, &detail, retriable, false));
    }
    let staged = resp.payload.unwrap_or(Value::Null);
    // G-2: 原生 .docx 经前端 ensureHeadlessSession 映射到同目录 *.draft.docx 时，统一以 targetPath 落库与回传
    let effective_rel_path = staged
        .get("targetPath")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&rel_path)
        .to_string();

    // F-01 / G-1 / G-2 / G-6 闭环：非 dryRun 且存在活跃工作区时，将试算通过的复合批次持久化为真正的 PendingDiff（kind="ude_batch"）
    let mut created_diff_id: Option<String> = None;
    let mut created_batch_id: Option<String> = None;
    if !dry_run {
        if let Some(app_state) = app.try_state::<AppState>() {
            if let Ok(ws) = active_ws(&app_state) {
                let diff_id = gen_id("diff");
                let batch_id = gen_id("batch");
                let payload_ref = format!("pl_{diff_id}");
                let created_at = now_millis();
                let affected_block_ids = staged
                    .get("affectedBlockIds")
                    .cloned()
                    .unwrap_or_else(|| json!([]));
                let affected_domains = staged
                    .get("affectedDomains")
                    .cloned()
                    .unwrap_or_else(|| json!([]));
                let primary_block_id = staged
                    .get("locateBlockId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .or_else(|| {
                        affected_block_ids
                            .as_array()
                            .and_then(|a| a.first())
                            .and_then(Value::as_str)
                            .map(str::to_string)
                    });
                let highlights = staged
                    .get("highlights")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let before_text = highlights
                    .iter()
                    .filter_map(|h| h.get("beforeText").and_then(Value::as_str))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                let after_text = highlights
                    .iter()
                    .filter_map(|h| h.get("afterText").and_then(Value::as_str))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                let draft_mode = staged
                    .get("draftMode")
                    .and_then(Value::as_str)
                    .filter(|s| matches!(*s, "current_editor" | "open_session" | "headless_session"))
                    .unwrap_or("current_editor");
                let snapshot_source = staged
                    .get("snapshotSource")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("active_editor");
                let base_session_version = staged.get("baseSessionVersion").cloned().unwrap_or(Value::Null);
                let base_content_hash = staged.get("baseContentHash").cloned().unwrap_or(Value::Null);
                let expected_content_hash = staged
                    .get("prevContentHash")
                    .filter(|v| v.is_string())
                    .cloned()
                    .or_else(|| args.get("expectedContentHash").filter(|v| v.is_string()).cloned())
                    .unwrap_or(Value::Null);
                let effective_ops = staged
                    .get("preparedOperations")
                    .cloned()
                    .or_else(|| args.get("operations").cloned())
                    .unwrap_or_else(|| json!([]));
                let ude_batch_payload = json!({
                    "operations": effective_ops,
                    "expectedRevision": staged.get("prevRevision").cloned().unwrap_or(Value::Null),
                    "expectedContentHash": expected_content_hash,
                    "affectedBlockIds": affected_block_ids,
                    "affectedDomains": affected_domains,
                });
                let persisted_ops = json!({
                    "kind": "ude_batch",
                    "payloadVersion": 1,
                    "payload": ude_batch_payload,
                    "_projection": {
                        "patchKind": "ude_batch",
                        "blockId": primary_block_id,
                        "beforeText": before_text,
                        "afterText": after_text,
                        "locationLabel": format!("UDE 复合修改（{} 项操作）", highlights.len().max(1)),
                        "draftMode": draft_mode,
                        "snapshotSource": snapshot_source,
                        "baseSessionVersion": base_session_version,
                        "baseContentHash": base_content_hash,
                    }
                });
                let proposal = ChangeProposal {
                    origin_task: "ag_turn".to_string(),
                    target: DocRef {
                        workspace_id: ws.workspace_id.clone(),
                        doc_type: "docx".to_string(),
                        rel_path: effective_rel_path.clone(),
                    },
                    after_content: after_text.into_bytes(),
                    before_snapshot: Some(before_text),
                    style_ops: Some(persisted_ops.to_string()),
                };
                let mut pending = generate_diff(
                    &proposal,
                    &diff_id,
                    "AG",
                    &payload_ref,
                    created_at,
                    LocateResult::Located,
                )
                .map_err(|e| {
                    IpcError::new(
                        "DE_PERSIST_FAILED",
                        &format!("生成 UDE PendingDiff 失败: {}", e.message),
                        false,
                        false,
                    )
                })?;
                pending.proposal_batch_id = batch_id.clone();
                pending.group_index = 1;
                pending.group_count = 1;
                let batch = ProposalBatch {
                    proposal_batch_id: batch_id.clone(),
                    workspace_id: ws.workspace_id,
                    turn_id: Some(turn_id.to_string()),
                    tool_call_id: Some(call_id.to_string()),
                    grouping_version: 1,
                    created_at,
                };
                let conn = lock_db(&app_state).map_err(|e| {
                    IpcError::new(
                        "DE_PERSIST_FAILED",
                        &format!("锁定工作区数据库失败，未能写入 PendingDiff: {}", e.message),
                        true,
                        false,
                    )
                })?;
                persist_proposal_batch(
                    &conn,
                    &batch,
                    &[(payload_ref, build_payload(&proposal), pending)],
                )
                .map_err(|e| {
                    IpcError::new(
                        "DE_PERSIST_FAILED",
                        &format!("持久化 UDE PendingDiff 失败: {e}"),
                        true,
                        false,
                    )
                })?;
                created_diff_id = Some(diff_id);
                created_batch_id = Some(batch_id);
            }
        }
    }

    let host_diagnostics = extract_docx_host_diagnostics(&effective_rel_path, &staged);
    super::turn_proposal_projection::emit_host_diagnostics_telemetry("docx_edit", &host_diagnostics);
    let diag_hint = super::turn_proposal_projection::host_diagnostics_error_hint(&host_diagnostics);
    let mut receipt = json!({
        "ok": true,
        "diff_id": created_diff_id,
        "proposal_batch_id": created_batch_id,
        "rel_path": effective_rel_path,
        "status": if created_diff_id.is_some() { "pending" } else if dry_run { "dry_run" } else { "staged" },
        "staged": staged,
        "hostDiagnostics": host_diagnostics,
    });
    if let Some(hint) = diag_hint {
        receipt["diagnosticHint"] = json!(hint);
    }
    serde_json::to_string(&receipt)
        .map_err(|e| IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false))
}

/// M2-WP2.3 · 将 DOCX UDE 试算返回的 lint / diagnostics 规范映射为统一 `hostDiagnostics[]`。
pub(crate) fn extract_docx_host_diagnostics(
    rel_path: &str,
    staged: &Value,
) -> Vec<super::turn_proposal_projection::HostDiagnosticV1> {
    use super::turn_proposal_projection::HostDiagnosticV1;
    let mut out = Vec::new();
    let candidate_arrays = [
        staged.pointer("/lint/issues"),
        staged.pointer("/linterReport/issues"),
        staged.get("lintIssues"),
        staged.get("diagnostics"),
        staged.get("lint"),
    ];
    for maybe_arr in candidate_arrays {
        let Some(arr) = maybe_arr.and_then(Value::as_array) else {
            continue;
        };
        for item in arr {
            let sev_raw = item
                .get("severity")
                .or_else(|| item.get("level"))
                .and_then(Value::as_str)
                .unwrap_or("warning")
                .to_ascii_lowercase();
            if sev_raw == "info" {
                continue;
            }
            let severity: &'static str = if sev_raw == "error" || sev_raw == "fatal" {
                "error"
            } else {
                "warning"
            };
            let code = item
                .get("code")
                .or_else(|| item.get("ruleId"))
                .or_else(|| item.get("rule"))
                .and_then(Value::as_str)
                .unwrap_or("DOCX_LINT_ISSUE")
                .to_string();
            let message = item
                .get("message")
                .or_else(|| item.get("summary"))
                .and_then(Value::as_str)
                .unwrap_or("DOCX 结构/排版存在异常")
                .to_string();
            let location = item
                .get("location")
                .or_else(|| item.get("blockId"))
                .or_else(|| item.get("block_id"))
                .and_then(Value::as_str)
                .map(|loc| format!("{rel_path}#{loc}"))
                .or_else(|| Some(rel_path.to_string()));
            let auto_fixable = item
                .get("autoFixable")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            out.push(HostDiagnosticV1 {
                code,
                severity,
                location,
                message,
                auto_fixable,
            });
        }
        if !out.is_empty() {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docx_op_catalog_returns_all_domains_and_specific_domain_specs() {
        let all_raw = exec_docx_op_catalog(&json!({})).expect("all catalog");
        let all_val: Value = serde_json::from_str(&all_raw).unwrap();
        assert_eq!(all_val["version"], UDE_OP_CATALOG_VERSION);
        assert!(all_val["domains"]["span"].is_string());
        assert!(all_val["domains"]["headerFooter"].is_string());
        assert!(all_val["domains"]["section"].is_string());

        let span_raw = exec_docx_op_catalog(&json!({ "domain": "span" })).expect("span catalog");
        let span_val: Value = serde_json::from_str(&span_raw).unwrap();
        let ops = span_val["catalog"]["ops"].as_array().unwrap();
        assert!(ops.iter().any(|o| o["op"] == "span.replace"));
        assert!(ops.iter().any(|o| o["op"] == "span.format"));

        let err = exec_docx_op_catalog(&json!({ "domain": "nonexistent" })).unwrap_err();
        assert_eq!(err.code, "AG_UDE_CATALOG_DOMAIN_UNKNOWN");
    }

    #[test]
    fn docx_op_catalog_query_discovers_music_score_and_function_plot_from_single_source() {
        let abc_raw = exec_docx_op_catalog(&json!({ "query": "五线谱" })).expect("query 五线谱");
        let abc_val: Value = serde_json::from_str(&abc_raw).unwrap();
        assert!(abc_val["matchedCount"].as_u64().unwrap() >= 1);
        assert!(abc_val["matches"]["object"]["supportedVisualKinds"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "abc"));

        let plot_raw = exec_docx_op_catalog(&json!({ "query": "函数图像" })).expect("query 函数图像");
        let plot_val: Value = serde_json::from_str(&plot_raw).unwrap();
        assert!(plot_val["matchedCount"].as_u64().unwrap() >= 1);
        assert!(plot_val["matches"]["object"]["supportedVisualKinds"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "functionPlot"));
    }

    #[test]
    fn docx_inspect_and_edit_validate_args_deterministically() {
        assert_eq!(
            validate_docx_inspect_args(&json!({ "relPath": "a.docx" })).unwrap(),
            ("a.docx".to_string(), "overview".to_string())
        );
        assert!(validate_docx_inspect_args(&json!({ "relPath": "a.docx", "mode": "bad" })).is_err());
        assert!(validate_docx_edit_args(&json!({ "relPath": "a.docx", "operations": [] })).is_err());
        assert_eq!(
            validate_docx_edit_args(&json!({ "relPath": "a.docx", "operations": [{ "op": "span.replace" }] })).unwrap(),
            ("a.docx".to_string(), 1)
        );
    }

    #[test]
    fn ude_bridge_ops_serialize_in_snake_case() {
        assert_eq!(serde_json::to_string(&UiBridgeOp::UdeInspect).unwrap(), "\"ude_inspect\"");
        assert_eq!(serde_json::to_string(&UiBridgeOp::UdeStage).unwrap(), "\"ude_stage\"");
    }

    #[test]
    fn extract_docx_host_diagnostics_maps_ude_lint_issues_to_canonical_schema() {
        let staged = json!({
            "linterReport": {
                "issues": [
                    { "ruleId": "DOCX_HEADING_SKIP", "severity": "error", "blockId": "b_12", "message": "H1 跳级到 H3" },
                    { "ruleId": "DOCX_EMPTY_PARA", "severity": "warning", "message": "连续空段" },
                    { "ruleId": "DOCX_INFO", "severity": "info", "message": "忽略提示" }
                ]
            }
        });
        let diags = extract_docx_host_diagnostics("reports/q1.docx", &staged);
        assert_eq!(diags.len(), 2);
        assert_eq!(diags[0].code, "DOCX_HEADING_SKIP");
        assert_eq!(diags[0].severity, "error");
        assert_eq!(diags[0].location.as_deref(), Some("reports/q1.docx#b_12"));
        assert_eq!(diags[1].severity, "warning");
    }
}
