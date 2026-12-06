//! W5 · 标准 XLSX 可编辑工作簿代理会话读与提案工具（AG-TOOL / BR-AG-DATA-017）
//!
//! 承接 `REQ-AG-018` / `BR-AG-DATA-017` 与 `SYS-I-P-05`：
//! - 与既有只读工具 `spreadsheet_tools.rs`（`BR-AG-DATA-014`）职责分离：
//!   本模块面向**已授权的可编辑标准 XLSX 工作簿会话**，读取包含未保存手工编辑的实时状态，
//!   并通过 `de::xlsx_diff::create_xlsx_proposal` 隔离试算并生成 Diff Edit 范围提案；
//! - 严格校验 `ExplicitEditTargetSet` 授权与 `.binder/xlsx_manifest.json` 可编辑产物身份，
//!   遇到只读原件直接拒绝并提示用户先创建可编辑副本；
//! - 禁止代理直写文件，回执明确区分 `pending_proposal`、`accepted_awaiting_save` 与 `persisted`。

use crate::ag::blocks::AgentReadContext;
use crate::de::xlsx_diff::create_xlsx_proposal;
use crate::doc::native_xlsx::{XlsxCellPatch, DEFAULT_MAX_READ_CELLS};
use crate::ed::xlsx_session::{open_or_get_session, read_range_with_session};
use crate::ipc::IpcError;
use std::collections::HashSet;

/// 单批代理工作簿提案最大逻辑操作数预算。
pub const MAX_AGENT_XLSX_OPS_PER_BATCH: usize = 500;
/// 单批代理工作簿提案展开后的最大单元格总数上限（含 `apply_style_range` 矩形展开）。
pub const MAX_AGENT_XLSX_EXPANDED_CELLS_PER_BATCH: usize = 10_000;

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
/// - 校验预算上限（`<= 500` 格）与操作合法性；
/// - 经 `de::xlsx_diff::create_xlsx_proposal` 隔离试算并生成待裁决卡片，绝不直写磁盘。
pub fn exec_propose_workbook_ops(
    ctx: &AgentReadContext,
    workspace_id: &str,
    authorized_targets: &HashSet<String>,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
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
                serde_json::from_value(style_patch_val).map_err(|e| {
                    IpcError::new("AG_TOOL_ARG", &format!("stylePatch 解析失败: {e}"), false, false)
                })?;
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
                serde_json::from_value(style_patch_val).map_err(|e| {
                    IpcError::new("AG_TOOL_ARG", &format!("stylePatch 解析失败: {e}"), false, false)
                })?;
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
            let p: XlsxCellPatch = serde_json::from_value(item.clone()).map_err(|e| {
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

    let proposal = create_xlsx_proposal(ctx.root(), workspace_id, &rel, summary, patches)?;
    Ok(serde_json::json!({
        "status": "pending_proposal",
        "persisted": false,
        "proposal": proposal,
    })
    .to_string())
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

        // A4：代理提案写 D7 = B7*C7 -> 预览样本中 D7 确定性求值为 30 (Verified)，且磁盘仍为旧版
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
        assert_eq!(p1_json["status"], "pending_proposal");
        assert_eq!(p1_json["persisted"], false);
        assert_eq!(p1_json["proposal"]["samples"][0]["afterValue"]["value"], 30.0);
        assert_eq!(
            p1_json["proposal"]["samples"][0]["afterCacheState"],
            serde_json::to_value(FormulaCacheState::Verified).unwrap()
        );
        let plan1_id = p1_json["proposal"]["planId"].as_str().unwrap().to_string();
        assert_eq!(
            sha256_hex(&std::fs::read(dir.join("quote.draft.xlsx")).unwrap()),
            orig_sha
        );

        // A5：存在有效提案时用户手工改 F7="备注"，再拒绝提案 -> 旧提案失效/拒绝，手工 B7=3 和 F7 均保留
        commit_transaction(
            &dir,
            &ws_id,
            "quote.draft.xlsx",
            "manual-f7",
            1,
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
        assert_eq!(listed[0].state, XlsxProposalState::Expired);
        let rej = reject_xlsx_proposal(&ws_id, &plan1_id).unwrap();
        assert_eq!(rej.proposal.state, XlsxProposalState::Rejected);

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
        let plan2_id = p2_json["proposal"]["planId"].as_str().unwrap().to_string();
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
        assert_eq!(resp_json["status"], "pending_proposal");
        assert_eq!(resp_json["proposal"]["affectedCount"], 625);
        let plan_id = resp_json["proposal"]["planId"].as_str().unwrap();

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
}
