//! W5 · 标准 XLSX 可编辑工作簿代理会话读与提案工具（AG-TOOL / BR-AG-DATA-017）
//!
//! 承接 `REQ-AG-018` / `BR-AG-DATA-017` 与 `SYS-I-P-05`：
//! - 与既有只读工具 `spreadsheet_tools.rs`（`BR-AG-DATA-014`）职责分离：
//!   本模块面向**已授权的可编辑标准 XLSX 工作簿会话**，读取包含未保存手工编辑的实时状态，
//!   并通过 `de::xlsx_diff::stage_agent_proposal_tx` 落入 `ed::xlsx_session` 真 `logical_state_preview` 草稿层，
//!   同时向模型回传不含全量 `patches` 的瘦身 `XlsxProposalReceipt`；
//! - 严格校验 `ExplicitEditTargetSet` 授权与 `.binder/xlsx_manifest.json` 可编辑产物身份，
//!   遇到只读原件直接拒绝并提示用户先创建可编辑副本；
//! - 禁止代理直写文件，回执明确区分 `draft_pending`、`accepted_awaiting_save` 与 `persisted`。

use crate::ag::blocks::AgentReadContext;
use crate::de::xlsx_diff::{stage_agent_proposal_tx, XlsxProposal, XlsxProposalReceipt};
use crate::doc::native_xlsx::{XlsxCellPatch, DEFAULT_MAX_READ_CELLS};
use crate::ed::xlsx_session::{
    open_or_get_session, read_range_with_session, ProposalTraceMeta, XlsxAffectedCell,
    XlsxJournalOp, XlsxLinterDiagnostic,
};
use crate::ipc::IpcError;
use std::collections::HashSet;

/// 单批代理工作簿提案最大逻辑操作数预算。
pub const MAX_AGENT_XLSX_OPS_PER_BATCH: usize = 500;
/// 单批代理工作簿提案展开后的最大单元格总数上限（含 `apply_style_range` 矩形展开）。
pub const MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH: usize = 10_000;

/// M4-WP4.1 · 归一化 `set_value` 的 `value` 字段：
/// 保持原生 `{kind, value}` 完整兼容，同时接受自然 JSON 标量（string/number/bool/null）
/// 与 `{type, value}` 常见别名，消除模型首轮因猜标签格式浪费多轮试错。
fn normalize_xlsx_set_value_item(item: &serde_json::Value) -> serde_json::Value {
    let Some(obj) = item.as_object() else {
        return item.clone();
    };
    if obj.get("op").and_then(|v| v.as_str()) != Some("set_value") {
        return item.clone();
    }
    let Some(val) = obj.get("value") else {
        return item.clone();
    };
    let normalized_val = match val {
        serde_json::Value::String(s) => serde_json::json!({ "kind": "text", "value": s }),
        serde_json::Value::Number(n) => match n.as_f64().filter(|f| f.is_finite()) {
            Some(f) => serde_json::json!({ "kind": "number", "value": f }),
            None => return item.clone(),
        },
        serde_json::Value::Bool(b) => serde_json::json!({ "kind": "bool", "value": b }),
        serde_json::Value::Null => serde_json::json!({ "kind": "empty" }),
        serde_json::Value::Object(vobj) if !vobj.contains_key("kind") => {
            let Some(ty) = vobj.get("type").and_then(|v| v.as_str()) else {
                return item.clone();
            };
            let mapped_kind = match ty.trim().to_ascii_lowercase().as_str() {
                "text" | "string" | "str" => "text",
                "number" | "num" | "float" | "int" | "integer" => "number",
                "bool" | "boolean" => "bool",
                "empty" | "null" => "empty",
                "error" => "error",
                _ => return item.clone(),
            };
            if mapped_kind == "empty" {
                serde_json::json!({ "kind": "empty" })
            } else if let Some(inner) = vobj.get("value") {
                serde_json::json!({ "kind": mapped_kind, "value": inner })
            } else {
                return item.clone();
            }
        }
        _ => return item.clone(),
    };
    let mut cloned = obj.clone();
    cloned.insert("value".to_string(), normalized_val);
    serde_json::Value::Object(cloned)
}

/// M4-WP4.1 · 归一化 `stylePatch` 常见别名与裸 6 位十六进制色值：
/// 将工具 Schema 文档中声明的 `color`/`fontName`/`align`/`verticalAlign` 无损映射到
/// `XlsxStylePatch` 的规范字段（`textColor`/`fontFamily`/`hAlign`/`vAlign`），并补齐 `#RRGGBB`。
fn normalize_style_patch_value(raw: serde_json::Value) -> serde_json::Value {
    let serde_json::Value::Object(mut obj) = raw else {
        return raw;
    };
    for (alias, canonical) in [
        ("color", "textColor"),
        ("fontName", "fontFamily"),
        ("align", "hAlign"),
        ("verticalAlign", "vAlign"),
    ] {
        if !obj.contains_key(canonical) {
            if let Some(val) = obj.remove(alias) {
                obj.insert(canonical.to_string(), val);
            }
        }
    }
    for color_key in ["textColor", "bgColor", "borderColor"] {
        if let Some(serde_json::Value::String(hex)) = obj.get(color_key).cloned() {
            let trimmed = hex.trim();
            if trimmed.len() == 6 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
                obj.insert(
                    color_key.to_string(),
                    serde_json::Value::String(format!("#{}", trimmed.to_ascii_uppercase())),
                );
            }
        }
    }
    serde_json::Value::Object(obj)
}

fn resolve_workspace_rel(ctx: &AgentReadContext, raw_path: &str) -> Result<String, IpcError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "缺少工作簿路径 path",
            false,
            false,
        ));
    }
    let abs = crate::workspace::resolve_in_workspace(ctx.root(), trimmed)?;
    let rel = abs
        .strip_prefix(ctx.root())
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .map_err(|_| IpcError::new("WS_PATH_OUT_OF_BOUNDS", "路径越出工作区边界", false, false))?;
    if !rel.to_ascii_lowercase().ends_with(".xlsx") {
        return Err(IpcError::new(
            "AG_XLSX_UNSUPPORTED_EXT",
            "可编辑工作簿工具仅支持标准 .xlsx 文件",
            false,
            false,
        ));
    }
    Ok(rel)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-301
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=AgentReadContextWorkspaceIdAndEditableXlsxPath | out=XlsxSessionOverviewJsonWithStableSheetIds | effect=fs,memory | does_not=modifyWorkbookOrOpenReadOnlyOriginal
 */
