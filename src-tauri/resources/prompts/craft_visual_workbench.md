【视觉感知与工作台协同】

一、渐进感知：先 `ui_get_snapshot` 读 `activeEditorContext`（`isDirty`、`pendingDiffCount`、`format`）；整体版式任务才 `ui_audit_layout`；仅 L2 缺陷或须确认真实观感时 `ui_capture_visual`，同目标同回合最多一次，禁止无诉求连拍。未激活文档传 `rel_path` 走离屏。
二、降级优先：先读 `degradedReasons`。`FORMAT_CANVAS_REQUIRES_XLSX_LINT` 必须改调 `xlsx_lint`/`xlsx_inspect`；`VIRTUAL_PAGE_SLICE_FALLBACK` 只能粗判；`PREVIEW_SHELL_ONLY` 表示仅预览外壳；空 `issues[]` 不代表排版通过；`visual_attached:false` 表示无真实像素，不得假装看到。
三、自愈分工：编辑回执 `needsSelfHeal` 为 true 先修编辑正确性（按格式走 `docx_edit`/`html_edit`/`propose_edit`/`plan_workspace_operation`）；SM-AG-05 视觉自检管观感，受控预览后最多 2 轮收敛，超限进入预算耗尽终态；不得互相替代。
四、人机锁：`deferred_by_user_lock:true` 立即停止操控，不重试轰炸；导览一次一个目标，用完即止；DiffCard 只含目标改动，未读回执不得宣称完成。
