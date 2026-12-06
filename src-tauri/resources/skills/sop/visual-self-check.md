---
id: "sop/visual-self-check"
title: "离屏布局审计与视觉收敛自检 SOP"
dimension: "sop"
summary: "L1/L2 布局体检、L3 截图校验与最多 2 轮克制收敛"
max_tokens: 400
recommended_tools: ["ui_get_snapshot", "ui_audit_layout", "ui_capture_visual"]
---
## 视觉感知与布局自检收敛流程

1. **L1 → L2 → L3 按需逐级触发**：
   - 日常局部文字微改**不要**跑全篇视觉扫描；仅在整体排版验收、复杂图文/PPTX/HTML/DOCX 版面调整或用户明确要求检查视觉效果时启用。
   - 对未打开文档，直接传 `rel_path` 给 `ui_audit_layout`（L2）或 `ui_capture_visual`（L3），内置离屏渲染器会在后台自动读取未保存内存态完成体检，不切换主窗口标签页。

2. **聚焦硬伤、一次集中修正**：
   - 优先修复 L2 报告的客观硬伤：横向溢出、元素遮挡/重叠、页尾孤标题、表格跨页断裂、图片加载失败或文字截断。
   - 严格控制最多 **2 轮**视觉自检闭环，收敛后即交付，避免主观审美无限拉扯。

3. **无视觉通道诚实降级**：
   - 若 `ui_capture_visual` 返回 `visual_attached: false` 或当前模型无多模态能力，只依据 L1/L2 结构指标作答与修复，绝不伪称“我看到画面非常美观”。
   - 视图缩放/标尺等纯导览操作走 `ui_exec_command`；所有内容与版式修改仍必须走受控写工具（`docx_edit` / `html_edit` / `propose_edit`）。
