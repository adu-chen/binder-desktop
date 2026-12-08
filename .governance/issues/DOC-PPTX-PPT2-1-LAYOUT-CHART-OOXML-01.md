# Issue Trace — DOC-PPTX-PPT2-1-LAYOUT-CHART-OOXML-01（PPT-2.1 版式算子 + 图表内嵌 Excel + OOXML 收口）

1. **任务**：新增按版式建页/切换版式算子；原生图表生成真实内嵌 `.xlsx`（`c:externalData`）并与 `set_chart_point` 双端同步；修复复制页备注 back-rel、删页孤儿部件回收、import_slide 硬编码 `rId999`。
2. **依据**：全栈审计 P0-6（无按版式建页）、P1（图表无内嵌 workbook、复制备注指向源页、删页孤儿、导入 rId 碰撞）。
3. **范围**：`pptx_session/*`、`pptx_routes.rs`、`pptx_agent.rs`（仅 op_catalog 描述）、`pptx_validator.rs`、`docServicePptx.ts` 类型、治理两件。
4. **禁止**：`ag/*`、`lib.rs`、`de/*`、任何 XLSX/Sheet 文件、核心治理文件。
5. **验收**：`cargo test --lib -- doc::pptx_` 全绿 0 warning；新增覆盖按版式建页/切换、图表内嵌 xlsx + 改点同步、复制页备注独立、删页 GC，产物均过 `validate_pptx_bytes`。
