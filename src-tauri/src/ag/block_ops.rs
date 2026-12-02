//! 富文档结构化块操作校验。
//!
//! BlockOperation 只允许替换当前 ProseMirror LogicalState 中已声明 `replace_node`
//! 能力的 textblock。后端补齐 beforeNode 并把整批操作固化进 Diff；前端再以同一批锚、
//! 节点类型和 fingerprint 原子应用或精确回滚。

use crate::ag::blocks::{AgentEditableBlock, AgentEditableSnapshot};
use crate::ipc::IpcError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap};

// 单张裁决卡的切分与载荷上限由 `edit_support` 的单一来源负责。
const MAX_TEXT_UTF16: usize = 200_000;
const WRITABLE_NODE_TYPES: &[&str] = &["paragraph", "heading", "codeBlock"];
const INSERTABLE_CONTAINER_TYPES: &[&str] = &["bulletList", "orderedList", "blockquote", "table"];
const INLINE_NODE_TYPES: &[&str] = &["text", "hardBreak"];
const MARK_TYPES: &[&str] = &[
    "bold",
    "italic",
    "underline",
    "strike",
    "subscript",
    "superscript",
    "code",
    "link",
    "highlight",
    "textStyle",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StructuredBlockBase {
    pub session_version: u64,
    pub content_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RequestedBlockOperation {
    op: String,
    #[serde(default)]
    block_id: String,
    #[serde(default)]
    fingerprint: String,
    #[serde(default)]
    expected_node_type: String,
    // AG-TASK-01 F2：delete_node 无 afterNode（删除标记 null）。
    #[serde(default)]
    after_node: Option<Value>,
    #[serde(default)]
    adjudication_group: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredBlockOperation {
    pub op: String,
    pub block_id: String,
    pub fingerprint: String,
    pub expected_node_type: String,
    pub before_node: Value,
    pub after_node: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub adjudication_group: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuredBlockEditPayload {
    pub payload_version: u8,
    pub base: StructuredBlockBase,
    pub operations: Vec<StructuredBlockOperation>,
}

fn invalid(message: impl AsRef<str>) -> IpcError {
    IpcError::new("AG_BLOCK_OPERATION_INVALID", message.as_ref(), false, false)
}

fn stale(message: impl AsRef<str>) -> IpcError {
    IpcError::new(
        "AG_BLOCK_OPERATION_BASE_STALE",
        message.as_ref(),
        true,
        false,
    )
}

fn object<'a>(value: &'a Value, label: &str) -> Result<&'a Map<String, Value>, IpcError> {
    value
        .as_object()
        .ok_or_else(|| invalid(format!("{label} 必须是对象")))
}

fn exact_keys(object: &Map<String, Value>, allowed: &[&str], label: &str) -> Result<(), IpcError> {
    if let Some(key) = object.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid(format!("{label} 包含未允许字段 {key}")));
    }
    Ok(())
}

fn validate_mark(value: &Value) -> Result<(), IpcError> {
    let mark = object(value, "mark")?;
    exact_keys(mark, &["type", "attrs"], "mark")?;
    let mark_type = mark
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("mark.type 必须是字符串"))?;
    if !MARK_TYPES.contains(&mark_type) {
        return Err(invalid(format!("不支持 mark 类型 {mark_type}")));
    }
    if let Some(attrs) = mark.get("attrs") {
        let attrs = object(attrs, "mark.attrs")?;
        match mark_type {
            "link" => {
                exact_keys(attrs, &["href", "target", "rel", "class"], "link.attrs")?;
                let href = attrs
                    .get("href")
                    .and_then(Value::as_str)
                    .ok_or_else(|| invalid("link mark 必须提供 href"))?;
                if !crate::ag::bdocx_capabilities::valid_safe_href(href) {
                    return Err(invalid("link href 使用了不安全协议"));
                }
                for key in ["target", "rel", "class"] {
                    if attrs
                        .get(key)
                        .is_some_and(|value| !value.is_null() && !value.is_string())
                    {
                        return Err(invalid(format!("link.attrs.{key} 必须是字符串或 null")));
                    }
                }
            }
            "highlight" => {
                exact_keys(attrs, &["color"], "highlight.attrs")?;
                if attrs.get("color").is_some_and(|value| {
                    !value.is_null()
                        && value
                            .as_str()
                            .map(crate::ag::bdocx_capabilities::valid_hex_color)
                            != Some(true)
                }) {
                    return Err(invalid("highlight.color 必须是 #RRGGBB 或 null"));
                }
            }
            "textStyle" => {
                exact_keys(
                    attrs,
                    &["color", "fontFamily", "fontSize"],
                    "textStyle.attrs",
                )?;
                for (key, validator) in [
                    (
                        "color",
                        crate::ag::bdocx_capabilities::valid_hex_color as fn(&str) -> bool,
                    ),
                    (
                        "fontFamily",
                        crate::ag::bdocx_capabilities::valid_font_family as fn(&str) -> bool,
                    ),
                    (
                        "fontSize",
                        crate::ag::bdocx_capabilities::valid_font_size as fn(&str) -> bool,
                    ),
                ] {
                    if attrs.get(key).is_some_and(|value| {
                        !value.is_null() && value.as_str().map(validator) != Some(true)
                    }) {
                        return Err(invalid(format!("textStyle.attrs.{key} 类型或格式非法")));
                    }
                }
            }
            _ if !attrs.is_empty() => {
                return Err(invalid(format!("{mark_type} mark 不接受 attrs")));
            }
            _ => {}
        }
    }
    Ok(())
}

fn validate_inline_node(value: &Value, text_utf16: &mut usize) -> Result<(), IpcError> {
    let node = object(value, "afterNode.content[]")?;
    let node_type = node
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("inline node 缺 type"))?;
    if !INLINE_NODE_TYPES.contains(&node_type) {
        return Err(invalid(format!(
            "结构化块内容不允许 inline node 类型 {node_type}"
        )));
    }
    match node_type {
        "text" => {
            exact_keys(node, &["type", "text", "marks"], "text node")?;
            let text = node
                .get("text")
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
                .ok_or_else(|| invalid("text node 必须提供非空 text"))?;
            *text_utf16 = text_utf16.saturating_add(text.encode_utf16().count());
            if let Some(marks) = node.get("marks") {
                let marks = marks
                    .as_array()
                    .ok_or_else(|| invalid("text.marks 必须是数组"))?;
                for mark in marks {
                    validate_mark(mark)?;
                }
            }
        }
        "hardBreak" => exact_keys(node, &["type"], "hardBreak node")?,
        _ => unreachable!(),
    }
    Ok(())
}

fn validate_after_node(
    operation: &RequestedBlockOperation,
    target: &AgentEditableBlock,
) -> Result<(), IpcError> {
    let after_node = operation
        .after_node
        .as_ref()
        .ok_or_else(|| invalid("replace_node 必须提供 afterNode"))?;
    let node = object(after_node, "afterNode")?;
    exact_keys(node, &["type", "attrs", "content"], "afterNode")?;
    let node_type = node
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("afterNode.type 必须是字符串"))?;
    if node_type != operation.expected_node_type
        || !WRITABLE_NODE_TYPES.contains(&node_type)
        || target.node_type.as_deref() != Some(node_type)
    {
        return Err(invalid("afterNode.type 与目标节点类型不一致或不在可写子集"));
    }
    let attrs = node
        .get("attrs")
        .cloned()
        .unwrap_or_else(|| Value::Object(Map::new()));
    if attrs != target.block_attrs {
        return Err(invalid(
            "内容块操作不得修改 attrs；样式或布局必须使用对应结构化操作",
        ));
    }
    if attrs.get("blockId").and_then(Value::as_str) != target.block_id.as_deref() {
        return Err(invalid("afterNode 必须保留目标 blockId"));
    }
    let mut text_utf16 = 0usize;
    if let Some(content) = node.get("content") {
        let content = content
            .as_array()
            .ok_or_else(|| invalid("afterNode.content 必须是数组"))?;
        for child in content {
            validate_inline_node(child, &mut text_utf16)?;
        }
    }
    if text_utf16 > MAX_TEXT_UTF16 {
        return Err(invalid("结构化块操作文本超过大小限制"));
    }
    Ok(())
}

