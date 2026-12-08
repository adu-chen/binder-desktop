//! HTML-UDE-AGENT-BRIDGE · 独立单文件 HTML 原生代理 3 原语工具执行器（WP-HTML-3）
//!
//! 承接 `A-SYS-I-P-07_独立HTML引擎与代理编辑协议.md` 与 `A-AG-I-P-01_代理接口协议.md` §14：
//! - `html_op_catalog`（S0 本地确定性）：按域或关键词按需查询 `HtmlUdeOp` 算子规格；
//! - `html_inspect`（S0 只读）：经 `SYS-UI-BRIDGE`（`UiBridgeOp::HtmlUdeInspect`）直调前端 `edHtmlUdeBridge`，
//!   获取 Vault 折叠后的大纲、元素查询、单节点源码切片或 `runtime_check` 运行态体检报告；
//! - `html_edit`（S2 暂存试算）：经 `SYS-UI-BRIDGE`（`UiBridgeOp::HtmlUdeStage`）原子试算 `HtmlUdeOp[]`，
//!   持久化标准 `DE` `ProposalBatch` / `PendingDiff`（零写盘、拒绝可字节级回滚），并附带编辑后 `runtimeCheck` 供 `SM-AG-05` 自愈。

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
use tauri::Manager;

/**
 * @GOV
 * codes:    BR-AG-DATA-018-API-AG-AG-TURN-090, BR-AG-STATE-006-API-AG-AG-TURN-090
 * type:     API
 * chain:    AG-TURN, SYS-UI-BRIDGE
 * rules:    BR-AG-DATA-018, BR-AG-STATE-006
 * boundary: in=HtmlAgentPrimitiveArgs(relPath,mode,operations) | out=HtmlOpCatalogOrInspectSnapshotOrStagedDiffProposal | does_not=write_disk_directly_or_bypass_zero_trust_sandbox
 */

const ALLOWED_HTML_INSPECT_MODES: &[&str] = &[
    "overview",
    "outline",
    "query",
    "read_node",
    "runtime_check",
    "runtime_probe",
];

pub fn is_html_target_path(path: &str) -> bool {
    let lower = path.trim().to_ascii_lowercase();
    lower.ends_with(".html") || lower.ends_with(".htm")
}

/// OpenAI function-calling schema for `html_op_catalog`（S0 本地按需查询）。
pub fn html_op_catalog_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "html_op_catalog",
            "description": "按需查询独立单文件 HTML（HTML-UDE）原子算子目录与参数示例（支持 text/structure/style/data/replace 五个域与关键词检索）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "domain": {
                        "type": "string",
                        "enum": ["all", "text", "structure", "style", "data", "replace"],
                        "description": "查询指定域的算子规格；默认 all"
                    },
                    "query": {
                        "type": "string",
                        "description": "可选关键词过滤（如 json、css、style、wrap、move）"
                    }
                }
            }
        }
    })
}

/// OpenAI function-calling schema for `html_inspect`（S0 只读观测）。
pub fn html_inspect_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "html_inspect",
            "description": "实时只读检视工作区独立 .html/.htm 文档（自动兼容已打开画布与未打开无头会话，大体积 Base64 自动 Vault 折叠）：支持 overview（摘要+数据岛+地标）、outline（结构大纲与 sid）、query（按 tag/id/class/text 过滤）、read_node（读取单个 sid 折叠源码）与 runtime_probe（真实运行态体检：脚本错误/断图/横向溢出/块重叠/空态）。runtime_check 为旧别名。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "目标 .html/.htm 文档相对工作区路径"
                    },
                    "mode": {
                        "type": "string",
                        "enum": ["overview", "outline", "query", "read_node", "runtime_check", "runtime_probe"],
                        "description": "检视模式，默认 overview"
                    },
                    "options": {
                        "type": "object",
                        "description": "可选参数：read_node 传 { sid }；query 传 { tag, id, className, textContains, bindTarget, limit }；outline 传 { limit }"
                    }
                },
                "required": ["relPath"]
            }
        }
    })
}

fn html_op_schema(op: &str, props: Value, required: Vec<&str>) -> Value {
    let mut properties = props;
    if let Some(map) = properties.as_object_mut() {
        map.insert("op".to_string(), json!({ "const": op }));
    }
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false
    })
}