/// 读取可编辑工作簿会话概览（稳定 `sheetId`、工作表名、合并区、保护标记、当前 `revision` 与待裁决提案摘要）。
pub fn exec_read_workbook_session_overview(
    ctx: &AgentReadContext,
    workspace_id: &str,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let raw_path = args
        .get("path")
        .or_else(|| args.get("relPath"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rel = resolve_workspace_rel(ctx, raw_path)?;
    let snap = open_or_get_session(ctx.root(), workspace_id, &rel, false, false)?;
    let mut val = serde_json::to_value(&snap).map_err(|e| {
        IpcError::new("AG_XLSX_SERIALIZE_FAILED", &format!("序列化概览失败: {e}"), false, false)
    })?;
    let pending: Vec<serde_json::Value> = crate::de::xlsx_diff::list_xlsx_proposals(workspace_id, &rel)
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p.state == crate::de::xlsx_diff::XlsxProposalState::Pending)
        .map(|p| {
            serde_json::json!({
                "planId": p.plan_id,
                "summary": p.summary,
                "targetRangeA1": p.target_range_a1,
                "affectedCount": p.affected_count,
                "stage": p.stage,
            })
        })
        .collect();
    if let Some(obj) = val.as_object_mut() {
        obj.insert("pendingProposalCount".to_string(), serde_json::json!(pending.len()));
        obj.insert("pendingProposals".to_string(), serde_json::Value::Array(pending));
    }
    serde_json::to_string(&val).map_err(|e| {
        IpcError::new("AG_XLSX_SERIALIZE_FAILED", &format!("序列化概览失败: {e}"), false, false)
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-302
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=AgentReadContextWorkspaceIdSheetIdAndBoundedRect | out=MergedSessionRangeJsonIncludingUnsavedManualEdits | effect=fs,memory | does_not=modifyWorkbookOrAdvanceRevision
 */
/// 按稳定 `sheetId` 与矩形范围读取可编辑工作簿会话（含未保存手工编辑与 W4 公式求值结果）。
pub fn exec_read_workbook_session_range(
    ctx: &AgentReadContext,
    workspace_id: &str,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let raw_path = args
        .get("path")
        .or_else(|| args.get("relPath"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rel = resolve_workspace_rel(ctx, raw_path)?;
    let sheet_id = args
        .get("sheetId")
        .or_else(|| args.get("sheet_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            IpcError::new(
                "AG_TOOL_ARG",
                "缺少稳定工作表标识 sheetId（请先调用 read_workbook_session_overview 获取）",
                false,
                false,
            )
        })?;
    let start_row = args.get("startRow").or_else(|| args.get("start_row")).and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_row = args.get("endRow").or_else(|| args.get("end_row")).and_then(|v| v.as_u64()).unwrap_or(start_row as u64 + 100) as u32;
    let start_col = args.get("startCol").or_else(|| args.get("start_col")).and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_col = args.get("endCol").or_else(|| args.get("end_col")).and_then(|v| v.as_u64()).unwrap_or(start_col as u64 + 30) as u32;
    let max_cells = args
        .get("maxCells")
        .and_then(|v| v.as_u64())
        .unwrap_or(DEFAULT_MAX_READ_CELLS as u64) as usize;

    let _ = open_or_get_session(ctx.root(), workspace_id, &rel, false, false)?;
    let (range, revision) = read_range_with_session(
        ctx.root(),
        workspace_id,
        &rel,
        sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        max_cells,
    )?;
    Ok(serde_json::json!({
        "relPath": rel,
        "revision": revision,
        "range": range,
    })
    .to_string())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-EFFECT-AG-AG-TOOL-303
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * boundary: in=AgentReadContextAuthorizedTargetsAndWorkbookOpsBatch | out=PendingXlsxProposalReceiptWithVerifiedSamples | effect=memory | does_not=writeDiskOrBypassAuthorizationOrMutateOriginal
 */
/// 提交工作簿类型化编辑提案（`propose_workbook_ops`，BR-AG-DATA-017）：
/// - 校验显式授权目标集（`authorized_targets`）；
/// - 校验预算上限（`<= 500` 逻辑操作 / `<= 10,000` 展开格）与操作合法性；
/// - 经 `de::xlsx_diff::stage_agent_proposal_tx` 原子落入真 `logical_state_preview` 草稿层，
///   返回纯净 `camelCase` 瘦身回执（零 `patches` 膨胀），绝不直写磁盘。
pub fn exec_propose_workbook_ops(
    ctx: &AgentReadContext,
    workspace_id: &str,
    authorized_targets: &HashSet<String>,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    exec_propose_workbook_ops_with_trace(
        ctx,
        workspace_id,
        authorized_targets,
        args,
        ProposalTraceMeta::default(),
    )
    .map(|(json_str, _, _, _)| json_str)
}

/// WP-1.4b：带会话/回合/任务归属元数据的 `propose_workbook_ops` 入口，供 `turn_tool_dispatch`
/// 透传 `chat_session_id` / `turn_id` / `task_run_id` 并取得结构化 `XlsxProposalReceipt` 与 `affected_cells`。
pub fn exec_propose_workbook_ops_with_trace(
    ctx: &AgentReadContext,
    workspace_id: &str,
    authorized_targets: &HashSet<String>,
    args: &serde_json::Value,
    mut trace_meta: ProposalTraceMeta,
) -> Result<(String, XlsxProposal, XlsxProposalReceipt, Vec<XlsxAffectedCell>), IpcError> {
    let raw_path = args
        .get("path")
        .or_else(|| args.get("relPath"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rel = resolve_workspace_rel(ctx, raw_path)?;
    if !authorized_targets.contains(&rel) {
        return Err(IpcError::new(
            "AG_EDIT_TARGET_UNAUTHORIZED",
            &format!(
                "目标工作簿 `{rel}` 不是当前活跃文档，也未在本回合被用户显式提及或附带，拒绝生成修改提案；请先在对话中明确指定该文件"
            ),
            false,
            false,
        ));
    }
    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("工作簿单元格修改建议");

    let ops_val = args
        .get("operations")
        .or_else(|| args.get("patches"))
        .cloned()
        .ok_or_else(|| {
            IpcError::new("AG_TOOL_ARG", "缺少 operations 单元格操作数组", false, false)
        })?;
    let ops_arr = ops_val.as_array().ok_or_else(|| {
        IpcError::new("AG_TOOL_ARG", "operations 必须是 JSON 数组", false, false)
    })?;
    if ops_arr.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "operations 不能为空",
            false,
            false,
        ));
    }
    if ops_arr.len() > MAX_AGENT_XLSX_OPS_PER_BATCH {
        return Err(IpcError::new(
            "AG_XLSX_BATCH_BUDGET_EXCEEDED",
            &format!(
                "单批逻辑操作数 {} 超出上限 {}",
                ops_arr.len(),
                MAX_AGENT_XLSX_OPS_PER_BATCH
            ),
            false,
            false,
        ));
    }
    let patches = compile_cell_operations(ctx, workspace_id, &rel, ops_arr)?;

    if trace_meta.summary.trim().is_empty() {
        trace_meta.summary = summary.to_string();
    }
    let (proposal, receipt, affected_cells) = stage_agent_proposal_tx(
        ctx.root(),
        workspace_id,
        &rel,
        None,
        vec![XlsxJournalOp::CellPatches {
            patches,
            inverse_patches: Vec::new(),
        }],
        trace_meta,
    )?;

    finalize_staged_proposal("propose_workbook_ops", proposal, receipt, affected_cells)
}



/// 把既有单元格/样式操作数组编译为 `XlsxCellPatch`（`propose_workbook_ops` 与 `xlsx_edit` 共用）。
fn compile_cell_operations(
    ctx: &AgentReadContext,
    workspace_id: &str,
    rel: &str,
    ops_arr: &[serde_json::Value],
) -> Result<Vec<XlsxCellPatch>, IpcError> {
    let mut patches: Vec<XlsxCellPatch> = Vec::with_capacity(ops_arr.len());
    for item in ops_arr {
        let op_name = item.get("op").and_then(|v| v.as_str());
        if op_name == Some("apply_style") {
            let sheet_id = item
                .get("sheetId")
                .or_else(|| item.get("sheet_id"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "apply_style 缺少 sheetId", false, false))?;
            let row = item
                .get("row")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "apply_style 缺少 row", false, false))?
                as u32;
            let col = item
                .get("col")
                .and_then(|v| v.as_u64())
                .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "apply_style 缺少 col", false, false))?
                as u32;
            let style_patch_val = item
                .get("stylePatch")
                .or_else(|| item.get("style_patch"))
                .cloned()
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style 缺少 stylePatch", false, false)
                })?;
            let style_patch: crate::doc::xlsx_styles::XlsxStylePatch =
                serde_json::from_value(normalize_style_patch_value(style_patch_val)).map_err(
                    |e| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            &format!("stylePatch 解析失败: {e}"),
                            false,
                            false,
                        )
                    },
                )?;
            let si = crate::ed::xlsx_session::resolve_style_index_for_patch(
                ctx.root(),
                workspace_id,
                &rel,
                sheet_id,
                row,
                col,
                &style_patch,
            )?;
            patches.push(XlsxCellPatch {
                sheet_id: sheet_id.to_string(),
                row,
                col,
                action: crate::doc::native_xlsx::XlsxCellPatchOp::SetStyle { style_index: si },
            });
        } else if op_name == Some("apply_style_range") {
            let sheet_id = item
                .get("sheetId")
                .or_else(|| item.get("sheet_id"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style_range 缺少 sheetId", false, false)
                })?;
            let start_row = item
                .get("startRow")
                .or_else(|| item.get("start_row"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style_range 缺少 startRow", false, false)
                })? as u32;
            let end_row = item
                .get("endRow")
                .or_else(|| item.get("end_row"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style_range 缺少 endRow", false, false)
                })? as u32;
            let start_col = item
                .get("startCol")
                .or_else(|| item.get("start_col"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style_range 缺少 startCol", false, false)
                })? as u32;
            let end_col = item
                .get("endCol")
                .or_else(|| item.get("end_col"))
                .and_then(|v| v.as_u64())
                .ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "apply_style_range 缺少 endCol", false, false)
                })? as u32;
            let r0 = start_row.min(end_row);
            let r1 = start_row.max(end_row);
            let c0 = start_col.min(end_col);
            let c1 = start_col.max(end_col);
            if r1 >= crate::doc::native_xlsx::MAX_XLSX_ROWS
                || c1 >= crate::doc::native_xlsx::MAX_XLSX_COLS
            {
                return Err(IpcError::new(
                    "DOC_XLSX_COORD_OUT_OF_BOUNDS",
                    &format!("apply_style_range 坐标越界: ({r0}..={r1}, {c0}..={c1})"),
                    false,
                    false,
                ));
            }
            let range_cells = ((r1 - r0 + 1) as usize).saturating_mul((c1 - c0 + 1) as usize);
            if patches.len().saturating_add(range_cells) > MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH
            {
                return Err(IpcError::new(
                    "AG_XLSX_BATCH_BUDGET_EXCEEDED",
                    &format!(
                        "展开后单元格总数 {} 超出单批上限 {}",
                        patches.len().saturating_add(range_cells),
                        MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH
                    ),
                    false,
                    false,
                ));
            }
            let style_patch_val = item
                .get("stylePatch")
                .or_else(|| item.get("style_patch"))
                .cloned()
                .ok_or_else(|| {
                    IpcError::new(
                        "AG_TOOL_ARG",
                        "apply_style_range 缺少 stylePatch",
                        false,
                        false,
                    )
                })?;
            let style_patch: crate::doc::xlsx_styles::XlsxStylePatch =
                serde_json::from_value(normalize_style_patch_value(style_patch_val)).map_err(
                    |e| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            &format!("stylePatch 解析失败: {e}"),
                            false,
                            false,
                        )
                    },
                )?;
            for r in r0..=r1 {
                for c in c0..=c1 {
                    let si = crate::ed::xlsx_session::resolve_style_index_for_patch(
                        ctx.root(),
                        workspace_id,
                        &rel,
                        sheet_id,
                        r,
                        c,
                        &style_patch,
                    )?;
                    patches.push(XlsxCellPatch {
                        sheet_id: sheet_id.to_string(),
                        row: r,
                        col: c,
                        action: crate::doc::native_xlsx::XlsxCellPatchOp::SetStyle {
                            style_index: si,
                        },
                    });
                }
            }
        } else {
            let normalized = normalize_xlsx_set_value_item(item);
            let p: XlsxCellPatch = serde_json::from_value(normalized).map_err(|e| {
                IpcError::new("AG_TOOL_ARG", &format!("工作簿操作载荷解析失败: {e}"), false, false)
            })?;
            patches.push(p);
        }
    }
    if patches.len() > MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH {
        return Err(IpcError::new(
            "AG_XLSX_BATCH_BUDGET_EXCEEDED",
            &format!(
                "展开后单元格总数 {} 超出单批上限 {}",
                patches.len(),
                MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH
            ),
            false,
            false,
        ));
    }

    Ok(patches)
}

/// 统一收口：草稿提案落库后的宿主诊断投影、telemetry 与瘦身回执序列化（xlsx_edit / propose_workbook_ops 共用）。
fn finalize_staged_proposal(
    tool_name: &str,
    proposal: XlsxProposal,
    mut receipt: XlsxProposalReceipt,
    affected_cells: Vec<XlsxAffectedCell>,
) -> Result<(String, XlsxProposal, XlsxProposalReceipt, Vec<XlsxAffectedCell>), IpcError> {
    let mut host_diags_v1: Vec<super::turn_proposal_projection::HostDiagnosticV1> = receipt
        .host_diagnostics
        .diagnostics
        .iter()
        .map(|d| super::turn_proposal_projection::HostDiagnosticV1 {
            code: d.code.clone(),
            severity: if d.severity == "warning" {
                "warning"
            } else {
                "error"
            },
            location: Some(d.location.clone()),
            message: d.message.clone(),
            auto_fixable: true,
        })
        .collect();
    let mut seen_diag: HashSet<(String, String)> = host_diags_v1
        .iter()
        .map(|d| (d.code.clone(), d.location.clone().unwrap_or_default()))
        .collect();
    for extra in inspect_xlsx_proposal_diagnostics(&proposal) {
        let key = (extra.code.clone(), extra.location.clone().unwrap_or_default());
        if seen_diag.insert(key) {
            if extra.severity == "error" {
                receipt.host_diagnostics.error_count += 1;
            } else {
                receipt.host_diagnostics.warning_count += 1;
            }
            receipt.host_diagnostics.diagnostics.push(XlsxLinterDiagnostic {
                code: extra.code.clone(),
                severity: extra.severity.to_string(),
                location: extra.location.clone().unwrap_or_default(),
                message: extra.message.clone(),
            });
            host_diags_v1.push(extra);
        }
    }
    receipt.needs_self_heal = receipt.host_diagnostics.error_count > 0;

    super::turn_proposal_projection::emit_host_diagnostics_telemetry(
        tool_name,
        &host_diags_v1,
    );
    let diag_hint = super::turn_proposal_projection::host_diagnostics_error_hint(&host_diags_v1);
    let mut receipt_val = serde_json::to_value(&receipt).map_err(|e| {
        IpcError::new(
            "AG_XLSX_SERIALIZE_FAILED",
            &format!("序列化工作簿提案回执失败: {e}"),
            false,
            false,
        )
    })?;
    if let Some(obj) = receipt_val.as_object_mut() {
        obj.insert("status".to_string(), serde_json::json!("draft_pending"));
        obj.insert("persisted".to_string(), serde_json::json!(false));
        obj.insert("summary".to_string(), serde_json::json!(proposal.summary));
        if let Some(hint) = diag_hint {
            obj.insert("diagnosticHint".to_string(), serde_json::Value::String(hint));
        }
    }
    Ok((receipt_val.to_string(), proposal, receipt, affected_cells))
}

const EXCEL_FORMULA_ERROR_TOKENS: &[&str] = &[
    "#REF!",
    "#NAME?",
    "#DIV/0!",
    "#VALUE!",
    "#N/A",
    "#NUM!",
    "#NULL!",
    "#CALC!",
    "#SPILL!",
];