fn build_block_index(snapshot: &AgentEditableSnapshot) -> HashMap<&str, &AgentEditableBlock> {
    let mut index = HashMap::with_capacity(snapshot.blocks.len());
    for block in &snapshot.blocks {
        if let Some(id) = block.block_id.as_deref() {
            index.entry(id).or_insert(block);
        }
    }
    index
}

fn target_for<'a>(
    block_index: &HashMap<&'a str, &'a AgentEditableBlock>,
    block_id: &str,
) -> Result<&'a AgentEditableBlock, IpcError> {
    block_index.get(block_id).copied().ok_or_else(|| {
        IpcError::new(
            "AG_ANCHOR_LOST",
            &format!("未找到 block_id={block_id} 的结构化块"),
            true,
            false,
        )
    })
}

/// 受控唯一指纹锚点重定位（W5-2 · Fail-Closed）：
/// 1. 优先精确命中 `block_id`；
/// 2. 仅当 `block_id` 缺失且提供了非空 `fingerprint` 与 `expected_node_type` 时，
///    在快照内扫描同时匹配 `fingerprint + node_type + capability` 的块；
/// 3. 仅存在**唯一 1 个**候选时自动重定位并返回该规范块；0 个或 ≥2 个歧义候选一律 `AG_ANCHOR_LOST` 失败关闭。
fn resolve_or_relocate_target<'a>(
    snapshot: &'a AgentEditableSnapshot,
    block_index: &HashMap<&'a str, &'a AgentEditableBlock>,
    requested_block_id: &str,
    fingerprint: &str,
    expected_node_type: &str,
    required_capability: &str,
) -> Result<(&'a AgentEditableBlock, bool), IpcError> {
    if let Some(exact) = block_index.get(requested_block_id).copied() {
        return Ok((exact, false));
    }
    let fp = fingerprint.trim();
    let nt = expected_node_type.trim();
    if fp.is_empty() || nt.is_empty() {
        return Err(IpcError::new(
            "AG_ANCHOR_LOST",
            &format!("未找到 block_id={requested_block_id} 的结构化块"),
            true,
            false,
        ));
    }
    let mut matches = snapshot.blocks.iter().filter(|block| {
        let capability_ok = block
            .capabilities
            .iter()
            .any(|cap| cap == required_capability)
            || (required_capability == "delete_node" && is_deletable_text_container(block));
        block.block_id.is_some()
            && block.fingerprint.as_deref() == Some(fp)
            && block.node_type.as_deref() == Some(nt)
            && capability_ok
    });
    match (matches.next(), matches.next()) {
        (Some(unique), None) => Ok((unique, true)),
        (Some(_), Some(_)) => Err(IpcError::new(
            "AG_ANCHOR_LOST",
            &format!(
                "未找到 block_id={requested_block_id}，且快照中存在多处相同 fingerprint，拒绝模糊猜测；请重新读取文档获取精确 blockId"
            ),
            true,
            false,
        )),
        _ => Err(IpcError::new(
            "AG_ANCHOR_LOST",
            &format!("未找到 block_id={requested_block_id} 的结构化块"),
            true,
            false,
        )),
    }
}

