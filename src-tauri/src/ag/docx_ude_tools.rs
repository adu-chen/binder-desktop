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
use tauri::Manager;

pub const UDE_OP_CATALOG_VERSION: &str = "ude-catalog-v1";
const ALLOWED_INSPECT_MODES: &[&str] = &[
    "overview",
    "blocks",
    "query_blocks",
    "query_spans",
    "query_table_cells",
    "lint",
];

/// OpenAI function-calling schema for `docx_op_catalog`（S0 本地按需拉取算子目录）。
pub fn docx_op_catalog_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "docx_op_catalog",
            "description": "按域按需查询 Binder DOCX 通用文档引擎（UDE）支持的操作原语与精确参数格式（涵盖高精度字符级编辑 span、块与转换 block、表格 table、富对象 object、受保护槽位 protected，以及 8 大非内容域 section/headerFooter/style/numbering/note/review/chrome/meta）。调用 docx_edit 前不确定算子字段时先查本工具。",
            "parameters": {
                "type": "object",
                "properties": {
                    "domain": {
                        "type": "string",
                        "enum": ["all", "span", "block", "table", "object", "protected", "section", "headerFooter", "style", "numbering", "note", "review", "chrome", "meta"],
                        "description": "查询指定域的算子规格，默认 all 返回全域摘要"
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
            "description": "在 DOCX 2.0 通用文档引擎（UDE）上以单事务原子方式试算/暂存复合编辑批次（可混排高精度字符级 span.*、块转换/格式 block.*、富文本表格 table.*、图表/图片对象 object.* 以及分节竖排/页眉页脚/样式表/编号/脚注/批注/水印/目录刷新等 8 大非内容域操作）。内置双层乐观锁、自动格式继承、受保护原子防误删与编辑后 15 规则 Linter 自检；严禁直接写盘。",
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

fn catalog_domains_json() -> Value {
    json!({
        "span": {
            "summary": "高精度字符级编辑（4 种定位器：offset+expectedText / quote+prefix/suffix/occurrence / regex+captureGroup / run）",
            "selectorSchema": {
                "offset": { "mode": "offset", "start": 0, "end": 4, "expectedText": "原词" },
                "quote": { "mode": "quote", "exact": "原词", "prefix": "可选前文", "suffix": "可选后文", "occurrence": 1 },
                "regex": { "mode": "regex", "pattern": "正则", "captureGroup": 0, "occurrence": 1 },
                "run": { "mode": "run", "runIndex": 0 }
            },
            "ops": [
                {
                    "op": "span.replace",
                    "required": ["blockId", "selector", "replacement"],
                    "optional": ["markPolicy", "allowAtomRemoval"],
                    "note": "replacement 支持纯字符串 \"新词\"，或带样式的富文本片段数组 [{\"text\":\"新词\",\"format\":{\"bold\":true,\"color\":\"#0055CC\"}}]（推荐：同一区间既改字又改样式时直接用带 format 的 replacement 单步完成，无需再叠加 span.format）"
                },
                { "op": "span.insert", "required": ["blockId", "position", "content"], "optional": ["markPolicy"], "note": "position 为 {\"mode\":\"offset\",\"offset\":N} 或 {\"mode\":\"quote\",\"exact\":\"锚点\",\"edge\":\"before\"|\"after\"}" },
                { "op": "span.delete", "required": ["blockId", "selector"], "optional": ["allowAtomRemoval"] },
                { "op": "span.format", "required": ["blockId", "selector", "format"], "note": "三态格式 Patch（如 {\"bold\":true,\"color\":\"#FF0000\"}）：非null设值 / null清除 / 缺省不动" },
                { "op": "span.annotate", "required": ["blockId", "selector", "action", "commentId"] },
                { "op": "span.split_block", "required": ["blockId", "position"], "optional": ["newBlockId"] },
                { "op": "block.merge", "required": ["targetBlockId", "sourceBlockId"] }
            ]
        },
        "block": {
            "summary": "全内容模型块操作与自动格式继承",
            "specExamples": {
                "table": { "nodeType": "table", "hasHeaderRow": true, "borderStyle": "grid", "rows": [["列1", "列2"], ["值1", [{"text": "加粗值", "format": {"bold": true, "color": "#0055CC"}}]]] },
                "callout": { "nodeType": "callout", "variant": "info", "title": "重要提示", "paragraphs": ["提示正文内容"] },
                "mathBlock": { "nodeType": "mathBlock", "latex": "E = mc^2" },
                "columnChart": { "nodeType": "columnChart", "title": "年度对比", "categories": ["Q1", "Q2"], "series": [{"name": "指标A", "color": "#2563EB", "values": [12, 24]}] },
                "taskList": { "nodeType": "taskList", "items": [{"content": "已完成事项", "checked": true}, {"content": "待办事项", "checked": false}] }
            },
            "ops": [
                { "op": "block.replace", "required": ["blockId", "content"], "optional": ["inheritFormatting", "allowAtomRemoval"] },
                { "op": "block.insert", "required": ["position", "spec"], "optional": ["anchorBlockId", "inheritSiblingStyle"], "note": "position 为 before|after|prepend|append（末尾追加多块请用 append，不需 anchorBlockId，按数组顺序依次追加）；spec.nodeType 支持 paragraph/heading/codeBlock/blockquote/callout/bulletList/orderedList/taskList/horizontalRule/table/tocBlock/columnChart/mathBlock/imageBlock" },
                { "op": "block.delete", "required": ["blockId"], "optional": ["allowProtected"] },
                { "op": "block.convert", "required": ["blockId", "target"], "note": "target 为对象，如 {\"nodeType\":\"heading\",\"level\":2}、{\"nodeType\":\"blockquote\"}、{\"nodeType\":\"paragraph\"}、{\"nodeType\":\"callout\",\"variant\":\"info\"}、{\"nodeType\":\"codeBlock\"}、{\"nodeType\":\"bulletList\"|\"orderedList\"|\"taskList\"}" },
                { "op": "block.format", "required": ["blockId", "style"] },
                { "op": "block.move", "required": ["blockId", "anchorBlockId", "position"] }
            ]
        },
        "table": {
            "summary": "零 DOM 表格网格与富文本单元格操作",
            "ops": [
                { "op": "table.set_cell", "required": ["tableId", "row", "col"], "optional": ["content", "cellStyle", "paragraphStyle"], "note": "cellStyle 支持 backgroundColor、ooxmlVAlign(top|center|bottom，兼容别名 vAlign/verticalAlign)、ooxmlBorders、ooxmlTextDirection(tbRl|btLr)、colwidth" },
                { "op": "table.insert_row", "required": ["tableId", "at"], "optional": ["cells", "isHeader"] },
                { "op": "table.delete_row", "required": ["tableId", "row"] },
                { "op": "table.insert_column", "required": ["tableId", "at"], "optional": ["cells"] },
                { "op": "table.delete_column", "required": ["tableId", "col"] },
                { "op": "table.set_header_row", "required": ["tableId", "row", "repeatHeader"] },
                { "op": "table.format", "required": ["tableId", "format"] }
            ]
        },
        "object": {
            "summary": "富对象与图片布局（图表/Callout/形状/封面/目录/公式/图片环绕与浮动偏移）",
            "ops": [
                { "op": "object.update", "required": ["targetId", "attrs"] }
            ]
        },
        "protected": {
            "summary": "受保护 OOXML 对象的安全槽位文本编辑（仅限可编辑文本框等）",
            "ops": [
                { "op": "protected.edit_slot", "required": ["blockId", "lines"] }
            ]
        },
        "section": {
            "summary": "D1 分节与页面版式（纸张/边距/方向/多栏/4 模式竖排 lrTb|tbRl|tbRlV|btLr/页面边框/行号）",
            "patchExample": { "orientation": "portrait", "columns": 2, "textDirection": "lrTb", "pageBorders": { "style": "single", "color": "3B82F6", "sizeEighthPt": 12 }, "lineNumbers": { "countBy": 1, "restart": "page" } },
            "ops": [
                { "op": "section.update", "required": ["sectionIndex", "patch"] },
                { "op": "section.insert", "required": ["atIndex"], "optional": ["spec", "afterBlockId"] },
                { "op": "section.delete", "required": ["sectionIndex"] }
            ]
        },
        "headerFooter": {
            "summary": "D2 页眉与页脚（完整 Mini-PM 文档，实时同步画布页眉/页脚并写回 OOXML，支持 {PAGE}/{NUMPAGES}/{DATE} 域与对齐/样式/分隔线）",
            "ops": [
                { "op": "headerFooter.set", "required": ["kind", "sectionIndex", "slot"], "optional": ["paragraphs", "linkToPrevious", "borderRule"], "note": "kind=header|footer，slot=default|first|even，borderRule=bottom|top|null；paragraphs 支持字符串数组或富对象数组 [{\"text\":\"页眉文字 第{PAGE}页\",\"align\":\"center\",\"bold\":true,\"color\":\"#334155\"}]" },
                { "op": "headerFooter.mutate", "required": ["kind", "sectionIndex", "slot", "operations"] }
            ]
        },
        "style": {
            "summary": "D3 样式表（styles.xml）与主题槽位（theme1.xml）",
            "ops": [
                { "op": "style.upsert", "required": ["styleId", "definition"] },
                { "op": "style.delete", "required": ["styleId"] },
                { "op": "theme.update", "required": ["patch"] }
            ]
        },
        "numbering": {
            "summary": "D4 多级编号与大纲列表体系",
            "ops": [
                { "op": "numbering.upsert", "required": ["numId", "definition"] },
                { "op": "numbering.delete", "required": ["numId"] }
            ]
        },
        "note": {
            "summary": "D5 脚注/尾注（Mini-PM + 正文 noteRef 双向联动）与书签",
            "ops": [
                { "op": "note.insert", "required": ["kind", "text"], "optional": ["noteId", "anchorBlockId", "position"], "note": "position 为对象：{\"mode\":\"offset\",\"offset\":N} 或 {\"mode\":\"quote\",\"exact\":\"锚点词\",\"edge\":\"after\"}" },
                { "op": "note.mutate", "required": ["kind", "noteId", "operations"] },
                { "op": "note.delete", "required": ["kind", "noteId"] },
                { "op": "note.update_config", "required": ["kind", "patch"] },
                { "op": "bookmark.upsert", "required": ["name", "blockId"], "optional": ["startOffset", "endOffset"] },
                { "op": "bookmark.delete", "required": ["name"] }
            ]
        },
        "review": {
            "summary": "D6 批注（与正文 commentIds 双向联动）与修订 Accept/Reject",
            "ops": [
                { "op": "comment.create", "required": ["author", "text"], "optional": ["commentId", "anchorBlockId", "selector", "quote"] },
                { "op": "comment.reply", "required": ["commentId", "author", "text"] },
                { "op": "comment.resolve", "required": ["commentId", "resolved"] },
                { "op": "comment.delete", "required": ["commentId"] },
                { "op": "revision.decide", "required": ["revisionId", "decision"] }
            ]
        },
        "chrome": {
            "summary": "D7 水印与目录实时刷新",
            "ops": [
                { "op": "watermark.set", "required": ["sectionIndex", "spec"], "note": "spec 示例: {\"text\":\"内部资料\",\"color\":\"#94A3B8\",\"opacity\":0.25,\"rotationDeg\":-45,\"fontSizePt\":48}" },
                { "op": "watermark.clear", "required": ["sectionIndex"] },
                { "op": "toc.refresh", "required": ["blockId"], "optional": ["maxLevel"] }
            ]
        },
        "meta": {
            "summary": "D8 文档核心/自定义属性与媒体资产注册/垃圾回收",
            "ops": [
                { "op": "meta.update", "optional": ["core", "custom"] },
                { "op": "asset.register", "required": ["asset"] },
                { "op": "asset.gc" }
            ]
        }
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-310
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=DocxOpCatalogDomainQuery | out=VersionedUdeOpCatalogJson | does_not=mutate_document_or_call_network
 */
/// 执行 `docx_op_catalog`：毫秒级本地确定性查询 UDE 算子目录。
pub fn exec_docx_op_catalog(args: &Value) -> Result<String, IpcError> {
    let domain = args
        .get("domain")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("all");
    let catalog = catalog_domains_json();
    let payload = if domain == "all" {
        let summaries: serde_json::Map<String, Value> = catalog
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, v)| (k.clone(), v.get("summary").cloned().unwrap_or(Value::Null)))
            .collect();
        json!({
            "version": UDE_OP_CATALOG_VERSION,
            "domains": summaries,
            "hint": "传入具体 domain（如 span / block / table / section / headerFooter / note / review）可查看完整算子参数列表"
        })
    } else if let Some(entry) = catalog.get(domain) {
        json!({
            "version": UDE_OP_CATALOG_VERSION,
            "domain": domain,
            "catalog": entry
        })
    } else {
        let available: Vec<&str> = catalog
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, _)| k.as_str())
            .collect();
        return Err(IpcError::new(
            "AG_UDE_CATALOG_DOMAIN_UNKNOWN",
            &format!("未知 UDE 算子域 \"{domain}\"，可选域: {}", available.join(", ")),
            false,
            false,
        ));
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
        let diagnostic = resp.payload.unwrap_or(Value::Null);
        let err_msg = resp
            .error
            .as_ref()
            .map(|e| e.message.as_str())
            .unwrap_or("docx_edit 校验未通过");
        return serde_json::to_string(&json!({
            "ok": false,
            "error": err_msg,
            "diagnostic": diagnostic,
        }))
        .map_err(|e| IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false));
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
                let primary_block_id = affected_block_ids
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(Value::as_str)
                    .map(str::to_string);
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
                let ude_batch_payload = json!({
                    "operations": args.get("operations").cloned().unwrap_or_else(|| json!([])),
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
                if let Ok(mut pending) = generate_diff(
                    &proposal,
                    &diff_id,
                    "AG",
                    &payload_ref,
                    created_at,
                    LocateResult::Located,
                ) {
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
                    if let Ok(conn) = lock_db(&app_state) {
                        if persist_proposal_batch(
                            &conn,
                            &batch,
                            &[(payload_ref, build_payload(&proposal), pending)],
                        )
                        .is_ok()
                        {
                            created_diff_id = Some(diff_id);
                            created_batch_id = Some(batch_id);
                        }
                    }
                }
            }
        }
    }

    serde_json::to_string(&json!({
        "ok": true,
        "diff_id": created_diff_id,
        "proposal_batch_id": created_batch_id,
        "rel_path": effective_rel_path,
        "status": if created_diff_id.is_some() { "pending" } else if dry_run { "dry_run" } else { "staged" },
        "staged": staged,
    }))
    .map_err(|e| IpcError::new("AG_UDE_SERIALIZE_FAILED", &format!("{e}"), false, false))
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
}
