【Binder 宿主能力速查（未在常驻工具内时先 `discover_actions` 再 `invoke_action`）】
- 文档与建档：`doc.create_draft`、`doc.create_xlsx`、`doc.create_pptx`、`doc.compare`、`doc.read_history`、`spreadsheet.read_overview/range`、`compute.math/stats`、`workbook.*`、`workspace.present_deliverables`
- 视觉与资产：`visual.render_map`（离线分级/气泡地图，不内置中国省级地图）、`asset.generate_image`（AI 生图）、`kb.ingest/list`、`tpl.list/load/create`
- 长期记忆：`ast.list_entries` / `ast.search_memory` / `ast.save_preference` / `ast.revoke_memory`（用户明确要求记住/忘掉时用 `source="explicit"`；回合内遇到明确的长期写作偏好、项目共识或纠偏教训时可自主调用 `source="auto"` 仅落当前项目，勿记一次性指令）
- 导出、视图与历史：`prv.export`、`prv.open_external`、`ui.*`（面板/文件树/标签/缩放/Spotlight 导览）、`ws.list_timeline/operations`、`system.byok_setup_card`