/// ED-HTML-1-2：15 算子统一 JSON Schema（含 embed_* 两个桥接宏算子）。
fn html_operation_schema() -> Value {
    json!({
        "oneOf": [
            html_op_schema("str_replace", json!({
                "oldText": { "type": "string", "minLength": 1 },
                "newText": { "type": "string" },
                "sid": { "type": "integer", "minimum": 1 },
                "replaceAll": { "type": "boolean" }
            }), vec!["op", "oldText", "newText"]),
            html_op_schema("replace_element", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "html": { "type": "string" }
            }), vec!["op", "sid", "html"]),
            html_op_schema("set_inner_html", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "html": { "type": "string" }
            }), vec!["op", "sid", "html"]),
            html_op_schema("set_text", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "text": { "type": "string" },
                "allowFlattenChildren": { "type": "boolean" }
            }), vec!["op", "sid", "text"]),
            html_op_schema("set_text_node", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "text": { "type": "string" },
                "textNodeIndex": { "type": "integer", "minimum": 0 },
                "index": { "type": "integer", "minimum": 0 }
            }), vec!["op", "sid", "text"]),
            html_op_schema("wrap_text", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "index": { "type": "integer", "minimum": 0 },
                "start": { "type": "integer", "minimum": 0 },
                "end": { "type": "integer", "minimum": 0 },
                "tag": { "type": "string", "minLength": 1 },
                "attrs": { "type": "object", "additionalProperties": { "type": "string" } }
            }), vec!["op", "sid", "index", "start", "end", "tag"]),
            html_op_schema("insert_html", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "position": { "enum": ["before", "after", "prepend", "append"] },
                "html": { "type": "string" }
            }), vec!["op", "sid", "position", "html"]),
            html_op_schema("embed_image", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "position": { "enum": ["before", "after", "prepend", "append"] },
                "sourceRelPath": { "type": "string", "minLength": 1 },
                "alt": { "type": "string" },
                "width": { "type": ["integer", "string"] },
                "height": { "type": ["integer", "string"] }
            }), vec!["op", "sid", "position", "sourceRelPath"]),
            html_op_schema("embed_html_asset", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "position": { "enum": ["before", "after", "prepend", "append"] },
                "sourceRelPath": { "type": "string", "minLength": 1 }
            }), vec!["op", "sid", "position", "sourceRelPath"]),
            html_op_schema("remove", json!({
                "sid": { "type": "integer", "minimum": 1 }
            }), vec!["op", "sid"]),
            html_op_schema("move", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "position": { "enum": ["before", "after"] },
                "refSid": { "type": "integer", "minimum": 1 }
            }), vec!["op", "sid", "position", "refSid"]),
            html_op_schema("set_attr", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "name": { "type": "string", "minLength": 1 },
                "value": { "type": ["string", "null"] }
            }), vec!["op", "sid", "name", "value"]),
            html_op_schema("set_style", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "styles": { "type": "object", "minProperties": 1, "additionalProperties": { "type": ["string", "null"] } }
            }), vec!["op", "sid", "styles"]),
            html_op_schema("set_css_token", json!({
                "name": { "type": "string", "minLength": 1 },
                "value": { "type": "string" }
            }), vec!["op", "name", "value"]),
            html_op_schema("patch_json_island", json!({
                "islandId": { "type": "string", "minLength": 1 },
                "patch": { "type": "object" }
            }), vec!["op", "islandId", "patch"]),
            html_op_schema("create_scaffold", json!({
                "kind": { "enum": ["report", "cards", "dashboard"] },
                "title": { "type": "string" }
            }), vec!["op", "kind"]),
            html_op_schema("table_op", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "action": { "enum": ["addRow", "delRow", "addCol", "delCol", "setCell"] },
                "row": { "type": "integer", "minimum": 0 },
                "col": { "type": "integer", "minimum": 0 },
                "html": { "type": "string" }
            }), vec!["op", "sid", "action"]),
            html_op_schema("insert_image", json!({
                "sid": { "type": "integer", "minimum": 1 },
                "position": { "enum": ["before", "after", "prepend", "append"] },
                "sourceRelPath": { "type": "string", "minLength": 1 },
                "alt": { "type": "string" },
                "width": { "type": ["integer", "string"] },
                "height": { "type": ["integer", "string"] }
            }), vec!["op", "sid", "position", "sourceRelPath"])
        ]
    })
}

/// OpenAI function-calling schema for `html_edit`（S2 原子暂存与 DiffCard 生成）。
pub fn html_edit_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "html_edit",
            "description": "在独立单文件 .html/.htm 上原子执行 HtmlUdeOp[] 批次（未改区间与脚本逐字节不变，绝不损坏内联 Base64 资产）：dryRun=true 仅试算，dryRun=false 生成待审阅 DiffCard 并返回编辑后 runtimeCheck 自检报告。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "目标 .html/.htm 文档相对工作区路径"
                    },
                    "operations": {
                        "type": "array",
                        "minItems": 1,
                        "items": html_operation_schema(),
                        "description": "HtmlUdeOp 原子操作数组（先经 html_op_catalog 确认格式）"
                    },
                    "expectedRevision": {
                        "type": "integer",
                        "description": "可选乐观锁版本号（来自 html_inspect.docRevision）"
                    },
                    "expectedContentHash": {
                        "type": "string",
                        "description": "可选乐观锁内容哈希（来自 html_inspect.contentHash）"
                    },
                    "dryRun": {
                        "type": "boolean",
                        "description": "为 true 时仅试算校验不生成 DiffCard；默认 false"
                    }
                },
                "required": ["relPath", "operations"]
            }
        }
    })
}