/// M2-WP2.3 · 扫描工作簿隔离试算样本中的公式求值错误与循环引用，生成统一 `hostDiagnostics[]`。
pub(crate) fn inspect_xlsx_proposal_diagnostics(
    proposal: &crate::de::xlsx_diff::XlsxProposal,
) -> Vec<super::turn_proposal_projection::HostDiagnosticV1> {
    use super::turn_proposal_projection::HostDiagnosticV1;
    use crate::doc::native_xlsx::{FormulaCacheState, XlsxCellValue};

    let mut out = Vec::new();
    for sample in &proposal.samples {
        let loc = format!("{}!{}", proposal.sheet_name, sample.address);
        match &sample.after_value {
            XlsxCellValue::Error(err_code) => {
                out.push(HostDiagnosticV1 {
                    code: "XLSX_FORMULA_ERROR".to_string(),
                    severity: "error",
                    location: Some(loc),
                    message: format!(
                        "单元格公式{}求值返回错误 `{err_code}`，请修正引用或除零条件后重新提交",
                        sample
                            .after_formula
                            .as_deref()
                            .map(|f| format!(" `{f}` "))
                            .unwrap_or_else(|| " ".to_string())
                    ),
                    auto_fixable: true,
                });
            }
            XlsxCellValue::Text(t)
                if EXCEL_FORMULA_ERROR_TOKENS
                    .iter()
                    .any(|tok| t.trim().eq_ignore_ascii_case(tok)) =>
            {
                out.push(HostDiagnosticV1 {
                    code: "XLSX_FORMULA_ERROR".to_string(),
                    severity: "error",
                    location: Some(loc),
                    message: format!("单元格结果为公式错误标记 `{}`，请修正后重新提交", t.trim()),
                    auto_fixable: true,
                });
            }
            _ if sample.after_cache_state == Some(FormulaCacheState::Error) => {
                out.push(HostDiagnosticV1 {
                    code: "XLSX_FORMULA_ERROR".to_string(),
                    severity: "error",
                    location: Some(loc),
                    message: format!(
                        "公式 `{}` 试算失败（存在语法错误或循环引用），请修正后重新提交",
                        sample.after_formula.as_deref().unwrap_or("")
                    ),
                    auto_fixable: true,
                });
            }
            _ => {}
        }
    }
    out
}

/// WP-3.1b · `xlsx_edit` 工具 schema：统一 XLSX UDE 编辑入口（0-based + 稳定 sheetId）。
pub fn xlsx_edit_definition_json() -> serde_json::Value {
    serde_json::json!({
        "type": "function",
        "function": {
            "name": "xlsx_edit",
            "description": "对可编辑标准 XLSX 工作簿提交单事务跨表编辑批次（先落真 logical_state_preview 草稿层 + 单张 DiffCard，绝不直写磁盘）。0-based 行列 + 稳定 sheetId，支持 cell.set_values / cell.set_formulas / cell.clear / style.apply_range / merge.set / layout.set_dimensions / layout.freeze / layout.hide / filter.set_range / chart.upsert / chart.delete / cf.upsert / cf.delete / validation.upsert / validation.delete / page.set_setup / data.replace / data.sort / data.dedupe；工作表结构变更（sheet.add/rename/delete/duplicate）请改用 invoke_action workbook.manage_sheet（S1 独立确认），layout.auto_fit 属前端 Ribbon。只读原件会被拒绝，需先创建 *.draft.xlsx，可用 xlsx_op_catalog 查询算子可用性。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": { "type": "string", "description": "可编辑工作簿相对路径" },
                    "summary": { "type": "string", "description": "中文变更摘要，供 DiffCard 呈现" },
                    "operations": {
                        "type": "array",
                        "minItems": 1,
                        "description": "编辑算子数组（0-based，单批 ≤500 算子 / 展开 ≤10000 格）：cell.set_values({sheetId,startRow,startCol,values})、cell.set_formulas({sheetId,startRow,startCol,formulas})、cell.clear({sheetId,range})、style.apply_range({sheetId,range,patch})、merge.set({sheetId,range,merge})、layout.set_dimensions({sheetId,colWidths,rowHeights})、layout.freeze({sheetId,rows,cols})、layout.hide({sheetId,rows?,cols?})、filter.set_range({sheetId,range})、chart.upsert({sheetId,chart})、chart.delete({sheetId,chartId})、cf.upsert({sheetId,rule})、cf.delete({sheetId,sqref})、validation.upsert({sheetId,sqref,options})、validation.delete({sheetId,sqref})、page.set_setup({sheetId,setup})、data.replace({sheetId,query,replacement})、data.sort({sheetId,range,keys,hasHeader})、data.dedupe({sheetId,range,hasHeader})。",
                        "items": { "type": "object" }
                    }
                },
                "required": ["relPath", "summary", "operations"],
                "additionalProperties": false
            }
        }
    })
}

const XLSX_EDIT_MAX_CELLS: usize = 10_000;
const XLSX_EDIT_MAX_OPS: usize = 500;

fn edit_arg_str<'a>(item: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    item.get(key).and_then(|value| value.as_str()).map(str::trim).filter(|value| !value.is_empty())
}

fn edit_arg_u32(item: &serde_json::Value, key: &str) -> Result<u32, IpcError> {
    item.get(key)
        .and_then(|value| value.as_u64())
        .map(|value| value.min(u32::MAX as u64) as u32)
        .ok_or_else(|| {
            IpcError::new(
                "AG_TOOL_ARG",
                &format!("xlsx_edit 算子缺少整数参数 {key}"),
                false,
                false,
            )
        })
}

fn edit_range(item: &serde_json::Value) -> Result<(u32, u32, u32, u32), IpcError> {
    let range = item.get("range").ok_or_else(|| {
        IpcError::new("AG_TOOL_ARG", "xlsx_edit 算子缺少 range", false, false)
    })?;
    let start_row = edit_arg_u32(range, "startRow")?;
    let end_row = edit_arg_u32(range, "endRow")?.max(start_row);
    let start_col = edit_arg_u32(range, "startCol")?;
    let end_col = edit_arg_u32(range, "endCol")?.max(start_col);
    Ok((start_row, end_row, start_col, end_col))
}

/// 把 `xlsx_edit` 的算子拆分为「单元格类」与「结构/对象类」两组，并翻译单元格类词汇。
/// 纯函数（不读会话），便于单测与预算校验；样式按矩形展开为 `apply_style_range`（既有编译器再解析样式）。
pub fn split_xlsx_edit_operations(
    operations: &[serde_json::Value],
) -> Result<(Vec<serde_json::Value>, Vec<serde_json::Value>), IpcError> {
    if operations.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "xlsx_edit 的 operations 不能为空",
            false,
            false,
        ));
    }
    if operations.len() > XLSX_EDIT_MAX_OPS {
        return Err(IpcError::new(
            "AG_XLSX_BATCH_BUDGET_EXCEEDED",
            &format!("单批逻辑操作数 {} 超出上限 {XLSX_EDIT_MAX_OPS}", operations.len()),
            false,
            false,
        ));
    }
    let mut translated: Vec<serde_json::Value> = Vec::new();
    let mut structural: Vec<serde_json::Value> = Vec::new();
    let mut expanded_cells: usize = 0;
    for item in operations {
        let op = item
            .get("op")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .trim();
        let sheet_id = edit_arg_str(item, "sheetId").ok_or_else(|| {
            IpcError::new(
                "AG_TOOL_ARG",
                &format!("xlsx_edit 算子 `{op}` 缺少 sheetId（稳定工作表 id）"),
                false,
                false,
            )
        })?;
        match op {
            "cell.set_values" => {
                let start_row = edit_arg_u32(item, "startRow")?;
                let start_col = edit_arg_u32(item, "startCol")?;
                let rows = item
                    .get("values")
                    .and_then(|value| value.as_array())
                    .ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "cell.set_values 缺少 values 二维数组", false, false)
                    })?;
                for (row_offset, row) in rows.iter().enumerate() {
                    let cells = row.as_array().ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "cell.set_values 的 values 必须是二维数组", false, false)
                    })?;
                    for (col_offset, value) in cells.iter().enumerate() {
                        expanded_cells += 1;
                        translated.push(serde_json::json!({
                            "op": "set_value",
                            "sheetId": sheet_id,
                            "row": start_row as usize + row_offset,
                            "col": start_col as usize + col_offset,
                            "value": value,
                        }));
                    }
                }
            }
            "cell.set_formulas" => {
                let start_row = edit_arg_u32(item, "startRow")?;
                let start_col = edit_arg_u32(item, "startCol")?;
                let rows = item
                    .get("formulas")
                    .and_then(|value| value.as_array())
                    .ok_or_else(|| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            "cell.set_formulas 缺少 formulas 二维数组",
                            false,
                            false,
                        )
                    })?;
                for (row_offset, row) in rows.iter().enumerate() {
                    let cells = row.as_array().ok_or_else(|| {
                        IpcError::new(
                            "AG_TOOL_ARG",
                            "cell.set_formulas 的 formulas 必须是二维数组",
                            false,
                            false,
                        )
                    })?;
                    for (col_offset, formula) in cells.iter().enumerate() {
                        let formula = formula.as_str().ok_or_else(|| {
                            IpcError::new("AG_TOOL_ARG", "formulas 元素必须是字符串", false, false)
                        })?;
                        expanded_cells += 1;
                        translated.push(serde_json::json!({
                            "op": "set_formula",
                            "sheetId": sheet_id,
                            "row": start_row as usize + row_offset,
                            "col": start_col as usize + col_offset,
                            "formula": formula,
                        }));
                    }
                }
            }
            "cell.clear" => {
                let (start_row, end_row, start_col, end_col) = edit_range(item)?;
                for row in start_row..=end_row {
                    for col in start_col..=end_col {
                        expanded_cells += 1;
                        translated.push(serde_json::json!({
                            "op": "clear",
                            "sheetId": sheet_id,
                            "row": row,
                            "col": col,
                        }));
                    }
                }
            }
            "style.apply_range" => {
                let (start_row, end_row, start_col, end_col) = edit_range(item)?;
                let patch = item.get("patch").cloned().ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "style.apply_range 缺少 patch", false, false)
                })?;
                expanded_cells += ((end_row - start_row + 1) as usize)
                    .saturating_mul((end_col - start_col + 1) as usize);
                translated.push(serde_json::json!({
                    "op": "apply_style_range",
                    "sheetId": sheet_id,
                    "startRow": start_row,
                    "endRow": end_row,
                    "startCol": start_col,
                    "endCol": end_col,
                    "stylePatch": patch,
                }));
            }
            "merge.set" | "layout.set_dimensions" | "layout.freeze" | "layout.hide"
            | "filter.set_range" | "chart.upsert" | "chart.delete" | "cf.upsert" | "cf.delete"
            | "validation.upsert" | "validation.delete" | "page.set_setup" | "data.replace"
            | "data.sort" | "data.dedupe" => {
                // 结构/布局/对象类算子由 `compile_structural_operations` 单独编译，
                // 但仍计入单批逻辑操作数预算。
                structural.push(item.clone());
                continue;
            }
            // 兼容既有 `propose_workbook_ops` 算子词汇，便于平滑迁移。
            "set_value" | "set_formula" | "clear" | "apply_style" | "apply_style_range" => {
                expanded_cells += 1;
                translated.push(item.clone());
            }
            "sheet.add" | "sheet.rename" | "sheet.delete" | "sheet.duplicate" => {
                return Err(IpcError::new(
                    "AG_XLSX_OP_USE_ACTION",
                    "工作表结构变更不走 xlsx_edit 的草稿事务：请改用 invoke_action `workbook.manage_sheet`（S1 可撤销，独立确认）",
                    false,
                    false,
                ))
            }
            "layout.auto_fit" => {
                return Err(IpcError::new(
                    "AG_XLSX_OP_FRONTEND_ONLY",
                    "自动列宽依赖画布文本测量，属前端 Ribbon 能力，代理侧不提供",
                    false,
                    false,
                ))
            }
            other => {
                return Err(IpcError::new(
                    "AG_XLSX_OP_UNSUPPORTED",
                    &format!("不支持的 xlsx_edit 算子 `{other}`；可用 xlsx_op_catalog 查询域与算子"),
                    false,
                    false,
                ))
            }
        }
        if expanded_cells > XLSX_EDIT_MAX_CELLS {
            return Err(IpcError::new(
                "AG_XLSX_BATCH_BUDGET_EXCEEDED",
                &format!("展开后单元格总数超过单批上限 {XLSX_EDIT_MAX_CELLS}"),
                false,
                false,
            ));
        }
    }
    Ok((translated, structural))
}