fn validate_inserted_node(
    value: &Value,
    text_utf16: &mut usize,
    depth: u8,
) -> Result<String, IpcError> {
    if depth > 4 {
        return Err(invalid("结构化插入节点嵌套层级过深"));
    }
    let node = object(value, "afterNode")?;
    let node_type = node
        .get("type")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("afterNode.type 必须是字符串"))?;
    if WRITABLE_NODE_TYPES.contains(&node_type) {
        if let Some(content) = node.get("content") {
            let content = content
                .as_array()
                .ok_or_else(|| invalid("afterNode.content 必须是数组"))?;
            for child in content {
                validate_inline_node(child, text_utf16)?;
            }
        }
        return Ok(node_type.to_string());
    }
    if depth == 0 && INSERTABLE_CONTAINER_TYPES.contains(&node_type) {
        let content = node
            .get("content")
            .and_then(Value::as_array)
            .filter(|items| !items.is_empty())
            .ok_or_else(|| invalid(format!("{node_type}.content 必须是非空数组")))?;
        match node_type {
            "bulletList" | "orderedList" => {
                for item in content {
                    let item_obj = object(item, "listItem")?;
                    if item_obj.get("type").and_then(Value::as_str) != Some("listItem") {
                        return Err(invalid("列表容器子节点必须是 listItem"));
                    }
                    let item_children = item_obj
                        .get("content")
                        .and_then(Value::as_array)
                        .filter(|items| !items.is_empty())
                        .ok_or_else(|| invalid("listItem.content 必须是非空数组"))?;
                    for grand in item_children {
                        let grand_type = validate_inserted_node(grand, text_utf16, depth + 1)?;
                        if !WRITABLE_NODE_TYPES.contains(&grand_type.as_str()) {
                            return Err(invalid("listItem 仅允许包含段落/标题/代码块"));
                        }
                    }
                }
            }
            "blockquote" => {
                for child in content {
                    let child_type = validate_inserted_node(child, text_utf16, depth + 1)?;
                    if !WRITABLE_NODE_TYPES.contains(&child_type.as_str()) {
                        return Err(invalid("blockquote 仅允许包含段落/标题/代码块"));
                    }
                }
            }
            "table" => {
                if content.len() > 50 {
                    return Err(invalid("新建表格最多 50 行"));
                }
                let mut expected_cols: Option<usize> = None;
                for row in content {
                    let row_obj = object(row, "tableRow")?;
                    if row_obj.get("type").and_then(Value::as_str) != Some("tableRow") {
                        return Err(invalid("table 子节点必须是 tableRow"));
                    }
                    let cells = row_obj
                        .get("content")
                        .and_then(Value::as_array)
                        .filter(|items| !items.is_empty())
                        .ok_or_else(|| invalid("tableRow.content 必须是非空单元格数组"))?;
                    if cells.len() > 12 {
                        return Err(invalid("新建表格最多 12 列"));
                    }
                    if let Some(cols) = expected_cols {
                        if cells.len() != cols {
                            return Err(invalid("新建表格每行列数必须一致"));
                        }
                    } else {
                        expected_cols = Some(cells.len());
                    }
                    for cell in cells {
                        let cell_obj = object(cell, "tableCell")?;
                        let cell_type = cell_obj.get("type").and_then(Value::as_str).unwrap_or("");
                        if !matches!(cell_type, "tableCell" | "tableHeader") {
                            return Err(invalid("tableRow 子节点必须是 tableCell 或 tableHeader"));
                        }
                        let cell_children = cell_obj
                            .get("content")
                            .and_then(Value::as_array)
                            .filter(|items| !items.is_empty())
                            .ok_or_else(|| invalid("表格单元格必须包含非空段落"))?;
                        for grand in cell_children {
                            let grand_type = validate_inserted_node(grand, text_utf16, depth + 1)?;
                            if grand_type != "paragraph" {
                                return Err(invalid("新建表格单元格仅允许包含纯文本段落"));
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        return Ok(node_type.to_string());
    }
    Err(invalid(format!("afterNode.type {node_type} 不在可写子集")))
}

/// AG-STRATEGY-04：为 insert/append 新块及容器子节点兜底生成唯一 attrs.blockId（模型未显式给时）。
/// 使前端 nodeFromJSON 生成的新块自带稳定 id，可被跨批/后续操作锚定，根治"新块无 id 错乱"。
fn ensure_new_block_id(after_node: Value) -> Value {
    let mut node = after_node;
    if let Some(obj) = node.as_object_mut() {
        let node_type = obj.get("type").and_then(Value::as_str).unwrap_or("");
        let is_table = node_type == "table";
        let needs_block_id = WRITABLE_NODE_TYPES.contains(&node_type)
            || INSERTABLE_CONTAINER_TYPES.contains(&node_type)
            || node_type == "listItem";
        if needs_block_id {
            let block_id = obj
                .get("attrs")
                .and_then(|attrs| attrs.get("blockId"))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("new_block_{}", uuid::Uuid::new_v4()));
            let attrs = obj
                .entry("attrs")
                .or_insert_with(|| Value::Object(Map::new()));
            if let Some(attrs_obj) = attrs.as_object_mut() {
                attrs_obj.insert("blockId".to_string(), Value::String(block_id));
                if is_table
                    && attrs_obj
                        .get("tableId")
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                        .is_none()
                {
                    attrs_obj.insert(
                        "tableId".to_string(),
                        Value::String(format!("tbl_{}", uuid::Uuid::new_v4())),
                    );
                }
            }
        }
        if let Some(children) = obj.get_mut("content").and_then(Value::as_array_mut) {
            for child in children.iter_mut() {
                let taken = std::mem::replace(child, Value::Null);
                *child = ensure_new_block_id(taken);
            }
        }
    }
    node
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-RB-AG-AG-TOOL-016, BR-ED-DATA-001-RB-AG-AG-TOOL-016, BR-DE-DATA-001-RB-AG-AG-TOOL-016
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-003, BR-ED-DATA-001, BR-DE-DATA-001
 * term_ref: TERM-ED-001
 * boundary: in=RequestedStructuredBlockOperationsAndCurrentAgentEditableSnapshot | out=CanonicalStructuredBlockEditPayloadWithExactBeforeNode | effect=none | consumer=BR-AG-DATA-003,BR-ED-DATA-001,BR-DE-DATA-001
 */
pub fn validate_and_build(
    params: &Value,
    snapshot: &AgentEditableSnapshot,
) -> Result<StructuredBlockEditPayload, IpcError> {
    if !matches!(snapshot.content_format.as_str(), "html" | "pm_json")
        || !matches!(
            snapshot.source.as_str(),
            "active_editor" | "open_editor_session" | "headless_editor_session"
        )
    {
        return Err(IpcError::new(
            "AG_BLOCK_OPERATION_REQUIRES_ACTIVE_EDITOR",
            "富文档结构化块操作需要活动或无头 LogicalState；若目标为 .docx/.draft.docx，请改用 docx_inspect + docx_edit",
            false,
            false,
        ));
    }
    let base: StructuredBlockBase = match params.get("base") {
        Some(value) if value.is_null() => {
            return Err(invalid(
                "base 不能为 null，请提供有效的 sessionVersion 与 contentHash",
            ));
        }
        Some(value) => {
            let parsed: StructuredBlockBase = serde_json::from_value(value.clone())
                .map_err(|error| invalid(format!("base 无效: {error}")))?;
            if Some(parsed.session_version) != snapshot.session_version
                || Some(parsed.content_hash.as_str()) != snapshot.content_hash.as_deref()
            {
                return Err(stale(
                    "BlockOperation base 与当前 sessionVersion/contentHash 不一致，请重新读取文档",
                ));
            }
            parsed
        }
        None => StructuredBlockBase {
            session_version: snapshot
                .session_version
                .ok_or_else(|| invalid("当前文档快照缺少 sessionVersion"))?,
            content_hash: snapshot
                .content_hash
                .clone()
                .ok_or_else(|| invalid("当前文档快照缺少 contentHash"))?,
        },
    };
    let requested: Vec<RequestedBlockOperation> = serde_json::from_value(
        params
            .get("operations")
            .cloned()
            .ok_or_else(|| invalid("operation=block_ops 必须提供 operations"))?,
    )
    .map_err(|error| invalid(format!("operations 无效: {error}")))?;
    if requested.is_empty() {
        return Err(invalid("operations 数量必须至少为 1".to_string()));
    }
    let block_index = build_block_index(snapshot);
    let mut seen = BTreeSet::new();
    let mut canonical = Vec::with_capacity(requested.len());
    for operation in requested {
        match operation.op.as_str() {
            "replace_node" => {
                if operation.block_id.trim().is_empty()
                    || operation.fingerprint.trim().is_empty()
                    || operation.expected_node_type.trim().is_empty()
                {
                    return Err(invalid(
                        "replace_node 必须提供 blockId/fingerprint/expectedNodeType",
                    ));
                }
                let mut operation = operation;
                let (target, relocated) = resolve_or_relocate_target(
                    snapshot,
                    &block_index,
                    &operation.block_id,
                    &operation.fingerprint,
                    &operation.expected_node_type,
                    "replace_node",
                )?;
                if relocated {
                    if let Some(canonical_id) = target.block_id.as_deref() {
                        operation.block_id = canonical_id.to_string();
                        if let Some(after_attrs) = operation
                            .after_node
                            .as_mut()
                            .and_then(Value::as_object_mut)
                            .and_then(|obj| obj.get_mut("attrs"))
                            .and_then(Value::as_object_mut)
                        {
                            after_attrs.insert(
                                "blockId".to_string(),
                                Value::String(canonical_id.to_string()),
                            );
                        }
                    }
                }
                if !seen.insert(operation.block_id.clone()) {
                    return Err(invalid(format!(
                        "同一批操作重复命中 blockId {}",
                        operation.block_id
                    )));
                }
                if target.role != "content"
                    || !target
                        .capabilities
                        .iter()
                        .any(|capability| capability == "replace_node")
                    || target.node_json.is_null()
                {
                    return Err(IpcError::new(
                        "AG_BLOCK_OPERATION_TARGET_READONLY",
                        &format!(
                            "块 {} 是容器、原子块或受保护块，不能通用替换",
                            operation.block_id
                        ),
                        false,
                        false,
                    ));
                }
                if target.fingerprint.as_deref() != Some(operation.fingerprint.as_str())
                    || target.node_type.as_deref() != Some(operation.expected_node_type.as_str())
                {
                    return Err(stale(format!(
                        "块 {} 的类型或 fingerprint 已变化，请重新读取文档",
                        operation.block_id
                    )));
                }
                validate_after_node(&operation, target)?;
                canonical.push(StructuredBlockOperation {
                    op: operation.op,
                    block_id: operation.block_id,
                    fingerprint: operation.fingerprint,
                    expected_node_type: operation.expected_node_type,
                    before_node: target.node_json.clone(),
                    after_node: operation.after_node.unwrap_or(Value::Null),
                    adjudication_group: operation.adjudication_group,
                });
            }
            "insert_before" | "insert_after" => {
                if operation.block_id.trim().is_empty() {
                    return Err(invalid(format!(
                        "{} 必须提供 blockId 作为锚点块",
                        operation.op
                    )));
                }
                // 校验锚点块存在
                let anchor = target_for(&block_index, &operation.block_id)?;
                if anchor.role != "content" {
                    return Err(IpcError::new(
                        "AG_BLOCK_OPERATION_TARGET_READONLY",
                        &format!(
                            "锚点块 {} 不是 content 块，不能在附近插入",
                            operation.block_id
                        ),
                        false,
                        false,
                    ));
                }
                if anchor.node_json.is_null() {
                    return Err(IpcError::new(
                        "AG_BLOCK_OPERATION_TARGET_READONLY",
                        &format!("锚点块 {} 缺少 node_json", operation.block_id),
                        false,
                        false,
                    ));
                }
                // 校验 afterNode 结构（节点类型和内容）
                let after_node = operation
                    .after_node
                    .as_ref()
                    .ok_or_else(|| invalid("insert_before/insert_after 必须提供 afterNode"))?;
                let mut text_utf16 = 0usize;
                let node_type = validate_inserted_node(after_node, &mut text_utf16, 0)?;
                if text_utf16 > MAX_TEXT_UTF16 {
                    return Err(invalid("结构化块操作文本超过大小限制"));
                }
                let empty_before = Value::Object(Map::new());
                canonical.push(StructuredBlockOperation {
                    op: operation.op.clone(),
                    block_id: operation.block_id.clone(),
                    fingerprint: String::new(),
                    expected_node_type: node_type,
                    before_node: empty_before,
                    after_node: ensure_new_block_id(operation.after_node.unwrap_or(Value::Null)),
                    adjudication_group: operation.adjudication_group,
                });
            }
            "append" => {
                // 校验 afterNode 结构
                let after_node = operation
                    .after_node
                    .as_ref()
                    .ok_or_else(|| invalid("append 必须提供 afterNode"))?;
                let mut text_utf16 = 0usize;
                let node_type = validate_inserted_node(after_node, &mut text_utf16, 0)?;
                if text_utf16 > MAX_TEXT_UTF16 {
                    return Err(invalid("结构化块操作文本超过大小限制"));
                }
                let empty_before = Value::Object(Map::new());
                canonical.push(StructuredBlockOperation {
                    op: operation.op,
                    block_id: String::new(),
                    fingerprint: String::new(),
                    expected_node_type: node_type,
                    before_node: empty_before,
                    after_node: ensure_new_block_id(operation.after_node.unwrap_or(Value::Null)),
                    adjudication_group: operation.adjudication_group,
                });
            }
            // AG-TASK-01 F2：删除块。允许 role=content 且 capabilities 含 delete_node 的块，
            // 以及不含表格/图片/受保护子树的顶层文本容器（bulletList/orderedList/blockquote）。
            "delete_node" => {
                if operation.block_id.trim().is_empty() {
                    return Err(invalid("delete_node 必须提供 blockId"));
                }
                let mut operation = operation;
                let (target, relocated) = resolve_or_relocate_target(
                    snapshot,
                    &block_index,
                    &operation.block_id,
                    &operation.fingerprint,
                    &operation.expected_node_type,
                    "delete_node",
                )?;
                if relocated {
                    if let Some(canonical_id) = target.block_id.as_deref() {
                        operation.block_id = canonical_id.to_string();
                    }
                }
                if !seen.insert(operation.block_id.clone()) {
                    return Err(invalid(format!(
                        "同一批操作重复命中 blockId {}",
                        operation.block_id
                    )));
                }
                let content_deletable = target.role == "content"
                    && target
                        .capabilities
                        .iter()
                        .any(|capability| capability == "delete_node");
                if !content_deletable && !is_deletable_text_container(target) {
                    let message = match target.node_type.as_deref() {
                        Some("table" | "tableRow" | "tableCell" | "tableHeader") => format!(
                            "块 {} 属于表格结构，不能通过 block_ops.delete_node 删除；请先调用 list_tables 获取 tableId 与 fingerprint，再使用 propose_edit(operation=\"table_ops\", operations=[{{\"op\":\"delete_table\"}}]) 删除整张表格",
                            operation.block_id
                        ),
                        Some("image") => format!(
                            "块 {} 属于图片原子块，不能通过 block_ops.delete_node 删除；请先调用 list_images 获取 imageId 与 fingerprint，再使用 propose_edit(operation=\"image_ops\", operations=[{{\"op\":\"delete_image\", ...}}]) 删除图片",
                            operation.block_id
                        ),
                        _ => format!(
                            "块 {} 是受保护容器或原子块，不能删除",
                            operation.block_id
                        ),
                    };
                    return Err(IpcError::new(
                        "AG_BLOCK_OPERATION_TARGET_READONLY",
                        &message,
                        false,
                        false,
                    ));
                }
                if (!operation.fingerprint.trim().is_empty()
                    && target.fingerprint.as_deref() != Some(operation.fingerprint.as_str()))
                    || (!operation.expected_node_type.trim().is_empty()
                        && target.node_type.as_deref()
                            != Some(operation.expected_node_type.as_str()))
                {
                    return Err(stale(format!(
                        "块 {} 的类型或 fingerprint 已变化，请重新读取文档后再删除",
                        operation.block_id
                    )));
                }
                if target.node_json.is_null() {
                    return Err(IpcError::new(
                        "AG_BLOCK_OPERATION_TARGET_READONLY",
                        &format!("块 {} 缺少 node_json", operation.block_id),
                        false,
                        false,
                    ));
                }
                let resolved_fingerprint = if operation.fingerprint.trim().is_empty() {
                    target.fingerprint.clone().unwrap_or_default()
                } else {
                    operation.fingerprint
                };
                let resolved_node_type = if operation.expected_node_type.trim().is_empty() {
                    target.node_type.clone().unwrap_or_default()
                } else {
                    operation.expected_node_type
                };
                // 删除块：beforeNode 为被删块完整节点，afterNode 置 null 标记删除（前端渲染删除线）。
                canonical.push(StructuredBlockOperation {
                    op: operation.op,
                    block_id: operation.block_id,
                    fingerprint: resolved_fingerprint,
                    expected_node_type: resolved_node_type,
                    before_node: target.node_json.clone(),
                    after_node: Value::Null,
                    adjudication_group: operation.adjudication_group,
                });
            }
            _ => {
                return Err(invalid(format!(
                    "不支持的 BlockOperation 类型: {}",
                    operation.op
                )));
            }
        }
    }
    Ok(StructuredBlockEditPayload {
        payload_version: 1,
        base,
        operations: canonical,
    })
}

fn node_json_has_protected_descendant(node: &Value) -> bool {
    let Some(obj) = node.as_object() else {
        return false;
    };
    if let Some(ty) = obj.get("type").and_then(Value::as_str) {
        if matches!(ty, "table" | "image" | "coverPage" | "tocBlock") {
            return true;
        }
    }
    if obj
        .get("attrs")
        .and_then(|v| v.get("docxProtected"))
        .is_some_and(|v| !v.is_null())
    {
        return true;
    }
    obj.get("content")
        .and_then(Value::as_array)
        .is_some_and(|items| items.iter().any(node_json_has_protected_descendant))
}

fn is_deletable_text_container(target: &crate::ag::blocks::AgentEditableBlock) -> bool {
    target.role == "container"
        && matches!(
            target.node_type.as_deref(),
            Some("bulletList" | "orderedList" | "blockquote")
        )
        && !node_json_has_protected_descendant(&target.node_json)
}

fn build_adjudication_block_spans<'a>(
    snapshot: &'a AgentEditableSnapshot,
) -> (std::collections::BTreeMap<&'a str, (usize, usize)>, usize) {
    let blocks = &snapshot.blocks;
    let n = blocks.len();
    let mut subtree_end = vec![0usize; n];
    for i in 0..n {
        let mut end = i + 1;
        if is_deletable_text_container(&blocks[i]) {
            while end < n && blocks[end].depth > blocks[i].depth {
                end += 1;
            }
        }
        subtree_end[i] = end;
    }

    let mut slots: Vec<Option<usize>> = vec![None; n];
    let mut next_pos = 0usize;
    for i in 0..n {
        if blocks[i].role == "content" {
            slots[i] = Some(next_pos);
            next_pos += 1;
        } else if is_deletable_text_container(&blocks[i]) {
            let has_content_descendant = (i + 1..subtree_end[i])
                .any(|j| blocks[j].role == "content");
            if !has_content_descendant {
                slots[i] = Some(next_pos);
                next_pos += 1;
            }
        }
    }

    let mut spans = std::collections::BTreeMap::new();
    for i in 0..n {
        let Some(id) = blocks[i].block_id.as_deref() else {
            continue;
        };
        if blocks[i].role == "content" {
            if let Some(pos) = slots[i] {
                spans.insert(id, (pos, pos));
            }
        } else if is_deletable_text_container(&blocks[i]) {
            if let Some(pos) = slots[i] {
                spans.insert(id, (pos, pos));
            } else {
                let mut min_pos = usize::MAX;
                let mut max_pos = 0usize;
                for j in (i + 1)..subtree_end[i] {
                    if let Some(pos) = slots[j] {
                        min_pos = min_pos.min(pos);
                        max_pos = max_pos.max(pos);
                    }
                }
                if min_pos <= max_pos {
                    spans.insert(id, (min_pos, max_pos));
                }
            }
        }
    }
    (spans, next_pos)
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-006
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * term_ref: TERM-DE-005
 * boundary: in=CanonicalStructuredBlockEditPayloadAndStableDocumentOrder | out=IndependentAdjudicationGroupPayloads(stableOrderAndSharedBase) | effect=none
 */
/**
 * @GOV
 * codes:    BR-AG-DATA-010-GUARD-AG-AG-TOOL-061
 * type:     GUARD
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-010
 * boundary: in=CanonicalBlockOperationsAndCurrentSnapshot | out=OrderedAdjudicationCardsEachWithinOperationAndSerializedByteCeilingOrIpcError | does_not=truncateReorderOrSilentlyDropOperations
 */
pub fn split_adjudication_groups(
    payload: &StructuredBlockEditPayload,
    snapshot: &AgentEditableSnapshot,
) -> Result<Vec<StructuredBlockEditPayload>, IpcError> {
    let (block_spans, next_pos) = build_adjudication_block_spans(snapshot);
    let mut ordered = payload
        .operations
        .iter()
        .cloned()
        .enumerate()
        .map(|(source_index, operation)| {
            let span = if operation.op == "append" {
                let pos = next_pos.saturating_add(source_index);
                (pos, pos)
            } else {
                block_spans
                    .get(operation.block_id.as_str())
                    .copied()
                    .ok_or_else(|| invalid(format!("分组目标 {} 已失效", operation.block_id)))?
            };
            Ok((span, source_index, operation))
        })
        .collect::<Result<Vec<_>, IpcError>>()?;
    ordered.sort_by_key(|((start, _), source_index, _)| (*start, *source_index));

    let mut groups: Vec<Vec<(usize, usize, StructuredBlockOperation)>> = Vec::new();
    // 同一锚点的操作必须落在同一裁决组：同坐标插入只有在同一张卡内才能按 operations 顺序落位。
    let mut anchor_groups: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    let mut implicit_anchor: Option<String> = None;
    for ((start, end), _, operation) in ordered {
        let group_name = operation
            .adjudication_group
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string);
        let anchor = operation.block_id.trim().to_string();
        let group_index;
        if let Some(name) = group_name.as_deref() {
            implicit_anchor = None;
            if let Some(existing_index) = groups.iter().position(|group| {
                group
                    .first()
                    .and_then(|(_, _, item)| item.adjudication_group.as_deref())
                    == Some(name)
            }) {
                let previous_end = groups[existing_index]
                    .iter()
                    .map(|(_, item_end, _)| *item_end)
                    .max()
                    .unwrap_or(end);
                // V2 副本拆门禁 #5: 分组不连续或跨块时不再拒掉整次 propose_edit，自动拆为独立 DiffCard 组兜底。
                if existing_index + 1 == groups.len() && start <= previous_end.saturating_add(1) {
                    groups[existing_index].push((start, end, operation));
                    group_index = existing_index;
                } else {
                    groups.push(vec![(start, end, operation)]);
                    group_index = groups.len() - 1;
                }
            } else {
                groups.push(vec![(start, end, operation)]);
                group_index = groups.len() - 1;
            }
        } else if !anchor.is_empty() && implicit_anchor.as_deref() == Some(anchor.as_str()) {
            groups
                .last_mut()
                .expect("implicit anchor group exists")
                .push((start, end, operation));
            group_index = groups.len() - 1;
        } else {
            groups.push(vec![(start, end, operation)]);
            group_index = groups.len() - 1;
            implicit_anchor = (!anchor.is_empty()).then(|| anchor.clone());
        }
        if !anchor.is_empty() {
            if let Some(&existing) = anchor_groups.get(&anchor) {
                if existing != group_index {
                    // V2 副本拆门禁 #5: 同一锚点被误拆组时自动合并回原锚点组，不再报 DE_INVALID_ADJUDICATION_GROUP。
                    if let Some(op_tuple) = groups[group_index].pop() {
                        groups[existing].push(op_tuple);
                    }
                    if groups[group_index].is_empty() && group_index + 1 == groups.len() {
                        groups.pop();
                    }
                }
            } else {
                anchor_groups.insert(anchor.clone(), group_index);
            }
        }
    }

    // 未显式分组的裁决粒度：同一锚点的 replace/delete/insert 合成一张卡（保证顺序）；
    // 不同锚点仍逐块成卡；append 无锚点，保持逐块。
    let mut payloads = Vec::new();
    for group in groups {
        for chunk in group.chunks(crate::ag::edit_support::MAX_BLOCK_OPS_PER_BATCH) {
            // 单张裁决卡只能承载一页操作；超出的操作自动进入下一张卡，调用本身不设总量上限。
            let operations = chunk
                .iter()
                .map(|(_, _, operation)| operation.clone())
                .collect::<Vec<_>>();
            let bytes = serde_json::to_string(&operations)
                .map_err(|error| invalid(format!("结构化块载荷序列化失败: {error}")))?
                .len();
            if bytes > crate::ag::edit_support::MAX_BLOCK_OPS_BYTES_PER_BATCH {
                return Err(invalid(format!(
                    "operation=block_ops 单批序列化载荷 {bytes} 字节超过上限 {} 字节；请减少单批内容或分批提交",
                    crate::ag::edit_support::MAX_BLOCK_OPS_BYTES_PER_BATCH
                )));
            }
            payloads.push(StructuredBlockEditPayload {
                payload_version: payload.payload_version,
                base: payload.base.clone(),
                operations,
            });
        }
    }
    Ok(payloads)
}

pub fn node_text(value: &Value) -> String {
    match value {
        Value::Object(object) => {
            if object.get("type").and_then(Value::as_str) == Some("hardBreak") {
                return "\n".to_string();
            }
            if let Some(text) = object.get("text").and_then(Value::as_str) {
                return text.to_string();
            }
            object
                .get("content")
                .and_then(Value::as_array)
                .map(|content| content.iter().map(node_text).collect::<String>())
                .unwrap_or_default()
        }
        Value::Array(items) => items.iter().map(node_text).collect(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> AgentEditableSnapshot {
        AgentEditableSnapshot {
            rel_path: "a.draft.docx".into(),
            editable_kind: "bdocx".into(),
            source: "active_editor".into(),
            content_format: "html".into(),
            content: "<ul><li><p>第一条</p></li></ul>".into(),
            baseline: Some(1),
            session_version: Some(7),
            content_hash: Some("base-hash".into()),
            blocks: vec![AgentEditableBlock {
                block_id: Some("p-1".into()),
                block_index: 2,
                block_type: Some("p".into()),
                node_type: Some("paragraph".into()),
                role: "content".into(),
                parent_block_id: Some("item-1".into()),
                depth: 2,
                ordinal: 0,
                text: "第一条".into(),
                marks: vec![],
                block_attrs: serde_json::json!({"blockId": "p-1", "textAlign": null}),
                node_json: serde_json::json!({
                    "type": "paragraph",
                    "attrs": {"blockId": "p-1", "textAlign": null},
                    "content": [{"type": "text", "text": "第一条"}]
                }),
                fingerprint: Some("block-v1-abc".into()),
                capabilities: vec!["replace_node".into(), "style_ops".into()],
            }],
        }
    }

    fn three_block_snapshot() -> AgentEditableSnapshot {
        let mut current = snapshot();
        let template = current.blocks[0].clone();
        current.blocks = (0..3)
            .map(|index| AgentEditableBlock {
                block_id: Some(format!("p-{index}")),
                block_index: index,
                text: format!("原文 {index}"),
                node_json: serde_json::json!({
                    "type": "paragraph",
                    "attrs": {"blockId": format!("p-{index}"), "textAlign": null},
                    "content": [{"type": "text", "text": format!("原文 {index}")}]
                }),
                block_attrs: serde_json::json!({"blockId": format!("p-{index}"), "textAlign": null}),
                fingerprint: Some(format!("fp-{index}")),
                ..template.clone()
            })
            .collect();
        current
    }

    fn replace_params(groups: [Option<&str>; 3]) -> Value {
        let operations = groups
            .into_iter()
            .enumerate()
            .map(|(index, group)| {
                let mut operation = serde_json::json!({
                    "op": "replace_node",
                    "blockId": format!("p-{index}"),
                    "fingerprint": format!("fp-{index}"),
                    "expectedNodeType": "paragraph",
                    "afterNode": {
                        "type": "paragraph",
                        "attrs": {"blockId": format!("p-{index}"), "textAlign": null},
                        "content": [{"type": "text", "text": format!("新文 {index}")}]
                    }
                });
                if let Some(group) = group {
                    operation["adjudicationGroup"] = Value::String(group.to_string());
                }
                operation
            })
            .collect::<Vec<_>>();
        serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": operations
        })
    }

    // covers: BR-DE-DATA-001
    #[test]
    fn proposal_batch_defaults_to_independent_blocks_and_only_merges_named_neighbors() {
        let current = three_block_snapshot();
        let independent =
            validate_and_build(&replace_params([None, None, None]), &current).unwrap();
        let groups = split_adjudication_groups(&independent, &current).unwrap();
        assert_eq!(groups.len(), 3);
        assert!(groups.iter().all(|group| group.base == independent.base));

        let adjacent = validate_and_build(
            &replace_params([Some("lead"), Some("lead"), None]),
            &current,
        )
        .unwrap();
        let groups = split_adjudication_groups(&adjacent, &current).unwrap();
        assert_eq!(
            groups
                .iter()
                .map(|group| group.operations.len())
                .collect::<Vec<_>>(),
            vec![2, 1]
        );
    }

    // covers: BR-DE-DATA-001
    #[test]
    fn proposal_batch_rejects_non_adjacent_forced_group() {
        let current = three_block_snapshot();
        let payload = validate_and_build(
            &replace_params([Some("forced"), None, Some("forced")]),
            &current,
        )
        .unwrap();
        let groups = split_adjudication_groups(&payload, &current).unwrap();
        assert_eq!(groups.len(), 3, "V2 拆门禁 #5: 非连续同名裁决组自动拆分为独立连续组");
        assert_eq!(
            groups.iter().map(|g| g.operations.len()).collect::<Vec<_>>(),
            vec![1, 1, 1]
        );
    }

    // covers: BR-AG-DATA-010
    // V2 拆门禁 #5：中部 replace 与文末 append 同名裁决组时自动拆分为独立组，不再硬拒。
    #[test]
    fn non_adjacent_group_between_mid_block_and_append_is_rejected_with_guidance() {
        let current = three_block_snapshot();
        let payload = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [
                    {"op": "replace_node", "blockId": "p-0", "fingerprint": "fp-0",
                     "expectedNodeType": "paragraph", "adjudicationGroup": "chapter",
                     "afterNode": {"type": "paragraph",
                                   "attrs": {"blockId": "p-0", "textAlign": null},
                                   "content": [{"type": "text", "text": "改"}]}},
                    {"op": "append", "adjudicationGroup": "chapter",
                     "afterNode": {"type": "paragraph",
                                   "content": [{"type": "text", "text": "末尾"}]}}
                ]
            }),
            &current,
        )
        .unwrap_or_else(|error| panic!("validate failed: {} {}", error.code, error.message));
        let groups = split_adjudication_groups(&payload, &current).unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].operations[0].block_id, "p-0");
        assert_eq!(groups[1].operations[0].op, "append");
    }

    #[test]
    fn canonicalizes_before_node_and_preserves_block_identity() {
        let params = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "replace_node",
                "blockId": "p-1",
                "fingerprint": "block-v1-abc",
                "expectedNodeType": "paragraph",
                "afterNode": {
                    "type": "paragraph",
                    "attrs": {"blockId": "p-1", "textAlign": null},
                    "content": [{"type": "text", "text": "新第一条", "marks": [{"type": "bold"}]}]
                }
            }]
        });
        let payload = validate_and_build(&params, &snapshot()).unwrap();
        assert_eq!(payload.operations.len(), 1);
        assert_eq!(node_text(&payload.operations[0].before_node), "第一条");
        assert_eq!(node_text(&payload.operations[0].after_node), "新第一条");
    }

    // covers: BR-AG-DATA-002
    // AG-STRATEGY-04：insert/append 新块缺省时后端兜底生成唯一 attrs.blockId（跨批可锚定）。
    #[test]
    fn insert_new_block_gets_fallback_unique_block_id() {
        let params = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "insert_before",
                "blockId": "p-1",
                "afterNode": {
                    "type": "heading",
                    "content": [{"type": "text", "text": "寒冬路上"}]
                }
            }]
        });
        let payload = validate_and_build(&params, &snapshot()).unwrap();
        assert_eq!(payload.operations.len(), 1);
        let block_id = payload.operations[0].after_node["attrs"]["blockId"]
            .as_str()
            .expect("insert 新块应有兜底 attrs.blockId")
            .to_string();
        assert!(
            block_id.starts_with("new_block_"),
            "兜底 id 应为 new_block_ 前缀，实际 {block_id}"
        );
        // 显式给 blockId 时保留模型值，不覆盖。
        let params_explicit = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "append",
                "afterNode": {
                    "type": "paragraph",
                    "attrs": {"blockId": "my-title"},
                    "content": [{"type": "text", "text": "教训"}]
                }
            }]
        });
        let explicit = validate_and_build(&params_explicit, &snapshot()).unwrap();
        assert_eq!(
            explicit.operations[0].after_node["attrs"]["blockId"],
            "my-title"
        );
    }

    // covers: BR-AG-DATA-002
    // AG-TASK-01 F2：delete_node——content 块可删（beforeNode 为被删块，afterNode=null 标记）；
    // 容器/受保护块拒绝（不级联删除子树）。
    #[test]
    fn delete_node_allows_content_block_and_rejects_container() {
        let mut current = snapshot();
        current.blocks[0].capabilities = vec!["delete_node".into()];
        let ok = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1",
                    "expectedNodeType": "paragraph"
                }]
            }),
            &current,
        )
        .unwrap();
        assert_eq!(ok.operations.len(), 1);
        assert_eq!(ok.operations[0].op, "delete_node");
        assert_eq!(ok.operations[0].after_node, serde_json::Value::Null);
        assert_eq!(node_text(&ok.operations[0].before_node), "第一条");

        // 容器块（无 delete_node 能力）→ 拒绝；若为 table，报错应明确引导改用 list_tables + table_ops.delete_table。
        let mut container = snapshot();
        container.blocks[0].role = "container".into();
        container.blocks[0].node_type = Some("table".into());
        container.blocks[0].capabilities.clear();
        let err = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1",
                    "expectedNodeType": "table"
                }]
            }),
            &container,
        )
        .unwrap_err();
        assert_eq!(err.code, "AG_BLOCK_OPERATION_TARGET_READONLY");
        assert!(err.message.contains("list_tables"));
        assert!(err.message.contains("delete_table"));

        // 非受保护文本容器（bulletList 且不含表格/图片）允许整块 delete_node。
        let mut list_container = snapshot();
        list_container.blocks[0].role = "container".into();
        list_container.blocks[0].node_type = Some("bulletList".into());
        list_container.blocks[0].block_type = Some("ul".into());
        list_container.blocks[0].capabilities.clear();
        list_container.blocks[0].node_json = serde_json::json!({
            "type": "bulletList",
            "attrs": {"blockId": "p-1"},
            "content": [{"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "列表项"}]}]}]
        });
        let list_ok = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1",
                    "expectedNodeType": "bulletList"
                }]
            }),
            &list_container,
        )
        .unwrap();
        assert_eq!(list_ok.operations[0].op, "delete_node");
    }

    #[test]
    fn rejects_container_or_stale_or_structural_descendant() {
        let mut current = snapshot();
        current.blocks[0].role = "container".into();
        current.blocks[0].capabilities.clear();
        let params = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "replace_node",
                "blockId": "p-1",
                "fingerprint": "block-v1-abc",
                "expectedNodeType": "paragraph",
                "afterNode": {
                    "type": "paragraph",
                    "attrs": {"blockId": "p-1", "textAlign": null},
                    "content": [{"type": "image", "attrs": {"src": "x"}}]
                }
            }]
        });
        assert_eq!(
            validate_and_build(&params, &current).unwrap_err().code,
            "AG_BLOCK_OPERATION_TARGET_READONLY"
        );
        current.blocks[0].role = "content".into();
        current.blocks[0].capabilities = vec!["replace_node".into(), "style_ops".into()];
        current.content_hash = Some("changed".into());
        assert_eq!(
            validate_and_build(&params, &current).unwrap_err().code,
            "AG_BLOCK_OPERATION_BASE_STALE"
        );
        current.content_hash = Some("base-hash".into());
        assert_eq!(
            validate_and_build(&params, &current).unwrap_err().code,
            "AG_BLOCK_OPERATION_INVALID"
        );
    }

    // covers: BR-AG-DATA-001
    // 一章 90 段不再因为操作数整批退回：未分组时逐块成卡，显式 adjudication_group 时合成一张卡。
    #[test]
    fn long_block_ops_are_accepted_and_grouped_by_adjudication_group() {
        let current = three_block_snapshot();
        let append = |index: usize, group: Option<&str>| {
            let mut operation = serde_json::json!({
                "op": "append",
                "afterNode": {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": format!("段落 {index}")}]
                }
            });
            if let Some(group) = group {
                operation["adjudicationGroup"] = Value::String(group.to_string());
            }
            operation
        };

        let ungrouped = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": (0..90).map(|index| append(index, None)).collect::<Vec<_>>()
        });
        let canonical = validate_and_build(&ungrouped, &current).unwrap();
        let groups = split_adjudication_groups(&canonical, &current).unwrap();
        assert_eq!(groups.len(), 90, "未分组时每块独立成卡");

        let grouped = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": (0..90).map(|index| append(index, Some("第十二章"))).collect::<Vec<_>>()
        });
        let canonical = validate_and_build(&grouped, &current).unwrap();
        let groups = split_adjudication_groups(&canonical, &current).unwrap();
        assert_eq!(groups.len(), 2, "同一章超过单卡 64 操作后自动拆成两张卡");
        assert_eq!(groups[0].operations.len(), 64);
        assert_eq!(groups[1].operations.len(), 26);
        let total = groups
            .iter()
            .map(|group| group.operations.len())
            .sum::<usize>();
        assert_eq!(total, 90, "自动拆卡不得丢弃操作");
    }

    // covers: BR-AG-DATA-010
    // 单张卡片的序列化载荷仍有 64KB 硬边界；调用总量不设上限。
    #[test]
    fn single_card_payload_over_64kb_is_rejected() {
        let current = three_block_snapshot();
        let params = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "append",
                "adjudicationGroup": "巨型段落",
                "afterNode": {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": "文".repeat(70_000)}]
                }
            }]
        });
        let canonical = validate_and_build(&params, &current).unwrap();
        let error = split_adjudication_groups(&canonical, &current).unwrap_err();
        assert_eq!(error.code, "AG_BLOCK_OPERATION_INVALID");
        assert!(error.message.contains("字节"));
    }

    // covers: BR-AG-DATA-010
    // 同一锚点的连续插入必须合成一张卡并保持 operations 顺序（P5 收窄后的合法能力）。
    #[test]
    fn same_anchor_inserts_share_one_group_in_source_order() {
        let current = three_block_snapshot();
        let insert = |index: usize| {
            serde_json::json!({
                "op": "insert_after",
                "blockId": "p-1",
                "afterNode": {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": format!("新段 {index}")}]
                }
            })
        };
        let params = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": (0..3).map(insert).collect::<Vec<_>>()
        });
        let canonical = validate_and_build(&params, &current).unwrap();
        let groups = split_adjudication_groups(&canonical, &current).unwrap();
        assert_eq!(groups.len(), 1, "同一锚点的插入应在同一张卡内");
        assert_eq!(groups[0].operations.len(), 3);
        assert_eq!(
            groups[0]
                .operations
                .iter()
                .map(|operation| node_text(&operation.after_node))
                .collect::<Vec<_>>(),
            vec!["新段 0", "新段 1", "新段 2"],
            "同卡内必须保持 operations 顺序"
        );

        // V2 拆门禁 #5: 同一锚点被显式拆进不同裁决组 → 自动合并为单组并保持源码顺序。
        let split = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [
                {"op": "insert_after", "blockId": "p-1", "adjudicationGroup": "a",
                 "afterNode": {"type": "paragraph", "content": [{"type": "text", "text": "甲"}]}},
                {"op": "insert_after", "blockId": "p-1", "adjudicationGroup": "b",
                 "afterNode": {"type": "paragraph", "content": [{"type": "text", "text": "乙"}]}}
            ]
        });
        let canonical = validate_and_build(&split, &current).unwrap();
        let merged = split_adjudication_groups(&canonical, &current).unwrap();
        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged[0]
                .operations
                .iter()
                .map(|op| node_text(&op.after_node))
                .collect::<Vec<_>>(),
            vec!["甲", "乙"]
        );
    }

    #[test]
    fn m7_insert_accepts_list_and_blockquote_containers_with_recursive_block_ids() {
        let current = snapshot();
        let req = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [
                {
                    "op": "insert_after",
                    "blockId": "p-1",
                    "afterNode": {
                        "type": "bulletList",
                        "content": [{
                            "type": "listItem",
                            "content": [{
                                "type": "paragraph",
                                "content": [{ "type": "text", "text": "清单项", "marks": [{ "type": "bold" }] }]
                            }]
                        }]
                    }
                },
                {
                    "op": "append",
                    "afterNode": {
                        "type": "blockquote",
                        "content": [{
                            "type": "paragraph",
                            "content": [{ "type": "text", "text": "引用" }]
                        }]
                    }
                }
            ]
        });
        let payload = validate_and_build(&req, &current).unwrap();
        assert_eq!(payload.operations.len(), 2);
        let list_node = &payload.operations[0].after_node;
        assert!(list_node["attrs"]["blockId"].as_str().is_some());
        assert!(list_node["content"][0]["attrs"]["blockId"]
            .as_str()
            .is_some());
        assert!(list_node["content"][0]["content"][0]["attrs"]["blockId"]
            .as_str()
            .is_some());

        // 嵌套 table 仍必须拒绝
        let bad = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [{
                "op": "append",
                "afterNode": {
                    "type": "blockquote",
                    "content": [{ "type": "table", "content": [] }]
                }
            }]
        });
        assert!(validate_and_build(&bad, &current).is_err());
    }

    #[test]
    fn split_adjudication_groups_supports_deletable_text_container_and_adjacent_blocks() {
        let mut current = snapshot();
        let template = current.blocks[0].clone();
        current.blocks = vec![
            AgentEditableBlock {
                block_id: Some("h-1".into()),
                block_index: 0,
                node_type: Some("heading".into()),
                role: "content".into(),
                parent_block_id: None,
                depth: 0,
                capabilities: vec!["replace_node".into(), "style_ops".into(), "delete_node".into()],
                node_json: serde_json::json!({"type": "heading", "attrs": {"blockId": "h-1", "level": 2}, "content": [{"type": "text", "text": "6 决议"}]}),
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("ol-1".into()),
                block_index: 1,
                node_type: Some("orderedList".into()),
                role: "container".into(),
                parent_block_id: None,
                depth: 0,
                capabilities: vec!["delete_node".into()],
                node_json: serde_json::json!({
                    "type": "orderedList",
                    "attrs": {"blockId": "ol-1"},
                    "content": [
                        {"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "A"}]}]},
                        {"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "B"}]}]}
                    ]
                }),
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("li-1".into()),
                block_index: 2,
                node_type: Some("listItem".into()),
                role: "container".into(),
                parent_block_id: Some("ol-1".into()),
                depth: 1,
                capabilities: vec![],
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("li-p-1".into()),
                block_index: 3,
                node_type: Some("paragraph".into()),
                role: "content".into(),
                parent_block_id: Some("li-1".into()),
                depth: 2,
                capabilities: vec!["replace_node".into(), "style_ops".into(), "delete_node".into()],
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("li-2".into()),
                block_index: 4,
                node_type: Some("listItem".into()),
                role: "container".into(),
                parent_block_id: Some("ol-1".into()),
                depth: 1,
                capabilities: vec![],
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("li-p-2".into()),
                block_index: 5,
                node_type: Some("paragraph".into()),
                role: "content".into(),
                parent_block_id: Some("li-2".into()),
                depth: 2,
                capabilities: vec!["replace_node".into(), "style_ops".into(), "delete_node".into()],
                ..template.clone()
            },
            AgentEditableBlock {
                block_id: Some("p-tail".into()),
                block_index: 6,
                node_type: Some("paragraph".into()),
                role: "content".into(),
                parent_block_id: None,
                depth: 0,
                capabilities: vec!["replace_node".into(), "style_ops".into(), "delete_node".into()],
                node_json: serde_json::json!({"type": "paragraph", "attrs": {"blockId": "p-tail"}, "content": [{"type": "text", "text": "尾段"}]}),
                ..template.clone()
            },
        ];

        // 1. 连续删除 heading + orderedList + tail paragraph 同组应合并为 1 张卡
        let req = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [
                {"op": "delete_node", "blockId": "h-1", "expectedNodeType": "heading", "adjudicationGroup": "s6"},
                {"op": "delete_node", "blockId": "ol-1", "expectedNodeType": "orderedList", "adjudicationGroup": "s6"},
                {"op": "delete_node", "blockId": "p-tail", "expectedNodeType": "paragraph", "adjudicationGroup": "s6"}
            ]
        });
        let payload = validate_and_build(&req, &current).unwrap();
        let groups = split_adjudication_groups(&payload, &current).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].operations.len(), 3);

        // 2. V2 拆门禁 #5: 跳过中间 orderedList 把 h-1 和 p-tail 放同组，自动拆分为 2 个独立连续组
        let skipped = serde_json::json!({
            "base": {"sessionVersion": 7, "contentHash": "base-hash"},
            "operations": [
                {"op": "delete_node", "blockId": "h-1", "expectedNodeType": "heading", "adjudicationGroup": "s6"},
                {"op": "delete_node", "blockId": "p-tail", "expectedNodeType": "paragraph", "adjudicationGroup": "s6"}
            ]
        });
        let skipped_payload = validate_and_build(&skipped, &current).unwrap();
        let split_groups = split_adjudication_groups(&skipped_payload, &current).unwrap();
        assert_eq!(split_groups.len(), 2);
        assert_eq!(split_groups[0].operations[0].block_id, "h-1");
        assert_eq!(split_groups[1].operations[0].block_id, "p-tail");
    }

    #[test]
    fn delete_node_validates_fingerprint_and_node_type_and_backfills_canonical_anchor() {
        let mut current = snapshot();
        current.blocks[0].capabilities = vec!["delete_node".into()];

        // 1. 传入过期 fingerprint → AG_BLOCK_OPERATION_BASE_STALE
        let stale_fp = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1",
                    "fingerprint": "stale-fp",
                    "expectedNodeType": "paragraph"
                }]
            }),
            &current,
        )
        .unwrap_err();
        assert_eq!(stale_fp.code, "AG_BLOCK_OPERATION_BASE_STALE");

        // 2. 传入不匹配的 expectedNodeType → AG_BLOCK_OPERATION_BASE_STALE
        let wrong_type = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1",
                    "expectedNodeType": "heading"
                }]
            }),
            &current,
        )
        .unwrap_err();
        assert_eq!(wrong_type.code, "AG_BLOCK_OPERATION_BASE_STALE");

        // 3. 省略 fingerprint 时回填当前目标块的真实 fingerprint
        let ok = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "delete_node",
                    "blockId": "p-1"
                }]
            }),
            &current,
        )
        .unwrap();
        assert_eq!(ok.operations[0].fingerprint, "block-v1-abc");
        assert_eq!(ok.operations[0].expected_node_type, "paragraph");
    }

    // covers: BR-AG-DATA-012
    #[test]
    fn unique_fingerprint_relocates_drifted_block_id_and_ambiguous_fails_closed() {
        let mut current = snapshot();
        let mut drifted_attrs = current.blocks[0].node_json["attrs"].clone();
        drifted_attrs["blockId"] = serde_json::json!("drifted-p-99");
        // 1. 唯一指纹命中：模型传入漂移的 blockId，自动重定位到真实 p-1 并规范化 afterNode.attrs.blockId
        let relocated = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "replace_node",
                    "blockId": "drifted-p-99",
                    "fingerprint": "block-v1-abc",
                    "expectedNodeType": "paragraph",
                    "afterNode": {
                        "type": "paragraph",
                        "attrs": drifted_attrs,
                        "content": [{"type": "text", "text": "重定位后的新内容"}]
                    }
                }]
            }),
            &current,
        )
        .unwrap();
        assert_eq!(relocated.operations[0].block_id, "p-1");
        assert_eq!(
            relocated.operations[0].after_node["attrs"]["blockId"],
            "p-1"
        );

        // 2. 多处相同指纹：必须 fail-closed 报 AG_ANCHOR_LOST，绝不模糊猜测
        let mut dup = current.blocks[0].clone();
        dup.block_id = Some("p-dup".to_string());
        current.blocks.push(dup);
        let err = validate_and_build(
            &serde_json::json!({
                "base": {"sessionVersion": 7, "contentHash": "base-hash"},
                "operations": [{
                    "op": "replace_node",
                    "blockId": "drifted-p-99",
                    "fingerprint": "block-v1-abc",
                    "expectedNodeType": "paragraph",
                    "afterNode": {
                        "type": "paragraph",
                        "attrs": {"blockId": "drifted-p-99"},
                        "content": [{"type": "text", "text": "歧义不得落位"}]
                    }
                }]
            }),
            &current,
        )
        .unwrap_err();
        assert_eq!(err.code, "AG_ANCHOR_LOST");
        assert!(err.message.contains("多处相同 fingerprint"));
    }

    #[test]
    fn phase2a_insert_table_supports_rectangular_plain_table_and_assigns_ids() {
        let current = snapshot();
        let valid = validate_and_build(
            &serde_json::json!({
                "base": { "sessionVersion": 7, "contentHash": "base-hash" },
                "operations": [{
                    "op": "append",
                    "afterNode": {
                        "type": "table",
                        "attrs": {},
                        "content": [
                            {
                                "type": "tableRow",
                                "content": [
                                    { "type": "tableHeader", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "模块" }] }] },
                                    { "type": "tableHeader", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "状态" }] }] }
                                ]
                            },
                            {
                                "type": "tableRow",
                                "content": [
                                    { "type": "tableCell", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "DOCX2" }] }] },
                                    { "type": "tableCell", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "通过" }] }] }
                                ]
                            }
                        ]
                    }
                }]
            }),
            &current,
        )
        .unwrap();
        let table = &valid.operations[0].after_node;
        assert_eq!(table["type"], "table");
        assert!(table["attrs"]["blockId"].as_str().is_some_and(|s| s.starts_with("new_block_")));
        assert!(table["attrs"]["tableId"].as_str().is_some_and(|s| s.starts_with("tbl_")));

        // 不规则列数必须拒绝
        let ragged = validate_and_build(
            &serde_json::json!({
                "base": { "sessionVersion": 7, "contentHash": "base-hash" },
                "operations": [{
                    "op": "append",
                    "afterNode": {
                        "type": "table",
                        "attrs": {},
                        "content": [
                            { "type": "tableRow", "content": [{ "type": "tableCell", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "A" }] }] }] },
                            { "type": "tableRow", "content": [
                                { "type": "tableCell", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "B" }] }] },
                                { "type": "tableCell", "attrs": {}, "content": [{ "type": "paragraph", "attrs": {}, "content": [{ "type": "text", "text": "C" }] }] }
                            ] }
                        ]
                    }
                }]
            }),
            &current,
        );
        assert!(ragged.is_err());
    }
}