fn static_html_catalog_entries() -> Vec<Value> {
    vec![
        json!({ "op": "set_text", "domain": "text", "params": "{ op, sid, text, allowFlattenChildren? }", "summary": "设置目标 sid 元素纯文本；含子元素时默认拒绝（FLATTEN_REJECTED），需显式 allowFlattenChildren=true（自动转义）" }),
        json!({ "op": "set_text_node", "domain": "text", "params": "{ op, sid, textNodeIndex, text }", "summary": "精准替换目标 sid 第 textNodeIndex 个直接子文本节点，保留兄弟与内联子元素" }),
        json!({ "op": "wrap_text", "domain": "text", "params": "{ op, sid, index, start, end, tag, attrs? }", "summary": "在子文本区间外包裹行内标签" }),
        json!({ "op": "str_replace", "domain": "replace", "params": "{ op, oldText, newText, sid?, replaceAll? }", "summary": "精确源码切片替换" }),
        json!({ "op": "replace_element", "domain": "structure", "params": "{ op, sid, html }", "summary": "替换目标 sid 元素 outerHTML" }),
        json!({ "op": "set_inner_html", "domain": "structure", "params": "{ op, sid, html }", "summary": "替换目标 sid 元素 innerHTML" }),
        json!({ "op": "insert_html", "domain": "structure", "params": "{ op, sid, position, html }", "summary": "在 before/after/prepend/append 插入 HTML" }),
        json!({ "op": "embed_image", "domain": "structure", "params": "{ op, sid, position, sourceRelPath, alt?, width?, height? }", "summary": "把工作区图片资产（如 visual.render_map 返回的 relPath）内联为自包含 data URL 并插入目标位置；只读工作区资产，不访问网络" }),
        json!({ "op": "embed_html_asset", "domain": "structure", "params": "{ op, sid, position, sourceRelPath }", "summary": "把工作区 HTML 片段资产（如 visual.render_map(interactive:true) 返回的 htmlRelPath）内联插入；仅接受 .binder/assets/ 下的 .html 片段" }),
        json!({ "op": "remove", "domain": "structure", "params": "{ op, sid }", "summary": "删除目标 sid 元素" }),
        json!({ "op": "move", "domain": "structure", "params": "{ op, sid, position, refSid }", "summary": "移动目标 sid 至 refSid 之前或之后" }),
        json!({ "op": "set_attr", "domain": "style", "params": "{ op, sid, name, value }", "summary": "设置或删除（null）HTML 属性" }),
        json!({ "op": "set_style", "domain": "style", "params": "{ op, sid, styles }", "summary": "合并或移除内联 style 属性" }),
        json!({ "op": "set_css_token", "domain": "style", "params": "{ op, name, value }", "summary": "更新 <style> 中 CSS 变量 --token" }),
        json!({ "op": "patch_json_island", "domain": "data", "params": "{ op, islandId, patch }", "summary": "浅合并更新 application/json 数据岛" }),
        json!({ "op": "create_scaffold", "domain": "structure", "params": "{ op, kind, title? }", "summary": "整篇重建为标准制片骨架（report/cards/dashboard，零外部 CDN）" }),
        json!({ "op": "table_op", "domain": "structure", "params": "{ op, sid, action, row?, col?, html? }", "summary": "表格增删行列或按 row/col 写入单元格 HTML" }),
        json!({ "op": "insert_image", "domain": "structure", "params": "{ op, sid, position, sourceRelPath, alt?, width?, height? }", "summary": "按工作区相对路径插入图片（保持外链资产，不做 base64 内联）" }),
    ]
}

/// 本地确定性执行 `html_op_catalog`。
pub fn exec_html_op_catalog(args: &Value) -> Result<String, IpcError> {
    let domain = args
        .get("domain")
        .and_then(Value::as_str)
        .unwrap_or("all")
        .trim()
        .to_ascii_lowercase();
    let valid_domains = ["all", "text", "structure", "style", "data", "replace"];
    if !valid_domains.contains(&domain.as_str()) {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            &format!("不支持的 html_op_catalog domain: {domain}"),
            false,
            false,
        ));
    }
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    let entries: Vec<Value> = static_html_catalog_entries()
        .into_iter()
        .filter(|e| {
            let d = e.get("domain").and_then(Value::as_str).unwrap_or("");
            if domain != "all" && d != domain {
                return false;
            }
            if query.is_empty() {
                return true;
            }
            e.to_string().to_ascii_lowercase().contains(&query)
        })
        .collect();

    serde_json::to_string(&json!({
        "version": "html-ude-catalog-v1",
        "domain": domain,
        "total": entries.len(),
        "operations": entries,
    }))
    .map_err(|e| IpcError::new("AG_HTML_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false))
}

pub fn validate_html_inspect_args(args: &Value) -> Result<(String, String), IpcError> {
    let rel_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "html_inspect 缺少 relPath 参数", false, false))?;
    if !is_html_target_path(rel_path) {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            &format!("html_inspect 仅支持 .html/.htm 目标，收到: {rel_path}"),
            false,
            false,
        ));
    }
    let mode = args
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("overview")
        .trim();
    if !ALLOWED_HTML_INSPECT_MODES.contains(&mode) {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            &format!("不支持的 html_inspect mode: {mode}"),
            false,
            false,
        ));
    }
    Ok((rel_path.to_string(), mode.to_string()))
}

fn html_edit_arg_error(index: usize, field: &str, message: &str) -> IpcError {
    IpcError::new(
        "AG_TOOL_ARG",
        &format!("operations[{index}].{field}: {message}"),
        false,
        false,
    )
}

fn html_op_string<'a>(
    op: &'a Value,
    index: usize,
    field: &str,
    allow_empty: bool,
) -> Result<&'a str, IpcError> {
    let value = op
        .get(field)
        .and_then(Value::as_str)
        .ok_or_else(|| html_edit_arg_error(index, field, "必须是字符串"))?;
    if !allow_empty && value.is_empty() {
        return Err(html_edit_arg_error(index, field, "不能为空"));
    }
    Ok(value)
}

fn html_op_u64(op: &Value, index: usize, field: &str, minimum: u64) -> Result<u64, IpcError> {
    let value = op
        .get(field)
        .and_then(Value::as_u64)
        .ok_or_else(|| html_edit_arg_error(index, field, "必须是非负整数"))?;
    if value < minimum {
        return Err(html_edit_arg_error(
            index,
            field,
            &format!("必须 >= {minimum}"),
        ));
    }
    Ok(value)
}

fn html_op_optional_u64(op: &Value, index: usize, field: &str, minimum: u64) -> Result<(), IpcError> {
    if op.get(field).is_some() {
        html_op_u64(op, index, field, minimum)?;
    }
    Ok(())
}

fn html_op_position(op: &Value, index: usize, allowed: &[&str]) -> Result<(), IpcError> {
    let value = html_op_string(op, index, "position", false)?;
    if !allowed.contains(&value) {
        return Err(html_edit_arg_error(
            index,
            "position",
            &format!("必须是 {}", allowed.join("/")),
        ));
    }
    Ok(())
}

