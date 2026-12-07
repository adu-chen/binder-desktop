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
            "description": "按需查 DOCX UDE 算子规格（支持 domain 单域、domains[] 批量多域或 query 关键词）；单回合勿重复查同一域。",
            "parameters": {
                "type": "object",
                "properties": {
                    "domain": {
                        "type": "string",
                        "description": "单域（all/span/block/table/object/section/headerFooter/style/note/review/chrome）"
                    },
                    "domains": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "批量查多域（如 [\"block\",\"table\",\"headerFooter\",\"object\"]），一次拿齐"
                    },
                    "query": {
                        "type": "string",
                        "description": "中英文关键词检索，精准返回匹配算子与示例"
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
                        "description": "查询过滤对象：query_spans 合法字段仅限 { quote?, regex?, flags?, captureGroup?, blockIds?, includeSideDomains?: [\"headersFooters\"|\"footnotes\"|\"endnotes\"], limit? }（至少提供 quote 或 regex，禁止传 text/query/keyword）；query_blocks 支持 { underHeadingBlockId?, nodeTypes?, styleIds?, textContains?, textRegex?, limit?, offset? }；query_table_cells 支持 { tableId, columnHeaderText?, rowRange?, colRange?, containsText?, hasBackgroundColor? }"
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

fn is_chart_domain_alias(domain: &str) -> bool {
    domain.eq_ignore_ascii_case("chart") || domain.eq_ignore_ascii_case("columnchart")
}

fn is_column_chart_query(q_lower: &str) -> bool {
    const CHART_ALIASES: &[&str] = &[
        "columnchart",
        "chart",
        "柱状图",
        "折线图",
        "饼图",
        "图表",
    ];
    CHART_ALIASES.iter().any(|alias| q_lower.contains(alias))
}

fn query_tokens(q_lower: &str) -> Vec<&str> {
    q_lower
        .split_whitespace()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect()
}

fn domain_matches_single_token(domain_key: &str, entry: &Value, token: &str) -> bool {
    if domain_key.to_lowercase().contains(token) {
        return true;
    }
    if entry
        .get("summary")
        .and_then(Value::as_str)
        .is_some_and(|s| s.to_lowercase().contains(token))
    {
        return true;
    }
    for array_key in ["keywords", "supportedNodeTypes", "supportedVisualKinds"] {
        if let Some(arr) = entry.get(array_key).and_then(Value::as_array) {
            if arr
                .iter()
                .filter_map(Value::as_str)
                .any(|kw| kw.to_lowercase().contains(token) || token.contains(&kw.to_lowercase()))
            {
                return true;
            }
        }
    }
    if let Some(ops) = entry.get("ops").and_then(Value::as_array) {
        for op_entry in ops {
            let op_name = op_entry.get("op").and_then(Value::as_str).unwrap_or("");
            let note = op_entry.get("note").and_then(Value::as_str).unwrap_or("");
            if op_name.to_lowercase().contains(token) || note.to_lowercase().contains(token) {
                return true;
            }
        }
    }
    false
}

fn domain_matches_query(domain_key: &str, entry: &Value, q_lower: &str) -> bool {
    if domain_matches_single_token(domain_key, entry, q_lower) {
        return true;
    }
    let tokens = query_tokens(q_lower);
    tokens.len() > 1
        && tokens
            .iter()
            .any(|tok| domain_matches_single_token(domain_key, entry, tok))
}

/// M5-A3 · 对 `docx_op_catalog` 命中 `query` 的域结果做精准裁剪，
/// 只保留匹配算子与相关示例，避免因查一个关键词把无关的 4 份长 visualExamples 整块灌入上下文。
fn compact_catalog_domain_for_query(domain_key: &str, entry: &Value, q_lower: &str) -> Value {
    let Some(obj) = entry.as_object() else {
        return entry.clone();
    };
    let tokens = query_tokens(q_lower);
    let chart_query = domain_key == "block" && is_column_chart_query(q_lower);
    let domain_direct = domain_key.to_lowercase().contains(q_lower)
        || tokens.iter().any(|tok| domain_key.to_lowercase().contains(tok));
    let mut out = serde_json::Map::new();
    if let Some(summary) = obj.get("summary") {
        out.insert("summary".to_string(), summary.clone());
    }
    if let Some(sel) = obj.get("selectorSchema") {
        out.insert("selectorSchema".to_string(), sel.clone());
    }
    if let Some(pe) = obj.get("patchExample") {
        out.insert("patchExample".to_string(), pe.clone());
    }
    if let Some(ops) = obj.get("ops").and_then(Value::as_array) {
        let matched_ops: Vec<Value> = ops
            .iter()
            .filter(|op_entry| {
                let op_name = op_entry.get("op").and_then(Value::as_str).unwrap_or("");
                let note = op_entry.get("note").and_then(Value::as_str).unwrap_or("");
                let op_lower = op_name.to_lowercase();
                let note_lower = note.to_lowercase();
                (chart_query && op_name == "block.insert")
                    || op_lower.contains(q_lower)
                    || note_lower.contains(q_lower)
                    || tokens
                        .iter()
                        .any(|tok| op_lower.contains(tok) || note_lower.contains(tok))
            })
            .cloned()
            .collect();
        if !matched_ops.is_empty() && !domain_direct {
            out.insert("ops".to_string(), Value::Array(matched_ops));
        } else {
            out.insert("ops".to_string(), Value::Array(ops.clone()));
        }
    }
    for ex_key in ["specExamples", "visualExamples", "specNotes"] {
        if let Some(ex_map) = obj.get(ex_key).and_then(Value::as_object) {
            let filtered: serde_json::Map<String, Value> = ex_map
                .iter()
                .filter(|(k, v)| {
                    let k_lower = k.to_lowercase();
                    let v_lower = v.to_string().to_lowercase();
                    domain_direct
                        || (chart_query && k_lower == "columnchart")
                        || k_lower.contains(q_lower)
                        || v_lower.contains(q_lower)
                        || tokens
                            .iter()
                            .any(|tok| k_lower.contains(tok) || v_lower.contains(tok))
                })
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            if !filtered.is_empty() {
                out.insert(ex_key.to_string(), Value::Object(filtered));
            }
        }
    }
    if let Some(nt) = obj.get("supportedNodeTypes") {
        out.insert("supportedNodeTypes".to_string(), nt.clone());
    }
    if let Some(vk) = obj.get("supportedVisualKinds") {
        out.insert("supportedVisualKinds".to_string(), vk.clone());
    }
    Value::Object(out)
}

/// M5-A3 · 计算 `docx_op_catalog` 参数的规范去重键（供同回合防止重复盲查膨胀上下文）。
/// B-2：同步对 `chart` / `columnchart` 别名做归一，避免与 `block` 域或带 `query` 查询重复计费/漏命中。
pub fn canonical_docx_catalog_query_key(args: &Value) -> String {
    let mut raw_domains: Vec<String> = Vec::new();
    if let Some(arr) = args.get("domains").and_then(Value::as_array) {
        for item in arr {
            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                raw_domains.push(s.to_ascii_lowercase());
            }
        }
    }
    if let Some(d) = args
        .get("domain")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        raw_domains.push(d.to_ascii_lowercase());
    }
    let mut query = args
        .get("query")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_lowercase();

    let has_block = raw_domains.iter().any(|d| d == "block");
    let mut domains: Vec<String> = raw_domains
        .into_iter()
        .map(|d| {
            if is_chart_domain_alias(&d) {
                if !query.is_empty() || has_block {
                    "block".to_string()
                } else {
                    "chart".to_string()
                }
            } else {
                d
            }
        })
        .collect();
    domains.sort();
    domains.dedup();

    // 纯 chart/columnchart 别名查询（无其他域、无显式 query）与 domain="block"+query="columnchart" 等价
    if query.is_empty() && domains.len() == 1 && domains[0] == "chart" {
        domains[0] = "block".to_string();
        query = "columnchart".to_string();
    }

    if domains.is_empty() && query.is_empty() {
        "domain=all".to_string()
    } else {
        format!("domains={}|query={query}", domains.join(","))
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-310
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=DocxOpCatalogDomainQuery | out=VersionedUdeOpCatalogJson | does_not=mutate_document_or_call_network
 */
/// 执行 `docx_op_catalog`：毫秒级查询编辑器同源注册的能力目录（支持 `domain`、`domains[]` 批量域或 `query` 精准检索）。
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
    let batch_domains: Vec<String> = args
        .get("domains")
        .and_then(Value::as_array)
        .map(|arr| {
            let mut list: Vec<String> = arr
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .collect();
            list.sort();
            list.dedup();
            list
        })
        .unwrap_or_default();

    let payload = if let Some(q) = query {
        let q_lower = q.to_lowercase();
        let chart_alias_requested = explicit_domain.is_some_and(is_chart_domain_alias)
            || batch_domains.iter().any(|d| is_chart_domain_alias(d));
        let mut matches = serde_json::Map::new();
        for (k, v) in catalog {
            if !batch_domains.is_empty()
                && !batch_domains
                    .iter()
                    .any(|d| d == "all" || d == k || (k == "block" && is_chart_domain_alias(d)))
            {
                continue;
            }
            if let Some(dom) = explicit_domain {
                if dom != "all" && dom != k && !(k == "block" && is_chart_domain_alias(dom)) {
                    continue;
                }
            }
            let effective_q = if k == "block"
                && chart_alias_requested
                && !is_column_chart_query(&q_lower)
            {
                format!("columnchart {q_lower}")
            } else {
                q_lower.clone()
            };
            if domain_matches_query(k, v, &effective_q) {
                matches.insert(
                    k.clone(),
                    compact_catalog_domain_for_query(k, v, &effective_q),
                );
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
    } else if !batch_domains.is_empty() && !(batch_domains.len() == 1 && batch_domains[0] == "all") {
        let mut resolved = serde_json::Map::new();
        let mut unknown = Vec::new();
        for dom in &batch_domains {
            if dom == "all" {
                continue;
            }
            if let Some(entry) = catalog.get(dom) {
                resolved.insert(dom.clone(), entry.clone());
            } else if is_chart_domain_alias(dom) {
                if let Some(block_entry) = catalog.get("block") {
                    if !resolved.contains_key("block") {
                        resolved.insert(
                            "block".to_string(),
                            compact_catalog_domain_for_query("block", block_entry, "columnchart"),
                        );
                    }
                } else {
                    unknown.push(dom.clone());
                }
            } else {
                unknown.push(dom.clone());
            }
        }
        if resolved.is_empty() {
            let available: Vec<&str> = catalog.keys().map(String::as_str).collect();
            return Err(IpcError::new(
                "AG_UDE_CATALOG_DOMAIN_UNKNOWN",
                &format!("未知 UDE 算子域 {:?}，可选域: {}", unknown, available.join(", ")),
                false,
                false,
            ));
        }
        json!({
            "version": version,
            "domains": resolved,
            "unknownDomains": unknown,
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
        } else if is_chart_domain_alias(domain) {
            if let Some(block_entry) = catalog.get("block") {
                json!({
                    "version": version,
                    "domain": "block",
                    "requestedAlias": domain,
                    "catalog": compact_catalog_domain_for_query("block", block_entry, "columnchart")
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
            .map(sanitize_staged_for_model_receipt)
            .and_then(|p| serde_json::to_string(&p).ok())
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
                let op_count = effective_ops
                    .as_array()
                    .map(|a| a.len())
                    .unwrap_or(0)
                    .max(highlights.len())
                    .max(1);
                let (semantic_location_label, semantic_style_summary) =
                    build_ude_semantic_labels(&effective_ops, &affected_domains, op_count);
                let normalized_after_text = if after_text.is_empty() || after_text == before_text {
                    semantic_style_summary
                        .clone()
                        .unwrap_or_else(|| after_text.clone())
                } else {
                    after_text.clone()
                };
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
                        "afterText": normalized_after_text,
                        "locationLabel": semantic_location_label,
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
                    after_content: normalized_after_text.into_bytes(),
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

    let host_diagnostics =
        extract_docx_host_diagnostics_with_ops(&effective_rel_path, args.get("operations"), &staged);
    super::turn_proposal_projection::emit_host_diagnostics_telemetry("docx_edit", &host_diagnostics);
    let diag_hint = super::turn_proposal_projection::host_diagnostics_error_hint(&host_diagnostics)
        .or_else(|| {
            let unverified_count = host_diagnostics
                .iter()
                .filter(|d| matches!(d.code.as_str(), "DOCX_FIELD_REJECTED" | "DOCX_EDIT_UNVERIFIED_FIELD"))
                .count();
            (unverified_count > 0).then(|| {
                format!(
                    "检测到 {unverified_count} 处字段未生效/被拒警告（见 hostDiagnostics[]），严禁直接宣称已修复，请先核查或修正后再汇报。"
                )
            })
        });
    let receipt = build_docx_edit_model_receipt(
        created_diff_id.as_deref(),
        created_batch_id.as_deref(),
        &effective_rel_path,
        dry_run,
        &staged,
        &host_diagnostics,
        diag_hint.as_deref(),
    );
    serde_json::to_string(&receipt)
        .map_err(|e| IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false))
}

fn redact_image_data_uris_in_value(value: &mut Value) {
    match value {
        Value::String(s) => {
            let lower = s.to_ascii_lowercase();
            if let Some(pos) = lower.find("data:image/") {
                if lower[pos..].contains(";base64,") {
                    let kb = s.len().div_ceil(1024).max(1);
                    *s = format!("[image_data_uri_omitted: {kb}KB]");
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                redact_image_data_uris_in_value(item);
            }
        }
        Value::Object(map) => {
            for v in map.values_mut() {
                redact_image_data_uris_in_value(v);
            }
        }
        _ => {}
    }
}

/// 构造回传给模型的轻量 `staged` 视图：
/// - 移除供 Rust/SQLite PendingDiff 落盘专用的 `preparedOperations`（含 Mermaid/视觉对象预渲染 Base64 PNG）；
/// - 递归剥离任意残留的 `data:image/...;base64,...` 字节流为轻量占位，避免撑爆上下文窗口。
/// 注意：严禁在 SQLite `PendingDiff` 落盘前调用本函数，落盘路径必须使用完整的原始 `staged`。
pub(crate) fn sanitize_staged_for_model_receipt(staged: &Value) -> Value {
    let mut slim = staged.clone();
    if let Some(obj) = slim.as_object_mut() {
        obj.remove("preparedOperations");
        obj.remove("prepared_operations");
    }
    redact_image_data_uris_in_value(&mut slim);
    slim
}

fn build_docx_edit_model_receipt(
    created_diff_id: Option<&str>,
    created_batch_id: Option<&str>,
    effective_rel_path: &str,
    dry_run: bool,
    staged: &Value,
    host_diagnostics: &[super::turn_proposal_projection::HostDiagnosticV1],
    diag_hint: Option<&str>,
) -> Value {
    let model_staged = sanitize_staged_for_model_receipt(staged);
    let mut receipt = json!({
        "ok": true,
        "diff_id": created_diff_id,
        "proposal_batch_id": created_batch_id,
        "rel_path": effective_rel_path,
        "status": if created_diff_id.is_some() {
            "pending"
        } else if dry_run {
            "dry_run"
        } else {
            "staged"
        },
        "staged": model_staged,
        "hostDiagnostics": host_diagnostics,
    });
    if let Some(hint) = diag_hint {
        receipt["diagnosticHint"] = json!(hint);
    }
    receipt
}

/// DIFF-P1-14（契约三 §2）：根据 `ude_batch` 操作清单与受影响非内容域生成语义化 `locationLabel`
/// 与纯样式/版式修改摘要，避免纯样式与页眉页脚变更在 `DiffCard` / `DiffAwareness` 中出现 `before === after`。
pub(crate) fn build_ude_semantic_labels(
    effective_ops: &Value,
    affected_domains: &Value,
    op_count: usize,
) -> (String, Option<String>) {
    let mut has_text = false;
    let mut format_count = 0usize;
    let mut header_footer_count = 0usize;
    let mut layout_count = 0usize;
    let mut style_sheet_count = 0usize;
    let mut table_count = 0usize;
    let mut review_count = 0usize;
    let mut other_count = 0usize;

    if let Some(ops) = effective_ops.as_array() {
        for op_val in ops {
            let op = op_val.get("op").and_then(Value::as_str).unwrap_or("");
            match op {
                "span.replace" | "span.insert" | "span.delete" | "span.split_block"
                | "block.replace" | "block.insert" | "block.delete" | "block.merge" => {
                    has_text = true;
                }
                "span.format" | "span.annotate" | "block.format" | "block.convert"
                | "block.move" => {
                    format_count += 1;
                }
                "headerFooter.set" | "headerFooter.mutate" => {
                    header_footer_count += 1;
                }
                "section.update" | "section.insert" | "section.delete" | "watermark.set"
                | "watermark.clear" | "toc.refresh" => {
                    layout_count += 1;
                }
                "style.upsert" | "style.delete" | "theme.update" | "numbering.upsert"
                | "numbering.delete" => {
                    style_sheet_count += 1;
                }
                s if s.starts_with("table.") => {
                    table_count += 1;
                }
                s if s.starts_with("note.")
                    || s.starts_with("bookmark.")
                    || s.starts_with("comment.")
                    || s == "revision.decide" =>
                {
                    review_count += 1;
                }
                _ => {
                    other_count += 1;
                }
            }
        }
    }

    let mut parts: Vec<String> = Vec::new();
    let mut short_tags: Vec<&str> = Vec::new();
    if format_count > 0 {
        parts.push(format!("样式排版 ×{format_count}"));
        short_tags.push("样式");
    }
    if header_footer_count > 0 {
        parts.push(format!("页眉页脚 ×{header_footer_count}"));
        short_tags.push("页眉页脚");
    }
    if layout_count > 0 {
        parts.push(format!("页面版式 ×{layout_count}"));
        short_tags.push("页面版式");
    }
    if style_sheet_count > 0 {
        parts.push(format!("样式主题 ×{style_sheet_count}"));
        short_tags.push("样式主题");
    }
    if table_count > 0 {
        parts.push(format!("表格 ×{table_count}"));
        short_tags.push("表格");
    }
    if review_count > 0 {
        parts.push(format!("批注修订 ×{review_count}"));
        short_tags.push("批注修订");
    }
    if parts.is_empty() {
        if let Some(domains) = affected_domains.as_array() {
            for d in domains {
                if let Some(name) = d.as_str() {
                    if name != "body" && !name.is_empty() {
                        parts.push(name.to_string());
                    }
                }
            }
        }
    }
    if other_count > 0 && parts.is_empty() {
        parts.push(format!("结构操作 ×{other_count}"));
    }

    let location_label = if !has_text && !short_tags.is_empty() {
        let joined = short_tags.iter().take(2).copied().collect::<Vec<_>>().join("与");
        format!("{joined}修改（{op_count} 项操作）")
    } else if has_text && !short_tags.is_empty() {
        format!("正文与{}修改（{op_count} 项操作）", short_tags[0])
    } else {
        format!("UDE 复合修改（{op_count} 项操作）")
    };

    let style_summary = if !parts.is_empty() {
        let prefix = if has_text { "复合修改" } else { "样式与版式修改" };
        Some(format!("{prefix}（{op_count} 项）：{}", parts.join(" · ")))
    } else {
        None
    };
    (location_label, style_summary)
}

/// M2-WP2.3 / M5-A2（契约一 #2）· 合并透传前端 `hostDiagnostics` / `lint` / `warnings` / `rejectedFields`，
/// 并交叉校验 `object.update` 文本字段与 `highlights[].afterText`，严禁静默吞掉未生效修改。
#[cfg(test)]
pub(crate) fn extract_docx_host_diagnostics(
    rel_path: &str,
    staged: &Value,
) -> Vec<super::turn_proposal_projection::HostDiagnosticV1> {
    extract_docx_host_diagnostics_with_ops(rel_path, None, staged)
}

pub(crate) fn extract_docx_host_diagnostics_with_ops(
    rel_path: &str,
    operations: Option<&Value>,
    staged: &Value,
) -> Vec<super::turn_proposal_projection::HostDiagnosticV1> {
    use super::turn_proposal_projection::HostDiagnosticV1;
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::<(String, String, String)>::new();
    let mut push_dedup = |diag: HostDiagnosticV1| {
        let key = (
            diag.code.clone(),
            diag.location.clone().unwrap_or_default(),
            diag.message.clone(),
        );
        if seen.insert(key) {
            out.push(diag);
        }
    };
    let candidate_arrays = [
        staged.get("hostDiagnostics"),
        staged.pointer("/lint/issues"),
        staged.pointer("/linterReport/issues"),
        staged.get("lintIssues"),
        staged.get("diagnostics"),
        staged.get("warnings"),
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
                .or_else(|| item.get("targetId"))
                .or_else(|| item.get("blockId"))
                .or_else(|| item.get("block_id"))
                .and_then(Value::as_str)
                .map(|loc| {
                    if loc.starts_with(rel_path) {
                        loc.to_string()
                    } else {
                        format!("{rel_path}#{loc}")
                    }
                })
                .or_else(|| Some(rel_path.to_string()));
            let auto_fixable = item
                .get("autoFixable")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            push_dedup(HostDiagnosticV1 {
                code,
                severity,
                location,
                message,
                auto_fixable,
            });
        }
    }
    // 契约一 #2：若 DOC/ED 侧显式返回 rejectedFields / unappliedFields，升级为结构化诊断。
    for key in ["rejectedFields", "unappliedFields"] {
        if let Some(arr) = staged.get(key).and_then(Value::as_array) {
            if !arr.is_empty() {
                let fields: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(ToOwned::to_owned).or_else(|| Some(v.to_string())))
                    .collect();
                push_dedup(HostDiagnosticV1 {
                    code: "DOCX_FIELD_REJECTED".to_string(),
                    severity: "warning",
                    location: Some(rel_path.to_string()),
                    message: format!("以下字段未被引擎应用（{key}）: {}", fields.join(", ")),
                    auto_fixable: true,
                });
            }
        }
    }
    // 契约一 #2 / M5-A2：交叉校验 object.update 写入的文案字段是否真实反映在 staged.highlights[].afterText。
    if let (Some(ops), Some(highlights)) = (
        operations.and_then(Value::as_array),
        staged.get("highlights").and_then(Value::as_array),
    ) {
        for op in ops {
            if op.get("op").and_then(Value::as_str) != Some("object.update") {
                continue;
            }
            let target_id = op.get("targetId").and_then(Value::as_str).unwrap_or("");
            let Some(attrs) = op.get("attrs").and_then(Value::as_object) else {
                continue;
            };
            let mut missing_fields = Vec::new();
            let matching_after = highlights.iter().find_map(|h| {
                let h_op = h.get("op").and_then(Value::as_str).unwrap_or("");
                let h_id = h.get("blockId").and_then(Value::as_str).unwrap_or("");
                if h_op == "object.update" && (target_id.is_empty() || h_id == target_id) {
                    h.get("afterText").and_then(Value::as_str)
                } else {
                    None
                }
            });
            if let Some(after_text) = matching_after {
                for field_name in ["title", "subtitle", "author", "date"] {
                    if let Some(expected_val) = attrs
                        .get(field_name)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        if !after_text.contains(expected_val) {
                            missing_fields.push(field_name);
                        }
                    }
                }
            }
            if !missing_fields.is_empty() {
                push_dedup(HostDiagnosticV1 {
                    code: "DOCX_EDIT_UNVERIFIED_FIELD".to_string(),
                    severity: "warning",
                    location: Some(if target_id.is_empty() {
                        rel_path.to_string()
                    } else {
                        format!("{rel_path}#{target_id}")
                    }),
                    message: format!(
                        "object.update 传入文案字段 [{}] 未体现在回执 afterText 中，可能未真实写入；严禁宣称已补全，请用 docx_inspect 核实",
                        missing_fields.join(", ")
                    ),
                    auto_fixable: true,
                });
            }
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
        let inspect_schema = docx_inspect_definition_json();
        let filter_desc = inspect_schema["function"]["parameters"]["properties"]["filter"]["description"]
            .as_str()
            .unwrap();
        assert!(filter_desc.contains("quote") && filter_desc.contains("regex") && filter_desc.contains("includeSideDomains"));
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

    #[test]
    fn docx_op_catalog_supports_batch_domains_and_trims_unrelated_visual_examples() {
        let batch_raw =
            exec_docx_op_catalog(&json!({ "domains": ["table", "headerFooter"] })).expect("batch");
        let batch_val: Value = serde_json::from_str(&batch_raw).unwrap();
        assert!(batch_val["domains"]["table"]["ops"].is_array());
        assert!(batch_val["domains"]["headerFooter"]["ops"].is_array());
        assert_eq!(batch_val["unknownDomains"].as_array().unwrap().len(), 0);

        let cover_raw = exec_docx_op_catalog(&json!({ "query": "封面" })).expect("cover query");
        let cover_val: Value = serde_json::from_str(&cover_raw).unwrap();
        assert!(cover_val["matchedCount"].as_u64().unwrap() >= 1);
        let obj_match = &cover_val["matches"]["object"];
        assert!(obj_match["visualExamples"].is_null(), "封面查询不应灌入无关的 geoMap/abc/mermaid 示例");
        let ops = obj_match["ops"].as_array().unwrap();
        assert!(ops.iter().any(|o| o["op"] == "object.update"));
        assert!(!ops.iter().any(|o| o["op"] == "object.insert_visual"));
    }

    #[test]
    fn extract_docx_host_diagnostics_merges_rejected_fields_and_flags_unverified_cover_title() {
        let ops = json!([
            {
                "op": "object.update",
                "targetId": "b_cov_1",
                "attrs": { "accentColor": "#0F4761", "title": "Q3 业务复盘汇报" }
            }
        ]);
        let staged = json!({
            "hostDiagnostics": [
                { "code": "COVER_MISSING_TITLE", "severity": "warning", "location": "b_cov_1", "message": "封面缺少标题行" }
            ],
            "rejectedFields": ["unknownAttr"],
            "highlights": [
                {
                    "blockId": "b_cov_1",
                    "op": "object.update",
                    "beforeText": "",
                    "afterText": " (accent=#0F4761)"
                }
            ]
        });
        let diags = extract_docx_host_diagnostics_with_ops("Q3.docx", Some(&ops), &staged);
        let codes: Vec<&str> = diags.iter().map(|d| d.code.as_str()).collect();
        assert!(codes.contains(&"COVER_MISSING_TITLE"));
        assert!(codes.contains(&"DOCX_FIELD_REJECTED"));
        assert!(codes.contains(&"DOCX_EDIT_UNVERIFIED_FIELD"));
    }

    // covers: BR-DE-DATA-002
    #[test]
    fn build_ude_semantic_labels_describes_pure_style_and_header_footer_batches() {
        let ops = json!([
            { "op": "block.format", "blockId": "b1", "patch": { "alignment": "center" } },
            { "op": "span.format", "blockId": "b1", "marks": { "bold": true } },
            { "op": "headerFooter.set", "kind": "header", "sectionIndex": 0, "slot": "default", "paragraphs": ["Q3 汇报"] },
            { "op": "section.update", "sectionIndex": 0, "patch": { "orientation": "portrait" } }
        ]);
        let domains = json!(["body", "headersFooters", "sections"]);
        let (label, summary) = build_ude_semantic_labels(&ops, &domains, 4);
        assert!(label.contains("样式与页眉页脚修改"));
        assert!(label.contains("4 项操作"));
        let sum = summary.expect("pure style batch must produce semantic summary");
        assert!(sum.contains("样式排版 ×2"));
        assert!(sum.contains("页眉页脚 ×1"));
        assert!(sum.contains("页面版式 ×1"));
    }

    // covers: BR-AG-DATA-018
    #[test]
    fn docx_op_catalog_column_chart_query_and_block_domain_return_series_color_spec_directly() {
        // 1. query="columnChart" 直接命中 columnChart specExample + specNotes
        let by_name: Value =
            serde_json::from_str(&exec_docx_op_catalog(&json!({ "query": "columnChart" })).unwrap())
                .unwrap();
        let ex1 = &by_name["matches"]["block"]["specExamples"]["columnChart"];
        assert_eq!(ex1["nodeType"], "columnChart");
        let s0 = &ex1["series"][0];
        assert!(s0["name"].is_string());
        assert!(s0["values"].is_array());
        assert!(s0["color"].is_string());
        let note1 = by_name["matches"]["block"]["specNotes"]["columnChart"]
            .as_str()
            .expect("columnChart specNote must explain series[] color placement");
        assert!(note1.contains("series[]"));
        assert!(note1.contains("顶层"));

        // 2. 中文 query="柱状图" 也必须保留 specExamples.columnChart 与 block.insert
        let by_zh: Value =
            serde_json::from_str(&exec_docx_op_catalog(&json!({ "query": "柱状图" })).unwrap())
                .unwrap();
        assert_eq!(
            by_zh["matches"]["block"]["specExamples"]["columnChart"]["nodeType"],
            "columnChart"
        );
        assert!(by_zh["matches"]["block"]["ops"]
            .as_array()
            .unwrap()
            .iter()
            .any(|o| o["op"] == "block.insert"));

        // 3. domains=["block"] 与别名 domains=["chart"] 均可直接命中 series.color 规范
        let by_block: Value = serde_json::from_str(
            &exec_docx_op_catalog(&json!({ "domains": ["block"] })).unwrap(),
        )
        .unwrap();
        assert!(by_block["domains"]["block"]["specExamples"]["columnChart"]["series"][0]["color"]
            .is_string());
        assert!(by_block["domains"]["block"]["specNotes"]["columnChart"].is_string());

        let by_alias: Value = serde_json::from_str(
            &exec_docx_op_catalog(&json!({ "domains": ["chart"] })).unwrap(),
        )
        .unwrap();
        assert_eq!(
            by_alias["domains"]["block"]["specExamples"]["columnChart"]["nodeType"],
            "columnChart"
        );
        assert!(by_alias["domains"]["block"]["specExamples"].get("coverPage").is_none());
        assert!(by_alias["unknownDomains"].as_array().unwrap().is_empty());

        // 4. B-2：domains=["block", "chart"] 不得用 chart 裁剪版静默覆写完整 block 域
        let combined: Value = serde_json::from_str(
            &exec_docx_op_catalog(&json!({ "domains": ["block", "chart"] })).unwrap(),
        )
        .unwrap();
        let combined_specs = &combined["domains"]["block"]["specExamples"];
        assert!(combined_specs.get("coverPage").is_some(), "完整 block 域必须保留 coverPage");
        assert!(combined_specs.get("callout").is_some(), "完整 block 域必须保留 callout");
        assert!(combined_specs.get("table").is_some(), "完整 block 域必须保留 table");
        assert!(combined_specs.get("columnChart").is_some(), "完整 block 域必须保留 columnChart");
        assert!(combined["unknownDomains"].as_array().unwrap().is_empty());

        // 5. B-2：domain="chart" + query 正常命中，且别名去重键严格归一不双计预算
        let chart_with_query: Value = serde_json::from_str(
            &exec_docx_op_catalog(&json!({ "domain": "chart", "query": "columnChart" })).unwrap(),
        )
        .unwrap();
        assert_eq!(chart_with_query["matchedCount"], 1);
        assert_eq!(
            chart_with_query["matches"]["block"]["specExamples"]["columnChart"]["nodeType"],
            "columnChart"
        );
        let chart_color_query: Value = serde_json::from_str(
            &exec_docx_op_catalog(&json!({ "domain": "chart", "query": "color" })).unwrap(),
        )
        .unwrap();
        assert_eq!(chart_color_query["matchedCount"], 1);
        assert_eq!(
            chart_color_query["matches"]["block"]["specExamples"]["columnChart"]["nodeType"],
            "columnChart"
        );

        assert_eq!(
            canonical_docx_catalog_query_key(&json!({ "domains": ["block", "chart"] })),
            canonical_docx_catalog_query_key(&json!({ "domains": ["block"] })),
            "包含 block 时的 chart 别名不得导致重复计费"
        );
        assert_eq!(
            canonical_docx_catalog_query_key(&json!({ "domain": "chart" })),
            canonical_docx_catalog_query_key(&json!({ "domains": ["columnChart"] })),
        );
        assert_eq!(
            canonical_docx_catalog_query_key(&json!({ "domain": "chart", "query": "columnChart" })),
            canonical_docx_catalog_query_key(&json!({ "domain": "block", "query": "columnChart" })),
        );
        assert_ne!(
            canonical_docx_catalog_query_key(&json!({ "domains": ["chart"] })),
            canonical_docx_catalog_query_key(&json!({ "domains": ["block"] })),
            "仅查 chart 裁剪版与查完整 block 域不得误判去重"
        );
    }

    // covers: BR-AG-DATA-018
    #[test]
    fn docx_edit_model_receipt_strips_prepared_operations_and_base64_image_data_uris() {
        let huge_png = format!("data:image/png;base64,{}", "A".repeat(72 * 1024));
        let nested_svg = format!("data:image/svg+xml;base64,{}", "B".repeat(65 * 1024));
        let staged = json!({
            "prevRevision": 3,
            "postEditRevision": 4,
            "postEditContentHash": "hash_after_4",
            "targetPath": "reports/arch.docx",
            "affectedBlockIds": ["b_mermaid_1"],
            "affectedDomains": ["body"],
            "highlights": [
                {
                    "blockId": "b_mermaid_1",
                    "op": "object.insert_visual",
                    "beforeText": "",
                    "afterText": "系统架构图",
                    "previewDataUrl": nested_svg
                }
            ],
            "linterReport": { "issues": [] },
            "preparedOperations": [
                {
                    "op": "object.insert_visual",
                    "kind": "mermaid",
                    "spec": {
                        "code": "graph TD; A-->B;",
                        "_renderedSrc": huge_png
                    }
                }
            ]
        });

        let receipt = build_docx_edit_model_receipt(
            Some("diff_123"),
            Some("batch_456"),
            "reports/arch.docx",
            false,
            &staged,
            &[],
            None,
        );
        let serialized = serde_json::to_string(&receipt).expect("serialize slim receipt");

        // 原始 staged 不得被修改，保证 SQLite PendingDiff 落盘路径完整保留 preparedOperations 与 Base64 PNG
        assert!(
            staged["preparedOperations"][0]["spec"]["_renderedSrc"]
                .as_str()
                .unwrap()
                .starts_with("data:image/png;base64,"),
            "原始 staged 必须保持完整供 SQLite 落盘"
        );

        // 模型可见回执必须剥离 preparedOperations 与一切 data:image/ Base64 原文且体积严格受控
        assert!(
            receipt["staged"].get("preparedOperations").is_none(),
            "模型回执不得包含 preparedOperations"
        );
        assert!(
            !serialized.to_ascii_lowercase().contains("data:image/"),
            "模型回执不得包含任何 data:image/ Base64 原文"
        );
        assert!(
            serialized.contains("[image_data_uri_omitted:"),
            "残留图片 data URI 必须替换为轻量占位"
        );
        assert!(
            serialized.len() < 4096,
            "裁剪后模型回执体积必须严格受控（实际 {} 字节）",
            serialized.len()
        );
        assert_eq!(receipt["status"], "pending");
        assert_eq!(receipt["diff_id"], "diff_123");
        assert_eq!(receipt["staged"]["postEditRevision"], 4);
        assert_eq!(receipt["staged"]["highlights"][0]["afterText"], "系统架构图");
    }
}
