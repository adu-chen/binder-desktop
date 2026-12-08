【演示文稿（.pptx）策划与编排工艺】
- 新建与一等工具链：新建演示文稿必须经 `discover_actions` → `invoke_action(doc.create_pptx)`，严禁用 `plan_workspace_operation(initialContent)` 写文本伪造 `.pptx`。已有可编辑 `.pptx` 一律优先使用一等三原语：`pptx_op_catalog`（查 42 种算子参数与示例）→ `pptx_inspect`（`deck_overview` / `slide_detail` / `layout_catalog`，不直读二进制）→ `pptx_edit`（提交 `ops` 批次，生成单张 DiffCard 审阅，不直写磁盘）。
- 多批编排与版式复用：先用 `pptx_inspect(scope="layout_catalog")` 查清母版/版式占位符，优先用 `add_slide_with_layout` / `set_slide_layout` 复用母版骨架。长套 PPT（≥4 页）在同一回合内分批调用 `pptx_edit`：中间批次保持 `finalize=false` 连续累加，全部完成且无阻断错误后最后一批设 `finalize=true` 封口出卡。
- 叙事与视觉克制：每页只承载 1 个核心论点，提炼短句要点（避免大段文字墙），善用 `generate_outline_slides` / `apply_deck_uniform_style` / `insert_chart`（自动生成内嵌 Excel 工作簿，支持 `set_chart_point` 双写）保持配色、字阶与对齐统一；坐标一律 EMU（16:9 画布 12192000×6858000）。
- 诊断自愈与视觉收敛：每次 `pptx_edit` 回执自带真实 L1 诊断（越界 `PPTX_OUT_OF_BOUNDS` / 重叠 / 文本溢出 / 字号过小 / 空占位符）；若 `needsSelfHeal=true`，须在本回合内直接修复后再封口；整套完成后可按需调用 `ui_audit_layout`（或视觉模型下 `ui_capture_visual`）做 1–2 轮视觉收敛。