/// ED-HTML-1-2：逐算子参数校验，与 `src/htmlUde/ops.ts::validateOperation` 对齐。
fn validate_html_operation(op: &Value, index: usize) -> Result<(), IpcError> {
    let value = op
        .as_object()
        .ok_or_else(|| html_edit_arg_error(index, "operation", "操作必须是对象"))?;
    let op_name = value
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| html_edit_arg_error(index, "op", "缺少 op 字段"))?;
    match op_name {
        "str_replace" => {
            html_op_string(op, index, "oldText", false)?;
            html_op_string(op, index, "newText", true)?;
            html_op_optional_u64(op, index, "sid", 1)?;
            if let Some(flag) = op.get("replaceAll") {
                if !flag.is_boolean() {
                    return Err(html_edit_arg_error(index, "replaceAll", "必须是布尔值"));
                }
            }
        }
        "replace_element" | "set_inner_html" | "insert_html" => {
            html_op_u64(op, index, "sid", 1)?;
            if op_name == "insert_html" {
                html_op_position(op, index, &["before", "after", "prepend", "append"])?;
            }
            html_op_string(op, index, "html", true)?;
        }
        "set_text" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_string(op, index, "text", true)?;
            if let Some(flag) = op.get("allowFlattenChildren") {
                if !flag.is_boolean() {
                    return Err(html_edit_arg_error(
                        index,
                        "allowFlattenChildren",
                        "必须是布尔值",
                    ));
                }
            }
        }
        "set_text_node" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_string(op, index, "text", true)?;
            match (value.get("textNodeIndex"), value.get("index")) {
                (Some(_), Some(_)) => {
                    return Err(html_edit_arg_error(
                        index,
                        "textNodeIndex",
                        "textNodeIndex 与 index 只能传一个",
                    ))
                }
                (None, None) => {
                    return Err(html_edit_arg_error(
                        index,
                        "textNodeIndex",
                        "必须提供 textNodeIndex（或旧字段 index）",
                    ))
                }
                (Some(_), None) => html_op_u64(op, index, "textNodeIndex", 0)?,
                (None, Some(_)) => html_op_u64(op, index, "index", 0)?,
            };
        }
        "wrap_text" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_u64(op, index, "index", 0)?;
            let start = html_op_u64(op, index, "start", 0)?;
            let end = html_op_u64(op, index, "end", 0)?;
            if end <= start {
                return Err(html_edit_arg_error(index, "end", "必须大于 start"));
            }
            let tag = html_op_string(op, index, "tag", false)?;
            if !tag
                .chars()
                .next()
                .map(|c| c.is_ascii_alphabetic())
                .unwrap_or(false)
                || !tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            {
                return Err(html_edit_arg_error(index, "tag", "必须是合法标签名"));
            }
            if let Some(attrs) = op.get("attrs") {
                let attrs = attrs
                    .as_object()
                    .ok_or_else(|| html_edit_arg_error(index, "attrs", "必须是对象"))?;
                for (key, value) in attrs {
                    if key.is_empty() || key.contains(['"', '\'', '<', '>', '=', '/', ' ']) {
                        return Err(html_edit_arg_error(index, "attrs", "属性名非法"));
                    }
                    if !value.is_string() {
                        return Err(html_edit_arg_error(index, "attrs", "属性值必须是字符串"));
                    }
                }
            }
        }
        "create_scaffold" => {
            let kind = html_op_string(op, index, "kind", false)?;
            if !["report", "cards", "dashboard"].contains(&kind) {
                return Err(html_edit_arg_error(
                    index,
                    "kind",
                    "必须是 report/cards/dashboard",
                ));
            }
            if let Some(title) = op.get("title") {
                if !title.is_string() {
                    return Err(html_edit_arg_error(index, "title", "必须是字符串"));
                }
            }
        }
        "table_op" => {
            html_op_u64(op, index, "sid", 1)?;
            let action = html_op_string(op, index, "action", false)?;
            if !["addRow", "delRow", "addCol", "delCol", "setCell"].contains(&action) {
                return Err(html_edit_arg_error(
                    index,
                    "action",
                    "必须是 addRow/delRow/addCol/delCol/setCell",
                ));
            }
            if op.get("row").is_some() {
                html_op_u64(op, index, "row", 0)?;
            }
            if op.get("col").is_some() {
                html_op_u64(op, index, "col", 0)?;
            }
            if action == "setCell" {
                if op.get("row").is_none() || op.get("col").is_none() {
                    return Err(html_edit_arg_error(index, "row", "setCell 需要 row 与 col"));
                }
                html_op_string(op, index, "html", true)?;
            }
        }
        "insert_image" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_position(op, index, &["before", "after", "prepend", "append"])?;
            let source = html_op_string(op, index, "sourceRelPath", false)?;
            if source.starts_with('/') || source.contains("://") {
                return Err(html_edit_arg_error(index, "sourceRelPath", "只接受工作区相对路径"));
            }
            if let Some(alt) = op.get("alt") {
                if !alt.is_string() {
                    return Err(html_edit_arg_error(index, "alt", "必须是字符串"));
                }
            }
        }
        "embed_image" | "embed_html_asset" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_position(op, index, &["before", "after", "prepend", "append"])?;
            html_op_string(op, index, "sourceRelPath", false)?;
        }
        "remove" => {
            html_op_u64(op, index, "sid", 1)?;
        }
        "move" => {
            html_op_u64(op, index, "sid", 1)?;
            html_op_u64(op, index, "refSid", 1)?;
            html_op_position(op, index, &["before", "after"])?;
        }
        "set_attr" => {
            html_op_u64(op, index, "sid", 1)?;
            let name = html_op_string(op, index, "name", false)?;
            if name.contains(['"', '\'', '<', '>', '=', '/', ' ']) {
                return Err(html_edit_arg_error(index, "name", "属性名非法"));
            }
            match value.get("value") {
                Some(Value::Null) | Some(Value::String(_)) => {}
                _ => return Err(html_edit_arg_error(index, "value", "必须是字符串或 null")),
            }
        }
        "set_style" => {
            html_op_u64(op, index, "sid", 1)?;
            let styles = value
                .get("styles")
                .and_then(Value::as_object)
                .filter(|map| !map.is_empty())
                .ok_or_else(|| html_edit_arg_error(index, "styles", "必须是非空对象"))?;
            for (key, value) in styles {
                if key.is_empty() {
                    return Err(html_edit_arg_error(index, "styles", "样式键不能为空"));
                }
                if !(value.is_null() || value.is_string()) {
                    return Err(html_edit_arg_error(index, "styles", "样式值必须是字符串或 null"));
                }
            }
        }
        "set_css_token" => {
            html_op_string(op, index, "name", false)?;
            html_op_string(op, index, "value", true)?;
        }
        "patch_json_island" => {
            html_op_string(op, index, "islandId", false)?;
            if !op.get("patch").map(Value::is_object).unwrap_or(false) {
                return Err(html_edit_arg_error(index, "patch", "必须是对象"));
            }
        }
        other => {
            return Err(html_edit_arg_error(
                index,
                "op",
                &format!("不支持的操作 {other}"),
            ))
        }
    }
    Ok(())
}

