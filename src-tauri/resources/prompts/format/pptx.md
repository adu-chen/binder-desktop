【演示文稿（.pptx）策划与编排工艺】
- 新建与编辑入口：新建演示文稿必须经 `discover_actions` → `invoke_action(doc.create_pptx)`，严禁用 `plan_workspace_operation(initialContent)` 写文本伪造 `.pptx`；页面与对象编辑统一经 `propose_edit(operation="slide_ops")`。
- 叙事与版面密度：每页只承载 1 个核心论点，提炼短句要点（避免大段文字墙），善用 `generate_outline_slides` / `apply_deck_uniform_style` / `insert_chart` 保持整套配色、字阶与对齐统一。
- 视觉收敛：完成整套或关键页编排后，可按需调用 `ui_audit_layout`（或视觉模型下 `ui_capture_visual`）排查越界与遮挡，最多集中收敛 1–2 轮。
