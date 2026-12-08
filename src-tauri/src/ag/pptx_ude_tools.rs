//! PPT-1.3 一等演示文稿工具接入层（`pptx_op_catalog` / `pptx_inspect` / `pptx_edit`）。
//!
//! 后端内核由 `crate::doc::pptx_agent` 持有（会话单源 + 可屏蔽事务日志 + L1 几何/字体/占位符诊断）；
//! 本模块仅提供 OpenAI function-calling schema 与薄转发适配器，不复制 PPTX 算子真值。

use crate::ipc::IpcError;
use crate::AppState;
use serde_json::{json, Value};
use std::path::Path;

/// OpenAI function-calling schema for `pptx_op_catalog`（S0 只读确定性）。
pub fn pptx_op_catalog_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "pptx_op_catalog",
            "description": "查询 PPTX 演示文稿全部一等编辑算子目录（按 category 或关键词 query 按需展开）。返回每个算子的必填/可选字段与合法 JSON 示例（坐标单位 EMU，1 inch = 914400 EMU，16:9 标准画布 12192000×6858000）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "enum": ["all", "text", "shape", "media", "table", "chart", "slide", "theme", "animation"],
                        "description": "算子分类，默认 all。"
                    },
                    "query": {
                        "type": "string",
                        "description": "可选关键词过滤（按算子名与说明匹配）。"
                    }
                },
                "additionalProperties": false
            }
        }
    })
}

/// OpenAI function-calling schema for `pptx_inspect`（S0 只读观测）。
pub fn pptx_inspect_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "pptx_inspect",
            "description": "只读观测工作区内 .pptx 演示文稿（优先读活动脏会话，未打开时读磁盘，零写盘、不推进 revision）。支持三种 scope：deck_overview（整套画布/主题色板/母版版式/逐页摘要与备注预览）、slide_detail（1–5 页精确对象 bbox/runs/表格完整网格与合并/图表数据/图片裁剪）、layout_catalog（母版→版式→占位符清单，供 add_slide_with_layout/set_slide_layout 使用）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "工作区相对路径（.pptx）。"
                    },
                    "scope": {
                        "type": "string",
                        "enum": ["deck_overview", "slide_detail", "layout_catalog"],
                        "description": "观测范围，默认 deck_overview。"
                    },
                    "slideNumbers": {
                        "type": "array",
                        "items": { "type": "integer", "minimum": 1 },
                        "description": "scope=slide_detail 时要展开的 1-based 页码列表（建议每次 1–5 页）。"
                    },
                    "startSlide": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "scope=deck_overview 分页起始页（1-based，默认 1）。"
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 50,
                        "description": "分页每批页数上限。"
                    },
                    "budgetChars": {
                        "type": "integer",
                        "minimum": 1000,
                        "maximum": 80000,
                        "description": "输出字符预算上限（默认 24000，超限时尾部裁剪并置 truncated=true）。"
                    }
                },
                "required": ["relPath"],
                "additionalProperties": false
            }
        }
    })
}

/// OpenAI function-calling schema for `pptx_edit`（S2 可屏蔽事务草稿 + DiffCard + L1 自愈诊断）。
pub fn pptx_edit_definition_json() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "pptx_edit",
            "description": "对工作区内可编辑 .pptx 演示文稿提交原子算子编辑批次（不直写磁盘，进会话事务日志并由最终批次生成单张 DiffCard 审阅）。支持多批连续构建：中间批次设 finalize=false 持续累加，最后一批设 finalize=true 封口出卡；回执含真实 L1 诊断（越界/重叠/文本溢出/字号过小/空占位符）与 needsSelfHeal，若 needsSelfHeal=true 应在本回合继续修复后再封口。未知算子参数先调 pptx_op_catalog。",
            "parameters": {
                "type": "object",
                "properties": {
                    "relPath": {
                        "type": "string",
                        "description": "工作区相对路径（可编辑 .pptx；只读原件将被拒绝）。"
                    },
                    "ops": {
                        "type": "array",
                        "minItems": 1,
                        "items": { "type": "object" },
                        "description": "PptxOp 操作数组（具体字段见 pptx_op_catalog；支持版式建页 add_slide_with_layout / set_slide_layout、文本/形状/表格/图表/备注/编组/大纲等全部算子，坐标单位 EMU）。"
                    },
                    "finalize": {
                        "type": "boolean",
                        "description": "是否在本批结束当前回合提案并生成 DiffCard（默认 false，支持同一回合多批累加；最终批次设为 true）。"
                    },
                    "summary": {
                        "type": "string",
                        "description": "可选：本次修改摘要。"
                    }
                },
                "required": ["relPath", "ops"],
                "additionalProperties": false
            }
        }
    })
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-326
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=PptxCatalogCategoryAndQueryFilter | out=BoundedPptxOpCatalogJson | does_not=mutate_presentation_or_disk
 */
/// 执行 `pptx_op_catalog`（纯只读确定性，不依赖工作区或 DB 锁）。
pub fn exec_pptx_op_catalog(
    _ctx: &super::blocks::AgentReadContext,
    args: &Value,
) -> Result<String, IpcError> {
    crate::doc::pptx_agent::exec_pptx_op_catalog(args)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-018-QUERY-AG-AG-TOOL-327
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-018
 * boundary: in=WorkspacePptxRelPathAndInspectScope | out=BoundedPptxDeckOrSlideInspectionJson | does_not=mutate_session_revision_or_disk
 */
/// 执行 `pptx_inspect`（优先读活动 PPTX 脏会话，未打开时只读磁盘）。
pub(crate) fn exec_pptx_inspect(
    state: &AppState,
    root: &Path,
    args: &Value,
) -> Result<String, IpcError> {
    crate::doc::pptx_agent::exec_pptx_inspect(state, root, args)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ag::tool_registry;

    #[test]
    fn pptx_firstclass_tools_are_registered_and_catalog_exposes_layout_ops() {
        for name in ["pptx_op_catalog", "pptx_inspect", "pptx_edit"] {
            assert!(
                tool_registry::is_registered(name),
                "{name} must be registered in tool_registry"
            );
            assert!(
                tool_registry::lookup(name).is_some(),
                "{name} must exist in TOOLS"
            );
        }
        assert!(tool_registry::is_parallel_read_prefetch_safe("pptx_op_catalog"));
        assert!(!tool_registry::is_parallel_read_prefetch_safe("pptx_inspect"));
        assert!(!tool_registry::is_parallel_read_prefetch_safe("pptx_edit"));

        let defs = tool_registry::tool_definitions_json().expect("tool definitions json");
        let names: Vec<&str> = defs
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|d| d["function"]["name"].as_str())
            .collect();
        for name in ["pptx_op_catalog", "pptx_inspect", "pptx_edit"] {
            assert!(names.contains(&name), "tool_definitions_json missing {name}");
        }

        let catalog_json = crate::doc::pptx_agent::exec_pptx_op_catalog(&json!({ "category": "all" }))
            .expect("pptx_op_catalog must succeed");
        let parsed: Value = serde_json::from_str(&catalog_json).unwrap();
        let ops = parsed["ops"].as_array().unwrap();
        assert!(ops.len() >= 40, "expected >=40 pptx ops, got {}", ops.len());
        assert!(
            ops.iter().any(|o| o["kind"] == "add_slide_with_layout"),
            "catalog must expose add_slide_with_layout"
        );
        assert!(
            ops.iter().any(|o| o["kind"] == "set_slide_layout"),
            "catalog must expose set_slide_layout"
        );
    }
}