pub fn validate_html_edit_args(args: &Value) -> Result<(String, usize), IpcError> {
    let rel_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "html_edit 缺少 relPath 参数", false, false))?;
    if !is_html_target_path(rel_path) {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            &format!("html_edit 仅支持 .html/.htm 目标，收到: {rel_path}"),
            false,
            false,
        ));
    }
    let ops = args
        .get("operations")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .ok_or_else(|| {
            IpcError::new("AG_TOOL_ARG", "html_edit 必须提供非空 operations 数组", false, false)
        })?;
    for (index, op) in ops.iter().enumerate() {
        validate_html_operation(op, index)?;
    }
    Ok((rel_path.to_string(), ops.len()))
}

/// 执行 `html_inspect`：经 `SYS-UI-BRIDGE` 实时观测活跃/无头 `HtmlUdeSession`。
pub async fn exec_html_inspect<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    call_id: &str,
    args: &Value,
    cancel: Option<&AtomicBool>,
) -> Result<String, IpcError> {
    let (rel_path, mode) = validate_html_inspect_args(args)?;
    let bridge_args = json!({
        "relPath": rel_path,
        "mode": mode,
        "options": args.get("options").cloned().unwrap_or_else(|| json!({})),
    });
    let req = UiBridgeRequestV1::new(
        call_id,
        turn_id,
        UiBridgeOp::HtmlUdeInspect,
        bridge_args,
        DEFAULT_UI_BRIDGE_TIMEOUT_MS,
    );
    let resp = request_frontend(app, req, cancel).await?;
    if !resp.ok {
        return Err(resp.error.unwrap_or_else(|| {
            IpcError::new("AG_HTML_INSPECT_FAILED", "html_inspect 执行失败", false, false)
        }));
    }
    serde_json::to_string(&resp.payload.unwrap_or(Value::Null)).map_err(|e| {
        IpcError::new(
            "AG_HTML_UDE_SERIALIZE_FAILED",
            &format!("序列化 html_inspect 结果失败: {e}"),
            false,
            false,
        )
    })
}