/// 仅返回单元格类算子的兼容包装（保留给既有单测/调用方）。
pub fn translate_xlsx_edit_operations(
    operations: &[serde_json::Value],
) -> Result<Vec<serde_json::Value>, IpcError> {
    let (cells, structural) = split_xlsx_edit_operations(operations)?;
    if !structural.is_empty() {
        return Err(IpcError::new(
            "AG_XLSX_OP_UNSUPPORTED",
            "translate_xlsx_edit_operations 仅接受单元格类算子；结构类请用 split_xlsx_edit_operations",
            false,
            false,
        ));
    }
    Ok(cells)
}

/// 编译结构/布局/对象类算子为同一草稿事务内的 `MergeDelta` / `LayoutDelta`。
/// `before` 取自会话当前快照（与 `commit_layout_update` 同口径），`after` 为算子叠加结果。
fn compile_structural_operations(
    ws_root: &std::path::Path,
    workspace_id: &str,
    rel: &str,
    snapshot: &crate::ed::xlsx_session::XlsxSessionSnapshot,
    operations: &[serde_json::Value],
) -> Result<Vec<XlsxJournalOp>, IpcError> {
    use crate::doc::native_xlsx::{format_a1, XlsxMergeRange, XlsxSheetLayoutOverride};
    use std::collections::HashMap as Map;

    let mut replace_ops: Vec<XlsxJournalOp> = Vec::new();
    let mut data_ops_by_sheet: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut claim_data_slot = |sheet_id: &str, op: &str| -> Result<(), IpcError> {
        if !data_ops_by_sheet.insert(sheet_id.to_string()) {
            return Err(IpcError::new(
                "AG_XLSX_BATCH_CONFLICT",
                &format!("同一工作表一次批次只允许一个数据算子（冲突于 {op}）；请拆分为两个批次"),
                false,
                false,
            ));
        }
        Ok(())
    };
    let mut merge_after: Map<String, Vec<XlsxMergeRange>> = Map::new();
    let mut layout_after: Map<String, XlsxSheetLayoutOverride> = Map::new();
    let mut order: Vec<String> = Vec::new();

    for item in operations {
        let op = item.get("op").and_then(|v| v.as_str()).unwrap_or("").trim();
        let sheet_id = edit_arg_str(item, "sheetId").ok_or_else(|| {
            IpcError::new(
                "AG_TOOL_ARG",
                &format!("xlsx_edit 算子 `{op}` 缺少 sheetId（稳定工作表 id）"),
                false,
                false,
            )
        })?;
        let sheet = snapshot
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == sheet_id)
            .ok_or_else(|| {
                IpcError::new(
                    "DOC_XLSX_SHEET_NOT_FOUND",
                    &format!("工作表 `{sheet_id}` 不存在"),
                    false,
                    false,
                )
            })?;
        if !order.iter().any(|id| id == sheet_id) {
            order.push(sheet_id.to_string());
        }
        let layout = layout_after.entry(sheet_id.to_string()).or_default();
        match op {
            "merge.set" => {
                let (r0, r1, c0, c1) = edit_range(item)?;
                let merge = item.get("merge").and_then(|v| v.as_bool()).unwrap_or(true);
                let after = merge_after
                    .entry(sheet_id.to_string())
                    .or_insert_with(|| sheet.merges.clone());
                after.retain(|m| m.end_row < r0 || m.start_row > r1 || m.end_col < c0 || m.start_col > c1);
                if merge && (r1 > r0 || c1 > c0) {
                    after.push(XlsxMergeRange {
                        start_row: r0,
                        start_col: c0,
                        end_row: r1,
                        end_col: c1,
                        ref_a1: format!("{}:{}", format_a1(r0, c0), format_a1(r1, c1)),
                    });
                }
            }
            "layout.set_dimensions" => {
                if let Some(map) = item.get("colWidths").and_then(|v| v.as_object()) {
                    for (key, value) in map {
                        if let (Ok(col), Some(width)) = (key.parse::<u32>(), value.as_f64()) {
                            if width > 0.0 && width.is_finite() {
                                layout.col_widths.insert(col, width);
                            }
                        }
                    }
                }
                if let Some(map) = item.get("rowHeights").and_then(|v| v.as_object()) {
                    for (key, value) in map {
                        if let (Ok(row), Some(height)) = (key.parse::<u32>(), value.as_f64()) {
                            if height > 0.0 && height.is_finite() {
                                layout.row_heights.insert(row, height);
                            }
                        }
                    }
                }
            }
            "layout.freeze" => {
                layout.freeze_row = Some(edit_arg_u32(item, "rows").unwrap_or(0));
                layout.freeze_col = Some(edit_arg_u32(item, "cols").unwrap_or(0));
            }
            "layout.hide" => {
                if let Some(rows) = item.get("rows").and_then(|v| v.as_array()) {
                    let mut list: Vec<u32> = rows
                        .iter()
                        .filter_map(|v| v.as_u64())
                        .map(|v| v.min(u32::MAX as u64) as u32)
                        .collect();
                    list.sort_unstable();
                    layout.hidden_rows = Some(list);
                }
                if let Some(cols) = item.get("cols").and_then(|v| v.as_array()) {
                    let mut list: Vec<u32> = cols
                        .iter()
                        .filter_map(|v| v.as_u64())
                        .map(|v| v.min(u32::MAX as u64) as u32)
                        .collect();
                    list.sort_unstable();
                    layout.hidden_cols = Some(list);
                }
            }
            "filter.set_range" => {
                let (r0, r1, c0, c1) = edit_range(item)?;
                layout.auto_filter_ref = Some(Some(format!(
                    "{}:{}",
                    format_a1(r0, c0),
                    format_a1(r1, c1)
                )));
            }
            "chart.upsert" => {
                let chart: crate::doc::xlsx_styles::XlsxChartDef =
                    serde_json::from_value(item.get("chart").cloned().ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "chart.upsert 缺少 chart 对象", false, false)
                    })?)
                    .map_err(|e| {
                        IpcError::new("AG_TOOL_ARG", &format!("chart 解析失败: {e}"), false, false)
                    })?;
                let after = layout.charts.get_or_insert_with(|| sheet.charts.clone());
                if let Some(existing) = after.iter_mut().find(|existing| existing.id == chart.id) {
                    *existing = chart;
                } else {
                    after.push(chart);
                }
            }
            "chart.delete" => {
                let chart_id = edit_arg_str(item, "chartId").ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "chart.delete 缺少 chartId", false, false)
                })?;
                let after = layout.charts.get_or_insert_with(|| sheet.charts.clone());
                after.retain(|chart| chart.id != chart_id);
            }
            "data.replace" => {
                claim_data_slot(sheet_id, "data.replace")?;
                let query = edit_arg_str(item, "query").ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "data.replace 缺少 query", false, false)
                })?;
                let replacement = item
                    .get("replacement")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let (replace_patches, replace_inverse, _affected) =
                    crate::ed::xlsx_session::plan_replace_all_for_agent(
                        ws_root,
                        workspace_id,
                        rel,
                        sheet_id,
                        query,
                        replacement,
                    )?;
                if replace_patches.is_empty() {
                    return Err(IpcError::new(
                        "AG_XLSX_REPLACE_NO_HIT",
                        &format!("全表未找到可替换的「{query}」"),
                        false,
                        false,
                    ));
                }
                if replace_patches.len() > XLSX_EDIT_MAX_CELLS {
                    return Err(IpcError::new(
                        "AG_XLSX_BATCH_BUDGET_EXCEEDED",
                        &format!(
                            "data.replace 命中 {} 格，超出单批上限 {XLSX_EDIT_MAX_CELLS}",
                            replace_patches.len()
                        ),
                        false,
                        false,
                    ));
                }
                replace_ops.push(XlsxJournalOp::CellPatches {
                    patches: replace_patches,
                    inverse_patches: replace_inverse,
                });
            }
            "data.sort" => {
                claim_data_slot(sheet_id, "data.sort")?;
                let (r0, r1, c0, c1) = edit_range(item)?;
                let keys_json = item
                    .get("keys")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "data.sort 缺少 keys 数组", false, false)
                    })?;
                let keys: Vec<crate::ed::xlsx_session::XlsxSortKey> = keys_json
                    .iter()
                    .map(|key| crate::ed::xlsx_session::XlsxSortKey {
                        col_offset: key
                            .get("colOffset")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0)
                            .min(u32::MAX as u64) as u32,
                        ascending: key
                            .get("ascending")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(true),
                    })
                    .collect();
                let has_header = item
                    .get("hasHeader")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let (sort_patches, sort_inverse, _affected) =
                    crate::ed::xlsx_session::plan_sort_for_agent(
                        ws_root,
                        workspace_id,
                        rel,
                        sheet_id,
                        crate::ed::xlsx_session::XlsxSortRange {
                            start_row: r0,
                            end_row: r1,
                            start_col: c0,
                            end_col: c1,
                        },
                        &keys,
                        has_header,
                    )?;
                if sort_patches.is_empty() {
                    return Err(IpcError::new(
                        "AG_XLSX_SORT_NOOP",
                        "排序范围内没有可改变次序的数据（或已有序）",
                        false,
                        false,
                    ));
                }
                if sort_patches.len() > XLSX_EDIT_MAX_CELLS {
                    return Err(IpcError::new(
                        "AG_XLSX_BATCH_BUDGET_EXCEEDED",
                        &format!(
                            "data.sort 展开 {} 个单元格，超出单批上限 {XLSX_EDIT_MAX_CELLS}",
                            sort_patches.len()
                        ),
                        false,
                        false,
                    ));
                }
                replace_ops.push(XlsxJournalOp::CellPatches {
                    patches: sort_patches,
                    inverse_patches: sort_inverse,
                });
            }
            "data.dedupe" => {
                claim_data_slot(sheet_id, "data.dedupe")?;
                let (r0, r1, c0, c1) = edit_range(item)?;
                let has_header = item
                    .get("hasHeader")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let (dedupe_patches, dedupe_inverse, _affected, removed) =
                    crate::ed::xlsx_session::plan_dedupe_for_agent(
                        ws_root,
                        workspace_id,
                        rel,
                        sheet_id,
                        r0,
                        r1,
                        c0,
                        c1,
                        has_header,
                    )?;
                if removed == 0 {
                    return Err(IpcError::new(
                        "AG_XLSX_DEDUPE_NOOP",
                        "去重范围内没有重复行",
                        false,
                        false,
                    ));
                }
                if dedupe_patches.len() > XLSX_EDIT_MAX_CELLS {
                    return Err(IpcError::new(
                        "AG_XLSX_BATCH_BUDGET_EXCEEDED",
                        &format!(
                            "data.dedupe 展开 {} 个单元格，超出单批上限 {XLSX_EDIT_MAX_CELLS}",
                            dedupe_patches.len()
                        ),
                        false,
                        false,
                    ));
                }
                replace_ops.push(XlsxJournalOp::CellPatches {
                    patches: dedupe_patches,
                    inverse_patches: dedupe_inverse,
                });
            }
            "page.set_setup" => {
                let setup: crate::doc::native_xlsx::XlsxPageSetup =
                    serde_json::from_value(item.get("setup").cloned().ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "page.set_setup 缺少 setup 对象", false, false)
                    })?)
                    .map_err(|e| {
                        IpcError::new("AG_TOOL_ARG", &format!("页面设置解析失败: {e}"), false, false)
                    })?;
                layout.page_setup = Some(setup.normalized_with_base(sheet.page_setup.as_ref()));
            }
            "cf.upsert" => {
                let rule: crate::doc::xlsx_styles::XlsxConditionalFormatDef =
                    serde_json::from_value(item.get("rule").cloned().ok_or_else(|| {
                        IpcError::new("AG_TOOL_ARG", "cf.upsert 缺少 rule 对象", false, false)
                    })?)
                    .map_err(|e| {
                        IpcError::new("AG_TOOL_ARG", &format!("条件格式解析失败: {e}"), false, false)
                    })?;
                let after = layout
                    .conditional_formats
                    .get_or_insert_with(|| sheet.conditional_formats.clone());
                match after
                    .iter_mut()
                    .find(|existing| existing.sqref == rule.sqref && existing.kind == rule.kind)
                {
                    Some(existing) => *existing = rule,
                    None => after.push(rule),
                }
            }
            "cf.delete" => {
                let sqref = edit_arg_str(item, "sqref").ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "cf.delete 缺少 sqref", false, false)
                })?;
                let after = layout
                    .conditional_formats
                    .get_or_insert_with(|| sheet.conditional_formats.clone());
                after.retain(|rule| rule.sqref != sqref);
            }
            "validation.upsert" => {
                let dv: crate::doc::xlsx_styles::XlsxDataValidationDef =
                    serde_json::from_value(serde_json::json!({
                        "sqref": edit_arg_str(item, "sqref").ok_or_else(|| IpcError::new(
                            "AG_TOOL_ARG", "validation.upsert 缺少 sqref", false, false
                        ))?,
                        "options": item.get("options").cloned().ok_or_else(|| IpcError::new(
                            "AG_TOOL_ARG", "validation.upsert 缺少 options 数组", false, false
                        ))?,
                    }))
                    .map_err(|e| {
                        IpcError::new("AG_TOOL_ARG", &format!("数据验证解析失败: {e}"), false, false)
                    })?;
                let after = layout
                    .data_validations
                    .get_or_insert_with(|| sheet.data_validations.clone());
                match after.iter_mut().find(|existing| existing.sqref == dv.sqref) {
                    Some(existing) => *existing = dv,
                    None => after.push(dv),
                }
            }
            "validation.delete" => {
                let sqref = edit_arg_str(item, "sqref").ok_or_else(|| {
                    IpcError::new("AG_TOOL_ARG", "validation.delete 缺少 sqref", false, false)
                })?;
                let after = layout
                    .data_validations
                    .get_or_insert_with(|| sheet.data_validations.clone());
                after.retain(|dv| dv.sqref != sqref);
            }
            other => {
                return Err(IpcError::new(
                    "AG_XLSX_OP_UNSUPPORTED",
                    &format!("算子 `{other}` 不属于结构/布局类编译范围"),
                    false,
                    false,
                ))
            }
        }
    }

    let mut ops: Vec<XlsxJournalOp> = replace_ops;
    for sheet_id in order {
        let sheet = snapshot
            .overview
            .sheets
            .iter()
            .find(|sheet| sheet.sheet_id == sheet_id)
            .ok_or_else(|| {
                IpcError::new("DOC_XLSX_SHEET_NOT_FOUND", "工作表不存在", false, false)
            })?;
        if let Some(after_merges) = merge_after.remove(&sheet_id) {
            ops.push(XlsxJournalOp::MergeDelta(
                crate::ed::xlsx_session::XlsxMergeDelta {
                    sheet_id: sheet_id.clone(),
                    part_path: sheet.part_path.clone(),
                    before_merges: sheet.merges.clone(),
                    after_merges,
                },
            ));
        }
        if let Some(after) = layout_after.remove(&sheet_id) {
            if after.is_empty() {
                continue;
            }
            let mut before = XlsxSheetLayoutOverride::default();
            for col in after.col_widths.keys() {
                if let Some(width) = sheet.col_widths.get(col) {
                    before.col_widths.insert(*col, *width);
                }
            }
            for row in after.row_heights.keys() {
                if let Some(height) = sheet.row_heights.get(row) {
                    before.row_heights.insert(*row, *height);
                }
            }
            if after.freeze_row.is_some() {
                before.freeze_row = Some(sheet.freeze_row);
            }
            if after.freeze_col.is_some() {
                before.freeze_col = Some(sheet.freeze_col);
            }
            if after.hidden_rows.is_some() {
                before.hidden_rows = Some(sheet.hidden_rows.clone());
            }
            if after.hidden_cols.is_some() {
                before.hidden_cols = Some(sheet.hidden_cols.clone());
            }
            if after.auto_filter_ref.is_some() {
                before.auto_filter_ref = Some(sheet.auto_filter_ref.clone());
            }
            if after.charts.is_some() {
                before.charts = Some(sheet.charts.clone());
            }
            if after.conditional_formats.is_some() {
                before.conditional_formats = Some(sheet.conditional_formats.clone());
            }
            if after.data_validations.is_some() {
                before.data_validations = Some(sheet.data_validations.clone());
            }
            if after.page_setup.is_some() {
                before.page_setup = Some(
                    sheet
                        .page_setup
                        .clone()
                        .unwrap_or_else(crate::doc::native_xlsx::XlsxPageSetup::default),
                );
            }
            ops.push(XlsxJournalOp::LayoutDelta {
                sheet_id: sheet_id.clone(),
                part_path: sheet.part_path.clone(),
                before,
                after,
            });
        }
    }
    Ok(ops)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-017-EFFECT-AG-AG-TOOL-324
 * type:     EFFECT
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-017
 * boundary: in=AgentReadContextAuthorizedTargetsAndXlsxEditOps | out=XlsxEditProposalReceiptWithDraftTransaction | effect=memory | does_not=writeDiskBeforeExplicitSaveOrBypassAuthorityCheck
 */