/// 执行 `html_edit`：经 `SYS-UI-BRIDGE` 原子试算并持久化标准 `DE` `ProposalBatch` / `PendingDiff`。
pub async fn exec_html_edit<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    turn_id: &str,
    call_id: &str,
    args: &Value,
    cancel: Option<&AtomicBool>,
) -> Result<String, IpcError> {
    let (rel_path, op_count) = validate_html_edit_args(args)?;
    let dry_run = args.get("dryRun").and_then(Value::as_bool).unwrap_or(false);
    let bridge_args = json!({
        "relPath": rel_path,
        "operations": args.get("operations").cloned().unwrap_or_else(|| json!([])),
        "expectedRevision": args.get("expectedRevision").cloned().unwrap_or(Value::Null),
        "expectedContentHash": args.get("expectedContentHash").cloned().unwrap_or(Value::Null),
        "dryRun": dry_run,
    });
    let req = UiBridgeRequestV1::new(
        call_id,
        turn_id,
        UiBridgeOp::HtmlUdeStage,
        bridge_args,
        DEFAULT_UI_BRIDGE_TIMEOUT_MS,
    );
    let resp = request_frontend(app, req, cancel).await?;
    if !resp.ok {
        let diagnostic = resp.payload.unwrap_or(Value::Null);
        let err_msg = resp
            .error
            .as_ref()
            .map(|e| e.message.as_str())
            .unwrap_or("html_edit 试算未通过");
        return serde_json::to_string(&json!({
            "ok": false,
            "error": err_msg,
            "diagnostic": diagnostic,
        }))
        .map_err(|e| IpcError::new("AG_HTML_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false));
    }

    let staged = resp.payload.unwrap_or(Value::Null);
    let before_snippet = staged
        .get("beforeSnippet")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let before_source = staged
        .get("beforeSource")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| before_snippet.clone());
    let next_source = staged
        .get("nextSource")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let after_snippet = staged
        .get("afterSnippet")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let needs_self_heal = staged
        .get("needsSelfHeal")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let draft_mode = staged
        .get("draftMode")
        .and_then(Value::as_str)
        .unwrap_or("current_editor");
    let snapshot_source = staged
        .get("snapshotSource")
        .and_then(Value::as_str)
        .unwrap_or("active_editor");

    let mut created_diff_id: Option<String> = None;
    let mut created_batch_id: Option<String> = None;
    if !dry_run && !next_source.is_empty() {
        let app_state = app.try_state::<AppState>().ok_or_else(|| {
            IpcError::new("DE_PERSIST_FAILED", "AppState 不可用，无法落库 HTML 修改提案", false, false)
        })?;
        let ws = active_ws(&app_state)?;
        let diff_id = gen_id("diff");
        let batch_id = gen_id("batch");
        let payload_ref = format!("pl_{diff_id}");
        let created_at = now_millis();
        // DIFF-P0-01: 展示摘要（beforeSummary/afterSummary，含 2400 字符裁剪与 Vault 折叠）与执行真值
        // （before_snapshot / after_content 完整源码）严格分离，严禁把截断摘要回写至 _projection.afterText。
        let persisted_ops = json!({
            "kind": "replace_document",
            "payloadVersion": 2,
            "_projection": {
                "patchKind": "replace_document",
                "hostKind": "html_canvas",
                "anchor": staged.get("anchor").cloned().unwrap_or(Value::Null),
                "beforeSummary": before_snippet,
                "afterSummary": after_snippet,
                "locationLabel": format!("HTML-UDE 原子修改（{} 项操作）", op_count),
                "draftMode": draft_mode,
                "snapshotSource": snapshot_source,
                "baseSessionVersion": staged.get("baseSessionVersion").cloned().unwrap_or(Value::Null),
                "baseContentHash": staged.get("baseContentHash").cloned().unwrap_or(Value::Null),
            }
        });
        let proposal = ChangeProposal {
            origin_task: "ag_turn".to_string(),
            target: DocRef {
                workspace_id: ws.workspace_id.clone(),
                doc_type: "html".to_string(),
                rel_path: rel_path.clone(),
            },
            after_content: next_source.into_bytes(),
            before_snapshot: Some(before_source),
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
                &format!("生成 HTML PendingDiff 失败: {e:?}"),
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
        let conn = lock_db(&app_state)?;
        persist_proposal_batch(
            &conn,
            &batch,
            &[(payload_ref, build_payload(&proposal), pending)],
        )
        .map_err(|e| {
            IpcError::new(
                "DE_PERSIST_FAILED",
                &format!("持久化 HTML PendingDiff 失败: {e}"),
                true,
                false,
            )
        })?;
        created_diff_id = Some(diff_id);
        created_batch_id = Some(batch_id);
    }

    let host_diagnostics =
        extract_html_host_diagnostics(&rel_path, staged.get("runtimeCheck"), needs_self_heal);
    super::turn_proposal_projection::emit_host_diagnostics_telemetry(
        "html_edit",
        &host_diagnostics,
    );
    let diag_hint = super::turn_proposal_projection::host_diagnostics_error_hint(&host_diagnostics);
    let mut summary = json!({
        "ok": true,
        "diff_id": created_diff_id,
        "proposal_batch_id": created_batch_id,
        "rel_path": rel_path,
        "status": if created_diff_id.is_some() { "pending" } else if dry_run { "dry_run" } else { "staged" },
        "prevRevision": staged.get("prevRevision").cloned().unwrap_or(Value::Null),
        "nextRevision": staged.get("nextRevision").cloned().unwrap_or(Value::Null),
        "nextContentHash": staged.get("nextContentHash").cloned().unwrap_or(Value::Null),
        "appliedPatchesCount": staged.get("appliedPatchesCount").cloned().unwrap_or(Value::Null),
        "runtimeCheck": staged.get("runtimeCheck").cloned().unwrap_or(Value::Null),
        "needsSelfHeal": needs_self_heal,
        "hostDiagnostics": host_diagnostics,
    });
    if let Some(hint) = diag_hint {
        summary["diagnosticHint"] = json!(hint);
    }
    if needs_self_heal {
        summary["smAg05Hint"] = json!("编辑后 runtimeCheck 检出结构异常或探针诊断尚未回传，请按 SM-AG-05 立即调用 html_inspect(mode=\"runtime_probe\") 获取真实运行态体检并修正后重新提交 html_edit。");
    }

    serde_json::to_string(&summary)
        .map_err(|e| IpcError::new("AG_HTML_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false))
}

/// M2-WP2.3 · 将 `html_edit` 返回的 `runtimeCheck` 规范映射为统一 `hostDiagnostics[]`。
pub(crate) fn extract_html_host_diagnostics(
    rel_path: &str,
    runtime_check: Option<&Value>,
    needs_self_heal: bool,
) -> Vec<super::turn_proposal_projection::HostDiagnosticV1> {
    use super::turn_proposal_projection::HostDiagnosticV1;
    let mut out = Vec::new();
    if let Some(rc) = runtime_check.filter(|v| v.is_object()) {
        for (field, code) in [
            ("scriptErrors", "HTML_SCRIPT_ERROR"),
            ("consoleErrors", "HTML_CONSOLE_ERROR"),
            ("errors", "HTML_RUNTIME_ERROR"),
        ] {
            if let Some(arr) = rc.get(field).and_then(Value::as_array) {
                for item in arr {
                    let msg = item
                        .as_str()
                        .or_else(|| item.get("message").and_then(Value::as_str))
                        .unwrap_or("HTML 运行态脚本报错")
                        .to_string();
                    out.push(HostDiagnosticV1 {
                        code: code.to_string(),
                        severity: "error",
                        location: Some(rel_path.to_string()),
                        message: msg,
                        auto_fixable: true,
                    });
                }
            }
        }
        if rc
            .get("horizontalOverflow")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            out.push(HostDiagnosticV1 {
                code: "HTML_HORIZONTAL_OVERFLOW".to_string(),
                severity: "warning",
                location: Some(rel_path.to_string()),
                message: "检测到页面横向溢出（horizontalOverflow），建议收紧宽度或添加响应式换行"
                    .to_string(),
                auto_fixable: true,
            });
        }
        if rc
            .get("base64Corrupted")
            .or_else(|| rc.get("vaultIntegrityFailed"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            out.push(HostDiagnosticV1 {
                code: "HTML_ASSET_CORRUPTED".to_string(),
                severity: "error",
                location: Some(rel_path.to_string()),
                message: "内联图片/Base64 资产完整性校验失败，请回退并仅修改目标节点".to_string(),
                auto_fixable: true,
            });
        }
        // ED-HTML-1-1B：ProbeReportV2 真实诊断字段（断图 / 溢出节点 / 块重叠 / 空态）。
        if let Some(broken) = rc.get("brokenAssets").and_then(Value::as_array) {
            for item in broken {
                let url = item
                    .get("url")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let sid = item.get("sid").and_then(Value::as_u64);
                out.push(HostDiagnosticV1 {
                    code: "HTML_BROKEN_ASSET".to_string(),
                    severity: "error",
                    location: Some(match sid {
                        Some(sid) => format!("{rel_path}#sid:{sid}"),
                        None => rel_path.to_string(),
                    }),
                    message: format!("检测到断图/零尺寸图片：{url}"),
                    auto_fixable: true,
                });
            }
        }
        if let Some(nodes) = rc.get("overflowNodes").and_then(Value::as_array) {
            for item in nodes {
                let sid = item.get("sid").and_then(Value::as_u64).unwrap_or(0);
                let right = item.get("right").and_then(Value::as_u64).unwrap_or(0);
                out.push(HostDiagnosticV1 {
                    code: "HTML_HORIZONTAL_OVERFLOW".to_string(),
                    severity: "warning",
                    location: Some(format!("{rel_path}#sid:{sid}")),
                    message: format!("节点横向超出视口（right={right}），建议收紧宽度或换行"),
                    auto_fixable: true,
                });
            }
        }
        if let Some(pairs) = rc.get("overlapPairs").and_then(Value::as_array) {
            for item in pairs {
                let a = item.get("aSid").and_then(Value::as_u64).unwrap_or(0);
                let b = item.get("bSid").and_then(Value::as_u64).unwrap_or(0);
                out.push(HostDiagnosticV1 {
                    code: "HTML_BLOCK_OVERLAP".to_string(),
                    severity: "warning",
                    location: Some(format!("{rel_path}#sid:{a}")),
                    message: format!("块级元素 sid:{a} 与 sid:{b} 发生视觉重叠，建议调整布局"),
                    auto_fixable: true,
                });
            }
        }
        if rc
            .get("emptyStateDetected")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            out.push(HostDiagnosticV1 {
                code: "HTML_EMPTY_STATE".to_string(),
                severity: "warning",
                location: Some(rel_path.to_string()),
                message: "页面近似空态（正文极少且无图片/表格/交互元素），请确认模板或数据是否遗漏"
                    .to_string(),
                auto_fixable: true,
            });
        }
        if let Some(issues) = rc.get("issues").and_then(Value::as_array) {
            for item in issues {
                let sev_raw = item
                    .get("severity")
                    .and_then(Value::as_str)
                    .unwrap_or("warning");
                let severity: &'static str = if sev_raw.eq_ignore_ascii_case("error") {
                    "error"
                } else {
                    "warning"
                };
                out.push(HostDiagnosticV1 {
                    code: item
                        .get("code")
                        .and_then(Value::as_str)
                        .unwrap_or("HTML_RUNTIME_ISSUE")
                        .to_string(),
                    severity,
                    location: item
                        .get("selector")
                        .and_then(Value::as_str)
                        .map(|s| format!("{rel_path}#{s}"))
                        .or_else(|| {
                            item.get("sid").and_then(|v| {
                                v.as_str()
                                    .map(|s| format!("{rel_path}#sid:{s}"))
                                    .or_else(|| v.as_u64().map(|n| format!("{rel_path}#sid:{n}")))
                                    .or_else(|| v.as_i64().map(|n| format!("{rel_path}#sid:{n}")))
                            })
                        })
                        .or_else(|| Some(rel_path.to_string())),
                    message: item
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("HTML 结构/运行态体检异常")
                        .to_string(),
                    auto_fixable: true,
                });
            }
        }
    }
    if needs_self_heal && !out.iter().any(|d| d.severity == "error") {
        out.push(HostDiagnosticV1 {
            code: "HTML_NEEDS_SELF_HEAL".to_string(),
            severity: "error",
            location: Some(rel_path.to_string()),
            message: "HTML 编辑后自检标记 needsSelfHeal=true，请检查并修正异常后重新提交"
                .to_string(),
            auto_fixable: true,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // covers: BR-AG-DATA-018, BR-AG-STATE-006
    #[test]
    fn html_op_catalog_and_validators_enforce_contracts() {
        let all_raw = exec_html_op_catalog(&json!({})).expect("all catalog");
        let all: Value = serde_json::from_str(&all_raw).unwrap();
        // 2026-12-03 M2/M3：embed_image → 14，embed_html_asset → 15。
        assert_eq!(all["total"].as_u64(), Some(18));
        // 三端词表 parity：Rust 目录顺序与 TS `HtmlUdeOp` 联合类型一一对应（18 项）。
        let catalog_ops: Vec<String> = all["operations"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["op"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            catalog_ops,
            vec![
                "set_text",
                "set_text_node",
                "wrap_text",
                "str_replace",
                "replace_element",
                "set_inner_html",
                "insert_html",
                "embed_image",
                "embed_html_asset",
                "remove",
                "move",
                "set_attr",
                "set_style",
                "set_css_token",
                "patch_json_island",
                "create_scaffold",
                "table_op",
                "insert_image",
            ]
        );

        let data_raw = exec_html_op_catalog(&json!({ "domain": "data" })).expect("data catalog");
        let data: Value = serde_json::from_str(&data_raw).unwrap();
        assert_eq!(data["total"].as_u64(), Some(1));
        assert_eq!(data["operations"][0]["op"], "patch_json_island");

        assert!(exec_html_op_catalog(&json!({ "domain": "invalid" })).is_err());

        assert_eq!(
            validate_html_inspect_args(&json!({ "relPath": "deck/report.html" })).unwrap(),
            ("deck/report.html".to_string(), "overview".to_string())
        );
        assert!(validate_html_inspect_args(&json!({ "relPath": "a.docx" })).is_err());
        assert!(validate_html_inspect_args(&json!({ "relPath": "a.html", "mode": "bad" })).is_err());

        assert!(validate_html_edit_args(&json!({ "relPath": "a.html", "operations": [] })).is_err());
        assert_eq!(
            validate_html_edit_args(&json!({
                "relPath": "a.htm",
                "operations": [{ "op": "set_text", "sid": 2, "text": "Hi" }]
            }))
            .unwrap(),
            ("a.htm".to_string(), 1)
        );

        // ED-HTML-1-2：逐算子参数校验（缺参/未知算子显式失败）
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "insert_html", "sid": 2, "position": "after" }]
        }))
        .is_err());
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "set_css_rule", "name": "--x", "value": "1" }]
        }))
        .is_err());
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "set_text", "sid": 2, "text": "Hi", "allowFlattenChildren": "yes" }]
        }))
        .is_err());
        let text_node = json!({
            "relPath": "a.html",
            "operations": [{ "op": "set_text_node", "sid": 2, "textNodeIndex": 0, "text": "Hi" }]
        });
        assert_eq!(validate_html_edit_args(&text_node).unwrap(), ("a.html".to_string(), 1));

        // ED-HTML-3-2：制片高层算子参数校验
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "create_scaffold", "kind": "poster" }]
        }))
        .is_err());
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "table_op", "sid": 1, "action": "setCell" }]
        }))
        .is_err());
        assert!(validate_html_edit_args(&json!({
            "relPath": "a.html",
            "operations": [{ "op": "insert_image", "sid": 2, "position": "after", "sourceRelPath": "https://cdn/a.png" }]
        }))
        .is_err());
        assert_eq!(
            validate_html_edit_args(&json!({
                "relPath": "a.html",
                "operations": [
                    { "op": "insert_image", "sid": 2, "position": "after", "sourceRelPath": "./assets/a.png" }
                ]
            }))
            .unwrap(),
            ("a.html".to_string(), 1)
        );

        let diags = extract_html_host_diagnostics(
            "deck/report.html",
            Some(&json!({
                "scriptErrors": ["ReferenceError: chart is not defined"],
                "horizontalOverflow": true,
                "brokenAssets": [{ "tag": "img", "url": "./missing.png", "sid": 7, "reason": "broken_image" }],
                "overflowNodes": [{ "sid": 9, "tag": "div", "right": 1440, "viewportWidth": 1280 }],
                "overlapPairs": [{ "aSid": 9, "bSid": 11, "overlapRatio": 0.42 }],
                "emptyStateDetected": true
            })),
            true,
        );
        assert!(diags.iter().any(|d| d.code == "HTML_BROKEN_ASSET" && d.severity == "error"));
        assert!(diags.iter().any(|d| d.code == "HTML_HORIZONTAL_OVERFLOW" && d.severity == "warning"));
        assert!(diags.iter().any(|d| d.code == "HTML_BLOCK_OVERLAP"));
        assert!(diags.iter().any(|d| d.code == "HTML_EMPTY_STATE"));
        assert!(diags.iter().any(|d| d.code == "HTML_SCRIPT_ERROR" && d.severity == "error"));
        assert!(diags.iter().any(|d| d.code == "HTML_HORIZONTAL_OVERFLOW" && d.severity == "warning"));
    }

    // covers: BR-AG-DATA-018, BR-AG-STATE-006
    #[test]
    fn extract_html_host_diagnostics_formats_numeric_and_string_sid_locations() {
        let diags = extract_html_host_diagnostics(
            "deck/report.html",
            Some(&json!({
                "issues": [
                    { "code": "HTML_NUM_SID", "severity": "error", "sid": 42, "message": "numeric sid" },
                    { "code": "HTML_STR_SID", "severity": "warning", "sid": "s_7", "message": "string sid" },
                    { "code": "HTML_SELECTOR", "severity": "warning", "selector": "#hero", "sid": 1, "message": "selector wins" }
                ]
            })),
            false,
        );
        let num_diag = diags.iter().find(|d| d.code == "HTML_NUM_SID").unwrap();
        assert_eq!(num_diag.severity, "error");
        assert_eq!(num_diag.location.as_deref(), Some("deck/report.html#sid:42"));

        let str_diag = diags.iter().find(|d| d.code == "HTML_STR_SID").unwrap();
        assert_eq!(str_diag.severity, "warning");
        assert_eq!(str_diag.location.as_deref(), Some("deck/report.html#sid:s_7"));

        let sel_diag = diags.iter().find(|d| d.code == "HTML_SELECTOR").unwrap();
        assert_eq!(sel_diag.location.as_deref(), Some("deck/report.html##hero"));

        let heal_diags = extract_html_host_diagnostics("deck/report.html", Some(&json!({})), true);
        assert!(heal_diags
            .iter()
            .any(|d| d.code == "HTML_NEEDS_SELF_HEAL" && d.severity == "error"));
    }
}