/// 带会话/回合归属的 `xlsx_edit` 入口：拆分单元格/结构算子 → 单元格补丁 + MergeDelta/LayoutDelta
/// 同一事务落草稿层（单张 DiffCard + 瘦身回执），绝不直写磁盘，授权只来自显式目标与活跃文档。
pub fn exec_xlsx_edit_with_trace(
    ctx: &AgentReadContext,
    workspace_id: &str,
    authorized_targets: &HashSet<String>,
    args: &serde_json::Value,
    mut trace_meta: ProposalTraceMeta,
) -> Result<(String, XlsxProposal, XlsxProposalReceipt, Vec<XlsxAffectedCell>), IpcError> {
    let raw_path = args
        .get("relPath")
        .or_else(|| args.get("path"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let rel = resolve_workspace_rel(ctx, raw_path)?;
    if !authorized_targets.contains(&rel) {
        return Err(IpcError::new(
            "AG_EDIT_TARGET_UNAUTHORIZED",
            &format!(
                "目标工作簿 `{rel}` 不是当前活跃文档，也未在本回合被用户显式提及或附带，拒绝生成修改提案；请先在对话中明确指定该文件"
            ),
            false,
            false,
        ));
    }
    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("工作簿编辑建议");
    let operations = args
        .get("operations")
        .and_then(|v| v.as_array())
        .ok_or_else(|| IpcError::new("AG_TOOL_ARG", "xlsx_edit 缺少 operations 数组", false, false))?;
    let (cell_ops, structural_ops) = split_xlsx_edit_operations(operations)?;
    if cell_ops.is_empty() && structural_ops.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "xlsx_edit 的 operations 不能为空",
            false,
            false,
        ));
    }
    let patches = if cell_ops.is_empty() {
        Vec::new()
    } else {
        compile_cell_operations(ctx, workspace_id, &rel, &cell_ops)?
    };
    let mut journal_ops: Vec<XlsxJournalOp> = if structural_ops.is_empty() {
        Vec::new()
    } else {
        // 结构类算子需要读取当前权威快照（before 值）；无会话时按既有提案路径打开会话（不写盘）。
        let _ = crate::ed::xlsx_session::open_or_get_session(ctx.root(), workspace_id, &rel, false, false)?;
        let snapshot = crate::ed::xlsx_session::inspect_open_session_snapshot(ctx.root(), &rel)?
            .ok_or_else(|| {
                IpcError::new("ED_XLSX_SESSION_NOT_OPEN", "工作簿编辑会话未打开", false, false)
            })?;
        compile_structural_operations(ctx.root(), workspace_id, &rel, &snapshot, &structural_ops)?
    };
    if !patches.is_empty() {
        journal_ops.push(XlsxJournalOp::CellPatches {
            patches,
            inverse_patches: Vec::new(),
        });
    }
    if journal_ops.is_empty() {
        return Err(IpcError::new(
            "AG_TOOL_ARG",
            "xlsx_edit 没有产生任何有效操作",
            false,
            false,
        ));
    }
    if trace_meta.summary.trim().is_empty() {
        trace_meta.summary = summary.to_string();
    }
    let (proposal, receipt, affected_cells) = stage_agent_proposal_tx(
        ctx.root(),
        workspace_id,
        &rel,
        None,
        journal_ops,
        trace_meta,
    )?;
    finalize_staged_proposal("xlsx_edit", proposal, receipt, affected_cells)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::de::xlsx_diff::{
        accept_xlsx_proposal, list_xlsx_proposals, reject_xlsx_proposal, XlsxProposalState,
    };
    use crate::doc::native_xlsx::{
        create_blank_xlsx_bytes, read_range_from_bytes, sha256_hex, FormulaCacheState,
        XlsxCellPatchOp, XlsxCellValue,
    };
    use crate::ed::xlsx_session::{commit_transaction, save_session};
    use crate::workspace::listing::register_editable_xlsx;

    // covers: BR-AG-DATA-014
    // covers: BR-DE-DATA-004
    #[test]
    fn quote_full_loop_a4_to_a7_manual_edit_agent_read_propose_reject_accept_save() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_w5_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        // 准备报价单原件与显式副本：B7=2, C7=10
        let blank = create_blank_xlsx_bytes(Some("销售")).unwrap();
        let (seed_bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(
            &blank,
            &[
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 6,
                    col: 1,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(2.0),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 6,
                    col: 2,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Number(10.0),
                    },
                },
            ],
        )
        .unwrap();
        let orig_sha = sha256_hex(&seed_bytes);
        std::fs::write(dir.join("quote.xlsx"), &seed_bytes).unwrap();
        std::fs::write(dir.join("quote.draft.xlsx"), &seed_bytes).unwrap();
        register_editable_xlsx(
            &dir,
            "quote.draft.xlsx",
            "copy",
            Some("quote.xlsx"),
            &orig_sha,
        )
        .unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("quote.draft.xlsx".to_string());
        auth.insert("quote.xlsx".to_string());

        // A1/A7：对只读原件发起代理提案必须拒绝，原件纹丝不动
        let orig_err = exec_propose_workbook_ops(
            &ctx,
            &ws_id,
            &auth,
            &serde_json::json!({
                "path": "quote.xlsx",
                "summary": "尝试改原件",
                "operations": [
                    { "sheetId": "1", "row": 6, "col": 3, "op": "set_formula", "formula": "=B7*C7" }
                ]
            }),
        )
        .unwrap_err();
        assert_eq!(orig_err.code, "WS_XLSX_READONLY_ORIGINAL");

        // A7：未授权目标必须拒绝
        let unauth_err = exec_propose_workbook_ops(
            &ctx,
            &ws_id,
            &HashSet::new(),
            &serde_json::json!({
                "path": "quote.draft.xlsx",
                "operations": [
                    { "sheetId": "1", "row": 6, "col": 3, "op": "set_formula", "formula": "=B7*C7" }
                ]
            }),
        )
        .unwrap_err();
        assert_eq!(unauth_err.code, "AG_EDIT_TARGET_UNAUTHORIZED");

        // A7b：即使目标已登记为可编辑草稿，只要不在显式授权集内也必须拒绝（授权不来自工具参数）。
        let mut other_auth = HashSet::new();
        other_auth.insert("another.draft.xlsx".to_string());
        let registered_but_unauthorized = exec_propose_workbook_ops(
            &ctx,
            &ws_id,
            &other_auth,
            &serde_json::json!({
                "path": "quote.draft.xlsx",
                "operations": [
                    { "sheetId": "1", "row": 6, "col": 3, "op": "set_formula", "formula": "=B7*C7" }
                ]
            }),
        )
        .unwrap_err();
        assert_eq!(
            registered_but_unauthorized.code,
            "AG_EDIT_TARGET_UNAUTHORIZED"
        );

        // A4：用户手改 B7=3（不保存），代理读取必须看到 3
        let snap = open_or_get_session(&dir, &ws_id, "quote.draft.xlsx", false, false).unwrap();
        commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "manual-b7",
            snap.revision,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 6,
                col: 1,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Number(3.0),
                },
            }],
        )
        .unwrap();

        let read_json: serde_json::Value = serde_json::from_str(
            &exec_read_workbook_session_range(
                &ctx,
                &ws_id,
                &serde_json::json!({
                    "path": "quote.draft.xlsx",
                    "sheetId": "1",
                    "startRow": 6,
                    "endRow": 6,
                    "startCol": 1,
                    "endCol": 2
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(read_json["range"]["cells"][0]["value"]["value"], 3.0);

        // A4：代理提案写 D7 = B7*C7 -> 实时落入草稿层，瘦身回执中 D7 确定性求值为 30 (Verified)，无 patches 膨胀且磁盘仍为旧版
        let p1_json: serde_json::Value = serde_json::from_str(
            &exec_propose_workbook_ops(
                &ctx,
                &ws_id,
                &auth,
                &serde_json::json!({
                    "path": "quote.draft.xlsx",
                    "summary": "计算金额 D7=B7*C7",
                    "operations": [
                        { "sheetId": "1", "row": 6, "col": 3, "op": "set_formula", "formula": "=B7*C7" }
                    ]
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(p1_json["status"], "draft_pending");
        assert_eq!(p1_json["persisted"], false);
        assert_eq!(p1_json["draftApplied"], true);
        assert!(p1_json.get("patches").is_none(), "瘦身回执不得包含 patches 膨胀: {p1_json}");
        assert!(p1_json.get("proposal").is_none(), "瘦身回执不得嵌套全量 proposal: {p1_json}");
        assert_eq!(p1_json["samples"][0]["afterValue"]["value"], 30.0);
        assert_eq!(p1_json["samples"][0]["afterDisplay"], "=B7*C7 (30)");
        assert_eq!(
            p1_json["samples"][0]["afterCacheState"],
            serde_json::to_value(FormulaCacheState::Verified).unwrap()
        );
        assert_eq!(p1_json["hostDiagnostics"]["errorCount"], 0);
        assert_eq!(p1_json["needsSelfHeal"], false);

        // M2-WP2.3 / WP-1.4b：写入除零错误公式 =1/0 时，回执 hostDiagnostics 自动捕获 XLSX_FORMULA_ERROR 并置 needsSelfHeal=true
        let bad_formula_json: serde_json::Value = serde_json::from_str(
            &exec_propose_workbook_ops(
                &ctx,
                &ws_id,
                &auth,
                &serde_json::json!({
                    "path": "quote.draft.xlsx",
                    "summary": "测试错误公式诊断",
                    "operations": [
                        { "sheetId": "1", "row": 7, "col": 3, "op": "set_formula", "formula": "=1/0" }
                    ]
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(bad_formula_json["needsSelfHeal"], true);
        let bad_diags = bad_formula_json["hostDiagnostics"]["diagnostics"]
            .as_array()
            .unwrap();
        assert!(
            bad_diags
                .iter()
                .any(|d| d["code"] == "XLSX_FORMULA_ERROR" && d["severity"] == "error"),
            "除零公式必须在 hostDiagnostics 中报 error: {bad_formula_json}"
        );
        assert!(bad_formula_json["diagnosticHint"].is_string());
        let plan1_id = p1_json["diffId"].as_str().unwrap().to_string();
        let bad_plan_id = bad_formula_json["diffId"].as_str().unwrap().to_string();
        assert_eq!(
            sha256_hex(&std::fs::read(dir.join("quote.draft.xlsx")).unwrap()),
            orig_sha
        );

        // A5：WP-1.3a/1.4b 真 logical_state_preview：用户在非重叠格 F7="备注" 手工编辑，
        // D7 提案保持 Pending 不误过期；随后拒绝 D7 与 D8 提案，仅精准回滚 D7/D8，手工 B7=3 和 F7 均完好保留
        let cur_rev = open_or_get_session(&dir, &ws_id, "quote.draft.xlsx", false, false)
            .unwrap()
            .revision;
        commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "manual-f7",
            cur_rev,
            "manual",
            vec![XlsxCellPatch {
                sheet_id: "1".into(),
                row: 6,
                col: 5,
                action: XlsxCellPatchOp::SetValue {
                    value: XlsxCellValue::Text("备注".into()),
                },
            }],
        )
        .unwrap();
        let listed = list_xlsx_proposals(&ws_id, "quote.draft.xlsx").unwrap();
        let p1_listed = listed.iter().find(|p| p.plan_id == plan1_id).unwrap();
        assert_eq!(p1_listed.state, XlsxProposalState::Pending);
        let rej = reject_xlsx_proposal(&ws_id, &plan1_id).unwrap();
        assert_eq!(rej.proposal.state, XlsxProposalState::Rejected);
        let rej_bad = reject_xlsx_proposal(&ws_id, &bad_plan_id).unwrap();
        assert_eq!(rej_bad.proposal.state, XlsxProposalState::Rejected);

        // A6：重新生成提案并接受 -> 接受后磁盘仍未写入；显式保存后重开可见 D7 公式与 B7=3，原件摘要不变
        let p2_json: serde_json::Value = serde_json::from_str(
            &exec_propose_workbook_ops(
                &ctx,
                &ws_id,
                &auth,
                &serde_json::json!({
                    "path": "quote.draft.xlsx",
                    "summary": "重新计算金额 D7=B7*C7",
                    "operations": [
                        { "sheetId": "1", "row": 6, "col": 3, "op": "set_formula", "formula": "=B7*C7" }
                    ]
                }),
            )
            .unwrap(),
        )
        .unwrap();
        let plan2_id = p2_json["diffId"].as_str().unwrap().to_string();
        let acc = accept_xlsx_proposal(&dir, &ws_id, &plan2_id).unwrap();
        assert_eq!(acc.proposal.state, XlsxProposalState::Accepted);
        assert_eq!(acc.proposal.stage, "accepted_awaiting_save");
        // 接受未写盘
        assert_eq!(
            sha256_hex(&std::fs::read(dir.join("quote.draft.xlsx")).unwrap()),
            orig_sha
        );

        // 显式保存落盘
        let saved = save_session(&dir, &ws_id, "quote.draft.xlsx", false).unwrap();
        assert!(!saved.session.dirty);
        let disk_after = std::fs::read(dir.join("quote.draft.xlsx")).unwrap();
        let rg_disk = read_range_from_bytes(&disk_after, "1", 6, 6, 1, 5, 20).unwrap();
        assert!(rg_disk.cells.iter().any(|c| c.address == "B7" && c.value == XlsxCellValue::Number(3.0)));
        assert!(rg_disk.cells.iter().any(|c| c.address == "D7" && c.formula.as_deref() == Some("B7*C7")));
        assert!(rg_disk.cells.iter().any(|c| c.address == "F7" && c.value == XlsxCellValue::Text("备注".into())));
        // 原件 SHA-256 始终不变
        assert_eq!(
            sha256_hex(&std::fs::read(dir.join("quote.xlsx")).unwrap()),
            orig_sha
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_style_range_expands_rect_over_500_cells_and_persists_bg_color() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_range_style_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        let blank = create_blank_xlsx_bytes(Some("Canvas")).unwrap();
        let orig_sha = sha256_hex(&blank);
        std::fs::write(dir.join("pixel.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "pixel.xlsx", "new", None, &orig_sha).unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("pixel.xlsx".to_string());

        // 25x25 = 625 cells (> 500), submitted as 1 logical op
        let resp_json: serde_json::Value = serde_json::from_str(
            &exec_propose_workbook_ops(
                &ctx,
                &ws_id,
                &auth,
                &serde_json::json!({
                    "relPath": "pixel.xlsx",
                    "summary": "填充 25x25 像素背景色",
                    "operations": [{
                        "op": "apply_style_range",
                        "sheetId": "1",
                        "startRow": 0,
                        "endRow": 24,
                        "startCol": 0,
                        "endCol": 24,
                        "stylePatch": { "bgColor": "#FF5500" }
                    }]
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(resp_json["status"], "draft_pending");
        assert_eq!(resp_json["draftApplied"], true);
        assert_eq!(resp_json["affectedCount"], 625);
        assert!(resp_json.get("patches").is_none());
        let plan_id = resp_json["diffId"].as_str().unwrap();

        let ov_before: serde_json::Value = serde_json::from_str(
            &exec_read_workbook_session_overview(
                &ctx,
                &ws_id,
                &serde_json::json!({ "relPath": "pixel.xlsx" }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(ov_before["pendingProposalCount"], 1);
        assert_eq!(ov_before["pendingProposals"][0]["planId"], plan_id);

        accept_xlsx_proposal(&dir, &ws_id, plan_id).unwrap();
        let ov_after: serde_json::Value = serde_json::from_str(
            &exec_read_workbook_session_overview(
                &ctx,
                &ws_id,
                &serde_json::json!({ "relPath": "pixel.xlsx" }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(ov_after["pendingProposalCount"], 0);
        save_session(&dir, &ws_id, "pixel.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&dir, &ws_id, "pixel.xlsx", true, false).unwrap();
        let (rg, _) = read_range_with_session(&dir, &ws_id, "pixel.xlsx", "1", 0, 24, 0, 24, 1000).unwrap();
        assert_eq!(rg.cells.len(), 625);
        let si = rg.cells[0].style_index.unwrap() as usize;
        assert_eq!(reloaded.overview.styles[si].bg_color.as_deref(), Some("#FF5500"));

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "pixel.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn propose_workbook_ops_accepts_primitive_and_type_alias_values_and_style_aliases() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_ergo_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());

        let blank = create_blank_xlsx_bytes(Some("预算")).unwrap();
        let orig_sha = sha256_hex(&blank);
        std::fs::write(dir.join("budget.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "budget.xlsx", "new", None, &orig_sha).unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("budget.xlsx".to_string());

        let resp_json: serde_json::Value = serde_json::from_str(
            &exec_propose_workbook_ops(
                &ctx,
                &ws_id,
                &auth,
                &serde_json::json!({
                    "relPath": "budget.xlsx",
                    "summary": "测试原始标量、type别名与stylePatch别名兼容",
                    "operations": [
                        { "sheetId": "1", "row": 0, "col": 0, "op": "set_value", "value": "部门" },
                        { "sheetId": "1", "row": 0, "col": 1, "op": "set_value", "value": { "type": "text", "value": "Q1" } },
                        { "sheetId": "1", "row": 1, "col": 0, "op": "set_value", "value": { "kind": "text", "value": "研发" } },
                        { "sheetId": "1", "row": 1, "col": 1, "op": "set_value", "value": 20 },
                        { "sheetId": "1", "row": 1, "col": 2, "op": "set_value", "value": 22.5 },
                        { "sheetId": "1", "row": 1, "col": 3, "op": "set_formula", "formula": "=SUM(B2:C2)" },
                        { "sheetId": "1", "row": 2, "col": 0, "op": "set_value", "value": true },
                        { "sheetId": "1", "row": 2, "col": 1, "op": "set_value", "value": null },
                        {
                            "sheetId": "1",
                            "op": "apply_style_range",
                            "startRow": 0,
                            "endRow": 0,
                            "startCol": 0,
                            "endCol": 3,
                            "stylePatch": {
                                "bold": true,
                                "color": "FFFFFF",
                                "bgColor": "0F4761",
                                "align": "center",
                                "verticalAlign": "center",
                                "fontName": "PingFang SC"
                            }
                        }
                    ]
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(resp_json["status"], "draft_pending");
        assert_eq!(resp_json["persisted"], false);
        assert_eq!(resp_json["draftApplied"], true);
        assert_eq!(resp_json["hostDiagnostics"]["errorCount"], 0);
        assert_eq!(resp_json["needsSelfHeal"], false);
        let plan_id = resp_json["diffId"].as_str().unwrap();

        accept_xlsx_proposal(&dir, &ws_id, plan_id).unwrap();
        save_session(&dir, &ws_id, "budget.xlsx", false).unwrap();

        let reloaded = open_or_get_session(&dir, &ws_id, "budget.xlsx", true, false).unwrap();
        let (rg, _) = read_range_with_session(&dir, &ws_id, "budget.xlsx", "1", 0, 2, 0, 3, 50).unwrap();
        assert!(rg.cells.iter().any(|c| c.address == "A1" && c.value == XlsxCellValue::Text("部门".into())));
        assert!(rg.cells.iter().any(|c| c.address == "B1" && c.value == XlsxCellValue::Text("Q1".into())));
        assert!(rg.cells.iter().any(|c| c.address == "B2" && c.value == XlsxCellValue::Number(20.0)));
        assert!(rg.cells.iter().any(|c| c.address == "D2" && c.value == XlsxCellValue::Number(42.5)));
        assert!(rg.cells.iter().any(|c| c.address == "A3" && c.value == XlsxCellValue::Bool(true)));
        let header_cell = rg.cells.iter().find(|c| c.address == "A1").unwrap();
        let si = header_cell.style_index.unwrap() as usize;
        assert_eq!(reloaded.overview.styles[si].text_color.as_deref(), Some("#FFFFFF"));
        assert_eq!(reloaded.overview.styles[si].bg_color.as_deref(), Some("#0F4761"));
        assert_eq!(reloaded.overview.styles[si].h_align.as_deref(), Some("center"));
        assert_eq!(reloaded.overview.styles[si].v_align.as_deref(), Some("center"));
        assert_eq!(reloaded.overview.styles[si].font_family.as_deref(), Some("PingFang SC"));

        // 非法对象仍严格报错 AG_TOOL_ARG，不静默吞错
        let bad = exec_propose_workbook_ops(
            &ctx,
            &ws_id,
            &auth,
            &serde_json::json!({
                "relPath": "budget.xlsx",
                "summary": "非法类型",
                "operations": [{ "sheetId": "1", "row": 0, "col": 0, "op": "set_value", "value": { "unknown": 1 } }]
            }),
        );
        assert_eq!(bad.unwrap_err().code, "AG_TOOL_ARG");

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "budget.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_schema_declares_all_ready_ops_and_sheet_routing() {
        let def = xlsx_edit_definition_json();
        let description = def["function"]["description"].as_str().unwrap();
        let operations = def["function"]["parameters"]["properties"]["operations"]["description"]
            .as_str()
            .unwrap();
        for op in [
            "cell.set_values", "cell.set_formulas", "cell.clear", "style.apply_range",
            "merge.set", "layout.set_dimensions", "layout.freeze", "layout.hide",
            "filter.set_range", "chart.upsert", "chart.delete", "cf.upsert", "cf.delete",
            "validation.upsert", "validation.delete", "page.set_setup",
            "data.replace", "data.sort", "data.dedupe",
        ] {
            assert!(description.contains(op), "description 缺少算子 {op}");
            assert!(operations.contains(op), "operations 描述缺少算子 {op}");
        }
        assert!(description.contains("workbook.manage_sheet"));
        assert!(description.contains("auto_fit"));
        assert!(!description.contains("sheet.* 由后续批次接入"));
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn translate_xlsx_edit_ops_maps_cell_and_style_vocabulary() {
        let translated = translate_xlsx_edit_operations(&[
            serde_json::json!({ "op": "cell.set_values", "sheetId": "1", "startRow": 1, "startCol": 0,
                "values": [["收入", 1200], ["支出", null]] }),
            serde_json::json!({ "op": "cell.set_formulas", "sheetId": "1", "startRow": 1, "startCol": 2,
                "formulas": [["=B2*C2"]] }),
            serde_json::json!({ "op": "cell.clear", "sheetId": "2",
                "range": { "startRow": 0, "endRow": 0, "startCol": 0, "endCol": 1 } }),
            serde_json::json!({ "op": "style.apply_range", "sheetId": "1",
                "range": { "startRow": 0, "endRow": 0, "startCol": 0, "endCol": 3 },
                "patch": { "bold": true } }),
            serde_json::json!({ "op": "set_value", "sheetId": "1", "row": 9, "col": 0,
                "value": { "kind": "text", "value": "legacy" } }),
        ])
        .unwrap();
        // 4 个 set_value + 1 个 formula + 2 个 clear + 1 个 apply_style_range + 1 个兼容算子
        assert_eq!(translated.len(), 9);
        assert_eq!(
            translated[0],
            serde_json::json!({ "op": "set_value", "sheetId": "1", "row": 1, "col": 0, "value": "收入" })
        );
        assert_eq!(
            translated[2],
            serde_json::json!({ "op": "set_value", "sheetId": "1", "row": 2, "col": 0, "value": "支出" })
        );
        assert_eq!(translated[4]["op"], "set_formula");
        assert_eq!(translated[4]["formula"], "=B2*C2");
        assert_eq!(translated[5]["op"], "clear");
        assert_eq!(translated[5]["sheetId"], "2");
        assert_eq!(translated[7]["op"], "apply_style_range");
        assert_eq!(translated[7]["stylePatch"], serde_json::json!({ "bold": true }));
        assert_eq!(translated[8]["op"], "set_value");
        assert_eq!(translated[8]["row"], 9);
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn translate_xlsx_edit_ops_rejects_unknown_missing_sheet_and_over_budget() {
        let unknown = translate_xlsx_edit_operations(&[serde_json::json!({
            "op": "chart.upsert", "sheetId": "1"
        })])
        .unwrap_err();
        assert_eq!(unknown.code, "AG_XLSX_OP_UNSUPPORTED");

        let missing_sheet = translate_xlsx_edit_operations(&[serde_json::json!({
            "op": "cell.set_values", "startRow": 0, "startCol": 0, "values": [["a"]]
        })])
        .unwrap_err();
        assert_eq!(missing_sheet.code, "AG_TOOL_ARG");

        let sheet_op = translate_xlsx_edit_operations(&[serde_json::json!({
            "op": "sheet.add", "sheetId": "1", "name": "汇总"
        })])
        .unwrap_err();
        assert_eq!(sheet_op.code, "AG_XLSX_OP_USE_ACTION");

        let auto_fit = translate_xlsx_edit_operations(&[serde_json::json!({
            "op": "layout.auto_fit", "sheetId": "1", "cols": [0]
        })])
        .unwrap_err();
        assert_eq!(auto_fit.code, "AG_XLSX_OP_FRONTEND_ONLY");

        let over_budget = translate_xlsx_edit_operations(&[serde_json::json!({
            "op": "cell.clear", "sheetId": "1",
            "range": { "startRow": 0, "endRow": 199, "startCol": 0, "endCol": 199 }
        })])
        .unwrap_err();
        assert_eq!(over_budget.code, "AG_XLSX_BATCH_BUDGET_EXCEEDED");

        let empty = translate_xlsx_edit_operations(&[]).unwrap_err();
        assert_eq!(empty.code, "AG_TOOL_ARG");
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_applies_merge_layout_filter_chart_cf_and_validation_in_one_draft_transaction() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_w5b_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("结构")).unwrap();
        let sha = sha256_hex(&blank);
        std::fs::write(dir.join("struct.draft.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "struct.draft.xlsx", "copy", None, &sha).unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("struct.draft.xlsx".to_string());
        let args = serde_json::json!({
            "relPath": "struct.draft.xlsx",
            "summary": "结构/对象批次",
            "operations": [
                { "op": "cell.set_values", "sheetId": "1", "startRow": 0, "startCol": 0,
                  "values": [["收入", 100], ["支出", 60]] },
                { "op": "merge.set", "sheetId": "1",
                  "range": { "startRow": 4, "endRow": 4, "startCol": 0, "endCol": 2 }, "merge": true },
                { "op": "layout.freeze", "sheetId": "1", "rows": 1, "cols": 0 },
                { "op": "layout.set_dimensions", "sheetId": "1", "colWidths": { "0": 18.0 } },
                { "op": "filter.set_range", "sheetId": "1",
                  "range": { "startRow": 0, "endRow": 9, "startCol": 0, "endCol": 2 } },
                { "op": "chart.upsert", "sheetId": "1", "chart": {
                    "id": "chart-struct-1", "kind": "bar", "title": "对比",
                    "rangeRef": "A1:B2", "x": 120.0, "y": 64.0, "width": 380.0, "height": 240.0 } },
                { "op": "cf.upsert", "sheetId": "1", "rule": {
                    "sqref": "B2:B9", "kind": "data_bar", "color": "#C24A2A" } },
                { "op": "validation.upsert", "sheetId": "1", "sqref": "C2:C9",
                  "options": ["进行中", "已完成"] }
            ]
        });
        let (json_str, proposal, receipt, affected) = exec_xlsx_edit_with_trace(
            &ctx,
            &ws_id,
            &auth,
            &args,
            ProposalTraceMeta::default(),
        )
        .unwrap();
        let receipt_json: serde_json::Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(receipt_json["status"], "draft_pending");
        assert_eq!(receipt_json["persisted"], false);
        assert!(receipt.draft_applied);
        assert_eq!(receipt.touched_sheets, vec!["结构".to_string()]);
        assert!(affected.len() >= 4);
        assert!(proposal.has_structural_or_layout);

        let session = crate::ed::xlsx_session::inspect_open_session_snapshot(&dir, "struct.draft.xlsx")
            .unwrap()
            .unwrap();
        let sheet = &session.overview.sheets[0];
        assert_eq!(sheet.merges.len(), 1);
        assert_eq!(sheet.freeze_row, 1);
        assert_eq!(sheet.auto_filter_ref.as_deref(), Some("A1:C10"));
        assert_eq!(sheet.charts.len(), 1);
        assert_eq!(sheet.conditional_formats.len(), 1);
        assert_eq!(sheet.data_validations.len(), 1);
        assert_eq!(sheet.col_widths.get(&0).copied(), Some(18.0));

        // 拒绝单张卡后结构/对象/布局整体回滚，数据不残留。
        let _ = reject_xlsx_proposal(&ws_id, &proposal.plan_id).unwrap();
        let after = crate::ed::xlsx_session::inspect_open_session_snapshot(&dir, "struct.draft.xlsx")
            .unwrap()
            .unwrap();
        let sheet = &after.overview.sheets[0];
        assert!(sheet.merges.is_empty());
        assert_eq!(sheet.freeze_row, 0);
        assert!(sheet.auto_filter_ref.is_none());
        assert!(sheet.charts.is_empty());
        assert!(sheet.conditional_formats.is_empty());
        assert!(sheet.data_validations.is_empty());

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "struct.draft.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_page_setup_flows_through_draft_accept_and_save_to_ooxml() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_page_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("打印")).unwrap();
        let sha = sha256_hex(&blank);
        std::fs::write(dir.join("page.draft.xlsx"), &blank).unwrap();
        register_editable_xlsx(&dir, "page.draft.xlsx", "copy", None, &sha).unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("page.draft.xlsx".to_string());
        let args = serde_json::json!({
            "relPath": "page.draft.xlsx",
            "summary": "打印设置与数据",
            "operations": [
                { "op": "cell.set_values", "sheetId": "1", "startRow": 0, "startCol": 0,
                  "values": [["科目", "金额"], ["收入", 100]] },
                { "op": "page.set_setup", "sheetId": "1", "setup": {
                    "orientation": "landscape", "paperSize": "A4", "margin": "narrow",
                    "fitToPage": "fit_width", "printArea": "A1:C20" } }
            ]
        });
        let (_, proposal, receipt, _) = exec_xlsx_edit_with_trace(
            &ctx,
            &ws_id,
            &auth,
            &args,
            ProposalTraceMeta::default(),
        )
        .unwrap();
        assert!(receipt.draft_applied);
        let session = crate::ed::xlsx_session::inspect_open_session_snapshot(&dir, "page.draft.xlsx")
            .unwrap()
            .unwrap();
        let draft_setup = session.overview.sheets[0].page_setup.clone().unwrap();
        assert_eq!(draft_setup.orientation.as_deref(), Some("landscape"));
        assert_eq!(draft_setup.margin.as_deref(), Some("narrow"));
        assert!(draft_setup.margins.is_some());
        assert_eq!(draft_setup.fit_to_page.as_deref(), Some("fit_width"));
        assert_eq!(draft_setup.print_area.as_deref(), Some("A1:C20"));

        // 接受提案 → 保存 → 磁盘 OOXML 页面设置生效且会话回到干净态。
        let _ = accept_xlsx_proposal(&dir, &ws_id, &proposal.plan_id).unwrap();
        let saved = save_session(&dir, &ws_id, "page.draft.xlsx", false).unwrap();
        assert!(!saved.session.dirty);
        let saved_bytes = std::fs::read(dir.join("page.draft.xlsx")).unwrap();
        let overview = crate::doc::native_xlsx::inspect_workbook_bytes(&saved_bytes).unwrap();
        let saved_setup = overview.sheets[0].page_setup.clone().unwrap();
        assert_eq!(saved_setup.orientation.as_deref(), Some("landscape"));
        assert_eq!(saved_setup.margin.as_deref(), Some("narrow"));
        assert_eq!(saved_setup.fit_to_page.as_deref(), Some("fit_width"));

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "page.draft.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_data_replace_joins_cell_batch_in_one_draft_transaction() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_repl_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        let blank = create_blank_xlsx_bytes(Some("替换")).unwrap();
        let (seed, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(
            &blank,
            &[
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("待定".into()),
                    },
                },
                XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 1,
                    col: 0,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text("已完成".into()),
                    },
                },
            ],
        )
        .unwrap();
        let sha = sha256_hex(&seed);
        std::fs::write(dir.join("replace.draft.xlsx"), &seed).unwrap();
        register_editable_xlsx(&dir, "replace.draft.xlsx", "copy", None, &sha).unwrap();

        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("replace.draft.xlsx".to_string());
        let args = serde_json::json!({
            "relPath": "replace.draft.xlsx",
            "summary": "新增行 + 全表替换",
            "operations": [
                { "op": "cell.set_values", "sheetId": "1", "startRow": 3, "startCol": 0,
                  "values": [["新增"]] },
                { "op": "data.replace", "sheetId": "1", "query": "待定", "replacement": "已完成" }
            ]
        });
        let (_, proposal, receipt, _) = exec_xlsx_edit_with_trace(
            &ctx,
            &ws_id,
            &auth,
            &args,
            ProposalTraceMeta::default(),
        )
        .unwrap();
        assert!(receipt.draft_applied);
        assert!(proposal.patches.len() >= 2);
        let (range, _) = crate::ed::xlsx_session::read_range_with_session(
            &dir, &ws_id, "replace.draft.xlsx", "1", 0, 3, 0, 0, 100,
        )
        .unwrap();
        let texts: Vec<String> = range
            .cells
            .iter()
            .map(|cell| match &cell.value {
                XlsxCellValue::Text(value) => value.clone(),
                _ => String::new(),
            })
            .collect();
        assert_eq!(texts, vec!["已完成".to_string(), "已完成".to_string(), "新增".to_string()]);

        // 拒绝提案后替换与新增整体回滚。
        let _ = reject_xlsx_proposal(&ws_id, &proposal.plan_id).unwrap();
        let (after, _) = crate::ed::xlsx_session::read_range_with_session(
            &dir, &ws_id, "replace.draft.xlsx", "1", 0, 3, 0, 0, 100,
        )
        .unwrap();
        let after_texts: Vec<String> = after
            .cells
            .iter()
            .map(|cell| match &cell.value {
                XlsxCellValue::Text(value) => value.clone(),
                _ => String::new(),
            })
            .collect();
        assert_eq!(after_texts, vec!["待定".to_string(), "已完成".to_string()]);

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "replace.draft.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn seed_xlsx_rows(dir: &std::path::Path, name: &str, rows: &[&[&str]]) -> String {
        let blank = create_blank_xlsx_bytes(Some("数据")).unwrap();
        let mut patches: Vec<XlsxCellPatch> = Vec::new();
        for (r, row) in rows.iter().enumerate() {
            for (c, text) in row.iter().enumerate() {
                patches.push(XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: r as u32,
                    col: c as u32,
                    action: XlsxCellPatchOp::SetValue {
                        value: XlsxCellValue::Text((*text).to_string()),
                    },
                });
            }
        }
        let (bytes, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(&blank, &patches).unwrap();
        let sha = sha256_hex(&bytes);
        std::fs::write(dir.join(name), &bytes).unwrap();
        register_editable_xlsx(dir, name, "copy", None, &sha).unwrap();
        sha
    }

    fn read_text_grid(
        dir: &std::path::Path,
        ws_id: &str,
        rel: &str,
        end_row: u32,
        end_col: u32,
    ) -> Vec<Vec<String>> {
        let (range, _) = crate::ed::xlsx_session::read_range_with_session(
            dir, ws_id, rel, "1", 0, end_row, 0, end_col, 100,
        )
        .unwrap();
        let mut grid = vec![vec![String::new(); end_col as usize + 1]; end_row as usize + 1];
        for cell in &range.cells {
            if let XlsxCellValue::Text(text) = &cell.value {
                grid[cell.row as usize][cell.col as usize] = text.clone();
            }
        }
        grid
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_data_sort_orders_rows_in_draft_and_reject_restores() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_sort_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        seed_xlsx_rows(
            &dir,
            "sort.draft.xlsx",
            &[
                &["名称", "金额"],
                &["甲", "10"],
                &["乙", "30"],
                &["丙", "20"],
            ],
        );
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("sort.draft.xlsx".to_string());
        let args = serde_json::json!({
            "relPath": "sort.draft.xlsx",
            "summary": "按金额降序",
            "operations": [
                { "op": "data.sort", "sheetId": "1",
                  "range": { "startRow": 0, "endRow": 3, "startCol": 0, "endCol": 1 },
                  "keys": [{ "colOffset": 1, "ascending": false }], "hasHeader": true }
            ]
        });
        let (_, proposal, receipt, _) = exec_xlsx_edit_with_trace(
            &ctx, &ws_id, &auth, &args, ProposalTraceMeta::default(),
        )
        .unwrap();
        assert!(receipt.draft_applied);
        let grid = read_text_grid(&dir, &ws_id, "sort.draft.xlsx", 3, 1);
        assert_eq!(grid[0], vec!["名称".to_string(), "金额".to_string()]);
        assert_eq!(grid[1][0], "乙");
        assert_eq!(grid[2][0], "丙");
        assert_eq!(grid[3][0], "甲");

        let _ = reject_xlsx_proposal(&ws_id, &proposal.plan_id).unwrap();
        let restored = read_text_grid(&dir, &ws_id, "sort.draft.xlsx", 3, 1);
        assert_eq!(restored[1][0], "甲");
        assert_eq!(restored[2][0], "乙");
        assert_eq!(restored[3][0], "丙");

        // 同一 sheet 一次批次混排两个数据算子必须整批拒绝。
        let conflict = exec_xlsx_edit_with_trace(
            &ctx,
            &ws_id,
            &auth,
            &serde_json::json!({
                "relPath": "sort.draft.xlsx",
                "summary": "冲突批次",
                "operations": [
                    { "op": "data.sort", "sheetId": "1",
                      "range": { "startRow": 0, "endRow": 3, "startCol": 0, "endCol": 1 },
                      "keys": [{ "colOffset": 1, "ascending": false }], "hasHeader": true },
                    { "op": "data.dedupe", "sheetId": "1",
                      "range": { "startRow": 0, "endRow": 3, "startCol": 0, "endCol": 1 },
                      "hasHeader": true }
                ]
            }),
            ProposalTraceMeta::default(),
        )
        .unwrap_err();
        assert_eq!(conflict.code, "AG_XLSX_BATCH_CONFLICT");

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "sort.draft.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }

    // covers: BR-AG-DATA-017
    #[test]
    fn xlsx_edit_data_dedupe_removes_duplicate_rows_and_reject_restores() {
        let dir = std::env::temp_dir().join(format!("binder_xlsx_dedupe_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ws_id = format!("ws-{}", uuid::Uuid::new_v4());
        seed_xlsx_rows(
            &dir,
            "dedupe.draft.xlsx",
            &[
                &["名称", "城市"],
                &["甲", "北京"],
                &["乙", "上海"],
                &["甲", "北京"],
                &["丙", "广州"],
            ],
        );
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let mut auth = HashSet::new();
        auth.insert("dedupe.draft.xlsx".to_string());
        let args = serde_json::json!({
            "relPath": "dedupe.draft.xlsx",
            "summary": "按名称与城市去重",
            "operations": [
                { "op": "data.dedupe", "sheetId": "1",
                  "range": { "startRow": 0, "endRow": 4, "startCol": 0, "endCol": 1 },
                  "hasHeader": true }
            ]
        });
        let (_, proposal, receipt, _) = exec_xlsx_edit_with_trace(
            &ctx, &ws_id, &auth, &args, ProposalTraceMeta::default(),
        )
        .unwrap();
        assert!(receipt.draft_applied);
        let grid = read_text_grid(&dir, &ws_id, "dedupe.draft.xlsx", 4, 1);
        assert_eq!(grid[1], vec!["甲".to_string(), "北京".to_string()]);
        assert_eq!(grid[2], vec!["乙".to_string(), "上海".to_string()]);
        assert_eq!(grid[3], vec!["丙".to_string(), "广州".to_string()]);
        assert_eq!(grid[4], vec![String::new(), String::new()]);

        let _ = reject_xlsx_proposal(&ws_id, &proposal.plan_id).unwrap();
        let restored = read_text_grid(&dir, &ws_id, "dedupe.draft.xlsx", 4, 1);
        assert_eq!(restored[3], vec!["甲".to_string(), "北京".to_string()]);
        assert_eq!(restored[4], vec!["丙".to_string(), "广州".to_string()]);

        let _ = crate::ed::xlsx_session::close_session(&ws_id, "dedupe.draft.xlsx");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
